// 构建期数据自检：node tools/check_timeline_data.mjs
// 只依赖 Node（vm 直接执行浏览器全局脚本），不依赖浏览器。
// 校验失败 → 退出码非 0。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = path.join(ROOT, 'src', 'js', 'data_timeline.js');
const AVATAR_PATH = path.join(ROOT, 'src', 'js', 'data_avatars.js');

const errors = [];
const warns = [];
const ok = [];
function fail(msg) { errors.push(msg); }
function warn(msg) { warns.push(msg); }
function check(cond, msg) { if (!cond) fail(msg); return !!cond; }
function cjk(s) { return /[\u3400-\u9fff]/.test(String(s || '')); }
function isInt(v) { return Number.isInteger(v); }
function deepEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
/** v0.23 / Q92：hxd 单条目校验（null 或 [icdIdx,durabApplied,haltFrames,factor,flags]）；
 *  返回空串=合法，否则返回原因。TL_ACTIONS（C0）与 TL_CONS（命座差分）共用。 */
function hxdEntryError(x, icdLen, hmEntry) {
  if (x === null) return '';
  if (!Array.isArray(x) || x.length !== 5) return 'hxd 条目不是 null/5 元组：' + JSON.stringify(x);
  const [icdIdx, durab, halt, factor, flags] = x;
  if (!isInt(icdIdx) || icdIdx < 0 || icdIdx >= icdLen) return 'hxd icdIdx 越界：' + icdIdx;
  if (typeof durab !== 'number' || !Number.isFinite(durab) || durab < 0) return 'hxd durabApplied 非法：' + durab;
  if (typeof halt !== 'number' || !Number.isFinite(halt) || halt < 0) return 'hxd haltFrames 非法：' + halt;
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor < 0 || factor > 1) return 'hxd factor 非法：' + factor;
  if (!isInt(flags) || flags < 0 || flags > 7) return 'hxd flags 非法：' + flags;
  // flags bit2 = appliesElement，必须与同槽位 hm 的元素下标自洽（物理不附着）
  if (!Array.isArray(hmEntry)) return 'hxd 槽位对应 hm 条目非法';
  const applies = !!(flags & 4);
  if (applies && hmEntry[3] === 0) return 'hxd flags.appliesElement=1 但 hm 元素是物理(0)';
  if (applies && !(durab > 0)) return 'hxd flags.appliesElement=1 但 durabApplied=0';
  return '';
}
/** 通用 CSV 解析（带引号转义；返回对象数组，首行为表头）。用于 effect_owners.csv 等数据源自检。 */
function parseCsvText(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let cur = '', row = [], q = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q) {
      if (c === '"') { if (raw[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

if (!fs.existsSync(DATA_PATH)) {
  console.error('✗ 找不到 ' + DATA_PATH + '，请先运行 node tools/gen_timeline_data.mjs');
  process.exit(1);
}
if (!fs.existsSync(AVATAR_PATH)) {
  console.error('✗ 找不到 ' + AVATAR_PATH);
  process.exit(1);
}
const avatarCode = fs.readFileSync(AVATAR_PATH, 'utf8');
const dataCode = fs.readFileSync(DATA_PATH, 'utf8');
const size = Buffer.byteLength(dataCode, 'utf8');
const ctx = vm.createContext({ console });
let bundle;
try {
  bundle = vm.runInContext(avatarCode + '\n' + dataCode +
    '\n;({AVATARS, TL_META, TL_CHARS, TL_ACTIONS, TL_STANCE_ATTACK, TL_STATUS_KEYS, TL_STATUSES, TL_KINDS, TL_OPS, TL_ABILITIES, TL_ELEMENTS, TL_HOLD, TL_CHARGE_HOLD, TL_E_RECAST_CD_BYPASS, TL_ACTION_VARIANT_STATUS_REMOVE, TL_ENEMY_DROPS, TL_CONS, TL_CONS_BLOCKED, TL_CONS_MECH, TL_NO_TIMELINE, TL_ALIAS, TL_TRAVELER, TL_FXHITS, TL_RES, TL_STATUS_RULE_DATA, TL_STATUS_END_ACTION, TL_ICD, TL_RX_CONST, TL_RX_MECH, TL_ELEM_APP})', ctx);
} catch (e) {
  console.error('✗ data_timeline.js / data_avatars.js 无法在 vm 中执行：' + e.message);
  process.exit(1);
}
const {
  AVATARS, TL_META, TL_CHARS, TL_ACTIONS, TL_STANCE_ATTACK, TL_STATUS_KEYS, TL_STATUSES, TL_KINDS, TL_OPS,
  TL_ABILITIES, TL_ELEMENTS, TL_HOLD, TL_CHARGE_HOLD, TL_E_RECAST_CD_BYPASS, TL_ACTION_VARIANT_STATUS_REMOVE, TL_ENEMY_DROPS, TL_CONS, TL_CONS_BLOCKED, TL_CONS_MECH, TL_NO_TIMELINE, TL_ALIAS, TL_TRAVELER,
  TL_FXHITS, TL_RES, TL_STATUS_RULE_DATA, TL_STATUS_END_ACTION, TL_ICD, TL_RX_CONST, TL_RX_MECH, TL_ELEM_APP,
} = bundle;

// 数据里以 TL_STATUS_KEYS 下标引用状态；新增角色的状态会改变下标，校验不能写死旧编号。
const statusSid = (key) => TL_STATUS_KEYS.indexOf(key);

// ---------- 1. 全局常量结构 ----------
check(TL_META && typeof TL_META === 'object', 'TL_META 缺失');
check(TL_META.version === '1', 'TL_META.version 应为 "1"（实际 ' + (TL_META && TL_META.version) + '）');
check(!Number.isNaN(Date.parse(TL_META.generatedAt || '')), 'TL_META.generatedAt 不是合法时间');
check(TL_META.sources && typeof TL_META.sources.gcsim === 'string' && typeof TL_META.sources.genshinDb === 'string', 'TL_META.sources 缺 gcsim/genshinDb');
check(TL_META.stats && typeof TL_META.stats === 'object', 'TL_META.stats 缺失');
check(deepEq(TL_ELEMENTS, ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro']), 'TL_ELEMENTS 与历史接口文档不一致');
check(deepEq(TL_KINDS, ['status', 'icd', 'modifier', 'gadget', 'shield', 'construct']), 'TL_KINDS 与历史接口文档不一致');
check(deepEq(TL_OPS, ['added', 'refreshed', 'spawned', 'overridden', 'created']), 'TL_OPS 与历史接口文档不一致');
check(Array.isArray(TL_ACTIONS), 'TL_ACTIONS 不是数组');
check(Array.isArray(TL_STATUS_KEYS), 'TL_STATUS_KEYS 不是数组');
check(Array.isArray(TL_ABILITIES), 'TL_ABILITIES 不是数组');
check(Array.isArray(TL_NO_TIMELINE), 'TL_NO_TIMELINE 不是数组');
check(TL_CHARS && typeof TL_CHARS === 'object', 'TL_CHARS 缺失');
check(TL_STATUSES && typeof TL_STATUSES === 'object', 'TL_STATUSES 缺失');
// P3 / §1.1：特殊资源字典（TL_RES）必须存在（v0.17 起；缺失说明数据未重新生成）
check(TL_RES && typeof TL_RES === 'object', 'TL_RES 缺失（特殊资源字典；请重新运行 node tools/gen_timeline_data.mjs）');
check(TL_RES && Array.isArray(TL_RES.names), 'TL_RES.names 不是数组');
check(TL_RES && TL_RES.chars && typeof TL_RES.chars === 'object', 'TL_RES.chars 缺失');

// ---------- 2. 状态表 ----------
const statusKeySet = new Set(TL_STATUS_KEYS);
check(statusKeySet.size === TL_STATUS_KEYS.length, 'TL_STATUS_KEYS 有重复键');
check(Object.keys(TL_STATUSES).length === TL_STATUS_KEYS.length, 'TL_STATUSES 与 TL_STATUS_KEYS 数量不一致');
for (const k of TL_STATUS_KEYS) {
  if (!TL_STATUSES[k]) { fail('TL_STATUSES 缺少 key：' + k); continue; }
}
const CATS = new Set(['护盾', '召唤物', '岩造物', '夜魂加持', 'A', 'E', 'Q', 'T4', 'T5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', '其他']);
// T20：天赋/命座类别（每个变体内最多一个主要效果名；护盾/召唤物/岩造物/其他不参与）
const T20_CATS = new Set(['A', 'E', 'Q', 'T4', 'T5']);
const SRCS = new Set(['attack', 'skill', 'burst', 'passive', 'other']);
let icdInDict = 0;
for (const [k, v] of Object.entries(TL_STATUSES)) {
  if (!v || typeof v !== 'object') { fail('TL_STATUSES[' + k + '] 不是对象'); continue; }
  if (!cjk(v.n)) fail('TL_STATUSES[' + k + '].n 不是中文/为空：' + JSON.stringify(v.n));
  if (!TL_KINDS.includes(v.kind)) fail('TL_STATUSES[' + k + '].kind 非法：' + v.kind);
  if (v.kind === 'icd') icdInDict++;
  if (!isInt(v.dur) || v.dur < 0) fail('TL_STATUSES[' + k + '].dur 非法：' + v.dur);
  if (!SRCS.has(v.src)) fail('TL_STATUSES[' + k + '].src 非法：' + v.src);
  if (!CATS.has(v.cat)) fail('TL_STATUSES[' + k + '].cat 非法：' + v.cat);
  if (typeof v.multi !== 'boolean') fail('TL_STATUSES[' + k + '].multi 不是布尔');
  if (v.inf !== undefined && typeof v.inf !== 'boolean') fail('TL_STATUSES[' + k + '].inf 不是布尔');
  if (v.inf && v.dur !== 0) fail('TL_STATUSES[' + k + '] 为 infinite 时 dur 应为 0');
}
if (icdInDict) warn('TL_STATUSES 里仍有 ' + icdInDict + ' 个 ICD 状态（仅被 status_contexts 引用时会出现）');
check(new Set(TL_ABILITIES).size === TL_ABILITIES.length, 'TL_ABILITIES 有重复');

// ---------- 2b. 状态中文名覆盖率（历史进展记录 §3 P3；只做结构校验 + 统计，不放松既有断言） ----------
// 口径（由 gen_timeline_data.mjs 构建期统计，写在 TL_META.stats.statusNaming）：
//   effect = 来自天赋/命座文本的中文效果名；talent = 回退到天赋名（允许，但越少越好）；
//   cons = raw key 带 cN 时用的命座名；char = 连天赋名都没有的角色兜底；四者相加 = total。
{
  const naming = TL_META.stats && TL_META.stats.statusNaming;
  check(naming && typeof naming === 'object', 'TL_META.stats.statusNaming 缺失（状态中文名覆盖率统计）');
  if (naming && typeof naming === 'object') {
    for (const k of ['total', 'effect', 'talent', 'cons', 'char', 'durMismatch']) {
      check(Number.isInteger(naming[k]) && naming[k] >= 0, 'TL_META.stats.statusNaming.' + k + ' 非法：' + naming[k]);
    }
    check(naming.total === TL_STATUS_KEYS.length,
      'TL_META.stats.statusNaming.total 与状态数不一致：' + naming.total + ' vs ' + TL_STATUS_KEYS.length);
    check(naming.effect + naming.talent + naming.cons + naming.char === naming.total,
      'TL_META.stats.statusNaming 四类之和 ≠ total：' +
      [naming.effect, naming.talent, naming.cons, naming.char].join('+') + ' vs ' + naming.total);
    check(naming.durMismatch <= naming.total, 'TL_META.stats.statusNaming.durMismatch 超过 total');
    // v0.13 / Q54：名称证据档计数（严格/放宽/弱证据/近邻容差/状态键强证据/回退）与容差常量
    const via = naming.via;
    check(via && typeof via === 'object', 'TL_META.stats.statusNaming.via 缺失（证据档计数）');
    if (via && typeof via === 'object') {
      for (const k of ['strict', 'relaxed', 'weak', 'near', 'key', 'fallback']) {
        check(Number.isInteger(via[k]) && via[k] >= 0, 'TL_META.stats.statusNaming.via.' + k + ' 非法：' + via[k]);
      }
      check(via.strict + via.relaxed + via.weak + via.near + via.key + via.fallback === naming.total,
        'TL_META.stats.statusNaming.via 六类之和 ≠ total：' +
        [via.strict, via.relaxed, via.weak, via.near, via.key, via.fallback].join('+') + ' vs ' + naming.total);
    }
    const tol = naming.tolerance;
    check(tol && tol.strict === 12 && tol.relaxed === 30 && tol.weak === 60 && tol.near === 180 && tol.rule5Dev === 360,
      'TL_META.stats.statusNaming.tolerance 应为严格 12 / 放宽 30 / 弱证据 60 / 近邻容差 180 / 规则5偏差 360 帧：' + JSON.stringify(tol));
    check(Number.isInteger(naming.maxCdStartDelay) && naming.maxCdStartDelay >= 0,
      'TL_META.stats.statusNaming.maxCdStartDelay 非法：' + naming.maxCdStartDelay);
    // v0.14 / Q56：第二轮复核统计（英文对照命中/通用持续时间/键名冲突/分类变化/双E/Q词条）与匹配阈值
    for (const k of ['enMatch', 'genericDuration', 'keyConflict', 'catChanges', 'dualCombat', 'catChangeTotal']) {
      check(Number.isInteger(naming[k]) && naming[k] >= 0, 'TL_META.stats.statusNaming.' + k + ' 非法：' + naming[k]);
      if (Number.isInteger(naming[k]) && naming[k] > naming.total) {
        fail('TL_META.stats.statusNaming.' + k + ' 超过状态数：' + naming[k] + ' > ' + naming.total);
      }
    }
    check(Number.isInteger(naming.enMatch) && Number.isInteger(naming.genericDuration) &&
      naming.enMatch + naming.genericDuration <= naming.total,
      'statusNaming.enMatch + genericDuration 超过状态数');
    // 分类变化总数 = 键硬分类 + 双E/Q + 英文对照改挂（v0.14 收尾：复核表汇总行与 stats 对账）
    const ccb = naming.catChangeBreakdown;
    check(ccb && typeof ccb === 'object', 'TL_META.stats.statusNaming.catChangeBreakdown 缺失（分类变化分项）');
    if (ccb && typeof ccb === 'object') {
      for (const k of ['hardKey', 'dual', 'en']) {
        check(Number.isInteger(ccb[k]) && ccb[k] >= 0, 'statusNaming.catChangeBreakdown.' + k + ' 非法：' + ccb[k]);
      }
      check(ccb.hardKey + ccb.dual + ccb.en === naming.catChangeTotal,
        'catChangeTotal ≠ 键硬分类 + 双E/Q + 英文对照改挂：' + naming.catChangeTotal + ' vs ' +
        (ccb.hardKey + ccb.dual + ccb.en));
      check(ccb.hardKey === naming.catChanges, 'catChangeBreakdown.hardKey 应等于 catChanges：' + ccb.hardKey + ' vs ' + naming.catChanges);
      check(ccb.dual === naming.dualCombat, 'catChangeBreakdown.dual 应等于 dualCombat：' + ccb.dual + ' vs ' + naming.dualCombat);
    }
    const thr = naming.keyEnThresholds;
    check(thr && typeof thr === 'object' &&
      typeof thr.minScore === 'number' && typeof thr.margin === 'number' && typeof thr.exact === 'number' &&
      thr.minScore > 0 && thr.minScore <= 1 && thr.margin >= 0 && thr.exact > 0 && thr.exact <= 1 && thr.exact >= thr.minScore,
      'TL_META.stats.statusNaming.keyEnThresholds 缺失或非法：' + JSON.stringify(thr));
    // v0.18 用户人工复核口径统计：规则1 召唤物裁决 / 规则2 近邻容差 / 规则5 转其他 / 规则6 无需复核
    const rule1 = naming.rule1;
    check(rule1 && typeof rule1 === 'object', 'TL_META.stats.statusNaming.rule1 缺失（规则1 召唤物裁决统计）');
    if (rule1 && typeof rule1 === 'object') {
      for (const k of ['timeNamed', 'kindName', 'talentNoTime', 'genericStrict', 'noTime']) {
        check(Number.isInteger(rule1[k]) && rule1[k] >= 0, 'statusNaming.rule1.' + k + ' 非法：' + rule1[k]);
      }
      const sum1 = rule1.timeNamed + rule1.kindName + rule1.talentNoTime + rule1.genericStrict + rule1.noTime;
      check(sum1 <= naming.total, 'statusNaming.rule1 分项之和超过状态数：' + sum1);
    }
    const rule5 = naming.rule5;
    check(rule5 && typeof rule5 === 'object', 'TL_META.stats.statusNaming.rule5 缺失（规则5 转其他统计）');
    if (rule5 && typeof rule5 === 'object') {
      for (const k of ['short', 'deviation']) {
        check(Number.isInteger(rule5[k]) && rule5[k] >= 0, 'statusNaming.rule5.' + k + ' 非法：' + rule5[k]);
      }
    }
    for (const k of ['nearMiss', 'noReview', 'convertedOther', 'userConfirmed', 'userPending', 'overrideChanged']) {
      check(Number.isInteger(naming[k]) && naming[k] >= 0, 'TL_META.stats.statusNaming.' + k + ' 非法：' + naming[k]);
      if (Number.isInteger(naming[k]) && naming[k] > naming.total) fail('TL_META.stats.statusNaming.' + k + ' 超过状态数：' + naming[k] + ' > ' + naming.total);
    }
    // 用户第四轮复核：状态键硬证据统计（a1/a4 强证据 / C1–C6 扩展扫描 / 状态键 token·英文正文）
    const ke = naming.keyEvidence;
    check(ke && typeof ke === 'object', 'TL_META.stats.statusNaming.keyEvidence 缺失（状态键硬证据统计）');
    if (ke && typeof ke === 'object') {
      for (const k of ['a1a4', 'a1a4Same', 'a1a4Changed', 'cScanExtended', 'keyDesc']) {
        check(Number.isInteger(ke[k]) && ke[k] >= 0, 'statusNaming.keyEvidence.' + k + ' 非法：' + ke[k]);
        if (Number.isInteger(ke[k]) && ke[k] > naming.total) fail('statusNaming.keyEvidence.' + k + ' 超过状态数：' + ke[k] + ' > ' + naming.total);
      }
      check(ke.a1a4Same + ke.a1a4Changed === ke.a1a4,
        'keyEvidence.a1a4Same + a1a4Changed ≠ a1a4：' + ke.a1a4Same + '+' + ke.a1a4Changed + ' vs ' + ke.a1a4);
      check((via && via.key) <= ke.a1a4, 'keyEvidence.a1a4 小于 via.key（a1/a4 强证据档条数）：' + (via && via.key) + ' vs ' + ke.a1a4);
    }
    const display = naming.display;
    check(display && typeof display === 'object', 'TL_META.stats.statusNaming.display 缺失（显示口径统计）');
    if (display && typeof display === 'object') {
      for (const k of ['enMatch', 'genericDuration', 'convertedOther', 'rule1TalentNoTime', 'nearMiss']) {
        check(Number.isInteger(display[k]) && display[k] >= 0, 'statusNaming.display.' + k + ' 非法：' + display[k]);
      }
      check(display.enMatch + naming.userConfirmed <= naming.total, 'statusNaming.display.enMatch + userConfirmed 超过状态数');
    }
    check(Array.isArray(naming.overrideMismatch), 'statusNaming.overrideMismatch 应为数组');
    check(naming.overrideChanged === ((naming.overrideMismatch || []).length),
      'statusNaming.overrideChanged（' + naming.overrideChanged + '）应等于 overrideMismatch 条数（' + (naming.overrideMismatch || []).length + '）');
    if (via && rule1 && rule5) {
      check((naming.display || {}).nearMiss === via.near, 'statusNaming.display.nearMiss（' + (naming.display || {}).nearMiss + '）应等于 via.near（' + via.near + '）');
      check(naming.convertedOther === rule1.noTime + rule5.short + rule5.deviation + (naming.userOther || 0),
        'statusNaming.convertedOther（' + naming.convertedOther + '）≠ 规则1 转其他 ' + rule1.noTime + ' + 规则5 短时长 ' + rule5.short +
        ' + 规则5 偏差过大 ' + rule5.deviation + ' + 用户口径转其他 ' + (naming.userOther || 0));
    }
    // 交叉检查：C 类别状态条数（用于确认“命座名”统计没有把普通状态算进去）
    let cCount = 0;
    for (const k of TL_STATUS_KEYS) if (/^C[1-6]$/.test(String(TL_STATUSES[k].cat))) cCount++;
    if (naming.cons < cCount) warn('statusNaming.cons（' + naming.cons + '）少于 C 类别状态数（' + cCount + '）');
    const effectPct = Math.round((naming.effect / Math.max(1, naming.total)) * 1000) / 10;
    const fallbackPct = Math.round((naming.talent / Math.max(1, naming.total)) * 1000) / 10;
    if (fallbackPct > 75) warn('状态中文名回退天赋名比例偏高：' + fallbackPct + '%（' + naming.talent + '/' + naming.total + '）');
    ok.push('状态中文名：效果名 ' + naming.effect + ' 条（覆盖率 ' + effectPct + '%）/ 回退天赋名 ' + naming.talent +
      ' / C 命座名 ' + naming.cons + ' / 回退角色名 ' + naming.char + '（共 ' + naming.total + '；时长对不上 ' + naming.durMismatch + '）');
    if (via) ok.push('状态中文名证据档（Q54/规则2/状态键）：严格 ≤' + tol.strict + ' 帧 ' + via.strict + ' / 放宽 ≤' + tol.relaxed + ' 帧 ' + via.relaxed +
      ' / 弱证据 ≤' + tol.weak + ' 帧 ' + via.weak + ' / 近邻容差 ≤' + tol.near + ' 帧 ' + via.near + ' / 状态键 a1·a4 强证据 ' + via.key +
      ' / 非时长匹配 ' + via.fallback +
      '（和 = ' + naming.total + '）');
    if (rule1 && rule5) ok.push('v0.18 复核口径：规则1 时间对上 ' + rule1.timeNamed + ' / 类别名 ' + rule1.kindName + ' / E、Q 无时间词条 ' +
      rule1.talentNoTime + ' / 通用严格对上 ' + rule1.genericStrict + ' / 转其他 ' + rule1.noTime + '；近邻容差 ' + naming.nearMiss +
      '；转其他合计 ' + naming.convertedOther + '（规则5 短时长 ' + rule5.short + ' / 偏差过大 ' + rule5.deviation + '）；无需复核 ' + naming.noReview);
  }
}

// ---------- 3. 角色表 ----------
const ACTION_TYPES = new Set(['attack', 'charge', 'aim', 'skill', 'burst', 'jump', 'dash', 'walk', 'low_plunge', 'high_plunge']);
const actionToChar = new Map();
const stats = { actions: TL_ACTIONS.length };
for (const [name, c] of Object.entries(TL_CHARS)) {
  if (!c || typeof c !== 'object') { fail('TL_CHARS[' + name + '] 不是对象'); continue; }
  check(typeof c.gk === 'string' && c.gk, 'TL_CHARS[' + name + '].gk 缺失');
  check(typeof c.n === 'string' && c.n, 'TL_CHARS[' + name + '].n 缺失');
  if (!cjk(c.n)) fail('TL_CHARS[' + name + '].n 不是中文：' + c.n);
  check(typeof c.en === 'string', 'TL_CHARS[' + name + '].en 缺失');
  check(isInt(c.el) && c.el >= 0 && c.el <= 7, 'TL_CHARS[' + name + '].el 非法：' + c.el);
  check(typeof c.elName === 'string' && c.elName, 'TL_CHARS[' + name + '].elName 缺失');
  check(typeof c.wp === 'string' && c.wp, 'TL_CHARS[' + name + '].wp 缺失');
  check(c.rarity === null || c.rarity === 4 || c.rarity === 5, 'TL_CHARS[' + name + '].rarity 非法：' + c.rarity);
  check(isInt(c.emax) && c.emax >= 0, 'TL_CHARS[' + name + '].emax 非法');
  check(isInt(c.bcost) && c.bcost >= 0, 'TL_CHARS[' + name + '].bcost 非法');
  check(c.tal && typeof c.tal === 'object', 'TL_CHARS[' + name + '].tal 缺失');
  for (const tk of ['a', 'e', 'q', 't4', 't5']) {
    if (!c.tal || typeof c.tal[tk] !== 'string') fail('TL_CHARS[' + name + '].tal.' + tk + ' 缺失');
  }
  check(c.cnames && typeof c.cnames === 'object', 'TL_CHARS[' + name + '].cnames 缺失');
  check(Array.isArray(c.actions) && c.actions.length > 0, 'TL_CHARS[' + name + '].actions 为空');
  check(Array.isArray(c.special), 'TL_CHARS[' + name + '].special 不是数组');
  if (Array.isArray(c.actions)) {
    for (const idx of c.actions) {
      if (!isInt(idx) || idx < 0 || idx >= TL_ACTIONS.length) { fail('TL_CHARS[' + name + '].actions 下标越界：' + idx); continue; }
      const act = TL_ACTIONS[idx];
      if (act.c !== name) fail('TL_CHARS[' + name + '].actions[' + idx + '] 指向的动作属于 ' + act.c);
      if (actionToChar.has(idx)) fail('动作 ' + idx + ' 被多个角色引用：' + actionToChar.get(idx) + ' / ' + name);
      actionToChar.set(idx, name);
    }
  }
}
for (let i = 0; i < TL_ACTIONS.length; i++) {
  if (!actionToChar.has(i)) fail('TL_ACTIONS[' + i + '] 未被任何 TL_CHARS.actions 引用');
}
ok.push('角色 ' + Object.keys(TL_CHARS).length + '、动作 ' + TL_ACTIONS.length + '、状态 ' + TL_STATUS_KEYS.length);

// ---------- 3b. P3 / §1.6-1：特殊资源字典 TL_RES 结构 ----------
// 本轮约定：资源下标只追加（0/1/2 既有；v0.22 追加 radiance=3/decoding_power=4；v0.26 追加 verdant_dew=5/菈乌玛）；
// max/init 来自源码（见 gen_timeline_data.mjs 的资源段注释）。
const RES_NAMES = ['fighting_spirit', 'serpents_subtlety', 'nightsoul', 'radiance', 'decoding_power', 'verdant_dew'];
const RES_NAMES_ZH = ['战斗意志', '蛇之狡谋', '夜魂值', '时隙浮光', '解码功率', '草露'];
const RES_CHARS = {
  '玛薇卡': [[0, 200, 200], [2, 80, 0]],
  '丝柯克': [[1, 100, 100]],
  '兹白': [[3, 100, 0]],
  '菈乌玛': [[5, 3, 0]],
  '玛拉妮': [[2, 60, 0]],
  '恰斯卡': [[2, 80, 0]],
  '伊法': [[2, 80, 0]],
  '希诺宁': [[2, 90, 0]],
  '茜特菈莉': [[2, 100, 0]],
  '伊安珊': [[2, 54, 0]],
  '旅行者（火）': [[2, 80, 0]],
  '桑多涅': [[4, 100, 0]],
};
// v0.22 / 任务 C3：sr 回放只对“已按数据事件验证过的角色”开启（与 gen_timeline_data.mjs 同口径）
// v0.26 / P3：+菈乌玛（hold E `[consume 3 @+29f]`；获取由引擎源码规则驱动，无数据 gain 行）
const RES_SR_REPLAY_CHARS = new Set(['玛薇卡', '丝柯克', '兹白', '菈乌玛']);
const RES_COVERED = new Set(Object.keys(RES_CHARS));
const resModeledByChar = (charName, resIdx) => {
  const list = RES_CHARS[charName];
  return Array.isArray(list) && list.some(([ri]) => ri === resIdx);
};
{
  if (TL_RES && typeof TL_RES === 'object') {
    check(deepEq(TL_RES.names, RES_NAMES), 'TL_RES.names 必须恰好是 ' + JSON.stringify(RES_NAMES) + '（实际 ' + JSON.stringify(TL_RES.names) + '）');
    const charsObj = TL_RES.chars;
    if (charsObj && typeof charsObj === 'object') {
      check(deepEq(Object.keys(charsObj).sort(), Object.keys(RES_CHARS).sort()),
        'TL_RES.chars 必须恰好覆盖 ' + Object.keys(RES_CHARS).length + ' 个角色 ' + JSON.stringify(Object.keys(RES_CHARS)) + '（实际 ' + JSON.stringify(Object.keys(charsObj)) + '）');
      for (const [charName, list] of Object.entries(charsObj)) {
        if (!check(Array.isArray(list) && list.length > 0, 'TL_RES.chars[' + charName + '] 必须是 [resIdx,max,init] 的非空数组')) continue;
        const idxSeen = new Set();
        for (const ent of list) {
          if (!Array.isArray(ent) || ent.length !== 3) { fail('TL_RES.chars[' + charName + '] 条目不是 [resIdx,max,init] 三元组：' + JSON.stringify(ent)); continue; }
          const [ri, max, init] = ent;
          if (!isInt(ri) || ri < 0 || ri >= RES_NAMES.length) fail('TL_RES.chars[' + charName + '] resIdx 越界：' + ri);
          else if (idxSeen.has(ri)) fail('TL_RES.chars[' + charName + '] resIdx 重复：' + ri);
          else idxSeen.add(ri);
          if (typeof max !== 'number' || !isFinite(max) || !(max > 0)) fail('TL_RES.chars[' + charName + '] max 必须 >0：' + max);
          if (typeof init !== 'number' || !isFinite(init) || !(init >= 0) || !(init <= max)) fail('TL_RES.chars[' + charName + '] init 必须在 [0,max]：' + init);
        }
        // 本轮确定的精确取值（与 §1.1 契约一致；防止构建期回归）
        if (!deepEq(list, RES_CHARS[charName])) warn('TL_RES.chars[' + charName + '] 与 §1.1 约定值不完全一致：' + JSON.stringify(list));
      }
      // 每个 TL_RES.chars 角色都必须在 TL_CHARS 里
      for (const charName of Object.keys(charsObj)) {
        check(!!TL_CHARS[charName], 'TL_RES.chars 的角色不在 TL_CHARS：' + charName);
      }
      // P3 Wave2：兹白 radiance 必须是 [[3,100,0]]（resIdx=3 追加在既有 0/1/2 之后；max 100 / init 0 来自
      // gcsim zibai/skill.go:29 maxRadiance 与 char.radiance 零值），中文名“时隙浮光”。
      check(TL_RES.names && TL_RES.names[3] === 'radiance', 'TL_RES.names[3] 必须是 radiance（实际 ' + (TL_RES.names && TL_RES.names[3]) + '）');
      check(deepEq(charsObj && charsObj['兹白'], [[3, 100, 0]]),
        "TL_RES.chars['兹白'] 必须是 [[3,100,0]]（实际 " + JSON.stringify(charsObj && charsObj['兹白']) + '）');
    }
  }
}

// ---------- 3c. v0.22：延迟效果自动规则（effect_owners.csv）与人工名单（timeline_late_effects.json）----------
const LATE_EFFECTS_PATH = path.join(ROOT, 'tools', 'timeline_late_effects.json');
const lateDocForRule = (() => {
  try { return JSON.parse(fs.readFileSync(LATE_EFFECTS_PATH, 'utf8')); } catch (e) { fail('延迟效果人工名单 JSON 解析失败：' + e.message); return null; }
})();
const manualAllowKeys = new Map();   // lateKey -> entry
for (const e of ((lateDocForRule && lateDocForRule.entries) || [])) {
  if (!e || !e.gk || !e.action || !e.key) continue;
  manualAllowKeys.set(e.gk + '\u0000' + e.action + '\u0000' + (Number(e.ni) | 0) + '\u0000' + e.key, e);
}
// v0.23 / 规格 §7（D7）：efp 行级前提白名单（与生成器 EFFECT_ROW_PRE_KEYS 同口径；首期只 yanfei-seal）。
// 白名单内 raw key 的 efp 门控由 effect_owners.csv 的 preconditions_json 逐行决定（不再 key 级整条限制）。
const EFP_ROW_PRE_KEYS = new Set(['yanfei-seal']);
// v0.26 / Q109：规则驱动剔除的 effect 行（与 gen_timeline_data.mjs 的 RULE_DRIVEN_EF_OMIT 同口径）。
// 茜特菈莉 opal-fire-state 由 core 规则驱动（tryEnterOpalFireState）；数据 ef/efp 与 effect_owners 自动 late 统计剔除。
const RULE_DRIVEN_EF_OMIT = [
  { gk: 'citlali', raw: 'opal-fire-state', src: 'citlali/skill.go:107-122（tryEnterOpalFireState）' },
  { gk: 'wanderer', raw: 'wanderer-a4', src: 'wanderer/asc.go:29-56（makeA4CB）；wanderer/skill.go:100-108（退出清理/重置概率）' },
  { gk: 'prune', raw: 'prune-skill-recast-window', src: 'prune/skill.go:75-113（OnSwirl* → skillConvertEle/window）' },
];
const RULE_DRIVEN_EF_OMIT_SET = new Set(RULE_DRIVEN_EF_OMIT.map((o) => String(o.gk) + '\u0000' + String(o.raw)));
function ruleDrivenEfOmitOf(gk, raw) {
  return RULE_DRIVEN_EF_OMIT_SET.has(String(gk || '') + '\u0000' + String(raw || ''));
}
function sameRuleMap(a, b) {
  const canon = (o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]]));
  return canon(a) === canon(b);
}
const ownersRule = (() => {
  const stat = {
    ok: false, rows: 0, byRelation: { world: 0, artifact: 0, conditional: 0 },
    delayedByRelation: { world: 0, artifact: 0, conditional: 0 },
    auto: new Map(), cond: new Map(), delayedRel: new Map(),
    // v0.23 / §7：efp 行级前提（行键 -> efp 元组）与源行/丢弃统计
    rowPre: new Map(), rowPreRows: 0, rowPreDeferred: [],
  };
  const gcsimDir = String((TL_META.sources && TL_META.sources.gcsim) || '');
  const candidates = [path.join(gcsimDir, 'data', 'effect_owners.csv'), path.join(gcsimDir, 'effect_owners.csv')];
  const p = candidates.find((x) => fs.existsSync(x));
  if (!p) return stat;
  stat.ok = true;
  for (const r of parseCsvText(fs.readFileSync(p, 'utf8'))) {
    const gk = String(r.character || '');
    const action = String(r.action || '');
    const raw = String(r.raw_key || '');
    if (!gk || !action || !raw) continue;
    // v0.26 / Q109：规则驱动剔除行不计入自动规则统计（与 gen 的 OWNERS 统计同口径）。
    if (ruleDrivenEfOmitOf(gk, raw)) { stat.ruleDrivenOmit = (stat.ruleDrivenOmit || 0) + 1; continue; }
    const ni = Number(r.normal_index) | 0;
    const lk = gk + '\u0000' + action + '\u0000' + ni + '\u0000' + raw;
    const rel = String(r.relation || '');
    const kind = String(r.kind || '');
    const delayed = String(r.delayed || '') === '1';
    stat.rows++;
    if (stat.byRelation[rel] !== undefined) stat.byRelation[rel]++;
    // v0.23 / §7：efp 行级前提索引（白名单 raw key；行键与 gen 的 fxRowPreKey 同口径）
    if (EFP_ROW_PRE_KEYS.has(raw)) {
      stat.rowPreRows++;
      const txt = String(r.preconditions_json || '').trim();
      if (txt) {
        const key = [gk, action, String(r.params || ''), ni, Number(r.start_delay) | 0].join('|');
        let j = null;
        try { j = JSON.parse(txt); } catch (e) {
          stat.rowPreDeferred.push(gk + '/' + raw + '：preconditions_json 解析失败（' + e.message + '）');
        }
        const tuples = j ? rowPreTuplesForCheck(gk, raw, j, stat.rowPreDeferred) : null;
        if (tuples) {
          const cur = stat.rowPre.get(key) || [];
          const seen = new Set(cur.map((x) => x.join('|')));
          for (const t of tuples) { const k = t.join('|'); if (seen.has(k)) continue; seen.add(k); cur.push(t); }
          stat.rowPre.set(key, cur);
        }
      }
    }
    if (!delayed) continue;
    if (stat.delayedByRelation[rel] !== undefined) stat.delayedByRelation[rel]++;
    const start = Number(r.start_delay) | 0;
    if (!stat.delayedRel.has(lk)) stat.delayedRel.set(lk, new Map());
    const byStart = stat.delayedRel.get(lk);
    if (!byStart.has(start)) byStart.set(start, new Set());
    byStart.get(start).add(rel);
    if (rel === 'world' && kind !== 'icd') {
      if (!stat.auto.has(lk)) stat.auto.set(lk, { rows: 0, starts: new Set(), chars: new Set(), variants: new Set() });
      const a = stat.auto.get(lk);
      a.rows++; a.starts.add(start); a.chars.add(gk); a.variants.add(gk + '|' + action + '|' + ni);
    } else if (rel === 'conditional' && kind !== 'icd') {
      if (!stat.cond.has(lk)) stat.cond.set(lk, { rows: 0, starts: new Set(), requires: new Set() });
      const c = stat.cond.get(lk);
      c.rows++; c.starts.add(start);
      for (const m of String(r.preconditions || '').matchAll(/requires\s+([A-Za-z0-9_\-:'. ]+)/g)) c.requires.add(m[1].trim());
    }
  }
  return stat;
})();
/** conditional 前置状态 -> TL_STATUS_KEYS 下标（与生成器 existingStatusIdx 同口径） */
function condStatusIdx(gk, raw) {
  const pref = gk + '::' + raw;
  if (TL_STATUSES[pref]) return TL_STATUS_KEYS.indexOf(pref);
  if (TL_STATUSES[raw]) return TL_STATUS_KEYS.indexOf(raw);
  return -1;
}
/** v0.23 / §7：preconditions_json → efp 元组（与生成器 fxRowPreTuples 同口径）。
 *  外层数组是 AND；组 op 只支持 all；只接受正向 status 前提（其余整行丢弃并计入 deferred）。 */
function rowPreTuplesForCheck(gk, raw, j, deferred) {
  const groups = Array.isArray(j) ? j : (j && typeof j === 'object' ? [j] : null);
  if (!groups || !groups.length) { deferred.push(gk + '/' + raw + '：preconditions_json 结构不支持（空/非对象）'); return null; }
  const own = condStatusIdx(gk, raw);
  const out = [];
  for (const g of groups) {
    if (!g || typeof g !== 'object') continue;
    const op = String(g.op || 'all');
    if (op !== 'all') { deferred.push(gk + '/' + raw + '：前提组合 op=' + op + '（只支持 AND/all）'); return null; }
    const items = Array.isArray(g.items) ? g.items : [g];
    for (const p of items) {
      if (!p || typeof p !== 'object') continue;
      if (p.type !== 'status' || p.active !== true || !p.key) {
        deferred.push(gk + '/' + raw + '：行级前提类型不支持（' + String(p.type || '?') +
          (p.active === false ? '/active:false' : '') + '）');
        return null;
      }
      const si = condStatusIdx(gk, String(p.key));
      if (si < 0) { deferred.push(gk + '/' + raw + '：行级前提状态 ' + p.key + ' 不在状态表'); return null; }
      if (si === own) continue;    // 自指（启发式噪声）
      out.push([0, si, 1]);
    }
  }
  const uniq = [];
  const seen = new Set();
  for (const x of out) { const k = x.join('|'); if (seen.has(k)) continue; seen.add(k); uniq.push(x); }
  return uniq.length ? uniq : null;
}
// v0.22 收尾：与生成器 EFP_BLOCKED 同口径（行级 requires 与源码不一致 → 整条删除，不标 conditional late）
const EFP_BLOCKED_CHECK = new Set(['cyno-a1']);

// ---------- 3d. v0.22 / Q80：TL_STATUS_RULE_DATA（effect_conditions 数据化的状态规则）结构校验 ----------
{
  const ALLOWED_RULE_FIELDS = new Set(['id', 'match', 'byChar', 'maxFrames', 'consMaxFrames', 'maxFramesByHold',
    'consMaxFramesByHold', 'maxFramesFromNS', 'fallbackMaxFrames', 'removeOnSwitch', 'removeOnSkillRecast',
    'endOnResourceZero', 'switchForbidden', 'category', 'displayName', 'src', 'manual']);
  const CAT_SET = new Set(['护盾', '召唤物', '岩造物', '夜魂加持', 'A', 'E', 'Q', 'T4', 'T5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', '其他']);
  function checkRuleSub(tag, s) {
    const checkSub = (v) => {
      if (!v || typeof v !== 'object') { fail(tag + ' 子规则不是对象'); return; }
      for (const f of Object.keys(v)) if (!ALLOWED_RULE_FIELDS.has(f)) fail(tag + ' 未知子字段：' + f);
      if (v.maxFrames !== undefined && (!isInt(v.maxFrames) || v.maxFrames <= 0)) fail(tag + ' maxFrames 非法：' + v.maxFrames);
      if (v.consMaxFrames !== undefined) {
        if (!v.consMaxFrames || typeof v.consMaxFrames !== 'object') fail(tag + ' consMaxFrames 不是对象');
        else for (const [lv, fr] of Object.entries(v.consMaxFrames)) {
          if (!isInt(Number(lv)) || Number(lv) < 1 || Number(lv) > 6) fail(tag + ' consMaxFrames 命座等级非法：' + lv);
          if (!isInt(fr) || fr <= 0) fail(tag + ' consMaxFrames 帧数非法：' + fr);
        }
      }
      if (v.maxFramesByHold !== undefined) {
        if (!v.maxFramesByHold || typeof v.maxFramesByHold !== 'object') fail(tag + ' maxFramesByHold 不是对象');
        else for (const [h, fr] of Object.entries(v.maxFramesByHold)) {
          if (!['0', '1', '2'].includes(String(h))) fail(tag + ' maxFramesByHold 档位非法：' + h);
          if (!isInt(fr) || fr <= 0) fail(tag + ' maxFramesByHold 帧数非法：' + fr);
        }
      }
      if (v.consMaxFramesByHold !== undefined) {
        if (!v.consMaxFramesByHold || typeof v.consMaxFramesByHold !== 'object') fail(tag + ' consMaxFramesByHold 不是对象');
      }
      if (v.maxFramesFromNS !== undefined && typeof v.maxFramesFromNS !== 'boolean') fail(tag + ' maxFramesFromNS 非布尔');
      if (v.fallbackMaxFrames !== undefined && (!isInt(v.fallbackMaxFrames) || v.fallbackMaxFrames <= 0)) fail(tag + ' fallbackMaxFrames 非法');
      if (v.removeOnSwitch !== undefined && typeof v.removeOnSwitch !== 'boolean') fail(tag + ' removeOnSwitch 非布尔');
      if (v.removeOnSkillRecast !== undefined && typeof v.removeOnSkillRecast !== 'boolean') fail(tag + ' removeOnSkillRecast 非布尔');
      if (v.endOnResourceZero !== undefined && !RES_NAMES.includes(v.endOnResourceZero)) fail(tag + ' endOnResourceZero 非已建模资源：' + v.endOnResourceZero);
      if (v.switchForbidden !== undefined && typeof v.switchForbidden !== 'boolean') fail(tag + ' switchForbidden 非布尔');
      if (v.category !== undefined && !CAT_SET.has(v.category)) fail(tag + ' category 非法：' + v.category);
      if (v.displayName !== undefined && (typeof v.displayName !== 'string' || !v.displayName)) fail(tag + ' displayName 非法');
      if (v.src !== undefined && typeof v.src !== 'string') fail(tag + ' src 非字符串');
    };
    if (!s || typeof s !== 'object') { fail(tag + ' 规则不是对象'); return; }
    for (const f of Object.keys(s)) if (!ALLOWED_RULE_FIELDS.has(f)) fail(tag + ' 未知字段：' + f);
    if (!s.id || typeof s.id !== 'string') fail(tag + ' 缺 id');
    if (!s.match || typeof s.match !== 'object') { fail(tag + ' 缺 match'); return; }
    if (s.match.type !== 'regex' && s.match.type !== 'key') fail(tag + ' match.type 只允许 regex/key：' + s.match.type);
    if (typeof s.match.value !== 'string' || !s.match.value) fail(tag + ' match.value 非字符串');
    let re = null;
    if (s.match.type === 'regex') {
      try { re = new RegExp(s.match.value); } catch (err) { fail(tag + ' match.value 不是合法正则：' + s.match.value); }
      // 规则必须至少命中一个现有状态键
      if (re && !TL_STATUS_KEYS.some((k) => re.test(k))) fail(tag + ' 规则未命中任何现有状态键：' + s.match.value);
    }
    if (s.byChar !== undefined) {
      if (!s.byChar || typeof s.byChar !== 'object') { fail(tag + ' byChar 不是对象'); return; }
      const charsInRule = Object.keys(s.byChar);
      for (const en of charsInRule) {
        if (!TL_CHARS[en]) fail(tag + ' byChar 角色不在 TL_CHARS：' + en);
        checkSub(s.byChar[en]);
      }
    } else {
      checkSub(s);
    }
  }
  check(Array.isArray(TL_STATUS_RULE_DATA), 'TL_STATUS_RULE_DATA 不是数组（v0.22 effect_conditions 数据化）');
  if (Array.isArray(TL_STATUS_RULE_DATA)) {
    const ids = new Set();
    let subs = 0;
    const byField = {};
    for (const r of TL_STATUS_RULE_DATA) {
      if (!r || typeof r !== 'object') { fail('TL_STATUS_RULE_DATA 条目不是对象'); continue; }
      if (ids.has(r.id)) fail('TL_STATUS_RULE_DATA id 重复：' + r.id);
      ids.add(r.id);
      checkRuleSub('TL_STATUS_RULE_DATA[' + String(r.id) + ']', r);
      const at = r.byChar ? Object.keys(r.byChar).length : 1;
      subs += at;
      const subsList = r.byChar ? Object.values(r.byChar) : [r];
      for (const s of subsList) for (const f of Object.keys(s)) byField[f] = (byField[f] || 0) + 1;
    }
    const sr = TL_META.stats.statusRules;
    check(sr && typeof sr === 'object', 'TL_META.stats.statusRules 缺失（v0.22 规则数据化统计）');
    if (sr && typeof sr === 'object') {
      check(sr.total === TL_STATUS_RULE_DATA.length, 'stats.statusRules.total 与数据不一致：' + sr.total + ' vs ' + TL_STATUS_RULE_DATA.length);
      check(sr.subs === subs, 'stats.statusRules.subs 与数据不一致：' + sr.subs + ' vs ' + subs);
      check(deepEq(sr.byField, byField), 'stats.statusRules.byField 与数据不一致：' + JSON.stringify(sr.byField) + ' vs ' + JSON.stringify(byField));
      check(Array.isArray(sr.manual), 'stats.statusRules.manual 应为数组');
      check(Array.isArray(sr.missing), 'stats.statusRules.missing 应为数组');
      check(sr.missing.length === 0, 'stats.statusRules.missing 非空（人工规则未命中）：' + JSON.stringify(sr.missing));
      check(Array.isArray(sr.coreDiff), 'stats.statusRules.coreDiff 应为数组');
      for (const d of (sr.coreDiff || [])) {
        check(d && typeof d.key === 'string', 'statusRules.coreDiff 条目缺 key');
        check(d && (d.diffs || d.note), 'statusRules.coreDiff 条目缺 diffs/note：' + JSON.stringify(d).slice(0, 120));
      }
      // 与 core v0.21 手写规则的差异必须是“有意新增/修正”：只允许 endOnResourceZero（夜魂资源建模后新增）
      // 与 removeOnSwitch（v0.24 / Q101 启用 v3.5 switch_remove 换人移除修正）这类显式字段差异；
      // 出现其它字段差异说明数据化语义漂移。
      const allowedDiffFields = new Set(['endOnResourceZero', 'removeOnSwitch']);
      for (const d of (sr.coreDiff || [])) {
        if (!d.diffs) continue;
        for (const f of Object.keys(d.diffs)) {
          if (!allowedDiffFields.has(f)) fail('statusRules.coreDiff 出现未预期字段差异：' + d.key + ' / ' + f + ' = ' + JSON.stringify(d.diffs[f]));
        }
      }
      // v0.24 / Q101：v3.5 换人移除修正（switch_remove）全部启用——
      // 仅 removeOnSwitch 的子规则不再进 skippedFields，且 stats.statusRules.switchRemove 必须与数据自洽。
      check(Array.isArray(sr.skippedFields), 'stats.statusRules.skippedFields 应为数组');
      for (const f of (Array.isArray(sr.skippedFields) ? sr.skippedFields : [])) {
        check(!/removeOnSwitch-only/.test(String(f)), 'v0.24 / Q101：skippedFields 仍含“仅 switch_remove 未启用”项：' + f);
      }
      let swRules = 0, swSubs = 0, swOnly = 0;
      // “其它行为字段”：出现任意一个就不再是“仅 switch_remove”子规则（id/match/category/displayName/src 是元信息）。
      const SW_BEHAVIOR_FIELDS = ['maxFrames', 'consMaxFrames', 'maxFramesByHold', 'consMaxFramesByHold', 'maxFramesFromNS',
        'fallbackMaxFrames', 'removeOnSkillRecast', 'endOnResourceZero', 'switchForbidden'];
      for (const r of TL_STATUS_RULE_DATA) {
        const list = r.byChar ? Object.entries(r.byChar) : [['', r]];
        let has = false;
        for (const [, s] of list) {
          if (!s || !s.removeOnSwitch) continue;
          has = true;
          swSubs++;
          // “仅 switch_remove” = 除 removeOnSwitch / 元信息外没有其它行为字段（v0.23 会 deferred 的子规则）
          const hasOtherBehavior = SW_BEHAVIOR_FIELDS.some((f) => s[f] !== undefined && s[f] !== false);
          if (!hasOtherBehavior) swOnly++;
        }
        if (has) swRules++;
      }
      const sw = sr.switchRemove;
      check(sw && typeof sw === 'object', 'stats.statusRules.switchRemove 缺失（v0.24 / Q101 换人移除修正对账）');
      if (sw && typeof sw === 'object') {
        check(sw.rules === swRules, 'stats.statusRules.switchRemove.rules 与数据不一致：' + sw.rules + ' vs ' + swRules);
        check(sw.subs === swSubs, 'stats.statusRules.switchRemove.subs 与数据不一致：' + sw.subs + ' vs ' + swSubs);
        check(sw.onlySubs === swOnly, 'stats.statusRules.switchRemove.onlySubs 与数据不一致：' + sw.onlySubs + ' vs ' + swOnly);
        check(sw.previouslyDeferred === swOnly, 'stats.statusRules.switchRemove.previouslyDeferred 与数据不一致：' +
          sw.previouslyDeferred + ' vs ' + swOnly);
        check(swOnly > 0, 'v0.24 / Q101：未发现“仅 switch_remove”规则（v3.5 换人移除修正未启用）');
        check(Array.isArray(sw.onlyKeys), 'stats.statusRules.switchRemove.onlyKeys 应为数组');
        check(Array.isArray(sw.onlyKeys) && sw.onlyKeys.length === swOnly,
          'stats.statusRules.switchRemove.onlyKeys 条数应等于仅 switch_remove 子规则数：' +
          (Array.isArray(sw.onlyKeys) ? sw.onlyKeys.length : '非数组') + ' vs ' + swOnly);
        for (const k of (Array.isArray(sw.onlyKeys) ? sw.onlyKeys : [])) {
          check(TL_STATUS_KEYS.includes(k), 'switchRemove.onlyKeys 含未知状态键：' + k);
        }
        ok.push('换人移除修正（v0.24 / Q101）：switch_remove 启用 ' + swRules + ' 规则 / ' + swSubs + ' 子规则' +
          '（仅 removeOnSwitch ' + swOnly + ' 条 = 原 v0.23 deferred，已全部启用；skippedFields 剩 ' +
          (Array.isArray(sr.skippedFields) ? sr.skippedFields.length : '?') + ' 条）');
      }
      ok.push('状态规则数据化（v0.22 / Q101）：TL_STATUS_RULE_DATA ' + TL_STATUS_RULE_DATA.length + ' 规则 / ' + subs + ' 子规则；与 core 基线差异 ' +
        (sr.coreDiff || []).length + ' 条（endOnResourceZero / removeOnSwitch 机制修正）');
    }
  }
}

// ---------- 3e. v0.25 / 规格 §8：TL_STATUS_END_ACTION（end_with_status 白名单）+ refreshOnSkillRecast 登记对账 ----------
{
  const END_ACTION_FAMILIES = new Set(['attack', 'charge', 'aim', 'skill', 'burst', 'jump', 'dash', 'walk', 'low_plunge', 'high_plunge']);
  const gkToEditor = {};
  for (const [nm, ch] of Object.entries(TL_CHARS || {})) {
    if (ch && ch.gk && !Object.prototype.hasOwnProperty.call(gkToEditor, ch.gk)) gkToEditor[ch.gk] = nm;
  }
  const gkOfKey = (k) => {
    const s = String(k || '');
    let best = '';
    for (const g of Object.keys(gkToEditor)) {
      if (s.startsWith(g + '::') && g.length > best.length) best = g;
    }
    return best;
  };
  const ruleSubFor = (key, c) => {
    for (const r of TL_STATUS_RULE_DATA) {
      let hit = false;
      if (r.match && r.match.type === 'regex') { try { hit = new RegExp(r.match.value).test(key); } catch (e) { hit = false; } }
      else if (r.match && r.match.type === 'key') hit = r.match.value === key;
      if (!hit) continue;
      if (!r.byChar) return r;
      if (Object.prototype.hasOwnProperty.call(r.byChar, c)) return Object.assign({}, r, r.byChar[c]);
    }
    return null;
  };
  const endStat = (TL_META.stats && TL_META.stats.statusEndAction) || null;
  const sr = (TL_META.stats && TL_META.stats.statusRules) || null;

  // ---- 3e.1 TL_STATUS_END_ACTION 结构 ----
  check(Array.isArray(TL_STATUS_END_ACTION), 'TL_STATUS_END_ACTION 缺失/不是数组（v0.25 / §8 end_with_status 白名单；请重新运行 node tools/gen_timeline_data.mjs）');
  const endArr = Array.isArray(TL_STATUS_END_ACTION) ? TL_STATUS_END_ACTION : [];
  const endIds = new Set();
  // v0.26 触发条件审计：人工补充行（STATUS_END_ACTION_OVERRIDES）单独登记在 stats.statusEndAction.manualOverrides，
  // 不参与 emitted/whitelist/源数据对账；3e.2 校验其与表一致，3e.3 跳过其源对账。
  const endManual = Array.isArray(endStat && endStat.manualOverrides) ? endStat.manualOverrides.map(String) : [];
  const endManualSet = new Set(endManual);
  for (const r of endArr) {
    if (!r || typeof r !== 'object') { fail('TL_STATUS_END_ACTION 条目不是对象'); continue; }
    const tag = 'TL_STATUS_END_ACTION[' + r.c + ':' + r.target + ']';
    for (const k of Object.keys(r)) {
      if (['c', 'target', 'acts', 'src', 'unless'].indexOf(k) < 0) fail(tag + ' 含未定义字段：' + k);
    }
    check(typeof r.c === 'string' && !!r.c, tag + ' 缺 c（编辑器角色名）');
    check(!!TL_CHARS[r.c], tag + ' 的 c 不在 TL_CHARS：' + r.c);
    check(typeof r.target === 'string' && TL_STATUS_KEYS.includes(r.target), tag + ' 的 target 不在 TL_STATUS_KEYS：' + r.target);
    check(Array.isArray(r.acts) && r.acts.length > 0, tag + ' 的 acts 应为非空数组');
    if (Array.isArray(r.acts)) {
      const seenA = new Set();
      for (const a of r.acts) {
        check(END_ACTION_FAMILIES.has(a), tag + ' 的 acts 含未知动作族：' + a);
        if (seenA.has(a)) fail(tag + ' 的 acts 重复：' + a);
        seenA.add(a);
      }
      check(deepEq(r.acts, [...r.acts].sort()), tag + ' 的 acts 未排序（生成器应去重排序）');
    }
    check(typeof r.src === 'string' && /^[\w./-]+:\d+/.test(r.src), tag + ' 的 src 应为 file:line：' + r.src);
    if (r.unless !== undefined) {
      check(Array.isArray(r.unless) && r.unless.length > 0, tag + ' 的 unless 应为非空数组');
      if (Array.isArray(r.unless)) {
        for (const k of r.unless) check(TL_STATUS_KEYS.includes(k), tag + ' 的 unless 含未知状态键：' + k);
        check(deepEq(r.unless, [...r.unless].sort()), tag + ' 的 unless 未排序');
      }
    }
    const id = r.c + '\u0000' + r.target + '\u0000' + (Array.isArray(r.acts) ? r.acts.join(',') : '');
    check(!endIds.has(id), 'TL_STATUS_END_ACTION 重复行：' + r.c + ':' + r.target);
    endIds.add(id);
  }

  // ---- 3e.2 stats.statusEndAction 自洽 ----
  check(endStat && typeof endStat === 'object', 'stats.statusEndAction 缺失（v0.25 / §8 对账）');
  if (endStat && typeof endStat === 'object') {
    const byChar = {};
    for (const r of endArr) byChar[r.c] = (byChar[r.c] || 0) + 1;
    const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    // v0.26 触发条件审计：人工补充行（STATUS_END_ACTION_OVERRIDES）单独登记在 manualOverrides，不参与 emitted/whitelist 对账
    check(endManual.length === new Set(endManual).size, 'statusEndAction.manualOverrides 含重复项');
    for (const id of endManual) {
      check(endArr.some((r) => r.c + ':' + r.target === id), 'statusEndAction.manualOverrides 含未写入 TL_STATUS_END_ACTION 的人工行：' + id);
    }
    check(endStat.emitted === endArr.length - endManual.length,
      'statusEndAction.emitted 与表长不一致：' + endStat.emitted + ' vs ' + (endArr.length - endManual.length) + '（表长 ' + endArr.length + ' - 人工 ' + endManual.length + '）');
    check(deepEq(endStat.byChar, sortObj(byChar)), 'statusEndAction.byChar 与表不一致：' + JSON.stringify(endStat.byChar));
    check(Array.isArray(endStat.whitelist) && endStat.whitelist.length === endStat.emitted, 'statusEndAction.whitelist 条数应等于 emitted');
    check(Array.isArray(endStat.excludedCrossTarget), 'statusEndAction.excludedCrossTarget 应为数组');
    check(Array.isArray(endStat.unmappedKeys), 'statusEndAction.unmappedKeys 应为数组');
    check(Array.isArray(endStat.whitelistUnmatched), 'statusEndAction.whitelistUnmatched 应为数组');
    check(endStat.unmapped === 0, 'statusEndAction.unmapped 应为 0（全部 target_key 可映射）：' + JSON.stringify(endStat.unmappedKeys));
    check(Array.isArray(endStat.whitelistUnmatched) && endStat.whitelistUnmatched.length === 0,
      'statusEndAction.whitelistUnmatched 应为空：' + JSON.stringify(endStat.whitelistUnmatched));
    check(endStat.raw === endStat.mapped + endStat.unmapped + endStat.eventSkipped,
      'statusEndAction 对账：raw(' + endStat.raw + ') ≠ mapped(' + endStat.mapped + ') + unmapped(' + endStat.unmapped + ') + eventSkipped(' + endStat.eventSkipped + ')');
    const exN = Array.isArray(endStat.excludedCrossTarget) ? endStat.excludedCrossTarget.length : -1;
    // v0.27 / §8 扩展：同键多源行（charlotte press/hold 各 2 行、varesa follow-up 2 行）去重只落 1 行 → deduped 单独对账。
    const dedupN = isInt(endStat.deduped) ? endStat.deduped : 0;
    check(endStat.mapped === endStat.emitted + dedupN + exN + endStat.notWhitelisted,
      'statusEndAction 对账：mapped(' + endStat.mapped + ') ≠ emitted(' + endStat.emitted + ') + deduped(' + dedupN + ') + excludedCrossTarget(' + exN + ') + notWhitelisted(' + endStat.notWhitelisted + ')');
    ok.push('end_with_status 白名单（v0.25 / §8；v0.27 扩展）：raw ' + endStat.raw + ' / mapped ' + endStat.mapped + ' / emitted ' + endStat.emitted +
      ' / deduped ' + dedupN +
      ' / eventSkipped ' + endStat.eventSkipped + ' / unmapped ' + endStat.unmapped + ' / excludedCrossTarget ' + exN +
      ' / notWhitelisted ' + endStat.notWhitelisted + '；' +
      (endArr.map((r) => r.c + ':' + r.target + '←' + r.acts.join('/') + (r.unless ? '（unless ' + r.unless.join('/') + '）' : '')).join('、') || '空'));
  }

  // ---- 3e.3 源数据对账（effect_conditions.json 可读时）----
  let endEc = null, endEcPath = '';
  {
    const gdir = (TL_META.sources && String(TL_META.sources.gcsim || '')) || '';
    const cands = [];
    if (gdir) cands.push(path.join(gdir, 'data', 'effect_conditions.json'));
    cands.push(path.join(ROOT, '..', 'gcsim-extract', 'data', 'effect_conditions.json'));
    for (const p of cands) { if (fs.existsSync(p)) { endEcPath = p; break; } }
    if (endEcPath) {
      try { endEc = JSON.parse(fs.readFileSync(endEcPath, 'utf8')); }
      catch (e) { warn('effect_conditions.json 解析失败（跳过 end_with_status / recast 源数据对账）：' + e.message); }
    } else {
      warn('未找到 gcsim-extract/data/effect_conditions.json（跳过 end_with_status / recast 源数据对账，仅做表内自洽校验）');
    }
  }
  const srcOfEc = (ec) => String(ec.source || ((ec.file || '') ? ec.file + ':' + ec.line : ''));
  if (endEc && endStat) {
    const rows = [];
    let raw = 0, eventN = 0, mappedN = 0, unmappedN = 0;
    for (const [gk, statuses] of Object.entries(endEc)) {
      for (const [rawKey, c] of Object.entries(statuses || {})) {
        for (const ec of ((c && c.end_conditions) || [])) {
          if (!ec || ec.reason !== 'end_with_status') continue;
          raw++;
          const tk = (ec.target_key === null || ec.target_key === undefined) ? '' : String(ec.target_key);
          if (!tk || ec.trigger_event || ec.target_basis === 'event') { eventN++; continue; }
          // 与 gen existingStatusIdx 同口径：raw 键或 gk::raw 任一在 TL_STATUS_KEYS；且角色有编辑器名
          const keyOk = TL_STATUS_KEYS.includes(tk) || TL_STATUS_KEYS.includes(gk + '::' + tk);
          if (!keyOk || !gkToEditor[gk]) { unmappedN++; continue; }
          mappedN++;
          rows.push({ gk, raw: rawKey, tk, ec, c: gkToEditor[gk] });
        }
      }
    }
    check(endStat.raw === raw, 'statusEndAction.raw 与 effect_conditions 复算不一致：' + endStat.raw + ' vs ' + raw);
    check(endStat.eventSkipped === eventN, 'statusEndAction.eventSkipped 与复算不一致：' + endStat.eventSkipped + ' vs ' + eventN);
    check(endStat.mapped === mappedN, 'statusEndAction.mapped 与复算不一致：' + endStat.mapped + ' vs ' + mappedN);
    check(endStat.unmapped === unmappedN, 'statusEndAction.unmapped 与复算不一致：' + endStat.unmapped + ' vs ' + unmappedN);
    // 白名单逐行核对：对应源数据行的 target_key=target、src 一致、acts ⊆ owner_abilities（可收窄不可新增）、必须来自 self_guard 自目标行
    const emittedSet = new Set();
    let endManualChecked = 0;
    for (const r of endArr) {
      // 人工补充行：不走 effect_conditions 源对账（其源码依据在 gen 的 STATUS_END_ACTION_OVERRIDES 注释里）；已在上方校验写入
      if (endManualSet.has(r.c + ':' + r.target)) { endManualChecked++; continue; }
      const cand = rows.filter((x) => x.c === r.c && x.tk === r.target && srcOfEc(x.ec) === String(r.src));
      check(cand.length >= 1, 'TL_STATUS_END_ACTION 行在 effect_conditions 中找不到对应 end_with_status（c/target/src）：' + r.c + ':' + r.target + ' @ ' + r.src);
      if (!cand.length) continue;
      const selfCand = cand.find((x) => String(x.ec.target_basis || '') === 'self_guard' && x.tk === x.raw);
      check(!!selfCand, '白名单行 ' + r.c + ':' + r.target + ' @ ' + r.src + ' 不是 self_guard 自目标行（跨状态行 target_key 非删除目标，不得落地）');
      const src = selfCand || cand[0];
      const key = src.gk + '|' + src.raw + '|' + src.tk;
      emittedSet.add(key);
      const ownerAb = [...new Set((Array.isArray(src.ec.owner_abilities) ? src.ec.owner_abilities : []).map(String).filter(Boolean))].sort();
      const badActs = (r.acts || []).filter((a) => ownerAb.indexOf(a) < 0);
      check(badActs.length === 0, '白名单 ' + key + ' 的 acts 不是数据 owner_abilities 的子集：[' + badActs.join(',') +
        ']（owner_abilities=' + ownerAb.join(',') + '）');
      // 白名单只允许收窄 acts（子集）；若收窄须与源数据不同时记录可见性在 stats 里，这里只验子集。
    }
    const wl = Array.isArray(endStat.whitelist) ? endStat.whitelist : [];
    for (const k of wl) check(emittedSet.has(k), 'statusEndAction.whitelist 含未写入 TL_STATUS_END_ACTION 的键：' + k);
    check(wl.length === emittedSet.size, 'statusEndAction.whitelist 与发射行数不一致：' + wl.length + ' vs ' + emittedSet.size);
    check(emittedSet.size === endStat.emitted, 'statusEndAction.emitted 与源数据白名单发射行数不一致：' + endStat.emitted + ' vs ' + emittedSet.size);
    check(endManualChecked === endManual.length, 'statusEndAction.manualOverrides 与表内人工行不一致：' + endManualChecked + ' vs ' + endManual.length);
    // 跨状态行（guard_other / curated：target_basis≠self_guard 或 target_key≠raw）不得发射；excludedCrossTarget 应与复算一致
    const crossAll = rows.filter((r) => String(r.ec.target_basis || '') !== 'self_guard' || r.tk !== r.raw);
    const crossKey = (r) => r.gk + '|' + r.raw + '|' + r.tk;
    for (const r of crossAll) check(!emittedSet.has(crossKey(r)), '跨状态行被写入白名单（target_key 非删除目标，会误删）：' + crossKey(r));
    const crossExcluded = crossAll.map(crossKey).filter((k) => !emittedSet.has(k)).sort();
    check(deepEq(endStat.excludedCrossTarget, crossExcluded), 'statusEndAction.excludedCrossTarget 与复算不一致：' +
      JSON.stringify(endStat.excludedCrossTarget) + ' vs ' + JSON.stringify(crossExcluded));
    ok.push('end_with_status 源数据对账：effect_conditions 复算 raw ' + raw + ' / event ' + eventN + ' / mapped ' + mappedN +
      ' / unmapped ' + unmappedN + '；白名单 ' + wl.length + ' 行 target/src/self_guard/acts 子集/排除清单一致（跨状态行 ' + crossAll.length + ' 条均未发射）');
  }

  // ---- 3e.4 refreshOnSkillRecast 登记（recast='refresh' 只统计不改行为；recast='end' 已由 removeOnSkillRecast 表达）----
  check(sr && typeof sr === 'object', 'stats.statusRules 缺失（v0.25 recastRefresh 对账）');
  const rr = sr && sr.recastRefresh;
  const re = sr && sr.recastEnd;
  check(rr && typeof rr === 'object', 'stats.statusRules.recastRefresh 缺失（v0.25 / §8）');
  check(re && typeof re === 'object', 'stats.statusRules.recastEnd 缺失（v0.25 / §8 对账）');
  if (rr && typeof rr === 'object') {
    check(rr.raw === 3, 'recastRefresh.raw 应为 3（effect_conditions recast="refresh"：aetherpyro/citlali/luminepyro）：' + rr.raw);
    check(rr.mapped === 2, 'recastRefresh.mapped 应为 2（aether/lumine 同表「旅行者（火）」+ 茜特菈莉）：' + rr.mapped);
    check(Array.isArray(rr.keys) && rr.keys.length === rr.mapped, 'recastRefresh.keys 条数应等于 mapped');
    check(Array.isArray(rr.rawKeys) && rr.rawKeys.length === rr.raw, 'recastRefresh.rawKeys 条数应等于 raw');
    check(deepEq(rr.keys, ['citlali::nightsoul-blessing', 'luminepyro::nightsoul-blessing']), 'recastRefresh.keys 与数据不一致：' + JSON.stringify(rr.keys));
    check(deepEq(rr.rawKeys, ['aetherpyro::nightsoul-blessing', 'citlali::nightsoul-blessing', 'luminepyro::nightsoul-blessing']),
      'recastRefresh.rawKeys 与数据不一致：' + JSON.stringify(rr.rawKeys));
    const refByChar = {};
    for (const k of (Array.isArray(rr.keys) ? rr.keys : [])) {
      check(TL_STATUS_KEYS.includes(k), 'recastRefresh.keys 含未知状态键：' + k);
      const gk = gkOfKey(k);
      const cn = gk ? gkToEditor[gk] : '';
      const sub = cn ? ruleSubFor(k, cn) : null;
      check(!!sub, 'recast="refresh" 状态 ' + k + ' 应仍命中 NS 状态规则（由数据 StatusAdd 刷新）：规则缺失');
      check(!(sub && sub.removeOnSkillRecast), 'recast="refresh" 状态 ' + k + ' 不应生成 removeOnSkillRecast（refreshOnSkillRecast 只登记统计）');
      if (cn) refByChar[cn] = (refByChar[cn] || 0) + 1;
    }
    check(deepEq(rr.byChar, refByChar), 'recastRefresh.byChar 与 keys 不一致：' + JSON.stringify(rr.byChar));
    ok.push('refreshOnSkillRecast 登记（v0.25 / §8）：recast="refresh" raw ' + rr.raw + ' / mapped ' + rr.mapped +
      '（' + rr.keys.join('、') + '）→ 不生成 removeOnSkillRecast，由数据 StatusAdd 刷新表达；只登记统计');
  }
  if (re && typeof re === 'object') {
    check(re.raw === 4, 'recastEnd.raw 应为 4（恰斯卡/伊法/玛拉妮/希诺宁）：' + re.raw);
    check(re.mapped === 4, 'recastEnd.mapped 应为 4：' + re.mapped);
    check(Array.isArray(re.keys) && re.keys.length === 4, 'recastEnd.keys 应为 4 条');
    const endByChar = {};
    for (const k of (Array.isArray(re.keys) ? re.keys : [])) {
      check(TL_STATUS_KEYS.includes(k), 'recastEnd.keys 含未知状态键：' + k);
      const gk = gkOfKey(k);
      const cn = gk ? gkToEditor[gk] : '';
      const sub = cn ? ruleSubFor(k, cn) : null;
      check(!!(sub && sub.removeOnSkillRecast), 'recast="end" 状态 ' + k + ' 应生成 removeOnSkillRecast（数据 recast=end）');
      if (cn) endByChar[cn] = (endByChar[cn] || 0) + 1;
    }
    check(deepEq(re.byChar, endByChar), 'recastEnd.byChar 与 keys 不一致：' + JSON.stringify(re.byChar));
    ok.push('recast="end" 对账（v0.25 / §8）：raw ' + re.raw + ' / mapped ' + re.mapped + '（' + re.keys.join('、') + '）→ removeOnSkillRecast 已生成');
  }
  if (endEc) {
    const recRefresh = [], recEnd = [];
    for (const [gk, statuses] of Object.entries(endEc)) {
      for (const [rawKey, c] of Object.entries(statuses || {})) {
        const rc = c && c.recast;
        if (rc === 'refresh') recRefresh.push(gk + '::' + rawKey);
        else if (rc === 'end') recEnd.push(gk + '::' + rawKey);
      }
    }
    recRefresh.sort(); recEnd.sort();
    if (rr && typeof rr === 'object') {
      check(rr.raw === recRefresh.length, 'recastRefresh.raw 与 effect_conditions 复算不一致：' + rr.raw + ' vs ' + recRefresh.length);
      check(deepEq(rr.rawKeys, recRefresh), 'recastRefresh.rawKeys 与 effect_conditions 复算不一致：' + JSON.stringify(rr.rawKeys) + ' vs ' + JSON.stringify(recRefresh));
    }
    if (re && typeof re === 'object') {
      check(re.raw === recEnd.length, 'recastEnd.raw 与 effect_conditions 复算不一致：' + re.raw + ' vs ' + recEnd.length);
      check(deepEq(re.rawKeys, recEnd), 'recastEnd.rawKeys 与 effect_conditions 复算不一致：' + JSON.stringify(re.rawKeys) + ' vs ' + JSON.stringify(recEnd));
    }
    ok.push('recast 源数据对账：effect_conditions recast="refresh" ' + recRefresh.length + ' 条 / recast="end" ' + recEnd.length + ' 条与 stats 一致');
  }
}

// ---------- 4. 动作变体 ----------
let hmCount = 0, efCount = 0, efOffAxisCount = 0, cdCount = 0, enCount = 0, paCount = 0, scCount = 0;
// v0.20 / Q74：延迟效果（ef 第 7 元素 late=1）统计与白名单对账（C0 侧；命座差分在 §TL_CONS 里单独统计）
let efLateCount = 0;
const lateByKey = new Map();   // lateKey(gk\0action\0ni\0raw) -> { rows, starts:Set }
const lateChars = new Set();
const lateVariants = new Set();
const lateKeys = new Set();
// v0.22：延迟效果规则复算（人工 override ∪ effect_owners 自动规则 ∪ conditional 前提）
const lateRuleStat = {
  manual: 0, auto: 0, both: 0, autoOnly: 0, cond: 0, condUnmapped: 0,
  condKeys: new Set(), autoHitKeys: new Set(),
  skipped: { artifact: 0, conditional: 0, icd: 0, unmatchedStart: 0, unmatchedKey: 0 },
};
// P4c / §2.3 + P3 / §1.4：动作可用性门槛（pr）统计
const prStat = {
  variants: 0, energy: 0, forbid: 0, forbidStatuses: new Set(),
  resourceMin: 0, resourceConsumeAll: 0, resourceChars: new Set(),
};
// P3 / §1.6-2：特殊资源事件（sr）统计（与 TL_META.stats.resources 对账）
const srStat = { variants: 0, events: 0, chars: new Set() };
// P4c / §3.1：充能次数（cd 第 4 元素 charges）统计与跨变体一致性
let chargeVariantCount = 0;
const chargeVariantsByChar = new Set();
const chargeByCharSkill = new Map();   // 角色 -> Map(skill -> Set(charges))
for (let i = 0; i < TL_ACTIONS.length; i++) {
  const a = TL_ACTIONS[i];
  const tag = 'TL_ACTIONS[' + i + '](' + a.c + '/' + a.a + '/' + a.p + '/ni' + a.ni + ')';
  if (!TL_CHARS[a.c]) { fail(tag + ' 的 c 不在 TL_CHARS'); continue; }
  if (!ACTION_TYPES.has(a.a)) fail(tag + ' 的 a 非法：' + a.a);
  if (typeof a.p !== 'string' || (a.p !== '' && !/^(hold=\d+|short=1)$/.test(a.p))) fail(tag + ' 的 p 非法：' + a.p);
  if (typeof a.st !== 'string') fail(tag + ' 的 st 非字符串');
  if (!isInt(a.ni) || a.ni < 0) fail(tag + ' 的 ni 非法');
  if (!isInt(a.al) || a.al <= 0) fail(tag + ' 的 al 必须 >0（实际 ' + a.al + '）');
  if (!isInt(a.cq) || a.cq < 0) fail(tag + ' 的 cq 非法');
  if (a.cq > a.al) fail(tag + ' 的 cq(' + a.cq + ') > al(' + a.al + ')');
  if (!Array.isArray(a.f) || a.f.length !== 14) fail(tag + ' 的 f 长度不是 14');
  else if (!a.f.every((v) => isInt(v) && v >= 0)) fail(tag + ' 的 f 含非整数/负数');
  if (a.rf !== null && (!isInt(a.rf) || a.rf < 0)) fail(tag + ' 的 rf 非法：' + a.rf);
  if (![0, 1, 2].includes(a.air)) fail(tag + ' 的 air 非法：' + a.air);
  if (!Array.isArray(a.hm)) fail(tag + ' 的 hm 不是数组');
  else for (const h of a.hm) {
    hmCount++;
    if (!Array.isArray(h) || h.length !== 4) { fail(tag + ' 的 hm 条目不是 4 元组'); continue; }
    const [snap, dmg, ai, ei] = h;
    if (!isInt(snap) || snap < 0) fail(tag + ' 的 hm snapshot 非法：' + snap);
    if (!isInt(dmg) || dmg < 0) fail(tag + ' 的 hm damage 非法：' + dmg);
    if (dmg < snap) fail(tag + ' 的 hm damage < snapshot');
    if (!isInt(ai) || ai < 0 || ai >= TL_ABILITIES.length) fail(tag + ' 的 hm ability 下标越界');
    if (!isInt(ei) || ei < 0 || ei >= TL_ELEMENTS.length) fail(tag + ' 的 hm element 下标越界');
  }
  if (!Array.isArray(a.ef)) fail(tag + ' 的 ef 不是数组');
  else {
    // D7 回归：同一动作变体里不允许出现「status+start+duration+kind」完全相同的重复效果
    // （gcsim 把多个 status_contexts 的 effects 合并到一条记录里会制造重复；构建期已去重）
    const efSeen = new Set();
    for (let ei = 0; ei < a.ef.length; ei++) {
    const e = a.ef[ei];
    efCount++;
    // v0.13 / Q55：ef 允许 5 或 6 元组；第 6 元素 offAxis 必须是整数 0/1（省略=0）
    // v0.20 / Q74：ef 允许 7 元组，第 7 元素 late=1（世界级延迟效果；省略=0）
    if (!Array.isArray(e) || (e.length !== 5 && e.length !== 6 && e.length !== 7)) { fail(tag + ' 的 ef 条目不是 5/6/7 元组'); continue; }
    const [si, start, dur, ki, oi] = e;
    const offAxis = e.length > 5 ? e[5] : 0;
    if (e.length > 5 && (!isInt(offAxis) || (offAxis !== 0 && offAxis !== 1))) {
      fail(tag + ' 的 ef 第 6 元素 offAxis 必须是整数 0/1（实际 ' + JSON.stringify(e[5]) + '）');
    }
    if (e.length === 7 && e[6] !== 1) fail(tag + ' 的 ef 第 7 元素 late 只允许 1（实际 ' + JSON.stringify(e[6]) + '）');
    // v0.22：late 规则（人工 override ∪ effect_owners 自动规则 ∪ conditional+efp）逐行复算
    {
      const gk = TL_CHARS[a.c].gk;
      const uk = String(TL_STATUS_KEYS[si] || '');
      const raw = gk && uk.indexOf(gk + '::') === 0 ? uk.slice(gk.length + 2) : uk;
      const lk = gk + '\u0000' + a.a + '\u0000' + (a.ni | 0) + '\u0000' + raw;
      const isLate = e.length === 7;
      if (start > a.al) {
        const manualHit = manualAllowKeys.has(lk);
        const autoEnt = ownersRule.auto.get(lk);
        const autoHit = !!(autoEnt && autoEnt.starts.has(start));
        const condEnt = ownersRule.cond.get(lk);
        const condHit = !!(condEnt && condEnt.starts.has(start));
        const condIdx = [];
        if (condHit && !EFP_BLOCKED_CHECK.has(raw)) for (const req of condEnt.requires) { const idx = condStatusIdx(gk, req); if (idx >= 0) condIdx.push(idx); }
        const condOk = condIdx.length > 0;
        const expectLate = manualHit || autoHit || condOk;
        if (condHit && !manualHit && !autoHit && !condOk) lateRuleStat.condUnmapped++;
        if (isLate) {
          if (!expectLate) fail(tag + ' 的 ef late=1 既不在人工名单也不在 effect_owners 自动规则/conditional 前提：' + lk.replace(/\u0000/g, '|') + '@' + start);
          if (manualHit) lateRuleStat.manual++;
          if (autoHit) {
            lateRuleStat.auto++;
            lateRuleStat.autoHitKeys.add(lk);
            if (manualHit) lateRuleStat.both++; else lateRuleStat.autoOnly++;
          }
          if (!manualHit && !autoHit && condOk) {
            lateRuleStat.cond++;
            lateRuleStat.condKeys.add(lk);
            const efp = Array.isArray(a.efp) ? a.efp[ei] : null;
            if (!Array.isArray(efp)) fail(tag + ' 的 conditional late 行缺少 efp 前提：' + lk.replace(/\u0000/g, '|'));
            else for (const idx of condIdx) {
              if (!efp.some((c) => Array.isArray(c) && c[0] === 0 && c[1] === idx && c[2] === 1)) {
                fail(tag + ' 的 conditional late 行 efp 缺少前置状态 ' + TL_STATUS_KEYS[idx] + '：' + lk.replace(/\u0000/g, '|'));
              }
            }
          }
          efLateCount++;
          if (!lateByKey.has(lk)) lateByKey.set(lk, { rows: 0, starts: new Set() });
          lateByKey.get(lk).rows++;
          lateByKey.get(lk).starts.add(start);
          lateKeys.add(lk);
          lateChars.add(gk);
          lateVariants.add(gk + '|' + a.a + '|' + (a.p || '') + '|' + (a.st || '') + '|' + (a.ni | 0));
        } else if (expectLate) {
          fail(tag + ' 的 ef 应标 late=1 但未标（人工/自动/conditional 命中）：' + lk.replace(/\u0000/g, '|') + '@' + start);
        } else {
          // 未标 late 的 start>al 行：按 effect_owners relation 分类原因（应全部可解释）
          const byStart = ownersRule.delayedRel.get(lk);
          if (!byStart) { lateRuleStat.skipped.unmatchedKey++; }
          else {
            const rels = byStart.get(start);
            if (!rels) lateRuleStat.skipped.unmatchedStart++;
            else if (rels.has('artifact')) lateRuleStat.skipped.artifact++;
            else if (rels.has('conditional')) lateRuleStat.skipped.conditional++;
            else lateRuleStat.skipped.icd++;
          }
        }
      } else if (isLate) {
        fail(tag + ' 的 ef late=1 但 start(' + start + ') 未超过 al(' + a.al + ')');
      }
    }
    if (offAxis === 1) efOffAxisCount++;
    if (!isInt(si) || si < 0 || si >= TL_STATUS_KEYS.length) fail(tag + ' 的 ef status 下标越界');
    if (!isInt(start) || start < 0) fail(tag + ' 的 ef start 非法');
    if (!isInt(dur) || dur < 0) fail(tag + ' 的 ef duration 非法');
    if (!isInt(ki) || ki < 0 || ki >= TL_KINDS.length) fail(tag + ' 的 ef kind 下标越界');
    else if (TL_KINDS[ki] === 'icd') fail(tag + ' 的 ef 含 ICD 效果（契约要求只保留非 ICD）');
    if (!isInt(oi) || oi < 0 || oi >= TL_OPS.length) fail(tag + ' 的 ef operation 下标越界');
    const dupKey = si + '|' + start + '|' + dur + '|' + ki;
    if (efSeen.has(dupKey)) fail(tag + ' 的 ef 有重复效果条目（同一 status/start/duration/kind）：' + TL_STATUS_KEYS[si]);
    else efSeen.add(dupKey);
    if (dur === 0) {
      const st = TL_STATUSES[TL_STATUS_KEYS[si]];
      if (!st || !st.inf) fail(tag + ' 的 ef 有 duration=0 但状态不是 infinite：' + TL_STATUS_KEYS[si]);
    }
    }
  }
  // v0.22 / Q74 数据化：efp（效果施加前提）结构校验（与 ef 等长；null 或前提数组）
  if (a.efp !== undefined) {
    if (!consCheckEfp(tag, a.efp)) { /* fail 已记录 */ }
    else if (Array.isArray(a.efp) && a.efp.length !== a.ef.length) fail(tag + ' efp 长度 ' + a.efp.length + ' ≠ ef 长度 ' + a.ef.length);
  }
  // T20 自检（复核报告 §4.7 / 计划 §5.6.1 规则 3 / v0.13 Q55）：同一变体内同一天赋类别（A/E/Q/T4/T5）
  // 的非 offAxis 效果名必须唯一；offAxis 条目的名字必须与同类主要效果名不同，且不能把整个类别都标成 offAxis。
  // 构建期已在 gen_timeline_data.mjs 里裁决（优先持续时间更长者、infinite 视为最长、平局取先出现），这里作为防回归断言。
  if (Array.isArray(a.ef)) {
    const mainNames = new Map();   // cat -> Set(非 offAxis 效果名)
    const offNames = new Map();    // cat -> Set(offAxis 效果名)
    for (const e of a.ef) {
      if (!Array.isArray(e)) continue;
      const offAxis = e.length > 5 ? e[5] : 0;
      const st = TL_STATUSES[TL_STATUS_KEYS[e[0]]];
      if (!st || !T20_CATS.has(st.cat)) {
        // v0.18：规则1/5 判为「其他」的效果也标 offAxis（增益轴不显示），这是允许的；
        // 其它非 A/E/Q/T4/T5 类别（护盾/召唤物/岩造物）不得标 offAxis。
        if (offAxis === 1 && !(st && st.cat === '其他')) fail(tag + ' 的 offAxis 效果类别不属于 A/E/Q/T4/T5/其他：' + (st ? st.cat + '·' + st.n : e[0]));
        continue;
      }
      const map = offAxis === 1 ? offNames : mainNames;
      if (!map.has(st.cat)) map.set(st.cat, new Set());
      map.get(st.cat).add(st.n);
    }
    for (const [cat, names] of mainNames) {
      if (names.size > 1) {
        fail(tag + ' 的 ef 在同一类别 ' + cat + ' 下有 ' + names.size + ' 个不同的非 offAxis 效果名（' + [...names].join('、') +
          '），违反“每个天赋最多 1 个主要效果”（T20）');
      }
    }
    for (const [cat, names] of offNames) {
      const main = mainNames.get(cat);
      if (!main || !main.size) {
        fail(tag + ' 的类别 ' + cat + ' 只有 offAxis 效果、没有主要效果（不能把整个类别都隐藏）');
        continue;
      }
      for (const nm of names) {
        if (main.has(nm)) fail(tag + ' 的 offAxis 效果名与同类主要效果名相同：' + cat + '·' + nm + '（同名多次登记不应标 offAxis）');
      }
    }
  }
  if (!Array.isArray(a.cd)) fail(tag + ' 的 cd 不是数组');
  else {
    let multiCharges = 0;
    for (const c of a.cd) {
      cdCount++;
      // P4c / §3.1：cd 条目允许可选第 4 元素 charges（总充能次数；1 省略）
      if (!Array.isArray(c) || (c.length !== 3 && c.length !== 4)) { fail(tag + ' 的 cd 条目不是 3 元组（可选第 4 元素 charges）'); continue; }
      if (![0, 1].includes(c[0])) fail(tag + ' 的 cd 技能下标非法');
      if (!isInt(c[1]) || c[1] < 0) fail(tag + ' 的 cd start 非法');
      if (!isInt(c[2]) || c[2] <= 0) fail(tag + ' 的 cd duration 非法');
      if (c.length === 4) {
        if (!isInt(c[3]) || c[3] < 1) { fail(tag + ' 的 cd 第 4 元素 charges 必须是 ≥1 的整数：' + JSON.stringify(c[3])); continue; }
        if (c[3] > 1) {
          multiCharges++;
          chargeVariantCount++;
          chargeVariantsByChar.add(a.c);
          // Q 本轮不做多充能（数据构建期应已降级为 1）
          if (c[0] === 1) fail(tag + ' 的 Q 冷却带多充能（charges=' + c[3] + '）：本轮只对 E 启用，构建期应降级为 1');
          const skill = c[0] === 0 ? 'E' : 'Q';
          if (!chargeByCharSkill.has(a.c)) chargeByCharSkill.set(a.c, new Map());
          const m = chargeByCharSkill.get(a.c);
          if (!m.has(skill)) m.set(skill, new Set());
          m.get(skill).add(c[3]);
        }
      }
    }
    // 多段 CD + 充能本轮不组合：带 charges>1 的变体必须只有 1 条 cd 条目
    if (multiCharges > 1) fail(tag + ' 的 cd 有 ' + multiCharges + ' 条多充能条目（多段 CD 与 charges 本轮不组合，应为 1 条）');
  }
  if (!Array.isArray(a.en)) fail(tag + ' 的 en 不是数组');
  else for (const e of a.en) {
    enCount++;
    if (!Array.isArray(e) || e.length !== 3) { fail(tag + ' 的 en 条目不是 3 元组'); continue; }
    if (![0, 1].includes(e[0])) fail(tag + ' 的 en kind 非法');
    if (!isInt(e[1]) || e[1] < 0) fail(tag + ' 的 en start 非法');
    if (typeof e[2] !== 'number' || e[2] < 0) fail(tag + ' 的 en amount 非法');
  }
  if (!Array.isArray(a.pa)) fail(tag + ' 的 pa 不是数组');
  else for (const p of a.pa) {
    paCount++;
    if (!Array.isArray(p) || p.length !== 3) { fail(tag + ' 的 pa 条目不是 3 元组'); continue; }
    if (!isInt(p[0]) || p[0] < 0) fail(tag + ' 的 pa count 非法');
    if (!isInt(p[1]) || p[1] < 0 || p[1] >= TL_ELEMENTS.length) fail(tag + ' 的 pa element 非法');
    if (!isInt(p[2]) || p[2] < 0) fail(tag + ' 的 pa dropDelay 非法');
  }
  if (!Array.isArray(a.sc)) fail(tag + ' 的 sc 不是数组');
  else for (const set of a.sc) {
    if (!Array.isArray(set)) { fail(tag + ' 的 sc 元素不是数组'); continue; }
    for (const si of set) {
      scCount++;
      if (!isInt(si) || si < 0 || si >= TL_STATUS_KEYS.length) fail(tag + ' 的 status_contexts 引用了不存在的状态下标：' + si);
    }
  }
  // P4c / §2.3：动作可用性门槛 pr（可选数组；本轮只有 [0,energyMin] 能量门槛与 [1,statusIdx] 状态禁用）
  if (a.pr !== undefined) {
    if (!Array.isArray(a.pr) || !a.pr.length) fail(tag + ' 的 pr 必须是非空数组（缺省应省略该字段）');
    else {
      prStat.variants++;
      for (const p of a.pr) {
        if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3)) { fail(tag + ' 的 pr 条目不是 2/3 元组：' + JSON.stringify(p)); continue; }
        const type = p[0];
        if (type === 0) {
          // [0, energyMin]：可用需要能量 ≥ energyMin（特殊 Q 30；普通 Q 用角色级 bcost 不写）
          if (typeof p[1] !== 'number' || !isFinite(p[1]) || !(p[1] > 0)) fail(tag + ' 的 pr 能量门槛非法：' + JSON.stringify(p));
          else {
            prStat.energy++;
            const bc = TL_CHARS[a.c] ? Number(TL_CHARS[a.c].bcost) || 0 : 0;
            if (bc > 0 && p[1] >= bc) fail(tag + ' 的 pr 能量门槛 ' + p[1] + ' ≥ 角色 Q 消耗 ' + bc + '（普通 Q 不应写 pr；特殊 Q 才低于 bcost）');
          }
        } else if (type === 1) {
          // [1, statusIdx]：该状态激活时禁用该变体
          if (!isInt(p[1]) || p[1] < 0 || p[1] >= TL_STATUS_KEYS.length) fail(tag + ' 的 pr 状态下标越界：' + JSON.stringify(p));
          else {
            prStat.forbid++;
            prStat.forbidStatuses.add(p[1]);
          }
        } else if (type === 2) {
          // P3 / §1.4：[2, resIdx, min] 资源下限门槛（只能引用已建模资源，min>0）
          if (p.length !== 3) { fail(tag + ' 的 pr 资源门槛必须是 [2,resIdx,min] 三元组：' + JSON.stringify(p)); continue; }
          if (!isInt(p[1]) || p[1] < 0 || p[1] >= RES_NAMES.length) { fail(tag + ' 的 pr 资源下标越界：' + JSON.stringify(p)); continue; }
          if (!resModeledByChar(a.c, p[1])) { fail(tag + ' 的 pr 资源门槛引用了该角色未建模的资源：' + JSON.stringify(p)); continue; }
          if (typeof p[2] !== 'number' || !isFinite(p[2]) || !(p[2] > 0)) { fail(tag + ' 的 pr 资源下限必须 >0：' + JSON.stringify(p)); continue; }
          prStat.resourceMin++;
          prStat.resourceChars.add(a.c);
        } else if (type === 3) {
          // P3 / §1.4：[3, resIdx, delay] 动作开始时把该资源清零（delay≥0）
          if (p.length !== 3) { fail(tag + ' 的 pr 资源清零必须是 [3,resIdx,delay] 三元组：' + JSON.stringify(p)); continue; }
          if (!isInt(p[1]) || p[1] < 0 || p[1] >= RES_NAMES.length) { fail(tag + ' 的 pr 资源下标越界：' + JSON.stringify(p)); continue; }
          if (!resModeledByChar(a.c, p[1])) { fail(tag + ' 的 pr 资源清零引用了该角色未建模的资源：' + JSON.stringify(p)); continue; }
          if (!isInt(p[2]) || p[2] < 0) { fail(tag + ' 的 pr 资源清零 delay 必须是 ≥0 整数：' + JSON.stringify(p)); continue; }
          prStat.resourceConsumeAll++;
          prStat.resourceChars.add(a.c);
        } else {
          fail(tag + ' 的 pr 类型非法：' + JSON.stringify(p));
        }
      }
    }
  }

  // ---------- P3 / §1.6-2：特殊资源事件 sr（可选；只允许 玛薇卡/丝柯克 的 skill/burst 变体，且只允许该角色已建模资源） ----------
  if (a.sr !== undefined) {
    if (!Array.isArray(a.sr) || !a.sr.length) {
      fail(tag + ' 的 sr 必须是非空数组（缺省应省略该字段）');
    } else if (!RES_COVERED.has(a.c)) {
      fail(tag + ' 的 sr 出现在未建模角色上（只允许 ' + [...RES_COVERED].join('/') + '）');
    } else if (a.a !== 'skill' && a.a !== 'burst') {
      // v0.17 第二轮：非 skill/burst 动作的 special_resources 是背景 drain 的并发观察痕迹，不输出 sr
      fail(tag + ' 的 sr 出现在非 skill/burst 动作上（只有 skill/burst 允许输出特殊资源事件，实际动作 ' + a.a + '）');
    } else {
      srStat.variants++;
      srStat.chars.add(a.c);
      let prevKey = null;
      for (const s of a.sr) {
        srStat.events++;
        const sTag = tag + ' 的 sr 条目 ' + JSON.stringify(s);
        if (!Array.isArray(s) || (s.length !== 3 && s.length !== 4)) { fail(sTag + ' 不是 3/4 元组'); continue; }
        const [ri, kind, start, amount] = s;
        if (!isInt(ri) || ri < 0 || ri >= RES_NAMES.length) { fail(sTag + ' 的 resIdx 非法'); continue; }
        if (!resModeledByChar(a.c, ri)) fail(sTag + ' 引用了该角色未建模的资源：' + RES_NAMES[ri]);
        if (!isInt(kind) || kind < 0 || kind > 3) fail(sTag + ' 的 kind 非法（只允许 0/1/2/3）');
        if (!isInt(start) || start < 0) fail(sTag + ' 的 startFrame 必须是非负整数');
        if (kind === 0 || kind === 1) {
          if (typeof amount !== 'number' || !isFinite(amount) || !(amount > 0)) fail(sTag + ' 的 amount 必须是有限正数（kind 0/1）');
          else if (amount !== Math.round(amount * 1e4) / 1e4) fail(sTag + ' 的 amount 超过 4 位小数');
        } else if (s.length !== 3) {
          fail(sTag + ' kind 2/3 必须省略 amount');
        }
        // 玛薇卡只输出夜魂；丝柯克只输出蛇之狡谋（§1.2）
        if (a.c === '玛薇卡' && ri !== 2) fail(sTag + '：玛薇卡只允许输出 nightsoul（resIdx=2）事件，实际 resIdx=' + ri);
        if (a.c === '丝柯克' && ri !== 1) fail(sTag + '：丝柯克只允许输出 serpents_subtlety（resIdx=1）事件，实际 resIdx=' + ri);
        // 同一变体内按 (startFrame, kind, resIdx) 稳定升序
        const key = [start, kind, ri];
        if (prevKey) {
          const cmp = (key[0] - prevKey[0]) || (key[1] - prevKey[1]) || (key[2] - prevKey[2]);
          if (cmp < 0) fail(tag + ' 的 sr 未按 (startFrame,kind,resIdx) 升序：' + JSON.stringify(prevKey) + ' → ' + JSON.stringify(key));
        }
        prevKey = key;
      }
    }
  }
}
// P4c / §2.3：pr 与 TL_META.stats.preconditions 对账 + 13 条 forbid 覆盖统计
{
  const ps = TL_META.stats.preconditions;
  check(ps && typeof ps === 'object', 'TL_META.stats.preconditions 缺失（可用性门槛统计）');
  if (ps && typeof ps === 'object') {
    for (const k of ['total', 'variants', 'energy', 'forbid', 'forbidStatuses', 'forbidUnmapped',
      'resourceMin', 'resourceConsumeAll', 'resourceSkippedUnmodeled',
      'skippedResource', 'skippedStatusRequired', 'skippedOther']) {
      check(Number.isInteger(ps[k]) && ps[k] >= 0, 'TL_META.stats.preconditions.' + k + ' 非法：' + ps[k]);
    }
    check(ps.variants === prStat.variants, 'stats.preconditions.variants 与数据不一致：' + ps.variants + ' vs ' + prStat.variants);
    check(ps.energy === prStat.energy, 'stats.preconditions.energy 与数据不一致：' + ps.energy + ' vs ' + prStat.energy);
    check(ps.forbid === prStat.forbid, 'stats.preconditions.forbid 与数据不一致：' + ps.forbid + ' vs ' + prStat.forbid);
    check(ps.forbidStatuses === prStat.forbidStatuses.size,
      'stats.preconditions.forbidStatuses 与数据不一致：' + ps.forbidStatuses + ' vs ' + prStat.forbidStatuses.size);
    check(ps.forbidUnmapped === 0, '有 ' + ps.forbidUnmapped + ' 条 status.forbid 的状态键映射失败（应全部映射到 TL_STATUS_KEYS）');
    // 本轮数据确定：13 条 status.forbid 必须全覆盖；特殊 Q 能量门槛 2 条（菲林斯/瓦雷莎 30）
    check(prStat.forbid === 13, 'status.forbid 覆盖数应为 13（实际 ' + prStat.forbid + '）');
    check(prStat.energy === 2, '特殊 Q 能量门槛应为 2 条（菲林斯/瓦雷莎 30；实际 ' + prStat.energy + '）');
    // P3 / §1.4：资源门槛 3 条下限 + 2 条清零（玛薇卡 Q / 丝柯克普通 Q / 兹白特殊 E；桑多涅 max 条件不进 pr）
    check(ps.resourceMin === prStat.resourceMin, 'stats.preconditions.resourceMin 与数据不一致：' + ps.resourceMin + ' vs ' + prStat.resourceMin);
    check(ps.resourceConsumeAll === prStat.resourceConsumeAll, 'stats.preconditions.resourceConsumeAll 与数据不一致：' + ps.resourceConsumeAll + ' vs ' + prStat.resourceConsumeAll);
    check(prStat.resourceMin === 3, '资源下限门槛应为 3 条（玛薇卡 Q 100 / 丝柯克普通 Q 50 / 兹白特殊 E 70；实际 ' + prStat.resourceMin + '）');
    check(prStat.resourceConsumeAll === 2, '资源清零门槛应为 2 条（玛薇卡 Q delay 0 / 丝柯克普通 Q delay 7；实际 ' + prStat.resourceConsumeAll + '）');
    check(deepEq([...prStat.resourceChars].sort(), ['丝柯克', '兹白', '玛薇卡']), '带资源门槛的角色应恰好是玛薇卡/丝柯克/兹白（实际 ' + [...prStat.resourceChars].join('/') + '）');
    check(ps.resourceSkippedUnmodeled === 1, '未建模资源门槛应恰好 1 条（桑多涅 decoding_power max；兹白 radiance 已建模；实际 ' + ps.resourceSkippedUnmodeled + '）');
    ok.push('可用性门槛（P4c/§2.3 + P3/§1.4）：' + prStat.variants + ' 个变体带 pr（能量门槛 ' + prStat.energy +
      ' / 状态禁用 ' + prStat.forbid + ' / 涉及状态键 ' + prStat.forbidStatuses.size +
      ' / 资源下限 ' + prStat.resourceMin + ' + 资源清零 ' + prStat.resourceConsumeAll + '）；资源门槛共 ' +
      ps.skippedResource + ' 条（未建模跳过 ' + ps.resourceSkippedUnmodeled +
      '：桑多涅）/ 正面状态要求 ' + ps.skippedStatusRequired + ' / 其它 ' + ps.skippedOther);
    // forbid 状态必须在“该角色自己的动作数据”里可被观察到（否则规则永远不生效）
    const observable = new Map();   // char -> Set(statusIdx)
    for (const a of TL_ACTIONS) {
      if (!observable.has(a.c)) observable.set(a.c, new Set());
      const set = observable.get(a.c);
      for (const ef of (a.ef || [])) if (Array.isArray(ef)) set.add(Number(ef[0]) | 0);
      for (const one of (a.sc || [])) if (Array.isArray(one)) for (const si of one) set.add(si);
    }
    const dead = [];
    for (const a of TL_ACTIONS) {
      for (const p of (a.pr || [])) {
        if (!Array.isArray(p) || p[0] !== 1) continue;
        const own = observable.get(a.c) || new Set();
        if (!own.has(p[1])) dead.push(a.c + ':' + (TL_STATUS_KEYS[p[1]] || p[1]));
      }
    }
    check(dead.length === 0, '存在无法被该角色动作观察到的 forbid 状态（规则永远不生效）：' + [...new Set(dead)].join('、'));
  }
}
// P4c / §3.1：同一角色同一技能（E/Q）所有多充能变体的 charges 必须一致（引擎按技能共享充能状态）
for (const [name, m] of chargeByCharSkill) {
  for (const [skill, set] of m) {
    if (set.size > 1) fail('角色 ' + name + ' 的 ' + skill + ' 多充能变体 charges 不一致：' + [...set].join(' / '));
  }
}
const chargeStats = TL_META.stats.charges;
check(chargeStats && typeof chargeStats === 'object', 'TL_META.stats.charges 缺失（P4c 充能统计）');
if (chargeStats && typeof chargeStats === 'object') {
  check(chargeStats.c0Variants === chargeVariantCount,
    'TL_META.stats.charges.c0Variants 与数据不一致：' + chargeStats.c0Variants + ' vs ' + chargeVariantCount);
  check(chargeStats.c0Chars === chargeVariantsByChar.size,
    'TL_META.stats.charges.c0Chars 与数据不一致：' + chargeStats.c0Chars + ' vs ' + chargeVariantsByChar.size);
  for (const k of ['consChanges', 'consEmitted', 'consChars']) {
    check(Number.isInteger(chargeStats[k]) && chargeStats[k] >= 0, 'TL_META.stats.charges.' + k + ' 非法：' + chargeStats[k]);
  }
  check(chargeStats.degraded && Number.isInteger(chargeStats.degraded.multiSegment) &&
    Number.isInteger(chargeStats.degraded.burst) && Number.isInteger(chargeStats.degraded.entries),
    'TL_META.stats.charges.degraded 结构非法');
  // 构建期降级必须为 0：多段 CD + 充能 / Q 多充能本轮不应出现在正式数据里
  check(chargeStats.degraded.multiSegment === 0 && chargeStats.degraded.burst === 0,
    'TL_META.stats.charges.degraded 非 0（构建期把多段 CD+充能或 Q 多充能降级了，应检查数据）');
}
ok.push('命中 ' + hmCount + ' / 效果 ' + efCount + '（offAxis ' + efOffAxisCount + '） / 冷却 ' + cdCount +
  '（多充能变体 ' + chargeVariantCount + ' / 角色 ' + chargeVariantsByChar.size + '）' +
  ' / 能量 ' + enCount + ' / 粒子 ' + paCount + ' / 状态上下文 ' + scCount);

// ---------- 4b. P3 / §1.6-3/4/5/6：特殊资源 sr/pr 专项自检 + 源数据复算 ----------
{
  const findCharVar = (charName, pred) => {
    const idx = (TL_CHARS[charName] && TL_CHARS[charName].actions || []).find((i) => pred(TL_ACTIONS[i]));
    return idx === undefined ? null : TL_ACTIONS[idx];
  };
  // ---- §1.6-4：pr 特定断言（玛薇卡 Q / 丝柯克普通 Q；兹白/桑多涅不进 pr）----
  const mavuikaBurst = findCharVar('玛薇卡', (a) => a.a === 'burst');
  check(mavuikaBurst && Array.isArray(mavuikaBurst.pr), '找不到玛薇卡 burst（原文触发 100 战斗意志）或其 pr');
  if (mavuikaBurst && Array.isArray(mavuikaBurst.pr)) {
    check(mavuikaBurst.pr.some((p) => Array.isArray(p) && p[0] === 2 && p[1] === 0 && p[2] === 100),
      '玛薇卡 burst pr 必须含 [2,0,100]（战斗意志 ≥100）');
    check(mavuikaBurst.pr.some((p) => Array.isArray(p) && p[0] === 3 && p[1] === 0 && p[2] === 0),
      '玛薇卡 burst pr 必须含 [3,0,0]（战斗意志清零 delay 0）');
  }
  const skirkNormalQ = findCharVar('丝柯克', (a) => a.a === 'burst'
    && Array.isArray(a.sc) && a.sc.length === 1 && Array.isArray(a.sc[0]) && a.sc[0].length === 0);
  check(skirkNormalQ && Array.isArray(skirkNormalQ.pr), '找不到丝柯克普通 Q（burst 且 sc=[[]]）或其 pr');
  if (skirkNormalQ && Array.isArray(skirkNormalQ.pr)) {
    check(skirkNormalQ.pr.some((p) => Array.isArray(p) && p[0] === 2 && p[1] === 1 && p[2] === 50),
      '丝柯克普通 Q pr 必须含 [2,1,50]（蛇之狡谋 ≥50）');
    check(skirkNormalQ.pr.some((p) => Array.isArray(p) && p[0] === 3 && p[1] === 1 && p[2] === 7),
      '丝柯克普通 Q pr 必须含 [3,1,7]（蛇之狡谋清零 delay 7）');
    check(skirkNormalQ.pr.some((p) => Array.isArray(p) && p[0] === 1),
      '丝柯克普通 Q pr 应保留既有 [1,status] 七相禁用（§1.4 与 v0.16 并存）');
    // 普通 Q 自带的 consume(7,100) 已丢弃 → sr 省略（由 pr [3] 表达，§1.2）
    check(skirkNormalQ.sr === undefined, '丝柯克普通 Q 的 sr 应省略（consume(7,100) 由 pr consume_all 表达）');
  }
  // ---- P3 Wave2：兹白特殊 E 的 radiance 门槛必须落盘；兹白所有变体不输出 sr（源码规则驱动） ----
  {
    const zibaiSkill = findCharVar('兹白', (a) => a.a === 'skill');
    const zibaiSkillAll = (TL_CHARS['兹白'] && TL_CHARS['兹白'].actions || [])
      .map((i) => TL_ACTIONS[i]).filter((a) => a && a.a === 'skill');
    const zibaiGated = zibaiSkillAll.filter((a) => (a.pr || []).some((p) => Array.isArray(p) && p[0] === 2 && p[1] === 3 && p[2] === 70));
    check(!!zibaiSkill, '找不到兹白 skill 变体（特殊 E 灵驹飞踏）');
    check(zibaiGated.length >= 1, '兹白 skill 变体必须有一条 radiance 下限门槛 pr [2,3,70]（实际命中 ' + zibaiGated.length + ' 条）');
    // 数据里只有观测到 radiance min 的那一个变体带门槛（Wave2 记录：其余模式内变体由引擎源码规则兜底，
    // 见 timeline_core.js TL_SPECIAL_RESOURCE_RULES['兹白'] 与 zibai.go:73-82 ActionReady）。
    const zibaiGatedKeys = zibaiGated.map((a) => (a.pr || []).filter((p) => Array.isArray(p) && p[0] === 2 && p[1] === 3));
    check(zibaiGated.length === 1 && zibaiGatedKeys[0].length === 1, '兹白 skill 的 radiance 下限门槛应恰好 1 条（同一变体不重复）：' + JSON.stringify(zibaiGatedKeys));
    const zibaiAllActions = (TL_CHARS['兹白'] && TL_CHARS['兹白'].actions || []).map((i) => TL_ACTIONS[i]);
    check(zibaiAllActions.every((a) => a && a.sr === undefined), '兹白所有变体的 sr 必须为空（radiance 由引擎源码规则驱动，不回放数据事件）');
    // 未建模资源的角色（桑多涅 decoding_power）的资源门槛不得出现在 pr
    for (const a of TL_ACTIONS) {
      if (a.c !== '桑多涅') continue;
      for (const p of (a.pr || [])) {
        if (Array.isArray(p) && (p[0] === 2 || p[0] === 3)) {
          fail('未建模资源的角色 ' + a.c + '/' + a.a + ' 的 pr 出现了资源门槛：' + JSON.stringify(p));
        }
      }
    }
  }

  // ---- v0.17 第二轮 [A]：非 skill/burst 动作不得带 sr（背景 drain 观察痕迹不按动作回放）----
  {
    let nonSkillSr = 0;
    for (const a of TL_ACTIONS) if (a.sr && a.a !== 'skill' && a.a !== 'burst') nonSkillSr++;
    check(nonSkillSr === 0, '有 ' + nonSkillSr + ' 个非 skill/burst 变体带 sr（v0.17 第二轮起 sr 只允许 skill/burst 输出）');
  }
  // ---- v0.17 第二轮 [B]：玛薇卡 blessing 期间 tap E 必须重建出完整 drain 链（旧算法截断成 120~239 的 22 条片段）----
  {
    const blessingE = findCharVar('玛薇卡', (a) => a.a === 'skill' && a.p === ''
      && Array.isArray(a.sc) && a.sc.length === 1 && Array.isArray(a.sc[0]) && a.sc[0].length === 1
      && /(^|::)nightsoul-blessing$/.test(String(TL_STATUS_KEYS[a.sc[0][0]] || '')));
    check(!!blessingE && Array.isArray(blessingE.sr), '找不到玛薇卡 blessing 期间的 tap E 变体（skill + sc=[[nightsoul-blessing]]）或其 sr');
    if (blessingE && Array.isArray(blessingE.sr)) {
      const cons = blessingE.sr.filter((s) => Array.isArray(s) && s[1] === 0);
      const net = Math.abs(cons.reduce((sum, s) => sum - s[3], 0));
      check(cons.length >= 120, '玛薇卡 tap E（blessing）的 consume 链应完整重建（≥120 条；实际 ' + cons.length +
        ' 条，旧算法只保留 22 条片段）');
      check(net >= 79.9 && net <= 80.5, '玛薇卡 tap E（blessing）的 consume 净变化应≈80（实际 ' + Math.round(net * 100) / 100 +
        '；旧算法只有 ≈13.5）');
      check(cons.length > 0 && cons[cons.length - 1][2] >= 700, '玛薇卡 tap E（blessing）的 drain 链应覆盖到 ≥700 帧（实际最后 ' +
        (cons.length ? cons[cons.length - 1][2] : '-') + '）');
    }
  }
  // 记录所有 skill/burst 变体的 sr 条数（构建期与复算一致已逐条断言，这里只输出摘要便于人工核对）
  {
    const brief = [];
    for (const ci of Object.keys(RES_CHARS)) {
      for (const idx of (TL_CHARS[ci] && TL_CHARS[ci].actions || [])) {
        const a = TL_ACTIONS[idx];
        if (a.a !== 'skill' && a.a !== 'burst') continue;
        brief.push(ci + '#' + idx + ' ' + a.a + (a.p ? '[' + a.p + ']' : '') + '=' + (a.sr ? a.sr.length : 0));
      }
    }
    ok.push('特殊资源 sr 明细（skill/burst）：' + brief.join(' / '));
  }

  // ---- §1.6-5：TL_META.stats.resources 与数据对账 ----
  const rs = TL_META.stats.resources;
  check(rs && typeof rs === 'object', 'TL_META.stats.resources 缺失（P3 特殊资源统计）');
  if (rs && typeof rs === 'object') {
    for (const k of ['total', 'chars', 'variants', 'events', 'dedupExact', 'duplicatedChainDropped',
      'droppedNonSkillActionEvents']) {
      check(Number.isInteger(rs[k]) && rs[k] >= 0, 'TL_META.stats.resources.' + k + ' 非法：' + rs[k]);
    }
    // v0.17 第二轮：非 skill/burst 动作丢弃事件统计（按动作类型明细）
    check(rs.droppedNonSkillByAction && typeof rs.droppedNonSkillByAction === 'object' && !Array.isArray(rs.droppedNonSkillByAction),
      'stats.resources.droppedNonSkillByAction 必须是对象');
    if (rs.droppedNonSkillByAction && typeof rs.droppedNonSkillByAction === 'object') {
      for (const [k, v] of Object.entries(rs.droppedNonSkillByAction)) {
        check(Number.isInteger(v) && v > 0, 'stats.resources.droppedNonSkillByAction[' + k + '] 非法：' + v);
      }
    }
    check(rs.total === RES_NAMES.length, 'stats.resources.total 应为 ' + RES_NAMES.length + '（实际 ' + rs.total + '）');
    check(rs.chars === Object.keys(RES_CHARS).length, 'stats.resources.chars 应为 ' + Object.keys(RES_CHARS).length + '（实际 ' + rs.chars + '）');
    check(rs.events === srStat.events, 'stats.resources.events 与 Σ TL_ACTIONS[].sr.length 不一致：' + rs.events + ' vs ' + srStat.events);
    check(rs.variants === srStat.variants, 'stats.resources.variants 与「含非空 sr 的动作数」不一致：' + rs.variants + ' vs ' + srStat.variants);
    check(deepEq(rs.namesZh, RES_NAMES_ZH), 'stats.resources.namesZh 必须与 TL_RES.names 同序：' + JSON.stringify(RES_NAMES_ZH));
    // P3 Wave2：源码规则驱动、不回放 sr 的角色统计（兹白 radiance）
    const rd = rs.ruleDriven;
    check(rd && typeof rd === 'object', 'stats.resources.ruleDriven 缺失（源码规则驱动资源统计）');
    if (rd && typeof rd === 'object') {
      check(deepEq(rd.chars, ['兹白']), 'stats.resources.ruleDriven.chars 必须是 ["兹白"]（实际 ' + JSON.stringify(rd.chars) + '）');
      check(Number.isInteger(rd.variants) && rd.variants >= 0, 'stats.resources.ruleDriven.variants 非法：' + rd.variants);
      check(Number.isInteger(rd.rawEvents) && rd.rawEvents >= 0, 'stats.resources.ruleDriven.rawEvents 非法：' + rd.rawEvents);
      check(typeof rd.note === 'string' && /时隙浮光|radiance/.test(rd.note) && /未建模/.test(rd.note),
        'stats.resources.ruleDriven.note 应说明 radiance 规则与月结晶未建模：' + rd.note);
    }
    // v0.26 / P3：菈乌玛 verdant_dew（草露）—— 数据输入（消耗）+ 引擎规则（月辉获取）混合口径登记
    const ld = rs.laumaDew;
    check(ld && ld.char === '菈乌玛' && ld.res === 'verdant_dew' && ld.max === 3 && ld.init === 0
      && ld.consume && ld.consume.startFrame === 29 && ld.consume.amount === 3
      && typeof ld.gainRule === 'string' && /OnLunarBloom/.test(ld.gainRule) && /146/.test(ld.gainRule),
      'stats.resources.laumaDew 应登记 菈乌玛/verdant_dew/max3/init0/consume@29×3/OnLunarBloom·146f 规则：' + JSON.stringify(ld));
    const initExpect = {};
    for (const [charName, list] of Object.entries(TL_RES.chars)) {
      initExpect[charName] = {};
      for (const [ri, , init] of list) initExpect[charName][RES_NAMES[ri]] = init;
    }
    check(deepEq(rs.init, initExpect), 'stats.resources.init 与 TL_RES.chars 不一致：' + JSON.stringify(rs.init));
    check(Array.isArray(rs.chainWarn), 'stats.resources.chainWarn 不是数组');
    if (Array.isArray(rs.chainWarn)) {
      for (const w of rs.chainWarn) {
        check(w && RES_COVERED.has(w.c) && typeof w.a === 'string' && Number.isInteger(w.n) && w.n > 0,
          'stats.resources.chainWarn 条目结构非法（应含 角色 c / 动作 a / 丢弃数 n>0）：' + JSON.stringify(w));
      }
    }
  }

  // ---- §1.6-3：用源数据重跑 §1.3 清洗算法，逐变体与落盘 sr 逐条一致 + 链唯一性 ----
  const gcsimRoot = TL_META.sources && typeof TL_META.sources.gcsim === 'string' ? TL_META.sources.gcsim : '';
  const srcCandidates = gcsimRoot ? [path.join(gcsimRoot, 'data', 'characters'), path.join(gcsimRoot, 'characters')] : [];
  const srcDir = srcCandidates.find((p) => fs.existsSync(p)) || '';
  // 源数据只用于“把清洗算法重跑一遍再对账”：找不到源目录时降级为 warn（结构与统计自检照常做），
  // 这样把工作区单独拷走（没有 gcsim-extract）时本自检仍可运行。
  if (!srcDir) warn('找不到 gcsim 源数据目录，已跳过“源数据重跑清洗算法对账”（检查 TL_META.sources.gcsim）：' + (srcCandidates.join(' / ') || '(sources.gcsim 缺失)'));
  if (srcDir) {
    const RES_KIND_MAP = { consume: 0, gain: 1, consume_all: 2, enter: 1, exit: 3, clear: 3 };
    const CHAIN_EPS = 0.02;
    // 与 gen 同步：兜底续链默认关闭（会把不同观测场景拼接，见 gen 注释）
    const CHAIN_FALLBACK = false;
    const round4 = (x) => Math.round(Number(x) * 1e4) / 1e4;
    const finNum = (v) => (v === undefined || v === null || v === '') ? undefined
      : (Number.isFinite(Number(v)) ? Number(v) : undefined);
    const srcParams = (a) => {
      const h = a.params && typeof a.params === 'object' && a.params.hold !== undefined ? Number(a.params.hold) : 0;
      return h > 0 ? 'hold=' + h : '';
    };
    // v0.17 第二轮：sr 只对 skill/burst 动作输出（其它动作里是背景 drain 的并发观察痕迹）
    const SR_ACTIONS = new Set(['skill', 'burst']);
    // ---- 与 gen 的 resDeltaCandidates / resBuildChain / resPickBestChain / resSelectChain 同一算法（独立复写）----
    function deltaCandidates(sorted) {
      const out = [];
      const add = (d) => { if (d > 0 && !out.includes(d)) out.push(d); };
      for (let i = 1; i < sorted.length; i++) add(sorted[i].start - sorted[i - 1].start);
      const bySeq = [...sorted].sort((x, y) => x.seq - y.seq);
      for (let i = 1; i < bySeq.length; i++) add(bySeq[i].start - bySeq[i - 1].start);
      return out.sort((x, y) => x - y);
    }
    function buildChain(sorted, startIdx, delta) {
      const used = new Set([startIdx]);
      const chain = [startIdx];
      let last = sorted[startIdx];
      let usedFallback = false;
      while (true) {
        let chosen = -1;
        let bestD = Infinity;
        for (let j = 0; j < sorted.length; j++) {
          if (used.has(j)) continue;
          const e = sorted[j];
          if (e.start < last.start) continue;
          if (last.final === undefined || e.previous === undefined) continue;
          if (Math.abs(e.previous - last.final) > CHAIN_EPS) continue;
          const dd = delta === null ? 0 : Math.abs(e.start - (last.start + delta));
          if (dd < bestD || (dd === bestD && (chosen < 0 || e.start < sorted[chosen].start))) { bestD = dd; chosen = j; }
        }
        if (chosen < 0 && CHAIN_FALLBACK && delta !== null) {
          for (let j = 0; j < sorted.length; j++) {
            if (used.has(j)) continue;
            const e = sorted[j];
            if (e.start === last.start + delta && e.amount === last.amount) { chosen = j; usedFallback = true; break; }
          }
        }
        if (chosen < 0) break;
        used.add(chosen);
        chain.push(chosen);
        last = sorted[chosen];
      }
      return { chain, usedFallback };
    }
    function pickBestChain(sorted, delta) {
      let best = null;
      for (let s = 0; s < sorted.length; s++) {
        const r = buildChain(sorted, s, delta);
        if (!best || r.chain.length > best.chain.length
          || (r.chain.length === best.chain.length && r.chain.length
            && (sorted[r.chain[0]].start < sorted[best.chain[0]].start
              || (sorted[r.chain[0]].start === sorted[best.chain[0]].start
                && sorted[r.chain[0]].seq < sorted[best.chain[0]].seq)))) {
          best = r;
        }
      }
      return best;
    }
    function selectChain(sorted) {
      if (!sorted.some((e) => e.previous !== undefined && e.final !== undefined)) {
        return { events: sorted, delta: null, usedFallback: false, skipped: true };
      }
      const cands = deltaCandidates(sorted);
      let best = null;
      for (const delta of (cands.length ? cands : [null])) {
        const r = pickBestChain(sorted, delta);
        const events = r.chain.map((i) => sorted[i]);
        const coverage = events.reduce((s, e) => s + Math.abs(e.amount), 0);
        const better = !best || coverage > best.coverage
          || (coverage === best.coverage && (events.length > best.events.length
            || (events.length === best.events.length && delta !== null && (best.delta === null || delta < best.delta))));
        if (better) best = { events, delta, coverage, usedFallback: r.usedFallback };
      }
      return { events: best.events, delta: best.delta, usedFallback: best.usedFallback, skipped: false };
    }
    let reDedup = 0, reDropped = 0;
    const reWarn = [];
    let paired = 0;
    // v0.17 第二轮：非 skill/burst 动作的资源事件丢弃对账
    let reDropNonSkill = 0;
    const reDropByAction = {};
    // P3 Wave2：兹白 radiance 源码规则驱动 → 不回放 sr（只统计被忽略的原始事件）
    let reRuleDrivenVariants = 0, reRuleDrivenRaw = 0;
    // v0.22 / 任务 C3：新增 TL_RES 角色不回放 sr（只统计被忽略的探针事件）
    let reSkipEvents = 0;
    const reSkipByRes = {};
    for (const charName of Object.keys(RES_CHARS)) {
      const c = TL_CHARS[charName];
      if (!c || !c.gk) { fail('TL_RES 角色不在 TL_CHARS：' + charName); continue; }
      const srcPath = path.join(srcDir, c.gk + '.json');
      if (!check(fs.existsSync(srcPath), '找不到源数据：' + srcPath)) continue;
      const srcActions = JSON.parse(fs.readFileSync(srcPath, 'utf8')).actions || [];
      let sp = 0;
      for (const tlIdx of c.actions) {
        const act = TL_ACTIONS[tlIdx];
        const tag = 'TL_ACTIONS[' + tlIdx + '](' + act.c + '/' + act.a + '/' + act.p + '/ni' + act.ni + ')';
        // v0.35 六项稳定候选：追加行不在旧 raw actions 中；元数据已带 file/key/sha256，由独立 v035 小节校验。
        if (act.v035 && act.v035.source === 'data/special_mechanics/v035') { paired++; continue; }
        // 源 actions 与 TL_CHARS.actions 同序配对（构建期只跳过退化变体）；按签名定位
        while (sp < srcActions.length && !(srcActions[sp].action === act.a && srcParams(srcActions[sp]) === act.p
          && (srcActions[sp].state || '') === act.st && (Number(srcActions[sp].normal_index) | 0) === act.ni)) sp++;
        if (sp >= srcActions.length) { fail(tag + ' 无法在源数据里找到对应动作（源数据已变化？）'); continue; }
        const srcAction = srcActions[sp];
        sp++;
        paired++;
        // ---- v0.17 第二轮 [A]：sr 只对 skill/burst 输出；其它动作的资源事件必须全部丢弃并计数 ----
        if (!SR_ACTIONS.has(act.a)) {
          const n = (srcAction.special_resources || []).length;
          if (n) {
            reDropNonSkill += n;
            reDropByAction[act.a] = (reDropByAction[act.a] || 0) + n;
          }
          if (act.sr !== undefined) {
            fail(tag + ' 的 sr 应省略（非 skill/burst 动作不输出特殊资源事件，源数据事件 ' + n + ' 条应全部丢弃）');
          }
          continue;
        }
        // ---- 与 gen_timeline_data.mjs 的 tlSrFromRaw 同一算法（独立复算，防构建期回归）----
        // P3 Wave2：兹白 radiance 由引擎源码规则驱动（ticker/普攻/特殊 E 消耗），数据里是一次探针的
        // 并发观察链 → gen 固定输出 []；这里不复算链，只对账「被忽略的原始事件数」与「sr 必须省略」。
        if (charName === '兹白') {
          const n = (srcAction.special_resources || []).length;
          if (n) { reRuleDrivenVariants++; reRuleDrivenRaw += n; }
          if (act.sr !== undefined) {
            fail(tag + ' 的 sr 应省略（兹白 radiance 由引擎源码规则驱动，不回放数据事件；源数据事件 ' + n + ' 条）');
          }
          continue;
        }
        // v0.22 / 任务 C3：TL_RES 新增角色（夜魂 7 人 + 桑多涅）只提供资源条/门槛数据，探针事件不回放（sr 必须省略）
        if (!RES_SR_REPLAY_CHARS.has(charName)) {
          const n = (srcAction.special_resources || []).length;
          if (n) {
            reSkipEvents += n;
            for (const e of (srcAction.special_resources || [])) {
              const rn = String((e && e.resource) || '');
              reSkipByRes[rn] = (reSkipByRes[rn] || 0) + 1;
            }
          }
          if (act.sr !== undefined) {
            fail(tag + ' 的 sr 应省略（v0.22 起新增 TL_RES 角色只提供资源条/门槛，不回放探针事件；源数据事件 ' + n + ' 条）');
          }
          continue;
        }
        const isNormalQ = srcAction.action === 'burst'
          && Array.isArray(srcAction.status_contexts) && srcAction.status_contexts.length === 1
          && Array.isArray(srcAction.status_contexts[0]) && srcAction.status_contexts[0].length === 0;
        const list = [];
        let seq = 0;
        for (const e of (srcAction.special_resources || [])) {
          if (!e || typeof e !== 'object') continue;
          const resName = String(e.resource || '');
          const resIdx = RES_NAMES.indexOf(resName);
          if (resIdx < 0 || !resModeledByChar(charName, resIdx)) continue;
          if (charName === '玛薇卡' && resName !== 'nightsoul') continue;
          const kind = RES_KIND_MAP[e.kind];
          if (kind === undefined) continue;
          if (e.kind === 'enter' && (e.amount === undefined || e.amount === null)) continue;
          if (charName === '丝柯克' && isNormalQ && e.kind === 'consume') continue;
          const amount = (kind === 2 || kind === 3) ? undefined : round4(finNum(e.amount));
          // 与 gen 一致：kind 0/1 的 amount 必须是有限正数，否则丢弃（数据里有 1 条无 amount 的 consume）
          if ((kind === 0 || kind === 1) && !(typeof amount === 'number' && isFinite(amount) && amount > 0)) continue;
          const n = Number(e.start_delay);
          list.push({ resIdx, kind, start: Number.isFinite(n) ? Math.trunc(n) : 0, amount, previous: finNum(e.previous), final: finNum(e.final), seq: seq++ });
        }
        const seen = new Set();
        const dedup = [];
        for (const ev of list) {
          const key = ev.resIdx + '|' + ev.kind + '|' + ev.start + '|' + (ev.amount === undefined ? 'u' : ev.amount);
          if (seen.has(key)) { reDedup++; continue; }
          seen.add(key);
          dedup.push(ev);
        }
        const groups = new Map();
        for (const ev of dedup) {
          if (ev.kind !== 0 && ev.kind !== 1) continue;
          const gk = ev.resIdx + '|' + ev.kind;
          if (!groups.has(gk)) groups.set(gk, []);
          groups.get(gk).push(ev);
        }
        const dropped = new Set();
        for (const evs of groups.values()) {
          const sorted = [...evs].sort((x, y) => (x.start - y.start) || (x.seq - y.seq));
          const sel = selectChain(sorted);
          if (sel.skipped) continue;
          const keep = new Set(sel.events);
          for (const ev of evs) if (!keep.has(ev)) dropped.add(ev);
          // 链唯一性（§1.6-3，v0.17 第二轮按新链算法同步、不弱化）：
          // 保留事件必须构成恰好一条单链（链头 1 个）。链接关系 = previous/final 连续性，或周期兜底链接
          // （start == 前一个.start + Δ 且 amount 相同；链重建允许的一类续链）。
          if (sel.events.length) {
            const delta = sel.delta;
            const isLink = (o, e) => (o.final !== undefined && e.previous !== undefined
              && e.start >= o.start && Math.abs(e.previous - o.final) <= CHAIN_EPS)
              || (delta !== null && delta > 0 && e.start === o.start + delta && e.amount === o.amount);
            const headCnt = sel.events.filter((e) => !sel.events.some((o) => o !== e && isLink(o, e))).length;
            if (headCnt !== 1) {
              fail(tag + ' 的特殊资源链不唯一（' + RES_NAMES[evs[0].resIdx] + '/kind' + evs[0].kind + '：保留 ' +
                sel.events.length + ' 条事件却有 ' + headCnt + ' 个链头；§1.3-4 只保留最长链）');
            }
          }
        }
        const dropN = dropped.size;
        if (dropN > 0) {
          reDropped += dropN;
          reWarn.push({ c: charName, a: srcAction.action, p: srcParams(srcAction), n: dropN });
        }
        const out = [];
        for (const ev of dedup) {
          if (dropped.has(ev)) continue;
          const t = [ev.resIdx, ev.kind, ev.start];
          if (ev.kind !== 2 && ev.kind !== 3) t.push(ev.amount);
          out.push({ t, seq: ev.seq });
        }
        out.sort((x, y) => (x.t[2] - y.t[2]) || (x.t[1] - y.t[1]) || (x.t[0] - y.t[0]) || (x.seq - y.seq));
        const expected = out.map((x) => x.t);
        const got = act.sr || [];
        if (!deepEq(got, expected)) {
          const at = expected.findIndex((t, k) => !deepEq(t, got[k]));
          fail(tag + ' 的 sr 与源数据复算不一致（落盘 ' + got.length + ' 条 / 复算 ' + expected.length + ' 条；首个差异 @' +
            (at < 0 ? '长度' : at + '：落盘 ' + JSON.stringify(got[at]) + ' / 复算 ' + JSON.stringify(expected[at])) + '）');
        }
      }
    }
    // 与落盘清洗统计对账（dedupExact / duplicatedChainDropped / chainWarn / 非 skill/burst 丢弃）
    if (rs && typeof rs === 'object') {
      check(rs.dedupExact === reDedup, 'stats.resources.dedupExact 与源数据复算不一致：' + rs.dedupExact + ' vs ' + reDedup);
      check(rs.duplicatedChainDropped === reDropped, 'stats.resources.duplicatedChainDropped 与源数据复算不一致：' + rs.duplicatedChainDropped + ' vs ' + reDropped);
      const norm = (x) => JSON.stringify([x.c, x.a, x.p || '', x.n]);
      const a1 = (rs.chainWarn || []).map(norm).sort();
      const a2 = reWarn.map(norm).sort();
      check(deepEq(a1, a2), 'stats.resources.chainWarn 与源数据复算不一致：' + JSON.stringify(a1) + ' vs ' + JSON.stringify(a2));
      // v0.17 第二轮 [A]：源数据里非 skill/burst 的资源事件必须已全部丢弃
      check(rs.droppedNonSkillActionEvents === reDropNonSkill,
        'stats.resources.droppedNonSkillActionEvents 与源数据复算不一致：' + rs.droppedNonSkillActionEvents + ' vs ' + reDropNonSkill);
      const canon = (obj) => Object.entries(obj || {}).sort((x, y) => (x[0] < y[0] ? -1 : 1));
      check(deepEq(canon(rs.droppedNonSkillByAction), canon(reDropByAction)),
        'stats.resources.droppedNonSkillByAction 与源数据复算不一致：' + JSON.stringify(rs.droppedNonSkillByAction) + ' vs ' + JSON.stringify(reDropByAction));
      // P3 Wave2：兹白源码规则驱动（sr 固定 []）的统计对账
      if (rs.ruleDriven && typeof rs.ruleDriven === 'object') {
        check(rs.ruleDriven.variants === reRuleDrivenVariants,
          'stats.resources.ruleDriven.variants 与源数据复算不一致：' + rs.ruleDriven.variants + ' vs ' + reRuleDrivenVariants);
        check(rs.ruleDriven.rawEvents === reRuleDrivenRaw,
          'stats.resources.ruleDriven.rawEvents 与源数据复算不一致：' + rs.ruleDriven.rawEvents + ' vs ' + reRuleDrivenRaw);
      }
      // v0.22 / 任务 C3：新增 TL_RES 角色不回放探针事件的统计对账
      check(rs.replaySkippedEvents === reSkipEvents,
        'stats.resources.replaySkippedEvents 与源数据复算不一致：' + rs.replaySkippedEvents + ' vs ' + reSkipEvents);
      check(deepEq(canon(rs.replaySkippedByResource), canon(reSkipByRes)),
        'stats.resources.replaySkippedByResource 与源数据复算不一致：' + JSON.stringify(rs.replaySkippedByResource) + ' vs ' + JSON.stringify(reSkipByRes));
    }
    ok.push('特殊资源（P3/§1）：TL_RES ' + RES_NAMES.length + ' 资源 / ' + Object.keys(RES_CHARS).length + ' 角色；' +
      srStat.variants + ' 个变体 / ' + srStat.events + ' 条 sr（源数据复算 ' + paired + ' 个变体逐条一致；去重 ' +
      reDedup + ' / 重复链丢弃 ' + reDropped + ' 条；非 skill/burst 动作丢弃事件 ' + reDropNonSkill + ' 条；资源门槛下限 ' +
      prStat.resourceMin + ' + 清零 ' + prStat.resourceConsumeAll + '；源码规则驱动忽略 sr 的变体 ' + reRuleDrivenVariants +
      ' 个 / 原始事件 ' + reRuleDrivenRaw + ' 条）');
  }

  // ---- 体积验收：v0.27 起按 Lead 确认的现行契约（历史接口文档 §数据规模、元素反应文档）：1.6MB 目标 / 2MB 硬上限；
  //      统一由下方 §9「体积」断言执行（>2MB 失败、>1.6MB warning、否则 ok），此处不再重复断言，避免双口径冲突。
  //      （历史：v0.23 曾用 <1MB 上限；v3.8 基线 1,019KB，v0.27 新增 TL_HP_MECH/TL_HP_META、TL_CONS_MECH 规则、
  //       §8 白名单/blocked/统计后 ~1.1MB。）
}

// ---------- 5. 编辑器角色映射覆盖 ----------
const editorChars = AVATARS.filter((a) => !a.virtual).map((a) => a.name);
const charSet = new Set(Object.keys(TL_CHARS));
const noTlSet = new Set(TL_NO_TIMELINE);
check(new Set(editorChars).size === editorChars.length, 'AVATARS 有重复角色名');
for (const name of editorChars) {
  if (name === '旅行者') continue;
  const inChars = charSet.has(name);
  const inNo = noTlSet.has(name);
  if (inChars && inNo) fail('角色同时出现在 TL_CHARS 与 TL_NO_TIMELINE：' + name);
  if (!inChars && !inNo) fail('编辑器角色既无时序数据也不在 TL_NO_TIMELINE：' + name);
  if (inChars && TL_ALIAS[name] !== TL_CHARS[name].gk) fail('TL_ALIAS[' + name + '] 与 TL_CHARS.gk 不一致');
}
for (const name of TL_NO_TIMELINE) {
  if (!editorChars.includes(name)) fail('TL_NO_TIMELINE 含编辑器里没有的角色：' + name);
  if (charSet.has(name)) fail('TL_NO_TIMELINE 角色不应在 TL_CHARS：' + name);
}
// 旅行者
const tvKeys = Object.keys(TL_TRAVELER).map(Number).sort((a, b) => a - b);
check(tvKeys.length === 7 && tvKeys.join(',') === '1,2,3,4,5,6,7', 'TL_TRAVELER 应完整覆盖 1..7（实际 ' + tvKeys.join(',') + '）');
for (const k of tvKeys) {
  const nm = TL_TRAVELER[k];
  if (!TL_CHARS[nm]) { fail('TL_TRAVELER[' + k + '] 指向不存在的 TL_CHARS 条目：' + nm); continue; }
  if (TL_CHARS[nm].el !== k) fail('TL_TRAVELER[' + k + '] 的元素号与条目 el 不一致');
  if (TL_CHARS[nm].n !== '旅行者') fail('TL_TRAVELER[' + k + '] 条目的 n 应为“旅行者”');
}
if (TL_ALIAS['旅行者']) fail('TL_ALIAS 不应包含旅行者（由 TL_TRAVELER 解析）');
check(!charSet.has('旅行者'), 'TL_CHARS 不应有裸“旅行者”键（应使用旅行者（元素）隐藏条目）');
// 统计一致性
const resolvedTraveler = tvKeys.length === 7 ? 1 : 0;
const mappedNormal = editorChars.filter((n) => n !== '旅行者' && charSet.has(n)).length;
const expectWith = mappedNormal + resolvedTraveler;
const expectNo = TL_NO_TIMELINE.length;
check(TL_META.stats.chars === charSet.size, 'TL_META.stats.chars 与实际不一致：' + TL_META.stats.chars + ' vs ' + charSet.size);
check(TL_META.stats.actions === TL_ACTIONS.length, 'TL_META.stats.actions 与实际不一致');
check(TL_META.stats.statuses === TL_STATUS_KEYS.length && TL_META.stats.statuses === Object.keys(TL_STATUSES).length,
  'TL_META.stats.statuses 与实际不一致');
check(TL_META.stats.withTimeline === expectWith, 'TL_META.stats.withTimeline 与实际不一致：' + TL_META.stats.withTimeline + ' vs ' + expectWith);
check(TL_META.stats.noTimeline === expectNo, 'TL_META.stats.noTimeline 与实际不一致：' + TL_META.stats.noTimeline + ' vs ' + expectNo);
check(expectWith + expectNo === editorChars.length, '有/无时序角色数之和应等于编辑器角色数（' + (expectWith + expectNo) + ' vs ' + editorChars.length + '）');
ok.push('编辑器角色覆盖：有数据 ' + expectWith + ' / 无数据 ' + expectNo + '（旅行者按 7 元素隐藏条目）');

// ---------- 6. TL_HOLD（v0.25 / Q104 逐角色 hold 语义重算） ----------
const fmtHoldTiers = (tiers) => (tiers || []).map((t) => t.p + '@' + t.holdMs).join('+') || '无表';
let holdChars = 0;
let holdTables = 0;
let holdTiers = 0;
let holdSkillTables = 0;
let holdAimTables = 0;
const holdTierOf = new Map();
for (const [name, h] of Object.entries(TL_HOLD)) {
  holdChars++;
  if (!charSet.has(name)) { fail('TL_HOLD 含未知角色：' + name); continue; }
  for (const [action, tiers] of Object.entries(h)) {
    if (action !== 'aim' && action !== 'skill') { fail('TL_HOLD[' + name + '] 未知动作：' + action); continue; }
    if (!Array.isArray(tiers) || tiers.length < 2) { fail('TL_HOLD[' + name + '][' + action + '] 少于 2 档（应 tap + 至少 1 个长按档）'); continue; }
    holdTables++;
    if (action === 'aim') holdAimTables++; else holdSkillTables++;
    holdTiers += tiers.length;
    const acts = TL_CHARS[name].actions.map((i) => TL_ACTIONS[i]).filter((a) => a.a === action);
    let prev = -1;
    let prevEntry = -1;
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti];
      const tag = 'TL_HOLD[' + name + '][' + action + '] 第 ' + ti + ' 档';
      if (!t || typeof t !== 'object') { fail(tag + ' 不是对象'); continue; }
      if (ti === 0) {
        if (t.p !== '' || t.holdMs !== 0) fail(tag + ' 必须是 tap（p=""、holdMs=0），实际 ' + JSON.stringify(t));
        if (t.releaseFrame !== undefined && (!isInt(t.releaseFrame) || t.releaseFrame <= 0)) fail(tag + ' tap releaseFrame 非法：' + t.releaseFrame);
        // v0.29：tap entry —— skill=0；aim=首 hitmark 证据帧（=releaseFrame）。
        if (t.entry !== undefined) {
          if (action === 'aim') {
            if (!isInt(t.entry) || t.entry <= 0 || t.entry !== t.releaseFrame) fail(tag + ' aim tap entry 应 = releaseFrame（首 hitmark 证据帧）：' + t.entry + ' vs ' + t.releaseFrame);
          } else if (t.entry !== 0) fail(tag + ' skill tap entry 应为 0：' + t.entry);
        }
      } else {
        if (!/^hold=[12]$/.test(t.p || '')) fail(tag + ' p 非法：' + JSON.stringify(t.p));
        if (!isInt(t.holdMs) || t.holdMs <= 0) fail(tag + ' holdMs 非法（长按档必须 > 0）：' + t.holdMs);
        if (t.holdMs <= prev) fail(tag + ' holdMs 非严格升序（' + prev + ' → ' + t.holdMs + '）');
        // v0.25 / Q104：阈值必须由正 releaseFrame（证据帧）换算，holdMs = round(frame×1000/60)，不允许猜测值。
        if (!isInt(t.releaseFrame) || t.releaseFrame <= 0) fail(tag + ' 缺正 releaseFrame 证据帧：' + JSON.stringify(t));
        else if (t.holdMs !== Math.round((t.releaseFrame * 1000) / 60)) fail(tag + ' holdMs 应 = round(releaseFrame×1000/60)：' + t.holdMs + ' vs ' + Math.round((t.releaseFrame * 1000) / 60));
        // v0.29 / 规则 B：entry = 阶段进入帧（选择/e(hold) 阈值）—— 必须为正整数、<= 证据帧、严格升序；具体值在下方按规则复算。
        if (!isInt(t.entry) || t.entry <= 0) fail(tag + ' 缺正 entry 阶段进入帧：' + JSON.stringify(t));
        else {
          if (t.entry > t.releaseFrame) fail(tag + ' entry 应 <= releaseFrame 证据帧：' + t.entry + ' > ' + t.releaseFrame);
          // skill 档必须严格升序；aim 允许 tap 与 hold=1 证据帧相同（如赛索斯 16/16），引擎 _beginHold 会把后档顺延 +1（16→17）。
          if (t.entry < prevEntry || (action !== 'aim' && t.entry <= prevEntry)) fail(tag + ' entry 非严格升序（' + prevEntry + ' → ' + t.entry + '）');
        }
      }
      prev = t.holdMs;
      if (isInt(t.entry)) prevEntry = t.entry;
      if (!acts.some((a) => a.p === t.p)) fail(tag + ' 档位 ' + JSON.stringify(t.p) + ' 没有对应动作变体');
      holdTierOf.set(name + '|' + action + '|' + t.p, t);
    }
    // v0.25 / Q104：skill 只允许 tap+hold=1 或 tap+hold=1+hold=2（禁止 hold=2 单独成档、禁止硬拆多档）
    if (action === 'skill') {
      if (tiers.length > 3) fail('TL_HOLD[' + name + '][skill] 超过 3 档（只允许 stage 两档）：' + fmtHoldTiers(tiers));
      if (tiers.length === 3 && !(tiers[1].p === 'hold=1' && tiers[2].p === 'hold=2')) fail('TL_HOLD[' + name + '][skill] 3 档必须为 tap/hold=1/hold=2：' + fmtHoldTiers(tiers));
      if (tiers.length === 2 && tiers[1].p !== 'hold=1') fail('TL_HOLD[' + name + '][skill] 2 档必须为 tap/hold=1：' + fmtHoldTiers(tiers));
    }
  }
}
// v0.25 / Q104：TL_HOLD 可对账统计（stats.hold）与逐档证据：
//   modelChars（stage/boolean/duration/ignore 分区）→ skill 表形态；aimChars → aim 表；tiersDetail ↔ 非 tap 档位；
//   dropped ↔ 旧有但 Q104 删除的档位；legacy ↔ 旧 Q100 逻辑复算（121 角色 / 141 表 / 330 档）。
{
  const hs = TL_META.stats.hold;
  check(hs && typeof hs === 'object', 'stats.hold 缺失（v0.25 / Q104 重算统计）');
  if (hs && typeof hs === 'object') {
    check(hs.chars === holdChars, 'stats.hold.chars 与实际不一致：' + hs.chars + ' vs ' + holdChars);
    check(hs.tables === holdTables, 'stats.hold.tables 与实际不一致：' + hs.tables + ' vs ' + holdTables);
    check(hs.tiers === holdTiers, 'stats.hold.tiers 与实际不一致：' + hs.tiers + ' vs ' + holdTiers);
    check(hs.skillTables === holdSkillTables, 'stats.hold.skillTables 与实际不一致：' + hs.skillTables + ' vs ' + holdSkillTables);
    check(hs.aimTables === holdAimTables, 'stats.hold.aimTables 与实际不一致：' + hs.aimTables + ' vs ' + holdAimTables);
    // ---------- modelChars 分区 = 全部角色 ----------
    const mc = hs.modelChars && typeof hs.modelChars === 'object' ? hs.modelChars : null;
    check(!!mc, 'stats.hold.modelChars 缺失');
    const modelOf = new Map();
    if (mc) {
      for (const k of ['stage', 'boolean', 'duration', 'ignore']) {
        const arr = Array.isArray(mc[k]) ? mc[k] : null;
        check(!!arr, 'stats.hold.modelChars.' + k + ' 应为数组');
        if (!arr) continue;
        for (const c of arr) {
          check(!!TL_CHARS[c], 'stats.hold.modelChars.' + k + ' 含未知角色：' + c);
          check(!modelOf.has(c), 'stats.hold.modelChars 角色重复：' + c);
          modelOf.set(c, k);
        }
      }
      check(modelOf.size === Object.keys(TL_CHARS).length, 'stats.hold.modelChars 应覆盖全部 ' + Object.keys(TL_CHARS).length + ' 角色，实际 ' + modelOf.size);
    }
    // ---------- 行为签名（与 gen 同口径：剔除 rf/sc/pa/hxd 探针噪声） ----------
    const BEHAV = ['al', 'cq', 'f', 'hm', 'ef', 'cd', 'en', 'air', 'pr', 'sr'];
    const behSig = (rec) => { const o = {}; for (const k of BEHAV) if (rec[k] !== undefined) o[k] = rec[k]; return JSON.stringify(o); };
    const behSet = (c, action, p) => new Set(TL_CHARS[c].actions.map((i) => TL_ACTIONS[i]).filter((a) => a.a === action && (a.p || '') === p).map(behSig));
    const eqSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    // ---------- 模型 ↔ 表形态 + 行为复核 ----------
    for (const [c, k] of modelOf) {
      if (c === '伊法' || c === '基尼奇') { /* 允许 ignore：源码读 hold 但仅 NS / 仅起手延迟，见 dropped 证据 */ }
      const tiers = TL_HOLD[c] && TL_HOLD[c].skill;
      if (k === 'ignore') {
        check(!tiers, 'modelChars.ignore 角色不应有 skill 档位表：' + c + ' 实际 ' + fmtHoldTiers(tiers));
        continue;
      }
      check(Array.isArray(tiers), 'modelChars.' + k + ' 角色缺 skill 档位表：' + c);
      if (!Array.isArray(tiers)) continue;
      if (k === 'stage') {
        check(tiers.length === 3 && tiers[1].p === 'hold=1' && tiers[2].p === 'hold=2', 'stage 角色必须 tap/hold=1/hold=2：' + c + ' 实际 ' + fmtHoldTiers(tiers));
        check(!eqSet(behSet(c, 'skill', 'hold=1'), behSet(c, 'skill', 'hold=2')), 'stage 角色 hold=1 与 hold=2 行为应不同：' + c);
        check(!eqSet(behSet(c, 'skill', 'hold=1'), behSet(c, 'skill', '')), 'stage 角色 hold=1 应与 tap 不同：' + c);
      } else {
        check(tiers.length === 2 && tiers[1].p === 'hold=1', k + ' 角色必须 tap/hold=1 单长按档：' + c + ' 实际 ' + fmtHoldTiers(tiers));
        // 伊法 nsConditional：非 NS 下 hold=1 与 tap 全等（差异只在 NS 内，由 Q102 引擎合成 skillPlunge）；不要求 tap 行为不同。
        if (c !== '伊法') check(!eqSet(behSet(c, 'skill', 'hold=1'), behSet(c, 'skill', '')), k + ' 角色 hold=1 应与 tap 行为不同：' + c);
        if (k === 'duration') {
          // duration 型不得出现 hold=2 档（hold 数值=持续帧数，不是离散档）
          check(!tiers.some((t) => t.p === 'hold=2'), 'duration 角色不应有 hold=2 档：' + c);
        }
      }
    }
    // ---------- aimChars ↔ aim 表 ----------
    const aimChars = Array.isArray(hs.aimChars) ? hs.aimChars : null;
    check(!!aimChars, 'stats.hold.aimChars 缺失');
    if (aimChars) {
      const actualAim = Object.entries(TL_HOLD).filter(([, h]) => h.aim).map(([c]) => c).sort();
      check(JSON.stringify(aimChars.slice().sort()) === JSON.stringify(actualAim),
        'stats.hold.aimChars 与实际 aim 表不一致：' + JSON.stringify(aimChars.slice().sort()) + ' vs ' + JSON.stringify(actualAim));
      for (const c of aimChars) {
        const t = TL_HOLD[c] && TL_HOLD[c].aim;
        check(Array.isArray(t), 'stats.hold.aimChars 角色缺 aim 表：' + c);
        if (!Array.isArray(t)) continue;
        check(t.length >= 2 && t.length <= 3 && t[0].p === '' && t[1].p === 'hold=1' && (t.length < 3 || t[2].p === 'hold=2'),
          'aim 表必须 tap + hold=1 [+ hold=2]：' + c + ' 实际 ' + fmtHoldTiers(t));
      }
    }
    // ---------- source 口径 ----------
    const src = hs.source && typeof hs.source === 'object' ? hs.source : null;
    check(!!src, 'stats.hold.source 缺失');
    if (src) {
      check(typeof src.root === 'string' && !!src.root, 'stats.hold.source.root 缺失');
      check(isInt(src.mappedGks) && src.mappedGks > 0, 'stats.hold.source.mappedGks 非法');
      check(isInt(src.skillHoldReadGks) && src.skillHoldReadGks >= 0, 'stats.hold.source.skillHoldReadGks 非法');
      check(isInt(src.holdReadAnyGks) && src.holdReadAnyGks >= 0, 'stats.hold.source.holdReadAnyGks 非法');
      check(src.skillHoldReadGks <= src.holdReadAnyGks && src.holdReadAnyGks <= src.mappedGks, 'stats.hold.source 计数关系非法');
      check(typeof src.rule === 'string' && src.rule.length > 20, 'stats.hold.source.rule 缺失');
    }
    // ---------- legacy 旧值对比 ----------
    const legacy = hs.legacy && typeof hs.legacy === 'object' ? hs.legacy : null;
    check(!!legacy && isInt(legacy.chars) && isInt(legacy.tables) && isInt(legacy.tiers), 'stats.hold.legacy 缺失');
    // ---------- tiersDetail ↔ TL_HOLD 非 tap 档位 ----------
    const td = Array.isArray(hs.tiersDetail) ? hs.tiersDetail : null;
    check(!!td, 'stats.hold.tiersDetail 应为数组');
    const tdMap = new Map();
    const oldByKey = new Map();   // c|a -> 旧档位列表（来自 tiersDetail.old / dropped.old）
    for (const d of td || []) {
      if (!d || typeof d !== 'object') { fail('tiersDetail 条目非对象'); continue; }
      const key = d.c + '|' + d.a + '|' + d.p;
      check(!!TL_CHARS[d.c], 'tiersDetail 含未知角色：' + d.c);
      check(d.a === 'aim' || d.a === 'skill', 'tiersDetail 动作非法：' + d.a);
      check(!tdMap.has(key), 'tiersDetail 档位重复：' + key);
      tdMap.set(key, d);
      check(isInt(d.holdMs) && d.holdMs > 0, 'tiersDetail.holdMs 非法：' + key);
      check(isInt(d.frame) && d.frame > 0, 'tiersDetail.frame 非法：' + key);
      check(d.holdMs === Math.round((d.frame * 1000) / 60), 'tiersDetail.holdMs 应 = round(frame×1000/60)：' + key + ' ' + d.holdMs + ' vs ' + Math.round((d.frame * 1000) / 60));
      // v0.29：entry（阶段进入帧）与 entryMs；entry 由下方与 TL_ACTIONS 的 CD 起 + 证据帧独立复算。
      check(isInt(d.entry) && d.entry > 0 && d.entry <= d.frame, 'tiersDetail.entry 非法：' + key + ' -> ' + d.entry + '（应 1..frame）');
      check(d.entryMs === Math.round((d.entry * 1000) / 60), 'tiersDetail.entryMs 应 = round(entry×1000/60)：' + key);
      check(['src-hitmark', 'hm-snap', 'hm-dmg', 'ef-start', 'sr-gain'].includes(d.basis), 'tiersDetail.basis 非法：' + key + ' -> ' + d.basis);
      check(typeof d.detail === 'string' && d.detail.length > 0, 'tiersDetail.detail 缺失：' + key);
      check(typeof d.src === 'string' && d.src.length > 0, 'tiersDetail.src 缺失：' + key);
      check(['stage', 'boolean', 'duration', 'aim'].includes(d.model), 'tiersDetail.model 非法：' + key + ' -> ' + d.model);
      if (d.a === 'aim') check(d.model === 'aim', 'aim 档位 model 应为 aim：' + key);
      else check(d.model === modelOf.get(d.c), 'skill 档位 model 应与 modelChars 一致：' + key + ' ' + d.model + ' vs ' + modelOf.get(d.c));
      check(Array.isArray(d.old), 'tiersDetail.old 应为旧档位数组：' + key);
      if (Array.isArray(d.old)) oldByKey.set(d.c + '|' + d.a, d.old);
    }
    const nonTapKeys = new Set();
    for (const [name, h] of Object.entries(TL_HOLD)) for (const [action, tiers] of Object.entries(h)) for (const t of tiers) {
      if (t.p !== '') nonTapKeys.add(name + '|' + action + '|' + t.p);
    }
    for (const key of nonTapKeys) {
      const d = tdMap.get(key);
      check(!!d, 'TL_HOLD 非 tap 档位缺 tiersDetail 证据：' + key);
      if (d) {
        const t = holdTierOf.get(key);
        check(t && t.holdMs === d.holdMs && t.releaseFrame === d.frame, 'tiersDetail 与 TL_HOLD 档位不一致：' + key);
        check(t && t.entry === d.entry, 'tiersDetail 与 TL_HOLD 档位 entry 不一致：' + key + ' ' + (t && t.entry) + ' vs ' + d.entry);
        // v0.29 / 规则 B 独立复算：duration/aim → entry = 证据帧；stage/boolean/nsConditional → entry = min(本档 CD 起, 证据帧)。
        const [cn, ca, cp] = key.split('|');
        const vs = TL_CHARS[cn].actions.map((i) => TL_ACTIONS[i]).filter((v) => v.a === ca && (v.p || '') === cp);
        let cdMin = null;
        for (const v of vs) for (const cd of (v.cd || [])) {
          if (!Array.isArray(cd) || !((Number(cd[2]) || 0) > 0)) continue;
          const s = Number(cd[1]) || 0;
          if (cdMin === null || s < cdMin) cdMin = s;
        }
        const expEntry = (d && (d.model === 'duration' || ca === 'aim')) ? d.frame : Math.min(d.frame, cdMin === null ? d.frame : cdMin);
        check(d.entry === expEntry, 'entry 与规则 B 复算不一致：' + key + ' entry=' + d.entry + ' 期望=' + expEntry + '（model=' + (d && d.model) + '，本档 CD 起=' + (cdMin === null ? '无' : cdMin) + '，证据帧=' + d.frame + '）');
      }
    }
    check(tdMap.size === nonTapKeys.size, 'tiersDetail 条数应 = 非 tap 档位数：' + tdMap.size + ' vs ' + nonTapKeys.size);
    // ---------- dropped ↔ 旧有但删除的档位 ----------
    const dropped = Array.isArray(hs.dropped) ? hs.dropped : null;
    check(!!dropped, 'stats.hold.dropped 应为数组');
    const droppedIgnore = new Set();
    for (const d of dropped || []) {
      if (!d || typeof d !== 'object') { fail('dropped 条目非对象'); continue; }
      check(!!TL_CHARS[d.c], 'dropped 含未知角色：' + d.c);
      check(d.a === 'aim' || d.a === 'skill', 'dropped 动作非法：' + d.a);
      check(['ignore-hold', 'hold-equals-tap', 'hold2-equals-hold1', 'no-evidence', 'non-monotonic', 'variant-missing', 'hold2-probe-only'].includes(d.reason), 'dropped.reason 非法：' + d.c + ' -> ' + d.reason);
      check(Array.isArray(d.old), 'dropped.old 应为旧档位数组：' + d.c + '/' + d.a);
      if (Array.isArray(d.old)) oldByKey.set(d.c + '|' + d.a, d.old);
      check(typeof d.src === 'string' && d.src.length > 0, 'dropped.src 缺失：' + d.c);
      const tierKeys = d.p === 'hold=1/2' ? ['hold=1', 'hold=2'] : [d.p];
      for (const p of tierKeys) {
        const key = d.c + '|' + d.a + '|' + p;
        check(!holdTierOf.has(key), 'dropped 档位仍在 TL_HOLD 中：' + key + '（' + d.reason + '）');
      }
      if (d.a === 'skill' && d.reason === 'ignore-hold') {
        droppedIgnore.add(d.c);
        check(!(TL_HOLD[d.c] && TL_HOLD[d.c].skill), 'ignore-hold 角色不应有 skill 档位表：' + d.c);
        const lt = Array.isArray(d.old) ? d.old : [];
        check(lt.some((t) => t.p === 'hold=1' || t.p === 'hold=2'), 'ignore-hold 角色的旧表应含 hold 档：' + d.c + ' 旧 ' + fmtHoldTiers(lt));
      }
      if (d.a === 'skill' && d.reason === 'hold2-probe-only') {
        check(d.c === '伊法' && d.p === 'hold=2', 'hold2-probe-only 只应出现在伊法 hold=2：' + d.c + '/' + d.p);
        check(modelOf.get(d.c) === 'boolean', '伊法应归 boolean（nsConditional）：' + d.c + ' 实际 ' + modelOf.get(d.c));
        check(!holdTierOf.has(d.c + '|skill|hold=2'), '伊法 hold=2 探针假档不应留在 TL_HOLD：' + d.c);
      }
    }
    // ignore 角色集合涵盖两类：旧 Q100 曾建 skill 表、后来删掉全部档位的角色（有 ignore-hold 记录）；
    // 以及本次新提取、从未进入旧档位表的角色（只进 ignore，没有 dropped 旧档）。旧角色必须两者一一对应。
    const ignoreSet = new Set((mc && mc.ignore) || []);
    const legacyIgnore = new Set([...ignoreSet].filter((c) => droppedIgnore.has(c)));
    const newIgnore = [...ignoreSet].filter((c) => !droppedIgnore.has(c));
    check([...droppedIgnore].every((c) => ignoreSet.has(c)) && legacyIgnore.size === droppedIgnore.size,
      'dropped(ignore-hold) 必须是 modelChars.ignore 的子集：ignore ' + ignoreSet.size + ' vs dropped ' + droppedIgnore.size);
    check(newIgnore.length === Object.keys(TL_CHARS).length - (legacy.chars | 0) && newIgnore.every((c) => !(TL_HOLD[c] && TL_HOLD[c].skill)),
      '新增角色只能进 ignore、不能伪造旧档位 dropped：legacy ' + JSON.stringify(legacy) + '，ignore ' + ignoreSet.size + '，droppedIgnore ' + droppedIgnore.size + '，newIgnore ' + JSON.stringify(newIgnore));
    // ---------- 与旧值对比：old 列表汇总应 = legacy（121 角色 / 141 表 / 330 档） ----------
    if (legacy) {
      let oldTables2 = 0, oldTiers2 = 0;
      for (const [k, old] of oldByKey) {
        if (!Array.isArray(old) || !old.length) { fail('旧档位列表为空：' + k); continue; }
        oldTables2++;
        let pv = -1;
        for (const t of old) {
          if (!t || typeof t.p !== 'string' || !isInt(t.holdMs) || t.holdMs < 0) { fail('旧档位条目非法：' + k + ' ' + JSON.stringify(t)); continue; }
          if (t.holdMs <= pv) fail('旧档位 holdMs 非严格升序：' + k + ' ' + JSON.stringify(old));
          pv = t.holdMs;
        }
        oldTiers2 += old.length;
        check(old[0].p === '', '旧档位首档应为 tap：' + k);
      }
      check(oldTables2 === legacy.tables && oldTiers2 === legacy.tiers,
        'old 列表汇总应 = stats.hold.legacy：表 ' + oldTables2 + ' vs ' + legacy.tables + '；档 ' + oldTiers2 + ' vs ' + legacy.tiers);
      check(oldByKey.size === legacy.tables,
        'old 覆盖应 = 旧基线的 ' + legacy.tables + ' 张表（新增角色无旧表）：实际 ' + oldByKey.size);
    }
    // ---------- eHold1000（BGI 通用 e(hold)=1000ms 落档对比）：用 old 列表 + 新 TL_HOLD 独立复算 ----------
    // v0.29：新选档 = 按 TL_HOLD.entry（阶段进入帧）≤1000ms 的最高档（与引擎 _holdTier 同口径）；old 仍按旧 Q100 holdMs。
    const e1000 = hs.eHold1000 && typeof hs.eHold1000 === 'object' ? hs.eHold1000 : null;
    check(!!e1000, 'stats.hold.eHold1000 缺失（BGI e(hold)=1000ms 落档清单）');
    if (e1000) {
      check(e1000.ms === 1000, 'stats.hold.eHold1000.ms 应为 1000：' + e1000.ms);
      const pick1000 = (tiers) => { let pick = tiers[0]; for (const t of tiers) if (1000 + 0.5 >= (Number(t.holdMs) || 0)) pick = t; return pick; };
      const pick1000Entry = (tiers) => {
        let pick = tiers[0];
        for (const t of tiers) {
          const needMs = (t.entry !== undefined && t.entry !== null) ? Math.round((Number(t.entry) * 1000) / 60) : (Number(t.holdMs) || 0);
          if (1000 + 0.5 >= needMs) pick = t;
        }
        return pick;
      };
      const expChanged = [];
      const expFall = [];
      for (const c of Object.keys(TL_CHARS)) {
        const oldT = oldByKey.get(c + '|skill');
        const oldPick = oldT ? pick1000(oldT) : null;
        const oldP = oldPick ? (oldPick.p || '') : '';
        const oldHoldMs = oldPick ? oldPick.holdMs : 0;
        let newP = '', newHoldMs = 0, newEntryFrames = 0;
        const tiers = TL_HOLD[c] && TL_HOLD[c].skill;
        if (Array.isArray(tiers)) {
          const np = pick1000Entry(tiers);
          newP = np.p || '';
          newEntryFrames = (np.entry !== undefined && np.entry !== null) ? (Number(np.entry) || 0) : 0;
          newHoldMs = Math.round((newEntryFrames * 1000) / 60);
        }
        // 无 skill 表：v0.25/Q104 引擎 _holdTier 回退 tap（p=''）——e(hold)=1000ms 也落 tap。
        if (oldP !== newP) {
          expChanged.push({ c, oldP, oldHoldMs, newP, newHoldMs, newEntryFrames });
          if (oldP !== '' && newP === '') expFall.push(c);
        }
      }
      expChanged.sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
      const gotChanged = (Array.isArray(e1000.changed) ? e1000.changed : []).map((x) => ({ c: x.c, oldP: x.oldP, oldHoldMs: x.oldHoldMs, newP: x.newP, newHoldMs: x.newHoldMs, newEntryFrames: x.newEntryFrames }));
      check(JSON.stringify(gotChanged) === JSON.stringify(expChanged),
        'eHold1000.changed 与“旧表→新表”复算不一致：got ' + JSON.stringify(gotChanged) + ' vs exp ' + JSON.stringify(expChanged));
      const gotFall = (Array.isArray(e1000.fallToTap) ? e1000.fallToTap : []).map((x) => x.c).sort();
      check(JSON.stringify(gotFall) === JSON.stringify(expFall.slice().sort()),
        'eHold1000.fallToTap 与复算不一致：got ' + JSON.stringify(gotFall) + ' vs exp ' + JSON.stringify(expFall.slice().sort()));
      const expAbove = [];
      for (const [c, h] of Object.entries(TL_HOLD)) for (const t of (h.skill || [])) {
        if (t.p === '') continue;
        const eMs = Math.round((Number(t.entry) || 0) * 1000 / 60);
        if (eMs > 1000) expAbove.push(c + '|' + t.p + '|' + eMs);
      }
      const gotAbove = (Array.isArray(e1000.above1000) ? e1000.above1000 : []).map((x) => x.c + '|' + x.p + '|' + x.entryMs);
      check(JSON.stringify(gotAbove.slice().sort()) === JSON.stringify(expAbove.slice().sort()),
        'eHold1000.above1000 与 TL_HOLD 中 entry >1000ms 的 skill 档不一致：got ' + JSON.stringify(gotAbove.slice().sort()) + ' vs exp ' + JSON.stringify(expAbove.slice().sort()));
      check(typeof e1000.rule === 'string' && e1000.rule.length > 10, 'eHold1000.rule 缺失');
    }
    // ---------- approximations（剩余近似登记；不声称精确） ----------
    const approx = Array.isArray(hs.approximations) ? hs.approximations : null;
    check(!!approx && approx.length >= 4, 'stats.hold.approximations 缺失或过少（应登记阈值语义 / duration 样本 / ignore 兜底 / 伊法 NS）');
    if (approx) {
      const ids = new Set(approx.map((x) => x && x.id));
      for (const id of ['release-threshold-semantics', 'duration-hold1-sample', 'ignore-hold-fallback', 'ifa-ns-conditional']) check(ids.has(id), 'stats.hold.approximations 缺 ' + id);
      for (const a of approx) {
        if (!a || typeof a !== 'object') { fail('approximations 条目非对象'); continue; }
        check(typeof a.id === 'string' && typeof a.desc === 'string' && a.desc.length > 20, 'approximations 条目缺 id/desc：' + JSON.stringify(a).slice(0, 100));
        check(typeof a.affects === 'string' && a.affects.length > 0, 'approximations.affects 缺失：' + a.id);
        if (a.id === 'duration-hold1-sample') check(JSON.stringify((a.chars || []).slice().sort()) === JSON.stringify(((mc && mc.duration) || []).slice().sort()), 'duration approximation.chars 应与 modelChars.duration 一致');
        if (a.id === 'ignore-hold-fallback') check(JSON.stringify((a.chars || []).slice().sort()) === JSON.stringify(((mc && mc.ignore) || []).slice().sort()), 'ignore approximation.chars 应与 modelChars.ignore 一致');
        if (a.id === 'ifa-ns-conditional') check(JSON.stringify((a.chars || []).slice().sort()) === JSON.stringify(['伊法']), 'ifa approximation.chars 应为 [伊法]');
      }
    }
    // ---------- 原始数据证据复算（gcsim-extract characters/*.json；可读时执行） ----------
    const gcsimRoot = TL_META.sources && typeof TL_META.sources.gcsim === 'string' ? TL_META.sources.gcsim : '';
    const rawDir = [path.join(gcsimRoot, 'data', 'characters'), path.join(gcsimRoot, 'characters')].find((p) => gcsimRoot && fs.existsSync(p)) || '';
    const mainRoot = src && src.root ? path.resolve(ROOT, src.root) : '';
    const charsRoot = mainRoot ? path.join(mainRoot, 'internal', 'characters') : '';
    const mainReadable = !!charsRoot && fs.existsSync(charsRoot);
    if (!rawDir) {
      warn('找不到 gcsim 源数据目录，跳过 Q104 阈值证据的原始数据复算（检查 TL_META.sources.gcsim）');
    } else {
      const rawCache = new Map();
      const rawOf = (gk) => {
        if (rawCache.has(gk)) return rawCache.get(gk);
        let j = null;
        try { j = JSON.parse(fs.readFileSync(path.join(rawDir, gk + '.json'), 'utf8')); } catch (e) { j = null; }
        rawCache.set(gk, j);
        return j;
      };
      const rawP = (a) => (a.params && typeof a.params === 'object' && a.params.hold !== undefined ? (Number(a.params.hold) > 0 ? 'hold=' + Number(a.params.hold) : '') : '');
      const ownAllow = { aim: new Set(['aim']), skill: new Set(['skill', 'aim']) };
      const rawEvOf = (a, action, hitIndex) => {
        const hs = (a.hitmarks || [])
          .filter((h) => Number(h.snapshot_delay) >= 0)
          .filter((h) => { const info = hitIndex.get(h.ability); if (!info) return true; for (const t of info.types) if (!ownAllow[action].has(t)) return false; return true; })
          .map((h) => { const snap = Number(h.snapshot_delay) || 0; const dmg = Number(h.damage_delay) || 0; return { f: snap > 0 ? snap : dmg, snap, ability: h.ability }; })
          .filter((x) => x.f > 0).sort((x, y) => x.f - y.f);
        if (hs.length) return { frame: hs[0].f, basis: hs[0].snap > 0 ? 'hm-snap' : 'hm-dmg' };
        const efs = (a.effects || []).map((e) => ({ f: Number(e.start_delay) || 0 })).filter((x) => x.f > 0).sort((x, y) => x.f - y.f);
        if (efs.length) return { frame: efs[0].f, basis: 'ef-start' };
        const srs = (a.special_resources || []).map((e) => ({ f: Number(e.start_delay) || 0 })).filter((x) => x.f > 0).sort((x, y) => x.f - y.f);
        if (srs.length) return { frame: srs[0].f, basis: 'sr-gain' };
        return null;
      };
      let checkedRaw = 0;
      for (const d of td || []) {
        const ch = TL_CHARS[d.c];
        if (!ch) continue;
        const rawChar = rawOf(ch.gk);
        if (!rawChar) { fail('原始数据缺失：' + d.c + ' (' + ch.gk + '.json)'); continue; }
        const hitIndex = new Map();
        for (const a of rawChar.actions) for (const h of (a.hitmarks || [])) {
          if (!hitIndex.has(h.ability)) hitIndex.set(h.ability, { types: new Set() });
          hitIndex.get(h.ability).types.add(a.action);
        }
        const cands = (rawChar.actions || []).filter((a) => a.action === d.a && rawP(a) === d.p);
        check(cands.length > 0, '原始数据无对应变体：' + d.c + '/' + d.a + '/' + d.p);
        if (!cands.length) continue;
        checkedRaw++;
        if (d.basis === 'src-hitmark') {
          // 源码 hitmark 常量覆盖（希格雯 / 伊法）：优先 raw 存在 damage_delay==frame 的 hitmark（不要求是“自身 hitmark”）；
          // 伊法 NS 内 skillPlunge 不在 raw 的 hold=1 变体里（由 Q102 合成），退回源码常量行验证（src 指向 <path>:<line> 且该行含 `= <frame>`）。
          const hit = cands.some((a) => (a.hitmarks || []).some((h) => Number(h.damage_delay) === d.frame));
          let srcOk = false;
          if (!hit && mainReadable && typeof d.src === 'string') {
            const mm = d.src.match(/^(.+?):(\d+)$/);
            if (mm) {
              const fp = path.join(charsRoot, mm[1]);
              if (fs.existsSync(fp)) {
                const line = (fs.readFileSync(fp, 'utf8').split(/\r?\n/)[Number(mm[2]) - 1] || '').trim();
                srcOk = /=\s*\d+/.test(line) && line.includes(String(d.frame));
              }
            }
          }
          check(hit || srcOk, 'src-hitmark 档位在 raw hitmarks 找不到 damage_delay=' + d.frame + '，源码常量行也未验证通过：' + d.c + '/' + d.a + '/' + d.p + '（src=' + d.src + '）');
        } else {
          const evs = cands.map((a) => rawEvOf(a, d.a, hitIndex)).filter(Boolean).sort((x, y) => x.frame - y.frame);
          check(evs.length > 0, 'raw 无 hitmark/effect/sr 证据：' + d.c + '/' + d.a + '/' + d.p);
          if (evs.length) {
            check(evs[0].frame === d.frame && evs[0].basis === d.basis,
              '阈值证据与 raw 复算不一致：' + d.c + '/' + d.a + '/' + d.p + ' gen=' + d.basis + '@' + d.frame + ' raw=' + evs[0].basis + '@' + evs[0].frame);
          }
        }
      }
      // 逐角色语义与源码读取一致性（gcsim-main 可读时）：有 skill 表 ⇒ skill.go 读 p["hold"]；源码读 hold 但无表 ⇒ 必须在 ignore 且 dropped 留痕
      if (src && src.root) {
        if (!mainReadable) {
          warn('找不到 gcsim-main 源码目录（' + mainRoot + '），跳过 hold 语义源码一致性复核');
        } else {
          const dirByGk = new Map();
          const walk = (dir) => {
            for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
              const p = path.join(dir, ent.name);
              if (ent.isDirectory()) walk(p);
              else { const m = ent.name.match(/^zz_(.+)\.dm\.go$/); if (m && !dirByGk.has(m[1])) dirByGk.set(m[1], path.dirname(p)); }
            }
          };
          walk(charsRoot);
          const readRe = /p\[\s*"hold"\s*\]|Param\[\s*"hold"\s*\]/;
          const skillHoldRe = /p\[\s*"hold"\s*\]/;
          let mapped = 0, skillReadCnt = 0, anyReadCnt = 0;
          const skillReadSet = new Set();
          for (const [gk, dir] of dirByGk) {
            mapped++;
            const rel = path.relative(charsRoot, dir).replace(/\\/g, '/');
            const files = [];
            if (rel.startsWith('traveler/')) {
              const m = rel.match(/^traveler\/([^/]+)\//);
              const cd = m ? path.join(charsRoot, 'traveler', 'common', m[1]) : null;
              if (cd && fs.existsSync(cd)) for (const f of fs.readdirSync(cd)) if (f.endsWith('.go')) files.push({ abs: path.join(cd, f), isSkill: f === 'skill.go' });
            }
            for (const f of fs.readdirSync(dir)) if (f.endsWith('.go') && !f.startsWith('zz_')) files.push({ abs: path.join(dir, f), isSkill: f === 'skill.go' });
            let sk = false, any = false;
            for (const f of files) {
              const lines = fs.readFileSync(f.abs, 'utf8').split(/\r?\n/);
              for (const line of lines) {
                const t = line.trim();
                if (!t || t.startsWith('//')) continue;
                if (!readRe.test(line)) continue;
                any = true;
                if (f.isSkill && skillHoldRe.test(line)) sk = true;
              }
            }
            if (sk) { skillReadCnt++; skillReadSet.add(gk); }
            if (any) anyReadCnt++;
          }
          if (src) {
            check(mapped === src.mappedGks, 'stats.hold.source.mappedGks 与源码复算不一致：' + src.mappedGks + ' vs ' + mapped);
            check(skillReadCnt === src.skillHoldReadGks, 'stats.hold.source.skillHoldReadGks 与源码复算不一致：' + src.skillHoldReadGks + ' vs ' + skillReadCnt);
            check(anyReadCnt === src.holdReadAnyGks, 'stats.hold.source.holdReadAnyGks 与源码复算不一致：' + src.holdReadAnyGks + ' vs ' + anyReadCnt);
          }
          let withTableNoRead = 0, readNoTable = [];
          for (const [c, ch] of Object.entries(TL_CHARS)) {
            const hasSkill = !!(TL_HOLD[c] && TL_HOLD[c].skill);
            const reads = skillReadSet.has(ch.gk);
            if (hasSkill && !reads) { withTableNoRead++; fail('有 skill 档位表但源码 skill.go 未读 p["hold"]：' + c + ' (' + ch.gk + ')'); }
            if (reads && !hasSkill) readNoTable.push(c);
          }
          check(withTableNoRead === 0, '存在“有表但源码不读 hold”的角色：' + withTableNoRead);
          for (const c of readNoTable) {
            check(modelOf.get(c) === 'ignore', '源码读 hold 但无 skill 表的角色应归 ignore：' + c + ' 实际 ' + modelOf.get(c));
            check(droppedIgnore.has(c), '源码读 hold 但无 skill 表的角色应有 dropped 留痕：' + c);
          }
        }
      }
      ok.push('TL_HOLD 阈值证据 raw 复算：' + checkedRaw + ' 个非 tap 档位与 gcsim-extract 原始 hitmark/effect/sr 一类一致（src-hitmark 覆盖档：raw damage_delay 或源码常量行，希格雯 66/90 + 伊法 39）');
    }
    ok.push('短长按分档（v0.25 / Q104 重算）：' + holdChars + ' 个角色 / ' + holdTables + ' 个动作表（skill ' + holdSkillTables + ' / aim ' + holdAimTables + '）/ ' + holdTiers +
      ' 档；模型 stage ' + (mc ? mc.stage.length : '?') + ' / boolean ' + (mc ? mc.boolean.length : '?') + ' / duration ' + (mc ? mc.duration.length : '?') + ' / ignore ' + (mc ? mc.ignore.length : '?') +
      '；旧 Q100 复算 ' + (legacy ? legacy.chars + ' 角色 / ' + legacy.tables + ' 表 / ' + legacy.tiers + ' 档' : '?') +
      '；删除旧档位 ' + (dropped ? dropped.length : '?') + ' 项；BGI e(hold)=1000ms 落 tap：' +
      (e1000 ? (e1000.fallToTap.length + ' 人（ignore ' + e1000.fallToTap.filter((x) => mc && mc.ignore.includes(x.c)).length + ' + 阈值>1000ms 的 skill 角色 ' + e1000.fallToTap.filter((x) => mc && !mc.ignore.includes(x.c)).map((x) => x.c).sort().join('/') + '）') : '?'));
  }
  // v0.25 / Q104 回归锚点（取代 v0.24/Q100 的希格雯 500/1000 断言）：
  //   ① 希格雯 skill = tap / hold=1@1100ms (66f) / hold=2@1500ms (90f)；aim = tap / hold=1@1433ms (86f) / hold=2@1717ms (103f)
  //   ② 班尼特 = tap / hold=1@750ms (45f) / hold=2@1867ms (112f)；云堇 = tap / hold=1@833ms (50f) / hold=2@1550ms (93f)
  //   ③ boolean/duration 单档：万叶 hold=1@550ms (33f)、优菈 hold=1@817ms (49f)、丽莎 hold=1@1950ms (117f)、纳西妲 hold=1@550ms (33f)
  //   ④ 源码不读 hold 的假档位全部删除：八重神子/雷电将军/芙宁娜/茜特菈莉/伊涅芙/哥伦比娅/瑶瑶/神里绫华 无 skill 表；甘雨仅保留 aim 表
  //   ⑤ 弓 aim：甘雨 hold=1@1233ms (74f) / hold=2@1717ms (103f)；安柏 hold=1@1433ms (86f)；提纳里 hold=1@550ms (33f) / hold=2@2917ms (175f)
  const tiersOf = (c, a) => (TL_HOLD[c] && TL_HOLD[c][a]) || null;
  const sigSkill = tiersOf('希格雯', 'skill');
  check(!!sigSkill && fmtHoldTiers(sigSkill) === '@0+hold=1@1100+hold=2@1500',
    'v0.25 / Q104：希格雯 skill 应为 tap / hold=1@1100ms / hold=2@1500ms，实际 ' + fmtHoldTiers(sigSkill));
  const sigAim = tiersOf('希格雯', 'aim');
  check(!!sigAim && fmtHoldTiers(sigAim) === '@0+hold=1@1433+hold=2@1717',
    'v0.25 / Q104：希格雯 aim 应为 tap / hold=1@1433ms / hold=2@1717ms，实际 ' + fmtHoldTiers(sigAim));
  check(fmtHoldTiers(tiersOf('班尼特', 'skill')) === '@0+hold=1@750+hold=2@1867', 'v0.25 / Q104：班尼特 skill 应为 tap / hold=1@750ms / hold=2@1867ms，实际 ' + fmtHoldTiers(tiersOf('班尼特', 'skill')));
  check(fmtHoldTiers(tiersOf('云堇', 'skill')) === '@0+hold=1@833+hold=2@1550', 'v0.25 / Q104：云堇 skill 应为 tap / hold=1@833ms / hold=2@1550ms，实际 ' + fmtHoldTiers(tiersOf('云堇', 'skill')));
  check(fmtHoldTiers(tiersOf('枫原万叶', 'skill')) === '@0+hold=1@550', 'v0.25 / Q104：万叶 skill 应只有 tap / hold=1@550ms，实际 ' + fmtHoldTiers(tiersOf('枫原万叶', 'skill')));
  check(fmtHoldTiers(tiersOf('优菈', 'skill')) === '@0+hold=1@817', 'v0.25 / Q104：优菈 skill 应只有 tap / hold=1@817ms，实际 ' + fmtHoldTiers(tiersOf('优菈', 'skill')));
  check(fmtHoldTiers(tiersOf('丽莎', 'skill')) === '@0+hold=1@1950', 'v0.25 / Q104：丽莎 skill 应只有 tap / hold=1@1950ms，实际 ' + fmtHoldTiers(tiersOf('丽莎', 'skill')));
  check(fmtHoldTiers(tiersOf('纳西妲', 'skill')) === '@0+hold=1@550', 'v0.25 / Q104：纳西妲 skill 应只有 tap / hold=1@550ms，实际 ' + fmtHoldTiers(tiersOf('纳西妲', 'skill')));
  // 伊法（Q102 nsConditional）：单 hold=1 档 @650ms（39f=skillCancelPlungeHitmark）；hold=2（NS 内退出）为探针假档已删
  check(fmtHoldTiers(tiersOf('伊法', 'skill')) === '@0+hold=1@650',
    'v0.25 / Q104 + Q102：伊法 skill 应为 tap / hold=1@650ms，实际 ' + fmtHoldTiers(tiersOf('伊法', 'skill')));
  const ifaDropped = (hs && Array.isArray(hs.dropped) ? hs.dropped : []).filter((d) => d.c === '伊法');
  check(ifaDropped.length === 1 && ifaDropped[0].p === 'hold=2' && ifaDropped[0].reason === 'hold2-probe-only',
    '伊法应有且仅有 hold=2 的 hold2-probe-only 删档记录，实际 ' + JSON.stringify(ifaDropped.map((d) => [d.p, d.reason])));
  for (const c of ['八重神子', '雷电将军', '芙宁娜', '茜特菈莉', '伊涅芙', '哥伦比娅', '瑶瑶', '神里绫华', '基尼奇']) {
    check(!(TL_HOLD[c] && TL_HOLD[c].skill), 'v0.25 / Q104：源码不读/不产生长按行为的角色不应有 skill 档位表：' + c + ' 实际 ' + fmtHoldTiers(TL_HOLD[c] && TL_HOLD[c].skill));
  }
  check(fmtHoldTiers(tiersOf('甘雨', 'aim')) === '@0+hold=1@1233+hold=2@1717', 'v0.25 / Q104：甘雨 aim 应为 tap / hold=1@1233ms / hold=2@1717ms，实际 ' + fmtHoldTiers(tiersOf('甘雨', 'aim')));
  check(fmtHoldTiers(tiersOf('安柏', 'aim')) === '@0+hold=1@1433', 'v0.25 / Q104：安柏 aim 应为 tap / hold=1@1433ms，实际 ' + fmtHoldTiers(tiersOf('安柏', 'aim')));
  check(fmtHoldTiers(tiersOf('提纳里', 'aim')) === '@0+hold=1@550+hold=2@2917', 'v0.25 / Q104：提纳里 aim 应为 tap / hold=1@550ms / hold=2@2917ms，实际 ' + fmtHoldTiers(tiersOf('提纳里', 'aim')));
  check(!(TL_HOLD['甘雨'] && TL_HOLD['甘雨'].skill), 'v0.25 / Q104：甘雨 skill 无 hold 语义，不应有 skill 表');
  // ---------- v0.29（用户 2026-12-16 规则 B）：entry（阶段进入帧）逐角色锚点 ----------
  //   非 duration：entry = min(本档 CD 起, 首 hitmark 证据帧)（CD 早于首 hitmark → 缩短，属正常修正）；
  //   duration/aim：entry = 首 hitmark 证据帧（保留）；旅行者（水）60 / 莫娜 24 的“首 hitmark 证据帧”取 raw（TL_ACTIONS 裁掉跨族 hit）。
  const entryOf = (c, a, p) => { const t = tiersOf(c, a); const x = t && t.find((y) => (y.p || '') === p); return x ? x.entry : undefined; };
  const entryAnchors = [
    ['温迪', 'skill', 'hold=1', 34], ['枫原万叶', 'skill', 'hold=1', 31], ['钟离', 'skill', 'hold=1', 47],
    ['云堇', 'skill', 'hold=1', 48], ['云堇', 'skill', 'hold=2', 90],
    ['班尼特', 'skill', 'hold=1', 43], ['班尼特', 'skill', 'hold=2', 110],
    ['希格雯', 'skill', 'hold=1', 40], ['希格雯', 'skill', 'hold=2', 66],
    ['伊法', 'skill', 'hold=1', 39], ['玛薇卡', 'skill', 'hold=1', 16],
    ['迪奥娜', 'skill', 'hold=1', 29], ['优菈', 'skill', 'hold=1', 46], ['申鹤', 'skill', 'hold=1', 32],
    ['雷泽', 'skill', 'hold=1', 52], ['阿罗夏', 'skill', 'hold=1', 111], ['坎蒂丝', 'skill', 'hold=1', 89],
    ['丽莎', 'skill', 'hold=1', 114], ['千织', 'skill', 'hold=1', 34], ['叶洛亚', 'skill', 'hold=1', 33],
    ['艾尔海森', 'skill', 'hold=1', 23], ['菈乌玛', 'skill', 'hold=1', 13],
    ['旅行者（火）', 'skill', 'hold=1', 48], ['旅行者（水）', 'skill', 'hold=1', 60], ['旅行者（风）', 'skill', 'hold=1', 31],
    ['莫娜', 'skill', 'hold=1', 24], ['鹿野院平藏', 'skill', 'hold=1', 198], ['米卡', 'skill', 'hold=1', 12],
    ['蓝砚', 'skill', 'hold=1', 8], ['安柏', 'aim', 'hold=1', 86], ['甘雨', 'aim', 'hold=1', 74], ['甘雨', 'aim', 'hold=2', 103],
  ];
  for (const [c, a, p, want] of entryAnchors) {
    check(entryOf(c, a, p) === want, 'v0.29 entry：' + c + '/' + a + '/' + p + ' 应为 ' + want + 'f，实际 ' + entryOf(c, a, p));
  }
  // e(hold)=1000ms 落档变化（entry 口径）：原 >1000ms 落 tap 的温迪/希格雯现落 hold=1；丽莎/夏洛蒂/阿罗夏仍 >1000ms 落 tap（需宏）。
  const e1000Changed = new Map(((hs && hs.eHold1000 && hs.eHold1000.changed) || []).map((x) => [x.c, x]));
  for (const c of ['温迪', '希格雯', '莫娜', '伊法']) {
    check(e1000Changed.get(c) && e1000Changed.get(c).newP === 'hold=1', 'v0.29 eHold1000：' + c + ' 应落 hold=1，实际 ' + JSON.stringify(e1000Changed.get(c) || null));
  }
  for (const c of ['丽莎', '夏洛蒂', '阿罗夏']) {
    check(e1000Changed.get(c) && e1000Changed.get(c).newP === '', 'v0.29 eHold1000：' + c + ' 应仍落 tap（entry>1000ms），实际 ' + JSON.stringify(e1000Changed.get(c) || null));
  }
  // 鹿野院平藏：旧表 hold=2@3300 与 entry 3300 都 >1000ms → 新旧都落 tap，不在 changed；但 above1000 仍应登记其 entry>1000ms。
  check(!e1000Changed.get('鹿野院平藏'), 'v0.29 eHold1000：鹿野院平藏 新旧都落 tap，不应在 changed，实际 ' + JSON.stringify(e1000Changed.get('鹿野院平藏') || null));
  {
    const ab = ((hs && hs.eHold1000 && hs.eHold1000.above1000) || []).map((x) => x.c + '|' + x.p + '|' + x.entryMs);
    for (const c of ['丽莎|hold=1|1900', '夏洛蒂|hold=1|1867', '阿罗夏|hold=1|1850', '鹿野院平藏|hold=1|3300']) {
      check(ab.includes(c), 'v0.29 eHold1000.above1000 缺 ' + c + '，实际 ' + JSON.stringify(ab));
    }
  }
}
// ---------- 6b. v0.27 / P1：TL_CHARGE_HOLD（LMB 长按：普攻 ↔ 重击阶段阈值） + TL_E_RECAST_CD_BYPASS（E 重按 CD 豁免） ----------
// 阈值口径（Q7/Q104 同标准 + v0.27/P1）：charge 变体自身首个 hitmark（snapshot>0 用 snapshot，否则 damage_delay）
// → 无 hitmark 时首个正 effect start_delay → 无证据回退重击经验值 0.2s（12f，记 anomaly:no-evidence）；
// release_frame 只作异常对照（跨动作族伪 hit，不当阈值）；多 charge 变体主变体 = 冷态 sc 可匹配且文件靠前者。
{
  check(TL_CHARGE_HOLD && typeof TL_CHARGE_HOLD === 'object', 'TL_CHARGE_HOLD 缺失（v0.27 / P1；请重新运行 node tools/gen_timeline_data.mjs）');
  check(Array.isArray(TL_E_RECAST_CD_BYPASS), 'TL_E_RECAST_CD_BYPASS 缺失（v0.27 / P1；请重新运行 gen）');
  const chs = Object.keys(TL_CHARGE_HOLD || {});
  const chargeByChar = new Map();
  for (const a of TL_ACTIONS) if (a.a === 'charge') { if (!chargeByChar.has(a.c)) chargeByChar.set(a.c, []); chargeByChar.get(a.c).push(a); }
  const firstHmOf = (a) => {
    const fs_ = (a.hm || []).map((h) => ((Number(h[0]) || 0) > 0 ? Number(h[0]) : Number(h[1]) || 0)).filter((f) => f > 0).sort((x, y) => x - y);
    return fs_.length ? fs_[0] : null;
  };
  const firstEfOf = (a) => {
    const fs_ = (a.ef || []).map((e) => Number(e[1]) || 0).filter((f) => f > 0).sort((x, y) => x - y);
    return fs_.length ? fs_[0] : null;
  };
  check(chs.length === chargeByChar.size, 'TL_CHARGE_HOLD 角色数应 = 有 charge 变体角色数：' + chs.length + ' vs ' + chargeByChar.size);
  let multiC = 0, anomC = 0, anomTotal = 0;
  for (const name of chs) {
    const t = TL_CHARGE_HOLD[name];
    const tag = 'TL_CHARGE_HOLD[' + name + ']';
    if (!TL_CHARS[name]) { fail(tag + ' 不是已知角色'); continue; }
    const acts = chargeByChar.get(name) || [];
    if (!acts.length) { fail(tag + ' 角色没有 charge 变体'); continue; }
    check(isInt(t.holdFrames) && t.holdFrames > 0, tag + ' holdFrames 非法：' + t.holdFrames);
    check(isInt(t.holdMs) && t.holdMs === Math.round((t.holdFrames * 1000) / 60), tag + ' holdMs 应 = round(holdFrames×1000/60)：' + t.holdMs);
    check(['hm', 'ef', 'fallback-0.2s'].includes(t.basis), tag + ' basis 非法：' + t.basis);
    // v0.29：fallback 只影响“证据帧记录”（回退 12f 作证据）；阈值按规则 C 取 15f/232f。
    if (t.basis === 'fallback-0.2s') check(t.evidenceFrame === 12 && t.holdFrames === 15, tag + ' fallback 证据帧应回退 12f（0.2s）且阈值按规则 15f，实际 ' + JSON.stringify([t.evidenceFrame, t.holdFrames]));
    check(Array.isArray(t.variants) && t.variants.length === acts.length && t.multi === acts.length,
      tag + ' variants/multi 与 charge 变体数不一致：' + (t.variants ? t.variants.length : 'n/a') + '/' + t.multi + ' vs ' + acts.length);
    check(typeof t.src === 'string' && t.src.length > 0, tag + ' 缺 src 证据说明');
    check(Array.isArray(t.anomaly), tag + ' anomaly 应为数组');
    if (acts.length > 1) multiC++;
    if (t.anomaly && t.anomaly.length) { anomC++; anomTotal += t.anomaly.length; }
    // 主变体：必须存在于 charge 变体，且阈值可复算（hm/ef/fallback 三选一）
    const prim = (t.variants || []).find((v) => v.al === t.primaryAl);
    if (!prim) { fail(tag + ' primaryAl=' + t.primaryAl + ' 不在 variants 中'); continue; }
    const pAct = acts.find((a) => a.al === t.primaryAl);
    if (!pAct) { fail(tag + ' primaryAl=' + t.primaryAl + ' 不存在于 charge 变体'); continue; }
    const ph = firstHmOf(pAct), pe = firstEfOf(pAct);
    // v0.29 / 规则 C：阈值不再等于证据帧；此处校验 evidenceBasis/evidenceFrame（旧证据记录）与主变体一致，
    // 阈值 holdFrames 由上方/下方规则断言校验（15f，那维莱特 232f）。
    const expEvBasis = ph !== null ? 'hm' : (pe !== null ? 'ef' : 'fallback-0.2s');
    const expEvFrame = ph !== null ? ph : (pe !== null ? pe : 12);
    check(t.evidenceBasis === expEvBasis && t.evidenceFrame === expEvFrame,
      tag + ' 证据帧记录与主变体不符：evidence=' + t.evidenceBasis + '@' + t.evidenceFrame + ' 期望 ' + expEvBasis + '@' + expEvFrame);
    // 主变体 = scenarios 的 charge_direct（冷态默认重击）优先 → charge_after_n1 → 首个（Lead 核对 actions.csv）；
    // 引擎 `_pickVariant` 对 charge sc 并列时 tie-break 到 primaryAl。
    const wantPrimary = (t.variants || []).find((v) => (v.scenarios || []).includes('charge_direct'))
      || (t.variants || []).find((v) => (v.scenarios || []).includes('charge_after_n1')) || t.variants[0];
    if (wantPrimary) {
      check(t.primaryAl === wantPrimary.al, tag + ' 主变体应为 charge_direct/after_n1/首个 的 al=' + wantPrimary.al + '，实际 ' + t.primaryAl);
      const wantScen = (wantPrimary.scenarios || []).includes('charge_direct') ? 'charge_direct'
        : ((wantPrimary.scenarios || []).includes('charge_after_n1') ? 'charge_after_n1' : 'first');
      check(t.primaryScenario === wantScen, tag + ' primaryScenario 应为 ' + wantScen + '，实际 ' + t.primaryScenario);
    }
    check(Array.isArray(t.variants) && t.variants.every((v) => Array.isArray(v.scenarios)), tag + ' variants 缺 scenarios 字段');
    for (const v of t.variants) {
      // 同 al 的 charge 变体可能多个（瓦雷莎 al=143 ×3：charge_direct / skill 后 / burst 后，证据不同）；
      // 按“al + 证据帧/依据”匹配任一对应 charge 变体，不要求唯一。
      const cands = acts.filter((x) => x.al === v.al);
      check(cands.length > 0, tag + ' 变体 al=' + v.al + ' 不存在于 charge 变体');
      if (!cands.length) continue;
      const okEv = cands.some((a) => {
        const h = firstHmOf(a), e2 = firstEfOf(a);
        if (h !== null) return v.basis === 'hm' && v.holdFrames === h;
        if (e2 !== null) return v.basis === 'ef' && v.holdFrames === e2;
        return v.basis === 'fallback-0.2s' && v.holdFrames === null;
      });
      check(okEv, tag + ' 变体 al=' + v.al + ' 证据与数据不符：' + v.basis + ':' + v.holdFrames + ' 无对应 hitmark/effect');
      if (v.holdFrames !== null) check(v.holdMs === Math.round((v.holdFrames * 1000) / 60), tag + ' 变体 al=' + v.al + ' holdMs 换算错');
    }
  }
  for (const c of chargeByChar.keys()) check(!!TL_CHARGE_HOLD[c], '有 charge 变体但缺 TL_CHARGE_HOLD：' + c);
  // 统计对账
  const cst = TL_META.stats.chargeHold;
  check(cst && typeof cst === 'object', 'stats.chargeHold 缺失（v0.27 / P1）');
  if (cst) {
    check(cst.chars === chs.length, 'stats.chargeHold.chars 实际不一致：' + cst.chars + ' vs ' + chs.length);
    check(cst.variants === TL_ACTIONS.filter((a) => a.a === 'charge').length, 'stats.chargeHold.variants 对账失败');
    check(Array.isArray(cst.multiChars) && cst.multiChars.length === multiC, 'stats.chargeHold.multiChars 对账失败');
    check(Array.isArray(cst.anomalyChars) && cst.anomalyChars.length === anomC, 'stats.chargeHold.anomalyChars 对账失败');
    check(Array.isArray(cst.anomalies) && cst.anomalies.length === anomTotal, 'stats.chargeHold.anomalies 对账失败');
  }
  // 关键锚点（阈值口径 + 异常/多段/过短/过长/无证据/回退）
  const ce = (c) => TL_CHARGE_HOLD[c] || {};
  // v0.29 / 规则 C：进入重击阈值统一 15f（那维莱特保留 232f）；旧证据帧降级为 evidenceFrame/evidenceBasis（仍与主变体复算一致）。
  check(ce('钟离').holdFrames === 15 && ce('钟离').holdMs === 250 && ce('钟离').rule === 'v0.29-charge-15f' && ce('钟离').evidenceFrame === 4 && ce('钟离').evidenceBasis === 'hm',
    '钟离 charge 阈值应为规则 15f/250ms（证据帧 hm 4f），实际 ' + JSON.stringify([ce('钟离').holdFrames, ce('钟离').holdMs, ce('钟离').rule, ce('钟离').evidenceFrame]));
  check(ce('杜林').holdFrames === 15 && ce('杜林').holdMs === 250 && ce('杜林').evidenceFrame === 17, '杜林 charge 阈值应为规则 15f/250ms（证据帧 17f），实际 ' + JSON.stringify([ce('杜林').holdFrames, ce('杜林').evidenceFrame]));
  check(ce('凝光').holdFrames === 15 && ce('凝光').primaryAl === 82 && ce('凝光').multi === 3 && ce('凝光').evidenceFrame === 66, '凝光 charge 应为 3 变体、主变体 al=82、规则 15f（证据帧 66f），实际 ' + JSON.stringify([ce('凝光').primaryAl, ce('凝光').holdFrames, ce('凝光').primaryAl, ce('凝光').evidenceFrame]));
  // v0.27 / P1：主变体必须按 charge_direct（Lead 核对 actions.csv），不是文件首个：
  // 一斗 charge_direct al=131/hm 89（al=109 是 skill 后 Kesagiri Final）；赛诺 al=63/hm 24（al=65 是 cyno-a1 burst 态）；
  // 流浪者 al=69/hm 34（al=67 是 after_n1）；玛拉妮 al=113/hm 84（al=100 是 after_n1）；伊安珊 al=55/hm 21。
  check(ce('荒泷一斗').holdFrames === 15 && ce('荒泷一斗').primaryAl === 131 && ce('荒泷一斗').primaryScenario === 'charge_direct' && ce('荒泷一斗').multi === 3 && ce('荒泷一斗').evidenceFrame === 89,
    '荒泷一斗 charge 主变体应为 charge_direct al=131、规则 15f（证据帧 89f），实际 ' + JSON.stringify([ce('荒泷一斗').primaryAl, ce('荒泷一斗').holdFrames, ce('荒泷一斗').primaryScenario, ce('荒泷一斗').evidenceFrame]));
  check(ce('赛诺').holdFrames === 15 && ce('赛诺').primaryAl === 63 && ce('赛诺').primaryScenario === 'charge_direct' && ce('赛诺').evidenceFrame === 24, '赛诺 charge 主变体应为 charge_direct al=63、规则 15f（证据帧 24f），实际 ' + JSON.stringify([ce('赛诺').primaryAl, ce('赛诺').holdFrames, ce('赛诺').evidenceFrame]));
  check(ce('流浪者').holdFrames === 15 && ce('流浪者').primaryAl === 69 && ce('流浪者').primaryScenario === 'charge_direct' && ce('流浪者').evidenceFrame === 34, '流浪者 charge 主变体应为 charge_direct al=69、规则 15f（证据帧 34f），实际 ' + JSON.stringify([ce('流浪者').primaryAl, ce('流浪者').holdFrames, ce('流浪者').evidenceFrame]));
  check(ce('玛拉妮').holdFrames === 15 && ce('玛拉妮').primaryAl === 113 && ce('玛拉妮').primaryScenario === 'charge_direct' && ce('玛拉妮').evidenceFrame === 84, '玛拉妮 charge 主变体应为 charge_direct al=113、规则 15f（证据帧 84f），实际 ' + JSON.stringify([ce('玛拉妮').primaryAl, ce('玛拉妮').holdFrames, ce('玛拉妮').evidenceFrame]));
  check(ce('伊安珊').holdFrames === 15 && ce('伊安珊').primaryAl === 55 && ce('伊安珊').primaryScenario === 'charge_direct' && ce('伊安珊').evidenceFrame === 21, '伊安珊 charge 主变体应为 charge_direct al=55、规则 15f（证据帧 21f），实际 ' + JSON.stringify([ce('伊安珊').primaryAl, ce('伊安珊').holdFrames, ce('伊安珊').evidenceFrame]));
  check(ce('玛薇卡').holdFrames === 15 && ce('玛薇卡').primaryAl === 99 && ce('玛薇卡').evidenceFrame === 79, '玛薇卡 charge 主变体应为 al=99、规则 15f（证据帧 79f）');
  check(ce('丝柯克').holdFrames === 15 && ce('丝柯克').primaryAl === 53 && ce('丝柯克').evidenceFrame === 27, '丝柯克 charge 主变体应为 al=53、规则 15f（证据帧 27f）');
  check(ce('伊法').holdFrames === 15 && ce('伊法').primaryAl === 86 && ce('伊法').evidenceFrame === 45, '伊法 charge 主变体应为 al=86、规则 15f（证据帧 45f）');
  check(ce('瓦雷莎').holdFrames === 15 && ce('瓦雷莎').primaryAl === 143 && ce('瓦雷莎').evidenceFrame === 69, '瓦雷莎 charge 主变体应为 al=143、规则 15f（证据帧 69f）');
  check(ce('胡桃').holdFrames === 15 && ce('胡桃').primaryAl === 62 && ce('胡桃').multi === 4 && ce('胡桃').evidenceFrame === 19, '胡桃 charge 应为主变体 al=62、规则 15f（证据帧 19f，不取 3f 变体），实际 ' + JSON.stringify([ce('胡桃').primaryAl, ce('胡桃').holdFrames, ce('胡桃').multi, ce('胡桃').evidenceFrame]));
  check(ce('那维莱特').holdFrames === 232 && ce('那维莱特').holdMs === 3867 && ce('那维莱特').rule === 'v0.29-charge-232f' && ce('那维莱特').evidenceFrame === 232
    && (ce('那维莱特').anomaly || []).some((a) => String(a).startsWith('long:')), '那维莱特 charge 应保留 232f/3867ms（多段蓄力重击）并保留证据长帧异常，实际 ' + JSON.stringify([ce('那维莱特').holdFrames, ce('那维莱特').holdMs, ce('那维莱特').rule]));
  check(ce('芭芭拉').basis === 'fallback-0.2s' && ce('芭芭拉').evidenceFrame === 12 && ce('芭芭拉').holdFrames === 15 && (ce('芭芭拉').anomaly || []).includes('no-evidence:fallback-0.2s'), '芭芭拉 charge 无证据：证据帧回退 12f 并记异常、阈值按规则 15f，实际 ' + JSON.stringify([ce('芭芭拉').basis, ce('芭芭拉').evidenceFrame, ce('芭芭拉').holdFrames]));
  check(ce('八重神子').basis === 'fallback-0.2s' && ce('八重神子').holdFrames === 15, '八重神子 charge 无证据：证据帧回退、阈值按规则 15f');
  check(ce('菈乌玛').basis === 'ef' && ce('菈乌玛').evidenceFrame === 49 && ce('菈乌玛').holdFrames === 15, '菈乌玛 charge 无 hitmark 应取首 effect 49f 为证据帧、阈值按规则 15f，实际 ' + JSON.stringify([ce('菈乌玛').basis, ce('菈乌玛').evidenceFrame, ce('菈乌玛').holdFrames]));
  check(ce('夏洛蒂').holdFrames === 15 && ce('夏洛蒂').evidenceFrame === 67, '夏洛蒂 charge 阈值按规则 15f、证据帧取自身 hitmark 67f（rf=50 为跨族伪 hit，只记异常），实际 ' + JSON.stringify([ce('夏洛蒂').holdFrames, ce('夏洛蒂').evidenceFrame]));
  check(ce('基尼奇').holdFrames === 15 && ce('基尼奇').evidenceFrame === 71, '基尼奇 charge 阈值按规则 15f、证据帧取自身 hitmark 71f（rf=9 为跨族伪 hit），实际 ' + JSON.stringify([ce('基尼奇').holdFrames, ce('基尼奇').evidenceFrame]));
  check((ce('夏洛蒂').anomaly || []).some((a) => String(a).includes('rf≠evidence')), '夏洛蒂 charge 应记 rf≠证据异常');
  // ---- v0.31 / 那维短重击（raw-v41）：TL_CHARGE_HOLD['那维莱特'].short + TL_ACTIONS 2 行 p='short=1' ----
  // 源码：neuvillette/charge.go:27,31-40,69-81,154-193。full 232f/3867ms 阈值保留；short 最小按住 15f/250ms；
  //   windup=14（Idle/Dash/Jump/Walk/Swap 起手）→ al101/cq39/hit58；windup=0（Attack/Skill/Burst/Charge 起手）→ al87/cq25/hit30。
  //   命中 Charge Attack（非 Equitable Judgment）、Hydro、dur25、ICDTagNone/ICDGroupDefault；选行靠 pv active:*。
  {
    const nv = ce('那维莱特');
    const ns = nv.short || {};
    const nActs = TL_ACTIONS.filter((a) => a.c === '那维莱特' && a.a === 'charge' && a.p === 'short=1');
    const s101 = nActs.find((a) => a.al === 101);
    const s87 = nActs.find((a) => a.al === 87);
    const srt = (ns.variants || []).slice().sort((a, b) => b.al - a.al);
    const cst = TL_META.stats.chargeHold || {};
    check('v0.31 那维 .short：p=short=1、minHoldFrames 15/250ms、full 232/3867ms、2 变体（101@58 windup14 / 87@30 windup0）；TL_ACTIONS 2 行 short=1 + 1 行 full（multi=3、primaryAl=1200）；stats.shortChars=[那维莱特]/shortVariants=2',
      ns.p === 'short=1' && ns.minHoldFrames === 15 && ns.minHoldMs === 250 && ns.fullHoldFrames === 232 && ns.fullHoldMs === 3867
      && srt.length === 2 && srt[0].al === 101 && srt[0].hit === 58 && srt[0].windup === 14 && srt[1].al === 87 && srt[1].hit === 30 && srt[1].windup === 0
      && nActs.length === 2 && nv.multi === 3 && nv.variants.length === 3 && nv.primaryAl === 1200 && nv.holdFrames === 232 && nv.holdMs === 3867
      && JSON.stringify(cst.shortChars) === JSON.stringify(['那维莱特']) && cst.shortVariants === 2 && cst.shortMinFrames === 15 && cst.shortMinMs === 250,
      JSON.stringify({ short: ns.p, min: [ns.minHoldFrames, ns.minHoldMs], al: nActs.map((a) => a.al), variants: nv.variants.map((v) => v.al), cst: { shortChars: cst.shortChars, shortVariants: cst.shortVariants } }));
    const ab = (a) => (a.hm || []).map((h) => TL_ABILITIES[h[2]] + '@' + h[0] + '/' + h[1]).join('|');
    const icdT = Array.isArray(TL_ICD) ? TL_ICD : [];
    const hOk = (a) => { const x = (a.hxd || [])[0] || []; return Array.isArray(x) && x[1] === 25 && x[4] === 4 && icdT[x[0]] && icdT[x[0]].tag === 'ICDTagNone' && icdT[x[0]].group === 'ICDGroupDefault'; };
    check('v0.31 那维短重击两行：Hit Charge Attack@58/@30（非 Equitable Judgment）、Hydro、hxd={dur25,ICDTagNone/ICDGroupDefault,applies=4}；cq 39/25、al 101/87',
      !!s101 && !!s87 && ab(s101) === 'Charge Attack@58/58' && ab(s87) === 'Charge Attack@30/30' && s101.hm[0][3] === 1 && s87.hm[0][3] === 1
      && hOk(s101) && hOk(s87) && s101.cq === 39 && s87.cq === 25 && s101.al === 101 && s87.al === 87,
      JSON.stringify({ s101: s101 && { al: s101.al, cq: s101.cq, hm: s101.hm, hxd: s101.hxd }, s87: s87 && { al: s87.al, cq: s87.cq, hm: s87.hm, hxd: s87.hxd } }));
    // TL 帧顺序：f[0]=to_skill f[1]=to_burst f[2]=to_attack f[3]=to_charge f[7]=to_dash f[8]=to_jump f[9]=to_swap f[10]=to_walk；
    //   = windup + chargeFrames（charge.go:31-40,87-101）：skill 26+14=40 / 26；burst 27+14=41 / 27；dash 25+14=39 / 25；jump 26+14=40 / 26；
    //   walk 61+14=75 / 61；swap 58+14=72 / 58；charge 69+14=83 / 69；默认 al 87+14=101 / 87（to_attack/aim/plunge/wait/delay/special=101/87）。
    check('v0.31 那维短重击 frames：al101 → [to_skill40,to_burst41,to_attack101,to_charge83,…,to_dash39,to_jump40,to_swap72,to_walk75]；al87 → [26,27,87,69,…,25,26,58,61]；st=charge、sc=[[]]',
      !!s101 && !!s87 && JSON.stringify(s101.f) === JSON.stringify([40, 41, 101, 83, 101, 101, 101, 39, 40, 72, 75, 101, 101, 101])
      && JSON.stringify(s87.f) === JSON.stringify([26, 27, 87, 69, 87, 87, 87, 25, 26, 58, 61, 87, 87, 87])
      && s101.st === 'charge' && s87.st === 'charge' && JSON.stringify(s101.sc) === '[[]]' && JSON.stringify(s87.sc) === '[[]]',
      JSON.stringify({ f101: s101 && s101.f, f87: s87 && s87.f, st: [s101 && s101.st, s87 && s87.st], sc: [s101 && s101.sc, s87 && s87.sc] }));
    // 选择：pv active:*（只读起手时仍在执行/同帧 cancel 的动作）；101 = none/dash/jump/walk/swap（windup14）；87 = attack/skill/burst/charge/aim/plunge（windup0）
    check('v0.31 那维 short pv：al101→[active:none,dash,jump,walk,swap]；al87→[active:attack,skill,burst,charge,aim,plunge]；raw-v41 来源（charge_direct_short / charge_after_n1_short 等 scenarios + src）',
      !!s101 && !!s87 && (s101.pv || []).join() === 'active:none,active:dash,active:jump,active:walk,active:swap'
      && (s87.pv || []).join() === 'active:attack,active:skill,active:burst,active:charge,active:aim,active:plunge'
      && srt[0].scenarios.join().includes('charge_direct_short') && srt[0].scenarios.join().includes('charge_after_dash_short')
      && srt[1].scenarios.join().includes('charge_after_n1_short') && srt[1].scenarios.join().includes('charge_after_skill_short') && srt[1].scenarios.join().includes('charge_after_burst_short')
      && /raw-v41/.test(String(ns.src || '')) && /shortChargeHitmark=27/.test(String(ns.src || '')),
      JSON.stringify({ pv101: s101 && s101.pv, pv87: s87 && s87.pv, sc: srt.map((v) => v.scenarios), src: String(ns.src || '').slice(0, 80) }));
    check('v0.31 那维 anomaly 文案：不再写 short 未提取 → 含「short CA 已提取 raw-v41」+ initialLegalEvalDur=209 + long/over-1000ms；short 行不记 multi-variant/过短（91→109 仅 +2）',
      (nv.anomaly || []).some((a) => String(a).includes('initialLegalEvalDur=209') && String(a).includes('short CA 已提取 raw-v41'))
      && (nv.anomaly || []).some((a) => String(a).startsWith('long:')) && (nv.anomaly || []).some((a) => String(a).startsWith('over-1000ms'))
      && !(nv.anomaly || []).some((a) => /multi-variant/.test(String(a))),
      JSON.stringify((nv.anomaly || []).slice(-5)));
  }
  // E 重按 CD 豁免表（v0.27 / P1：基 3 行 + 迪卢克/闲云/蓝砚；v0.28 / 第 1 批：+刻晴/克洛琳德/林尼/迪希雅/菲林斯/妮露 = 12 行；
  // v0.28 / 第 2 批：+迪希雅领域 maxCasts=2、瓦雷莎 NS 免费 E freeFirst = 14 行；
  // v0.29 / recast29：+赛诺（special E 180f）、菲谢尔（Oz 重放 37f/recastCd 92f）= 16 行）
  if (Array.isArray(TL_E_RECAST_CD_BYPASS)) {
    const rows = TL_E_RECAST_CD_BYPASS;
    check(rows.length >= 17, 'TL_E_RECAST_CD_BYPASS 应含 v0.27 的 6 行 + v0.28 第 1 批 6 行 + 第 2 批 2 行 + v0.29 赛诺/菲谢尔 2 行 + v0.30 基尼奇 1 行（≥17 行），实际 ' + rows.length);
    const rset = new Set(rows.map((r) => r.chars && r.chars[0]));
    for (const c of ['菲米尼', '杜林', '奥黛塔', '迪卢克', '闲云', '蓝砚', '刻晴', '克洛琳德', '林尼', '迪希雅', '菲林斯', '妮露', '瓦雷莎', '赛诺', '菲谢尔', '基尼奇']) check(rset.has(c), 'TL_E_RECAST_CD_BYPASS 缺行：' + c);
    // v0.28 / 第 2 批：迪希雅领域重按（与 Q 内 E 行同角色两行）、瓦雷莎 freeFirst
    check(rows.some((r) => (r.chars || []).includes('迪希雅') && (r.statuses || []).join() === 'dehya-field-status' && (r.variants || []).join() === '74' && r.maxCasts === 2),
      'TL_E_RECAST_CD_BYPASS 缺迪希雅领域重按行（dehya-field-status / al=74 / maxCasts=2）');
    check(rows.some((r) => (r.chars || []).includes('瓦雷莎') && (r.statuses || []).join() === 'varesa::nightsoul-blessing' && (r.variants || []).join() === '52' && r.freeFirst === true),
      'TL_E_RECAST_CD_BYPASS 缺瓦雷莎 NS 免费 E 行（varesa::nightsoul-blessing / al=52 / freeFirst=true）');
    // v0.29 / recast29：赛诺（cyno-q / al=34 / specialCd 180f / delay 26f）与菲谢尔（oz-active / al=37 / recastCd 92f / normalScreenDelay 18f / tickReanchor）
    check(rows.some((r) => (r.chars || []).includes('赛诺') && (r.statuses || []).join() === 'cyno-q' && (r.variants || []).join() === '34'
      && r.specialCdFrames === 180 && r.specialCdDelay === 26),
      'TL_E_RECAST_CD_BYPASS 缺赛诺行（cyno-q / al=34 / specialCdFrames=180 / specialCdDelay=26）');
    check(rows.some((r) => (r.chars || []).includes('菲谢尔') && (r.statuses || []).join() === 'oz-active' && (r.variants || []).join() === '37'
      && r.recastCdFrames === 92 && r.recastCdStatus === 'fischl-skill-recast-cd' && r.normalScreenDelay === 18
      && r.tickReanchor && r.tickReanchor.delayFrames === 2 && r.tickReanchor.firstTickFrames === 60
      && r.tickReanchor.travelFrames === 10 && r.tickReanchor.periodFrames === 59),
      'TL_E_RECAST_CD_BYPASS 缺菲谢尔行（oz-active / al=37 / recastCdFrames=92 / recastCdStatus / normalScreenDelay=18 / tickReanchor{2,60,10,59}）');
    // v0.30 / recast30：基尼奇 NS 放炮（kinich::nightsoul-blessing / al=135 / requiresFullNsPoints=true；点数账本在 core kinichPoints）
    check(rows.some((r) => (r.chars || []).includes('基尼奇') && (r.statuses || []).join() === 'kinich::nightsoul-blessing' && (r.variants || []).join() === '135'
      && r.requiresFullNsPoints === true),
      'TL_E_RECAST_CD_BYPASS 缺基尼奇行（kinich::nightsoul-blessing / al=135 / requiresFullNsPoints=true）');
    for (const r of rows) {
      const tag = 'TL_E_RECAST_CD_BYPASS[' + JSON.stringify(r.chars) + ']';
      check(Array.isArray(r.chars) && r.chars.length >= 1 && r.chars.every((c) => !!TL_CHARS[c]), tag + ' chars 非法');
      check(typeof r.src === 'string' && r.src.length > 0, tag + ' 缺源码证据 src');
      check(Array.isArray(r.statuses) && r.statuses.length > 0 && r.statuses.every((k) => TL_STATUS_KEYS.includes(k)), tag + ' statuses 非法：' + JSON.stringify(r.statuses));
      check(Array.isArray(r.variants) && r.variants.length > 0, tag + ' variants 非法');
      for (const al of r.variants || []) {
        check(TL_ACTIONS.some((a) => r.chars.includes(a.c) && a.a === 'skill' && a.al === al), tag + ' 变体 al=' + al + ' 不存在于 skill 变体');
      }
      if (r.maxCasts !== undefined) check(isInt(r.maxCasts) && r.maxCasts >= 2, tag + ' maxCasts 非法');
      if (r.specialCdFrames !== undefined) check(isInt(r.specialCdFrames) && r.specialCdFrames > 0, tag + ' specialCdFrames 非法');
      // v0.29 / recast29：新行可选字段
      if (r.specialCdDelay !== undefined) check(isInt(r.specialCdDelay) && r.specialCdDelay >= 0, tag + ' specialCdDelay 非法');
      if (r.recastCdFrames !== undefined) check(isInt(r.recastCdFrames) && r.recastCdFrames > 0, tag + ' recastCdFrames 非法');
      if (r.recastCdStatus !== undefined) check(typeof r.recastCdStatus === 'string' && TL_STATUS_KEYS.includes(r.recastCdStatus), tag + ' recastCdStatus 非法');
      if (r.normalScreenDelay !== undefined) check(isInt(r.normalScreenDelay) && r.normalScreenDelay >= 0, tag + ' normalScreenDelay 非法');
      if (r.tickReanchor !== undefined) {
        const ta = r.tickReanchor;
        check(!!ta && isInt(ta.delayFrames) && ta.delayFrames >= 0 && isInt(ta.firstTickFrames) && ta.firstTickFrames >= 0
          && isInt(ta.travelFrames) && ta.travelFrames >= 0 && isInt(ta.periodFrames) && ta.periodFrames > 0, tag + ' tickReanchor 非法');
      }
      // v0.30 / recast30：requiresFullNsPoints 只允许基尼奇行（放炮门槛；core kinichPoints 账本）
      if (r.requiresFullNsPoints !== undefined) check(r.requiresFullNsPoints === true, tag + ' requiresFullNsPoints 非法');
      if (!(r.chars || []).some((c) => c === '基尼奇')) check(r.requiresFullNsPoints === undefined, tag + ' 非基尼奇行不应带 requiresFullNsPoints');
      // 旧 14 行不得误带 v0.29 新字段（只有赛诺/菲谢尔两行带）
      if (!(r.chars || []).some((c) => c === '赛诺' || c === '菲谢尔')) {
        check(r.specialCdDelay === undefined && r.recastCdFrames === undefined && r.recastCdStatus === undefined
          && r.normalScreenDelay === undefined && r.tickReanchor === undefined, tag + ' 旧行不应带 v0.29 新字段');
      }
    }
    const bst = TL_META.stats.eRecastCdBypass;
    check(bst && bst.rows === rows.length, 'stats.eRecastCdBypass.rows 对账失败');
    // v0.29：recast29 新增赛诺（2 条 sc 覆写）+ 菲谢尔（2 条 sc 覆写）→ 12 + 4 = 16；v0.30：+kinich al=135 1 条 → 17；
    // v4.2：赛诺 E 的 hold=1（al34/al43）+ hold=2（al43）补齐 3 条（原有 p='' 两条保留）→ 20。
    check(bst && bst.scOverrides === 20, 'stats.eRecastCdBypass.scOverrides 应为 20（17 + 赛诺 hold 档 3 条），实际 ' + (bst && bst.scOverrides));
    check(bst && Array.isArray(bst.fullNsPoints) && bst.fullNsPoints.some((x) => x.c === '基尼奇' && (x.variants || []).join() === '135'),
      'stats.eRecastCdBypass.fullNsPoints 应含基尼奇 {variants:[135]}，实际 ' + JSON.stringify(bst && bst.fullNsPoints));
    check(bst && Array.isArray(bst.freeFirst) && bst.freeFirst.length === 1 && bst.freeFirst[0].c === '瓦雷莎', 'stats.eRecastCdBypass.freeFirst 应含瓦雷莎，实际 ' + JSON.stringify(bst && bst.freeFirst));
    check(bst && Array.isArray(bst.maxCasts) && bst.maxCasts.some((x) => x.c === '迪希雅' && x.maxCasts === 2), 'stats.eRecastCdBypass.maxCasts 应含迪希雅 maxCasts=2，实际 ' + JSON.stringify(bst && bst.maxCasts));
    // v0.29 / recast29：stats 新字段
    check(bst && Array.isArray(bst.specialCd) && bst.specialCd.some((x) => x.c === '赛诺' && x.frames === 180 && x.delay === 26),
      'stats.eRecastCdBypass.specialCd 应含赛诺 {frames:180, delay:26}，实际 ' + JSON.stringify(bst && bst.specialCd));
    check(bst && Array.isArray(bst.recastCd) && bst.recastCd.some((x) => x.c === '菲谢尔' && x.frames === 92),
      'stats.eRecastCdBypass.recastCd 应含菲谢尔 {frames:92}，实际 ' + JSON.stringify(bst && bst.recastCd));
    check(bst && Array.isArray(bst.normalScreenDelay) && bst.normalScreenDelay.some((x) => x.c === '菲谢尔' && x.frames === 18),
      'stats.eRecastCdBypass.normalScreenDelay 应含菲谢尔 {frames:18}，实际 ' + JSON.stringify(bst && bst.normalScreenDelay));
    check(bst && Array.isArray(bst.tickReanchor) && bst.tickReanchor.some((x) => x.c === '菲谢尔' && (x.variants || []).join() === '37'
      && x.delayFrames === 2 && x.firstTickFrames === 60 && x.travelFrames === 10 && x.periodFrames === 59),
      'stats.eRecastCdBypass.tickReanchor 应含菲谢尔 {variants:[37], delayFrames:2, firstTickFrames:60, travelFrames:10, periodFrames:59}，实际 ' + JSON.stringify(bst && bst.tickReanchor));
  }
  // v0.29 / stance29：姿态内普攻连段（赛诺 cyno-q 5 连 / 克洛琳德 clorinde-night-watch 3 连）；v0.30 / variant30 加
  //   基尼奇 NS Loop Shot 0/1（kinich::nightsoul-blessing 内 normalSCounter 0↔1 循环；al=53 两行用 hmAbil 消歧，
  //   keepNormalCounter=true；Loop Shot 1 的 hm/hxd/ef 提取伪影修正在 gen v030KinichLoopShotFix，数据 [31,38]）。
  // 数据表 TL_STANCE_ATTACK 与 TL_ACTIONS / stats.stanceAttack 对账；seq 每项必须能唯一定位到该角色 attack 变体
  // （al + 可选 sc 含状态索引 + 可选 hmAbil 前缀；赛诺 al28 用 sc=[[cyno-q]] 区分 Pactsworn 0 与物理 Normal 0；
  //   基尼奇 al53 两行同 sc → 用 hmAbil Loop Shot 0/1 区分）。
  if (typeof TL_STANCE_ATTACK !== 'undefined' || (TL_META.stats && TL_META.stats.stanceAttack)) {
    const st = (typeof TL_STANCE_ATTACK !== 'undefined' && Array.isArray(TL_STANCE_ATTACK)) ? TL_STANCE_ATTACK : null;
    const ss = TL_META.stats && TL_META.stats.stanceAttack;
    check(!!st && st.length === 4, 'TL_STANCE_ATTACK 应为 4 行（赛诺/克洛琳德/基尼奇/妮露），实际 ' + JSON.stringify(st && st.length));
    check(!!ss && ss.chars === 4 && ss.rules === 4 && Array.isArray(ss.seq) && ss.seq.length === 4
      && ss.seq[0][0] === '赛诺' && ss.seq[0][1] === 5 && ss.seq[1][0] === '克洛琳德' && ss.seq[1][1] === 3
      && ss.seq[2][0] === '基尼奇' && ss.seq[2][1] === 2 && ss.seq[3][0] === '妮露' && ss.seq[3][1] === 3,
      'stats.stanceAttack 应为 {chars:4, rules:4, seq:[["赛诺",5],["克洛琳德",3],["基尼奇",2],["妮露",3]]}，实际 ' + JSON.stringify(ss));
    if (st && st.length === 4) {
      const want = [
        { c: '赛诺', status: 'cyno-q', als: [28, 35, 41, 36, 62], firstSc: [[234]] },
        { c: '克洛琳德', status: 'clorinde-night-watch', als: [18, 17, 20], firstSc: null },
        { c: '基尼奇', status: 'kinich::nightsoul-blessing', als: [53, 53], firstSc: null, hmAbils: ['Loop Shot 0', 'Loop Shot 1'], keepNormalCounter: true },
        { c: '妮露', statusAny: ['pirouette', 'lunarprayer'], als: [20, 23, 60], firstSc: null,
          hmAbils: ['Sword Dance 0', 'Sword Dance 1', 'Luminous Illusion'], hmElem: 'hydro',
          seqCounterKey: 'nilouDanceStep', resetSeqOnSkill: true, keepNormalCounter: true },
      ];
      for (let ri = 0; ri < 4; ri++) {
        const row = st[ri] || {};
        const w = want[ri];
        const tag = 'TL_STANCE_ATTACK[' + w.c + ']';
        const statusOk = w.statusAny
          ? Array.isArray(row.statusAny) && JSON.stringify(row.statusAny) === JSON.stringify(w.statusAny)
            && w.statusAny.every((k) => TL_STATUS_KEYS.includes(k)) && row.status === undefined
          : row.status === w.status && TL_STATUS_KEYS.includes(row.status) && row.statusAny === undefined;
        check(row.c === w.c && statusOk
          && typeof row.source === 'string' && /\S/.test(row.source) && Array.isArray(row.seq) && row.seq.length === w.als.length
          && (!!row.keepNormalCounter === !!w.keepNormalCounter)
          && (w.seqCounterKey ? row.seqCounterKey === w.seqCounterKey && !!row.resetSeqOnSkill === !!w.resetSeqOnSkill : row.seqCounterKey === undefined && row.resetSeqOnSkill === undefined),
          tag + ' 行结构/状态键/seq 长度/独立计数标记非法：' + JSON.stringify({ c: row.c, status: row.status, statusAny: row.statusAny, seq: row.seq && row.seq.length, seqCounterKey: row.seqCounterKey, resetSeqOnSkill: row.resetSeqOnSkill, source: row.source }));
        if (!Array.isArray(row.seq)) continue;
        const pool = TL_ACTIONS.filter((v) => v.c === w.c && v.a === 'attack');
        for (let i = 0; i < row.seq.length; i++) {
          const it = row.seq[i] || {};
          const al = it.al | 0;
          const scGroups = Array.isArray(it.sc) ? it.sc : null;
          const hmAbil = it.hmAbil ? String(it.hmAbil) : '';
          const hit = pool.filter((v) => {
            if ((v.al | 0) !== al) return false;
            if (scGroups) {
              const vsc = Array.isArray(v.sc) ? v.sc : [];
              if (!scGroups.some((need) => Array.isArray(need) && vsc.some((g) => Array.isArray(g) && need.every((k) => g.includes(k))))) return false;
            }
            if (hmAbil && !(v.hm || []).some((h) => String(TL_ABILITIES[h[2]] || '').startsWith(hmAbil))) return false;
            return true;
          });
          check(al === w.als[i] && hit.length === 1, tag + ' seq[' + i + '] 应唯一匹配 al=' + w.als[i] + (w.hmAbils ? '（hmAbil=' + w.hmAbils[i] + '）' : '') + '，实际 al=' + al + ' 匹配 ' + hit.length + ' 个');
          if (i === 0 && w.firstSc) {
            const cynoQ = statusSid('cyno-q');
            check(cynoQ >= 0 && scGroups && scGroups.some((need) => Array.isArray(need) && need.includes(cynoQ)), tag + ' seq[0] 应带 sc=[[' + cynoQ + ']]（cyno-q）以区分 Pactsworn 0 与物理 Normal 0');
          }
          if (w.hmAbils) {
            check(hmAbil === w.hmAbils[i] && hit.length === 1 && (hit[0].hm || []).some((h) => String(TL_ABILITIES[h[2]] || '').startsWith(w.hmAbils[i]))
              && hit[0].hm.every((h) => TL_ELEMENTS[h[3]] === (w.hmElem || 'dendro')),
              tag + ' seq[' + i + '] 应 hmAbil=' + w.hmAbils[i] + ' 且命中全为 ' + (w.hmElem || 'dendro') + '，实际 ' + JSON.stringify({ hmAbil, hm: hit[0] && hit[0].hm.map((h) => [TL_ABILITIES[h[2]], TL_ELEMENTS[h[3]]]) }));
          }
        }
      }
      // v0.30：基尼奇 Loop Shot 1 提取伪影修正对账（hm/hxd/ef/ability 名与源码 skillAttackHitmarks[1]={31,38} 一致）。
      {
        const kRows = TL_ACTIONS.filter((v) => v.c === '基尼奇' && v.a === 'attack' && (v.al | 0) === 53);
        const ls1 = kRows.find((v) => (v.hm || []).some((h) => TL_ABILITIES[h[2]] === 'Loop Shot 1'));
        const ls0 = kRows.find((v) => (v.hm || []).some((h) => TL_ABILITIES[h[2]] === 'Loop Shot 0'));
        check(kRows.length === 2 && !!ls0 && !!ls1
          && JSON.stringify(ls0.hm.map((h) => [h[0], h[1], TL_ABILITIES[h[2]], TL_ELEMENTS[h[3]]])) === JSON.stringify([[30, 30, 'Loop Shot 0', 'dendro'], [38, 38, 'Loop Shot 0', 'dendro']])
          && JSON.stringify(ls1.hm.map((h) => [h[0], h[1], TL_ABILITIES[h[2]], TL_ELEMENTS[h[3]]])) === JSON.stringify([[31, 31, 'Loop Shot 1', 'dendro'], [38, 38, 'Loop Shot 1', 'dendro']]),
          '基尼奇 al53 两行应分别为 Loop Shot 0 [30,38] / Loop Shot 1 [31,38]（dendro），实际 ' + JSON.stringify(kRows.map((v) => (v.hm || []).map((h) => [h[0], h[1], TL_ABILITIES[h[2]], TL_ELEMENTS[h[3]]]))));
        const deso = statusSid('kinich::desolation') >= 0 ? statusSid('kinich::desolation') : statusSid('desolation');
        check(!!ls1 && Array.isArray(ls1.hxd) && ls1.hxd.length === 2 && JSON.stringify(ls1.hxd) === JSON.stringify([[54, 25, 0, 0, 4], [54, 0, 0, 0, 0]])
          && deso >= 0 && JSON.stringify(ls1.ef) === JSON.stringify([[deso, 31, 720, 0, 1, 1], [deso, 38, 720, 0, 1, 1]])
          && JSON.stringify(ls1.f) === JSON.stringify([33, 32, 40, 53, 53, 53, 38, 21, 34, 38, 51, 53, 53, 53])
          && (ls1.cq | 0) === 21 && (ls1.ni | 0) === 1,
          '基尼奇 Loop Shot 1 行 hxd/ef/f/cq/ni 应 = 源码修正值（hxd [54,25,0,0,4]/[54,0,0,0,0]；ef desolation@31/38；f=skillAttackFrames[1]；cq=21；ni=1），实际 ' + JSON.stringify({ hxd: ls1 && ls1.hxd, ef: ls1 && ls1.ef, f: ls1 && ls1.f, cq: ls1 && ls1.cq, ni: ls1 && ls1.ni }));
        check(!!ls1 && JSON.stringify(TL_META.stats.kinichLoopShot && { fixed: TL_META.stats.kinichLoopShot.fixed, chars: TL_META.stats.kinichLoopShot.chars })
          === JSON.stringify({ fixed: 1, chars: ['基尼奇'] }),
          'stats.kinichLoopShot 应为 {fixed:1, chars:["基尼奇"]}，实际 ' + JSON.stringify(TL_META.stats.kinichLoopShot));
      }
    }
  } else {
    check(false, 'TL_STANCE_ATTACK 缺失（v0.29 姿态内普攻连段数据表）');
  }
}
// ---------- 6c. v0.30：TL_ACTION_VARIANT_STATUS_REMOVE（杜林黑白重按互删数据表） ----------
// 2 行：白重按 skill al=83 删 denial-of-darkness / 黑重按 attack ni=1 al=67 删 confirmation-of-purity。
// 对账：源码键名/动作/变体（数据 sc 要求窗口状态、ef 只加己方状态 → 缺“删对方”）；stats.actionVariantStatusRemove。
if (typeof TL_ACTION_VARIANT_STATUS_REMOVE !== 'undefined' || (TL_META.stats && TL_META.stats.actionVariantStatusRemove)) {
  const rows = TL_ACTION_VARIANT_STATUS_REMOVE;
  check(Array.isArray(rows), 'TL_ACTION_VARIANT_STATUS_REMOVE 缺失（v0.30 杜林互删数据表；请重新运行 node tools/gen_timeline_data.mjs）');
  if (Array.isArray(rows)) {
    check(rows.length === 2, 'TL_ACTION_VARIANT_STATUS_REMOVE 应为 2 行（杜林白重按删黑 / 黑重按删白），实际 ' + rows.length);
    const winKey = 'durin-essential-transformation';
    const exp = [
      { c: '杜林', action: 'skill', al: 83, status: 'denial-of-darkness', adds: 'confirmation-of-purity' },
      { c: '杜林', action: 'attack', ni: 1, al: 67, status: 'confirmation-of-purity', adds: 'denial-of-darkness' },
    ];
    for (const e of exp) {
      const row = rows.find((r) => r && r.c === e.c && r.action === e.action
        && Array.isArray(r.variants) && r.variants.map(Number).includes(e.al)
        && Array.isArray(r.statuses) && r.statuses.includes(e.status));
      check(!!row, 'TL_ACTION_VARIANT_STATUS_REMOVE 缺行：' + e.c + ' ' + e.action + ' al=' + e.al + ' 删 ' + e.status);
      if (!row) continue;
      const tag = 'TL_ACTION_VARIANT_STATUS_REMOVE[' + e.c + ' ' + e.action + ']';
      check(typeof row.src === 'string' && row.src.length > 0, tag + ' 缺源码证据 src');
      if (e.ni !== undefined) check((row.ni | 0) === e.ni, tag + ' ni 应为 ' + e.ni + '，实际 ' + row.ni);
      check(Array.isArray(row.statuses) && row.statuses.every((k) => TL_STATUS_KEYS.includes(k)), tag + ' statuses 含未知状态键：' + JSON.stringify(row.statuses));
      check(Array.isArray(row.variants) && row.variants.length > 0, tag + ' variants 非法');
      // 变体必须唯一匹配；数据自证：sc 要求窗口状态 + ef 施加己方状态 + ef 不含待删对方状态（所以确需本表删除）
      const hit = TL_ACTIONS.filter((v) => v.c === e.c && v.a === e.action && (v.al | 0) === e.al && (e.ni === undefined || (v.ni | 0) === e.ni));
      check(hit.length === 1, tag + ' 变体应唯一匹配 ' + e.c + '/' + e.action + '/al=' + e.al + '，实际 ' + hit.length + ' 个');
      if (hit.length === 1) {
        const v = hit[0];
        const wi = TL_STATUS_KEYS.indexOf(winKey);
        const si = TL_STATUS_KEYS.indexOf(e.status);
        const ai = TL_STATUS_KEYS.indexOf(e.adds);
        check(wi >= 0 && si >= 0 && ai >= 0, tag + ' 源码键名应在 TL_STATUS_KEYS：' + winKey + ' / ' + e.status + ' / ' + e.adds);
        check((v.sc || []).some((g) => Array.isArray(g) && g.includes(wi)), tag + ' 变体 sc 应要求窗口状态 ' + winKey + '（源码只在窗口激活时走重按分支）');
        check((v.ef || []).some((x) => (x[0] | 0) === ai), tag + ' 变体 ef 应施加己方状态 ' + e.adds + '（数据自证：重按只加己方状态）');
        check((v.ef || []).every((x) => (x[0] | 0) !== si), tag + ' 变体 ef 不应已含对方状态 ' + e.status + '（故需本表删除）');
      }
    }
    const ast = TL_META.stats && TL_META.stats.actionVariantStatusRemove;
    check(!!ast && ast.rows === 2 && ast.rows === rows.length, 'stats.actionVariantStatusRemove.rows 应为 2，实际 ' + (ast && ast.rows));
    check(!!ast && Array.isArray(ast.chars) && ast.chars.join() === '杜林', 'stats.actionVariantStatusRemove.chars 应为 [杜林]，实际 ' + JSON.stringify(ast && ast.chars));
    check(!!ast && Array.isArray(ast.actions) && ast.actions.slice().sort().join() === 'attack,skill', 'stats.actionVariantStatusRemove.actions 应为 [attack,skill]，实际 ' + JSON.stringify(ast && ast.actions));
  }
} else {
  check(false, 'TL_ACTION_VARIANT_STATUS_REMOVE 缺失（v0.30 杜林互删数据表）');
}
ok.push('TL_ACTION_VARIANT_STATUS_REMOVE（v0.30）：2 行 = 白重按 skill al=83 删 denial-of-darkness / 黑重按 attack ni=1 al=67 删 confirmation-of-purity；数据自证（sc 要求窗口 + ef 只加己方状态）与 stats 对账通过');
// ---------- 7. 命座差分（逐级累加 + 字段合法性） ----------
// 命座差分与 C0 一样必须通过：al>0、cq<=al、帧表 14 帧、hm/ef/cd/en 结构合法、下标不越界、
// ef 无重复（D7）且满足 T20（同天赋单效果）。hm/ef/cd/en 是整表替换，不按元素合并。
function variantsOf(name) {
  return TL_CHARS[name].actions.map((i) => {
    const a = TL_ACTIONS[i];
    return {
      a: a.a, p: a.p, st: a.st, ni: a.ni, al: a.al, cq: a.cq, f: a.f.slice(), rf: a.rf,
      hm: deepClone(a.hm || []), ef: deepClone(a.ef || []), cd: deepClone(a.cd || []), en: deepClone(a.en || []),
      // v0.23 / Q92：可选字段 hxd（与 hm 等长）；未写 = null（无逐 hit 附着/hitlag 数据）
      hxd: Array.isArray(a.hxd) ? deepClone(a.hxd) : null,
      efp: (Array.isArray(a.efp) ? deepClone(a.efp) : null),
      stm: (typeof a.stm === 'number' ? a.stm : null), knownFrames: true,
      chg: (typeof a.chg === 'number' ? a.chg : null),
      // v0.26 / P4c：D5 airborne 当前值 / D4 special_resources 当前表（C0 = TL_ACTIONS.air / .sr）
      air: Number(a.air) || 0,
      sr: Array.isArray(a.sr) ? deepClone(a.sr) : [],
    };
  });
}
function deepClone(v) { return JSON.parse(JSON.stringify(v)); }
function consCheckHm(tag, hm) {
  if (!Array.isArray(hm)) { fail(tag + ' hm 不是数组'); return false; }
  for (const h of hm) {
    if (!Array.isArray(h) || h.length !== 4) { fail(tag + ' hm 条目不是 4 元组'); return false; }
    const [snap, dmg, ai, ei] = h;
    if (!isInt(snap) || snap < 0) { fail(tag + ' hm snapshot 非法：' + snap); return false; }
    if (!isInt(dmg) || dmg < snap) { fail(tag + ' hm damage 非法：' + dmg); return false; }
    if (!isInt(ai) || ai < 0 || ai >= TL_ABILITIES.length) { fail(tag + ' hm ability 下标越界'); return false; }
    if (!isInt(ei) || ei < 0 || ei >= TL_ELEMENTS.length) { fail(tag + ' hm element 下标越界'); return false; }
  }
  return true;
}
/** v0.23 / Q92：hxd 数组校验（与 hm 等长；元素 null 或 hxdEntryError 校验通过）。
 *  [] 是引擎在 hitmarks 整表替换时的临时清空标记，数据必须在同条目随后写 {field:'hxd',to:null} 消除。 */
function consCheckHxd(tag, hxd, hm) {
  if (hxd === null || hxd === undefined) return true;
  if (!Array.isArray(hxd)) { fail(tag + ' hxd 不是数组/null'); return false; }
  if (hxd.length !== (hm || []).length) { fail(tag + ' hxd 长度 ' + hxd.length + ' ≠ hm 长度 ' + (hm || []).length); return false; }
  for (let i = 0; i < hxd.length; i++) {
    const err = hxdEntryError(hxd[i], (TL_ICD || []).length, hm[i]);
    if (err) { fail(tag + ' ' + err); return false; }
  }
  return true;
}
function consCheckEf(tag, ef) {
  if (!Array.isArray(ef)) { fail(tag + ' ef 不是数组'); return false; }
  const seen = new Set();
  const mainNames = new Map();   // cat -> Set(非 offAxis 效果名)
  const offNames = new Map();    // cat -> Set(offAxis 效果名)
  for (const e of ef) {
    // v0.13 / Q55：ef 允许 5 或 6 元组；第 6 元素 offAxis 必须是整数 0/1（省略=0）
    // v0.20 / Q74：允许 7 元组，第 7 元素 late=1
    if (!Array.isArray(e) || (e.length !== 5 && e.length !== 6 && e.length !== 7)) { fail(tag + ' ef 条目不是 5/6/7 元组'); return false; }
    const [si, start, dur, ki, oi] = e;
    const offAxis = e.length > 5 ? e[5] : 0;
    if (e.length > 5 && (!isInt(offAxis) || (offAxis !== 0 && offAxis !== 1))) {
      fail(tag + ' ef 第 6 元素 offAxis 必须是整数 0/1（实际 ' + JSON.stringify(e[5]) + '）');
      return false;
    }
    if (e.length === 7 && e[6] !== 1) { fail(tag + ' ef 第 7 元素 late 只允许 1'); return false; }
    if (!isInt(si) || si < 0 || si >= TL_STATUS_KEYS.length) { fail(tag + ' ef status 下标越界'); return false; }
    if (!isInt(start) || start < 0) { fail(tag + ' ef start 非法'); return false; }
    if (!isInt(dur) || dur < 0) { fail(tag + ' ef duration 非法'); return false; }
    if (!isInt(ki) || ki < 0 || ki >= TL_KINDS.length) { fail(tag + ' ef kind 下标越界'); return false; }
    if (TL_KINDS[ki] === 'icd') { fail(tag + ' ef 含 ICD 效果（契约要求只保留非 ICD）'); return false; }
    if (!isInt(oi) || oi < 0 || oi >= TL_OPS.length) { fail(tag + ' ef operation 下标越界'); return false; }
    const dupKey = si + '|' + start + '|' + dur + '|' + ki;
    if (seen.has(dupKey)) { fail(tag + ' ef 有重复效果条目（同一 status/start/duration/kind）：' + TL_STATUS_KEYS[si]); return false; }
    seen.add(dupKey);
    if (dur === 0) {
      const st = TL_STATUSES[TL_STATUS_KEYS[si]];
      if (!st || !st.inf) { fail(tag + ' ef 有 duration=0 但状态不是 infinite：' + TL_STATUS_KEYS[si]); return false; }
    }
    const st = TL_STATUSES[TL_STATUS_KEYS[si]];
    if (!st || !T20_CATS.has(st.cat)) {
      // v0.18：规则1/5 判为「其他」的效果也标 offAxis（增益轴不显示），允许；其它类别不允许
      if (offAxis === 1 && !(st && st.cat === '其他')) { fail(tag + ' offAxis 效果类别不属于 A/E/Q/T4/T5/其他：' + (st ? st.cat + '·' + st.n : si)); return false; }
      continue;
    }
    const map = offAxis === 1 ? offNames : mainNames;
    if (!map.has(st.cat)) map.set(st.cat, new Set());
    map.get(st.cat).add(st.n);
  }
  for (const [cat, names] of mainNames) {
    if (names.size > 1) {
      fail(tag + ' ef 在同一类别 ' + cat + ' 下有 ' + names.size + ' 个不同的非 offAxis 效果名（' + [...names].join('、') +
        '），违反“每个天赋最多 1 个主要效果”（T20）');
      return false;
    }
  }
  for (const [cat, names] of offNames) {
    const main = mainNames.get(cat);
    if (!main || !main.size) {
      fail(tag + ' ef 的类别 ' + cat + ' 只有 offAxis 效果、没有主要效果（不能把整个类别都隐藏）');
      return false;
    }
    for (const nm of names) {
      if (main.has(nm)) { fail(tag + ' ef 的 offAxis 效果名与同类主要效果名相同：' + cat + '·' + nm); return false; }
    }
  }
  return true;
}
function consCheckCd(tag, cd) {
  if (!Array.isArray(cd)) { fail(tag + ' cd 不是数组'); return false; }
  for (const c of cd) {
    // P4c：cd 允许可选第 4 元素 charges（总充能次数；1 省略）
    if (!Array.isArray(c) || (c.length !== 3 && c.length !== 4)) { fail(tag + ' cd 条目不是 3 元组（可选第 4 元素 charges）'); return false; }
    if (![0, 1].includes(c[0])) { fail(tag + ' cd 技能下标非法'); return false; }
    if (!isInt(c[1]) || c[1] < 0) { fail(tag + ' cd start 非法'); return false; }
    if (!isInt(c[2]) || c[2] <= 0) { fail(tag + ' cd duration 非法'); return false; }
    if (c.length === 4 && (!isInt(c[3]) || c[3] < 1)) { fail(tag + ' cd 第 4 元素 charges 必须是 ≥1 整数'); return false; }
  }
  return true;
}
/** v0.22 / Q74 数据化：efp 数组校验（与 ef 等长；元素 null 或前提数组）。
 *  前提元素：[0,statusIdx,activeFlag(0/1)] / [1,resIdx,min] / [2,cons] / [3,resIdx,min,cons]（OR）。 */
function consCheckEfp(tag, efp) {
  if (!Array.isArray(efp)) { fail(tag + ' efp 不是数组'); return false; }
  for (const pre of efp) {
    if (pre === null) continue;
    if (!Array.isArray(pre)) { fail(tag + ' efp 条目不是 null/数组：' + JSON.stringify(pre)); return false; }
    for (const c of pre) {
      if (!Array.isArray(c) || !c.length) { fail(tag + ' efp 前提元素不是数组'); return false; }
      if (c[0] === 0) {
        if (!isInt(c[1]) || c[1] < 0 || c[1] >= TL_STATUS_KEYS.length) { fail(tag + ' efp [0] statusIdx 越界'); return false; }
        if (c[2] !== 0 && c[2] !== 1) { fail(tag + ' efp [0] activeFlag 必须是 0/1'); return false; }
      } else if (c[0] === 1) {
        if (!isInt(c[1]) || c[1] < 0 || !TL_RES || c[1] >= TL_RES.names.length) { fail(tag + ' efp [1] resIdx 越界'); return false; }
        if (typeof c[2] !== 'number' || !(c[2] >= 0)) { fail(tag + ' efp [1] min 非法'); return false; }
      } else if (c[0] === 2) {
        if (!isInt(c[1]) || c[1] < 1 || c[1] > 6) { fail(tag + ' efp [2] cons 必须是 1..6'); return false; }
      } else if (c[0] === 3) {
        // OR 语义 [3,resIdx,min,cons] = 资源≥min 或 命座≥cons（opal-fire-state 的夜魂≥50 / C6 免门槛）
        if (!isInt(c[1]) || c[1] < 0 || !TL_RES || c[1] >= TL_RES.names.length) { fail(tag + ' efp [3] resIdx 越界'); return false; }
        if (typeof c[2] !== 'number' || !(c[2] >= 0)) { fail(tag + ' efp [3] min 非法'); return false; }
        if (!isInt(c[3]) || c[3] < 1 || c[3] > 6) { fail(tag + ' efp [3] cons 必须是 1..6'); return false; }
      } else { fail(tag + ' efp 前提类型未知：' + c[0]); return false; }
    }
  }
  return true;
}
function consCheckEn(tag, en) {
  if (!Array.isArray(en)) { fail(tag + ' en 不是数组'); return false; }
  for (const e of en) {
    if (!Array.isArray(e) || e.length !== 3) { fail(tag + ' en 条目不是 3 元组'); return false; }
    if (![0, 1].includes(e[0])) { fail(tag + ' en kind 非法'); return false; }
    if (!isInt(e[1]) || e[1] < 0) { fail(tag + ' en start 非法'); return false; }
    if (typeof e[2] !== 'number' || e[2] < 0) { fail(tag + ' en amount 非法'); return false; }
  }
  return true;
}
const consChars = new Set();
const consFieldsUsed = new Map();   // 角色 -> 已使用的整表替换字段（与 TL_CONS_BLOCKED 交叉检查）
let consReplCount = { hitmarks: 0, effects: 0, cooldowns: 0, energy: 0, stamina_cost: 0 };
// v0.23 / Q92：命座差分里 hxd 整表替换（null）的条数（与 TL_META.stats.reactions.hxd.consCleared 对账）
let consHxdCount = 0;
// v0.22：命座差分 efp 整表替换统计（与 TL_META.stats.efp.consVariants 对账）
let consEfpCount = 0;
// P4c：命座 charges 差分统计（与 TL_META.stats.charges 对账）
let consChargeCount = 0;
const consChargeChars = new Set();
// v0.26 / P4c：D4 srAdd / D5 air 差分统计（与 TL_META.stats.consSpecial / consAirborne 对账）
let consSrAddItems = 0;
const consSrAddChars = new Set();
let consAirEmitCount = 0;
const consAirEmitChars = new Set();
// v0.20 / Q74：命座差分 effects 整表替换里的 late=1 统计（与 TL_META.stats.late 对账）
let consLateRows = 0;
const consLateKeys = new Set();
const consLateChars = new Set();
const consLateVariants = new Set();
for (const [name, levels] of Object.entries(TL_CONS)) {
  consChars.add(name);
  if (!charSet.has(name)) { fail('TL_CONS 含未知角色：' + name); continue; }
  const state = variantsOf(name);
  for (let lv = 1; lv <= 6; lv++) {
    const entries = levels[String(lv)];
    if (!entries) continue;
    if (!Array.isArray(entries)) { fail('TL_CONS[' + name + '][' + lv + '] 不是数组'); continue; }
    for (const e of entries) {
      const tag = 'TL_CONS[' + name + '][' + lv + '] ' + e.a + '/v' + e.v;
      if (!e || typeof e !== 'object') { fail(tag + ' 不是对象'); continue; }
      if (!ACTION_TYPES.has(e.a)) { fail(tag + ' 动作类型非法'); continue; }
      if (!isInt(e.v) || e.v < 0) { fail(tag + ' v 非法'); continue; }
      const same = state.filter((v) => v.a === e.a);
      if (e.added) {
        if (!isInt(e.al) || e.al <= 0) fail(tag + ' 新增变体 al 必须 >0');
        if (e.v !== same.length) fail(tag + ' 新增变体 v 应为追加下标 ' + same.length + '（实际 ' + e.v + '）');
        state.push({
          a: e.a, p: e.p || '', st: e.st || '', ni: e.ni || 0, al: e.al, cq: e.al, f: null, rf: null,
          hm: [], ef: [], efp: null, cd: [], en: [], stm: null, knownFrames: false, hxd: null,
          air: 0, sr: [],
        });
        continue;
      }
      const v = same[e.v];
      if (!v) { fail(tag + ' 找不到对应变体（同动作组只有 ' + same.length + ' 个）'); continue; }
      if (!Array.isArray(e.ch) || !e.ch.length) { fail(tag + ' ch 为空'); continue; }
      for (const c of e.ch) {
        if (!c || typeof c !== 'object') { fail(tag + ' ch 条目不是对象'); continue; }
        if (c.field === 'frames') {
          if (!v.knownFrames) { fail(tag + ' 对未知帧表的变体应用 frames 差分'); continue; }
          if (!Array.isArray(c.from) || c.from.length !== 14) fail(tag + ' frames.from 不是 14 帧');
          else if (!deepEq(c.from, v.f)) fail(tag + ' frames.from 与累计后的当前帧表不一致');
          if (!Array.isArray(c.to) || c.to.length !== 14) fail(tag + ' frames.to 不是 14 帧');
          else if (!c.to.every((x) => isInt(x) && x >= 0)) fail(tag + ' frames.to 含非法值');
          else v.f = c.to.slice();
        } else if (c.field === 'animation_length') {
          if (v.al !== c.from) fail(tag + ' animation_length.from 不一致（当前 ' + v.al + ' / from ' + c.from + '）');
          if (!isInt(c.to) || c.to <= 0) fail(tag + ' animation_length.to 非法');
          else v.al = c.to;
        } else if (c.field === 'can_queue_after') {
          if (v.cq !== c.from) fail(tag + ' can_queue_after.from 不一致（当前 ' + v.cq + ' / from ' + c.from + '）');
          if (!isInt(c.to) || c.to < 0) fail(tag + ' can_queue_after.to 非法');
          else v.cq = c.to;
        } else if (c.field === 'input.release_frame') {
          if (v.rf !== c.from) fail(tag + ' input.release_frame.from 不一致（当前 ' + v.rf + ' / from ' + c.from + '）');
          if (c.to !== null && (!isInt(c.to) || c.to < 0)) fail(tag + ' input.release_frame.to 非法');
          else v.rf = c.to;
        } else if (c.field === 'hitmarks') {
          if (c.from !== undefined && !deepEq(c.from, v.hm)) fail(tag + ' hitmarks.from 与当前命中表不一致（整表替换）');
          if (consCheckHm(tag, c.to)) {
            v.hm = deepClone(c.to); consReplCount.hitmarks++;
            // v0.23 / Q92：引擎在 hitmarks 整表替换时把 hxd 清成 []（防止旧 hxd 与新 hm 错位）；
            // 数据随后会显式写 {field:'hxd',to:null}。这里按同一语义重放。
            v.hxd = [];
          }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('hitmarks');
        } else if (c.field === 'hxd') {
          // v0.23 / Q92：命座差分替换 hitmarks 时 hxd 整表替换为 null（无逐 hit 附着数据）。
          if (c.to !== null && !Array.isArray(c.to)) fail(tag + ' hxd.to 必须是 null 或数组');
          else if (Array.isArray(c.to) && c.to.length !== v.hm.length) fail(tag + ' hxd.to 长度 ' + c.to.length + ' ≠ 当前 hm 条目数 ' + v.hm.length);
          else { v.hxd = c.to === null ? null : deepClone(c.to); if (c.to === null) consHxdCount++; }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('hxd');
        } else if (c.field === 'effects') {
          if (c.from !== undefined && !deepEq(c.from, v.ef)) fail(tag + ' effects.from 与当前效果表不一致（整表替换）');
          if (consCheckEf(tag, c.to)) {
            v.ef = deepClone(c.to); consReplCount.effects++;
            // v0.20 / Q74：命座差分 effects 整表替换里的 late=1 也统计（白名单按 gk/action/ni/raw key 对账）
            const cgk = TL_CHARS[name] && TL_CHARS[name].gk;
            for (const t of c.to) {
              if (!Array.isArray(t) || t.length !== 7) continue;
              if (!(t[1] > v.al)) fail(tag + ' effects 整表替换里 late=1 的 start 未超过当前 al');
              consLateRows++;
              const tuk = String(TL_STATUS_KEYS[t[0]] || '');
              const traw = cgk && tuk.indexOf(cgk + '::') === 0 ? tuk.slice(cgk.length + 2) : tuk;
              consLateKeys.add(cgk + '\u0000' + e.a + '\u0000' + (e.ni | 0) + '\u0000' + traw);
              consLateChars.add(cgk);
              consLateVariants.add(cgk + '|' + e.a + '|' + (e.p || '') + '|' + (e.st || '') + '|' + (e.ni | 0));
            }
          }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('effects');
        } else if (c.field === 'efp') {
          // v0.22 / Q74 数据化：effects 整表替换时同步整表替换 efp（与当前 ef 等长；null 或前提数组）
          if (!Array.isArray(c.to)) fail(tag + ' efp.to 不是数组');
          else if (c.to.length !== v.ef.length) fail(tag + ' efp.to 长度 ' + c.to.length + ' ≠ 当前 ef 条目数 ' + v.ef.length);
          else if (consCheckEfp(tag, c.to)) { v.efp = deepClone(c.to); consEfpCount++; }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('efp');
        } else if (c.field === 'cooldowns') {
          if (c.from !== undefined && !deepEq(c.from, v.cd)) fail(tag + ' cooldowns.from 与当前冷却表不一致（整表替换）');
          if (consCheckCd(tag, c.to)) { v.cd = deepClone(c.to); consReplCount.cooldowns++; }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('cooldowns');
        } else if (c.field === 'charges') {
          // P4c / §3.1：命座 charges 差分（整表替换语义；只对 E 启用多充能）
          if (c.from !== undefined && !deepEq(c.from, v.chg)) fail(tag + ' charges.from 与当前值不一致（整表替换）');
          if (!isInt(c.to) || c.to < 1) fail(tag + ' charges.to 必须是 ≥1 整数：' + JSON.stringify(c.to));
          else {
            if (e.a !== 'skill') fail(tag + ' charges 只允许出现在 E（skill）变体上（Q 不做多充能）');
            v.chg = c.to;
            consChargeCount++;
            consChargeChars.add(name);
          }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('charges');
        } else if (c.field === 'energy') {
          if (c.from !== undefined && !deepEq(c.from, v.en)) fail(tag + ' energy.from 与当前能量表不一致（整表替换）');
          if (consCheckEn(tag, c.to)) { v.en = deepClone(c.to); consReplCount.energy++; }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('energy');
        } else if (c.field === 'stamina_cost') {
          if (typeof c.to !== 'number' || !(c.to >= 0)) fail(tag + ' stamina_cost.to 非法');
          else { v.stm = c.to; consReplCount.stamina_cost++; }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('stamina_cost');
        } else if (c.field === 'air') {
          // v0.26 / P4c：D5 airborne 差分 {field:'air', from, to}（0=不腾空/1=SetAirborne/2=帧表窗口）
          if (![0, 1, 2].includes(c.to)) fail(tag + ' air.to 必须是 0/1/2：' + JSON.stringify(c.to));
          else if (c.from !== undefined && c.from !== v.air) fail(tag + ' air.from 与当前值不一致（当前 ' + v.air + ' / from ' + c.from + '）');
          else {
            if (c.from !== undefined && c.from === c.to) fail(tag + ' air.from 与 air.to 相同（应直接不写条目）');
            v.air = c.to;
            consAirEmitCount++;
            consAirEmitChars.add(name);
          }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('air');
        } else if (c.field === 'srAdd') {
          // v0.26 / P4c：D4 special_resources 白名单追加（只追加事件，不替换 C0 的 sr 表）
          if (!Array.isArray(c.to) || !c.to.length) { fail(tag + ' srAdd.to 必须是非空数组'); continue; }
          let okAdd = true;
          for (const t of c.to) {
            if (!Array.isArray(t) || t.length !== 4) { fail(tag + ' srAdd 条目不是 4 元组'); okAdd = false; continue; }
            const [ri, kind, start, amount] = t;
            if (!isInt(ri) || ri < 0 || ri >= TL_RES.names.length) { fail(tag + ' srAdd 资源下标越界：' + ri); okAdd = false; continue; }
            if (![0, 1, 2, 3].includes(kind)) { fail(tag + ' srAdd kind 非法：' + kind); okAdd = false; continue; }
            if (!isInt(start) || start < 0) { fail(tag + ' srAdd start 非法：' + start); okAdd = false; continue; }
            if ((kind === 0 || kind === 1) && !(typeof amount === 'number' && amount > 0)) { fail(tag + ' srAdd amount 非法：' + amount); okAdd = false; continue; }
            const c0Starts = v.sr.filter((s) => Array.isArray(s) && s[0] === ri && s[1] === kind).map((s) => s[2]);
            if (!c0Starts.includes(start)) { fail(tag + ' srAdd start 与 C0 sr 同资源同 kind 行不对齐：' + start + '（C0: ' + c0Starts.join('/') + '）'); okAdd = false; continue; }
          }
          if (okAdd) {
            for (const t of c.to) {
              const dup = v.sr.some((s) => Array.isArray(s) && s[0] === t[0] && s[1] === t[1] && s[2] === t[2] && s[3] === t[3]);
              if (dup) { fail(tag + ' srAdd 与现有 sr 重复：' + JSON.stringify(t)); continue; }
              v.sr.push(t.slice());
              consSrAddItems++;
              consSrAddChars.add(name);
            }
            v.sr.sort((a, b) => (a[2] - b[2]) || (a[1] - b[1]) || (a[0] - b[0]));
          }
          if (!consFieldsUsed.has(name)) consFieldsUsed.set(name, new Set());
          consFieldsUsed.get(name).add('srAdd');
        } else {
          fail(tag + ' 未知字段：' + c.field);
        }
      }
    }
    // 每级应用后校验（含整表替换后的 hm/ef/cd/en）
    for (const v of state) {
      if (!(v.al > 0)) fail('TL_CONS[' + name + '] C' + lv + ' 应用后 ' + v.a + ' 的 al<=0');
      if (v.cq > v.al) fail('TL_CONS[' + name + '] C' + lv + ' 应用后 ' + v.a + ' 的 cq>al');
      if (v.knownFrames && (!Array.isArray(v.f) || v.f.length !== 14)) fail('TL_CONS[' + name + '] C' + lv + ' 应用后帧表长度异常');
      if (!consCheckHm('TL_CONS[' + name + '] C' + lv + ' ' + v.a, v.hm)) { /* 失败已记录 */ }
      if (!consCheckHxd('TL_CONS[' + name + '] C' + lv + ' ' + v.a, v.hxd, v.hm)) { /* 失败已记录 */ }
      if (!consCheckEf('TL_CONS[' + name + '] C' + lv + ' ' + v.a, v.ef)) { /* 失败已记录 */ }
      // v0.26 / v0.43-5：规则驱动状态（白燧/流浪者A4/Prune窗）任何命座等级应用后的ef都不应再出现。
      for (const omit of RULE_DRIVEN_EF_OMIT) {
        const ridx = TL_STATUS_KEYS.indexOf(omit.raw);
        if (ridx >= 0 && Array.isArray(v.ef) && v.ef.some((e) => Array.isArray(e) && (Number(e[0]) | 0) === ridx)) {
          fail('TL_CONS[' + name + '] C' + lv + ' ' + v.a + ' 应用后仍含 ' + omit.raw + ' ef（规则驱动剔除失效）');
        }
      }
      if (!consCheckCd('TL_CONS[' + name + '] C' + lv + ' ' + v.a, v.cd)) { /* 失败已记录 */ }
      if (!consCheckEn('TL_CONS[' + name + '] C' + lv + ' ' + v.a, v.en)) { /* 失败已记录 */ }
      if (v.chg !== null && v.chg !== undefined && (!isInt(v.chg) || v.chg < 1)) {
        fail('TL_CONS[' + name + '] C' + lv + ' ' + v.a + ' 应用后 charges 非法：' + JSON.stringify(v.chg));
      }
    }
    // P4c：同一角色同一技能（E/Q）所有显式 charges / 多充能 cd 条目的 charges 必须一致（引擎按技能共享充能状态）
    for (const skill of ['E', 'Q']) {
      const explicit = new Set();
      const base = new Set();
      for (const v of state) {
        const sk = v.a === 'skill' ? 'E' : (v.a === 'burst' ? 'Q' : '');
        if (sk !== skill) continue;
        if (v.chg !== null && v.chg !== undefined) explicit.add(v.chg);
        for (const c of (v.cd || [])) {
          if (Array.isArray(c) && c.length === 4 && c[0] === (skill === 'E' ? 0 : 1) && c[3] > 1) base.add(c[3]);
        }
      }
      if (explicit.size > 1) fail('TL_CONS[' + name + '] C' + lv + ' 应用后 ' + skill + ' 显式 charges 不一致：' + [...explicit].join(' / '));
      if (base.size > 1) fail('TL_CONS[' + name + '] C' + lv + ' 应用后 ' + skill + ' cd charges 不一致：' + [...base].join(' / '));
      if (skill === 'Q' && (explicit.size || base.size)) fail('TL_CONS[' + name + '] C' + lv + ' 应用后 Q 出现多充能（本轮只对 E 启用）');
    }
  }
  const used = consFieldsUsed.get(name) || new Set();
  if (!used.size) warn('TL_CONS[' + name + '] 没有任何命中/效果/冷却/能量整表替换（只有帧/变体差分）');
}
for (const [name, notes] of Object.entries(TL_CONS_BLOCKED)) {
  if (!charSet.has(name)) { fail('TL_CONS_BLOCKED 含未知角色：' + name); continue; }
  if (!Array.isArray(notes)) { fail('TL_CONS_BLOCKED[' + name + '] 不是数组'); continue; }
  for (const t of notes) if (typeof t !== 'string' || !cjk(t)) fail('TL_CONS_BLOCKED[' + name + '] 含非中文/空说明');
  // 与 TL_CONS 交叉检查：已纳入的字段不能再被 blocked 文案说成“未纳入/未实现”
  const used = consFieldsUsed.get(name) || new Set();
  const fieldLabel = {
    hitmarks: 'hitmarks', effects: 'effects', cooldowns: 'cooldowns', charges: 'charges', energy: 'energy', stamina_cost: 'stamina',
    // v0.26 / P4c：D5 air / D4 srAdd 已纳入时，blocked 文案用“自相消/按 D4 不应用”，不得再说“未纳入/未实现”
    air: '腾空/下落窗口（airborne）', srAdd: '特殊资源（special_resources）',
  };
  for (const f of used) {
    const re = new RegExp(fieldLabel[f] + '[^。；]*?(未纳入|未实现)', 'i');
    for (const t of notes) if (re.test(t)) fail('TL_CONS_BLOCKED[' + name + '] 与 TL_CONS 冲突：' + f + ' 已纳入但文案称未实现（' + t + '）');
  }
}
ok.push('命座差分：' + consChars.size + ' 个角色逐级累加通过' +
  '（整表替换 hm ' + consReplCount.hitmarks + ' / ef ' + consReplCount.effects +
  ' / cd ' + consReplCount.cooldowns + ' / en ' + consReplCount.energy + ' / stamina ' + consReplCount.stamina_cost +
  ' / charges ' + consChargeCount + '）');

// v0.28：希诺宁 C1 的 new_actions_vs_previous 为 fast 探针差分伪影（N4 在 C0 full tail 场景已观测；C1 只是 NS 变长才够到）。
//   N4 保留在 C0 TL_ACTIONS；不写 TL_CONS added、不写 C1 blocked；C1 的 NS 540→783 与消耗 ×0.7（core）保持。
{
  const cp = TL_META.stats.consProbeArtifacts;
  check(!!cp && cp.rows === 1 && Array.isArray(cp.items) && cp.items.length === 1 &&
    cp.items[0].char === '希诺宁' && cp.items[0].cons === 1 && cp.items[0].action === 'attack||normal|4',
    'stats.consProbeArtifacts 应登记希诺宁 C1 attack||normal|4 1 条：' + JSON.stringify(cp && cp.items));
  const xb = (TL_CONS_BLOCKED['希诺宁'] || []).join(' ');
  check(!/新增动作|new_actions_vs_previous/.test(xb), 'TL_CONS_BLOCKED[希诺宁] 不应再含“新增动作/缺帧表”文案：' + xb);
  const x1 = (TL_CONS['希诺宁'] || {})['1'] || [];
  check(!x1.some((e) => e && e.added), 'TL_CONS[希诺宁] C1 不应把 attack||normal|4 记成 added（N4 是 C0 动作）：' + JSON.stringify(x1.filter((e) => e && e.added)));
  const xc = TL_CHARS['希诺宁'];
  const xActs = xc ? xc.actions.map((i) => TL_ACTIONS[i]).filter(Boolean) : [];
  const n4 = xActs.find((a) => a.a === 'attack' && (a.ni | 0) === 4 && a.st === 'normal');
  check(!!n4 && n4.al === 69 && Array.isArray(n4.hm) && n4.hm.length === 1 && n4.hm[0][0] === 32 && n4.hm[0][1] === 32 && n4.hm[0][3] === 6,
    '希诺宁 C0 TL_ACTIONS 应保留 attack||normal|4（al=69 / Blade Roller 3 @32f 岩）：' + JSON.stringify(n4 && { al: n4.al, hm: n4.hm }));
  const skillC1 = x1.filter((e) => e && e.a === 'skill');
  const xilonenNs = statusSid('xilonen::nightsoul-blessing');
  const has783 = xilonenNs >= 0 && skillC1.some((e) => (e.ch || []).some((c) => c.field === 'effects' && Array.isArray(c.to) && c.to.some((row) => row[0] === xilonenNs && row[2] === 783)));
  check(has783, 'TL_CONS[希诺宁] C1 应保留 NS 状态 355 时长 540→783 的 effects 差分');
  ok.push('希诺宁 C1（v0.28）：N4 attack||normal|4 保留在 C0（al=69 / Blade Roller 3@32f 岩 / sc=355）；fast-diff 伪影 1 条登记 consProbeArtifacts（不计 blocked/added）；C1 NS 355 540→783 保持（消耗 ×0.7 在 core）');
}

// P4c / §3.1：充能差分与 TL_META.stats.charges 对账（原始子路径变化数可能因同一变体多条而 ≥ 写出条目数）
{
  const cs = TL_META.stats.charges;
  if (cs && typeof cs === 'object') {
    check(cs.consEmitted === consChargeCount,
      'TL_META.stats.charges.consEmitted 与 TL_CONS charges 条目不一致：' + cs.consEmitted + ' vs ' + consChargeCount);
    check(cs.consChars === consChargeChars.size,
      'TL_META.stats.charges.consChars 与 TL_CONS 不一致：' + cs.consChars + ' vs ' + consChargeChars.size);
    check(consChargeCount <= cs.consChanges,
      'TL_CONS charges 写出条目（' + consChargeCount + '）多于识别到的原始变化（' + cs.consChanges + '）');
    ok.push('充能次数（P4c/§3.1）：C0 多充能变体 ' + chargeVariantCount + ' 个 / 角色 ' + chargeVariantsByChar.size +
      '；命座 charges 原始差分 ' + cs.consChanges + ' 条 → 写出 ' + consChargeCount + ' 条 / 角色 ' + consChargeChars.size + ' 个');
  }
}

// ---------- 5c-2. v0.26 / P4c：D4 special_resources 白名单 / D5 airborne / CD 重置等机制 对账 ----------
{
  let consSrc = null;
  try { consSrc = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'gcsim-extract', 'data', 'constellations.json'), 'utf8')); } catch (e) { consSrc = null; }
  // v0.27 / P4c：命座机制证据补充文件（constellation_mechanics.json，v3.8 审计文件；gen 用其门控 ifaC1Energy / tartagliaC6MeleeBurstResetE）。
  let consMechSrc = null;
  try { consMechSrc = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'gcsim-extract', 'data', 'constellation_mechanics.json'), 'utf8')); } catch (e) { consMechSrc = null; }
  if (!consMechSrc) warn('未找到 gcsim-extract/data/constellation_mechanics.json（跳过命座机制证据补充对账，仅做表内自洽校验）');
  if (!consSrc) warn('未找到 ../gcsim-extract/data/constellations.json（跳过 D4/D5/CD 机制 源数据对账，仅做表内自洽校验）');
  const mappedGk = new Set();
  for (const c of Object.values(TL_CHARS)) if (c && c.gk) mappedGk.add(c.gk);
  // 源数据复算：special_resources 行数（205）/ 未映射行（4 aetherpyro）/ airborne 字段条数（15）/ 非 cons_gate 机制数（137）
  let srcSrRows = 0, srcSrUnmapped = 0, srcAirItems = 0, srcMechEntries = 0;
  const srcSrChars = new Set();
  if (consSrc) {
    for (const [gk, levels] of Object.entries(consSrc)) {
      if (!levels || typeof levels !== 'object') continue;
      for (const lv of Object.keys(levels)) {
        const s = levels[lv];
        if (!s || !Array.isArray(s.changes_vs_previous)) continue;
        for (const ch of s.changes_vs_previous) {
          for (const c of (ch.changes || [])) {
            const f = String((c && c.field) || '');
            if (f === 'special_resources') { srcSrRows++; srcSrChars.add(gk); if (!mappedGk.has(gk)) srcSrUnmapped++; }
            if (f.startsWith('airborne.')) srcAirItems++;
          }
        }
        if (mappedGk.has(gk) && Array.isArray(s.source_mechanics)) {
          for (const m of s.source_mechanics) if (m && m.api && m.api !== 'cons_gate') srcMechEntries++;
        }
      }
    }
  }
  const sp = TL_META.stats.consSpecial;
  if (sp && typeof sp === 'object') {
    check(sp.rawDeclared === 205, 'stats.consSpecial.rawDeclared 应为 205（实际 ' + sp.rawDeclared + '）');
    check(sp.rawChars === 13, 'stats.consSpecial.rawChars 应为 13（实际 ' + sp.rawChars + '）');
    if (consSrc) {
      check(sp.rawDeclared === srcSrRows, 'stats.consSpecial.rawDeclared 与 constellations.json 源行数不一致：' + sp.rawDeclared + ' vs ' + srcSrRows);
      check(sp.unmapped === srcSrUnmapped, 'stats.consSpecial.unmapped 与未映射 gk 行数不一致：' + sp.unmapped + ' vs ' + srcSrUnmapped);
      check(sp.rawChars === srcSrChars.size, 'stats.consSpecial.rawChars 与源角色数不一致：' + sp.rawChars + ' vs ' + srcSrChars.size);
    }
    check(sp.rawItems === sp.appliedItems + sp.blockedItems,
      'consSpecial 恒等不成立：rawItems(' + sp.rawItems + ') ≠ applied(' + sp.appliedItems + ') + blocked(' + sp.blockedItems + ')');
    check(sp.rawDeclared === sp.rawItems + sp.unmapped,
      'consSpecial 恒等不成立：rawDeclared(' + sp.rawDeclared + ') ≠ rawItems(' + sp.rawItems + ') + unmapped(' + sp.unmapped + ')');
    check(sp.appliedItems === consSrAddItems, 'stats.consSpecial.appliedItems 与 TL_CONS srAdd 条数不一致：' + sp.appliedItems + ' vs ' + consSrAddItems);
    check(sp.appliedChars === consSrAddChars.size, 'stats.consSpecial.appliedChars 与 TL_CONS srAdd 角色数不一致：' + sp.appliedChars + ' vs ' + consSrAddChars.size);
    check(consSrAddItems === 3 && consSrAddChars.size === 1 && consSrAddChars.has('丝柯克'),
      'D4 白名单应只命中丝柯克 C2 的 3 条 srAdd（实际 ' + consSrAddItems + ' 条 / ' + [...consSrAddChars].join(',') + '）');
    // blocked 文案条数 ↔ 统计对账（D4：按 target 计数；与 blockedItems 一致）
    let srBlockedSum = 0;
    for (const arr of Object.values(TL_CONS_BLOCKED || {})) for (const t of (arr || [])) {
      const m = String(t).match(/特殊资源（special_resources）差分 (\d+) 条按 D4 不应用/);
      if (m) srBlockedSum += Number(m[1]);
    }
    check(srBlockedSum === sp.blockedItems, 'D4 blocked 文案条数之和（' + srBlockedSum + '）≠ stats.consSpecial.blockedItems（' + sp.blockedItems + '）');
    const skC2 = JSON.stringify((TL_CONS['丝柯克'] || {})['2'] || []);
    check((skC2.match(/"field":"srAdd"/g) || []).length === 3 && /\[1,1,18,10\]/.test(skC2) && /\[1,1,19,10\]/.test(skC2),
      '丝柯克 C2 应含 3 条 srAdd（hold +18 / tap +19，+10 蛇之狡谋）');
    ok.push('special_resources 命座差分（P4c/D4）：源 ' + sp.rawDeclared + ' 行 / ' + sp.rawChars + ' 角色 = 编辑器可见 ' + sp.rawItems +
      '（白名单 srAdd ' + sp.appliedItems + ' 条 / ' + sp.appliedChars + ' 角色 + 按 D4 不应用 ' + sp.blockedItems + ' 条 / ' + sp.blockedChars +
      ' 角色）+ 未映射 ' + sp.unmapped + ' 行（火主 aetherpyro）');
  }
  const ab = TL_META.stats.consAirborne;
  if (ab && typeof ab === 'object') {
    check(ab.rawDeclared === 15, 'stats.consAirborne.rawDeclared 应为 15（实际 ' + ab.rawDeclared + '）');
    check(ab.rawChars === 2, 'stats.consAirborne.rawChars 应为 2（实际 ' + ab.rawChars + '）');
    if (consSrc) check(ab.rawDeclared === srcAirItems, 'stats.consAirborne.rawDeclared 与源 airborne 字段条数不一致：' + ab.rawDeclared + ' vs ' + srcAirItems);
    check(ab.rawDeclared === ab.rawItems + ab.unmapped, 'consAirborne 恒等不成立：rawDeclared ≠ rawItems + unmapped');
    check(ab.rawItems === ab.appliedItems + ab.noopItems + ab.artifactItems + ab.mismatchItems,
      'consAirborne 恒等不成立：rawItems ≠ applied + noop + artifact + mismatch');
    check(ab.emitted === consAirEmitCount, 'stats.consAirborne.emitted 与 TL_CONS air 条目不一致：' + ab.emitted + ' vs ' + consAirEmitCount);
    // v3.8 修正（task-17 / extract constellation_mechanics.json）：伊法 C6 的 air 2→0 是探针/合并伪影，不应用 → emitted 0
    check(ab.emitted === 0 && consAirEmitCount === 0,
      'D5 修正：不得写出 air 差分（伊法 C6 已判伪影；闲云镜像自相消）；实际 emitted=' + ab.emitted);
    check(ab.appliedItems === 0 && ab.noopItems === 12 && ab.artifactItems === 3 && ab.mismatchItems === 0,
      'consAirborne 计数应为 applied 0 / noop 12 / artifact 3 / mismatch 0（实际 ' + ab.appliedItems + '/' + ab.noopItems + '/' + ab.artifactItems + '/' + ab.mismatchItems + '）');
    check(ab.appliedChars === 0 && ab.artifactChars === 1 && ab.noopChars === 1,
      'consAirborne 角色计数应为 appliedChars 0 / artifactChars 1 / noopChars 1（实际 ' + ab.appliedChars + '/' + ab.artifactChars + '/' + ab.noopChars + '）');
    let airNoopSum = 0, airArtifactSum = 0;
    for (const arr of Object.values(TL_CONS_BLOCKED || {})) for (const t of (arr || [])) {
      const m = String(t).match(/腾空\/下落窗口（airborne）差分 (\d+) 条自相消/);
      if (m) airNoopSum += Number(m[1]);
      const ma = String(t).match(/腾空\/下落窗口（airborne）差分 (\d+) 条判为探针\/合并伪影/);
      if (ma) airArtifactSum += Number(ma[1]);
    }
    check(airNoopSum === ab.noopItems, 'D5 blocked 文案条数之和（' + airNoopSum + '）≠ stats.consAirborne.noopItems（' + ab.noopItems + '）');
    check(airArtifactSum === ab.artifactItems, 'D5 blocked 伪影文案条数之和（' + airArtifactSum + '）≠ stats.consAirborne.artifactItems（' + ab.artifactItems + '）');
    check(!/"field":"air"/.test(JSON.stringify(TL_CONS || {})), 'D5 修正：TL_CONS 不应含任何 air 条目（伊法 C6=伪影、闲云 C3/C5=镜像 noop）');
    const ifaC6 = (TL_CONS['伊法'] || {})['6'] || [];
    check(ifaC6.length === 1 && ifaC6[0].added === true && ifaC6[0].a === 'charge' && ifaC6[0].al === 65 && !(ifaC6[0].ch || []).length,
      '伊法 C6 只保留 added charge al=65（Tonic Shot C6 真机制），不应用同组伪影 changes（实际 ' + JSON.stringify(ifaC6) + '）');
    const ifaB = (TL_CONS_BLOCKED['伊法'] || []).join(' ');
    check(/C6：腾空\/下落窗口（airborne）差分 3 条判为探针\/合并伪影/.test(ifaB)
      && /c6OnHoldAttackSkill/.test(ifaB) && /ifa_c6_charge_airborne_and_sr_probe_artifact/.test(ifaB)
      && /al=65/.test(ifaB) && /C6：特殊资源（special_resources）差分 1 条按 D4 不应用/.test(ifaB),
      '伊法 C6 blocked 应说明：airborne 3 条伪影 + SR 按 D4 + C6 真机制 Tonic Shot（added al=65 保留）+ extract 证据');
    const xianB = (TL_CONS_BLOCKED['闲云'] || []).join(' ');
    check(/airborne/.test(xianB) && /自相消/.test(xianB) && airNoopSum === 12, '闲云 blocked 应保留 airborne 自相消说明');
    ok.push('airborne 命座差分（P4c/D5 v3.8 修正）：源 ' + ab.rawDeclared + ' 字段变化 / ' + ab.rawChars + ' 角色 = 伪影 artifactItems ' + ab.artifactItems +
      '（伊法 C6，不应用）+ 镜像自相消 noopItems ' + ab.noopItems + '（闲云 C3/C5）+ applied ' + ab.appliedItems + ' / emitted ' + ab.emitted +
      '；伊法 C6 只保留 added al=65');
  }
  const ra = TL_META.stats.consRowArtifacts;
  if (ra && typeof ra === 'object') {
    check(ra.rows === 1 && Array.isArray(ra.chars) && ra.chars.length === 1 && ra.chars[0] === '伊法',
      'consRowArtifacts 应仅 1 行 / 伊法（实际 ' + JSON.stringify(ra.chars) + '）');
    const it = (ra.items || [])[0] || {};
    check(it.char === '伊法' && it.cons === 6 && it.action === 'charge||normal|0'
      && it.airFields === 3 && it.srRows === 1 && it.otherFields === 4 && it.fields === 8,
      'consRowArtifacts 条目应为 伊法 C6 charge||normal|0：air 3 / SR 1 / 其它 4 / 共 8 字段（实际 ' + JSON.stringify(it) + '）');
    check(/constellation_mechanics\.json/.test(String(it.src || '')), 'consRowArtifacts 应带 extract 证据路径');
    ok.push('行级伪影（P4c/task-17）：1 行（伊法 C6 charge||normal|0，8 字段 = air 3 + SR 1 + cooldowns/effects/energy 4）整行不应用；added al=65 保留');
  }
  const cm = TL_META.stats.consMech;
  if (cm && typeof cm === 'object') {
    check(cm.entries === cm.impl + cm.covered + cm.misattributed + cm.dynamic + cm.notes,
      'consMech 恒等不成立：' + cm.entries + ' ≠ ' + cm.impl + '+' + cm.covered + '+' + cm.misattributed + '+' + cm.dynamic + '+' + cm.notes);
    if (consSrc) check(cm.entries === srcMechEntries, 'consMech.entries 与源非 cons_gate 机制数不一致：' + cm.entries + ' vs ' + srcMechEntries);
    // v0.27 / P4c：规则证据补充（constellation_mechanics.json）。
    //   kind → 必须存在的审计条目（character/cons/gate 文件与规则一致）；source_mechanics 无 Reset 证据的规则靠它门控。
    const MECH_EVIDENCE_BY_KIND = {
      ifaC1Energy: { id: 'ifa_c1_tonic_shot_energy_6', gk: 'ifa', lv: 1, gateFile: 'internal/characters/ifa/cons.go' },
      tartagliaC6MeleeBurstResetE: { id: 'tartaglia_c1_reset_is_really_c6_mlburstused', gk: 'tartaglia', lv: 6, gateFile: 'internal/characters/tartaglia/skill.go' },
    };
    const mechChars = Object.keys(TL_CONS_MECH || {});
    let mechEntries = 0;
    for (const [name, list] of Object.entries(TL_CONS_MECH || {})) {
      if (!charSet.has(name)) { fail('TL_CONS_MECH 含未知角色：' + name); continue; }
      const gk = TL_CHARS[name] && TL_CHARS[name].gk;
      if (!Array.isArray(list) || !list.length) { fail('TL_CONS_MECH[' + name + '] 不是非空数组'); continue; }
      for (const e of list) {
        mechEntries++;
        if (!isInt(e.lv) || e.lv < 1 || e.lv > 6) { fail('TL_CONS_MECH[' + name + '] lv 非法：' + e.lv); continue; }
        if (!['resetEOnBurst', 'ningguangScreenReset', 'ifaC1Energy', 'tartagliaC6MeleeBurstResetE'].includes(e.kind)) { fail('TL_CONS_MECH[' + name + '] kind 未知：' + e.kind); continue; }
        if (typeof e.src !== 'string' || !e.src) { fail('TL_CONS_MECH[' + name + '] 缺源码证据 src'); continue; }
        const ev = MECH_EVIDENCE_BY_KIND[e.kind] || null;
        if (ev) {
          const es = (consMechSrc && Array.isArray(consMechSrc.entries)) ? consMechSrc.entries : [];
          const me = es.find((x) => x && x.id === ev.id);
          check(!!me && me.character === ev.gk && Number(me.cons) === ev.lv && e.src.indexOf(ev.gateFile) >= 0,
            'TL_CONS_MECH[' + name + '] C' + e.lv + ' ' + e.kind + ' 缺 constellation_mechanics.json 证据（' + ev.id + ' / ' + ev.gateFile + '）');
          if (ev.gk === 'ifa') {
            check(!(consSrc && consSrc[ev.gk] && consSrc[ev.gk][String(ev.lv)] && (consSrc[ev.gk][String(ev.lv)].source_mechanics || []).some((m) => m && m.api === 'ResetActionCooldown')),
              '伊法 C1 不应有 source_mechanics ResetActionCooldown 证据（应走 constellation_mechanics 门控）');
          }
          if (ev.gk === 'tartaglia') {
            check(!!me && me.api === 'ResetActionCooldown' && me.cons === 6,
              '达达利亚 C6 证据条目应为 cons=6 / api=ResetActionCooldown（extract 误记 C1 → 审计文件已纠正）');
          }
          continue;
        }
        if (consSrc) {
          const sm = (gk && consSrc[gk] && consSrc[gk][String(e.lv)] && consSrc[gk][String(e.lv)].source_mechanics) || [];
          const hit = sm.some((m) => m && m.api === 'ResetActionCooldown' && e.src.indexOf(String(m.file || '')) >= 0);
          check(hit, 'TL_CONS_MECH[' + name + '] C' + e.lv + ' ' + e.kind + ' 在 source_mechanics 无 ResetActionCooldown 证据');
        }
      }
    }
    check(cm.rules === mechEntries, 'stats.consMech.rules 与 TL_CONS_MECH 条目数不一致：' + cm.rules + ' vs ' + mechEntries);
    // v0.27：impl = source_mechanics 条目已实现数（万叶/凝光/达达利亚 C6）；伊法 C1 仅靠 constellation_mechanics 证据 → evidenceOnly。
    const evOnly = Array.isArray(cm.evidenceOnly) ? cm.evidenceOnly : [];
    check(Array.isArray(cm.evidenceRules) && cm.evidenceRules.length === 2,
      'stats.consMech.evidenceRules 应为 2（伊法 C1、达达利亚 C6）：' + JSON.stringify(cm.evidenceRules));
    check(evOnly.length === 1 && evOnly[0].gk === 'ifa' && evOnly[0].kind === 'ifaC1Energy',
      'stats.consMech.evidenceOnly 应仅 1 条（伊法 C1）：' + JSON.stringify(evOnly));
    check(cm.impl === mechEntries - evOnly.length, 'stats.consMech.impl（' + cm.impl + '）+ evidenceOnly（' + evOnly.length + '）应等于 TL_CONS_MECH 条目数（' + mechEntries + '）');
    check(mechEntries === 4 && mechChars.length === 4, 'TL_CONS_MECH 应为 4 角色 / 4 条（万叶 C1、凝光 C2、伊法 C1、达达利亚 C6）');
    const mechKinds = Object.values(TL_CONS_MECH || {}).flat().map((e) => e.kind).sort();
    check(deepEq(mechKinds, ['ifaC1Energy', 'ningguangScreenReset', 'resetEOnBurst', 'tartagliaC6MeleeBurstResetE']),
      'TL_CONS_MECH kinds 应为 4 条机制：' + JSON.stringify(mechKinds));
    const bt = (n) => (TL_CONS_BLOCKED[n] || []).join(' ');
    check(/ResetActionCooldown/.test(bt('法尔伽')) && /ActionSpecialSkill/.test(bt('法尔伽')), '法尔伽 C1 应登记 ActionSpecialSkill 缺动作');
    check(/ResetActionCooldown/.test(bt('魈')) && /≥2/.test(bt('魈')), '魈 C6 应登记多敌人触发不可达');
    // v0.27：达达利亚 C6 已由 TL_CONS_MECH 落地（误归属纠正）→ blocked 不再有 C6 ResetActionCooldown；C1 动态退出 CD 近似仍登记。
    const tartaMech = (TL_CONS_MECH['达达利亚'] || [])[0] || {};
    check(tartaMech.lv === 6 && tartaMech.kind === 'tartagliaC6MeleeBurstResetE'
      && /mlBurstUsed/.test(String(tartaMech.note || '')) && /C6/.test(String(tartaMech.note || '')) && /skill\.go/.test(String(tartaMech.src || '')),
      '达达利亚 C6 应落地 TL_CONS_MECH（mlBurstUsed / skill.go 证据）');
    check(!/ResetActionCooldown/.test(bt('达达利亚')) || /误记/.test(bt('达达利亚')),
      '达达利亚 C1 误归属的 ResetActionCooldown 不应再留在 blocked（应由 C6 规则实现）');
    check(/SetCDWithDelay/.test(bt('达达利亚')) && /动态/.test(bt('达达利亚')), '达达利亚 C1 动态退出 CD 应登记');
    check(!bt('枫原万叶') && !bt('凝光'), '万叶/凝光 机制已实现后不应再有 blocked');
    // v0.27：伊法 C1 已落地（TL_CONS_MECH），blocked 只保留 C6（50% 追加命中 RNG 未建模）；C1 不应有 blocked。
    const ifaMech = (TL_CONS_MECH['伊法'] || [])[0] || {};
    check(ifaMech.lv === 1 && ifaMech.kind === 'ifaC1Energy' && /ifa_c1_tonic_shot_energy_6/.test(String(ifaMech.note || '')),
      '伊法 C1 应落地 TL_CONS_MECH（ifa_c1_tonic_shot_energy_6 证据）');
    check(!/C1：gcsim 机制未实现/.test(bt('伊法')) && /C6：gcsim 机制未实现：Tonic Shot 50%/.test(bt('伊法')),
      '伊法 blocked 不应再有 C1 未实现机制（C1 回能已由规则实现）；C6 50% 追加命中仍登记');
    ok.push('CD 重置/额外次数机制（P4c）：非 cons_gate 机制 ' + cm.entries + ' 条 = 已实现 ' + cm.impl + '（TL_CONS_MECH ' + mechEntries + ' 条 / ' +
      mechChars.length + ' 角色：万叶 C1、凝光 C2、达达利亚 C6 + 伊法 C1（constellation_mechanics 证据））+ 数据已覆盖 ' + cm.covered +
      ' + 误归属未实现 ' + cm.misattributed + '（已纠正并实现 ' + (cm.misattributedImplemented || []).length + '）+ 动态 CD ' + cm.dynamic + ' + 未实现登记 ' + cm.notes);
  }
}

// ---------- 5d. v0.23 / Q92：元素反应数据（TL_ICD / TL_RX_CONST / TL_RX_MECH / TL_ELEM_APP / 逐 hit hxd） ----------
// 数据源：gcsim-extract v3.6（README-reaction.md）。规则本体见 历史设计文档 §5.11；
// 数据 schema/生成口径见 历史数据契约。
// 断言条数写入 TL_META.stats.reactions.check.assertions，本小节实算并与 build 期声明值双向对账。
// 源数据目录找不到时降级为 warn（结构与交叉断言照常做），便于把工作区单独拷走自检。
let rxAssertions = 0;
function rcheck(cond, msg) { rxAssertions++; if (!cond) fail('[reactions] ' + msg); return !!cond; }
{
  const RX_MAIN_KEYS = [
    'overload', 'superconduct', 'freeze', 'shatter', 'electrocharged', 'swirl', 'crystallize', 'burning',
    'bloom', 'burgeon', 'hyperbloom', 'quicken', 'aggravate', 'spread', 'melt', 'vaporize',
  ];
  const RX_KEY_SET = new Set(RX_MAIN_KEYS);
  const RX_AMPLIFY = new Set(['melt', 'vaporize']);
  const RX_CATALYZE = new Set(['aggravate', 'spread', 'quicken']);
  const RX_KIND_SET = new Set(['amplify', 'transform', 'catalyze']);
  const RX_EFFECT_TYPES = new Set(['damage', 'buff_dmg', 'buff_crit', 'buff_em', 'buff_res_shred', 'buff_def', 'heal',
    'shield', 'energy', 'particle', 'status_apply', 'consume_aura', 'cooldown', 'stack', 'summon', 'other']);
  const RX_TRIGGERS = new Set(['on_hit', 'on_reaction', 'on_trigger', 'periodic', 'single']);
  const RX_CONFIDENCE = new Set(['high', 'medium', 'low']);
  const gcsimRoot = String((TL_META.sources && TL_META.sources.gcsim) || '');
  const rxSrcPath = (name) => {
    const cands = gcsimRoot ? [path.join(gcsimRoot, 'data', name), path.join(gcsimRoot, name)] : [];
    return cands.find((p) => fs.existsSync(p)) || '';
  };
  const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } };
  const icdGroupsPath = rxSrcPath('icd_groups.csv');
  const icdTagsPath = rxSrcPath('icd_tags.csv');
  const hitAppPath = rxSrcPath('hit_application.csv');
  const rxConstSrcPath = rxSrcPath('reaction_constants.json');
  const rxMechSrcPath = rxSrcPath('reaction_mechanics.json');
  const elemAppSrcPath = rxSrcPath('effect_elemental_application.json');
  const srcOk = !!(icdGroupsPath && icdTagsPath);
  if (!srcOk) warn('找不到 gcsim 源数据（' + (gcsimRoot || 'TL_META.sources.gcsim 缺失') + '）：元素反应数据只做结构/交叉自检，跳过源对账');
  const icdGroupRows = icdGroupsPath ? parseCsvText(fs.readFileSync(icdGroupsPath, 'utf8')) : [];
  const icdTagRows = icdTagsPath ? parseCsvText(fs.readFileSync(icdTagsPath, 'utf8')) : [];
  const hitAppRows = hitAppPath ? parseCsvText(fs.readFileSync(hitAppPath, 'utf8')) : [];
  const rxConstSrc = rxConstSrcPath ? readJsonSafe(rxConstSrcPath) : null;
  const rxMechSrc = rxMechSrcPath ? readJsonSafe(rxMechSrcPath) : null;
  const elemAppSrc = elemAppSrcPath ? readJsonSafe(elemAppSrcPath) : null;
  const rxStat = (TL_META.stats && TL_META.stats.reactions) || null;
  const groupByName = new Map(icdGroupRows.map((r) => [String(r.name || ''), r]));
  const tagNames = new Set(icdTagRows.map((r) => String(r.name || '')));
  const numOf = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const seqOf = (s) => String(s || '').split(' ').filter((x) => x !== '').map(Number);
  const splitOn = (s) => String(s || '').split('\u0000');
  const rxBaseKey = (s) => {
    const t = String(s || '').trim().split(' ')[0];
    if (!t) return '';
    if (t.startsWith('superconduct')) return 'superconduct';
    if (t.startsWith('swirl')) return 'swirl';
    if (t.startsWith('crystallize')) return 'crystallize';
    return t;
  };
  const rxKeysOfEvent = (ev) => {
    const s = String(ev || '');
    if (!s.startsWith('On')) return [];
    const body = s.slice(2);
    if (/^Swirl(Anemo|Cryo|Pyro|Hydro|Electro|Geo|Dendro)$/.test(body)) return ['swirl'];
    if (/^Crystallize(Anemo|Cryo|Pyro|Hydro|Electro|Geo|Dendro)$/.test(body)) return ['crystallize'];
    const map = {
      Overload: 'overload', Superconduct: 'superconduct', ElectroCharged: 'electrocharged', Frozen: 'freeze',
      Freeze: 'freeze', Shatter: 'shatter', Burning: 'burning', Bloom: 'bloom', Burgeon: 'burgeon',
      Hyperbloom: 'hyperbloom', Quicken: 'quicken', Aggravate: 'aggravate', Spread: 'spread', Melt: 'melt', Vaporize: 'vaporize',
    };
    return map[body] ? [map[body]] : [];
  };

  // ---- 5d.1 TL_ICD ----
  rcheck(rxStat && typeof rxStat === 'object', 'TL_META.stats.reactions 缺失');
  rcheck(Array.isArray(TL_ICD), 'TL_ICD 缺失/不是数组（请重新运行 node tools/gen_timeline_data.mjs）');
  const icdTable = Array.isArray(TL_ICD) ? TL_ICD : [];
  {
    let bad = '';
    for (const e of icdTable) {
      if (!e || typeof e !== 'object') { bad = '条目不是对象：' + JSON.stringify(e); break; }
      if (typeof e.tag !== 'string' || !e.tag) { bad = 'tag 非字符串'; break; }
      if (typeof e.group !== 'string' || !e.group) { bad = 'group 非字符串'; break; }
      if (!isInt(e.reset) || e.reset <= 0) { bad = e.tag + ' reset 非法：' + e.reset; break; }
      if (!Array.isArray(e.ele) || !e.ele.length || !e.ele.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) { bad = e.tag + ' ele 序列非法'; break; }
      if (!Array.isArray(e.dmg) || !e.dmg.length || !e.dmg.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) { bad = e.tag + ' dmg 序列非法'; break; }
    }
    rcheck(!bad, 'TL_ICD 条目结构非法：' + bad);
  }
  const icdPairIdx = new Map();
  {
    let dup = '';
    for (let i = 0; i < icdTable.length; i++) {
      const k = icdTable[i].tag + '\u0000' + icdTable[i].group;
      if (icdPairIdx.has(k)) { dup = icdTable[i].tag + '|' + icdTable[i].group; break; }
      icdPairIdx.set(k, i);
    }
    rcheck(!dup, 'TL_ICD 有重复 (tag,group)：' + dup);
  }
  if (rxStat) {
    const icdStats = rxStat.icd || {};
    rcheck(icdStats.entries === icdTable.length && icdStats.referencedPairs === icdTable.length &&
      Number.isInteger(icdStats.skipped) && icdStats.skipped >= 0,
      'stats.reactions.icd 与 TL_ICD 规模不一致：' + JSON.stringify({ entries: icdStats.entries, pairs: icdStats.referencedPairs, table: icdTable.length }));
  } else rcheck(false, 'stats.reactions.icd 缺失');
  {
    let mismatch = 0;
    let ex = '';
    if (srcOk) for (const e of icdTable) {
      const g = groupByName.get(e.group);
      if (!g) { mismatch++; if (!ex) ex = '未知 group ' + e.group; continue; }
      const reset = numOf(g.reset_frames) | 0;
      const ele = seqOf(g.ele_application_sequence);
      const dmg = seqOf(g.damage_sequence);
      if (reset !== e.reset || !deepEq(ele, e.ele) || !deepEq(dmg, e.dmg)) {
        mismatch++;
        if (!ex) ex = e.tag + '|' + e.group + ' reset/ele/dmg 与 CSV 不一致';
      }
    }
    rcheck(!srcOk || mismatch === 0, 'TL_ICD 与 icd_groups.csv 对账 mismatch=' + mismatch + '（' + ex + '）');
  }
  {
    let bad = '';
    if (srcOk) for (const e of icdTable) if (!tagNames.has(e.tag)) { bad = e.tag; break; }
    rcheck(!srcOk || !bad, 'TL_ICD 含 icd_tags.csv 里不存在的 tag：' + bad);
  }
  {
    let mismatch = 0;
    let ex = '';
    let noIcdRows = 0;
    if (hitAppRows.length) for (const r of hitAppRows) {
      // 空 (tag,group) = gcsim 的“0 dmg/无 ICD”hit（icd_tag/icd_group 为 null），不产生 ICD 计数器，不入 TL_ICD。
      if (!String(r.icd_tag || '') || !String(r.icd_group || '')) { noIcdRows++; continue; }
      const k = String(r.icd_tag || '') + '\u0000' + String(r.icd_group || '');
      if (!icdPairIdx.has(k)) { mismatch++; if (!ex) ex = String(r.icd_tag) + '|' + String(r.icd_group); }
    }
    rcheck(!hitAppRows.length || mismatch === 0, 'hit_application.csv 的 (tag,group) 组合未被 TL_ICD 覆盖：mismatch=' + mismatch + '（' + ex + '）');
    if (!hitAppRows.length) warn('hit_application.csv 不可用，跳过 TL_ICD 的 hit 覆盖对账');
  }
  // ---- 5d.2 TL_RX_CONST ----
  rcheck(TL_RX_CONST && typeof TL_RX_CONST === 'object', 'TL_RX_CONST 缺失');
  const rxConst = TL_RX_CONST || {};
  rcheck(deepEq(rxConst.elementNames, TL_ELEMENTS), 'TL_RX_CONST.elementNames 应与 TL_ELEMENTS 一致');
  rcheck(rxConst.reactions && typeof rxConst.reactions === 'object' &&
    deepEq(Object.keys(rxConst.reactions).sort(), RX_MAIN_KEYS.slice().sort()),
    'TL_RX_CONST.reactions 必须且只能包含 16 种主反应：' + Object.keys(rxConst.reactions || {}).join(','));
  {
    let bad = '';
    for (const k of RX_MAIN_KEYS) {
      const r = (rxConst.reactions || {})[k];
      if (!r || !RX_KIND_SET.has(r.kind)) { bad = k + ' kind=' + (r && r.kind); break; }
    }
    rcheck(!bad, 'TL_RX_CONST 反应 kind 非法：' + bad);
  }
  {
    let bad = '';
    for (const k of RX_MAIN_KEYS) {
      const r = (rxConst.reactions || {})[k] || {};
      if (!Array.isArray(r.consume)) { bad = k + ' consume 不是数组'; break; }
      for (const c of r.consume) {
        if (!Array.isArray(c) || c.length !== 3) { bad = k + ' consume 条目不是 3 元组'; break; }
        const [ae, ue, f] = c;
        if (!isInt(ae) || ae < 0 || ae >= TL_ELEMENTS.length || !isInt(ue) || ue < 0 || ue >= TL_ELEMENTS.length) { bad = k + ' consume 元素下标越界'; break; }
        if (typeof f !== 'number' || !Number.isFinite(f) || f <= 0 || f > 4) { bad = k + ' consume 倍率非法：' + f; break; }
      }
      if (bad) break;
    }
    rcheck(!bad, 'TL_RX_CONST consume 非法：' + bad);
  }
  {
    let bad = '';
    for (const k of RX_MAIN_KEYS) {
      const kind = (rxConst.reactions || {})[k] && rxConst.reactions[k].kind;
      const want = RX_AMPLIFY.has(k) ? 'amplify' : RX_CATALYZE.has(k) ? 'catalyze' : 'transform';
      if (kind !== want) { bad = k + ' 应为 ' + want + '（实际 ' + kind + '）'; break; }
    }
    rcheck(!bad, 'TL_RX_CONST 反应分类非法：' + bad);
  }
  {
    const known = new Set();
    if (rxMechSrc && Array.isArray(rxMechSrc.rows)) {
      for (const r of rxMechSrc.rows) {
        for (const ev of ((Array.isArray(r.trigger_events) && r.trigger_events.length) ? r.trigger_events : [r.trigger_event])) known.add(String(ev));
      }
    }
    let bad = '';
    for (const k of RX_MAIN_KEYS) {
      const evs = ((rxConst.reactions || {})[k] || {}).events;
      if (!Array.isArray(evs) || !evs.length) { bad = k + ' events 为空'; break; }
      for (const ev of evs) {
        if (typeof ev !== 'string' || !/^On[A-Za-z]+$/.test(ev)) { bad = k + ' 事件名非法：' + ev; break; }
        if (known.size && !known.has(ev)) { bad = k + ' 事件名不在 gcsim 事件集合：' + ev; break; }
      }
      if (bad) break;
    }
    rcheck(!bad, 'TL_RX_CONST events 非法：' + bad);
  }
  {
    let bad = '';
    for (const [ei, arr] of Object.entries(rxConst.order || {})) {
      const e = Number(ei);
      if (!isInt(e) || e < 1 || e > 7) { bad = 'order 元素编号非法：' + ei; break; }
      if (!Array.isArray(arr) || !arr.length) { bad = 'order[' + ei + '] 为空'; break; }
      for (const k of arr) if (!RX_KEY_SET.has(k)) { bad = 'order[' + ei + '] 含非 16 主 key：' + k; break; }
      if (bad) break;
    }
    rcheck(!bad, 'TL_RX_CONST.order 非法：' + bad);
  }
  {
    let bad = '';
    for (const k of RX_MAIN_KEYS) {
      const r = (rxConst.reactions || {})[k] || {};
      if (r.gcd !== undefined && (typeof r.gcd !== 'number' || !Number.isFinite(r.gcd) || r.gcd < 0)) { bad = k + ' gcd 非法'; break; }
      if (r.coefficient !== undefined && (typeof r.coefficient !== 'number' || !Number.isFinite(r.coefficient) || r.coefficient <= 0)) { bad = k + ' coefficient 非法'; break; }
    }
    rcheck(!bad, 'TL_RX_CONST gcd/coefficient 非法：' + bad);
  }
  {
    // 源对账：order（折叠别名）/ consume 三元组 / coefficient / gcd / events 全量重算比对
    let mismatch = 0;
    let ex = '';
    if (rxConstSrc) {
      const expectOrder = {};
      for (const [elName, list] of Object.entries(rxConstSrc.reaction_order || {})) {
        const ei = TL_ELEMENTS.indexOf(String(elName).toLowerCase());
        if (ei < 0) continue;
        const arr = [];
        for (const s of (list || [])) {
          const base = rxBaseKey(s);
          if (base && RX_KEY_SET.has(base) && !arr.includes(base)) arr.push(base);
        }
        expectOrder[ei] = arr;
      }
      if (!deepEq(expectOrder, rxConst.order || {})) { mismatch++; ex = 'order'; }
      const evByKey = {};
      for (const k of RX_MAIN_KEYS) evByKey[k] = [];
      for (const r of ((rxMechSrc && rxMechSrc.rows) || [])) {
        for (const ev of ((Array.isArray(r.trigger_events) && r.trigger_events.length) ? r.trigger_events : [r.trigger_event])) {
          for (const key of rxKeysOfEvent(ev)) if (evByKey[key] && !evByKey[key].includes(String(ev))) evByKey[key].push(String(ev));
        }
      }
      for (const k of RX_MAIN_KEYS) evByKey[k].sort();
      for (const k of RX_MAIN_KEYS) {
        const src = (rxConstSrc.reactions && rxConstSrc.reactions[k]) || (rxConstSrc.amplifying && rxConstSrc.amplifying[k]) || (rxConstSrc.catalyze && rxConstSrc.catalyze[k]) || {};
        const out = (rxConst.reactions || {})[k] || {};
        const consume = [];
        for (const c of (Array.isArray(src.consume) ? src.consume : [])) {
          if (!c || typeof c !== 'object') continue;
          const auras = Array.isArray(c.aura_elements) ? c.aura_elements : [c.aura_element];
          for (const a of auras) {
            const ue = TL_ELEMENTS.indexOf(String(a || '').toLowerCase());
            if (!(ue > 0)) continue;
            consume.push([TL_ELEMENTS.indexOf(String(c.attack_element || '').toLowerCase()), ue, numOf(c.factor)]);
          }
        }
        if (!deepEq(consume, out.consume)) { mismatch++; if (!ex) ex = k + '.consume'; }
        const coeff = (src.damage && Number.isFinite(Number(src.damage.coefficient))) ? Number(src.damage.coefficient) : undefined;
        if ((coeff === undefined ? undefined : coeff) !== out.coefficient) { mismatch++; if (!ex) ex = k + '.coefficient'; }
        const gcd = Number.isFinite(Number(src.gcd_frames)) ? numOf(src.gcd_frames) : undefined;
        if (gcd !== out.gcd) { mismatch++; if (!ex) ex = k + '.gcd'; }
        if (!deepEq(evByKey[k], out.events)) { mismatch++; if (!ex) ex = k + '.events'; }
      }
    }
    rcheck(!rxConstSrc || mismatch === 0, 'TL_RX_CONST 与 reaction_constants.json/reaction_mechanics.json 对账 mismatch=' + mismatch + '（' + ex + '）');
    if (!rxConstSrc) warn('reaction_constants.json 不可用，跳过 TL_RX_CONST 源对账');
  }
  if (rxStat) {
    const rs = rxStat.rxConst || {};
    rcheck(rs.reactions === RX_MAIN_KEYS.length && rs.orderElements === Object.keys(rxConst.order || {}).length &&
      rs.reactionsWithEvents === RX_MAIN_KEYS.filter((k) => (((rxConst.reactions || {})[k] || {}).events || []).length).length,
      'stats.reactions.rxConst 与 TL_RX_CONST 不一致：' + JSON.stringify(rs));
  } else rcheck(false, 'stats.reactions.rxConst 缺失');
  // ---- 5d.3 动作变体 hxd（与 hm 等长、icdIdx 合法、与 hit_application.csv 对账） ----
  const hitRowMap = new Map();
  const csvPairSet = new Set();
  if (hitAppRows.length) {
    for (const r of hitAppRows) {
      const pair = String(r.icd_tag || '') + '\u0000' + String(r.icd_group || '');
      csvPairSet.add(pair);
      const icdIdx = icdPairIdx.has(pair) ? icdPairIdx.get(pair) : null;
      const val = numOf(r.durability_applied) + '|' + (icdIdx === null ? 'null' : icdIdx);
      const forms = [String(r.action || '')];
      const m = /^(.*)\[hold=0\]$/.exec(forms[0]);
      if (m) forms.push(m[1]);
      for (const act of forms) {
        const key = [String(r.character || ''), act, String(r.state || ''), String(r.normal_index || '0'),
          String(r.ability || ''), String(r.snapshot_delay || '0'), String(r.damage_delay || '0')].join('\u0000');
        if (!hitRowMap.has(key)) hitRowMap.set(key, new Set());
        hitRowMap.get(key).add(val);
      }
    }
  }
  // 槽位总数 = 所有动作变体的 hm 条目数（与 gen 的 hxdStat.hitmarks 同口径：未写 hxd 的变体也计入分母）
  let hxdSlots = 0;
  for (const a of TL_ACTIONS) hxdSlots += (a.hm || []).length;
  let hxdWithData = 0;
  let hxdVariants = 0;
  const hxdChars = new Set();
  let hxdLenBad = '';
  let hxdEntryBad = '';
  let hxdCsvMiss = 0;
  let hxdCsvMismatch = 0;
  let hxdCsvEx = '';
  // v4.2：显式登记允许的合成 hxd 源（仅沃雅妮莎 BurstState N1 al28 候选；原始日志 sha256 已在 gen 校验）。
  // 这类行仍参与长度/元组/icdIdx/ICD 对存在校验，但不参与旧 raw hit_application.csv 的逐 hit 对账。
  // v0.35 稳定候选：不是“凡是带 v035 就放行”，逐项对账 TL_META.stats.v035Gaps（file/key/sha256/added/patched/removed）。
  const v035Gap = TL_META.stats && TL_META.stats.v035Gaps;
  const v035Files = (v035Gap && v035Gap.files) || {};
  const v035Added = Array.isArray(v035Gap && v035Gap.added) ? v035Gap.added : [];
  const v035Patched = Array.isArray(v035Gap && v035Gap.patched) ? v035Gap.patched : [];
  const v035Rows = TL_ACTIONS.filter((a) => a && a.v035);
  const v035AddedRows = v035Rows.filter((a) => a.v035.file);
  const v035PatchedRows = v035Rows.filter((a) => !a.v035.file);
  const v035Shape = (x) => x && x.c && x.a && Number.isInteger(x.al) && x.key;
  // 这些是 v0.35 数据附加校验；不计入 RX_CHECK_ASSERTIONS（TL 已由 editor-ui 参考表冻结，不重生成）。
  const v035Check = (cond, msg) => { if (!cond) fail(msg); };
  v035Check(v035Gap && /special_mechanics\/v035/.test(String(v035Gap.source || '')) && /^[0-9a-f]{64}$/.test(String(v035Gap.manifestSha256 || '')),
    'stats.v035Gaps 缺失或 manifestSha256 非 sha256');
  v035Check(Object.keys(v035Files).length === 9 && Object.entries(v035Files).every(([n, x]) => /^[0-9a-f]{64}$/.test(String(x && x.sha256 || '')) && Number.isInteger(x.bytes)),
    'stats.v035Gaps.files 应为 9 个稳定文件且带 sha256/bytes');
  v035Check(v035Added.length === 11 && v035Added.every(v035Shape) && v035Patched.length === 3 && v035Patched.every(v035Shape)
    && Array.isArray(v035Gap.removed) && v035Gap.removed.length === 1,
    'stats.v035Gaps：added 应为11条 / patched 3条 / removed 1条');
  v035Check(v035AddedRows.length === 11, 'TL_ACTIONS 中 v035 新候选行应为11条（实际 ' + v035AddedRows.length + '）');
  for (const a of v035AddedRows) {
    const tag = 'TL_ACTIONS v035(' + a.c + '/' + a.a + '/al' + a.al + ')';
    v035Check(a.v035.source === 'data/special_mechanics/v035' && a.v035.file && v035Files[a.v035.file]
      && v035Files[a.v035.file].sha256 === a.v035.sha256 && v035Added.some((x) => x.c === a.c && x.a === a.a && x.al === a.al && x.file === a.v035.file && x.key === a.v035.key),
      tag + ' 未与 stats.v035Gaps.added/files.sha256 对账');
  }
  for (const a of v035PatchedRows) {
    v035Check(v035Patched.some((x) => x.c === a.c && x.a === a.a && x.al === a.al
      && (!a.v035.key || x.key === a.v035.key)),
      'TL_ACTIONS v035 patched(' + a.c + '/' + a.a + '/al' + a.al + ') 未列入 stats.v035Gaps.patched');
  }
  v035Check(!TL_ACTIONS.some((a) => a.c === '菲米尼' && a.a === 'attack' && a.al === 59)
    && v035Gap.removed[0].c === '菲米尼' && v035Gap.removed[0].a === 'attack' && v035Gap.removed[0].al === 59,
    'stats.v035Gaps.removed 与旧 Freminet attack al59 移除不一致');
  const HXD_SYNTHETIC_SOURCES = new Set(['v42-vodyanitsa-burststate-n1-candidate']);
  const isHxdSyntheticAllowed = (s) => {
    if (HXD_SYNTHETIC_SOURCES.has(s)) return true;
    const m = /^v035-gaps:([a-z0-9_]+\.json):(.+)$/.exec(String(s));
    return !!m && v035Added.some((x) => x.file === m[1] && x.key === m[2]);
  };
  let hxdSynBad = '';
  let hxdSynVariants = 0;
  let hxdSynHits = 0;
  const hxdSynSources = [];
  for (const a of TL_ACTIONS) {
    if (a.hxd === undefined) continue;
    const tag = 'TL_ACTIONS(' + a.c + '/' + a.a + '/ni' + a.ni + ').hxd';
    if (!Array.isArray(a.hxd)) { hxdLenBad = tag + ' 不是数组'; continue; }
    hxdVariants++;
    if (a.hxd.length !== (a.hm || []).length) { hxdLenBad = tag + ' 长度 ' + a.hxd.length + ' ≠ hm 长度 ' + (a.hm || []).length; continue; }
    if (a.hxdSyn !== undefined) {
      const syn = String(a.hxdSyn);
      if (!isHxdSyntheticAllowed(syn)) {
        if (!hxdSynBad) hxdSynBad = tag + ' 的 hxdSyn 不在合成源白名单：' + JSON.stringify(a.hxdSyn);
      } else {
        hxdSynVariants++;
        if (!hxdSynSources.includes(syn)) hxdSynSources.push(syn);
      }
    }
    const gk = TL_CHARS[a.c] && TL_CHARS[a.c].gk;
    for (let i = 0; i < a.hxd.length; i++) {
      const x = a.hxd[i];
      const err = hxdEntryError(x, icdTable.length, a.hm[i]);
      if (err && !hxdEntryBad) hxdEntryBad = tag + '[' + i + '] ' + err;
      if (x === null) continue;
      hxdWithData++;
      hxdChars.add(a.c);
      if (a.hxdSyn !== undefined) hxdSynHits++;
      if (hitRowMap.size && gk) {
        const hm = a.hm[i];
        const action = a.a + (a.p ? '[' + a.p + ']' : '');
        const key = [gk, action, a.st || '', a.ni | 0, TL_ABILITIES[hm[2]] || '', hm[0], hm[1]].join('\u0000');
        const set = hitRowMap.get(key);
        const val = x[1] + '|' + x[0];
        const pair = icdTable[x[0]] ? icdTable[x[0]].tag + '\u0000' + icdTable[x[0]].group : '';
        if (a.hxdSyn !== undefined) {
          // 合成候选：只核对它引用的 ICD 对存在于源表；不做旧 raw 行 key/value 对账。
          if (!csvPairSet.has(pair)) { hxdCsvMismatch++; if (!hxdCsvEx) hxdCsvEx = '合成 hxd 指向的 (tag,group) 不在 hit_application.csv：' + key.replace(/\u0000/g, '|'); }
        } else if (!set) {
          hxdCsvMiss++; if (!hxdCsvEx) hxdCsvEx = '未匹配 hit_application 行：' + key.replace(/\u0000/g, '|');
        } else if (!set.has(val)) {
          hxdCsvMismatch++; if (!hxdCsvEx) hxdCsvEx = 'durab/icd 不一致：' + key.replace(/\u0000/g, '|') + ' ' + val + ' vs ' + [...set].join('/');
        } else if (!csvPairSet.has(pair)) {
          hxdCsvMismatch++; if (!hxdCsvEx) hxdCsvEx = 'hxd 指向的 (tag,group) 不在 hit_application.csv';
        }
      }
    }
  }
  rcheck(!hxdLenBad, 'hxd 与 hm 等长校验失败：' + hxdLenBad);
  rcheck(!hxdEntryBad, 'hxd 条目/icdIdx 越界校验失败：' + hxdEntryBad);
  rcheck(!hxdSynBad, 'hxdSyn 合成标记非法：' + hxdSynBad);
  rcheck(!hitAppRows.length || (hxdCsvMiss === 0 && hxdCsvMismatch === 0),
    'hxd 与 hit_application.csv 对账失败：未匹配 ' + hxdCsvMiss + ' / 不一致 ' + hxdCsvMismatch + '（' + hxdCsvEx + '）');
  if (!hitAppRows.length) warn('hit_application.csv 不可用，跳过 hxd 逐 hit 源对账');
  if (rxStat) {
    const h = rxStat.hxd || {};
    rcheck(h.hitmarks === hxdSlots && h.withData === hxdWithData && h.variants === hxdVariants && h.chars === hxdChars.size,
      'stats.reactions.hxd 与 TL_ACTIONS.hxd 不一致：' + JSON.stringify({ hitmarks: h.hitmarks, withData: h.withData, variants: h.variants, chars: h.chars }) +
      ' vs ' + JSON.stringify({ hitmarks: hxdSlots, withData: hxdWithData, variants: hxdVariants, chars: hxdChars.size }));
    rcheck(h.syntheticVariants === hxdSynVariants && h.syntheticHitmarks === hxdSynHits
      && JSON.stringify(h.syntheticSources || []) === JSON.stringify(hxdSynSources),
      'stats.reactions.hxd 合成候选计数不一致：' + JSON.stringify({ declared: { v: h.syntheticVariants, hits: h.syntheticHitmarks, sources: h.syntheticSources }, actual: { v: hxdSynVariants, hits: hxdSynHits, sources: hxdSynSources } }));
  } else rcheck(false, 'stats.reactions.hxd 缺失');
  {
    const h = (rxStat && rxStat.hxd) || {};
    const cov = hxdSlots ? Math.round((hxdWithData / hxdSlots) * 1e4) / 1e4 : 0;
    rcheck(typeof h.coverage === 'number' && Math.abs(h.coverage - cov) < 1e-9,
      'stats.reactions.hxd.coverage 与实算不一致：' + h.coverage + ' vs ' + cov);
  }
  // 命座差分：hxd 整表替换（null）与 hitmarks 成对出现，条数与 stats 对账
  {
    let paired = 0;
    let bad = '';
    let cleared = 0;
    for (const [name, levels] of Object.entries(TL_CONS)) {
      for (const [lv, arr] of Object.entries(levels || {})) {
        for (const en of (Array.isArray(arr) ? arr : [])) {
          const fields = (en.ch || []).map((c) => c.field);
          for (let i = 0; i < fields.length; i++) {
            if (fields[i] !== 'hitmarks') continue;
            const next = fields[i + 1];
            if (next !== 'hxd') { bad = name + ' C' + lv + ' ' + en.a + '/v' + en.v + ' hitmarks 替换后缺 hxd:null'; break; }
            paired++;
          }
          for (const c of (en.ch || [])) {
            if (c.field !== 'hxd') continue;
            if (c.to !== null) { bad = name + ' C' + lv + ' ' + en.a + ' hxd.to 应为 null'; break; }
            cleared++;
          }
          if (bad) break;
        }
        if (bad) break;
      }
      if (bad) break;
    }
    rcheck(!bad, 'TL_CONS 的 hxd 整表替换不合法：' + bad);
    const declared = (rxStat && rxStat.hxd && rxStat.hxd.consCleared);
    rcheck(declared === cleared && cleared === consHxdCount,
      'stats.reactions.hxd.consCleared（' + declared + '）≠ TL_CONS 实算（' + cleared + ' / 重放 ' + consHxdCount + '）');
    void paired;
  }
  // ---- 5d.4 TL_RX_MECH ----
  rcheck(Array.isArray(TL_RX_MECH), 'TL_RX_MECH 缺失/不是数组');
  const mechTable = Array.isArray(TL_RX_MECH) ? TL_RX_MECH : [];
  {
    let bad = '';
    for (const m of mechTable) {
      if (!m || typeof m !== 'object') { bad = '条目不是对象'; break; }
      if (typeof m.char !== 'string' || !TL_CHARS[m.char]) { bad = 'char 不在 TL_CHARS：' + JSON.stringify(m.char); break; }
      if (typeof m.talent !== 'string') { bad = m.char + ' talent 非字符串'; break; }
      if (!Array.isArray(m.events) || !m.events.length || !m.events.every((e) => typeof e === 'string' && /^On[A-Za-z]+$/.test(e))) { bad = m.char + ' events 非法'; break; }
      if (!isInt(m.consMin) || m.consMin < 0 || m.consMin > 6) { bad = m.char + ' consMin 非法：' + m.consMin; break; }
      if (!RX_EFFECT_TYPES.has(m.kind)) { bad = m.char + ' kind 非法：' + m.kind; break; }
      if (!m.params || typeof m.params !== 'object' || Array.isArray(m.params)) { bad = m.char + ' params 非对象'; break; }
      if (m.icdFrames !== null && (!isInt(m.icdFrames) || m.icdFrames < 0)) { bad = m.char + ' icdFrames 非法：' + m.icdFrames; break; }
      if (typeof m.onField !== 'boolean' || typeof m.hitEnemy !== 'boolean') { bad = m.char + ' onField/hitEnemy 非布尔'; break; }
      if (!RX_CONFIDENCE.has(m.confidence)) { bad = m.char + ' confidence 非法：' + m.confidence; break; }
    }
    rcheck(!bad, 'TL_RX_MECH 条目非法：' + bad);
  }
  if (rxStat) {
    const ms = rxStat.rxMech || {};
    const chars = new Set(mechTable.map((m) => m.char));
    rcheck(ms.mapped === mechTable.length && ms.chars === chars.size && Number.isInteger(ms.total) && Number.isInteger(ms.unmapped),
      'stats.reactions.rxMech 与 TL_RX_MECH 不一致：' + JSON.stringify({ mapped: ms.mapped, chars: ms.chars, total: ms.total, unmapped: ms.unmapped, table: mechTable.length }));
  } else rcheck(false, 'stats.reactions.rxMech 缺失');
  {
    const known = new Set();
    if (rxMechSrc && Array.isArray(rxMechSrc.rows)) {
      for (const r of rxMechSrc.rows) {
        for (const ev of ((Array.isArray(r.trigger_events) && r.trigger_events.length) ? r.trigger_events : [r.trigger_event])) known.add(String(ev));
      }
    }
    let bad = '';
    for (const m of mechTable) for (const ev of m.events) {
      if (known.size && !known.has(ev)) { bad = m.char + ' 事件不在 gcsim 事件集合：' + ev; break; }
    }
    rcheck(!bad || !known.size, 'TL_RX_MECH 每个 trigger_event 必须合法：' + bad);
  }
  {
    // 每种主反应至少 1 条规则（或登记在 stats.unresolvedReactions 的显式 unresolved 清单里）
    const covered = new Set();
    for (const m of mechTable) for (const ev of m.events) for (const k of rxKeysOfEvent(ev)) covered.add(k);
    const explicit = new Set((rxStat && Array.isArray(rxStat.unresolvedReactions)) ? rxStat.unresolvedReactions : []);
    const missing = RX_MAIN_KEYS.filter((k) => !covered.has(k) && !explicit.has(k));
    rcheck(missing.length === 0, '以下反应既无 TL_RX_MECH 规则也无显式 unresolved：' + missing.join(','));
  }
  {
    // 源对账：行数 / 映射后各字段（talent/kind/confidence/consMin/events）多重集一致
    let mismatch = 0;
    let ex = '';
    if (rxMechSrc && Array.isArray(rxMechSrc.rows)) {
      const gkToEditor = new Map();
      for (const [nm, ch] of Object.entries(TL_CHARS)) if (ch && ch.gk && !gkToEditor.has(ch.gk)) gkToEditor.set(ch.gk, nm);
      const elZh = { anemo: '风', cryo: '冰', dendro: '草', electro: '雷', geo: '岩', hydro: '水', pyro: '火' };
      const editorOf = (ck) => {
        const s = String(ck || '');
        const m = /^traveler-(anemo|cryo|dendro|electro|geo|hydro|pyro)$/.exec(s);
        if (m) return '旅行者（' + elZh[m[1]] + '）';
        return gkToEditor.get(s) || '';
      };
      const srcSig = new Map();
      for (const r of rxMechSrc.rows) {
        if (!editorOf(r.character)) continue;
        const evs = (Array.isArray(r.trigger_events) && r.trigger_events.length) ? r.trigger_events.map(String) : [String(r.trigger_event)];
        const sig = [String(r.talent || ''), String(r.effect_type || ''), String(r.confidence || ''), numOf(r.precondition_cons) | 0, evs.join('|')].join('\u0000');
        srcSig.set(sig, (srcSig.get(sig) || 0) + 1);
      }
      const outSig = new Map();
      for (const m of mechTable) {
        const sig = [m.talent, m.kind, m.confidence, m.consMin | 0, m.events.join('|')].join('\u0000');
        outSig.set(sig, (outSig.get(sig) || 0) + 1);
      }
      if (srcSig.size !== outSig.size) { mismatch++; ex = '签名种类 ' + srcSig.size + ' vs ' + outSig.size; }
      for (const [sig, n] of srcSig) if (outSig.get(sig) !== n) { mismatch++; if (!ex) ex = '签名不一致：' + sig.replace(/\u0000/g, '|'); }
    }
    rcheck(!rxMechSrc || mismatch === 0, 'TL_RX_MECH 与 reaction_mechanics.json 对账 mismatch=' + mismatch + '（' + ex + '）');
    if (!rxMechSrc) warn('reaction_mechanics.json 不可用，跳过 TL_RX_MECH 源对账');
  }
  // ---- 5d.5 TL_ELEM_APP ----
  rcheck(Array.isArray(TL_ELEM_APP), 'TL_ELEM_APP 缺失/不是数组');
  const appTable = Array.isArray(TL_ELEM_APP) ? TL_ELEM_APP : [];
  {
    let bad = '';
    for (const e of appTable) {
      if (!e || typeof e !== 'object') { bad = '条目不是对象'; break; }
      if (e.ownerStatus !== null && (!isInt(e.ownerStatus) || e.ownerStatus < 0 || e.ownerStatus >= TL_STATUS_KEYS.length)) { bad = 'ownerStatus 越界/非法：' + e.ownerStatus; break; }
      if (!isInt(e.element) || e.element < 1 || e.element > 7) { bad = 'element 非法：' + e.element; break; }
      if (typeof e.durability !== 'number' || !Number.isFinite(e.durability) || e.durability <= 0) { bad = 'durability 非法：' + e.durability; break; }
      if (e.icdIdx !== null && (!isInt(e.icdIdx) || e.icdIdx < 0 || e.icdIdx >= icdTable.length)) { bad = 'icdIdx 越界/非法：' + e.icdIdx; break; }
      if (!RX_TRIGGERS.has(e.trigger)) { bad = 'trigger 非法：' + e.trigger; break; }
      for (const f of ['periodFrames', 'firstOffsetFrames']) {
        if (e[f] !== null && (!isInt(e[f]) || e[f] < 0)) { bad = f + ' 非法：' + e[f]; break; }
      }
      if (bad) break;
      if (!isInt(e.hitsPerTrigger) || e.hitsPerTrigger < 1) { bad = 'hitsPerTrigger 非法：' + e.hitsPerTrigger; break; }
    }
    rcheck(!bad, 'TL_ELEM_APP 条目非法：' + bad);
  }
  if (rxStat) {
    const es = rxStat.elemApp || {};
    const mapped = appTable.filter((e) => e.ownerStatus !== null).length;
    // v0.29：ownerless action_start（无 owner 状态）——表内计数与 stats 加性字段对账（旧源口径 noStatusKey/unresolvedStatus 语义不变）。
    const ownRows = appTable.filter((e) => e && String(e.ownerlessAction || '') === 'action_start');
    // v0.30：applyVia 三态 effect（排期）/ hit（hit-hxd 覆盖）/ mirror（跨性别镜像登记，不排）；三者之和 = ownerless 行数。
    const ownSchedN = ownRows.filter((e) => String(e.ownerlessApply || '') === 'effect').length;
    const ownHitN = ownRows.filter((e) => String(e.ownerlessApply || '') === 'hit').length;
    const ownMirrorN = ownRows.filter((e) => String(e.ownerlessApply || '') === 'mirror').length;
    rcheck(es.total === appTable.length && es.mappedStatus === mapped &&
      (es.noStatusKey || 0) + (es.unresolvedStatus || 0) === appTable.length - mapped &&
      (es.ownerlessActionStart || 0) === ownRows.length && (es.ownerlessScheduled || 0) === ownSchedN && (es.ownerlessHitCovered || 0) === ownHitN &&
      (es.ownerlessGenderMirrors || 0) === ownMirrorN && (ownSchedN + ownHitN + ownMirrorN) === ownRows.length &&
      (es.ownerlessActionStartFromNoStatus || 0) + (es.ownerlessActionStartFromUnresolved || 0) === ownRows.length &&
      (es.noStatusKeyPending || 0) === (es.noStatusKey || 0) - (es.ownerlessActionStartFromNoStatus || 0) &&
      (es.unresolvedStatusPending || 0) === (es.unresolvedStatus || 0) - (es.ownerlessActionStartFromUnresolved || 0) &&
      (es.ownerlessActionStartFromNoStatus || 0) <= (es.noStatusKey || 0) && (es.ownerlessActionStartFromUnresolved || 0) <= (es.unresolvedStatus || 0) &&
      Number.isInteger(es.sourceUnresolved) && es.sourceUnresolved >= 0 &&
      Number.isInteger(es.unresolvedStatus) && Number.isInteger(es.unresolvedIcd),
      'stats.reactions.elemApp 与 TL_ELEM_APP 不一致：' + JSON.stringify({ total: es.total, mappedStatus: es.mappedStatus, noStatusKey: es.noStatusKey, unresolvedStatus: es.unresolvedStatus, ownerless: [es.ownerlessActionStart, es.ownerlessActionStartFromNoStatus, es.ownerlessActionStartFromUnresolved, es.ownerlessScheduled, es.ownerlessHitCovered, es.ownerlessGenderMirrors, es.noStatusKeyPending, es.unresolvedStatusPending], table: appTable.length, mapped, ownRows: ownRows.length, ownSchedN, ownHitN, ownMirrorN }));
  } else rcheck(false, 'stats.reactions.elemApp 缺失');
  {
    // 源对账：条数/unresolved 计数/元素/durability/trigger/period/offset/hits/icd 逐条一致。
    // v0.25 / D20 审计：aether* / lumine* 合并为同一编辑器旅行者后，源里男女两份完全相同条目会被生成器去重
    // （否则同一状态同元素同时点重复施加）；对账前按同一口径去重（同 gk + ability + owner_status_key + 全部数值字段），
    // 并核对 stats.sourceEntries / duplicateAlias。
    let mismatch = 0;
    let ex = '';
    let srcExpected = [];
    let srcDup = 0;
    if (elemAppSrc && Array.isArray(elemAppSrc.entries)) {
      const seenAlias = new Set();
      for (const s of elemAppSrc.entries) {
        if (!s || typeof s !== 'object') continue;
        const rawChar = String(s.character || '');
        const mm = rawChar.match(/^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/);
        const gk = mm ? ('lumine' + mm[2]) : rawChar;
        const period0 = (s.period_frames === null || s.period_frames === undefined) ? null : (numOf(s.period_frames) | 0);
        const first0 = (s.first_offset_frames === null || s.first_offset_frames === undefined) ? null : (numOf(s.first_offset_frames) | 0);
        const hits0 = (s.hits_per_trigger === null || s.hits_per_trigger === undefined) ? 1 : (numOf(s.hits_per_trigger) | 0);
        const k = [gk, String(s.ability || ''), String(s.owner_status_key || ''), String(s.element || ''), numOf(s.durability),
          String(s.icd_tag || ''), String(s.icd_group || ''), String(s.trigger || ''),
          period0 === null ? '' : period0, first0 === null ? '' : first0, hits0].join('|');
        if (seenAlias.has(k)) { srcDup++; continue; }
        seenAlias.add(k);
        srcExpected.push(s);
      }
      if (srcExpected.length !== appTable.length) { mismatch++; ex = '条数 源去重后 ' + srcExpected.length + ' vs 表 ' + appTable.length; }
      const n = Math.min(srcExpected.length, appTable.length);
      for (let i = 0; i < n; i++) {
        const s = srcExpected[i];
        const o = appTable[i];
        const srcElem = TL_ELEMENTS.indexOf(String(s.element || '').toLowerCase());
        const period = (s.period_frames === null || s.period_frames === undefined) ? null : (numOf(s.period_frames) | 0);
        const first = (s.first_offset_frames === null || s.first_offset_frames === undefined) ? null : (numOf(s.first_offset_frames) | 0);
        const hits = (s.hits_per_trigger === null || s.hits_per_trigger === undefined) ? 1 : (numOf(s.hits_per_trigger) | 0);
        const pair = String(s.icd_tag || '') + '\u0000' + String(s.icd_group || '');
        const icdExpect = icdPairIdx.has(pair) ? icdPairIdx.get(pair) : null;
        if (o.element !== srcElem || o.durability !== numOf(s.durability) || o.trigger !== String(s.trigger || '') ||
          o.periodFrames !== period || o.firstOffsetFrames !== first || o.hitsPerTrigger !== hits || o.icdIdx !== icdExpect) {
          mismatch++;
          if (!ex) ex = '第 ' + i + ' 条 ' + String(s.character || '') + '/' + String(s.ability || '');
        }
      }
    }
    rcheck(!elemAppSrc || mismatch === 0, 'TL_ELEM_APP 与 effect_elemental_application.json 对账 mismatch=' + mismatch + '（' + ex + '）');
    const esAlias = (rxStat && rxStat.elemApp) || {};
    rcheck(!elemAppSrc || (esAlias.sourceEntries === elemAppSrc.entries.length && esAlias.duplicateAlias === srcDup && esAlias.total === appTable.length
      && esAlias.sourceEntries - esAlias.duplicateAlias === appTable.length),
      'TL_ELEM_APP 旅行者别名去重统计不一致：' + JSON.stringify({ srcEntries: elemAppSrc.entries.length, srcDup, table: appTable.length, statSrc: esAlias.sourceEntries, statDup: esAlias.duplicateAlias, statTotal: esAlias.total }));
    // v0.28：主状态别名表（tools/timeline_elem_app_alias.json）与 TL_ELEM_APP / stats 对账。
    //   - 每条别名：kind=host|gate；目标状态键必须在 TL_STATUS_KEYS；源行 tickAction 的该角色动作变体 ef 必须含目标状态键
    //     （宿主/门控可验证）；对应表行 ownerStatus 必须等于目标下标。
    //   - 仍为 null 的每一行（noStatusKey / unresolvedStatus）必须在 unmapped 登记，且 unmapped 不得有失效条目。
    {
      const aliasPath = path.join(ROOT, 'tools', 'timeline_elem_app_alias.json');
      let aliasCfg = null;
      try { aliasCfg = JSON.parse(fs.readFileSync(aliasPath, 'utf8')); }
      catch (e) { fail('TL_ELEM_APP 别名表读取失败（' + aliasPath + '）：' + e.message); }
      const aliases = (aliasCfg && aliasCfg.aliases && typeof aliasCfg.aliases === 'object') ? aliasCfg.aliases : {};
      const unmappedAudit = (aliasCfg && aliasCfg.unmapped && typeof aliasCfg.unmapped === 'object') ? aliasCfg.unmapped : {};
      const esA = (rxStat && rxStat.elemApp) || {};
      const aliasKeys = Object.keys(aliases);
      const hostN = aliasKeys.filter((k) => aliases[k] && aliases[k].kind === 'host').length;
      const gateN = aliasKeys.filter((k) => aliases[k] && aliases[k].kind === 'gate').length;
      rcheck(esA.ownerAlias === aliasKeys.length && esA.ownerAliasHost === hostN && esA.ownerAliasGate === gateN,
        'stats.reactions.elemApp.ownerAlias 与别名表不一致：' + JSON.stringify({ stat: [esA.ownerAlias, esA.ownerAliasHost, esA.ownerAliasGate], expect: [aliasKeys.length, hostN, gateN] }));
      rcheck(Array.isArray(esA.ownerAliasItems) && esA.ownerAliasItems.length === aliasKeys.length,
        'stats.reactions.elemApp.ownerAliasItems 条数 ≠ 别名表（' + (Array.isArray(esA.ownerAliasItems) ? esA.ownerAliasItems.length : 'n/a') + '）');
      const gkByEditor = {};
      for (const [nm0, ch0] of Object.entries(TL_CHARS)) if (ch0 && ch0.gk) gkByEditor[ch0.gk] = nm0;
      const gkOfSrc = (ch) => { const rawChar = String(ch || ''); const mm = rawChar.match(/^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/); return mm ? ('lumine' + mm[2]) : rawChar; };
      const aliasKeysHit = new Set();
      for (const ak of aliasKeys) {
        const bar = ak.indexOf('|');
        const gk = bar > 0 ? ak.slice(0, bar) : '';
        const ability = bar > 0 ? ak.slice(bar + 1) : '';
        const al = aliases[ak] || {};
        const tip = 'TL_ELEM_APP 别名 ' + ak;
        if (!gk || !ability) { fail(tip + '：key 应为 <gk>|<ability>'); continue; }
        if (al.kind !== 'host' && al.kind !== 'gate') { fail(tip + '：kind 应为 host/gate'); continue; }
        if (typeof al.rawKey !== 'string' || !al.rawKey) { fail(tip + '：rawKey 缺失'); continue; }
        if (typeof al.why !== 'string' || !cjk(al.why)) { fail(tip + '：why（中文证据）缺失'); continue; }
        if (typeof al.src !== 'string' || !/\S/.test(al.src)) { fail(tip + '：src 源码证据缺失'); continue; }
        const tIdx = TL_STATUS_KEYS.indexOf(al.rawKey);
        if (tIdx < 0) { fail(tip + '：目标状态键不在 TL_STATUS_KEYS：' + al.rawKey); continue; }
        for (let i = 0; i < srcExpected.length; i++) {
          const s = srcExpected[i];
          if (!s || gkOfSrc(s.character) !== gk || String(s.ability || '') !== ability) continue;
          aliasKeysHit.add(ak);
          const o = appTable[i];
          if (!o || o.ownerStatus !== tIdx) { fail(tip + '：表行 ownerStatus（' + (o && o.ownerStatus) + '）≠ 目标状态下标 ' + tIdx + '（' + al.rawKey + '）'); continue; }
          const ref = String(s.tick_reference || '');
          const tickAction = String(s.tick_action || '');
          if (ref === 'action_start') {
            const edName = gkByEditor[gk];
            const ch1 = edName ? TL_CHARS[edName] : null;
            const vars = ch1 ? (ch1.actions || []).map((ix) => TL_ACTIONS[ix]) : [];
            const gateOk = vars.some((v) => v && v.a === tickAction && Array.isArray(v.ef) && v.ef.some((x) => x && x[0] === tIdx));
            rcheck(gateOk, tip + '：tickAction=' + tickAction + ' 的 ' + gk + ' 动作变体 ef 不含目标状态 ' + al.rawKey + '（' + (al.kind === 'gate' ? '门控' : '宿主') + '不可验证）');
          } else if (al.kind === 'gate') {
            fail(tip + '：gate 别名只应配合 action_start tick 列表（源 tick_reference=' + (ref || '空') + '）');
          }
          const stItem = (esA.ownerAliasItems || []).find((x) => x && x.gk === gk && x.ability === ability);
          rcheck(!!stItem && stItem.key === al.rawKey && stItem.kind === al.kind
            && (stItem.tickReference || null) === (ref || null) && (stItem.tickAction || null) === (tickAction || null),
            tip + '：stats.ownerAliasItems 与源/别名表不一致：' + JSON.stringify(stItem));
        }
      }
      for (const ak of aliasKeys) rcheck(aliasKeysHit.has(ak), 'TL_ELEM_APP 别名未命中源数据（条目不存在的别名）：' + ak);
      // v0.29：ownerless action_start 登记（无 owner 状态、按动作起手/动作 hit 覆盖；key 同 unmapped：<gk>|<ability>|<owner_status_key>）。
      // v0.30：anchorAction 扩到 attack（带 normalIndex=N；仅 rec.ni===N 的普攻段起手排期，如旅行者 A1/A4 只在 N5）；
      //   applyVia 三态：effect（引擎按动作起手排 ELEM_APP tick）/ hit（动作 hit 的 hxd 已结算同一附着，不排 tick）/
      //   mirror（mirrorRawChars 内的源行 = 同一机制另一性别的帧偏移，只登记不排，避免同一段普攻双计；仅 attack+effect）；
      //   - 源行与表行逐条对账：ownerStatus=null、ownerlessAction='action_start'、char=编辑器角色名、anchorAction/applyVia/
      //     anchorNormalIndex/anchorTickOffsets(/ByHold)/why/src 与登记一致；applyVia=hit 的每个偏移必须落在该动作族 TL_ACTIONS hm 帧内；
      //     未显式 offsets/offsetsByHold 时按「源行」派生（aether/lumine 两行 first 可不同：19/21、18/20）；
      //   - 统计（源口径 + 待办口径）：ownerlessActionStart=FromNoStatus+FromUnresolved=Scheduled+HitCovered+GenderMirrors；
      //     noStatusKeyPending=noStatusKey−FromNoStatus、unresolvedStatusPending=unresolvedStatus−FromUnresolved；
      //     旧 noStatusKey/unresolvedStatus 继续等于所有 ownerStatus=null 行（含 ownerless 已落地行）的源口径计数。
      const ownerlessAudit = (aliasCfg && aliasCfg.ownerless && typeof aliasCfg.ownerless === 'object') ? aliasCfg.ownerless : {};
      const ownerlessKeysHit = new Set();
      let ownNoStatus = 0;
      let ownUnresolved = 0;
      let ownSched = 0;
      let ownHit = 0;
      let ownMirror = 0;
      for (const ok0 of Object.keys(ownerlessAudit)) {
        const p1 = ok0.indexOf('|');
        const p2 = p1 >= 0 ? ok0.indexOf('|', p1 + 1) : -1;
        const gk = p1 > 0 ? ok0.slice(0, p1) : '';
        const ability = p1 > 0 && p2 > p1 ? ok0.slice(p1 + 1, p2) : '';
        const ownerKey = p2 > p1 ? ok0.slice(p2 + 1) : '';
        const ol = ownerlessAudit[ok0] || {};
        const tip = 'TL_ELEM_APP ownerless ' + ok0;
        if (!gk || !ability) { fail(tip + '：key 应为 <gk>|<ability>|<owner_status_key>'); continue; }
        if (ol.anchorAction !== 'burst' && ol.anchorAction !== 'skill' && ol.anchorAction !== 'attack') { fail(tip + '：anchorAction 应为 burst/skill/attack'); continue; }
        if (ol.applyVia !== 'hit' && ol.applyVia !== 'effect' && ol.applyVia !== 'mirror') { fail(tip + '：applyVia 应为 hit/effect/mirror'); continue; }
        if (ol.mirrorRawChars !== undefined && (!Array.isArray(ol.mirrorRawChars) || !ol.mirrorRawChars.every((x) => typeof x === 'string' && x))) { fail(tip + '：mirrorRawChars 应为非空字符串数组'); continue; }
        if (Array.isArray(ol.mirrorRawChars) && ol.mirrorRawChars.length && (ol.anchorAction !== 'attack' || ol.applyVia !== 'effect')) { fail(tip + '：mirrorRawChars 仅支持 anchorAction=attack + applyVia=effect'); continue; }
        let normalIndex = 0;
        if (ol.anchorAction === 'attack') {
          normalIndex = Number(ol.normalIndex) | 0;
          if (!(normalIndex >= 1)) { fail(tip + '：anchorAction=attack 需 normalIndex≥1'); continue; }
        } else if (ol.normalIndex !== undefined) { fail(tip + '：非 attack 条目不应带 normalIndex'); continue; }
        if (typeof ol.why !== 'string' || !cjk(ol.why) || typeof ol.src !== 'string' || !/\S/.test(ol.src)) { fail(tip + '：why/src 缺失'); continue; }
        let offsBase = null;
        let offsByHold = null;
        if (Array.isArray(ol.offsets) && ol.offsets.length) offsBase = ol.offsets.map((x) => x | 0);
        if (ol.offsetsByHold && typeof ol.offsetsByHold === 'object') {
          offsByHold = {};
          let badHold = '';
          for (const hk of Object.keys(ol.offsetsByHold)) {
            const arr = (Array.isArray(ol.offsetsByHold[hk]) && ol.offsetsByHold[hk].length) ? ol.offsetsByHold[hk].map((x) => x | 0) : null;
            if (!arr) { badHold = hk; break; }
            offsByHold[String(Number(hk) | 0)] = arr;
          }
          if (badHold !== '') { fail(tip + '：offsetsByHold[' + badHold + '] 非法'); continue; }
          if (!Object.keys(offsByHold).length) offsByHold = null;
        }
        const explicitOffs = !!((Array.isArray(ol.offsets) && ol.offsets.length) || offsByHold);
        // 未显式给偏移时按源派生（与 gen 同口径）：action_start tick 列表取源 tick_offsets；单跳取 first_offset_frames（相对起手）。
        // v0.30：按「源行」逐行派生——同一 key 可命中 aether/lumine 两行（first=19/21、18/20）；显式 offsets/offsetsByHold 时全行共用。
        const srcOffsOf = (s) => {
          if (Array.isArray(s.tick_offsets) && s.tick_offsets.length && String(s.tick_reference || '') === 'action_start') return s.tick_offsets.map((x) => x | 0);
          if (s.first_offset_frames !== null && s.first_offset_frames !== undefined) return [Number(s.first_offset_frames) | 0];
          return null;
        };
        if (!offsBase && !offsByHold) {
          const s0 = srcExpected.find((s) => s && gkOfSrc(s.character) === gk && String(s.ability || '') === ability && String(s.owner_status_key || '') === ownerKey);
          if (!s0) { fail(tip + '：未命中源数据（ownerless 条目不存在）'); continue; }
          offsBase = srcOffsOf(s0);
        }
        if (offsByHold && !offsBase) offsBase = offsByHold['0'] || null;
        if (!offsBase && !offsByHold) { fail(tip + '：缺 offsets / offsetsByHold（源也无 action_start tick/first_offset）'); continue; }
        const edName = gkByEditor[gk] || '';
        const ch1 = edName ? TL_CHARS[edName] : null;
        const vars = ch1 ? (ch1.actions || []).map((ix) => TL_ACTIONS[ix]).filter((v) => v && v.a === ol.anchorAction) : [];
        const hitFrames = new Set();
        for (const v of vars) for (const hm of (v.hm || [])) if (Array.isArray(hm)) for (const k2 of [0, 1]) { const f2 = Number(hm[k2]); if (isFinite(f2)) hitFrames.add(f2); }
        let seenSrc = false;
        for (let i = 0; i < srcExpected.length && i < appTable.length; i++) {
          const s = srcExpected[i];
          if (!s || gkOfSrc(s.character) !== gk || String(s.ability || '') !== ability || String(s.owner_status_key || '') !== ownerKey) continue;
          seenSrc = true;
          ownerlessKeysHit.add(ok0);
          const o = appTable[i];
          const rowTip = tip + '（源行#' + i + '）';
          if (!o) { fail(rowTip + '：表行缺失'); continue; }
          const rOffs = Array.isArray(o.anchorTickOffsets) ? o.anchorTickOffsets.map((x) => x | 0) : null;
          const rByHold = (o.anchorTickOffsetsByHold && typeof o.anchorTickOffsetsByHold === 'object') ? o.anchorTickOffsetsByHold : null;
          // v0.30：mirrorRawChars 内的源行（aether* 男帧）期望 ownerlessApply='mirror' + 自身源偏移；其余行用配置 applyVia。
          const isMirrorRow = Array.isArray(ol.mirrorRawChars) && ol.mirrorRawChars.indexOf(String(s.character || '')) >= 0;
          const wantApply = isMirrorRow ? 'mirror' : String(ol.applyVia || '');
          const wantOffs = explicitOffs ? offsBase : srcOffsOf(s);
          const wantNi = normalIndex || 0;
          if (o.ownerStatus !== null || String(o.ownerlessAction || '') !== 'action_start'
            || String(o.char || '') !== edName || String(o.anchorAction || '') !== ol.anchorAction || String(o.ownerlessApply || '') !== wantApply
            || (Number(o.anchorNormalIndex) | 0) !== wantNi
            || !rOffs || !rOffs.length || (wantOffs && !deepEq(rOffs, wantOffs)) || (offsByHold && !deepEq(rByHold, offsByHold))
            || String(o.ownerlessWhy || '') !== String(ol.why) || String(o.ownerlessSrc || '') !== String(ol.src)) {
            fail(rowTip + '：表行 ownerless 字段与登记不一致：' + JSON.stringify({ ownerStatus: o.ownerStatus, ownerlessAction: o.ownerlessAction, char: o.char, anchorAction: o.anchorAction, ownerlessApply: o.ownerlessApply, wantApply, anchorNormalIndex: o.anchorNormalIndex, wantNi, anchorTickOffsets: rOffs, wantOffs, anchorTickOffsetsByHold: rByHold }));
            continue;
          }
          if (ol.applyVia === 'hit') {
            const allOffs = rOffs.concat(...Object.values(rByHold || {}));
            const badHit = allOffs.filter((x) => !hitFrames.has(x));
            if (badHit.length) fail(rowTip + '：applyVia=hit 的偏移不在动作 hit 帧集合（hm[0]/hm[1]）：' + badHit.join(','));
          }
          if (ownerKey) ownUnresolved++; else ownNoStatus++;
          if (isMirrorRow) ownMirror++; else if (ol.applyVia === 'hit') ownHit++; else ownSched++;
        }
        if (!seenSrc) fail(tip + '：未命中源数据（ownerless 条目不存在）');
      }
      // 仍为 null 的行逐条登记 unmapped；unmapped 不得有失效条目
      const unmappedKeysHit = new Set();
      let nullNoStatus = 0;
      let nullUnresolved = 0;
      let nullOwnerless = 0;
      for (let i = 0; i < srcExpected.length && i < appTable.length; i++) {
        const o = appTable[i];
        if (!o || o.ownerStatus !== null) continue;
        const s = srcExpected[i];
        const gk = gkOfSrc(s.character);
        const ability = String(s.ability || '');
        const ownerKey = String(s.owner_status_key || '');
        const uk = gk + '|' + ability + '|' + ownerKey;
        const kind = ownerKey ? 'unresolved' : 'noStatus';
        if (ownerKey) nullUnresolved++; else nullNoStatus++;
        const olCfg = ownerlessAudit[uk] || null;
        if (olCfg) nullOwnerless++;
        const um = unmappedAudit[uk];
        if (!um && !olCfg) { fail('TL_ELEM_APP ownerStatus=null 行未在 unmapped 或 ownerless 登记：' + uk); continue; }
        if (um) {
          if (um.kind !== kind) { fail('unmapped 登记 kind 不符（' + uk + '：' + um.kind + ' ≠ ' + kind + '）'); continue; }
          if (typeof um.why !== 'string' || !cjk(um.why) || typeof um.src !== 'string' || !/\S/.test(um.src)) { fail('unmapped 条目缺 why/src：' + uk); continue; }
          unmappedKeysHit.add(uk);
        }
      }
      for (const uk of Object.keys(unmappedAudit)) {
        if (!unmappedKeysHit.has(uk)) fail('unmapped 条目在 TL_ELEM_APP 里没有对应的 ownerStatus=null 行（失效登记）：' + uk);
      }
      for (const ok0 of Object.keys(ownerlessAudit)) {
        if (!ownerlessKeysHit.has(ok0)) fail('ownerless 条目未命中源/表行：' + ok0);
      }
      const pendingNo = nullNoStatus - ownNoStatus;
      const pendingUnres = nullUnresolved - ownUnresolved;
      rcheck(esA.noStatusKey === nullNoStatus && (esA.unresolvedStatus || 0) === nullUnresolved
        && (esA.ownerlessActionStart || 0) === nullOwnerless && nullOwnerless === ownNoStatus + ownUnresolved
        && (esA.ownerlessActionStartFromNoStatus || 0) === ownNoStatus && (esA.ownerlessActionStartFromUnresolved || 0) === ownUnresolved
        && (esA.noStatusKeyPending || 0) === pendingNo && (esA.unresolvedStatusPending || 0) === pendingUnres
        && (esA.ownerlessScheduled || 0) === ownSched && (esA.ownerlessHitCovered || 0) === ownHit && (esA.ownerlessGenderMirrors || 0) === ownMirror
        && (ownSched + ownHit + ownMirror) === nullOwnerless
        && Object.keys(ownerlessAudit).length === ownerlessKeysHit.size,
        'noStatusKey/unresolvedStatus/ownerless 与表内 null 行不一致：' + JSON.stringify({ stat: [esA.noStatusKey, esA.unresolvedStatus, esA.ownerlessActionStart, esA.ownerlessActionStartFromNoStatus, esA.ownerlessActionStartFromUnresolved, esA.ownerlessScheduled, esA.ownerlessHitCovered, esA.ownerlessGenderMirrors, esA.noStatusKeyPending, esA.unresolvedStatusPending], rows: [nullNoStatus, nullUnresolved, nullOwnerless, ownNoStatus, ownUnresolved, ownSched, ownHit, ownMirror, pendingNo, pendingUnres] }));
      ok.push('TL_ELEM_APP 主状态别名（v0.28）：别名 ' + aliasKeys.length + ' 条（host ' + hostN + ' / gate ' + gateN + '；diluc Dawn Tick/Explode→diluc-q、kujousara Stormcluster→sara-attack-buff）目标状态键/动作变体 ef/表行 ownerStatus 全部对账通过；' +
        'ownerless action_start（v0.29；v0.30 扩 attack 段锚点/跨性别镜像）：' + Object.keys(ownerlessAudit).length + ' 条（按动作起手排期 ' + (esA.ownerlessScheduled || 0) + ' / 由动作 hit 的 hxd 覆盖 ' + (esA.ownerlessHitCovered || 0) + ' / 跨性别镜像登记 ' + (esA.ownerlessGenderMirrors || 0) + '；fromNoStatus ' + ownNoStatus + ' / fromUnresolved ' + ownUnresolved + '；待办 无状态键 ' + pendingNo + ' / 未解析 ' + pendingUnres + '）逐条对账通过；' +
        '未映射登记 ' + Object.keys(unmappedAudit).length + ' 条覆盖表内 ' + (nullNoStatus + nullUnresolved) + ' 行（无状态键 ' + nullNoStatus + ' / 未解析 ' + nullUnresolved + '）');
    }
    if (!elemAppSrc) warn('effect_elemental_application.json 不可用，跳过 TL_ELEM_APP 源对账');
  }
  // ---- 5d.5b v0.25 / D20：动态吸收元素条目（Element 为变量 / 吸收 / 动态元素）----
  // kazuha-q 的 Kazuha Slash (Absorb DoT) / 琳妮特 Vivid Shot 在源数据里 element 只是观测占位值（均为 pyro），
  // 必须带吸收策略（dynamic:'absorb' + absorbPriority/absorbCheck*/absorbTickFromAbsorb）；无策略的动态条目 dynamic:'skip'。
  // 引擎只按吸收到的元素附着，绝不按占位 element 无条件附着（否则无火队会凭空超载/蒸发）。
  {
    const dynRows = appTable.filter((e) => e && e.dynamic !== undefined);
    const dynSrcNotes = (elemAppSrc && Array.isArray(elemAppSrc.entries) ? elemAppSrc.entries : [])
      .filter((s) => s && /Element\s*为变量|吸收\s*\/\s*动态元素/.test(String(s.notes || ''))).length;
    let dynBad = '';
    for (const e of dynRows) {
      if (e.dynamic !== 'absorb' && e.dynamic !== 'skip') { dynBad = 'dynamic 非法：' + e.dynamic; break; }
      if (e.dynamic === 'absorb') {
        if (e.ownerStatus === null || e.ownerStatus === undefined) { dynBad = '动态吸收条目未绑定 ownerStatus'; break; }
        if (!Array.isArray(e.absorbPriority) || !e.absorbPriority.length
          || e.absorbPriority.some((x) => !isInt(x) || x < 1 || x > 7)
          || new Set(e.absorbPriority).size !== e.absorbPriority.length) {
          dynBad = 'absorbPriority 非法：' + JSON.stringify(e.absorbPriority); break;
        }
        if (!isInt(e.absorbCheckStartFrames) || e.absorbCheckStartFrames < 0) { dynBad = 'absorbCheckStartFrames 非法：' + e.absorbCheckStartFrames; break; }
        if (!isInt(e.absorbCheckIntervalFrames) || e.absorbCheckIntervalFrames < 1) { dynBad = 'absorbCheckIntervalFrames 非法：' + e.absorbCheckIntervalFrames; break; }
        if (!isInt(e.absorbCheckCount) || e.absorbCheckCount < 1) { dynBad = 'absorbCheckCount 非法：' + e.absorbCheckCount; break; }
        if (e.absorbTickFromAbsorb !== undefined && typeof e.absorbTickFromAbsorb !== 'boolean') { dynBad = 'absorbTickFromAbsorb 非布尔'; break; }
        if (typeof e.absorbSource !== 'string' || !e.absorbSource) { dynBad = 'absorbSource 缺失'; break; }
      } else if (e.absorbPriority !== undefined || e.absorbCheckCount !== undefined || e.absorbTickFromAbsorb !== undefined) {
        dynBad = 'dynamic:skip 条目不应带吸收字段'; break;
      }
    }
    rcheck(!dynBad, 'TL_ELEM_APP 动态条目非法：' + dynBad);
    rcheck(elemAppSrc
      ? dynSrcNotes === dynRows.length && dynRows.every((e) => e.dynamic === 'absorb' || e.dynamic === 'skip')
      : true,
      'TL_ELEM_APP 动态条目数（' + dynRows.length + '）与源数据「Element 为变量 / 吸收 / 动态元素」条数（' + dynSrcNotes + '）不一致');
    const es = (rxStat && rxStat.elemApp) || {};
    const nAbsorb = dynRows.filter((e) => e.dynamic === 'absorb').length;
    const nSkip = dynRows.filter((e) => e.dynamic === 'skip').length;
    rcheck(es.dynamic === dynRows.length && es.dynamicAbsorb === nAbsorb && es.dynamicSkip === nSkip,
      'stats.reactions.elemApp.dynamic 计数与 TL_ELEM_APP 动态条目不一致：' +
      JSON.stringify({ dyn: es.dynamic, absorb: es.dynamicAbsorb, skip: es.dynamicSkip, rows: dynRows.length, nAbsorb, nSkip }));
    // 已知两条动态吸收策略对账（源码优先级 → TL_ELEMENTS 编号）：
    //   kazuha/burst.go:121-134 Pyro > Hydro > Electro > Cryo → [2,1,4,3]；占位 element=2（pyro）
    //   lynette/bogglecatbox.go:144-149 Cryo > Pyro > Hydro > Electro → [3,2,1,4]；占位 element=2（pyro）；Vivid Shot 从吸收时点起算
    const kaz = dynRows.find((e) => e.ownerStatus !== null && TL_STATUS_KEYS[e.ownerStatus] === 'kazuha-q');
    const lyn = dynRows.find((e) => e.ownerStatus !== null && TL_STATUS_KEYS[e.ownerStatus] === 'lynette::2');
    rcheck(!!kaz && kaz.dynamic === 'absorb' && deepEq(kaz.absorbPriority, [2, 1, 4, 3]) && kaz.element === 2
      && kaz.absorbTickFromAbsorb !== true,
      'kazuha-q 动态吸收策略应为 火(2)>水(1)>雷(4)>冰(3) 且占位 element=2（绝对时点 DoT）：' + JSON.stringify(kaz && { p: kaz.absorbPriority, el: kaz.element, t: kaz.absorbTickFromAbsorb }));
    rcheck(!!lyn && lyn.dynamic === 'absorb' && deepEq(lyn.absorbPriority, [3, 2, 1, 4]) && lyn.element === 2
      && lyn.absorbTickFromAbsorb === true,
      'lynette::2 动态吸收策略应为 冰(3)>火(2)>水(1)>雷(4)、占位 element=2 且从吸收时点起算：' + JSON.stringify(lyn && { p: lyn.absorbPriority, el: lyn.element, t: lyn.absorbTickFromAbsorb }));
  }
  // ---- 5d.5c v0.26 / Q108：周期附着 tick 列表（gcsim-extract v3.8 tick_offsets；末跳/飞行命中保留）----
  // 数据源：effect_elemental_application.json（periodic 行）+ effect_periodic_ticks.csv（22 列，逐行对账）。
  // 口径：tickOffsets 是「命中帧」绝对偏移（含 offset==duration 的末跳与 >duration 的飞行命中），不得按 <=duration 裁剪；
  // 无可靠偏移（random/unknown）为 null，引擎走旧 first+period；dynamic 行列表只是基线（引擎按 period 续排到 gate 失效）。
  {
    const TICK_REFS = new Set(['status_start', 'action_start', 'absorb_start']);
    const TICK_KINDS = new Set(['fixed', 'status', 'dynamic', 'random', 'geometry', 'observed']);
    const TICK_SRCS = new Set(['source_audit', 'source_audit+observed', 'observed', 'unknown']);
    const TICK_ACTIONS = new Set(['burst', 'skill', 'dash', 'attack', 'charge', 'plunge', 'hold', 'press', 'aim']);
    const tickRows = appTable.filter((e) => e && Object.prototype.hasOwnProperty.call(e, 'tickOffsets'));
    const tickListed = tickRows.filter((e) => Array.isArray(e.tickOffsets) && e.tickOffsets.length > 0);
    const tickNull = tickRows.filter((e) => !Array.isArray(e.tickOffsets) || !e.tickOffsets.length);
    const tickAction = tickRows.filter((e) => e.tickReference === 'action_start');
    const tickAnchor = tickRows.filter((e) => Array.isArray(e.tickAnchorOffsets));
    const tickHint = tickRows.filter((e) => typeof e.tickActionHint === 'string' && e.tickActionHint);
    const byStatus = (sk) => appTable.filter((e) => e && e.ownerStatus !== null && e.ownerStatus !== undefined && TL_STATUS_KEYS[e.ownerStatus] === sk);
    // 1) 表结构：109 条 = 65 tick 行（61 列表 + 4 null）+ 44 非 periodic；字段自洽
    let tickBad = '';
    for (const e of tickRows) {
      const ref = e.tickReference;
      if (!TICK_REFS.has(ref)) { tickBad = 'tickReference 非法：' + ref; break; }
      if (e.trigger !== 'periodic') { tickBad = 'tick 行非 periodic：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
      if (e.tickCountKind === null || !TICK_KINDS.has(e.tickCountKind)) { tickBad = 'tickCountKind 非法：' + e.tickCountKind; break; }
      if (!TICK_SRCS.has(e.tickSource)) { tickBad = 'tickSource 非法：' + e.tickSource; break; }
      if (typeof e.tickSourceRefs !== 'string' || !e.tickSourceRefs || typeof e.tickNote !== 'string' || !e.tickNote) { tickBad = 'tickSourceRefs/tickNote 缺失：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
      if (!Array.isArray(e.tickOffsets) || !e.tickOffsets.length) {
        // null 列表：lastTick 必为 null；tickCount 可 null（random 未估）或整数（ajaw=6：源审计给次数但无固定偏移→不猜偏移，走旧 period）
        if (e.lastTick !== null || (e.tickCount !== null && (!isInt(e.tickCount) || e.tickCount < 0))) { tickBad = 'null 列表但 lastTick 非 null / tickCount 非法：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
        if (!isInt(e.periodFrames) || !isInt(e.firstOffsetFrames)) { tickBad = 'null 列表缺旧字段 first/period（旧引擎兼容）：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
      } else {
        if (e.tickOffsets.some((v, i) => !isInt(v) || v < 0 || (i > 0 && v <= e.tickOffsets[i - 1]))) { tickBad = 'tickOffsets 非升序去重非负整数：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
        if (e.tickCount !== e.tickOffsets.length || e.lastTick !== e.tickOffsets[e.tickOffsets.length - 1]) { tickBad = 'tickCount/lastTick 与列表不一致：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
      }
      if (ref === 'action_start') {
        if (!TICK_ACTIONS.has(e.tickAction)) { tickBad = 'action_start 缺/错 tickAction：' + TL_STATUS_KEYS[e.ownerStatus] + '/' + e.tickAction; break; }
      } else if (e.tickAction !== undefined) { tickBad = '非 action_start 不应有 tickAction：' + TL_STATUS_KEYS[e.ownerStatus]; break; }
      if (Array.isArray(e.tickAnchorOffsets)) {
        if (!isInt(e.tickAnchorDeltaFrames) || e.tickAnchorOffsets.length !== e.tickOffsets.length
          || !deepEq(e.tickOffsets, e.tickAnchorOffsets.map((v) => v + e.tickAnchorDeltaFrames))) { tickBad = '刷新链 anchor+delta != tickOffsets'; break; }
      }
    }
    rcheck(tickBad === '' && appTable.length === 109 && tickRows.length === 65 && tickListed.length === 61 && tickNull.length === 4
      && tickAction.length === 9 && tickAnchor.length === 1 && tickHint.length === 4 && appTable.length - tickRows.length === 44,
      'TL_ELEM_APP tick 结构/计数：' + JSON.stringify({ bad: tickBad, total: appTable.length, rows: tickRows.length, listed: tickListed.length, null: tickNull.length, action: tickAction.length, anchor: tickAnchor.length, hint: tickHint.length }));
    // 2) META 统计（源行口径：68 periodic → 64 列表 / 4 null；别名去重 3 行后表 65）
    const es2 = (rxStat && rxStat.elemApp) || {};
    rcheck(es2.total === 109 && es2.tickRows === 68 && es2.tickListed === 64 && es2.tickNull === 4
      && es2.tickActionRows === 9 && es2.tickActionMissing === 0 && es2.tickActionFromHitmarks === 0
      && es2.tickAnchorRows === 1 && es2.tickHintRows === 4
      && deepEq(es2.tickByReference, { status_start: 58, action_start: 9, absorb_start: 1 })
      && deepEq(es2.tickByCountKind, { status: 31, fixed: 25, dynamic: 4, geometry: 3, random: 4, observed: 1 })
      && es2.tickBySource && es2.tickBySource['source_audit+observed'] === 60 && es2.tickBySource.observed === 2
      && es2.tickBySource.unknown === 3 && es2.tickBySource.source_audit === 3,
      'stats.reactions.elemApp.tick* 统计与表/源不一致：' + JSON.stringify({ rows: es2.tickRows, listed: es2.tickListed, null: es2.tickNull, action: es2.tickActionRows, ref: es2.tickByReference, kind: es2.tickByCountKind, src: es2.tickBySource }));
    // 3) 与 effect_periodic_ticks.csv 逐行对账（68 行；tick_* 22 列；别名行与表内去重行同值）
    // CSV 行序与源 JSON 不同：先按「源条目去重序 → 表行」建映射（key=角色/技能/owner/首跳/周期/重数），再用 CSV key 定位表行。
    const ticksCsvPath = rxSrcPath('effect_periodic_ticks.csv');
    let tickCsvBad = 0; let tickCsvEx = ''; let tickCsvRows = 0; let tickCsvListed = 0;
    if (ticksCsvPath && elemAppSrc && Array.isArray(elemAppSrc.entries)) {
      const rowsCsv = parseCsvText(fs.readFileSync(ticksCsvPath, 'utf8'));
      tickCsvRows = rowsCsv.length;
      const gkOfC = (ch) => {
        const rawChar = String(ch || '');
        const mm = rawChar.match(/^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/);
        return mm ? ('lumine' + mm[2]) : rawChar;
      };
      const srcSeen = new Set(); let ti = 0; const tickMap = new Map();
      for (const s of elemAppSrc.entries) {
        if (!s || typeof s !== 'object') continue;
        const kSrc = [gkOfC(s.character), String(s.ability || ''), String(s.owner_status_key || ''), String(s.element || ''), String(s.durability ?? ''),
          String(s.icd_tag || ''), String(s.icd_group || ''), String(s.trigger || ''),
          s.period_frames == null ? '' : s.period_frames, s.first_offset_frames == null ? '' : s.first_offset_frames, s.hits_per_trigger == null ? 1 : s.hits_per_trigger].join('|');
        if (srcSeen.has(kSrc)) continue;
        srcSeen.add(kSrc);
        const o = appTable[ti++];
        if (o && Object.prototype.hasOwnProperty.call(o, 'tickOffsets')) {
          const kTick = [gkOfC(s.character), String(s.ability || ''), String(s.owner_status_key || ''), String(s.first_offset_frames ?? ''), String(s.period_frames ?? ''), String(s.hits_per_trigger ?? '1')].join('|');
          tickMap.set(kTick, o);
        }
      }
      if (tickMap.size !== tickRows.length) { tickCsvBad++; if (!tickCsvEx) tickCsvEx = '源→表 tick 映射 ' + tickMap.size + ' != 表 tick 行 ' + tickRows.length; }
      for (const r of rowsCsv) {
        const k = [gkOfC(r.character), String(r.ability || ''), String(r.owner_status_key || ''), String(r.first_offset_frames ?? ''), String(r.period_frames ?? ''), String(r.hits_per_trigger ?? '1')].join('|');
        const o = tickMap.get(k);
        const csvOffs = r.tick_offsets ? JSON.parse(r.tick_offsets) : null;
        if (csvOffs && csvOffs.length) tickCsvListed++;
        if (!o) { tickCsvBad++; if (!tickCsvEx) tickCsvEx = '未匹配 ' + r.character + '/' + r.ability; continue; }
        const norm = (v) => (v === undefined || v === null || v === '' ? null : v);
        const want = {
          tickOffsets: csvOffs && csvOffs.length ? csvOffs : null,
          tickReference: norm(r.tick_reference), tickCountKind: norm(r.tick_count_kind), tickSource: norm(r.source),
          tickSourceRefs: norm(r.tick_source_refs), tickNote: norm(r.tick_note),
          tickAction: norm(r.tick_action), tickCount: r.tick_count === '' ? null : Number(r.tick_count),
          lastTick: r.last_tick === '' ? null : Number(r.last_tick),
          tickAnchorOffsets: r.tick_anchor_offsets ? JSON.parse(r.tick_anchor_offsets) : null,
          tickAnchorDeltaFrames: r.tick_anchor_delta_frames === '' ? null : Number(r.tick_anchor_delta_frames),
        };
        let bad = false;
        for (const [f, v] of Object.entries(want)) {
          const got = o[f] === undefined ? null : o[f];
          if (!deepEq(got, v)) {
            // tickSourceRefs / tickNote 文本可能因换行/空白归一化不同：按去空白比对
            if ((f === 'tickSourceRefs' || f === 'tickNote') && typeof got === 'string' && typeof v === 'string' && got.replace(/\s+/g, '') === v.replace(/\s+/g, '')) continue;
            bad = true;
            if (!tickCsvEx) tickCsvEx = f + ' @' + r.character + '/' + r.ability + ' csv=' + JSON.stringify(v).slice(0, 80) + ' data=' + JSON.stringify(got).slice(0, 80);
            break;
          }
        }
        if (bad) tickCsvBad++;
      }
    } else if (!ticksCsvPath) warn('effect_periodic_ticks.csv 不可用，跳过 tick 源对账');
    rcheck(!ticksCsvPath || (tickCsvBad === 0 && tickCsvRows === 68 && tickCsvListed === 64),
      'effect_periodic_ticks.csv 对账 mismatch=' + tickCsvBad + '（rows=' + tickCsvRows + ' listed=' + tickCsvListed + '；' + tickCsvEx + '）');
    // 4) 真值行（extract 源码/实测口径）：含末跳与飞行命中、严格门、动作起手、刷新链
    const kaz = byStatus('kazuha-q');
    const oro = byStatus('supersonic-oculus');
    const arl = byStatus('directive');
    const lyn2 = byStatus('lynette::2');
    const oz = byStatus('oz-active');
    const kuki = byStatus('kuki-e');
    const esc = byStatus('escoffier-skill');
    const gor = byStatus('gorou-q-glory');
    const shen = byStatus('shenheburst');
    const bai = byStatus('Baizhu Seamless shield');
    const yy4 = byStatus('yaoyao::4');
    const yum = byStatus('yumemizukimizuki::9');
    rcheck(kaz.length === 2 && kaz.every((e) => deepEq(e.tickOffsets, [59, 176, 293, 410, 527]) && e.lastTick === TL_STATUSES['kazuha-q'].dur)
      && oro.length === 1 && deepEq(oro[0].tickOffsets, [60, 120, 180, 240, 300, 360, 420, 480, 540]) && oro[0].lastTick === TL_STATUSES['supersonic-oculus'].dur
      && arl.length === 1 && deepEq(arl[0].tickOffsets, [300, 600]) && arl[0].tickCountKind === 'fixed'
      && lyn2.length === 1 && lyn2[0].tickReference === 'absorb_start' && deepEq(lyn2[0].tickOffsets, [149, 283, 417, 551, 685]),
      '真值行①（万叶 5 跳末 527==dur / 欧洛伦 9 跳末 540==dur / 阿蕾奇诺 300,600 / 琳妮特 absorb_start）不一致');
    rcheck(oz.filter((e) => e.tickOffsets).map((e) => e.lastTick).sort((a, b) => a - b).join(',') === '605,610'
      && oz.filter((e) => e.tickActionHint).map((e) => e.tickActionHint).sort().join(',') === 'burst,skill'
      && kuki.length === 1 && kuki[0].lastTick === 722 && kuki[0].lastTick > TL_STATUSES['kuki-e'].dur
      && esc.length === 1 && esc[0].tickOffsets.length === 21 && esc[0].lastTick === 1323 && esc[0].lastTick > TL_STATUSES['escoffier-skill'].dur
      && gor.length === 1 && deepEq(gor[0].tickOffsets, [91, 181, 271, 361, 451]) && !gor[0].tickOffsets.includes(TL_STATUSES['gorou-q-glory'].dur)
      && shen.length === 1 && shen[0].hitsPerTrigger === 2 && shen[0].tickOffsets.length === 12 && shen[0].lastTick === 748,
      '真值行②（菲谢尔 burst/skill 两列表 + hint / 久岐忍末 722 / 艾斯科菲耶 21 跳末 1323 / 五郎严格 5 跳 / 申鹤 hits=2）不一致');
    rcheck(bai.length === 1 && deepEq(bai[0].tickAnchorOffsets, [142, 288, 434, 580, 726, 878]) && bai[0].tickAnchorDeltaFrames === 29
      && deepEq(bai[0].tickOffsets, [171, 317, 463, 609, 755, 907])
      && yy4.length === 1 && yy4[0].tickReference === 'action_start' && yy4[0].tickAction === 'burst' && deepEq(yy4[0].tickOffsets, [146, 204, 206, 263, 264, 266, 323, 324, 326])
      && yum.length === 1 && yum[0].tickReference === 'action_start' && yum[0].tickAction === 'burst' && deepEq(yum[0].tickOffsets, [201, 291, 381, 471, 561, 651, 741, 831]),
      '真值行③（白朮刷新链 anchor 142..878+29 / 瑶瑶 Q action_start 9 跳 / 梦见月 Q action_start 8 跳）不一致');
    // 5) dynamic 行：列表只是基线（白燧 7 帧 / 战意 6 帧 / 莫娜 A1 4 / 梦见月 8），状态门控决定实际次数；引擎续排（test_v026_ticks §6）
    const dynTick = tickRows.filter((e) => e.tickCountKind === 'dynamic');
    const dynStatus = dynTick.filter((e) => e.tickReference === 'status_start');
    rcheck(dynTick.length === 4 && dynStatus.length === 2
      && dynStatus.every((e) => /上限|cap/i.test(e.tickNote || ''))
      && dynTick.every((e) => Array.isArray(e.tickOffsets) && e.tickOffsets.length > 0),
      'dynamic tick 行应为 4 条（白燧/战意 status_start + 莫娜 A1/梦见月 action_start），且 note 明确列表非上限：' +
      JSON.stringify(dynTick.map((e) => TL_STATUS_KEYS[e.ownerStatus] + ':' + e.tickReference)));
    // 6) tickActionHint：仅技能名末尾括号动作族（Burst/Skill）；不改 tick 帧；oz-active 双列表靠它按动作筛选
    rcheck(tickHint.map((e) => TL_STATUS_KEYS[e.ownerStatus] + ':' + e.tickActionHint).sort().join(',') === 'oz-active:burst,oz-active:skill,yaoyao::2:skill,yaoyao::4:burst',
      'tickActionHint 应为 oz-active burst/skill、瑶瑶 E skill、瑶瑶 Q burst：' + JSON.stringify(tickHint.map((e) => TL_STATUS_KEYS[e.ownerStatus] + ':' + e.tickActionHint)));
    ok.push('v0.26 / Q108 周期 tick：表 109 条 = 65 tick 行（61 列表 + 4 null）+ 44 非 periodic；源 68 periodic（含别名 3）→ 64 列表；' +
      'tickAction 9 / 刷新链 1 / hint 4；CSV 68 行对账通过；末跳与飞行命中保留（万叶/欧洛伦/菲谢尔/久岐忍/艾斯科菲耶/五郎/申鹤/白朮/瑶瑶/梦见月）');
  }
  {
    // stats 里登记的 check 断言数必须与本节实算一致（改断言时两处同步；build 期 RX_CHECK_ASSERTIONS）
    const declared = rxStat && rxStat.check && rxStat.check.assertions;
    // 注意：rcheck 在调用时才自增，所以判据是「已执行条数 + 本条 = 声明条数」。
    rcheck(isInt(declared) && declared === rxAssertions + 1,
      'stats.reactions.check.assertions（' + declared + '）≠ check 实算断言数（' + rxAssertions + '）');
  }
  if (!errors.length) {
    ok.push('元素反应数据（v0.23 / Q92）：TL_ICD ' + icdTable.length + ' 个 (tag,group)；TL_RX_CONST ' +
      Object.keys(rxConst.reactions || {}).length + ' 反应 / 顺序元素 ' + Object.keys(rxConst.order || {}).length +
      '；TL_RX_MECH ' + mechTable.length + ' 行 / ' + new Set(mechTable.map((m) => m.char)).size + ' 角色；TL_ELEM_APP ' + appTable.length + ' 条；' +
      'hxd ' + hxdWithData + '/' + hxdSlots + ' 槽位（变体 ' + hxdVariants + '）；' +
      '本节断言 ' + rxAssertions + ' 条');
  } else {
    ok.push('元素反应数据（v0.23 / Q92）：本节断言 ' + rxAssertions + ' 条（存在失败项，详见上方错误）');
  }
}

// ---------- 7c. v0.13 统计交叉校验：绝对错误基准（最大 CD 开始延迟）+ offAxis 标记条数 ----------
{
  const naming = TL_META.stats.statusNaming || {};
  // 绝对错误基准 = TL_ACTIONS[].cd[1] 与 TL_CONS 的 cooldowns to[][1] 的最大值（Q54 / R-N7）
  let maxCd = 0;
  for (const a of TL_ACTIONS) {
    for (const c of (a.cd || [])) if (Array.isArray(c) && isInt(c[1]) && c[1] > maxCd) maxCd = c[1];
  }
  for (const levels of Object.values(TL_CONS)) {
    for (const arr of Object.values(levels || {})) {
      for (const en of (Array.isArray(arr) ? arr : [])) {
        for (const ch of (en.ch || [])) {
          if (ch.field !== 'cooldowns') continue;
          for (const c of (Array.isArray(ch.to) ? ch.to : [])) if (Array.isArray(c) && isInt(c[1]) && c[1] > maxCd) maxCd = c[1];
        }
      }
    }
  }
  check(naming.maxCdStartDelay === maxCd,
    'statusNaming.maxCdStartDelay 与重算的最大 CD 开始延迟不一致：' + naming.maxCdStartDelay + ' vs ' + maxCd);
  if (maxCd < 60) warn('最大 CD 开始延迟只有 ' + maxCd + ' 帧（< 弱证据档 60 帧），绝对错误基准失去意义');
  // offAxis 标记条数：C0（第 4 节已统计）与命座差分 effects 整表替换里的第 6 元素为 1 的条目
  let consOff = 0;
  for (const levels of Object.values(TL_CONS)) {
    for (const arr of Object.values(levels || {})) {
      for (const en of (Array.isArray(arr) ? arr : [])) {
        for (const ch of (en.ch || [])) {
          if (ch.field !== 'effects') continue;
          for (const e of (Array.isArray(ch.to) ? ch.to : [])) if (Array.isArray(e) && e.length > 5 && e[5] === 1) consOff++;
        }
      }
    }
  }
  const metaOff = TL_META.stats.offAxis;
  check(metaOff && typeof metaOff === 'object', 'TL_META.stats.offAxis 缺失（offAxis 标记条数统计）');
  if (metaOff && typeof metaOff === 'object') {
    for (const k of ['c0', 'cons', 'total']) {
      check(Number.isInteger(metaOff[k]) && metaOff[k] >= 0, 'TL_META.stats.offAxis.' + k + ' 非法：' + metaOff[k]);
    }
    check(metaOff.c0 === efOffAxisCount, 'TL_META.stats.offAxis.c0 与数据不一致：' + metaOff.c0 + ' vs ' + efOffAxisCount);
    check(metaOff.cons === consOff, 'TL_META.stats.offAxis.cons 与数据不一致：' + metaOff.cons + ' vs ' + consOff);
    check(metaOff.total === metaOff.c0 + metaOff.cons, 'TL_META.stats.offAxis.total ≠ c0 + cons');
  }
  ok.push('容差三档（Q54/R-N7）：严格 ≤' + (naming.tolerance || {}).strict + ' / 放宽 ≤' + (naming.tolerance || {}).relaxed +
    ' / 弱证据 ≤' + (naming.tolerance || {}).weak + ' 帧；绝对错误基准（最大 CD 开始延迟）' + maxCd + ' 帧');
  ok.push('T20 offAxis（Q55/R-B2）：C0 ' + efOffAxisCount + ' 条 / 命座差分 ' + consOff + ' 条（合计 ' + (efOffAxisCount + consOff) + ' 条）');
  // v0.20 / Q74 + v0.22：延迟效果（ef 第 7 元素 late=1）统计 + 人工名单/自动规则双向对账
  const metaLate = TL_META.stats.late;
  check(metaLate && typeof metaLate === 'object', 'TL_META.stats.late 缺失（v0.20 延迟效果统计）');
  if (metaLate && typeof metaLate === 'object') {
    for (const k of ['allowEntries', 'allowRows', 'autoEntries', 'autoSourceRows', 'autoSourceChars', 'autoSourceVariants',
      'autoSourceStarts', 'autoMarkedRows', 'manualMarkedRows', 'bothRows', 'autoOnlyRows', 'manualOnlyEntries',
      'condRows', 'condUnmapped', 'c0Rows', 'c0Keys', 'c0Chars', 'c0Variants',
      'consRows', 'consKeys', 'consChars', 'consVariants']) {
      check(Number.isInteger(metaLate[k]) && metaLate[k] >= 0, 'TL_META.stats.late.' + k + ' 非法：' + metaLate[k]);
    }
    for (const k of ['mismatch', 'autoEntriesNoHit', 'condKeys', 'overrideConflicts']) check(Array.isArray(metaLate[k]), 'TL_META.stats.late.' + k + ' 应为数组');
    check(metaLate.byRelation && typeof metaLate.byRelation === 'object', 'stats.late.byRelation 缺失');
    check(metaLate.skipped && typeof metaLate.skipped === 'object', 'stats.late.skipped 缺失');
    check((metaLate.mismatch || []).length === 0,
      'TL_META.stats.late.mismatch 非空（人工名单 rows/starts 与数据漂移）：' + JSON.stringify((metaLate.mismatch || []).slice(0, 3)));
    check(metaLate.c0Rows === efLateCount, 'TL_META.stats.late.c0Rows 与数据不一致：' + metaLate.c0Rows + ' vs ' + efLateCount);
    check(metaLate.c0Keys === lateKeys.size, 'TL_META.stats.late.c0Keys 与数据不一致：' + metaLate.c0Keys + ' vs ' + lateKeys.size);
    check(metaLate.c0Chars === lateChars.size, 'TL_META.stats.late.c0Chars 与数据不一致：' + metaLate.c0Chars + ' vs ' + lateChars.size);
    check(metaLate.c0Variants === lateVariants.size, 'TL_META.stats.late.c0Variants 与数据不一致：' + metaLate.c0Variants + ' vs ' + lateVariants.size);
    check(metaLate.consRows === consLateRows, 'TL_META.stats.late.consRows 与数据不一致：' + metaLate.consRows + ' vs ' + consLateRows);
    check(metaLate.consKeys === consLateKeys.size, 'TL_META.stats.late.consKeys 与数据不一致：' + metaLate.consKeys + ' vs ' + consLateKeys.size);
    check(metaLate.consChars === consLateChars.size, 'TL_META.stats.late.consChars 与数据不一致：' + metaLate.consChars + ' vs ' + consLateChars.size);
    check(metaLate.consVariants === consLateVariants.size, 'TL_META.stats.late.consVariants 与数据不一致：' + metaLate.consVariants + ' vs ' + consLateVariants.size);
    // 人工名单（override）：条数 / 行数 / 每条 rows+starts 双向对账
    check(metaLate.allowEntries === manualAllowKeys.size,
      'TL_META.stats.late.allowEntries 与人工名单条数不一致：' + metaLate.allowEntries + ' vs ' + manualAllowKeys.size);
    let allowRows = 0;
    for (const e of manualAllowKeys.values()) allowRows += Number(e.rows) | 0;
    check(metaLate.allowRows === allowRows, 'stats.late.allowRows 与人工名单 rows 合计不一致：' + metaLate.allowRows + ' vs ' + allowRows);
    for (const [lk, e] of manualAllowKeys) {
      const info = lateByKey.get(lk);
      if (!info) { fail('人工名单条目在数据里没有命中（数据漂移/需要重新核对）：' + lk.replace(/\u0000/g, '|')); continue; }
      const starts = [...info.starts].sort((a, b) => a - b);
      const exStarts = (Array.isArray(e.starts) ? e.starts : []).map((x) => Number(x) | 0).sort((a, b) => a - b);
      check(info.rows === (Number(e.rows) | 0), '人工名单 rows 与实际不一致：' + lk.replace(/\u0000/g, '|') + ' ' + e.rows + ' vs ' + info.rows);
      check(JSON.stringify(starts) === JSON.stringify(exStarts),
        '人工名单 starts 与实际不一致：' + lk.replace(/\u0000/g, '|') + ' ' + JSON.stringify(exStarts) + ' vs ' + JSON.stringify(starts));
    }
    // v0.22 自动规则：与 effect_owners.csv 源统计一致 + 编辑器侧命中复算一致 + 未标 late 的行原因可解释
    check(ownersRule.ok, 'effect_owners.csv 缺失：无法校验 v0.22 自动 late 规则（' + (TL_META.sources || {}).gcsim + '）');
    if (ownersRule.ok) {
      let aRows = 0, aStarts = 0;
      const aChars = new Set(), aVariants = new Set();
      for (const a of ownersRule.auto.values()) {
        aRows += a.rows; aStarts += a.starts.size;
        for (const c of a.chars) aChars.add(c);
        for (const v of a.variants) aVariants.add(v);
      }
      check(metaLate.autoEntries === ownersRule.auto.size,
        'stats.late.autoEntries 与 effect_owners 自动规则键数不一致：' + metaLate.autoEntries + ' vs ' + ownersRule.auto.size);
      check(metaLate.autoSourceRows === aRows,
        'stats.late.autoSourceRows 与 effect_owners late_candidate 行数不一致：' + metaLate.autoSourceRows + ' vs ' + aRows);
      check(metaLate.autoSourceChars === aChars.size, 'stats.late.autoSourceChars 不一致：' + metaLate.autoSourceChars + ' vs ' + aChars.size);
      check(metaLate.autoSourceVariants === aVariants.size, 'stats.late.autoSourceVariants 不一致：' + metaLate.autoSourceVariants + ' vs ' + aVariants.size);
      check(metaLate.autoSourceStarts === aStarts, 'stats.late.autoSourceStarts 不一致：' + metaLate.autoSourceStarts + ' vs ' + aStarts);
      check(deepEq(metaLate.byRelation, ownersRule.delayedByRelation),
        'stats.late.byRelation 与 effect_owners delayed 行 relation 分布不一致：' + JSON.stringify(metaLate.byRelation) + ' vs ' + JSON.stringify(ownersRule.delayedByRelation));
      check(metaLate.autoMarkedRows === lateRuleStat.auto, 'stats.late.autoMarkedRows 复算不一致：' + metaLate.autoMarkedRows + ' vs ' + lateRuleStat.auto);
      check(metaLate.manualMarkedRows === lateRuleStat.manual, 'stats.late.manualMarkedRows 复算不一致：' + metaLate.manualMarkedRows + ' vs ' + lateRuleStat.manual);
      check(metaLate.bothRows === lateRuleStat.both, 'stats.late.bothRows 复算不一致：' + metaLate.bothRows + ' vs ' + lateRuleStat.both);
      check(metaLate.autoOnlyRows === lateRuleStat.autoOnly, 'stats.late.autoOnlyRows 复算不一致：' + metaLate.autoOnlyRows + ' vs ' + lateRuleStat.autoOnly);
      check(metaLate.autoMarkedRows === metaLate.autoOnlyRows + metaLate.bothRows, 'stats.late.autoMarkedRows ≠ autoOnlyRows + bothRows');
      check(metaLate.manualMarkedRows >= metaLate.bothRows, 'stats.late.manualMarkedRows < bothRows');
      check(metaLate.c0Rows === metaLate.manualMarkedRows + metaLate.autoOnlyRows + metaLate.condRows,
        'stats.late.c0Rows ≠ manualMarkedRows + autoOnlyRows + condRows（未标足/多标）');
      const noHit = [...ownersRule.auto.keys()].filter((k) => !lateRuleStat.autoHitKeys.has(k))
        .map((k) => k.replace(/\u0000/g, '|')).sort();
      check(JSON.stringify(metaLate.autoEntriesNoHit.slice().sort()) === JSON.stringify(noHit),
        'stats.late.autoEntriesNoHit 与复算不一致：' + JSON.stringify(metaLate.autoEntriesNoHit) + ' vs ' + JSON.stringify(noHit));
      const condKeysRe = [...lateRuleStat.condKeys].map((k) => k.replace(/\u0000/g, '|')).sort();
      check(metaLate.condRows === lateRuleStat.cond, 'stats.late.condRows 复算不一致：' + metaLate.condRows + ' vs ' + lateRuleStat.cond);
      check(JSON.stringify(metaLate.condKeys.slice().sort()) === JSON.stringify(condKeysRe),
        'stats.late.condKeys 与复算不一致：' + JSON.stringify(metaLate.condKeys) + ' vs ' + JSON.stringify(condKeysRe));
      check(metaLate.condUnmapped === lateRuleStat.condUnmapped,
        'stats.late.condUnmapped 复算不一致：' + metaLate.condUnmapped + ' vs ' + lateRuleStat.condUnmapped);
      check(deepEq(metaLate.skipped, lateRuleStat.skipped),
        'stats.late.skipped 复算不一致：' + JSON.stringify(metaLate.skipped) + ' vs ' + JSON.stringify(lateRuleStat.skipped));
      // 人工 override 与 effect_owners 的差异清单（尊重人工：无 owners 组 / owners 非 world）
      let manualOnly = 0;
      const conflicts = [];
      for (const lk of manualAllowKeys.keys()) {
        const byStart = ownersRule.delayedRel.get(lk);
        if (!byStart) { manualOnly++; continue; }
        const rels = new Set();
        for (const s of byStart.values()) for (const r of s) rels.add(r);
        if (!rels.has('world')) conflicts.push({ key: lk.replace(/\u0000/g, '|'), relations: [...rels].sort() });
      }
      check(metaLate.manualOnlyEntries === manualOnly, 'stats.late.manualOnlyEntries 复算不一致：' + metaLate.manualOnlyEntries + ' vs ' + manualOnly);
      check(JSON.stringify(metaLate.overrideConflicts.map((x) => x.key).sort()) === JSON.stringify(conflicts.map((x) => x.key).sort()),
        'stats.late.overrideConflicts 与复算不一致：' + JSON.stringify(metaLate.overrideConflicts) + ' vs ' + JSON.stringify(conflicts));
      // 数据里的每个 late 行都必须能解释（人工名单 ∪ 自动规则 ∪ conditional）
      for (const [lk, info] of lateByKey) {
        if (manualAllowKeys.has(lk)) continue;
        if (ownersRule.auto.has(lk) || ownersRule.cond.has(lk)) continue;
        fail('数据里的 late 行既不在人工名单也不在 effect_owners 自动规则：' + lk.replace(/\u0000/g, '|') + '（rows ' + info.rows + '）');
      }
      ok.push('延迟效果自动规则（v0.22）：effect_owners ' + metaLate.autoSourceRows + ' 行 / ' + metaLate.autoEntries +
        ' 键 → 编辑器 C0 late ' + metaLate.autoOnlyRows + ' 行（仅自动）+ ' + metaLate.bothRows + ' 行（与人工重叠）；conditional ' +
        metaLate.condRows + ' 行附 efp；未标 late 的 start>al 行：artifact ' + metaLate.skipped.artifact + ' / conditional ' +
        metaLate.skipped.conditional + ' / icd ' + metaLate.skipped.icd + ' / 无 owners 键 ' + metaLate.skipped.unmatchedKey +
        ' / start 未列 ' + metaLate.skipped.unmatchedStart);
    }
    // v0.22 / Q74：efp 统计与数据对账（C0 + 命座差分）
    check(TL_META.stats.efp && typeof TL_META.stats.efp === 'object', 'TL_META.stats.efp 缺失（v0.22 效果前提统计）');
    if (TL_META.stats.efp && typeof TL_META.stats.efp === 'object') {
      const es = TL_META.stats.efp;
      let efpVariants = 0, efpEntries = 0;
      const efpKeys = new Set();
      for (const a of TL_ACTIONS) {
        if (!Array.isArray(a.efp)) continue;
        efpVariants++;
        const gk = TL_CHARS[a.c] && TL_CHARS[a.c].gk;
        for (let j = 0; j < a.efp.length; j++) {
          if (!a.efp[j]) continue;
          efpEntries++;
          const uk = String(TL_STATUS_KEYS[a.ef[j][0]] || '');
          const raw = gk && uk.indexOf(gk + '::') === 0 ? uk.slice(gk.length + 2) : uk;
          efpKeys.add(gk + '::' + raw);
        }
      }
      check(es.variants === efpVariants, 'stats.efp.variants 不一致：' + es.variants + ' vs ' + efpVariants);
      check(es.entries === efpEntries, 'stats.efp.entries 不一致：' + es.entries + ' vs ' + efpEntries);
      check(es.keys === efpKeys.size, 'stats.efp.keys 不一致：' + es.keys + ' vs ' + efpKeys.size);
      check(es.consVariants === consEfpCount, 'stats.efp.consVariants 不一致：' + es.consVariants + ' vs ' + consEfpCount);
      check(Array.isArray(es.deferred), 'stats.efp.deferred 应为数组');
      // v0.23 / §7（D7）：yanfei-seal 的 efp 由 key 级（旧断言：只允许 burst 变体）改为**行级**门控。
      // 行级对账：用 effect_owners.csv 的 preconditions_json（白名单 raw key）复算每个 (action, params, normal_index,
      // start_delay) 行是否应门控，与 TL_ACTIONS.efp[j] 双向比对（应门控 ⇔ 非 null；不等即失败）。
      // cyno-a1 继续整条拦截（v3.4 行级 requires 与源码不一致）。
      for (const a of TL_ACTIONS) {
        if (!Array.isArray(a.efp)) continue;
        for (let j = 0; j < a.efp.length; j++) {
          if (!a.efp[j]) continue;
          const uk = String(TL_STATUS_KEYS[a.ef[j][0]] || '');
          const gk = TL_CHARS[a.c] && TL_CHARS[a.c].gk;
          const raw = gk && uk.indexOf(gk + '::') === 0 ? uk.slice(gk.length + 2) : uk;
          if (raw === 'cyno-a1') fail('cyno-a1 不应有 efp 前提（v3.4 行级 requires 与源码不一致，整条删除）');
        }
      }
      check(ownersRule.ok, 'effect_owners.csv 缺失：无法做 yanfei-seal 行级 efp 对账（' + (TL_META.sources || {}).gcsim + '）');
      const rowPreCheck = (() => {
        const expected = new Map();     // 行键 -> efp 元组（effect_owners preconditions_json 复算）
        if (ownersRule.ok) for (const [k, v] of ownersRule.rowPre) expected.set(k, v);
        const rowsData = [];            // 数据侧逐行：{ key, raw, action, p, ni, start, gated, exp }
        const mism = [];
        for (const a of TL_ACTIONS) {
          const ch = TL_CHARS[a.c];
          const gk = ch && ch.gk;
          if (!gk || !Array.isArray(a.ef)) continue;
          for (let j = 0; j < a.ef.length; j++) {
            const uk = String(TL_STATUS_KEYS[a.ef[j][0]] || '');
            const raw = uk.indexOf(gk + '::') === 0 ? uk.slice(gk.length + 2) : uk;
            if (!EFP_ROW_PRE_KEYS.has(raw)) continue;
            const start = Number(a.ef[j][1]) | 0;
            const key = [gk, a.a, String(a.p || ''), a.ni | 0, start].join('|');
            const gated = Array.isArray(a.efp) && !!a.efp[j];
            const exp = expected.has(key);
            rowsData.push({ key, raw, action: a.a, p: String(a.p || ''), ni: a.ni | 0, start, gated, exp });
            if (gated !== exp) mism.push(key + '：应门控=' + exp + ' 实际=' + gated);
          }
        }
        // 反向：effect_owners 里有行级前提的行键必须在数据里出现（白名单键拼错/数据漂移时不能静默失效）
        const dataKeys = new Set(rowsData.map((r) => r.key));
        for (const key of expected.keys()) if (!dataKeys.has(key)) mism.push(key + '：effect_owners 有行级前提但数据里没有该 ef 行');
        return { expected, rowsData, mism };
      })();
      check(rowPreCheck.mism.length === 0,
        'yanfei-seal 行级 efp 对账 mismatch 非零（' + rowPreCheck.mism.length + '）：' + JSON.stringify(rowPreCheck.mism.slice(0, 6)));
      const rowOf = (action, p, ni, start) => rowPreCheck.rowsData.find((x) =>
        x.action === action && x.p === String(p || '') && (x.ni | 0) === ni && x.start === start) || null;
      // 规格 §7.5 点名行：必须门控（Q 续印 hook，burst.go:109）
      const mustGateRows = [['attack', '', 1, 88], ['attack', '', 2, 76], ['attack', '', 3, 60], ['attack', '', 3, 120],
        ['burst', '', 0, 60], ['burst', '', 0, 900], ['skill', '', 0, 88], ['skill', '', 0, 748], ['skill', 'hold=1', 0, 88], ['skill', 'hold=1', 0, 148]];
      for (const [act, p, ni, st] of mustGateRows) {
        const r = rowOf(act, p, ni, st);
        check(!!r, 'yanfei-seal 行级对账缺行：' + act + (p ? ' ' + p : '') + ' ni=' + ni + ' start=' + st + ' 在数据里不存在');
        if (r) check(r.gated, 'yanfei-seal 行级门控缺失（应门控）：' + act + (p ? ' ' + p : '') + ' ni=' + ni + ' start=' + st);
      }
      // 规格 §7.5 点名行：必须不门控（Q 初始命中 burst.go:56 / attack.go:60 / skill.go:44 的合法施加）
      const mustNotGateRows = [['burst', '', 0, 24], ['attack', '', 1, 22], ['attack', '', 2, 16], ['attack', '', 3, 0], ['skill', '', 0, 28], ['skill', '', 0, 32], ['skill', 'hold=2', 0, 32]];
      for (const [act, p, ni, st] of mustNotGateRows) {
        const r = rowOf(act, p, ni, st);
        check(!!r, 'yanfei-seal 行级对账缺行：' + act + (p ? ' ' + p : '') + ' ni=' + ni + ' start=' + st + ' 在数据里不存在');
        if (r) check(!r.gated, 'yanfei-seal 行级门控过度（不应门控）：' + act + (p ? ' ' + p : '') + ' ni=' + ni + ' start=' + st);
      }
      // charge/plunge 的 artifact 观察行维持现状（不门控）
      for (const r of rowPreCheck.rowsData) {
        if (r.action !== 'charge' && r.action !== 'high_plunge' && r.action !== 'low_plunge') continue;
        check(!r.gated, 'yanfei-seal 的 charge/plunge artifact 行不应门控：' + r.key);
      }
      // 统计对账（TL_META.stats.efp.rowPre；由生成器 8.5b 落盘）
      const rpStat = es.rowPre && typeof es.rowPre === 'object' ? es.rowPre : null;
      check(!!rpStat, 'TL_META.stats.efp.rowPre 缺失（v0.23 §7 行级门控统计）');
      const gatedRowsData = rowPreCheck.rowsData.filter((r) => r.gated);
      const gatedByAction = {};
      for (const r of gatedRowsData) gatedByAction[r.action] = (gatedByAction[r.action] || 0) + 1;
      if (rpStat) {
        check(JSON.stringify(rpStat.whitelist) === JSON.stringify([...EFP_ROW_PRE_KEYS].sort()),
          'stats.efp.rowPre.whitelist 不一致：' + JSON.stringify(rpStat.whitelist) + ' vs ' + JSON.stringify([...EFP_ROW_PRE_KEYS].sort()));
        check(rpStat.sourceRows === ownersRule.rowPreRows,
          'stats.efp.rowPre.sourceRows 不一致：' + rpStat.sourceRows + ' vs ' + ownersRule.rowPreRows);
        check(rpStat.keys === rowPreCheck.expected.size,
          'stats.efp.rowPre.keys 不一致：' + rpStat.keys + ' vs ' + rowPreCheck.expected.size);
        const entriesSum = [...rowPreCheck.expected.values()].reduce((n, v) => n + v.length, 0);
        check(rpStat.entries === entriesSum, 'stats.efp.rowPre.entries 不一致：' + rpStat.entries + ' vs ' + entriesSum);
        check(rpStat.gatedRows === gatedRowsData.length,
          'stats.efp.rowPre.gatedRows 不一致：' + rpStat.gatedRows + ' vs ' + gatedRowsData.length);
        check(deepEq(rpStat.gatedByAction, gatedByAction),
          'stats.efp.rowPre.gatedByAction 不一致：' + JSON.stringify(rpStat.gatedByAction) + ' vs ' + JSON.stringify(gatedByAction));
        check(deepEq(rpStat.deferred, ownersRule.rowPreDeferred),
          'stats.efp.rowPre.deferred 不一致：' + JSON.stringify(rpStat.deferred) + ' vs ' + JSON.stringify(ownersRule.rowPreDeferred));
      }
      ok.push('烟绯 yanfei-seal 行级 efp 门控（v0.23 §7）：门控 ' + gatedRowsData.length + ' 行（attack ' + (gatedByAction.attack || 0) +
        ' / burst ' + (gatedByAction.burst || 0) + ' / skill ' + (gatedByAction.skill || 0) + ' / charge·plunge 0）；未门控 ' +
        (rowPreCheck.rowsData.length - gatedRowsData.length) + ' 行；与 effect_owners 行级对账 mismatch ' + rowPreCheck.mism.length +
        '（源 ' + ownersRule.rowPreRows + ' 行 / 行键 ' + rowPreCheck.expected.size + '）');
      // v0.26 / Q109：opal-fire-state 改为规则驱动（数据 ef/efp 剔除；状态表与状态规则保留）。
      // 真实施加点是 tryEnterOpalFireState（citlali/skill.go:107-122）：NS 加持中 + 当前夜魂值 ≥50（C6 免门槛）+
      // 白燧未激活 → AddStatus；由 core TL_NS_VALUE_RULES['茜特菈莉'] 驱动（E +24、Q +24@115/+3@210、A1 +16）。
      {
        const opalIdx = TL_STATUS_KEYS.indexOf('opal-fire-state');
        check(opalIdx >= 0, 'opal-fire-state 状态未注册（规则驱动需要保留状态表/状态规则）');
        const rd = TL_META.stats && TL_META.stats.ruleDrivenEf;
        check(!!rd && Array.isArray(rd.omit) && rd.omit.length === RULE_DRIVEN_EF_OMIT.length,
          'TL_META.stats.ruleDrivenEf 缺失或 omit 条目数不符（v0.26/Q109）');
        let opalEfC0 = 0, opalOrEfp = 0;
        for (const a of TL_ACTIONS) {
          for (const e of (a.ef || [])) if (Array.isArray(e) && (Number(e[0]) | 0) === opalIdx) opalEfC0++;
          for (const pre of (a.efp || [])) {
            if (!pre) continue;
            if (pre.some((c) => Array.isArray(c) && c[0] === 3 && c[1] === 2 && c[2] === 50 && c[3] === 6)) opalOrEfp++;
          }
        }
        for (const omit of RULE_DRIVEN_EF_OMIT) {
          const ridx = TL_STATUS_KEYS.indexOf(omit.raw);
          if (ridx < 0) { check(false, omit.raw + ' 状态未注册（规则驱动需要保留状态表）'); continue; }
          let n = 0;
          for (const a of TL_ACTIONS) for (const e of (a.ef || [])) if (Array.isArray(e) && (Number(e[0]) | 0) === ridx) n++;
          check(n === 0, 'C0 数据 ef 仍含 ' + omit.raw + ' ' + n + ' 条（应规则驱动剔除）');
        }
        check(opalEfC0 === 0, 'C0 数据 ef 仍含 opal-fire-state ' + opalEfC0 + ' 条（v0.26/Q109 应规则驱动剔除）');
        check(opalOrEfp === 0, '数据 efp 仍含 opal 的 OR 资源前提 [3,2,50,6] ' + opalOrEfp + ' 条（应规则驱动）');
        if (rd) {
          check(!!rd.rows && rd.rows.total === (rd.rows.c0 | 0) + (rd.rows.cons | 0),
            'stats.ruleDrivenEf.rows.total ≠ c0 + cons：' + JSON.stringify(rd.rows));
          check((rd.ownersRowsExcluded | 0) === (ownersRule.ruleDrivenOmit | 0),
            'stats.ruleDrivenEf.ownersRowsExcluded 与 effect_owners 剔除行数不一致：' + rd.ownersRowsExcluded + ' vs ' + (ownersRule.ruleDrivenOmit | 0));
          // v0.43-5：omit现含citlali白燧(4)+Wanderer A4(2)+Prune窗(1)。按key逐项对账固定授权观测数，
          // 并核对生成器声明的每个omit都进入统计；不再把总数错误等同于citlali单项。
          const expectByKey = {
            'citlali::opal-fire-state': 4,
            'wanderer::wanderer-a4': 2,
            'prune::prune-skill-recast-window': 1,
          };
          const omitNames = (rd.omit || []).map((o) => String(o.gk) + '::' + String(o.raw)).sort();
          check(!!rd.byKey && sameRuleMap(rd.byKey, expectByKey)
            && JSON.stringify(omitNames) === JSON.stringify(Object.keys(expectByKey).sort())
            && rd.rows.c0 === 3 && rd.rows.cons === 4 && rd.ownersRowsExcluded === 2,
            'ruleDrivenEf 对账不符（期望 citlali4+wanderer2+prune1；c0=3/cons=4/ownersExcluded=2）：' + JSON.stringify({ byKey: rd.byKey, omit: omitNames, rows: rd.rows, owners: rd.ownersRowsExcluded }));
        }
        // 状态表 + 状态规则必须保留（白燧仍由状态规则给 maxFramesFromNS/fallback 1200；实际移除由 core 的 NS 结束/耗尽规则负责）。
        check(!!TL_STATUSES['opal-fire-state'], 'opal-fire-state 状态表条目被误删（应保留）');
        check(!!TL_STATUSES['wanderer-a4'] && TL_STATUSES['wanderer-a4'].dur === 1200,
          'wanderer-a4 状态表条目/1200f观测时长应保留（实际触发改由core概率规则）');
        check(!!TL_STATUSES['prune-skill-recast-window'] && TL_STATUSES['prune-skill-recast-window'].n === '振铃鼓舞'
          && TL_STATUSES['prune-skill-recast-window'].dur === 364 && TL_STATUSES['prune-skill-recast-window'].cat === 'E',
          'prune-skill-recast-window 状态名/364f/catE元数据应保留（剔除动作effect不删状态）');
        const ruleOpal = TL_STATUS_RULE_DATA.filter((r) => r && (r.id === 'rule-opal-fire-state' || (r.match && r.match.value === '^opal-fire-state$')));
        check(ruleOpal.length === 1 && ruleOpal[0].maxFramesFromNS === true && (ruleOpal[0].fallbackMaxFrames | 0) === 1200,
          'opal-fire-state 的 TL_STATUS_RULE_DATA 应保留 maxFramesFromNS + fallback 1200');
        // 夜魂获取登记（v0.26/Q109）：A1 已建模（+16 / 480f ICD / 队伍触发）；A4 夜魂迸发未建模须显式登记。
        const nsStat = TL_META.stats && TL_META.stats.nightSoul;
        const nsCit = nsStat && nsStat.citlali;
        check(!!nsCit && nsCit.a1 && nsCit.a1.modeled === true && (nsCit.a1.amount | 0) === 16 && (nsCit.a1.icdFrames | 0) === 480,
          'stats.nightSoul.citlali.a1 登记应为 +16 / 480f ICD / modeled');
        check(!!nsCit && nsCit.a4 && nsCit.a4.modeled === false,
          'stats.nightSoul.citlali.a4 应显式登记为未建模（引擎无 OnNightsoulBurst 事件）');
        check(!!nsStat && Array.isArray(nsStat.unmodeled) && nsStat.unmodeled.some((u) => u && u.char === '茜特菈莉' && u.talent === 'A4'),
          'stats.nightSoul.unmodeled 缺少茜特菈莉 A4 夜魂迸发未建模登记');
        ok.push('白燧规则驱动（v0.26/Q109）：数据 ef 剔除 opal-fire-state ' + (rd ? rd.rows.total : '?') + ' 行（C0 ' +
          (rd ? rd.rows.c0 : '?') + ' / 命座 ' + (rd ? rd.rows.cons : '?') + '，effect_owners 排除 ' + (ownersRule.ruleDrivenOmit | 0) +
          ' 行）；状态表/状态规则保留；core 规则：E +24、Q +24@115/+3@210、A1 队伍融/冻 +16（480f ICD、仅 NS 加持）、C6 免门槛且耗尽不删；A4 夜魂迸发未建模已登记');
      }
      ok.push('效果前提 efp（v0.22）：' + efpVariants + ' 变体 / ' + efpEntries + ' 条目 / ' + efpKeys.size + ' 状态键；命座差分 ' +
        consEfpCount + ' 条 efp 整表替换；deferred ' + es.deferred.length + ' 项（负向/资源/命座 OR 条件）');
    }
  }
  ok.push('延迟效果（Q74）：C0 ' + efLateCount + ' 条 / ' + lateKeys.size + ' 键 / ' + lateChars.size + ' 角色 / ' + lateVariants.size +
    ' 变体（人工名单 ' + lateRuleStat.manual + ' 行 + 自动新增 ' + lateRuleStat.autoOnly + ' 行 + conditional ' + lateRuleStat.cond +
    ' 行）；命座差分 ' + consLateRows + ' 条');
}

// ---------- 7b. 敌人掉球表（§4.4；monster.dm.go 的 HpDrop 反推） ----------
// gcsim DropId%10（0无/1火/2水/3草/4雷/5风/6冰/7岩）→ TL_ELEMENTS 下标
const ENEMY_GCSIM_TO_TL = [0, 2, 1, 7, 4, 5, 3, 6];
const ENEMY_TABLE_SIZE = JSON.stringify(TL_ENEMY_DROPS || {}).length;
check(TL_ENEMY_DROPS && typeof TL_ENEMY_DROPS === 'object', 'TL_ENEMY_DROPS 缺失（敌人掉球表）');
if (TL_ENEMY_DROPS && typeof TL_ENEMY_DROPS === 'object') {
  const T = TL_ENEMY_DROPS;
  check(T.v === 1, 'TL_ENEMY_DROPS.v 应为 1（实际 ' + T.v + '）');
  check(typeof T.note === 'string' && cjk(T.note), 'TL_ENEMY_DROPS.note 应为中文说明（标注“近似值”）');
  check(/近似/.test(String(T.note || '')), 'TL_ENEMY_DROPS.note 应说明这是近似值');
  check(isInt(T.n) && T.n >= 0, 'TL_ENEMY_DROPS.n 非法：' + T.n);
  check(TL_META.stats.enemyDrops === T.n, 'TL_META.stats.enemyDrops 与实际不一致：' + TL_META.stats.enemyDrops + ' vs ' + T.n);
  check(ENEMY_TABLE_SIZE < 50 * 1024, 'TL_ENEMY_DROPS 体积 ' + (ENEMY_TABLE_SIZE / 1024).toFixed(1) + 'KB 超过 50KB');
  if (T.n > 0) {
    const M = T.m || {};
    const keys = Object.keys(M);
    check(keys.length === T.n, 'TL_ENEMY_DROPS.m 条目数 ' + keys.length + ' ≠ n=' + T.n);
    // 纳入规则：只允许 slime$ / hilichurl；跳过 balloon / battlehardened / rogue / unusual
    const badKeys = keys.filter((k) => !(/slime$/.test(k) || /hilichurl/.test(k)));
    check(!badKeys.length, 'TL_ENEMY_DROPS 纳入非史莱姆/丘丘人类：' + badKeys.slice(0, 6).join('、'));
    const skipHits = keys.filter((k) => /slimeballoon$|^battlehardened|hilichurlrogue$|unusualhilichurl$/.test(k));
    check(!skipHits.length, 'TL_ENEMY_DROPS 纳入了应排除的精英/特殊候选：' + skipHits.slice(0, 6).join('、'));
    // 每种怪物的 HpDrop 条目： [hpPercent(0=击杀), count, gcsimEl]
    const byEl = new Array(8).fill(0);
    const hpCounts = new Map();
    let badDrop = '';
    let slimeN = 0, hiliN = 0, slimeSum = 0, hiliSum = 0;
    for (const k of keys) {
      const drops = M[k];
      if (!Array.isArray(drops) || !drops.length) { badDrop = k + ': 空掉落'; break; }
      const isSlime = /slime$/.test(k);
      if (isSlime) slimeN++; else hiliN++;
      let prevHp = Infinity;
      for (const d of drops) {
        if (!Array.isArray(d) || d.length !== 3) { badDrop = k + ': 条目不是 3 元组'; break; }
        const [hp, count, gel] = d;
        if (typeof hp !== 'number' || !(hp >= 0 && hp <= 1)) { badDrop = k + ': hp 非法 ' + hp; break; }
        if (!isInt(count) || count <= 0 || count > 9) { badDrop = k + ': count 非法 ' + count; break; }
        if (!isInt(gel) || gel < 0 || gel >= ENEMY_GCSIM_TO_TL.length) { badDrop = k + ': gcsimEl 非法 ' + gel; break; }
        if (hp > prevHp) { badDrop = k + ': HpDrop 未按阈值降序（含击杀掉落）'; break; }
        prevHp = hp;
        byEl[ENEMY_GCSIM_TO_TL[gel]] += count;
        hpCounts.set(hp, (hpCounts.get(hp) || 0) + 1);
        if (isSlime) slimeSum += count; else hiliSum += count;
      }
      if (badDrop) break;
      if (drops[drops.length - 1][0] !== 0) { badDrop = k + ': 最后一条应为击杀掉落（HpPercent=0）'; break; }
    }
    check(!badDrop, 'TL_ENEMY_DROPS.m 非法：' + badDrop);
    // 类别统计
    const cls = T.cls || {};
    check(cls.slime && cls.slime[0] === slimeN && Math.abs(cls.slime[1] - slimeSum / Math.max(1, slimeN)) < 1e-5,
      'TL_ENEMY_DROPS.cls.slime 与 m 不一致：' + JSON.stringify(cls.slime) + ' vs n=' + slimeN + ' 平均=' + (slimeSum / Math.max(1, slimeN)).toFixed(6));
    check(cls.hilichurl && cls.hilichurl[0] === hiliN && Math.abs(cls.hilichurl[1] - hiliSum / Math.max(1, hiliN)) < 1e-5,
      'TL_ENEMY_DROPS.cls.hilichurl 与 m 不一致：' + JSON.stringify(cls.hilichurl) + ' vs n=' + hiliN);
    check(slimeN + hiliN === T.n, 'TL_ENEMY_DROPS 类别计数之和 ' + (slimeN + hiliN) + ' ≠ n=' + T.n);
    // perKill：每个元素期望 = 全部掉落数量 / 怪物数；只列 >0 的元素
    const expEl = [];
    for (let e = 0; e < 8; e++) if (byEl[e] > 0) expEl.push([byEl[e] / T.n, e]);
    const pk = T.perKill;
    check(Array.isArray(pk) && pk.length === expEl.length, 'TL_ENEMY_DROPS.perKill 行数 ' + (pk && pk.length) + ' ≠ ' + expEl.length);
    let pkBad = '';
    if (Array.isArray(pk)) {
      for (let i = 0; i < Math.max(pk.length, expEl.length); i++) {
        const a = pk[i], b = expEl[i];
        if (!a || !b) { pkBad = '第 ' + i + ' 行缺失'; break; }
        if (!Array.isArray(a) || a.length !== 2 || typeof a[0] !== 'number' || !isInt(a[1])) { pkBad = '第 ' + i + ' 行结构非法'; break; }
        if (a[1] < 0 || a[1] >= 8) { pkBad = '第 ' + i + ' 行元素下标非法 ' + a[1]; break; }
        if (Math.abs(a[0] - b[0]) > 1e-5) { pkBad = '第 ' + i + ' 行 ' + TL_ELEMENTS[a[1]] + ' 期望 ' + a[0] + ' ≠ 重算 ' + b[0]; break; }
        if (a[0] <= 0) { pkBad = '第 ' + i + ' 行期望应为正数'; break; }
      }
    }
    check(!pkBad, 'TL_ENEMY_DROPS.perKill 非法：' + pkBad);
    const totalCalc = expEl.reduce((s, r) => s + r[0], 0);
    check(Math.abs(T.total - totalCalc) < 1e-5, 'TL_ENEMY_DROPS.total ' + T.total + ' ≠ 重算 ' + totalCalc);
    check(T.total > 1 && T.total <= 9, 'TL_ENEMY_DROPS.total 应在 (1,9]（实际 ' + T.total + '）');
    // 阈值语义：按 HpPercent 分组计数，必须与 m 一致；含 0（击杀掉落）
    const thCalc = [...hpCounts.entries()].sort((a, b) => b[0] - a[0]).map(([hp, c]) => [hp, c]);
    check(deepEq(T.th, thCalc), 'TL_ENEMY_DROPS.th 与 m 重算不一致：' + JSON.stringify(T.th) + ' vs ' + JSON.stringify(thCalc));
    check(Array.isArray(T.th) && T.th.some((r) => r[0] === 0), 'TL_ENEMY_DROPS.th 缺少击杀掉落（HpPercent=0）');
    // T2（无色粒子端到端）：丘丘人给 physical(0)，必须出现在 perKill 里
    check(T.perKill.some((r) => r[1] === 0 && r[0] > 0), 'TL_ENEMY_DROPS 缺少无色(physical=0)掉球，T2 端到端仍不可达');
    // 元素覆盖：史莱姆应至少覆盖 7 种元素中的 6 种
    const slimeEls = new Set();
    for (const k of keys) if (/slime$/.test(k)) for (const d of M[k]) slimeEls.add(ENEMY_GCSIM_TO_TL[d[2]]);
    check(slimeEls.size >= 6, 'TL_ENEMY_DROPS 史莱姆元素覆盖只有 ' + slimeEls.size + ' 种（应 ≥6）');
    ok.push('敌人掉球表：' + T.n + ' 种怪物（史莱姆 ' + slimeN + ' / 丘丘人 ' + hiliN +
      '），每击杀期望 ' + T.total + ' 颗，元素 ' + T.perKill.map((r) => TL_ELEMENTS[r[1]] + ' ' + r[0]).join(' / ') +
      '；跳过 ' + JSON.stringify(T.skip || {}) + '；表体积 ' + (ENEMY_TABLE_SIZE / 1024).toFixed(1) + 'KB');
  } else {
    warn('敌人掉球表为空（n=0）：请确认 monster.dm.go 数据源存在，否则引擎会禁用敌人掉球');
  }
}

// ---------- 8. 运行时文件不得含绝对路径（TL_META.sources 除外） ----------
const absPathHits = (dataCode.match(/[A-Za-z]:[\\/]/g) || []).length;
if (absPathHits > 2) fail('data_timeline.js 里出现 ' + absPathHits + ' 处盘符路径（只允许 TL_META.sources 的 2 处）');
if (dataCode.includes('\\JsonAutoFightReserch')) fail('data_timeline.js 含未规范化的绝对路径反斜杠');

// ---------- 9. 体积 ----------
if (size > 2 * 1024 * 1024) fail('data_timeline.js 体积 ' + (size / 1024 / 1024).toFixed(2) + 'MB 超过 2MB 上限');
else if (size > 1.6 * 1024 * 1024) warn('data_timeline.js 体积 ' + (size / 1024).toFixed(1) + 'KB 超过 1.6MB 目标');
ok.push('体积 ' + (size / 1024).toFixed(1) + 'KB（上限 1.6MB 目标 / 2MB 硬上限）');

// ---------- 9b. Q54/Q56 复核表（生成物）存在性 / 行数 / 结构 / 与 TL_META 统计对账 ----------
// 读取 tools/review_tables/（由 gen_timeline_data.mjs 生成）；`--no-review` 会跳过生成（此时期望保留旧表，只警告不失败）。
{
const REVIEW_MD = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果名复核表.md');
const REVIEW_CSV = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果名复核表.csv');
  const expectRows = TL_STATUS_KEYS.length;
  const REVIEW_CONCLUSIONS = new Set([
    '✅严格', '🟡英文对照', '🟡放宽', '🟡弱证据', '✅近邻容差', '✅类别名', '✅C命座名', '✅天赋名（通用持续时间）',
    '✅天赋名（E/Q 无时间词条）', '⚠️回退天赋名', '⚠️回退角色名', '⬛转其他（不显示）', '⛔绝对离谱',
    '·无需复核（∞/0 时长）', '·内置冷却',
    // 状态键硬证据（a1/a4 强证据 / 键名·英文正文）
    '✅状态键 a1/a4（强证据）', '✅英文正文·键名',
    // v0.18 用户复核确认覆盖表（tools/timeline_name_overrides.json）
    '✅（用户复核确认）', '⚠️新增数据待复核（用户确认）',
  ]);
  const parseCsvLine = (s) => {
    const out = [];
    let cur = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
        else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  let hasCsv = false, hasMd = false;
  if (fs.existsSync(REVIEW_CSV)) {
    hasCsv = true;
    const raw = fs.readFileSync(REVIEW_CSV, 'utf8');
    check(raw.charCodeAt(0) === 0xFEFF, '复核表 CSV 缺少 UTF-8 BOM（Excel 打开中文会乱码）');
    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.length);
    check(lines.length === expectRows + 1,
      '复核表 CSV 行数应为「状态数 + 表头」：' + lines.length + ' vs ' + (expectRows + 1) + '（每状态一行）');
    const head = parseCsvLine(lines[0] || '');
    for (const col of ['角色', '状态键', '分类', '分类依据', '名称', '名称来源', '英文·键名对照', '出现动作', '文本候选', '结论']) {
      check(head.includes(col), '复核表 CSV 表头缺少列：' + col + '（实际：' + head.join('|') + '）');
    }
    const idx = Object.fromEntries(head.map((h, i) => [h, i]));
    const conclCount = new Map();
    let keyConflictCount = 0, dualCount = 0, enCount = 0, genericCount = 0;
    let hardKeyBasisCount = 0, enBasisCount = 0, dualBasisCount = 0;
    let otherCount = 0, noReviewCount = 0, talentNoTimeCount = 0, userConfirmedCount = 0, userPendingCount = 0, genericSourceCount = 0;
    let a1a4ConclCount = 0, keyDescConclCount = 0;
    let badRow = '';
    for (const line of lines.slice(1)) {
      const cells = parseCsvLine(line);
      if (cells.length !== head.length) { badRow = '列数 ' + cells.length + ' ≠ ' + head.length + '：' + line.slice(0, 80); break; }
      const concl = cells[idx['结论']];
      if (!REVIEW_CONCLUSIONS.has(concl)) { badRow = '未知结论「' + concl + '」：' + cells[idx['状态键']]; break; }
      conclCount.set(concl, (conclCount.get(concl) || 0) + 1);
      if (cells[idx['重点复核']] === '1' && !/🟡|⚠️/.test(concl)) { badRow = '重点复核标记与结论不符：' + cells[idx['状态键']]; break; }
      if (cells[idx['键名冲突']] === '1') keyConflictCount++;
      if (/（双E\/Q词条）/.test(cells[idx['名称来源']])) dualCount++;
      if (concl === '🟡英文对照') enCount++;
      if (concl === '✅天赋名（通用持续时间）') genericCount++;
      if (concl === '⬛转其他（不显示）') otherCount++;
      if (concl === '·无需复核（∞/0 时长）') noReviewCount++;
      if (concl === '✅天赋名（E/Q 无时间词条）') talentNoTimeCount++;
      if (concl === '✅（用户复核确认）') userConfirmedCount++;
      if (concl === '⚠️新增数据待复核（用户确认）') userPendingCount++;
      if (concl === '✅状态键 a1/a4（强证据）') a1a4ConclCount++;
      if (concl === '✅英文正文·键名') keyDescConclCount++;
      // 通用持续时间行按“名称来源”统计：∞/0 时长行的结论被规则6 覆盖，但名称来源仍是通用持续时间（与 stats 对账口径一致）
      if (/^天赋名（通用持续时间）/.test(cells[idx['名称来源']] || '')) genericSourceCount++;
      // v0.18 规则6 兜底：无需复核行的数据时长必须是 0 帧或 infinite（展示口径不变）
      if (concl === '·无需复核（∞/0 时长）') {
        const durF = Number(cells[idx['数据帧']]);
        if (!(durF === 0 || cells[idx['无限']] === '1')) { badRow = '无需复核行的数据时长非 0/∞：' + cells[idx['状态键']]; break; }
      }
      const basis = cells[idx['分类依据']] || '';
      if (basis === '状态键 e·q') hardKeyBasisCount++;
      else if (/^英文对照/.test(basis)) enBasisCount++;
      else if (basis === '双E/Q词条') dualBasisCount++;
    }
    check(!badRow, '复核表 CSV 行结构非法：' + badRow);
    // 与 TL_META.stats.statusNaming 的 v0.14/v0.18 统计对账（复核表是生成物，数量必须一致）
    const naming = TL_META.stats.statusNaming || {};
    check(enCount === naming.display.enMatch, '复核表 🟡英文对照 行数（' + enCount + '）≠ stats.display.enMatch（' + naming.display.enMatch + '，机制命中 ' + naming.enMatch + '）');
    check(genericSourceCount === naming.display.genericDuration, '复核表 通用持续时间 行数（' + genericSourceCount + '）≠ stats.display.genericDuration（' + naming.display.genericDuration + '，机制 ' + naming.genericDuration + '）');
    check(dualCount === naming.dualCombat, '复核表 双E/Q词条 行数（' + dualCount + '）≠ stats.dualCombat（' + naming.dualCombat + '）');
    check(keyConflictCount === naming.keyConflict, '复核表 键名冲突 行数（' + keyConflictCount + '）≠ stats.keyConflict（' + naming.keyConflict + '）');
    // v0.18：规则1/5/6 对账
    check(otherCount === naming.display.convertedOther, '复核表 ⬛转其他 行数（' + otherCount + '）≠ stats.display.convertedOther（' + naming.display.convertedOther + '，机制 ' + naming.convertedOther + '）');
    check(noReviewCount === naming.noReview, '复核表 无需复核 行数（' + noReviewCount + '）≠ stats.noReview（' + naming.noReview + '）');
    check(talentNoTimeCount === naming.display.rule1TalentNoTime,
      '复核表 天赋名（E/Q 无时间词条）行数（' + talentNoTimeCount + '）≠ stats.display.rule1TalentNoTime（' + naming.display.rule1TalentNoTime + '，机制 ' + (naming.rule1 || {}).talentNoTime + '）');
    check(userConfirmedCount === naming.userConfirmed,
      '复核表 用户复核确认 行数（' + userConfirmedCount + '）≠ stats.userConfirmed（' + naming.userConfirmed + '）');
    check(userPendingCount === naming.userPending,
      '复核表 新增数据待复核 行数（' + userPendingCount + '）≠ stats.userPending（' + naming.userPending + '）');
    // 用户第四轮复核：状态键硬证据结论行数与显示口径统计对账（a1/a4 强证据 / 键名·英文正文）
    check(a1a4ConclCount === naming.display.a1a4,
      '复核表 ✅状态键 a1/a4（强证据）行数（' + a1a4ConclCount + '）≠ stats.display.a1a4（' + naming.display.a1a4 + '）');
    check(keyDescConclCount === naming.display.keyDesc,
      '复核表 ✅英文正文·键名 行数（' + keyDescConclCount + '）≠ stats.display.keyDesc（' + naming.display.keyDesc + '）');
    // v0.18 覆盖表自检：tools/timeline_name_overrides.json 的每条都必须在数据里命中且最终 TL_STATUSES 与覆盖一致
    //（数据源未包含该状态键时给 warning，避免“提取数据尚未落地”时误报失败；标 optional 的条目（aether/lumine 镜像）允许未命中）
    {
      const OV_PATH = path.join(ROOT, 'tools', 'timeline_name_overrides.json');
      check(fs.existsSync(OV_PATH), '覆盖表 tools/timeline_name_overrides.json 缺失');
      if (fs.existsSync(OV_PATH)) {
        let ov = null;
        try { ov = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')); } catch (e) { fail('覆盖表 JSON 解析失败：' + e.message); }
        check(ov && Array.isArray(ov.entries), '覆盖表缺少 entries 数组');
        const keyByPair = new Map();
        for (const k of TL_STATUS_KEYS) {
          const m = k.match(/^(.*)::(.*)$/);
          keyByPair.set(k, k);
          if (m) keyByPair.set(m[2], k);
        }
        const unresolved = [];
        for (const e of (ov && ov.entries) || []) {
          if (!e || !e.gk || !e.raw) continue;
          const hit = TL_STATUSES[e.gk + '::' + e.raw] ? e.gk + '::' + e.raw : (TL_STATUSES[e.raw] ? e.raw : keyByPair.get(String(e.raw)));
          if (!hit || !TL_STATUSES[hit]) { unresolved.push(e.gk + '::' + e.raw); continue; }
          const st = TL_STATUSES[hit];
          if (!st) { unresolved.push(e.gk + '::' + e.raw + '（TL_STATUSES 缺失）'); continue; }
          if (e.cat) check(st.cat === e.cat, '覆盖表 ' + e.gk + '::' + e.raw + ' 分类与数据不一致：' + st.cat + ' vs ' + e.cat);
          if (e.name) check(st.n === e.name, '覆盖表 ' + e.gk + '::' + e.raw + ' 名称与数据不一致：' + st.n + ' vs ' + e.name);
        }
        if (unresolved.length) warn('覆盖表有 ' + unresolved.length + ' 条未命中的数据状态键（数据源可能尚未包含）：' + unresolved.join('、'));
        else ok.push('覆盖表 tools/timeline_name_overrides.json：' + ((ov && ov.entries) || []).length + ' 条全部命中且分类/名称与数据一致');
      }
    }
    // v0.14 收尾：分类依据列与分类变化统计对账（英文字段优先反映最终来源）
    const ccb = naming.catChangeBreakdown || {};
    check(enBasisCount === naming.enMatch, '复核表 分类依据=英文对照 行数（' + enBasisCount + '）≠ stats.enMatch（' + naming.enMatch + '）');
    check(dualBasisCount === naming.dualCombat, '复核表 分类依据=双E/Q词条 行数（' + dualBasisCount + '）≠ stats.dualCombat（' + naming.dualCombat + '）');
    check(hardKeyBasisCount === ccb.hardKey, '复核表 分类依据=状态键 e·q 行数（' + hardKeyBasisCount + '）≠ stats.catChangeBreakdown.hardKey（' + ccb.hardKey + '）');
    ok.push('复核表 CSV：' + expectRows + ' 行，结论集/列结构/重点复核标记通过；与 TL_META 对账一致（英文对照 ' + enCount +
      ' / 通用持续时间 ' + genericCount + ' / 双E/Q ' + dualCount + ' / 键名冲突 ' + keyConflictCount +
      ' / 转其他 ' + otherCount + ' / 无需复核 ' + noReviewCount + ' / 类E-Q无时间词条 ' + talentNoTimeCount +
      ' / 分类变化 ' + (naming.catChangeTotal || 0) + '，分类依据列对账通过）');
  } else {
    warn('复核表 CSV 未生成（node tools/gen_timeline_data.mjs 默认会生成；--no-review 会跳过）');
  }
  if (fs.existsSync(REVIEW_MD)) {
    hasMd = true;
    const md = fs.readFileSync(REVIEW_MD, 'utf8');
    if (!/^\| 角色 \| 状态键 \|/m.test(md)) fail('复核表 MD 缺少逐条复核表表头（角色/状态键/…）');
    const tableRows = md.split(/\r?\n/).filter((l) => /^\| .+\|$/.test(l) && !/^\| (角色|---)/.test(l));
    check(tableRows.length === expectRows, '复核表 MD 数据行数应为状态数：' + tableRows.length + ' vs ' + expectRows);
    // v0.14 收尾：汇总区“分类变化”行 + 各清单小节标题必须带实测条数
    const namingMd = TL_META.stats.statusNaming || {};
    const ccbMd = namingMd.catChangeBreakdown || {};
    check(md.includes('- 分类变化：**' + namingMd.catChangeTotal + ' 条**'),
      '复核表 MD 汇总缺少“分类变化”行或条数与 stats 不一致（应为 ' + namingMd.catChangeTotal + ' 条）');
    check(md.includes('（状态键 e/q 硬分类 ' + ccbMd.hardKey + ' / 双 E/Q 词条 ' + ccbMd.dual + ' / 英文对照改挂 ' + ccbMd.en + '）'),
      '复核表 MD 分类变化分项与 stats.catChangeBreakdown 不一致');
    const SECTION_RES = [
      /^## 需要重点复核清单（\d+ 条）/m,
      /^## 绝对离谱清单（\d+ 条）/m,
      /^## 英文对照消歧记录（\d+ 条）/m,
      /^## 双 E\/Q 词条按标签挂载判分类（\d+ 条）/m,
      /^## a1\/a4 状态键强证据清单（\d+ 条）/m,
      /^## C1–C6 扩展扫描命中清单（\d+ 条）/m,
      /^## 状态键 token · 天赋英文正文（\d+ 条）/m,
      /^## 键名提示与分类不符（待复核，\d+ 条）/m,
      // v0.18 用户人工复核口径：规则1/2/4/5/6 专节（每条都要带实测条数）
      /^## 召唤物\/岩造物（纯数字状态键）裁决清单（\d+ 条，规则1）/m,
      /^## 近邻容差采信清单（\d+ 条，规则2）/m,
      /^## 转「其他」（不显示）清单（\d+ 条）/m,
      /^## A\+B 合成时长例外（\d+ 条，规则4）/m,
      /^## 无需复核（0 或 ∞ 时长，\d+ 条，规则6）/m,
      // v0.18 用户复核确认覆盖表专节
      /^## 用户复核确认（\d+ 条）/m,
      /^## 新增数据待复核（\d+ 条）/m,
    ];
    for (const re of SECTION_RES) {
      check(re.test(md), '复核表 MD 清单小节标题缺少“（N 条）”或标题被改动：' + re);
    }
    for (const sec of ['英文对照消歧记录', '键名提示与分类不符', '需要重点复核清单', '绝对离谱清单',
      '召唤物/岩造物（纯数字状态键）裁决清单', '近邻容差采信清单', '转「其他」（不显示）清单',
      'A+B 合成时长例外', '无需复核（0 或 ∞ 时长', '用户复核确认', '新增数据待复核']) {
      check(md.includes(sec), '复核表 MD 缺少小节：' + sec);
    }
    // v0.18：用户复核确认/待复核专节条数与 stats 对账
    const mdUser = (md.match(/\n## 用户复核确认（(\d+) 条/m) || [])[1];
    check(Number(mdUser) === namingMd.userConfirmed,
      '复核表 MD 用户复核确认条数（' + mdUser + '）≠ stats.userConfirmed（' + namingMd.userConfirmed + '）');
    const mdPending = (md.match(/\n## 新增数据待复核（(\d+) 条/m) || [])[1];
    check(Number(mdPending) === namingMd.userPending,
      '复核表 MD 新增数据待复核条数（' + mdPending + '）≠ stats.userPending（' + namingMd.userPending + '）');
    // v0.18：规则1/规则5 专节条数与 stats 对账
    const mdOther = (md.match(/\n## 转「其他」（不显示）清单（(\d+) 条）/m) || [])[1];
    check(Number(mdOther) === namingMd.display.convertedOther,
      '复核表 MD 转「其他」清单条数（' + mdOther + '）≠ stats.display.convertedOther（' + namingMd.display.convertedOther + '）');
    const mdRule1 = (md.match(/\n## 召唤物\/岩造物（纯数字状态键）裁决清单（(\d+) 条，规则1）/m) || [])[1];
    check(Number(mdRule1) === (namingMd.rule1 || {}).noTime + (namingMd.rule1 || {}).timeNamed + (namingMd.rule1 || {}).kindName +
      (namingMd.rule1 || {}).talentNoTime + (namingMd.rule1 || {}).genericStrict,
      '复核表 MD 规则1 清单条数（' + mdRule1 + '）≠ stats.rule1 分项之和');
    // 用户第四轮复核：状态键硬证据三个清单的小节条数与 stats.keyEvidence 对账
    const mdA1A4 = (md.match(/\n## a1\/a4 状态键强证据清单（(\d+) 条）/m) || [])[1];
    check(Number(mdA1A4) === (namingMd.keyEvidence || {}).a1a4,
      '复核表 MD a1/a4 强证据清单条数（' + mdA1A4 + '）≠ stats.keyEvidence.a1a4（' + (namingMd.keyEvidence || {}).a1a4 + '）');
    const mdCScan = (md.match(/\n## C1–C6 扩展扫描命中清单（(\d+) 条）/m) || [])[1];
    check(Number(mdCScan) === (namingMd.keyEvidence || {}).cScanExtended,
      '复核表 MD C1–C6 扩展扫描清单条数（' + mdCScan + '）≠ stats.keyEvidence.cScanExtended（' + (namingMd.keyEvidence || {}).cScanExtended + '）');
    const mdKeyDesc = (md.match(/\n## 状态键 token · 天赋英文正文（(\d+) 条）/m) || [])[1];
    check(Number(mdKeyDesc) === (namingMd.keyEvidence || {}).keyDesc,
      '复核表 MD 状态键 token·英文正文清单条数（' + mdKeyDesc + '）≠ stats.keyEvidence.keyDesc（' + (namingMd.keyEvidence || {}).keyDesc + '）');
  } else {
    warn('复核表 MD 未生成（--no-review 会跳过）');
  }
  if (hasCsv && hasMd) ok.push('复核表：md + csv 各 ' + expectRows + ' 行（= 状态数）；UTF-8 BOM、表头列、结论集与小节结构通过');
}

// ---------- 9c. v0.15 效果自身 hitmark（TL_FXHITS）与复核表 ----------
// 校验：常量结构（key 必须在 TL_STATUS_KEYS / 条目字段 / 升序 tick / 同键无完全重复）、
// 条目数·状态键数与 TL_META.stats.fxHitmarks 对账、复核表存在且 128 行（= 源数据条数）/ 表头列结构 /
// 接入与原因分布与 stats 对账。
{
  const FX_MODELS = ['periodic', 'on_trigger', 'single'];
  const FX_REFS = ['status_start', 'trigger_action_start', 'trigger_hit', 'action_start'];
  const FX_ATTACH_REFS = new Set(FX_REFS);
  // v0.25：action_start / trigger_hit 白名单（tools/timeline_fx_triggers.json）
  const FX_ACTIONS = ['attack', 'aim', 'charge', 'skill', 'burst', 'low_plunge', 'high_plunge'];
  const FX_G = ['on_normal_attack', 'on_aim', 'on_charge', 'on_skill', 'on_burst', 'on_hit', 'on_plunge'];
  // 旧基线（v0.24 及之前已接入的 62 条 / 53 键；v0.25 只做加法，旧条目必须原样保留）
  const FX_BASE = {
    attachedEntries: 62, attachedStatusKeys: 53,
    attachedByRef: { status_start: 59, trigger_action_start: 3 },
    skipped: { unmappedStatus: 2, duplicate: 3 },   // 1 status_start + 1 trigger_action_start 未映射；3 条 aether/lumine 镜像去重
  };
  const FX_REASON_LABEL = {
    reactionPending: 'trigger_hit 为 on_reaction（待 Q92 Reaction 事件）',
    triggerNiUnknown: 'action_start 连段号/触发动作不可确定',
    notWhitelisted: '白名单未纳入（触发 ICD / 触发条件 / 归类歧义待复核）',
    unmappedStatus: '状态键解析不到',
    unmappedChar: '角色无编辑器条目',
    duplicate: '重复条目（同签名 / aether·lumine 镜像）',
    invalidRef: '参考系无法识别',
    invalidModel: '模型字段非法',
    invalidTicks: 'tick 偏移字段缺失',
    whitelistMismatch: '白名单与源数据对账不一致',
  };
  const fxGkOf = (charKey) => {
    const m = String(charKey || '').match(/^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/);
    return m ? 'lumine' + m[2] : String(charKey || '');
  };
  const fxKeyOf = (gk, owner, ability) => String(gk) + '|' +
    String((owner && (owner.status_key || owner.raw_key)) || '') + '|' + String(ability || '');
  const fxNormalIndexOf = (e, trigAction) => {
    if (String(trigAction || '') !== 'attack') return 0;
    const ns = [];
    for (const k of Object.keys((e && e.trigger_queue_offsets) || {})) {
      const m = /^Normal\s+(\d+)$/.exec(k);
      if (m) ns.push(Number(m[1]));
    }
    return ns.length === 1 ? ns[0] + 1 : null;
  };
  const FX_EXPECT_TOTAL = 128;   // gcsim-extract/data/effect_hitmarks.json 当前条数（README-effect-hitmarks.md §3）
  const fxStat = TL_META.stats && TL_META.stats.fxHitmarks;
  check(fxStat && typeof fxStat === 'object', 'TL_META.stats.fxHitmarks 缺失（v0.15 效果自身 hitmark 统计）');
  check(TL_FXHITS && typeof TL_FXHITS === 'object' && !Array.isArray(TL_FXHITS), 'TL_FXHITS 缺失或不是对象');
  let fxEntries = 0;
  const fxKeys = Object.keys(TL_FXHITS || {});
  for (const key of fxKeys) {
    if (!statusKeySet.has(key)) fail('TL_FXHITS 的状态键不在 TL_STATUS_KEYS：' + key);
    const list = TL_FXHITS[key];
    if (!Array.isArray(list) || !list.length) { fail('TL_FXHITS[' + key + '] 不是非空数组'); continue; }
    const sigs = new Set();
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const at = 'TL_FXHITS[' + key + '][' + i + ']';
      if (!e || typeof e !== 'object' || Array.isArray(e)) { fail(at + ' 不是对象'); continue; }
      if (!FX_MODELS.includes(e.m)) fail(at + '.m 非法：' + e.m);
      if (!FX_ATTACH_REFS.has(e.r)) fail(at + '.r 非法（只允许 status_start / trigger_action_start / trigger_hit / action_start）：' + e.r);
      if (!Array.isArray(e.t)) fail(at + '.t 不是数组：' + JSON.stringify(e.t));
      else {
        let prev = -1;
        for (const v of e.t) {
          if (!isInt(v) || v < 0) fail(at + '.t 含非法帧（应为非负整数）：' + JSON.stringify(v));
          else if (v < prev) fail(at + '.t 非升序：' + JSON.stringify(e.t));
          if (isInt(v) && v >= 0) prev = v;
        }
      }
      if (!(e.i === null || (typeof e.i === 'number' && Number.isFinite(e.i) && e.i > 0))) {
        fail(at + '.i 应为 null 或正数：' + JSON.stringify(e.i));
      }
      if (typeof e.a !== 'string') fail(at + '.a 不是字符串：' + typeof e.a);
      if (e.r === 'trigger_action_start' && !e.a) fail(at + '：trigger_action_start 条目缺少触发动作族 a');
      if (e.r === 'action_start') {
        // v0.25：动作起点参考系：a=动作族；n=连段号（仅 attack 有意义，0=不区分）；h=hold 档偏移（可选，h[0]=t）
        if (!FX_ACTIONS.includes(e.a)) fail(at + '：action_start 的 a 非法（应为动作族）：' + e.a);
        if (!(isInt(e.n) && e.n >= 0 && e.n <= 5)) fail(at + '：action_start 缺少合法连段号 n（0..5）：' + JSON.stringify(e.n));
        else if (e.a !== 'attack' && e.n !== 0) fail(at + '：非普攻 action_start 的 n 应为 0（不区分）：' + e.n);
        if (e.g !== undefined) fail(at + '：action_start 不应带 g（触发族只用于 trigger_hit）');
        if (e.h !== undefined) {
          if (!Array.isArray(e.h) || e.h.length < 1 || e.h.length > 3) fail(at + '.h 应为 1..3 个 hold 档偏移数组：' + JSON.stringify(e.h));
          else {
            for (const arr of e.h) {
              if (!Array.isArray(arr) || !arr.length || !arr.every((v, k) => isInt(v) && v >= 0 && (k === 0 || v > arr[k - 1]))) {
                fail(at + '.h 含非法/非严格升序偏移：' + JSON.stringify(arr));
              }
            }
            if (JSON.stringify(e.h[0]) !== JSON.stringify(e.t)) fail(at + '：h[0] 必须等于 t（tap 档）');
          }
        }
      } else if (e.r === 'trigger_hit') {
        // v0.25：触发命中参考系：g=触发族；a=触发动作族（文档/查询用）
        if (!FX_G.includes(e.g)) fail(at + '：trigger_hit 缺少合法触发族 g（' + FX_G.join('/') + '）：' + JSON.stringify(e.g));
        if (!FX_ACTIONS.includes(e.a)) fail(at + '：trigger_hit 的 a 非法（应为触发动作族）：' + e.a);
        if (e.n !== undefined) fail(at + '：trigger_hit 不应带 n（连段号只用于 action_start）');
        if (e.h !== undefined) fail(at + '：trigger_hit 不应带 h');
        if (e.m !== 'on_trigger' && e.m !== 'single') fail(at + '：trigger_hit 的 m 应为 on_trigger / single：' + e.m);
      } else {
        if (e.n !== undefined) fail(at + '：' + e.r + ' 不应带 n');
        if (e.g !== undefined) fail(at + '：' + e.r + ' 不应带 g');
        if (e.h !== undefined) fail(at + '：' + e.r + ' 不应带 h');
      }
      const sig = JSON.stringify([e.m, e.r, e.t, e.i, e.a, e.r === 'action_start' ? e.n : '', e.r === 'trigger_hit' ? e.g : '', e.h || null]);
      if (sigs.has(sig)) fail('TL_FXHITS[' + key + '] 内有完全重复条目（应已按 (m,r,t,i,a,n,g,h) 去重）');
      else sigs.add(sig);
      fxEntries++;
    }
  }
  if (fxStat && typeof fxStat === 'object') {
    for (const k of ['total', 'mappedEntries', 'mappedStatusKeys', 'attachedEntries', 'attachedStatusKeys']) {
      check(Number.isInteger(fxStat[k]) && fxStat[k] >= 0, 'TL_META.stats.fxHitmarks.' + k + ' 非法：' + fxStat[k]);
    }
    check(typeof fxStat.source === 'string' && fxStat.source.length > 0,
      'TL_META.stats.fxHitmarks.source 缺失或为空（应为数据文件相对路径）');
    check(fxStat.source.includes('effect_hitmarks.json'), 'TL_META.stats.fxHitmarks.source 未指向 effect_hitmarks.json：' + fxStat.source);
    check(typeof fxStat.available === 'boolean', 'TL_META.stats.fxHitmarks.available 不是布尔');
    check(typeof fxStat.note === 'string' && cjk(fxStat.note), 'TL_META.stats.fxHitmarks.note 缺失或不是中文说明');
    const modelDist = fxStat.models && typeof fxStat.models === 'object' ? fxStat.models : null;
    check(!!modelDist, 'TL_META.stats.fxHitmarks.models 缺失');
    if (modelDist) {
      for (const m of FX_MODELS) check(Number.isInteger(modelDist[m]) && modelDist[m] >= 0, 'fxHitmarks.models.' + m + ' 非法');
      const sum = Object.values(modelDist).reduce((n, v) => n + (Number(v) || 0), 0);
      check(sum === fxStat.total, 'fxHitmarks.models 之和（' + sum + '）≠ total（' + fxStat.total + '）');
    }
    const refDist = fxStat.references && typeof fxStat.references === 'object' ? fxStat.references : null;
    check(!!refDist, 'TL_META.stats.fxHitmarks.references 缺失');
    if (refDist) {
      for (const r of ['status_start', 'trigger_action_start', 'trigger_hit', 'action_start']) {
        check(Number.isInteger(refDist[r]) && refDist[r] >= 0, 'fxHitmarks.references.' + r + ' 非法');
      }
      const sum = Object.values(refDist).reduce((n, v) => n + (Number(v) || 0), 0);
      check(sum === fxStat.total, 'fxHitmarks.references 之和（' + sum + '）≠ total（' + fxStat.total + '）');
    }
    const skipped = fxStat.skipped && typeof fxStat.skipped === 'object' ? fxStat.skipped : null;
    check(!!skipped, 'TL_META.stats.fxHitmarks.skipped 缺失');
    let abr = null;       // fxStat.attachedByRef（跨 skipped/available 分支使用）
    let wlStat = null;    // fxStat.whitelist
    if (skipped) {
      for (const k of Object.keys(skipped)) check(Number.isInteger(skipped[k]) && skipped[k] >= 0, 'fxHitmarks.skipped.' + k + ' 非法');
      const skipSum = Object.values(skipped).reduce((n, v) => n + (Number(v) || 0), 0);
      check(fxStat.attachedEntries + skipSum === fxStat.total,
        'fxHitmarks 对账失败：attachedEntries（' + fxStat.attachedEntries + '）+ skipped 之和（' + skipSum +
        '）≠ total（' + fxStat.total + '）');
      check(fxStat.mappedEntries <= fxStat.total, 'fxHitmarks.mappedEntries 超过 total');
      // v0.25：skipped 原因口径切换（旧 triggerHit/actionStart 退役；on_reaction/连段号/白名单未纳入）
      for (const k of ['reactionPending', 'triggerNiUnknown', 'notWhitelisted']) {
        check(Number.isInteger(skipped[k]) && skipped[k] >= 0, 'fxHitmarks.skipped.' + k + ' 缺失或非法（v0.25 新口径）：' + skipped[k]);
      }
      check(skipped.triggerHit === undefined && skipped.actionStart === undefined,
        'fxHitmarks.skipped 仍含已退役的 triggerHit / actionStart 口径（v0.25 应改为 reactionPending/triggerNiUnknown/notWhitelisted）');
      abr = fxStat.attachedByRef && typeof fxStat.attachedByRef === 'object' ? fxStat.attachedByRef : null;
      check(!!abr, 'TL_META.stats.fxHitmarks.attachedByRef 缺失（v0.25 按参考系接入数）');
      if (abr) {
        for (const r of FX_REFS) check(Number.isInteger(abr[r]) && abr[r] >= 0, 'fxHitmarks.attachedByRef.' + r + ' 非法：' + abr[r]);
        const sum = FX_REFS.reduce((n, r) => n + (Number(abr[r]) || 0), 0);
        check(sum === fxStat.attachedEntries, 'fxHitmarks.attachedByRef 之和（' + sum + '）≠ attachedEntries（' + fxStat.attachedEntries + '）');
      }
      wlStat = fxStat.whitelist && typeof fxStat.whitelist === 'object' ? fxStat.whitelist : null;
      check(!!wlStat, 'TL_META.stats.fxHitmarks.whitelist 缺失（v0.25 白名单接入统计）');
      if (wlStat) {
        check(typeof wlStat.source === 'string' && wlStat.source.includes('timeline_fx_triggers.json'),
          'fxHitmarks.whitelist.source 未指向 timeline_fx_triggers.json：' + wlStat.source);
        for (const k of ['entries', 'excluded', 'mismatch']) {
          check(Number.isInteger(wlStat[k]) && wlStat[k] >= 0, 'fxHitmarks.whitelist.' + k + ' 非法：' + wlStat[k]);
        }
        check(wlStat.mismatch === (skipped.whitelistMismatch || 0),
          'fxHitmarks.whitelist.mismatch（' + wlStat.mismatch + '）≠ skipped.whitelistMismatch（' + (skipped.whitelistMismatch || 0) + '）');
        check(wlStat.mismatch === 0, '白名单与源数据对账 mismatch 应为 0：' + wlStat.mismatch);
      }
    }
    if (!fxStat.available) {
      warn('效果自身 hitmark 数据不可用（TL_FXHITS 为空；gen 已打印警告），跳过文件对账');
      check(fxKeys.length === 0 && fxEntries === 0, 'fxHitmarks.available=false 但 TL_FXHITS 非空');
    } else {
      check(fxStat.total === FX_EXPECT_TOTAL,
        'fxHitmarks.total（' + fxStat.total + '）应为源数据条数 ' + FX_EXPECT_TOTAL);
      check(fxEntries === fxStat.attachedEntries,
        'TL_FXHITS 条目数（' + fxEntries + '）≠ stats.fxHitmarks.attachedEntries（' + fxStat.attachedEntries + '）');
      check(fxKeys.length === fxStat.attachedStatusKeys,
        'TL_FXHITS 状态键数（' + fxKeys.length + '）≠ stats.fxHitmarks.attachedStatusKeys（' + fxStat.attachedStatusKeys + '）');
      // ---- v0.25：白名单（tools/timeline_fx_triggers.json）与源数据 effect_hitmarks.json 逐条对账 ----
      // 校验：白名单结构 → 源数据逐条（key/ref/ticks/hits/interval/model/trigger/a/n/h + action_offsets）→
      // 期望输出条目（同状态键同签名去重）→ 与 TL_FXHITS 新增条目/复核表行逐条相等 → 按参考系/原因复算 stats。
      const FX_WL_PATH = path.join(ROOT, 'tools', 'timeline_fx_triggers.json');
      const fxGdir = String((TL_META.sources && TL_META.sources.gcsim) || '');
      const fxHitPath = [
        path.join(fxGdir, 'data', 'effect_hitmarks.json'), path.join(fxGdir, 'effect_hitmarks.json'),
        path.join(ROOT, '..', 'gcsim-extract', 'data', 'effect_hitmarks.json'),
      ].find((x) => fs.existsSync(x));
      let fxWl = null;
      if (!fs.existsSync(FX_WL_PATH)) fail('效果自身 hitmark 白名单缺失：tools/timeline_fx_triggers.json');
      else {
        try { fxWl = JSON.parse(fs.readFileSync(FX_WL_PATH, 'utf8')); }
        catch (e) { fail('效果自身 hitmark 白名单 JSON 解析失败：' + e.message); }
      }
      const wlEntries = (fxWl && Array.isArray(fxWl.entries)) ? fxWl.entries : [];
      const wlExcluded = (fxWl && Array.isArray(fxWl.excluded)) ? fxWl.excluded : [];
      check(fxWl && typeof fxWl === 'object' && wlEntries.length > 0, '白名单 entries 缺失或为空');
      check(fxWl && typeof fxWl.source === 'string' && cjk(fxWl.source), '白名单 source 缺失或不是中文说明');
      const wlMap = new Map();
      for (const w of wlEntries) {
        if (!w || typeof w !== 'object') { fail('白名单条目不是对象'); continue; }
        const k = String(w.key || '');
        if (!/^[^|]+\|[^|]+\|.+$/.test(k)) fail('白名单 key 格式应为 <gk>|<status_key 或 raw_key>|<ability>：' + k);
        if (wlMap.has(k)) fail('白名单 key 重复：' + k);
        wlMap.set(k, w);
      }
      for (const w of wlMap.values()) {
        const tag = '白名单 ' + w.key;
        if (w.ref !== 'action_start' && w.ref !== 'trigger_hit') { fail(tag + '：ref 应为 action_start / trigger_hit：' + w.ref); continue; }
        if (!FX_ACTIONS.includes(w.a)) fail(tag + '：a 非法（应为动作族 ' + FX_ACTIONS.join('/') + '）：' + w.a);
        if (typeof w.trigger !== 'string' || !w.trigger) fail(tag + '：trigger 缺失');
        if (!FX_MODELS.includes(w.model)) fail(tag + '：model 非法：' + w.model);
        if (!Array.isArray(w.ticks) || !w.ticks.length || !w.ticks.every((v, i) => isInt(v) && v >= 0 && (i === 0 || v >= w.ticks[i - 1]))) fail(tag + '：ticks 应为非负升序整数数组');
        if (!(w.interval === null || (isInt(w.interval) && w.interval > 0))) fail(tag + '：interval 应为 null 或正整数');
        if (!(isInt(w.hits) && w.hits >= 1)) fail(tag + '：hits 应为正整数');
        if (w.rows !== 1) fail(tag + '：rows 应为 1（每条白名单对账 1 行源数据）');
        if (typeof w.src !== 'string' || !w.src.trim()) fail(tag + '：src（源码证据）缺失');
        if (w.ref === 'action_start') {
          if (!(isInt(w.n) && w.n >= 0 && w.n <= 5)) fail(tag + '：n 应为 0..5');
          else if (w.a !== 'attack' && w.n !== 0) fail(tag + '：非普攻 action_start 的 n 应为 0（不区分）');
          if (w.trigger === 'on_reaction') fail(tag + '：action_start 不应是 on_reaction');
          if (w.h !== undefined) {
            if (!Array.isArray(w.h) || w.h.length < 1 || w.h.length > 3) fail(tag + '：h 应为 1..3 个 hold 档偏移数组');
            else {
              for (const arr of w.h) {
                if (!Array.isArray(arr) || !arr.length || !arr.every((v, i) => isInt(v) && v >= 0 && (i === 0 || v > arr[i - 1]))) fail(tag + '：h 含非法/非严格升序偏移');
              }
              if (JSON.stringify(w.h[0]) !== JSON.stringify(w.ticks)) fail(tag + '：h[0] 必须等于 ticks（tap 档）');
            }
          }
        } else {
          if (!FX_G.includes(w.trigger)) fail(tag + '：trigger_hit 的 trigger 应为触发族（' + FX_G.join('/') + '）：' + w.trigger);
          if (w.n !== undefined) fail(tag + '：trigger_hit 不应带 n');
          if (w.h !== undefined) fail(tag + '：trigger_hit 不应带 h');
        }
      }
      // 源数据 effect_hitmarks.json 逐条索引 + 分布复算
      const fxSrcRows = [];
      const fxSrcByRawKey = new Map();
      if (!fxHitPath) fail('找不到 gcsim-extract/data/effect_hitmarks.json：无法做 v0.25 白名单逐条对账');
      else {
        let srcData = null;
        try { srcData = JSON.parse(fs.readFileSync(fxHitPath, 'utf8')); }
        catch (e) { fail('effect_hitmarks.json 解析失败：' + e.message); }
        const srcEntries = srcData ? (Array.isArray(srcData) ? srcData : (Array.isArray(srcData.entries) ? srcData.entries : [])) : [];
        check(srcEntries.length === fxStat.total, '源数据 effect_hitmarks.json 条数（' + srcEntries.length + '）≠ stats.fxHitmarks.total（' + fxStat.total + '）');
        const srcRefs = {}, srcModels = {};
        for (let i = 0; i < srcEntries.length; i++) {
          const e = srcEntries[i] || {};
          const owner = e.owner || {};
          const inf = e.inferred || {};
          const primary = inf.primary || {};
          const charKey = String(e.character || '');
          const gk = fxGkOf(charKey);
          const ability = String(e.ability || '');
          const ref = String(primary.reference || '');
          const model = String(inf.model || '');
          const trig = String(inf.trigger || e.trigger || '');
          const trigAction = typeof inf.trigger_action === 'string' ? inf.trigger_action : '';
          const ticks = Array.isArray(primary.tick_offsets) ? primary.tick_offsets.map((v) => Number(v)) : [];
          const interval = (primary.interval_frames === null || primary.interval_frames === undefined) ? null : Number(primary.interval_frames);
          const hits = Number(primary.hits_per_trigger);
          const key = fxKeyOf(gk, owner, ability);
          srcRefs[ref] = (srcRefs[ref] || 0) + 1;
          srcModels[model] = (srcModels[model] || 0) + 1;
          const row = { index: i, rawChar: charKey, gk, ability, owner, key, ref, model, trig, trigAction, ticks, interval, hits, e };
          fxSrcRows.push(row);
          const rk = charKey + '\u0000' + ability;
          if (!fxSrcByRawKey.has(rk)) fxSrcByRawKey.set(rk, row);
        }
        for (const r of FX_REFS) check((srcRefs[r] || 0) === fxStat.references[r], '源数据参考系分布 ' + r + '（' + (srcRefs[r] || 0) + '）≠ stats.references（' + fxStat.references[r] + '）');
        for (const m of FX_MODELS) check((srcModels[m] || 0) === fxStat.models[m], '源数据模型分布 ' + m + '（' + (srcModels[m] || 0) + '）≠ stats.models（' + fxStat.models[m] + '）');
      }
      const fxSrcByKey = new Map();
      for (const r of fxSrcRows) {
        if (!fxSrcByKey.has(r.key)) fxSrcByKey.set(r.key, []);
        fxSrcByKey.get(r.key).push(r);
      }
      const gkToEditorSet = new Set();
      for (const ch of Object.values(TL_CHARS)) if (ch && ch.gk) gkToEditorSet.add(ch.gk);
      // 白名单条目 × 源数据逐条对账 + 期望输出条目
      const expAll = [];   // { w, src, entry, duplicate, groupKey }
      for (const w of wlMap.values()) {
        const tag = '白名单 ' + w.key;
        const cands = fxSrcByKey.get(w.key) || [];
        if (cands.length !== 1) { fail(tag + '：源数据命中 ' + cands.length + ' 行（应 rows=1）'); continue; }
        const s = cands[0];
        if (s.ref !== w.ref) fail(tag + '：ref 与源数据不一致（白名单 ' + w.ref + ' / 源 ' + s.ref + '）');
        if (s.model !== w.model) fail(tag + '：model 与源数据不一致（白名单 ' + w.model + ' / 源 ' + s.model + '）');
        if (s.trig !== w.trigger) fail(tag + '：trigger 与源数据不一致（白名单 ' + w.trigger + ' / 源 ' + s.trig + '）');
        if (s.trigAction !== w.a && !String(w.aOverride || '').trim()) fail(tag + '：a=' + w.a + ' ≠ 源 trigger_action=' + s.trigAction + ' 且未写 aOverride');
        if (s.trigAction === w.a && String(w.aOverride || '').trim()) fail(tag + '：aOverride 冗余（a 已等于源 trigger_action）');
        if (JSON.stringify(s.ticks) !== JSON.stringify(w.ticks)) fail(tag + '：ticks 与源数据 primary.tick_offsets 不一致（' + JSON.stringify(w.ticks) + ' vs ' + JSON.stringify(s.ticks) + '）');
        if (s.interval !== w.interval) fail(tag + '：interval 与源数据不一致（' + w.interval + ' vs ' + s.interval + '）');
        if (s.hits !== w.hits) fail(tag + '：hits 与源数据不一致（' + w.hits + ' vs ' + s.hits + '）');
        if (w.ref === 'action_start') {
          const expN = w.a === 'attack' ? fxNormalIndexOf(s.e, w.a) : 0;
          if (expN === null) fail(tag + '：a=attack 但源数据连段号不可确定（trigger_queue_offsets 无唯一 Normal N）');
          else if (w.n !== expN) fail(tag + '：n 与源数据推断不一致（白名单 ' + w.n + ' / 推断 ' + expN + '）');
        }
        // action_offsets 对账（仅 action_start；trigger_hit 的 ticks 相对触发命中帧，不在 action_offsets 里）：
        // ticks（及 h 各档）必须出现在源数据对应动作族的偏移集合里（aOverride 也由本项验证）。
        if (w.ref === 'action_start') {
          const aOffs = new Set();
          for (const [act, arr] of Object.entries(s.e.action_offsets || {})) {
            if (act !== w.a || !Array.isArray(arr)) continue;
            for (const x of arr) {
              const off = x && typeof x === 'object' ? Number(x.offset) : Number(x);
              if (Number.isFinite(off)) aOffs.add(off);
            }
          }
          if (!aOffs.size) fail(tag + '：源数据 action_offsets 无动作族 ' + w.a + '（a 写错或源数据缺该动作族）');
          else {
            for (const off of (Array.isArray(w.ticks) ? w.ticks : [])) if (!aOffs.has(off)) fail(tag + '：tick ' + off + ' 不在源数据 action_offsets[' + w.a + '] 内');
            if (Array.isArray(w.h)) for (const arr of w.h) if (Array.isArray(arr)) for (const off of arr) if (!aOffs.has(off)) fail(tag + '：hold 档 tick ' + off + ' 不在源数据 action_offsets[' + w.a + '] 内');
          }
        }
        let entry;
        if (w.ref === 'trigger_hit') entry = { m: w.model, r: 'trigger_hit', t: w.ticks, i: w.interval, a: s.trigAction, g: w.trigger };
        else { entry = { m: w.model, r: 'action_start', t: w.ticks, i: w.interval, a: w.a, n: w.n }; if (w.h !== undefined) entry.h = w.h; }
        expAll.push({ w, src: s, entry, duplicate: false, groupKey: s.gk + '\u0000' + String((s.owner && (s.owner.status_key || s.owner.raw_key)) || '') });
      }
      // 同状态键（gk|raw）同签名去重：仅首条输出，其余记 duplicate（与 gen 的 fxSig 同口径）
      const expSeen = new Map();
      const expOut = [];
      for (const x of expAll) {
        if (!expSeen.has(x.groupKey)) expSeen.set(x.groupKey, new Set());
        const wlSig = JSON.stringify(x.entry);
        if (expSeen.get(x.groupKey).has(wlSig)) x.duplicate = true;
        else { expSeen.get(x.groupKey).add(wlSig); expOut.push(x); }
      }
      // excluded 候选：源数据可找到、不重复 entries、不产生接入条目
      const exOutKeys = new Set(expOut.map((x) => x.w.key));
      for (const x of wlExcluded) {
        if (!x || typeof x !== 'object' || !x.key) { fail('白名单 excluded 条目缺少 key'); continue; }
        if (wlMap.has(x.key)) fail('白名单 excluded 与 entries 重复：' + x.key);
        if (!FX_REASON_LABEL[x.reason]) fail('白名单 excluded 的 reason 无法识别：' + x.key + ' / ' + x.reason);
        if (!fxSrcByKey.has(x.key)) fail('白名单 excluded 条目在源数据找不到：' + x.key);
        if (exOutKeys.has(x.key)) fail('白名单 excluded 条目不应接入：' + x.key);
      }
      if (wlStat) {
        check(wlStat.entries === wlEntries.length, 'fxHitmarks.whitelist.entries（' + wlStat.entries + '）≠ 白名单文件 entries（' + wlEntries.length + '）');
        check(wlStat.excluded === wlExcluded.length, 'fxHitmarks.whitelist.excluded（' + wlStat.excluded + '）≠ 白名单文件 excluded（' + wlExcluded.length + '）');
      }
      const fxExpNewByRef = { action_start: 0, trigger_hit: 0 };
      for (const x of expOut) fxExpNewByRef[x.w.ref]++;
      // reactionPending 可直接从源数据复算（全部 on_reaction 的 trigger_hit 行）
      const expReactionPending = fxSrcRows.filter((r) => r.ref === 'trigger_hit' && r.trig === 'on_reaction').length;
      check(expReactionPending === (skipped.reactionPending || 0), 'skipped.reactionPending（' + (skipped.reactionPending || 0) + '）≠ 源数据 on_reaction trigger_hit 行数（' + expReactionPending + '）');
      // TL_FXHITS 新增/旧条目拆分
      const fxActualNew = [];
      const fxActualOld = [];
      for (const key of fxKeys) for (const e of TL_FXHITS[key]) {
        if (e.r === 'action_start' || e.r === 'trigger_hit') fxActualNew.push({ key, entry: e });
        else fxActualOld.push({ key, entry: e });
      }
      check(fxActualOld.length === FX_BASE.attachedEntries, '旧参考系（status_start/trigger_action_start）接入条目应保持 ' + FX_BASE.attachedEntries + ' 条（实际 ' + fxActualOld.length + '；v0.25 只做加法）');
      check(new Set(fxActualOld.map((x) => x.key)).size === FX_BASE.attachedStatusKeys,
        '旧参考系接入状态键应保持 ' + FX_BASE.attachedStatusKeys + ' 个（实际 ' + new Set(fxActualOld.map((x) => x.key)).size + '）');
      const fxExpSigList = expOut.map((x) => JSON.stringify(x.entry)).sort();
      const fxActSigList = fxActualNew.map((x) => JSON.stringify(x.entry)).sort();
      check(JSON.stringify(fxExpSigList) === JSON.stringify(fxActSigList),
        'TL_FXHITS 新增条目（action_start/trigger_hit 共 ' + fxActualNew.length + ' 条）≠ 白名单期望（' + expOut.length + ' 条）：' +
        JSON.stringify(fxActualNew.map((x) => x.entry)) + ' vs ' + JSON.stringify(expOut.map((x) => x.entry)));
      // ---- 复核表（tools/review_tables/ 下的 效果命中复核表 .md）----
const FX_REVIEW_MD = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果命中复核表.md');
      if (!fs.existsSync(FX_REVIEW_MD)) {
        fail('效果命中复核表未生成：' + FX_REVIEW_MD.replace(ROOT + path.sep, '') +
          '（node tools/gen_timeline_data.mjs 默认生成；--no-review 会跳过）');
      } else {
        const md = fs.readFileSync(FX_REVIEW_MD, 'utf8');
        const splitMdRow = (line) => {
          let s = line.trim();
          if (s.startsWith('|')) s = s.slice(1);
          if (s.endsWith('|')) s = s.slice(0, -1);
          const out = [];
          let cur = '';
          for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
            else if (c === '|') { out.push(cur.trim()); cur = ''; }
            else cur += c;
          }
          out.push(cur.trim());
          return out;
        };
        const mdLines = md.split(/\r?\n/);
        const headIdx = mdLines.findIndex((l) => /^\| 角色 \| 能力\(ability\) \| owner 类型与键 \|/.test(l));
        check(headIdx >= 0, '效果命中复核表缺少逐条表表头（角色 / 能力(ability) / owner 类型与键 / …）');
        if (headIdx >= 0) {
          const head = splitMdRow(mdLines[headIdx]);
          for (const col of ['角色', '能力(ability)', 'owner 类型与键', '编辑器状态键', '触发(trigger)', '模型', '参考系',
            'tick 偏移（最多 8 个）', '间隔', '源码置信(confidence)', '是否接入', '未接入原因']) {
            check(head.includes(col), '效果命中复核表表头缺少列：' + col + '（实际：' + head.join('|') + '）');
          }
          const rows = [];
          for (let i = headIdx + 2; i < mdLines.length && /^\|/.test(mdLines[i]); i++) rows.push(mdLines[i]);
          check(rows.length === fxStat.total, '效果命中复核表数据行数应为源数据条数 ' + fxStat.total + '：' + rows.length);
          let attachedRows = 0, mappedRows = 0;
          const mappedKeySet = new Set();
          const reasonCount = {};
          const rowInfo = [];
          const iColAccess = head.indexOf('是否接入');
          const iColStatusKey = head.indexOf('编辑器状态键');
          const iColReason = head.indexOf('未接入原因');
          const iColRef = head.indexOf('参考系');
          const iColRole = head.indexOf('角色');
          const iColAbility = head.indexOf('能力(ability)');
          let badRow = '';
          for (const line of rows) {
            const cells = splitMdRow(line);
            if (cells.length !== head.length) { badRow = '列数 ' + cells.length + ' ≠ ' + head.length + '：' + line.slice(0, 80); break; }
            const access = cells[iColAccess];
            const statusKey = cells[iColStatusKey];
            const reason = cells[iColReason];
            if (access === '✅ 接入') {
              attachedRows++;
              if (reason !== '—') { badRow = '已接入行的未接入原因应为 “—”：' + line.slice(0, 80); break; }
              if (statusKey === '—') { badRow = '已接入行的编辑器状态键不应为 “—”：' + line.slice(0, 80); break; }
            } else if (access === '❌ 未接入') {
              const code = Object.keys(FX_REASON_LABEL).find((c) => reason === FX_REASON_LABEL[c]);
              if (!code) { badRow = '未接入原因无法识别：' + reason; break; }
              reasonCount[code] = (reasonCount[code] || 0) + 1;
            } else { badRow = '是否接入列非法：' + access; break; }
            if (statusKey !== '—') { mappedRows++; mappedKeySet.add(statusKey); }
            const roleCell = cells[iColRole];
            const gm = /（([^（）]+)）\s*$/.exec(roleCell);
            rowInfo.push({
              access, statusKey, reason,
              refBase: String(cells[iColRef] || '').split('（')[0],
              rawChar: gm ? gm[1] : '', ability: cells[iColAbility],
            });
          }
          check(!badRow, '效果命中复核表行结构非法：' + badRow);
          check(attachedRows === fxStat.attachedEntries,
            '复核表已接入行数（' + attachedRows + '）≠ stats.attachedEntries（' + fxStat.attachedEntries + '）');
          check(mappedRows === fxStat.mappedEntries,
            '复核表已解析状态键行数（' + mappedRows + '）≠ stats.mappedEntries（' + fxStat.mappedEntries + '）');
          check(mappedKeySet.size === fxStat.mappedStatusKeys,
            '复核表已解析状态键去重数（' + mappedKeySet.size + '）≠ stats.mappedStatusKeys（' + fxStat.mappedStatusKeys + '）');
          if (skipped) {
            for (const [code, n] of Object.entries(skipped)) {
              check((reasonCount[code] || 0) === n, '复核表未接入原因 ' + code + ' 行数（' + (reasonCount[code] || 0) +
                '）≠ stats.skipped.' + code + '（' + n + '）');
            }
          }
          // ---- v0.25：复核表行级复算（新参考系逐行白名单/原因/状态键；旧参考系保持基线；按参考系/原因复算 stats）----
          {
            const expNewSkip = { reactionPending: 0, triggerNiUnknown: 0, notWhitelisted: 0, unmappedStatus: 0, unmappedChar: 0, duplicate: 0 };
            const expNewByRef = { action_start: 0, trigger_hit: 0 };
            let expNewAttached = 0;
            const expRowStatus = [];
            let oldRows = 0;
            const oldAtt = { status_start: 0, trigger_action_start: 0 };
            const oldSkip = { unmappedStatus: 0, duplicate: 0 };
            for (const info of rowInfo) {
              const sr = fxSrcByRawKey.get(info.rawChar + '\u0000' + info.ability);
              if (!sr) { fail('复核表行在源数据找不到：' + info.rawChar + '/' + info.ability); continue; }
              const w = wlMap.get(sr.key) || null;
              const x = expAll.find((y) => y.src === sr);
              if (sr.ref === 'status_start' || sr.ref === 'trigger_action_start') {
                oldRows++;
                if (info.access === '✅ 接入') oldAtt[sr.ref]++;
                else if (info.reason === FX_REASON_LABEL.unmappedStatus) oldSkip.unmappedStatus++;
                else if (info.reason === FX_REASON_LABEL.duplicate) oldSkip.duplicate++;
                else oldSkip[info.reason || '?'] = (oldSkip[info.reason || '?'] || 0) + 1;
                continue;
              }
              let expReason = '';
              if (sr.ref === 'trigger_hit') {
                if (sr.trig === 'on_reaction') expReason = 'reactionPending';
                else if (!gkToEditorSet.has(sr.gk)) expReason = 'unmappedChar';
                else if (info.statusKey === '—') expReason = 'unmappedStatus';
                else if (!w) expReason = 'notWhitelisted';
                else if (w.ref !== 'trigger_hit' || !x) expReason = 'whitelistMismatch';
                else if (x.duplicate) expReason = 'duplicate';
              } else {
                if (!gkToEditorSet.has(sr.gk)) expReason = 'unmappedChar';
                else if (info.statusKey === '—') expReason = 'unmappedStatus';
                else if (!w) expReason = (String(sr.trigAction) === 'attack' && fxNormalIndexOf(sr.e, sr.trigAction) === null) ? 'triggerNiUnknown' : 'notWhitelisted';
                else if (w.ref !== 'action_start' || !x) expReason = 'whitelistMismatch';
                else if (x.duplicate) expReason = 'duplicate';
              }
              if (expReason === '') {
                expNewAttached++;
                expNewByRef[sr.ref]++;
                if (info.access !== '✅ 接入') fail('复核表行应为已接入：' + sr.rawChar + '/' + sr.ability + '（实际 ' + info.access + ' / ' + info.reason + '）');
                if (!info.refBase.startsWith(sr.ref)) fail('复核表参考系列应以 ' + sr.ref + ' 开头：' + sr.rawChar + '/' + sr.ability + '（实际 ' + info.refBase + '）');
                if (!fxActualNew.some((y) => y.key === info.statusKey && JSON.stringify(y.entry) === JSON.stringify(x.entry))) {
                  fail('复核表状态键 ' + info.statusKey + ' 未挂上白名单期望条目：' + sr.rawChar + '/' + sr.ability + ' → ' + JSON.stringify(x.entry));
                }
                expRowStatus.push({ key: info.statusKey, entry: x.entry });
              } else {
                expNewSkip[expReason] = (expNewSkip[expReason] || 0) + 1;
                if (info.access !== '❌ 未接入') fail('复核表行应为未接入（' + expReason + '）：' + sr.rawChar + '/' + sr.ability);
                else if (info.reason !== FX_REASON_LABEL[expReason]) {
                  fail('复核表未接入原因应为「' + FX_REASON_LABEL[expReason] + '」：' + sr.rawChar + '/' + sr.ability + '（实际 ' + info.reason + '）');
                }
                if (expReason === 'duplicate') {
                  if (info.statusKey === '—') fail('去重行应解析到状态键：' + sr.rawChar + '/' + sr.ability);
                  else if (!fxActualNew.some((y) => y.key === info.statusKey && JSON.stringify(y.entry) === JSON.stringify(x.entry))) {
                    fail('去重行状态键 ' + info.statusKey + ' 未挂上同签名条目：' + sr.rawChar + '/' + sr.ability);
                  }
                }
              }
            }
            check(oldRows === FX_BASE.attachedEntries + FX_BASE.skipped.unmappedStatus + FX_BASE.skipped.duplicate,
              '旧参考系复核表行数应保持 ' + (FX_BASE.attachedEntries + FX_BASE.skipped.unmappedStatus + FX_BASE.skipped.duplicate) + '（实际 ' + oldRows + '）');
            check(oldAtt.status_start === FX_BASE.attachedByRef.status_start, '旧 status_start 接入行应保持 ' + FX_BASE.attachedByRef.status_start + '（实际 ' + oldAtt.status_start + '）');
            check(oldAtt.trigger_action_start === FX_BASE.attachedByRef.trigger_action_start, '旧 trigger_action_start 接入行应保持 ' + FX_BASE.attachedByRef.trigger_action_start + '（实际 ' + oldAtt.trigger_action_start + '）');
            check(oldSkip.unmappedStatus === FX_BASE.skipped.unmappedStatus, '旧参考系 unmappedStatus 行应保持 ' + FX_BASE.skipped.unmappedStatus + '（实际 ' + oldSkip.unmappedStatus + '）');
            check(oldSkip.duplicate === FX_BASE.skipped.duplicate, '旧参考系 duplicate 行应保持 ' + FX_BASE.skipped.duplicate + '（实际 ' + oldSkip.duplicate + '）');
            const oldOther = Object.keys(oldSkip).filter((k) => k !== 'unmappedStatus' && k !== 'duplicate');
            check(oldOther.length === 0, '旧参考系出现非基线未接入原因：' + oldOther.join('/'));
            // 期望输出（状态键 + 内容）必须与 TL_FXHITS 新增条目逐条相等（含挂载到哪个状态键）
            check(expNewAttached === expOut.length, '复核表复算新增接入行数（' + expNewAttached + '）≠ 白名单去重后期望（' + expOut.length + '）');
            const expKeySig = expRowStatus.map((y) => y.key + '\u0000' + JSON.stringify(y.entry)).sort();
            const actKeySig = fxActualNew.map((y) => y.key + '\u0000' + JSON.stringify(y.entry)).sort();
            check(JSON.stringify(expKeySig) === JSON.stringify(actKeySig),
              'TL_FXHITS 新增条目（状态键+内容）与白名单/复核表复算不一致：' + JSON.stringify(fxActualNew.map((y) => y.key + ':' + JSON.stringify(y.entry))) +
              ' vs ' + JSON.stringify(expRowStatus.map((y) => y.key + ':' + JSON.stringify(y.entry))));
            for (const r of ['action_start', 'trigger_hit']) {
              check(expNewByRef[r] === fxExpNewByRef[r], '复核表复算新增 ' + r + ' 接入数（' + expNewByRef[r] + '）≠ 白名单期望（' + fxExpNewByRef[r] + '）');
              if (abr) check(abr[r] === expNewByRef[r], 'stats.attachedByRef.' + r + '（' + abr[r] + '）≠ 复核表复算（' + expNewByRef[r] + '）');
            }
            const expAttByRef = {
              status_start: oldAtt.status_start, trigger_action_start: oldAtt.trigger_action_start,
              action_start: expNewByRef.action_start, trigger_hit: expNewByRef.trigger_hit,
            };
            const actByRef = {};
            for (const y of fxActualOld.concat(fxActualNew)) actByRef[y.entry.r] = (actByRef[y.entry.r] || 0) + 1;
            for (const r of FX_REFS) {
              if (abr) check(abr[r] === expAttByRef[r], 'stats.attachedByRef.' + r + '（' + abr[r] + '）≠ 复核表复算（' + expAttByRef[r] + '）');
              check((actByRef[r] || 0) === expAttByRef[r], 'TL_FXHITS ' + r + ' 条目数（' + (actByRef[r] || 0) + '）≠ 复核表复算（' + expAttByRef[r] + '）');
            }
            const expSkipped = {
              reactionPending: expNewSkip.reactionPending, triggerNiUnknown: expNewSkip.triggerNiUnknown,
              notWhitelisted: expNewSkip.notWhitelisted,
              unmappedStatus: oldSkip.unmappedStatus + expNewSkip.unmappedStatus,
              unmappedChar: expNewSkip.unmappedChar,
              duplicate: oldSkip.duplicate + expNewSkip.duplicate,
              whitelistMismatch: 0,
            };
            for (const c of Object.keys(expSkipped)) {
              check((skipped[c] || 0) === expSkipped[c], 'stats.skipped.' + c + '（' + (skipped[c] || 0) + '）≠ 复核表复算（' + expSkipped[c] + '）');
            }
            const expSkipSum = Object.values(expSkipped).reduce((n, v) => n + v, 0);
            check((fxStat.total - fxStat.attachedEntries) === expSkipSum,
              '未接入总数（' + (fxStat.total - fxStat.attachedEntries) + '）≠ 复核表复算 skipped 之和（' + expSkipSum + '）');
            ok.push('v0.25 白名单对账：' + wlEntries.length + ' 条（action_start ' + fxExpNewByRef.action_start + ' / trigger_hit ' + fxExpNewByRef.trigger_hit +
              ' 接入，duplicate ' + expNewSkip.duplicate + '；excluded ' + wlExcluded.length + ' 条）；新增 ' + fxActualNew.length + ' 条目，旧 ' +
              fxActualOld.length + ' 条目保持；按参考系 ' + FX_REFS.map((r) => r + ' ' + (expAttByRef[r] || 0)).join(' / '));
          }
          check(md.includes('- 总条目：**' + fxStat.total + '**'), '效果命中复核表汇总缺少“总条目 = ' + fxStat.total + '”');
          check(md.includes('- 已接入 `TL_FXHITS`：**' + fxStat.attachedEntries + '** 条目 / **' + fxStat.attachedStatusKeys + '** 状态键'),
            '效果命中复核表汇总与 stats.attachedEntries/attachedStatusKeys 不一致');
          check(md.includes('- 已解析到状态键（无论是否接入）：**' + fxStat.mappedEntries + '** 条目 / **' +
            fxStat.mappedStatusKeys + '** 状态键'),
            '效果命中复核表汇总与 stats.mappedEntries/mappedStatusKeys 不一致');
          // 复核表里的生成时间必须来自 TL_META（--no-review 时会保留旧表，此时只告警不失败，
          // 与现有「效果名复核表」在 --no-review 下的处理口径一致）。
          if (!md.includes('生成时间（TL_META.generatedAt）：' + TL_META.generatedAt)) {
            warn('效果命中复核表的生成时间与 TL_META.generatedAt 不一致（--no-review 会保留旧表；重新 gen 可刷新）');
          }
          check(md.includes('## 未接入清单（' + (fxStat.total - fxStat.attachedEntries) + ' 条，按原因分组）'),
            '效果命中复核表缺少“未接入清单（N 条）”汇总标题或条数不一致');
          check(md.includes('## 已接入状态键一览（' + fxStat.attachedStatusKeys + ' 个）'),
            '效果命中复核表缺少“已接入状态键一览（N 个）”或数量与 stats 不一致');
          check(md.includes('- 白名单 `' + (wlStat ? wlStat.source : 'tools/timeline_fx_triggers.json') + '`：**' + wlEntries.length + '** 条'),
            '效果命中复核表汇总缺少白名单条数（' + wlEntries.length + ' 条）');
          if (wlExcluded.length) {
            check(md.includes('## 白名单未纳入候选（' + wlExcluded.length + ' 条'), '效果命中复核表缺少“白名单未纳入候选（' + wlExcluded.length + ' 条）”小节或条数不一致');
          }
          ok.push('效果命中复核表：' + fxStat.total + ' 行（= 源数据条数），表头 ' + head.length + ' 列；已接入 ' +
            fxStat.attachedEntries + ' 条目 / ' + fxStat.attachedStatusKeys + ' 状态键，与 TL_FXHITS/stats 对账一致');
          ok.push('复核表白名单行：逐行核对 接入/未接入原因/状态键/参考系 通过；旧参考系 62 接入 + 5 未接入保持；v0.25–v0.28 累计新增 7 接入（action_start 6 / trigger_hit 1；v0.28 钟离 Stone Stele (Initial) +1 action_start）');
        }
      }
      ok.push('TL_FXHITS：' + fxEntries + ' 条目 / ' + fxKeys.length + ' 状态键（全部在 TL_STATUS_KEYS；结构/升序/去重/统计对账通过）');
    }
  }
}

// ---------- 输出 ----------
for (const w of warns) console.warn('⚠ ' + w);
if (errors.length) {
  console.error('✗ 数据自检失败，共 ' + errors.length + ' 条问题：');
  for (const e of errors.slice(0, 80)) console.error('  - ' + e);
  if (errors.length > 80) console.error('  … 还有 ' + (errors.length - 80) + ' 条');
  process.exit(1);
}
console.log('✓ 数据自检通过（' + DATA_PATH.replace(ROOT + path.sep, '') + '）');
for (const line of ok) console.log('  · ' + line);
