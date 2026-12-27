// 核心逻辑自测：node tools/test_core.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readSources, findSampleJson } from './build.mjs';

const ctx = { console };
vm.createContext(ctx);
const src = readSources({ skipMissing: true })
  .filter(s => ['data_avatars.js', 'data_commands.js', 'cond.js', 'core.js'].includes(s.file))
  .map(s => s.code).join('\n');
vm.runInContext(src, ctx);
const g = (code) => vm.runInContext(code, ctx);

const A = g('({state, AVATARS, parseIndex, makeIndex, computePriority, priorityRange, buildExpression, buildMorePriorities, addAction, changeActionType, parseActionString, buildJson, analyzeImport, applyImport, planRenumber, applyRenumber, validateStrategy, changeActionType, expandPriorities})');

console.log('=== parseIndex 自检 ===');
for (const ix of [1, 9, 1000, 10001, 11111, 90001, 51111, 0, 10, 99999, 100000]) {
  console.log(` ${ix} → ${JSON.stringify(A.parseIndex(ix))}`);
}
for (const p of [[0, 0, 0, 1], [1, 1, 11, 1], [9, 0, 0, 1], [5, 1, 1, 2]]) {
  console.log(` makeIndex(${p}) → ${g('makeIndex')(...p)}`);
}

// 1) 示例策略导入（P6 迁移：默认样例 = examples/编辑测试（仅作示例）.json，72 条动作）
const sample = JSON.parse(fs.readFileSync(findSampleJson(), 'utf8'));
const res = g('analyzeImport')(sample);
console.log('=== 导入分析 ===');
console.log('致命错误:', res.fatal);
console.log('问题数:', res.problems.length);
for (const p of res.problems.slice(0, 20)) console.log('  -', p.kind, p.text);
// 主样例是「编辑测试（仅作示例）」：编号与条件全部合规，导入不需要任何修正
if (sample.actions.length !== 72) throw new Error('示例策略动作数应为 72，实际 ' + sample.actions.length);
if (res.fatal.length) throw new Error('示例策略不应有致命错误：' + res.fatal.join('；'));
if (res.problems.length) throw new Error('示例策略不应有导入问题：' + res.problems.map(p => p.text).join('；'));
g('applyImport')(res);
console.log('导入动作数:', A.state.strategy.actions.length);
if (A.state.strategy.actions.length !== 72) throw new Error('导入动作数应为 72，实际 ' + A.state.strategy.actions.length);
if (A.state.strategy.info.name !== '编辑测试（仅作示例）') throw new Error('导入后策略名不对：' + A.state.strategy.info.name);

// 2) 校验
let v = g('validateStrategy')();
console.log('\n=== 导入后校验 ===');
console.log('错误', v.errors.length, '警告', v.warnings.length);
for (const e of v.errors) console.log('  [错误]', e.text);
for (const w of v.warnings.slice(0, 10)) console.log('  [警告]', w.text);
if (v.errors.length) throw new Error('导入后校验不应有错误：' + v.errors.map(e => e.text).join('；'));

// 3) 编号重排
const plan = g('planRenumber')();
console.log('\n=== 重排方案 ===');
if (plan.error) console.log('  ', plan.error);
else {
  console.log('  变更条数:', plan.changes.length);
  for (const c of plan.changes) console.log(`   ${c.character || '当前角色'} ${c.name}: ${c.from} -> ${c.to}`);
}
// 主样例本来就是按规则编号的，重排不应改任何编号
if (plan.error) throw new Error('重排失败：' + plan.error);
if (plan.changes.length) throw new Error('主样例编号已合规，重排不应有变更：' + JSON.stringify(plan.changes.slice(0, 3)));
const notes = g('applyRenumber')(plan);
console.log('  重写说明:', notes.slice(0, 5));
v = g('validateStrategy')();
console.log('  重排后错误', v.errors.length, '警告', v.warnings.length);
for (const e of v.errors) console.log('  [错误]', e.text);
if (v.errors.length) throw new Error('重排后校验不应有错误：' + v.errors.map(e => e.text).join('；'));

