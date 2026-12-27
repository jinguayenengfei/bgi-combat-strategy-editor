// v0.19 默认战斗设置守卫（v0.31 修订，BGI 块口径）：node tools/check_timeline_defaults.mjs
//
// 目的（用户要求）：防止“计划中要求的默认战斗设置悄悄消失/被改回 BGI 源码默认”。
// v0.31 起本脚本**不再读取 docs 文件**（docs 之后会归档）：
//   - 弹窗展示的内嵌常量 TL_DEFAULT_BATTLE_SETTINGS_TEXT（src/js/data_default_settings.js）**只含 §1 的 BGI 战斗设置项块**
//     （两行标记之间原文，逐字）；本脚本校验它只含该块（无标题 / 映射表 / §2.1 / 原因等冗余）、含全部必需设置项行；
//   - §2 映射表 20 个字段与 v0.31 新默认（ocr 28/30/35、ancient 4/5/6）不再要求出现在弹窗常量里，
//     改由本脚本内置的 EXPECTED / EXPECTED_EXTRA 期望表继续校验两处代码默认值与锁定。
// 本脚本检查四处必须一致：
//   1) 内嵌常量 = BGI 战斗设置项原文块（含两行标记）且逐条包含用户要求原文（§1 的 17 行设置项）；不含冗余章节 / 原因词；
//   2) src/js/ui_info.js 的 DESC_TEMPLATE（“一键填写战斗配置设置流程”）仍逐条包含同一份设置；
//   3) src/js/core.js 的 DEFAULT_TL_SETTINGS / normalizeTlSettings({}) 与
//      src/js/timeline_sched.js 的 TL_FALLBACK_SETTINGS / tlNormalizeSettings({}) 与本脚本内嵌的期望表一致
//      （含 v0.31：ocr 28/30/35、ancient 4/5/6）；
//   4) v0.31 调试字段锁定：TL_DEBUG_SETTINGS_LOCKED=true、TL_LOCKED_DEBUG_DEFAULTS 与内置默认一致；
//      向两处归一化传入被篡改的旧调试字段 → 输出仍为内置默认值；旧存档里的 OCR/ancient 旧值不被覆盖；
//      内部 allowDebugOverrides 通道仍保留原有归一化语义（供未来解除锁定后的回归测试）。
// 任一不一致 → 打印差异并以退出码 1 结束。修改默认值时必须同步：BGI 块内原文（如有变）+ 内嵌常量 + 两处代码 + 守卫脚本。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------------- 期望默认值（战斗结束检测 / 视觉识别；与内嵌原文 §2 一一对应） ---------------- */
const EXPECTED = {
  fightFinishDetect: true,                 // 自动检测战斗结束
  fastCheck: true,                         // 更快触发战斗结束检查
  fastCheckParams: '0.4',                  // 更快触发战斗结束检查参数（数字=秒）
  checkTimeMs: 400,                        // 由 fastCheckParams 解析（兼容字段）
  checkAfterSwitchAvatar: true,            // 切人后再执行战斗结束检查
  skipFightEndCheckWhenEnemyVisible: false,// 敌人可见时跳过战斗结束检查
  blockCheckBeforeBattleSeconds: 1,        // 开战后一段时间阻断战斗结束检查（秒）
  checkPaimonEnabled: true,                // 派蒙辅助检测
  checkPaimonMs: 200,                      // 派蒙检测延时（秒 0.2）
  rotateFind: true,                        // 旋转寻找敌人位置
  rotaryFactor: 12,                        // 旋转速度（条最右再左一格）
  checkBeforeBurst: false,                 // Q 前检测（JSON 路径不读取，记录）
  isFirstCheck: true,                      // 尝试面向敌人（JSON 路径不读取，记录）
  checkDelayMs: 400,                       // 检查战斗结束的延时（全局 0.4s）
  checkDelayTimes: { 钟离: 1400 },         // 检查战斗结束的延时（钟离 1.4s）
  checkDetectMs: 400,                      // 按键触发后检查延时（0.4s）
  combatTargeting: true,                   // 战斗中持续索敌
  lockLostWaitMs: 500,                     // 脱锁等待时间（0.5s）
  targetingIntervalMs: 50,                 // 索敌识别间隔（50ms）
  damageNumberMode: 'color',               // 伤害数字识别模式：颜色识别
};
/** v0.31 发布默认（性能检测项 / 调试弹窗里锁定的低血与血量） */
const EXPECTED_EXTRA = {
  ocr: { min: 28, avg: 30, max: 35 },      // OCR识别用时（v0.31 发布默认）
  ancient: { min: 4, avg: 5, max: 6 },     // 古树检测用时（v0.31 发布默认）
  lowHpThreshold: 30,                      // 调试用选项（v0.31 锁定）
  charHp: 20000,                           // 调试用选项（v0.31 锁定）
};
/** v0.43：从 v0.31 调试锁里解出的用户可视可编辑字段（0–10 秒，默认 1 秒；不再是调试项） */
const EXPECTED_UNLOCKED_USER = ['blockCheckBeforeBattleSeconds'];
/** 两处归一化输出里都存在、且 v0.31 起锁定的调试字段（ocr / ancient / blockCheckBeforeBattleSeconds 仍可编辑，不锁定） */
const EXPECTED_LOCKED = (() => {
  const o = Object.assign({}, EXPECTED, { lowHpThreshold: 30, charHp: 20000 });
  for (const k of EXPECTED_UNLOCKED_USER) delete o[k];
  return o;
})();
/** 仅引擎侧输出 / 派生的锁定字段 */
const EXPECTED_ENGINE_ONLY = {
  checkNames: [],
  checkSwitchDelayMs: 50,
};
/** 篡改测试：模拟旧 LS_TIMELINE / 直接传参里被改过的全部调试字段 */
const TAMPER = {
  lowHpThreshold: 33, charHp: 123456,
  fightFinishDetect: false, fastCheck: false, fastCheckParams: '2;白术',
  checkAfterSwitchAvatar: false, skipFightEndCheckWhenEnemyVisible: true,
  blockCheckBeforeBattleSeconds: 5, checkPaimonEnabled: false, checkPaimonMs: 999,
  rotateFind: false, rotaryFactor: 13, checkBeforeBurst: true, isFirstCheck: false,
  checkDelayMs: 1250, checkDelayTimes: { 白术: 900 }, checkDetectMs: 50,
  combatTargeting: false, lockLostWaitMs: 2500, damageNumberMode: 'ocr',
  targetingIntervalMs: 200, checkTimeMs: 9000, checkNames: ['白术'], checkSwitchDelayMs: 999,
};

