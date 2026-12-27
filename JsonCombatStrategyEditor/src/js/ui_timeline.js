/* 动作轴预览页：队伍（与「优先级预览」共享）、时间轴模拟设置、模拟结果缓存与时间轴渲染。
 *
 * 约定（契约 §5 / §6.2，历史设计文档 §6 / §10.1）：
 *  - 设置字段统一 data-kind="tl" data-field="ping.min"：只写 state.ui.timeline + LS_TIMELINE，
 *    main.js 的 onFieldChange 对 kind==='tl' 不调用 markDirty，因此不会写策略草稿；
 *  - 模拟结果（events / 轴数据）只放内存（state.ui.timeline._result / _axes），saveUi 不落盘；
 *  - 队伍或设置变了才用 300ms 防抖重算，重算期间显示「计算中…」；渲染函数只读缓存；
 *  - 队伍选择 / 保存 / 加载直接复用 ui_preview.js 的 pickAvatarsLive / saveTeamDialog / loadTeamDialog，
 *    不复制一套 LS_TEAMS 写入逻辑。
 */

/* ---------------- 常量 ---------------- */

/** 缩放 1.0 时每秒占多少像素（宽度 = 模拟时长 × 该值 × zoom） */
const TL_PX_PER_SEC = 12;
/** v0.37 / zoom-ui：± 按钮倍率（沿用旧步长）；默认 10× / 范围 0.2×–20× 的常量与归一函数在 core.js
 *  （TL_ZOOM_DEFAULT / TL_ZOOM_MIN / TL_ZOOM_MAX / TL_ZOOM_VERSION / tlZoomClamp） */
const TL_ZOOM_STEP = 1.25;
/** 单页最多渲染的段节点数（历史设计文档 §6.3：1500–3000） */
const TL_SEG_NODE_CAP = 3000;
/** Q40：时间尺主刻度候选步长（秒）与主刻度最小间距（px，按当前 px/秒 选“间距不小于它”的最小步长） */
const TL_TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120];
const TL_TICK_MIN_GAP = 55;
/** 增益轴类别颜色（按类别区分；动作轴用元素色、指令轴用中性色、CD 轴用警示色） */
const TL_BUFF_COLORS = {
  '护盾': '#6fb3ff', '召唤物': '#b98cff', '岩造物': '#ffd166', '夜魂加持': '#ff6fd8',
  'A': '#9aa0a6', 'E': '#4cc2ff', 'Q': '#ff7a52', 'T4': '#6fe0b8', 'T5': '#9ade4b',
  'C1': '#c9a0ff', 'C2': '#c9a0ff', 'C3': '#c9a0ff', 'C4': '#c9a0ff', 'C5': '#c9a0ff', 'C6': '#c9a0ff',
  '其他': '#8a93a3',
};
/** 旅行者元素编号 → TL_CHARS 里的隐藏条目名（TL_TRAVELER 缺失时的兜底） */
const TL_TRAVELER_KEYS = ['', '旅行者（冰）', '旅行者（火）', '旅行者（水）', '旅行者（雷）', '旅行者（风）', '旅行者（岩）', '旅行者（草）'];
/** 场景 / 性别 / 低血阈值的下拉选项 */
const TL_SCENE_OPTIONS = [['overworld', '大世界锄地'], ['worldboss', '世界BOSS'], ['domain', '秘境']];

/* ---------------- 设置读写 ---------------- */

/** 读点路径（'ping.min' / 'cons.芙宁娜'） */
function tlGetPath(obj, path) {
  let cur = obj;
  for (const p of String(path || '').split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}
/** 写点路径（中间层不存在就补对象） */
function tlSetPath(obj, path, value) {
  const parts = String(path || '').split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

/* v0.19 检测 / 索敌调试项：值的类型不是普通字符串 / 数字，写回时要单独解析（见 tlApplyFieldChange / tlSettingValue） */
const TL_BOOL_SETTING_FIELDS = new Set([
  'fightFinishDetect', 'fastCheck', 'rotateFind', 'checkAfterSwitchAvatar',
  'skipFightEndCheckWhenEnemyVisible', 'checkPaimonEnabled', 'combatTargeting',
  'checkBeforeBurst', 'isFirstCheck',
]);
/** 模型存毫秒、弹窗里显示秒的字段（checkDelayTimes 是对象文本，单独处理） */
const TL_MS_SETTING_FIELDS = new Set(['checkDelayMs', 'checkPaimonMs', 'checkDetectMs', 'lockLostWaitMs']);
/** checkNames 在模型里是字符串数组（UI 不再单独显示，由 fastCheckParams 覆盖，这里保留读写能力） */
const TL_LIST_SETTING_FIELDS = new Set(['checkNames']);
/** checkDelayTimes 在弹窗里是「角色名,秒;…」文本，模型里是 { 角色名: ms } */
const TL_OBJECT_SETTING_FIELDS = new Set(['checkDelayTimes']);

/** 毫秒 → 秒文本（保留必要小数，如 1400→"1.4"、200→"0.2"、50→"0.05"） */
function tlMsToSecText(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return '';
  return String(Number((n / 1000).toFixed(4)));
}

/** 字符串 → 字符串数组（逗号 / 中文逗号 / 分号 / 顿号分隔；去空、去重、保序，与 core.js 的 normalizeTlSettings 一致） */
function tlParseNames(raw) {
  const out = [];
  const push = (v) => {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (s && !out.includes(s)) out.push(s);
  };
  if (Array.isArray(raw)) raw.forEach(push);
  else String(raw === undefined || raw === null ? '' : raw).split(/[,，;；、]/).forEach(push);
  return out;
}
/** 模型里的 checkNames → 弹窗文本（逗号分隔） */
function tlNamesText(v) {
  if (Array.isArray(v)) return v.join(',');
  return String(v === undefined || v === null ? '' : v);
}
/** 弹窗文本「角色名,秒;…」→ { 角色名: ms }（格式不对的片段直接丢弃；秒 ×1000 取整，与 core.js 口径一致） */
function tlParseDelayTimes(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const n = Number(v);
      const name = String(k === undefined || k === null ? '' : k).trim();
      if (name && Number.isFinite(n)) out[name] = Math.max(0, Math.round(n));
    }
    return out;
  }
  for (const seg of String(raw === undefined || raw === null ? '' : raw).split(/[;；]/)) {
    const s = String(seg || '').trim();
    if (!s) continue;
    const m = /^([^,，]+)[,，]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
    if (m) out[m[1].trim()] = Math.max(0, Math.round(Number(m[2]) * 1000));
  }
  return out;
}
/** 模型里的 checkDelayTimes → 弹窗文本「角色名,秒;…」（默认钟离 1400ms → "钟离,1.4;"） */
function tlDelayTimesText(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return '';
  return Object.keys(v).map(k => `${k},${tlMsToSecText(v[k])};`).join('');
}

/** 哪些设置字段是数字（其余按字符串处理：scene / travelerGender / seed / damageNumberMode；布尔 / 列表 / 对象字段分别见上面的 TL_*_SETTING_FIELDS） */
function tlFieldIsNumber(field) {
  const f = String(field || '');
  if (!f) return false;
  if (f === 'seed' || f === 'scene' || f === 'travelerGender' || f === 'damageNumberMode' || f === 'fastCheckParams') return false;
  if (f.indexOf('cons.') === 0 || f.indexOf('er.') === 0) return true;
  return [
    'ping.min', 'ping.avg', 'ping.max',
    'ocr.min', 'ocr.avg', 'ocr.max',
    'ancient.min', 'ancient.avg', 'ancient.max',
    'transfer.min', 'transfer.avg', 'transfer.max',
    'startSlot', 'travelerElement', 'startEnergyPct', 'durationSec',
    'dropRate', 'lowHpThreshold', 'charHp', 'checkTimeMs',
    'blockCheckBeforeBattleSeconds', 'rotaryFactor', 'targetingIntervalMs',
    'checkPaimonMs', 'checkDelayMs', 'checkDetectMs', 'lockLostWaitMs',
  ].includes(f);
}

/** 命座默认跟随策略（策略里没有命座要求 → 0） */
function tlConsFromStrategy(name) {
  try {
    if (typeof consLevelOf === 'function') return Number(consLevelOf(state.strategy.actions, name)) || 0;
  } catch (e) { /* 忽略 */ }
  return 0;
}

/**
 * 设置字段的“模型值”（main.js 的 modelFieldValue 对 kind==='tl' 调它）。
 * 命座 / 充能没有显式设置时显示策略推导值 / 默认 200，保证控件与模型一致、写回不会误判。
 * 布尔 → boolean；checkNames → 数组；checkDelayTimes → 对象；毫秒字段仍返回模型单位（显示换算见 tlFormVal）。
 */
function tlSettingValue(field) {
  const tl = state.ui.timeline || {};
  const f = String(field || '');
  if (!f) return '';
  if (f === 'seed') return String(tl.seed === undefined || tl.seed === null ? '' : tl.seed);
  if (f.indexOf('cons.') === 0) {
    const name = f.slice(5);
    const stored = tl.cons ? Number(tl.cons[name]) : NaN;
    return Number.isFinite(stored) ? Math.round(stored) : tlConsFromStrategy(name);
  }
  if (f.indexOf('er.') === 0) {
    const name = f.slice(3);
    const stored = tl.er ? Number(tl.er[name]) : NaN;
    return Number.isFinite(stored) ? stored : 200;
  }
  // v0.19 检测 / 索敌调试项：类型化返回（不套用字符串兜底）
  if (TL_BOOL_SETTING_FIELDS.has(f)) return !!tlGetPath(tl, f);
  if (TL_LIST_SETTING_FIELDS.has(f)) return tlParseNames(tlGetPath(tl, f));
  if (TL_OBJECT_SETTING_FIELDS.has(f)) return tlParseDelayTimes(tlGetPath(tl, f));
  const v = tlGetPath(tl, f);
  if (v === undefined || v === null) return '';
  return v;
}

/** 设置字段 → 表单显示值（select / input 的 value 一律是字符串） */
function tlFormVal(field) {
  const f = String(field || '');
  const v = tlSettingValue(f);
  // 布尔 → 'true' / 'false'；数组 / 对象 → 弹窗里的文本格式
  if (f === 'checkNames') return tlNamesText(v);
  if (f === 'checkDelayTimes') return tlDelayTimesText(v);
  // 模型毫秒 → UI 秒（checkDelayMs / checkPaimonMs / checkDetectMs / lockLostWaitMs）
  if (TL_MS_SETTING_FIELDS.has(f)) return tlMsToSecText(v);
  if (v === undefined || v === null) return '';
  return String(v);
}

/** 把设置归一化到当前对象上（保留 `_` 开头的内存字段：_result/_axes/_simKey…） */
function tlNormalizeInPlace() {
  const old = state.ui.timeline || {};
  const norm = normalizeTlSettings(old);
  for (const k of Object.keys(old)) {
    if (k.charAt(0) === '_' && !(k in norm)) norm[k] = old[k];
  }
  state.ui.timeline = norm;
  return norm;
}

/**
 * 弹窗里的布尔 / 列表 / 对象字段写回后，把弹窗里被归一化规则改掉的联动控件同步过来
 * （典型：开启「旋转寻敌」后「敌人可见时跳过检测」会被源码口径强制关闭）。
 * 说明：不重渲染整个弹窗，避免打断用户正在输入的另一个字段。
 */
function tlSyncDebugControl(field) {
  const body = (typeof $ === 'function') ? $('modalBody') : null;
  if (!body || !body.querySelector) return;
  const el = body.querySelector(`[data-kind="tl"][data-field="${field}"]`);
  if (!el) return;
  const want = tlFormVal(field);
  if (String(el.value) !== want) el.value = want;
}

/**
 * 表单里的时间轴设置变化（main.js 的 tl 字段处理器调用）。
 * 只写 state.ui.timeline + LS_TIMELINE，然后排一次防抖重算；绝不触碰 state.strategy。
 */
