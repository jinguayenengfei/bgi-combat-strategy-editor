// 动作轴预览：hitlag（命中冻结帧）+ 落空判定模块自测（Q93 / Q94 / R-A18–R-A21）
// 运行：node tools/test_timeline_hitlag.mjs
//
// 覆盖：
//   0) 模块静态契约：可被 Node vm 加载、无 export / require / DOM 访问、全局 API 与防御式常量齐全
//   1) tlHlFramesOf：dur/frozen 公式（factor 0.01/0.05 × halt 0/1.8/3.6/7.2）、
//      破韧近似 HP 50% 边界（55% / 45% / 恰 50%）、CanBeDefenseHalted、IsDeployable、缺省 / 非法值兜底
//   2) tlHlApplyToAction：只后移命中帧之后的事件、命中帧及以前不动、endFrame = start + al + shifted、
//      带 tMs 的事件同步重算、不修改入参、冻结 0/负/字符串、缺省 atFrame、空事件、非法入参
//   3) tlHlApproachInit / tlHlApproachTick：世界BOSS / 秘境 = 0 且不消耗 rng、普通场景固定 rng 序列
//      （1/2 概率 0、另 1/2 均匀 0–2000ms）、1000 次分布冒烟、递减到 0 与防御式兜底
//   4) tlHlIsMiss / tlHlMissText：武器 × 动作 × 剩余接近时间组合、中文别名、wp 字段回退、文案 2 位小数
//   5) tlHlIsHitlagAction：R-A18 动作范围门控（瞄准射击 / 技能 / 爆发 / 下落 / 冲刺不启用）
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'src', 'js', 'timeline_hitlag.js');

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
const j = (v) => JSON.stringify(v === undefined ? null : v);
/** 断言实际值 === 期望值（用 JSON 比较，跨 vm realm 的数组 / 对象也安全） */
function eq(name, actual, expected, detail) {
  const ok = j(actual) === j(expected);
  return check(name, ok, ok ? (detail || '') : `${detail ? detail + '；' : ''}实际 ${j(actual)} / 期望 ${j(expected)}`);
}

/* ---------------- 加载模块（与现有 tests 相同的 vm.createContext 风格） ---------------- */
const source = fs.readFileSync(SRC, 'utf8');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(source, ctx, { filename: 'timeline_hitlag.js' });
const g = (code) => vm.runInContext(code, ctx);
const R = g(`({
  tlHlFramesOf, tlHlApplyToAction, tlHlApproachInit, tlHlApproachTick,
  tlHlIsMiss, tlHlMissText, tlHlIsHitlagAction,
  TL_HL_DEF_BREAK_HP_PCT, TL_HL_DEF_HALT_BONUS, TL_HL_APPROACH_MAX_MS
})`);
const {
  tlHlFramesOf, tlHlApplyToAction, tlHlApproachInit, tlHlApproachTick,
  tlHlIsMiss, tlHlMissText, tlHlIsHitlagAction,
  TL_HL_DEF_BREAK_HP_PCT, TL_HL_DEF_HALT_BONUS, TL_HL_APPROACH_MAX_MS,
} = R;

/* ==================================================================== */
section('0) 模块静态契约（无 DOM / 无 export / 无 require，全局 API 与常量）');