/** 用户要求原文的关键行（逐条；只做空白归一化后包含匹配，允许文档有标点/空格差异） */
const REQUIRED_LINES = [
  '自动检测战斗结束：开启',
  '更快触发战斗结束检查：开启',
  '更快触发战斗结束检查参数：0.4',
  '切人后再执行战斗结束检查：开启',
  '敌人可见时跳过战斗结束检查：关闭',
  '开战后一段时间阻断战斗结束检查（秒）：1',
  '派蒙辅助检测：开启',
  '派蒙检测延时（秒）: 0.2',
  '旋转寻找敌人位置：开启（旋转速度条拉到最右边，再往左拉一格）',
  'Q 前检测：关闭',
  '尝试面向敌人：开启',
  '检查战斗结束的延时：0.4;钟离,1.4;',
  '按键触发后检查延时：0.4',
  '战斗中持续索敌: 开启',
  '脱锁等待时间(秒)：0.5',
  '伤害数字识别模式：颜色识别',
  '索敌识别间隔（毫秒）：50',
];

/* ---------------- 工具 ---------------- */
const fails = [];
const oks = [];
const fail = (msg) => fails.push(msg);
const ok = (msg) => oks.push(msg);
/** 归一化：去掉所有空白（含全角空格），便于容忍文档排版差异 */
const squash = (s) => String(s === undefined || s === null ? '' : s).replace(/[\s\u3000]+/g, '');
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const eq = (label, actual, want) => {
  if (deepEq(actual, want)) { ok(`${label} = ${JSON.stringify(actual)}`); return true; }
  fail(`${label} = ${JSON.stringify(actual)}，期望 ${JSON.stringify(want)}`);
  return false;
};