function tlApplyFieldChange(field, rawValue) {
  const f = String(field || '');
  if (!f) return;
  const tl = state.ui.timeline || tlNormalizeInPlace();
  // v0.31：调试用选项字段已锁定为内置默认值，不再接受表单修改（即使通过脚本直接改控件也无效）
  if (typeof TL_DEBUG_SETTINGS_LOCKED !== 'undefined' && TL_DEBUG_SETTINGS_LOCKED
    && Object.prototype.hasOwnProperty.call(TL_LOCKED_DEBUG_DEFAULTS, f)) {
    tlNormalizeInPlace();
    state.ui.timeline._settingHint = '该项已锁定为编辑器内置默认值，不能修改。';
    return;
  }
  let typed = null;
  if (f === 'seed') {
    tl.seed = String(rawValue === undefined || rawValue === null ? '' : rawValue).trim().slice(0, 64);
  } else if (TL_BOOL_SETTING_FIELDS.has(f)) {
    // select 的值是 'true' / 'false'；checkbox 直接给 boolean —— 两种都接受
    tlSetPath(tl, f, rawValue === true || rawValue === 'true' || rawValue === '1' || rawValue === 'on');
  } else if (TL_LIST_SETTING_FIELDS.has(f)) {
    tlSetPath(tl, f, tlParseNames(rawValue));
  } else if (TL_OBJECT_SETTING_FIELDS.has(f)) {
    tlSetPath(tl, f, tlParseDelayTimes(rawValue));
  } else if (f === 'fastCheckParams') {
    tlSetPath(tl, f, String(rawValue === undefined || rawValue === null ? '' : rawValue).slice(0, 1000));
  } else if (TL_MS_SETTING_FIELDS.has(f)) {
    // UI 填秒、模型存毫秒：输入的秒 ×1000 取整写回（清空输入框时保持旧值，等用户输完）
    const txt = String(rawValue === undefined || rawValue === null ? '' : rawValue).trim();
    if (txt === '') return;
    const n = Number(txt);
    if (!Number.isFinite(n)) return;
    const ms = Math.max(0, Math.round(n * 1000));
    tlSetPath(tl, f, ms);
    typed = ms;
  } else if (tlFieldIsNumber(f)) {
    const txt = String(rawValue === undefined || rawValue === null ? '' : rawValue).trim();
    if (txt === '') return;              // 输入过程中被清空：保持旧值，等用户输完
    const n = Number(txt);
    if (!Number.isFinite(n)) return;
    tlSetPath(tl, f, n);
    typed = n;
  } else {
    tlSetPath(tl, f, String(rawValue === undefined || rawValue === null ? '' : rawValue));
  }
  tlNormalizeInPlace();
  // 每次改动先清掉上一次的自动修正提示（下面按需重新写；布尔 / 列表 / 对象字段也可能触发提示）
  state.ui.timeline._settingHint = '';
  // 与源码一致的互斥：开启「旋转寻敌」会关闭「敌人可见时跳过检测」（AutoFightConfig 的两个 partial changed 方法）
  if (f === 'rotateFind' || f === 'skipFightEndCheckWhenEnemyVisible') {
    tlSyncDebugControl('skipFightEndCheckWhenEnemyVisible');
    if (f === 'skipFightEndCheckWhenEnemyVisible' && !state.ui.timeline.skipFightEndCheckWhenEnemyVisible
      && state.ui.timeline.rotateFind) {
      state.ui.timeline._settingHint = '「旋转寻敌」与「敌人可见时跳过检测」互斥（按源码规则）：已自动关闭「敌人可见时跳过检测」。';
    }
  }
  // 输入值被判非法 / 超出范围 / 与 min≤avg≤max 冲突时，归一化会改掉它：给用户一句提示
  if (typed !== null) {
    const applied = Number(tlGetPath(state.ui.timeline, f));
    state.ui.timeline._settingHint = (Number.isFinite(applied) && Math.abs(applied - typed) > 1e-9)
      ? `「${f}」超出允许范围或与其它值冲突，已修正为 ${applied}（规则：min ≤ avg ≤ max，其它字段有各自范围）。`
      : '';
  }
  // 连续输入时节流写 LS_TIMELINE（设置不落策略草稿，也不该每敲一个字符就写一次本地存储）
  tlSaveSettingsSoon();
  tlScheduleSimulate(300);
  tlRenderStatus();
  tlSyncToolbar();
}
/* ---------------- 队伍 / 角色 ---------------- */

/** 角色 → 时序数据键（旅行者按设置里的元素解析成 TL_CHARS 的隐藏条目名） */
function tlSimCharKey(name) {
  const n = String(name || '');
  if (n !== '旅行者') return n;
  const el = Math.round(Number(state.ui.timeline && state.ui.timeline.travelerElement) || 1);
  const map = (typeof TL_TRAVELER !== 'undefined' && TL_TRAVELER && typeof TL_TRAVELER === 'object') ? TL_TRAVELER : null;
  if (map && map[el]) return String(map[el]);
  return TL_TRAVELER_KEYS[el] || TL_TRAVELER_KEYS[1];
}

/** 角色有没有时序数据（数据未加载时先不拦，交给引擎给明确报错） */
function tlHasTimeline(name) {
  const chars = (typeof TL_CHARS !== 'undefined' && TL_CHARS && typeof TL_CHARS === 'object') ? TL_CHARS : null;
  if (chars) return !!chars[tlSimCharKey(name)];
  const noTl = (typeof TL_NO_TIMELINE !== 'undefined' && Array.isArray(TL_NO_TIMELINE)) ? TL_NO_TIMELINE : null;
  if (noTl) return !noTl.includes(name);
  return true;
}

/** 当前队伍的角色元素色（角色数据优先，其次 AVATARS） */
function tlCharEl(name) {
  const data = (typeof TL_CHARS !== 'undefined' && TL_CHARS && typeof TL_CHARS === 'object') ? TL_CHARS[tlSimCharKey(name)] : null;
  if (data && Number.isFinite(Number(data.el))) return Number(data.el);
  const av = (typeof getAvatar === 'function') ? getAvatar(name) : null;
  return av && Number.isFinite(Number(av.code)) ? Number(av.code) : 0;
}

/** 队伍校验（历史设计文档 §6.1 空状态 / 队伍校验）：返回 null 或 { level, block, text } */
function tlTeamIssue(team) {
  const t = (team || []).slice(0, 4);
  if (t.length < 4) return { level: 'info', block: true, text: `请先选择 4 人队伍（当前 ${t.length}/4）。` };
  if (new Set(t).size !== t.length) {
    return { level: 'warn', block: true, text: `队伍里有重复角色（${uniq(t.filter((n, i) => t.indexOf(n) !== i)).join('、')}）：同一个角色只能出现一次。` };
  }
  if (t.includes('奇偶·男性') && t.includes('奇偶·女性')) {
    return { level: 'warn', block: true, text: '「奇偶·男性」与「奇偶·女性」不能同队。' };
  }
  if (t.filter(n => n === '旅行者').length > 1) {
    return { level: 'warn', block: true, text: '「旅行者」只能有一位。' };
  }
  const noTl = t.filter(n => !tlHasTimeline(n));
  if (noTl.length) {
    return { level: 'warn', block: true, text: uniq(noTl).map(n => `${n} 暂无时序数据，暂不支持时间轴预览`).join('；') + '。' };
  }
  return null;
}

/** 队伍 → 实际参战角色（模拟引擎没回 chars 时给轴聚合用的兜底） */
function tlResolvedChars(team) {
  return (team || []).slice(0, 4).map((name, i) => ({
    key: tlSimCharKey(name),
    name,
    el: tlCharEl(name),
    slot: i,
  }));
}

/**
 * 队伍是否包含旅行者 / 奇偶（Q35）。
 * 只有这时才显示「旅行者性别 / 元素」；隐藏时不改动已存储的值。
 */
function tlTeamHasTraveler(team) {
  const t = team || [];
  return t.includes('旅行者') || t.includes('奇偶·男性') || t.includes('奇偶·女性');
}

/* ---------------- 模拟：设置快照 / 缓存键 / 防抖 ---------------- */

/** 从 state.ui.timeline 生成给 tlSimulate 的设置（命座 / 充能按队伍成员补齐） */
function tlSimSettings() {
  const tl = normalizeTlSettings(state.ui.timeline || {});
  const team = (state.ui.team || []).slice(0, 4);
  const cons = {};
  const er = {};
  for (const n of team) {
    const c = (tl.cons && tl.cons[n] !== undefined) ? Number(tl.cons[n]) : tlConsFromStrategy(n);
    cons[n] = Math.round(clamp(Number.isFinite(Number(c)) ? Number(c) : 0, 0, 6));
    const e = tl.er ? Number(tl.er[n]) : NaN;
    er[n] = Number.isFinite(e) ? clamp(e, 0, 500) : 200;   // Q36：元素充能效率 0–500%
  }
  tl.cons = cons;
  tl.er = er;
  return tl;
}

/** 影响模拟结果的输入（队伍 + 设置 + seed）的快照键；缩放 / 折叠不算 */
function tlSimKey() {
  const tl = state.ui.timeline || {};
  let part;
  try {
    const st = tlSimSettings();
    part = JSON.stringify({
      team: (state.ui.team || []).slice(0, 4),
      seed: String(tl.seed === undefined || tl.seed === null ? '' : tl.seed),
      ping: st.ping, ocr: st.ocr, ancient: st.ancient, transfer: st.transfer,
      scene: st.scene, startSlot: st.startSlot,
      travelerGender: st.travelerGender, travelerElement: st.travelerElement,
      startEnergyPct: st.startEnergyPct, durationSec: st.durationSec,
      dropRate: st.dropRate, lowHpThreshold: st.lowHpThreshold, charHp: st.charHp,
      cons: st.cons, er: st.er,
      // v0.19 检测 / 索敌调试项：改动必须触发重新模拟
      fightFinishDetect: st.fightFinishDetect, fastCheck: st.fastCheck, rotateFind: st.rotateFind,
      checkAfterSwitchAvatar: st.checkAfterSwitchAvatar,
      skipFightEndCheckWhenEnemyVisible: st.skipFightEndCheckWhenEnemyVisible,
      checkPaimonEnabled: st.checkPaimonEnabled,
      combatTargeting: st.combatTargeting,
      fastCheckParams: st.fastCheckParams,
      checkTimeMs: st.checkTimeMs, checkNames: st.checkNames,
      blockCheckBeforeBattleSeconds: st.blockCheckBeforeBattleSeconds,
      checkPaimonMs: st.checkPaimonMs, rotaryFactor: st.rotaryFactor,
      checkBeforeBurst: st.checkBeforeBurst, isFirstCheck: st.isFirstCheck,
      checkDelayMs: st.checkDelayMs, checkDelayTimes: st.checkDelayTimes,
      checkDetectMs: st.checkDetectMs,
      lockLostWaitMs: st.lockLostWaitMs, targetingIntervalMs: st.targetingIntervalMs,
      damageNumberMode: st.damageNumberMode,
    });
  } catch (e) { part = String(Math.random()); }
  return part;
}

/**
 * 设置写 LS_TIMELINE 的节流：输入框连续输入时最多每 300ms 落一次本地存储（尾部补一次），
 * 避免每敲一个字符就 JSON.stringify + localStorage.setItem。
 */
function tlSaveSettingsSoon() {
  clearTimeout(app._tlSaveTimer);
  app._tlSaveTimer = setTimeout(() => {
    app._tlSaveTimer = null;
    saveTlSettings(state.ui.timeline);
  }, 300);
}

/** 300ms 防抖：期间显示「计算中…」 */
function tlScheduleSimulate(delay) {  const tl = state.ui.timeline;
  if (!tl) return;
  clearTimeout(app._tlSimTimer);
  // 队伍不合法：不用等 300ms，直接把原因显示出来（模拟引擎也会拒绝，这里先给即时反馈）
  const issue = tlTeamIssue((state.ui.team || []).slice(0, 4));
  if (issue && issue.block) {
    tl._computing = false;
    tl._issue = issue;
    tl._result = null;
    tl._axes = null;
    tl._simKey = tlSimKey();
    tlRenderResultRegions();
    tlSyncToolbar();
    return;
  }
  tl._computing = true;
  tl._simError = '';
  tlRenderStatus();
  const wait = Number.isFinite(Number(delay)) ? Math.max(0, Number(delay)) : 300;
  app._tlSimTimer = setTimeout(() => {
    app._tlSimTimer = null;
    tlRunSimulate(false);
  }, wait);
}

/**
 * 跑一次模拟（并聚合成轴）。结果只放内存；异常都转成界面上的错误提示，不抛给调用方。
 * @param {boolean} force true = 用户点了「重新模拟」，即使不在本页也跑
 */
