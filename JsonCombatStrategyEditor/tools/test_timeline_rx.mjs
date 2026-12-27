// 动作轴预览：元素反应结算模块自测（Q92 / R-RX1–R-RX9 模块层）
// 运行：node tools/test_timeline_rx.mjs
//
// 覆盖：
//   1) 模块面 / 数据注入（tlRxSetData 覆盖、回退全局、consume 驱动的 trigger→aura 映射优先）
//   2) 附着时长公式与 4 档元素量（tlRxDurationFrames / tlRxUnitsOf）
//   3) ICD 序列 / 1.5 倍率 / 定时器重置 / 无重置 / 角色键隔离 / 物理推进 / appliesElement
//   4) 附着：物理不附着、同元素刷新（时长/量取大）、多元素共存
//   5) 反应：增幅吃整个附着、剧变 0.5/1.0/2.0 消耗（含不足移除）、扩散/结晶元素细分事件、超导/绽放
//   6) 激化：原激化不消耗 → 超激化 / 蔓激化、quicken 到期
//   7) 到期清理（tick / apply 内部顺带清理、过期附着不参与反应）
//   8) 转火重置、反应 GCD 抑制（仍消耗/附着）
//   9) 16 种反应事件名映射、无数据全局防御、构建顺序（模块先内联 / TDZ）
//  10) 真实数据集成：vm 加载 src/js/timeline_rx.js + src/js/data_timeline.js（真实 TL_ELEMENTS / TL_ICD /
//      TL_RX_CONST），断言真实编号下 融化/蒸发/超载/超导/结晶/扩散/原激化+超激化 与真实 ICD reset 生效。
//  12b) v0.24 / Q98：reaction 额外记录 auraUnitsBefore（反应前被反应附着 units）/ triggerUnits（本次触发附着 units），
//      供引擎按 gcsim 冻结附着衰减模型算冻结耐久 2×min(冰,水)×25；新字段只增不改。
//
// 元素编号以 data_timeline.js 的 TL_ELEMENTS 为唯一权威：
//   0 物理 / 1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草（README 旧表述「1冰/2火/3水」已过时）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulePath = path.join(root, 'src', 'js', 'timeline_rx.js');
const dataPath = path.join(root, 'src', 'js', 'data_timeline.js');
const moduleSrc = fs.readFileSync(modulePath, 'utf8');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✔ ${name}${detail ? '  ' + detail : ''}`); return true; }
  fail++;
  failures.push(name + (detail ? '  ' + detail : ''));
  console.log(`  ✘ ${name}${detail ? '  ' + detail : ''}`);
  return false;
}
function section(title) { console.log(`\n=== ${title} ===`); }
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* ---------------- 加载模块 + fixture 数据 ---------------- */
// fixture TL_ICD：与真实数据同 schema（reset 为帧数；ele 为附着序列，可含 1.5）
const FIXTURE_ICD = [
  { tag: 'ICDTagDefault', group: 'ICDGroupDefault', reset: 150, ele: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], dmg: [1] },
  { tag: 'ICDTagPoleExtraAttack', group: 'ICDGroupPoleExtraAttack', reset: 30, ele: [1, 0, 0, 0], dmg: [1, 0, 0] },
  { tag: 'ICDTagNone', group: 'ICDGroupDefault', reset: 0, ele: [1], dmg: [1] },
  { tag: 'ICDTagNahidaSkill', group: 'ICDGroupNahidaSkill', reset: 150, ele: [1.5, 0, 0], dmg: [1] },
];

// fixture TL_RX_CONST：16 种反应 key 齐全；编号 / consume 格式与真实数据一致
// （consume = [[攻击元素, 被消耗附着元素, 倍率], ...]；编号：1水 2火 3冰 4雷 5风 6岩 7草）
const FIXTURE_RX_CONST = {
  elementNames: ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro'],
  order: {
    1: ['vaporize', 'freeze', 'bloom', 'electrocharged'],
    2: ['overload', 'vaporize', 'melt', 'burning'],
    3: ['superconduct', 'melt', 'freeze'],
    4: ['aggravate', 'overload', 'electrocharged', 'superconduct', 'quicken'],
    5: ['swirl'],
    6: ['crystallize'],
    7: ['spread', 'quicken', 'burning', 'bloom'],
  },
  reactions: {
    overload: { kind: 'transform', consume: [[4, 2, 1], [2, 4, 1]], gcd: 6, events: ['OnOverload'] },
    superconduct: { kind: 'transform', consume: [[4, 3, 1], [3, 4, 1]], gcd: 6, events: ['OnSuperconduct'] },
    freeze: { kind: 'transform', consume: [], events: ['OnFrozen'] },
    shatter: { kind: 'transform', consume: [], gcd: 12, events: ['OnShatter'] },
    electrocharged: { kind: 'transform', consume: [], events: ['OnElectroCharged'] },
    swirl: { kind: 'transform', consume: [], gcd: 6, events: ['OnSwirlCryo', 'OnSwirlElectro', 'OnSwirlHydro', 'OnSwirlPyro'] },
    crystallize: { kind: 'transform', consume: [], gcd: 60, events: ['OnCrystallizeCryo', 'OnCrystallizeElectro', 'OnCrystallizeHydro', 'OnCrystallizePyro'] },
    burning: { kind: 'transform', consume: [], events: ['OnBurning'] },
    bloom: { kind: 'transform', consume: [[1, 7, 0.5], [7, 1, 2]], events: ['OnBloom'] },
    burgeon: { kind: 'transform', consume: [], events: ['OnBurgeon'] },
    hyperbloom: { kind: 'transform', consume: [], events: ['OnHyperbloom'] },
    quicken: { kind: 'catalyze', consume: [[7, 4, 1], [4, 7, 1]], events: ['OnQuicken'] },
    aggravate: { kind: 'catalyze', consume: [], events: ['OnAggravate'] },
    spread: { kind: 'catalyze', consume: [], events: ['OnSpread'] },
    melt: { kind: 'amplify', consume: [[2, 3, 2], [3, 2, 0.5]], events: ['OnMelt'] },
    vaporize: { kind: 'amplify', consume: [[2, 1, 0.5], [1, 2, 2]], events: ['OnVaporize'] },
  },
};

const API_NAMES = [
  'tlRxCreateState', 'tlRxSetData', 'tlRxGetData', 'tlRxResetEnemy', 'tlRxDurationFrames', 'tlRxUnitsOf',
  'tlRxTick', 'tlRxApply', 'tlRxAuraList', 'tlRxReactionEventNames', 'tlRxConsume',
  'tlRxReactionKind', 'tlRxBaseReactionKey', 'tlRxQuickenActive',
];
function bind(ctx) { return vm.runInContext('({' + API_NAMES.join(',') + '})', ctx); }

function makeCtx(withFixtures) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(moduleSrc, ctx, { filename: 'timeline_rx.js' });
  if (withFixtures) {
    if (withFixtures.TL_ICD) ctx.TL_ICD = withFixtures.TL_ICD;
    if (withFixtures.TL_RX_CONST) ctx.TL_RX_CONST = withFixtures.TL_RX_CONST;
  }
  return ctx;
}

const ctx = makeCtx({ TL_ICD: FIXTURE_ICD, TL_RX_CONST: FIXTURE_RX_CONST });
const R = bind(ctx);
const mk = () => R.tlRxCreateState();
const ap = (st, o) => R.tlRxApply(st, o);
const aura = (st, ele) => st.auras[ele];

console.log('元素反应模块自测：node tools/test_timeline_rx.mjs');
console.log('模块：src/js/timeline_rx.js');

/* ---------------- 1. 模块面 / 依赖 ---------------- */
section('1. 模块面与依赖（无 DOM / 无 export / 全局函数）');
check('模块不含 document/window/require/export 依赖',
  !/\bdocument\b|\bwindow\b|\brequire\s*\(|\bexport\s+(default|const|function|class)/.test(moduleSrc));
check('全部固定 API 均为函数', API_NAMES.every((n) => typeof R[n] === 'function'));

const st0 = mk();
check('state.auras 为 8 槽数组（下标=元素编号 1..7，0 位保留）',
  Array.isArray(st0.auras) && st0.auras.length === 8 && st0.auras.every((v) => v === null),
  `length=${st0.auras.length}`);
check('state.icd 是 Map 且为空', typeof st0.icd.get === 'function' && typeof st0.icd.set === 'function' && st0.icd.size === 0);
check('state.quickenUntil 初值 0', st0.quickenUntil === 0);
check('state.gcd 初值为空对象', st0.gcd && typeof st0.gcd === 'object' && Object.keys(st0.gcd).length === 0);

/* ---------------- 2. 数据注入 ---------------- */
section('2. tlRxSetData / 全局防御式读取 / consume 驱动的 aura 映射');
check('默认从全局 TL_ICD / TL_RX_CONST 读取', R.tlRxGetData().icd === FIXTURE_ICD && R.tlRxGetData().rxConst === FIXTURE_RX_CONST);
const customConst = {
  order: { 2: ['vaporize'] },   // 只保留「火打水」：火打冰不应有反应
  reactions: {},
};
R.tlRxSetData({ icd: FIXTURE_ICD, rxConst: customConst });
check('tlRxSetData 注入后立即生效', R.tlRxGetData().rxConst === customConst);
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 50 });                       // 冰附着
  const r = ap(st, { frame: 10, element: 2, durability: 25 });            // 火：custom order 无 melt
  check('注入的 order 覆盖默认判定（火打冰不触发融化）', r.reaction === null && aura(st, 3) !== null);
}
R.tlRxSetData(null);
check('tlRxSetData(null) 回退全局数据', R.tlRxGetData().rxConst === FIXTURE_RX_CONST);
{
  const raw = { TL_ICD: FIXTURE_ICD, TL_RX_CONST: FIXTURE_RX_CONST };
  R.tlRxSetData(raw);
  check('tlRxSetData 兼容 {TL_ICD, TL_RX_CONST} 原样全局名', R.tlRxGetData().icd === FIXTURE_ICD && R.tlRxGetData().rxConst === FIXTURE_RX_CONST);
  R.tlRxSetData(null);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 50 });
  const r = ap(st, { frame: 10, element: 2, durability: 25 });
  check('回退后默认顺序恢复（火打冰 → 融化）', r.reaction && r.reaction.key === 'melt');
}
{
  // 真实数据 consume = [[攻击元素, 被消耗附着元素, 倍率], ...] 是 trigger→aura 映射的权威来源。
  // 这里把 melt 的 consume 改成「火只吃水」，验证模块优先用数据而非内置兜底表。
  const override = {
    order: { 2: ['melt'] },
    reactions: { melt: { kind: 'amplify', consume: [[2, 1, 0.5]], events: ['OnMelt'] } },
  };
  R.tlRxSetData({ rxConst: override });
  const stA = mk();
  ap(stA, { frame: 0, element: 1, durability: 50 });                        // 水附着
  const a = ap(stA, { frame: 10, element: 2, durability: 25 });             // 火 → 数据说可融化
  const stB = mk();
  ap(stB, { frame: 0, element: 3, durability: 50 });                        // 冰附着
  const b = ap(stB, { frame: 10, element: 2, durability: 25 });             // 火 → 数据未映射冰
  check('consume 驱动的 trigger→aura 映射优先于内置兜底表（火打水触发、火打冰不触发）',
    !!(a.reaction && a.reaction.key === 'melt') && b.reaction === null);
  R.tlRxSetData(null);
}

/* ---------------- 3. 附着时长 / 元素量 ---------------- */
section('3. tlRxDurationFrames / tlRxUnitsOf');
check('时长 1U = 570 帧（9.5s）', R.tlRxDurationFrames(1) === 570, `${R.tlRxDurationFrames(1)}`);
check('时长 0.5U = 495 帧', R.tlRxDurationFrames(0.5) === 495, `${R.tlRxDurationFrames(0.5)}`);
check('时长 2U = 720 帧', R.tlRxDurationFrames(2) === 720, `${R.tlRxDurationFrames(2)}`);
check('时长 4U = 1020 帧', R.tlRxDurationFrames(4) === 1020, `${R.tlRxDurationFrames(4)}`);
check('时长非正 → 0（不产生附着）', R.tlRxDurationFrames(0) === 0 && R.tlRxDurationFrames(-1) === 0);

const u25 = R.tlRxUnitsOf(25);
const u125 = R.tlRxUnitsOf(12.5);
const u5 = R.tlRxUnitsOf(5);
const u1875 = R.tlRxUnitsOf(18.75);
const u37 = R.tlRxUnitsOf(37);
const u375 = R.tlRxUnitsOf(37.5);
const u50 = R.tlRxUnitsOf(50);
const u74 = R.tlRxUnitsOf(74);
const u75 = R.tlRxUnitsOf(75);
const u100 = R.tlRxUnitsOf(100);
const u0 = R.tlRxUnitsOf(0);
check('25 耐久 → 1 档 / rawUnits 1', u25.units === 1 && u25.rawUnits === 1);
check('12.5 耐久 → 0.5 档 / rawUnits 0.5', u125.units === 0.5 && u125.rawUnits === 0.5);
check('5 耐久 → 最低档 0.5（保留 rawUnits 0.2）', u5.units === 0.5 && eq(u5.rawUnits, 0.2));
check('18.75 耐久（0.75U）→ 1 档', u1875.units === 1, `${u1875.units}`);
check('37 耐久（1.48U）→ 1 档', u37.units === 1, `${u37.units}`);
check('37.5 耐久（1.5U）→ 2 档', u375.units === 2, `${u375.units}`);
check('50 耐久 → 2 档', u50.units === 2);
check('74 耐久（2.96U）→ 2 档', u74.units === 2, `${u74.units}`);
check('75 耐久（3U）→ 4 档', u75.units === 4, `${u75.units}`);
check('100 耐久 → 4 档', u100.units === 4);
check('0 耐久 → {units:0, rawUnits:0}', u0.units === 0 && u0.rawUnits === 0);

/* ---------------- 4. ICD ---------------- */
section('4. 简化 ICD（序列 / 重置 / 角色键 / 物理推进 / appliesElement）');
{
  const st = mk();
  const r0 = ap(st, { frame: 0, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  const r1 = ap(st, { frame: 10, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  const r2 = ap(st, { frame: 20, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  const r3 = ap(st, { frame: 30, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  check('ICD 序列 [1,0,0,1] 前四位：1→不附着→不附着→附着',
    r0.applied === true && r1.applied === false && r2.applied === false && r3.applied === true);
  check('ICD 计数器逐次推进（含倍率 0 的命中）', st.icd.get('A|0').pos === 4, `pos=${st.icd.get('A|0').pos}`);
  check('倍率 0 不产生附着（此前已有火附着时也不刷新）', r1.units === 0 && r1.attach === null && r1.reaction === null);
}
{
  const st = mk();
  const rs = [100, 110, 120, 129, 130].map((f) => ap(st, { frame: f, element: 2, durability: 25, icdIdx: 1, charKey: 'R' }));
  check('重置定时器锚定本轮首次命中帧（f100 起，f129 未重置 → 0）', rs[3].applied === false, `f129=${rs[3].applied}`);
  check('到点帧 f130 重置 → 序列回到首位（附着成立）', rs[4].applied === true, `f130=${rs[4].applied}`);
  check('重置后定时器重排（resetAt = 130+30 = 160）', st.icd.get('R|1').resetAt === 160, `resetAt=${st.icd.get('R|1').resetAt}`);
}
{
  const st = mk();
  const a = ap(st, { frame: 0, element: 2, durability: 25, icdIdx: 2, charKey: 'N' });
  const b = ap(st, { frame: 5000, element: 2, durability: 25, icdIdx: 2, charKey: 'N' });
  check('reset=0 的表不重置（长间隔仍按序列末位附着）', a.applied === true && b.applied === true);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  const b = ap(st, { frame: 0, element: 2, durability: 25, icdIdx: 0, charKey: 'B' });
  check('ICD 按 (charKey, icdIdx) 隔离：B 首次命中仍附着', b.applied === true);
}
{
  const st = mk();
  const p0 = ap(st, { frame: 0, element: 0, durability: 25, icdIdx: 0, charKey: 'P' });   // 物理
  const p1 = ap(st, { frame: 10, element: 2, durability: 25, icdIdx: 0, charKey: 'P' });  // 序列第 2 位 = 0
  check('物理命中不附着', p0.applied === false && p0.attach === null && p0.units === 0);
  check('物理命中仍推进 ICD 计数器（随后元素命中倍率 0）', p1.applied === false);
  check('物理命中不产生任何附着', st.auras.every((v) => v === null));
}
{
  const st = mk();
  const r = ap(st, { frame: 0, element: 2, durability: 20, icdIdx: 3, charKey: 'N' });    // 1.5 倍率
  check('ICD 倍率 1.5：20×1.5 = 30 耐久 → 1 档', r.applied === true && r.units === 1 && r.attach.units === 1);
  check('ICD 倍率 1.5 的原始元素量 rawUnits = 1.2', eq(r.attach.rawUnits, 1.2), `rawUnits=${r.attach.rawUnits}`);
  check('附着时长按 rawUnits 计算（1.2U → 600 帧）', r.attach.expireFrame === 600, `expire=${r.attach.expireFrame}`);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 50 });                                   // 冰附着
  ap(st, { frame: 10, element: 0, durability: 25, icdIdx: 0, charKey: 'C' });         // 物理推进到 pos1
  const r = ap(st, { frame: 20, element: 2, durability: 25, icdIdx: 0, charKey: 'C' }); // 倍率 0
  check('ICD 倍率 0 时即便存在可反应附着也不触发反应', r.applied === false && r.reaction === null && aura(st, 3) !== null);
}
{
  const st = mk();
  const r = ap(st, { frame: 0, element: 2, icd: { icdIdx: 0, durabApplied: 25, appliesElement: true }, charKey: 'I' });
  check('引擎 _hitmarkExtra().icd 对象可直接透传（opts.icd）', r.applied === true && r.units === 1);
}
{
  const st = mk();
  const r1 = ap(st, { frame: 0, element: 2, icd: { icdIdx: 0, durabApplied: 25, appliesElement: false }, charKey: 'J' });
  const r2 = ap(st, { frame: 10, element: 2, durability: 25, icdIdx: 0, charKey: 'J' });
  check('appliesElement=false：不附着但推进 ICD（下一发倍率 0）',
    r1.applied === false && r1.attach === null && st.auras.every((v) => v === null) && r2.applied === false);
}
{
  const st = mk();
  const r1 = ap(st, { frame: 0, element: 2, durability: 25 });
  const r2 = ap(st, { frame: 1, element: 2, durability: 25 });
  check('不传 icdIdx → 无 ICD 削减（连续命中均附着）', r1.applied === true && r2.applied === true);
  check('无耐久（durability<=0）→ 不推进 ICD、不附着', ap(mk(), { frame: 0, element: 2, durability: 0, icdIdx: 0, charKey: 'Z' }).applied === false);
}

/* ---------------- 5. 附着 ---------------- */
section('5. 附着：同元素刷新 / 多元素共存');
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 25 });        // 火 1U：expire 570
  ap(st, { frame: 100, element: 2, durability: 50 });      // 火 2U：expire 820
  const a1 = aura(st, 2);
  check('同元素刷新：expireFrame 取更晚者（570 → 820）', a1.expireFrame === 820, `expire=${a1.expireFrame}`);
  check('同元素刷新：units 取更大者（1 → 2）', a1.units === 2);
  ap(st, { frame: 200, element: 2, durability: 12.5 });    // 0.5U：expire 695（更早）、units 更小
  const a2 = aura(st, 2);
  check('较弱同元素命中不回退时长与元素量', a2.expireFrame === 820 && a2.units === 2, `expire=${a2.expireFrame}, units=${a2.units}`);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 4, durability: 50 });        // 雷 2U
  const ec = ap(st, { frame: 10, element: 1, durability: 25 });  // 水 → 感电（consume 空，不消耗）
  const list = R.tlRxAuraList(st, 10);
  check('感电（不消耗）后雷/水附着共存', list.length === 2 && aura(st, 4) !== null && aura(st, 1) !== null);
  check('多元素共存时反应仍只结算一条（感电）', ec.reaction && ec.reaction.key === 'electrocharged');
  check('感电不消耗被反应附着（雷仍 2 档）', aura(st, 4).units === 2);
}

/* ---------------- 6. 增幅 ---------------- */
section('6. 增幅反应（融化 / 蒸发，吃整个附着、攻击元素不附着）');
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 50 });        // 冰 2U
  const r = ap(st, { frame: 10, element: 2, durability: 25 });
  check('火打冰 → melt', r.reaction && r.reaction.key === 'melt' && r.reaction.kind === 'amplify');
  check('融化吃掉整个冰附着（2 档）', r.reaction.consumedUnits === 2 && aura(st, 3) === null);
  check('增幅后攻击元素不附着', r.attach === null && aura(st, 2) === null);
  check('melt 事件名 OnMelt', r.reaction.event === 'OnMelt' && eq(r.reaction.events, ['OnMelt']));
  check('amplify 返回 auraEle=3 / triggerEle=2', r.reaction.auraEle === 3 && r.reaction.triggerEle === 2);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 25 });        // 火 1U
  const r = ap(st, { frame: 10, element: 1, durability: 25 });  // 水打火
  check('水打火 → vaporize（火附着被吃光）', r.reaction && r.reaction.key === 'vaporize' && aura(st, 2) === null);
  check('蒸发事件名 OnVaporize，攻击元素不附着', r.reaction.event === 'OnVaporize' && aura(st, 1) === null);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 25 });        // 火 1U
  const r = ap(st, { frame: 10, element: 3, durability: 25 });  // 冰打火（consume [3,2,0.5] 分支）
  check('冰打火 → melt（数据 consume [3,2] 分支）', r.reaction && r.reaction.key === 'melt' && aura(st, 2) === null);
}

/* ---------------- 7. 剧变 ---------------- */
section('7. 剧变反应（固定消耗、攻击元素照常附着）');
{
  const st = mk();
  ap(st, { frame: 0, element: 4, durability: 50 });        // 雷 2U
  const r = ap(st, { frame: 10, element: 2, durability: 25 });  // 火 → 超载
  check('火打雷 → overload', r.reaction && r.reaction.key === 'overload' && r.reaction.kind === 'transform');
  check('超载消耗 1.0 档：雷 2 → 1', r.reaction.consumedUnits === 1 && aura(st, 4).units === 1);
  check('剧变后攻击元素照常附着（火 1U）', r.attach !== null && aura(st, 2) !== null && aura(st, 2).units === 1);
  check('超载 GCD 6 帧（gcdUntil = 10+6）', r.reaction.gcd === 6 && r.reaction.gcdUntil === 16);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 4, durability: 12.5 });      // 雷 0.5U
  const r = ap(st, { frame: 10, element: 2, durability: 25 });
  check('附着量不足消耗 → 整个消失（consumed = 0.5）', r.reaction.consumedUnits === 0.5 && aura(st, 4) === null);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 50 });        // 冰 2U
  const r = ap(st, { frame: 10, element: 4, durability: 25 });  // 雷打冰 → 超导（consume [4,3,1]）
  check('雷打冰 → superconduct', r.reaction && r.reaction.key === 'superconduct' && r.reaction.event === 'OnSuperconduct');
  check('超导消耗 1.0 档：冰 2 → 1', r.reaction.consumedUnits === 1 && aura(st, 3).units === 1);
  check('超导 GCD 6 帧', r.reaction.gcdUntil === 16);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 25 });        // 火 1U
  const r = ap(st, { frame: 10, element: 5, durability: 25 });  // 风 → 扩散
  check('风打火 → swirl', r.reaction && r.reaction.key === 'swirl');
  check('扩散消耗 0.5 档：火 1 → 0.5', r.reaction.consumedUnits === 0.5 && aura(st, 2).units === 0.5);
  check('扩散事件含类型名 + 元素细分名', eq(r.reaction.events, ['OnSwirl', 'OnSwirlPyro']) && r.reaction.event === 'OnSwirlPyro');
}
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 25 });        // 冰 1U
  const r = ap(st, { frame: 10, element: 6, durability: 25 });  // 岩 → 结晶
  check('岩打冰 → crystallize（事件 OnCrystallizeCryo）', r.reaction && r.reaction.key === 'crystallize' && r.reaction.event === 'OnCrystallizeCryo');
  check('结晶事件含类型名 + 元素细分名', eq(r.reaction.events, ['OnCrystallize', 'OnCrystallizeCryo']));
  check('结晶消耗 0.5 档 + GCD 60 帧', r.reaction.consumedUnits === 0.5 && r.reaction.gcdUntil === 70);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 1, durability: 50 });        // 水 2U
  const r = ap(st, { frame: 10, element: 7, durability: 25 });  // 草打水 → 绽放（consume [7,1,2]）
  check('草打水 → bloom（数据 consume 倍率 2.0）', r.reaction && r.reaction.key === 'bloom' && r.reaction.consumedUnits === 2);
  check('绽放吃掉 2 档水附着', aura(st, 1) === null);
}

/* ---------------- 8. 激化 ---------------- */
section('8. 激化（原激化 / 超激化 / 蔓激化，不消耗附着）');
{
  const st = mk();
  ap(st, { frame: 0, element: 7, durability: 25 });        // 草 1U
  const q = ap(st, { frame: 10, element: 4, durability: 25 });   // 雷 → 原激化
  check('雷打草 → quicken（不消耗草附着）', q.reaction && q.reaction.key === 'quicken' && aura(st, 7).units === 1);
  check('原激化建立激化状态：quickenUntil = 10 + 570', q.reaction.quickenUntil === 580 && st.quickenUntil === 580);
  check('原激化事件 OnQuicken', q.reaction.event === 'OnQuicken');
  const ag = ap(st, { frame: 20, element: 4, durability: 25 });  // 激化状态中的雷 → 超激化
  check('激化状态中雷命中 → 超激化（OnAggravate）', ag.reaction && ag.reaction.key === 'aggravate' && ag.reaction.event === 'OnAggravate');
  check('超激化不消耗草附着', ag.reaction.consumedUnits === 0 && aura(st, 7).units === 1);
  const sp = ap(st, { frame: 30, element: 7, durability: 25 });  // 激化状态中的草 → 蔓激化
  check('激化状态中草命中 → 蔓激化（OnSpread）', sp.reaction && sp.reaction.key === 'spread' && sp.reaction.event === 'OnSpread');
  check('蔓激化不消耗附着', sp.reaction.consumedUnits === 0);
  check('tlRxQuickenActive 在状态内为 true', R.tlRxQuickenActive(st, 100) === true);
  check('tlRxTick(580) 清理激化状态（附着均未到期）', R.tlRxTick(st, 580).length === 0 && st.quickenUntil === 0 && R.tlRxQuickenActive(st, 580) === false);
  const q2 = ap(st, { frame: 585, element: 4, durability: 25 });
  check('激化状态到期后雷打草重新触发原激化（非超激化）', q2.reaction && q2.reaction.key === 'quicken' && st.quickenUntil === 1155);
}

/* ---------------- 9. 到期清理 ---------------- */
section('9. 到期清理（tick / apply 内部顺带清理、过期附着不参与反应）');
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 12.5 });      // 火 0.5U → expire 495
  check('到期前一帧 tick 不清理', R.tlRxTick(st, 494).length === 0 && aura(st, 2) !== null);
  const ex = R.tlRxTick(st, 495);
  check('到期帧 tick 返回到期事件 [{ele,units}]', ex.length === 1 && ex[0].ele === 2 && ex[0].units === 0.5);
  check('到期后附着被移除', aura(st, 2) === null && R.tlRxAuraList(st, 495).length === 0);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 25 });        // 冰 1U → expire 570
  const r = ap(st, { frame: 600, element: 5, durability: 25 });   // 风（冰已过期）
  check('apply 开头顺带清理到期附着并写入 expired', r.expired.length === 1 && r.expired[0].ele === 3);
  check('过期附着不参与反应（风打已过期冰 → 无扩散）', r.reaction === null);
  check('tlRxAuraList 只读查询不清理（到期但未 tick 的附着仍可查到）', (() => {
    const st2 = mk();
    ap(st2, { frame: 0, element: 3, durability: 25 });
    const list = R.tlRxAuraList(st2, 999);
    return list.length === 0 && aura(st2, 3) !== null;
  })());
}

/* ---------------- 10. 转火重置 ---------------- */
section('10. 转火 / 重生重置');
{
  const st = mk();
  ap(st, { frame: 0, element: 7, durability: 25 });
  ap(st, { frame: 10, element: 4, durability: 25 });
  const before = aura(st, 7) !== null && st.icd.size === 0;   // 无 icdIdx → 无 ICD 状态
  R.tlRxResetEnemy(st);
  check('tlRxResetEnemy 清空全部附着', st.auras.every((v) => v === null) && before);
  check('tlRxResetEnemy 清空激化状态与 GCD', st.quickenUntil === 0 && Object.keys(st.gcd).length === 0);
  const st2 = mk();
  ap(st2, { frame: 0, element: 2, durability: 25, icdIdx: 0, charKey: 'A' });
  R.tlRxResetEnemy(st2);
  check('tlRxResetEnemy 清空 ICD 计数器', st2.icd.size === 0);
  const r = ap(st2, { frame: 1, element: 3, durability: 25 });
  check('重置后状态可继续结算', r.applied === true && aura(st2, 3) !== null);
}

/* ---------------- 11. 反应 GCD ---------------- */
section('11. 反应 GCD（同 key 抑制事件但仍消耗/附着）');
{
  const st = mk();
  ap(st, { frame: 0, element: 4, durability: 100 });        // 雷 4U
  const r1 = ap(st, { frame: 1, element: 2, durability: 25 });   // 超载，gcdUntil 7
  check('首次超载正常触发（gcdUntil = 1+6 = 7）', r1.reaction && !r1.reaction.suppressed && r1.reaction.gcdUntil === 7);
  const r2 = ap(st, { frame: 3, element: 2, durability: 25 });   // GCD 内
  check('GCD 内同 key 被抑制：无事件', r2.reaction && r2.reaction.suppressed === true && r2.reaction.event === null && r2.reaction.events.length === 0);
  check('GCD 抑制期间仍消耗（雷 4→3→2）', r2.reaction.consumedUnits === 1 && aura(st, 4).units === 2);
  check('GCD 抑制期间仍附着（火附着刷新）', r2.attach !== null && aura(st, 2) !== null);
  check('GCD 抑制时 gcdUntil 保持原值', r2.reaction.gcdUntil === 7);
  const r3 = ap(st, { frame: 7, element: 2, durability: 25 });   // GCD 到期帧
  check('GCD 到期帧恢复触发（gcdUntil = 7+6 = 13）', r3.reaction && r3.reaction.suppressed === false && r3.reaction.gcdUntil === 13);
}
{
  const st = mk();
  ap(st, { frame: 0, element: 1, durability: 50 });        // 水 2U
  const f1 = ap(st, { frame: 1, element: 3, durability: 25 });   // 冰打水 → 冻结（consume 空 → 兜底 1.0，无 gcd）
  const f2 = ap(st, { frame: 2, element: 1, durability: 25 });   // 水打冰 → 冻结
  check('数据缺省 gcd 的反应不抑制（冻结连续触发）',
    f1.reaction && f2.reaction && f1.reaction.gcd === 0 && f2.reaction.suppressed === false);
}

/* ---------------- 12. tlRxConsume 直接测试 ---------------- */
section('12. tlRxConsume（精确元素量替换点）');
{
  const st = mk();
  ap(st, { frame: 0, element: 2, durability: 50 });        // 火 2U
  const c1 = R.tlRxConsume(st, aura(st, 2), 0.5);
  check('消耗 0.5 档：2 → 1.5，不移除', c1.consumed === 0.5 && c1.removed === false && aura(st, 2).units === 1.5);
  const c2 = R.tlRxConsume(st, aura(st, 2), 5);
  check('消耗量超过剩余：扣完并移除', c2.consumed === 1.5 && c2.removed === true && aura(st, 2) === null);
  check('空附着消耗返回 0', R.tlRxConsume(st, null, 1).consumed === 0);
}

/* ---------------- 12b. v0.24 / Q98：reaction 记录反应前附着 units + 触发附着 units ---------------- */
section('12b. v0.24 / Q98：reaction.auraUnitsBefore / reaction.triggerUnits（冻结耐久 2×min 的数据源）');
{
  // 冰 1U 附着 + 水 2U 触发 → 冻结；aura（被反应）是冰、trigger 是水
  const st = mk();
  ap(st, { frame: 0, element: 3, durability: 25 });        // 冰 1U
  const r = ap(st, { frame: 10, element: 1, durability: 50 });   // 水 2U → freeze
  check('水打冰冻结：reaction.auraUnitsBefore=1（冰 1U，消耗前）、triggerUnits=2（水 2U）',
    r.reaction && r.reaction.key === 'freeze'
    && r.reaction.auraEle === 3 && r.reaction.triggerEle === 1
    && r.reaction.auraUnitsBefore === 1 && r.reaction.triggerUnits === 2,
    JSON.stringify(r.reaction && {
      key: r.reaction.key, a: r.reaction.auraEle, t: r.reaction.triggerEle,
      au: r.reaction.auraUnitsBefore, tu: r.reaction.triggerUnits,
    }));
  check('冻结反应消耗仍按既有口径（consume 空 → 兜底 1.0 档，冰 1U 被吃掉）',
    r.reaction.consumedUnits === 1 && aura(st, 3) === null);
  check('新字段不改变旧字段：type/event/events/auraElement/triggerElement 仍可用',
    r.reaction.event === 'OnFrozen' && eq(r.reaction.events, ['OnFrozen'])
    && r.reaction.kind === 'transform' && typeof r.reaction.gcd === 'number');

  // 反向：水 2U 附着 + 冰 1U 触发 → 冻结；auraUnitsBefore=2、triggerUnits=1
  const st2 = mk();
  ap(st2, { frame: 0, element: 1, durability: 50 });       // 水 2U
  const r2 = ap(st2, { frame: 10, element: 3, durability: 25 }); // 冰 1U → freeze
  check('冰打水冻结：auraUnitsBefore=2（水 2U）、triggerUnits=1（冰 1U）',
    r2.reaction && r2.reaction.key === 'freeze' && r2.reaction.auraEle === 1 && r2.reaction.triggerEle === 3
    && r2.reaction.auraUnitsBefore === 2 && r2.reaction.triggerUnits === 1,
    JSON.stringify(r2.reaction && [r2.reaction.auraEle, r2.reaction.triggerEle, r2.reaction.auraUnitsBefore, r2.reaction.triggerUnits]));

  // 增幅（融化）：反应前冰 2U / 触发火 1U
  const st3 = mk();
  ap(st3, { frame: 0, element: 3, durability: 50 });       // 冰 2U
  const r3 = ap(st3, { frame: 10, element: 2, durability: 25 }); // 火 1U → melt
  check('融化：auraUnitsBefore=2（冰 2U）、triggerUnits=1（火 1U）',
    r3.reaction && r3.reaction.key === 'melt'
    && r3.reaction.auraUnitsBefore === 2 && r3.reaction.triggerUnits === 1,
    JSON.stringify(r3.reaction && [r3.reaction.auraUnitsBefore, r3.reaction.triggerUnits]));

  // 未发生反应：reaction=null（不产生新字段），附着对象结构不变
  const st4 = mk();
  const r4 = ap(st4, { frame: 0, element: 3, durability: 25 });
  check('未发生反应：reaction=null、attach 结构不变（{ele,units,rawUnits,expireFrame}）',
    r4.reaction === null && r4.attach && r4.attach.ele === 3 && r4.attach.units === 1
    && r4.attach.rawUnits === 1 && r4.attach.expireFrame === 570);
}

/* ---------------- 13. 事件名映射 ---------------- */
section('13. tlRxReactionEventNames（16 种 + 元素细分）');
const EVENT_EXPECT = {
  overload: 'OnOverload', superconduct: 'OnSuperconduct', freeze: 'OnFrozen', shatter: 'OnShatter',
  electrocharged: 'OnElectroCharged', burning: 'OnBurning', bloom: 'OnBloom', burgeon: 'OnBurgeon',
  hyperbloom: 'OnHyperbloom', quicken: 'OnQuicken', aggravate: 'OnAggravate', spread: 'OnSpread',
  melt: 'OnMelt', vaporize: 'OnVaporize',
};
let evOk = 0;
for (const k in EVENT_EXPECT) {
  if (eq(R.tlRxReactionEventNames(k), [EVENT_EXPECT[k]])) evOk++;
  else console.log(`    · 事件名不符：${k} → ${JSON.stringify(R.tlRxReactionEventNames(k))}`);
}
check('14 个无元素细分反应的事件名（含冻结=OnFrozen / 感电=OnElectroCharged）', evOk === 14, `${evOk}/14`);
check('扩散按被扩散元素细分：火(2) → [OnSwirl, OnSwirlPyro]', eq(R.tlRxReactionEventNames('swirl', 2), ['OnSwirl', 'OnSwirlPyro']));
check('扩散按被扩散元素细分：雷(4) → OnSwirlElectro', eq(R.tlRxReactionEventNames('swirl', 4), ['OnSwirl', 'OnSwirlElectro']));
check('结晶按被结晶元素细分：冰(3) → OnCrystallizeCryo', eq(R.tlRxReactionEventNames('crystallize', 3), ['OnCrystallize', 'OnCrystallizeCryo']));
check('变体 key 归一化（superconduct-frozen / swirl-pyro）',
  R.tlRxBaseReactionKey('superconduct-frozen') === 'superconduct' && R.tlRxBaseReactionKey('swirl-pyro (frozen)') === 'swirl');
check('未知反应 key → []（无数据兜底）', eq(R.tlRxReactionEventNames('lunar-charged'), []));
check('16 种反应分类正确（amplify/transform/catalyze 各就位）',
  R.tlRxReactionKind('melt') === 'amplify' && R.tlRxReactionKind('vaporize') === 'amplify'
  && R.tlRxReactionKind('overload') === 'transform' && R.tlRxReactionKind('crystallize') === 'transform'
  && R.tlRxReactionKind('aggravate') === 'catalyze' && R.tlRxReactionKind('spread') === 'catalyze'
  && R.tlRxReactionKind('nope') === '');

/* ---------------- 14. 无数据全局（防御式） ---------------- */
section('14. 无 TL_ICD / TL_RX_CONST 全局时的防御式兜底');
{
  const ctxFresh = makeCtx(null);   // 只有模块，无任何数据全局
  const F = bind(ctxFresh);
  let ok = true;
  let detail = '';
  try {
    const st = F.tlRxCreateState();
    const dataSnap = F.tlRxGetData();
    ok = dataSnap.icd === null && dataSnap.rxConst === null;
    const c = F.tlRxApply(st, { frame: 0, element: 3, durability: 50 });     // 冰
    const p = F.tlRxApply(st, { frame: 10, element: 2, durability: 25 });    // 火 → 默认 order 融化
    const noIcd = F.tlRxApply(F.tlRxCreateState(), { frame: 0, element: 2, durability: 25, icdIdx: 0, charKey: 'X' });
    check('无数据全局：tlRxGetData 返回 null', dataSnap.icd === null && dataSnap.rxConst === null);
    check('无数据全局：使用内置默认判定顺序（火打冰 → melt）', !!(p.reaction && p.reaction.key === 'melt'));
    check('无数据全局：icdIdx 无表时按倍率 1 附着（不抛异常）', noIcd.applied === true && c.applied === true);
  } catch (e) {
    ok = false;
    detail = String(e && e.message || e);
  }
  check('无数据全局：模块不引用未定义全局（无异常）', ok, detail);
}

/* ---------------- 15. 单文件 HTML 内联顺序（data_timeline.js 在模块之后） ---------------- */
section('15. 构建顺序防御（模块先于 data_timeline.js 内联 / TDZ）');
{
  // 模拟 build.mjs：timeline_rx.js 先内联，data_timeline.js 后内联并声明 const TL_ICD / TL_RX_CONST；
  // 真正调用发生在所有脚本执行完之后，因此必须能读到「后声明的全局 const」。
  const ctxOrder = { console };
  vm.createContext(ctxOrder);
  vm.runInContext(moduleSrc, ctxOrder, { filename: 'timeline_rx.js' });
  vm.runInContext(
    `const TL_ICD = ${JSON.stringify(FIXTURE_ICD)};\n`
    + `const TL_RX_CONST = ${JSON.stringify(FIXTURE_RX_CONST)};\n`,
    ctxOrder, { filename: 'data_timeline.js' });
  const F = bind(ctxOrder);
  let ok = true;
  let detail = '';
  try {
    const st = F.tlRxCreateState();
    F.tlRxApply(st, { frame: 0, element: 3, durability: 50 });
    const r = F.tlRxApply(st, { frame: 10, element: 2, durability: 25 });
    ok = !!(r.reaction && r.reaction.key === 'melt') && Array.isArray(F.tlRxGetData().icd);
    detail = r.reaction ? r.reaction.key : 'null';
  } catch (e) {
    ok = false;
    detail = String(e && e.message || e);
  }
  check('模块先内联、数据后内联（const 全局）时仍可结算', ok, detail);
  check('后内联的 const 全局可被防御式读取', (() => {
    try { return F.tlRxGetData().rxConst && F.tlRxGetData().rxConst.order !== undefined; } catch (e) { return false; }
  })());

  // TDZ：模块已加载、数据脚本尚未执行时调用 → 捕获 ReferenceError 并按缺失处理（不崩溃）
  const ctxTdz = { console };
  vm.createContext(ctxTdz);
  vm.runInContext(moduleSrc, ctxTdz, { filename: 'timeline_rx.js' });
  let tdzOk = true;
  let tdzDetail = '';
  try {
    const snap = vm.runInContext(
      'const before = tlRxGetData(); const TL_ICD = []; const TL_RX_CONST = {}; ({ before, after: tlRxGetData() })',
      ctxTdz);
    tdzOk = snap.before.icd === null && snap.before.rxConst === null
      && Array.isArray(snap.after.icd) && snap.after.rxConst !== null;
    tdzDetail = JSON.stringify({ before: snap.before, afterType: typeof snap.after.rxConst });
  } catch (e) {
    tdzOk = false;
    tdzDetail = String(e && e.message || e);
  }
  check('数据脚本未执行（TDZ）时读取不抛异常、按缺失处理', tdzOk, tdzDetail);
}

/* ---------------- 16. 真实数据集成（src/js/data_timeline.js） ---------------- */
section('16. 真实数据集成（TL_ELEMENTS / TL_ICD / TL_RX_CONST）');
{
  const ctxReal = { console };
  vm.createContext(ctxReal);
  vm.runInContext(moduleSrc, ctxReal, { filename: 'timeline_rx.js' });
  vm.runInContext(fs.readFileSync(dataPath, 'utf8'), ctxReal, { filename: 'data_timeline.js' });
  const F = bind(ctxReal);
  const REAL_ELEMENTS = vm.runInContext('TL_ELEMENTS', ctxReal);
  const REAL_ICD = vm.runInContext('TL_ICD', ctxReal);
  const REAL_RX = vm.runInContext('TL_RX_CONST', ctxReal);
  const mkR = () => F.tlRxCreateState();
  const apR = (st, o) => F.tlRxApply(st, o);
  const auraR = (st, ele) => st.auras[ele];

  check('真实数据：TL_ELEMENTS = [physical,hydro,pyro,cryo,electro,anemo,geo,dendro]',
    eq(REAL_ELEMENTS, ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro']));
  check('真实数据：模块读取到真实 TL_ICD / TL_RX_CONST',
    F.tlRxGetData().icd === REAL_ICD && F.tlRxGetData().rxConst === REAL_RX && Array.isArray(REAL_ICD) && REAL_ICD.length > 0);
  check('真实数据：order 键 = 1..7（1水/2火/3冰），且 2 号含 melt/overload、1 号含 vaporize',
    eq(Object.keys(REAL_RX.order).sort(), ['1', '2', '3', '4', '5', '6', '7'])
    && REAL_RX.order[2].indexOf('melt') >= 0 && REAL_RX.order[2].indexOf('overload') >= 0
    && REAL_RX.order[1].indexOf('vaporize') >= 0);
  check('真实数据：melt.consume = [[2,3,2],[3,2,0.5]]（火打冰/冰打火）',
    eq(REAL_RX.reactions.melt.consume, [[2, 3, 2], [3, 2, 0.5]]));
  check('真实数据：overload.consume = [[4,2,1],[2,4,1]]（雷打火/火打雷）',
    eq(REAL_RX.reactions.overload.consume, [[4, 2, 1], [2, 4, 1]]));

  // 1) 火附着(2U) + 冰攻击 → 融化
  {
    const st = mkR();
    apR(st, { frame: 0, element: 2, durability: 50 });           // 火 2U
    const r = apR(st, { frame: 10, element: 3, durability: 25 }); // 冰攻击
    check('真实数据：火附着 + 冰攻击 → 融化（OnMelt、增幅吃附着、冰不附着）',
      r.reaction && r.reaction.key === 'melt' && r.reaction.event === 'OnMelt'
      && r.reaction.kind === 'amplify' && r.reaction.consumedUnits === 2
      && auraR(st, 2) === null && r.attach === null && auraR(st, 3) === null);
  }
  // 2) 水附着 + 火攻击 → 蒸发
  {
    const st = mkR();
    apR(st, { frame: 0, element: 1, durability: 50 });           // 水 2U
    const r = apR(st, { frame: 10, element: 2, durability: 25 }); // 火攻击
    check('真实数据：水附着 + 火攻击 → 蒸发（OnVaporize、水附着被吃光、火不附着）',
      r.reaction && r.reaction.key === 'vaporize' && r.reaction.event === 'OnVaporize'
      && auraR(st, 1) === null && r.attach === null);
  }
  // 3) 雷附着 + 火攻击 → 超载且消耗
  {
    const st = mkR();
    apR(st, { frame: 0, element: 4, durability: 50 });           // 雷 2U
    const r = apR(st, { frame: 10, element: 2, durability: 25 }); // 火攻击
    check('真实数据：雷附着 + 火攻击 → 超载（OnOverload、消耗 1 档、GCD 6）',
      r.reaction && r.reaction.key === 'overload' && r.reaction.event === 'OnOverload'
      && r.reaction.consumedUnits === 1 && auraR(st, 4).units === 1 && r.reaction.gcd === 6);
  }
  // 4) 冰附着 + 雷攻击 → 超导
  {
    const st = mkR();
    apR(st, { frame: 0, element: 3, durability: 50 });           // 冰 2U
    const r = apR(st, { frame: 10, element: 4, durability: 25 }); // 雷攻击
    check('真实数据：冰附着 + 雷攻击 → 超导（OnSuperconduct、消耗 1 档）',
      r.reaction && r.reaction.key === 'superconduct' && r.reaction.event === 'OnSuperconduct'
      && r.reaction.consumedUnits === 1 && auraR(st, 3).units === 1);
  }
  // 5) 岩打任意附着 → 对应结晶事件
  {
    const stP = mkR();
    apR(stP, { frame: 0, element: 2, durability: 25 });          // 火 1U
    const rp = apR(stP, { frame: 10, element: 6, durability: 25 }); // 岩
    check('真实数据：岩打火附着 → 结晶 OnCrystallizePyro', rp.reaction && rp.reaction.key === 'crystallize' && rp.reaction.event === 'OnCrystallizePyro');
    const stC = mkR();
    apR(stC, { frame: 0, element: 3, durability: 25 });          // 冰 1U
    const rc = apR(stC, { frame: 10, element: 6, durability: 25 }); // 岩
    check('真实数据：岩打冰附着 → 结晶 OnCrystallizeCryo（区分元素细分名）', rc.reaction && rc.reaction.event === 'OnCrystallizeCryo');
    check('真实数据：结晶 GCD 60 / 消耗 0.5 档', rc.reaction.gcd === 60 && rc.reaction.consumedUnits === 0.5);
  }
  // 6) 扩散按元素细分事件名
  {
    const st = mkR();
    apR(st, { frame: 0, element: 2, durability: 25 });           // 火 1U
    const r = apR(st, { frame: 10, element: 5, durability: 25 }); // 风
    check('真实数据：风打火附着 → 扩散 OnSwirlPyro + 事件数组含类型名',
      r.reaction && r.reaction.key === 'swirl' && r.reaction.event === 'OnSwirlPyro'
      && eq(r.reaction.events, ['OnSwirl', 'OnSwirlPyro']) && r.reaction.consumedUnits === 0.5);
    const stE = mkR();
    apR(stE, { frame: 0, element: 4, durability: 25 });          // 雷 1U
    const re = apR(stE, { frame: 10, element: 5, durability: 25 }); // 风
    check('真实数据：风打雷附着 → 扩散 OnSwirlElectro', re.reaction && re.reaction.event === 'OnSwirlElectro');
  }
  // 7) 真实数据：原激化 → 超激化（雷草，不消耗）
  {
    const st = mkR();
    apR(st, { frame: 0, element: 7, durability: 25 });           // 草 1U
    const q = apR(st, { frame: 10, element: 4, durability: 25 }); // 雷 → 原激化
    const ag = apR(st, { frame: 20, element: 4, durability: 25 }); // 雷 → 超激化
    check('真实数据：雷打草 → 原激化 OnQuicken（不消耗草）', q.reaction && q.reaction.key === 'quicken' && auraR(st, 7) !== null);
    check('真实数据：激化状态中雷 → 超激化 OnAggravate（不消耗）',
      ag.reaction && ag.reaction.key === 'aggravate' && ag.reaction.event === 'OnAggravate' && ag.reaction.consumedUnits === 0);
  }
  // 8) 真实 TL_ICD：序列倍率 + reset 帧生效
  {
    let probe = null;
    for (let i = 0; i < REAL_ICD.length; i++) {
      const e = REAL_ICD[i];
      if (e && Array.isArray(e.ele) && e.ele.length >= 3 && Number(e.ele[0]) > 0 && Number(e.ele[1]) === 0 && Number(e.reset) > 0) {
        probe = { idx: i, entry: e };
        break;
      }
    }
    if (!probe) {
      check('真实数据：找到可用于 ICD 序列/reset 断言的 TL_ICD 条目', false, '未找到 ele[1]==0 且 reset>0 的条目');
    } else {
      const e = probe.entry;
      const reset = Number(e.reset);
      const st = mkR();
      const hits = [0, 1, 2].map((f) => apR(st, { frame: f, element: 2, durability: 25, icdIdx: probe.idx, charKey: 'RX' }));
      const expect = [0, 1, 2].map((k) => Number(e.ele[k]) > 0);
      check(`真实数据：ICD 序列前三位按 TL_ICD[${probe.idx}] 结算（${JSON.stringify(e.ele.slice(0, 3))}）`,
        hits[0].applied === expect[0] && hits[1].applied === expect[1] && hits[2].applied === expect[2],
        `applied=${hits.map((h) => h.applied)}`);
      check('真实数据：ICD 计数器随命中共推进', st.icd.get('RX|' + probe.idx).pos === 3);
      const afterReset = apR(st, { frame: reset, element: 2, durability: 25, icdIdx: probe.idx, charKey: 'RX' });
      check(`真实数据：reset=${reset} 帧后序列回到首位（倍率 ${e.ele[0]}）`,
        afterReset.applied === (Number(e.ele[0]) > 0),
        `applied=${afterReset.applied}, resetAt=${st.icd.get('RX|' + probe.idx).resetAt}`);
    }
  }
}

/* ---------------- 汇总 ---------------- */
const total = pass + fail;
console.log(`\n=== 汇总 ===`);
console.log(`断言 ${total} 项：通过 ${pass}，失败 ${fail}`);
if (fail > 0) {
  console.log('\n失败项：');
  for (const f of failures) console.log('  ✘ ' + f);
  process.exitCode = 1;
} else {
  console.log('全部通过 ✔');
}