/* ---------------- 1) 内嵌原文常量（不读 docs 文件） ---------------- */
const ctx = { console };
vm.createContext(ctx);
const LOAD = ['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js', 'timeline_core.js', 'timeline_sched.js', 'data_default_settings.js'];
const loaded = {};
for (const f of LOAD) {
  const p = path.join(root, 'src', 'js', f);
  try {
    vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: f });
    loaded[f] = true;
  } catch (e) {
    fail(`加载 ${f} 失败（守卫脚本无法核对默认值）：${e && e.message ? e.message : e}`);
  }
}
const g = (code) => vm.runInContext(code, ctx);
const snap = (code) => JSON.parse(JSON.stringify(g(code)));

let embedded = '';
try {
  embedded = g('TL_DEFAULT_BATTLE_SETTINGS_TEXT');
  if (typeof embedded !== 'string' || embedded.length < 250) fail('内嵌 BGI 战斗设置项常量 TL_DEFAULT_BATTLE_SETTINGS_TEXT 缺失或过短（src/js/data_default_settings.js）');
} catch (e) {
  fail('读取内嵌原文常量 TL_DEFAULT_BATTLE_SETTINGS_TEXT 失败：' + (e && e.message ? e.message : e));
}
if (embedded) {
  const embSquash = squash(embedded);
  // v0.31 弹窗修订：常量只能是 §1 代码块内的 BGI 战斗设置项原文（含两行标记），不得夹带文档其它内容
  const BLOCK_START = '----------BGI的战斗设置项开始----------';
  const BLOCK_END = '----------BGI的战斗设置项结束----------';
  if (embedded.startsWith(BLOCK_START) && embedded.endsWith(BLOCK_END)
    && embedded.split(BLOCK_START).length === 2 && embedded.split(BLOCK_END).length === 2) {
    ok(`内嵌常量 = BGI 战斗设置项原文块（以开始标记开头、以结束标记结尾，标记各恰好 1 次；${Buffer.byteLength(embedded, 'utf8')} 字节 / ${embedded.length} 字符）`);
  } else fail(`内嵌常量必须是 BGI 战斗设置项原文块：以「${BLOCK_START}」开头、以「${BLOCK_END}」结尾，两行标记各恰好出现 1 次`);
  for (const [label, needle] of [
    ['分组标题：战斗结束检测相关设置', '战斗结束检测相关设置'],
    ['分组标题：战斗中视觉识别配置', '战斗中视觉识别配置'],
  ]) {
    if (embSquash.includes(squash(needle))) ok(`内嵌 BGI 块包含：${label}`);
    else fail(`内嵌 BGI 块缺少：${label}`);
  }
  // BGI 块内全部必需设置项行（17 行）必须逐条保留
  for (const line of REQUIRED_LINES) {
    if (embSquash.includes(squash(line))) ok(`内嵌 BGI 块包含设置项原文：${line}`);
    else fail(`内嵌 BGI 块缺少用户要求设置项原文行：${line}`);
  }
  // 内嵌常量只允许 BGI 设置项块：不得夹带文档标题 / 映射表 / §2.1 发布默认 / 原因等冗余内容
  const REDUNDANT = [
    '唯一权威口径', 'BGI 设置项 → 编辑器字段映射', '编辑器字段', 'v0.31 发布默认', '2026-12-17',
    'OCR识别用时', '古树检测用时', '默认战斗设置原文', '调整原因', '映射表', '§', 'docs/', '动作轴预览-',
    '查看模拟中采用的战斗设置', '模拟中采用的默认战斗设置', 'TL_DEBUG_SETTINGS_LOCKED',
  ];
  let redundantHit = 0;
  for (const w of REDUNDANT) {
    if (embedded.includes(w)) { redundantHit++; fail(`内嵌常量只应含 BGI 战斗设置项块，不应出现冗余文档内容：${w}`); }
  }
  if (!redundantHit) ok(`内嵌常量仅含 BGI 战斗设置项块：不含文档标题 / 映射表 / v0.31 发布默认 / OCR·古树 / 原因等 ${REDUNDANT.length} 类冗余内容`);
  // 内嵌原文会逐字展示在 UI 弹窗中 → 原文里不得出现变更原因 / 性能背景词（原因只写 README / 报告）
  const REASON_WORDS = ['高配置', '低配置', '高配', '低配', '真机', '实测', '暴露', '极限', '预估', '原因', '校准'];
  let reasonHit = 0;
  for (const w of REASON_WORDS) {
    if (embedded.includes(w)) { reasonHit++; fail(`内嵌 BGI 块（会展示在 UI 弹窗中）不应出现原因 / 性能背景词：${w}`); }
  }
  if (!reasonHit) ok(`内嵌 BGI 块不含原因 / 性能背景词（${REASON_WORDS.join('、')}）；原因只写 README / 报告`);
}

