/* 动作轴预览：元素反应结算核心（Q92 / 简化 v1，R-RX1–R-RX9）——纯逻辑、无 DOM、无副作用
 *
 * 依据：历史设计文档 §5.11（R-RX1–R-RX9）；
 *      历史数据契约（数据 schema / 简化口径，由数据代理产出）。
 *
 * 职责边界（本模块只做 4 件事）：
 *   1) 敌人元素附着「存在性 + 到期」（多元素共存、4 档粗粒度 units、不做连续衰减）；
 *   2) 简化 ICD（按 (charKey, icdIdx) 序列 + reset 帧定时器）；
 *   3) 反应判定（按 TL_RX_CONST.order 找第一条已存在且未过期的其它元素附着，一次附着最多一条反应）；
 *   4) gcsim 反应事件名映射（16 种固定 key + 扩散/结晶按元素细分）。
 * 不做：反应伤害 / 抗性 / 防御、TL_RX_MECH 规则表效果（资源 / 粒子 / CD / 状态）、TL_ELEM_APP 效果附着、
 *      冻结结算时长、月/星反应、燃烧/绽放的持续 tick —— 这些由引擎层（timeline_core / timeline_sched）负责。
 *
 * 数据（防御式读取全局；缺失时用内置默认表，单测可用 tlRxSetData 注入 fixture）：
 *   TL_ICD = [{tag, group, reset, ele:[...], dmg:[...]}]；元素编号以 data_timeline.js 的
 *     TL_ELEMENTS 为准 = 0 物理 / 1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草；
 *     reset 为帧数（0 = 不重置；定时器锚定「该键本轮第一次命中帧 F」→ 在 F+reset-1 帧归零，与本文件 tlRxIcdAdvance 一致）。
 *   TL_RX_CONST = { order:{元素idx:[反应key...]}, reactions:{key:{kind:'amplify'|'transform'|'catalyze',
 *                  consume:[[攻击元素, 被消耗附着元素, 倍率], ...]|number|'all', gcd:number, events:[gcsim事件名]}},
 *                  elementNames }。
 *   16 种固定反应 key：overload / superconduct / freeze / shatter / electrocharged / swirl / crystallize /
 *     burning / bloom / burgeon / hyperbloom / quicken / aggravate / spread / melt / vaporize。
 *   **触发元素 → 被反应附着元素** 优先由 reactions[key].consume 的 [attack, aura, factor] 三元组推导
 *   （真实数据格式；如 melt=[[2,3,2],[3,2,0.5]] = 火打冰 / 冰打火）；consume 为空数组或数据缺失时，
 *   退回本文件内置的 TL_RX_AURA_BY_KEY（同一套编号）。
 *
 * ---- 未来「精确元素量」的唯一替换点（其余调用方 API 不变）----
 *   a) 附着量来源：tlRxUnitsOf(durability) —— 现返回 {units: 粗档 0.5/1/2/4, rawUnits: durability/25}；
 *      精确版在此改为返回连续元素量（并把粗档 units 只保留作展示/兼容），
 *   b) 消耗结算：tlRxConsume(state, aura, units) —— 现在做「粗档 units 扣减 + 移除」；
 *      精确版在此做元素量衰减/扣减（含元素量不足时的余量处理），入参/返回值不变。
 *   反应判定（tlRxDetect）与事件映射不依赖元素量精度，无需改动。
 *
 * ---- 状态结构（与任务 schema 的差异见文件末尾注释）----
 *   { auras: Array(8)  // 下标 = 元素编号 1..7（0 位保留 null），每项 null 或 {ele,expireFrame,units,rawUnits}
 *     icd: Map(`${charKey}|${icdIdx}` -> {pos, lastFrame, resetAt}),
 *     quickenUntil: 0, // 激化（原激化）状态结束帧；> frame 时雷→超激化、草→蔓激化
 *     gcd: {} }        // 反应 GCD：{反应key -> 结束帧}（任务 schema 未列，但 API 8 需要，见末尾注释）
 *
 * 近似口径（R-RX9）：
 *   - units 仅 4 档，不做连续衰减；同元素刷新取 expireFrame / units / rawUnits 更大者；
 *   - 剧变后攻击元素照常附着（简化，除非被反应元素就是它自己——同元素不判反应，故实际不会发生）；
 *   - 增幅（融化/蒸发）吃掉整个被反应附着、攻击元素不附着；
 *   - 激化不消耗附着；quicken 的「催化附着」用 tlRxDurationFrames(1) = 570 帧；
 *   - 燃烧/绽放/烈绽放/超绽放没有持续 tick / 草原核模型：只有被数据 order 收录时才会在「命中附着」这一次发事件；
 *   - 碎冰依赖冻结态（本简化模型不建 frozen），只有数据把 shatter 放进 order 才会触达（默认 order 里结晶优先）；
 *   - 扩散/结晶事件名按「被扩散 / 被结晶的附着元素（auraEle）」细分（如 OnSwirlPyro），见 tlRxReactionEventNames 注释。
 *   - v0.24 / Q98：reaction 额外记录 `auraUnitsBefore`（**反应前**被反应附着的粗档 units）与 `triggerUnits`
 *     （本次触发附着的粗档 units）。引擎据此按 gcsim 冻结附着衰减模型算冻结耐久
 *     `2×min(冰 units, 水 units)×25`；本模块自身不做冻结时长（只提供粗档 units，FreezeResist 固定 0）。
 *     新字段只增不改，旧调用方/测试按既有字段读取时行为不变。
 */

const TL_RX_ELE_COUNT = 7;      // 元素编号 1..7（0 = 物理/无）
const TL_RX_FPS = 60;

/** 编辑器元素编号 → gcsim 元素名（下标 = 元素编号；与 data_timeline.js 的 TL_ELEMENTS 完全一致） */
const TL_RX_ELE_NAME = ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro'];

/** 元素细分事件名后缀（gcsim OnSwirlPyro / OnCrystallizeCryo 等）；0/5/6/7 不参与细分 */
const TL_RX_ELE_SUFFIX = { 1: 'Hydro', 2: 'Pyro', 3: 'Cryo', 4: 'Electro' };

