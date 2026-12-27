/* 动作轴聚合：事件流 → 四类轴（动作 / 指令 / 增益 / CD）的渲染数据 + 摘要 + 诊断。
 *
 * 纯逻辑、无 DOM：只消费引擎记录的事件（契约 §4），不参与任何模拟。
 * 输出结构见契约 §6.1：
 *   { durationMs, chars, rows:[{lane,char,charName,cat,segments:[seg]}], summary:{...}, diagnostics:[] }
 *   seg = { startMs, endMs, labelSegs:[...], tooltip:{title,lines}, flags:[...], color:'', cat:'' }
 * 命名规则按历史设计文档 §5.6 / §5.7：动作 2 段、指令 2 段、增益 4 段、CD 3 段；一律中文，不输出英文 status key。
 * 渲染层只消费这里的结果，不参与模拟；按宽度截断用 labelSegs 表达（tlPickLabelSegs 给默认阈值）。
 */

/** 增益轴类别固定顺序（只输出实际出现的类别，按此顺序；C1–C6 按命座升序） */
const TL_AXIS_BUFF_CATS = ['护盾', '召唤物', '岩造物', '夜魂加持', 'A', 'E', 'Q', 'T4', 'T5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', '其他'];

/** CD 轴类别固定顺序（历史设计文档 §5.6.3：同一技能多段 CD 共用一条轴，特殊 E/Q 单独一条） */
const TL_AXIS_CD_CATS = ['E', 'Q', '特殊E', '特殊Q'];

/** 动作简写（历史设计文档 §5.7.1 第 1 段） */
const TL_AXIS_ACTION_SHORT = {
  attack: 'NA', charge: 'CA', aim: 'CA', skill: 'E', burst: 'Q',
  jump: 'J', dash: 'D', walk: 'W', low_plunge: 'P', high_plunge: 'P', switch: '换人',
};
/** 动作中文名（tooltip 用；界面不出现英文动作 key） */
const TL_AXIS_ACTION_CN = {
  attack: '普通攻击', charge: '重击', aim: '瞄准射击', skill: '元素战技', burst: '元素爆发',
  jump: '跳跃', dash: '冲刺', walk: '移动', low_plunge: '下落攻击', high_plunge: '下落攻击', switch: '换人',
};
/** 增益来源（TL_STATUSES.src）→ 中文（找不到效果名时用来回退） */
const TL_AXIS_SRC_CN = { attack: '普通攻击天赋', skill: '元素战技天赋', burst: '元素爆发天赋', passive: '固有天赋', other: '其他来源' };
/** 移动方向（历史设计文档 §5.7.1 第 2 段的移动类命名）；下标 = 方向编号 1..8 */
const TL_AXIS_MOVE_CN = ['', '向前移动', '向右前移动', '向右移动', '向右后移动', '向后移动', '向左后移动', '向左移动', '向左前移动'];

/* ---------------- 通用小工具 ---------------- */

/** 事件时间（引擎按契约写 e.t；兼容只写了 tMs 的 payload） */
function tlAxesEventTime(e) {
  const t = Number(e && e.t);
  if (Number.isFinite(t)) return t;
  const t2 = Number(e && e.tMs);
  return Number.isFinite(t2) ? t2 : 0;
}
/** 帧 → 毫秒（四舍五入；非法值按 0） */
function tlAxesFramesToMs(f) {
  const n = Number(f);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000 / 60) : 0;
}
/** 秒，3 位小数（历史设计文档 §5.6.4） */
function tlAxesFmtSec(ms) {
  const s = (Number(ms) || 0) / 1000;
  return s.toFixed(3) + 's';
}
/** 持续时间 / 倒计时，1 位小数；很长时取整（历史设计文档 §5.6.4） */
function tlAxesFmtDur(ms) {
  const s = (Number(ms) || 0) / 1000;
  return s >= 100 ? s.toFixed(0) + 's' : s.toFixed(1) + 's';
}
/**
 * v0.12 / Q49：毫秒 → 帧号。帧号 = round(ms × 60 / 1000)（禁止 floor）：
 * 引擎 tMs = round(frame × 1000 / 60)，只有 round 回来才与引擎帧号一致（契约 §4 / 历史设计文档 §5.7.3）。
 * 只用于动作 / 增益 / CD 轴；指令轴（含决策段）用下面的 floor 口径（Q77）。
 */
function tlAxesFrameOf(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 60 / 1000) : 0;
}
/**
 * v0.37：动作轴凑数来源标注（ActionStart 带 placeholder.kind==='timing-approx' 时输出原联动占位口径）。
 * 参考表/真实动作没有 e.placeholder，原有 tooltip 逐字不变。
 * v0.37 追加：kind==='weapon-mean-plunge' = 闲云 Q「暮集竹星」增强 Jump 专用的游戏机制外推下落占位
 * （P.plunge.plProxy 适配；非gcsim实测，仅缺侧使用）；独立分支，不改旧 timing-approx 任何一行输出。
 */
function tlAxesPlaceholderLines(e) {
  const ph = e && e.placeholder;
  if (!ph || typeof ph !== 'object') return [];
  if (ph.kind === 'weapon-mean-plunge') {
    const donors = Array.isArray(ph.donors) && ph.donors.length ? ph.donors.join('、') : '（未记录）';
    const basis = ph.basisSummary || ph.methodLabel || '同武器同动作普通单段基线逐字段均值半入取整';
    const lines = [
      '时序来源：游戏机制外推 · 下落动作时序凑数（非gcsim实测）',
      `近似类型：${ph.styleLabel || '游戏机制外推 · 同武器普通单段下落时序模板（众数均值模板）'}`,
      `参考施主：${donors}`,
      `取值依据：${basis}`,
    ];
    if (ph.sourceNote) lines.push(`口径说明：${ph.sourceNote}`);
    if (ph.sample && typeof ph.sample === 'object' && Array.isArray(ph.sample.donors) && ph.sample.donors.length) {
      const n = Number(ph.sampleCount) || (Array.isArray(ph.sample.donors) ? ph.sample.donors.length : 0);
      lines.push(`样本数：${n}（同武器同动作普通单段基线；仅借时序，不复制真实角色伤害/效果/元素附魔）`);
    }
    return lines;
  }
  if (ph.kind !== 'timing-approx') return [];
  const donors = Array.isArray(ph.donors) && ph.donors.length ? ph.donors.join('、') : '（未记录）';
  const basis = ph.basisSummary || ph.methodLabel || ph.method || '同类角色时序统计（逐字段众数优先；并列/无众数时均值半入取整）';
  const lines = [
    '时序来源：动作轴凑数（非真实实测）',
    `近似类型：${ph.styleLabel || ph.style || '同类动作时序近似'}`,
    `参考施主：${donors}`,
    `取值依据：${basis}`,
  ];
  if (ph.sourceNote) lines.push(`口径说明：${ph.sourceNote}`);
  return lines;
}
/**
 * v0.37 / linked-charge：动作轴联动预览标注。只读 ActionStart.previewLinked（由 core 在合成动作起手时
 * 按现有真实状态冻结）；真实动作/无联动合成动作没有该字段，tooltip 保持原样。
 * 只说明本次动作的预览元素与增伤，不把时序施主（如诺艾尔）写成机制来源/效果来源。
 */
function tlAxesPreviewLinkedLines(e) {
  const p = e && e.previewLinked;
  if (!p || typeof p !== 'object' || p.previewOnly !== true) return [];
  const cn = { geo: '岩', pyro: '火', hydro: '水', cryo: '冰', electro: '雷', anemo: '风', dendro: '草' };
  const elName = cn[p.element] || '';
  const parts = [];
  if (elName) parts.push(`重击展示为${elName}元素伤害`);
  const bonus = Number(p.bonusPct);
  if (Number.isFinite(bonus)) parts.push(`伤害+${bonus}%`);
  const lines = [];
  if (p.label || parts.length) lines.push(`联动预览：${p.label || p.ruleId || '重击联动'}${parts.length ? ' · ' + parts.join('，') : ''}（仅动作轴预览）`);
  lines.push('联动口径：起手时快照既有状态；增伤为天赋固定值；仅本合成动作的展示预览，不新增状态、反应或伤害，不改真实数据');
  return lines;
}
/**
 * v0.27：给诊断条目补「时间轴时刻」（tMs 毫秒 + frame 帧号，60fps；frame = round(tMs × 60 / 1000)，
 * 与引擎 tMs = round(frame × 1000 / 60) 同一口径，9.850s → 第 591 帧）。
 * 只给与具体时刻位置关联的诊断加（WorldNote 事件时间 / 死亡截断等）；设置说明、数据说明不传 tMs。
 * 返回新对象，不改输入；tMs 非法时原样返回。
 */
function tlAxesDiagTime(d, tMs) {
  const base = d || {};
  const t = Number(tMs);
  if (!Number.isFinite(t) || t < 0) return base;
  const ms = Math.round(t);
  return Object.assign({}, base, { tMs: ms, frame: Math.round(ms * 60 / 1000) });
}
/**
 * Q77：毫秒 → “该时刻所落入的帧” = floor(ms × 60 / 1000)。帧 N 覆盖 [N/60, (N+1)/60) 秒，
 * 所以 t=1.275s（76.5 帧）落在第 76 帧（旧 round 口径会显示成第 77 帧，比实际多一帧）。
 * 与引擎自己的 tlCoreFrameOf 同口径；只用于**指令轴**（用户点名指令轴错了，动作/增益/CD 轴保持 Q49）。
 */
function tlAxesFrameOfFalling(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? Math.floor(n * 60 / 1000) : 0;
}
/**
 * Q77：段覆盖的最后一帧（指令轴结束帧）= ceil(ms × 60 / 1000) − 1。
 * 段区间是 [startMs, endMs)，endMs 恰在帧边界（如 1250ms = 第 75 帧起点）时，第 75 帧不再被覆盖，
 * 最后覆盖帧是 74（floor 会得到 75 → 多一帧）；endMs 落在帧中间时 ceil−1 = floor，与“落入的帧”一致。
 * ms ≤ 0 时按 0；调用方再按 startFrame 兜底，保证零长度段也有可显示的帧号。
 */
function tlAxesFrameOfCoveredEnd(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(n * 60 / 1000) - 1;
}
/** 去重追加 flag */
function tlAxesAddFlag(seg, flag) {
  if (!seg || !flag) return;
  if (!Array.isArray(seg.flags)) seg.flags = [];
  if (!seg.flags.includes(flag)) seg.flags.push(flag);
}
/**
 * Q77 / 契约 §4：按键输入接收帧（ActionStart.pressFrame / releaseFrame，游戏侧 60fps 帧号）。
 * null / 缺省 / 非法 = 未知 → 返回 null（轴侧不显示该行，绝不显示 null/undefined）。
 */
function tlAxesInputFrameOf(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}
/** 动作段 tooltip 的「按下接收帧 / 松开接收帧」行（未知的行不输出；指令轴的 BGI 信息不再进动作轴） */
function tlAxesInputFrameLines(src) {
  const out = [];
  const p = tlAxesInputFrameOf(src && src.pressFrame);
  const r = tlAxesInputFrameOf(src && src.releaseFrame);
  if (p !== null) out.push(`按下接收帧：第 ${p} 帧`);
  if (r !== null) out.push(`松开接收帧：第 ${r} 帧`);
  return out;
}
/** 事件里的角色名（引擎事件字段：char；兼容旧事件的 character —— D1 修复口径） */
function tlAxesEvChar(e) { return String((e && (e.char || e.character)) || ''); }
/** 命座等级（T15）：0..6；缺省 / 非法值按 0（兼容旧调用没有 cons 字段） */
function tlAxesConsLevel(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(6, Math.floor(n)));
}
/** T15：C1–C6 增益类别按命座过滤 —— cat 匹配 C1–C6 时，只有 cons ≥ n 才允许出现 */
function tlAxesBuffCatAllowed(cat, cons) {
  const m = /^C([1-6])$/.exec(String(cat || ''));
  if (!m) return true;
  return Number(cons) >= Number(m[1]);
}
/** 组装 tooltip */
function tlAxesTip(title, lines) { return { title: String(title || ''), lines: (lines || []).map(x => String(x === null || x === undefined ? '' : x)) }; }
/** 按 startMs 升序（同起点按 endMs） */
function tlAxesSortSegs(list) { return list.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs); }

/**
 * 按可用宽度决定显示 labelSegs 里的前几段（UI 也可以自己算，这里给默认阈值）。
 * 动作 / 指令：<40px 不显示、40–120px 只第 1 段、>120px 两段（历史设计文档 §5.7.1/§5.7.2）。
 * 增益：<40 不显示、40–90 仅第 1 段、90–180 第 1+2 段、180–260 第 1+2+3 段、>260 四段（§5.6.2）。
 * CD：与增益同为 4 段命名规范（§5.6.3），阈值沿用 40/90/180/260。
 * @returns {string[]} 需要显示的段
 */
function tlPickLabelSegs(seg, widthPx, lane) {
  const segs = (seg && Array.isArray(seg.labelSegs)) ? seg.labelSegs.filter(s => s !== '' && s !== null && s !== undefined) : [];
  const w = Number(widthPx) || 0;
  if (!segs.length || w < 40) return [];
  let n;
  if (lane === 'buff' || lane === 'cd') n = w < 90 ? 1 : w < 180 ? 2 : w < 260 ? 3 : 4;
  else n = w < 120 ? 1 : 2; // 动作 / 指令
  return segs.slice(0, Math.min(n, segs.length));
}

/* ---------------- 四类轴的段聚合 ---------------- */

/** 动作轴：ActionStart / ActionEnd 配对；换人段来自 SwitchStart/SwitchEnd（记为“切换到xx”） */
function tlAxesActionSegments(evs, opts, diagnostics) {
  const charsData = opts.charsData || {};
  const nameOf = opts.nameOf;
  const open = new Map();        // char -> { start, ev }
  const out = new Map();         // char -> seg[]
  const push = (ch, seg) => { if (!ch) return; if (!out.has(ch)) out.set(ch, []); out.get(ch).push(seg); };
  // v0.12 / Q49–Q51：hitmark 归属只认真实动作段（ActionStart 生成），受击/死亡/换人等虚拟段不挂 hitmark
  const realSegsByChar = new Map();   // char -> seg[]（仅 ActionStart 生成的段）
  const segByStartEv = new Map();     // ActionStart 事件对象 -> seg（按 actionId / 事件顺序归属 hitmark 用）
  let orphanEnds = 0;

  const close = (ch, st, endMs, reason) => {
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    const clipped = opts.durationMs > 0 && end > opts.durationMs;
    if (clipped) end = opts.durationMs;
    const seg = tlAxesMakeActionSeg(st.ev, st.start, end, reason, opts);
    push(ch, seg);
    if (!realSegsByChar.has(ch)) realSegsByChar.set(ch, []);
    realSegsByChar.get(ch).push(seg);
    segByStartEv.set(st.ev, seg);
    if (clipped) tlAxesAddFlag(seg, 'truncated');
    if (reason === 'interrupt') tlAxesAddFlag(seg, 'interrupted');
  };

  for (const e of evs) {
    const t = tlAxesEventTime(e);
    if (e.type === 'ActionStart') {
      const ch = tlAxesEvChar(e);
      const prev = open.get(ch);
      // 同一角色上一次动作没收到 ActionEnd（引擎异常）：按“被下一个动作打断”收尾
      if (prev) { close(ch, prev, t, 'interrupt'); }
      open.set(ch, { start: t, ev: e });
    } else if (e.type === 'ActionEnd') {
      const ch = tlAxesEvChar(e);
      const st = open.get(ch);
      if (!st) { orphanEnds++; continue; }
      open.delete(ch);
      const end = Number.isFinite(Number(e.endMs)) ? Number(e.endMs) : t;
      close(ch, st, end, String(e.reason || 'natural'));
    }
  }
  for (const [ch, st] of open) {
    close(ch, st, opts.durationMs, 'truncated');
  }
  if (orphanEnds) diagnostics.push({ level: 'info', text: `有 ${orphanEnds} 个动作结束事件找不到对应开始事件（已忽略）。` });

  // 换人：上场与下场两个角色的动作轴都画一段“切换到xx”
  const swOpen = new Map(); // from -> {start, to, ev:SwitchStart（Q77：取 pressFrame/releaseFrame）}
  const switchSegs = [];
  for (const e of evs) {
    const t = tlAxesEventTime(e);
    if (e.type === 'SwitchStart') {
      swOpen.set(String(e.from || ''), { start: t, to: String(e.to || ''), ev: e });
    } else if (e.type === 'SwitchEnd' || e.type === 'SwitchCancel') {
      const from = String(e.from || '');
      const st = swOpen.get(from);
      if (!st) continue;
      swOpen.delete(from);
      const to = String(e.to || st.to || '');
      const canceled = e.type === 'SwitchCancel';
      let end = Number.isFinite(Number(e.tMs)) ? Number(e.tMs) : t;
      if (opts.durationMs > 0 && end > opts.durationMs) end = opts.durationMs;
      if (end < st.start) end = st.start;
      const title = canceled
        ? `换人取消（${e.reason === 'hitstun' ? '受击硬直' : (e.reason || '取消')}）`
        : `切换到${nameOf(to) || '（未知角色）'}`;
      // Q77：换人段同样是动作轴上的动作 → 显示切人键的接收帧（只对有效换人；SwitchStart 由引擎带 pressFrame/releaseFrame）
      const switchLines = [`时间：${tlAxesFmtSec(st.start)} – ${tlAxesFmtSec(end)}`].concat(tlAxesInputFrameLines(st.ev), [
        `下场：${nameOf(from) || from}`,
        `上场：${nameOf(to) || to}`,
      ]);
      // v0.26 / Q105：换人窗口内原前台进入受击硬直 → 换人取消（不切前台）；段仍画在上下场角色轴上以便对照。
      if (canceled) {
        switchLines.push(`取消原因：${e.reason === 'hitstun' ? '受击硬直（保持原前台）' : (e.reason || '取消')}`);
      }
      const flags = canceled ? ['switch', 'switch-cancel'] : ['switch'];
      const seg = tlAxesSeg(st.start, end, [title], tlAxesTip(title, switchLines), flags, '', '');
      switchSegs.push({ from, to, seg });
    }
  }
  // 换人段挂到上下场两个角色的动作轴（若该角色已有覆盖同一时段的换人动作段则不重复画）
  for (const it of switchSegs) {
    for (const ch of [it.from, it.to]) {
      if (!ch) continue;
      const list = out.get(ch) || [];
      const dup = list.some(s => s.startMs <= it.seg.startMs + 5 && s.endMs >= it.seg.endMs - 5);
      if (dup) continue;
      push(ch, { ...it.seg, labelSegs: it.seg.labelSegs.slice(), tooltip: it.seg.tooltip, flags: it.seg.flags.slice() });
    }
  }
  // v0.12 / Q49–Q51：动作段 hitmarks（发射/击中帧）归属 + tooltip 逐条时间；只有真实动作段有 hitmark
  tlAxesAttachHitmarks(evs, realSegsByChar, segByStartEv);
  // v0.17 / P3 §3.1：特殊资源变化（ResourceChange）按 actionId 归属到动作段并追加 tooltip 行
  tlAxesAttachResourceChanges(evs, realSegsByChar, segByStartEv);
  // v0.27 / P3：治疗 / 加血 / 扣血 / 生命之契变化（HpChange / BondOfLife）按 actionId 归属到动作段并追加 tooltip 行
  tlAxesAttachHpChanges(evs, realSegsByChar, segByStartEv);
  // D3 / Q37 / R-H9：受击硬直独立「（虚拟）受击」动作段；EnemyAttack 的免伤/霸体短标记；Death →「被击败」段
  tlAxesHitstunSegments(evs, opts, push);
  tlAxesEnemyResultSegments(evs, opts, push, out);
  tlAxesDeathSegments(evs, opts, push);
  // D14 / Q43 / R-N5：持续冲刺画成独立动作段（Sprint start→end）
  tlAxesSprintSegments(evs, opts, push, out);
  for (const segs of out.values()) tlAxesSortSegs(segs);
  return out;
}

/* ---------------- 动作轴 hitmark（v0.12 / Q50 / Q53） ---------------- */

/**
 * 单个 hitmark 事件 → {tMs, frame, projectile, ability}（契约 §4 / §6.1）。
 * v0.12 / Q53：投射物用 snapshotFrame = 发射帧作为 hitmark 时间；非投射物 snapshotFrame === frame。
 * tMs 优先由帧号反算（round(frame × 1000 / 60)），保证与引擎 tMs 同口径；没有帧号的老事件退回事件时间。
 */