/* ---------------- 2) 信息页 DESC_TEMPLATE 仍包含用户原文 ---------------- */
const INFO = path.join(root, 'src', 'js', 'ui_info.js');
try {
  const infoSquash = squash(fs.readFileSync(INFO, 'utf8'));
  for (const line of REQUIRED_LINES) {
    if (infoSquash.includes(squash(line))) ok(`DESC_TEMPLATE 包含：${line}`);
    else fail(`src/js/ui_info.js 的 DESC_TEMPLATE 缺少用户要求原文行：${line}`);
  }
} catch (e) {
  fail('读取 src/js/ui_info.js 失败：' + (e && e.message ? e.message : e));
}

/* ---------------- 3) 代码默认值 / 归一化与期望表一致 ---------------- */
function checkOne(label, actual, opts) {
  const o = opts || {};
  const table = o.engine ? Object.assign({}, EXPECTED_LOCKED, EXPECTED_ENGINE_ONLY) : EXPECTED_LOCKED;
  for (const key of Object.keys(table)) {
    const want = table[key];
    const has = actual && Object.prototype.hasOwnProperty.call(actual, key);
    if (!has) { fail(`${label}.${key} 缺失（期望 ${JSON.stringify(want)}）`); continue; }
    if (deepEq(actual[key], want)) ok(`${label}.${key} = ${JSON.stringify(actual[key])}`);
    else fail(`${label}.${key} = ${JSON.stringify(actual[key])}，期望 ${JSON.stringify(want)}（见内嵌默认战斗设置原文 §2 / §2.1）`);
  }
  if (!o.engine && actual && Object.prototype.hasOwnProperty.call(actual, 'checkSwitchDelayMs')) {
    fail(`${label} 不应输出引擎专用字段 checkSwitchDelayMs`);
  }
  if (actual && Object.prototype.hasOwnProperty.call(actual, 'checkZhongliDelayMs')) {
    fail(`${label}.checkZhongliDelayMs 应已删除（钟离 1.4s 统一由 checkDelayTimes 默认值表达）`);
  }
  if (actual && Object.prototype.hasOwnProperty.call(actual, '_allowDebugOverrides')) {
    fail(`${label} 不应带内部解锁标记 _allowDebugOverrides`);
  }
}