/** 16 种反应 → 分类（数据 side 的 kind 缺失/非法时的兜底） */
const TL_RX_KIND_BY_KEY = {
  overload: 'transform', superconduct: 'transform', freeze: 'transform', shatter: 'transform',
  electrocharged: 'transform', swirl: 'transform', crystallize: 'transform', burning: 'transform',
  bloom: 'transform', burgeon: 'transform', hyperbloom: 'transform',
  quicken: 'catalyze', aggravate: 'catalyze', spread: 'catalyze',
  melt: 'amplify', vaporize: 'amplify',
};

/** 16 种反应 → gcsim 事件名（与 gcsim-main/pkg/core/event/event.go 逐一核对；
 *  swirl / crystallize 的「类型事件名」是合成名（gcsim 只有元素细分事件），
 *  真实事件 = 类型名 + 元素后缀，由 tlRxReactionEventNames 拼出。 */
const TL_RX_EVENT_BY_KEY = {
  overload: 'OnOverload', superconduct: 'OnSuperconduct', freeze: 'OnFrozen', shatter: 'OnShatter',
  electrocharged: 'OnElectroCharged', swirl: 'OnSwirl', crystallize: 'OnCrystallize',
  burning: 'OnBurning', bloom: 'OnBloom', burgeon: 'OnBurgeon', hyperbloom: 'OnHyperbloom',
  quicken: 'OnQuicken', aggravate: 'OnAggravate', spread: 'OnSpread',
  melt: 'OnMelt', vaporize: 'OnVaporize',
};

/** 反应 key → {触发元素编号: 被反应附着元素编号 | 编号数组}
 *  （数据 consume 为空 / 数据缺失时的兜底；编号与 TL_ELEMENTS 一致：1 水 2 火 3 冰 4 雷 5 风 6 岩 7 草） */
const TL_RX_AURA_BY_KEY = {
  overload: { 2: 4, 4: 2 },                    // 火↔雷
  superconduct: { 3: 4, 4: 3 },                // 冰(3)↔雷(4)
  freeze: { 1: 3, 3: 1 },                      // 水(1)↔冰(3)
  // 岩(6)/钝击打冻结（本模型不建 frozen，近似按冰附着判断）；键 2 只作「钝击」占位（不是火元素语义）。
  // 真实 TL_RX_CONST.order 不含 shatter（碎冰不进命中附着判定顺序）→ 引擎不会触达；仅注入自定义 order 时用于单测。
  shatter: { 6: 3, 2: 3 },
  electrocharged: { 1: 4, 4: 1 },              // 水(1)↔雷(4)
  swirl: { 5: [4, 2, 1, 3] },                  // 风 → 雷/火/水/冰（gcsim reaction_order 变体顺序）
  crystallize: { 6: [4, 1, 3, 2] },            // 岩 → 雷/水/冰/火（gcsim reaction_order 变体顺序）
  burning: { 2: 7, 7: 2 },                     // 火↔草
  bloom: { 1: 7, 7: 1 },                       // 水(1)↔草(7)
  burgeon: { 2: 7 },                           // 烈绽放：火打草原核（近似=草附着）
  hyperbloom: { 4: 7 },                        // 超绽放：雷打草原核（近似=草附着）
  quicken: { 4: 7, 7: 4 },                     // 原激化：雷(4)↔草(7)
  aggravate: { 4: 7 },                         // 超激化（实际以 quickenUntil 为准）
  spread: { 7: 4 },                            // 蔓激化（实际以 quickenUntil 为准）
  melt: { 2: 3, 3: 2 },                        // 火(2)打冰(3) / 冰(3)打火(2)
  vaporize: { 2: 1, 1: 2 },                    // 火(2)打水(1) / 水(1)打火(2)
};

/** 反应 GCD 兜底（帧；数据 TL_RX_CONST.reactions[key].gcd 优先，数据缺该表时用本表） */
const TL_RX_GCD_BY_KEY = { overload: 6, superconduct: 6, swirl: 6, shatter: 12, crystallize: 60 };

/** 剧变消耗量兜底（数据未给 consume 时）：0.5 = 消耗半档，0 = 不消耗，其它默认 1.0 */
const TL_RX_CONSUME_BY_KEY = { swirl: 0.5, crystallize: 0.5, bloom: 0.5, electrocharged: 0, burning: 0 };

/** 无 TL_RX_CONST 时的兜底判定顺序（= 真实数据 order 的逐字副本，见 data_timeline.js TL_RX_CONST.order） */
const TL_RX_ORDER_DEFAULT = {
  1: ['vaporize', 'freeze', 'bloom', 'electrocharged'],
  2: ['overload', 'vaporize', 'melt', 'burning'],
  3: ['superconduct', 'melt', 'freeze'],
  4: ['aggravate', 'overload', 'electrocharged', 'superconduct', 'quicken'],
  5: ['swirl'],
  6: ['crystallize'],
  7: ['spread', 'quicken', 'burning', 'bloom'],
};

/* ------------------------------ 小工具 ------------------------------ */

function tlRxNum(v, d) {
  const n = Number(v);
  return isFinite(n) ? n : d;
}

/** 保留 6 位小数，避免粗档加减出现 0.30000000000000004 之类的噪声 */
function tlRxClean(v) {
  return Math.round(tlRxNum(v, 0) * 1e6) / 1e6;
}

/** 元素名（cryo/pyro/...）→ 编辑器元素编号；未知返回 null */
function tlRxEleIndex(name) {
  if (name === null || name === undefined) return null;
  const s = String(name).trim().toLowerCase();
  for (let i = 0; i < TL_RX_ELE_NAME.length; i++) {
    if (TL_RX_ELE_NAME[i] === s) return i;
  }
  return null;
}

/** 元素编号 → 元素名（未知返回 'physical'） */
function tlRxElementName(ele) {
  const i = tlRxNum(ele, 0);
  return TL_RX_ELE_NAME[i] || 'physical';
}