check('0.1 模块文件存在', fs.existsSync(SRC), SRC);
check('0.2 无顶层 export', !/^\s*export\s/m.test(source));
check('0.3 无顶层 import', !/^\s*import\s/m.test(source));
check('0.4 无 require(', !/\brequire\s*\(/.test(source));
check('0.5 无 document. 访问', !/\bdocument\s*\./.test(source));
check('0.6 无 window. 访问', !/\bwindow\s*\./.test(source));
check('0.7 无 localStorage 访问', !/\blocalStorage\b/.test(source));
check('0.8 vm 里加载后 7 个 API 都是全局函数',
  ['tlHlFramesOf', 'tlHlApplyToAction', 'tlHlApproachInit', 'tlHlApproachTick',
    'tlHlIsMiss', 'tlHlMissText', 'tlHlIsHitlagAction']
    .every((name) => g(`typeof ${name}`) === 'function'));
eq('0.9 TL_HL_DEF_BREAK_HP_PCT = 0.5', TL_HL_DEF_BREAK_HP_PCT, 0.5);
eq('0.10 TL_HL_DEF_HALT_BONUS = 3.6', TL_HL_DEF_HALT_BONUS, 3.6);
eq('0.11 TL_HL_APPROACH_MAX_MS = 2000', TL_HL_APPROACH_MAX_MS, 2000);

/* ==================================================================== */
section('1) tlHlFramesOf：dur/frozen 公式与破韧边界（R-A18 / R-A19 / Q93）');

/* ---- 1.1 基础公式：frozen = ceil(dur × (1 − factor))，dur = haltFrames（HP 满血 → 不加 3.6） ---- */
eq('1.1 halt 1.8 / factor 0.01 → ceil(1.8×0.99)=2', tlHlFramesOf({ haltFrames: 1.8, factor: 0.01 }, 1), 2);
eq('1.2 halt 1.8 / factor 0.05 → ceil(1.8×0.95)=2', tlHlFramesOf({ haltFrames: 1.8, factor: 0.05 }, 1), 2);
eq('1.3 halt 3.6 / factor 0.01 → ceil(3.6×0.99)=ceil(3.564)=4', tlHlFramesOf({ haltFrames: 3.6, factor: 0.01 }, 1), 4);
eq('1.4 halt 3.6 / factor 0.05 → ceil(3.6×0.95)=ceil(3.42)=4', tlHlFramesOf({ haltFrames: 3.6, factor: 0.05 }, 1), 4);
eq('1.5 halt 7.2 / factor 0.01 → ceil(7.2×0.99)=ceil(7.128)=8', tlHlFramesOf({ haltFrames: 7.2, factor: 0.01 }, 1), 8);
eq('1.6 halt 7.2 / factor 0.05 → ceil(7.2×0.95)=ceil(6.84)=7', tlHlFramesOf({ haltFrames: 7.2, factor: 0.05 }, 1), 7);
eq('1.7 整数边界 halt 4 / factor 0.25 → ceil(3)=3', tlHlFramesOf({ haltFrames: 4, factor: 0.25 }, 1), 3);
eq('1.8 halt 4 / factor 0.001 → ceil(3.996)=4', tlHlFramesOf({ haltFrames: 4, factor: 0.001 }, 1), 4);
check('1.9 frozen 恒为非负整数', [1.2, 3.6, 7.2].every((h) => Number.isInteger(tlHlFramesOf({ haltFrames: h, factor: 0.01 }, 1))));

/* ---- 1.2 破韧近似（Q93：命中时刻敌人 HP < 50% 视为已破韧，严格小于） ---- */
eq('1.10 已破韧（HP 45%）+ canBeDefenseHalted → dur=3.6+3.6=7.2 → ceil(7.128)=8',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true }, 0.45), 8);
eq('1.11 未破韧（HP 55%）+ canBeDefenseHalted → 不加 3.6 → 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true }, 0.55), 4);
eq('1.12 HP 恰 50%（边界，严格 < 才算破韧）→ 不加 3.6 → 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true }, 0.5), 4);
eq('1.13 HP 缺失 → 视为满血（未破韧）→ 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true }, undefined), 4);
eq('1.14 canBeDefenseHalted=false + HP 45% → 不加 3.6 → 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: false }, 0.45), 4);
eq('1.15 误传百分数 45（而非 0.45）→ 不当作破韧 → 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true }, 45), 4);

/* ---- 1.3 IsDeployable（gcsim：该 hit 的 hitlag 不作用于施放者） ---- */
eq('1.16 isDeployable=true → 0（即使已破韧且可防打断）',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true, isDeployable: true }, 0.45), 0);
eq('1.17 isDeployable=false 不拦截 → 8',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, canBeDefenseHalted: true, isDeployable: false }, 0.45), 8);

/* ---- 1.4 缺省 / 非法值兜底 ---- */
eq('1.18 hitlagInfo=null → 0', tlHlFramesOf(null, 0.45), 0);
eq('1.19 hitlagInfo={} → 0', tlHlFramesOf({}, 0.45), 0);
eq('1.20 haltFrames=0 → 0（R-A18：HitlagHaltFrames=0 = 该 hit 无 hitlag）', tlHlFramesOf({ haltFrames: 0 }, 1), 0);
eq('1.21 haltFrames 负数 → 0', tlHlFramesOf({ haltFrames: -2 }, 1), 0);
eq('1.22 haltFrames 缺失但 canBeDefenseHalted + 已破韧 → 0（“缺省 → 0”优先于 +3.6）',
  tlHlFramesOf({ canBeDefenseHalted: true }, 0.4), 0);
eq('1.23 haltFrames 显式 0 + canBeDefenseHalted + 已破韧 → 0（R-A18 简化，不因 +3.6 生效）',
  tlHlFramesOf({ haltFrames: 0, factor: 0.01, canBeDefenseHalted: true }, 0.4), 0);
eq('1.24 factor 缺省 = 0 → 整段冻结 ceil(3.6)=4', tlHlFramesOf({ haltFrames: 3.6 }, 1), 4);
eq('1.25 factor 显式 0 → 整段冻结 4', tlHlFramesOf({ haltFrames: 3.6, factor: 0 }, 1), 4);
eq('1.26 factor=1 → 0（完全抵消，不施加）', tlHlFramesOf({ haltFrames: 3.6, factor: 1 }, 1), 0);
eq('1.27 factor=1.5 防御式截断到 1 → 0', tlHlFramesOf({ haltFrames: 3.6, factor: 1.5 }, 1), 0);
eq('1.28 factor=-0.1 防御式截断到 0 → ceil(3.6)=4', tlHlFramesOf({ haltFrames: 3.6, factor: -0.1 }, 1), 4);
eq('1.29 字符串数值容错（halt "3.6" / factor "0.01"）', tlHlFramesOf({ haltFrames: '3.6', factor: '0.01' }, 1), 4);
eq('1.30 isDeployable=1（数据侧 hxd flags bit1 的 0/1 口径）→ 0',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, isDeployable: 1 }, 1), 0);
eq('1.31 isDeployable=0 → 不拦截 → 4',
  tlHlFramesOf({ haltFrames: 3.6, factor: 0.01, isDeployable: 0 }, 1), 4);