function tlRunSimulate(force) {
  const tl = state.ui.timeline;
  if (!tl) return;
  clearTimeout(app._tlSimTimer);
  app._tlSimTimer = null;
  if (!force && state.ui.tab !== 'timeline') { tl._computing = false; return; }
  tl._computing = false;
  tl._simError = '';
  tl._axesError = '';
  const team = (state.ui.team || []).slice(0, 4);
  const issue = tlTeamIssue(team);
  if (issue && issue.block) {
    tl._issue = issue;
    tl._result = null;
    tl._axes = null;
    tl._simKey = tlSimKey();
    tlRenderResultRegions();
    tlSyncToolbar();
    return;
  }
  tl._issue = null;
  if (typeof tlSimulate !== 'function') {
    tl._simError = '模拟引擎未就绪（timeline_sched.js 未加载）。';
    tl._result = null;
    tl._axes = null;
    tlRenderResultRegions();
    tlSyncToolbar();
    return;
  }
  const settings = tlSimSettings();
  const key = tlSimKey();
  const seedText = String(tl.seed === undefined || tl.seed === null ? '' : tl.seed).trim();
  const seed = seedText === '' ? undefined : (Number(seedText) >>> 0);
  const t0 = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0;
  let res = null;
  try {
    res = tlSimulate({ strategy: state.strategy, team, settings, seed });
  } catch (e) {
    tl._simError = '模拟失败：' + (e && e.message ? e.message : String(e));
    tl._result = null;
    tl._axes = null;
    tlRenderResultRegions();
    tlSyncToolbar();
    return;
  }
  tl._simMs = Math.max(0, ((typeof Date !== 'undefined' && Date.now) ? Date.now() : 0) - t0);
  tl._simKey = key;
  if (!res || typeof res !== 'object') {
    tl._simError = '模拟引擎没有返回结果。';
    tl._result = null;
    tl._axes = null;
  } else {
    tl._result = res;
    if (res.ok === false) {
      tl._simError = String(res.error || '模拟失败（引擎未给出原因）');
      tl._axes = null;
    } else {
      if (typeof tlBuildAxes === 'function') {
        try {
          const chars = (Array.isArray(res.chars) && res.chars.length) ? res.chars : tlResolvedChars(team);
          tl._axes = tlBuildAxes(res.events || [], {
            chars,
            durationMs: Number(res.durationMs) || (Number(settings.durationSec) || 120) * 1000,
            buffs: (typeof TL_STATUSES !== 'undefined' && TL_STATUSES) ? TL_STATUSES : {},
            charsData: (typeof TL_CHARS !== 'undefined' && TL_CHARS) ? TL_CHARS : {},
          });
        } catch (e) {
          tl._axes = null;
          tl._axesError = '轴聚合失败：' + (e && e.message ? e.message : String(e));
        }
      } else {
        tl._axesError = '轴聚合模块未就绪（timeline_axes.js 未加载）。';
      }
    }
  }
  tlRenderResultRegions();
  tlSyncToolbar();
}

/* ---------------- 渲染：整页骨架 ---------------- */

/** 动作轴预览页的渲染入口（main.js 的 app.panels.timeline.render） */
function renderTimelinePanel() {
  const pane = $('paneTimeline');
  if (!pane) return;
  // P5：整页重建会替换 #tlChartWrap，必须在 innerHTML 之前记下横向滚动位置（内存字段，不落盘、不参与 tlSimKey）
  tlRecordScrollLeft();
  const tl = state.ui.timeline || tlNormalizeInPlace();
  const team = (state.ui.team || []).slice(0, 4);
  const issue = tlTeamIssue(team);
  pane.innerHTML = tlTeamCardHtml(team, issue) + tlChartCardHtml(tl, issue) + tlSettingsCardHtml(tl, team);
  tlRenderResultRegions();
  tlSyncToolbar();
  const key = tlSimKey();
  // 只有本页激活时才自动重算（别的页 refresh 到 timeline 时先只画骨架），避免后台白跑 120s 模拟；
  // 队伍本身不合法时不需要模拟，直接把校验原因显示出来（否则会先闪一下“计算中…”）。
  if (state.ui.tab === 'timeline' && !tl._computing && key !== tl._simKey) {
    if (issue && issue.block) {
      tl._issue = issue;
      tl._simKey = key;
      tl._result = null;
      tl._axes = null;
      tlRenderResultRegions();
    } else {
      tlScheduleSimulate(300);
    }
  }
}

/** 队伍区 */
function tlTeamCardHtml(team, issue) {
  const slots = [0, 1, 2, 3].map((i) => {
    const n = team[i];
    if (!n) return `<div class="tl-slot tl-slot-empty"><span class="pill">${i + 1} 号位</span><span class="dim">未选择</span></div>`;
    return `<div class="tl-slot">
      <span class="pill">${i + 1} 号位</span>
      <span class="tl-slot-name">${avatarLabel(n)}</span>
      ${tlHasTimeline(n) ? '' : '<span class="badge warn">无时序数据</span>'}
      <button class="mini" data-act="tl-slot-up" data-idx="${i}" ${i === 0 ? 'disabled' : ''} title="上移">↑</button>
      <button class="mini" data-act="tl-slot-down" data-idx="${i}" ${i === 3 || !team[i + 1] ? 'disabled' : ''} title="下移">↓</button>
      <button class="mini" data-act="tl-slot-remove" data-idx="${i}" title="移出队伍">×</button>
    </div>`;
  }).join('');
  const teamFull = team.length === 4;
  return `<div class="card">
    <h3>选择队伍角色 <span class="hint">与「优先级预览」共享同一支队伍；保存 / 加载队伍也共用同一份本地数据</span></h3>
    <div class="row mb">
      <button class="mini" data-act="team-edit">选择 4 人队伍…</button>
      <button class="mini" data-act="team-save">保存队伍</button>
      <button class="mini" data-act="team-load">加载队伍</button>
      <button class="mini" data-act="team-clear">清空</button>
      ${teamFull ? '<span class="badge ok">已选 4/4</span>' : `<span class="badge warn">已选 ${team.length}/4</span>`}
      <span class="hint">1–4 号位顺序 = 模拟里的队伍槽位（起手角色按设置里的「起手角色」取）。</span>
    </div>
    <div class="tl-team">${slots}</div>
    ${issue && issue.block ? `<div class="${issue.level === 'warn' ? 'warnbox' : 'hint'}" style="margin-top:8px">${esc(issue.text)}</div>` : ''}
  </div>`;
}

/** 时间轴卡片（工具栏 + 状态 + 图表 + 摘要 + 诊断的挂载点） */
function tlChartCardHtml(tl, issue) {
  const blocked = !!(issue && issue.block);
  const collapsed = tl.collapsed || {};
  return `<div class="card">
    <h3>战斗时间轴预览 <span class="hint">按当前策略 / 队伍 / 设置模拟出的动作轴、指令轴、增益轴、CD 轴；只在这里预览，不改策略</span></h3>
    <div class="row mb">
      <button class="mini primary" data-act="tl-rerun" ${blocked ? 'disabled' : ''}>重新模拟</button>
      <label class="f">seed <input class="mono tl-num" style="width:110px" data-kind="tl" data-field="seed" value="${attr(tlFormVal('seed'))}" placeholder="留空 = 自动"></label>
      <span class="tl-divider"></span>
      <span class="hint">缩放</span>
      <button class="mini" data-act="tl-zoom-out" title="缩小（最小 0.2×）" aria-label="缩小时间轴">−</button>
      <span class="pill" id="tlZoomVal" title="当前缩放（默认 10×，范围 0.2×–20×）">${tlZoomLabel(tl.zoom)}</span>
      <button class="mini" data-act="tl-zoom-in" title="放大（最大 20×）" aria-label="放大时间轴">+</button>
      <button class="mini" data-act="tl-zoom-reset" title="重置回默认值 10×（不随容器宽度变化）">重置回默认值</button>
      <span class="tl-divider"></span>
      <button class="chip ${collapsed.buff ? '' : 'on'}" id="tlChipBuff" data-act="tl-toggle-buff" title="整体折叠 / 展开增益轴（快捷键 1）">增益轴</button>
      <button class="chip ${collapsed.cd ? '' : 'on'}" id="tlChipCd" data-act="tl-toggle-cd" title="整体折叠 / 展开 CD 轴（快捷键 2）">CD 轴</button>
      <span class="hint">快捷键：1 折叠增益轴 · 2 折叠 CD 轴 · Shift+1…0 折叠单类（仅本页、非输入框焦点时）</span>
    </div>
    <div id="tlStatus"></div>
    <div id="tlChartWrap"></div>
    <div id="tlSummary"></div>
    <div id="tlDiag"></div>
    <div class="warnbox tl-disclaimer" id="tlDisclaimer" role="note">⚠ 本时间轴仅供参考，所用模拟机制与游戏和 BGI 的实际机制存在较大差别，不能说明该战斗策略在 BGI 中实际运行的效果</div>
  </div>`;
}