// 4) 导出
const out = g('buildJson')();
console.log('\n=== 导出预览 ===');
console.log(JSON.stringify(out.info, null, 1));
console.log('actions 数:', out.actions.length);
console.log('前 3 条:', JSON.stringify(out.actions.slice(0, 3), null, 1));
const check = g('analyzeImport')(out);
console.log('回读问题:', check.fatal, check.problems.length);
if (out.actions.length !== 72) throw new Error('导出动作数应为 72，实际 ' + out.actions.length);
if (check.fatal.length || check.problems.length) throw new Error('导出回读有问题：' + check.fatal.concat(check.problems.map(p => p.text)).join('；'));
for (const p of check.problems) console.log('  -', p.kind, p.text);

// 5) 新增动作 + 容量上限
g('state').strategy.actions = [];
console.log('\n=== 新建流程 ===');
console.log(g('JSON.stringify(addAction("芙宁娜", 5, {name:"芙宁娜-q", action:"q,wait(0.1),ready"}))'));
console.log(g('JSON.stringify(addAction("芙宁娜", 5, {name:"芙宁娜-q2"}))'));
console.log('index:', g('state').strategy.actions.map(a => a.index));
console.log('切换类型到 1（开盾）:', g('JSON.stringify(changeActionType(state.strategy.actions[1].id, 1))'));
console.log('index/ensureCast:', g('state').strategy.actions.map(a => [a.index, a.ensureCast]));
for (let i = 0; i < 8; i++) g('addAction("芙宁娜", 1, {name:"开盾' + i + '"})');
console.log('开盾类型已放置:', g('state').strategy.actions.filter(a => a.type === 1).length, '条');
console.log('第 10 条（应失败）:', g('JSON.stringify(addAction("芙宁娜", 1, {}))'));

// 6) priority 推导
console.log('\n=== priority 推导 ===');
for (const spec of [
  { type: 0 }, { type: 1 }, { type: 4, element: 3 }, { type: 4, element: 3, character: '芙宁娜' }, { type: 9 }
]) {
  const before = g('computePriority')(spec, 'before', g('state').strategy.actions);
  const after = g('computePriority')(spec, 'after', g('state').strategy.actions);
  if (!before || !after) { console.log(` ${g('scopeLabel')(spec)} → 该段无法定位（元素/角色不匹配）`); continue; }
  console.log(` ${g('scopeLabel')(spec)} → 优先于: ${before.priority}${before.empty ? '(空段，取边界)' : ''} / 次于: ${after.priority}${after.empty ? '(空段，取边界)' : ''}`);
}

// 7) 指令串解析
console.log('\n=== 指令串校验 ===');
for (const s of [
  'q,wait(0.1),ready',
  'attack,e',
  'keydown(w),wait(0.05),keyup(w),click',
  'skill(hold)',
  'walk(s, 0.2)',
  'charge(4.15)',
  'attack(0.01),keypress(e)',
  'wait(0.2)',
  'click(middle),scroll(10)',
  'e|e',
  'round(1),attack',
  'E',
  'attack(0)',
  'moveby(1800,0)',
  'keydown(E)',
  'keydown(lbutton)',
  'aim',
]) {
  const r = g('parseActionString')(s);
  const fs2 = g('firstSwitchInfo')(r.parts);
  console.log(` ${s}\n   错误: ${r.errors.join(' | ') || '无'}\n   首指令切人: ${fs2.canSwitch} ${fs2.reason || ''}`);
}

// 8) 队友条件组装
console.log('\n=== 队友条件组装 ===');
g('state').strategy.actions = [];
g('addAction')('', 9, { name: '兜底', action: 'wait(0.2)' });
g('addAction')('芙宁娜', 4, { name: '芙芙e', action: 'e,wait(0.3)' });
const fa = g('state').strategy.actions[1];
fa.conditionText = 'e-ready';
fa.teammates.include = ['枫原万叶'];
fa.teammates.exclude = ['钟离', '纳西妲'];
fa.teammates.autoExclude = [g('state').strategy.actions[0].id];
g('state').strategy.actions[0].teammates.include = ['玛薇卡'];
fa.morePriorities.push({ id: 'm1', text: 'since>20', priority: 0, cmp: 'before', scope: { type: 5, element: '', character: '' } });
console.log('基础 expression:', g('buildExpression')(fa, g('state').strategy.actions));
console.log('额外条目:', JSON.stringify(g('buildMorePriorities')(fa, g('state').strategy.actions), null, 1));
console.log('索引:', g('state').strategy.actions.map(a => [a.name, a.index, a.type, a.slot]));
v = g('validateStrategy')();
console.log('校验: 错误', v.errors.length, '警告', v.warnings.length);
for (const e of v.errors) console.log('  [错误]', e.text);
for (const w of v.warnings) console.log('  [警告]', w.text);
console.log('导出:', JSON.stringify(g('buildJson')(), null, 1));