function tlAxesHitmarkOf(e) {
  const t = tlAxesEventTime(e);
  const snap = Number(e && e.snapshotFrame);
  const rawFrame = Number(e && e.frame);
  let frame;
  let tMs;
  if (Number.isFinite(snap) && snap >= 0) {
    frame = Math.round(snap);
    tMs = Math.round(frame * 1000 / 60);
  } else if (Number.isFinite(rawFrame) && rawFrame >= 0) {
    frame = Math.round(rawFrame);
    tMs = Math.round(frame * 1000 / 60);
  } else {
    const raw = Number(e && e.tMs);
    tMs = Number.isFinite(raw) ? Math.round(raw) : t;
    frame = tlAxesFrameOf(tMs);
  }
  return {
    tMs, frame, projectile: !!(e && e.projectile), ability: String((e && e.ability) || ''),
    // v0.23 / Q94：攻击落空（剩余接近时间 > 0）。missText 由引擎给；缺失时轴侧按 ms 本地兜底。
    miss: !!(e && e.miss),
    approachRemainMs: Number.isFinite(Number(e && e.approachRemainMs)) ? Number(e.approachRemainMs) : null,
  };
}

/** hitmark 去重键（角色 + 发射/击中帧 + 是否投射物）：HitLaunch 已计过的命中帧不再用 Hit 重复计 */
function tlAxesHitmarkKey(ch, hm) { return `${ch}|${hm.frame}|${hm.projectile ? 1 : 0}`; }

/**
 * v0.12 / Q50：把 hitmark 归属到动作轴段并生成 tooltip 行（契约 §6.1）。
 *
 * 归属优先级：
 *   1) actionId → 对应 ActionStart 生成的段（命中事件可能出现在 ActionEnd 之后：在途投射物命中仍归原动作）；
 *   2) 没有 actionId（历史 / 测试手工合成事件）→ 按事件顺序归给该角色当时“打开中”的动作段；
 *   3) 再不行按时间窗 [startMs, endMs] 归属（末帧含 endMs，因此优先用事件顺序判断）。
 * HitLaunch 是主来源（发射/击中帧）；Hit 只在没有对应 HitLaunch 时作为回退来源
 *   （投射物的命中帧不得当 hitmark 时间，Q53）。受击/死亡/换人/判定等虚拟段不挂 hitmark。
 * v0.36 / 问题7：source='linnea-lumi' 的露米命中（无 actionId 的世界级召唤命中）不参与动作轴归属——
 *   它们不属于角色动作本体（以前会被“当前打开动作/时间窗”兜底误挂到 E/N1 等段）；由增益轴露米形态段消费。
 *   其它 source（或无 source）的事件归属规则保持不变。
 */
function tlAxesAttachHitmarks(evs, realSegsByChar, segByStartEv) {
  // actionId → {seg, char}（引擎保证本场单调递增；防御：同一 id 只取第一条）
  const segByActionId = new Map();
  for (const [startEv, seg] of segByStartEv) {
    const id = startEv && startEv.actionId;
    if (id === undefined || id === null || String(id) === '') continue;
    const k = String(id);
    if (!segByActionId.has(k)) segByActionId.set(k, { seg, char: tlAxesEvChar(startEv) });
  }
  const realListOf = (ch) => realSegsByChar.get(String(ch || '')) || [];
  // 事件顺序：该角色当时“打开中”的动作段
  const openByChar = new Map();
  // 第一遍：统计 HitLaunch 的 key（用于识别 Hit 是否只是同一次 hitmark 的出伤事件）
  const launchKeys = new Map();
  for (const e of evs) {
    if (!e || e.type !== 'HitLaunch') continue;
    if (String(e.source || '') === TL_AXIS_LUMI_SOURCE) continue;   // v0.36 / 问题7：露米命中只走增益轴形态段
    const ch = tlAxesEvChar(e);
    const key = tlAxesHitmarkKey(ch, tlAxesHitmarkOf(e));
    launchKeys.set(key, (launchKeys.get(key) || 0) + 1);
  }
  /** 归属：actionId → 事件顺序打开中 → 时间窗（含 endMs） */
  const targetOf = (ch, actionId, t) => {
    if (actionId !== undefined && actionId !== null && String(actionId) !== '') {
      const hit = segByActionId.get(String(actionId));
      if (hit && (!ch || !hit.char || hit.char === ch)) return hit.seg;
    }
    const opened = openByChar.get(ch);
    if (opened) return opened;
    let best = null;
    for (const seg of realListOf(ch)) {
      if (!(Number(seg.startMs) <= t && t <= Number(seg.endMs))) continue;
      if (!best || seg.startMs > best.startMs || (seg.startMs === best.startMs && seg.endMs < best.endMs)) best = seg;
    }
    return best;
  };
  const pushHit = (ch, actionId, e) => {
    const seg = targetOf(ch, actionId, tlAxesEventTime(e));
    if (!seg) return;
    const hm = tlAxesHitmarkOf(e);
    if (!Array.isArray(seg.hitmarks)) seg.hitmarks = [];
    seg.hitmarks.push(hm);
  };
  for (const e of evs) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'ActionStart') {
      const seg = segByStartEv.get(e);
      if (seg) openByChar.set(tlAxesEvChar(e), seg);
      continue;
    }
    if (e.type === 'ActionEnd') { openByChar.delete(tlAxesEvChar(e)); continue; }
    if (e.type !== 'HitLaunch' && e.type !== 'Hit') continue;
    if (String(e.source || '') === TL_AXIS_LUMI_SOURCE) continue;   // v0.36 / 问题7：露米命中只走增益轴形态段
    const ch = tlAxesEvChar(e);
    if (e.type === 'Hit') {
      // HitLaunch 已记过的同一次 hitmark（同角色同发射帧同投射物）不再重复计入
      const key = tlAxesHitmarkKey(ch, tlAxesHitmarkOf(e));
      const n = launchKeys.get(key) || 0;
      if (n > 0) {
        launchKeys.set(key, n - 1);
        // v0.23 / Q94：落空标记挂在 `Hit` 上（同一 hitmark 的 HitLaunch 不知道是否落空）→ 回填到已记录的 hitmark
        const hmHit = tlAxesHitmarkOf(e);
        if (hmHit.miss) {
          const seg = targetOf(ch, e.actionId, tlAxesEventTime(e));
          const list = (seg && Array.isArray(seg.hitmarks)) ? seg.hitmarks : [];
          for (let i = list.length - 1; i >= 0; i--) {
            const h = list[i];
            if (!h || h.tMs !== hmHit.tMs || h.frame !== hmHit.frame || !!h.projectile !== !!hmHit.projectile) continue;
            h.miss = true;
            h.approachRemainMs = hmHit.approachRemainMs;
            break;
          }
        }
        continue;
      }
    }
    pushHit(ch, e.actionId, e);
  }
  // 排序 + tooltip：逐条列出「击中时间 / 发射时间」（秒 + 帧，Q50），并把旧「命中：N 次」改为按 hitmark 计
  for (const segs of realSegsByChar.values()) {
    for (const seg of segs) {
      if (!Array.isArray(seg.hitmarks)) seg.hitmarks = [];
      const list = seg.hitmarks;
      if (!list.length) continue;
      list.sort((a, b) => a.tMs - b.tMs || a.frame - b.frame);
      tlAxesAddFlag(seg, 'hit');
      const projCount = list.filter(h => h.projectile).length;
      if (projCount) tlAxesAddFlag(seg, 'projectile');
      seg.tooltip.lines.push(`命中：${list.length} 次${projCount ? `（含投射物 ${projCount} 次）` : ''}`);
      // 不输出英文 ability key：只给秒数与帧号（投射物写「发射时间」= snapshot 帧）。
      // 同一帧的多次 hitmark（例如一次齐射的多枚投射物）合并成一条并标 ×N，避免 tooltip 被 10+ 条同秒同帧
      // 的重复行淹没、也避免动作轴上同一像素位置叠 N 条竖线（“每次”仍由 ×N 表达）。
      const groups = [];
      for (const h of list) {
        const last = groups[groups.length - 1];
        if (last && last.tMs === h.tMs && last.frame === h.frame && last.projectile === h.projectile) { last.n++; continue; }
        groups.push({ tMs: h.tMs, frame: h.frame, projectile: h.projectile, n: 1, miss: !!h.miss, approachRemainMs: h.approachRemainMs });
      }
      for (const grp of groups) {
        const name = grp.projectile ? '发射时间' : '击中时间';
        let line = `${name}：${tlAxesFmtSec(grp.tMs)}（第 ${grp.frame} 帧）${grp.n > 1 ? `×${grp.n}` : ''}`;
        // v0.23 / Q94：落空 hitmark 追加“落空（剩余接近时间 x.xx s）”（同一帧合并的多次命中共用同一判定）
        if (grp.miss) {
          const remain = Number(grp.approachRemainMs);
          const remainTxt = Number.isFinite(remain) ? `剩余接近时间 ${(Math.max(0, remain) / 1000).toFixed(2)} s` : '剩余接近时间 > 0';
          line += ` · 落空（${remainTxt}）`;
        }
        seg.tooltip.lines.push(line);
      }
    }
  }
}

/* ---------------- 动作轴资源变化（v0.17 / P3 §3.1） ---------------- */

/** 每段 tooltip 最多列出的资源变化行数（超出折叠成一行「…（共 N 条）」） */
const TL_AXIS_RES_MAX_LINES = 4;

/** 「资源变化」行前缀（tooltip / 测试共用同一文案） */
const TL_AXIS_RES_LINE_PREFIX = '资源变化：';

/** v0.27 / P3：每段 tooltip 最多列出的 HP 变化行数（超出折叠成一行「…（共 N 条）」） */
const TL_AXIS_HP_MAX_LINES = 4;

/** v0.27 / P3：「治疗 / 扣血 / 生命之契」行前缀（tooltip / 测试共用同一文案） */
const TL_AXIS_HP_HEAL_PREFIX = '治疗：';
const TL_AXIS_HP_DRAIN_PREFIX = '扣血：';
const TL_AXIS_BOL_PREFIX = '生命之契：';

/** v0.27 / P3：比例（0.1715）→ 百分比文本（17.15）；最多 2 位小数，去尾零但至少保留 1 位（1.6 → 1.6，17.15 → 17.15）。 */
function tlAxesHpPctTxt(frac) {
  const n = Number(frac);
  if (!Number.isFinite(n)) return '0.0';
  const v = Math.round(Math.abs(n) * 100 * 100) / 100;
  return String(Math.round(v * 10) / 10 === v ? v.toFixed(1) : v.toFixed(2));
}

/**
 * v0.27 / P3：单条 HpChange tooltip 行。
 * `治疗：测试甲 +17.15% 最大生命（班尼特 · 10.8% 最大生命 + 1270.24 固定血量）`
 * `扣血：测试甲 -1.6% 最大生命（芙宁娜 · 1.6% 最大生命（沙龙成员·谢贝蕾妲小姐））`
 */
function tlAxesHpChangeLine(e) {
  const drain = String((e && e.kind) || '') === 'drain';
  const pct = Math.max(0, Number(e && e.amountPct) || 0);
  const target = String((e && e.target) || (e && e.char) || '');
  const by = String((e && e.by) || (e && e.char) || '');
  const formula = String((e && e.formula) || '');
  const detail = [by, formula].filter((x) => x).join(' · ');
  return `${drain ? TL_AXIS_HP_DRAIN_PREFIX : TL_AXIS_HP_HEAL_PREFIX}${target} ${drain ? '-' : '+'}${tlAxesHpPctTxt(pct)}% 最大生命${detail ? `（${detail}）` : ''}`;
}

/** v0.27 / P3：单条 BondOfLife tooltip 行（deltaPct 带符号；显示为 ±% 最大生命）。 */
function tlAxesBolChangeLine(e) {
  const d = Number(e && e.deltaPct) || 0;
  const target = String((e && e.target) || (e && e.char) || '');
  const by = String((e && e.by) || (e && e.char) || '');
  const formula = String((e && e.formula) || '');
  const detail = [by, formula].filter((x) => x).join(' · ');
  return `${TL_AXIS_BOL_PREFIX}${target} ${d >= 0 ? '+' : '-'}${tlAxesHpPctTxt(d)}% 最大生命${detail ? `（${detail}）` : ''}`;
}

/**
 * v0.27 / P3：把 HpChange / BondOfLife 事件按 actionId 归到动作轴段，段 tooltip 追加「治疗 / 扣血 / 生命之契」行。
 * 口径与资源变化一致：归属优先级 actionId → 打开中的动作段 → 时间窗；只挂真实动作段；每段最多 4 条 + 折叠行。
 * 归属角色 = 事件 `char`（触发动作的归属者：状态/动作触发 = 施法者；命中触发 = 命中者），`target` 为实际受影响角色。
 */
function tlAxesAttachHpChanges(evs, realSegsByChar, segByStartEv) {
  const segByActionId = new Map();
  for (const [startEv, seg] of segByStartEv) {
    const id = startEv && startEv.actionId;
    if (id === undefined || id === null || String(id) === '') continue;
    const k = String(id);
    if (!segByActionId.has(k)) segByActionId.set(k, { seg, char: tlAxesEvChar(startEv) });
  }
  const realListOf = (ch) => realSegsByChar.get(String(ch || '')) || [];
  const openByChar = new Map();
  const attach = (ch, actionId, e) => {
    let hit = null;
    if (actionId !== undefined && actionId !== null && String(actionId) !== '') {
      hit = segByActionId.get(String(actionId)) || null;
      if (hit && ch && hit.char && hit.char !== ch) hit = null;
    }
    let seg = hit ? hit.seg : (openByChar.get(ch) || null);
    if (!seg) {
      const t = tlAxesEventTime(e);
      let best = null;
      for (const s of realListOf(ch)) {
        if (!(Number(s.startMs) <= t && t <= Number(s.endMs))) continue;
        if (!best || s.startMs > best.startMs || (s.startMs === best.startMs && s.endMs < best.endMs)) best = s;
      }
      seg = best;
    }
    if (!seg) return;
    if (!Array.isArray(seg._hpChanges)) seg._hpChanges = [];
    seg._hpChanges.push(e);
  };
  for (const e of evs) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'ActionStart') {
      const seg = segByStartEv.get(e);
      if (seg) openByChar.set(tlAxesEvChar(e), seg);
      continue;
    }
    if (e.type === 'ActionEnd') { openByChar.delete(tlAxesEvChar(e)); continue; }
    if (e.type !== 'HpChange' && e.type !== 'BondOfLife') continue;
    attach(tlAxesEvChar(e), e.actionId, e);
  }
  for (const segs of realSegsByChar.values()) {
    for (const seg of segs) {
      const list = Array.isArray(seg._hpChanges) ? seg._hpChanges : null;
      delete seg._hpChanges;
      if (!list || !list.length) continue;
      list.sort((a, b) => tlAxesEventTime(a) - tlAxesEventTime(b));
      if (!seg.tooltip || typeof seg.tooltip !== 'object') seg.tooltip = { title: (seg.labelSegs || []).join(' · '), lines: [] };
      if (!Array.isArray(seg.tooltip.lines)) seg.tooltip.lines = [];
      const n = Math.min(TL_AXIS_HP_MAX_LINES, list.length);
      for (let i = 0; i < n; i++) {
        const e = list[i];
        seg.tooltip.lines.push(e.type === 'BondOfLife' ? tlAxesBolChangeLine(e) : tlAxesHpChangeLine(e));
      }
      if (list.length > TL_AXIS_HP_MAX_LINES) seg.tooltip.lines.push(`…（共 ${list.length} 条）`);
    }
  }
}

/**
 * v0.17 / P3 §3.1：特殊资源中文名。
 * 取 TL_RES.names 的下标 + TL_META.stats.resources.namesZh（与 names 同序）；缺失时回退 TL_RES.names 的英文 key，
 * 再缺失回退「资源N」。防御式读取（数据文件未更新 / 单元测试只喂部分源码时不抛异常）。
 */
function tlAxesResNameOf(resIdx, resourceKey) {
  const key = String(resourceKey || '');
  const names = (typeof TL_RES !== 'undefined' && TL_RES && Array.isArray(TL_RES.names)) ? TL_RES.names : [];
  const meta = (typeof TL_META !== 'undefined' && TL_META && TL_META.stats) ? TL_META.stats.resources : null;
  const zh = (meta && Array.isArray(meta.namesZh)) ? meta.namesZh : [];
  const n = Number(resIdx);
  let i = Number.isFinite(n) ? n : -1;
  if (!(i >= 0 && i < names.length) && key) i = names.indexOf(key);
  if (i >= 0) {
    if (zh[i]) return String(zh[i]);
    if (names[i]) return String(names[i]);
  }
  return key || (i >= 0 ? '资源' + i : '资源');
}

/** 资源数值格式化：最多 4 位小数（与数据侧 amount 精度一致，去掉 79.50000000001 这类浮点尾巴） */
function tlAxesResVal(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 1e4) / 1e4);
}

/**
 * 单条资源变化 tooltip 行：`资源变化：战斗意志 200 → 0（-200）`。
 * before = after − delta（引擎 delta 是 clamp 后的**实际**变化量，所以 before 反推即可）；
 * 正变化带 + 号（`夜魂值 0 → 80（+80）`）。
 */
function tlAxesResChangeLine(e) {
  const after = Number(e && e.value);
  const delta = Number(e && e.delta);
  const a = Number.isFinite(after) ? after : 0;
  const d = Number.isFinite(delta) ? delta : 0;
  const before = Math.round((a - d) * 1e4) / 1e4;
  const dTxt = (d > 0 ? '+' : '') + tlAxesResVal(d);
  return `${TL_AXIS_RES_LINE_PREFIX}${tlAxesResNameOf(e && e.resIdx, e && e.resource)} ${tlAxesResVal(before)} → ${tlAxesResVal(a)}（${dTxt}）`;
}

/**
 * v0.17 / P3 §3.1：把 ResourceChange 事件按 actionId 归到动作轴段，段 tooltip 追加资源变化行。
 *
 * 口径（与 §2.2 payload / §3.1 一致）：
 * - 只挂在 ActionStart 生成的真实动作段（受击 / 死亡 / 换人等虚拟段不挂）；
 * - cause='action'（数据 sr / pr consume_all）与 'rule'（源码规则）都算；cause='r-h4'（R-H4 回滚）不算；
 * - 归属优先级与 hitmark 相同：actionId → 事件顺序下该角色“打开中”的动作段 → 时间窗 [startMs, endMs]；
 * - 每段最多列 4 条，超出折叠为 `…（共 N 条）`；
 * - 没有资源变化的段 tooltip 完全保持旧内容（不新增空行 / 字段），不新增轴 lane、不改段数量 / 颜色 / 竖线。
 */
function tlAxesAttachResourceChanges(evs, realSegsByChar, segByStartEv) {
  // actionId → {seg, char}（与 hitmark 同口径：同一 id 只取第一条）
  const segByActionId = new Map();
  for (const [startEv, seg] of segByStartEv) {
    const id = startEv && startEv.actionId;
    if (id === undefined || id === null || String(id) === '') continue;
    const k = String(id);
    if (!segByActionId.has(k)) segByActionId.set(k, { seg, char: tlAxesEvChar(startEv) });
  }
  const realListOf = (ch) => realSegsByChar.get(String(ch || '')) || [];
  const openByChar = new Map();   // 事件顺序上该角色“打开中”的真实动作段
  const attach = (ch, actionId, e) => {
    let hit = null;
    if (actionId !== undefined && actionId !== null && String(actionId) !== '') {
      hit = segByActionId.get(String(actionId)) || null;
      if (hit && ch && hit.char && hit.char !== ch) hit = null;   // 角色不一致时退回事件顺序归属
    }
    let seg = hit ? hit.seg : (openByChar.get(ch) || null);
    if (!seg) {
      const t = tlAxesEventTime(e);
      let best = null;
      for (const s of realListOf(ch)) {
        if (!(Number(s.startMs) <= t && t <= Number(s.endMs))) continue;
        if (!best || s.startMs > best.startMs || (s.startMs === best.startMs && s.endMs < best.endMs)) best = s;
      }
      seg = best;
    }
    if (!seg) return;
    if (!Array.isArray(seg._resChanges)) seg._resChanges = [];
    seg._resChanges.push(e);
  };
  for (const e of evs) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'ActionStart') {
      const seg = segByStartEv.get(e);
      if (seg) openByChar.set(tlAxesEvChar(e), seg);
      continue;
    }
    if (e.type === 'ActionEnd') { openByChar.delete(tlAxesEvChar(e)); continue; }
    if (e.type !== 'ResourceChange') continue;
    // R-H4 回滚不是“变化”（动作被视为未执行）：不显示、不计入摘要
    if (String(e.cause || '') === 'r-h4') continue;
    attach(tlAxesEvChar(e), e.actionId, e);
  }
  // tooltip：按时间升序逐条列（每段最多 4 条 + 折叠行）；_resChanges 是内部临时字段，写完即删
  for (const segs of realSegsByChar.values()) {
    for (const seg of segs) {
      const list = Array.isArray(seg._resChanges) ? seg._resChanges : null;
      delete seg._resChanges;
      if (!list || !list.length) continue;
      list.sort((a, b) => tlAxesEventTime(a) - tlAxesEventTime(b));
      if (!seg.tooltip || typeof seg.tooltip !== 'object') seg.tooltip = { title: (seg.labelSegs || []).join(' · '), lines: [] };
      if (!Array.isArray(seg.tooltip.lines)) seg.tooltip.lines = [];
      const n = Math.min(TL_AXIS_RES_MAX_LINES, list.length);
      for (let i = 0; i < n; i++) seg.tooltip.lines.push(tlAxesResChangeLine(list[i]));
      if (list.length > TL_AXIS_RES_MAX_LINES) seg.tooltip.lines.push(`…（共 ${list.length} 条）`);
    }
  }
}