/* ==================================================================== */
section('2) tlHlApplyToAction：动作时间线后移（R-A19）');

const timing = {
  startFrame: 100,
  al: 60,
  events: [
    { frame: 105, kind: 'cooldown' },                       // 命中帧之前：不动
    { frame: 110, kind: 'hit', hmIdx: 0, tMs: 1833 },       // 命中帧本身：不动
    { frame: 140, kind: 'effectAdd', efIdx: 1, tMs: 2333 }, // 命中帧之后：后移 5 → 145 / tMs 2417
    { frame: 150, kind: 'hit', hmIdx: 1 },                  // 命中帧之后：后移 5 → 155
  ],
};
const timingSnapshot = j(timing);
const out = tlHlApplyToAction(timing, 5, 110);

eq('2.1 startFrame 不变（动作起点不后移）', out.startFrame, 100);
eq('2.2 al 保持基础动画时长（不含冻结）', out.al, 60);
eq('2.3 endFrame = startFrame + al + shifted = 165', out.endFrame, 165);
eq('2.4 shifted = 实际冻结帧数 5', out.shifted, 5);
check('2.5 返回新的 events 数组（不是入参同一数组）', out.events !== timing.events);
eq('2.6 events 长度不变', out.events.length, 4);
eq('2.7 命中帧之前的事件不动（105）', out.events[0].frame, 105);
eq('2.8 命中帧本身不动（110）', out.events[1].frame, 110);
eq('2.9 命中帧之后的 effectAdd 后移（140→145）', out.events[2].frame, 145);
eq('2.10 命中帧之后的 hit 后移（150→155）', out.events[3].frame, 155);
eq('2.11 未后移事件的 tMs 不变（1833）', out.events[1].tMs, 1833);
eq('2.12 后移事件带 tMs 时同步重算（2333→2417 = round(145×1000/60)）', out.events[2].tMs, 2417);
eq('2.13 事件其它字段原样保留（kind / efIdx）', [out.events[2].kind, out.events[2].efIdx], ['effectAdd', 1]);
check('2.14 不修改入参（原 timing 整体不变）', j(timing) === timingSnapshot);
check('2.15 输出事件都是新对象（浅拷贝）', out.events.every((e, i) => e !== timing.events[i]));