// 9) 表达式整体加括号 + 隐式转换检查 + priority 段边界
console.log('\n=== 表达式与隐式转换 ===');
g('state').strategy.actions = [];
g('addAction')('', 9, { name: '兜底', action: 'wait(0.2)' });
g('addAction')('芙宁娜', 4, { name: '芙芙e', action: 'e,wait(0.3)' });
const fa2 = g('state').strategy.actions[1];
fa2.conditionText = 'low-hp || q-ready';
fa2.teammates.include = ['枫原万叶', '纳西妲'];
fa2.teammates.includeOps = ['or'];
console.log('基础+队友（混用与或）:', g('buildExpression')(fa2, g('state').strategy.actions));
fa2.teammates.includeOps = ['and'];
console.log('基础+队友（全部取与）:', g('buildExpression')(fa2, g('state').strategy.actions));
console.log('priority 段边界 type0:', JSON.stringify(g('prioritySpan')({ type: 0 })));
console.log('priority 段边界 type9:', JSON.stringify(g('prioritySpan')({ type: 9 })));
for (const expr of ['count > t', 'low-hp + 1', 'min(low-hp, 3)', 'e-cd < 2', 'since + 1', 'q-ready && low-hp']) {
  const p = g('condParse')(expr, ['兜底', '芙芙e']);
  const conv = p.error ? [] : g('condCollectConversions')(p.ast, ['兜底', '芙芙e']);
  console.log(` ${expr} → ${p.error ? '语法错误：' + p.error : (conv.length ? conv.map(c => c.text + '（' + c.reason + '）').join('；') : '无隐式转换')}`);
}

// 10) 导入时动作类型推定
console.log('\n=== 导入类型推定 ===');
for (const [act, ec] of [['e,wait(0.2)', true], ['e,wait(0.2)', false], ['q,wait(0.1),ready', false], ['attack,charge(1)', false], ['wait(0.2)', false]]) {
  console.log(` ${act}（ensureCast=${ec}）→ 类型 ${g('inferActionType')(act, '', ec)}`);
}

// 11) 时间轴模拟设置默认值 / 归一化（v0.19 口径；v0.31 新默认 + 调试字段锁定）
console.log('\n=== 时间轴设置默认值 / 归一化（v0.31：新默认 + 调试字段锁定） ===');
const norm = (raw) => g('normalizeTlSettings')(raw);
/** 内部解锁通道：仅测试保留“被锁定调试字段”的旧归一化语义（未来恢复锁定后可直接回归） */
const normU = (raw) => g('normalizeTlSettings')(raw, { allowDebugOverrides: true });
const d = norm({});
const TL_DEFAULTS = {
  fightFinishDetect: true,
  fastCheck: true,
  fastCheckParams: '0.4',
  checkTimeMs: 400,
  checkAfterSwitchAvatar: true,
  skipFightEndCheckWhenEnemyVisible: false,
  blockCheckBeforeBattleSeconds: 1,
  checkPaimonEnabled: true,
  checkPaimonMs: 200,
  rotateFind: true,
  rotaryFactor: 12,
  checkBeforeBurst: false,
  isFirstCheck: true,
  checkDelayMs: 400,
  checkDetectMs: 400,
  combatTargeting: true,
  lockLostWaitMs: 500,
  targetingIntervalMs: 50,
  damageNumberMode: 'color',
  // v0.31 发布默认
  ocr: { min: 28, avg: 30, max: 35 },
  ancient: { min: 4, avg: 5, max: 6 },
  lowHpThreshold: 30,
  charHp: 20000,
};
for (const [k, v] of Object.entries(TL_DEFAULTS)) {
  if (JSON.stringify(d[k]) !== JSON.stringify(v)) throw new Error(`默认值不对：${k} 应为 ${JSON.stringify(v)}，实际 ${JSON.stringify(d[k])}`);
}
if (JSON.stringify(d.checkDelayTimes) !== '{"钟离":1400}') throw new Error('checkDelayTimes 默认应为 {钟离:1400}，实际 ' + JSON.stringify(d.checkDelayTimes));
if (!Array.isArray(d.checkNames) || d.checkNames.length) throw new Error('checkNames 默认应为空数组');
if (Object.prototype.hasOwnProperty.call(d, 'checkZhongliDelayMs')) throw new Error('旧字段 checkZhongliDelayMs 不应再出现在归一化结果里');
// 旧存档已有 OCR / 古树检测用时旧值：不覆盖（归一化规则保持；只有缺字段 / 重置才用新默认）
if (JSON.stringify(norm({ ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 } }).ocr) !== '{"min":50,"avg":65,"max":80}') {
  throw new Error('旧存档已有 OCR 旧值不应被新默认覆盖');
}
if (JSON.stringify(norm({ ancient: { min: 50, avg: 55, max: 60 } }).ancient) !== '{"min":50,"avg":55,"max":60}') {
  throw new Error('旧存档已有 ancient 旧值不应被新默认覆盖');
}
if (JSON.stringify(norm({ ocr: {} }).ocr) !== '{"min":28,"avg":30,"max":35}') throw new Error('旧存档 ocr 缺子字段时应补新默认 28/30/35');
if (JSON.stringify(norm({ ancient: {} }).ancient) !== '{"min":4,"avg":5,"max":6}') throw new Error('旧存档 ancient 缺子字段时应补新默认 4/5/6');