/**
 * v0.12 / Q49 + Q77：给 rows 内所有段补 frames:{startFrame,endFrame}，并在 tooltip 的「时间：」行之后
 * 插入 / 覆盖 `起止帧：第 A 帧 – 第 B 帧（60fps）`；truncated 段行尾加「（截断）」。
 * 统一在 rows 组装完成之后做，保证 CD reset 修剪 / 增益时长重算 / 模拟结束截断后的 endMs 也能拿到正确帧号。
 *
 * Q77 帧口径（按行区分，row.lane）：
 *   - 动作 / 增益 / CD 轴：沿用 Q49 的 round(ms×60/1000)（引擎 tMs 由帧反算，round 才互逆）；
 *   - 指令轴（row.lane === 'command'，含画在同一行的决策段）：startFrame = **floor**（该时刻落入的帧，
 *     1.275s → 第 76 帧而不是第 77 帧）；endFrame = ceil(endMs×60/1000)−1（段覆盖的最后一帧，
 *     endMs 恰在帧边界时不多算一帧），零长度段按 startFrame 兜底。
 */
function tlAxesApplySegFrames(rows) {
  for (const row of (rows || [])) {
    const isCommand = !!(row && row.lane === 'command');
    for (const seg of ((row && row.segments) || [])) {
      if (!seg) continue;
      let startFrame, endFrame;
      if (isCommand) {
        startFrame = tlAxesFrameOfFalling(seg.startMs);
        endFrame = Math.max(startFrame, tlAxesFrameOfCoveredEnd(seg.endMs));
      } else {
        startFrame = tlAxesFrameOf(seg.startMs);
        endFrame = tlAxesFrameOf(seg.endMs);
      }
      seg.frames = { startFrame, endFrame };
      if (!seg.tooltip || typeof seg.tooltip !== 'object') {
        seg.tooltip = { title: (seg.labelSegs || []).join(' · '), lines: [] };
      }
      if (!Array.isArray(seg.tooltip.lines)) seg.tooltip.lines = [];
      const lines = seg.tooltip.lines;
      // 已存在则先移除（同一 tooltip 可能被多行共享，保证幂等、不重复）
      for (let i = lines.length - 1; i >= 0; i--) {
        if (String(lines[i]).startsWith('起止帧：')) lines.splice(i, 1);
      }
      const truncated = Array.isArray(seg.flags) && seg.flags.includes('truncated');
      const line = `起止帧：第 ${startFrame} 帧 – 第 ${endFrame} 帧（60fps）${truncated ? '（截断）' : ''}`;
      const at = lines.findIndex((l) => String(l).startsWith('时间：'));
      lines.splice(at >= 0 ? at + 1 : lines.length, 0, line);
    }
  }
}

/* ---------------- 受击 / 护盾 / 霸体 / 死亡（D3 / Q37 / R-H9） ---------------- */

/** R-H9 / Q37 固定差异提醒文案（tooltip 必须带） */
const TL_AXIS_HITSTUN_REMINDER = '这是模拟器凑出来的受击动作；受击对动作的打断效果与受击动画时长都可能与游戏实际机制不同';

/**
 * v0.24 / Q98（§5.8.1 / R-E13）：敌人攻击被冻结 / 超载后移的信息行。
 * 受击段 / 免伤标记的 tooltip 共用；未后移（delayFrames 缺失或 0）返回空数组（tooltip 不出现该行）。
 * 文案必须说明「后移只改何时打、伤害仍按原采样间隔」。
 */
function tlAxesEnemyDelayLines(ev) {
  const frames = Number(ev && ev.delayFrames) || 0;
  if (!(frames > 0)) return [];
  const msRaw = Number(ev && ev.delayMs);
  const ms = Number.isFinite(msRaw) && msRaw > 0 ? msRaw : tlAxesFramesToMs(frames);
  const reasonCn = { freeze: '冻结', overload: '超载' };
  const reasons = [];
  if (Array.isArray(ev && ev.delayReasons)) {
    for (const raw of ev.delayReasons) {
      const cn = reasonCn[String(raw)] || String(raw || '');
      if (cn && reasons.indexOf(cn) < 0) reasons.push(cn);
    }
  }
  const frozenFrames = Math.max(0, Number(ev && ev.delayFrozenFrames) | 0);
  const overloadFrames = Math.max(0, Number(ev && ev.delayOverloadFrames) | 0);
  const parts = [];
  if (frozenFrames > 0) parts.push(`冻结 ${frozenFrames} 帧`);
  if (overloadFrames > 0) parts.push(`超载 ${overloadFrames} 帧`);
  const why = parts.length ? parts.join(' + ') : (reasons.length ? reasons.join(' + ') : '反应后移');
  return [`敌人攻击后移：+${tlAxesFmtDur(ms)}（${why}；伤害仍按原采样间隔）`];
}

/** 受击硬直段：HitstunStart/HitstunEnd 配对，画成独立「（虚拟）受击」动作段（不是小标记） */
/** v0.43-2：受击段的实际扣血判定与 tooltip 行。
 * 实测字段优先：hpBeforePct / hpAfterPct（缺 after 用 hpPct），actualDrop = before > after + eps；
 * 只有字段完全缺失的旧/合成数据才按 result 回退（hit/superarmor 有扣血，shield/invincible 无）。 */
