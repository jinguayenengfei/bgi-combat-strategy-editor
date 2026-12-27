// 动作轴预览：整机测试（数据 + 引擎 + 调度 + 轴聚合），Node 直接跑
// 运行：node tools/test_timeline.mjs
//
// 覆盖：
//   1) 数据集成：编辑器角色表 ↔ TL_CHARS / TL_NO_TIMELINE 的覆盖关系
//   2) 真实策略 4 人队（火芙万茜）跑 tlSimulate → 事件 / 摘要 / 确定性 / 性能
//   3) 单人策略 + 补 3 名队友（龙王单人）→ 特殊 charge 与单角色轴
//   4) tlBuildAxes：rows 结构、命名中文、禁止英文 status key、截断阈值
//   5) condEval 的 14 个函数与边界（since / count / last-exec 从未执行 / 隐式转换）
//   6) 无命中空转、ensureCast、队伍校验、旅行者解析、元素共鸣诊断
//   7) D1 指令轴：char 字段 / 配对键 / 决策段（B）
//   8) 受击 / 护盾 / 霸体 / 死亡（D3 / Q37：虚拟受击段、判定标记、被击败段）
//   9) 增益轴去重兜底（D7 / R-H11）
//  10) 摘要新字段 / 护盾时间覆盖率 / Q36 值域 / D4 首次攻击
//  10b) v0.24 / Q98：冻结 / 超载后移敌人攻击的轴摘要字段 + 受击段 / 免伤标记 tooltip 后移行
//  11) CD 轴消费 CooldownReset（D8/R-H4）+ 真实 E 释放=CD 回归
//  12) P3P4 复核：T15 C1–C6 按命座过滤 / T18 刷新不重叠 / T19 ×N 同效果口径 / T11 多段 CD 合并
//      + sched 侧 T6（ER=0）/ T24（世界BOSS 不击杀、诊断）
//  13) Q77：动作轴 tooltip 去掉 BGI 侧 index / priority / 触发条件等，改显示游戏侧按键接收帧
//      （ActionStart.pressFrame/releaseFrame：tap / hold / buffered / 未知 / 换人）
//  14) P2/P4 检测状态机（历史设计文档 §5.3）：check 指令检测成本分项 / FastCheck 主循环触发 /
//      CheckNames + DelayTimes（钟离 1.4s）/ CheckAfterSwitchAvatar 50ms / 秘境禁用 /
//      敌人可见跳过上限 5 / 旋转寻敌 Seek（found/null、指令轴 rotate 决策、摘要）/
//      世界BOSS 伤害数字可见性（WorldBossTarget 接近/转视角事件）/ dropRate 0–500% 与设置互斥
//  14.10 Q67/R-E12：世界BOSS 脱锁旋转近似（N≈2.56s/圈、7N/8≈2.24s 后恢复看见、命中优先取消旋转、
//      零长度 Decision 不进指令轴、真实《火芙万茜》worldboss 60s 冒烟）
//  15) P1 指令入口（R-A2–A5 / R-A9）：jump / dash / keydown / keyup / keypress / mousedown 能到达引擎；
//      VK→X / VK→Space / VK→Shift / VK→W 映射；X=Drop（落地）/ 窗口内 jump=滑翔 /
//      mousedown=空中 LMB；keydown(W)+keydown(Shift) → 持续冲刺（Sprint start/end）
//  16) D13/Q45：爱可菲 e,e,e 真实数据 —— E 的 CD 内只释放 1 次 ActionStart(skill)/CooldownStart(E)（R-H13）
//  17) D14/Q43：步行段第 2 段八方向中文；持续冲刺独立动作段（含方向/体力/结束原因/截断收尾）（R-N5）
//  18) D15/Q44：切人决策事件 switchFrom/switchTo + 上场/下场两个角色指令轴同时显示（R-N6）
//  19) D16/Q46：动作轴一致性（所有 ActionStart 都在前台、换人同帧无新动作、动作不跨换人完成、
//      同角色不双动作）；真实《火芙万茜》《龙王单人》+ “连打→切人”合成策略（R-H15）
//  20) v0.12/Q49–Q51：段 frames / 起止帧 tooltip（三类轴、truncated 标注）/ 动作段 hitmark 归属
//      （取消帧末帧、投射物用 snapshot 发射帧、动作结束后在途命中、无 actionId 回退、虚拟段不挂）
//      + Q77：指令轴（含决策段）帧号改 floor 口径（1.275s → 第 76 帧；结束帧 = 覆盖的最后一帧），动作/增益/CD 保持 round
//  21) v0.13/Q55/R-B2：增益轴过滤 offAxis（offAxis StatusAdd 不出段、其 StatusRemove 不产生孤立段、
//      T18 刷新/×N/去重不受影响；真实数据 offAxis 统计 + 引擎照常施加 + 同类别只显示主要效果）
//  23) v0.15/Q57：增益轴效果自身 hitmark（TL_FXHITS）—— status_start 周期扩展 / 段截断丢弃 /
//      trigger_action_start 按动作起点（多次触发）/ single 不扩展 / i 与观测不符的准周期按观测步长续推 /
//      每段 300 条上限 / 多条目叠加 / 近似去重 + 诊断 / 无数据键无副作用 / summary 计数 / 真实《火芙万茜》冒烟 /
//      上下文没有 TL_FXHITS 时防御（v0.21：不再对不规则多模式逐 tick 做等差扩展，避免 1 帧密集伪 tick）
//  27) R-A2 扩展：真实策略「E 后连点攻击键」→ 动作轴出现下落攻击段（万叶 air=0 真暴露判据；
//      window/plunge/land 事件 + E 被下落取消 + 动作轴 P 段 / frames / tooltip）
//  28) Wave2 遗留（P5 / 契约 §9 #15）：同一类别多实例增益按时间重叠拆多行（sub-lane）——
//      重叠 2 段→2 行 / 不重叠仍 1 行 / 3 段重叠→3 行 / catCont 续行标记 / 行内不重叠 / 段数守恒 /
//      续行行标签“↳ 增益·类别”无折叠按钮 / 效果命中摘要不因拆行变化 / 真实那维莱特 5 召唤物多行堆叠
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readSources, workspaceRoot } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const strategyDir = path.join(workspaceRoot, '一些早期的JSON战斗策略');
// P6 迁移：示例策略优先读工作区里的 examples/ 副本，找不到再回退到上级目录（历史样例仍可跑）
const examplesDir = path.join(root, 'examples');

/* ---------------- 极简断言器（与其它测试文件风格一致） ---------------- */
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
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

/* ---------------- 加载全部源码（浏览器里的全局脚本，用 vm 模拟同一个全局环境） ---------------- */
const ctx = { console };
vm.createContext(ctx);
const src = readSources().map((s) => s.code).join('\n\n');
vm.runInContext(src, ctx, { filename: 'timeline_all.js' });
const g = (code) => vm.runInContext(code, ctx);
const API = g(`({
  tlSimulate, tlBuildAxes, tlPickLabelSegs, condParse, condEval,
  normalizeTlSettings, tlNormalizeSettings, createAction, expandPriorities, tlBuildRoster,
  TL_CHARS, TL_NO_TIMELINE, TL_STATUSES, TL_STATUS_KEYS, TL_TRAVELER, TL_ACTIONS, TL_CONS,
  TL_AXIS_BUFF_CATS, AVATARS, DEFAULT_TL_SETTINGS, TL_META, TLWorld, TLRecorder,
})`);
const {
  tlSimulate, tlBuildAxes, tlPickLabelSegs, condParse, condEval, tlNormalizeSettings, tlBuildRoster,
  TL_CHARS, TL_NO_TIMELINE, TL_STATUSES, TL_STATUS_KEYS, TL_AXIS_BUFF_CATS, AVATARS,
} = API;

/* ---------------- 测试辅助 ---------------- */
const readStrategy = (name) => {
  const cands = [path.join(examplesDir, name), path.join(strategyDir, name), path.join(root, name)];
  const p = cands.find((c) => fs.existsSync(c)) || cands[0];
  assert(fs.existsSync(p), `找不到示例策略：${p}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
};
/* 单测钉住旧回归口径（v0.19 默认值变更不重写既有非检测类断言）：
 * 产品默认值由 内置默认战斗设置 决定（§14.9 默认值全表 + 显式传新值的检测小节覆盖）；
 * 既有时间线断言（动作间 101~103ms、无命中、E/Q 精度等）在**旧口径**下标定，这里显式钉住检测/索敌设置。
 * 注意 fastCheckParams:'' 也要钉住：新默认 '0.4' 会把显式 checkTimeMs 覆盖成 400ms（源码参数串优先），
 * 而既有小节用 checkTimeMs:5000 / 1 来构造“仅人名触发 / 每轮触发”。 */
const LEGACY_PIN_SETTINGS = {
  fightFinishDetect: true,
  fastCheck: false,
  fastCheckParams: '',
  checkAfterSwitchAvatar: false,
  rotateFind: false,
  skipFightEndCheckWhenEnemyVisible: false,
  blockCheckBeforeBattleSeconds: 0,
  // 旧默认 checkPaimonEnabled=true（v0.18 就是 true），既有检测成本断言（655/855 两分支）按它标定 → 钉住 true
  checkPaimonEnabled: true,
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
/* v0.31：调试字段在默认路径已锁定；本文件的既有时间线断言仍按旧回归口径标定，
 * 故显式走内部解锁通道（allowDebugOverrides，仅测试用；输出带 `_allowDebugOverrides` 标记，tlSimulate 会沿用）。
 * 默认值 / 锁定 / 旧存档语义由 §14.9 与 tools/test_v031_ui_settings.mjs 覆盖。 */
const baseSettings = () => API.normalizeTlSettings(Object.assign({}, LEGACY_PIN_SETTINGS, {
  durationSec: 120, seed: 12345,
  ping: { min: 80, avg: 80, max: 80 },
  ocr: { min: 65, avg: 65, max: 65 },
  ancient: { min: 55, avg: 55, max: 55 },
}), { allowDebugOverrides: true });
const simulate = (strategy, team, over) => tlSimulate({
  strategy, team, settings: Object.assign(baseSettings(), over || {}),
});
const countEvents = (events, type, pred) => events.filter((e) => e.type === type && (!pred || pred(e))).length;
const evsOf = (events, type, pred) => events.filter((e) => e.type === type && (!pred || pred(e)));
const allTextOfSeg = (seg) => {
  const t = (seg.tooltip && seg.tooltip.title ? seg.tooltip.title : '') + '\n'
    + ((seg.tooltip && seg.tooltip.lines) ? seg.tooltip.lines.join('\n') : '') + '\n'
    + (Array.isArray(seg.labelSegs) ? seg.labelSegs.join('\n') : '');
  return t;
};

/* 英文 status key 检查用：只挑“看名字就像 gcsim key”的（含 ASCII 字母，长度 > 3） */
const ASCII_STATUS_KEYS = TL_STATUS_KEYS.filter((k) => /^[a-z][a-z0-9_:.-]{3,}$/i.test(String(k)));

/** E 起手 ↔ E CD 配对（D8/R-H12）：每个 ActionStart(skill) 应在起手后 1s 内出现 CooldownStart(E)；
 *  合法例外 = 起手后在 CD 生效前被受击打断（R-H4：_endAction('interrupt') 会作废未触发的 cooldown 事件）。 */
const eSkillCdPairs = (events) => {
  const starts = evsOf(events, 'ActionStart', (e) => e.action === 'skill');
  const cds = evsOf(events, 'CooldownStart', (e) => e.skill === 'E');
  const ends = evsOf(events, 'ActionEnd');
  const paired = [];
  const missing = [];
  for (const st of starts) {
    const cd = cds.find((c) => String(c.char) === String(st.char) && c.t >= st.t && c.t <= st.t + 1000);
    if (cd) { paired.push({ st, cd }); continue; }
    const end = ends.find((en) => (st.actionId !== undefined && en.actionId === st.actionId))
      || ends.find((en) => String(en.char) === String(st.char) && en.t > st.t && en.t <= st.t + 1000);
    missing.push({ st, end });
  }
  return { starts, cds, paired, missing };
};
/** v0.37：真实策略末帧也可能起手一个 E；其 ActionStart 合法但 CD 起手延迟/动作 End 都落在模拟结束后。
 *  仅允许“无 End 且从起手到模拟结束不足 1s CD 配对窗”的尾帧未决；仍必须无 CD，不能是 CD 中重按。 */
const eMissingLegitimate = (m, durationMs) => {
  if (m.end && String(m.end.reason) === 'interrupt') return true;
  return !m.end && m.st && Number(m.st.t) < Number(durationMs) && Number(m.st.t) + 1000 > Number(durationMs);
};

/* ==================================================================== */
section('1) 数据集成：角色表 ↔ 时序数据覆盖');
{
  const editable = AVATARS.filter((a) => !a.virtual).map((a) => a.name);
  const noTl = new Set(TL_NO_TIMELINE);
  const missing = editable.filter((n) => n !== '旅行者' && !TL_CHARS[n] && !noTl.has(n));
  check('每个编辑器角色要么有 TL_CHARS，要么在 TL_NO_TIMELINE', missing.length === 0, missing.length ? '缺：' + missing.join('、') : '');
  const overlap = TL_NO_TIMELINE.filter((n) => !!TL_CHARS[n]);
  check('TL_NO_TIMELINE 与 TL_CHARS 不重叠', overlap.length === 0, overlap.join('、'));
  const travelerKeys = Object.keys(TL_CHARS).filter((k) => /^旅行者（/.test(k));
  check('旅行者提供 7 个元素隐藏条目', travelerKeys.length === 7, travelerKeys.join('、'));
  check('TL_CHARS 条目都是编辑器标准名（旅行者隐藏条目除外）', Object.keys(TL_CHARS).every((k) => /^旅行者（/.test(k) || editable.includes(k)), '');
  const first = Object.values(TL_CHARS).find((c) => c && Array.isArray(c.actions) && c.actions.length);
  check('TL_CHARS 的动作下标能指向 TL_ACTIONS', !!first && Number.isInteger(first.actions[0]), first ? `样本 ${first.n}` : '');
}

/* ==================================================================== */
section('2) 真实策略：火芙万茜（4 人队）');
const FIRE_TEAM = ['茜特菈莉', '玛薇卡', '芙宁娜', '枫原万叶'];
const fireStrategy = readStrategy('火芙万茜.json');
const t0 = Date.now();
const fire = simulate(fireStrategy, FIRE_TEAM);
const fireWall = Date.now() - t0;
let fireAxes = null;
{
  check('ok=true（模拟成功）', fire.ok === true, fire.error || '');
  check('队伍 4 人、顺序 = 1–4 号位', fire.chars.length === 4 && fire.chars.map((c) => c.name).join(',') === FIRE_TEAM.join(','), fire.chars.map((c) => c.name).join(','));
  check('事件流非空且按时间升序', fire.events.length > 0 && fire.events.every((e, i) => i === 0 || e.t >= fire.events[i - 1].t), `事件 ${fire.events.length}`);
  const actionStarts = evsOf(fire.events, 'ActionStart');
  const commandStarts = evsOf(fire.events, 'CommandStart');
  const eCount = countEvents(fire.events, 'ActionStart', (e) => e.action === 'skill');
  const qCount = countEvents(fire.events, 'ActionStart', (e) => e.action === 'burst');
  check('有动作（ActionStart）', actionStarts.length > 0, `动作 ${actionStarts.length}`);
  check('有指令（CommandStart）', commandStarts.length > 0, `指令 ${commandStarts.length}`);
  check('至少释放过 1 次 E', eCount > 0, `E ${eCount}`);
  check('至少释放过 1 次 Q', qCount > 0, `Q ${qCount}`);
  check('有命中事件', countEvents(fire.events, 'Hit') > 0, `命中 ${countEvents(fire.events, 'Hit')}`);
  check('发生了切人', countEvents(fire.events, 'SwitchEnd') > 0, `切人 ${countEvents(fire.events, 'SwitchEnd')}`);
  check('check 指令触发了战斗结束检测', countEvents(fire.events, 'BattleEndCheck') > 0, `检测 ${countEvents(fire.events, 'BattleEndCheck')}`);
  check('summary 与事件计数一致', fire.summary.actionCount === actionStarts.length && fire.summary.commandCount === commandStarts.length && fire.summary.eCount === eCount && fire.summary.qCount === qCount,
    `动作 ${fire.summary.actionCount}/${actionStarts.length} 指令 ${fire.summary.commandCount}/${commandStarts.length} E ${fire.summary.eCount}/${eCount} Q ${fire.summary.qCount}/${qCount}`);
  check('durationMs 在 (0, 120000] 内', fire.durationMs > 0 && fire.durationMs <= 120000, `${fire.durationMs}ms`);
  check('120s 模拟墙钟 < 1500ms', fireWall < 1500, `${fireWall}ms`);
  check('seed 可复现（同一输入两次结果一致）', (() => {
    const again = simulate(fireStrategy, FIRE_TEAM);
    return again.events.length === fire.events.length && again.durationMs === fire.durationMs && again.seed === fire.seed;
  })(), '');

  fireAxes = tlBuildAxes(fire.events, { chars: fire.chars, durationMs: fire.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('tlBuildAxes 返回 rows', Array.isArray(fireAxes.rows) && fireAxes.rows.length > 0, `rows ${fireAxes.rows.length}`);
  const lanes = new Set(fireAxes.rows.map((r) => r.lane));
  check('四类轴都存在（action/command/buff/cd）', ['action', 'command', 'buff', 'cd'].every((l) => lanes.has(l)), [...lanes].join(','));
  for (const ch of FIRE_TEAM) {
    const rows = fireAxes.rows.filter((r) => r.charName === ch || r.char === ch);
    check(`「${ch}」有动作轴与指令轴行`, rows.some((r) => r.lane === 'action') && rows.some((r) => r.lane === 'command'), `行 ${rows.length}`);
  }
  const segs = fireAxes.rows.flatMap((r) => r.segments);
  check('轴段数量 > 0', segs.length > 0, `段 ${segs.length}`);
  check('所有段 endMs ≥ startMs', segs.every((s) => s.endMs >= s.startMs), '');
  check('轴摘要的动作数与引擎一致', fireAxes.summary.actionCount === fire.summary.actionCount, `${fireAxes.summary.actionCount}/${fire.summary.actionCount}`);
  const buffSegs = fireAxes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  check('增益轴段存在（E/Q 持续效果）', buffSegs.length > 0, `增益段 ${buffSegs.length}`);
  const isBuffCat = (s) => TL_AXIS_BUFF_CATS.includes(s) || /[\u4e00-\u9fff]/.test(s);
  check('增益轴第 1 段是类别（中文类别或 A/E/Q/T4/T5/C1–C6）', buffSegs.every((s) => isBuffCat(s.labelSegs[0])), buffSegs[0] ? buffSegs[0].labelSegs[0] : '');
  // 禁止英文 status key 出现在轴段 label / tooltip 里
  let leak = null;
  for (const s of segs) {
    const text = allTextOfSeg(s);
    for (const k of ASCII_STATUS_KEYS) { if (text.includes(k)) { leak = k + ' → ' + text.slice(0, 80).replace(/\n/g, ' '); break; } }
    if (leak) break;
  }
  check('轴标签 / tooltip 不含英文 status key', !leak, leak || '');
  const diagText = fire.diagnostics.map((d) => d.text).join('\n');
  check('引擎诊断里说明 v1 简化项', /v1 简化/.test(diagText), '');
}

/* ==================================================================== */
section('3) 单人策略：龙王单人（补 3 名队友）');
{
  const strategy = readStrategy('龙王单人.json');
  const team = ['那维莱特', '芙宁娜', '枫原万叶', '钟离'];
  const res = simulate(strategy, team);
  check('ok=true（单人主 C + 3 名队友）', res.ok === true, res.error || '');
  const starts = evsOf(res.events, 'ActionStart');
  check('有动作执行', starts.length > 0, `动作 ${starts.length}`);
  // v0.31（那维短重击 raw-v41）：同一 LMB 按住时长分档 —— ≥232f → full CA（p=''）；15f..231f → short CA（p='short=1'，Charge Attack 命中）；
  //   <15f → N1。示例里第一段 0.25s 短按 / 后续未达 232f 的按住现在出短重击（旧 v0.28–v0.30 口径 <232f 一律 N1 → 无 charge）；
  //   示例文件不改；长按 ≥232f → full CA 仍用下方合成策略验证。无预知：短重击在真实松开帧才结算（ActionStart@release）。
  const nvEv = res.events.filter((e) => e.char === '那维莱特');
  const nvCharges = starts.filter((e) => e.char === '那维莱特' && e.action === 'charge');
  const nvShortHits = nvEv.filter((e) => e.type === 'Hit' && e.ability === 'Charge Attack');
  const nvFullHits = nvEv.filter((e) => e.type === 'Hit' && /Equitable Judgment/.test(String(e.ability)));
  check('那维莱特示例（LMB 按住 < 232f：0.25s 短按 / 约 2s 按住）→ v0.31 短重击 short CA（Charge Attack 命中；不再无 charge）；未达 full 阈值不出 Equitable Judgment',
    nvCharges.length >= 1 && nvShortHits.length >= 1 && nvFullHits.length === 0,
    `charges=${nvCharges.length} shortHits=${nvShortHits.length} fullHits=${nvFullHits.length} starts=${starts.filter((e) => e.char === '那维莱特').map((e) => e.action + '@' + e.frame).join(',')}`);
  {
    const actLong = API.createAction({
      name: '长按重击', character: '那维莱特', type: 4,
      action: 'keydown(LBUTTON),wait(4.0),keyup(LBUTTON)',
      conditionText: 'count=0', index: 13001,
    });
    const resLong = simulate({ info: { name: '龙王长按' }, actions: [actLong] }, team);
    const longCharges = evsOf(resLong.events || [], 'ActionStart').filter((e) => e.char === '那维莱特' && e.action === 'charge');
    // 合成策略的第 1 条动作在 150ms 起（首动作固定识别 50+50+50ms），按下帧 9；wait 4.0s → 松开帧 9+240=249。
    // 那维是法器（chargeDirect）：按下即占位、到阈值 232f（press 9+232=241）仍按住 → charge 以按下帧 9 为锚起手（ActionStart@9）、
    // 事件落点 clamp 到阈值帧 241；keyup@249 回填 releaseFrame=249。
    check('那维莱特长按 LMB ≥ 阈值 232f（keydown LMB / wait 4.0s / keyup）→ 出 charge 动作（ActionStart@press 9、release 回填 249）',
      resLong.ok === true && longCharges.length === 1
      && longCharges[0].frame === 9 && longCharges[0].pressFrame === 9 && longCharges[0].releaseFrame === 249,
      longCharges.length ? `charge@${longCharges[0].frame}[p${longCharges[0].pressFrame},r${longCharges[0].releaseFrame}]` : '无 charge');
  }
  const axes = tlBuildAxes(res.events, { chars: res.chars, durationMs: res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('轴只画实际参战的 4 名角色', axes.chars.length === 4 && axes.chars.some((c) => c.name === '那维莱特'), axes.chars.map((c) => c.name).join(','));
  check('那维莱特动作轴段非空', axes.rows.some((r) => r.lane === 'action' && (r.charName === '那维莱特' || r.char === '那维莱特') && r.segments.length > 0), '');
}

/* ==================================================================== */
section('4) 轴命名截断（labelSegs 按宽度）');
{
  const seg = { labelSegs: ['护盾', '玉璋护盾', '12.0s', '×2'] };
  const w20 = tlPickLabelSegs(seg, 20, 'buff');
  const w60 = tlPickLabelSegs(seg, 60, 'buff');
  const w120 = tlPickLabelSegs(seg, 120, 'buff');
  const w300 = tlPickLabelSegs(seg, 300, 'buff');
  check('极窄（20px）不显示文字', w20.length === 0, JSON.stringify(w20));
  check('40–90px 只显示第 1 段', w60.length === 1, JSON.stringify(w60));
  check('90–180px 显示第 1+2 段', w120.length === 2, JSON.stringify(w120));
  check('>260px 显示四段', w300.length === 4, JSON.stringify(w300));
  const actionSeg = { labelSegs: ['E', '（长按）孤心沙龙'] };
  check('动作轴 40–120px 只显示第 1 段', tlPickLabelSegs(actionSeg, 80, 'action').length === 1, '');
  check('动作轴 >120px 显示两段', tlPickLabelSegs(actionSeg, 200, 'action').length === 2, '');
}

/* ==================================================================== */
section('5) condEval：14 个条件函数与边界');
{
  const p = (text) => {
    const r = condParse(text, []);
    assert(!r.error, `条件解析失败：${text} → ${r.error}`);
    return r.ast;
  };
  const baseEnv = (over) => Object.assign({
    t: 10, nowMs: 10000, actionIndex: 999, actionName: '当前动作', character: '芙宁娜',
    sinceSec: () => Number.POSITIVE_INFINITY,
    countInRange: () => 0,
    lastCheckSec: () => Number.POSITIVE_INFINITY,
    qReady: () => false, eReady: () => false, eCdSec: () => 0,
    lowHp: () => false, isOnfield: () => false, inParty: () => false, unknown: () => false,
  }, over || {});
  const ev = (text, env) => condEval(p(text), env);

  check('t()：t=10 → t()>5 为真', ev('t() > 5', baseEnv()) === true);
  check('battle-time(5)：t=10 → 真', ev('battle-time(5)', baseEnv()) === true);
  check('battle-time(10)：t=10 → 假（严格大于）', ev('battle-time(10)', baseEnv()) === false);
  check('battle-time(8,false)：t=7 → 真', ev('battle-time(8,false)', { ...baseEnv(), t: 7 }) === true);
  check('since(12345)=5 → since(12345)>3 真', ev('since(12345) > 3', baseEnv({ sinceSec: (ref) => (ref.index === 12345 ? 5 : Infinity) })) === true);
  check('since 从未执行 = +∞ → since(1)<3 假', ev('since(1) < 3', baseEnv()) === false);
  check('since() 指当前动作', ev('since > 2', baseEnv({ sinceSec: (ref) => (ref.self ? 3 : Infinity) })) === true);
  check('since(动作名) 支持名字参数', ev('since(芙宁娜E) > 1', baseEnv({ sinceSec: (ref) => (ref.name === '芙宁娜E' ? 2 : Infinity) })) === true);
  check('count(1,0,20)=2', ev('count(1, 0, 20) = 2', baseEnv({ countInRange: (ref) => (ref.index === 1 ? 2 : 0) })) === true);
  check('count=0 → count<1 真', ev('count < 1', baseEnv()) === true);
  check('last-exec(5) 从未执行默认返回 true', ev('last-exec(5)', baseEnv()) === true);
  check('last-exec(5,false) 从未执行返回 false', ev('last-exec(5,false)', baseEnv()) === false);
  check('last-exec(5) 已执行 6s → 真', ev('last-exec(5)', baseEnv({ sinceSec: () => 6 })) === true);
  check('last-check=5 → last-check>4 真', ev('last-check > 4', baseEnv({ lastCheckSec: () => 5 })) === true);
  check('last-check 从未检测 → +∞ → last-check<4 假', ev('last-check < 4', baseEnv()) === false);
  check('q-ready 无参用当前角色', ev('q-ready', baseEnv({ qReady: (n) => n === '芙宁娜' })) === true);
  check('q-ready(玛薇卡) 角色参数', ev('q-ready(玛薇卡)', baseEnv({ qReady: (n) => n === '玛薇卡' })) === true);
  check('e-ready 角色参数', ev('e-ready(芙宁娜)', baseEnv({ eReady: (n) => n === '芙宁娜' })) === true);
  check('e-cd<2', ev('e-cd(芙宁娜) < 2', baseEnv({ eCdSec: () => 1.5 })) === true);
  check('low-hp', ev('low-hp', baseEnv({ lowHp: () => true })) === true);
  check('low-hp + 1 = 2（布尔→数值隐式转换）', ev('low-hp + 1 = 2', baseEnv({ lowHp: () => true })) === true);
  check('onfield()', ev('onfield()', baseEnv({ isOnfield: () => true })) === true);
  check('in-party(芙宁娜)', ev('in-party(芙宁娜)', baseEnv({ inParty: (n) => n === '芙宁娜' })) === true);
  check('min(since,5) = 5（从未执行时）', ev('min(since, 5) = 5', baseEnv()) === true);
  check('max(1,since)=+∞（从未执行时）', ev('max(1, since) > 1000', baseEnv()) === true);
  let unknownCalls = 0;
  const unknownRes = condEval(p('mystery()'), baseEnv({ unknown: () => { unknownCalls++; return false; } }));
  check('未知函数按 false 处理并走 unknown 回调', unknownRes === false && unknownCalls === 1, `calls=${unknownCalls}`);
  check('空表达式恒真（ast=null）', condEval(condParse('').ast, baseEnv()) === true);
  check('&& / || / ! 组合', ev('!(t() < 5) && (q-ready || e-ready)', baseEnv({ qReady: () => false, eReady: () => true })) === true);
}

/* ==================================================================== */
section('6) 空转 / ensureCast / 队伍校验 / 旅行者 / 共鸣');
{
  // 6.1 全程空转：唯一动作条件恒假
  const idle = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  idle.index = 999;
  idle.conditionText = 't > 999';
  const idleRes = simulate({ info: { name: '空转' }, actions: [idle] }, FIRE_TEAM, { durationSec: 5 });
  const noHitDecisions = countEvents(idleRes.events, 'Decision', (e) => e.reason === 'no-hit');
  check('无命中：ok=true 但没有任何动作', idleRes.ok === true && idleRes.summary.actionCount === 0, `动作 ${idleRes.summary.actionCount}`);
  check('无命中：产生 no-hit 决策事件', noHitDecisions > 0, `no-hit ${noHitDecisions}`);
  check('无命中：摘要 idleMs > 3000', idleRes.summary.idleMs > 3000, `${idleRes.summary.idleMs}ms`);
  const idleAxes = tlBuildAxes(idleRes.events, { chars: idleRes.chars, durationMs: idleRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('无命中：诊断里提示全程空转', idleAxes.diagnostics.some((d) => /全程空转/.test(d.text)), '');
  check('无命中：轴仍有 4 名角色的行', idleAxes.rows.length >= 4 * 4, `rows ${idleAxes.rows.length}`);

  // 6.2 ensureCast 重试：第一条动作先放掉 E，第二条在 E 冷却中仍勾「确保 E 释放成功」→ 重试
  const castE = API.createAction({ name: '先放E', character: '芙宁娜', type: 4, action: 'e', ensureCast: false });
  castE.index = 43111;
  castE.conditionText = 't < 0.2';
  const badE = API.createAction({ name: '假E', character: '芙宁娜', type: 1, action: 'e', ensureCast: true });
  badE.index = 43112;
  badE.conditionText = 't > 0.5';
  const retryRes = simulate({ info: { name: 'ensureCast' }, actions: [castE, badE] }, FIRE_TEAM, { durationSec: 8 });
  check('ensureCast：重试次数 > 0', retryRes.summary.retryCount > 0, `retry ${retryRes.summary.retryCount}`);
  check('ensureCast：有 retries 的 CommandEnd 事件', evsOf(retryRes.events, 'CommandEnd').some((e) => e.retries > 0), '');
  check('ensureCast：诊断提示未检测到 E', retryRes.diagnostics.some((d) => /确保 E 释放成功/.test(d.text)), '');

  // 6.3 队伍校验
  check('队伍 3 人 → team-invalid', (() => { const r = simulate(fireStrategy, FIRE_TEAM.slice(0, 3)); return r.ok === false && r.errorCode === 'team-invalid'; })(), '');
  check('重复角色 → team-invalid', (() => { const r = simulate(fireStrategy, ['芙宁娜', '芙宁娜', '玛薇卡', '枫原万叶']); return r.ok === false && r.errorCode === 'team-invalid'; })(), '');
  check('奇偶·男性 + 奇偶·女性同队 → team-invalid', (() => { const r = simulate(fireStrategy, ['奇偶·男性', '奇偶·女性', '芙宁娜', '枫原万叶']); return r.ok === false && r.errorCode === 'team-invalid'; })(), '');
  check('无时序角色（洛恩）→ no-timeline 且文案含“暂无时序数据”', (() => {
    const r = simulate(fireStrategy, ['洛恩', '芙宁娜', '枫原万叶', '钟离']);
    return r.ok === false && r.errorCode === 'no-timeline' && /暂无时序数据/.test(r.error);
  })(), '');
  check('空策略 → empty-priorities', (() => {
    const r = simulate({ info: {}, actions: [] }, FIRE_TEAM);
    return r.ok === false && r.errorCode === 'empty-priorities';
  })(), '');

  // 6.4 旅行者按设置的元素解析
  const trRes = simulate(fireStrategy, ['旅行者', '芙宁娜', '枫原万叶', '钟离'], { travelerElement: 1 });
  check('旅行者：ok 且解析成隐藏条目「旅行者（冰）」', trRes.ok === true && trRes.chars[0] && trRes.chars[0].key === '旅行者（冰）' && trRes.chars[0].name === '旅行者', trRes.chars[0] ? JSON.stringify(trRes.chars[0]) : (trRes.error || ''));
  const trRes2 = simulate(fireStrategy, ['旅行者', '芙宁娜', '枫原万叶', '钟离'], { travelerElement: 5 });
  check('旅行者：切换元素解析成「旅行者（风）」', trRes2.ok === true && trRes2.chars[0].key === '旅行者（风）', trRes2.chars[0] ? trRes2.chars[0].key : '');

  // 6.5 元素共鸣诊断（双风 / 双雷）
  const any = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  any.index = 999;
  any.conditionText = '';
  const comboStrategy = { info: { name: '共鸣' }, actions: [any] };
  const anemo = simulate(comboStrategy, ['琴', '枫原万叶', '芙宁娜', '钟离'], { durationSec: 2 });
  check('双风共鸣：诊断里出现「双风共鸣」', anemo.ok === true && anemo.diagnostics.some((d) => /双风共鸣/.test(d.text)), '');
  const electro = simulate(comboStrategy, ['八重神子', '伊涅芙', '芙宁娜', '钟离'], { durationSec: 2 });
  check('双雷共鸣：诊断里出现「双雷共鸣」', electro.ok === true && electro.diagnostics.some((d) => /双雷共鸣/.test(d.text)), '');
}

/* ==================================================================== */
section('7) D1 指令轴：char 字段 / 配对键 / 决策段（B）');
{
  const cmdStarts = evsOf(fire.events, 'CommandStart');
  const cmdEnds = evsOf(fire.events, 'CommandEnd');
  check('所有 CommandStart 都带非空 char（D1）', cmdStarts.every((e) => !!e.char), `缺 char ${cmdStarts.filter((e) => !e.char).length} 个`);
  check('所有 CommandEnd 都带非空 char（D1）', cmdEnds.every((e) => !!e.char), `缺 char ${cmdEnds.filter((e) => !e.char).length} 个`);
  check('有 character 的 CommandStart 满足 char = character（D1）', cmdStarts.filter((e) => e.character).every((e) => e.char === e.character), '通用动作按当前前台角色补 char');
  const cmdSegsOf = (ch) => fireAxes.rows
    .filter((r) => r.lane === 'command' && (r.char === ch || r.charName === ch))
    .flatMap((r) => r.segments)
    .filter((s) => !(s.flags || []).includes('decision'));
  const perCharStart = {};
  for (const e of cmdStarts) perCharStart[e.char] = (perCharStart[e.char] || 0) + 1;
  const badCount = Object.keys(perCharStart).filter((ch) => cmdSegsOf(ch).length !== perCharStart[ch]);
  check('每个角色的指令段数 = CommandStart 数（D1）', badCount.length === 0, badCount.map((ch) => `${ch}:${cmdSegsOf(ch).length}/${perCharStart[ch]}`).join(','));
  check('有 CommandStart 的角色指令段数 > 0（D1）', Object.keys(perCharStart).length > 0 && Object.keys(perCharStart).every((ch) => cmdSegsOf(ch).length > 0), Object.keys(perCharStart).join(','));
  const segStarts = new Set(FIRE_TEAM.flatMap((ch) => cmdSegsOf(ch).map((s) => s.startMs)));
  check('每个 CommandStart 都能在指令轴找到对应段', cmdStarts.every((e) => segStarts.has(e.t)), `缺 ${cmdStarts.filter((e) => !segStarts.has(e.t)).length} 个`);
  check('CommandStart 带 condition 原文字段（tooltip 用）', cmdStarts.every((e) => typeof e.condition === 'string'), '');
  const withCond = cmdStarts.find((e) => String(e.condition || '').trim());
  const condSeg = FIRE_TEAM.flatMap((ch) => cmdSegsOf(ch)).find((s) => s.tooltip.lines.some((l) => l.startsWith('触发条件：')));
  check('指令段 tooltip 展示触发条件原文', !!withCond && !!condSeg && allTextOfSeg(condSeg).includes(withCond.condition), withCond ? withCond.condition : '');
  // 配对键 actionId|index|cmdIndex：同一动作连续执行两轮，open 队列按先后 shift，不串段
  const pairEvs = [
    { t: 0, type: 'CommandStart', char: '芙宁娜', actionId: 'a1', index: 7, cmdIndex: 0, priority: 7, name: 'E', commands: 'e', condition: 't()>0' },
    { t: 100, type: 'CommandEnd', char: '芙宁娜', actionId: 'a1', index: 7, cmdIndex: 0, tMs: 100, retries: 0, result: 'ok' },
    { t: 200, type: 'CommandStart', char: '芙宁娜', actionId: 'a1', index: 7, cmdIndex: 0, priority: 7, name: 'E', commands: 'e', condition: 't()>0' },
    { t: 400, type: 'CommandEnd', char: '芙宁娜', actionId: 'a1', index: 7, cmdIndex: 0, tMs: 400, retries: 1, result: 'retry' },
  ];
  const pairAx = tlBuildAxes(pairEvs, { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 1000 });
  const pairSegs = pairAx.rows.find((r) => r.lane === 'command').segments.filter((s) => !(s.flags || []).includes('decision'));
  check('同一动作连续两轮的指令配对不串（D1）', pairSegs.length === 2 && pairSegs[0].startMs === 0 && pairSegs[0].endMs === 100 && pairSegs[1].startMs === 200 && pairSegs[1].endMs === 400,
    JSON.stringify(pairSegs.map((s) => [s.startMs, s.endMs])));
  check('第二轮重试标记只落在第二段', pairSegs.length === 2 && pairSegs[1].flags.includes('retry') && !pairSegs[0].flags.includes('retry'), '');
  // 决策事件 / 决策段（B）
  const decisions = evsOf(fire.events, 'Decision');
  const reasons = new Set(decisions.map((e) => e.reason));
  check('决策事件覆盖 启动/切人/检测（B）', reasons.has('startup') && reasons.has('switch') && reasons.has('check'), [...reasons].join(','));
  check('决策事件都带 char 且落在队伍角色上', decisions.every((e) => !!e.char && FIRE_TEAM.includes(e.char)), `异常 ${decisions.filter((e) => !e.char || !FIRE_TEAM.includes(e.char)).length}`);
  const decSegs = fireAxes.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision'));
  check('指令轴有浅色决策段（B）', decSegs.length > 0, `决策段 ${decSegs.length}`);
  check('决策段与指令段可区分（第 1 段=决策 / cat=决策）', decSegs.every((s) => s.labelSegs[0] === '决策' && s.cat === '决策'), '');
  const overlapBad = (() => {
    for (const row of fireAxes.rows.filter((r) => r.lane === 'command')) {
      const cmds = row.segments.filter((s) => !(s.flags || []).includes('decision'));
      for (const d of row.segments.filter((s) => (s.flags || []).includes('decision'))) {
        for (const c of cmds) if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) return `${row.char} ${d.startMs}-${d.endMs} vs ${c.startMs}-${c.endMs}`;
      }
    }
    return null;
  })();
  check('决策段不遮挡同角色命令段（B）', !overlapBad, overlapBad || '');
  // 无命中：no-hit 决策段 + idleMs 口径
  const idleAct = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  idleAct.index = 999;
  idleAct.conditionText = 't > 999';
  const idleRes = simulate({ info: { name: '空转' }, actions: [idleAct] }, FIRE_TEAM, { durationSec: 10 });
  const idleAx = tlBuildAxes(idleRes.events, { chars: idleRes.chars, durationMs: idleRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const idleDec = idleAx.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision'));
  check('无命中产生 no-hit 决策段（B）', idleDec.some((s) => s.labelSegs[1] === '无命中'), `决策段 ${idleDec.length}`);
  const noHitMs = idleRes.events.filter((e) => e.type === 'Decision' && e.reason === 'no-hit').reduce((a, e) => a + Math.max(0, e.tEnd - e.tStart), 0);
  check('summary.idleMs = no-hit 决策时长之和', idleAx.summary.idleMs === Math.round(noHitMs), `${idleAx.summary.idleMs}/${Math.round(noHitMs)}`);
  // 战斗前动作（含无角色通用指令）也必须带 char
  const anyAct = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  anyAct.index = 998;
  anyAct.conditionText = '';
  const preRes = simulate({ info: { name: 'pre', preActions: [{ character: '芙宁娜', cmd: 'e' }, { cmd: 'wait(0.1)' }] }, actions: [anyAct] }, FIRE_TEAM, { durationSec: 10 });
  const preCmds = evsOf(preRes.events, 'CommandStart').filter((e) => e.actionId === 'preaction');
  check('战斗前动作（含无角色通用指令）CommandStart 也带 char（D1）', preCmds.length === 2 && preCmds.every((e) => !!e.char), preCmds.map((e) => e.char).join(','));
}

/* ==================================================================== */
section('8) 受击 / 护盾 / 霸体 / 死亡（D3 / Q37）');
{
  // Q64 严格屏显口径后，《火芙万茜》真实模拟的盾覆盖 ≈99%（茜特菈莉 E 16s CD / 护盾 20s，且 E CD
  // 记录能稳定读到；v0.21 起玛薇卡夜魂加持按 W2 规则排期后该值由 97.7% 变为 99.1%，断言只要求 >90%）→
  // 真实《火芙万茜》的敌人攻击全部落在护盾/无敌窗口内，hitstun=0（数据事实，不再是“读未来”的失真）；
  // v0.24 / Q98 冻结后移后 120s 内攻击 19 次 → 15 次，但仍 0 命中（见 §26.4）。
  // 因此受击段断言改用同一批真实角色数据的“纯等待”场景（无护盾/无无敌，15s 内稳定产生 1 轻 + 2 重）。
  const idleWait = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  idleWait.index = 999;
  idleWait.conditionText = '';
  // 轻/重硬直必须可分且与事件 heavy 对齐。
  const hitMixRes = simulate({ info: { name: '受击混合' }, actions: [idleWait] },
    ['玛薇卡', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 15 });
  const hitMixAxes = tlBuildAxes(hitMixRes.events,
    { chars: hitMixRes.chars, durationMs: hitMixRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const hitstarts = evsOf(hitMixRes.events, 'HitstunStart');
  const hitends = evsOf(hitMixRes.events, 'HitstunEnd');
  check('引擎事件流有 HitstunStart/HitstunEnd（R-H9 数据源；纯等待场景）', hitstarts.length > 0 && hitends.length > 0, `Start ${hitstarts.length} / End ${hitends.length}`);
  check('HitstunStart/End 成对（引擎 closeHitstuns 补 sim-end）', hitstarts.length === hitends.length, `${hitstarts.length}/${hitends.length}`);
  check('造成受击的 EnemyAttack 是 result=hit', evsOf(hitMixRes.events, 'EnemyAttack', (e) => e.result === 'hit').length >= hitstarts.length, '');
  const hsSegs = hitMixAxes.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('hitstun'));
  const mixHsSegs = hsSegs;
  check('动作轴画出独立「（虚拟）受击」段（Q37）', hsSegs.length > 0, `段 ${hsSegs.length}`);
  check('受击段第 1 段固定为「（虚拟）受击」', hsSegs.length > 0 && hsSegs.every((s) => s.labelSegs[0] === '（虚拟）受击'), hsSegs.map((s) => s.labelSegs[0]).join(','));
  check('受击段第 2 段为「轻硬直」/「重硬直」（可带时长）', hsSegs.length > 0 && hsSegs.every((s) => /^(轻|重)硬直/.test(String(s.labelSegs[1] || ''))), hsSegs.map((s) => s.labelSegs[1]).join(','));
  check('受击段 flags 含 hitstun + light/heavy', hsSegs.length > 0 && hsSegs.every((s) => s.flags.includes('hitstun') && (s.flags.includes('light') || s.flags.includes('heavy'))), '');
  check('受击段 cat=受击（供 UI 上红色系）', hsSegs.length > 0 && hsSegs.every((s) => s.cat === '受击'), '');
  check('受击段带颜色（轻/重不同）', mixHsSegs.length >= 2 && new Set(mixHsSegs.map((s) => s.color)).size >= 2, mixHsSegs.map((s) => s.color).join(','));
  check('轻/重受击与事件 heavy 对齐', mixHsSegs.some((s) => s.flags.includes('light')) && mixHsSegs.some((s) => s.flags.includes('heavy')) && evsOf(hitMixRes.events, 'HitstunStart', (e) => e.heavy === true).length === mixHsSegs.filter((s) => s.flags.includes('heavy')).length, '');
  const hsText = allTextOfSeg(hsSegs[0]);
  check('受击 tooltip：判定=命中', /判定：命中/.test(hsText), '');
  check('受击 tooltip：伤害%', /伤害：[\d.]+%/.test(hsText), '');
  check('受击 tooltip：攻击间隔', /攻击间隔：[\d.]+s/.test(hsText), '');
  check('受击 tooltip：硬直时长', /硬直时长：[\d.]+s/.test(hsText), '');
  check('受击 tooltip：R-H9 差异提醒', /这是模拟器凑出来的受击动作/.test(hsText) && /都可能与游戏实际机制不同/.test(hsText), '');
  // 防御式：事件源缺 HitstunEnd 时按 durationFrames 收尾（引擎正常会 closeHitstuns('sim-end', finalT)）
  const loneAx = tlBuildAxes([
    { t: 1000, type: 'HitstunStart', char: '芙宁娜', durationFrames: 60, heavy: false, dmgPct: 30, attackResult: 'hit' },
  ], { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 5000 });
  const loneSeg = loneAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments).find((s) => s.flags.includes('hitstun'));
  check('缺少 HitstunEnd 时按 durationFrames 收尾（防御式）', !!loneSeg && loneSeg.startMs === 1000 && loneSeg.endMs === 2000 && loneSeg.flags.includes('truncated'), loneSeg ? `${loneSeg.startMs}-${loneSeg.endMs}` : '');
  // EnemyAttack 的 shield/invincible/superarmor → 短标记段（不与 hitstun 重复）
  const nonHitAtk = evsOf(fire.events, 'EnemyAttack').filter((e) => e.result !== 'hit');
  check('真实策略里有护盾/无敌/霸体判定', nonHitAtk.length > 0, nonHitAtk.map((e) => e.result).join(','));
  const markSegs = fireAxes.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments)
    .filter((s) => ['shield', 'invincible', 'superarmor'].some((f) => s.flags.includes(f)));
  check('免伤/霸体判定在目标角色动作轴画短标记段（D3）', markSegs.length === nonHitAtk.length, `${markSegs.length}/${nonHitAtk.length}`);
  check('标记段 tooltip 含判定与伤害%', markSegs.length > 0 && markSegs.every((s) => /判定：/.test(allTextOfSeg(s)) && /伤害：/.test(allTextOfSeg(s))), '');
  check('标记段带结果 flag（shield/invincible/superarmor）', markSegs.length > 0 && markSegs.every((s) => ['shield', 'invincible', 'superarmor'].some((f) => s.flags.includes(f))), '');
  check('标记段不与 hitstun 段重复', markSegs.every((s) => !s.flags.includes('hitstun')), '');
  // 死亡：真实无护盾队伍（等待型策略，敌人会打死前台；复用上面的 idleWait）
  const deathRes = simulate({ info: { name: '死亡截断' }, actions: [idleWait] }, ['玛薇卡', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 60 });
  const deaths = evsOf(deathRes.events, 'Death');
  check('真实模拟能产生 Death（无护盾队伍）', deaths.length > 0, `Death ${deaths.length}`);
  const deathAx = tlBuildAxes(deathRes.events, { chars: deathRes.chars, durationMs: deathRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const deathSegs = deathAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('death'));
  check('死亡角色动作轴有「被击败」段（D3）', deathSegs.length === 1 && deathSegs[0].labelSegs[0] === '被击败', `段 ${deathSegs.length}`);
  const dEv = deaths[0] || { t: 0, char: '' };
  check('「被击败」段 = death → min(death+2000, durationMs)', !!deathSegs[0] && deathSegs[0].startMs === dEv.t && deathSegs[0].endMs === Math.min(dEv.t + 2000, deathRes.durationMs), deathSegs[0] ? `${deathSegs[0].startMs}-${deathSegs[0].endMs}` : '');
  check('死亡段 cat=死亡 / flags 含 death', !!deathSegs[0] && deathSegs[0].cat === '死亡' && deathSegs[0].flags.includes('death'), '');
  check('轴 summary.death 与 Death 事件一致', !!deathAx.summary.death && deathAx.summary.death.char === dEv.char && deathAx.summary.death.tMs === dEv.t, JSON.stringify(deathAx.summary.death));
}

/* ==================================================================== */
section('9) 增益轴去重兜底（D7 / R-H11）');
{
  const meta = TL_STATUSES['furina-burst'] || {};
  const synth = [
    { t: 1000, type: 'StatusAdd', char: '芙宁娜', key: 'furina-burst', kind: meta.kind || 'status', durationFrames: 600 },
    { t: 1000, type: 'StatusAdd', char: '芙宁娜', key: 'furina-burst', kind: meta.kind || 'status', durationFrames: 600 },
    { t: 2000, type: 'StatusRemove', char: '芙宁娜', key: 'furina-burst' },
    { t: 2000, type: 'StatusRemove', char: '芙宁娜', key: 'furina-burst' },
  ];
  const dedupAx = tlBuildAxes(synth, { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 10000, buffs: TL_STATUSES, charsData: TL_CHARS });
  const qSegs = dedupAx.rows.filter((r) => r.lane === 'buff' && r.cat === 'Q').flatMap((r) => r.segments);
  check('同角色同 status_key 同起止的重复段只保留 1 条（D7）', qSegs.length === 1, `段 ${qSegs.length}`);
  check('去重后段的起止与事件一致', !!qSegs[0] && qSegs[0].startMs === 1000 && qSegs[0].endMs === 2000, qSegs[0] ? `${qSegs[0].startMs}-${qSegs[0].endMs}` : '');
  check('去重有诊断提示（可选）', dedupAx.diagnostics.some((d) => /兜底去重/.test(d.text)), '');
  const seen = new Set();
  let dup = null;
  for (const row of fireAxes.rows.filter((r) => r.lane === 'buff')) {
    for (const s of row.segments) {
      const k = [row.char, row.cat, s.startMs, s.endMs, s.labelSegs[1] || ''].join('|');
      if (seen.has(k)) dup = k;
      seen.add(k);
    }
  }
  check('真实策略增益轴无完全重复段（D7）', !dup, dup || '');
}

/* ==================================================================== */
section('10) 摘要新字段 / 护盾时间覆盖率 / Q36 / D4');
{
  const ax = fireAxes.summary;
  const es = fire.summary;
  const syncKeys = ['actionCount', 'commandCount', 'eCount', 'qCount', 'hitCount', 'switchCount', 'checkCount', 'retryCount', 'idleMs',
    'enemyAttackCount', 'interruptedCount', 'lightHitCount', 'heavyHitCount', 'hitstunCount', 'hitstunMs', 'shieldCoverPct', 'shieldCoverMs', 'eCdResetCount',
    // §5.3 检测状态机新增计数（引擎与轴都从事件流统计，口径必须一致）
    'fastCheckCount', 'checkCostMs', 'checkRotateCount', 'checkSkipCount', 'checkPaimonCount',
    'worldBossApproachCount', 'worldBossRotateCount',
    // v0.24 / Q98：冻结 / 超载后移敌人攻击（引擎与轴都从事件流统计，口径必须一致）
    'enemyAttackDelayCount', 'enemyAttackFrozenFrames', 'enemyAttackOverloadFrames',
    'enemyFreezeCount', 'enemyOverloadDelayCount'];
  const diff = syncKeys.filter((k) => ax[k] !== es[k]);
  check('轴 summary 与引擎 summary 键名/数值一致（E）', diff.length === 0, diff.map((k) => `${k}:${ax[k]}/${es[k]}`).join(','));
  check('summary 含新字段（E）', ['lightHitCount', 'heavyHitCount', 'hitstunMs', 'shieldCoverPct', 'death', 'interruptedCount', 'eCdResetCount',
    'fastCheckCount', 'checkCostMs', 'checkRotateCount', 'checkSkipCount', 'checkPaimonCount', 'worldBossApproachCount', 'worldBossRotateCount',
    'enemyAttackDelayCount', 'enemyAttackFrozenFrames', 'enemyAttackOverloadFrames', 'enemyFreezeCount', 'enemyOverloadDelayCount'].every((k) => Object.prototype.hasOwnProperty.call(ax, k)), Object.keys(ax).join(','));
  check('检测摘要字段为数字（§5.3）', ['fastCheckCount', 'checkCostMs', 'checkRotateCount', 'checkSkipCount', 'checkPaimonCount', 'worldBossApproachCount', 'worldBossRotateCount']
    .every((k) => typeof ax[k] === 'number' && Number.isFinite(ax[k])), JSON.stringify({ fast: ax.fastCheckCount, cost: ax.checkCostMs }));
  // 受击时长 = 各次硬直的实际持续之和；**连续受击会提前结束前一次硬直**（后一次 EnemyAttack 到达时
  // 引擎关闭旧硬直并重开新硬直，旧硬直实际 < 轻 1s / 重 3s），因此这里是**上界**关系而不是严格相等
  // （v0.22 连段修复后的真实《火芙万茜》第一次出现连续受击，旧断言“严格相等”不再成立）。
  // v0.23 / D1+D2：玛薇卡冷 tap E 改选进入型变体（al 39→28）→ 同一条 120s 时间轴漂移；该模拟内敌人攻击
  // 全部被护盾/无敌挡下（0 次命中）→ hitstunMs=0、轻/重=0。**不放宽上界**，只补“无命中 ⇒ 无受击”的一致性条件。
  check('受击时长 ≤ 轻×1s + 重×3s（D3/Q37；连续受击会提前结束前一次硬直，故取上界；v0.23 该模拟 0 命中 → 0）',
    ax.hitstunMs >= 0 && ax.hitstunMs <= ax.lightHitCount * 1000 + ax.heavyHitCount * 3000
    && (ax.lightHitCount + ax.heavyHitCount > 0 || ax.hitstunMs === 0),
    `hitstunMs=${ax.hitstunMs} 轻${ax.lightHitCount} 重${ax.heavyHitCount} 上界=${ax.lightHitCount * 1000 + ax.heavyHitCount * 3000}`);
  check('护盾覆盖率是时间覆盖率（0–100，D3）', ax.shieldCoverPct !== null && ax.shieldCoverPct >= 0 && ax.shieldCoverPct <= 100, String(ax.shieldCoverPct));
  // 合成：护盾由 A 持有，但切到 B 前台仍受保护 → 覆盖率按“前台 × 护盾”算，而不是按施加者自身
  const coverEvs = [
    { t: 500, type: 'SwitchEnd', from: 'A', to: 'B', tMs: 500 },
    { t: 1000, type: 'StatusAdd', char: 'A', key: 't-shield', kind: 'shield', durationFrames: 120 },
  ];
  const coverAx = tlBuildAxes(coverEvs, { chars: [{ key: 'A', name: 'A', slot: 0 }, { key: 'B', name: 'B', slot: 1 }], durationMs: 4000 });
  check('护盾由施加者持有但保护前台：覆盖率 = 2000/4000 = 50%（D2/D3）', coverAx.summary.shieldCoverPct === 50, String(coverAx.summary.shieldCoverPct));
  const badRes = simulate(fireStrategy, FIRE_TEAM.slice(0, 3));
  check('无模拟时 shieldCoverPct = null（E）', badRes.summary.shieldCoverPct === null, String(badRes.summary.shieldCoverPct));
  // Q36 值域（引擎侧 tlNormalizeSettings；ER clamp 在 core.js，不在本文件）
  check('Q36：durationSec clamp 10–600', tlNormalizeSettings({ durationSec: 5 }).durationSec === 10 && tlNormalizeSettings({ durationSec: 999 }).durationSec === 600, '');
  const tr1 = tlNormalizeSettings({ transfer: { min: 0, avg: 0.5, max: 999 } }).transfer;
  check('Q36：转火间隔 clamp 1–60 且 min≤avg≤max', tr1.min === 1 && tr1.avg === 1 && tr1.max === 60 && tr1.min <= tr1.avg && tr1.avg <= tr1.max, JSON.stringify(tr1));
  const tr2 = tlNormalizeSettings({ transfer: { min: 100, avg: 50, max: 10 } }).transfer;
  check('Q36：clamp 后仍保持 min≤avg≤max', tr2.min <= tr2.avg && tr2.avg <= tr2.max, JSON.stringify(tr2));
  const erObj = { '芙宁娜': 123 };
  const norm = tlNormalizeSettings({ er: erObj });
  check('ER 透传不被误 clamp（Q36 由 core.js 负责）', !!norm.er && norm.er['芙宁娜'] === 123, JSON.stringify(norm.er));
  // D4 / Q33：第一次攻击 = t0 + 1s + interval（间隔按本次取样；帧取整允许 ±20ms）。
  // v0.24 / Q98：真实《火芙万茜》在首击前已触发冻结 → 该次攻击被后移 delayMs；
  // 基础排期不变，断言用 (t − delayMs) 还原“原采样排期”（伤害仍按 intervalMs，见下一条）。
  const firstAtk = evsOf(fire.events, 'EnemyAttack')[0];
  const firstAtkDelayMs = firstAtk ? Math.max(0, Number(firstAtk.delayMs) || 0) : 0;
  check('D4/Q33：首次攻击基础排期 = t0+1s+interval（±20ms；v0.24/Q98 冻结后移量 = delayMs 另计）',
    !!firstAtk && Math.abs((firstAtk.t - firstAtkDelayMs) - (1000 + Number(firstAtk.intervalMs))) <= 20,
    firstAtk ? `${firstAtk.t}−delay ${firstAtkDelayMs} vs ${(1000 + Number(firstAtk.intervalMs)).toFixed(1)}` : '');
  check('D4/Q33：首次伤害按本次 interval 计算', !!firstAtk && Math.abs(Number(firstAtk.dmgPct) - 70 * Math.min(1, Number(firstAtk.intervalMs) / 10000)) < 0.2,
    firstAtk ? `dmg=${Number(firstAtk.dmgPct).toFixed(2)} interval=${Number(firstAtk.intervalMs).toFixed(0)}` : '');
  check('D4/Q33：首次攻击间隔在 1–10s 内', !!firstAtk && Number(firstAtk.intervalMs) >= 1000 && Number(firstAtk.intervalMs) <= 10000, firstAtk ? String(firstAtk.intervalMs) : '');
}

/* ==================================================================== */
section('10b) v0.24 / Q98：冻结 / 超载后移的轴摘要与 tooltip（R-E13）');
{
  const delayEvs = [
    { t: 1000, type: 'EnemyAttack', target: '芙宁娜', tMs: 1000, dmgPct: 49, intervalMs: 7000,
      result: 'hit', heavy: false, hpPct: 0.93,
      delayFrames: 209, delayMs: 3483, delayReasons: ['freeze'], delayFrozenFrames: 209, delayOverloadFrames: 0 },
    { t: 1000, type: 'HitstunStart', char: '芙宁娜', tMs: 1000, durationFrames: 60, heavy: false, dmgPct: 49, attackResult: 'hit' },
    { t: 2000, type: 'HitstunEnd', char: '芙宁娜', tMs: 2000 },
    { t: 5000, type: 'EnemyAttack', target: '芙宁娜', tMs: 5000, dmgPct: 49, intervalMs: 7000,
      result: 'shield', heavy: false, hpPct: 100,
      delayFrames: 60, delayMs: 1000, delayReasons: ['overload'], delayFrozenFrames: 0, delayOverloadFrames: 60 },
    { t: 1500, type: 'Reaction', reactionType: 'freeze', event: 'OnFrozen', auraElement: 3, triggerElement: 1 },
    { t: 3000, type: 'Reaction', reactionType: 'overload', event: 'OnOverload', auraElement: 4, triggerElement: 2 },
  ];
  const delayAx = tlBuildAxes(delayEvs, {
    chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 10000,
  });
  const dsm = delayAx.summary;
  check('Q98 轴摘要：enemyAttackDelayCount=2 / FrozenFrames=209 / OverloadFrames=60 / FreezeCount=1 / OverloadDelayCount=1',
    dsm.enemyAttackDelayCount === 2 && dsm.enemyAttackFrozenFrames === 209 && dsm.enemyAttackOverloadFrames === 60
    && dsm.enemyFreezeCount === 1 && dsm.enemyOverloadDelayCount === 1,
    JSON.stringify({ d: dsm.enemyAttackDelayCount, fz: dsm.enemyAttackFrozenFrames, ov: dsm.enemyAttackOverloadFrames,
      fc: dsm.enemyFreezeCount, oc: dsm.enemyOverloadDelayCount }));
  check('Q98 轴摘要新字段都是有限数字',
    ['enemyAttackDelayCount', 'enemyAttackFrozenFrames', 'enemyAttackOverloadFrames', 'enemyFreezeCount', 'enemyOverloadDelayCount']
      .every((k) => typeof dsm[k] === 'number' && Number.isFinite(dsm[k])), '');
  const delaySegs = delayAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments);
  const dHs = delaySegs.find((s) => (s.flags || []).includes('hitstun'));
  const dHsTip = dHs && dHs.tooltip && Array.isArray(dHs.tooltip.lines) ? dHs.tooltip.lines.join('\n') : '';
  check('Q98 受击段 tooltip 追加后移行（+3.5s / 冻结 209 帧 / 伤害仍按原采样间隔）',
    /敌人攻击后移：\+3\.5s/.test(dHsTip) && /冻结 209 帧/.test(dHsTip) && /伤害仍按原采样间隔/.test(dHsTip), dHsTip);
  const dMark = delaySegs.find((s) => (s.flags || []).includes('shield'));
  const dMarkTip = dMark && dMark.tooltip && Array.isArray(dMark.tooltip.lines) ? dMark.tooltip.lines.join('\n') : '';
  check('Q98 免伤标记 tooltip 追加后移行（+1.0s / 超载 60 帧）',
    /敌人攻击后移：\+1\.0s/.test(dMarkTip) && /超载 60 帧/.test(dMarkTip), dMarkTip);
  // 未后移的敌人攻击：tooltip 不出现后移行（旧 tooltip 不污染）
  const plainAx = tlBuildAxes([
    { t: 1000, type: 'EnemyAttack', target: '芙宁娜', tMs: 1000, dmgPct: 40, intervalMs: 5000, result: 'hit', heavy: false },
    { t: 1000, type: 'HitstunStart', char: '芙宁娜', tMs: 1000, durationFrames: 60, heavy: false, dmgPct: 40, attackResult: 'hit' },
    { t: 2000, type: 'HitstunEnd', char: '芙宁娜', tMs: 2000 },
  ], { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 4000 });
  const pSeg = plainAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments).find((s) => (s.flags || []).includes('hitstun'));
  const pTip = pSeg && pSeg.tooltip && Array.isArray(pSeg.tooltip.lines) ? pSeg.tooltip.lines.join('\n') : '';
  check('Q98 未后移事件：tooltip 不出现「敌人攻击后移」行', pTip.length > 0 && !/敌人攻击后移/.test(pTip), '');
  // 真实策略的轴摘要也带这 5 个键（与引擎 summary 同套键名；数值同步由第 10 节 syncKeys 断言）
  check('Q98 真实策略轴摘要带 5 个后移字段（enemyAttackDelayCount / Frozen / Overload / FreezeCount / OverloadDelayCount）',
    ['enemyAttackDelayCount', 'enemyAttackFrozenFrames', 'enemyAttackOverloadFrames', 'enemyFreezeCount', 'enemyOverloadDelayCount']
      .every((k) => Object.prototype.hasOwnProperty.call(fireAxes.summary, k)), '');
}

/* ==================================================================== */
section('11) CD 轴消费 CooldownReset（D8/R-H4）+ 真实 E 释放=CD 回归');
{
  const cdEvs = [
    { t: 1000, type: 'CooldownStart', char: '芙宁娜', skill: 'E', frames: 600, tMs: 1000 },   // 1000 → 11000
    { t: 3000, type: 'CooldownReset', char: '芙宁娜', skill: 'E', tMs: 3000, frame: 180, reason: 'interrupt-before-release' },
  ];
  const cdAx = tlBuildAxes(cdEvs, { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 20000 });
  const eSegs = cdAx.rows.filter((r) => r.lane === 'cd').flatMap((r) => r.segments).filter((s) => s.labelSegs[0] === 'E' || s.cat === 'E');
  check('CD 轴消费 CooldownReset：段修剪到重置时刻（D8）', eSegs.length === 1 && eSegs[0].endMs === 3000, eSegs[0] ? `${eSegs[0].startMs}-${eSegs[0].endMs}` : `段 ${eSegs.length}`);
  check('CD 重置段带 reset flag + tooltip 说明', !!eSegs[0] && eSegs[0].flags.includes('reset') && /CD 已重置/.test(allTextOfSeg(eSegs[0])), '');
  check('CooldownReset 计入 summary.eCdResetCount（D8）', cdAx.summary.eCdResetCount === 1, String(cdAx.summary.eCdResetCount));
  // 真实数据回归（D8 / R-H12）：E 起手与 CooldownStart(E) 一一对应；CD 未结束前不会再放 E。
  // v0.17 E 模型补丁后，《火芙万茜》里茜特菈莉有一次 E 起手在 CD 生效前就被受击打断（R-H4 作废未触发的
  // cooldown 事件）→ 这是引擎既定语义的合法例外，不能再用“数量严格相等”断言。
  const skillStarts = evsOf(fire.events, 'ActionStart', (e) => e.action === 'skill');
  const eCds = evsOf(fire.events, 'CooldownStart', (e) => e.skill === 'E');
  const ePair = eSkillCdPairs(fire.events);
  check('真实策略：E 起手都有 CooldownStart(E)（受击打断在 CD 生效前的按 R-H4 作废，属合法例外）',
    ePair.starts.length > 0 && ePair.paired.length === ePair.cds.length
    && ePair.missing.every((m) => eMissingLegitimate(m, fire.durationMs)),
    `starts=${ePair.starts.length} cds=${ePair.cds.length} 无CD=${ePair.missing.map((m) => `${m.st.char}@${m.st.t}/${m.end ? m.end.reason : '无End'}`).join(',') || '0'}`);
  const resets = evsOf(fire.events, 'CooldownReset');
  const violations = [];
  for (const c of eCds) {
    const ch = String(c.char || '');
    const next = skillStarts.filter((s) => String(s.char || '') === ch && s.t > c.t).sort((a, b) => a.t - b.t)[0];
    if (!next) continue;
    const cdMs = Math.round((Number(c.frames) || 0) * 1000 / 60);
    const resetBetween = resets.some((r) => String(r.char || '') === ch && String(r.skill || '') === String(c.skill || '') && r.t >= c.t && r.t <= next.t);
    if (!resetBetween && next.t - c.t < cdMs - 60) violations.push(`${ch}@${c.t} cd=${cdMs} next=${next.t}`);
  }
  check('真实策略：同一角色两次 E 释放间隔 ≥ CD 帧数（R-H12/D8，排除 CooldownReset）', eCds.length > 0 && violations.length === 0, violations.slice(0, 4).join('; '));
}

/* ==================================================================== */
section('12) P3P4 复核修复：T15 命座过滤 / T18 刷新 / T19 ×N / T11 多段 CD / T6 ER / T24 世界BOSS');
{
  /* ---- T15：C1–C6 按命座过滤（sched 的 roster 带 cons + axes 过滤，行也不出现） ---- */
  const monaQ = API.createAction({ name: '莫娜Q', character: '莫娜', type: 4, action: 'q', ensureCast: false });
  monaQ.index = 424242;
  monaQ.conditionText = 't < 1';
  const monaTeam = ['莫娜', '芙宁娜', '枫原万叶', '钟离'];
  const monaAxes = (cons) => {
    const res = simulate({ info: { name: '莫娜命座' }, actions: [monaQ] }, monaTeam, { durationSec: 20, cons: { '莫娜': cons } });
    return { res, ax: tlBuildAxes(res.events, { chars: res.chars, durationMs: res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS }) };
  };
  const cRowsOf = (ax) => ax.rows.filter((r) => r.lane === 'buff' && /^C[1-6]$/.test(String(r.cat || '')));
  const mona0 = monaAxes(0);
  check('T15：publicChars 带 cons（莫娜 C0 → 0）', mona0.res.ok === true
    && mona0.res.chars.some((c) => c.name === '莫娜' && c.cons === 0),
    mona0.res.ok ? mona0.res.chars.map((c) => `${c.name}:${c.cons}`).join(',') : mona0.res.error);
  check('T15：C0 事件流里确实有 mona-c2 状态（证明是轴侧过滤，不是数据没这条）',
    mona0.res.ok === true && mona0.res.events.some((e) => e.type === 'StatusAdd' && /^mona-c2/.test(String(e.key || ''))),
    evsOf(mona0.res.events, 'StatusAdd').map((e) => e.key).join(','));
  check('T15：莫娜 C0 放 Q 不出现任何 C* 增益行（行也不出现）', mona0.res.ok === true && cRowsOf(mona0.ax).length === 0,
    cRowsOf(mona0.ax).map((r) => r.cat).join(',') || `buff rows ${mona0.ax.rows.filter((r) => r.lane === 'buff' && r.segments.length).map((r) => r.cat)}`);
  const mona2 = monaAxes(2);
  const mona2C = cRowsOf(mona2.ax);
  check('T15：莫娜 C2 放 Q 出现 C2 增益行', mona2.res.ok === true && mona2C.some((r) => r.cat === 'C2' && r.segments.length > 0),
    mona2C.map((r) => `${r.cat}x${r.segments.length}`).join(','));
  check('T15：C2 时也只出现 ≤ 当前命座的 C 类别（不出现 C3+）', mona2C.every((r) => Number(String(r.cat).slice(1)) <= 2),
    mona2C.map((r) => r.cat).join(','));
  // 兼容旧调用：chars 不带 cons 时按 0 处理（事件里有 C2 状态也不显示）
  const stripCons = mona2.res.chars.map((c) => ({ key: c.key, name: c.name, el: c.el, slot: c.slot }));
  const monaOldAx = tlBuildAxes(mona2.res.events, { chars: stripCons, durationMs: mona2.res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('T15：旧调用（chars 无 cons）按 0 处理 → 不显示 C* 行', cRowsOf(monaOldAx).length === 0, cRowsOf(monaOldAx).map((r) => r.cat).join(','));

  /* ---- T18：刷新（同 (char,key) 再次 StatusAdd）→ 旧段截到新 Add 时刻，不画重叠双段 ---- */
  const furinaMeta = TL_STATUSES['furina-burst'] || {};
  const refreshEvs = [
    { t: 1000, type: 'StatusAdd', char: '芙宁娜', key: 'furina-burst', kind: furinaMeta.kind || 'status', durationFrames: 1800 },
    { t: 2000, type: 'StatusAdd', char: '芙宁娜', key: 'furina-burst', kind: furinaMeta.kind || 'status', durationFrames: 1800 },
    { t: 5000, type: 'StatusRemove', char: '芙宁娜', key: 'furina-burst', reason: 'expire' },
  ];
  const refreshAx = tlBuildAxes(refreshEvs, { chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }], durationMs: 10000, buffs: TL_STATUSES, charsData: TL_CHARS });
  const refreshSegs = refreshAx.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  check('T18：刷新 = 旧段截断 + 新段（2 段，不是重叠双段）',
    refreshSegs.length === 2 && refreshSegs[0].startMs === 1000 && refreshSegs[0].endMs === 2000
    && refreshSegs[1].startMs === 2000 && refreshSegs[1].endMs === 5000,
    JSON.stringify(refreshSegs.map((s) => [s.startMs, s.endMs])));
  check('T18：刷新后两段首尾相接、不重叠', refreshSegs.length === 2 && refreshSegs[1].startMs >= refreshSegs[0].endMs, '');
  check('T18：旧段 tooltip 说明“刷新=替换/延长”', refreshSegs.some((s) => /刷新：同名效果/.test(allTextOfSeg(s))), '');
  check('T18：StatusRemove 仍能正常配对收尾（新段 end = 移除时刻）',
    refreshSegs.length === 2 && refreshSegs[1].endMs === 5000 && /移除原因：时间到/.test(allTextOfSeg(refreshSegs[1])), '');
  // 真实《火芙万茜》：同 (角色,类别,效果名) 的段两两不重叠（报告 §4.1 的 70 对重叠应消失）
  const realBuffOverlap = (() => {
    for (const row of fireAxes.rows.filter((r) => r.lane === 'buff')) {
      const byEff = new Map();
      for (const s of row.segments) {
        const k = String(s.labelSegs[1] || '');
        if (!byEff.has(k)) byEff.set(k, []);
        byEff.get(k).push(s);
      }
      for (const [eff, list] of byEff) {
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const a = list[i], b = list[j];
            if (a.startMs < b.endMs && b.startMs < a.endMs) return `${row.char}|${row.cat}|${eff} [${a.startMs},${a.endMs}]×[${b.startMs},${b.endMs}]`;
          }
        }
      }
    }
    return null;
  })();
  check('T18：真实《火芙万茜》同 (角色,效果) 增益段两两不重叠', !realBuffOverlap, realBuffOverlap || '');

  /* ---- T19：第 4 段“同时存在段数”只统计同一效果（同 key 或同效果名），不跨同类别不同效果 ---- */
  const t19Buffs = {
    'test-eff-a': { n: '效果甲', kind: 'status', cat: 'Q' },
    'test-eff-b': { n: '效果乙', kind: 'status', cat: 'Q' },
  };
  const t19Ax = tlBuildAxes([
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'test-eff-a', durationFrames: 600 },
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'test-eff-b', durationFrames: 600 },
  ], { chars: [{ key: '测试者', name: '测试者', el: 1, slot: 0 }], durationMs: 20000, buffs: t19Buffs });
  const t19Segs = t19Ax.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  check('T19：同类别两个不同效果同时存在 → 各自 ×1（不显示 ×2）',
    t19Segs.length === 2 && t19Segs.every((s) => s.labelSegs[3] === undefined && /同时存在：1 段/.test(allTextOfSeg(s))),
    t19Segs.map((s) => s.labelSegs.join('|')).join(' ; '));
  const sameBuffs = {
    'test-inst-1': { n: '同名效果', kind: 'gadget', cat: '召唤物' },
    'test-inst-2': { n: '同名效果', kind: 'gadget', cat: '召唤物' },
    'test-inst-3': { n: '同名效果', kind: 'gadget', cat: '召唤物' },
  };
  const instAx = tlBuildAxes([1, 2, 3].map((i) => ({ t: 1000, type: 'StatusAdd', char: '测试者', key: 'test-inst-' + i, durationFrames: 600 })),
    { chars: [{ key: '测试者', name: '测试者', el: 1, slot: 0 }], durationMs: 20000, buffs: sameBuffs });
  const instSegs = instAx.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  check('T19：同一效果 3 个实例（不同 status key 但同名）→ ×3',
    instSegs.length === 3 && instSegs.every((s) => s.labelSegs[3] === '×3' && /同时存在：3 段/.test(allTextOfSeg(s))),
    instSegs.map((s) => s.labelSegs.join('|')).join(' ; '));
  // 真实：那维莱特 Q 的 gadget（不同 key、同一效果名）应显示同时存在数（不是被去重/拆散）。
  // v0.12 / D18：其中 2 个 gadget 的 start_delay = animation_length（135 帧）：动作结束帧上的效果现在也生效
  // （gcsim：先 Tick 到期回调，动作在下一帧才移除），修复前这 2 个会被 actionEnd 吞掉，只看到 3 个。
  // v0.20 / Q74：第 3 跳在 154 帧（> al=135）生成的水滴（neuvillette::7）是 gcsim 世界级延迟任务，
  // late=1 后动作结束后仍施加 → 第 3 批 1 个出现在更晚时刻（×6）。
  const nvQ = API.createAction({ name: '那维莱特Q', character: '那维莱特', type: 4, action: 'q', ensureCast: false });
  nvQ.index = 424243;
  nvQ.conditionText = 't < 1';
  const nvRes = simulate({ info: { name: '那维莱特Q' }, actions: [nvQ] }, ['那维莱特', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 20 });
  const nvAx = tlBuildAxes(nvRes.events, { chars: nvRes.chars, durationMs: nvRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const nvSegs = nvAx.rows.filter((r) => r.lane === 'buff' && r.char === '那维莱特' && r.cat === '召唤物').flatMap((r) => r.segments);
  // 第一批 3 个（同帧）在各自起点时同时存在 3 段 → ×3；第二批 2 个（结束帧）在起点时前 3 个仍在 → ×5；
  // 第三批 1 个（154 帧延迟任务）→ 前 5 个仍在 → ×6。
  const nvByStart = new Map();
  for (const s of nvSegs) nvByStart.set(s.startMs, (nvByStart.get(s.startMs) || []).concat(s));
  const nvStarts = [...nvByStart.keys()].sort((a, b) => a - b);
  check('T19：真实那维莱特 Q 的 6 个 gadget（不同 key 同效果名，含结束帧与 154 帧延迟任务）→ 同时存在 ×3 / ×5 / ×6',
    nvRes.ok === true && nvSegs.length === 6 && nvStarts.length === 3
    && (nvByStart.get(nvStarts[0]) || []).length === 3 && (nvByStart.get(nvStarts[0]) || []).every((s) => s.labelSegs[3] === '×3')
    && (nvByStart.get(nvStarts[1]) || []).length === 2 && (nvByStart.get(nvStarts[1]) || []).every((s) => s.labelSegs[3] === '×5')
    && (nvByStart.get(nvStarts[2]) || []).length === 1 && (nvByStart.get(nvStarts[2]) || []).every((s) => s.labelSegs[3] === '×6'),
    nvSegs.map((s) => `@${s.startMs}:${s.labelSegs.join('|')}`).join(' ; '));
  // 真实《火芙万茜》：每个增益段第 4 段 = 同一效果（同名）同时存在的实例数（报告 §4.2 玛薇卡 Q 误判应消失）
  const realCountBad = (() => {
    for (const row of fireAxes.rows.filter((r) => r.lane === 'buff')) {
      const byEff = new Map();
      for (const s of row.segments) {
        const k = String(s.labelSegs[1] || '');
        if (!byEff.has(k)) byEff.set(k, []);
        byEff.get(k).push(s);
      }
      for (const [eff, list] of byEff) {
        for (const s of list) {
          const expect = list.filter((o) => o.startMs <= s.startMs && s.startMs < o.endMs).length;
          const label = s.labelSegs[3];
          const tip = allTextOfSeg(s);
          const want = expect > 1 ? `×${expect}` : undefined;
          if (!tip.includes(`同时存在：${expect} 段`) || label !== want) {
            return `${row.char}|${row.cat}|${eff} 期望 ${want || '无'} 实际 ${label || '无'} [${s.startMs},${s.endMs}]`;
          }
        }
      }
    }
    return null;
  })();
  check('T19：真实《火芙万茜》第 4 段段数 = 同一效果的同时存在数（不跨不同效果）', !realCountBad, realCountBad || '');
  // 报告 §4.2 的复现例：玛薇卡 Q 同时挂「燔天之时」「死生之炉」（同类别、不同效果）→ 不得出现 ×2。
  // 若 engine2 的数据侧“天赋单效果”修复已把「死生之炉」去掉，则这条复现自然失效（保留一个恒真说明项，不阻塞）。
  const mavQSegs = fireAxes.rows.filter((r) => r.lane === 'buff' && r.char === '玛薇卡' && r.cat === 'Q').flatMap((r) => r.segments);
  const mavQNames = new Set(mavQSegs.map((s) => String(s.labelSegs[1] || '')));
  if (mavQNames.has('燔天之时') && mavQNames.has('死生之炉')) {
    check('T19：真实玛薇卡 Q 两个不同效果同时存在时不显示 ×2', mavQSegs.every((s) => s.labelSegs[3] !== '×2'),
      mavQSegs.map((s) => s.labelSegs.join('|')).join(' ; '));
  } else {
    check('T19：玛薇卡 Q 数据里已无两个不同效果（数据侧已修）→ 跳过 ×2 复现', true, [...mavQNames].join(','));
  }

  /* ---- T11：同一施放的多段 CD 合并为一段（end = max(t+frames)；第 3 段“N 段 CD”） ---- */
  const multiCdAx = tlBuildAxes([
    { t: 0, type: 'CooldownStart', char: '菲米尼', skill: 'E', frames: 180, tMs: 0 },
    { t: 0, type: 'CooldownStart', char: '菲米尼', skill: 'E', frames: 600, tMs: 0 },
  ], { chars: [{ key: '菲米尼', name: '菲米尼', el: 1, slot: 0 }], durationMs: 20000 });
  const multiSegs = multiCdAx.rows.filter((r) => r.lane === 'cd').flatMap((r) => r.segments);
  check('T11：同角色同技能 ≤100ms 的两条 CooldownStart 合并为 1 段', multiSegs.length === 1, `段 ${multiSegs.length}`);
  check('T11：合并后 end = max(t+frames)（600 帧 = 10000ms）',
    multiSegs.length === 1 && multiSegs[0].startMs === 0 && multiSegs[0].endMs === 10000,
    multiSegs[0] ? `${multiSegs[0].startMs}-${multiSegs[0].endMs}` : '');
  check('T11：第 3 段显示“2 段 CD”', multiSegs.length === 1 && multiSegs[0].labelSegs[2] === '2 段 CD',
    multiSegs[0] ? multiSegs[0].labelSegs.join('|') : '');
  check('T11：第 3 段仍是“2 段 CD”（同组事件没有 charges 字段 → 不显示充能，旧数据行为不变）',
    multiSegs.length === 1 && multiSegs[0].labelSegs[2] === '2 段 CD'
    && !/充能/.test(allTextOfSeg(multiSegs[0])),
    multiSegs[0] ? multiSegs[0].labelSegs.join('|') : '');
  check('T11：tooltip 保留“多段 CD 按最长一段合并显示”，且不再有“CD 轴暂未显示剩余充能”的旧口径（Q59 已接入）',
    multiSegs.length === 1 && /按最长一段合并显示/.test(allTextOfSeg(multiSegs[0]))
    && !/暂未显示剩余充能/.test(allTextOfSeg(multiSegs[0])), '');
  // 真实数据：每个 CD 段 end 必须 = 该次施放所有 CooldownStart 的 max(t+frames)（=引擎真值就绪时刻）
  const cdClusters = (() => {
    const list = [];
    for (const e of evsOf(fire.events, 'CooldownStart').slice().sort((a, b) => a.t - b.t)) {
      const label = (e.special ? '特殊' : '') + String(e.skill || 'E');
      let last = null;
      for (let i = list.length - 1; i >= 0; i--) {
        if (e.t - list[i].startMs > 100) break;
        if (list[i].char === e.char && list[i].label === label) { last = list[i]; break; }
      }
      const end = e.t + Math.round((Number(e.frames) || 0) * 1000 / 60);
      if (!last) list.push({ char: e.char, label, startMs: e.t, endMs: end });
      else last.endMs = Math.max(last.endMs, end);
    }
    return list;
  })();
  const realCdBad = [];
  for (const c of cdClusters) {
    const hits = fireAxes.rows.filter((r) => r.lane === 'cd' && r.char === c.char)
      .flatMap((r) => r.segments).filter((s) => String(s.labelSegs[0] || '') === c.label && s.startMs === c.startMs);
    if (hits.length !== 1) { realCdBad.push(`${c.char} ${c.label}@${c.startMs} 段数 ${hits.length}`); continue; }
    if ((hits[0].flags || []).includes('reset')) continue;   // R-H4 修剪过的段不在此断言
    const expect = Math.min(c.endMs, fire.durationMs);
    if (hits[0].endMs !== expect) realCdBad.push(`${c.char} ${c.label}@${c.startMs} end=${hits[0].endMs} 期望=${expect}`);
  }
  check('T11：真实数据里每个 CD 段结束时该技能已就绪（end = 本次施放 max(t+frames)）',
    cdClusters.length > 0 && realCdBad.length === 0, realCdBad.slice(0, 4).join('; '));

  /* ---- T24：世界BOSS（sched 侧诊断 + summary 与事件一致；core 不击杀由 engine2 负责） ---- */
  const wbRes = simulate(fireStrategy, FIRE_TEAM, { scene: 'worldboss' });
  const wbKills = countEvents(wbRes.events, 'EnemyKill');
  check('T24：世界BOSS 诊断说明敌人不会被击败、不转火',
    wbRes.ok === true && wbRes.diagnostics.some((d) => /世界BOSS/.test(d.text) && /不会被击败/.test(d.text) && /不转火/.test(d.text)),
    wbRes.diagnostics.map((d) => d.text).slice(0, 3).join(' | '));
  check('T24：世界BOSS 无 EnemyKill 事件（R-E7；依赖 engine2 的 core scene 分支）', wbRes.ok === true && wbKills === 0, `EnemyKill ${wbKills}`);
  check('T24：世界BOSS summary.enemyKillCount 与事件一致（=0）',
    wbRes.summary.enemyKillCount === wbKills, `${wbRes.summary.enemyKillCount}/${wbKills}`);
  const owKills = countEvents(fire.events, 'EnemyKill');
  check('T24：大世界 summary.enemyKillCount 与事件一致且 > 0（防止断言空转）',
    owKills > 0 && fire.summary.enemyKillCount === owKills, `${fire.summary.enemyKillCount}/${owKills}`);
  const wbAx = tlBuildAxes(wbRes.events, { chars: wbRes.chars, durationMs: wbRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('T24：世界BOSS 轴 summary.enemyKillCount 与事件一致', wbAx.summary.enemyKillCount === wbKills, `${wbAx.summary.enemyKillCount}/${wbKills}`);

  /* ---- T6（sched 侧）：ER=0 就是 0%（不再默认 200；引擎按百分比 /100 由 engine2 负责） ---- */
  const erTeam = ['茜特菈莉', '玛薇卡', '芙宁娜', '枫原万叶'];
  const erSettings = (over) => tlNormalizeSettings(Object.assign(baseSettings(), {
    durationSec: 10, startEnergyPct: 0, er: {},
  }, over || {}));
  const roster0 = tlBuildRoster(erTeam, erSettings({ er: { '茜特菈莉': 0 } }), () => {}, []);
  check('T6：tlBuildRoster 里 er=0 透传（不再回退 200%）',
    roster0.ok === true && roster0.chars[0].er === 0,
    roster0.ok ? roster0.chars.map((c) => `${c.name}:${c.er}`).join(',') : roster0.error);
  const rosterDefault = tlBuildRoster(erTeam, erSettings({}), () => {}, []);
  check('T6：未设置 er 时仍默认 200%',
    rosterDefault.ok === true && rosterDefault.chars.every((c) => c.er === 200),
    rosterDefault.ok ? rosterDefault.chars.map((c) => c.er).join(',') : rosterDefault.error);
  const erAct = API.createAction({ name: '茜特菈莉E', character: '茜特菈莉', type: 4, action: 'e', ensureCast: false });
  erAct.index = 424244;
  erAct.conditionText = 't < 1';
  const erRes = tlSimulate({
    strategy: { info: { name: 'ER0' }, actions: [erAct] },
    team: erTeam,
    settings: erSettings({ er: { '茜特菈莉': 0 } }),
  });
  const erAbsorb = evsOf(erRes.events, 'ParticleAbsorb', (e) => e.char === '茜特菈莉');
  const erGainSelf = evsOf(erRes.events, 'EnergyChange', (e) => e.char === '茜特菈莉' && e.reason === 'particle');
  const erGainOther = evsOf(erRes.events, 'EnergyChange', (e) => e.char !== '茜特菈莉' && e.reason === 'particle');
  check('T6：er=0 的角色吸收粒子但粒子回能为 0（引擎按百分比 /100，engine2 修复后成立）',
    erRes.ok === true && erAbsorb.length > 0 && erGainSelf.length === 0 && erGainOther.length > 0,
    `吸收 ${erAbsorb.length} / 自己回能 ${erGainSelf.length} / 队友回能 ${erGainOther.length}`);
}

/* ==================================================================== */
section('13) Q77：动作轴 tooltip 去掉 BGI 侧信息 + 显示按键输入接收帧');
{
  // 13.1 真实策略：动作段 tooltip 不再出现 BGI 策略侧字段（index / priority / 触发条件 / 子指令 / 指令串 / 结果），
  //      改为游戏侧按键接收帧（ActionStart.pressFrame / releaseFrame，契约 §4）
  const bgiFields = (txt) => ['index：', 'priority：', '触发条件：', '子指令：', '指令串：', '结果：']
    .filter((k) => new RegExp('(^|\\n)' + k).test(txt));
  const fireActionSegs = fireAxes.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments);
  const withBgi = fireActionSegs.filter((s) => bgiFields(allTextOfSeg(s)).length);
  check('13.1 真实策略：动作轴 tooltip 不再出现 index / priority / 触发条件 / 子指令 / 指令串 / 结果',
    fireActionSegs.length > 0 && withBgi.length === 0,
    withBgi.length ? `${withBgi.length} 段仍带 BGI 字段：` + allTextOfSeg(withBgi[0]).replace(/\n/g, ' | ').slice(0, 160) : `动作段 ${fireActionSegs.length} 个`);
  const fireCmdSegs = fireAxes.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments).filter((s) => !(s.flags || []).includes('decision'));
  check('13.1 指令轴 tooltip 仍保留 BGI 侧 index / 触发条件（用户只要求动作轴移除）',
    fireCmdSegs.some((s) => /动作：index \d+/.test(allTextOfSeg(s)))
    && fireCmdSegs.some((s) => /触发条件：/.test(allTextOfSeg(s))),
    fireCmdSegs.length ? allTextOfSeg(fireCmdSegs.find((s) => /触发条件：/.test(allTextOfSeg(s))) || fireCmdSegs[0]).replace(/\n/g, ' | ').slice(0, 160) : '无指令段');
  // 真实的按键输入现在带接收帧：真实 ActionStart 事件本身也要有 pressFrame / releaseFrame（引擎侧见 §4 扩展）
  const fireStarts = evsOf(fire.events, 'ActionStart');
  const startWithFrames = fireStarts.filter((e) => Number.isFinite(e.pressFrame) && Number.isFinite(e.releaseFrame));
  check('13.1 真实策略：ActionStart 事件带游戏侧 pressFrame / releaseFrame（有效输入）',
    fireStarts.length > 0 && startWithFrames.length > 0, `${startWithFrames.length}/${fireStarts.length}`);
  check('13.1 真实策略：动作段 tooltip 的「按下接收帧」= 对应 ActionStart.pressFrame',
    startWithFrames.length > 0 && fireAxes.rows.filter((r) => r.lane === 'action').some((row) => row.segments.some((s) => {
      const st = fireStarts.find((e) => e.char === row.char && Number(e.t) === s.startMs && e.pressFrame !== undefined);
      return !!st && allTextOfSeg(s).includes(`按下接收帧：第 ${st.pressFrame} 帧`);
    })), '');

  // 13.2 合成事件：tap / hold / buffered / 未知 / 换人 各自 tooltip 行（按 ActionStart 的接收帧原样显示）
  const q71Evs = [
    { t: 0, type: 'CommandStart', char: '测试者', actionId: 'a1', index: 7, priority: 7, name: '开E', cmdIndex: 0, condition: 't() > 1' },
    // tap：按下/松开同一帧（第 2 帧）
    { t: 33, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 1, actionId: 1, pressFrame: 2, releaseFrame: 2 },
    { t: 400, type: 'ActionEnd', char: '测试者', action: 'attack', actionId: 1, endMs: 400, reason: 'natural' },
    // hold：按下帧 30、松开帧 66（重击/瞄准类，松开晚于动作开始）
    { t: 533, type: 'ActionStart', char: '测试者', action: 'charge', actionId: 2, pressFrame: 30, releaseFrame: 66 },
    { t: 900, type: 'ActionEnd', char: '测试者', action: 'charge', actionId: 2, endMs: 900, reason: 'natural' },
    // buffered：按下 14 / 松开 26，动作到第 32 帧才放行（接收帧是真实输入帧，不是放行帧）
    { t: 533, type: 'ActionStart', char: '测试者', action: 'skill', actionId: 3, pressFrame: 14, releaseFrame: 26 },
    { t: 700, type: 'ActionEnd', char: '测试者', action: 'skill', actionId: 3, endMs: 700, reason: 'natural' },
    // 未知接收帧（老事件 / 无按键来源）：不输出「按下/松开接收帧」行
    { t: 1500, type: 'ActionStart', char: '测试者', action: 'burst', actionId: 4 },
    { t: 1700, type: 'ActionEnd', char: '测试者', action: 'burst', actionId: 4, endMs: 1700, reason: 'natural' },
    // 换人：切人键点按，按下/松开同帧（第 90 帧）
    { t: 1833, type: 'SwitchStart', char: '测试者', from: '测试者', to: '队友', pressFrame: 90, releaseFrame: 90 },
    { t: 1900, type: 'SwitchEnd', char: '测试者', from: '测试者', to: '队友' },
  ];
  const q71Ax = tlBuildAxes(q71Evs, { chars: [{ key: '测试者', name: '测试者', el: 0, slot: 0 }], durationMs: 2200 });
  const q71Segs = q71Ax.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments);
  const segAt = (t, pred) => q71Segs.find((s) => s.startMs === t && (!pred || pred(s)));
  const tipOf = (seg) => (seg && seg.tooltip && Array.isArray(seg.tooltip.lines) ? seg.tooltip.lines.map(String) : []);
  const tapSeg = segAt(33), holdSeg = segAt(533, (s) => s.labelSegs[0] === 'CA'), bufSeg = segAt(533, (s) => s.labelSegs[0] === 'E');
  const unknownSeg = segAt(1500), switchSeg = segAt(1833);
  check('13.2 tap：按下/松开接收帧都 = 第 2 帧',
    !!tapSeg && tipOf(tapSeg).includes('按下接收帧：第 2 帧') && tipOf(tapSeg).includes('松开接收帧：第 2 帧'),
    tapSeg ? tipOf(tapSeg).join(' | ') : '无普攻段');
  check('13.2 hold：按下接收帧 30 / 松开接收帧 66（松开晚于动作开始）',
    !!holdSeg && tipOf(holdSeg).includes('按下接收帧：第 30 帧') && tipOf(holdSeg).includes('松开接收帧：第 66 帧'),
    holdSeg ? tipOf(holdSeg).join(' | ') : '无重击段');
  check('13.2 buffered：显示缓冲里记录的真实按下/松开帧（14 / 26），不是放行帧 32',
    !!bufSeg && tipOf(bufSeg).includes('按下接收帧：第 14 帧') && tipOf(bufSeg).includes('松开接收帧：第 26 帧'),
    bufSeg ? tipOf(bufSeg).join(' | ') : '无战技段');
  check('13.2 未知接收帧：不显示「按下/松开接收帧」行（不输出 null/undefined）',
    !!unknownSeg && !tipOf(unknownSeg).some((l) => /接收帧/.test(l)) && !/null|undefined/.test(allTextOfSeg(unknownSeg)),
    unknownSeg ? tipOf(unknownSeg).join(' | ') : '无爆发段');
  check('13.2 换人段：显示切人键的按下/松开接收帧（第 90 帧）',
    !!switchSeg && (switchSeg.flags || []).includes('switch')
    && tipOf(switchSeg).includes('按下接收帧：第 90 帧') && tipOf(switchSeg).includes('松开接收帧：第 90 帧'),
    switchSeg ? tipOf(switchSeg).join(' | ') : '无换人段');
  check('13.2 合成：即使指令段覆盖了动作时段，动作 tooltip 也不再挂 index / priority / 触发条件',
    !!tapSeg && bgiFields(allTextOfSeg(tapSeg)).length === 0
    && allTextOfSeg(tapSeg).includes('按下接收帧：第 2 帧'),
    tapSeg ? allTextOfSeg(tapSeg).replace(/\n/g, ' | ') : '无普攻段');
  check('13.2 合成：动作轴原有游戏侧行仍保留（时间 / 动作 / 结束）',
    !!tapSeg && /时间：/.test(allTextOfSeg(tapSeg)) && /动作：普通攻击/.test(allTextOfSeg(tapSeg)) && /结束：/.test(allTextOfSeg(tapSeg)), '');
}


/* ==================================================================== */
section('14) P2/P4 检测状态机：FastCheck / 旋转寻敌 / 世界BOSS 伤害数字（§5.3）');
{
  const team = FIRE_TEAM;
  const mkAction = (name, character, type, cmd, cond, idx) => {
    const a = API.createAction({ name, character, type, action: cmd, ensureCast: false });
    a.index = idx;
    a.conditionText = cond;
    return a;
  };
  const checksOf = (evs, pred) => evsOf(evs, 'BattleEndCheck', pred);
  const sumCost = (evs) => evs.filter((e) => e.type === 'BattleEndCheck').reduce((a, e) => a + (Number(e.costMs) || 0), 0);
  // 战斗结束检测的识别成本 = 「古树检测用时」采样一次（baseSettings 固定 ancient 55 → 每次检测都采样到 55ms；
  // 不再是无依据的 15ms 常量）。
  const CHECK_RECOG = baseSettings().ancient.avg;

  /* ---- 14.1 check 指令：检测成本按源码分项（§5.3 / 附录 A AutoFightTask.cs:654-795） ---- */
  const normalChecks = checksOf(fire.events, (e) => e.reason === 'normal');
  const normalCosts = [...new Set(normalChecks.map((e) => e.costMs))].sort((a, b) => a - b);
  check(`check 指令检测成本 = delay(400) + 派蒙 200 / 检测 400 + 识别 ${CHECK_RECOG}（${400 + 200 + CHECK_RECOG} / ${400 + 400 + CHECK_RECOG}ms）`,
    normalChecks.length > 0 && normalCosts.every((c) => c === 400 + 200 + CHECK_RECOG || c === 400 + 400 + CHECK_RECOG), JSON.stringify(normalCosts));
  check('check 指令检测事件带 tStart/tEnd/costMs（tEnd - tStart = costMs）',
    normalChecks.length > 0 && normalChecks.every((e) => Number.isFinite(e.tStart) && Number.isFinite(e.tEnd) && e.tEnd - e.tStart === e.costMs), '');
  check('检测 v1 恒返回 false（敌人不会因检测结束，§5.3）',
    checksOf(fire.events).every((e) => e.result === false), '');
  check('摘要 checkCostMs = 全部检测事件 costMs 之和',
    fire.summary.checkCostMs === sumCost(fire.events), `${fire.summary.checkCostMs}/${sumCost(fire.events)}`);
  check('检测事件都带 reason 字段（normal/fast/domain/block）',
    checksOf(fire.events).every((e) => ['normal', 'fast', 'domain', 'block'].includes(String(e.reason))), '');

  /* ---- 14.2 FastCheck：主循环命中后触发 ---- */
  const fastSim = simulate(fireStrategy, team, { durationSec: 20, fastCheck: true });
  const fastChecks = checksOf(fastSim.events, (e) => e.reason === 'fast');
  check('FastCheck：主循环在动作命中后触发快速检测（reason=fast）', fastSim.ok === true && fastChecks.length > 0, `fast ${fastChecks.length}`);
  check(`FastCheck：检测成本 ${400 + 200 + CHECK_RECOG}–${400 + 400 + CHECK_RECOG}ms（delay 400 + 派蒙/检测 + 古树检测用时；计入决策时间）`,
    fastChecks.length > 0 && fastChecks.every((e) => e.costMs >= 400 + 200 + CHECK_RECOG && e.costMs <= 400 + 400 + CHECK_RECOG),
    JSON.stringify([...new Set(fastChecks.map((e) => e.costMs))]));
  check('FastCheck：默认切人前检测（afterSwitch=false）+ delayTime=400ms',
    fastChecks.every((e) => e.afterSwitch === false && e.delayMs === 400),
    JSON.stringify([...new Set(fastChecks.map((e) => `${e.afterSwitch}/${e.delayMs}`))]));
  const fastStarts = fastChecks.map((e) => e.tStart).sort((a, b) => a - b);
  check('FastCheck：间隔触发条件 now - LastCheck > CheckTime(400ms)',
    fastStarts.length > 1 && fastStarts.every((t, i) => i === 0 || t - fastStarts[i - 1] > 400), fastStarts.slice(0, 5).join(','));
  check('FastCheck：事件带 trigger=interval', fastChecks.every((e) => e.trigger === 'interval'),
    [...new Set(fastChecks.map((e) => e.trigger))].join(','));
  check('FastCheck：决策事件记录检测（note 含“快速战斗结束检测”）',
    evsOf(fastSim.events, 'Decision').some((e) => /快速战斗结束检测/.test(String(e.note || ''))), '');
  check('FastCheck：摘要 fastCheckCount / checkCostMs 与事件一致',
    fastSim.summary.fastCheckCount === fastChecks.length && fastSim.summary.checkCostMs === sumCost(fastSim.events),
    `${fastSim.summary.fastCheckCount}/${fastChecks.length}`);
  const fastAx = tlBuildAxes(fastSim.events, { chars: fastSim.chars, durationMs: fastSim.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const fastDecSegs = fastAx.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('decision') && s.labelSegs[1] === '结束检测');
  check('FastCheck：指令轴出现「决策 · 结束检测」段（检测成本在轴上可见）', fastDecSegs.length > 0, `段 ${fastDecSegs.length}`);
  check('FastCheck：轴摘要 fastCheckCount / checkCostMs 与事件一致（摘要口径）',
    fastAx.summary.fastCheckCount === fastChecks.length && fastAx.summary.checkCostMs === fastSim.summary.checkCostMs,
    `${fastAx.summary.fastCheckCount}/${fastChecks.length}`);

  /* ---- 14.3 CheckNames（人名触发）与 DelayTimes（钟离 1.4s） ---- */
  const switchTeam = ['钟离', '芙宁娜', '枫原万叶', '玛薇卡'];
  const switchStrat = {
    info: { name: 'CheckNames/切人后检测' },
    actions: [
      mkAction('钟离E', '钟离', 4, 'e', 't < 0.5', 99001),
      mkAction('芙宁娜E', '芙宁娜', 4, 'e', 't > 0.5', 99002),
    ],
  };
  const nameSim = simulate(switchStrat, switchTeam, {
    durationSec: 8, fastCheck: true, checkNames: ['钟离'], checkTimeMs: 5000, checkPaimonEnabled: false,
  });
  const nameChecks = checksOf(nameSim.events, (e) => e.reason === 'fast');
  check('CheckNames：人名命中（prevName=钟离）时即使未到 CheckTime 也触发检测',
    nameChecks.some((e) => e.trigger === 'name' && e.prevName === '钟离'),
    nameChecks.map((e) => `${e.trigger}/${e.prevName}`).join(','));
  check('CheckNames：钟离的 DelayTimes 前延时 = 1400ms（设置 0.4;钟离,1.4;）',
    nameChecks.some((e) => e.trigger === 'name' && e.delayMs === 1400), JSON.stringify([...new Set(nameChecks.map((e) => e.delayMs))]));
  check(`CheckNames：钟离检测成本 = 1400 + 400 + ${CHECK_RECOG} = ${1400 + 400 + CHECK_RECOG}ms`,
    nameChecks.some((e) => e.trigger === 'name' && e.costMs === 1400 + 400 + CHECK_RECOG), JSON.stringify([...new Set(nameChecks.map((e) => e.costMs))]));

  /* ---- 14.4 CheckAfterSwitchAvatar：切人且角色变化 → delayTime = 50ms ---- */
  const afterSim = simulate(switchStrat, switchTeam, {
    durationSec: 8, fastCheck: true, checkAfterSwitchAvatar: true, checkTimeMs: 1, checkPaimonEnabled: false,
  });
  const afterChecks = checksOf(afterSim.events, (e) => e.reason === 'fast' && e.afterSwitch === true);
  const switch50 = afterChecks.filter((e) => e.delayMs === 50);
  check('切人后检测：角色变化 → delayTime = 50ms（CheckAfterSwitchAvatar）',
    switch50.length > 0 && switch50.every((e) => e.costMs === 50 + 400 + CHECK_RECOG),
    switch50.map((e) => `${e.delayMs}ms/${e.costMs}ms`).join(','));
  check('切人后检测：事件 afterSwitch=true 且 prevName=钟离 / targetName=芙宁娜',
    switch50.some((e) => e.prevName === '钟离' && e.targetName === '芙宁娜'),
    JSON.stringify(switch50.map((e) => `${e.prevName}->${e.targetName}`)));
  check('切人后检测：切人决策段 note 记录“切人后检测/快速战斗结束检测”',
    evsOf(afterSim.events, 'Decision').some((e) => e.reason === 'switch' && /快速战斗结束检测/.test(String(e.note || ''))), '');

  /* ---- 14.5 秘境：战斗结束检测禁用（R-E8） ---- */
  const domainSim = simulate(fireStrategy, team, { durationSec: 10, scene: 'domain', fastCheck: true });
  check('秘境：FastCheck 被禁用（无 reason=fast 事件）',
    domainSim.ok === true && checksOf(domainSim.events, (e) => e.reason === 'fast').length === 0,
    domainSim.ok ? `fast ${checksOf(domainSim.events, (e) => e.reason === 'fast').length}` : domainSim.error);
  check('秘境：诊断说明战斗结束检测被禁用（R-E8）',
    domainSim.diagnostics.some((d) => /秘境/.test(d.text) && /禁用/.test(d.text)), '');
  check('秘境：check 指令只发 reason=domain、0 成本事件',
    checksOf(domainSim.events).every((e) => e.reason === 'domain' && e.costMs === 0),
    [...new Set(checksOf(domainSim.events).map((e) => e.reason))].join(','));

  /* ---- 14.6 敌人可见跳过：连续跳过上限 5 次后强制检测 ---- */
  const waitAction = API.createAction({ name: '等待', type: 9, action: 'wait(0.35)', ensureCast: false });
  waitAction.index = 99010;
  waitAction.conditionText = '';
  const skipSim = simulate({ info: { name: '敌人可见跳过' }, actions: [waitAction] }, switchTeam, {
    durationSec: 12, fastCheck: true, checkTimeMs: 1, skipFightEndCheckWhenEnemyVisible: true, checkPaimonEnabled: false,
  });
  const skipChecks = checksOf(skipSim.events, (e) => e.reason === 'fast');
  const skippedChecks = skipChecks.filter((e) => e.skipped);
  check(`敌人可见跳过：产生 skipped 检测事件（截图成本 = 古树检测用时 ${CHECK_RECOG}ms）`,
    skippedChecks.length > 0 && skippedChecks.every((e) => e.costMs === CHECK_RECOG), `skipped ${skippedChecks.length}`);
  check('敌人可见跳过：连续跳过上限 5 次（skipCount 只出现 1–5）',
    skippedChecks.length > 0 && skippedChecks.every((e) => e.skipCount >= 1 && e.skipCount <= 5),
    [...new Set(skippedChecks.map((e) => e.skipCount))].join(','));
  const skipSeq = skipChecks.map((e) => (e.skipped ? e.skipCount : 0));
  check('敌人可见跳过：连续跳过 5 次后强制检测一次（计数清零）',
    skipSeq.some((v, i) => v === 0 && i > 0 && skipSeq[i - 1] === 5), skipSeq.join(','));
  check('敌人可见跳过：摘要 checkSkipCount 与事件一致',
    skipSim.summary.checkSkipCount === skippedChecks.length, `${skipSim.summary.checkSkipCount}/${skippedChecks.length}`);

  /* ---- 14.7 旋转寻敌（Seek）：开启/关闭可区分（指令轴/摘要/诊断） ----
   * v0.19 成本口径（AutoFightSeek.cs:263-447；JSON FastCheck 调用 SeekAndFightAsync 不传 isEndCheck）：
   *  - 画面内找到血条 → 一次截图/识别 = 古树检测用时（baseSettings 固定 55ms），不再有固定 150ms
   *    （TXT 结束检查路径 isEndCheck=true 才有“按 W 前进 100ms”，JSON 路径没有 → 不得再出现 150ms 常量）；
   *  - 画面内没看到 → 源码先做一次编队界面检测（Delay(delayTime)=400 + OpenPartySetup + Delay(detectDelayTime)=400
   *    + 截图 55），再旋转一次（50 + round(RotaryFactorMapping[12]/2) = 25ms）+ 第二张截图 55；
   *    v1 无镜头几何 → “旋转一次后视为找到”，三张截图合计 3×55。 */
  const ROT_DIRECT = CHECK_RECOG;                              // 55ms
  const ROT_STEP_12 = 25;                                      // rotaryFactor=12
  const ROT_TOTAL_12 = 400 + 400 + 3 * CHECK_RECOG + ROT_STEP_12;
  const rotOff = simulate(fireStrategy, team, { durationSec: 60, fastCheck: true, checkPaimonEnabled: false });
  const rotOn = simulate(fireStrategy, team, { durationSec: 60, fastCheck: true, rotateFind: true, checkPaimonEnabled: false });
  const rotChecks = checksOf(rotOn.events, (e) => e.reason === 'fast');
  const seekChecks = rotChecks.filter((e) => e.rotate === true);
  check('旋转寻敌：开启后检测事件带 rotate=true / seekResult=found（v1 旋转后视为找到，不再有 null）',
    seekChecks.length > 0 && seekChecks.every((e) => e.rotate === true && e.seekResult === 'found'), `rotate ${seekChecks.length}`);
  check(`旋转寻敌：画面内找到 → 不打开编队界面直接返回，成本 = 一次古树检测用时 ${ROT_DIRECT}ms（不再是固定 150ms）`,
    seekChecks.some((e) => e.seekRotated === false && e.costMs === ROT_DIRECT),
    JSON.stringify([...new Set(seekChecks.map((e) => `${e.seekRotated ? 'rotated' : 'found'}:${e.costMs}`))]));
  check(`旋转寻敌：画面内没看到 → 编队界面检测 400+400 + 3 次截图 3×${CHECK_RECOG} + 旋转步进 ${ROT_STEP_12}ms = ${ROT_TOTAL_12}ms`,
    seekChecks.some((e) => e.seekRotated === true && e.costMs === ROT_TOTAL_12 && e.seekRotateDelayMs === ROT_STEP_12),
    JSON.stringify([...new Set(seekChecks.filter((e) => e.seekRotated)
      .map((e) => `${e.costMs}/${e.seekRotateDelayMs}/${e.seekDelayMs}/${e.seekDetectDelayMs}`))]));
  check(`旋转寻敌：关闭时检测事件不带 rotate（全部 ${400 + 400 + CHECK_RECOG}ms）`,
    checksOf(rotOff.events, (e) => e.reason === 'fast').every((e) => !e.rotate && e.costMs === 400 + 400 + CHECK_RECOG),
    JSON.stringify([...new Set(checksOf(rotOff.events, (e) => e.reason === 'fast').map((e) => e.costMs))]));
  check('旋转寻敌：摘要 checkRotateCount 与事件一致（关闭时为 0）',
    rotOn.summary.checkRotateCount === rotOn.events.filter((e) => e.type === 'BattleEndCheck' && e.rotate).length
    && rotOff.summary.checkRotateCount === 0, `${rotOn.summary.checkRotateCount}`);
  check(`旋转寻敌：直接找到分支明显低于关闭时（${ROT_DIRECT}ms vs ${400 + 400 + CHECK_RECOG}ms；旋转分支含编队检测不再更快）`,
    seekChecks.some((e) => e.seekRotated === false && e.costMs === ROT_DIRECT)
    && seekChecks.some((e) => e.seekRotated === true && e.costMs > 400 + 400 + CHECK_RECOG), '');
  check('旋转寻敌：诊断说明 Seek 状态机与 rotaryFactor 步进（不再写“前进 100ms”为 JSON 路径行为）',
    rotOn.diagnostics.some((d) => /旋转寻敌/.test(d.text) && /rotaryFactor/.test(d.text) && !/画面内有敌人血条 → 直接返回 false；未找到 → 旋转一次后继续编队界面检测/.test(d.text)), '');
  check('旋转寻敌：FastCheck 产生 reason=rotate 的决策事件（note 含 Seek/快速检测）',
    rotOn.events.some((e) => e.type === 'Decision' && e.reason === 'rotate' && /快速战斗结束检测/.test(String(e.note || ''))
      && /旋转寻敌/.test(String(e.note || ''))), '');
  // 旋转步进由 settings.rotaryFactor 决定：12 → 25ms，1 → 50+round(100/2)=100ms（同一 seed 下 rng 序列不变，只差 75ms）
  const ROT_STEP_1 = 100;
  const rotF1 = simulate(fireStrategy, team, {
    durationSec: 60, fastCheck: true, rotateFind: true, checkPaimonEnabled: false, rotaryFactor: 1,
  });
  const seekF1 = checksOf(rotF1.events, (e) => e.reason === 'fast' && e.rotate === true && e.seekRotated === true);
  check(`旋转寻敌：rotaryFactor=1 → 旋转步进 ${ROT_STEP_1}ms（100/2），旋转总成本 ${400 + 400 + 3 * CHECK_RECOG + ROT_STEP_1}ms（对照 12 → ${ROT_STEP_12}ms）`,
    seekF1.length > 0 && seekF1.every((e) => e.seekRotateDelayMs === ROT_STEP_1
      && e.costMs === 400 + 400 + 3 * CHECK_RECOG + ROT_STEP_1),
    JSON.stringify([...new Set(seekF1.map((e) => `${e.seekRotateDelayMs}:${e.costMs}`))]));
  check('旋转寻敌：tlRotaryStepDelayMs 映射（12→25 / 1→100 / 13→50+round(-60/1.3)=4）',
    g('tlRotaryStepDelayMs')(12) === 25 && g('tlRotaryStepDelayMs')(1) === 100 && g('tlRotaryStepDelayMs')(13) === 4,
    JSON.stringify([g('tlRotaryStepDelayMs')(12), g('tlRotaryStepDelayMs')(1), g('tlRotaryStepDelayMs')(13)]));
  const rotAx = tlBuildAxes(rotOn.events, { chars: rotOn.chars, durationMs: rotOn.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const rotDecSegs = rotAx.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('decision') && s.labelSegs[1] === '旋转寻敌');
  check('旋转寻敌：指令轴出现「决策 · 旋转寻敌」段（开启/关闭可区分）', rotDecSegs.length > 0, `段 ${rotDecSegs.length}`);
  check('旋转寻敌：轴摘要 checkRotateCount 与引擎一致',
    rotAx.summary.checkRotateCount === rotOn.summary.checkRotateCount, `${rotAx.summary.checkRotateCount}/${rotOn.summary.checkRotateCount}`);

  /* ---- 14.8 世界BOSS 伤害数字可见性（R-E7 / Q13） ---- */
  // 持续索敌 v1 按主循环轮次结算（targetingIntervalMs 注释）：命中事件要等下一次世界推进才可见，
  // 若单个动作持续 > 1s（伤害数字可见窗口）就会整段跳过 → 用 0.5s 轮询动作，保证可见窗口内有 tick。
  const wbStrat = {
    info: { name: '世界BOSS伤害数字' },
    actions: [
      mkAction('打一下', '钟离', 1, 'attack', 't < 0.3', 99020),
      mkAction('轮询等待', '钟离', 9, 'wait(0.5)', '', 99021),
    ],
  };
  const wbTeam = ['钟离', '芙宁娜', '枫原万叶', '玛薇卡'];
  // 单测 baseSettings 钉住了 combatTargeting=false / damageNumberMode='disable'（旧回归口径），
  // 世界BOSS 伤害数字小节显式打开持续索敌 + 颜色识别（= 产品默认值）。
  const WB_TARGETING = { combatTargeting: true, damageNumberMode: 'color' };
  const wbSim = simulate(wbStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' }, WB_TARGETING));
  const wbTargets = evsOf(wbSim.events, 'WorldBossTarget');
  check('世界BOSS：命中后伤害数字可见 → 产生“接近敌人”事件（R-E7）',
    wbTargets.some((e) => e.kind === 'approach'), wbTargets.map((e) => `${e.kind}@${e.t}`).join(','));
  check('世界BOSS：超过 LockLostWaitTime(0.5s) 看不见 → 产生“转视角寻敌”事件（R-E7）',
    wbTargets.some((e) => e.kind === 'rotate'), '');
  check('世界BOSS：事件带 kind / char / 伤害数字时刻',
    wbTargets.length > 0 && wbTargets.every((e) => e.kind && e.char && Number.isFinite(e.tMs)), '');
  check('世界BOSS：摘要 worldBossApproachCount / worldBossRotateCount 与事件一致',
    wbSim.summary.worldBossApproachCount === wbTargets.filter((e) => e.kind === 'approach').length
    && wbSim.summary.worldBossRotateCount === wbTargets.filter((e) => e.kind === 'rotate').length, '');
  check('世界BOSS：WorldNote/诊断说明伤害数字可见性（接近敌人；文本不再带文档编号）',
    wbSim.events.some((e) => e.type === 'WorldNote' && /伤害数字/.test(String(e.text || '')) && /接近敌人/.test(String(e.text || ''))
      && !/R-[A-Z]+\d+|Q\d+|§/.test(String(e.text || ''))), '');
  const wbAx = tlBuildAxes(wbSim.events, { chars: wbSim.chars, durationMs: wbSim.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  check('世界BOSS：轴诊断包含伤害数字/接近提示',
    wbAx.diagnostics.some((d) => /伤害数字/.test(d.text) && /接近/.test(d.text)),
    wbAx.diagnostics.filter((d) => /世界BOSS/.test(d.text)).map((d) => d.text.slice(0, 28)).join(' | '));
  check('世界BOSS：轴摘要 worldBoss* 与引擎一致',
    wbAx.summary.worldBossApproachCount === wbSim.summary.worldBossApproachCount
    && wbAx.summary.worldBossRotateCount === wbSim.summary.worldBossRotateCount,
    `${wbAx.summary.worldBossApproachCount}/${wbAx.summary.worldBossRotateCount}`);
  const wbOffSim = simulate(wbStrat, wbTeam, { durationSec: 12, scene: 'worldboss', combatTargeting: false });
  check('世界BOSS：关闭持续索敌后不再产生伤害数字事件',
    evsOf(wbOffSim.events, 'WorldBossTarget').length === 0, `targets ${evsOf(wbOffSim.events, 'WorldBossTarget').length}`);

  /* ---- 14.9 设置值与互斥（§5.3 / docs §1/§2：v0.19 默认值 = 用户实际 BGI 战斗设置） ---- */
  check('dropRate 值域 0–500%（200% 不被截成 100%）',
    tlNormalizeSettings({ dropRate: 200 }).dropRate === 200
    && tlNormalizeSettings({ dropRate: 999 }).dropRate === 500
    && tlNormalizeSettings({ dropRate: -5 }).dropRate === 0, '');
  // v0.19 默认值全表（内置默认战斗设置 §2；tlNormalizeSettings({}) 必须与 UI DEFAULT_TL_SETTINGS 同口径）
  const dft = tlNormalizeSettings({});
  const DFT_EXPECT = {
    fightFinishDetect: true, fastCheck: true, fastCheckParams: '0.4', checkTimeMs: 400,
    checkAfterSwitchAvatar: true, skipFightEndCheckWhenEnemyVisible: false,
    blockCheckBeforeBattleSeconds: 1, checkPaimonEnabled: true, checkPaimonMs: 200,
    rotateFind: true, rotaryFactor: 12, checkBeforeBurst: false, isFirstCheck: true,
    checkDelayMs: 400, checkDetectMs: 400, combatTargeting: true, lockLostWaitMs: 500,
    targetingIntervalMs: 50, damageNumberMode: 'color',
    // v0.31 发布默认：OCR / 古树检测用时下调（高配置真机实测）；低血阈值 / 角色血量随调试字段锁定
    ocr: { min: 28, avg: 30, max: 35 }, ancient: { min: 4, avg: 5, max: 6 },
    lowHpThreshold: 30, charHp: 20000,
    checkDelayTimes: { '钟离': 1400 }, checkNames: [],
  };
  const dftBad = Object.keys(DFT_EXPECT).filter((k) => JSON.stringify(dft[k]) !== JSON.stringify(DFT_EXPECT[k]));
  check('检测/索敌默认值 = docs §2 用户口径（fightFinishDetect/fastCheck/fastCheckParams/checkAfterSwitchAvatar/'
    + 'blockCheck 1s/派蒙 200/rotateFind/rotaryFactor 12/Q前检测/面向敌人/delay 400/detect 400/持续索敌/脱锁 500/索敌间隔 50/颜色识别；'
    + 'v0.31 OCR 28/30/35、古树 4/5/6、低血 30 / 血量 20000）',
  dftBad.length === 0, dftBad.map((k) => `${k}=${JSON.stringify(dft[k])}≠${JSON.stringify(DFT_EXPECT[k])}`).join(','));
  /* v0.31：调试字段默认路径锁定（旧存档/直接传参都被强制回内置默认）；
   * 内部解锁通道 tlN 仅测试用，保留原有归一化语义（旧值不覆盖 / 互斥 / 参数解析 / clamp），供未来恢复锁定后回归。 */
  const tlN = (raw) => tlNormalizeSettings(raw, { allowDebugOverrides: true });
  check('DelayTimes 默认 {钟离:1400}、CheckNames 默认空；旧存档调试值被锁回默认；内部解锁通道仍保留旧值语义',
    dft.checkDelayTimes && dft.checkDelayTimes['钟离'] === 1400 && Array.isArray(dft.checkNames) && dft.checkNames.length === 0
    && tlN({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes['芙宁娜'] === 900
    && tlN({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes['钟离'] === undefined
    && JSON.stringify(tlNormalizeSettings({ checkDelayTimes: { '芙宁娜': 900 } }).checkDelayTimes) === '{"钟离":1400}'
    && tlN({ fastCheck: false, rotateFind: false, checkAfterSwitchAvatar: false }).fastCheck === false
    && tlN({ fastCheck: false }).rotateFind === true
    && tlNormalizeSettings({ fastCheck: false, rotateFind: false, checkAfterSwitchAvatar: false }).fastCheck === true
    && tlNormalizeSettings({ fastCheck: false, rotateFind: false }).rotateFind === true,
    JSON.stringify(dft.checkDelayTimes));
  check('旋转寻敌与“敌人可见跳过”互斥（开启旋转会关闭跳过）',
    tlN({ rotateFind: true, skipFightEndCheckWhenEnemyVisible: true }).skipFightEndCheckWhenEnemyVisible === false
    && tlN({ rotateFind: false, skipFightEndCheckWhenEnemyVisible: true }).skipFightEndCheckWhenEnemyVisible === true,
    '');
  check('默认 rotateFind=true 时“敌人可见跳过”被强制关闭（与源码互斥联动）',
    tlNormalizeSettings({ skipFightEndCheckWhenEnemyVisible: true }).rotateFind === true
    && tlNormalizeSettings({ skipFightEndCheckWhenEnemyVisible: true }).skipFightEndCheckWhenEnemyVisible === false, '');
  check('FastCheck 参数解析：纯数字=CheckTime(秒)、人名=CheckNames（源码格式；锁定后固定 0.4 / 空，解锁通道保留解析）',
    tlN({ fastCheckParams: '0.4;钟离;白术;' }).checkTimeMs === 400
    && tlN({ fastCheckParams: '0.4;钟离;白术;' }).checkNames.join(',') === '钟离,白术'
    && tlN({ fastCheckParams: '' }).checkTimeMs === 400
    && tlNormalizeSettings({ fastCheckParams: '0.4;钟离;白术;' }).checkTimeMs === 400
    && tlNormalizeSettings({ fastCheckParams: '0.4;钟离;白术;' }).checkNames.length === 0, '');
  check('rotaryFactor clamp 1–13 整数 / damageNumberMode 只认 disable|ocr|color / blockCheck 0–10（v0.43 起为用户设置：默认路径也真实生效并钳制）',
    tlN({ rotaryFactor: 0 }).rotaryFactor === 1
    && tlN({ rotaryFactor: 99 }).rotaryFactor === 13
    && tlN({ rotaryFactor: 12.6 }).rotaryFactor === 13
    && tlN({ damageNumberMode: 'ocr' }).damageNumberMode === 'ocr'
    && tlN({ damageNumberMode: 'bogus' }).damageNumberMode === 'color'
    && tlN({ blockCheckBeforeBattleSeconds: 99 }).blockCheckBeforeBattleSeconds === 10
    && tlNormalizeSettings({ rotaryFactor: 99, damageNumberMode: 'ocr', blockCheckBeforeBattleSeconds: 99 }).rotaryFactor === 12
    && tlNormalizeSettings({ damageNumberMode: 'ocr' }).damageNumberMode === 'color'
    && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 99 }).blockCheckBeforeBattleSeconds === 10
    && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 0 }).blockCheckBeforeBattleSeconds === 0
    && tlNormalizeSettings({ blockCheckBeforeBattleSeconds: 2.5 }).blockCheckBeforeBattleSeconds === 2.5, '');

  /* ---- 14.10 世界BOSS 脱锁旋转近似（Q67 / R-E12）：命中优先 + 7N/8 恢复看见 ----
   * 口径：旋转寻敌 2s/圈为基准、鼠标步进 320px（1920/6）vs 持续索敌 250px/50ms →
   * N = 2×(320/250) = 2.56s/圈；起旋时已过对准中心 N/8，再经 3N/4 偏离 → 7N/8 = 2.24s 后恢复“看见敌人”。
   * 只影响可见性/诊断与时间轴说明，不模拟镜头角度；主循环观测粒度允许起止时刻比解析值晚。 */
  const SPIN = g('TL_BGI_TIMING');
  const spinPlan = g('tlWbSpinPlan(1000)');
  const spinExpected = { startMs: 1000, durationMs: 2240, resumeAtMs: 3240, nSeconds: 2.56 };
  check('14.10a 常量：N=2.56s/圈、7N/8=2240ms（由 2s × 320/250 推出；320=1920/6、250=脱锁旋转步进）',
    SPIN.targetingSpinBaseSec === 2 && SPIN.targetingSpinSeekStepPx === 320 && SPIN.targetingSpinTargetStepPx === 250
    && SPIN.targetingSpinNSec === 2.56 && SPIN.targetingSpinResumeMs === 2240 && SPIN.lockLostWaitMs === 500
    && SPIN.targetingSpinNSec === SPIN.targetingSpinBaseSec * (SPIN.targetingSpinSeekStepPx / SPIN.targetingSpinTargetStepPx)
    && SPIN.targetingSpinResumeMs === Math.round(SPIN.targetingSpinNSec * 1000 * 7 / 8),
    JSON.stringify({ N: SPIN.targetingSpinNSec, resumeMs: SPIN.targetingSpinResumeMs, lockLostWaitMs: SPIN.lockLostWaitMs }));
  check('14.10a tlWbSpinPlan(startMs) 纯函数：{startMs,durationMs,resumeAtMs,nSeconds}，且 resumeAtMs = startMs + durationMs',
    JSON.stringify(spinPlan) === JSON.stringify(spinExpected)
    && spinPlan.resumeAtMs - spinPlan.startMs === spinPlan.durationMs, JSON.stringify(spinPlan));

  /* 14.8 的 wbSim 是“attack t<0.3 + wait(0.5) 轮询、12s、无新命中”场景：新状态机应产生多段旋转。 */
  const spinRotates = wbTargets.filter((e) => e.kind === 'rotate');
  const spinMs = SPIN.lockLostWaitMs;   // LockLostWaitTime 默认 0.5s（baseSettings() 走 core 归一化，不含该字段）
  check('14.10b 脱锁旋转事件带完整时长字段：nSeconds=2.56 / rotateDurationMs=2240 / resumeAtMs=t+2240 / lockLostWaitMs',
    spinRotates.length >= 2 && spinRotates.every((e) => e.char && Number.isFinite(e.tMs)
      && e.nSeconds === 2.56 && e.rotateDurationMs === 2240
      && e.resumeAtMs === Math.round(e.tMs) + 2240 && e.lockLostWaitMs === spinMs),
    spinRotates.map((e) => `rotate@${e.t}→${e.resumeAtMs}`).join(','));
  const spinOverlap = [];
  for (const r of spinRotates) {
    const inner = spinRotates.find((o) => o !== r && o.t >= r.t && o.t < r.resumeAtMs);
    if (inner) spinOverlap.push(`${r.t}→${r.resumeAtMs} 内又有 rotate@${inner.t}`);
  }
  check('14.10c 同一旋转段不重复（无新命中场景）：没有第二个 rotate 落在 [r.t, r.resumeAtMs)',
    spinRotates.length >= 2 && spinOverlap.length === 0, spinOverlap.join('; '));
  const spinR1 = spinRotates[0];
  const spinR2 = spinRotates[1];
  check('14.10c 第一段起旋后 1s 内没有第二个 rotate（多段是预期：先按 7N/8 恢复，再按 LockLostWaitTime 重新评估）',
    !!spinR2 && spinR2.t - spinR1.t > 1000, spinR1 && spinR2 ? `${spinR1.t}→${spinR2.t}` : '');
  check('14.10d 到点恢复后再起旋：r2.t - r1.resumeAtMs >= 500（恢复时 lastSeenMs = resumeAtMs，重新等 LockLostWaitTime）',
    !!spinR2 && spinR2.t - spinR1.resumeAtMs >= 500,
    spinR2 ? `${spinR2.t} - ${spinR1.resumeAtMs} = ${spinR2.t - spinR1.resumeAtMs}` : '');

  /* 14.10e 命中优先：起旋后、resumeAt 前出现新命中 → 立即取消旋转、恢复“看见敌人”，而不是等满 2.24s。
   * 攻击窗口卡在旋转段内（第一段旋转约 1.5s 起、resumeAt 约 3.8s），窗口 2.2–3.4s 只打一下/两下。 */
  const wbCancelStrat = {
    info: { name: '世界BOSS命中取消旋转' },
    actions: [
      mkAction('再打一下', '钟离', 1, 'attack', 't > 2.2 && t < 3.4', 99022),
      mkAction('打一下', '钟离', 1, 'attack', 't < 0.3', 99023),
      mkAction('轮询等待', '钟离', 9, 'wait(0.5)', '', 99024),
    ],
  };
  const cancelSim = simulate(wbCancelStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' }, WB_TARGETING));
  const cancelTargets = evsOf(cancelSim.events, 'WorldBossTarget');
  const cancelRotates = cancelTargets.filter((e) => e.kind === 'rotate');
  const cancelR1 = cancelRotates[0];
  const cancelApproach = cancelTargets.find((e) => e.kind === 'approach'
    && !!cancelR1 && e.t > cancelR1.t && e.t < cancelR1.resumeAtMs);
  const cancelNextRotate = cancelApproach ? cancelRotates.find((e) => e.t > cancelApproach.t) : null;
  check('14.10e 命中优先：旋转段内出现新命中 → 立即产生 approach（若未取消，旋转期间 targetingTick 会直接 return，不会有 approach）',
    !!cancelR1 && !!cancelApproach,
    cancelApproach ? `rotate@${cancelR1.t}→${cancelR1.resumeAtMs}，approach@${cancelApproach.t}（伤害数字 ${cancelApproach.damageNumberMs}）` : '无段内 approach');
  check('14.10e 命中取消后到 r.resumeAtMs 之间没有 rotate；下一次 rotate 在 approach 之后 >= 500ms',
    !!cancelApproach && !!cancelNextRotate
    && !cancelRotates.some((e) => e.t > cancelApproach.t && e.t < cancelR1.resumeAtMs)
    && cancelNextRotate.t - cancelApproach.t >= 500,
    cancelApproach && cancelNextRotate
      ? `approach@${cancelApproach.t}，next rotate@${cancelNextRotate.t}（+${cancelNextRotate.t - cancelApproach.t}ms）` : '');

  /* 14.10f 场景/开关：非 worldboss 与 combatTargeting=false 都不触发 WorldBossTarget */
  const wbOverworld = simulate(wbStrat, wbTeam, { durationSec: 12, scene: 'overworld' });
  check('14.10f 非 worldboss 场景不触发 WorldBossTarget（大世界即使命中也不做脱锁旋转）',
    evsOf(wbOverworld.events, 'WorldBossTarget').length === 0
    && evsOf(wbOffSim.events, 'WorldBossTarget').length === 0,
    `overworld ${evsOf(wbOverworld.events, 'WorldBossTarget').length} / 关闭持续索敌 ${evsOf(wbOffSim.events, 'WorldBossTarget').length}`);

  /* 14.10g 零长度 Decision：轴聚合不会生成“决策 · 旋转寻敌”段（避免占指令轴） */
  const spinDecisions = evsOf(wbSim.events, 'Decision', (e) => e.reason === 'rotate' && /世界BOSS/.test(String(e.note || '')));
  const spinDecSegs = wbAx.rows.filter((r) => r.lane === 'command').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('decision') && s.labelSegs[1] === '旋转寻敌');
  check('14.10g 脱锁旋转的 Decision{reason:rotate} 全部零长度（tEnd = tStart），不新增时长/指令轴段',
    spinDecisions.length === spinRotates.length && spinDecisions.every((e) => e.tEnd === e.tStart)
    && spinDecSegs.length === 0,
    `decisions ${spinDecisions.length}/${spinRotates.length}，轴段 ${spinDecSegs.length}`);

  /* 14.10h WorldNote 说明 N≈2.56s/圈、7N/8≈2.24s 恢复看见（自包含文本，不带文档编号），并进入轴诊断 */
  const spinNote = wbSim.events.find((e) => e.type === 'WorldNote'
    && /世界BOSS/.test(String(e.text || '')) && /伤害数字/.test(String(e.text || ''))
    && /脱锁/.test(String(e.text || '')) && /2\.24/.test(String(e.text || '')));
  check('14.10h WorldNote 保留「世界BOSS」「伤害数字」「脱锁」，并说明 N≈2.56s、7N/8≈2.24s 后恢复看见',
    !!spinNote && /2\.56/.test(String(spinNote.text || '')),
    spinNote ? String(spinNote.text).slice(0, 90) : '无匹配 WorldNote');
  check('14.10h 轴诊断能收到该世界BOSS脱锁旋转说明',
    wbAx.diagnostics.some((d) => /世界BOSS/.test(d.text) && /脱锁/.test(d.text) && /2\.24/.test(d.text)),
    wbAx.diagnostics.filter((d) => /世界BOSS/.test(d.text)).map((d) => d.text.slice(0, 24)).join(' | '));

  /* 14.10i 确定性：同 seed 两次模拟的 WorldBossTarget 序列一致 */
  const wbSeq = (s) => evsOf(s.events, 'WorldBossTarget')
    .map((e) => `${e.kind}@${e.t}/${e.resumeAtMs === undefined ? '' : e.resumeAtMs}/${e.char}`).join(',');
  const wbSimAgain = simulate(wbStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' }, WB_TARGETING));
  check('14.10i 确定性：同 seed 两次模拟的 WorldBossTarget 序列（含 resumeAtMs）完全一致',
    wbSeq(wbSim) === wbSeq(wbSimAgain), wbSeq(wbSim).slice(0, 80));

  /* 14.10j 真实《火芙万茜》worldboss 60s 冒烟：字段同口径、EnemyKill=0、summary 与事件数一致 */
  const realWb = simulate(fireStrategy, FIRE_TEAM, Object.assign({ durationSec: 60, scene: 'worldboss' }, WB_TARGETING));
  const realWbTargets = evsOf(realWb.events, 'WorldBossTarget');
  const realWbRotates = realWbTargets.filter((e) => e.kind === 'rotate');
  check('14.10j 真实《火芙万茜》worldboss 60s：出现脱锁旋转且字段完整（nSeconds/rotateDurationMs/resumeAtMs/lockLostWaitMs）',
    realWb.ok === true && realWbRotates.length > 0 && realWbRotates.every((e) => e.char && Number.isFinite(e.tMs)
      && e.nSeconds === 2.56 && e.rotateDurationMs === 2240
      && e.resumeAtMs === Math.round(e.tMs) + 2240 && e.lockLostWaitMs === spinMs),
    `rotate ${realWbRotates.length}：` + realWbRotates.slice(0, 3).map((e) => `${e.t}→${e.resumeAtMs}`).join(','));
  check('14.10j 真实《火芙万茜》worldboss 60s：EnemyKill=0 不变、summary 计数与事件数一致',
    realWb.ok === true && countEvents(realWb.events, 'EnemyKill') === 0
    && realWb.summary.worldBossRotateCount === realWbRotates.length
    && realWb.summary.worldBossApproachCount === realWbTargets.filter((e) => e.kind === 'approach').length,
    `kills ${countEvents(realWb.events, 'EnemyKill')} / rotate ${realWb.summary.worldBossRotateCount} / approach ${realWb.summary.worldBossApproachCount}`);

  /* ---- 14.11 fightFinishDetect=false（总开关）：FastCheck 不触发、check 指令 0ms + reason='disabled' ---- */
  {
    const chkAct = mkAction('结束检测', '钟离', 9, 'check', '', 99070);
    const chkStrat = { info: { name: '关闭战斗结束检测' }, actions: [chkAct] };
    const offSim = simulate(chkStrat, wbTeam, {
      durationSec: 6, fastCheck: true, checkTimeMs: 1, checkPaimonEnabled: false, fightFinishDetect: false,
    });
    const offChecks = checksOf(offSim.events);
    check('14.11 fightFinishDetect=false：FastCheck 不触发（无 reason=fast/normal 检测事件）',
      offSim.ok === true && offSim.summary.fastCheckCount === 0
      && !offChecks.some((e) => e.reason === 'fast' || e.reason === 'normal'),
      `fast=${offSim.summary.fastCheckCount} reasons=${[...new Set(offChecks.map((e) => e.reason))].join(',')}`);
    const disabledChecks = offChecks.filter((e) => e.reason === 'disabled');
    check('14.11 fightFinishDetect=false：check 指令发 BattleEndCheck(reason=disabled, costMs=0, tStart==tEnd)',
      disabledChecks.length > 0 && disabledChecks.every((e) => e.costMs === 0 && e.tStart === e.tEnd),
      `disabled=${disabledChecks.length}`);
    const chkStarts = evsOf(offSim.events, 'CommandStart', (e) => e.cmdName === 'check');
    const chkEnds = evsOf(offSim.events, 'CommandEnd', (e) => e.tMs !== undefined);
    check('14.11 fightFinishDetect=false：check 指令按 0ms 无操作（CommandEnd.t - CommandStart.t = 0）',
      chkStarts.length > 0 && chkStarts.every((e) => chkEnds.some((x) => x.t >= e.t && x.t - e.t === 0)),
      `starts=${chkStarts.length}`);
    check('14.11 fightFinishDetect=false：诊断说明总开关关闭（FastCheck 与 check 都不执行）',
      offSim.diagnostics.some((d) => /fightFinishDetect/.test(d.text) && /关闭/.test(d.text)), '');
  }

  /* ---- 14.12 blockCheckBeforeBattleSeconds=1（v0.43 静默阻断）：开战后 1s 内 FastCheck 不产生任何 BattleEndCheck / check|rotate 决策；首个 fast 真检测在 1s 后 ----
   *   依据 BGI AutoFightTask.cs:670-679：阻断期只刷新 LastFightFinishCheckTime 后 return false（不截图/不 Delay/不按键/不写日志）。 ---- */
  {
    const waitStrat = {
      info: { name: '阻断检测' },
      actions: [API.createAction({ name: '等待', type: 9, action: 'wait(0.1)', ensureCast: false })],
    };
    waitStrat.actions[0].index = 99071;
    waitStrat.actions[0].conditionText = '';
    const blkSim = simulate(waitStrat, wbTeam, {
      durationSec: 6, fastCheck: true, checkTimeMs: 1, checkPaimonEnabled: false,
      blockCheckBeforeBattleSeconds: 1,
    });
    const blkChecks = checksOf(blkSim.events, (e) => e.reason === 'block');
    const fastChecks12 = checksOf(blkSim.events, (e) => e.reason === 'fast');
    const allChk = evsOf(blkSim.events, 'BattleEndCheck');
    const decChk = evsOf(blkSim.events, 'Decision', (e) => e.reason === 'check' || e.reason === 'rotate');
    check('14.12 v0.43 阻断静默：不产生 reason=block 事件；开战后 1s 内无任何 BattleEndCheck、无 check/rotate 决策；首个 fast 为 ≥1000ms 的真检测（cost>0）；内部 tlStats.blockedCheckCount≥1',
      blkChecks.length === 0 && fastChecks12.length > 0 && allChk.every((e) => e.tStart >= 1000)
      && decChk.every((d) => d.tStart >= 1000) && fastChecks12[0].costMs > 0
      && (blkSim.tlStats.blockedCheckCount | 0) >= 1 && blkSim.tlStats.blockedCheckLastMs < 1000
      && blkSim.summary.checkCount === allChk.filter((e) => e.reason !== 'block' && e.reason !== 'domain' && e.reason !== 'disabled').length,
      `block=${blkChecks.length} fast=${fastChecks12.length} first fast=${fastChecks12[0] && fastChecks12[0].tStart} cost=${fastChecks12[0] && fastChecks12[0].costMs} blocked=${blkSim.tlStats.blockedCheckCount} last=${blkSim.tlStats.blockedCheckLastMs} checkCount=${blkSim.summary.checkCount}`);
    const blkSim0 = simulate(waitStrat, wbTeam, {
      durationSec: 6, fastCheck: true, checkTimeMs: 1, checkPaimonEnabled: false, blockCheckBeforeBattleSeconds: 0,
    });
    const fast0 = checksOf(blkSim0.events, (e) => e.reason === 'fast');
    check('14.12 对照 block=0：开战后 1s 内即有 fast 真检测（首个 <1000ms、cost>0），阻断计数=0',
      fast0.length > 0 && fast0[0].tStart < 1000 && fast0[0].costMs > 0 && (blkSim0.tlStats.blockedCheckCount | 0) === 0,
      `first fast=${fast0[0] && fast0[0].tStart} blocked=${blkSim0.tlStats.blockedCheckCount}`);
  }

  /* ---- 14.13 damageNumberMode：'disable' 不产生 approach（只按脱锁等待转视角）；'ocr' 与 'color' 行为一致 ---- */
  {
    const colorSim = simulate(wbStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' }, WB_TARGETING));
    const disableSim = simulate(wbStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' },
      { combatTargeting: true, damageNumberMode: 'disable' }));
    const ocrSim = simulate(wbStrat, wbTeam, Object.assign({ durationSec: 12, scene: 'worldboss' },
      { combatTargeting: true, damageNumberMode: 'ocr' }));
    const dTargets = evsOf(disableSim.events, 'WorldBossTarget');
    const cTargets = evsOf(colorSim.events, 'WorldBossTarget');
    const oTargets = evsOf(ocrSim.events, 'WorldBossTarget');
    check('14.13 damageNumberMode=disable：不产生 kind=approach 事件，只产生脱锁旋转（rotate）',
      dTargets.filter((e) => e.kind === 'approach').length === 0 && dTargets.some((e) => e.kind === 'rotate'),
      `disable targets=${JSON.stringify([...new Set(dTargets.map((e) => e.kind))])}`);
    check('14.13 damageNumberMode=color：产生 approach（= 产品默认，显式传世界BOSS 持续索敌设置后）',
      cTargets.some((e) => e.kind === 'approach'), '');
    check("14.13 damageNumberMode='ocr' 与 'color' 行为一致（approach 序列相同）",
      JSON.stringify(oTargets.filter((e) => e.kind === 'approach').map((e) => e.t))
      === JSON.stringify(cTargets.filter((e) => e.kind === 'approach').map((e) => e.t)), '');
    check('14.13 事件带 damageNumberMode / targetingIntervalMs（索敌间隔只记录，不折算指令时间）',
      cTargets.length > 0 && cTargets.every((e) => e.damageNumberMode === 'color' && e.targetingIntervalMs === 50)
      && dTargets.every((e) => e.damageNumberMode === 'disable'), '');
    check('14.13 模拟开始各写一条识别模式诊断（color / ocr / disable）',
      colorSim.diagnostics.some((d) => /伤害数字识别模式=颜色识别/.test(d.text))
      && ocrSim.diagnostics.some((d) => /伤害数字识别模式=OCR 识别/.test(d.text))
      && disableSim.diagnostics.some((d) => /伤害数字识别模式=禁用/.test(d.text)), '');
  }

  /* ---- 14.14 Q 前检测 / 尝试面向敌人：只记录设置 + 一条诊断，不改变模拟 ---- */
  {
    const qsNorm = tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }, { allowDebugOverrides: true });
    check('14.14 checkBeforeBurst / isFirstCheck 默认 false / true；锁定后显式值被忽略，解锁通道仍可记录',
      tlNormalizeSettings({}).checkBeforeBurst === false && tlNormalizeSettings({}).isFirstCheck === true
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }).checkBeforeBurst === false
      && tlNormalizeSettings({ checkBeforeBurst: true, isFirstCheck: false }).isFirstCheck === true
      && qsNorm.checkBeforeBurst === true && qsNorm.isFirstCheck === false, '');
    const idleStrat = {
      info: { name: 'Q前检测设置' },
      actions: [API.createAction({ name: '等待', type: 9, action: 'wait(0.1)', ensureCast: false })],
    };
    idleStrat.actions[0].index = 99072;
    idleStrat.actions[0].conditionText = '';
    const qBase = simulate(idleStrat, FIRE_TEAM, { durationSec: 6 });
    const qOver = simulate(idleStrat, FIRE_TEAM, { durationSec: 6, checkBeforeBurst: true, isFirstCheck: false });
    check('14.14 模拟开始写一条 info 诊断：JSON 策略路径不读取 Q 前检测/尝试面向敌人（TXT 专用设置）',
      qOver.diagnostics.some((d) => d.level === 'info' && /JSON 策略路径不读取 Q 前检测\/尝试面向敌人/.test(d.text)
        && /TXT 专用设置/.test(d.text)), '');
    check('14.14 该设置不改变模拟（事件流与默认设置完全一致）',
      JSON.stringify(qOver.events) === JSON.stringify(qBase.events), '');
  }

  /* ---- 14.15 决策时间覆盖（Q63 修复的整机断言）----
   * 1) 指令轴上决策段与相邻指令段之间不出现肉眼可查的 >1ms 空白（用轴段 startMs/endMs）；
   * 2) no-hit 决策之间连续无缝（下一段 tStart === 上一段 tEnd）。 */
  {
    // 1a. 单行链：通用动作（不切人）+ 每轮 FastCheck → 同一行上“决策 / 指令”应首尾相接
    const laneStrat = {
      info: { name: '决策覆盖-单行' },
      actions: [API.createAction({ name: '等待', type: 9, action: 'wait(0.1)', ensureCast: false })],
    };
    laneStrat.actions[0].index = 99073;
    laneStrat.actions[0].conditionText = '';
    const laneSim = simulate(laneStrat, FIRE_TEAM, {
      durationSec: 8, fastCheck: true, checkTimeMs: 1, checkPaimonEnabled: false,
    });
    const laneAx = tlBuildAxes(laneSim.events, { chars: laneSim.chars, durationMs: laneSim.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
    const laneRow = laneAx.rows.find((r) => r.lane === 'command' && r.char === laneSim.chars[0].key);
    const laneSegs = laneRow ? laneRow.segments.filter((s) => Number(s.endMs) > Number(s.startMs)) : [];
    const laneGaps = [];
    for (let i = 1; i < laneSegs.length; i++) {
      const gap = laneSegs[i].startMs - laneSegs[i - 1].endMs;
      if (gap > 1) laneGaps.push(`${laneSegs[i - 1].startMs}-${laneSegs[i - 1].endMs} → ${laneSegs[i].startMs} (+${gap})`);
    }
    check('14.15a 指令轴单行链：决策段与相邻指令段之间没有 >1ms 空白（决策时间完整覆盖动作之间）',
      laneSegs.length > 3 && laneSegs.some((s) => (s.flags || []).includes('decision')) && laneGaps.length === 0,
      laneGaps.slice(0, 4).join('; ') || `segs=${laneSegs.length}`);

    // 1b. 多角色 + 切人/快速检测：每条 Decision 在它的“本行”（char 与事件一致）上必须紧接下一段开始
    const covSim = simulate(fireStrategy, FIRE_TEAM, { durationSec: 20, fastCheck: true, checkTimeMs: 1, checkPaimonEnabled: false });
    const covAx = tlBuildAxes(covSim.events, { chars: covSim.chars, durationMs: covSim.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
    const decEvs = evsOf(covSim.events, 'Decision');
    const near = (a, b) => Math.abs(Number(a) - Number(b)) <= 1;
    const covBad = [];
    const covChecked = { home: 0, skippedMirror: 0 };
    for (const row of covAx.rows.filter((r) => r.lane === 'command')) {
      const segs = row.segments;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (!(seg.flags || []).includes('decision') || !(seg.endMs > seg.startMs)) continue;
        const ev = decEvs.find((e) => String(e.reason || '') !== 'startup' && String(e.char || '') === String(row.char)
          && near(e.tStart, seg.startMs) && near(e.tEnd, seg.endMs));
        if (!ev) { covChecked.skippedMirror++; continue; }   // 复制到“下场角色”行的切人决策段不检查尾部
        covChecked.home++;
        if (seg.endMs >= covSim.durationMs - 1) continue;   // 截断到模拟结束
        const next = segs.slice(i + 1).find((s) => Number(s.startMs) >= Number(seg.endMs) - 1);
        if (!next) continue;
        const gap = next.startMs - seg.endMs;
        if (gap > 1) covBad.push(`${row.char} ${seg.reason || ''} ${seg.startMs}-${seg.endMs} → 下一段 ${next.startMs} (+${gap})`);
      }
    }
    check('14.15b 整机：每条决策段（本行）都紧接下一段开始（无 50ms 决策尾空白；切人/快速检测策略）',
      covChecked.home > 0 && covBad.length === 0,
      covBad.slice(0, 4).join('; ') || `home=${covChecked.home} mirror=${covChecked.skippedMirror}`);
    // 1c. 事件级：有 Decision 的动作间隙必须被完整覆盖；无 Decision 的普通回合允许 50ms 级小间隔（文档注明）
    const cmdEndsCov = evsOf(covSim.events, 'CommandEnd').filter((e) => e.actionId !== 'preaction');
    const cmdStartsCov = evsOf(covSim.events, 'CommandStart').filter((e) => e.actionId !== 'preaction');
    const covGapBad = [];
    const covNoDec = [];
    for (const end of cmdEndsCov) {
      const next = cmdStartsCov.find((s) => s.t >= end.t - 1);
      if (!next || next.t <= end.t) continue;
      const ds = decEvs.filter((e) => e.tStart >= end.t - 1 && e.tEnd <= next.t + 1 && e.tEnd > e.tStart);
      if (!ds.length) { covNoDec.push(next.t - end.t); continue; }
      let cursor = end.t;
      for (const d of ds.sort((a, b) => a.tStart - b.tStart)) {
        if (d.tStart > cursor + 1) { covGapBad.push(`${end.t}→${next.t}: 空白 ${cursor}→${d.tStart}`); break; }
        cursor = Math.max(cursor, d.tEnd);
      }
      if (cursor < next.t - 1) covGapBad.push(`${end.t}→${next.t}: 尾部空白 ${cursor}→${next.t}`);
    }
    check('14.15c 事件级：CommandEnd→下一 CommandStart 区间若存在 Decision，则被完整覆盖（无正长度空白）',
      covGapBad.length === 0, covGapBad.slice(0, 4).join('; ') || `无Decision回合=${covNoDec.length}`);
    check('14.15c 无 Decision 可发的普通回合保持现状（间隔 ≤ 60ms：条件求值 50 + jitter）',
      covNoDec.every((x) => x <= 60), `maxGap=${Math.max.apply(null, covNoDec)}`);

    // 2) no-hit 决策连续无缝
    const idleStrat2 = {
      info: { name: '决策覆盖-无命中' },
      actions: [API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false })],
    };
    idleStrat2.actions[0].index = 99074;
    idleStrat2.actions[0].conditionText = 't > 999';
    const idleDecSim = simulate(idleStrat2, FIRE_TEAM, { durationSec: 6 });
    const idleDecs = evsOf(idleDecSim.events, 'Decision').sort((a, b) => a.tStart - b.tStart);
    const noHitGaps = [];
    for (let i = 1; i < idleDecs.length; i++) {
      if (idleDecs[i].tStart !== idleDecs[i - 1].tEnd) noHitGaps.push(`${idleDecs[i - 1].tEnd}→${idleDecs[i].tStart}`);
    }
    check('14.15d no-hit 决策之间连续无缝（下一段 tStart = 上一段 tEnd；启动决策与首段也相接）',
      idleDecs.length >= 5 && idleDecs.every((e) => e.reason === 'startup' || e.reason === 'no-hit')
      && noHitGaps.length === 0, noHitGaps.slice(0, 3).join(',') || `decisions=${idleDecs.length}`);
  }
}

/* ==================================================================== */
section('15) P1 指令入口：jump / dash / keydown / keypress(X) / mousedown → 引擎腾空·冲刺路径');
{
  // v0.37 / 流浪者 P2：旧 15.4–15.7 借流浪者冷 E 误落退出壳(al26)建立的普通帧表窗口；现冷 E 按
  // skill.go:29-38/137-140 真激活风姿，退出则走 persistent-fall（不提供普通 Drop 路径）。改用真实普通窗口
  // 枫原万叶 tap E（al≈79，窗口 [起手+26,+79]）；只换被命令驱动的动作入口，断言仍验证同一命令→下落/滑翔映射。
  const cmdTeam = ['流浪者', '芙宁娜', '枫原万叶', '钟离'];
  const mkCmdAction = (character, cmd, idx) => {
    const a = API.createAction({ name: '命令', character, type: 8, action: cmd, ensureCast: false });
    a.index = idx;
    a.conditionText = 't < 0.25';
    return a;
  };
  const cmdSim = (cmd, character, idx) => simulate({
    info: { name: '命令入口' },
    actions: [mkCmdAction(character, cmd, idx)],
  }, cmdTeam, { durationSec: 4 });

  /* ---- 15.1 VK / 鼠标键映射（sched 的 tlVkToWorldKey / tlMouseKeyOf） ---- */
  check('VK 映射：VK_X / X → X（Drop 键）', g('tlVkToWorldKey("VK_X")') === 'X' && g('tlVkToWorldKey("X")') === 'X');
  check('VK 映射：VK_SPACE→Space / VK_SHIFT→Shift / VK_W→W / VK_LBUTTON→LMB',
    g('tlVkToWorldKey("VK_SPACE")') === 'Space' && g('tlVkToWorldKey("VK_SHIFT")') === 'Shift'
    && g('tlVkToWorldKey("VK_W")') === 'W' && g('tlVkToWorldKey("VK_LBUTTON")') === 'LMB');
  check('鼠标键映射：left→LMB / right→RMB / middle→MMB / 缺省→LMB',
    g('tlMouseKeyOf(["left"])') === 'LMB' && g('tlMouseKeyOf(["right"])') === 'RMB'
    && g('tlMouseKeyOf(["middle"])') === 'MMB' && g('tlMouseKeyOf([])') === 'LMB');

  /* ---- 15.2 jump 指令 → 引擎 Space 点按 → jump 动作（真实数据 air=2 普通跳跃，R-A4） ---- */
  const jumpSim = cmdSim('jump', '枫原万叶', 99031);
  check('jump 指令到达引擎：产生 ActionStart(jump)',
    jumpSim.ok === true && evsOf(jumpSim.events, 'ActionStart').some((e) => e.action === 'jump'),
    jumpSim.ok ? evsOf(jumpSim.events, 'ActionStart').map((e) => e.action).join(',') : jumpSim.error);
  check('jump 指令：普通跳跃不产生腾空/滑翔事件（R-A4）',
    evsOf(jumpSim.events, 'Airborne').length === 0);

  /* ---- 15.3 dash 指令 → 引擎 Shift 按住 → dash 动作 ---- */
  const dashSim = cmdSim('dash', '枫原万叶', 99032);
  check('dash 指令到达引擎：产生 ActionStart(dash)',
    dashSim.ok === true && evsOf(dashSim.events, 'ActionStart').some((e) => e.action === 'dash'),
    dashSim.ok ? evsOf(dashSim.events, 'ActionStart').map((e) => e.action).join(',') : dashSim.error);

  /* ---- 15.4 keypress(VK_X)：映射为 X=Drop；下落窗口内按 X → 结束下落窗口 ---- */
  const xSim = cmdSim('e, wait(0.5), keypress(VK_X)', '枫原万叶', 99033);
  const xAir = evsOf(xSim.events, 'Airborne');
  const xDrop = xAir.find((e) => e.kind === 'drop');
  check('keypress(VK_X) 到达引擎：枫原万叶 E 帧表下落窗口内产生 Airborne(window) + drop 事件',
    xSim.ok === true && xAir.some((e) => e.kind === 'window') && !!xDrop,
    xSim.ok ? xAir.map((e) => e.kind + '@' + e.frame).join(',') : xSim.error);
  check('keypress(VK_X)=Drop：地面帧表窗口按 X → 窗口立即结束、6 帧后落地（R-A5 口径）',
    !!xDrop && xDrop.fallUntil === xDrop.frame && xDrop.landFrame === xDrop.frame + 6,
    xDrop ? `f=${xDrop.frame} w=${xDrop.fallUntil} l=${xDrop.landFrame}` : '无 drop');

  /* ---- 15.5 keydown / keyup(VK_X) 同样到达引擎（窗口内 keydown → drop） ---- */
  const xHoldSim = cmdSim('e, wait(0.5), keydown(VK_X), wait(0.1), keyup(VK_X)', '枫原万叶', 99034);
  check('keydown/keyup(VK_X) 到达引擎：窗口内 keydown 产生 Airborne(drop)，keyup 不报错',
    xHoldSim.ok === true && evsOf(xHoldSim.events, 'Airborne').some((e) => e.kind === 'drop'),
    xHoldSim.ok ? evsOf(xHoldSim.events, 'Airborne').map((e) => e.kind).join(',') : xHoldSim.error);

  /* ---- 15.6 jump 指令在下落窗口内 → 滑翔（×5、窗口结束 30 帧落地） ---- */
  const glideSim = cmdSim('e, wait(0.5), jump', '枫原万叶', 99035);
  const glideEv = evsOf(glideSim.events, 'Airborne').find((e) => e.kind === 'glide');
  check('jump 指令在下落窗口内 → 引擎进入滑翔（Airborne(glide)，R-A5）',
    glideSim.ok === true && !!glideEv,
    glideSim.ok ? evsOf(glideSim.events, 'Airborne').map((e) => e.kind + '@' + e.frame).join(',') : glideSim.error);
  check('滑翔：落地 = 窗口结束 + 30 帧（Airborne(glide).landFrame）',
    !!glideEv && glideEv.landFrame === glideEv.fallUntil + 30,
    glideEv ? `w=${glideEv.fallUntil} l=${glideEv.landFrame}` : '无 glide');

  /* ---- 15.7 mousedown(left)/mouseup(left) 到达引擎（空中 LMB → 攻击意图链路） ---- */
  // R-A2 扩展后：0.1s 的 LMB 会落进 E 的取消窗口、提前取消 E —— 按新口径“取消动作要清理帧表下落窗口”
  // （airLand 作废、不再有窗口结束的 land 事件）。这里改成等窗口自然结束（0.6s）再按左键，
  // 保持本条“mousedown 链路 + window/land 正常发出”的原有断言语义不变。
  const mdSim = cmdSim('e, wait(1.4), mousedown(left), mouseup(left)', '枫原万叶', 99036);
  const mdStarts = evsOf(mdSim.events, 'ActionStart').map((e) => e.action);
  check('mousedown(left) 到达引擎：产生 ActionStart(skill) 且随后有 LMB 攻击动作（枫原万叶 E 已结束、不在下落窗口 → 普通普攻）',
    mdSim.ok === true && mdStarts.includes('skill') && mdStarts.some((a) => a === 'attack' || a === 'charge'),
    mdSim.ok ? mdStarts.join(',') : mdSim.error);
  check('mousedown 链路：下落窗口事件正常发出（window + land，无异常）',
    evsOf(mdSim.events, 'Airborne').some((e) => e.kind === 'window')
    && evsOf(mdSim.events, 'Airborne').some((e) => e.kind === 'land'), '');

  /* ---- 15.8 keydown(VK_W) + keydown(VK_SHIFT)：持续冲刺进入/结束（R-A9） ---- */
  const sprintSim = cmdSim('keydown(VK_W), keydown(VK_SHIFT), wait(0.8), keyup(VK_SHIFT)', '钟离', 99037);
  const sprintEv = evsOf(sprintSim.events, 'Sprint');
  check('keydown(VK_W)+keydown(VK_SHIFT)：dash 结束后仍按住 → 产生 Sprint(start)',
    sprintSim.ok === true && sprintEv.some((e) => e.kind === 'start'),
    sprintSim.ok ? sprintEv.map((e) => e.kind + '@' + e.frame).join(',') : sprintSim.error);
  check('持续冲刺：keyup(VK_SHIFT) → Sprint(end)，且体力低于开始值（25/s 在扣）',
    sprintEv.some((e) => e.kind === 'end')
    && sprintEv.find((e) => e.kind === 'start').stamina > sprintEv.find((e) => e.kind === 'end').stamina,
    sprintEv.map((e) => `${e.kind}@${e.frame}:${Number(e.stamina).toFixed(1)}`).join(','));
  check('持续冲刺期间有 dash 动作（瞬时冲刺是进入条件之一）',
    evsOf(sprintSim.events, 'ActionStart').some((e) => e.action === 'dash'), '');
}

/* ==================================================================== */
section('16) D13/Q45：爱可菲 e,e,e —— E 的 CD 内只释放 1 次（真实数据，R-H13）');
{
  // 用户复现：爱可菲动作 e,e,e（seed=12345、ping/ocr/ancient=80/65/55）。
  // 修复前：ActionStart(skill)@0.117s → CooldownStart(E)@0.483s（900 帧）→ ActionEnd@0.700s →
  //         缓冲的 E 被 _endAction 无条件放行 → ActionStart(skill)@0.700s → CooldownStart(E)@1.067s。
  const comboTeam = ['爱可菲', '芙宁娜', '枫原万叶', '茜特菈莉'];
  const eTriple = API.createAction({ name: 'E三连', character: '爱可菲', type: 4, action: 'e,e,e', ensureCast: false });
  eTriple.index = 99050;
  eTriple.conditionText = '';
  const comboRes = simulate({ info: { name: 'D13 复现' }, actions: [eTriple] }, comboTeam, { durationSec: 6 });
  check('D13：临时策略 ok=true（4 人队且爱可菲有时序数据）', comboRes.ok === true, comboRes.error || '');
  const skillStarts = evsOf(comboRes.events, 'ActionStart', (e) => e.action === 'skill' && e.char === '爱可菲');
  const eCds = evsOf(comboRes.events, 'CooldownStart', (e) => e.skill === 'E' && e.char === '爱可菲');
  check('D13：e,e,e 在 E 的 CD 内只释放 1 次（ActionStart(skill) 数 = CooldownStart(E) 数 = 1）',
    skillStarts.length > 0 && skillStarts.length === eCds.length && skillStarts.length === 1,
    `starts=${skillStarts.map((e) => e.t).join(',')} cds=${eCds.map((e) => e.t).join(',')}`);
  // 防御式再验一次：任意 skill ActionStart 不落在前一次 E 的 CD 窗口内（(cd.t, cd.t+frames)）
  const inCdStarts = [];
  for (const cd of eCds) {
    const cdEnd = cd.t + Math.round(Number(cd.frames) * 1000 / 60);
    for (const st of skillStarts) {
      if (st.t > cd.t && st.t < cdEnd) inCdStarts.push(`${st.t}ms ∈ (${cd.t}, ${cdEnd})`);
    }
  }
  check('D13：没有任何 skill ActionStart 落在前一次 E 的 CD 窗口内', inCdStarts.length === 0, inCdStarts.join('; '));
}

/* ==================================================================== */
section('17) D14/Q43：步行段第 2 段带方向 / 持续冲刺独立动作段（R-N5）');
{
  // 17.1 真实策略（编辑测试）：walk 命令由 keydown(w)/w(0.05) 触发 → ActionStart.dir = 1，轴第 2 段「向前移动」
  // P6 旧样例迁移：测试只依赖工作区 examples/ 下的新样例（旧《公式化锄地》不再被引用）
  const farmStrategy = readStrategy('编辑测试（仅作示例）.json');
  const farmTeam = ['茜特菈莉', '爱可菲', '芙宁娜', '枫原万叶'];
  const farmRes = simulate(farmStrategy, farmTeam, { durationSec: 60 });
  check('D14：真实策略（编辑测试）模拟成功', farmRes.ok === true, farmRes.error || '');
  const farmWalkStarts = evsOf(farmRes.events, 'ActionStart', (e) => e.action === 'walk');
  check('D14：真实策略里有 walk 动作且 ActionStart.dir 是八方向编号 1–8',
    farmWalkStarts.length > 0 && farmWalkStarts.every((e) => Number(e.dir) >= 1 && Number(e.dir) <= 8),
    `walk=${farmWalkStarts.length} dirs=${[...new Set(farmWalkStarts.map((e) => e.dir))].join(',')}`);
  const farmAx = tlBuildAxes(farmRes.events, { chars: farmRes.chars, durationMs: farmRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const walkSegs = farmAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments)
    .filter((s) => String(s.labelSegs[0] || '') === 'W');
  const dirCnRe = /^(向前|向右前|向右|向右后|向后|向左后|向左|向左前)移动$/;
  check('D14：动作轴步行段存在，且第 2 段是八方向中文（不输出英文）',
    walkSegs.length > 0 && walkSegs.every((s) => dirCnRe.test(String(s.labelSegs[1] || ''))),
    walkSegs.slice(0, 3).map((s) => s.labelSegs.join('·')).join(' | '));
  check('D14：不存在第 2 段只有「移动」的步行段', walkSegs.every((s) => String(s.labelSegs[1] || '') !== '移动'));
  check('D14：至少一条步行段是「W · 向前移动」', walkSegs.some((s) => s.labelSegs[0] === 'W' && s.labelSegs[1] === '向前移动'),
    walkSegs.length ? walkSegs[0].labelSegs.join(' · ') : '');

  // 17.2 旧事件兼容：tlAxesMoveText 支持数字编号 1–8 与 w/a/s/d 及 diag 组合（W/S、A/D 同按抵消）
  const moveText = g('tlAxesMoveText');
  check('D14：tlAxesMoveText 数字编号 → 中文（1 向前 / 2 右前 / 5 后 / 7 左）',
    moveText({ dir: 1 }) === '向前移动' && moveText({ dir: 2 }) === '向右前移动'
    && moveText({ dir: 5 }) === '向后移动' && moveText({ dir: 7 }) === '向左移动', '');
  check('D14：tlAxesMoveText 兼容 w/a/s/d 与组合写法（wd / w+d / w,a）',
    moveText({ dir: 'w' }) === '向前移动' && moveText({ dir: 'wd' }) === '向右前移动'
    && moveText({ dir: 'w+d' }) === '向右前移动' && moveText({ dir: 'w,a' }) === '向左前移动'
    && moveText({ dir: 'w+s' }) === '移动', '');

  // 17.3 真实引擎链路（keydown(W)+keydown(Shift)）产生的 Sprint start/end → 独立动作段
  const cmdTeam = ['恰斯卡', '芙宁娜', '枫原万叶', '钟离'];
  const sprintAction = API.createAction({ name: '持续冲刺', character: '钟离', type: 8, action: 'keydown(VK_W), keydown(VK_SHIFT), wait(0.8), keyup(VK_SHIFT)', ensureCast: false });
  sprintAction.index = 99061;
  sprintAction.conditionText = 't < 0.25';
  const sprintRes = simulate({ info: { name: '持续冲刺' }, actions: [sprintAction] }, cmdTeam, { durationSec: 4 });
  const sprintEvs = evsOf(sprintRes.events, 'Sprint');
  const sprintStartEv = sprintEvs.find((e) => e.kind === 'start');
  check('D14：持续冲刺 Sprint(start) 事件带 dir 编号（W → 1）',
    !!sprintStartEv && Number(sprintStartEv.dir) === 1, sprintStartEv ? `dir=${sprintStartEv.dir}` : '无 Sprint(start)');
  const sprintAx = tlBuildAxes(sprintRes.events, { chars: sprintRes.chars, durationMs: sprintRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const sprintSegs = sprintAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('sprint'));
  check('D14：持续冲刺画成独立动作段，labelSegs = [D, 持续向前冲刺]',
    sprintSegs.length > 0 && sprintSegs.every((s) => s.labelSegs[0] === 'D' && /^持续.+冲刺$/.test(String(s.labelSegs[1] || ''))),
    sprintSegs.map((s) => s.labelSegs.join(' · ')).join(' | '));
  check('D14：持续冲刺段 tooltip 含 时间 / 方向 / 体力 / 结束原因',
    sprintSegs.length > 0 && sprintSegs.every((s) => /时间：/.test(allTextOfSeg(s)) && /方向：/.test(allTextOfSeg(s))
      && /体力：/.test(allTextOfSeg(s)) && /结束原因：/.test(allTextOfSeg(s))), '');
  check('D14：持续冲刺段起点 = Sprint(start)、终点 = Sprint(end)',
    (() => {
      const endEv = sprintEvs.find((e) => e.kind === 'end');
      return sprintSegs.length > 0 && !!sprintStartEv && !!endEv
        && sprintSegs[0].startMs === sprintStartEv.t && sprintSegs[0].endMs === endEv.t;
    })(), sprintSegs.length && sprintEvs.length ? `${sprintSegs[0].startMs}-${sprintSegs[0].endMs}` : '');

  // 17.4 防御：没有 Sprint(end) 时画到模拟结束并标 truncated；同角色下一条 ActionStart 也能收尾
  const synthSprintEvs = [
    { t: 1000, type: 'Sprint', char: '测试者', kind: 'start', tMs: 1000, frame: 60, stamina: 200, dir: 5 },
  ];
  const synthSprintAx = tlBuildAxes(synthSprintEvs, { chars: [{ key: '测试者', name: '测试者', el: 2, slot: 0 }], durationMs: 3000 });
  const synthSprintSegs = synthSprintAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('sprint'));
  check('D14：无 Sprint(end) → 画到 durationMs 并标 truncated（方向仍带「向后冲刺」）',
    synthSprintSegs.length === 1 && synthSprintSegs[0].startMs === 1000 && synthSprintSegs[0].endMs === 3000
    && synthSprintSegs[0].flags.includes('truncated') && synthSprintSegs[0].labelSegs[1] === '持续向后冲刺',
    synthSprintSegs.length ? `${synthSprintSegs[0].labelSegs.join(' · ')} ${synthSprintSegs[0].startMs}-${synthSprintSegs[0].endMs} ${synthSprintSegs[0].flags.join(',')}` : '无段');
  const cutSprintEvs = [
    { t: 1000, type: 'Sprint', char: '测试者', kind: 'start', tMs: 1000, frame: 60, stamina: 200, dir: 3 },
    { t: 1500, type: 'ActionStart', char: '测试者', action: 'attack', frame: 90, startMs: 1500 },
  ];
  const cutSprintAx = tlBuildAxes(cutSprintEvs, { chars: [{ key: '测试者', name: '测试者', el: 2, slot: 0 }], durationMs: 3000 });
  const cutSprintSegs = cutSprintAx.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments)
    .filter((s) => (s.flags || []).includes('sprint'));
  check('D14：防御式收尾 —— 同角色下一条 ActionStart 把未结束的持续冲刺段截到该时刻',
    cutSprintSegs.length === 1 && cutSprintSegs[0].endMs === 1500 &&
    cutSprintSegs[0].labelSegs[1] === '持续向右冲刺',
    cutSprintSegs.length ? `${cutSprintSegs[0].labelSegs.join(' · ')} → ${cutSprintSegs[0].endMs}` : '无段');
}

/* ==================================================================== */
section('18) D15/Q44：切人决策时间双轴显示（R-N6）');
{
  const switchDecs = evsOf(fire.events, 'Decision', (e) => e.reason === 'switch');
  check('D15：真实策略切人决策事件带 switchFrom/switchTo（switchTo = char）',
    switchDecs.length > 0 && switchDecs.every((e) => !!e.switchFrom && !!e.switchTo && e.switchTo === e.char),
    `switch=${switchDecs.length}`);
  const commandRowsOf = (ch) => fireAxes.rows.filter((r) => r.lane === 'command' && (r.char === ch || r.charName === ch));
  const decSegsOf = (ch) => commandRowsOf(ch).flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision'));
  const cmdSegsOf = (ch) => commandRowsOf(ch).flatMap((r) => r.segments).filter((s) => !(s.flags || []).includes('decision'));
  // 时间区间一致：优先精确匹配；若被本角色命令段裁剪（命令段优先），首尾缺口必须由命令段覆盖
  const intervalMatches = (ch, st, en) => {
    const segs = decSegsOf(ch).filter((s) => s.startMs < en && s.endMs > st).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    if (!segs.length) return false;
    const segStart = segs[0].startMs, segEnd = segs[segs.length - 1].endMs;
    if (Math.abs(segStart - st) <= 1 && Math.abs(segEnd - en) <= 1) return true;
    const cmds = cmdSegsOf(ch);
    const startClipped = segStart > st + 1 && cmds.some((c) => c.startMs <= st + 1 && c.endMs >= segStart - 1);
    const endClipped = segEnd < en - 1 && cmds.some((c) => c.startMs <= segEnd + 1 && c.endMs >= en - 1);
    return startClipped && endClipped;
  };
  const d15Bad = [];
  for (const e of switchDecs) {
    const up = e.switchTo || e.char;
    const down = e.switchFrom;
    if (!up || !down) { d15Bad.push(`事件缺角色 @${e.tStart}`); continue; }
    if (!intervalMatches(up, e.tStart, e.tEnd)) d15Bad.push(`上场 ${up} 缺 ${e.tStart}-${e.tEnd}`);
    if (!intervalMatches(down, e.tStart, e.tEnd)) d15Bad.push(`下场 ${down} 缺 ${e.tStart}-${e.tEnd}`);
  }
  check('D15：每条切人决策都能在上场与下场两个角色的指令轴找到同一时段的决策段',
    d15Bad.length === 0, d15Bad.slice(0, 5).join('; '));
  // tooltip 补「下场 / 上场」；标题与第 2 段保持「决策 · 切人识别」
  const sampleDec = switchDecs[0];
  const sampleSeg = sampleDec ? decSegsOf(sampleDec.switchTo || sampleDec.char)
    .find((s) => s.startMs < sampleDec.tEnd && s.endMs > sampleDec.tStart) : null;
  check('D15：决策段 tooltip 补「下场：xx / 上场：xx」并保持「决策 · 切人识别」命名',
    !!sampleSeg && /下场：/.test(allTextOfSeg(sampleSeg)) && /上场：/.test(allTextOfSeg(sampleSeg))
    && sampleSeg.labelSegs[0] === '决策' && sampleSeg.labelSegs[1] === '切人识别',
    sampleSeg ? sampleSeg.tooltip.lines.slice(3, 7).join(' | ') : '');
  check('D15：决策段不遮挡同角色命令段（命令段优先的裁剪仍成立）', (() => {
    for (const row of fireAxes.rows.filter((r) => r.lane === 'command')) {
      const cmds = row.segments.filter((s) => !(s.flags || []).includes('decision'));
      for (const d of row.segments.filter((s) => (s.flags || []).includes('decision'))) {
        for (const c of cmds) if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) return false;
      }
    }
    return true;
  })(), '');
  // 合成：char 缺失的切人决策按 switchTo 兜底，且两行都生成（不产生 char 为空的段）
  const synthSwitchAx = tlBuildAxes([
    { t: 100, type: 'Decision', tStart: 100, tEnd: 300, reason: 'switch', switchFrom: '甲', switchTo: '乙' },
  ], { chars: [{ key: '甲', name: '甲', el: 0, slot: 0 }, { key: '乙', name: '乙', el: 0, slot: 1 }], durationMs: 1000 });
  const synthDecRows = ['甲', '乙'].map((ch) => synthSwitchAx.rows.filter((r) => r.lane === 'command' && r.char === ch)
    .flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision')));
  check('D15：char 缺失的切人决策按 switchTo 兜底，上场/下场两行都有 100–300ms 决策段',
    synthDecRows.every((segs) => segs.length === 1 && segs[0].startMs === 100 && segs[0].endMs === 300),
    synthDecRows.map((segs) => segs.map((s) => `${s.startMs}-${s.endMs}`).join(',')).join(' / '));
  // preActions 的战斗前切人同样双轴显示
  const preSwitchAction = API.createAction({ name: '等待', type: 9, action: 'wait(0.2)', ensureCast: false });
  preSwitchAction.index = 99060;
  preSwitchAction.conditionText = '';
  const preSwitchRes = simulate({
    info: { name: 'preAction切人', preActions: [{ character: '芙宁娜', cmd: 'e' }] },
    actions: [preSwitchAction],
  }, FIRE_TEAM, { durationSec: 4 });
  const preSwitchDec = evsOf(preSwitchRes.events, 'Decision', (e) => e.reason === 'switch' && /战斗前切人/.test(String(e.note || '')));
  check('D15：preActions 切人决策带 switchFrom（茜特菈莉）/ switchTo（芙宁娜）',
    preSwitchDec.length === 1 && preSwitchDec[0].switchFrom === '茜特菈莉' && preSwitchDec[0].switchTo === '芙宁娜',
    preSwitchDec.length ? `${preSwitchDec[0].switchFrom} → ${preSwitchDec[0].switchTo}` : '无');
  const preSwitchAx = tlBuildAxes(preSwitchRes.events, { chars: preSwitchRes.chars, durationMs: preSwitchRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const preDecRow = (ch) => preSwitchAx.rows.filter((r) => r.lane === 'command' && r.char === ch)
    .flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision'));
  const preDec0 = preSwitchDec[0];
  // v0.22 / axes：开场处理（reason='startup'）会并入其后第一条同目标行的决策段 —— 该段 startMs 提前到
  // startup.tStart（通常 0），endMs 不变。因此「下场（switchFrom）行」允许 startMs <= tStart，
  // 「上场（switchTo）行」区间必须保持 tStart–tEnd 不变（不要放宽其它断言）。
  const preDecSeg = (ch, allowStartupMerge) => preDecRow(ch).some((s) => {
    const startOk = allowStartupMerge ? (s.startMs <= preDec0.tStart + 1) : Math.abs(s.startMs - preDec0.tStart) <= 1;
    return startOk && Math.abs(s.endMs - preDec0.tEnd) <= 1;
  });
  check('D15：preActions 战斗前切人决策同时出现在上场与下场角色的指令轴',
    !!preDec0 && preDecSeg('芙宁娜', false) && preDecSeg('茜特菈莉', true),
    preDec0 ? `${preDec0.tStart}-${preDec0.tEnd}（茜特菈莉行允许被开场处理提前到 0）` : '无');
}

/* ==================================================================== */
section('19) D16/Q46：动作轴一致性回归（后台角色不执行动作 / 动作不跨换人 / 同角色不双动作）');
{
  const fgAtOf = (events, chars) => {
    const initial = chars[0] ? (chars[0].key || chars[0].name) : '';
    const ends = evsOf(events, 'SwitchEnd').map((e) => ({ t: e.t, to: e.to }));
    return (t) => {
      let cur = initial;
      for (const s of ends) { if (s.t <= t) cur = s.to; else break; }
      return cur;
    };
  };
  const consistency = (label, res) => {
    const evs = res.events;
    const fgAt = fgAtOf(evs, res.chars);
    const starts = evsOf(evs, 'ActionStart');
    const switchStarts = evsOf(evs, 'SwitchStart');
    const switchEnds = evsOf(evs, 'SwitchEnd');
    // 1) 所有动作开始都必须发生在前台角色身上
    const badBg = starts.filter((e) => e.char !== fgAt(e.t));
    check(`${label}：所有 ActionStart 都发生在前台角色身上（后台角色不会开始动作）`,
      badBg.length === 0, badBg.slice(0, 4).map((e) => `${e.char}@${e.t}`).join('; '));
    // 2) 换人开始的同一时刻不得开始新动作（D16 用户现象：换人与下场角色普攻同时执行）
    const sameMoment = starts.filter((e) => switchStarts.some((sw) => sw.t === e.t));
    check(`${label}：换人开始的同一时刻不会开始新动作（D16）`,
      sameMoment.length === 0, sameMoment.slice(0, 4).map((e) => `${e.char}:${e.action}@${e.t}`).join('; '));
    // 3) 没有动作跨过“换人完成”继续执行（后台角色不会继续动作）
    const open = new Map();
    const crossing = [];
    for (const e of evs) {
      if (e.type === 'ActionStart') open.set(e.char, e);
      else if (e.type === 'ActionEnd' && open.has(e.char)) {
        const s = open.get(e.char);
        open.delete(e.char);
        const bad = switchEnds.some((sw) => sw.t > s.t + 1 && sw.t < e.t - 1 && sw.from === s.char);
        if (bad) crossing.push(`${s.char} ${s.action} ${s.t}-${e.t}`);
      }
    }
    check(`${label}：没有动作跨过换人完成时刻继续执行（后台角色不继续执行动作）`,
      crossing.length === 0, crossing.slice(0, 3).join('; '));
    // 4) 同一角色同一时间只能有一个动作（不得“同时执行两种动作”）
    const active = new Map();
    const doubles = [];
    for (const e of evs) {
      if (e.type === 'ActionStart') {
        if (active.has(e.char)) doubles.push(`${e.char}@${e.t}`);
        active.set(e.char, e.t);
      } else if (e.type === 'ActionEnd') {
        active.delete(e.char);
      }
    }
    check(`${label}：同一角色不会同时执行两个动作`, doubles.length === 0, doubles.slice(0, 4).join('; '));
  };

  consistency('D16 真实《火芙万茜》', fire);
  const dragonRes = simulate(readStrategy('龙王单人.json'), ['那维莱特', '芙宁娜', '枫原万叶', '钟离']);
  consistency('D16 真实《龙王单人》', dragonRes);

  // 合成策略：连续普攻（后摇里必然出现预输入）→ 下一条动作要求切人；
  // 专门覆盖“普攻预输入 + 换人”的路径，断言换人不会把预输入放出来、后台不继续动作。
  const mk = (name, character, type, cmd, cond, idx) => {
    const a = API.createAction({ name, character, type, action: cmd, ensureCast: false });
    a.index = idx;
    a.conditionText = cond;
    return a;
  };
  const synth = {
    info: { name: '预输入换人' },
    actions: [
      mk('连打', '茜特菈莉', 6, 'attack(2)', 't < 3', 99060),
      mk('换人战技', '钟离', 1, 'e', 't > 2', 99061),
    ],
  };
  const synthTeam = ['茜特菈莉', '玛薇卡', '芙宁娜', '钟离'];
  const synthRes = simulate(synth, synthTeam, { durationSec: 8 });
  check('D16 合成：模拟成功并真的发生了切人', synthRes.ok === true && evsOf(synthRes.events, 'SwitchEnd').length > 0,
    synthRes.ok ? `切人 ${evsOf(synthRes.events, 'SwitchEnd').length}` : synthRes.error);
  consistency('D16 合成（连打 → 切人）', synthRes);
  // 换人前的普攻连段里，动作轴不得出现下场角色在换人后继续的段
  const synthSwitch = evsOf(synthRes.events, 'SwitchStart')[0];
  const synthStarts = evsOf(synthRes.events, 'ActionStart');
  check('D16 合成：换人后下场角色不再有新的 ActionStart',
    !synthSwitch || !synthStarts.some((e) => e.char === synthSwitch.from && e.t > synthSwitch.t),
    synthSwitch ? `from=${synthSwitch.from} 后续=${synthStarts.filter((e) => e.char === synthSwitch.from && e.t > synthSwitch.t).map((e) => `${e.action}@${e.t}`).join(',')}` : '无切人');
}

/* ==================================================================== */
section('20) v0.12/Q49–Q51：段 frames / 起止帧 tooltip / 动作轴 hitmark（发射帧）');
{
  // 手造事件即可（tlBuildAxes 纯逻辑）：帧号 = round(ms × 60 / 1000)，与引擎 tMs = round(frame × 1000 / 60) 互逆
  const fpsFrame = (ms) => Math.round(ms * 60 / 1000);
  const soloChar = [{ key: '测试者', name: '测试者', el: 1, slot: 0 }];
  const allSegs = (ax) => ax.rows.flatMap((r) => r.segments);
  const laneSegs = (ax, lane) => ax.rows.filter((r) => r.lane === lane).flatMap((r) => r.segments);
  const linesOf = (seg) => (seg && seg.tooltip && Array.isArray(seg.tooltip.lines)) ? seg.tooltip.lines.map(String) : [];
  const lineOf = (seg, prefix) => linesOf(seg).find((l) => l.startsWith(prefix)) || '';
  const idxOfLine = (seg, prefix) => linesOf(seg).findIndex((l) => l.startsWith(prefix));

  /* ---- 20.1 Q50：非投射物动作段在取消帧（同一 t、HitLaunch 先于 ActionEnd）的 hitmark 仍归属本段 ---- */
  const cancelEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 1, actionId: 1, frame: 0, startMs: 0 },
    // 第 20 帧 = 333ms；同 t 先发 HitLaunch 再发 ActionEnd（Q48：tick 先于动作切换）
    { t: 333, type: 'HitLaunch', char: '测试者', actionId: 1, ability: 'Normal 1', frame: 20, tMs: 333, snapshotFrame: 20, damageFrame: 20, projectile: false },
    { t: 333, type: 'ActionEnd', char: '测试者', action: 'attack', actionId: 1, endFrame: 20, endMs: 333, reason: 'cancel' },
  ];
  const cancelAx = tlBuildAxes(cancelEvs, { chars: soloChar, durationMs: 2000 });
  const cancelSeg = laneSegs(cancelAx, 'action').find((s) => s.startMs === 0);
  check('Q50：取消帧（同 t，HitLaunch 先于 ActionEnd）的 hitmark 仍归属本动作段（D18）',
    !!cancelSeg && Array.isArray(cancelSeg.hitmarks) && cancelSeg.hitmarks.length === 1
    && cancelSeg.hitmarks[0].frame === 20 && cancelSeg.hitmarks[0].projectile === false,
    cancelSeg ? JSON.stringify(cancelSeg.hitmarks) : '无动作段');
  check('Q50：非投射物 hitmark tooltip 写「击中时间：0.333s（第 20 帧）」（秒 + 帧）',
    !!cancelSeg && linesOf(cancelSeg).includes('击中时间：0.333s（第 20 帧）'),
    cancelSeg ? linesOf(cancelSeg).join(' | ') : '');
  check('Q50：旧的「命中：N 次」摘要行按 hitmark 计（1 次、无投射物），且 flags 含 hit',
    !!cancelSeg && linesOf(cancelSeg).includes('命中：1 次') && (cancelSeg.flags || []).includes('hit'),
    cancelSeg ? linesOf(cancelSeg).join(' | ') : '');
  check('Q50：英文 ability key 不输出到 tooltip（界面一律中文）',
    !!cancelSeg && !allTextOfSeg(cancelSeg).includes('Normal 1'),
    cancelSeg ? allTextOfSeg(cancelSeg).replace(/\n/g, ' | ') : '');

  /* ---- 20.2 Q49：frames 字段 + 起止帧行（紧跟「时间：」行之后，60fps） ---- */
  check('Q49：动作段 frames = round(ms×60/1000)（0–333ms → 第 0–20 帧）',
    !!cancelSeg && !!cancelSeg.frames
    && cancelSeg.frames.startFrame === fpsFrame(cancelSeg.startMs) && cancelSeg.frames.startFrame === 0
    && cancelSeg.frames.endFrame === fpsFrame(cancelSeg.endMs) && cancelSeg.frames.endFrame === 20,
    cancelSeg ? JSON.stringify(cancelSeg.frames) : '');
  const cancelTimeIdx = idxOfLine(cancelSeg, '时间：');
  const cancelFrameIdx = idxOfLine(cancelSeg, '起止帧：');
  check('Q49：起止帧行文本 = 「起止帧：第 0 帧 – 第 20 帧（60fps）」并紧跟「时间：」行',
    !!cancelSeg && lineOf(cancelSeg, '起止帧：') === '起止帧：第 0 帧 – 第 20 帧（60fps）'
    && cancelTimeIdx >= 0 && cancelFrameIdx === cancelTimeIdx + 1,
    cancelSeg ? `${cancelTimeIdx}/${cancelFrameIdx} ${lineOf(cancelSeg, '起止帧：')}` : '');
  check('Q49：起止帧行只出现一次（不重复追加）',
    !!cancelSeg && linesOf(cancelSeg).filter((l) => l.startsWith('起止帧：')).length === 1, '');

  /* ---- 20.2b Q77：指令轴帧号改 floor 口径（时间落入的帧；结束帧 = 段覆盖的最后一帧，不多算一帧） ---- */
  // 帧 N 覆盖 [N/60, (N+1)/60)：1.275s = 76.5 帧 → 第 76 帧（旧 round 口径显示第 77 帧）。
  const cmdFrameSegsOf = (ax) => laneSegs(ax, 'command').filter((s) => !(s.flags || []).includes('decision'));
  const q71CmdEvs = [
    // A：指令 1000–1275ms（起止都落在帧中间）
    { t: 1000, type: 'CommandStart', char: '测试者', actionId: 'q71a', index: 1, name: '开E', cmdIndex: 0, priority: 1, condition: '' },
    { t: 1275, type: 'CommandEnd', char: '测试者', actionId: 'q71a', index: 1, name: '开E', cmdIndex: 0, tMs: 1275, retries: 0, result: 'ok' },
    // B：指令 1275–1400ms（1275 是用户点名的案例；1400ms 恰为第 84 帧边界 → 最后覆盖帧是第 83 帧）
    { t: 1275, type: 'CommandStart', char: '测试者', actionId: 'q71b', index: 2, name: '开Q', cmdIndex: 0, priority: 2, condition: '' },
    { t: 1400, type: 'CommandEnd', char: '测试者', actionId: 'q71b', index: 2, name: '开Q', cmdIndex: 0, tMs: 1400, retries: 0, result: 'ok' },
  ];
  const q71CmdAx = tlBuildAxes(q71CmdEvs, { chars: soloChar, durationMs: 2000 });
  const q71CmdA = cmdFrameSegsOf(q71CmdAx).find((s) => s.startMs === 1000);
  const q71CmdB = cmdFrameSegsOf(q71CmdAx).find((s) => s.startMs === 1275);
  // 决策段单独构造（同一条指令行的另一段；不与命令段重叠，否则会被“命令优先”裁剪掉）
  const q71DecAx = tlBuildAxes([
    { t: 0, type: 'CommandStart', char: '测试者', actionId: 'q71c', index: 3, name: '开E', cmdIndex: 0, priority: 3, condition: '' },
    { t: 100, type: 'CommandEnd', char: '测试者', actionId: 'q71c', index: 3, name: '开E', cmdIndex: 0, tMs: 100, retries: 0, result: 'ok' },
    { t: 1275, type: 'Decision', char: '测试者', reason: 'no-hit', tStart: 1275, tEnd: 1400 },
  ], { chars: soloChar, durationMs: 2000 });
  const q71Dec = laneSegs(q71DecAx, 'command').find((s) => (s.flags || []).includes('decision'));
  check('Q77：指令段起始帧 = floor(ms×60/1000)（1000ms → 第 60 帧；1275ms → 第 76 帧，不是第 77 帧）',
    !!q71CmdA && q71CmdA.frames.startFrame === 60 && !!q71CmdB && q71CmdB.frames.startFrame === 76
    && lineOf(q71CmdB, '起止帧：').includes('第 76 帧 –'),
    q71CmdB ? `${JSON.stringify(q71CmdB.frames)} ${lineOf(q71CmdB, '起止帧：')}` : '无指令段');
  check('Q77：指令段结束帧 = ceil(ms×60/1000)−1（1275ms 中间 → 76；1400ms 恰在帧边界 → 83 而不是 84）',
    !!q71CmdA && q71CmdA.frames.endFrame === 76
    && !!q71CmdB && q71CmdB.frames.endFrame === 83
    && lineOf(q71CmdB, '起止帧：') === '起止帧：第 76 帧 – 第 83 帧（60fps）',
    q71CmdB ? lineOf(q71CmdB, '起止帧：') : '无指令段');
  check('Q77：指令轴 tooltip 起止帧不再比时刻所落入的帧多一帧（1.275s 案例：不出现「第 77 帧」作为起点）',
    !!q71CmdB && !/起止帧：第 77 帧/.test(lineOf(q71CmdB, '起止帧：')), q71CmdB ? lineOf(q71CmdB, '起止帧：') : '');
  check('Q77：决策段（同一指令行）同样用 floor 口径（1275–1400ms → 第 76–83 帧）',
    !!q71Dec && q71Dec.frames.startFrame === 76 && q71Dec.frames.endFrame === 83
    && lineOf(q71Dec, '起止帧：') === '起止帧：第 76 帧 – 第 83 帧（60fps）',
    q71Dec ? lineOf(q71Dec, '起止帧：') : '无决策段');
  // 动作轴保持 Q49 round 口径（用户只点名指令轴）：同样 1275–1400ms 的动作段 → 第 77–84 帧
  const q71ActAx = tlBuildAxes([
    { t: 1275, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 1, actionId: 9 },
    { t: 1400, type: 'ActionEnd', char: '测试者', action: 'attack', actionId: 9, endMs: 1400, reason: 'natural' },
  ], { chars: soloChar, durationMs: 2000 });
  const q71Act = laneSegs(q71ActAx, 'action').find((s) => s.startMs === 1275);
  check('Q77：动作轴仍用 Q49 round 口径（1275–1400ms → 第 77–84 帧，不扩大改动范围）',
    !!q71Act && q71Act.frames.startFrame === 77 && q71Act.frames.endFrame === 84,
    q71Act ? `${JSON.stringify(q71Act.frames)} ${lineOf(q71Act, '起止帧：')}` : '无动作段');

  /* ---- 20.3 Q53/Q50：投射物用 snapshot 帧（发射帧）做 hitmark；动作结束后的在途命中仍归原动作 ---- */
  const projEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'skill', actionId: 2, frame: 0, startMs: 0 },
    // 发射帧 10（167ms）、命中帧 30（500ms）
    { t: 167, type: 'HitLaunch', char: '测试者', actionId: 2, ability: 'Skill 1', frame: 10, tMs: 167, snapshotFrame: 10, damageFrame: 30, projectile: true },
    // 动作在发射后、命中前就结束了（被取消/换人）：命中事件出现在 ActionEnd 之后
    { t: 200, type: 'ActionEnd', char: '测试者', action: 'skill', actionId: 2, endFrame: 12, endMs: 200, reason: 'cancel' },
    { t: 500, type: 'Hit', char: '测试者', actionId: 2, ability: 'Skill 1', frame: 30, tMs: 500, snapshotFrame: 10, damageFrame: 30, projectile: true },
  ];
  const projAx = tlBuildAxes(projEvs, { chars: soloChar, durationMs: 2000 });
  const projSeg = laneSegs(projAx, 'action').find((s) => s.startMs === 0);
  check('Q53：投射物 hitmark 时间 = snapshot 帧（第 10 帧 / 167ms），不是命中帧（第 30 帧 / 500ms）',
    !!projSeg && Array.isArray(projSeg.hitmarks) && projSeg.hitmarks.length === 1
    && projSeg.hitmarks[0].frame === 10 && projSeg.hitmarks[0].tMs === 167 && projSeg.hitmarks[0].projectile === true,
    projSeg ? JSON.stringify(projSeg.hitmarks) : '无动作段');
  check('Q53：动作结束后才到的在途 Hit 仍归属原动作段，且与 HitLaunch 同一次 hitmark 只计 1 条',
    !!projSeg && projSeg.hitmarks.length === 1 && projSeg.flags.includes('projectile'),
    projSeg ? JSON.stringify(projSeg.hitmarks) : '');
  check('Q50：投射物 tooltip 写「发射时间：0.167s（第 10 帧）」，不把命中帧写成 hitmark 时间',
    !!projSeg && linesOf(projSeg).includes('发射时间：0.167s（第 10 帧）')
    && !linesOf(projSeg).some((l) => /击中时间：.*第 30 帧/.test(l)),
    projSeg ? linesOf(projSeg).join(' | ') : '');
  check('Q50：投射物摘要行按 hitmark 计「命中：1 次（含投射物 1 次）」',
    !!projSeg && linesOf(projSeg).includes('命中：1 次（含投射物 1 次）'),
    projSeg ? linesOf(projSeg).join(' | ') : '');

  /* ---- 20.4 Q50：多次 hitmark 按 tMs 升序逐条列出 ---- */
  const multiEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 2, actionId: 3, frame: 0, startMs: 0 },
    { t: 200, type: 'HitLaunch', char: '测试者', actionId: 3, frame: 12, tMs: 200, snapshotFrame: 12, damageFrame: 12, projectile: false },
    { t: 350, type: 'HitLaunch', char: '测试者', actionId: 3, frame: 21, tMs: 350, snapshotFrame: 21, damageFrame: 21, projectile: false },
    { t: 600, type: 'ActionEnd', char: '测试者', action: 'attack', actionId: 3, endFrame: 36, endMs: 600, reason: 'natural' },
  ];
  const multiAx = tlBuildAxes(multiEvs, { chars: soloChar, durationMs: 2000 });
  const multiSeg = laneSegs(multiAx, 'action').find((s) => s.startMs === 0);
  check('Q50：多段命中逐条列出、按 tMs 升序（0.200s → 0.350s）',
    !!multiSeg && multiSeg.hitmarks.length === 2
    && multiSeg.hitmarks[0].tMs < multiSeg.hitmarks[1].tMs
    && multiSeg.hitmarks[0].frame === 12 && multiSeg.hitmarks[1].frame === 21,
    multiSeg ? JSON.stringify(multiSeg.hitmarks) : '');
  check('Q50：多段命中 tooltip 两条「击中时间」都同时给秒与帧',
    !!multiSeg && linesOf(multiSeg).includes('击中时间：0.200s（第 12 帧）')
    && linesOf(multiSeg).includes('击中时间：0.350s（第 21 帧）'),
    multiSeg ? linesOf(multiSeg).join(' | ') : '');

  /* ---- 20.4b Q50：同一帧的多次 hitmark（多枚投射物齐射）合并成一条并标 ×N（避免 tooltip 刷屏/竖线重叠） ---- */
  const burstEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'burst', actionId: 4, frame: 0, startMs: 0 },
    { t: 500, type: 'HitLaunch', char: '测试者', actionId: 4, frame: 30, tMs: 500, snapshotFrame: 30, damageFrame: 50, projectile: true },
    { t: 500, type: 'HitLaunch', char: '测试者', actionId: 4, frame: 30, tMs: 500, snapshotFrame: 30, damageFrame: 50, projectile: true },
    { t: 500, type: 'HitLaunch', char: '测试者', actionId: 4, frame: 30, tMs: 500, snapshotFrame: 30, damageFrame: 50, projectile: true },
    { t: 700, type: 'HitLaunch', char: '测试者', actionId: 4, frame: 42, tMs: 700, snapshotFrame: 42, damageFrame: 42, projectile: false },
    { t: 900, type: 'ActionEnd', char: '测试者', action: 'burst', actionId: 4, endFrame: 54, endMs: 900, reason: 'natural' },
  ];
  const burstAx = tlBuildAxes(burstEvs, { chars: soloChar, durationMs: 2000 });
  const burstSeg = laneSegs(burstAx, 'action').find((s) => s.startMs === 0);
  check('Q50：同帧 3 条投射物 hitmark 合并为「发射时间：0.500s（第 30 帧）×3」一条',
    !!burstSeg && Array.isArray(burstSeg.hitmarks) && burstSeg.hitmarks.length === 4
    && linesOf(burstSeg).filter((l) => l.startsWith('发射时间：')).length === 1
    && linesOf(burstSeg).includes('发射时间：0.500s（第 30 帧）×3'),
    burstSeg ? linesOf(burstSeg).join(' | ') : '');
  check('Q50：同帧合并不影响其它帧的 hitmark 行（0.700s 非投射物仍单独一条）',
    !!burstSeg && linesOf(burstSeg).includes('击中时间：0.700s（第 42 帧）')
    && /命中：4 次（含投射物 3 次）/.test(allTextOfSeg(burstSeg)),
    burstSeg ? linesOf(burstSeg).join(' | ') : '');

  /* ---- 20.5 Q49：增益轴 / CD 轴起止帧；CD reset 修剪后 endFrame 正确；增益轴不挂 hitmark（Q52） ---- */
  const q49Buffs = { 'test-buff': { n: '测试效果', kind: 'status', cat: 'Q' } };
  const buffCdEvs = [
    { t: 0, type: 'CooldownStart', char: '测试者', skill: 'E', frames: 300, tMs: 0 },   // 0 → 5000ms
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'test-buff', kind: 'status', durationFrames: 120 }, // 1000 → 3000ms
    { t: 1000, type: 'CooldownReset', char: '测试者', skill: 'E', tMs: 1000, frame: 60 }, // 修剪到 1000ms
  ];
  const buffCdAx = tlBuildAxes(buffCdEvs, { chars: soloChar, durationMs: 5000, buffs: q49Buffs });
  const q49BuffSegs = laneSegs(buffCdAx, 'buff');
  const q49CdSegs = laneSegs(buffCdAx, 'cd');
  check('Q49：增益轴段 frames（1000–3000ms → 第 60–180 帧）',
    q49BuffSegs.length === 1 && !!q49BuffSegs[0].frames
    && q49BuffSegs[0].frames.startFrame === 60 && q49BuffSegs[0].frames.endFrame === 180,
    q49BuffSegs.length ? JSON.stringify(q49BuffSegs[0].frames) : '增益段 0');
  check('Q49：增益轴 tooltip 含「起止帧：第 60 帧 – 第 180 帧（60fps）」且紧跟「时间：」行',
    q49BuffSegs.length === 1
    && lineOf(q49BuffSegs[0], '起止帧：') === '起止帧：第 60 帧 – 第 180 帧（60fps）'
    && idxOfLine(q49BuffSegs[0], '起止帧：') === idxOfLine(q49BuffSegs[0], '时间：') + 1,
    q49BuffSegs.length ? q49BuffSegs[0].tooltip.lines.join(' | ') : '');
  check('Q52/Q57：没有 TL_FXHITS 数据的状态键不挂 hitmarks',
    q49BuffSegs.length === 1
    && (!Array.isArray(q49BuffSegs[0].hitmarks) || q49BuffSegs[0].hitmarks.length === 0)
    && !/击中时间：|发射时间：|效果命中/.test(allTextOfSeg(q49BuffSegs[0])), '');
  check('Q49：CD 轴 CooldownReset 修剪后 frames.endFrame = round(1000ms×60/1000) = 60（帧号跟着最终 endMs 走）',
    q49CdSegs.length === 1 && q49CdSegs[0].endMs === 1000 && !!q49CdSegs[0].frames
    && q49CdSegs[0].frames.startFrame === 0 && q49CdSegs[0].frames.endFrame === 60,
    q49CdSegs.length ? `${q49CdSegs[0].startMs}-${q49CdSegs[0].endMs} ${JSON.stringify(q49CdSegs[0].frames)}` : 'CD 段 0');
  check('Q49：CD 轴 tooltip 起止帧行 = 「起止帧：第 0 帧 – 第 60 帧（60fps）」（未截断不带（截断））',
    q49CdSegs.length === 1
    && lineOf(q49CdSegs[0], '起止帧：') === '起止帧：第 0 帧 – 第 60 帧（60fps）',
    q49CdSegs.length ? q49CdSegs[0].tooltip.lines.join(' | ') : '');
  check('Q49：所有轴所有段都有数值型 frames:{startFrame,endFrame}（= round(ms×60/1000)）',
    allSegs(buffCdAx).length > 0 && allSegs(buffCdAx).every((s) => !!s.frames
      && Number.isFinite(s.frames.startFrame) && Number.isFinite(s.frames.endFrame)
      && s.frames.startFrame === fpsFrame(s.startMs) && s.frames.endFrame === fpsFrame(s.endMs)),
    allSegs(buffCdAx).map((s) => JSON.stringify(s.frames)).join(','));

  /* ---- 20.6 Q49：truncated 段起止帧行尾加「（截断）」，帧号用截断后的 endMs ---- */
  const truncEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 1, actionId: 8, frame: 0, startMs: 0 },
    { t: 500, type: 'StatusAdd', char: '测试者', key: 'test-buff', kind: 'status', durationFrames: 600 }, // 500+10000 > durationMs
    { t: 3000, type: 'ActionEnd', char: '测试者', action: 'attack', actionId: 8, endFrame: 180, endMs: 3000, reason: 'natural' },
  ];
  const truncAx = tlBuildAxes(truncEvs, { chars: soloChar, durationMs: 1000, buffs: q49Buffs });
  const truncActionSeg = laneSegs(truncAx, 'action').find((s) => (s.flags || []).includes('truncated'));
  const truncBuffSeg = laneSegs(truncAx, 'buff').find((s) => (s.flags || []).includes('truncated'));
  check('Q49：截断动作段 frames 用截断后的 endMs（0–1000ms → 第 0–60 帧）',
    !!truncActionSeg && truncActionSeg.frames.startFrame === 0 && truncActionSeg.frames.endFrame === 60,
    truncActionSeg ? JSON.stringify(truncActionSeg.frames) : '无截断动作段');
  check('Q49：截断动作段起止帧行尾带「（截断）」',
    !!truncActionSeg && lineOf(truncActionSeg, '起止帧：') === '起止帧：第 0 帧 – 第 60 帧（60fps）（截断）',
    truncActionSeg ? lineOf(truncActionSeg, '起止帧：') : '');
  check('Q49：截断增益段同样带「（截断）」且 endFrame 用截断后的 60',
    !!truncBuffSeg && truncBuffSeg.frames.endFrame === 60
    && lineOf(truncBuffSeg, '起止帧：') === '起止帧：第 30 帧 – 第 60 帧（60fps）（截断）',
    truncBuffSeg ? `${JSON.stringify(truncBuffSeg.frames)} ${lineOf(truncBuffSeg, '起止帧：')}` : '无截断增益段');

  /* ---- 20.7 Q50：没有 actionId 的手工事件按事件顺序 / 时间窗（含 endMs）兜底归属 ---- */
  const fallbackEvs = [
    { t: 0, type: 'ActionStart', char: '测试者', action: 'attack', normalIndex: 1, frame: 0, startMs: 0 },
    { t: 100, type: 'Hit', char: '测试者', frame: 6, tMs: 100 },            // 无 actionId：落在打开中的普攻段
    { t: 200, type: 'ActionEnd', char: '测试者', action: 'attack', endMs: 200, reason: 'natural' },
    { t: 250, type: 'ActionStart', char: '测试者', action: 'skill', frame: 15, startMs: 250 },
    { t: 400, type: 'ActionEnd', char: '测试者', action: 'skill', endMs: 400, reason: 'cancel' },
    // 同 t 且 ActionEnd 排在前面 → 事件顺序无打开动作，按时间窗兜底（末帧含 endMs）
    { t: 400, type: 'Hit', char: '测试者', frame: 24, tMs: 400 },
  ];
  const fallbackAx = tlBuildAxes(fallbackEvs, { chars: soloChar, durationMs: 2000 });
  const fbSegs = laneSegs(fallbackAx, 'action').filter((s) => s.cat === '');
  const fbAttack = fbSegs.find((s) => s.startMs === 0);
  const fbSkill = fbSegs.find((s) => s.startMs === 250);
  check('Q50：没有 actionId 的手工事件按事件顺序归给该角色当时打开中的动作段',
    !!fbAttack && fbAttack.hitmarks.length === 1 && fbAttack.hitmarks[0].frame === 6,
    fbAttack ? JSON.stringify(fbAttack.hitmarks) : '无普攻段');
  check('Q50：动作已结束后同 t 的 Hit 按时间窗（含 endMs）归给刚结束的动作段',
    !!fbSkill && fbSkill.hitmarks.length === 1 && fbSkill.hitmarks[0].frame === 24,
    fbSkill ? JSON.stringify(fbSkill.hitmarks) : '无战技段');

  /* ---- 20.8 Q50/Q52：虚拟受击段不挂 hitmark，但同样有 frames / 起止帧行 ---- */
  const virtualEvs = [
    { t: 0, type: 'EnemyAttack', target: '测试者', tMs: 0, dmgPct: 40, intervalMs: 5000, result: 'hit' },
    { t: 0, type: 'HitstunStart', char: '测试者', tMs: 0, frame: 0, durationFrames: 60, heavy: false, dmgPct: 40, attackResult: 'hit' },
    { t: 100, type: 'Hit', char: '测试者', frame: 6, tMs: 100 },   // 受击段内，但该角色没有打开的动作 → 不归属
    { t: 1000, type: 'HitstunEnd', char: '测试者', tMs: 1000, frame: 60, reason: 'expire' },
  ];
  const virtualAx = tlBuildAxes(virtualEvs, { chars: soloChar, durationMs: 3000 });
  const virtualSeg = laneSegs(virtualAx, 'action').find((s) => (s.flags || []).includes('hitstun'));
  check('Q50：虚拟受击段不挂 hitmarks、不输出击中/发射时间',
    !!virtualSeg && (!Array.isArray(virtualSeg.hitmarks) || virtualSeg.hitmarks.length === 0)
    && !/击中时间：|发射时间：|命中：/.test(allTextOfSeg(virtualSeg)), '');
  check('Q49：虚拟受击段也有 frames / 起止帧行（0–1000ms → 第 0–60 帧）',
    !!virtualSeg && virtualSeg.frames.startFrame === 0 && virtualSeg.frames.endFrame === 60
    && lineOf(virtualSeg, '起止帧：') === '起止帧：第 0 帧 – 第 60 帧（60fps）',
    virtualSeg ? `${JSON.stringify(virtualSeg.frames)} ${lineOf(virtualSeg, '起止帧：')}` : '');

  /* ---- 20.9 真实《火芙万茜》：动作段 hitmark 与引擎 HitLaunch 事件一致（集成回归） ---- */
  const realActionSegs = fireAxes.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments).filter((s) => s.cat === '');
  const realHm = realActionSegs.flatMap((s) => Array.isArray(s.hitmarks) ? s.hitmarks : []);
  const realLaunches = evsOf(fire.events, 'HitLaunch');
  check('Q50：真实《火芙万茜》动作段 hitmark 总数 = HitLaunch 事件数（每次发射/击中都能归属到动作段）',
    realLaunches.length > 0 && realHm.length === realLaunches.length, `${realHm.length}/${realLaunches.length}`);
  const realProjLaunches = realLaunches.filter((e) => e.projectile === true && Number(e.snapshotFrame) !== Number(e.damageFrame));
  check('Q53：真实数据的投射物 hitmark 帧 = HitLaunch.snapshotFrame（发射帧，不是 damageFrame）',
    realProjLaunches.length > 0 && realProjLaunches.every((e) => realHm.some((h) => h.projectile
      && h.frame === Number(e.snapshotFrame) && h.tMs === Math.round(Number(e.snapshotFrame) * 1000 / 60))),
    `投射物发射 ${realProjLaunches.length}`);
  check('Q50：真实动作段 hitmark 的 tMs 与 frame 互逆（round(tMs×60/1000) = frame）',
    realHm.length > 0 && realHm.every((h) => Math.round(h.tMs * 60 / 1000) === h.frame), `hitmark ${realHm.length}`);
  const realSegsAll = fireAxes.rows.flatMap((r) => r.segments);
  check('Q49：真实《火芙万茜》每条轴段都有 frames 与「起止帧」tooltip 行（无遗漏）',
    realSegsAll.length > 0 && realSegsAll.every((s) => !!s.frames
      && (s.tooltip.lines || []).some((l) => String(l).startsWith('起止帧：'))),
    `段 ${realSegsAll.length}`);
}

/* ==================================================================== */
section('21) v0.13/Q55/R-B2：offAxis（引擎照常施加、增益轴过滤）');
{
  const msOfFrame = (f) => Math.round(Number(f) * 1000 / 60);
  const buffSegsOf = (ax) => ax.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  const allSegsOf = (ax) => ax.rows.flatMap((r) => r.segments);
  const textOfSeg = (seg) => [
    seg.tooltip && seg.tooltip.title ? seg.tooltip.title : '',
    ...((seg.tooltip && seg.tooltip.lines) || []),
    ...(seg.labelSegs || []),
  ].join('\n');
  const q55Buffs = {
    'q55-main': { n: '主要效果', kind: 'status', cat: 'Q' },
    'q55-sub': { n: '次要效果', kind: 'status', cat: 'Q' },
  };
  const q55Char = [{ key: '测试者', name: '测试者', el: 1, slot: 0 }];
  const isOffAxisEf = (e) => Array.isArray(e) && e.length > 5 && (Number(e[5]) | 0) === 1;

  /* ---- 21.1 fixture：offAxis StatusAdd 不出段；其 StatusRemove 不产生孤立段 ---- */
  const q55Ax = tlBuildAxes([
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'q55-main', kind: 'status', durationFrames: 600 },
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'q55-sub', kind: 'status', durationFrames: 600, offAxis: true },
    { t: 3000, type: 'StatusRemove', char: '测试者', key: 'q55-sub', reason: 'expire' },
    { t: 3000, type: 'StatusRemove', char: '测试者', key: 'q55-main', reason: 'expire' },
  ], { chars: q55Char, durationMs: 20000, buffs: q55Buffs });
  const q55Segs = buffSegsOf(q55Ax);
  check('Q55：offAxis StatusAdd 不生成增益轴段（只出主要效果 1 条）',
    q55Segs.length === 1 && q55Segs[0].labelSegs[1] === '主要效果',
    q55Segs.map((s) => s.labelSegs.join('|')).join(' ; '));
  check('Q55：非 offAxis 段行为不变（1000–3000ms 正常配对移除、结束帧 180）',
    q55Segs.length === 1 && q55Segs[0].startMs === 1000 && q55Segs[0].endMs === 3000
    && !!q55Segs[0].frames && q55Segs[0].frames.endFrame === 180,
    q55Segs.length ? `${q55Segs[0].startMs}-${q55Segs[0].endMs} ${JSON.stringify(q55Segs[0].frames)}` : '无段');
  check('Q55：offAxis 的 StatusRemove 不产生孤立段 / 0 长空段',
    buffSegsOf(q55Ax).every((s) => s.endMs > s.startMs));
  check('Q55：offAxis 名称不出现在任何轴的段 label/tooltip 里',
    !allSegsOf(q55Ax).some((s) => textOfSeg(s).includes('次要效果')));
  check('Q55：诊断说明隐藏了 1 个 offAxis 次要效果',
    q55Ax.diagnostics.some((d) => /offAxis/.test(d.text) && /1 个次要效果/.test(d.text)),
    q55Ax.diagnostics.map((d) => d.text).join(' | '));

  /* ---- 21.2 T18/T19：同 key 被 offAxis 版本刷新 → 旧段截到刷新时刻，offAxis 段不画；普通段不误收 ---- */
  const q55RefAx = tlBuildAxes([
    { t: 1000, type: 'StatusAdd', char: '测试者', key: 'q55-main', kind: 'status', durationFrames: 6000 },
    { t: 3000, type: 'StatusAdd', char: '测试者', key: 'q55-main', kind: 'status', durationFrames: 6000, offAxis: true },
    { t: 5000, type: 'StatusRemove', char: '测试者', key: 'q55-main', reason: 'expire' },
  ], { chars: q55Char, durationMs: 20000, buffs: q55Buffs });
  const q55RefSegs = buffSegsOf(q55RefAx);
  check('Q55/T18：offAxis 刷新只把旧段截到刷新时刻（1 段、1000–3000ms；offAxis 段不画）',
    q55RefSegs.length === 1 && q55RefSegs[0].startMs === 1000 && q55RefSegs[0].endMs === 3000,
    q55RefSegs.map((s) => `${s.startMs}-${s.endMs}`).join(','));
  check('Q55/T18：offAxis 的 StatusRemove 不会误收普通段（不产生 3000–5000 的段）',
    q55RefSegs.length === 1 && !q55RefSegs.some((s) => s.startMs === 3000));

  /* ---- 21.3 真实数据：offAxis 统计 + 引擎照常施加 + 增益轴同类别只显示主要效果 ---- */
  const TALENT_CATS = new Set(['A', 'E', 'Q', 'T4', 'T5']);
  const stat = { actions: 0, cons: 0, chars: new Set(), keys: new Set(), cats: {} };
  const noteStat = (aName, efs, isCons) => {
    for (const e of efs || []) {
      if (!isOffAxisEf(e)) continue;
      if (isCons) stat.cons++; else stat.actions++;
      if (aName) stat.chars.add(aName);
      stat.keys.add(TL_STATUS_KEYS[e[0]]);
      const st = TL_STATUSES[TL_STATUS_KEYS[e[0]]] || {};
      if (st.cat) stat.cats[st.cat] = (stat.cats[st.cat] || 0) + 1;
    }
  };
  for (const a of API.TL_ACTIONS || []) noteStat(a.c, a.ef, false);
  for (const chName of Object.keys(API.TL_CONS || {})) {
    for (const lv of Object.keys(API.TL_CONS[chName] || {})) {
      for (const ent of (API.TL_CONS[chName][lv] || [])) {
        for (const chg of (ent && ent.ch) || []) {
          if (chg && (chg.field === 'effects' || chg.field === 'ef')) noteStat(null, chg.to, true);
        }
      }
    }
  }
  if (stat.actions + stat.cons === 0) {
    console.log('  · 当前 data_timeline.js 仍是旧数据（ef 全 5 元组、无 offAxis）：跳过真实数据 offAxis 用例，待数据代理产出后补跑');
  } else {
    check('Q55 真实数据：TL_ACTIONS/TL_CONS 含 offAxis 条目（>0）', stat.actions > 0,
      `actions=${stat.actions} cons=${stat.cons} keys=${stat.keys.size} chars=${stat.chars.size}`);
    console.log(`  · 真实数据 offAxis 统计：动作 ef=${stat.actions}、命座 ef=${stat.cons}、status_key=${stat.keys.size}、`
      + `角色=${stat.chars.size}、类别=${JSON.stringify(stat.cats)}`);

    // 找一个“同类别同时有主要效果 + offAxis”的真实 tap 技能/爆发变体，直接起 world 模拟（不依赖调度器）。
    // 只挑 start_delay ≤ animation_length 的条目：动作结束后才到期的 effectAdd 会被引擎按 D18/Q53 作废
    // （这是既有语义，不是 offAxis 引入的），不满足就无法验证“状态照常施加”。
    let cand = null;
    for (const a of API.TL_ACTIONS || []) {
      if (!(a.a === 'skill' || a.a === 'burst') || String(a.p || '') !== '') continue;
      if (/旅行者|奇偶/.test(String(a.c || '')) || !TL_CHARS[a.c]) continue;
      const efs = a.ef || [];
      const al = Number(a.al) || 0;
      for (const e of efs) {
        if (!isOffAxisEf(e) || (Number(e[1]) || 0) > al) continue;
        const offMeta = TL_STATUSES[TL_STATUS_KEYS[e[0]]];
        if (!offMeta || !offMeta.n || !TALENT_CATS.has(offMeta.cat)) continue;
        const mainEf = efs.find((o) => {
          if (o === e || isOffAxisEf(o) || (Number(o[1]) || 0) > al) return false;
          const m = TL_STATUSES[TL_STATUS_KEYS[o[0]]];
          return !!m && m.cat === offMeta.cat && m.n && m.n !== offMeta.n;
        });
        if (!mainEf) continue;
        cand = {
          v: a, offKey: TL_STATUS_KEYS[e[0]], offMeta,
          mainKey: TL_STATUS_KEYS[mainEf[0]], mainMeta: TL_STATUSES[TL_STATUS_KEYS[mainEf[0]]],
        };
        break;
      }
      if (cand) break;
    }
    if (!cand) {
      console.log('  · 没有“同类别主要效果 + offAxis”的 tap 技能/爆发变体可直接模拟：改用真实 status key 手工事件覆盖增益轴过滤');
    } else {
      const settings = tlNormalizeSettings({
        ping: { min: 80, avg: 80, max: 80 }, ocr: { min: 65, avg: 65, max: 65 },
        ancient: { min: 55, avg: 55, max: 55 }, startSlot: 1, durationSec: 12,
        transfer: { min: 10, avg: 10, max: 10 },
      });
      const rec = new API.TLRecorder();
      const world = new API.TLWorld({
        chars: [{ key: cand.v.c, cons: 0, er: 200, energyStartPct: 1, hpMax: 20000 }],
        settings, seed: 1, rec,
      });
      const wc = world.chars[0];
      wc.invincibleUntil = 1e9;     // 无敌：避免受击打断动作
      wc.energy = 1e9;              // 保证候选是 burst 时 Q 就绪
      for (const evt of world._sched || []) if (evt.kind === 'enemyAttack') evt.dead = true;
      // 该真实变体放到候选首位并清空 status_contexts → tap 输入一定选中它（ef/数据本身不改）
      const wantNi = cand.v.a === 'attack' ? (Number(cand.v.ni) | 0) : 0;
      const at = wc.variants.findIndex((v) => v.a === cand.v.a && String(v.p || '') === String(cand.v.p || '')
        && (cand.v.a !== 'attack' || (Number(v.ni) | 0) === wantNi));
      check('Q55 真实数据：TLWorld 里能找到该真实变体', at >= 0, `${cand.v.c}/${cand.v.a}`);
      if (at >= 0) {
        const target = wc.variants[at];
        wc.variants.splice(at, 1);
        target.sc = [];
        wc.variants.unshift(target);
        if (cand.v.a === 'skill') world.queueTap('E', 0);
        else world.queueTap('Q', 0);
        let sawStatus = false;
        for (let f = 0; f <= 900; f += 10) {
          world.advanceTo(msOfFrame(f));
          if (world.charState(wc.key).statuses.has(cand.offKey)) sawStatus = true;
        }
        const adds = rec.events.filter((e) => e.type === 'StatusAdd');
        const offAdds = adds.filter((e) => e.key === cand.offKey);
        const mainAdds = adds.filter((e) => e.key === cand.mainKey);
        check('Q55 真实数据：offAxis 状态照常被引擎施加（StatusAdd.offAxis === true）',
          offAdds.length >= 1 && offAdds.every((e) => e.offAxis === true),
          `n=${offAdds.length}`);
        check('Q55 真实数据：同一动作也施加了主要效果（普通 StatusAdd.offAxis === false）',
          mainAdds.length >= 1 && mainAdds.every((e) => e.offAxis === false),
          `n=${mainAdds.length}`);
        check('Q55 真实数据：offAxis 状态确实进入 world 状态表（模拟中某一时刻可查到）', sawStatus,
          `${cand.offKey} saw=${sawStatus}`);
        const axOpts = {
          chars: [{ key: wc.key, name: wc.name, el: wc.el, slot: 0, cons: 0 }],
          durationMs: 12000, buffs: TL_STATUSES, charsData: TL_CHARS,
        };
        const ax = tlBuildAxes(rec.events, axOpts);
        const catSegs = ax.rows.filter((r) => r.lane === 'buff' && r.char === wc.key && r.cat === cand.offMeta.cat)
          .flatMap((r) => r.segments);
        check('Q55 真实数据：增益轴同类别行只显示主要效果名（offAxis 名字不出段）',
          catSegs.some((s) => s.labelSegs[1] === cand.mainMeta.n)
          && !catSegs.some((s) => s.labelSegs[1] === cand.offMeta.n),
          catSegs.map((s) => s.labelSegs.join('|')).join(' ; '));
        // 证明是“轴侧过滤”而不是数据里没有这条：去掉 offAxis 标记后该效果会出段
        const noFlagEvs = rec.events.map((e) => (e.type === 'StatusAdd' && e.offAxis === true)
          ? Object.assign({}, e, { offAxis: false }) : e);
        const axNoFlag = tlBuildAxes(noFlagEvs, axOpts);
        check('Q55 真实数据：证明是轴侧过滤——去掉 offAxis 标记后该效果会出增益轴段',
          buffSegsOf(axNoFlag).some((s) => s.labelSegs[1] === cand.offMeta.n),
          buffSegsOf(axNoFlag).map((s) => s.labelSegs.join('|')).join(' ; '));
        // 其它轴不消费 offAxis：动作 / 指令 / CD 轴与去掉标记时完全一致
        const laneRows = (a, lane) => JSON.stringify(a.rows.filter((r) => r.lane === lane));
        check('Q55 真实数据：动作轴 / 指令轴 / CD 轴不消费 offAxis（与去掉标记时一致）',
          ['action', 'command', 'cd'].every((lane) => laneRows(ax, lane) === laneRows(axNoFlag, lane)),
          ['action', 'command', 'cd'].filter((lane) => laneRows(ax, lane) !== laneRows(axNoFlag, lane)).join(','));
      }
    }

    // 用真实 status_key 的手工事件再覆盖一次“offAxis 不出段”（不依赖变体选择 / status_contexts）
    const offKeyAny = [...stat.keys][0];
    const offMetaAny = TL_STATUSES[offKeyAny];
    let mainKeyAny = null, mainMetaAny = null;
    if (offMetaAny && offMetaAny.cat) {
      for (const a of API.TL_ACTIONS || []) {
        const efs = a.ef || [];
        const offE = efs.find((e) => isOffAxisEf(e) && TL_STATUS_KEYS[e[0]] === offKeyAny);
        if (!offE) continue;
        const m = efs.find((o) => !isOffAxisEf(o)
          && (TL_STATUSES[TL_STATUS_KEYS[o[0]]] || {}).cat === offMetaAny.cat);
        if (m) { mainKeyAny = TL_STATUS_KEYS[m[0]]; mainMetaAny = TL_STATUSES[mainKeyAny]; break; }
      }
    }
    if (offMetaAny) {
      const synthEvs = [
        { t: 1000, type: 'StatusAdd', char: '测试者', key: offKeyAny, kind: offMetaAny.kind || 'status', durationFrames: 600, offAxis: true },
        { t: 2000, type: 'StatusRemove', char: '测试者', key: offKeyAny, reason: 'expire' },
      ];
      if (mainKeyAny) {
        synthEvs.push({ t: 1000, type: 'StatusAdd', char: '测试者', key: mainKeyAny, kind: (mainMetaAny && mainMetaAny.kind) || 'status', durationFrames: 600 });
      }
      const synthAx = tlBuildAxes(synthEvs, {
        chars: [{ key: '测试者', name: '测试者', el: 1, slot: 0, cons: 6 }],
        durationMs: 10000, buffs: TL_STATUSES, charsData: TL_CHARS,
      });
      const synthSegs = buffSegsOf(synthAx);
      check('Q55 真实 key：offAxis 的真实 status_key 手工事件不出增益轴段',
        synthSegs.length === (mainKeyAny ? 1 : 0)
        && !synthSegs.some((s) => String(s.labelSegs[1] || '') === String(offMetaAny.n || '')),
        synthSegs.map((s) => s.labelSegs.join('|')).join(' ; '));
    }
  }
}

/* ==================================================================== */
section('23) v0.15/Q57：增益轴效果自身 hitmark（TL_FXHITS）');
{
  const framesOfMs = (ms) => Math.round(ms * 60 / 1000);
  const soloCharFx = [{ key: '测试者', name: '测试者', el: 1, slot: 0 }];
  const buffSegsOf = (ax) => ax.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  const linesOf = (seg) => (seg && seg.tooltip && Array.isArray(seg.tooltip.lines)) ? seg.tooltip.lines.map(String) : [];
  const lineOf = (seg, prefix) => linesOf(seg).find((l) => l.startsWith(prefix)) || '';
  const hitLines = (seg) => linesOf(seg).filter((l) => l.startsWith('效果命中时间：'));
  const fxBuffs = () => TL_STATUSES;
  const mkFxAxes = (evs, durationMs, buffs) => tlBuildAxes(evs, {
    chars: soloCharFx, durationMs, buffs: buffs || fxBuffs(), charsData: TL_CHARS,
  });
  const addFx = (key, t, frames) => ({ t, type: 'StatusAdd', char: '测试者', key, kind: 'status', durationFrames: frames });
  const segOf = (ax, name) => buffSegsOf(ax).find((s) => s.labelSegs[1] === name);

  /* ---- 23.1 status_start + periodic 扩展：甘雨 Q「降众天华」t=[130,148,166,184], i=18 ---- */
  {
    const ax = mkFxAxes([addFx('ganyuburst', 1000, 900)], 20000);
    const seg = segOf(ax, '降众天华');
    const expFirst = 1000 + Math.round(130 * 1000 / 60);
    const expLastOff = 130 + 42 * 18;                        // 130+18k < 900 → k=0..42（共 43 条）
    const expLast = 1000 + Math.round(expLastOff * 1000 / 60);
    check('Q57：status_start 周期扩展 = 到段尾的所有 tick（甘雨 Q 每 18 帧一次 → 43 条）',
      !!seg && Array.isArray(seg.hitmarks) && seg.hitmarks.length === 43,
      seg ? `n=${(seg.hitmarks || []).length}` : '无增益段');
    check(`Q57：首条 tick = ${expFirst}ms / 第 ${framesOfMs(expFirst)} 帧，末条 = ${expLast}ms / 第 ${framesOfMs(expLast)} 帧`,
      !!seg && seg.hitmarks[0].tMs === expFirst && seg.hitmarks[0].frame === framesOfMs(expFirst)
      && seg.hitmarks[42].tMs === expLast && seg.hitmarks[42].frame === framesOfMs(expLast),
      seg ? JSON.stringify(seg.hitmarks[0]) + ' … ' + JSON.stringify(seg.hitmarks[42]) : '');
    check('Q57：效果命中 tick 全部在段内 [startMs,endMs)、tMs 升序、结构为 projectile:false/ability:空',
      !!seg && seg.hitmarks.every((h) => h.tMs >= seg.startMs && h.tMs < seg.endMs)
      && seg.hitmarks.every((h, i, a) => i === 0 || h.tMs >= a[i - 1].tMs)
      && seg.hitmarks.every((h) => h.projectile === false && h.ability === '' && framesOfMs(h.tMs) === h.frame),
      seg ? `段 ${seg.startMs}-${seg.endMs}` : '');
    check('Q57：段 flag 含 fxhit（未超 300 条不带 fxCapped）',
      !!seg && (seg.flags || []).includes('fxhit') && !(seg.flags || []).includes('fxCapped'), '');
    check('Q57：tooltip 摘要「效果命中：43 次」+ 逐条「效果命中时间：3.167s（第 190 帧）」+ 最多 24 行折叠「…另有 19 次」',
      !!seg && lineOf(seg, '效果命中：') === '效果命中：43 次'
      && hitLines(seg).length === 24
      && hitLines(seg)[0] === '效果命中时间：3.167s（第 190 帧）'
      && lineOf(seg, '…另有') === '…另有 19 次',
      seg ? `${lineOf(seg, '效果命中：')} | ${hitLines(seg).length} 行 | ${lineOf(seg, '…另有')}` : '');
  }

  /* ---- 23.2 段截断：超过 seg.endMs 的 tick 全部丢弃（周期扩展 + 模拟时长截断同理） ---- */
  {
    const shortAx = mkFxAxes([addFx('ganyuburst', 1000, 100)], 20000);
    const shortSeg = buffSegsOf(shortAx)[0];
    check('Q57：段太短时越界 tick 全部丢弃（duration=100 帧 → 0 条、无 fxhit/效果命中行）',
      !!shortSeg && shortSeg.endMs === 1000 + Math.round(100 * 1000 / 60)
      && (!Array.isArray(shortSeg.hitmarks) || shortSeg.hitmarks.length === 0)
      && !(shortSeg.flags || []).includes('fxhit')
      && !/效果命中/.test(linesOf(shortSeg).join('\n')),
      shortSeg ? `end=${shortSeg.endMs} n=${(shortSeg.hitmarks || []).length}` : '无段');
    const clipAx = mkFxAxes([addFx('ganyuburst', 1000, 900)], 5000);
    const clipSeg = buffSegsOf(clipAx)[0];
    check('Q57：截断段按截断后的 endMs 丢弃越界 tick（durationMs=5000 → 7 条，末条 4967ms）',
      !!clipSeg && (clipSeg.flags || []).includes('truncated') && clipSeg.endMs === 5000
      && clipSeg.hitmarks.length === 7 && clipSeg.hitmarks.every((h) => h.tMs < 5000)
      && clipSeg.hitmarks[6].tMs === 4967,
      clipSeg ? `n=${(clipSeg.hitmarks || []).length} last=${clipSeg.hitmarks[6] ? clipSeg.hitmarks[6].tMs : '-'}` : '无段');
  }

  /* ---- 23.3 trigger_action_start：按触发动作族 ActionStart 起点生成，可多次触发，段外不触发 ---- */
  {
    const base = [addFx('yelanburst', 0, 300)];            // 0–5000ms
    const oneAx = mkFxAxes(base.concat([
      { t: 1000, type: 'ActionStart', char: '测试者', action: 'attack', frame: 60, startMs: 1000 },
    ]), 10000);
    const oneSeg = buffSegsOf(oneAx)[0];
    const expOne = [26, 32, 38].map((off) => 1000 + Math.round(off * 1000 / 60));
    check('Q57：trigger_action_start 按 ActionStart 起点生成（夜兰 Q ×1 次普攻 → 3 条）',
      !!oneSeg && oneSeg.hitmarks.length === 3
      && oneSeg.hitmarks.map((h) => h.tMs).join(',') === expOne.join(',')
      && oneSeg.hitmarks.every((h) => framesOfMs(h.tMs) === h.frame),
      oneSeg ? JSON.stringify(oneSeg.hitmarks) : '无段');
    check('Q57：触发型 tooltip 行 = 「效果命中时间：1.433s（第 86 帧）」',
      !!oneSeg && hitLines(oneSeg).includes('效果命中时间：1.433s（第 86 帧）'),
      oneSeg ? linesOf(oneSeg).join(' | ') : '');
    const multiAx = mkFxAxes(base.concat([
      { t: 1000, type: 'ActionStart', char: '测试者', action: 'attack', frame: 60, startMs: 1000 },
      { t: 1500, type: 'ActionStart', char: '测试者', action: 'skill', frame: 90, startMs: 1500 },   // 动作族不符 → 不触发
      { t: 2500, type: 'ActionStart', char: '测试者', action: 'attack', frame: 150, startMs: 2500 },
    ]), 10000);
    const multiSeg = buffSegsOf(multiAx)[0];
    check('Q57：同一段多次触发动作都要加（2 次普攻 → 6 条；skill 不触发；按时间升序）',
      !!multiSeg && multiSeg.hitmarks.length === 6
      && multiSeg.hitmarks[5].tMs === 2500 + Math.round(38 * 1000 / 60)
      && multiSeg.hitmarks.every((h, i, a) => i === 0 || h.tMs > a[i - 1].tMs),
      multiSeg ? JSON.stringify(multiSeg.hitmarks) : '无段');
    const edgeAx = mkFxAxes(base.concat([
      { t: 5000, type: 'ActionStart', char: '测试者', action: 'attack', frame: 300, startMs: 5000 },  // 正好在 endMs（不含）
    ]), 10000);
    const edgeSeg = buffSegsOf(edgeAx)[0];
    check('Q57：触发动作起点落在段外（endMs 边界，[start,end)）不加 tick',
      !!edgeSeg && (!Array.isArray(edgeSeg.hitmarks) || edgeSeg.hitmarks.length === 0),
      edgeSeg ? `n=${(edgeSeg.hitmarks || []).length} end=${edgeSeg.endMs}` : '无段');
  }

  /* ---- 23.4 single 模型不扩展：重云 E「灵刃·重华叠霜」t=[619] ---- */
  {
    const ax = mkFxAxes([addFx('chongyunfield', 1000, 900)], 20000);
    const seg = buffSegsOf(ax)[0];
    const exp = 1000 + Math.round(619 * 1000 / 60);
    check('Q57：single 只按观测 tick（重云 E t=[619] → 1 条、11317ms / 第 679 帧）',
      !!seg && seg.hitmarks.length === 1 && seg.hitmarks[0].tMs === exp
      && seg.hitmarks[0].frame === framesOfMs(exp) && seg.hitmarks[0].frame === 679,
      seg ? JSON.stringify(seg.hitmarks) : '无段');
  }

  /* ---- 23.4b 数据 i 与观测不符但观测是准周期 → 按观测步长（58/59 帧）续推，不按 i 生成重叠序列 ---- */
  {
    const ax = mkFxAxes([addFx('yaoyao::4', 1000, 900)], 20000);
    const seg = buffSegsOf(ax)[0];
    const expFirst = 1000 + Math.round(146 * 1000 / 60);      // 3433ms / 第 206 帧
    const expLast = 1000 + Math.round(848 * 1000 / 60);       // 15133ms / 第 908 帧（146 + 12×58.5）
    check('Q57：i 与观测不符的准周期按观测步长续推（瑶瑶 t=[146,204,263], i=2 → 13 条，无 1 帧密集点）',
      !!seg && seg.hitmarks.length === 13
      && seg.hitmarks[0].tMs === expFirst && seg.hitmarks[12].tMs === expLast
      && seg.hitmarks.every((h, i, a) => i === 0 || (h.frame - a[i - 1].frame) >= 58),
      seg ? `n=${seg.hitmarks.length} first=${seg.hitmarks[0].tMs} last=${seg.hitmarks[12].tMs}` : '无段');
  }

  /* ---- 23.5 同一状态键多个条目全部叠加：芙宁娜 E「孤心沙龙」3 个沙龙成员 ---- */
  {
    const ax = mkFxAxes([addFx('furina-skill', 1000, 1754)], 40000);
    const seg = buffSegsOf(ax)[0];
    // v0.21：不再对“i 与观测不符”的条目逐 tick 做等差扩展（避免 1 帧密集伪 tick），
    // 该键 3 个条目只按各自观测 tick（含少量严格周期扩展）叠加 → 32 条。
    check('Q57：多条目叠加 = 3 组 tick 并集去重排序（芙宁娜 E 3 个沙龙成员 → 32 条）',
      !!seg && seg.hitmarks.length === 32
      && seg.hitmarks[0].tMs === 2833 && seg.hitmarks[31].tMs === 30150
      && seg.hitmarks.every((h, i, a) => i === 0 || h.tMs >= a[i - 1].tMs),
      seg ? `n=${seg.hitmarks.length} first=${seg.hitmarks[0].tMs} last=${seg.hitmarks[31].tMs}` : '无段');
    check('Q57：多条目叠加的 tooltip 有「效果命中：32 次」摘要行（段 flag 含 fxhit、折叠 8 次）',
      !!seg && lineOf(seg, '效果命中：') === '效果命中：32 次' && (seg.flags || []).includes('fxhit')
      && lineOf(seg, '…另有') === '…另有 8 次',
      seg ? lineOf(seg, '效果命中：') : '');
  }

  /* ---- 23.6 近似去重：奥兹 Burst/Skill 两条同 i=59、首 tick 相差 5 帧 → 只保留覆盖更长者 ---- */
  {
    const ax = mkFxAxes([addFx('oz-active', 1000, 900)], 20000);
    const seg = buffSegsOf(ax)[0];
    const longFirst = 1000 + Math.round(74 * 1000 / 60);     // 覆盖更长的 Skill 条目（t 到 605）
    const shortFirst = 1000 + Math.round(79 * 1000 / 60);    // 被合并掉的 Burst 条目（t 只到 197）
    check('Q57：近似去重只保留覆盖更长的那条（奥兹同 i=59 / 首 tick 差 5 → 14 条，短条目首 tick 不出现）',
      !!seg && seg.hitmarks.length === 14
      && seg.hitmarks[0].tMs === longFirst && !seg.hitmarks.some((h) => h.tMs === shortFirst),
      seg ? `n=${seg.hitmarks.length} first=${seg.hitmarks[0].tMs} short=${shortFirst}` : '无段');
    check('Q57：近似去重写 info 诊断（按覆盖更长者合并 / 去重后 1 条 / 可能与实际叠加情况不同）',
      ax.diagnostics.some((d) => d.level === 'info' && /奥兹/.test(d.text) && /近似重复/.test(d.text)
        && /覆盖更长/.test(d.text) && /去重后 1 条/.test(d.text) && /可能与实际叠加情况不同/.test(d.text)),
      ax.diagnostics.filter((d) => /效果命中/.test(d.text)).map((d) => d.text).join(' | '));
  }

  /* ---- 23.7 没有 TL_FXHITS 数据的键（fixture 的 test-buff）完全无副作用 ---- */
  {
    const ax = mkFxAxes([addFx('test-buff', 1000, 120)], 5000, {
      'test-buff': { n: '测试效果', kind: 'status', cat: 'Q' },
    });
    const seg = buffSegsOf(ax)[0];
    check('Q57：没有 TL_FXHITS 数据的状态键不挂 hitmarks / 无效果命中行 / 摘要计数为 0',
      !!seg && (!Array.isArray(seg.hitmarks) || seg.hitmarks.length === 0)
      && !(seg.flags || []).includes('fxhit')
      && !/效果命中/.test(linesOf(seg).join('\n'))
      && ax.summary.effectHitCount === 0 && ax.summary.effectHitSegmentCount === 0, '');
  }

  /* ---- 23.7b 每个段最多 300 条 tick：超限截断 + flag fxCapped + tooltip 注明仅列前 300 次 ---- */
  {
    // v0.21：改用严格周期条目（甘雨 Q 每 18 帧）拉到 200s，tick 数远超 300（不再依赖“不规则条目模式重复”）
    const ax = mkFxAxes([addFx('ganyuburst', 1000, 12000)], 300000);
    const seg = buffSegsOf(ax)[0];
    check('Q57：每段最多 300 条 hitmark（超限截断、flag 含 fxCapped、tooltip 注明仅列前 300 次、折叠 276 次）',
      !!seg && seg.hitmarks.length === 300 && (seg.flags || []).includes('fxCapped')
      && lineOf(seg, '效果命中：') === '效果命中：300 次（数据过密，仅列出前 300 次）'
      && hitLines(seg).length === 24 && lineOf(seg, '…另有') === '…另有 276 次'
      && ax.summary.effectHitCount === 300,
      seg ? `${seg.hitmarks.length} 条 | ${lineOf(seg, '效果命中：')} | ${lineOf(seg, '…另有')}` : '无段');
  }

  /* ---- 23.8 summary.effectHitCount / effectHitSegmentCount：所有增益段 hitmark 总数与段数 ---- */
  {
    const ax = mkFxAxes([
      addFx('ganyuburst', 1000, 900),      // 43 条
      addFx('chongyunfield', 1000, 900),   // 1 条
      addFx('test-buff', 1000, 900),       // 无数据 → 0 条
    ], 20000);
    check('Q57：summary.effectHitCount = 所有增益段 hitmark 之和（43+1=44），effectHitSegmentCount = 2',
      ax.summary.effectHitCount === 44 && ax.summary.effectHitSegmentCount === 2,
      `count=${ax.summary.effectHitCount} segs=${ax.summary.effectHitSegmentCount}`);
  }

  /* ---- 23.9 真实《火芙万茜》冒烟：至少 1 个增益段带 hitmarks，时刻/帧号/摘要都自洽 ---- */
  {
    const fireBuffSegs = fireAxes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
    const fxSegs = fireBuffSegs.filter((s) => Array.isArray(s.hitmarks) && s.hitmarks.length > 0);
    const allHm = fxSegs.flatMap((s) => s.hitmarks);
    check('Q57 真实《火芙万茜》：至少 1 个增益轴段挂效果命中 hitmarks',
      fxSegs.length > 0, `带命中段 ${fxSegs.length} / 增益段 ${fireBuffSegs.length}`);
    check('Q57 真实《火芙万茜》：每个 tick 都在本段 [startMs,endMs) 内，且 frame = round(tMs×60/1000)',
      allHm.length > 0 && fxSegs.every((s) => s.hitmarks.every((h) => h.tMs >= s.startMs && h.tMs < s.endMs
        && h.frame === framesOfMs(h.tMs))), `tick ${allHm.length}`);
    check('Q57 真实《火芙万茜》：带 hitmarks 的段都有 fxhit flag / 效果命中 tooltip / hitmarks 结构合法且升序',
      fxSegs.every((s) => (s.flags || []).includes('fxhit')
        && linesOf(s).some((l) => l.startsWith('效果命中：'))
        && s.hitmarks.every((h, i, a) => h.projectile === false && h.ability === '')
        && s.hitmarks.every((h, i, a) => i === 0 || h.tMs >= a[i - 1].tMs)), '');
    check('Q57 真实《火芙万茜》：summary.effectHitCount > 0 且 = 各段 hitmark 之和，effectHitSegmentCount = 段数',
      fireAxes.summary.effectHitCount > 0
      && fireAxes.summary.effectHitCount === allHm.length
      && fireAxes.summary.effectHitSegmentCount === fxSegs.length,
      `count=${fireAxes.summary.effectHitCount}/${allHm.length} segs=${fireAxes.summary.effectHitSegmentCount}/${fxSegs.length}`);
    console.log(`  · 真实《火芙万茜》效果命中统计：${fxSegs.length} 个增益段 / ${allHm.length} 次 tick；`
      + `涉及效果 ${[...new Set(fxSegs.map((s) => s.labelSegs[1]))].join('、')}`);
  }

  /* ---- 23.10 防御：上下文里没有 TL_FXHITS（fixture / 旧数据）时 tlBuildAxes 不抛异常且无 hitmarks ---- */
  {
    let noFxAx = null, noFxErr = null;
    try {
      const noFxCtx = { console };
      vm.createContext(noFxCtx);
      vm.runInContext(fs.readFileSync(path.join(root, 'src/js/timeline_axes.js'), 'utf8'), noFxCtx, { filename: 'timeline_axes_no_fx.js' });
      vm.runInContext(`globalThis.__ax = tlBuildAxes([
        { t: 1000, type: 'StatusAdd', char: '测试者', key: 'ganyuburst', kind: 'status', durationFrames: 900 },
      ], { chars: [{ key: '测试者', name: '测试者' }], durationMs: 20000,
           buffs: { ganyuburst: { n: '降众天华', kind: 'status', cat: 'Q' } } });`, noFxCtx);
      noFxAx = vm.runInContext('__ax', noFxCtx);
    } catch (err) {
      noFxErr = err;
    }
    const noFxSeg = noFxAx ? buffSegsOf(noFxAx)[0] : null;
    check('Q57：没有 TL_FXHITS 时 tlBuildAxes 不抛异常、段上无 hitmarks、summary 计数为 0',
      !noFxErr && !!noFxSeg && (!Array.isArray(noFxSeg.hitmarks) || noFxSeg.hitmarks.length === 0)
      && noFxAx.summary.effectHitCount === 0 && noFxAx.summary.effectHitSegmentCount === 0,
      noFxErr ? String(noFxErr && noFxErr.message) : '');
  }
}

/* ==================================================================== */
section('24) P4c 充能次数（真实数据）：八重神子 e,e,e → 3 次 E（动作轴/CD 轴一致）');
{
  const team = ['八重神子', '伊涅芙', '芙宁娜', '钟离'];
  // 用「每轮按一次 e」而非单轮 e,e,e：BGI 一次动作里的多个 e 会被输入缓冲合并成 1 个，
  // 多充能的效果要在多个优先级循环里体现（每次 E 动作结束后再按下一个 e）。
  const eSingle = API.createAction({ name: 'E连按', character: '八重神子', type: 4, action: 'e', ensureCast: false });
  eSingle.index = 99100;
  eSingle.conditionText = 't < 3.5';
  const res = simulate({ info: { name: 'P4c 充能' }, actions: [eSingle] }, team, { durationSec: 8 });
  check('P4c：八重神子 e,e,e 模拟 ok（4 人队且都有时序数据）', res.ok === true, res.error || '');
  const starts = evsOf(res.events, 'ActionStart', (e) => e.action === 'skill' && e.char === '八重神子');
  const cds = evsOf(res.events, 'CooldownStart', (e) => e.skill === 'E' && e.char === '八重神子');
  check('P4c：八重神子（3 充能）E 的 ActionStart 数 = CooldownStart(E) 数 = 3',
    starts.length === 3 && cds.length === 3,
    `starts=${starts.map((e) => Math.round(e.t))} cds=${cds.map((e) => Math.round(e.t))}`);
  check('P4c：三次 CooldownStart 的 chargesRemain = 2/1/0、chargesMax = 3',
    JSON.stringify(cds.map((e) => [e.chargesRemain, e.chargesMax])) === JSON.stringify([[2, 3], [1, 3], [0, 3]]),
    JSON.stringify(cds.map((e) => [e.chargesRemain, e.chargesMax])));
  check('P4c：summary.eCount = 3（不再被系统性地低估成 1 次）', res.summary.eCount === 3, `eCount=${res.summary.eCount}`);
  const ax = tlBuildAxes(res.events, { chars: res.chars, durationMs: res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const cdSegs = ax.rows.filter((r) => r.lane === 'cd' && (r.char === '八重神子' || r.charName === '八重神子'))
    .flatMap((r) => r.segments);
  check('P4c：CD 轴按每次施放画段 → 八重神子 3 段（间隔 > 100ms 不合并）',
    cdSegs.length === 3 && new Set(cdSegs.map((s) => s.startMs)).size === 3,
    cdSegs.map((s) => `${s.startMs}-${s.endMs}`).join(' , '));
  check('P4c：CD 轴段的第 1 段仍是技能名（命名 §5.6.3 不变）',
    cdSegs.length === 3 && cdSegs.every((s) => String(s.labelSegs[0] || '') === 'E'), cdSegs.map((s) => s.labelSegs[0]).join(','));
  /* ---- Q59 / 契约 §9 #14 / 历史设计文档 §5.6.3：CD 轴显示“剩余充能”（本轮接入） ---- */
  const cdByStart = cdSegs.slice().sort((a, b) => a.startMs - b.startMs);
  check('Q59：多充能 E 的 CD 段第 3 段 = “充能 2/3、充能 1/3、充能 0/3”（按施放顺序，替代“N 段 CD/n 段”）',
    cdByStart.length === 3 && cdByStart.map((s) => String(s.labelSegs[2] || '')).join('|') === '充能 2/3|充能 1/3|充能 0/3',
    cdByStart.map((s) => s.labelSegs.join('·')).join(' ; '));
  check('Q59：CD 段 tooltip 含“充能：施放后剩余 x/y”（三次依次 2/3、1/3、0/3）',
    cdByStart.length === 3
    && JSON.stringify(cdByStart.map((s) => {
      const m = /充能：施放后剩余 (\d)\/(\d)/.exec(allTextOfSeg(s));
      return m ? [Number(m[1]), Number(m[2])] : null;
    })) === JSON.stringify([[2, 3], [1, 3], [0, 3]]),
    cdByStart.map((s) => (s.tooltip.lines || []).filter((l) => /充能/.test(l)).join('|')).join(' ; '));
  check('Q59：多充能 CD 段不再有“暂未显示剩余充能”旧口径',
    cdByStart.every((s) => !/暂未显示剩余充能/.test(allTextOfSeg(s))), '');
  // 单充能角色反向断言（真实数据）：钟离 E 数据只有 1 充能 → CD 段不得出现“充能”字样（避免噪声）
  const eSingleCh = API.createAction({ name: 'E', character: '钟离', type: 4, action: 'e', ensureCast: false });
  eSingleCh.index = 99101;
  eSingleCh.conditionText = 't < 1.5';
  const singleRes = simulate({ info: { name: 'P4c 单充能' }, actions: [eSingleCh] }, ['钟离', '芙宁娜', '枫原万叶', '夜兰'], { durationSec: 6 });
  const singleCds = evsOf(singleRes.events, 'CooldownStart', (e) => e.skill === 'E' && e.char === '钟离');
  const singleAx = tlBuildAxes(singleRes.events, { chars: singleRes.chars, durationMs: singleRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const singleSegs = singleAx.rows.filter((r) => r.lane === 'cd' && (r.char === '钟离' || r.charName === '钟离')).flatMap((r) => r.segments);
  check('Q59：单充能角色（钟离，chargesMax=1）CD 段不显示“充能”（label/tooltip 都没有）',
    singleRes.ok === true && singleCds.length >= 1 && singleCds.every((e) => Number(e.chargesMax) === 1)
    && singleSegs.length >= 1 && singleSegs.every((s) => !/充能/.test(allTextOfSeg(s))),
    singleSegs.map((s) => s.labelSegs.join('·')).join(' ; '));
}

/* ==================================================================== */
section('25) P4c 可用性门槛（真实数据）：丝柯克七相期间按 E 被拒（preconditions.status.forbid）');
{
  const team = ['丝柯克', '芙宁娜', '枫原万叶', '钟离'];
  const eLoop = API.createAction({ name: 'E连按', character: '丝柯克', type: 4, action: 'e', ensureCast: false });
  eLoop.index = 99110;
  eLoop.conditionText = 't < 8';
  const res = simulate({ info: { name: 'P4c forbid' }, actions: [eLoop] }, team, { durationSec: 20 });
  check('P4c 门槛：丝柯克 e 连按模拟 ok', res.ok === true, res.error || '');
  const starts = evsOf(res.events, 'ActionStart', (e) => e.action === 'skill' && e.char === '丝柯克');
  const seven = evsOf(res.events, 'StatusAdd', (e) => e.char === '丝柯克' && /seven-phase-flash/.test(e.key || ''));
  check('P4c 门槛：丝柯克第一次 E 放出并施加 seven-phase-flash', starts.length >= 1 && seven.length >= 1,
    `starts=${starts.length} status=${seven.length}`);
  check('P4c 门槛：七相一闪期间后续按 E 被拒绝（8s 内 ActionStart(skill) 仍只有 1 次）',
    starts.length === 1, `starts=${starts.map((e) => Math.round(e.t)).join(',')}`);
  const notes = evsOf(res.events, 'WorldNote', (e) => /不可用/.test(e.text || ''));
  check('P4c 门槛：拒绝时有 WorldNote 说明（只写一次）', notes.length === 1, notes.map((e) => e.text).join(' | '));

  /* ---- 25.1 用户口径：特殊 Q（资源要求为 0）识别层 q-ready 恒真（不看 Q CD）；
   *      普通 Q 仍受 SS（资源门槛）/ Q CD 限制；识别恒真不放宽实际执行。真实数据 + 直接 world 断言。 ---- */
  {
    const mkSkirkWorld = () => {
      const rec = new API.TLRecorder();
      const world = new API.TLWorld({
        chars: [{ key: '丝柯克', slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
        settings: baseSettings(), seed: 1, rec,
      });
      const c = world.chars[0];
      c.invincibleUntil = 1e9;
      return { world, rec, c };
    };
    const sevenPhase = (c) => c.statuses.set('seven-phase-flash', {
      key: 'seven-phase-flash', kind: 'status', endFrame: null, startFrame: 0, durationFrames: 0,
      infinite: true, token: 1, stacks: 1,
    });
    const a = mkSkirkWorld();
    a.c.cd.Q = 100;                                       // Q CD 中
    a.c.res.serpents_subtlety.value = 0;                  // SS=0 也不影响特殊 Q 识别
    sevenPhase(a.c);
    const dSpecial = a.world.qReadyDetail('丝柯克');
    check('25.1 丝柯克七相一闪 + Q CD + SS=0 → q-ready 识别为真（qKind=special，恒真不看 Q CD）',
      a.world.qReady('丝柯克') === true && dSpecial.detail.qKind === 'special',
      `ok=${dSpecial.ok} qKind=${dSpecial.detail.qKind}`);
    // 识别恒真 ≠ 执行放宽：SS 补到 100（排除资源拒绝），Q CD 未结束 → 执行层 Q CD 兜底仍拒绝
    a.c.res.serpents_subtlety.value = 100;
    a.world.queueTap('Q', 0);
    a.world.advanceTo(1000);
    const cdNote = evsOf(a.rec.events, 'WorldNote', (e) => /Q 仍在冷却中/.test(e.text || ''));
    check('25.1 识别为特殊 Q 后实际按 Q 仍被拒（无 ActionStart(burst)；Q CD 兜底拒绝并写 WorldNote）',
      evsOf(a.rec.events, 'ActionStart', (e) => e.action === 'burst').length === 0 && cdNote.length === 1,
      `starts=${evsOf(a.rec.events, 'ActionStart', (e) => e.action === 'burst').length} note=${cdNote.length}`);
    const advancePast = (w, f) => w.advanceTo(Math.round(f * 1000 / 60) + 1);
    advancePast(a.world, 100);                            // Q CD 结束
    a.world.queueTap('Q', a.world.ms);
    a.world.advanceTo(a.world.ms + 1000);
    // v0.26 / P3 丝柯克特殊 Q 修复（Lead 批准的最小兜底；与 test_timeline_engine 42.14e 一致）：
    // Q CD 结束后七相仍激活 → 按 gcsim skirk.go:132-143 + burst.go:45-50 走特殊 Q（BurstExtinction：数据 al=41 变体、
    // 无 SS>=50 门槛），不再因普通 Q 的 pr [1,59] 禁用而拒绝。旧断言“Q CD 结束后仍无 ActionStart”已不适用。
    // 注意：这仍是“Q CD 生效 + 识别恒真不放宽执行”的验证 —— CD 中拒绝（上一条）与无七相时普通 Q 门槛（下一条）不变。
    const bStarts = evsOf(a.rec.events, 'ActionStart', (e) => e.action === 'burst');
    const bStart = bStarts[0] || null;
    const bEnd = bStart ? evsOf(a.rec.events, 'ActionEnd', (e) => e.actionId === bStart.actionId)[0] || null : null;
    // v0.36 q-invuln-swap（口径 B）：5★ Q 动画段公开 ActionEnd 提前到 to_swap；BurstExtinction（al=41）的 f[9]=to_swap=39。
    // 旧断言“ActionEnd=起手+41(=al)”被新口径取代；al=41 仍是无敌/动作内部时长（见 tools/test_v036_q_windows.mjs）。
    check('25.1 Q CD 结束后七相期间按 Q → 按源码走特殊 Q（BurstExtinction al=41、to_swap=39：公开 ActionEnd=起手+39；不再被普通 Q 的 pr 禁用拒绝）',
      bStarts.length === 1 && !!bEnd && bEnd.endFrame === bStart.frame + 39,
      bStart ? `start=${bStart.frame} end=${bEnd && bEnd.endFrame}` : 'no burst');
    const b = mkSkirkWorld();
    b.c.res.serpents_subtlety.value = 100;
    const dNormal = b.world.qReadyDetail('丝柯克');
    check('25.1 无七相、SS=100 → q-ready=true（qKind=normal，普通 Q 门槛满足）',
      b.world.qReady('丝柯克') === true && dNormal.detail.qKind === 'normal', `qKind=${dNormal.detail.qKind}`);
    b.c.cd.Q = 100;
    check('25.1 无七相 + Q CD → q-ready=false（普通 Q 仍受 CD 限制）',
      b.world.qReady('丝柯克') === false && b.world.qReadyDetail('丝柯克').reasons.indexOf('cd') >= 0,
      JSON.stringify(b.world.qReadyDetail('丝柯克').reasons));
    b.c.cd.Q = 0;
    b.c.res.serpents_subtlety.value = 0;
    check('25.1 无七相、SS=0 → q-ready=false（普通 Q 需 SS≥50）',
      b.world.qReady('丝柯克') === false
      && b.world.qReadyDetail('丝柯克').reasons.indexOf('resource:serpents_subtlety') >= 0,
      JSON.stringify(b.world.qReadyDetail('丝柯克').reasons));
  }
}

/* ==================================================================== */
section('26) v0.17 / P2 调度精度校准：E CD 源码模型（35ms 轮询 + 200ms 窗口 + 补检 + 兜底）/ keyup·keypress(E) 异步 / Q 语义 / 资源门槛诊断');
{
  /* 依据 BGI 0.67.0 源码：
   *  - Avatar.UseSkill（Avatar.cs:609-636）：按键后 0.2s 循环（Sleep(35) + 截图 + 识别），超时补检 1 次，仍失败 ApplyFallback；
   *  - CombatCommand.TryTriggerESkillCdCheck（CombatCommand.cs:323-359）：keyup/keypress(E) → 200ms 防抖 + 4×100ms OCR；
   *  - ESkillCdTracker（ESkillCdTracker.cs:36-114）：Record 只在 cd>0 写；莉奈娅=SetFull、玛薇卡/法尔伽=MinRemaining；
   *  - Avatar.UseBurst（Avatar.cs:744-788）：先 1 次 Q 就绪分类（截图 + 古树检测用时），就绪后最多 10 轮 ×（按 Q + 200ms + 截图 + 判定），成功/入 CD → +1500ms。 */
  const TIMING = g('TL_BGI_TIMING');
  const OCR = 65;                                   // baseSettings() 的 ocr 固定 65
  const ANCIENT = 55;                               // baseSettings() 的 ancient 固定 55
  let idxSeq = 995000;
  const mk = (name, ch, action, cond) => {
    const a = API.createAction({ name, character: ch, type: 4, action, ensureCast: false });
    a.index = ++idxSeq;
    a.conditionText = cond === undefined ? '' : cond;
    return a;
  };
  const EV_MV = ['玛薇卡', '芙宁娜', '枫原万叶', '钟离'];
  const cmdTimes = (res) => ({
    starts: evsOf(res.events, 'CommandStart'),
    ends: evsOf(res.events, 'CommandEnd'),
  });
  const ocrEvents = (res) => evsOf(res.events, 'Ocr');

  /* ---- 26.1 e 点按：35ms 轮询 + 200ms 窗口 + 严格屏显历史（Q64/R-O11：start_delay 期间读不到 = 记录失败）+ 补检/兜底 ---- */
  // Q64：BGI 的 OCR 读的是**截图那一帧**屏幕上的 CD 数字。数据里 E 的 cd.start_delay 常见 12–39 帧，
  // 屏显从 start_delay 结束帧才开始；start_delay=18f（300ms）的技能在 0.2s 窗口 + 补检内读不到 →
  // 不得用未来预测值，记录失败（不在兜底名单时保持 eRec 不变）。
  {
    const e = mk('茜特菈莉-E', '茜特菈莉', 'e', 't < 0.1');
    const r = simulate({ info: { name: 'E 点按-茜特菈莉' }, actions: [e] }, ['茜特菈莉', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 4 });
    const { starts, ends } = cmdTimes(r);
    const ocr = ocrEvents(r);
    const dur = ends[0].t - starts[0].t;
    check('26.1 茜特菈莉 tap E（start_delay 18f=300ms）：0.2s 窗口+补检内屏显尚未出现 → 3 次 OCR 都读到 0',
      ocr.length === 1 && ocr[0].value === 0 && ocr[0].fallback === null && ocr[0].attempts === 3,
      ocr.length ? `value=${ocr[0].value} att=${ocr[0].attempts}` : '无 Ocr');
    check('26.1 茜特菈莉 tap E：读不到且不在兜底名单 → 记录失败（eFallbackMissCount=1，不预测未来值）',
      r.summary.eRecordCount === 0 && r.summary.eFallbackCount === 0 && r.summary.eFallbackMissCount === 1,
      `rec=${r.summary.eRecordCount} fb=${r.summary.eFallbackCount} miss=${r.summary.eFallbackMissCount}`);
    check('26.1 茜特菈莉 tap E：识别耗时 = 35+65 + 35+65 + 65 = 265ms（2 轮 + 补检），记录时刻 = 识别完成时刻（R-O1）',
      dur === 265 && ocr.length === 1 && ocr[0].tStart === starts[0].t + 265 && ocr[0].tEnd === ends[0].t,
      `dur=${dur} tStart=${ocr.length ? ocr[0].tStart - starts[0].t : '?'}`);
  }
  // 玛薇卡 E：cd=[[0,18,900]]（start_delay 18f=300ms）→ 同样在 0.2s 窗口内读不到 → MinRemaining 兜底。
  // 兜底“完整 CD”取数据动作变体帧数（900f=15s），不读可能已变化的 c.cdFrames。
  {
    const e = mk('玛薇卡-E', '玛薇卡', 'e', 't < 0.1');
    const r = simulate({ info: { name: 'E 点按-玛薇卡' }, actions: [e] }, EV_MV, { durationSec: 4 });
    const { starts, ends } = cmdTimes(r);
    const ocr = ocrEvents(r);
    check('26.1 玛薇卡 tap E（18f）：窗口内读不到 → MinRemaining 兜底完整 CD 15s（数据变体 900f）',
      ocr.length === 1 && ocr[0].value === 15 && ocr[0].fallback === 'MinRemaining' && ocr[0].attempts === 3
      && ends[0].t - starts[0].t === 265 && r.summary.eFallbackMinRemainingCount === 1,
      ocr.length ? `value=${ocr[0].value} fb=${ocr[0].fallback} dur=${ends[0].t - starts[0].t}` : '无 Ocr');
    check('26.1 e 点按：不是固定 eTapMs 模型（eTapMs 已删除）', TIMING.eTapMs === undefined, `eTapMs=${TIMING.eTapMs}`);
  }
  // 同一场景 OCR=150ms：前 2 轮读不到，但超时补检在 503ms（帧 30 > 屏显开始帧 27）读到了 CD → 成功记录。
  {
    const e = mk('玛薇卡-E(慢 OCR)', '玛薇卡', 'e', 't < 0.1');
    const r = simulate({ info: { name: 'E 点按-慢OCR' }, actions: [e] }, EV_MV,
      { durationSec: 4, ocr: { min: 150, avg: 150, max: 150 } });
    const { starts, ends } = cmdTimes(r);
    const ocr = ocrEvents(r);
    const dur = ends[0].t - starts[0].t;
    check('26.1 e 点按：OCR 150ms 时耗时 = 35+150 + 35+150 + 150 = 520ms，≠ 固定 235ms',
      dur === 520 && dur !== 235 && ocr.length === 1 && ocr[0].attempts === 3,
      `dur=${dur} att=${ocr.length ? ocr[0].attempts : '?'}`);
    check('26.1 e 点按：慢 OCR 的补检（503ms/帧 30）按截图帧读到屏显 CD → 14.9s 成功记录（不是未来值）',
      ocr.length === 1 && ocr[0].value === 14.9 && ocr[0].fallback === null && r.summary.eRecordCount === 1,
      ocr.length ? `value=${ocr[0].value} tStart=${ocr[0].tStart - starts[0].t}` : '无 Ocr');
  }
  // E 已在 CD 中：第一轮截图就能读到剩余 CD → 检测耗时 = 35 + ocr（动作级切人识别在执行指令串前单独计入）。
  {
    const e1 = mk('玛薇卡-E', '玛薇卡', 'e', 't < 0.2');
    const e2 = mk('玛薇卡-E2', '玛薇卡', 'e', 'e-cd(玛薇卡) > 14');
    const r2 = simulate({ info: { name: 'E 已在CD' }, actions: [e1, e2] }, EV_MV, { durationSec: 3 });
    const { starts, ends } = cmdTimes(r2);
    const i2 = starts.findIndex((s) => s.name === '玛薇卡-E2');
    const ocr2 = i2 >= 0 ? ocrEvents(r2).find((o) => o.t > starts[i2].t) : null;
    check('26.1 e 点按（E 已在 CD）：第 1 轮识别到剩余 CD → 总耗时 = 35+ocr（动作级切人识别单独计入）',
      i2 >= 0 && ends[i2].t - starts[i2].t === TIMING.ePollMs + OCR,
      i2 >= 0 ? `dur=${ends[i2].t - starts[i2].t}` : '未触发第 2 条 E');
    check('26.1 e 点按（E 已在 CD）：只做 1 次 OCR 尝试，记录 R-O4 量化值 14.9s',
      !!ocr2 && ocr2.attempts === 1 && ocr2.value === 14.9 && ocr2.fallback === null,
      ocr2 ? `att=${ocr2.attempts} value=${ocr2.value}` : '无 Ocr');
    check('26.1 e 点按（E 已在 CD）：CD 内只放出 1 次 E（第 2 次按键被引擎拒绝，不产生新 CooldownStart）',
      r2.summary.eCount === 1, `eCount=${r2.summary.eCount}`);
  }
  // 补检 + 兜底（名单外）：八重神子（3 充能）点按后屏显是充能数、没有 CD 数字 → 全部读不到 →
  // 2 轮 + 补检 1 次 = 3 次尝试；不在兜底名单 → 记录不变 + 诊断。用多充能构造稳定的“读不到”场景。
  {
    const e = mk('八重神子-E', '八重神子', 'e', 't < 0.1');
    const cond = mk('八重神子-条件', '八重神子', 'wait(0.01)', `since(${e.index}) < 1 && e-cd(八重神子) < 0.001`);
    const r = simulate({ info: { name: 'E 补检-多充能' }, actions: [e, cond] }, ['八重神子', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 4 });
    const ocr = ocrEvents(r);
    check('26.1 补检：读不到（多充能屏显为充能数）→ 2 轮 + 补检 1 次 = 3 次 OCR 尝试',
      ocr.length === 1 && ocr[0].attempts === 3 && r.summary.eOcrAttemptCount === 3,
      ocr.length ? `att=${ocr[0].attempts}` : '无 Ocr');
    check('26.1 兜底：八重神子不在名单 → 保持 eRec 不变 + 写一次诊断',
      ocr.length === 1 && ocr[0].value === 0 && ocr[0].fallback === null
      && r.summary.eFallbackMissCount === 1 && r.summary.eRecordCount === 0
      && r.diagnostics.some((d) => /八重神子.*不在 BGI 兜底名单/.test(d.text)),
      `value=${ocr.length ? ocr[0].value : '?'} miss=${r.summary.eFallbackMissCount}`);
    check('26.1 兜底：记录失败后 e-cd 条件仍读到 0（eRec 未被污染）',
      evsOf(r.events, 'CommandStart', (x) => /八重神子-条件/.test(x.name || '')).length > 0,
      `commands=${r.summary.commandCount}`);
  }
  // 法尔伽 tap E：cd=[[0,39,960]]（start_delay 39f=650ms）→ 0.2s 窗口 + 补检读不到 →
  // MinRemaining 兜底完整 CD = 数据变体 960f = 16s（不折算双风：兜底口径）。
  {
    const e = mk('法尔伽-E', '法尔伽', 'e', 't < 0.1');
    const r = simulate({ info: { name: 'E 点按-法尔伽' }, actions: [e] }, ['法尔伽', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 4 });
    const ocr = ocrEvents(r);
    check('26.1 法尔伽 tap E（39f）：窗口内读不到 → MinRemaining 兜底 16s（数据变体 960f）',
      ocr.length === 1 && ocr[0].value === 16 && ocr[0].fallback === 'MinRemaining' && ocr[0].attempts === 3,
      ocr.length ? `value=${ocr[0].value} att=${ocr[0].attempts}` : '无 Ocr');
  }
  // 记录成功后 e-cd 条件在 CD 期间为真（旧模型记录失败 → e-cd 恒 0 → 条件永不成立，是盾覆盖失真的根因）。
  {
    const e = mk('玛薇卡-E', '玛薇卡', 'e', 't < 0.1');
    const cdOk = mk('玛薇卡-cd条件', '玛薇卡', 'wait(0.01)', 't > 0.5 && e-cd(玛薇卡) > 14');
    const r = simulate({ info: { name: 'E 记录-条件' }, actions: [e, cdOk] }, EV_MV, { durationSec: 4 });
    check('26.1 记录成功后 e-cd 条件在 CD 期间为真（不再是“记录失败 → e-cd 恒 0”）',
      evsOf(r.events, 'CommandStart', (x) => /玛薇卡-cd条件/.test(x.name || '')).length > 0,
      `eRecord=${r.summary.eRecordCount} commands=${r.summary.commandCount}`);
  }

  // 兜底表：玛薇卡 MinRemaining 的 min(当前剩余, 完整 CD)：先兜底写满 15s，1.2s 后再兜底 →
  // 第二次必须取“当前剩余”（15 − 间隔）而不是再次写满（SetFull 语义会写满）。
  {
    const k = mk('玛薇卡-keyup×2', '玛薇卡', 'keyup(VK_E), wait(1.2), keyup(VK_E)', 't < 0.05');
    const rM = simulate({ info: { name: 'MinRemaining' }, actions: [k] }, EV_MV, { durationSec: 10 });
    const ocrM = ocrEvents(rM);
    const expect2 = ocrM.length >= 2 ? 15 - (ocrM[1].tEnd - ocrM[0].tEnd) / 1000 : -1;
    check('26.1 兜底表：玛薇卡第二次兜底取 min(当前剩余, 完整 CD)（MinRemaining 语义）',
      ocrM.length === 2 && ocrM[0].fallback === 'MinRemaining' && ocrM[1].fallback === 'MinRemaining'
      && ocrM[0].value === 15 && ocrM[1].value < 15 && Math.abs(ocrM[1].value - expect2) <= 0.05
      && rM.summary.eFallbackMinRemainingCount === 2,
      ocrM.length ? `values=${ocrM.map((o) => o.value).join(',')} 期望第2次≈${expect2.toFixed(2)}` : '无 Ocr');
  }
  // 兜底表：莉奈娅 = SetFull。莉奈娅没有 gcsim 时序数据（TL_NO_TIMELINE），这里用最小 fixture 注入一个
  // 600 帧 E CD 的 skill 变体（只在本测试的 vm 上下文里注入，不改数据文件）。
  // SetFull 与 MinRemaining 的可观测差异：第二次兜底时“当前剩余”已 < 完整 CD，SetFull 仍写满 10s。
  {
    g(`(() => {
      const idx = TL_ACTIONS.length;
      TL_ACTIONS.push({ c: '莉奈娅', a: 'skill', p: '', st: 'skill', ni: 0, al: 40, cq: 61,
        f: [40,40,40,40,40,40,40,40,40,40,40,40,40,40], hm: [], ef: [], cd: [[0, 0, 600]],
        en: [], pa: [], air: 0, sc: [[]], rf: null });
      TL_CHARS['莉奈娅'] = { gk: 'linnea', n: '莉奈娅', en: 'Linnea', el: 5, wp: 'bow', rarity: 4,
        emax: 60, bcost: 60, actions: [idx], special: [] };
    })()`);
    const k = mk('莉奈娅-keyup×2', '莉奈娅', 'keyup(VK_E), wait(1.2), keyup(VK_E)', 't < 0.05');
    const rL = simulate({ info: { name: 'SetFull' }, actions: [k] }, ['莉奈娅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 10 });
    const ocrL = ocrEvents(rL);
    const minRemainWould = ocrL.length === 2 ? 10 - (ocrL[1].tEnd - ocrL[0].tEnd) / 1000 : -1;
    check('26.1 兜底表：莉奈娅走 SetFull（第二次仍写满 10s，而不是 min(剩余, 完整 CD)）',
      rL.ok === true && ocrL.length === 2
      && ocrL.every((o) => o.fallback === 'SetFull' && o.value === 10)
      && minRemainWould < 10
      && rL.summary.eFallbackSetFullCount === 2,
      rL.ok ? `values=${ocrL.map((o) => o.value).join(',')}（MinRemaining 会写 ${minRemainWould.toFixed(2)}）` : (rL.error || ''));
    check('26.1 兜底表：莉奈娅兜底诊断文案（SetFull + 完整 CD 10.00s，来自 world 数据）',
      rL.diagnostics.some((d) => /莉奈娅 → SetFull/.test(d.text) && /10\.00s/.test(d.text)),
      rL.diagnostics.filter((d) => /兜底/.test(d.text)).map((d) => d.text).join(' | '));
  }

  /* ---- 26.2 keyup/keypress(E)：200ms 防抖 + 4×100ms OCR 重试 + 异步不阻塞 + R-O1 记录时刻 ---- */
  {
    // keyup(E)：未按过 E（没有 CD 数字）→ 4 次重试都失败 → MinRemaining 兜底；记录时刻 = 防抖 200 + 4×ocr + 3×100。
    const k1 = mk('玛薇卡-keyup', '玛薇卡', 'keyup(VK_E)', 't < 0.05');
    const rK = simulate({ info: { name: 'keyup(E)' }, actions: [k1] }, EV_MV, { durationSec: 4 });
    const { starts, ends } = cmdTimes(rK);
    const ocrK = ocrEvents(rK);
    const expectRel = TIMING.eDebounceMs + TIMING.eOcrRetryCount * OCR + (TIMING.eOcrRetryCount - 1) * TIMING.eOcrRetryGapMs;
    check('26.2 keyup(E)：指令本身 0ms（检测在后台异步，不阻塞指令时间）',
      ends[0].t - starts[0].t === 0, `dur=${ends[0].t - starts[0].t}`);
    check('26.2 keyup(E)：200ms 防抖 + 4 次 OCR + 3×100ms 间隔 → 记录时刻 760ms（4 次尝试）',
      ocrK.length === 1 && ocrK[0].attempts === 4 && ocrK[0].tEnd - starts[0].t === expectRel
      && rK.summary.eAsyncCheckCount === 1,
      ocrK[0] ? `att=${ocrK[0].attempts} rel=${ocrK[0].tEnd - starts[0].t} 期望=${expectRel}` : '无 Ocr');
    check('26.2 keyup(E)：仍读不到 → 玛薇卡 MinRemaining 兜底（15s）',
      ocrK.length === 1 && ocrK[0].fallback === 'MinRemaining' && ocrK[0].value === 15
      && rK.summary.eFallbackMinRemainingCount === 1,
      ocrK[0] ? `fb=${ocrK[0].fallback} value=${ocrK[0].value}` : '无 Ocr');
  }
  {
    // keypress(E)：会真的点按 E（E 正常放出）。Q64 严格屏显：start_delay 18f=300ms 屏显未出现 →
    // 防抖 200ms 后第 1 次截图（333ms/帧 19）读不到；第 2 次截图（498ms/帧 29）读到 ≈14.9s → 立即停。
    const kp = mk('玛薇卡-keypress', '玛薇卡', 'keypress(VK_E)', 't < 0.05');
    const rP = simulate({ info: { name: 'keypress(E)' }, actions: [kp] }, EV_MV, { durationSec: 4 });
    const { starts } = cmdTimes(rP);
    const ocrP = ocrEvents(rP);
    const expectRel = TIMING.eDebounceMs + OCR + TIMING.eOcrRetryGapMs + OCR;   // 200+65+100+65 = 430
    check('26.2 keypress(E)：第 1 次截图（+200ms）start_delay 未结束读不到 → 第 2 次（+365ms）读到屏显 CD ≈14.9s',
      ocrP.length === 1 && ocrP[0].attempts === 2 && ocrP[0].source === 'async' && ocrP[0].fallback === null
      && ocrP[0].value === 14.9 && ocrP[0].tStart - starts[0].t === TIMING.eDebounceMs + OCR + TIMING.eOcrRetryGapMs,
      ocrP[0] ? `att=${ocrP[0].attempts} value=${ocrP[0].value} relStart=${ocrP[0].tStart - starts[0].t}` : '无 Ocr');
    check('26.2 keypress(E)：记录时刻 = 防抖 200 + (ocr 65 + 间隔 100) + ocr 65 = 430ms（R-O1）',
      ocrP.length === 1 && ocrP[0].tEnd - starts[0].t === expectRel,
      ocrP[0] ? `rel=${ocrP[0].tEnd - starts[0].t} 期望=${expectRel}` : '无 Ocr');
  }
  {
    // 防抖：100ms 内两次 keyup(E) → 只保留最后一次（1 次检测），记录时刻从最后一次触发重新算 200ms 防抖。
    const kd = mk('玛薇卡-防抖', '玛薇卡', 'keyup(VK_E), wait(0.1), keyup(VK_E)', 't < 0.05');
    const rD = simulate({ info: { name: 'keyup 防抖' }, actions: [kd] }, EV_MV, { durationSec: 4 });
    const { starts, ends } = cmdTimes(rD);
    const ocrD = ocrEvents(rD);
    const expectRel = 100 + TIMING.eDebounceMs + TIMING.eOcrRetryCount * OCR + (TIMING.eOcrRetryCount - 1) * TIMING.eOcrRetryGapMs;
    check('26.2 keyup(E) 防抖：100ms 内两次触发 → 只做 1 次检测（后一次取消前一次）',
      rD.summary.eAsyncCheckCount === 1 && ocrD.length === 1 && rD.summary.eOcrAttemptCount === 4,
      `checks=${rD.summary.eAsyncCheckCount} ocr=${ocrD.length} attempts=${rD.summary.eOcrAttemptCount}`);
    check('26.2 keyup(E) 防抖：记录时刻从最后一次触发起算（防抖 200ms 重新计时）',
      ocrD.length === 1 && ocrD[0].tEnd - starts[0].t === expectRel && ends[0].t - starts[0].t === 100,
      ocrD[0] ? `rel=${ocrD[0].tEnd - starts[0].t} 期望=${expectRel} 指令耗时=${ends[0].t - starts[0].t}` : '无 Ocr');
  }
  {
    // 异步记录可被条件读到：keypress(E) 在 563ms 记录 14.9s → 之后 e-cd>10 的条件动作应能触发。
    const kp = mk('玛薇卡-keypress', '玛薇卡', 'keypress(VK_E)', 't < 0.05');
    const cond = mk('读异步记录', '玛薇卡', 'wait(0.01)', 't > 1 && e-cd(玛薇卡) > 10');
    const rC = simulate({ info: { name: '异步记录→条件' }, actions: [kp, cond] }, EV_MV, { durationSec: 4 });
    check('26.2 keyup/keypress(E)：异步记录在记录时刻后对 e-cd 条件生效（不是同步写）',
      evsOf(rC.events, 'CommandStart', (e) => /读异步记录/.test(e.name || '')).length > 0,
      `commands=${rC.summary.commandCount}`);
  }

  /* ---- 26.2b Q64：大跳后的异步 attempt/commit 仍按 shot 帧读数（advanceTo 微步进） ---- */
  {
    // 动作 = keypress(VK_E), wait(1.5)：主循环一次大跳 1500ms。E 起手帧 9（按键 133ms + 2 帧），
    // 数据 cd=[[0,18,900]] → 屏显从帧 27（9+18）开始、readyFrame=9+18+900=927。
    // 防抖 200ms 后第 1 次截图在 333ms（帧 19）读不到；第 2 次截图在 333+65+100=498ms（帧 29）读到
    // (927-29)/60 → R-O4 量化 = 14.9s；commit 在 doneAt=563ms（都在大跳终点 1633ms 之前）。
    const a = mk('玛薇卡-大跳异步', '玛薇卡', 'keypress(VK_E), wait(1.5)', 't < 0.05');
    const r = simulate({ info: { name: '大跳异步' }, actions: [a] }, EV_MV, { durationSec: 4 });
    const { starts, ends } = cmdTimes(r);
    const ocr = ocrEvents(r);
    const t0 = starts[0].t;
    const eStart = evsOf(r.events, 'ActionStart', (e) => e.action === 'skill' && e.char === '玛薇卡')[0];
    check('26.2b 大跳后异步检测：主循环一次 wait(1.5) 大跳（指令 1500ms），E 检测仍在自己的到期时刻执行',
      !!eStart && !!starts[0] && ends[0].t - starts[0].t === 1500 && ocr.length === 1,
      `cmd=${starts[0] ? ends[0].t - starts[0].t : '?'} ocr=${ocr.length}`);
    check('26.2b 异步 attempt 在 world.ms === dueMs === shotAt 执行：第 1 次 333ms 读不到 → 第 2 次 498ms 读到（attempts=2）',
      ocr.length === 1 && ocr[0].attempts === 2 && ocr[0].source === 'async'
      && ocr[0].tStart - t0 === TIMING.eDebounceMs + OCR + TIMING.eOcrRetryGapMs
      && ocr[0].tEnd - ocr[0].tStart === OCR,
      ocr[0] ? `att=${ocr[0].attempts} relStart=${ocr[0].tStart - t0} dur=${ocr[0].tEnd - ocr[0].tStart}` : '无 Ocr');
    // 严格屏显口径：value 必须等于 shot 那一帧（498ms/帧 29）的屏显量化值，
    // 而不是大跳终点（1633ms/帧 97）的当前状态值（那会读到 ≈13.8s 的未来偏差）。
    const shotFrame = Math.floor(ocr[0].tStart * 60 / 1000);
    const readyFrame = eStart.frame + 18 + 900;
    const vAtShot = Math.floor(Math.max(0, readyFrame - shotFrame - 1) / 60 * 10) / 10;
    check('26.2b 异步读数是 shot 帧（498ms/帧 29）的屏显历史值 14.9s，不是大跳终点的未来值',
      ocr[0].value === vAtShot && ocr[0].value === 14.9,
      `value=${ocr[0].value} 期望=${vAtShot} shotFrame=${shotFrame} ready=${readyFrame}`);
    check('26.2b commit 在识别完成时刻 doneAt=563ms（不等大跳结束）',
      ocr[0].tEnd === ocr[0].tStart + OCR && ocr[0].tEnd < t0 + 1500, `tEnd=${ocr[0].tEnd} t0=${t0}`);
  }

  /* ---- 26.2c Q64：eLastUse（LastSkillTime）在触发时刻写一次（不回写过去/不在 commit 回写） ---- */
  {
    // 八重神子 3 充能：keyup(E) 不真的放 E → 异步检测读不到（屏显是充能数）→ 4 次重试全 0 → 名单外 miss。
    // eLastUse 在 keyup 触发时刻写一次；之后 e fast 用 LastSkillTime + 完整 CD（数据变体 240f=4s）判 CD 中 → 不按 E。
    // （若 eLastUse 回退到更早/未写，e fast 会立即放出 E 并产生 ActionStart(skill) → 断言失败。）
    const k = mk('八重神子-keyup', '八重神子', 'keyup(VK_E), wait(0.9), e fast', 't < 0.05');
    const r = simulate({ info: { name: 'eLastUse' }, actions: [k] }, ['八重神子', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 4 });
    const eStarts = evsOf(r.events, 'ActionStart', (e) => e.action === 'skill' && e.char === '八重神子');
    check('26.2c eLastUse 在 keyup 触发时刻写一次：之后 e fast 按 LastSkillTime+完整 CD 判 CD 中（不回退到更早时刻）',
      eStarts.length === 0 && r.summary.eRecordCount === 0 && r.summary.eOcrAttemptCount === 4,
      `eStarts=${eStarts.length} att=${r.summary.eOcrAttemptCount} rec=${r.summary.eRecordCount}`);
  }

  /* ---- 26.3 Q/burst 语义核对（R-O10：就绪分类成本 + 10 轮上限 + 成功/入 CD 1500ms + Unknown 不 1500ms） ---- */
  // 动作级切人识别 50ms 在 CommandStart 之前单独计入，不再出现在指令耗时里。
  const Q_BASE = ANCIENT + TIMING.qRoundMs + ANCIENT;   // 55+200+55 = 310
  {
    const q = mk('玛薇卡-Q', '玛薇卡', 'q', 't < 0.05');
    const rQ = simulate({ info: { name: 'Q 成功' }, actions: [q] }, EV_MV, { durationSec: 4 });
    const { starts, ends } = cmdTimes(rQ);
    check('26.3 Q 成功：先就绪分类（截图+古树检测用时）+ 每轮 200ms + 判定 → 成功后 +1500ms',
      ends[0].t - starts[0].t === Q_BASE + TIMING.qSuccessMs
      && rQ.summary.qCount === 1 && rQ.summary.qRetryRounds >= 1,
      `dur=${ends[0].t - starts[0].t} 期望=${Q_BASE + TIMING.qSuccessMs}`);
  }
  {
    // 能量 0 → Q 未就绪：R-O10 的“就绪分类成本”仍要记账（旧实现只在未就绪时记 ancient，看起来对；
    // 旧实现就绪时反而漏记 → 这里同时断言“就绪路径也包含该成本”，见 26.3 成功用例的 325ms 基数）。
    const q = mk('芙宁娜-Q', '芙宁娜', 'q', 't < 0.05');
    const rN = simulate({ info: { name: 'Q 未就绪' }, actions: [q] }, EV_MV, { durationSec: 4, startEnergyPct: 0 });
    const { starts, ends } = cmdTimes(rN);
    check('26.3 Q 未就绪：立即返回（≈截图+古树检测用时，不进入 10 轮、也不 +1500ms）',
      ends[0].t - starts[0].t === ANCIENT && rN.summary.qNotReadyCount === 1
      && ends[0].t - starts[0].t < 500,
      `dur=${ends[0].t - starts[0].t} qNotReady=${rN.summary.qNotReadyCount}`);
    check('26.3 Q 未就绪：诊断含原因（能量不足）与就绪分类成本',
      rN.diagnostics.some((d) => /Q 就绪判定失败（能量不足）/.test(d.text) && /就绪分类成本 55ms/.test(d.text)),
      rN.diagnostics.filter((d) => /Q 就绪判定失败/.test(d.text)).map((d) => d.text).join(' | '));
  }
  {
    // Unknown：就绪分类通过、但按键落地时正好进入受击硬直 → 本轮没放出 Q，且轮末 qReady=false →
    // 只检测这一轮就结束（不重试 10 轮、不 +1500ms）。用固定 seed 构造（第 1 次敌人攻击时刻与决策轮对齐）；
    // seed=4 在新口径（动作间 50+50ms）下复现该竞态：Q 指令耗时 = Q_BASE（310ms < 1500ms）。
    const q = mk('玛薇卡-Q', '玛薇卡', 'q', 't() > 5.05');
    const rU = simulate({ info: { name: 'Q Unknown' }, actions: [q] }, EV_MV, { durationSec: 20, seed: 4 });
    const { starts, ends } = cmdTimes(rU);
    check('26.3 Q Unknown（受击硬直竞态）：只检测这一轮就结束、不应用 1.5s',
      rU.summary.qUnknownCount === 1 && ends[0].t - starts[0].t === Q_BASE
      && ends[0].t - starts[0].t < 1500,
      `qUnknown=${rU.summary.qUnknownCount} dur=${ends[0].t - starts[0].t} 期望=${Q_BASE}`);
  }
  check('26.3 Q 常量与源码一致：每轮 Q+200ms、成功/入 CD +1500ms、最多 10 轮',
    TIMING.qRoundMs === 200 && TIMING.qSuccessMs === 1500 && TIMING.qMaxRounds === 10,
    `${TIMING.qRoundMs}/${TIMING.qSuccessMs}/${TIMING.qMaxRounds}`);

  /* ---- 26.4 真实整机回归：《火芙万茜》《编辑测试》E 次数 / E CD 记录 / CD 内不再放 E（D13/Q45） ---- */
  {
    const ePairFire = eSkillCdPairs(fire.events);
    const eCdsFire = ePairFire.cds;
    const overlapFire = [];
    for (const cd of eCdsFire) {
      const end = cd.t + Math.round(Number(cd.frames) * 1000 / 60);
      for (const st of ePairFire.starts) {
        if (String(st.char) === String(cd.char) && st.t > cd.t && st.t < end) overlapFire.push(`${st.char}@${st.t}∈(${cd.t},${end})`);
      }
    }
    check('26.4 《火芙万茜》：E 起手都有 CooldownStart（受击打断在 CD 生效前按 R-H4 作废属合法例外，D8 不退化）',
      ePairFire.starts.length > 0 && ePairFire.paired.length === ePairFire.cds.length
      && ePairFire.missing.every((m) => eMissingLegitimate(m, fire.durationMs)),
      `starts=${ePairFire.starts.length} cds=${ePairFire.cds.length} 无CD=${ePairFire.missing.map((m) => `${m.st.char}@${m.st.t}/${m.end ? m.end.reason : '无End'}`).join(',') || '0'}`);
    check('26.4 《火芙万茜》：没有 skill ActionStart 落在前一次 E 的 CD 窗口内（D13/Q45 不退化）',
      overlapFire.length === 0, overlapFire.slice(0, 3).join('; '));
    // v0.22 连段计数器修复（engine）+ 数据 v3.4：E 后的普攻 N3→N1（旧 core 会变 N2）→ 动画长度不同 →
    // 整条时间轴漂移 → 本模拟 120s 内 E CD 同步/异步检测次数与记录数变化（旧 core 22 次记录 → v0.22 19 次记录、
    // Ocr 36 → 38）；这是**预期的时间轴漂移**（engine-agent 已确认，不是 core 缺陷），断言口径不变，只按新语义更新。
    // v0.23 / D1（规格 §1）：玛薇卡冷 tap E 由「recast-cd 空壳变体（al=39）」改为「进入型变体（al=28）」，E 段
    // 缩短 → 整条时间轴再次漂移：本模拟 120s 内 E 记录 19 → 20、兜底 6 → 7、miss 13 → 7、Ocr 38 → 34。
    // v0.24 / Q98（冻结后移敌人攻击）：攻击事件被后移 → 世界主 RNG 的取数次数/顺序改变 → 换人 ping 等时序漂移，
    // 本模拟再次漂移：E 记录 20 → 21、兜底 7 不变、miss 7 不变、Ocr 34 → 35。
    // 逐角色 Ocr（v0.24 实测）：茜特菈莉 14（7 次 miss + 7 次记录）/ 芙宁娜 6 / 玛薇卡 7（兜底 MinRemaining 15）/
    // 枫原万叶 8；合计 35 = 记录 21 + 兜底 7 + miss 7。
    // v0.25 / D19 + D21（换人窗口受击目标改 incoming + Q98 reset 不再倒回过去、钳到当前帧结算）：
    // 敌人攻击时点/次数与后续 RNG 序列再次漂移 → E 记录 21 → 20、兜底 7 不变、miss 7 不变、Ocr 35 → 34。
    // 逐角色 Ocr（v0.25 实测）：茜特菈莉 14（7 次 miss + 7 次记录）/ 芙宁娜 5 / 玛薇卡 7（兜底 MinRemaining 15）/
    // 枫原万叶 8；合计 34 = 记录 20 + 兜底 7 + miss 7。（D21 对照：仅回退 reset 钳制时仍是旧值 21/35。）
    // v0.26 / R-I5（完整预输入：LMB 真实预输入必须按住到窗口，tap / 窗口前松开丢弃）：
    // 万叶 `attack,keydown(E),wait(0.48),keyup(E),attack(0.3)` 与茜特菈莉/玛薇卡的 attack tap 有落在不可取消帧的预输入被丢弃
    // → 整条时间轴再次漂移：E 记录 20 → 18（万叶 8 → 6）、兜底 7 不变、miss 7 不变、Ocr 34 → 32。
    // 逐角色 Ocr（v0.26 实测）：茜特菈莉 14（7 次 miss + 7 次记录）/ 芙宁娜 5 / 玛薇卡 7（兜底 MinRemaining 15）/
    // 枫原万叶 6；合计 32 = 记录 18 + 兜底 7 + miss 7。
    // v0.26 / 审计 P1-2（玛薇卡 NS 不再 960 硬到期、Q 不刷满点）：玛薇卡夜魂值消耗减少 → 战斗意志获取减少 →
    // 玛薇卡 Q 节奏变化 → 整条时间轴再次漂移：E 记录 18 → 17（枫原万叶 6 → 5）、兜底 7 不变、miss 7 不变、Ocr 32 → 31。
    // 逐角色 Ocr（v0.27 P2 / R-O5 修订后实测）：茜特菈莉 14（7 次 miss + 7 次记录）/ 芙宁娜 5 / 玛薇卡 7（兜底 MinRemaining 15）/
    // 枫原万叶 5（1 次记录 + 4 次 miss）；合计 31 = 记录 13 + 兜底 7 + miss 11。
    // v0.27 P2（R-O5 修订）：万叶 4 次 miss = keydown(E) 后的 0.2s 异步 OCR 落在 high_plunge 空中段，E 屏显不可识别
    // （旧实现会在下落攻击中读普通 E 屏显 → 记成记录）；记录制下按“读不到”处理：万叶不在 BGI 兜底名单 → 记录不变，不伪造 CD。
    // （其余断言：实结算攻击 10 次 / 1 命中 / 1 硬直 / 1 打断、盾覆盖 >90% 均不变；万叶 4 次 miss 不进入 e-cd/e-ready 判定。）
    const fireOcr = ocrEvents(fire);
    const fireFallbacks = fireOcr.filter((o) => o.fallback !== null);
    const fireMisses = fireOcr.filter((o) => o.value === 0);
    // v0.29（用户 2026-12-16 长按/重击新规则：entry 选档 + 非最大档 shift 以 A=F 为锚 + 重击统一 15f/aim 不变）：
    //   万叶 `keydown(E),wait(0.48),keyup(E)` 实测 hold = R−P = 29f < 新 hold=1 entry 31f → 仍按 tap 结算；
    //   非最大档 shift 由旧 v0.28 的“释放帧锚 = hold = 29f”改为 A=F=min(hit 10, CD 8)=8f → shift = (R−P) − 8 = 21f（旧 29f）
    //   → E 与下落窗口整体前移 8f（E 结束 P+77+21；下落窗口 fallFrom P+24+21、land P+77+21）；
    //   时间轴漂移使万叶 E 多出 3 次可识别记录（5 → 8）→ 总数 Ocr 31 → 34：记录 17 → 20、兜底 7 不变、miss 7 不变（全为茜特菈莉）；
    //   敌人攻击 9 → 12 次（仍全被盾/无敌挡下：0 命中/0 硬直/0 打断）。
    // v0.37：玛薇卡 Q中/残差窗口E就绪改为源码skillBikeRefresh：al39且保持bike，不再错误toggle回ring延寿/补80。
    // 更正的bike耗点改变整条策略时间轴（不是输入/Q/其它角色规则改动）：最终检查39次=记录20+兜底7+miss12；
    // 其中38条Ocr事件在120s内发出，1次尾部未决检查计入summary但事件落在模拟截止之后。E起手25→26（尾帧119650仍在执行）。
    // 逐角色Ocr38：茜特菈莉19/芙宁娜6/玛薇卡7（兜底MinRemaining15）/枫原万叶6；miss全为茜特菈莉12。
    // v0.44：用户用全局25ms原始输入队列替换旧同键50ms全吞；自动hold从实际Down+时长锚定。
    // 真实《火芙万茜》时间轴再次合法漂移：检查30=记录18+兜底6+miss6，30条Ocr全部在120s内。
    // 逐角色Ocr30：茜特菈莉12/芙宁娜5/玛薇卡6（均兜底MinRemaining15）/枫原万叶7；miss6全为茜特菈莉。
    check('26.4 《火芙万茜》：E 屏显 CD 记录制生效（v0.44全局FIFO后检查30=记录18+兜底6+miss6；120s内Ocr事件30无未决尾项）',
      fire.summary.eRecordCount === 18 && fire.summary.eFallbackCount === 6 && fire.summary.eFallbackMissCount === 6
      && fireOcr.length === 30 && fire.summary.eOcrCheckCount === 30
      && fire.summary.eOcrCheckCount - fireOcr.length === 0
      && fire.summary.eOcrCheckCount === fire.summary.eRecordCount + fire.summary.eFallbackCount + fire.summary.eFallbackMissCount,
      `rec=${fire.summary.eRecordCount} fb=${fire.summary.eFallbackCount} miss=${fire.summary.eFallbackMissCount} check=${fire.summary.eOcrCheckCount} events=${fireOcr.length}`
      + ` byChar=${JSON.stringify(fireOcr.reduce((m, o) => { const k = String(o.target); m[k] = (m[k] | 0) + 1; return m; }, {}))}`);
    check('26.4 《火芙万茜》：兜底表只命中名单内角色——6次MinRemaining全是玛薇卡、value=15（数据900f），0次SetFull',
      fireFallbacks.length === 6 && fire.summary.eFallbackCount === 6
      && fire.summary.eFallbackSetFullCount === 0 && fire.summary.eFallbackMinRemainingCount === 6
      && fireFallbacks.every((o) => o.target === '玛薇卡' && o.fallback === 'MinRemaining' && o.value === 15),
      `fb=${fireFallbacks.map((o) => `${o.target}/${o.fallback}/${o.value}`).join(',')}`);
    // v0.37：刷新形态纠错后的时间轴漂移使茜特菈莉12次读不到；枫原万叶仍0 miss（其6次事件全为可识别记录）。
    check('26.4 《火芙万茜》：读不到→保持记录不变（v0.44后6次miss全为茜特菈莉；枫原万叶0 miss，R-O12不变）',
      fireMisses.length === 6 && fire.summary.eFallbackMissCount === 6
      && fireMisses.filter((o) => o.target === '茜特菈莉').length === 6
      && fireMisses.filter((o) => o.target === '枫原万叶').length === 0,
      `miss=${fireMisses.map((o) => o.target).join(',')}`);
    // Q64 之后护盾由引擎 E CD（16s）+ 护盾 20s 决定。v0.23 / D1 后时间轴再次漂移 → 茜特菈莉 7 次 E CD 屏显
    // 读不到（fresh cast 的 start_delay 300ms > 检测窗口）→ 盾覆盖率更高，敌人攻击**全部**被护盾/无敌挡下
    // （0 次命中、0 次硬直、0 次打断）；上一条注释里 v0.22 的「18 挡 2 中」事实被 D1 的漂移取代。
    // v0.24 / Q98：冻结把部分攻击后移出 120s 窗口（19 次 → 15 次），但仍全部被挡下 —— 断言只看“0 命中/0 硬直”，
    // 不再钉死攻击次数（次数随后移量变化，属 Q98 预期行为）。
    // v0.25 / D21：reset 倒回钳到当前帧后不再产生“过去时间点的攻击”，本模拟实际结算 9 次攻击，仍全部被挡下。
    // v0.26 / R-I5：时间轴漂移（见上）→ 本模拟实际结算 10 次攻击，其中 1 次落在盾/无敌空档 → 1 命中、1 轻硬直、1 打断；
    // 盾覆盖率仍 >90%（实测 95.7%）。断言改为锁定 R-I5 后确定值（seed 固定），不再要求“全部 0 命中”。
    const enemyAtkFire = evsOf(fire.events, 'EnemyAttack');
    const enemyAtkHits = enemyAtkFire.filter((e) => e.result === 'hit');
    check('26.4 《火芙万茜》：盾覆盖率 >90%（茜特菈莉 E 16s CD < 护盾 20s，屏显记录可读后按 CD 施放）',
      fire.summary.shieldCoverPct !== null && fire.summary.shieldCoverPct > 90 && fire.summary.shieldCoverPct <= 100,
      `shield=${fire.summary.shieldCoverPct}%`);
    // v0.29：万叶 E shift 28 → 20（前移 8f）→ 整条时间轴再漂移；本模拟实际结算 12 次攻击，全部落在盾/无敌保护内（0 命中、0 硬直、0 打断），盾覆盖仍 >90%。
    // v0.30：玛薇卡 Q 免消耗窗口对齐源码（Q+105 起，mavuika-burst 420f；旧口径 Q 起手即免）→ Q 后窗前 105f 的多跳 tick 正常扣点
    //   → 各轮 NS 更早耗尽（结束提前约 0.05~2.7s）→ 玛薇卡战车/环形态与后续动作时点漂移 → 本模拟实际结算 9 次攻击（12 → 9；v0.30 实测 8800/27083/32383/36917/
    //   52117/67633/86083/93867/110933ms，全部落在盾/无敌保护内：0 命中、0 硬直、0 打断），盾覆盖仍 >90%。E 屏显 Ocr/兜底/miss 计数不变。
    // v0.36 q-invuln-swap（口径 B）：5★/芭芭拉 Q 的 ready/可换人解锁提前到 to_swap → BGI 策略等“可换人”后换人的时点
    //   提前 → 时间轴整体漂移：本模拟实际结算 12 → 9 → 11 次攻击（仍全部被盾/无敌挡下：0 命中/0 硬直/0 打断，
    //   盾覆盖仍 >90%）。只更新次数锁定（该次数本为时间轴确定值，非语义不变量）；“全部挡下”断言不变。
    // v0.37：同一更正的玛薇卡时间轴漂移使实结算攻击11→9次，其中1次落盾/无敌空档（1命中/1轻硬直/1打断）；
    // 盾覆盖仍93.8%>90%。只更新确定的时间轴计数（旧“0命中”是旧错形态的偶然结果，不是D3不变量）。
    check('26.4 《火芙万茜》：敌人攻击结算（v0.44后实结算8次：1命中/1硬直/1打断、7次挡下，1次命中仍产生硬直/打断，盾覆盖>90%不变）',
      enemyAtkFire.length === 8 && enemyAtkHits.length === 1
      && fire.summary.hitstunCount === 1 && fire.summary.interruptedCount === 1,
      `atk=${enemyAtkFire.length} results=${[...new Set(enemyAtkFire.map((e) => e.result))].join(',')} hitstun=${fire.summary.hitstunCount} interrupted=${fire.summary.interruptedCount} hits=${enemyAtkHits.length}`);
    const firstCast = {};
    for (const st of ePairFire.starts) if (firstCast[String(st.char)] === undefined) firstCast[String(st.char)] = st.t;
    const ocrFire = ocrEvents(fire);
    const badRecord = ocrFire.filter((o) => o.value > 0 && firstCast[String(o.target)] !== undefined && o.tEnd < firstCast[String(o.target)]);
    check('26.4 《火芙万茜》：E CD 记录时刻晚于该角色首次 E 释放（记录制时间戳合理）',
      ocrFire.length > 0 && badRecord.length === 0, `Ocr=${ocrFire.length} 异常=${badRecord.length}`);
    check('26.4 《火芙万茜》：summary 的 E 检测计数与事件一致（记录 + 兜底 = 检测次数）',
      fire.summary.eOcrCheckCount === fire.summary.eRecordCount + fire.summary.eFallbackCount + fire.summary.eFallbackMissCount,
      `check=${fire.summary.eOcrCheckCount} rec=${fire.summary.eRecordCount} fb=${fire.summary.eFallbackCount} miss=${fire.summary.eFallbackMissCount}`);
  }
  {
    const farmStrategy = readStrategy('编辑测试（仅作示例）.json');
    const farmTeam = ['茜特菈莉', '爱可菲', '芙宁娜', '枫原万叶'];
    const farmRes = simulate(farmStrategy, farmTeam, { durationSec: 60 });
    const farmEStarts = evsOf(farmRes.events, 'ActionStart', (e) => e.action === 'skill');
    const farmECds = evsOf(farmRes.events, 'CooldownStart', (e) => e.skill === 'E');
    const overlapFarm = [];
    for (const cd of farmECds) {
      const end = cd.t + Math.round(Number(cd.frames) * 1000 / 60);
      for (const st of farmEStarts) {
        if (String(st.char) === String(cd.char) && st.t > cd.t && st.t < end) overlapFarm.push(`${st.char}@${st.t}`);
      }
    }
    check('26.4 《编辑测试》：ok + E 的 ActionStart 数 = CooldownStart(E) 数 > 0',
      farmRes.ok === true && farmEStarts.length > 0 && farmEStarts.length === farmECds.length,
      `ok=${farmRes.ok} ${farmEStarts.length}/${farmECds.length} ${farmRes.error || ''}`);
    check('26.4 《编辑测试》：CD 窗口内没有第二次 E（D13/Q45 不退化）', overlapFarm.length === 0, overlapFarm.slice(0, 3).join('; '));
    check('26.4 《编辑测试》：E/Q CD 检测产生了 Ocr 事件（记录制链路在真实策略上生效）',
      ocrEvents(farmRes).length > 0, `Ocr=${ocrEvents(farmRes).length}`);
  }

  /* ---- 26.5 资源门槛诊断（与 ENGINE 的唯一跨文件接口，防御式） ---- */
  {
    const hasQDetail = g(`typeof TLWorld !== 'undefined' && typeof TLWorld.prototype.qReadyDetail === 'function'`);
    const hasRes = g(`typeof TL_RES !== 'undefined' && !!TL_RES && !!TL_RES.chars && !!TL_RES.chars['玛薇卡']`);
    if (hasQDetail && hasRes) {
      // 把玛薇卡初始战斗意志改成 0（资源门槛 [2,0,100] 不满足）→ execQ 必须写出“特殊资源不足（战斗意志）”并计数。
      const resBefore = g(`JSON.stringify(TL_RES.chars['玛薇卡'])`);
      g(`TL_RES.chars['玛薇卡'] = TL_RES.chars['玛薇卡'].map((e) => (e[0] === 0 ? [0, e[1], 0] : e))`);
      try {
        const q = mk('玛薇卡-Q', '玛薇卡', 'q', 't < 0.05');
        const rR = simulate({ info: { name: 'Q 资源门槛' }, actions: [q] }, EV_MV, { durationSec: 5 });
        check('26.5 资源门槛：玛薇卡 FS=0 时 execQ 写“特殊资源不足（战斗意志）”诊断并 qNotReadyCount++',
          rR.summary.qBlockedByResourceCount > 0 && rR.summary.qNotReadyCount > 0
          && rR.diagnostics.some((d) => /特殊资源不足（战斗意志）/.test(d.text)),
          `blocked=${rR.summary.qBlockedByResourceCount} notReady=${rR.summary.qNotReadyCount}`);
        check('26.5 资源门槛：summary.qBlockedByResourceCount > 0（ENGINE 的 qReadyDetail 可用时）',
          rR.summary.qBlockedByResourceCount > 0, String(rR.summary.qBlockedByResourceCount));
      } finally {
        g(`TL_RES.chars['玛薇卡'] = ${resBefore}`);
      }
    } else {
      check('26.5 资源门槛：ENGINE(qReadyDetail)/DATA(TL_RES) 未就绪时 qBlockedByResourceCount 恒为 0（防御式约定）',
        fire.summary.qBlockedByResourceCount === 0, `qBlocked=${fire.summary.qBlockedByResourceCount}`);
    }
  }

  /* ---- 26.6 TL_BGI_TIMING 终值与源码常量对照 ---- */
  {
    check('26.6 E 检测常量（源码 Avatar.cs:609-636 / CombatCommand.cs:323-359 / ESkillCdTracker.cs:59-114）',
      TIMING.ePollMs === 35 && TIMING.eWindowMs === 200 && TIMING.eDebounceMs === 200
      && TIMING.eOcrRetryCount === 4 && TIMING.eOcrRetryGapMs === 100 && TIMING.eHoldMs === 1000,
      JSON.stringify({ poll: TIMING.ePollMs, win: TIMING.eWindowMs, debounce: TIMING.eDebounceMs, tries: TIMING.eOcrRetryCount, gap: TIMING.eOcrRetryGapMs, hold: TIMING.eHoldMs }));
    check('26.6 兜底名单（ESkillCdTracker.CdFallbackMap）',
      JSON.stringify(TIMING.eFallbackSetFull) === JSON.stringify(['莉奈娅'])
      && JSON.stringify(TIMING.eFallbackMinRemaining) === JSON.stringify(['玛薇卡', '法尔伽']),
      JSON.stringify({ setFull: TIMING.eFallbackSetFull, minRemaining: TIMING.eFallbackMinRemaining }));
    check('26.6 兜底完整 CD（BGI combat_avatar.json 的 SkillCd：玛薇卡15 / 法尔伽12 / 莉奈娅18）',
      TIMING.eFallbackFullCdSec['玛薇卡'] === 15 && TIMING.eFallbackFullCdSec['法尔伽'] === 12 && TIMING.eFallbackFullCdSec['莉奈娅'] === 18,
      JSON.stringify(TIMING.eFallbackFullCdSec));
    check('26.6 源码明确常量：切人 250ms/轮、ready 10ms+20×(150ms+识别)、attack 200ms、charge 默认 1000ms',
      TIMING.switchPollMs === 250 && TIMING.readySleepMs === 10 && TIMING.readyPollMs === 150
      && TIMING.readyMaxPolls === 20 && TIMING.attackHitMs === 200 && TIMING.chargeDefaultMs === 1000,
      JSON.stringify({ switchPoll: TIMING.switchPollMs, ready: [TIMING.readySleepMs, TIMING.readyPollMs, TIMING.readyMaxPolls], attack: TIMING.attackHitMs, charge: TIMING.chargeDefaultMs }));
    // 动作间约 0.1s 的新口径：条件求值识别 50 + 动作级切人识别 50（两段固定值），旧 15ms 估算常量全部删除。
    check('26.6 动作间约 0.1s = 条件求值识别 50ms + 动作级切人识别 50ms；旧 15ms 常量与 decisionBaseMs/rotateMs 已删除',
      TIMING.condEvalRecogMs === 50 && TIMING.actionSwitchRecogMs === 50
      && TIMING.decisionBaseMs === undefined && TIMING.rotateMs === undefined
      && TIMING.readyRecogMs === undefined && TIMING.switchRecogMs === undefined && TIMING.checkRecogMs === undefined,
      JSON.stringify({ cond: TIMING.condEvalRecogMs, actSwitch: TIMING.actionSwitchRecogMs, old: [TIMING.decisionBaseMs, TIMING.rotateMs, TIMING.readyRecogMs, TIMING.switchRecogMs, TIMING.checkRecogMs] }));
  }
}

/* ==================================================================== */
section('27) R-A2 扩展：真实策略「E 后连点攻击键」→ 动作轴出现下落攻击段（万叶，air=0 真暴露判据）');
{
  // 用户复现：万叶 E 后连点攻击键，下落攻击至今没出现过（实战必然出现）。
  // 根因：_applyAirWindows 只在 rec.air===2 才用 f[4]/f[5] 开窗，而万叶 E 数据 air=0。
  // 修正判据：f[4]/f[5] < al 且 < f[12]（to_delay≈to_invalid）才算真实可下落 → air=0 的 E 也能开窗。
  // 策略：e,wait(0.4),attack —— E 起手后 0.4s 的 LMB 落在窗口 [33,86] 内 → high_plunge 取消 E。
  const mkPlungeAct = (character, cmd, idx) => {
    const a = API.createAction({ name: '万叶E连点', character, type: 4, action: cmd, ensureCast: false });
    a.index = idx;
    a.conditionText = '';
    return a;
  };
  const plungeTeam = ['枫原万叶', '芙宁娜', '钟离', '夜兰'];
  const plungeRes = simulate({
    info: { name: 'E后连点攻击' },
    actions: [mkPlungeAct('枫原万叶', 'e,wait(0.4),attack', 99101)],
  }, plungeTeam, { durationSec: 8 });
  check('27.1 真实合成策略 ok=true（万叶 + 3 名有时序数据的角色）', plungeRes.ok === true, plungeRes.error || '');

  const pStarts = evsOf(plungeRes.events, 'ActionStart');
  const pEnds = evsOf(plungeRes.events, 'ActionEnd');
  const pAir = evsOf(plungeRes.events, 'Airborne');
  const wy = '枫原万叶';
  const eStart = pStarts.find((e) => e.char === wy && e.action === 'skill');
  const win = pAir.find((e) => e.char === wy && e.kind === 'window');
  const plungeStarts = pStarts.filter((e) => e.char === wy && e.action === 'high_plunge');
  const plungeAir = pAir.filter((e) => e.char === wy && e.kind === 'plunge');
  check('27.2 E 后连点攻击键 → 动作轴事件流里出现下落攻击 ActionStart(high_plunge)（真实数据，非 fixture）',
    !!eStart && plungeStarts.length > 0,
    `E@${eStart && eStart.t} 下落=${plungeStarts.map((e) => `high_plunge@${e.t}`).join(',')}`);
  check('27.3 LMB 落在 E 的帧表下落窗口内（window 起点 ≤ 下落帧 < window 结束）',
    !!win && !!plungeAir[0] && plungeAir[0].frame >= win.fallFrom && plungeAir[0].frame < win.fallUntil,
    win ? `window[${win.fallFrom},${win.fallUntil}] 下落帧=${plungeAir[0] && plungeAir[0].frame}` : '无 window');
  check('27.4 下落攻击取消 E（ActionEnd reason=cancel，结束帧 = 下落起手帧）',
    !!plungeStarts[0] && pEnds.some((e) => e.char === wy && e.action === 'skill' && e.reason === 'cancel' && e.endFrame === plungeStarts[0].frame),
    pEnds.filter((e) => e.char === wy && e.action === 'skill').map((e) => `${e.endFrame}/${e.reason}`).join(','));
  const land = pAir.find((e) => e.char === wy && e.kind === 'land' && !!plungeAir[0] && e.frame === plungeAir[0].fallUntil);
  check('27.5 下落落地 = 下落动作时长（Airborne(land) 帧 = plunge.fallUntil）',
    !!land && !!plungeAir[0] && land.frame === plungeAir[0].landFrame,
    land ? `land@${land.frame} / fallUntil=${plungeAir[0].fallUntil}` : '无 land');

  // 动作轴：万叶动作行里必须出现“下落攻击”段（P + tooltip 动作：下落攻击），起点与引擎 ActionStart 对齐
  const plungeAxes = tlBuildAxes(plungeRes.events, {
    chars: plungeRes.chars, durationMs: plungeRes.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS,
  });
  const wySegs = plungeAxes.rows
    .filter((r) => r.lane === 'action' && (r.char === wy || r.charName === wy))
    .flatMap((r) => r.segments);
  const plungeSeg = wySegs.find((s) => !!plungeStarts[0] && s.startMs === plungeStarts[0].t && allTextOfSeg(s).includes('下落攻击'));
  check('27.6 tlBuildAxes：动作轴存在万叶“下落攻击”段（labelSegs[0]=P、tooltip 动作=下落攻击、起点=ActionStart）',
    !!plungeSeg && plungeSeg.labelSegs[0] === 'P' && allTextOfSeg(plungeSeg).includes('动作：下落攻击')
    && !!plungeSeg.frames && plungeSeg.frames.startFrame === plungeStarts[0].frame,
    plungeSeg ? `seg=${plungeSeg.startMs}ms label=${JSON.stringify(plungeSeg.labelSegs)} frames=${JSON.stringify(plungeSeg.frames)}` : '无下落段');
  check('27.7 动作轴下落段出现在 E 段之后（E 被人为取消，不再占满到自然结束）',
    !!plungeSeg && wySegs.some((s) => s.labelSegs[0] === 'E' && s.startMs < plungeSeg.startMs && s.endMs === plungeSeg.startMs),
    wySegs.map((s) => `${s.labelSegs[0]}@${s.startMs}-${s.endMs}`).join(' '));
}

/* ==================================================================== */
section('28) Wave2 遗留：同一类别多实例增益按时间重叠拆多行（进展 §4.2 P5 / 契约 §9 #15）');
{
  // 合成 Status：kind='gadget' → 类别固定为「召唤物」（tlAxesBuffCat 只看 kind，不依赖 TL_STATUSES 数据）
  const stackBuffs = {
    'stack-g1': { n: '重叠效果', kind: 'gadget', cat: '召唤物' },
    'stack-g2': { n: '重叠效果', kind: 'gadget', cat: '召唤物' },
    'stack-g3': { n: '重叠效果', kind: 'gadget', cat: '召唤物' },
  };
  const stackChars = [{ key: '测试者', name: '测试者', el: 4, slot: 0 }];
  const stackAxis = (evs) => tlBuildAxes(evs, { chars: stackChars, durationMs: 20000, buffs: stackBuffs, charsData: {} });
  const addStack = (key, t, frames) => ({ t, type: 'StatusAdd', char: '测试者', key, kind: 'gadget', durationFrames: frames });
  const catRows = (ax) => ax.rows.filter((r) => r.lane === 'buff' && r.cat === '召唤物');
  const buffSegCount = (ax) => ax.rows.filter((r) => r.lane === 'buff').reduce((n, r) => n + r.segments.length, 0);
  const rowNoOverlap = (row) => row.segments.every((s, i) => i === 0 || s.startMs >= row.segments[i - 1].endMs);

  /* ---- 28.1 两个时间上重叠的同类段 → 2 条子行（原来在 1 行里叠画） ---- */
  const overlapAx = stackAxis([addStack('stack-g1', 1000, 300), addStack('stack-g2', 2000, 300)]);   // 1000–6000 / 2000–7000
  const ovRows = catRows(overlapAx);
  check('P5：同角色同类别两个时间重叠的段 → 拆成 2 条子行（sub-lane）',
    ovRows.length === 2 && ovRows.every((r) => r.segments.length === 1),
    `行 ${ovRows.length}：${ovRows.map((r) => r.segments.length).join('/')}`);
  check('P5：每条子行内部段两两不重叠（行内不再叠画，只靠多行表达）', ovRows.every(rowNoOverlap), '');
  check('P5：子行结构 = lane:buff + 相同 char/charName/cat；catCont 只从第 2 行起、catRow 从 2 起',
    ovRows.every((r) => r.lane === 'buff' && r.char === '测试者' && r.charName === '测试者' && r.cat === '召唤物')
    && !ovRows[0].catCont && ovRows[0].catRow === undefined
    && ovRows[1].catCont === true && ovRows[1].catRow === 2,
    ovRows.map((r) => `catCont=${!!r.catCont},catRow=${r.catRow}`).join(' ; '));
  check('P5：贪心分配按段起点顺序（第 1 行给起点更早的段，第 2 行给后加入的重叠段）',
    ovRows[0].segments[0].startMs === 1000 && ovRows[1].segments[0].startMs === 2000,
    ovRows.map((r) => r.segments.map((s) => s.startMs).join(',')).join(' ; '));
  check('P5：只影响增益轴 —— 动作 / 指令 / CD 行数不变（各 1 行）',
    overlapAx.rows.filter((r) => r.lane === 'action').length === 1
    && overlapAx.rows.filter((r) => r.lane === 'command').length === 1
    && overlapAx.rows.filter((r) => r.lane === 'cd').length === 1, '');

  /* ---- 28.2 不重叠 → 仍保持单行（默认行数 / 行结构不变） ---- */
  const seqAx = stackAxis([addStack('stack-g1', 1000, 60), addStack('stack-g2', 3000, 60)]);         // 1000–2000 / 3000–4000
  const seqRows = catRows(seqAx);
  check('P5：不重叠的两个段 → 仍然只有 1 行、2 段（默认行为不变）',
    seqRows.length === 1 && seqRows[0].segments.length === 2 && rowNoOverlap(seqRows[0]) && !seqRows[0].catCont,
    `行 ${seqRows.length} / 段 ${seqRows[0] ? seqRows[0].segments.length : '-'}`);

  /* ---- 28.3 三个互相同区间重叠的段 → 3 行 ---- */
  const triAx = stackAxis([1, 2, 3].map((i) => addStack('stack-g' + i, 1000, 300)));
  const triRows = catRows(triAx);
  check('P5：3 个同区间重叠的段 → 3 行、每行 1 段（行数 = 最大重叠层数）',
    triRows.length === 3 && triRows.every((r) => r.segments.length === 1), `行 ${triRows.length}`);
  check('P5：3 行时 catCont/catRow = 无 / 2 / 3（续行标记稳定且只在第 2 行起）',
    !triRows[0].catCont && triRows[1].catRow === 2 && triRows[2].catRow === 3,
    triRows.map((r) => r.catRow || 1).join(','));

  /* ---- 28.4 段总数守恒（分行不复制 / 不丢段） ---- */
  check('P5：段总数守恒（输入 2/2/3 段 → 行内段合计仍是 2/2/3）',
    buffSegCount(overlapAx) === 2 && buffSegCount(seqAx) === 2 && buffSegCount(triAx) === 3,
    `${buffSegCount(overlapAx)}/${buffSegCount(seqAx)}/${buffSegCount(triAx)}`);

  /* ---- 28.5 UI 行标签：续行 = “↳ 增益·类别”、无折叠按钮、title 说明第 N 条堆叠行 ---- */
  // test_timeline 的 vm 里 ui_timeline.js 也加载了（纯函数无 DOM 依赖，见 tlLaneLabelHtml 文档注释）
  const labelOf = g('tlLaneLabelHtml');
  if (typeof labelOf === 'function') {
    const firstLbl = String(labelOf({ lane: 'buff', char: '测试者', charName: '测试者', cat: '召唤物', segments: [] }, {}));
    const contLbl = String(labelOf(ovRows[1], {}));
    check('P5：第 1 条子行行标签仍是“增益·召唤物”并带折叠按钮（旧交互不变）',
      firstLbl.includes('增益·召唤物') && firstLbl.includes('data-act="tl-toggle-cat"'), firstLbl);
    check('P5：续行行标签 = “↳ 增益·召唤物”且没有折叠按钮（避免重复切换同一折叠状态）',
      contLbl.includes('↳ 增益·召唤物') && !contLbl.includes('data-act="tl-toggle-cat"'), contLbl);
    check('P5：续行 title 说明“同一类别「召唤物」的第 2 条堆叠行”',
      /同一类别「召唤物」的第 2 条堆叠行/.test(contLbl), contLbl);
  } else {
    check('P5：ui_timeline.js 未加载，跳过续行行标签断言（本测试上下文应始终加载）', false, '');
  }

  /* ---- 28.6 效果命中摘要不因行拆分变化（隔离 vm 注入合成 TL_FXHITS，避免污染真实数据） ---- */
  let stackFxAx = null, stackFxErr = null;
  try {
    const fxCtx = { console };
    vm.createContext(fxCtx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/js/timeline_axes.js'), 'utf8'), fxCtx, { filename: 'timeline_axes_stack_fx.js' });
    vm.runInContext(`
      const TL_FXHITS = {
        'stack-fx-a': [{ m: 'single', r: 'status_start', t: [60] }],
        'stack-fx-b': [{ m: 'single', r: 'status_start', t: [120] }],
      };
      globalThis.__stackFxAx = tlBuildAxes([
        { t: 1000, type: 'StatusAdd', char: '测试者', key: 'stack-fx-a', kind: 'gadget', durationFrames: 300 },
        { t: 2000, type: 'StatusAdd', char: '测试者', key: 'stack-fx-b', kind: 'gadget', durationFrames: 300 },
      ], {
        chars: [{ key: '测试者', name: '测试者', el: 4, slot: 0 }], durationMs: 20000,
        buffs: {
          'stack-fx-a': { n: '甲效果', kind: 'gadget', cat: '召唤物' },
          'stack-fx-b': { n: '乙效果', kind: 'gadget', cat: '召唤物' },
        },
      });
    `, fxCtx);
    stackFxAx = vm.runInContext('__stackFxAx', fxCtx);
  } catch (err) {
    stackFxErr = err;
  }
  const stackFxRows = stackFxAx ? stackFxAx.rows.filter((r) => r.lane === 'buff' && r.cat === '召唤物') : [];
  const stackFxSegs = stackFxAx ? stackFxAx.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments) : [];
  const stackFxWithHm = stackFxSegs.filter((s) => Array.isArray(s.hitmarks) && s.hitmarks.length > 0);
  check('P5：拆行后效果命中摘要仍按全部段统计（2 段各 1 次 tick → effectHitSegmentCount/effectHitCount 都是 2，不因行拆分翻倍）',
    !stackFxErr && stackFxRows.length === 2 && stackFxSegs.length === 2 && stackFxWithHm.length === 2
    && stackFxAx.summary.effectHitSegmentCount === 2 && stackFxAx.summary.effectHitCount === 2,
    stackFxErr ? String(stackFxErr && stackFxErr.message)
      : `行 ${stackFxRows.length} / 段 ${stackFxSegs.length} / 带tick ${stackFxWithHm.length} / 摘要 ${stackFxAx && stackFxAx.summary.effectHitSegmentCount}·${stackFxAx && stackFxAx.summary.effectHitCount}`);

  /* ---- 28.7 真实数据：那维莱特 Q 的 6 个召唤物（不同 status key、同效果名、时间重叠）→ 多行堆叠 ---- */
  const nvQ2 = API.createAction({ name: '那维莱特Q', character: '那维莱特', type: 4, action: 'q', ensureCast: false });
  nvQ2.index = 424244;
  nvQ2.conditionText = 't < 1';
  const nvRes2 = simulate({ info: { name: 'P5 多行堆叠' }, actions: [nvQ2] }, ['那维莱特', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 20 });
  const nvAx2 = tlBuildAxes(nvRes2.events, { chars: nvRes2.chars, durationMs: nvRes2.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const nvCatRows2 = nvAx2.rows.filter((r) => r.lane === 'buff' && r.char === '那维莱特' && r.cat === '召唤物');
  const nvCatSegs2 = nvCatRows2.flatMap((r) => r.segments);
  check('P5 真实：那维莱特 Q 的 6 个召唤物段时间重叠 → 拆成多条子行（不再同一行叠画）',
    nvRes2.ok === true && nvCatSegs2.length === 6 && nvCatRows2.length >= 2,
    nvRes2.ok ? `行 ${nvCatRows2.length} / 段 ${nvCatSegs2.length}：${nvCatRows2.map((r) => r.segments.length).join('/')}` : nvRes2.error);
  check('P5 真实：每行内部段不重叠、续行标记只从第 2 行起、cat 全一致',
    nvCatRows2.length >= 2 && nvCatRows2.every((r) => r.cat === '召唤物' && r.char === '那维莱特' && rowNoOverlap(r))
    && !nvCatRows2[0].catCont && nvCatRows2.slice(1).every((r) => r.catCont === true && Number(r.catRow) >= 2),
    nvCatRows2.map((r) => `#${r.catRow || 1} ${r.segments.map((s) => `${s.startMs}-${s.endMs}`).join(',')}`).join(' ; '));
}

/* ==================================================================== */
section('29) v0.20/Q74：真实数据延迟效果（late=1）——伊涅芙 E 薇尔琪塔 / 旅行者雷 E 丰穰勾玉 / 增益轴段');
{
  const msOfFrame2 = (f) => Math.round(Number(f) * 1000 / 60);
  /** 构造单角色 real world，并把指定动作变体放到候选首位、清空 status_contexts（保证输入一定选中它） */
  const mkRealLate = (name, action, p) => {
    const rec = new API.TLRecorder();
    const world = new API.TLWorld({
      chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
      settings: baseSettings(), seed: 1, rec,
    });
    const c = world.chars[0];
    c.invincibleUntil = 1e9;                 // 避免受击打断动作（自然结束语义）
    for (const evt of world._sched || []) if (evt.kind === 'enemyAttack') evt.dead = true;
    const at = c.variants.findIndex((v) => v.a === action && String(v.p || '') === p);
    check(`29.0 ${name} 存在 ${action}${p ? '[' + p + ']' : ''} 变体`, at >= 0, `at=${at}`);
    if (at >= 0) {
      const target = c.variants[at];
      c.variants.splice(at, 1);
      target.sc = [];
      c.variants.unshift(target);
    }
    return { world, rec, c, v: at >= 0 ? c.variants[0] : null };
  };
  const statusAdds = (rec, part) => rec.events.filter((e) => e.type === 'StatusAdd' && String(e.key || '').includes(part));

  /* ---- 29.1 伊涅芙 E：birgitta 在动作起手 +68 帧施加（原 D18 口径下会被取消） ---- */
  const in1 = mkRealLate('伊涅芙', 'skill', '');
  if (in1.v) {
    const al = in1.v.al | 0;
    in1.world.queueTap('E', 0);
    in1.world.advanceTo(msOfFrame2(al + 90));
    const start = rec1 => rec1.events.find((e) => e.type === 'ActionStart' && e.action === 'skill');
    const end = rec1 => rec1.events.find((e) => e.type === 'ActionEnd' && e.action === 'skill');
    const s1 = start(in1.rec), e1 = end(in1.rec);
    const bAdds = statusAdds(in1.rec, 'birgitta');
    check('29.1 伊涅芙 E 后出现「薇尔琪塔」StatusAdd（late=true，帧 = 起手 +68，晚于自然结束帧）',
      bAdds.length === 1 && bAdds[0].late === true && !!s1 && !!e1
      && bAdds[0].frame === s1.frame + 68 && bAdds[0].frame > e1.endFrame,
      bAdds.map((e) => `${e.frame}:${!!e.late}`).join(',') + ` start=${s1 && s1.frame} end=${e1 && e1.endFrame} al=${al}`);
    // 增益轴：E 类别出现「薇尔琪塔」段，起点 = StatusAdd 时刻，长度 1200 帧
    const ax = tlBuildAxes(in1.rec.events, { chars: in1.world.chars.map((c) => ({ key: c.key, name: c.name || c.key, slot: 0 })), durationMs: msOfFrame2(al + 1400), buffs: TL_STATUSES, charsData: TL_CHARS });
    const segs = ax.rows.filter((r) => r.lane === 'buff' && r.char === '伊涅芙' && r.cat === 'E').flatMap((r) => r.segments);
    const birg = segs.find((sg) => (sg.labelSegs || []).join('').includes('薇尔琪塔'));
    check('29.1 增益轴 E 行出现「薇尔琪塔」段（起点 = E 起手 +68 帧，时长 1200 帧）',
      !!birg && !!s1 && Math.abs(birg.startMs - msOfFrame2(s1.frame + 68)) <= 17
      && Math.abs((birg.endMs - birg.startMs) - msOfFrame2(1200)) <= 17,
      birg ? `段 ${birg.startMs}-${birg.endMs}` : `段=${segs.map((x) => (x.labelSegs || []).join('')).join(';')}`);
  }

  /* ---- 29.2 旅行者（雷）E 被取消（dash）：late 效果仍施加（E al=57，to_dash=42 → 42 帧取消） ---- */
  const in2 = mkRealLate('旅行者（雷）', 'skill', '');
  if (in2.v) {
    in2.world.queueTap('E', 0);
    in2.world.queueTap('Shift', msOfFrame2(40));   // 接受帧 42 = E 的 to_dash 取消帧
    in2.world.advanceTo(msOfFrame2(130));
    const e2 = in2.rec.events.find((e) => e.type === 'ActionEnd' && e.action === 'skill');
    const bAdds2 = statusAdds(in2.rec, 'abundance-amulet');
    check('29.2 旅行者（雷）E 被冲刺取消（reason=cancel）后丰穰勾玉仍按 late 施加',
      !!e2 && e2.reason === 'cancel' && bAdds2.length === 1 && bAdds2[0].late === true,
      `reason=${e2 && e2.reason} adds=${bAdds2.map((e) => e.frame).join(',')}`);
  }

  /* ---- 29.3 旅行者（雷）E：丰穰勾玉（abundance-amulet）在起手 +107 帧施加 ---- */
  const tr1 = mkRealLate('旅行者（雷）', 'skill', '');
  if (tr1.v) {
    tr1.world.queueTap('E', 0);
    tr1.world.advanceTo(msOfFrame2(180));
    const s3 = tr1.rec.events.find((e) => e.type === 'ActionStart' && e.action === 'skill');
    const a3 = statusAdds(tr1.rec, 'abundance-amulet');
    check('29.3 旅行者（雷）E 后出现丰穰勾玉 StatusAdd（late=true，帧 = 起手 +107）',
      a3.length === 1 && a3[0].late === true && !!s3 && a3[0].frame === s3.frame + 107,
      a3.map((e) => `${e.frame}:${!!e.late}`).join(',') + ` start=${s3 && s3.frame}`);
  }

  /* ---- 29.4 反例：非白名单的超时 effect 仍不施加（甘雨 Q 自身族伪影行 ganyu-burst-mark 不因 late 复活） ---- */
  const gy = mkRealLate('甘雨', 'attack', '');
  if (gy.v) {
    gy.world.queueTap('LMB', 0);
    gy.world.advanceTo(msOfFrame2(200));
    check('29.4 反例：未列入白名单的超时命中/效果不产生（甘雨普攻无 ganyu-burst-mark StatusAdd）',
      statusAdds(gy.rec, 'ganyu-burst-mark').length === 0,
      statusAdds(gy.rec, 'ganyu-burst-mark').map((e) => e.frame).join(','));
  }
  /* ---- 29.5 真实数据：杜林「黑度之否」Q 已补提取（E→NA→Q 多步前置；v3.2） ---- */
  {
    const durin = TL_CHARS['杜林'];
    const allActions = g('TL_ACTIONS');
    const statusKeys = g('TL_STATUS_KEYS');
    const durinActs = (durin && durin.actions || []).map((i) => allActions[i]).filter(Boolean);
    const bursts = durinActs.filter((v) => v.a === 'burst');
    const scKeys = (v) => (v.sc || []).flat().map((i) => statusKeys[i]);
    const black = bursts.find((v) => scKeys(v).includes('denial-of-darkness'));
    const white = bursts.find((v) => scKeys(v).includes('durin-burst-white'));
    const blackEf = black ? (black.ef || []).map((e) => statusKeys[e[0]]) : [];
    check('29.5 杜林存在「黑度之否」Q 变体（sc 含 denial-of-darkness，含 durin-burst-black / durin-a1-black 效果与多段命中）',
      !!black && black.al > 0 && black.hm.length >= 10
      && blackEf.includes('durin-burst-black') && blackEf.includes('durin-a1-black'),
      black ? `al=${black.al} hm=${black.hm.length} ef=${blackEf.join(',')}` : '无黑 Q 变体');
    check('29.5 杜林白 Q 变体仍存在（sc 含 durin-burst-white、效果含 durin-burst-white）',
      !!white && (white.ef || []).some((e) => statusKeys[e[0]] === 'durin-burst-white'),
      white ? `al=${white.al} ef=${(white.ef || []).map((e) => statusKeys[e[0]]).join(',')}` : '无白 Q 变体');
    const blackKey = statusKeys.find((k) => k === 'durin-burst-black');
    const blackStatus = TL_STATUSES[blackKey];
    check('29.5 新状态键 `durin-burst-black` = Q 类别、名称「黑蚀之龙」、20.5s（1230 帧）',
      !!blackStatus && blackStatus.cat === 'Q' && blackStatus.n === '黑蚀之龙' && blackStatus.dur === 1230,
      JSON.stringify(blackStatus));
  }
}

/* ==================================================================== */
section('30) v0.21/Q78：真实数据普攻被非普攻/重击/移动指令立即取消 + 例外表 TL_NORMAL_CANCEL_LOCK（端到端）');
{
  const msOfFrame = (f) => Math.round(Number(f) * 1000 / 60);
  const LOCK = g('TL_NORMAL_CANCEL_LOCK');
  const REAL_META = g('TL_META');
  const ALL_ACTIONS = g('TL_ACTIONS');
  const startsOf = (rec, pred) => rec.events.filter((e) => e.type === 'ActionStart' && (!pred || pred(e)));
  const endsOf = (rec, pred) => rec.events.filter((e) => e.type === 'ActionEnd' && (!pred || pred(e)));
  const hitsOf = (rec, aid) => rec.events.filter((e) => e.type === 'HitLaunch' && e.actionId === aid);
  /** 单角色 real world（固定环境：无随机敌人攻击、角色无敌，只看输入/动作语义） */
  const mkWorldReal = (name, energyStartPct) => {
    const rec = new API.TLRecorder();
    const world = new API.TLWorld({
      chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: energyStartPct === undefined ? 1 : energyStartPct, hpMax: 20000 }],
      settings: baseSettings(), seed: 1, rec,
    });
    for (const ev of world._sched || []) if (ev.kind === 'enemyAttack') ev.dead = true;
    for (const c of world.chars) c.invincibleUntil = 1e9;
    return { world, rec };
  };
  /** 取 (角色, a, ni) 的所有变体；用于从数据反查 f[cancel] / hitmark 帧（不依赖具体变体选择） */
  const variantsOf = (name, action, ni) => {
    const ch = TL_CHARS[name];
    if (!ch) return [];
    return (ch.actions || []).map((i) => ALL_ACTIONS[i]).filter((a) => a && a.a === action && (a.ni | 0) === (ni | 0));
  };

  /* ---- 30.1 例外表规模 / 结构 / 与 CSV 源逐条对账（生成器映射正确性） ---- */
  {
    check('30.1 真实数据有 TL_NORMAL_CANCEL_LOCK（对象、非空）且 TL_META.stats.normalCancelLock 存在',
      !!LOCK && typeof LOCK === 'object' && Object.keys(LOCK).length > 0
      && !!REAL_META && !!REAL_META.stats && !!REAL_META.stats.normalCancelLock,
      `chars=${LOCK ? Object.keys(LOCK).length : '-'}`);
    const codeUnitSort = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const lockNames = Object.keys(LOCK || {}).slice().sort(codeUnitSort);
    const lockPairs = lockNames.reduce((n, k) => n + (Array.isArray(LOCK[k]) ? LOCK[k].length : 0), 0);
    const stat = REAL_META && REAL_META.stats && REAL_META.stats.normalCancelLock;
    check('30.1 例外表结构：角色键按 UTF-16 码元升序（确定性产物）、每个角色名都在 TL_CHARS、normal_index 数组升序且为正整数',
      JSON.stringify(Object.keys(LOCK || {})) === JSON.stringify(lockNames)
      && lockNames.every((k) => !!TL_CHARS[k])
      && lockNames.every((k) => LOCK[k].every((v, i) => Number.isInteger(v) && v > 0 && (i === 0 || v > LOCK[k][i - 1]))),
      lockNames.slice(0, 8).join('、'));
    // CSV 源逐条对账（文件不存在时跳过；存在时必须完全一致）
    const csvPath = path.join(root, '..', 'gcsim-extract', 'data', 'normal_cancel_anomalies.csv');
    if (!fs.existsSync(csvPath)) {
      check('30.1 找不到 normal_cancel_anomalies.csv，跳过 CSV 逐条对账（只校验表/统计自洽）',
        stat.chars === lockNames.length && stat.pairs === lockPairs && Number.isInteger(stat.rows),
        `stats=${JSON.stringify(stat || null)}`);
    } else {
      const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/).filter((l) => l.length > 0);
      const head = lines[0].replace(/^\uFEFF/, '').split(',');
      const ci = head.indexOf('character');
      const niIdx = head.indexOf('normal_index');
      const gkToName = new Map();
      for (const name of Object.keys(TL_CHARS)) {
        const gk = TL_CHARS[name] && TL_CHARS[name].gk;
        if (gk && !gkToName.has(gk)) gkToName.set(gk, name);
      }
      const rows = lines.slice(1);
      const expPairs = new Map();
      for (const line of rows) {
        const cols = line.split(',');
        const gk = cols[ci];
        const ni = parseInt(cols[niIdx], 10);
        const name = gkToName.get(gk);
        if (!name || !isFinite(ni)) continue;
        if (!expPairs.has(name)) expPairs.set(name, new Set());
        expPairs.get(name).add(ni | 0);
      }
      const expNames = [...expPairs.keys()].sort(codeUnitSort);
      const lockMatches = expNames.length === lockNames.length && expNames.every((name, i) => name === lockNames[i]
        && [...expPairs.get(name)].sort((a, b) => a - b).join(',') === LOCK[name].join(','));
      check('30.1 例外表与 CSV 源逐条对账：角色集合 + 每个 (角色,N) 的 normal_index 列表完全一致',
        lockMatches,
        `CSV 角色 ${expNames.length} / 表 ${lockNames.length}；CSV 行 ${rows.length} / 表组 ${lockPairs}`);
      check('30.1 TL_META.stats.normalCancelLock = { chars, pairs, rows } 且与 CSV 行数/表规模一致',
        !!stat && stat.chars === lockNames.length && stat.pairs === lockPairs && stat.rows === rows.length,
        `stats=${JSON.stringify(stat || null)} CSV行=${rows.length}`);
    }
    check('30.1 已知样例：夏洛蒂 N1 / 芭芭拉 N4 锁定；钟离 N1 / 甘雨 N1 未锁定',
      (LOCK['夏洛蒂'] || []).includes(1) && (LOCK['芭芭拉'] || []).includes(4)
      && !(LOCK['钟离'] || []).includes(1) && !(LOCK['甘雨'] || []).includes(1),
      `夏洛蒂=${JSON.stringify(LOCK['夏洛蒂'] || null)} 芭芭拉=${JSON.stringify(LOCK['芭芭拉'] || null)}`);
  }

  /* ---- 30.2 真实数据 World 事件序列：未锁定普攻（钟离 N1）+ E → 同帧取消并起手 ---- */
  {
    const w = mkWorldReal('钟离');
    w.world.queueTap('LMB', 0);              // N1 起手第 2 帧（钟离 N1：f[0]=11 → 取消帧 13；hitmark=11 → 13）
    w.world.queueTap('E', msOfFrame(4));     // 接受帧 6（早于取消窗口/首个 hitmark 第 13 帧）
    w.world.advanceTo(msOfFrame(40));
    const atk = startsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    const end = atk ? endsOf(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
    const sk = startsOf(w.rec, (e) => e.action === 'skill')[0] || null;
    check('30.2 钟离 N1 + E（未锁定普攻）：第 6 帧同帧 ActionEnd(cancel) + ActionStart(skill)，早于取消窗口/首个 hitmark',
      !!atk && atk.frame === 2 && !!end && end.reason === 'cancel' && end.endFrame === 6 && !!sk && sk.frame === 6,
      `atk=${atk && atk.frame} end=${end && end.endFrame}/${end && end.reason} skill=${sk && sk.frame}`);
    check('30.2 钟离 N1 + E：该普攻 hitmark 未发出、E 的 CooldownStart 正常产生',
      !!atk && hitsOf(w.rec, atk.actionId).length === 0
      && evsOf(w.rec.events, 'CooldownStart', (e) => e.skill === 'E').length === 1,
      'hits=' + (atk ? hitsOf(w.rec, atk.actionId).length : '-'));
  }

  /* ---- 30.3 真实数据 World 事件序列：锁定普攻（夏洛蒂 N1）+ E → 到 f[cancel] 才取消 ---- */
  {
    const w = mkWorldReal('夏洛蒂');
    w.world.queueTap('LMB', 0);              // N1 起手第 2 帧；f[0]=5 → 取消帧 7；hitmark=13 → 15
    w.world.queueTap('E', 0);                // 接受帧 2（早于取消帧 7）
    w.world.advanceTo(msOfFrame(40));
    const atk = startsOf(w.rec, (e) => e.action === 'attack')[0] || null;
    const end = atk ? endsOf(w.rec, (e) => e.actionId === atk.actionId)[0] || null : null;
    const sk = startsOf(w.rec, (e) => e.action === 'skill');
    check('30.3 夏洛蒂 N1（锁定表内）+ E：E 先缓冲，第 7 帧（起手+5）才取消并起手（不立即取消）',
      !!atk && sk.length === 1 && sk[0].frame === 7 && !!end && end.endFrame === 7 && end.reason === 'cancel',
      `atk=${atk && atk.frame} skill=${sk.map((e) => e.frame).join(',')} end=${end && end.endFrame}/${end && end.reason}`);
    check('30.3 夏洛蒂 N1（锁定）+ E：普攻 hitmark（第 15 帧）未发出（被 f[cancel] 截断）',
      !!atk && hitsOf(w.rec, atk.actionId).length === 0,
      'hits=' + (atk ? hitsOf(w.rec, atk.actionId).map((e) => e.frame).join(',') : '-'));
  }

  /* ---- 30.4 端到端策略：素材「普攻后紧接 E」——真实队伍/真实调度器 ---- */
  {
    // 甘雨 attack(0.4) = 3 次左键（0/200/400ms）后紧接 e（600ms）。
    // v0.26 / R-I5：真实预输入须按住到窗口 —— 第 2 次点击（接受帧 21）早于 N1 解锁帧 28 → tap 被丢弃；
    // 第 3 次点击（接受帧 33 ≥ 解锁帧 28）立即取消 N1 并起手 N2@33；E 接受帧 45 落在 N2 的
    // f[to_skill]=14 与首个 hitmark=14（即第 47 帧）之前 → 仍是“不可取消帧内立即取消、不等窗口/命中”。
    // （旧链 N1→N2→N3 依赖 tap 预输入在窗口放行；R-I5 后 tap 被丢弃，钟离 N2 的 f[0]/hitmark 只有 9 帧 < E 的 12 帧间隔，
    //  场景不再成立，故换甘雨（N2 f[0]=hitmark=14 > 12）保留同一断言口径。）
    const combo = API.createAction({
      name: 'W3 普攻接 E', character: '甘雨', type: 4,
      action: 'attack(0.4),e', conditionText: 't<0.5', index: 13001,
    });
    combo.index = 13001;
    const team = ['甘雨', '芙宁娜', '枫原万叶', '那维莱特'];
    const res = simulate({ info: { name: 'W3 普攻接 E' }, actions: [combo] }, team, { durationSec: 8 });
    check('30.4 端到端：策略 attack(0.4),e 模拟成功且有普攻/E 动作', res.ok === true && !!res.events,
      res.ok ? '' : res.error);
    if (res.ok && res.events) {
      const atkStarts = evsOf(res.events, 'ActionStart', (e) => e.char === '甘雨' && e.action === 'attack');
      const skillStart = evsOf(res.events, 'ActionStart', (e) => e.char === '甘雨' && e.action === 'skill')[0] || null;
      const lastAtk = skillStart ? atkStarts.filter((e) => e.frame < skillStart.frame).slice(-1)[0] || null : null;
      const atkEnd = lastAtk ? evsOf(res.events, 'ActionEnd', (e) => e.actionId === lastAtk.actionId)[0] || null : null;
      const variants = lastAtk ? variantsOf('甘雨', 'attack', lastAtk.normalIndex) : [];
      const minF0 = variants.length ? Math.min(...variants.map((v) => Number(v.f && v.f[0]) || 0)) : null;
      const minHm = variants.length
        ? Math.min(...variants.map((v) => ((v.hm || []).length ? Math.min(...v.hm.map((h) => Number(h[0]) || 0)) : Number(v.al) || 0)))
        : null;
      check('30.4 端到端：E 的 ActionStart 与被打断普攻的 ActionEnd(cancel) 同帧（事件顺序：先 ActionEnd 后 ActionStart）',
        !!lastAtk && !!atkEnd && atkEnd.reason === 'cancel' && atkEnd.endFrame === skillStart.frame
        && res.events.indexOf(atkEnd) < res.events.indexOf(skillStart),
        `atk=${lastAtk && lastAtk.frame}/ni${lastAtk && lastAtk.normalIndex} end=${atkEnd && atkEnd.endFrame}/${atkEnd && atkEnd.reason} skill=${skillStart.frame}`);
      check('30.4 端到端：E 起手帧早于该普攻的取消窗口 f[0] 与首个 hitmark 帧（= 立即取消，不是等窗口）',
        !!lastAtk && minF0 !== null && minHm !== null
        && lastAtk.normalIndex !== 5
        && skillStart.frame < lastAtk.frame + minF0 && skillStart.frame < lastAtk.frame + minHm,
        `skill=${skillStart.frame} atk=${lastAtk && lastAtk.frame} 取消窗口=${lastAtk && lastAtk.frame + minF0} hitmark=${lastAtk && lastAtk.frame + minHm} f0=${minF0} hm=${minHm}`);
      check('30.4 端到端：被打断普攻的 hitmark 未发出（提前取消）',
        !!lastAtk && evsOf(res.events, 'HitLaunch', (e) => e.actionId === lastAtk.actionId).length === 0,
        'hits=' + (lastAtk ? evsOf(res.events, 'HitLaunch', (e) => e.actionId === lastAtk.actionId).length : '-'));
    }
  }
}

/* ==================================================================== */
section('31) v0.21/Q81 + W2：真实数据端到端 —— 夜魂加持段（规则有限时长）/ 玛薇卡资源归零 / 伊涅芙 late 回归');
{
  const msOfFrame = (f) => Math.round(Number(f) * 1000 / 60);
  /** 单角色真实世界（无随机敌人攻击、角色无敌 → 只观察动作/状态/资源语义） */
  const mkOneReal = (name) => {
    const rec = new API.TLRecorder();
    const world = new API.TLWorld({
      chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
      settings: baseSettings(), seed: 1, rec,
    });
    for (const evt of world._sched || []) if (evt.kind === 'enemyAttack') evt.dead = true;
    world.chars[0].invincibleUntil = 1e9;
    return { world, rec };
  };
  const axesOf = (w, durationMs) => tlBuildAxes(w.rec.events, {
    chars: w.world.chars.map((c) => ({ key: c.key, name: c.name || c.key, slot: 0 })),
    durationMs, buffs: TL_STATUSES, charsData: TL_CHARS,
  });
  const nsSeg = (axes, charName) => axes.rows
    .filter((r) => r.lane === 'buff' && r.cat === '夜魂加持' && r.charName === charName)
    .flatMap((r) => r.segments)[0] || null;

  /* ---- 31.1 真实调度器端到端：瓦雷莎 Q + 希格雯 E → 增益轴「夜魂加持」段（900f=15s）/ 希格雯 E 弹跳水疗法 463f ---- */
  {
    const qV = API.createAction({
      name: '瓦雷莎Q', character: '瓦雷莎', type: 4, action: 'q', conditionText: 't<0.5', ensureCast: false,
    });
    qV.index = 14001;
    const eS = API.createAction({
      name: '希格雯E', character: '希格雯', type: 4, action: 'e', conditionText: 't<10', ensureCast: false,
    });
    eS.index = 14002;
    const team = ['瓦雷莎', '希格雯', '枫原万叶', '钟离'];
    const res = simulate({ info: { name: 'W6 夜魂加持端到端' }, actions: [qV, eS] }, team, { durationSec: 20, startEnergyPct: 100 });
    check('31.1 真实调度器：瓦雷莎 Q + 希格雯 E 策略模拟成功', res.ok === true && !!res.events, res.ok ? '' : res.error);
    if (res.ok && res.events) {
      const axes = tlBuildAxes(res.events, {
        chars: res.chars, durationMs: res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS,
      });
      const sV = nsSeg(axes, '瓦雷莎');
      const qStart = evsOf(res.events, 'ActionStart', (e) => e.char === '瓦雷莎' && e.action === 'burst')[0] || null;
      check('31.1 瓦雷莎 Q：增益轴出现「夜魂加持」行，段第 2 段=角色名（不是“夜魂加持·瓦雷莎”重复前缀）',
        !!sV && sV.labelSegs[0] === '夜魂加持' && sV.labelSegs[1] === '瓦雷莎',
        sV ? JSON.stringify(sV.labelSegs) : '无夜魂加持段');
      check('31.1 瓦雷莎 Q：夜魂加持段起点 = Q 起手 +3 帧、时长 900 帧（规则值，不是“直到模拟结束”）',
        !!sV && !!qStart && Math.abs(sV.startMs - msOfFrame(qStart.frame + 3)) <= 20
        && Math.abs((sV.endMs - sV.startMs) - msOfFrame(900)) <= 20 && !String(sV.labelSegs.join('')).includes('直到'),
        sV && qStart ? `段 ${sV.startMs}-${sV.endMs}（起手帧 ${qStart.frame}）` : '缺段/起手');
      // 希格雯 E（点按）：数据 inf → 规则 463 帧（首跳 35 + 4×107）
      const sS = axes.rows
        .filter((r) => r.lane === 'buff' && r.charName === '希格雯' && r.cat === 'E')
        .flatMap((r) => r.segments).find((sg) => String((sg.labelSegs || []).join('')).includes('弹跳水疗法')) || null;
      check('31.1 希格雯 E：E 行「弹跳水疗法」段按规则 463 帧画（数据 inf → 有限时长）',
        !!sS && Math.abs((sS.endMs - sS.startMs) - msOfFrame(463)) <= 20 && !String(sS.labelSegs.join('')).includes('直到'),
        sS ? `段 ${sS.startMs}-${sS.endMs}` : '无弹跳水疗法段');
    }
  }

  /* ---- 31.2 玛薇卡（v0.26 / 审计 P1-2）：夜魂加持是无限状态（EnterBlessing，无 960 帧计时上限），
   *      只由夜魂值归零结束（reason=resource）；长按 E 战车形态 0.9/6f → 80 点在 ≈540f 归零 ---- */
  {
    const w = mkOneReal('玛薇卡');
    w.world.queueDown('E', 0);
    w.world.queueUp('E', 500);                 // 长按 E（真实数据的夜魂消耗链）
    w.world.advanceTo(msOfFrame(700));
    const add = evsOf(w.rec.events, 'StatusAdd', (e) => /mavuika::nightsoul-blessing/.test(e.key))[0] || null;
    const rem = evsOf(w.rec.events, 'StatusRemove', (e) => /mavuika::nightsoul-blessing/.test(e.key) && e.reason === 'resource')[0] || null;
    const axes = axesOf(w, msOfFrame(1200));
    const sM = nsSeg(axes, '玛薇卡');
    check('31.2 玛薇卡：夜魂加持按无限状态施加（infinite=true、durationFrames=0），夜魂值结算归零 → 移除（reason=resource）',
      !!add && add.infinite === true && add.durationFrames === 0 && !!rem && rem.frame < (add.frame + 960),
      add ? `add@${add.frame} dur=${add.durationFrames} rem=${rem && rem.frame}/${rem && rem.reason}` : '无 StatusAdd');
    check('31.2 玛薇卡：增益轴夜魂加持段在资源归零帧结束（≈540f，不再有 960f 计时上限）',
      !!sM && !!rem && Math.abs(sM.endMs - msOfFrame(rem.frame)) <= 20
      && (sM.endMs - sM.startMs) < msOfFrame(960),
      sM && rem ? `段 ${sM.startMs}-${sM.endMs}（移除帧 ${rem.frame}，960f=${msOfFrame(960)}ms）` : '缺段/移除');
  }

  /* ---- 31.3 伊涅芙 E：birgitta（late=1、68>al32）回归 —— 增益轴「薇尔琪塔」段仍在（Q74 不退化） ---- */
  {
    const w = mkOneReal('伊涅芙');
    w.world.queueTap('E', 0);
    w.world.advanceTo(msOfFrame(150));
    const s1 = evsOf(w.rec.events, 'ActionStart', (e) => e.action === 'skill')[0] || null;
    const e1 = evsOf(w.rec.events, 'ActionEnd', (e) => e.action === 'skill')[0] || null;
    const bAdd = evsOf(w.rec.events, 'StatusAdd', (e) => /birgitta/.test(e.key))[0] || null;
    check('31.3 伊涅芙 E：薇尔琪塔 late 效果仍施加（帧 = 起手+68，晚于自然结束帧，world/late 均为 true）',
      !!bAdd && bAdd.late === true && bAdd.world === true && !!s1 && !!e1
      && bAdd.frame === s1.frame + 68 && bAdd.frame > e1.endFrame,
      bAdd ? `add@${bAdd.frame} start=${s1 && s1.frame} end=${e1 && e1.endFrame} late=${bAdd.late}` : '无 StatusAdd');
    const axes = axesOf(w, msOfFrame(1400));
    const birg = axes.rows.filter((r) => r.lane === 'buff' && r.char === '伊涅芙')
      .flatMap((r) => r.segments).find((sg) => (sg.labelSegs || []).join('').includes('薇尔琪塔')) || null;
    check('31.3 伊涅芙 E：增益轴仍出现「薇尔琪塔」段（起点 = 起手+68，时长 1200 帧）',
      !!birg && !!bAdd && Math.abs(birg.startMs - msOfFrame(bAdd.frame)) <= 20
      && Math.abs((birg.endMs - birg.startMs) - msOfFrame(1200)) <= 20,
      birg ? `段 ${birg.startMs}-${birg.endMs}` : '无薇尔琪塔段');
  }
}

/* ==================================================================== */
section('32) v0.22：多充能 E CD 量化（R-O4 单/多充能统一口径）+ BGI 特化长E/特化重击（AvatarSpecialActions.cs）');
{
  const TIMING = g('TL_BGI_TIMING');
  let idxSeq32 = 99200;
  const mkA = (name, ch, action, cond) => {
    const a = API.createAction({ name, character: ch, type: 4, action, ensureCast: false });
    a.index = ++idxSeq32;
    a.conditionText = cond === undefined ? '' : cond;
    return a;
  };
  const durations = (res) => {
    const starts = evsOf(res.events, 'CommandStart');
    const ends = evsOf(res.events, 'CommandEnd');
    return starts.map((s, i) => (ends[i] ? ends[i].t - s.t : null));
  };

  /* ---- 32.1 多充能 E 的 CD 截图值量化：与单充能同口径 floor((剩余帧-1)/60*10)/10 ---- */
  {
    const team = ['八重神子', '伊涅芙', '芙宁娜', '钟离'];
    // 每轮按一次 e：3 充能全部用完后，「充能全空」的屏显进入剩余冷却秒数区间 → 多充能分支读到值。
    const eLoop = mkA('E连按', '八重神子', 'e', 't < 3.5');
    const res = simulate({ info: { name: '多充能 E CD 量化' }, actions: [eLoop] }, team, { durationSec: 8 });
    const cds = evsOf(res.events, 'CooldownStart', (e) => e.skill === 'E' && e.char === '八重神子');
    const readable = evsOf(res.events, 'Ocr',
      (e) => e.kind === 'E-CD' && e.target === '八重神子' && e.fallback === null && e.value > 0);
    check('32.1 八重神子（3 充能）e 连按：充能全空后多充能屏显读到剩余 CD（Ocr value>0）',
      res.ok === true && cds.length === 3 && readable.length >= 1,
      res.ok ? `cds=${cds.length} readable=${readable.length}` : (res.error || ''));
    if (cds.length >= 1 && readable.length >= 1) {
      // 多充能屏显 = 最早回补那次的 readyFrame − 截图帧；readyFrame = 该次 CooldownStart 的 frame + frames
      const firstCd = cds[0];
      const shotFrame = Math.floor(readable[0].tStart * 60 / 1000);
      const leftFrames = (Number(firstCd.frame) + Number(firstCd.frames)) - shotFrame;
      const expectNew = Math.floor(Math.max(0, leftFrames - 1) / 60 * 10) / 10;   // 用户 2026-12-11 口径（截断）
      const expectOld = Math.round(leftFrames / 60 * 10) / 10;                   // 旧多充能口径（0.1s 四舍五入）
      check('32.1 多充能 E CD 屏显量化 = floor((剩余帧-1)/60×10)/10（与单充能同口径；旧 0.1s 四舍五入已删除）',
        readable[0].value === expectNew && expectNew !== expectOld,
        `value=${readable[0].value} 新口径=${expectNew} 旧口径(round)=${expectOld} 剩余帧=${leftFrames}`);
    }
  }

  /* ---- 32.2 BGI 特化长 E（AvatarSpecialActions.cs:169-202）：逐段按键序列 / 不进入 CD 检测 / 不写 CD 记录 ---- */
  {
    const segNahida = g('TL_BGI_TIMING.eSpecialHoldSegments["纳西妲"]');
    check('32.2 纳西妲长 E 按键序列 = KeyDown + Sleep(300) + 10×(MoveMouseBy+Sleep(50)) + Sleep(300) + KeyUp = 1100ms',
      Array.isArray(segNahida) && segNahida.length === 12
      && segNahida.reduce((a, x) => a + Number(x.ms || 0), 0) === 1100
      && segNahida.filter((x) => Number(x.moveX) === 1000).length === 10
      && TIMING.eSpecialHoldMs['纳西妲'] === 1100,
      `segments=${JSON.stringify(segNahida)}`);
    const r = simulate({ info: { name: '纳西妲长E' }, actions: [mkA('纳西妲长E', '纳西妲', 'e(hold)', 't < 0.3')] },
      ['纳西妲', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 5 });
    const durs = durations(r);
    const skStart = evsOf(r.events, 'ActionStart', (e) => e.char === '纳西妲' && e.action === 'skill')[0] || null;
    const ocr = evsOf(r.events, 'Ocr', (e) => e.target === '纳西妲');
    check('32.2 纳西妲 e(hold)：指令阻塞 = 1100ms（源码特化按键序列，±0）',
      r.ok === true && durs[0] === 1100,
      r.ok ? `dur=${durs[0]}` : (r.error || ''));
    check('32.2 纳西妲 e(hold)：引擎按 hold 变体起手（ActionStart skill holdTier>0，帧表不变）',
      !!skStart && Number(skStart.holdTier) > 0, skStart ? `tier=${skStart.holdTier}@${skStart.t}` : '无 skill 起手');
    check('32.2 纳西妲 e(hold)：特化直接 return —— 不进入 0.2s CD 检测、无 Ocr、不写 CD 记录',
      ocr.length === 0 && r.summary.eSyncCheckCount === 0 && r.summary.eRecordCount === 0
      && r.summary.eOcrAttemptCount === 0,
      `ocr=${ocr.length} sync=${r.summary.eSyncCheckCount} rec=${r.summary.eRecordCount}`);
    check('32.2 纳西妲 e(hold)：摘要/诊断说明 BGI 特化长 E（WorldNote 近似点）',
      r.summary.specialHoldCount === 1
      && evsOf(r.events, 'WorldNote', (e) => /BGI 特化长 E（纳西妲）/.test(String(e.text || ''))).length === 1,
      `specialHold=${r.summary.specialHoldCount}`);

    const r2 = simulate({ info: { name: '坎蒂丝长E' }, actions: [mkA('坎蒂丝长E', '坎蒂丝', 'e(hold)', 't < 0.3')] },
      ['坎蒂丝', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 8 });
    const durs2 = durations(r2);
    const ocr2 = evsOf(r2.events, 'Ocr', (e) => e.target === '坎蒂丝');
    check('32.2 坎蒂丝 e(hold)：KeyDown + Sleep(3000) + KeyUp = 3000ms，且不写 CD 记录',
      r2.ok === true && durs2[0] === 3000 && ocr2.length === 0
      && r2.summary.specialHoldCount === 1 && r2.summary.eRecordCount === 0,
      r2.ok ? `dur=${durs2[0]} ocr=${ocr2.length}` : (r2.error || ''));
    // 反向：通用长按（非特化角色）仍 KeyHold 1000ms + 进入检测
    const r3 = simulate({ info: { name: '通用长E' }, actions: [mkA('通用长E', '钟离', 'e(hold)', 't < 0.3')] },
      ['钟离', '芙宁娜', '枫原万叶', '那维莱特'], { durationSec: 5 });
    const durs3 = durations(r3);
    check('32.2 非特化角色 e(hold)：仍走通用路径（按住 1000ms + 照常进入 CD 检测）',
      r3.ok === true && durs3[0] >= TIMING.eHoldMs && r3.summary.eSyncCheckCount === 1
      && r3.summary.specialHoldCount === 0,
      r3.ok ? `dur=${durs3[0]} sync=${r3.summary.eSyncCheckCount}` : (r3.error || ''));
    // 反向：纳西妲「点按 e」（Hold=false）不满足 SpecializedRules 的 args.Hold 条件 → 走通用检测
    const r4 = simulate({ info: { name: '纳西妲点E' }, actions: [mkA('纳西妲点E', '纳西妲', 'e', 't < 0.3')] },
      ['纳西妲', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 5 });
    const durs4 = durations(r4);
    check('32.2 纳西妲「点按 e」（Hold=false）不触发长 E 特化：走通用 0.2s CD 检测',
      r4.ok === true && r4.summary.specialHoldCount === 0 && r4.summary.eSyncCheckCount === 1
      && durs4[0] !== 1100,
      r4.ok ? `dur=${durs4[0]} sync=${r4.summary.eSyncCheckCount}` : (r4.error || ''));
  }

  /* ---- 32.3 BGI 特化重击分派 + 那维莱特 / 恰斯卡 源码节拍（while(ms>=0) 多跑最后一拍） ---- */
  {
    check('32.3 特化重击分派表（AvatarSpecialActions.SpecializedRules）：那维莱特/恰斯卡/桑多涅 命中，其它角色走通用',
      g('tlBgiSpecialChargeKind("那维莱特")') === 'neuvillette'
      && g('tlBgiSpecialChargeKind("恰斯卡")') === 'chasca'
      && g('tlBgiSpecialChargeKind("桑多涅")') === 'sandrone'
      && g('tlBgiSpecialChargeKind("钟离")') === null
      && g('tlBgiSpecialChargeKind("")') === null);
    const planNv = g('tlBgiSpecialChargeTicks("那维莱特", 1000)');
    check('32.3 那维莱特特化重击节拍：50ms/拍 × 21 拍 = 1050ms（源码 while (ms >= 0) 多跑最后一拍）',
      !!planNv && planNv.tickMs === 50 && planNv.ticks.length === 21 && planNv.blockMs === 1050
      && planNv.ticks.every((x) => x.waitMs === 50 && x.dx === 1000));
    const planCs = g('tlBgiSpecialChargeTicks("恰斯卡", 1000)');
    check('32.3 恰斯卡特化重击节拍：25ms/拍 × 41 拍 = 1025ms（tick 从 -4 起，前 7 拍高速段）',
      !!planCs && planCs.tickMs === 25 && planCs.ticks.length === 41 && planCs.blockMs === 1025
      && g('tlBgiChascaChargeRate(-4).rateX') === 50 && g('tlBgiChascaChargeRate(2).rateX') === 50
      && g('tlBgiChascaChargeRate(3).rateX') > 0.4 && g('tlBgiChascaChargeRate(3).rateX') < 0.6
      && g('tlBgiChascaChargeRate(73).rateX') === 0.7);
    const rNv = simulate({ info: { name: '那维重击' }, actions: [mkA('那维重击', '那维莱特', 'charge', 't < 0.3')] },
      ['那维莱特', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 5 });
    const dNv = durations(rNv);
    const nvStart = evsOf(rNv.events, 'ActionStart', (e) => e.char === '那维莱特' && e.action === 'charge')[0] || null;
    check('32.3 那维莱特 charge(默认 1000ms)：走特化 → 指令阻塞 1050ms、21 拍、动作轴仍出现 charge 段',
      rNv.ok === true && dNv[0] === 1050 && rNv.summary.specialChargeCount === 1
      && rNv.summary.specialChargeTickCount === 21 && !!nvStart,
      rNv.ok ? `dur=${dNv[0]} ticks=${rNv.summary.specialChargeTickCount}` : (rNv.error || ''));
    const rCs = simulate({ info: { name: '恰斯卡重击' }, actions: [mkA('恰斯卡重击', '恰斯卡', 'charge', 't < 0.3')] },
      ['恰斯卡', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 5 });
    const dCs = durations(rCs);
    check('32.3 恰斯卡 charge(默认 1000ms)：走特化 → 指令阻塞 1025ms、41 拍（弓角色映射到 aim 变体）',
      rCs.ok === true && dCs[0] === 1025 && rCs.summary.specialChargeCount === 1
      && rCs.summary.specialChargeTickCount === 41,
      rCs.ok ? `dur=${dCs[0]} ticks=${rCs.summary.specialChargeTickCount}` : (rCs.error || ''));
    // charge 参数 = 秒；charge(0) 在 Avatar.Charge 里先归一化 1000 → 特化收到 1000
    const rZero = simulate({ info: { name: 'charge(0)' }, actions: [mkA('那维charge0', '那维莱特', 'charge(0)', 't < 0.3')] },
      ['那维莱特', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 5 });
    check('32.3 charge(0) 按源码归一化 1000ms（Avatar.Charge ms==0 → 1000 再分派）→ 特化阻塞 1050ms',
      rZero.ok === true && durations(rZero)[0] === 1050,
      rZero.ok ? `dur=${durations(rZero)[0]}` : (rZero.error || ''));
  }

  /* ---- 32.4 桑多涅特化重击（v0.27）：targetingIntervalMs 循环 + 红温（截图帧 Power Overdrive）/目标可见性（血条/伤害数字）提前结束 ---- */
  {
    const loopOverheat = g('tlBgiSandroneChargeLoop(4000, {intervalMs:50, overheatAfterMs:3000, overheatHits:3, lockLostMs:1500, isOverheated:(e)=>e>=3050, targetSeen:()=>true})');
    check('32.4 桑多涅循环（纯函数）：>3s 后红温连续 3 次命中 → 提前结束（源码 :332-350）',
      !!loopOverheat && loopOverheat.exit === 'overheat' && loopOverheat.blockMs === 3150
      && loopOverheat.overheatCount === 3,
      JSON.stringify(loopOverheat));
    const loopLost = g('tlBgiSandroneChargeLoop(4000, {intervalMs:50, overheatAfterMs:3000, overheatHits:3, lockLostMs:1500, isOverheated:()=>false, targetSeen:()=>false})');
    check('32.4 桑多涅循环（纯函数）：目标丢失 ≥1.5s → 提前结束（源码 :404-409）',
      !!loopLost && loopLost.exit === 'target-lost' && loopLost.blockMs === 1500,
      JSON.stringify(loopLost));
    const loopFull = g('tlBgiSandroneChargeLoop(1000, {intervalMs:50})');
    check('32.4 桑多涅循环（纯函数）：无早退时按 targetingIntervalMs 跑满 ms（1000ms → 20 拍，不额外折算识别成本）',
      !!loopFull && loopFull.exit === null && loopFull.ticks === 20 && loopFull.blockMs === 1000,
      JSON.stringify(loopFull));
    // v0.27：传奇血条（世界BOSS 顶部血条）抑制 1.5s 早退；从未看到目标时**立即**转视角（:411 `!lastSeenTargetTime ||`），
    // 不是等 0.5s；看到过再丢失 → 等 LockLostWaitTime(500ms) 后才转。
    const loopLegend = g('tlBgiSandroneChargeLoop(4000, {intervalMs:50, overheatAfterMs:3000, overheatHits:3, lockLostMs:1500, isOverheated:()=>false, targetSeen:()=>false, isLegendaryBar:()=>true})');
    check('32.4 桑多涅循环（纯函数）：传奇血条存在 → 目标丢失 1.5s 早退被抑制（:404 仅在 !hasLegendaryBar 时生效）；从未看到 → 每拍转视角',
      !!loopLegend && loopLegend.exit === null && loopLegend.ticks === 80 && loopLegend.blockMs === 4000
      && loopLegend.rotateCalls === 80 && loopLegend.legendaryBar === true,
      JSON.stringify(loopLegend));
    const loopLostRot = g('tlBgiSandroneChargeLoop(4000, {intervalMs:50, overheatAfterMs:3000, overheatHits:3, lockLostMs:1500, lockLostWaitMs:500, isOverheated:()=>false, targetSeen:()=>false})');
    check('32.4 桑多涅循环（纯函数）：无传奇血条 + 从未看到目标 → 从第 1 拍起每拍转视角（0..1450 共 30 拍），1.5s 早退',
      !!loopLostRot && loopLostRot.exit === 'target-lost' && loopLostRot.blockMs === 1500
      && loopLostRot.rotateCalls === 30,
      JSON.stringify(loopLostRot));
    const loopSeenThenLost = g('tlBgiSandroneChargeLoop(4000, {intervalMs:50, overheatAfterMs:3000, overheatHits:3, lockLostMs:1500, lockLostWaitMs:500, isOverheated:()=>false, targetSeen:(e)=>e<1000})');
    check('32.4 桑多涅循环（纯函数）：看到过（lastSeen=950）→ 脱锁 500ms 后才转（1450..2400 共 20 拍），1.5s 后（2450）早退',
      !!loopSeenThenLost && loopSeenThenLost.exit === 'target-lost' && loopSeenThenLost.blockMs === 2450
      && loopSeenThenLost.lastSeenMs === 950 && loopSeenThenLost.rotateCalls === 20,
      JSON.stringify(loopSeenThenLost));

    const r1 = simulate({ info: { name: '桑多涅重击1s' }, actions: [mkA('桑多涅重击', '桑多涅', 'charge', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 6 });
    const d1 = durations(r1);
    check('32.4 桑多涅 charge(默认 1000ms)：按索敌识别间隔 50ms 循环 20 拍 = 1000ms，无提前结束',
      r1.ok === true && d1[0] === 1000 && r1.summary.specialChargeCount === 1
      && r1.summary.specialChargeTickCount === 20 && r1.summary.sandroneEarlyExitCount === 0,
      r1.ok ? `dur=${d1[0]} ticks=${r1.summary.specialChargeTickCount} exit=${r1.summary.sandroneEarlyExitCount}` : (r1.error || ''));
    check('32.4 桑多涅特化重击：WorldNote 说明资源/可见性近似（decoding_power 红温近似、目标可见性近似）',
      r1.ok === true
      && evsOf(r1.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /decoding_power/.test(String(e.text || ''))).length === 1,
      '');
    // v0.27：普通敌人血条可见（敌人存活 + 在画面内 + 非传奇）→ 每拍都“看到目标”，旧的“最近 1s 有命中”近似已删除；
    // charge(4) 跑满 4000ms；Overdrive 在 4183ms 才进入（100 后 19 帧延迟）→ 4s 内不触发红温早退。
    const r4 = simulate({ info: { name: '桑多涅重击4s' }, actions: [mkA('桑多涅重击4', '桑多涅', 'charge(4)', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 12 });
    const d4 = durations(r4);
    check('32.4 桑多涅 charge(4)：普通血条可见 → 目标持续被看见（不再用“最近 1s 有命中”近似）→ 跑满 4000ms、无早退',
      r4.ok === true && d4[0] === 4000 && r4.summary.specialChargeTickCount === 80
      && r4.summary.sandroneEarlyExitCount === 0,
      r4.ok ? `dur=${d4[0]} ticks=${r4.summary.specialChargeTickCount} exit=${r4.summary.sandroneEarlyExitCount}` : (r4.error || ''));
    check('32.4 桑多涅 charge(4)：无提前结束 → 不产生“提前结束”WorldNote（红温=截图帧 Overdrive，4s 内未到）',
      r4.ok === true
      && evsOf(r4.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /提前结束/.test(String(e.text || ''))).length === 0
      && evsOf(r4.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /截图帧/.test(String(e.text || ''))).length === 1,
      '');
    // 红温提前结束：charge(5) → 第 225 帧（tMs 3750）decode=100 → 19 帧延迟（tMs 4067）进入 Overdrive →
    // 4090/4140/4190 三拍连续命中（截图帧口径）→ 4200ms 提前松开左键（源码 :332-350）。
    const r5 = simulate({ info: { name: '桑多涅重击5s' }, actions: [mkA('桑多涅重击5', '桑多涅', 'charge(5)', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 12 });
    const d5 = durations(r5);
    check('32.4 桑多涅 charge(5)：红温（截图帧 Power Overdrive：100 进/19 帧延迟）连续 3 次 → 4200ms 提前结束',
      r5.ok === true && d5[0] === 4200 && r5.summary.sandroneEarlyExitCount === 1
      && r5.summary.specialChargeTickCount === 85,
      r5.ok ? `dur=${d5[0]} ticks=${r5.summary.specialChargeTickCount} exit=${r5.summary.sandroneEarlyExitCount}` : (r5.error || ''));
    check('32.4 桑多涅 charge(5) 提前结束：WorldNote 说明红温原因（不虚构血条/镜头识别）',
      r5.ok === true
      && evsOf(r5.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /提前结束/.test(String(e.text || '')) && /红温/.test(String(e.text || ''))).length >= 1,
      '');
    // 目标丢失提前结束：transfer=2s → 首记在 2000ms 之后的命中（tMs 2117）击杀敌人 → 新敌人 1.5s 内不可见（seekState）→
    // 最后一拍看见在 2100ms → 2100+1500=3600ms 目标丢失早退（无传奇血条；:404-409）；脱锁 500ms 后转视角（tMs 2733）。
    const r6 = simulate({ info: { name: '桑多涅重击5s目标丢失' }, actions: [mkA('桑多涅重击5lost', '桑多涅', 'charge(5)', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 12, transfer: { min: 2, avg: 2, max: 2 } });
    const d6 = durations(r6);
    check('32.4 桑多涅 charge(5)+敌人 2s 击杀：目标丢失 ≥1.5s → 3600ms 提前结束（早于红温 4200ms）',
      r6.ok === true && d6[0] === 3600 && r6.summary.sandroneEarlyExitCount === 1,
      r6.ok ? `dur=${d6[0]} exit=${r6.summary.sandroneEarlyExitCount}` : (r6.error || ''));
    check('32.4 桑多涅目标丢失早退：WorldNote 说明“目标丢失 ≥1500ms”；脱锁 500ms 后按 1000px/拍转视角（N≈0.64s/圈、7N/8≈560ms）',
      r6.ok === true
      && evsOf(r6.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /目标丢失/.test(String(e.text || ''))).length >= 1
      && evsOf(r6.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /转视角寻敌/.test(String(e.text || '')) && /1000\*dpi/.test(String(e.text || ''))).length >= 1,
      '');
    // 世界BOSS：传奇血条（顶部 BOSS 条）不进血条追踪分支 → 目标可见性靠伤害数字（命中后 ~1s）；且传奇血条抑制 1.5s 早退。
    // 命中从 750ms 开始；开局 0~600ms 无伤害数字 → 从未看到 → 立即转视角（:411）；之后伤害数字连续可见直到红温早退 4200ms。
    const r7 = simulate({ info: { name: '桑多涅重击8s世界boss' }, actions: [mkA('桑多涅重击8wb', '桑多涅', 'charge(8)', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 14, scene: 'worldboss', damageNumberMode: 'color', combatTargeting: true });
    const d7 = durations(r7);
    check('32.4 桑多涅 charge(8) 世界BOSS：伤害数字可见（命中后 ~1s）→ 目标不丢失；红温连续 3 次 → 4200ms 提前结束',
      r7.ok === true && d7[0] === 4200 && r7.summary.sandroneEarlyExitCount === 1,
      r7.ok ? `dur=${d7[0]} exit=${r7.summary.sandroneEarlyExitCount}` : (r7.error || ''));
    check('32.4 桑多涅世界BOSS：传奇血条不进血条分支（开局无伤害数字 → 立即转视角，1000px/拍）；不产生“目标丢失”早退',
      r7.ok === true
      && evsOf(r7.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /转视角寻敌/.test(String(e.text || ''))).length >= 1
      && evsOf(r7.events, 'WorldNote', (e) => /桑多涅/.test(String(e.text || '')) && /提前结束：目标丢失/.test(String(e.text || ''))).length === 0,
      '');
    // 世界BOSS + 伤害数字识别禁用：从未看到目标；传奇血条抑制 1.5s 早退 → charge(4) 跑满 4000ms（若按旧 1.5s 早退会 1500ms 结束）。
    const r8 = simulate({ info: { name: '桑多涅重击4s传奇血条' }, actions: [mkA('桑多涅重击4leg', '桑多涅', 'charge(4)', 't < 0.3')] },
      ['桑多涅', '芙宁娜', '枫原万叶', '钟离'], { durationSec: 12, scene: 'worldboss', damageNumberMode: 'disable' });
    const d8 = durations(r8);
    check('32.4 桑多涅 charge(4) 世界BOSS+伤害数字禁用：传奇血条抑制 1.5s 早退 → 跑满 4000ms、无早退',
      r8.ok === true && d8[0] === 4000 && r8.summary.sandroneEarlyExitCount === 0,
      r8.ok ? `dur=${d8[0]} exit=${r8.summary.sandroneEarlyExitCount}` : (r8.error || ''));
  }

  /* ---- 32.5 非特化角色仍走通用 charge（KeyDown + Sleep(ms) + KeyUp，不受特化影响） ---- */
  {
    const r = simulate({ info: { name: '钟离重击' }, actions: [mkA('钟离重击', '钟离', 'charge', 't < 0.3')] },
      ['钟离', '芙宁娜', '枫原万叶', '那维莱特'], { durationSec: 5 });
    const d = durations(r);
    check('32.5 非特化角色 charge：通用路径阻塞 = 参数 ms（1000ms），specialChargeCount=0',
      r.ok === true && d[0] === 1000 && r.summary.specialChargeCount === 0
      && r.summary.specialChargeTickCount === 0,
      r.ok ? `dur=${d[0]} special=${r.summary.specialChargeCount}` : (r.error || ''));
  }
}

/* ==================================================================== */
section('33) v0.22：主循环 Decision 的 Q 就绪快照（qSnap 4 人 / qSnapMs = 截图帧 / startup·preAction 不附加）');
{
  const team = ['玛薇卡', '丝柯克', '枫原万叶', '钟离'];
  let idxSeq33 = 99300;
  const mkA = (name, ch, action, cond) => {
    const a = API.createAction({ name, character: ch, type: 4, action, ensureCast: false });
    a.index = ++idxSeq33;
    a.conditionText = cond === undefined ? '' : cond;
    return a;
  };
  const QKINDS = ['normal', 'special', 'none'];

  /* ---- 33.1 no-hit 决策：qSnap 形状 / 4 人 / 顺序 / qSnapMs ---- */
  {
    const never = mkA('永不命中', '玛薇卡', 'wait(0.01)', 't < 0');
    // startEnergyPct=0 让 Q 未就绪（能量原因）→ 覆盖未就绪项；资源角色仍会给出资源快照
    const res = simulate({ info: { name: 'qSnap no-hit' }, actions: [never] }, team,
      { durationSec: 1, startEnergyPct: 0 });
    const dec = evsOf(res.events, 'Decision', (e) => e.reason === 'no-hit')[0] || null;
    const snap = (dec && Array.isArray(dec.qSnap)) ? dec.qSnap : null;
    check('33.1 no-hit 决策带 qSnap（4 名角色）+ qSnapMs = 截图帧 roundStart',
      res.ok === true && !!snap && snap.length === 4 && dec.qSnapMs === dec.tStart,
      dec ? `snap=${snap ? snap.length : '无'} qSnapMs=${dec.qSnapMs} tStart=${dec.tStart}` : '无 no-hit 决策');
    if (snap) {
      check('33.1 qSnap 顺序 = 队伍槽位 1–4（world.chars 顺序）',
        JSON.stringify(snap.map((x) => x.key)) === JSON.stringify(res.chars.map((c) => c.key)),
        JSON.stringify(snap.map((x) => x.key)));
      const bad = snap.filter((x) => !x || typeof x.ready !== 'boolean' || !String(x.name || '')
        || QKINDS.indexOf(String(x.qKind)) < 0 || !Array.isArray(x.reasons)
        || !Number.isFinite(Number(x.qCdLeftSec)) || !Array.isArray(x.resources));
      check('33.1 qSnap 每项字段完整：key/name/ready(布尔)/qKind/reasons[]/qCdLeftSec(数值)/resources[]',
        bad.length === 0, bad.length ? JSON.stringify(bad[0]) : '');
      const resBad = [];
      for (const x of snap) {
        for (const r of x.resources) {
          if (!r || !String(r.name || '') || !String(r.zh || '')
            || !Number.isFinite(Number(r.value)) || !Number.isFinite(Number(r.max))
            || !(r.min === null || (Number.isFinite(Number(r.min)) && Number(r.min) > 0))) {
            resBad.push(x.key + ':' + JSON.stringify(r));
          }
        }
      }
      check('33.1 qSnap.resources 每项含 name/zh/value/max/min（min = null 或 >0 的门槛）',
        resBad.length === 0, resBad.slice(0, 3).join('; '));
      const withRes = snap.filter((x) => x.resources.length > 0
        && x.resources.every((r) => Number.isFinite(Number(r.value)) && Number.isFinite(Number(r.max))));
      check('33.1 qSnap 资源角色的 resources 有实际数值（名称转中文，来自世界真值）',
        withRes.length >= 1 && withRes.every((x) => x.resources.every((r) => String(r.zh || '').length > 0)),
        withRes.map((x) => x.key + ':' + x.resources.map((r) => `${r.zh}=${r.value}/${r.max}`).join(',')).join(' | '));
    }
    // startup 决策不附加（旧行为逐字不变）
    const su = evsOf(res.events, 'Decision', (e) => e.reason === 'startup')[0] || null;
    check('33.1 startup 决策不附加 qSnap / qSnapMs（仅主循环决策附加）',
      !!su && su.qSnap === undefined && su.qSnapMs === undefined, '');
    // preAction 切人决策不附加
    const preNever = mkA('永不命中2', '玛薇卡', 'wait(0.01)', 't < 0');
    const resPre = simulate({
      info: { name: 'qSnap preAction', preActions: [{ character: '钟离', cmd: 'wait(0.1)' }] },
      actions: [preNever],
    }, team, { durationSec: 1 });
    const preSw = evsOf(resPre.events, 'Decision',
      (e) => e.reason === 'switch' && /战斗前切人/.test(String(e.note || '')))[0] || null;
    check('33.1 preAction 的切人决策不附加 qSnap（仅主循环决策附加）',
      !!preSw && preSw.qSnap === undefined && preSw.qSnapMs === undefined, '');
  }

  /* ---- 33.2 切人决策：qSnap 4 人 + switchFrom/switchTo 保持向后兼容 ---- */
  {
    const swAct = mkA('切人动作', '钟离', 'wait(0.01)', 't < 0.2');
    const never = mkA('永不命中', '玛薇卡', 'wait(0.01)', 't > 100');
    const res = simulate({ info: { name: 'qSnap switch' }, actions: [swAct, never] }, team, { durationSec: 2 });
    const sw = evsOf(res.events, 'Decision', (e) => e.reason === 'switch')[0] || null;
    check('33.2 切人决策带 qSnap（4 人）且 qSnapMs = 该轮截图帧 roundStart',
      !!sw && Array.isArray(sw.qSnap) && sw.qSnap.length === 4 && sw.qSnapMs === sw.tStart,
      sw ? `snap=${sw.qSnap ? sw.qSnap.length : '无'} qSnapMs=${sw.qSnapMs} tStart=${sw.tStart}` : '无切人决策');
    check('33.2 切人决策既有字段保持（switchFrom/switchTo 不变，旧消费方兼容）',
      !!sw && sw.switchFrom === '玛薇卡' && sw.switchTo === '钟离',
      sw ? `${sw.switchFrom} → ${sw.switchTo}` : '');
  }

  /* ---- 33.3 Q CD 快照：施放 Q 后下一轮决策的 qCdLeftSec > 0 / reasons 含 cd ---- */
  {
    const q = mkA('玛薇卡Q', '玛薇卡', 'q', 't < 0.2');
    const never = mkA('永不命中', '玛薇卡', 'wait(0.01)', 't > 100');
    const res = simulate({ info: { name: 'qSnap QCD' }, actions: [q, never] }, team, { durationSec: 5 });
    const qStart = evsOf(res.events, 'ActionStart', (e) => e.char === '玛薇卡' && e.action === 'burst')[0] || null;
    const decided = evsOf(res.events, 'Decision', (e) => e.reason === 'no-hit' && Array.isArray(e.qSnap));
    const hit = decided.map((d) => d.qSnap.find((x) => x.key === '玛薇卡')).find((x) => x && Number(x.qCdLeftSec) > 0) || null;
    check('33.3 Q 施放后：决策 qSnap 给出该角色的 Q 剩余冷却秒（qCdLeftSec>0）+ reasons 含 cd',
      !!qStart && !!hit && hit.ready === false && Array.isArray(hit.reasons) && hit.reasons.indexOf('cd') >= 0,
      qStart ? (hit ? `qCdLeftSec=${hit.qCdLeftSec} reasons=${JSON.stringify(hit.reasons)}` : '找不到 cd 快照') : 'Q 未释放');
  }

  /* ---- 33.4 快照是“截图帧”的世界真值：同一轮 Decision 的 qSnapMs 必须等于 tStart（不是发事件时刻） ---- */
  {
    const never = mkA('永不命中', '玛薇卡', 'wait(0.01)', 't < 0');
    const res = simulate({ info: { name: 'qSnap ms' }, actions: [never] }, team, { durationSec: 1.5 });
    const decs = evsOf(res.events, 'Decision', (e) => (e.reason === 'no-hit') && Array.isArray(e.qSnap));
    const consistent = decs.length > 0 && decs.every((d) => d.qSnapMs === d.tStart);
    check('33.4 每轮决策的 qSnapMs === tStart（截图帧口径，不受 50ms/200ms 决策耗时影响）',
      consistent, `${decs.length} 个 no-hit 决策`);
  }
  /* ---- 33.5 主循环快速战斗结束检测的 Decision（reason=check/rotate）也附加 qSnap ---- */
  {
    const act = mkA('检查动作', '玛薇卡', 'wait(0.01)', 't < 0.2');
    const never = mkA('永不命中', '玛薇卡', 'wait(0.01)', 't > 100');
    const res = simulate({ info: { name: 'qSnap check' }, actions: [act, never] }, team, {
      durationSec: 10,
      fightFinishDetect: true,
      fastCheck: true,
      fastCheckParams: '',
      checkTimeMs: 1,
      checkNames: ['玛薇卡'],
      checkAfterSwitchAvatar: false,
      rotateFind: false,
      blockCheckBeforeBattleSeconds: 0,
      checkPaimonEnabled: true,
    });
    const checks = evsOf(res.events, 'Decision', (e) => (e.reason === 'check' || e.reason === 'rotate')
      && Array.isArray(e.qSnap));
    check('33.5 主循环快速检测产生的 Decision（check/rotate）也附加 qSnap（4 人）+ qSnapMs=roundStart',
      res.ok === true && checks.length >= 1
      && checks.every((d) => d.qSnap.length === 4 && d.qSnapMs === d.tStart),
      res.ok ? `check/rotate 决策=${checks.length}` : (res.error || ''));
  }
}

/* ==================================================================== */
section('34) v0.22 / 用户 C 口径：所有普通动作前的决策段都要显示（plain Decision，不再按 Q70 默认隐藏）');
{
  let idxSeq34 = 99400;
  const mkA = (name, ch, action, cond) => {
    const a = API.createAction({ name, character: ch, type: 4, action, ensureCast: false });
    a.index = ++idxSeq34;
    a.conditionText = cond === undefined ? '' : cond;
    return a;
  };
  // 钟离在 1 号位（startSlot=1）→ 动作不切人；t<3 内每轮都命中同一条动作 → 动作之间全是普通决策。
  const team = ['钟离', '芙宁娜', '枫原万叶', '那维莱特'];
  const act = mkA('钟离普攻', '钟离', 'wait(0.05)', 't < 3');
  const res = simulate({ info: { name: 'plain 决策' }, actions: [act] }, team, { durationSec: 10 });
  const decs = evsOf(res.events, 'Decision');
  const plains = decs.filter((d) => d.reason === 'plain');
  const cmdStarts = evsOf(res.events, 'CommandStart');
  const cmdEnds = evsOf(res.events, 'CommandEnd');
  check('34.1 普通动作间产生 plain 决策事件（不再是“默认隐藏”）',
    res.ok === true && plains.length >= 2,
    res.ok ? `plain=${plains.length} commands=${cmdStarts.length}` : (res.error || ''));
  check('34.2 plain 决策字段：reason=plain / char=当前前台 / note 说明决策时间 / qSnap 4 人 + qSnapMs=tStart',
    plains.length > 0 && plains.every((d) => d.reason === 'plain' && d.char === '钟离'
      && /普通决策/.test(String(d.note || '')) && Array.isArray(d.qSnap) && d.qSnap.length === 4
      && d.qSnapMs === d.tStart),
    plains.length ? JSON.stringify({
      tStart: plains[0].tStart, tEnd: plains[0].tEnd, reason: plains[0].reason,
      char: plains[0].char, note: plains[0].note, hasQSnap: Array.isArray(plains[0].qSnap),
    }) : '无 plain');
  // 每条 plain 的 tEnd 必须等于紧随其后的 CommandStart（决策段覆盖到动作开始，不留空白）
  const plainTailBad = plains.filter((d) => !cmdStarts.some((c) => c.t === d.tEnd && c.name === '钟离普攻'));
  check('34.3 每条 plain 决策的 tEnd = 本动作 CommandStart（决策时间完整覆盖，不改变动作时刻）',
    plainTailBad.length === 0, plainTailBad.slice(0, 3).map((d) => `tEnd=${d.tEnd}`).join('; '));
  // 不与 switch/check/rotate 重复：同一轮（同 tEnd）只发一条决策事件
  const byEnd = new Map();
  for (const d of decs) {
    if (!Number.isFinite(Number(d.tEnd))) continue;
    if (!byEnd.has(d.tEnd)) byEnd.set(d.tEnd, []);
    byEnd.get(d.tEnd).push(String(d.reason));
  }
  const dupEnds = [...byEnd.entries()].filter(([, rs]) => rs.length > 1);
  check('34.4 同一轮不重复发决策（有 switch/check/rotate 时不发 plain；同一 tEnd 只有一条 Decision）',
    dupEnds.length === 0, dupEnds.slice(0, 3).map(([t, rs]) => `${t}:${rs.join('/')}`).join('; '));
  check('34.5 动作之间没有 no-hit 轮次时：plain.tStart = 上一动作 CommandEnd（决策段首尾相接）',
    (() => {
      for (let i = 1; i < cmdStarts.length; i++) {
        const prevEnd = cmdEnds[i - 1] && cmdEnds[i - 1].t;
        const d = plains.find((x) => x.tEnd === cmdStarts[i].t);
        if (!d) continue;                                  // 该轮是 switch/check 或 no-hit 轮
        if (d.tStart !== prevEnd) return false;
      }
      return plains.length >= 2;
    })(), '');
  // 轴侧不变量：决策段不遮挡命令段；动作之间的决策段完整覆盖（允许被命令段优先裁剪）
  const ax = tlBuildAxes(res.events, { chars: res.chars, durationMs: res.durationMs, buffs: TL_STATUSES, charsData: TL_CHARS });
  const row = ax.rows.find((r) => r.lane === 'command' && r.char === '钟离') || null;
  const segs = row ? row.segments : [];
  const decSegs = segs.filter((s) => (s.flags || []).includes('decision'));
  const cmdSegs = segs.filter((s) => !(s.flags || []).includes('decision'));
  let overlapBad = null;
  for (const d of decSegs) {
    for (const c of cmdSegs) {
      if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) { overlapBad = `决策 ${d.startMs}-${d.endMs} vs 命令 ${c.startMs}-${c.endMs}`; break; }
    }
    if (overlapBad) break;
  }
  check('34.6 轴侧：plain 决策段与同角色命令段不重叠（命令段优先裁剪仍成立）', !overlapBad, overlapBad || '');
  // 每个动作前都有可见决策段（首段允许被开场处理并入而提前到 0）
  const decCoverBad = [];
  for (let i = 0; i < cmdStarts.length; i++) {
    const start = i === 0 ? 0 : (cmdEnds[i - 1] ? cmdEnds[i - 1].t : 0);
    const end = cmdStarts[i].t;
    if (!(end > start)) continue;
    const covered = decSegs.some((s) => s.startMs <= start + 1 && s.endMs >= end - 1)
      || (() => {
        // 允许被命令段切成多段：检查并集覆盖
        const pieces = decSegs.filter((s) => s.endMs > start && s.startMs < end)
          .map((s) => [Math.max(s.startMs, start), Math.min(s.endMs, end)])
          .sort((a, b) => a[0] - b[0]);
        let cur = start;
        for (const [a, b] of pieces) { if (a > cur + 1) return false; cur = Math.max(cur, b); }
        return cur >= end - 1;
      })();
    if (!covered) decCoverBad.push(`${start}-${end}`);
  }
  check('34.7 轴侧：每个动作前都有决策段覆盖「上一动作 CommandEnd → 本动作 CommandStart」',
    decCoverBad.length === 0, decCoverBad.slice(0, 3).join('; '));
}

/* ==================================================================== */
section('35) v0.23 / Q95：决策段 Q 未就绪快照补元素充能 / 能量门槛 / CD 分支资源值（截图帧口径）');
{
  const team = ['玛薇卡', '丝柯克', '钟离', '枫原万叶'];
  let idxSeq35 = 99500;
  const mk = (name, ch, action, cond) => {
    const a = API.createAction({ name, character: ch, type: 4, action, ensureCast: false });
    a.index = ++idxSeq35;
    a.conditionText = cond === undefined ? '' : cond;
    return a;
  };
  // startEnergyPct:0 → 钟离/万叶能量为 0（普通能量 Q 未就绪）；玛薇卡没有能量门槛（energyMax=0），
  // 开战战斗意志 200 可放 Q，放完战斗意志归 0 → 之后按 CD / 资源门槛两个阶段分别验证。
  const res = simulate({
    info: { name: 'Q95 快照' },
    actions: [mk('玛薇卡Q', '玛薇卡', 'q', 't < 0.2'), mk('永不命中', '玛薇卡', 'wait(0.01)', 't >= 0.2')],
  }, team, { durationSec: 20, startEnergyPct: 0 });
  const decs = evsOf(res.events, 'Decision', (e) => Array.isArray(e.qSnap));
  const snapOf = (d, key) => (d && Array.isArray(d.qSnap)) ? (d.qSnap.find((x) => x && x.key === key) || null) : null;
  const linesOf = (d) => (d ? g('tlAxesQSnapLines')({ qSnap: d.qSnap, qSnapMs: d.qSnapMs }, d.tStart) : []);
  const txtOf = (d) => linesOf(d).join('\n');

  /* ---- 35.1 新字段类型 + 快照帧（qSnapMs = roundStart） ---- */
  const badField = [];
  for (const d of decs) {
    if (d.qSnapMs !== d.tStart) badField.push('qSnapMs≠tStart@' + d.tStart);
    for (const x of d.qSnap) {
      const numOk = Number.isFinite(Number(x.energy)) && Number.isFinite(Number(x.energyMax))
        && Number.isFinite(Number(x.burstCost));
      const minOk = x.energyMin === null || (Number.isFinite(Number(x.energyMin)) && Number(x.energyMin) > 0);
      if (!numOk || !minOk) {
        badField.push(x.key + ':' + JSON.stringify({
          energy: x.energy, energyMax: x.energyMax, burstCost: x.burstCost, energyMin: x.energyMin,
        }));
      }
    }
  }
  check('35.1 决策 qSnap 新增 energy/energyMax/burstCost/energyMin（数值 + null 门槛），且 qSnapMs = 截图帧 tStart',
    res.ok === true && decs.length > 0 && badField.length === 0,
    res.ok ? `decs=${decs.length}${badField.length ? ' ' + badField.slice(0, 3).join('; ') : ''}` : (res.error || ''));

  /* ---- 35.2 普通能量 Q（钟离）：截图帧能量 0/40，energyMin=burstCost，tooltip 补「元素充能 0/40」 ---- */
  const first = decs[0] || null;
  const zl = first ? snapOf(first, '钟离') : null;
  check('35.2 普通能量 Q 未就绪：qSnap 取截图帧能量（钟离 0/40）+ energyMin=burstCost；tooltip 显示「元素充能 0/40」',
    !!zl && zl.ready === false && Number(zl.energy) === 0 && Number(zl.energyMax) === 40
    && Number(zl.burstCost) === 40 && Number(zl.energyMin) === 40
    && /钟离：未就绪（能量不足；元素充能 0\/40）/.test(txtOf(first)),
    zl ? JSON.stringify({ energy: zl.energy, energyMax: zl.energyMax, burstCost: zl.burstCost, energyMin: zl.energyMin }) : '无钟离快照');

  /* ---- 35.3 资源门槛 Q（玛薇卡 战斗意志≥100）：CD 期间资源值不再消失（engine 早退分支兜底） ---- */
  const cdDec = decs.find((d) => {
    const x = snapOf(d, '玛薇卡');
    return x && !x.ready && x.reasons.indexOf('cd') >= 0;
  }) || null;
  const cdSnap = cdDec ? snapOf(cdDec, '玛薇卡') : null;
  const cdRes = (cdSnap && Array.isArray(cdSnap.resources)) ? cdSnap.resources[0] : null;
  // v0.30：免消耗窗口改为 [Q+105,Q+525)（mavuika-burst）→ Q+87 进 NS 后窗前的 2 跳 bike tick ×0.9 正常扣，经 OnNightsoulConsume
  // 转战斗意志 → Q 冷却期间 FS=1.8（旧口径 Q 起手即免 → 0）。断言只读“截图帧已建模资源仍在”，数值随窗口口径重标。
  check('35.3 资源门槛 Q：Q 冷却期间 qSnap 仍给出已建模资源（战斗意志 1.8/200，门槛 ≥100）——Q95 兜底（v0.30 窗口修正：窗前 2 跳转 FS）',
    !!cdSnap && Number(cdSnap.energyMax) === 0 && !!cdRes
    && String(cdRes.zh) === '战斗意志' && Math.abs(Number(cdRes.value) - 1.8) < 1e-6
    && Number(cdRes.max) === 200 && Number(cdRes.min) === 100
    && /Q冷却 [\d.]+s；资源 战斗意志 1\.8\/200，门槛 ≥100/.test(txtOf(cdDec)),
    cdRes ? JSON.stringify(cdRes) : '无 CD 期间资源快照');
  /* ---- 35.3b 资源门槛 Q 未就绪（玛薇卡 战斗意志≥100 / 丝柯克 蛇之狡谋≥50）：
   *      真实策略里这两名角色开战资源满、要等 Q CD 结束才会出现「资源不足」（且 18s 后前台角色已被击败、模拟截断），
   *      所以这里直接构造世界：把资源值压到门槛以下 → 用同一条 qSnap 链路 + tooltip 渲染验证。 ---- */
  const settings35b = API.normalizeTlSettings({ durationSec: 10, seed: 1, startSlot: 1 });
  const resBlockCases = [
    { key: '玛薇卡', resName: 'fighting_spirit', set: 10, zh: '战斗意志', max: 200, min: 100 },
    { key: '丝柯克', resName: 'serpents_subtlety', set: 20, zh: '蛇之狡谋', max: 100, min: 50 },
  ].map((cse) => {
    const w = new API.TLWorld({ chars: [{ key: cse.key, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }], settings: settings35b, seed: 1 });
    const c = w.chars[0];
    c.res[cse.resName].value = cse.set;
    c.energy = 1e9;                    // 隔离能量门槛：只让资源门槛未就绪
    const d = w.qReadyDetail(cse.key);
    const snap = g('tlSchedQSnapOne')(w, c);
    const txt = g('tlAxesQSnapLines')({ qSnap: [snap], qSnapMs: 1000 }, 1000).join('\n');
    return { cse, d, snap, txt };
  });
  check('35.3b 资源门槛 Q 未就绪（玛薇卡 战斗意志≥100 / 丝柯克 蛇之狡谋≥50）：截图帧资源值 + 门槛 ≥N 文案',
    resBlockCases.length === 2 && resBlockCases.every((r) => {
      const x = r.snap;
      const cse = r.cse;
      return x.ready === false
        && x.reasons.some((q) => String(q) === 'resource:' + cse.resName)
        && Number(x.energyMax) === 0
        && Array.isArray(x.resources) && x.resources.length === 1
        && String(x.resources[0].zh) === cse.zh
        && Number(x.resources[0].value) === cse.set
        && Number(x.resources[0].max) === cse.max
        && Number(x.resources[0].min) === cse.min
        && new RegExp(`${cse.key}：未就绪（资源不足（${cse.zh}）；资源 ${cse.zh} ${cse.set}/${cse.max}，门槛 ≥${cse.min}）`).test(r.txt);
    }),
    resBlockCases.map((r) => `${r.cse.key}: ${r.txt.split('\n').filter((l) => /：/.test(l)).join('')}`).join(' | '));

  /* ---- 35.4 另一类资源门槛 Q（丝柯克 蛇之狡谋≥50）：中文名 / 数值 / 门槛齐全 ---- */
  const skSnap = decs.map((d) => snapOf(d, '丝柯克'))
    .find((x) => x && Array.isArray(x.resources) && x.resources.length) || null;
  const skRes = skSnap ? skSnap.resources[0] : null;
  check('35.4 资源门槛 Q（丝柯克 蛇之狡谋≥50）：qSnap.resources 带中文名 / 当前值 / 上限 / 门槛 ≥50',
    !!skRes && String(skRes.zh) === '蛇之狡谋' && Number(skRes.min) === 50
    && Number(skRes.max) === 100 && Number.isFinite(Number(skRes.value)),
    skRes ? JSON.stringify(skRes) : '无丝柯克资源快照');

  /* ---- 35.5 快照取截图帧（不是识别完成后的未来值）：Q 前 200/200 → Q 后 1.8/200（v0.30：Q+105 免窗前的 2 跳夜魂消耗转 FS） ---- */
  const qStart = evsOf(res.events, 'ActionStart', (e) => e.char === '玛薇卡' && e.action === 'burst')[0] || null;
  const before = decs.find((d) => { const x = snapOf(d, '玛薇卡'); return x && x.ready === true; }) || null;
  const bRes = before ? snapOf(before, '玛薇卡').resources[0] : null;
  check('35.5 快照帧口径：Q 前 战斗意志 200/200（ready）→ Q 后同一批决策 1.8/200（v0.30 窗口修正；旧口径 0/200；不读识别完成后的未来值）',
    !!qStart && !!bRes && Number(bRes.value) === 200
    && !!cdRes && Math.abs(Number(cdRes.value) - 1.8) < 1e-6 && !!before && !!cdDec && before.tStart < cdDec.tStart,
    before ? `before@${before.tStart}=${bRes && bRes.value} after@${cdDec && cdDec.tStart}=${cdRes && cdRes.value}` : '缺 Q 前后快照');

  /* ---- 35.6 特殊能量门槛 Q（pr[0]=30，菲林斯/瓦雷莎）：qSnap.energyMin=30 < burstCost，tooltip 显示门槛 ---- */
  const pr0Actions = API.TL_ACTIONS.filter((a) => (a.pr || []).some((p) => Array.isArray(p) && (Number(p[0]) | 0) === 0));
  check('35.6 数据：pr[0] 特殊能量门槛 Q 变体存在且门槛=30（菲林斯/瓦雷莎，数据驱动不靠角色名单）',
    pr0Actions.length >= 2
    && pr0Actions.every((a) => (a.pr || []).some((p) => Array.isArray(p) && (Number(p[0]) | 0) === 0 && Number(p[1]) === 30)),
    pr0Actions.map((a) => a.c + ':' + JSON.stringify(a.pr)).join(' | '));
  const settings35 = API.normalizeTlSettings({ durationSec: 10, seed: 1 });
  const pr0Snaps = [];
  for (const key of Array.from(new Set(pr0Actions.map((a) => a.c)))) {
    const w = new API.TLWorld({ chars: [{ key, cons: 0, er: 100, energyStartPct: 0, hpMax: 20000 }], settings: settings35, seed: 1 });
    const c = w.chars[0];
    const v = (c.variants || []).find((vv) => vv && vv.a === 'burst'
      && (vv.pr || []).some((p) => Array.isArray(p) && (Number(p[0]) | 0) === 0));
    if (!v) continue;
    // 让 pr[0]=30 变体成为当前候选（真实数据里该窗口由特殊状态给出：瓦雷莎 254 / 菲林斯 262+263）；
    // 这里直接清空其状态上下文，等价于“候选已出现但能量不足”的时刻。
    v.sc = [];
    c.energy = 0;
    const d = w.qReadyDetail(key);
    const blockedNeeds = (d.detail.blocked || [])
      .filter((b) => b && b.reason === 'energy').map((b) => Number(b.need)).filter((n) => Number.isFinite(n));
    const snap = g('tlSchedQSnapOne')(w, c);
    const lines = g('tlAxesQSnapLines')({ qSnap: [snap], qSnapMs: 1000 }, 1000);
    pr0Snaps.push({ key, snap, blockedNeeds, txt: lines.join('\n') });
  }
  const pr0CharCount = new Set(pr0Actions.map((a) => a.c)).size;
  check('35.6 特殊能量门槛 Q（pr[0]）：qSnap.energyMin=30（< burstCost），tooltip 显示「元素充能 0/上限，门槛 ≥30」',
    pr0Snaps.length >= 2 && pr0Snaps.length === pr0CharCount && pr0Snaps.every((r) => r.snap.ready === false
      && Number(r.snap.energyMin) === 30
      && Number(r.snap.energyMin) < Number(r.snap.burstCost)
      && r.blockedNeeds.length >= 1
      && Math.min.apply(null, r.blockedNeeds) === 30
      && new RegExp(`${r.key}：未就绪（能量不足；元素充能 0/${r.snap.energyMax}，门槛 ≥30）`).test(r.txt)),
    pr0Snaps.map((r) => `${r.key}: energyMin=${r.snap.energyMin} burstCost=${r.snap.burstCost} blocked=[${r.blockedNeeds.join(',')}]`).join(' | '));
}

/* ==================================================================== */
section('36) v0.23：hitlag / 攻击落空 / 元素反应在轴与摘要中的呈现（Q92–Q94）');
{
  // 造一段合成事件流：一次落空的普攻 hitmark（剩余接近时间 0.8s）+ 一次 hitlag + 一次融化反应
  const evs36 = [
    { t: 0, type: 'ActionStart', char: '测试员', action: 'attack', actionId: 901, frame: 0, startMs: 0, normalIndex: 1 },
    { t: 100, type: 'HitLaunch', char: '测试员', actionId: 901, frame: 6, snapshotFrame: 6, element: 0 },
    { t: 100, type: 'Hit', char: '测试员', actionId: 901, frame: 6, snapshotFrame: 6, element: 0, miss: true, approachRemainMs: 800 },
    { t: 200, type: 'Hitlag', char: '测试员', actionId: 901, frame: 12, frames: 3, factor: 0.01 },
    { t: 300, type: 'Reaction', char: '测试员', reactionType: 'melt', event: 'OnMelt', frame: 18 },
    { t: 567, type: 'ActionEnd', char: '测试员', action: 'attack', actionId: 901, frame: 34, endMs: 567, reason: 'natural' },
  ];
  const ax36 = API.tlBuildAxes(evs36, { chars: [{ key: '测试员', name: '测试员', el: 2, slot: 0 }], durationMs: 1000 });
  const segs36 = [];
  for (const row of (ax36.rows || [])) for (const seg of (row.segments || [])) segs36.push(seg);
  const atkSeg = segs36.find((s) => s && s.tooltip && Array.isArray(s.tooltip.lines)
    && s.tooltip.lines.some((ln) => String(ln).indexOf('击中时间') === 0));
  const tip36 = atkSeg ? atkSeg.tooltip.lines.join('\n') : '';
  check('36.1 动作轴：落空 hitmark 的 tooltip 追加「落空（剩余接近时间 0.80 s）」',
    !!atkSeg && tip36.indexOf('落空（剩余接近时间 0.80 s）') >= 0, tip36.split('\n').filter((x) => x.indexOf('时间') >= 0).join(' | '));
  check('36.2 轴摘要：hitlag / 落空 / 元素反应计数与事件流一致',
    ax36.summary.hitlagCount === 1 && ax36.summary.hitlagFrames === 3
    && ax36.summary.missCount === 1 && ax36.summary.reactionCount === 1
    && ax36.summary.reactionsByType && ax36.summary.reactionsByType.melt === 1,
    `hitlag=${ax36.summary.hitlagCount}/${ax36.summary.hitlagFrames} miss=${ax36.summary.missCount} rx=${ax36.summary.reactionCount}`);
  check('36.3 无 hitlag / 落空 / 反应事件时，摘要字段保持 0（UI 不显示多余项）',
    (() => {
      const plain = API.tlBuildAxes([
        { t: 0, type: 'ActionStart', char: '测试员', action: 'attack', actionId: 902, frame: 0, startMs: 0, normalIndex: 1 },
        { t: 100, type: 'HitLaunch', char: '测试员', actionId: 902, frame: 6, snapshotFrame: 6, element: 0 },
        { t: 100, type: 'Hit', char: '测试员', actionId: 902, frame: 6, snapshotFrame: 6, element: 0 },
        { t: 567, type: 'ActionEnd', char: '测试员', action: 'attack', actionId: 902, frame: 34, endMs: 567, reason: 'natural' },
      ], { chars: [{ key: '测试员', name: '测试员', el: 2, slot: 0 }], durationMs: 1000 });
      return plain.summary.hitlagCount === 0 && plain.summary.hitlagFrames === 0
        && plain.summary.missCount === 0 && plain.summary.reactionCount === 0;
    })(), 'plain 摘要应为 0');
}

/* ==================================================================== */
console.log(`\n${fail ? '✘' : '✔'} 动作轴预览整机测试：${pass} 通过 / ${fail} 失败`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