// ---- v0.31 调试字段锁定：篡改旧存档里的全部调试字段 → 强制回内置默认值；主设置 / 视图字段保留 ----
const TAMPER = {
  lowHpThreshold: 33, charHp: 123456,
  fightFinishDetect: false, fastCheck: false, fastCheckParams: '2;白术',
  checkAfterSwitchAvatar: false, skipFightEndCheckWhenEnemyVisible: true,
  blockCheckBeforeBattleSeconds: 5, checkPaimonEnabled: false, checkPaimonMs: 999,
  rotateFind: false, rotaryFactor: 13, checkBeforeBurst: true, isFirstCheck: false,
  checkDelayMs: 1250, checkDelayTimes: { 白术: 900 }, checkDetectMs: 50,
  combatTargeting: false, lockLostWaitMs: 2500, damageNumberMode: 'ocr',
  targetingIntervalMs: 200, checkTimeMs: 9000, checkNames: ['白术'],
  ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 },
  ping: { min: 120, avg: 130, max: 140 }, transfer: { min: 5, avg: 6, max: 7 },
  durationSec: 30, seed: 'x', zoom: 2, collapsed: { buff: true },
};
const tampered = norm(TAMPER);
/** 调试锁定的字段 = 默认值表去掉仍可编辑的 ocr / ancient */
const TL_LOCKED = Object.assign({}, TL_DEFAULTS);
delete TL_LOCKED.ocr;
delete TL_LOCKED.ancient;
// v0.43：blockCheckBeforeBattleSeconds 已从 v0.31 调试锁中解出，成为用户可视可编辑设置（0–10 秒，默认 1）→ 不再是锁定字段
delete TL_LOCKED.blockCheckBeforeBattleSeconds;
for (const [k, v] of Object.entries(TL_LOCKED)) {
  if (JSON.stringify(tampered[k]) !== JSON.stringify(v)) throw new Error(`锁定失败：篡改的调试字段 ${k} 应强制回内置默认 ${JSON.stringify(v)}，实际 ${JSON.stringify(tampered[k])}`);
}
// v0.43：解锁的 blockCheckBeforeBattleSeconds 真实保留用户值（默认路径，无 allowDebugOverrides）；其余锁定字段仍回默认
if (tampered.blockCheckBeforeBattleSeconds !== 5) throw new Error(`v0.43 解锁：blockCheckBeforeBattleSeconds 应真实保留用户值 5，实际 ${JSON.stringify(tampered.blockCheckBeforeBattleSeconds)}`);
for (const [inp, want] of [[0, 0], [0.1, 0.1], [0.5, 0.5], [2.5, 2.5], [10, 10], [99.9, 10], [-3, 0]]) {
  const got = norm({ blockCheckBeforeBattleSeconds: inp }).blockCheckBeforeBattleSeconds;
  if (got !== want) throw new Error(`v0.43 解锁：blockCheckBeforeBattleSeconds=${inp} 应归一化为 ${want}，实际 ${JSON.stringify(got)}`);
}
if (norm({ blockCheckBeforeBattleSeconds: 10, fastCheck: false, rotateFind: false }).fastCheck !== true || norm({ blockCheckBeforeBattleSeconds: 10, fastCheck: false }).rotateFind !== true) {
  throw new Error('v0.43 解锁只针对 blockCheckBeforeBattleSeconds：同对象的其它调试字段仍应锁回默认');
}
if (tampered._allowDebugOverrides !== undefined) throw new Error('解锁的 block 不应带内部标记：默认路径 _allowDebugOverrides 必须为空');
if (JSON.stringify(tampered.checkDelayTimes) !== '{"钟离":1400}') throw new Error('锁定失败：checkDelayTimes 应强制回默认 {钟离:1400}');
if (!Array.isArray(tampered.checkNames) || tampered.checkNames.length !== 0) throw new Error('锁定失败：checkNames 应强制回默认空数组');
if (tampered._allowDebugOverrides !== undefined) throw new Error('锁定路径不应带内部解锁标记 _allowDebugOverrides');
// 锁定只作用于调试字段：主设置 / 视图字段的旧值照常保留
if (JSON.stringify(tampered.ocr) !== '{"min":50,"avg":65,"max":80}') throw new Error('锁定误改了主设置 OCR 旧值');
if (JSON.stringify(tampered.ancient) !== '{"min":50,"avg":55,"max":60}') throw new Error('锁定误改了主设置 ancient 旧值');
if (JSON.stringify(tampered.ping) !== '{"min":120,"avg":130,"max":140}') throw new Error('锁定误改了 ping');
if (JSON.stringify(tampered.transfer) !== '{"min":5,"avg":6,"max":7}') throw new Error('锁定误改了 transfer');
if (tampered.durationSec !== 30 || tampered.seed !== 'x' || tampered.zoom !== 2) throw new Error('锁定误改了时长 / seed / 缩放');
if (tampered.collapsed.buff !== true) throw new Error('锁定误改了折叠状态');
// 伪造 `_allowDebugOverrides` 不能绕过 core 归一化（LS_TIMELINE 注入防护）
const injected = norm(Object.assign({}, TAMPER, { _allowDebugOverrides: true }));
if (injected.fastCheck !== true || injected.damageNumberMode !== 'color' || injected._allowDebugOverrides !== undefined) {
  throw new Error('原始对象伪造 _allowDebugOverrides 不应绕过锁定');
}
// 旧本地存档缺字段补新默认；调试字段即使缺 / 被改也回默认
const legacy = norm({ fastCheck: false, rotateFind: false, checkDelayTimes: {}, ping: { min: 120, avg: 130, max: 140 } });
if (legacy.fastCheck !== true || legacy.rotateFind !== true) throw new Error('旧存档里的调试布尔值应被强制锁回内置默认 true');
if (JSON.stringify(legacy.checkDelayTimes) !== '{"钟离":1400}') throw new Error('旧存档显式空 checkDelayTimes 应被强制锁回默认 {钟离:1400}');
if (legacy.ping.min !== 120) throw new Error('旧存档已有主设置 ping 不应被覆盖');
if (legacy.checkPaimonMs !== 200 || legacy.lockLostWaitMs !== 500 || legacy.targetingIntervalMs !== 50) {
  throw new Error('旧存档缺字段时应补新默认值');
}
if (JSON.stringify(legacy.ocr) !== '{"min":28,"avg":30,"max":35}' || JSON.stringify(legacy.ancient) !== '{"min":4,"avg":5,"max":6}') {
  throw new Error('旧存档缺 OCR / ancient 字段时应补 v0.31 新默认');
}