function tlAxesHitDropMeta(ev, endEv, attack) {
  const sources = [ev, endEv, attack];
  const pick = (key) => {
    for (const s of sources) {
      if (!s || s[key] === undefined || s[key] === null || s[key] === '') continue;
      const n = Number(s[key]);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const before = pick('hpBeforePct');
  let after = pick('hpAfterPct');
  if (after === null) after = pick('hpPct');
  const dropField = pick('hpDropPct');
  if (before !== null && after !== null) {
    return { known: true, before, after, drop: Math.max(0, (before - after) * 100), actualDrop: before > after + 1e-9 };
  }
  if (dropField !== null) {
    const drop = Math.max(0, dropField);
    return { known: true, before: null, after: null, drop, actualDrop: drop > 1e-9 };
  }
  let resultKey = null;
  for (const s of sources) {
    if (s && s.result !== undefined && s.result !== null && String(s.result) !== '') { resultKey = String(s.result); break; }
  }
  if (resultKey === null) {
    for (const s of sources) {
      if (s && s.attackResult !== undefined && s.attackResult !== null && String(s.attackResult) !== '') { resultKey = String(s.attackResult); break; }
    }
  }
  if (resultKey === null) resultKey = 'hit';
  return { known: false, before: null, after: null, drop: null, actualDrop: resultKey === 'hit' || resultKey === 'superarmor' };
}

function tlAxesHitDropLine(meta) {
  if (meta && meta.known && meta.before !== null && meta.after !== null) {
    const dropText = meta.drop.toFixed(1);
    const rangeText = `${(meta.before * 100).toFixed(1)}% → ${(meta.after * 100).toFixed(1)}%`;
    return `实际扣血：${dropText}%（${meta.actualDrop ? '' : '未下降；'}${rangeText}）`;
  }
  if (meta && meta.known) {
    return `实际扣血：${meta.drop.toFixed(1)}%（${meta.actualDrop ? '有实际下降' : '未下降'}；前后值未记录）`;
  }
  return `实际扣血：未知（未记录前后值；按判定${meta && meta.actualDrop ? '视为有扣血' : '视为未扣血'}）`;
}

function tlAxesHitstunSegments(evs, opts, push) {
  // 同一次敌人攻击的 intervalMs 用于 tooltip（引擎先发 EnemyAttack、再发同 t 的 HitstunStart）
  const attacks = new Map();   // char -> [{t, ev}]
  for (const e of evs) {
    if (e.type !== 'EnemyAttack') continue;
    const ch = String(e.target || '');
    if (!ch) continue;
    if (!attacks.has(ch)) attacks.set(ch, []);
    attacks.get(ch).push({ t: tlAxesEventTime(e), ev: e });
  }
  const attackNear = (ch, t) => {
    const list = attacks.get(ch) || [];
    let best = null, bestDt = Infinity;
    for (const a of list) {
      const dt = Math.abs(a.t - t);
      if (dt < bestDt) { bestDt = dt; best = a.ev; }
    }
    return bestDt <= 2 ? best : null;   // 同一帧取整误差容忍
  };
  const open = new Map();   // char -> {start, ev}
  const close = (ch, st, endMs, cut, endEv) => {
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    if (opts.durationMs > 0 && end > opts.durationMs) { end = opts.durationMs; cut = true; }
    if (!(end > st.start)) return;    // 零长度（例如致死攻击同帧结束）不画段
    const attack = attackNear(ch, st.start);
    const seg = tlAxesMakeHitstunSeg(st.start, end, st.ev, attack, opts, endEv);
    if (cut) tlAxesAddFlag(seg, 'truncated');
    push(ch, seg);
  };
  for (const e of evs) {
    if (e.type === 'HitstunStart') {
      const ch = tlAxesEvChar(e);
      const prev = open.get(ch);
      if (prev) close(ch, prev, tlAxesEventTime(e), false, null);   // 连续受击：上一段到本次受击瞬间结束
      open.set(ch, { start: tlAxesEventTime(e), ev: e });
    } else if (e.type === 'HitstunEnd') {
      const ch = tlAxesEvChar(e);
      const st = open.get(ch);
      if (!st) continue;
      open.delete(ch);
      close(ch, st, tlAxesEventTime(e), false, e);
    }
  }
  for (const [ch, st] of open) {
    const frames = Number(st.ev.durationFrames) || 0;
    let end = frames > 0 ? st.start + tlAxesFramesToMs(frames) : (opts.durationMs > 0 ? opts.durationMs : st.start);
    if (opts.durationMs > 0 && end > opts.durationMs) end = opts.durationMs;
    close(ch, st, end, true, null);
  }
}

/** 单个「（虚拟）受击」动作段（第 1 段固定前缀；第 2 段轻/重硬直；红色系；tooltip 含差异提醒） */
function tlAxesMakeHitstunSeg(start, end, ev, attack, opts, endEv) {
  const ch = tlAxesEvChar(ev);
  const atk = attack || {};
  const heavy = (typeof ev.heavy === 'boolean')
    ? ev.heavy
    : ((typeof atk.heavy === 'boolean') ? atk.heavy : Number(atk.intervalMs) > 5000);
  const frames = Number(ev.durationFrames) || 0;
  const durMs = frames > 0 ? tlAxesFramesToMs(frames) : Math.max(0, end - start);
  const kindCn = heavy ? '重硬直' : '轻硬直';
  const labelSegs = ['（虚拟）受击', `${kindCn} ${tlAxesFmtDur(durMs)}`];
  const dmgRaw = Number(ev.dmgPct !== undefined ? ev.dmgPct : atk.dmgPct);
  const dmgPct = Number.isFinite(dmgRaw) ? dmgRaw : null;
  const intervalMs = Number.isFinite(Number(atk.intervalMs)) ? Number(atk.intervalMs) : null;
  const resultKey = String(ev.attackResult || atk.result || 'hit');
  const resultCn = { hit: '命中', shield: '护盾免伤', invincible: '无敌免伤', superarmor: '霸体受击' }[resultKey] || '命中';
  const dropMeta = tlAxesHitDropMeta(ev, endEv, atk);
  const lines = [
    `时间：${tlAxesFmtSec(start)} – ${tlAxesFmtSec(end)}`,
    `角色：${opts.nameOf(ch) || ch || '（未知角色）'}`,
    `判定：命中`,
    `攻击结果：${resultCn}`,
    `名义伤害：${dmgPct === null ? '未知' : dmgPct.toFixed(1) + '%'}`,
    tlAxesHitDropLine(dropMeta),
    `攻击间隔：${intervalMs === null ? '未知' : tlAxesFmtDur(intervalMs)}`,
    `硬直时长：${tlAxesFmtDur(durMs)}（${kindCn}）`,
  ];
  for (const line of tlAxesEnemyDelayLines(atk)) lines.push(line);   // v0.24 / Q98
  lines.push(`差异提醒：${TL_AXIS_HITSTUN_REMINDER}`);
  const flags = ['hitstun', heavy ? 'heavy' : 'light', 'virtual-hit', dropMeta.actualDrop ? 'hp-drop' : 'no-hp-drop'];
  return tlAxesSeg(start, end, labelSegs, tlAxesTip(`（虚拟）受击 · ${kindCn}`, lines), flags, heavy ? '#b71c1c' : '#e57373', '受击');
}

/** EnemyAttack 判定为 shield / invincible / superarmor 时，在目标角色动作轴画短标记段（不与 hitstun 段重复） */
function tlAxesEnemyResultSegments(evs, opts, push, out) {
  // v0.43-2：所有受击段统一“（虚拟）受击”前缀；低层对象由实际扣血字段决定，不由 result 名称决定。
  const kindMap = { shield: '护盾免伤', invincible: '无敌免伤', superarmor: '霸体受击' };
  const labelMap = { shield: '（虚拟）受击·护盾免伤', invincible: '（虚拟）受击·无敌免伤', superarmor: '（虚拟）受击·霸体受击' };
  const colorMap = { shield: '#42a5f5', invincible: '#ffd54f', superarmor: '#8d6e63' };
  for (const e of evs) {
    if (e.type !== 'EnemyAttack') continue;
    const result = String(e.result || '');
    if (!labelMap[result]) continue;    // result=hit 由 HitstunStart 画虚拟受击段，不再画标记
    const ch = String(e.target || '');
    if (!ch) continue;
    const t = tlAxesEventTime(e);
    let end = t + 200;                  // 短标记（约 12 帧）
    if (opts.durationMs > 0 && end > opts.durationMs) end = opts.durationMs;
    if (!(end > t)) continue;
    // 防御：若同角色该时段已有 hitstun 段（引擎把 shield 也发 Hitstun 的异常数据），不重复画
    const dup = (out.get(ch) || []).some(s => s.flags && s.flags.includes('hitstun') && s.startMs < end && s.endMs > t);
    if (dup) continue;
    const label = labelMap[result];
    const kindCn = kindMap[result];
    const dropMeta = tlAxesHitDropMeta(e, null, null);
    const dmgRaw = Number(e.dmgPct);
    const dmgText = Number.isFinite(dmgRaw) ? dmgRaw.toFixed(1) + '%' : '未知';
    const intervalText = Number.isFinite(Number(e.intervalMs)) ? tlAxesFmtDur(e.intervalMs) : '未知';
    const lines = [
      `时间：${tlAxesFmtSec(t)} – ${tlAxesFmtSec(end)}`,
      `角色：${opts.nameOf(ch) || ch || '（未知角色）'}`,
      `判定：${kindCn}`,
      `名义伤害：${dmgText}`,
      tlAxesHitDropLine(dropMeta),
      `攻击间隔：${intervalText}`,
    ];
    for (const line of tlAxesEnemyDelayLines(e)) lines.push(line);   // v0.24 / Q98
    if (dropMeta.after !== null) lines.push(`受击后血量：${(dropMeta.after * 100).toFixed(1)}%`);
    else if (Number.isFinite(Number(e.hpPct))) lines.push(`受击后血量：${(Number(e.hpPct) * 100).toFixed(1)}%`);
    lines.push('说明：这是敌人攻击的判定结果标记（不是动作）');
    const flags = [result, 'virtual-hit', dropMeta.actualDrop ? 'hp-drop' : 'no-hp-drop'];
    push(ch, tlAxesSeg(t, end, [label], tlAxesTip(`（虚拟）受击 · ${kindCn}`, lines), flags, colorMap[result], '受击'));
  }
}

/** Death → 死亡前 120 帧（2.0s）「被击败」凑数动作段（契约 §4 / §5.8.1） */
function tlAxesDeathSegments(evs, opts, push) {
  const seen = new Set();
  for (const e of evs) {
    if (e.type !== 'Death') continue;
    const ch = tlAxesEvChar(e);
    if (!ch || seen.has(ch)) continue;
    seen.add(ch);
    const t = tlAxesEventTime(e);
    let end = t + 2000;                 // 120 帧
    if (opts.durationMs > 0 && end > opts.durationMs) end = opts.durationMs;
    if (!(end > t)) continue;
    const lines = [
      `时间：${tlAxesFmtSec(t)} – ${tlAxesFmtSec(end)}`,
      `角色：${opts.nameOf(ch) || ch || '（未知角色）'}`,
      `死亡时刻：${tlAxesFmtSec(t)}`,
      `被击败动作：死亡后 120 帧（2.0s，凑数动作）`,
      `说明：该动作结束后模拟截断`,
    ];
    push(ch, tlAxesSeg(t, end, ['被击败'], tlAxesTip('被击败', lines), ['death'], '#455a64', '死亡'));
  }
}

/* ---------------- 持续冲刺独立动作段（v0.10 / D14 / Q43 / R-N5） ---------------- */

/**
 * 持续冲刺：Sprint(start)→Sprint(end) 在动作轴画成独立动作段（D14/Q43）。
 * 段到 Sprint(end) / 同角色下一条 ActionStart（防御：世界通常先发 Sprint end）/ 模拟结束（截断）为止。
 * 与同角色同起止的已有段去重（例如换人段）。
 */
function tlAxesSprintSegments(evs, opts, push, out) {
  const open = new Map();   // char -> { start, ev }
  const close = (ch, st, endMs, endEv, noEnd) => {
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    if (!(end > st.start)) return;
    let clipped = opts.durationMs > 0 && end > opts.durationMs;
    if (clipped) end = opts.durationMs;
    const dir = Number(st.ev && st.ev.dir) || 0;
    const dirCn = (dir >= 1 && dir <= 8) ? TL_AXIS_MOVE_CN[dir] : '';
    const endReasonKey = noEnd ? 'truncated' : String((endEv && endEv.reason) || 'end');
    const endReasonCn = {
      release: '松开冲刺键/移动键', action: '开始其它动作', switch: '被换人打断',
      interrupt: '被受击打断', death: '角色被击败', start: '未收到结束事件（按下一次开始收尾）',
      truncated: '没有结束事件（画到模拟结束并截断）',
    }[endReasonKey] || '结束';
    const staminaStart = Number(st.ev && st.ev.stamina);
    const staminaEnd = endEv ? Number(endEv.stamina) : NaN;
    let staminaText = '未知';
    if (Number.isFinite(staminaStart) && Number.isFinite(staminaEnd)) {
      staminaText = `${staminaStart.toFixed(1)} → ${staminaEnd.toFixed(1)}（25/s 持续消耗）`;
    } else if (Number.isFinite(staminaStart)) {
      staminaText = `${staminaStart.toFixed(1)}（开始）`;
    }
    const lines = [
      `时间：${tlAxesFmtSec(st.start)} – ${tlAxesFmtSec(end)}`,
      `角色：${opts.nameOf(ch) || ch || '（未知角色）'}`,
      `方向：${dirCn || '未知'}`,
      `体力：${staminaText}`,
      `结束原因：${endReasonCn}`,
    ];
    if (noEnd) lines.push('截断：没有 Sprint(end) 事件，段画到模拟结束');
    const labelSegs = ['D', tlAxesSprintText(dir)];
    const seg = tlAxesSeg(st.start, end, labelSegs, tlAxesTip(labelSegs.join(' · '), lines), ['sprint'], '', '');
    if (noEnd || clipped) tlAxesAddFlag(seg, 'truncated');
    // 同角色同起止段不重复（例如已画过换人段/冲刺段）
    const dup = (out.get(ch) || []).some(s => s.startMs === seg.startMs && s.endMs === seg.endMs);
    if (!dup) push(ch, seg);
  };
  for (const e of evs) {
    const t = tlAxesEventTime(e);
    if (e.type === 'Sprint') {
      const ch = tlAxesEvChar(e);
      if (!ch) continue;
      if (e.kind === 'start') {
        const prev = open.get(ch);
        if (prev) close(ch, prev, t, e, false);   // 防御：上次没有 end，按下一次开始收尾
        open.set(ch, { start: t, ev: e });
      } else if (e.kind === 'end') {
        const st = open.get(ch);
        if (!st) continue;
        open.delete(ch);
        close(ch, st, t, e, false);
      }
      continue;
    }
    // 同角色下一条 ActionStart 也能收尾（世界会先发 Sprint end；这里只做防御）
    if (e.type === 'ActionStart') {
      const ch = tlAxesEvChar(e);
      const st = open.get(ch);
      if (!st) continue;
      open.delete(ch);
      close(ch, st, t, null, false);
    }
  }
  for (const [ch, st] of open) close(ch, st, opts.durationMs, null, true);
}

/** 单个动作段（命名见历史设计文档 §5.7.1） */
function tlAxesMakeActionSeg(e, start, end, reason, opts) {
  const charsData = opts.charsData || {};
  const ch = tlAxesEvChar(e);
  const action = String(e.action || '');
  const data = charsData[ch] || {};
  const tal = (data && data.tal) || {};
  const ni = Number(e.normalIndex) || 0;
  const holdPrefix = tlAxesHoldPrefix(e);
  let short = TL_AXIS_ACTION_SHORT[action] || '';
  if (!short) {
    // 未知动作：回退到“动作”+序号，绝不输出英文 key
    short = '动作';
  }
  let second = '';
  if (action === 'attack' || action === 'charge' || action === 'aim' || action === 'low_plunge' || action === 'high_plunge') {
    second = tal.a || TL_AXIS_ACTION_CN[action] || '普通攻击';
  } else if (action === 'skill') {
    second = tal.e || TL_AXIS_ACTION_CN.skill;
  } else if (action === 'burst') {
    second = tal.q || TL_AXIS_ACTION_CN.burst;
  } else if (action === 'walk') {
    second = tlAxesMoveText(e);
  } else if (action === 'dash') {
    second = '冲刺';
  } else if (action === 'jump') {
    second = e.enhanced ? '（增强）跳跃' : '跳跃';
  } else if (action === 'switch') {
    short = '换人';
    second = '切换到' + (opts.nameOf(String(e.to || e.target || '')) || '（未知角色）');
  }
  if (short === '换人' && second) {
    // 换人不是“动作简写 · 动作名”，只写一句“切换到xx”
  } else {
    if (ni > 0 && action === 'attack') short = 'N' + ni;
    if (holdPrefix && second) second = holdPrefix + second;
  }
  const labelSegs = short === '换人' ? [second] : [short, second].filter(Boolean);
  const variantKey = String(e.variantKey || '');
  const lines = [
    `时间：${tlAxesFmtSec(start)} – ${tlAxesFmtSec(end)}`,
    `动作：${TL_AXIS_ACTION_CN[action] || '动作'}`,
  ];
  // v0.37：合成动作必须明示“凑数/施主/众数或均值依据”，不得伪装成真实帧表。
  for (const ln of tlAxesPlaceholderLines(e)) lines.push(ln);
  // v0.37 / linked-charge：只在起手时命中的合成动作 tooltip 追加联动预览（不覆盖凑数来源说明）。
  for (const ln of tlAxesPreviewLinkedLines(e)) lines.push(ln);
  // v0.20 / Q77：动作轴只显示游戏侧信息 —— 按键输入的「按下 / 松开接收帧」（契约 §4 ActionStart.pressFrame/
  // releaseFrame；无效输入没有 ActionStart，未知帧不输出该行）。BGI 侧的 index / priority / 触发条件 /
  // 子指令 / 指令串等改为只在指令轴自己的 tooltip 展示，不再串到动作轴。
  for (const ln of tlAxesInputFrameLines(e)) lines.push(ln);
  if (variantKey) lines.push(`变体：${variantKey}`);
  if (action === 'attack' && ni > 0) lines.push(`连段：第 ${ni} 段`);
  if (Number.isFinite(Number(e.startMs)) && Number(e.startMs) !== start) lines.push(`起始帧：${Number(e.frame) || ''}`);
  const reasonCn = { natural: '自然结束', cancel: '被取消', switch: '被换人打断', interrupt: '被受击打断', death: '角色被击败', truncated: '模拟结束时截断' }[reason] || '结束';
  lines.push(`结束：${reasonCn}`);
  return tlAxesSeg(start, end, labelSegs, tlAxesTip(labelSegs.join(' · '), lines), [], '', '');
}

/** 移动类动作第 2 段：优先用引擎/ActionStart 里的方向（dir 可能是 1..8 编号，或 w/a/s/d 及组合） */
function tlAxesMoveText(e) {
  const dir = e ? (e.dir !== undefined ? e.dir : (e.direction !== undefined ? e.direction : e.moveDir)) : undefined;
  if (typeof dir === 'number' || (typeof dir === 'string' && /^\d+$/.test(dir))) {
    const n = Number(dir);
    if (n >= 1 && n <= 8) return TL_AXIS_MOVE_CN[n];
  }
  // 兼容旧事件 / 手造事件：单键或组合（'w' / 'w+d' / 'w,d' / 'w/a' / 'wd' …）→ 八方向（W/S、A/D 同按抵消）
  const k = String(dir === undefined || dir === null ? '' : dir).toLowerCase().trim();
  const stripped = k.replace(/[+/,|;:.\-\s]/g, '');
  if (!/^[wasd]{1,2}$/.test(stripped)) return '移动';
  let ns = 0, ew = 0;
  for (const ch of stripped) {
    if (ch === 'w') ns += 1;
    else if (ch === 's') ns -= 1;
    else if (ch === 'd') ew += 1;
    else if (ch === 'a') ew -= 1;
  }
  let n = 0;
  if (ns > 0) n = ew > 0 ? 2 : (ew < 0 ? 8 : 1);
  else if (ns < 0) n = ew > 0 ? 4 : (ew < 0 ? 6 : 5);
  else if (ew > 0) n = 3;
  else if (ew < 0) n = 7;
  return TL_AXIS_MOVE_CN[n] || '移动';
}

/** 持续冲刺第 2 段：`持续向前冲刺`（方向未知时只有 `持续冲刺`，R-N5/Q43） */
function tlAxesSprintText(dir) {
  const n = Number(dir);
  const moveCn = (n >= 1 && n <= 8) ? TL_AXIS_MOVE_CN[n] : '';
  return moveCn ? ('持续' + moveCn.replace('移动', '') + '冲刺') : '持续冲刺';
}

/** 短按 / 长按 / 特殊前缀（历史设计文档 §5.7.1 第 2 段） */
function tlAxesHoldPrefix(e) {
  const tier = e.holdTier !== undefined ? e.holdTier : e.hold;
  if (tier === undefined || tier === null || tier === '') return '';
  if (typeof tier === 'number') {
    if (tier >= 2) return '（特殊）';
    if (tier >= 1) return '（长按）';
    return '';
  }
  const s = String(tier).toLowerCase();
  if (s === 'hold' || s === 'hold=1' || s === 'long' || s === '1') return '（长按）';
  if (s === 'hold=2' || s === 'special' || s === '2') return '（特殊）';
  if (s === 'short' || s === 'tap') return '（短按）';
  return '';
}

/** 指令轴：CommandStart / CommandEnd 按 actionId+index+cmdIndex 配对（命名见 §5.7.2） */
function tlAxesCommandSegments(evs, opts, diagnostics) {
  const open = new Map();  // key -> [{start, ev}]
  const out = new Map();   // char -> seg[]
  const push = (ch, seg) => { if (!ch) return; if (!out.has(ch)) out.set(ch, []); out.get(ch).push(seg); };
  const keyOf = (e) => `${e.actionId || ''}|${e.index === undefined ? '' : e.index}|${e.cmdIndex === undefined ? '' : e.cmdIndex}`;
  let orphan = 0;

  for (const e of evs) {
    const t = tlAxesEventTime(e);
    if (e.type === 'CommandStart') {
      const k = keyOf(e);
      if (!open.has(k)) open.set(k, []);
      open.get(k).push({ start: t, ev: e, char: tlAxesEvChar(e) });
    } else if (e.type === 'CommandEnd') {
      const k = keyOf(e);
      const list = open.get(k);
      if (!list || !list.length) { orphan++; continue; }
      const st = list.shift();
      if (!list.length) open.delete(k);
      let end = Number.isFinite(Number(e.tMs)) ? Number(e.tMs) : t;
      if (!Number.isFinite(end) || end < st.start) end = st.start;
      const clipped = opts.durationMs > 0 && end > opts.durationMs;
      if (clipped) end = opts.durationMs;
      const seg = tlAxesMakeCommandSeg(st.ev, st.start, end, e, opts);
      if (clipped) tlAxesAddFlag(seg, 'truncated');
      push(st.char, seg);
    }
  }
  // 没有结束事件的指令（模拟被截断）：画到结束并标截断
  for (const list of open.values()) {
    for (const st of list) {
      const end = opts.durationMs > 0 ? opts.durationMs : st.start;
      const seg = tlAxesMakeCommandSeg(st.ev, st.start, Math.max(end, st.start), null, opts);
      tlAxesAddFlag(seg, 'truncated');
      push(st.char, seg);
    }
  }
  if (orphan) diagnostics.push({ level: 'info', text: `有 ${orphan} 个指令结束事件找不到对应开始事件（已忽略）。` });
  // 决策空白段（B/契约 §4 的 Decision）：画到同一指令行，浅色、flags=['decision']，标签与指令段不同以免混淆；
  // 与同角色命令段重叠时按“命令优先”裁剪（原地不遮挡命令段）。
  const decisions = tlAxesDecisionSegments(evs, opts, out, diagnostics);
  for (const [ch, segs] of decisions) {
    for (const seg of segs) push(ch, seg);
  }
  for (const segs of out.values()) tlAxesSortSegs(segs);
  return out;
}

/** 区间减法：从 [start,end] 里去掉 segs 覆盖的部分，返回剩余区间（按时间升序） */
function tlAxesSubtractIntervals(start, end, segs) {
  const pieces = [];
  let cursor = start;
  const list = (segs || [])
    .filter(s => s && Number(s.endMs) > Number(s.startMs))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  for (const s of list) {
    const a = Math.max(cursor, Number(s.startMs));
    const b = Math.min(end, Number(s.endMs));
    if (b <= cursor) continue;              // 完全在已覆盖范围左侧
    if (a > cursor) pieces.push([cursor, Math.min(a, end)]);
    cursor = Math.max(cursor, b);
    if (cursor >= end) break;
  }
  if (cursor < end) pieces.push([cursor, end]);
  return pieces.filter(([a, b]) => b > a);
}

/** 决策原因中文（§5.7.2 / 契约 §4；v0.22 C 口径新增 plain/action = 普通动作决策） */
function tlAxesDecisionReasonCn(reason) {
  const map = {
    'no-hit': '无命中', rotate: '旋转寻敌', switch: '切人识别',
    startup: '启动', check: '结束检测', plain: '普通动作', action: '普通动作',
  };
  return map[String(reason || '')] || '决策';
}

/* ---------------- 决策段 tooltip：Q 就绪快照（v0.22 / 用户 2026-12-11） ---------------- */

/** qSnap 最多列出的角色行数（队伍固定 4 人；超出部分忽略，保证 tooltip 行数不失控） */
const TL_AXIS_Q_SNAP_MAX = 4;
/** qSnap.reasons 原因码 → 中文（未知码原样输出；'resource:<name>' 单独映射） */
const TL_AXIS_Q_REASON_CN = {
  dead: '角色不可行动',
  hitstun: '受击硬直',
  cd: 'Q冷却中',
  energy: '能量不足',
  'variant-forbid': '变体被禁用',
};

/**
 * 毫秒 → 帧号：floor(ms × 60 / 1000)。
 * 决策段画在指令轴上，与 Q77 的指令轴段口径（时间落入的帧 = floor）保持一致，
 * 避免同一 tooltip 内「第 N 帧条件求值时识别」与「起止帧」在 x.5 帧边界差 1（旧 round 会这样）。
 * 非法 / 负值按 0。
 */
function tlAxesQSnapFrame(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? Math.floor(n * 60 / 1000) : 0;
}

/** qSnap 单个原因码 → 中文；'resource:<name>' 优先用快照 resources 里的中文名（没有则查 TL_RES） */
function tlAxesQSnapReasonCn(raw, resources) {
  const r = String(raw === null || raw === undefined ? '' : raw);
  if (!r) return '';
  if (r.indexOf('resource:') === 0) {
    const key = r.slice('resource:'.length);
    const hit = (resources || []).find(x => x && String(x.name) === key);
    const name = hit ? String(hit.zh || hit.name || key) : tlAxesResNameOf(-1, key);
    return `资源不足（${name}）`;
  }
  return TL_AXIS_Q_REASON_CN[r] || r;
}

/** qSnap 单个资源 → `中文名 当前/上限`（有 min 门槛才追加 `，门槛 ≥N`；无中文名不输出） */
function tlAxesQSnapResText(res) {
  if (!res || typeof res !== 'object') return '';
  const name = String(res.zh || res.name || '');
  if (!name) return '';
  let s = `${name} ${tlAxesResVal(res.value)}/${tlAxesResVal(res.max)}`;
  const min = res.min;
  if (min !== null && min !== undefined && min !== '' && Number.isFinite(Number(min))) {
    s += `，门槛 ≥${tlAxesResVal(min)}`;
  }
  return s;
}

/**
 * v0.22 / 用户 2026-12-11：决策段 tooltip 末尾追加 Q 就绪快照（标题 + 每名角色一行）。
 * 严格向后兼容：qSnap 缺失 / 非数组 / 空数组时返回 []（旧 Decision 事件 tooltip 逐字不变）。
 * 契约（sched 主循环 Decision 新增字段）：
 *   qSnap: [{ key, name, ready, qKind, reasons:[], qCdLeftSec,
 *             energy, energyMax, burstCost, energyMin,          // v0.23 / Q95 新增（缺字段的旧快照按无能量处理）
 *             resources:[{name,zh,value,max,min}] }]
 *   qSnapMs: number（条件求值 / 被识别帧的毫秒时刻）
 * @param {object} e Decision 事件
 * @param {number} fallbackMs qSnapMs 缺失时用段 startMs 算帧号
 */
function tlAxesQSnapLines(e, fallbackMs) {
  const snap = (e && Array.isArray(e.qSnap)) ? e.qSnap.filter(x => x && typeof x === 'object') : [];
  if (!snap.length) return [];
  const raw = Number(e && e.qSnapMs);
  const ms = Number.isFinite(raw) && raw >= 0 ? raw : (Number(fallbackMs) || 0);
  const lines = [`Q 就绪（第 ${tlAxesQSnapFrame(ms)} 帧条件求值时识别）：`];
  for (const it of snap.slice(0, TL_AXIS_Q_SNAP_MAX)) {
    const name = String(it.name || it.key || '') || '（未知角色）';
    if (it.ready === true) { lines.push(`${name}：就绪`); continue; }
    const resList = Array.isArray(it.resources) ? it.resources.filter(x => x && typeof x === 'object') : [];
    const parts = [];
    const cd = Number(it.qCdLeftSec);
    const hasCdSec = Number.isFinite(cd) && cd > 0;
    const reasons = (Array.isArray(it.reasons) ? it.reasons : [])
      // cd 原因与下面的「Q冷却 x.xs」是同一件事：有具体秒数时只显示秒数，避免「Q冷却中；Q冷却 3.0s」重复
      .filter(r => !(hasCdSec && String(r) === 'cd'))
      .map(r => tlAxesQSnapReasonCn(r, resList)).filter(Boolean);
    if (reasons.length) parts.push(reasons.join(' · '));
    if (hasCdSec) parts.push(`Q冷却 ${cd.toFixed(1)}s`);
    // v0.23 / Q95（R-U13）：元素充能 当前/上限（energyMax>0 的角色；缺字段的旧快照不显示，保持逐字兼容）。
    // 能量门槛只在「与角色级 burstCost 不同」时显示——即特殊 Q 的变体 pr[0] 门槛（瓦雷莎/菲林斯 30 < bcost），
    // 普通能量 Q 的门槛就是 bcost（已由「当前/上限」表达），不再重复输出「门槛 ≥上限」噪声。
    const eMax = Number(it.energyMax);
    if (Number.isFinite(eMax) && eMax > 0) {
      let eTxt = `元素充能 ${tlAxesResVal(it.energy)}/${tlAxesResVal(eMax)}`;
      const eMin = Number(it.energyMin);
      const bCost = Number(it.burstCost);
      if (Number.isFinite(eMin) && eMin > 0
        && !(Number.isFinite(bCost) && bCost > 0 && Math.abs(eMin - bCost) < 1e-9)) {
        eTxt += `，门槛 ≥${tlAxesResVal(eMin)}`;
      }
      parts.push(eTxt);
    }
    const resTxt = resList.map(tlAxesQSnapResText).filter(Boolean);
    if (resTxt.length) parts.push(`资源 ${resTxt.join(' · ')}`);
    lines.push(parts.length ? `${name}：未就绪（${parts.join('；')}）` : `${name}：未就绪`);
  }
  return lines;
}

/** 单个决策段（浅色；命名与指令段的 [index · 动作名] 区分开） */
function tlAxesMakeDecisionSeg(start, end, e, opts, extra) {
  const reason = String(e.reason || 'no-hit');
  const reasonCn = tlAxesDecisionReasonCn(reason);
  // v0.22 C 口径：普通动作决策（plain）数量最多，轴上只显示「决策」一段，避免与切人识别/结束检测混淆
  const isPlain = reason === 'plain' || reason === 'action';
  const labelSegs = isPlain ? ['决策'] : ['决策', reasonCn];
  const lines = [
    `时间：${tlAxesFmtSec(start)} – ${tlAxesFmtSec(end)}`,
    `类型：决策时间（不是指令执行）`,
    `原因：${reasonCn}`,
    `耗时：${tlAxesFmtSec(end - start)}`,
  ];
  // R-N6/Q44：切人决策的 tooltip 补上下场角色（标题 / 第 2 段保持「决策 · 切人识别」）
  if (reason === 'switch' && (e.switchFrom || e.switchTo)) {
    const nameOf = (opts && typeof opts.nameOf === 'function') ? opts.nameOf : (k) => String(k || '');
    const fromKey = String(e.switchFrom || '');
    const toKey = String(e.switchTo || tlAxesEvChar(e) || '');
    lines.push(`下场：${fromKey ? (nameOf(fromKey) || fromKey) : '未知'}`);
    lines.push(`上场：${toKey ? (nameOf(toKey) || toKey) : '未知'}`);
  }
  const note = String(e.note || '').trim();
  if (note) lines.push(`说明：${note}`);
  // v0.22 / 用户 2026-12-11 BUG：开场处理并入本段时，在 tooltip 末尾追加「含开场处理」说明（标题 / 行不变）
  const ex = (extra && typeof extra === 'object') ? extra : {};
  if (ex.startup && Number.isFinite(Number(ex.startup.start)) && Number.isFinite(Number(ex.startup.end))) {
    lines.push(`含开场处理（${tlAxesFmtSec(ex.startup.start)} – ${tlAxesFmtSec(ex.startup.end)}）`);
  }
  // v0.22 / 用户 2026-12-11：Q 就绪快照（qSnap 缺失时 tooltip 逐字保持旧内容）
  for (const ln of tlAxesQSnapLines(e, start)) lines.push(ln);
  // flags 只用 UI 已识别的英文标记（'decision' 由 UI 映射为「决策」并上浅色样式）；idle/check 通过 labelSegs 区分
  return tlAxesSeg(start, end, labelSegs, tlAxesTip(`决策 · ${reasonCn}`, lines), ['decision'], '', '决策');
}

/** C 口径：命令间隙超过该值时不合成普通决策段（避免把长时间空闲误画成决策时间；真实轮次决策时间是几十~几百 ms） */
const TL_AXIS_PLAIN_SYNTH_MAX_MS = 5000;

/**
 * 决策轴段：Decision 事件按 char 落到该角色的指令行，并裁剪掉被命令段覆盖的时段。
 *
 * v0.22 / 用户 2026-12-11 BUG：开场处理（reason='startup'，tStart=0、tEnd=启动耗时）不再单独成段。
 * 把它的时间并入**其后第一条同目标行的非 startup 决策段**（该段 startMs 提前到 startup.tStart，
 * tooltip 追加「含开场处理（a – b）」）；合并只在两者时间相接（中间没有命令段 / 动作间隔）时发生，
 * 找不到可并入的后续决策段时回退旧行为（「决策 · 启动」仍单独显示）并写一条 info 诊断。
 *
 * v0.22 C 口径（用户 2026-12-11 修订）：所有动作的普通决策段都要显示（不再按 Q70 默认隐藏）——
 * 所有 Decision 事件（plain/action、no-hit、switch、check、rotate、startup）都参与画段；没有独立
 * Decision 事件的轮次（preAction / sched 未补事件）用命令段间隙合成 plain 决策段。因此第一个动作前的
 * 决策段从 0（startup.tStart）一直覆盖到第一个动作 CommandStart。
 * 合并后仍沿用“命令段优先”的裁剪（tlAxesSubtractIntervals），所以决策段不会遮挡同角色命令段。
 */
function tlAxesDecisionSegments(evs, opts, commandByChar, diagnostics) {
  const out = new Map();
  const push = (ch, seg) => { if (!ch) return; if (!out.has(ch)) out.set(ch, []); out.get(ch).push(seg); };
  let missing = 0;
  // 1) 事件 → 候选段（目标行：主 char 上场角色；切人决策再复制到 switchFrom 下场角色行，R-N6/Q44）
  const cands = [];
  for (const e of evs) {
    if (e.type !== 'Decision') continue;
    const reason = String(e.reason || 'no-hit');
    // R-N6/Q44：切人决策若缺 char 可用 switchTo 兜底（不产生 char 为空的段）
    const ch = tlAxesEvChar(e) || (reason === 'switch' ? String(e.switchTo || '') : '');
    if (!ch) { missing++; continue; }
    let start = Number(e.tStart);
    let end = Number(e.tEnd);
    if (!Number.isFinite(start)) start = tlAxesEventTime(e);
    if (!Number.isFinite(end)) end = start;
    if (opts.durationMs > 0) {
      start = Math.min(Math.max(0, start), opts.durationMs);
      end = Math.min(Math.max(0, end), opts.durationMs);
    }
    if (!(end > start)) continue;
    const targets = [ch];
    if (reason === 'switch') {
      const from = String(e.switchFrom || '');
      if (from && from !== ch) targets.push(from);
    }
    cands.push({ e, reason, ch, targets, start, end, isStartup: reason === 'startup', mergeStartup: null });
  }
  // 1.5) v0.22 C 口径：普通动作决策段也要显示（不再是 Q70 的“默认不画”）。
  //   优先用 sched 的 plain/action Decision 事件；若某轮只有命令事件、没有独立 Decision（例如 preAction，
  //   或 sched 尚未补事件的普通动作），按 Q70「覆盖上一 CommandEnd → 本 CommandStart」用命令段间隙合成。
  //   防御：被更早决策段完整覆盖的重复候选（sched 不该同时给 switch + plain）直接丢弃。
  const deduped = [];
  for (const c of cands) {
    if (!c.isStartup && deduped.some(d => !d.isStartup
      && c.targets.every(ch => d.targets.includes(ch))
      && d.start <= c.start + 1 && d.end >= c.end - 1)) continue;
    deduped.push(c);
  }
  cands.length = 0;
  for (const c of deduped) cands.push(c);
  // 每个角色行上，「上一命令结束 / 已被决策段覆盖到的最近时刻 → 本命令开始」之间没有 Decision 事件的
  // 尾巴就是这一轮的决策时间 → 合成一个 plain 决策段（有 sched plain 事件时这里不会触发）。
  const covByChar = new Map();   // char -> [{startMs,endMs}]（事件级决策段，用于判断是否已覆盖）
  for (const c of cands) {
    for (const ch of c.targets) {
      if (!covByChar.has(ch)) covByChar.set(ch, []);
      covByChar.get(ch).push({ startMs: c.start, endMs: c.end });
    }
  }
  let synthCount = 0;
  for (const [ch, cmdSegs] of commandByChar) {
    const cmds = (cmdSegs || [])
      .filter(s => s && Number(s.endMs) > Number(s.startMs))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    if (!cmds.length) continue;
    const covs = covByChar.get(ch) || [];
    let prevEnd = 0;
    for (const cmd of cmds) {
      const cs = Number(cmd.startMs);
      // base = max(上一命令结束, 该行已有决策段的最近结束时刻) → [base, cs) 未被事件覆盖
      let base = prevEnd;
      for (const cv of covs) if (cv.endMs <= cs && cv.endMs > base) base = cv.endMs;
      const gap = cs - base;
      if (gap >= 1 && gap <= TL_AXIS_PLAIN_SYNTH_MAX_MS) {
        cands.push({
          e: {
            type: 'Decision', reason: 'plain', char: ch, tStart: base, tEnd: cs,
          note: '该轮没有独立 Decision 事件，按命令段间隙合成（覆盖上一 CommandEnd → 本 CommandStart）',
          },
          reason: 'plain', ch, targets: [ch], start: base, end: cs,
          isStartup: false, mergeStartup: null, synthetic: true,
        });
        synthCount++;
      }
      prevEnd = Math.max(prevEnd, Number(cmd.endMs) || cs);
    }
  }
  if (synthCount) {
    diagnostics.push({ level: 'info', text: `已按命令段间隙合成 ${synthCount} 个普通动作决策段（该轮没有独立 Decision 事件）。` });
  }
  // 按开始时刻排序（startup 在最前），后面合并开场处理时取“其后第一条”才有确定顺序
  cands.sort((a, b) => a.start - b.start || a.end - b.end);
  // 2) 命令段优先：决策段只画该角色命令段没覆盖的部分，避免同一条指令行里明显重叠
  const piecesOf = (c, targetCh, startOverride) => {
    const start = Number.isFinite(Number(startOverride)) ? Number(startOverride) : c.start;
    return tlAxesSubtractIntervals(start, c.end, commandByChar.get(targetCh) || []).filter(([a, b]) => b - a >= 1);
  };
  // 3) 开场处理并入后续决策段：只在“与其后第一条同角色决策段时间相接”时合并（典型：startup 之后紧接着
  //    首个动作前的切人/检测决策，start 恰好等于 startup.tEnd）；中间隔着命令段/动作的不合并，回退旧行为。
  for (const su of cands.filter(c => c.isStartup)) {
    const suCh = su.targets[0] || '';
    let target = null;
    if (suCh) {
      for (const c of cands) {
        if (c === su || c.isStartup) continue;
        if (!c.targets.includes(suCh)) continue;
        if (c.start < su.start || c.start > su.end + 1) continue;
        target = c;
        break;
      }
    }
    if (target) {
      // 合并后的片段必须仍保留开场处理时段（若它整个被命令段覆盖，合并只会丢掉开场处理 → 回退旧行为）
      const mergedPieces = piecesOf(target, suCh, Math.min(target.start, su.start));
      if (mergedPieces.length && mergedPieces[0][0] <= su.end + 1) {
        target.mergeStartup = su;
        continue;
      }
    }
    // 回退旧行为：单独输出「决策 · 启动」段（仍按命令段裁剪），并写一条 info 诊断说明原因
    for (const targetCh of su.targets) {
      for (const [a, b] of piecesOf(su, targetCh)) push(targetCh, tlAxesMakeDecisionSeg(a, b, su.e, opts));
    }
    diagnostics.push({
      level: 'info',
      text: `「决策 · 启动」（${tlAxesFmtSec(su.start)} – ${tlAxesFmtSec(su.end)}）没有可并入的后续决策段`
        + '（其后第一条同角色决策段不与该开场处理时间相接，或被命令段隔开），开场处理仍单独显示。',
    });
  }
  // 4) 输出其余决策段；被并入开场处理的段只在其目标行（startup 所在角色行）把起点提前
  for (const c of cands) {
    if (c.isStartup) continue;
    for (const targetCh of c.targets) {
      const merge = (c.mergeStartup && c.mergeStartup.targets[0] === targetCh) ? c.mergeStartup : null;
      const start = merge ? Math.min(c.start, merge.start) : c.start;
      const pieces = piecesOf(c, targetCh, start);
      for (let i = 0; i < pieces.length; i++) {
        const [a, b] = pieces[i];
        // 含开场处理的说明只挂在合并后的第一段上（后面被命令段剪出来的段不重复声明开场处理）
        const extra = (merge && i === 0) ? { startup: { start: merge.start, end: merge.end } } : null;
        push(targetCh, tlAxesMakeDecisionSeg(a, b, c.e, opts, extra));
      }
    }
  }
  for (const segs of out.values()) tlAxesSortSegs(segs);
  if (missing) diagnostics.push({ level: 'info', text: `有 ${missing} 个决策事件没有角色字段（char），已忽略对应决策段。` });
  return out;
}

/**
 * 单个指令段（命名见历史设计文档 §5.7.2）。
 * v0.20 / Q77：BGI 策略侧信息（index / priority / 触发条件 / 子指令 / 指令串 / 重试 / 结果）**只留在指令轴**
 * 自己的 tooltip 里；动作轴 tooltip 改为显示游戏侧按键接收帧（见 tlAxesMakeActionSeg），不再从这里串过去。
 */
function tlAxesMakeCommandSeg(startEv, start, end, endEv, opts) {
  const info = startEv || {};
  const idx = info.index === undefined || info.index === null ? '' : String(info.index);
  const name = String(info.name || '').trim() || '（未命名）';
  const labelSegs = [idx || '?', name];
  const retries = endEv ? Number(endEv.retries) || 0 : 0;
  const priority = info.priority === undefined || info.priority === null ? '' : String(info.priority);
  const cmdIndex = info.cmdIndex === undefined || info.cmdIndex === null ? '' : String(info.cmdIndex);
  const commands = String(info.commands || '');
  const condition = String(info.condition || '').trim();
  const lines = [
    `时间：${tlAxesFmtSec(start)} – ${tlAxesFmtSec(end)}`,
    `动作：index ${idx || '?'} · ${name}`,
  ];
  if (priority !== '') lines.push(`priority：${priority}`);
  if (cmdIndex !== '') lines.push(`子指令：第 ${Number(cmdIndex) + 1} 条`);
  if (condition) lines.push(`触发条件：${condition}`);
  if (commands) lines.push(`指令串：${commands}`);
  lines.push(`耗时：${tlAxesFmtSec(end - start)}`);
  if (retries > 0) lines.push(`重试：${retries} 次`);
  if (endEv && endEv.result) {
    const rcn = { ok: '成功', retry: '重试后成功', failed: '失败' }[String(endEv.result)] || '';
    if (rcn) lines.push(`结果：${rcn}`);
  }
  const flags = [];
  if (retries > 0) flags.push('retry');
  return tlAxesSeg(start, end, labelSegs, tlAxesTip(labelSegs.join(' · '), lines), flags, '', '');
}

/* ---------------- 增益轴「效果自身命中 tick」（v0.15 / Q57） ---------------- */

/** 每个增益段最多挂多少条效果命中 tick（超出截断，flag=fxCapped） */
const TL_AXIS_FX_MAX_HITMARKS = 300;
/** 近似去重：periodic 且 i 相同、首 tick 偏移相差 ≤ 该帧数 → 视为同一实体的不同来源观测 */
const TL_AXIS_FX_NEAR_DUP_FRAMES = 8;
/** tooltip 最多逐条列出的效果命中行数（其余折叠成一行「…另有 K 次」） */
const TL_AXIS_FX_TIP_MAX_LINES = 24;
/**
 * 准周期判定（v0.22 / W4）：相邻 tick 差与「中位步长」的允许偏差
 * = max(该帧数, 中位步长×TL_AXIS_FX_QUASI_STEP_RATIO)。爱可菲/杜林这类真实间隔 58.5 帧的
 * 序列被观测成 58/59 交替，声明周期 i 取整成 59，固定 ±2 帧能覆盖；长周期（146/204/309…）
 * 的 ±1~4 帧抖动用 5% 比例覆盖，避免把“几乎规则”的序列误判成多模式。
 */
const TL_AXIS_FX_QUASI_STEP_JITTER = 2;
const TL_AXIS_FX_QUASI_STEP_RATIO = 0.05;
/** 准周期判定：至少该比例的相邻差落在上述容差内（80% 容忍个别离群差，如 Baizhu 末尾 146→152） */
const TL_AXIS_FX_QUASI_MIN_RATIO = 0.8;
/** 单周期多段命中判定：观测 tick 全部落在 声明周期×该系数 以内（如旅行者冰 E：i=176、t=[187,200]） */
const TL_AXIS_FX_MULTI_HIT_CYCLE_RATIO = 1.25;

/* ---------------- v0.36 / 问题7：露米（Linnea 召唤物）真实命中 → 增益轴露米形态段 ----------------
 * 露米命中由 timeline_core.js 规则引擎按“世界级事件”发出：`HitLaunch`/`Hit` 带 source:'linnea-lumi'、
 * 不带 actionId。它们不属于角色动作本体，而是属于命中时生效的露米形态状态
 * （linnea-super-power / linnea-standard-power）。这里只消费真实 `Hit` 事件（不同时取 HitLaunch，避免双计），
 * 按事件流次序（StatusAdd 之后、段关闭事件之前）归属到对应形态段，再复用 Q57 的橙色「效果命中」通道
 * （seg.hitmarks + fxhit flag + tooltip 行）。TL_FXHITS 静态表仍只服务其它效果自身命中，两者互不改写；
 * 没有这些状态键/没有露米事件时零副作用。 */
const TL_AXIS_LUMI_SOURCE = 'linnea-lumi';
/** 露米形态状态键（只有这两个状态承载露米命中；recast 等其它 linnea-* 状态不挂）。 */
const TL_AXIS_LUMI_POWER_KEYS = ['linnea-super-power', 'linnea-standard-power'];
/** 露米 ability（timeline_core.js TL_LINNEA.abilities）→ 允许归属的形态状态键。
 *  Pound-Pound 两击在 super / standard 两种形态都会出现，按命中时刻所在段归属（两种状态互斥）。 */
const TL_AXIS_LUMI_ABILITY_KEYS = {
  'Lumi Pound-Pound Pummeler 1': ['linnea-super-power', 'linnea-standard-power'],
  'Lumi Pound-Pound Pummeler 2': ['linnea-super-power', 'linnea-standard-power'],
  'Lumi Million Ton Crush': ['linnea-standard-power'],
  'Lumi Heavy Overdrive Hammer': ['linnea-super-power'],
};
function tlAxesLumiKeyAllows(key, ability) {
  const allow = TL_AXIS_LUMI_ABILITY_KEYS[String(ability || '')];
  if (allow) return allow.includes(key);
  // 未来新增的露米 ability（尚未进表）：仍归到命中时生效的两种形态之一，不静默丢失。
  return TL_AXIS_LUMI_POWER_KEYS.includes(key);
}

/**
 * 防御式读取 TL_FXHITS（契约 §1 / v0.15 / Q57）。
 * fixture / 旧数据 / 数据文件还没加载（TDZ）时返回 null → 增益轴行为与旧版完全一致。
 */
function tlAxesFxTable() {
  try {
    if (typeof TL_FXHITS === 'undefined') return null;
    const table = TL_FXHITS;
    if (!table || typeof table !== 'object' || Array.isArray(table)) return null;
    return table;
  } catch (err) {
    return null;
  }
}

/** 条目归一成 {m,r,t,i,a,n,g,h}（t 升序、去掉非法值）；结构不合法返回 null
 *  v0.25：r='action_start' 可带 n（连段号，仅 a='attack' 有意义；0=不区分）与 h（hold 档偏移数组，h[0]=t）；
 *         r='trigger_hit' 带 g（触发族：on_normal_attack / on_aim / on_charge / on_skill / on_burst / on_hit / on_plunge）。 */
function tlAxesFxNormEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cleanTicks = (arr) => (Array.isArray(arr)
    ? arr.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b)
    : []);
  const t = cleanTicks(raw.t);
  if (!t.length) return null;
  const i = Number(raw.i);
  const r = String(raw.r || '');
  const a = String(raw.a || '');
  const nRaw = Number(raw.n);
  const n = (r === 'action_start' && a === 'attack' && Number.isFinite(nRaw) && nRaw >= 0) ? Math.floor(nRaw) : 0;
  let h = null;
  if (r === 'action_start' && Array.isArray(raw.h)) {
    const arr = raw.h.map((x) => cleanTicks(x)).filter((x) => x.length);
    if (arr.length) h = arr;
  }
  return {
    m: String(raw.m || ''),
    r,
    t,
    i: Number.isFinite(i) && i > 0 ? i : null,
    a,
    n,
    g: String(raw.g || ''),
    h,
  };
}