/** 反应 key 归一化：数据里可能带变体后缀（superconduct-frozen / swirl-pyro (frozen) 等）→ 16 种主 key */
function tlRxBaseReactionKey(key) {
  const raw = String(key === null || key === undefined ? '' : key).trim().toLowerCase();
  if (!raw) return '';
  if (TL_RX_KIND_BY_KEY[raw]) return raw;
  const base = raw.split(/[\s-]/)[0];
  if (TL_RX_KIND_BY_KEY[base]) return base;
  // 兼容 OnXxx 事件名写法
  if (raw.indexOf('on') === 0) {
    const camel = raw.slice(2);
    for (const k in TL_RX_KIND_BY_KEY) {
      if (TL_RX_EVENT_BY_KEY[k] && TL_RX_EVENT_BY_KEY[k].slice(2).toLowerCase() === camel) return k;
    }
  }
  return base || raw;
}

/** 变体 key 里的元素后缀 → 被反应附着元素编号（swirl-pyro → 2）；无变体后缀返回 null */
function tlRxAuraFromVariant(key) {
  const raw = String(key === null || key === undefined ? '' : key).trim().toLowerCase();
  const m = raw.match(/^(swirl|crystallize|superconduct)\s*-\s*([a-z]+)/);
  if (!m) return null;
  const suffix = m[2];
  // 冻结变体（swirl-cryo (frozen) / crystallize-cryo (frozen) / superconduct-frozen）：
  // 目标身上的「冰」成分才是反应附着（gcsim pkg/reactable/superconduct.go:52-80：
  // 雷打冻结目标先减 Cryo，再减 Frozen；不是水附着）。按 TL_ELEMENTS：冰 = 3。
  // 旧实现返回 1（TL_ELEMENTS 1 = 水）是元素编号写错（把「水」当成「冰」）。
  if (suffix === 'frozen') return 3;               // 冻结变体按冰附着处理（TL_ELEMENTS：3 = 冰）
  const idx = tlRxEleIndex(suffix);
  return idx === null ? null : idx;
}

/* ------------------------------ 数据注入 ------------------------------ */

let TL_RX_INJECTED = null;   // {icd, rxConst}；undefined = 该字段未注入（回落到全局）

/** 默认读全局 TL_ICD / TL_RX_CONST；兼容 data_timeline.js 尚未加载 / 字段缺失 */
function tlRxData() {
  const out = { icd: null, rxConst: null };
  if (TL_RX_INJECTED && TL_RX_INJECTED.icd !== undefined) {
    out.icd = TL_RX_INJECTED.icd;
  } else {
    try {
      if (typeof TL_ICD !== 'undefined' && Array.isArray(TL_ICD)) out.icd = TL_ICD;
    } catch (e) { /* TDZ / 未定义 → 按缺失处理 */ }
  }
  if (TL_RX_INJECTED && TL_RX_INJECTED.rxConst !== undefined) {
    out.rxConst = TL_RX_INJECTED.rxConst;
  } else {
    try {
      if (typeof TL_RX_CONST !== 'undefined' && TL_RX_CONST && typeof TL_RX_CONST === 'object') out.rxConst = TL_RX_CONST;
    } catch (e) { /* TDZ / 未定义 → 按缺失处理 */ }
  }
  return out;
}

/**
 * 注入 / 覆盖数据（单测 fixture、构建前数据就绪检查用）。
 * data = { icd, rxConst }（也接受 { TL_ICD, TL_RX_CONST } 原样全局名）；
 * 只写 icd / 只写 rxConst 均可（另一字段保持原注入 / 全局）。
 * 传 null / 非对象 → 清空注入，回到读全局。
 * @returns {{icd:(Array|null), rxConst:(object|null)}} 注入后的有效数据快照
 */