// ---- 内部解锁通道（仅测试）：保留被锁定字段原有的归一化语义，证明相关功能代码未删除 ----
// fastCheckParams 里的数字覆盖 checkTimeMs；没有数字时才用 checkTimeMs
if (normU({ fastCheckParams: '0.25' }).checkTimeMs !== 250) throw new Error('解锁通道：fastCheckParams=0.25 应覆盖 checkTimeMs 为 250');
if (normU({ fastCheckParams: '', checkTimeMs: 250 }).checkTimeMs !== 250) throw new Error('解锁通道：fastCheckParams 没有数字时应使用 checkTimeMs');
if (normU({ fastCheckParams: '钟离;白术' }).checkNames.join(',') !== '钟离,白术') throw new Error('解锁通道：fastCheckParams 里的人名应成为 checkNames');
if (normU({ fastCheckParams: 'x'.repeat(1200) }).fastCheckParams.length !== 1000) throw new Error('解锁通道：fastCheckParams 应截断到 1000');
if (normU({ fastCheckParams: '0.25' })._allowDebugOverrides !== true) throw new Error('解锁通道：应带 _allowDebugOverrides 标记供 tlSimulate 沿用');
// clamp / 枚举 / 互斥 / 旧值保留
const clamped = normU({
  blockCheckBeforeBattleSeconds: 99, rotaryFactor: 99, lockLostWaitMs: -1, targetingIntervalMs: 5,
  damageNumberMode: 'nope', fastCheck: 0, rotateFind: true, skipFightEndCheckWhenEnemyVisible: true,
  checkDelayTimes: { 钟离: '1400.6', 白术: -5, 坏: 'abc' },
  checkZhongliDelayMs: 999, _result: { ok: true },
});
for (const [k, v] of Object.entries({
  blockCheckBeforeBattleSeconds: 10, rotaryFactor: 13, lockLostWaitMs: 0, targetingIntervalMs: 10,
  damageNumberMode: 'color', fastCheck: false,
  skipFightEndCheckWhenEnemyVisible: false, // 旋转寻敌开启 → 强制关闭
})) {
  if (clamped[k] !== v) throw new Error(`解锁通道 clamp / 枚举 / 互斥不对：${k} 应为 ${v}，实际 ${clamped[k]}`);
}
if (clamped.checkZhongliDelayMs !== undefined) throw new Error('旧字段 checkZhongliDelayMs 应被丢弃');
if (clamped._result !== undefined) throw new Error('_ 开头的内存字段（除解锁标记）应被丢弃');
if (JSON.stringify(clamped.checkDelayTimes) !== '{"钟离":1401,"白术":0}') {
  throw new Error('解锁通道：checkDelayTimes 对象应按毫秒取整 / 非负 / 丢弃非法项：' + JSON.stringify(clamped.checkDelayTimes));
}
// 「钟离,1.4;」字符串（秒）→ 毫秒
const textDelay = normU({ checkDelayTimes: '钟离,1.4;白术,0.4' });
if (JSON.stringify(textDelay.checkDelayTimes) !== '{"钟离":1400,"白术":400}') {
  throw new Error('解锁通道：checkDelayTimes 秒文本应 ×1000 转毫秒：' + JSON.stringify(textDelay.checkDelayTimes));
}
// 旋转寻敌关闭时「敌人可见跳过」可保留 true
if (normU({ rotateFind: false, skipFightEndCheckWhenEnemyVisible: true }).skipFightEndCheckWhenEnemyVisible !== true) {
  throw new Error('解锁通道：未开启旋转寻敌时「敌人可见跳过」应保留 true');
}
// combatTargeting：旧存档 null 回退默认 true，false 保留（解锁通道）
if (normU({ combatTargeting: null }).combatTargeting !== true) throw new Error('解锁通道：combatTargeting=null 应回退默认 true');
if (normU({ combatTargeting: false }).combatTargeting !== false) throw new Error('解锁通道：combatTargeting=false 应保留 false');
// 显式关闭调试项的模拟语义由 test_timeline_engine / test_ui 的解锁通道覆盖；默认路径永远锁死
console.log(` 默认值 ${Object.keys(TL_DEFAULTS).length} 项 + 新默认 / 旧值保留 / 旧存档补默认 / ${Object.keys(TL_LOCKED).length + 1} 个调试字段（含 checkDelayTimes）锁定与篡改回默认 / 内部解锁通道旧语义 全部通过`);