/** 设置表单：字段统一 data-kind="tl" data-field="<点路径>" */
function tlSettingsCardHtml(tl, team) {
  const range = (name, path, lo, hi, title) => `<span class="tl-set-group">
      <span class="tl-set-name">${esc(name)}</span>
      <label class="f" title="${esc(title)} 最小值">最小 <input type="number" class="tl-num" data-kind="tl" data-field="${path}.min" value="${attr(tlFormVal(path + '.min'))}" min="${lo}" max="${hi}"></label>
      <label class="f" title="${esc(title)} 平均值">平均 <input type="number" class="tl-num" data-kind="tl" data-field="${path}.avg" value="${attr(tlFormVal(path + '.avg'))}" min="${lo}" max="${hi}"></label>
      <label class="f" title="${esc(title)} 最大值">最大 <input type="number" class="tl-num" data-kind="tl" data-field="${path}.max" value="${attr(tlFormVal(path + '.max'))}" min="${lo}" max="${hi}"></label>
    </span>`;
  const sel = (name, field, options, value, title) => `<label class="f tl-set" title="${esc(title || name)}">${esc(name)}
      <select data-kind="tl" data-field="${field}">${options.map(([v, t]) => `<option value="${attr(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const num = (name, field, value, lo, hi, title, step) => `<label class="f tl-set" title="${esc(title || name)}">${esc(name)}
      <input type="number" class="tl-num" data-kind="tl" data-field="${field}" value="${attr(value)}" min="${lo}" max="${hi}"${step ? ` step="${step}"` : ''}></label>`;

  const sceneVal = TL_SCENE_VALUES.includes(tl.scene) ? tl.scene : 'overworld';
  const genderVal = TL_GENDER_VALUES.includes(tl.travelerGender) ? tl.travelerGender : '荧';
  const travelerElOptions = ELEMENTS.filter(e => e.code >= 1 && e.code <= 7).map(e => [e.code, e.name + '元素']);
  const charRows = (team || []).map((n) => `<span class="tl-set-group">
      <span class="tl-set-name">${avatarLabel(n)}</span>
      <label class="f" title="角色命座（默认跟随策略里的命座要求）">命座
        <select data-kind="tl" data-field="cons.${attr(n)}">${[0, 1, 2, 3, 4, 5, 6].map(k => `<option value="${k}" ${String(k) === String(tlFormVal('cons.' + n)) ? 'selected' : ''}>${k} 命</option>`).join('')}</select></label>
      <label class="f" title="元素充能效率（%），范围 0–500">充能 <input type="number" class="tl-num" data-kind="tl" data-field="er.${attr(n)}" value="${attr(tlFormVal('er.' + n))}" min="0" max="500"> %</label>
    </span>`).join('');
  // Q35：旅行者性别 / 元素只在队伍含旅行者或奇偶时出现；隐藏时保留已存储的值
  const showTraveler = tlTeamHasTraveler(team);
  return `<div class="card">
    <h3>时间轴模拟设置 <span class="hint">只保存在浏览器本地（LS_TIMELINE），不进战斗策略、不触发策略草稿保存</span>
      <button class="mini" data-act="tl-view-battle-settings" title="查看本编辑器内置采用的 BGI 战斗设置项原文（只读）">查看模拟中采用的战斗设置</button>
      <button class="mini" data-act="tl-debug-settings" title="只用于调试、校准的选项，统一收进弹窗" hidden>调试用选项…</button></h3>
    <div class="tl-settings">
      ${range('ping（ms）', 'ping', 0, 500, '网络延迟')}
      ${sel('战斗场景', 'scene', TL_SCENE_OPTIONS, sceneVal, '影响战斗结束检测的行为')}
      ${range('OCR识别用时（ms）', 'ocr', 0, 500, '对应 BGI 推理设备设置中的「OCR文字识别」性能检测项')}
      ${range('古树检测用时（ms）', 'ancient', 0, 500, '对应 BGI 推理设备设置中的「古树检测」性能检测项')}
      ${sel('起手角色', 'startSlot', [['1', '1 号位'], ['2', '2 号位'], ['3', '3 号位'], ['4', '4 号位']], String(tl.startSlot), '战斗开始时操作的角色槽位')}
      ${showTraveler ? sel('旅行者性别', 'travelerGender', [['荧', '荧'], ['空', '空']], genderVal, 'v1 只记录设置，帧表相同') : ''}
      ${showTraveler ? sel('旅行者元素', 'travelerElement', travelerElOptions, String(tl.travelerElement), '决定旅行者用哪套时序数据') : ''}
      ${num('初始元素能量（%）', 'startEnergyPct', tlFormVal('startEnergyPct'), 0, 100, '每名参战角色的初始能量百分比')}
      ${num('模拟持续时间（秒）', 'durationSec', tlFormVal('durationSec'), 10, 600, '超过后模拟结束；范围 10–600')}
      ${num('敌人掉落微粒倍率（%）', 'dropRate', tlFormVal('dropRate'), 0, 500, '敌人掉球的倍率')}
      ${range('转火间隔（秒）', 'transfer', 1, 60, '由于敌人被击败，导致需要转移攻击目标的间隔；范围 1–60')}
    </div>
    <hr>
    <div class="hint" style="margin-top:0"><b>战斗结束检测</b>（BGI 界面名称；其余检测 / 视觉识别项采用编辑器内置默认值）</div>
    <div class="tl-settings">
      ${num('开战后一段时间阻断战斗结束检查（秒）', 'blockCheckBeforeBattleSeconds', tlFormVal('blockCheckBeforeBattleSeconds'), 0, 10, 'BlockCheckBeforeBattleSeconds：开战后先阻断（静默跳过）战斗结束检查的秒数，范围 0–10 秒；0 = 不阻断；默认 1 秒（按你实际 BGI 战斗设置）', '0.1')}
    </div>
    ${team.length ? `<hr><div class="tl-settings">
      ${charRows}
    </div>` : '<div class="hint" style="margin-top:6px">选满队伍后，这里会出现每名角色的命座 / 元素充能效率设置。</div>'}
    <div class="row" style="margin-top:10px">
      ${team.length ? `<button class="mini" data-act="tl-sync-cons" title="按策略里的命座要求重新推导命座，并把元素充能效率重置回默认值 200%（战斗策略里不包含充能效率信息）">重新从策略同步命座并重置充能</button>` : ''}
      <button class="mini" data-act="tl-reset-defaults" title="把「时间轴模拟设置」的全部设置恢复为默认值；不重置角色命座、元素充能效率、旅行者性别 / 元素、缩放与折叠状态">将设置重置回默认值</button>
    </div>
    <div class="hint" style="margin-top:8px">「min ≤ avg ≤ max」不满足时会以 avg 为准自动修正。敌人攻击间隔固定 1/5/10 秒，不提供设置。除「开战后一段时间阻断战斗结束检查（秒）」外，其余检测 / 视觉识别项采用编辑器内置默认值。</div>
  </div>`;
}

/**
 * 「调试用选项…」弹窗内容（Q35）：只用于调试 / 校准的项统一放这里，
 * 主设置区不再出现；字段仍然是 data-kind="tl"，照样只写 state.ui.timeline + LS_TIMELINE。
 * v0.19：按 BGI 界面名称 / 分组显示「战斗结束检测相关设置」与「战斗中视觉识别配置」，
 * 默认值口径 = 内置默认战斗设置（用户实际 BGI 设置），不是 BGI 源码默认值。
 */
function tlDebugSettingsBodyHtml() {
  const tl = state.ui.timeline || {};
  // v0.31：「调试用选项」已隐藏且设置锁死；弹窗保留以便未来恢复（解除锁定时去掉 disabled，控件恢复可编辑）
  const debugLocked = (typeof TL_DEBUG_SETTINGS_LOCKED !== 'undefined') && TL_DEBUG_SETTINGS_LOCKED;
  const lockAttr = debugLocked ? ' disabled' : '';
  const lowHp = Number(tl.lowHpThreshold) === 33 ? '33' : '30';
  const opt = (v, t) => `<option value="${v}" ${lowHp === v ? 'selected' : ''}>${t}</option>`;
  // 布尔：是 / 否
  const boolSel = (name, field, title) => {
    const cur = String(tlFormVal(field));
    return `<label class="f tl-set" title="${esc(title)}">${esc(name)}
      <select data-kind="tl" data-field="${field}"${lockAttr}>
        <option value="true" ${cur === 'true' ? 'selected' : ''}>是</option>
        <option value="false" ${cur === 'false' ? 'selected' : ''}>否</option>
      </select></label>`;
  };
  const text = (name, field, placeholder, title, width) => `<label class="f tl-set" title="${esc(title)}">${esc(name)}
      <input class="mono" style="width:${width || 180}px" data-kind="tl" data-field="${field}" value="${attr(tlFormVal(field))}" placeholder="${attr(placeholder)}"${lockAttr}></label>`;
  // 数字输入：秒字段 / 毫秒字段都由 tlFormVal 负责换算成“UI 显示单位”
  const numInput = (name, field, lo, hi, step, title) => `<label class="f tl-set" title="${esc(title)}">${esc(name)}
      <input type="number" class="tl-num" data-kind="tl" data-field="${field}" value="${attr(tlFormVal(field))}" min="${lo}" max="${hi}" step="${step}"${lockAttr}></label>`;
  const enumSel = (name, field, options, title) => {
    const cur = String(tlFormVal(field));
    return `<label class="f tl-set" title="${esc(title)}">${esc(name)}
      <select data-kind="tl" data-field="${field}"${lockAttr}>${options.map(([v, t]) => `<option value="${attr(v)}" ${cur === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  };
  return `<div class="hint mb">${debugLocked
    ? '这些是调试 / 校准项，采用本编辑器内置的默认战斗设置（不是 BGI 源码默认值）；当前版本已锁定，不可修改。'
    : '这些是调试 / 校准项，默认值按本编辑器内置的默认战斗设置（不是 BGI 源码默认值）；改动会重新模拟，但不写策略草稿（只保存到浏览器本地 LS_TIMELINE，不进战斗策略）。后续新增的调试专用项也统一放这里，不再出现在主设置区。'}</div>
    <div class="tl-settings">
      <label class="f tl-set" title="low-hp 条件判定用的血量阈值；源码实际是单像素红血，社区资料多为 30%，不是官方精确值">低血阈值
        <select data-kind="tl" data-field="lowHpThreshold"${lockAttr}>${opt('30', '30%')}${opt('33', '33%')}</select></label>
      <label class="f tl-set" title="护盾 / 治疗 / 百分比换算用的角色默认血量；范围 1–200000">角色默认血量
        <input type="number" class="tl-num" data-kind="tl" data-field="charHp" value="${attr(tlFormVal('charHp'))}" min="1" max="200000"${lockAttr}></label>
    </div>
    <div class="hint" style="margin-top:10px"><b>战斗结束检测相关设置</b>（BGI 界面名称 / 顺序）</div>
    <div class="tl-settings">
      ${boolSel('自动检测战斗结束', 'fightFinishDetect', 'FightFinishDetectEnabled：FastCheck 与 check 指令的总开关（JSON 策略路径生效）')}
      ${boolSel('更快触发战斗结束检查', 'fastCheck', 'FinishDetectConfig.FastCheckEnabled：主循环命中后快速检测战斗是否结束')}
      ${text('更快触发战斗结束检查参数', 'fastCheckParams', '0.4', '填秒数时按间隔触发（纯数字 = CheckTime 秒，会覆盖第 13 项检查延时）；填人名时该角色动作后触发；多项分号分隔。默认 0.4', 220)}
      ${boolSel('切人后再执行战斗结束检查', 'checkAfterSwitchAvatar', 'CheckAfterSwitchAvatar：切人后（而非切人前）做检测；切人且角色变化时的前延时固定 50ms')}
      ${boolSel('敌人可见时跳过战斗结束检查', 'skipFightEndCheckWhenEnemyVisible', 'SkipFightEndCheckWhenEnemyVisible：敌人血条可见时跳过检测（连续跳过上限 5 次）；与「旋转寻找敌人位置」互斥，开启旋转寻敌时会被强制关闭')}
      ${boolSel('派蒙辅助检测', 'checkPaimonEnabled', 'PaimonEndCheckEnabled：按 L 后先检测派蒙是否可见，可见则提前返回（务必开启，不可遮挡左上角派蒙图标）')}
      ${numInput('派蒙检测延时（秒）', 'checkPaimonMs', 0, 10, 0.01, 'PaimonEndCheckDelay：派蒙提前返回路径的等待（模型存毫秒，界面按秒填写；默认 0.2 秒）')}
      ${boolSel('旋转寻找敌人位置', 'rotateFind', 'RotateFindEnemyEnabled：检测前先旋转视角寻敌；与「敌人可见时跳过战斗结束检查」互斥')}
      ${numInput('旋转速度（1–13，越大越快；默认 12）', 'rotaryFactor', 1, 13, 1, 'RotaryFactor：旋转速度条 1–13 整数，越大越快；用户设置「拉到最右边再往左拉一格」= 12')}
      ${boolSel('Q 前检测', 'checkBeforeBurst', 'CheckBeforeBurst：JSON 策略路径不读取，仅记录设置（TXT 路径才使用）')}
      ${boolSel('尝试面向敌人', 'isFirstCheck', 'IsFirstCheck：JSON 策略路径不读取，仅记录设置（TXT 路径才使用）')}
      ${numInput('检查战斗结束的延时（秒）', 'checkDelayMs', 0, 10, 0.01, 'CheckEndDelay：打开编队界面前的全局检测延时（模型存毫秒，界面按秒填写；默认 0.4 秒）')}
      ${text('检查战斗结束的延时（角色覆盖，格式「角色,秒;…」）', 'checkDelayTimes', '钟离,1.4;', 'DelayTimes：每个角色检测前的额外延时，格式「角色,秒;…」，秒 ×1000 存为模型毫秒；默认钟离 1.4 秒', 300)}
      ${numInput('按键触发后检查延时（秒）', 'checkDetectMs', 0, 10, 0.01, 'BeforeDetectDelay：按 L 后到像素检测的延时（模型存毫秒，界面按秒填写；默认 0.4 秒）')}
    </div>
    <div class="hint" style="margin-top:10px"><b>战斗中视觉识别配置</b>（BGI 界面名称 / 顺序）</div>
    <div class="tl-settings">
      ${boolSel('战斗中持续索敌', 'combatTargeting', 'EnableCombatTargeting：后台持续索敌（世界BOSS 的接近 / 脱锁旋转事件；不阻塞主循环）')}
      ${numInput('脱锁等待时间（秒）', 'lockLostWaitMs', 0, 5, 0.1, 'LockLostWaitTime：看不见目标超过该时间才转视角（模型存毫秒，界面按秒填写；默认 0.5 秒）')}
      ${enumSel('伤害数字识别模式', 'damageNumberMode', [['disable', '禁用'], ['ocr', 'OCR 识别'], ['color', '颜色识别']], 'DamageNumberRecognitionMode：只影响后台索敌的可见性判定路径；「禁用」不产生伤害数字接近事件')}
      ${numInput('索敌识别间隔（毫秒）', 'targetingIntervalMs', 10, 1000, 10, 'TargetingDetectionInterval：后台索敌循环间隔（毫秒），范围 10–1000；v1 按主循环轮次近似')}
    </div>
    <div class="hint" style="margin-top:8px">敌人攻击间隔固定 1 / 5 / 10 秒，不提供设置。</div>`;
}

/**
 * 「查看模拟中采用的战斗设置」弹窗正文（v0.31）：
 * 只读展示内嵌的 BGI 战斗设置项原文（仅 §1 代码块：BGI的战斗设置项开始 … 结束 两行标记之间的全部内容；
 * TL_DEFAULT_BATTLE_SETTINGS_TEXT 由同步脚本从默认战斗设置文档中按标记提取、逐字写入）。
 * 不改写、不摘要；运行时只读内嵌常量，不读取外部文件。
 */
function tlDefaultBattleSettingsBodyHtml() {
  const raw = (typeof TL_DEFAULT_BATTLE_SETTINGS_TEXT === 'string') ? TL_DEFAULT_BATTLE_SETTINGS_TEXT : '';
  return `<div class="hint mb">以下为编辑器内采用的 BGI 战斗设置项，当前版本暂不提供编辑</div>
    <pre class="tl-default-settings-doc" style="margin:0;padding:10px 12px;max-height:56vh;overflow:auto;white-space:pre-wrap;word-break:break-word;font-family:Consolas,ui-monospace,monospace;font-size:12px;line-height:1.6;background:var(--bg);border:1px solid var(--line);border-radius:6px">${esc(raw)}</pre>`;
}

/* ---------------- 渲染：状态 / 图表 / 摘要 / 诊断 ---------------- */

/** 只重画“结果区”（状态、图表、摘要、诊断），不碰工具栏与设置表单 → 不会打断输入焦点 */
function tlRenderResultRegions() {
  tlRenderStatus();
  tlRenderChart();
  tlRenderSummary();
  tlRenderDiag();
}

/** 状态条：计算中 / 引擎未就绪 / 错误 / 完成 */
function tlRenderStatus() {
  const box = $('tlStatus');
  if (!box) return;
  const tl = state.ui.timeline || {};
  const team = (state.ui.team || []).slice(0, 4);
  const issue = tl._issue || tlTeamIssue(team);
  const engineReady = typeof tlSimulate === 'function';
  const dataReady = (typeof TL_CHARS !== 'undefined');
  let html = '';
  if (tl._computing) {
    html = '<div class="row mb"><span class="badge warn">计算中…</span><span class="hint">正在按当前队伍与设置模拟，请稍候（不阻塞其它操作）。</span></div>';
  } else if (tl._simError) {
    html = `<div class="errbox mb">${esc(tl._simError)}</div>`;
  } else if (issue && issue.block) {
    html = `<div class="${issue.level === 'warn' ? 'warnbox' : 'hint'} mb">${esc(issue.text)}</div>`;
  } else if (!engineReady) {
    html = '<div class="warnbox mb">模拟引擎未就绪（timeline_sched.js 未加载）：页面结构可用，但暂时不能模拟。</div>';
  } else if (!dataReady) {
    html = '<div class="warnbox mb">时序数据未就绪（data_timeline.js 未加载 / 未生成）：暂时不能模拟。</div>';
  } else if (tl._result && tl._result.ok) {
    const seedTxt = (tl._result.seed !== undefined && tl._result.seed !== null) ? String(tl._result.seed) : (String(tl.seed || '').trim() || '自动');
    const dur = tl._axes ? tl._axes.durationMs : (Number(tl._result.durationMs) || 0);
    html = `<div class="row mb"><span class="badge ok">模拟完成</span>
      <span class="hint">seed=${esc(seedTxt)} · 时长 ${(dur / 1000).toFixed(1)}s · 墙钟 ${tl._simMs === undefined ? '—' : tl._simMs + 'ms'} · 事件 ${Array.isArray(tl._result.events) ? tl._result.events.length : 0} 个</span></div>`;
  } else if (tl._result && tl._result.ok === false) {
    html = `<div class="errbox mb">${esc(String(tl._result.error || '模拟失败'))}</div>`;
  } else {
    html = '<div class="hint mb">还没有模拟结果：点上方「重新模拟」。</div>';
  }
  // 设置被自动修正（clamp / min≤avg≤max）时的提示
  if (tl._settingHint) html += `<div class="hint">提示：${esc(tl._settingHint)}</div>`;
  box.innerHTML = html;
}

/** 空状态（图表区没有轴数据时的提示） */
function tlEmptyStateHtml(tl, issue) {
  if (tl._simError) return `<div class="tl-empty"><div class="errbox">${esc(tl._simError)}</div></div>`;
  if (issue && issue.block) return `<div class="tl-empty"><div class="${issue.level === 'warn' ? 'warnbox' : 'hint'}">${esc(issue.text)}</div></div>`;
  if (tl._computing) return '<div class="tl-empty"><span class="badge warn">计算中…</span><div class="hint" style="margin-top:6px">首次模拟需要一点时间（目标 &lt; 300ms）。</div></div>';
  if (typeof tlSimulate !== 'function') return '<div class="tl-empty"><div class="warnbox">模拟引擎未就绪（timeline_sched.js 未加载）。</div></div>';
  if (typeof TL_CHARS === 'undefined') return '<div class="tl-empty"><div class="warnbox">时序数据未就绪（data_timeline.js 未生成）。</div></div>';
  if (tl._axesError) return `<div class="tl-empty"><div class="errbox">${esc(tl._axesError)}</div></div>`;
  return '<div class="tl-empty"><div class="hint">还没有时间轴数据：点上方「重新模拟」。</div></div>';
}

/** 图表：左侧 sticky 行标签 + 右侧横向滚动；段用绝对定位（left/width 按 ms 比例 × 缩放） */
function tlRenderChart() {
  const wrap = $('tlChartWrap');
  if (!wrap) return;
  // P5：重绘前记下横向滚动位置（老图表还在 DOM 里时才有 .tl-scroll），重绘后恢复
  tlRecordScrollLeft();
  const tl = state.ui.timeline || {};
  const axes = tl._axes;
  const team = (state.ui.team || []).slice(0, 4);
  const issue = tl._issue || tlTeamIssue(team);
  if (!axes) { wrap.innerHTML = tlEmptyStateHtml(tl, issue); tlRestoreScrollLeft(); return; }
  const dur = Math.max(1, Number(axes.durationMs) || 0);
  const px = tlPxPerSec();
  const widthPx = Math.max(360, Math.round(dur / 1000 * px));
  const labels = ['<div class="tl-lbl tl-lbl-ruler">时间（秒）</div>'];
  const rows = ['<div class="tl-row tl-ruler" data-role="ruler">' + tlRulerTicksHtml(dur, px) + '</div>'];
  // Q40：主刻度竖线层（放在 .tl-canvas 最前面，z-index 低于行 / 段，高度 100% 贯穿时间尺到最后一条轴）
  const gridlines = `<div class="tl-gridlines">${tlGridlinesHtml(dur, px)}</div>`;

  // 按角色分组（chars 顺序 = 队伍槽位顺序）
  const order = [];
  const groups = new Map();
  for (const row of (axes.rows || [])) {
    if (!groups.has(row.char)) {
      groups.set(row.char, { name: row.charName || row.char, el: tlCharEl(row.char), rows: [] });
      order.push(row.char);
    }
    groups.get(row.char).rows.push(row);
  }
  let nodeCount = 0;
  let capped = false;
  const foldedRows = [];
  // Q41 / R-U2：角色名不再单独占一行空轴，而是该角色全部轴左侧的独立列（.tl-charname），
  // 左右两列都包进角色组容器 .tl-cgrp；组高 = 该组可见轴行数 × 20px（时间尺 24px 在组外）。
  const labelGroups = [];
  const rowGroups = [];
  for (const ch of order) {
    const grp = groups.get(ch);
    const visibleRows = [];
    for (const row of grp.rows) {
      if (tlRowFolded(row, tl)) { foldedRows.push(row); continue; }
      visibleRows.push(row);
    }
    const laneLabels = [];
    const laneRows = [];
    for (const row of visibleRows) {
      laneLabels.push(tlLaneLabelHtml(row, tl));
      const segs = [];
      for (const seg of (row.segments || [])) {
        if (nodeCount >= TL_SEG_NODE_CAP) { capped = true; break; }
        segs.push(tlSegHtml(seg, row, grp.el, px));
        nodeCount++;
      }
      laneRows.push(`<div class="tl-row tl-lane-${row.lane}" data-lane="${row.lane}">${segs.join('')}</div>`);
    }
    // 折叠的行在左右两列同时不占高度：角色名列高度 = 可见轴行数 × 20px
    const grpHeight = visibleRows.length * 20;
    const grpName = grp.name || ch;
    labelGroups.push(`<div class="tl-cgrp" data-char="${attr(ch)}"><div class="tl-charname" style="height:${grpHeight}px;border-left-color:${elementColor(grp.el)}" title="${attr(grpName)}">${esc(grpName)}</div><div class="tl-lane-col">${laneLabels.join('')}</div></div>`);
    rowGroups.push(`<div class="tl-cgrp" data-char="${attr(ch)}">${laneRows.join('')}</div>`);
  }
  // 已折叠类别的“展开”入口（折叠后行没了，得留个恢复的地方）
  const foldedChips = tlFoldedChipsHtml(tl);
  wrap.innerHTML = `<div class="tl-wrap">
      <div class="tl-labels">${labels.join('')}${labelGroups.join('')}</div>
      <div class="tl-scroll" data-scroll="tlChart"><div class="tl-canvas" style="width:${widthPx}px">${gridlines}${rows.join('')}${rowGroups.join('')}</div></div>
    </div>
    ${foldedChips}
    ${capped ? `<div class="warnbox" style="margin-top:6px">段数超过 ${TL_SEG_NODE_CAP} 个渲染上限，后面的段已省略（可缩小时间范围或折叠增益轴 / CD 轴）。</div>` : ''}`;
  // P5：重绘后恢复横向滚动位置（缩放 / 折叠 / 设置重算都不会把位置丢回最左）
  tlRestoreScrollLeft();
}

/** 行是否被折叠（增益 / CD 可按类别整体或单独折叠） */
function tlRowFolded(row, tl) {
  const c = (tl && tl.collapsed) || {};
  if (row.lane !== 'buff' && row.lane !== 'cd') return false;
  if (c[row.lane]) return true;             // 整条轴折叠（连空行一起隐藏）
  if (!row.cat) return false;
  return !!c[row.lane + ':' + row.cat];
}

/**
 * 左侧行标签（增益 / CD 类别带折叠按钮）。
 * P5 / §9 #15：同一类别的多实例增益重叠时会拆成多条子行，第 2 条起是 `catCont:true` 的“续行”：
 * 只显示“↳ 增益·类别”文字、**不给折叠按钮**（避免多个按钮重复切换同一个折叠状态 / 误点），
 * title 说明它是该类别的第几条堆叠行；折叠由该类别第 1 条行的按钮统一控制（tlRowFolded 按 lane+cat 判定，
 * 续行自动跟着一起折叠）。
 */
function tlLaneLabelHtml(row, tl) {
  const isCont = !!(row && row.catCont);
  let name = '';
  if (row.lane === 'action') name = '动作轴';
  else if (row.lane === 'command') name = '指令轴';
  else if (row.lane === 'buff') name = isCont ? '↳ 增益·' + row.cat : (row.cat ? '增益·' + row.cat : '增益轴');
  else if (row.lane === 'cd') name = row.cat ? 'CD·' + row.cat : 'CD 轴';
  else name = String(row.lane || '');
  const canFold = !isCont && (row.lane === 'buff' || row.lane === 'cd') && !!row.cat;
  const btn = canFold
    ? `<button class="tl-fold" data-act="tl-toggle-cat" data-lane="${row.lane}" data-cat="${attr(row.cat)}" title="折叠这一类轴">▾</button>`
    : '<span class="tl-fold-sp"></span>';
  const title = isCont
    ? `同一类别「${row.cat}」的第 ${Number(row.catRow) || 2} 条堆叠行：同类增益在时间上重叠时自动分行显示，折叠跟随该类别`
    : '';
  return `<div class="tl-lbl tl-lbl-lane tl-lane-${row.lane}${isCont ? ' tl-lbl-cont' : ''}"${title ? ` title="${attr(title)}"` : ''}>${btn}${esc(name)}</div>`;
}

/** 已折叠类别的展开 chip 列表 */
function tlFoldedChipsHtml(tl) {
  const c = (tl && tl.collapsed) || {};
  const items = [];
  if (c.buff) items.push(['buff', '', '增益轴']);
  if (c.cd) items.push(['cd', '', 'CD 轴']);
  for (const k of Object.keys(c)) {
    if (!c[k] || k === 'buff' || k === 'cd') continue;
    const i = k.indexOf(':');
    if (i < 0) continue;
    const lane = k.slice(0, i);
    if (c[lane]) continue;                  // 整条轴都折叠了，单类 chip 不再重复显示
    items.push([lane, k.slice(i + 1), (lane === 'buff' ? '增益·' : 'CD·') + k.slice(i + 1)]);
  }
  if (!items.length) return '';
  return `<div class="tl-foldtray">已折叠：${items.map(([lane, cat, name]) =>
    `<button class="chip" data-act="tl-toggle-cat" data-lane="${lane}" data-cat="${attr(cat)}" title="展开">${esc(name)} ▸</button>`).join('')}
    <span class="hint">点行标签上的 ▾ 也可以折叠单类。</span></div>`;
}

/** 切换折叠状态：cat 为空 = 整条轴；否则 = 该轴下的一个类别 */
function tlToggleFold(lane, cat) {
  const tl = state.ui.timeline;
  if (!tl) return;
  if (!tl.collapsed) tl.collapsed = {};
  const ln = lane === 'cd' ? 'cd' : 'buff';
  if (!cat) {
    tl.collapsed[ln] = !tl.collapsed[ln];
    // 整体展开时把该轴的“单类折叠”一起清掉，避免展开后还有几类看不见
    if (!tl.collapsed[ln]) {
      for (const k of Object.keys(tl.collapsed)) if (k.indexOf(ln + ':') === 0) delete tl.collapsed[k];
    }
  } else {
    const key = ln + ':' + cat;
    tl.collapsed[key] = !tl.collapsed[key];
  }
  saveTlSettings(tl);
  tlRenderChart();
  tlSyncToolbar();
}

/** Q40：按当前 px/秒 选主刻度步长：取「步长 × px ≥ 最小间距」的最小候选，都很小时用最大候选兜底 */
function tlTickStepSec(px) {
  const p = (Number(px) > 0) ? Number(px) : TL_PX_PER_SEC;
  for (const s of TL_TICK_STEPS) if (s * p >= TL_TICK_MIN_GAP) return s;
  return TL_TICK_STEPS[TL_TICK_STEPS.length - 1];
}

/**
 * Q40：结合模拟时长修正主刻度步长。
 * 很短的模拟时长 + 很小的缩放下，纯按 px 选出的步长可能比整个时长还大（时间尺只剩 0 秒一个刻度）；
 * 这时退到「不超过时长的最大候选」，保证至少能看到 0 与下一个主刻度。
 */
function tlTickStepSecFor(durMs, px) {
  const step = tlTickStepSec(px);
  const totalSec = Math.max(0, Number(durMs) || 0) / 1000;
  if (!(totalSec > 0) || step <= totalSec) return step;
  let alt = 0;
  for (const s of TL_TICK_STEPS) if (s <= totalSec && s > alt) alt = s;
  return alt > 0 ? alt : step;
}

/** Q40：主刻度秒数列表（含 0 秒；时长很短 / 很长时由 tlTickStepSecFor 的候选兜底） */
function tlMajorTickSecs(durMs, px) {
  const totalSec = Math.max(0, Number(durMs) || 0) / 1000;
  const step = tlTickStepSecFor(durMs, px);
  const out = [];
  for (let i = 0; i * step <= totalSec + 1e-6; i++) {
    out.push(i * step);
    if (i > 100000) break;               // 防御：极端 px/时长组合下避免死循环
  }
  if (!out.length) out.push(0);          // 0 秒必须有刻度
  return out;
}

/** 时间尺刻度（Q40 / R-U1）：主刻度带数字 + data-step，主刻度之间 4 条子刻度（短标记、不标数字） */
function tlRulerTicksHtml(durMs, px) {
  const step = tlTickStepSecFor(durMs, px);
  const dec = step < 1 ? 1 : 0;          // 整数步长显示整数秒，<1s 步长保留 1 位小数
  const secs = tlMajorTickSecs(durMs, px);
  const out = [];
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    out.push(`<span class="tl-tick" data-step="${step}" style="left:${(s * px).toFixed(2)}px">${s.toFixed(dec)}</span>`);
    // 主刻度之间 4 条子刻度：只画短标记、不标数字、不产生竖线
    if (i + 1 < secs.length) {
      const nxt = secs[i + 1];
      for (let k = 1; k <= 4; k++) {
        const sm = s + (nxt - s) * k / 5;
        out.push(`<span class="tl-tick-minor" style="left:${(sm * px).toFixed(2)}px"></span>`);
      }
    }
  }
  return out.join('');
}

/** Q40：主刻度竖线层内层（每个主刻度一条，含 0 秒；数量与 .tl-tick 严格一致） */
function tlGridlinesHtml(durMs, px) {
  const secs = tlMajorTickSecs(durMs, px);
  const out = [];
  for (const s of secs) out.push(`<div class="tl-vline" style="left:${(s * px).toFixed(2)}px"></div>`);
  if (!out.length) out.push('<div class="tl-vline" style="left:0.00px"></div>');
  return out.join('');
}

/**
 * Q51 / R-U5 + Q57：动作轴 / 增益轴段内的 hitmark 竖线层（投射物用发射帧，非投射物用击中帧）。
 * 只消费轴聚合已经算好的 `seg.hitmarks`，不重新解释事件：
 *   left = (hit.tMs − seg.startMs) / (seg.endMs − seg.startMs) × 100%（相对段宽，缩放无需重算）
 * 动作轴与增益轴都渲染（Q57：增益轴的效果自身命中来自 TL_FXHITS，轴聚合写在 seg.hitmarks 上）；
 * 增益轴竖线额外加 .tl-hmline-fx（橙色系）与动作命中的品红区分，几何 / 百分比 / z-index / 同帧去重 /
 * pointer-events:none / 文字存放方式与动作轴完全一致（复用同一实现）；
 * 指令 / CD 段即使带了 hitmarks 也不画，受击 / 死亡 / 受击判定等虚拟段同样不画（历史设计文档 §6.1 / §6.2）。
 * 竖线是段的子元素、pointer-events:none，z-index 低于文字容器 .tl-seg-txt（见 index.html），绝不盖住文字。
 */
function tlHmLineHtml(seg, row, start, end) {
  if (!row || (row.lane !== 'action' && row.lane !== 'buff')) return '';
  const hms = (seg && Array.isArray(seg.hitmarks)) ? seg.hitmarks : null;
  if (!hms || !hms.length) return '';
  // 虚拟段（受击硬直 / 被击败 / 受击判定）不是真实命中，防御式地不画竖线
  const flags = Array.isArray(seg.flags) ? seg.flags : [];
  for (const f of ['hitstun', 'death', 'judge', 'shield', 'invincible', 'superarmor']) {
    if (flags.includes(f)) return '';
  }
  const span = end - start;
  const out = [];
  // Q57：增益轴的“效果自身命中”竖线用 .tl-hmline-fx（橙色系），与动作命中的品红区分；其余属性继承 .tl-hmline
  const lnCls = row.lane === 'buff' ? 'tl-hmline tl-hmline-fx' : 'tl-hmline';
  // 同一帧的多次 hitmark（例如一次齐射的多枚投射物）在轴上位置完全相同，只画一根竖线（axis tooltip 用 ×N 表达次数）
  const seen = new Set();
  for (const hm of hms) {
    const t = Number(hm && hm.tMs);
    if (!Number.isFinite(t)) continue;
    const frame = Number(hm && hm.frame);
    const key = `${t}|${Number.isFinite(frame) ? Math.round(frame) : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pct = span > 0 ? clamp((t - start) / span * 100, 0, 100) : 0;
    let attrs = `data-t="${attr(t)}"`;
    if (Number.isFinite(frame)) attrs += ` data-frame="${attr(Math.round(frame))}"`;
    out.push(`<i class="${lnCls}" ${attrs} style="left:${pct.toFixed(2)}%"></i>`);
  }
  return out.join('');
}

/** 单个段（绝对定位） */
function tlSegHtml(seg, row, el, px) {
  const start = Math.max(0, Number(seg.startMs) || 0);
  const end = Math.max(start, Number(seg.endMs) || 0);
  const left = start / 1000 * px;
  const width = Math.max(1.5, (end - start) / 1000 * px);
  const label = tlPickLabelSegs(seg, width, row.lane).join(' · ');
  const title = tlSegTitle(seg);
  const flags = Array.isArray(seg.flags) ? seg.flags : [];
  const has = (f) => flags.includes(f);
  const cls = ['tl-seg', 'tl-seg-' + row.lane];
  if (has('interrupted')) cls.push('tl-seg-bad');
  if (has('retry')) cls.push('tl-seg-retry');
  if (has('truncated')) cls.push('tl-seg-trunc');
  if (has('hit')) cls.push('tl-seg-hit');
  // 虚拟受击 / 受击判定 / 被击败标记（Q37；轴侧 flags 未定，按防御式判断）
  if (has('hitstun')) cls.push('tl-seg-hitstun');
  if (has('heavy')) cls.push('tl-seg-hitstun-heavy');
  if (has('light')) cls.push('tl-seg-hitstun-light');
  if (has('death')) cls.push('tl-seg-death');
  if (has('judge')) cls.push('tl-seg-judge');
  if (has('shield')) cls.push('tl-seg-shield');
  if (has('invincible')) cls.push('tl-seg-invincible');
  if (has('superarmor')) cls.push('tl-seg-superarmor');
  if (has('no-hp-drop')) cls.push('tl-seg-hit-low');   // v0.43-2：实际未扣血受击段压到动作行最低层
  // 指令轴里的「决策」段（轴聚合 B：cat='决策'，labelSegs=['决策', 原因中文]）
  if (has('decision')) cls.push('tl-seg-decision');
  // 持续冲刺独立动作段（Q43 / R-N5）：轻量描边提示，段底色仍用元素色
  if (has('sprint')) cls.push('tl-seg-sprint');
  // CD 轴 R-H4 重置标记（受击打断发生在首个 hitmark/效果前，CD 已重置）
  if (has('reset')) cls.push('tl-seg-reset');
  let style = `left:${left.toFixed(2)}px;width:${width.toFixed(2)}px;`;
  const color = tlSegColor(row, seg, el);
  if (color) style += `background:${color};`;
  const ls = attr(JSON.stringify(seg.labelSegs || []));
  const txt = label ? esc(label) : '';
  // Q51 / R-U5：有 hitmark 竖线的段，先把竖线插在段内最前面，再把文字包进 .tl-seg-txt
  // （position:relative + 更高 z-index → 文字永远盖在竖线之上）；没有 hitmarks 的段保持原样。
  const hmHtml = tlHmLineHtml(seg, row, start, end);
  const body = hmHtml ? `${hmHtml}<span class="tl-seg-txt">${txt}</span>` : txt;
  return `<div class="${cls.join(' ')}" data-s="${start}" data-e="${end}" data-lane="${row.lane}" data-ls="${ls}" style="${style}" title="${attr(title)}">${body}</div>`;
}

/** 段颜色：动作 = 元素色、指令 = 中性色（CSS 默认）、增益 = 类别色、CD = 警示色 */
function tlSegColor(row, seg, el) {
  const flags = Array.isArray(seg && seg.flags) ? seg.flags : [];
  // 虚拟受击 / 被击败段交给 CSS 的红色系（Q37），否则内联的元素色会盖掉醒目标记
  if (flags.includes('hitstun') || flags.includes('death')) return '';
  // 动作轴上的受击判定短标记（护盾免伤 / 无敌免伤 / 霸体）也交给 CSS，按 flags 上色而不是按行元素色
  if (row.lane === 'action' && (flags.includes('judge') || flags.includes('shield') || flags.includes('invincible') || flags.includes('superarmor'))) return '';
  if (row.lane === 'action') return elementColor(el);
  if (row.lane === 'command') return '';
  if (row.lane === 'buff') return TL_BUFF_COLORS[row.cat] || 'var(--fg3)';
  if (row.lane === 'cd') return 'var(--warn)';
  return '';
}

/** 段 tooltip（title）：完整命名 + 明细行 */
function tlSegTitle(seg) {
  const tip = seg.tooltip || {};
  const head = tip.title || (seg.labelSegs || []).join(' · ');
  const lines = (Array.isArray(tip.lines) ? tip.lines : []).slice();
  const flags = Array.isArray(seg.flags) ? seg.flags : [];
  // 受击动作是模拟器“凑”出来的：轴侧没写差异提醒时，UI 兜底补一句（Q37 / R-H9）
  if (flags.includes('hitstun') && !lines.some(x => /差异|模拟机制|凑/.test(String(x)))) {
    lines.push('受击动作是模拟器凑出来的：打断效果与受击动画时长都可能与游戏实际机制有差异。');
  }
  const flagCn = {
    retry: '重试', interrupted: '被打断', truncated: '截断', projectile: '投射物', hit: '有命中',
    hitstun: '（虚拟）受击（模拟）', heavy: '重受击', light: '轻受击', death: '被击败',
    judge: '受击判定', shield: '护盾免伤', invincible: '无敌免伤', superarmor: '霸体',
    'virtual-hit': '（虚拟）受击', 'hp-drop': '实际扣血', 'no-hp-drop': '未实际扣血',
    decision: '决策', reset: 'CD 已重置', infinite: '持续到结束', switch: '换人',
    sprint: '持续冲刺',
  };
  const flagTxt = flags.map(f => flagCn[f] || f).filter(Boolean);
  const tail = flagTxt.length ? ['标记：' + flagTxt.join('、')] : [];
  return [head].concat(lines, tail).filter(Boolean).join('\n');
}

/** v0.37 / zoom-ui：当前缩放（缺失 / 非法 → 默认 10×；范围 0.2×–20×；归一规则见 core.js tlZoomClamp） */
function tlZoomNow() {
  return tlZoomClamp(state.ui.timeline && state.ui.timeline.zoom);
}
/** v0.37：缩放显示文本（1 位小数，如 10.0×）；v 省略时取当前缩放 */
function tlZoomLabel(v) {
  return (v === undefined ? tlZoomNow() : tlZoomClamp(v)).toFixed(1) + '×';
}

/** 缩放：pixel/秒（v0.37：默认 10× → 120px/秒） */
function tlPxPerSec() {
  return TL_PX_PER_SEC * tlZoomNow();
}

/** 缩放后只更新容器宽度 / 段宽与时间尺，不重建 DOM、不重跑模拟（历史设计文档 §6.3） */
function tlApplyZoom() {
  const wrap = $('tlChartWrap');
  if (!wrap) return;
  const canvas = wrap.querySelector('.tl-canvas');
  if (!canvas) return;
  // P5：缩放会改画布宽度，先以 DOM 为准记一次横向滚动位置，缩放后原位恢复（浏览器会自行 clamp 到新最大值）
  tlRecordScrollLeft();
  const tl = state.ui.timeline || {};
  const axes = tl._axes;
  const px = tlPxPerSec();
  if (axes) {
    const dur = Math.max(1, Number(axes.durationMs) || 0);
    canvas.style.width = Math.max(360, Math.round(dur / 1000 * px)) + 'px';
  }
  const segs = canvas.querySelectorAll('.tl-seg');
  segs.forEach((el) => {
    const s = Number(el.getAttribute('data-s')) || 0;
    const e = Number(el.getAttribute('data-e')) || 0;
    const width = Math.max(1.5, (e - s) / 1000 * px);
    el.style.left = (s / 1000 * px).toFixed(2) + 'px';
    el.style.width = width.toFixed(2) + 'px';
    let ls = [];
    try { ls = JSON.parse(el.getAttribute('data-ls') || '[]') || []; } catch (err) { ls = []; }
    const lane = el.getAttribute('data-lane') || '';
    const label = tlPickLabelSegs({ labelSegs: ls }, width, lane).join(' · ');
    // Q51：有 hitmark 竖线的段把文字放在 .tl-seg-txt 里，直接改 el.textContent 会清掉竖线子元素；
    // 没有 .tl-seg-txt 的段（无 hitmarks / 其它轴）仍按原来的 textContent 更新。
    const txtEl = el.querySelector ? el.querySelector('.tl-seg-txt') : null;
    if (txtEl) {
      if (txtEl.textContent !== label) txtEl.textContent = label;
    } else if (el.textContent !== label) {
      el.textContent = label;
    }
  });
  const ruler = canvas.querySelector('.tl-ruler');
  if (ruler && axes) ruler.innerHTML = tlRulerTicksHtml(Math.max(1, Number(axes.durationMs) || 0), px);
  // Q40：缩放只重画时间尺（主 / 子刻度）与主刻度竖线层，段 DOM 原样保留
  const gridlines = canvas.querySelector('.tl-gridlines');
  if (gridlines && axes) gridlines.innerHTML = tlGridlinesHtml(Math.max(1, Number(axes.durationMs) || 0), px);
  // P5：缩放后保持横向滚动位置（不重建 DOM 时浏览器本来也会保留，这里显式恢复一次，兼容被重建/裁剪的情况）
  tlRestoreScrollLeft();
}

/** 设置缩放（v0.37：无值 / 非法 → 默认 10×；范围 0.2–20×）并就地应用 */
function tlSetZoom(z) {
  const tl = state.ui.timeline;
  if (!tl) return;
  tl.zoom = tlZoomClamp(z);
  tl.zoomVer = TL_ZOOM_VERSION;   // 显式设置过缩放后即带迁移标记：之后设 1× 也会原样保存 / 恢复
  saveTlSettings(tl);
  tlApplyZoom();
  tlSyncToolbar();
}

/**
 * P5：记录时间轴横向滚动位置到内存字段 `state.ui.timeline._scrollLeft`。
 * 只在重绘 / 缩放之前调用：容器不存在（还没渲染 / 空状态）时安全跳过，不会把已记住的位置覆盖成 0。
 * `_` 开头的字段不参与 tlSimKey、也不会被 saveTlSettings 落盘（只在本页生命周期内存活）。
 */
function tlRecordScrollLeft() {
  const tl = state.ui.timeline;
  if (!tl) return;
  const scroller = (typeof document !== 'undefined') ? document.querySelector('#tlChartWrap .tl-scroll') : null;
  if (!scroller) return;
  const v = Number(scroller.scrollLeft);
  if (Number.isFinite(v) && v >= 0) tl._scrollLeft = v;
}

/** P5：重绘 / 缩放后恢复横向滚动位置（没记过位置、或容器还不存在时安全跳过） */
function tlRestoreScrollLeft() {
  const tl = state.ui.timeline;
  const v = tl ? Number(tl._scrollLeft) : NaN;
  if (!Number.isFinite(v) || v <= 0) return;
  const scroller = (typeof document !== 'undefined') ? document.querySelector('#tlChartWrap .tl-scroll') : null;
  if (!scroller) return;
  try { scroller.scrollLeft = v; } catch (e) { /* 容器不支持横向滚动时忽略 */ }
}

/** 工具栏 / 折叠 chip 的即时状态（设置变化后不重建表单，只同步这些） */
function tlSyncToolbar() {
  const tl = state.ui.timeline;
  if (!tl) return;
  const z = $('tlZoomVal');
  if (z) z.textContent = tlZoomLabel(tl.zoom);
  const c = tl.collapsed || {};
  const cb = $('tlChipBuff');
  if (cb) cb.className = 'chip' + (c.buff ? '' : ' on');
  const cc = $('tlChipCd');
  if (cc) cc.className = 'chip' + (c.cd ? '' : ' on');
  const rerun = document.querySelector('[data-act="tl-rerun"]');
  if (rerun) {
    const issue = tlTeamIssue((state.ui.team || []).slice(0, 4));
    rerun.disabled = !!(issue && issue.block);
  }
}

/** 摘要（引擎 summary 优先；没有的字段用轴聚合的统计补） */
function tlRenderSummary() {
  const box = $('tlSummary');
  if (!box) return;
  const tl = state.ui.timeline || {};
  const axes = tl._axes;
  const res = tl._result;
  if (!axes && !(res && res.summary)) { box.innerHTML = ''; return; }
  const sm = (axes && axes.summary) || {};
  const es = (res && res.summary && typeof res.summary === 'object') ? res.summary : {};
  const pick = (k) => {
    if (es[k] !== undefined && es[k] !== null) return es[k];
    if (sm[k] !== undefined && sm[k] !== null) return sm[k];
    return undefined;
  };
  const pct = (v) => (v === undefined || v === null || v === '') ? '—' : (Number(v).toFixed(0) + '%');
  const sec = (ms) => (ms === undefined || ms === null) ? '—' : ((Number(ms) / 1000).toFixed(1) + 's');
  const int = (v) => (v === undefined || v === null) ? '—' : String(v);
  let death = '—';
  const d = pick('death');
  if (d && typeof d === 'object' && d.char) death = `${tlNameOf(d.char)} @ ${(Number(d.tMs) / 1000).toFixed(1)}s`;
  else if (typeof d === 'string') death = d;
  const items = [
    ['动作数', int(pick('actionCount'))],
    ['指令数', int(pick('commandCount'))],
    ['E 释放', int(pick('eCount'))],
    ['Q 释放', int(pick('qCount'))],
    ['命中', int(pick('hitCount'))],
    // v0.15 / Q57：增益轴「效果自身命中」计数（来自轴聚合 summary.effectHitCount；没有数据时显示 0 ——）
    ['效果命中', int(pick('effectHitCount'))],
    ['切人', int(pick('switchCount'))],
    ['检测', int(pick('checkCount'))],
    ['重试', int(pick('retryCount'))],
    ['空转', sec(pick('idleMs'))],
    ['受击', int(pick('enemyAttackCount'))],
    ['轻受击', int(pick('lightHitCount'))],
    ['重受击', int(pick('heavyHitCount'))],
    ['打断', int(pick('interruptedCount'))],
    ['护盾覆盖', pct(pick('shieldCoverPct'))],
    ['死亡', death],
    ['E CD 重置', int(pick('eCdResetCount'))],
    ['Q 未就绪', int(pick('qNotReadyCount'))],
  ];
  // v0.17 / P3 §3.2：特殊资源变化条数（轴聚合 summary.resourceChangeCount，即 ResourceChange 里 cause!=='r-h4' 的条数）。
  // 只在 >0 时追加（无资源角色 / 没有资源事件时摘要完全保持旧内容）。
  const resChangeCount = Number(pick('resourceChangeCount'));
  if (Number.isFinite(resChangeCount) && resChangeCount > 0) items.push(['资源变化', int(resChangeCount) + ' 条']);
  // v0.23 / Q93 / Q94 / Q92：hitlag / 攻击落空 / 元素反应（只在 >0 时追加，旧内容不变）
  const hitlagFrames = Number(pick('hitlagFrames'));
  if (Number.isFinite(hitlagFrames) && hitlagFrames > 0) {
    items.push(['hitlag 冻结', `${int(pick('hitlagCount'))} 次 / ${int(hitlagFrames)} 帧`]);
  }
  const missCount = Number(pick('missCount'));
  if (Number.isFinite(missCount) && missCount > 0) items.push(['攻击落空', int(missCount) + ' 次']);
  const reactionCount = Number(pick('reactionCount'));
  if (Number.isFinite(reactionCount) && reactionCount > 0) items.push(['元素反应', int(reactionCount) + ' 次']);
  // v0.24 / Q98：敌人攻击被冻结 / 超载后移的累计量（只在 >0 时追加，旧内容不变）。
  // 口径：delayCount = 实际被后移的 EnemyAttack 次数；帧数取轴/引擎摘要里的累计量；冻结/超载反应次数分开显示。
  const enemyDelayCount = Number(pick('enemyAttackDelayCount'));
  if (Number.isFinite(enemyDelayCount) && enemyDelayCount > 0) {
    const frozenFrames = Number(pick('enemyAttackFrozenFrames'));
    const overloadFrames = Number(pick('enemyAttackOverloadFrames'));
    const totalFrames = (Number.isFinite(frozenFrames) ? frozenFrames : 0) + (Number.isFinite(overloadFrames) ? overloadFrames : 0);
    items.push(['敌人攻击后移',
      `${int(enemyDelayCount)} 次 / ${(totalFrames / 60).toFixed(1)}s（冻结 ${int(pick('enemyFreezeCount'))} 次 / 超载 ${int(pick('enemyOverloadDelayCount'))} 次）`]);
  }
  // v0.42：数据统计摘要不再展示治疗 / 扣血 / 生命之契的 % 最大生命合计（底层 HpChange / BondOfLife、
  // summary 的 heal* / drain* / bol* 字段与动作轴段 tooltip 明细仍保留兼容；此处不再读取或追加这些行）。
  box.innerHTML = `<div class="tl-summary">${items.map(([k, v]) => `<span class="tl-sumitem"><span class="dim">${esc(k)}</span> <b>${esc(v)}</b></span>`).join('')}</div>`;
}

/** 把事件里的角色名换成标准中文名（找不到就原样） */
function tlNameOf(name) {
  const n = String(name || '');
  if (!n) return '（未知角色）';
  for (const row of ((state.ui.timeline && state.ui.timeline._axes && state.ui.timeline._axes.rows) || [])) {
    if (row.char === n && row.charName) return row.charName;
  }
  return n;
}

/**
 * 诊断条目的时间轴时刻（秒 + 帧）。60fps；帧号 = round(tMs × 60 / 1000)，
 * 与引擎 tMs = round(frame × 1000 / 60) 同一口径（9.850s → 第 591 帧）。
 * 兼容只给 tMs / 只给 frame / 两者都给；没有时刻的条目（设置说明 / 开场说明等）返回 null，不硬加时间。
 */
function tlDiagTimeOf(d) {
  if (!d || typeof d !== 'object') return null;
  let tMs = Number(d.tMs);
  if (!Number.isFinite(tMs) || tMs < 0) {
    const f = Number(d.frame);
    if (!Number.isFinite(f) || f < 0) return null;
    tMs = Math.round(f * 1000 / 60);
  }
  tMs = Math.max(0, Math.round(tMs));
  const fRaw = Number(d.frame);
  const frame = (Number.isFinite(fRaw) && fRaw >= 0) ? Math.round(fRaw) : Math.round(tMs * 60 / 1000);
  return { tMs, frame };
}

/** 时间轴时刻标签：秒（3 位小数）+ 帧号，例如 [9.850s / 第 591 帧] */
function tlDiagTimeLabel(t) {
  return `[${(t.tMs / 1000).toFixed(3)}s / 第 ${t.frame} 帧]`;
}

/**
 * 诊断列表（轴聚合诊断 + 引擎诊断 + 本页错误）——默认收进「提示与警告（N）」（Q34）。
 * v0.27：与时间轴具体时刻位置关联的诊断（带 tMs/frame）在行首显示 [秒 / 帧]；
 * 同一文本在多个时刻出现时合并为一行并列出各自时刻（不再按文本把后续时刻吞掉），
 * 同一时刻的重复条目只保留一条；没有时刻的条目保持原样。
 */
function tlRenderDiag() {
  const box = $('tlDiag');
  if (!box) return;
  const tl = state.ui.timeline || {};
  const items = [];
  const push = (level, text, time) => {
    const t = String(text || '').trim();
    if (!t) return;
    items.push({ level: level === 'warn' || level === 'error' ? level : 'info', text: t, time: time || null });
  };
  if (tl._axesError) push('error', tl._axesError);
  if (tl._simError) push('error', tl._simError);
  const res = tl._result;
  if (res) {
    for (const d of (Array.isArray(res.diagnostics) ? res.diagnostics : [])) push(d && d.level, d && d.text, tlDiagTimeOf(d));
  }
  const axes = tl._axes;
  if (axes) for (const d of (axes.diagnostics || [])) push(d && d.level, d && d.text, tlDiagTimeOf(d));
  if (!items.length) { box.innerHTML = ''; return; }
  // 同一句话合并为一行；不同时刻（tMs/frame）按出现顺序全部列出，不丢弃
  const groups = [];
  const byText = new Map();
  for (const it of items) {
    let g = byText.get(it.text);
    if (!g) {
      g = { level: it.level, text: it.text, times: [], timeKeys: new Set() };
      byText.set(it.text, g);
      groups.push(g);
    }
    if (it.time) {
      const k = it.time.tMs + '|' + it.time.frame;
      if (!g.timeKeys.has(k)) { g.timeKeys.add(k); g.times.push(it.time); }
    }
  }
  // 折叠状态只存在本地设置里（collapsed.diag，默认收起）：不参与 tlSimKey、不触发重新模拟
  const collapsed = !(tl.collapsed && tl.collapsed.diag === false);
  const arrow = collapsed ? '▸' : '▾';
  box.innerHTML = `<div class="tl-diag-head"><button class="tl-diag-toggle" id="tlDiagToggle" data-act="tl-toggle-diag" title="展开 / 收起模拟提示与警告（只切换显示，不重新模拟）">${arrow} 提示与警告（${groups.length}）</button></div>
    <div class="tl-diag-list" id="tlDiagList"${collapsed ? ' hidden' : ''}>${groups.map(x => {
      const timeHtml = x.times.length
        ? `<span class="tl-diag-time" title="时间轴时刻（秒 / 帧，60fps）">${x.times.length > 1 ? `×${x.times.length} ` : ''}${esc(x.times.map(tlDiagTimeLabel).join(' '))}</span> `
        : '';
      return `<div class="${x.level === 'error' ? 'errbox' : x.level === 'warn' ? 'warnbox' : 'hint'}" style="margin-top:4px">${x.level === 'info' ? '· ' : ''}${timeHtml}${esc(x.text)}</div>`;
    }).join('')}</div>`;
}

/* ---------------- P5：折叠快捷键 ---------------- */

/** 键盘事件是否发生在可输入控件里（输入框 / 下拉 / 文本域 / contenteditable） */
function tlKeyInEditable(t) {
  if (!t || !t.getAttribute) return false;
  const tag = String(t.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (t.isContentEditable) return true;
  const ce = t.getAttribute('contenteditable');
  return ce !== null && ce !== undefined && String(ce).toLowerCase() !== 'false';
}

/** 键盘事件里的数字（0–9）：优先物理键码 Digit1..0 / Numpad1..0，其次 key，最后 Shift 后的符号（!@#…） */
const TL_SHIFT_DIGIT_MAP = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };
function tlKeyDigit(e) {
  const code = String((e && e.code) || '');
  const m = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (m) return m[1];
  const key = String((e && e.key) || '');
  if (/^[0-9]$/.test(key)) return key;
  return TL_SHIFT_DIGIT_MAP[key] || '';
}

/** 按当前轴数据的出现顺序取第 n 个可折叠类别（1 起；同一 lane+cat 在每个角色行里会重复出现，只算一次） */
function tlFoldCategoryAt(n) {
  const axes = state.ui.timeline && state.ui.timeline._axes;
  if (!axes || !Array.isArray(axes.rows) || !Number.isFinite(n) || n < 1) return null;
  const seen = new Set();
  const list = [];
  for (const row of axes.rows) {
    if (!row || (row.lane !== 'buff' && row.lane !== 'cd') || !row.cat) continue;
    const k = row.lane + ':' + row.cat;
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ lane: row.lane, cat: row.cat });
  }
  return list[n - 1] || null;
}