function tlRxSetData(data) {
  if (!data || typeof data !== 'object') {
    TL_RX_INJECTED = null;
    return tlRxData();
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(data, k);
  const next = { icd: undefined, rxConst: undefined };
  if (has('icd')) next.icd = data.icd;
  else if (has('TL_ICD')) next.icd = data.TL_ICD;
  if (has('rxConst')) next.rxConst = data.rxConst;
  else if (has('reactionConst')) next.rxConst = data.reactionConst;
  else if (has('rx')) next.rxConst = data.rx;
  else if (has('TL_RX_CONST')) next.rxConst = data.TL_RX_CONST;
  // 未给出的字段沿用上一次注入，避免「补注入一个字段」把另一个字段清掉
  if (TL_RX_INJECTED) {
    if (next.icd === undefined) next.icd = TL_RX_INJECTED.icd;
    if (next.rxConst === undefined) next.rxConst = TL_RX_INJECTED.rxConst;
  }
  TL_RX_INJECTED = next;
  return tlRxData();
}

/** 诊断用：返回当前生效的数据引用（{icd, rxConst}） */
function tlRxGetData() {
  return tlRxData();
}

/* ------------------------------ 状态 ------------------------------ */

/** 新建敌人反应状态（每敌人一个；转火/重生走 tlRxResetEnemy） */
function tlRxCreateState() {
  const auras = new Array(TL_RX_ELE_COUNT + 1);
  for (let i = 0; i <= TL_RX_ELE_COUNT; i++) auras[i] = null;
  return { auras, icd: new Map(), quickenUntil: 0, gcd: {} };
}

/** 清空附着 + ICD + 激化状态 + 反应 GCD（敌人转火/重生，R-RX9） */
function tlRxResetEnemy(state) {
  const st = state || tlRxCreateState();
  for (let i = 0; i <= TL_RX_ELE_COUNT; i++) st.auras[i] = null;
  if (st.icd && typeof st.icd.clear === 'function') st.icd.clear();
  st.quickenUntil = 0;
  st.gcd = {};
  return st;
}

/** 未过期的某元素附着（只读；不清理） */
function tlRxAuraAt(state, ele, frame) {
  const a = state && state.auras ? state.auras[ele] : null;
  if (!a) return null;
  return tlRxNum(a.expireFrame, 0) > frame ? a : null;
}

/* ------------------------------ 元素量 / 时长 ------------------------------ */

/**
 * 附着时长（帧）= round(60 × (2.5×U + 7))，U = 元素量（U = durability/25）。
 * 1U = 570 帧（9.5s）、2U = 720 帧、0.5U = 495 帧、4U = 1020 帧。
 * units <= 0 → 0（不产生附着）。
 */
function tlRxDurationFrames(units) {
  const u = Number(units);
  if (!isFinite(u) || u <= 0) return 0;
  return Math.round(TL_RX_FPS * (2.5 * u + 7));
}

/**
 * 附着量来源（未来精确元素量的唯一替换点 a）：
 *   durability（= 数据 durability_applied × ICD 倍率）→ { units: 粗档 0.5/1/2/4, rawUnits: durability/25 }。
 * 粗档：rawUnits < 0.75→0.5、< 1.5→1、< 3→2、否则 4；durability<=0 → {0,0}（有正耐久时最小档 0.5）。
 * 精确版应改为：units 仍给粗档（轴/摘要展示兼容），rawUnits 换成连续元素量；调用方只读这两个字段。
 */
function tlRxUnitsOf(durability) {
  const d = Number(durability);
  const rawUnits = isFinite(d) && d > 0 ? d / 25 : 0;
  let units = 0;
  if (rawUnits > 0) {
    if (rawUnits < 0.75) units = 0.5;
    else if (rawUnits < 1.5) units = 1;
    else if (rawUnits < 3) units = 2;
    else units = 4;
  }
  return { units, rawUnits };
}

/* ------------------------------ 到期清理 ------------------------------ */

/** 清理到期的附着 / 激化状态 / 反应 GCD，返回到期附着事件 [{ele, units}]（供引擎发 AuraExpire / 摘要） */
function tlRxSweepExpired(state, frame) {
  const out = [];
  if (!state || !state.auras) return out;
  const f = tlRxNum(frame, 0);
  for (let ele = 1; ele <= TL_RX_ELE_COUNT; ele++) {
    const a = state.auras[ele];
    if (!a) continue;
    if (tlRxNum(a.expireFrame, 0) <= f) {
      state.auras[ele] = null;
      out.push({ ele, units: tlRxNum(a.units, 0) });
    }
  }
  if (tlRxNum(state.quickenUntil, 0) > 0 && tlRxNum(state.quickenUntil, 0) <= f) state.quickenUntil = 0;
  const gcd = state.gcd;
  if (gcd) {
    for (const k in gcd) {
      if (!(tlRxNum(gcd[k], 0) > f)) delete gcd[k];
    }
  }
  return out;
}

/**
 * 每帧 tick：清理到期附着，返回到期事件数组 [{ele, units}]。
 * 注意：附着到期只由这里 / tlRxApply 内部调用清理；tlRxAuraList 是只读查询、不会清理。
 */
function tlRxTick(state, frame) {
  return tlRxSweepExpired(state, tlRxNum(frame, 0));
}

/** 未过期附着列表（只读，供摘要 / 诊断；不过期清理，调用方应先 tick 或直接用 frame 过滤） */
function tlRxAuraList(state, frame) {
  const out = [];
  if (!state || !state.auras) return out;
  const f = tlRxNum(frame, 0);
  for (let ele = 1; ele <= TL_RX_ELE_COUNT; ele++) {
    const a = state.auras[ele];
    if (!a) continue;
    if (tlRxNum(a.expireFrame, 0) > f) {
      out.push({
        ele, units: tlRxNum(a.units, 0), rawUnits: tlRxNum(a.rawUnits, 0),
        expireFrame: tlRxNum(a.expireFrame, 0),
      });
    }
  }
  return out;
}

/**
 * v0.25 / D20：动态吸收元素（TL_ELEM_APP `dynamic:'absorb'` 条目）——按吸收优先级读取当前敌人附着，
 * 返回第一个「已存在且未过期」的元素编号；只读、不消耗、不改变任何状态。
 * priority 为 TL_ELEMENTS 编号数组（如枫原万叶 Q = [2 火, 1 水, 4 雷, 3 冰]；
 * 琳妮特 BogglecatBox = [3 冰, 2 火, 1 水, 4 雷]）。无可用附着 → 0。
 * 吸收时点与「首次可吸收后固定」由引擎（timeline_core 的 rxAbsorbCheck / `_rxAbsorb`）控制。
 */
function tlRxAbsorbPick(state, frame, priority) {
  if (!state || !state.auras || !Array.isArray(priority)) return 0;
  const f = tlRxNum(frame, 0);
  for (const raw of priority) {
    const ele = tlRxNum(raw, 0);
    if (!(ele > 0) || ele > TL_RX_ELE_COUNT) continue;
    if (tlRxAuraAt(state, ele, f)) return ele;
  }
  return 0;
}

/** 激化（quicken）状态是否生效（供引擎判断超激化/蔓激化可用性） */
function tlRxQuickenActive(state, frame) {
  return !!state && tlRxNum(state.quickenUntil, 0) > tlRxNum(frame, 0);
}

/* ------------------------------ ICD ------------------------------ */

/**
 * 简化 ICD（R-RX3）：按 (charKey, icdIdx) 维护计数器 + 重置定时器。
 * 命中 → 若本键尚未建状态则 pos=0、定时器 = frame+reset；若 frame >= 定时器到点帧 → pos 归零并重排定时器；
 * 取 ele[min(pos, len-1)] 作为倍率（0 / 1 / 1.5），随后 pos++（无论倍率是否为 0、无论物理/元素）。
 * reset<=0 或表缺失 → 不重置 / 不削附着（倍率 1）。
 * @returns {number} 本次附着的 ICD 倍率
 */
function tlRxIcdAdvance(state, icdIdx, frame, charKey) {
  const table = tlRxData().icd;
  const entry = table && table[icdIdx] ? table[icdIdx] : null;
  if (!entry) return 1;
  const key = String(charKey === null || charKey === undefined ? '' : charKey) + '|' + icdIdx;
  let st = state.icd.get(key);
  const reset = Math.max(0, tlRxNum(entry.reset, 0));
  if (!st) {
    st = { pos: 0, lastFrame: frame, resetAt: reset > 0 ? frame + reset : 0 };
    state.icd.set(key, st);
  } else if (reset > 0 && frame >= tlRxNum(st.resetAt, 0)) {
    st.pos = 0;
    st.resetAt = frame + reset;
  }
  const seq = Array.isArray(entry.ele) ? entry.ele : null;
  let mult = 1;
  if (seq && seq.length) {
    const idx = Math.min(Math.max(0, st.pos | 0), seq.length - 1);
    const v = Number(seq[idx]);
    mult = isFinite(v) ? v : 0;
  }
  st.pos = (st.pos | 0) + 1;
  st.lastFrame = frame;
  state.icd.set(key, st);
  return mult;
}

/* ------------------------------ 反应数据读取 ------------------------------ */

/** 某触发元素本次生效的判定顺序（数据 order 优先；支持数字键 / 字符串数字键 / 元素名键） */
function tlRxOrderFor(element) {
  const rxConst = tlRxData().rxConst;
  const order = rxConst && rxConst.order;
  if (order && typeof order === 'object') {
    let list = order[element];
    if (list === undefined) list = order[String(element)];
    if (list === undefined) list = order[tlRxElementName(element)];
    if (Array.isArray(list)) return list;
  }
  return TL_RX_ORDER_DEFAULT[element] || [];
}

/** 反应分类（数据 kind 优先，非法/缺失时用内置 16 种分类） */
function tlRxReactionKind(key) {
  const base = tlRxBaseReactionKey(key);
  if (!base) return '';
  const rxTable = tlRxData().rxConst && tlRxData().rxConst.reactions;
  const rx = rxTable ? rxTable[base] : null;
  let kind = rx && rx.kind ? String(rx.kind).trim().toLowerCase() : '';
  if (kind === 'amp' || kind === 'amplifying' || kind === 'amplify') kind = 'amplify';
  else if (kind === 'trans' || kind === 'transformative' || kind === 'transform') kind = 'transform';
  else if (kind === 'cat' || kind === 'catalyzing' || kind === 'catalyze') kind = 'catalyze';
  if (kind === 'amplify' || kind === 'transform' || kind === 'catalyze') return kind;
  return TL_RX_KIND_BY_KEY[base] || '';
}

/** 反应 GCD 帧数：数据 reactions[key].gcd（兼容 gcd_frames）优先；数据无该表时用内置兜底；缺省 0 */
function tlRxGcdOf(key) {
  const base = tlRxBaseReactionKey(key);
  const rxConst = tlRxData().rxConst;
  const rxTable = rxConst && rxConst.reactions;
  const rx = rxTable ? rxTable[base] : null;
  if (rx) {
    let g = rx.gcd;
    if (g === undefined) g = rx.gcd_frames;
    const n = Number(g);
    if (isFinite(n) && n >= 0) return n;
  }
  if (!rxTable) return tlRxNum(TL_RX_GCD_BY_KEY[base], 0);
  return 0;   // 数据表存在但该反应没给 gcd → 任务口径「缺省 0」
}

/**
 * 剧变消耗量：amplify → 'all'；catalyze → 0；transform → 数据 consume（number / 'all' / 'none' /
 * 真实数据格式 [[attackEle, auraEle, factor], ...] 或 [{attack_element, factor}, ...]，按 attack_element
 * 匹配触发元素取 factor），缺失时用内置兜底（默认 1.0）。
 */
function tlRxConsumeAmountFor(key, triggerEle) {
  const base = tlRxBaseReactionKey(key);
  if (!base) return 1;
  const kind = tlRxReactionKind(base);
  if (kind === 'amplify') return 'all';
  if (kind === 'catalyze') return 0;
  const rxConst = tlRxData().rxConst;
  const rx = rxConst && rxConst.reactions ? rxConst.reactions[base] : null;
  let c = rx ? rx.consume : undefined;
  if (c !== undefined && c !== null) {
    if (typeof c === 'number') {
      if (isFinite(c) && c >= 0) return c;
    } else if (typeof c === 'string') {
      const s = c.trim().toLowerCase();
      if (s === 'all') return 'all';
      if (s === 'none' || s === '') return 0;
      const n = Number(s);
      if (isFinite(n) && n >= 0) return n;
    } else if (Array.isArray(c)) {
      // 真实数据格式：consume = [[攻击元素编号, 被消耗附着元素编号, 倍率], ...]
      // 兼容旧/raw 格式：[{attack_element, factor}, ...]、[[attackEle, factor], ...]
      let best = null;
      for (const it of c) {
        let ae = null;
        let f = NaN;
        if (Array.isArray(it)) {
          ae = tlRxNum(it[0], null);
          // 3 元组 = [attack, aura, factor]；2 元组 = [attack, factor]
          f = Number(it.length >= 3 ? it[2] : it[1]);
        } else if (it && typeof it === 'object') {
          const aeRaw = it.attack_element !== undefined ? it.attack_element : it.triggerElement;
          ae = typeof aeRaw === 'number' ? aeRaw : tlRxEleIndex(aeRaw);
          f = Number(it.factor !== undefined ? it.factor : it.consume);
        } else {
          continue;
        }
        if (!isFinite(f) || f < 0) continue;
        if (ae !== null && ae === triggerEle) return f;
        if (best === null || f > best) best = f;
      }
      if (best !== null) return best;
    } else if (typeof c === 'object') {
      let f = c.factor;
      if (f === undefined) f = c[triggerEle];
      if (f === undefined) f = c[String(triggerEle)];
      const n = Number(f);
      if (isFinite(n) && n >= 0) return n;
    }
  }
  if (TL_RX_CONSUME_BY_KEY[base] !== undefined) return TL_RX_CONSUME_BY_KEY[base];
  return 1;
}

/**
 * 从真实数据 reactions[key].consume 推导「触发元素 → 被反应附着元素」候选。
 * 真实数据格式：consume = [[攻击元素编号, 被消耗附着元素编号, 倍率], ...]
 *   （如 overload=[[4,2,1],[2,4,1]] = 雷打火 / 火打雷；melt=[[2,3,2],[3,2,0.5]] = 火打冰 / 冰打火）。
 * @returns {Array<number>|null} 命中该触发元素的附着元素编号数组；数据缺失/consume 为空 → null（调用方退回内置表）
 */
function tlRxAuraCandidatesFromConsume(key, triggerEle) {
  const base = tlRxBaseReactionKey(key);
  if (!base) return null;
  const rxConst = tlRxData().rxConst;
  const rx = rxConst && rxConst.reactions ? rxConst.reactions[base] : null;
  const c = rx ? rx.consume : null;
  if (!Array.isArray(c)) return null;
  const out = [];
  for (const it of c) {
    let attack = null;
    let aura = null;
    if (Array.isArray(it)) {
      attack = tlRxNum(it[0], null);
      aura = tlRxNum(it[1], null);
    } else if (it && typeof it === 'object') {
      const aRaw = it.attack_element !== undefined ? it.attack_element : it.triggerElement;
      const uRaw = it.aura_element !== undefined ? it.aura_element : it.auraElement;
      attack = typeof aRaw === 'number' ? aRaw : tlRxEleIndex(aRaw);
      aura = typeof uRaw === 'number' ? uRaw : tlRxEleIndex(uRaw);
    } else {
      continue;
    }
    if (attack === null || attack !== triggerEle) continue;
    if (!(aura > 0) || aura > TL_RX_ELE_COUNT) continue;
    if (out.indexOf(aura) < 0) out.push(aura);
  }
  return out.length ? out : null;
}

/* ------------------------------ 反应事件名 ------------------------------ */

/**
 * 反应 → gcsim 事件名数组。
 *   - 16 种固定 key 的事件名以模块内置表为准（已与 gcsim event.go 逐一核对，避免数据侧拼写漂移）；
 *   - swirl / crystallize 返回 [类型名, 元素细分名]（如 ['OnSwirl','OnSwirlPyro']、['OnCrystallize','OnCrystallizeCryo']），
 *     elementIdx 传「被扩散 / 被结晶的附着元素（auraEle）」；不传则只返回类型名；
 *   - 未知 key 时回落到数据 TL_RX_CONST.reactions[key].events 数组，仍无则 []。
 */
function tlRxReactionEventNames(key, elementIdx) {
  const base = tlRxBaseReactionKey(key);
  if (!base) return [];
  const generic = TL_RX_EVENT_BY_KEY[base];
  if (!generic) {
    const rxConst = tlRxData().rxConst;
    const rx = rxConst && rxConst.reactions ? rxConst.reactions[base] : null;
    if (rx && Array.isArray(rx.events)) return rx.events.map(String).filter(Boolean);
    return [];
  }
  if (base === 'swirl' || base === 'crystallize') {
    const suffix = TL_RX_ELE_SUFFIX[tlRxNum(elementIdx, 0)];
    return suffix ? [generic, generic + suffix] : [generic];
  }
  return [generic];
}

/* ------------------------------ 反应判定 ------------------------------ */

/**
 * 反应判定（R-RX4）：按 order[触发元素] 依次检查「已存在且未过期」的其它元素附着，命中第一条即返回。
 * 返回 null 或 {key, kind, auraEle}。一次调用最多返回一条反应。
 */
function tlRxDetect(state, element, frame) {
  if (!(element > 0) || element > TL_RX_ELE_COUNT) return null;
  const order = tlRxOrderFor(element);
  const quickenActive = tlRxQuickenActive(state, frame);
  const seen = new Set();
  for (let i = 0; i < order.length; i++) {
    const raw = order[i];
    const key = tlRxBaseReactionKey(raw);
    if (!key) continue;
    const kind = tlRxReactionKind(key);
    if (!kind) continue;
    const variantAura = tlRxAuraFromVariant(raw);
    const dedupe = key + '|' + (variantAura === null ? '' : variantAura);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    if (kind === 'catalyze') {
      if (key === 'aggravate') {
        // 超激化：雷触发 + 原激化状态生效（不要求草附着仍在）
        if (element === 4 && quickenActive) return { key: 'aggravate', kind, auraEle: 7 };
        continue;
      }
      if (key === 'spread') {
        // 蔓激化：草触发 + 原激化状态生效
        if (element === 7 && quickenActive) return { key: 'spread', kind, auraEle: 4 };
        continue;
      }
      if (key === 'quicken') {
        // 原激化：雷↔草，需对方附着存在；已处于激化状态时不再重复触发（交给超激化/蔓激化）
        if (element !== 4 && element !== 7) continue;
        if (quickenActive) continue;
        const ae = element === 4 ? 7 : 4;
        if (tlRxAuraAt(state, ae, frame)) return { key: 'quicken', kind, auraEle: ae };
        continue;
      }
      // 其它催化 key（未来扩展）：走通用候选
    }

    // 通用候选来源（优先级）：
    //   1) 数据变体后缀（swirl-pyro → 只看火附着）；
    //   2) 真实数据 reactions[key].consume 的 [attack,aura,factor] 三元组（编号以 TL_ELEMENTS 为准）；
    //   3) 内置 TL_RX_AURA_BY_KEY 兜底（consume 为空数组的反应：freeze/EC/swirl/crystallize/burning/
    //      shatter/burgeon/hyperbloom 等）。
    let cands = null;
    if (variantAura !== null && (key === 'swirl' || key === 'crystallize' || key === 'superconduct' || key === 'freeze')) {
      cands = [variantAura];
    }
    if (!cands) cands = tlRxAuraCandidatesFromConsume(key, element);
    if (!cands) {
      const map = TL_RX_AURA_BY_KEY[key];
      const c = map ? map[element] : undefined;
      if (c === undefined) continue;
      cands = Array.isArray(c) ? c : [c];
    }
    for (let j = 0; j < cands.length; j++) {
      const ae = cands[j];
      if (!(ae > 0) || ae === element || ae > TL_RX_ELE_COUNT) continue;
      if (tlRxAuraAt(state, ae, frame)) return { key, kind, auraEle: ae };
    }
  }
  // 兜底：数据 order 未列 aggravate/spread 时，原激化状态仍应驱动超激化/蔓激化
  if (quickenActive && (element === 4 || element === 7)) {
    return { key: element === 4 ? 'aggravate' : 'spread', kind: 'catalyze', auraEle: element === 4 ? 7 : 4 };
  }
  return null;
}

/* ------------------------------ 消耗 / 附着 ------------------------------ */

/**
 * 消耗结算（未来精确元素量的唯一替换点 b）：从附着扣 units；扣到 <=0 则移除该附着。
 * @param {object} state 反应状态（移除时同步清 state.auras[aura.ele]）
 * @param {object} aura  被反应的附着 {ele,units,rawUnits,expireFrame}
 * @param {number|'all'} units 消耗量（'all' / Infinity = 吃整个附着）
 * @returns {{consumed:number, removed:boolean}} consumed = 实际扣掉的量（不足时取剩余量）
 */
function tlRxConsume(state, aura, units) {
  if (!aura) return { consumed: 0, removed: false };
  const have = Math.max(0, tlRxNum(aura.units, 0));
  const want = (units === 'all' || units === Infinity) ? have : Math.max(0, tlRxNum(units, 0));
  const consumed = Math.min(have, want);
  aura.units = tlRxClean(have - consumed);
  if (aura.rawUnits !== undefined) {
    aura.rawUnits = tlRxClean(Math.max(0, tlRxNum(aura.rawUnits, 0) - consumed));
  }
  const removed = !(aura.units > 0);
  if (removed && state && state.auras && aura.ele !== undefined) state.auras[aura.ele] = null;
  return { consumed, removed };
}

/** 附着（同元素刷新取 expireFrame / units / rawUnits 更大者），返回状态内的附着对象（新附着或刷新后的旧附着） */
function tlRxAttach(state, element, frame, units, rawUnits) {
  if (!(element > 0) || !(units > 0)) return null;
  const expireFrame = frame + tlRxDurationFrames(rawUnits);
  const old = state.auras[element];
  if (old && tlRxNum(old.expireFrame, 0) > frame) {
    old.expireFrame = Math.max(tlRxNum(old.expireFrame, 0), expireFrame);
    old.units = Math.max(tlRxNum(old.units, 0), units);
    old.rawUnits = Math.max(tlRxNum(old.rawUnits, 0), rawUnits);
    return old;
  }
  const aura = { ele: element, expireFrame, units, rawUnits };
  state.auras[element] = aura;
  return aura;
}

/**
 * 组装 reaction 返回值（含 GCD 抑制判定）。suppressed=true 时 event=null / events=[]，但调用方仍消耗/附着。
 * v0.24 / Q98：额外接收并记录「反应前被反应附着 units」`auraUnitsBefore` 与「本次触发附着 units」`triggerUnits`
 * （粗档；供引擎算冻结耐久 2×min(冰,水)×25）。两个参数可选，缺省 0（旧调用方行为不变）。
 */
function tlRxBuildReaction(state, key, kind, auraEle, triggerEle, frame, auraUnitsBefore, triggerUnits) {
  const names = tlRxReactionEventNames(key, auraEle);
  const gcd = tlRxGcdOf(key);
  const prevUntil = state && state.gcd ? tlRxNum(state.gcd[key], 0) : 0;
  const suppressed = prevUntil > frame;
  const reaction = {
    key, kind,
    event: suppressed ? null : (names.length ? names[names.length - 1] : null),
    events: suppressed ? [] : names.slice(),
    auraEle, triggerEle,
    // v0.24 / Q98：反应前被反应附着 units + 本次触发附着 units（粗档 0.5/1/2/4）。
    // 冻结耐久 = 2×min(冰、水)×25 由引擎用这两个值算；本模块不做冻结时长。
    auraUnitsBefore: Math.max(0, tlRxNum(auraUnitsBefore, 0)),
    triggerUnits: Math.max(0, tlRxNum(triggerUnits, 0)),
    consumedUnits: 0,
    gcdUntil: suppressed ? prevUntil : 0,
    gcd,
    suppressed,
    consumeRule: tlRxConsumeAmountFor(key, triggerEle),
    quickenUntil: 0,
  };
  if (!suppressed && gcd > 0 && state && state.gcd) {
    reaction.gcdUntil = frame + gcd;
    state.gcd[key] = reaction.gcdUntil;
  }
  return reaction;
}

/* ------------------------------ 主入口 ------------------------------ */

/**
 * 结算一次「命中附着」（R-RX2 / R-RX3 / R-RX4）。
 * @param {object} state  tlRxCreateState() 的状态
 * @param {object} opts   {frame, element, durability, icdIdx, charKey, appliesElement, icd}
 *   frame          核心帧（整数）
 *   element        编辑器元素编号（以 data_timeline.js TL_ELEMENTS 为准：0 物理 / 1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草）
 *   durability     数据 durability_applied（该 hit 的基础附着量；与 ICD 倍率相乘后才是实际附着量）
 *                  ——未显式给出时取 opts.icd.durabApplied（引擎 _hitmarkExtra 已解包的对象）
 *   icdIdx         TL_ICD 下标（缺失/null → 不做 ICD 削减，倍率 1）；也可由 opts.icd.icdIdx 给出
 *   charKey        角色 key（ICD 键的一部分）
 *   appliesElement hxd flags bit2（false = 该 hit 不施加元素：只推进 ICD、不附着/不判反应）；
 *                  未给出时按 element>0 推断。也可由 opts.icd.appliesElement 给出
 *   icd            可选：引擎解包好的 {icdIdx, durabApplied, appliesElement}（直接透传 _hitmarkExtra().icd）
 * @returns {{applied:boolean, units:number, attach:(object|null), reaction:(object|null), expired:Array}}
 *   applied   本次是否真的产生了元素附着（物理 / ICD 倍率 0 / 无耐久 / appliesElement=false → false）
 *   units     附着后的粗档元素量（未附着 0；反应消耗后为剩余档）
 *   attach    附着对象快照 {ele,units,rawUnits,expireFrame}（增幅反应/未附着 → null）
 *   reaction  {key,kind,event,events,auraEle,triggerEle,consumedUnits,gcdUntil,gcd,suppressed,consumeRule,quickenUntil,
 *             auraUnitsBefore,triggerUnits}
 *             或 null；suppressed=true 表示落在同 key 反应 GCD 内（不发事件但仍消耗/附着）；
 *             v0.24 / Q98：auraUnitsBefore = 反应前被反应附着的粗档 units，triggerUnits = 本次触发附着的粗档 units
 *   expired   本次调用开头顺带清理掉的到期附着 [{ele,units}]
 */
function tlRxApply(state, opts) {
  const st = state || tlRxCreateState();
  const o = opts || {};
  const icdInfo = (o.icd && typeof o.icd === 'object') ? o.icd : null;
  const frame = tlRxNum(o.frame, 0);
  const element = tlRxNum(o.element, 0);
  const durability = tlRxNum(
    o.durability !== undefined ? o.durability : (icdInfo ? icdInfo.durabApplied : 0), 0);
  const icdIdxRaw = o.icdIdx !== undefined ? o.icdIdx : (icdInfo ? icdInfo.icdIdx : undefined);
  const icdIdx = (icdIdxRaw === undefined || icdIdxRaw === null || icdIdxRaw === '')
    ? null : tlRxNum(icdIdxRaw, null);
  const appliesRaw = o.appliesElement !== undefined
    ? o.appliesElement
    : (icdInfo && icdInfo.appliesElement !== undefined ? icdInfo.appliesElement : undefined);
  const appliesElement = appliesRaw === undefined ? null : !!appliesRaw;
  const charKey = o.charKey === undefined || o.charKey === null ? '' : String(o.charKey);

  const res = { applied: false, units: 0, attach: null, reaction: null, expired: tlRxSweepExpired(st, frame) };
  if (!(durability > 0)) return res;   // gcsim：durability<=0 不进 WillApplyEle，也不推进 ICD

  // 1) ICD（物理 hit / appliesElement=false 也推进计数器；R-RX3）
  let mult = 1;
  if (icdIdx !== null) mult = tlRxIcdAdvance(st, icdIdx, frame, charKey);

  // 2) 物理 / 倍率 0 / 数据显式 appliesElement=false → 不附着、不判反应
  if (!(mult > 0) || !(element > 0) || element > TL_RX_ELE_COUNT || appliesElement === false) return res;

  const durInfo = tlRxUnitsOf(durability * mult);
  const units = durInfo.units;
  const rawUnits = durInfo.rawUnits;
  res.applied = true;
  res.units = units;

  // 3) 反应判定（用「本次附着之前」的其它元素附着；一次最多一条）
  let allowAttach = true;
  const hit = tlRxDetect(st, element, frame);
  if (hit) {
    // v0.24 / Q98：先取「被反应附着」消耗前的 units（与本次触发附着 units 一起存进 reaction，
    // 供引擎算冻结耐久 2×min(冰,水)×25；FreezeResist 按 0）。
    const auraObj = tlRxAuraAt(st, hit.auraEle, frame);
    const auraUnitsBefore = auraObj ? tlRxNum(auraObj.units, 0) : 0;
    const reaction = tlRxBuildReaction(st, hit.key, hit.kind, hit.auraEle, element, frame, auraUnitsBefore, units);
    if (hit.kind === 'amplify') {
      // 增幅：吃掉整个被反应附着；攻击元素不附着
      if (auraObj) reaction.consumedUnits = tlRxConsume(st, auraObj, 'all').consumed;
      allowAttach = false;
    } else if (hit.kind === 'transform') {
      // 剧变：固定消耗 0.5 / 1.0（数据 consume，默认 1.0）；攻击元素照常附着
      if (auraObj) reaction.consumedUnits = tlRxConsume(st, auraObj, reaction.consumeRule).consumed;
      allowAttach = true;
    } else {
      // 激化：不消耗附着；quicken 建立激化状态（催化附着时长 = tlRxDurationFrames(1)）
      if (hit.key === 'quicken' && !reaction.suppressed) {
        const until = frame + tlRxDurationFrames(1);
        st.quickenUntil = Math.max(tlRxNum(st.quickenUntil, 0), until);
        reaction.quickenUntil = st.quickenUntil;
      }
      allowAttach = true;
    }
    res.reaction = reaction;
  }

  // 4) 附着（同元素刷新 / 新增）
  if (allowAttach) {
    const aura = tlRxAttach(st, element, frame, units, rawUnits);
    if (aura) {
      res.attach = { ele: aura.ele, units: aura.units, rawUnits: aura.rawUnits, expireFrame: aura.expireFrame };
      res.units = aura.units;
    }
  }
  return res;
}

/* ---- 与任务 schema 的差异（Lead 接线时注意）----
 * 1) auras 长度：任务写 Array(7)，但元素编号是 1..7（7 个元素），故实现用 Array(8)（下标 = 元素编号，0 位固定 null）。
 *    若引擎需要严格 Array(7)，可改成 auras[ele-1]，但所有读写必须同步（本文件内全部用 ele 下标）。
 * 2) state 增加 gcd 字段（{反应key -> 结束帧}）：任务 API 8 要求反应 GCD，但 schema 只列了 auras/icd/quickenUntil。
 * 3) icd 的 Map 值增加 resetAt（重置定时器到点帧）：R-RX3 的「重置定时器在 F+reset−1」需要锚定本轮第一次命中帧，
 *    只靠 {pos,lastFrame} 会让连续命中永不重置；lastFrame 仍保留供诊断。
 * 4) tlRxUnitsOf 返回 {units, rawUnits} 对象（任务要求「保留原始值到 rawUnits」）；调用方读 .units / .rawUnits。
 * 5) TL_RX_CONST.reactions[key].events 只作为「未知反应 key」的兜底；16 种固定事件名以模块内置表为准
 *    （已核对 gcsim event.go：冻结 = OnFrozen、感电 = OnElectroCharged 等）。数据侧如给 events 也建议用同一拼写。
 * 6) 数据未提供独立的「逐反应 aura 映射」字段，因此「触发元素→被反应附着元素」**优先**由
 *    TL_RX_CONST.reactions[key].consume 的 [[攻击元素, 被消耗附着元素, 倍率], ...] 推导
 *    （真实数据格式：overload=[[4,2,1],[2,4,1]]、melt=[[2,3,2],[3,2,0.5]]、vaporize=[[2,1,0.5],[1,2,2]]）；
 *    consume 为空数组（freeze/EC/swirl/crystallize/burning/shatter/burgeon/hyperbloom）或数据缺失时，
 *    退回内置 TL_RX_AURA_BY_KEY（编号与 TL_ELEMENTS 一致：1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草）。
 *    order 里的变体后缀（swirl-pyro / crystallize-electro / superconduct-frozen）会被识别并优先使用。
 * 7) 元素编号以 data_timeline.js 的 TL_ELEMENTS 为唯一权威（0物理/1水/2火/3冰/4雷/5风/6岩/7草）；
 *    旧文档「1冰/2火/3水」的表述已过时，本模块内部所有编号（含内置兜底表、事件后缀）均按 TL_ELEMENTS。
 */