/* ---- 2.2 边界：冻结 0 / 负 / 字符串、缺省 atFrame、空事件、非法入参 ---- */
const out0 = tlHlApplyToAction(timing, 0, 110);
eq('2.16 frozen=0 → 事件帧全部不变', out0.events.map((e) => e.frame), [105, 110, 140, 150]);
eq('2.17 frozen=0 → endFrame 不变（160）、shifted 0', [out0.endFrame, out0.shifted], [160, 0]);
const outNeg = tlHlApplyToAction(timing, -3, 110);
eq('2.18 frozen 负数按 0 处理', [outNeg.shifted, outNeg.endFrame, outNeg.events[2].frame], [0, 160, 140]);
const outStr = tlHlApplyToAction(timing, '5', 110);
eq('2.19 frozen 字符串 "5" 容错', [outStr.shifted, outStr.events[2].frame], [5, 145]);
const outDef = tlHlApplyToAction(timing, 5);
eq('2.20 缺省 atFrame = startFrame → startFrame 之后的事件全部后移',
  outDef.events.map((e) => e.frame), [110, 115, 145, 155]);
eq('2.21 缺省 atFrame 时命中帧参数不影响 endFrame', outDef.endFrame, 165);
const outFar = tlHlApplyToAction(timing, 5, 200);
eq('2.22 atFrame 晚于所有事件 → 只有动作结束帧后移（事件帧不变）',
  [outFar.events.map((e) => e.frame), outFar.endFrame, outFar.shifted], [[105, 110, 140, 150], 165, 5]);
const outEmpty = tlHlApplyToAction({ startFrame: 10, al: 20, events: [] }, 3, 12);
eq('2.23 空事件 → endFrame = 10+20+3、events 为空数组', [outEmpty.endFrame, outEmpty.events, outEmpty.shifted], [33, [], 3]);
const outNull = tlHlApplyToAction(null, 5);
eq('2.24 actionTiming=null → 全 0 + endFrame = shifted', [outNull.startFrame, outNull.al, outNull.endFrame, outNull.events], [0, 0, 5, []]);
const outCoerce = tlHlApplyToAction({ startFrame: '100', al: '60', events: [{ frame: '140', kind: 'hit' }] }, 4, 110);
eq('2.25 帧号字符串容错（frame "140" → 144、startFrame "100" → 100）',
  [outCoerce.startFrame, outCoerce.al, outCoerce.events[0].frame, outCoerce.endFrame], [100, 60, 144, 164]);
const outNoAt = tlHlApplyToAction({ startFrame: 0, al: 10, events: [{ frame: 0, kind: 'hit' }] }, 2, 0);
eq('2.26 frame === atFrame 的事件不动（0）', outNoAt.events[0].frame, 0);

/* ==================================================================== */
section('3) tlHlApproachInit / tlHlApproachTick：剩余接近时间（R-A20 / R-E5）');