/**
 * P5：折叠快捷键（只在「动作轴预览」页、焦点不在输入控件里时生效，命中才 preventDefault）。
 *   1 / 2      → 切换增益轴 / CD 轴整体折叠；
 *   Shift+1..9 → 切换第 1..9 个可折叠类别（按 axes.rows 里 buff / cd 类别的出现顺序）；
 *   Shift+0    → 第 10 个类别；没有对应类别时忽略。
 * 只写本地 UI 折叠状态并局部重绘（tlToggleFold），不重算模拟、不写策略草稿。
 */
function tlHandleFoldKeydown(e) {
  if (!e) return;
  if (state.ui.tab !== 'timeline') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;            // 不抢系统 / 浏览器组合键
  const target = e.target || (typeof document !== 'undefined' ? document.activeElement : null);
  if (tlKeyInEditable(target)) return;                       // 正在输入时不抢数字键
  if (typeof isModalOpen === 'function' && isModalOpen()) return;
  const digit = tlKeyDigit(e);
  if (digit === '') return;
  if (!e.shiftKey) {
    if (digit === '1') { if (e.preventDefault) e.preventDefault(); tlToggleFold('buff', ''); return; }
    if (digit === '2') { if (e.preventDefault) e.preventDefault(); tlToggleFold('cd', ''); return; }
    return;
  }
  const at = tlFoldCategoryAt(digit === '0' ? 10 : Number(digit));
  if (!at) return;                                           // 没有对应类别：忽略，也不 preventDefault
  if (e.preventDefault) e.preventDefault();
  tlToggleFold(at.lane, at.cat);
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', tlHandleFoldKeydown);
}