/** 条目在给定 hold 档（ActionStart.holdTier：0=tap / 1=hold=1 / 2=hold=2）下的 tick 偏移；无 h 时回退 t */
function tlAxesFxEntryTicks(ent, holdTier) {
  if (!ent) return [];
  if (!Array.isArray(ent.h) || !ent.h.length) return ent.t;
  const k = Math.max(0, Math.min(ent.h.length - 1, Number(holdTier) | 0));
  const arr = ent.h[k];
  return Array.isArray(arr) && arr.length ? arr : ent.t;
}

/** v0.25：trigger_hit 的触发族匹配（g × 触发动作族；a 只用于文档/查询，不参与匹配——on_plunge 覆盖低/高下落） */
function tlAxesFxTriggerMatches(g, action, hit) {
  const act = String((hit && hit.action) || '');
  const gs = String(g || '');
  if (gs === 'on_normal_attack') return act === 'attack';
  if (gs === 'on_aim') return act === 'aim';
  if (gs === 'on_charge') return act === 'charge';
  if (gs === 'on_skill') return act === 'skill';
  if (gs === 'on_burst') return act === 'burst';
  if (gs === 'on_hit') return !!act;
  if (gs === 'on_plunge') return act === 'low_plunge' || act === 'high_plunge';
  return false;   // on_reaction 等未落地触发族不匹配
}

/**
 * 同一状态键的条目合并（契约 §6.1 / Q57）：
 *   1) 完全相同的 profile（m/r/t/i/a 全等）只保留一条；
 *   2) m='periodic' 且 i 相同、首 tick 偏移相差 ≤8 帧 → “同一实体的不同来源观测”，
 *      只保留覆盖跨度最大（last−first；平局取 tick 更多）的一条；
 *   3) 其余条目（如芙宁娜 3 个沙龙成员、枫原万叶 2 种 DoT）全部叠加。
 * @returns {{entries:Array, dropped:number, raw:number}} dropped = 被丢弃的条目数（诊断用）
 */
function tlAxesFxEntriesOf(list) {
  const res = { entries: [], dropped: 0, raw: Array.isArray(list) ? list.length : 0 };
  if (!Array.isArray(list)) return res;
  const seen = new Set();
  for (const raw of list) {
    const ent = tlAxesFxNormEntry(raw);
    if (!ent) continue;
    const sig = JSON.stringify([ent.m, ent.r, ent.t, ent.i, ent.a, ent.n, ent.g, ent.h]);
    if (seen.has(sig)) { res.dropped++; continue; }
    seen.add(sig);
    if (ent.m === 'periodic' && ent.i) {
      let merged = false;
      for (let k = 0; k < res.entries.length; k++) {
        const prev = res.entries[k];
        if (prev.m !== 'periodic' || prev.i !== ent.i) continue;
        if (Math.abs(prev.t[0] - ent.t[0]) > TL_AXIS_FX_NEAR_DUP_FRAMES) continue;
        const covPrev = prev.t[prev.t.length - 1] - prev.t[0];
        const covEnt = ent.t[ent.t.length - 1] - ent.t[0];
        // 覆盖更长者胜；平局取 tick 更多者
        if (covEnt > covPrev || (covEnt === covPrev && ent.t.length > prev.t.length)) res.entries[k] = ent;
        res.dropped++;
        merged = true;
        break;
      }
      if (merged) continue;
    }
    res.entries.push(ent);
  }
  return res;
}

/**
 * 一个条目的帧偏移集合（相对参考系的 tick 偏移；只在 periodic + i>0 时做周期扩展）：
 *   - single / on_trigger → 只按观测值，不扩展；
 *   - t.length===1 → 从该 tick 按 i 向后扩展；
 *   - 相邻差全部 === i（严格周期）→ 从最后一个 tick 继续按 i 扩展（既有行为）；
 *   - 准周期（≥80% 的相邻差落在中位步长 ±max(2, 5%) 内，例如真实 58.5 帧被观测成 58/59 交替、
 *     i 取整成 59）→ 观测值全保留 + **按观测到的平均步长**从最后一个 tick 续推；这里不能用声明的 i，
 *     否则每轮偏 0.5 帧，多个观测 tick 各自续推的等差序列会错开 1 帧互相叠加（旧版就在这里炸出 1 帧密集点）；
 *   - 单周期内多段命中（t 只覆盖一个周期、跨度 ≈ 声明周期，且观测步长与 i 差得远，如旅行者冰 E
 *     source_audit：“每 176 帧 2 发、伤害在 +187/+200”）→ 每个观测 tick 按声明周期 i 重复（保留旧行为，
 *     这时 t 不是“主序列”，不能当准周期主序列续推）；
 *   - 其余真·不规则多模式序列（如 shenheburst 差 30/87/32/85…、kleeq 声明 i=12 但观测差 ~107）→
 *     **不扩展，只用观测 tick**（旧版 i>=6 分支对每个观测 tick 做等差扩展，必然错位叠加）。
 * 扩展是否越界用真实 tick 时刻判断（tick 时刻 = round(refMs + off×1000/60) < segEndMs）。
 * @param {object} ent 归一后的条目
 * @param {number} refMs 参考系时刻（status_start = 段起点；trigger_action_start = ActionStart 时刻）
 * @param {number} segEndMs 段结束时刻
 * @param {number[]} [tOverride] v0.25：按 hold 档覆盖观测 tick（action_start + h；缺省用 ent.t）
 * @returns {number[]} 帧偏移（未排序时由调用方统一过滤/排序；准周期续推可能带 0.5 帧小数）
 */