/** 固定 rng 序列（返回 seq[i]，耗尽后返回 0）；calls() 记录消耗次数 */
function mkRng(seq) {
  const st = { i: 0 };
  const rng = () => { const v = seq[st.i]; st.i++; return v === undefined ? 0 : v; };
  rng.calls = () => st.i;
  return rng;
}
/** 确定性伪随机（mulberry32，与 timeline_core 的口径一致，仅测试用） */
function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- 3.1 世界BOSS / 秘境：固定 0 且不消耗 rng ---- */
const rWb = mkRng([0.9, 0.9]);
eq('3.1 worldboss 场景 → 0', tlHlApproachInit(rWb, { scene: 'worldboss' }), 0);
eq('3.2 worldboss 不消耗 rng（调用 0 次）', rWb.calls(), 0);
const rDm = mkRng([0.9, 0.9]);
eq('3.3 domain 场景 → 0', tlHlApproachInit(rDm, { scene: 'domain' }), 0);
eq('3.4 domain 不消耗 rng（调用 0 次）', rDm.calls(), 0);
eq('3.5 worldboss + 缺省 rng 也不报错 → 0', tlHlApproachInit(undefined, { scene: 'worldboss' }), 0);
eq('3.6 普通场景 + 缺省 rng → 0（防御式，不猜随机数）', tlHlApproachInit(undefined, {}), 0);

/* ---- 3.7 普通场景固定 rng 序列（1/2 概率 0、另 1/2 均匀 0–2000ms） ---- */
const rSeq = mkRng([0.49, 0.75, 0.25, 0.9, 0.0, 0.5, 0.5, 0.8, 0.1234]);
eq('3.7 普通场景 rng=0.49（<0.5）→ 0', tlHlApproachInit(rSeq, { scene: 'overworld' }), 0);
eq('3.8 rng=0.75（≥0.5）+ 0.25 → round(0.25×2000)=500', tlHlApproachInit(rSeq, { scene: 'overworld' }), 500);
eq('3.9 rng=0.9 + 0.0 → 0（非零分支的下界）', tlHlApproachInit(rSeq, { scene: 'overworld' }), 0);
eq('3.10 rng=0.5（边界，取非零分支）+ 0.5 → 1000', tlHlApproachInit(rSeq, { scene: 'overworld' }), 1000);
eq('3.11 缺省 opts（overworld）+ rng=0.8 + 0.1234 → 247', tlHlApproachInit(rSeq), 247);
eq('3.12 rng 消耗 9 次（0 分支 1 次 + 非零分支 2 次 ×4）', rSeq.calls(), 9);
check('3.13 返回值都是整数 ms', [0, 500, 0, 1000, 247].every((v) => Number.isInteger(v)));

/* ---- 3.8 1000 次分布冒烟（确定性 seed，断言用区间而非硬编码，避免脆弱） ---- */
const rngD = mulberry32(20261212);
let zeros = 0, nonzeroN = 0, nonzeroSum = 0, minV = Infinity, maxV = -Infinity, allInt = true;
for (let i = 0; i < 1000; i++) {
  const v = tlHlApproachInit(rngD, { scene: 'overworld' });
  if (!Number.isInteger(v) || v < 0 || v > TL_HL_APPROACH_MAX_MS) allInt = false;
  if (v === 0) zeros++; else { nonzeroN++; nonzeroSum += v; }
  if (v < minV) minV = v;
  if (v > maxV) maxV = v;
}
check('3.14 1000 次采样全部是 [0,2000] 的整数', allInt);
check(`3.15 零值比例 ≈ 1/2（${zeros}/1000）`, zeros >= 430 && zeros <= 570);
check(`3.16 非零样本均值 ≈ 1000ms（${(nonzeroSum / nonzeroN).toFixed(1)}）`, Math.abs(nonzeroSum / nonzeroN - 1000) <= 150);
check(`3.17 采样覆盖到接近上限（max=${maxV}）`, maxV >= 1900);
check('3.18 采样覆盖到接近下限（min=0，非零分支也能取到 0）', minV === 0);