/* ---------------- 事件 ---------------- */

/** 队伍槽位 ↑↓ 排序（与「优先级预览」共享 state.ui.team） */
function tlMoveSlot(i, dir) {
  const team = (state.ui.team || []).slice(0, 4);
  const j = i + dir;
  if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= team.length || j >= team.length) return;
  const t = team[i];
  team[i] = team[j];
  team[j] = t;
  state.ui.team = team;
  saveUi();
  refresh(['preview', 'actions', 'timeline']);
}

/** 设置重置 / 命座充能同步后：清掉旧模拟缓存、落盘、重建面板并强制排一次重新模拟 */
function tlRerunAfterSettingsChange() {
  const tl = state.ui.timeline;
  if (!tl) return;
  tl._simKey = '';            // 旧模拟缓存作废（renderTimelinePanel 会据此重新模拟）
  saveTlSettings(tl);
  renderTimelinePanel();
  stampRenderedPanels();
  tlScheduleSimulate(0);      // 重建面板时若已排过一次，这里覆盖成立即重算
}

/** 「将设置重置回默认值」时按用户要求保留的字段（不属于“默认战斗设置”范围；v0.37 起连缩放迁移标记一起保留，避免主动选的 1× 被再次迁移） */
const TL_RESET_KEEP_FIELDS = ['cons', 'er', 'travelerGender', 'travelerElement', 'zoom', 'zoomVer', 'collapsed'];