function tlAxesFxOffsets(ent, refMs, segEndMs, tOverride) {
  const t = (Array.isArray(tOverride) && tOverride.length) ? tOverride : ent.t;
  if (ent.m !== 'periodic' || !ent.i) return t;      // single / on_trigger：只按观测值，不扩展
  const i = ent.i;
  const within = (off) => Math.round(refMs + off * 1000 / 60) < segEndMs;
  const expand = (fromOff, step, acc) => {
    let off = fromOff;
    let guard = 0;
    while (guard++ < 100000 && within(off)) { acc.push(off); off += step; }
    return acc;
  };
  if (t.length === 1) return expand(t[0], i, []);
  const diffs = [];
  for (let k = 1; k < t.length; k++) diffs.push(t[k] - t[k - 1]);
  if (diffs.every((d) => d === i)) {
    // 严格周期：观测值 + 从末 tick 按 i 续推（契约 §6.1 既有行为，保持不变）
    return expand(t[t.length - 1] + i, i, t.slice());
  }
  // 观测到的「主步长」：相邻差中位数；只把落在容差内的差平均进去（个别离群差不污染步长）
  const sorted = diffs.slice().sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const jitter = Math.max(TL_AXIS_FX_QUASI_STEP_JITTER, median * TL_AXIS_FX_QUASI_STEP_RATIO);
  const steady = diffs.filter((d) => Math.abs(d - median) <= jitter);
  if (median > 0 && steady.length >= Math.ceil(diffs.length * TL_AXIS_FX_QUASI_MIN_RATIO)) {
    const step = Math.round((steady.reduce((a, b) => a + b, 0) / steady.length) * 100) / 100;
    const stepOk = step > 0;
    const nearDeclared = Math.abs(step - i) <= jitter;
    // 单周期多段命中：观测 tick 都在一个（或 1.25 个）声明周期内 → 每 tick 按 i 重复（旧行为）
    if (stepOk && !nearDeclared && t[t.length - 1] <= i * TL_AXIS_FX_MULTI_HIT_CYCLE_RATIO) {
      const acc = [];
      for (const b of t) expand(b, i, acc);
      return acc;
    }
    // 准周期主序列：只有一个观测间隔时要求它与声明周期接近，避免把“一个周期内的两段命中”当周期续推
    if (stepOk && (diffs.length >= 2 || nearDeclared)) {
      return expand(t[t.length - 1] + step, step, t.slice());
    }
  }
  return t;   // 真·不规则多模式：只用观测 tick，不做逐 tick 等差扩展
}

/**
 * v0.15 / Q57：把效果自身命中 tick 挂到增益轴段（契约 §6.1）。
 * - status_start：参考系 = 段起点；trigger_action_start：参考系 = 段内该角色触发动作族（entry.a）的每个 ActionStart；
 * - v0.25 / §6：action_start：参考系 = 该角色动作族（entry.a）的每个 ActionStart（普攻按 n 匹配连段号；
 *   技能按 ActionStart.holdTier 选 h 档）；trigger_hit：触发 = 段生效期间该角色每个动作的首个非落空 Hit
 *   （Hit→ActionStart join 出动作族，按 g 匹配），tick = 触发命中时刻 + t（只按观测偏移，不做周期扩展）；
 * - 同状态键多个条目合并后按 (tMs, frame) 去重升序，最多 300 条（超出截断并标 fxCapped）；
 * - 写 seg.hitmarks（projectile:false, ability:''）+ flag fxhit，tooltip 追加摘要/逐条时间（最多 24 行，其余折叠一行）；
 * - 不输出英文 ability / status key。
 * @returns {number} 挂上的 hitmark 条数（0 = 该段不挂）
 */
function tlAxesAttachFxHitmarks(seg, res, startMs, endMs, charStarts, charHits) {
  if (!seg || !res || !Array.isArray(res.entries) || !res.entries.length) return 0;
  const raw = [];
  const push = (refMs, off) => {
    const tMs = Math.round(refMs + off * 1000 / 60);
    if (!(tMs >= startMs && tMs < endMs)) return;      // 只保留段内 [startMs, endMs)
    raw.push({ tMs, frame: tlAxesFrameOf(tMs) });
  };
  for (const ent of res.entries) {
    if (ent.r === 'status_start') {
      for (const off of tlAxesFxOffsets(ent, startMs, endMs)) push(startMs, off);
    } else if (ent.r === 'trigger_action_start') {
      // 同一段可能有多次触发动作（例如夜兰 Q 期间多次普攻）：每次 ActionStart 都要加
      const starts = (charStarts && ent.a) ? (charStarts.get(ent.a) || []) : [];
      for (const st of starts) {
        const aMs = st.tMs;
        if (!(aMs >= startMs && aMs < endMs)) continue;
        for (const off of tlAxesFxOffsets(ent, aMs, endMs)) push(aMs, off);
      }
    } else if (ent.r === 'action_start') {
      // v0.25 / §6：动作起点参考系；普攻按连段号 n 匹配（0=不区分），技能长按按 holdTier 选 h 档
      const starts = (charStarts && ent.a) ? (charStarts.get(ent.a) || []) : [];
      for (const st of starts) {
        if (ent.a === 'attack' && ent.n && (st.ni | 0) !== (ent.n | 0)) continue;
        const tUse = tlAxesFxEntryTicks(ent, st.holdTier);
        for (const off of tlAxesFxOffsets(ent, st.tMs, endMs, tUse)) push(st.tMs, off);
      }
    } else if (ent.r === 'trigger_hit') {
      // v0.25 / §6：触发命中参考系；触发命中必须落在状态段生效期间，tick 再按 [startMs, endMs) 裁切
      const hits = Array.isArray(charHits) ? charHits : [];
      for (const h of hits) {
        if (!(h.tMs >= startMs && h.tMs < endMs)) continue;
        if (!tlAxesFxTriggerMatches(ent.g, ent.a, h)) continue;
        for (const off of ent.t) push(h.tMs, off);
      }
    }
  }
  if (!raw.length) return 0;
  return tlAxesCommitFxHits(seg, raw);
}

/**
 * v0.15 / Q57 + v0.36 / 问题7：把已算好的原始 tick（{tMs, frame}）写入增益段的「效果命中」通道。
 * - 与 seg.hitmarks 里已有的 tick 合并（TL_FXHITS 静态 tick 与露米真实 Hit 两路不会互相覆盖/重复计数）；
 * - 按 (tMs, frame) 去重升序，最多 300 条（超出截断并标 fxCapped）；
 * - 写 seg.hitmarks（projectile:false, ability:''）+ flag fxhit，tooltip 追加摘要/逐条时间（最多 24 行，其余折叠一行）；
 * - 同一段再次提交（例如两路都命中同一状态段）时先撤掉上次生成的「效果命中」块，再按合并后的总数重写。
 * @returns {number} 本次提交后该段的 hitmark 总数（0 = 该段不挂）
 */
function tlAxesCommitFxHits(seg, raw) {
  const prev = (Array.isArray(seg.hitmarks) ? seg.hitmarks : [])
    .filter((h) => h && Number.isFinite(Number(h.tMs)) && Number.isFinite(Number(h.frame)))
    .map((h) => ({ tMs: Number(h.tMs), frame: Number(h.frame) }));
  const all = prev.concat(Array.isArray(raw) ? raw : []);
  if (!all.length) return 0;
  all.sort((a, b) => a.tMs - b.tMs || a.frame - b.frame);
  // 按 (tMs, frame) 去重（契约 §6.1：同一帧只算一条；UI 同帧也只画一根线）
  const uniq = [];
  for (const hm of all) {
    const last = uniq[uniq.length - 1];
    if (last && last.tMs === hm.tMs && last.frame === hm.frame) continue;
    uniq.push(hm);
  }
  const capped = uniq.length > TL_AXIS_FX_MAX_HITMARKS;
  const kept = capped ? uniq.slice(0, TL_AXIS_FX_MAX_HITMARKS) : uniq;
  seg.hitmarks = kept.map((h) => ({ tMs: h.tMs, frame: h.frame, projectile: false, ability: '' }));
  tlAxesAddFlag(seg, 'fxhit');
  if (capped) tlAxesAddFlag(seg, 'fxCapped');
  if (!seg.tooltip || typeof seg.tooltip !== 'object') seg.tooltip = { title: (seg.labelSegs || []).join(' · '), lines: [] };
  if (!Array.isArray(seg.tooltip.lines)) seg.tooltip.lines = [];
  const lines = seg.tooltip.lines;
  // 重复提交：撤掉上一次生成的「效果命中」块（摘要 + 逐条时间 + 折叠行），再用合并后的总数重写。
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^效果命中：/.test(String(lines[i]))) continue;
    let j = i + 1;
    while (j < lines.length && (/^效果命中时间：/.test(String(lines[j])) || /^…另有 \d+ 次$/.test(String(lines[j])))) j++;
    lines.splice(i, j - i);
    break;
  }
  // N = 挂上的 hitmark 总数（与 seg.hitmarks.length / summary.effectHitCount 同口径）
  const total = kept.length;
  lines.push(`效果命中：${total} 次${capped ? '（数据过密，仅列出前 300 次）' : ''}`);
  for (let gi = 0; gi < kept.length; gi++) {
    if (gi >= TL_AXIS_FX_TIP_MAX_LINES) break;
    const h = kept[gi];
    lines.push(`效果命中时间：${tlAxesFmtSec(h.tMs)}（第 ${h.frame} 帧）`);
  }
  const rest = Math.max(0, kept.length - TL_AXIS_FX_TIP_MAX_LINES);
  if (rest > 0) lines.push(`…另有 ${rest} 次`);
  return total;
}

/**
 * v0.36 / 问题7：露米（Linnea 召唤物）真实命中 → 增益轴露米形态段的橙色「效果命中」。
 * hits 由 tlAxesBuffSegments 按事件序归属好（每个命中只属于一个段）；这里只做窗口防御 + 提交，
 * 沿用 Q57 的 seg.hitmarks / fxhit / fxCapped / tooltip 口径，不另起字段、不改 UI。
 * allowEnd：段由事件关闭（StatusRemove / 刷新）时，同帧且发生在关闭事件之前的命中归本段（事件序归属），
 * 允许 tMs === endMs；被 durationMs 截断 / 自然到期收尾的段仍是半开 [startMs, endMs)。
 * @returns {number} 挂上的 hitmark 条数
 */
function tlAxesAttachLumiHitmarks(seg, hits, startMs, endMs, allowEnd) {
  if (!seg || !Array.isArray(hits) || !hits.length) return 0;
  const raw = [];
  for (const h of hits) {
    if (!h) continue;
    const tMs = Math.round(Number(h.tMs));
    if (!Number.isFinite(tMs)) continue;
    const inWin = tMs >= startMs && (allowEnd === true ? tMs <= endMs : tMs < endMs);
    if (!inWin) continue;
    raw.push({ tMs, frame: tlAxesFrameOf(tMs) });
  }
  if (!raw.length) return 0;
  return tlAxesCommitFxHits(seg, raw);
}

/** 增益轴：StatusAdd / StatusRemove 按 (char, key) 配对（命名见 §5.6.2） */
function tlAxesBuffSegments(evs, opts, diagnostics) {
  let buffs = opts.buffs || {};
  // v0.39 / 爱可菲：即兴烹饪模式为 core 专用运行时状态（不改 data_timeline / TL_STATUSES）；
  // 效果轴只在此合并元数据用于 E 行命名/提示，不参与任何数值或增益判定。
  if (typeof TL_V039_ESCOFFIER !== 'undefined' && TL_V039_ESCOFFIER && TL_V039_ESCOFFIER.modeMeta) {
    buffs = Object.assign({}, buffs, { [TL_V039_ESCOFFIER.modeKey]: TL_V039_ESCOFFIER.modeMeta });
  }
  const charsData = opts.charsData || {};
  const nameOf = opts.nameOf;
  const open = new Map();  // `${char}\u0001${key}` -> [{start, ev, hidden}]
  const out = new Map();   // char -> Map(cat -> seg[])
  let ignoredIcd = 0;
  let ignoredOffAxis = 0;
  const addSeg = (ch, cat, seg) => {
    if (!ch) return;
    if (!out.has(ch)) out.set(ch, new Map());
    const m = out.get(ch);
    if (!m.has(cat)) m.set(cat, []);
    m.get(cat).push(seg);
  };
  const catOf = (e, meta) => tlAxesBuffCat(e, meta);
  const consOf = (typeof opts.consOf === 'function') ? opts.consOf : () => 0;

  // v0.15 / Q57：效果自身命中 tick（TL_FXHITS；fixture / 旧数据没有该全局时完全无副作用）
  const fxTable = tlAxesFxTable();
  const fxCache = new Map();      // status_key -> {entries, dropped, raw}（同一 key 可出多段，条目解析只做一次）
  const fxUsed = new Map();       // status_key -> {name, dropped, kept}（诊断只统计真正出过段的 key）
  const fxResolve = (key) => {
    if (fxCache.has(key)) return fxCache.get(key);
    const res = tlAxesFxEntriesOf(fxTable ? fxTable[key] : null);
    fxCache.set(key, res);
    return res;
  };
  // v0.25 / §6：动作起点索引（trigger_action_start / action_start 的参考系）+ Hit 索引（trigger_hit 的触发命中）
  const actionStartsByChar = new Map();   // char -> Map(action -> [{tMs, ni, holdTier}...])
  const actionStartById = new Map();      // actionId -> {char, action, ni, holdTier, tMs}
  const hitsByChar = new Map();           // char -> [{tMs, action, ni, holdTier}]（每动作首个非落空 Hit）
  if (fxTable) {
    for (const e of evs) {
      if (!e || e.type !== 'ActionStart') continue;
      const ch = tlAxesEvChar(e);
      if (!ch) continue;
      const a = String(e.action || '');
      const tMs = tlAxesEventTime(e);
      const ni = Number(e.normalIndex) | 0;
      const holdTier = Number(e.holdTier) | 0;
      if (!actionStartsByChar.has(ch)) actionStartsByChar.set(ch, new Map());
      const byAction = actionStartsByChar.get(ch);
      if (!byAction.has(a)) byAction.set(a, []);
      byAction.get(a).push({ tMs, ni, holdTier });
      const aid = Number(e.actionId);
      if (Number.isFinite(aid) && aid > 0 && !actionStartById.has(aid)) actionStartById.set(aid, { char: ch, action: a, ni, holdTier, tMs });
    }
    // trigger_hit 只在白名单确有该参考系条目时才建 Hit 索引（旧数据/无该参考系时零开销）
    const fxHasTriggerHit = Object.keys(fxTable).some((k) => (Array.isArray(fxTable[k]) ? fxTable[k] : []).some((x) => x && x.r === 'trigger_hit'));
    if (fxHasTriggerHit) {
      const hitSeen = new Set();   // actionId -> 已有首个非落空 Hit
      for (const e of evs) {
        if (!e || e.type !== 'Hit' || e.miss === true) continue;
        const aid = Number(e.actionId);
        if (!Number.isFinite(aid) || aid <= 0) continue;
        const st = actionStartById.get(aid);
        if (!st || hitSeen.has(aid)) continue;
        hitSeen.add(aid);
        if (!hitsByChar.has(st.char)) hitsByChar.set(st.char, []);
        hitsByChar.get(st.char).push({ tMs: tlAxesEventTime(e), action: st.action, ni: st.ni, holdTier: st.holdTier });
      }
    }
  }
  // v0.36 / 问题7：露米真实 Hit 索引（只取 Hit，不取 HitLaunch，避免同一击双计；按 evs 下标记录事件序）。
  const lumiHitsByChar = new Map();       // char -> [{idx, tMs, frame, ability}...]
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    if (!e || e.type !== 'Hit') continue;
    if (String(e.source || '') !== TL_AXIS_LUMI_SOURCE) continue;
    if (e.miss === true) continue;
    const ch = tlAxesEvChar(e);
    if (!ch) continue;
    const tMs = tlAxesEventTime(e);
    if (!lumiHitsByChar.has(ch)) lumiHitsByChar.set(ch, []);
    lumiHitsByChar.get(ch).push({ idx: i, tMs, frame: tlAxesFrameOf(tMs), ability: String(e.ability || '') });
  }
  const lumiSegRefs = [];                 // 露米形态段登记（归属延后到全部关闭 + D7 去重之后）

  /** 收一段（removeEv 为空表示按时长/刷新/截断收尾；closeIdx = 关闭事件在 evs 里的下标，evs.length = 自然收尾）；
   *  T18 刷新时旧段截到新 Add 时刻并写 tooltip 说明。v0.36：closeIdx 供露米真实命中按事件序归属（同帧边界）。 */
  const closeSeg = (st, endMs, removeEv, closedBy, closeIdx) => {
    const e = st.ev;
    const key = String(e.key || '');
    const meta = buffs[key] || {};
    const kind = String(e.kind || meta.kind || '');
    if (kind === 'icd') { ignoredIcd++; return; }
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    const infinite = !!e.infinite || (Number(e.durationFrames) === 0 && !!e.infinite);
    const clipped = !infinite && opts.durationMs > 0 && end > opts.durationMs;
    if (clipped) end = opts.durationMs;
    const cat = catOf(e, meta);
    // T15：C1–C6 只显示 ≤ 当前所选命座的 C 类别（被过滤的类别不在 rows 里出现，行也不出现）
    if (!tlAxesBuffCatAllowed(cat, consOf(tlAxesEvChar(e)))) return;
    const seg = tlAxesMakeBuffSeg(e, st.start, end, meta, cat, infinite, charsData, nameOf);
    if (clipped) tlAxesAddFlag(seg, 'truncated');
    if (removeEv && removeEv.reason) seg.tooltip.lines.push(`移除原因：${tlAxesBuffRemoveReason(removeEv.reason)}`);
    if (closedBy === 'refresh') {
    seg.tooltip.lines.push(`刷新：同名效果在 ${tlAxesFmtSec(end)} 被再次添加，旧段在此截断（刷新=替换/延长，不画重叠双段）`);
    }
    // v0.15 / Q57：按 seg._key 查 TL_FXHITS 挂「效果自身命中」tick（没有数据时什么都不做）
    if (fxTable) {
      const fxRes = fxResolve(key);
      const fxChar = tlAxesEvChar(e);
      const nFx = tlAxesAttachFxHitmarks(seg, fxRes, st.start, end, actionStartsByChar.get(fxChar) || null, hitsByChar.get(fxChar) || null);
      if (nFx > 0 && fxRes.dropped > 0 && !fxUsed.has(key)) {
        fxUsed.set(key, { name: String((meta && meta.n) || '持续效果'), dropped: fxRes.dropped, kept: fxRes.entries.length });
      }
    }
    // v0.36 / 问题7：登记露米形态段；真实 Hit 的归属在 D7 去重之后统一做（被去重丢掉的段不能吞命中）。
    if (TL_AXIS_LUMI_POWER_KEYS.includes(key)) {
      lumiSegRefs.push({
        seg, ch: tlAxesEvChar(e), key, start: st.start, end, clipped,
        addIdx: Number.isFinite(Number(st.addIdx)) ? Number(st.addIdx) : -1,
        closeIdx: (Number.isFinite(Number(closeIdx)) ? Number(closeIdx) : evs.length),
        closedByEvent: closedBy === 'refresh' || !!removeEv,
      });
    }
    seg._key = key;      // D7 兜底去重用（同一角色/同一 status_key/完全相同的起止只保留一条）
    addSeg(tlAxesEvChar(e), cat, seg);
  };
  /** 收尾一组打开中的登记：offAxis 段只配对、不出段（v0.13 / Q55 / R-B2） */
  const closeSlots = (list, endMs, removeEv, closedBy, closeIdx) => {
    while (list.length) {
      const st = list.pop();
      if (st.hidden) ignoredOffAxis++;
      else closeSeg(st, endMs, removeEv, closedBy, closeIdx);
    }
  };

  for (let ei = 0; ei < evs.length; ei++) {
    const e = evs[ei];
    const t = tlAxesEventTime(e);
    if (e.type === 'StatusAdd') {
      const ch = tlAxesEvChar(e);
      const key = String(e.key || '');
      const k = ch + '\u0001' + key;
      if (!open.has(k)) open.set(k, []);
      const list = open.get(k);
      // T18：同一 (char,key) 未关闭就再次 StatusAdd = 刷新（替换/延长）。旧段 end 截到新 Add 时刻再开新段，
      // 避免“同一面盾被画成两段重叠”。同一时刻的重复登记仍交给 D7 兜底去重（保持原行为）。
      if (list.length && t > list[list.length - 1].start) {
        closeSlots(list, t, null, 'refresh', ei);
      }
      // v0.13 / Q55：offAxis=1 的效果不画增益轴段，但仍参与 (char,key) 配对，
      // 避免其 StatusRemove 误收/孤立收掉普通段（状态施加本身由引擎照常完成）。
      list.push({ start: t, ev: e, hidden: e.offAxis === true, addIdx: ei });
    } else if (e.type === 'StatusRemove') {
      const k = tlAxesEvChar(e) + '\u0001' + String(e.key || '');
      const list = open.get(k);
      if (!list || !list.length) continue;
      const st = list.shift();
      if (!list.length) open.delete(k);
      if (st.hidden) ignoredOffAxis++;
      else closeSeg(st, t, e, undefined, ei);
    }
  }
  for (const list of open.values()) {
    for (const st of list) {
      if (st.hidden) { ignoredOffAxis++; continue; }
      const inf = !!st.ev.infinite;
      const end = inf ? opts.durationMs : st.start + tlAxesFramesToMs(st.ev.durationFrames);
      closeSeg(st, Math.max(end, st.start), null, undefined, evs.length);
    }
  }
  if (ignoredIcd) diagnostics.push({ level: 'info', text: `增益轴忽略了 ${ignoredIcd} 个 ICD 状态（ICD 不进增益轴）。` });
    if (ignoredOffAxis) diagnostics.push({ level: 'info', text: `增益轴隐藏了 ${ignoredOffAxis} 个次要效果（offAxis：引擎照常施加状态，轴不显示）。` });
  // v0.15 / Q57：近似去重诊断（只对真实数据里出过段的键；用去重后的条目数说明，提醒可能与实际叠加情况不同）
  for (const st of fxUsed.values()) {
    diagnostics.push({ level: 'info', text: `增益轴效果命中：《${st.name}》有 ${st.dropped} 个完全重复/近似重复条目，已按覆盖更长者合并（去重后 ${st.kept} 条；可能与实际叠加情况不同）。` });
  }
  // D7 / R-H11 兜底：同一角色、同一 status_key、完全相同的 startMs/endMs 只保留一条（数据构建期已去重，这里再兜底）
  let dupRemoved = 0;
  for (const [, m] of out) {
    const seen = new Set();
    for (const [cat, segs] of m) {
      const kept = [];
      for (const seg of segs) {
        const k = `${seg._key || ''}|${seg.startMs}|${seg.endMs}`;
        if (seen.has(k)) { dupRemoved++; continue; }
        seen.add(k);
        kept.push(seg);
      }
      m.set(cat, kept);
    }
  }
    if (dupRemoved) diagnostics.push({ level: 'info', text: `增益轴兜底去重：移除了 ${dupRemoved} 条完全重复的持续效果段（同角色/同状态/同起止）。` });
  // v0.36 / 问题7：露米真实命中 → 增益轴露米形态段（按事件序归属；每个命中只归一个段，绝不重复计数）。
  // 判定：事件下标落在 (段 StatusAdd, 段关闭事件) 内 → 同帧命中按事件流次序定归属（命中早于 StatusRemove/
  // 刷新事件 → 旧段；晚于新 StatusAdd → 新段）；ability ↔ 形态对应；被 durationMs 截断的段严格半开。
  if (lumiSegRefs.length && lumiHitsByChar.size) {
    const liveSegs = new Set();
    for (const [, m] of out) for (const [, segs] of m) for (const seg of segs) liveSegs.add(seg);
    const refsByChar = new Map();
    let lumiUnplaced = 0;
    for (const ref of lumiSegRefs) {
      if (!liveSegs.has(ref.seg)) continue;
      if (!refsByChar.has(ref.ch)) refsByChar.set(ref.ch, []);
      refsByChar.get(ref.ch).push(ref);
    }
    for (const [ch, hits] of lumiHitsByChar) {
      const refs = refsByChar.get(ch);
      if (!refs || !refs.length) continue;
      for (const h of hits) {
        let best = null;
        for (const ref of refs) {
          if (!(h.idx > ref.addIdx && h.idx < ref.closeIdx)) continue;
          if (!tlAxesLumiKeyAllows(ref.key, h.ability)) continue;
          if (h.tMs < ref.start) continue;
          if (ref.clipped) {
            if (!(h.tMs < ref.end)) continue;
          } else if (ref.closedByEvent) {
            if (h.tMs > ref.end) continue;
          } else if (!(h.tMs < ref.end)) continue;
          // 两形态理论上互斥（_linneaPowerOn 先清另一形态）；若畸形事件让两段都覆盖，归最近一次 StatusAdd 的段。
          if (!best || ref.addIdx > best.addIdx || (ref.addIdx === best.addIdx && ref.closeIdx < best.closeIdx)) best = ref;
        }
        if (!best) { lumiUnplaced++; continue; }   // 不在任何形态段内（如新 E 清形态后残留的第二击）：不误挂，计数透明
        if (!best.hits) best.hits = [];
        best.hits.push(h);
      }
    }
    for (const ref of lumiSegRefs) {
      if (!ref.hits || !ref.hits.length) continue;
      ref.hits.sort((a, b) => a.tMs - b.tMs || a.idx - b.idx);
      tlAxesAttachLumiHitmarks(ref.seg, ref.hits, ref.start, ref.end, ref.closedByEvent && !ref.clipped);
    }
    if (lumiUnplaced > 0) {
      diagnostics.push({ level: 'info', text: `露米命中：${lumiUnplaced} 次落在所有露米形态段之外（如新 E 起手清除形态后残留的第二击），只计入命中总数，不画到轴上（不误挂到动作段）。` });
    }
  }
  // 同一效果内：计算“同时存在段数”，写进第 4 段；tooltip 补齐段数
  // T19：只统计**同一效果**的实例（同一 status_key，或第 2 段效果名相同），不跨同类别不同效果。
  // 例：玛薇卡 Q 的「燔天之时」与「死生之炉」同时存在时各自 ×1，不能误判成 ×2。
  for (const [ch, m] of out) {
    for (const [cat, segs] of m) {
      tlAxesSortSegs(segs);
      const groups = new Map();   // 效果名（或 status_key 兜底）→ 该效果的段列表
      for (const seg of segs) {
        const name = String(seg.labelSegs[1] || '');
        const gid = (name && name !== '持续效果') ? name : ('#' + String(seg._key || ''));
        if (!groups.has(gid)) groups.set(gid, []);
        groups.get(gid).push(seg);
      }
      for (const list of groups.values()) {
        for (const seg of list) {
          let n = 0;
          for (const other of list) if (other.startMs <= seg.startMs && seg.startMs < other.endMs) n++;
          seg._count = n;
          const dur = seg.endMs - seg.startMs;
          seg.labelSegs = [cat, seg.labelSegs[1] || '持续效果', tlAxesFmtDur(dur), n > 1 ? `×${n}` : ''].filter(Boolean);
          seg.tooltip.lines.push(`同时存在：${n} 段`);
        }
      }
    }
  }
  // 内部字段不对外（禁止把英文 status_key 泄漏到段结构里）
  for (const [, m] of out) for (const [, segs] of m) for (const seg of segs) delete seg._key;
  return out;
}