try {
  checkOne('DEFAULT_TL_SETTINGS', snap('DEFAULT_TL_SETTINGS'));
  checkOne('normalizeTlSettings({})', snap('normalizeTlSettings({})'));
  checkOne('TL_FALLBACK_SETTINGS', snap('TL_FALLBACK_SETTINGS'), { engine: true });
  checkOne('tlNormalizeSettings({})', snap('tlNormalizeSettings({})'), { engine: true });
  // 旋转寻敌步进：用户默认 rotaryFactor=12 → 50 + (-50)/2 = 25ms
  const step12 = g('tlRotaryStepDelayMs')(12);
  const step1 = g('tlRotaryStepDelayMs')(1);
  if (step12 === 25) ok(`tlRotaryStepDelayMs(12) = ${step12}ms（用户默认旋转速度）`);
  else fail(`tlRotaryStepDelayMs(12) = ${step12}ms，期望 25ms（50 + RotaryFactorMapping[12]/2）`);
  if (step1 === 100) ok(`tlRotaryStepDelayMs(1) = ${step1}ms（对照）`);
  else fail(`tlRotaryStepDelayMs(1) = ${step1}ms，期望 100ms`);
  // 更快触发战斗结束检查参数 0.4 → CheckTime 400ms
  const cfg = snap('tlParseCheckConfig({ fastCheckParams: "0.4" })');
  if (cfg.checkTimeMs === 400) ok('fastCheckParams="0.4" 解析为 checkTimeMs=400');
  else fail(`fastCheckParams="0.4" 解析为 checkTimeMs=${cfg.checkTimeMs}，期望 400`);
  // 旧本地存档缺字段时补新默认（OCR/ancient 缺 → 新默认）
  const old = snap('normalizeTlSettings({ ping: { min: 70, avg: 75, max: 80 } })');
  if (old.fastCheck === true && old.rotateFind === true && deepEq(old.ocr, EXPECTED_EXTRA.ocr) && deepEq(old.ancient, EXPECTED_EXTRA.ancient)) {
    ok('旧存档缺字段 → 补新默认（含 OCR 28/30/35、古树 4/5/6）');
  } else fail('旧存档缺字段没有补新默认（fastCheck/rotateFind/ocr/ancient 应分别为 true/true/28-30-35/4-5-6）');
  // 旧存档已有 OCR/ancient 旧值：不覆盖（归一化规则保持）
  for (const [label, code] of [
    ['core', 'normalizeTlSettings({ ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 } })'],
    ['sched', 'tlNormalizeSettings({ ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 } })'],
  ]) {
    const keep = snap(code);
    if (deepEq(keep.ocr, { min: 50, avg: 65, max: 80 }) && deepEq(keep.ancient, { min: 50, avg: 55, max: 60 })) {
      ok(`${label}：旧存档已有 OCR/ancient 旧值不被覆盖`);
    } else fail(`${label}：旧存档已有 OCR/ancient 旧值被覆盖了：${JSON.stringify({ ocr: keep.ocr, ancient: keep.ancient })}`);
  }
} catch (e) {
  fail('核对代码默认值异常：' + (e && e.message ? e.message : e));
}