/* ---- 3.9 递减 ---- */
eq('3.19 2000 - 500 → 1500', tlHlApproachTick(2000, 500), 1500);
eq('3.20 500 - 500 → 0', tlHlApproachTick(500, 500), 0);
eq('3.21 100 - 500 → 0（不会变负）', tlHlApproachTick(100, 500), 0);
eq('3.22 0 - 0 → 0', tlHlApproachTick(0, 0), 0);
eq('3.23 负 dt 不回涨（100 - (-5) → 100）', tlHlApproachTick(100, -5), 100);
eq('3.24 负数剩余 → 0', tlHlApproachTick(-50, 10), 0);
eq('3.25 NaN 兜底 → 0', tlHlApproachTick(NaN, 100), 0);
eq('3.26 字符串数值容错（"2000" - "500"）', tlHlApproachTick('2000', '500'), 1500);
check('3.27 一帧一帧递减（1000ms 减 1 帧 ≈ 983.33ms）',
  Math.abs(tlHlApproachTick(1000, 1000 / 60) - (1000 - 1000 / 60)) < 1e-9);
eq('3.28 多帧累计递减到 0', tlHlApproachTick(tlHlApproachTick(tlHlApproachTick(2000, 1000), 1000), 1000), 0);

/* ==================================================================== */
section('4) tlHlIsMiss / tlHlMissText：落空判定与文案（R-A21 / Q94）');

/* ---- 4.1 命中落空的正例：单手剑 / 双手剑 / 长柄武器 × 普攻 / 重击，剩余接近时间 > 0 ---- */
check('4.1 sword + attack + 800ms → 落空', tlHlIsMiss({ weapon: 'sword', action: 'attack', approachRemainMs: 800 }) === true);
check('4.2 claymore + charge + 1ms → 落空', tlHlIsMiss({ weapon: 'claymore', action: 'charge', approachRemainMs: 1 }) === true);
check('4.3 polearm + attack + 2000ms → 落空', tlHlIsMiss({ weapon: 'polearm', action: 'attack', approachRemainMs: 2000 }) === true);
check('4.4 中文武器「单手剑」+ 中文动作「普攻」→ 落空', tlHlIsMiss({ weapon: '单手剑', action: '普攻', approachRemainMs: 800 }) === true);
check('4.5 中文武器「双手剑」+ 中文动作「重击」→ 落空', tlHlIsMiss({ weapon: '双手剑', action: '重击', approachRemainMs: 1 }) === true);
check('4.6 中文武器「长柄武器」+ attack → 落空', tlHlIsMiss({ weapon: '长柄武器', action: 'attack', approachRemainMs: 2000 }) === true);
check('4.7 wp 字段回退（数据侧 data_timeline.js 口径）→ 落空', tlHlIsMiss({ wp: 'sword', action: 'attack', approachRemainMs: 1 }) === true);
check('4.8 字符串数值容错（approachRemainMs "800"）→ 落空',
  tlHlIsMiss({ weapon: 'sword', action: 'attack', approachRemainMs: '800' }) === true);