/** 增益轴类别（历史设计文档 §5.6.1） */
function tlAxesBuffCat(e, meta) {
  const kind = String((e && e.kind) || meta.kind || '');
  if (kind === 'shield') return '护盾';
  if (kind === 'gadget') return '召唤物';
  if (kind === 'construct') return '岩造物';
  const cat = meta && meta.cat ? String(meta.cat) : '';
  if (TL_AXIS_BUFF_CATS.includes(cat)) return cat;
  const src = meta && meta.src ? String(meta.src) : '';
  if (src === 'attack') return 'A';
  if (src === 'skill') return 'E';
  if (src === 'burst') return 'Q';
  return '其他';
}
/** 增益移除原因中文 */
function tlAxesBuffRemoveReason(r) {
  const map = {
    expire: '时间到', expired: '时间到', refreshed: '被刷新', replaced: '被覆盖', consumed: '被消耗',
    death: '角色被击败', end: '模拟结束', other: '其他',
    // W2 状态源码规则钩子（引擎 StatusRemove.reason，见 timeline_core.js TL_STATUS_RULES）
    switch: '换人移除', recast: '重按刷新', resource: '资源耗尽',
    // v0.25 / 规格 §8：end_with_status 白名单按动作族移除（TL_STATUS_END_ACTION；如迪希雅 Q 中 jump 结束 dehya-burst）
    action: '动作触发移除',
    // v0.39 / 爱可菲：即兴模式专用移除（core 唯一结束入口 + S+31 低温冷藏被替换）
    'escoffier-recast': '重新释放E技能（结束旧模式）',
    'escoffier-impromptu': '被即兴烹饪模式替换',
  };
  return map[String(r)] || '变化';
}
/** 单个增益段（命名见历史设计文档 §5.6.2） */
function tlAxesMakeBuffSeg(e, start, end, meta, cat, infinite, charsData, nameOf) {
  const ch = tlAxesEvChar(e);
  const data = charsData[ch] || {};
  const tal = (data && data.tal) || {};
  let effectName = String((meta && meta.n) || '').trim();
  if (!effectName) {
    const src = meta && meta.src ? String(meta.src) : '';
    if (src === 'attack') effectName = tal.a || '';
    else if (src === 'skill') effectName = tal.e || '';
    else if (src === 'burst') effectName = tal.q || '';
    else if (src === 'passive') effectName = tal.t4 || tal.t5 || '';
  }
  if (!effectName) effectName = '持续效果';
  const noGain = !!(meta && meta.noGain);
  const untilRecast = !!(meta && meta.untilRecast);
  const kindBase = { status: '状态', shield: '护盾', gadget: '召唤物', construct: '岩造物', modifier: '增益' }[String((meta && meta.kind) || e.kind || '')] || '效果';
  const kindCn = noGain ? `${kindBase}（无战斗效果，非增益）` : kindBase;
  const sourceCn = TL_AXIS_SRC_CN[String((meta && meta.src) || '')] || '来源未知';
  const durText = infinite ? (untilRecast ? '不设上限（唯一结束：重新释放E；未重放时显示到模拟结束）' : '直到模拟结束') : tlAxesFmtDur(Math.max(0, end - start));
  const title = `${cat} · ${effectName}`;
  const lines = [
    `时间：${tlAxesFmtSec(start)} – ${tlAxesFmtSec(end)}`,
    `分类：${cat}`,
    `类型：${kindCn}`,
    `来源：${sourceCn}`,
    `角色：${nameOf(ch) || ch || '（未知角色）'}`,
    `持续：${durText}`,
  ];
  if (noGain) lines.push('说明：无任何战斗效果；仅作长按E≥31帧误触发的提醒，不计为增益');
  const flags = [];
  if (cat === '护盾' || String((meta && meta.kind) || e.kind || '') === 'shield') flags.push('shield');
  if (infinite) flags.push('infinite');
  if (noGain) flags.push('nogain');
  return tlAxesSeg(start, end, [cat, effectName, infinite ? (untilRecast ? '直到重放E' : '直到结束') : tlAxesFmtDur(Math.max(0, end - start)), ''], tlAxesTip(title, lines), flags, '', cat);
}

/**
 * Q59 / 契约 §4 #14：CD 段的多充能信息（“剩余充能”显示用）。
 * 引擎对多充能 E（数据 cd 第 4 元素 charges>1）的 CooldownStart 带 `chargesRemain/chargesMax`
 * （**施放后**剩余 / 上限；例如八重神子 3 充能连放三次 = 2/3、1/3、0/3）；单充能技能是 0/1。
 * 只有 `max > 1` 且 `remain` 是有效数字时才返回 {remain,max}；缺字段（旧引擎 / 旧数据）返回 null，
 * 调用方据此保持旧行为（不显示充能），避免回归。
 */
function tlAxesCdChargesOf(g) {
  const max = Number(g && g.chargesMax);
  const remain = Number(g && g.chargesRemain);
  if (!Number.isFinite(max) || max <= 1 || !Number.isFinite(remain)) return null;
  const m = Math.round(max);
  return { remain: Math.max(0, Math.min(m, Math.round(remain))), max: m };
}

/** CD 轴：CooldownStart 画到“开始 + frames”；同一施放的多个 cooldown 条目合并成一段（T11，命名见 §5.6.3） */
function tlAxesCdSegments(evs, opts) {
  const out = new Map(); // char -> Map(skill -> seg[])
  const add = (ch, skill, seg) => {
    if (!ch) return;
    if (!out.has(ch)) out.set(ch, new Map());
    const m = out.get(ch);
    if (!m.has(skill)) m.set(skill, []);
    m.get(skill).push(seg);
  };
  // T11：引擎对同一施放的多段 CD 会发多条 CooldownStart（同 t 附近、frames 不同），
  // 而可用时刻 = max(t+frames)。同一角色同一技能在 ≤100ms 内的事件合并为一段，end 取最长那一段，
  // 第 3 段显示“N 段 CD”；Q59：多充能 E 的 CooldownStart 还带 chargesRemain/chargesMax，
  // 合并时取该组**最后一条**事件的充能值（缺失/非数字时忽略 → 旧行为不变）。
  const TL_CD_MERGE_MS = 100;
  const groups = [];   // {char, label, skill, special, startMs, endMs, frames:number[], chargesRemain?, chargesMax?}
  // Q59：只覆盖“有效数字”的充能字段；缺失/非数字时保留组里已有值（同一施放的多条 CD 条目充能值一致）
  const readCharges = (e, g) => {
    const remain = Number(e && e.chargesRemain);
    const max = Number(e && e.chargesMax);
    if (Number.isFinite(remain)) g.chargesRemain = remain;
    if (Number.isFinite(max)) g.chargesMax = max;
  };
  for (const e of evs) {
    if (e.type !== 'CooldownStart') continue;
    const t = tlAxesEventTime(e);
    const frames = Number(e.frames) || Number(e.durationFrames) || 0;
    const skill = String(e.skill || 'E');
    const special = !!e.special;
    const label = (special ? '特殊' : '') + skill;
    const ch = tlAxesEvChar(e);
    const end = t + tlAxesFramesToMs(frames);
    let g = null;
    for (let i = groups.length - 1; i >= 0; i--) {
      const cand = groups[i];
      if (t - cand.startMs > TL_CD_MERGE_MS) break;   // 事件按时间升序：更早的组不可能再合并
      if (cand.char === ch && cand.label === label) { g = cand; break; }
    }
    if (!g) {
      g = { char: ch, label, skill, special, startMs: t, endMs: end, frames: [] };
      groups.push(g);
    } else if (end > g.endMs) {
      g.endMs = end;
    }
    g.frames.push(frames);
    readCharges(e, g);   // 组内最后一条事件覆盖（事件按时间升序遍历，组也是按时间追加）
  }
  for (const g of groups) {
    const clipped = opts.durationMs > 0 && g.endMs > opts.durationMs;
    const end = clipped ? opts.durationMs : Math.max(g.endMs, g.startMs);
    const multi = g.frames.length;
    const charges = tlAxesCdChargesOf(g);   // Q59：多充能 E 才有；单充能 / 旧数据为 null（不显示充能）
    const durText = tlAxesFmtDur(Math.max(0, end - g.startMs));
    const lines = [
      `时间：${tlAxesFmtSec(g.startMs)} – ${tlAxesFmtSec(end)}`,
      `技能：${tlAxesActionSkillCn(g.skill)}${g.special ? '（特殊）' : ''}`,
      multi > 1
        ? `冷却：共 ${multi} 段（${g.frames.join(' / ')} 帧），按最长一段显示 ${durText}`
        : `冷却：${g.frames[0] || 0} 帧 / ${durText}`,
    ];
    if (charges) {
      // Q59 / 契约 §4 #14 / 历史设计文档 §5.6.3：多充能 E 显示“施放后剩余充能”（替代旧“暂未显示”口径）；
      // 数据侧总充能次数 = characters.json 的 charges_remain + 1。
    lines.push(`充能：施放后剩余 ${charges.remain}/${charges.max}（多充能；总充能次数来自数据 charges_remain+1）`);
    }
    if (multi > 1) {
      // T11：多段 CD 仍按最长一段合并显示（该技能要等最长一段结束才就绪）；不再写“暂未显示剩余充能”口径。
      lines.push('数据说明：多段 CD 按最长一段合并显示（该技能要等最长一段结束才就绪）。');
    }
    const seg = tlAxesSeg(g.startMs, end, [g.label, durText, multi > 1 ? `${multi} 段 CD` : ''], tlAxesTip(`${g.label} 冷却`, lines), clipped ? ['truncated'] : [], '', g.label);
    seg._cdMulti = multi;
    seg._cdCharges = charges;   // 第 3 段在合并 / CooldownReset 修剪后统一重算 labelSegs 时使用
    add(g.char, g.label, seg);
  }
  // D8 / R-H4：CooldownReset（受击发生在首个 hitmark/效果前 → CD 与资源被撤销）
  // 把该角色该技能在重置时刻之前刚开的 CD 段修剪到重置时刻，并标 reset + tooltip 说明；事件缺失时无影响。
  for (const e of evs) {
    if (e.type !== 'CooldownReset') continue;
    const ch = tlAxesEvChar(e);
    const skill = String(e.skill || 'E');
    const t = tlAxesEventTime(e);
    const m = out.get(ch);
    if (!m) continue;
    let target = null;
    for (const label of [skill, '特殊' + skill]) {
      for (const seg of (m.get(label) || [])) {
        if (seg.startMs > t || seg.endMs <= t) continue;
        if (!target || seg.startMs > target.startMs) target = seg;
      }
    }
    if (!target) continue;
    target.endMs = Math.max(target.startMs, Math.round(t));
    tlAxesAddFlag(target, 'reset');
    const ti = target.tooltip.lines.findIndex((l) => String(l).startsWith('时间：'));
    if (ti >= 0) target.tooltip.lines[ti] = `时间：${tlAxesFmtSec(target.startMs)} – ${tlAxesFmtSec(target.endMs)}`;
    target.tooltip.lines.push('受击打断：该技能首个 hitmark/效果前被受击，CD 已重置');
  }
  for (const m of out.values()) {
    for (const [label, segs] of m) {
      tlAxesSortSegs(segs);
      for (const seg of segs) {
        let n = 0;
        for (const other of segs) if (other.startMs <= seg.startMs && seg.startMs < other.endMs) n++;
        const multi = Number(seg._cdMulti) || 1;   // T11：同一次施放合并进来的 CD 条目数
        const charges = seg._cdCharges || null;    // Q59：多充能 E 的 {remain,max}（单充能 / 旧数据为 null）
        // Q59 / 历史设计文档 §5.6.3：多充能段第 3 段显示“充能 剩余/上限”，替代“N 段 CD”/“n 段”；
        // 单充能段完全保持旧显示（不出现“充能 0/1”，避免噪声）。
        const third = charges
          ? `充能 ${charges.remain}/${charges.max}`
          : (multi > 1 ? `${multi} 段 CD` : (n > 1 ? `${n} 段` : ''));
        seg.labelSegs = [label, tlAxesFmtDur(seg.endMs - seg.startMs), third].filter(Boolean);
        seg.tooltip.lines.push(`同时存在：${n} 段`);
        delete seg._cdMulti;
        delete seg._cdCharges;
      }
    }
  }
  return out;
}
/** E / Q 中文名（tooltip 用） */
function tlAxesActionSkillCn(skill) {
  const s = String(skill || '').toUpperCase();
  if (s === 'E') return '元素战技';
  if (s === 'Q') return '元素爆发';
  return '技能';
}

/** 统一段结构 */
function tlAxesSeg(startMs, endMs, labelSegs, tooltip, flags, color, cat) {
  return {
    startMs: Math.max(0, Math.round(Number(startMs) || 0)),
    endMs: Math.max(0, Math.round(Number(endMs) || 0)),
    labelSegs: (labelSegs || []).filter(x => x !== '' && x !== null && x !== undefined).map(String),
    tooltip: tooltip || { title: '', lines: [] },
    flags: (flags || []).slice(),
    color: color || '',
    cat: cat || '',
  };
}