/* ---------------- 4) v0.31 调试字段锁定 ---------------- */
try {
  if (g('TL_DEBUG_SETTINGS_LOCKED') === true) ok('TL_DEBUG_SETTINGS_LOCKED = true（调试字段锁定开启）');
  else fail('TL_DEBUG_SETTINGS_LOCKED 应为 true（v0.31 调试字段锁定开启）');
  const lockedDefs = snap('TL_LOCKED_DEBUG_DEFAULTS');
  const wantLocked = Object.assign({}, EXPECTED_LOCKED, EXPECTED_ENGINE_ONLY);
  for (const key of Object.keys(wantLocked)) {
    if (deepEq(lockedDefs[key], wantLocked[key])) ok(`TL_LOCKED_DEBUG_DEFAULTS.${key} = ${JSON.stringify(lockedDefs[key])}`);
    else fail(`TL_LOCKED_DEBUG_DEFAULTS.${key} = ${JSON.stringify(lockedDefs[key])}，期望 ${JSON.stringify(wantLocked[key])}`);
  }
  for (const key of Object.keys(lockedDefs)) {
    if (!Object.prototype.hasOwnProperty.call(wantLocked, key)) fail(`TL_LOCKED_DEBUG_DEFAULTS 含未知字段：${key}`);
  }
  // 4.1 篡改旧调试字段 → 两处归一化都强制回内置默认（保留 OCR 等主设置的用户值）
  const tamperJson = JSON.stringify(TAMPER);
  const tamperCore = snap(`normalizeTlSettings(Object.assign({}, ${tamperJson}, { ocr: { min: 50, avg: 65, max: 80 }, seed: 'x' }))`);
  const tamperSched = snap(`tlNormalizeSettings(Object.assign({}, ${tamperJson}, { ocr: { min: 50, avg: 65, max: 80 }, seed: 'x' }))`);
  for (const [label, actual, engine] of [['normalizeTlSettings(篡改调试字段)', tamperCore, false], ['tlNormalizeSettings(篡改调试字段)', tamperSched, true]]) {
    const table = engine ? Object.assign({}, EXPECTED_LOCKED, EXPECTED_ENGINE_ONLY) : EXPECTED_LOCKED;
    let bad = 0;
    for (const key of Object.keys(table)) {
      if (!deepEq(actual[key], table[key])) { bad++; fail(`${label}.${key} 未锁回内置默认：实际 ${JSON.stringify(actual[key])}，期望 ${JSON.stringify(table[key])}`); }
    }
    if (bad === 0) ok(`${label}：${Object.keys(table).length} 个调试字段全部强制回内置默认`);
    if (actual.seed !== 'x') fail(`${label}：非调试字段 seed 应保留（实际 ${JSON.stringify(actual.seed)}）`);
    if (actual._allowDebugOverrides !== undefined) fail(`${label}：锁定路径不应带 _allowDebugOverrides 标记`);
  }
  if (deepEq(tamperCore.ocr, { min: 50, avg: 65, max: 80 }) && deepEq(tamperSched.ocr, { min: 50, avg: 65, max: 80 })) {
    ok('锁定只作用于调试字段：主设置 OCR 的旧存档值仍保留');
  } else fail('锁定时误改了主设置 OCR 的旧存档值');
  // 4.1b v0.43：blockCheckBeforeBattleSeconds 已解锁为用户可视可编辑设置（0–10 秒，默认 1）：不再锁回 1，输入真实保留并钳制
  if (tamperCore.blockCheckBeforeBattleSeconds === 5 && tamperSched.blockCheckBeforeBattleSeconds === 5) {
    ok('v0.43 解锁：blockCheckBeforeBattleSeconds 用户值 5 在两处归一化都真实保留（不再锁回 1）');
  } else fail(`v0.43 解锁：blockCheckBeforeBattleSeconds 未保留用户值：core=${JSON.stringify(tamperCore.blockCheckBeforeBattleSeconds)} sched=${JSON.stringify(tamperSched.blockCheckBeforeBattleSeconds)}`);
  {
    const cases = [[0, 0], [0.5, 0.5], [1, 1], [2.5, 2.5], [10, 10], [99, 10], [-1, 0], [10.01, 10]];
    let bad = [];
    for (const [inp, want] of cases) {
      const c = snap(`normalizeTlSettings({ blockCheckBeforeBattleSeconds: ${inp} })`);
      const s = snap(`tlNormalizeSettings({ blockCheckBeforeBattleSeconds: ${inp} })`);
      if (c.blockCheckBeforeBattleSeconds !== want || s.blockCheckBeforeBattleSeconds !== want) bad.push(`${inp}→core:${c.blockCheckBeforeBattleSeconds}/sched:${s.blockCheckBeforeBattleSeconds}(期望${want})`);
    }
    if (bad.length === 0) ok('v0.43 解锁：blockCheckBeforeBattleSeconds 两处归一化保留 0/0.5/1/2.5/10 并钳制 99→10、-1→0、10.01→10');
    else fail('v0.43 解锁：blockCheckBeforeBattleSeconds 归一化/钳制不符：' + bad.join('；'));
    // 解锁不影响其他锁定字段：只改 block 不改调试锁总分表
    const one = snap(`normalizeTlSettings({ blockCheckBeforeBattleSeconds: 10, fastCheck: false, rotateFind: false })`);
    if (one.blockCheckBeforeBattleSeconds === 10 && one.fastCheck === true && one.rotateFind === true) {
      ok('v0.43 解锁只针对 blockCheckBeforeBattleSeconds：同对象里的 fastCheck/rotateFind 仍被锁回内置默认');
    } else fail('v0.43 解锁误放开其它锁定字段：' + JSON.stringify({ b: one.blockCheckBeforeBattleSeconds, f: one.fastCheck, r: one.rotateFind }));
  }
  // 4.2 旧 LS 里缺字段 → 补新默认；已有旧 OCR 保留；调试字段即使缺/被改也回默认
  const lsCore = snap(`normalizeTlSettings(Object.assign({}, ${tamperJson}, { ocr: { min: 50, avg: 65, max: 80 } }))`);
  if (deepEq(lsCore.ocr, { min: 50, avg: 65, max: 80 }) && deepEq(lsCore.ancient, EXPECTED_EXTRA.ancient)) {
    ok('旧 LS：已有 OCR 旧值保留、缺 ancient 补新默认 4/5/6');
  } else fail('旧 LS 缺字段补默认不对：' + JSON.stringify({ ocr: lsCore.ocr, ancient: lsCore.ancient }));
  // 4.3 内部 allowDebugOverrides 通道：保留原有归一化语义（未来解除锁定的回归能力）
  const unlockCore = snap(`normalizeTlSettings(${tamperJson}, { allowDebugOverrides: true })`);
  const unlockSched = snap(`tlNormalizeSettings(${tamperJson}, { allowDebugOverrides: true })`);
  for (const [label, u] of [['normalizeTlSettings(allowDebugOverrides)', unlockCore], ['tlNormalizeSettings(allowDebugOverrides)', unlockSched]]) {
    if (u.lowHpThreshold === 33 && u.charHp === 123456 && u.fastCheck === false && u.rotateFind === false
      && u.damageNumberMode === 'ocr' && u.checkPaimonMs === 999 && u.rotaryFactor === 13
      && u.fastCheckParams === '2;白术' && u.checkTimeMs === 2000 && deepEq(u.checkNames, ['白术'])
      && deepEq(u.checkDelayTimes, { 白术: 900 })
      && (label.startsWith('normalizeTlSettings') ? u.checkSwitchDelayMs === undefined : u.checkSwitchDelayMs === 999)
      && u._allowDebugOverrides === true) {
      ok(`${label}：内部解锁通道仍保留旧归一化语义（未来恢复锁定后可回归）`);
    } else fail(`${label}：内部解锁通道的旧归一化语义丢失：${JSON.stringify({ fastCheck: u.fastCheck, dmg: u.damageNumberMode, ct: u.checkTimeMs, names: u.checkNames, sw: u.checkSwitchDelayMs, marker: u._allowDebugOverrides })}`);
  }
  // 4.4 标记随设置对象传给 tlSimulate 的再次归一化时仍保持解锁（测试夹具链路）
  const roundTrip = snap(`tlNormalizeSettings(normalizeTlSettings(${tamperJson}, { allowDebugOverrides: true }))`);
  if (roundTrip.fastCheck === false && roundTrip.damageNumberMode === 'ocr' && roundTrip._allowDebugOverrides === true) {
    ok('解锁标记随设置对象传递：tlSimulate 再次归一化时不丢失测试覆盖值');
  } else fail('解锁标记未随设置对象传递（测试夹具会失去调试覆盖能力）');
  // 4.5 未解锁的原始对象里伪造 `_allowDebugOverrides` 不能绕过 core 归一化（LS_TIMELINE 注入防护）
  const injected = snap(`normalizeTlSettings(Object.assign({}, ${tamperJson}, { _allowDebugOverrides: true }))`);
  if (injected.fastCheck === true && injected.damageNumberMode === 'color' && injected._allowDebugOverrides === undefined) {
    ok('LS 原始对象伪造 _allowDebugOverrides 不能绕过锁定（core 归一化丢弃 _ 字段并强制回默认）');
  } else fail('LS 原始对象伪造 _allowDebugOverrides 绕过了锁定：' + JSON.stringify({ fastCheck: injected.fastCheck, dmg: injected.damageNumberMode, marker: injected._allowDebugOverrides }));
} catch (e) {
  fail('核对调试字段锁定异常：' + (e && e.message ? e.message : e));
}

/* ---------------- 输出 ---------------- */
console.log('=== v0.31 默认战斗设置守卫（含调试字段锁定） ===');
if (fails.length) {
  for (const f of fails) console.log('  ✘ ' + f);
  console.log(`\n失败 ${fails.length} 项；口径见内嵌默认战斗设置原文（修改默认值必须同步：内嵌原文常量 + 两处代码 + 本脚本）`);
  process.exit(1);
}
console.log(`  通过 ${oks.length} 项：内嵌 BGI 块（标记/17 行原文/无冗余/无原因词） / DESC_TEMPLATE / core 默认值+归一化 / 引擎兜底默认值+归一化 / 旋转步进 / CheckTime 解析 / 旧存档补默认+旧值保留 / 调试字段锁定+篡改回默认+内部解锁通道`);
console.log('全部通过 ✔');
