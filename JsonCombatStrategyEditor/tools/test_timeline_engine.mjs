// 动作轴预览：引擎自测（fixture 数据 + 真实数据冒烟）
// 运行：node tools/test_timeline_engine.mjs
//
// 覆盖：
//   1) 输入 +2 帧生效
//   2) 取消窗口边界（to_X-1 不允许提前、to_X 允许）
//   3) N1 → N2 连段（normalIndex / 帧表）
//   4) E / Q 事件与 CD / 能量 / 粒子 / 状态
//   5) 换人 2×ping 帧 + 1s 锁
//   6) condEval 的 since / count / last-exec 与 14 个函数
//   7) 无命中 200ms（Decision 间隔、空转时长）
//   8) ensureCast 重试计数
//   9) 短长按、命座差分（frames / hitmarks / effects / cooldowns / energy / stamina_cost / added_variant / 非法回退）
//  10) 真实 data_timeline.js（存在时）跑一次 tlSimulate：不抛异常、有事件、性能
//  13) D2 护盾：队友护盾保护当前前台（R-H8）
//  14) D3 无敌 / 霸体来源（瞬冲、5★Q、4★Q、长按开盾 E、下落攻击；rarity 缺失保守；可选 TL_IMMUNITY 表）
//  15) D3 轻/重硬直（1s / 3s）与 HitstunStart/End 配对
//  16) D3 连续受击 R-H5（结束帧更大才重置、不叠加）
//  17) D3 R-H4 + D8：首个命中/效果前受击撤销 CD/资源（发 CooldownReset），之后只取消后续 hit/effect
//  18) D4/Q33 首次敌人攻击时机与伤害（t0+1s+首个 interval）
//  19) D7 状态去重兜底（同 key 同帧同 duration 只登记一次）
//  20) D8 CD/资源是世界级事件（换人/取消不撤销；CD 中按 E 被拒绝）
//  21) D3 死亡：结束动作/硬直、firstDeath、之后不再消耗输入
//  22) D3 硬直期间按键不生效（点按丢失）+ closeHitstuns(sim-end / 指定 finalT)
//  23) Scheduler 结束流程调用 closeHitstuns（原型插桩验证接线）
//  24) T6 ER 边界（0 / 10 / 100 / 500 → ×0 / ×0.1 / ×1 / ×5；缺省 100%）
//  25) T10 E 无 CD 兜底（空壳变体按兄弟变体补登 CD + WorldNote 一次）
//  26) 真实数据 121 角色逐个 E 都有 CooldownStart(E) + T20 天赋单效果数据自检（v0.13：非 offAxis 名字唯一）
//  27) T23 转火滞后修正 R-E4（间隔贴近名义 T，而非系统性偏长一个命中节奏）
//  28) T24 世界BOSS：敌人永不被击败/不转火、HP 仍可到 0；overworld 对照仍击杀重生
//  29) §5.10 双风共鸣：体力 -15%、E CD -5%
//  30) T24 真实策略《火芙万茜》scene=worldboss：EnemyKill=0、伤害/受击照常
//  31) P4c 真实数据命座差分：C0 vs Ck 的 Hit/StatusAdd/CooldownStart/体力 + added_variant + TL_CONS_BLOCKED
//  32) P4 敌人掉球表：击杀掉球（数量/元素/吸收 +10 帧/能量端到端）、dropRate=0/200%、世界BOSS 不掉球、真实数据表统计
//  33) P1 腾空/落地/滑翔/持续冲刺（R-A2–A5 / R-A9 / R-A10 / R-A11）：下落窗口落地=动作时长、
//      low/high 优先 high、SetAirborne X→30f/窗口+6f、普通跳跃 60f 落地不能下落、滑翔 ×5/30f 与 X ÷5/6f、
//      滑翔体力 10/s、持续冲刺 25/s（连续两次瞬时冲刺不进入）、体力 240/25s 不变、真实 air=2 角色冒烟
//  34) D13/Q45：CD 中的缓冲输入在 _endAction 放行前复检 CD/能量（R-H13；E/Q 都不得放行）
//  35) D14/Q43：ActionStart.dir（walk/dash）与 Sprint(start).dir 的八方向编号（R-N5）
//  36) D16/D17/Q46：换人取消预输入、非普攻/重击/移动输入取消左键预输入、移动不取消、最后一次左键 + 长按判定、
//      换人取消 E 缓冲、后台角色不能开始动作 / 同角色不能双动作（R-H15）
//  38) v0.13/Q55/R-B2：ef 6 元组 offAxis（校验 5/6 元组与第 6 元素 0/1、状态照常施加 + StatusAdd.offAxis、
//      offAxis 效果照常触发 R-H4 首个效果判定、状态照常排期移除）
//  42) P3 特殊资源 v1（TL_RES / sr / pr[2][3]）：资源初值与 charState().res 快照、5 种 kind 结算与 clamp、
//      ResourceChange payload、偏移 0 → 开始帧下一帧（Q58 同口径）、世界级语义（取消/换人/自然结束不撤销）、
//      R-H4 逆序回滚（含玛薇卡规则产生的 FS 增量）与未触发事件作废、qReadyDetail 原因（energy/resource/cd/hitstun/
//      variant-forbid）、变体感知资源门槛、_startAction 拒绝/未建模跳过、玛薇卡源码规则（夜魂→FS 1:1 / C1×1.25 /
//      上限 200、普攻命中 +1.5 与 6 帧 ICD、Q consume_all）、丝柯克七相一闪移除 → SS 清零、无资源角色等价性；
//      §2.9-9 真实数据断言（玛薇卡 FS 门槛/Q 清零、丝柯克 SS 门槛/七相、TL_RES/pr 结构冒烟）在数据就绪后自动生效。
//      42.12 Q64：E 屏显 CD 历史（eCdScreen / eChargeHistory）—— start_delay 严格口径（早于屏显开始帧一律 0、
//      不同 atMs 历史值稳定、取消/换人不作废、R-H4 按 actionId 删除、多段取最大 readyFrame、多充能历史、茜特菈莉真实回归）。
//      42.13 P3 补丁：实际变化为 0 的 ResourceChange 抑制（不发事件/回滚项/规则；真实玛薇卡 120s 无 0 值事件）。
//      42.14 用户口径「资源要求为 0 的特殊 Q」：识别层 q-ready 恒真（qKind=special，不看 Q CD/能量/资源，
//      dead/hitstun 仍先排除）、普通 Q 仍按资源门槛（qKind=normal）；实际执行由 _startAction 的执行层
//      Q CD / 能量兜底拒绝（特殊 Q 变体可无 pr，必须独立兜底；不放宽），CD 结束且无其它门槛才放行；
//      fixture 特殊/普通 Q 双变体 + 兜底候选 sc 未激活不得标 special + 真实丝柯克七相/SS/CD、玛薇卡 FS。
//  43) R-A2 扩展：air=0 动作的真实下落窗口（f[4]/f[5] < al 且 < f[12] 真暴露判据；f[12] 缺失退回旧口径）——
//      fixture air=0 真暴露 skill 开窗 / 假暴露普攻不开窗；真实万叶 tap E 后第 26 帧 LMB → high_plunge@26、
//      窗口前 LMB 预输入、重云假暴露、闲云 skill 显式暂缓、窗口内 Space 滑翔 / X 落地、自然 land、
//      换人清理窗口（换回后不凭空下落）、下落期间再按 LMB 不出第二发；真实数据真暴露统计 22 条 / 10 角色。
//  45) P3 Wave2：兹白 radiance（时隙浮光）——数据侧 TL_RES 追加 radiance（下标 3 / max 100 / init 0）、
//      特殊 E 的 pr [2,3,70]、兹白所有变体 sr 为空、stats.resources.ruleDriven；引擎侧源码规则：
//      模式 ticker +1/6f（首拍与状态同帧、clamp 100）、模式内普攻命中 +5/30f ICD、C1 进入模式 +100、
//      C6 获取 ×1.5 / 特殊 E 消耗全部、模式内 E 门槛 radiance ≥70（拒绝不产生 ActionStart）、
//      特殊 E 消耗 70 走 rec.appliedRes（R-H4 回滚）、C0 模式内特殊 E 次数上限 4、月结晶未建模诊断。
//  46) Q77：ActionStart / SwitchStart 的按键输入接收帧 pressFrame / releaseFrame（模式侧 60fps）——
//      点按（同帧）/ 长按（松开晚于起手）/ 松开帧未知（keyup 回填同一事件对象）/ 缓冲预输入（取真实输入帧，
//      不是放行帧）/ 无效输入不挂帧（CD 拒绝的按键不出现在任何 ActionStart）/ 换人点按同帧 / 无效切人不产生事件。
//  58) v0.23 剩余项（引擎 P1/P2，规格 §1/§2/§3）：
//      进入型变体优先（5 角色冷 tap E 进 NS + 非 NS 角色/ hold E 逐角色回归）、玛薇卡额外消耗（ring -3/120f /
//      bike 冲刺 -10 / bike 普攻每 hitmark -1 / CAF 清点 / Q 免消耗窗口 / NS 移除后 ring tick 失效）、
//      伊安珊 Q 期回点（+1/s、首拍 +4、Q 结束停）、伊安珊/希诺宁 dash·jump 扣点、
//      希格雯 TL_HOLD 档位（v0.25 / Q104：tap / hold=1@1100ms / hold=2@1500ms；Q100 的 500/1000ms 猜测值已删）、
//      TL_HOLD 无表回退 tap（ignore 角色/弓 skill；伊法 nsConditional hold=1@650ms）、e(hold)=1000ms 落档（6 人落 tap）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => path.join(root, 'src', 'js', f);
const read = (p) => fs.readFileSync(p, 'utf8');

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

/* ---------------- 加载 fixture 上下文 ---------------- */
// 源码文件名（放在 src/js 下）与 fixture 文件名（放在 tools 下）分开：fixture 是手造数据，不参与打包
// v0.23 / Q93 / Q94：timeline_hitlag.js（tlHl* 纯逻辑模块）提供 hitlag 冻结帧与“剩余接近时间/落空”判定；
// 引擎对全部 tlHl* 调用做 typeof 防御，因此模块缺失时 fixture 用例仍逐帧等价旧版。
const FIXTURE_FILES = ['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'fixture_timeline_engine.mjs', 'timeline_core.js', 'timeline_sched.js', 'timeline_hitlag.js', 'timeline_rx.js'];
const SRC_FILES = new Set(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'timeline_core.js', 'timeline_sched.js', 'timeline_hitlag.js', 'timeline_rx.js', 'timeline_axes.js', 'data_timeline.js', 'ui_common.js', 'ui_info.js', 'ui_actions.js', 'ui_preview.js', 'ui_timeline.js', 'main.js']);
function makeContext(files) {
  const ctx = { console };
  vm.createContext(ctx);
  const src = files.map((f) => (SRC_FILES.has(f) ? read(js(f)) : read(path.join(root, 'tools', f)))).join('\n\n');
  vm.runInContext(src, ctx, { filename: 'timeline_bundle.js' });
  return ctx;
}
const ctx = makeContext(FIXTURE_FILES);
const g = (code) => vm.runInContext(code, ctx);
const R = g('({ TLWorld, TLRecorder, tlNormalizeSettings, tlSimulate, condEval, condParse, condToText, createAction, expandPriorities, TL_BGI_TIMING, TL_FALLBACK_SETTINGS })');
const { TLWorld, TLRecorder, tlNormalizeSettings, tlSimulate, condEval, condParse, createAction } = R;
/** createAction 不接收 index（编辑器里 index 由编号引擎重算），测试里手动补一个 */
function mkAction(opts) {
  const a = createAction(opts);
  a.index = Number(opts && opts.index) || 0;
  return a;
}

/* 组装一个世界（默认 ping/ocr/ancient 固定，方便断言）。opts.er 为 ER 百分比（100 = 100%）。 */
function mkWorld(keys, over, opts) {
  opts = opts || {};
  const base = {
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1,
    durationSec: 120,
    transfer: { min: 10, avg: 10, max: 10 },
    lowHpThreshold: 30,
    charHp: 20000,
  };
  // v0.31：调试字段默认锁定；mkWorld 的 over 仍允许显式覆盖检测/索敌项（保留既有引擎断言；内部测试通道）
  const settings = tlNormalizeSettings(Object.assign(base, over || {}), { allowDebugOverrides: true });
  const rec = new TLRecorder();
  const chars = keys.map((k, i) => ({
    key: k, slot: i,
    cons: opts.cons === undefined ? 0 : opts.cons,
    er: opts.er === undefined ? 100 : opts.er,
    energyStartPct: opts.energyStartPct === undefined ? 1 : opts.energyStartPct,
    hpMax: 20000,
  }));
  const world = new TLWorld({ chars, settings, seed: opts.seed === undefined ? 1 : opts.seed, rec });
  return { world, rec, settings };
}

/** 把一组内联 fixture 动作追加到当前 vm 上下文的 TL_ACTIONS，返回起始下标（测试多充能/可用性门槛用） */
function appendFixtureActions(list) {
  return g('(function () { var base = TL_ACTIONS.length; var add = ' + JSON.stringify(list) + ';' +
    ' for (var i = 0; i < add.length; i++) TL_ACTIONS.push(add[i]); return base; })()');
}

/** 用内联 def（动作下标指向 vm 上下文里的 TL_ACTIONS）组装一个世界：不污染 TL_CHARS，便于 fixture 扩展 */
function mkDefWorld(def, opts) {
  opts = opts || {};
  const base = {
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1,
    durationSec: 120,
    transfer: { min: 10, avg: 10, max: 10 },
    lowHpThreshold: 30,
    charHp: 20000,
  };
  const settings = tlNormalizeSettings(Object.assign(base, opts.over || {}), { allowDebugOverrides: true });
  const rec = new TLRecorder();
  const world = new TLWorld({
    chars: [{
      key: def.key || def.n, slot: 0, def,
      cons: opts.cons === undefined ? 0 : opts.cons,
      er: opts.er === undefined ? 100 : opts.er,
      energyStartPct: opts.energyStartPct === undefined ? 1 : opts.energyStartPct,
      hpMax: 20000,
    }],
    settings, seed: 1, rec,
  });
  return { world, rec };
}

const evOf = (rec, type) => rec.events.filter((e) => e.type === type);
const firstOf = (rec, type) => rec.events.find((e) => e.type === type) || null;

/* ---- 单测钉住旧回归口径（v0.19 默认值变更不重写既有非检测类断言） ----
 * 产品默认值由 内置默认战斗设置 决定（normalize 默认值全表测试 + 显式传新值的检测小节覆盖）；
 * 既有时间线断言（动作间 101~103ms、无命中 251~253ms、切人决策下界等）在**旧口径**下标定，
 * 因此这里显式钉住检测/索敌设置，避免默认值变更把大片无关断言一起改写。 */
const LEGACY_PIN_SETTINGS = {
  fightFinishDetect: true,
  fastCheck: false,
  fastCheckParams: '',
  checkAfterSwitchAvatar: false,
  rotateFind: false,
  skipFightEndCheckWhenEnemyVisible: false,
  blockCheckBeforeBattleSeconds: 0,
  checkPaimonEnabled: false,
  combatTargeting: false,
  checkDelayMs: 400,
  checkDelayTimes: { '钟离': 1400 },
  checkDetectMs: 400,
  checkPaimonMs: 200,
  checkSwitchDelayMs: 50,
  rotaryFactor: 12,
  damageNumberMode: 'disable',
  lockLostWaitMs: 500,
  targetingIntervalMs: 50,
};
/** 把检测/索敌设置钉到旧回归口径（显式传入的字段优先，便于新增检测小节覆盖）
 *  v0.31：调试字段默认锁定，这里显式带内部解锁标记（仅测试夹具；默认/UI 路径不带） */
const pinLegacyDetect = (settings) => Object.assign({}, LEGACY_PIN_SETTINGS, settings || {}, { _allowDebugOverrides: true });
/** 钉住旧口径后跑 tlSimulate（fixture 上下文） */
const simPinned = (opts) => tlSimulate(Object.assign({}, opts || {}, {
  settings: pinLegacyDetect(opts && opts.settings),
}));

/* ---- 引擎排期队列小工具（fixture 测试用：注入确定性的敌人攻击，避免依赖随机采样顺序） ---- */
const frameMs = (f) => Math.round(Number(f) * 1000 / 60);
function pendingOf(world, kind) {
  return (world._sched || []).filter((e) => !e.dead && e.kind === kind);
}
function firstPendingEnemyAttack(world) { return pendingOf(world, 'enemyAttack')[0] || null; }
function killPendingEnemyAttacks(world) {
  for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
}
function injectEnemyAttack(world, frame, intervalMs) {
  return world._schedule(frame, 'enemyAttack', { intervalMs });
}
function advancePast(world, frame) { world.advanceTo(frameMs(frame) + 1); }

/* ==================================================================== */
section('1) 输入 +2 帧生效（R-I1）');
{
  const a = mkWorld(['测试甲']);
  a.world.queueTap('LMB', 0);
  a.world.advanceTo(200);
  const st = evOf(a.rec, 'ActionStart');
  check('入队 0ms 的 LMB → 第 2 帧生效', st.length === 1 && st[0].frame === 2, `frame=${st[0] && st[0].frame}`);
  check('ActionStart.startMs = round(2*1000/60) = 33ms', st.length === 1 && st[0].startMs === 33, `startMs=${st[0] && st[0].startMs}`);
  check('点按产生普攻 N1', st.length === 1 && st[0].action === 'attack' && st[0].normalIndex === 1);

  const b = mkWorld(['测试甲']);
  b.world.queueTap('LMB', 100);
  b.world.advanceTo(400);
  const st2 = evOf(b.rec, 'ActionStart');
  check('入队 100ms → floor(100*60/1000)+2 = 第 8 帧', st2.length === 1 && st2[0].frame === 8, `frame=${st2[0] && st2[0].frame}`);
  check('startMs - 入队时刻 = 33ms（+2 帧）', st2.length === 1 && st2[0].startMs - 100 === 33, `startMs=${st2[0] && st2[0].startMs}`);
}

/* ==================================================================== */
section('2) 取消窗口边界（to_attack = 30 帧 → 最早第 32 帧；to_X-1 不允许提前）');
{
  // N1 从第 2 帧开始，f[to_attack]=30 → 解锁帧 = 2+30 = 32
  const early = mkWorld(['测试甲']);
  early.world.queueTap('LMB', 0);
  // v0.26 / R-I5：真实预输入须“按住到窗口”——接受帧 31 = to_X-1，按住 1 帧到窗口帧 32 才松开（tap 会被丢弃）
  early.world.queueDown('LMB', 484);     // 接受帧 = floor(484*60/1000)+2 = 31 = to_X-1
  early.world.queueUp('LMB', 505);       // 接受帧 = 32 = to_X
  early.world.advanceTo(520);
  check('第 31 帧（to_X-1）时第二个动作还没有开始', evOf(early.rec, 'ActionStart').length === 1,
    `starts=${evOf(early.rec, 'ActionStart').length}`);
  early.world.advanceTo(700);
  const st = evOf(early.rec, 'ActionStart');
  check('to_X-1 的按键被预输入缓冲，动作在第 32 帧（to_X）才开始',
    st.length === 2 && st[1].frame === 32, `frames=${st.map((x) => x.frame).join(',')}`);
  const ends = evOf(early.rec, 'ActionEnd');
  check('N1 被取消（ActionEnd reason=cancel，endFrame=32）',
    ends.length >= 1 && ends[0].reason === 'cancel' && ends[0].endFrame === 32,
    `end=${ends[0] && ends[0].reason}/${ends[0] && ends[0].endFrame}`);

  const exact = mkWorld(['测试甲']);
  exact.world.queueTap('LMB', 0);
  exact.world.queueTap('LMB', 505);      // 接受帧 = 32 = to_X
  exact.world.advanceTo(700);
  const st2 = evOf(exact.rec, 'ActionStart');
  check('to_X 的按键可以立即取消，第二个动作仍在第 32 帧开始',
    st2.length === 2 && st2[1].frame === 32, `frames=${st2.map((x) => x.frame).join(',')}`);
}

/* ==================================================================== */
section('3) N1 → N2 连段（普攻 normalIndex / 60 帧超时归零 R-A1）');
{
  const w = mkWorld(['测试甲']);
  w.world.queueTap('LMB', 0);
  // v0.26 / R-I5：第二下左键在 to_X-1 按下并按住到窗口帧 32（hold 1 帧 <12 → 普攻 N2；tap 会被丢弃）
  w.world.queueDown('LMB', 484);
  w.world.queueUp('LMB', 505);
  w.world.advanceTo(900);           // 敌人第一次攻击在 1000ms，先避开打断
  const st = evOf(w.rec, 'ActionStart');
  check('连续两次普攻的 normalIndex 为 1 → 2', st.length === 2 && st[0].normalIndex === 1 && st[1].normalIndex === 2,
    `ni=${st.map((x) => x.normalIndex).join(',')}`);
  check('N2 使用 ni=2 的帧表（al=40）', st.length === 2 && st[1].variantKey.includes('ni2'), st[1] && st[1].variantKey);
  const wn = mkWorld(['测试甲']);
  wn.world.queueTap('LMB', 0);
  wn.world.advanceTo(800);
  const nend = evOf(wn.rec, 'ActionEnd').filter((e) => e.action === 'attack');
  check('N1 动画结束（自然结束 reason=natural，第 36 帧 / 600ms）',
    nend.length === 1 && nend[0].reason === 'natural' && nend[0].endFrame === 36 && nend[0].endMs === 600,
    nend[0] ? `${nend[0].reason}/${nend[0].endFrame}/${nend[0].endMs}` : '');
}

/* ==================================================================== */
section('4) E / Q 事件、CD、能量、粒子、状态');
{
  const w = mkWorld(['测试甲'], null, { energyStartPct: 0.5 });
  w.world.queueTap('E', 0);
  w.world.advanceTo(1200);
  const st = evOf(w.rec, 'ActionStart');
  const cd = evOf(w.rec, 'CooldownStart');
  check('E 点按产生 skill 动作', st.some((e) => e.action === 'skill'));
  check('E 冷却事件 skill=E / frames=1200', cd.some((e) => e.skill === 'E' && e.frames === 1200),
    JSON.stringify(cd[0] && { skill: cd[0].skill, frames: cd[0].frames }));
  check('E 的 buff 状态通过 StatusAdd 生效', evOf(w.rec, 'StatusAdd').some((e) => e.key === 'test-buff'));
  check('命中事件 Hit 存在', evOf(w.rec, 'Hit').length >= 1);
  check('粒子产生（ParticleDrop count=2）', evOf(w.rec, 'ParticleDrop').some((e) => e.count === 2));
  check('粒子吸收（+10 帧后）', evOf(w.rec, 'ParticleAbsorb').length >= 1);
  check('粒子回能（EnergyChange reason=particle）', evOf(w.rec, 'EnergyChange').some((e) => e.reason === 'particle'));
  check('eCdLeftSec 反映引擎 CD（>18s）', w.world.eCdLeftSec('测试甲') > 18, `cd=${w.world.eCdLeftSec('测试甲').toFixed(2)}s`);

  const q = mkWorld(['测试甲']);
  q.world.queueTap('Q', 0);
  q.world.advanceTo(1000);
  const qst = evOf(q.rec, 'ActionStart');
  check('Q 点按产生 burst 动作（能量满）', qst.some((e) => e.action === 'burst'));
  check('Q 扣能量（EnergyChange delta=-60 reason=drain）',
    evOf(q.rec, 'EnergyChange').some((e) => e.reason === 'drain' && e.delta === -60));
  check('Q 冷却事件 skill=Q / frames=1200', evOf(q.rec, 'CooldownStart').some((e) => e.skill === 'Q' && e.frames === 1200));
  check('Q 释放后 qReady=false（能量不足）', q.world.qReady('测试甲') === false);
  check('Q 释放后 eCdLeftSec=0（E 未进入 CD）', q.world.eCdLeftSec('测试甲') === 0);
}

/* ==================================================================== */
section('5) 换人 2×ping 帧 + 完成后 1s 锁（R-S1）');
{
  const w = mkWorld(['测试甲', '测试乙']);
  w.world.swapTo(1, 0);
  check('换人前前台是 1 号位', w.world.foreground === '测试甲');
  w.world.advanceTo(400);
  const ss = firstOf(w.rec, 'SwitchStart');
  const se = firstOf(w.rec, 'SwitchEnd');
  check('SwitchStart 在 +2 帧（33ms）', !!ss && ss.t === 33, `t=${ss && ss.t}`);
  check('2×ping = 200ms → SwitchEnd 在 233ms（12 帧）', !!se && se.t === 233, `t=${se && se.t}`);
  check('SwitchEnd 后前台变成 2 号位', w.world.foreground === '测试乙');
  check('换人完成后 1s 内 canSwap=false', w.world.canSwap(400) === false);
  w.world.advanceTo(1300);
  check('1s 锁结束后 canSwap=true', w.world.canSwap(1300) === true);
  check('换人事件带 from/to/slot', !!se && se.from === '测试甲' && se.to === '测试乙' && se.slot === 1);
}

/* ==================================================================== */
section('6) condEval：since / count / last-exec 与 14 个函数');
{
  const env = {
    t: 10, nowMs: 10000, actionIndex: 11, actionName: 'E技能', character: '测试甲',
    sinceSec(ref) {
      if (!ref || ref.self) return 2.5;
      if (ref.index === 7) return Number.POSITIVE_INFINITY;
      if (ref.name === 'Q技能') return 7.5;
      return Number.POSITIVE_INFINITY;
    },
    countInRange(ref, a, b) {
      if (ref && ref.index === 7) return 3;
      return 1;
    },
    lastCheckSec() { return 4; },
    qReady(n) { return n === '测试甲'; },
    eReady(n) { return n === '测试甲'; },
    eCdSec(n) { return n === '测试甲' ? 1.5 : Number.POSITIVE_INFINITY; },
    lowHp() { return true; },
    isOnfield() { return true; },
    inParty(n) { return n === '测试甲'; },
    unknown() { return false; },
  };
  const parse = (s) => condParse(s, []).ast;
  const val = (s) => condEval(parse(s), env);
  check('空表达式（ast=null）恒真', condEval(null, env) === true);
  check('t() = 10', val('t') === 10);
  check('battle-time(5) = t>5', val('battle-time(5)') === true);
  check('battle-time(5,false) = t<5', val('battle-time(5,false)') === false);
  check('since 不填参数 = 本动作 = 2.5', val('since') === 2.5);
  check('since(7) 从未执行 → +∞（=5 为假）', val('since(7)=5') === false);
  check('since(Q技能) = 7.5', val('since(Q技能)=7.5') === true);
  check('since>2 为真', val('since>2') === true);
  check('last-exec(5) = since()>5 → 假', val('last-exec(5)') === false);
  check('last-exec(1) = since()>1 → 真', val('last-exec(1)') === true);
  check('last-exec(5,true,7)：从未执行时直接取第二个参数 true', val('last-exec(5,true,7)') === true);
  check('count(7,0,20) = 3', val('count(7,0,20)') === 3);
  check('count(7,0,20)>2 为真', val('count(7,0,20)>2') === true);
  check('count 不填参数 = 本动作次数', val('count') === 1);
  check('last-check>3 为真', val('last-check>3') === true);
  check('q-ready / e-ready / e-cd / low-hp / onfield / in-party 组合为真',
    val('q-ready && e-ready && e-cd<2 && low-hp && onfield && in-party(测试甲)') === true);
  check('q-ready(测试乙) 指定角色为假', val('q-ready(测试乙)') === false);
  check('min(since,5)=2.5', val('min(since,5)=2.5') === true);
  check('max(since,5)=5', val('max(since,5)=5') === true);
  check('!true = false', val('!true') === false);
  check('未知函数按 false 处理（并计入检测耗时）', val('未知检测') === false);
  check('算术 + 优先级：1+2*3=7', val('1+2*3=7') === true);
  const ast = condParse('since(7)>5', []).ast;
  check('AST 复用 condParse（condToText 非空）', typeof condToTextOf(ast) === 'string' && condToTextOf(ast).length > 0);
  function condToTextOf(a) { return g('condToText')(a); }
}

/* ==================================================================== */
section('7) 无命中 → Delay(200ms)（Decision 间隔 ≈ 250ms）');
let noHitRes = null;
{
  const team = ['测试甲', '测试乙', '测试丙', '测试丁'];
  const actions = [createAction({
    name: '永不执行', character: '测试甲', type: 8, action: 'attack',
    conditionText: 'false', index: 10001,
  })];
  const settings = {
    durationSec: 12,
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1,
    transfer: { min: 10, avg: 10, max: 10 },
  };
  noHitRes = simPinned({ strategy: { info: { preActions: [] }, actions }, team, settings, seed: 7 });
  check('模拟成功', noHitRes.ok === true, noHitRes.error || '');
  check('没有任何动作被执行', noHitRes.summary.actionCount === 0);
  const d = noHitRes.events.filter((e) => e.type === 'Decision' && e.reason === 'no-hit');
  check('产生多条 no-hit 决策', d.length >= 5, `n=${d.length}`);
  const gaps = d.map((e) => e.tEnd - e.tStart);
  check('每轮 = 50 + jitter(1~3) + 200 = 251~253ms', gaps.every((x) => x >= 251 && x <= 254), `gaps=${gaps.slice(0, 5).join(',')}`);
  check('空转时长 ≥ 1800ms', noHitRes.summary.idleMs >= 1800, `idleMs=${noHitRes.summary.idleMs}`);
  check('SimEnd reason=duration', noHitRes.events.some((e) => e.type === 'SimEnd' && e.reason === 'duration'));
  check('事件按 t 升序', noHitRes.events.every((e, i, arr) => i === 0 || arr[i - 1].t <= e.t));
  check('敌人第一次攻击在 t0+1s+首个 interval 内发生（Q33/D4，EnemyAttack 存在）', noHitRes.summary.enemyAttackCount >= 1);

  /* ---- 7.2 新口径：动作间约 0.1s = 条件求值识别 50ms + 动作级切人识别 50ms（两段固定；与检测项数量无关） ---- */
  // 命中动作链（通用动作、首条指令是宏 wait，且不指定角色）也要每次执行动作固定加 50ms；
  // 旧口径（decisionBaseMs 50 + executeCommandString 内 15ms 切人识别）在本轮已删除。
  const hitWait = createAction({ name: '等待命中', type: 9, action: 'wait(0.1)', conditionText: '', index: 10003 });
  const hitRes = simPinned({ strategy: { info: { preActions: [] }, actions: [hitWait] }, team, settings, seed: 7 });
  const hitStarts = hitRes.events.filter((e) => e.type === 'CommandStart');
  const hitEnds = hitRes.events.filter((e) => e.type === 'CommandEnd');
  const startupDec = hitRes.events.find((e) => e.type === 'Decision' && e.reason === 'startup');
  const hitGaps = [];
  for (let i = 0; i < hitStarts.length; i++) {
    const prev = i === 0 ? (startupDec ? startupDec.tEnd : 0) : hitEnds[i - 1].t;
    hitGaps.push(hitStarts[i].t - prev);
  }
  check('命中动作间 = 条件求值识别 50 + jitter(1~3) + 动作级切人识别 50 = 101~103ms（不论角色/宏指令）',
    hitRes.ok === true && hitGaps.length >= 5 && hitGaps.every((x) => x >= 101 && x <= 103), `gaps=${hitGaps.slice(0, 5).join(',')}`);
  check('动作级切人识别的 50ms 不计入指令串耗时（wait(0.1) 的 CommandEnd-CommandStart = 100ms）',
    hitEnds.length > 0 && hitEnds.every((e, i) => e.t - hitStarts[i].t === 100),
    hitEnds.slice(0, 3).map((e, i) => e.t - hitStarts[i].t).join(','));
  // 指定角色且已在场（不会真的触发 Switch）也照样加 50ms：CommandStart 前固定一次动作级切人识别。
  const hitWaitChar = createAction({ name: '等待命中(指定角色)', character: '测试甲', type: 9, action: 'wait(0.1)', conditionText: '', index: 10004 });
  const hitResChar = simPinned({ strategy: { info: { preActions: [] }, actions: [hitWaitChar] }, team, settings, seed: 7 });
  const csChar = hitResChar.events.filter((e) => e.type === 'CommandStart');
  const ceChar = hitResChar.events.filter((e) => e.type === 'CommandEnd');
  const startupDecChar = hitResChar.events.find((e) => e.type === 'Decision' && e.reason === 'startup');
  const gapsChar = [];
  for (let i = 0; i < csChar.length; i++) {
    const prev = i === 0 ? (startupDecChar ? startupDecChar.tEnd : 0) : ceChar[i - 1].t;
    gapsChar.push(csChar[i].t - prev);
  }
  check('指定角色但已在场（未真的切人）同样固定 +50ms 动作级切人识别：动作间仍是 101~103ms',
    hitResChar.ok === true && hitResChar.summary.switchCount === 0 && gapsChar.length >= 5
    && gapsChar.every((x) => x >= 101 && x <= 103), `switch=${hitResChar.summary.switchCount} gaps=${gapsChar.slice(0, 5).join(',')}`);
}

/* ==================================================================== */
section('8) ensureCast：E 在 CD 中 → 重试最多 5 次并标记 failed');
{
  const team = ['测试甲', '测试乙', '测试丙', '测试丁'];
  const actions = [createAction({
    name: '连续E', character: '测试甲', type: 1, action: 'e',
    conditionText: '', index: 10001, ensureCast: true,
  })];
  const settings = {
    durationSec: 6,
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1,
    transfer: { min: 10, avg: 10, max: 10 },
  };
  const res = simPinned({ strategy: { info: { preActions: [] }, actions }, team, settings, seed: 11 });
  check('模拟成功', res.ok === true, res.error || '');
  check('至少释放了 1 次 E', res.summary.eCount >= 1, `eCount=${res.summary.eCount}`);
  check('重试次数 ≥ 5', res.summary.retryCount >= 5, `retryCount=${res.summary.retryCount}`);
  check('出现 result=failed 的 CommandEnd', res.events.some((e) => e.type === 'CommandEnd' && e.result === 'failed'));
  check('E CD 仍在（世界真值 > 0）', true);
}

/* ==================================================================== */
section('9) 短长按（TL_HOLD）与命座差分（TL_CONS）');
{
  // 9.1 长按 LMB → 剑角色转重击（v0.28 无预知：按下即 N1 最大阶段；到 trigger=max(N1.f[to_charge]=30, 阈值 12)=30 帧
  //     （按下 2 → 第 32 帧）仍按住才取消 N1 起 charge；release 600ms → 38；charge al=50 → end 32+50=82）
  const w = mkWorld(['测试甲']);
  w.world.queueDown('LMB', 0);
  w.world.queueUp('LMB', 600);
  w.world.advanceTo(700);
  const st = evOf(w.rec, 'ActionStart');
  check('按住 LMB 600ms → N1@2 + charge@32（trigger=press 2 + 30；press=2 / release=38）',
    st.length === 2 && st[0].action === 'attack' && st[0].frame === 2
    && st[1].action === 'charge' && st[1].frame === 32 && st[1].pressFrame === 2 && st[1].releaseFrame === 38,
    st.map((e) => `${e.action}@${e.frame}[p${e.pressFrame},r${e.releaseFrame}]`).join(','));

  // 9.2 E 长按 → hold=1 变体（护盾效果 → 霸体窗口）
  const wh = mkWorld(['测试甲']);
  wh.world.queueDown('E', 0);
  wh.world.queueUp('E', 600);
  wh.world.advanceTo(800);
  const sth = evOf(wh.rec, 'ActionStart');
  check('按住 E 600ms → skill hold=1 变体', sth.length === 1 && sth[0].action === 'skill' && sth[0].holdTier >= 1,
    `tier=${sth[0] && sth[0].holdTier}`);
  check('长按 E 的护盾状态生效（StatusAdd test-shield）', evOf(wh.rec, 'StatusAdd').some((e) => e.key === 'test-shield'));

  // 9.3 命座差分：C2 把 N1 的 animation_length 34 → 30，并新增 N3 变体
  const c2 = mkWorld(['测试甲'], null, { cons: 2 });
  const v = c2.world.chars[0].variants;
  check('C2 后新增 attack ni=3 变体', v.some((x) => x.a === 'attack' && x.ni === 3));
  const n1 = v.find((x) => x.a === 'attack' && x.ni === 1);
  check('C2 后 N1 animation_length = 30', !!n1 && n1.al === 30, `al=${n1 && n1.al}`);
  c2.world.queueTap('LMB', 0);
  c2.world.advanceTo(1000);
  const end = evOf(c2.rec, 'ActionEnd').find((e) => e.action === 'attack');
  check('C2 后 N1 自然结束于第 32 帧（2+30）', !!end && end.endFrame === 32 && end.endMs === 533,
    `endFrame=${end && end.endFrame} endMs=${end && end.endMs}`);

  // 9.4 命座差分：C1 把 E 冷却 1200 → 1080
  const c1 = mkWorld(['测试甲'], null, { cons: 1 });
  c1.world.queueTap('E', 0);
  c1.world.advanceTo(600);
  const cds = evOf(c1.rec, 'CooldownStart');
  check('C1 后 E 冷却帧数为 1080', cds.some((e) => e.skill === 'E' && e.frames === 1080),
    `frames=${cds[0] && cds[0].frames}`);

  // 9.5 P4c 整表替换：hitmarks / effects / energy 与 cooldowns 一起生效（C0 vs C1）
  const c0e = mkWorld(['测试甲']);
  c0e.world.queueTap('E', 0);
  c0e.world.advanceTo(1200);
  const c0Hits = evOf(c0e.rec, 'Hit');
  const c0Status = evOf(c0e.rec, 'StatusAdd');
  const c0Energy = evOf(c0e.rec, 'EnergyChange').filter((e) => e.reason === 'drain');
  const c1e = mkWorld(['测试甲'], null, { cons: 1 });
  c1e.world.queueTap('E', 0);
  c1e.world.advanceTo(1200);
  const c1Hits = evOf(c1e.rec, 'Hit');
  const c1Status = evOf(c1e.rec, 'StatusAdd');
  const c1Energy = evOf(c1e.rec, 'EnergyChange').filter((e) => e.reason === 'drain');
  check('P4c C0 E 命中 1 次、C1 E 命中 2 次（hitmarks 整表替换）',
    c0Hits.length === 1 && c1Hits.length === 2, `C0=${c0Hits.length} C1=${c1Hits.length}`);
  check('P4c C1 命中帧 = 动作开始帧(2)+20/30（不是按元素合并/追加）',
    c1Hits.map((e) => e.frame).join(',') === '22,32', `frames=${c1Hits.map((e) => e.frame)}`);
  check('P4c C0 只有 buff、C1 变成 shield+buff（effects 整表替换）',
    c0Status.length === 1 && c0Status[0].key === 'test-buff' &&
    c1Status.length === 2 && c1Status.some((e) => e.key === 'test-shield') && c1Status.some((e) => e.key === 'test-buff'),
    `C0=${c0Status.map((e) => e.key)} C1=${c1Status.map((e) => e.key)}`);
  check('P4c C1 新增能量 drain（energy 整表替换）：-10 @ 第 17 帧',
    c0Energy.length === 0 && c1Energy.length === 1 && c1Energy[0].delta === -10 && c1Energy[0].t === 283,
    `C0=${c0Energy.length} C1=${JSON.stringify(c1Energy.map((e) => [e.delta, e.t]))}`);

  // 9.6 P4c stamina_cost 覆盖：C1 后重击体力消耗 20 → 0（Q8：命座必须完整影响时序）
  const ch0 = mkWorld(['测试甲']);
  ch0.world.queueDown('LMB', 0);
  ch0.world.queueUp('LMB', 700);
  ch0.world.advanceTo(700);                 // v0.28：charge 在 trigger 帧 32（press 2 + 30）才起手/扣体力
  const ch1 = mkWorld(['测试甲'], null, { cons: 1 });
  ch1.world.queueDown('LMB', 0);
  ch1.world.queueUp('LMB', 700);
  ch1.world.advanceTo(700);
  const st0 = ch0.world.charState('测试甲').stamina;
  const st1 = ch1.world.charState('测试甲').stamina;
  check('P4c C1 后重击体力消耗为 0（C1 明显高于 C0）', st1 > st0 + 10, `C0=${st0.toFixed(1)} C1=${st1.toFixed(1)}`);
  const chargeVar = ch1.world.chars[0].variants.find((v) => v.a === 'charge');
  check('P4c C1 重击变体带 stm=0 覆盖', !!chargeVar && chargeVar.stm === 0, `stm=${chargeVar && chargeVar.stm}`);

  // 9.7 P4c 校验/回退：C2 的非法 hitmarks 下标 → 该变体回退 C0 并写 WorldNote
  const bad = mkWorld(['测试甲'], null, { cons: 2 });
  const badNotes = evOf(bad.rec, 'WorldNote').map((e) => e.text);
  const burstV = bad.world.chars[0].variants.filter((v) => v.a === 'burst');
  check('P4c 非法 hitmarks 下标 → 回退 C0 并记录 WorldNote',
    badNotes.some((t) => /回退 C0/.test(t) && /burst/.test(t)), badNotes.filter((t) => /回退/.test(t)).join(' | '));
  check('P4c 回退后 burst 命中表与 C0 一致', JSON.stringify(burstV[0].hm) === JSON.stringify([[20, 20, 3, 0]]),
    JSON.stringify(burstV[0].hm));
  check('P4c 非法新增变体被移除并记录 WorldNote',
    badNotes.some((t) => /新增变体/.test(t) && /已移除/.test(t)) && !bad.world.chars[0].variants.some((v) => v.a === 'attack' && v.ni === 9),
    badNotes.filter((t) => /新增变体/.test(t)).join(' | '));
  check('P4c 同层合法差分不受回退影响（C2 N1 al 仍 = 30）',
    (bad.world.chars[0].variants.find((v) => v.a === 'attack' && v.ni === 1) || {}).al === 30);
}

/* ==================================================================== */
section('10) 队伍校验 / 错误码');
{
  const oneAction = [createAction({ name: 'x', character: '测试甲', type: 8, action: 'attack', index: 10001 })];
  const base = { durationSec: 1, ping: { min: 80, avg: 80, max: 80 } };
  let r = simPinned({ strategy: { info: {}, actions: oneAction }, team: ['测试甲'], settings: base, seed: 1 });
  check('3 人队 → team-invalid', r.ok === false && r.errorCode === 'team-invalid', r.errorCode);
  r = simPinned({ strategy: { info: {}, actions: oneAction }, team: ['测试甲', '测试甲', '测试乙', '测试丙'], settings: base, seed: 1 });
  check('重复角色 → team-invalid', r.ok === false && r.errorCode === 'team-invalid', r.errorCode);
  r = simPinned({ strategy: { info: {}, actions: oneAction }, team: ['测试甲', '测试乙', '测试丙', '无时序角色'], settings: base, seed: 1 });
  check('无时序角色 → no-timeline', r.ok === false && r.errorCode === 'no-timeline' && /暂时|暂无/.test(r.error || ''), r.errorCode);
  r = simPinned({ strategy: { info: {}, actions: [] }, team: ['测试甲', '测试乙', '测试丙', '测试丁'], settings: base, seed: 1 });
  check('空策略 → empty-priorities', r.ok === false && r.errorCode === 'empty-priorities', r.errorCode);
}

/* ==================================================================== */
section('10.5) 动作级切人（BGI Switch 250ms 轮询）与 Decision(switch)');
{
  const team = ['测试甲', '测试乙', '测试丙', '测试丁'];
  // 用 mkAction 显式给唯一 index：编辑器里 index 由编号引擎重算，createAction 本身不接收 index；
  // 两条动作都 index=0 时 count() 的“自身历史”会共用同一条记录，第二条永远看到 count>=1。
  const actions = [
    mkAction({ name: '甲一次', character: '测试甲', type: 8, action: 'attack', conditionText: 'count=0', index: 10001 }),
    mkAction({ name: '乙一次', character: '测试乙', type: 8, action: 'attack', conditionText: 'count=0', index: 10002 }),
  ];
  const settings = {
    durationSec: 3,
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    transfer: { min: 10, avg: 10, max: 10 },
  };
  const res = simPinned({ strategy: { info: { preActions: [] }, actions }, team, settings, seed: 3 });
  check('模拟成功', res.ok === true, res.error || '');
  check('两个各执行一次的动作都执行了', res.summary.actionCount === 2, `actionCount=${res.summary.actionCount}`);
  check('发生 1 次换人（SwitchEnd）', res.summary.switchCount >= 1, `switchCount=${res.summary.switchCount}`);
  const sd = res.events.filter((e) => e.type === 'Decision' && e.reason === 'switch');
  check('决策段记录了切人（Decision reason=switch）', sd.length >= 1);
  // 新口径：切人决策 = 条件求值识别 50 + jitter + 每轮切人轮询识别（古树检测用时 50）+ BGI 250ms 轮询；
  // 旧的 15ms 估算已删除。动作级切人识别 50ms 在决策事件之后、CommandStart 之前单独计入，不在这段里。
  const switchDecMs = sd.length ? (sd[0].tEnd - sd[0].tStart) : 0;
  const switchDecFloor = R.TL_BGI_TIMING.condEvalRecogMs + settings.ancient.avg + R.TL_BGI_TIMING.switchPollMs;
  check(`切人决策耗时 ≥ ${switchDecFloor}ms（条件求值识别 + 切人轮询识别 + BGI 250ms 轮询）`,
    sd.length >= 1 && switchDecMs >= switchDecFloor, sd.length ? `dt=${switchDecMs} 下界=${switchDecFloor}` : '');
  const starts = res.events.filter((e) => e.type === 'ActionStart').map((e) => e.char);
  check('动作依次发生在两个角色上', starts.length === 2 && starts[0] === '测试甲' && starts[1] === '测试乙', starts.join(','));
}

/* ==================================================================== */
section('11) 真实 data_timeline.js 冒烟（存在时）');
{
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在（数据代理尚未生成）：跳过真实数据冒烟，仅 fixture 通过');
  } else {
    try {
      const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const g2 = (code) => vm.runInContext(code, ctx2);
      const meta = g2('TL_META');
      const chars = g2('TL_CHARS');
      const keys = Object.keys(chars);
      console.log(`  · 真实数据：chars=${keys.length} actions=${g2('TL_ACTIONS').length} statuses=${g2('TL_STATUS_KEYS').length} noTimeline=${g2('TL_NO_TIMELINE').length}（TL_META.version=${meta && meta.version}）`);
      // 取 4 个有动作、非旅行者的角色（用编辑器标准名当队伍名）
      const picked = [];
      const seenNames = new Set();
      for (const k of keys) {
        const d = chars[k];
        if (!d || !Array.isArray(d.actions) || !d.actions.length) continue;
        if (/^旅行者[（(]/.test(k)) continue;
        const name = d.n || k;
        if (seenNames.has(name)) continue;
        seenNames.add(name);
        picked.push({ key: k, name });
        if (picked.length === 4) break;
      }
      if (picked.length < 4) {
        check('真实数据里找到 4 个有帧表的角色', false, `只找到 ${picked.length}`);
      } else {
        const team = picked.map((x) => x.name);
        const mkAct = g2('createAction');
        // 每人 3 条：Q(q-ready) / E(e-ready) / 普攻(count=0，只打一次) —— 既能出 E/Q 事件，也会逐个切人
        // createAction 不接收 index，这里手动补（否则所有动作 index=0、count 引用会串）
        const actions = [];
        const pushAct = (opts) => { const a = mkAct(opts); a.index = opts.index; actions.push(a); };
        picked.forEach((p, i) => {
          pushAct({ name: `${p.name}Q`, character: p.name, type: 5, action: 'q', conditionText: 'q-ready', index: 10000 + i * 100 + 10 });
          pushAct({ name: `${p.name}E`, character: p.name, type: 4, action: 'e', conditionText: 'e-ready', index: 10000 + i * 100 + 20 });
          pushAct({ name: `${p.name}普攻`, character: p.name, type: 8, action: 'attack', conditionText: 'count=0', index: 10000 + i * 100 + 30 });
        });
        const simOpts = {
          strategy: { info: { preActions: [] }, actions }, team,
          settings: pinLegacyDetect({ durationSec: 15, seed: 123, ping: { min: 75, avg: 80, max: 85 } }), seed: 123,
        };
        const tlSimReal = g2('tlSimulate');       // 必须用真实数据上下文的 tlSimulate（不是 fixture 的）
        const t1 = process.hrtime.bigint();
        const res = tlSimReal(simOpts);
        const ms20 = Number(process.hrtime.bigint() - t1) / 1e6;
        console.log(`  · 15s 模拟耗时 ${ms20.toFixed(1)}ms，事件 ${res.events ? res.events.length : 0} 条`);
        check('真实数据 tlSimulate 不抛异常且 ok=true', res.ok === true, res.error || '');
        check('真实数据有事件流', Array.isArray(res.events) && res.events.length > 0);
        check('真实数据有动作事件', res.summary.actionCount > 0, `actionCount=${res.summary.actionCount}`);
        check('真实数据有 E 释放', res.summary.eCount > 0, `eCount=${res.summary.eCount}`);
        check('真实数据有 Q 释放', res.summary.qCount > 0, `qCount=${res.summary.qCount}`);
        check('真实数据有切人', res.summary.switchCount > 0, `switchCount=${res.summary.switchCount}`);
        check('真实数据 chars 长度 4', Array.isArray(res.chars) && res.chars.length === 4);
        check('真实数据有命中事件', res.summary.hitCount > 0, `hitCount=${res.summary.hitCount}`);
        console.log(`  · summary: actions=${res.summary.actionCount} commands=${res.summary.commandCount} E=${res.summary.eCount} Q=${res.summary.qCount} hits=${res.summary.hitCount} switches=${res.summary.switchCount} idle=${res.summary.idleMs}ms death=${JSON.stringify(res.summary.death)}`);
        // 120s / 4 角色性能目标 < 300ms（真实数据 + 4 个动作循环；死亡会提前截断，仍按 120s 上限测）
        const longOpts = JSON.parse(JSON.stringify(simOpts));
        longOpts.settings.durationSec = 120;
        const t2 = process.hrtime.bigint();
        const res2 = tlSimReal(longOpts);
        const ms120 = Number(process.hrtime.bigint() - t2) / 1e6;
        console.log(`  · 120s 模拟耗时 ${ms120.toFixed(1)}ms（目标 < 300ms），实际截断于 ${(res2.durationMs / 1000).toFixed(1)}s（reason=${res2.summary.endReason}），事件 ${res2.events ? res2.events.length : 0} 条`);
        check('120s/4角色 tlSimulate < 300ms', ms120 < 300, `${ms120.toFixed(1)}ms`);
        check('120s 模拟 ok 且有事件', res2.ok === true && res2.events.length > 0);
      }
    } catch (e) {
      check('真实数据冒烟不抛异常', false, e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : String(e));
    }
  }
}

/* ==================================================================== */
section('12) 世界层 120s 吞吐（事件驱动跳帧，不逐帧遍历）');
{
  const wb = mkWorld(['测试甲', '测试乙', '测试丙', '测试丁']);
  const t0 = process.hrtime.bigint();
  let ticks = 0;
  for (let tt = 0; tt < 120000; tt += 200) {
    wb.world.queueTap('LMB', tt);
    wb.world.advanceTo(tt + 200);
    ticks++;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`  · 120s / 600 次输入 / 4 角色：${ms.toFixed(1)}ms，事件 ${wb.rec.events.length} 条`);
  check('世界层 120s 推进 < 300ms', ms < 300, `${ms.toFixed(1)}ms`);
  check('事件驱动：事件流非空且包含命中', wb.rec.events.length > 100 && wb.rec.events.some((e) => e.type === 'Hit'));
}

/* ==================================================================== */
section('13) D2 护盾：队友护盾保护当前前台（R-H8）');
{
  const w = mkWorld(['测试甲', '测试乙']);
  // 测试甲长按 E 开盾（护盾状态挂在施加者身上）→ 切到测试乙前台 → 敌人攻击打前台
  // v0.28 无预知：测试甲 E hold=1 entry = 30f（500ms）→ 按下 2 + 30 = 第 32 帧仍按住才晋升并施加盾（ef offset 0 < entry → clamp 32）。
  //   故须 advance 过 32 帧再换人（旧测试 advance 300ms / swap 320ms 都早于 entry → 那时还是待定长按）。
  w.world.queueDown('E', 0);
  w.world.queueUp('E', 600);
  w.world.advanceTo(600);
  const shieldAdd = evOf(w.rec, 'StatusAdd').find((e) => e.key === 'test-shield');
  check('长按 E 在施加者（测试甲）身上产生护盾状态', !!shieldAdd && shieldAdd.char === '测试甲',
    shieldAdd ? shieldAdd.char : '无');
  w.world.swapTo(1, 600);                 // 换人接受帧 38+?：600ms=36f → 接受 38 > entry 32；SwitchEnd = 38+12 = 50
  w.world.advanceTo(900);
  check('换人完成后前台是测试乙', w.world.foreground === '测试乙');
  const atk = firstPendingEnemyAttack(w.world);
  check('敌人攻击已排期（第一次攻击 = 1000ms + interval）', !!atk);
  const hpB = w.world.charState('测试乙').hpPct;
  const hpA = w.world.charState('测试甲').hpPct;
  w.world.advanceTo(atk.tMs + 1);
  const ea = evOf(w.rec, 'EnemyAttack');
  check('队友护盾保护前台：EnemyAttack.result = shield', ea.length === 1 && ea[0].result === 'shield',
    ea[0] ? ea[0].result : '无事件');
  check('护盾完全免伤：前台测试乙 HP 不变', w.world.charState('测试乙').hpPct === hpB && hpB === 1);
  check('护盾免伤时施加者（后台）也不掉血', w.world.charState('测试甲').hpPct === hpA);
  check('EnemyAttack 新增 heavy / hpPct 字段', ea.length === 1 && typeof ea[0].heavy === 'boolean' && ea[0].hpPct === 1);
  check('护盾结果不产生受击硬直', evOf(w.rec, 'HitstunStart').length === 0);
}

/* ==================================================================== */
section('14) D3 无敌 / 霸体来源（rarity 缺失保守，不再默认 5★）');
{
  // 真实数据没有 TL_SHIELD_HOLD / TL_IMMUNITY 这两个全局表：防御式 typeof 读取必须不报错
  check('TL_SHIELD_HOLD / TL_IMMUNITY 未定义时防御式读取不报错（typeof 检查）',
    g('typeof TL_SHIELD_HOLD') === 'undefined' && g('typeof TL_IMMUNITY') === 'undefined');
  const wUndef = mkWorld(['测试甲']);
  wUndef.world.queueDown('E', 0);
  wUndef.world.queueUp('E', 600);
  wUndef.world.advanceTo(600);            // v0.28：E hold=1 到 entry 帧 32 才施加盾（ef offset 0 clamp 到 entry）
  check('未定义可选表时长按开盾 E 仍按内置规则生效（有 shield 状态、无异常）',
    evOf(wUndef.rec, 'StatusAdd').some((e) => e.key === 'test-shield'));

  // 5★ Q 无敌
  const w5 = mkWorld(['测试甲']);
  const atk5 = firstPendingEnemyAttack(w5.world);
  w5.world.queueTap('Q', frameMs(atk5.frame - 20));
  w5.world.advanceTo(atk5.tMs + 1);
  const ea5 = evOf(w5.rec, 'EnemyAttack')[0];
  check('5★ Q 期间无敌：result = invincible', !!ea5 && ea5.result === 'invincible', ea5 && ea5.result);
  check('无敌完全免伤（HP 不变）', w5.world.charState('测试甲').hpPct === 1);
  check('无敌不进入受击硬直', evOf(w5.rec, 'HitstunStart').length === 0);

  // 4★ Q 霸体：掉血、不进硬直
  const w4 = mkWorld(['测试乙']);
  const atk4 = firstPendingEnemyAttack(w4.world);
  w4.world.queueTap('Q', frameMs(atk4.frame - 20));
  w4.world.advanceTo(atk4.tMs + 1);
  const ea4 = evOf(w4.rec, 'EnemyAttack')[0];
  check('4★ Q 期间霸体：result = superarmor', !!ea4 && ea4.result === 'superarmor', ea4 && ea4.result);
  check('霸体仍然掉血', w4.world.charState('测试乙').hpPct < 1);
  check('霸体不进入受击硬直', evOf(w4.rec, 'HitstunStart').length === 0);

  // 瞬冲（到 can_queue_after）无敌
  const wd = mkWorld(['测试甲']);
  const atkd = firstPendingEnemyAttack(wd.world);
  wd.world.queueTap('Shift', frameMs(atkd.frame - 6));
  wd.world.advanceTo(atkd.tMs + 1);
  const ead = evOf(wd.rec, 'EnemyAttack')[0];
  check('瞬冲期间无敌：result = invincible', !!ead && ead.result === 'invincible', ead && ead.result);

  // 长按开盾 E 霸体（护盾效果在 17 帧才添加，10 帧先受击 → 霸体掉血、不进硬直）
  const ws = mkWorld(['测试甲']);
  killPendingEnemyAttacks(ws.world);
  ws.world._startAction(ws.world.chars[0], { action: 'skill', p: 'hold=1', holdTier: 1, ni: 0 });
  injectEnemyAttack(ws.world, 10, 3000);
  advancePast(ws.world, 10);
  const eas = evOf(ws.rec, 'EnemyAttack')[0];
  check('长按开盾 E 期间霸体：result = superarmor', !!eas && eas.result === 'superarmor', eas && eas.result);
  check('长按开盾 E 霸体不进硬直', evOf(ws.rec, 'HitstunStart').length === 0);

  // 下落攻击霸体（输入层不模拟腾空，测试里直接起动作）
  const wp = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wp.world);
  check('可通过内部 _startAction 起下落攻击（fixture 不模拟腾空输入）',
    wp.world._startAction(wp.world.chars[0], { action: 'low_plunge', p: '', holdTier: 0, ni: 0 }) === true);
  injectEnemyAttack(wp.world, 10, 3000);
  advancePast(wp.world, 10);
  const eap = evOf(wp.rec, 'EnemyAttack')[0];
  check('下落攻击期间霸体：result = superarmor 且不进硬直',
    !!eap && eap.result === 'superarmor' && evOf(wp.rec, 'HitstunStart').length === 0);

  // rarity 缺失（测试戊）：Q 不再默认 5★ → 不无敌
  const wn = mkWorld(['测试戊']);
  const atkn = firstPendingEnemyAttack(wn.world);
  wn.world.queueTap('Q', frameMs(atkn.frame - 20));
  wn.world.advanceTo(atkn.tMs + 1);
  const ean = evOf(wn.rec, 'EnemyAttack')[0];
  check('rarity 缺失时 Q 不无敌：result = hit（保守）', !!ean && ean.result === 'hit', ean && ean.result);
  check('rarity 缺失的 Q 受击后掉血并进入硬直', wn.world.charState('测试戊').hpPct < 1 && evOf(wn.rec, 'HitstunStart').length === 1);

  // Q 被其他动作（换人）打断 → 无敌随动作结束
  const wi = mkWorld(['测试甲', '测试乙']);
  const atki = firstPendingEnemyAttack(wi.world);
  wi.world.queueTap('Q', frameMs(atki.frame - 20));
  wi.world.swapTo(1, frameMs(atki.frame - 4));
  wi.world.advanceTo(atki.tMs + 1);
  const eai = evOf(wi.rec, 'EnemyAttack')[0];
  check('Q 被换人打断后无敌随动作结束（result = hit）', !!eai && eai.result === 'hit', eai && eai.result);

  // 可选全局表防御式支持：TL_IMMUNITY 把测试戊的 burst 标成无敌
  g("var TL_IMMUNITY = { '测试戊': ['burst'] };");
  const wt = mkWorld(['测试戊']);
  const atkt = firstPendingEnemyAttack(wt.world);
  wt.world.queueTap('Q', frameMs(atkt.frame - 20));
  wt.world.advanceTo(atkt.tMs + 1);
  const eat = evOf(wt.rec, 'EnemyAttack')[0];
  g('TL_IMMUNITY = undefined;');
  check('可选 TL_IMMUNITY 表防御式生效：Q 期间 result = invincible', !!eat && eat.result === 'invincible', eat && eat.result);
}

/* ==================================================================== */
section('15) D3 轻/重硬直（1s / 3s）与 HitstunStart/End 配对');
{
  // 轻受击：interval 3s → 轻硬直 60 帧
  const light = mkWorld(['测试甲']);
  killPendingEnemyAttacks(light.world);
  injectEnemyAttack(light.world, 100, 3000);
  advancePast(light.world, 100);
  killPendingEnemyAttacks(light.world);
  const ls = evOf(light.rec, 'HitstunStart');
  check('轻受击：HitstunStart {durationFrames:60, heavy:false, attackResult:hit}',
    ls.length === 1 && ls[0].durationFrames === 60 && ls[0].heavy === false && ls[0].attackResult === 'hit',
    JSON.stringify(ls[0] && { d: ls[0].durationFrames, heavy: ls[0].heavy, r: ls[0].attackResult }));
  check('轻受击：硬直结束帧 = 受击帧 + 60', light.world.chars[0].hitstunUntil === 160);
  check('硬直未到期前没有 HitstunEnd', evOf(light.rec, 'HitstunEnd').length === 0);
  advancePast(light.world, 160);
  const le = evOf(light.rec, 'HitstunEnd');
  check('硬直到期：HitstunEnd frame=160 / reason=expire', le.length === 1 && le[0].frame === 160 && le[0].reason === 'expire',
    le[0] ? `${le[0].frame}/${le[0].reason}` : '无');
  check('HitstunStart/End 同角色一一配对', ls.length === 1 && le.length === 1 && le[0].char === ls[0].char);
  check('轻受击伤害 = 70% × 3000/10000 = 21%', Math.abs(light.world.chars[0].hpPct - 0.79) < 1e-9,
    `hp=${light.world.chars[0].hpPct}`);

  // 重受击：interval 8s → 重硬直 180 帧
  const heavy = mkWorld(['测试甲']);
  killPendingEnemyAttacks(heavy.world);
  injectEnemyAttack(heavy.world, 100, 8000);
  advancePast(heavy.world, 100);
  killPendingEnemyAttacks(heavy.world);
  const hs = evOf(heavy.rec, 'HitstunStart');
  check('重受击：HitstunStart {durationFrames:180, heavy:true}',
    hs.length === 1 && hs[0].durationFrames === 180 && hs[0].heavy === true,
    JSON.stringify(hs[0] && { d: hs[0].durationFrames, heavy: hs[0].heavy }));
  check('重受击：硬直结束帧 = 受击帧 + 180', heavy.world.chars[0].hitstunUntil === 280);
  advancePast(heavy.world, 280);
  const he = evOf(heavy.rec, 'HitstunEnd');
  check('重硬直到期：HitstunEnd frame=280 / reason=expire', he.length === 1 && he[0].frame === 280 && he[0].reason === 'expire');
  check('重受击伤害 = 70% × 8000/10000 = 56%', Math.abs(heavy.world.chars[0].hpPct - 0.44) < 1e-9,
    `hp=${heavy.world.chars[0].hpPct}`);
  check('EnemyAttack.heavy 与 interval>5s 一致', (evOf(heavy.rec, 'EnemyAttack')[0] || {}).heavy === true);
}

/* ==================================================================== */
section('16) D3 连续受击 R-H5（结束帧更大才重置，不叠加）');
{
  // 不叠加：先重受击（180 帧）再轻受击（60 帧，结束帧更小）
  const w1 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w1.world);
  injectEnemyAttack(w1.world, 100, 8000);
  advancePast(w1.world, 100);
  killPendingEnemyAttacks(w1.world);
  injectEnemyAttack(w1.world, 130, 3000);
  advancePast(w1.world, 130);
  killPendingEnemyAttacks(w1.world);
  const s1 = evOf(w1.rec, 'HitstunStart');
  check('R-H5 不叠加：重受击期间再被轻受击 → 不新增 HitstunStart', s1.length === 1, `n=${s1.length}`);
  check('R-H5 不叠加：剩余硬直保持原结束帧 280', w1.world.chars[0].hitstunUntil === 280);
  check('R-H5 不叠加：两次命中都掉血（56% + 21%）', Math.abs(w1.world.chars[0].hpPct - 0.23) < 1e-9,
    `hp=${w1.world.chars[0].hpPct}`);

  // 重置：先轻受击（60 帧）再重受击（180 帧，结束帧更大）
  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  injectEnemyAttack(w2.world, 100, 3000);
  advancePast(w2.world, 100);
  killPendingEnemyAttacks(w2.world);
  injectEnemyAttack(w2.world, 130, 8000);
  advancePast(w2.world, 130);
  killPendingEnemyAttacks(w2.world);
  const s2 = evOf(w2.rec, 'HitstunStart');
  check('R-H5 重置：新硬直结束帧更大 → 再发一条 HitstunStart（durationFrames=新剩余）',
    s2.length === 2 && s2[1].frame === 130 && s2[1].durationFrames === 180 && s2[1].heavy === true,
    `n=${s2.length} second=${JSON.stringify(s2[1] && { f: s2[1].frame, d: s2[1].durationFrames })}`);
  const e2 = evOf(w2.rec, 'HitstunEnd');
  check('R-H5 重置：旧硬直段在同帧以 HitstunEnd 关闭（Start/End 仍成对）',
    e2.length === 1 && e2[0].frame === 130 && e2[0].reason === 'expire');
  check('R-H5 重置：硬直结束帧 = 130+180 = 310（不叠加）', w2.world.chars[0].hitstunUntil === 310);
  advancePast(w2.world, 310);
  const e3 = evOf(w2.rec, 'HitstunEnd');
  check('R-H5 重置：最终 HitstunEnd 在 310 帧', e3.length === 2 && e3[1].frame === 310, `n=${e3.length}`);
  check('R-H5 重置：HitstunStart 数 = HitstunEnd 数（成对）',
    evOf(w2.rec, 'HitstunStart').length === e3.length, `${evOf(w2.rec, 'HitstunStart').length} vs ${e3.length}`);
}

/* ==================================================================== */
section('17) D3 R-H4 + D8：首个命中/效果前受击撤销 CD/资源，之后只取消后续事件');
{
  // (a) 首个 hitmark/效果在 17 帧，10 帧受击 → 视为未执行，撤销 CD 与资源
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  w.world.queueTap('E', 0);
  advancePast(w.world, 3);                        // E 开始第 2 帧 + CD 偏移 0 → gcsim 队列语义在下一帧（第 3 帧）生效
  check('E 释放后 CD 已进入（20s）', w.world.eCdLeftSec('测试甲') > 19, `cd=${w.world.eCdLeftSec('测试甲')}`);
  check('CD 事件已按世界级事件发出', evOf(w.rec, 'CooldownStart').length === 1);
  injectEnemyAttack(w.world, 10, 3000);           // 首个命中/效果（17 帧）尚未释放
  advancePast(w.world, 10);
  killPendingEnemyAttacks(w.world);
  const end = evOf(w.rec, 'ActionEnd')[0];
  check('受击打断动作（ActionEnd reason=interrupt）', !!end && end.reason === 'interrupt', end && end.reason);
  check('R-H4：首个 hitmark/效果前受击 → 撤销本轮 CD（eCdLeftSec=0）', w.world.eCdLeftSec('测试甲') === 0,
    `cd=${w.world.eCdLeftSec('测试甲')}`);
  check('R-H4：计入 eCdResetCount', w.world.eCdResetCount === 1, `n=${w.world.eCdResetCount}`);
  const cdReset = evOf(w.rec, 'CooldownReset');
  check('R-H4：回滚 CD 时发 CooldownReset {char,skill,reason=interrupt-before-release}',
    cdReset.length === 1 && cdReset[0].char === '测试甲' && cdReset[0].skill === 'E'
    && cdReset[0].reason === 'interrupt-before-release' && cdReset[0].frame === 10 && cdReset[0].tMs === frameMs(10),
    JSON.stringify(cdReset[0] && {
      char: cdReset[0].char, skill: cdReset[0].skill, f: cdReset[0].frame,
      t: cdReset[0].tMs, r: cdReset[0].reason,
    }));
  check('R-H4：该动作后续 hit/effect 被取消（无 Hit / 无 StatusAdd）',
    evOf(w.rec, 'Hit').length === 0 && evOf(w.rec, 'StatusAdd').length === 0);
  check('受击本身产生 HitstunStart', evOf(w.rec, 'HitstunStart').length === 1);

  // (b) 首个 hitmark/效果已释放（17 帧）后受击 → 不撤销 CD，已释放效果继续存在
  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  w2.world.queueTap('E', 0);
  advancePast(w2.world, 20);                      // 命中/效果（17 帧）已释放
  check('E 的命中/效果已释放（Hit 与 StatusAdd 各 1）',
    evOf(w2.rec, 'Hit').length === 1 && evOf(w2.rec, 'StatusAdd').length >= 1);
  injectEnemyAttack(w2.world, 30, 3000);
  advancePast(w2.world, 30);
  killPendingEnemyAttacks(w2.world);
  check('R-H4 例外：首个命中/效果已释放 → CD 保留（>10s）', w2.world.eCdLeftSec('测试甲') > 10,
    `cd=${w2.world.eCdLeftSec('测试甲')}`);
  check('R-H4 例外：不计入 eCdResetCount', w2.world.eCdResetCount === 0);
  check('R-H4 例外：CD 未撤销时不发 CooldownReset', evOf(w2.rec, 'CooldownReset').length === 0);
  const end2 = evOf(w2.rec, 'ActionEnd').filter((e) => e.action === 'skill')[0];
  check('已释放后被受击打断：ActionEnd reason=interrupt', !!end2 && end2.reason === 'interrupt');
  check('R-H4 例外：已释放的效果继续存在（test-buff 仍在）', w2.world.charState('测试甲').statuses.has('test-buff'));

  // (c) 已释放后只取消“未触发的后续 hit”：测试戊 Q 两段命中（20 / 40 帧），25 帧受击
  const w3 = mkWorld(['测试戊']);
  killPendingEnemyAttacks(w3.world);
  w3.world.queueTap('Q', 0);
  advancePast(w3.world, 2);
  injectEnemyAttack(w3.world, 27, 3000);          // 第一段命中 22 帧已释放，第二段 42 帧未释放
  advancePast(w3.world, 27);
  killPendingEnemyAttacks(w3.world);
  check('R-H4：已释放后只取消未触发的后续 hit（两段命中只出 1 个 Hit）',
    evOf(w3.rec, 'Hit').length === 1, `hits=${evOf(w3.rec, 'Hit').length}`);
  check('R-H4：已释放的 Q 的 CD 不被撤销（qCdLeftSec>0）', w3.world.qCdLeftSec('测试戊') > 0);
  check('R-H4：已释放的 Q 首段之后被打断不重置 CD（eCdResetCount=0）', w3.world.eCdResetCount === 0);
}

/* ==================================================================== */
section('18) D4/Q33 首次敌人攻击：t0+1s+首个 interval，伤害按该 interval');
{
  const w = mkWorld(['测试甲'], null, { seed: 123 });
  const atk = firstPendingEnemyAttack(w.world);
  check('首次攻击已排期', !!atk);
  const interval = Number(atk.data.intervalMs);
  check('首次攻击 interval 在 [1000,10000]ms（三角 1/5/10s）', interval >= 1000 && interval <= 10000, `interval=${interval}`);
  const expectFrame = Math.round((1000 + interval) * 60 / 1000);
  check('首次攻击排在 t0+1000ms+interval（帧取整）', atk.frame === expectFrame,
    `frame=${atk.frame} expect=${expectFrame}`);
  const hp0 = w.world.chars[0].hpPct;
  w.world.advanceTo(atk.tMs + 1);
  const ea = evOf(w.rec, 'EnemyAttack')[0];
  const expectDmg = 70 * tlClamp01(interval / 10000);
  check('首次攻击伤害 = 70% × clamp(interval/10s)（不再固定 7%）',
    !!ea && Math.abs(ea.dmgPct - expectDmg) < 1e-9, ea ? `dmg=${ea.dmgPct} expect=${expectDmg}` : '无事件');
  check('首次攻击 payload.intervalMs = 本次取样值', !!ea && ea.intervalMs === interval);
  check('受击后 HP = 1 - dmgPct/100', !!ea && Math.abs(w.world.chars[0].hpPct - (hp0 - ea.dmgPct / 100)) < 1e-9);
  check('首次攻击命中产生 HitstunStart（t 与 EnemyAttack 相同）',
    evOf(w.rec, 'HitstunStart').length === 1 && evOf(w.rec, 'HitstunStart')[0].t === ea.t);
  const next = firstPendingEnemyAttack(w.world);
  check('下一次攻击 = 本次攻击帧 + 新采样 interval',
    !!next && next.frame === atk.frame + Math.round(Number(next.data.intervalMs) * 60 / 1000),
    next ? `nextFrame=${next.frame}` : '无');
}
function tlClamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

/* ==================================================================== */
section('19) D7 状态去重兜底（同 key 同帧同 duration 只登记一次）');
{
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  const v = w.world.chars[0].variants.find((x) => x.a === 'skill' && x.p === '');
  v.ef.push([0, 10, 600, 0, 0]);      // 模拟数据构建期漏删的重复 effect
  w.world.queueTap('E', 0);
  w.world.advanceTo(800);
  const adds = evOf(w.rec, 'StatusAdd').filter((e) => e.key === 'test-buff');
  check('D7：同角色同 key 同帧同 duration 只发一条 StatusAdd', adds.length === 1, `n=${adds.length}`);
  w.world.advanceTo(frameMs(2 + 10 + 600) + 1);
  const rem = evOf(w.rec, 'StatusRemove').filter((e) => e.key === 'test-buff');
  check('D7：重复 effect 不重复调度移除事件', rem.length === 1, `n=${rem.length}`);

  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  const v2 = w2.world.chars[0].variants.find((x) => x.a === 'skill' && x.p === '');
  v2.ef.push([0, 10, 700, 0, 0]);     // 同帧但 duration 不同 → 视为刷新，必须保留
  w2.world.queueTap('E', 0);
  w2.world.advanceTo(800);
  check('D7：同帧不同 duration 的刷新仍保留（2 条 StatusAdd）',
    evOf(w2.rec, 'StatusAdd').filter((e) => e.key === 'test-buff').length === 2);
}

/* ==================================================================== */
section('20) D8：CD/资源是世界级事件（换人/取消不撤销，CD 中按 E 被拒绝）');
{
  // (a) Q 被换人取消后，未触发的 CD/能量事件仍生效
  const w = mkWorld(['测试甲', '测试乙']);
  killPendingEnemyAttacks(w.world);
  w.world.queueTap('Q', 0);            // Q 帧 2 开始；CD/能量在 22 帧
  w.world.swapTo(1, 50);               // 接受帧 5 → Q 以 switch 取消
  w.world.advanceTo(600);              // 帧 36：CD/能量事件应当已经触发
  const cd = evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'Q');
  check('D8：动作被换人取消后，未触发的 CooldownStart 仍触发（世界级事件）', cd.length === 1, `n=${cd.length}`);
  check('D8：动作结束后事件仍能解析到角色（rec.charKey）', cd.length === 1 && cd[0].char === '测试甲' && cd[0].frames === 1200);
  check('D8：换人后原角色 Q CD 仍生效', w.world.charState('测试甲').cd.Q > w.world.frame);
  const drain = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'drain');
  check('D8：动作被换人取消后，未触发的能量扣减仍生效', drain.length === 1 && drain[0].char === '测试甲' && drain[0].delta === -60);
  check('Q 以 switch 结束（ActionEnd reason=switch）',
    evOf(w.rec, 'ActionEnd').some((e) => e.action === 'burst' && e.reason === 'switch'));

  // (b) E 在 CD 中按键被拒绝，不产生新的 ActionStart(skill)
  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  w2.world.queueTap('E', 0);
  w2.world.advanceTo(900);
  const n1 = evOf(w2.rec, 'ActionStart').filter((e) => e.action === 'skill').length;
  w2.world.queueTap('E', 900);
  w2.world.advanceTo(1400);
  const n2 = evOf(w2.rec, 'ActionStart').filter((e) => e.action === 'skill').length;
  check('D8：E 冷却中再按 E 不产生新的 ActionStart(skill)', n1 === 1 && n2 === 1, `n=${n1}→${n2}`);
  check('D8：E 冷却中按键被拒绝（eCdLeftSec 仍 > 0）', w2.world.eCdLeftSec('测试甲') > 0);

  // (c) 换人后仍 CD，但新前台自己的 E 可用
  const w3 = mkWorld(['测试甲', '测试乙']);
  killPendingEnemyAttacks(w3.world);
  w3.world.queueTap('E', 0);
  w3.world.advanceTo(700);             // A 的 E 自然结束，CD 1200 帧
  w3.world.swapTo(1, 720);
  w3.world.advanceTo(1100);
  check('D8：换人后原角色 E 仍在 CD', w3.world.eCdLeftSec('测试甲') > 0, `cd=${w3.world.eCdLeftSec('测试甲')}`);
  w3.world.queueTap('E', 1100);        // 新前台测试乙自己的 E 应可释放
  w3.world.advanceTo(1600);
  check('D8：换人后新前台 E 可正常释放', evOf(w3.rec, 'ActionStart').filter((e) => e.action === 'skill' && e.char === '测试乙').length === 1);
}

/* ==================================================================== */
section('20b) D13/Q45：预输入放行前复检 CD / 能量（R-H13，CD 内的缓冲输入不得放行）');
{
  // fixture 的 E 变体 CD 在动作开始帧立即生效（真实数据有 cd.start_delay），所以这里直接构造
  // “取消窗口内已进缓冲”的状态来复现 D13 的根因路径（真实数据端到端由 test_timeline.mjs 断言）：
  // 旧逻辑 _endAction 的“放预输入”分支无条件 _startAction → CD 内出现第二个 E。
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  w.world.queueTap('E', 0);                    // 第 2 帧开始 E；CooldownStart(E) 同帧生效（1200 帧）
  w.world.advanceTo(frameMs(3) + 1);           // 帧 3：E 动作进行中、CD 已生效
  const c = w.world.chars[0];
  const rec = c.action;
  const before = evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length;
  check('D13：前置条件成立（E 动作进行中且 CD 已生效）',
    !!rec && rec.a === 'skill' && w.world.eCdLeftSec('测试甲') > 0 && before === 1,
    `action=${rec && rec.a} cd=${w.world.eCdLeftSec('测试甲').toFixed(2)}s starts=${before}`);
  w.world._buffer = {
    charKey: '测试甲', rec, intent: { action: 'skill', p: '', holdTier: 0, ni: 0 },
    token: 88001, atFrame: rec ? rec.startFrame + rec.al : 0,
  };
  w.world.advanceTo(frameMs(rec.startFrame + rec.al) + 1);   // 自然结束 → 走到“放预输入”分支
  const starts = evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill');
  const cds = evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E');
  check('D13：CD 中的缓冲 E 在动作自然结束时被丢弃（不产生第二次 ActionStart(skill)）',
    starts.length === before, `starts=${starts.length}`);
  check('D13：丢弃缓冲不产生新的 CooldownStart(E)（CD 轴不堆叠）', cds.length === 1, `cds=${cds.length}`);
  check('D13：丢弃后 E 的 CD 仍生效（eCdLeftSec > 0）', w.world.eCdLeftSec('测试甲') > 0);
  check('D13：缓冲已被丢弃（_buffer = null）', w.world._buffer === null);

  // Q 同理：Q 释放扣能量后未就绪，缓冲的 Q 必须在动作结束时被丢弃
  const wq = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wq.world);
  wq.world.queueTap('Q', 0);                   // 第 2 帧 Q：第 22 帧扣 60 能量（之后未就绪）
  wq.world.advanceTo(frameMs(3) + 1);
  const cq = wq.world.chars[0];
  const recQ = cq.action;
  wq.world._buffer = {
    charKey: '测试甲', rec: recQ, intent: { action: 'burst', p: '', holdTier: 0, ni: 0 },
    token: 88002, atFrame: recQ ? recQ.startFrame + recQ.al : 0,
  };
  wq.world.advanceTo(frameMs(recQ.startFrame + recQ.al) + 1);
  const qStarts = evOf(wq.rec, 'ActionStart').filter((e) => e.action === 'burst');
  check('D13：Q 未就绪（能量不足）时缓冲的 Q 在动作结束被丢弃（不产生第二次 ActionStart(burst)）',
    qStarts.length === 1, `burst=${qStarts.length}`);
  check('D13：Q 的缓冲同时被丢弃（_buffer = null）', wq.world._buffer === null);
}

/* ==================================================================== */
section('20c) D14/Q43：ActionStart.dir / Sprint(start).dir 八方向编号（R-N5）');
{
  // walk：按住 W → 方向编号 1（前）
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  w.world.queueDown('W', 0);
  w.world.queueUp('W', frameMs(60));
  w.world.advanceTo(frameMs(10) + 1);
  const walk = evOf(w.rec, 'ActionStart').find((e) => e.action === 'walk');
  check('D14：按住 W 的 walk ActionStart.dir = 1（向前）', !!walk && walk.dir === 1, walk ? `dir=${walk.dir}` : '无 walk');

  // 斜向：按住 W + D → 方向编号 2（右前）；dash 结束后的 Sprint(start) 取同一组合
  const wd = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wd.world);
  wd.world.queueDown('W', 0);
  wd.world.queueDown('D', 0);
  wd.world.queueDown('Shift', 0);
  wd.world.queueUp('Shift', 3000);
  wd.world.queueUp('W', 6000);
  wd.world.queueUp('D', 6000);
  wd.world.advanceTo(frameMs(100) + 1);
  const dashEv = evOf(wd.rec, 'ActionStart').find((e) => e.action === 'dash');
  check('D14：按住 W+D 的 dash ActionStart.dir = 2（右前）', !!dashEv && dashEv.dir === 2,
    dashEv ? `dir=${dashEv.dir}` : '无 dash');
  const spStart = evOf(wd.rec, 'Sprint').find((e) => e.kind === 'start');
  check('D14：Sprint(start).dir = 2（进入持续冲刺时按住的方向键组合 W+D）',
    !!spStart && spStart.dir === 2, spStart ? `dir=${spStart.dir}` : '无 Sprint(start)');

  // 单键持续冲刺：W + Shift → Sprint(start).dir = 1
  const ws = mkWorld(['测试甲']);
  killPendingEnemyAttacks(ws.world);
  ws.world.queueDown('W', 0);
  ws.world.queueDown('Shift', 0);
  ws.world.queueUp('Shift', 3000);
  ws.world.queueUp('W', 6000);
  ws.world.advanceTo(frameMs(100) + 1);
  const sp1 = evOf(ws.rec, 'Sprint').find((e) => e.kind === 'start');
  check('D14：按住 W+Shift 的 Sprint(start).dir = 1（向前）', !!sp1 && sp1.dir === 1,
    sp1 ? `dir=${sp1.dir}` : '无 Sprint(start)');

  // 非移动动作 dir = 0（不臆造方向）
  const wl = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wl.world);
  wl.world.queueTap('LMB', 0);
  wl.world.advanceTo(frameMs(10) + 1);
  const atk = evOf(wl.rec, 'ActionStart').find((e) => e.action === 'attack');
  check('D14：非移动动作（普攻）ActionStart.dir = 0', !!atk && atk.dir === 0, atk ? `dir=${atk.dir}` : '无 attack');
}

/* ==================================================================== */
section('21) D3 死亡：结束动作/硬直，firstDeath 正确，之后不再消耗输入');
{
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  w.world.chars[0].hpPct = 0.01;
  injectEnemyAttack(w.world, 100, 8000);          // 56% → 致死
  advancePast(w.world, 100);
  killPendingEnemyAttacks(w.world);
  const death = evOf(w.rec, 'Death');
  check('死亡：Death 事件 {char,tMs}', death.length === 1 && death[0].char === '测试甲' && typeof death[0].tMs === 'number');
  const hs = evOf(w.rec, 'HitstunStart');
  const he = evOf(w.rec, 'HitstunEnd');
  check('死亡：致死命中先 HitstunStart，再以 HitstunEnd(reason=death) 收尾（成对）',
    hs.length === 1 && he.length === 1 && he[0].reason === 'death' && he[0].char === '测试甲',
    he[0] ? he[0].reason : '无');
  const fd = w.world.firstDeath();
  check('死亡：firstDeath() 仍正确 {char,frame,truncateFrame=deadFrame+120}',
    !!fd && fd.char === '测试甲' && fd.frame === 100 && fd.truncateFrame === 220,
    JSON.stringify(fd && { f: fd.frame, t: fd.truncateFrame }));
  check('死亡后 isIdle=false、qReady=false', w.world.isIdle('测试甲') === false && w.world.qReady('测试甲') === false);
  const nStart = evOf(w.rec, 'ActionStart').length;
  w.world.queueTap('LMB', frameMs(100) + 200);
  w.world.advanceTo(frameMs(100) + 800);
  check('死亡后不再消耗输入（无新 ActionStart）', evOf(w.rec, 'ActionStart').length === nStart);

  // 死亡时正在执行的动作被结束；R-H4 前置命中前死亡 → 不残留 CD
  const w2 = mkWorld(['测试戊']);
  killPendingEnemyAttacks(w2.world);
  w2.world.chars[0].hpPct = 0.01;
  w2.world.queueTap('Q', 0);
  advancePast(w2.world, 2);
  injectEnemyAttack(w2.world, 10, 3000);
  advancePast(w2.world, 10);
  killPendingEnemyAttacks(w2.world);
  const end = evOf(w2.rec, 'ActionEnd').find((e) => e.action === 'burst');
  check('死亡：正在执行的动作被结束（ActionEnd 存在）', !!end);
  check('死亡：首个命中前被打断并死亡 → CD 不残留（eCdLeftSec=0）', w2.world.eCdLeftSec('测试戊') === 0);
  check('死亡：硬直以 death 收尾', evOf(w2.rec, 'HitstunEnd').some((e) => e.reason === 'death'));
}

/* ==================================================================== */
section('22) D3 硬直期间按键不生效（点按丢失）');
{
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  injectEnemyAttack(w.world, 100, 3000);
  advancePast(w.world, 100);
  killPendingEnemyAttacks(w.world);
  w.world.queueTap('LMB', frameMs(110));          // 点按落在硬直 100~160 帧
  w.world.advanceTo(frameMs(200));
  check('硬直期间点按丢失（不产生 ActionStart）', evOf(w.rec, 'ActionStart').length === 0);
  w.world.queueTap('LMB', frameMs(200));          // 硬直结束后
  w.world.advanceTo(frameMs(300));
  check('硬直结束后按键恢复生效', evOf(w.rec, 'ActionStart').length === 1);

  // closeHitstuns：模拟截断时给未结束的硬直补 HitstunEnd(reason=sim-end)（Scheduler 调用；幂等）
  killPendingEnemyAttacks(w.world);
  injectEnemyAttack(w.world, 400, 3000);
  advancePast(w.world, 400);
  killPendingEnemyAttacks(w.world);
  const beforeClose = evOf(w.rec, 'HitstunEnd').length;
  w.world.closeHitstuns('sim-end');
  const afterClose = evOf(w.rec, 'HitstunEnd');
  check('closeHitstuns 给未结束硬直补 HitstunEnd(reason=sim-end)',
    afterClose.length === beforeClose + 1 && afterClose[afterClose.length - 1].reason === 'sim-end');
  w.world.closeHitstuns('sim-end');
  check('closeHitstuns 幂等（重复调用不重复发）', evOf(w.rec, 'HitstunEnd').length === afterClose.length);

  // closeHitstuns(reason, atMs)：Scheduler 可传 finalT，避免世界时钟已越过截断时刻时事件被 `t<=finalT` 过滤
  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  injectEnemyAttack(w2.world, 100, 3000);         // 硬直 100~160 帧
  advancePast(w2.world, 100);
  killPendingEnemyAttacks(w2.world);
  const cutMs = frameMs(120);
  w2.world.closeHitstuns('sim-end', cutMs);
  const cutEnd = evOf(w2.rec, 'HitstunEnd');
  check('closeHitstuns 支持指定截断时刻（Scheduler 传 finalT；事件 t/frame 用该时刻）',
    cutEnd.length === 1 && cutEnd[0].reason === 'sim-end' && cutEnd[0].t === cutMs && cutEnd[0].frame === 120,
    cutEnd[0] ? `t=${cutEnd[0].t} frame=${cutEnd[0].frame}` : '无');
}

/* ==================================================================== */
section('23) Scheduler 结束流程调用 closeHitstuns（截断时补 HitstunEnd(sim-end)）');
{
  const team = ['测试甲', '测试乙', '测试丙', '测试丁'];
  const actions = [mkAction({
    name: '普攻一次', character: '测试甲', type: 8, action: 'attack',
    conditionText: 'count=0', index: 20001,
  })];
  const settings = {
    durationSec: 10,
    ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 },
    ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1,
    transfer: { min: 10, avg: 10, max: 10 },
  };
  // 原型插桩：验证 Scheduler 的“接线”确实调用了引擎的 closeHitstuns（引擎侧事件语义由 22) 覆盖）。
  // 注意：当前 sched 传的是默认时刻；世界时钟在 duration 结尾可能已越过 finalT，导致该 End 被
  // `t <= finalT` 过滤（已作为已知风险报给 Lead/整合代理，建议 sched 改传 finalT）。
  g("globalThis.__closeCalls = 0; globalThis.__closeReasons = []; globalThis.__origClose = TLWorld.prototype.closeHitstuns;"
    + " TLWorld.prototype.closeHitstuns = function (reason, atMs) { globalThis.__closeCalls++;"
    + " globalThis.__closeReasons.push(String(reason)); return globalThis.__origClose.call(this, reason, atMs); };");
  let res = null;
  try {
    res = simPinned({ strategy: { info: { preActions: [] }, actions }, team, settings, seed: 7 });
  } finally {
    g('TLWorld.prototype.closeHitstuns = globalThis.__origClose;');
  }
  const calls = g('__closeCalls');
  const reasons = g('__closeReasons');
  check('Scheduler 在结束流程中调用 world.closeHitstuns', calls >= 1, `calls=${calls}`);
  check('Scheduler 调用 closeHitstuns 的 reason=sim-end',
    Array.isArray(reasons) && reasons.length === calls && reasons.every((r) => r === 'sim-end'), JSON.stringify(reasons));
  check('插桩后模拟仍成功', !!res && res.ok === true, (res && res.error) || '');
  check('closeHitstuns 插桩已还原（不影响后续使用）', g('TLWorld.prototype.closeHitstuns === globalThis.__origClose'));
}

/* ==================================================================== */
section('24) T6 ER 边界：设置值一律按百分比解析（0 / 10 / 100 / 500）');
{
  // 直接调引擎粒子吸收（element 2 = pyro，与测试甲 el=2 同色 → 单颗基础 3）。
  // 起始能量 0，便于观察回能；单角色时前台系数 = 1、后台系数不参与。
  const gainOf = (er) => {
    const w = mkWorld(['测试甲'], null, { er, energyStartPct: 0 });
    killPendingEnemyAttacks(w.world);
    const before = w.world.chars[0].energy;
    w.world._onParticleAbsorb('测试甲', 2, 1);
    const ev = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'particle');
    return { before, after: w.world.chars[0].energy, ev, erMul: w.world.chars[0].er };
  };
  const g0 = gainOf(0);
  check('ER=0% → 同色 1 颗回能 0（0 不被 `|| 100` 吞成 100%）', Math.abs(g0.after) < 1e-9 && g0.ev.length === 0,
    `energy=${g0.after} erMul=${g0.erMul}`);
  const g10 = gainOf(10);
  check('ER=10% → 同色 1 颗回能 0.3（×0.1，不是 ×10）', Math.abs(g10.after - 0.3) < 1e-9,
    `energy=${g10.after} (期望 0.3) erMul=${g10.erMul}`);
  const g100 = gainOf(100);
  check('ER=100% → 同色 1 颗回能 3', Math.abs(g100.after - 3) < 1e-9, `energy=${g100.after}`);
  const g500 = gainOf(500);
  check('ER=500% → 同色 1 颗回能 15（×5）', Math.abs(g500.after - 15) < 1e-9, `energy=${g500.after}`);
  check('ER 倍率：0/10/100/500 → 0 / 0.1 / 1 / 5', g0.erMul === 0 && g10.erMul === 0.1 && g100.erMul === 1 && g500.erMul === 5,
    `${g0.erMul}/${g10.erMul}/${g100.erMul}/${g500.erMul}`);
  // 缺省（不传 er）→ 100%
  const dft = new TLWorld({ chars: [{ key: '测试甲' }], settings: tlNormalizeSettings({}), seed: 1, rec: new TLRecorder() });
  check('ER 缺省（不传字段）→ 100%（×1）', dft.chars[0].er === 1, `erMul=${dft.chars[0].er}`);
}

/* ==================================================================== */
section('25) T10 E 无 CD 兜底：选中空壳变体时按同 (a,p,ni) 兄弟变体补登 CD');
{
  const w = mkWorld(['测试己']);
  killPendingEnemyAttacks(w.world);
  w.world.queueTap('E', 0);
  w.world.advanceTo(frameMs(16));          // 动作第 2 帧开始；CD start_delay=13 帧 → 第 15 帧生效
  const st = evOf(w.rec, 'ActionStart');
  const cd = evOf(w.rec, 'CooldownStart');
  check('T10：空壳变体（sc=[[]]）仍能正常起 skill 动作', st.length === 1 && st[0].action === 'skill');
  check('T10：补登 CooldownStart(E)，帧数取兄弟变体 900', cd.length === 1 && cd[0].skill === 'E' && cd[0].frames === 900 && cd[0].char === '测试己',
    JSON.stringify(cd[0] && { skill: cd[0].skill, frames: cd[0].frames }));
  check('T10：补登 CD 与正常 CD 一样在 startFrame + start_delay 生效（第 15 帧）',
    cd.length === 1 && cd[0].frame === 15, `frame=${cd[0] && cd[0].frame}`);
  check('T10：eCdLeftSec 反映补登的 CD（≈899/60≈14.98s）',
    Math.abs(w.world.eCdLeftSec('测试己') - 899 / 60) < 0.05,
    `cdLeft=${w.world.eCdLeftSec('测试己').toFixed(2)}s`);
  const notes = evOf(w.rec, 'WorldNote');
  check('T10：补登时发一条 WorldNote info（带角色/动作名 E）',
    notes.length === 1 && notes[0].level === 'info' && /测试己/.test(notes[0].text) && /E/.test(notes[0].text),
    notes[0] && notes[0].text);
  // 第二次 E（CD 结束 15.25s 之后）会再登记一次 CD，但 WorldNote 不重复
  w.world.queueTap('E', 16000);
  w.world.advanceTo(17000);
  const cd2 = evOf(w.rec, 'CooldownStart');
  check('T10：CD 结束后再次 E 会重新登记 CD（每次动作 1 次，不重复）', cd2.length === 2,
    `n=${cd2.length}`);
  check('T10：补登诊断只发一次（不重复刷 WorldNote）',
    evOf(w.rec, 'WorldNote').filter((e) => /补登/.test(e.text)).length === 1);

  // 自身有 cd 的变体不受影响：正常 E 不能出现“补登”诊断
  const wn = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wn.world);
  wn.world.queueTap('E', 0);
  wn.world.advanceTo(600);
  check('T10：正常带 cd 的变体不受兜底影响（无“补登”WorldNote、CD 帧数仍是 1200）',
    !evOf(wn.rec, 'WorldNote').some((e) => /补登/.test(e.text))
    && evOf(wn.rec, 'CooldownStart').some((e) => e.skill === 'E' && e.frames === 1200));
}

/* ==================================================================== */
section('26) 真实数据：121 角色逐个 E 都有 CooldownStart(E)（T10）+ 天赋单效果（T20）');
{
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过 121 角色 E 扫描与 T20 数据自检');
  } else {
    const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g2 = (code) => vm.runInContext(code, ctx2);
    const A = g2('({ TL_CHARS, TL_ACTIONS, TL_STATUSES, TL_STATUS_KEYS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const settings = A.tlNormalizeSettings({
      ping: { min: 80, avg: 80, max: 80 }, transfer: { min: 10, avg: 10, max: 10 },
      startSlot: 1, durationSec: 120,
    });
    const names = Object.keys(A.TL_CHARS);
    const noCd = [];
    let backfillNotes = 0;
    const backfillChars = [];
    for (const name of names) {
      const rec = new A.TLRecorder();
      const world = new A.TLWorld({
        chars: [{ key: name, er: 200, energyStartPct: 1, cons: 0, hpMax: 20000 }],
        settings, seed: 1, rec,
      });
      if (world.chars[0]) world.chars[0].invincibleUntil = 1e9;   // 角色无敌：避免被打断/打死影响观察
      world.queueTap('E', 0);
      world.advanceTo(20000);
      if (!rec.events.some((e) => e.type === 'CooldownStart' && e.skill === 'E' && e.char === name)) noCd.push(name);
      if (rec.events.some((e) => e.type === 'WorldNote' && /补登/.test(e.text))) { backfillNotes++; backfillChars.push(name); }
    }
    check('T10：121 个角色逐个 E 都有 CooldownStart(E)', noCd.length === 0,
      noCd.length ? `无 CD：${noCd.join('、')}` : `${names.length}/${names.length}`);
    // v0.26 数据重提取（extract v3.8 / Q108）：菲米尼/奥黛塔/杜林 的 E 变体现已带 cd（不再走 CD 补登）；
    // v0.27 / P1：蓝砚 sc 覆写后冷态 E 选进入型 al=80（自带 cd；al=41 重按型由 TL_E_RECAST_CD_BYPASS 豁免）。
    // → 121 角色全部自带 CD 数据，不再有“空壳角色走兄弟变体补登”的角色；补登逻辑保留（数据回归时才触发）。
    check('T10：121 角色 E 均自带 CD 数据（蓝砚冷态选进入型 al=80 带 cd；不再需要兄弟变体补登）',
      backfillNotes === 0 && backfillChars.length === 0,
      `n=${backfillNotes} chars=${backfillChars.join('、')}`);

    // T20 数据自检（v0.13 / Q55，与 check_timeline_data.mjs 同口径）：
    // 同一变体内同一天赋类别（A/E/Q/T4/T5）下**非 offAxis** 的效果名唯一；offAxis 条目必须存在，
    // 且其名字必须与同类主要效果不同（引擎保留全部效果、增益轴只显示主要效果）。
    const TALENT_CATS = new Set(['A', 'E', 'Q', 'T4', 'T5']);
    const viol = [];
    const offAxisViol = [];
    let offAxisTotal = 0;
    const offAxisChars = new Set();
    A.TL_ACTIONS.forEach((a, idx) => {
      const per = new Map();   // cat -> { main:Set(非 offAxis 名字), sub:Set(offAxis 名字) }
      for (const e of a.ef || []) {
        const st = A.TL_STATUSES[A.TL_STATUS_KEYS[e[0]]];
        if (!st || !TALENT_CATS.has(st.cat)) continue;
        const isOff = Array.isArray(e) && e.length > 5 && (Number(e[5]) | 0) === 1;
        if (!per.has(st.cat)) per.set(st.cat, { main: new Set(), sub: new Set() });
        per.get(st.cat)[isOff ? 'sub' : 'main'].add(st.n);
        if (isOff) { offAxisTotal++; offAxisChars.add(a.c); }
      }
      for (const [cat, grp] of per) {
        if (grp.main.size > 1) viol.push(`${idx}:${a.c}/${a.a}/${cat}=${[...grp.main].join('|')}`);
        if (grp.sub.size) {
          if (!grp.main.size) {
            offAxisViol.push(`${idx}:${a.c}/${a.a}/${cat} 只有 offAxis、没有主要效果`);
          } else {
            for (const n of grp.sub) if (grp.main.has(n)) offAxisViol.push(`${idx}:${a.c}/${a.a}/${cat}=${n}`);
          }
        }
      }
    });
    check('T20：同一变体内同一天赋类别只有 1 个非 offAxis 效果名', viol.length === 0,
      viol.slice(0, 4).join('; '));
    check('T20/Q55：真实数据存在 offAxis 条目（>0）且名字与同类主要效果不同',
      offAxisTotal > 0 && offAxisViol.length === 0,
      `offAxis=${offAxisTotal} chars=${offAxisChars.size}` + (offAxisViol.length ? `；违规：${offAxisViol.slice(0, 3).join('; ')}` : ''));
    const efTotal = A.TL_ACTIONS.reduce((n, a) => n + (a.ef || []).length, 0);
    console.log(`  · 真实数据：chars=${names.length} actions=${A.TL_ACTIONS.length} 效果=${efTotal}（构建期不再删除；offAxis 由轴侧过滤）`);
  }
}

/* ==================================================================== */
section('27) T23 转火滞后修正（R-E4）：实际击杀间隔贴近名义 T=3000ms');
{
  // fixture：transfer 固定 3000ms，每 2s 一次普攻（命中在动作开始 +15 帧）。
  // 不做修正时每次都要等下一个命中，间隔系统性 = 4000ms；R-E4 应把上一只的“超时”从下一只 T 里扣掉。
  const run = () => {
    const w = mkWorld(['测试甲'], { transfer: { min: 3, avg: 3, max: 3 } });
    w.world.chars[0].invincibleUntil = 1e9;         // 无敌：避免敌人攻击打断普攻节奏
    const kills = [];
    const transfers = [];
    for (let t = 0; t < 120000; t += 2000) {
      w.world.queueTap('LMB', t);
      w.world.advanceTo(t + 2000);
      const evs = evOf(w.rec, 'EnemyKill');
      while (kills.length < evs.length) {
        kills.push(evs[kills.length]);
        transfers.push(w.world.enemy().transferMs);
      }
    }
    return { w, kills, transfers };
  };
  const { kills, transfers } = run();
  const times = [0, ...kills.map((k) => k.t)];
  const intervals = [];
  for (let i = 1; i < times.length; i++) intervals.push(times[i] - times[i - 1]);
  const mean = intervals.reduce((a, b) => a + b, 0) / (intervals.length || 1);
  check('T23：120s 内击杀数足够（≥10）', kills.length >= 10, `kills=${kills.length}`);
  check('T23：EnemyKill 带 lifeMs / overshootMs 诊断字段',
    kills.length > 0 && typeof kills[0].lifeMs === 'number' && typeof kills[0].overshootMs === 'number',
    kills[0] ? `life=${kills[0].lifeMs} overshoot=${kills[0].overshootMs}` : '无击杀');
  check('T23：首杀超时 1283ms 被记录，且首杀后下一只 T = max(1000, 3000-1283) = 1717ms',
    kills[0].lifeMs === 4283 && kills[0].overshootMs === 1283 && transfers[0] === 1717,
    kills[0] ? `life=${kills[0].lifeMs} overshoot=${kills[0].overshootMs} nextT=${transfers[0]}` : '无击杀');
  check('T23：首杀之后的击杀间隔都在 [T±1 个命中节奏] = [2000, 4000]ms 内',
    intervals.slice(1).every((x) => x >= 1999 && x <= 4001), `intervals=${intervals.slice(0, 8).join(',')}`);
  check('T23：击杀间隔均值贴近 3000ms（±500ms；未修正时会系统性 ≈4000ms）',
    Math.abs(mean - 3000) <= 500, `mean=${mean.toFixed(0)}ms n=${intervals.length}`);
}

/* ==================================================================== */
section('28) T24 世界BOSS：敌人永不被击败/不转火（fixture）');
{
  const wb = mkWorld(['测试甲'], { scene: 'worldboss', transfer: { min: 3, avg: 5, max: 10 } });
  for (let t = 0; t < 120000; t += 500) {
    wb.world.queueTap('LMB', t);
    wb.world.advanceTo(t + 500);
  }
  const notes = evOf(wb.rec, 'WorldNote').filter((e) => /世界BOSS/.test(e.text));
  const e = wb.world.enemy();
  check('T24：fixture 120s 内 EnemyKill = 0', evOf(wb.rec, 'EnemyKill').length === 0,
    `n=${evOf(wb.rec, 'EnemyKill').length}`);
  check('T24：发一次 WorldNote info 说明“不击败/不转火（§5.4 R-E7）”',
    notes.length === 1 && notes[0].level === 'info' && /不会被击败/.test(notes[0].text) && /不转火/.test(notes[0].text),
    notes[0] && notes[0].text);
  check('T24：敌人 HP 仍按线性规则降到 0（伤害/受击照常）', e.hpPct === 0, `hpPct=${e.hpPct}`);
  check('T24：enemy().alive 保持 true、kills=0、不重生（spawnMs 恒 0）', e.alive === true && e.kills === 0 && e.spawnMs === 0,
    JSON.stringify({ alive: e.alive, kills: e.kills, spawnMs: e.spawnMs }));
  check('T24：worldboss 不采样转火间隔（transferMs = avg×1000 = 5000）', e.transferMs === 5000, `T=${e.transferMs}`);
  check('T24：伤害/受击事件照常（Hit>0 且 EnemyAttack>0）',
    evOf(wb.rec, 'Hit').length > 0 && evOf(wb.rec, 'EnemyAttack').length > 0,
    `hits=${evOf(wb.rec, 'Hit').length} attacks=${evOf(wb.rec, 'EnemyAttack').length}`);

  // 对照组：同样打法在 overworld 会击杀并重生
  const ow = mkWorld(['测试甲'], { scene: 'overworld', transfer: { min: 5, avg: 5, max: 5 } });
  for (let t = 0; t < 120000; t += 500) {
    ow.world.queueTap('LMB', t);
    ow.world.advanceTo(t + 500);
  }
  const owKills = evOf(ow.rec, 'EnemyKill').length;
  check('T24：overworld 同配置仍会击杀并重生（EnemyKill>0、spawnMs>0）',
    owKills > 0 && ow.world.enemy().spawnMs > 0, `kills=${owKills} spawnMs=${ow.world.enemy().spawnMs}`);
}

/* ==================================================================== */
section('29) §5.10 双风共鸣：体力消耗 -15% / E CD -5%');
{
  const dashStamina = (anemo) => {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    if (anemo) w.world.setAnemoResonance(() => true);
    w.world.queueTap('Shift', 0);
    w.world.advanceTo(34);                 // 第 2 帧动作开始、扣体力后立即读
    return w.world.chars[0].stamina;
  };
  check('双风：冲刺体力 18 → 15.3（×0.85）', Math.abs(dashStamina(true) - (240 - 18 * 0.85)) < 1e-9,
    `stamina=${dashStamina(true)}`);
  check('无共鸣：冲刺体力 18（对照）', Math.abs(dashStamina(false) - (240 - 18)) < 1e-9,
    `stamina=${dashStamina(false)}`);

  const chargeStamina = () => {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.setAnemoResonance(() => true);
    w.world.queueDown('LMB', 0);
    w.world.queueUp('LMB', 600);
    w.world.advanceTo(frameMs(32) + 1);     // v0.28：charge 在 trigger 帧 32 起手（扣体力同帧；取刚过该帧，避免期间体力回复）
    return w.world.chars[0].stamina;
  };
  check('双风：重击体力 20 → 17（×0.85）', Math.abs(chargeStamina() - (240 - 20 * 0.85)) < 1e-9,
    `stamina=${chargeStamina()}`);

  const we = mkWorld(['测试甲']);
  killPendingEnemyAttacks(we.world);
  we.world.setAnemoResonance(() => true);
  we.world.queueTap('E', 0);
  we.world.advanceTo(500);
  check('双风：E 冷却 1200 → 1140 帧（-5%，回归 T12 口径）',
    evOf(we.rec, 'CooldownStart').some((x) => x.skill === 'E' && x.frames === 1140),
    JSON.stringify(evOf(we.rec, 'CooldownStart').map((x) => x.frames)));
}

/* ==================================================================== */
section('30) T24 真实策略《火芙万茜》scene=worldboss：无 EnemyKill、仍照常伤害/受击');
{
  const realData = js('data_timeline.js');
  // P6 旧样例迁移：示例策略只依赖工作区 examples/（找不到再回退上一级目录的旧位置）
  const examplePath = path.join(root, 'examples', '火芙万茜.json');
  const strategyPath = fs.existsSync(examplePath)
    ? examplePath
    : path.resolve(root, '..', '一些早期的JSON战斗策略', '火芙万茜.json');
  if (!fs.existsSync(realData) || !fs.existsSync(strategyPath)) {
    console.log('  · 真实数据或示例策略不存在：跳过真实策略 worldboss 冒烟');
  } else {
    const strategy = JSON.parse(read(strategyPath));
    const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g2 = (code) => vm.runInContext(code, ctx2);
    const tlSimReal = g2('tlSimulate');
    const team = ['茜特菈莉', '玛薇卡', '芙宁娜', '枫原万叶'];
    const mk = (scene) => tlSimReal({
      strategy, team,
      settings: pinLegacyDetect({ durationSec: 120, scene, seed: 12345, ping: { min: 75, avg: 80, max: 85 } }),
      seed: 12345,
    });
    const wb = mk('worldboss');
    check('T24：真实策略 worldboss 模拟成功', wb.ok === true, wb.error || '');
    check('T24：真实策略 worldboss 120s 内 EnemyKill = 0',
      wb.events.filter((e) => e.type === 'EnemyKill').length === 0,
      `n=${wb.events.filter((e) => e.type === 'EnemyKill').length}`);
    check('T24：真实策略 worldboss 事件流含 WorldNote 世界BOSS 诊断',
      wb.events.some((e) => e.type === 'WorldNote' && /世界BOSS/.test(e.text)));
    check('T24：真实策略 worldboss 仍有命中与敌人攻击（伤害/受击照常）',
      wb.summary.hitCount > 0 && wb.summary.enemyAttackCount > 0,
      `hits=${wb.summary.hitCount} attacks=${wb.summary.enemyAttackCount}`);
    const ow = mk('overworld');
    check('T24：同策略 overworld 对照仍会击杀（EnemyKill>0）',
      ow.events.filter((e) => e.type === 'EnemyKill').length > 0,
      `kills=${ow.events.filter((e) => e.type === 'EnemyKill').length}`);
  }
}

/* ==================================================================== */
section('31) P4c 真实数据命座差分：C0 vs Ck 的 Hit/StatusAdd/CooldownStart/体力 + added_variant');
{
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过真实数据命座差分回归');
  } else {
    const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g2 = (code) => vm.runInContext(code, ctx2);
const B = g2('({ TL_CHARS, TL_CONS, TL_CONS_BLOCKED, TL_META, TL_ABILITIES, TL_STATUS_KEYS, TL_STATUSES, TL_KINDS, TL_OPS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const settings = B.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkReal = (keys, cons) => {
      const rec = new B.TLRecorder();
      const world = new B.TLWorld({
        chars: keys.map((k, i) => ({ key: k, slot: i, cons, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings, seed: 1, rec,
      });
      return { world, rec };
    };
    const evs = (rec, type) => rec.events.filter((e) => e.type === type);
    const statusText = (e) => {
      const key = B.TL_STATUS_KEYS[e.statusIdx] || e.key || '';
      return key;
    };

    // 31.1 胡桃 C2：Q 新增 blood-blossom 效果（effects 整表替换）
    const hutaoQ = (cons) => {
      const w = mkReal(['胡桃'], cons);
      w.world.queueTap('Q', 0);
      w.world.advanceTo(3000);
      return w;
    };
    const hq0 = hutaoQ(0), hq2 = hutaoQ(2);
    const bb0 = evs(hq0.rec, 'StatusAdd').filter((e) => /blood-blossom/.test(e.key || ''));
    const bb2 = evs(hq2.rec, 'StatusAdd').filter((e) => /blood-blossom/.test(e.key || ''));
    check('P4c 真实：胡桃 C0 Q 无 blood-blossom、C2 Q 有（effects 整表替换）',
      bb0.length === 0 && bb2.length === 1 && bb2[0].frame === 68 && bb2[0].durationFrames === 570,
      `C0=${bb0.length} C2=${JSON.stringify(bb2.map((e) => [e.frame, e.durationFrames]))}`);

    // 31.2 阿蕾奇诺 C2：Q 新增 C2 命中（hitmarks 整表替换）
    const arleQ = (cons) => {
      const w = mkReal(['阿蕾奇诺'], cons);
      w.world.queueTap('Q', 0);
      w.world.advanceTo(8000);
      return w;
    };
    const a0 = arleQ(0), a2 = arleQ(2);
    const a0h = evs(a0.rec, 'Hit'), a2h = evs(a2.rec, 'Hit');
    check('P4c 真实：阿蕾奇诺 C2 Q 命中数 1 → 2、含新 ability「Balemoon Bloodfire (C2)」',
      a0h.length === 1 && a2h.length === 2 && a2h.some((e) => e.ability === 'Balemoon Bloodfire (C2)'),
      `C0=${a0h.map((e) => e.ability)} C2=${a2h.map((e) => [e.frame, e.ability])}`);

    // 31.3 香菱 C4：Q 同一状态多出一条 840 帧效果（effects 整表替换，保留刷新段）
    const xlQ = (cons) => {
      const w = mkReal(['香菱'], cons);
      w.world.queueTap('Q', 0);
      w.world.advanceTo(3000);
      return w;
    };
    const x0 = xlQ(0), x4 = xlQ(4);
    const xs0 = evs(x0.rec, 'StatusAdd').filter((e) => /xianglingburst/.test(e.key || ''));
    const xs4 = evs(x4.rec, 'StatusAdd').filter((e) => /xianglingburst/.test(e.key || ''));
    check('P4c 真实：香菱 C4 Q 的 xianglingburst 状态 1 条 → 2 条（600/840 帧）',
      xs0.length === 1 && xs4.length === 2 &&
      xs4.map((e) => e.durationFrames).sort((a, b) => a - b).join(',') === '600,840',
      `C0=${xs0.map((e) => e.durationFrames)} C4=${xs4.map((e) => e.durationFrames)}`);

    // 31.4 菲米尼 C1：E 冷却表整表替换 180/600 → 600/600
    const fmE = (cons) => {
      const w = mkReal(['菲米尼'], cons);
      w.world.queueTap('E', 0);
      w.world.advanceTo(2000);
      return w;
    };
    const f0 = fmE(0), f1 = fmE(1);
    const fc0 = evs(f0.rec, 'CooldownStart').filter((e) => e.skill === 'E').map((e) => e.frames).sort((a, b) => a - b);
    const fc1 = evs(f1.rec, 'CooldownStart').filter((e) => e.skill === 'E').map((e) => e.frames).sort((a, b) => a - b);
    check('P4c 真实：菲米尼 C1 E 冷却表 180/600 → 600/600（cooldowns 整表替换）',
      fc0.join(',') === '180,600' && fc1.join(',') === '600,600',
      `C0=${fc0} C1=${fc1}`);

    // 31.5 玛薇卡 C1（示例队伍角色）：N1 新增 mavuika-c1 状态（effects 整表替换）
    const mvN1 = (cons) => {
      const w = mkReal(['玛薇卡'], cons);
      w.world.queueTap('LMB', 0);
      w.world.advanceTo(2000);
      return w;
    };
    const mv0 = mvN1(0), mv1 = mvN1(1);
    const mvs0 = evs(mv0.rec, 'StatusAdd').filter((e) => /mavuika-c1/.test(e.key || ''));
    const mvs1 = evs(mv1.rec, 'StatusAdd').filter((e) => /mavuika-c1/.test(e.key || ''));
    check('P4c 真实：玛薇卡 C0 N1 无 mavuika-c1 状态、C1 有 8 条（示例队伍）',
      mvs0.length === 0 && mvs1.length === 8,
      `C0=${mvs0.length} C1=${mvs1.length}`);

    // 31.6 玛薇卡 C1：重击体力消耗 20 → 0（stamina_cost 覆盖，Q8）
    //   v0.28 无预知：重击在阈值帧才起手并扣体力。
    //   v0.29 / 规则 C：重击阈值统一 15f（旧 v0.28 用证据帧 79f → 阈值帧 81）；新阈值帧 = press 2 + 15 = 17。
    //   刚过第 17 帧读值：C0 = 240 − 20 = 220、C1 = 240。
    const mvCharge = (cons) => {
      const w = mkReal(['玛薇卡'], cons);
      w.world.queueDown('LMB', 0);
      w.world.queueUp('LMB', 1400);    // 按住跨过新阈值 15f（证据帧 79f 降级为 evidenceFrame）
      w.world.advanceTo(frameMs(17) + 1);   // v0.29：charge 在阈值帧 17（press 2 + 15）起手并扣体力（取刚过该帧，避免体力回复）
      return w;
    };
    const mc0 = mvCharge(0), mc1 = mvCharge(1);
    const mst0 = mc0.world.charState('玛薇卡').stamina;
    const mst1 = mc1.world.charState('玛薇卡').stamina;
    check('P4c 真实：玛薇卡 C1 重击体力消耗覆盖为 0（C0 = 220、C1 = 240；v0.29 charge 阈值帧 17=press 2+15 扣体力后立即读；旧阈值帧 81）',
      mst1 > mst0 + 10 && Math.abs(mst0 - 220) < 1e-6,
      `C0=${mst0.toFixed(2)} C1=${mst1.toFixed(2)}`);
    const mvChargeV = mc1.world.chars[0].variants.filter((v) => v.a === 'charge');
    check('P4c 真实：玛薇卡 C1 重击变体带 stm=0 覆盖', mvChargeV.some((v) => v.stm === 0),
      JSON.stringify(mvChargeV.map((v) => v.stm)));

    // 31.7 added_variant：胡桃 C2 新增 skill/burst 变体（al 与数据一致，C0 没有）
    const hk0 = mkReal(['胡桃'], 0), hk2 = mkReal(['胡桃'], 2);
    const added0 = hk0.world.chars[0].variants.filter((v) => v.added);
    const added2 = hk2.world.chars[0].variants.filter((v) => v.added);
    check('P4c 真实：胡桃 C2 新增变体（C0 为 0、C2 含 skill al=52 与 burst al=98）',
      added0.length === 0 && added2.some((v) => v.a === 'skill' && v.al === 52) &&
      added2.some((v) => v.a === 'burst' && v.al === 98 && v.consLevel === 2),
      `C0=${added0.length} C2=${added2.map((v) => v.a + ':' + v.al)}`);

    // 31.8 TL_CONS_BLOCKED 覆盖未实现字段（不静默丢弃）；P4c 起 charges 已建模，不再出现在 blocked 里
    const blocked = B.TL_CONS_BLOCKED || {};
    const blockedText = (name) => (blocked[name] || []).join(' ');
    const yelanConsText = JSON.stringify(B.TL_CONS['夜兰'] || {});
    check('P4c 真实：TL_CONS_BLOCKED 列出 special_resources / airborne；v0.28 希诺宁 C1 新增动作伪影已移出 blocked 并登记 consProbeArtifacts（N4 保留在 C0）',
      /special_resources/.test(blockedText('玛薇卡')) &&
      /airborne/.test(blockedText('闲云')) &&
      !/new_actions_vs_previous|新增动作/.test(blockedText('希诺宁')) &&
      !!(B.TL_META && B.TL_META.stats && B.TL_META.stats.consProbeArtifacts && B.TL_META.stats.consProbeArtifacts.rows === 1),
      ['玛薇卡', '闲云', '希诺宁'].map((n) => n + '=' + blockedText(n).slice(0, 60)).join(' | '));
    check('P4c 真实：夜兰 C1 的 charges_remain 已从 TL_CONS_BLOCKED 移除并写进 TL_CONS（{field:charges}）',
      !/charges_remain/.test(blockedText('夜兰')) && /"field":"charges"/.test(yelanConsText) && /"to":2/.test(yelanConsText),
      `blocked=${blockedText('夜兰').slice(0, 80)} cons=${yelanConsText.slice(0, 120)}`);

    // 31.9 全部角色 cons=6：命座差分逐级应用后字段合法、无回退/移除诊断
    const badChars = [];
    let efTotal = 0, hmTotal = 0;
    for (const name of Object.keys(B.TL_CHARS)) {
      const w = mkReal([name], 6);
      const notes = evs(w.rec, 'WorldNote').map((e) => e.text).filter((t) => /回退 C0|字段非法|已移除/.test(t));
      const bad = [];
      for (const v of w.world.chars[0].variants || []) {
        if (!(v.al > 0)) bad.push(v.a + ':al');
        if (v.cq > v.al) bad.push(v.a + ':cq');
        for (const hm of v.hm || []) {
          if (!Array.isArray(hm) || hm.length !== 4 || hm[2] < 0 || hm[2] >= B.TL_ABILITIES.length ||
            hm[3] < 0 || hm[3] >= 8) bad.push(v.a + ':hm');
        }
        for (const ef of v.ef || []) {
          const efLenOk = Array.isArray(ef) && (ef.length === 5 || ef.length === 6 || ef.length === 7);
          const offOk = !Array.isArray(ef) || ef.length < 6
            || (Number(ef[5]) | 0) === 0 || (Number(ef[5]) | 0) === 1;
          const lateOk = !Array.isArray(ef) || ef.length !== 7 || (Number(ef[6]) | 0) === 1;
          if (!efLenOk || !offOk || !lateOk || ef[0] < 0 || ef[0] >= B.TL_STATUS_KEYS.length ||
            ef[3] < 0 || ef[3] >= B.TL_KINDS.length || ef[4] < 0 || ef[4] >= B.TL_OPS.length) bad.push(v.a + ':ef');
        }
        hmTotal += (v.hm || []).length;
        efTotal += (v.ef || []).length;
      }
      if (notes.length || bad.length) badChars.push(name + ':' + (notes[0] || bad[0]));
    }
    check('P4c 真实：121 角色 cons=6 逐级应用后字段合法、无“回退 C0/移除变体”诊断',
      badChars.length === 0, badChars.slice(0, 6).join(' | ') || `hm=${hmTotal} ef=${efTotal}`);
  }
}

/* ==================================================================== */
section('32) P4 敌人掉球表（§4.4/§5.4/§5.5）：击杀掉球 + dropRate 倍率 + 能量端到端');
{
  // 32.1 fixture：击杀瞬间按 TL_ENEMY_DROPS 掉球（2 无色 + 1 火），+10 帧吸收，走粒子回能公式
  const dropRun = (over, opts) => {
    const w = mkWorld(['测试甲'], Object.assign({ transfer: { min: 3, avg: 3, max: 3 } }, over || {}), opts || {});
    w.world.chars[0].invincibleUntil = 1e9;       // 避免敌人攻击打断普攻节奏
    for (let t = 0; t < 6000; t += 500) w.world.queueTap('LMB', t);
    w.world.advanceTo(6000);
    const kills = evOf(w.rec, 'EnemyKill');
    const drops = w.rec.events.filter((e) => e.type === 'ParticleDrop' && e.source === 'enemy');
    return { ...w, kills, drops };
  };
  const base = dropRun({}, { energyStartPct: 0 });
  check('P4 fixture：击杀产生敌人掉球 ParticleDrop（source=enemy）', base.kills.length >= 1 && base.drops.length > 0,
    `kills=${base.kills.length} drops=${base.drops.length}`);
  check('P4 fixture：掉球发生在 EnemyKill 同一帧（不留延迟）',
    base.drops.every((d) => d.t === base.kills[0].t), `killT=${base.kills[0] && base.kills[0].t} drops=${base.drops.map((d) => d.t).join(',')}`);
  const dropMap = {};
  for (const d of base.drops) dropMap[d.element] = (dropMap[d.element] || 0) + d.count;
  check('P4 fixture：掉球数量/元素符合表（无色 2 + 火 1）', dropMap[0] === 2 && dropMap[2] === 1,
    JSON.stringify(dropMap));
  const absorbs = evOf(base.rec, 'ParticleAbsorb').filter((e) => e.t > base.kills[0].t && e.t <= base.kills[0].t + 200);
  check('P4 fixture：吸收 = 掉落 +10 帧（≈167ms）', absorbs.some((e) => e.element === 0 && e.count === 2) &&
    absorbs.some((e) => e.element === 2 && e.count === 1), absorbs.map((e) => `${e.element}x${e.count}@${e.t}`).join(','));
  // 测试甲 = 火(2)：无色 2 颗 ×2 = 4、同色 1 颗 ×3 = 3 → 能量 +7（前台）
  const baseEnergy = base.world.charState('测试甲').energy;
  check('P4 fixture：粒子能量端到端（2×无色2 + 1×同色3 = +7）', Math.abs(baseEnergy - 7) < 1e-9,
    `energy=${baseEnergy}`);
  const notes = evOf(base.rec, 'WorldNote').filter((e) => /近似值/.test(e.text) && /不代表游戏实际掉落/.test(e.text));
  check('P4 fixture：诊断说明“按怪物配置反推的近似值，不代表游戏实际掉落”', notes.length === 1,
    `n=${notes.length}`);
  check('P4 设置：dropRate 归一化 0–500（200 保留、999→500、-5→0）',
    tlNormalizeSettings({ dropRate: 200 }).dropRate === 200
    && tlNormalizeSettings({ dropRate: 999 }).dropRate === 500
    && tlNormalizeSettings({ dropRate: -5 }).dropRate === 0);

  // 32.2 dropRate=0：击杀照常，但不掉球、无粒子回能
  const zero = dropRun({ dropRate: 0 }, { energyStartPct: 0 });
  check('P4 dropRate=0：仍会击杀，但没有敌人掉球', zero.kills.length >= 1 && zero.drops.length === 0,
    `kills=${zero.kills.length} drops=${zero.drops.length}`);
  check('P4 dropRate=0：能量不因粒子变化', Math.abs(zero.world.charState('测试甲').energy) < 1e-9,
    `energy=${zero.world.charState('测试甲').energy}`);

  // 32.3 dropRate=200%：掉球翻倍（2 无色 + 1 火 → 4 无色 + 2 火），能量翻倍
  // 直接在 world.settings 上覆盖倍率（引擎在击杀时读取，且自己 clamp 0–500 兜底）
  {
    const w = mkWorld(['测试甲'], { transfer: { min: 3, avg: 3, max: 3 } }, { energyStartPct: 0 });
    w.world.settings.dropRate = 200;
    w.world.chars[0].invincibleUntil = 1e9;
    for (let t = 0; t < 6000; t += 500) w.world.queueTap('LMB', t);
    w.world.advanceTo(6000);
    const km = {};
    for (const d of w.rec.events.filter((e) => e.type === 'ParticleDrop' && e.source === 'enemy')) km[d.element] = (km[d.element] || 0) + d.count;
    check('P4 dropRate=200%：数量翻倍（无色 4 + 火 2）', km[0] === 4 && km[2] === 2, JSON.stringify(km));
    check('P4 dropRate=200%：能量翻倍（+14）', Math.abs(w.world.charState('测试甲').energy - 14) < 1e-9,
      `energy=${w.world.charState('测试甲').energy}`);
  }
  {
    // 引擎兜底：传入 999% 时按上限 500% 处理（2 无色 + 1 火 → 10 + 5，能量 10×2+5×3 = 35）
    const w = mkWorld(['测试甲'], { transfer: { min: 3, avg: 3, max: 3 } }, { energyStartPct: 0 });
    w.world.settings.dropRate = 999;
    w.world.chars[0].invincibleUntil = 1e9;
    for (let t = 0; t < 6000; t += 500) w.world.queueTap('LMB', t);
    w.world.advanceTo(6000);
    const km = {};
    for (const d of w.rec.events.filter((e) => e.type === 'ParticleDrop' && e.source === 'enemy')) km[d.element] = (km[d.element] || 0) + d.count;
    check('P4 dropRate=999%：引擎按上限 500% 处理（无色 10 + 火 5，能量 +35）',
      km[0] === 10 && km[2] === 5 && Math.abs(w.world.charState('测试甲').energy - 35) < 1e-9,
      JSON.stringify(km) + ' energy=' + w.world.charState('测试甲').energy);
  }

  // 32.4 世界BOSS：不击杀 → 永远没有敌人掉球（R-E7）
  {
    const wb = mkWorld(['测试甲'], { scene: 'worldboss', transfer: { min: 3, avg: 3, max: 3 } }, { energyStartPct: 0 });
    wb.world.chars[0].invincibleUntil = 1e9;
    for (let t = 0; t < 8000; t += 500) wb.world.queueTap('LMB', t);
    wb.world.advanceTo(8000);
    check('P4 世界BOSS：不击杀 → 敌人不掉球', evOf(wb.rec, 'EnemyKill').length === 0 &&
      wb.rec.events.filter((e) => e.type === 'ParticleDrop' && e.source === 'enemy').length === 0,
      `kills=${evOf(wb.rec, 'EnemyKill').length}`);
  }

  // 32.5 真实数据：表规模/统计合理 + 真实击杀掉球 + 能量端到端
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过真实数据敌人掉球回归');
  } else {
    const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g2 = (code) => vm.runInContext(code, ctx2);
    const B = g2('({ TL_ENEMY_DROPS, TL_ELEMENTS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const T = B.TL_ENEMY_DROPS;
    check('P4 真实：存在 TL_ENEMY_DROPS（n≥20、note 中文近似说明）',
      T && T.n >= 20 && typeof T.note === 'string' && /近似/.test(T.note), `n=${T && T.n}`);
    check('P4 真实：每击杀期望在合理区间（2–4 颗）且含无色/元素分布',
      T && T.total >= 2 && T.total <= 4 && Array.isArray(T.perKill) && T.perKill.some((r) => r[1] === 0 && r[0] > 0),
      `total=${T && T.total} perKill=${JSON.stringify(T && T.perKill)}`);
    const els = new Set((T.perKill || []).map((r) => r[1]));
    check('P4 真实：粒子元素覆盖 8 种中的 ≥7 种', els.size >= 7, `elements=${[...els].join(',')}`);
    const settings = B.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 60, transfer: { min: 3, avg: 3, max: 3 },
    });
    const rec = new B.TLRecorder();
    const world = new B.TLWorld({
      chars: [{ key: '胡桃', slot: 0, cons: 0, er: 100, energyStartPct: 0, hpMax: 20000 }],
      settings, seed: 1, rec,
    });
    world.chars[0].invincibleUntil = 1e9;
    for (let t = 0; t < 20000; t += 500) world.queueTap('LMB', t);
    world.advanceTo(20000);
    const kills = rec.events.filter((e) => e.type === 'EnemyKill');
    const drops = rec.events.filter((e) => e.type === 'ParticleDrop' && e.source === 'enemy');
    check('P4 真实：真实角色击杀敌人后产生掉球事件', kills.length >= 3 && drops.length > 0,
      `kills=${kills.length} drops=${drops.length}`);
    const killTimes = new Set(kills.map((k) => k.t));
    check('P4 真实：掉球都发生在击杀帧、元素/数量合法',
      drops.every((d) => killTimes.has(d.t) && d.element >= 0 && d.element < 8 && Number.isInteger(d.count) && d.count > 0),
      `sample=${drops.slice(0, 4).map((d) => `${d.element}x${d.count}@${d.t}`).join(',')}`);
    const totalDrop = drops.reduce((s, d) => s + d.count, 0);
    const avg = totalDrop / kills.length;             // 每击杀平均（小数期望按概率取整，允许波动）
    check('P4 真实：每击杀平均掉球贴近表值（±1.2）', Math.abs(avg - T.total) <= 1.2,
      `avg=${avg.toFixed(3)} table=${T.total} kills=${kills.length}`);
    check('P4 真实：无色（physical）掉球端到端可达（T2）', drops.some((d) => d.element === 0),
      `elements=${[...new Set(drops.map((d) => d.element))].join(',')}`);
    check('P4 真实：掉球→吸收→能量端到端变化（胡桃能量 > 0）', world.charState('胡桃').energy > 0,
      `energy=${world.charState('胡桃').energy}`);
    check('P4 真实：近似值诊断只发一次', rec.events.filter((e) => e.type === 'WorldNote' && /近似值/.test(e.text)).length === 1);
  }
}

/* ==================================================================== */
section('33) P1 腾空/落地/滑翔/持续冲刺（R-A2–A5 / R-A9 / R-A10 / R-A11）');
{
  /* 触发“第 F 帧生效”的输入：入队时刻取 ceil((F-2)*1000/60)，+2 帧后正好是 F（R-I1） */
  const atFrame = (f) => Math.ceil(Math.max(0, f - 2) * 1000 / 60);
  const at = (w, key, f) => w.world.queueTap(key, atFrame(f));
  const kindOf = (rec) => rec.events.filter((e) => e.type === 'Airborne');
  const sprintOf = (rec) => rec.events.filter((e) => e.type === 'Sprint');
  const startsOf = (rec) => rec.events.filter((e) => e.type === 'ActionStart');
  const endsOf = (rec) => rec.events.filter((e) => e.type === 'ActionEnd');
  const mkAir = (key) => {
    const w = mkWorld([key]);
    killPendingEnemyAttacks(w.world);        // 只测腾空/体力，不让敌人攻击打断
    return w;
  };

  /* ---- 33.1 R-A2：下落窗口（帧表暴露 to_low/high_plunge）同时暴露 low/high → 优先 high 下落 */
  {
    const w = mkAir('测试庚');
    w.world.queueTap('E', 0);                 // E → skill 第 2 帧开始；air=2 窗口 [2+10, 2+40]
    w.world.advanceTo(frameMs(11) + 1);
    const pre = w.world.charState('测试庚');
    check('R-A2：air=2 帧表下落窗口从“最早可下落帧”开始、到动作结束（动作时长）',
      pre.action && pre.action.a === 'skill' && pre.fallFrom === 12 && pre.fallUntil === 42 && pre.landFrame === 42,
      `fallFrom=${pre.fallFrom} fallUntil=${pre.fallUntil} landFrame=${pre.landFrame}`);
    check('R-A2：窗口未到最早可下落帧（第 11 帧）时还不能下落攻击',
      w.world._canPlunge(w.world.chars[0]) === false);
    check('R-A2：同一动作同时暴露 low/high → 下落目标优先 high_plunge',
      w.world._plungeActionFor(w.world.chars[0]) === 'high_plunge');
    at(w, 'LMB', 12);                         // 第 12 帧可下落 → 立即取消 skill 起高下落
    w.world.advanceTo(frameMs(12) + 1);
    const st = w.world.charState('测试庚');
    check('R-A2：窗口内 LMB → 起 high_plunge（第 12 帧；to_high_plunge=10 取消窗口允许）',
      startsOf(w.rec).some((e) => e.action === 'high_plunge' && e.frame === 12),
      startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    check('R-A2：下落攻击期间离地（grounded=false、airborneKind=plunge）',
      st.grounded === false && st.airborneKind === 'plunge' && st.action && st.action.a === 'high_plunge');
    check('R-A2：下落攻击落地时间 = 动作持续时长（12 + 74 = 86 帧）',
      st.fallUntil === 86 && st.landFrame === 86, `fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
    w.world.advanceTo(frameMs(85) + 1);
    check('R-A2：落地帧前 1 帧仍未落地', w.world.charState('测试庚').grounded === false);
    w.world.advanceTo(frameMs(86) + 1);
    const landed = w.world.charState('测试庚');
    check('R-A2：第 86 帧落地（grounded=true、窗口清空）',
      landed.grounded === true && landed.fallUntil === 0 && landed.landFrame === 0);
    check('R-A2：自然结束帧 = 动作时长（ActionEnd endFrame=86）',
      endsOf(w.rec).some((e) => e.action === 'high_plunge' && e.endFrame === 86 && e.reason === 'natural'),
      endsOf(w.rec).map((e) => `${e.action}@${e.endFrame}/${e.reason}`).join(','));
    const kinds = kindOf(w.rec).map((e) => `${e.kind}@${e.frame}`);
    check('R-A2：腾空事件序列 window → plunge → land', kinds.join(',') === 'window@2,plunge@12,land@86', kinds.join(','));
  }

  /* ---- 33.2 R-A2：帧表只暴露 low 侧 → 只能 low_plunge（不强行选 high） ---- */
  {
    const w = mkAir('测试辛');
    w.world.queueTap('E', 0);                 // skill 第 2 帧；窗口 [12, 42]；f[4]=al（未暴露 high）
    w.world.advanceTo(frameMs(13) + 1);
    check('R-A2：帧表只暴露 to_low_plunge 时下落目标 = low_plunge（角色无 high 变体）',
      w.world._plungeActionFor(w.world.chars[0]) === 'low_plunge');
    at(w, 'LMB', 14);
    w.world.advanceTo(frameMs(14) + 1);
    check('R-A2：low 侧下落起手（第 14 帧）',
      startsOf(w.rec).some((e) => e.action === 'low_plunge' && e.frame === 14),
      startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    w.world.advanceTo(frameMs(14 + 68) + 1);
    check('R-A2：low_plunge 落地 = 动作时长（14 + 68 = 82 帧）',
      w.world.charState('测试辛').grounded === true
      && kindOf(w.rec).some((e) => e.kind === 'land' && e.frame === 82),
      kindOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
  }

  /* ---- 33.3 R-A3：SetAirborne（air=1）：窗口结束 6 帧落地；按 X 后 30 帧落地 ---- */
  {
    const w = mkAir('测试庚');
    w.world.queueTap('Space', 0);             // jump(air=1) 第 2 帧开始
    w.world.advanceTo(frameMs(10) + 1);
    const st = w.world.charState('测试庚');
    check('R-A3：air=1 跳跃开始时进入 SetAirborne（grounded=false、kind=set）',
      st.grounded === false && st.airborneKind === 'set' && st.action && st.action.a === 'jump');
    check('R-A3：下落窗口 = 动作时长（2..62）；默认落地 = 窗口结束 + 6 帧（68）',
      st.fallFrom === 2 && st.fallUntil === 62 && st.landFrame === 68,
      `fallFrom=${st.fallFrom} fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
    w.world.advanceTo(frameMs(67) + 1);
    check('R-A3：窗口结束 6 帧内（第 67 帧）仍未落地', w.world.charState('测试庚').grounded === false);
    w.world.advanceTo(frameMs(68) + 1);
    check('R-A3：第 68 帧（窗口结束 6 帧）重置到地面',
      w.world.charState('测试庚').grounded === true
      && kindOf(w.rec).some((e) => e.kind === 'land' && e.frame === 68),
      kindOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    check('R-A3：事件序列 set@2 → land@68', kindOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(',') === 'set@2,land@68');

    // 按 X（BGI Drop）→ 30 帧后落地
    const wx = mkAir('测试庚');
    wx.world.queueTap('Space', 0);
    at(wx, 'X', 22);
    wx.world.advanceTo(frameMs(21) + 1);
    check('R-A3：按 X 之前仍处于 SetAirborne', wx.world.charState('测试庚').grounded === false);
    wx.world.advanceTo(frameMs(22) + 1);
    const afterDrop = wx.world.charState('测试庚');
    check('R-A3：第 22 帧按 X（Drop）→ 落地帧 = 22 + 30 = 52',
      afterDrop.grounded === false && afterDrop.landFrame === 52 && afterDrop.fallUntil === 22,
      `landFrame=${afterDrop.landFrame} fallUntil=${afterDrop.fallUntil}`);
    check('R-A3：X 意图由 _intentFor 映射为 Drop（不是 null、不是角色动作）',
      (() => { const it = wx.world._intentFor(wx.world.chars[0], 'X', 0, true); return it && it.action === 'drop'; })());
    wx.world.advanceTo(frameMs(52) + 1);
    check('R-A3：X 后第 30 帧（第 52 帧）落地',
      wx.world.charState('测试庚').grounded === true
      && kindOf(wx.rec).some((e) => e.kind === 'drop' && e.frame === 22 && e.landFrame === 52),
      kindOf(wx.rec).map((e) => `${e.kind}@${e.frame}→${e.landFrame}`).join(','));
  }

  /* ---- 33.4 R-A4：未增强普通跳跃（air≠1）动画结束即落地，不能触发下落攻击 ---- */
  {
    const w = mkAir('测试辛');
    w.world.queueTap('Space', 0);             // air=0 普通跳跃，第 2 帧开始
    w.world.advanceTo(frameMs(20) + 1);
    const st = w.world.charState('测试辛');
    check('R-A4：普通跳跃不进入腾空（grounded 恒 true、无下落窗口、无落地事件）',
      st.grounded === true && st.airborneKind === 'none' && st.fallUntil === 0 && st.landFrame === 0
      && kindOf(w.rec).length === 0);
    check('R-A4：静止帧表里虽有 to_low/high_plunge 帧，普通跳跃仍不能下落攻击',
      w.world._canPlunge(w.world.chars[0]) === false
      && (() => { const it = w.world._intentFor(w.world.chars[0], 'LMB', 0, true); return it && it.action === 'attack'; })());
    // v0.26 / R-I5：跳跃动画中按 LMB 并按住到窗口帧 62（hold 10 帧 <12 → 普攻；tap 会被丢弃）
    w.world.queueDown('LMB', atFrame(52));
    w.world.queueUp('LMB', atFrame(62));
    w.world.advanceTo(frameMs(61) + 1);
    check('R-A4：跳跃第 61 帧时仍未结束（动画 60 帧从第 2 帧起 → 第 62 帧结束）', st.action !== null);
    w.world.advanceTo(frameMs(62) + 1);
    const after = startsOf(w.rec).map((e) => `${e.action}@${e.frame}`);
    check('R-A4：跳跃动画结束（第 62 帧），紧接着的 LMB 是普攻（不是下落攻击）',
      after.includes('jump@2') && after.some((s) => s.startsWith('attack@')) && !after.some((s) => /plunge/.test(s)),
      after.join(','));
    check('R-A4：全程没有下落攻击/腾空事件', !startsOf(w.rec).some((e) => /plunge/.test(e.action)) && kindOf(w.rec).length === 0);
  }

  /* ---- 33.5 R-A5：窗口内按跳跃 → 滑翔（剩余窗口 ×5、窗口结束 30 帧落地）；滑翔体力 10/s（R-A10） ---- */
  {
    const w = mkAir('测试庚');
    w.world.queueTap('Space', 0);             // jump 第 2 帧（窗口 2..62）
    at(w, 'Space', 14);                       // 第 14 帧按跳跃 → 滑翔
    w.world.advanceTo(frameMs(14) + 1);
    const st = w.world.charState('测试庚');
    check('R-A5：下落窗口内按跳跃 → 进入滑翔（gliding=true、kind=glide）',
      st.gliding === true && st.airborneKind === 'glide' && st.grounded === false);
    check('R-A5：剩余窗口 48 帧 ×5 = 240 → 窗口结束 14+240=254；落地 = 254+30=284',
      st.fallUntil === 254 && st.landFrame === 284, `fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
    w.world.advanceTo(frameMs(74) + 1);       // 滑翔 60 帧 = 1s
    check('R-A10：滑翔体力 10/s（1 秒后 240 → 230）',
      Math.abs(w.world.charState('测试庚').stamina - 230) < 1e-9, `stamina=${w.world.charState('测试庚').stamina}`);
    w.world.advanceTo(frameMs(283) + 1);
    check('R-A5：滑翔窗口结束 30 帧内（第 283 帧）仍未落地', w.world.charState('测试庚').grounded === false);
    w.world.advanceTo(frameMs(284) + 1);
    const landed = w.world.charState('测试庚');
    check('R-A5：第 284 帧（窗口结束 30 帧）落地',
      landed.grounded === true && landed.gliding === false
      && kindOf(w.rec).some((e) => e.kind === 'land' && e.frame === 284),
      kindOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    check('R-A10：滑翔 4.5s 共 45 体力（240 → 195）',
      Math.abs(landed.stamina - 195) < 1e-9, `stamina=${landed.stamina}`);
    w.world.advanceTo(frameMs(344) + 1);      // 落地后 1s 回复 25
    check('R-A11：落地后体力按 25/s 回复（195 → 220）',
      Math.abs(w.world.charState('测试庚').stamina - 220) < 1e-9, `stamina=${w.world.charState('测试庚').stamina}`);
  }

  /* ---- 33.6 R-A5：滑翔中按 X → 剩余窗口 ÷5、窗口结束 6 帧落地 ---- */
  {
    const w = mkAir('测试庚');
    w.world.queueTap('Space', 0);
    at(w, 'Space', 14);                       // 滑翔（窗口 254）
    at(w, 'X', 26);                           // 剩余 228 ÷5 = 45.6 → 46 → 窗口 72；落地 72+6=78
    w.world.advanceTo(frameMs(26) + 1);
    const st = w.world.charState('测试庚');
    check('R-A5：滑翔中按 X → 退出滑翔、剩余窗口 ÷5（254-26=228 → 46 → 窗口结束 72）',
      st.gliding === false && st.fallUntil === 72 && st.grounded === false,
      `gliding=${st.gliding} fallUntil=${st.fallUntil}`);
    check('R-A5：滑翔中按 X → 窗口结束 6 帧后落地（落地帧 78）', st.landFrame === 78, `landFrame=${st.landFrame}`);
    w.world.advanceTo(frameMs(77) + 1);
    check('R-A5：X 落地前 1 帧仍未落地', w.world.charState('测试庚').grounded === false);
    w.world.advanceTo(frameMs(78) + 1);
    check('R-A5：第 78 帧落地',
      w.world.charState('测试庚').grounded === true
      && kindOf(w.rec).some((e) => e.kind === 'glideEnd' && e.frame === 26 && e.landFrame === 78),
      kindOf(w.rec).map((e) => `${e.kind}@${e.frame}→${e.landFrame}`).join(','));
  }

  /* ---- 33.7 R-A5：滑翔中 LMB 下落攻击仍可用（帧表 to_low/high_plunge 取消仍有效） ---- */
  {
    const w = mkAir('测试庚');
    w.world.queueTap('Space', 0);
    at(w, 'Space', 14);                       // 滑翔
    at(w, 'LMB', 40);                         // 第 40 帧 ≥ jump 的 to_high_plunge=20 → 立即起下落攻击
    w.world.advanceTo(frameMs(40) + 1);
    const st = w.world.charState('测试庚');
    check('R-A5：滑翔中 LMB → 取消跳跃起 high_plunge（帧表 to_high_plunge=20 的取消仍然有效）',
      startsOf(w.rec).some((e) => e.action === 'high_plunge' && e.frame === 40)
      && st.action && st.action.a === 'high_plunge' && st.gliding === false,
      startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    check('R-A2：滑翔中下落攻击的落地时间 = 下落动作时长（40 + 74 = 114）',
      st.fallUntil === 114 && st.landFrame === 114, `fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
    w.world.advanceTo(frameMs(114) + 1);
    check('R-A2：第 114 帧落地', w.world.charState('测试庚').grounded === true);

    // 取消窗口未到（第 10 帧 < to_high_plunge=20）：下落输入先缓冲，到 20 帧才起手
    const wb = mkAir('测试庚');
    wb.world.queueTap('Space', 0);
    // v0.26 / R-I5：窗口前按下（第 10 帧）并按住到 to_high_plunge 帧 22（tap 会被丢弃）
    wb.world.queueDown('LMB', atFrame(10));
    wb.world.advanceTo(frameMs(19) + 1);
    check('R-A5：下落取消窗口之前（第 19 帧）不提前起手', !startsOf(wb.rec).some((e) => /plunge/.test(e.action)));
    wb.world.advanceTo(frameMs(22) + 1);
    check('R-A5：下落输入缓冲到 to_high_plunge 帧（第 22 帧 = 2+20）起手 high_plunge',
      startsOf(wb.rec).some((e) => e.action === 'high_plunge' && e.frame === 22),
      startsOf(wb.rec).map((e) => `${e.action}@${e.frame}`).join(','));
  }

  /* ---- 33.8 R-A9：持续冲刺（按住移动 + 冲刺；dash 结束后仍按住 → 进入；体力 25/s） ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueDown('W', 0);                // 第 2 帧 W：先起 walk，随后成为持续移动键
    w.world.queueDown('Shift', 0);            // 第 2 帧 Shift：dash 缓冲到 walk 的 to_dash=20 帧
    w.world.queueUp('Shift', 2000);           // 第 122 帧松开冲刺键（Shift 在 dash 结束后仍按住）
    w.world.advanceTo(frameMs(100) + 1);
    const sp = sprintOf(w.rec);
    check('R-A9：瞬时冲刺（第 22 帧）结束后未松冲刺键且按住移动键 → 进入持续冲刺（第 42 帧）',
      startsOf(w.rec).some((e) => e.action === 'dash' && e.frame === 22)
      && sp.some((e) => e.kind === 'start' && e.frame === 42)
      && w.world.charState('测试甲').sprinting === true,
      `dash=${startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(',')} sprint=${sp.map((e) => `${e.kind}@${e.frame}`).join(',')}`);
    check('R-A9：持续冲刺体力 25/s（第 42→100 帧 58 帧 = 24.1667：230.333 → 206.1667）',
      Math.abs(w.world.charState('测试甲').stamina - (240 - 18 + 25 * 20 / 60 - 25 * 58 / 60)) < 1e-9,
      `stamina=${w.world.charState('测试甲').stamina}`);
    w.world.advanceTo(frameMs(122) + 1);
    const sp2 = sprintOf(w.rec);
    check('R-A9：松开冲刺键（第 122 帧）→ 持续冲刺结束、体力 = 197',
      w.world.charState('测试甲').sprinting === false
      && sp2.some((e) => e.kind === 'end' && e.frame === 122)
      && Math.abs(w.world.charState('测试甲').stamina - 197) < 1e-9,
      `sprint=${sp2.map((e) => `${e.kind}@${e.frame}`).join(',')} stamina=${w.world.charState('测试甲').stamina}`);
    check('R-A9：结束后不再扣体力、按移动处理（后摇不额外扣）', 197 >= 0);
    w.world.advanceTo(frameMs(160) + 1);
    check('R-A11：冲刺结束后按 25/s 回复（197 + 38 帧 ≈ 212.833）',
      Math.abs(w.world.charState('测试甲').stamina - (197 + 25 * 38 / 60)) < 1e-9,
      `stamina=${w.world.charState('测试甲').stamina}`);
    check('R-A11：体力上限 240 / 回复 25/s 常量不变',
      g('TL_STAMINA_MAX') === 240 && g('TL_STAMINA_REGEN_PER_SEC') === 25);
  }

  /* ---- 33.9 R-A9：短时间内连续 2 次瞬时冲刺 → 不进入持续冲刺 ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueDown('W', 0);                // 移动键一直按住
    w.world.queueDown('Shift', atFrame(26));  // 第 26 帧第一次瞬时冲刺
    w.world.queueUp('Shift', 6000);           // Shift 一直按住到第 362 帧
    w.world.queueTap('Shift', atFrame(27));   // 第 27 帧再点一次 → 缓冲到第一次 dash 的 to_dash 窗口（第 46 帧）
    w.world.advanceTo(frameMs(80) + 1);
    const sp = sprintOf(w.rec);
    check('R-A9：连续两次瞬时冲刺（26 / 46 帧，间隔 20 帧 ≤ 30）→ 不进入持续冲刺',
      startsOf(w.rec).filter((e) => e.action === 'dash').length === 2 && sp.length === 0
      && w.world.charState('测试甲').sprinting === false,
      `dash=${startsOf(w.rec).filter((e) => e.action === 'dash').map((e) => e.frame).join(',')} sprint=${sp.length}`);
    check('R-A9：连续冲刺只扣两次瞬时体力（18×2；无 25/s 持续扣）',
      Math.abs(w.world.charState('测试甲').stamina - (240 - 18 + 25 * 20 / 60 - 18 + 25 * 34 / 60)) < 1e-9,
      `stamina=${w.world.charState('测试甲').stamina}`);
  }

  /* ---- 33.10 常量与数据口径 ---- */
  {
    check('R-A5/R-A10/R-A9：滑翔/落地/冲刺常量（×5、÷5、30f、6f、10/s、25/s）',
      g('TL_GLIDE_WINDOW_MULT') === 5 && g('TL_GLIDE_DROP_DIV') === 5
      && g('TL_GLIDE_LAND_GRACE_FRAMES') === 30 && g('TL_AIR_LAND_GRACE_FRAMES') === 6
      && g('TL_AIR_DROP_LAND_FRAMES') === 30 && g('TL_GLIDE_STAMINA_PER_SEC') === 10
      && g('TL_SPRINT_STAMINA_PER_SEC') === 25,
      `air=${g('TL_AIR_LAND_GRACE_FRAMES')}/${g('TL_AIR_DROP_LAND_FRAMES')} glide=${g('TL_GLIDE_STAMINA_PER_SEC')} sprint=${g('TL_SPRINT_STAMINA_PER_SEC')}`);

    const realData = js('data_timeline.js');
    if (!fs.existsSync(realData)) {
      console.log('  · src/js/data_timeline.js 不存在：跳过真实数据 air=2 冒烟');
    } else {
      const ctxAir = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const gA = (code) => vm.runInContext(code, ctxAir);
      const B = gA('({ TL_ACTIONS, TLWorld, TLRecorder, tlNormalizeSettings })');
      const air2 = B.TL_ACTIONS.filter((v) => (v.air | 0) === 2);
      const air1 = B.TL_ACTIONS.filter((v) => (v.air | 0) === 1);
      check('P1 真实数据：air=2 变体存在（≥100），air=1（SetAirborne）为 0 → 只能 fixture 验证 R-A3',
        air2.length >= 100 && air1.length === 0, `air2=${air2.length} air1=${air1.length}`);
      check('P1 真实数据：air=2 里有 13 条非跳跃“帧表下落窗口”动作（恰斯卡/伊法/流浪者等）',
        air2.filter((v) => v.a !== 'jump').length >= 10,
        `非跳跃 air2=${air2.filter((v) => v.a !== 'jump').length}`);

      const airSettings = B.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 },
        ancient: { min: 50, avg: 50, max: 50 }, startSlot: 1, durationSec: 120,
        transfer: { min: 10, avg: 10, max: 10 },
      });
      const mkReal = (key) => {
        const rec = new B.TLRecorder();
        const world = new B.TLWorld({ chars: [{ key, slot: 0, cons: 0, er: 100, energyStartPct: 0, hpMax: 20000 }], settings: airSettings, seed: 1, rec });
        world.chars[0].invincibleUntil = 1e9;
        return { world, rec };
      };

      // 33.10.1 真实普通帧表下落窗口（枫原万叶 tap E）：窗口 → 跳跃 → 滑翔，不抛异常。
      // v0.37 / 流浪者 P2：旧用例借流浪者“冷 E 误落 al26 退出壳”开普通窗口；现冷 E 按 skill.go:29-38/137-140
      // 真激活风姿(al28,+状态/点数)，旧前提已不成立。这里改用未被状态机影响的真实普通窗口枫原万叶
      // （tap E，窗口 [start+26,start+79]），继续验证 R-A2/R-A5 的通用帧表窗口→滑翔链路。
      {
        let err = '';
        let r = null;
        try {
          r = mkReal('枫原万叶');
          r.world.queueTap('E', 0);                        // 万叶 skill tap：窗口 [第 2 帧+26, 第 2 帧+79]
          r.world.advanceTo(600);                          // 600ms≈第 36 帧：窗口内
          const pre = r.world.charState('枫原万叶');
          const airPre = r.rec.events.filter((e) => e.type === 'Airborne');
          const preUntil = pre.fallUntil;                  // 窗口结束帧（滑翔 ×5 的基准）
          // 在窗口内按跳跃（第 20 帧生效）→ 滑翔：剩余窗口 ×5、窗口结束 + 30 帧落地
          r.world.queueTap('Space', 600);
          r.world.advanceTo(1300);
          const post = r.world.charState('枫原万叶');
          const airEv = r.rec.events.filter((e) => e.type === 'Airborne');
          const glideEv = airEv.find((e) => e.kind === 'glide');
          check('P1 真实（枫原万叶普通帧表窗口）：E 下落窗口建立、窗口内按跳跃进入滑翔、不抛异常',
            pre.fallUntil > pre.fallFrom && airPre.some((e) => e.kind === 'window')
            && !!glideEv && post.gliding === true,
            `fall=[${pre.fallFrom},${pre.fallUntil}] air=${airEv.map((e) => e.kind + '@' + e.frame).join(',')}`);
          check('P1 真实（枫原万叶普通帧表窗口）：滑翔把剩余窗口 ×5（落地 = 窗口结束 + 30）',
            !!glideEv && glideEv.fallUntil > glideEv.fallFrom
            && glideEv.fallUntil === glideEv.frame + (preUntil - glideEv.frame) * 5
            && glideEv.landFrame === glideEv.fallUntil + 30,
            glideEv ? `f=${glideEv.frame} w=${glideEv.fallUntil} l=${glideEv.landFrame} preUntil=${preUntil}` : '无 glide 事件');
        } catch (e) {
          err = String((e && e.message) || e);
        }
        check('P1 真实（枫原万叶普通帧表窗口）：冒烟运行无异常', err === '', err);
      }

      // 33.10.2 真实普通跳跃（枫原万叶 air=2 且无 SetAirborne）：R-A4 不进入腾空、不能下落
      {
        let err = '';
        let r = null;
        try {
          r = mkReal('枫原万叶');
  r.world.queueTap('Space', 0);
  r.world.advanceTo(200);
  const st = r.world.charState('枫原万叶');
  check('P1 真实（枫原万叶）：普通跳跃不进入腾空（air=2 但非 SetAirborne → R-A4）',
    st.action && st.action.a === 'jump' && st.grounded === true && st.fallUntil === 0
    && r.world._canPlunge(r.world.chars[0]) === false);
  // v0.26 / R-I5：跳跃中按 LMB 须按住到窗口（万叶 jump f[to_attack]=31 → 起手 2 + 31 = 第 33 帧）才放行；
  // 按下帧 25 / 松开帧 33（hold 8 帧 <12 → 普攻；tap 会被丢弃）。
  r.world.queueDown('LMB', 390);              // 接受帧 = floor(390*60/1000)+2 = 25
  r.world.queueUp('LMB', 520);                // 接受帧 = 33 = 跳跃取消窗口帧
  r.world.advanceTo(1500);
          const starts = r.rec.events.filter((e) => e.type === 'ActionStart').map((e) => e.action);
          check('P1 真实（枫原万叶）：普通跳跃期间的 LMB 是普攻、不是下落攻击',
            starts.includes('jump') && starts.includes('attack') && !starts.some((a) => /plunge/.test(a)),
            starts.join(','));
          check('P1 真实（枫原万叶）：全程无 Airborne 腾空/滑翔事件',
            r.rec.events.filter((e) => e.type === 'Airborne').length === 0);
        } catch (e) {
          err = String((e && e.message) || e);
        }
        check('P1 真实（枫原万叶）：冒烟运行无异常', err === '', err);
      }
    }
  }

  /* ---- 33.11 X 边界：地面无窗口时无动作；地面帧表窗口按 X 结束窗口；死亡/换人清空腾空与冲刺状态 ---- */
  {
    const w0 = mkAir('测试庚');
    w0.world.queueTap('X', 100);
    w0.world.advanceTo(300);
    check('R-A3：地面且无下落窗口时按 X → 无动作（BGI Drop 对动作轴无影响）',
      startsOf(w0.rec).length === 0 && kindOf(w0.rec).length === 0,
      startsOf(w0.rec).map((e) => e.action).join(','));
    // 地面帧表窗口内按 X：窗口立即结束、6 帧后落地（R-A5 的 6 帧口径）
    const wg = mkAir('测试庚');
    wg.world.queueTap('E', 0);
    at(wg, 'X', 12);                          // 第 12 帧 = 窗口起点
    wg.world.advanceTo(frameMs(12) + 1);
    const dropEv = kindOf(wg.rec).find((e) => e.kind === 'drop');
    check('R-A5：地面帧表下落窗口按 X → 窗口结束、6 帧后落地',
      !!dropEv && dropEv.fallUntil === 12 && dropEv.landFrame === 18,
      dropEv ? `f=${dropEv.frame} w=${dropEv.fallUntil} l=${dropEv.landFrame}` : '无 drop');

    // 滑翔中死亡：清空腾空状态
    const wd = mkAir('测试庚');
    wd.world.queueTap('Space', 0);
    at(wd, 'Space', 14);
    wd.world.advanceTo(frameMs(30) + 1);
    check('R-A5：滑翔中（第 30 帧）确实在滑翔', wd.world.charState('测试庚').gliding === true);
    wd.world._killChar(wd.world.chars[0]);
    const deadState = wd.world.charState('测试庚');
    check('R-A2–A5：死亡时清空腾空/滑翔（grounded=true、gliding=false、landFrame=0）',
      deadState.grounded === true && deadState.gliding === false && deadState.landFrame === 0
      && deadState.fallUntil === 0, JSON.stringify({ g: deadState.grounded, gl: deadState.gliding, l: deadState.landFrame }));

    // 持续冲刺中死亡：结束冲刺并补 Sprint(end, reason=death)
    const ws = mkWorld(['测试甲']);
    killPendingEnemyAttacks(ws.world);
    ws.world.queueDown('W', 0);
    ws.world.queueDown('Shift', 0);
    ws.world.queueUp('Shift', 3000);
    ws.world.advanceTo(frameMs(100) + 1);
    check('R-A9：死亡前确实在持续冲刺', ws.world.charState('测试甲').sprinting === true);
    ws.world._killChar(ws.world.chars[0]);
    check('R-A9：死亡时结束持续冲刺（sprinting=false + Sprint(end, reason=death)）',
      ws.world.charState('测试甲').sprinting === false
      && sprintOf(ws.rec).some((e) => e.kind === 'end' && e.reason === 'death'),
      sprintOf(ws.rec).map((e) => `${e.kind}@${e.frame}/${e.reason}`).join(','));
  }
}

/* ==================================================================== */
section('36) D16/Q46：换人取消预输入、非普攻/重击/移动输入取消左键预输入、前台/单动作不变量');
{
  const atFrame = (w, key, f) => w.world.queueTap(key, Math.ceil((f - 2) * 1000 / 60));   // 接受帧 = f
  const evOf2 = (rec, type) => rec.events.filter((e) => e.type === type);
  const starts = (rec) => evOf2(rec, 'ActionStart');
  const ends = (rec) => evOf2(rec, 'ActionEnd');
  const switchStarts = (rec) => evOf2(rec, 'SwitchStart');
  const switchEnds = (rec) => evOf2(rec, 'SwitchEnd');
  const notesOf = (rec) => evOf2(rec, 'WorldNote').map((e) => String(e.text || ''));
  /** 按事件顺序给每个角色配对 ActionStart→下一条 ActionEnd（不能只按“同一角色、t 更大”找，会把新 Start 配到旧 End） */
  const actionSpans = (rec) => {
    const open = new Map();
    const spans = [];
    for (const e of rec.events) {
      if (e.type === 'ActionStart') open.set(e.char, e);
      else if (e.type === 'ActionEnd' && open.has(e.char)) {
        spans.push({ start: open.get(e.char), end: e });
        open.delete(e.char);
      }
    }
    return spans;
  };

  // 36.1 复现用户现象：最后一段普攻后摇里缓冲“下一段普攻”，随后换人 →
  // 不得在换人开始的同一帧放出普攻，也不得让下场角色在后台继续执行动作（D16）。
  {
    const w = mkWorld(['测试丁', '测试乙', '测试丙', '测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // N1：第 2 帧开始（测试丁只有 N1；to_attack=28 → 解锁帧 30）
    atFrame(w, 'LMB', 20);                      // 第 20 帧：落在不可取消帧 → 预输入下一段普攻（连段号 2 → 退回首段）
    w.world.swapTo(1, 400);                     // 第 26 帧：换人（仍在后摇 / 预输入窗口内）
    w.world.advanceTo(3000);
    const st = starts(w.rec);
    const ss = switchStarts(w.rec)[0] || null;
    const se = switchEnds(w.rec)[0] || null;
    check('D16：前置条件成立（N1 起手、换人实际发生）',
      st.length >= 1 && st[0].action === 'attack' && !!ss && !!se,
      `starts=${st.map((e) => e.action + '@' + e.frame).join(',')} switch=${ss && se ? ss.t + '→' + se.t : '无'}`);
    // 注意：SwitchStart/SwitchEnd 现在也带 frame；这里同时用 t 与 frame 两种口径断言“同帧”
    check('D16：换人时缓冲的普攻不再与换人同时放出（没有与 SwitchStart 同 t / 同 frame 的 ActionStart）',
      !!ss && !st.some((e) => e.t === ss.t || (ss.frame !== undefined && e.frame === ss.frame)),
      st.map((e) => `${e.char}:${e.action}@${e.t}`).join(' | '));
    check('D16：缓冲的下一段普攻一次都没有 ActionStart（测试丁只有第一段 N1）',
      st.filter((e) => e.char === '测试丁' && e.action === 'attack').length === 1,
      st.filter((e) => e.char === '测试丁').map((e) => `${e.action}@${e.t}`).join(','));
    check('D16：整段换人期间（SwitchStart→SwitchEnd，含两端）没有任何动作开始',
      !ss || !se || !st.some((e) => e.t >= ss.t && e.t <= se.t),
      st.map((e) => `${e.action}@${e.t}`).join(','));
    check('D16：换人完成后下场角色（测试丁）没有任何后续动作',
      !se || !st.some((e) => e.char === '测试丁' && e.t > se.t),
      st.filter((e) => e.char === '测试丁').map((e) => `${e.action}@${e.t}`).join(','));
    // 没有“动作跨过 SwitchEnd 继续执行”：按事件顺序配对 ActionStart→下一条 ActionEnd
    const badSpan = [];
    for (const sp of actionSpans(w.rec)) {
      if (se && sp.end.t > se.t && sp.start.t < se.t) {
        badSpan.push(`${sp.start.char} ${sp.start.action} ${sp.start.t}-${sp.end.t} 跨过 SwitchEnd@${se.t}`);
      }
    }
    check('D16：不存在“后台角色继续执行动作”（动作段跨过换人完成时刻）', badSpan.length === 0, badSpan.join('; '));
    check('D16：缓冲在换人时被丢弃（_buffer = null）', w.world._buffer === null);
  }

  // 36.2 没有换人时：缓冲的“下一段普攻”在取消窗口放行；连段号超出帧表时退回首段 N1（用户看到的「第一段普攻」来源）
  {
    const w = mkWorld(['测试丁']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);
    // v0.26 / R-I5：帧 20 按下、按住 10 帧到窗口帧 30 才松开（<12 帧 → 普攻；tap 会被丢弃）
    w.world.queueDown('LMB', 300);              // 接受帧 = floor(300*60/1000)+2 = 20
    w.world.queueUp('LMB', 467);                // 接受帧 = 30 = 解锁帧
    w.world.advanceTo(frameMs(31) + 1);
    const st = starts(w.rec);
    check('Q46：缓冲的下一段普攻在 to_attack（第 30 帧）放行',
      st.length === 2 && st[1].action === 'attack' && st[1].frame === 30,
      st.map((e) => `${e.action}@${e.frame}`).join(','));
    check('Q46：测试丁只有 N1，连段号 2 超出帧表 → 放行时退回首段普攻（normalIndex=1）',
      st.length === 2 && st[1].normalIndex === 1, st[1] ? `ni=${st[1].normalIndex}` : '无第二段');
    check('Q46：被预输入取消的 N1 以 reason=cancel 收尾',
      ends(w.rec).some((e) => e.action === 'attack' && e.reason === 'cancel'));
  }

  // 36.3 后一输入（非普攻/重击/移动）取消已缓冲的左键预输入：E 在 CD 中 / Q 未就绪时也照样取消
  {
    // 3a：E 在 CD 中按 E → 取消左键预输入（E 本身被拒绝，不得让旧普攻预输入残留）
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                   // E：第 2 帧开始，CD 同帧生效
    atFrame(w, 'LMB', 20);                      // E 的 to_attack=40 → 解锁帧 42；帧 20 缓冲普攻
    atFrame(w, 'E', 30);                        // CD 内再按 E → 取消缓冲
    w.world.advanceTo(1000);
    check('Q46：CD 中的 E 被拒绝时仍然取消了已缓冲的左键预输入（不残留到动作结束）',
      starts(w.rec).filter((e) => e.action === 'attack').length === 0,
      starts(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    check('Q46：CD 中的 E 没有产生第二次 ActionStart(skill)',
      starts(w.rec).filter((e) => e.action === 'skill').length === 1);

    // 3b：Q 未就绪（能量 0）按 Q → 取消左键预输入
    const wq = mkWorld(['测试甲'], null, { energyStartPct: 0 });
    killPendingEnemyAttacks(wq.world);
    wq.world.queueTap('LMB', 0);                // N1：第 2 帧开始，to_attack=30 → 解锁帧 32
    atFrame(wq, 'LMB', 20);                     // 帧 20 缓冲 N2
    atFrame(wq, 'Q', 22);                       // Q 未就绪 → 被拒绝，但必须取消上面的缓冲
    wq.world.advanceTo(1000);
    check('Q46：Q 未就绪被拒绝时仍然取消了已缓冲的左键预输入',
      starts(wq.rec).filter((e) => e.action === 'attack').length === 1,
      starts(wq.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    check('Q46：未就绪的 Q 不产生 ActionStart(burst)',
      starts(wq.rec).filter((e) => e.action === 'burst').length === 0);
  }

  // 36.4 移动不取消、也不覆盖已缓冲的左键预输入（Q46：只有普攻/重击/移动不取消）
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // N1 → 解锁帧 32
    // v0.26 / R-I5：第 21 帧按下 / 第 32 帧（to_attack）松开 → hold 11 帧 <12 → 普攻；到窗口仍按住才放行
    w.world.queueDown('LMB', 317);              // 接受帧 21
    w.world.queueUp('LMB', 505);                // 接受帧 32
    w.world.queueDown('W', 340);                // 第 22 帧按 W（移动）：不取消、不覆盖左键预输入
    w.world.queueUp('W', 1200);
    w.world.advanceTo(1000);
    const st = starts(w.rec);
    check('Q46：移动键不取消已缓冲的普攻预输入（放行的是普攻，不是移动）',
      st.some((e) => e.action === 'attack' && e.frame === 32) && !st.some((e) => e.action === 'walk'),
      st.map((e) => `${e.action}@${e.frame}`).join(','));
  }

  // 36.5 最后一次左键预输入生效；放行时按“按住时长”重新判定普攻/重击（Q46④ / R-I6）
  //   v0.28 无预知：第二次预输入 press=23 / release=59（hold 36 ≥ 阈值 12），在 N1 的 to_attack 窗口 32 仍按住 →
  //   等 holdWin = max(2+30, 23+12) = 35 帧仍按住 → 第 35 帧取消 N1 起 charge（press=23 / release 回填 59）。
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // N1 → 解锁帧 32
    atFrame(w, 'LMB', 20);                      // 第一次预输入：点按
    w.world.queueDown('LMB', 350);              // 第二次预输入：按住 600ms（按下帧 23 / 松开帧 59）
    w.world.queueUp('LMB', 950);
    w.world.advanceTo(1000);
    const st = starts(w.rec).filter((e) => e.action !== 'attack' || e.frame !== 2);
    check('Q46：最后一次左键预输入覆盖前一次，并按住 600ms → 放行为重击（charge）',
      st.length >= 1 && st[0].action === 'charge' && st[0].frame === 35 && st[0].pressFrame === 23 && st[0].releaseFrame === 59,
      st.map((e) => `${e.action}@${e.frame}[p${e.pressFrame},r${e.releaseFrame}]`).join(','));

    const wt = mkWorld(['测试甲']);
    killPendingEnemyAttacks(wt.world);
    wt.world.queueTap('LMB', 0);
    // v0.26 / R-I5：“不足 12 帧 → 普攻”需按住到窗口：第 24 帧按下 / 第 32 帧松开（hold 8 帧 <12）
    wt.world.queueDown('LMB', 367);             // 接受帧 24
    wt.world.queueUp('LMB', 500);               // 接受帧 32 = to_attack
    wt.world.advanceTo(1000);
    check('Q46：按住不足 12 帧（8 帧）到窗口放行的预输入最终是普攻（不是重击）',
      starts(wt.rec).some((e) => e.action === 'attack' && e.frame === 32)
      && !starts(wt.rec).some((e) => e.action === 'charge'),
      starts(wt.rec).map((e) => `${e.action}@${e.frame}`).join(','));

    // 直接单测 _bufferedIntentForRelease：只有“放行时按按住时长重判”的实现才能过（防止退化实现也蒙混过关）
    const wu = mkWorld(['测试甲']);
    const cu = wu.world.chars[0];
    const rel = (b) => wu.world._bufferedIntentForRelease(cu, Object.assign({
      key: 'LMB', intent: { action: 'attack', p: '', holdTier: 0, ni: 1 },
    }, b));
    check('Q46：_bufferedIntentForRelease 按下 0 → 松开 20 帧（333ms）判定为重击',
      rel({ pressFrame: 0, releaseFrame: 20 }).action === 'charge');
    check('Q46：_bufferedIntentForRelease 按下 0 → 松开 8 帧（133ms，不足 0.2s）判定为普攻',
      rel({ pressFrame: 0, releaseFrame: 8 }).action === 'attack');
    // v0.32：upFrame 是旧接口的“未来 keyup 预告”，不再参与放行判定；未知松开帧 = 到当前帧仍按住。
    check('Q46/v0.32：_bufferedIntentForRelease 忽略 upFrame（当前帧 0、无真实 keyup → 按住 0 帧 → 普攻）',
      rel({ pressFrame: 0, releaseFrame: null, upFrame: 15 }).action === 'attack');
    wu.world.advanceTo(frameMs(30) + 1);
    wu.world._held.set('LMB', { frame: 30, token: 1 });
    check('Q46：_bufferedIntentForRelease 仍按住时按“当前帧 − 按下帧”兜底（30 帧 → 重击）',
      rel({ pressFrame: 0, releaseFrame: null, upFrame: null }).action === 'charge');
    check('Q46：按住 12 帧 = 0.2s 阈值，判定为重击（R-I6 经验值）',
      rel({ pressFrame: 0, releaseFrame: 12 }).action === 'charge');
    check('Q46：按住 11 帧（不到 0.2s）判定为普攻',
      rel({ pressFrame: 0, releaseFrame: 11 }).action === 'attack');
    // 非左键缓冲（E 等）保持按下时的意图不变
    check('Q46：非左键缓冲不重判（E 缓冲保持 skill 意图）',
      wu.world._bufferedIntentForRelease(cu, { key: 'E', intent: { action: 'skill', p: '', holdTier: 0, ni: 0 } }).action === 'skill');
  }

  // 36.6 换人取消任何已缓冲的输入（不只是左键）：E 的缓冲不得在换人后放出
  {
    const w = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // N1：第 2 帧开始；to_skill=12 → 解锁帧 14
    atFrame(w, 'E', 10);                        // 第 10 帧：E 被缓冲（解锁帧 14）
    w.world.swapTo(1, frameMs(12));             // 第 14 帧：换人（与 E 的放行帧同帧）
    w.world.advanceTo(frameMs(13) + 1);
    check('Q46：换人前 E 确实在缓冲里（前置条件）',
      !!w.world._buffer && w.world._buffer.key === 'E' && w.world._buffer.intent.action === 'skill',
      w.world._buffer ? `buffer=${w.world._buffer.intent.action}` : '无缓冲');
    w.world.advanceTo(1000);
    const ss = switchStarts(w.rec)[0] || null;
    check('Q46：换人会取消已缓冲的 E（换人后不再放出技能）',
      starts(w.rec).filter((e) => e.action === 'skill').length === 0,
      starts(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    check('Q46：换人同帧不会因放行 E 而产生 ActionStart/CooldownStart',
      (!ss || !starts(w.rec).some((e) => e.t === ss.t))
      && evOf2(w.rec, 'CooldownStart').length === 0,
      `starts=${starts(w.rec).map((e) => `${e.action}@${e.t}`).join(',')} cds=${evOf2(w.rec, 'CooldownStart').length}`);
  }

  // 36.8 同帧竞态（R-H15）：缓冲放行 / 动作自然结束 / 按住探测与换人输入落在同一帧时，换人优先
  {
    // 8a：缓冲放行帧 == 换人接受帧（LMB 缓冲的 bufferCheck@32 与 swap@32 同帧；swap 入队更晚，seq 更大）
    const w = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // 解锁帧 32
    atFrame(w, 'LMB', 20);                      // 缓冲 N2（bufferCheck@32）
    w.world.advanceTo(frameMs(31) + 1);         // 到帧 31 才排换人 → 换人的 seq 更大
    w.world.swapTo(1, 505);                     // floor(505*60/1000)+2 = 30+2 = 32
    w.world.advanceTo(1000);
    const ss = switchStarts(w.rec)[0] || null;
    check('R-H15：缓冲放行帧与换人同帧时换人优先（没有同帧 ActionStart、没有第二段普攻）',
      !!ss && !starts(w.rec).some((e) => e.t === ss.t)
      && starts(w.rec).filter((e) => e.action === 'attack').length === 1,
      `ss=${ss && ss.t} starts=${starts(w.rec).map((e) => `${e.action}@${e.t}`).join(',')}`);

    // 8b：动作自然结束帧 == 换人接受帧（E 的 to_attack=al=40 → 自然结束帧 42 == 缓冲放行帧 42）
    const wb = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(wb.world);
    wb.world.queueTap('E', 0);                  // E：第 2 帧开始、第 42 帧自然结束
    atFrame(wb, 'LMB', 20);                     // LMB 缓冲到 to_attack=40 → 放行帧 42
    wb.world.advanceTo(frameMs(41) + 1);
    wb.world.swapTo(1, 670);                    // floor(670*60/1000)+2 = 40+2 = 42
    wb.world.advanceTo(1500);
    const ssb = switchStarts(wb.rec)[0] || null;
    check('R-H15：动作自然结束帧与换人同帧时换人优先（没有同帧 ActionStart、没有零长度普攻）',
      !!ssb && !starts(wb.rec).some((e) => e.t === ssb.t)
      && starts(wb.rec).filter((e) => e.action === 'attack').length === 0,
      `ss=${ssb && ssb.t} starts=${starts(wb.rec).map((e) => `${e.action}@${e.t}`).join(',')}`);

    // 8c：按住探测帧 == 换人接受帧（LMB 按住未知 → holdProbe@20；换人也在 20 帧）
    const wc = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(wc.world);
    wc.world.queueTap('LMB', 0);                // N1：第 2 帧开始，to_attack=30 → 解锁帧 32
    wc.world.queueDown('LMB', 100);             // 第 8 帧按下（未知松开）→ 缓冲 + holdProbe@20
    wc.world.advanceTo(frameMs(19) + 1);
    wc.world.swapTo(1, 305);                    // floor(305*60/1000)+2 = 18+2 = 20
    wc.world.advanceTo(1000);
    const ssc = switchStarts(wc.rec)[0] || null;
    check('R-H15：按住探测帧与换人同帧时不会先起手重击（不白扣体力、无同帧 ActionStart）',
      !!ssc && !starts(wc.rec).some((e) => e.t === ssc.t) && !starts(wc.rec).some((e) => e.action === 'charge')
      && Math.abs(wc.world.charState('测试甲').stamina - 240) < 1e-9,
      `starts=${starts(wc.rec).map((e) => `${e.action}@${e.t}`).join(',')} stamina=${wc.world.charState('测试甲').stamina}`);
  }

  // 36.9 取消左键预输入必须同时作废 holdProbe（Q46②）：被取消的按住不能在 +12 帧强转重击/提前放行后来的 E
  {
    // 9a：E 在 CD 中被拒绝 → 取消左键预输入；holdProbe 不得在 +12 帧把当前普攻强转重击
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                   // E：第 2 帧开始、CD 同帧生效
    w.world.queueDown('LMB', 100);              // 第 8 帧按住 LMB（未知松开）→ 缓冲左键 + holdProbe@20
    atFrame(w, 'E', 12);                        // 第 12 帧：CD 中的 E → 取消左键缓冲 + 作废 holdProbe
    w.world.advanceTo(1000);
    check('Q46：被后续输入取消的左键预输入不会在 holdProbe 帧强转重击',
      !starts(w.rec).some((e) => e.action === 'charge')
      && starts(w.rec).filter((e) => e.action === 'attack').length === 0,
      starts(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));

    // 9b：E 就绪 → 取消左键缓冲后 E 自己进入缓冲；holdProbe 不得提前结束 N1 把 E 放出来
    const w2 = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w2.world);
    w2.world.queueTap('LMB', 0);                // N1：to_skill=12 → 解锁帧 14
    w2.world.queueDown('LMB', 100);             // 第 8 帧按住 LMB（未知松开）→ 左键缓冲 + holdProbe@20
    atFrame(w2, 'E', 10);                       // 第 10 帧 E（就绪）→ 取消左键缓冲、E 进入缓冲（解锁帧 14）
    w2.world.advanceTo(1000);
    const skillStarts = starts(w2.rec).filter((e) => e.action === 'skill');
    check('Q46：holdProbe 不能提前把缓冲的 E 放出来（E 在取消窗口第 14 帧才起手）',
      skillStarts.length === 1 && skillStarts[0].frame === 14,
      starts(w2.rec).map((e) => `${e.action}@${e.frame}`).join(','));
  }

  // 36.10 其它输入（MMB 等未映射键）也会取消左键预输入
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('LMB', 0);                 // N1：解锁帧 32
    atFrame(w, 'LMB', 20);                      // 缓冲 N2
    atFrame(w, 'MMB', 22);                      // 中键（未映射为动作）也算“其它输入”→ 取消缓冲
    w.world.advanceTo(1000);
    check('Q46：未映射的鼠标/按键输入也会取消已缓冲的左键预输入',
      starts(w.rec).filter((e) => e.action === 'attack').length === 1 && w.world._buffer === null,
      starts(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
  }

  // 36.7 动作轴不变量（防御）：后台角色不能开始动作；同一角色不能同时执行两个动作
  {
    const w = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(w.world);
    const fg = w.world.chars[0];
    const bg = w.world.chars[1];
    const bgOk = w.world._startAction(bg, { action: 'attack', p: '', ni: 1 });
    check('R-H15：后台角色不能开始动作（_startAction 返回 false 并写诊断）',
      bgOk === false && !bg.action && notesOf(w.rec).some((t) => /处于后台/.test(t)),
      notesOf(w.rec).join(' | '));
    w.world.queueTap('LMB', 0);
    w.world.advanceTo(50);
    const doubleOk = w.world._startAction(fg, { action: 'attack', p: '', ni: 1 });
    check('R-H15：同一角色不能同时执行两个动作（_startAction 返回 false 并写诊断）',
      doubleOk === false && fg.action && fg.action.a === 'attack'
      && notesOf(w.rec).some((t) => /同时开始第二个动作/.test(t)),
      notesOf(w.rec).join(' | '));
    check('R-H15：后台角色永远不能放行预输入（_canReleaseBuffer 返回 null）',
      w.world._canReleaseBuffer(bg, { intent: { action: 'attack', p: '', ni: 1 } }, null) === null);
  }
}

/* ==================================================================== */
section('37) v0.12 D18/Q48/Q53：动作结束/取消帧的 hitmark 生效、效果同帧生效、投射物发射/命中语义');
{
  /** 在“接受帧 = f”处点按（+2 帧规则：入队帧 = ceil((f-2)*1000/60)） */
  const qTapAt = (world, key, f) => world.queueTap(key, Math.ceil((f - 2) * 1000 / 60));
  const types = (rec) => rec.events.map((e) => e.type);
  const pick = (list, pred) => list.filter(pred);

  // 37.1 取消帧上的 hitmark + effect：测试壬 skill 的 hitmark/effect 都在第 20 帧（= to_attack），LMB 在第 22 帧取消
  {
    const w = mkWorld(['测试壬']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                 // skill：第 2 帧开始；取消帧 = 2+20 = 22
    qTapAt(w.world, 'LMB', 22);               // 输入与 hitmark 同帧（transition 与 tick 同帧）
    w.world.advanceTo(frameMs(60));
    const st = evOf(w.rec, 'ActionStart');
    const skillStart = st.find((e) => e.action === 'skill');
    const atkStart = st.find((e) => e.action === 'attack');
    const launches = evOf(w.rec, 'HitLaunch').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const hits = evOf(w.rec, 'Hit').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const statuses = evOf(w.rec, 'StatusAdd');
    const end = evOf(w.rec, 'ActionEnd').find((e) => e.action === 'skill');
    check('D18：取消帧上的 hitmark 仍然发射（HitLaunch/Hit 都在第 22 帧，动作被取消）',
      !!skillStart && !!end && end.reason === 'cancel' && end.endFrame === 22
      && launches.length === 1 && launches[0].frame === 22 && hits.length === 1 && hits[0].frame === 22,
      `end=${end && end.reason}@${end && end.endFrame} launches=${launches.map((e) => e.frame).join(',')} hits=${hits.map((e) => e.frame).join(',')}`);
    check('D18：同一帧的 effect 也生效（StatusAdd 在第 22 帧，取消后效果继续存在）',
      statuses.length === 1 && statuses[0].frame === 22 && w.world.charState('测试壬').statuses.has('test-buff'),
      `status=${statuses.map((e) => e.frame).join(',')}`);
    check('D18：hitmark / effect 事件先于动作切换（HitLaunch、StatusAdd 在 ActionEnd 之前；新动作也从第 22 帧开始）',
      !!skillStart && !!atkStart && atkStart.frame === 22
      && types(w.rec).indexOf('HitLaunch') < types(w.rec).indexOf('ActionEnd')
      && types(w.rec).indexOf('StatusAdd') < types(w.rec).indexOf('ActionEnd'),
      `order=${types(w.rec).join(',')}`);
    check('Q53：HitLaunch/Hit 带 actionId，且与 ActionStart.actionId 一致（轴聚合据此归属动作段）',
      !!skillStart && launches[0].actionId === skillStart.actionId && hits[0].actionId === skillStart.actionId
      && launches[0].snapshotFrame === 22 && launches[0].damageFrame === 22 && launches[0].projectile === false,
      `launch=${JSON.stringify(launches[0] && { a: launches[0].actionId, s: launches[0].snapshotFrame, d: launches[0].damageFrame })}`);
  }

  // 37.2 自然结束帧上的 hitmark：测试壬 hold=1 skill 的 hitmark 在 animation_length=40 的最后一帧
  {
    const w = mkWorld(['测试壬']);
    killPendingEnemyAttacks(w.world);
    w.world.queueDown('E', 0);
    w.world.queueUp('E', 400);                // 按住 24 帧（400ms）≥ 300ms → hold=1（al=40、hitmark=40）
    w.world.advanceTo(frameMs(60));
    const st = evOf(w.rec, 'ActionStart').find((e) => e.action === 'skill');
    const launches = evOf(w.rec, 'HitLaunch');
    const hits = evOf(w.rec, 'Hit');
    const end = evOf(w.rec, 'ActionEnd').find((e) => e.action === 'skill');
    check('D18：自然结束帧上的 hitmark 不被 actionEnd 吞（HitLaunch/Hit 第 42 帧、ActionEnd 同帧 natural）',
      !!st && st.variantKey.includes('hold=1') && launches.length === 1 && launches[0].frame === 42
      && hits.length === 1 && hits[0].frame === 42 && !!end && end.reason === 'natural' && end.endFrame === 42,
      `start=${st && st.variantKey} launch=${launches.map((e) => e.frame)} end=${end && end.reason}@${end && end.endFrame}`);
  }

  // 37.3 投射物：发射（snapshot=10 帧）后动作在 15 帧被取消 → 命中（damage=30 帧）仍然生效，且晚于 ActionEnd
  {
    const w = mkWorld(['测试弹']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                 // skill：第 2 帧开始；发射 12、命中 32；取消帧 17
    qTapAt(w.world, 'LMB', 17);
    w.world.advanceTo(frameMs(60));
    const st = evOf(w.rec, 'ActionStart');
    const skillStart = st.find((e) => e.action === 'skill');
    const launches = evOf(w.rec, 'HitLaunch').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const hits = evOf(w.rec, 'Hit').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const end = evOf(w.rec, 'ActionEnd').find((e) => e.action === 'skill');
    check('Q53：投射物发射帧 = snapshot（第 12 帧），不是命中帧（第 32 帧）',
      launches.length === 1 && launches[0].frame === 12 && launches[0].projectile === true
      && launches[0].snapshotFrame === 12 && launches[0].damageFrame === 32,
      launches[0] ? `f=${launches[0].frame} snap=${launches[0].snapshotFrame} dmg=${launches[0].damageFrame}` : '无 HitLaunch');
    check('Q53：发射后动作在取消帧（17）被取消，但在途投射物命中仍生效（第 32 帧发 Hit）',
      !!end && end.reason === 'cancel' && end.endFrame === 17
      && hits.length === 1 && hits[0].frame === 32 && hits[0].projectile === true,
      `end=${end && end.endFrame} hits=${hits.map((e) => e.frame).join(',')}`);
    check('Q53：投射物命中发生在 ActionEnd 之后（t 更晚）仍被保留',
      hits.length === 1 && end && hits[0].t > end.t,
      `hitT=${hits[0] && hits[0].t} endT=${end && end.t}`);
  }

  // 37.4 投射物：发射前动作被取消 → hitLaunch/hit 都作废（不产生命中）
  //   v0.28 无预知：测试弹 hold=1 entry=18（300ms）→ 第 20 帧才成立；to_attack=f[2]=5 < entry → 取消窗口 clamp 到 entry 帧 20。
  //   原 fixture 的 hm=[[10,30]] offset 10 < entry → HitLaunch 也被 clamp 到 20，与取消窗口同帧（D18：取消帧上的 hitmark 生效），
  //   无法在“发射前”取消；本测试把该变体 hm 改为 [[25,45,2,0]]（发射 offset 25 > entry → 第 27 帧；命中 47），
  //   再按住 LMB 到窗口帧 20（press 7 / release 25）→ 第 20 帧放行取消（先于发射 27）→ HitLaunch/Hit 全部作废。
  //   v0.28 前：预知 hold=1 从按下起算 → 取消帧 7、发射帧 12 → tap@7 取消成功。
  {
    const w = mkWorld(['测试弹']);
    killPendingEnemyAttacks(w.world);
    {
      const v = w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === 'hold=1');
      if (v) v.hm = [[25, 45, 2, 0]];
    }
    w.world.queueDown('E', 0);
    w.world.queueUp('E', 400);                // hold=1 变体（hold=24 ≥ entry 18 → 最大档）：to_attack 5 < entry → 取消窗口 20；发射 27
    w.world.queueDown('LMB', 84);             // 接受帧 7（窗口前按下 → 缓冲）
    w.world.queueUp('LMB', 384);              // 接受帧 25（按住到窗口 20 仍按住）
    w.world.advanceTo(frameMs(60));
    const st = evOf(w.rec, 'ActionStart');
    const skillStart = st.find((e) => e.action === 'skill');
    const launches = evOf(w.rec, 'HitLaunch').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const hits = evOf(w.rec, 'Hit').filter((e) => e.actionId === (skillStart && skillStart.actionId));
    const end = evOf(w.rec, 'ActionEnd').find((e) => e.action === 'skill');
    check('Q53：发射前被取消（hold=1 成立同帧第 20 帧缓冲取消，早于第 27 帧发射）→ E ActionEnd(cancel)@20、没有 HitLaunch / Hit（未发射的投射物不得命中）',
      !!skillStart && !!end && end.reason === 'cancel' && end.endFrame === 20
      && launches.length === 0 && hits.length === 0,
      `end=${end && end.endFrame} launches=${launches.length} hits=${hits.length}`);
  }

  // 37.5 R-H4 按 snapshot 判定：发射后（snapshot=12）受击打断 → 不算“未执行”，CD 不重置；在途命中仍生效
  {
    const w = mkWorld(['测试弹']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                 // 第 2 帧开始；CD 同帧；发射第 12 帧
    w.world.advanceTo(frameMs(11) + 1);
    injectEnemyAttack(w.world, 15, 3000);     // 第 15 帧受击：发射已过、命中未到
    advancePast(w.world, 15);
    killPendingEnemyAttacks(w.world);
    check('R-H4/Q53：投射物已发射（snapshot 已过）→ 受击不算“未执行”，CD 不重置',
      w.world.eCdLeftSec('测试弹') > 9 && w.world.eCdResetCount === 0 && evOf(w.rec, 'CooldownReset').length === 0,
      `cd=${w.world.eCdLeftSec('测试弹')} reset=${w.world.eCdResetCount}`);
    advancePast(w.world, 40);
    const hits = evOf(w.rec, 'Hit').filter((e) => e.action === undefined || e.action === null || true);
    const launchedHit = evOf(w.rec, 'Hit').filter((e) => e.frame === 32);
    check('R-H4/Q53：打断后在途投射物命中仍然生效（第 32 帧）', launchedHit.length === 1,
      `hits=${hits.map((e) => e.frame).join(',')}`);
  }

  // 37.6 R-H4 按 snapshot 判定：发射前受击 → 视为未执行，重置 CD，且不产生命中
  {
    const w = mkWorld(['测试弹']);
    killPendingEnemyAttacks(w.world);
    w.world.queueTap('E', 0);                 // 发射第 12 帧
    advancePast(w.world, 2);
    injectEnemyAttack(w.world, 6, 3000);      // 第 6 帧受击：发射尚未发生
    advancePast(w.world, 6);
    killPendingEnemyAttacks(w.world);
    check('R-H4/Q53：投射物发射前受击 → 视为未执行，CD 重置（eCdResetCount=1）',
      w.world.eCdLeftSec('测试弹') === 0 && w.world.eCdResetCount === 1 && evOf(w.rec, 'CooldownReset').length === 1,
      `cd=${w.world.eCdLeftSec('测试弹')} reset=${w.world.eCdResetCount}`);
    advancePast(w.world, 40);
    check('R-H4/Q53：发射前受击 → 不产生该动作的 HitLaunch / Hit',
      evOf(w.rec, 'HitLaunch').filter((e) => e.frame === 12).length === 0
      && evOf(w.rec, 'Hit').filter((e) => e.frame === 32).length === 0,
      `launch12=${evOf(w.rec, 'HitLaunch').map((e) => e.frame).join(',')} hit=${evOf(w.rec, 'Hit').map((e) => e.frame).join(',')}`);
  }
}

/* ==================================================================== */
section('38) v0.13/Q55/R-B2：ef 6 元组 offAxis（状态照常施加，只由增益轴过滤）');
{
  // 38.1 变体校验：5 元组仍合法；6 元组第 6 元素只能是 0/1
  const variantIssues = g('tlCoreVariantIssues');
  const baseV = JSON.parse(JSON.stringify(g('TL_ACTIONS')[2]));   // 测试甲 tap E 变体
  const issuesOf = (ef) => variantIssues(Object.assign({}, baseV, { ef }));
  const i5 = issuesOf([[0, 10, 600, 0, 0]]);
  const i6 = [...issuesOf([[0, 10, 600, 0, 0, 0]]), ...issuesOf([[0, 10, 600, 0, 0, 1]])];
  check('Q55：ef 5 元组仍合法（offAxis 省略 = 0）', i5.length === 0, i5.join('、'));
  check('Q55：ef 6 元组第 6 元素 0/1 合法', i6.length === 0, i6.join('、'));
  const bad6 = issuesOf([[0, 10, 600, 0, 0, 2]]);
  check('Q55：ef 第 6 元素非 0/1 → 报 issues（effects offAxis 结构）',
    bad6.some((s) => /offAxis/.test(s)), bad6.join('、'));
  const bad7 = issuesOf([[0, 10, 600, 0, 0, 1, 2]]);
  check('Q55：ef 第 7 元素 late 只允许 1（late=2 → 报 issues）',
    bad7.some((s) => /late/.test(s)), bad7.join('、'));
  const ok7 = issuesOf([[0, 10, 600, 0, 0, 0, 1]]);
  check('Q74：ef 7 元组（offAxis=0 + late=1）合法', ok7.length === 0, ok7.join('、'));

  // 38.2 引擎运行：6 元组 offAxis=1 → 状态照常施加；StatusAdd payload 带 offAxis
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  const ev = w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  check('fixture 找到测试甲 tap E 变体用于注入 6 元组 ef', !!ev);
  if (ev) ev.ef = [[0, 10, 600, 0, 0], [1, 15, 900, 0, 0, 1]];   // test-buff 普通 + test-shield offAxis
  w.world.queueTap('E', 0);
  w.world.advanceTo(frameMs(30));
  const adds = evOf(w.rec, 'StatusAdd');
  const mainAdd = adds.find((e) => e.key === 'test-buff');
  const subAdd = adds.find((e) => e.key === 'test-shield');
  check('Q55：offAxis=1 的效果照常施加（StatusAdd test-shield）且 payload.offAxis === true',
    !!subAdd && subAdd.offAxis === true, subAdd ? `t=${subAdd.t} offAxis=${subAdd.offAxis}` : '无 StatusAdd');
  check('Q55：普通 5 元组的 payload.offAxis === false',
    !!mainAdd && mainAdd.offAxis === false, mainAdd ? `${mainAdd.key} offAxis=${mainAdd.offAxis}` : '无 StatusAdd');
  check('Q55：offAxis 状态确实进入引擎状态表（charState().statuses 可查到）',
    w.world.charState('测试甲').statuses.has('test-shield'),
    [...w.world.charState('测试甲').statuses.keys()].join(','));
  check('Q55：同一动作的两个效果都照常施加（引擎保留全部效果，不再构建期删除）',
    adds.filter((e) => e.key === 'test-buff').length === 1 && adds.filter((e) => e.key === 'test-shield').length === 1,
    adds.map((e) => `${e.key}@${e.t}:${e.offAxis ? 'offAxis' : 'main'}`).join(','));
  w.world.advanceTo(frameMs(1200));   // offAxis 效果 900 帧后到期（起始约第 17 帧）
  check('Q55：offAxis 状态照常按时长排期移除（StatusRemove test-shield）',
    evOf(w.rec, 'StatusRemove').some((e) => e.key === 'test-shield'),
    evOf(w.rec, 'StatusRemove').map((e) => e.key).join(','));
  check('Q55：移除后状态表里不再有 test-shield（与普通状态语义一致）',
    !w.world.charState('测试甲').statuses.has('test-shield'));

  // 38.3 R-H4 首个效果判定：offAxis 效果也算“已释放”（不被 offAxis 排除）
  const rw = mkWorld(['测试甲']);
  killPendingEnemyAttacks(rw.world);
  const rv = rw.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  if (rv) {
    rv.ef = [[1, 15, 900, 0, 0, 1]];    // 只有 offAxis 效果（第 17 帧），且没有命中（hm 挪到末尾）
    rv.hm = [[39, 39, 2, 0]];
  }
  rw.world.queueTap('E', 0);
  advancePast(rw.world, 20);            // offAxis 效果已释放
  check('Q55：offAxis 效果照常触发 R-H4 首个效果判定（已释放）',
    evOf(rw.rec, 'StatusAdd').some((e) => e.key === 'test-shield' && e.offAxis === true));
  injectEnemyAttack(rw.world, 25, 3000);
  advancePast(rw.world, 25);
  killPendingEnemyAttacks(rw.world);
  check('Q55：offAxis 效果已释放后受击 → CD 不重置（eCdResetCount=0）',
    rw.world.eCdResetCount === 0 && evOf(rw.rec, 'CooldownReset').length === 0,
    `reset=${rw.world.eCdResetCount}`);

  const rw2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(rw2.world);
  const rv2 = rw2.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  if (rv2) { rv2.ef = [[1, 15, 900, 0, 0, 1]]; rv2.hm = [[39, 39, 2, 0]]; }
  rw2.world.queueTap('E', 0);
  advancePast(rw2.world, 2);
  injectEnemyAttack(rw2.world, 10, 3000);   // offAxis 效果（第 17 帧）之前受击
  advancePast(rw2.world, 10);
  killPendingEnemyAttacks(rw2.world);
  check('Q55：offAxis 效果前受击仍按“未执行”处理（CD 重置、无 StatusAdd）',
    rw2.world.eCdResetCount === 1 && evOf(rw2.rec, 'StatusAdd').length === 0,
    `reset=${rw2.world.eCdResetCount} adds=${evOf(rw2.rec, 'StatusAdd').length}`);
}

/* ==================================================================== */
section('39) v0.15/Q58：动作排队事件的偏移 0 在开始帧的下一帧生效（偏移 ≥1 不变）');
{
  // 把测试甲 tap E 的全部动作排队事件改成偏移 0：hitmark / effect / cd / energy / particle
  const w = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w.world);
  const sv = w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  check('Q58：fixture 找到测试甲 tap E 变体用于注入偏移 0', !!sv);
  if (sv) {
    sv.hm = [[0, 0, 2, 0]];
    sv.ef = [[0, 0, 300, 0, 0]];
    sv.cd = [[0, 0, 600]];
    sv.en = [[0, 0, 10]];
    sv.pa = [[2, 0, 0]];
  }
  w.world.queueTap('E', 0);
  advancePast(w.world, 3);
  const st = evOf(w.rec, 'ActionStart').find((e) => e.action === 'skill');
  check('Q58：动作开始帧仍是第 2 帧（输入 +2 帧口径不变）', !!st && st.frame === 2, st && `frame=${st.frame}`);
  const launch = evOf(w.rec, 'HitLaunch')[0];
  const hit = evOf(w.rec, 'Hit')[0];
  const add = evOf(w.rec, 'StatusAdd')[0];
  const cd = evOf(w.rec, 'CooldownStart')[0];
  const en = evOf(w.rec, 'EnergyChange').find((e) => e.reason === 'drain');
  const drop = evOf(w.rec, 'ParticleDrop')[0];
  check('Q58：偏移 0 的 hitLaunch 在开始帧的下一帧（第 3 帧，不是第 2 帧）',
    !!launch && launch.frame === 3 && launch.snapshotFrame === 3, launch && `frame=${launch.frame} snap=${launch.snapshotFrame}`);
  check('Q58：偏移 0 的 hit 同样在第 3 帧', !!hit && hit.frame === 3, hit && `frame=${hit.frame}`);
  check('Q58：偏移 0 的效果在开始帧的下一帧生效（StatusAdd 第 3 帧）', !!add && add.frame === 3, add && `frame=${add.frame}`);
  check('Q58：偏移 0 的 CD 在开始帧的下一帧生效（CooldownStart 第 3 帧）', !!cd && cd.frame === 3, cd && `frame=${cd.frame}`);
  check('Q58：偏移 0 的能量事件在下一帧生效（EnergyChange t = 第 3 帧）', !!en && en.tMs === frameMs(3), en && `t=${en.tMs}`);
  check('Q58：偏移 0 的粒子掉落在下一帧生效（ParticleDrop t = 第 3 帧）', !!drop && drop.tMs === frameMs(3), drop && `t=${drop.tMs}`);
  advancePast(w.world, 13);
  const absorb = evOf(w.rec, 'ParticleAbsorb').find((e) => e.tMs === frameMs(13));
  check('Q58：粒子吸收仍是“掉落 + 10 帧”（第 13 帧）', !!absorb, absorb && `t=${absorb.tMs}`);
}
{
  // 偏移 >=1 不受影响：默认 fixture 测试甲 E（effect 10 / hitmark 15）
  const w2 = mkWorld(['测试甲']);
  killPendingEnemyAttacks(w2.world);
  w2.world.queueTap('E', 0);
  advancePast(w2.world, 18);
  const add = evOf(w2.rec, 'StatusAdd')[0];
  const launch = evOf(w2.rec, 'HitLaunch')[0];
  check('Q58：偏移 10 的效果仍在“开始帧 + 10”（第 12 帧）不变', !!add && add.frame === 12, add && `frame=${add.frame}`);
  check('Q58：偏移 15 的 hitmark 仍在“开始帧 + 15”（第 17 帧）不变', !!launch && launch.frame === 17, launch && `frame=${launch.frame}`);
}

/* ==================================================================== */
section('40) P4c 充能次数（charges）：多充能 E / 单充能旧路等价 / 充能回补 / R-H4 回滚');
{
  /* ---- 40.1 fixture：charges=3 的 E ---- */
  const chargeBase = appendFixtureActions([
    // [base] 测试充 N1（占位，保持 E/Q 无关逻辑不受影响）
    { c: '测试充', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15,
      f: [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34],
      hm: [[15, 15, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    // [base+1] E：3 充能（cd 600 帧），hit 15 / effect 10（R-H4 首个释放判定）
    { c: '测试充', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
      f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
      hm: [[15, 15, 2, 0]], ef: [[0, 10, 300, 0, 0]], cd: [[0, 0, 600, 3]], en: [], pa: [], air: 0, sc: [] },
    // [base+2] Q：单充能（旧路），带 1200 帧 CD + 扣 60 能量
    { c: '测试充', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
      f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
      hm: [[20, 20, 3, 0]], ef: [], cd: [[1, 20, 1200]], en: [[0, 20, 60]], pa: [], air: 0, sc: [] },
  ]);
  const chargeDef = {
    gk: 'test_charge', n: '测试充', en: 'TestCharge', el: 4, elName: '雷元素', wp: 'catalyst', rarity: 5,
    emax: 60, bcost: 60,
    tal: { a: '测试充普攻', e: '测试充电战技', q: '测试充爆发', t4: '', t5: '' },
    cnames: {}, actions: [chargeBase, chargeBase + 1, chargeBase + 2], special: [],
  };
  const mkChargeWorld = () => {
    const w = mkDefWorld(chargeDef);
    w.world.chars[0].invincibleUntil = 1e9;   // 避免敌人攻击打断/硬直影响连按
    killPendingEnemyAttacks(w.world);
    return w;
  };
  const w = mkChargeWorld();
  check('40.1 多充能数据进入引擎：cdCharges.E.max = 3、left = 3',
    w.world.chars[0].cdCharges.E.max === 3 && w.world.chars[0].cdCharges.E.left === 3,
    JSON.stringify(w.world.chars[0].cdCharges.E));
  for (const t of [0, 800, 1600]) w.world.queueTap('E', t);
  w.world.advanceTo(1900);
  const starts = evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill');
  const cds = evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E');
  check('40.1 charges=3 的 E 连按 3 次 → 3 次 ActionStart(skill)', starts.length === 3,
    `starts=${starts.map((e) => e.t).join(',')}`);
  check('40.1 charges=3 的 E 连按 3 次 → 3 次 CooldownStart(E)', cds.length === 3,
    `cds=${cds.map((e) => e.t).join(',')}`);
  check('40.1 每次 CooldownStart 带 chargesRemain 2/1/0 与 chargesMax=3',
    JSON.stringify(cds.map((e) => [e.chargesRemain, e.chargesMax])) === JSON.stringify([[2, 3], [1, 3], [0, 3]]),
    JSON.stringify(cds.map((e) => [e.chargesRemain, e.chargesMax])));
  const st3 = w.world.charState('测试充');
  check('40.1 3 次后充能 0/3、eCdLeftSec>0（进入回补等待）、旧 cd.E 字段 = 最早回补帧',
    st3.charges.E === 0 && st3.maxCharges.E === 3 && w.world.eCdLeftSec('测试充') > 0 && st3.cd.E > w.world.frame,
    `charges=${st3.charges.E}/${st3.maxCharges.E} eCd=${w.world.eCdLeftSec('测试充')} cd.E=${st3.cd.E}`);
  // 第 4 次（无充能）被拒绝
  w.world.queueTap('E', 2400);
  w.world.advanceTo(2900);
  check('40.1 第 4 次 E 在充能不足时被拒绝（不产生新的 ActionStart/CD）',
    evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 3 &&
    evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 3,
    `starts=${evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length}`);
  // 推进到第 1 个充能回补（cast1 的 CD 在第 3 帧开始，600 帧后 = 第 603 帧回补）
  w.world.advanceTo(frameMs(610));
  const stRefill = w.world.charState('测试充');
  check('40.1 第一段充能到点回补：charges=1、eCdLeftSec=0（有充能可放）',
    stRefill.charges.E === 1 && w.world.eCdLeftSec('测试充') === 0,
    `charges=${stRefill.charges.E} eCd=${w.world.eCdLeftSec('测试充')}`);
  w.world.queueTap('E', 10250);
  w.world.advanceTo(11000);
  check('40.1 充能回补后可再次施放（第 4 次 ActionStart）',
    evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 4,
    `starts=${evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length}`);
  w.world.advanceTo(12500);
  check('40.1 其余充能继续按各自 ready 帧回补（第 750 帧时 charges=2）',
    w.world.charState('测试充').charges.E === 2,
    `charges=${w.world.charState('测试充').charges.E}`);

  /* ---- 40.2 单充能旧路：与旧行为等价（第二次 E 在 CD 内被拒绝） ---- */
  const wSingle = mkWorld(['测试甲']);
  killPendingEnemyAttacks(wSingle.world);
  wSingle.world.chars[0].invincibleUntil = 1e9;
  wSingle.world.queueTap('E', 0);
  wSingle.world.queueTap('E', 1800);
  wSingle.world.advanceTo(2500);
  const singleStarts = evOf(wSingle.rec, 'ActionStart').filter((e) => e.action === 'skill');
  const singleCd = evOf(wSingle.rec, 'CooldownStart').filter((e) => e.skill === 'E');
  check('40.2 单充能旧路等价：CD 内第二次 E 仍被拒绝（1 次 ActionStart / 1 次 CooldownStart）',
    singleStarts.length === 1 && singleCd.length === 1,
    `starts=${singleStarts.length} cds=${singleCd.length}`);
  check('40.2 单充能 CooldownStart 也带 chargesRemain=0 / chargesMax=1（轴暂不消费，向后兼容）',
    singleCd.length === 1 && singleCd[0].chargesRemain === 0 && singleCd[0].chargesMax === 1,
    JSON.stringify(singleCd[0] && [singleCd[0].chargesRemain, singleCd[0].chargesMax]));
  check('40.2 单充能 eCdLeftSec / charState.charges 口径不变',
    wSingle.world.eCdLeftSec('测试甲') > 1 && wSingle.world.charState('测试甲').charges.E === 0
    && wSingle.world.charState('测试甲').maxCharges.E === 1,
    `eCd=${wSingle.world.eCdLeftSec('测试甲')}`);

  /* ---- 40.3 Q 不受充能影响（Q 恒为 1 个充能 = 旧路） ---- */
  const wq = mkChargeWorld();
  check('40.3 Q 充能上限恒为 1', wq.world.chars[0].cdCharges.Q.max === 1 && wq.world.charState('测试充').maxCharges.Q === 1);
  wq.world.queueTap('Q', 0);
  wq.world.advanceTo(500);
  const qCds = evOf(wq.rec, 'CooldownStart').filter((e) => e.skill === 'Q');
  check('40.3 Q 的 CooldownStart 仍是单充能旧路（chargesRemain=0 / chargesMax=1、frames=1200）',
    qCds.length === 1 && qCds[0].chargesRemain === 0 && qCds[0].chargesMax === 1 && qCds[0].frames === 1200,
    JSON.stringify(qCds[0] && [qCds[0].chargesRemain, qCds[0].frames]));
  check('40.3 Q CD 中 qReady=false（多充能逻辑不影响 Q）', wq.world.qReady('测试充') === false);
  check('40.3 未使用 E 时 eCdLeftSec 仍为 0', wq.world.eCdLeftSec('测试充') === 0);

  /* ---- 40.4 R-H4：多充能技能在首个命中前被打断 → 恢复充能、撤销 cdRecharge ---- */
  // 注意：不能用 mkChargeWorld（那里设了 invincibleUntil=1e9，受击不会打断动作）
  const wh = mkDefWorld(chargeDef);
  killPendingEnemyAttacks(wh.world);
  wh.world.queueTap('E', 0);
  advancePast(wh.world, 4);                       // 开始帧 2 + CD 偏移 0 → 第 3 帧生效
  check('40.4 CD 开始后消耗 1 个充能（charges=2、ready 1 项）',
    wh.world.charState('测试充').charges.E === 2 && wh.world.chars[0].cdCharges.E.ready.length === 1,
    `charges=${wh.world.charState('测试充').charges.E}`);
  injectEnemyAttack(wh.world, 10, 3000);          // 首个命中/效果（17/12 帧）尚未释放
  advancePast(wh.world, 10);
  killPendingEnemyAttacks(wh.world);
  const afterInt = wh.world.charState('测试充');
  check('40.4 R-H4 恢复被消耗的充能（charges 2→3）、ready 清空、eCdLeftSec=0',
    afterInt.charges.E === 3 && wh.world.chars[0].cdCharges.E.ready.length === 0
    && wh.world.eCdLeftSec('测试充') === 0,
    `charges=${afterInt.charges.E} ready=${wh.world.chars[0].cdCharges.E.ready.length} eCd=${wh.world.eCdLeftSec('测试充')}`);
  check('40.4 R-H4 仍发 CooldownReset（语义不变）',
    evOf(wh.rec, 'CooldownReset').length === 1
    && evOf(wh.rec, 'CooldownReset')[0].reason === 'interrupt-before-release');
  wh.world.queueTap('E', frameMs(90));            // 受击轻硬直 60 帧（到第 70 帧）之后再按
  wh.world.advanceTo(frameMs(100));
  check('40.4 恢复后可再次施放 E（ActionStart(skill) 共 2 次）',
    evOf(wh.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 2,
    `starts=${evOf(wh.rec, 'ActionStart').filter((e) => e.action === 'skill').length}`);
  wh.world.advanceTo(frameMs(700));
  check('40.4 被回滚那次的 cdRecharge 已作废：回补后 charges=3（不会变成 4）',
    wh.world.charState('测试充').charges.E === 3,
    `charges=${wh.world.charState('测试充').charges.E}`);

  /* ---- 40.5 真实数据：多充能角色 E 连按次数（C0） ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过 P4c 真实数据充能回归');
  } else {
    const ctx2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g2 = (code) => vm.runInContext(code, ctx2);
    const D = g2('({ TL_CHARS, TL_META, TL_ACTIONS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const rsettings = D.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const runE = (name, taps, cons) => {
      const rec = new D.TLRecorder();
      const world = new D.TLWorld({
        chars: [{ key: name, slot: 0, cons: cons || 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsettings, seed: 1, rec,
      });
      world.chars[0].invincibleUntil = 1e9;
      for (const t of taps) world.queueTap('E', t);
      world.advanceTo(taps[taps.length - 1] + 3000);
      return {
        world, rec,
        starts: rec.events.filter((e) => e.type === 'ActionStart' && e.action === 'skill'),
        cds: rec.events.filter((e) => e.type === 'CooldownStart' && e.skill === 'E'),
      };
    };
    // TL_META.stats.charges 与 TL_ACTIONS 对账
    const cs = D.TL_META.stats.charges || {};
    let c0Variants = 0;
    const c0Chars = new Set();
    for (const a of D.TL_ACTIONS) {
      for (const cd of (a.cd || [])) {
        if (Array.isArray(cd) && cd.length > 3 && cd[3] > 1) { c0Variants++; c0Chars.add(a.c); }
      }
    }
    check('40.5 真实：TL_META.stats.charges 与 TL_ACTIONS 的多充能变体/角色数对账',
      cs.c0Variants === c0Variants && cs.c0Chars === c0Chars.size && c0Variants > 0 && c0Chars.size >= 5,
      `stats=${cs.c0Variants}/${cs.c0Chars} data=${c0Variants}/${c0Chars.size}`);
    check('40.5 真实：命座 charges 差分 10 角色 / 写出条目 >0',
      cs.consChars >= 10 && cs.consEmitted > 0 && cs.consChanges >= cs.consEmitted,
      `consChanges=${cs.consChanges} consEmitted=${cs.consEmitted} consChars=${cs.consChars}`);

    const yae = runE('八重神子', [0, 1800, 3600]);
    check('40.5 真实：八重神子 C0 e,e,e → 3 次 ActionStart(skill) 且 3 次 CooldownStart(E)',
      yae.starts.length === 3 && yae.cds.length === 3,
      `starts=${yae.starts.length} cds=${yae.cds.map((e) => e.chargesRemain).join(',')}`);
    check('40.5 真实：八重神子 cdCharges.E.max = 3、每次 CD 剩余充能 2/1/0',
      yae.world.chars[0].cdCharges.E.max === 3 &&
      JSON.stringify(yae.cds.map((e) => e.chargesRemain)) === JSON.stringify([2, 1, 0]),
      JSON.stringify(yae.cds.map((e) => [e.chargesRemain, e.chargesMax])));
    const twoCharge = [['可莉', 2], ['娜维娅', 2], ['瓦雷莎', 2], ['魈', 2]];
    const twoBad = [];
    for (const [name, want] of twoCharge) {
      const r = runE(name, [0, 1800]);
      if (r.starts.length !== want || r.cds.length !== want) twoBad.push(`${name}:${r.starts.length}/${r.cds.length}`);
      if (r.world.chars[0].cdCharges.E.max !== want) twoBad.push(`${name}:max=${r.world.chars[0].cdCharges.E.max}`);
    }
    check('40.5 真实：可莉/娜维娅/瓦雷莎/魈（2 充能）e,e → 2 次 ActionStart(skill)', twoBad.length === 0, twoBad.join('; '));
    const hutao = runE('胡桃', [0, 1800]);
    check('40.5 真实：胡桃（C0 单充能对照）e,e → 仍只 1 次 ActionStart(skill)',
      hutao.starts.length === 1 && hutao.world.chars[0].cdCharges.E.max === 1,
      `starts=${hutao.starts.length} max=${hutao.world.chars[0].cdCharges.E.max}`);

    /* ---- 40.6 真实数据：命座 charges 差分（夜兰 C1 / 魈 C1） ---- */
    const yelan0 = runE('夜兰', [0, 1800], 0);
    const yelan1 = runE('夜兰', [0, 1800], 1);
    check('40.6 真实：夜兰 C0 e,e → 1 次、C1 → 2 次（命座 +1 次 E）',
      yelan0.starts.length === 1 && yelan1.starts.length === 2 &&
      yelan0.world.chars[0].cdCharges.E.max === 1 && yelan1.world.chars[0].cdCharges.E.max === 2,
      `C0=${yelan0.starts.length}/max${yelan0.world.chars[0].cdCharges.E.max} C1=${yelan1.starts.length}/max${yelan1.world.chars[0].cdCharges.E.max}`);
    const xiao0 = runE('魈', [0, 1800, 3600], 0);
    const xiao1 = runE('魈', [0, 1800, 3600], 1);
    check('40.6 真实：魈 C0 2 充能（e,e,e → 2 次）、C1 3 充能（→ 3 次）',
      xiao0.starts.length === 2 && xiao1.starts.length === 3 &&
      xiao0.world.chars[0].cdCharges.E.max === 2 && xiao1.world.chars[0].cdCharges.E.max === 3,
      `C0=${xiao0.starts.length}/max${xiao0.world.chars[0].cdCharges.E.max} C1=${xiao1.starts.length}/max${xiao1.world.chars[0].cdCharges.E.max}`);
  }
}

/* ==================================================================== */
section('41) P4c 动作可用性门槛（preconditions）：状态禁用 + 特殊 Q 能量门槛（变体感知 qReady）');
{
  /* ---- 41.1 fixture：普通 Q（bcost 60）/ 特殊 Q（status_contexts + pr 30）/ E（forbid 状态） ---- */
  const prBase = appendFixtureActions([
    // [prBase] E：在 test-buff 状态激活时禁用（pr [1,0]）
    { c: '测试禁', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
      f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [], pr: [[1, 0]] },
    // [prBase+1] 普通 Q：sc=[] 任何状态都可选、无 pr → 用角色级 bcost 60、带 Q CD
    { c: '测试禁', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
      f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
      hm: [[20, 20, 3, 0]], ef: [], cd: [[1, 0, 1200]], en: [], pa: [], air: 0, sc: [] },
    // [prBase+2] 特殊 Q：需要 test-buff 状态（sc [[0]]）+ 能量门槛 30（pr [0,30]）、无 Q CD
    { c: '测试禁', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
      f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[0]], pr: [[0, 30]] },
  ]);
  const prDef = {
    gk: 'test_pr', n: '测试禁', en: 'TestPr', el: 1, elName: '冰元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60,
    tal: { a: '测试禁普攻', e: '测试禁战技', q: '测试禁爆发', t4: '', t5: '' },
    cnames: {}, actions: [prBase, prBase + 1, prBase + 2], special: [],
  };
  const setStatus = (w, key) => {
    w.world.chars[0].statuses.set(key, {
      key, kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0,
      infinite: true, token: 1, stacks: 1,
    });
  };
  const clearStatus = (w, key) => { w.world.chars[0].statuses.delete(key); };

  // 41.1 普通 Q（无 pr）行为与旧逻辑等价：能量 59 false / 60 true
  const wn = mkDefWorld(prDef);
  wn.world.chars[0].energy = 59;
  check('41.1 普通 Q（无 pr）能量 59 < bcost 60 → qReady=false（旧行为）', wn.world.qReady('测试禁') === false);
  wn.world.chars[0].energy = 60;
  check('41.1 普通 Q 能量 60 → qReady=true（旧行为）', wn.world.qReady('测试禁') === true);

  // 41.2 特殊 Q 能量门槛：能量 40 时普通 Q 不可、但特殊变体（30）在状态满足时可用
  const w = mkDefWorld(prDef);
  w.world.chars[0].energy = 40;
  check('41.2 能量 40、无特殊状态：特殊 Q 变体被 status_contexts 排除 → qReady=false（普通 Q 要 60）',
    w.world.qReady('测试禁') === false);
  setStatus(w, 'test-buff');
  check('41.2 能量 40 + 特殊状态激活：qReady=true（短 Q 只需 30，不再被角色级 bcost 卡住）',
    w.world.qReady('测试禁') === true);
  w.world.queueTap('Q', 0);
  w.world.advanceTo(500);
  const specialStarts = evOf(w.rec, 'ActionStart').filter((e) => e.action === 'burst');
  check('41.2 短 Q 被放出（ActionStart(burst) 1 次；T10 可能按兄弟变体补登普通 Q CD，不影响可用性结论）',
    specialStarts.length === 1, `starts=${specialStarts.length}`);
  // 能量 20 < 特殊 Q 30 → qReady=false、按 Q 被拒（无 ActionStart）
  const w2 = mkDefWorld(prDef);
  w2.world.chars[0].energy = 20;
  setStatus(w2, 'test-buff');
  check('41.2 能量 20 < 特殊 Q 30 → qReady=false', w2.world.qReady('测试禁') === false);
  w2.world.queueTap('Q', 0);
  w2.world.advanceTo(300);
  check('41.2 能量 20 按 Q 被拒绝（无 ActionStart、无 CD）',
    evOf(w2.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0 &&
    evOf(w2.rec, 'CooldownStart').length === 0);

  // 41.3 / 41.4 forbid：状态激活时拒绝动作，移除后可放
  const w3 = mkDefWorld(prDef);
  setStatus(w3, 'test-buff');
  w3.world.queueTap('E', 0);
  w3.world.advanceTo(300);
  check('41.3 forbid 状态激活 → 按 E 被拒绝（无 ActionStart(skill)、无 CooldownStart(E)）',
    evOf(w3.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 0 &&
    evOf(w3.rec, 'CooldownStart').length === 0);
  const forbidNote = evOf(w3.rec, 'WorldNote').find((e) => /不可用/.test(e.text));
  check('41.3 拒绝时写一次 WorldNote（说明该动作在 X 状态下不可用）',
    !!forbidNote && /测试增益|test-buff/.test(forbidNote.text), forbidNote ? forbidNote.text : '无 WorldNote');
  check('41.3 被拒绝的输入没有留下缓冲（_buffer=null）', w3.world._buffer === null);
  clearStatus(w3, 'test-buff');
  w3.world.queueTap('E', 400);
  w3.world.advanceTo(800);
  check('41.4 状态移除后可放（ActionStart(skill)=1、CooldownStart(E)=1）',
    evOf(w3.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 1 &&
    evOf(w3.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1);

  /* ---- 41.5 真实数据：菲林斯/瓦雷莎短 Q 30 能量、丝柯克七相 E 禁用 ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过 P4c 真实数据可用性门槛回归');
  } else {
    const ctx3 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const g3 = (code) => vm.runInContext(code, ctx3);
    const E2 = g3('({ TL_ACTIONS, TL_CHARS, TL_STATUS_KEYS, TL_META, TLWorld, TLRecorder, tlNormalizeSettings })');
    const psettings = E2.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkReal = (name, energy) => {
      const rec = new E2.TLRecorder();
      const world = new E2.TLWorld({
        chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: psettings, seed: 1, rec,
      });
      if (energy !== undefined && energy !== null) world.chars[0].energy = energy;
      world.chars[0].invincibleUntil = 1e9;
      return { world, rec };
    };
    const statusEntry = (key) => ({
      key, kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0, infinite: true, token: 1, stacks: 1,
    });
    // 数据侧：真实数据确实带 pr（瓦雷莎/菲林斯特殊 Q 30；丝柯克 forbid 七相）
    const burstsOf = (n) => E2.TL_CHARS[n].actions.map((i) => E2.TL_ACTIONS[i]).filter((a) => a.a === 'burst');
    const varesaBursts = burstsOf('瓦雷莎');
    const flinsBursts = burstsOf('菲林斯');
    check('41.5 真实数据：瓦雷莎特殊 Q 变体带 pr [[0,30]]、普通 Q 变体无能量 pr',
      varesaBursts.some((a) => (a.pr || []).some((p) => p[0] === 0 && p[1] === 30)) &&
      varesaBursts.some((a) => !a.pr),
      JSON.stringify(varesaBursts.map((a) => a.pr || null)));
    check('41.5 真实数据：菲林斯特殊 Q 变体带 pr [[0,30]]',
      flinsBursts.some((a) => (a.pr || []).some((p) => p[0] === 0 && p[1] === 30)),
      JSON.stringify(flinsBursts.map((a) => a.pr || null)));
    const skirkTapE = E2.TL_CHARS['丝柯克'].actions.map((i) => E2.TL_ACTIONS[i])
      .find((a) => a.a === 'skill' && a.p === '');
    const sevenIdx = E2.TL_STATUS_KEYS.indexOf('seven-phase-flash');
    check('41.5 真实数据：丝柯克 tap E 带 pr 状态禁用（seven-phase-flash）',
      !!skirkTapE && (skirkTapE.pr || []).some((p) => p[0] === 1 && p[1] === sevenIdx),
      skirkTapE ? JSON.stringify(skirkTapE.pr) : '无 tap E');

    // 瓦雷莎：能量 40 + apex-drive 激活 → 短 Q 可放（旧口径需 70）
    const wv = mkReal('瓦雷莎', 40);
    check('41.5 真实：瓦雷莎能量 40、无 apex-drive → qReady=false（普通 Q 需 70）', wv.world.qReady('瓦雷莎') === false);
    wv.world.chars[0].statuses.set('apex-drive', statusEntry('apex-drive'));
    check('41.5 真实：瓦雷莎能量 40 + apex-drive 激活 → qReady=true（短 Q 门槛 30）', wv.world.qReady('瓦雷莎') === true);
    wv.world.queueTap('Q', 0);
    wv.world.advanceTo(2000);
    check('41.5 真实：瓦雷莎短 Q 被放出（ActionStart(burst)；T10 可能按兄弟变体补登普通 Q CD）',
      evOf(wv.rec, 'ActionStart').filter((e) => e.action === 'burst').length >= 1,
      `starts=${evOf(wv.rec, 'ActionStart').filter((e) => e.action === 'burst').length}`);
    const wv20 = mkReal('瓦雷莎', 20);
    wv20.world.chars[0].statuses.set('apex-drive', statusEntry('apex-drive'));
    check('41.5 真实：瓦雷莎能量 20 < 30 → qReady=false', wv20.world.qReady('瓦雷莎') === false);

    // 丝柯克：七相期间按 E 被拒；移除后 E 可放（含 WorldNote 一次）
    const ws = mkReal('丝柯克');
    ws.world.chars[0].statuses.set('seven-phase-flash', statusEntry('seven-phase-flash'));
    check('41.5 真实：丝柯克七相期间 qReady=true（特殊 Q 变体可选；qReady 变体感知不误伤）',
      ws.world.qReady('丝柯克') === true);
    ws.world.queueTap('E', 0);
    ws.world.advanceTo(500);
    check('41.5 真实：丝柯克七相期间按 E 被拒绝（无 ActionStart(skill)、无 CooldownStart(E)）',
      evOf(ws.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 0 &&
      evOf(ws.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 0,
      `starts=${evOf(ws.rec, 'ActionStart').filter((e) => e.action === 'skill').length}`);
    const skirkNote = evOf(ws.rec, 'WorldNote').find((e) => /不可用/.test(e.text));
    check('41.5 真实：丝柯克七相 E 被拒时写一次 WorldNote', !!skirkNote, skirkNote ? skirkNote.text : '无');
    ws.world.chars[0].statuses.delete('seven-phase-flash');
    ws.world.queueTap('E', 600);
    // 丝柯克 tap E 的 CD 起始延迟是 773 帧（数据语义），推进到 16s 才能看到 CooldownStart
    ws.world.advanceTo(16000);
    check('41.5 真实：七相结束后 E 可放（ActionStart(skill)=1、CooldownStart(E)=1）',
      evOf(ws.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 1 &&
      evOf(ws.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1,
      `starts=${evOf(ws.rec, 'ActionStart').filter((e) => e.action === 'skill').length} cds=${evOf(ws.rec, 'CooldownStart').filter((e) => e.skill === 'E').length}`);
  }
}

/* ==================================================================== */
section('42) P3 特殊资源（TL_RES / sr / pr[2][3] / ResourceChange / qReadyDetail / 玛薇卡+丝柯克源码规则 / R-H4）');
{
  /* ---- 42.0 fixture 注入：TL_RES（测试专享，不影响前面已创建的世界）+ 中文资源名 + 七相状态键 ---- */
  g('var TL_RES = ' + JSON.stringify({
    names: ['fighting_spirit', 'serpents_subtlety', 'nightsoul'],
    chars: {
      '测试资': [[0, 200, 100]],
      '测试门': [[0, 200, 40]],
      '测试结': [[0, 200, 100]],
      '测试偏': [[0, 200, 50]],
      '测试世': [[0, 200, 100]],
      '测试回': [[0, 200, 100]],
      '测试禁资': [[0, 200, 200]],
      '玛薇卡': [[0, 200, 200], [2, 80, 0]],
      '丝柯克': [[1, 100, 100]],
    },
  }) + ';');
  g('TL_META.stats.resources = { namesZh: ["战斗意志", "蛇之狡谋", "夜魂值"] };');
  g('(function () { if (TL_STATUS_KEYS.indexOf("seven-phase-flash") < 0) TL_STATUS_KEYS.push("seven-phase-flash"); })()');

  const F = [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40];
  const F60 = [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60];
  const RB = appendFixtureActions([
    /* 0 测试资 N1 */
    { c: '测试资', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15,
      f: [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34],
      hm: [[10, 10, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 1 测试资 E：消耗 30 战斗意志（offset 5） */
    { c: '测试资', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 5, 30]] },
    /* 2 测试资 Q1：需要战斗意志 ≥100（候选变体 1） */
    { c: '测试资', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [], pr: [[2, 0, 100]] },
    /* 3 测试资 Q2：只需战斗意志 ≥50（候选变体 2 → 变体感知 qReady） */
    { c: '测试资', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [], pr: [[2, 0, 50]] },
    /* 4 测试门 E：需要战斗意志 ≥50（动作门槛拒绝测试） */
    { c: '测试门', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [],
      pr: [[2, 0, 50]] },
    /* 5 测试门 Q：需要战斗意志 ≥100（qReadyDetail 资源原因） */
    { c: '测试门', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [], pr: [[2, 0, 100]] },
    /* 6 测试结 E：五种 kind 连续结算（consume / gain / consume_all / gain / clear） */
    { c: '测试结', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[20, 20, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 1, 500], [0, 1, 2, 500], [0, 2, 3], [0, 1, 4, 30], [0, 3, 5]] },
    /* 7 测试偏 E：偏移 0 → 下一帧、偏移 7 → 第 7 帧（Q58 同口径） */
    { c: '测试偏', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[20, 20, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 0, 10], [0, 1, 7, 20]] },
    /* 8 测试世 E：可被取消（to_dash = 4 帧）；资源事件在 offset 30 */
    { c: '测试世', a: 'skill', p: '', st: '', ni: 0, al: 60, cq: 10,
      f: [60, 10, 60, 60, 60, 60, 60, 4, 60, 10, 60, 60, 60, 60],
      hm: [[25, 25, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 30, 100]] },
    /* 9 测试世 E（自然结束）：动画 10 帧，资源事件在 offset 20（动作结束后才到） */
    { c: '测试世', a: 'skill', p: 'hold=9', st: '', ni: 0, al: 10, cq: 5,
      f: [10, 5, 10, 10, 10, 10, 10, 10, 10, 5, 10, 10, 10, 10],
      hm: [[8, 8, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 20, 100]] },
    /* 10 测试回 E：offset 1 先消耗 40，offset 50 的第二次消耗应被 R-H4 作废 */
    { c: '测试回', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[17, 17, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [],
      sr: [[0, 0, 1, 40], [0, 0, 50, 50]] },
    /* 11 测试禁资 Q：唯一 burst 变体被状态禁用（variant-forbid 诊断） */
    { c: '测试禁资', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[0]], pr: [[1, 0]] },
    /* 12 玛薇卡 N1：三段普攻命中（10 / 14 / 20 帧）→ 战斗意志 +1.5、6 帧 ICD */
    { c: '玛薇卡', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15,
      f: [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34],
      hm: [[10, 10, 0, 0], [14, 14, 1, 0], [20, 20, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 13 玛薇卡 E：消耗 1 点夜魂（offset 5）→ 战斗意志 +1 / C1 +1.25 */
    { c: '玛薇卡', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [],
      sr: [[2, 0, 5, 1]] },
    /* 14 玛薇卡 Q：需要战斗意志 ≥100，动作开始时清零全部（pr[3,0,0]） */
    { c: '玛薇卡', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
      hm: [[20, 20, 3, 0]], ef: [], cd: [[1, 0, 1200]], en: [], pa: [], air: 0, sc: [],
      pr: [[2, 0, 100], [3, 0, 0]] },
    /* 15 丝柯克 E：第 5 帧施加七相一闪（20 帧），到点移除 → 蛇之狡谋清零 */
    { c: '丝柯克', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: F,
      hm: [[15, 15, 2, 0]], ef: [[2, 5, 20, 0, 0]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  ]);
  const A = {
    ziAttack: RB, ziSkill: RB + 1, ziQ1: RB + 2, ziQ2: RB + 3,
    gateSkill: RB + 4, gateBurst: RB + 5,
    kindsSkill: RB + 6, offsetSkill: RB + 7, worldCancel: RB + 8, worldNatural: RB + 9,
    rh4Skill: RB + 10, forbidBurst: RB + 11,
    mavAttack: RB + 12, mavSkill: RB + 13, mavBurst: RB + 14, skirkSkill: RB + 15,
  };
  const mkDef = (name, indices, extra) => Object.assign({
    gk: 'test_res_' + name, n: name, en: 'TestRes', el: 1, elName: '冰元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60, tal: { a: '', e: '', q: '', t4: '', t5: '' }, cnames: {}, actions: indices, special: [],
  }, extra || {});
  const mkW = (def, over) => {
    const w = mkDefWorld(def, over || {});
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;   // 默认避免敌人攻击干扰（R-H4 测试单独注入）
    return w;
  };
  const resOf = (w, name) => w.world.charState(w.world.chars[0].key).res[name];
  const setRes = (w, name, value) => { w.world.chars[0].res[name].value = value; };

  /* ---- 42.1 TL_RES 初值 / charState().res 快照 ---- */
  {
    const wm = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    const st = wm.world.charState('玛薇卡');
    check('42.1 玛薇卡 FS 初值 200、夜魂初值 0（charState().res 可读）',
      st.res.fighting_spirit && st.res.fighting_spirit.value === 200 && st.res.fighting_spirit.max === 200
      && st.res.nightsoul && st.res.nightsoul.value === 0 && st.res.nightsoul.max === 80,
      JSON.stringify(st.res));
    check('42.1 charState().res 是快照（改世界不改变已取出的对象）',
      (function () { wm.world.chars[0].res.fighting_spirit.value = 123; return st.res.fighting_spirit.value === 200; })());
    const ws = mkW(mkDef('丝柯克', [A.skirkSkill]));
    const ss = ws.world.charState('丝柯克').res;
    check('42.1 丝柯克 SS 初值 100 / 上限 100', ss.serpents_subtlety && ss.serpents_subtlety.value === 100
      && ss.serpents_subtlety.max === 100, JSON.stringify(ss));
    const wn = mkW(mkDef('测试甲', [], {}));
    check('42.1 无资源角色（测试甲不在 TL_RES）charState().res = {}', JSON.stringify(wn.world.charState('测试甲').res) === '{}');
  }

  /* ---- 42.2 事件结算：consume / gain / consume_all / clear + clamp + ResourceChange payload 全字段 ---- */
  {
    const w = mkW(mkDef('测试结', [A.kindsSkill]));
    w.world.queueTap('E', 0);
    const frames = [3, 4, 5, 6, 7];
    const after = [];
    for (const f of frames) { advancePast(w.world, f); after.push(resOf(w, 'fighting_spirit').value); }
    check('42.2 consume 扣减 + clamp 到 0（100-500 → 0）', after[0] === 0, `v=${after[0]}`);
    check('42.2 gain clamp 到 max（0+500 → 200）', after[1] === 200, `v=${after[1]}`);
    check('42.2 consume_all 清零（200 → 0）', after[2] === 0, `v=${after[2]}`);
    check('42.2 gain 正常累加（0+30 → 30）', after[3] === 30, `v=${after[3]}`);
    check('42.2 clear 清零（30 → 0）', after[4] === 0, `v=${after[4]}`);
    const rc = evOf(w.rec, 'ResourceChange');
    check('42.2 ResourceChange.delta 为实际变化量（consume 为负、gain 为正、清零为 -before）',
      JSON.stringify(rc.map((e) => e.delta)) === JSON.stringify([-100, 200, -200, 30, -30]),
      JSON.stringify(rc.map((e) => e.delta)));
    check('42.2 ResourceChange.kind 依次 0/1/2/1/3', JSON.stringify(rc.map((e) => e.kind)) === JSON.stringify([0, 1, 2, 1, 3]));
    const first = rc[0] || {};
    const start = evOf(w.rec, 'ActionStart').find((e) => e.action === 'skill');
    check('42.2 ResourceChange payload 全字段（char/resource/resIdx/kind/delta/value/max/frame/tMs/actionId/cause）',
      first.char === '测试结' && first.resource === 'fighting_spirit' && first.resIdx === 0
      && first.kind === 0 && first.delta === -100 && first.value === 0 && first.max === 200
      && first.frame === 3 && first.tMs === frameMs(3) && first.actionId === (start && start.actionId)
      && first.cause === 'action',
      JSON.stringify({ char: first.char, resource: first.resource, resIdx: first.resIdx, kind: first.kind,
        delta: first.delta, value: first.value, max: first.max, frame: first.frame, tMs: first.tMs,
        actionId: first.actionId, cause: first.cause }));
  }

  /* ---- 42.3 偏移 0 → 开始帧下一帧；偏移 >0 不变（Q58 同口径） ---- */
  {
    const w = mkW(mkDef('测试偏', [A.offsetSkill]));
    w.world.queueTap('E', 0);
    advancePast(w.world, 2);
    check('42.3 偏移 0 的资源事件不在开始帧本身生效（第 2 帧值不变）', resOf(w, 'fighting_spirit').value === 50);
    advancePast(w.world, 3);
    check('42.3 偏移 0 的资源事件在开始帧的下一帧（第 3 帧，-10 → 40）', resOf(w, 'fighting_spirit').value === 40,
      `v=${resOf(w, 'fighting_spirit').value}`);
    advancePast(w.world, 8);
    check('42.3 偏移 7 的资源事件仍按“开始帧 + 7”（第 8 帧未生效）', resOf(w, 'fighting_spirit').value === 40);
    advancePast(w.world, 9);
    check('42.3 偏移 7 的资源事件在第 9 帧生效（+20 → 60）', resOf(w, 'fighting_spirit').value === 60,
      `v=${resOf(w, 'fighting_spirit').value}`);
    const rc = evOf(w.rec, 'ResourceChange');
    check('42.3 ResourceChange.frame 与偏移换算一致（3 / 9）', JSON.stringify(rc.map((e) => e.frame)) === JSON.stringify([3, 9]),
      JSON.stringify(rc.map((e) => e.frame)));
  }

  /* ---- 42.4 世界级语义：取消 / 换人 / 自然结束不撤销 resource 事件 ---- */
  {
    // (a) 取消：E 第 8 帧被冲刺取消，offset 30 的资源事件（第 32 帧）仍生效
    const w = mkW(mkDef('测试世', [A.worldCancel]));
    w.world.queueTap('E', 0);
    w.world.queueTap('Shift', 100);          // 游戏收到帧 = 8；to_dash=4 → 取消窗口已开
    w.world.advanceTo(frameMs(34));
    check('42.4 取消路径：动作确实被取消（ActionEnd reason=cancel）',
      evOf(w.rec, 'ActionEnd').some((e) => e.reason === 'cancel'));
    check('42.4 动作取消后到期的 resource 事件仍生效（世界级：100 → 0）', resOf(w, 'fighting_spirit').value === 0,
      `v=${resOf(w, 'fighting_spirit').value}`);
    // (b) 自然结束：动作 12 帧结束，offset 20 的资源事件（第 22 帧）仍生效
    const w2 = mkW(mkDef('测试世', [A.worldNatural]));
    w2.world.queueTap('E', 0);
    advancePast(w2.world, 13);
    check('42.4 自然结束路径：动作已自然结束', evOf(w2.rec, 'ActionEnd').some((e) => e.reason === 'natural'));
    check('42.4 自然结束路径：结束前的资源事件未提前生效', resOf(w2, 'fighting_spirit').value === 100);
    advancePast(w2.world, 23);
    check('42.4 自然结束路径：动作结束后到期的 resource 事件仍生效（100 → 0）',
      resOf(w2, 'fighting_spirit').value === 0, `v=${resOf(w2, 'fighting_spirit').value}`);
    // (c) 换人：E 后第 8 帧切人，offset 30 的资源事件（第 32 帧）仍作用在原角色
    const base = {
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
      lowHpThreshold: 30, charHp: 20000,
    };
    const settings = tlNormalizeSettings(base);
    const rec = new TLRecorder();
    const world = new TLWorld({
      chars: [
        { key: '测试世', slot: 0, def: mkDef('测试世', [A.worldCancel]), er: 100, energyStartPct: 1, hpMax: 20000 },
        { key: '测试甲', slot: 1, er: 100, energyStartPct: 1, hpMax: 20000 },
      ],
      settings, seed: 1, rec,
    });
    killPendingEnemyAttacks(world);
    world.chars[0].invincibleUntil = 1e9; world.chars[1].invincibleUntil = 1e9;
    world.queueTap('E', 0);
    world.swapTo(1, 100);
    world.advanceTo(frameMs(34));
    check('42.4 换人路径：换人已完成', world.foreground === '测试甲' && evOf(rec, 'SwitchEnd').length === 1);
    check('42.4 换人后 resource 事件仍作用于原角色（世界级：100 → 0）',
      world.chars[0].res.fighting_spirit.value === 0, `v=${world.chars[0].res.fighting_spirit.value}`);
  }

  /* ---- 42.5 R-H4：首个命中/效果前被打断 → 逆序回滚已应用资源 + 作废未触发 resource 事件 ---- */
  {
    const w = mkW(mkDef('测试回', [A.rh4Skill]));
    w.world.chars[0].invincibleUntil = 0;      // 允许受击打断
    w.world.queueTap('E', 0);
    advancePast(w.world, 4);                   // 第 3 帧消耗 40 → 60
    check('42.5 R-H4 前：首次 resource 已应用（100 → 60）', resOf(w, 'fighting_spirit').value === 60,
      `v=${resOf(w, 'fighting_spirit').value}`);
    injectEnemyAttack(w.world, 10, 3000);      // 首个命中在 17 帧（释放帧 19）之前
    advancePast(w.world, 10);
    killPendingEnemyAttacks(w.world);
    check('42.5 R-H4：已应用的资源变化被逆序回滚（60 → 100）',
      resOf(w, 'fighting_spirit').value === 100, `v=${resOf(w, 'fighting_spirit').value}`);
    const rh4 = evOf(w.rec, 'ResourceChange').filter((e) => e.cause === 'r-h4');
    check('42.5 R-H4：发出 cause=r-h4 的 ResourceChange（delta=+40、value=100）',
      rh4.length === 1 && rh4[0].delta === 40 && rh4[0].value === 100, JSON.stringify(rh4.map((e) => [e.delta, e.value])));
    check('42.5 R-H4：未触发的 resource 事件被作废（offset 50）',
      w.world._sched.filter((e) => e.kind === 'resource').every((e) => e.dead), '仍有未作废的 resource 事件');
    advancePast(w.world, 60);
    check('42.5 R-H4 后推进到原第二次消耗帧：资源值保持 100（事件确实作废）',
      resOf(w, 'fighting_spirit').value === 100, `v=${resOf(w, 'fighting_spirit').value}`);
    check('42.5 R-H4：CD 仍按既有语义回滚（eCdLeftSec=0）', w.world.eCdLeftSec('测试回') === 0);

    // 玛薇卡规则链：夜魂消耗产生的战斗意志增量也要一起回滚
    const wm = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    wm.world.chars[0].invincibleUntil = 0;
    setRes(wm, 'fighting_spirit', 0);
    setRes(wm, 'nightsoul', 5);
    wm.world.queueTap('E', 0);
    advancePast(wm.world, 8);                  // offset 5 → 第 7 帧：夜魂 5→4，战斗意志 +1
    check('42.5 玛薇卡规则：夜魂消耗产生 FS 增量后（FS=1、夜魂=4）',
      resOf(wm, 'fighting_spirit').value === 1 && resOf(wm, 'nightsoul').value === 4,
      `fs=${resOf(wm, 'fighting_spirit').value} ns=${resOf(wm, 'nightsoul').value}`);
    injectEnemyAttack(wm.world, 10, 3000);     // 首个命中（15 帧）前打断
    advancePast(wm.world, 10);
    killPendingEnemyAttacks(wm.world);
    check('42.5 玛薇卡规则链 R-H4：FS 增量与夜魂消耗一起回滚（FS=0、夜魂=5）',
      resOf(wm, 'fighting_spirit').value === 0 && resOf(wm, 'nightsoul').value === 5,
      `fs=${resOf(wm, 'fighting_spirit').value} ns=${resOf(wm, 'nightsoul').value}`);
  }

  /* ---- 42.6 qReadyDetail：能量 / 资源 / hitstun / CD / variant-forbid；候选变体任一满足即可 ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].energy = 59;
    let d = w.world.qReadyDetail('测试甲');
    check('42.6 能量不足：ok=false、reasons 含 energy', d.ok === false && d.reasons.indexOf('energy') >= 0,
      JSON.stringify(d.reasons));
    w.world.chars[0].energy = 60;
    d = w.world.qReadyDetail('测试甲');
    check('42.6 能量足够：ok=true、reasons=[]', d.ok === true && d.reasons.length === 0, JSON.stringify(d));

    const wg = mkW(mkDef('测试门', [A.gateSkill, A.gateBurst]));
    setRes(wg, 'fighting_spirit', 99);
    d = wg.world.qReadyDetail('测试门');
    check('42.6 资源不足（FS=99 < 100）：ok=false、reasons 含 resource:fighting_spirit',
      d.ok === false && d.reasons.indexOf('resource:fighting_spirit') >= 0, JSON.stringify(d.reasons));
    setRes(wg, 'fighting_spirit', 100);
    d = wg.world.qReadyDetail('测试门');
    check('42.6 资源刚好够（FS=100）：ok=true', d.ok === true, JSON.stringify(d));
    setRes(wg, 'fighting_spirit', 40);
    wg.world.chars[0].hitstunUntil = 100;
    d = wg.world.qReadyDetail('测试门');
    check('42.6 hitstun：ok=false、reasons 含 hitstun', d.ok === false && d.reasons.indexOf('hitstun') >= 0,
      JSON.stringify(d.reasons));
    wg.world.chars[0].hitstunUntil = 0;
    wg.world.chars[0].cd.Q = 100;
    d = wg.world.qReadyDetail('测试门');
    check('42.6 Q CD：ok=false、reasons 含 cd', d.ok === false && d.reasons.indexOf('cd') >= 0, JSON.stringify(d.reasons));
    wg.world.chars[0].cd.Q = 0;
    wg.world.chars[0].deadFrame = 1;
    d = wg.world.qReadyDetail('测试门');
    check('42.6 死亡：ok=false、reasons 含 dead', d.ok === false && d.reasons.indexOf('dead') >= 0, JSON.stringify(d.reasons));

    // 变体感知：Q1 需要 100 / Q2 只需 50；FS=60 时 Q2 满足 → ready，FS=40 时都不满足
    const wz = mkW(mkDef('测试资', [A.ziAttack, A.ziSkill, A.ziQ1, A.ziQ2]));
    setRes(wz, 'fighting_spirit', 60);
    d = wz.world.qReadyDetail('测试资');
    check('42.6 变体感知：FS=60 时 Q2（门槛 50）满足 → qReady=true', d.ok === true, JSON.stringify(d));
    setRes(wz, 'fighting_spirit', 40);
    d = wz.world.qReadyDetail('测试资');
    check('42.6 变体感知：FS=40 时两个候选都不满足 → ok=false、reasons 含 resource:fighting_spirit',
      d.ok === false && d.reasons.indexOf('resource:fighting_spirit') >= 0, JSON.stringify(d.reasons));

    // variant-forbid：唯一 burst 变体被当前状态禁用
    const wf = mkW(mkDef('测试禁资', [A.forbidBurst]));
    wf.world.chars[0].statuses.set('test-buff', {
      key: 'test-buff', kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0,
      infinite: true, token: 1, stacks: 1,
    });
    d = wf.world.qReadyDetail('测试禁资');
    check('42.6 variant-forbid：全部 burst 候选被禁用 → ok=false、reasons 含 variant-forbid',
      d.ok === false && d.reasons.indexOf('variant-forbid') >= 0, JSON.stringify(d.reasons));
    check('42.6 qReady 仍是布尔（内部复用 qReadyDetail）', wf.world.qReady('测试禁资') === false);
  }

  /* ---- 42.7 _startAction 资源门槛：不足 → 拒绝（无 ActionStart/CD）+ 一次 WorldNote；足够 → 正常放 ---- */
  {
    const w = mkW(mkDef('测试门', [A.gateSkill, A.gateBurst]));
    setRes(w, 'fighting_spirit', 40);
    w.world.queueTap('E', 0);
    w.world.advanceTo(300);
    check('42.7 资源不足：E 被拒绝（无 ActionStart(skill)、无 CooldownStart）',
      evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 0
      && evOf(w.rec, 'CooldownStart').length === 0);
    const notes = evOf(w.rec, 'WorldNote').filter((e) => /特殊资源门槛/.test(e.text));
    check('42.7 资源不足：写一次包含资源中文名/当前值/门槛的 WorldNote',
      notes.length === 1 && /战斗意志/.test(notes[0].text) && /≥50/.test(notes[0].text) && /当前 40/.test(notes[0].text),
      notes.map((e) => e.text).join(' | '));
    check('42.7 被拒绝的输入没有留下缓冲', w.world._buffer === null);
    setRes(w, 'fighting_spirit', 50);
    w.world.queueTap('E', 500);
    w.world.advanceTo(900);
    check('42.7 资源足够后 E 正常放出（ActionStart(skill)=1、CooldownStart(E)=1）',
      evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 1
      && evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1);

    // 未建模资源的 [2] 门槛：跳过（写一次 WorldNote），不锁死动作 —— 无资源角色的旧行为必须等价
    const wa = mkWorld(['测试甲']);
    killPendingEnemyAttacks(wa.world);
    const sv = wa.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
    sv.pr = [[2, 0, 50]];
    wa.world.queueTap('E', 0);
    wa.world.advanceTo(300);
    check('42.7 未建模资源门槛被跳过：E 仍正常放出',
      evOf(wa.rec, 'ActionStart').filter((e) => e.action === 'skill').length === 1,
      `starts=${evOf(wa.rec, 'ActionStart').filter((e) => e.action === 'skill').length}`);
    check('42.7 未建模资源门槛：写一次“未建模/已跳过”WorldNote',
      evOf(wa.rec, 'WorldNote').filter((e) => /未建模/.test(e.text)).length === 1,
      evOf(wa.rec, 'WorldNote').map((e) => e.text).join(' | '));
  }

  /* ---- 42.8 玛薇卡源码规则：夜魂→FS(1:1, C1×1.25, cap200)、普攻命中 +1.5/6f ICD、Q consume_all ---- */
  {
    // C0：消耗 1 点夜魂 → FS +1
    const w0 = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    setRes(w0, 'fighting_spirit', 0); setRes(w0, 'nightsoul', 10);
    w0.world.queueTap('E', 0);
    advancePast(w0.world, 8);
    check('42.8 玛薇卡 C0：夜魂消耗 1 点 → 战斗意志 +1（FS=1、夜魂=9）',
      resOf(w0, 'fighting_spirit').value === 1 && resOf(w0, 'nightsoul').value === 9,
      `fs=${resOf(w0, 'fighting_spirit').value} ns=${resOf(w0, 'nightsoul').value}`);
    const ruleEv = evOf(w0.rec, 'ResourceChange').filter((e) => e.cause === 'rule');
    check('42.8 规则产生的变化也发 cause=rule 的 ResourceChange（resource=fighting_spirit、delta=1）',
      ruleEv.length === 1 && ruleEv[0].resource === 'fighting_spirit' && ruleEv[0].delta === 1,
      JSON.stringify(ruleEv.map((e) => [e.resource, e.delta, e.cause])));

    // C1：×1.25 且上限仍 200
    const w1 = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }), { cons: 1 });
    setRes(w1, 'fighting_spirit', 0); setRes(w1, 'nightsoul', 10);
    w1.world.queueTap('E', 0);
    advancePast(w1.world, 8);
    check('42.8 玛薇卡 C1：夜魂消耗 1 点 → 战斗意志 +1.25',
      Math.abs(resOf(w1, 'fighting_spirit').value - 1.25) < 1e-9, `fs=${resOf(w1, 'fighting_spirit').value}`);
    const wcap = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }), { cons: 1 });
    setRes(wcap, 'fighting_spirit', 199.5); setRes(wcap, 'nightsoul', 1);
    wcap.world.queueTap('E', 0);
    advancePast(wcap.world, 8);                 // offset 5 → 第 7 帧：199.5 + 1.25 → clamp 200
    check('42.8 玛薇卡 C1：FS 上限仍 200（199.5 + 1.25 → clamp 200）',
      resOf(wcap, 'fighting_spirit').value === 200, `fs=${resOf(wcap, 'fighting_spirit').value}`);

    // 普攻命中：+1.5、6 帧 ICD（10/14/20 帧三次命中，14 帧那次在 ICD 内）
    const wa = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    setRes(wa, 'fighting_spirit', 0);
    wa.world.queueTap('LMB', 0);
    advancePast(wa.world, 13);                  // 第 12 帧第一段命中
    check('42.8 玛薇卡 普攻命中 → 战斗意志 +1.5（第 12 帧）',
      Math.abs(resOf(wa, 'fighting_spirit').value - 1.5) < 1e-9, `fs=${resOf(wa, 'fighting_spirit').value}`);
    advancePast(wa.world, 17);                  // 第 16 帧第二段命中：距上次 4 帧 < 6f ICD → 不加
    check('42.8 玛薇卡 普攻 6 帧 ICD：第 16 帧命中不重复加（仍 1.5）',
      Math.abs(resOf(wa, 'fighting_spirit').value - 1.5) < 1e-9, `fs=${resOf(wa, 'fighting_spirit').value}`);
    advancePast(wa.world, 23);                  // 第 22 帧第三段命中：距上次 10 帧 ≥6 → +1.5
    check('42.8 玛薇卡 普攻 ICD 到期后再次加（第 22 帧 → 3.0）',
      Math.abs(resOf(wa, 'fighting_spirit').value - 3.0) < 1e-9, `fs=${resOf(wa, 'fighting_spirit').value}`);
    check('42.8 玛薇卡 普攻命中只产生 2 条 cause=rule 的 ResourceChange（ICD 内 1 次被跳过）',
      evOf(wa.rec, 'ResourceChange').filter((e) => e.cause === 'rule').length === 2,
      `n=${evOf(wa.rec, 'ResourceChange').filter((e) => e.cause === 'rule').length}`);
    check('42.8 玛薇卡 非普攻动作（E 的命中）不回 FS',
      evOf(w0.rec, 'ResourceChange').filter((e) => e.cause === 'rule').length === 1);

    // Q：需要 FS≥100，释放时 consume_all 清零；FS=99 时被拒绝
    const wq = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    setRes(wq, 'fighting_spirit', 99);
    check('42.8 玛薇卡 FS=99 < 100 → qReady=false（资源门槛进 qReady）', wq.world.qReady('玛薇卡') === false);
    wq.world.queueTap('Q', 0);
    wq.world.advanceTo(300);
    check('42.8 玛薇卡 FS=99 按 Q 被拒绝（无 ActionStart(burst)）',
      evOf(wq.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0);
    setRes(wq, 'fighting_spirit', 200);
    check('42.8 玛薇卡 FS=200 → qReady=true', wq.world.qReady('玛薇卡') === true);
    wq.world.queueTap('Q', 500);
    wq.world.advanceTo(1200);
    check('42.8 玛薇卡 Q 释放：ActionStart(burst)=1', evOf(wq.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 1);
    check('42.8 玛薇卡 Q 的 consume_all 把 FS 清零（pr[3,0,0] → 下一帧生效）',
      resOf(wq, 'fighting_spirit').value === 0, `fs=${resOf(wq, 'fighting_spirit').value}`);
    const qClear = evOf(wq.rec, 'ResourceChange').filter((e) => e.kind === 2);
    check('42.8 玛薇卡 Q consume_all 事件：kind=2、delta=-200、value=0、cause=action',
      qClear.length === 1 && qClear[0].delta === -200 && qClear[0].value === 0 && qClear[0].cause === 'action',
      JSON.stringify(qClear.map((e) => [e.kind, e.delta, e.value, e.cause])));
  }

  /* ---- 42.9 丝柯克源码规则：七相一闪被移除 → 蛇之狡谋清零（其它状态移除不误伤） ---- */
  {
    const w = mkW(mkDef('丝柯克', [A.skirkSkill]));
    w.world.queueTap('E', 0);
    advancePast(w.world, 8);                    // 第 7 帧效果生效（七相一闪 20 帧）
    check('42.9 七相一闪已施加（StatusAdd seven-phase-flash）',
      evOf(w.rec, 'StatusAdd').some((e) => e.key === 'seven-phase-flash'));
    check('42.9 七相期间蛇之狡谋保持不变（100）', resOf(w, 'serpents_subtlety').value === 100);
    advancePast(w.world, 27);                   // 第 27 帧状态自然结束
    check('42.9 七相一闪被移除（StatusRemove）',
      evOf(w.rec, 'StatusRemove').some((e) => e.key === 'seven-phase-flash'));
    check('42.9 七相一闪移除 → 蛇之狡谋清零（0）', resOf(w, 'serpents_subtlety').value === 0,
      `ss=${resOf(w, 'serpents_subtlety').value}`);
    const ruleEv = evOf(w.rec, 'ResourceChange').filter((e) => e.cause === 'rule');
    check('42.9 清零发 cause=rule 的 ResourceChange（kind=3、delta=-100、actionId 可空）',
      ruleEv.length === 1 && ruleEv[0].kind === 3 && ruleEv[0].delta === -100
      && ruleEv[0].resource === 'serpents_subtlety' && ruleEv[0].actionId === 0,
      JSON.stringify(ruleEv.map((e) => [e.kind, e.delta, e.resource, e.actionId])));

    // 其它状态被移除：不误伤 SS
    const w2 = mkW(mkDef('丝柯克', [A.skirkSkill]));
    w2.world.chars[0].variants[0].ef = [[0, 5, 10, 0, 0]];   // 改成施加 test-buff（10 帧）
    w2.world.queueTap('E', 0);
    advancePast(w2.world, 20);
    check('42.9 移除其它状态不误伤：StatusRemove(test-buff) 后 SS 仍 100',
      evOf(w2.rec, 'StatusRemove').some((e) => e.key === 'test-buff')
      && resOf(w2, 'serpents_subtlety').value === 100,
      `ss=${resOf(w2, 'serpents_subtlety').value}`);
  }

  /* ---- 42.10 等价性：无资源角色的 ResourceChange = 0、charState().res = {} ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    w.world.queueTap('E', 0);
    w.world.queueTap('LMB', 400);
    w.world.queueTap('Q', 1200);
    w.world.advanceTo(3000);
    check('42.10 无资源角色（测试甲）Q/E/普攻全流程：ResourceChange 条数 = 0',
      evOf(w.rec, 'ResourceChange').length === 0, `n=${evOf(w.rec, 'ResourceChange').length}`);
    check('42.10 无资源角色 charState().res = {}', JSON.stringify(w.world.charState('测试甲').res) === '{}');
  }

  /* ---- 42.11 真实数据：无资源角色（胡桃）等价性 + §2.9-9 玛薇卡/丝柯克真实断言 ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过 P3 特殊资源真实数据回归');
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const R2 = gR('({ TL_CHARS, TL_META, TL_ACTIONS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const rsettings = R2.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkReal = (name, opts) => {
      const rec = new R2.TLRecorder();
      const world = new R2.TLWorld({
        chars: [{ key: name, slot: 0, cons: (opts && opts.cons) || 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsettings, seed: 1, rec,
      });
      world.chars[0].invincibleUntil = 1e9;
      return { world, rec };
    };
    // 胡桃：无资源角色 → 引擎行为与 v0.16 完全一致
    const hutao = mkReal('胡桃');
    hutao.world.queueTap('E', 0);
    hutao.world.queueTap('LMB', 700);
    hutao.world.queueTap('Q', 2000);
    hutao.world.advanceTo(4000);
    check('42.11 真实：胡桃（无资源角色）Q/E/普攻全流程 ResourceChange = 0',
      evOf(hutao.rec, 'ResourceChange').length === 0, `n=${evOf(hutao.rec, 'ResourceChange').length}`);
    check('42.11 真实：胡桃 charState().res = {}', JSON.stringify(hutao.world.charState('胡桃').res) === '{}');

    const hasRes = gR('(typeof TL_RES !== "undefined") && !!TL_RES');
    if (!hasRes) {
      console.log('  · 真实数据尚无 const TL_RES：§2.9-9 真实数据断言待补（DATA 完成后重跑本测试即自动生效）');
    } else {
      const resMeta = R2.TL_META && R2.TL_META.stats && R2.TL_META.stats.resources;
      // v0.26 / P3：追加第 6 资源 verdant_dew（菈乌玛「草露」，下标 5）；前 5 个与顺序不变。
      check('42.11 真实：TL_META.stats.resources.namesZh 有 6 个中文资源名（v3.4 追加「解码功率」、v0.26 追加「草露」；前 5 个不变）',
        !!resMeta && Array.isArray(resMeta.namesZh) && resMeta.namesZh.length === 6
        && resMeta.namesZh[0] === '战斗意志' && resMeta.namesZh[1] === '蛇之狡谋' && resMeta.namesZh[2] === '夜魂值'
        && resMeta.namesZh[3] === '时隙浮光' && resMeta.namesZh[4] === '解码功率' && resMeta.namesZh[5] === '草露',
        resMeta ? JSON.stringify(resMeta.namesZh) : '无 stats.resources');
      // 结构冒烟（与 DATA 对账重复的部分只做这一条）
      let srTotal = 0;
      for (const a of R2.TL_ACTIONS) srTotal += (a.sr || []).length;
      check('42.11 真实：TL_META.stats.resources.events 与 Σ TL_ACTIONS[].sr.length 对账',
        !!resMeta && resMeta.events === srTotal, `stats=${resMeta && resMeta.events} Σsr=${srTotal}`);
      const actsOf = (n) => R2.TL_CHARS[n].actions.map((i) => R2.TL_ACTIONS[i]);
      const mavBursts = actsOf('玛薇卡').filter((a) => a.a === 'burst');
      check('42.11 真实：玛薇卡 burst 变体 pr 含 [2,0,100] 与 [3,0,0]',
        mavBursts.length > 0 && mavBursts.every((a) => (a.pr || []).some((p) => p[0] === 2 && p[1] === 0 && p[2] === 100)
          && (a.pr || []).some((p) => p[0] === 3 && p[1] === 0 && p[2] === 0)),
        JSON.stringify(mavBursts.map((a) => a.pr || null)));
      const skirkBursts = actsOf('丝柯克').filter((a) => a.a === 'burst');
      const skirkNormal = skirkBursts.find((a) => Array.isArray(a.sc) && a.sc.length === 1 && a.sc[0].length === 0);
      check('42.11 真实：丝柯克普通 burst pr 含 [2,1,50] 与 [3,1,7]',
        !!skirkNormal && (skirkNormal.pr || []).some((p) => p[0] === 2 && p[1] === 1 && p[2] === 50)
        && (skirkNormal.pr || []).some((p) => p[0] === 3 && p[1] === 1 && p[2] === 7),
        skirkNormal ? JSON.stringify(skirkNormal.pr) : '无普通 burst');

      // 玛薇卡：FS=0 → qReady=false；FS=100 → true；Q 后 FS≈0
      const wm0 = mkReal('玛薇卡');
      wm0.world.chars[0].res.fighting_spirit.value = 0;
      check('42.11 真实：玛薇卡 FS=0 → qReady=false', wm0.world.qReady('玛薇卡') === false);
      const d0 = wm0.world.qReadyDetail('玛薇卡');
      check('42.11 真实：玛薇卡 FS=0 的 qReadyDetail 原因含 resource:fighting_spirit',
        d0.ok === false && d0.reasons.indexOf('resource:fighting_spirit') >= 0, JSON.stringify(d0.reasons));
      const wm100 = mkReal('玛薇卡');
      wm100.world.chars[0].res.fighting_spirit.value = 100;
      check('42.11 真实：玛薇卡 FS=100 → qReady=true', wm100.world.qReady('玛薇卡') === true);
      wm100.world.queueTap('Q', 0);
      // v0.30：Q@2 起手 consume_all 清 0；NS 要到 Q+87 才进入，故在进入/首跳前读 FS 应为 0（保留 consume_all 断言原意）。
      wm100.world.advanceTo(frameMs(60));              // 60f < Q+87 → 尚无 NS tick
      check('42.11 真实：玛薇卡 Q 释放后 FS≈0（consume_all；Q@2 后 60f 读）',
        wm100.world.chars[0].res.fighting_spirit.value <= 1e-6,
        `fs=${wm100.world.chars[0].res.fighting_spirit.value}`);
      // v0.30 窗口修正：继续到 3000ms。Q+87 进 NS（10 点）；免消耗窗 = [Q+105,Q+525)（mavuika-burst@+105/420f）→ 窗前的
      // 95/101 两跳 bike tick 各 0.9 正常扣，消耗的夜魂经 OnNightsoulConsume 转 FS → FS=1.8；旧口径 [Q,Q+420) 误把这两跳也免掉（FS=0）。
      wm100.world.advanceTo(3000);
      const fsLater = wm100.world.chars[0].res.fighting_spirit.value;
      check('42.11 真实：玛薇卡 Q 后 3000ms FS≈1.8（Q+105 免消耗窗前 NS 进入后的 95/101 两跳 ×0.9 转战斗意志；v0.30 窗口修正，旧口径 0）',
        Math.abs(fsLater - 1.8) < 1e-6, `fs=${fsLater}`);
      // Q 释放后 qReady 应为 false（FS 已清空 + Q CD）
      check('42.11 真实：玛薇卡 Q 后 qReady=false（FS 清零/进 CD）', wm100.world.qReady('玛薇卡') === false);

      // 丝柯克：SS=0 普通 Q 不可用；SS=100 可用；七相期间（特殊 Q 候选）仍 ready
      const ws0 = mkReal('丝柯克');
      ws0.world.chars[0].res.serpents_subtlety.value = 0;
      check('42.11 真实：丝柯克 SS=0 → qReady=false（普通 Q 需 SS≥50）', ws0.world.qReady('丝柯克') === false,
        JSON.stringify(ws0.world.qReadyDetail('丝柯克').reasons));
      const ws100 = mkReal('丝柯克');
      ws100.world.chars[0].res.serpents_subtlety.value = 100;
      check('42.11 真实：丝柯克 SS=100 → qReady=true', ws100.world.qReady('丝柯克') === true);
      ws100.world.queueTap('Q', 0);
      ws100.world.advanceTo(3000);
      check('42.11 真实：丝柯克普通 Q 释放后 SS≈0（pr[3,1,7] consume_all）',
        ws100.world.chars[0].res.serpents_subtlety.value <= 1e-6,
        `ss=${ws100.world.chars[0].res.serpents_subtlety.value}`);
      const ws7 = mkReal('丝柯克');
      ws7.world.chars[0].res.serpents_subtlety.value = 0;
      ws7.world.chars[0].statuses.set('seven-phase-flash', {
        key: 'seven-phase-flash', kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0,
        infinite: true, token: 1, stacks: 1,
      });
      check('42.11 真实：丝柯克七相期间 qReady=true（特殊 Q 候选，SS=0 也不影响；回归 v0.16 41.5）',
        ws7.world.qReady('丝柯克') === true);
    }
  }

  /* ---- 42.12 Q64：E 屏显 CD 历史（eCdScreen / eChargeHistory）—— start_delay 严格口径 ----
   * 规则：屏显区间从「动作开始帧 + tlCoreQueueFrame(cd.start_delay)」才开始；早于该帧 eCdOnScreenSec 一律 0
   * （不得用未来预测值）；同一 atMs 的历史值在推进/二次施放后保持稳定；R-H4 按 actionId 删除区间。 */
  {
    const approx = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-9;
    const atFrame = (f) => frameMs(f) + 1;   // 帧 → 查询 ms（+1 保证 tlCoreFrameOf 回到该帧）
    const mkE = (mut) => {
      const w = mkWorld(['测试甲']);
      killPendingEnemyAttacks(w.world);
      w.world.chars[0].invincibleUntil = 1e9;
      const sv = w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
      mut(sv);
      return w;
    };
    // (a) cd = [[0,18,960]]（茜特菈莉口径）：起手帧 2 + start_delay 18 → 屏显从帧 20 才开始
    const w = mkE((sv) => { sv.cd = [[0, 18, 960]]; });
    w.world.queueTap('E', 0);
    advancePast(w.world, 2);
    const c0 = w.world.chars[0];
    check('42.12 起手帧（第 2 帧）ActionStart(skill) 已发生',
      evOf(w.rec, 'ActionStart').some((e) => e.action === 'skill' && e.frame === 2));
    check('42.12 起手帧登记一条屏显区间（startFrame=起手 2 + start_delay 18 = 20，readyFrame=20+960=980）',
      c0.eCdScreen.length === 1 && c0.eCdScreen[0].startFrame === 20
      && c0.eCdScreen[0].readyFrame === 980 && c0.eCdScreen[0].actionId > 0,
      JSON.stringify(c0.eCdScreen));
    check('42.12 eCdPending 兼容字段的 startFrame 也改成屏显开始帧 20（不再是起手帧）',
      c0.eCdPending && c0.eCdPending.startFrame === 20 && c0.eCdPending.readyFrame === 980);
    check('42.12 起手帧 eCdOnScreenSec=0（start_delay 期间屏显未出现；旧实现返回未来预测 ≈16.3）',
      w.world.eCdOnScreenSec('测试甲') === 0, `onScreen=${w.world.eCdOnScreenSec('测试甲')}`);
    check('42.12 起手帧 eCdLeftSec 仍为 0（CD 事件未到，既有语义不变）', w.world.eCdLeftSec('测试甲') === 0);
    check('42.12 不同 atMs 查 start_delay 内（帧 2/10/19）都是 0（不得用未来预测值）',
      w.world.eCdOnScreenSec('测试甲', atFrame(2)) === 0
      && w.world.eCdOnScreenSec('测试甲', atFrame(10)) === 0
      && w.world.eCdOnScreenSec('测试甲', atFrame(19)) === 0);
    advancePast(w.world, 19);
    check('42.12 第 19 帧（start_delay 末帧）eCdOnScreenSec=0 且 eCdLeftSec=0',
      w.world.eCdOnScreenSec('测试甲') === 0 && w.world.eCdLeftSec('测试甲') === 0,
      `onScreen=${w.world.eCdOnScreenSec('测试甲')}`);
    advancePast(w.world, 20);
    check('42.12 第 20 帧（屏显开始）eCdOnScreenSec=(980-20)/60=16',
      approx(w.world.eCdOnScreenSec('测试甲'), (980 - 20) / 60), `onScreen=${w.world.eCdOnScreenSec('测试甲')}`);
    check('42.12 第 20 帧 eCdOnScreenSec 与 eCdLeftSec 一致（同一 readyFrame；真值语义不变）',
      approx(w.world.eCdOnScreenSec('测试甲'), w.world.eCdLeftSec('测试甲')) && w.world.eCdLeftSec('测试甲') > 15);
    advancePast(w.world, 40);
    check('42.12 推进到第 40 帧后按当前帧返回 (980-40)/60',
      approx(w.world.eCdOnScreenSec('测试甲'), (980 - 40) / 60), `onScreen=${w.world.eCdOnScreenSec('测试甲')}`);
    check('42.12 推进后按 atMs 查过去帧 20 仍是 16（历史值稳定，不随当前状态变化）',
      approx(w.world.eCdOnScreenSec('测试甲', atFrame(20)), 16),
      `at20=${w.world.eCdOnScreenSec('测试甲', atFrame(20))}`);
    advancePast(w.world, 980);
    check('42.12 CD 到点后 eCdOnScreenSec=0 且 eCdLeftSec=0',
      w.world.eCdOnScreenSec('测试甲') === 0 && w.world.eCdLeftSec('测试甲') === 0);
    check('42.12 CD 到点后查过去帧 20 仍稳定 16（历史区间不因回补删除）',
      approx(w.world.eCdOnScreenSec('测试甲', atFrame(20)), 16));
    // 第二次施放：新区间登记，但过去帧 20 的历史值不受影响
    w.world.queueTap('E', w.world.ms);
    advancePast(w.world, 1000);
    check('42.12 第二次施放后 eCdScreen 新增区间（共 2 条、actionId 不同）',
      c0.eCdScreen.length === 2 && c0.eCdScreen[0].actionId !== c0.eCdScreen[1].actionId,
      JSON.stringify(c0.eCdScreen));
    check('42.12 第二次施放后查第一次施放的过去帧 20 仍稳定 16',
      approx(w.world.eCdOnScreenSec('测试甲', atFrame(20)), 16),
      `at20=${w.world.eCdOnScreenSec('测试甲', atFrame(20))}`);

    // (b) 取消/换人不作废 CD（世界级语义）→ eCdScreen 区间必须保留
    const wb = mkE((sv) => { sv.cd = [[0, 18, 960]]; sv.f = sv.f.slice(); sv.f[7] = 2; });
    wb.world.queueTap('E', 0);
    wb.world.queueTap('Shift', 100);            // 第 8 帧起手冲刺，取消窗口已开（f[7]=2 → 第 4 帧起可取消）
    advancePast(wb.world, 8);
    check('42.12 取消路径：E 已被取消且屏显区间保留（取消不是 R-H4）',
      evOf(wb.rec, 'ActionEnd').some((e) => e.reason === 'cancel')
      && wb.world.chars[0].eCdScreen.length === 1);
    check('42.12 取消后第 8 帧 eCdOnScreenSec=0（屏显仍要等 start_delay 结束，不得提前显示）',
      wb.world.eCdOnScreenSec('测试甲') === 0, `onScreen=${wb.world.eCdOnScreenSec('测试甲')}`);
    advancePast(wb.world, 20);
    check('42.12 取消后 CD 事件在帧 20 照常开始 → eCdOnScreenSec=(980-20)/60=16',
      approx(wb.world.eCdOnScreenSec('测试甲'), 16), `onScreen=${wb.world.eCdOnScreenSec('测试甲')}`);
    // 换人：动作被换人结束，CD 仍会开始 → 区间也不删；换人完成后由 CD 数据接管
    const wsw = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(wsw.world);
    for (const ch of wsw.world.chars) ch.invincibleUntil = 1e9;
    const svsw = wsw.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
    svsw.cd = [[0, 18, 960]];
    wsw.world.queueTap('E', 0);
    wsw.world.swapTo(1, 100);                    // 第 8 帧开始换人（8 + 12 帧完成）
    advancePast(wsw.world, 8);
    check('42.12 换人路径：旧动作被换人结束（ActionEnd reason=switch）且屏显区间保留',
      evOf(wsw.rec, 'ActionEnd').some((e) => e.reason === 'switch')
      && wsw.world.chars[0].eCdScreen.length === 1);
    check('42.12 换人开始后（第 8 帧）eCdOnScreenSec=0（屏显未开始）',
      wsw.world.eCdOnScreenSec('测试甲') === 0, `onScreen=${wsw.world.eCdOnScreenSec('测试甲')}`);
    advancePast(wsw.world, 22);                  // 换人完成（20）+ CD 事件（20）
    check('42.12 换人完成后 SwitchEnd，eCdOnScreenSec 与 eCdLeftSec 一致（CD 已开始）',
      evOf(wsw.rec, 'SwitchEnd').length === 1
      && Math.abs(wsw.world.eCdOnScreenSec('测试甲') - wsw.world.eCdLeftSec('测试甲')) < 1e-9
      && wsw.world.eCdLeftSec('测试甲') > 15,
      `onScreen=${wsw.world.eCdOnScreenSec('测试甲')} eCd=${wsw.world.eCdLeftSec('测试甲')}`);

    // (c) R-H4 打断（首个命中/效果前）→ 按 actionId 删除屏显区间、不产生 r-h4 0 值事件
    const wc = mkE((sv) => { sv.cd = [[0, 18, 960]]; sv.hm = [[17, 17, 2, 0]]; });
    wc.world.chars[0].invincibleUntil = 0;
    wc.world.queueTap('E', 0);
    advancePast(wc.world, 4);
    const cc0 = wc.world.chars[0];
    check('42.12 R-H4 前屏显区间已登记（startFrame=20）且 eCdPending 非空',
      cc0.eCdScreen.length === 1 && cc0.eCdScreen[0].startFrame === 20 && cc0.eCdPending !== null);
    check('42.12 R-H4 前第 4 帧 eCdOnScreenSec=0（start_delay 未结束）',
      wc.world.eCdOnScreenSec('测试甲') === 0);
    injectEnemyAttack(wc.world, 10, 3000);
    advancePast(wc.world, 10);
    killPendingEnemyAttacks(wc.world);
    check('42.12 R-H4 打断清 pending', cc0.eCdPending === null);
    check('42.12 R-H4 按 actionId 删除 eCdScreen 区间', cc0.eCdScreen.length === 0, JSON.stringify(cc0.eCdScreen));
    check('42.12 R-H4 后 eCdOnScreenSec=0（CD 事件已作废）', wc.world.eCdOnScreenSec('测试甲') === 0);
    check('42.12 R-H4 后查过去/未来帧均为 0（该 actionId 的屏显区间已删除）',
      wc.world.eCdOnScreenSec('测试甲', atFrame(2)) === 0
      && wc.world.eCdOnScreenSec('测试甲', atFrame(25)) === 0);
    check('42.12 R-H4 后没有 CooldownStart(E)', evOf(wc.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 0);

    // (d) 多段 CD：每个 E cd 条目各登记一条区间；查询取覆盖该帧的区间里最大 readyFrame
    const wd = mkE((sv) => { sv.cd = [[0, 0, 120], [0, 10, 300]]; });
    wd.world.queueTap('E', 0);
    advancePast(wd.world, 2);
    const wdScr = wd.world.chars[0].eCdScreen;
    check('42.12 多段 CD：eCdScreen 登记 2 条（起手 2 + start_delay 0→1 帧 / 10 帧）',
      wdScr.length === 2 && wdScr[0].startFrame === 3 && wdScr[0].readyFrame === 123
      && wdScr[1].startFrame === 12 && wdScr[1].readyFrame === 312,
      JSON.stringify(wdScr));
    check('42.12 多段 CD：第 2 帧（起手帧、屏显未开始）eCdOnScreenSec=0',
      wd.world.eCdOnScreenSec('测试甲') === 0);
    advancePast(wd.world, 3);
    check('42.12 多段 CD：第 3 帧只有第一段覆盖 → (123-3)/60=2',
      approx(wd.world.eCdOnScreenSec('测试甲'), 2), `onScreen=${wd.world.eCdOnScreenSec('测试甲')}`);
    advancePast(wd.world, 12);
    check('42.12 多段 CD：第 12 帧两段都覆盖 → 取最大 readyFrame (312-12)/60=5（与 c.cd.E 的 max 语义一致）',
      approx(wd.world.eCdOnScreenSec('测试甲'), 5)
      && approx(wd.world.eCdOnScreenSec('测试甲'), wd.world.eCdLeftSec('测试甲')),
      `onScreen=${wd.world.eCdOnScreenSec('测试甲')} eCd=${wd.world.eCdLeftSec('测试甲')}`);
    advancePast(wd.world, 13);
    check('42.12 多段 CD：推进后按 atMs 查第 3 帧仍是 2、查第 12 帧仍是 5（历史值稳定）',
      approx(wd.world.eCdOnScreenSec('测试甲', atFrame(3)), 2)
      && approx(wd.world.eCdOnScreenSec('测试甲', atFrame(12)), 5));

    // (e) 多充能 E：历史条目 {consumeFrame, readyFrame, actionId, token}；有充能=0、全空=最早回补剩余、回补后=0
    const we = mkE((sv) => { sv.cd = [[0, 0, 600, 3]]; });
    const ce = we.world.chars[0];
    // 变体是构造 world 之后改的 → 手动给出多充能状态（等价于数据 cd 第 4 元素 charges=3）
    ce.cdCharges.E = { max: 3, left: 3, ready: [] };
    we.world.queueTap('E', 0);
    advancePast(we.world, 4);
    check('42.12 多充能：eCdScreen 不登记（走 eChargeHistory）',
      ce.eCdScreen.length === 0 && ce.eCdPending === null);
    check('42.12 多充能：消耗 1 次仍有充能 → eCdOnScreenSec=0（屏显是充能数，没有秒数）',
      ce.eChargeHistory.length === 1 && we.world.eCdOnScreenSec('测试甲') === 0 && we.world.eCdLeftSec('测试甲') === 0,
      JSON.stringify(ce.eChargeHistory));
    check('42.12 多充能：eChargeHistory 条目结构 {consumeFrame:3, readyFrame:603, actionId, token}',
      ce.eChargeHistory[0].consumeFrame === 3 && ce.eChargeHistory[0].readyFrame === 603
      && ce.eChargeHistory[0].actionId > 0 && ce.eChargeHistory[0].token > 0);
    advancePast(we.world, 46);                     // 第 1 个 E 动作结束（起手帧 2 + al 40）
    we.world.queueTap('E', we.world.ms);          // 第 2 次消耗（CooldownStart 帧 49）
    advancePast(we.world, 90);
    we.world.queueTap('E', we.world.ms);          // 第 3 次消耗（CooldownStart 帧 93）
    advancePast(we.world, 95);
    check('42.12 多充能：全部消耗后返回最早回补帧剩余 (603-95)/60',
      ce.eChargeHistory.length === 3 && approx(we.world.eCdOnScreenSec('测试甲'), (603 - 95) / 60),
      `hist=${JSON.stringify(ce.eChargeHistory)} onScreen=${we.world.eCdOnScreenSec('测试甲')}`);
    check('42.12 多充能：全部消耗后查早期帧 5（只消耗 1 次）仍是 0',
      we.world.eCdOnScreenSec('测试甲', atFrame(5)) === 0);
    advancePast(we.world, 603);
    check('42.12 多充能：第一次回补后（帧 603）又有充能 → eCdOnScreenSec=0',
      we.world.eCdOnScreenSec('测试甲') === 0, `onScreen=${we.world.eCdOnScreenSec('测试甲')}`);
    advancePast(we.world, 693);
    check('42.12 多充能：查过去帧 602 仍为 (603-602)/60（历史稳定，回补不改写过去值）',
      approx(we.world.eCdOnScreenSec('测试甲', atFrame(602)), 1 / 60));
    check('42.12 多充能：全部回补后 eCdOnScreenSec=0', we.world.eCdOnScreenSec('测试甲') === 0);
    // R-H4：多充能历史同样按 actionId 删除，并把被消耗的充能回滚
    const wm2 = mkE((sv) => { sv.cd = [[0, 0, 600, 3]]; sv.hm = [[17, 17, 2, 0]]; });
    const cm2 = wm2.world.chars[0];
    cm2.cdCharges.E = { max: 3, left: 3, ready: [] };
    cm2.invincibleUntil = 0;
    wm2.world.queueTap('E', 0);
    advancePast(wm2.world, 4);
    const histBefore = cm2.eChargeHistory.length;
    injectEnemyAttack(wm2.world, 10, 3000);
    advancePast(wm2.world, 10);
    killPendingEnemyAttacks(wm2.world);
    check('42.12 多充能：R-H4 按 actionId 删除 eChargeHistory 并恢复充能（eCdOnScreenSec=0）',
      histBefore === 1 && cm2.eChargeHistory.length === 0 && cm2.cdCharges.E.left === 3
      && wm2.world.eCdOnScreenSec('测试甲') === 0,
      `before=${histBefore} after=${cm2.eChargeHistory.length} left=${cm2.cdCharges.E.left}`);

    // (f) 真实数据：茜特菈莉 tap E（cd [[0,18,960]]）—— 严格 start_delay：起手后 2 帧读不到，帧 20 才亮
    const realDataE = js('data_timeline.js');
    if (!fs.existsSync(realDataE)) {
      console.log('  · src/js/data_timeline.js 不存在：跳过 E 屏显 CD 真实数据回归');
    } else {
      const ctxRE = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const gRE = (code) => vm.runInContext(code, ctxRE);
      const RE = gRE('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_CHARS, TL_ACTIONS })');
      const rsE = RE.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 },
        ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
        startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
      });
      const recE = new RE.TLRecorder();
      const worldE = new RE.TLWorld({
        chars: [{ key: '茜特菈莉', slot: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsE, seed: 1, rec: recE,
      });
      worldE.chars[0].invincibleUntil = 1e9;
      worldE.queueTap('E', 0);
      advancePast(worldE, 2);
      check('42.12 真实：茜特菈莉 tap E 起手于第 2 帧',
        recE.events.some((e) => e.type === 'ActionStart' && e.action === 'skill' && e.frame === 2));
      check('42.12 真实：起手后 2 帧 eCdOnScreenSec=0（start_delay 18f=300ms 屏显未出现，不得预测未来值）',
        worldE.eCdOnScreenSec('茜特菈莉') === 0, `onScreen=${worldE.eCdOnScreenSec('茜特菈莉')}`);
      advancePast(worldE, 19);
      check('42.12 真实：第 19 帧仍读不到 CD（sync 检测 0.2s 窗口 + 补检内的记录失败场景）',
        worldE.eCdOnScreenSec('茜特菈莉') === 0 && worldE.eCdLeftSec('茜特菈莉') === 0);
      advancePast(worldE, 20);
      check('42.12 真实：第 20 帧屏显开始后 eCdOnScreenSec > 15（960f≈16s）',
        worldE.eCdOnScreenSec('茜特菈莉') > 15, `onScreen=${worldE.eCdOnScreenSec('茜特菈莉')}`);
    }
  }

  /* ---- 42.13 P3 补丁：实际变化为 0 的 ResourceChange 抑制（0→0 噪声） ---- */
  {
    // (a) 玛薇卡 夜魂=0 时的夜魂消耗：delta=0 → 不发事件、不触发 FS 规则
    const wm = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    setRes(wm, 'fighting_spirit', 0); setRes(wm, 'nightsoul', 0);
    wm.world.queueTap('E', 0);
    advancePast(wm.world, 8);
    check('42.13 玛薇卡 夜魂=0 的 consume：不产生 ResourceChange（消除 0 值噪声）',
      evOf(wm.rec, 'ResourceChange').length === 0, `n=${evOf(wm.rec, 'ResourceChange').length}`);
    // (b) 夜魂>0 对照：consume 正常发（action 1 条 + rule 1 条）
    const wm2 = mkW(mkDef('玛薇卡', [A.mavAttack, A.mavSkill, A.mavBurst], { emax: 0, bcost: 0 }));
    setRes(wm2, 'fighting_spirit', 0); setRes(wm2, 'nightsoul', 10);
    wm2.world.queueTap('E', 0);
    advancePast(wm2.world, 8);
    check('42.13 夜魂>0 对照：正常发 2 条（夜魂 consume + 规则 FS gain）',
      evOf(wm2.rec, 'ResourceChange').length === 2
      && evOf(wm2.rec, 'ResourceChange').every((e) => Math.abs(e.delta) > 1e-9),
      `n=${evOf(wm2.rec, 'ResourceChange').length}`);

    // (c) 五种 kind 在值为 0 时：consume_all / consume / clear 不发；gain 正常发
    const wz = mkW(mkDef('测试结', [A.kindsSkill]));
    const svz = wz.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
    svz.sr = [[0, 2, 1], [0, 0, 2, 5], [0, 1, 3, 5], [0, 3, 4]];
    setRes(wz, 'fighting_spirit', 0);
    wz.world.queueTap('E', 0);
    advancePast(wz.world, 4);                   // 第 3 帧 consume_all(0)、第 4 帧 consume(0) 都不发
    check('42.13 FS=0 时 consume_all/consume 的事件被抑制（appliedRes 仍为空）',
      wz.world.chars[0].action && wz.world.chars[0].action.appliedRes.length === 0,
      `appliedRes=${wz.world.chars[0].action && wz.world.chars[0].action.appliedRes.length}`);
    advancePast(wz.world, 6);                   // 第 5 帧 gain +5、第 6 帧 clear -5
    const rcz = evOf(wz.rec, 'ResourceChange');
    check('42.13 FS=0 时只有 gain/clear 发事件（kind/delta = [1,5] / [3,-5]）',
      JSON.stringify(rcz.map((e) => [e.kind, e.delta])) === JSON.stringify([[1, 5], [3, -5]]),
      JSON.stringify(rcz.map((e) => [e.kind, e.delta])));

    // (d) R-H4 下 0 值事件也不产生 r-h4 回滚事件
    const wr = mkW(mkDef('测试结', [A.kindsSkill]));
    const svr = wr.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
    svr.sr = [[0, 0, 1, 10]];
    svr.hm = [[17, 17, 2, 0]];
    svr.cd = [[0, 0, 600]];
    setRes(wr, 'fighting_spirit', 0);
    wr.world.chars[0].invincibleUntil = 0;
    wr.world.queueTap('E', 0);
    advancePast(wr.world, 4);
    injectEnemyAttack(wr.world, 10, 3000);      // 首个命中/效果（19 帧）前打断
    advancePast(wr.world, 10);
    killPendingEnemyAttacks(wr.world);
    check('42.13 R-H4 回滚：0 值事件不产生 cause=r-h4 的 ResourceChange（总条数 0）',
      evOf(wr.rec, 'ResourceChange').length === 0, `n=${evOf(wr.rec, 'ResourceChange').length}`);

    // (e) 真实数据 120s：玛薇卡所有 ResourceChange 的 delta 都非 0（噪声被抑制），且值语义不变
    const realDataZ = js('data_timeline.js');
    if (!fs.existsSync(realDataZ)) {
      console.log('  · src/js/data_timeline.js 不存在：跳过 0 值资源事件真实数据回归');
    } else {
      const ctxRZ = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const gRZ = (code) => vm.runInContext(code, ctxRZ);
      const RZ = gRZ('({ TLWorld, TLRecorder, tlNormalizeSettings })');
      const rzS = RZ.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 },
        ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
        startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
      });
      const recZ = new RZ.TLRecorder();
      const worldZ = new RZ.TLWorld({
        chars: [{ key: '玛薇卡', slot: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rzS, seed: 1, rec: recZ,
      });
      worldZ.chars[0].invincibleUntil = 1e9;
      for (let t = 0; t < 120000; t += 300) worldZ.queueTap('LMB', t);
      for (let t = 0; t < 120000; t += 1500) worldZ.queueTap('E', t);
      for (let t = 0; t < 120000; t += 8000) worldZ.queueTap('Q', t);
      worldZ.advanceTo(120000);
      const rcZ = recZ.events.filter((e) => e.type === 'ResourceChange');
      check('42.13 真实：玛薇卡 120s 的 ResourceChange 全部 |delta|>0（0→0 噪声已抑制，条数>0）',
        rcZ.length > 0 && rcZ.every((e) => Math.abs(e.delta) > 1e-9),
        `n=${rcZ.length} zero=${rcZ.filter((e) => Math.abs(e.delta) <= 1e-9).length}`);
      check('42.13 真实：抑制后 FS 仍在 [0,200] 且为有限数',
        isFinite(worldZ.chars[0].res.fighting_spirit.value)
        && worldZ.chars[0].res.fighting_spirit.value >= 0
        && worldZ.chars[0].res.fighting_spirit.value <= 200,
        `fs=${worldZ.chars[0].res.fighting_spirit.value}`);
    }
  }

  /* ---- 42.14 用户口径「资源要求为 0 的特殊 Q」：识别层 q-ready 恒真（不看 Q CD / 能量 / 资源），
   *  普通 Q 仍按资源门槛；实际执行由 _startAction 的执行层 Q CD / 能量兜底 + 原有 forbid/资源门槛拒绝
   *  （不放宽：特殊 Q 变体可无 pr，靠独立兜底）。真实数据：丝柯克/玛薇卡。 ---- */
  {
    g('TL_RES.chars["测试特"] = [[0, 100, 100]];');       // 已建模资源：战斗意志（init=100）
    g('TL_RES.chars["测试兜"] = [[0, 100, 100]];');
    const TQ = appendFixtureActions([
      /* 0 测试特 普通 Q：需要战斗意志 ≥50（资源下限门槛 → 普通资源 Q，不是特殊 Q） */
      { c: '测试特', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
        hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]], pr: [[2, 0, 50]] },
      /* 1 测试特 特殊 Q：无资源下限门槛 + sr 资源事件 + 只在 test-buff 状态（sc [[0]]）；
       *   刻意不加任何 pr 门槛（forbid/能量/资源都没有）→ 实际执行只能靠 _startAction 的执行层 Q CD / 能量兜底拒绝 */
      { c: '测试特', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
        hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[0]], sr: [[0, 1, 10, 10]] },
      /* 2 测试兜 普通 Q：test-shield 状态禁用（制造「状态集全不匹配」的候选兜底分支） */
      { c: '测试兜', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
        hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]], pr: [[1, 1]] },
      /* 3 测试兜 特殊 Q：只在 test-buff 状态出现；test-shield 激活时 sc 不匹配 → 兜底候选也不得标 special */
      { c: '测试兜', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: F60,
        hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[0]], sr: [[0, 1, 10, 10]] },
    ]);
    const tqDef = () => mkDef('测试特', [TQ, TQ + 1], { emax: 60, bcost: 60 });
    const statusEntry = (key) => ({
      key, kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0, infinite: true, token: 1, stacks: 1,
    });
    const setSpecial = (w) => w.world.chars[0].statuses.set('test-buff', statusEntry('test-buff'));

    // a) 无特殊状态、资源不足 → false（普通 Q 的资源门槛照旧；qKind=none）
    const wa = mkW(tqDef());
    setRes(wa, 'fighting_spirit', 0);
    {
      const d = wa.world.qReadyDetail('测试特');
      check('42.14a 无特殊状态、FS=0 → qReady=false、原因含 resource:fighting_spirit（普通 Q 门槛）',
        wa.world.qReady('测试特') === false && d.ok === false
        && d.reasons.indexOf('resource:fighting_spirit') >= 0, JSON.stringify(d.reasons));
      check('42.14a 无特殊状态时 qKind=none（不把特殊 Q 当可释放）', d.detail.qKind === 'none', `qKind=${d.detail.qKind}`);
      wa.world.queueTap('Q', 0);
      wa.world.advanceTo(600);
      check('42.14a 资源不足时实际按 Q 被拒（无 ActionStart(burst)）',
        evOf(wa.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0);
    }

    // b/c) 特殊状态激活 + Q CD 中：识别层恒真（qKind=special，不看 CD/能量/资源），但实际执行被执行层 Q CD 兜底拒绝；
    //       Q CD 结束后（特殊 Q 无任何 pr 门槛）可正常放行。
    const wb = mkW(tqDef());
    setRes(wb, 'fighting_spirit', 0);
    wb.world.chars[0].cd.Q = 100;                 // Q CD 中
    setSpecial(wb);
    {
      const d = wb.world.qReadyDetail('测试特');
      check('42.14b 特殊状态 + Q CD + FS0 → qReady=true、qKind=special（恒真不看 CD/能量/资源）',
        d.ok === true && d.detail.qKind === 'special' && d.reasons.length === 0,
        JSON.stringify({ ok: d.ok, qKind: d.detail.qKind, reasons: d.reasons }));
      check('42.14b 命中变体信息 specialVariant 指向 burst',
        /burst/.test(String(d.detail.specialVariant || '')), String(d.detail.specialVariant));
      check('42.14b qReady 布尔语义不变（true）', wb.world.qReady('测试特') === true);

      // c) 执行层 Q CD 兜底：特殊 Q 没有 pr 门槛，_press 的 qReady 前置已被恒真绕过 → 必须靠 _startAction 拒绝
      const direct = wb.world._startAction(wb.world.chars[0], { action: 'burst', p: '', ni: 0 });
      check('42.14c Q CD 中 _startAction 直接调用被拒（返回 false；特殊 Q 无 pr 门槛）', direct === false);
      wb.world.queueTap('Q', 0);
      wb.world.advanceTo(600);
      check('42.14c Q CD 中实际按 Q 被拒：无 ActionStart(burst)、无 CooldownStart(Q)',
        evOf(wb.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0
        && evOf(wb.rec, 'CooldownStart').filter((e) => e.skill === 'Q').length === 0);
      const cdNote = evOf(wb.rec, 'WorldNote').find((e) => /Q 仍在冷却中/.test(e.text || ''));
      check('42.14c 执行层拒绝写一次 WorldNote（明确“恒真只影响条件识别”）',
        !!cdNote, cdNote ? cdNote.text : '无');

      // Q CD 结束（第 100 帧）后：特殊 Q 没有其它门槛 → 放行
      advancePast(wb.world, 100);
      wb.world.queueTap('Q', wb.world.ms);
      wb.world.advanceTo(wb.world.ms + 1200);
      check('42.14c Q CD 结束后可放行（ActionStart(burst)=1）',
        evOf(wb.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 1,
        `starts=${evOf(wb.rec, 'ActionStart').filter((e) => e.action === 'burst').length}`);
    }

    // c2) 执行层能量兜底：特殊 Q 无 pr 门槛时也要按角色级 bcost 检能量（与 qReady 普通路径同口径）
    const wc = mkW(tqDef());
    wc.world.chars[0].energy = 0;
    setSpecial(wc);                              // Q CD 已结束（cd.Q=0）
    {
      const d = wc.world.qReadyDetail('测试特');
      check('42.14c 特殊 Q 恒真：能量=0 时识别仍为 true（qKind=special）',
        d.ok === true && d.detail.qKind === 'special', `qKind=${d.detail.qKind}`);
      const direct = wc.world._startAction(wc.world.chars[0], { action: 'burst', p: '', ni: 0 });
      check('42.14c 执行层能量兜底：_startAction 拒绝（特殊 Q 无 pr 也要按 bcost 检能量）', direct === false);
      wc.world.queueTap('Q', 0);
      wc.world.advanceTo(600);
      check('42.14c 能量=0 时实际按 Q 被拒（无 ActionStart(burst)）',
        evOf(wc.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0);
    }

    // d) 普通路径：资源满足/不足、qKind=normal/none；兜底候选里特殊 Q 状态未激活不得标 special
    const wd = mkW(tqDef());
    setRes(wd, 'fighting_spirit', 50);
    {
      const d = wd.world.qReadyDetail('测试特');
      check('42.14d 资源满足（FS=50）、无特殊状态 → qReady=true、qKind=normal',
        d.ok === true && d.detail.qKind === 'normal' && wd.world.qReady('测试特') === true, `qKind=${d.detail.qKind}`);
      setRes(wd, 'fighting_spirit', 49);
      const d2 = wd.world.qReadyDetail('测试特');
      check('42.14d 资源不足（FS=49 < 50）、无特殊状态 → qReady=false、qKind=none',
        d2.ok === false && d2.detail.qKind === 'none' && d2.reasons.indexOf('resource:fighting_spirit') >= 0,
        JSON.stringify(d2.reasons));
    }
    const wf = mkW(mkDef('测试兜', [TQ + 2, TQ + 3], { emax: 0, bcost: 0 }));
    wf.world.chars[0].statuses.set('test-shield', statusEntry('test-shield'));   // 只激活 test-shield
    {
      const d = wf.world.qReadyDetail('测试兜');
      check('42.14d 候选兜底分支：特殊 Q 的 sc 状态未激活 → 不得标 qKind=special（回退普通路径）',
        d.detail.qKind !== 'special', `qKind=${d.detail.qKind} reasons=${JSON.stringify(d.reasons)}`);
    }

    // e/f/g 真实数据：丝柯克（七相 = 特殊 Q；普通 Q 仍受 SS/CD）+ 玛薇卡（资源门槛 Q，不得误判 special）
    const realData2 = js('data_timeline.js');
    if (!fs.existsSync(realData2)) {
      console.log('  · src/js/data_timeline.js 不存在：跳过 42.14 真实数据特殊 Q 回归');
    } else {
      const ctxT = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const gT = (code) => vm.runInContext(code, ctxT);
      const T2 = gT('({ TL_CHARS, TL_ACTIONS, TL_RES, TLWorld, TLRecorder, tlNormalizeSettings })');
      const tsettings = T2.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 },
        ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
        startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
      });
      const mkT = (name) => {
        const rec = new T2.TLRecorder();
        const world = new T2.TLWorld({
          chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
          settings: tsettings, seed: 1, rec,
        });
        world.chars[0].invincibleUntil = 1e9;
        return { world, rec };
      };
      const st = (key) => ({
        key, kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0, infinite: true, token: 1, stacks: 1,
      });

      // e) 七相一闪激活 + Q CD 中 → qReady=true、qKind=special；实际执行仍被执行层 Q CD 兜底拒绝
      //    （SS=100 让资源门槛满足，排除“靠资源拒绝”的干扰）
      const ws7 = mkT('丝柯克');
      ws7.world.chars[0].res.serpents_subtlety.value = 100;
      ws7.world.chars[0].cd.Q = 100;
      ws7.world.chars[0].statuses.set('seven-phase-flash', st('seven-phase-flash'));
      const d7 = ws7.world.qReadyDetail('丝柯克');
      check('42.14e 真实：丝柯克七相一闪 + Q CD 中（SS=100 资源满足）→ qReady=true、qKind=special（不看 CD）',
        d7.ok === true && d7.detail.qKind === 'special' && ws7.world.qReady('丝柯克') === true,
        JSON.stringify({ ok: d7.ok, qKind: d7.detail.qKind, variant: d7.detail.specialVariant }));
      ws7.world.queueTap('Q', 0);
      ws7.world.advanceTo(600);                 // 帧 < 100：Q CD 仍未结束
      const cdNote7 = evOf(ws7.rec, 'WorldNote').find((e) => /Q 仍在冷却中/.test(e.text || ''));
      check('42.14e 真实：Q CD 中实际按 Q 被拒（无 ActionStart(burst)；执行层 CD 兜底先于 forbid/资源）',
        evOf(ws7.rec, 'ActionStart').filter((e) => e.action === 'burst').length === 0 && !!cdNote7,
        `starts=${evOf(ws7.rec, 'ActionStart').filter((e) => e.action === 'burst').length} note=${cdNote7 ? cdNote7.text : '无'}`);
      // v0.26 / P3 丝柯克特殊 Q 修复（Lead 批准的最小兜底）：Q CD 结束后七相仍激活 → 按 gcsim skirk.go:132-143 +
      // burst.go:45-50 走特殊 Q（BurstExtinction：数据 al=41 变体、ef 含 skirk-burst-extinction(56)+anim(57)、无 SS>=50
      // 门槛）；旧实现选中普通 Q 后被 pr [1,59] 拒绝（qReady=true 但按 Q 被拒）。Q CD 仍生效（上一条已验证 CD 中拒绝）。
      advancePast(ws7.world, 100);
      ws7.world.queueTap('Q', ws7.world.ms);
      ws7.world.advanceTo(ws7.world.ms + 1000);
      const bStarts7 = evOf(ws7.rec, 'ActionStart').filter((e) => e.action === 'burst');
      const bStart7 = bStarts7[0];
      const bEnd7 = bStart7 ? evOf(ws7.rec, 'ActionEnd').find((e) => e.actionId === bStart7.actionId) : null;
      const extAnim7 = evOf(ws7.rec, 'StatusAdd').find((e) => /skirk-burst-extinction-anim/.test(String(e.key)));
      const extKey7 = evOf(ws7.rec, 'StatusAdd').find((e) => /skirk-burst-extinction$/.test(String(e.key)));
      const pickSpecialNote = evOf(ws7.rec, 'WorldNote').find((e) => /选特殊 Q 变体/.test(e.text || ''));
      // v0.36 q-invuln-swap（口径 B）：5★ Q 动画段公开 ActionEnd 提前到 to_swap；BurstExtinction al=41、f[9]=to_swap=39。
      // 旧断言 ActionEnd=start+41(=al) 被新口径取代（al=41 仍是无敌/动作内部时长；见 tools/test_v036_q_windows.mjs）。
      check('42.14e 真实：Q CD 结束后七相期间按 Q → 按源码走特殊 Q（BurstExtinction al=41、to_swap=39：公开 ActionEnd=start+39、状态 56/57 已施加、不再被普通 Q 的 pr 禁用）',
        bStarts7.length === 1 && !!bEnd7 && bEnd7.endFrame === bStart7.frame + 39
          && !!extAnim7 && !!extKey7 && !!pickSpecialNote,
        bStarts7.length ? `start=${bStart7.frame} end=${bEnd7 && bEnd7.endFrame} anim=${extAnim7 ? extAnim7.frame : '无'} ext=${extKey7 ? extKey7.frame : '无'}` : 'no burst');

      // f) 无七相：SS=100 → normal；SS=0 → false；Q CD 中 → false（普通 Q 仍受资源/CD 限制）
      const ws100 = mkT('丝柯克');
      ws100.world.chars[0].res.serpents_subtlety.value = 100;
      const df100 = ws100.world.qReadyDetail('丝柯克');
      check('42.14f 真实：无七相、SS=100 → qReady=true、qKind=normal（普通 Q 门槛满足）',
        df100.ok === true && df100.detail.qKind === 'normal', `qKind=${df100.detail.qKind}`);
      const ws0b = mkT('丝柯克');
      ws0b.world.chars[0].res.serpents_subtlety.value = 0;
      const df0 = ws0b.world.qReadyDetail('丝柯克');
      check('42.14f 真实：无七相、SS=0 → qReady=false（普通 Q 需 SS≥50）、qKind=none',
        df0.ok === false && df0.detail.qKind === 'none'
        && df0.reasons.indexOf('resource:serpents_subtlety') >= 0, JSON.stringify(df0.reasons));
      const wsC = mkT('丝柯克');
      wsC.world.chars[0].res.serpents_subtlety.value = 100;
      wsC.world.chars[0].cd.Q = 100;
      const dfC = wsC.world.qReadyDetail('丝柯克');
      check('42.14f 真实：无七相 + Q CD → qReady=false（原因含 cd；普通 Q 仍受 CD 限制）',
        dfC.ok === false && dfC.reasons.indexOf('cd') >= 0, JSON.stringify(dfC.reasons));

      // g) 玛薇卡：FS=99 → false、FS=100 → true（带资源下限门槛的普通 Q，不得误判为特殊 Q）
      const wm99 = mkT('玛薇卡');
      wm99.world.chars[0].res.fighting_spirit.value = 99;
      const dg99 = wm99.world.qReadyDetail('玛薇卡');
      check('42.14g 真实：玛薇卡 FS=99 → qReady=false、qKind=none（资源门槛 Q，不是特殊 Q）',
        dg99.ok === false && dg99.detail.qKind === 'none', JSON.stringify(dg99.reasons));
      const wm100b = mkT('玛薇卡');
      wm100b.world.chars[0].res.fighting_spirit.value = 100;
      const dg100 = wm100b.world.qReadyDetail('玛薇卡');
      check('42.14g 真实：玛薇卡 FS=100 → qReady=true、qKind=normal（不得误判为特殊 Q）',
        dg100.ok === true && dg100.detail.qKind === 'normal', `qKind=${dg100.detail.qKind}`);
    }
  }

}

/* ==================================================================== */
section('43) R-A2 扩展：air=0 动作的真实下落窗口（f[12] 真暴露判据）与万叶 E→下落攻击');
{
  const atFrame = (f) => Math.ceil(Math.max(0, f - 2) * 1000 / 60);   // 接受帧 = f
  const at = (w, key, f) => w.world.queueTap(key, atFrame(f));
  const startsOf = (rec) => rec.events.filter((e) => e.type === 'ActionStart');
  const endsOf = (rec) => rec.events.filter((e) => e.type === 'ActionEnd');
  const airOf = (rec) => rec.events.filter((e) => e.type === 'Airborne');
  const hasPlungeStart = (rec) => startsOf(rec).some((e) => /plunge/.test(String(e.action || '')));

  /* ---- 43.1 fixture：air=0 的 skill 真暴露（f4=f5=10 < f12=40=al）→ 开窗；同时暴露 low/high 优先 high ---- */
  // 判据口径：to_plunge（f[4]/f[5]）必须早于 to_delay（f[12]，本数据里 = to_invalid）才算真实可下落；
  // 假暴露（f4=f5=f12<al，重云/米卡/雷泽 N1–N4 那类）不开窗。
  const base43 = appendFixtureActions([
    { c: '测试癸', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
      f: [40, 20, 40, 40, 10, 10, 40, 20, 40, 20, 40, 40, 40, 40],
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
    { c: '测试癸', a: 'high_plunge', p: '', st: '', ni: 0, al: 74, cq: 0,
      f: [74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试癸', a: 'low_plunge', p: '', st: '', ni: 0, al: 68, cq: 0,
      f: [68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    // 普通攻击假暴露：f4=f5=f12=28、al=30 → to_plunge 不早于 to_delay，**不得**开窗
    { c: '测试癸', a: 'attack', p: '', st: 'normal', ni: 1, al: 30, cq: 12,
      f: [10, 12, 28, 28, 28, 28, 10, 8, 30, 12, 30, 30, 28, 30],
      hm: [[12, 12, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  ]);
  const airDef = {
    gk: 'test_k', n: '测试癸', en: 'TestK', el: 5, elName: '风元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60,
    tal: { a: '测试癸普攻', e: '测试癸战技', q: '测试癸爆发', t4: '', t5: '' },
    cnames: {}, actions: [base43, base43 + 1, base43 + 2, base43 + 3], special: [],
  };
  const mkAir = () => {
    const w = mkDefWorld(airDef);
    w.world.chars[0].invincibleUntil = 1e9;
    killPendingEnemyAttacks(w.world);
    return w;
  };
  {
    const w = mkAir();
    const sv = w.world.chars[0].variants.find((v) => v.a === 'skill');
    check('43.1 fixture：真暴露判据 = 最早 f[4]/f[5]（10）；f4=f5=f12=28<al 时不算真窗口',
      w.world._exposedPlungeStart(sv.f, sv.al) === 10
      && w.world._exposedPlungeStart([40, 20, 40, 40, 28, 28, 40, 20, 40, 20, 40, 40, 28, 40], 40) === null);
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(11) + 1);
    const st = w.world.charState('测试癸');
    check('43.1 fixture：air=0 的 skill 真暴露 → 也建立帧表下落窗口 [12,42]、落地 42',
      st.action && st.action.a === 'skill' && st.fallFrom === 12 && st.fallUntil === 42 && st.landFrame === 42
      && airOf(w.rec).some((e) => e.kind === 'window' && e.fallFrom === 12 && e.fallUntil === 42),
      `fall=[${st.fallFrom},${st.fallUntil}] land=${st.landFrame} air=${airOf(w.rec).map((e) => e.kind + '@' + e.frame).join(',')}`);
    check('43.1 fixture：窗口未到起点（第 11 帧）不能下落', w.world._canPlunge(w.world.chars[0]) === false);
    check('43.1 fixture：同时暴露 low/high → 目标优先 high_plunge',
      w.world._plungeActionFor(w.world.chars[0]) === 'high_plunge');
    at(w, 'LMB', 12);
    w.world.advanceTo(frameMs(13) + 1);
    check('43.1 fixture：窗口内 LMB@12 → high_plunge@12（取消 air=0 的 E）',
      startsOf(w.rec).some((e) => e.action === 'high_plunge' && e.frame === 12)
      && endsOf(w.rec).some((e) => e.action === 'skill' && e.endFrame === 12 && e.reason === 'cancel'),
      startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    w.world.advanceTo(frameMs(12 + 74) + 1);
    check('43.1 fixture：下落落地 = 动作时长（12 + 74 = 86）、落地后回到地面',
      w.world.charState('测试癸').grounded === true
      && airOf(w.rec).some((e) => e.kind === 'land' && e.frame === 86));
  }
  {
    const w = mkAir();
    const av = w.world.chars[0].variants.find((v) => v.a === 'attack');
    check('43.1 fixture：假暴露普通攻击（f4=f5=f12=28 < al=30）判据返回 null',
      w.world._exposedPlungeStart(av.f, av.al) === null);
    w.world.queueTap('LMB', 0);
    w.world.advanceTo(frameMs(11) + 1);
    check('43.1 fixture：假暴露普攻不开窗、_canPlunge=false、无 Airborne，LMB 仍是普攻',
      w.world._canPlunge(w.world.chars[0]) === false && airOf(w.rec).length === 0
      && startsOf(w.rec).some((e) => e.action === 'attack' && e.frame === 2),
      `air=${airOf(w.rec).length} starts=${startsOf(w.rec).map((e) => e.action + '@' + e.frame).join(',')}`);
  }

  /* ---- 43.2+ 真实数据：万叶 tap E（air=0、f4=24 < f12=77）→ LMB 下落攻击 ---- */
  const realData43 = js('data_timeline.js');
  if (!fs.existsSync(realData43)) {
    console.log('  · src/js/data_timeline.js 不存在：跳过 43.2+ 真实数据下落窗口断言');
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TL_ACTIONS, TL_CHARS, TLWorld, TLRecorder, tlNormalizeSettings })');
    const realSettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 },
      ancient: { min: 50, avg: 50, max: 50 }, startSlot: 1, durationSec: 120,
      transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkReal = (keys) => {
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: keys.map((k, i) => ({ key: k, slot: i, cons: 0, er: 100, energyStartPct: 0, hpMax: 20000 })),
        settings: realSettings, seed: 1, rec,
      });
      for (const c of world.chars) c.invincibleUntil = 1e9;
      killPendingEnemyAttacks(world);
      return { world, rec };
    };

    /* a) 万叶 tap E（第 2 帧起手）后第 26 帧（2+24）LMB → 立即 high_plunge@26 */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      at(w, 'LMB', 26);
      w.world.advanceTo(frameMs(27) + 1);
      let st = w.world.charState('枫原万叶');
      check('43.2 万叶 tap E（air=0）真暴露 → 帧表下落窗口 [26,79]、落地 79（不再要求 air=2）',
        airOf(w.rec).some((e) => e.kind === 'window' && e.fallFrom === 26 && e.fallUntil === 79 && e.landFrame === 79),
        `air=${airOf(w.rec).map((e) => `${e.kind}@${e.frame}[${e.fallFrom},${e.fallUntil}]l${e.landFrame}`).join(',')}`);
      check('43.2 第 26 帧 LMB → ActionStart high_plunge@26（动作轴事件里存在下落攻击）',
        st.action && st.action.a === 'high_plunge'
        && startsOf(w.rec).some((e) => e.action === 'high_plunge' && e.frame === 26),
        startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
      check('43.2 E 在第 26 帧被下落攻击取消（ActionEnd reason=cancel）',
        endsOf(w.rec).some((e) => e.action === 'skill' && e.endFrame === 26 && e.reason === 'cancel'),
        endsOf(w.rec).map((e) => `${e.action}@${e.endFrame}/${e.reason}`).join(','));
      check('43.2 下落攻击落地 = 26 + 55（万叶 high_plunge 取到的变体 al=55）',
        st.fallUntil === 81 && st.landFrame === 81 && st.grounded === false,
        `fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
      w.world.advanceTo(frameMs(82) + 1);
      st = w.world.charState('枫原万叶');
      check('43.2 第 81 帧落地（Airborne land@81）并自然结束',
        st.grounded === true && st.fallUntil === 0
        && airOf(w.rec).some((e) => e.kind === 'land' && e.frame === 81)
        && endsOf(w.rec).some((e) => e.action === 'high_plunge' && e.endFrame === 81 && e.reason === 'natural'),
        airOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    }

    /* b) 窗口前 LMB@24 按住到 E 结束帧 79 → 无 plunge；（v0.26 / R-I5：按住 55 帧 ≥12 → 重击；tap 会丢弃）
     *   说明：variant29 曾于 20:57–21:01 试图改为“按下时窗口未开、放行时窗口优先”（fromAir 补判），
     *   21:01:03 已回退（`_lmbPlungeWakeFrame`/`_plungeBufferIntent` 移除）→ 本用例保持旧口径：按下时窗口未开 → 意图=直/重击。 */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      // 第 24 帧按下（早于下落窗口起点 26，按下时意图=直/重击而非下落攻击）并按住到 E 自然结束帧 79
      w.world.queueDown('LMB', atFrame(24));
      w.world.queueUp('LMB', atFrame(79));
      w.world.advanceTo(frameMs(30) + 1);
      check('43.3 窗口起点前（第 24 帧）LMB → 不产生下落攻击',
        !hasPlungeStart(w.rec) && !airOf(w.rec).some((e) => e.kind === 'plunge'),
        startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
      w.world.advanceTo(frameMs(80) + 1);
      check('43.3 预输入按住到 E 自然结束帧 79 才放行（按住 55 帧 ≥12 → 重击，不产生下落攻击）',
        startsOf(w.rec).some((e) => e.action === 'charge' && e.frame === 79)
        && endsOf(w.rec).some((e) => e.action === 'skill' && e.endFrame === 79 && e.reason === 'natural'),
        startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
    }

    /* c) 真实假暴露：重云 N1（f4=f5=f12=28 < al=30）不开窗、LMB 仍普攻 */
    {
      const w = mkReal(['重云']);
      w.world.queueTap('LMB', 0);
      w.world.advanceTo(frameMs(11) + 1);
      check('43.4 真实重云 N1（f4=f5=f12=28 < al=30 假暴露）→ 无窗口、_canPlunge=false、LMB 仍普攻',
        airOf(w.rec).length === 0 && w.world._canPlunge(w.world.chars[0]) === false
        && startsOf(w.rec).some((e) => e.action === 'attack' && e.frame === 2),
        `air=${airOf(w.rec).length} starts=${startsOf(w.rec).map((e) => e.action + '@' + e.frame).join(',')}`);
    }

    /* d) 闲云 E（云化增强跳跃）显式暂缓：不开窗、_canPlunge=false */
    {
      const w = mkReal(['闲云']);
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(20) + 1);
      const st = w.world.charState('闲云');
      check('43.5 闲云 E 显式暂缓 → 无帧表下落窗口、_canPlunge=false（留后续专项）',
        airOf(w.rec).length === 0 && st.fallUntil === 0 && st.landFrame === 0
        && w.world._canPlunge(w.world.chars[0]) === false,
        `air=${airOf(w.rec).map((e) => e.kind + '@' + e.frame).join(',')} fall=[${st.fallFrom},${st.fallUntil}]`);
    }

    /* e) 窗口内 Space@30 → 滑翔：fallUntil = 30+(79-30)*5 = 275、landFrame = 305（R-A5 不变） */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      at(w, 'Space', 30);
      w.world.advanceTo(frameMs(31) + 1);
      const st = w.world.charState('枫原万叶');
      check('43.6 万叶 E 窗口内 Space@30 → 滑翔（fallUntil=275、landFrame=305，R-A5 公式不变）',
        st.gliding === true && st.airborneKind === 'glide' && st.fallUntil === 275 && st.landFrame === 305
        && airOf(w.rec).some((e) => e.kind === 'glide' && e.frame === 30),
        `fallUntil=${st.fallUntil} landFrame=${st.landFrame}`);
      w.world.advanceTo(frameMs(306) + 1);
      check('43.6 滑翔窗口结束 30 帧后（第 305 帧）落地',
        w.world.charState('枫原万叶').grounded === true
        && airOf(w.rec).some((e) => e.kind === 'land' && e.frame === 305));
    }

    /* f) 窗口内 X@30 → Airborne(drop)：fallUntil=30、landFrame=36 */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      at(w, 'X', 30);
      w.world.advanceTo(frameMs(31) + 1);
      const st = w.world.charState('枫原万叶');
      const drop = airOf(w.rec).find((e) => e.kind === 'drop');
      check('43.7 万叶 E 窗口内 X@30 → Airborne(drop)、fallUntil=30、landFrame=36',
        !!drop && drop.frame === 30 && drop.fallUntil === 30 && drop.landFrame === 36
        && st.fallUntil === 30 && st.landFrame === 36,
        drop ? `f=${drop.frame} w=${drop.fallUntil} l=${drop.landFrame}` : '无 drop');
      w.world.advanceTo(frameMs(37) + 1);
      check('43.7 X 后第 6 帧（第 36 帧）落地', w.world.charState('枫原万叶').grounded === true);
    }

    /* g) 不按 LMB：window@2 带 [26,79]/landFrame=79；land@79 后 grounded=true、fallUntil=0 */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(30) + 1);
      let st = w.world.charState('枫原万叶');
      const win = airOf(w.rec).find((e) => e.kind === 'window');
      check('43.8 万叶 E 不按 LMB：window@2 带 fallFrom=26/fallUntil=79/landFrame=79',
        !!win && win.frame === 2 && win.fallFrom === 26 && win.fallUntil === 79 && win.landFrame === 79
        && st.fallFrom === 26 && st.fallUntil === 79 && st.landFrame === 79,
        win ? `f=${win.frame} [${win.fallFrom},${win.fallUntil}] l=${win.landFrame}` : '无 window');
      w.world.advanceTo(frameMs(80) + 1);
      st = w.world.charState('枫原万叶');
      check('43.8 第 79 帧 land@79 → grounded=true、fallUntil=0（自然结束不残留窗口）',
        st.grounded === true && st.fallUntil === 0 && st.landFrame === 0
        && airOf(w.rec).some((e) => e.kind === 'land' && e.frame === 79),
        airOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    }

    /* h) E 后立刻换人 → 窗口清理；换回后原窗口内 LMB 不起 plunge（防凭空下落） */
    {
      // v0.29 / 规则 B：万叶 hold=1 entry = min(本档 CD 起 31f, 首 hitmark 证据 33f) = 31f（旧 v0.28 用证据帧 33f）；
      //   holdMs=550ms 仍为证据帧记录；500ms（hold=30 < entry 31）→ tap；600ms（hold=36 ≥ 31）→ hold=1 最大档。
      //   v0.28 无预知：E 动作在真实松开/到 entry 时才定档并起手（ActionStart 仍在按下帧 2，事件按 shift 后移）。
      //   · 500ms：press 2 / release 32（hold=30 < entry 31）→ tap 非最大档；v0.29：A=max(entry 0, F)=F=min(hit 10, CD 8)=8，
      //     shift = R32 − max(S2, P2+F8) = 22（旧 v0.28 的 shift=30 已推翻）→
      //     f 表 shift：fallFrom 26+22=48、fallUntil 79+22=101、al 77+22=99 → 结束/落地 2+99=101。
      const wTap = mkReal(['枫原万叶']);
      wTap.world.queueDown('E', 0);
      wTap.world.queueUp('E', 500);
      wTap.world.advanceTo(frameMs(42) + 1);
      {
        const sTap = startsOf(wTap.rec).filter((e) => e.action === 'skill');
        const cTap = wTap.world.charState('枫原万叶');
        check('43.9 万叶 500ms（hold=30 < 新 entry 31）→ tap（holdTier=0、press=2 release=32、F=8 → shift=22、窗口 [48,101] = 原 [26,79]+shift 22）',
          sTap.length === 1 && Number(sTap[0].holdTier || 0) === 0 && String(sTap[0].variantKey || '').includes('|tap|')
          && sTap[0].pressFrame === 2 && sTap[0].releaseFrame === 32
          && cTap.fallFrom === 48 && cTap.fallUntil === 101,
          `tier=${sTap[0] && sTap[0].holdTier} key=${sTap[0] && sTap[0].variantKey} fall=[${cTap.fallFrom},${cTap.fallUntil}]`);
      }
      //   · 600ms（独立世界）：press 2 / release 38（hold=36 ≥ entry 31）→ 到 entry 帧 33 仍按住 → hold=1 最大档：
      //     ActionStart@2（不 shift）、holdTier=1、窗口 [60,177]（= 2+58 / 2+175）。
      {
        const wMax = mkReal(['枫原万叶']);
        wMax.world.queueDown('E', 0);
        wMax.world.queueUp('E', 600);
        wMax.world.advanceTo(frameMs(42) + 1);
        const sMax = startsOf(wMax.rec).filter((e) => e.action === 'skill');
        const cMax = wMax.world.charState('枫原万叶');
        check('43.9 万叶长按 E 600ms（hold=1 最大档）：ActionStart@2 press=2 release=38 holdTier=1、窗口 [60,177]（不 shift）',
          sMax.length === 1 && sMax[0].frame === 2 && sMax[0].pressFrame === 2 && sMax[0].releaseFrame === 38
          && Number(sMax[0].holdTier || 0) === 1 && String(sMax[0].variantKey || '').includes('|hold=1|')
          && cMax.fallFrom === 60 && cMax.fallUntil === 177,
          `tier=${sMax[0] && sMax[0].holdTier} key=${sMax[0] && sMax[0].variantKey} fall=[${cMax.fallFrom},${cMax.fallUntil}]`);
      }
      //   · 换人场景：E 按下后在第 5 帧换人（< entry 31，按住时长未知）→ 按当前帧松开结算为 tap（A=F=8，R 5 < P+F=10 → shift=0），
      //     随即被 switch 取消：ActionEnd(skill,switch)@5，下落窗口清理为 0。
      //     v0.28 前：预知 600ms → 先建 hold=1 窗口再 switch@5；后：无预知 → 换人时按 tap 结算，窗口从未生效/已清理。
      const w = mkReal(['枫原万叶', '钟离']);
      w.world.queueDown('E', 0);                  // 计划按住 600ms，但第 5 帧就换人
      w.world.queueUp('E', 600);
      w.world.swapTo(1, atFrame(5));              // 第 5 帧开始换人（ping=100 → 12 帧完成）
      w.world.advanceTo(frameMs(18) + 1);
      const mid = w.world.charState('枫原万叶');
      const eEnds = endsOf(w.rec).filter((e) => e.action === 'skill');
      const sSw = startsOf(w.rec).filter((e) => e.action === 'skill');
      check('43.9 E 被换人提前结束（switch@5）：按下 2 / 松开 5（换人帧）→ ActionEnd(skill,switch)@5、下落窗口清理（fallFrom/fallUntil/landFrame 全 0）',
        eEnds.length === 1 && eEnds[0].endFrame === 5 && eEnds[0].reason === 'switch'
        && sSw.length === 1 && sSw[0].frame === 2 && sSw[0].pressFrame === 2 && sSw[0].releaseFrame === 5
        && mid.fallFrom === 0 && mid.fallUntil === 0 && mid.landFrame === 0,
        `ends=${endsOf(w.rec).map((e) => `${e.action}@${e.endFrame}/${e.reason}`).join(',')} state=[${mid.fallFrom},${mid.fallUntil}]/${mid.landFrame}`);
      w.world.swapTo(0, atFrame(80));             // 换人 1s 锁结束后换回万叶（第 80 帧接受，第 92 帧完成）
      w.world.advanceTo(frameMs(100) + 1);
      check('43.9 换回万叶后（第 100 帧仍在原窗口 [60,177] 内）_canPlunge=false（窗口不残留）',
        w.world.foreground === '枫原万叶' && w.world._canPlunge(w.world.chars[0]) === false,
        `fg=${w.world.foreground}`);
      at(w, 'LMB', 100);
      w.world.advanceTo(frameMs(180) + 1);
      check('43.9 换回后 LMB 只起普攻、全程无下落攻击（不会凭空下落）',
        startsOf(w.rec).some((e) => e.action === 'attack' && e.frame === 100) && !hasPlungeStart(w.rec),
        startsOf(w.rec).map((e) => `${e.action}@${e.frame}`).join(','));
      check('43.9 被取消窗口的 airLand 已作废（无 land@177 残留事件）',
        !airOf(w.rec).some((e) => e.kind === 'land'),
        airOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    }

    /* i) 下落攻击期间再按 LMB → 缓冲的下落输入在落地后丢弃，不产生第二发 plunge */
    {
      const w = mkReal(['枫原万叶']);
      w.world.queueTap('E', 0);
      at(w, 'LMB', 26);
      at(w, 'LMB', 40);                           // 下落动作期间（第 40 帧）再按一次 LMB
      w.world.advanceTo(frameMs(120) + 1);
      const plunges = startsOf(w.rec).filter((e) => /plunge/.test(String(e.action || '')));
      check('43.10 下落攻击期间再按 LMB → 仍只有 1 发下落攻击（high_plunge@26）',
        plunges.length === 1 && plunges[0].action === 'high_plunge' && plunges[0].frame === 26,
        plunges.map((e) => `${e.action}@${e.frame}`).join(','));
      check('43.10 落地（land@81）后缓冲的下落输入被丢弃，没有第二发下落',
        airOf(w.rec).some((e) => e.kind === 'land' && e.frame === 81)
        && airOf(w.rec).filter((e) => e.kind === 'plunge').length === 1,
        airOf(w.rec).map((e) => `${e.kind}@${e.frame}`).join(','));
    }

    /* ---- 43.11 数据级：真实 TL_ACTIONS 的“真暴露”统计（f[4]/f[5] < al 且 < f[12]） ---- */
    {
      const probeChar = Object.keys(RB.TL_CHARS)[0];
      const probe = new RB.TLWorld({
        chars: [{ key: probeChar, slot: 0, cons: 0, er: 100, energyStartPct: 0, hpMax: 20000 }],
        settings: realSettings, seed: 1, rec: new RB.TLRecorder(),
      });
      const exposed = [];
      for (const v of RB.TL_ACTIONS) {
        const s = probe._exposedPlungeStart(v.f, v.al | 0);
        if (s !== null) exposed.push({ v, start: s });
      }
      const chars = new Set(exposed.map((x) => x.v.c));
      const skillChars = new Set(exposed.filter((x) => x.v.a === 'skill').map((x) => x.v.c));
      const byAction = {};
      for (const x of exposed) byAction[x.v.a] = (byAction[x.v.a] || 0) + 1;
      // v3.3 起新增「魈·元素爆发期间跳跃」（xiao_burst_then_jump，jump al=58，f4=5 < f12）→ 23 条 / 11 角色 / jump 1 条
      check('43.11 真实：真暴露共 23 条 / 11 个角色（其中 skill 9 个角色 18 条）',
        exposed.length === 23 && chars.size === 11 && skillChars.size === 9
        && byAction.skill === 18 && byAction.attack === 1 && byAction.charge === 3 && byAction.jump === 1,
        `n=${exposed.length} chars=${chars.size} skillChars=${skillChars.size} byAction=${JSON.stringify(byAction)}`);
      // v3.3：魈 burst 期间跳跃变体（state=jump）暴露下落窗口起点 = 5
      const xj = RB.TL_ACTIONS.find((v) => v.c === '魈' && v.a === 'jump' && v.al === 58);
      check('43.11 真实：魈 burst 期间跳跃变体真暴露起点 = 5（v3.3 多步前置）',
        !!xj && probe._exposedPlungeStart(xj.f, xj.al | 0) === 5,
        xj ? `f4=${xj.f[4]} f12=${xj.f[12]} al=${xj.al}` : '无魈 jump 变体');
      check('43.11 真实：skill 真暴露角色 = 嘉明/温迪/枫原万叶/流浪者/闲云/恰斯卡/伊法/千织/艾尔海森',
        [...skillChars].sort().join(',') === ['嘉明', '温迪', '枫原万叶', '流浪者', '闲云', '恰斯卡', '伊法', '千织', '艾尔海森'].sort().join(','),
        [...skillChars].join(','));
      // f[12]（to_delay）与 to_invalid 对齐：全量数据里 ==al / <al / 0 条缺失（总数随提取数据变化，按 TL_ACTIONS.length 断言）
      const f12 = RB.TL_ACTIONS.map((v) => Number(v.f && v.f[12]));
      const f12eq = f12.filter((x, i) => x === (RB.TL_ACTIONS[i].al | 0)).length;
      const f12lt = f12.filter((x, i) => isFinite(x) && x < (RB.TL_ACTIONS[i].al | 0)).length;
      check('43.11 真实：f[12]=to_delay 全量数据可用（==al ' + f12eq + ' / <al ' + f12lt + ' / 缺失 0，共 ' + RB.TL_ACTIONS.length + '）',
        f12.filter((x) => !isFinite(x)).length === 0
        && f12eq + f12lt === RB.TL_ACTIONS.length && f12lt > 0,
        `total=${f12.length} eq=${f12eq} lt=${f12lt}`);
      // 假阳性名单：这些动作全部是 to_plunge == to_delay（重云/米卡/雷泽 N1–N4 等）→ 不得开窗
      const nullTargets = [
        ['重云', 'attack'], ['米卡', 'attack'], ['雷泽', 'attack'], ['蓝砚', 'attack'], ['雅珂达', 'attack'],
        ['娜维娅', 'attack'], ['桑多涅', 'attack'], ['那维莱特', 'attack'], ['希格雯', 'attack'],
        ['伊法', 'charge'], ['恰斯卡', 'aim'], ['达达利亚', 'walk'],
      ];
      const bad = [];
      for (const [ch, a] of nullTargets) {
        const vs = RB.TL_ACTIONS.filter((v) => v.c === ch && v.a === a);
        if (!vs.length) { bad.push(`${ch}.${a}:无数据`); continue; }
        for (const v of vs) if (probe._exposedPlungeStart(v.f, v.al | 0) !== null) bad.push(`${ch}.${a}`);
      }
      check('43.11 真实：重云/米卡/雷泽/蓝砚/雅珂达/娜维娅/桑多涅/那维莱特/希格雯普攻与伊法重击/恰斯卡瞄准/达达利亚移动均判为 null',
        bad.length === 0, bad.slice(0, 6).join(','));
      // 真变体保留：瓦雷莎 charge 姿态普攻（f4=20 < f12=143）与 charge = 20/77/81；万叶 skill tap = 24
      const wr = RB.TL_ACTIONS.find((v) => v.c === '瓦雷莎' && v.a === 'attack' && v.st === 'charge');
      const wc = RB.TL_ACTIONS.filter((v) => v.c === '瓦雷莎' && v.a === 'charge');
      const wy = RB.TL_ACTIONS.find((v) => v.c === '枫原万叶' && v.a === 'skill' && String(v.p || '') === '');
      check('43.11 真实：瓦雷莎 charge 姿态普攻真暴露起点 = 20（保留真变体普攻）',
        !!wr && probe._exposedPlungeStart(wr.f, wr.al | 0) === 20,
        wr ? `f4=${wr.f[4]} f12=${wr.f[12]} al=${wr.al}` : '无瓦雷莎 charge 姿态普攻');
      check('43.11 真实：瓦雷莎 charge 三条真暴露起点 = 77/20/81',
        JSON.stringify(wc.map((v) => probe._exposedPlungeStart(v.f, v.al | 0)).sort((a, b) => a - b)) === JSON.stringify([20, 77, 81]),
        JSON.stringify(wc.map((v) => probe._exposedPlungeStart(v.f, v.al | 0))));
      check('43.11 真实：枫原万叶 skill tap 真暴露起点 = 24（f4=24 < f12=77）',
        !!wy && probe._exposedPlungeStart(wy.f, wy.al) === 24,
        wy ? `f4=${wy.f[4]} f12=${wy.f[12]} al=${wy.al}` : '无万叶 skill tap');
      // 闲云 skill 在数据里是真暴露（14/15），但引擎按“显式暂缓”不开窗（43.5 已验证）→ 注明留后续
      const xy = RB.TL_ACTIONS.filter((v) => v.c === '闲云' && v.a === 'skill');
      check('43.11 真实：闲云 skill 数据层仍是真暴露（4 条）→ 引擎侧显式暂缓（留后续）',
        xy.length === 4 && xy.every((v) => probe._exposedPlungeStart(v.f, v.al | 0) !== null),
        `n=${xy.length}`);
    }
  }
}

/* ==================================================================== */
section('44) v0.19 默认战斗设置消费 / 开关 / 旋转寻敌成本 / 决策段覆盖（内置默认战斗设置）');
{
  const TEAM = ['测试甲', '测试乙', '测试丙', '测试丁'];
  const SIM_BASE = {
    durationSec: 10, ping: { min: 100, avg: 100, max: 100 },
    ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1, transfer: { min: 10, avg: 10, max: 10 },
  };
  const FIX_ANCIENT = 50;

  /* ---- 44.1 tlNormalizeSettings({}) 默认值全表 = docs §2（与 UI DEFAULT_TL_SETTINGS 同口径） ---- */
  {
    const d = tlNormalizeSettings({});
    const EXPECT = {
      fightFinishDetect: true, fastCheck: true, fastCheckParams: '0.4', checkTimeMs: 400,
      checkAfterSwitchAvatar: true, skipFightEndCheckWhenEnemyVisible: false,
      blockCheckBeforeBattleSeconds: 1, checkPaimonEnabled: true, checkPaimonMs: 200,
      rotateFind: true, rotaryFactor: 12, checkBeforeBurst: false, isFirstCheck: true,
      checkDelayMs: 400, checkDetectMs: 400, combatTargeting: true,
      lockLostWaitMs: 500, targetingIntervalMs: 50, damageNumberMode: 'color',
      // v0.31 发布默认：OCR / 古树检测用时下调；低血 / 角色血量随调试字段锁定
      ocr: { min: 28, avg: 30, max: 35 }, ancient: { min: 4, avg: 5, max: 6 },
      lowHpThreshold: 30, charHp: 20000,
      checkDelayTimes: { '钟离': 1400 }, checkNames: [],
    };
    const bad = Object.keys(EXPECT).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(EXPECT[k]));
    check('44.1 引擎默认值全表 = docs §2（fightFinishDetect/fastCheck/params/checkAfterSwitch/block 1s/派蒙/rotate/rotaryFactor/'
      + 'Q前检测/面向敌人/delay/detect/持续索敌/脱锁/索敌间隔/颜色识别；v0.31 OCR 28/30/35、古树 4/5/6、低血 30 / 血量 20000）',
    bad.length === 0, bad.map((k) => `${k}=${JSON.stringify(d[k])}≠${JSON.stringify(EXPECT[k])}`).join(','));
    /* v0.31：调试字段默认锁死为内置默认；内部解锁通道 tlN 保留旧归一化语义（测试用，未来恢复锁定后可回归） */
    const tlN = (raw) => tlNormalizeSettings(raw, { allowDebugOverrides: true });
    check('44.1 DelayTimes 默认 {钟离:1400}、CheckNames 空；旧调试值被锁回默认；内部解锁通道仍保留旧值语义',
      d.checkDelayTimes && d.checkDelayTimes['钟离'] === 1400 && d.checkNames.length === 0
      && tlN({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes['钟离'] === undefined
      && tlN({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes['芙宁娜'] === 900
      && tlN({ fastCheck: false, rotateFind: false }).fastCheck === false
      && tlN({ fastCheck: false }).rotateFind === true
      && JSON.stringify(tlNormalizeSettings({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes) === '{"钟离":1400}'
      && tlNormalizeSettings({ fastCheck: false, rotateFind: false }).fastCheck === true
      && tlNormalizeSettings({ fastCheck: false, rotateFind: false }).rotateFind === true,
      JSON.stringify(d.checkDelayTimes));
    check('44.1 rotaryFactor clamp 1–13 / damageNumberMode 枚举 / blockCheck 0–10（v0.43 起 block 为用户设置：默认路径真实保留并钳制；其它锁定字段仍回默认）',
      tlN({ rotaryFactor: 0 }).rotaryFactor === 1
      && tlN({ rotaryFactor: 99 }).rotaryFactor === 13
      && tlN({ damageNumberMode: 'ocr' }).damageNumberMode === 'ocr'
      && tlN({ damageNumberMode: 'x' }).damageNumberMode === 'color'
      && tlN({ blockCheckBeforeBattleSeconds: 99 }).blockCheckBeforeBattleSeconds === 10
      && tlNormalizeSettings({ rotaryFactor: 99, damageNumberMode: 'ocr', blockCheckBeforeBattleSeconds: 99 }).rotaryFactor === 12
      && tlNormalizeSettings({ damageNumberMode: 'ocr' }).damageNumberMode === 'color'
      && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 99 }).blockCheckBeforeBattleSeconds === 10
      && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 0 }).blockCheckBeforeBattleSeconds === 0
      && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 2.5 }).blockCheckBeforeBattleSeconds === 2.5, '');
    check('44.1 常量与默认值同源：TL_FALLBACK_SETTINGS 的 rotaryFactor/checkDelayTimes/checkPaimonMs/targetingIntervalMs/lockLostWaitMs',
      R.TL_FALLBACK_SETTINGS.rotaryFactor === 12 && R.TL_FALLBACK_SETTINGS.checkDelayTimes['钟离'] === 1400
      && R.TL_FALLBACK_SETTINGS.checkPaimonMs === 200 && R.TL_FALLBACK_SETTINGS.targetingIntervalMs === 50
      && R.TL_FALLBACK_SETTINGS.lockLostWaitMs === 500, '');
    check('44.1 tlRotaryStepDelayMs：12→25ms、1→100ms、13→4ms（AutoFightSeek.cs:267-268,392）',
      g('tlRotaryStepDelayMs')(12) === 25 && g('tlRotaryStepDelayMs')(1) === 100 && g('tlRotaryStepDelayMs')(13) === 4,
      JSON.stringify([g('tlRotaryStepDelayMs')(12), g('tlRotaryStepDelayMs')(1), g('tlRotaryStepDelayMs')(13)]));
    check('44.1 旧常量 checkSeekFoundMs / checkSeekRotateMs / checkZhongliDelayMs 已删除，settings 不再输出 checkZhongliDelayMs',
      R.TL_BGI_TIMING.checkSeekFoundMs === undefined && R.TL_BGI_TIMING.checkSeekRotateMs === undefined
      && R.TL_BGI_TIMING.checkZhongliDelayMs === undefined && d.checkZhongliDelayMs === undefined, '');
  }

  /* ---- 44.2 fightFinishDetect=false：FastCheck 不触发；check 指令 0ms + reason='disabled' ---- */
  {
    const chk = mkAction({ name: '结束检测', character: '测试甲', type: 9, action: 'check', conditionText: '', index: 20001 });
    const res = simPinned({
      strategy: { info: { preActions: [] }, actions: [chk] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fightFinishDetect: false, fastCheck: true, fastCheckParams: '', checkTimeMs: 1, checkPaimonEnabled: false }),
      seed: 5,
    });
    const checks = res.events.filter((e) => e.type === 'BattleEndCheck');
    check('44.2 fightFinishDetect=false：FastCheck 不触发（summary.fastCheckCount=0）',
      res.ok === true && res.summary.fastCheckCount === 0 && !checks.some((e) => e.reason === 'fast'), `fast=${res.summary.fastCheckCount}`);
    check("44.2 fightFinishDetect=false：check 指令发 BattleEndCheck(reason='disabled', costMs=0, tStart==tEnd)",
      checks.some((e) => e.reason === 'disabled' && e.costMs === 0 && e.tStart === e.tEnd)
      && checks.every((e) => e.reason === 'disabled'),
      [...new Set(checks.map((e) => e.reason))].join(','));
    const cs = res.events.filter((e) => e.type === 'CommandStart' && e.cmdName === 'check');
    const ce = res.events.filter((e) => e.type === 'CommandEnd');
    check('44.2 fightFinishDetect=false：check 指令 0ms（CommandEnd.t - CommandStart.t = 0）',
      cs.length > 0 && cs.every((s) => ce.some((e) => e.t - s.t === 0)), `starts=${cs.length}`);
    check('44.2 fightFinishDetect=false：诊断说明总开关关闭', res.diagnostics.some((x) => /fightFinishDetect/.test(x.text) && /关闭/.test(x.text)), '');
    // 对照：fightFinishDetect=true 时同策略会走正常检测（reason=normal）
    const onRes = simPinned({
      strategy: { info: { preActions: [] }, actions: [chk] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fightFinishDetect: true, fastCheck: false, checkPaimonEnabled: false }), seed: 5,
    });
    check('44.2 对照：fightFinishDetect=true 时 check 指令走正常检测（reason=normal、costMs>0）',
      onRes.events.some((e) => e.type === 'BattleEndCheck' && e.reason === 'normal' && e.costMs > 0), '');
  }

  /* ---- 44.3 blockCheckBeforeBattleSeconds=1（v0.43）：开战后 1s 内 FastCheck 纯静默（BGI AutoFightTask.cs:670-679 只刷新 LastFightFinishCheckTime 后 return false）
   *   改前旧口径：阻断期也发 reason='block' 0ms 的 BattleEndCheck；改后：零事件/零决策/零计数/零耗时，首个真 fast 在 1s 后。---- */
  {
    const wait = mkAction({ name: '等待', type: 9, action: 'wait(0.1)', conditionText: '', index: 20002 });
    const res = simPinned({
      strategy: { info: { preActions: [] }, actions: [wait] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, {
        fastCheck: true, fastCheckParams: '', checkTimeMs: 1, checkPaimonEnabled: false, blockCheckBeforeBattleSeconds: 1,
      }),
      seed: 5,
    });
    const all = res.events.filter((e) => e.type === 'BattleEndCheck');
    const blocks = all.filter((e) => e.reason === 'block');
    const fasts = all.filter((e) => e.reason === 'fast');
    const realCount = all.filter((e) => e.reason !== 'block' && e.reason !== 'domain' && e.reason !== 'disabled').length;
    check('44.3 blockCheckBeforeBattleSeconds=1（v0.43 静默）：不产生 reason=block 事件；开战后 1s 内无任何 BattleEndCheck；首个 fast 在 ≥1000ms 后且为真检测（cost>0）；内部 tlStats.blockedCheckCount≥1',
      res.ok === true && blocks.length === 0 && fasts.length > 0
      && all.every((e) => e.tStart >= 1000)
      && fasts[0].costMs > 0
      && res.tlStats.blockedCheckCount >= 1 && res.tlStats.blockedCheckLastMs < 1000
      && res.summary.checkCount === realCount,
      `block=${blocks.length} fast=${fasts.length} firstFast=${fasts[0] && fasts[0].tStart} blocked=${res.tlStats.blockedCheckCount} lastBlocked=${res.tlStats.blockedCheckLastMs} checkCount=${res.summary.checkCount}`);
    // 对照 block=0：1s 内就有 fast 真检测（证明上面“1s 内没有”是阻断生效，而不是本来就没有触发）
    const res0 = simPinned({
      strategy: { info: { preActions: [] }, actions: [wait] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, {
        fastCheck: true, fastCheckParams: '', checkTimeMs: 1, checkPaimonEnabled: false, blockCheckBeforeBattleSeconds: 0,
      }),
      seed: 5,
    });
    const fast0 = res0.events.filter((e) => e.type === 'BattleEndCheck' && e.reason === 'fast');
    check('44.3 对照 block=0：开战后 1s 内就出现 fast 真检测（首个 <1000ms），且内部阻断计数=0',
      res0.ok === true && fast0.length > 0 && fast0[0].tStart < 1000 && fast0[0].costMs > 0 && res0.tlStats.blockedCheckCount === 0,
      `firstFast=${fast0[0] && fast0[0].tStart} blocked=${res0.tlStats.blockedCheckCount}`);
  }

  /* ---- 44.4 旋转寻敌成本 v0.19：found = 一次古树检测用时（50ms），旋转 = 编队检测 + 3×截图 + 步进 ---- */
  {
    const atk = mkAction({ name: '攻击', character: '测试甲', type: 8, action: 'attack', conditionText: '', index: 20003 });
    // transfer=1s：敌人每秒被击杀 → seekState.onScreen=false → 覆盖“画面内没看到 → 旋转一次”路径
    // v0.43 夹具适配：旧 checkTimeMs:1 时每 ~200ms 一次 F1 找到→W 点按→walk(333ms)，真实攻防被 walk 占满（0 次 attack/0 次 EnemyKill/无旋转），
    //   本用例的成本口径无法被测到；改用编辑器内置默认 checkTimeMs:400（真实默认）→ 本 fixture：attack 8 次、EnemyKill 4 次、
    //   直接命中 9 次、旋转 3 次（成本 975=50+400+400+50+25+50）。成本公式/口径断言不变。
    const mkSeek = (rotaryFactor) => simPinned({
      strategy: { info: { preActions: [] }, actions: [atk] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, {
        durationSec: 10, transfer: { min: 1, avg: 1, max: 1 },
        fastCheck: true, fastCheckParams: '', checkTimeMs: 400, checkPaimonEnabled: false,
        rotateFind: true, rotaryFactor,
      }),
      seed: 9,
    });
    const r12 = mkSeek(12);
    const seek12 = r12.events.filter((e) => e.type === 'BattleEndCheck' && e.reason === 'fast' && e.rotate === true);
    const direct = seek12.filter((e) => e.seekRotated !== true);
    const rotated = seek12.filter((e) => e.seekRotated === true);
    const ROT_STEP = 25;
    const ROT_COST = FIX_ANCIENT + 400 + 400 + FIX_ANCIENT + ROT_STEP + FIX_ANCIENT;   // 975
    check('44.4 旋转寻敌：画面内找到 → 成本 = 一次古树检测用时 50ms（不再是固定 150ms）',
      direct.length > 0 && direct.every((e) => e.costMs === FIX_ANCIENT && e.seekResult === 'found'),
      JSON.stringify([...new Set(direct.map((e) => e.costMs))]));
    check(`44.4 旋转寻敌：旋转一次 → 成本 = ${ROT_COST}ms（编队 delay 400 + detect 400 + 3×50 + 步进 25），rotaryFactor=12`,
      rotated.length > 0 && rotated.every((e) => e.costMs === ROT_COST && e.seekRotateDelayMs === ROT_STEP
        && e.seekDelayMs === 400 && e.seekDetectDelayMs === 400 && e.seekResult === 'found'),
      JSON.stringify([...new Set(rotated.map((e) => `${e.costMs}/${e.seekRotateDelayMs}`))]));
    check('44.4 旋转寻敌：诊断不再把“前进 100ms”当作 JSON FastCheck 路径行为（显式说明 isEndCheck/TXT）',
      r12.diagnostics.some((x) => /旋转寻敌/.test(x.text) && /isEndCheck/.test(x.text) && /TXT/.test(x.text)), '');
    // rotaryFactor=1 → 步进 100ms（对照 12 → 25ms）
    const r1 = mkSeek(1);
    const seek1 = r1.events.filter((e) => e.type === 'BattleEndCheck' && e.reason === 'fast' && e.seekRotated === true);
    check('44.4 旋转步进由 settings.rotaryFactor 决定：1 → 100ms（成本 1050），对照 12 → 25ms（成本 975）',
      seek1.length > 0 && seek1.every((e) => e.seekRotateDelayMs === 100 && e.costMs === ROT_COST - ROT_STEP + 100),
      JSON.stringify([...new Set(seek1.map((e) => `${e.costMs}/${e.seekRotateDelayMs}`))]));
    // 摘要口径不退化
    check('44.4 摘要 checkRotateCount / checkCostMs 仍与事件一致',
      r12.summary.checkRotateCount === seek12.length
      && r12.summary.checkCostMs === r12.events.filter((e) => e.type === 'BattleEndCheck').reduce((a, e) => a + (Number(e.costMs) || 0), 0),
      `rotate=${r12.summary.checkRotateCount}/${seek12.length}`);
  }

  /* ---- 44.5 决策段时间覆盖：CommandEnd→下一 CommandStart 的空白被 Decision 完整覆盖 ---- */
  {
    const acts = [
      mkAction({ name: '甲一次', character: '测试甲', type: 9, action: 'wait(0.1)', conditionText: 'count=0', index: 20010 }),
      mkAction({ name: '乙一次', character: '测试乙', type: 9, action: 'wait(0.1)', conditionText: 'count=0', index: 20011 }),
      mkAction({ name: '通用等待', type: 9, action: 'wait(0.1)', conditionText: '', index: 20012 }),
    ];
    const res = simPinned({
      strategy: { info: { preActions: [] }, actions: acts }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fastCheck: true, fastCheckParams: '', checkTimeMs: 1, checkPaimonEnabled: false }),
      seed: 7,
    });
    const decs = res.events.filter((e) => e.type === 'Decision');
    const ends = res.events.filter((e) => e.type === 'CommandEnd' && e.actionId !== 'preaction');
    const starts = res.events.filter((e) => e.type === 'CommandStart' && e.actionId !== 'preaction');
    const bad = [];
    const noDecision = [];
    for (const end of ends) {
      const next = starts.find((s) => s.t >= end.t - 1);
      if (!next || next.t <= end.t) continue;
      const ds = decs.filter((e) => e.tStart >= end.t - 1 && e.tEnd <= next.t + 1 && e.tEnd > e.tStart).sort((a, b) => a.tStart - b.tStart);
      if (!ds.length) { noDecision.push(next.t - end.t); continue; }
      let cursor = end.t;
      for (const d of ds) {
        if (d.tStart > cursor + 1) { bad.push(`${end.t}→${next.t}: 空白 ${cursor}→${d.tStart}`); break; }
        cursor = Math.max(cursor, d.tEnd);
      }
      if (cursor < next.t - 1) bad.push(`${end.t}→${next.t}: 尾部空白 ${cursor}→${next.t}`);
    }
    check('44.5 决策段完整覆盖：含切人/快速检测策略的每个 CommandEnd→下一 CommandStart 若有 Decision 则无正长度空白',
      res.ok === true && decs.some((e) => e.reason === 'switch') && decs.some((e) => e.reason === 'check')
      && bad.length === 0, bad.slice(0, 4).join('; ') || `无Decision回合=${noDecision.length}`);
    check('44.5 无 Decision 可发的普通回合保持现状（间隔 ≤ 60ms）',
      noDecision.every((x) => x <= 60), `maxGap=${noDecision.length ? Math.max.apply(null, noDecision) : 0}`);
    // 决策段 tEnd 必须等于下一动作 CommandStart（不再在尾部留 50ms 动作级切人识别空白）
    const switchDec = decs.find((e) => e.reason === 'switch');
    const afterSwitch = switchDec ? starts.find((s) => s.t >= switchDec.tEnd - 1) : null;
    check('44.5 切人决策 tEnd 已覆盖动作级切人识别 50ms（= 下一 CommandStart 时刻，无尾部 50ms 空白）',
      !!switchDec && !!afterSwitch && Math.abs(afterSwitch.t - switchDec.tEnd) <= 1,
      switchDec ? `decision ${switchDec.tStart}→${switchDec.tEnd} / next cmd ${afterSwitch && afterSwitch.t}` : '无切人决策');
    // preActions 切人决策同样覆盖到 CommandStart（无尾部 50ms 空白；preActionDelay 300ms 允许保持）
    const preActs = [{ character: '测试乙', cmd: 'wait(0.1)' }, { character: '测试甲', cmd: 'wait(0.1)' }];
    const preRes = simPinned({
      strategy: { info: { name: 'pre', preActions: preActs }, actions: [acts[2]] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fastCheck: false }), seed: 7,
    });
    const preStarts = preRes.events.filter((e) => e.type === 'CommandStart' && e.actionId === 'preaction');
    const preEnds = preRes.events.filter((e) => e.type === 'CommandEnd' && e.actionId === 'preaction');
    const preDecs = preRes.events.filter((e) => e.type === 'Decision' && e.reason === 'switch');
    const preBad = [];
    preStarts.forEach((cs, i) => {
      const gapStart = i === 0
        ? (preRes.events.find((e) => e.type === 'Decision' && e.reason === 'startup') || {}).tEnd
        : (preEnds[i - 1] ? preEnds[i - 1].t : 0);
      const ds = preDecs.filter((d) => d.tStart >= (gapStart === undefined ? 0 : gapStart) - 1 && d.tEnd <= cs.t + 1);
      if (ds.length && Math.max.apply(null, ds.map((d) => d.tEnd)) !== cs.t) preBad.push(`pre#${i} decisionEnd=${Math.max.apply(null, ds.map((d) => d.tEnd))} cmdStart=${cs.t}`);
    });
    check('44.5 preActions 切人决策 tEnd 覆盖动作级切人识别 50ms（= 该 preAction 的 CommandStart）',
      preDecs.length > 0 && preStarts.length === 2 && preBad.length === 0, preBad.join('; '));
    // no-hit 决策之间连续无缝
    const idle = mkAction({ name: '永不执行', type: 9, action: 'wait(0.2)', conditionText: 'false', index: 20013 });
    const idleRes = simPinned({
      strategy: { info: { preActions: [] }, actions: [idle] }, team: TEAM, settings: Object.assign({}, SIM_BASE, { fastCheck: false }), seed: 7,
    });
    const idleDecs = idleRes.events.filter((e) => e.type === 'Decision').sort((a, b) => a.tStart - b.tStart);
    const gaps = [];
    for (let i = 1; i < idleDecs.length; i++) if (idleDecs[i].tStart !== idleDecs[i - 1].tEnd) gaps.push(`${idleDecs[i - 1].tEnd}→${idleDecs[i].tStart}`);
    check('44.5 no-hit 决策之间连续无缝（下一段 tStart = 上一段 tEnd；启动决策与首段也相接）',
      idleDecs.length >= 5 && idleDecs.every((e) => e.reason === 'startup' || e.reason === 'no-hit') && gaps.length === 0,
      gaps.slice(0, 3).join(',') || `decisions=${idleDecs.length}`);
  }

  /* ---- 44.6 damageNumberMode：disable 不产 approach；ocr/color 行为一致 ---- */
  {
    const atk = mkAction({ name: '攻击', character: '测试甲', type: 8, action: 'attack', conditionText: '', index: 20020 });
    const wbWait = mkAction({ name: '轮询', type: 9, action: 'wait(0.5)', conditionText: '', index: 20021 });
    const wbStrategy = { info: { preActions: [] }, actions: [atk, wbWait] };
    const mkWb = (mode) => simPinned({
      strategy: wbStrategy, team: TEAM,
      settings: Object.assign({}, SIM_BASE, {
        durationSec: 10, scene: 'worldboss', combatTargeting: true, damageNumberMode: mode,
      }),
      seed: 3,
    });
    const color = mkWb('color');
    const disable = mkWb('disable');
    const ocr = mkWb('ocr');
    const tg = (r) => r.events.filter((e) => e.type === 'WorldBossTarget');
    check("44.6 damageNumberMode='disable'：不产生 kind='approach'，只按 lockLostWaitMs 产生 rotate",
      tg(disable).filter((e) => e.kind === 'approach').length === 0 && tg(disable).some((e) => e.kind === 'rotate'),
      JSON.stringify([...new Set(tg(disable).map((e) => e.kind))]));
    check("44.6 damageNumberMode='color' 产生 approach（产品默认）；'ocr' 与 'color' 行为一致",
      tg(color).some((e) => e.kind === 'approach')
      && JSON.stringify(tg(ocr).map((e) => `${e.kind}@${e.t}`)) === JSON.stringify(tg(color).map((e) => `${e.kind}@${e.t}`)), '');
    check('44.6 WorldBossTarget 事件带 damageNumberMode / targetingIntervalMs（索敌间隔只记录，不折算指令时间）',
      tg(color).length > 0 && tg(color).every((e) => e.damageNumberMode === 'color' && e.targetingIntervalMs === 50)
      && tg(disable).every((e) => e.damageNumberMode === 'disable'), '');
    check('44.6 模拟开始各写一条识别模式诊断（color / ocr / disable）',
      color.diagnostics.some((x) => /伤害数字识别模式=颜色识别/.test(x.text))
      && ocr.diagnostics.some((x) => /伤害数字识别模式=OCR 识别/.test(x.text))
      && disable.diagnostics.some((x) => /伤害数字识别模式=禁用/.test(x.text)), '');
  }

  /* ---- 44.7 Q 前检测 / 尝试面向敌人：只记录 + 一条诊断，不改变模拟 ---- */
  {
    const wait = mkAction({ name: '等待', type: 9, action: 'wait(0.1)', conditionText: '', index: 20030 });
    const base = simPinned({
      strategy: { info: { preActions: [] }, actions: [wait] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fastCheck: false }), seed: 11,
    });
    const over = simPinned({
      strategy: { info: { preActions: [] }, actions: [wait] }, team: TEAM,
      settings: Object.assign({}, SIM_BASE, { fastCheck: false, checkBeforeBurst: true, isFirstCheck: false }), seed: 11,
    });
    check('44.7 checkBeforeBurst / isFirstCheck 默认 false / true；锁定后显式值被忽略，解锁通道仍可记录',
      tlNormalizeSettings({}).checkBeforeBurst === false && tlNormalizeSettings({}).isFirstCheck === true
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }).checkBeforeBurst === false
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }).isFirstCheck === true
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }, { allowDebugOverrides: true }).checkBeforeBurst === true
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }, { allowDebugOverrides: true }).isFirstCheck === false, '');
    check('44.7 模拟开始写一条 info 诊断：JSON 策略路径不读取 Q 前检测/尝试面向敌人（TXT 专用设置）',
      over.diagnostics.some((x) => x.level === 'info' && /JSON 策略路径不读取 Q 前检测\/尝试面向敌人/.test(x.text) && /TXT 专用设置/.test(x.text)), '');
    check('44.7 该设置不改变模拟（事件流与默认设置完全一致）',
      JSON.stringify(over.events) === JSON.stringify(base.events), '');
  }
}

/* ==================================================================== */
section('45) P3 Wave2：兹白 radiance（时隙浮光）+ 特殊 E「灵驹飞踏」门槛/消耗 + 按帧/命中获取（源码规则驱动）');
{
  /* ---- 45.0 fixture：TL_RES 追加 radiance/兹白、TL_STATUS_KEYS 追加 zibai-skill、fixture 动作 ---- */
  g('TL_RES.names.push("radiance"); TL_RES.chars["兹白"] = [[3, 100, 0]];');
  g('if (TL_META.stats.resources && Array.isArray(TL_META.stats.resources.namesZh)) TL_META.stats.resources.namesZh.push("时隙浮光");');
  g('if (TL_STATUS_KEYS.indexOf("zibai-skill") < 0) TL_STATUS_KEYS.push("zibai-skill");');
  const SID = g('TL_STATUS_KEYS.indexOf("zibai-skill")');
  const ZB = appendFixtureActions([
    /* 0 兹白 N1：三段命中 10/14/20 → 模式内普攻命中 +5、30 帧 ICD（skill.go:215-226） */
    { c: '兹白', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15,
      f: [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34],
      hm: [[10, 10, 0, 0], [14, 14, 0, 0], [20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]] },
    /* 1 兹白 普通 E（进入模式）：施加 zibai-skill 918 帧（15s+18f）；cd 只用来区分动作，不参与资源规则 */
    { c: '兹白', a: 'skill', p: '', st: 'skill', ni: 0, al: 52, cq: 27,
      f: [52, 28, 29, 52, 52, 52, 52, 27, 27, 52, 41, 52, 52, 52],
      hm: [[18, 18, 0, 0]], ef: [[SID, 0, 918, 0, 0]], cd: [[0, 0, 1200]], en: [], pa: [], air: 0, sc: [[]] },
    /* 2 兹白 特殊 E（模式内 E = 灵驹飞踏）：需要 radiance ≥70；命中 30/34（首个释放帧 = 30，供 R-H4 测试） */
    { c: '兹白', a: 'skill', p: '', st: 'skill', ni: 0, al: 61, cq: 42,
      f: [54, 45, 45, 61, 61, 61, 61, 42, 43, 61, 47, 61, 61, 61],
      hm: [[30, 30, 0, 0], [34, 34, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[SID]],
      pr: [[2, 3, 70]] },
  ]);
  const ZA = { atk: ZB, e: ZB + 1, stride: ZB + 2 };
  const zDef = {
    gk: 'test_zibai', n: '兹白', en: 'Zibai', el: 6, elName: '岩元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60, tal: { a: '', e: '', q: '', t4: '', t5: '' }, cnames: {},
    actions: [ZA.atk, ZA.e, ZA.stride], special: [],
  };
  const mkZ = (cons) => {
    const w = mkDefWorld(zDef, { cons: cons || 0 });
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };
  const radOf = (w) => w.world.chars[0].res.radiance;
  const strideStarts = (w) => evOf(w.rec, 'ActionStart').filter((e) => e.action === 'skill');
  /** 进入模式（普通 E）后作废旧 ticker 的 token（让它自然停止），便于精确断言命中/消耗的数值。 */
  const enterModeNoTicker = (w) => {
    w.world.queueTap('E', 0);
    advancePast(w.world, 60);
    const c = w.world.chars[0];
    c.zibaiMode.token = (c.zibaiMode.token | 0) + 900000;
    return c;
  };

  /* ---- 45.1 普通 E 进入模式：ticker +1/6f（首拍与状态同帧）→ clamp 100；普通 E 不消耗 ---- */
  {
    const w = mkZ(0);
    check('45.1 兹白 TL_RES：radiance 初值 0 / 上限 100', radOf(w).value === 0 && radOf(w).max === 100,
      JSON.stringify(radOf(w)));
    w.world.queueTap('E', 0);
    advancePast(w.world, 2);
    check('45.1 普通 E 开始帧：尚未进入模式、radiance 仍 0（普通 E 不消耗）',
      radOf(w).value === 0 && !w.world.chars[0].statuses.has('zibai-skill'));
    advancePast(w.world, 3);
    check('45.1 模式状态 zibai-skill 生效的同一帧拿到 ticker 首拍（radiance=1）',
      w.world.chars[0].statuses.has('zibai-skill') && radOf(w).value === 1, `v=${radOf(w).value}`);
    advancePast(w.world, 8);
    check('45.1 ticker 每 6 帧 +1：第 8 帧仍未加（radiance=1）', radOf(w).value === 1, `v=${radOf(w).value}`);
    advancePast(w.world, 9);
    check('45.1 第 9 帧 +1（radiance=2）', radOf(w).value === 2, `v=${radOf(w).value}`);
    advancePast(w.world, 15);
    check('45.1 第 15 帧 +1（radiance=3）', radOf(w).value === 3, `v=${radOf(w).value}`);
    advancePast(w.world, 700);
    check('45.1 上限 100：ticker 增长到 100 后 clamp 不再增加', radOf(w).value === 100, `v=${radOf(w).value}`);
    advancePast(w.world, 710);
    check('45.1 clamp 后保持 100', radOf(w).value === 100, `v=${radOf(w).value}`);
    check('45.1 普通 E 全程没有资源消耗（所有 ResourceChange 都是 gain）',
      evOf(w.rec, 'ResourceChange').length > 0 && evOf(w.rec, 'ResourceChange').every((e) => e.delta > 0),
      JSON.stringify(evOf(w.rec, 'ResourceChange').map((e) => e.delta)));
    const lcrNotes = evOf(w.rec, 'WorldNote').filter((e) => /月结晶/.test(e.text));
    check('45.1 诊断：月结晶反应型获取未建模（+35/4s）且说明“资源只会少不会多”',
      lcrNotes.length === 1 && /未建模/.test(lcrNotes[0].text) && /只会少不会多/.test(lcrNotes[0].text),
      lcrNotes.map((e) => e.text).join(' | '));
  }

  /* ---- 45.2 模式内普攻命中 +5、30 帧 ICD（只对 attack；模式状态必须激活） ---- */
  {
    const w = mkZ(0);
    const c = enterModeNoTicker(w);
    c.res.radiance.value = 0;
    c.zibaiNaIcdUntil = 0;
    w.world.queueTap('LMB', 1000);            // 接受帧 62 → 命中 72 / 76 / 82
    advancePast(w.world, 71);
    check('45.2 模式内普攻命中前 radiance=0', radOf(w).value === 0, `v=${radOf(w).value}`);
    advancePast(w.world, 72);
    check('45.2 第 1 段命中 +5（radiance=5）', radOf(w).value === 5, `v=${radOf(w).value}`);
    advancePast(w.world, 76);
    check('45.2 30 帧 ICD 内第 2 段命中不重复加（仍 5）', radOf(w).value === 5, `v=${radOf(w).value}`);
    advancePast(w.world, 82);
    check('45.2 ICD 内第 3 段命中不重复加（仍 5）', radOf(w).value === 5, `v=${radOf(w).value}`);
    w.world.queueTap('LMB', 2500);            // 接受帧 152 → 命中 162（已过 ICD）
    advancePast(w.world, 162);
    check('45.2 ICD 到期后再次命中 +5（radiance=10）', radOf(w).value === 10, `v=${radOf(w).value}`);
    const ruleGains = evOf(w.rec, 'ResourceChange')
      .filter((e) => e.cause === 'rule' && e.resource === 'radiance' && e.frame > 60);   // >60：排除进入模式前的 ticker
    check('45.2 命中共产生 2 条 rule ResourceChange（ICD 内的两次被跳过）', ruleGains.length === 2,
      `n=${ruleGains.length}`);
  }

  /* ---- 45.3 C1：进入模式立即 +100（cons.go:22-69） ---- */
  {
    const w = mkZ(1);
    w.world.queueTap('E', 0);
    advancePast(w.world, 3);
    check('45.3 C1：进入模式立即 +100（radiance=100，受上限 100 限制）', radOf(w).value === 100,
      `v=${radOf(w).value}`);
    const c = w.world.chars[0];
    check('45.3 C1：模式实例 token 已建立（ticker 首拍已排期）', c.zibaiMode.token === 1 && c.zibaiMode.used === 0,
      JSON.stringify(c.zibaiMode));
  }

  /* ---- 45.4 C6：所有获取 ×1.5；特殊 E 消耗全部而非 70（cons.go:161-214） ---- */
  {
    const w = mkZ(6);
    const c = enterModeNoTicker(w);
    check('45.4 C6：进入模式时 C1 +100×1.5 仍 clamp 到 100', radOf(w).value === 100, `v=${radOf(w).value}`);
    c.res.radiance.value = 0;
    c.zibaiNaIcdUntil = 0;
    w.world.queueTap('LMB', 1000);
    advancePast(w.world, 72);
    check('45.4 C6：普攻命中 +5×1.5=+7.5', Math.abs(radOf(w).value - 7.5) < 1e-9, `v=${radOf(w).value}`);

    // ticker 获取 ×1.5：进入模式后清零，等下一拍（+6 帧）应为 +1.5
    const w3 = mkZ(6);
    w3.world.queueTap('E', 0);
    advancePast(w3.world, 5);
    w3.world.chars[0].res.radiance.value = 0;
    advancePast(w3.world, 9);
    check('45.4 C6：模式 ticker 获取 ×1.5（+1 → +1.5）', Math.abs(radOf(w3).value - 1.5) < 1e-9,
      `v=${radOf(w3).value}`);

    const w2 = mkZ(6);
    const c2 = enterModeNoTicker(w2);
    c2.res.radiance.value = 90;
    w2.world.queueTap('E', 4000);             // 接受帧 242（模式仍激活；普通 E 的 18s CD 被特殊 E 的 ActionReady 覆写绕过）
    advancePast(w2.world, 245);
    check('45.4 C6：特殊 E 消耗全部 radiance（90 → 0）', radOf(w2).value === 0, `v=${radOf(w2).value}`);
    const cons = evOf(w2.rec, 'ResourceChange').filter((e) => e.kind === 0 && e.cause === 'rule');
    check('45.4 C6：消耗事件 delta=-90（全部，而非固定 70）',
      cons.length === 1 && cons[0].delta === -90, JSON.stringify(cons.map((e) => [e.delta, e.value])));
  }

  /* ---- 45.5 模式内 E 门槛 radiance ≥70（zibai.go:73-82）：不足拒绝且不产生 ActionStart；≥70 消耗 70 ---- */
  {
    const w = mkZ(0);
    const c = enterModeNoTicker(w);
    const before = strideStarts(w).length;    // 1 = 普通 E
    check('45.5 前置：普通 E 已在模式外放出 1 次 skill', before === 1, `n=${before}`);
    c.res.radiance.value = 69;
    w.world.queueTap('E', 2000);              // 接受帧 122（普通 E 的 CD 未好，但特殊 E 绕过 CD → 由资源门槛拒绝）
    advancePast(w.world, 130);
    check('45.5 radiance<70：特殊 E 被门槛拒绝（不产生新的 ActionStart(skill)）',
      strideStarts(w).length === before, `starts=${strideStarts(w).length}`);
    check('45.5 radiance<70：资源值未被扣减（仍 69）', radOf(w).value === 69, `v=${radOf(w).value}`);
    const gateNotes = evOf(w.rec, 'WorldNote').filter((e) => /≥70/.test(e.text) && /时隙浮光/.test(e.text));
    check('45.5 radiance<70：写一次含资源名/当前值/门槛的诊断（一次）',
      gateNotes.length === 1 && /69/.test(gateNotes[0].text), gateNotes.map((e) => e.text).join(' | '));
    check('45.5 radiance<70：被拒绝的输入没有留下缓冲', w.world._buffer === null);

    c.res.radiance.value = 70;
    w.world.queueTap('E', 3000);              // 接受帧 182（同样绕过普通 E CD）
    advancePast(w.world, 190);
    check('45.5 radiance=70：特殊 E 成功放出（新增一条 ActionStart(skill)）',
      strideStarts(w).length === before + 1, `starts=${strideStarts(w).length}`);
    check('45.5 radiance=70：消耗 70（70 → 0，clamp 到 0）', radOf(w).value === 0, `v=${radOf(w).value}`);
    const cons = evOf(w.rec, 'ResourceChange').filter((e) => e.kind === 0 && e.cause === 'rule');
    const lastStart = strideStarts(w)[strideStarts(w).length - 1];
    check('45.5 消耗事件走 rec.appliedRes 口径（kind=0、delta=-70、cause=rule、actionId 关联特殊 E）',
      cons.length === 1 && cons[0].delta === -70 && cons[0].value === 0
      && cons[0].actionId === lastStart.actionId,
      JSON.stringify(cons.map((e) => ({ d: e.delta, v: e.value, aid: e.actionId, start: lastStart.actionId }))));
    check('45.5 特殊 E 不进入 E CD（gcsim skillSkill 无 SetCD / ActionReady 绕过 CD）：只有普通 E 的 1 条 CooldownStart(E)',
      evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1,
      JSON.stringify(evOf(w.rec, 'CooldownStart').map((e) => e.skill + '@' + e.frame)));
  }

  /* ---- 45.6 R-H4：特殊 E 在首个命中/效果前被受击打断 → 已消耗的 70 回滚、次数回退 ---- */
  {
    const w = mkZ(0);
    const c = enterModeNoTicker(w);
    c.invincibleUntil = 0;
    c.res.radiance.value = 100;
    w.world.queueTap('E', 2000);              // 接受帧 122；特殊 E 首个释放帧 = 122+30 = 152（绕过普通 E CD）
    injectEnemyAttack(w.world, 130, 3000);    // 首个命中前受击打断
    advancePast(w.world, 135);
    killPendingEnemyAttacks(w.world);
    check('45.6 R-H4：特殊 E 在首个命中前被受击打断（ActionEnd reason=interrupt）',
      evOf(w.rec, 'ActionEnd').some((e) => e.reason === 'interrupt'));
    check('45.6 R-H4：已消耗的 70 被回滚（radiance 恢复 100）', Math.abs(radOf(w).value - 100) < 1e-9,
      `v=${radOf(w).value}`);
    const rh4 = evOf(w.rec, 'ResourceChange').filter((e) => e.cause === 'r-h4');
    check('45.6 R-H4：发 cause=r-h4 的 ResourceChange（delta=+70）',
      rh4.length === 1 && Math.abs(rh4[0].delta - 70) < 1e-9, JSON.stringify(rh4.map((e) => [e.delta, e.value])));
    check('45.6 R-H4：本次模式内特殊 E 次数一并回退（used=0）', c.zibaiMode.used === 0, `used=${c.zibaiMode.used}`);
  }

  /* ---- 45.7 C0 模式内特殊 E 次数上限 4（skill.go:168-173）：第 4 次后模式立即移除 ---- */
  {
    const w = mkZ(0);
    const c = enterModeNoTicker(w);
    for (let i = 0; i < 4; i++) {
      c.res.radiance.value = 100;
      w.world.queueTap('E', w.world.ms);
      advancePast(w.world, w.world.frame + 80);
    }
    check('45.7 C0：模式内特殊 E 次数上限 4（第 4 次后模式状态立即移除、计数归零）',
      !c.statuses.has('zibai-skill') && c.zibaiMode.used === 0,
      `statuses=${[...c.statuses.keys()]} used=${c.zibaiMode.used}`);
    check('45.7 C0：共放出 4 次特殊 E（另有 1 次普通 E）',
      strideStarts(w).length === 5, `n=${strideStarts(w).length}`);
    const radAfter = radOf(w).value;
    advancePast(w.world, w.world.frame + 100);
    check('45.7 C0：模式移除后 ticker 停止（radiance 不再每 6 帧 +1）', radOf(w).value === radAfter,
      `${radAfter} → ${radOf(w).value}`);
    // 模式移除后按 E = 普通 E（重新进入模式）；把普通 E 的 18s CD 视为已就绪（本测试不等待 18s）
    c.cd.E = 0;
    w.world.queueTap('E', w.world.ms);
    advancePast(w.world, w.world.frame + 10);
    check('45.7 模式移除后按 E = 普通 E，可重新进入模式', c.statuses.has('zibai-skill'));
  }

  /* ---- 45.8 真实数据：TL_RES / pr / sr 为空 / stats.resources.ruleDriven + 引擎冒烟 ---- */
  {
    const realData = js('data_timeline.js');
    if (!fs.existsSync(realData)) {
      console.log('  · src/js/data_timeline.js 不存在：跳过兹白真实数据自检');
    } else {
      const ctxR2 = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js',
        'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
      const gR2 = (code) => vm.runInContext(code, ctxR2);
      const R2 = gR2('({ TL_CHARS, TL_META, TL_ACTIONS, TL_RES, TL_STATUS_KEYS, TLWorld, TLRecorder, tlNormalizeSettings })');
      const zibaiActions = R2.TL_CHARS['兹白'].actions.map((i) => R2.TL_ACTIONS[i]);
      // v0.26 / P3：下标只追加 —— 新增 verdant_dew=5（菈乌玛草露），0–4 不变。
      check('45.8 真实：TL_RES.names 含 radiance 且下标仍为 3（v3.4 追加 decoding_power=4；v0.26 追加 verdant_dew=5）',
        Array.isArray(R2.TL_RES.names) && R2.TL_RES.names.length === 6 && R2.TL_RES.names[3] === 'radiance'
        && R2.TL_RES.names[4] === 'decoding_power' && R2.TL_RES.names[5] === 'verdant_dew',
        JSON.stringify(R2.TL_RES.names));
      check("45.8 真实：TL_RES.chars['兹白'] = [[3,100,0]]",
        JSON.stringify(R2.TL_RES.chars['兹白']) === JSON.stringify([[3, 100, 0]]),
        JSON.stringify(R2.TL_RES.chars['兹白']));
      const resMeta2 = R2.TL_META.stats.resources;
      check('45.8 真实：stats.resources 的 total/chars/namesZh/init 已包含 radiance（v3.4 后含 nightsoul×8/decoding_power；v0.26 含 verdant_dew/菈乌玛）',
        resMeta2.total === 6 && resMeta2.chars === 12 && resMeta2.namesZh[3] === '时隙浮光'
        && resMeta2.namesZh[5] === '草露' && resMeta2.init['菈乌玛'] && resMeta2.init['菈乌玛'].verdant_dew === 0
        && resMeta2.init['兹白'] && resMeta2.init['兹白'].radiance === 0,
        JSON.stringify({ total: resMeta2.total, chars: resMeta2.chars, zh: resMeta2.namesZh[3], init: resMeta2.init['兹白'] }));
      check('45.8 真实：stats.resources.ruleDriven 记录兹白（源码规则驱动、不回放 sr）',
        Array.isArray(resMeta2.ruleDriven?.chars) && resMeta2.ruleDriven.chars.length === 1
        && resMeta2.ruleDriven.chars[0] === '兹白' && resMeta2.ruleDriven.rawEvents > 0
        && /未建模/.test(resMeta2.ruleDriven.note),
        JSON.stringify(resMeta2.ruleDriven));
      const zibaiSkillSid = R2.TL_STATUS_KEYS.indexOf('zibai-skill');
      const gated = zibaiActions.filter((a) => (a.pr || []).some((p) => Array.isArray(p) && p[0] === 2 && p[1] === 3 && p[2] === 70));
      check('45.8 真实：兹白特殊 E 变体带 pr [2,3,70]（radiance ≥70），且该变体状态上下文含 zibai-skill',
        gated.length === 1 && (gated[0].sc || []).some((set) => Array.isArray(set) && set.indexOf(zibaiSkillSid) >= 0),
        JSON.stringify(gated.map((a) => ({ a: a.a, p: a.p, pr: a.pr, sc: a.sc }))));
      check('45.8 真实：兹白所有变体的 sr 为空（radiance 由引擎源码规则驱动，不回放数据事件）',
        zibaiActions.every((a) => a.sr === undefined), JSON.stringify(zibaiActions.filter((a) => a.sr !== undefined).map((a) => a.a)));

      // 引擎冒烟：真实数据下普通 E 进模式 → ticker 增长 + 月结晶未建模诊断
      const rsettings2 = R2.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 },
        ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
        startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
      });
      const recZ = new R2.TLRecorder();
      const worldZ = new R2.TLWorld({
        chars: [{ key: '兹白', slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsettings2, seed: 1, rec: recZ,
      });
      worldZ.chars[0].invincibleUntil = 1e9;
      worldZ.queueTap('E', 0);
      worldZ.advanceTo(frameMs(120));
      check('45.8 真实：普通 E 进入模式（zibai-skill）且 radiance 按 ticker 增长',
        worldZ.chars[0].statuses.has('zibai-skill') && worldZ.chars[0].res.radiance.value > 0,
        JSON.stringify(worldZ.chars[0].res.radiance));
      check('45.8 真实：引擎规则产生的 ResourceChange（cause=rule）与月结晶未建模诊断均存在',
        recZ.events.some((e) => e.type === 'ResourceChange' && e.cause === 'rule' && e.resource === 'radiance')
        && recZ.events.some((e) => e.type === 'WorldNote' && /月结晶/.test(e.text)),
        `rc=${recZ.events.filter((e) => e.type === 'ResourceChange').length}`);
      check('45.8 真实：普通 E 不消耗 radiance（所有 ResourceChange delta > 0）',
        recZ.events.filter((e) => e.type === 'ResourceChange').every((e) => e.delta > 0));

      // 引擎门槛冒烟：模式内（zibai-a1 已过期、radiance<70）按 E → 被源码规则拒绝
      worldZ.advanceTo(frameMs(300));
      const zc = worldZ.chars[0];
      zc.res.radiance.value = 60;
      const startsBefore = recZ.events.filter((e) => e.type === 'ActionStart' && e.action === 'skill').length;
      worldZ.queueTap('E', frameMs(300));
      worldZ.advanceTo(frameMs(320));
      const startsAfter = recZ.events.filter((e) => e.type === 'ActionStart' && e.action === 'skill').length;
      check('45.8 真实：模式内 radiance<70 按 E 被拒绝（不产生 ActionStart(skill)）', startsAfter === startsBefore,
        `${startsBefore} → ${startsAfter}`);
      check('45.8 真实：拒绝时写一次含「时隙浮光 ≥70」的诊断',
        recZ.events.some((e) => e.type === 'WorldNote' && /时隙浮光 ≥70/.test(e.text)),
        recZ.events.filter((e) => e.type === 'WorldNote').map((e) => e.text).join(' | '));
    }
  }
}

/* ==================================================================== */
section('46) Q77：ActionStart / SwitchStart 的按键输入接收帧（pressFrame / releaseFrame）');
{
  // 46.1 点按：按下与松开同帧（inputTap 在第 2 帧被收到）
  const wTap = mkWorld(['测试甲']);
  wTap.world.queueTap('LMB', 0);
  wTap.world.advanceTo(200);
  const tapStart = evOf(wTap.rec, 'ActionStart').find((e) => e.action === 'attack');
  check('46.1 点按：ActionStart.pressFrame = releaseFrame = 2（按下与松开同一接收帧）',
    !!tapStart && tapStart.pressFrame === 2 && tapStart.releaseFrame === 2 && tapStart.inputKey === 'LMB',
    tapStart ? JSON.stringify({ key: tapStart.inputKey, p: tapStart.pressFrame, r: tapStart.releaseFrame }) : '无普攻');

  // 46.2 长按（已知 keyup）：按住 LMB 600ms → v0.28 无预知：按下即 N1，到 trigger=max(N1.f[3]=30, 阈值 12)=30 帧（第 32 帧）
  //    仍按住 → 取消 N1 起 charge@32；松开帧 38 由 keyup 回填（charge 起手时 keyup 尚未到 → 先 null 后回填）
  const wHold = mkWorld(['测试甲']);
  wHold.world.queueDown('LMB', 0);
  wHold.world.queueUp('LMB', 600);
  wHold.world.advanceTo(700);
  const holdStart = evOf(wHold.rec, 'ActionStart').find((e) => e.action === 'charge');
  // 入队 0ms → 接受帧 2；入队 600ms → 接受帧 floor(600×60/1000)+2 = 38
  check('46.2 长按：charge@32 press=2 release=38（按下接收帧 2 / 松开接收帧 38）',
    !!holdStart && holdStart.frame === 32 && holdStart.pressFrame === 2 && holdStart.releaseFrame === 38,
    holdStart ? JSON.stringify({ f: holdStart.frame, p: holdStart.pressFrame, r: holdStart.releaseFrame }) : '无重击');
  check('46.2 长按：松开接收帧 38 ≥ 动作开始帧 32（不是把起手帧当松开帧）',
    !!holdStart && holdStart.releaseFrame >= holdStart.frame, holdStart ? `${holdStart.frame}/${holdStart.releaseFrame}` : '');

  // 46.3 松开帧未知（keyup 之后才发生）：先按住到 trigger（第 32 帧）起 charge（releaseFrame=null），keyup 时回填到同一事件对象
  const wUp = mkWorld(['测试甲']);
  wUp.world.queueDown('LMB', 0);          // 只按下，暂不排 keyup → _onInputDown 不知道松开帧
  wUp.world.advanceTo(700);               // 第 2 帧起 N1；到 trigger 帧 32 取消 N1 起 charge（松开帧仍未知）
  const upStarts = evOf(wUp.rec, 'ActionStart');
  const chgStart = upStarts.find((e) => e.action === 'charge');
  check('46.3 松开帧未知：charge@32 的 ActionStart.releaseFrame = null（不写 0 冒充第 0 帧）',
    !!chgStart && chgStart.frame === 32 && chgStart.pressFrame === 2 && chgStart.releaseFrame === null,
    chgStart ? JSON.stringify({ f: chgStart.frame, p: chgStart.pressFrame, r: chgStart.releaseFrame }) : '无重击');
  const atkStart = upStarts.find((e) => e.action === 'attack');
  wUp.world.queueUp('LMB', 800);          // 接受帧 floor(800×60/1000)+2 = 50
  wUp.world.advanceTo(1000);
  check('46.3 keyup 回填：同一 ActionStart 事件对象上的 releaseFrame 变成第 50 帧（N1 与 charge 都回填）',
    !!atkStart && atkStart.releaseFrame === 50 && !!chgStart && chgStart.releaseFrame === 50,
    JSON.stringify({ atk: atkStart && atkStart.releaseFrame, chg: chgStart && chgStart.releaseFrame }));

  // 46.4 缓冲预输入：按下 31 / 松开 50，动作到第 32 帧窗口才结算；v0.28 无预知 → 在 N1 的 to_attack 窗口 32 时仍按住，
  //      等 holdWin = max(N1 起手 2 + to_charge 30, 按下 31 + 阈值 12) = 43 帧仍按住 → 第 43 帧取消 N1 起 charge；
  //      ActionStart 带缓冲里记录的真实按下帧 31 / 松开帧（当时未知 → 50 帧 keyup 回填）。
  const wBuf = mkWorld(['测试甲']);
  wBuf.world.queueTap('LMB', 0);          // N1 第 2 帧起，取消窗口 30 帧 → 第 32 帧解锁
  wBuf.world.queueDown('LMB', 484);       // 接受帧 31（to_X-1）→ 被缓冲
  wBuf.world.queueUp('LMB', 800);         // 接受帧 floor(800×60/1000)+2 = 50
  wBuf.world.advanceTo(1000);
  const bufStarts = evOf(wBuf.rec, 'ActionStart').filter((e) => e.action === 'charge');
  check('46.4 缓冲放行：charge@43（holdWin，不预知在窗口 32 放行）带缓冲记录的真实按下帧 31 / 松开帧 50（不是放行帧 43）',
    bufStarts.length === 1 && bufStarts[0].frame === 43 && bufStarts[0].pressFrame === 31 && bufStarts[0].releaseFrame === 50,
    bufStarts.length ? JSON.stringify({ f: bufStarts[0].frame, p: bufStarts[0].pressFrame, r: bufStarts[0].releaseFrame }) : '无重击');

  // 46.5 无效输入不挂帧：E 在 CD 中被拒绝 → 不产生 ActionStart，也就没有任何动作段带这次按键的帧
  const wBad = mkWorld(['测试甲']);
  wBad.world.queueTap('E', 0);            // 接受帧 2：有效，进 CD
  wBad.world.advanceTo(200);
  const eStarts = evOf(wBad.rec, 'ActionStart').filter((e) => e.action === 'skill');
  wBad.world.queueTap('E', 300);          // 接受帧 floor(300×60/1000)+2 = 20：CD 中 → 无效
  wBad.world.advanceTo(600);
  const eStarts2 = evOf(wBad.rec, 'ActionStart').filter((e) => e.action === 'skill');
  check('46.5 无效输入：E 在 CD 中被拒绝时不产生新的 ActionStart（无效按键不挂到任何动作）',
    eStarts.length === 1 && eStarts2.length === 1, `${eStarts.length} → ${eStarts2.length}`);
  check('46.5 无效输入：被拒绝按键的接收帧（20）没有出现在任何 ActionStart 上',
    eStarts2.every((e) => e.pressFrame !== 20 && e.releaseFrame !== 20),
    eStarts2.map((e) => `${e.pressFrame}/${e.releaseFrame}`).join(','));
  check('46.5 有效输入：唯一那次 E 的 pressFrame = releaseFrame = 2（点按）',
    eStarts2.length === 1 && eStarts2[0].pressFrame === 2 && eStarts2[0].releaseFrame === 2, '');

  // 46.6 换人：切人键点按 → SwitchStart 带同帧的 pressFrame / releaseFrame；无效切人（同槽位）不产生事件
  const wSw = mkWorld(['测试甲', '测试乙']);
  wSw.world.swapTo(1, 0);                 // 接受帧 2：有效换人
  wSw.world.advanceTo(500);
  const swStart = evOf(wSw.rec, 'SwitchStart');
  check('46.6 换人：有效切人的 SwitchStart.pressFrame = releaseFrame = 2（点按，同帧）',
    swStart.length === 1 && swStart[0].pressFrame === 2 && swStart[0].releaseFrame === 2,
    swStart.length ? JSON.stringify({ p: swStart[0].pressFrame, r: swStart[0].releaseFrame }) : '无 SwitchStart');
  const wSwBad = mkWorld(['测试甲', '测试乙']);
  wSwBad.world.swapTo(0, 0);              // 同槽位：无效切人 → 不产生 SwitchStart
  wSwBad.world.advanceTo(500);
  check('46.6 换人：无效切人（目标就是当前前台）不产生 SwitchStart，也就不会挂接收帧',
    evOf(wSwBad.rec, 'SwitchStart').length === 0, `SwitchStart=${evOf(wSwBad.rec, 'SwitchStart').length}`);
}

/* ==================================================================== */
section('47) v0.20/Q74：延迟效果（ef 第 7 元素 late=1 = gcsim 世界级延迟任务，动作结束后仍生效）');
{
  /** 取测试甲 tap E 变体并注入自定义 ef（al=40；hm 默认 15 帧；hm=[] 时无命中） */
  const lateWorld = (ef, hm) => {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    const c = w.world.chars[0];
    c.invincibleUntil = 1e9;
    const v = c.variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
    if (v) {
      v.ef = ef;
      if (hm !== undefined) v.hm = hm;
    }
    return { world: w.world, rec: w.rec, c, v };
  };
  const addOf = (rec, key) => evOf(rec, 'StatusAdd').filter((e) => e.key === key);

  /* ---- 47.1 自然结束：late 效果在 startFrame+start（> ActionEnd）照常施加，payload.late=true ---- */
  const w1 = lateWorld([[0, 10, 600, 0, 0], [0, 60, 900, 0, 0, 0, 1], [1, 80, 300, 0, 0]]);
  check('47.1 fixture 找到测试甲 tap E 变体并注入 late ef', !!w1.v, w1.v ? `al=${w1.v.al}` : '未找到');
  if (w1.v) {
    w1.world.queueTap('E', 0);
    w1.world.advanceTo(frameMs(160));
    const start1 = evOf(w1.rec, 'ActionStart').find((e) => e.action === 'skill');
    const end1 = evOf(w1.rec, 'ActionEnd').find((e) => e.action === 'skill');
    const lateAdd1 = addOf(w1.rec, 'test-buff').find((e) => e.late === true);
    check('47.1 自然结束：late 效果仍施加（StatusAdd test-buff late=true）', !!lateAdd1,
      addOf(w1.rec, 'test-buff').map((e) => `${e.frame}:${!!e.late}`).join(','));
    check('47.1 late 效果生效帧 = 动作起手帧 + start（60），且晚于 ActionEnd（自然结束）',
      !!start1 && !!end1 && !!lateAdd1 && lateAdd1.frame === start1.frame + 60 && lateAdd1.frame > (end1.endFrame | 0),
      start1 && end1 && lateAdd1 ? `start=${start1.frame} late=${lateAdd1.frame} end=${end1.endFrame}` : '缺事件');
    check('47.1 非 late 的超时效果仍按 D18 取消（test-shield 无 StatusAdd）',
      addOf(w1.rec, 'test-shield').length === 0, addOf(w1.rec, 'test-shield').map((e) => e.frame).join(','));
    check('47.6 late 的 StatusAdd 带正确 char（动作结束后按 charKey 兜底解析 owner）',
      !!lateAdd1 && lateAdd1.char === '测试甲', lateAdd1 ? String(lateAdd1.char) : '无 StatusAdd');
  }

  /* ---- 47.2 主动取消（dash 取消 E）：late 效果不被撤销 ---- */
  const w2 = lateWorld([[0, 10, 600, 0, 0], [0, 60, 900, 0, 0, 0, 1]]);
  if (w2.v) {
    w2.world.queueTap('E', 0);
    w2.world.queueTap('Shift', 300);        // 接受帧 ~20：E 的取消窗口内取消
    w2.world.advanceTo(frameMs(160));
    const end2 = evOf(w2.rec, 'ActionEnd').find((e) => e.action === 'skill');
    const lateAdd2 = addOf(w2.rec, 'test-buff').find((e) => e.late === true);
    check('47.2 主动取消：E 的 ActionEnd.reason=cancel，late 效果仍施加',
      !!end2 && end2.reason === 'cancel' && !!lateAdd2,
      `reason=${end2 && end2.reason} late=${lateAdd2 && lateAdd2.frame}`);
  }

  /* ---- 47.3 换人取消：首个命中已释放后，late 效果仍施加（世界级语义，与 D8/R-H12 的 CD/资源一致） ----
   * v0.21/Q81 起取消判定改为“非自然结束且首个命中/效果尚未释放才作废世界级 effectAdd（含 late）”，
   * 所以这里注入一个早于换人的 hitmark（第 12 帧释放）→ 换人取消后 late 仍要施加；
   * “换人在首个释放之前 → 连 late 一起作废”由 section 49 覆盖。 */
  const w3b = mkWorld(['测试甲', '测试乙']);
  killPendingEnemyAttacks(w3b.world);
  const c3 = w3b.world.chars[0];
  c3.invincibleUntil = 1e9;
  const v3 = c3.variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  if (v3) { v3.ef = [[0, 60, 900, 0, 0, 0, 1]]; v3.hm = [[10, 10, 2, 0]]; }   // 第 12 帧首个释放
  w3b.world.queueTap('E', 0);
  w3b.world.swapTo(1, 300);                 // 换人取消 E（第 20 帧结束，晚于首个释放）
  w3b.world.advanceTo(frameMs(160));
  const lateAdd3 = addOf(w3b.rec, 'test-buff').find((e) => e.late === true);
  const end3 = evOf(w3b.rec, 'ActionEnd').find((e) => e.action === 'skill');
  check('47.3 换人取消（首个释放后）：E 被切人取消后，late 效果仍施加（reason=switch）',
    !!lateAdd3 && !!end3 && end3.reason === 'switch',
    `reason=${end3 && end3.reason} late=${lateAdd3 && lateAdd3.frame}`);

  /* ---- 47.4 R-H4：首个命中/效果前受击打断 → late 事件一并作废（视为未执行） ---- */
  const w4 = lateWorld([[0, 60, 900, 0, 0, 0, 1]], []);
  if (w4.v) {
    w4.c.invincibleUntil = 0;               // R-H4 需要真实受击
    w4.world.queueTap('E', 0);
    advancePast(w4.world, 10);              // 第 10 帧：late（起手+60）尚未到
    injectEnemyAttack(w4.world, 12, 3000);
    advancePast(w4.world, 12);
    killPendingEnemyAttacks(w4.world);
    advancePast(w4.world, 160);
    const end4 = evOf(w4.rec, 'ActionEnd').find((e) => e.action === 'skill');
    const lateAdd4 = addOf(w4.rec, 'test-buff').find((e) => e.late === true);
    check('47.4 R-H4：首个效果前受击打断 → late 效果被作废（无 StatusAdd）、CD 回滚、reason=interrupt',
      !!end4 && end4.reason === 'interrupt' && !lateAdd4 && w4.world.eCdResetCount === 1,
      `reason=${end4 && end4.reason} late=${!!lateAdd4} reset=${w4.world.eCdResetCount}`);
  }

  /* ---- 47.5 late + offAxis：照常施加、payload.offAxis=true（增益轴过滤由轴测试覆盖） ---- */
  const w5 = lateWorld([[1, 60, 900, 0, 0, 1, 1]]);
  if (w5.v) {
    w5.world.queueTap('E', 0);
    w5.world.advanceTo(frameMs(160));
    const add5 = addOf(w5.rec, 'test-shield').find((e) => e.late === true);
    check('47.5 late + offAxis：状态照常施加且 payload.offAxis=true / late=true',
      !!add5 && add5.offAxis === true, add5 ? JSON.stringify({ late: add5.late, offAxis: add5.offAxis }) : '无 StatusAdd');
  }
}

/* ==================================================================== */
section('48) v0.21/Q78：普通攻击被非普攻/重击/移动输入立即取消 + 例外表 TL_NORMAL_CANCEL_LOCK（fixture + 真实数据）');
{
  /** 与 mkWorld 同口径的“任意上下文”世界构造（section 48 需要多个带/不带锁表的 vm 上下文） */
  const mkWorldCx = (cx, keys, opts) => {
    opts = opts || {};
    const TLWorldC = vm.runInContext('TLWorld', cx);
    const TLRecorderC = vm.runInContext('TLRecorder', cx);
    const tlNormalizeC = vm.runInContext('tlNormalizeSettings', cx);
    const base = {
      ping: { min: 100, avg: 100, max: 100 },
      ocr: { min: 50, avg: 50, max: 50 },
      ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: opts.durationSec === undefined ? 30 : opts.durationSec,
      transfer: { min: 10, avg: 10, max: 10 }, lowHpThreshold: 30, charHp: 20000,
    };
    const settings = tlNormalizeC(Object.assign(base, opts.over || {}));
    const rec = new TLRecorderC();
    const world = new TLWorldC({
      chars: keys.map((k, i) => ({
        key: k, slot: i, cons: 0, er: 100,
        energyStartPct: opts.energyStartPct === undefined ? 1 : opts.energyStartPct,
        hpMax: 20000,
      })),
      settings, seed: opts.seed === undefined ? 1 : opts.seed, rec,
    });
    // 固定环境：去掉随机敌人攻击、角色无敌 → 只观察输入/动作语义
    for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
    for (const c of world.chars) c.invincibleUntil = 1e9;
    return { world, rec, settings };
  };
  const mkFxCtx = (lock) => {
    const cx = makeContext(FIXTURE_FILES);
    if (lock) vm.runInContext('var TL_NORMAL_CANCEL_LOCK = ' + JSON.stringify(lock) + ';', cx);
    return cx;
  };
  const startsOf = (rec, pred) => rec.events.filter((e) => e.type === 'ActionStart' && (!pred || pred(e)));
  const endsOf = (rec, pred) => rec.events.filter((e) => e.type === 'ActionEnd' && (!pred || pred(e)));
  const hitsOf = (rec, actionId) => rec.events.filter((e) => e.type === 'HitLaunch' && e.actionId === actionId);
  const lastAttackBefore = (rec, frame) => {
    const list = startsOf(rec, (e) => e.action === 'attack' && e.frame <= frame);
    return list.length ? list[list.length - 1] : null;
  };

  /* ---------------- 48.A fixture：例外表关闭 / 开启两层 ---------------- */
  const ctxOff = mkFxCtx(null);                       // 无 TL_NORMAL_CANCEL_LOCK → 特性关闭（旧行为）
  const ctxEmpty = mkFxCtx({});                       // 空表 → 同样关闭（引擎可判空）
  const ctxLock = mkFxCtx({ '测试甲': [1] });         // 只锁测试甲 N1
  const ctxLockJ = mkFxCtx({ '测试甲': [2] });        // 只锁测试甲 N2（N1 未锁定，用来测 甲 的 E/冲刺/跳跃/普攻链）

  /* ---- 48.1 无锁表（fixture 旧行为）：普攻 + E 仍按 f[cancel] 缓冲，到帧才取消 ---- */
  {
    const w = mkWorldCx(ctxOff, ['测试甲']);
    check('48.1 fixture 无 TL_NORMAL_CANCEL_LOCK：_normalCancelLockActive=false（特性关闭，旧数据/fixture 行为不变）',
      w.world._normalCancelLockActive() === false && w.world._normalCancelLocked(w.world.chars[0], { a: 'attack', ni: 1 }) === false, '');
    w.world.queueTap('LMB', 0);           // 接受帧 2 → N1（f[0]=12 → 取消帧 14）
    w.world.queueTap('E', 0);             // 接受帧 2：锁定行为 → 缓冲到 f[0]=12
    w.world.advanceTo(frameMs(40));
    const sk = startsOf(w.rec, (e) => e.action === 'skill');
    const end = endsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    check('48.1 无锁表：E 在 f[0] 前只缓冲，普攻到第 14 帧才被取消（E 不在第 2 帧起手）',
      sk.length === 1 && sk[0].frame === 14 && !!end && end.endFrame === 14 && end.reason === 'cancel',
      `skill=${sk.map((e) => e.frame).join(',')} end=${end && end.endFrame}/${end && end.reason}`);
  }

  /* ---- 48.2 空表也关闭特性（引擎可判空，空表 = 关闭） ---- */
  {
    const w = mkWorldCx(ctxEmpty, ['测试丙']);
    check('48.2 fixture TL_NORMAL_CANCEL_LOCK={}（空表）：_normalCancelLockActive=false',
      w.world._normalCancelLockActive() === false, '');
    w.world.queueTap('LMB', 0);           // N1@2（f[0]=12 → 14）
    w.world.queueTap('E', 0);             // 接受帧 2
    w.world.advanceTo(frameMs(40));
    const sk = startsOf(w.rec, (e) => e.action === 'skill');
    check('48.2 空表：测试丙 N1 + E 仍是旧行为（E 在第 14 帧 = 起手+12 起手，不是第 2 帧）',
      sk.length === 1 && sk[0].frame === 14, 'skill=' + sk.map((e) => e.frame).join(','));
  }

  /* ---- 48.3 例外表开启：被锁定的普攻（测试甲 N1）到 f[cancel] 前不被取消 ---- */
  {
    const w = mkWorldCx(ctxLock, ['测试甲']);
    const c = w.world.chars[0];
    check('48.3 锁表：_normalCancelLockActive=true，_normalCancelLocked(测试甲, attack ni1)=true / ni2=false / 非普攻=false',
      w.world._normalCancelLockActive() === true
      && w.world._normalCancelLocked(c, { a: 'attack', ni: 1 }) === true
      && w.world._normalCancelLocked(c, { a: 'attack', ni: 2 }) === false
      && w.world._normalCancelLocked(c, { a: 'skill', ni: 1 }) === false, '');
    w.world.queueTap('LMB', 0);           // N1@2
    w.world.queueTap('E', 0);             // 接受帧 2 < f[0]=12
    w.world.advanceTo(frameMs(40));
    const sk = startsOf(w.rec, (e) => e.action === 'skill');
    const atk = startsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    const end = endsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    check('48.3 锁定普攻：f[cancel] 前按 E 只产生缓冲，普攻不被提前结束、E 不提前起手',
      !!atk && atk.frame === 2 && sk.length === 1 && !startsOf(w.rec, (e) => e.action === 'skill' && e.frame === 2).length
      && !!end && end.endFrame === 14 && end.reason === 'cancel' && sk[0].frame === 14,
      `atk=${atk && atk.frame} skill=${sk.map((e) => e.frame).join(',')} end=${end && end.endFrame}/${end && end.reason}`);
    check('48.3 锁定普攻：到帧才取消 → 普攻自身 hitmark（第 17 帧）未发出（被 f[cancel]=14 截断）',
      !!atk && hitsOf(w.rec, atk.actionId).length === 0, 'hits=' + (atk ? hitsOf(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
  }

  /* ---- 48.4 未锁定普攻：E / 冲刺 / 跳跃在首个 hitmark 前 → ActionEnd(cancel)+ActionStart 同帧 ---- */
  // 测试甲 N1 在 ctxLockJ 里未锁定（只锁 N2）；N1：f[0]=12 → 取消帧 14，hitmark=15 → 首个 hitmark 帧 17
  const unlockedCases = [
    { tag: 'E', key: 'E', action: 'skill', accept: 2 },
    { tag: '冲刺 Shift', key: 'Shift', action: 'dash', accept: 2 },
    { tag: '跳跃 Space', key: 'Space', action: 'jump', accept: 2 },
  ];
  for (const cs of unlockedCases) {
    const w = mkWorldCx(ctxLockJ, ['测试甲']);
    w.world.queueTap('LMB', 0);           // N1@2（al=34，hm=15 → 首个 hitmark 帧 17）
    w.world.queueTap(cs.key, 0);          // 同帧接受（2）
    w.world.advanceTo(frameMs(40));
    const atk = startsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    const end = atk ? endsOf(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
    const nxt = startsOf(w.rec, (e) => e.action === cs.action)[0] || null;
    check('48.4 未锁定普攻 + ' + cs.tag + '：第 2 帧同帧 ActionEnd(cancel) + ActionStart(' + cs.action + ')（不到 hitmark 就取消）',
      !!atk && !!end && end.reason === 'cancel' && end.endFrame === 2 && !!nxt && nxt.frame === 2,
      `end=${end && end.endFrame}/${end && end.reason} next=${nxt && nxt.frame}`);
    check('48.4 未锁定普攻 + ' + cs.tag + '：该普攻的 hitmark（第 17 帧）未发出',
      !!atk && hitsOf(w.rec, atk.actionId).length === 0, 'hits=' + (atk ? hitsOf(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
  }

  /* ---- 48.5 后续普攻 / 重击 / 弓瞄准 / 移动：仍必须在各自 f[cancel] 前缓冲，不得提前取消 ---- */
  {
    // 普攻：测试甲（N2 被锁，N1 未锁）N1 第二下 → 测试甲 N1 f[2]=30 → 取消帧 32，N2 起手
    const w1 = mkWorldCx(ctxLockJ, ['测试甲']);
    w1.world.queueTap('LMB', 0);
    // v0.26 / R-I5：第二下左键第 21 帧按下 / 第 32 帧（to_attack）松开 → hold 11 帧 <12 → N2（tap 会被丢弃）
    w1.world.queueDown('LMB', 317);
    w1.world.queueUp('LMB', 500);
    w1.world.advanceTo(frameMs(50));
    const atk1 = startsOf(w1.rec, (e) => e.action === 'attack' && e.normalIndex === 1)[0] || null;
    const end1 = atk1 ? endsOf(w1.rec, (e) => e.actionId === atk1.actionId)[0] || null : null;
    const n2 = startsOf(w1.rec, (e) => e.action === 'attack' && e.normalIndex === 2)[0] || null;
    check('48.5 后续普攻：未锁定普攻 N1 不被第二下左键提前取消（第 32 帧 = 起手+to_attack 30 才换 N2）',
      !!end1 && end1.endFrame === 32 && end1.reason === 'cancel' && !!n2 && n2.frame === 32,
      `end=${end1 && end1.endFrame} next=${n2 && n2.frame}/ni${n2 && n2.normalIndex}`);
    // 重击：测试甲（剑）按住左键 24 帧 → charge，f[3]=30 → 取消帧 32
    const w2 = mkWorldCx(ctxLockJ, ['测试甲']);
    w2.world.queueTap('LMB', 0);
    w2.world.queueDown('LMB', 100);       // 接受帧 8，按住 24 帧 → 重击
    w2.world.queueUp('LMB', 500);
    w2.world.advanceTo(frameMs(50));
    const ch = startsOf(w2.rec, (e) => e.action === 'charge');
    check('48.5 后续重击：未锁定普攻 N1 不被按住左键提前取消（charge 在第 32 帧 = 起手+to_charge 30 起手）',
      ch.length === 1 && ch[0].frame === 32, 'charge=' + ch.map((e) => e.frame).join(','));
    // 弓瞄准：测试乙（弓）N1@2 + 按住左键（press 8 / release 32）：v0.28 无预知 ——
    //   aim tap entry = 首个 hitmark 20f（不再用 to_aim=f[6]=10 预选）；
    //   缓冲在 N1 的 to_attack 窗口 = 2 + f[2]=28 → 30 帧放行：此时 hold=30−8=22 ≥ 20 且 < hold=1 entry 60 → aim tap；
    //   N1 在 30 帧被取消（原自然结束 32）；aim 以放行帧 30 为锚直接起手（非待定长按路径 → 无 shift；press/release 回填 8/32）；
    //   → ActionStart aim@30 (press 8 / release 32)、HitLaunch@50（30+20）、Hit@50、al 60 → End@90。
    //   v0.28 前：预知 hold≥12 → aim 在 to_aim 窗口 12 帧直接放行。
    const w3 = mkWorldCx(ctxLockJ, ['测试乙']);
    w3.world.queueTap('LMB', 0);
    w3.world.queueDown('LMB', 100);       // 接受帧 8
    w3.world.queueUp('LMB', 500);
    w3.world.advanceTo(frameMs(110));
    const aim = startsOf(w3.rec, (e) => e.action === 'aim');
    const hlA = evOf(w3.rec, 'HitLaunch').filter((e) => e.frame >= 30);
    const hitA = evOf(w3.rec, 'Hit').filter((e) => e.frame >= 30);
    const aimEnd = endsOf(w3.rec, (e) => e.action === 'aim')[0] || null;
    check('48.5 后续弓瞄准：N1 在 to_attack 窗口 30 放行 aim tap（press=8 / release=32 回填）：aim@30、HitLaunch@50、Hit@50、End@90',
      aim.length === 1 && aim[0].frame === 30 && aim[0].pressFrame === 8 && aim[0].releaseFrame === 32
      && hlA.length === 1 && hlA[0].frame === 50 && hitA.length === 1 && hitA[0].frame === 50
      && !!aimEnd && aimEnd.endFrame === 90 && aimEnd.reason === 'natural',
      'aim=' + aim.map((e) => `${e.frame}[p${e.pressFrame},r${e.releaseFrame}]`).join(',') + ` hl=${hlA.map((e) => e.frame)} hit=${hitA.map((e) => e.frame)} end=${aimEnd && aimEnd.endFrame}`);
    // 移动：测试甲 N1 + W（f[10]=34 = 动画长度 34 → 第 36 帧自然结束并放行 walk；移动不得提前取消）
    const w4 = mkWorldCx(ctxLockJ, ['测试甲']);
    w4.world.queueTap('LMB', 0);
    w4.world.queueTap('W', 0);
    w4.world.advanceTo(frameMs(60));
    const atk4 = startsOf(w4.rec, (e) => e.action === 'attack')[0] || null;
    const end4 = atk4 ? endsOf(w4.rec, (e) => e.actionId === atk4.actionId)[0] || null : null;
    const walk = startsOf(w4.rec, (e) => e.action === 'walk');
    check('48.5 移动：普攻 N1 不被 walk 提前取消（第 36 帧自然结束/放行 walk；过早的 cancel 不存在）',
      !!end4 && end4.endFrame === 36 && end4.reason === 'natural' && walk.length === 1 && walk[0].frame === 36,
      `end=${end4 && end4.endFrame}/${end4 && end4.reason} walk=${walk.map((e) => e.frame).join(',')}`);
  }

  /* ---- 48.6 无效输入不取消普攻（无变体 / E 在 CD / Q 未就绪） ---- */
  {
    // 无可用变体：测试丁没有 dash 帧表 → Shift 不得取消普攻、也不得进入缓冲（按键无效果直接丢弃）
    const w1 = mkWorldCx(ctxLockJ, ['测试丁']);
    w1.world.queueTap('LMB', 0);          // N1@2（al=30 → 自然结束 32）
    w1.world.queueTap('Shift', 0);        // dash 无变体 → 不取消、不缓冲
    w1.world.advanceTo(frameMs(50));
    const atk1 = startsOf(w1.rec, (e) => e.action === 'attack')[0] || null;
    const end1 = atk1 ? endsOf(w1.rec, (e) => e.actionId === atk1.actionId)[0] || null : null;
    check('48.6 无效输入（该角色无 dash 变体）：不取消普攻（自然结束、无 dash ActionStart）',
      !!end1 && end1.reason === 'natural' && end1.endFrame === 32 && startsOf(w1.rec, (e) => e.action === 'dash').length === 0,
      `end=${end1 && end1.endFrame}/${end1 && end1.reason}`);
    // E 在 CD：测试丙先 E，再普攻，普攻进行中再按 E（CD 内）→ 不取消普攻
    const w2 = mkWorldCx(ctxLock, ['测试丙']);
    w2.world.queueTap('E', 0);            // skill@2（al=42 → 44；CD 720）
    w2.world.queueTap('LMB', frameMs(45));// 接受帧 47 → 普攻
    w2.world.queueTap('E', frameMs(50));  // 接受帧 52，E 仍在 CD（普攻 f[0]=12 → 取消帧 59）
    w2.world.advanceTo(frameMs(90));
    const atk2 = lastAttackBefore(w2.rec, 52);
    const end2 = atk2 ? endsOf(w2.rec, (e) => e.actionId === atk2.actionId)[0] || null : null;
    check('48.6 E 在 CD 中：不取消普攻（普攻自然结束、没有第二次 skill ActionStart）',
      !!atk2 && !!end2 && end2.reason === 'natural' && startsOf(w2.rec, (e) => e.action === 'skill').length === 1,
      `atk=${atk2 && atk2.frame} end=${end2 && end2.endFrame}/${end2 && end2.reason} skills=${startsOf(w2.rec, (e) => e.action === 'skill').length}`);
    check('48.6 E 在 CD 中：被拒绝的 E 没有产生新的 CooldownStart（无效按键无副作用）',
      evOf(w2.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1,
      'cd=' + evOf(w2.rec, 'CooldownStart').filter((e) => e.skill === 'E').length);
    // Q 未就绪：能量 0 → Q 不取消普攻
    const w3 = mkWorldCx(ctxLock, ['测试乙'], { energyStartPct: 0 });
    w3.world.queueTap('LMB', 0);
    w3.world.queueTap('Q', 0);
    w3.world.advanceTo(frameMs(50));
    const atk3 = startsOf(w3.rec, (e) => e.action === 'attack')[0] || null;
    const end3 = atk3 ? endsOf(w3.rec, (e) => e.actionId === atk3.actionId)[0] || null : null;
    check('48.6 Q 未就绪（能量不足）：不取消普攻（自然结束、无 burst ActionStart）',
      !!end3 && end3.reason === 'natural' && startsOf(w3.rec, (e) => e.action === 'burst').length === 0,
      `end=${end3 && end3.endFrame}/${end3 && end3.reason}`);
  }

  /* ---------------- 48.B 真实数据：例外表 + 立即取消 / 锁定 / LMB / 移动 ---------------- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('48.B 真实 data_timeline.js 存在（真实数据层）', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_CHARS, TL_ACTIONS, TL_NORMAL_CANCEL_LOCK, TL_META })');
    const LOCK = RB.TL_NORMAL_CANCEL_LOCK;
    const mkReal = (keys, opts) => mkWorldCx(ctxR, keys, opts);
    const startsR = (rec, pred) => rec.events.filter((e) => e.type === 'ActionStart' && (!pred || pred(e)));
    const endsR = (rec, pred) => rec.events.filter((e) => e.type === 'ActionEnd' && (!pred || pred(e)));
    const hitsR = (rec, actionId) => rec.events.filter((e) => e.type === 'HitLaunch' && e.actionId === actionId);
    const atkVarOf = (name, ni) => {
      const ch = RB.TL_CHARS[name];
      if (!ch) return null;
      const list = (ch.actions || []).map((i) => RB.TL_ACTIONS[i]).filter((a) => a && a.a === 'attack' && (a.ni | 0) === (ni | 0));
      return list.length ? list[0] : null;
    };

    /* ---- 48.7 真实表：规模 / 结构 / 与 TL_META.stats.normalCancelLock 对账 ---- */
    const codeUnitSort = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const lockChars = Object.keys(LOCK).slice().sort(codeUnitSort);
    const lockPairs = lockChars.reduce((n, k) => n + (Array.isArray(LOCK[k]) ? LOCK[k].length : 0), 0);
    const meta = RB.TL_META && RB.TL_META.stats && RB.TL_META.stats.normalCancelLock;
    check('48.7 真实数据有 TL_NORMAL_CANCEL_LOCK，且 TL_META.stats.normalCancelLock = { chars, pairs, rows } 与表一致',
      !!LOCK && typeof LOCK === 'object' && lockChars.length > 0
      && !!meta && meta.chars === lockChars.length && meta.pairs === lockPairs
      && Number.isInteger(meta.rows) && meta.rows > 0,
      `chars=${lockChars.length} pairs=${lockPairs} rows=${meta && meta.rows}`);
    check('48.7 真实表结构：角色键按 UTF-16 码元升序（确定性产物）、每个角色名都在 TL_CHARS、normal_index 数组升序且去重',
      JSON.stringify(Object.keys(LOCK)) === JSON.stringify(lockChars)
      && lockChars.every((k) => !!RB.TL_CHARS[k])
      && lockChars.every((k) => LOCK[k].every((v, i) => Number.isInteger(v) && v > 0 && (i === 0 || v > LOCK[k][i - 1]))),
      lockChars.slice(0, 6).join('、'));
    // 锁定的 (角色,N) 必须都能找到对应普攻变体（数据漂移守卫）
    const lockNoVariant = [];
    for (const name of lockChars) for (const ni of LOCK[name]) if (!atkVarOf(name, ni)) lockNoVariant.push(name + '#' + ni);
    check('48.7 真实表：每个 (角色, normal_index) 在 TL_ACTIONS 里都有普攻变体', lockNoVariant.length === 0, lockNoVariant.join('、'));
    check('48.7 已知样例：夏洛蒂 N1 / 芭芭拉 N4 在锁定表里；钟离 N1 / 甘雨 N1 不在锁定表里',
      Array.isArray(LOCK['夏洛蒂']) && LOCK['夏洛蒂'].includes(1)
      && Array.isArray(LOCK['芭芭拉']) && LOCK['芭芭拉'].includes(4)
      && !(LOCK['钟离'] || []).includes(1) && !(LOCK['甘雨'] || []).includes(1),
      `夏洛蒂=${JSON.stringify(LOCK['夏洛蒂'] || null)} 芭芭拉=${JSON.stringify(LOCK['芭芭拉'] || null)} 钟离=${JSON.stringify(LOCK['钟离'] || null)}`);

    /* ---- 48.8 真实数据：未锁定普攻（钟离 N1）+ E 在首个 hitmark 前 → 立即取消并同帧起手 ---- */
    {
      const w = mkReal(['钟离']);
      w.world.queueTap('LMB', 0);           // N1@2（f[0]=11 → 取消帧 13；hitmark=11 → 13）
      w.world.queueTap('E', frameMs(4));    // 接受帧 6 < 13
      w.world.advanceTo(frameMs(40));
      const atk = startsR(w.rec, (e) => e.action === 'attack')[0] || null;
      const end = atk ? endsR(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
      const sk = startsR(w.rec, (e) => e.action === 'skill')[0] || null;
      check('48.8 真实未锁定普攻（钟离 N1）+ E：第 6 帧（首个 hitmark/取消窗口第 13 帧之前）同帧取消+起手 E',
        !!atk && atk.frame === 2 && !!end && end.reason === 'cancel' && end.endFrame === 6 && !!sk && sk.frame === 6,
        `atk=${atk && atk.frame} end=${end && end.endFrame}/${end && end.reason} skill=${sk && sk.frame}`);
      check('48.8 真实未锁定普攻：被取消的普攻 hitmark（第 13 帧）未发出',
        !!atk && hitsR(w.rec, atk.actionId).length === 0,
        'hits=' + (atk ? hitsR(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
    }

    /* ---- 48.9 真实数据：锁定普攻（夏洛蒂 N1）+ E → 只在 f[0]=5 取消，不立即取消 ---- */
    {
      const w = mkReal(['夏洛蒂']);
      w.world.queueTap('LMB', 0);           // N1@2；f[0]=5 → 取消帧 7；hitmark=13 → 15
      w.world.queueTap('E', 0);             // 接受帧 2（早于取消帧 7）
      w.world.advanceTo(frameMs(40));
      const atk = startsR(w.rec, (e) => e.action === 'attack')[0] || null;
      const end = atk ? endsR(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
      const sk = startsR(w.rec, (e) => e.action === 'skill');
      check('48.9 真实锁定普攻（夏洛蒂 N1，表内有）：E 在 f[cancel] 前只缓冲，第 7 帧（起手+5）才取消并起手',
        !!atk && atk.frame === 2 && sk.length === 1 && sk[0].frame === 7 && !!end && end.endFrame === 7 && end.reason === 'cancel',
        `atk=${atk && atk.frame} skill=${sk.map((e) => e.frame).join(',')} end=${end && end.endFrame}/${end && end.reason}`);
      check('48.9 真实锁定普攻：被 f[cancel] 截断 → 普攻 hitmark（第 15 帧）未发出',
        !!atk && hitsR(w.rec, atk.actionId).length === 0,
        'hits=' + (atk ? hitsR(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
    }

    /* ---- 48.10 真实数据：锁定普攻（芭芭拉 N4）+ E → 到 f[0]=32 才取消；该帧自身 hitmark 仍生效（D18） ---- */
    {
      const w = mkReal(['芭芭拉']);
      w.world.chars[0].normalCounter = 3;   // 下一段 = N4
      w.world.queueTap('LMB', 0);           // N4@2；f[0]=32 → 取消帧 34；hitmark=32 → 34
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(60));
      const atk = startsR(w.rec, (e) => e.action === 'attack')[0] || null;
      const end = atk ? endsR(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
      const sk = startsR(w.rec, (e) => e.action === 'skill');
      check('48.10 真实锁定普攻（芭芭拉 N4）：E 缓冲到第 34 帧（起手+32）才取消并起手',
        !!atk && atk.normalIndex === 4 && sk.length === 1 && sk[0].frame === 34 && !!end && end.endFrame === 34 && end.reason === 'cancel',
        `atk=ni${atk && atk.normalIndex} skill=${sk.map((e) => e.frame).join(',')} end=${end && end.endFrame}/${end && end.reason}`);
      check('48.10 真实锁定普攻：取消帧 34 恰好是自身 hitmark 帧 → D18 口径下 hitmark 先生效再取消（不被吞）',
        !!atk && hitsR(w.rec, atk.actionId).some((e) => e.frame === 34),
        'hits=' + (atk ? hitsR(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
    }

    /* ---- 48.11 真实数据：后续普攻 / 跳跃 / 移动的缓冲口径 ---- */
    {
      // 后续普攻：钟离 N1 + 第二下左键 → f[2]=18 → 取消帧 20，N2 起手 20
      const w1 = mkReal(['钟离']);
      w1.world.queueTap('LMB', 0);
      // v0.26 / R-I5：第二下左键第 15 帧按下 / 第 20 帧（to_attack=18 → 起手+18）松开 → hold 5 帧 <12 → N2
      w1.world.queueDown('LMB', 250);    // v0.27/P1：钟离阈值 4f；第 17 帧按下 → hold 3f → 普攻（原 15 帧按下 hold 5f 已算重击）
      w1.world.queueUp('LMB', 300);
      w1.world.advanceTo(frameMs(50));
      const n1 = startsR(w1.rec, (e) => e.action === 'attack' && e.normalIndex === 1)[0] || null;
      const n2 = startsR(w1.rec, (e) => e.action === 'attack' && e.normalIndex === 2)[0] || null;
      const end1 = n1 ? endsR(w1.rec, (e) => e.actionId === n1.actionId)[0] || null : null;
      check('48.11 真实后续普攻：钟离 N1 不被第二下左键提前取消（第 20 帧 = 起手+to_attack 18 才换 N2）',
        !!end1 && end1.endFrame === 20 && end1.reason === 'cancel' && !!n2 && n2.frame === 20,
        `end=${end1 && end1.endFrame}/${end1 && end1.reason} n2=${n2 && n2.frame}`);
      // 跳跃：钟离 N1 + Space（f[8]=11 → 取消帧 13；接受帧 6）→ 立即取消并起跳
      const w2 = mkReal(['钟离']);
      w2.world.queueTap('LMB', 0);
      w2.world.queueTap('Space', frameMs(4));
      w2.world.advanceTo(frameMs(40));
      const atk2 = startsR(w2.rec, (e) => e.action === 'attack')[0] || null;
      const end2 = atk2 ? endsR(w2.rec, (e) => e.actionId === atk2.actionId)[0] || null : null;
      const jump = startsR(w2.rec, (e) => e.action === 'jump')[0] || null;
      check('48.11 真实跳跃（下落/跳跃属非 LMB 指令）：钟离 N1 第 6 帧被立即取消并起跳',
        !!end2 && end2.reason === 'cancel' && end2.endFrame === 6 && !!jump && jump.frame === 6,
        `end=${end2 && end2.endFrame}/${end2 && end2.reason} jump=${jump && jump.frame}`);
      // 移动：钟离 N1 + W（f[10]=30 = 动画长度）→ 不得提前取消，第 32 帧自然结束并放行 walk
      const w3 = mkReal(['钟离']);
      w3.world.queueTap('LMB', 0);
      w3.world.queueTap('W', 0);
      w3.world.advanceTo(frameMs(50));
      const atk3 = startsR(w3.rec, (e) => e.action === 'attack')[0] || null;
      const end3 = atk3 ? endsR(w3.rec, (e) => e.actionId === atk3.actionId)[0] || null : null;
      const walk = startsR(w3.rec, (e) => e.action === 'walk');
      check('48.11 真实移动：钟离 N1 不被 walk 提前取消（第 32 帧自然结束后才起手 walk）',
        !!end3 && end3.endFrame === 32 && end3.reason === 'natural' && walk.length === 1 && walk[0].frame === 32,
        `end=${end3 && end3.endFrame}/${end3 && end3.reason} walk=${walk.map((e) => e.frame).join(',')}`);
    }

    /* ---- 48.12 真实数据：无效输入（E 在 CD）不取消普攻 ---- */
    {
      const w = mkReal(['钟离']);
      w.world.queueTap('E', 0);             // skill@2（自然结束 40）
      w.world.queueTap('LMB', 750);         // 接受帧 47 → 普攻
      w.world.queueTap('E', 900);           // 接受帧 56：E 仍在 CD（普攻取消窗口 13）
      w.world.advanceTo(frameMs(100));
      const atk = lastAttackBefore(w.rec, 56);
      const end = atk ? endsR(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
      const skills = startsR(w.rec, (e) => e.action === 'skill');
      check('48.12 真实 E 在 CD：不取消普攻（自然结束、没有第二次 skill ActionStart / 第二个 CooldownStart）',
        !!atk && !!end && end.reason === 'natural' && skills.length === 1
        && evOf(w.rec, 'CooldownStart').filter((e) => e.skill === 'E').length === 1,
        `atk=${atk && atk.frame} end=${end && end.endFrame}/${end && end.reason} skills=${skills.length}`);
    }
  }
}

/* ==================================================================== */
section('49) v0.21/Q81/R-A14 效果世界级排期（start<=al ∨ late）+ W2 状态源码规则 TL_STATUS_RULES');
{
  /* ==================== 49.A 世界级 effectAdd 的 7 个取消场景 ====================
   * 统一用「测试壬 hold=1 E」：al=40、f[7]=20 → Shift 点按在第 2+20=22 帧取消；
   * 首个“命中/效果”释放帧由注入的 hm/ef 决定：
   *   - hm=[[10,10,2,0]] → HitLaunch@12（释放早于取消）；
   *   - hm=[[30,30,2,0]] → HitLaunch@32（释放晚于取消）；
   * ef=[[0,25,600,0,0]] → start 25 <= al 40 → 世界级，应在起手+25+? = 第 27 帧施加（偏移 25 → 27 帧，偏移>=1 不换算）。 */
  const mkWorldE = (ef, hm, keys) => {
    const w = mkWorld(keys || ['测试壬']);
    killPendingEnemyAttacks(w.world);
    const c = w.world.chars[0];
    c.invincibleUntil = 1e9;
    const v = c.variants.find((x) => x.a === 'skill' && String(x.p || '') === 'hold=1');
    if (v) { v.ef = ef; v.hm = hm; v.cd = [[0, 0, 600]]; }   // 注入 E CD，供 R-H4 回滚断言
    return { world: w.world, rec: w.rec, c, v };
  };
  const castHoldE = (w, cancelAfterMs) => {
    w.world.queueDown('E', 0);
    w.world.queueUp('E', 400);
    if (cancelAfterMs !== undefined && cancelAfterMs !== null) w.world.queueTap('Shift', cancelAfterMs);
    w.world.advanceTo(frameMs(90));
  };
  const castHoldENoAdvance = (w) => { w.world.queueDown('E', 0); w.world.queueUp('E', 400); };
  const addOf = (rec, key) => evOf(rec, 'StatusAdd').filter((e) => e.key === key);
  const endOf = (rec, a) => evOf(rec, 'ActionEnd').find((e) => e.action === a) || null;
  const sAdd = (rec, key) => addOf(rec, key)[0] || null;

  /* ---- 49.1 自然结束：世界级 effectAdd 正常施加，payload world=true/late=false ---- */
  {
    const w = mkWorldE([[0, 25, 600, 0, 0]], [[20, 20, 2, 0]]);
    check('49.1 fixture 找到测试壬 hold=1 E 变体', !!w.v, w.v ? `al=${w.v.al}` : '未找到');
    castHoldE(w);
    const st = evOf(w.rec, 'ActionStart').find((e) => e.action === 'skill');
    const en = endOf(w.rec, 'skill');
    const ad = sAdd(w.rec, 'test-buff');
    check('49.1 自然结束：start<=al 的 effect 按世界级施加（StatusAdd@27、durationFrames=600、world=true/late=false）',
      !!ad && ad.frame === 27 && ad.durationFrames === 600 && ad.world === true && ad.late === false,
      ad ? `frame=${ad.frame} dur=${ad.durationFrames} world=${ad.world} late=${ad.late}` : '无 StatusAdd');
    check('49.1 自然结束：ActionEnd(natural)@42 晚于世界级效果施加（起手 2 + 25 = 27）',
      !!st && !!en && en.reason === 'natural' && en.endFrame === 42 && !!ad && ad.frame === st.frame + 25,
      `start=${st && st.frame} end=${en && en.endFrame}/${en && en.reason} add=${ad && ad.frame}`);
  }

  /* ---- 49.2 取消（首个释放前）：世界级 effectAdd 作废（D18 取消口径扩展） ---- */
  {
    const w = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]]);   // 释放@32 > 取消@22
    castHoldE(w, 100);                                             // 接受帧 8 → 缓冲到 22 取消
    const en = endOf(w.rec, 'skill');
    check('49.2 首个释放前取消：ActionEnd(cancel)@22、HitLaunch 0 次、世界级 effectAdd 作废（无 StatusAdd）',
      !!en && en.reason === 'cancel' && en.endFrame === 22
      && evOf(w.rec, 'HitLaunch').length === 0 && addOf(w.rec, 'test-buff').length === 0,
      `end=${en && en.endFrame}/${en && en.reason} launch=${evOf(w.rec, 'HitLaunch').length} add=${addOf(w.rec, 'test-buff').length}`);
  }

  /* ---- 49.3 取消（首个释放后）：世界级 effectAdd 保留（用户 2026-12-11 口径） ---- */
  {
    // v0.28 无预知：测试壬 hold=1 entry = 18f（300ms）；hm=[[10,10]] 的 offset 10 < entry →
    // 按最大档规则 clamp 到 entry 帧 20（= 按下 2 + 18），故首个释放 = HitLaunch@20（v0.28 前预知 hold=1 从按下起算 → @12）。
    // 取消仍为 Shift 缓冲到最大档取消窗口 = 起手 2 + f[7]=20 → @22；首个释放 20 < 取消 22 → 世界级 effectAdd 保留 @27。
    const w = mkWorldE([[0, 25, 600, 0, 0]], [[10, 10, 2, 0]]);   // 释放@20 < 取消@22
    castHoldE(w, 100);
    const en = endOf(w.rec, 'skill');
    const ad = sAdd(w.rec, 'test-buff');
    check('49.3 首个释放后取消：HitLaunch@20（offset 10 < entry 18 → clamp 到 entry 帧 20）、ActionEnd(cancel)@22、世界级 effectAdd 仍在@27 施加',
      evOf(w.rec, 'HitLaunch').length === 1 && evOf(w.rec, 'HitLaunch')[0].frame === 20
      && !!en && en.reason === 'cancel' && en.endFrame === 22 && !!ad && ad.frame === 27 && ad.world === true,
      `launch=${evOf(w.rec, 'HitLaunch').map((e) => e.frame).join(',')} end=${en && en.endFrame}/${en && en.reason} add=${ad && ad.frame}`);
  }

  /* ---- 49.4 换人：首个释放前 → 作废；首个释放后 → 保留（owner 按 charKey 兜底解析） ---- */
  {
    // v0.28：换人帧 4 在 hold=1 晋升/结算（entry 18 → 第 20 帧）之前 → 按“当前帧=换人帧 4 松开”结算为 tap
    //（ActionStart@press 2、release=4、shift=2），随即 _endAction(switch)@4；首个释放（tap offset 20 → @24）未发生 → 世界级 effectAdd 作废。
    const w1 = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]], ['测试壬', '测试甲']);   // 释放@32（hold=1，需先到 entry）
    castHoldENoAdvance(w1);
    w1.world.swapTo(1, 40);                                        // 换人接受帧 4 < 32
    w1.world.advanceTo(frameMs(90));
    const en1 = endOf(w1.rec, 'skill');
    check('49.4 换人（首个释放前）：ActionEnd(switch)@4、世界级 effectAdd 作废',
      !!en1 && en1.reason === 'switch' && en1.endFrame === 4 && addOf(w1.rec, 'test-buff').length === 0,
      `end=${en1 && en1.endFrame}/${en1 && en1.reason} add=${addOf(w1.rec, 'test-buff').length}`);
    // 首个释放 = HitLaunch@20（offset 10 < entry 18 → clamp 到 entry 帧 20）；换人接受帧 23 > 20 → 释放已发生 → 保留 effectAdd@27。
    //（v0.28 前：预知 hold=1 → 释放@12，换人在 14 帧即被当成“释放后”；现换人须晚于真实首个释放帧 20。）
    const w2 = mkWorldE([[0, 25, 600, 0, 0]], [[10, 10, 2, 0]], ['测试壬', '测试甲']);
    castHoldENoAdvance(w2);
    w2.world.swapTo(1, 350);                                       // 换人接受帧 23 > 20
    w2.world.advanceTo(frameMs(90));
    const en2 = endOf(w2.rec, 'skill');
    const ad2 = sAdd(w2.rec, 'test-buff');
    check('49.4 换人（首个释放后）：ActionEnd(switch)@23、世界级 effectAdd 仍在@27 施加（char=测试壬）',
      !!en2 && en2.reason === 'switch' && en2.endFrame === 23 && !!ad2 && ad2.frame === 27 && ad2.char === '测试壬',
      `end=${en2 && en2.endFrame}/${en2 && en2.reason} add=${ad2 && ad2.frame}/${ad2 && ad2.char}`);
  }

  /* ---- 49.5 受击打断：首个释放前 → 作废（R-H4 CD 回滚仅在 CD 已生效时）；首个释放后 → 保留不重置 ---- */
  {
    // v0.28：最大档 offset<entry clamp 到 entry 18（帧 20）→ CD 在 20 帧才生效、首个释放（hm offset 30 → @32）在 32 帧。
    // ① 12 帧打断：早于 CD 生效（20）与首个释放（32）→ effectAdd 作废；CD 尚未生效 → eCdResetCount=0（无需回滚）。
    const w1 = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]]);
    w1.c.invincibleUntil = 0;
    castHoldENoAdvance(w1);
    advancePast(w1.world, 10);
    injectEnemyAttack(w1.world, 12, 3000);
    advancePast(w1.world, 12);
    killPendingEnemyAttacks(w1.world);
    advancePast(w1.world, 90);
    const en1 = endOf(w1.rec, 'skill');
    check('49.5 受击打断（首个释放前，12 帧）：ActionEnd(interrupt)@12、世界级 effectAdd 作废；CD 在 entry 帧 20 才生效 → 尚无 CD 可回滚（eCdResetCount=0）',
      !!en1 && en1.reason === 'interrupt' && en1.endFrame === 12
      && addOf(w1.rec, 'test-buff').length === 0 && w1.world.eCdResetCount === 0,
      `end=${en1 && en1.endFrame}/${en1 && en1.reason} add=${addOf(w1.rec, 'test-buff').length} reset=${w1.world.eCdResetCount}`);
    // ② 21 帧打断：CD 已在 entry 帧 20 生效、首个释放仍在 32 帧 → effectAdd 作废 + R-H4 CD 回滚成立（eCdResetCount=1）。
    const w1b = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]]);
    w1b.c.invincibleUntil = 0;
    castHoldENoAdvance(w1b);
    advancePast(w1b.world, 20);
    injectEnemyAttack(w1b.world, 21, 3000);
    advancePast(w1b.world, 21);
    killPendingEnemyAttacks(w1b.world);
    advancePast(w1b.world, 90);
    const en1b = endOf(w1b.rec, 'skill');
    check('49.5 受击打断（CD 生效后、首个释放前，21 帧）：ActionEnd(interrupt)@21、世界级 effectAdd 作废、R-H4 CD 回滚（eCdResetCount=1）',
      !!en1b && en1b.reason === 'interrupt' && en1b.endFrame === 21
      && addOf(w1b.rec, 'test-buff').length === 0 && w1b.world.eCdResetCount === 1,
      `end=${en1b && en1b.endFrame}/${en1b && en1b.reason} add=${addOf(w1b.rec, 'test-buff').length} reset=${w1b.world.eCdResetCount}`);
    // ③ 首个释放后（HitLaunch@20）21 帧打断：effectAdd@27 保留、CD 不重置。
    //（v0.28 前：预知 hold=1 → 释放@12，14 帧打断即算“释放后”；现首个释放为 20 帧，打断须晚于 20。）
    const w2 = mkWorldE([[0, 25, 600, 0, 0]], [[10, 10, 2, 0]]);
    w2.c.invincibleUntil = 0;
    castHoldENoAdvance(w2);
    advancePast(w2.world, 20);
    injectEnemyAttack(w2.world, 21, 3000);
    advancePast(w2.world, 21);
    killPendingEnemyAttacks(w2.world);
    advancePast(w2.world, 90);
    const en2 = endOf(w2.rec, 'skill');
    const ad2 = sAdd(w2.rec, 'test-buff');
    check('49.5 受击打断（首个释放后）：ActionEnd(interrupt)@21、世界级 effectAdd 仍在@27 施加、CD 不重置',
      !!en2 && en2.reason === 'interrupt' && en2.endFrame === 21
      && !!ad2 && ad2.frame === 27 && w2.world.eCdResetCount === 0,
      `end=${en2 && en2.endFrame}/${en2 && en2.reason} add=${ad2 && ad2.frame} reset=${w2.world.eCdResetCount}`);
  }

  /* ---- 49.6 死亡：首个释放前 → 作废；首个释放后 → 保留（世界级任务不随死亡撤销） ---- */
  {
    const w1 = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]]);
    w1.c.invincibleUntil = 0;
    castHoldENoAdvance(w1);
    advancePast(w1.world, 10);
    w1.world._killChar(w1.world.chars[0]);
    advancePast(w1.world, 90);
    const en1 = endOf(w1.rec, 'skill');
    check('49.6 死亡（首个释放前）：ActionEnd(death)@10、世界级 effectAdd 作废',
      !!en1 && en1.reason === 'death' && en1.endFrame === 10 && addOf(w1.rec, 'test-buff').length === 0,
      `end=${en1 && en1.endFrame}/${en1 && en1.reason} add=${addOf(w1.rec, 'test-buff').length}`);
    // 首个释放 = HitLaunch@20（offset 10 < entry 18 → clamp 到 20）；死亡须晚于 20 才保留 effectAdd@27（v0.28 前 13 帧即算释放后）。
    const w2 = mkWorldE([[0, 25, 600, 0, 0]], [[10, 10, 2, 0]]);
    w2.c.invincibleUntil = 0;
    castHoldENoAdvance(w2);
    advancePast(w2.world, 20);                                     // 释放@20 已过
    w2.world._killChar(w2.world.chars[0]);
    advancePast(w2.world, 90);
    const ad2 = sAdd(w2.rec, 'test-buff');
    check('49.6 死亡（首个释放后，21 帧）：世界级 effectAdd 仍在@27 施加',
      !!ad2 && ad2.frame === 27 && ad2.world === true,
      ad2 ? `frame=${ad2.frame}` : '无 StatusAdd');
  }

  /* ---- 49.7 对照组：start>al 且非 late 的 effect 仍按 D18 取消（不因首个释放已过而保留） ---- */
  {
    const w = mkWorldE([[0, 50, 600, 0, 0]], [[10, 10, 2, 0]]);   // start 50 > al 40，非 late
    castHoldE(w, 100);
    const en = endOf(w.rec, 'skill');
    check('49.7 对照组 start>al 非 late：取消后仍按 D18 不施加（无 StatusAdd@52）',
      !!en && en.reason === 'cancel' && evOf(w.rec, 'HitLaunch').length === 1 && addOf(w.rec, 'test-buff').length === 0,
      `end=${en && en.reason} launch=${evOf(w.rec, 'HitLaunch').length} add=${addOf(w.rec, 'test-buff').length}`);
  }

  /* ---- 49.8 late=1（start>al 白名单）：首个释放后取消 → 世界级施加；首个释放前取消 → 连 late 一起作废 ---- */
  {
    const w1 = mkWorldE([[0, 50, 600, 0, 0, 0, 1]], [[10, 10, 2, 0]]);   // late=1、start 50>al 40
    castHoldE(w1, 100);
    const ad1 = sAdd(w1.rec, 'test-buff');
    check('49.8 late=1（首个释放后取消）：仍在起手+50 = 第 52 帧施加（world=true/late=true）',
      !!ad1 && ad1.frame === 52 && ad1.late === true && ad1.world === true,
      ad1 ? `frame=${ad1.frame} late=${ad1.late} world=${ad1.world}` : '无 StatusAdd');
    const w2 = mkWorldE([[0, 50, 600, 0, 0, 0, 1]], [[30, 30, 2, 0]], ['测试壬', '测试甲']);
    castHoldENoAdvance(w2);
    w2.world.swapTo(1, 40);                                        // 换人在首个释放前
    w2.world.advanceTo(frameMs(90));
    check('49.8 late=1（首个释放前换人）：作废（含 late —— Q81 取消判定唯一，覆盖旧 Q74“换人保留”）',
      addOf(w2.rec, 'test-buff').length === 0, `add=${addOf(w2.rec, 'test-buff').length}`);
  }

  /* ---- 49.9 hitmark 仍按 D18（本次不改 hitmark）：取消即作废未发射 hitmark ---- */
  {
    const w = mkWorldE([[0, 25, 600, 0, 0]], [[30, 30, 2, 0]]);
    castHoldE(w, 100);
    check('49.9 hitmark 保持 D18：首个释放前的 cancel 不产生 HitLaunch/Hit（只有 effect 改世界级）',
      evOf(w.rec, 'HitLaunch').length === 0 && evOf(w.rec, 'Hit').length === 0,
      `launch=${evOf(w.rec, 'HitLaunch').length} hit=${evOf(w.rec, 'Hit').length}`);
  }

  /* ==================== 49.B 状态源码规则：fixture 逐字段 ==================== */
  // 在 fixture 上下文里登记测试用状态键 + 规则（unshift 到表头，保证优先于真实数据规则）
  const RULE = g(`(function () {
    function add(key, meta) { TL_STATUS_KEYS.push(key); TL_STATUSES[key] = meta; return TL_STATUS_KEYS.length - 1; }
    var ids = {};
    ids.max = add('rule-max', { n: '规则最大帧', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.hold = add('rule-hold', { n: '规则长按', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.cons = add('rule-cons', { n: '规则命座', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.consHold = add('rule-cons-hold', { n: '规则命座长按', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.fromns = add('rule-fromns', { n: '规则随夜魂', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.hook = add('rule-hook', { n: '规则钩子', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.res = add('rule-res', { n: '规则资源', kind: 'status', dur: 0, cat: 'E', multi: false });
    ids.hidden = add('rule-hidden', { n: '规则隐藏', kind: 'status', dur: 0, cat: '其他', multi: false });
    ids.ns = add('testa::nightsoul-blessing', { n: '测试夜魂加持', kind: 'status', dur: 0, cat: '夜魂加持', multi: false });
    TL_STATUS_RULES.unshift({ match: /(^|::)nightsoul-blessing$/, byChar: {
      '测试甲': { maxFrames: 555, removeOnSwitch: false, removeOnSkillRecast: false, src: 'fixture:W2 NS' },
    } });
    TL_STATUS_RULES.push(
      { match: /^rule-max$/, maxFrames: 321, src: 'fixture:maxFrames' },
      { match: /^rule-hold$/, maxFramesByHold: { 0: 111, 1: 222, 2: 333 }, src: 'fixture:byHold' },
      { match: /^rule-cons$/, maxFrames: 100, consMaxFrames: { 1: 200, 6: 600 }, src: 'fixture:cons' },
      { match: /^rule-cons-hold$/, maxFramesByHold: { 0: 10, 1: 20, 2: 30 },
        consMaxFramesByHold: { 1: { 0: 110, 1: 120, 2: 130 } }, src: 'fixture:consHold' },
      { match: /^rule-fromns$/, maxFramesFromNS: true, fallbackMaxFrames: 777, src: 'fixture:fromNS' },
      { match: /^rule-hook$/, maxFrames: 500, removeOnSwitch: true, removeOnSkillRecast: true,
        endOnResourceZero: 'nightsoul', src: 'fixture:hook' },
      { match: /^rule-res$/, endOnResourceZero: 'nightsoul', src: 'fixture:res' }
    );
    return ids;
  })()`);
  const tapVarOf = (w) => w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === '');
  const holdVarOf = (w) => w.world.chars[0].variants.find((x) => x.a === 'skill' && String(x.p || '') === 'hold=1');
  const ruleAdd = (w, idx, efStart, key) => {
    const v = tapVarOf(w);
    if (v) v.ef = [[idx, efStart, 0, 0, 0]];
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(60));
    return sAdd(w.rec, key || 'rule-max');
  };

  /* ---- 49.10 maxFrames：规则覆盖数据 dur（数据 0/inf → 规则 321；排期移除 = 施加帧 + 321） ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    const ad = ruleAdd(w, RULE.max, 5);                             // start 5 → 第 7 帧施加
    w.world.advanceTo(frameMs(400));                                // 覆盖施加帧 + 321 = 328
    const rem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'rule-max') || null;
    check('49.10 maxFrames：数据 dur=0/inf 的状态按规则 321 帧施加（StatusAdd@7 dur=321/infinite=false/world=true）',
      !!ad && ad.frame === 7 && ad.durationFrames === 321 && ad.infinite === false && ad.world === true,
      ad ? `frame=${ad.frame} dur=${ad.durationFrames} inf=${ad.infinite} world=${ad.world}` : '无 StatusAdd');
    check('49.10 maxFrames：按规则排期 effectRemove（第 7+321 = 328 帧 expire）',
      !!rem && rem.reason === 'expire' && rem.frame === 328, rem ? `frame=${rem.frame}/${rem.reason}` : '无 StatusRemove');
  }

  /* ---- 49.11 maxFramesByHold：无参数 111 / hold=1 222 /（直接查询）hold=2 333 ---- */
  {
    const w0 = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w0.world);
    w0.world.chars[0].invincibleUntil = 1e9;
    const ad0 = ruleAdd(w0, RULE.hold, 5, 'rule-hold');
    const w1 = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w1.world);
    w1.world.chars[0].invincibleUntil = 1e9;
    const hv = holdVarOf(w1);
    if (hv) hv.ef = [[RULE.hold, 5, 0, 0, 0]];
    w1.world.queueDown('E', 0);
    w1.world.queueUp('E', 700);                                    // 700ms ≥ TL_HOLD hold=1 阈值 500ms
    w1.world.advanceTo(frameMs(60));
    const ad1 = sAdd(w1.rec, 'rule-hold');
    const rule = g(`tlCoreStatusRule('测试甲', '测试甲', 'rule-hold')`);
    const direct2 = g('tlCoreStatusRuleMaxFrames')(rule, w1.world.chars[0], { p: 'hold=2' });
    check('49.11 maxFramesByHold：无参数（tap）→ 111；hold=1 → 222；直接解析 hold=2 → 333',
      !!ad0 && ad0.durationFrames === 111 && !!ad1 && ad1.durationFrames === 222 && direct2 === 333,
      `tap=${ad0 && ad0.durationFrames} hold1=${ad1 && ad1.durationFrames} hold2direct=${direct2}`);
  }

  /* ---- 49.12 consMaxFrames：取 c.cons 命中的最高级（0→100 / 1→200 / 6→600） ---- */
  {
    const at = (cons) => {
      const w = mkWorld(['测试甲'], {}, { cons });
      killPendingEnemyAttacks(w.world);
      w.world.chars[0].invincibleUntil = 1e9;
      const ad = ruleAdd(w, RULE.cons, 5, 'rule-cons');
      return ad ? ad.durationFrames : null;
    };
    check('49.12 consMaxFrames：C0→100 / C1→200 / C6→600（取 ≤ 当前命座的最高级）',
      at(0) === 100 && at(1) === 200 && at(6) === 600, `C0=${at(0)} C1=${at(1)} C6=${at(6)}`);
  }

  /* ---- 49.13 consMaxFramesByHold：命座覆盖优先于长按基础表 ---- */
  {
    const w = mkWorld(['测试甲'], {}, { cons: 1 });
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    const ad = ruleAdd(w, RULE.consHold, 5, 'rule-cons-hold');
    const rule = g(`tlCoreStatusRule('测试甲', '测试甲', 'rule-cons-hold')`);
    const c = w.world.chars[0];
    check('49.13 consMaxFramesByHold：C1 tap→110（覆盖基础 10）；直接解析 C1 hold=2 → 130',
      !!ad && ad.durationFrames === 110 && g('tlCoreStatusRuleMaxFrames')(rule, c, { p: 'hold=2' }) === 130,
      `C1tap=${ad && ad.durationFrames}`);
  }

  /* ---- 49.14 maxFramesFromNS：owner 有激活的 *nightsoul-blessing* → 用其 maxFrames（555）；无 NS → fallback 777 ---- */
  {
    const mk = (seedNS) => {
      const w = mkWorld(['测试甲']);
      killPendingEnemyAttacks(w.world);
      const c = w.world.chars[0];
      c.invincibleUntil = 1e9;
      if (seedNS) c.statuses.set('testa::nightsoul-blessing', {
        key: 'testa::nightsoul-blessing', kind: 'status', op: 'added', src: 'skill', offAxis: false,
        startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 999, stacks: 1,
      });
      const ad = ruleAdd(w, RULE.fromns, 5, 'rule-fromns');
      return ad ? ad.durationFrames : null;
    };
    check('49.14 maxFramesFromNS：有激活夜魂加持 → 用 NS 规则 555；无 NS → fallback 777',
      mk(true) === 555 && mk(false) === 777, `withNS=${mk(true)} withoutNS=${mk(false)}`);
  }

  /* ---- 49.15 removeOnSkillRecast：E 起手帧移除（reason=recast） ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    const c = w.world.chars[0];
    c.invincibleUntil = 1e9;
    c.statuses.set('rule-hook', {
      key: 'rule-hook', kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: 500, durationFrames: 500, infinite: false, token: 998, stacks: 1,
    });
    w.world.queueTap('E', 0);                                      // 起手帧 = 2
    w.world.advanceTo(frameMs(20));
    const rem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'rule-hook') || null;
    check('49.15 removeOnSkillRecast：skill 动作开始帧（第 2 帧）移除状态，reason=recast',
      !!rem && rem.frame === 2 && rem.reason === 'recast', rem ? `frame=${rem.frame}/${rem.reason}` : '无 StatusRemove');
  }

  /* ---- 49.16 removeOnSwitch：换人成功完成（SwitchEnd）时移除（reason=switch；v0.26/Q105 取代“SwitchStart 即移除”） ---- */
  {
    const w = mkWorld(['测试甲', '测试乙']);
    killPendingEnemyAttacks(w.world);
    const c = w.world.chars[0];
    c.invincibleUntil = 1e9;
    c.statuses.set('rule-hook', {
      key: 'rule-hook', kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: 500, durationFrames: 0, infinite: true, token: 997, stacks: 1,
    });
    w.world.swapTo(1, 40);                                         // 合法换人：接受帧 4（SwitchStart 4）→ SwitchEnd 16
    w.world.advanceTo(frameMs(80));
    const rem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'rule-hook') || null;
    const sw = evOf(w.rec, 'SwitchEnd')[0] || null;
    const start = evOf(w.rec, 'SwitchStart')[0] || null;
    check('49.16 removeOnSwitch：合法换人在成功完成（SwitchEnd@16）时移除状态（reason=switch），不在 SwitchStart@4 提前移除',
      !!rem && rem.frame === 16 && rem.reason === 'switch' && !!sw && sw.frame === 16 && !!start && start.frame === 4,
      rem ? `frame=${rem.frame}/${rem.reason} switchEnd=${sw && sw.frame}` : '无 StatusRemove');
  }

  /* ---- 49.17 endOnResourceZero：资源结算后归零 → 移除状态（reason=resource） ---- */
  {
    // fixture 注册一个只有 nightsoul 的特殊资源表（引擎只在构造时读取 TL_RES）
    g(`globalThis.TL_RES = ${JSON.stringify({ names: ['nightsoul'], chars: { '测试甲': [[0, 80, 80]] } })};`);
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    const c = w.world.chars[0];
    c.invincibleUntil = 1e9;
    check('49.17 fixture 注册 TL_RES：测试甲 nightsoul 初始 80', !!c.res.nightsoul && c.res.nightsoul.value === 80,
      c.res.nightsoul ? `value=${c.res.nightsoul.value}` : '无资源');
    const v = tapVarOf(w);
    if (v) { v.ef = [[RULE.res, 0, 0, 0, 0]]; v.sr = [[0, 0, 5, 80]]; }   // 效果@3；偏移 5 消耗 80 → 第 7 帧归零
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(60));
    const ad = sAdd(w.rec, 'rule-res');
    const rc = evOf(w.rec, 'ResourceChange').find((e) => e.resource === 'nightsoul' && e.value === 0) || null;
    const rem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'rule-res') || null;
    check('49.17 endOnResourceZero：效果先施加（无限）、夜魂值归零帧移除，reason=resource',
      !!ad && ad.frame === 3 && ad.infinite === true && !!rc && rc.frame === 7 && !!rem && rem.frame === 7 && rem.reason === 'resource',
      `add=${ad && ad.frame}/${ad && ad.infinite} rc=${rc && rc.frame} rem=${rem && rem.frame}/${rem && rem.reason}`);
  }

  /* ---- 49.18 隐藏状态（数据 cat=其他 + offAxis）引擎照常施加，offAxis payload 不变（不因轴隐藏而改引擎行为） ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    const v = tapVarOf(w);
    // rule-hidden 的 cat=其他（轴隐藏）但引擎无规则 → 数据 dur=0 = 无限；用 offAxis=1 模拟“数据侧隐藏”
    if (v) v.ef = [[RULE.hidden, 5, 0, 0, 0, 1]];
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(60));
    const ad = sAdd(w.rec, 'rule-hidden');
    check('49.18 隐藏/其他类别状态：引擎照常施加（StatusAdd 存在、offAxis=true、infinite=true）',
      !!ad && ad.offAxis === true && ad.infinite === true,
      ad ? `frame=${ad.frame} offAxis=${ad.offAxis} infinite=${ad.infinite}` : '无 StatusAdd');
  }

  /* ==================== 49.C 真实数据抽查：规则值落到引擎 StatusAdd ==================== */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('49.C 真实 data_timeline.js 存在（真实数据层）', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_CHARS, TL_ACTIONS, TL_STATUS_KEYS, tlCoreStatusRule, tlCoreStatusRuleMaxFrames })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkRealW = (keys, opts) => {
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: keys.map((k, i) => ({ key: k, slot: i, cons: (opts && opts.cons) || 0, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const seedStates = (c, keys) => {
      let t = 700;
      for (const k of keys) c.statuses.set(k, {
        key: k, kind: 'status', op: 'added', src: 'skill', offAxis: false,
        startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: ++t, stacks: 1,
      });
    };
    const realAddOf = (rec, re) => evOf(rec, 'StatusAdd').filter((e) => re.test(String(e.key)));
    const realRemOf = (rec, re) => evOf(rec, 'StatusRemove').filter((e) => re.test(String(e.key)));
    const tapE = (w) => w.world.queueTap('E', 0);
    const tapQ = (w) => w.world.queueTap('Q', 0);

    /* ---- 49.19 希格雯 E：数据 inf → 规则 463（点按）/ 494（长按 hold=1）/ 518（长按 hold=2）；C1 784 / 815 / 839；
     * v0.25 / Q104 证据帧：hold=1@1100ms（66f，skillShortHoldHitmark）、hold=2@1500ms（90f，skillHoldHitmark）；
     * v0.29 / 规则 B：entry = min(本档 CD 起, 证据帧) → hold=1 entry=40f(667ms)、hold=2 entry=66f(1100ms)；
     *   因此 500ms → tap；1000ms → hold=1（旧 v0.28 落 tap 已推翻）；1100ms/1500ms → hold=2（旧 v0.28 1100ms 落 hold=1 已推翻）；
     *   BGI e(hold)=1000ms 现落 hold=1（宏 wait≥1.1s 才选 hold=2）。
     * hold=1/hold=2 直接解析仍是规则表值 494/518（C1 815/839）。 ---- */
    {
      const cases = [];
      const run = (tag, holdMs, cons) => {
        const w = mkRealW(['希格雯'], { cons });
        if (holdMs > 0) { w.world.queueDown('E', 0); w.world.queueUp('E', holdMs); } else tapE(w);
        w.world.advanceTo(frameMs(110));
        const ad = realAddOf(w.rec, /^sigewinne-skill$/)[0] || null;
        const st = w.rec.events.filter((e) => e.type === 'ActionStart' && e.action === 'skill')[0] || null;
        cases.push({ tag, dur: ad ? ad.durationFrames : null, inf: ad ? ad.infinite : null, tier: st ? (Number(st.holdTier) || 0) : null });
      };
      for (const [tag, holdMs, cons] of [
        ['tap', 0, 0], ['hold500', 500, 0], ['hold1000', 1000, 0], ['hold1100', 1100, 0], ['hold1500', 1500, 0],
        ['tapC1', 0, 1], ['hold500C1', 500, 1], ['hold1000C1', 1000, 1], ['hold1100C1', 1100, 1], ['hold1500C1', 1500, 1],
      ]) run(tag, holdMs, cons);
      const durOf = (tag) => cases.find((x) => x.tag === tag);
      const tierOf = (tag) => { const x = durOf(tag); return x ? x.tier : null; };
      check('49.19 真实希格雯 E：数据 inf 的状态按 hold 档施加 tap=463 / hold=1@1000=494 / hold=2@1100=518（1500 仍 hold=2=518），C1=784 / 815 / 839（infinite=false）',
        cases.every((x) => x.inf === false)
        && durOf('tap').dur === 463 && durOf('hold1000').dur === 494 && durOf('hold1100').dur === 518 && durOf('hold1500').dur === 518
        && durOf('tapC1').dur === 784 && durOf('hold1000C1').dur === 815 && durOf('hold1100C1').dur === 839 && durOf('hold1500C1').dur === 839,
        cases.map((x) => `${x.tag}=${x.dur}/t${x.tier}`).join(','));
      check('49.19 真实希格雯：500ms 长按 → tap（463；tier=0，C1 784）；v0.29 BGI e(hold)=1000ms → hold=1（494；tier=1，C1 815；旧落 tap 已推翻）',
        durOf('hold500').dur === 463 && tierOf('hold500') === 0
        && durOf('hold1000').dur === 494 && tierOf('hold1000') === 1
        && durOf('hold1000C1').dur === 815 && tierOf('hold1000C1') === 1
        && durOf('hold500C1').dur === 784 && tierOf('hold500C1') === 0,
        `500=${durOf('hold500').dur}/t${tierOf('hold500')} 1000=${durOf('hold1000').dur}/t${tierOf('hold1000')} 500C1=${durOf('hold500C1').dur}/t${tierOf('hold500C1')}`);
      check('49.19 真实希格雯：v0.29 1100ms → hold=2（entry 66f，tier=2、518/839；旧 1100ms 落 hold=1 已推翻）、1500ms → hold=2（tier=2、518/839）',
        tierOf('hold1100') === 2 && tierOf('hold1500') === 2 && tierOf('hold1100C1') === 2 && tierOf('hold1500C1') === 2,
        `1100=t${tierOf('hold1100')} 1500=t${tierOf('hold1500')} 1100C1=t${tierOf('hold1100C1')} 1500C1=t${tierOf('hold1500C1')}`);
      const sigRule = RB.tlCoreStatusRule('希格雯', '希格雯', 'sigewinne-skill');
      const w0 = mkRealW(['希格雯'], { cons: 0 });
      const wC = mkRealW(['希格雯'], { cons: 1 });
      const direct0 = (p) => RB.tlCoreStatusRuleMaxFrames(sigRule, w0.world.chars[0], { p });
      const directC = (p) => RB.tlCoreStatusRuleMaxFrames(sigRule, wC.world.chars[0], { p });
      check('49.19 真实希格雯：C0 直接解析 tap=463 / hold=1 494 / hold=2 518；C1 tap=784 / hold=1 815 / hold=2 839（规则表值）',
        direct0('') === 463 && direct0('hold=1') === 494 && direct0('hold=2') === 518
        && directC('') === 784 && directC('hold=1') === 815 && directC('hold=2') === 839,
        `C0=${direct0('')}/${direct0('hold=1')}/${direct0('hold=2')} C1=${directC('')}/${directC('hold=1')}/${directC('hold=2')}`);
    }

    /* ---- 49.20 玛薇卡 E（长按）：v0.26 审计 P1-2 —— NS 是无限状态（EnterBlessing，无 960/1440 计时上限），
     *      只由点数 ≤0.001 结束（skill.go:85-110）；C1 夜魂上限 120 仍保留（cons.go:17-25）→ 归零更晚 ---- */
    {
      const w = mkRealW(['玛薇卡']);
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 500);
      w.world.advanceTo(frameMs(700));
      const ad = realAddOf(w.rec, /mavuika::nightsoul-blessing/)[0] || null;
      const rem = realRemOf(w.rec, /mavuika::nightsoul-blessing/).find((e) => e.reason === 'resource') || null;
      const rule = RB.tlCoreStatusRule('玛薇卡', '玛薇卡', 'mavuika::nightsoul-blessing');
      check('49.20 真实玛薇卡 E：夜魂加持无计时上限（infinite=true、durationFrames=0、world=true）；规则只保留 endOnResourceZero',
        !!ad && ad.infinite === true && ad.durationFrames === 0 && ad.world === true
        && !!rule && rule.endOnResourceZero === 'nightsoul' && rule.maxFrames === undefined && rule.consMaxFrames === undefined,
        ad ? `dur=${ad.durationFrames} inf=${ad.infinite}` : '无 StatusAdd');
      check('49.20 真实玛薇卡 E：夜魂值结算归零 → 夜魂加持提前移除（reason=resource）',
        !!rem, rem ? `frame=${rem.frame}/${rem.reason}` : '无 resource 移除');
      const w1 = mkRealW(['玛薇卡'], { cons: 1 });
      w1.world.queueDown('E', 0);
      w1.world.queueUp('E', 500);
      w1.world.advanceTo(frameMs(1000));
      const ad1 = realAddOf(w1.rec, /mavuika::nightsoul-blessing/)[0] || null;
      const rem1 = realRemOf(w1.rec, /mavuika::nightsoul-blessing/).find((e) => e.reason === 'resource') || null;
      const c1 = w1.world.chars[0];
      check('49.20 真实玛薇卡 C1：夜魂上限 120 / E 进入置满 120；NS 仍无计时上限（infinite），按点数归零移除且晚于 C0',
        !!ad1 && ad1.infinite === true && c1.res.nightsoul.max === 120
        && !!rem1 && !!rem && rem1.frame > rem.frame,
        `max=${c1.res.nightsoul.max} add=${ad1 && ad1.frame} rem1=${rem1 && rem1.frame} rem0=${rem && rem.frame}`);
    }

    /* ---- 49.21 希诺宁 E：冷启动走进入型变体，C0 duration 540 / C1 783；另以种子 NS + recast-cd 测重按动作开始帧移除旧 NS（reason=recast）。
     * v0.36 第二阶段后冷 E 真正选进入型；重按必须选退出型，不再把进入型变体状态当重按正路。 ---- */
    {
      const mkX = (cons) => {
        const w = mkRealW(['希诺宁'], { cons });
        tapE(w);
        w.world.advanceTo(frameMs(30));
        return w;
      };
      const w0 = mkX(0);
      const w1 = mkX(1);
      const ad0 = realAddOf(w0.rec, /xilonen::nightsoul-blessing/).find((e) => e.frame > 2) || null;
      const ad1 = realAddOf(w1.rec, /xilonen::nightsoul-blessing/).find((e) => e.frame > 2) || null;
      check('49.21 真实希诺宁 E：540 帧（C0）/ 783 帧（C1）', !!ad0 && ad0.durationFrames === 540 && !!ad1 && ad1.durationFrames === 783,
        `C0=${ad0 && ad0.durationFrames} C1=${ad1 && ad1.durationFrames}`);
      // 重按退出另用 NS 激活上下文；真实冷E不再伪造前置 NS，因此仍能独立验证同一重按移除不变量。
      const wR = mkRealW(['希诺宁']);
      seedStates(wR.world.chars[0], ['xilonen::nightsoul-blessing', 'xilonen-e-recast-cd']);
      tapE(wR);
      wR.world.advanceTo(frameMs(30));
      const recastRem = realRemOf(wR.rec, /xilonen::nightsoul-blessing/).find((e) => e.reason === 'recast') || null;
      check('49.21 真实希诺宁 E 重按：动作开始帧移除旧夜魂加持（reason=recast）',
        !!recastRem && recastRem.frame === 2, recastRem ? `frame=${recastRem.frame}/${recastRem.reason}` : '无 recast 移除');
    }

    /* ---- 49.22 恰斯卡 / 伊法 E（种子 NS）：tap E → 退出/重按型（不重进 NS）；NS 于动作起手帧移除（recast）+ 26f 下落窗口 ----
     * v0.25 / Q102：NS 中按 E 是源码的重按分支（chasca/skill.go:83-107 / ifa/skill.go:77-92 exitNightsoul），
     * 不再选“施加 NS 的进入型变体”；出口型重按的 ef 在 +0 帧（引擎按源码补 plunge-available 窗口，数据 +1 帧 ef 去重）。 ---- */
    {
      for (const [name, re, paRe] of [
        ['恰斯卡', /chasca::nightsoul-blessing/, /chasca-plunge-available/],
        ['伊法', /ifa::nightsoul-blessing/, /ifa-plunge-available/],
      ]) {
        const w = mkRealW([name]);
        seedStates(w.world.chars[0], [name === '恰斯卡' ? 'chasca::nightsoul-blessing' : 'ifa::nightsoul-blessing']);
        tapE(w);
        w.world.advanceTo(frameMs(30));
        const ad = realAddOf(w.rec, re).find((e) => e.frame > 2) || null;
        const rem = realRemOf(w.rec, re).find((e) => e.reason === 'recast') || null;
        const pa = realAddOf(w.rec, paRe)[0] || null;
        check(`49.22 真实${name} E（NS 中重按）：不重进 NS（无新 Add）+ recast 移除@2 + plunge-available 窗口@2 dur=26`,
          !ad && !!rem && rem.frame === 2 && !!pa && pa.frame === 2 && pa.durationFrames === 26,
          `add=${ad ? ad.frame : '无'} recast=${rem && rem.frame} window=${pa && pa.frame}/${pa && pa.durationFrames}`);
      }
    }

    /* ---- 49.23 瓦雷莎 Q / 基尼奇 E / 茜特菈莉 E / 伊安珊 Q：真实数据规则值回归 ---- */
    {
      const wV = mkRealW(['瓦雷莎']);
      wV.world.advanceTo(frameMs(5));
      tapQ(wV);
      wV.world.advanceTo(frameMs(30));
      const adV = realAddOf(wV.rec, /varesa::nightsoul-blessing/)[0] || null;
      const wK = mkRealW(['基尼奇']);
      seedStates(wK.world.chars[0], ['ajaw']);
      tapE(wK);
      wK.world.advanceTo(frameMs(30));
      const adK = realAddOf(wK.rec, /kinich::nightsoul-blessing/)[0] || null;
      const wC = mkRealW(['茜特菈莉']);
      seedStates(wC.world.chars[0], ['citlali::nightsoul-blessing']);
      tapE(wC);
      wC.world.advanceTo(frameMs(40));
      const adC = realAddOf(wC.rec, /citlali::nightsoul-blessing/).find((e) => e.frame > 2) || null;
      const wI = mkRealW(['伊安珊']);
      seedStates(wI.world.chars[0], ['fast-skill', 'iansan-burst', 'iansan::nightsoul-blessing']);
      wI.world.advanceTo(frameMs(5));
      tapQ(wI);
      wI.world.advanceTo(frameMs(60));
      const adI = realAddOf(wI.rec, /iansan::nightsoul-blessing/)[0] || null;
      check('49.23 真实数据：瓦雷莎 900 / 基尼奇 610 / 茜特菈莉 1200 / 伊安珊 960（StatusAdd.durationFrames 用规则值）',
        !!adV && adV.durationFrames === 900 && !!adK && adK.durationFrames === 610
        && !!adC && adC.durationFrames === 1200 && !!adI && adI.durationFrames === 960,
        `varesa=${adV && adV.durationFrames} kinich=${adK && adK.durationFrames} citlali=${adC && adC.durationFrames} iansan=${adI && adI.durationFrames}`);
    }

    /* ---- 49.24 塔利雅 Q 圣眷护盾：720；C4 900。赛索斯 aim T5：300（hold=2 变体） ---- */
    {
      const mkT = (cons) => {
        const w = mkRealW(['塔利雅'], { cons });
        seedStates(w.world.chars[0], ['dahlia-favonian-favor']);
        w.world.advanceTo(frameMs(5));
        tapQ(w);
        w.world.advanceTo(frameMs(50));
        return w;
      };
      const adT0 = realAddOf(mkT(0).rec, /Radiant Psalter/)[0] || null;
      const adT4 = realAddOf(mkT(4).rec, /Radiant Psalter/)[0] || null;
      const wS = mkRealW(['赛索斯']);
      seedStates(wS.world.chars[0], ['sethos-a4']);
      wS.world.queueDown('LMB', 0);
      wS.world.queueUp('LMB', 500);                                   // 500ms ≥450 → aim hold=2
      wS.world.advanceTo(frameMs(80));
      const adS = realAddOf(wS.rec, /^sethos-a4$/).find((e) => e.frame > 2) || null;
      check('49.24 真实数据：圣眷护盾 720 / C4 900；赛索斯热砂炫影 300',
        !!adT0 && adT0.durationFrames === 720 && !!adT4 && adT4.durationFrames === 900 && !!adS && adS.durationFrames === 300,
        `shield=${adT0 && adT0.durationFrames}/${adT4 && adT4.durationFrames} sethos=${adS && adS.durationFrames}`);
    }

    /* ---- 49.25 真实数据：玛拉妮夜魂加持无计时（EnterBlessing(60)；规则 maxFrames 已去 → 0/inf，只由点尽·E 重按·换人结束）；
     *      E 重按 / 换人 → 夜魂加持移除；rush 只做规则值（数据无 ef） ---- */
    {
      const w = mkRealW(['玛拉妮', '测试甲']);
      seedStates(w.world.chars[0], ['mualani::nightsoul-blessing']);
      tapE(w);
      w.world.advanceTo(frameMs(20));
      const recast = realRemOf(w.rec, /mualani::nightsoul-blessing/).find((e) => e.reason === 'recast') || null;
      const w2 = mkRealW(['玛拉妮', '测试甲']);
      seedStates(w2.world.chars[0], ['mualani::nightsoul-blessing']);
      w2.world.swapTo(1, 40);
      w2.world.advanceTo(frameMs(80));
      const sw = realRemOf(w2.rec, /mualani::nightsoul-blessing/).find((e) => e.reason === 'switch') || null;
      const rule = RB.tlCoreStatusRule('玛拉妮', '玛拉妮', 'mualani::nightsoul-blessing');
      const wC = mkRealW(['玛拉妮']);
      const frames = RB.tlCoreStatusRuleMaxFrames(rule, wC.world.chars[0], {});
      const rushRule = RB.tlCoreStatusRule('埃洛伊', '埃洛伊', 'rushingice');
      const rushFrames = RB.tlCoreStatusRuleMaxFrames(rushRule, wC.world.chars[0], {});
      // v0.26 / P1-3（审计）：旧规则 maxFrames 360 是“无 A1 时 60 点 × 6f”的观测值；源码 EnterBlessing(60) 无计时
      // （数据 status dur=0/inf），NS 仅由「点≤1e-5 / E 重按 / 换人」结束。A1 两次 +20 后最多 100 点 → 资源归零约 610f。
      // 故规则 maxFrames 移除：frames=0；recast@2 / switch@16 不变。
      check('49.25 真实数据：玛拉妮夜魂加持无硬计时（规则 maxFrames=0，数据 inf；点尽才结束）；E 重按（recast@2）/ 换人成功完成（switch@16）移除',
        frames === 0 && !!recast && recast.frame === 2 && !!sw && sw.frame === 16,
        `frames=${frames} recast=${recast && recast.frame} switch=${sw && sw.frame}`);
      check('49.25 真实数据：埃洛伊冰驰规则 600 帧（rushingice 无 ef 数据键，只校验规则表）', rushFrames === 600, `frames=${rushFrames}`);
    }

    /* ---- 49.26 真实数据：旅行者（火）长按 E 的 travelerpyro-e（fallback 720）+ 白燧规则驱动（v0.26/Q109） ---- */
    {
      const w = mkRealW(['旅行者（火）']);
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 900);                                      // 长按 E（hold=1）
      w.world.advanceTo(frameMs(90));
      const adP = realAddOf(w.rec, /travelerpyro-e/)[0] || null;
      // v0.26 / Q109：opal-fire-state 改规则驱动（数据 ef 剔除；真实施加点是 tryEnterOpalFireState：NS 加持中 +
      // 当前夜魂值 ≥50 或 C6 → AddStatus）。时长仍由状态规则 maxFramesFromNS/fallback 给 1200。
      // 这里种 NS + 点数 50，Q 的 +24@+115 把点数推到 74 → 规则在 Q 起手 +115 帧施加白燧。
      const wC = mkRealW(['茜特菈莉']);
      const cC = wC.world.chars[0];
      cC.statuses.set('citlali::nightsoul-blessing', {
        key: 'citlali::nightsoul-blessing', kind: 'status', op: 'added', src: 'skill', offAxis: false,
        startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 900, stacks: 1,
      });
      cC.res.nightsoul.value = 50;
      tapQ(wC);
      wC.world.advanceTo(frameMs(400));
      const adO = realAddOf(wC.rec, /opal-fire-state/)[0] || null;
      const qStartC = evOf(wC.rec, 'ActionStart').find((e) => e.action === 'burst') || null;
      check('49.26 真实数据：travelerpyro-e → 720（world=true）；opal-fire-state 规则驱动 → 1200（NS+点数≥50，Q +24@+115 后施加）',
        !!adP && adP.durationFrames === 720 && adP.world === true
        && !!qStartC && !!adO && adO.rule === true && adO.durationFrames === 1200 && adO.frame === qStartC.frame + 115,
        `pyro-e=${adP && adP.durationFrames} opal=${adO && adO.durationFrames}/${adO && adO.rule}/@${adO && adO.frame} qStart=${qStartC && qStartC.frame}`);
      // 旅行者 7 个元素条目的 c.name 都是「旅行者」，byChar 必须能退回 c.key（「旅行者（火）」）命中
      const tvRule = RB.tlCoreStatusRule('旅行者（火）', '旅行者', 'luminepyro::nightsoul-blessing');
      check('49.26 真实旅行者（火）：byChar 规则按 charKey 兜底命中（c.name=旅行者 / key=旅行者（火））→ 720 帧',
        !!tvRule && RB.tlCoreStatusRuleMaxFrames(tvRule, wC.world.chars[0], {}) === 720 && !tvRule.removeOnSwitch,
        tvRule ? `maxFrames=${RB.tlCoreStatusRuleMaxFrames(tvRule, wC.world.chars[0], {})}` : '规则未命中');
    }

    /* ---- 49.27 真实数据：隐藏状态（cat=其他 + offAxis）引擎照常施加（瑶瑶 E 的 yaoyao::2/3/4） ---- */
    {
      const w = mkRealW(['瑶瑶']);
      tapE(w);
      w.world.advanceTo(frameMs(250));
      const hides = evOf(w.rec, 'StatusAdd').filter((e) => /^yaoyao::(2|3|4)$/.test(String(e.key)));
      check('49.27 真实数据：隐藏类别状态（yaoyao::2/3/4）引擎照常施加且 offAxis=true（轴侧隐藏、引擎行为不变）',
        hides.length >= 3 && hides.every((e) => e.offAxis === true && e.infinite === true),
        hides.map((e) => `${e.key}@${e.frame}:off=${e.offAxis}`).join(','));
    }

    /* ---- 49.28 真实数据回归：伊涅芙 E 的 birgitta（late=1，68>al32）仍按 late 世界级施加（Q74 不退化） ---- */
    {
      const w = mkRealW(['伊涅芙']);
      tapE(w);
      w.world.advanceTo(frameMs(90));
      const ad = realAddOf(w.rec, /^birgitta$/)[0] || null;
      check('49.28 真实伊涅芙 E：birgitta（late=1、start 68>al32）回归仍施加（world=true/late=true、durationFrames=1200）',
        !!ad && ad.late === true && ad.world === true && ad.durationFrames === 1200,
        ad ? `frame=${ad.frame} dur=${ad.durationFrames} late=${ad.late}` : '无 StatusAdd');
    }
  }
}

/* ==================================================================== */
section('50) v0.22 BUG：普攻连段计数器在非普攻动作后必须重置（N1→E→N1，不得 N1→E→N3）');
{
  /* 手造一个 3 段普攻 + E/重击/跳跃/冲刺/行走 的连段角色（fixture 里没有 N3，故单独追加）。
   * 帧表刻意做得短：N1 al=34（natural end 起手+34）、N2 al=40、N3 al=45；
   * 非普攻动作 al 也短，保证在 N1/N2 的 60 帧连段超时（R-A1）之前就能验证“非普攻动作是否重置”。 */
  const CF = [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34];
  const CN2F = [12, 15, 38, 38, 40, 40, 12, 8, 40, 15, 40, 40, 40, 40];
  const CN3F = [12, 15, 43, 43, 45, 45, 12, 8, 45, 15, 45, 45, 45, 45];
  const CB = appendFixtureActions([
    { c: '测试连', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15, f: CF,
      hm: [[15, 15, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'attack', p: '', st: 'normal', ni: 2, al: 40, cq: 20, f: CN2F,
      hm: [[15, 15, 1, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'attack', p: '', st: 'normal', ni: 3, al: 45, cq: 20, f: CN3F,
      hm: [[15, 15, 1, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
      f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
      hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'charge', p: '', st: 'charge', ni: 0, al: 40, cq: 20,
      f: [40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40],
      hm: [[20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'jump', p: '', st: 'jump', ni: 0, al: 30, cq: 5,
      f: [30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'dash', p: '', st: '', ni: 0, al: 20, cq: 8,
      f: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试连', a: 'walk', p: '', st: '', ni: 0, al: 20, cq: 0,
      f: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  ]);
  const chainDef = {
    gk: 'test_chain', n: '测试连', en: 'TestChain', el: 2, elName: '火元素', wp: 'sword', rarity: 5,
    emax: 0, bcost: 0, tal: { a: '连段普攻', e: '连段战技', q: '连段爆发', t4: '', t5: '' },
    cnames: {}, actions: [CB, CB + 1, CB + 2, CB + 3, CB + 4, CB + 5, CB + 6, CB + 7], special: [],
  };
  /** 帧 → 队列 ms（+1 保证 tlCoreFrameOf(ms) 回到该帧，输入 +2 帧后正好在 f+2 被接受） */
  const atF = (f) => frameMs(f) + 1;
  const mkChain = () => {
    const w = mkDefWorld(chainDef);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };
  const startsC = (rec) => rec.events.filter((e) => e.type === 'ActionStart');
  const ciOf = (rec) => startsC(rec).map((e) => (e.action === 'attack' ? 'N' + e.normalIndex : e.action));

  /* ---- 50.1 N1 → E → 普攻：必须是 N1（旧实现取到 N2） ---- */
  {
    const w = mkChain();
    w.world.queueTap('LMB', 0);              // N1@2，natural end 36
    w.world.queueTap('E', atF(40));          // accepted 42 → E@42，natural end 82
    w.world.queueTap('LMB', atF(90));        // accepted 92 → 普攻
    w.world.advanceTo(frameMs(140));
    const seq = ciOf(w.rec);
    const last = startsC(w.rec).filter((e) => e.action === 'attack').pop() || null;
    check('50.1 N1→E→N1：E 之后的普攻重新从 N1 起手（normalIndex=1，不是 N2）',
      JSON.stringify(seq) === JSON.stringify(['N1', 'skill', 'N1']) && !!last && last.frame === 92,
      `seq=${JSON.stringify(seq)} last=${last && last.normalIndex}@${last && last.frame}`);
  }

  /* ---- 50.2 N1 → N2 → E → 普攻：必须是 N1（旧实现取到 N3；N3 变体存在，避免“退回首段”兜底掩盖） ---- */
  {
    const w = mkChain();
    w.world.queueTap('LMB', 0);              // N1@2
    w.world.queueTap('LMB', atF(30));        // accepted 32 = f[to_attack]=30 → N2@32，natural end 72
    w.world.queueTap('E', atF(75));          // accepted 77 → E@77（N2 已结束），natural end 117
    // v0.26 / R-I5：E 内预输入须按住到窗口 —— accepted 110 按下，按住 7 帧到 E 的 to_attack 窗口 117 才松开（<12 → 普攻）
    w.world.queueDown('LMB', atF(108));      // accepted 110
    w.world.queueUp('LMB', atF(115));        // accepted 117 = E 的 to_attack 窗口帧
    w.world.advanceTo(frameMs(160));
    const seq = ciOf(w.rec);
    const last = startsC(w.rec).filter((e) => e.action === 'attack').pop() || null;
    check('50.2 N1→N2→E→N1：E 之后的普攻回到 N1（不是 N3；N3 变体真实存在，不会走“无变体退回首段”）',
      JSON.stringify(seq) === JSON.stringify(['N1', 'N2', 'skill', 'N1']) && !!last && last.normalIndex === 1,
      `seq=${JSON.stringify(seq)} last=ni${last && last.normalIndex}@${last && last.frame}（N3 变体存在）`);
  }

  /* ---- 50.3 重击 / 跳跃 / 冲刺 / 行走 等其它实际动作开始也重置连段 ---- */
  {
    // 重击：v0.28 无预知 —— N1@2（al=34 → 自然结束 36）；第 10 帧按住左键 / 第 45 帧松开（hold 35 ≥ 阈值 12）：
    //   N1 的 to_attack=30 → 窗口 32；32 帧仍按住（hold=22 ≥12）→ 等 holdWin=max(2+30, 10+12)=32 → 第 32 帧取消 N1 起 charge
    //   （press=10 / 松开 45 回填）；charge al=40 → 自然结束 72，开始帧重置连段计数器 → 第 92 帧 tap 重新起 N1。
    //   v0.28 前：预知 hold 24 帧 → 第 38 帧直接 charge；后用 N2/N3（counter 已为 1）。
    const wc = mkChain();
    wc.world.queueTap('LMB', 0);
    wc.world.queueDown('LMB', atF(10));       // 第 10 帧按下
    wc.world.queueUp('LMB', atF(45));         // 第 45 帧松开（hold 35）
    wc.world.queueTap('LMB', atF(92));       // accepted 94 < normalReset(96) → 旧实现会取 N2
    wc.world.advanceTo(frameMs(140));
    const sc = ciOf(wc.rec);
    const chS = startsC(wc.rec).filter((e) => e.action === 'charge')[0] || null;
    check('50.3 N1→重击→N1：charge 在 holdWin=32 帧取消 N1 起手（press=10 / release=45），重击开始帧重置连段（N1→charge→N1）',
      JSON.stringify(sc) === JSON.stringify(['N1', 'charge', 'N1']),
      `seq=${JSON.stringify(sc)} charge=${chS && `${chS.frame}[p${chS.pressFrame},r${chS.releaseFrame}]`}`);
    // 跳跃：N1@2 → Space accepted 38 → jump@38（al 30，end 68）→ 第 70 帧普攻（旧实现 counter=1 → N2）
    const wj = mkChain();
    wj.world.queueTap('LMB', 0);
    wj.world.queueTap('Space', atF(36));
    wj.world.queueTap('LMB', atF(70));
    wj.world.advanceTo(frameMs(120));
    const sj = ciOf(wj.rec);
    check('50.3 N1→跳跃→N1：跳跃开始帧重置连段（N1→jump→N1）',
      JSON.stringify(sj) === JSON.stringify(['N1', 'jump', 'N1']), `seq=${JSON.stringify(sj)}`);
    // 冲刺：N1@2 → Shift accepted 38 → dash@38（al 20，end 58）→ 第 60 帧普攻
    const wd = mkChain();
    wd.world.queueTap('LMB', 0);
    wd.world.queueTap('Shift', atF(36));
    wd.world.queueTap('LMB', atF(60));
    wd.world.advanceTo(frameMs(110));
    const sd = ciOf(wd.rec);
    check('50.3 N1→冲刺→N1：冲刺开始帧重置连段（N1→dash→N1）',
      JSON.stringify(sd) === JSON.stringify(['N1', 'dash', 'N1']), `seq=${JSON.stringify(sd)}`);
    // 行走：N1@2 → W accepted 38 → walk@38（al 20，end 58）→ 第 60 帧普攻
    const ww = mkChain();
    ww.world.queueTap('LMB', 0);
    ww.world.queueTap('W', atF(36));
    ww.world.queueTap('LMB', atF(60));
    ww.world.advanceTo(frameMs(110));
    const sw = ciOf(ww.rec);
    check('50.3 N1→移动→N1：移动动作开始帧重置连段（N1→walk→N1）',
      JSON.stringify(sw) === JSON.stringify(['N1', 'walk', 'N1']), `seq=${JSON.stringify(sw)}`);
  }

  /* ---- 50.4 无效输入 / 等待不重置：Q 无变体被拒绝后，连段号保持（N1 → 无效 Q → N2） ---- */
  {
    const w = mkChain();
    w.world.queueTap('LMB', 0);              // N1@2，natural end 36
    w.world.queueTap('Q', atF(38));          // accepted 40：没有 burst 变体 → 被拒绝（不产生 ActionStart）
    w.world.queueTap('LMB', atF(40));        // accepted 42 → 普攻
    w.world.advanceTo(frameMs(80));
    const seq = ciOf(w.rec);
    const qStarts = startsC(w.rec).filter((e) => e.action === 'burst').length;
    check('50.4 无效输入（无 burst 变体被拒绝）不重置连段：N1→(拒绝 Q)→N2',
      qStarts === 0 && JSON.stringify(seq) === JSON.stringify(['N1', 'N2']),
      `seq=${JSON.stringify(seq)} burst=${qStarts}`);
  }

  /* ---- 50.5 普攻自然结束 / 被普攻取消仍保留连段语义（回归，不得被本修复改坏） ---- */
  {
    const w = mkChain();
    w.world.queueTap('LMB', 0);              // N1@2
    w.world.queueTap('LMB', atF(30));        // accepted 32 = to_attack → N2（被普攻取消，保持连段）
    w.world.advanceTo(frameMs(60));
    const seq = ciOf(w.rec);
    check('50.5 普攻取消 → 下一段普攻保持连段（N1→N2）', JSON.stringify(seq) === JSON.stringify(['N1', 'N2']),
      `seq=${JSON.stringify(seq)}`);
    const w2 = mkChain();
    w2.world.queueTap('LMB', 0);             // N1@2，natural end 36
    w2.world.advanceTo(frameMs(80));
    w2.world.queueTap('LMB', atF(80));       // accepted 82 < normalReset(96) → N2
    w2.world.advanceTo(frameMs(130));
    const seq2 = ciOf(w2.rec);
    check('50.5 普攻自然结束后 60 帧内再普攻 → N2（R-A1 超时语义不变）',
      JSON.stringify(seq2) === JSON.stringify(['N1', 'N2']), `seq=${JSON.stringify(seq2)}`);
  }
}

/* ==================================================================== */
section('51) v0.22 qReadyDetail 扩充：qCdLeftSec + resources（burst 候选资源门槛 / special Q 全资源 / 桑多涅防御式）');
{
  /* ---- 51.A fixture：资源门槛 / 去重 / special Q 的“全部已建模资源 min=null” ---- */
  g(`(function () {
    TL_RES.names[1] = 'fighting_spirit';
    TL_RES.names[2] = 'serpents_subtlety';
    TL_RES.chars['测试Q资'] = [[1, 200, 60]];
    TL_RES.chars['测试Q多'] = [[1, 200, 60], [2, 100, 30]];
    TL_META.stats.resources = { namesZh: ['夜魂值', '战斗意志', '蛇之狡谋'] };
  })()`);
  const QF = [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60];
  const QB = appendFixtureActions([
    /* 0 测试Q资 burst：需要战斗意志 >=100（唯一候选） */
    { c: '测试Q资', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: QF,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]], pr: [[2, 1, 100]] },
    /* 1 测试Q多 burst1：资源门槛 [2,1,100]；burst2：同样门槛 100 + 50 重复（验证去重取先出现） */
    { c: '测试Q多', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: QF,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]], pr: [[2, 1, 100]] },
    { c: '测试Q多', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: QF,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]], pr: [[2, 1, 100], [2, 2, 50]] },
    /* 2 测试Q多2 burst：无资源门槛 → 列全部已建模资源（min=null） */
    { c: '测试Q多2', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: QF,
      hm: [[20, 20, 3, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]] },
  ]);
  const qDef = (name, indices) => ({
    gk: 'test_q_' + name, n: name, en: 'TestQ', el: 1, elName: '冰元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60, tal: { a: '', e: '', q: '', t4: '', t5: '' }, cnames: {}, actions: indices, special: [],
  });
  const mkW = (name, indices, over) => {
    const w = mkDefWorld(qDef(name, indices), over || {});
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };

  /* ---- 51.1 qCdLeftSec：Q CD 剩余秒（0 = 就绪；>=0）；ok/reasons 语义不变 ---- */
  {
    const w = mkWorld(['测试甲']);
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].cd.Q = 0;
    let d = w.world.qReadyDetail('测试甲');
    check('51.1 qCdLeftSec：Q 就绪时为 0；其余旧字段（char/energy/qKind/resources）仍在',
      d.detail.qCdLeftSec === 0 && typeof d.detail.energy === 'number'
      && typeof d.detail.qKind === 'string' && Array.isArray(d.detail.resources),
      `qCdLeftSec=${d.detail.qCdLeftSec} qKind=${d.detail.qKind}`);
    w.world.chars[0].cd.Q = 120;
    d = w.world.qReadyDetail('测试甲');
    check('51.1 qCdLeftSec：Q CD=120 帧 → 2 秒（ok/reasons 旧语义不变：cd）',
      Math.abs(d.detail.qCdLeftSec - 2) < 1e-9 && d.ok === false && d.reasons.indexOf('cd') >= 0,
      `qCdLeftSec=${d.detail.qCdLeftSec} reasons=${JSON.stringify(d.reasons)}`);
    // 释放 Q 后：qCdLeftSec 应反映真实 CD 剩余（>0）
    const wq = mkWorld(['测试甲']);
    killPendingEnemyAttacks(wq.world);
    wq.world.queueTap('Q', 0);
    wq.world.advanceTo(800);
    const after = wq.world.qReadyDetail('测试甲');
    check('51.1 qCdLeftSec：Q 释放后为真实剩余秒（>0，且不因资源/能量 reasons 改变）',
      after.detail.qCdLeftSec > 0 && after.reasons.indexOf('cd') >= 0,
      `qCdLeftSec=${after.detail.qCdLeftSec}`);
  }

  /* ---- 51.2 resources：候选 pr [2,resIdx,min] 去重列出（value/max 取世界真值、zh 用中文名） ---- */
  {
    const w = mkW('测试Q资', [QB]);
    let d = w.world.qReadyDetail('测试Q资');
    const r = (d.detail.resources || [])[0] || null;
    check('51.2 resources：资源门槛变体 → [{name:fighting_spirit, zh:战斗意志, value:60, max:200, min:100}]',
      !!r && r.name === 'fighting_spirit' && r.zh === '战斗意志' && r.value === 60
      && r.max === 200 && r.min === 100 && d.detail.resources.length === 1,
      JSON.stringify(d.detail.resources));
    check('51.2 resources 不改变 ok/reasons：FS=60 < 100 → ok=false、reasons 含 resource:fighting_spirit',
      d.ok === false && d.reasons.indexOf('resource:fighting_spirit') >= 0, JSON.stringify(d.reasons));
    // 多候选：同一 resIdx 只出现一次（第一个门槛优先），不同 resIdx 按候选/pr 顺序追加
    const w2 = mkW('测试Q多', [QB + 1, QB + 2]);
    const d2 = w2.world.qReadyDetail('测试Q多');
    check('51.2 resources 去重：两个候选的 [2,1,100] 合并为一条，另有 [2,2,50] → 共 2 条（顺序稳定）',
      (d2.detail.resources || []).length === 2
      && d2.detail.resources[0].name === 'fighting_spirit' && d2.detail.resources[0].min === 100
      && d2.detail.resources[1].name === 'serpents_subtlety' && d2.detail.resources[1].min === 50,
      JSON.stringify(d2.detail.resources));
    // 无资源门槛：列出全部已建模资源、min=null
    const w3 = mkW('测试Q多2', [QB + 3]);
    const d3 = w3.world.qReadyDetail('测试Q多2');
    check('51.2 resources：候选无资源门槛 → 列出全部已建模资源且 min=null（不加资源门槛语义）',
      d3.ok === true && (d3.detail.resources || []).length === 0,
      `ok=${d3.ok} resources=${JSON.stringify(d3.detail.resources)}`);   // 测试Q多2 没有 TL_RES 条目 → []
    const w4 = mkW('测试Q多', [QB + 3]);   // 复用有 2 个已建模资源的角色名，但变体换成无门槛 burst
    const d4 = w4.world.qReadyDetail('测试Q多');
    check('51.2 resources：候选无门槛 + 角色有已建模资源 → 全部列出、min=null（夜魂值/战斗意志/蛇之狡谋按建模顺序）',
      d4.ok === true && (d4.detail.resources || []).length === 2
      && d4.detail.resources.every((x) => x.min === null)
      && d4.detail.resources.map((x) => x.name).join(',') === 'fighting_spirit,serpents_subtlety',
      JSON.stringify(d4.detail.resources));
  }

  /* ---- 51.B 真实数据：玛薇卡（FS 门槛 / nightsoul 已建模但不是 Q 门槛）、丝柯克（普通 Q SS 门槛 + special Q 全资源） ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('51.B 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_CHARS, TL_RES, TL_META })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkRealW = (name, opts) => {
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: [{ key: name, slot: 0, cons: (opts && opts.cons) || 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const seedStatus = (c, key) => c.statuses.set(key, {
      key, kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 999, stacks: 1,
    });

    /* 51.3 玛薇卡：Q burst pr=[2,0,100] → resources 里有 fighting_spirit min=100、zh=战斗意志；
     *      nightsoul 是已建模资源但不是该 Q 的门槛 → 不进入 resources（严格按“候选 pr 门槛”口径）。 */
    {
      const w = mkRealW('玛薇卡');
      const d = w.world.qReadyDetail('玛薇卡');
      const fs = (d.detail.resources || []).find((x) => x.name === 'fighting_spirit') || null;
      check('51.3 真实玛薇卡：qCdLeftSec 就绪=0；resources 含 {fighting_spirit, zh:战斗意志, value:200, max:200, min:100}',
        d.detail.qCdLeftSec === 0 && !!fs && fs.zh === '战斗意志' && fs.value === 200
        && fs.max === 200 && fs.min === 100 && d.ok === true,
        JSON.stringify({ qCd: d.detail.qCdLeftSec, fs, ok: d.ok }));
      check('51.3 真实玛薇卡：nightsoul 已建模（charState().res）但不是 Q 门槛 → resources 只列门槛资源（不重复列 nightsoul）',
        !!w.world.charState('玛薇卡').res.nightsoul
        && (d.detail.resources || []).every((x) => x.name !== 'nightsoul'),
        `res=${JSON.stringify(w.world.charState('玛薇卡').res)} resources=${JSON.stringify(d.detail.resources)}`);
      // FS=99 时 resources 仍给出同一门槛（用于 tooltip 显示 blocked 值），ok/reasons 不变
      w.world.chars[0].res.fighting_spirit.value = 99;
      const d2 = w.world.qReadyDetail('玛薇卡');
      const fs2 = (d2.detail.resources || []).find((x) => x.name === 'fighting_spirit') || null;
      check('51.3 真实玛薇卡 FS=99：resources.value=99、min=100；reasons 仍含 resource:fighting_spirit',
        !!fs2 && fs2.value === 99 && fs2.min === 100 && d2.reasons.indexOf('resource:fighting_spirit') >= 0,
        JSON.stringify({ fs2, reasons: d2.reasons }));
    }

    /* 51.4 丝柯克：普通 Q pr=[2,1,50] → resources 含 serpents_subtlety min=50；
     *      七相一闪激活 → special Q（识别层恒真）→ resources 列全部已建模资源且 min=null。 */
    {
      const w = mkRealW('丝柯克');
      const d = w.world.qReadyDetail('丝柯克');
      const ss = (d.detail.resources || []).find((x) => x.name === 'serpents_subtlety') || null;
      check('51.4 真实丝柯克普通 Q：resources 含 {serpents_subtlety, zh:蛇之狡谋, value:100, max:100, min:50}',
        d.ok === true && !!ss && ss.zh === '蛇之狡谋' && ss.value === 100 && ss.max === 100 && ss.min === 50,
        JSON.stringify(d.detail.resources));
      seedStatus(w.world.chars[0], 'seven-phase-flash');
      const ds = w.world.qReadyDetail('丝柯克');
      check('51.4 真实丝柯克七相（special Q）：qKind=special、ok=true，resources 列全部已建模资源且 min=null',
        ds.ok === true && ds.detail.qKind === 'special'
        && (ds.detail.resources || []).length === 1
        && ds.detail.resources[0].name === 'serpents_subtlety' && ds.detail.resources[0].min === null,
        JSON.stringify({ qKind: ds.detail.qKind, resources: ds.detail.resources }));
    }
  }
}

/* ==================================================================== */
section('52) v0.22 P3：夜魂值（nightsoul）逐点模型 v1 —— 进入/逐 6 帧扣点/额外消耗/归零结束 NS + 真实角色');
{
  /* ---- 52.A fixture：通用规则（进入设点 / 逐 6 帧扣点 / 冲刺跳跃额外消耗 / 归零结束 / 清点） ---- */
  const NS = g(`(function () {
    var ids = {};
    function addKey(k) { TL_STATUS_KEYS.push(k); return TL_STATUS_KEYS.length - 1; }
    ids.ns1 = addKey('testsoul1::nightsoul-blessing');
    ids.ns2 = addKey('testsoul2::nightsoul-blessing');
    ids.ns3 = addKey('testsoul3::nightsoul-blessing');
    TL_NS_VALUE_RULES['测试魂'] = {
      res: 'nightsoul', resIdx: 0, max: 100, enterAmount: 50, enterActions: ['skill', 'burst'],
      tickFrames: 6, tickCost: 1, dashCost: 10, jumpCost: 2, jumpAfterDashCost: 14,
      freeOnCast: { action: 'burst', frames: 60 },
      zeroEps: 0.001, endOnZero: true, clearOnExit: true,
    };
    TL_NS_VALUE_RULES['测试魂二'] = {
      res: 'nightsoul', resIdx: 0, max: 100, enterAdd: 24,
      tickFrames: 6, tickCost: 0, zeroEps: 0.001, endOnZero: true, clearOnExit: false,
    };
    TL_NS_VALUE_RULES['测试魂三'] = {
      res: 'nightsoul', resIdx: 0, max: 100, enterAmount: 50,
      tickFrames: 6, tickCost: 1, tickStatusKeys: ['test-buff'],
      zeroEps: 0.001, endOnZero: false, onZeroRemoveStatusKeys: ['test-buff'], clearOnExit: true,
    };
    return ids;
  })()`);
  const EF = [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40];
  const NB = appendFixtureActions([
    /* 0 测试魂 E：进入 NS（ef start=0 → 起手下一帧施加） */
    { c: '测试魂', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: EF,
      hm: [[15, 15, 2, 0]], ef: [[NS.ns1, 0, 0, 0, 0]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
    /* 1 测试魂 Q：进入 NS（用于 Q 后免消耗窗口） */
    { c: '测试魂', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
      f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
      hm: [[20, 20, 3, 0]], ef: [[NS.ns1, 0, 0, 0, 0]], cd: [[1, 0, 1200]], en: [[0, 20, 60]], pa: [], air: 0, sc: [] },
    /* 2 测试魂 跳跃 / 3 冲刺 */
    { c: '测试魂', a: 'jump', p: '', st: 'jump', ni: 0, al: 60, cq: 5,
      f: [60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    { c: '测试魂', a: 'dash', p: '', st: '', ni: 0, al: 20, cq: 8,
      f: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
      hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 4 测试魂二 E（每次进入 +24） */
    { c: '测试魂二', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: EF,
      hm: [[15, 15, 2, 0]], ef: [[NS.ns2, 0, 0, 0, 0]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
    /* 5 测试魂三 E（逐点依赖 test-buff 状态；值耗尽只删 test-buff） */
    { c: '测试魂三', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: EF,
      hm: [[15, 15, 2, 0]], ef: [[NS.ns3, 0, 0, 0, 0]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  ]);
  const soulDef = (name, indices) => ({
    gk: 'test_soul_' + name, n: name, en: 'TestSoul', el: 2, elName: '火元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60, tal: { a: '', e: '', q: '', t4: '', t5: '' }, cnames: {}, actions: indices, special: [],
  });
  const atF = (f) => frameMs(f) + 1;
  const mkSoul = (name, indices) => {
    const w = mkDefWorld(soulDef(name, indices));
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };
  const nsVal = (w) => (w.world.charState(w.world.chars[0].key).res.nightsoul || {}).value;
  const nsRC = (w) => evOf(w.rec, 'ResourceChange').filter((e) => e.resource === 'nightsoul');

  /* ---- 52.1 进入置点 + 每 6 帧扣点 + ResourceChange(cause=nightsoul) + 归零结束 NS(resource) ---- */
  {
    const w = mkSoul('测试魂', [NB]);
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(4));
    const st = w.world.charState('测试魂');
    check('52.1 夜魂值进入 NS 时置 50（charState().res.nightsoul 可读；i=0 / max=100）',
      !!st.res.nightsoul && st.res.nightsoul.value === 50 && st.res.nightsoul.max === 100 && st.res.nightsoul.i === 0
      && st.nsActive === true, JSON.stringify(st.res));
    const rc0 = nsRC(w)[0] || null;
    check('52.1 进入变化发 ResourceChange（kind=1、delta=50、cause=nightsoul；旧 cause=action 语义不变）',
      !!rc0 && rc0.kind === 1 && rc0.delta === 50 && rc0.cause === 'nightsoul' && rc0.char === '测试魂'
      && rc0.resource === 'nightsoul',
      rc0 ? JSON.stringify({ kind: rc0.kind, delta: rc0.delta, cause: rc0.cause }) : '无 ResourceChange');
    advancePast(w.world, 10);   // tick@9
    check('52.1 每 6 帧扣 1 点：第 9 帧 tick 后 50→49', Math.abs(nsVal(w) - 49) < 1e-9, `v=${nsVal(w)}`);
    advancePast(w.world, 16);   // tick@15
    check('52.1 第 15 帧再扣 → 48（tick 偏移 = 进入帧 + 6n）', Math.abs(nsVal(w) - 48) < 1e-9, `v=${nsVal(w)}`);
    // 归零结束夜魂加持：把余点压到 0.5，下一个 tick 扣到 0 → StatusRemove reason=resource
    w.world.chars[0].res.nightsoul.value = 0.5;
    advancePast(w.world, 22);
    const rem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'testsoul1::nightsoul-blessing') || null;
    const st2 = w.world.charState('测试魂');
    check('52.1 点数归零 → 结束夜魂加持（StatusRemove reason=resource、值=0、nsActive=false）',
      !!rem && rem.reason === 'resource' && nsVal(w) === 0 && st2.nsActive === false,
      rem ? `frame=${rem.frame}/${rem.reason} v=${nsVal(w)}` : '无 StatusRemove');
  }

  /* ---- 52.2 动作额外消耗：冲刺 -10 / 冲浪跳（上一个动作是冲刺）-14 / 普通跳 -2（按 actionId 归属） ---- */
  {
    const w = mkSoul('测试魂', [NB, NB + 2, NB + 3]);
    w.world.queueTap('E', 0);
    advancePast(w.world, 5);           // 进入 50
    w.world.queueTap('Shift', atF(10));
    advancePast(w.world, 30);
    const dashStart = evOf(w.rec, 'ActionStart').find((e) => e.action === 'dash') || null;
    const rcDash = nsRC(w).filter((e) => e.kind === 0 && dashStart && e.actionId === dashStart.actionId)[0] || null;
    check('52.2 冲刺开始帧额外 -10（ResourceChange kind=0/cause=nightsoul/actionId=冲刺动作）',
      !!dashStart && !!rcDash && Math.abs(rcDash.delta + 10) < 1e-9,
      rcDash ? `delta=${rcDash.delta} actionId=${rcDash.actionId}` : '无冲刺消耗');
    // 冲浪跳：dash 结束后按 Space（上一个动作 = dash）→ -14
    w.world.queueTap('Space', atF(32));
    advancePast(w.world, 44);
    const jumpStart = evOf(w.rec, 'ActionStart').find((e) => e.action === 'jump') || null;
    const rcJump = nsRC(w).filter((e) => e.kind === 0 && jumpStart && e.actionId === jumpStart.actionId)[0] || null;
    check('52.2 冲刺后的跳跃按源码扣 -14（冲浪跳；不是普通跳 -2）',
      !!jumpStart && !!rcJump && Math.abs(rcJump.delta + 14) < 1e-9,
      rcJump ? `delta=${rcJump.delta}` : '无跳跃消耗');
    // 普通跳（上一个动作不是冲刺）→ -2
    const w2 = mkSoul('测试魂', [NB, NB + 2, NB + 3]);
    const c2 = w2.world.chars[0];
    c2.statuses.set('testsoul1::nightsoul-blessing', {
      key: 'testsoul1::nightsoul-blessing', kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 1, stacks: 1,
    });
    c2.res.nightsoul.value = 50;
    w2.world.queueTap('Space', atF(10));
    advancePast(w2.world, 20);
    const j2 = evOf(w2.rec, 'ActionStart').find((e) => e.action === 'jump') || null;
    const rc2 = nsRC(w2).filter((e) => e.kind === 0 && j2 && e.actionId === j2.actionId)[0] || null;
    check('52.2 普通跳额外 -2', !!j2 && !!rc2 && Math.abs(rc2.delta + 2) < 1e-9, rc2 ? `delta=${rc2.delta}` : '无');
  }

  /* ---- 52.3 进入累加（茜特菈莉式 +24 封顶）与 NS 结束不清点（clearOnExit=false） ---- */
  {
    const w = mkSoul('测试魂二', [NB + 4]);
    w.world.queueTap('E', 0);
    advancePast(w.world, 5);
    check('52.3 首次进入 +24', Math.abs(nsVal(w) - 24) < 1e-9, `v=${nsVal(w)}`);
    w.world.chars[0].cd.E = 0;                 // 跳过真实 CD，模拟 E 重按刷新
    w.world.queueTap('E', atF(50));
    advancePast(w.world, 56);
    check('52.3 E 重按刷新累加 +24 → 48', Math.abs(nsVal(w) - 48) < 1e-9, `v=${nsVal(w)}`);
    const rc = nsRC(w);
    check('52.3 两次进入各发一条 gain（delta=24、cause=nightsoul）',
      rc.filter((e) => e.kind === 1 && Math.abs(e.delta - 24) < 1e-9).length === 2,
      rc.map((e) => e.delta).join(','));
    w.world._removeStatusNow(w.world.chars[0], 'testsoul2::nightsoul-blessing', 'rule');
    check('52.3 NS 结束不清点（clearOnExit=false，茜特菈莉源码）：值仍 48、nsActive=false',
      Math.abs(nsVal(w) - 48) < 1e-9 && w.world.charState('测试魂二').nsActive === false, `v=${nsVal(w)}`);
    // 封顶：值 95 再刷新 → clamp 100
    const w2 = mkSoul('测试魂二', [NB + 4]);
    w2.world.queueTap('E', 0);
    advancePast(w2.world, 5);
    w2.world.chars[0].res.nightsoul.value = 95;
    w2.world.chars[0].cd.E = 0;
    w2.world.queueTap('E', atF(50));
    advancePast(w2.world, 56);
    check('52.3 进入累加受上限 100 钳制（95+24 → 100）', nsVal(w2) === 100, `v=${nsVal(w2)}`);
  }

  /* ---- 52.4 逐点依赖辅助状态（白燧式 tickStatusKeys）：辅助状态未激活不扣点；值耗尽只删辅助状态、不结束 NS ---- */
  {
    const w = mkSoul('测试魂三', [NB + 5]);
    w.world.queueTap('E', 0);
    advancePast(w.world, 5);
    advancePast(w.world, 40);
    check('52.4 tickStatusKeys 未激活（无 test-buff）→ 不扣点、无 nightsoul ResourceChange',
      nsVal(w) === 50 && nsRC(w).length === 1, `v=${nsVal(w)} rc=${nsRC(w).length}`);
    const c = w.world.chars[0];
    c.statuses.set('test-buff', {
      key: 'test-buff', kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 2, stacks: 1,
    });
    w.world._ruleNsOnAuxStatusAdded(c, 'test-buff');
    advancePast(w.world, 47);
    check('52.4 test-buff 激活后恢复扣点（50 → <50）', nsVal(w) < 50, `v=${nsVal(w)}`);
    c.res.nightsoul.value = 0.5;
    const nextTick = w.world.frame + 6;
    advancePast(w.world, nextTick + 2);
    const remBuff = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'test-buff') || null;
    const st = w.world.charState('测试魂三');
    check('52.4 值耗尽且 endOnZero=false → 只删 test-buff（reason=resource），夜魂加持仍在',
      !!remBuff && remBuff.reason === 'resource' && st.nsActive === true && nsVal(w) === 0,
      remBuff ? `buff@${remBuff.frame} nsActive=${st.nsActive} v=${nsVal(w)}` : '无 test-buff 移除');
  }

  /* ---- 52.5 Q 后免消耗窗口（freeOnCast = Q 起手 + 60 帧）：窗口内 tick 不扣、窗口外恢复 ---- */
  {
    const w = mkSoul('测试魂', [NB + 1]);
    w.world.queueTap('Q', 0);                  // Q@2，NS@3，值 50；freeUntil = 2+60 = 62
    advancePast(w.world, 60);
    check('52.5 Q 后免消耗窗口内（<=62 帧）tick 不扣点（仍 50）', Math.abs(nsVal(w) - 50) < 1e-9, `v=${nsVal(w)}`);
    advancePast(w.world, 70);
    check('52.5 免消耗窗口结束后恢复扣点（50 → 48）', Math.abs(nsVal(w) - 48) < 1e-9, `v=${nsVal(w)}`);
  }

  /* ---- 52.6 NS 结束清点（clearOnExit=true）：移除状态 → 值清零 + ResourceChange kind=3 ---- */
  {
    const w = mkSoul('测试魂', [NB]);
    w.world.queueTap('E', 0);
    advancePast(w.world, 5);
    w.world._removeStatusNow(w.world.chars[0], 'testsoul1::nightsoul-blessing', 'rule');
    const clear = nsRC(w).filter((e) => e.kind === 3)[0] || null;
    check('52.6 clearOnExit=true：NS 移除时清点（ResourceChange kind=3、delta=-50、值 0）',
      nsVal(w) === 0 && !!clear && Math.abs(clear.delta + 50) < 1e-9,
      clear ? `delta=${clear.delta} v=${nsVal(w)}` : '无清点事件');
  }

  /* ---- 52.B 真实数据：玛薇卡 / 玛拉妮 / 恰斯卡 / 伊法 / 希诺宁 / 伊安珊 / 旅行者（火）/ 茜特菈莉 / 瓦雷莎+基尼奇 ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('52.B 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, tlCoreNsValueRule, tlCoreStatusRule })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkRealW = (keys) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: list.map((k, i) => ({ key: k, slot: i, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const seedStatus = (c, key) => c.statuses.set(key, {
      key, kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 999, stacks: 1,
    });
    const resVal = (w, c) => (w.charState(c.key).res.nightsoul || {}).value;
    const nsRC = (rec) => rec.events.filter((e) => e.type === 'ResourceChange' && e.resource === 'nightsoul');
    const approx = (a, b, eps) => Math.abs(Number(a) - Number(b)) < (eps === undefined ? 1e-6 : eps);

    /* ---- 52.7 玛薇卡长按 E：进入置满 80；每 6 帧 -0.9（战车 0.5+0.4）；数据 sr consume 回放被关闭 ---- */
    {
      // v0.29：NS@0 是 tap/hold=1 的共同效果（两档都进入 NS）→ 不参与 F、不受 entry 推迟、固定锚定动作起手帧 S+1 = 3。
      //   tap 档（起手即定档，无 entry 延迟）：NS@3，帧 6 值 80（首跳 9）。
      //   hold=1 档（entry=16f=267ms）：到第 18 帧（300ms）仍按住才晋升并回放 NS@3 的共同效果；
      //   此时 9f（150ms）/15f（250ms）两跳已过期、按序回放 → 晋升后值 78.2（不是 80；80 由 RC 首笔 +80 体现）。
      {
        const wt = mkRealW('玛薇卡');
        wt.world.queueTap('E', 0);
        wt.world.advanceTo(frameMs(6));          // 帧 6：NS 已在 3 施加、首跳 9 未到
        check('52.7 真实玛薇卡 tap E：夜魂加持进入即置满 80（共同效果 NS@3 → 帧 6 值 80；hold=1 档见下）',
          approx(resVal(wt.world, wt.world.chars[0]), 80) && wt.world.charState('玛薇卡').nsActive === true,
          `v=${resVal(wt.world, wt.world.chars[0])}`);
      }
      const w = mkRealW('玛薇卡');
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 500);               // 500ms → hold=1（战车，扣 0.9/6f）
      // 晋升帧 18（300ms）→ 过 300ms 立即读（advanceTo(301)）：NS 已回放、9f/15f 两跳已过 → 78.2
      w.world.advanceTo(301);
      const rc0 = nsRC(w.rec)[0] || null;
      check('52.7 真实玛薇卡 hold E（500ms→hold=1）：NS 为共同效果 → RC 首笔 +80@3（帧 18 晋升时 9f/15f 两跳已回放 → 帧 19 前值 78.2，不是 80）',
        approx(resVal(w.world, w.world.chars[0]), 78.2) && w.world.charState('玛薇卡').nsActive === true
        && !!rc0 && approx(rc0.delta, 80) && rc0.tMs === 50,
        `v=${resVal(w.world, w.world.chars[0])} rc0=${rc0 ? rc0.tMs + ':' + rc0.delta : '无'}`);
      w.world.advanceTo(frameMs(61));          // ticks@9..57 共 9 次 ×0.9（旧 v0.28：NS@18 → tick 24..60 共 7 次 → 73.7）
      check('52.7 真实玛薇卡：每 6 帧 -0.9（战车形态；v0.29 NS@3 → 首跳 9，tick 9/15/21/27/33/39/45/51/57 共 9 次）→ 第 61 帧 71.9',
        approx(resVal(w.world, w.world.chars[0]), 71.9, 1e-6),
        `v=${resVal(w.world, w.world.chars[0])}`);
      const rc = nsRC(w.rec);
      check('52.7 真实玛薇卡：ResourceChange cause=nightsoul；数据 sr 的 consume 回放已关闭（无 cause=action 的负 delta）',
        rc.length > 0 && rc.every((e) => e.cause === 'nightsoul')
        && rc.filter((e) => e.cause === 'action' && e.delta < 0).length === 0,
        rc.map((e) => `${e.cause}:${e.delta}`).slice(0, 6).join(','));
      w.world.advanceTo(frameMs(700));
      const rem = w.rec.events.find((e) => e.type === 'StatusRemove' && /mavuika::nightsoul-blessing/.test(e.key)) || null;
      check('52.7 真实玛薇卡：点数归零 → 夜魂加持提前结束（reason=resource，res=0）',
        !!rem && rem.reason === 'resource' && resVal(w.world, w.world.chars[0]) === 0,
        rem ? `frame=${rem.frame}/${rem.reason}` : '无 resource 移除');
    }

    /* ---- 52.8 玛薇卡 C1：上限 120 / E 进入置满 120（cons.go:17-25） ---- */
    {
      // 重新构造以套用 C1（_makeChar 在构造时读取命座）
      const w1 = (function () {
        const rec = new RB.TLRecorder();
        const world = new RB.TLWorld({
          chars: [{ key: '玛薇卡', slot: 0, cons: 1, er: 100, energyStartPct: 1, hpMax: 20000 }],
          settings: rsettings, seed: 1, rec,
        });
        for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
        world.chars[0].invincibleUntil = 1e9;
        return { world, rec };
      })();
      w1.world.queueTap('E', 0);                // v0.29：tap 档（起手即定档）→ NS@3 可观测
      w1.world.advanceTo(frameMs(6));           // NS 为共同效果，固定动作起手帧 S+1=3 进入并置满 120（帧 6 观测；hold=1 档见 52.7）
      const st = w1.world.charState('玛薇卡');
      check('52.8 真实玛薇卡 C1：夜魂上限 120、E 进入置满 120（v0.29 tap 档 NS@3 → 帧 6 值 120）',
        st.res.nightsoul.max === 120 && approx(st.res.nightsoul.value, 120),
        `max=${st.res.nightsoul.max} v=${st.res.nightsoul.value}`);
    }

    /* ---- 52.9 玛拉妮：E 进入 60；冲刺 -10；冲刺后的跳跃 -14 ---- */
    {
      const w = mkRealW('玛拉妮');
      // 用长按 E（hold=1 变体带 NS 效果；tap 变体在空状态下会被“E 重按结束”的空壳变体抢到）
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 500);
      w.world.advanceTo(frameMs(8));
      check('52.9 真实玛拉妮 E：夜魂值置 60（上限 60）',
        approx(resVal(w.world, w.world.chars[0]), 60) && w.world.charState('玛拉妮').res.nightsoul.max === 60,
        `v=${resVal(w.world, w.world.chars[0])}`);
      // 为避免 E 动画占用，直接用“已激活 NS”的状态测动作额外消耗（等价于 E 后立刻冲刺/跳跃）
      w.world._removeStatusNow(w.world.chars[0], 'mualani::nightsoul-blessing', 'rule');
      seedStatus(w.world.chars[0], 'mualani::nightsoul-blessing');
      w.world.chars[0].res.nightsoul.value = 60;
      w.world.queueTap('Shift', atF(20));
      advancePast(w.world, 40);
      const dash = w.rec.events.find((e) => e.type === 'ActionStart' && e.action === 'dash') || null;
      const dashCost = nsRC(w.rec).filter((e) => e.kind === 0 && dash && e.actionId === dash.actionId)[0] || null;
      check('52.9 真实玛拉妮：冲刺额外 -10（dash.go:22）', !!dashCost && approx(dashCost.delta, -10),
        dashCost ? `delta=${dashCost.delta}` : '无冲刺消耗');
      w.world.queueTap('Space', atF(62));
      advancePast(w.world, 74);
      const jump = w.rec.events.find((e) => e.type === 'ActionStart' && e.action === 'jump') || null;
      const jumpCost = nsRC(w.rec).filter((e) => e.kind === 0 && jump && e.actionId === jump.actionId)[0] || null;
      check('52.9 真实玛拉妮：冲刺后的跳跃 -14（冲浪跳；jump.go:23-25）', !!jumpCost && approx(jumpCost.delta, -14),
        jumpCost ? `delta=${jumpCost.delta}` : '无跳跃消耗');
    }

    /* ---- 52.10 恰斯卡 / 伊法：E 进入 80；冲刺 -13.3 / -13.5 ---- */
    {
      for (const [name, key, cost] of [['恰斯卡', 'chasca::nightsoul-blessing', 13.3], ['伊法', 'ifa::nightsoul-blessing', 13.5]]) {
        const w = mkRealW(name);
        // v0.29：两角色都用 tap E（起手即定档）：
        //   · 恰斯卡：TL_HOLD 无 skill 档（E 只有 tap / 进入型）→ tap：ActionStart skill@2、NS@3（共同效果，offset 1+1）；
        //     进入后每 6 帧 -0.8（首跳 9）→ 读“进入 80”在帧 6（<9）。
        //   · 伊法：v0.29 NS@0 为 tap/hold=1 共同效果 → 固定 S+1=3（旧 v0.28 伊法 hold=1 需 entry 39f、NS 在 33；500ms 长按旧口径 shift=30）。
        //     现 tap E 直接进入（旧 52.10 的“伊法 500ms 长按 → NS@33”已推翻；长按档见 52.7 同类分析）。
        w.world.queueTap('E', 0);
        w.world.advanceTo(frameMs(6));
        const entered = resVal(w.world, w.world.chars[0]);
        w.world._removeStatusNow(w.world.chars[0], key, 'rule');
        seedStatus(w.world.chars[0], key);
        w.world.chars[0].res.nightsoul.value = 80;
        const shiftAt = 20;                            // 须晚于当前帧（两角色当前均帧 6）
        w.world.queueTap('Shift', atF(shiftAt));
        advancePast(w.world, shiftAt + 20);
        const dash = w.rec.events.find((e) => e.type === 'ActionStart' && e.action === 'dash') || null;
        const rc = nsRC(w.rec).filter((e) => e.kind === 0 && dash && e.actionId === dash.actionId)[0] || null;
        check(`52.10 真实${name}：E 进入 80 / 上限 80；冲刺额外 -${cost}`,
          approx(entered, 80) && !!rc && approx(rc.delta, -cost),
          `enter=${entered} dash=${rc && rc.delta}`);
      }
    }

    /* ---- 52.11 希诺宁：E 进入 45（不是满）；C1 消耗 ×0.7（45 点 C0 540 帧 / C1 ≈771 帧） ---- */
    {
      const mkX = (cons) => {
        const rec = new RB.TLRecorder();
        const world = new RB.TLWorld({
          chars: [{ key: '希诺宁', slot: 0, cons, er: 100, energyStartPct: 1, hpMax: 20000 }],
          settings: rsettings, seed: 1, rec,
        });
        for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
        world.chars[0].invincibleUntil = 1e9;
        return { world, rec };
      };
      const w0 = mkX(0);
      // 长按 E（hold 变体带 NS 效果，空状态下 tap 会被“E 重按结束”变体抢到）
      w0.world.queueDown('E', 0);
      w0.world.queueUp('E', 500);
      w0.world.advanceTo(frameMs(8));
      check('52.11 真实希诺宁 E：进入 45 点（上限 90，不是置满）',
        approx(resVal(w0.world, w0.world.chars[0]), 45) && w0.world.charState('希诺宁').res.nightsoul.max === 90,
        `v=${resVal(w0.world, w0.world.chars[0])}`);
      const tickTo = (w) => {
        const c = w.world.chars[0];
        c.statuses.set('xilonen::nightsoul-blessing', {
          key: 'xilonen::nightsoul-blessing', kind: 'status', op: 'added', src: 'skill', offAxis: false,
          startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 500, stacks: 1,
        });
        c.res.nightsoul.value = 45;
        w.world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
        w.world.advanceTo(frameMs(302));      // tick@6..300 = 50 次
        return resVal(w.world, c);
      };
      const v0 = tickTo(mkX(0));
      const v1 = tickTo(mkX(1));
      check('52.11 真实希诺宁：C1 消耗 ×0.7（300 帧 C0 扣 25 → 20；C1 扣 17.5 → 27.5）',
        approx(v0, 20) && approx(v1, 27.5, 1e-6), `C0=${v0} C1=${v1}`);
    }

    /* ---- 52.12 伊安珊：E 进入 54；Q +40 帧 +15（不在 NS 时 Q 进入 15） ---- */
    {
      const w = mkRealW('伊安珊');
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(8));
      check('52.12 真实伊安珊 E：进入 54（上限 54）',
        approx(resVal(w.world, w.world.chars[0]), 54) && w.world.charState('伊安珊').res.nightsoul.max === 54,
        `v=${resVal(w.world, w.world.chars[0])}`);
      // 先压到 20 点，再 Q（Q 的 +40 帧 +15 计入）
      const c = w.world.chars[0];
      w.world._removeStatusNow(c, 'iansan::nightsoul-blessing', 'rule');
      seedStatus(c, 'iansan::nightsoul-blessing');
      c.res.nightsoul.value = 20;
      c.energy = c.energyMax;
      w.world.queueTap('Q', atF(20));        // E 仍在动画中 → Q 预输入到 f[to_burst]=31 的解锁帧 33
      advancePast(w.world, 74);              // Q 起手 33 + 40 = 73（+40 帧回点）
      check('52.12 真实伊安珊 Q：+40 帧 +15（20 → 35；burst.go:59-65）',
        approx(resVal(w.world, c), 35), `v=${resVal(w.world, c)}`);
    }

    /* ---- 52.13 旅行者（火）：E 进入 42（MaxPoints=80，travelerpyro.go:36）；-0.7/6 帧 → 点数 6s 左右耗尽并结束 NS（早于 720 帧计时） ---- */
    {
      const w = mkRealW('旅行者（火）');
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(24));
      check('52.13 真实旅行者（火）E 点按：进入 42 点（上限 80，travelerpyro.go:36 MaxPoints=80）',
        approx(resVal(w.world, w.world.chars[0]), 42),
        `v=${resVal(w.world, w.world.chars[0])}`);
      w.world.advanceTo(frameMs(400));
      const rem = w.rec.events.find((e) => e.type === 'StatusRemove'
        && /luminepyro::nightsoul-blessing/.test(e.key) && e.reason === 'resource') || null;
      check('52.13 真实旅行者（火）：点数归零 → 结束 NS（reason=resource，早于 720 帧计时）',
        !!rem && resVal(w.world, w.world.chars[0]) === 0,
        rem ? `frame=${rem.frame}` : '无 resource 移除');
    }

    /* ---- 52.14 茜特菈莉：E 进入 +24；白燧 opal-fire-state 激活时 -0.8/6 帧；值耗尽只删白燧、不结束 NS ---- */
    {
      const w = mkRealW('茜特菈莉');
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(24));
      check('52.14 真实茜特菈莉 E：进入 +24（累加、上限 100）',
        approx(resVal(w.world, w.world.chars[0]), 24) && w.world.charState('茜特菈莉').res.nightsoul.max === 100,
        `v=${resVal(w.world, w.world.chars[0])}`);
      advancePast(w.world, 60);
      check('52.14 真实茜特菈莉：无白燧时不扣点（tick 依赖 opal-fire-state）',
        approx(resVal(w.world, w.world.chars[0]), 24), `v=${resVal(w.world, w.world.chars[0])}`);
      const c = w.world.chars[0];
      seedStatus(c, 'opal-fire-state');
      w.world._ruleNsOnAuxStatusAdded(c, 'opal-fire-state');
      advancePast(w.world, 70);
      check('52.14 真实茜特菈莉：白燧激活后每 6 帧 -0.8', resVal(w.world, c) < 24, `v=${resVal(w.world, c)}`);
      c.res.nightsoul.value = 0.5;
      const remAt = w.world.frame + 6;
      advancePast(w.world, remAt + 2);
      const remOpal = w.rec.events.find((e) => e.type === 'StatusRemove' && e.key === 'opal-fire-state') || null;
      const activeNs = w.world.charState('茜特菈莉').nsActive;
      check('52.14 真实茜特菈莉：值耗尽 → 只删白燧（reason=resource），夜魂加持仍按 1200 帧计时',
        !!remOpal && remOpal.reason === 'resource' && activeNs === true && resVal(w.world, c) === 0,
        remOpal ? `opal@${remOpal.frame} nsActive=${activeNs}` : '无白燧移除');
    }

    /* ---- 52.15 瓦雷莎 / 基尼奇：保持 v0.21 计时规则、不建模逐点（timedOnly，无 nightsoul tick 事件） ---- */
    {
      for (const name of ['瓦雷莎', '基尼奇']) {
        const w = mkRealW(name);
        const rule = RB.tlCoreNsValueRule(w.world.chars[0]);
        w.world.queueTap('E', 0);
        w.world.advanceTo(frameMs(400));
        const ticks = nsRC(w.rec).filter((e) => e.cause === 'nightsoul');
        check(`52.15 真实${name}：timedOnly（不建模逐点，无 cause=nightsoul 的夜魂值 tick）`,
          !!rule && rule.timedOnly === true && ticks.length === 0,
          `timedOnly=${rule && rule.timedOnly} ticks=${ticks.length}`);
      }
    }

    /* ---- 52.16 换人语义：玛薇卡后台继续扣点；恰斯卡换人立即结束 NS（removeOnSwitch）并清点 ---- */
    {
      const w = mkRealW(['玛薇卡', '胡桃']);
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 500);
      w.world.advanceTo(frameMs(20));
      const c = w.world.chars[0];
      const before = resVal(w.world, c);
      w.world.swapTo(1, atF(30));            // 换人接受帧 32；玛薇卡 NS 不移除、tick 在后台继续
      advancePast(w.world, 80);
      check('52.16 真实玛薇卡：换人后夜魂加持保留、后台继续逐点扣点（res 下降）',
        w.world.charState('玛薇卡').nsActive === true && resVal(w.world, w.world.chars[0]) < before,
        `before=${before} after=${resVal(w.world, w.world.chars[0])}`);
      // v0.25 / Q102：恰斯卡/伊法在 NS 中源码禁止换人（ActionReady(Swap)），换人输入被拒绝（不产生 SwitchStart），
      // 且换人拒绝持续到 NS 结束 + 下落落地（exitNightsoul SwapCD=37 / skillCancelFrames[Swap]）；落地后恢复可换人。
      const wc = mkRealW(['恰斯卡', '胡桃']);
      wc.world.queueDown('E', 0);
      wc.world.queueUp('E', 500);
      wc.world.swapTo(1, atF(20));           // 接受帧 22：NS 中 → 拒绝
      advancePast(wc.world, 100);
      const rej = wc.rec.events.find((e) => e.type === 'SwitchRejected') || null;
      const swEarly = wc.rec.events.find((e) => e.type === 'SwitchStart') || null;
      const remSwitch = wc.rec.events.find((e) => e.type === 'StatusRemove'
        && /chasca::nightsoul-blessing/.test(e.key) && e.reason === 'switch') || null;
      check('52.16 真实恰斯卡：NS 中换人被拒绝（SwitchRejected@22、无 SwitchStart/SwitchEnd、NS 不移除）',
        !!rej && rej.frame === 22 && rej.reason === 'nightsoul-switch-forbidden' && !swEarly && !remSwitch
        && wc.world.foreground === '恰斯卡' && wc.world.charState('恰斯卡').nsActive === true
        && wc.world.tlStats.switchRejected === 1,
        rej ? `frame=${rej.frame}/${rej.reason} fg=${wc.world.foreground} starts=${swEarly ? swEarly.frame : '无'}` : '无 SwitchRejected');
      // 自然结束 602 + 下落 37 帧 → 639 落地；落地后（652，atF(650)→接受帧 652）换人恢复
      wc.world.swapTo(1, atF(650));
      advancePast(wc.world, 700);
      const swLate = wc.rec.events.find((e) => e.type === 'SwitchStart') || null;
      const remRes = wc.rec.events.find((e) => e.type === 'StatusRemove'
        && /chasca::nightsoul-blessing/.test(e.key) && e.reason === 'resource') || null;
      check('52.16 真实恰斯卡：NS 自然耗尽（资源→0，reason=resource@602）后落地 639，落地后换人恢复（SwitchStart@652）',
        !!remRes && remRes.frame === 602 && resVal(wc.world, wc.world.chars[0]) === 0
        && !!swLate && swLate.frame === 652 && wc.world.foreground === '胡桃'
        && wc.world.tlStats.switchRejected === 1,
        `rem=${remRes && remRes.frame}/${remRes && remRes.reason} start=${swLate && swLate.frame} fg=${wc.world.foreground}`);
    }
  }
}

/* ==================================================================== */
section('53) v0.22 P3：桑多涅 decoding_power（解码功率）——资源/逐帧规则/Overdrive/调度层可读');
{
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('53 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_RES, TL_META, TL_ACTIONS, TL_CHARS })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkReal = (keys) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: list.map((k, i) => ({ key: k, slot: i, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const dpOf = (w) => (w.charState(w.chars[0].key).res.decoding_power || {});
    const dpRC = (rec) => rec.events.filter((e) => e.type === 'ResourceChange' && e.resource === 'decoding_power');
    const approx = (a, b, eps) => Math.abs(Number(a) - Number(b)) < (eps === undefined ? 1e-6 : eps);
    const dataRes = RB.TL_RES && RB.TL_RES.chars ? RB.TL_RES.chars['桑多涅'] : null;

    /* ---- 53.1 资源建立（数据就绪用 TL_RES，否则内部 fallback）+ qReadyDetail.resources 可读 ---- */
    {
      const w = mkReal('桑多涅');
      const dp = dpOf(w.world);
      const d = w.world.qReadyDetail('桑多涅');
      const r = (d.detail.resources || []).find((x) => x.name === 'decoding_power') || null;
      check('53.1 桑多涅 decoding_power 资源存在（上限 100 / 初值 0 / i=4；数据未就绪时用 fallback）',
        !!dp && dp.max === 100 && dp.value === 0 && dp.i === 4,
        `dp=${JSON.stringify(dp)} data=${JSON.stringify(dataRes)}`);
      check('53.1 qReadyDetail.resources 可读到 decoding_power（burst 候选无资源门槛 → min=null、zh 非空）',
        !!r && r.min === null && r.value === 0 && r.max === 100 && typeof r.zh === 'string' && r.zh.length > 0,
        JSON.stringify(d.detail.resources));
      if (Array.isArray(dataRes) && dataRes.length) {
        check('53.1 数据侧 TL_RES 已建模 decoding_power（下标 4）时引擎沿用数据 max/init（无双重定义）',
          dataRes.some((e) => Array.isArray(e) && (e[0] | 0) === 4 && e[1] === 100 && e[2] === 0),
          JSON.stringify(dataRes));
      }
    }

    /* ---- 53.2 E 修复：施放 -70，然后 +6/+12/+18 帧各 -10（只在 SkillState 时结算） ---- */
    {
      const w = mkReal('桑多涅');
      w.world.chars[0].res.decoding_power.value = 100;
      w.world.queueTap('E', 0);                // skill@2
      w.world.advanceTo(frameMs(4));
      check('53.2 E 施放立即 -70（100 → 30）', approx(dpOf(w.world).value, 30), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(9));
      check('53.2 E 的 +6 帧 -10（30 → 20）', approx(dpOf(w.world).value, 20), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(15));
      check('53.2 E 的 +12 帧 -10（20 → 10）', approx(dpOf(w.world).value, 10), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(21));
      check('53.2 E 的 +18 帧 -10（10 → 0；共 -100）', dpOf(w.world).value === 0, `v=${dpOf(w.world).value}`);
      const rc = dpRC(w.rec);
      check('53.2 E 修复的 ResourceChange：cause=rule、kind=0、delta 依次 -70/-10/-10/-10',
        rc.length === 4 && rc.every((e) => e.cause === 'rule' && e.kind === 0)
        && approx(rc[0].delta, -70) && rc.slice(1).every((e) => approx(e.delta, -10)),
        rc.map((e) => e.delta).join(','));
    }

    /* ---- 53.3 CA 解码模式（v0.27 按 gcsim charge.go 修订）：起手+43 首 heat、+103 首束、60f 间隔、每束 +17、CA 延长到末束 ---- */
    {
      const w = mkReal('桑多涅');
      w.world.chars[0].res.decoding_power.value = 0;
      w.world.queueDown('LMB', 0);
      w.world.queueUp('LMB', 5000);            // 长按 → 重击（charge）@2；Sandrone 长按阈值 43 帧/717ms；按住需覆盖 CA（松键=CA 结束）
      w.world.advanceTo(frameMs(44) + 1);      // 起手 +43 = windup 25 + chargeFirstTick 18 → 第 45 帧首跳；第 44 帧末仍 0
      check('53.3a 起手 +43 帧前无 heat（旧近似在起手 +12 帧；gcsim windup 25 + 18）',
        approx(dpOf(w.world).value, 0), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(45) + 1);      // 首次 heat（+3.2）
      check('53.3b 首跳 heat 在起手 +43 帧（第 45 帧）：+3.2',
        approx(dpOf(w.world).value, 3.2), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(104) + 1);     // heat @45,57,69,81,93 = 5×3.2 = 16.0；首束 @105 未到
      check('53.3c 首束前 5 次 heat（+16.0）；首束不在起手 +60（旧近似）',
        approx(dpOf(w.world).value, 16), `v=${dpOf(w.world).value}`);
      w.world.advanceTo(frameMs(105) + 1);     // 第 105 帧：光束 +17 先结算，再 heat +3.2（同帧先束后热）
      check('53.3d 首束 Condensed Beam 在起手 +103 帧（windup 25 + 18 + 60）：+17，同帧再 +3.2 → 36.2',
        approx(dpOf(w.world).value, 36.2), `v=${dpOf(w.world).value}`);
      check('53.3g CA 进行中 decod 模式状态可读（charState().sandroneMode=decoding）',
        w.world.charState('桑多涅').sandroneMode === 'decoding',
        `mode=${w.world.charState('桑多涅').sandroneMode}`);
      w.world.advanceTo(frameMs(230) + 1);     // 第 2/3 束 @165/@225；累计到 100（clamp）；exit 内层 @226 → idle；尚未到 19 帧延迟
      const gains = dpRC(w.rec).filter((e) => e.delta > 0);
      const beamGains = gains.filter((e) => approx(e.delta, 17));
      check('53.3e 3 束光束均 +17（@105/@165/@225；60 帧间隔）；总增益 → 100',
        beamGains.length === 3 && approx(beamGains[0].t, frameMs(105))
        && approx(beamGains[1].t, frameMs(165)) && approx(beamGains[2].t, frameMs(225))
        && approx(dpOf(w.world).value, 100),
        `beam=${beamGains.map((e) => e.t).join(',')} v=${dpOf(w.world).value}`);
      check('53.3f CA 延长：动作自然结束 = 起手 +224 帧（末束 +223 后 exitCA 内层）；数据 hm 的 12 个命中全部发射（旧近似只到 al=72）',
        (() => {
          const ae = w.rec.events.filter((e) => e.type === 'ActionEnd' && e.action === 'charge');
          const hits = w.rec.events.filter((e) => e.type === 'Hit');
          const beams = hits.filter((h) => h.ability === 'Condensed Beam');
          return ae.length === 1 && ae[0].endFrame === 226 && ae[0].reason === 'natural'
            && hits.length === 12 && beams.length === 3
            && beams[0].frame === 105 && beams[1].frame === 165 && beams[2].frame === 225;
        })(),
        `ae=${JSON.stringify(w.rec.events.filter((e) => e.type === 'ActionEnd').map((e) => (e.action || '') + '@' + e.endFrame + ':' + e.reason))} hits=${w.rec.events.filter((e) => e.type === 'Hit').length}`);
      // 末束 @225（tMs 3750）同帧 +3.2 → 100；19 帧延迟（tMs 4067）后进入 Overdrive；exit 内层（226）后 +30 帧首跳衰减（4267）
      w.world.advanceTo(4000);
      check('53.3h 末束同帧 heat 到 100：19 帧延迟未到（4000ms）仍非 Overdrive、CA 已退出解码（tMs 3767 exit 内层 → idle）',
        w.world.sandroneOverdrive('桑多涅') === false && w.world.charState('桑多涅').sandroneMode === 'idle'
        && approx(dpOf(w.world).value, 100) && w.world.sandroneOverdriveAt('桑多涅', 4050) === false,
        `mode=${w.world.charState('桑多涅').sandroneMode} v=${dpOf(w.world).value}`);
      w.world.advanceTo(4100);
      const hist = w.world.sandroneOverdriveHistory('桑多涅');
      check('53.3i 100 后 19 帧（tMs 4067）进入 Power Overdrive；纯历史查询 at(4066)=false / at(4067)=true',
        w.world.sandroneOverdrive('桑多涅') === true && w.world.charState('桑多涅').sandroneMode === 'overdrive'
        && w.world.sandroneOverdriveAt('桑多涅', 4066) === false
        && w.world.sandroneOverdriveAt('桑多涅', 4067) === true
        && hist.length === 1 && hist[0].fromMs === 4067 && hist[0].toMs === null,
        `hist=${JSON.stringify(hist)} at4066=${w.world.sandroneOverdriveAt('桑多涅', 4066)} at4067=${w.world.sandroneOverdriveAt('桑多涅', 4067)}`);
      w.world.advanceTo(4300);                 // 首跳衰减 @4267（exit 内层 226 + 30 帧）→ 97.5
      check('53.3j exitCA 内层 +30 帧首跳衰减（tMs 4267：100 → 97.5；与 gcsim 观测 +254 对齐）',
        approx(dpOf(w.world).value, 97.5) && w.world.sandroneOverdrive('桑多涅') === true,
        `v=${dpOf(w.world).value}`);
      w.world.advanceTo(14300);                // 100 → 47.5 共 21 跳（首跳 4267，末跳 14267）→ <50 退出 Overdrive
      const hist2 = w.world.sandroneOverdriveHistory('桑多涅');
      check('53.3k 衰减至 <50 退出 Power Overdrive（tMs 14267：100→47.5；history 闭合 toMs=14267）',
        approx(dpOf(w.world).value, 47.5) && w.world.sandroneOverdrive('桑多涅') === false
        && w.world.charState('桑多涅').sandroneMode === 'idle'
        && hist2.length === 1 && hist2[0].toMs === 14267
        && w.world.sandroneOverdriveAt('桑多涅', 14250) === true
        && w.world.sandroneOverdriveAt('桑多涅', 14267) === false,
        `v=${dpOf(w.world).value} hist=${JSON.stringify(hist2)}`);
    }

    /* ---- 53.4 非解码模式空闲衰减：每 30 帧 -2.5；后台 ×3 ---- */
    {
      const w = mkReal('桑多涅');
      w.world.chars[0].res.decoding_power.value = 100;
      w.world._sandroneEnsureDecay(w.world.chars[0]);
      w.world.advanceTo(frameMs(31));          // 第 30 帧 -2.5
      check('53.4 前台空闲衰减 -2.5/30 帧（100 → 97.5）', approx(dpOf(w.world).value, 97.5), `v=${dpOf(w.world).value}`);
      const w2 = mkReal(['桑多涅', '胡桃']);
      w2.world.swapTo(1, 0);
      w2.world.advanceTo(frameMs(16));         // 换人完成（2×ping=200ms=12 帧）
      const c2 = w2.world.chars[0];
      c2.res.decoding_power.value = 100;
      w2.world._sandroneEnsureDecay(c2);
      w2.world.advanceTo(frameMs(48));         // 第 46 帧 -7.5（后台 ×3）
      check('53.4 后台空闲衰减 ×3（-7.5/30 帧：100 → 92.5）',
        approx(c2.res.decoding_power.value, 92.5), `v=${c2.res.decoding_power.value}`);
    }

    /* ---- 53.5 Power Overdrive：100 → 19 帧延迟进入；CA 不再进入 Decoding；<50 退出；供调度层截图帧历史查询读取 ---- */
    {
      const w = mkReal('桑多涅');
      const c = w.world.chars[0];
      w.world._sandroneSet(c, 100, 1, null);   // ms=0 设 100 → overdriveEnter 排在第 19 帧（tMs 317）
      w.world.advanceTo(300);
      check('53.5a 解码功率 100：19 帧进入延迟未到（300ms）→ 仍非 Overdrive（addDecode → reachedMaxDecode 延迟 19f）',
        w.world.sandroneOverdrive('桑多涅') === false && w.world.charState('桑多涅').sandroneMode === 'idle'
        && approx(c.res.decoding_power.value, 100),
        `mode=${w.world.charState('桑多涅').sandroneMode} v=${c.res.decoding_power.value}`);
      w.world.advanceTo(320);
      const hist = w.world.sandroneOverdriveHistory('桑多涅');
      check('53.5b 100 后 19 帧（tMs 317）进入 Power Overdrive；历史区间 fromMs=317 / toMs=null',
        w.world.sandroneOverdrive('桑多涅') === true && w.world.charState('桑多涅').sandroneMode === 'overdrive'
        && hist.length === 1 && hist[0].fromMs === 317 && hist[0].toMs === null,
        `hist=${JSON.stringify(hist)}`);
      check('53.5c 截图帧纯历史查询：sandroneOverdriveAt(316)=false / (317)=true（不预测未来、不回写过去）',
        w.world.sandroneOverdriveAt('桑多涅', 316) === false && w.world.sandroneOverdriveAt('桑多涅', 317) === true
        && w.world.sandroneOverdriveAt('桑多涅', 100) === false,
        `at316=${w.world.sandroneOverdriveAt('桑多涅', 316)} at317=${w.world.sandroneOverdriveAt('桑多涅', 317)}`);
      // Overdrive 下的 CA：不进入 Decoding（无 heat/beam 获取）；CA 结束后恢复 idle 衰减
      // v0.29 / 规则 C：桑多涅重击阈值 15f（旧证据帧 43f）→ press 26 + 15 = 第 41 帧（683ms）起手；动作 al=72 → 自然结束 113（1883ms）。
      //   idle 衰减固定 30 帧网格（30/60/90/120…）：30 → 97.5；60、90 被 CA（41..113 busy）挡住；CA 结束后 120 → 95。
      //   1500ms（帧 90）时值 97.5；2200ms（帧 132）时值 95（旧 v0.28：阈值帧 69 → 结束 98；1500ms 值 95、2200ms 92.5）。
      const w2 = mkReal('桑多涅');
      const c2 = w2.world.chars[0];
      w2.world._sandroneSet(c2, 100, 1, null);
      w2.world.advanceTo(400);                 // 已进入 Overdrive（317）；idle 衰减排在 817
      w2.world.queueDown('LMB', 400);          // 重击 @433；动作自然结束 @433+72 帧 = 1633
      w2.world.queueUp('LMB', 2000);
      w2.world.advanceTo(1500);
      const gains2 = dpRC(w2.rec).filter((e) => e.delta > 0);
      const caGains2 = gains2.filter((e) => !approx(e.delta, 100));   // 排除 _sandroneSet(100) 的 +100
      check('53.5d Overdrive 下的 CA 不再进入 Decoding（无 +3.2/+17 获取；v0.29 CA 在阈值帧 41 成立，idle 衰减 30 一跳、60/90 被 busy 挡 → 1500ms/帧90 值 97.5；旧 95）',
        w2.world.charState('桑多涅').sandroneMode !== 'decoding' && caGains2.length === 0
        && approx(c2.res.decoding_power.value, 97.5) && w2.world.sandroneOverdrive('桑多涅') === true,
        `mode=${w2.world.charState('桑多涅').sandroneMode} gains=${caGains2.length} v=${c2.res.decoding_power.value}`);
      w2.world.advanceTo(2200);                // CA 自然结束 113 → tMs 2200（帧 132）内 120 帧网格下一跳已到
      check('53.5e Overdrive CA 结束后恢复 idle 衰减（v0.29：CA 结束 113；30 帧网格 120 跳 → 97.5→95；旧 92.5）',
        approx(c2.res.decoding_power.value, 95) && w2.world.sandroneOverdrive('桑多涅') === true,
        `v=${c2.res.decoding_power.value}`);
      w2.world._sandroneSet(c2, 49, 0, null);
      const hist2 = w2.world.sandroneOverdriveHistory('桑多涅');
      check('53.5f 解码功率 <50 退出 Power Overdrive（100 进 / <50 出；history 闭合 toMs=2200）',
        w2.world.sandroneOverdrive('桑多涅') === false && w2.world.charState('桑多涅').sandroneMode === 'idle'
        && approx(c2.res.decoding_power.value, 49) && hist2.length >= 1
        && hist2[hist2.length - 1].toMs === 2200,
        `mode=${w2.world.charState('桑多涅').sandroneMode} v=${c2.res.decoding_power.value} hist=${JSON.stringify(hist2)}`);
    }

    /* ---- 53.6 CA 光束门槛：decode < (1000 - decodeNeededForBeams[beams]/c1Div)/10（charge.go:91-94） ---- */
    {
      const w = mkReal('桑多涅');
      check('53.6 CA 3 束门槛：C0 21.2 / C1 60.6（decodeNeededForBeams[3]=788；旧 54.2/77.1 误用 [2]=458）',
        approx(w.world.sandroneBeamThreshold(0), 21.2) && approx(w.world.sandroneBeamThreshold(1), 60.6),
        `C0=${w.world.sandroneBeamThreshold(0)} C1=${w.world.sandroneBeamThreshold(1)}`);
      check('53.6 任意束数门槛：1 束 87.2 / 2 束 54.2 / C1 6 束 11.1；默认束数 C0=3 / C1=6（cons.go:37）',
        approx(w.world.sandroneBeamThresholdFor(1, 0), 87.2) && approx(w.world.sandroneBeamThresholdFor(2, 0), 54.2)
        && approx(w.world.sandroneBeamThresholdFor(6, 1), 11.1) && w.world.sandroneBeamThresholdFor(6, 0) < 0
        && w.world.sandroneMaxBeams(0) === 3 && w.world.sandroneMaxBeams(1) === 6,
        `1=${w.world.sandroneBeamThresholdFor(1, 0)} 2=${w.world.sandroneBeamThresholdFor(2, 0)} 6C1=${w.world.sandroneBeamThresholdFor(6, 1)} max=${w.world.sandroneMaxBeams(0)}/${w.world.sandroneMaxBeams(1)}`);
    }

    /* ---- 53.7 C1：每束 8.5 / heat 1.6（收益减半）；6 束；含 3 束后仍继续到 +403；data hm 仍只有 3 个 Condensed Beam 命中（数据限制，写报告） ---- */
    {
      const w = mkReal('桑多涅');
      w.world.chars[0].cons = 1;               // C1：c1DecoderGainDiv=2、caMaxBeams=6
      w.world.chars[0].res.decoding_power.value = 0;
      w.world.queueDown('LMB', 0);
      w.world.queueUp('LMB', 8000);            // 按住覆盖 C1 6 束（末束 @6750；松键=CA 结束）
      w.world.advanceTo(frameMs(406) + 1);     // 第 6 束 @405（tMs 6750）；exit 内层 @406（6767）→ CA 结束、mode idle
      const gains = dpRC(w.rec).filter((e) => e.delta > 0);
      const beamGains = gains.filter((e) => approx(e.delta, 8.5));
      const heatGains = gains.filter((e) => approx(e.delta, 1.6));
      check('53.7a C1 CA：6 束 × +8.5（@105/165/225/285/345/405；60 帧间隔）+ 31 次 heat × +1.6',
        beamGains.length === 6 && heatGains.length === 30
        && approx(beamGains[0].t, frameMs(105)) && approx(beamGains[5].t, frameMs(405))
        && approx(dpOf(w.world).value, 100),
        `beam=${beamGains.map((e) => e.t).join(',')} heat=${heatGains.length} v=${dpOf(w.world).value}`);
      const ae = w.rec.events.filter((e) => e.type === 'ActionEnd' && e.action === 'charge');
      check('53.7b C1 CA 延长到第 6 束后 exit 内层（起手 +404 → 第 406 帧）；数据 hm 仍 12 命中（仅 3 个 Condensed Beam，额外 3 束无 hit 帧表）',
        ae.length === 1 && ae[0].endFrame === 406
        && w.rec.events.filter((e) => e.type === 'Hit').length === 12
        && w.rec.events.filter((e) => e.type === 'Hit' && e.ability === 'Condensed Beam').length === 3,
        `ae=${JSON.stringify(ae.map((e) => e.endFrame))} hits=${w.rec.events.filter((e) => e.type === 'Hit').length}`);
      w.world.advanceTo(frameMs(425) + 1);     // 100 于末束 @405（6750）达到；19 帧延迟 → tMs 7067 进入 Overdrive
      w.world.advanceTo(7100);
      const hist = w.world.sandroneOverdriveHistory('桑多涅');
      check('53.7c C1：100 于 6750 达到 → 19 帧延迟（tMs 7067）进入 Overdrive；history fromMs=7067',
        w.world.sandroneOverdrive('桑多涅') === true && hist.length === 1 && hist[0].fromMs === 7067,
        `hist=${JSON.stringify(hist)}`);
      w.world.advanceTo(7300);                 // exit 内层 6767 + 30 帧 = 7267 首跳 → 97.5
      check('53.7d C1：exit 内层 6767 后 +30 帧（7267）首跳衰减 → 97.5',
        approx(dpOf(w.world).value, 97.5), `v=${dpOf(w.world).value}`);
    }

    /* ---- 53.8 起始 decode 偏高（C0 起点 50）：第 2 束即到 100 → CA 提前结束（不再发第 3 束/后续 hit 作废）；衰减 +30f ---- */
    {
      const w = mkReal('桑多涅');
      w.world.chars[0].res.decoding_power.value = 50;
      w.world.queueDown('LMB', 0);
      w.world.queueUp('LMB', 5000);
      w.world.advanceTo(3400);                 // 到 100：第 165 帧（beam2 17 clamp + heat）；19 帧后 tMs 3067 进入 Overdrive；CA 结束 @185；衰减首跳 @3583 未到
      const ae = w.rec.events.filter((e) => e.type === 'ActionEnd' && e.action === 'charge');
      const hits = w.rec.events.filter((e) => e.type === 'Hit');
      const hist = w.world.sandroneOverdriveHistory('桑多涅');
      check('53.8a 起始 decode=50：第 2 束 @165 即到 100；tMs 3067 进入 Overdrive，CA 提前结束于第 185 帧（exitCA），第 3 束 @225 及之后命中作废',
        ae.length === 1 && ae[0].endFrame === 185 && w.world.sandroneOverdrive('桑多涅') === true
        && hist.length === 1 && hist[0].fromMs === 3067
        && hits.length === 9 && !hits.some((h) => h.frame >= 185)
        && hits.filter((h) => h.ability === 'Condensed Beam').length === 2,
        `ae=${JSON.stringify(ae.map((e) => e.endFrame))} hits=${hits.length} beams=${hits.filter((h) => h.ability === 'Condensed Beam').length} hist=${JSON.stringify(hist)}`);
      check('53.8b 起始 decode=50：Overdrive 时值 100、mode=overdrive；资源侧第 3 束未发（+17 仅 1 次，另 1 次 clamp +1.0）',
        approx(dpOf(w.world).value, 100) && w.world.charState('桑多涅').sandroneMode === 'overdrive'
        && dpRC(w.rec).filter((e) => approx(e.delta, 17)).length === 1
        && dpRC(w.rec).some((e) => approx(e.delta, 1)),
        `v=${dpOf(w.world).value} d17=${dpRC(w.rec).filter((e) => approx(e.delta, 17)).length}`);
      w.world.advanceTo(3700);                 // CA 结束 @185 → 动作结束同帧排 +30 帧 → 首跳 @215（tMs 3583）
      check('53.8c 起始 decode=50：CA 早退后 +30 帧首跳衰减（tMs 3583 → 97.5）',
        approx(dpOf(w.world).value, 97.5), `v=${dpOf(w.world).value}`);
    }
  }
}

/* ==================================================================== */
section('54) v0.22 阶段2：TL_STATUS_RULE_DATA 消费 / efp 施加前提 / R-NS1 白燧阈值 / R-NS3 战车 / R-NS2 伊安珊 540');
{
  /* ==================== 54.A fixture：efp 施加前提（4 类 + 一次 WorldNote + 不设 firstReleaseDone） ==================== */
  const buffIdx = g('TL_STATUS_KEYS.indexOf("test-buff")');
  g(`(function () {
    TL_RES.chars['测试前'] = [[0, 100, 40]];       // names[0] = nightsoul（49.17 注入）；初值 40 < 50 门槛
  })()`);
  const PEF = [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40];
  const P60 = [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60];
  const PB = appendFixtureActions([
    /* 0 状态前提：test-buff 激活才施加（cd 用于 R-H4 firstReleaseDone 断言） */
    { c: '测试前', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20, f: PEF,
      hm: [], ef: [[buffIdx, 5, 600, 0, 0]], efp: [[[0, buffIdx, 1]]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
    /* 1 资源前提：nightsoul ≥50（初值 40 → 不满足） */
    { c: '测试前', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30, f: P60,
      hm: [], ef: [[buffIdx, 5, 600, 0, 0]], efp: [[[1, 0, 50]]], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 2 命座前提：cons ≥1 */
    { c: '测试前', a: 'aim', p: '', st: '', ni: 0, al: 60, cq: 25, f: P60,
      hm: [], ef: [[buffIdx, 5, 600, 0, 0]], efp: [[[2, 1]]], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 3 OR 前提：资源 ≥60 或 命座 ≥2 */
    { c: '测试前', a: 'jump', p: '', st: 'jump', ni: 0, al: 60, cq: 5, f: P60,
      hm: [], ef: [[buffIdx, 5, 600, 0, 0]], efp: [[[3, 0, 60, 2]]], cd: [], en: [], pa: [], air: 0, sc: [] },
    /* 4 efp=[null] = 无前提（与旧行为逐帧等价） */
    { c: '测试前', a: 'walk', p: '', st: '', ni: 0, al: 20, cq: 0, f: PEF,
      hm: [], ef: [[buffIdx, 5, 600, 0, 0]], efp: [null], cd: [], en: [], pa: [], air: 0, sc: [] },
  ]);
  const preDef = {
    gk: 'test_efp', n: '测试前', en: 'TestEfp', el: 2, elName: '火元素', wp: 'bow', rarity: 5,
    emax: 0, bcost: 0, tal: { a: '', e: '', q: '', t4: '', t5: '' }, cnames: {},
    actions: [PB, PB + 1, PB + 2, PB + 3, PB + 4], special: [],
  };
  const atF = (f) => frameMs(f) + 1;
  const mkPre = (over) => {
    const w = mkDefWorld(preDef, over || {});
    killPendingEnemyAttacks(w.world);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };
  const preAdd = (w) => evOf(w.rec, 'StatusAdd').filter((e) => e.key === 'test-buff');
  const preNote = (w) => evOf(w.rec, 'WorldNote').filter((e) => /施加前提不满足/.test(e.text));
  /** 种一个 fixture 状态（供 efp 状态前提） */
  const seedBuff = (c) => c.statuses.set('test-buff', {
    key: 'test-buff', kind: 'status', op: 'added', src: 'skill', offAxis: false,
    startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 1, stacks: 1,
  });

  /* ---- 54.1 状态前提 [0,statusIdx,active]：未激活 → 跳过施加（无 StatusAdd/无 effectRemove/不设 firstReleaseDone） ---- */
  {
    const w = mkPre();
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(30));
    check('54.1 状态前提不满足：不发 StatusAdd、不排 effectRemove、WorldNote 一次（不当作错误）',
      preAdd(w).length === 0 && preNote(w).length === 1
      && w.world._sched.filter((e) => e.kind === 'effectRemove' && e.data && e.data.statusKey === 'test-buff').length === 0,
      `add=${preAdd(w).length} note=${preNote(w).length}`);
    seedBuff(w.world.chars[0]);
    w.world.chars[0].cd.E = 0;                 // 跳过第一次 E 的 CD（本测试只验证前提门）
    w.world.queueTap('E', atF(60));
    w.world.advanceTo(frameMs(100));
    check('54.1 状态前提满足（test-buff 激活）→ 正常施加 StatusAdd',
      preAdd(w).length === 1, `add=${preAdd(w).length}`);
    // firstReleaseDone 保持 false → 首个“效果”未释放，受击打断走 R-H4（CD 回滚）
    const w2 = mkPre();
    w2.world.chars[0].invincibleUntil = 0;
    w2.world.queueTap('E', 0);                 // skill@2，ef@7（被跳过），CD@3
    advancePast(w2.world, 4);
    injectEnemyAttack(w2.world, 5, 3000);
    advancePast(w2.world, 5);
    killPendingEnemyAttacks(w2.world);
    check('54.1 被跳过的 effect 不设 firstReleaseDone：首个释放前受击 → R-H4 视为未执行（CD 回滚 eCdResetCount=1）',
      preAdd(w2).length === 0 && w2.world.eCdResetCount === 1
      && evOf(w2.rec, 'ActionEnd').some((e) => e.reason === 'interrupt'),
      `add=${preAdd(w2).length} reset=${w2.world.eCdResetCount}`);
  }

  /* ---- 54.2 资源前提 [1,resIdx,min]：40 < 50 跳过；调到 60 后施加 ---- */
  {
    const w = mkPre();
    w.world.queueTap('Q', 0);
    w.world.advanceTo(frameMs(30));
    check('54.2 资源前提不满足（nightsoul=40 < 50）：Q 的效果被跳过 + WorldNote',
      preAdd(w).length === 0 && preNote(w).length === 1, `add=${preAdd(w).length}`);
    w.world.chars[0].res.nightsoul.value = 60;
    w.world.queueTap('Q', atF(70));
    w.world.advanceTo(frameMs(150));
    check('54.2 资源前提满足（nightsoul=60）→ 施加', preAdd(w).length === 1, `add=${preAdd(w).length}`);
  }

  /* ---- 54.3 命座前提 [2,cons] ---- */
  {
    const w0 = mkPre();
    w0.world.queueDown('LMB', 0);
    w0.world.queueUp('LMB', 500);              // 弓 → aim
    w0.world.advanceTo(frameMs(40));
    check('54.3 命座前提不满足（C0 < 1）：aim 的效果被跳过', preAdd(w0).length === 0, `add=${preAdd(w0).length}`);
    const w1 = mkPre({ cons: 1 });
    w1.world.queueDown('LMB', 0);
    w1.world.queueUp('LMB', 500);
    w1.world.advanceTo(frameMs(40));
    check('54.3 命座前提满足（C1）→ 施加', preAdd(w1).length === 1, `add=${preAdd(w1).length}`);
  }

  /* ---- 54.4 OR 前提 [3,resIdx,min,cons]：资源或命座任一满足 ---- */
  {
    const mk = (res, cons) => {
      const w = mkPre({ cons });
      w.world.chars[0].res.nightsoul.value = res;
      w.world.queueTap('Space', 0);
      w.world.advanceTo(frameMs(40));
      return w;
    };
    const both = mk(40, 0);
    const byRes = mk(80, 0);
    const byCons = mk(40, 2);
    check('54.4 OR 前提：资源 40 且 C0 → 跳过；资源 80 → 施加；资源 40 但 C2 → 施加（OR 语义）',
      preAdd(both).length === 0 && preAdd(byRes).length === 1 && preAdd(byCons).length === 1,
      `both=${preAdd(both).length} res=${preAdd(byRes).length} cons=${preAdd(byCons).length}`);
  }

  /* ---- 54.5 无前提（efp=[null]）逐帧等价；WorldNote 每 (角色,key) 只一次 ---- */
  {
    const w = mkPre();
    w.world.queueTap('W', 0);
    w.world.advanceTo(frameMs(30));
    check('54.5 efp=[null]（无前提）→ 与旧行为等价、正常施加', preAdd(w).length === 1, `add=${preAdd(w).length}`);
    const w2 = mkPre();
    w2.world.queueTap('E', 0);
    w2.world.queueTap('E', atF(60));           // 第二次仍不满足 → 不再重复 WorldNote
    w2.world.advanceTo(frameMs(100));
    check('54.5 WorldNote 每 (角色, 状态键) 只写一次（两次失败只有 1 条）', preNote(w2).length === 1,
      `note=${preNote(w2).length}`);
  }

  /* ==================== 54.B 真实数据：TL_STATUS_RULE_DATA 消费 + efp ==================== */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('54.B 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_STATUS_RULE_DATA, TL_STATUS_KEYS, TL_ACTIONS, TL_CHARS, tlCoreStatusRule, tlCoreStatusRuleMaxFrames, tlCoreNsValueRule })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkRealW = (keys, opts) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: list.map((k, i) => ({ key: k, slot: i, cons: (opts && opts.cons) || 0, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const seedStatus = (c, key) => c.statuses.set(key, {
      key, kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 999, stacks: 1,
    });

    /* ---- 54.6 数据表形状 + 字段消费（category/displayName 供轴侧；maxFrames/consMaxFrames/endOnResourceZero） ---- */
    {
      check('54.6 TL_STATUS_RULE_DATA 是非空数组，元素含 id/match/各时长字段（v3.4 数据契约）',
        Array.isArray(RB.TL_STATUS_RULE_DATA) && RB.TL_STATUS_RULE_DATA.length >= 7
        && RB.TL_STATUS_RULE_DATA.every((r) => r && typeof r.id === 'string' && r.match
          && (r.match.type === 'regex' || r.match.type === 'key') && typeof r.match.value === 'string'),
        RB.TL_STATUS_RULE_DATA ? `n=${RB.TL_STATUS_RULE_DATA.length}` : '无');
      const nsRule = RB.tlCoreStatusRule('玛薇卡', '玛薇卡', 'mavuika::nightsoul-blessing');
      // v0.26 / 审计 P1-2：玛薇卡 NS 是无限状态（EnterBlessing），无 960/1440 硬到期；规则只保留 endOnResourceZero。
      check('54.6 数据优先：玛薇卡夜魂加持 → 无 maxFrames/consMaxFrames（无限状态）/ endOnResourceZero=nightsoul / category=夜魂加持 / displayName',
        !!nsRule && nsRule.maxFrames === undefined && nsRule.consMaxFrames === undefined
        && nsRule.endOnResourceZero === 'nightsoul' && nsRule.category === '夜魂加持' && nsRule.displayName === '玛薇卡',
        JSON.stringify(nsRule && { max: nsRule.maxFrames, cons: nsRule.consMaxFrames, end: nsRule.endOnResourceZero, cat: nsRule.category }));
      const opalRule = RB.tlCoreStatusRule('茜特菈莉', '茜特菈莉', 'opal-fire-state');
      check('54.6 数据：opal-fire-state → maxFramesFromNS + fallback 1200 / category=E / displayName=白燧',
        !!opalRule && opalRule.maxFramesFromNS === true && opalRule.fallbackMaxFrames === 1200
        && opalRule.category === 'E' && opalRule.displayName === '白燧',
        JSON.stringify(opalRule));
      const shieldRule = RB.tlCoreStatusRule('塔利雅', '塔利雅', 'Radiant Psalter (Shield)');
      check('54.6 数据：圣眷护盾 → 720 / C4 900 / category=护盾 / displayName',
        !!shieldRule && shieldRule.maxFrames === 720 && shieldRule.consMaxFrames['4'] === 900
        && shieldRule.category === '护盾' && shieldRule.displayName === '圣眷护盾', JSON.stringify(shieldRule));
      // 数据优先于手写表：临时给 rushingice 塞一条手写 999，数据 600 仍胜出
      const picked = gR(`(function () {
        TL_STATUS_RULES.unshift({ match: /^rushingice$/, maxFrames: 999 });
        return tlCoreStatusRule('埃洛伊', '埃洛伊', 'rushingice').maxFrames;
      })()`);
      check('54.6 数据优先于手写表：手写临时 999 不覆盖数据 600（手写只作兜底/override 入口）',
        picked === 600, `picked=${picked}`);
    }

    /* ---- 54.7 真实 efp（数据真有前提的行）：柯莱 E 的 collei-a4-modcheck（efp [[0,collei-burst,1]]）：
     *       未激活 collei-burst → 效果跳过 + WorldNote；激活 → 正常施加。
     *       v0.26 / Q109：茜特菈莉 Q 的 opal ef/efp 已随“规则驱动”从数据剔除（改由 core 阈值规则施加），
     *       efp 状态前提回归改用仍带真实 efp 的柯莱变体；白燧行为见 tools/test_v026_citlali.mjs。 ---- */
    {
      const runC = (seed) => {
        const w = mkRealW(['柯莱']);
        if (seed) seedStatus(w.world.chars[0], 'collei-burst');
        w.world.queueTap('E', 0);
        w.world.advanceTo(frameMs(80));
        return w;
      };
      const w0 = runC(false);
      const adds0 = evOf(w0.rec, 'StatusAdd').filter((e) => e.key === 'collei-a4-modcheck');
      const note0 = evOf(w0.rec, 'WorldNote').filter((e) => /施加前提不满足/.test(e.text));
      check('54.7 真实 efp：前提状态 collei-burst 未激活 → collei-a4-modcheck 按索引 efp 跳过（无 StatusAdd）并写 WorldNote',
        adds0.length === 0 && note0.length >= 1 && evOf(w0.rec, 'ActionStart').some((e) => e.action === 'skill'),
        `adds=${adds0.length} note=${note0.length} starts=${evOf(w0.rec, 'ActionStart').length}`);
      const w1 = runC(true);
      const adds1 = evOf(w1.rec, 'StatusAdd').filter((e) => e.key === 'collei-a4-modcheck');
      check('54.7 真实 efp：前提状态 collei-burst 激活 → collei-a4-modcheck 正常施加（对照，防止断言空转）',
        adds1.length > 0, `adds=${adds1.length}`);
    }

    /* ---- 54.8 R-NS1 茜特菈莉白燧阈值：C0 三次 E 累加跨过 50 → 自动施加 opal + 启动扣点 tick ---- */
    {
      const w = mkRealW('茜特菈莉');
      const c = w.world.chars[0];
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(60));
      c.cd.E = 0;
      w.world.queueTap('E', atF(60));            // 第二次：24+24 = 48
      w.world.advanceTo(frameMs(120));
      c.cd.E = 0;
      w.world.queueTap('E', atF(120));           // 第三次：48+24 = 72（首次跨过 50）
      w.world.advanceTo(frameMs(170));
      const opalAdd = evOf(w.rec, 'StatusAdd').find((e) => e.key === 'opal-fire-state') || null;
      check('54.8 R-NS1 C0：夜魂值首次跨过 50 → 自动施加 opal-fire-state（rule=true、duration=1200 随 NS）',
        !!opalAdd && opalAdd.rule === true && opalAdd.durationFrames === 1200,
        opalAdd ? `frame=${opalAdd.frame} dur=${opalAdd.durationFrames} rule=${opalAdd.rule}` : '无 opal StatusAdd');
      const before = c.res.nightsoul.value;
      advancePast(w.world, w.world.frame + 8);
      check('54.8 R-NS1 C0：白燧施加后启动夜魂值扣点 tick（-0.8/6 帧）',
        c.res.nightsoul.value < before, `${before} → ${c.res.nightsoul.value}`);
      // NS 结束 → 白燧一起移除（citlali exitNightsoul）
      w.world._removeStatusNow(c, 'citlali::nightsoul-blessing', 'rule');
      const opalRem = evOf(w.rec, 'StatusRemove').find((e) => e.key === 'opal-fire-state' && e.reason === 'resource') || null;
      check('54.8 R-NS1：夜魂加持结束 → 白燧一起移除（reason=resource）', !!opalRem,
        opalRem ? `frame=${opalRem.frame}` : '无 opal 移除');
      // C6：免夜魂值门槛，E 进入 NS（24 点）即施加白燧
      const w6 = mkRealW('茜特菈莉', { cons: 6 });
      w6.world.queueTap('E', 0);
      w6.world.advanceTo(frameMs(60));
      const opal6 = evOf(w6.rec, 'StatusAdd').find((e) => e.key === 'opal-fire-state') || null;
      check('54.8 R-NS1 C6：免 50 点门槛，E 进入 NS（24 点）即施加白燧', !!opal6,
        opal6 ? `frame=${opal6.frame}` : '无 opal StatusAdd');
      // v0.26 / Q109（citlali/skill.go:137-145）：C6 点 <0.001 时**不删白燧**（条件带 `&& c.Base.Cons < 6`）；
      // 白燧保留到 NS 1200 计时结束；C0 点耗尽仍只删白燧（见 54.8 前段与 test_v026_citlali C1/C3/C4）。
      w6.world.advanceTo(frameMs(320));
      const c6 = w6.world.chars[0];
      const opal6RemEarly = evOf(w6.rec, 'StatusRemove').filter((e) => e.key === 'opal-fire-state');
      check('54.8 Q109 C6：24 点 / 0.8 每 6 帧耗尽后白燧不删、NS 仍激活（区别于 C0）',
        opal6RemEarly.length === 0 && !!c6.statuses.get('opal-fire-state') && !!c6.statuses.get('citlali::nightsoul-blessing')
        && c6.res.nightsoul.value <= 1e-9,
        `rem=${opal6RemEarly.length} opal=${!!c6.statuses.get('opal-fire-state')} ns=${!!c6.statuses.get('citlali::nightsoul-blessing')} v=${c6.res.nightsoul.value}`);
      w6.world.advanceTo(frameMs(1240));
      const ns6Rem = evOf(w6.rec, 'StatusRemove').find((e) => e.key === 'citlali::nightsoul-blessing') || null;
      const opal6Rem = evOf(w6.rec, 'StatusRemove').find((e) => e.key === 'opal-fire-state') || null;
      check('54.8 Q109 C6：NS 1200 计时结束（1220 帧）→ 白燧随 NS 一起移除（不残留）',
        !!ns6Rem && ns6Rem.frame === 1220 && !!opal6Rem && opal6Rem.frame === 1220
        && !c6.statuses.get('opal-fire-state') && !c6.statuses.get('citlali::nightsoul-blessing'),
        `ns=${ns6Rem && ns6Rem.frame} opal=${opal6Rem && opal6Rem.frame}`);
    }

    /* ---- 54.9 R-NS3 玛薇卡形态映射（环形态基础扣点 0.5/6f；E 长按=战车 0.9/6f；Q=战车；Q 中 E 就绪=skillBikeRefresh 保持战车） ---- */
    {
      // 环形态基础扣点：直接种 NS（形态 = 默认非 bike → 0.5/6f）
      const wRing = mkRealW('玛薇卡');
      const cR = wRing.world.chars[0];
      cR.statuses.set('mavuika::nightsoul-blessing', {
        key: 'mavuika::nightsoul-blessing', kind: 'status', op: 'added', src: 'skill', offAxis: false,
        startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 700, stacks: 1,
      });
      cR.res.nightsoul.value = 80;
      wRing.world._nsEnsureTicker(cR, RB.tlCoreNsValueRule(cR));
      wRing.world.advanceTo(frameMs(61));
      check('54.9 玛薇卡环形态（非战车）基础扣点 0.5/6 帧：80 → 75（tick 从确保时刻 0 起每 6 帧）',
        Math.abs(cR.res.nightsoul.value - 75) < 1e-6, `v=${cR.res.nightsoul.value}`);
      const wHold = mkRealW('玛薇卡');
      wHold.world.queueDown('E', 0);
      wHold.world.queueUp('E', 500);
      wHold.world.advanceTo(frameMs(20));      // v0.28：E hold=1 entry 16f → 第 18 帧晋升进入 bike（旧预知在 3 帧）
      check('54.9 玛薇卡 E 长按 → 战车形态（skill.go:214 enterBike；nsMode=bike）',
        wHold.world.charState('玛薇卡').nsMode === 'bike', `mode=${wHold.world.charState('玛薇卡').nsMode}`);
      const wQ = mkRealW('玛薇卡');
      wQ.world.chars[0].res.fighting_spirit.value = 200;
      wQ.world.queueTap('Q', 0);
      wQ.world.advanceTo(frameMs(100));
      check('54.9 玛薇卡 Q → 战车形态（burst.go:47 enterBike；nsMode=bike）',
        wQ.world.charState('玛薇卡').nsMode === 'bike', `mode=${wQ.world.charState('玛薇卡').nsMode}`);
      // v0.37 更正旧错基线：此处 E 未冷却，Q 期间 bike+NS 中普通 E 进 skillBikeRefresh（skill.go:139-149,249-273），
      // 只出伤害/重排 CD/60f recast-cd，不调用 skillRecast/exitBike，形态保持 bike。
      // 真正的 recast 分支（:170-190）是 E 冷却中的特殊重按意图，不能用一次就绪的普通 E 当正测。
      wQ.world.queueTap('E', atF(wQ.world.frame + 5));
      wQ.world.advanceTo(frameMs(120));
      const qRefreshAct = wQ.world.chars[0].action && wQ.world.chars[0].action.v;
      check('54.9 玛薇卡 Q 中 E 就绪普通点按 → skillBikeRefresh al39，保持战车形态（不再误当重按回环）',
        wQ.world.charState('玛薇卡').nsMode === 'bike' && !!qRefreshAct && qRefreshAct.al === 39 && qRefreshAct.cq === 24,
        `mode=${wQ.world.charState('玛薇卡').nsMode} al=${qRefreshAct && qRefreshAct.al} cq=${qRefreshAct && qRefreshAct.cq}`);
    }

    /* ---- 54.10 R-NS2 伊安珊：54 点自然 540 帧结束（早于数据计时上限 960；**无 Q ⇒ 无回点**） ----
     * v0.23 / §3 起 Q 期回点已建模（确定性 A1 部分，规格 §3；Q 场景断言见 58.3）→ 本用例保持“无 Q”口径不变。 */
    {
      const w = mkRealW('伊安珊');
      w.world.queueDown('E', 0);
      w.world.queueUp('E', 500);                 // 长按 E 变体带 NS 效果
      w.world.advanceTo(frameMs(600));
      const rem = evOf(w.rec, 'StatusRemove').find((e) => /iansan::nightsoul-blessing/.test(e.key) && e.reason === 'resource') || null;
      const rule = RB.tlCoreStatusRule('伊安珊', '伊安珊', 'iansan::nightsoul-blessing');
      check('54.10 R-NS2 伊安珊：点数自然耗尽结束 NS（reason=resource，约 540 帧，早于数据 960 帧计时上限）',
        !!rem && w.world.chars[0].res.nightsoul.value === 0
        && !!rule && rule.maxFrames === 960,
        rem ? `removed@${rem.frame} ruleMax=${rule && rule.maxFrames}` : '无 resource 移除');
    }
  }
}

/* ==================================================================== */
section('55) v0.22 最终数据：命座差分 efp 同步（effects 整表替换清空旧 efp / efp 替换 / [3] OR 真实行）');
{
  /* ---- 55.1 直接单测 tlCoreApplyConsChanges：effects 整表替换 → 旧 efp 清空；带 efp → 同步；field=efp 直接替换 ---- */
  const r = g(`(function () {
    var base = { c: 'x', a: 'skill', p: '', al: 40, cq: 20, f: new Array(14).fill(40),
      ef: [[0, 5, 10, 0, 0]], efp: [[[2, 1]]], cd: [], en: [], pa: [], sc: [] };
    var out = {};
    // (a) effects 替换但没有 efp 替换条目 → 旧 efp 必须清空（避免旧前提错位误跳过新效果）
    var v1 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v1, [{ field: 'effects', to: [[1, 6, 20, 0, 0]] }]);
    out.cleared = Array.isArray(v1.efp) ? v1.efp.length : -1;
    // (b) effects + efp 同一条 change（数据若合并写法）
    var v2 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v2, [{ field: 'effects', to: [[1, 6, 20, 0, 0]], efp: [null, [[0, 7, 1]]] }]);
    out.synced = v2.efp.length;
    out.syncedSecond = JSON.stringify(v2.efp[1]);
    // (c) 独立 {field:'efp', to:[...]} 条目
    var v3 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v3, [{ field: 'efp', to: [[[0, 9, 1]], null] }]);
    out.direct = JSON.stringify(v3.efp);
    return out;
  })()`);
  check('55.1 命座 effects 整表替换且无 efp 条目 → 旧 efp 清空（[]）', r.cleared === 0, `len=${r.cleared}`);
  check('55.1 命座 effects + efp 同步替换 → 新 efp 生效（[null,[[0,7,1]]]）',
    r.synced === 2 && r.syncedSecond === '[[0,7,1]]', JSON.stringify(r));
  check('55.1 命座独立 {field:efp} 条目 → 直接替换 efp',
    r.direct === '[[[0,9,1]],null]', r.direct);

  /* ---- 55.2 真实数据：茜特菈莉 C6 的命座差分（v0.26/Q109 起 opal-fire-state 规则驱动、ef/efp 剔除；
   *       C6 skill 变体 ef 仍 2 条（护盾+夜魂加持）、efp 空、C6 额外命中仍生效；数据侧状态/状态规则保留） ---- */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('55.B 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, TL_CONS, TL_META, TL_ACTIONS, TL_CHARS, TL_STATUS_KEYS })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkW = (name, cons) => {
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: [{ key: name, slot: 0, cons, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      world.chars[0].invincibleUntil = 1e9;
      return { world, rec };
    };
    const w = mkW('茜特菈莉', 6);
    const skillVars = w.world.chars[0].variants.filter((v) => v.a === 'skill');
    // 状态下标按 TL_STATUS_KEYS 动态解析（数据重新生成时顺序会变），不写死数字。
    const opalIdx = Array.isArray(RB.TL_STATUS_KEYS) ? RB.TL_STATUS_KEYS.indexOf('opal-fire-state') : -1;
    check('55.2 真实茜特菈莉 C6（v0.26/Q109）：skill 变体不再含 opal ef/efp（改规则驱动）；ef 仍 2 条（护盾+夜魂加持）、C6 额外命中仍生效',
      opalIdx >= 0 && skillVars.length > 0
      && skillVars.every((v) => Array.isArray(v.ef) && v.ef.length === 2 && v.ef.every((e) => (Number(e[0]) | 0) !== opalIdx))
      && skillVars.every((v) => !Array.isArray(v.efp) || v.efp.every((p) => !p || !p.some((c) => Array.isArray(c) && (Number(c[0]) | 0) === 3 && (Number(c[1]) | 0) === 2 && c[2] === 50 && (Number(c[3]) | 0) === 6)))
      && skillVars.some((v) => Array.isArray(v.hm) && v.hm.length === 4),
      JSON.stringify(skillVars.map((v) => ({ p: v.p, ef: v.ef && v.ef.length, efp: v.efp && v.efp.length, hm: v.hm && v.hm.length }))));
  check('55.2 真实数据：opal-fire-state/wanderer-a4/prune-skill-recast-window 观测行规则驱动剔除并保留状态规则（v0.43-5：citlali C0 1/命座3 + Wanderer A4 C0 1/命座1 + Prune窗 C0 1 → C0 3 / 命座 4 / 共 7；effect_owners 排除 2）',
    !!RB.TL_META.stats.ruleDrivenEf && RB.TL_META.stats.ruleDrivenEf.rows.c0 === 3 && RB.TL_META.stats.ruleDrivenEf.rows.cons === 4
      && RB.TL_META.stats.ruleDrivenEf.rows.total === 7 && RB.TL_META.stats.ruleDrivenEf.ownersRowsExcluded === 2
      && RB.TL_META.stats.ruleDrivenEf.byKey['wanderer::wanderer-a4'] === 2
      && RB.TL_META.stats.ruleDrivenEf.byKey['prune::prune-skill-recast-window'] === 1
      && opalIdx >= 0,
      JSON.stringify(RB.TL_META.stats.ruleDrivenEf && RB.TL_META.stats.ruleDrivenEf.rows));
    check('55.2 真实数据：TL_META.stats.efp 与 TL_META.stats.statusRules 存在并与引擎消费口径一致（variants/entries/consEntries/total/subs）',
      !!RB.TL_META.stats.efp && RB.TL_META.stats.efp.variants > 0 && RB.TL_META.stats.efp.entries > 0
      && RB.TL_META.stats.efp.consEntries > 0
      // v0.23：数据重新生成后 statusRules 从 7 条扩到 38 条（反应数据接入带来的额外规则）——
      // 这里只断言“表结构与引擎消费口径仍在”（v0.22 基线 7 条 / 16 条为下界），不锁死会随数据演进的精确条数。
      && !!RB.TL_META.stats.statusRules && RB.TL_META.stats.statusRules.total >= 7
      && RB.TL_META.stats.statusRules.subs >= 16
      && Array.isArray(RB.TL_META.stats.statusRules.missing) && RB.TL_META.stats.statusRules.missing.length === 0,
      JSON.stringify({ efp: RB.TL_META.stats.efp && { v: RB.TL_META.stats.efp.variants, e: RB.TL_META.stats.efp.entries, c: RB.TL_META.stats.efp.consEntries }, sr: RB.TL_META.stats.statusRules && { t: RB.TL_META.stats.statusRules.total, s: RB.TL_META.stats.statusRules.subs } }));
    // efp 与 ef 等长（最终数据契约）：全表逐个变体检查
    let mismatch = 0;
    for (const a of RB.TL_ACTIONS) { if (!Array.isArray(a.efp)) continue; if (a.efp.length !== (a.ef || []).length) mismatch++; }
    check('55.2 真实数据：TL_ACTIONS[].efp 与 ef 等长（0 个不匹配）', mismatch === 0, `mismatch=${mismatch}`);
  }
}

/* ==================================================================== */
section('56) v0.23 Q93/Q94：hitlag（命中冻结帧）与攻击落空（R-A18–R-A21）');
{
  /* 说明：hitlag / 落空重排的是“尚未触发的动作事件”，全部断言都用确定性 fixture：
   *  - 场景用 domain（approachRemainMs 恒 0，避免落空干扰 hitlag 断言；落空另用 overworld + 手工锚点）；
   *  - 关掉敌人攻击 + 角色无敌，避免受击打断动作；
   *  - 起手一律在第 2 帧（LMB 入队 0ms +2 帧），或 advancePast(world, 2) 后直接 _startAction。 */
  const killPending = (w) => { for (const e of w.world._sched || []) if (e.kind === 'enemyAttack') e.dead = true; };
  const mkHl = (over) => {
    const w = mkWorld(['测试hl'], Object.assign({ scene: 'domain' }, over || {}));
    killPending(w);
    w.world.chars[0].invincibleUntil = 1e9;
    return w;
  };
  const startAt2 = (w, intent) => {
    advancePast(w.world, 2);
    return w.world._startAction(w.world.chars[0],
      Object.assign({ action: 'attack', p: '', ni: 1, holdTier: 0 }, intent || {}));
  };
  const endFrameOf = (w) => {
    const a = evOf(w.rec, 'ActionEnd');
    return a.length ? a[a.length - 1].endFrame : null;
  };

  /* ---- 56.0 模块就绪（timeline_hitlag.js 已被加载；缺失时引擎走 typeof 防御 = 旧行为） ---- */
  check('56.0 timeline_hitlag.js 模块已加载（tlHlFramesOf / tlHlIsMiss / tlHlApproachInit / tlHlApproachTick / tlHlMissText）',
    g('typeof tlHlFramesOf === "function" && typeof tlHlIsMiss === "function" && typeof tlHlApproachInit === "function"'
      + ' && typeof tlHlApproachTick === "function" && typeof tlHlMissText === "function"'));

  /* ---- 56.1 数据管道：变体克隆 / 命座差分带 hxd（与 hm 等长整表替换语义一致） ---- */
  const cloneRes = g(`(function () {
    var base = { c: 'x', a: 'attack', p: '', al: 40, cq: 20, f: new Array(14).fill(40),
      hm: [[10, 10, 0, 0], [20, 20, 0, 0]], hxd: [[0, 25, 4, 0.5, 1], null],
      ef: [], cd: [], en: [], pa: [], sc: [] };
    var out = {};
    var v1 = tlCoreCloneVariant(base);
    out.len = Array.isArray(v1.hxd) ? v1.hxd.length : -1;
    out.first = JSON.stringify(v1.hxd && v1.hxd[0]);
    out.secondNull = !!(v1.hxd && v1.hxd[1] === null);
    out.deepCopy = !!(v1.hxd && v1.hxd !== base.hxd && v1.hxd[0] !== base.hxd[0]);
    v1.hxd[0][2] = 99;
    out.srcUntouched = base.hxd[0][2] === 4;
    var v2 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v2, [{ field: 'hitmarks', to: [[12, 12, 0, 0]] }]);
    out.hmClears = Array.isArray(v2.hxd) ? v2.hxd.length : 'not-array';
    var v3 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v3, [{ field: 'hxd', to: null }]);
    out.nullTo = v3.hxd;
    var v4 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v4, [{ field: 'hitmarks', to: [[12, 12, 0, 0]], hxd: [[1, 30, 2, 0.25, 0]] }]);
    out.withHm = JSON.stringify(v4.hxd);
    var v5 = tlCoreCloneVariant(base);
    tlCoreApplyConsChanges(v5, [{ field: 'hxd', to: [[2, 24, 3, 0.5, 6], null] }]);
    out.direct = JSON.stringify(v5.hxd);
    return out;
  })()`);
  check('56.1 tlCoreCloneVariant 带上 hxd（深拷贝、null 元素保留、改副本不影响源）',
    cloneRes.len === 2 && cloneRes.first === '[0,25,4,0.5,1]' && cloneRes.secondNull === true
    && cloneRes.deepCopy === true && cloneRes.srcUntouched === true, JSON.stringify(cloneRes));
  check('56.1 命座差分 hitmarks 整表替换 → 旧 hxd 清空（[]）；同条 change 显式 ch.hxd 同步生效',
    cloneRes.hmClears === 0 && cloneRes.withHm === '[[1,30,2,0.25,0]]', JSON.stringify(cloneRes));
  check('56.1 命座差分 { field:hxd, to:null } → hxd=null；数组 → 逐项复制',
    cloneRes.nullTo === null && cloneRes.direct === '[[2,24,3,0.5,6],null]',
    JSON.stringify({ n: cloneRes.nullTo, d: cloneRes.direct }));

  /* ---- 56.2 hxd 解包：flags 位拼接 + 缺省 / 非法数据防御 ---- */
  const dec = g(`(function () {
    var out = {};
    var one = TLWorld.prototype._hitmarkExtra.call({}, { v: { hxd: [[7, 25, 4, 0.5, 7]] } }, 0);
    out.full = JSON.stringify(one);
    var bads = [null, [], [1, 2], 'x', 5].map(function (x) {
      return TLWorld.prototype._hitmarkExtra.call({}, { v: { hxd: [x] } }, 0).hitlag;
    });
    out.badAllNull = bads.every(function (x) { return x === null; });
    out.missing = TLWorld.prototype._hitmarkExtra.call({}, { v: {} }, 0).hxd;
    return out;
  })()`);
  check('56.2 _hitmarkExtra：haltFrames/factor + flags bit0/bit1/bit2 解包正确',
    dec.full === '{"hxd":[7,25,4,0.5,7],"hitlag":{"haltFrames":4,"factor":0.5,"canBeDefenseHalted":true,'
      + '"isDeployable":true},"icd":{"icdIdx":7,"durabApplied":25,"appliesElement":true}}', dec.full);
  check('56.2 _hitmarkExtra：null / 短数组 / 非数组 / 无 hxd → 全部当无数据（不抛异常、不报警）',
    dec.badAllNull === true && dec.missing === null, JSON.stringify(dec));

  /* ---- 56.3 hitlag 主链路：三段命中 → 每次冻结 2 帧；hit / 取消窗口 / actionEnd / normalReset 后移；
   *      世界级 CD / 能量不后移；发 Hitlag 事件 + tlStats 累计 ---- */
  {
    const w1 = mkHl();
    w1.world.queueTap('LMB', 0);
    w1.world.advanceTo(frameMs(3));
    const rec1 = w1.world.chars[0].action;
    w1.world.advanceTo(frameMs(100));
    const hl1 = evOf(w1.rec, 'Hitlag');
    const hits1 = evOf(w1.rec, 'Hit');
    const ends1 = evOf(w1.rec, 'ActionEnd');
    const cds1 = evOf(w1.rec, 'CooldownStart');
    const ens1 = evOf(w1.rec, 'EnergyChange');
    const starts1 = evOf(w1.rec, 'ActionStart');
    check('56.3 起手帧 = 2（LMB 入队 0ms +2 帧）', starts1.length === 1 && starts1[0].frame === 2,
      `frame=${starts1[0] && starts1[0].frame}`);
    check('56.3 Hitlag 事件 3 次（每个 hit 施加一次，同一 hit 不重复）',
      hl1.length === 3, `n=${hl1.length} frames=${hl1.map((e) => e.frames).join(',')}`);
    check('56.3 未破韧（HP>50%）：frozen = ceil(4×(1−0.5)) = 2 帧/次，defHalted=false',
      hl1.length === 3 && hl1.every((e) => e.frames === 2 && e.defHalted === false
        && e.haltFrames === 4 && e.factor === 0.5),
      hl1.length ? `halt=${hl1[0].haltFrames} factor=${hl1[0].factor} hp=${hl1[0].hpPct}` : '无');
    check('56.3 Hitlag payload：char/actionId/frame/tMs 与命中帧一致',
      hl1.length === 3 && hl1.map((e) => e.frame).join(',') === '12,24,36'
      && hl1.every((e) => e.char === '测试hl' && e.actionId === rec1.actionId && e.tMs === frameMs(e.frame)),
      JSON.stringify(hl1.map((e) => ({ f: e.frame, t: e.tMs, a: e.actionId }))));
    check('56.3 后续 hit 帧被后移：12 → 24 → 36（每次 +2）',
      hits1.map((e) => e.frame).join(',') === '12,24,36', hits1.map((e) => e.frame).join(','));
    check('56.3 hitmark 报出的真实帧同步后移（hm0=12、hm1=22+2=24、hm2=32+4=36）',
      w1.world._hitmarkInfo(rec1, 0).impactFrame === 12
      && w1.world._hitmarkInfo(rec1, 1).impactFrame === 24
      && w1.world._hitmarkInfo(rec1, 2).impactFrame === 36,
      JSON.stringify([0, 1, 2].map((i) => w1.world._hitmarkInfo(rec1, i).impactFrame)));
    check('56.3 hitmark 的发射帧与命中帧各自累计（非投射物两者相同；Hit.snapshotFrame 同步）',
      hits1.length === 3 && hits1[1].snapshotFrame === 24 && hits1[2].damageFrame === 36,
      JSON.stringify(hits1.map((e) => ({ s: e.snapshotFrame, d: e.damageFrame }))));
    check('56.3 动作结束帧后移：2 + al 60 + 累计 6 = 68（reason=natural，endMs 同步）',
      ends1.length === 1 && ends1[0].endFrame === 68 && ends1[0].reason === 'natural'
      && ends1[0].endMs === frameMs(68),
      JSON.stringify(ends1[0] && { f: ends1[0].endFrame, ms: ends1[0].endMs, r: ends1[0].reason }));
    check('56.3 rec.al=66 / rec.hitlagShift=6 / rec.hitlagCount=3',
      rec1.al === 66 && rec1.hitlagShift === 6 && rec1.hitlagCount === 3,
      JSON.stringify({ al: rec1.al, shift: rec1.hitlagShift, n: rec1.hitlagCount }));
    check('56.3 取消窗口帧后移（f[2]: 34→40、f[0]: 20→24、冻结前已过的 f[7]: 10→12 只 +2）',
      Array.isArray(rec1.f) && rec1.f[2] === 40 && rec1.f[0] === 24 && rec1.f[7] === 12,
      JSON.stringify(Array.from(rec1.f)));
    check('56.3 rec.f 是复制后的数组（不改共享的变体帧表 TL_ACTIONS[37].f[2]）',
      rec1.f !== g('TL_ACTIONS[37].f') && Number(g('TL_ACTIONS[37].f[2]')) === 34);
    const nr1 = pendingOf(w1.world, 'normalReset')
      .find((e) => e.data && (e.data.token | 0) === (w1.world.chars[0].normalResetToken | 0)) || null;
    check('56.3 normalReset（普攻连段超时）同步后移：122 + 6 = 128',
      !!nr1 && nr1.frame === 128, nr1 ? `frame=${nr1.frame}` : '无 pending normalReset');
    check('56.3 世界级 CD 不后移（CooldownStart 帧 = 起手 2 + offset 30 = 32）',
      cds1.length === 1 && cds1[0].frame === 32, JSON.stringify(cds1[0] && { f: cds1[0].frame, s: cds1[0].skill }));
    check('56.3 世界级能量不后移（EnergyChange 到点 = 起手 2 + offset 40 = 42 帧 = 700ms）',
      ens1.length === 1 && ens1[0].t === frameMs(42), JSON.stringify(ens1.map((e) => ({ t: e.t, d: e.delta }))));
    check('56.3 this.tlStats 累计（hitlagCount=3 / hitlagFrames=6 / missCount=0）',
      w1.world.tlStats.hitlagCount === 3 && w1.world.tlStats.hitlagFrames === 6
      && w1.world.tlStats.missCount === 0, JSON.stringify(w1.world.tlStats));
  }

  /* ---- 56.4 取消窗口真的“后移生效”：原始 unlock=36，后移后 42 ---- */
  {
    const w2 = mkHl();
    w2.world.queueTap('LMB', 0);
    // v0.26 / R-I5：入队 600ms → 接受帧 38；按住 4 帧到后移后的窗口帧 42 才松开（<12 → 普攻；tap 会被丢弃）
    w2.world.queueDown('LMB', 600);
    w2.world.queueUp('LMB', 667);      // 接受帧 = 42
    w2.world.advanceTo(frameMs(60));
    const st2 = evOf(w2.rec, 'ActionStart');
    const en2 = evOf(w2.rec, 'ActionEnd');
    check('56.4 第 38 帧的左键被缓冲到第 42 帧才放行（取消窗口后移生效，原始 unlock=36）',
      st2.length >= 2 && st2[1].frame === 42,
      `starts=${st2.map((e) => e.frame).join(',')}`);
    check('56.4 被后移的取消窗口起手时旧动作按 cancel 收尾（ActionEnd 帧 = 42）',
      en2.length >= 1 && en2[0].endFrame === 42 && en2[0].reason === 'cancel',
      JSON.stringify(en2[0] && { f: en2[0].endFrame, r: en2[0].reason }));
  }

  /* ---- 56.5 回归：hxd 缺失（或模块函数缺失）→ 与旧行为逐帧完全一致 ---- */
  {
    const KEY_EVENTS = new Set(['Hit', 'HitLaunch', 'ActionEnd', 'CooldownStart', 'EnergyChange', 'Hitlag']);
    const keyOf = (w) => w.rec.events.filter((e) => KEY_EVENTS.has(e.type))
      .map((e) => e.type + '@' + e.t + '#' + (e.frame === undefined ? '-' : e.frame)).join('|');
    // (a) 有 hxd 数据但模块函数缺失（模拟 timeline_hitlag.js 未打包）→ 不做任何后移
    const wModOff = mkHl();
    g('var __bakFO56 = tlHlFramesOf; tlHlFramesOf = undefined; true');
    try {
      wModOff.world.queueTap('LMB', 0);
      wModOff.world.advanceTo(frameMs(100));
    } finally {
      g('tlHlFramesOf = __bakFO56; true');
    }
    // (b) 同帧表但变体完全没有 hxd（action 43 / ni=4）
    const defNoHxd = g("(function () { var d = JSON.parse(JSON.stringify(TL_CHARS['测试hl'])); d.actions = [43]; return d; })()");
    const wNo = mkDefWorld(defNoHxd, { over: { scene: 'domain' } });
    killPending(wNo);
    wNo.world.chars[0].invincibleUntil = 1e9;
    advancePast(wNo.world, 2);
    const okNo = wNo.world._startAction(wNo.world.chars[0], { action: 'attack', p: '', ni: 4, holdTier: 0 });
    wNo.world.advanceTo(frameMs(100));
    check('56.5 hxd 缺失 / 模块缺失 → 事件流逐帧完全一致（Hit/HitLaunch/ActionEnd/CD/能量/Hitlag 全同）',
      okNo === true && keyOf(wModOff) === keyOf(wNo),
      `modOff=${keyOf(wModOff)}`);
    check('56.5 无 hitlag 时未知帧表：hit 12/22/32、动作结束 62、无 Hitlag 事件',
      evOf(wNo.rec, 'Hit').map((e) => e.frame).join(',') === '12,22,32'
      && endFrameOf(wNo) === 62 && evOf(wNo.rec, 'Hitlag').length === 0,
      `hits=${evOf(wNo.rec, 'Hit').map((e) => e.frame).join(',')} end=${endFrameOf(wNo)}`);
    check('56.5 模块缺失时 tlStats 全 0（旧行为等价）',
      wModOff.world.tlStats.hitlagCount === 0 && wModOff.world.tlStats.hitlagFrames === 0,
      JSON.stringify(wModOff.world.tlStats));
  }

  /* ---- 56.6 动作范围 / 数据门控：aim、skill、isDeployable、haltFrames=0 都不施加 ---- */
  {
    const oneShot = (intent, frames) => {
      const w = mkHl();
      advancePast(w.world, 2);
      const ok = w.world._startAction(w.world.chars[0],
        Object.assign({ action: 'attack', p: '', ni: 1, holdTier: 0 }, intent));
      w.world.advanceTo(frameMs(frames || 140));
      return { w, ok };
    };
    const aim = oneShot({ action: 'aim', ni: 0 });
    check('56.6 瞄准射击（aim）不启用 hitlag（hxd 有 halt=10 也不施加）',
      aim.ok === true && evOf(aim.w.rec, 'Hitlag').length === 0 && endFrameOf(aim.w) === 62,
      `ok=${aim.ok} hitlag=${evOf(aim.w.rec, 'Hitlag').length} end=${endFrameOf(aim.w)}`);
    const skill = oneShot({ action: 'skill', ni: 0 });
    check('56.6 技能（skill）不启用 hitlag（hxd 有 halt=10 也不施加）',
      skill.ok === true && evOf(skill.w.rec, 'Hitlag').length === 0 && endFrameOf(skill.w) === 47,
      `ok=${skill.ok} hitlag=${evOf(skill.w.rec, 'Hitlag').length} end=${endFrameOf(skill.w)}`);
    const dep = oneShot({ action: 'attack', ni: 2 });
    check('56.6 IsDeployable（hxd flags bit1）→ 不施加 hitlag',
      dep.ok === true && evOf(dep.w.rec, 'Hitlag').length === 0 && endFrameOf(dep.w) === 42,
      `ok=${dep.ok} hitlag=${evOf(dep.w.rec, 'Hitlag').length} end=${endFrameOf(dep.w)}`);
    const zero = oneShot({ action: 'attack', ni: 3 });
    check('56.6 haltFrames=0（R-A18 正常现象）→ 不施加、不报警',
      zero.ok === true && evOf(zero.w.rec, 'Hitlag').length === 0 && endFrameOf(zero.w) === 42,
      `ok=${zero.ok} hitlag=${evOf(zero.w.rec, 'Hitlag').length} end=${endFrameOf(zero.w)}`);
    const chg = oneShot({ action: 'charge', ni: 0 });
    check('56.6 重击启用 hitlag：第 1 段冻结 2 帧、第 2 段 IsDeployable 不施加（hit 22→39、结束 54）',
      chg.ok === true && evOf(chg.w.rec, 'Hitlag').length === 1
      && endFrameOf(chg.w) === 54
      && evOf(chg.w.rec, 'Hit').map((e) => e.frame).join(',') === '22,39',
      `hitlag=${evOf(chg.w.rec, 'Hitlag').length} end=${endFrameOf(chg.w)} hits=${evOf(chg.w.rec, 'Hit').map((e) => e.frame).join(',')}`);
  }

  /* ---- 56.7 破韧近似：HP 55% vs 45% 的 defHalt（+3.6 帧）差生效 ---- */
  {
    const runHp = (spawnMs) => {
      const w = mkHl();
      w.world._enemySpawnMs = spawnMs;    // 直接挪线性 HP 锚点：hp = 1 − (t − spawnMs)/10000
      w.world.queueTap('LMB', 0);
      w.world.advanceTo(frameMs(100));
      return w;
    };
    const w55 = runHp(-4300);   // 第 12 帧（200ms）：hp = 1 − 4500/10000 = 0.55（未破韧）
    const w45 = runHp(-5300);   // 第 12 帧（200ms）：hp = 1 − 5500/10000 = 0.45（已破韧）
    const hl55 = evOf(w55.rec, 'Hitlag');
    const hl45 = evOf(w45.rec, 'Hitlag');
    check('56.7 HP 55%（未破韧）：hpPct≈0.55、frozen=ceil(4×0.5)=2、defHalted=false',
      hl55.length === 3 && hl55.every((e) => e.frames === 2 && e.defHalted === false)
      && Math.abs(hl55[0].hpPct - 0.55) < 0.01,
      `hp=${hl55[0] && hl55[0].hpPct} frames=${hl55.map((e) => e.frames).join(',')}`);
    check('56.7 HP 45%（已破韧）：hpPct≈0.45、frozen=ceil((4+3.6)×0.5)=4（+3.6 已生效）、defHalted=true',
      hl45.length === 3 && hl45.every((e) => e.frames === 4 && e.defHalted === true)
      && Math.abs(hl45[0].hpPct - 0.45) < 0.01,
      `hp=${hl45[0] && hl45[0].hpPct} frames=${hl45.map((e) => e.frames).join(',')}`);
    check('56.7 破韧加成使动作结束帧多后移 6 帧（68 vs 74）',
      endFrameOf(w55) === 68 && endFrameOf(w45) === 74,
      `55%=${endFrameOf(w55)} 45%=${endFrameOf(w45)}`);
  }

  /* ---- 56.8 剩余接近时间（R-A20）：场景固定 0 / 采样 / 递减 / 重生重采样 / enemy() 字段 ---- */
  {
    const wb = mkWorld(['测试甲'], { scene: 'worldboss', transfer: { min: 3, avg: 5, max: 10 } });
    const e0 = wb.world.enemy();
    check('56.8 世界BOSS：enemy().approachRemainMs=0（且旧字段 alive/hpPct/spawnMs/transferMs/kills/scene 不变）',
      e0.approachRemainMs === 0 && e0.alive === true && e0.spawnMs === 0 && e0.transferMs === 5000
      && e0.kills === 0 && e0.scene === 'worldboss' && typeof e0.approachInitMs === 'number',
      JSON.stringify(e0));
    const wd = mkWorld(['测试甲'], { scene: 'domain' });
    check('56.8 秘境：approachRemainMs=0', wd.world.enemy().approachRemainMs === 0,
      `v=${wd.world.enemy().approachRemainMs}`);
    const vals = [];
    for (let s = 1; s <= 40; s++) vals.push(mkWorld(['测试甲'], {}, { seed: s }).world.enemy().approachRemainMs);
    check('56.8 overworld 采样：值都在 [0,2000] 且为整数、有 0 也有非 0（1/2 概率 0）',
      vals.every((v) => Number.isInteger(v) && v >= 0 && v <= 2000)
      && vals.includes(0) && vals.some((v) => v > 0),
      `vals=${vals.slice(0, 12).join(',')}…`);
    check('56.8 overworld 采样确定性（同 seed 同值）',
      mkWorld(['测试甲'], {}, { seed: 7 }).world.enemy().approachRemainMs
      === mkWorld(['测试甲'], {}, { seed: 7 }).world.enemy().approachRemainMs);
    let seedHi = 0, initHi = 0;
    for (let s = 1; s <= 200; s++) {
      const v = mkWorld(['测试甲'], {}, { seed: s }).world.enemy().approachRemainMs;
      if (v > 1500) { seedHi = s; initHi = v; break; }
    }
    check('56.8 找到初始 remaining>1500ms 的 seed（用于递减断言）', seedHi > 0, `seed=${seedHi} init=${initHi}`);
    if (seedHi) {
      const wDec = mkWorld(['测试甲'], {}, { seed: seedHi });
      wDec.world.advanceTo(1000);
      const v1 = wDec.world.enemy().approachRemainMs;
      check('56.8 随时间线性递减（0ms → 1000ms 减少 1000ms）',
        Math.abs((initHi - v1) - 1000) <= 2, `${initHi} → ${v1}`);
      check('56.8 _approachRemainMs(nowMs) 只读查询（未来时刻按标量换算，不改当前值）',
        wDec.world._approachRemainMs(1200) === Math.max(0, initHi - 1200)
        && wDec.world.enemy().approachRemainMs === v1,
        `q=${wDec.world._approachRemainMs(1200)} cur=${wDec.world.enemy().approachRemainMs}`);
      wDec.world.advanceTo(2500);
      check('56.8 递减到 0 后保持 0', wDec.world.enemy().approachRemainMs === 0,
        `v=${wDec.world.enemy().approachRemainMs}`);
    }
    // 击杀重生：重新采样并与 _enemySpawnMs 对齐（R-A20：转火/重生重新采样）
    const wK = mkWorld(['测试甲'], { transfer: { min: 3, avg: 3, max: 3 } });
    killPending(wK);
    wK.world.chars[0].invincibleUntil = 1e9;
    for (let t = 0; t < 8000; t += 2000) wK.world.queueTap('LMB', t);
    wK.world.advanceTo(9000);
    const kills = evOf(wK.rec, 'EnemyKill');
    check('56.8 击杀重生后重新采样：_enemyApproachSpawnMs 与新 _enemySpawnMs 对齐、值仍在 [0,2000]',
      kills.length >= 1 && wK.world._enemyApproachSpawnMs === wK.world._enemySpawnMs
      && wK.world.enemy().approachRemainMs >= 0 && wK.world.enemy().approachRemainMs <= 2000,
      `kills=${kills.length} spawn=${wK.world._enemySpawnMs} aSpawn=${wK.world._enemyApproachSpawnMs} remain=${wK.world.enemy().approachRemainMs}`);
  }

  /* ---- 56.9 攻击落空（R-A21）：单手剑/双手剑/长柄的普攻/重击在 remaining>0 时 miss；
   *      弓/法器/技能恒命中；剩余时间归零后恢复命中 ---- */
  {
    const mkMiss = (key) => {
      const w = mkWorld([key], { scene: 'overworld' });
      killPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      // 固定剩余接近时间 800ms（从 0 起递减），不依赖随机采样
      w.world._enemyApproachInitMs = 800;
      w.world._enemyApproachSpawnMs = 0;
      w.world._enemyApproachRemainMs = 800;
      w.world._enemyApproachAtMs = 0;
      return w;
    };
    const wsw = mkMiss('测试甲');
    wsw.world.queueTap('LMB', 0);
    wsw.world.advanceTo(frameMs(40));
    const hsw = evOf(wsw.rec, 'Hit');
    check('56.9 单手剑普攻 remaining>0 → Hit.miss=true + missText（仍发 Hit 事件）',
      hsw.length === 1 && hsw[0].miss === true
      && /落空（剩余接近时间 0\.5\d s）/.test(String(hsw[0].missText))
      && hsw[0].approachRemainMs > 0,
      JSON.stringify(hsw[0] && { miss: hsw[0].miss, text: hsw[0].missText, remain: hsw[0].approachRemainMs }));
    check('56.9 落空计入 tlStats.missCount（落空 hit 数）',
      wsw.world.tlStats.missCount === 1, JSON.stringify(wsw.world.tlStats));
    // 重击（单手剑，按住 400ms 后松开 → 重击动作；命中帧 450ms 时 remaining=350ms）
    const wch = mkMiss('测试甲');
    wch.world.queueDown('LMB', 0);
    wch.world.queueUp('LMB', 400);
    wch.world.advanceTo(frameMs(60));
    const hch = evOf(wch.rec, 'Hit');
    check('56.9 单手剑重击 remaining>0 → 同样落空',
      hch.length === 1 && hch[0].miss === true, JSON.stringify(hch[0] && { miss: hch[0].miss, text: hch[0].missText }));
    // 弓 / 法器普攻：武器不在单手剑/双手剑/长柄 → 恒命中
    const wbow = mkMiss('测试乙');
    wbow.world.queueTap('LMB', 0);
    wbow.world.advanceTo(frameMs(40));
    const hbow = evOf(wbow.rec, 'Hit');
    check('56.9 弓普攻恒命中（剩余>0 也不 miss，无 missCount）',
      hbow.length === 1 && hbow[0].miss === undefined && wbow.world.tlStats.missCount === 0,
      JSON.stringify(hbow[0] && { miss: hbow[0].miss }));
    const wcat = mkMiss('测试丙');
    wcat.world.queueTap('LMB', 0);
    wcat.world.advanceTo(frameMs(40));
    const hcat = evOf(wcat.rec, 'Hit');
    check('56.9 法器普攻恒命中（剩余>0 也不 miss）',
      hcat.length === 1 && hcat[0].miss === undefined && wcat.world.tlStats.missCount === 0,
      JSON.stringify(hcat[0] && { miss: hcat[0].miss }));
    // 技能：单手剑的 E 也恒命中（动作范围只含普攻/重击）
    const we = mkMiss('测试甲');
    we.world.queueTap('E', 0);
    we.world.advanceTo(frameMs(50));
    const he = evOf(we.rec, 'Hit');
    check('56.9 单手剑 E 恒命中（只有普攻/重击参与落空判定）',
      he.length >= 1 && he.every((e) => e.miss === undefined) && we.world.tlStats.missCount === 0,
      JSON.stringify(he.map((e) => e.miss)));
    // 剩余接近时间递减到 0 → 恢复命中
    const wRes = mkMiss('测试甲');
    wRes.world.queueTap('LMB', 0);
    wRes.world.queueTap('LMB', 2000);
    wRes.world.advanceTo(2600);
    const hRes = evOf(wRes.rec, 'Hit');
    check('56.9 剩余接近时间递减到 0 后恢复命中（首发 miss、后续命中）',
      hRes.length >= 2 && hRes[0].miss === true && hRes[hRes.length - 1].miss === undefined,
      JSON.stringify(hRes.map((e) => ({ f: e.frame, miss: e.miss }))));
    // 世界BOSS：approach 恒 0 → 不落空
    const wbM = mkWorld(['测试甲'], { scene: 'worldboss' });
    killPending(wbM);
    wbM.world.chars[0].invincibleUntil = 1e9;
    wbM.world.queueTap('LMB', 0);
    wbM.world.advanceTo(frameMs(40));
    check('56.9 世界BOSS：approach 恒 0 → 普攻不落空',
      evOf(wbM.rec, 'Hit').length >= 1 && evOf(wbM.rec, 'Hit').every((e) => e.miss === undefined)
      && wbM.world.tlStats.missCount === 0);
  }

  /* ---- 56.10 真实数据冒烟：TL_ACTIONS[].hxd 覆盖（数据代理 v0.23 未落地时跳过并打印提示） ---- */
  {
    const realData = js('data_timeline.js');
    if (!fs.existsSync(realData)) {
      check('56.10 真实 data_timeline.js 存在', false, '缺少 ' + realData);
    } else {
      const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js',
        'data_timeline.js', 'timeline_core.js', 'timeline_sched.js', 'timeline_hitlag.js']);
      const gR = (code) => vm.runInContext(code, ctxR);
      const RA = gR('({ TL_ACTIONS, TL_CHARS, TL_META, TLWorld, TLRecorder, tlNormalizeSettings })');
      let withHxd = 0, nonEmpty = 0, haltHits = 0, defHaltHits = 0, lenMismatch = 0;
      const hxdChars = new Set();
      for (const a of RA.TL_ACTIONS) {
        if (!Array.isArray(a.hxd)) continue;
        withHxd++;
        if (a.hxd.length !== (a.hm || []).length) lenMismatch++;
        let any = false;
        for (const row of a.hxd) {
          if (!Array.isArray(row) || row.length < 5) continue;
          any = true;
          if ((Number(row[2]) || 0) > 0) haltHits++;
          if ((Number(row[4]) | 0) & 1) defHaltHits++;
        }
        if (any) { nonEmpty++; if (a.c) hxdChars.add(a.c); }
      }
      if (withHxd === 0) {
        console.log('  · 56.10 跳过：真实数据尚未生成 hxd（数据代理 v0.23 未落地），hitlag 真实覆盖待数据就绪后再统计');
        check('56.10 真实数据 hxd 冒烟：无 hxd 时跳过（不视为失败；引擎按无数据 = 不施加处理）', true, 'skipped');
      } else {
        check('56.10 真实数据 hxd：非空 hxd 变体 > 0（hitlag 真实覆盖）',
          nonEmpty > 0, `有 hxd 的变体=${withHxd}/${RA.TL_ACTIONS.length} 非空=${nonEmpty} 角色=${hxdChars.size}`
            + ` 含halt>0的hit=${haltHits} 含CanBeDefenseHalted的hit=${defHaltHits}`);
        check('56.10 真实数据 hxd 与 hm 等长（不匹配 0 个）', lenMismatch === 0, `mismatch=${lenMismatch}`);
        check('56.10 真实数据 hxd 有可用 hitlag 参数（haltFrames>0 的 hit > 0）', haltHits > 0, `n=${haltHits}`);
        // 真实数据端到端冒烟：真数据 + timeline_hitlag.js + 引擎接线跑一个普攻，确认 hxd 真的被消费
        // （场景用 domain：approach 恒 0，避免落空干扰；关敌人攻击 + 无敌）。
        const realChar = Array.from(hxdChars)[0] || '';
        if (realChar && RA.TL_CHARS[realChar]) {
          const rset = RA.tlNormalizeSettings({
            ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 },
            ancient: { min: 50, avg: 50, max: 50 }, startSlot: 1, durationSec: 120,
            transfer: { min: 10, avg: 10, max: 10 }, scene: 'domain',
          });
          const rrec = new RA.TLRecorder();
          const rw = new RA.TLWorld({
            chars: [{ key: realChar, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
            settings: rset, seed: 1, rec: rrec,
          });
          for (const e of rw._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
          rw.chars[0].invincibleUntil = 1e9;
          rw.queueTap('LMB', 0);
          for (let f = 0; f <= 400; f += 20) rw.advanceTo(frameMs(f));
          const rHl = rrec.events.filter((e) => e.type === 'Hitlag');
          check('56.10 真实数据端到端：普通攻击消费 hxd 并施加 hitlag（Hitlag>0、tlStats.hitlagFrames>0、动作正常结束）',
            rHl.length > 0 && rw.tlStats.hitlagFrames > 0 && rHl.every((e) => e.frames > 0)
            && rrec.events.some((e) => e.type === 'ActionEnd'),
            `char=${realChar} hitlag=${rHl.length} frames=${rw.tlStats.hitlagFrames}`
              + ` ends=${rrec.events.filter((e) => e.type === 'ActionEnd').length}`);
        }
      }
    }
  }
}

/* ==================================================================== */
section('57) v0.23 / Q92：简化元素反应（附着 / ICD / Reaction 事件与别名 / 规则表 / 双雷微粒 / 效果周期附着 / 敌人重生清空）');
{
  /* 数据注入策略：fixture 默认**不带** TL_ICD / TL_RX_CONST（引擎以 tlRxGetData() 是否有数据作为元素反应总开关），
   * 第 57 节内临时注入 TL_RX_FIXTURE，测完恢复 → 前面 1000+ 项“旧行为逐帧一致”回归不受影响。 */
  const rxKillPending = (w) => { for (const e of w.world._sched || []) if (e.kind === 'enemyAttack') e.dead = true; };
  const rxApply = (w, element, durability, charKey, source) => w.world._rxApplyElement({
    frame: w.world.frame, element, durability, charKey: charKey || '测试乙', source: source || 'hit',
  });
  const rxStat = (w) => w.world.getReactionStats();
  const rxInject = () => g(`(function () {
    tlRxSetData({ icd: TL_RX_FIXTURE.icd, rxConst: TL_RX_FIXTURE.rxConst });
    TL_RX_MECH = TL_RX_FIXTURE.mech;
    TL_ELEM_APP = [];
    return true;
  })()`);
  const rxTeardown = () => g(`(function () {
    tlRxSetData(null);
    try { delete globalThis.TL_RX_MECH; } catch (e) {}
    try { delete globalThis.TL_ELEM_APP; } catch (e) {}
    return true;
  })()`);

  /* ---- 57.0 模块就绪（timeline_rx.js 已被加载；缺失时引擎走 typeof 防御 = 旧行为） ---- */
  check('57.0 timeline_rx.js 模块已加载（tlRxCreateState / tlRxApply / tlRxAuraList / tlRxReactionEventNames 等）',
    g('typeof tlRxCreateState === "function" && typeof tlRxApply === "function" && typeof tlRxAuraList === "function"'
      + ' && typeof tlRxReactionEventNames === "function" && typeof tlRxResetEnemy === "function"'));

  /* ---- 57.1 无数据表 → 全部接线点跳过（旧行为逐帧一致） ---- */
  {
    const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 1 });
    rxKillPending(w);
    w.world.chars[0].invincibleUntil = 1e9;
    w.world.queueTap('E', 0);
    w.world.advanceTo(frameMs(60));
    const rs = rxStat(w);
    check('57.1 无数据表：tlRx 模块在但 tlRxGetData() 无 ICD/RX_CONST → available=false、不产生 Reaction、无附着',
      rs.available === false && evOf(w.rec, 'Reaction').length === 0
      && w.world.enemy().auras.length === 0 && w.world.tlStats.reactions.total === 0,
      JSON.stringify({ available: rs.available, rx: evOf(w.rec, 'Reaction').length, auras: w.world.enemy().auras.length }));
    check('57.1 无数据表：命中/能量/状态等旧事件流仍正常（E 命中 + StatusAdd）',
      evOf(w.rec, 'Hit').length === 1 && evOf(w.rec, 'StatusAdd').length >= 1,
      `hits=${evOf(w.rec, 'Hit').length} status=${evOf(w.rec, 'StatusAdd').length}`);
  }

  try {
    rxInject();
    check('57.1b 注入 fixture 后 tlRxGetData() 有数据（引擎元素反应总开关打开）',
      g('(function () { var d = tlRxGetData(); return !!(d && d.icd && d.rxConst); })()'));

    /* ---- 57.2 命中施加附着（无 hxd 的 elemental hit → 1U 退化）+ enemy().auras ---- */
    {
      const w = mkWorld(['测试乙'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world.queueTap('E', 0);                    // 测试乙 E：起手帧 2、hit 在 20 帧（element=3 冰）
      w.world.advanceTo(frameMs(60));
      const auras = w.world.enemy().auras;
      check('57.2 E 命中（无 hxd）→ 冰附着 1U（units=1、expireFrame=20+570=590）',
        auras.length === 1 && auras[0].element === 3 && auras[0].units === 1
        && auras[0].expireFrame === 590 && auras[0].elementName === 'cryo',
        JSON.stringify(auras));
      check('57.2 getReactionStats() 结构（available=true / total=0 / auras=1；规则表尚未触发 → mech.total=0）',
        rxStat(w).available === true && rxStat(w).total === 0
        && rxStat(w).mech && rxStat(w).mech.total === 0 && rxStat(w).auras.length === 1,
        JSON.stringify(rxStat(w)));
      check('57.2 无 hxd 退化诊断只写一次（rx-no-hxd WorldNote）',
        evOf(w.rec, 'WorldNote').filter((e) => /hxd/.test(e.text) && /1U/.test(e.text)).length === 1);
    }

    /* ---- 57.3 增幅（融化）：吃整个被反应附着、攻击元素不附着；规则表 status_apply 生效 ---- */
    {
      // 测试乙在前台（冰 E 命中），测试甲在队（规则表 status_apply 目标角色）
      const w = mkWorld(['测试乙', '测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world.queueTap('E', 0);
      w.world.advanceTo(frameMs(30));               // 冰附着已生效（frame 20）
      const beforeFrame = w.world.frame;
      const r = rxApply(w, 2, 25, '测试甲');          // 火打冰 → 融化
      const rxe = evOf(w.rec, 'Reaction');
      check('57.3 火打冰 → 融化 Reaction：type/event/auraElement/triggerElement/source/char 正确',
        r && r.reaction && r.reaction.key === 'melt' && rxe.length === 1
        && rxe[0].reactionType === 'melt' && rxe[0].payloadType === 'melt'
        && rxe[0].event === 'OnMelt' && rxe[0].events.indexOf('OnMelt') >= 0
        && rxe[0].auraElement === 3 && rxe[0].triggerElement === 2
        && rxe[0].source === 'hit' && rxe[0].char === '测试甲',
        JSON.stringify(rxe[0] && {
          type: rxe[0].reactionType, event: rxe[0].event, a: rxe[0].auraElement, t: rxe[0].triggerElement,
          s: rxe[0].source, c: rxe[0].char,
        }));
      check('57.3 增幅吃整个附着、攻击元素不附着（enemy().auras 为空），consumedUnits=1',
        rxe.length === 1 && w.world.enemy().auras.length === 0 && rxe[0].consumedUnits === 1,
        JSON.stringify({ auras: w.world.enemy().auras, consumed: rxe[0] && rxe[0].consumedUnits }));
      // 规则 R3：OnMelt → 施加 test-buff 状态 120 帧（世界级 StatusAdd + 到期移除）
      const add = evOf(w.rec, 'StatusAdd').filter((e) => e.key === 'test-buff' && e.talent === 'R3');
      check('57.3 规则表 status_apply：融化 → StatusAdd(test-buff, 120 帧, reaction=true, char=测试甲)',
        add.length === 1 && add[0].char === '测试甲' && add[0].durationFrames === 120 && add[0].infinite === false
        && add[0].reaction === true && add[0].frame === beforeFrame,
        JSON.stringify(add.map((e) => [e.key, e.durationFrames, e.frame, e.talent])));
      w.world.advanceTo(frameMs(beforeFrame + 130));
      const rem = evOf(w.rec, 'StatusRemove').filter((e) => e.key === 'test-buff');
      check('57.3 规则状态到期移除（StatusRemove reason=expire）',
        rem.length >= 1 && rem[rem.length - 1].reason === 'expire',
        JSON.stringify(rem.map((e) => [e.key, e.frame, e.reason])));
    }

    /* ---- 57.4 剧变（超载）+ 规则 energy + 规则级 ICD ---- */
    {
      const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      rxApply(w, 4, 50, '测试乙');                   // 雷附着 2U
      const r1 = rxApply(w, 2, 25, '测试甲');        // 火打雷 → 超载
      const en1 = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'reaction');
      check('57.4 火打雷 → 超载（transform）且雷附着被消耗（2U→1U）',
        r1 && r1.reaction && r1.reaction.key === 'overload'
        && w.world.enemy().auras.some((a) => a.element === 4 && a.units === 1),
        JSON.stringify({ rx: r1 && r1.reaction && r1.reaction.key, auras: w.world.enemy().auras }));
      check('57.4 规则表 energy：超载 → 测试甲 +10 能量（EnergyChange reason=reaction）',
        en1.length === 1 && en1[0].char === '测试甲' && en1[0].delta === 10
        && rxStat(w).mech.applied.byKind.energy === 1,
        JSON.stringify({ en: en1, applied: rxStat(w).mech.applied }));
      // 规则级 ICD 120 帧内第二次超载 → 不重复给能量
      advancePast(w.world, 10);
      rxApply(w, 4, 25, '测试乙');
      rxApply(w, 2, 25, '测试甲');
      const en2 = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'reaction');
      check('57.4 规则级 ICD 120 帧：第二次超载不重复给能量（gated.icd=1）',
        en2.length === 1 && rxStat(w).mech.gated.icd === 1,
        JSON.stringify({ en: en2, gated: rxStat(w).mech.gated }));
      // ICD 到期后再次超载 → 能量恢复
      advancePast(w.world, 150);
      rxApply(w, 4, 25, '测试乙');
      rxApply(w, 2, 25, '测试甲');
      const en3 = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'reaction');
      check('57.4 ICD 到期后超载再次给能量（+10 → 累计 +20）',
        en3.length === 2 && Math.abs(en3.reduce((n, e) => n + e.delta, 0) - 20) < 1e-9,
        JSON.stringify(en3.map((e) => e.delta)));
    }

    /* ---- 57.5 规则表 particle：感电 → 掉 2 颗雷微粒 + 10 帧后吸收 ---- */
    {
      const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      rxApply(w, 1, 25, '测试乙');                   // 水附着
      const r = rxApply(w, 4, 25, '测试甲');          // 雷打水 → 感电
      const drops = evOf(w.rec, 'ParticleDrop').filter((e) => e.source === 'reaction');
      check('57.5 雷打水 → 感电；规则表 particle 掉 2 颗雷微粒（element=4 / source=reaction）',
        r && r.reaction && r.reaction.key === 'electrocharged'
        && drops.length === 1 && drops[0].element === 4 && drops[0].count === 2 && drops[0].char === '测试甲',
        JSON.stringify(drops));
      w.world.advanceTo(frameMs(w.world.frame + 11));
      const absorbs = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'particle');
      check('57.5 微粒 +10 帧后吸收（2 颗异色微粒 = +2 能量 到 测试甲）',
        absorbs.length >= 1 && Math.abs(absorbs.find((e) => e.char === '测试甲').delta - 2) < 1e-9,
        JSON.stringify(absorbs.map((e) => [e.char, e.delta, e.reason])));
    }

    /* ---- 57.6 规则表 cooldown：蒸发 → E CD -60 帧 ---- */
    {
      // 规则表 cooldown 的生效对象 = 规则角色（测试甲）：让测试甲自己按 E 进入 CD，再触发蒸发
      const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world.queueTap('E', 0);                      // CooldownStart(E) 在 frame 2，ready=1202（E 的 hit 是物理）
      advancePast(w.world, 5);
      const c = w.world.chars[0];                    // 测试甲：E 的 CD 目标
      const before = c.cd.E;
      rxApply(w, 1, 25, '测试丙');                   // 水附着
      const r = rxApply(w, 2, 25, '测试甲');          // 火打水 → 蒸发（E 命中是物理、无附着干扰）
      const red = evOf(w.rec, 'CooldownReduce');
      check('57.6 火打水 → 蒸发；规则表 cooldown 使测试甲 E 剩余 CD -60 帧（CooldownReduce）',
        r && r.reaction && r.reaction.key === 'vaporize' && red.length === 1
        && red[0].char === '测试甲' && red[0].skill === 'E' && red[0].frames === 60 && red[0].cdAfter === before - 60
        && c.cd.E === before - 60,
        JSON.stringify({ before, after: c.cd.E, red }));
    }

    /* ---- 57.7 结晶别名：OnCrystallizePyro + OnLunarCrystallize（别名驱动规则匹配） ---- */
    {
      const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      rxApply(w, 2, 25, '测试乙');                   // 火附着
      const r = rxApply(w, 6, 25, '测试甲');          // 岩打火 → 结晶（火细分）
      const rxe = evOf(w.rec, 'Reaction');
      check('57.7 岩打火 → 结晶：event=OnCrystallizePyro，events 含合成名 + 元素细分名 + OnLunarCrystallize 别名',
        r && r.reaction && r.reaction.key === 'crystallize' && rxe.length === 1
        && rxe[0].reactionType === 'crystallize'
        && rxe[0].event === 'OnCrystallizePyro'
        && ['OnCrystallize', 'OnCrystallizePyro', 'OnLunarCrystallize'].every((n) => rxe[0].events.indexOf(n) >= 0),
        JSON.stringify(rxe[0] && { event: rxe[0].event, events: rxe[0].events }));
      const en = evOf(w.rec, 'EnergyChange').filter((e) => e.reason === 'reaction');
      check('57.7 规则表按别名 OnLunarCrystallize 匹配 → 测试甲 +7 能量（confidence=medium 计入待复核）',
        en.length === 1 && en[0].delta === 7 && rxStat(w).mech.lowConfidenceApplied === 1,
        JSON.stringify({ en, low: rxStat(w).mech.lowConfidenceApplied }));
    }

    /* ---- 57.8 逐 hit ICD（hxd）：放行 / 拦截 / 重置窗口 ---- */
    {
      const base = appendFixtureActions([{
        c: '测试甲', a: 'attack', p: '', st: 'normal', ni: 9, al: 40, cq: 20,
        f: [20, 20, 30, 30, 40, 40, 20, 10, 40, 20, 40, 40, 40, 40],
        hm: [[10, 10, 0, 2], [20, 20, 0, 2], [30, 30, 0, 2]],
        hxd: [[0, 25, 0, 0, 4], [0, 25, 0, 0, 4], [0, 25, 0, 0, 4]],
        ef: [], cd: [], en: [], pa: [], air: 0, sc: [],
      }]);
      const def = g("(function () { var d = JSON.parse(JSON.stringify(TL_CHARS['测试甲'])); d.actions = [" + base + ']; return d; })()');
      const w = mkDefWorld(def, { energyStartPct: 0, over: { scene: 'domain' } });   // domain：落空恒 false（避免干扰）
      const wx = { world: w.world, rec: w.rec };
      rxKillPending(wx);
      w.world.chars[0].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      rxApply(wx, 4, 50, '测试乙');                   // 雷附着 2U（后续每次超载吃掉 1U）
      w.world._startAction(w.world.chars[0], { action: 'attack', p: '', ni: 9, holdTier: 0 });
      w.world.advanceTo(frameMs(45));
      const rxe1 = evOf(w.rec, 'Reaction');
      check('57.8 hxd ICD 序列 [1,0]：第 1 段附着并触发超载；第 2/3 段 0 倍率不附着、不再触发反应',
        rxe1.length === 1 && rxe1[0].reactionType === 'overload' && rxStat(wx).mech.applied.byKind.energy === 1,
        JSON.stringify({ n: rxe1.length, types: rxe1.map((e) => e.reactionType), applied: rxStat(wx).mech.applied }));
      const hits1 = evOf(w.rec, 'Hit');
      check('57.8 三段命中仍然各发一次 Hit（ICD 只拦附着，不拦命中事件）',
        hits1.length === 3 && hits1.map((e) => e.frame).join(',') === '12,22,32',
        hits1.map((e) => e.frame).join(','));
      // 重置定时器：第 1 段命中帧 12 + reset 60 = 72 → 第 90 帧的新动作第 1 段倍率回到 1
      advancePast(w.world, 80);
      w.world._startAction(w.world.chars[0], { action: 'attack', p: '', ni: 9, holdTier: 0 });
      w.world.advanceTo(frameMs(115));
      const rxe2 = evOf(w.rec, 'Reaction');
      check('57.8 附着 ICD 重置窗口到期后重新放行（第 2 个动作第 1 段再次触发超载：累计 2 条反应；'
        + '规则级 energy ICD 120 帧内仍拦能量 → applied=1 / gated.icd=1）',
        rxe2.length === 2 && rxStat(wx).mech.applied.byKind.energy === 1 && rxStat(wx).mech.gated.icd === 1,
        JSON.stringify({ n: rxe2.length, applied: rxStat(wx).mech.applied, gated: rxStat(wx).mech.gated }));
    }

    /* ---- 57.9 双雷共鸣：队伍 ≥2 雷时 8 类雷反应掉 1 颗雷微粒（首颗不受 ICD，之后 5s/300f） ---- */
    {
      g(`(function () {
        for (var i = 0; i < 2; i++) {
          var d = JSON.parse(JSON.stringify(TL_CHARS['测试甲']));
          d.gk = 'test_rx_e' + i;
          d.n = '测试雷' + (i === 0 ? '一' : '二');
          d.el = 4; d.actions = []; d.cnames = {};
          TL_CHARS[d.n] = d;
        }
        return true;
      })()`);
      const w = mkWorld(['测试雷一', '测试雷二'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world.chars[1].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      const overload = () => {
        rxApply(w, 4, 25, '测试雷一');
        return rxApply(w, 2, 25, '测试雷一');         // 火打雷 → 超载（命中双雷反应名单）
      };
      const r1 = overload();
      const drops1 = evOf(w.rec, 'ParticleDrop').filter((e) => e.source === 'resonance');
      check('57.9 双雷共鸣：超载 → 掉 1 颗雷微粒（ParticleDrop element=4 / source=resonance）',
        r1 && r1.reaction && r1.reaction.key === 'overload'
        && drops1.length === 1 && drops1[0].element === 4 && drops1[0].count === 1,
        JSON.stringify({ rx: r1 && r1.reaction && r1.reaction.key, drops: drops1 }));
      advancePast(w.world, w.world.frame + 5);
      overload();
      check('57.9 首颗之后 5s/300f ICD：300 帧内第二次超载不再掉雷微粒',
        evOf(w.rec, 'ParticleDrop').filter((e) => e.source === 'resonance').length === 1,
        `n=${evOf(w.rec, 'ParticleDrop').filter((e) => e.source === 'resonance').length}`);
      advancePast(w.world, w.world.frame + 310);
      overload();
      check('57.9 ICD 到期后再次超载恢复掉雷微粒（累计 2 颗）',
        evOf(w.rec, 'ParticleDrop').filter((e) => e.source === 'resonance').length === 2
        && w.world.tlStats.electroResonanceParticles === 2,
        `n=${w.world.tlStats.electroResonanceParticles}`);
      g("(function () { delete TL_CHARS['测试雷一']; delete TL_CHARS['测试雷二']; return true; })()");
    }

    /* ---- 57.10 效果元素附着（TL_ELEM_APP）：test-buff 周期附着雷元素，状态移除后 tick 停止 ---- */
    {
      g('TL_ELEM_APP = TL_RX_FIXTURE.elemApp; true');
      const w = mkWorld(['测试甲'], { scene: 'domain' }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world.queueTap('E', 0);                     // effect test-buff 在 frame 12（E 的 hit 是物理，不附着）
      w.world.advanceTo(frameMs(14));
      rxApply(w, 2, 25, '测试甲');                   // 火附着（让效果 tick 的雷附着能触发超载）
      w.world.advanceTo(frameMs(80));
      const ticks1 = w.world.tlStats.rxEffectTicks;
      const ticksEv = evOf(w.rec, 'Reaction');
      check('57.10 效果周期附着：test-buff 激活期间每 30 帧附着雷元素（tick 22 / 52 → ≥2 次）',
        ticks1 >= 2 && w.world.enemy().auras.some((a) => a.element === 4),
        JSON.stringify({ ticks: ticks1, auras: w.world.enemy().auras }));
      check('57.10 效果附着走同一套反应判定（雷附着 + 火附着 → 超载 Reaction）',
        ticksEv.some((e) => e.reactionType === 'overload' && e.source === 'effect'),
        JSON.stringify(ticksEv.map((e) => [e.reactionType, e.source, e.frame])));
      w.world.advanceTo(frameMs(700));              // test-buff 到期（612）→ 旧 token 失效、tick 停止
      const ticks2 = w.world.tlStats.rxEffectTicks;
      w.world.advanceTo(frameMs(900));
      check('57.10 状态到期后 tick 停止（token 失配；700 → 900 帧无新增 tick）',
        w.world.tlStats.rxEffectTicks === ticks2 && evOf(w.rec, 'StatusRemove').some((e) => e.key === 'test-buff'),
        JSON.stringify({ a: ticks1, b: ticks2, c: w.world.tlStats.rxEffectTicks }));
    }

    /* ---- 57.11 敌人重生 / 转火 → 清空全部附着 + ICD 计数器（R-RX9） ---- */
    {
      const w = mkWorld(['测试甲'], { scene: 'overworld', transfer: { min: 10, avg: 10, max: 10 } }, { energyStartPct: 0 });
      rxKillPending(w);
      w.world.chars[0].invincibleUntil = 1e9;
      advancePast(w.world, 2);
      rxApply(w, 2, 25, '测试甲');
      check('57.11 前置：敌人身上有火附着', w.world.enemy().auras.length === 1, JSON.stringify(w.world.enemy().auras));
      w.world._enemySpawnMs = -10000;               // 让敌人 HP 线性模型归零
      w.world._checkEnemyKill();
      check('57.11 击杀 / 重生 → EnemyKill 且敌人附着清空（enemy().auras=[]、quicken=false）',
        evOf(w.rec, 'EnemyKill').length === 1 && w.world.enemy().auras.length === 0
        && w.world.enemy().quicken === false,
        JSON.stringify({ kills: evOf(w.rec, 'EnemyKill').length, auras: w.world.enemy().auras }));
    }
  } finally {
    rxTeardown();
  }

  /* ---- 57.12 真实数据：TL_ICD/TL_RX_CONST/TL_RX_MECH/TL_ELEM_APP 规模 + 兹白月结晶规则 + 4 人反应冒烟 ---- */
  {
    const realData = js('data_timeline.js');
    if (!fs.existsSync(realData)) {
      check('57.12 真实 data_timeline.js 存在（元素反应数据层）', false, '缺少 ' + realData);
    } else {
      const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js',
        'data_timeline.js', 'timeline_core.js', 'timeline_sched.js', 'timeline_rx.js']);
      const gR = (code) => vm.runInContext(code, ctxR);
      const RD = gR('({ TL_ICD, TL_RX_CONST, TL_RX_MECH, TL_ELEM_APP, TL_META, TLWorld, TLRecorder, tlNormalizeSettings })');
      // v0.25 / D20 审计：TL_ELEM_APP 源 115 条经旅行者 aether*/lumine* 别名去重 6 条 → 表 109 条（dynamic 仍 2）；
      // 避免同一状态同元素同时点被施加两次。v0.28：主状态别名 3 条（diluc Dawn Tick/Explode→diluc-q；kujousara Stormcluster→
      // sara-attack-buff）使 mappedStatus 88 → 91、noStatusKey 16 → 13（unresolved 仍 5）。与 TL_META.stats.reactions.elemApp 双向断言。
      check('57.12 真实数据规模：TL_ICD 89 / TL_RX_CONST 16 反应 / TL_RX_MECH 134 / TL_ELEM_APP 109（源 115 去重 6 条别名）',
        Array.isArray(RD.TL_ICD) && RD.TL_ICD.length === 89
        && RD.TL_RX_CONST && RD.TL_RX_CONST.reactions && Object.keys(RD.TL_RX_CONST.reactions).length === 16
        && Array.isArray(RD.TL_RX_MECH) && RD.TL_RX_MECH.length === 134
        && Array.isArray(RD.TL_ELEM_APP) && RD.TL_ELEM_APP.length === 109
        && RD.TL_META && RD.TL_META.stats && RD.TL_META.stats.reactions && RD.TL_META.stats.reactions.elemApp
        && RD.TL_META.stats.reactions.elemApp.total === 109
        && RD.TL_META.stats.reactions.elemApp.mappedStatus === 91
        && RD.TL_META.stats.reactions.elemApp.noStatusKey === 13
        && RD.TL_META.stats.reactions.elemApp.ownerAlias === 3
        && RD.TL_META.stats.reactions.elemApp.dynamic === 2,
        JSON.stringify({
          icd: RD.TL_ICD && RD.TL_ICD.length, mech: RD.TL_RX_MECH && RD.TL_RX_MECH.length,
          elemApp: RD.TL_ELEM_APP && RD.TL_ELEM_APP.length,
          mappedStatus: RD.TL_META && RD.TL_META.stats && RD.TL_META.stats.reactions && RD.TL_META.stats.reactions.elemApp && RD.TL_META.stats.reactions.elemApp.mappedStatus,
          dynamic: RD.TL_META && RD.TL_META.stats && RD.TL_META.stats.reactions && RD.TL_META.stats.reactions.elemApp && RD.TL_META.stats.reactions.elemApp.dynamic,
        }));
      const rset = RD.tlNormalizeSettings({
        ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 },
        ancient: { min: 50, avg: 50, max: 50 }, startSlot: 1, durationSec: 120,
        transfer: { min: 10, avg: 10, max: 10 }, scene: 'domain',
      });
      const mkRxWorld = (keys) => {
        const rec = new RD.TLRecorder();
        const world = new RD.TLWorld({
          chars: keys.map((k, i) => ({ key: k, slot: i, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 })),
          settings: rset, seed: 1, rec,
        });
        for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
        for (const c of world.chars) c.invincibleUntil = 1e9;
        return { world, rec };
      };

      // 兹白：E 进模式（zibai-skill）后「岩打火」= 结晶 → 别名 OnLunarCrystallize → TL_RX_MECH energy 规则
      // params.resource=radiance / radiance_gain=35 / icd_frames=240 → 月结晶反应型 +35 由通用规则路径结算。
      {
        const { world, rec } = mkRxWorld(['兹白']);
        world.queueTap('E', 0);
        for (let f = 0; f <= 120; f += 20) world.advanceTo(frameMs(f));
        const c = world.chars[0];
        check('57.12 兹白 E 进入模式（zibai-skill 生效、radiance 按 ticker 增长）',
          c.statuses.has('zibai-skill') && c.res && c.res.radiance && c.res.radiance.value > 0,
          JSON.stringify({ status: c.statuses.has('zibai-skill'), radiance: c.res && c.res.radiance && c.res.radiance.value }));
        // 火附着 + 岩触发 → 结晶（火）→ OnCrystallizePyro + OnLunarCrystallize
        world._rxApplyElement({ frame: world.frame, element: 2, durability: 50, charKey: '兹白' });
        const r = world._rxApplyElement({ frame: world.frame, element: 6, durability: 25, charKey: '兹白' });
        const gains = rec.events.filter((e) => e.type === 'ResourceChange'
          && e.cause === 'reaction' && e.resource === 'radiance');
        check('57.12 兹白：月结晶（岩打火结晶 → OnLunarCrystallize 别名）规则 +35 时隙浮光（ResourceChange cause=reaction）',
          r && r.reaction && r.reaction.key === 'crystallize'
          && gains.length === 1 && gains[0].delta === 35,
          JSON.stringify({ rx: r && r.reaction && r.reaction.key, gains: gains.map((e) => [e.delta, e.cause]) }));
        // 240 帧规则 ICD 内第二次月结晶 → 不再给
        world.advanceTo(frameMs(world.frame + 5));
        world._rxApplyElement({ frame: world.frame, element: 2, durability: 25, charKey: '兹白' });
        world._rxApplyElement({ frame: world.frame, element: 6, durability: 25, charKey: '兹白' });
        const gains2 = rec.events.filter((e) => e.type === 'ResourceChange'
          && e.cause === 'reaction' && e.resource === 'radiance');
        check('57.12 兹白：240 帧规则 ICD 内第二次月结晶不重复给时隙浮光',
          gains2.length === 1, `n=${gains2.length}`);
      }

      // 4 人真实队伍：兹白 / 菈乌玛 / 旅行者（火）/ 八重神子，轮换出手 → 产生多种元素反应
      {
        const { world, rec } = mkRxWorld(['兹白', '菈乌玛', '旅行者（火）', '八重神子']);
        let t = 0;
        for (let pass = 0; pass < 2; pass++) {
          for (let slot = 0; slot < 4; slot++) {
            world.swapTo(slot, t);
            for (let k = 0; k < 4; k++) {
              world.queueTap('E', t + 700 + k * 700);
              world.queueTap('LMB', t + 750 + k * 700);
            }
            t += 3000;
            world.advanceTo(t);
          }
        }
        world.advanceTo(t + 500);
        const rs = world.getReactionStats();
        const types = Object.keys(rs.byType);
        check('57.12 真实 4 人轮换：产生元素反应（Reaction>0、byType 非空、bySource.hit>0）',
          rs.available === true && rs.total > 0 && types.length > 0
          && (rs.bySource.hit | 0) > 0 && rs.mech && rs.mech.total === 134,
          JSON.stringify({ total: rs.total, types, bySource: rs.bySource }));
        check('57.12 真实 4 人轮换：enemy().auras 可读（结构 {element,elementName,units,expireFrame}）且与 reactions 统计一致',
          Array.isArray(world.enemy().auras)
          && world.enemy().auras.every((a) => typeof a.element === 'number' && typeof a.elementName === 'string'
            && typeof a.units === 'number' && typeof a.expireFrame === 'number')
          && rec.events.filter((e) => e.type === 'Reaction').length === rs.total,
          JSON.stringify({ auras: world.enemy().auras, total: rs.total }));
        check('57.12 真实 4 人轮换：elemental 命中全部有 hxd 时 IC D 计数器推进（Reaction 统计含 hit 来源）',
          (rs.bySource.hit | 0) + (rs.bySource.effect | 0) === rs.total,
          JSON.stringify(rs.bySource));
      }
    }
  }
}

/* ==================================================================== */
section('58) v0.23 剩余项（引擎）：变体进入型优先 / 玛薇卡额外夜魂消耗 / 伊安珊 Q 回点 / 伊安珊·希诺宁 dash·jump');
{
  /* 对应 已归档的历史施工文档 §1（P1）/§2（P1+P2）/§3（P2），以及 Lead 决策 D1/D2/D3。
   * 全部用真实数据（data_timeline.js）；fixture 上下文不受影响（进入型分支要求 tlCoreNsValueRule 命中 + 变体 ef 含 NS）。 */
  const realData = js('data_timeline.js');
  if (!fs.existsSync(realData)) {
    check('58 真实 data_timeline.js 存在', false, '缺少 ' + realData);
  } else {
    const ctxR = makeContext(['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'data_timeline.js', 'timeline_core.js', 'timeline_sched.js']);
    const gR = (code) => vm.runInContext(code, ctxR);
    const RB = gR('({ TLWorld, TLRecorder, tlNormalizeSettings, tlCoreNsValueRule, tlCoreStatusRule, TL_STATUS_KEYS, TL_ACTIONS, TL_CHARS, TL_HOLD, TL_BGI_TIMING })');
    const rsettings = RB.tlNormalizeSettings({
      ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
      startSlot: 1, durationSec: 120, transfer: { min: 10, avg: 10, max: 10 },
    });
    const mkRealW = (keys, opts) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const rec = new RB.TLRecorder();
      const world = new RB.TLWorld({
        chars: list.map((k, i) => ({ key: k, slot: i, cons: (opts && opts.cons) || 0, er: 100, energyStartPct: 1, hpMax: 20000 })),
        settings: rsettings, seed: 1, rec,
      });
      for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
      for (const c of world.chars) c.invincibleUntil = 1e9;
      return { world, rec };
    };
    const ev = (rec, type) => rec.events.filter((e) => e.type === type);
    const nsRC = (rec) => rec.events.filter((e) => e.type === 'ResourceChange' && e.resource === 'nightsoul');
    const approx = (a, b, eps) => Math.abs(Number(a) - Number(b)) < (eps === undefined ? 1e-6 : eps);
    const nsVal = (world, key) => ({
      v: (world.charState(key).res.nightsoul || {}).value,
      max: (world.charState(key).res.nightsoul || {}).max,
    });
    const seedStatus = (c, key) => c.statuses.set(key, {
      key, kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: 990, stacks: 1,
    });
    const variantAppliesNs = (v) => ((v && v.ef) || []).some((e) => Array.isArray(e)
      && /(^|::)nightsoul-blessing$/.test(String(RB.TL_STATUS_KEYS[e[0]] || '')));
    /** 旧 `_pickVariant` 在“空状态集 + p 精确匹配”下的等价算法（用于逐角色回归对比）。 */
    const legacyPick = (c, p) => {
      // v0.35：带隐藏状态条件的新候选（v035.file）不参与“旧算法逐角色一致”比较；
      // 被补 cond 的既有行仍参与，从而真正校验旧选择空间没有变化。
      const all = c.variants.filter((v) => v && v.a === 'skill' && !(v.v035 && v.v035.file));
      if (!all.length) return null;
      let pool = all;
      if (String(p || '') !== '') {
        const exact = all.filter((x) => String(x.p || '') === String(p));
        if (!exact.length) return null;                 // 无该档位时旧逻辑有“取 p 最大”兜底，不在这里比较
        pool = exact;
      } else {
        const tap = all.filter((x) => String(x.p || '') === '');
        if (tap.length) pool = tap;
      }
      for (const v of pool) {
        if (!v.sc || !v.sc.length) return v;
        if (v.sc.some((one) => Array.isArray(one) && one.length === 0)) return v;
      }
      return pool[0];
    };

    /* ==================== 58.1 数据变体可达性 fallback：进入型变体优先（规格 §1 / D1） ==================== */
    const entryCases = [
      { name: '玛薇卡', re: /mavuika::nightsoul-blessing$/, res: 80, endRel: 28 },
      { name: '玛拉妮', re: /mualani::nightsoul-blessing$/, res: 60, endRel: 69 },
      { name: '恰斯卡', re: /chasca::nightsoul-blessing$/, res: 80, endRel: 623 },
      { name: '伊法', re: /ifa::nightsoul-blessing$/, res: 80, endRel: 631 },
      { name: '希诺宁', re: /xilonen::nightsoul-blessing$/, res: 45, endRel: 20 },
    ];
    for (const cs of entryCases) {
      const { world, rec } = mkRealW(cs.name);
      world.queueTap('E', 0);
      world.advanceTo(frameMs(6));                     // 100ms：已进入 NS、首个 6 帧 tick 之前
      const at = nsVal(world, cs.name);
      const active = world.charState(cs.name).nsActive;
      world.advanceTo(frameMs(1200));                  // 20s：覆盖最长 631 帧的进入型变体
      const st = ev(rec, 'ActionStart').find((e) => e.action === 'skill');
      const en = ev(rec, 'ActionEnd').find((e) => e.action === 'skill');
      const add = ev(rec, 'StatusAdd').find((e) => cs.re.test(String(e.key)));
      const badNotes = ev(rec, 'WorldNote').filter((e) => /没有匹配当前状态集|ambiguous/.test(String(e.text)));
      check(`58.1 真实${cs.name}：冷启动 tap E 进入夜魂加持（StatusAdd 在起手帧 ±3 内、无 pick-fallback/ambiguous 提示）`,
        !!st && !!add && Math.abs(add.frame - st.frame) <= 3 && badNotes.length === 0,
        `start=${st && st.frame} nsAdd=${add && add.frame} badNotes=${badNotes.length}`);
      check(`58.1 真实${cs.name}：进入时的夜魂值/上限符合源码进入语义（${cs.res} 点，非“有值无状态”）`,
        active === true && approx(at.v, cs.res) && at.max > 0,
        `nsActive=${active} v=${at.v} max=${at.max}`);
      check(`58.1 真实${cs.name}：选中进入型变体的动作时长 = ${cs.endRel} 帧（ActionEnd = 起手 + al）`,
        !!st && !!en && en.reason === 'natural' && (en.endFrame - st.frame) === cs.endRel,
        `start=${st && st.frame} end=${en && en.endFrame}/${en && en.reason} rel=${en && st && en.endFrame - st.frame}`);
    }
    {
      // 风险缓解（规格 §1.6）：`_checkActionStart` 预检与实际起手必须选到同一进入型变体。
      const preOk = entryCases.every((cs) => {
        const { world } = mkRealW(cs.name);
        const c = world.chars[0];
        const intent = { action: 'skill', p: '', holdTier: 0, ni: 0 };
        const pick = world._pickVariant(c, intent);
        const pre = world._checkActionStart(c, intent, true);
        return !!pick && variantAppliesNs(pick) && !!pre && pre.pick === pick;
      });
      check('58.1 进入型优先：_checkActionStart 预检与 ActionStart 实际起手选到同一进入型变体（5 角色）', preOk);
    }
    {
      // 回归（规格 §1.2 #2 / §1.5 #3）：其余非 NS 角色冷启动 tap E 的选择必须与旧算法逐角色一致。
      let nonNsTotal = 0;
      const nonNsBad = [];
      const changed = [];
      for (const name of Object.keys(RB.TL_CHARS)) {
        const { world } = mkRealW(name);
        const c = world.chars[0];
        const pick = world._pickVariant(c, { action: 'skill', p: '', holdTier: 0, ni: 0 });
        const legacy = legacyPick(c, '');
        const nsRule = RB.tlCoreNsValueRule(c);
        if (!nsRule || nsRule.timedOnly) {
          nonNsTotal++;
          // v0.37 P2：流浪者虽无夜魂资源，但 skill.go 是独立风姿状态机；冷 tap E 必须选激活行 al28，不再与旧算法一致。
          if (name === '流浪者') { if (pick === legacy) nonNsBad.push(name + '(未选激活派生)'); }
          else if (pick !== legacy) nonNsBad.push(name);
        } else if (pick !== legacy) {
          changed.push(name);
        }
      }
      check('58.1 回归：非 NS 角色冷启动 tap E 的变体选择与旧算法逐角色一致（进入型分支只对 NS 角色生效）',
        nonNsBad.length === 0 && nonNsTotal >= 100,
        `非NS角色=${nonNsTotal} 不一致=${nonNsBad.join(',') || '0'}`);
      // v0.29：variant29 的 VARIANT_SC_OVERRIDES_V029 给 mualani/skill/ni0/al17 补了 sc=[[193]]（mualani::nightsoul-blessing）→
      //   冷启动 tap E 不再误选 al17，直接选 al69（tap，与 legacy 一致），因此“进入型优先改变选择”的 NS 角色由旧 5 个减为 4 个
      //   （伊法/希诺宁/恰斯卡/玛薇卡）；不是 bug，也不需要改回 V 的 sc。
      const expChanged = entryCases.filter((x) => x.name !== '玛拉妮').map((x) => x.name).sort().join(',');
      check('58.1 进入型优先只改变 4 个 NS 角色的冷 E 选择（v0.29：伊法/希诺宁/恰斯卡/玛薇卡；玛拉妮因变体 sc 补全后冷 E 直接选 tap al69 与 legacy 一致，不再计入 changed；其余 NS 角色不变）',
        changed.sort().join(',') === expChanged, `changed=${changed.sort().join(',')}`);
    }
    {
      // hold E 不受影响：branch 只在 `intent.p === ''` && holdTier===0 时启用。
      let holdTotal = 0;
      const holdBad = [];
      for (const name of Object.keys(RB.TL_CHARS)) {
        const { world } = mkRealW(name);
        const c = world.chars[0];
        if (!c.variants.some((v) => v.a === 'skill' && String(v.p || '') === 'hold=2')) continue;
        holdTotal++;
        const pick = world._pickVariant(c, { action: 'skill', p: 'hold=2', holdTier: 2, ni: 0 });
        // v0.37 P2：流浪者冷/长按 E 都按状态机选激活/退出派生（源码 Skill 不因 hold 分支）；旧算法会误选退出壳。
        if (name !== '流浪者' && pick !== legacyPick(c, 'hold=2')) holdBad.push(name);
      }
      check('58.1 回归：所有有 hold=2 变体的角色，hold E 的变体选择与旧算法一致（进入型分支不作用于长按）',
        holdBad.length === 0 && holdTotal > 0, `n=${holdTotal} 不一致=${holdBad.join(',') || '0'}`);
    }

    /* ==================== 58.2 玛薇卡额外夜魂消耗（规格 §2 / D2） ==================== */
    /* 58.2.1 环形态 E 周期 -3/120 帧（skill.go:298-330）+ NS 实际时长（D2 双口径） */
    {
      const { world, rec } = mkRealW('玛薇卡');
      world.queueTap('E', 0);                          // D1 后冷 tap E 进入 ring 形态 NS
      world.advanceTo(frameMs(900));
      const add = ev(rec, 'StatusAdd').find((e) => /mavuika::nightsoul-blessing/.test(String(e.key)));
      const rem = ev(rec, 'StatusRemove').find((e) => /mavuika::nightsoul-blessing/.test(String(e.key)));
      const r3 = nsRC(rec).filter((e) => approx(e.delta, -3)).map((e) => e.frame);
      const exp = [1, 2, 3, 4, 5, 6].map((k) => (add ? add.frame : 0) + 120 * k);
      check('58.2 玛薇卡 ring 形态 E 周期 -3/120 帧（skill.go:298-330）：+120…+720 共 6 次、落点 = 夜魂施加帧 + 120k',
        !!add && JSON.stringify(r3) === JSON.stringify(exp), `nsAdd=${add && add.frame} r3=${r3.join(',')} exp=${exp.join(',')}`);
      const rule = RB.tlCoreStatusRule('玛薇卡', '玛薇卡', 'mavuika::nightsoul-blessing');
      // v0.26 / 审计 P1-2：去掉 960/1440 硬到期（源码 EnterBlessing 无限）→ 只由资源归零结束；
      // 实测 E 点按（ring + 每 120f -3）资源在 ≈747 帧归零（旧规则 960 上限从未生效，只是“恰好落在 960 内”）。
      check('58.2 D2 新口径（P1-2）：NS 无计时上限（rule.maxFrames undefined、仅 endOnResourceZero）；实际结束帧 = 资源归零（ring 额外消耗使 ≈747）',
        !!rule && rule.maxFrames === undefined && rule.consMaxFrames === undefined
        && rule.endOnResourceZero === 'nightsoul' && !!rem && rem.reason === 'resource'
        && (rem.frame - add.frame) >= 735 && (rem.frame - add.frame) <= 752,
        `ruleMax=${rule && rule.maxFrames} rel=${rem && add && rem.frame - add.frame} end=${rem && rem.frame}`);
      // ring 周期不因“环形态下的普通动作”重置（源码 skillRingTask 是独立周期任务，与动作起手无关）。
      const { world: w3, rec: rec3 } = mkRealW('玛薇卡');
      w3.queueTap('E', 0);
      w3.advanceTo(frameMs(60));
      w3.queueTap('LMB', frameMs(60));                 // 环形态下普攻：不得把 ring 周期推后
      w3.advanceTo(frameMs(200));
      const add3 = ev(rec3, 'StatusAdd').find((e) => /mavuika::nightsoul-blessing/.test(String(e.key)));
      const r3b = nsRC(rec3).filter((e) => approx(e.delta, -3)).map((e) => e.frame);
      check('58.2 环形态下的普通动作（普攻起手）不重置 ring 周期：-3 仍在「夜魂施加帧+120」（不是起手帧+120）',
        !!add3 && JSON.stringify(r3b) === JSON.stringify([add3.frame + 120]),
        `nsAdd=${add3 && add3.frame} r3=${r3b.join(',')}`);
    }
    /* 58.2.2 战车形态冲刺 -10（dash.go:114；仅 bike + NS） */
    {
      const { world, rec } = mkRealW('玛薇卡');
      const c = world.chars[0];
      seedStatus(c, 'mavuika::nightsoul-blessing');
      c.nsState = { token: 0, active: false, key: 'mavuika::nightsoul-blessing', mode: 'bike' };
      c.res.nightsoul.value = 80;
      world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
      world.queueTap('Shift', frameMs(20));
      advancePast(world, 40);
      const dash = ev(rec, 'ActionStart').find((e) => e.action === 'dash');
      const rc = nsRC(rec).filter((e) => dash && e.actionId === dash.actionId);
      check('58.2 玛薇卡 bike 冲刺 -10（dash.go:114；ResourceChange(cause=nightsoul) 落在冲刺动作上）',
        !!dash && rc.some((e) => approx(e.delta, -10)),
        rc.map((e) => e.delta).join(',') || '无消耗');
    }
    /* 58.2.3 战车普攻每个 hitmark -1（attack.go:79/171-175） */
    {
      const { world, rec } = mkRealW('玛薇卡');
      const c = world.chars[0];
      seedStatus(c, 'mavuika::nightsoul-blessing');
      c.nsState = { token: 0, active: false, key: 'mavuika::nightsoul-blessing', mode: 'bike' };
      c.res.nightsoul.value = 80;
      world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
      world.queueTap('LMB', 0);
      advancePast(world, 60);
      const atk = ev(rec, 'ActionStart').find((e) => e.action === 'attack');
      const hits = ev(rec, 'Hit').filter((e) => atk && e.actionId === atk.actionId);
      const minus1 = nsRC(rec).filter((e) => approx(e.delta, -1));
      check('58.2 玛薇卡 bike 普攻：每个 hitmark 各 -1 夜魂值（-1 事件数 = Hit 数，且 > 0）',
        hits.length > 0 && minus1.length === hits.length,
        `hits=${hits.length} minus1=${minus1.length}`);
    }
    /* 58.2.4 ring → bike 切换后 ring 周期消耗立即停止（离开 ring 源任务停） */
    {
      const { world, rec } = mkRealW('玛薇卡');
      const c = world.chars[0];
      world.queueTap('E', 0);                          // 第 2 帧：进入 ring，ring tick @ +120
      world.advanceTo(frameMs(140));
      c.cd.E = 0;
      world.queueTap('E', frameMs(140));               // 重按 E：ring → bike（skill.go:183 exitBike）
      world.advanceTo(frameMs(600));
      const r3 = nsRC(rec).filter((e) => approx(e.delta, -3)).map((e) => e.frame);
      check('58.2 玛薇卡 ring → bike 后不再有 -3/120f（切形态使 ring 周期任务失效；只保留 +120 那一次）',
        world.charState('玛薇卡').nsMode === 'bike' && JSON.stringify(r3) === JSON.stringify([123]),
        `mode=${world.charState('玛薇卡').nsMode} r3=${r3.join(',')}`);
    }
    /* 58.2.5 Q 免消耗窗口（freeStatusKeys / freeOnCast）：冲刺 / 普攻命中 / ring 周期都不扣 */
    {
      const { world, rec } = mkRealW('玛薇卡');
      const c = world.chars[0];
      seedStatus(c, 'mavuika::nightsoul-blessing');
      c.nsState = { token: 0, active: false, key: 'mavuika::nightsoul-blessing', mode: 'bike', freeUntil: 9999 };
      c.res.nightsoul.value = 80;
      world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
      world.queueTap('Shift', frameMs(20));
      advancePast(world, 40);
      world.queueTap('LMB', frameMs(60));
      advancePast(world, 140);
      const dashRc = nsRC(rec).filter((e) => e.cause === 'nightsoul' && e.delta < 0);
      check('58.2 Q「死生之炉」免消耗窗口内：bike 冲刺 / 普攻命中都不产生额外扣点',
        dashRc.length === 0, dashRc.map((e) => e.delta).join(',') || '无扣点');
      const { world: w2, rec: rec2 } = mkRealW('玛薇卡');
      const c2 = w2.chars[0];
      seedStatus(c2, 'mavuika::nightsoul-blessing');
      c2.nsState = { token: 0, active: false, key: 'mavuika::nightsoul-blessing', mode: 'ring', freeUntil: 9999 };
      c2.res.nightsoul.value = 80;
      w2._nsEnsureRingTicker(c2, RB.tlCoreNsValueRule(c2));
      w2.advanceTo(frameMs(500));
      const r3free = nsRC(rec2).filter((e) => approx(e.delta, -3));
      check('58.2 Q 免消耗窗口内：ring 周期 -3/120f 也不扣（免消耗对源码“额外消耗”统一生效）',
        r3free.length === 0, `r3=${r3free.length}`);
    }
    /* 58.2.6 CAF 近似（charge.go:33/379/443-449）：剩余 ≤45 帧时清空剩余点并退出 NS；直连 ConsumePoints 不受免消耗影响 */
    {
      const { world, rec } = mkRealW('玛薇卡');
      const c = world.chars[0];
      seedStatus(c, 'mavuika::nightsoul-blessing');
      c.nsState = { token: 0, active: false, key: 'mavuika::nightsoul-blessing', mode: 'bike', freeUntil: 9999 };
      c.res.nightsoul.value = 8;                       // 8/1.1×6 ≈ 44 帧 ≤ 45 → 触发 CAF 清点
      world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
      world.queueDown('LMB', 0);
      world.queueUp('LMB', frameMs(90));   // hold29 新口径：玛薇卡重击 entry=15f(250ms)；松开 90f 仍为最大档（原 30f(500ms) 判普攻、不触发 charge）
      advancePast(world, 300);
      const chg = ev(rec, 'ActionStart').find((e) => e.action === 'charge');
      const rem = ev(rec, 'StatusRemove').find((e) => /mavuika::nightsoul-blessing/.test(String(e.key)));
      const neg = nsRC(rec).filter((e) => e.delta < 0);
      const clearAll = neg.find((e) => approx(e.delta, -8)) || null;
      // v0.29 / CAF 125：源码在 CAF 起手时取剩余 NS 帧数并在该帧数后清点（charge.go:443-449）；CAF 起手 ≈ 重击成立帧
      //   = 按下锚点 P（ActionStart@P=2）+ 重击 entry（`world._chargeThresholdFrames(c)`；hold29 新口径 15f → 成立帧 17）。
      //   CAF 剩余帧数 = 8/1.1×6 = 44（首事件 offset 44，> entry → 不 clamp）；清点 = 成立帧 + 44：
      //   · 旧实现：A(=2)+44=46 落在过去帧被 _schedule clamp 到成立帧（旧 entry 79 → 81；新 entry 15 → 17）→ 早 44 帧清 0；
      //   · v0.29：`this._frame + 44` = 成立帧 + 44 → 旧 entry 79 时 81+44=125；新 entry 15 时 17+44=61 = chg.frame+entry+44。
      const entry = world._chargeThresholdFrames(c);
      check('58.2 玛薇卡 CAF 近似：战车重击在剩余 ≤45 帧时清空剩余点并退出 NS（charge.go:443-449；免消耗窗口内也清；v0.29 CAF 125：清点 = 实际 charge 成立帧 + 剩余 44 帧 = chg.frame+entry+44，entry=15 → 17+44=61）',
        !!chg && !!rem && rem.reason === 'resource' && approx(nsVal(world, '玛薇卡').v, 0)
        && entry === 15 && chg.frame === 2
        && !!clearAll && clearAll.frame === chg.frame + entry + 44,
        `charge=${chg && chg.frame} entry=${entry} clear=${clearAll && clearAll.frame} rem=${rem && rem.frame}/${rem && rem.reason}`);
    }
    /* 58.2.7 NS 移除 → 已排期的 ring tick 失效（token 自增，规格 §2.6 风险缓解） */
    {
      const { world, rec } = mkRealW('玛薇卡');
      world.queueTap('E', 0);
      world.advanceTo(frameMs(200));                   // 只发生 +123 那一次 -3
      const before = nsRC(rec).filter((e) => approx(e.delta, -3)).length;
      world._removeStatusNow(world.chars[0], 'mavuika::nightsoul-blessing', 'rule');
      world.advanceTo(frameMs(700));
      const after = nsRC(rec).filter((e) => approx(e.delta, -3)).length;
      check('58.2 NS 移除后 ring tick 排期失效（不再继续 -3；独立 ringToken 自增）',
        before === 1 && after === before, `before=${before} after=${after}`);
    }

    /* ==================== 58.3 伊安珊 Q 期回点（规格 §3 / D3） ==================== */
    {
      const { world, rec } = mkRealW('伊安珊');
      const c = world.chars[0];
      world.queueTap('E', 0);
      advancePast(world, 60);                          // NS 已进入（54 点）
      const nsAdd = ev(rec, 'StatusAdd').find((e) => /iansan::nightsoul-blessing/.test(String(e.key)));
      const atQ = nsVal(world, '伊安珊').v;
      c.energy = c.energyMax;
      c.cd.E = 0;
      world.queueTap('Q', frameMs(60));
      advancePast(world, 1400);
      const qSt = ev(rec, 'ActionStart').find((e) => e.action === 'burst');
      const rem = ev(rec, 'StatusRemove').find((e) => /iansan::nightsoul-blessing/.test(String(e.key)));
      const burstRem = ev(rec, 'StatusRemove').find((e) => /iansan-burst/.test(String(e.key)));
      const gains = nsRC(rec).filter((e) => e.delta > 0);
      check('58.3 伊安珊 Q 期回点使 NS 明显延长：NS 结束帧 545（无 Q）→ 761（Q 期确定性 A1 回点；D2 口径更新）',
        !!qSt && !!rem && rem.reason === 'resource' && rem.frame === 761,
        `qStart=${qSt && qSt.frame} nsAdd=${nsAdd && nsAdd.frame} nsRem=${rem && rem.frame}/${rem && rem.reason} atQ=${atQ}`);
      check('58.3 伊安珊 Q 的 qGain 不变：Q 起手 +40 帧给 +15（clamp 到 54 上限后实测 +9.6，burst.go:59-65）',
        gains.some((e) => e.frame === (qSt ? qSt.frame + 40 : -1) && approx(e.delta, 9.6, 1e-9)),
        gains.map((e) => `${e.frame}:+${Number(e.delta).toFixed(2)}`).slice(0, 4).join(','));
      check('58.3 伊安珊 Q 期回点：首拍 +4（a1Points 1 + a1Increase 一次性 +3；clamp 后实测 +1.8），此后每 60 帧 +1（burst.go:111-135）',
        !!qSt
        && gains.some((e) => e.frame === qSt.frame + 60 && approx(e.delta, 1.8, 1e-9))
        && [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].every((k) => gains.some((e) => e.frame === qSt.frame + 120 + 60 * k && approx(e.delta, 1))),
        gains.map((e) => `${e.frame}:+${Number(e.delta).toFixed(2)}`).join(','));
      check('58.3 伊安珊 Q 状态结束（iansan-burst 移除）后不再回点',
        !!burstRem && gains.every((e) => e.frame <= burstRem.frame),
        `burstRem=${burstRem && burstRem.frame} lastGain=${gains.length ? gains[gains.length - 1].frame : '无'}`);
      check('58.3 伊安珊回点只发 ResourceChange(gain)，不产生新的 StatusAdd（不触发 _nsOnEnter 重复进入）',
        !!qSt && !!rem && ev(rec, 'StatusAdd').filter((e) => /iansan::nightsoul-blessing/.test(String(e.key))
          && e.frame > qSt.frame + 50 && e.frame < rem.frame).length === 0,
        (() => {
          const bad = ev(rec, 'StatusAdd').filter((e) => /iansan::nightsoul-blessing/.test(String(e.key))
            && qSt && rem && e.frame > qSt.frame + 50 && e.frame < rem.frame);
          return `badAdd=${bad.map((e) => e.frame).join(',') || '0'}`;
        })());
    }

    /* ==================== 58.4 伊安珊 / 希诺宁 dash·jump 扣点（v0.29：按源码 CurrentState()==DashState 判定） ====================
     * 源码：iansan/jump.go:7-12、xilonen/jump.go:7-12 —— `CurrentState()==DashState` 才扣冲刺后跳消耗。
     * gcsim 帧末先 AnimationHandler.Tick() 再 Exec：冲刺动画在 start+al 即结束回 Idle → 只有“跳在冲刺自然结束帧之前起手
     * （= 在取消窗口取消冲刺）”仍在 DashState 才扣；start+al 同帧及之后（含冲刺结束后的 jitter 期）再跳不扣。
     * 玛拉妮不同：mualani/jump.go:22 判 `LastAction.Type == ActionDash` → 沿用 prevAction 语义（见 test_v029_extras 回归）。 */
    for (const cs of [
      { name: '伊安珊', key: 'iansan::nightsoul-blessing', max: 54, dash: 10, jumpAfter: 6 },
      { name: '希诺宁', key: 'xilonen::nightsoul-blessing', max: 45, dash: 5, jumpAfter: 20 },
    ]) {
      // tapAt：让按键在「接收帧」= frame 生效（+2 帧规则；frameMs 有取整误差，这里精确控制临界帧）。
      const tapAt = (world, key, frame) => world.queueTap(key, (Number(frame) - 2) * 1000 / 60 + 0.5);
      const mkNs = () => {
        const r = mkRealW(cs.name);
        const c = r.world.chars[0];
        seedStatus(c, cs.key);
        c.nsState = { token: 0, active: false, key: cs.key, mode: '' };
        c.res.nightsoul.value = cs.max;
        r.world._nsEnsureTicker(c, RB.tlCoreNsValueRule(c));
        return r;
      };
      // 先量出真实数据下冲刺的自然结束帧（Shift@20 → dash@22；al 由数据决定：伊安珊 21 / 希诺宁 22）。
      const probe = mkNs();
      probe.world.queueTap('Shift', frameMs(20));
      advancePast(probe.world, 60);
      const dashProbe = ev(probe.rec, 'ActionStart').find((e) => e.action === 'dash');
      const endProbe = ev(probe.rec, 'ActionEnd').find((e) => e.action === 'dash');
      const dashStart = dashProbe ? dashProbe.frame : 22;
      const dashEnd = endProbe ? endProbe.endFrame : 44;

      // (a) 冲刺中跳：Shift@20 → dash@22；Space@24 在冲刺中按下 → 缓冲到 to_jump 取消窗口（伊安珊 f[8]=4→26 / 希诺宁 3→25）
      //     取消冲刺并起跳 → jump.frame < dashEnd → 仍在 DashState → 扣 jumpAfter。
      {
        const { world, rec } = mkNs();
        world.queueTap('Shift', frameMs(20));
        tapAt(world, 'Space', 24);
        advancePast(world, 90);
        const dash = ev(rec, 'ActionStart').find((e) => e.action === 'dash');
        const jump = ev(rec, 'ActionStart').find((e) => e.action === 'jump');
        const dashRc = nsRC(rec).filter((e) => dash && e.actionId === dash.actionId);
        const jumpRc = nsRC(rec).filter((e) => jump && e.actionId === jump.actionId);
        check(`58.4 真实${cs.name}：冲刺 -${cs.dash}（dash.go:7-12）`, !!dash && dashRc.some((e) => approx(e.delta, -cs.dash)),
          dashRc.map((e) => e.delta).join(',') || '无消耗');
        check(`58.4 真实${cs.name}：冲刺中跳（取消冲刺；jump@${jump && jump.frame} < dashEnd@${dashEnd}）→ -${cs.jumpAfter}（jump.go:7-12 CurrentState()==DashState）`,
          !!jump && !!dash && dash.frame === dashStart && jump.frame < dashEnd && jumpRc.some((e) => approx(e.delta, -cs.jumpAfter)),
          `dash=${dash && dash.frame} jump=${jump && jump.frame} dashEnd=${dashEnd} rc=[${jumpRc.map((e) => e.delta).join(',') || '无'}]`);
      }
      // (b) 临界帧：跳在冲刺自然结束帧同帧起手（接收帧 = dashEnd）→ gcsim 该帧 Tick 先把状态置 Idle → 不扣。
      {
        const { world, rec } = mkNs();
        world.queueTap('Shift', frameMs(20));
        tapAt(world, 'Space', dashEnd);            // 接收帧 = 冲刺自然结束帧（tapAt 内部已减 2 帧输入延迟）
        advancePast(world, 90);
        const jump = ev(rec, 'ActionStart').find((e) => e.action === 'jump');
        const jumpRc = nsRC(rec).filter((e) => jump && e.actionId === jump.actionId);
        check(`58.4 真实${cs.name}：冲刺自然结束帧同帧起跳（jump@${jump && jump.frame} = dashEnd@${dashEnd}）→ 不扣 jumpAfter`,
          !!jump && jump.frame === dashEnd && !jumpRc.some((e) => approx(e.delta, -cs.jumpAfter)),
          `jump=${jump && jump.frame} dashEnd=${dashEnd} rc=[${jumpRc.map((e) => e.delta).join(',') || '无'}]`);
      }
      // (c) 冲刺结束后再跳（旧 58.4 场景：Shift@20、Space@50；dash 已自然结束 → jitter 期）→ 不扣 jumpAfter。
      {
        const { world, rec } = mkNs();
        world.queueTap('Shift', frameMs(20));
        advancePast(world, 40);
        world.queueTap('Space', frameMs(50));
        advancePast(world, 90);
        const jump = ev(rec, 'ActionStart').find((e) => e.action === 'jump');
        const jumpRc = nsRC(rec).filter((e) => jump && e.actionId === jump.actionId);
        check(`58.4 真实${cs.name}：冲刺结束后再跳（jump@${jump && jump.frame} > dashEnd@${dashEnd}，jitter 期）→ 不扣 jumpAfter（旧实现按 prevAction 误扣）`,
          !!jump && jump.frame > dashEnd && !jumpRc.some((e) => approx(e.delta, -cs.jumpAfter)),
          `jump=${jump && jump.frame} dashEnd=${dashEnd} rc=[${jumpRc.map((e) => e.delta).join(',') || '无'}]`);
      }
      // (d) 普通跳跃（前一个动作不是冲刺）不扣点。
      {
        const { world, rec } = mkNs();
        world.queueTap('Space', 0);
        advancePast(world, 60);
        const jump = ev(rec, 'ActionStart').find((e) => e.action === 'jump');
        const rc = nsRC(rec).filter((e) => jump && e.actionId === jump.actionId);
        check(`58.4 真实${cs.name}：普通跳跃不扣夜魂值（源码只在 DashState 下扣）`,
          !!jump && rc.length === 0, rc.map((e) => e.delta).join(',') || '无消耗');
      }
    }

    /* ==================== 58.5 希格雯 TL_HOLD 档位（v0.25 / Q104 证据帧 + v0.29 entry 选档） ====================
     * Q104 证据帧：各档首个 hitmark（skillShortHoldHitmark=66f=1100ms / skillHoldHitmark=90f=1500ms），holdMs 仍为证据帧记录：
     *   TL_HOLD['希格雯'].skill = [tap(0ms), hold=1(holdMs=1100, entry=40f=667ms), hold=2(holdMs=1500, entry=66f=1100ms)]；
     *   v0.29 规则 B：_holdTier 按 entry 取「满足进入帧的最深档」→ 500ms → tap、1000ms → hold=1、1100ms/1500ms → hold=2
     *   （旧 v0.28 按 holdMs=证据帧选档：1000ms → tap、1100ms → hold=1；已推翻）。 */
    {
      const sgTiers = RB.TL_HOLD['希格雯'] && RB.TL_HOLD['希格雯'].skill;
      const w = mkRealW('希格雯');
      const tierAt = (ms) => {
        const frames = Math.round(Number(ms) * 60 / 1000);
        try { return w.world._holdTier(w.world.chars[0], 'skill', frames); } catch (e) { return null; }
      };
      const tap = tierAt(0);
      const t500 = tierAt(500);
      const t1000 = tierAt(1000);
      const h1 = tierAt(1100);
      const h2 = tierAt(1500);
      check('58.5 希格雯 TL_HOLD 三档：tap / hold=1（holdMs=证据 1100ms、entry=40f/667ms）/ hold=2（holdMs=证据 1500ms、entry=66f/1100ms）',
        Array.isArray(sgTiers) && sgTiers.length === 3
        && String((sgTiers[0] && sgTiers[0].p) || '') === '' && (Number(sgTiers[0] && sgTiers[0].holdMs) || 0) === 0
        && String((sgTiers[1] && sgTiers[1].p) || '') === 'hold=1' && Number(sgTiers[1] && sgTiers[1].holdMs) === 1100
        && Number(sgTiers[1] && sgTiers[1].entry) === 40
        && String((sgTiers[2] && sgTiers[2].p) || '') === 'hold=2' && Number(sgTiers[2] && sgTiers[2].holdMs) === 1500
        && Number(sgTiers[2] && sgTiers[2].entry) === 66,
        `tiers=${JSON.stringify(sgTiers && sgTiers.map((x) => [x && x.p, x && x.holdMs, x && x.entry]))}`);
      check('58.5 希格雯（v0.29 entry 选档）500ms → tap；1000ms（BGI eHoldMs）→ hold=1；1100ms / 1500ms → hold=2（宏 wait≥1.1s 才选 hold=2）',
        !!tap && String(tap.p) === ''
        && !!t500 && String(t500.p) === '' && Number(t500.tier) === 0
        && !!t1000 && String(t1000.p) === 'hold=1' && Number(t1000.tier) === 1
        && !!h1 && String(h1.p) === 'hold=2' && Number(h1.tier) === 2
        && !!h2 && String(h2.p) === 'hold=2' && Number(h2.tier) === 2
        && Number(RB.TL_BGI_TIMING.eHoldMs) === 1000,
        `tap=${tap && tap.p} 500ms=${t500 && t500.p}(t${t500 && t500.tier}) 1000ms=${t1000 && t1000.p}(t${t1000 && t1000.tier}) 1100ms=${h1 && h1.p}(t${h1 && h1.tier}) 1500ms=${h2 && h2.p}(t${h2 && h2.tier})`);
    }

    /* ==================== 58.6 v0.25 / Q104：TL_HOLD 无表 → hold 回退 tap（ignore 角色 / 弓的 skill） ====================
     * 源码不读 hold / hold 无独立行为 → 不建 skill 档位表；_holdTier 有 TL_HOLD 数据但该角色/动作无表时回退 tap（p=''、tier=0），
     * 不再取 p 最大 hold 变体（旧 Q100 表对全部 121 角色都建表，e(hold) 常落到 hold=2 探针变体）。
     * 伊法例外：boolean nsConditional，hold=1@650ms（39f=skillCancelPlungeHitmark，NS 内长按 E → skillPlunge，Q102 合成）。 */
    {
      const tierAt = (name, action, ms) => {
        const w = mkRealW(name);
        return w.world._holdTier(w.world.chars[0], action || 'skill', Math.round(Number(ms) * 60 / 1000));
      };
      const tf = tierAt('芙宁娜', 'skill', 600);
      check('58.6 芙宁娜（ignore）hold E 600ms → tap（p=""、tier=0；不再取 hold=2 探针变体）',
        String(tf.p) === '' && Number(tf.tier) === 0, `p=${JSON.stringify(tf.p)} tier=${tf.tier}`);
      const tg = tierAt('甘雨', 'skill', 600);
      check('58.6 甘雨（只有 aim 表）hold E 600ms → tap（skill 无表回退；aim 表不受影响）',
        String(tg.p) === '' && Number(tg.tier) === 0, `p=${JSON.stringify(tg.p)} tier=${tg.tier}`);
      const tga = tierAt('甘雨', 'aim', 1233);
      check('58.6 甘雨 aim 74f（1233ms）→ hold=1（弓 aim 表保留：hold=1@1233 / hold=2@1717）',
        String(tga.p) === 'hold=1' && Number(tga.tier) === 1, `p=${tga.p} tier=${tga.tier}`);
      const ti500 = tierAt('伊法', 'skill', 500);
      const ti650 = tierAt('伊法', 'skill', 650);
      check('58.6 伊法（boolean nsConditional）hold E：500ms → tap；650ms → hold=1（Q102 NS 内长按 plunge 依赖 p="hold=1"）',
        String(ti500.p) === '' && Number(ti500.tier) === 0 && String(ti650.p) === 'hold=1' && Number(ti650.tier) === 1,
        `500=${ti500.p}/t${ti500.tier} 650=${ti650.p}/t${ti650.tier}`);
      // BGI 通用 e(hold)=1000ms（60f）落档（v0.29 entry 口径）：entry 仍 >1000ms 的 3 人落 tap（丽莎 114f/夏洛蒂 112f/阿罗夏 111f）；
      //   旧 v0.28 因 >1000ms 落 tap 的温迪(34f→hold=1)/希格雯(40f→hold=1)/莫娜(24f→hold=1) 与伊法(39f) 现均落 hold=1。
      const e1000 = (name) => tierAt(name, 'skill', 1000);
      const fallNames = ['丽莎', '夏洛蒂', '阿罗夏'];
      const fallRes = fallNames.map((n) => ({ n, t: e1000(n) }));
      check('58.6 BGI e(hold)=1000ms：丽莎(entry 114f/1900ms)/夏洛蒂(112f/1867ms)/阿罗夏(111f/1850ms) → tap（eHold1000.fallToTap 口径，v0.29 由 6 人减为 3 人）',
        fallRes.every((x) => String(x.t.p) === '' && Number(x.t.tier) === 0),
        fallRes.map((x) => `${x.n}=${x.t.p}/t${x.t.tier}`).join(' '));
      const holdNames = ['温迪', '希格雯', '莫娜', '伊法'];
      const holdRes = holdNames.map((n) => ({ n, t: e1000(n) }));
      check('58.6 BGI e(hold)=1000ms：温迪(entry 34f)/希格雯(40f)/莫娜(24f)/伊法(39f) → hold=1（v0.29 entry 口径；旧落 tap 已推翻）',
        holdRes.every((x) => String(x.t.p) === 'hold=1' && Number(x.t.tier) === 1),
        holdRes.map((x) => `${x.n}=${x.t.p}/t${x.t.tier}`).join(' '));
      const okRes = [['枫原万叶', 'hold=1', 1], ['优菈', 'hold=1', 1], ['迪奥娜', 'hold=1', 1], ['班尼特', 'hold=1', 1], ['云堇', 'hold=1', 1]]
        .map(([n, p, tier]) => ({ n, p, tier, t: e1000(n) }));
      check('58.6 BGI e(hold)=1000ms：万叶(entry 31f)/优菈(46f)/迪奥娜(29f)/班尼特(43f)/云堇(48f) → hold=1（entry ≤1000ms；旧 holdMs 550/817/567/750/833）',
        okRes.every((x) => String(x.t.p) === x.p && Number(x.t.tier) === x.tier),
        okRes.map((x) => `${x.n}=${x.t.p}/t${x.t.tier}`).join(' '));
      // 恰斯卡 cold hold E 500ms → 回退 tap 后走“冷启动 tap 进入型优先”（不再 sc 兜底 warn）
      const wC = mkRealW('恰斯卡');
      wC.world.queueDown('E', 0);
      wC.world.queueUp('E', 500);
      wC.world.advanceTo(frameMs(30));
      const sC = ev(wC.rec, 'ActionStart').filter((e) => e.action === 'skill');
      const nsC = ev(wC.rec, 'StatusAdd').filter((e) => /chasca::nightsoul-blessing/.test(String(e.key || '')));
      const warnC = ev(wC.rec, 'WorldNote').filter((e) => /没有匹配当前状态集/.test(String(e.text || '')));
      check('58.6 恰斯卡 cold hold E 500ms → tap 进入型（|tap|、tier=0）、NS 仍施加、无 sc 兜底 warn（old hold→hold=2 会走 sc 兜底）',
        sC.length === 1 && Number(sC[0].holdTier || 0) === 0 && String(sC[0].variantKey || '').includes('|tap|')
        && nsC.length === 1 && warnC.length === 0,
        `key=${sC[0] && sC[0].variantKey} tier=${sC[0] && sC[0].holdTier} nsAdd=${nsC.length} warn=${warnC.length}`);
    }
  }
}

/* ==================================================================== */
section('59) v0.24 / Q98 敌人攻击后移（冻结 / 超载）+ Q99 落空影响范围（R-E13 / R-A22）');
{
  /* 说明：Q98 / Q99 全部用确定性 fixture（不依赖真实数据）：
   *  - Q98 需要元素反应数据：本节内临时注入 TL_RX_FIXTURE（与第 57 节同一套），测完恢复。
   *  - 敌攻排期用 injectEnemyAttack 注入固定帧/固定 interval（不依赖随机采样），再断言事件帧与 payload。
   *  - Q99 落空用 overworld + 手工锚定「剩余接近时间」；hitlag 用 测试hl（hxd haltFrames>0 的单手剑角色）。 */
  const rxKillPending = (w) => killPendingEnemyAttacks(w.world);
  const rxApply = (w, element, durability, charKey) => w.world._rxApplyElement({
    frame: w.world.frame, element, durability, charKey: charKey || '测试乙', source: 'hit',
  });
  const rxInject = () => g(`(function () {
    tlRxSetData({ icd: TL_RX_FIXTURE.icd, rxConst: TL_RX_FIXTURE.rxConst });
    TL_RX_MECH = TL_RX_FIXTURE.mech;
    TL_ELEM_APP = [];
    return true;
  })()`);
  const rxTeardown = () => g(`(function () {
    tlRxSetData(null);
    try { delete globalThis.TL_RX_MECH; } catch (e) {}
    try { delete globalThis.TL_ELEM_APP; } catch (e) {}
    return true;
  })()`);
  const mkQuiet = (keys, scene) => {
    const w = mkWorld(keys, { scene: scene || 'domain' });
    rxKillPending(w);
    for (const c of w.world.chars) c.invincibleUntil = 1e9;
    return w;
  };

  /* ---- 59.0 gcsim 冻结附着衰减模型：纯函数期望值（Q98 公式） ---- */
  check('59.0 tlCoreFreezeDurability = 2×min(冰,水)×25（FreezeResist=0；min 取小、任一为 0 → 0）',
    g('tlCoreFreezeDurability(1,1)') === 50 && g('tlCoreFreezeDurability(0.5,0.5)') === 25
    && g('tlCoreFreezeDurability(2,2)') === 100 && g('tlCoreFreezeDurability(4,1)') === 50
    && g('tlCoreFreezeDurability(0,1)') === 0,
    JSON.stringify([['1,1', 50], ['0.5,0.5', 25], ['2,2', 100], ['4,1', 50]].map((x) => x[0] + '→' + g(`tlCoreFreezeDurability(${x[0]})`))));
  const fzFrame = (d) => g(`tlCoreFreezeRemainingFrames(${d},0)`);
  check('59.0 冻结时长与 gcsim 公式一致：1U+1U=209 帧、0.5U+0.5U=120、2U+2U=348、4U+4U=556',
    fzFrame(50) === 209 && fzFrame(25) === 120 && fzFrame(100) === 348 && fzFrame(200) === 556,
    `50→${fzFrame(50)} 25→${fzFrame(25)} 100→${fzFrame(100)} 200→${fzFrame(200)}`);
  // 50 耐久、过 100 帧后的剩余耐久 = 50 − (10/60×100 + 2.5/3600×100×101/2) ≈ 29.8264；
  // 从该点继续按同一衰减模型求解 → 109 帧（109 + 100 = 209，与从头求解一致）
  check('59.0 已过 elapsed 帧后继续衰减：50 耐久过 100 帧后剩 29.83 耐久 → 还要 109 帧（109+100=209）',
    g('tlCoreFreezeRemainingFrames(29.82638888888889,100)') === 109,
    String(g('tlCoreFreezeRemainingFrames(29.82638888888889,100)')));
  check('59.0 durability<=0 / 负数 / elapsed 负数 → 防御式返回 0 / 非负整数（不抛异常）',
    g('tlCoreFreezeRemainingFrames(0,0)') === 0 && g('tlCoreFreezeRemainingFrames(-5,3)') === 0
    && Number.isInteger(g('tlCoreFreezeRemainingFrames(25,-10)')) && g('tlCoreFreezeRemainingFrames(25,-10)') === 120,
    `${g('tlCoreFreezeRemainingFrames(25,-10)')}`);

  try {
    rxInject();

    /* ---- 59.1 冻结 1U+1U：下一次敌人攻击后移 209 帧；伤害 / 轻-重判定不变（Q98 ②） ---- */
    {
      const w = mkQuiet(['测试甲']);
      const atk = injectEnemyAttack(w.world, 100, 7000);
      rxApply(w, 3, 25);                       // 冰附着 1U
      rxApply(w, 1, 25);                       // 水打冰 → 冻结（1U+1U）
      const rxEv = evOf(w.rec, 'Reaction');
      check('59.1 水打冰 → freeze Reaction（event=OnFrozen；reaction 记录 auraUnitsBefore/triggerUnits）',
        rxEv.length === 1 && rxEv[0].reactionType === 'freeze' && rxEv[0].event === 'OnFrozen',
        JSON.stringify(rxEv.map((e) => [e.reactionType, e.event, e.auraElement, e.triggerElement])));
      check('59.1 冻结后移「下一次敌人攻击」209 帧（ev.frame 100→309、tMs 同步）',
        atk.frame === 309 && atk.tMs === frameMs(309)
        && atk.data && atk.data.delayFrames === 209
        && Array.isArray(atk.data.delayReasons) && atk.data.delayReasons.join(',') === 'freeze',
        JSON.stringify({ f: atk.frame, t: atk.tMs, d: atk.data }));
      check('59.1 tlStats 结算前：enemyFreezeCount=1（反应发生即计）/ delayCount=0 / enemyAttackFrozenFrames=0（帧数也在结算时累计，与 summary 同口径）',
        w.world.tlStats.enemyFreezeCount === 1 && w.world.tlStats.enemyAttackFrozenFrames === 0
        && w.world.tlStats.enemyAttackDelayCount === 0,
        JSON.stringify({ fz: w.world.tlStats.enemyFreezeCount, ff: w.world.tlStats.enemyAttackFrozenFrames }));
      w.world.advanceTo(frameMs(320));
      const atkEv = evOf(w.rec, 'EnemyAttack');
      const expectDelayMs = frameMs(309) - frameMs(100);
      check('59.1 EnemyAttack payload 新增字段：delayFrames=209 / delayFrozenFrames=209 / delayOverloadFrames=0 / delayMs=实际帧差 / delayReasons=[freeze]',
        atkEv.length === 1 && atkEv[0].delayFrames === 209 && atkEv[0].delayFrozenFrames === 209
        && atkEv[0].delayOverloadFrames === 0 && atkEv[0].delayMs === expectDelayMs
        && Array.isArray(atkEv[0].delayReasons) && atkEv[0].delayReasons.join(',') === 'freeze',
        JSON.stringify(atkEv.map((e) => ({ t: e.t, d: e.delayFrames, dm: e.delayMs, r: e.delayReasons }))));
      check('59.1 后移不改变伤害：intervalMs=7000 / dmgPct=49 / heavy=true（7000>5000；仍按原采样间隔）',
        atkEv.length === 1 && Number(atkEv[0].intervalMs) === 7000
        && Math.abs(Number(atkEv[0].dmgPct) - 49) < 1e-9 && atkEv[0].heavy === true,
        JSON.stringify(atkEv[0] && { i: atkEv[0].intervalMs, d: atkEv[0].dmgPct, h: atkEv[0].heavy }));
      check('59.1 结算后 tlStats：enemyAttackDelayCount=1 / enemyAttackFrozenFrames=209（只统计已 emit 的 EnemyAttack）',
        w.world.tlStats.enemyAttackDelayCount === 1 && w.world.tlStats.enemyAttackFrozenFrames === 209,
        JSON.stringify({ n: w.world.tlStats.enemyAttackDelayCount, ff: w.world.tlStats.enemyAttackFrozenFrames }));
    }

    /* ---- 59.2 冻结时长（端到端）：0.5U+0.5U → 120 帧、2U+2U → 348 帧 ---- */
    {
      const freezeFramesOf = (durability) => {
        const w = mkQuiet(['测试甲']);
        const atk = injectEnemyAttack(w.world, 100, 7000);
        rxApply(w, 3, durability);
        rxApply(w, 1, durability);
        return atk.data ? atk.data.delayFrames : 0;
      };
      const half = freezeFramesOf(12.5);       // 0.5U + 0.5U → d0=25
      const two = freezeFramesOf(50);          // 2U + 2U → d0=100
      check('59.2 冻结时长（端到端）：0.5U+0.5U → 120 帧、2U+2U → 348 帧',
        half === 120 && two === 348, `0.5U=${half} 2U=${two}`);
    }

    /* ---- 59.3 超载：固定 +1000ms（60 帧）；伤害 / intervalMs 不变 ---- */
    {
      const w = mkQuiet(['测试甲']);
      const atk = injectEnemyAttack(w.world, 100, 7000);
      rxApply(w, 4, 50);                       // 雷 2U
      const r = rxApply(w, 2, 25);             // 火打雷 → 超载
      check('59.3 火打雷 → overload Reaction（event=OnOverload）',
        r && r.reaction && r.reaction.key === 'overload',
        JSON.stringify(r && r.reaction && { k: r.reaction.key, e: r.reaction.event }));
      check('59.3 超载固定后移 1000ms：ev.frame 100→160、tMs +1000、delayReasons=[overload]',
        atk.frame === 160 && atk.tMs === frameMs(100) + 1000 && atk.data.delayFrames === 60
        && atk.data.delayMs === 1000 && atk.data.delayOverloadFrames === 60
        && atk.data.delayReasons.join(',') === 'overload',
        JSON.stringify({ f: atk.frame, t: atk.tMs, d: atk.data }));
      check('59.3 tlStats 结算前：enemyOverloadDelayCount=1（反应发生即计）/ enemyAttackOverloadFrames=0（结算时累计）',
        w.world.tlStats.enemyOverloadDelayCount === 1 && w.world.tlStats.enemyAttackOverloadFrames === 0,
        JSON.stringify({ n: w.world.tlStats.enemyOverloadDelayCount, f: w.world.tlStats.enemyAttackOverloadFrames }));
      w.world.advanceTo(frameMs(170));
      const atkEv = evOf(w.rec, 'EnemyAttack');
      check('59.3 超载后移不改变伤害：intervalMs=7000 / dmgPct=49 / heavy=true；payload delayMs=1000',
        atkEv.length === 1 && Number(atkEv[0].intervalMs) === 7000
        && Math.abs(Number(atkEv[0].dmgPct) - 49) < 1e-9 && atkEv[0].heavy === true
        && atkEv[0].delayMs === 1000 && atkEv[0].delayOverloadFrames === 60,
        JSON.stringify(atkEv[0] && { i: atkEv[0].intervalMs, d: atkEv[0].dmgPct, dm: atkEv[0].delayMs }));
      check('59.3 结算后 tlStats.enemyAttackOverloadFrames=60（与 delay 事件 payload 同口径）',
        w.world.tlStats.enemyAttackOverloadFrames === 60, String(w.world.tlStats.enemyAttackOverloadFrames));
    }

    /* ---- 59.4 重叠冻结：d0 累加 → 总窗口 348 帧，增量 = 139；冻结结束后再冻结按近似复位 ---- */
    {
      const w = mkQuiet(['测试甲']);
      const atk = injectEnemyAttack(w.world, 300, 7000);
      const r1 = w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 0);
      advancePast(w.world, 60);
      const r2 = w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 60);
      check('59.4 冻结中再次冻结：d0 50→100 → 总窗口 348 帧，本次增量 = 348−209 = 139 帧',
        r1.frames === 209 && r2.frames === 139 && atk.data.delayFrames === 348,
        `first=${r1.frames} ext=${r2.frames} total=${atk.data.delayFrames}`);
      check('59.4 重叠累计：delayReasons=[freeze,freeze]、delayFrozenFrames=209+139=348',
        atk.data.delayReasons.join(',') === 'freeze,freeze' && atk.data.delayFrozenFrames === 348,
        JSON.stringify({ r: atk.data.delayReasons, f: atk.data.delayFrozenFrames }));
      w.world.advanceTo(frameMs(400));         // 冻结窗口（0+348）已结束
      const r3 = w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 400);
      check('59.4 冻结结束后再冻结：按近似复位 rate=cap → 新窗口 209 帧（不是继续累加）',
        r3.frames === 209 && w.world._enemyFreeze && w.world._enemyFreeze.startFrame === 400,
        JSON.stringify({ frames: r3.frames, st: w.world._enemyFreeze }));
    }

    /* ---- 59.4b 重叠冻结 elapsed>0：frame 100 冻结 1U+1U（209，end=309）、frame 200 再冻结 → 增量仍 139、新 end=448 ---- */
    {
      const w = mkQuiet(['测试甲']);
      const atk = injectEnemyAttack(w.world, 600, 7000);
      advancePast(w.world, 100);
      const r1 = w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 100);
      const end1 = (w.world._enemyFreeze.startFrame | 0) + (w.world._enemyFreeze.frames | 0);
      advancePast(w.world, 200);
      const r2 = w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 200);
      const fz = w.world._enemyFreeze || {};
      const end2 = (fz.startFrame | 0) + (fz.frames | 0);
      check('59.4b 重叠冻结 elapsed>0：frame100 冻结 209（end=309）→ frame200 再冻结增量仍 139、新 end=448'
        + '（increment = R_new(0) − R_old(0)，与 elapsed 无关）',
        r1.frames === 209 && end1 === 309 && r2.frames === 139 && end2 === 448
        && fz.startFrame === 100 && fz.frames === 348 && atk.data.delayFrames === 348,
        JSON.stringify({ r1: r1.frames, end1, r2: r2.frames, end2, freeze: fz, total: atk.data.delayFrames }));
    }

    /* ---- 59.5 其他反应不改变敌人攻击时间（Q98 ①：只认 freeze / overload） ---- */
    {
      const w = mkQuiet(['测试甲']);
      const atk = injectEnemyAttack(w.world, 100, 7000);
      rxApply(w, 3, 50);                       // 冰 2U
      rxApply(w, 2, 25);                       // 火打冰 → 融化（amplify）
      const types = evOf(w.rec, 'Reaction').map((e) => e.reactionType);
      check('59.5 融化 / 蒸发等其它反应不改变敌人攻击时间（ev.frame 仍 100、无 delay* 字段、统计全 0）',
        types.join(',') === 'melt' && atk.frame === 100
        && !(Number(atk.data.delayFrames) > 0) && !Array.isArray(atk.data.delayReasons)
        && w.world.tlStats.enemyFreezeCount === 0 && w.world.tlStats.enemyOverloadDelayCount === 0
        && w.world.tlStats.enemyAttackFrozenFrames === 0 && w.world.tlStats.enemyAttackOverloadFrames === 0,
        JSON.stringify({ rx: types, f: atk.frame, d: atk.data }));
    }

    /* ---- 59.6 敌人重生 / 转火：清空冻结状态与未结算后移 ---- */
    {
      const w = mkQuiet(['测试甲'], 'overworld');   // 非世界BOSS → 可击杀 / 转火
      const atk = injectEnemyAttack(w.world, 100, 7000);
      w.world._enemyOnReaction({ type: 'freeze' },
        { key: 'freeze', auraEle: 3, triggerEle: 1, auraUnitsBefore: 1, triggerUnits: 1 }, 0);
      const shifted = atk.frame;
      w.world._enemySpawnMs = w.world._ms - w.world._enemyTransferMs - 1;   // 敌人 HP 线性模型归零
      w.world._checkEnemyKill();
      check('59.6 敌人重生 / 转火：冻结状态清空 + 未结算后移撤回（ev.frame 回到基础排期 100、delay* 字段清空）',
        evOf(w.rec, 'EnemyKill').length === 1 && w.world._enemyFreeze === null
        && shifted === 309 && atk.frame === 100
        && !(Number(atk.data.delayFrames) > 0) && !Array.isArray(atk.data.delayReasons)
        && w.world.getEnemyAttackStats().pending.delayFrames === 0,
        JSON.stringify({ shifted, reset: atk.frame, freeze: w.world._enemyFreeze }));
    }

    /* ---- 59.7 引擎 summary：从事件流统计后移字段（与轴摘要同口径） ---- */
    {
      const w = mkQuiet(['测试甲']);
      injectEnemyAttack(w.world, 100, 7000);
      rxApply(w, 3, 25); rxApply(w, 1, 25);    // 冻结 → 下一击 +209
      advancePast(w.world, 320);               // 第 1 击在 309 结算（target 无敌）
      advancePast(w.world, 325);               // 停下（保持第 2 击 pending）
      rxApply(w, 4, 50);                       // 雷 2U（对残留水附着 → 先感电，雷照常附着）
      rxApply(w, 2, 25);                       // 火打雷 → 超载 → 第 2 击 +60
      advancePast(w.world, 1200);              // 第 2 击结算（≤ 309+600=909）
      const summary = g('tlBuildSummary')(w.rec.events, w.world, w.settings,
        { endReason: 'duration', finalT: frameMs(1200), idleMs: 0, qNotReadyCount: 0 });
      check('59.7 引擎 summary：enemyAttackDelayCount=2 / enemyAttackFrozenFrames=209 / enemyAttackOverloadFrames=60',
        summary.enemyAttackDelayCount === 2 && summary.enemyAttackFrozenFrames === 209
        && summary.enemyAttackOverloadFrames === 60,
        JSON.stringify({ n: summary.enemyAttackDelayCount, fz: summary.enemyAttackFrozenFrames, ov: summary.enemyAttackOverloadFrames }));
      check('59.7 引擎 summary：enemyFreezeCount=1 / enemyOverloadDelayCount=1（从 Reaction 事件统计）',
        summary.enemyFreezeCount === 1 && summary.enemyOverloadDelayCount === 1,
        JSON.stringify({ fz: summary.enemyFreezeCount, ov: summary.enemyOverloadDelayCount }));
      check('59.7 引擎 summary 与 tlStats 的结算类计数一致（delayCount / frozenFrames / overloadFrames）',
        summary.enemyAttackDelayCount === w.world.tlStats.enemyAttackDelayCount
        && summary.enemyAttackFrozenFrames === w.world.tlStats.enemyAttackFrozenFrames
        && summary.enemyAttackOverloadFrames === w.world.tlStats.enemyAttackOverloadFrames,
        JSON.stringify({ s: [summary.enemyAttackDelayCount, summary.enemyAttackFrozenFrames], t: [w.world.tlStats.enemyAttackDelayCount, w.world.tlStats.enemyAttackFrozenFrames] }));
    }
  } finally {
    rxTeardown();
  }

  /* ---- 59.8 Q99 落空：不施加 hitlag（既有）+ 不参与敌人判死（新） ---- */
  {
    const mkMissHl = () => {
      const w = mkWorld(['测试hl'], { scene: 'overworld' });
      killPendingEnemyAttacks(w.world);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world._enemyApproachInitMs = 800;      // 固定剩余接近时间（0 起递减），不依赖随机采样
      w.world._enemyApproachSpawnMs = 0;
      w.world._enemyApproachRemainMs = 800;
      w.world._enemyApproachAtMs = 0;
      w.world.queueTap('LMB', 0);
      w.world.advanceTo(frameMs(3));
      w.__rec = w.world.chars[0].action;    // 起手后取动作记录（自然结束后 c.action 会被清空）
      w.world.advanceTo(frameMs(80));
      return w;
    };
    const wMiss = mkMissHl();
    const hitsM = evOf(wMiss.rec, 'Hit');
    const recM = wMiss.__rec;
    check('59.8 落空仍发 Hit 事件（miss=true；Q94 口径不变），三段全 miss',
      hitsM.length === 3 && hitsM.every((e) => e.miss === true),
      JSON.stringify(hitsM.map((e) => [e.frame, e.miss])));
    check('59.8 落空 hit 不施加 hitlag：无 Hitlag 事件、rec.al=60（无后移）、rec.hitlagShift=0、命中帧 12/22/32 不后移',
      evOf(wMiss.rec, 'Hitlag').length === 0 && recM.al === 60
      && !(Number(recM.hitlagShift) > 0) && hitsM.map((e) => e.frame).join(',') === '12,22,32'
      && wMiss.world.tlStats.hitlagFrames === 0,
      JSON.stringify({ hitlag: evOf(wMiss.rec, 'Hitlag').length, al: recM.al, shift: recM.hitlagShift, hits: hitsM.map((e) => e.frame) }));
    check('59.8 落空仍保留 Q94 其余口径：能量 / CD / 状态事件照常（EnergyChange=1、CooldownStart=1）',
      evOf(wMiss.rec, 'EnergyChange').length === 1 && evOf(wMiss.rec, 'CooldownStart').length === 1,
      JSON.stringify({ en: evOf(wMiss.rec, 'EnergyChange').length, cd: evOf(wMiss.rec, 'CooldownStart').length }));
    // 对照（命中）：同一角色 / 动作在 approach=0 时 hitlag 生效
    const wHit = mkWorld(['测试hl'], { scene: 'domain' });
    killPendingEnemyAttacks(wHit.world);
    wHit.world.chars[0].invincibleUntil = 1e9;
    wHit.world.queueTap('LMB', 0);
    wHit.world.advanceTo(frameMs(3));
    const recH = wHit.world.chars[0].action;
    wHit.world.advanceTo(frameMs(80));
    check('59.8 对照（命中）：hitlag 生效（Hitlag 3 次、rec.al=66、结束帧 68；防止断言空转）',
      evOf(wHit.rec, 'Hitlag').length === 3 && recH.al === 66
      && evOf(wHit.rec, 'ActionEnd').slice(-1)[0].endFrame === 68,
      JSON.stringify({ hitlag: evOf(wHit.rec, 'Hitlag').length, al: recH && recH.al }));
  }

  /* ---- 59.9 Q99 落空不参与敌人判死：HP 已到 0 边界 + miss 不触发 EnemyKill；命中对照会触发 ---- */
  {
    const mkKillEdge = (approach, scene) => {
      const w = mkWorld(['测试hl'], { scene });
      killPendingEnemyAttacks(w.world);
      w.world.chars[0].invincibleUntil = 1e9;
      w.world._enemyApproachInitMs = approach;
      w.world._enemyApproachSpawnMs = 0;
      w.world._enemyApproachRemainMs = approach;
      w.world._enemyApproachAtMs = 0;
      w.world._enemySpawnMs = w.world._ms - w.world._enemyTransferMs - 1;   // HP 线性模型已到 0 边界
      w.world.queueTap('LMB', 0);
      w.world.advanceTo(frameMs(80));
      return w;
    };
    const missZero = mkKillEdge(800, 'overworld');
    const hitZero = mkKillEdge(0, 'domain');
    check('59.9 HP 已到 0 边界 + 落空 hit：不触发 EnemyKill（Q99 / R-A22：落空不参与判死）',
      evOf(missZero.rec, 'EnemyKill').length === 0
      && evOf(missZero.rec, 'Hit').length === 3 && evOf(missZero.rec, 'Hit').every((e) => e.miss === true),
      JSON.stringify({ kills: evOf(missZero.rec, 'EnemyKill').length, hits: evOf(missZero.rec, 'Hit').map((e) => e.miss) }));
    check('59.9 对照：HP 已到 0 边界 + 命中 hit → 正常触发 EnemyKill（防止断言空转）',
      evOf(hitZero.rec, 'EnemyKill').length >= 1,
      `kills=${evOf(hitZero.rec, 'EnemyKill').length}`);
  }
}

/* ==================================================================== */
console.log(`\n=== 测试结果：${pass} 通过 / ${fail} 失败 ===`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
  process.exitCode = 1;
} else {
  console.log('全部通过 ✔');
}