/* ---------------- 摘要 / 诊断 ---------------- */

/**
 * v0.15 / Q57：增益轴效果自身命中统计（契约 §6.1：summary.effectHitCount / effectHitSegmentCount）。
 * 没有 TL_FXHITS / 该状态键无数据时两者都为 0。
 * @param {Map} buffByChar tlAxesBuffSegments 的输出 char -> Map(cat -> seg[])
 */
function tlAxesFxStatsOf(buffByChar) {
  let effectHitCount = 0, effectHitSegmentCount = 0;
  for (const m of (buffByChar ? buffByChar.values() : [])) {
    for (const segs of m.values()) {
      for (const seg of segs) {
        const n = Array.isArray(seg && seg.hitmarks) ? seg.hitmarks.length : 0;
        if (n > 0) { effectHitSegmentCount++; effectHitCount += n; }
      }
    }
  }
  return { effectHitCount, effectHitSegmentCount };
}

/** 从事件流统计摘要（引擎也会给一份 summary，UI 合并时优先用引擎的；两边键名/口径一致，D3/D7） */
function tlAxesSummary(evs, axes, fxStats) {
  const count = (type, pred) => { let n = 0; for (const e of evs) if (e.type === type && (!pred || pred(e))) n++; return n; };
  const durationMs = axes ? Number(axes.durationMs) || 0 : 0;
  const fxs = (fxStats && typeof fxStats === 'object') ? fxStats : {};
  let idleMs = 0, retryCount = 0, eCount = 0, qCount = 0, interruptedCount = 0, death = null;
  let eCdResetCount = 0, qNotReadyCount = 0, lightHitCount = 0, heavyHitCount = 0;
  // 战斗结束检测 / 旋转寻敌 / 世界BOSS 伤害数字（§5.3；与引擎 summary 同口径，都从事件流统计）
  let fastCheckCount = 0, checkCostMs = 0, checkRotateCount = 0, checkSkipCount = 0, checkPaimonCount = 0;
  let worldBossApproachCount = 0, worldBossRotateCount = 0;
  // v0.23 / Q92–Q94：hitlag / 攻击落空 / 元素反应（与引擎 summary 同口径，都从事件流统计）
  let hitlagCount = 0, hitlagFrames = 0, missCount = 0, reactionCount = 0;
  // v0.24 / Q98：冻结 / 超载后移敌人攻击（与引擎 summary 同口径，都从 EnemyAttack / Reaction 事件流统计）
  let enemyAttackDelayCount = 0, enemyAttackFrozenFrames = 0, enemyAttackOverloadFrames = 0;
  let enemyFreezeCount = 0, enemyOverloadDelayCount = 0;
  // v0.27 / P3：治疗 / 扣血 / 生命之契（% 最大生命；与引擎 summary 同口径，都从事件流统计）
  let healCount = 0, healPct = 0, drainCount = 0, drainPct = 0;
  let bolGainCount = 0, bolGainPct = 0, bolConsumeCount = 0, bolConsumePct = 0;
  const reactionsByType = {};
  for (const e of evs) {
    if (e.type === 'Decision') {
      const a = Number(e.tStart), b = Number(e.tEnd);
      const dt = Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, b - a) : 0;
      if (String(e.reason || 'no-hit') === 'no-hit') idleMs += dt;
    } else if (e.type === 'CommandEnd') {
      retryCount += Number(e.retries) || 0;
    } else if (e.type === 'ActionStart') {
      if (e.action === 'skill') eCount++;
      else if (e.action === 'burst') qCount++;
    } else if (e.type === 'ActionEnd') {
      if (String(e.reason) === 'interrupt') interruptedCount++;
    } else if (e.type === 'EnemyAttack') {
      if ((Number(e.delayFrames) | 0) > 0) {
        enemyAttackDelayCount++;
        enemyAttackFrozenFrames += Math.max(0, Number(e.delayFrozenFrames) | 0);
        enemyAttackOverloadFrames += Math.max(0, Number(e.delayOverloadFrames) | 0);
      }
      if (e.result === 'hit') {
        const isHeavy = (typeof e.heavy === 'boolean') ? e.heavy : (Number(e.intervalMs) > 5000);
        if (isHeavy) heavyHitCount++; else lightHitCount++;
      }
    } else if (e.type === 'Death' && !death) {
      death = { char: String(e.char || ''), tMs: tlAxesEventTime(e) };
    } else if (e.type === 'CooldownReset') {
      eCdResetCount++;      // R-H4：受击在首个 hitmark/效果前，CD 被重置（D8）
    } else if (e.type === 'BattleEndCheck') {
      if (e.reason === 'fast') fastCheckCount++;
      checkCostMs += Number(e.costMs) || 0;
      if (e.rotate) checkRotateCount++;
      if (e.skipped) checkSkipCount++;
      if (e.paimon) checkPaimonCount++;
    } else if (e.type === 'WorldBossTarget') {
      if (String(e.kind) === 'approach') worldBossApproachCount++;
      else if (String(e.kind) === 'rotate') worldBossRotateCount++;
    } else if (e.type === 'Hit') {
      if (e.miss) missCount++;
    } else if (e.type === 'Hitlag') {
      hitlagCount++;
      hitlagFrames += Math.max(0, Math.round(Number(e.frames) || 0));
    } else if (e.type === 'Reaction') {
      reactionCount++;
      const rk = String(e.reactionType || e.key || e.reaction || '');
      if (rk) reactionsByType[rk] = (reactionsByType[rk] || 0) + 1;
      if (rk === 'freeze') enemyFreezeCount++;
      else if (rk === 'overload') enemyOverloadDelayCount++;
    } else if (e.type === 'HpChange') {
      // v0.27 / P3：amountPct 为「最大生命」比例；摘要里换算成百分点（与引擎 tlBuildSummary 同键同值）
      const pctPts = Math.max(0, Number(e.amountPct) || 0) * 100;
      if (String(e.kind) === 'drain') { drainCount++; drainPct += pctPts; }
      else { healCount++; healPct += pctPts; }
    } else if (e.type === 'BondOfLife') {
      const pts = Math.abs(Number(e.deltaPct) || 0) * 100;
      if (String(e.kind) === 'consume') { bolConsumeCount++; bolConsumePct += pts; }
      else { bolGainCount++; bolGainPct += pts; }
    } else if (e.type === 'WorldNote') {
      const text = String(e.text || '');
      if (text.includes('E') && text.includes('重置')) eCdResetCount++;
      if (text.includes('Q') && (text.includes('未就绪') || text.includes('未识别'))) qNotReadyCount++;
    }
  }
  // 护盾“时间覆盖率”：前台角色处于任意在队护盾保护下的毫秒数 / durationMs（D3 / §5.8.2）
  const chars = axes && Array.isArray(axes.chars) ? axes.chars : [];
  const cover = (typeof tlShieldCoverageFromEvents === 'function')
    ? tlShieldCoverageFromEvents(evs, { durationMs, chars })
    : { ms: 0, pct: durationMs > 0 ? 0 : null };
  const hs = (typeof tlHitstunStatsFromEvents === 'function')
    ? tlHitstunStatsFromEvents(evs, durationMs)
    : { count: count('HitstunStart'), ms: 0 };
  return {
    actionCount: count('ActionStart'),
    commandCount: count('CommandStart'),
    eCount,
    qCount,
    hitCount: count('Hit'),
    switchCount: count('SwitchEnd'),
    // v0.26 / Q105：换人窗口内原前台受击硬直 → 取消换人（不产生 SwitchEnd）
    switchCancelCount: count('SwitchCancel'),
    // v0.26 / Q106：BGI 第 10 次换人失败后的 PerformUnstuckAction 次数
    switchUnstuckCount: count('SwitchUnstuck'),
    checkCount: count('BattleEndCheck', (e) => e.reason !== 'domain'),
    retryCount,
    idleMs: Math.round(idleMs),
    enemyAttackCount: count('EnemyAttack'),
    enemyKillCount: count('EnemyKill'),
    interruptedCount,
    lightHitCount,
    heavyHitCount,
    hitstunCount: hs.count,
    hitstunMs: hs.ms,
    shieldCoverMs: cover.ms,
    shieldCoverPct: cover.pct,
    death,
    eCdResetCount,
    qNotReadyCount,
    // 战斗结束检测 / 旋转寻敌 / 世界BOSS 伤害数字（§5.3；与引擎 summary 同口径）
    fastCheckCount,
    checkCostMs: Math.round(checkCostMs),
    checkRotateCount,
    checkSkipCount,
    checkPaimonCount,
    worldBossApproachCount,
    worldBossRotateCount,
    // v0.15 / Q57：效果自身命中（增益轴 tick）计数；没有 TL_FXHITS / 该状态键无数据时为 0
    effectHitCount: Math.max(0, Math.round(Number(fxs.effectHitCount) || 0)),
    effectHitSegmentCount: Math.max(0, Math.round(Number(fxs.effectHitSegmentCount) || 0)),
    // v0.17 / P3 §3.1：特殊资源变化条数（ResourceChange 里 cause!=='r-h4' 的条数，与动作段 tooltip 行同口径；
    // 无资源角色 / 没有资源事件时为 0，UI 只在 >0 时显示）
    resourceChangeCount: count('ResourceChange', (e) => String((e && e.cause) || '') !== 'r-h4'),
    // v0.23 / Q92–Q94：hitlag / 落空 / 元素反应（无事件时为 0，UI 只在 >0 时显示）
    hitlagCount, hitlagFrames, missCount, reactionCount, reactionsByType,
    // v0.24 / Q98：冻结 / 超载对敌人攻击的后移（与引擎 summary 同键同值）
    enemyAttackDelayCount, enemyAttackFrozenFrames, enemyAttackOverloadFrames,
    enemyFreezeCount, enemyOverloadDelayCount,
    // v0.27 / P3：治疗 / 扣血 / 生命之契合计（% 最大生命，保留 2 位小数；无事件时为 0，UI 只在 >0 时显示）
    healCount, healPct: Math.round(healPct * 100) / 100,
    drainCount, drainPct: Math.round(drainPct * 100) / 100,
    bolGainCount, bolGainPct: Math.round(bolGainPct * 100) / 100,
    bolConsumeCount, bolConsumePct: Math.round(bolConsumePct * 100) / 100,
  };
}

/* ---------------- 主入口 ---------------- */

/**
 * v0.18 / 进展 §4.2 P5、契约 §9 #15：同一角色同一类别（char + cat）的多条增益段在**时间上重叠**时，
 * 用贪心区间着色把它们拆成多条子行（sub-lane），避免在同一行里叠画、只能靠 `×N` / tooltip 辨认。
 *
 * 规则：段按 startMs 升序，放进第一条“已结束（lastEnd <= startMs）”的子行；没有就新开一条
 *       （区间着色最优解 = 最大重叠层数，行数最少）。子行内段两两不重叠，因此行内绘制不会互相覆盖。
 * @param {Array} segs 同一 (char, cat) 的段（不修改输入数组）
 * @returns {Array<{index:number, segments:Array}>} index 从 0 起；段总数与输入一致（只分行，不增删/不改语义）
 *   不重叠时只有 1 条（index 0）→ 行数 / 字段与拆分前完全一致。
 */
function tlAxesBuffSubLanes(segs) {
  const sorted = tlAxesSortSegs((Array.isArray(segs) ? segs : []).slice());
  const lanes = [];   // [{ lastEnd:number, segments:[] }]
  for (const seg of sorted) {
    let lane = null;
    for (const ln of lanes) {
      if (ln.lastEnd <= seg.startMs) { lane = ln; break; }
    }
    if (!lane) { lane = { lastEnd: -Infinity, segments: [] }; lanes.push(lane); }
    lane.segments.push(seg);
    lane.lastEnd = Math.max(lane.lastEnd, seg.endMs);
  }
  return lanes.map((ln, i) => ({ index: i, segments: ln.segments }));
}

/**
 * 事件流 → 四类轴数据 + 摘要 + 诊断（纯逻辑，无 DOM）。
 * @param {Array} events 契约 §4 的事件流（可无序，内部按 t 稳定排序）
 * @param {object} opts { chars:[{key,name,el,slot,cons}], durationMs, buffs:TL_STATUSES, charsData:TL_CHARS }
 *   cons 为命座 0..6（T15：C1–C6 增益类别只显示 ≤ 当前命座；缺省按 0，兼容旧调用）
 * @returns {{durationMs,chars,rows,summary,diagnostics}}
 */
function tlBuildAxes(events, opts) {
  const o = opts || {};
  const durationMs = Math.max(0, Math.round(Number(o.durationMs) || 0));
  const buffs = o.buffs && typeof o.buffs === 'object' ? o.buffs : {};
  const charsData = o.charsData && typeof o.charsData === 'object' ? o.charsData : {};
  const diagnostics = [];

  // 稳定排序：只按 t，不改变同一时刻事件的原顺序
  let evs = (Array.isArray(events) ? events : [])
    .filter(e => e && typeof e === 'object')
    .map((e, i) => ({ e, t: tlAxesEventTime(e), i }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map(x => x.e);

  // 角色表：优先用引擎给的实际参战角色；没有就从事件里按出现顺序反推
  // T15：chars 映射保留 cons（0..6，缺省 0），供 C1–C6 增益类别按命座过滤（兼容没有 cons 的旧调用）
  let chars = (Array.isArray(o.chars) ? o.chars : []).filter(c => c && (c.key || c.name)).map(c => ({
    key: String(c.key !== undefined ? c.key : c.name),
    name: String(c.name !== undefined && c.name !== '' ? c.name : (c.key !== undefined ? c.key : '')),
    el: Number.isFinite(Number(c.el)) ? Number(c.el) : 0,
    slot: Number.isFinite(Number(c.slot)) ? Number(c.slot) : 0,
    cons: tlAxesConsLevel(c.cons),
  }));
  if (!chars.length) {
    const seen = new Set();
    for (const e of evs) {
      const ch = tlAxesEvChar(e);
      if (!ch || seen.has(ch)) continue;
      seen.add(ch);
      chars.push({ key: ch, name: ch, el: 0, slot: chars.length, cons: 0 });
    }
  } else if (chars.every(c => Number.isFinite(c.slot))) {
    chars = chars.slice().sort((a, b) => a.slot - b.slot);
  }
  const nameByKey = new Map();
  for (const c of chars) nameByKey.set(c.key, c.name || c.key);
  const nameOf = (k) => nameByKey.get(String(k || '')) || String(k || '');
  // 事件里出现的角色若不在 chars 里（例如引擎没给全），补一条，避免段丢失
  for (const e of evs) {
    const ch = tlAxesEvChar(e);
    if (!ch || nameByKey.has(ch)) continue;
    const c = { key: ch, name: ch, el: 0, slot: chars.length, cons: 0 };
    chars.push(c);
    nameByKey.set(ch, ch);
  }
  // 事件角色归一：旅行者等 display 名（如「旅行者」）→ 世界 key（如「旅行者（冰）」），避免指令/决策段挂错行
  const aliasToKey = new Map();
  for (const c of chars) if (c.name && c.name !== c.key) aliasToKey.set(c.name, c.key);
  if (aliasToKey.size) {
    evs = evs.map((e) => {
      const raw = String((e && (e.char || e.character)) || '');
      const k = aliasToKey.get(raw);
      return k ? Object.assign({}, e, { char: k }) : e;
    });
  }

  // T15：命座表（key → 0..6）。事件角色是引擎世界 key；缺省按 0，兼容旧调用
  const consByKey = new Map();
  for (const c of chars) consByKey.set(String(c.key || ''), tlAxesConsLevel(c.cons));
  const consOf = (k) => {
    const v = consByKey.get(String(k || ''));
    return v === undefined ? 0 : v;
  };

  const ctx = { durationMs, buffs, charsData, nameOf, consOf };
  const actionByChar = tlAxesActionSegments(evs, ctx, diagnostics);
  const commandByChar = tlAxesCommandSegments(evs, ctx, diagnostics);
  const buffByChar = tlAxesBuffSegments(evs, ctx, diagnostics);
  const cdByChar = tlAxesCdSegments(evs, ctx);

  // 固定顺序：每个角色 动作 → 指令 → 增益（按类别） → CD
  const rows = [];
  /**
   * P5 / 契约 §9 #15：同一 (char, cat) 的增益段在时间上重叠时拆成多条子行。
   * 第 1 条子行就是原来的行（字段与拆分前完全一致）；第 2 条起带稳定标记字段：
   *   - `catCont: true`   同一类别的堆叠续行（renderer 用它显示“↳ 增益·类别”且不给折叠按钮）
   *   - `catRow: N`       该类别里的第 N 条子行（1 起；第 1 条不带这两个字段）
   * 子行之间的 segments 互不重叠；行总数 = 该类别在时间上的最大重叠层数（不重叠时仍为 1）。
   * 折叠 / 摘要 / 效果命中统计都不依赖这两个字段（折叠按 lane+cat，统计在行组装前已算好）。
   */
  const pushBuffRows = (ch, charName, cat, segs) => {
    for (const lane of tlAxesBuffSubLanes(segs)) {
      const row = { lane: 'buff', char: ch, charName, cat, segments: lane.segments };
      if (lane.index > 0) { row.catCont = true; row.catRow = lane.index + 1; }
      rows.push(row);
    }
  };
  for (const c of chars) {
    const ch = c.key;
    const charName = c.name || ch;
    rows.push({ lane: 'action', char: ch, charName, cat: '', segments: tlAxesSortSegs((actionByChar.get(ch) || []).slice()) });
    rows.push({ lane: 'command', char: ch, charName, cat: '', segments: tlAxesSortSegs((commandByChar.get(ch) || []).slice()) });
    const cats = buffByChar.get(ch);
    if (cats && cats.size) {
      for (const cat of TL_AXIS_BUFF_CATS) {
        const segs = cats.get(cat);
        if (!segs || !segs.length) continue;
        pushBuffRows(ch, charName, cat, segs);
      }
      // 理论外类别（不在固定顺序里的）也要显示，归到“其他”之后
      for (const cat of cats.keys()) {
        if (TL_AXIS_BUFF_CATS.includes(cat)) continue;
        pushBuffRows(ch, charName, cat, cats.get(cat));
      }
    } else {
      rows.push({ lane: 'buff', char: ch, charName, cat: '', segments: [] });
    }
    const cdMap = cdByChar.get(ch);
    if (cdMap && cdMap.size) {
      for (const cat of TL_AXIS_CD_CATS) {
        if (!cdMap.has(cat)) continue;
        rows.push({ lane: 'cd', char: ch, charName, cat, segments: tlAxesSortSegs(cdMap.get(cat).slice()) });
      }
      for (const cat of cdMap.keys()) {
        if (TL_AXIS_CD_CATS.includes(cat)) continue;
        rows.push({ lane: 'cd', char: ch, charName, cat, segments: tlAxesSortSegs(cdMap.get(cat).slice()) });
      }
    } else {
      rows.push({ lane: 'cd', char: ch, charName, cat: '', segments: [] });
    }
  }

  // v0.12 / Q49：rows 组装完成后统一补 frames 与「起止帧」tooltip 行（含 CD reset / 截断后的最终 endMs）
  tlAxesApplySegFrames(rows);

  // WorldNote → 诊断（v0.27：带上事件时间 tMs/frame，供「提示与警告」显示时间轴秒/帧；
  // 开场说明 / 场景说明 / 数据说明 / 总结类 WorldNote 带 noTime=true，不显示时刻）
  for (const e of evs) {
    if (e.type !== 'WorldNote') continue;
    const text = String(e.text || '').trim();
    if (!text) continue;
    const d = { level: String(e.level || 'info'), text };
    diagnostics.push(e.noTime ? d : tlAxesDiagTime(d, tlAxesEventTime(e)));
  }
  if (!evs.length) {
    diagnostics.push({ level: 'warn', text: '模拟没有产生任何事件（可能未命中任何动作）。' });
  }
  const summary = tlAxesSummary(evs, { chars, durationMs }, tlAxesFxStatsOf(buffByChar));
  if (summary.actionCount === 0 && durationMs > 0) {
    diagnostics.push({ level: 'warn', text: '全程空转：整段模拟里没有任何动作被执行。' });
  }
  if (summary.death) {
    // v0.27：被击败时刻由诊断的 tMs/frame 显示（秒 + 帧），正文不再重复写秒数
    diagnostics.push(tlAxesDiagTime({
      level: 'warn',
      text: `${nameOf(summary.death.char) || summary.death.char || '角色'} 被击败，时间轴在该时刻截断。`,
    }, summary.death.tMs));
  }
  return {
    durationMs,
    chars: chars.map(c => ({ ...c })),
    rows,
    summary,
    diagnostics,
  };
}