/** 把设置恢复为默认值：保留命座 / 充能 / 旅行者设置 / 缩放 / 折叠，其余（含调试弹窗里的检测 / 索敌项）全部重置 */
function tlResetToDefaults() {
  const old = state.ui.timeline || {};
  const keep = {};
  for (const k of TL_RESET_KEEP_FIELDS) {
    if (old[k] !== undefined) keep[k] = JSON.parse(JSON.stringify(old[k]));
  }
  state.ui.timeline = normalizeTlSettings(Object.assign(tlDefaultSettings(), keep));
  tlRerunAfterSettingsChange();
}

const timelineHandlers = {
  // 手动重算（清掉缓存键强制跑一次）
  'tl-rerun': () => {
    const tl = state.ui.timeline;
    if (!tl) return;
    tl._simKey = '';
    tlRunSimulate(true);
  },
  // v0.37 / zoom-ui：默认 10×、最大 20×（最小 0.2×）；当前值缺失 / 非法时按 10× 起步
  'tl-zoom-in': () => tlSetZoom(tlZoomNow() * TL_ZOOM_STEP),
  'tl-zoom-out': () => tlSetZoom(tlZoomNow() / TL_ZOOM_STEP),
  // 原「适应」（tlFitZoom / tl-zoom-fit）已移除：该按钮改为「重置回默认值」，无论当前值 / 容器宽度恒回 10×
  'tl-zoom-reset': () => tlSetZoom(TL_ZOOM_DEFAULT),
  // 整体折叠 / 展开增益轴、CD 轴
  'tl-toggle-buff': () => tlToggleFold('buff', ''),
  'tl-toggle-cd': () => tlToggleFold('cd', ''),
  // 提示与警告（Q34）：只切换 DOM 可见性 + 存本地折叠状态，不重新模拟、不写策略草稿
  'tl-toggle-diag': () => {
    const tl = state.ui.timeline;
    if (!tl) return;
    if (!tl.collapsed) tl.collapsed = {};
    const open = tl.collapsed.diag === false;    // 当前是否展开
    tl.collapsed.diag = open;                    // 反向：展开 → 收起（true）；收起 → 展开（false）
    saveTlSettings(tl);
    tlRenderDiag();
  },
  // 调试用选项（Q35）：低血阈值 / 角色默认血量 / 战斗结束检测 / 视觉识别等只用于调试、校准的项收进弹窗
  // v0.31：该按钮在界面上已隐藏（hidden）且字段锁死；弹窗与 handler 保留，供未来解除锁定时恢复
  'tl-debug-settings': () => {
    openModal({
      title: '调试用选项',
      body: tlDebugSettingsBodyHtml(),
      actions: [{ label: '关闭', primary: true, value: null }],
    });
  },
  // 查看模拟中采用的战斗设置（v0.31）：只读展示内嵌的 BGI 战斗设置项原文（仅 §1 块）
  'tl-view-battle-settings': () => {
    openModal({
      title: '模拟中采用的默认战斗设置',
      body: tlDefaultBattleSettingsBodyHtml(),
      actions: [{ label: '关闭', primary: true, value: null }],
    });
  },
  // 将设置重置回默认值（v0.19）：只保留命座 / 充能 / 旅行者设置 / 缩放 / 折叠，其余恢复默认
  'tl-reset-defaults': () => {
    openModal({
      title: '将设置重置回默认值',
      body: `<div class="hint mb">将把「时间轴模拟设置」里的全部设置恢复为默认值（按本编辑器内置的默认战斗设置）。</div>
        <div class="warnbox">除角色命座、充能、旅行者设置外，其余设置恢复默认；缩放（zoom）与折叠状态（collapsed）也会保留。</div>`,
      actions: [
        { label: '取消', value: null },
        { label: '恢复默认值', primary: true, danger: true, onClick: () => { tlResetToDefaults(); } },
      ],
    });
  },
  // 按类别折叠 / 展开（data-lane="buff"|"cd"，data-cat）
  'tl-toggle-cat': (t) => tlToggleFold(t.getAttribute('data-lane'), t.getAttribute('data-cat') || ''),
  'tl-slot-up': (t) => tlMoveSlot(Number(t.getAttribute('data-idx')), -1),
  'tl-slot-down': (t) => tlMoveSlot(Number(t.getAttribute('data-idx')), 1),
  'tl-slot-remove': (t) => {
    const i = Number(t.getAttribute('data-idx'));
    const team = (state.ui.team || []).slice(0, 4);
    if (!Number.isInteger(i) || i < 0 || i >= team.length) return;
    team.splice(i, 1);
    state.ui.team = team;
    saveUi();
    refresh(['preview', 'actions', 'timeline']);
  },
  // 「重新从策略同步命座并重置充能」：清空 cons / er（读取时回退到策略命座推导与默认 200%），保存并重新模拟
  'tl-sync-cons': () => {
    const tl = state.ui.timeline;
    if (!tl) return;
    tl.cons = {};
    tl.er = {};
    tlRerunAfterSettingsChange();
  },
};

const timelineFieldHandlers = {
  // 时间轴设置：只写 state.ui.timeline + LS_TIMELINE，然后 300ms 防抖重算（不写策略草稿）
  tl: (info) => {
    if (!info) return;
    tlApplyFieldChange(info.field, info.value);
  },
};