/* ---- 4.2 负例：其它武器 / 其它动作 / 剩余接近时间 <= 0 / 缺字段 ---- */
check('4.9 弓（bow）+ 普攻 → 恒命中', tlHlIsMiss({ weapon: 'bow', action: 'attack', approachRemainMs: 800 }) === false);
check('4.10 法器（catalyst）+ 重击 → 恒命中', tlHlIsMiss({ weapon: 'catalyst', action: 'charge', approachRemainMs: 800 }) === false);
check('4.11 单手剑 + 瞄准射击（aim）→ 恒命中', tlHlIsMiss({ weapon: 'sword', action: 'aim', approachRemainMs: 800 }) === false);
check('4.12 单手剑 + 技能（skill）→ 恒命中', tlHlIsMiss({ weapon: 'sword', action: 'skill', approachRemainMs: 800 }) === false);
check('4.13 单手剑 + 爆发（burst）→ 恒命中', tlHlIsMiss({ weapon: 'sword', action: 'burst', approachRemainMs: 800 }) === false);
check('4.14 双手剑 + 下落（high_plunge）→ 恒命中', tlHlIsMiss({ weapon: 'claymore', action: 'high_plunge', approachRemainMs: 800 }) === false);
check('4.15 长柄武器 + 下落（low_plunge）→ 恒命中', tlHlIsMiss({ weapon: 'polearm', action: 'low_plunge', approachRemainMs: 800 }) === false);
check('4.16 单手剑 + 冲刺（dash）→ 恒命中', tlHlIsMiss({ weapon: 'sword', action: 'dash', approachRemainMs: 800 }) === false);
check('4.17 剩余接近时间 = 0 → 命中', tlHlIsMiss({ weapon: 'sword', action: 'attack', approachRemainMs: 0 }) === false);
check('4.18 剩余接近时间 < 0 → 命中（防御式）', tlHlIsMiss({ weapon: 'sword', action: 'attack', approachRemainMs: -200 }) === false);
check('4.19 剩余接近时间字段缺失 → 命中', tlHlIsMiss({ weapon: 'sword', action: 'attack' }) === false);
check('4.20 武器字段缺失 → 命中', tlHlIsMiss({ action: 'attack', approachRemainMs: 800 }) === false);
check('4.21 动作字段缺失 → 命中', tlHlIsMiss({ weapon: 'sword', approachRemainMs: 800 }) === false);
check('4.22 入参 null → 命中', tlHlIsMiss(null) === false);
check('4.23 入参 {} → 命中', tlHlIsMiss({}) === false);

/* ---- 4.3 文案（2 位小数，全角括号） ---- */
eq('4.24 2000ms → 2.00 s', tlHlMissText(2000), '落空（剩余接近时间 2.00 s）');
eq('4.25 1234ms → 1.23 s', tlHlMissText(1234), '落空（剩余接近时间 1.23 s）');
eq('4.26 567ms → 0.57 s', tlHlMissText(567), '落空（剩余接近时间 0.57 s）');
eq('4.27 0ms → 0.00 s', tlHlMissText(0), '落空（剩余接近时间 0.00 s）');
eq('4.28 负值兜底 → 0.00 s', tlHlMissText(-100), '落空（剩余接近时间 0.00 s）');
eq('4.29 NaN 兜底 → 0.00 s', tlHlMissText(NaN), '落空（剩余接近时间 0.00 s）');
eq('4.30 字符串数值容错（"1500"）→ 1.50 s', tlHlMissText('1500'), '落空（剩余接近时间 1.50 s）');

/* ==================================================================== */
section('5) tlHlIsHitlagAction：R-A18 动作范围门控');

for (const a of ['attack', 'charge', '普攻', '重击']) {
  check(`5.1 启用 hitlag 的动作：${a}`, tlHlIsHitlagAction(a) === true);
}
for (const a of ['aim', 'skill', 'burst', 'high_plunge', 'low_plunge', 'dash', 'jump', 'walk', 'wait', 'delay', 'swap']) {
  check(`5.2 不启用 hitlag 的动作：${a}`, tlHlIsHitlagAction(a) === false);
}
check('5.3 空串 / null / undefined 都不启用', tlHlIsHitlagAction('') === false && tlHlIsHitlagAction(null) === false && tlHlIsHitlagAction(undefined) === false);

/* ==================================================================== */
console.log(`\n=== 测试结果：${pass} 通过 / ${fail} 失败 ===`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
  process.exitCode = 1;
} else {
  console.log('全部通过 ✔');
}
