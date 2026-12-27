// UI 冒烟测试：node tools/test_ui.mjs
// 用极简 DOM 模拟跑一遍 boot + 主要交互，检查有没有运行时异常
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readSources, findSampleJson, root } from './build.mjs';
import { createDom } from './dom.mjs';

const dom = createDom();
/**
 * 全局的 alert 收集器：编辑器里的 alert 一律进这里。
 * 以前各个用例会临时把 ctx.alert 换成自己的数组、跑完再换回去；
 * 只要有一处忘了还原（或者嵌套两层），后面的用例就收不到自己那次的提示，
 * 断言就会莫名其妙地失败。所以改成「所有提示都进同一个数组」，用例自己记下开跑前的长度来分段。
 */
const alertLog = [];
const ctx = {
  console,
  window: dom.window,
  document: dom.document,
  localStorage: dom.localStorage,
  Blob: class { constructor() { } },
  FileReader: class { readAsText() { } },
  alert: (m) => { alertLog.push(String(m)); console.log('  [alert] ' + String(m).slice(0, 200)); },
  confirm: () => true,
  setTimeout, clearTimeout, setInterval, clearInterval,
  URL: dom.window.URL,
};
/** 从 alertLog 的 from 位置开始，本次新出现的提示 */
const alertsSince = (from) => alertLog.slice(from);
ctx.globalThis = ctx;
vm.createContext(ctx);

const src = readSources({ skipMissing: true }).map(s => s.code).join('\n');
if (!src.includes('通用 UI 工具')) throw new Error('ui_common.js 未进入打包顺序');
vm.runInContext(src, ctx);
const g = (c) => vm.runInContext(c, ctx);

let failures = 0;
const T0 = Date.now();
function check(name, fn) {
  try {
    const r = fn();
    console.log(`✔ [${Date.now() - T0}ms] ${name}${r ? ' — ' + r : ''}`);
  } catch (e) {
    failures++;
    console.log(`✘ [${Date.now() - T0}ms] ${name}\n   ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n   ') : e}`);
  }
}

// 触发 boot
// 触发 boot 前：把模板里声明的静态元素挂到根上（模拟 index.html 里已有的 #paneInfo 等）
const STATIC_IDS = ['tabs', 'hdrStatus', 'hdrIssues', 'btnIssues', 'paneInfo', 'paneActions', 'panePreview', 'paneTimeline', 'side', 'footInfo', 'modal', 'modalTitle', 'modalBody', 'modalFoot'];
for (const id of STATIC_IDS) dom.document.mount(dom.document.getElementById(id));

check('boot() 启动', () => { dom.window.dispatch('DOMContentLoaded'); return 'ok'; });

check('信息页渲染', () => {
  const html = dom.window.$('paneInfo').innerHTML;
  if (!html.includes('基本信息')) throw new Error('信息页内容缺失');
  return html.length + ' 字符';
});

check('动作页渲染', () => {
  g('setTab("actions")');
  const html = dom.window.$('paneActions').innerHTML;
  if (!html.includes('角色列表')) throw new Error('角色列表缺失');
  if (!html.includes('正在编辑')) throw new Error('动作区缺失');
  return html.length + ' 字符';
});

check('预览页渲染', () => {
  g('setTab("preview")');
  const html = dom.window.$('panePreview').innerHTML;
  if (!html.includes('优先级排序预览')) throw new Error('预览表缺失');
  return html.length + ' 字符';
});

check('动作轴预览页渲染（切页不抛异常）', () => {
  // 冒烟：页签存在、面板被渲染出队伍区 / 时间轴区 / 设置区；未选满队伍时显示空状态
  g('setTab("timeline")');
  const pane = dom.window.$('paneTimeline');
  if (!pane) throw new Error('paneTimeline 缺失');
  const html = pane.innerHTML;
  if (!html.includes('选择队伍角色')) throw new Error('动作轴预览页缺少队伍区');
  if (!html.includes('战斗时间轴预览')) throw new Error('动作轴预览页缺少时间轴区');
  if (!html.includes('时间轴模拟设置')) throw new Error('动作轴预览页缺少模拟设置表单');
  if (!html.includes('请先选择 4 人队伍')) throw new Error('未选满队伍时应显示空状态');
  if (!html.includes('data-kind="tl" data-field="ping.min"')) throw new Error('模拟设置字段未按 data-kind="tl" 渲染');
  g('setTab("preview")');
  return html.length + ' 字符';
});

check('动作轴预览：改模拟设置不写策略草稿（设置只存 LS_TIMELINE）', () => {
  g('setTab("timeline")');
  const beforeJson = g('JSON.stringify(buildJson())');
  const beforeDraft = g('localStorage.getItem(LS_DRAFT)');
  const el = dom.window.document.querySelector('[data-kind="tl"][data-field="ping.avg"]');
  if (!el) throw new Error('时间轴设置字段 ping.avg 不存在');
  el.value = '90';
  el.dispatch('input', { target: el });
  if (!g('state').ui.timeline || g('state').ui.timeline.ping.avg !== 90) throw new Error('设置没有写进 state.ui.timeline');
  if (g('JSON.stringify(buildJson())') !== beforeJson) throw new Error('改模拟设置不应改动策略模型');
  if (g('localStorage.getItem(LS_DRAFT)') !== beforeDraft) throw new Error('改模拟设置不应写策略草稿');
  if (g('app')._saveTimer) throw new Error('改模拟设置不应排策略自动保存定时器');
  // 设置写 LS_TIMELINE 是节流的（300ms 尾部补一次）：这里手动落一次，验证落盘内容只含设置、不含内存字段
  if (!g('app')._tlSaveTimer) throw new Error('改模拟设置应排一个 LS_TIMELINE 节流保存');
  g('saveTlSettings(state.ui.timeline)');
  const saved = g('JSON.parse(localStorage.getItem(LS_TIMELINE) || "null")');
  if (!saved || !saved.ping || saved.ping.avg !== 90) throw new Error('设置没有写进 LS_TIMELINE');
  if (saved._result || saved._axes || saved._computing) throw new Error('LS_TIMELINE 不应保存模拟结果 / 内存字段');
  g('setTab("preview")');
  return 'ok';
});

check('侧栏校验面板渲染', () => {
  const html = dom.window.$('side').innerHTML;
  if (!html.includes('校验结果')) throw new Error('校验面板缺失');
  return html.length + ' 字符';
});

check('预置兜底动作（3 条：兜底战斗检查 → 角色红血标记 → 等待）', () => {
  const acts = g('state').strategy.actions;
  if (acts.length !== 3) throw new Error('预设应包含 3 条动作，实际 ' + acts.length + '：' + acts.map(a => a.name).join('，'));
  const a = acts[acts.length - 1];
  if (a.type !== 9) throw new Error('兜底等待动作类型应为 9，实际 ' + a.type);
  if (a.index !== 90001) throw new Error('兜底等待动作 index 应为 90001，实际 ' + a.index);
  if (a.conditionText !== 'false') throw new Error('预置主条件应为 false');
  const mp = a.morePriorities[0];
  if (!mp || mp.priority !== 100000) throw new Error('预置额外条件 priority 应为 100000');
  if (acts[0].name !== '兜底战斗检查' || acts[1].name !== '角色红血标记') throw new Error('前两条预设动作不对：' + acts.map(x => x.name).join('，'));
  return JSON.stringify({ index: a.index, cond: a.conditionText, mp: mp.priority });
});

check('新增动作（芙宁娜·开盾）', () => {
  g('state.ui.editingCharacter = "芙宁娜"');
  const r = g('addAction("芙宁娜", 1, {name:"芙宁娜-开盾", action:"attack,e"})');
  if (!r.ok) throw new Error(r.error);
  const a = r.action;
  // 芙宁娜 = 水元素（元素号 3）· 角色编号 11 → 1 3 11 1
  if (a.index !== 13111) throw new Error('index 应为 13111，实际 ' + a.index);
  if (a.ensureCast !== true) throw new Error('开盾应默认勾选确保E技能');
  return 'index=' + a.index;
});

check('动作容量上限（同角色同类型 9 条）', () => {
  for (let i = 0; i < 8; i++) g('addAction("芙宁娜", 1, {name:"盾X' + i + '"})');
  const r = g('addAction("芙宁娜", 1, {})');
  if (r.ok) throw new Error('第 10 条不应成功');
  return r.error.slice(0, 40) + '…';
});

check('切换动作类型', () => {
  const acts = g('state').strategy.actions.filter(a => a.character === '芙宁娜' && a.type === 1);
  const r = g('changeActionType')(acts[0].id, 4);
  if (!r.ok) throw new Error(r.error);
  if (acts[0].index !== 43111) throw new Error('切换后 index 应为 43111，实际 ' + acts[0].index);
  return 'index=' + acts[0].index;
});

check('交换动作顺序', () => {
  const acts = g('state').strategy.actions.filter(a => a.character === '芙宁娜' && a.type === 1).sort((x, y) => x.index - y.index);
  const before = acts.map(a => a.index).join(',');
  const r = g('swapActionOrder')(acts[0].id, 1);
  if (!r.ok) throw new Error(r.error);
  const after = acts.map(a => a.index).join(',');
  return before + ' → ' + after;
});

check('队友条件与表达式组装', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-开盾');
  a.conditionText = 'e-ready';
  a.teammates.include = ['枫原万叶'];
  a.teammates.exclude = ['钟离'];
  const expr = g('buildExpression')(a, g('state').strategy.actions);
  if (!expr.includes('in-party(枫原万叶)')) throw new Error('缺少必要队友条件');
  if (!expr.includes('!(in-party(钟离))')) throw new Error('缺少排除队友条件：' + expr);
  if (!expr.startsWith('(e-ready) &&')) throw new Error('缺少基础条件或基础条件未整体加括号：' + expr);
  return expr;
});

check('额外触发条件 priority 推导', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-开盾');
  const calc = g('computePriority')({ type: 1, element: '', character: '' }, 'before', g('state').strategy.actions);
  if (calc.priority !== 10000) throw new Error('优先于开盾应得 10000，实际 ' + calc.priority);
  const c2 = g('computePriority')({ type: 4, element: 3, character: '' }, 'after', g('state').strategy.actions);
  if (c2.priority !== 44000) throw new Error('次于水元素辅助应得 44000，实际 ' + c2.priority);
  a.morePriorities.push({ id: 'x1', text: 'low-hp', priority: 10000, cmp: 'before', scope: { type: 1, element: '', character: '' } });
  const bp = g('buildMorePriorities')(a, g('state').strategy.actions);
  if (!bp[0].expression.includes('low-hp') || !bp[0].expression.includes('in-party(枫原万叶)')) throw new Error('额外条件未拼接队友条件：' + bp[0].expression);
  return bp[0].expression;
});

check('校验器（含错误动作）', () => {
  const v = g('validateStrategy')();
  return `错误 ${v.errors.length} / 警告 ${v.warnings.length}`;
});

check('导出 JSON 结构与排序', () => {
  const obj = g('buildJson')();
  const idx = obj.actions.map(a => a.index);
  const sorted = [...idx].sort((a, b) => a - b);
  if (JSON.stringify(idx) !== JSON.stringify(sorted)) throw new Error('导出未按 index 升序：' + idx);
  if (obj.info.config === undefined) throw new Error('缺少 config 字段');
  if (!('description' in obj.info)) throw new Error('缺少 description 字段');
  const k = Object.keys(obj.info);
  if (k.indexOf('description') !== k.indexOf('author') + 1) throw new Error('description 应紧跟在 author 之后：' + k);
  for (const a of obj.actions) {
    if (typeof a.condition !== 'object' || typeof a.condition.expression !== 'string') throw new Error('condition 必须是对象：' + JSON.stringify(a.condition));
  }
  return `${obj.actions.length} 条动作，info 顺序 ${k.join('>')}`;
});

check('导出 -> 导入回读一致', () => {
  const obj = g('buildJson')();
  const res = g('analyzeImport')(obj);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  if (res.problems.filter(p => p.kind === 'index').length) throw new Error('回读出现编号问题：' + JSON.stringify(res.problems.slice(0, 2)));
  return `回读 ${res.actions.length} 条，问题 ${res.problems.length} 处`;
});

check('导入示例策略 + 重排编号', () => {
  // P6 迁移：旧编号样例用 examples/龙王单人.json（主样例《编辑测试》编号已合规，无需重排）
  const sample = JSON.parse(fs.readFileSync(findSampleJson('龙王单人.json'), 'utf8'));
  const res = g('analyzeImport')(sample);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  if (!res.problems.some(p => p.kind === 'index')) throw new Error('旧编号示例策略本应有编号问题');
  g('applyImport')(res);
  const plan = g('planRenumber')();
  if (plan.error) throw new Error(plan.error);
  g('applyRenumber')(plan);
  const v = g('validateStrategy')();
  if (v.errors.length) throw new Error('重排后仍有错误：' + v.errors.map(e => e.text).slice(0, 3).join(' | '));
  const spray = g('state').strategy.actions.find(a => a.name === '龙王-喷水');
  if (spray.index !== 83101) throw new Error('龙王-喷水 应重排为 83101，实际 ' + spray.index);
  const e = g('state').strategy.actions.find(a => a.name === '龙王-e');
  if (e.index !== 13101) throw new Error('龙王-e 应重排为 13101，实际 ' + e.index);
  return `${g('state').strategy.actions.length} 条动作，错误 0，警告 ${v.warnings.length}`;
});

check('条件引用随重排同步改写', () => {
  const acts = g('state').strategy.actions;
  const spray = acts.find(a => a.name === '龙王-喷水');
  const e = acts.find(a => a.name === '龙王-e');
  const q = acts.find(a => a.name === '龙王-q');
  // 原：count(31,...) + count(100,...) - count(30,...) → 换成重排后的新编号
  for (const ref of ['count(' + e.index, 'count(' + q.index, 'count(' + spray.index]) {
    if (!spray.conditionText.includes(ref)) throw new Error('引用未改写：' + spray.conditionText + '（应包含 ' + ref + '）');
  }
  if (/count\((31|100|30),/.test(spray.conditionText)) throw new Error('旧编号引用未改写：' + spray.conditionText);
  return spray.conditionText;
});

check('模拟队伍过滤后的优先级条目', () => {
  // 回到主样例《编辑测试（仅作示例）》，队伍里没有尼可，尼可的动作应被剔除
  const sample = JSON.parse(fs.readFileSync(findSampleJson(), 'utf8'));
  const res = g('analyzeImport')(sample);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  g('applyImport')(res);
  const plan = g('planRenumber')();
  if (plan.error) throw new Error(plan.error);
  g('applyRenumber')(plan);
  g('state.ui.team = ["芙宁娜","枫原万叶","纳西妲","茜特菈莉"]');
  const list = g('expandPriorities')(g('state').strategy.actions, g('state').ui.team);
  const names = uniqNames(list);
  if (names.includes('尼可-开盾')) throw new Error('队伍外的尼可动作不应出现');
  const sorted = list.map(x => x.priority);
  for (let i = 1; i < sorted.length; i++) if (sorted[i] < sorted[i - 1]) throw new Error('未按 priority 排序');
  return `${list.length} 个条目，涉及 ${names.length} 个动作`;
});
function uniqNames(list) { return [...new Set(list.map(x => x.name))]; }

check('渲染（带真实数据）不抛异常', () => {
  const $ = dom.window.$;
  if (!$) throw new Error('window.$ 未暴露');
  g('renderInfoPanel()');
  const info = $('paneInfo').innerHTML;
  if (!info.includes('基本信息')) throw new Error('信息页内容缺失');
  g('state.ui.editingCharacter = "芙宁娜"');
  g('renderActionsPanel()');
  const acts = $('paneActions').innerHTML;
  if (!acts.includes('角色列表')) throw new Error('动作页角色列表缺失');
  if (!acts.includes('正在编辑')) throw new Error('动作页编辑区缺失');
  g('renderPreviewPanel()');
  const pv = $('panePreview').innerHTML;
  if (!pv.includes('优先级排序预览')) throw new Error('预览页表格缺失');
  g('renderSide()');
  if (!$('side').innerHTML.includes('校验结果')) throw new Error('侧栏缺失');
  return `信息${info.length} / 动作${acts.length} / 预览${pv.length} 字符`;
});

check('条件行构造器 -> 表达式', () => {
  const e1 = g('buildCondExpr')([{ text: 'e-ready' }, { text: 'q-ready' }], 'all');
  if (e1 !== 'e-ready && q-ready') throw new Error('all 模式拼接错误：' + e1);
  const e2 = g('buildCondExpr')([{ text: 'low-hp' }, { text: 'q-ready' }], 'any');
  if (e2 !== 'low-hp || q-ready') throw new Error('any 模式拼接错误：' + e2);
  const rows = g('parseCondRows')('since>8 || since>since(45)');
  if (!rows || rows.mode !== 'any' || rows.rows.length !== 2) throw new Error('反解失败：' + JSON.stringify(rows));
  return `${e1} ／ 反解 ${rows.rows.length} 行（${rows.mode}）`;
});

check('动作名合法性校验', () => {
  const names = g('allActionNames')(g('state').strategy.actions);
  const bad = g('isValidActionName')('true', names);
  if (bad.ok) throw new Error('true 不应合法');
  const good = g('isValidActionName')('芙芙-e-开场', ['芙芙-e-开场']);
  if (!good.ok) throw new Error('芙芙-e-开场 应合法：' + good.reason);
  return 'ok';
});

/* ---------------- 界面交互模拟 ---------------- */

// 先清空预置内容与本地草稿，保证界面测试从干净状态开始
dom.localStorage.clear();
g('state').strategy.actions = [];
g('state').strategy.info = { name: '', author: '', description: '', config: {}, preActions: [] };
g('state').ui.editingCharacter = '';

const $ = dom.window.$;
const makeAction = (character, type, opts) => {
  const r = g('addAction')(character, type, opts || {});
  if (!r.ok) throw new Error(r.error);
  return g('state').strategy.actions.find(a => a.id === r.action.id);
};
const clickAct = (act, extra) => {
  const nodes = dom.document.querySelectorAll('[data-act="' + act + '"]');
  if (!nodes.length) throw new Error('找不到 data-act=' + act + ' 的按钮');
  const node = nodes.find(n => !extra || Object.entries(extra).every(([k, v]) => n.getAttribute(k) === v)) || nodes[0];
  const h = g('app').handlers[act];
  if (!h) throw new Error('没有注册处理器：' + act);
  h(node, { target: node, preventDefault() { }, stopPropagation() { } });
  return node;
};

check('界面：添加新动作（填写类型与名称后点击按钮）', () => {
  g('state.ui.editingCharacter = "芙宁娜"');
  g('renderActionsPanel()');
  const typeEl = $('newType');
  const nameEl = $('newName');
  if (!typeEl || !nameEl) throw new Error('工具栏缺少输入框');
  typeEl.value = '5';
  nameEl.value = '芙宁娜-q';
  clickAct('new-action');
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q');
  if (!a) throw new Error('动作未创建');
  if (a.index !== 53111) throw new Error('index 应为 53111，实际 ' + a.index);
  if (a.type !== 5) throw new Error('类型应为 5');
  return 'index=' + a.index + ' 类型=' + a.type;
});

check('界面：角色搜索输入后重新渲染且不丢内容', () => {
  g('renderActionsPanel()');
  g('state.ui.characterSearch = "芙"');
  g('renderActionsPanel()');
  const html = $('paneActions').innerHTML;
  if (!html.includes('芙宁娜')) throw new Error('筛选后未显示芙宁娜');
  if (!html.includes('value="芙"')) throw new Error('搜索框内容丢失');
  g('state.ui.characterSearch = ""');
  g('renderActionsPanel()');
  return 'ok';
});

check('界面：星级直接显示 genshin-db 默认值；旧本地覆盖不再生效', () => {
  const listAll = g('filteredAvatars')().map(x => x.key);
  if (!listAll.includes('芙宁娜')) throw new Error('未筛选时应包含芙宁娜');
  g('state.rarity = {}');
  g('state.ui.filterRarity = "5"');
  const listNoRarity = g('filteredAvatars')().map(x => x.key);
  if (!listNoRarity.includes('芙宁娜')) throw new Error('默认五星（genshin-db）应出现在五星筛选');
  if (listNoRarity.includes('凯亚')) throw new Error('默认四星凯亚不应出现在五星筛选');
  g('state.rarity = { "芙宁娜": "4", "凯亚": "5" }');
  const listWithRarity = g('filteredAvatars')().map(x => x.key);
  if (!listWithRarity.includes('芙宁娜')) throw new Error('旧本地覆盖不应再影响默认星级（芙宁娜仍为五星）');
  if (listWithRarity.includes('凯亚')) throw new Error('旧本地覆盖不应再影响默认星级（凯亚仍为四星）');
  if (g('document').body.innerHTML.includes('星级校正')) throw new Error('角色列表不应再有“星级校正”按钮');
  g('state.ui.filterRarity = "all"');
  g('state.rarity = {}');
  g('renderActionsPanel()');
  return `全部 ${listAll.length} 人 → 默认五星筛选 ${listNoRarity.length} 人 → 旧覆盖忽略后 ${listWithRarity.length} 人`;
});

/* 快捷插入指令：现在是在“快捷插入指令”这一项下面就地展开（不再弹窗） */
const qcPanel = (id) => dom.document.querySelector('[data-qk="' + id + '"]');
const qcRender = (id) => g('renderQuickCommandPanel')(id, { kind: 'act', actionId: id }, '');
const qcDisp = (el, type, ev) => el.dispatch(type, Object.assign({ target: el, preventDefault() { }, stopPropagation() { } }, ev || {}));
const qcPick = (id, label) => {
  const panel = qcPanel(id);
  const c = panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === label);
  if (!c) throw new Error('找不到「' + label + '」词条');
  qcDisp(c, 'click');
};
const qcInsert = (id, mode) => {
  const b = qcPanel(id).querySelector('[data-cqins="' + mode + '"]');
  if (!b) throw new Error('找不到插入按钮（' + mode + '）');
  qcDisp(b, 'click');
};

check('界面：快捷插入指令（无参数 / 带参数 / 空参数自动省略括号与逗号 / 词条默认值）', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q');
  /** 重新渲染这一条动作的指令编辑区，并选中一个词条（先清掉上一次的选择：再点同一个词条会变成取消选择） */
  const open = (word) => {
    a.action = '';
    delete g('state').qc[a.id];
    $('paneActions').innerHTML = qcRender(a.id);
    g('bindQuickCommandPanels')();
    qcPick(a.id, word);
  };
  // ① 无参数词条：直接插进完整指令
  open('点按q技能');
  qcInsert(a.id, 'replace');
  if (a.action !== 'q,wait(0.1),ready') throw new Error('无参数词条插入结果不对：' + JSON.stringify(a.action));
  // ② 带参数词条：填了参数就带上括号
  open('连续普攻');
  const p0 = qcPanel(a.id).querySelector('[data-cqp="0"]');
  if (!p0) throw new Error('缺少参数输入框');
  p0.value = '1.2';
  qcDisp(p0, 'input');
  qcInsert(a.id, 'append');
  if (a.action !== 'attack(1.2)') throw new Error('带参数插入结果不对：' + a.action);
  // ③ 参数留空：省略括号与逗号
  open('连续普攻');
  const p1 = qcPanel(a.id).querySelector('[data-cqp="0"]');
  p1.value = '';
  qcDisp(p1, 'input');
  qcInsert(a.id, 'replace');
  if (a.action !== 'attack') throw new Error('空参数应省略括号：' + JSON.stringify(a.action));
  // ④ 有默认值的参数（「移动」默认朝前 w）
  open('移动');
  const dir = qcPanel(a.id).querySelector('[data-cqp="0"]');
  if (!dir || dir.value !== 'w') throw new Error('「移动」的默认方向应为前 w，实际 ' + (dir && dir.value));
  qcInsert(a.id, 'replace');
  if (a.action !== 'walk(w,0.2)') throw new Error('移动插入结果不对：' + a.action);
  return 'q,wait(0.1),ready / attack(1.2) / attack / walk(w,0.2)';
});

check('界面：快捷插入指令的按键图（就地展开，不再弹窗）', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q');
  a.action = '';
  $('paneActions').innerHTML = qcRender(a.id);
  g('bindQuickCommandPanels')();
  qcPick(a.id, '点按按键');
  const keyBtn = qcPanel(a.id).querySelector('[data-qvk="0"]');
  if (!keyBtn) throw new Error('找不到按键图按钮');
  qcDisp(keyBtn, 'click');
  const kb = qcPanel(a.id).querySelector('[data-qvkset="0:VK_LBUTTON"]');
  if (!kb) throw new Error('按键图里找不到鼠标左键');
  qcDisp(kb, 'click');
  const p0 = qcPanel(a.id).querySelector('[data-cqp="0"]');
  if (!p0 || p0.value !== 'VK_LBUTTON') throw new Error('点击按键图未填入：' + (p0 && p0.value));
  qcInsert(a.id, 'replace');
  if (a.action !== 'keypress(VK_LBUTTON)') throw new Error('按键插入结果不对：' + a.action);
  return a.action;
});

check('界面：动作名称快捷填入命名规则', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q');
  const list = g('actionNameQuickList')(a);
  if (list[0] !== '芙宁娜-普攻') throw new Error('第一项应为 芙宁娜-普攻，实际 ' + list[0]);
  // 再造一条同为「芙宁娜-q」的动作，检查快捷名不会重名
  const other = makeAction('芙宁娜', 5, { name: '芙宁娜-q' });
  const list2 = g('actionNameQuickList')(a);
  if (list2.includes('芙宁娜-q')) throw new Error('已存在的名字不应出现在候选里：' + list2.join('、'));
  g('removeAction')(other.id);
  return list.join('、') + ' ／ 有重名时：' + list2.join('、');
});

check('界面：额外触发条件重算 priority', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q');
  a.morePriorities.length = 0;
  a.morePriorities.push({ id: 'mp1', text: 'low-hp', priority: 1, cmp: 'before', scope: { type: 1, element: '', character: '' }, manualPriority: false });
  g('state').ui.editingCharacter = '芙宁娜';
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel()');
  const node = dom.document.querySelector('[data-act="more-recalc"]');
  if (!node) throw new Error('找不到重算按钮');
  clickAct('more-recalc', { 'data-id': a.id });
  if (a.morePriorities[0].priority !== 10000) throw new Error('重算后应为 10000，实际 ' + a.morePriorities[0].priority);
  return 'priority=' + a.morePriorities[0].priority;
});

check('界面：拖动排序按钮（↑↓）', () => {
  // 用一份干净的数据做排序验证
  g('state').strategy.actions = [];
  const a1 = makeAction('芙宁娜', 1, { name: '芙宁娜-开盾A', action: 'e' });
  const a2 = makeAction('芙宁娜', 1, { name: '芙宁娜-开盾B', action: 'e' });
  const before = [a1.index, a2.index];
  const r = g('swapActionOrder')(a1.id, 1);
  if (!r.ok) throw new Error(r.error);
  g('recomputeIndexes')(g('state').strategy.actions);
  const cur = g('state').strategy.actions;
  const after = [cur.find(x => x.id === a1.id).index, cur.find(x => x.id === a2.id).index];
  if (after[0] !== before[1] || after[1] !== before[0]) throw new Error(`排序未交换：${before} → ${after}`);
  // 界面里也要渲染出排序按钮
  g('state').ui.editingCharacter = '芙宁娜';
  g('renderActionsPanel()');
  if (!dom.document.querySelectorAll('[data-act="card-down"]').length) throw new Error('界面缺少排序按钮');
  return before.join() + ' → ' + after.join();
});

check('界面：草稿写入 localStorage', () => {
  g('saveDraftNow()');
  const raw = dom.localStorage.getItem('bgi_strategy_editor_drafts_v1');
  if (!raw) throw new Error('草稿未写入');
  const obj = JSON.parse(raw);
  const k = Object.keys(obj)[0];
  if (!obj[k].json || !Array.isArray(obj[k].json.actions)) throw new Error('草稿结构不对');
  return k + '（' + obj[k].json.actions.length + ' 条动作）';
});

check('界面：校验失败时拒绝导出', () => {
  const a = g('state').strategy.actions[0];
  const oldName = a.name;
  a.name = 'true';           // 非法动作名
  g('validateStrategy')();
  g('doExport')();
  const title = $('modalTitle').innerHTML;
  if (!title.includes('拒绝')) throw new Error('应弹出拒绝导出提示，实际：' + title);
  g('closeModal')(null);
  a.name = oldName;
  g('validateStrategy')();
  return title;
});

/* ---------------- 条件快捷添加 / 手输指令实时校验 ---------------- */

check('界面：快捷添加条件（选函数 → 出参数框 → 可插入）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 5, { name: '芙宁娜-q2', action: 'q,wait(0.1),ready' });
  a.conditionText = '';
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const box = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  if (!box) throw new Error('找不到「快捷添加条件」面板');
  const sel = box.querySelector('[data-cfp="fn"]');
  if (!sel) throw new Error('条件函数下拉框缺少 data-cfp="fn"');
  if (!box.querySelector('[data-cf="ins"]').disabled) throw new Error('未选函数时「插入此片段到光标位置」应禁用');
  if (!box.querySelector('[data-cf="insend"]').disabled) throw new Error('未选函数时「插入此片段到末尾」应禁用');
  sel.value = 'since';
  sel.dispatch('change');
  if (box.querySelector('[data-cf="ins"]').disabled) throw new Error('选好函数后「插入此片段到光标位置」仍不可用');
  if (box.querySelector('[data-cf="insend"]').disabled) throw new Error('选好函数后「插入此片段到末尾」仍不可用');
  if (box.textContent.includes('先选一个条件函数')) throw new Error('选好函数后仍显示“先选一个条件函数”');
  const pa = box.querySelector('[data-cfparams] [data-cfp="a"]');
  if (!pa) throw new Error('选好函数后没有出现参数选择器');
  const target = a;
  if (!pa.children.some(o => String(o.value) === String(target.index))) throw new Error('动作参数下拉里没有当前动作');
  pa.value = String(target.index);
  pa.dispatch('change');
  box.querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== `since(${target.index})`) throw new Error('插入到末尾结果不对：' + JSON.stringify(a.conditionText));
  return a.conditionText;
});

check('界面：快捷添加条件的运算符插入（光标位置 / 末尾）', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q2');
  a.conditionText = 'low-hp';
  g('renderActionsPanel')();
  const ta = dom.document.querySelector('textarea[data-cond-ref="cond:' + a.id + '"]');
  if (!ta) throw new Error('找不到条件输入框');
  ta.focus();
  ta.setSelectionRange(6, 6);            // 光标放到末尾
  g('syncCondSelection')();
  let box = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  box.querySelector('[data-cfpos="cursor"]').dispatch('click');
  const andBtn = box.querySelectorAll('[data-cfi]').find(x => x.getAttribute('data-cfi') === '&&');
  andBtn.dispatch('click');
  if (a.conditionText !== 'low-hp &&') throw new Error('插入到光标位置结果不对：' + JSON.stringify(a.conditionText));
  // 切到“末尾”后再插入
  box = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  box.querySelector('[data-cfpos="append"]').dispatch('click');
  const trueBtn = box.querySelectorAll('[data-cfi]').find(x => x.getAttribute('data-cfi') === 'true');
  trueBtn.dispatch('click');
  if (a.conditionText !== 'low-hp && true') throw new Error('插入到末尾结果不对：' + JSON.stringify(a.conditionText));
  // 快捷添加面板的片段状态在重建后保留
  box = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  if (!box.querySelector('[data-cfpos="append"]').classList.contains('on')) throw new Error('插入位置没有保留为“末尾”');
  return a.conditionText;
});

check('界面：手输动作指令实时触发校验与释义刷新', () => {
  const a = g('state').strategy.actions.find(x => x.name === '芙宁娜-q2');
  a.action = '';
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const ta = dom.document.querySelector('textarea[data-kind="act"][data-id="' + a.id + '"][data-field="action"]');
  if (!ta) throw new Error('找不到动作指令输入框');
  ta.value = 'E';
  g('onFieldChange')(ta, true);
  if (a.action !== 'E') throw new Error('指令没有写进模型');
  const fb = dom.document.querySelector('[data-cmdcheck="act:' + a.id + '"]');
  if (!fb || !fb.innerHTML.includes('未知指令')) throw new Error('手输指令后没有出现校验反馈：' + (fb && fb.innerHTML));
  if (!$('side').innerHTML.includes('未知指令')) throw new Error('右侧校验面板没有同步更新');
  ta.value = 'q,wait(0.1),ready';
  g('onFieldChange')(ta, true);
  const fb2 = dom.document.querySelector('[data-cmdcheck="act:' + a.id + '"]');
  if (fb2.innerHTML.includes('未知指令')) throw new Error('改成合法指令后仍然报错');
  const tokens = dom.document.querySelector('[data-cmdtokens="act:' + a.id + '"]');
  if (!tokens || !tokens.innerHTML.includes('元素爆发')) throw new Error('释义表没有实时刷新');
  if (Number(dom.document.querySelector('[data-cmdcount="act:' + a.id + '"]').textContent) !== 3) throw new Error('释义条数没有刷新');
  // 动作名合法性也在右侧面板实时显示
  const nameEl = dom.document.querySelector('input[data-kind="act"][data-id="' + a.id + '"][data-field="name"]');
  nameEl.value = 'true';
  g('onFieldChange')(nameEl, true);
  if (!$('side').innerHTML.includes('不能使用布尔字面量')) throw new Error('动作名校验没有实时刷新');
  nameEl.value = '芙宁娜-q2';
  g('onFieldChange')(nameEl, true);
  return 'E → 报未知指令；q,wait(0.1),ready → 通过；非法动作名会实时提示';
});

check('界面：战斗前动作手输指令实时触发校验', () => {
  g('state').strategy.info.preActions = [{ character: '', cmd: '' }];
  g('setTab')('info');
  const ta = dom.document.querySelector('input[data-kind="pre"][data-idx="0"][data-field="cmd"]');
  if (!ta) throw new Error('找不到战斗前动作输入框');
  ta.value = 'walk(s 0.2)';
  g('onFieldChange')(ta, true);
  const fb = dom.document.querySelector('[data-cmdcheck="pre:0"]');
  if (!fb || !fb.innerHTML.includes('walk 必须有两个参数')) throw new Error('手输战斗前指令后没有实时校验：' + (fb && fb.innerHTML));
  if (!$('side').innerHTML.includes('walk 必须有两个参数')) throw new Error('右侧校验面板没有同步更新');
  ta.value = 'e,wait(0.3)';
  g('onFieldChange')(ta, true);
  if (dom.document.querySelector('[data-cmdcheck="pre:0"]').innerHTML.includes('errbox')) throw new Error('合法指令仍然报错');
  g('state').strategy.info.preActions = [];
  return 'walk(s 0.2) → 报参数错误；e,wait(0.3) → 通过';
});

check('界面：隐式转换检查支持展开/收起', () => {
  g('state').ui.showIssues = true;
  g('state').lastIssues = g('validateStrategy')();
  const hasToggle = () => $('side').innerHTML.includes('data-act="toggle-conv"');
  g('state').ui.convOpen = false;
  g('renderSide')();
  if (!hasToggle()) throw new Error('缺少展开/收起的点击区');
  if ($('side').innerHTML.includes('没有发现数值与布尔互转的位置')) throw new Error('收起时不应渲染检查内容');
  g('state').ui.convOpen = true;
  g('renderSide')();
  if (!hasToggle()) throw new Error('展开后仍应保留点击区');
  if (!$('side').innerHTML.includes('没有发现数值与布尔互转的位置')) throw new Error('展开后应渲染检查内容');
  g('state').ui.convOpen = false;
  g('renderSide')();
  return '可展开与收起';
});

check('界面：导入示例策略走弹窗流程', () => {
  // 用旧编号样例（examples/龙王单人.json）验证「导入前检查 → 调整编号后导入」的弹窗流程；
  // 再补一条 priority 尾数问题，让流程停在第二步的「修正后导入」询问上（本用例是同步的，
  // 不 await 后续步骤；否则导入会在后面的异步用例里才落盘，造成额外的面板重建）。
  const sample = JSON.parse(fs.readFileSync(findSampleJson('龙王单人.json'), 'utf8'));
  sample.actions[0].morePriorities = [{ expression: 'low-hp', priority: 41005 }];
  g('doImportFromText')(JSON.stringify(sample), '龙王单人.json');
  const title = $('modalTitle').innerHTML;
  if (!title.includes('导入前检查')) throw new Error('未弹出导入检查，实际：' + title);
  const body = $('modalBody').innerHTML;
  if (!body.includes('index 编号不符合')) throw new Error('未提示编号问题');
  const btns = dom.document.querySelectorAll('[data-act]');
  // 直接调用内部逻辑：模拟点击“调整编号后导入”
  const foot = $('modalFoot');
  const okBtn = foot.children.find(b => b.textContent.includes('调整编号后导入'));
  if (!okBtn) throw new Error('找不到导入按钮');
  okBtn.click();
  return title;
});

/* ================= 回归：本次修复的 7 个问题 ================= */

/** 造一条干净的动作卡片并渲染 */
function freshAction(name, type, cond) {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', type || 4, { name: name || '万叶e', action: 'e,wait(0.2)' });
  a.conditionText = cond === undefined ? 'e-ready' : cond;
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':cond'] = true;
  g('renderActionsPanel')();
  return a;
}

check('回归②：快捷插入指令插入后保持展开，已输入指令的释义默认收起', () => {
  const a = freshAction('万叶e', 4, 'e-ready');
  const quick = dom.document.querySelector(`details[data-details="act:${a.id}:quick"]`);
  const explain = dom.document.querySelector(`details[data-details="act:${a.id}:explain"]`);
  if (!quick) throw new Error('找不到「快捷插入指令」区块');
  if (!explain) throw new Error('找不到「已输入指令的释义」区块');
  if (!quick.open) throw new Error('「快捷插入指令」应默认展开');
  if (explain.open) throw new Error('「已输入指令的释义」应默认收起');
  // 点一个词条插入（applyCommandInsert 会重建面板）
  g('state').qc['act:' + a.id] = { sel: null, vals: {}, pick: null };
  g('renderActionsPanel')();
  const panel = dom.document.querySelector('[data-qk="act:' + a.id + '"]');
  const chip = panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === '点按e技能');
  chip.dispatch('click');
  const insBtn = dom.document.querySelector('[data-qk="act:' + a.id + '"]').querySelector('[data-cqins="append"]');
  insBtn.dispatch('click');
  if (!a.action.includes('e')) throw new Error('指令未插入：' + a.action);
  const quick2 = dom.document.querySelector(`details[data-details="act:${a.id}:quick"]`);
  const explain2 = dom.document.querySelector(`details[data-details="act:${a.id}:explain"]`);
  if (!quick2.open) throw new Error('插入后「快捷插入指令」被收起了（应保持展开）');
  if (explain2.open) throw new Error('插入后「已输入指令的释义」不应自动展开');
  return 'action=' + JSON.stringify(a.action);
});

check('回归⑥：快捷添加条件插入后，隐式转换检查立即刷新（不再滞后一次）', () => {
  const a = freshAction('万叶e', 4, '');
  g('state').ui.showIssues = true;
  g('state').ui.convOpen = true;
  const box = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  const sel = box.querySelector('[data-cfp="fn"]');
  sel.value = 'q-ready';
  sel.dispatch('change');
  box.querySelector('[data-cf="insend"]').dispatch('click');
  // 再插一个 since：q-ready || since —— since 是数值，|| 需要布尔
  const box2 = dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  box2.querySelector('[data-cfp="fn"]').value = 'since';
  box2.querySelector('[data-cfp="fn"]').dispatch('change');
  box2.querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 'q-ready since') throw new Error('拼接结果异常：' + a.conditionText);
  // 手工补上 || 再看
  a.conditionText = 'q-ready || since';
  g('refreshLiveIssues')();
  const conv = g('state').lastIssues.conversions || [];
  if (!conv.some(c => c.text === 'since()')) throw new Error('应检出 since 处隐式转换，实际：' + JSON.stringify(conv.map(c => c.text)));
  if (!$('side').innerHTML.includes('隐式转换检查')) throw new Error('侧栏缺少隐式转换检查');
  // 类型正确时不报
  a.conditionText = 'q-ready || since > 2';
  g('refreshLiveIssues')();
  if ((g('state').lastIssues.conversions || []).length) throw new Error('q-ready || since > 2 不应报隐式转换');
  a.conditionText = 't < since < count';
  g('refreshLiveIssues')();
  const conv2 = g('state').lastIssues.conversions || [];
  if (!conv2.length) throw new Error('t < since < count 应报隐式转换（(t<since) 的结果是布尔，又参与 < 比较）');
  return conv2.map(c => c.text).join('；');
});

check('回归⑦：手输内容改正后，动作卡片里的报错立即消失', () => {
  const a = freshAction('万叶e', 4, 'e-ready');
  const cmd = dom.document.querySelector(`textarea[data-kind="act"][data-id="${a.id}"][data-field="action"]`);
  if (!cmd) throw new Error('找不到动作指令输入框');
  cmd.value = 'E';
  g('onFieldChange')(cmd, true);
  const box = () => dom.document.querySelector(`[data-cardissues="${a.id}"]`);
  if (!box() || !box().innerHTML.includes('未知指令')) throw new Error('卡片里没有立即显示报错：' + (box() && box().innerHTML.slice(0, 80)));
  if (!dom.document.querySelector(`[data-cardbadges="${a.id}"]`).innerHTML.includes('badge err')) throw new Error('卡片角标没有刷新');
  cmd.value = 'e,wait(0.2)';
  g('onFieldChange')(cmd, true);
  if (box().innerHTML.includes('未知指令')) throw new Error('改正后卡片里仍显示旧报错');
  // 条件表达式也一样
  const ta = dom.document.querySelector(`textarea[data-cond-ref="cond:${a.id}"]`);
  ta.value = 'q-redy';
  g('onFieldChange')(ta, true);
  if (!box().innerHTML.includes('未知的条件函数')) throw new Error('条件报错没有实时出现在卡片里：' + box().innerHTML.slice(0, 200));
  ta.value = 'q-ready';
  g('onFieldChange')(ta, true);
  if (box().innerHTML.includes('未知的条件函数')) throw new Error('条件改正后卡片里仍显示旧报错');
  return '指令与条件的报错都会就地刷新';
});

check('回归④：快捷添加条件的比较选项 / 动作与角色选择器 / 组合函数 / 括号', () => {
  const a = freshAction('万叶e', 4, '');
  const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  const pickFn = (v) => {
    const el = cfbox().querySelector('[data-cfp="fn"]');
    el.value = v;
    el.dispatch('change');
  };
  // 比较运算被拆成「比较选项 + 数值输入框」
  pickFn('t');
  const box = cfbox();
  const cmpSel = box.querySelector('[data-cfp="cmp"]');
  if (!cmpSel) throw new Error('数值型函数没有「比较」下拉');
  if (cmpSel.children.length !== 7) throw new Error('比较选项应为 7 种，实际 ' + cmpSel.children.length);
  cmpSel.value = '>';
  cmpSel.dispatch('change');
  const num = cfbox().querySelector('[data-cfp="num"]');
  if (!num) throw new Error('缺少数值输入框');
  num.value = '10';
  num.dispatch('input');
  box.querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 't > 10') throw new Error('大于插入结果不对：' + a.conditionText);
  // 不小于 → !(a < b)
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('t');
  const box2 = cfbox();
  box2.querySelector('[data-cfp="cmp"]').value = '!<';
  box2.querySelector('[data-cfp="cmp"]').dispatch('change');
  const num2 = cfbox().querySelector('[data-cfp="num"]');
  num2.value = '14';
  num2.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== '! (t < 14)') throw new Error('不小于插入结果不对：' + a.conditionText);
  // 空选时只插入函数本身
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('t');
  cfbox().querySelector('[data-cfp="cmp"]').value = '';
  cfbox().querySelector('[data-cfp="cmp"]').dispatch('change');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 't') throw new Error('空选比较时应只插入 t：' + a.conditionText);
  // 动作参数用下拉（按角色筛选 + 搜索角色），插入的是 index
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('since');
  const box3 = cfbox();
  const charFilter = box3.querySelector('[data-cfchar="a"]');
  if (!charFilter) throw new Error('动作参数缺少角色筛选下拉');
  const charSearch = box3.querySelector('[data-cfcharq="a"]');
  if (!charSearch) throw new Error('动作参数缺少角色搜索框');
  if (box3.querySelector('input[data-cfp="a"]')) throw new Error('动作参数不应再是输入框');
  const actSel = box3.querySelector('[data-cfp="a"]');
  if (!actSel.children.some(o => String(o.value) === String(a.index))) throw new Error('动作下拉里缺少已添加的动作');
  actSel.value = String(a.index);
  actSel.dispatch('change');
  // 角色筛选：只留枫原万叶（选中项即使被搜索词过滤也保留，避免选择凭空消失）
  const box3b = cfbox();
  const cf = box3b.querySelector('[data-cfchar="a"]');
  cf.value = '枫原万叶';
  cf.dispatch('change');
  const box3c = cfbox();
  if (!box3c.querySelector('[data-cfp="a"]').children.some(o => String(o.value) === String(a.index))) throw new Error('角色筛选把本角色动作滤掉了');
  // 角色搜索词只筛选角色下拉（先把筛选恢复成「全部角色」，否则当前选中项会被保留）
  const cfReset = box3c.querySelector('[data-cfchar="a"]');
  cfReset.value = '';
  cfReset.dispatch('change');
  const cs = cfbox().querySelector('[data-cfcharq="a"]');
  cs.value = '不存在';
  cs.dispatch('input');
  const box3d = cfbox();
  if (box3d.querySelector('[data-cfchar="a"]').children.some(o => o.value === '枫原万叶')) throw new Error('角色搜索框没有过滤角色下拉');
  // 搜索框只筛选角色下拉，不再直接过滤动作下拉
  if (!box3d.querySelector('[data-cfp="a"]').children.some(o => String(o.value) === String(a.index))) {
    throw new Error('角色搜索框不该直接过滤动作下拉（动作下拉只看角色筛选下拉）');
  }
  cs.value = '';
  cs.dispatch('input');
  const box3e = cfbox();
  box3e.querySelector('[data-cfp="a"]').value = String(a.index);
  box3e.querySelector('[data-cfp="a"]').dispatch('change');
  box3e.querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== `since(${a.index})`) throw new Error('since 插入结果不对：' + a.conditionText);
  // 组合 1：min(since(…),since(…)) < 数值
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('combo-min-since');
  const box4 = cfbox();
  const nSel = box4.querySelector('[data-cfp="n"]');
  if (!nSel || nSel.children.length !== 9) throw new Error('组合函数的项数应为 1~9，实际 ' + (nSel && nSel.children.length));
  if (!box4.querySelector('[data-cfp="arg1"]') || !box4.querySelector('[data-cfp="cmp"]')) throw new Error('组合 1 缺少逐项动作选择或比较项');
  box4.querySelector('[data-cfp="cmp"]').value = '<';
  box4.querySelector('[data-cfp="cmp"]').dispatch('change');
  const num4 = cfbox().querySelector('[data-cfp="num"]');
  num4.value = '5';
  num4.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 'min(since(),since()) < 5') throw new Error('组合 1 插入结果不对：' + a.conditionText);
  // 组合 2：max(count(…,…,…),…) > 数值（两个时间入参用「时间值 / t-时间值 / t-since(动作)」三种输入方式）
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('combo-max-count');
  const box5 = cfbox();
  if (!box5.querySelector('[data-cfp="bMode"]') || !box5.querySelector('[data-cfp="cMode"]')) throw new Error('组合 2 缺少统一应用的时间入参选择');
  box5.querySelector('[data-cfp="bNum"]').value = '0.5';
  box5.querySelector('[data-cfp="bNum"]').dispatch('input');
  cfbox().querySelector('[data-cfp="cNum"]').value = '3';
  cfbox().querySelector('[data-cfp="cNum"]').dispatch('input');
  const num5 = cfbox().querySelector('[data-cfp="num"]');
  num5.value = '2';
  num5.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 'max(count(,0.5,3),count(,0.5,3)) > 2') throw new Error('组合 2 插入结果不对：' + a.conditionText);
  // 组合 2 里每项 count 只选目标动作、两个时间都留空时，同样不应多出两个逗号
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('combo-max-count');
  const nKeep = cfbox().querySelector('[data-cfp="n"]');
  nKeep.value = '1';
  nKeep.dispatch('change');
  const argKeep = cfbox().querySelector('[data-cfp="arg1"]');
  argKeep.value = String(a.index);
  argKeep.dispatch('change');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== `max(count(${a.index}))`) throw new Error('组合 2 里 count 多出了逗号：' + a.conditionText);
  // count 只指定目标动作、两个时间都留空 → count(动作)，不再多出两个空逗号
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('count');
  const cntAct = cfbox().querySelector('[data-cfp="a"]');
  cntAct.value = String(a.index);
  cntAct.dispatch('change');
  const cntSnip = () => cfbox().querySelector('[data-cfsnip]').textContent;
  if (cntSnip() !== `count(${a.index})`) throw new Error('只选目标动作时不应多出两个逗号：' + cntSnip());
  // 指定开始或结束时间时，两个逗号必须保留（第二个/第三个参数的位置要靠逗号确认）
  const cntB = cfbox().querySelector('[data-cfp="bNum"]');
  cntB.value = '2';
  cntB.dispatch('input');
  if (cntSnip() !== `count(${a.index},2,)`) throw new Error('只填开始时间时应保留两个逗号：' + cntSnip());
  cntB.value = '';
  cntB.dispatch('input');
  const cntC = cfbox().querySelector('[data-cfp="cNum"]');
  cntC.value = '3';
  cntC.dispatch('input');
  if (cntSnip() !== `count(${a.index},,3)`) throw new Error('只填结束时间时应保留两个逗号：' + cntSnip());
  cntC.value = '';
  cntC.dispatch('input');
  if (cntSnip() !== `count(${a.index})`) throw new Error('清空时间后应恢复成 count(动作)：' + cntSnip());
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== `count(${a.index})`) throw new Error('count(动作) 插入结果不对：' + a.conditionText);
  // 组合 3：max(e-cd(角色1),e-cd(角色2),…) > 数值
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFn('combo-max-ecd');
  const box6 = cfbox();
  const n6 = box6.querySelector('[data-cfp="n"]');
  if (!n6 || n6.children.length !== 9) throw new Error('组合 3 的项数应为 1~9，实际 ' + (n6 && n6.children.length));
  const ecd1 = box6.querySelector('[data-cfp="arg1"]');
  const ecd2 = box6.querySelector('[data-cfp="arg2"]');
  if (!ecd1 || !ecd2) throw new Error('组合 3 缺少逐项角色选择');
  if (!box6.querySelector('[data-cfp="cmp"]') || !box6.querySelector('[data-cfp="num"]')) throw new Error('组合 3 缺少共用的比较项');
  ecd1.value = '枫原万叶';
  ecd1.dispatch('change');
  const ecd2b = cfbox().querySelector('[data-cfp="arg2"]');
  ecd2b.value = '芙宁娜';
  ecd2b.dispatch('change');
  const num6 = cfbox().querySelector('[data-cfp="num"]');
  num6.value = '2';
  num6.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== 'max(e-cd(枫原万叶),e-cd(芙宁娜)) > 2') throw new Error('组合 3 插入结果不对：' + a.conditionText);
  // 括号运算符
  a.conditionText = '';
  g('renderActionsPanel')();
  const parenBtn = cfbox().querySelectorAll('[data-cfi]').find(x => x.getAttribute('data-cfi') === '()');
  if (!parenBtn) throw new Error('运算符里缺少「括号」');
  parenBtn.dispatch('click');
  if (a.conditionText !== '()') throw new Error('括号插入结果不对：' + a.conditionText);
  // 参数输入框旁的「表达式快捷输入」按钮应当已经移除
  if (cfbox().querySelector('[data-cfarg]')) throw new Error('「表达式快捷输入」按钮应已移除');
  return '比较 7 项 / 不小于扩展为 ! (a < b) / 动作下拉带角色筛选与搜索 / 组合 1、2 / 括号';
});

check('回归①：priority 数值在导入/读草稿时自动变成「优先于/次于某类动作」', () => {
  const asAction = (mps) => ({
    info: { name: 'p', author: '', preActions: [] },
    actions: [{ name: 'a1', character: '', action: 'wait(0.2)', index: 90001, condition: { expression: '' }, morePriorities: mps }],
  });
  const cases = [
    [10000, 'after', 0],       // 优先于开盾 = 次于战斗检查与标记 → 优先选“次于”
    [0, 'before', 0],
    [44000, 'after', 4],       // 优先于雷元素辅助 = 次于水元素辅助 → 优先选“次于”
    [90000, 'after', 8],
    [100000, 'after', 9],
  ];
  for (const [p, cmp, type] of cases) {
    const res = g('analyzeImport')(asAction([{ expression: 'low-hp', priority: p }]));
    g('applyImport')(res);
    const mp = g('state').strategy.actions[0].morePriorities[0];
    if (!mp.scope || mp.scope.type !== type || mp.cmp !== cmp) {
      throw new Error(`priority=${p} 应还原成 ${cmp} 类型${type}，实际 ${JSON.stringify({ scope: mp.scope, cmp: mp.cmp, manual: mp.manualPriority })}`);
    }
    if (mp.manualPriority) throw new Error(`priority=${p} 不应再是手工数值`);
  }
  // 还原不了的数值仍然保留原值
  const res2 = g('analyzeImport')(asAction([{ expression: 'low-hp', priority: 12345 }]));
  g('applyImport')(res2);
  const mp2 = g('state').strategy.actions[0].morePriorities[0];
  if (mp2.priority !== 12345) throw new Error('还原不了的数值应原样保留，实际 ' + mp2.priority);
  if (!g('importNeeds')(res2.problems).hasPriorityTail) throw new Error('尾数不为 0 的数值应提示需要修正');
  return cases.map(([p, c, t]) => `${p}→${c === 'after' ? '次于' : '优先于'}${t}`).join('，');
});

check('回归⑤：必要/排除队友支持重复角色与逐项与或，排除后组合语义正确', () => {
  const a = freshAction('万叶e', 4, 'e-ready');
  a.teammates.include = ['钟离', '钟离'];
  a.teammates.includeOps = ['or'];
  a.teammates.exclude = ['纳西妲', '芙宁娜'];
  a.teammates.excludeOps = [];              // 默认「或」：任一在场就排除 → !(X || Y)
  if (g('includeExprOf')(a.teammates) !== 'in-party(钟离) || in-party(钟离)') throw new Error('必要队友表达式不对：' + g('includeExprOf')(a.teammates));
  // 生成「整段加括号后取非」!(X || Y)：用户选的「与 / 或」原样出现在括号里，
  // 因此可以用「或」切分「角色组合」，靠运算优先级实现精准选择（BetterGI 里括号内先整体求值）
  if (g('excludeExprOf')(a.teammates) !== '!(in-party(纳西妲) || in-party(芙宁娜))') throw new Error('排除队友（或）表达式不对：' + g('excludeExprOf')(a.teammates));
  if (g('teammateExpr')(a, g('state').strategy.actions) !== '(in-party(钟离) || in-party(钟离)) && !(in-party(纳西妲) || in-party(芙宁娜))') throw new Error('排除队友（或）的队友条件片段不对：' + g('teammateExpr')(a, g('state').strategy.actions));
  a.teammates.excludeOps = ['and'];         // 「与」：两个同时在场才排除 → !(X && Y)
  if (g('excludeExprOf')(a.teammates) !== '!(in-party(纳西妲) && in-party(芙宁娜))') throw new Error('排除队友（与）表达式不对：' + g('excludeExprOf')(a.teammates));
  if (g('teammateExpr')(a, g('state').strategy.actions) !== '(in-party(钟离) || in-party(钟离)) && !(in-party(纳西妲) && in-party(芙宁娜))') throw new Error('排除队友（与）的队友条件片段不对：' + g('teammateExpr')(a, g('state').strategy.actions));
  // 排除队友写成「整段取非」的形状，与 analyzeImport 的拆分规则一一对应；
  // 取非之前是「用户所选的项 + 运算符」的纯 in-party 算式，导入时能原样还原
  const exText = g('excludeExprOf')(a.teammates);
  if (!/^!\(.*\)$/.test(exText)) throw new Error('排除队友应写成整段取非的 !( … ) 形状：' + exText);
  if (g('excludeGroupTextOf')(a.teammates) !== 'in-party(纳西妲) && in-party(芙宁娜)') throw new Error('排除队友取非之前的算式不对：' + g('excludeGroupTextOf')(a.teammates));

  // 界面上两个红标签允许同名角色，且排除也带逐项「与/或」下拉
  g('renderActionsPanel')();
  const tags = dom.document.querySelectorAll(`[data-act="team-remove"][data-id="${a.id}"][data-field="include"]`);
  if (tags.length !== 2) throw new Error('同名角色应能重复出现，实际 ' + tags.length);
  const exOps = dom.document.querySelectorAll(`select[data-field="excludeOp"][data-id="${a.id}"]`);
  if (!exOps.length) throw new Error('排除队友缺少逐项「与/或」下拉');
  // 只有一个排除角色时没有运算符下拉；清空的组合不产生表达式
  a.teammates.exclude = ['纳西妲'];
  a.teammates.excludeOps = [];
  if (g('excludeExprOf')(a.teammates) !== '!(in-party(纳西妲))') throw new Error('单项排除队友不对：' + g('excludeExprOf')(a.teammates));
  if (g('excludeChainText')({ items: [], ops: [] }) !== '') throw new Error('空组合应返回空字符串');
  a.teammates.exclude = ['纳西妲', '芙宁娜'];
  a.teammates.excludeOps = ['and'];
  // 删除第一个之后，运算符跟着对齐
  g('app').handlers['team-remove']({ getAttribute: (k) => ({ 'data-id': a.id, 'data-field': 'include', 'data-sub': '0', 'data-name': '钟离' })[k] }, {});
  if (a.teammates.include.length !== 1 || a.teammates.includeOps.length !== 0) throw new Error('删除重复角色后运算符没对齐');
  return '必要/排除都支持重复角色与逐项与或；排除用整体取非的 !( … )，运算符与所选一致';
});

check('回归④b：多张卡片的「添加其他触发条件」表单互不干扰', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a1 = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  const a2 = makeAction('枫原万叶', 5, { name: '万叶q', action: 'q,wait(0.1),ready' });
  g('state').ui.collapsed[a1.id] = false;
  g('state').ui.collapsed[a2.id] = false;
  g('state').ui.detailsOpen[a2.id + ':moreadd'] = true;
  g('renderActionsPanel')();
  const form2 = dom.document.querySelector(`[data-moreaddform="${a2.id}"]`);
  if (!form2) throw new Error('卡片里没有「添加其他触发条件」表单');
  const sel2 = form2.querySelector('[data-na="type"]');
  sel2.value = '5';
  form2.dispatch('change', { target: sel2 });
  const form1 = dom.document.querySelector(`[data-moreaddform="${a1.id}"]`);
  if (form1.querySelector('[data-na="type"]').value !== '') throw new Error('另一张卡片的表单被影响了（判定范围串到了别的动作上）');
  const btn = dom.document.querySelectorAll('[data-act="more-add2"]').find(b => b.getAttribute('data-id') === a2.id);
  g('app').handlers['more-add2'](btn, {});
  if (a1.morePriorities.length !== 0) throw new Error('条目加到了错误的动作上');
  if (a2.morePriorities.length !== 1 || a2.morePriorities[0].priority !== 60000) throw new Error('条目没有加到目标动作或 priority 不对：' + JSON.stringify(a2.morePriorities));
  if (g('state').ui.moreAddForm[a2.id].type !== '5') throw new Error('添加后表单的判定范围被重置');
  return `a1 0 条 / a2 ${a2.morePriorities.length} 条 priority=${a2.morePriorities[0].priority}`;
});

check('回归③c：旧版本格式的 expression（队友条件直接拼在条件里）也能拆回两部分', () => {
  // 旧版本写出来的是「(触发条件) && (必要队友 && !(排除队友)) && (!(自动排除))」这种形状。
  // 旧版的「整组取非」与用户手选的「排除队友」形状相同，这里按排除队友还原（语义完全一致）；
  // 旧版的「逐项取非」!in-party(…) 只可能是自动排除，按自动排除还原。
  const obj = {
    info: { name: '旧格式', author: '', preActions: [] },
    actions: [
      {
        name: '万叶e', character: '枫原万叶', action: 'e,wait(0.2)', index: 45111,
        condition: { expression: '(e-ready) && (in-party(枫原万叶) && !(in-party(钟离) || in-party(纳西妲))) && (!(in-party(玛薇卡)))' },
      },
      { name: '万叶a', character: '枫原万叶', action: 'attack', index: 45112, condition: { expression: '(true) && (in-party(玛薇卡))' } },
      { name: '万叶a2', character: '枫原万叶', action: 'attack', index: 45114, condition: { expression: '(true) && (in-party(茜特菈莉))' } },
      {
        name: '万叶q', character: '枫原万叶', action: 'q,wait(0.1),ready', index: 45113,
        condition: { expression: '(t < 10) && (in-party(芙宁娜) && !in-party(玛薇卡))' },
      },
      { name: '万叶q2', character: '枫原万叶', action: 'q,wait(0.2),ready', index: 45115, condition: { expression: '(true) && (in-party(希诺宁))' } },
      { name: '万叶q3', character: '枫原万叶', action: 'q,wait(0.3),ready', index: 45116, condition: { expression: '(true) && (in-party(玛拉妮))' } },
    ],
  };
  const res = g('analyzeImport')(obj);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  g('applyImport')(res);
  const a = g('state').strategy.actions.find(x => x.name === '万叶e');
  if (a.conditionText !== 'e-ready') throw new Error('触发条件没有正确拆回：' + JSON.stringify(a.conditionText));
  if (a.teammates.include.join(',') !== '枫原万叶') throw new Error('必要队友没有拆回：' + JSON.stringify(a.teammates));
  if (a.teammates.exclude.join(',') !== '钟离,纳西妲,玛薇卡') throw new Error('排除队友没有拆回：' + JSON.stringify(a.teammates));
  // 旧格式没有格式标记（true 占位），两种写法同形，一律按排除队友还原，绝不吞掉手选内容。
  // `!(A||B)` 反推回用户选的「与」（两个同时在场才排除），`!(C)` 是单项、跟在后面用「或」并列。
  if (a.teammates.excludeOps.join(',') !== 'or,and') throw new Error('排除队友的运算符没有拆回：' + JSON.stringify(a.teammates.excludeOps));
  if (a.teammates.autoExclude.length) throw new Error('旧版取非项不应被吞成自动排除：' + JSON.stringify(a.teammates.autoExclude));
  // 旧写法同样按排除队友还原（表达式语义不变）
  const q = g('state').strategy.actions.find(x => x.name === '万叶q');
  if (q.conditionText !== 't < 10') throw new Error('触发条件没有正确拆回：' + JSON.stringify(q.conditionText));
  if (q.teammates.include.join(',') !== '芙宁娜') throw new Error('必要队友没有拆回：' + JSON.stringify(q.teammates));
  if (q.teammates.exclude.join(',') !== '玛薇卡') throw new Error('旧版取非项应按排除队友还原：' + JSON.stringify(q.teammates));
  if (g('excludeExprOf')(a.teammates) !== '!(in-party(钟离) || in-party(纳西妲) && in-party(玛薇卡))') throw new Error('排除队友表达式不对：' + g('excludeExprOf')(a.teammates));
  return a.conditionText + ' ／ ' + g('teammateExpr')(a, g('state').strategy.actions);
});

check('回归③b：自动排除（勾选 + 「同一动作类型」）能被还原，且表达式再导出一致', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const e1 = makeAction('枫原万叶', 4, { name: '万叶e1', action: 'e' });
  const e2 = makeAction('枫原万叶', 4, { name: '万叶e2', action: 'e,wait(0.2)' });
  const e3 = makeAction('枫原万叶', 4, { name: '万叶e3', action: 'e,wait(0.5)' });
  const q1 = makeAction('枫原万叶', 5, { name: '万叶q', action: 'q,wait(0.1),ready' });
  for (const a of [e1, e2, e3, q1]) a.teammates.autoExcludeSameType = false;
  e2.teammates.include = ['钟离'];
  e3.teammates.include = ['玛薇卡', '希诺宁'];
  e3.teammates.includeOps = ['or'];
  q1.teammates.include = ['芙宁娜'];
  e1.conditionText = 'e-ready';
  e1.teammates.include = ['纳西妲'];
  e1.teammates.autoExcludeSameType = true;   // 同类动作 e2、e3 都会被自动排除
  const expr = g('buildExpression')(e1, g('state').strategy.actions);
  if (!expr.includes('!(in-party(钟离))')) throw new Error('自动排除没有写进表达式：' + expr);
  if (!expr.includes('!(in-party(玛薇卡) || in-party(希诺宁))')) throw new Error('多角色必要队友的自动排除没写对：' + expr);
  const res = g('analyzeImport')(g('buildJson')());
  g('applyImport')(res);
  const back = g('state').strategy.actions.find(a => a.name === '万叶e1');
  if (back.teammates.autoExclude.length !== 2) throw new Error('自动排除没有还原成勾选状态：' + JSON.stringify(back.teammates));
  if (!back.teammates.autoExcludeSameType) throw new Error('同类动作的必要队友都被勾上了，应还原勾选「自动排除同一动作类型」');
  if (g('buildExpression')(back, g('state').strategy.actions) !== expr) throw new Error('再导出的 expression 与原来不一致：\n  ' + expr + '\n  ' + g('buildExpression')(back, g('state').strategy.actions));
  // 同类动作里只有 1 个设了必要队友时区分不了勾没勾，还原成「不勾」并保留显式勾选项
  const only = makeAction('纳西妲', 4, { name: '草神e', action: 'e' });
  const only2 = makeAction('纳西妲', 4, { name: '草神e2', action: 'e,wait(0.2)' });
  only.teammates.autoExcludeSameType = false;
  only2.teammates.autoExcludeSameType = false;
  only.teammates.exclude = ['钟离'];
  only2.teammates.include = ['钟离'];
  const expr2 = g('buildExpression')(only, g('state').strategy.actions);
  const res2 = g('analyzeImport')(g('buildJson')());
  g('applyImport')(res2);
  const back2 = g('state').strategy.actions.find(a => a.name === '草神e');
  if (back2.teammates.exclude.join(',') !== '钟离') throw new Error('手动排除的队友应保留：' + JSON.stringify(back2.teammates.exclude));
  if (back2.teammates.autoExclude.length) throw new Error('没有标记的整组取非不应被吞成自动排除');
  if (g('buildExpression')(back2, g('state').strategy.actions) !== expr2) throw new Error('手动排除的表达式再导出不一致');
  return expr;
});

/* ================= 回归：本次改动的 7 个问题 ================= */

check('本次②：「添加其他触发条件」表单不再有输入框（先添加条目、再在条目里用快捷添加条件拼）', () => {
  const a = freshAction('万叶e', 4, '');
  g('state').ui.detailsOpen[a.id + ':moreadd'] = true;
  g('renderActionsPanel')();
  // 表单里既没有条件输入框，也没有「快捷添加条件」面板
  if (dom.document.querySelector(`textarea[data-cond-ref="morenew:${a.id}"]`)) throw new Error('表单里仍有条件输入框');
  if (dom.document.querySelector(`[data-cfbox="morenew:${a.id}"]`)) throw new Error('表单里仍有快捷添加条件面板');
  // 表单上那两句文案：提示「先点按钮加进列表」+ 按钮自称「先点这里」
  const pane = $('paneActions').innerHTML;
  if (!pane.includes('请先点下面的按钮把这条其他触发条件加进列表')) throw new Error('没有提示用户先点添加按钮再编辑触发条件');
  if (!pane.includes('添加其他触发条件（先点这里）')) throw new Error('添加按钮没有改成提醒先点它的文案');
  // 选范围 → 添加条目
  const form = dom.document.querySelector(`[data-moreaddform="${a.id}"]`);
  const typeSel = form.querySelector('[data-na="type"]');
  typeSel.value = '5';
  form.dispatch('change', { target: typeSel });
  const btn = dom.document.querySelectorAll('[data-act="more-add2"]').find(b => b.getAttribute('data-id') === a.id);
  g('app').handlers['more-add2'](btn, {});
  const mp = a.morePriorities[a.morePriorities.length - 1];
  if (!mp || mp.text !== '') throw new Error('新条目应当是空条件：' + JSON.stringify(a.morePriorities));
  if (mp.priority !== 60000) throw new Error('priority 应为次于爆发的 60000，实际 ' + mp.priority);
  // 判定范围的选择要保留（不能因为重建面板就被重置）
  const form2 = dom.document.querySelector(`[data-moreaddform="${a.id}"]`);
  if (form2.querySelector('[data-na="type"]').value !== '5') throw new Error('添加后判定范围被重置了');
  // 条目里的触发条件：手输 + 快捷添加条件混用，内容不会被清空
  const idx = a.morePriorities.length - 1;
  g('state').ui.detailsOpen[`${a.id}:more:${idx}`] = true;
  g('renderActionsPanel')();
  const sel = `textarea[data-cond-ref="more:${a.id}:${idx}"]`;
  const ta = dom.document.querySelector(sel);
  if (!ta) throw new Error('新条目里找不到触发条件输入框');
  ta.focus();
  ta.value = 'low-hp';
  ta.dispatch('input');                       // 真实浏览器里输入会冒泡到 document 的委托监听
  if (a.morePriorities[idx].text !== 'low-hp') throw new Error('手输内容没有写进模型：' + JSON.stringify(a.morePriorities[idx].text));
  const cfbox = () => dom.document.querySelector(`[data-cfbox="more:${a.id}:${idx}"]`);
  const andBtn = cfbox().querySelectorAll('[data-cfi]').find(x => x.getAttribute('data-cfi') === '&&');
  andBtn.dispatch('click');
  const ta2 = dom.document.querySelector(sel);
  if (!ta2) throw new Error('插入后找不到条件输入框');
  if (ta2.value !== 'low-hp &&') throw new Error('插入后输入框内容不对：' + JSON.stringify(ta2.value));
  if (a.morePriorities[idx].text !== 'low-hp &&') throw new Error('插入后模型内容不对：' + JSON.stringify(a.morePriorities[idx].text));
  // 再用快捷添加插入一个函数片段，手输的部分也要保留
  const box = cfbox();
  const fsel = box.querySelector('[data-cfp="fn"]');
  fsel.value = 'q-ready';
  fsel.dispatch('change');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  const ta3 = dom.document.querySelector(sel);
  if (ta3.value !== 'low-hp && q-ready') throw new Error('插入函数片段后输入框内容不对：' + JSON.stringify(ta3.value));
  if (a.morePriorities[idx].text !== 'low-hp && q-ready') throw new Error('插入函数片段后模型内容不对：' + JSON.stringify(a.morePriorities[idx].text));
  return a.morePriorities[idx].text;
});

check('本次③：手输修正其他触发条件后，条目里的报错红字一起消失', () => {
  const a = freshAction('万叶e', 4, 'e-ready');
  a.morePriorities = [{ id: 'mp1', text: 'since >', priority: 10000, cmp: 'after', scope: { type: 1, element: '', character: '' }, manualPriority: false }];
  g('state').ui.detailsOpen[a.id + ':more:0'] = true;
  g('renderActionsPanel')();
  const hintOf = () => dom.document.querySelector(`[data-morehint="${a.id}:0"]`);
  if (!hintOf()) throw new Error('找不到其他触发条件条目的提示行');
  if (!hintOf().innerHTML.includes('表达式在末尾意外结束')) throw new Error('报错时提示行里没有红字：' + hintOf().innerHTML);
  const mta = dom.document.querySelector(`textarea[data-cond-ref="more:${a.id}:0"]`);
  if (!mta) throw new Error('找不到其他触发条件的输入框');
  mta.focus();
  mta.value = 'since > 5';
  mta.dispatch('input');
  if (a.morePriorities[0].text !== 'since > 5') throw new Error('手输内容没有写进模型：' + a.morePriorities[0].text);
  if (hintOf().innerHTML.includes('表达式在末尾意外结束')) throw new Error('修正后提示行里仍残留旧报错：' + hintOf().innerHTML);
  if (!hintOf().innerHTML.trim()) throw new Error('修正后提示行应显示释义');
  return 'since > → 红字；since > 5 → ' + hintOf().textContent.slice(0, 20);
});

check('本次④⑤：快捷插入指令的「点按e技能」注释与「长按后松开按键」', () => {
  const a = freshAction('万叶e', 4, 'e-ready');
  const q = g('QUICK_COMMANDS');
  const eItem = q.find(x => x.label === '点按e技能');
  if (!eItem) throw new Error('找不到「点按e技能」词条');
  if (eItem.cn.includes('e,hold')) throw new Error('「点按e技能」注释里仍有过时的 e,hold 写法：' + eItem.cn);
  if (!eItem.cn.includes('e(hold)') || !eItem.cn.includes('e(wait)')) throw new Error('「点按e技能」注释没有改成 e(hold) / e(wait)：' + eItem.cn);
  const item = q.find(x => x.label === '长按后松开按键');
  if (!item) throw new Error('指令列表里没有「长按后松开按键」');
  if (item.tpl !== 'keydown({key}),wait({t}),keyup({key})') throw new Error('「长按后松开按键」的模板不对：' + item.tpl);
  const keys = item.params.map(p => p.key);
  const keyParam = item.params.find(p => p.key === 'key');
  const secParam = item.params.find(p => p.key === 't');
  if (!keyParam || keyParam.type !== 'vk') throw new Error('参数1 应该是可用按键图选择的按键');
  if (!secParam || secParam.type !== 'number') throw new Error('参数2 应该是持续按下的秒数（数值输入）');
  if (keys.filter(k => k === 'key').length !== 1) throw new Error('keydown 与 keyup 应共用同一个参数');
  // 真正插入一次：默认 VK_E + 0.5 秒
  a.action = '';
  $('paneActions').innerHTML = qcRender(a.id);
  g('bindQuickCommandPanels')();
  qcPick(a.id, '长按后松开按键');
  qcInsert(a.id, 'replace');
  if (a.action !== 'keydown(VK_E),wait(0.5),keyup(VK_E)') throw new Error('插入结果不对：' + JSON.stringify(a.action));
  return a.action;
});

check('本次⑥：keydown 没有对应 keyup 时给出警告', () => {
  const p1 = g('parseActionString')('keydown(e),attack');
  if (!p1.warnings.some(w => w.includes('keyup') && w.includes('E'))) throw new Error('缺少「按下了却没松开」的警告：' + JSON.stringify(p1.warnings));
  const p2 = g('parseActionString')('keydown(e),wait(0.5),keyup(e)');
  if (p2.warnings.length) throw new Error('成对的 keydown/keyup 不应报警：' + JSON.stringify(p2.warnings));
  // 按键名大小写 / VK_ 前缀不同也算同一个键
  const p3 = g('parseActionString')('keydown(VK_E),keyup(E)');
  if (p3.warnings.length) throw new Error('同一个按键的不同写法不应报警：' + JSON.stringify(p3.warnings));
  // 松开的是别的键仍要提醒
  const p4 = g('parseActionString')('keydown(q),keyup(e)');
  if (!p4.warnings.length) throw new Error('松开了别的按键时应该提醒');
  // 两个键都按下了、只松开一个 → 只提醒没松开的那个
  const p5 = g('parseActionString')('keydown(q),keydown(e),keyup(e)');
  if (p5.warnings.length !== 1 || !p5.warnings[0].includes('Q')) throw new Error('应只提醒没松开的 Q：' + JSON.stringify(p5.warnings));
  // 动作卡片里的报错条也要显示这条警告
  const a = freshAction('万叶e', 4, 'e-ready');
  a.action = 'keydown(e),attack';
  g('state').lastIssues = g('validateStrategy')();
  g('renderActionsPanel')();
  const box = dom.document.querySelector(`[data-cardissues="${a.id}"]`);
  if (!box || !box.innerHTML.includes('keyup')) throw new Error('动作卡片里没有显示 keydown 的警告');
  return 'keydown(e),attack → 警告；成对写法 → 无警告';
});

check('本次⑦：描述一键填写的内容已更新', () => {
  g('setTab')('info');
  g('app').handlers['desc-template']();
  const d = g('state').strategy.info.description;
  for (const kw of ['请注意！！！', 'BGI配队逻辑', '地图追踪行走配置', '扫描掉落物光柱', '聚集材料动作', '二次拾取', '游泳检测：开启', '万叶拾取队伍名']) {
    if (!d.includes(kw)) throw new Error('一键填写的描述里缺少「' + kw + '」');
  }
  if (d.includes('自动拾取掉落物')) throw new Error('描述里仍有旧版的「自动拾取掉落物」');
  const area = dom.document.querySelector('textarea[data-kind="info"][data-field="description"]');
  if (!area || !area.value.includes('请注意！！！')) throw new Error('描述输入框没有跟着刷新');
  return d.length + ' 字符';
});

check('本次①：带自动排除的队友条件能正确拆回并再导出一致（含恒真标记 !(false)）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const e1 = makeAction('枫原万叶', 4, { name: '万叶e1', action: 'e' });
  const e2 = makeAction('枫原万叶', 4, { name: '万叶e2', action: 'e,wait(0.2)' });
  const q1 = makeAction('枫原万叶', 5, { name: '万叶q', action: 'q,wait(0.1),ready' });
  for (const a of [e1, e2, q1]) a.teammates.autoExcludeSameType = false;
  q1.teammates.include = ['芙宁娜'];
  e2.teammates.include = ['玛薇卡', '茜特菈莉'];
  e2.teammates.includeOps = ['and'];
  e1.conditionText = 'low-hp';
  e1.teammates.include = ['纳西妲', '芙宁娜'];
  e1.teammates.includeOps = ['or'];
  e1.teammates.exclude = ['钟离'];
  e1.teammates.excludeOps = [];
  e1.teammates.autoExclude = [q1.id, e2.id]; // 自动排除的必要队友分别是 1 人与 2 人
  const expr = g('buildExpression')(e1, g('state').strategy.actions);
  if (expr !== '(low-hp) && ((in-party(纳西妲) || in-party(芙宁娜)) && !(in-party(钟离)) && (true) && (!(in-party(芙宁娜)) && !(in-party(玛薇卡) && in-party(茜特菈莉))))') {
    throw new Error('带自动排除的 expression 不对：' + expr);
  }
  const res = g('analyzeImport')(g('buildJson')());
  g('applyImport')(res);
  const back = g('state').strategy.actions.find(x => x.name === '万叶e1');
  if (back.conditionText !== 'low-hp') throw new Error('触发条件没有拆回：' + JSON.stringify(back.conditionText));
  if (back.teammates.include.join(',') !== '纳西妲,芙宁娜') throw new Error('必要队友没有拆回：' + JSON.stringify(back.teammates.include));
  if (back.teammates.includeOps.join(',') !== 'or') throw new Error('必要队友的运算符没有拆回：' + JSON.stringify(back.teammates.includeOps));
  if (back.teammates.exclude.join(',') !== '钟离') throw new Error('排除队友没有拆回：' + JSON.stringify(back.teammates.exclude));
  if (back.teammates.autoExclude.length !== 2) throw new Error('自动排除没有拆回：' + JSON.stringify(back.teammates));
  const autoNames = back.teammates.autoExclude.map(id => g('state').strategy.actions.find(x => x.id === id).name).sort();
  if (autoNames.join(',') !== '万叶e2,万叶q') throw new Error('自动排除没有拆回：' + JSON.stringify(autoNames));
  if (g('buildExpression')(back, g('state').strategy.actions) !== expr) throw new Error('再导出的 expression 与原来不一致：\n  ' + expr + '\n  ' + g('buildExpression')(back, g('state').strategy.actions));
  // 没有排除队友时用 !(false) 占位（恒真，不影响条件语义），它同时是「新格式」的标记
  back.teammates.exclude = [];
  back.teammates.excludeOps = [];
  const expr2 = g('buildExpression')(back, g('state').strategy.actions);
  if (!expr2.includes('&& !(false) && (true) &&')) throw new Error('没有排除队友时应写 !(false) 占位：' + expr2);
  const res2 = g('analyzeImport')(g('buildJson')());
  g('applyImport')(res2);
  const back2 = g('state').strategy.actions.find(x => x.name === '万叶e1');
  if (back2.teammates.exclude.length) throw new Error('!(false) 不应被拆成排除队友：' + JSON.stringify(back2.teammates.exclude));
  if (back2.teammates.autoExclude.length !== 2) throw new Error('自动排除没有被拆回：' + JSON.stringify(back2.teammates));
  if (g('buildExpression')(back2, g('state').strategy.actions) !== expr2) throw new Error('!(false) 形式的再导出一致性失败');
  // 手选的「排除队友」表达式恰好等于另一个动作的必要队友时，导入只会把它还原成那个动作的
  // 「自动排除」勾选：表达式与语义完全相同，界面上的表现是勾选而不是手写排除。
  e1.teammates.exclude = ['玛薇卡', '茜特菈莉'];
  e1.teammates.excludeOps = ['and'];
  const expr3 = g('buildExpression')(e1, g('state').strategy.actions);
  const res3 = g('analyzeImport')(g('buildJson')());
  g('applyImport')(res3);
  const back3 = g('state').strategy.actions.find(x => x.name === '万叶e1');
  if (back3.teammates.exclude.length) throw new Error('与动作必要队友相同的排除队友应还原成自动排除勾选：' + JSON.stringify(back3.teammates.exclude));
  if (back3.teammates.autoExclude.length !== 2) throw new Error('自动排除没有被拆回：' + JSON.stringify(back3.teammates));
  // 两种写法只是自动排除项的先后顺序不同（导出时自动排除总排在手选排除之后），语义完全等价
  for (const kw of ['in-party(纳西妲) || in-party(芙宁娜)', '!(in-party(玛薇卡) && in-party(茜特菈莉))', '!(in-party(芙宁娜))']) {
    if (!g('buildExpression')(back3, g('state').strategy.actions).includes(kw)) throw new Error('等价写法再导出缺少片段 ' + kw);
  }
  return expr.length + ' 字符';
});

/* ================= 本次「队友条件表达式组成 / 拆分」改动 ================= */

check('本次⑧：队友条件三种结构的表达式形态与作用域', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const mk = (name, type, opts) => makeAction('枫原万叶', type, Object.assign({ name, action: 'e' }, opts));
  const cur = () => g('state').strategy.actions;
  // a) 只有必要队友
  const a1 = mk('叶a', 4);
  a1.conditionText = 'e-ready';
  a1.teammates.include = ['钟离', '纳西妲'];
  a1.teammates.includeOps = ['or'];
  if (g('buildExpression')(a1, cur()) !== '(e-ready) && (in-party(钟离) || in-party(纳西妲))') throw new Error('结构 a) 不对：' + g('buildExpression')(a1, cur()));
  // b) 排除队友（或）：用户选的「或」原样出现在括号里，整段加括号后取非
  const a2 = mk('叶b', 4);
  a2.teammates.autoExcludeSameType = false;   // 本用例只看「排除队友」这一段
  a2.conditionText = 'e-ready';
  a2.teammates.exclude = ['纳西妲', '芙宁娜'];
  a2.teammates.excludeOps = [];
  if (g('excludeGroupTextOf')(a2.teammates) !== 'in-party(纳西妲) || in-party(芙宁娜)') throw new Error('排除队友取非之前的算式不对：' + g('excludeGroupTextOf')(a2.teammates));
  if (g('buildExpression')(a2, cur()) !== '(e-ready) && (!(in-party(纳西妲) || in-party(芙宁娜)))') throw new Error('结构 b) 不对：' + g('buildExpression')(a2, cur()));
  // b) 排除队友（与）
  a2.teammates.excludeOps = ['and'];
  if (g('buildExpression')(a2, cur()) !== '(e-ready) && (!(in-party(纳西妲) && in-party(芙宁娜)))') throw new Error('结构 b)「与」不对：' + g('buildExpression')(a2, cur()));
  // b) 必要 + 排除
  a2.teammates.include = ['钟离'];
  a2.teammates.includeOps = [];
  if (g('buildExpression')(a2, cur()) !== '(e-ready) && ((in-party(钟离)) && !(in-party(纳西妲) && in-party(芙宁娜)))') throw new Error('结构 b) 必要+排除不对：' + g('buildExpression')(a2, cur()));
  // c) 自动排除：必要队友为空时用 (true) 占位、排除队友为空时用 !(false) 标记
  const other = makeAction('枫原万叶', 5, { name: '叶q', action: 'q,wait(0.1),ready' });
  other.teammates.include = ['玛薇卡', '希诺宁'];
  other.teammates.includeOps = ['or'];
  const a3 = mk('叶c', 4);
  a3.teammates.autoExcludeSameType = false;
  a3.conditionText = 'e-ready';
  a3.teammates.autoExclude = [other.id];
  const e3 = g('buildExpression')(a3, cur());
  if (e3 !== '(e-ready) && ((true) && !(false) && (true) && (!(in-party(玛薇卡) || in-party(希诺宁))))') throw new Error('结构 c) 不对：' + e3);
  // 三部分都选上
  a3.teammates.include = ['钟离'];
  a3.teammates.exclude = ['纳西妲'];
  const e4 = g('buildExpression')(a3, cur());
  if (e4 !== '(e-ready) && ((in-party(钟离)) && !(in-party(纳西妲)) && (true) && (!(in-party(玛薇卡) || in-party(希诺宁))))') throw new Error('结构 c) 三部分不对：' + e4);
  return e4;
});

check('本次⑨：队友条件「保存 → 导入」完整往返（三种结构 + 触发条件 + 其他触发条件）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const mk = (name, type, opts) => makeAction('枫原万叶', type, Object.assign({ name, action: 'e' }, opts));
  const other = makeAction('枫原万叶', 5, { name: '叶q', action: 'q,wait(0.1),ready' });
  other.teammates.include = ['玛薇卡', '希诺宁'];
  other.teammates.includeOps = ['or'];
  const cases = [
    ['结构a', { include: ['钟离', '纳西妲'], includeOps: ['or'] }],
    ['结构b或', { exclude: ['纳西妲', '芙宁娜'], excludeOps: [] }],
    ['结构b与', { include: ['钟离'], includeOps: [], exclude: ['纳西妲', '芙宁娜'], excludeOps: ['and'] }],
    ['结构c', { include: ['钟离', '纳西妲'], includeOps: ['and'], exclude: ['芙宁娜'], excludeOps: [], auto: true }],
    ['结构c空必要', { exclude: [], auto: true }],
  ];
  const out = [];
  for (const [label, cfg] of cases) {
    g('state').strategy.actions = [other];
    const a = mk('叶' + label, 4);
    a.teammates.autoExcludeSameType = false;   // 本用例只验证「自动排除」勾选项的往返
    a.conditionText = 'low-hp || q-ready';
    a.teammates.include = cfg.include || [];
    a.teammates.includeOps = cfg.includeOps || [];
    a.teammates.exclude = cfg.exclude || [];
    a.teammates.excludeOps = cfg.excludeOps || [];
    a.teammates.autoExclude = cfg.auto ? [other.id] : [];
    a.morePriorities = [{ id: 'm1', text: 't < 10', priority: 60000, cmp: 'after', scope: { type: 6, element: '', character: '' }, manualPriority: false }];
    const before = {
      cond: g('buildExpression')(a, g('state').strategy.actions),
      more: g('buildMorePriorities')(a, g('state').strategy.actions)[0].expression,
    };
    const res = g('analyzeImport')(g('buildJson')());
    if (res.fatal.length) throw new Error(label + ' 导入失败：' + res.fatal.join('；'));
    g('applyImport')(res);
    const back = g('state').strategy.actions.find(x => x.name === a.name);
    if (back.conditionText !== 'low-hp || q-ready') throw new Error(label + ' 触发条件没有还原：' + JSON.stringify(back.conditionText));
    if (back.morePriorities[0].text !== 't < 10') throw new Error(label + ' 其他触发条件没有还原：' + JSON.stringify(back.morePriorities[0].text));
    // 运算符用「规范化比较」：运算符数组为空表示全用默认「或」，与显式写出的 or 等价
    const normOps = (list, n) => {
      const out = [];
      for (let i = 0; i < Math.max(0, n - 1); i++) out.push(list && list[i] === 'and' ? 'and' : 'or');
      return out.join(',');
    };
    if (back.teammates.include.join(',') !== a.teammates.include.join(',')) throw new Error(label + ' 必要队友没有还原：' + JSON.stringify(back.teammates.include));
    if (normOps(back.teammates.includeOps, back.teammates.include.length) !== normOps(a.teammates.includeOps, a.teammates.include.length)) throw new Error(label + ' 必要队友运算符没有还原：' + JSON.stringify(back.teammates.includeOps));
    if (back.teammates.exclude.join(',') !== a.teammates.exclude.join(',')) throw new Error(label + ' 排除队友没有还原：' + JSON.stringify(back.teammates.exclude) + ' 期望 ' + JSON.stringify(a.teammates.exclude) + ' expr=' + before.cond);
    if (normOps(back.teammates.excludeOps, back.teammates.exclude.length) !== normOps(a.teammates.excludeOps, a.teammates.exclude.length)) throw new Error(label + ' 排除队友运算符没有还原：' + JSON.stringify(back.teammates.excludeOps));
    if ((back.teammates.autoExclude.length > 0) !== !!cfg.auto) throw new Error(label + ' 自动排除勾选没有还原：' + JSON.stringify(back.teammates.autoExclude));
    const after = {
      cond: g('buildExpression')(back, g('state').strategy.actions),
      more: g('buildMorePriorities')(back, g('state').strategy.actions)[0].expression,
    };
    if (after.cond !== before.cond || after.more !== before.more) {
      throw new Error(label + ' 再导出的 expression 不一致：\n  ' + before.cond + '\n  ' + after.cond);
    }
    out.push(label + '→' + after.cond);
  }
  return out.join(' ； ');
});

check('本次⑩：释义里入参为动作的函数按动作名显示，并带 index 与动作指令的悬停提示', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e,wait(0.2)' });
  const b = makeAction('枫原万叶', 5, { name: '万叶q', action: 'q,wait(0.1),ready' });
  const ctxX = g('condExplainCtx')(a.id);
  const html = g('condExplain')(g('condParse')(`since(${b.index}) < 3 && count(${a.index},0,10) > 2 && since(99999) > 1`, g('allActionNames')(g('state').strategy.actions)).ast, ctxX);
  if (!html.includes('动作「万叶q」')) throw new Error('入参为动作时应显示动作名：' + html);
  if (!html.includes('（本动作）')) throw new Error('引用自身时应显示「本动作」：' + html);
  if (!html.includes('index=' + b.index) || !html.includes('q,wait(0.1),ready')) throw new Error('悬停提示里应含 index 与动作指令：' + html);
  if (!html.includes('index=99999')) throw new Error('找不到对应动作时应退回 index 文本：' + html);
  // 不传上下文时是纯文本（给不支持 HTML 的地方用）
  const plain = g('condExplain')(g('condParse')(`since(${b.index}) < 3`, []).ast);
  if (!plain.includes('index=' + b.index) || plain.includes('<span')) throw new Error('无上下文时应是纯文本：' + plain);
  // 「若本动作是通用动作……」这类补充说明已从释义里删掉
  for (const e of ['q-ready', 'e-ready', 'e-cd', 'onfield']) {
    const t = g('condExplain')(g('condParse')(e, []).ast, ctxX);
    if (t.includes('通用动作')) throw new Error(`释义 ${e} 里仍保留「通用动作」说明：` + t);
  }
  return html.replace(/<[^>]+>/g, '').slice(0, 40) + '…';
});

check('本次⑪：动作卡片里条件释义中的动作名带悬停提示（渲染不报错且含 aref）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e,wait(0.2)' });
  const b = makeAction('枫原万叶', 5, { name: '万叶q', action: 'q,wait(0.1),ready' });
  a.conditionText = `since(${b.index}) < 3`;
  a.morePriorities = [{ id: 'm1', text: `count(${a.index}) > 1`, priority: 60000, cmp: 'after', scope: { type: 6, element: '', character: '' }, manualPriority: false }];
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':more:0'] = true;
  g('renderActionsPanel')();
  const mainPrev = dom.document.querySelector(`#condPreview-cond-${a.id}-`);
  if (!mainPrev) throw new Error('找不到主条件的释义区');
  if (!mainPrev.innerHTML.includes('aref') || !mainPrev.innerHTML.includes('万叶q')) throw new Error('主条件释义里没有动作名悬停提示：' + mainPrev.innerHTML.slice(0, 200));
  const hint = dom.document.querySelector(`[data-morehint="${a.id}:0"]`);
  if (!hint || !hint.innerHTML.includes('（本动作）')) throw new Error('其他触发条件释义里没有把自身显示成「本动作」：' + (hint && hint.innerHTML));
  return '主条件与其他触发条件释义都已带动作名';
});

check('本次⑫：手写的「整段取非」排除队友（!(甲 && 乙) / !(甲 || 乙)）也能拆回角色组合', () => {
  const obj = {
    info: { name: '新格式', author: '', preActions: [] },
    actions: [
      { name: '叶a', character: '枫原万叶', action: 'e', index: 45111, condition: { expression: '(e-ready) && (in-party(纳西妲))' } },
      { name: '叶b', character: '枫原万叶', action: 'attack', index: 45112, condition: { expression: '(true) && (!(in-party(玛薇卡) && in-party(茜特菈莉)))' } },
      // 必要队友为空、排除队友也为空、只勾自动排除：队友条件里只有占位与自动排除项
      { name: '叶c', character: '枫原万叶', action: 'attack', index: 45113, condition: { expression: '(true) && ((true) && !(false) && (true) && (!(in-party(纳西妲))))' } },
      // 必要队友 + 排除队友 + 自动排除（结构 c）：自动排除项来自「钟离」这个必要队友
      { name: '叶d', character: '枫原万叶', action: 'charge(1)', index: 45114, condition: { expression: '(t < 10) && ((in-party(玛薇卡)) && !(in-party(玛拉妮)) && (true) && (!(in-party(钟离))))' } },
      { name: '叶e', character: '枫原万叶', action: 'e,wait(0.2)', index: 45115, condition: { expression: '(true) && (in-party(玛薇卡) && in-party(茜特菈莉))' } },
      { name: '叶f', character: '枫原万叶', action: 'e,wait(0.5)', index: 45116, condition: { expression: '(true) && (in-party(钟离))' } },
      // 手写的「或」组合整段取非
      { name: '叶g', character: '枫原万叶', action: 'e,wait(0.8)', index: 45117, condition: { expression: '(true) && (!(in-party(芙宁娜) || in-party(希诺宁)))' } },
    ],
  };
  const res = g('analyzeImport')(obj);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  g('applyImport')(res);
  const get = (n) => g('state').strategy.actions.find(a => a.name === n);
  const a = get('叶a');
  if (a.conditionText !== 'e-ready') throw new Error('叶a 触发条件不对：' + a.conditionText);
  if (a.teammates.include.join(',') !== '纳西妲') throw new Error('叶a 必要队友不对：' + JSON.stringify(a.teammates));
  const b = get('叶b');
  if (b.teammates.exclude.join(',') !== '玛薇卡,茜特菈莉' || b.teammates.excludeOps.join(',') !== 'and') throw new Error('叶b「与」排除队友不对：' + JSON.stringify(b.teammates));
  if (g('excludeExprOf')(b.teammates) !== '!(in-party(玛薇卡) && in-party(茜特菈莉))') throw new Error('叶b 排除队友表达式不对：' + g('excludeExprOf')(b.teammates));
  const c = get('叶c');
  if (c.teammates.exclude.length || !c.teammates.autoExclude.length) throw new Error('叶c 应只还原自动排除：' + JSON.stringify(c.teammates));
  if (g('buildExpression')(c, g('state').strategy.actions) !== obj.actions[2].condition.expression) throw new Error('叶c 再导出不一致：' + g('buildExpression')(c, g('state').strategy.actions));
  const d = get('叶d');
  if (d.conditionText !== 't < 10') throw new Error('叶d 触发条件不对：' + d.conditionText);
  if (d.teammates.include.join(',') !== '玛薇卡') throw new Error('叶d 必要队友不对：' + JSON.stringify(d.teammates));
  if (d.teammates.exclude.join(',') !== '玛拉妮') throw new Error('叶d 排除队友不对：' + JSON.stringify(d.teammates));
  const dAuto = d.teammates.autoExclude.map(id => g('state').strategy.actions.find(x => x.id === id).name);
  if (dAuto.join(',') !== '叶f') throw new Error('叶d 自动排除应还原成叶f：' + JSON.stringify(dAuto));
  // 排除队友（或）的手写形式
  const e = g('state').strategy.actions.find(x => x.name === '叶e');
  if (e.teammates.include.join(',') !== '玛薇卡,茜特菈莉') throw new Error('叶e 必要队友不对：' + JSON.stringify(e.teammates));
  const f = g('state').strategy.actions.find(x => x.name === '叶f');
  if (f.teammates.include.join(',') !== '钟离') throw new Error('叶f 必要队友不对：' + JSON.stringify(f.teammates));
  // 手工把「或」写成整段取非的排除队友也应能拆回同一组角色
  const gAct = g('state').strategy.actions.find(x => x.name === '叶g');
  if (gAct.teammates.exclude.join(',') !== '芙宁娜,希诺宁' || gAct.teammates.excludeOps.join(',') !== 'or') throw new Error('叶g 排除队友不对：' + JSON.stringify(gAct.teammates));
  if (g('excludeExprOf')(gAct.teammates) !== '!(in-party(芙宁娜) || in-party(希诺宁))') throw new Error('叶g 再导出表达式不对：' + g('excludeExprOf')(gAct.teammates));
  return '叶a~叶g 七种写法全部拆回';
});

/* ---------------- 本次 1~4：version / tags / 草稿归档 / 延迟保存 ---------------- */

check('本次①：信息页有「版本」输入框，位置在「作者」下面、「描述」上面', () => {
  g('state').ui.tab = 'info';
  g('renderInfoPanel')();
  const html = $('paneInfo').innerHTML;
  const iAuthor = html.indexOf('data-field="author"');
  const iVersion = html.indexOf('data-field="version"');
  const iDesc = html.indexOf('data-field="description"');
  if (iAuthor < 0 || iVersion < 0 || iDesc < 0) throw new Error('缺少 作者 / 版本 / 描述 输入框');
  if (!(iAuthor < iVersion && iVersion < iDesc)) throw new Error('「版本」应在「作者」下面、「描述」上面：' + [iAuthor, iVersion, iDesc].join(','));
  return '作者 → 版本 → 描述';
});

check('本次①：导出 info 的 version 位置正确，空版本省略', () => {
  g('state').strategy.info = { name: 'N', author: 'A', version: '', description: 'D', config: {}, preActions: [] };
  const empty = g('buildJson')();
  if ('version' in empty.info) throw new Error('空版本不应写出 version');
  if (Object.keys(empty.info).join(',') !== 'name,author,description,config,preActions') throw new Error('字段顺序不对：' + Object.keys(empty.info).join(','));
  g('state').strategy.info.version = 'v9';
  const withV = g('buildJson')();
  if (Object.keys(withV.info).join(',') !== 'name,author,version,description,config,preActions') throw new Error('有版本时字段顺序不对：' + Object.keys(withV.info).join(','));
  const back = g('analyzeImport')(withV);
  if (back.info.version !== 'v9') throw new Error('回读版本丢失');
  g('state').strategy.info.version = '';
  return Object.keys(withV.info).join('>');
});

check('本次④：动作卡片有「注释」区块，位于「其他触发条件」下面且默认收起', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const a = makeAction('', 9, { name: '注释测试', action: 'wait(0.2)' });
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const dets = dom.document.querySelectorAll('details[data-details]').filter(d => d.getAttribute('data-details') === a.id + ':tags');
  if (!dets.length) throw new Error('缺少 data-details=' + a.id + ':tags 的区块');
  if (dets[0].hasAttribute('open')) throw new Error('「注释」默认应收起');
  const html = $('paneActions').innerHTML;
  if (!(html.indexOf('其他触发条件') < html.indexOf('<summary>注释'))) throw new Error('「注释」应在「其他触发条件」下面');
  // 输入注释 -> 写进 tags，导出时位置在 index 下面、morePriorities 上面
  const ta = dom.document.querySelector('textarea[data-kind="act"][data-field="tags"]');
  if (!ta) throw new Error('找不到注释输入框');
  ta.value = '这是注释';
  g('onFieldChange')(ta, true);
  if (a.tags !== '这是注释') throw new Error('注释没有写进 tags：' + JSON.stringify(a.tags));
  a.morePriorities = [{ id: 'mpz', text: 't<5', priority: 100000, cmp: 'after', scope: { type: 9, element: '', character: '' } }];
  const e = g('buildJson')().actions.find(x => x.index === a.index);
  if (Object.keys(e).join(',') !== 'name,character,action,condition,ensureCast,index,tags,morePriorities') throw new Error('tags 位置不对：' + Object.keys(e).join(','));
  a.tags = '';
  const e2 = g('buildJson')().actions.find(x => x.index === a.index);
  if ('tags' in e2) throw new Error('空注释不应写 tags');
  return '默认收起 / 写在 index 下面（' + ta.value + '）';
});

check('本次③：改「策略名称 / 版本」不立刻写草稿，光标进入别的输入框 / 点别的按钮才写；改别的内容立刻写', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  const a = makeAction('', 9, { name: '草稿测试', action: 'wait(0.2)' });
  g('state').strategy.info = { name: '', author: '', version: '', description: '', config: {}, preActions: [] };
  g('state').ui.tab = 'info';
  g('renderInfoPanel')();
  const nameEl = dom.document.querySelector('input[data-kind="info"][data-field="name"]');
  const verEl = dom.document.querySelector('input[data-kind="info"][data-field="version"]');
  if (!nameEl || !verEl) throw new Error('找不到 策略名称 / 版本 输入框');
  const drafts = () => JSON.parse(dom.localStorage.getItem('bgi_strategy_editor_drafts_v1') || '{}');
  const focusOther = () => {
    const ta = dom.document.querySelector('textarea[data-kind="info"][data-field="description"]');
    if (!ta) throw new Error('找不到描述输入框');
    ta.dispatch('focusin', { target: ta });
  };

  // 只改名称：不落盘（不出现改到一半的草稿）
  nameEl.value = '半截名';
  g('onFieldChange')(nameEl, true);
  if (g('hasPendingInfoEdit')() !== true) throw new Error('应标记为待保存');
  if (Object.keys(drafts()).length) throw new Error('还没改完就不该写草稿：' + Object.keys(drafts()).join(','));
  // 继续改版本：仍然是待保存
  verEl.value = 'v1';
  g('onFieldChange')(verEl, true);
  if (Object.keys(drafts()).length) throw new Error('连续修改期间不该写草稿');
  // 光标进入别的输入框（描述）
  focusOther();
  const k1 = g('draftKey')();
  if (!drafts()[k1]) throw new Error('光标进入别的输入框后应写入草稿，实际：' + Object.keys(drafts()).join(','));
  if (!k1.includes('半截名')) throw new Error('草稿键应含策略名称：' + k1);
  if (g('hasPendingInfoEdit')() !== false) throw new Error('落盘后应清除待保存标记');
  const count1 = Object.keys(drafts()).length;
  // 改别的内容（动作名）→ 立刻保存，且不会留下旧的半截草稿
  a.name = '草稿测试b';
  g('markDirty')(false);
  g('saveDraftNow')();
  if (Object.keys(drafts()).length !== count1) throw new Error('同名同版本不应重复归档：' + Object.keys(drafts()).join(','));
  // 只改名称、不改版本 → 又是另一份草稿（这次靠「点击别的按钮」判定改完）
  nameEl.value = '另一份';
  g('onFieldChange')(nameEl, true);
  g('onFieldChange')(nameEl, false);   // change 事件（组字结束的补发也会走这条）同样不能落盘
  if (Object.keys(drafts()).length !== count1) throw new Error('change 事件不该让半截名称落盘：' + Object.keys(drafts()).join(','));
  const btn = dom.document.querySelector('button[data-act="desc-clear"]');
  if (!btn) throw new Error('找不到「清空描述」按钮');
  dom.document.dispatch('click', { target: btn, preventDefault() { }, stopPropagation() { } });
  if (Object.keys(drafts()).length !== count1 + 1) throw new Error('点击别的按钮后应归档成新草稿：' + Object.keys(drafts()).join(','));
  // 切页也算“改完了”（兜底路径）
  nameEl.value = '第三份';
  g('onFieldChange')(nameEl, true);
  g('setTab')('preview');
  if (!drafts()[g('draftKey')()]) throw new Error('切页后应把「策略名称 / 版本」落盘：' + Object.keys(drafts()).join(','));
  g('setTab')('info');
  dom.localStorage.clear();
  g('state').strategy.info = { name: '', author: '', version: '', description: '', config: {}, preActions: [] };
  return `${k1}；再改名称 / 点按钮 / 切页 → 均可落盘（已清空）`;
});

check('本次③b：中文输入法组字期间（含组字结束）不会把没输完的名称写进草稿', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  makeAction('', 9, { name: '人名法测试', action: 'wait(0.2)' });
  g('state').strategy.info = { name: '', author: '', version: '', description: '', config: {}, preActions: [] };
  g('state').ui.tab = 'info';
  g('renderInfoPanel')();
  const nameEl = dom.document.querySelector('input[data-kind="info"][data-field="name"]');
  const drafts = () => JSON.parse(dom.localStorage.getItem('bgi_strategy_editor_drafts_v1') || '{}');
  nameEl.focus();
  const ev = (type, extra) => nameEl.dispatch(type, Object.assign({ target: nameEl, preventDefault() { }, stopPropagation() { } }, extra || {}));
  // 组字开始 → 候选字变化（input）→ 选中第一个字，组字结束
  ev('compositionstart');
  nameEl.value = '策略';
  ev('input');
  ev('compositionend');
  if (Object.keys(drafts()).length) throw new Error('组字结束（只是输完一个字）不该写草稿：' + Object.keys(drafts()).join(','));
  if (g('hasPendingInfoEdit')() !== true) throw new Error('组字结束后应仍处于「待保存」状态');
  // 继续输下一个字，中间隔了很久（真实的 600ms 定时器早已到期）
  ev('compositionstart');
  nameEl.value = '策略名';
  ev('input');
  ev('compositionend');
  if (Object.keys(drafts()).length) throw new Error('继续组字期间不该写草稿：' + Object.keys(drafts()).join(','));
  // 真正的“改完了”：把光标移到别的输入框
  const ta = dom.document.querySelector('textarea[data-kind="info"][data-field="description"]');
  ta.dispatch('focusin', { target: ta });
  const k = g('draftKey')();
  if (!drafts()[k]) throw new Error('光标进入别的输入框后应落盘：' + Object.keys(drafts()).join(','));
  if (!k.includes('策略名')) throw new Error('落盘的应是输完的名称：' + k);
  dom.localStorage.clear();
  g('state').strategy.info = { name: '', author: '', version: '', description: '', config: {}, preActions: [] };
  return '组字期间与组字结束都不落盘，只有移到别的输入框才落盘';
});

check('本次⑤：预览页「动作触发条件」列保留原文，动作入参带 index + 动作名悬停提示', () => {
  g('state').strategy.actions = [];
  const a1 = makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  const a2 = makeAction('', 8, { name: '普攻', action: 'attack' });
  a2.conditionText = `(low-hp || since(${a1.index})<3) && count(等待,0,t())>1 && last-exec(5,true,普攻) && q-ready`;
  g('renderPreviewPanel')();
  const html = $('panePreview').innerHTML;
  const titles = (html.match(/<span class="aref" title="[^"]*"/g) || []).map(x => x.match(/title="([^"]*)"/)[1]);
  if (titles.length !== 3) throw new Error('应只给 3 个动作入参加提示，实际 ' + titles.length + '：' + JSON.stringify(titles));
  if (!titles[0].includes('index=' + a1.index) || !titles[0].includes('动作名：等待')) throw new Error('since 的提示不对：' + titles[0]);
  if (!titles.some(x => x.includes('动作名：普攻'))) throw new Error('last-exec 的提示不对：' + JSON.stringify(titles));
  // 正文仍是原始 expression
  const plain = html.replace(/<span class="aref" title="[^"]*">/g, '').replace(/<\/span>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  if (!plain.includes(`since(${a1.index})<3`)) throw new Error('原文被改动：' + plain.slice(plain.indexOf('since'), plain.indexOf('since') + 30));
  if (!plain.includes('count(等待,0,t())')) throw new Error('count 原文被改动');
  return titles.join('；');
});

check('本次⑤b：预览列可在「原始表达式 / 释义」之间切换，释义含动作名与悬停提示', () => {
  g('state').strategy.actions = [];
  const a1 = makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  const a2 = makeAction('', 8, { name: '普攻', action: 'attack' });
  a2.conditionText = `since(${a1.index}) > 2`;
  g('renderPreviewPanel')();
  const rawHtml = $('panePreview').innerHTML;
  const stripAref = (h) => String(h).replace(/<span class="aref"[^>]*>/g, '').replace(/<\/span>/g, '').replace(/&gt;/g, '>');
  if (!stripAref(rawHtml).includes(`since(${a1.index})`)) throw new Error('默认应显示原始表达式：' + rawHtml.slice(0, 200));
  const modeBtn = (m) => dom.document.querySelector(`[data-act="preview-cond-mode"][data-mode="${m}"]`);
  if (!modeBtn('raw') || !modeBtn('explain')) throw new Error('缺少原始表达式 / 释义切换按钮');
  modeBtn('explain').dispatch('click');
  const exHtml = $('panePreview').innerHTML;
  if (!exHtml.includes('距上次执行的秒数')) throw new Error('切换释义后没有显示解释文本');
  if (!exHtml.includes('动作「等待」')) throw new Error('释义里没有把引用的动作显示成动作名');
  if (!exHtml.includes(`title="index=${a1.index}`)) throw new Error('释义里的动作名缺少 index 悬停提示');
  if (g('state').ui.previewCondMode !== 'explain') throw new Error('预览列的显示方式没有写进 UI 状态');
  modeBtn('raw').dispatch('click');
  if (!stripAref($('panePreview').innerHTML).includes(`since(${a1.index})`)) throw new Error('切回原始表达式失败');
  return '原始表达式 ↔ 释义；动作名与悬停提示一致';
});

/* ---------------- 本次 3~5：展开项预览 / 引用注释 / 预览悬停提示 ---------------- */

check('本次③新：动作卡片的「动作指令」「队友条件」展开项旁也有语句预览（与「触发条件」一致）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e,wait(0.3)' });
  a.conditionText = 'e-ready && low-hp';
  a.teammates.include = ['枫原万叶'];
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const sum = (sec) => {
    const d = dom.document.querySelectorAll('details[data-details="' + a.id + ':' + sec + '"]')[0];
    if (!d) throw new Error('缺少 ' + sec + ' 区块');
    const s = d.querySelector('summary');
    return s.querySelector('.hint') ? s.querySelector('.hint').textContent : null;
  };
  const cmd = sum('cmd');
  const cond = sum('cond');
  const team = sum('team');
  if (cmd !== 'e,wait(0.3)') throw new Error('「动作指令」旁应显示指令串预览，实际 ' + JSON.stringify(cmd));
  if (cond !== 'e-ready && low-hp') throw new Error('「触发条件」预览变了：' + JSON.stringify(cond));
  const wantTeam = g('teammateExpr')(a, g('state').strategy.actions);
  if (team !== wantTeam) throw new Error('「队友条件」旁应显示队友条件片段预览，实际 ' + JSON.stringify(team) + '，期望 ' + JSON.stringify(wantTeam));
  // 空值时的占位
  a.action = '';
  a.teammates.include = [];
  g('renderActionsPanel')();
  if (sum('cmd') !== '（空）') throw new Error('空指令应提示「（空）」，实际 ' + JSON.stringify(sum('cmd')));
  if (sum('team') !== '（无）') throw new Error('无队友条件应提示「（无）」，实际 ' + JSON.stringify(sum('team')));
  return `动作指令「${cmd}」/ 队友条件「${team}」`;
});

check('本次④：「编号（自动）」下面注明有哪些动作引用了本动作（index / 动作名都算，悬停提示 index 与指令）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const target = makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  const ref1 = makeAction('', 8, { name: '普攻', action: 'attack' });
  ref1.conditionText = `since(${target.index}) < 3`;
  const ref2 = makeAction('', 5, { name: '爆发', action: 'q,wait(0.1),ready' });
  ref2.morePriorities.push({ id: 'mp1', text: 'count(等待,0,t()) > 1', priority: 100000, cmp: 'after', scope: { type: 9, element: '', character: '' } });
  makeAction('', 4, { name: '辅助', action: 'e' });   // 没有引用本动作
  g('state').ui.collapsed[target.id] = false;
  g('renderActionsPanel')();
  const note = dom.document.querySelector('[data-refnote="' + target.id + '"]');
  if (!note) throw new Error('「编号（自动）」下面缺少引用注释');
  const txt = note.textContent;
  if (!txt.includes('2 条动作的条件引用了本动作')) throw new Error('引用条数不对：' + txt);
  const spans = note.querySelectorAll('.aref');
  const titles = spans.map(s => s.getAttribute('title'));
  if (spans.map(s => s.textContent).join(',') !== '普攻,爆发') throw new Error('应以动作名称展示：' + spans.map(s => s.textContent).join(','));
  if (titles[0] !== `index=${ref1.index}　动作指令：attack`) throw new Error('普攻的悬停提示不对：' + titles[0]);
  if (titles[1] !== `index=${ref2.index}　动作指令：q,wait(0.1),ready`) throw new Error('爆发的悬停提示不对：' + titles[1]);
  if (txt.includes('辅助')) throw new Error('没引用本动作的动作不应出现在注释里');
  // 位置：在「编号（自动）」那一行下面
  const html = $('paneActions').innerHTML;
  if (!(html.indexOf('编号（自动）') < html.indexOf('data-refnote="' + target.id + '"'))) throw new Error('注释应在「编号（自动）」下面');
  // 没有被引用时给出说明
  g('state').ui.collapsed[ref1.id] = false;
  ref1.conditionText = '';
  ref2.morePriorities = [];
  g('renderActionsPanel')();
  const empty = dom.document.querySelector('[data-refnote="' + target.id + '"]').textContent;
  if (!empty.includes('没有被其他动作的条件引用')) throw new Error('没有被引用时应给出说明：' + empty);
  return `${txt}；未被引用时显示「没有被其他动作的条件引用」`;
});

check('本次⑤：优先级预览「动作名」列悬停只提示动作指令内容', () => {
  g('state').strategy.actions = [];
  const a1 = makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  const a2 = makeAction('', 8, { name: '普攻', action: 'attack(1.2)' });
  a2.morePriorities.push({ id: 'mp2', text: 'low-hp', priority: 100000, cmp: 'after', scope: { type: 9, element: '', character: '' } });
  g('renderPreviewPanel')();
  const html = $('panePreview').innerHTML;
  if (!html.includes('<span title="wait(0.2)">等待</span>')) throw new Error('「动作名」列缺少指令悬停提示：' + html.slice(html.indexOf('优先级排序预览'), html.indexOf('优先级排序预览') + 600));
  if (!html.includes('<span title="attack(1.2)">普攻</span>')) throw new Error('其他触发条件行的动作名也应带提示');
  const titles = (html.match(/<span title="([^"]*)">(等待|普攻)<\/span>/g) || []);
  if (titles.length !== 3) throw new Error('每个条目（主条目 + 其他触发条件）都应有提示，实际 ' + titles.length + '：' + JSON.stringify(titles));
  return `3 个条目都带上动作指令提示（${a1.index} / ${a2.index}）`;
});

/* ---------------- 合并 JSON 策略：界面流程 ---------------- */

check('合并界面：信息页有「合并 JSON 策略…」按钮，当前策略有错误时拒绝合并', () => {
  g('state').strategy.actions = [];
  g('state').strategy.info = { name: '合并界面', author: '', version: '', description: '', config: {}, preActions: [] };
  g('state').ui.tab = 'info';
  g('renderInfoPanel')();
  const btn = dom.document.querySelector('button[data-act="merge"]');
  if (!btn) throw new Error('信息页缺少「合并 JSON 策略…」按钮');
  if (!dom.document.querySelector('button[data-act="import"]') || !dom.document.querySelector('button[data-act="export"]')) throw new Error('导入 / 导出按钮不见了');
  return '按钮已就位';
});

check('合并界面：正常策略点「合并」→ 出现选择文件 / 粘贴 JSON 的弹窗', () => {
  g('state').strategy.actions = [];
  makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  g('doMerge')();
  if (!$('modalTitle').innerHTML.includes('合并 JSON 策略')) throw new Error('未弹出合并弹窗：' + $('modalTitle').innerHTML);
  if (!$('mrgFile') || !$('mrgPasteBtn') || !$('mrgPasteGo')) throw new Error('缺少选择文件 / 粘贴 JSON 的入口');
  g('closeModal')(null);
  return '选择文件 + 粘贴 JSON 两种入口都在';
});

check('合并界面：需要先单独导入编辑的策略 → 明确提示，且不改动当前策略', () => {
  g('state').strategy.actions = [];
  makeAction('', 9, { name: '等待', action: 'wait(0.2)' });
  const before = JSON.stringify(g('buildJson')());
  g('doMergeFromText')(JSON.stringify({
    info: { name: '旧编号' },
    actions: [{ name: '芙芙e', character: '芙宁娜', action: 'e', index: 30, condition: { expression: 'e-ready' } }],
  }), '旧编号.json');
  const title = $('modalTitle').innerHTML;
  if (!title.includes('该策略应先单独导入并编辑后，才可以与其他策略合并')) throw new Error('提示文案不对：' + title);
  if (!$('modalBody').innerHTML.includes('index')) throw new Error('未列出需要调整的原因');
  g('closeModal')(null);
  if (JSON.stringify(g('buildJson')()) !== before) throw new Error('拒绝合并时不应改动当前策略');
  return title;
});

/* ================= 回归：本次修复的 3 个问题 ================= */

check('回归A：快捷插入指令后光标停在被插入的指令后面（不再回到开头）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e,wait(0.2)' });
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':cmd'] = true;
  g('state').qc['act:' + a.id] = { sel: null, vals: {}, pick: null };
  // 插入后面板重建走的是 refresh([state.ui.tab])，所以要先切到「动作编辑」页
  g('setTab')('actions');
  g('renderActionsPanel')();
  const taSel = () => dom.document.querySelector('textarea[data-ref="act:' + a.id + '"]');

  // ① 光标在开头插入：插入片段前面还要补一个逗号
  let ta = taSel();
  ta.focus();
  ta.setSelectionRange(0, 0);
  let panel = dom.document.querySelector('[data-qk="act:' + a.id + '"]');
  panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === '点按q技能').click();
  dom.document.querySelector('[data-qk="act:' + a.id + '"]').querySelector('[data-cqins="cursor"]').click();
  if (a.action !== 'q,wait(0.1),ready,e,wait(0.2)') throw new Error('插入结果不对：' + JSON.stringify(a.action));
  ta = taSel();
  if (!ta) throw new Error('插入后找不到指令输入框');
  if (ta.value !== a.action) throw new Error('输入框显示的内容与模型不一致：' + JSON.stringify(ta.value));
  // 光标应停在 'q,wait(0.1),ready' 之后（第 18 个字符处），而不是 0
  if (ta.selectionStart !== 18 || ta.selectionEnd !== 18) throw new Error('光标没有停在被插入指令后面：' + ta.selectionStart);
  if (dom.document.activeElement !== ta) throw new Error('插入后焦点不在指令输入框上');

  // ② 光标在中间插入（光标正好停在逗号前面，右侧已有逗号，不补也不重复）
  g('state').qc['act:' + a.id] = { sel: null, vals: {}, pick: null };
  g('renderActionsPanel')();
  ta = taSel();
  ta.focus();
  ta.setSelectionRange(2, 2);
  panel = dom.document.querySelector('[data-qk="act:' + a.id + '"]');
  panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === '点按e技能').click();
  dom.document.querySelector('[data-qk="act:' + a.id + '"]').querySelector('[data-cqins="cursor"]').click();
  if (a.action !== 'q,e,wait(0.1),ready,e,wait(0.2)') throw new Error('中间插入结果不对：' + JSON.stringify(a.action));
  ta = taSel();
  // 插入的是「e,」（补了逗号），所以光标停在 4
  if (ta.selectionStart !== 4 || ta.selectionEnd !== 4) throw new Error('中间插入后光标位置不对：' + ta.selectionStart);

  // ③ 空指令串插入：光标在插入内容末尾
  a.action = '';
  g('state').qc['act:' + a.id] = { sel: null, vals: {}, pick: null };
  g('renderActionsPanel')();
  panel = dom.document.querySelector('[data-qk="act:' + a.id + '"]');
  panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === '连续普攻').click();
  dom.document.querySelector('[data-qk="act:' + a.id + '"]').querySelector('[data-cqins="cursor"]').click();
  ta = taSel();
  if (ta.selectionStart !== ta.value.length) throw new Error('空指令串插入后光标应在末尾：' + ta.selectionStart + '/' + ta.value.length);

  // ④ 插入到末尾：光标同样落在最后
  g('state').qc['act:' + a.id] = { sel: null, vals: {}, pick: null };
  g('renderActionsPanel')();
  const before = a.action;
  panel = dom.document.querySelector('[data-qk="act:' + a.id + '"]');
  panel.querySelectorAll('[data-cq]').find(x => x.textContent.trim() === '点按e技能').click();
  dom.document.querySelector('[data-qk="act:' + a.id + '"]').querySelector('[data-cqins="append"]').click();
  ta = taSel();
  if (a.action !== before + ',e') throw new Error('末尾插入结果不对：' + JSON.stringify(a.action));
  if (ta.selectionStart !== a.action.length) throw new Error('末尾插入后光标应在最后：' + ta.selectionStart);
  return `开头插入→18，中间插入→3，末尾插入→${a.action.length}`;
});

check('回归B：动作参数的角色筛选能选中「当前角色」，且筛选真的生效', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const cur = makeAction('', 9, { name: '当前角色等待', action: 'wait(0.2)' });
  const other = makeAction('芙宁娜', 4, { name: '芙宁娜-辅助', action: 'e' });
  cur.conditionText = '';
  g('state').ui.collapsed[cur.id] = false;
  g('state').ui.detailsOpen[cur.id + ':cond'] = true;
  g('renderActionsPanel')();
  const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + cur.id + '"]');
  const pickFn = (v) => { const el = cfbox().querySelector('[data-cfp="fn"]'); el.value = v; el.dispatch('change'); };
  const setChar = (v) => { const el = cfbox().querySelector('[data-cfchar="a"]'); el.value = v; el.dispatch('change'); };
  const actValues = () => cfbox().querySelector('[data-cfp="a"]').children.map(o => o.value).filter(Boolean);

  pickFn('since');
  const charSel = cfbox().querySelector('[data-cfchar="a"]');
  const curOpt = charSel.children.find(o => o.textContent.includes('当前角色'));
  if (!curOpt) throw new Error('角色筛选下拉里没有「当前角色」选项');
  if (!curOpt.value) throw new Error('「当前角色」选项的值不能和「（全部角色）」一样是空值');
  const allOpt = charSel.children.find(o => o.textContent.includes('全部角色'));
  if (!allOpt || allOpt.value !== '') throw new Error('必须保留「（全部角色）」选项');
  // 未筛选：两个角色的动作都在
  if (actValues().length !== 2) throw new Error('未筛选时应列出全部动作：' + JSON.stringify(actValues()));
  // 选「当前角色」：只剩 character 为空的动作
  setChar(curOpt.value);
  if (cfbox().querySelector('[data-cfchar="a"]').value !== curOpt.value) throw new Error('选了「当前角色」后下拉又跳回别的选项');
  const curOnly = actValues();
  if (curOnly.length !== 1 || String(curOnly[0]) !== String(cur.index)) throw new Error('「当前角色」筛选没生效：' + JSON.stringify(curOnly));
  // 选具体角色：只剩该角色的动作
  setChar('芙宁娜');
  const fuOnly = actValues();
  if (fuOnly.length !== 1 || String(fuOnly[0]) !== String(other.index)) throw new Error('按角色筛选没生效：' + JSON.stringify(fuOnly));
  // 回到「（全部角色）」：筛选取消
  setChar('');
  if (actValues().length !== 2) throw new Error('「（全部角色）」应取消筛选：' + JSON.stringify(actValues()));
  // 选择要保留：重建面板后仍然是「当前角色」
  setChar(curOpt.value);
  g('renderActionsPanel')();
  if (cfbox().querySelector('[data-cfchar="a"]').value !== curOpt.value) throw new Error('重建面板后「当前角色」的选择丢失了');
  // 选中动作后插入，插入的是当前角色的动作 index
  const actSel = cfbox().querySelector('[data-cfp="a"]');
  actSel.value = String(cur.index);
  actSel.dispatch('change');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (cur.conditionText !== `since(${cur.index})`) throw new Error('插入结果不对：' + JSON.stringify(cur.conditionText));
  return `「当前角色」筛出 ${cur.index}，芙宁娜筛出 ${other.index}，全部角色 2 条`;
});

check('回归C：在空的注释输入框里输入时，标记与标签立刻出现（不必收起再展开）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.tags = '';
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':tags'] = true;
  g('renderActionsPanel')();
  const pillSel = `[data-tagspill="${a.id}"]`;
  const sumSel = `[data-tagssum="${a.id}"]`;
  const cntSel = `[data-tagscount="${a.id}"]`;
  if (dom.document.querySelector(pillSel).textContent.includes('注释')) throw new Error('空注释时不该出现「注释」标签');
  if (dom.document.querySelector(sumSel).textContent.includes('已填写')) throw new Error('空注释时不该出现「已填写」');
  // 模拟在空输入框里打字（input 事件 → 字段处理器）
  const ta = dom.document.querySelector(`textarea[data-id="${a.id}"][data-field="tags"]`);
  if (!ta) throw new Error('找不到注释输入框');
  ta.value = '开场先手';
  ta.dispatch('input');
  if (a.tags !== '开场先手') throw new Error('注释没有写进模型：' + JSON.stringify(a.tags));
  if (!dom.document.querySelector(pillSel).textContent.includes('注释')) throw new Error('输入后卡片标题栏没有出现「注释」标签');
  if (!dom.document.querySelector(sumSel).textContent.includes('已填写')) throw new Error('输入后「注释」区块标题没有出现「已填写」');
  if (!dom.document.querySelector(cntSel).textContent.includes('4 个字符')) throw new Error('字符数没有更新：' + dom.document.querySelector(cntSel).textContent);
  // 清空后标记要跟着消失
  ta.value = '';
  ta.dispatch('input');
  if (dom.document.querySelector(pillSel).textContent.includes('注释')) throw new Error('清空注释后「注释」标签应消失');
  if (dom.document.querySelector(sumSel).textContent.includes('已填写')) throw new Error('清空注释后「已填写」应消失');
  g('setTab')('info');
  return '输入即出现、清空即消失';
});

/* ================= 回归：本次 8 项改动 ================= */

/** 另起一个「新页面」：同一个 localStorage 里读草稿（验证草稿往返） */
var bootFresh = function (store) {
  const d2 = createDom();
  for (const id of STATIC_IDS) d2.document.mount(d2.document.getElementById(id));
  if (store) for (const [k, v] of store._m.entries()) d2.localStorage._m.set(k, v);
  const c2 = {
    console, window: d2.window, document: d2.document, localStorage: d2.localStorage,
    Blob: class { }, FileReader: class { readAsText() { } }, alert: () => { }, confirm: () => true,
    setTimeout, clearTimeout, setInterval, clearInterval, URL: d2.window.URL,
  };
  c2.globalThis = c2;
  vm.createContext(c2);
  vm.runInContext(readSources({ skipMissing: true }).map(s => s.code).join('\n'), c2);
  d2.window.dispatch('DOMContentLoaded');
  return { dom: d2, g: (c) => vm.runInContext(c, c2) };
}

const preSelect = (i) => dom.document.querySelectorAll('select[data-kind="pre"][data-field="character"]')[i];
const preSearch = (i) => dom.document.querySelector(`[data-kind="pre"][data-field="avatarSearch"][data-idx="${i}"]`);

check('① 战斗前动作：搜索框只筛选旁边的角色选择框（搜索框下方不再弹任何候选）', () => {
  const s = g('state').strategy;
  s.info.preActions = [{ character: '芙宁娜', cmd: 'e' }, { character: '', cmd: 'wait(0.2)' }];
  g('setTab')('info');
  g('renderInfoPanel')();
  // 上方那个全局搜索框已经移除
  if (dom.document.querySelector('[data-field="preAvatarSearch"]')) throw new Error('上方那个全局角色搜索框应已移除');
  const search0 = preSearch(0);
  if (!search0) throw new Error('第 1 行角色选择旁没有搜索框');
  if (!preSearch(1)) throw new Error('第 2 行角色选择旁没有搜索框');
  // 搜索框自己不能再挂候选列表（输入框下方弹出候选层就是那个 BUG）
  if (search0.hasAttribute('list')) throw new Error('角色搜索框不该再挂 list（会在输入框下方弹出候选层）');
  if (dom.document.querySelector('datalist')) throw new Error('页面里不该再有任何 datalist');
  // 没输入搜索词时，选择框里保留全部角色
  const sel0 = preSelect(0);
  if (sel0.children.length < 100) throw new Error('未搜索时角色选择框应保留全部角色，实际 ' + sel0.children.length);
  if (sel0.value !== '芙宁娜') throw new Error('角色选择框的选中项不对：' + sel0.value);
  // 输入「枫原」→ 旁边的角色选择框只剩「（不指定角色）+ 当前已选 + 枫原万叶」
  search0.value = '枫原';
  search0.dispatch('input');
  const opts = preSelect(0).children.filter(o => o.tagName === 'OPTION');
  const optVals = opts.map(o => o.getAttribute('value'));
  if (optVals[0] !== '') throw new Error('搜索后第一项应仍是「（不指定角色）」：' + optVals.join(','));
  if (!optVals.includes('枫原万叶')) throw new Error('搜索「枫原」后应能选到枫原万叶：' + optVals.join(','));
  if (optVals.some(v => v && v !== '枫原万叶' && v !== '芙宁娜')) throw new Error('搜索「枫原」后混进了不匹配的角色：' + optVals.join(','));
  if (!opts.find(o => o.getAttribute('value') === '枫原万叶').textContent.includes('枫原万叶')) throw new Error('选项名不对');
  if (dom.document.querySelector(`[data-idx="1"][data-field="avatarSearch"]`).value !== '') throw new Error('第 2 行的搜索框不该被影响');
  // 输入不匹配的内容 → 只剩「（不指定角色）」与「当前已选的那个角色」（已选项保留，保证模型不被悄悄清空）
  search0.value = '不存在的角色';
  search0.dispatch('input');
  const opts2 = preSelect(0).children.filter(o => o.tagName === 'OPTION').map(o => o.getAttribute('value'));
  if (opts2.length !== 2 || opts2[0] !== '' || opts2[1] !== '芙宁娜') throw new Error('搜不到时应只剩「（不指定角色）+ 已选的芙宁娜」：' + opts2.join(','));
  if (preSelect(0).value !== '芙宁娜') throw new Error('筛不到角色时原选择不该丢：' + preSelect(0).value);
  // 重新渲染面板后搜索词保留
  search0.value = '枫原';
  search0.dispatch('input');
  g('renderInfoPanel')();
  if (preSearch(0).value !== '枫原') throw new Error('重建面板后角色搜索词丢了');
  // 从筛选后的选择框里选一个角色：选择写进模型，搜索框顺势清空、选择框恢复全部角色
  const selPick = preSelect(0);
  selPick.value = '枫原万叶';
  selPick.dispatch('change', { target: selPick });
  if (s.info.preActions[0].character !== '枫原万叶') throw new Error('选中角色没有写进模型：' + s.info.preActions[0].character);
  if (preSearch(0).value !== '') throw new Error('选中角色后搜索框应清空');
  if (preSelect(0).children.length < 100) throw new Error('选中角色后选择框应恢复全部角色，实际 ' + preSelect(0).children.length);
  return `每行独立搜索框；「枫原」→ 选择框只剩 ${opts.length - 1} 个候选；选完恢复全部角色`;
});

check('② 动作入参：角色搜索框只筛角色下拉，动作下拉只看角色下拉（搜索框下方不弹候选）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  const b = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.conditionText = '';
  b.conditionText = '';
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':cond'] = true;
  g('renderActionsPanel')();
  const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  const fnEl = cfbox().querySelector('[data-cfp="fn"]');
  fnEl.value = 'since';
  fnEl.dispatch('change');
  const search = cfbox().querySelector('[data-cfcharq="a"]');
  if (!search) throw new Error('动作参数缺少角色搜索框');
  if (search.hasAttribute('list') || dom.document.querySelector('datalist')) throw new Error('角色搜索框不该再挂候选列表（datalist）');
  // 搜索框输入 → 角色筛选下拉只剩匹配项（动作下拉不受搜索框影响）
  search.value = '芙宁';
  search.dispatch('input');
  const roleSel = cfbox().querySelector('[data-cfchar="a"]');
  const roleTxt = roleSel.children.map(o => o.textContent).join(' / ');
  if (!roleTxt.includes('芙宁娜')) throw new Error('搜索「芙宁」后角色筛选下拉里应只剩芙宁娜：' + roleTxt);
  if (roleTxt.includes('枫原万叶')) throw new Error('搜索「芙宁」后角色筛选下拉里不该还有枫原万叶：' + roleTxt);
  const actSel0 = cfbox().querySelector('[data-cfp="a"]');
  if (!actSel0.children.some(o => String(o.value) === String(a.index)) || !actSel0.children.some(o => String(o.value) === String(b.index))) {
    throw new Error('角色搜索框不该直接过滤动作下拉（动作下拉只看角色筛选下拉）');
  }
  // 选中「芙宁娜」→ 动作下拉只剩芙宁娜的动作
  const fuOpt = roleSel.children.find(o => o.textContent.includes('芙宁娜'));
  roleSel.value = fuOpt.getAttribute('value');
  roleSel.dispatch('change');
  const actSel1 = cfbox().querySelector('[data-cfp="a"]');
  if (!actSel1.children.some(o => String(o.value) === String(a.index))) throw new Error('按角色筛选后动作下拉里应保留本角色动作');
  if (actSel1.children.some(o => String(o.value) === String(b.index))) throw new Error('按角色筛选后动作下拉里不该还有别的角色的动作');
  // 选完角色，搜索框顺势清空、角色下拉恢复全部角色
  if (cfbox().querySelector('[data-cfcharq="a"]').value !== '') throw new Error('选中角色后角色搜索框应清空');
  if (cfbox().querySelector('[data-cfchar="a"]').children.length < 3) throw new Error('选中角色后角色筛选下拉应恢复全部角色');
  // 角色参数的搜索框同样只筛角色下拉
  fnEl.value = 'q-ready';
  fnEl.dispatch('change');
  const cs = cfbox().querySelector('[data-cfcs="a"]');
  if (!cs) throw new Error('角色参数缺少角色搜索框');
  if (cs.hasAttribute('list') || dom.document.querySelector('datalist')) throw new Error('角色参数搜索框不该再挂候选列表');
  cs.value = '钟';
  cs.dispatch('input');
  const charOpts = cfbox().querySelector('[data-cfp="a"]').children.map(o => o.textContent).join(' / ');
  if (!charOpts.includes('钟离')) throw new Error('搜索「钟」后角色下拉里应只剩钟离：' + charOpts);
  if (charOpts.includes('芙宁娜')) throw new Error('搜索「钟」后角色下拉里不该还有芙宁娜：' + charOpts);
  return `角色搜索框只筛角色下拉；选角色后动作下拉按角色筛选；整页无 datalist`;
});

check('③ 条件函数下拉：单函数补上函数写法，组合函数保持算式', () => {
  const sel = dom.document.querySelector('[data-cfp="fn"]');
  if (!sel) throw new Error('找不到条件函数下拉');
  const label = (v) => {
    const o = sel.children.find(x => x.getAttribute('value') === v);
    return o ? o.textContent : '';
  };
  const t = label('t');
  if (t !== '距开战时间 —— t') throw new Error('「距开战时间」的选项名应为「距开战时间 —— t」，实际 ' + t);
  const since = label('since');
  if (since !== '距上次执行动作时间 —— since') throw new Error('since 的选项名不对：' + since);
  const cnt = label('count');
  if (cnt !== '动作执行次数 —— count') throw new Error('count 的选项名不对：' + cnt);
  const lc = label('last-check');
  if (lc !== '距上次战斗结束检查时间 —— last-check') throw new Error('last-check 的选项名不对：' + lc);
  const mn = label('min');
  if (mn !== '取最小值 —— min') throw new Error('min 的选项名不对：' + mn);
  const combo = label('combo-min-since');
  if (!combo.includes('min(since(参数1),since(参数2),…) < 参数a')) throw new Error('组合函数应保留完整算式：' + combo);
  return `${t} / ${since} / ${combo}`;
});

check('④ count 的两个时间入参：时间值 / t-（时间值）/ t-since(动作)', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  const b = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.conditionText = '';
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':cond'] = true;
  g('renderActionsPanel')();
  const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  const pickFn = (v) => { const el = cfbox().querySelector('[data-cfp="fn"]'); el.value = v; el.dispatch('change'); };
  const setVal = (k, v, type) => { const el = cfbox().querySelector(`[data-cfp="${k}"]`); el.value = v; el.dispatch(type || 'input'); };
  const modeOf = (k) => cfbox().querySelector(`[data-cfp="${k}Mode"]`);
  const snip = () => cfbox().querySelector('[data-cfsnip]').textContent;

  pickFn('count');
  const bm = modeOf('b');
  const cm = modeOf('c');
  if (!bm || !cm) throw new Error('count 缺少两个时间入参的模式下拉');
  const modeTexts = bm.children.map(o => o.textContent);
  if (modeTexts.join('|') !== '（时间值）|t-（时间值）|t-since(动作)') throw new Error('时间入参的选项不对：' + modeTexts.join('|'));
  // ① （时间值）：数值原样填入
  setVal('bNum', '0.4');
  setVal('cNum', '2');
  if (snip() !== 'count(,0.4,2)') throw new Error('（时间值）的片段不对：' + snip());
  // ② t-（时间值）：写成 t-数值；0 或留空只写 t
  bm.value = 'tmi'; bm.dispatch('change');
  cm.value = 'tmi'; cm.dispatch('change');
  if (snip() !== 'count(,t-0.4,t-2)') throw new Error('t-（时间值）的片段不对：' + snip());
  setVal('bNum', '0');
  if (snip() !== 'count(,t,t-2)') throw new Error('数值为 0 时应只写 t：' + snip());
  setVal('bNum', '');
  if (snip() !== 'count(,t,t-2)') throw new Error('数值留空时应只写 t：' + snip());  // 模式切换只切换显示，不重建参数面板（输入框还是同一个节点）
  const numEl = cfbox().querySelector('[data-cfp="bNum"]');
  if (numEl.hidden) throw new Error('切到 t-（时间值）时数值框应可见');
  const targetRow = () => cfbox().querySelector('[data-cftime="b"]');
  if (!targetRow() || !targetRow().hidden) throw new Error('（时间值）/ t-（时间值）时不该显示目标动作选择行');
  // ③ t-since(动作)：目标动作按 index 填进 since
  bm.value = 'tsi'; bm.dispatch('change');
  if (!cfbox().querySelector('[data-cfp="bNum"]').hidden) throw new Error('切到 t-since 时数值框应隐藏');
  if (!targetRow() || targetRow().hidden) throw new Error('切到 t-since 时应显示目标动作选择行');
  const sinceBox = cfbox().querySelector('[data-cfp="bSince"]');
  if (!sinceBox) throw new Error('t-since 缺少目标动作选择器');
  const search = cfbox().querySelector('[data-cfcharq="bSince"]');
  if (!search) throw new Error('t-since 的目标动作选择器缺少角色搜索框');
  if (search.hasAttribute('list') || dom.document.querySelector('datalist')) throw new Error('角色搜索框不该再挂候选列表（datalist）');
  // 先用角色搜索框把角色筛选下拉筛成「万叶」这一项，再选它 → 动作下拉只剩万叶的动作
  // （动作下拉里已选中的动作即使被筛掉也会保留，所以这里先把当前选择清空，才能验证筛选真的生效）
  const actSel0 = cfbox().querySelector('[data-cfp="bSince"]');
  actSel0.value = '';
  actSel0.dispatch('change');
  const charSearch = cfbox().querySelector('[data-cfcharq="bSince"]');
  charSearch.value = '万叶';
  charSearch.dispatch('input');
  const roleSel = cfbox().querySelector('[data-cfchar="bSince"]');
  const wanOpt = roleSel.children.find(o => o.textContent.includes('枫原万叶'));
  if (!wanOpt) throw new Error('按「万叶」搜索后角色筛选下拉里应只剩枫原万叶：' + roleSel.children.map(o => o.textContent).join(' / '));
  if (roleSel.children.some(o => o.textContent.includes('芙宁娜'))) throw new Error('角色搜索框没有把角色筛选下拉筛干净');
  roleSel.value = wanOpt.getAttribute('value');
  roleSel.dispatch('change');
  const filtered = cfbox().querySelector('[data-cfp="bSince"]');
  if (filtered.children.some(o => String(o.value) === String(a.index))) throw new Error('选「枫原万叶」后没有把本角色的动作滤掉');
  if (!filtered.children.some(o => String(o.value) === String(b.index))) throw new Error('角色筛选把万叶的动作滤掉了');
  filtered.value = String(b.index);
  filtered.dispatch('change');
  if (snip() !== `count(,t-since(${b.index}),t-2)`) throw new Error('t-since(动作) 的片段不对：' + snip());
  // 目标动作留空 → since 里也不填
  setVal('bSince', '');
  if (snip() !== 'count(,t-since(),t-2)') throw new Error('目标动作留空时的片段不对：' + snip());
  // 真正插入到条件里，语法要能通过
  const parsed = g('condParse')(`count(${a.index},t-since(${b.index}),t-2) > 1`, []);
  if (parsed.error) throw new Error('生成的 t-since 写法解析失败：' + parsed.error);
  // 组合 2 的时间入参同步更新
  setVal('bSince', String(b.index));
  pickFn('combo-max-count');
  const bm2 = modeOf('b');
  if (!bm2 || bm2.children.length !== 3) throw new Error('组合 2 的时间入参没有同步更新');
  const n2 = cfbox().querySelector('[data-cfp="n"]');
  n2.value = '1';
  n2.dispatch('change');
  bm2.value = 'tmi'; bm2.dispatch('change');
  setVal('bNum', '0.5');
  setVal('cNum', '3');
  const arg1 = cfbox().querySelector('[data-cfp="arg1"]');
  arg1.value = String(b.index);
  arg1.dispatch('change');
  const snip2 = snip();
  // 组合 2 的默认比较是「大于」，默认数值留空 → 片段只到 max(...)
  if (snip2 !== `max(count(${b.index},t-0.5,3))`) throw new Error('组合 2 的片段不对：' + snip2 + '（b.index=' + b.index + '）');
  setVal('num', '0');
  if (snip() !== `max(count(${b.index},t-0.5,3)) > 0`) throw new Error('组合 2 填了数值后应带上比较：' + snip());
  // 组合 2 也能用 t-since(动作)
  const cm2 = modeOf('c');
  cm2.value = 'tsi'; cm2.dispatch('change');
  const sinceC = cfbox().querySelector('[data-cfp="cSince"]');
  sinceC.value = String(a.index);
  sinceC.dispatch('change');
  if (snip() !== `max(count(${b.index},t-0.5,t-since(${a.index}))) > 0`) throw new Error('组合 2 的 t-since 片段不对：' + snip() + '（a.index=' + a.index + '）');
  return '（时间值）/ t-（时间值）/ t-since(动作) 三种写法，组合 2 同步更新';
});

check('⑤ 「添加其他触发条件」上方那条冗余注释已移除', () => {
  g('setTab')('actions');
  g('state').ui.editingCharacter = '芙宁娜';
  g('renderActionsPanel')();
  const html = dom.window.$('paneActions').innerHTML;
  if (html.includes('如果你想临时停用这条动作又不想删掉它')) throw new Error('冗余注释仍在页面上');
  if (html.includes('（恒假）即可')) throw new Error('冗余注释仍在页面上');
  if (!html.includes('添加其他触发条件')) throw new Error('找不到「添加其他触发条件」区块');
  // 条件为空时的「恒真」提示、写成 false 时的「恒假」提示都还在（只删了那条冗余注释）
  const preview = dom.document.querySelector('[id^="condPreview-"]');
  if (preview && !preview.textContent.includes('恒')) throw new Error('空条件的提示不该一起被删掉');
  g('setTab')('info');
  return '已移除';
});

check('⑥ 释义里 min/max 内的动作入参也显示动作名', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  const b = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.conditionText = '';
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':cond'] = true;
  g('renderActionsPanel')();
  const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
  const pickFnIn = (val) => { const el = cfbox().querySelector('[data-cfp="fn"]'); el.value = val; el.dispatch('change'); };
  pickFnIn('min');
  const nSel = cfbox().querySelector('[data-cfp="n"]');
  nSel.value = '3';
  nSel.dispatch('change');
  const arg1 = cfbox().querySelector('[data-cfp="arg1"]');
  arg1.value = `since(${b.index})`;
  arg1.dispatch('input');
  const arg2 = cfbox().querySelector('[data-cfp="arg2"]');
  arg2.value = `since(${a.index})`;
  arg2.dispatch('input');
  const arg3 = cfbox().querySelector('[data-cfp="arg3"]');
  arg3.value = 't-15';
  arg3.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  if (a.conditionText !== `min(since(${b.index}),since(${a.index}),t-15)`) throw new Error('插入结果不对：' + a.conditionText);
  const preview = dom.document.getElementById('condPreview-cond-' + a.id + '-');
  if (!preview) throw new Error('找不到释义区');
  const txt = preview.textContent;
  if (!txt.includes('万叶e')) throw new Error('min 里的动作入参没有显示动作名：' + txt.slice(0, 200));
  if (!txt.includes('本动作')) throw new Error('min 里引用自己的动作入参应显示「本动作」：' + txt.slice(0, 200));
  const aref = preview.querySelectorAll('.aref');
  if (!aref.length) throw new Error('释义里应渲染出带悬停提示的动作名');
  if (!aref[0].getAttribute('title').includes('万叶e')) throw new Error('悬停提示里没有动作名：' + aref[0].getAttribute('title'));
  // max 同样
  a.conditionText = '';
  g('renderActionsPanel')();
  pickFnIn('max');
  const n2 = cfbox().querySelector('[data-cfp="n"]');
  n2.value = '2';
  n2.dispatch('change');
  const m1 = cfbox().querySelector('[data-cfp="arg1"]');
  m1.value = `count(${b.index},0,3)`;
  m1.dispatch('input');
  const m2 = cfbox().querySelector('[data-cfp="arg2"]');
  m2.value = 'since';
  m2.dispatch('input');
  cfbox().querySelector('[data-cf="insend"]').dispatch('click');
  const pv2 = dom.document.getElementById('condPreview-cond-' + a.id + '-');
  if (!pv2.textContent.includes('万叶e')) throw new Error('max 里的动作入参没有显示动作名：' + pv2.textContent.slice(0, 200));
  return txt.includes('万叶e') ? 'min/max 内的动作引用都能显示动作名' : '';
});

check('⑦ 卡片标题旁显示动作指令串 + 复制给指定角色（弹窗带搜索框）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.conditionText = 'low-hp && since(1) > 2';
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const sum = () => dom.document.querySelector(`[data-cardsummary="${a.id}"]`);
  if (sum().textContent !== 'e') throw new Error('卡片标题旁应显示动作指令串，实际 ' + JSON.stringify(sum().textContent));
  if (sum().textContent.includes('low-hp')) throw new Error('卡片标题旁不应再显示触发条件表达式');
  // 手输指令后即时刷新
  const cmdTa = dom.document.querySelector(`textarea[data-kind="act"][data-id="${a.id}"][data-field="action"]`);
  cmdTa.value = 'e,wait(0.3)';
  cmdTa.dispatch('input');
  if (sum().textContent !== 'e,wait(0.3)') throw new Error('指令串预览没有实时刷新：' + sum().textContent);
  // 「」基础触发条件」区块标题旁仍然是条件表达式
  if (!dom.document.getElementById('paneActions').innerHTML.includes('基础触发条件 <span class="hint prev">low-hp')) {
    throw new Error('「基础触发条件」区块标题旁的预览不该被改动');
  }
  // 复制按钮 → 弹窗（真正复制是异步的，放在文件末尾的异步检查里）
  g('app').handlers['card-dup']({ getAttribute: () => a.id }, {});
  if (!g('isModalOpen')()) throw new Error('复制按钮没有弹窗');
  const cpBody = dom.window.$('modalBody').innerHTML;
  if (!dom.window.$('cpList')) throw new Error('弹窗内容不对：' + cpBody.slice(0, 160) + ' ／ 标题=' + dom.window.$('modalTitle').innerHTML);
  if (dom.window.$('modalTitle').innerHTML !== '复制动作到') throw new Error('弹窗标题不对：' + dom.window.$('modalTitle').innerHTML);
  if (cpBody.replace(/\s/g, '').indexOf('复制一份给哪个角色') < 0) throw new Error('弹窗说明不对：' + cpBody.slice(0, 160));
  const cp = dom.window.$('cpSearch');
  if (!cp) throw new Error('复制弹窗缺少角色搜索框');
  cp.value = '芙宁娜';
  cp.dispatch('input');
  const rows = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'));
  if (rows.length !== 1) throw new Error('搜索后应只剩一个角色，实际 ' + rows.length);
  if (!rows[0].textContent.includes('芙宁娜')) throw new Error('搜索出来的角色不对：' + rows[0].textContent);
  // 复制给本角色：弹窗里能找到「本角色（再复制一条）」那一项
  const curRow = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'))
    .find(r => r.querySelector('[data-cppick]'));
  if (!curRow) throw new Error('复制弹窗里没有可选项');
  cp.value = '';
  cp.dispatch('input');
  const selfRow = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'))
    .find(r => r.querySelector('[data-cppick]').getAttribute('data-cppick') === '枫原万叶');
  if (!selfRow) throw new Error('复制弹窗里应有「本角色」这一项');
  if (!selfRow.textContent.includes('本角色（再复制一条）')) throw new Error('本角色的那一项文案不对：' + selfRow.textContent);
  g('closeModal')(null);
  // 昵称不猜：名称里没有源角色标准名时保持原名（只替换标准名）
  makeAction('枫原万叶', 9, { name: '奶奶开盾', action: 'e' });
  if (g('renameForCharacter')('奶奶开盾', '枫原万叶', '芙宁娜') !== '奶奶开盾') throw new Error('名称里没有标准名时不应改动');
  if (g('renameForCharacter')('万叶e', '枫原万叶', '芙宁娜') !== '万叶e') throw new Error('昵称（万叶）不应被当成标准名替换');
  if (g('renameForCharacter')('枫原万叶e', '枫原万叶', '芙宁娜') !== '芙宁娜e') throw new Error('标准名没有替换');
  if (g('renameForCharacter')('枫原万叶-e', '枫原万叶', '芙宁娜') !== '芙宁娜-e') throw new Error('标准名替换（带后缀）不对');
  return `标题旁显示指令串「${sum().textContent}」；复制弹窗可按角色搜索（搜「芙宁娜」只剩 1 项）`;
});

check('⑧ 最后一次编辑的内容（草稿往返）：界面上还没进模型的编辑也会落盘', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  g('state').strategy.info.name = '草稿往返测试';
  g('state').strategy.info.version = 'v1';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  a.conditionText = 'false';
  a.morePriorities.push({ id: g('newId')(), text: '', priority: 43120, cmp: 'after', scope: { type: 4, element: '', character: '' }, manualPriority: false });
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[a.id + ':more'] = true;
  g('renderActionsPanel')();
  const ta = dom.document.querySelector(`textarea[data-cond-ref="more:${a.id}:0"]`);
  if (!ta) throw new Error('找不到其他触发条件的触发条件输入框');
  if (ta.value !== '') throw new Error('新建条目的输入框应该是空的：' + JSON.stringify(ta.value));
  // 只改 DOM、不派发 input 事件：模拟「最后一次编辑还卡在输入法组字里 / 事件还没到」
  ta.value = 'count(93111,t-0.4,t) > 1 && since > 1';
  g('saveDraftNow')();
  if (a.morePriorities[0].text !== 'count(93111,t-0.4,t) > 1 && since > 1') throw new Error('落盘时没有把界面上的最后一次编辑写回模型：' + a.morePriorities[0].text);
  if (a.conditionText !== 'false') throw new Error('主条件被其他触发条件的文本覆盖了：' + JSON.stringify(a.conditionText));
  // 只改 DOM、再重建别的面板（DOM 里的内容比模型新）：落盘仍要以界面上的内容为准
  g('renderInfoPanel')();
  const taStale = dom.document.querySelector(`textarea[data-cond-ref="more:${a.id}:0"]`);
  taStale.value = 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp';
  g('saveDraftNow')();
  if (a.morePriorities[0].text !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp') throw new Error('重建别的面板后落盘没有以界面内容为准：' + a.morePriorities[0].text);
  if (a.conditionText !== 'false') throw new Error('重建别的面板后主条件被覆盖了：' + JSON.stringify(a.conditionText));
  // 关键的防回退：写回模型之后，界面上那个输入框也必须跟着更新成模型里的内容（就是这次编辑）
  if (taStale.value !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp') {
    throw new Error('写回模型后界面上的旧值没有被同步（下一次写回会拿旧值覆盖模型）：' + JSON.stringify(taStale.value));
  }
  // 再落一次盘（这次界面与模型一致，不能再把内容写回去或写丢）
  g('saveDraftNow')();
  if (a.morePriorities[0].text !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp') throw new Error('重复落盘后内容变了：' + a.morePriorities[0].text);

  // 从草稿重新启动：内容必须一字不差（主条件也还在）
  const fresh = bootFresh(dom.localStorage);
  const fa = fresh.g('state').strategy.actions.find(x => x.name === '芙芙e');
  if (!fa) throw new Error('草稿重载后找不到动作：' + fresh.g('state').strategy.actions.map(x => x.name).join(','));
  if (fa.morePriorities.length !== 1) throw new Error('草稿重载后其他触发条件数量不对：' + fa.morePriorities.length);
  if (fa.morePriorities[0].text !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp') {
    throw new Error('草稿重载后最后一次编辑丢了：' + JSON.stringify(fa.morePriorities[0].text));
  }
  if (fa.conditionText !== 'false') throw new Error('草稿重载后主条件不对：' + JSON.stringify(fa.conditionText));
  const fta = fresh.dom.document.querySelector(`textarea[data-cond-ref="more:${fa.id}:0"]`);
  if (fta && fta.value !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp') throw new Error('重载后输入框显示的内容不对：' + JSON.stringify(fta.value));

  // 切页也会先把界面上的编辑写回模型
  const ta2 = dom.document.querySelector(`textarea[data-cond-ref="more:${a.id}:0"]`);
  ta2.value = 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp && q-ready';
  g('setTab')('info');
  if (a.morePriorities[0].text !== 'count(93111,t-0.4,t) > 1 && since > 1 && low-hp && q-ready') throw new Error('切页时没有把界面上的编辑写回模型：' + a.morePriorities[0].text);
  if (a.conditionText !== 'false') throw new Error('切页把主条件弄丢了：' + JSON.stringify(a.conditionText));
  g('setTab')('actions');
  return 'saveDraftNow / 切页都会先取界面内容；草稿重载后主条件与其他触发条件都完整';
});

/* ---------- 本次改动的回归（编号对应本次需求清单） ---------- */

check('本次④：「当前角色 + 动作类型 0」只写触发条件不写指令时，不再警告指令串为空', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const m = makeAction('', 0, { name: '检查战斗结束', action: '' });
  const other = makeAction('', 1, { name: '当前角色开盾', action: '' });
  m.conditionText = 'battle-time(20)';
  g('state').ui.collapsed[m.id] = false;
  g('state').ui.detailsOpen[m.id + ':cmd'] = true;
  g('renderActionsPanel')();
  const warnsOf = (id) => (g('validateStrategy')().warnings || []).filter(w => w.actionId === id).map(w => w.text);
  // 有触发条件 → 不提示指令串为空
  if (warnsOf(m.id).some(t => t.includes('指令串为空'))) throw new Error('类型 0 只写条件时不该再警告指令串为空：' + warnsOf(m.id).join('；'));
  // 同一张卡片的就地反馈也不能出现这条
  const check0 = dom.document.querySelector(`[data-cmdcheck="act:${m.id}"]`);
  if (!check0) throw new Error('找不到动作指令的就地反馈区');
  if (check0.innerHTML.includes('指令串为空')) throw new Error('就地反馈里不该出现「指令串为空」');
  // 指令串与触发条件同时为空 → 仍然警告
  m.conditionText = '';
  g('renderActionsPanel')();
  if (!warnsOf(m.id).some(t => t.includes('指令串为空'))) throw new Error('指令串与触发条件同时为空时应仍然警告');
  if (!dom.document.querySelector(`[data-cmdcheck="act:${m.id}"]`).innerHTML.includes('指令串为空')) throw new Error('两处都为空时就地反馈应给出警告');
  // 写回条件后，手输一次指令空串 → 警告消失（就地反馈实时刷新）
  m.conditionText = 'battle-time(20)';
  g('renderActionsPanel')();
  const ta = dom.document.querySelector(`textarea[data-kind="act"][data-id="${m.id}"][data-field="action"]`);
  ta.focus();
  ta.value = '';
  ta.dispatch('input', { target: ta });
  if (dom.document.querySelector(`[data-cmdcheck="act:${m.id}"]`).innerHTML.includes('指令串为空')) throw new Error('改回“只写条件”后就地反馈不该再警告');
  // 其他动作（非类型 0）的空指令警告保持不变
  if (!warnsOf(other.id).some(t => t.includes('指令串为空'))) throw new Error('普通动作的空指令警告必须保持');
  return '类型 0 + 当前角色：两处同时为空才警告；其他动作不受影响';
});

check('本次⑤：卡片标题栏的动作指令超长截断（不再顶出第三行）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const long = 'attack,' + Array.from({ length: 30 }, (_, i) => 'wait(0.1)').join(',') + ',e';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: long });
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const sum = dom.document.querySelector(`[data-cardsummary="${a.id}"]`);
  if (!sum) throw new Error('找不到卡片标题栏的指令摘要');
  // 截断靠样式实现：现在有专门的 class，并且悬停提示里能看到完整指令
  if (!sum.classList.contains('cardsummary')) throw new Error('指令摘要缺少 cardsummary 类（截断样式靠它生效）');
  const title = sum.getAttribute('title') || '';
  if (!title.includes(long)) throw new Error('悬停提示里应能看到完整指令串');
  const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
  const rule = (css.match(/\.actioncard \.hd\{[^}]*\}/) || [''])[0];
  if (!rule.includes('flex-wrap:nowrap')) throw new Error('卡片标题栏应改成不换行（否则长指令会把按钮顶到第三行）：' + rule);
  if (!/\.actioncard \.hd \.cardsummary\{[^}]*text-overflow:ellipsis/.test(css)) throw new Error('指令摘要应带省略号截断');
  if (sum.textContent !== long) throw new Error('摘要文本本身不该被改动（只由 CSS 截断显示）');
  return `${long.length} 字符的指令串：标题栏不换行 + 省略号截断，悬停可看全文`;
});

check('本次⑥：三处文案更新（编号规则 / 触发条件注释 / 其他触发条件空提示）', () => {
  const ui = fs.readFileSync(path.join(root, 'src', 'js', 'ui_actions.js'), 'utf8');
  const info = fs.readFileSync(path.join(root, 'src', 'js', 'ui_info.js'), 'utf8');
  const BASE = '“高血量，所需前置动作未执行，动作可能从未释放过”的基础条件假定';
  // ① 信息页「关于编号规则」的动作类型段落末尾补一句
  if (!info.includes('为以上动作类型分配的数字，是根据' + BASE + '下的动作优先程度决定的。')) throw new Error('「关于编号规则」缺少新增的说明句');
  // ② 触发条件注释：去掉旧括注、补上新句
  //   （基础条件的注释现在是 renderCondEditor 的 o.note 默认值，其他触发条件会传自己的 note；
  //     两段文案各自的命中情况由这一组静态检查 + D 系列的行为检查一起覆盖）
  if (ui.includes('（可直接手输，也可以用下面的「快捷添加条件」拼）')) throw new Error('触发条件注释里的旧括注应已移除');
  if (!ui.includes('const note = o.note ||')) throw new Error('基础条件的注释没有改成可覆盖的默认 note');
  if (!ui.includes("${o.title || '触发条件表达式'}：这里写入的条件应遵守")) throw new Error('基础条件的默认注释文案不对');
  //   「其他触发条件」条目里的说明必须是这一版专用文案，且不能影响基础条件的注释
  if (!ui.includes('这里用于写入不符合基础条件假定的条件，例如用于判断“低血量”或“需要前置动作已执行”的动作，配合上方判定顺序选择可实现优先或延后此条件判定的效果')) {
    throw new Error('「其他触发条件」的说明文案不对');
  }
  {
    const cnt = ui.split('用于对其他状况做判定的条件应该写入').length - 1;
    if (cnt !== 1) throw new Error('「其他触发条件」的说明不应沿用基础条件那句（出现 ' + cnt + ' 次）');
  }
  // ③ 其他触发条件的空提示
  if (ui.includes('还没有其他触发条件。常见用法：低血时把这个动作提到最前面')) throw new Error('其他触发条件的旧空提示应已替换');
  if (!ui.includes('还没有其他触发条件。请将不符合基础条件假定的判定条件，例如“低血量”或“有前置辅助动作执行”的条件添加在这里，这样就能为这些情况设置不同的判定优先级，以实现类似于“低血时该动作优先执行”的效果')) {
    throw new Error('其他触发条件的空提示文案不对');
  }
  // 页面里也要真的渲染出来（信息页 + 动作卡片）
  g('state').ui.editingCharacter = '枫原万叶';
  g('state').strategy.actions = [makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' })];
  g('state').ui.collapsed[g('state').strategy.actions[0].id] = false;
  g('state').ui.detailsOpen[g('state').strategy.actions[0].id + ':more'] = true;
  g('renderActionsPanel')();
  const textOf = (id) => { const p = dom.document.getElementById(id); return p && p.innerHTML ? p.innerHTML : ''; };
  const rawText = (id) => { const p = dom.document.getElementById(id); return p && p.textContent ? p.textContent : ''; };
  const want = '为以上动作类型分配的数字，是根据';
  if (!textOf('paneInfo').includes(want) || !rawText('paneInfo').includes(want)) {
    const t = rawText('paneInfo');
    const h = textOf('paneInfo');
    throw new Error('信息页没有渲染新增的说明句；\n【文本长度】=' + t.length +
      '\n【文本最后 120 字】=' + JSON.stringify(t.slice(-120)) +
      '\n【HTML 长度】=' + h.length + '\n【HTML 最后 200 字】=' + JSON.stringify(h.slice(-200)));
  }
  const pane = dom.document.getElementById('paneActions').innerHTML;
  if (!pane.includes('还没有其他触发条件。请将不符合基础条件假定的判定条件')) throw new Error('动作卡片里没有渲染新的空提示');
  return '新增说明句已渲染；旧括注与旧空提示都已替换';
});

check('本次③：含动作入参的片段插入后，不弹「尾数已被占用」，其他动作的优先于/次于选择也不丢', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const a = makeAction('', 4, { name: '当前角色e', action: 'e' });
  const b = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  const c = makeAction('', 4, { name: '当前角色e2', action: 'e' });
  a.conditionText = '';
  b.conditionText = '';
  c.conditionText = '';
  // 其他动作的「其他触发条件」选择（用来观察是否会被插桩流程弄丢）
  b.morePriorities = [{ id: 'mpb', text: 'low-hp', priority: 44000, cmp: 'before', scope: { type: 4, element: 5, character: '枫原万叶' }, manualPriority: false }];
  c.morePriorities = [{ id: 'mpc', text: 'q-ready', priority: 20000, cmp: 'after', scope: { type: 1, element: '', character: '' }, manualPriority: false }];
  const snapshot = () => JSON.stringify({
    b: b.morePriorities.map(m => [m.text, m.priority, m.cmp, m.scope]),
    c: c.morePriorities.map(m => [m.text, m.priority, m.cmp, m.scope]),
    // 按名字排序：刷新时 actions 会按 index 重排，这里只关心「每条动作的尾数/编号有没有被改动」
    slots: g('state').strategy.actions.map(x => [x.name, x.slot, x.index]).sort((p, q) => (p[0] < q[0] ? -1 : 1)),
  });
  const before = snapshot();
  const alertFrom = alertLog.length;
  const alerts = () => alertsSince(alertFrom);
  try {
    g('state').ui.collapsed[a.id] = false;
    g('state').ui.detailsOpen[a.id + ':cond'] = true;
    g('state').ui.detailsOpen[a.id + ':moreadd'] = true;
    g('renderActionsPanel')();
    const cfbox = () => dom.document.querySelector('[data-cfbox="cond:' + a.id + '"]');
    const fnEl = cfbox().querySelector('[data-cfp="fn"]');
    fnEl.value = 'since';
    fnEl.dispatch('change');
    // 用角色搜索框把角色筛选下拉筛成「枫原万叶」，再选它
    const sbox = cfbox().querySelector('[data-cfcharq="a"]');
    sbox.value = '万叶';
    sbox.dispatch('input');
    const roleSel = cfbox().querySelector('[data-cfchar="a"]');
    const wan = roleSel.children.find(o => o.textContent.includes('枫原万叶'));
    roleSel.value = wan.getAttribute('value');
    roleSel.dispatch('change');
    // 选目标动作（万叶的动作）→ 插到末尾
    const actSel = cfbox().querySelector('[data-cfp="a"]');
    actSel.value = String(b.index);
    actSel.dispatch('change');
    cfbox().querySelector('[data-cf="insend"]').dispatch('click');
    if (a.conditionText !== `since(${b.index})`) throw new Error('含动作入参的片段没有正确插入：' + JSON.stringify(a.conditionText));
    // 「添加其他触发条件」表单里再走一遍：先加一条空条目，再在条目里用快捷添加条件插入含动作入参的片段
    const form = dom.document.querySelector(`[data-moreaddform="${a.id}"]`);
    const typeSel = form.querySelector('[data-na="type"]');
    typeSel.value = '4';
    form.dispatch('change', { target: typeSel });
    const addBtn = dom.document.querySelectorAll('[data-act="more-add2"]').find(x => x.getAttribute('data-id') === a.id);
    g('app').handlers['more-add2'](addBtn, {});
    const mpIdx = a.morePriorities.length - 1;
    if (!a.morePriorities[mpIdx] || a.morePriorities[mpIdx].text !== '') throw new Error('新条目应当是空条件');
    g('state').ui.detailsOpen[`${a.id}:more:${mpIdx}`] = true;
    g('renderActionsPanel')();
    const cfbox2 = () => dom.document.querySelector('[data-cfbox="more:' + a.id + ':' + mpIdx + '"]');
    const fn2 = cfbox2().querySelector('[data-cfp="fn"]');
    fn2.value = 'since';
    fn2.dispatch('change');
    const sbox2 = cfbox2().querySelector('[data-cfcharq="a"]');
    sbox2.value = '万叶';
    sbox2.dispatch('input');
    const roleSel2 = cfbox2().querySelector('[data-cfchar="a"]');
    roleSel2.value = roleSel2.children.find(o => o.textContent.includes('枫原万叶')).getAttribute('value');
    roleSel2.dispatch('change');
    const actSel2 = cfbox2().querySelector('[data-cfp="a"]');
    actSel2.value = String(b.index);
    actSel2.dispatch('change');
    cfbox2().querySelector('[data-cf="insend"]').dispatch('click');
  } catch (e) {
    throw e;
  }
  const aAlerts = alerts();
  if (aAlerts.length) throw new Error('插桩流程里弹出了对话框：' + aAlerts.join(' ／ '));
  const after = snapshot();
  if (after !== before) throw new Error('插桩流程改动了其他内容：\n前：' + before + '\n后：' + after);
  const act = g('state').strategy.actions.find(x => x.id === a.id);
  if (act.morePriorities.length !== 1) throw new Error('其他触发条件条数不该变化：' + JSON.stringify(act.morePriorities.map(m => m.text)));
  if (!String(act.morePriorities[0].text).includes(`since(${b.index})`)) throw new Error('没有把含动作入参的片段写进条目：' + JSON.stringify(act.morePriorities));
  return '两次插入都没弹窗；其他动作的 morePriorities 与全部动作的尾数一字未变';
});

check('本次③b：重建面板不会把「尾数」下拉的意外变化当成用户操作（尾数冲突提示的来源）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const a = makeAction('', 4, { name: '当前角色e', action: 'e' });
  const b = makeAction('', 4, { name: '当前角色e2', action: 'e' });
  const c = makeAction('', 4, { name: '当前角色e3', action: 'e' });
  const slots = () => g('state').strategy.actions.map(x => x.slot).join(',');
  if (slots() !== '1,2,3') throw new Error('初始尾数不对：' + slots());
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.collapsed[b.id] = false;
  g('state').ui.collapsed[c.id] = false;
  g('renderActionsPanel')();
  // 从卡片内部取下拉：面板重建后文档里可能还留着旧的（已脱离）节点，按 data-id 直接查会拿到它
  const slotSel = (id) => {
    const card = dom.document.querySelector(`[data-card="${id}"]`);
    return card && card.querySelector('select[data-field="slot"]');
  };
  if (!slotSel(a.id) || !slotSel(b.id) || !slotSel(c.id)) throw new Error('找不到尾数下拉');
  const alertFrom = alertLog.length;
  const alerts = () => alertsSince(alertFrom);
  // 模拟「面板重建 / 浏览器把下拉的值挪了位置」：DOM 里变成 1，但这次变化没有事件、也不是用户操作
  const sB = slotSel(b.id);
  sB.value = '1';
  // 紧接着因为别的操作触发一次重建
  g('rerenderCurrent')(true);
  if (alerts().length) throw new Error('重建面板弹出了对话框：' + alerts().join(' ／ '));
  if (slots() !== '1,2,3') throw new Error('重建面板不该改动尾数：' + slots());
  // 重建后下拉要显示回模型里的值
  if (String(slotSel(b.id).value) !== '2') throw new Error('重建后尾数下拉应显示模型里的 2，实际 ' + slotSel(b.id).value);
  // 用户真的改尾数时照常生效（先腾出空位，再逐个挪）
  const pick = (id, v) => {
    const el = slotSel(id);
    if (!el) throw new Error('找不到 ' + id + ' 的尾数下拉');
    el.value = String(v);
    el.dispatch('change', { target: el });
  };
  pick(c.id, 5);
  if (slots() !== '1,2,5') throw new Error('把第 3 条挪到空位 5 应成功：' + slots());
  pick(b.id, 3);
  if (slots() !== '1,3,5') throw new Error('空位 3 应能挪进去：' + slots());
  pick(a.id, 2);
  if (slots() !== '2,3,5') throw new Error('空位 2 应能挪进去：' + slots());
  // 真的撞车时仍然提示，并且界面回退到模型里的值；同一次改动只提示一次
  const clashFrom = alertLog.length;
  pick(b.id, 2);
  if (slots() !== '2,3,5') throw new Error('撞车时不该改动尾数：' + slots());
  const hits = alertsSince(clashFrom).filter(m => m.includes('尾数 2 已被同角色同类型的另一条动作占用'));
  if (hits.length !== 1) throw new Error('撞车应正好提示一次，实际 ' + hits.length + ' 次：' + alertsSince(clashFrom).join(' ／ '));
  if (String(slotSel(b.id).value) !== '3') throw new Error('撞车后下拉应回退成模型里的 3，实际 ' + slotSel(b.id).value);
  return '意外的下拉变化被忽略；用户改尾数照常生效；撞车只提示一次并回退';
});

/* ================= 本期（ensureCast 实时校验 / 命座要求 / 预设 / 队伍） ================= */

check('D①：勾选 / 取消「确保E技能释放成功」、补上 e 指令后，警告立刻出现与消失', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '';
  const a = makeAction('', 4, { name: '当前角色a', action: 'attack' });
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  const warnCount = () => g('state').lastIssues.warnings.filter(w => /确保E技能/.test(w.text)).length;
  if (warnCount() !== 0) throw new Error('没勾选时不该有这个警告');
  const box = () => dom.document.querySelector(`input[type="checkbox"][data-id="${a.id}"][data-field="ensureCast"]`);
  const el = box();
  if (!el) throw new Error('找不到「确保E技能释放成功」勾选框');
  el.checked = true;
  el.dispatch('change', {});
  if (!a.ensureCast) throw new Error('勾选没有写进模型');
  if (warnCount() !== 1) throw new Error('勾选后警告应当立刻出现（不必等重建面板）：' + JSON.stringify(g('state').lastIssues.warnings.map(w => w.text)));
  if (!$('side').innerHTML.includes('确保E技能释放成功')) throw new Error('右侧校验面板没有同步出现警告');
  if (!dom.document.querySelector(`[data-cardbadges="${a.id}"]`).innerHTML.includes('badge warn')) throw new Error('卡片角标没有同步');
  // 在动作指令里补一个 e → 警告立刻消失
  const ta = dom.document.querySelector(`textarea[data-kind="act"][data-id="${a.id}"][data-field="action"]`);
  ta.value = 'attack,e';
  ta.dispatch('input');
  if (warnCount() !== 0) throw new Error('补上 e 指令后警告应当立刻消失：' + JSON.stringify(g('state').lastIssues.warnings.map(w => w.text)));
  // 再取消勾选 → 也立刻消失（这次先把 e 去掉，保证警告本身是「该出现」的状态）
  ta.value = 'attack';
  ta.dispatch('input');
  if (warnCount() !== 1) throw new Error('去掉 e 指令后警告应当回来');
  box().checked = false;
  box().dispatch('change', {});
  if (a.ensureCast) throw new Error('取消勾选没有写进模型');
  if (warnCount() !== 0) throw new Error('取消勾选后警告应当立刻消失');
  // 开盾动作自动勾选 ensureCast 时，同样要立刻反映到校验面板
  g('state').strategy.actions = [];
  g('renderActionsPanel')();
  const shield = makeAction('钟离', 1, { name: '钟离开盾', action: 'attack' });
  if (!shield.ensureCast) throw new Error('开盾类型应默认勾选 ensureCast');
  g('refreshLiveIssues')();
  if (g('state').lastIssues.warnings.filter(w => /确保E技能/.test(w.text)).length !== 1) throw new Error('新建开盾动作后应立刻出现该警告');
  return '勾选 / 取消勾选 / 补 e 指令三种操作都即时刷新了警告';
});

check('D②：「新建（含兜底动作）」预置 3 条动作（兜底战斗检查 → 角色红血标记 → 等待）', () => {
  g('newStrategy')('preset');
  const list = g('state').strategy.actions;
  if (list.length !== 3) throw new Error('应当正好 3 条动作，实际 ' + list.length + '：' + list.map(a => a.name).join('，'));
  const byName = (n) => list.find(a => a.name === n);
  const chk = byName('兜底战斗检查');
  const mark = byName('角色红血标记');
  const wait = byName('等待');
  if (!chk || !mark || !wait) throw new Error('动作名不对：' + list.map(a => a.name).join('，'));
  const idxOrder = list.map(a => a.index);
  if (!(idxOrder[0] < idxOrder[1] && idxOrder[1] < idxOrder[2])) throw new Error('动作顺序应为 兜底战斗检查 → 角色红血标记 → 等待：' + idxOrder.join(','));
  if (chk.type !== 0 || chk.character !== '') throw new Error('兜底战斗检查应为「当前角色 + 类型 0」');
  if (chk.action !== 'check') throw new Error('兜底战斗检查的指令不对：' + chk.action);
  if (chk.conditionText !== 't > 10 && last-check > 4 && (! (last-check > t - 9) || count < 1)') throw new Error('兜底战斗检查的条件不对：' + chk.conditionText);
  if ((chk.morePriorities || []).length || chk.tags) throw new Error('兜底战斗检查不该有其他触发条件或注释');
  if (mark.type !== 0 || mark.character !== '') throw new Error('角色红血标记应为「当前角色 + 类型 0」');
  if (mark.action !== '') throw new Error('角色红血标记不该有指令：' + mark.action);
  if (mark.conditionText !== 'low-hp && since > 4') throw new Error('角色红血标记的条件不对：' + mark.conditionText);
  if ((mark.morePriorities || []).length || mark.tags) throw new Error('角色红血标记不该有其他触发条件或注释');
  if (wait.type !== 9 || wait.action !== 'wait(0.2)') throw new Error('等待动作不对：' + wait.type + '/' + wait.action);
  const v = g('validateStrategy')();
  if (v.errors.length) throw new Error('预设策略不该有错误：' + v.errors.map(x => x.text).join('；'));
  // 按钮文案与顺序
  g('setTab')('info');
  const html = $('paneInfo').innerHTML;
  if (!html.includes('新建（含兜底动作）')) throw new Error('按钮没有改名成「新建（含兜底动作）」');
  if (!html.includes('新建空白策略（不建议）')) throw new Error('按钮没有改名成「新建空白策略（不建议）」');
  if (html.indexOf('新建（含兜底动作）') > html.indexOf('新建空白策略（不建议）')) throw new Error('「新建（含兜底动作）」应排在「新建空白策略（不建议）」前面');
  g('newStrategy')('blank');
  if (g('state').strategy.actions.length !== 0) throw new Error('空白策略不该有动作');
  return list.map(a => `${a.name}(${a.index})`).join(' → ');
});

check('D②b：命座要求移到「队友与命座条件」下，勾选框与说明文字已修正', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  a.consMode = 'open'; a.consTarget = 3; a.consEnabled = true;
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen[`${a.id}:cond`] = true;
  g('state').ui.detailsOpen[`${a.id}:team`] = true;
  g('state').ui.detailsOpen[`${a.id}:cons`] = true;
  g('renderActionsPanel')();
  const html = $('paneActions').innerHTML;
  if (!html.includes('基础触发条件')) throw new Error('「触发条件」应改名为「基础触发条件」');
  if (!html.includes('队友与命座条件')) throw new Error('「队友条件」应改名为「队友与命座条件」');
  const at = (key) => html.indexOf(`data-details="${a.id}:${key}"`);
  if (!(at('cond') >= 0 && at('team') > at('cond') && at('cons') > at('team'))) {
    throw new Error('命座要求应排在「基础触发条件」之后的「队友与命座条件」区块里');
  }
  if (html.includes('（勾选 = 启用，不勾选 = 停用）')) throw new Error('勾选框后的错误括号说明仍然存在');
  if (html.includes('「达到命座开启 + 勾选」')) throw new Error('错误的四种组合说明仍然存在');
  if (!html.includes('视作角色已达到 x 命')) throw new Error('勾选框的新说明缺失');
  if (!html.includes('按达到3命设置动作启用/停用</label>')) throw new Error('勾选框文字应只保留「按达到x命设置动作启用/停用」');
  return '已移动并改名；错误括号与四种组合说明已删除';
});

check('D②c：米提亚词条（雷元素、瓦列里后面）与动作类型简写', () => {
  const av = g('getAvatar')('米提亚');
  if (!av) throw new Error('角色表里缺少「米提亚」');
  if (av.code !== 4 || av.seq !== 21) throw new Error('米提亚应为雷元素（code=4）、瓦列里后面的编号 21，实际 ' + av.code + '/' + av.seq);
  if (av.id !== '10000136') throw new Error('米提亚的 id 不对：' + av.id);
  if (av.elementName !== '雷元素') throw new Error('米提亚的元素不对：' + av.elementName);
  if (g('avatarCodeLabel')(av) !== '421') throw new Error('米提亚的编辑器编号应为 421，实际 ' + g('avatarCodeLabel')(av));
  const types = g('ACTION_TYPES');
  const t2 = types.find(t => t.code === 2);
  const t7 = types.find(t => t.code === 7);
  const t8 = types.find(t => t.code === 8);
  if (t2.name !== '先手') throw new Error('类型 2 的全称应改为「先手」：' + t2.name);
  if (t7.short !== '低收益') throw new Error('类型 7 的简写应为「低收益」：' + t7.short);
  if (t8.short !== '元素普攻') throw new Error('类型 8 的简写应为「元素普攻」：' + t8.short);
  return `米提亚 ${g('avatarCodeLabel')(av)} / ${t2.name} / ${t7.short} / ${t8.short}`;
});

check('D③：命座要求的三元组与 consRequirement、expression 的组成 / 拆分往返', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  makeAction('芙宁娜', 4, { name: '芙芙e', action: 'e' });
  // 每次都按名字取当前策略里的实例，避免拿到被别处换掉的旧对象
  const live = () => g('state').strategy.actions.find(x => x.name === '芙芙e');
  live().conditionText = 'low-hp';
  // 无命座要求：expression 组成方式维持原样
  if (g('buildExpression')(live(), g('state').strategy.actions) !== 'low-hp') throw new Error('无命座要求时表达式不该变');
  const cons = (mode, target, enabled) => {
    const a = live();
    a.consMode = mode; a.consTarget = target; a.consEnabled = enabled;
    return g('buildExpression')(a, g('state').strategy.actions);
  };
  if (cons('open', 3, true) !== '(low-hp) && (true)') throw new Error('达到命座开启 + 勾选 应为 true：' + cons('open', 3, true));
  if (cons('open', 3, false) !== '(low-hp) && (false)') throw new Error('达到命座开启 + 不勾选 应为 false');
  if (cons('close', 3, true) !== '(low-hp) && (false)') throw new Error('达到命座关闭 + 勾选 应为 false（x 命及以上不执行）');
  if (cons('close', 3, false) !== '(low-hp) && (true)') throw new Error('达到命座关闭 + 不勾选 应为 true');
  // consRequirement 的**符号**表示模式（正 = 达到命座开启、负 = 达到命座关闭），与勾选状态无关；
  // 「启用 / 停用」由 expression 里那个布尔值表达，两者合起来才能唯一确定界面上的三元组。
  if (g('consRequirementOf')(live()) !== -3) throw new Error('关闭 + 不勾选（模式是关闭）应当存成 -3，实际 ' + g('consRequirementOf')(live()));
  live().teammates.include = ['枫原万叶'];
  live().teammates.includeOps = [];
  if (g('buildExpression')(live(), g('state').strategy.actions) !== '((low-hp) && (true)) && (in-party(枫原万叶))') {
    throw new Error('有命座要求 + 有队友条件时的组成方式不对：' + g('buildExpression')(live(), g('state').strategy.actions));
  }
  // 导出 → 回读：四种「模式 + 勾选」组合都要**逐字还原**
  //（「开启 + 不勾选」与「关闭 + 勾选」的语义相同、数值也相同，必须靠 expression 里那个布尔值区分）
  const combos = [['open', 3, true], ['open', 3, false], ['close', 3, true], ['close', 3, false]];
  for (const [mode, target, enabled] of combos) {
    live().consMode = mode; live().consTarget = target; live().consEnabled = enabled;
    const wantSign = mode === 'close' ? -target : target;
    const jsonN = g('buildJson')();
    const nodeN = jsonN.actions.find(x => x.name === '芙芙e');
    if (nodeN.consRequirement !== wantSign) throw new Error(`${mode}/${target}/${enabled} 应写 consRequirement=${wantSign}，实际 ${JSON.stringify(nodeN.consRequirement)}`);
    const resN = g('analyzeImport')(JSON.parse(JSON.stringify(jsonN)));
    if (resN.fatal.length) throw new Error('回读失败：' + resN.fatal.join('；'));
    const backN = resN.actions.find(x => x.name === '芙芙e');
    const got = [backN.consMode, backN.consTarget, !!backN.consEnabled];
    if (got[0] !== mode || got[1] !== target || got[2] !== enabled) {
      throw new Error(`命座要求没有原样还原：${mode}/${target}/${enabled} → ${JSON.stringify(got)}（consRequirement=${wantSign}，expression=${JSON.stringify(nodeN.condition.expression)}）`);
    }
    if (g('buildExpression')(backN, [backN]) !== g('buildExpression')(live(), g('state').strategy.actions)) {
      throw new Error(`命座要求回读后表达式变了：${mode}/${target}/${enabled}`);
    }
  }
  // 回读（并应用）之后，再导出的 JSON 必须与原来逐字一致
  live().consMode = 'close'; live().consTarget = 4; live().consEnabled = true;
  const json2 = g('buildJson')();
  if (json2.actions.find(x => x.name === '芙芙e').consRequirement !== -4) throw new Error('关闭 + 勾选 应写 -4');
  const res2 = g('analyzeImport')(JSON.parse(JSON.stringify(json2)));
  const back2 = res2.actions.find(x => x.name === '芙芙e');
  if (back2.consMode !== 'close' || back2.consTarget !== 4 || back2.consEnabled !== true) throw new Error('关闭 + 勾选 回读不对：' + JSON.stringify([back2.consMode, back2.consTarget, back2.consEnabled]));
  g('applyImport')(res2);
  const json2b = g('buildJson')();
  if (JSON.stringify(json2b) !== JSON.stringify(json2)) throw new Error('命座要求往返两次的 JSON 不一致：\n  ' + JSON.stringify(json2) + '\n  ' + JSON.stringify(json2b));
  // 这条动作还带着队友条件（必要队友 枫原万叶 + 自动排除），expression 应当是
  // 「((触发条件) && (命座要求 false)) && (队友条件…)」——命座要求那一段在队友条件前面。
  const expr2 = g('buildExpression')(back2, g('state').strategy.actions);
  if (!expr2.startsWith('((low-hp) && (false)) && ')) throw new Error('回读后的命座要求段落位置不对：' + expr2);
  if (!expr2.includes('in-party(枫原万叶)')) throw new Error('回读后的队友条件丢了：' + expr2);
  // 无命座要求时不写这个字段
  const a2 = makeAction('芙宁娜', 4, { name: '芙芙q', action: 'q,wait(0.1),ready' });
  a2.conditionText = 'q-ready';
  const node2 = g('buildJson')().actions.find(x => x.name === '芙芙q');
  if ('consRequirement' in node2) throw new Error('无命座要求时不该写 consRequirement：' + JSON.stringify(node2));
  // 导入时 consRequirement 是已知字段、不报 unknown-field
  const unknown = res2.problems.filter(p => p.kind === 'unknown-field' && /consRequirement/i.test(p.text));
  if (unknown.length) throw new Error('consRequirement 是自己的字段，不该被当成未知字段：' + unknown.map(x => x.text).join('；'));
  return '四种模式/勾选组合的表达式、consRequirement 数值与逐字回读都正确';
});

check('D④：命座要求勾选的联动规则（有高命必有低命，没有低命必没有高命）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const mk = (name, mode, target, enabled) => {
    makeAction('芙宁娜', 4, { name, action: 'e', conditionText: 'low-hp' });
    const a = g('state').strategy.actions.find(x => x.name === name);
    a.consMode = mode; a.consTarget = target; a.consEnabled = enabled;
    return a;
  };
  // 用户举的例子：A、B 选了「达到命座开启」，C、D 选了「达到命座关闭」；
  // A、C 是三命，B 是一命，D 是六命。
  const A = mk('命案A', 'open', 3, false);
  const B = mk('命案B', 'open', 1, false);
  const C = mk('命案C', 'close', 3, false);
  const D = mk('命案D', 'close', 6, false);
  // 一律按名字从当前策略里取实例（不要留着构造时的引用，避免拿到被换掉的旧对象）
  const get = (n) => g('state').strategy.actions.find(x => x.name === n);
  const st = () => ['命案A', '命案B', '命案C', '命案D'].map(n => (get(n).consEnabled ? '1' : '0')).join('');
  g('syncConsEnabled')(get('命案A'), true);
  if (st() !== '1110') throw new Error('勾选 A 时应当同步勾上 B 与 C、但不勾 D，实际 ' + st());
  g('syncConsEnabled')(get('命案A'), false);
  if (st() !== '0100') throw new Error('取消勾选 A 时应当同步取消 C（目标命座 ≥3）、但不动 B（1 命），实际 ' + st());
  // 再把 A 勾回来，验证「取消勾选高命不会影响低命」
  g('syncConsEnabled')(get('命案A'), true);
  if (st() !== '1110') throw new Error('重新勾选 A 应恢复 1110，实际 ' + st());
  // 单独验证「勾选只影响不高于自己的」
  g('syncConsEnabled')(get('命案B'), true);   // 一命：目标命座 ≤1 的只有 B（已经是勾选状态）
  if (st() !== '1110') throw new Error('勾选一命不该影响其他，实际 ' + st());
  g('syncConsEnabled')(get('命案B'), false);  // 取消一命：目标命座 ≥1 的全部取消
  if (st() !== '0000') throw new Error('取消一命应当取消全部（它们的目标命座都 ≥1），实际 ' + st());
  g('syncConsEnabled')(get('命案D'), true);   // 六命：目标命座 ≤6 的全部勾上
  if (st() !== '1111') throw new Error('勾选六命应当勾上全部，实际 ' + st());
  g('syncConsEnabled')(get('命案D'), false);  // 取消六命：只有目标命座 ≥6 的（D 自己）
  if (st() !== '1110') throw new Error('取消六命只应取消自己，实际 ' + st());
  // 规整函数：把互相矛盾的状态收敛成「向下闭合」
  mk('命案E', 'open', 2, false);
  mk('命案F', 'open', 2, true);      // 同命座有一个选了就都统一勾上
  mk('命案G', 'open', 5, true);      // 低命座没勾选 → 高命座也取消
  get('命案A').consEnabled = false;
  g('normalizeConsChecks')(g('state').strategy.actions, '芙宁娜');
  const names = ['命案A', '命案B', '命案C', '命案D', '命案E', '命案F', '命案G'];
  // 归一化之后的校验**只从模型数组取真值**（不经过任何本地对象引用、也不依赖辅助函数），
  // 免得测试里的引用和模型不是同一批对象时把结论带偏。
  const rows = g('state').strategy.actions
    .filter(a => a.name && a.name.indexOf('命案') === 0)
    .map(a => ({ name: a.name, target: a.consTarget, enabled: !!a.consEnabled }));
  const got = names.map(n => {
    const row = rows.find(r => r.name === n);
    return row && row.enabled ? '1' : '0';
  }).join('');
  // 从模型数组直接算「当前命座」：有某个目标命座被勾选，就说明这个角色按 ≥ 那个命座来设置开关；
  // 规整之后必然满足「≤ 当前命座的一律勾上、> 的一律取消」（向下闭合）。
  const checkedTargets = rows.filter(r => r.enabled).map(r => r.target);
  const wantLevel = checkedTargets.length ? Math.max(...checkedTargets) : 0;
  const bad = rows.filter(r => r.enabled !== (r.target <= wantLevel));
  const dump = JSON.stringify(rows);
  if (bad.length) throw new Error('规整后不满足「向下闭合」：' + bad.map(r => `${r.name}(target=${r.target},enabled=${r.enabled})`).join('，') + `，当前命座=${wantLevel}，模型=${dump}`);
  if (wantLevel !== 5) throw new Error('当前命座应为 5（G 是 5 命且勾选），实际 ' + wantLevel + '，模型=' + dump);
  // 命案A(3)/B(1)/C(3)/E(2)/F(2)/G(5) 都该勾上，只有六命的 D 取消 → 1110 111。
  if (got !== '1110111') throw new Error('规整结果应为 1110111（命案A~G 依次：' + names.join('、') + '），实际 ' + got + '，模型=' + dump);
  return `联动：${st()}；规整：${got}（当前 ${wantLevel} 命）`;
});

check('D⑤：快捷开关高命座手法（弹窗列表、设置命座、导出 consRequirement）', () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const mk = (name, ch, mode, target, enabled) => {
    makeAction(ch, 4, { name, action: 'e', conditionText: 'low-hp' });
    const a = g('state').strategy.actions.find(x => x.name === name);
    a.consMode = mode; a.consTarget = target; a.consEnabled = enabled;
    return a;
  };
  const A = mk('命座A', '芙宁娜', 'open', 2, false);
  const B = mk('命座B', '芙宁娜', 'open', 4, false);
  const C = mk('命座C', '钟离', 'open', 1, false);
  const N = makeAction('钟离', 4, { name: '无命座要求动作', action: 'e' });
  g('setTab')('info');
  const html = $('paneInfo').innerHTML;
  if (!html.includes('快捷开关高命座手法')) throw new Error('「当前文件状态」里没有快捷开关按钮');
  g('app').handlers['cons-switch']();
  const body = () => $('modalBody').innerHTML;
  if (!$('modalTitle').innerHTML.includes('快捷开关高命座手法')) throw new Error('弹窗没有打开：' + $('modalTitle').innerHTML);
  if (!body().includes('芙宁娜') || !body().includes('钟离')) throw new Error('列表里应当有两个角色：' + body().slice(0, 200));
  if (body().includes('无命座要求动作')) throw new Error('弹窗列表只应列出有命座要求的角色与命座');
  if (!body().includes('当前按 不启用高命手法')) throw new Error('初始应当显示「不启用高命手法」');
  // 点芙宁娜的「4 命」→ 目标命座 ≤4 的动作全部启用
  const btns = $('modalBody').querySelectorAll('[data-cons-set]');
  const fuRows = btns.filter(b => b.getAttribute('data-cons-level') !== null);
  if (!fuRows.length) throw new Error('弹窗里没有可点的命座按钮');
  const setLevel = (char, level) => {
    const row = btns.find(b => {
      const i = Number(b.getAttribute('data-cons-set'));
      const chs = g('consCharacters')(g('state').strategy.actions);
      return chs[i] === char && Number(b.getAttribute('data-cons-level')) === level;
    });
    if (!row) throw new Error(`找不到「${char} ${level} 命」的按钮`);
    row.dispatch('click');
  };
  setLevel('芙宁娜', 4);
  if (!A.consEnabled || !B.consEnabled) throw new Error('设置 4 命后 A、B 都该启用：' + JSON.stringify([A.consEnabled, B.consEnabled]));
  if (C.consEnabled) throw new Error('设置芙宁娜的命座不该影响钟离');
  setLevel('钟离', 1);
  if (!C.consEnabled) throw new Error('钟离设置 1 命后 C 该启用');
  setLevel('芙宁娜', 6);
  if (!A.consEnabled || !B.consEnabled) throw new Error('设置 6 命后 A、B 仍应启用');
  setLevel('芙宁娜', 0);
  if (A.consEnabled || B.consEnabled) throw new Error('设置「不启用高命手法」后 A、B 都该停用');
  const nodeA = g('buildJson')().actions.find(x => x.name === '命座A');
  // A 是「达到命座开启 + 2 命」：停用时它仍然是「开启」（符号为正），
  // 只是 expression 里那个布尔值变成 false —— 这正是「数值相同、语义不同」的那一对。
  if (nodeA.consRequirement !== 2) throw new Error('A 停用后应写 consRequirement=2（模式是开启），实际 ' + JSON.stringify(nodeA.consRequirement) + '：' + JSON.stringify(nodeA));
  if (nodeA.condition.expression !== '(low-hp) && (false)') throw new Error('A 停用后表达式应为 false：' + nodeA.condition.expression);
  if (!nodeA.consRequirement || !('consRequirement' in nodeA)) throw new Error('有命座要求的动作必须写出 consRequirement');
  setLevel('芙宁娜', 2);
  const nodeA2 = g('buildJson')().actions.find(x => x.name === '命座A');
  if (nodeA2.consRequirement !== 2 || nodeA2.condition.expression !== '(low-hp) && (true)') throw new Error('设置 2 命后 A 应启用并写 +2：' + JSON.stringify(nodeA2));
  // 再把 A 的模式改成「达到命座关闭」（勾选状态不变）：语义随之翻面（达到 2 命时停用），
  // 数值的符号也跟着从 +2 变成 -2，expression 里那个布尔值同时变成 false。
  g('state').strategy.actions.find(x => x.name === '命座A').consMode = 'close';
  const nodeA3 = g('buildJson')().actions.find(x => x.name === '命座A');
  if (nodeA3.consRequirement !== -2 || nodeA3.condition.expression !== '(low-hp) && (false)') throw new Error('把模式改成「达到命座关闭」后应写 -2 且表达式为 false：' + JSON.stringify(nodeA3));
  g('closeModal')(null);
  return '弹窗按角色分组、设置命座后 consRequirement 与 expression 同步变化';
});

check('D⑥：模拟队伍过滤的「保存队伍 / 加载队伍」（本地、最多 20 支、可删除）', () => {
  dom.localStorage.removeItem('bgi_strategy_editor_teams_v1');
  g('state').ui.team = ['芙宁娜', '枫原万叶'];
  g('setTab')('preview');
  if (!$('panePreview').innerHTML.includes('保存队伍') || !$('panePreview').innerHTML.includes('加载队伍')) throw new Error('预览页缺少「保存队伍 / 加载队伍」按钮');
  // 没选满 4 人时只提醒、不弹保存框
  g('app').handlers['team-save']();
  if (!$('modalTitle').innerHTML.includes('还不能保存队伍')) throw new Error('未选满时应当提醒继续添加角色：' + $('modalTitle').innerHTML);
  g('closeModal')(null);
  // 选满 4 人 → 保存
  g('state').ui.team = ['芙宁娜', '枫原万叶', '钟离', '纳西妲'];
  g('app').handlers['team-save']();
  if (!$('modalTitle').innerHTML.includes('保存队伍')) throw new Error('选满 4 人后应当弹保存框');
  const input = $('teamNameInput');
  if (!input) throw new Error('保存框里没有队伍名输入框');
  input.value = '锄地队';
  $('modalFoot').children.find(b => b.textContent === '保存').click();
  const saved = g('loadSavedTeams')();
  if (saved.length !== 1 || saved[0].name !== '锄地队' || saved[0].team.join(',') !== '芙宁娜,枫原万叶,钟离,纳西妲') throw new Error('队伍没有正确保存：' + JSON.stringify(saved));
  if (!$('modalTitle').innerHTML.includes('已保存队伍')) throw new Error('保存后应给出确认：' + $('modalTitle').innerHTML);
  g('closeModal')(null);
  // 再存一支，然后清空当前队伍并从弹窗里加载
  g('state').ui.team = ['钟离', '纳西妲', '芙宁娜', '枫原万叶'];
  g('app').handlers['team-save']();
  $('teamNameInput').value = '备用队';
  $('modalFoot').children.find(b => b.textContent === '保存').click();
  g('closeModal')(null);
  if (g('loadSavedTeams')().length !== 2) throw new Error('应保存 2 支队伍');
  g('state').ui.team = [];
  g('app').handlers['team-load']();
  if (!$('modalTitle').innerHTML.includes('加载队伍')) throw new Error('加载队伍弹窗没有打开');
  if (!$('modalBody').innerHTML.includes('锄地队') || !$('modalBody').innerHTML.includes('备用队')) throw new Error('加载弹窗里没有列出已保存的队伍');
  // 加载「备用队」
  const rows = $('modalBody').querySelectorAll('[data-team-load]');
  const idx = g('loadSavedTeams')().findIndex(x => x.name === '备用队');
  const row = rows.find(r => Number(r.getAttribute('data-team-load')) === idx);
  row.dispatch('click');
  if (g('state').ui.team.join(',') !== '钟离,纳西妲,芙宁娜,枫原万叶') throw new Error('加载队伍没有替换当前队伍：' + g('state').ui.team.join(','));
  if (!$('modal').classList.contains('hidden')) throw new Error('加载后弹窗应当关闭');
  // 再打开加载弹窗，删除「锄地队」
  g('app').handlers['team-load']();
  const delRows = $('modalBody').querySelectorAll('[data-team-del]');
  const delIdx = g('loadSavedTeams')().findIndex(x => x.name === '锄地队');
  delRows.find(r => Number(r.getAttribute('data-team-del')) === delIdx).dispatch('click');
  const left = g('loadSavedTeams')();
  if (left.length !== 1 || left[0].name !== '备用队') throw new Error('删除队伍没有生效：' + JSON.stringify(left));
  if (!$('modalBody').innerHTML.includes('备用队')) throw new Error('删除后列表应就地刷新');
  g('closeModal')(null);
  // 上限 20 支
  const many = [];
  for (let i = 0; i < 25; i++) many.push({ name: '队' + i, team: ['芙宁娜', '枫原万叶', '钟离', '纳西妲'] });
  g('saveSavedTeams')(many);
  if (g('loadSavedTeams')().length !== 20) throw new Error('本地最多只应保存 20 支，实际 ' + g('loadSavedTeams')().length);
  dom.localStorage.removeItem('bgi_strategy_editor_teams_v1');
  g('state').ui.team = [];
  return '未选满提醒、保存、加载、删除、20 支上限都正确';
});

/* ==========================================================================================
 * 本轮（保存循环 / 命座要求与触发条件的往返 / 命座要求折叠 / 搜索框）的回归用例
 * ========================================================================================== */

/** 让一个动作尽量「控件齐全」：条件、队友、其他触发条件、命座要求、注释都填上 */
function richAction(name, ch) {
  const r = g('addAction')(ch || '芙宁娜', 4, { name, action: 'e', conditionText: 'low-hp || q-ready' });
  if (!r.ok) throw new Error(r.error);
  const a = g('state').strategy.actions.find(x => x.id === r.action.id);
  a.teammates.include = ['枫原万叶'];
  a.teammates.includeOps = [];
  a.morePriorities.push({ id: g('newId')(), text: 'q-ready', priority: 40000, cmp: 'after', scope: { type: 4, element: '', character: '' }, manualPriority: false });
  a.consMode = 'open'; a.consTarget = 3; a.consEnabled = true;
  a.consRequirement = g('consRequirementOf')(a);
  a.tags = '说明文字';
  return a;
}

check('本轮①b：写回一次之后，界面上就不该再有「与模型不一致」的控件', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  richAction('写回e');
  // 再加两条同角色动作：这样卡片里会出现「自动排除」的一排勾选框（最容易出现假差异的地方）
  const b = richAction('写回q');
  b.type = 5; b.slot = 1;
  const c = richAction('写回a');
  c.type = 8; c.slot = 1;
  c.teammates.autoExcludeSameType = true;
  g('recomputeIndexes')(g('state').strategy.actions);
  g('state').ui.characterSearch = '';
  g('setTab')('actions');
  g('renderAll')();
  // 统计每个字段处理器被调用的次数（写回时才会调用）
  g(`
    if (typeof __hcount === 'undefined') {
      __hcount = 0;
      for (const k of Object.keys(app.fieldHandlers)) {
        const f = app.fieldHandlers[k];
        app.fieldHandlers[k] = function () { __hcount++; return f.apply(null, arguments); };
      }
    }
  `);
  g('flushDomToModel()');           // 第一次写回：允许它把界面上真正没进模型的编辑写回去
  g('__hcount = 0');
  g('flushDomToModel()');           // 第二次：界面上已经全部与模型一致，不该再写回任何东西
  const n = g('__hcount');
  if (n !== 0) throw new Error(`重复写回了 ${n} 个控件 —— 这正是「保存 → 写回 → 再保存」死循环的来源（界面值没和模型对齐）`);
  return '第二次写回 0 次字段写入（含 3 条同角色动作的自动排除勾选框）';
});

check('本轮①b2：真实示例策略（《编辑测试（仅作示例）》72 条动作）下，写回也不该有任何「假差异」', () => {
  dom.localStorage.clear();
  const sample = JSON.parse(fs.readFileSync(findSampleJson(), 'utf8'));
  const res = g('analyzeImport')(sample);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  g('applyImport')(res);
  const plan = g('planRenumber')();
  if (plan.error) throw new Error(plan.error);
  g('applyRenumber')(plan);
  const countDiffs = () => {
    g(`
      __diffs = [];
      if (typeof __diffWrapped === 'undefined') {
        __diffWrapped = true;
        const __f0 = flushOneField;
        flushOneField = function (el) {
          const kind = el.getAttribute && el.getAttribute('data-kind');
          const field = el.getAttribute && el.getAttribute('data-field');
          if (kind && field && fieldDiffers(kind, el.getAttribute('data-id') || '', field, el.getAttribute('data-idx') || '', el)) {
            __diffs.push(kind + '.' + field + '[' + (el.getAttribute('data-idx') || '') + '] value=' + JSON.stringify(el.value) + ' checked=' + el.checked);
          }
          return __f0.apply(null, arguments);
        };
      }
    `);
    g('flushDomToModel()');
    return g('__diffs');
  };
  const out = [];
  for (const ch of ['芙宁娜', '']) {
    g('state').ui.editingCharacter = ch;
    g('setTab')('actions');
    g('renderAll')();
    countDiffs();
    const second = countDiffs();
    if (second.length) throw new Error(`「${ch || '当前角色'}」页面在第二次写回时仍有 ${second.length} 处差异：` + [...new Set(second)].slice(0, 5).join(' / '));
    out.push(`${ch || '当前角色'}=0`);
  }
  return out.join('，');
});

check('本轮③：命座要求是可展开项，默认收起；摘要显示模式 / 目标命座数 / 勾选时才有「达到目标命座」', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const A = richAction('折叠A');                              // 开启 3 命 + 勾选
  A.consMode = 'open'; A.consTarget = 3; A.consEnabled = true;
  const B = richAction('折叠B');                              // 关闭 6 命 + 不勾选
  B.consMode = 'close'; B.consTarget = 6; B.consEnabled = false;
  const C = richAction('折叠C');                              // 无命座要求
  C.consMode = 'none'; C.consTarget = 0; C.consEnabled = false;
  g('state').ui.detailsOpen = {};                             // 不残留上一次会话的展开状态
  g('setTab')('actions');
  g('renderActionsPanel')();
  const sumOf = (id) => {
    const d = dom.document.querySelector(`details[data-details="${id}:cons"]`);
    if (!d) throw new Error('找不到命座要求的可展开项');
    if (d.open) throw new Error('命座要求默认应当是收起的');
    return d.querySelector('summary').textContent;
  };
  const sA = sumOf(A.id), sB = sumOf(B.id), sC = sumOf(C.id);
  if (!sA.includes('命座要求')) throw new Error('摘要里没有「命座要求」：' + sA);
  if (!sA.includes('达到命座开启') || !sA.includes('3 命')) throw new Error('摘要应显示模式与目标命座数：' + sA);
  if (!sA.includes('达到目标命座')) throw new Error('勾选时应显示「达到目标命座」：' + sA);
  if (!sB.includes('达到命座关闭') || !sB.includes('6 命')) throw new Error('摘要应显示模式与目标命座数：' + sB);
  if (sB.includes('达到目标命座')) throw new Error('没勾选时不该显示「达到目标命座」：' + sB);
  if (!sC.includes('无命座要求')) throw new Error('无命座要求时摘要不对：' + sC);
  // 展开之后那三个控件还在（只是被 details 收起来了）
  const d = dom.document.querySelector(`details[data-details="${A.id}:cons"]`);
  if (d.querySelectorAll('select[data-kind="cons"]').length !== 2) throw new Error('命座要求里应有模式与目标命座数两个下拉');
  if (d.querySelectorAll('input[data-kind="cons"][data-field="enabled"]').length !== 1) throw new Error('命座要求里应有启用/停用勾选框');
  return `A:${sA.trim()} / B:${sB.trim()} / C:${sC.trim()}`;
});

check('本轮④：「添加其他触发条件」的提示已缩短为「先添加、再在新增条目里填」', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  const a = g('addAction')('芙宁娜', 4, { name: '提示e', action: 'e' });
  g('state').ui.collapsed[a.action.id] = false;
  g('state').ui.detailsOpen[`${a.action.id}:moreadd`] = true;
  g('renderActionsPanel')();
  const html = $('paneActions').innerHTML;
  const want = '请先点下面的按钮把这条其他触发条件加进列表，再在新增条目里的「编辑触发条件与优先级」里填写触发条件。';
  if (!html.includes(want)) throw new Error('提示文案没有更新：' + want);
  if (html.includes('这里不再提供触发条件输入框')) throw new Error('旧的长提示文案还在');
  if (html.includes('还没添加就编辑、结果内容没保存')) throw new Error('旧的长提示文案还在');
  return '提示已缩短';
});

check('本轮⑤：角色搜索支持角色表里的其它写法（只用于筛选，界面只显示标准名）', () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  g('addAction')('神里绫华', 4, { name: '绫华e', action: 'e' });
  g('addAction')('琴', 4, { name: '琴e', action: 'e' });
  const ayaka = g('getAvatar')('神里绫华');
  const prose = (ayaka.alias || []).find(x => x === '白鹭公主');
  if (!prose) throw new Error('角色表里没有带搜索用写法的测试数据（白鹭公主）');
  // 直接测命中函数
  if (!g('avatarHitAll')(ayaka, '白鹭公主')) throw new Error('命中判断没有算上角色表里的其它写法');
  if (g('avatarHitAll')(ayaka, '钟离')) throw new Error('不该误命中');
  // 标准名 / id / 编号的判断保持不变
  const codeLabel = g('avatarCodeLabel')(ayaka);
  if (!g('avatarHitAll')(ayaka, '神里')) throw new Error('标准名搜索被破坏了');
  if (!g('avatarHitAll')(ayaka, String(ayaka.id))) throw new Error('id 搜索被破坏了');
  if (!g('avatarMatchesQuery')('神里绫华', '绫华')) throw new Error('标准名搜索被破坏了');
  if (!g('avatarMatchesQuery')('神里绫华', codeLabel)) throw new Error('编号搜索被破坏了：' + codeLabel);
  if (!g('avatarMatchesQuery')('神里绫华', String(ayaka.seq).padStart(2, '0'))) throw new Error('角色序号搜索被破坏了');
  if (!g('avatarMatchesQuery')('神里绫华', '白鹭公主')) throw new Error('角色下拉的命中判断没有算上其它写法');
  // 角色列表：按其它写法能筛出标准名，且不同时筛出别的角色
  g('state').ui.characterSearch = '白鹭公主';
  g('setTab')('actions');
  g('renderActionsPanel')();
  const list = g('filteredAvatars')().map(x => x.key);
  if (!list.includes('神里绫华')) throw new Error('按其它写法没有筛出神里绫华：' + JSON.stringify(list));
  if (list.includes('琴')) throw new Error('按其它写法筛出了不该出现的角色：' + JSON.stringify(list));
  // 界面上一律只显示标准名：那串写法只允许出现在搜索框的 value 里（用户自己输进去的）
  const html = $('paneActions').innerHTML;
  const cnt = html.split('白鹭公主').length - 1;
  if (cnt !== 1 || !html.includes(`value="白鹭公主"`)) throw new Error('搜索用的写法出现在了搜索结果里（只允许作为搜索框里用户输入的内容）：' + cnt);
  // 同一个搜索词同时命中「某角色的标准名」与「另一角色的其它写法」时，两个角色要一起显示
  const qin = g('getAvatar')('琴');
  qin.alias = ['神里'];             // 临时给「琴」一个与「神里绫华」标准名重合的写法
  g('state').ui.characterSearch = '神里';
  g('renderActionsPanel')();
  const mixed = g('filteredAvatars')().map(x => x.key);
  if (!mixed.includes('琴')) throw new Error('按其它写法命中的角色没有出现：' + JSON.stringify(mixed));
  if (!mixed.includes('神里绫华')) throw new Error('按标准名命中的角色没有一起出现：' + JSON.stringify(mixed));
  if (mixed.includes('钟离')) throw new Error('既没按标准名也没按其它写法命中的角色不该出现：' + JSON.stringify(mixed));
  // 角色选择弹窗的搜索框同样按其它写法筛选
  g('state').ui.characterSearch = '';
  g('renderActionsPanel')();
  g('pickAvatarsLive')({ title: '选择角色', selected: [], allowCurrent: true });
  $('pkSearch').value = '白鹭公主';
  $('pkSearch').oninput({ target: $('pkSearch') });
  const rows = $('pkList').innerHTML;
  if (!rows.includes('神里绫华')) throw new Error('角色选择弹窗没按其它写法筛出神里绫华');
  if (rows.includes('琴')) throw new Error('角色选择弹窗按其它写法筛出了别的角色');
  g('closeModal')(null);
  return '命中判断 / 角色列表 / 角色选择弹窗都生效，且只显示标准名';
});

check('本轮②：触发条件与命座要求在「导出 → 导入」后逐字不变（含多余的括号）', () => {
  /** 用当前模型导出、回读、再导出，返回两次导出的 JSON 与回读后的模型快照 */
  const roundTrip = () => {
    const before = g('buildJson')();
    const res = g('analyzeImport')(JSON.parse(JSON.stringify(before)));
    if (res.fatal.length) throw new Error('回读失败：' + res.fatal.join('；'));
    g('applyImport')(res);
    const after = g('buildJson')();
    const snap = (j) => JSON.stringify(j.actions.find(x => x.name === '往返e').condition) + '|' +
      JSON.stringify(g('state').strategy.actions.filter(x => x.name === '往返e').map(x => [x.consMode, x.consTarget, x.consEnabled, x.teammates.include, x.teammates.exclude, x.teammates.autoExcludeSameType]));
    return { before, after, snap: snap(after) };
  };
  const cases = [
    { cond: 'low-hp || q-ready', inc: ['枫原万叶'], exc: [], cons: ['open', 3, true] },
    { cond: 'low-hp || q-ready', inc: ['枫原万叶'], exc: [], cons: ['open', 3, false] },
    { cond: 'low-hp || q-ready', inc: ['枫原万叶'], exc: [], cons: ['close', 3, true] },
    { cond: 'low-hp || q-ready', inc: ['枫原万叶'], exc: [], cons: ['close', 3, false] },
    { cond: 'low-hp', inc: [], exc: [], cons: ['open', 2, true] },              // 没有队友条件：以前这里会多出一层括号
    { cond: '', inc: [], exc: [], cons: ['open', 2, false] },                    // 空条件：以前会变成 (true)
    { cond: '', inc: ['枫原万叶'], exc: [], cons: ['open', 2, false] },
    { cond: 'low-hp', inc: ['枫原万叶'], exc: ['钟离'], cons: ['close', 2, true] },
    { cond: 'low-hp', inc: ['枫原万叶'], exc: ['钟离', '纳西妲'], cons: null },
    { cond: 'low-hp', inc: [], exc: [], cons: null, more: ['q-ready', 't > 5'] },
  ];
  const seen = [];
  for (const c of cases) {
    dom.localStorage.clear();
    g('state').strategy.actions = [];
    g('state').strategy.info = { name: '往返', author: '', version: '', description: '', config: {}, preActions: [] };
    g('state').ui.editingCharacter = '芙宁娜';
    const r = g('addAction')('芙宁娜', 4, { name: '往返e', action: 'e', conditionText: c.cond });
    if (!r.ok) throw new Error(r.error);
    const a = g('state').strategy.actions.find(x => x.id === r.action.id);
    a.teammates.include = c.inc.slice();
    a.teammates.includeOps = c.inc.length > 1 ? ['and'] : [];
    a.teammates.exclude = c.exc.slice();
    a.teammates.excludeOps = c.exc.length > 1 ? ['or'] : [];
    a.teammates.autoExcludeSameType = true;
    (c.more || []).forEach((t, i) => a.morePriorities.push({ id: g('newId')(), text: t, priority: 40000 + i * 1000, cmp: 'after', scope: { type: 4, element: '', character: '' }, manualPriority: false }));
    if (c.cons) { a.consMode = c.cons[0]; a.consTarget = c.cons[1]; a.consEnabled = c.cons[2]; }
    else { a.consMode = 'none'; a.consTarget = 0; a.consEnabled = false; }
    a.consRequirement = g('consRequirementOf')(a);
    const wantCond = c.cond;
    const r1 = roundTrip();
    // 1) 回读后的触发条件必须与用户写的一字不差（不许多括号）
    const back = g('state').strategy.actions.find(x => x.name === '往返e');
    if (back.conditionText !== wantCond) {
      throw new Error(`触发条件没有原样还原：${JSON.stringify(wantCond)} → ${JSON.stringify(back.conditionText)}（表达式 ${JSON.stringify(r1.before.actions[0].condition.expression)}）`);
    }
    // 2) 命座要求的三元组必须原样还原
    if (c.cons) {
      const got = [back.consMode, back.consTarget, !!back.consEnabled];
      if (got[0] !== c.cons[0] || got[1] !== c.cons[1] || got[2] !== c.cons[2]) {
        throw new Error(`命座要求没有原样还原：${JSON.stringify(c.cons)} → ${JSON.stringify(got)}`);
      }
    } else if (back.consMode !== 'none') throw new Error('无命座要求被还原成了有理要求');
    // 3) 队友条件的选择原样还原
    if (back.teammates.include.join(',') !== c.inc.join(',') || back.teammates.exclude.join(',') !== c.exc.join(',')) {
      throw new Error(`队友条件没有原样还原：${JSON.stringify(c.inc)}/${JSON.stringify(c.exc)} → ${JSON.stringify(back.teammates.include)}/${JSON.stringify(back.teammates.exclude)}`);
    }
    // 4) 再导出一次必须与第一次逐字一致（多个 morePriorities 也要一致）
    if (JSON.stringify(r1.after) !== JSON.stringify(r1.before)) {
      throw new Error('往返之后导出的 JSON 变了：\n  前 ' + JSON.stringify(r1.before) + '\n  后 ' + JSON.stringify(r1.after));
    }
    seen.push(JSON.stringify(wantCond) + (c.cons ? '/' + c.cons.join('') : '/none'));
  }
  // 草稿（localStorage 里的那份 JSON）走的是同一条回读路径，单独再验一次
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  makeAction('芙宁娜', 4, { name: '往返e', action: 'e', conditionText: 'low-hp || q-ready' });
  const liveA = g('state').strategy.actions[0];
  liveA.consMode = 'close'; liveA.consTarget = 4; liveA.consEnabled = false;
  liveA.teammates.include = ['枫原万叶'];
  const jsonBefore = g('buildJson')();
  g('saveDraftNow')();
  const drafts = JSON.parse(dom.localStorage.getItem(g('LS_DRAFT')) || '{}');
  const key = Object.keys(drafts)[0];
  if (!key) throw new Error('草稿没有写进 localStorage');
  g('applyImport')(g('analyzeImport')(drafts[key].json));
  if (JSON.stringify(g('buildJson')()) !== JSON.stringify(jsonBefore)) throw new Error('载入草稿后导出的 JSON 与原文件不一致');
  return `${cases.length} 组往返 + 草稿往返都逐字一致`;
});

/* ---------------- 动作轴预览 v0.5：Q34 / Q35 / Q36 / Q37 / Q38 ---------------- */

// Q38 的免责声明文案：逐字断言，改文案必须改这里（历史设计文档 §6.1 / §9.4）
const TL_DISCLAIMER_TEXT = '本时间轴仅供参考，所用模拟机制与游戏和 BGI 的实际机制存在较大差别，不能说明该战斗策略在 BGI 中实际运行的效果';
// 测试前后的环境快照：这些用例会临时改队伍 / 设置；后面还有异步用例，跑完要还原
const tlTestSaved = {
  team: g('state').ui.team.slice(),
  tab: g('state').ui.tab,
  settings: JSON.parse(JSON.stringify(g('normalizeTlSettings')(g('state').ui.timeline))),
  axes: g('state').ui.timeline._axes,
  result: g('state').ui.timeline._result,
  simKey: g('state').ui.timeline._simKey,
};
const tlOf = () => g('state').ui.timeline;
/** 清掉时间轴页排的模拟 / 落盘定时器（测试里不真的跑模拟） */
function tlClearTimers() {
  clearTimeout(g('app')._tlSimTimer);
  g('app')._tlSimTimer = null;
  clearTimeout(g('app')._tlSaveTimer);
  g('app')._tlSaveTimer = null;
  tlOf()._computing = false;
}
/** 渲染时间轴页并返回 pane。tab 刻意保持不在 timeline：避免 renderTimelinePanel 自动排 300ms 模拟 */
function tlRenderForTest(team) {
  g('state').ui.tab = 'actions';
  g('state').ui.team = (team || []).slice();
  g('renderTimelinePanel')();
  return dom.window.$('paneTimeline');
}
/** 还原这些用例改过的临时状态 */
function tlRestoreTestState() {
  const tl = tlOf();
  for (const [k, v] of Object.entries(tlTestSaved.settings)) tl[k] = JSON.parse(JSON.stringify(v));
  tl._axes = tlTestSaved.axes;
  tl._result = tlTestSaved.result;
  tl._simKey = tlTestSaved.simKey;
  tl._simError = '';
  tl._axesError = '';
  tl._settingHint = '';
  g('state').ui.team = tlTestSaved.team.slice();
  g('state').ui.tab = tlTestSaved.tab;
  tlClearTimers();
}

check('Q38：时间轴卡片底部有固定免责声明（不可收起、不在「提示与警告」折叠区里）', () => {
  const pane = tlRenderForTest([]);
  const html = pane.innerHTML;
  if (!html.includes(TL_DISCLAIMER_TEXT)) throw new Error('缺少 Q38 免责声明逐字文案');
  const dis = dom.window.$('tlDisclaimer');
  if (!dis) throw new Error('缺少 #tlDisclaimer 元素');
  if (dis.hidden) throw new Error('免责声明不应被隐藏（不可收起）');
  if (dis.closest('#tlDiag') || dis.closest('#tlDiagList') || dis.closest('[data-act="tl-toggle-diag"]')) {
    throw new Error('免责声明不应放在「提示与警告」折叠区 / 折叠按钮里');
  }
  // 不参与 tlSimKey：收起 / 展开提示区前后，模拟输入快照不变
  const tl = tlOf();
  const k0 = g('tlSimKey')();
  tl.collapsed.diag = false;
  const k1 = g('tlSimKey')();
  tl.collapsed.diag = true;
  g('tlRenderDiag')();
  if (k0 !== k1) throw new Error('折叠状态不应参与 tlSimKey');
  return '文案存在、不在折叠区、不参与 tlSimKey';
});

check('Q34：提示与警告默认收起；展开 / 收起只切换 DOM，不重新模拟、不写策略草稿', () => {
  tlRenderForTest([]);
  const tl0 = tlOf();
  const savedDiag = tl0.collapsed.diag;
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    if (tl0.collapsed.diag !== true) throw new Error('collapsed.diag 默认应为 true（收起）');
    // 注入一条诊断（不真的模拟），验证「默认收起 / 点开展开」的 DOM 表现
    tl0._axes = { durationMs: 120000, rows: [], diagnostics: [{ level: 'warn', text: 'Q34 测试诊断：v1 简化' }] };
    tl0._result = null;
    g('tlRenderDiag')();
    let box = dom.window.$('tlDiag');
    if (!box.innerHTML.includes('▸ 提示与警告（1）')) throw new Error('默认收起时应显示「▸ 提示与警告（N）」：' + box.innerHTML.slice(0, 160));
    let list = dom.window.$('tlDiagList');
    if (!list || !list.hidden) throw new Error('诊断内容默认应收起（hidden）');
    if (!dom.window.$('tlDisclaimer')) throw new Error('折叠区渲染后免责声明不应该消失');
    // 记录“是否重算 / 是否写草稿”的关键状态，再点开
    const beforeDraft = dom.localStorage.getItem(g('LS_DRAFT'));
    const beforeJson = g('JSON.stringify(buildJson())');
    const beforeSimKey = tl0._simKey;
    const beforeSimTimer = g('app')._tlSimTimer;
    const beforeSaveTimer = g('app')._saveTimer;
    clickAct('tl-toggle-diag');
    const tl1 = tlOf();
    if (tl1.collapsed.diag !== false) throw new Error('点开后 collapsed.diag 应为 false');
    box = dom.window.$('tlDiag');
    if (!box.innerHTML.includes('▾ 提示与警告（1）')) throw new Error('展开后按钮应显示「▾ 提示与警告（N）」');
    list = dom.window.$('tlDiagList');
    if (!list || list.hidden) throw new Error('展开后诊断内容应可见');
    if (tl1._simKey !== beforeSimKey) throw new Error('展开 / 收起不应改变 _simKey（会触发重新模拟）');
    if (g('app')._tlSimTimer !== beforeSimTimer) throw new Error('展开 / 收起不应排模拟定时器');
    if (g('app')._saveTimer !== beforeSaveTimer) throw new Error('展开 / 收起不应排策略自动保存');
    if (g('JSON.stringify(buildJson())') !== beforeJson) throw new Error('展开 / 收起不应改动策略模型');
    if (dom.localStorage.getItem(g('LS_DRAFT')) !== beforeDraft) throw new Error('展开 / 收起不应写策略草稿');
    // 再点一次收起
    clickAct('tl-toggle-diag');
    if (tlOf().collapsed.diag !== true) throw new Error('再次点击应收起');
    return '默认收起；展开 / 收起均不重算、不写草稿';
  } finally {
    const tl = tlOf();
    tl._axes = savedAxes;
    tl._result = savedResult;
    tl.collapsed.diag = savedDiag;
    tlClearTimers();
    g('tlRenderDiag')();
  }
});

check('Q35：旅行者性别 / 元素仅在队伍含旅行者或奇偶时出现，隐藏时保留已存值', () => {
  const tl0 = tlOf();
  const savedGender = tl0.travelerGender;
  const savedEl = tl0.travelerElement;
  // 预置一组“非默认”的值：隐藏时不能被清掉
  tl0.travelerGender = '空';
  tl0.travelerElement = 5;
  const hasField = (html, f) => html.includes(`data-kind="tl" data-field="${f}"`);
  const htmlOf = (team) => tlRenderForTest(team).innerHTML;
  try {
    const cases = [
      ['旅行者', ['旅行者', '芙宁娜', '枫原万叶', '钟离']],
      ['奇偶·男性', ['奇偶·男性', '芙宁娜', '枫原万叶', '钟离']],
      ['奇偶·女性', ['奇偶·女性', '芙宁娜', '枫原万叶', '钟离']],
    ];
    for (const [label, team] of cases) {
      const html = htmlOf(team);
      if (!html.includes('旅行者性别') || !hasField(html, 'travelerGender')) throw new Error(`队伍含「${label}」时应显示旅行者性别`);
      if (!html.includes('旅行者元素') || !hasField(html, 'travelerElement')) throw new Error(`队伍含「${label}」时应显示旅行者元素`);
    }
    const plain = htmlOf(['芙宁娜', '枫原万叶', '钟离', '纳西妲']);
    if (plain.includes('data-field="travelerGender"') || plain.includes('data-field="travelerElement"')) {
      throw new Error('队伍不含旅行者 / 奇偶时不应渲染旅行者性别 / 元素字段');
    }
    const tl1 = tlOf();
    if (tl1.travelerGender !== '空' || tl1.travelerElement !== 5) throw new Error('隐藏旅行者字段时不应清掉已存储的值');
    return '条件显示 / 隐藏均正确，隐藏时保留已存值';
  } finally {
    const tl = tlOf();
    tl.travelerGender = savedGender;
    tl.travelerElement = savedEl;
    tlRenderForTest([]);
  }
});

check('v0.31：低血阈值 / 角色默认血量已锁死为内置默认；调试按钮隐藏但 DOM / handler / 弹窗保留，控件只读', () => {
  const saved = JSON.parse(JSON.stringify(g('normalizeTlSettings')(tlOf())));
  try {
    // 旧 LS_TIMELINE 里存过改过的调试值 → 归一化后强制回内置默认；主设置旧值保留
    const loaded = g('normalizeTlSettings')({
      lowHpThreshold: 33, charHp: 123456, fastCheck: false, damageNumberMode: 'ocr',
      checkPaimonMs: 999, checkDelayTimes: { '白术': 900 }, rotateFind: false,
      ocr: { min: 50, avg: 65, max: 80 }, ping: { min: 120, avg: 130, max: 140 },
    });
    if (loaded.lowHpThreshold !== 30 || loaded.charHp !== 20000) throw new Error('旧存档的 lowHpThreshold / charHp 应强制回内置默认 30 / 20000');
    if (loaded.fastCheck !== true || loaded.damageNumberMode !== 'color' || loaded.rotateFind !== true) throw new Error('旧存档的检测 / 索敌字段应强制回内置默认');
    if (loaded.checkPaimonMs !== 200 || !loaded.checkDelayTimes || loaded.checkDelayTimes['钟离'] !== 1400) throw new Error('旧存档的派蒙延时 / 角色覆盖延时应强制回内置默认');
    if (JSON.stringify(loaded.ocr) !== '{"min":50,"avg":65,"max":80}') throw new Error('旧存档已有的 OCR 旧值不应被新默认覆盖');
    if (loaded.ping.min !== 120) throw new Error('旧存档已有的 ping 不应被覆盖');
    const pane = tlRenderForTest([]);
    const html = pane.innerHTML;
    if (html.includes('data-field="lowHpThreshold"') || html.includes('data-field="charHp"')) {
      throw new Error('主设置区不应出现低血阈值 / 角色默认血量字段');
    }
    if (html.includes('低血阈值') || html.includes('角色默认血量')) throw new Error('主设置区不应再出现调试项的文案');
    // 调试按钮：DOM 保留但 hidden；新按钮可见
    const dbgBtn = pane.querySelector('[data-act="tl-debug-settings"]');
    if (!dbgBtn) throw new Error('DOM 中应保留「调试用选项…」按钮（hidden，未来可恢复）');
    if (!dbgBtn.hasAttribute('hidden')) throw new Error('「调试用选项…」按钮应为 hidden（当前不显示入口）');
    if (dbgBtn.textContent.trim() !== '调试用选项…') throw new Error('隐藏按钮文字被改动了：' + dbgBtn.textContent);
    // 打开保留的弹窗（handler / openModal 仍在）：复用 #modal 与 ui_common 的 openModal
    clickAct('tl-debug-settings');
    if (!g('isModalOpen')()) throw new Error('保留的 tl-debug-settings 处理器应仍能打开 #modal 弹窗');
    const bodyEl = dom.window.$('modalBody');
    const body = bodyEl.innerHTML;
    if (!body.includes('data-kind="tl" data-field="lowHpThreshold"')) throw new Error('调试弹窗里缺少低血阈值字段');
    if (!body.includes('data-kind="tl" data-field="charHp"')) throw new Error('调试弹窗里缺少角色默认血量字段');
    if (!/已锁定，不可修改/.test(body)) throw new Error('隐藏弹窗正文应说明当前已锁定 / 不可修改');
    const sel = bodyEl.querySelector('[data-kind="tl"][data-field="lowHpThreshold"]');
    const hp = bodyEl.querySelector('[data-kind="tl"][data-field="charHp"]');
    if (!sel.hasAttribute('disabled') || !hp.hasAttribute('disabled')) throw new Error('锁定状态下调试弹窗控件应为 disabled');
    // 即使绕过 disabled 直接派发事件 / 直接调写回函数：归一化仍强制回内置默认，不写策略草稿
    const beforeDraft = dom.localStorage.getItem(g('LS_DRAFT'));
    const beforeJson = g('JSON.stringify(buildJson())');
    const beforeSaveTimer = g('app')._saveTimer;
    sel.value = '33'; sel.dispatch('change');
    hp.value = '123456'; hp.dispatch('input');
    g('tlApplyFieldChange')('lowHpThreshold', 33);
    g('tlApplyFieldChange')('charHp', 123456);
    g('tlApplyFieldChange')('fastCheck', 'false');
    if (tlOf().lowHpThreshold !== 30 || tlOf().charHp !== 20000) throw new Error('直接改低血阈值 / 角色血量后应被锁回内置默认 30 / 20000');
    if (tlOf().fastCheck !== true) throw new Error('直接改 fastCheck 后应被锁回内置默认 true');
    if (g('app')._saveTimer !== beforeSaveTimer) throw new Error('改调试项不应排策略自动保存');
    if (g('JSON.stringify(buildJson())') !== beforeJson) throw new Error('改调试项不应改动策略模型');
    if (dom.localStorage.getItem(g('LS_DRAFT')) !== beforeDraft) throw new Error('改调试项不应写策略草稿');
    // 手动改内存字段后再归一化（模拟重新加载）：仍回内置默认
    tlOf().lowHpThreshold = 33; tlOf().charHp = 123456; tlOf().damageNumberMode = 'ocr'; tlOf().checkDelayTimes = {};
    g('tlNormalizeInPlace')();
    if (tlOf().lowHpThreshold !== 30 || tlOf().charHp !== 20000 || tlOf().damageNumberMode !== 'color'
      || JSON.stringify(tlOf().checkDelayTimes) !== '{"钟离":1400}') throw new Error('重新归一化后调试字段应回内置默认');
    // 手动落一次 LS_TIMELINE：确认写出的仍是内置默认值
    g('saveTlSettings')(tlOf());
    const savedLs = JSON.parse(dom.localStorage.getItem(g('LS_TIMELINE')) || 'null');
    if (!savedLs || savedLs.lowHpThreshold !== 30 || savedLs.charHp !== 20000 || savedLs.fastCheck !== true) {
      throw new Error('LS_TIMELINE 里落盘的调试字段应为内置默认值');
    }
    return '主设置区无调试项；按钮 hidden 但 DOM/handler/弹窗保留；弹窗控件 disabled；旧值与直接篡改均锁回内置默认且不写策略草稿';
  } finally {
    g('closeModal')(null);
    const tl = tlOf();
    for (const [k, v] of Object.entries(saved)) tl[k] = JSON.parse(JSON.stringify(v));
    tlClearTimers();
    tlRenderForTest([]);
  }
});

/* v0.19 检测 / 索敌调试项（Q35 弹窗约定：只放「调试用选项…」，主设置区不出现）
 * v0.43：blockCheckBeforeBattleSeconds 已从调试锁解出 → 移出此表，改为主设置卡「战斗结束检测」分组的用户可编辑字段（见下方 TL_V043_USER_FIELDS） */
const TL_V043_USER_FIELDS = ['blockCheckBeforeBattleSeconds'];
const TL_V019_DEBUG_FIELDS = [
  'fightFinishDetect', 'fastCheck', 'fastCheckParams', 'checkAfterSwitchAvatar', 'skipFightEndCheckWhenEnemyVisible',
  'checkPaimonEnabled', 'checkPaimonMs', 'rotateFind', 'rotaryFactor',
  'checkBeforeBurst', 'isFirstCheck', 'checkDelayMs', 'checkDelayTimes', 'checkDetectMs',
  'combatTargeting', 'lockLostWaitMs', 'damageNumberMode', 'targetingIntervalMs',
];
/** v0.19 起不再单独显示的旧控件（CheckTime / CheckNames 保留在模型里、由 fastCheckParams 覆盖） */
const TL_V019_REMOVED_UI_FIELDS = ['checkTimeMs', 'checkNames', 'checkZhongliDelayMs'];

check('v0.31：隐藏的调试弹窗（DOM/handler 保留）按 BGI 分组包含全部控件、默认值显示正确、全部禁用不可编辑；旧值 / 直接改值均锁回默认', () => {
  const saved = JSON.parse(JSON.stringify(g('normalizeTlSettings')(tlOf())));
  try {
    Object.assign(tlOf(), g('tlDefaultSettings')());
    g('tlNormalizeInPlace')();
    const pane = tlRenderForTest([]);
    const html = pane.innerHTML;
    for (const f of [...TL_V019_DEBUG_FIELDS, ...TL_V019_REMOVED_UI_FIELDS]) {
      if (html.includes(`data-field="${f}"`)) throw new Error('主设置区不应出现调试项字段：' + f);
    }
    // v0.43：blockCheckBeforeBattleSeconds 是用户可见可编辑的主设置（不再藏在调试弹窗）：主设置卡有、启用、默认显示 1
    for (const f of TL_V043_USER_FIELDS) {
      const el = pane.querySelector(`[data-kind="tl"][data-field="${f}"]`);
      if (!el) throw new Error('v0.43：主设置区应出现已解锁的字段：' + f);
      if (el.hasAttribute('disabled') || el.readOnly === true) throw new Error('v0.43：主设置字段必须可编辑（不能 disabled/readonly）：' + f);
      if (String(el.value) !== '1') throw new Error('v0.43：主设置字段默认显示应为 1：' + f + ' 实际 ' + el.value);
    }
    const dbgBtn = pane.querySelector('[data-act="tl-debug-settings"]');
    if (!dbgBtn || !dbgBtn.hasAttribute('hidden')) throw new Error('「调试用选项…」按钮应保留在 DOM 且 hidden');
    clickAct('tl-debug-settings');
    if (!g('isModalOpen')()) throw new Error('保留的「调试用选项」处理器应仍能打开 #modal 弹窗');
    const bodyEl = dom.window.$('modalBody');
    const body = bodyEl.innerHTML;
    if (!body.includes('战斗结束检测相关设置') || !body.includes('战斗中视觉识别配置')) {
      throw new Error('调试弹窗缺少「战斗结束检测相关设置 / 战斗中视觉识别配置」两个分组标题');
    }
    if (!/采用本编辑器内置的默认战斗设置/.test(body) || !/已锁定，不可修改/.test(body)) {
      throw new Error('调试弹窗正文应说明采用内置默认值且当前已锁定不可修改');
    }
    if (/改动会重新模拟/.test(body)) throw new Error('锁定状态下调试弹窗不应再提示“改动会重新模拟”');
    const q = (f) => bodyEl.querySelector(`[data-kind="tl"][data-field="${f}"]`);
    for (const f of [...TL_V019_DEBUG_FIELDS, 'lowHpThreshold', 'charHp']) {
      if (!body.includes(`data-kind="tl" data-field="${f}"`)) throw new Error('调试弹窗里缺少字段：' + f);
      const el = q(f);
      if (!el) throw new Error('调试弹窗里找不到控件：' + f);
      if (!el.hasAttribute('disabled')) throw new Error('锁定状态下调试弹窗控件应为 disabled：' + f);
    }
    for (const f of TL_V019_REMOVED_UI_FIELDS) {
      if (body.includes(`data-field="${f}"`)) throw new Error('旧控件不应再单独显示：' + f);
    }
    for (const f of TL_V043_USER_FIELDS) {
      if (body.includes(`data-field="${f}"`)) throw new Error('v0.43：已解锁为主设置的字段不应再出现在隐藏调试弹窗：' + f);
    }
    const val = (f) => String(q(f).value);
    const expectVal = (f, want) => {
      if (val(f) !== String(want)) throw new Error(`调试弹窗默认值不对：${f} 应为 ${JSON.stringify(want)}，实际 ${JSON.stringify(val(f))}`);
    };
    for (const f of ['fightFinishDetect', 'fastCheck', 'checkAfterSwitchAvatar', 'checkPaimonEnabled', 'rotateFind', 'combatTargeting', 'isFirstCheck']) expectVal(f, 'true');
    for (const f of ['skipFightEndCheckWhenEnemyVisible', 'checkBeforeBurst']) expectVal(f, 'false');
    expectVal('fastCheckParams', '0.4');
    expectVal('rotaryFactor', '12');
    expectVal('damageNumberMode', 'color');
    expectVal('targetingIntervalMs', '50');
    expectVal('checkDelayTimes', '钟离,1.4;');
    expectVal('lowHpThreshold', '30');
    expectVal('charHp', '20000');
    // 模型毫秒 → UI 秒（0.4 / 0.2 / 0.4 / 0.5）
    expectVal('checkDelayMs', '0.4');
    expectVal('checkPaimonMs', '0.2');
    expectVal('checkDetectMs', '0.4');
    expectVal('lockLostWaitMs', '0.5');
    // 旧 LS 里篡改过调试字段：重新加载 / 归一化后全部回内置默认
    const tampered = g('normalizeTlSettings')({
      lowHpThreshold: 33, charHp: 123456, fastCheck: false, checkAfterSwitchAvatar: false,
      blockCheckBeforeBattleSeconds: 2.5, rotaryFactor: 13, targetingIntervalMs: 200,
      checkPaimonMs: 330, checkDelayMs: 1250, checkDetectMs: 50, lockLostWaitMs: 2500,
      damageNumberMode: 'ocr', rotateFind: false, skipFightEndCheckWhenEnemyVisible: true,
      fastCheckParams: '0.25;钟离', checkDelayTimes: { '钟离': 1400, '白术': 400 },
    });
    for (const [k, v] of Object.entries({
      lowHpThreshold: 30, charHp: 20000, fastCheck: true, checkAfterSwitchAvatar: true,
      blockCheckBeforeBattleSeconds: 2.5, // v0.43：已解锁为用户设置 → 旧存档里的用户值 2.5 真实保留（不再锁回 1）
      rotaryFactor: 12, targetingIntervalMs: 50,
      checkPaimonMs: 200, checkDelayMs: 400, checkDetectMs: 400, lockLostWaitMs: 500,
      damageNumberMode: 'color', rotateFind: true, skipFightEndCheckWhenEnemyVisible: false,
      fastCheckParams: '0.4', checkTimeMs: 400,
    })) {
      if (tampered[k] !== v) throw new Error('旧存档里的调试字段 ' + k + ' 应强制锁回内置默认 ' + JSON.stringify(v) + '，实际 ' + JSON.stringify(tampered[k]));
    }
    if (JSON.stringify(tampered.checkDelayTimes) !== '{"钟离":1400}') throw new Error('旧存档 checkDelayTimes 应强制锁回 {钟离:1400}');
    if (JSON.stringify(tampered.checkNames) !== '[]') throw new Error('旧存档 checkNames 应强制锁回空数组');
    // 直接派发事件 / 直接调写回函数：归一化仍强制回默认；不写策略草稿、不改策略
    const beforeDraft = dom.localStorage.getItem(g('LS_DRAFT'));
    const beforeJson = g('JSON.stringify(buildJson())');
    const beforeSaveTimer = g('app')._saveTimer;
    for (const [f, v, ev] of [['fastCheck', 'false', 'change'], ['rotaryFactor', '99', 'input'], ['damageNumberMode', 'ocr', 'change'], ['fastCheckParams', '0.25;钟离', 'input']]) {
      const el = q(f);
      el.value = String(v);
      el.dispatch(ev);
      g('tlApplyFieldChange')(f, v);
    }
    // v0.43：blockCheckBeforeBattleSeconds 在主设置卡可编辑 → 事件派发/写回真实生效：2.5 保留；超范围 99 按 0–10 钳到 10；最终设回 2.5 供后面 LS 检查
    {
      const mainBlk = pane.querySelector('[data-kind="tl"][data-field="blockCheckBeforeBattleSeconds"]');
      if (!mainBlk) throw new Error('v0.43：主设置区找不到可编辑的 blockCheckBeforeBattleSeconds 控件');
      mainBlk.value = '2.5'; mainBlk.dispatch('input');
      g('tlApplyFieldChange')('blockCheckBeforeBattleSeconds', 2.5);
      if (tlOf().blockCheckBeforeBattleSeconds !== 2.5) throw new Error('v0.43：主设置 block=2.5 写回应真实生效，实际 ' + JSON.stringify(tlOf().blockCheckBeforeBattleSeconds));
      mainBlk.value = '99'; mainBlk.dispatch('input');
      g('tlApplyFieldChange')('blockCheckBeforeBattleSeconds', 99);
      if (tlOf().blockCheckBeforeBattleSeconds !== 10) throw new Error('v0.43：主设置 block=99 应钳到 10，实际 ' + JSON.stringify(tlOf().blockCheckBeforeBattleSeconds));
      mainBlk.value = '2.5'; mainBlk.dispatch('input');
      g('tlApplyFieldChange')('blockCheckBeforeBattleSeconds', 2.5);
      if (tlOf().blockCheckBeforeBattleSeconds !== 2.5) throw new Error('v0.43：主设置 block 设回 2.5 失败，实际 ' + JSON.stringify(tlOf().blockCheckBeforeBattleSeconds));
    }
    for (const [k, v] of Object.entries({ fastCheck: true, rotaryFactor: 12, damageNumberMode: 'color', fastCheckParams: '0.4', checkTimeMs: 400, blockCheckBeforeBattleSeconds: 2.5 })) {
      if (tlOf()[k] !== v) throw new Error('改调试项后 ' + k + ' 应为 ' + JSON.stringify(v) + '（锁定项回内置默认；v0.43 解锁的 block 保留用户值），实际 ' + JSON.stringify(tlOf()[k]));
    }
    if (g('app')._saveTimer !== beforeSaveTimer) throw new Error('改调试项不应排策略自动保存');
    if (g('JSON.stringify(buildJson())') !== beforeJson) throw new Error('改调试项不应改动策略模型');
    if (dom.localStorage.getItem(g('LS_DRAFT')) !== beforeDraft) throw new Error('改调试项不应写策略草稿');
    // 手动落 LS_TIMELINE：写出的仍是默认值（不是被拒绝的输入）
    g('saveTlSettings')(tlOf());
    const savedLs = JSON.parse(dom.localStorage.getItem(g('LS_TIMELINE')) || 'null');
    if (!savedLs) throw new Error('调试项没有写进 LS_TIMELINE');
    for (const [k, v] of Object.entries({ lowHpThreshold: 30, charHp: 20000, fastCheck: true, blockCheckBeforeBattleSeconds: 2.5, rotaryFactor: 12, damageNumberMode: 'color', fastCheckParams: '0.4' })) {
      if (JSON.stringify(savedLs[k]) !== JSON.stringify(v)) throw new Error('LS_TIMELINE 里的 ' + k + ' 应为 ' + JSON.stringify(v) + '（锁定项=内置默认；v0.43 解锁的 block=用户值 2.5），实际：' + JSON.stringify(savedLs[k]));
    }
    if (savedLs._result || savedLs._axes || savedLs._computing || savedLs._simKey) throw new Error('LS_TIMELINE 不应保存模拟结果 / 内存字段');
    // 弹窗再次渲染仍显示内置默认值（不出现 [object Object]）
    const again = g('tlDebugSettingsBodyHtml')();
    for (const s of [
      'data-field="checkDelayMs" value="0.4"',
      'data-field="checkPaimonMs" value="0.2"',
      'data-field="checkDetectMs" value="0.4"',
      'data-field="lockLostWaitMs" value="0.5"',
      'data-field="checkDelayTimes" value="钟离,1.4;"',
      'data-field="fastCheckParams" value="0.4"',
    ]) {
      if (!again.includes(s)) throw new Error('调试弹窗渲染秒 / 文本字段不对，缺少：' + s);
    }
    if (again.includes('[object Object]')) throw new Error('调试弹窗把对象 / 数组渲染成了 [object Object]');
    if (!/<option value="true" selected>是<\/option>/.test(again)) throw new Error('fastCheck 默认 true 时「是」没有被选中');
    if (!/<option value="color" selected>颜色识别<\/option>/.test(again)) throw new Error('伤害数字识别模式默认 color 时没有选中「颜色识别」');
    if (again.includes('data-field="blockCheckBeforeBattleSeconds"')) throw new Error('v0.43：blockCheckBeforeBattleSeconds 已移出隐藏调试弹窗渲染');
    return '弹窗含其余 18 个检测 / 视觉识别字段 + 低血阈值 / 角色血量；默认值显示正确；全部 disabled；旧存档与直接改值均锁回内置默认且不写策略草稿；block 秒数在主设置卡可编辑（2.5 真实生效、99 钳到 10、入 LS）';
  } finally {
    g('closeModal')(null);
    const tl = tlOf();
    for (const [k, v] of Object.entries(saved)) tl[k] = JSON.parse(JSON.stringify(v));
    tlClearTimers();
    tlRenderForTest([]);
  }
});

check('v0.31 设置归一化：新默认 28/30/35、4/5/6；调试字段锁定（旧存档 / 篡改回内置默认）；旧 OCR 值保留；内部解锁通道保留旧语义', () => {
  const norm = (raw) => g('normalizeTlSettings')(raw);
  const normU = (raw) => g('normalizeTlSettings')(raw, { allowDebugOverrides: true });
  const d = norm({});
  const TL_DEFAULTS = {
    fightFinishDetect: true, fastCheck: true, fastCheckParams: '0.4', checkTimeMs: 400,
    checkAfterSwitchAvatar: true, skipFightEndCheckWhenEnemyVisible: false,
    blockCheckBeforeBattleSeconds: 1, checkPaimonEnabled: true, checkPaimonMs: 200,
    rotateFind: true, rotaryFactor: 12, checkBeforeBurst: false, isFirstCheck: true,
    checkDelayMs: 400, checkDetectMs: 400, combatTargeting: true,
    lockLostWaitMs: 500, targetingIntervalMs: 50, damageNumberMode: 'color',
    // v0.31 发布默认
    ocr: { min: 28, avg: 30, max: 35 }, ancient: { min: 4, avg: 5, max: 6 },
    lowHpThreshold: 30, charHp: 20000,
  };
  for (const [k, v] of Object.entries(TL_DEFAULTS)) {
    if (JSON.stringify(d[k]) !== JSON.stringify(v)) throw new Error(`默认值不对：${k} 应为 ${JSON.stringify(v)}，实际 ${JSON.stringify(d[k])}`);
  }
  if (JSON.stringify(d.checkDelayTimes) !== '{"钟离":1400}') throw new Error('checkDelayTimes 默认应为 {钟离:1400}，实际 ' + JSON.stringify(d.checkDelayTimes));
  if (!Array.isArray(d.checkNames) || d.checkNames.length) throw new Error('checkNames 默认应为空数组');
  if (Object.prototype.hasOwnProperty.call(d, 'checkZhongliDelayMs')) throw new Error('旧字段 checkZhongliDelayMs 不应再出现在归一化结果里');
  // 旧存档已有 OCR / ancient 旧值：保留（缺字段才补新默认）
  const oldRange = norm({ ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 } });
  if (JSON.stringify(oldRange.ocr) !== '{"min":50,"avg":65,"max":80}' || JSON.stringify(oldRange.ancient) !== '{"min":50,"avg":55,"max":60}') {
    throw new Error('旧存档已有 OCR / ancient 旧值不应被新默认覆盖：' + JSON.stringify({ ocr: oldRange.ocr, ancient: oldRange.ancient }));
  }
  if (JSON.stringify(norm({ ocr: {}, ancient: {} }).ocr) !== '{"min":28,"avg":30,"max":35}' || JSON.stringify(norm({ ocr: {}, ancient: {} }).ancient) !== '{"min":4,"avg":5,"max":6}') {
    throw new Error('旧存档 OCR / ancient 缺子字段时应补新默认 28/30/35、4/5/6');
  }
  // v0.31 调试字段锁定：旧 LS 里改过的全部调试字段 → 归一化后强制回内置默认；主设置 / 视图旧值保留
  const TAMPER = {
    lowHpThreshold: 33, charHp: 123456, fastCheck: false, rotateFind: false,
    checkAfterSwitchAvatar: false, skipFightEndCheckWhenEnemyVisible: true,
    blockCheckBeforeBattleSeconds: 2.5, checkPaimonEnabled: false, checkPaimonMs: 330,
    rotaryFactor: 13, checkBeforeBurst: true, isFirstCheck: false,
    checkDelayMs: 1250, checkDetectMs: 50, lockLostWaitMs: 2500, targetingIntervalMs: 200,
    damageNumberMode: 'ocr', combatTargeting: false, fightFinishDetect: false,
    fastCheckParams: '0.25;钟离', checkDelayTimes: { '钟离': 1400, '白术': 400 },
    ocr: { min: 50, avg: 65, max: 80 }, ancient: { min: 50, avg: 55, max: 60 },
    ping: { min: 120, avg: 130, max: 140 }, durationSec: 30, seed: 'x',
  };
  const locked = norm(TAMPER);
  const TL_LOCKED = Object.assign({}, TL_DEFAULTS);
  delete TL_LOCKED.ocr;
  delete TL_LOCKED.ancient;
  delete TL_LOCKED.blockCheckBeforeBattleSeconds; // v0.43：blockCheckBeforeBattleSeconds 已从调试锁解出，成为用户可视可编辑设置（0–10s，默认 1）
  for (const [k, v] of Object.entries(TL_LOCKED)) {
    if (JSON.stringify(locked[k]) !== JSON.stringify(v)) throw new Error(`旧存档调试字段 ${k} 应强制锁回内置默认 ${JSON.stringify(v)}，实际 ${JSON.stringify(locked[k])}`);
  }
  // v0.43：解锁的 blockCheckBeforeBattleSeconds 在旧存档里真实保留用户值（默认路径，无内部标记）；并受 0–10 钳制
  if (locked.blockCheckBeforeBattleSeconds !== 2.5) throw new Error('v0.43：blockCheckBeforeBattleSeconds 已解锁为用户设置：旧存档里的用户值 2.5 应保留，实际 ' + JSON.stringify(locked.blockCheckBeforeBattleSeconds));
  for (const [inp, want] of [[0, 0], [0.5, 0.5], [1, 1], [2.5, 2.5], [10, 10], [99, 10], [-1, 0], [10.01, 10]]) {
    const got = norm({ blockCheckBeforeBattleSeconds: inp }).blockCheckBeforeBattleSeconds;
    if (got !== want) throw new Error(`v0.43：默认路径 blockCheckBeforeBattleSeconds=${inp} 应归一化为 ${want}，实际 ${JSON.stringify(got)}`);
  }
  if (norm({ blockCheckBeforeBattleSeconds: 10, fastCheck: false, rotateFind: false }).fastCheck !== true || norm({ blockCheckBeforeBattleSeconds: 10, fastCheck: false }).rotateFind !== true) {
    throw new Error('v0.43：解锁只针对 blockCheckBeforeBattleSeconds，其它调试字段仍应锁回默认');
  }
  if (JSON.stringify(locked.checkDelayTimes) !== '{"钟离":1400}' || JSON.stringify(locked.checkNames) !== '[]') throw new Error('旧存档 checkDelayTimes / checkNames 应锁回内置默认');
  if (locked._allowDebugOverrides !== undefined) throw new Error('锁定路径不应带内部解锁标记');
  if (JSON.stringify(locked.ocr) !== '{"min":50,"avg":65,"max":80}' || locked.ping.min !== 120 || locked.durationSec !== 30 || locked.seed !== 'x') {
    throw new Error('锁定只应作用于调试字段，不应改主设置 / 视图字段的旧值');
  }
  // 原始对象伪造 _allowDebugOverrides 不能绕过锁定
  const injected = norm(Object.assign({}, TAMPER, { _allowDebugOverrides: true }));
  if (injected.fastCheck !== true || injected.damageNumberMode !== 'color' || injected._allowDebugOverrides !== undefined) {
    throw new Error('旧 LS 伪造 _allowDebugOverrides 不应绕过锁定');
  }
  // 旧本地存档缺字段补新默认；调试字段即使缺 / 被改也回内置默认
  const legacy = norm({ fastCheck: false, rotateFind: false, checkDelayTimes: {}, ping: { min: 120, avg: 130, max: 140 } });
  if (legacy.fastCheck !== true || legacy.rotateFind !== true) throw new Error('旧存档里的调试布尔值应强制锁回内置默认 true');
  if (JSON.stringify(legacy.checkDelayTimes) !== '{"钟离":1400}') throw new Error('旧存档显式空 checkDelayTimes 应强制锁回默认 {钟离:1400}');
  if (legacy.ping.min !== 120) throw new Error('旧存档已有主设置 ping 不应被覆盖');
  if (legacy.checkPaimonMs !== 200 || legacy.lockLostWaitMs !== 500 || legacy.targetingIntervalMs !== 50) {
    throw new Error('旧存档缺字段时应补新默认值');
  }
  if (JSON.stringify(legacy.ocr) !== '{"min":28,"avg":30,"max":35}' || JSON.stringify(legacy.ancient) !== '{"min":4,"avg":5,"max":6}') {
    throw new Error('旧存档缺 OCR / ancient 字段时应补 v0.31 新默认');
  }
  // 内部解锁通道（仅测试）：被锁定字段原有归一化语义全部保留
  if (normU({ fastCheckParams: '0.25' }).checkTimeMs !== 250) throw new Error('解锁通道：fastCheckParams=0.25 应覆盖 checkTimeMs 为 250');
  if (normU({ fastCheckParams: '', checkTimeMs: 250 }).checkTimeMs !== 250) throw new Error('解锁通道：fastCheckParams 没有数字时应使用 checkTimeMs');
  if (normU({ fastCheckParams: 'x'.repeat(1200) }).fastCheckParams.length !== 1000) throw new Error('解锁通道：fastCheckParams 应截断到 1000');
  const n = normU({
    blockCheckBeforeBattleSeconds: 99, rotaryFactor: 99, lockLostWaitMs: -1, targetingIntervalMs: 5,
    damageNumberMode: 'nope', fastCheck: 0, rotateFind: true, skipFightEndCheckWhenEnemyVisible: true,
    fastCheckParams: '2;钟离',
    checkDelayTimes: { 钟离: '1400.6', 白术: -5, 坏: 'abc' },
    checkZhongliDelayMs: 999, _result: { huge: true }, _computing: true,
  });
  for (const [k, v] of Object.entries({
    blockCheckBeforeBattleSeconds: 10, rotaryFactor: 13, lockLostWaitMs: 0, targetingIntervalMs: 10,
    damageNumberMode: 'color', fastCheck: false, skipFightEndCheckWhenEnemyVisible: false,
  })) {
    if (n[k] !== v) throw new Error(`解锁通道 clamp / 枚举 / 互斥不对：${k} 应为 ${v}，实际 ${n[k]}`);
  }
  if (n.checkTimeMs !== 2000) throw new Error('解锁通道：fastCheckParams=2 应覆盖 checkTimeMs 为 2000，实际 ' + n.checkTimeMs);
  if (JSON.stringify(n.checkNames) !== '["钟离"]') throw new Error('解锁通道：fastCheckParams 人名应成为 checkNames：' + JSON.stringify(n.checkNames));
  if (n.checkZhongliDelayMs !== undefined) throw new Error('旧字段 checkZhongliDelayMs 应被丢弃');
  if (n._result !== undefined || n._computing !== undefined) throw new Error('_ 开头的内存字段（除解锁标记）应被丢弃');
  if (JSON.stringify(n.checkDelayTimes) !== '{"钟离":1401,"白术":0}') {
    throw new Error('解锁通道：checkDelayTimes 对象应按毫秒取整 / 非负 / 丢弃非法项：' + JSON.stringify(n.checkDelayTimes));
  }
  const fromText = normU({ checkDelayTimes: '钟离,1.4;白术,0.4' });
  if (JSON.stringify(fromText.checkDelayTimes) !== '{"钟离":1400,"白术":400}') {
    throw new Error('解锁通道：checkDelayTimes 秒文本应 ×1000 转毫秒：' + JSON.stringify(fromText.checkDelayTimes));
  }
  if (normU({ rotateFind: false, skipFightEndCheckWhenEnemyVisible: true }).skipFightEndCheckWhenEnemyVisible !== true) {
    throw new Error('解锁通道：未开启旋转寻敌时「敌人可见跳过」应保留 true');
  }
  if (normU({ combatTargeting: null }).combatTargeting !== true) throw new Error('解锁通道：combatTargeting=null 应回退默认 true');
  if (normU({ combatTargeting: false }).combatTargeting !== false) throw new Error('解锁通道：combatTargeting=false 应保留 false');
  return '新默认 / 旧 OCR 保留 / 旧存档调试字段锁定回默认 / 主设置保留 / 内部解锁通道旧语义 全部通过';
});

check('v0.31 默认值接入模拟：FastCheck 默认开启 → 产生 fast 检测；篡改 fastCheck=false 仍被锁回开启；内部解锁通道显式关闭后不产生', () => {
  const mk = (opts) => g('createAction')(opts);
  const attack = mk({ name: '打一下', type: 8, action: 'attack', ensureCast: false });
  attack.index = 88001;
  attack.conditionText = 't < 0.2';
  const wait = mk({ name: '等待', type: 9, action: 'wait(0.35)', ensureCast: false });
  wait.index = 99001;
  wait.conditionText = '';
  const strategy = { info: { name: 'v0.31 默认值测试' }, actions: [attack, wait] };
  const team = ['钟离', '芙宁娜', '枫原万叶', '玛薇卡'];
  // 默认路径：使用 v0.31 新默认（OCR 28/30/35、古树 4/5/6、FastCheck 开启）
  const base = { durationSec: 6, seed: 12345, ping: { min: 80, avg: 80, max: 80 } };
  const settings = g('normalizeTlSettings')(base);
  if (JSON.stringify(settings.ocr) !== '{"min":28,"avg":30,"max":35}' || JSON.stringify(settings.ancient) !== '{"min":4,"avg":5,"max":6}') {
    throw new Error('默认模拟设置应使用新 OCR / ancient 默认：' + JSON.stringify({ ocr: settings.ocr, ancient: settings.ancient }));
  }
  const res = g('tlSimulate')({ strategy, team, settings });
  if (!res || res.ok === false) throw new Error('默认设置下模拟失败：' + (res && res.error));
  const fastOn = res.events.filter(e => e.type === 'BattleEndCheck' && e.reason === 'fast');
  if (!fastOn.length) throw new Error('默认 FastCheck 开启（内置默认口径），应产生 fast 检测事件');
  // 旧存档 / 直接篡改 fastCheck=false → 归一化锁回 true，引擎仍按开启处理
  const lockedSettings = g('normalizeTlSettings')(Object.assign({}, base, { fastCheck: false, fastCheckParams: '', checkTimeMs: 1 }));
  if (lockedSettings.fastCheck !== true || lockedSettings.fastCheckParams !== '0.4' || lockedSettings.checkTimeMs !== 400) {
    throw new Error('篡改的 fastCheck / fastCheckParams / checkTimeMs 应被锁回内置默认：' + JSON.stringify({ fastCheck: lockedSettings.fastCheck, params: lockedSettings.fastCheckParams, checkTimeMs: lockedSettings.checkTimeMs }));
  }
  const stillOn = g('tlSimulate')({ strategy, team, settings: lockedSettings });
  if (!stillOn || stillOn.ok === false) throw new Error('锁定设置下模拟失败：' + (stillOn && stillOn.error));
  const fastStill = stillOn.events.filter(e => e.type === 'BattleEndCheck' && e.reason === 'fast');
  if (!fastStill.length) throw new Error('篡改 fastCheck=false 被锁回 true 后，引擎仍应产生 fast 检测事件');
  // 内部解锁通道（仅测试 / 未来恢复）：显式关闭 FastCheck 后不产生 fast 检测
  const offSettings = g('normalizeTlSettings')(Object.assign({}, base, { fastCheck: false }), { allowDebugOverrides: true });
  if (offSettings.fastCheck !== false) throw new Error('内部解锁通道应允许 fastCheck=false');
  const off = g('tlSimulate')({ strategy, team, settings: offSettings });
  if (!off || off.ok === false) throw new Error('显式关闭 FastCheck 后模拟失败：' + (off && off.error));
  const fastOff = off.events.filter(e => e.type === 'BattleEndCheck' && e.reason === 'fast');
  if (fastOff.length || off.summary.fastCheckCount) {
    throw new Error(`内部解锁通道显式关闭 FastCheck 后不应产生 fast 检测事件：${fastOff.length} / summary ${off.summary.fastCheckCount}`);
  }
  return `默认路径产生 ${fastOn.length} 次 fast 检测；篡改 fastCheck=false 仍锁回开启（${fastStill.length} 次）；内部解锁通道关闭后 0 次`;
});

check('v0.19：设置卡片底部有「将设置重置回默认值」与「重新从策略同步命座并重置充能」按钮（含 tooltip 说明）', () => {
  const pane = tlRenderForTest(['芙宁娜', '枫原万叶', '钟离', '纳西妲']);
  const html = pane.innerHTML;
  const resetBtn = pane.querySelector('[data-act="tl-reset-defaults"]');
  const syncBtn = pane.querySelector('[data-act="tl-sync-cons"]');
  if (!resetBtn) throw new Error('缺少「将设置重置回默认值」按钮');
  if (!resetBtn.textContent.includes('将设置重置回默认值')) throw new Error('重置按钮文案不对：' + resetBtn.textContent);
  if (!/不重置角色命座/.test(resetBtn.getAttribute('title') || '') || !/充能/.test(resetBtn.getAttribute('title') || '')) {
    throw new Error('重置按钮 tooltip 应写清不重置命座 / 充能：' + resetBtn.getAttribute('title'));
  }
  if (!syncBtn) throw new Error('缺少「重新从策略同步命座并重置充能」按钮');
  if (!syncBtn.textContent.includes('重新从策略同步命座并重置充能')) throw new Error('同步按钮文案不对：' + syncBtn.textContent);
  const syncTitle = syncBtn.getAttribute('title') || '';
  if (!/200%/.test(syncTitle) || !/不包含充能效率信息/.test(syncTitle)) throw new Error('同步按钮 tooltip 不对：' + syncTitle);
  if (!/将设置重置回默认值/.test(html) || !/重新从策略同步命座并重置充能/.test(html)) throw new Error('卡片 HTML 里缺少两个按钮文案');
  tlRenderForTest([]);
  const emptyHtml = dom.window.$('paneTimeline').innerHTML;
  if (!emptyHtml.includes('data-act="tl-reset-defaults"')) throw new Error('未选队伍时也应能重置默认设置');
  return '两个按钮 / 文案 / tooltip 均存在；未选队伍时重置按钮仍在';
});

check('v0.19：「将设置重置回默认值」确认后除 cons/er/traveler/zoom/collapsed 外全部恢复默认', () => {
  const saved = JSON.parse(JSON.stringify(g('normalizeTlSettings')(tlOf())));
  try {
    tlRenderForTest(['芙宁娜', '枫原万叶', '钟离', '纳西妲']);
    const tl0 = tlOf();
    // 预置一组非默认值 + 需要保留的字段
    tl0.cons = { '钟离': 6 };
    tl0.er = { '钟离': 300 };
    tl0.travelerGender = '空';
    tl0.travelerElement = 5;
    tl0.zoom = 2.5;
    tl0.collapsed = { buff: true, cd: false, diag: true };
    tl0.ping = { min: 120, avg: 130, max: 140 };
    tl0.fastCheck = false;
    tl0.blockCheckBeforeBattleSeconds = 5;
    tl0.damageNumberMode = 'disable';
    tl0.checkDelayTimes = {};
    tl0.lowHpThreshold = 33;
    tl0._result = { ok: true };
    tl0._simKey = 'old';
    // 第一次：弹确认框，点「取消」不应重置
    clickAct('tl-reset-defaults');
    if (!g('isModalOpen')()) throw new Error('点「将设置重置回默认值」应弹确认框');
    if (!$('modalTitle').innerHTML.includes('将设置重置回默认值')) throw new Error('确认框标题不对：' + $('modalTitle').innerHTML);
    if (!/除角色命座、充能、旅行者设置外/.test($('modalBody').innerHTML)) throw new Error('确认框文案应说明不重置项');
    $('modalFoot').children.find(b => b.textContent === '取消').click();
    if (g('isModalOpen')()) throw new Error('点「取消」应关闭确认框');
    if (tlOf().fastCheck !== false) throw new Error('点「取消」不应重置设置');
    // 第二次：确认重置
    clickAct('tl-reset-defaults');
    $('modalFoot').children.find(b => b.textContent === '恢复默认值').click();
    if (g('isModalOpen')()) throw new Error('确认后应关闭确认框');
    const def = g('normalizeTlSettings')({});
    const after = g('normalizeTlSettings')(tlOf());
    const KEEP = ['cons', 'er', 'travelerGender', 'travelerElement', 'zoom', 'collapsed'];
    for (const k of Object.keys(def)) {
      if (KEEP.includes(k)) continue;
      if (JSON.stringify(after[k]) !== JSON.stringify(def[k])) {
        throw new Error(`重置后 ${k} 应为默认值 ${JSON.stringify(def[k])}，实际 ${JSON.stringify(after[k])}`);
      }
    }
    // 保留项原样保留
    if (JSON.stringify(tlOf().cons) !== '{"钟离":6}') throw new Error('重置不应清掉命座：' + JSON.stringify(tlOf().cons));
    if (JSON.stringify(tlOf().er) !== '{"钟离":300}') throw new Error('重置不应清掉充能：' + JSON.stringify(tlOf().er));
    if (tlOf().travelerGender !== '空' || tlOf().travelerElement !== 5) throw new Error('重置不应改旅行者设置');
    if (tlOf().zoom !== 2.5) throw new Error('重置不应改缩放');
    if (JSON.stringify(tlOf().collapsed) !== '{"buff":true,"cd":false,"diag":true}') throw new Error('重置不应改折叠状态：' + JSON.stringify(tlOf().collapsed));
    // 旧模拟缓存清掉 + 强制重新模拟
    if (tlOf()._result !== undefined) throw new Error('重置应清掉旧模拟结果缓存');
    if (tlOf()._simKey !== '') throw new Error('重置应作废旧模拟缓存键（_simKey=""）');
    if (!g('app')._tlSimTimer) throw new Error('重置后应排一次重新模拟');
    // 已写 LS_TIMELINE
    const savedLs = JSON.parse(dom.localStorage.getItem(g('LS_TIMELINE')) || 'null');
    if (!savedLs) throw new Error('重置后应写 LS_TIMELINE');
    if (savedLs.fastCheck !== def.fastCheck || savedLs.blockCheckBeforeBattleSeconds !== def.blockCheckBeforeBattleSeconds) {
      throw new Error('LS_TIMELINE 里的设置不是默认值');
    }
    if (savedLs._result || savedLs._simKey) throw new Error('LS_TIMELINE 不应保存模拟缓存 / 内存字段');
    return '确认后 19 项设置恢复默认；cons/er/traveler/zoom/collapsed 保留；缓存作废并重新模拟';
  } finally {
    g('closeModal')(null);
    const tl = tlOf();
    for (const [k, v] of Object.entries(saved)) tl[k] = JSON.parse(JSON.stringify(v));
    tlClearTimers();
    tlRenderForTest([]);
  }
});

check('v0.19：「重新从策略同步命座并重置充能」清空 cons/er，读取回退策略命座 / 默认 200% 并重新模拟', () => {
  const saved = JSON.parse(JSON.stringify(g('normalizeTlSettings')(tlOf())));
  try {
    const team = ['芙宁娜', '枫原万叶', '钟离', '纳西妲'];
    tlRenderForTest(team);
    const tl0 = tlOf();
    tl0.cons = { '钟离': 6, '芙宁娜': 2 };
    tl0.er = { '钟离': 300, '芙宁娜': 250 };
    clickAct('tl-sync-cons');
    if (Object.keys(tlOf().cons || {}).length) throw new Error('同步后 cons 应清空：' + JSON.stringify(tlOf().cons));
    if (Object.keys(tlOf().er || {}).length) throw new Error('同步后 er 应清空：' + JSON.stringify(tlOf().er));
    const derived = Number(g('consLevelOf')(g('state').strategy.actions, '钟离')) || 0;
    if (g('tlSettingValue')('cons.钟离') !== derived) throw new Error('命座读取应回退到策略推导值 ' + derived + '，实际 ' + g('tlSettingValue')('cons.钟离'));
    if (g('tlSettingValue')('er.钟离') !== 200) throw new Error('充能读取应回退到默认 200%，实际 ' + g('tlSettingValue')('er.钟离'));
    // 面板已重建：充能控件显示 200
    const erInput = dom.window.$('paneTimeline').querySelector('[data-kind="tl"][data-field="er.钟离"]');
    if (!erInput) throw new Error('重建后的面板缺少充能控件');
    if (erInput.value !== '200') throw new Error('重建后充能控件应显示默认 200，实际 ' + erInput.value);
    // 强制重新模拟
    if (tlOf()._simKey !== '' || !g('app')._tlSimTimer) throw new Error('同步后应作废缓存并排一次重新模拟');
    return 'cons/er 已清空；命座回退策略推导、充能回退 200；面板重建并重新模拟';
  } finally {
    g('closeModal')(null);
    const tl = tlOf();
    for (const [k, v] of Object.entries(saved)) tl[k] = JSON.parse(JSON.stringify(v));
    tlClearTimers();
    tlRenderForTest([]);
  }
});

﻿check('v0.31：主设置区 OCR / 古树默认显示 28/30/35、4/5/6；转火间隔 title 含定义；新按钮「查看模拟中采用的战斗设置」+ 弹窗只读 BGI 战斗设置项原文（仅 §1 块，SHA-256 钉住）', () => {
  const saved = JSON.parse(JSON.stringify(g('normalizeTlSettings')(tlOf())));
  try {
    Object.assign(tlOf(), g('tlDefaultSettings')());
    g('tlNormalizeInPlace')();
    const pane = tlRenderForTest([]);
    const q = (f) => pane.querySelector(`[data-kind="tl"][data-field="${f}"]`);
    for (const [f, want] of [['ocr.min', '28'], ['ocr.avg', '30'], ['ocr.max', '35'], ['ancient.min', '4'], ['ancient.avg', '5'], ['ancient.max', '6'], ['transfer.min', '3'], ['transfer.avg', '10'], ['transfer.max', '30']]) {
      const el = q(f);
      if (!el) throw new Error('缺少设置控件：' + f);
      if (String(el.value) !== want) throw new Error(`默认显示不对：${f} 应为 ${want}，实际 ${el.value}`);
    }
    const html = pane.innerHTML;
    if (!html.includes('OCR识别用时（ms）') || !html.includes('古树检测用时（ms）')) throw new Error('主设置区缺少 OCR / 古树检测用时标题');
    // 转火间隔：三个输入框的 title 都要含新定义，且不再说“重生”
    const trGroup = q('transfer.avg').closest('.tl-set-group');
    if (!trGroup) throw new Error('找不到转火间隔设置组');
    for (const k of ['transfer.min', 'transfer.avg', 'transfer.max']) {
      // range() 把 title 放在包着输入框的 <label> 上（鼠标移到对应输入框时提示）
      const lab = q(k).closest('label');
      const t = (lab && lab.getAttribute('title')) || q(k).getAttribute('title') || '';
      if (!t.includes('由于敌人被击败，导致需要转移攻击目标的间隔')) throw new Error(`转火间隔 ${k} 的 title 应包含定义「由于敌人被击败，导致需要转移攻击目标的间隔」：` + t);
      if (!t.includes('范围 1–60')) throw new Error(`转火间隔 ${k} 的 title 应包含范围 1–60：` + t);
      if (/重生/.test(t)) throw new Error(`转火间隔 ${k} 的 title 不应再提“重生”：` + t);
    }
    // 新按钮：在「时间轴模拟设置」卡片内、可见、文字严格
    const viewBtn = pane.querySelector('[data-act="tl-view-battle-settings"]');
    if (!viewBtn) throw new Error('缺少「查看模拟中采用的战斗设置」按钮');
    if (viewBtn.hasAttribute('hidden')) throw new Error('「查看模拟中采用的战斗设置」按钮不应隐藏');
    if (viewBtn.textContent.trim() !== '查看模拟中采用的战斗设置') throw new Error('新按钮文字必须严格为「查看模拟中采用的战斗设置」，实际：' + viewBtn.textContent);
    const card = viewBtn.closest('.card');
    if (!card || !card.innerHTML.includes('时间轴模拟设置')) throw new Error('新按钮应位于「时间轴模拟设置」区域');
    // UI 文案不解释默认值原因（高配置 / 低配置 / 暴露极限 / 真机实测）——内嵌原文除外（弹窗内原文单独验证）
    if (/高配置|低配置|暴露极限|真机实测/.test(html)) throw new Error('时间轴模拟设置 UI 不应出现默认值调整原因（高配置/低配置/暴露极限/真机实测）');
    clickAct('tl-view-battle-settings');
    if (!g('isModalOpen')()) throw new Error('点「查看模拟中采用的战斗设置」应打开 #modal 弹窗');
    if ($('modalTitle').textContent.trim() !== '模拟中采用的默认战斗设置') throw new Error('弹窗标题不对：' + $('modalTitle').textContent);
    const bodyEl = $('modalBody');
    const body = bodyEl.innerHTML;
    const pre = bodyEl.querySelector('pre.tl-default-settings-doc');
    if (!pre) throw new Error('弹窗正文缺少只读 <pre class="tl-default-settings-doc">');
    if (pre.getAttribute('contenteditable') !== null) throw new Error('<pre> 不应可编辑（contenteditable）');
    if (bodyEl.querySelector('input, textarea, select')) throw new Error('弹窗内不应有可编辑控件（input/textarea/select）');
    const raw = g('TL_DEFAULT_BATTLE_SETTINGS_TEXT');
    if (typeof raw !== 'string' || raw.length < 250) throw new Error('内嵌 BGI 块常量 TL_DEFAULT_BATTLE_SETTINGS_TEXT 缺失或过短');
    if (pre.textContent !== raw) throw new Error('弹窗 <pre> 的文本与内嵌 BGI 块常量不逐字一致');
    if (pre.innerHTML !== g('esc')(raw)) throw new Error('弹窗 <pre> 未按 HTML 转义（innerHTML 应等于 esc(BGI 块)）');
    // 弹窗只展示 §1 代码块内的 BGI 战斗设置项原文：以开始标记开头、以结束标记结尾、含两行标记
    const BLOCK_START = '----------BGI的战斗设置项开始----------';
    const BLOCK_END = '----------BGI的战斗设置项结束----------';
    if (!raw.startsWith(BLOCK_START)) throw new Error('内嵌常量必须以 BGI 开始标记开头');
    if (!raw.endsWith(BLOCK_END)) throw new Error('内嵌常量必须以 BGI 结束标记结尾');
    if (raw.split(BLOCK_START).length !== 2 || raw.split(BLOCK_END).length !== 2) throw new Error('BGI 开始/结束标记必须各恰好出现 1 次');
    for (const needle of ['战斗结束检测相关设置', '自动检测战斗结束：开启', '更快触发战斗结束检查参数：0.4', '旋转寻找敌人位置：开启（旋转速度条拉到最右边，再往左拉一格）', '检查战斗结束的延时：0.4;钟离,1.4;', '战斗中视觉识别配置', '战斗中持续索敌: 开启', '伤害数字识别模式：颜色识别', '索敌识别间隔（毫秒）：50']) {
      if (!raw.includes(needle)) throw new Error('内嵌 BGI 块缺少关键设置项：' + needle);
    }
    // 不应夹带文档标题 / 映射表 / §2.1 v0.31 发布默认 / OCR·古树 / 原因等冗余内容
    for (const bad of ['唯一权威口径', 'BGI 设置项 → 编辑器字段映射', 'v0.31 发布默认', 'OCR识别用时', '古树检测用时', '默认战斗设置原文', '调整原因', '映射表', '§', '原因']) {
      if (raw.includes(bad)) throw new Error('弹窗 BGI 块不应包含冗余内容：' + bad);
    }
    if (!bodyEl.innerHTML.includes('以下为编辑器内采用的 BGI 战斗设置项，当前版本暂不提供编辑')) throw new Error('弹窗缺少简短提示（编辑器内采用的 BGI 战斗设置项，当前版本暂不提供编辑）');
    // BGI 块 SHA-256 钉住（= 交付时从默认战斗设置原文 §1 提取的 BGI 块；归档后仍可校验）
    const sha = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    const PINNED = '81fc6a7f5cafaa45a5ed7311e3cb7d28dec0c35e85b5be29b2f2756a41713ee8';
    if (sha !== PINNED) throw new Error('内嵌 BGI 块 SHA-256 与钉住值不一致：' + sha + '，期望 ' + PINNED);
    // 如显式提供原文路径（交付时用 DEFAULT_SETTINGS_DOC 传入），提取其中 BGI 块与内嵌常量逐字比对（不硬编码归档路径）
    const docArg = process.env.DEFAULT_SETTINGS_DOC;
    if (docArg) {
      if (!fs.existsSync(docArg)) throw new Error('DEFAULT_SETTINGS_DOC 指向的文件不存在：' + docArg);
      const docText = fs.readFileSync(docArg, 'utf8');
      // 只从围栏代码块中提取：文档正文可能内联提到两行标记的名字（如 v0.31 说明），不能全文 indexOf
      const hits = [...docText.matchAll(/```[^\r\n]*\r?\n(----------BGI的战斗设置项开始----------[\s\S]*?----------BGI的战斗设置项结束----------)\r?\n```/g)];
      if (hits.length !== 1) throw new Error('DEFAULT_SETTINGS_DOC 原文应恰好命中 1 个含 BGI 标记的围栏代码块（正文内联标记不算），实际 ' + hits.length);
      const extracted = hits[0][1];
      if (!extracted.startsWith(BLOCK_START) || !extracted.endsWith(BLOCK_END)) throw new Error('BGI 代码块内标记应位于块首尾');
      if (extracted.split(BLOCK_START).length !== 2 || extracted.split(BLOCK_END).length !== 2) throw new Error('BGI 代码块内开始/结束标记应各恰好出现 1 次');
      if (extracted !== raw) throw new Error('从 DEFAULT_SETTINGS_DOC 提取出的 BGI 块与内嵌常量不逐字一致');
    }
    if (bodyEl.querySelector('button')) throw new Error('弹窗正文内不应有按钮（按钮应在 #modalFoot）');
    // 底部「关闭」按钮可关闭
    const closeBtn = $('modalFoot').children.find(b => b.textContent === '关闭');
    if (!closeBtn) throw new Error('弹窗底部缺少「关闭」按钮');
    closeBtn.click();
    if (g('isModalOpen')()) throw new Error('点「关闭」后弹窗应关闭');
    return `OCR 28/30/35、古树 4/5/6、转火默认 3/10/30 与定义 title 正确；新按钮 / 标题 / 只读 pre / 仅 BGI 块（${raw.length} 字符 / ${Buffer.byteLength(raw, 'utf8')} 字节，无冗余）/ 转义 / SHA-256 / 关闭 均通过`;
  } finally {
    g('closeModal')(null);
    const tl = tlOf();
    for (const [k, v] of Object.entries(saved)) tl[k] = JSON.parse(JSON.stringify(v));
    tlClearTimers();
    tlRenderForTest([]);
  }
});

check('Q36：充能 0–500 / 时长 10–600 / 转火 1–60，越界输入被 clamp 到边界', () => {
  const tl0 = tlOf();
  const saved = { er: JSON.parse(JSON.stringify(tl0.er || {})), durationSec: tl0.durationSec, transfer: { ...tl0.transfer } };
  try {
    const pane = tlRenderForTest(['芙宁娜', '枫原万叶', '钟离', '纳西妲']);
    const q = (f) => pane.querySelector(`[data-kind="tl"][data-field="${f}"]`);
    const er = q('er.芙宁娜');
    if (!er) throw new Error('缺少元素充能效率输入框');
    if (er.getAttribute('min') !== '0' || er.getAttribute('max') !== '500') {
      throw new Error(`充能 input 范围应为 0–500，实际 ${er.getAttribute('min')}–${er.getAttribute('max')}`);
    }
    const dur = q('durationSec');
    if (!dur) throw new Error('缺少模拟持续时间输入框');
    if (dur.getAttribute('min') !== '10' || dur.getAttribute('max') !== '600') {
      throw new Error(`时长 input 范围应为 10–600，实际 ${dur.getAttribute('min')}–${dur.getAttribute('max')}`);
    }
    for (const k of ['transfer.min', 'transfer.avg', 'transfer.max']) {
      const el = q(k);
      if (!el) throw new Error('缺少转火间隔输入框：' + k);
      if (el.getAttribute('min') !== '1' || el.getAttribute('max') !== '60') {
        throw new Error(`转火 input 范围应为 1–60（${k}），实际 ${el.getAttribute('min')}–${el.getAttribute('max')}`);
      }
    }
    const setNum = (f, v) => { const el = q(f); el.value = String(v); el.dispatch('input'); };
    setNum('er.芙宁娜', 999);
    if (tlOf().er['芙宁娜'] !== 500) throw new Error('充能 999 应被 clamp 到 500，实际 ' + tlOf().er['芙宁娜']);
    setNum('er.芙宁娜', -5);
    if (tlOf().er['芙宁娜'] !== 0) throw new Error('充能 -5 应被 clamp 到 0，实际 ' + tlOf().er['芙宁娜']);
    setNum('durationSec', 1);
    if (tlOf().durationSec !== 10) throw new Error('时长 1 应被 clamp 到 10，实际 ' + tlOf().durationSec);
    setNum('durationSec', 9999);
    if (tlOf().durationSec !== 600) throw new Error('时长 9999 应被 clamp 到 600，实际 ' + tlOf().durationSec);
    setNum('transfer.min', 0);
    if (tlOf().transfer.min !== 1) throw new Error('转火最小值 0 应被 clamp 到 1，实际 ' + tlOf().transfer.min);
    setNum('transfer.max', 999);
    if (tlOf().transfer.max !== 60) throw new Error('转火最大值 999 应被 clamp 到 60，实际 ' + tlOf().transfer.max);
    const tr = tlOf().transfer;
    if (!(tr.min <= tr.avg && tr.avg <= tr.max)) throw new Error('转火间隔应保持 min ≤ avg ≤ max');
    return '范围 0–500 / 10–600 / 1–60；越界输入均被 clamp';
  } finally {
    const tl = tlOf();
    tl.er = saved.er;
    tl.durationSec = saved.durationSec;
    tl.transfer = saved.transfer;
    tlClearTimers();
    tlRenderForTest([]);
  }
});

check('Q37：虚拟受击 / 被击败段的红色系 class、tooltip flags 翻译（图例已按 Q42 移除）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  try {
    tl0._axes = {
      durationMs: 120000,
      rows: [{
        lane: 'action', char: '芙宁娜', charName: '芙宁娜', segments: [
          { startMs: 1000, endMs: 3000, labelSegs: ['（虚拟）受击', '重受击'], flags: ['hitstun', 'heavy'], tooltip: { title: '（虚拟）受击 · 重受击', lines: ['伤害 70%'] } },
          { startMs: 4000, endMs: 5000, labelSegs: ['（虚拟）受击', '轻受击'], flags: ['hitstun', 'light'] },
          { startMs: 6000, endMs: 7000, labelSegs: ['被击败'], flags: ['death'] },
          { startMs: 8000, endMs: 9000, labelSegs: ['护盾免伤'], flags: ['shield'] },
        ],
      }],
    };
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    if (!wrap.querySelector('.tl-seg-hitstun.tl-seg-hitstun-heavy')) throw new Error('重受击段缺少 tl-seg-hitstun / tl-seg-hitstun-heavy class');
    if (!wrap.querySelector('.tl-seg-hitstun.tl-seg-hitstun-light')) throw new Error('轻受击段缺少 tl-seg-hitstun / tl-seg-hitstun-light class');
    if (!wrap.querySelector('.tl-seg-death')) throw new Error('被击败段缺少 tl-seg-death class');
    if (!wrap.querySelector('.tl-seg-shield')) throw new Error('护盾免伤标记缺少 tl-seg-shield class');
    const chartHtml = wrap.innerHTML;
    // Q42 / R-U3：图表上方不再有「红色段 = 模拟器凑出的…」图例；差异提醒只保留在受击段 tooltip
    if (chartHtml.includes('红色段 = 模拟器凑出的')) throw new Error('图表 HTML 不应再包含「红色段 = 模拟器凑出的…」图例文案（Q42）');
    if (chartHtml.includes('tl-legend')) throw new Error('图表不应再渲染 .tl-legend 图例节点（Q42）');
    // tooltip 的 flags 翻译表
    const title = g('tlSegTitle')({ labelSegs: ['x'], flags: ['hitstun', 'heavy', 'light', 'death', 'shield', 'invincible', 'superarmor'], tooltip: {} });
    for (const s of ['（虚拟）受击（模拟）', '重受击', '轻受击', '被击败', '护盾免伤', '无敌免伤', '霸体']) {
      if (!title.includes(s)) throw new Error('tooltip flags 翻译缺少：' + s + '（实际：' + title.replace(/\n/g, ' | ') + '）');
    }
    if (!/差异/.test(title)) throw new Error('受击段 tooltip 应包含模拟机制差异提醒');
    // index.html 不参与 test_ui 的脚本加载：样式直接在模板里查
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    for (const cls of ['.tl-seg-hitstun{', '.tl-seg-hitstun-heavy', '.tl-seg-hitstun-light', '.tl-seg-death']) {
      if (!css.includes(cls)) throw new Error('index.html 缺少样式：' + cls);
    }
    for (const cls of ['.tl-legend', '.tl-legend-swatch', '.tl-row-char', '.tl-lbl-char']) {
      if (css.includes(cls)) throw new Error('index.html 不应再有已删除的样式：' + cls + '（Q42 / Q41）');
    }
    return '受击 / 被击败段 class、tooltip 翻译与差异提醒都在；图例与角色空行样式已移除';
  } finally {
    tlOf()._axes = savedAxes;
    g('tlRenderChart')();
  }
});

/* ---------------- 动作轴预览 v0.10：Q40 / Q41 / Q42 ---------------- */

/** 从 index.html 的 CSS 文本里取某个选择器块的声明内容（只用于断言样式约束，不做真实样式计算） */
function tlCssBlock(css, selector) {
  const escSel = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(escSel + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
}

check('Q40/R-U1：时间尺主刻度 + 子刻度 + 主刻度竖线层；缩放只重画刻度 / 竖线，不重建段 DOM', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  try {
    tl0.zoom = 1;
    tl0._axes = {
      durationMs: 120000,
      rows: [{
        lane: 'action', char: '芙宁娜', charName: '芙宁娜', segments: [
          { startMs: 1000, endMs: 3000, labelSegs: ['E', '元素战技'], flags: [] },
        ],
      }],
    };
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const ticks = wrap.querySelectorAll('.tl-tick');
    const minors = wrap.querySelectorAll('.tl-tick-minor');
    if (!ticks.length) throw new Error('时间尺缺少主刻度 .tl-tick');
    if (!minors.length) throw new Error('时间尺缺少子刻度 .tl-tick-minor');
    // 主刻度：带数字 + data-step；0 秒必须有刻度
    for (const t of ticks) {
      if (!/\d/.test(t.textContent)) throw new Error('主刻度应显示数字（实际「' + t.textContent + '」）');
      if (!t.getAttribute('data-step')) throw new Error('主刻度缺少 data-step 属性');
      if (t.getAttribute('style') == null || !/left:/.test(t.getAttribute('style'))) throw new Error('主刻度缺少 left 定位');
    }
    if (parseFloat(ticks[0].textContent) !== 0) throw new Error('第一个主刻度应为 0 秒，实际「' + ticks[0].textContent + '」');
    // 子刻度：短标记、不标数字
    for (const m of minors) {
      if (m.textContent.trim() !== '') throw new Error('子刻度不应显示数字（实际「' + m.textContent + '」）');
      if (minors.length < (ticks.length - 1) * 4) throw new Error('主刻度之间应有 4 条子刻度');
    }
    // 竖线层：存在、在每个主刻度位置各一条、数量 = 主刻度数
    const gl = wrap.querySelector('.tl-gridlines');
    if (!gl) throw new Error('缺少主刻度竖线层 .tl-gridlines');
    const vlines = wrap.querySelectorAll('.tl-vline');
    if (vlines.length !== ticks.length) throw new Error(`竖线数量（${vlines.length}）应等于主刻度数量（${ticks.length}）`);
    // 竖线层必须在段内容下层、不拦截鼠标（index.html 里查 CSS 文本）
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    const glDecl = tlCssBlock(css, '.tl-gridlines');
    if (!/pointer-events\s*:\s*none/.test(glDecl)) throw new Error('.tl-gridlines 应设 pointer-events:none（不拦截鼠标）');
    if (!/inset\s*:\s*0/.test(glDecl)) throw new Error('.tl-gridlines 应设 inset:0（高度 100% 贯穿全部轴）');
    const zGrid = Number((glDecl.match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
    const zRow = Number((tlCssBlock(css, '.tl-row').match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
    if (!Number.isFinite(zGrid) || !Number.isFinite(zRow) || !(zGrid < zRow)) {
      throw new Error(`.tl-gridlines 的 z-index（${zGrid}）应低于 .tl-row 的 z-index（${zRow}）`);
    }
    // 缩放：主刻度步长变化（px/秒 大 → 步长变小）、竖线随刻度重画、段 DOM 不重建
    const segBefore = wrap.querySelector('.tl-seg');
    if (!segBefore) throw new Error('渲染后应至少有一个段节点');
    const stepBefore = Number(ticks[0].getAttribute('data-step'));
    g('tlSetZoom')(4);
    const wrap4 = dom.window.$('tlChartWrap');
    const ticks4 = wrap4.querySelectorAll('.tl-tick');
    const step4 = Number(ticks4[0].getAttribute('data-step'));
    if (!(step4 < stepBefore)) throw new Error(`放大后主刻度步长应变小（${stepBefore}s → ${step4}s）`);
    if (wrap4.querySelectorAll('.tl-vline').length !== ticks4.length) throw new Error('缩放后竖线数量应与主刻度数量一致');
    if (wrap4.querySelector('.tl-seg') !== segBefore) throw new Error('缩放不应重建段 DOM（段节点引用变化了）');
    g('tlSetZoom')(0.4);
    const wrapSmall = dom.window.$('tlChartWrap');
    const ticksSmall = wrapSmall.querySelectorAll('.tl-tick');
    const stepSmall = Number(ticksSmall[0].getAttribute('data-step'));
    if (!(stepSmall > step4)) throw new Error(`缩小后主刻度步长应变大（${step4}s → ${stepSmall}s）`);
    if (wrapSmall.querySelector('.tl-seg') !== segBefore) throw new Error('缩放不应重建段 DOM（段节点引用变化了）');
    if (wrapSmall.querySelectorAll('.tl-vline').length !== ticksSmall.length) throw new Error('缩小后竖线数量应与主刻度数量一致');
    // 短时长 + 小缩放的边界：按 px 选出的步长可能比整个时长还大 → 至少保留 0 与下一个主刻度（不能只剩一个 0 秒刻度）
    tl0._axes = { durationMs: 10000, rows: [] };
    g('tlRenderChart')();
    const wrapShort = dom.window.$('tlChartWrap');
    const ticksShort = wrapShort.querySelectorAll('.tl-tick');
    if (ticksShort.length < 2) throw new Error(`10s 时长 / 0.4× 缩放下至少应有 2 个主刻度，实际 ${ticksShort.length}`);
    if (parseFloat(ticksShort[0].textContent) !== 0 || !(parseFloat(ticksShort[1].textContent) > 0)) {
      throw new Error('短时长主刻度应包含 0 与下一个正数刻度');
    }
    return `主刻度步长 1× ${stepBefore}s → 4× ${step4}s → 0.4× ${stepSmall}s；竖线数=主刻度数；段 DOM 未重建；短时长刻度 ${ticksShort.length} 个`;
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q41/R-U2：角色名独立列（.tl-charname 跨该角色全部轴行）、角色组 .tl-cgrp 与粗分隔线，不再有角色空行', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0._axes = tlSynthP5Axes();     // 芙宁娜 6 行 / 枫原万叶 1 行
    tl0.collapsed = {};
    g('tlRenderChart')();
    let wrap = dom.window.$('tlChartWrap');
    // ① 不再输出只放角色名的空行
    if (wrap.querySelector('.tl-row-char')) throw new Error('不应再渲染角色名空行 .tl-row-char');
    if (wrap.querySelector('.tl-lbl-char')) throw new Error('不应再渲染角色名空标签 .tl-lbl-char');
    // ② 每个角色一个角色名列（名字 + 完整 title）
    const names = wrap.querySelectorAll('.tl-labels .tl-charname');
    if (names.length !== 2) throw new Error(`角色名列数量应为 2，实际 ${names.length}`);
    if (names[0].textContent !== '芙宁娜') throw new Error('第一个角色名列文本应为「芙宁娜」，实际「' + names[0].textContent + '」');
    if (names[1].textContent !== '枫原万叶') throw new Error('第二个角色名列文本应为「枫原万叶」，实际「' + names[1].textContent + '」');
    for (const n of names) {
      if (n.getAttribute('title') !== n.textContent) throw new Error('角色名列 title 应为完整角色名');
      if (!n.getAttribute('style') || !/border-left-color:/.test(n.getAttribute('style'))) throw new Error('角色名列应有元素色左边框');
    }
    // ③ 左右两列都按角色分组：组数 = 角色数；左右逐行对齐（组内轴行数一致、角色名列高 = 行数 × 20px）
    const leftGroups = wrap.querySelectorAll('.tl-labels .tl-cgrp');
    const rightGroups = wrap.querySelectorAll('.tl-canvas .tl-cgrp');
    if (leftGroups.length !== 2) throw new Error(`左列角色组数应为 2，实际 ${leftGroups.length}`);
    if (rightGroups.length !== 2) throw new Error(`右列角色组数应为 2，实际 ${rightGroups.length}`);
    for (let i = 0; i < leftGroups.length; i++) {
      const laneLabels = leftGroups[i].querySelectorAll('.tl-lbl-lane');
      const laneRows = rightGroups[i].querySelectorAll('.tl-row');
      if (laneLabels.length !== laneRows.length) {
        throw new Error(`角色组 ${i} 左右行数不一致：左 ${laneLabels.length} / 右 ${laneRows.length}`);
      }
      const name = leftGroups[i].querySelector('.tl-charname');
      const h = laneRows.length * 20;
      if (!name.getAttribute('style').includes(`height:${h}px`)) {
        throw new Error(`角色名列高度应为可见轴行数 × 20px = ${h}px，实际 ${name.getAttribute('style')}`);
      }
    }
    // ④ 折叠的行在左右两列同时不占高度（组行数、角色名列高同步减少）
    tl0.collapsed = { buff: true };
    g('tlRenderChart')();
    wrap = dom.window.$('tlChartWrap');
    const f = wrap.querySelector('.tl-canvas .tl-cgrp[data-char="芙宁娜"]');
    if (!f) throw new Error('折叠后应仍能找到芙宁娜的角色组');
    if (f.querySelectorAll('.tl-row').length !== 4) throw new Error('折叠增益轴后芙宁娜组应只剩 4 行（动作 / 指令 / CD×2）');
    const fName = wrap.querySelector('.tl-labels .tl-cgrp[data-char="芙宁娜"] .tl-charname');
    if (!fName.getAttribute('style').includes('height:80px')) throw new Error('折叠后角色名列高度应同步变成 80px');
    // ⑤ index.html：组间 2px 粗分隔线、角色名列 / 竖线层 / 子刻度样式存在
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    const cgrpBorder = css.match(/\.tl-cgrp\+\.tl-cgrp[^}]*border-top\s*:\s*2px/);
    if (!cgrpBorder) throw new Error('index.html 缺少角色组之间 border-top:2px 的粗分隔线样式');
    const cgrpDecl = tlCssBlock(css, '.tl-cgrp');
    if (!cgrpDecl) throw new Error('index.html 缺少 .tl-cgrp 样式');
    for (const cls of ['.tl-charname', '.tl-gridlines', '.tl-vline', '.tl-tick-minor']) {
      if (!css.includes(cls)) throw new Error('index.html 缺少样式：' + cls);
    }
    return '每角色一个 .tl-charname（跨行、元素色左边框）；左右 .tl-cgrp 行数逐行对齐；折叠同步；组间 2px 粗线';
  } finally {
    tl0._axes = savedAxes;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q42/R-U3/R-H14：图表不再有受击图例；摘要不再显示「最低血量」；受击 tooltip 差异提醒保留', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    tl0._result = null;
    tl0._axes = {
      durationMs: 60000,
      summary: { actionCount: 3, shieldCoverPct: 84, lowestHpPct: 42 },
      rows: [{
        lane: 'action', char: '芙宁娜', charName: '芙宁娜', segments: [
          { startMs: 1000, endMs: 2000, labelSegs: ['（虚拟）受击'], flags: ['hitstun'] },
        ],
      }],
    };
    g('tlRenderChart')();
    g('tlRenderSummary')();
    const chartHtml = dom.window.$('tlChartWrap').innerHTML;
    if (chartHtml.includes('红色段 = 模拟器凑出的')) throw new Error('图表 HTML 不应再包含「红色段 = 模拟器凑出的」图例文案');
    const sumHtml = dom.window.$('tlSummary').innerHTML;
    if (sumHtml.includes('最低血量')) throw new Error('摘要不应再显示「最低血量」（R-H14）');
    if (!sumHtml.includes('护盾覆盖')) throw new Error('摘要应保留「护盾覆盖」（pct 仍被其它字段使用）');
    // 受击段的差异提醒只保留在 tooltip
    const title = g('tlSegTitle')({ labelSegs: ['（虚拟）受击'], flags: ['hitstun'] });
    if (!/差异/.test(title)) throw new Error('受击段 tooltip 应仍包含模拟机制差异提醒');
    return '图表无受击图例；摘要无最低血量但保留护盾覆盖；受击 tooltip 差异提醒仍在';
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

check('v0.42：摘要不展示治疗/扣血/生命之契（底层字段正值、两入口），其余统计完整且无空卡或0替代', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    const summary = {
      actionCount: 120, commandCount: 150, eCount: 8, qCount: 4, hitCount: 140, effectHitCount: 17,
      switchCount: 20, checkCount: 10, retryCount: 0, idleMs: 1234,
      enemyAttackCount: 96, lightHitCount: 80, heavyHitCount: 16, interruptedCount: 3,
      shieldCoverPct: 70, death: { char: '芙宁娜', tMs: 95000 }, eCdResetCount: 1, qNotReadyCount: 2,
      resourceChangeCount: 5, hitlagCount: 2, hitlagFrames: 7, missCount: 4, reactionCount: 3,
      enemyAttackDelayCount: 2, enemyAttackFrozenFrames: 12, enemyAttackOverloadFrames: 18,
      enemyFreezeCount: 1, enemyOverloadDelayCount: 1,
      // 真实事件聚合出的底层兼容字段全部给正值，证明不是“因为数值为0才没显示”。
      healCount: 12, healPct: 68.6, drainCount: 96, drainPct: 208,
      bolGainCount: 2, bolGainPct: 65, bolConsumeCount: 3, bolConsumePct: 22.5,
      // Q42 已删除字段也混入：任何一项被绑定回 DOM 都会让本用例失败。
      lowestHpPct: 42,
    };
    const expected = [
      ['动作数', '120'], ['指令数', '150'], ['E 释放', '8'], ['Q 释放', '4'], ['命中', '140'], ['效果命中', '17'],
      ['切人', '20'], ['检测', '10'], ['重试', '0'], ['空转', '1.2s'], ['受击', '96'], ['轻受击', '80'], ['重受击', '16'],
      ['打断', '3'], ['护盾覆盖', '70%'], ['死亡', '芙宁娜 @ 95.0s'], ['E CD 重置', '1'], ['Q 未就绪', '2'],
      ['资源变化', '5 条'], ['hitlag 冻结', '2 次 / 7 帧'], ['攻击落空', '4 次'], ['元素反应', '3 次'],
      ['敌人攻击后移', '2 次 / 0.5s（冻结 1 次 / 超载 1 次）'],
    ];
    const assertView = (path) => {
      const box = dom.window.$('tlSummary');
      const html = box.innerHTML;
      const text = box.textContent.replace(/\s+/g, ' ').trim();
      if (!html.includes('class="tl-summary"') || !html.includes('class="tl-sumitem"')) throw new Error(`${path}：统计容器/卡片缺失`);
      if (/治疗|扣血|生命之契|最大生命|最低血量/.test(html)) throw new Error(`${path}：摘要仍含血量统计文字：${text}`);
      const actual = [...box.querySelectorAll('.tl-sumitem')].map((el) => [
        el.querySelector('.dim').textContent.trim(), el.querySelector('b').textContent.trim(),
      ]);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`${path}：摘要项目/值不符。\n实际=${JSON.stringify(actual)}\n期望=${JSON.stringify(expected)}`);
      }
      const count = box.querySelectorAll('.tl-summary').length;
      if (count !== 1) throw new Error(`${path}：应恰有1个统计容器，实际 ${count}（不可伪造空卡）`);
    };
    // 入口A：轴聚合 summary（引擎 result 为空）；入口B：引擎 result.summary（axes 为空）。
    tl0._result = null;
    tl0._axes = { durationMs: 60000, summary, rows: [] };
    g('tlRenderSummary')();
    assertView('axes.summary');
    tl0._axes = null;
    tl0._result = { summary: JSON.parse(JSON.stringify(summary)) };
    g('tlRenderSummary')();
    assertView('result.summary');
    return `两入口均保留23项非血量统计；heal/drain/BoL底层字段均正值但DOM无三项/%最大生命/最低血量，无空卡或0替代`;
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tlClearTimers();
    g('tlRenderSummary')();
  }
});

check('指令轴「决策」段渲染对齐（轴聚合口径：cat=决策 / flags=[decision]）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  try {
    tl0._axes = {
      durationMs: 120000,
      rows: [{
        lane: 'command', char: '芙宁娜', charName: '芙宁娜', segments: [
          { startMs: 2000, endMs: 2100, labelSegs: ['决策', '旋转寻敌'], flags: ['decision'], cat: '决策' },
        ],
      }],
    };
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const seg = wrap.querySelector('.tl-seg-command.tl-seg-decision');
    if (!seg) throw new Error('指令轴决策段缺少 tl-seg-decision class');
    if (!seg.getAttribute('title').includes('决策')) throw new Error('决策段 tooltip 缺少「决策」翻译（会显示英文 decision）');
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    if (!css.includes('.tl-seg-decision')) throw new Error('index.html 缺少 .tl-seg-decision 样式');
    return '决策段 class / tooltip 翻译 / 样式已对齐';
  } finally {
    tlOf()._axes = savedAxes;
    g('tlRenderChart')();
  }
});

/* ---------------- v0.22：开场处理并入首个决策段 + 决策段 Q 就绪快照（用户 2026-12-11） ---------------- */

/** 合成角色表（只用 key/name，不依赖真实数据） */
const tlV022Chars = (keys) => keys.map((k, i) => ({ key: k, name: k, el: 0, slot: i }));
/** 取某轴行的段 */
const tlV022RowSegs = (axes, lane, ch) => {
  const row = axes.rows.find((r) => r.lane === lane && r.char === ch);
  return row ? row.segments : [];
};
/** 段 tooltip 全文（title + lines） */
const tlV022Txt = (seg) => String((seg.tooltip && seg.tooltip.title) || '') + '\n'
  + ((seg.tooltip && Array.isArray(seg.tooltip.lines)) ? seg.tooltip.lines.join('\n') : '');
/** 某轴行上的决策段 */
const tlV022DecSegs = (axes, ch) => tlV022RowSegs(axes, 'command', ch).filter((s) => (s.flags || []).includes('decision'));

check('v0.22①：开场处理并入首个动作前的决策段（不再单独出现「决策 · 启动」）', () => {
  // 合成：startup 0–25ms →（无间隔）首个动作前 25–125ms 切人决策 → 指令 125–1100ms
  const evs = [
    { t: 25, type: 'Decision', tStart: 0, tEnd: 25, reason: 'startup', char: '甲', note: '识别队伍（古树检测用时）+ 开场处理' },
    { t: 125, type: 'Decision', tStart: 25, tEnd: 125, reason: 'switch', char: '乙', switchFrom: '甲', switchTo: '乙', note: '切换到乙' },
    { t: 125, type: 'CommandStart', char: '乙', actionId: 'a1', index: 1, cmdIndex: 0, name: '乙e', priority: 1, condition: '' },
    { t: 1100, type: 'CommandEnd', char: '乙', actionId: 'a1', index: 1, cmdIndex: 0, tMs: 1100, retries: 0, result: 'ok' },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲', '乙']), durationMs: 5000 });
  const jia = tlV022DecSegs(axes, '甲');
  const yi = tlV022DecSegs(axes, '乙');
  // 甲行（startup 所在角色 / 切人下场角色）：只剩一段 [0,125]（= startup 0–25 + 切人决策 25–125），带「含开场处理」
  if (jia.length !== 1) throw new Error(`甲行决策段应为 1 段（开场处理已并入），实际 ${jia.length}：${jia.map((s) => s.startMs + '-' + s.endMs).join(',')}`);
  if (jia[0].startMs !== 0 || jia[0].endMs !== 125) throw new Error(`甲行决策段应为 0–125ms，实际 ${jia[0].startMs}–${jia[0].endMs}`);
  if (!tlV022Txt(jia[0]).includes('含开场处理')) throw new Error('并入后的甲行决策段 tooltip 缺少「含开场处理」：\n' + tlV022Txt(jia[0]));
  // 标题 / 第 2 段保持原决策段的命名（不能变成「决策 · 启动」）
  if (jia[0].labelSegs[0] !== '决策' || jia[0].labelSegs[1] !== '切人识别') throw new Error('并入后的决策段命名应保持「决策 · 切人识别」：' + JSON.stringify(jia[0].labelSegs));
  // 所有决策段里不再出现「原因：启动」
  const allDecTxt = axes.rows.filter((r) => r.lane === 'command')
    .flatMap((r) => r.segments).filter((s) => (s.flags || []).includes('decision')).map(tlV022Txt).join('\n');
  if (allDecTxt.includes('原因：启动')) throw new Error('开场处理不应再单独生成「决策 · 启动」段');
  // 乙行（上场角色 / 切人决策本行）保持原区间 25–125，且不显示开场处理（startup 不在该角色行）
  if (yi.length !== 1 || yi[0].startMs !== 25 || yi[0].endMs !== 125) {
    throw new Error(`乙行决策段应为 1 段 25–125ms，实际 ${yi.map((s) => s.startMs + '-' + s.endMs).join(',')}`);
  }
  if (tlV022Txt(yi[0]).includes('含开场处理')) throw new Error('开场处理只应并入 startup 所在角色行，乙行不应出现「含开场处理」');
  // 旧不变量：决策段不遮挡同角色命令段（命令段优先裁剪）
  for (const row of axes.rows.filter((r) => r.lane === 'command')) {
    const cmds = row.segments.filter((s) => !(s.flags || []).includes('decision'));
    for (const d of row.segments.filter((s) => (s.flags || []).includes('decision'))) {
      for (const c of cmds) {
        if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) {
          throw new Error(`决策段与同角色命令段重叠：${row.char} ${d.startMs}-${d.endMs} vs ${c.startMs}-${c.endMs}`);
        }
      }
    }
  }
  return '甲行 [0,125] 含开场处理且无独立启动段；乙行 [25,125]；决策/命令不重叠';
});

check('v0.22①：无 startup 事件时行为不变（决策段仍从 tStart 开始、无「含开场处理」/无启动诊断）', () => {
  const evs = [
    { t: 125, type: 'Decision', tStart: 25, tEnd: 125, reason: 'switch', char: '乙', switchFrom: '甲', switchTo: '乙' },
    { t: 125, type: 'CommandStart', char: '乙', actionId: 'a1', index: 1, cmdIndex: 0, name: '乙e' },
    { t: 1100, type: 'CommandEnd', char: '乙', actionId: 'a1', index: 1, cmdIndex: 0, tMs: 1100 },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲', '乙']), durationMs: 5000 });
  const jia = tlV022DecSegs(axes, '甲');
  const yi = tlV022DecSegs(axes, '乙');
  if (jia.length !== 1 || jia[0].startMs !== 25 || jia[0].endMs !== 125) {
    throw new Error(`无 startup 时甲行决策段应保持 25–125ms，实际 ${jia.map((s) => s.startMs + '-' + s.endMs).join(',')}`);
  }
  if (tlV022Txt(jia[0]).includes('含开场处理')) throw new Error('无 startup 事件时不应出现「含开场处理」');
  if (yi.length !== 1 || yi[0].startMs !== 25 || yi[0].endMs !== 125) throw new Error('无 startup 时乙行决策段应保持 25–125ms');
  if (axes.diagnostics.some((d) => /开场处理/.test(String(d && d.text)))) throw new Error('无 startup 事件时不应写开场处理相关诊断');
  return '无 startup：甲乙两行都保持 25–125ms、无「含开场处理」、无诊断';
});

check('v0.22①：开场处理与后续决策段之间隔着命令段时回退旧行为并写 info 诊断', () => {
  const evs = [
    { t: 25, type: 'Decision', tStart: 0, tEnd: 25, reason: 'startup', char: '甲' },
    { t: 25, type: 'CommandStart', char: '甲', actionId: 'pre1', index: 0, cmdIndex: 0, name: '战斗前动作' },
    { t: 400, type: 'CommandEnd', char: '甲', actionId: 'pre1', index: 0, cmdIndex: 0, tMs: 400 },
    { t: 500, type: 'Decision', tStart: 450, tEnd: 500, reason: 'check', char: '甲' },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲']), durationMs: 5000 });
  const jia = tlV022DecSegs(axes, '甲');
  const startupSeg = jia.find((s) => tlV022Txt(s).includes('原因：启动'));
  if (!startupSeg) throw new Error('结构异常时应回退旧行为、保留「决策 · 启动」段');
  if (startupSeg.startMs !== 0 || startupSeg.endMs !== 25) throw new Error(`启动段应为 0–25ms，实际 ${startupSeg.startMs}-${startupSeg.endMs}`);
  if (tlV022Txt(startupSeg).includes('含开场处理')) throw new Error('回退旧行为时启动段不应带「含开场处理」');
  const checkSeg = jia.find((s) => tlV022Txt(s).includes('原因：结束检测'));
  if (!checkSeg || checkSeg.startMs !== 450 || checkSeg.endMs !== 500) {
    throw new Error('回退时后续决策段起点不应被提前（仍为 450–500ms）：' + (checkSeg ? checkSeg.startMs + '-' + checkSeg.endMs : '无'));
  }
  if (!axes.diagnostics.some((d) => d && d.level === 'info' && /开场处理/.test(String(d.text)))) {
    throw new Error('回退旧行为时必须写 info 诊断说明原因');
  }
  return '启动段 [0,25] 保留 + 后续决策段 450–500 不变 + info 诊断已写';
});

check('v0.22②：决策段 tooltip 追加 Q 就绪快照（标题帧号 / 就绪 / 未就绪原因 / Q冷却 / 资源门槛）', () => {
  const qSnap = [
    { key: '甲', name: '甲', ready: true, qKind: 'normal', reasons: [], qCdLeftSec: 0, resources: [] },
    { key: '乙', name: '乙', ready: false, qKind: 'normal', reasons: ['cd'], qCdLeftSec: 3.04, resources: [] },
    { key: '丙', name: '丙', ready: false, qKind: 'special', reasons: ['energy', 'resource:战斗意志'], qCdLeftSec: 0,
      resources: [{ name: '战斗意志', zh: '战斗意志', value: 40, max: 200, min: 100 }] },
    { key: '丁', name: '丁', ready: false, qKind: 'normal', reasons: ['dead', 'hitstun', 'variant-forbid', 'weird'], qCdLeftSec: 1.25, resources: [] },
  ];
  const evs = [
    { t: 1275, type: 'Decision', tStart: 1000, tEnd: 1275, reason: 'check', char: '甲', qSnap, qSnapMs: 1275 },
    // qSnapMs 缺失 → 用段 startMs（2000ms → 第 120 帧）
    { t: 2100, type: 'Decision', tStart: 2000, tEnd: 2100, reason: 'no-hit', char: '甲',
      qSnap: [{ key: '甲', name: '甲', ready: true, reasons: [], qCdLeftSec: 0, resources: [] }] },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲', '乙', '丙', '丁']), durationMs: 5000 });
  const segs = tlV022DecSegs(axes, '甲');
  const seg = segs.find((s) => s.startMs === 1000);
  if (!seg) throw new Error('没有 1000–1275ms 的决策段');
  const txt = tlV022Txt(seg);
  // 原有 title / lines 保持
  if (seg.tooltip.title !== '决策 · 结束检测') throw new Error('决策段 title 被改变：' + seg.tooltip.title);
  if (!txt.includes('原因：结束检测')) throw new Error('决策段原有「原因」行丢失：\n' + txt);
  const frame = Math.floor(1275 * 60 / 1000); // 76（与 Q77 指令轴段 frame 口径一致；round 会是 77）
  if (!txt.includes(`Q 就绪（第 ${frame} 帧条件求值时识别）：`)) throw new Error(`缺少 Q 就绪标题 / 帧号（期望第 ${frame} 帧）：\n` + txt);
  if (!txt.includes('甲：就绪')) throw new Error('缺少 ready=true 的「甲：就绪」行：\n' + txt);
  if (!txt.includes('乙：未就绪（Q冷却 3.0s）')) throw new Error('cd 原因 / Q冷却 文案不符（期望「乙：未就绪（Q冷却 3.0s）」）：\n' + txt);
  if (!txt.includes('丙：未就绪（能量不足 · 资源不足（战斗意志）；资源 战斗意志 40/200，门槛 ≥100）')) {
    throw new Error('资源门槛 / resource:<name> 原因文案不符：\n' + txt);
  }
  if (!txt.includes('丁：未就绪（角色不可行动 · 受击硬直 · 变体被禁用 · weird；Q冷却 1.3s）')) {
    throw new Error('dead/hitstun/variant-forbid/未知原因 文案不符：\n' + txt);
  }
  // 4 人每人一行（= 标题 + 4 行，不多不少）
  const qLines = seg.tooltip.lines.filter((l) => /^(甲|乙|丙|丁)：/.test(String(l)));
  if (qLines.length !== 4) throw new Error(`Q 就绪快照应为 4 行角色行，实际 ${qLines.length}：\n${qLines.join('\n')}`);
  // qSnapMs 缺失 → 用段 startMs 算帧号
  const seg2 = segs.find((s) => s.startMs === 2000);
  if (!seg2) throw new Error('没有 2000–2100ms 的决策段');
  if (!tlV022Txt(seg2).includes('Q 就绪（第 120 帧条件求值时识别）：')) {
    throw new Error('qSnapMs 缺失时应回退用段 startMs 算帧号（2000ms → 第 120 帧）：\n' + tlV022Txt(seg2));
  }
  // 端到端：title 属性（tooltip 渲染）也带 Q 就绪快照，且不影响指令段其它 tooltip 字段
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  try {
    tl0._axes = axes;
    g('tlRenderChart')();
    const el = dom.window.$('tlChartWrap').querySelector('.tl-seg-command.tl-seg-decision');
    if (!el) throw new Error('没有渲染出决策段 DOM');
    const title = el.getAttribute('title') || '';
    if (!title.includes('Q 就绪（第 76 帧条件求值时识别）：') || !title.includes('甲：就绪')) {
      throw new Error('决策段 DOM title 缺少 Q 就绪快照：\n' + title);
    }
  } finally {
    tlOf()._axes = savedAxes;
    tlClearTimers();
    g('tlRenderChart')();
  }
  return `Q 就绪标题（第 ${frame} 帧）+ 4 行（就绪/冷却/资源门槛/多原因）+ qSnapMs 缺失回退 + DOM title`;
});

check('v0.22②：qSnap 缺失 / 空数组时决策段 tooltip 完全不变（严格向后兼容）', () => {
  const mk = () => g('tlBuildAxes')([
    { t: 2000, type: 'Decision', tStart: 1900, tEnd: 2000, reason: 'no-hit', char: '甲' },
  ], { chars: tlV022Chars(['甲']), durationMs: 5000 });
  const plain = tlV022DecSegs(mk(), '甲')[0];
  if (!plain) throw new Error('没有决策段');
  const expected = [
    '时间：1.900s – 2.000s',
    '起止帧：第 114 帧 – 第 119 帧（60fps）',
    '类型：决策时间（不是指令执行）',
    '原因：无命中',
    '耗时：0.100s',
  ];
  if (JSON.stringify(plain.tooltip.lines) !== JSON.stringify(expected)) {
    throw new Error('qSnap 缺失时决策段 tooltip.lines 应与旧版逐字一致：\n' + JSON.stringify(plain.tooltip.lines));
  }
  const emptyAx = g('tlBuildAxes')([
    { t: 2000, type: 'Decision', tStart: 1900, tEnd: 2000, reason: 'no-hit', char: '甲', qSnap: [], qSnapMs: 1900 },
  ], { chars: tlV022Chars(['甲']), durationMs: 5000 });
  const emptySeg = tlV022DecSegs(emptyAx, '甲')[0];
  if (JSON.stringify(emptySeg.tooltip.lines) !== JSON.stringify(expected)) {
    throw new Error('qSnap=[] 时决策段 tooltip.lines 应与旧版逐字一致：\n' + JSON.stringify(emptySeg.tooltip.lines));
  }
  const allTxt = emptyAx.rows.flatMap((r) => r.segments).map(tlV022Txt).join('\n');
  if (allTxt.includes('Q 就绪')) throw new Error('qSnap 缺失 / 空数组时不应出现「Q 就绪」');
  return 'qSnap 缺失 / [] 时 tooltip.lines 与旧版逐字一致（无「Q 就绪」）';
});

/* ---------------- v0.23 / Q95：决策段 Q 未就绪资源值（元素充能 / 特殊资源 / 能量门槛） ---------------- */

check('v0.23/Q95①：Q 未就绪行补「元素充能 当前/上限」（普通能量 Q）+ pr[0] 特殊能量门槛 + 资源门槛 + 就绪行仅「就绪」', () => {
  const qSnap = [
    // 普通能量 Q：能量不足；energyMin = 角色级 burstCost → 不重复输出「门槛 ≥上限」
    { key: '甲', name: '甲', ready: false, qKind: 'none', reasons: ['energy'], qCdLeftSec: 0,
      energy: 30, energyMax: 80, burstCost: 80, energyMin: 80, resources: [] },
    // 特殊能量门槛 Q（pr[0]=30 < burstCost=70，瓦雷莎/菲林斯数据）：显示「门槛 ≥30」
    { key: '乙', name: '乙', ready: false, qKind: 'none', reasons: ['energy'], qCdLeftSec: 0,
      energy: 10, energyMax: 70, burstCost: 70, energyMin: 30, resources: [] },
    // 资源门槛 Q（玛薇卡式：无能量门槛 energyMax=0）+ Q 冷却同时存在：资源值仍要显示（含门槛）
    { key: '丙', name: '丙', ready: false, qKind: 'none', reasons: ['cd', 'resource:fighting_spirit'], qCdLeftSec: 2.04,
      energy: 0, energyMax: 0, burstCost: 0, energyMin: null,
      resources: [{ name: 'fighting_spirit', zh: '战斗意志', value: 0, max: 200, min: 100 }] },
    // 就绪角色：即使快照带能量/资源值，也只显示「就绪」
    { key: '丁', name: '丁', ready: true, qKind: 'normal', reasons: [], qCdLeftSec: 0,
      energy: 80, energyMax: 80, burstCost: 80, energyMin: null, resources: [] },
  ];
  const evs = [
    { t: 1275, type: 'Decision', tStart: 1000, tEnd: 1275, reason: 'check', char: '甲', qSnap, qSnapMs: 1275 },
    // 旧快照（没有 energy / energyMin 字段）：与 v0.22 文案逐字兼容，不出现「元素充能」
    { t: 2275, type: 'Decision', tStart: 2000, tEnd: 2275, reason: 'check', char: '戊', qSnapMs: 2275,
      qSnap: [{ key: '戊', name: '戊', ready: false, qKind: 'none', reasons: ['energy'], qCdLeftSec: 0, resources: [] }] },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲', '乙', '丙', '丁', '戊']), durationMs: 5000 });
  const seg = tlV022DecSegs(axes, '甲').find((s) => s.startMs === 1000);
  if (!seg) throw new Error('没有 1000–1275ms 的决策段');
  const txt = tlV022Txt(seg);
  const want = [
    '甲：未就绪（能量不足；元素充能 30/80）',
    '乙：未就绪（能量不足；元素充能 10/70，门槛 ≥30）',
    '丙：未就绪（资源不足（战斗意志）；Q冷却 2.0s；资源 战斗意志 0/200，门槛 ≥100）',
    '丁：就绪',
  ];
  for (const s of want) if (!txt.includes(s)) throw new Error('缺少/不符「' + s + '」：\n' + txt);
  if (txt.includes('丁：就绪（')) throw new Error('就绪角色不应附加能量/资源明细（Q95 验收 3）：\n' + txt);
  const segOld = tlV022DecSegs(axes, '戊').find((s) => s.startMs === 2000);
  if (!segOld) throw new Error('没有 2000–2275ms 的旧快照决策段');
  const txtOld = tlV022Txt(segOld);
  if (!txtOld.includes('戊：未就绪（能量不足）')) throw new Error('旧快照（缺 energy 字段）tooltip 应逐字保持 v0.22 文案：\n' + txtOld);
  if (txtOld.includes('元素充能')) throw new Error('旧快照缺 energy 字段时不应出现「元素充能」（逐字兼容）：\n' + txtOld);
  return '普通能量 30/80 / pr[0] 门槛 ≥30 / 资源+CD 同行 / 旧快照无能量 / 就绪仅「就绪」';
});

/* ---------------- v0.23 / Q96：指令轴决策段图层（决策段 z-index 低于指令段） ---------------- */

/** 取 CSS 里某选择器**全部**规则块的声明（同名选择器可能分多条写，例如 .tl-seg-command 底色与 z-index） */
function tlCssDeclsAll(css, selector) {
  const escSel = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escSel + '\\s*\\{([^}]*)\\}', 'g');
  const out = [];
  let m;
  while ((m = re.exec(css))) out.push(m[1]);
  return out.join(';');
}

check('v0.23/Q96：决策段 z-index 低于同行指令段（极短指令段 tooltip 优先）+ 决策段 class / DOM 断言', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
  const zOf = (decl) => Number((String(decl).match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
  // 规则存在 + 数值关系（静态 CSS，不做真实布局计算——tools/dom.mjs 不支持布局）
  const cmdDecl = tlCssDeclsAll(css, '.tl-seg-command');
  const zCmd = zOf(cmdDecl);
  const decDecl = tlCssDeclsAll(css, '.tl-seg.tl-seg-decision');
  const zDec = zOf(decDecl);
  if (!(zCmd === 2)) throw new Error(`.tl-seg-command 应有 z-index:2（实际 ${zCmd}；声明：${cmdDecl}）`);
  if (!(zDec === 1)) throw new Error(`.tl-seg.tl-seg-decision 应有 z-index:1（实际 ${zDec}；声明：${decDecl}）`);
  if (!(zDec < zCmd)) throw new Error(`决策段 z-index（${zDec}）必须低于指令段（${zCmd}）`);
  // 决策段同时带 .tl-seg-command → 必须用两个类的复合选择器（特异性 2 > 1）才能覆盖上面那条规则
  if (!/\.tl-seg\.tl-seg-decision\s*\{/.test(css)) {
    throw new Error('缺少复合选择器 .tl-seg.tl-seg-decision{z-index:1}：决策段同时带 .tl-seg-command，单类选择器会被 .tl-seg-command{z-index:2} 覆盖（或需写在它之后）');
  }
  const zHover = zOf(tlCssBlock(css, '.tl-seg:hover'));
  if (!(zHover > zCmd)) throw new Error(`.tl-seg:hover 的 z-index（${zHover}）应高于指令段（${zCmd}），悬停高亮才能抬升被悬停的段`);
  // DOM：同一指令行里“极短指令段（最小宽 1.5px 向右伸出）+ 其后紧随的决策段”
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  try {
    tl0.zoom = 1;
    tl0._axes = {
      durationMs: 5000,
      rows: [{
        lane: 'command', char: '甲', charName: '甲', segments: [
          // 2ms 指令段 → tgSegHtml 强制 width=Math.max(1.5,...) = 1.5px，物理上向右伸出
          { startMs: 1000, endMs: 1002, labelSegs: ['E', '短指令'], flags: [] },
          // 其后（DOM 中更晚）的决策段：旧实现会盖住指令段 → 悬停读不到动作 tooltip
          { startMs: 1002, endMs: 1100, labelSegs: ['决策'], flags: ['decision'], cat: '决策' },
        ],
      }],
    };
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    // tools/dom.mjs 的选择器不支持 :not()，按 classList 过滤
    const allCmd = wrap.querySelectorAll('.tl-seg-command');
    const cmdEls = allCmd.filter((el) => !el.classList.contains('tl-seg-decision'));
    const decEls = allCmd.filter((el) => el.classList.contains('tl-seg-decision'));
    if (cmdEls.length !== 1) throw new Error('应渲染出 1 个指令段（不带 decision 类），实际 ' + cmdEls.length);
    if (decEls.length !== 1) throw new Error('应渲染出 1 个决策段（同时带 tl-seg-command + tl-seg-decision 类），实际 ' + decEls.length);
    const cmdStyle = cmdEls[0].getAttribute('style') || '';
    if (!/width:1\.50px/.test(cmdStyle)) throw new Error('极短指令段应被强制最小宽 1.50px（Q96 重叠场景），实际 style=' + cmdStyle);
    if (decEls[0].getAttribute('data-lane') !== 'command') throw new Error('决策段应在指令轴行内（data-lane=command）');
    // DOM 顺序：决策段更晚（旧 bug 的直接原因），所以只能靠 z-index 保证鼠标命中指令段
    const all = [...allCmd];
    const iCmd = all.indexOf(cmdEls[0]);
    const iDec = all.indexOf(decEls[0]);
    if (!(iCmd >= 0 && iDec > iCmd)) throw new Error('决策段应比指令段更晚出现在 DOM 中（旧 bug 场景：' + iCmd + ' / ' + iDec + '）');
  } finally {
    tlOf()._axes = savedAxes;
    tlOf().zoom = savedZoom;
    tlClearTimers();
    g('tlRenderChart')();
  }
  return `CSS：.tl-seg-command{z-index:${zCmd}} > .tl-seg.tl-seg-decision{z-index:${zDec}}，hover=${zHover}；DOM：1.5px 短指令段 + 其后决策段 class/顺序正确`;
});

check('v0.22 C①：普通动作决策段全部显示（plain/action 事件：标签仅「决策」、原因=普通动作、首段含开场处理）', () => {
  const evs = [
    { t: 25, type: 'Decision', tStart: 0, tEnd: 25, reason: 'startup', char: '甲' },
    // 第 1 个动作前：plain 决策 25–125ms（首轮条件求值+动作级切人识别）
    { t: 125, type: 'Decision', tStart: 25, tEnd: 125, reason: 'plain', char: '甲' },
    { t: 125, type: 'CommandStart', char: '甲', actionId: 'a1', index: 1, cmdIndex: 0, name: '甲e' },
    { t: 1100, type: 'CommandEnd', char: '甲', actionId: 'a1', index: 1, cmdIndex: 0, tMs: 1100 },
    // 第 2 个动作：reason 用 'action' 别名（sched 可能用 plain / action 之一），带 qSnap
    { t: 1200, type: 'Decision', tStart: 1100, tEnd: 1200, reason: 'action', char: '甲',
      qSnap: [{ key: '甲', name: '甲', ready: true, reasons: [], qCdLeftSec: 0, resources: [] }], qSnapMs: 1100 },
    { t: 1200, type: 'CommandStart', char: '甲', actionId: 'a2', index: 2, cmdIndex: 0, name: '甲q' },
    { t: 2000, type: 'CommandEnd', char: '甲', actionId: 'a2', index: 2, cmdIndex: 0, tMs: 2000 },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲']), durationMs: 5000 });
  const segs = tlV022DecSegs(axes, '甲');
  if (segs.length !== 2) throw new Error(`2 个动作都应有决策段（含合成合并后应为 2 段），实际 ${segs.length}：${segs.map((s) => s.startMs + '-' + s.endMs).join(',')}`);
  const first = segs[0], second = segs[1];
  if (first.startMs !== 0 || first.endMs !== 125) throw new Error(`首段应为 0–125ms（开场处理并入 plain 决策），实际 ${first.startMs}-${first.endMs}`);
  if (JSON.stringify(first.labelSegs) !== JSON.stringify(['决策'])) throw new Error('plain 决策标签应只有「决策」：' + JSON.stringify(first.labelSegs));
  if (!tlV022Txt(first).includes('原因：普通动作')) throw new Error('plain 决策 tooltip 原因应为「普通动作」：\n' + tlV022Txt(first));
  if (!tlV022Txt(first).includes('含开场处理')) throw new Error('第一个动作前的 plain 决策段应含「含开场处理」：\n' + tlV022Txt(first));
  if (second.startMs !== 1100 || second.endMs !== 1200) throw new Error(`第 2 段应为 1100–1200ms，实际 ${second.startMs}-${second.endMs}`);
  if (JSON.stringify(second.labelSegs) !== JSON.stringify(['决策'])) throw new Error('action 别名也应只显示「决策」标签');
  if (tlV022Txt(second).includes('含开场处理')) throw new Error('只有第一个动作前的决策段才含开场处理');
  // 「所有动作都有普通决策段」：每个 CommandStart 都有一段决策段紧挨着它结束
  const cmds = tlV022RowSegs(axes, 'command', '甲').filter((s) => !(s.flags || []).includes('decision'));
  if (cmds.length !== 2) throw new Error('命令段数量不对：' + cmds.length);
  for (const c of cmds) {
    if (!segs.some((d) => d.endMs === c.startMs)) throw new Error(`CommandStart ${c.startMs}ms 前没有紧挨着的决策段（C 口径要求每个动作都有普通决策段）`);
  }
  // 命令段优先：决策段不与命令段重叠
  for (const d of segs) for (const c of cmds) {
    if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) throw new Error(`决策段与命令段重叠：${d.startMs}-${d.endMs} vs ${c.startMs}-${c.endMs}`);
  }
  // 已有 plain 事件时不应再走“命令间隙合成”兜底
  if (axes.diagnostics.some((d) => /合成 \d+ 个普通动作决策段/.test(String(d && d.text)))) {
    throw new Error('已有 Decision 事件覆盖时不应再合成普通决策段');
  }
  return '2 个动作各 1 段决策（plain/action → 仅「决策」标签，首段 0–125 含开场处理、末段带 qSnap），无合成兜底';
});

check('v0.22 C②：没有 Decision 事件时按命令段间隙合成普通决策段（第一个动作前从 0 覆盖到 CommandStart）', () => {
  // 只有 startup + 命令事件（模拟 sched 尚未补 plain / preAction 这类没有独立 Decision 的轮次）
  const evs = [
    { t: 31, type: 'Decision', tStart: 0, tEnd: 31, reason: 'startup', char: '甲' },
    { t: 81, type: 'CommandStart', char: '甲', actionId: 'a1', index: 1, cmdIndex: 0, name: '甲e' },
    { t: 1100, type: 'CommandEnd', char: '甲', actionId: 'a1', index: 1, cmdIndex: 0, tMs: 1100 },
    { t: 1200, type: 'CommandStart', char: '甲', actionId: 'a2', index: 2, cmdIndex: 0, name: '甲q' },
    { t: 2000, type: 'CommandEnd', char: '甲', actionId: 'a2', index: 2, cmdIndex: 0, tMs: 2000 },
  ];
  const axes = g('tlBuildAxes')(evs, { chars: tlV022Chars(['甲']), durationMs: 5000 });
  const segs = tlV022DecSegs(axes, '甲');
  const cmds = tlV022RowSegs(axes, 'command', '甲').filter((s) => !(s.flags || []).includes('decision'));
  if (segs.length !== 2) throw new Error(`2 个动作应各合成 1 段决策，实际 ${segs.length}：${segs.map((s) => s.startMs + '-' + s.endMs).join(',')}`);
  const first = segs[0];
  if (first.startMs !== 0 || first.endMs !== 81) throw new Error(`首个动作前决策段应从 0 覆盖到第一个 CommandStart（81ms），实际 ${first.startMs}-${first.endMs}`);
  if (!tlV022Txt(first).includes('含开场处理')) throw new Error('合成后的首段应含「含开场处理」：\n' + tlV022Txt(first));
  if (!tlV022Txt(first).includes('按命令段间隙合成')) throw new Error('合成段 tooltip 应说明是按命令段间隙合成：\n' + tlV022Txt(first));
  const second = segs[1];
  if (second.startMs !== 1100 || second.endMs !== 1200) throw new Error(`第 2 段应为 1100–1200ms，实际 ${second.startMs}-${second.endMs}`);
  for (const c of cmds) {
    if (!segs.some((d) => d.endMs === c.startMs)) throw new Error(`CommandStart ${c.startMs}ms 前没有紧挨着的决策段`);
  }
  for (const d of segs) for (const c of cmds) {
    if (d.startMs < c.endMs - 1 && d.endMs > c.startMs + 1) throw new Error(`决策段与命令段重叠：${d.startMs}-${d.endMs} vs ${c.startMs}-${c.endMs}`);
  }
  const synthDiag = axes.diagnostics.find((d) => /合成 \d+ 个普通动作决策段/.test(String(d && d.text)));
  if (!synthDiag) throw new Error('合成普通决策段时应写一条 info 诊断');
  if (!/合成 2 个/.test(synthDiag.text)) throw new Error('合成数量诊断不对：' + synthDiag.text);
  return '2 个动作各合成 1 段决策（0–81 含开场处理 + 1100–1200），info 诊断「合成 2 个」';
});

check('CD 轴 R-H4 重置标记渲染对齐（轴聚合口径：flags=[reset]）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  try {
    tl0._axes = {
      durationMs: 120000,
      rows: [{
        lane: 'cd', char: '芙宁娜', charName: '芙宁娜', cat: 'E', segments: [
          { startMs: 3000, endMs: 7000, labelSegs: ['E', '冷却 4.0s', ''], flags: ['reset'], cat: 'E' },
        ],
      }],
    };
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const seg = wrap.querySelector('.tl-seg-cd.tl-seg-reset');
    if (!seg) throw new Error('CD 重置段缺少 tl-seg-reset class');
    if (!seg.getAttribute('title').includes('CD 已重置')) throw new Error('CD 重置段 tooltip 缺少「CD 已重置」翻译（会显示英文 reset）');
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    if (!css.includes('.tl-seg-reset')) throw new Error('index.html 缺少 .tl-seg-reset 样式');
    return 'CD 重置标记 class / tooltip 翻译 / 样式已对齐';
  } finally {
    tlOf()._axes = savedAxes;
    g('tlRenderChart')();
  }
});

/* ---------------- 动作轴预览 P5：滚动保留 / 折叠快捷键 ---------------- */

/** P5 用例用的合成轴：动作 / 指令 / 增益 / CD 行齐全，不跑真实模拟（避免 300ms 防抖与引擎开销） */
function tlSynthP5Axes() {
  const seg = (startMs, endMs, labelSegs) => ({ startMs, endMs, labelSegs, flags: [], tooltip: { title: labelSegs.join(' · '), lines: [] } });
  return {
    durationMs: 120000,
    rows: [
      { lane: 'action', char: '芙宁娜', charName: '芙宁娜', cat: '', segments: [seg(1000, 2000, ['E', '元素战技'])] },
      { lane: 'command', char: '芙宁娜', charName: '芙宁娜', cat: '', segments: [seg(0, 3000, ['1', '开E'])] },
      { lane: 'buff', char: '芙宁娜', charName: '芙宁娜', cat: '护盾', segments: [seg(1000, 4000, ['护盾', '试作金珀'])] },
      { lane: 'buff', char: '芙宁娜', charName: '芙宁娜', cat: 'Q', segments: [seg(5000, 9000, ['Q', '万众瞩目'])] },
      { lane: 'buff', char: '枫原万叶', charName: '枫原万叶', cat: '护盾', segments: [seg(1000, 4000, ['护盾', '玉璋护盾'])] },
      { lane: 'cd', char: '芙宁娜', charName: '芙宁娜', cat: 'E', segments: [seg(1000, 5000, ['E'])] },
      { lane: 'cd', char: '芙宁娜', charName: '芙宁娜', cat: 'Q', segments: [] },
    ],
  };
}

check('P5：时间轴横向 scrollLeft 跨局部重绘 / 整页重建 / 折叠保留', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedScroll = tl0._scrollLeft;
  const savedTab = g('state').ui.tab;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0._axes = tlSynthP5Axes();
    tl0.collapsed = {};
    g('state').ui.tab = 'actions';           // 不在本页：renderTimelinePanel 不会自动排模拟
    g('renderTimelinePanel')();
    let scroller = dom.window.document.querySelector('#tlChartWrap .tl-scroll');
    if (!scroller) throw new Error('渲染后找不到 #tlChartWrap .tl-scroll');
    // ① 局部重绘（折叠 / 缩放 / 设置重算后重画结果区都会走到 tlRenderChart）
    scroller.scrollLeft = 300;
    g('tlRenderChart')();
    scroller = dom.window.document.querySelector('#tlChartWrap .tl-scroll');
    if (scroller.scrollLeft !== 300) throw new Error(`局部重绘后 scrollLeft=${scroller.scrollLeft}（应为 300）`);
    if (tl0._scrollLeft !== 300) throw new Error(`_scrollLeft 没有记住（实际 ${tl0._scrollLeft}）`);
    // ② 整页重建：renderTimelinePanel 会替换 #tlChartWrap，必须在 innerHTML 之前记录
    scroller.scrollLeft = 420;
    g('renderTimelinePanel')();
    scroller = dom.window.document.querySelector('#tlChartWrap .tl-scroll');
    if (scroller.scrollLeft !== 420) throw new Error(`整页重建后 scrollLeft=${scroller.scrollLeft}（应为 420）`);
    // ③ 折叠单类后也保持
    scroller.scrollLeft = 260;
    g('tlToggleFold')('buff', '护盾');
    scroller = dom.window.document.querySelector('#tlChartWrap .tl-scroll');
    if (scroller.scrollLeft !== 260) throw new Error(`折叠后 scrollLeft=${scroller.scrollLeft}（应为 260）`);
    // _scrollLeft 是内存字段：不参与 tlSimKey、不落盘
    const key = g('tlSimKey')();
    tl0._scrollLeft = 9999;
    if (g('tlSimKey')() !== key) throw new Error('_scrollLeft 不应参与 tlSimKey（会触发重新模拟）');
    g('saveTlSettings')(tl0);
    const saved = JSON.parse(dom.localStorage.getItem(g('LS_TIMELINE')) || 'null');
    if (!saved || Object.prototype.hasOwnProperty.call(saved, '_scrollLeft')) throw new Error('_scrollLeft 不应写进 LS_TIMELINE');
    return '局部重绘 / 整页重建 / 折叠后位置保持；不参与 tlSimKey、不落盘';
  } finally {
    tl0._axes = savedAxes;
    tl0._scrollLeft = savedScroll;
    tl0.collapsed = savedCollapsed;
    g('state').ui.tab = savedTab;
    tlClearTimers();
    g('renderTimelinePanel')();
  }
});

check('P5：折叠快捷键 1 / 2 / Shift+数字 生效，且不重算模拟、不写策略草稿', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedTab = g('state').ui.tab;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  const savedActive = dom.document.activeElement;
  try {
    tl0._axes = tlSynthP5Axes();
    tl0.collapsed = {};
    g('state').ui.tab = 'actions';
    g('renderTimelinePanel')();
    g('state').ui.tab = 'timeline';          // 快捷键要求「时间轴页激活」；不再渲染，避免自动排模拟
    dom.document.activeElement = null;
    const beforeDraft = dom.localStorage.getItem(g('LS_DRAFT'));
    const beforeJson = g('JSON.stringify(buildJson())');
    const beforeSimTimer = g('app')._tlSimTimer;
    const beforeSaveTimer = g('app')._saveTimer;
    const beforeSimKey = tl0._simKey;
    // 计数器：快捷键绝不能触发 tlSimulate 重算
    g('__p5Sim = 0; const __p5Sim0 = tlSimulate; tlSimulate = function () { __p5Sim++; return __p5Sim0.apply(null, arguments); };');
    const fire = (ev) => dom.window.document.dispatch('keydown', ev);
    let prevented = false;
    fire({ key: '1', code: 'Digit1', preventDefault() { prevented = true; } });
    if (!prevented) throw new Error('命中快捷键时应 preventDefault');
    if (tl0.collapsed.buff !== true) throw new Error('按 1 后增益轴应整体折叠');
    fire({ key: '1', code: 'Digit1' });
    if (tl0.collapsed.buff !== false) throw new Error('再按 1 应整体展开增益轴');
    fire({ key: '2', code: 'Digit2' });
    if (tl0.collapsed.cd !== true) throw new Error('按 2 后 CD 轴应整体折叠');
    // Shift+数字：按 axes.rows 里 buff / cd 类别的出现顺序（去重）→ 1=增益·护盾、2=增益·Q、3=CD·E
    fire({ key: '2', code: 'Digit2', shiftKey: true });
    if (tl0.collapsed['buff:Q'] !== true) throw new Error('Shift+2 应折叠第 2 个类别（增益·Q）');
    fire({ key: '#', code: 'Digit3', shiftKey: true });      // Shift 后 key 是符号时也能解析成数字 3
    if (tl0.collapsed['cd:E'] !== true) throw new Error('Shift+3 应折叠第 3 个类别（CD·E）');
    fire({ key: '1', code: 'Digit1', shiftKey: true });
    if (tl0.collapsed['buff:护盾'] !== true) throw new Error('Shift+1 应折叠第 1 个类别（增益·护盾）');
    // 没有第 9 个类别：忽略，且不 preventDefault
    prevented = false;
    fire({ key: '9', code: 'Digit9', shiftKey: true, preventDefault() { prevented = true; } });
    if (prevented) throw new Error('没有对应类别时不应 preventDefault');
    if (Object.keys(tl0.collapsed).length !== 5) throw new Error('没有对应类别时不应改动折叠状态：' + JSON.stringify(tl0.collapsed));
    if (g('__p5Sim') !== 0) throw new Error('折叠快捷键不应重算模拟');
    if (g('app')._tlSimTimer !== beforeSimTimer) throw new Error('折叠快捷键不应排模拟定时器');
    if (tl0._simKey !== beforeSimKey) throw new Error('折叠快捷键不应改 _simKey');
    if (g('app')._saveTimer !== beforeSaveTimer) throw new Error('折叠快捷键不应排策略自动保存');
    if (g('JSON.stringify(buildJson())') !== beforeJson) throw new Error('折叠快捷键不应改动策略模型');
    if (dom.localStorage.getItem(g('LS_DRAFT')) !== beforeDraft) throw new Error('折叠快捷键不应写策略草稿');
    // 命中后局部重绘：折叠 chip 的 on 状态跟着变（收起 → 没有 on；展开 → 有 on）
    const chip = dom.window.document.querySelector('#tlChipBuff');
    if (!chip) throw new Error('找不到增益轴折叠 chip');
    const wantOn = !tl0.collapsed.buff;
    if (chip.className.includes('on') !== wantOn) throw new Error(`增益轴 chip 状态与 collapsed.buff 不一致（collapsed=${tl0.collapsed.buff}）`);
    return '1 / 2 / Shift+1..3 生效，Shift+9 忽略；不重算、不写草稿';
  } finally {
    tl0._axes = savedAxes;
    tl0.collapsed = savedCollapsed;
    g('state').ui.tab = savedTab;
    dom.document.activeElement = savedActive;
    try { g('tlSimulate = __p5Sim0;'); } catch (e) { /* 没来得及包装 */ }
    tlClearTimers();
    g('renderTimelinePanel')();
  }
});

check('P5：输入框聚焦 / 不在时间轴页时折叠快捷键不触发', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedTab = g('state').ui.tab;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  const savedActive = dom.document.activeElement;
  try {
    tl0._axes = tlSynthP5Axes();
    tl0.collapsed = {};
    g('state').ui.tab = 'actions';
    g('renderTimelinePanel')();
    const seed = dom.window.document.querySelector('#paneTimeline [data-kind="tl"][data-field="seed"]');
    if (!seed) throw new Error('找不到时间轴设置里的 seed 输入框');
    // 输入框聚焦：普通数字 / Shift+数字都不抢，也不 preventDefault
    seed.focus();
    let prevented = false;
    seed.dispatch('keydown', { key: '1', code: 'Digit1', preventDefault() { prevented = true; } });
    if (prevented) throw new Error('输入框聚焦时不应 preventDefault');
    if (tl0.collapsed.buff) throw new Error('输入框聚焦时按 1 不应折叠增益轴');
    seed.dispatch('keydown', { key: '1', code: 'Digit1', shiftKey: true });
    if (Object.keys(tl0.collapsed).length) throw new Error('输入框聚焦时 Shift+1 不应折叠单类');
    // 焦点在文本域 / 下拉 / contenteditable 里同样不触发
    seed.blur();
    const fake = dom.window.document.createElement('div');
    const cases = [
      ['TEXTAREA', '文本域'],
      ['SELECT', '下拉'],
    ];
    for (const [tag, name] of cases) {
      const el = dom.window.document.createElement(tag);
      el.focus();
      el.dispatch('keydown', { key: '1', code: 'Digit1' });
      if (Object.keys(tl0.collapsed).length) throw new Error(`${name}聚焦时按 1 不应折叠`);
    }
    const ce = dom.window.document.createElement('div');
    ce.setAttribute('contenteditable', 'true');
    ce.focus();
    ce.dispatch('keydown', { key: '1', code: 'Digit1' });
    if (Object.keys(tl0.collapsed).length) throw new Error('contenteditable 聚焦时按 1 不应折叠');
    // 不在时间轴页：即使焦点不在输入框也不触发
    dom.document.activeElement = null;
    g('state').ui.tab = 'actions';
    prevented = false;
    dom.window.document.dispatch('keydown', { key: '1', code: 'Digit1', preventDefault() { prevented = true; } });
    if (prevented) throw new Error('不在时间轴页时不应 preventDefault');
    if (Object.keys(tl0.collapsed).length) throw new Error('不在时间轴页时快捷键不应生效');
    return '输入框 / 文本域 / 下拉 / contenteditable 聚焦与非本页均不触发';
  } finally {
    tl0._axes = savedAxes;
    tl0.collapsed = savedCollapsed;
    g('state').ui.tab = savedTab;
    dom.document.activeElement = savedActive;
    tlClearTimers();
    g('renderTimelinePanel')();
  }
});

/* ---------------- 动作轴预览 v0.12：Q51 / R-U5 动作轴 hitmark 竖线 ---------------- */

/**
 * Q51 用例用的合成轴：动作段带 hitmarks；另有一段没有 hitmarks 的动作段、一段虚拟受击段，
 * 并刻意在指令 / CD 段上也塞 hitmarks —— 用来验证「非动作轴、虚拟段即便带了 hitmarks 也不画竖线」。
 * Q57 起增益轴也会渲染竖线（.tl-hmline-fx），所以增益段的 hitmarks 由第 2 个参数控制：
 * 不传 = 增益段没有 hitmarks（保持 Q51 动作轴用例的竖线数量不变）。
 * @param {Array|null} hitmarks 动作段 1 的 hitmarks；null = 动作轴没有 hitmarks
 * @param {Array|null} buffHitmarks 增益段（1000–4000ms）的 hitmarks（Q57 效果自身命中）
 */
function tlSynthV012Axes(hitmarks, buffHitmarks) {
  const seg = (startMs, endMs, labelSegs, extra) => Object.assign({
    startMs, endMs, labelSegs, flags: [], tooltip: { title: labelSegs.join(' · '), lines: [] },
  }, extra || {});
  // 非动作轴 / 虚拟段上的假 hitmarks：渲染层必须忽略（指令 / CD / 虚拟段）；增益段按 Q57 单独传
  const fakeHm = [{ tMs: 1500, frame: 90, projectile: false, ability: 'fake' }];
  return {
    durationMs: 120000,
    rows: [
      { lane: 'action', char: '芙宁娜', charName: '芙宁娜', cat: '', segments: [
        seg(1000, 3000, ['E', '元素战技'], hitmarks ? { hitmarks } : null),
        seg(4000, 6000, ['Q', '万众瞩目']),   // 没有 hitmarks 的动作段：不应出现竖线
        seg(7000, 8000, ['（虚拟）受击', '重受击'], { flags: ['hitstun', 'heavy'], hitmarks: fakeHm }),
      ] },
      { lane: 'command', char: '芙宁娜', charName: '芙宁娜', cat: '', segments: [seg(0, 3000, ['1', '开E'], { hitmarks: fakeHm })] },
      { lane: 'buff', char: '芙宁娜', charName: '芙宁娜', cat: '护盾', segments: [seg(1000, 4000, ['护盾', '试作金珀'], buffHitmarks ? { hitmarks: buffHitmarks, flags: ['fxhit'] } : null)] },
      { lane: 'cd', char: '芙宁娜', charName: '芙宁娜', cat: 'E', segments: [seg(1000, 5000, ['E'], { hitmarks: fakeHm })] },
    ],
  };
}
/** 动作段（1000–3000ms，段宽 2000ms）里的 3 个 hitmark：left 应为 12.5% / 50% / 95% */
const TL_V012_HITMARKS = [
  { tMs: 1250, frame: 75, projectile: false, ability: 'Elemental Skill' },
  { tMs: 2000, frame: 120, projectile: true, ability: 'Elemental Skill' },   // 投射物：tMs 是发射帧
  { tMs: 2900, frame: 174, projectile: false, ability: 'Elemental Skill' },
];
/**
 * Q57：增益段（1000–4000ms，段宽 3000ms）里的效果自身命中 hitmarks：
 * 第 1 条与第 2 条同 (tMs, frame) —— 渲染层只画一根（同帧去重），tooltip 用 ×N 表达次数。
 * 去重后 2 根，left 应为 (2000−1000)/3000 = 33.33%、(3250−1000)/3000 = 75.00%。
 */
const TL_V015_FX_HITMARKS = [
  { tMs: 2000, frame: 120, projectile: false, ability: 'Elemental Skill' },
  { tMs: 2000, frame: 120, projectile: false, ability: 'Elemental Skill' },
  { tMs: 3250, frame: 195, projectile: false, ability: 'Elemental Skill' },
];

check('Q51/R-U5：动作段 seg.hitmarks → 等量 .tl-hmline，left 为相对段宽的百分比（data-t / data-frame）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS);
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const segs = wrap.querySelectorAll('.tl-seg-action');
    if (segs.length !== 3) throw new Error(`动作轴段应有 3 个（E / Q / 虚拟受击），实际 ${segs.length}`);
    const seg = segs[0];
    const lines = wrap.querySelectorAll('.tl-hmline');
    if (lines.length !== TL_V012_HITMARKS.length) {
      throw new Error(`hitmark 竖线数量应为 ${TL_V012_HITMARKS.length}，实际 ${lines.length}`);
    }
    // left 百分比 = (tMs − startMs) / (endMs − startMs)：12.5% / 50% / 95%（相对段宽，缩放无需重算）
    const want = [['1250', '75', 'left:12.50%'], ['2000', '120', 'left:50.00%'], ['2900', '174', 'left:95.00%']];
    lines.forEach((ln, i) => {
      if (ln.tagName !== 'I') throw new Error(`第 ${i + 1} 条 hitmark 竖线应为 <i> 元素，实际 ${ln.tagName}`);
      if (ln.parentNode !== seg) throw new Error(`第 ${i + 1} 条 hitmark 竖线没有画在动作段内`);
      if (ln.getAttribute('data-t') !== want[i][0]) throw new Error(`第 ${i + 1} 条 data-t 应为 ${want[i][0]}，实际 ${ln.getAttribute('data-t')}`);
      if (ln.getAttribute('data-frame') !== want[i][1]) throw new Error(`第 ${i + 1} 条 data-frame 应为 ${want[i][1]}，实际 ${ln.getAttribute('data-frame')}`);
      const style = ln.getAttribute('style') || '';
      if (!style.includes(want[i][2])) throw new Error(`第 ${i + 1} 条 left 应为 ${want[i][2]}，实际 ${style}`);
    });
    return `3 条 .tl-hmline：left 12.50% / 50.00% / 95.00%，data-t / data-frame 与 hitmarks 一致`;
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q51/R-U5：段文字在 .tl-seg-txt 里且 z-index 高于 .tl-hmline；竖线品红 + 白 halo + pointer-events:none', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    // 10× → 段宽 2000ms = 240px > 120px，两段文字都会显示（能断言文字确实被保留）
    tl0.zoom = 10;
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS);
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const seg = wrap.querySelectorAll('.tl-seg-action')[0];
    if (!seg) throw new Error('缺少动作轴段');
    const txt = seg.querySelector('.tl-seg-txt');
    if (!txt) throw new Error('有 hitmarks 的动作段应把文字放进 .tl-seg-txt');
    if (txt.textContent !== 'E · 元素战技') throw new Error('段文字应在 .tl-seg-txt 里完整保留，实际：' + JSON.stringify(txt.textContent));
    if (seg.textContent !== 'E · 元素战技') throw new Error('段文字被竖线容器吞掉了：' + JSON.stringify(seg.textContent));
    const lines = seg.querySelectorAll('.tl-hmline');
    if (lines.length !== 3) throw new Error(`段内应有 3 条竖线，实际 ${lines.length}`);
    // DOM 顺序：竖线在前、文字容器在后（竖线是文字的下层背景元素）
    const kids = seg.children.filter(c => c.tagName !== '#TEXT');
    if (kids.length !== 4) throw new Error(`段内应有 3 条竖线 + 1 个文字容器，实际 ${kids.length} 个子元素`);
    for (let i = 0; i < 3; i++) {
      if (kids[i].tagName !== 'I' || !kids[i].classList.contains('tl-hmline')) throw new Error(`第 ${i + 1} 个子元素应为 .tl-hmline 竖线`);
    }
    if (!kids[3].classList.contains('tl-seg-txt')) throw new Error('最后 1 个子元素应为 .tl-seg-txt 文字容器');
    // 样式约束（查 index.html 的 CSS 文本，不做真实样式计算）
    const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
    const hmDecl = tlCssBlock(css, '.tl-hmline');
    const txtDecl = tlCssBlock(css, '.tl-seg-txt');
    if (!hmDecl) throw new Error('index.html 缺少 .tl-hmline 样式');
    if (!txtDecl) throw new Error('index.html 缺少 .tl-seg-txt 样式');
    if (!/#ff2bd6/i.test(hmDecl)) throw new Error('.tl-hmline 应使用高饱和品红 #ff2bd6');
    if (!/pointer-events\s*:\s*none/.test(hmDecl)) throw new Error('.tl-hmline 应设 pointer-events:none（不拦截鼠标）');
    if (!/position\s*:\s*absolute/.test(hmDecl)) throw new Error('.tl-hmline 应绝对定位');
    if (!/top\s*:\s*0/.test(hmDecl) || !/bottom\s*:\s*0/.test(hmDecl)) throw new Error('.tl-hmline 应用 top:0 / bottom:0 撑满段高');
    if (!/box-shadow\s*:[^;}]*rgba\(255\s*,\s*255\s*,\s*255/.test(hmDecl)) throw new Error('.tl-hmline 应有白色 halo（box-shadow rgba(255,255,255,…)）');
    const hw = Number((hmDecl.match(/width\s*:\s*([\d.]+)px/) || [])[1]);
    if (!(hw >= 1 && hw <= 2)) throw new Error('.tl-hmline 宽度应为 1–2px，实际 ' + hw);
    const zHm = Number((hmDecl.match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
    const zTxt = Number((txtDecl.match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
    if (!Number.isFinite(zHm) || !Number.isFinite(zTxt) || !(zTxt > zHm)) {
      throw new Error(`.tl-seg-txt 的 z-index（${zTxt}）应高于 .tl-hmline（${zHm}），保证竖线不盖住文字`);
    }
    if (!/position\s*:\s*relative/.test(txtDecl)) throw new Error('.tl-seg-txt 应为 position:relative（z-index 生效的前提）');
    return '文字在 .tl-seg-txt 且 z-index 更高；竖线 2px 品红 + 白 halo + pointer-events:none';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q51/R-U5：缩放后 .tl-hmline 数量 / 顺序 / 节点与段 DOM 都不变，文字不丢', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS);
    g('tlRenderChart')();
    let wrap = dom.window.$('tlChartWrap');
    const seg0 = wrap.querySelectorAll('.tl-seg-action')[0];
    const lines0 = wrap.querySelectorAll('.tl-hmline');
    if (lines0.length !== 3) throw new Error(`缩放前应有 3 条竖线，实际 ${lines0.length}`);
    const ts0 = lines0.map(l => l.getAttribute('data-t'));
    const styles0 = lines0.map(l => l.getAttribute('style'));
    // 放大 10×：段宽 24px → 240px，文字从空变成两段；竖线按百分比定位，不应重算 / 重建
    g('tlSetZoom')(10);
    wrap = dom.window.$('tlChartWrap');
    const seg1 = wrap.querySelectorAll('.tl-seg-action')[0];
    if (seg1 !== seg0) throw new Error('缩放不应重建段 DOM（段节点引用变化了）');
    const lines1 = wrap.querySelectorAll('.tl-hmline');
    if (lines1.length !== lines0.length) throw new Error(`缩放后竖线数量应从 3 保持 3，实际 ${lines1.length}`);
    lines1.forEach((ln, i) => {
      if (ln !== lines0[i]) throw new Error(`缩放后第 ${i + 1} 条竖线节点被重建了`);
      if (ln.getAttribute('data-t') !== ts0[i]) throw new Error(`缩放后第 ${i + 1} 条竖线顺序 / 时间变了`);
      if ((ln.getAttribute('style') || '') !== styles0[i]) throw new Error('竖线用百分比定位，缩放后 left 不应被重算');
    });
    const txt1 = seg1.querySelector('.tl-seg-txt');
    if (!txt1) throw new Error('缩放后 .tl-seg-txt 丢失（tlApplyZoom 不应清掉竖线 / 文字容器）');
    if (txt1.textContent !== 'E · 元素战技') throw new Error('放大后文字应更新为宽段的两段命名，实际：' + JSON.stringify(txt1.textContent));
    // 缩回 1×：段宽 24px < 40px → 文字为空，但竖线 / 文字容器必须仍在
    g('tlSetZoom')(1);
    wrap = dom.window.$('tlChartWrap');
    const seg2 = wrap.querySelectorAll('.tl-seg-action')[0];
    if (seg2 !== seg0) throw new Error('缩小不应重建段 DOM（段节点引用变化了）');
    if (wrap.querySelectorAll('.tl-hmline').length !== 3) throw new Error('缩小后竖线数量应保持 3');
    const txt2 = seg2.querySelector('.tl-seg-txt');
    if (!txt2) throw new Error('缩小后 .tl-seg-txt 丢失');
    if (txt2.textContent !== '') throw new Error('窄段文字应为空，实际：' + JSON.stringify(txt2.textContent));
    return '缩放前后竖线节点 / 数量 / 顺序 / left 均不变；段 DOM 未重建；文字随宽度更新不丢';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q51/Q57：指令 / CD 段及虚拟受击段不渲染竖线；增益段带 hitmarks 时渲染 .tl-hmline-fx（不带则只有动作轴竖线）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 10;
    // ① 增益段没有 hitmarks（Q51 旧口径）：全图只有动作段的 3 条 .tl-hmline，没有任何 .tl-hmline-fx
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS);
    g('tlRenderChart')();
    let wrap = dom.window.$('tlChartWrap');
    let all = wrap.querySelectorAll('.tl-hmline');
    if (all.length !== 3) throw new Error(`全图竖线应只有真实动作段的 3 条（指令 / CD / 虚拟段的 hitmarks 必须忽略），实际 ${all.length}`);
    if (wrap.querySelectorAll('.tl-hmline-fx').length !== 0) throw new Error('增益段没有 hitmarks 时不应有 .tl-hmline-fx');
    for (const ln of all) {
      if (!ln.parentNode.classList.contains('tl-seg-action')) throw new Error('竖线画到了非动作轴段上');
      if (ln.parentNode.classList.contains('tl-seg-hitstun')) throw new Error('虚拟受击段不应画 hitmark 竖线');
    }
    for (const sel of ['.tl-seg-command', '.tl-seg-cd']) {
      const segs = wrap.querySelectorAll(sel);
      if (!segs.length) throw new Error(`用例前提不成立：缺少 ${sel} 段`);
      for (const s of segs) {
        if (s.querySelector('.tl-hmline')) throw new Error(`${sel} 段不应渲染 .tl-hmline（指令 / CD 轴没有 hitmark）`);
      }
    }
    const stun = wrap.querySelector('.tl-seg-hitstun');
    if (!stun) throw new Error('用例前提不成立：缺少虚拟受击段');
    if (stun.querySelector('.tl-hmline')) throw new Error('虚拟受击段不应渲染 .tl-hmline');
    // ② 增益段带 hitmarks（Q57）：动作轴 3 条 + 增益轴去重后 2 条 = 5 条 .tl-hmline；其中 2 条带 .tl-hmline-fx
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS, TL_V015_FX_HITMARKS);
    g('tlRenderChart')();
    wrap = dom.window.$('tlChartWrap');
    all = wrap.querySelectorAll('.tl-hmline');
    const fx = wrap.querySelectorAll('.tl-hmline-fx');
    if (fx.length !== 2) throw new Error(`增益段 3 条 hitmark 同帧去重后应画 2 条 .tl-hmline-fx，实际 ${fx.length}`);
    if (all.length !== 5) throw new Error(`全图竖线应为动作 3 + 增益 2 = 5，实际 ${all.length}`);
    for (const ln of fx) {
      if (!ln.parentNode.classList.contains('tl-seg-buff')) throw new Error('.tl-hmline-fx 应画在增益轴段内');
      if (!ln.classList.contains('tl-hmline')) throw new Error('.tl-hmline-fx 必须同时带 .tl-hmline（继承几何 / pointer-events / z-index）');
    }
    // 指令 / CD / 虚拟段的 hitmarks 仍然忽略（即使同一张图里增益段已经画了）
    for (const sel of ['.tl-seg-command', '.tl-seg-cd']) {
      for (const s of wrap.querySelectorAll(sel)) {
        if (s.querySelector('.tl-hmline')) throw new Error(`${sel} 段不应渲染竖线（指令 / CD 轴没有 hitmark）`);
      }
    }
    const stun2 = wrap.querySelector('.tl-seg-hitstun');
    if (!stun2 || stun2.querySelector('.tl-hmline')) throw new Error('虚拟受击段仍不应渲染竖线');
    return '指令 / CD / 虚拟受击段均无竖线；增益段无数据时无 .tl-hmline-fx，有数据时画出 2 条（同帧去重）';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q51/R-U5：没有 hitmarks 的动作段不渲染 .tl-hmline，也不留空竖线容器', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 10;
    // ① 同一行里另一个动作段（4000–6000ms，Q）没有 hitmarks → 不画线，文字正常
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS);
    g('tlRenderChart')();
    let wrap = dom.window.$('tlChartWrap');
    let actionSegs = wrap.querySelectorAll('.tl-seg-action');
    const noHm = actionSegs[1];
    if (!noHm) throw new Error('用例前提不成立：缺少第二个动作段');
    if (noHm.querySelector('.tl-hmline')) throw new Error('没有 hitmarks 的动作段不应渲染竖线');
    if (noHm.textContent !== 'Q · 万众瞩目') throw new Error('没有 hitmarks 的动作段文字仍应正常渲染，实际：' + JSON.stringify(noHm.textContent));
    if (wrap.querySelectorAll('.tl-hmline').length !== 3) throw new Error('有 / 无 hitmarks 的段混排时，竖线数应只等于有 hitmarks 段的数量');
    // ② 整张图都没有 hitmarks → 一条竖线也不应出现
    tl0._axes = tlSynthV012Axes(null);
    g('tlRenderChart')();
    wrap = dom.window.$('tlChartWrap');
    actionSegs = wrap.querySelectorAll('.tl-seg-action');
    if (actionSegs.length !== 3) throw new Error(`整图无 hitmarks 时动作段仍应有 3 个，实际 ${actionSegs.length}`);
    if (wrap.querySelectorAll('.tl-hmline').length !== 0) throw new Error('没有任何 hitmarks 时不应渲染 .tl-hmline');
    for (const s of actionSegs) {
      if (s.querySelector('.tl-hmline')) throw new Error('没有 hitmarks 的动作段内部不应有竖线子元素');
    }
    return '无 hitmarks 的动作段（含混排 / 整图）均不渲染竖线，文字照常显示';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

/* ---------------- 动作轴预览 v0.15：Q57 增益轴效果自身命中竖线 ---------------- */

check('Q57：增益轴 .tl-hmline-fx 数量 = 同帧去重后的 hitmark 数；left / data-t / data-frame 与动作轴同一套几何；段文字在 .tl-seg-txt', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 10;   // 增益段 3000ms → 360px，足够显示「护盾 · 试作金珀」两段文字
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS, TL_V015_FX_HITMARKS);
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const buffSegs = wrap.querySelectorAll('.tl-seg-buff');
    if (buffSegs.length !== 1) throw new Error(`增益轴段应有 1 个，实际 ${buffSegs.length}`);
    const seg = buffSegs[0];
    const fx = [...seg.querySelectorAll('.tl-hmline-fx')];
    // 3 条 hitmark 里第 1 / 2 条同 (tMs, frame) → 只画 2 根
    if (fx.length !== 2) throw new Error(`同帧去重后应画 2 条 .tl-hmline-fx，实际 ${fx.length}`);
    const want = [
      ['2000', '120', 'left:33.33%'],
      ['3250', '195', 'left:75.00%'],
    ];
    fx.forEach((ln, i) => {
      if (ln.tagName !== 'I') throw new Error(`第 ${i + 1} 条效果命中竖线应为 <i>，实际 ${ln.tagName}`);
      if (ln.parentNode !== seg) throw new Error(`第 ${i + 1} 条效果命中竖线没有画在增益段内`);
      if (!ln.classList.contains('tl-hmline')) throw new Error('.tl-hmline-fx 必须同时带 .tl-hmline（复用动作轴几何 / z-index / pointer-events）');
      if (ln.getAttribute('data-t') !== want[i][0]) throw new Error(`第 ${i + 1} 条 data-t 应为 ${want[i][0]}，实际 ${ln.getAttribute('data-t')}`);
      if (ln.getAttribute('data-frame') !== want[i][1]) throw new Error(`第 ${i + 1} 条 data-frame 应为 ${want[i][1]}，实际 ${ln.getAttribute('data-frame')}`);
      const style = ln.getAttribute('style') || '';
      if (!style.includes(want[i][2])) throw new Error(`第 ${i + 1} 条 left 应为 ${want[i][2]}（相对段宽百分比），实际 ${style}`);
    });
    // DOM 顺序：竖线在前、文字容器在后（与动作轴一致，竖线是文字下层背景）
    const kids = seg.children.filter(c => c.tagName !== '#TEXT');
    if (kids.length !== 3) throw new Error(`增益段内应有 2 条竖线 + 1 个文字容器，实际 ${kids.length} 个子元素`);
    for (let i = 0; i < 2; i++) {
      if (kids[i].tagName !== 'I' || !kids[i].classList.contains('tl-hmline-fx')) throw new Error(`第 ${i + 1} 个子元素应为 .tl-hmline-fx 竖线`);
    }
    if (!kids[2].classList.contains('tl-seg-txt')) throw new Error('最后 1 个子元素应为 .tl-seg-txt 文字容器');
    const txt = seg.querySelector('.tl-seg-txt');
    if (!txt) throw new Error('有 hitmarks 的增益段应把文字放进 .tl-seg-txt');
    if (txt.textContent !== '护盾 · 试作金珀') throw new Error('增益段文字应在 .tl-seg-txt 里完整保留，实际：' + JSON.stringify(txt.textContent));
    if (seg.textContent !== '护盾 · 试作金珀') throw new Error('增益段文字被竖线容器吞掉了：' + JSON.stringify(seg.textContent));
    // 动作轴竖线不受影响：3 条且都不带 .tl-hmline-fx
    const actionLines = [...wrap.querySelectorAll('.tl-seg-action .tl-hmline')];
    if (actionLines.length !== 3) throw new Error(`动作轴竖线应保持 3 条，实际 ${actionLines.length}`);
    for (const ln of actionLines) if (ln.classList.contains('tl-hmline-fx')) throw new Error('动作轴竖线不应带 .tl-hmline-fx（橙色仅用于增益轴效果命中）');
    return '增益段 3 条 hitmark 同帧去重后 2 条 .tl-hmline-fx：left 33.33% / 75.00%，data-t/data-frame 齐全；文字在 .tl-seg-txt';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q57：.tl-hmline-fx 为橙色 + 白 halo（与动作命中品红区分）；继承 .tl-hmline 的 pointer-events:none / z-index 低于文字', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
  const hmDecl = tlCssBlock(css, '.tl-hmline');
  const fxDecl = tlCssBlock(css, '.tl-hmline-fx');
  const txtDecl = tlCssBlock(css, '.tl-seg-txt');
  if (!hmDecl) throw new Error('index.html 缺少 .tl-hmline 样式');
  if (!fxDecl) throw new Error('index.html 缺少 .tl-hmline-fx 样式（Q57）');
  if (!txtDecl) throw new Error('index.html 缺少 .tl-seg-txt 样式');
  if (!/#ff9f1c/i.test(fxDecl)) throw new Error('.tl-hmline-fx 应使用橙色系 #ff9f1c（与动作命中的 #ff2bd6 区分）');
  if (!/box-shadow\s*:[^;}]*rgba\(255\s*,\s*255\s*,\s*255/.test(fxDecl)) throw new Error('.tl-hmline-fx 应有白色 halo（box-shadow rgba(255,255,255,…)）');
  // 不重复声明几何：宽度 / 定位 / z-index / pointer-events 全部继承 .tl-hmline（元素本身就同时带两个 class）
  if (/z-index\s*:/.test(fxDecl)) throw new Error('.tl-hmline-fx 不应另行覆盖 z-index（继承 .tl-hmline 的 z-index:1）');
  if (!/pointer-events\s*:\s*none/.test(hmDecl)) throw new Error('.tl-hmline 应设 pointer-events:none（.tl-hmline-fx 继承它，不拦截鼠标）');
  if (!/position\s*:\s*absolute/.test(hmDecl)) throw new Error('.tl-hmline 应绝对定位');
  const zHm = Number((hmDecl.match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
  const zTxt = Number((txtDecl.match(/z-index\s*:\s*(-?\d+)/) || [])[1]);
  if (!Number.isFinite(zHm) || !Number.isFinite(zTxt) || !(zTxt > zHm)) {
    throw new Error(`.tl-seg-txt 的 z-index（${zTxt}）应高于 .tl-hmline（${zHm}）：增益轴竖线同样必须在文字下层`);
  }
  return '.tl-hmline-fx：橙色 #ff9f1c + 白 halo；pointer-events:none / z-index:1 继承 .tl-hmline，文字 z-index 更高';
});

check('Q57：缩放后 .tl-hmline-fx 数量 / 节点 / left 均不变（百分比定位，不重建段 DOM），文字随段宽更新', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = tlSynthV012Axes(TL_V012_HITMARKS, TL_V015_FX_HITMARKS);
    g('tlRenderChart')();
    let wrap = dom.window.$('tlChartWrap');
    const seg0 = wrap.querySelector('.tl-seg-buff');
    const fx0 = [...wrap.querySelectorAll('.tl-hmline-fx')];
    if (fx0.length !== 2) throw new Error(`缩放前应有 2 条 .tl-hmline-fx，实际 ${fx0.length}`);
    const ts0 = fx0.map(l => l.getAttribute('data-t'));
    const styles0 = fx0.map(l => l.getAttribute('style'));
    // 放大 10×：增益段宽 36px → 360px，文字从空变成「护盾 · 试作金珀」
    g('tlSetZoom')(10);
    wrap = dom.window.$('tlChartWrap');
    const seg1 = wrap.querySelector('.tl-seg-buff');
    if (seg1 !== seg0) throw new Error('缩放不应重建增益段 DOM（段节点引用变化了）');
    const fx1 = [...wrap.querySelectorAll('.tl-hmline-fx')];
    if (fx1.length !== fx0.length) throw new Error(`缩放后 .tl-hmline-fx 数量应保持 ${fx0.length}，实际 ${fx1.length}`);
    fx1.forEach((ln, i) => {
      if (ln !== fx0[i]) throw new Error(`缩放后第 ${i + 1} 条 .tl-hmline-fx 节点被重建了`);
      if (ln.getAttribute('data-t') !== ts0[i]) throw new Error(`缩放后第 ${i + 1} 条 .tl-hmline-fx 顺序 / 时间变了`);
      if ((ln.getAttribute('style') || '') !== styles0[i]) throw new Error('.tl-hmline-fx 用百分比定位，缩放后 left 不应被重算');
    });
    const txt1 = seg1.querySelector('.tl-seg-txt');
    if (!txt1) throw new Error('缩放后增益段 .tl-seg-txt 丢失（tlApplyZoom 不应清掉竖线 / 文字容器）');
    if (txt1.textContent !== '护盾 · 试作金珀') throw new Error('放大后增益段文字应更新为两段命名，实际：' + JSON.stringify(txt1.textContent));
    // 缩回 1×
    g('tlSetZoom')(1);
    wrap = dom.window.$('tlChartWrap');
    const seg2 = wrap.querySelector('.tl-seg-buff');
    if (seg2 !== seg0) throw new Error('缩小不应重建增益段 DOM');
    const fx2 = [...wrap.querySelectorAll('.tl-hmline-fx')];
    if (fx2.length !== 2) throw new Error('缩小后 .tl-hmline-fx 数量应保持 2');
    if (fx2.some((ln, i) => ln !== fx0[i])) throw new Error('缩小后 .tl-hmline-fx 节点被重建了');
    return '缩放前后 .tl-hmline-fx 节点 / 数量 / 顺序 / left 均不变；增益段 DOM 未重建；文字随宽度更新不丢';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

check('Q57：摘要增加「效果命中」项，取 axes.summary.effectHitCount，紧跟在「命中」之后', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    tl0._result = null;   // 只用轴摘要（引擎摘要没有 effectHitCount）
    tl0._axes = {
      durationMs: 60000,
      summary: { actionCount: 1, hitCount: 7, effectHitCount: 12, effectHitSegmentCount: 3 },
      rows: [],
    };
    g('tlRenderSummary')();
    const html = dom.window.$('tlSummary').innerHTML;
    if (!/效果命中<\/span>\s*<b>12<\/b>/.test(html)) throw new Error('摘要应显示「效果命中 12」，实际：' + html.slice(0, 600));
    const iHit = html.indexOf('>命中</span>');
    const iEff = html.indexOf('>效果命中</span>');
    if (iHit < 0 || iEff < 0) throw new Error('摘要缺少「命中」或「效果命中」项：' + html.slice(0, 600));
    if (!(iEff > iHit)) throw new Error('「效果命中」应紧跟在「命中」之后（先命中后效果命中）');
    // effectHitCount 没数据时显示占位符「—」，不报错
    tl0._axes = { durationMs: 60000, summary: { hitCount: 3 }, rows: [] };
    g('tlRenderSummary')();
    const html2 = dom.window.$('tlSummary').innerHTML;
    if (!/效果命中<\/span>\s*<b>[^<]*<\/b>/.test(html2)) throw new Error('缺少 effectHitCount 时摘要仍应显示「效果命中」项');
    return '摘要「命中」后新增「效果命中 12」；无数据时显示占位符';
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

check('Q98：摘要「敌人攻击后移」= 轴摘要 delayCount/帧数/冻结·超载次数；无后移时不显示', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    tl0._result = null;   // 只用轴摘要
    tl0._axes = {
      durationMs: 60000,
      summary: {
        enemyAttackDelayCount: 2, enemyAttackFrozenFrames: 120, enemyAttackOverloadFrames: 60,
        enemyFreezeCount: 1, enemyOverloadDelayCount: 2,
      },
      rows: [],
    };
    g('tlRenderSummary')();
    const html = dom.window.$('tlSummary').innerHTML;
    if (!/敌人攻击后移<\/span>\s*<b>2 次 \/ 3\.0s（冻结 1 次 \/ 超载 2 次）<\/b>/.test(html)) {
      throw new Error('摘要应显示「敌人攻击后移 2 次 / 3.0s（冻结 1 次 / 超载 2 次）」，实际：' + html.slice(0, 800));
    }
    // 没有后移（delayCount=0）时不出现该项（旧内容不变）
    tl0._axes = { durationMs: 60000, summary: { enemyAttackDelayCount: 0, enemyFreezeCount: 3 }, rows: [] };
    g('tlRenderSummary')();
    const html2 = dom.window.$('tlSummary').innerHTML;
    if (html2.includes('敌人攻击后移')) throw new Error('没有后移时摘要不应显示「敌人攻击后移」：' + html2.slice(0, 600));
    return '有后移时显示次数/秒数与冻结·超载次数；无后移时不显示';
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

// v0.12 端到端：真实模拟 → 轴聚合 → DOM。验证 action 段 hitmarks/竖线/tooltip 起止帧与击中·发射时间一致。
check('v0.12 端到端（真实模拟）：动作段 hitmarks 与 HitLaunch 一一对应、竖线数量一致、tooltip 有起止帧与击中/发射时间', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    const mk = (opts) => g('createAction')(opts);
    const attack = mk({ name: '哥伦比娅普攻', character: '哥伦比娅', type: 6, action: 'attack', ensureCast: false });
    attack.index = 246001;
    attack.conditionText = 't < 20';
    const burst = mk({ name: '芙宁娜爆发', character: '芙宁娜', type: 4, action: 'q', ensureCast: false });
    burst.index = 331001;
    burst.conditionText = 't < 0.5';
    const strategy = { info: { name: 'v0.12 端到端回归' }, actions: [burst, attack] };
    const team = ['哥伦比娅', '芙宁娜', '枫原万叶', '钟离'];
    const res = g('tlSimulate')({
      strategy, team,
      settings: g('normalizeTlSettings')({ durationSec: 8, seed: 7, startEnergyPct: 100 }),
    });
    if (!res || res.ok === false) throw new Error('真实模拟失败：' + (res && res.error));
    const launches = res.events.filter((e) => e.type === 'HitLaunch');
    if (!(launches.length >= 3)) throw new Error('真实模拟应产生至少 3 条 HitLaunch（哥伦比娅普攻多段），实际 ' + launches.length);
    const axes = g('tlBuildAxes')(res.events, {
      chars: res.chars, durationMs: res.durationMs,
      buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
    });
    const actionRows = axes.rows.filter((r) => r.lane === 'action');
    const hmAll = [];
    for (const r of actionRows) for (const s of r.segments) for (const h of (s.hitmarks || [])) hmAll.push({ h, seg: s });
    if (hmAll.length !== launches.length) {
      throw new Error(`动作段 hitmarks 总数应等于 HitLaunch 总数：${hmAll.length} vs ${launches.length}`);
    }
    // 每条 hitmark 的帧必须等于某条 HitLaunch 的发射/击中帧，且 projectile 标记一致（不按命中帧）
    const launchKeys = new Set(launches.map((e) => `${e.frame}|${e.projectile ? 1 : 0}`));
    for (const x of hmAll) {
      if (!launchKeys.has(`${x.h.frame}|${x.h.projectile ? 1 : 0}`)) {
        throw new Error(`hitmark ${JSON.stringify(x.h)} 找不到对应的 HitLaunch（按发射帧，不是命中帧）`);
      }
    }
    const segsWithHm = actionRows.flatMap((r) => r.segments).filter((s) => (s.hitmarks || []).length);
    if (!segsWithHm.length) throw new Error('真实模拟后没有任何带 hitmark 的动作段');
    const segText = (s) => (s.tooltip && Array.isArray(s.tooltip.lines) ? s.tooltip.lines.join('\n') : '');
    const seg = segsWithHm[0];
    if (!/起止帧：第 \d+ 帧 – 第 \d+ 帧（60fps）/.test(segText(seg))) {
      throw new Error('动作段 tooltip 缺少起止帧：\n' + segText(seg));
    }
    if (!/(击中时间|发射时间)：\d+\.\d{3}s（第 \d+ 帧）/.test(segText(seg))) {
      throw new Error('动作段 tooltip 缺少击中/发射时间（秒+帧）：\n' + segText(seg));
    }
    if (seg.frame === undefined && !seg.frames) {
      throw new Error('动作段缺少 frames 字段（轴聚合契约 v0.12）');
    }
    // 增益轴 / CD 轴 tooltip 也要有起止帧（Q49）
    const buffRow = axes.rows.find((r) => r.lane === 'buff' && r.segments.length);
    if (buffRow && !/起止帧：第 \d+ 帧 – 第 \d+ 帧/.test(segText(buffRow.segments[0]))) {
      throw new Error('增益轴 tooltip 缺少起止帧：\n' + segText(buffRow.segments[0]));
    }
    const cdRow = axes.rows.find((r) => r.lane === 'cd' && r.segments.length);
    if (cdRow && !/起止帧：第 \d+ 帧 – 第 \d+ 帧/.test(segText(cdRow.segments[0]))) {
      throw new Error('CD 轴 tooltip 缺少起止帧：\n' + segText(cdRow.segments[0]));
    }
    // 渲染 DOM：每条「不同发射/击中帧」一根竖线（同一帧多次 hitmark 在轴上位置相同，只画一根，tooltip 用 ×N）
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = axes;
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    // Q57 起增益轴也会画 .tl-hmline（带 .tl-hmline-fx），这里只统计动作轴竖线，避免把效果命中算进来
    const domLines = [...wrap.querySelectorAll('.tl-seg-action .tl-hmline')];
    const distinctHm = new Set(hmAll.map((x) => `${x.h.tMs}|${x.h.frame}|${x.h.projectile ? 1 : 0}`)).size;
    if (domLines.length !== distinctHm) {
      throw new Error(`竖线数量应等于不同 hitmark 帧数：DOM ${domLines.length} vs ${distinctHm}（hitmark 总数 ${hmAll.length}）`);
    }
    const domActionSegs = [...wrap.querySelectorAll('.tl-seg-action')];
    const domSeg = domActionSegs.find((el) => el.querySelector('.tl-hmline'));
    if (!domSeg) throw new Error('动作轴段里没有渲染出 .tl-hmline');
    const title = domSeg.getAttribute('title') || '';
    if (!/起止帧：第 \d+ 帧 – 第 \d+ 帧/.test(title) || !/(击中时间|发射时间)：\d+\.\d{3}s（第 \d+ 帧）/.test(title)) {
      throw new Error('动作段 title（tooltip）缺少起止帧或击中/发射时间：\n' + title);
    }
    return `HitLaunch ${launches.length} = 轴 hitmarks = DOM 竖线 ${domLines.length}；tooltip 起止帧 + 击中/发射时间齐全`;
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

// v0.20/Q77 端到端：合成事件 → tlBuildAxes → DOM title。
// 验证动作轴 tooltip 只剩游戏侧信息（按键接收帧）、不再串 BGI 指令信息；指令轴 1.275s 按 floor 显示第 76 帧。
check('v0.20/Q77 端到端：动作轴 DOM tooltip 无 BGI 字段、含按下/松开接收帧；指令轴 1.275s → 第 76 帧', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    const evs = [
      // 指令 1275–1400ms：1275ms 落在第 76 帧（旧 round 口径会显示第 77 帧）；1400ms 恰在帧边界 → 最后覆盖帧 83
      { t: 1275, type: 'CommandStart', char: '芙宁娜', actionId: 'q71c', index: 7, priority: 7, name: '开E', cmdIndex: 0, condition: 'e-ready' },
      { t: 1300, type: 'ActionStart', char: '芙宁娜', action: 'skill', actionId: 1, pressFrame: 76, releaseFrame: 78 },
      { t: 1400, type: 'CommandEnd', char: '芙宁娜', actionId: 'q71c', index: 7, priority: 7, name: '开E', cmdIndex: 0, tMs: 1400, retries: 0, result: 'ok' },
      { t: 1500, type: 'ActionEnd', char: '芙宁娜', action: 'skill', actionId: 1, endMs: 1500, reason: 'natural' },
    ];
    const axes = g('tlBuildAxes')(evs, {
      chars: [{ key: '芙宁娜', name: '芙宁娜', el: 2, slot: 0 }],
      durationMs: 2000, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
    });
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = axes;
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const actionEl = wrap.querySelector('.tl-seg-action');
    // C 口径：没有独立 Decision 事件的动作前也会合成一段普通决策段（同一行），这里要挑非决策的指令段
    const cmdEl = [...wrap.querySelectorAll('.tl-seg-command')]
      .find((el) => !String(el.getAttribute('class') || '').includes('tl-seg-decision'));
    if (!actionEl) throw new Error('没有渲染出动作轴段');
    if (!cmdEl) throw new Error('没有渲染出非决策的指令轴段');
    const at = actionEl.getAttribute('title') || '';
    if (!at.includes('按下接收帧：第 76 帧') || !at.includes('松开接收帧：第 78 帧')) {
      throw new Error('动作段 title 缺少按下/松开接收帧：\n' + at);
    }
    if (/\bindex：|priority：|触发条件：|子指令：|指令串：/.test(at)) {
      throw new Error('动作段 title 不应再出现 BGI 侧信息：\n' + at);
    }
    const ct = cmdEl.getAttribute('title') || '';
    if (!ct.includes('起止帧：第 76 帧 – 第 83 帧（60fps）')) {
      throw new Error('指令段 title 起止帧应按下述口径显示「第 76 帧 – 第 83 帧」：\n' + ct);
    }
    if (!/动作：index 7/.test(ct) || !/触发条件：e-ready/.test(ct)) {
      throw new Error('指令轴自己的 tooltip 应保留 BGI 侧 index / 触发条件：\n' + ct);
    }
    return '动作轴 title：按下 76 / 松开 78、无 BGI 字段；指令轴 title：第 76–83 帧 + index/触发条件保留';
  } finally {
    tl0._axes = savedAxes;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
});

// v0.15 端到端（真实模拟《火芙万茜》= 茜特菈莉/玛薇卡/芙宁娜/枫原万叶）：
// 轴聚合在增益轴段挂 seg.hitmarks（Q57）→ UI 画 .tl-hmline-fx，摘要出现「效果命中」。
check('v0.15 端到端（真实模拟《火芙万茜》）：增益轴出 .tl-hmline-fx、摘要出现「效果命中」', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    const strategy = JSON.parse(fs.readFileSync(findSampleJson('火芙万茜.json'), 'utf8'));
    const team = ['茜特菈莉', '玛薇卡', '芙宁娜', '枫原万叶'];
    const res = g('tlSimulate')({
      strategy, team,
      settings: g('normalizeTlSettings')({
        durationSec: 120, seed: 12345,
        ping: { min: 80, avg: 80, max: 80 },
        ocr: { min: 65, avg: 65, max: 65 },
        ancient: { min: 55, avg: 55, max: 55 },
      }),
    });
    if (!res || res.ok === false) throw new Error('真实模拟失败：' + (res && res.error));
    const axes = g('tlBuildAxes')(res.events, {
      chars: res.chars, durationMs: res.durationMs,
      buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
    });
    const buffSegs = axes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
    const fxSegs = buffSegs.filter((s) => Array.isArray(s.hitmarks) && s.hitmarks.length);
    const sumFx = fxSegs.reduce((n, s) => n + s.hitmarks.length, 0);
    if (!(sumFx > 0)) throw new Error('《火芙万茜》真实数据在增益轴上没有任何效果命中段（Q57 轴聚合未接入？）');
    const eff = Number(axes.summary && axes.summary.effectHitCount);
    if (!(eff > 0)) throw new Error('summary.effectHitCount 应 > 0，实际 ' + eff + '（Q57 轴聚合未接入？）');
    if (eff !== sumFx) throw new Error(`summary.effectHitCount（${eff}）应等于增益轴段 hitmarks 总数（${sumFx}）`);
    // 轴侧 tooltip / flag 与契约 §6.1 v0.15 一致（渲染层只读，不重新解释事件）
    const segText = (s) => (s.tooltip && Array.isArray(s.tooltip.lines) ? s.tooltip.lines.join('\n') : '');
    if (!/效果命中[：:]\s*\d+\s*次/.test(segText(fxSegs[0]))) {
      throw new Error('带效果命中的增益段 tooltip 缺少「效果命中：N 次」：\n' + segText(fxSegs[0]));
    }
    // 渲染：真实轴 → DOM
    tl0._result = res;
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = axes;
    g('tlRenderChart')();
    g('tlRenderSummary')();
    const wrap = dom.window.$('tlChartWrap');
    const fxDom = [...wrap.querySelectorAll('.tl-seg-buff .tl-hmline-fx')];
    if (!fxDom.length) throw new Error('增益轴段里没有渲染出 .tl-hmline-fx（Q57 UI 未生效？）');
    // 同一帧只画一根：DOM 数量 = 各增益段按 (tMs, frame) 去重后的 hitmark 数之和
    const distinct = fxSegs.reduce((n, s) => n + new Set(s.hitmarks.map((h) => `${h.tMs}|${Math.round(Number(h.frame))}`)).size, 0);
    if (fxDom.length !== distinct) throw new Error(`增益轴 .tl-hmline-fx 数量应等于同帧去重后 hitmark 数：DOM ${fxDom.length} vs ${distinct}（hitmark 总数 ${sumFx}）`);
    for (const ln of fxDom) {
      if (ln.tagName !== 'I') throw new Error('增益轴竖线应为 <i> 元素');
      if (!ln.classList.contains('tl-hmline')) throw new Error('.tl-hmline-fx 必须同时带 .tl-hmline（复用动作轴几何）');
      if (!ln.parentNode.classList.contains('tl-seg-buff')) throw new Error('.tl-hmline-fx 画到了非增益轴段');
      if (!ln.getAttribute('data-t') || !ln.getAttribute('data-frame')) throw new Error('.tl-hmline-fx 缺少 data-t / data-frame');
    }
    const sumHtml = dom.window.$('tlSummary').innerHTML;
    if (!new RegExp('效果命中</span>\\s*<b>' + eff + '</b>').test(sumHtml)) {
      throw new Error('摘要应显示「效果命中 ' + eff + '」，实际：' + sumHtml.slice(0, 800));
    }
    return `火芙万茜：summary.effectHitCount=${eff}，${fxSegs.length} 个增益段带 hitmarks（共 ${sumFx} 条），DOM .tl-hmline-fx ${fxDom.length}（同帧去重）；摘要「效果命中 ${eff}」`;
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

/* ---------------- 动作轴预览 v0.22 / W4：增益轴效果命中 tick 的「准周期」扩展修复 ---------------- */
// 实测 bug：爱可菲 E「低温冷藏模式」段内 tick 真实间隔 58.5 帧、被观测成 58/59 交替、声明 i 取整成 59。
// 旧 tlAxesFxOffsets 把这种「准周期」误判成不规则多模式，再对**每个观测 tick** 按 i 做等差扩展：
// 相邻观测 tick 只差 58/59 帧 → 两列等差序列错开 1 帧互相叠加，越靠后 1 帧间隔的重复 hitmark 越多
// （实测 197 帧起、1318 帧长的段里，760~763 帧出现密集点，共 110 条 hitmark / 90 个 1 帧间隔）。
// 修复：准周期 → 观测值 + 按「观测到的平均步长」从末 tick 续推；真·不规则多模式 → 只画观测 tick。
const TL_W4_FRAME_MS = 1000 / 60;
/** 调仓库里的 tlAxesFxOffsets 生成帧偏移（vm 上下文里的全局函数） */
const tlW4FxOffsets = (ent, refMs, segEndMs) => g('tlAxesFxOffsets')(ent, refMs, segEndMs);
/** 升序后的相邻帧差 */
const tlW4Gaps = (offs) => {
  const s = offs.slice().sort((a, b) => a - b);
  return s.slice(1).map((v, i) => v - s[i]);
};
/** 相邻差 ≤2 帧的“密集点”数量：1 帧间隔是本次 bug 的直接指纹 */
const tlW4TinyGaps = (offs) => tlW4Gaps(offs).filter((d) => d <= 2).length;

check('W4：爱可菲 escoffier-skill 段（197 帧起 / 1318 帧长）只挂观测 tick、无 1 帧密集 hitmark', () => {
  const startMs = Math.round(197 * TL_W4_FRAME_MS);
  const endMs = startMs + Math.round(1318 * TL_W4_FRAME_MS);
  const evs = [
    { t: 0, type: 'ActionStart', char: '爱可菲', action: 'skill', actionId: 1, tMs: 0 },
    { t: startMs, type: 'StatusAdd', char: '爱可菲', key: 'escoffier-skill', kind: 'status', tMs: startMs, durationFrames: 1318, infinite: false },
    { t: endMs, type: 'StatusRemove', char: '爱可菲', key: 'escoffier-skill', tMs: endMs, reason: 'duration' },
  ];
  const axes = g('tlBuildAxes')(evs, {
    chars: [{ key: '爱可菲', name: '爱可菲', el: 1, slot: 0, cons: 0 }],
    durationMs: 60000, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
  });
  const segs = axes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments).filter((s) => s.startMs === startMs);
  if (segs.length !== 1) throw new Error(`应生成 1 个 escoffier-skill 增益段，实际 ${segs.length}`);
  const seg = segs[0];
  if (seg.startMs !== startMs || seg.endMs !== endMs) throw new Error(`增益段起止应 ${startMs}–${endMs}，实际 ${seg.startMs}–${seg.endMs}`);
  const real = g('TL_FXHITS')['escoffier-skill'][0];
  if (!real || real.i !== 59) throw new Error('TL_FXHITS 里 escoffier-skill 条目缺失 / 周期不是 59');
  const wantMs = real.t.map((o) => Math.round(startMs + o * 1000 / 60)).filter((tMs) => tMs >= startMs && tMs < endMs);
  const wantFrames = wantMs.map((tMs) => Math.round(tMs * 60 / 1000));
  // 观测 21 tick；最后一个 tick 偏移 1323 帧 > 段长 1318 帧 → 段内只应有 20 个
  if (wantFrames.length !== 20) throw new Error(`用例前提：段内观测 tick 应为 20 个（21 个观测中末 tick 1323 > 1318），实际 ${wantFrames.length}`);
  const hs = seg.hitmarks || [];
  if (hs.length !== wantFrames.length) {
    throw new Error(`段内 hitmark 数应 = 段内观测 tick 数 ${wantFrames.length}（旧版错位叠加会膨胀到 110），实际 ${hs.length}`);
  }
  if (JSON.stringify(hs.map((h) => h.frame)) !== JSON.stringify(wantFrames)) {
    throw new Error('段内 hitmark 帧应逐一等于观测 tick：' + JSON.stringify(hs.map((h) => h.frame)) + ' vs ' + JSON.stringify(wantFrames));
  }
  if (JSON.stringify(hs.map((h) => h.tMs)) !== JSON.stringify(wantMs)) {
    throw new Error('段内 hitmark 时刻应逐一等于「段起点 + 观测偏移」：' + JSON.stringify(hs.map((h) => h.tMs)) + ' vs ' + JSON.stringify(wantMs));
  }
  if (JSON.stringify(wantFrames.slice(0, 3)) !== JSON.stringify([350, 409, 467])) {
    throw new Error('前三个命中帧应随 197 帧段起点落在 350/409/467，实际 ' + JSON.stringify(wantFrames.slice(0, 3)));
  }
  const hmMs = hs.map((h) => h.tMs);
  const hmFrames = hs.map((h) => h.frame);
  const gaps = tlW4Gaps(hmFrames);
  if (tlW4TinyGaps(hmFrames) !== 0) throw new Error('不应出现间隔 ≤2 帧的密集 hitmark，实际相邻差：' + gaps.join(','));
  if (gaps.some((d) => d < 50 || d > 70)) throw new Error('相邻命中间隔应始终在 58/59 帧附近，实际：' + gaps.join(','));
  if (!(seg.flags || []).includes('fxhit') || (seg.flags || []).includes('fxCapped')) {
    throw new Error('段 flags 应含 fxhit 且不含 fxCapped，实际：' + JSON.stringify(seg.flags));
  }
  const tip = (seg.tooltip && seg.tooltip.lines) || [];
  if (!/效果命中：20 次/.test(tip.join('\n'))) throw new Error('tooltip 应写「效果命中：20 次」：\n' + tip.join('\n'));
  if (Number(axes.summary && axes.summary.effectHitCount) !== 20) {
    throw new Error('summary.effectHitCount 应为 20，实际 ' + (axes.summary && axes.summary.effectHitCount));
  }
  return `段 ${startMs}–${endMs}ms（第 197–1515 帧）：20 个观测 tick（350…1462），间隔 58/59，0 个 1 帧密集点（旧版 110 条 hitmark / 90 个 1 帧点）`;
});

check('W4：准周期（58/59 交替、i=59）按观测平均步长续推，不产生 1 帧密集（旧版 300 条截断）', () => {
  const real = g('TL_FXHITS')['escoffier-skill'][0];
  const offs = tlW4FxOffsets(real, 0, 600 * 1000);        // 600s 长段：暴露“多列叠加”
  if (JSON.stringify(offs.slice(0, real.t.length)) !== JSON.stringify(real.t)) {
    throw new Error('准周期序列必须先原样保留全部观测 tick，实际前 ' + real.t.length + ' 个：' + JSON.stringify(offs.slice(0, real.t.length)));
  }
  if (offs.length <= real.t.length) throw new Error('准周期序列应继续按观测步长向后扩展，实际没有扩展');
  if (tlW4TinyGaps(offs) !== 0) throw new Error('准周期扩展不应产生 1 帧密集点，实际相邻差：' + tlW4Gaps(offs).join(','));
  const gaps = tlW4Gaps(offs);
  if (gaps.some((d) => d < 57 || d > 61)) throw new Error('准周期续推的相邻间隔应保持 57~61 帧，实际：' + gaps.join(','));
  // 600s ÷ 0.975s ≈ 615 条；旧版“每个观测 tick 一列等差序列”会叠加到 6153 条
  if (offs.length > 700) throw new Error('准周期扩展不应出现多列叠加（应约 615 条，旧版 6153 条），实际 ' + offs.length);
  return `观测 ${real.t.length} 条 + 按 58.5 帧续推 → 共 ${offs.length} 个 offset，间隔 57~61，0 个 1 帧密集点（旧版 6153）`;
});

check('W4：严格周期（相邻差恒等于 i）仍从末 tick 按 i 扩展（既有行为不变）', () => {
  const offs = tlW4FxOffsets({ m: 'periodic', r: 'status_start', t: [74, 133, 192], i: 59, a: '' }, 0, 10000);
  if (JSON.stringify(offs.slice(0, 3)) !== JSON.stringify([74, 133, 192])) throw new Error('严格周期应原样保留观测 tick：' + JSON.stringify(offs.slice(0, 3)));
  if (offs.length <= 3) throw new Error('严格周期应从末 tick 按 i 继续扩展，实际没有扩展');
  for (let k = 3; k < offs.length; k++) {
    if (Math.round((offs[k] - offs[k - 1]) * 100) / 100 !== 59) throw new Error(`第 ${k + 1} 个 offset 应由前一个 +59 得到，实际差 ${offs[k] - offs[k - 1]}`);
  }
  // 真实数据：oz-active 10 个观测（i=59）在长段下同样保持 59 帧等差扩展
  const oz = g('tlAxesFxEntriesOf')(g('TL_FXHITS')['oz-active']).entries[0];
  const ozOffs = tlW4FxOffsets(oz, 0, 120 * 1000);
  if (ozOffs.length <= oz.t.length) throw new Error('oz-active 严格周期序列应继续扩展');
  if (tlW4Gaps(ozOffs).some((d) => d !== 59)) throw new Error('oz-active 扩展间隔应恒为 59：' + tlW4Gaps(ozOffs).join(','));
  return `t=[74,133,192] + i=59 → ${offs.length} 个 offset；oz-active ${oz.t.length} → ${ozOffs.length}（间隔恒 59）`;
});

check('W4：真·不规则多模式序列只保留观测 tick（不再对每个 tick 按 i 扩展）', () => {
  // shenheburst：差 30/87/32/85/34/83…（每两个一个周期、两个观测 tick 间隔不等），旧版对 12 个 tick 各按 i=30
  // 扩展 → 7030 条 / 4682 个 1 帧点；新逻辑只画观测 tick。
  const sh = g('tlAxesFxEntriesOf')(g('TL_FXHITS')['shenheburst']).entries[0];
  const shOffs = tlW4FxOffsets(sh, 0, 600 * 1000);
  if (JSON.stringify(shOffs) !== JSON.stringify(sh.t)) {
    throw new Error(`shenheburst（12 条观测）应只保留观测 tick，实际 ${shOffs.length} 条（多出 ${shOffs.length - sh.t.length} 条）`);
  }
  const synth = tlW4FxOffsets({ m: 'periodic', r: 'status_start', t: [10, 40, 80, 90, 140], i: 30, a: '' }, 0, 600 * 1000);
  if (JSON.stringify(synth) !== JSON.stringify([10, 40, 80, 90, 140])) throw new Error('合成不规则多模式序列也应只保留观测 tick，实际 ' + JSON.stringify(synth));
  return `shenheburst 12 条观测 → 12 条（旧版 7030 条 / 4682 个 1 帧点）；合成序列不扩展`;
});

check('W4：single / on_trigger 条目仍只按观测值、不扩展', () => {
  const single = tlW4FxOffsets({ m: 'single', r: 'status_start', t: [485], i: null, a: '' }, 0, 600000);
  if (JSON.stringify(single) !== JSON.stringify([485])) throw new Error('single 应只返回观测值，实际 ' + JSON.stringify(single));
  // 即使数据里给了 i，m='single' 也不得做周期扩展
  const singleWithI = tlW4FxOffsets({ m: 'single', r: 'status_start', t: [100, 200], i: 50, a: '' }, 0, 600000);
  if (JSON.stringify(singleWithI) !== JSON.stringify([100, 200])) throw new Error('m=single 带 i 也不应扩展，实际 ' + JSON.stringify(singleWithI));
  const onTrig = tlW4FxOffsets({ m: 'on_trigger', r: 'trigger_action_start', t: [26, 32, 38], i: null, a: 'attack' }, 0, 600000);
  if (JSON.stringify(onTrig) !== JSON.stringify([26, 32, 38])) throw new Error('on_trigger 应只返回观测值，实际 ' + JSON.stringify(onTrig));
  // 真实数据：夜兰 Q 协同攻击 3 个偏移（差 6 帧）不扩展；托马 Q 带 i=60 但 m=on_trigger 同样不扩展
  const yelan = g('TL_FXHITS')['yelanburst'][0];
  if (JSON.stringify(tlW4FxOffsets(yelan, 0, 600000)) !== JSON.stringify(yelan.t)) throw new Error('yelanburst 不应扩展');
  const thoma = g('TL_FXHITS')['thoma-q'][0];
  if (JSON.stringify(tlW4FxOffsets(thoma, 0, 600000)) !== JSON.stringify(thoma.t)) throw new Error('thoma-q（on_trigger + i=60）不应扩展');
  return 'single（含带 i 的合成例）/ on_trigger（含 i=60 的托马 Q）均只返回观测值';
});

check('W4：单周期多段命中（旅行者冰 E：i=176、t=[187,200]）保留“每周期重复”旧行为、不产生密集点', () => {
  // source_audit：“star ticks first at E+178f, then every 176f；each tick fires 2 crystals at +0f/+13f
  // => damage at +187f/+200f, then every 176f”。t 只覆盖一个周期，不能当准周期主序列续推。
  const ent = g('tlAxesFxEntriesOf')(g('TL_FXHITS')['luminecryo::travelercryo-e']).entries[0];
  if (JSON.stringify(ent.t) !== JSON.stringify([187, 200]) || ent.i !== 176) {
    throw new Error('用例前提：旅行者冰 E 应为 i=176、t=[187,200]，实际 ' + JSON.stringify(ent));
  }
  const offs = tlW4FxOffsets(ent, 0, Math.round(739 * TL_W4_FRAME_MS));   // 段长 = 状态持续 739 帧
  const s = offs.slice().sort((a, b) => a - b);
  if (JSON.stringify(s.slice(0, 2)) !== JSON.stringify([187, 200])) throw new Error('前两发命中应为观测的 187/200，实际 ' + JSON.stringify(s.slice(0, 2)));
  if (s.length < 6) throw new Error('单周期两次命中应每 176 帧重复（段内应 ≥6 条），实际 ' + s.length);
  // 每周期两发：187,200,363,376,539,552,…（间隔 13/163 交替）；旧版与新版一致
  const gaps = tlW4Gaps(s);
  if (tlW4TinyGaps(s) !== 0) throw new Error('“每周期两发”不应被判成 1 帧密集，实际相邻差：' + gaps.join(','));
  if (gaps.some((d) => !((d >= 10 && d <= 16) || (d >= 160 && d <= 166)))) {
    throw new Error('相邻间隔应为 13/163 帧交替，实际：' + gaps.join(','));
  }
  return `i=176 单周期两发 → ${s.length} 条（187,200,363,376,…），间隔 13/163，0 个密集点`;
});

check('W4：声明 i 明显错误（kleeq i=12、观测差 ~107）时按观测步长续推，不按 i 铺满', () => {
  const ent = g('tlAxesFxEntriesOf')(g('TL_FXHITS')['kleeq']).entries[0];
  const obs = ent.t;
  const offs = tlW4FxOffsets(ent, 0, 120 * 1000);
  if (JSON.stringify(offs.slice(0, obs.length)) !== JSON.stringify(obs)) throw new Error('kleeq 应原样保留观测 tick，实际前 ' + obs.length + ' 个：' + JSON.stringify(offs.slice(0, obs.length)));
  // 观测差 108/107/102/107/108 → 平均 ~106.4；120s 内约 6 + 61 = 67 条。旧版按 i=12 → ~3500 条（600s 下 8778 条）
  if (offs.length > 100) throw new Error('kleeq 不应按 i=12 铺满（旧版 120s 内 ~3500 条），实际 ' + offs.length + ' 条');
  const gaps = tlW4Gaps(offs);
  if (tlW4TinyGaps(offs) !== 0) throw new Error('kleeq 不应出现 1 帧密集点，实际相邻差：' + gaps.join(','));
  if (gaps.some((d) => d < 80)) throw new Error('kleeq 相邻间隔应约 100+ 帧，实际：' + gaps.join(','));
  return `kleeq 观测 6 条 → 120s 内 ${offs.length} 条（间隔 ~106，旧版 ~3500 条 / 5826 个 1 帧点）；数据建议：i=12 与真实间隔 ~107 不符`;
});

check('W4：观测间隔与声明周期差 1~4 帧（芙宁娜沙龙成员 i=204/309）仍按真实间隔续推、无密集点', () => {
  const ents = g('tlAxesFxEntriesOf')(g('TL_FXHITS')['furina-skill']).entries;
  if (ents.length !== 3) throw new Error('furina-skill 应有 3 个沙龙成员条目，实际 ' + ents.length);
  const out = [];
  for (const ent of ents) {
    const base = ent.t.length > 1 ? ent.t[1] - ent.t[0] : ent.i;
    const offs = tlW4FxOffsets(ent, 0, 300 * 1000);
    if (offs.length <= ent.t.length) throw new Error(`furina-skill i=${ent.i} 应继续扩展（300s 长段），实际只有观测值`);
    const gaps = tlW4Gaps(offs);
    if (tlW4TinyGaps(offs) !== 0) throw new Error(`furina-skill i=${ent.i} 出现 1 帧密集点：${gaps.join(',')}`);
    if (gaps.some((d) => Math.abs(d - base) > 1)) throw new Error(`furina-skill i=${ent.i} 续推间隔应按观测差 ${base}，实际：${gaps.join(',')}`);
    out.push(`i=${ent.i}→步长 ${base}（${offs.length} 条）`);
  }
  return '芙宁娜三条沙龙成员：' + out.join('；');
});

// 全表审计：TL_FXHITS 全部条目在超长段下的“1 帧密集”指纹必须为 0（本次 bug 之外不允许新增例外）。
// 修复前：shenheburst（7030/4682）、kleeq（8778/5834）、escoffier-skill（6153/5850）、durin-burst-white（5910/5605）、
// Baizhu Seamless shield（723/482）、ajaw（723/360）、furina-skill（175/87）等都会炸出大量 1 帧密集点。
check('W4 全表审计：TL_FXHITS 全部条目在 600s 长段下 0 个 ≤2 帧密集点、观测 tick 全保留', () => {
  const table = g('TL_FXHITS');
  const entriesOf = g('tlAxesFxEntriesOf');
  const keys = Object.keys(table);
  // 允许的合理例外（当前为空：效果命中 tick 的最小真实间隔是 yelanburst 的 6 帧，不存在 ≤2 帧的合法双发）
  const ALLOW_DENSE = [];
  const REF = 1000;
  const SEG_END = REF + 600 * 1000;
  let rawEntries = 0, keptEntries = 0, offsetsTotal = 0;
  const dense = [];
  for (const key of keys) {
    const res = entriesOf(table[key]);
    rawEntries += res.raw;
    for (const ent of res.entries) {
      keptEntries++;
      const offs = tlW4FxOffsets(ent, REF, SEG_END);
      offsetsTotal += offs.length;
      const s = offs.slice().sort((a, b) => a - b);
      // 观测 tick 必须全保留（扩展只能追加，不能丢/改观测值）
      const got = new Set(s.map((v) => Math.round(v * 100) / 100));
      for (const o of ent.t) {
        if (!got.has(Math.round(o * 100) / 100)) throw new Error(`${key} 丢失观测 tick ${o}（offsets 里没有）`);
      }
      for (let k = 1; k < s.length; k++) {
        const gap = s[k] - s[k - 1];
        if (gap <= 2) dense.push(`${key}(i=${ent.i},gap=${gap})`);
      }
    }
  }
// v0.25：Q57 基线 53 键 / 62 原始条目 / 59 去重后；白名单接入 6 个新键各 1 条（action_start 5 + trigger_hit 1）→ 59 / 68 / 65
// v0.28：钟离 Stone Stele (Initial) 入白名单（action_start 第 6 条）→ 59 / 69 / 66
  if (keys.length !== 59) throw new Error(`状态键数应为 59（Q57 基线 53 + v0.25 白名单 6），实际 ${keys.length}`);
if (rawEntries !== 69) throw new Error(`原始条目数应为 69（Q57 基线 62 + v0.25 白名单 6 + v0.28 钟离 1），实际 ${rawEntries}`);
if (keptEntries !== 66) throw new Error(`近似去重后条目数应为 66（59 + 新增 7 条各 1 条），实际 ${keptEntries}`);
  const bad = dense.filter((d) => !ALLOW_DENSE.some((a) => d.startsWith(a + '(')));
  if (bad.length) throw new Error(`长段下仍出现 ≤2 帧密集点（${bad.length} 个）：` + bad.slice(0, 8).join('，'));
  return `59 键 / 69 条原始条目（去重后 ${keptEntries}）/ 共 ${offsetsTotal} 个 offset：0 个 ≤2 帧密集点；${ALLOW_DENSE.length} 条允许例外`;
});

/* ---------------- 动作轴预览 v0.17：P3 特殊资源变化（规格 §3） ---------------- */

/**
 * P3 合成事件：两个真实动作段（actionId=1 的段 1000–3000ms = 有资源变化；actionId=2 的段 4000–6000ms = 无资源）。
 * ResourceChange payload 与引擎契约 §2.2 一致：{char, resource, resIdx, kind, delta, value, max, frame, tMs, actionId, cause}。
 */
function tlV017ResSynthetic() {
  return [
    { type: 'ActionStart', char: '玛薇卡', action: 'attack', t: 1000, actionId: 1 },
    { type: 'ActionEnd', char: '玛薇卡', action: 'attack', t: 3000, endMs: 3000, reason: 'natural', actionId: 1 },
    { type: 'ActionStart', char: '玛薇卡', action: 'skill', t: 4000, actionId: 2 },
    { type: 'ActionEnd', char: '玛薇卡', action: 'skill', t: 6000, endMs: 6000, reason: 'natural', actionId: 2 },
  ];
}
/** 合成轴：两个动作段 + 指定资源变化事件（只喂给 tlBuildAxes，不经过模拟） */
function tlV017ResAxes(resEvents) {
  return g('tlBuildAxes')(tlV017ResSynthetic().concat(resEvents || []), {
    chars: [{ key: '玛薇卡', name: '玛薇卡', el: 0, slot: 0, cons: 0 }],
    durationMs: 10000, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
  });
}
const tlV017ResSegsOf = (axes) => axes.rows.filter((r) => r.lane === 'action').flatMap((r) => r.segments);
const tlV017ResLinesOf = (seg) => (seg && seg.tooltip && Array.isArray(seg.tooltip.lines)) ? seg.tooltip.lines.map(String) : [];
/**
 * 两条真实资源变化（cause=action / rule）+ 一条 R-H4 回滚（cause=r-h4，必须被排除）：
 *   战斗意志 200 → 0（-200，consume_all）、夜魂值 0 → 80（+80，rule 获取）、战斗意志 0 → 200（+200，r-h4 回滚）
 */
const TL_V017_RES_EVENTS = [
  { type: 'ResourceChange', char: '玛薇卡', t: 2000, tMs: 2000, actionId: 1, resource: 'fighting_spirit', resIdx: 0, kind: 2, delta: -200, value: 0, max: 200, frame: 120, cause: 'action' },
  { type: 'ResourceChange', char: '玛薇卡', t: 2500, tMs: 2500, actionId: 1, resource: 'nightsoul', resIdx: 2, kind: 1, delta: 80, value: 80, max: 80, frame: 150, cause: 'rule' },
  { type: 'ResourceChange', char: '玛薇卡', t: 2600, tMs: 2600, actionId: 1, resource: 'fighting_spirit', resIdx: 0, kind: 1, delta: 200, value: 200, max: 200, frame: 156, cause: 'r-h4' },
];

check('v0.17/P3①：动作段 tooltip 追加「资源变化：中文名 before → after（Δ）」（r-h4 不计；每段最多 4 条 + 「…（共 N 条）」）', () => {
  const axes = tlV017ResAxes(TL_V017_RES_EVENTS);
  const segRes = tlV017ResSegsOf(axes).find((s) => s.startMs === 1000);
  if (!segRes) throw new Error('合成数据没有生成资源动作段（1000ms 起）');
  const lines = tlV017ResLinesOf(segRes);
  const text = lines.join('\n');
  const resLines = lines.filter((l) => l.startsWith('资源变化：'));
  if (resLines.length !== 2) {
    throw new Error(`段 1 应有 2 条资源变化行（2 条 action/rule，r-h4 回滚必须排除），实际 ${resLines.length}：\n` + text);
  }
  if (resLines[0] !== '资源变化：战斗意志 200 → 0（-200）') {
    throw new Error('资源变化行应为「资源变化：战斗意志 200 → 0（-200）」，实际：' + JSON.stringify(resLines[0]));
  }
  if (resLines[1] !== '资源变化：夜魂值 0 → 80（+80）') {
    throw new Error('rule 来源 + 正 delta 的资源变化行应为「资源变化：夜魂值 0 → 80（+80）」，实际：' + JSON.stringify(resLines[1]));
  }
  if (/fighting_spirit|nightsoul/.test(text)) throw new Error('tooltip 不应输出英文资源 key（应取 TL_META 中文名）：\n' + text);
  if (text.includes('资源变化：战斗意志 0 → 200（+200）')) throw new Error('cause=r-h4 的回滚事件不应显示为资源变化行（应视为“已回滚”不计）');
  if (!/起止帧：第 \d+ 帧 – 第 \d+ 帧/.test(text)) throw new Error('资源变化行不应破坏既有的「起止帧」行：\n' + text);
  // 超过 4 条：只列前 4 条 + 「…（共 6 条）」
  const many = [];
  for (let i = 0; i < 6; i++) {
    many.push({ type: 'ResourceChange', char: '玛薇卡', t: 4000 + i * 20, tMs: 4000 + i * 20, actionId: 2, resource: 'nightsoul', resIdx: 2, kind: 1, delta: 1, value: i + 1, max: 80, frame: 240 + i, cause: 'action' });
  }
  const seg2 = tlV017ResSegsOf(tlV017ResAxes(many)).find((s) => s.startMs === 4000);
  const lines2 = tlV017ResLinesOf(seg2);
  const resLines2 = lines2.filter((l) => l.startsWith('资源变化：'));
  if (resLines2.length !== 4) throw new Error(`每段最多列 4 条资源变化行，实际 ${resLines2.length}：\n` + lines2.join('\n'));
  if (!resLines2[0].includes('夜魂值 0 → 1（+1）')) throw new Error('第 1 条资源变化行应保留（夜魂值 0 → 1），实际：' + JSON.stringify(resLines2[0]));
  if (!lines2.includes('…（共 6 条）')) throw new Error('超出 4 条时应显示「…（共 6 条）」，实际：\n' + lines2.join('\n'));
  if (lines2.some((l) => l.includes('夜魂值 5 → 6'))) throw new Error('第 5 条之后的资源变化不应逐条列出');
  return '2 条资源变化行（战斗意志 200 → 0 / 夜魂值 0 → 80，中文名来自 TL_META），r-h4 已排除；6 条时只列 4 条 + 「…（共 6 条）」';
});

check('v0.17/P3②：无资源变化段 tooltip 逐字保持旧内容；资源变化不新增轴 lane、不改段数量/颜色/标记', () => {
  const plain = tlV017ResAxes([]);
  const withRes = tlV017ResAxes(TL_V017_RES_EVENTS);
  // ① 不新增轴 lane / 行（动作 / 指令 / 增益 / CD 四类固定行结构不变）
  const shape = (a) => a.rows.map((r) => [r.lane, r.char, r.charName, r.cat, (r.segments || []).length]);
  if (JSON.stringify(shape(withRes)) !== JSON.stringify(shape(plain))) {
    throw new Error('资源变化不应改变轴行结构（lane / 角色 / cat / 段数量）：\n' + JSON.stringify(shape(withRes)) + '\nvs\n' + JSON.stringify(shape(plain)));
  }
  const lanes = (a) => [...new Set(a.rows.map((r) => r.lane))];
  if (JSON.stringify(lanes(withRes)) !== JSON.stringify(lanes(plain))) throw new Error('资源变化不应新增轴 lane：' + JSON.stringify(lanes(withRes)));
  // ② 逐段比较旧字段：只有 actionId=1 的段（1000–3000ms）tooltip 末尾多 2 行，其余段逐字一致
  const segsP = plain.rows.flatMap((r) => r.segments || []);
  const segsR = withRes.rows.flatMap((r) => r.segments || []);
  if (segsP.length !== segsR.length) throw new Error(`段总数应不变：${segsR.length} vs ${segsP.length}`);
  let changed = 0;
  for (let i = 0; i < segsP.length; i++) {
    const a = segsP[i], b = segsR[i];
    for (const k of ['startMs', 'endMs', 'color', 'cat']) {
      if (a[k] !== b[k]) throw new Error(`第 ${i + 1} 段 ${k} 被资源变化改动：${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`);
    }
    if (JSON.stringify(a.labelSegs) !== JSON.stringify(b.labelSegs)) throw new Error(`第 ${i + 1} 段 labelSegs 被改动`);
    if (JSON.stringify(a.flags || []) !== JSON.stringify(b.flags || [])) throw new Error(`第 ${i + 1} 段 flags 被改动（竖线/颜色标记不得变化）`);
    if (JSON.stringify(a.frames || null) !== JSON.stringify(b.frames || null)) throw new Error(`第 ${i + 1} 段 frames 被改动`);
    const la = tlV017ResLinesOf(a), lb = tlV017ResLinesOf(b);
    const isResSeg = a.startMs === 1000 && a.endMs === 3000;
    if (isResSeg) {
      changed++;
      if (lb.length !== la.length + 2) throw new Error(`有资源变化的段应在旧 tooltip 末尾追加 2 行，实际 ${la.length} → ${lb.length}`);
      if (JSON.stringify(lb.slice(0, la.length)) !== JSON.stringify(la)) throw new Error('资源变化行必须追加在末尾，旧 tooltip 内容逐字不变');
      if (!lb.slice(la.length).every((l) => l.startsWith('资源变化：'))) throw new Error('末尾追加的必须都是「资源变化：」行');
    } else if (JSON.stringify(lb) !== JSON.stringify(la)) {
      throw new Error(`无资源变化的段 tooltip 必须逐字保持旧内容，第 ${i + 1} 段：\n` + JSON.stringify(lb) + '\nvs\n' + JSON.stringify(la));
    }
  }
  if (changed !== 1) throw new Error(`只有 1 个动作段有资源变化，实际 ${changed}`);
  return '轴行/段数量/颜色/flags/frames 不变；只有 1000–3000ms 动作段末尾多 2 行资源变化，其它段 tooltip 逐字一致';
});

check('v0.17/P3③：摘要「资源变化 N 条」= ResourceChange（非 r-h4）条数；0 条时不出现（其它统计照旧）', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  try {
    tl0._result = null;   // 只用轴摘要，避免引擎摘要干扰（引擎 v0.17 尚无 resource 计数字段）
    // ① 3 条（2 条在段 1 + 1 条在段 2）→ 摘要含「资源变化 3 条」
    const third = { type: 'ResourceChange', char: '玛薇卡', t: 5000, tMs: 5000, actionId: 2, resource: 'nightsoul', resIdx: 2, kind: 1, delta: 1, value: 1, max: 80, frame: 300, cause: 'action' };
    const axes3 = tlV017ResAxes(TL_V017_RES_EVENTS.concat([third]));
    if (axes3.summary.resourceChangeCount !== 3) {
      throw new Error('summary.resourceChangeCount 应为 3（排除 r-h4），实际 ' + axes3.summary.resourceChangeCount);
    }
    tl0._axes = axes3;
    g('tlRenderSummary')();
    const box = dom.window.$('tlSummary');
    if (!/资源变化<\/span>\s*<b>3 条<\/b>/.test(box.innerHTML)) {
      throw new Error('摘要应显示「资源变化 3 条」，实际：' + box.innerHTML.slice(0, 800));
    }
    if (!box.textContent.includes('资源变化 3 条')) throw new Error('摘要文本应包含「资源变化 3 条」，实际：' + box.textContent.slice(0, 400));
    // ② 0 条（没有资源事件）→ 不出现该项
    const axes0 = tlV017ResAxes([]);
    if (axes0.summary.resourceChangeCount !== 0) throw new Error('没有资源事件时 resourceChangeCount 应为 0，实际 ' + axes0.summary.resourceChangeCount);
    tl0._axes = axes0;
    g('tlRenderSummary')();
    if (dom.window.$('tlSummary').textContent.includes('资源变化')) throw new Error('没有资源变化时摘要不应出现「资源变化」项');
    // ③ 只有 r-h4 回滚 → 不是“变化”，同样不出现
    const axesRh4 = tlV017ResAxes(TL_V017_RES_EVENTS.filter((e) => e.cause === 'r-h4'));
    if (axesRh4.summary.resourceChangeCount !== 0) throw new Error('r-h4 回滚不应计入资源变化条数');
    tl0._axes = axesRh4;
    g('tlRenderSummary')();
    if (dom.window.$('tlSummary').textContent.includes('资源变化')) throw new Error('只有 r-h4 回滚时摘要不应出现「资源变化」');
    return '3 条 → 「资源变化 3 条」（label + value）；0 条 / 只有 r-h4 回滚时该项不出现';
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

check('v0.17 端到端（真实模拟《火芙万茜》含玛薇卡）：动作轴 tooltip 出现资源变化、摘要「资源变化 N 条」= ResourceChange 事件数', () => {
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedResult = tl0._result;
  const savedZoom = tl0.zoom;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    const strategy = JSON.parse(fs.readFileSync(findSampleJson('火芙万茜.json'), 'utf8'));
    const res = g('tlSimulate')({
      strategy, team: ['茜特菈莉', '玛薇卡', '芙宁娜', '枫原万叶'],
      settings: g('normalizeTlSettings')({
        durationSec: 120, seed: 12345,
        ping: { min: 80, avg: 80, max: 80 },
        ocr: { min: 65, avg: 65, max: 65 },
        ancient: { min: 55, avg: 55, max: 55 },
      }),
    });
    if (!res || res.ok === false) throw new Error('真实模拟失败：' + (res && res.error));
    const axes = g('tlBuildAxes')(res.events, {
      chars: res.chars, durationMs: res.durationMs,
      buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
    });
    // 资源事件条数不写死（数据在并行重生成），只用「>0 / 与事件数一致」的稳健断言
    const rcAll = res.events.filter((e) => e.type === 'ResourceChange');
    const rc = rcAll.filter((e) => String(e.cause || '') !== 'r-h4');
    if (!(rc.length > 0)) throw new Error('《火芙万茜》真实模拟没有产生任何 ResourceChange（P3 数据/引擎未接入？）');
    const n = Number(axes.summary.resourceChangeCount);
    if (n !== rc.length) throw new Error(`轴摘要 resourceChangeCount（${n}）应等于非 r-h4 的 ResourceChange 条数（${rc.length}，全部 ${rcAll.length}）`);
    const actionSegRows = axes.rows.filter((r) => r.lane === 'action');
    const withRes = [];
    for (const row of actionSegRows) {
      for (const s of row.segments) {
        if (tlV017ResLinesOf(s).some((l) => l.startsWith('资源变化：'))) withRes.push({ row, seg: s });
      }
    }
    if (!withRes.length) throw new Error('真实模拟后没有任何动作段 tooltip 带资源变化行');
    const sample = tlV017ResLinesOf(withRes[0].seg).filter((l) => l.startsWith('资源变化：'));
    if (!sample.length || !/资源变化：(战斗意志|夜魂值|蛇之狡谋) /.test(sample[0])) {
      throw new Error('资源变化行缺少中文资源名：' + JSON.stringify(sample));
    }
    // 只挂真实动作段：每个带资源行的段都能在同角色的 ActionStart 事件里找到同起点（虚拟段 / 换人段不挂）。
    // v0.22 起引擎为更多角色产出规则型资源（如茜特菈莉的夜魂值），不能再把角色写死成玛薇卡。
    for (const { row, seg } of withRes) {
      const hit = res.events.some((e) => e.type === 'ActionStart' && e.char === row.char && Number(e.t) === seg.startMs);
      if (!hit) throw new Error(`带资源变化的段（${row.char} ${seg.startMs}–${seg.endMs}ms）不是该角色 ActionStart 生成的真实动作段`);
    }
    // 渲染：动作轴段 title 出现资源变化行；摘要计数 = 事件数
    tl0._result = res;
    tl0.collapsed = {};
    tl0.zoom = 1;
    tl0._axes = axes;
    g('tlRenderChart')();
    g('tlRenderSummary')();
    const wrap = dom.window.$('tlChartWrap');
    const domRes = [...wrap.querySelectorAll('.tl-seg-action')].filter((el) => String(el.getAttribute('title') || '').includes('资源变化：'));
    if (!domRes.length) throw new Error('动作轴 DOM 段的 title 里没有资源变化行（渲染层未带出 tooltip？）');
    const sumText = dom.window.$('tlSummary').textContent;
    if (!sumText.includes(`资源变化 ${rc.length} 条`)) {
      throw new Error(`摘要应显示「资源变化 ${rc.length} 条」，实际：` + sumText.slice(0, 600));
    }
    // 没有资源事件的队伍不出现该项：同一策略换成无资源角色队伍（胡桃/钟离/枫原万叶/芙宁娜），ResourceChange 必须为 0
    const hu = g('tlSimulate')({
      strategy, team: ['胡桃', '钟离', '枫原万叶', '芙宁娜'],
      settings: g('normalizeTlSettings')({ durationSec: 20, seed: 7 }),
    });
    if (!hu || hu.ok === false) throw new Error('无资源角色队伍模拟失败：' + (hu && hu.error));
    const huRc = hu.events.filter((e) => e.type === 'ResourceChange');
    if (huRc.length !== 0) throw new Error('无资源角色（胡桃）队伍不应产生 ResourceChange，实际 ' + huRc.length);
    const huAxes = g('tlBuildAxes')(hu.events, { chars: hu.chars, durationMs: hu.durationMs, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS') });
    if (huAxes.summary.resourceChangeCount !== 0) throw new Error('无资源角色队伍的 resourceChangeCount 应为 0，实际 ' + huAxes.summary.resourceChangeCount);
    return `火芙万茜：ResourceChange ${rcAll.length} 条（非 r-h4 ${rc.length}），${withRes.length} 个动作段带资源变化行，DOM title 命中 ${domRes.length} 个段；摘要「资源变化 ${rc.length} 条」；无资源角色队伍 0 条`;
  } finally {
    tl0._axes = savedAxes;
    tl0._result = savedResult;
    tl0.zoom = savedZoom;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
    g('tlRenderSummary')();
  }
});

/* ---------------- 动作轴预览 v0.21 / W2：增益轴「夜魂加持」类别（轴 / 渲染 / 隐藏） ---------------- */
check('v0.21/W2①：增益轴类别表新增「夜魂加持」（岩造物之后 / A 之前）且 UI 颜色映射存在且与其它 15 类不同', () => {
  const cats = g('TL_AXIS_BUFF_CATS');
  const i = cats.indexOf('夜魂加持');
  if (i < 0) throw new Error('TL_AXIS_BUFF_CATS 缺少「夜魂加持」：' + JSON.stringify(cats));
  if (cats[i - 1] !== '岩造物' || cats[i + 1] !== 'A') {
    throw new Error(`「夜魂加持」应排在「岩造物」之后、「A」之前，实际前=${cats[i - 1]} 后=${cats[i + 1]}`);
  }
  if (cats.length !== 16) throw new Error('增益轴类别应为 16 类（原 15 + 夜魂加持），实际 ' + cats.length);
  const colors = g('TL_BUFF_COLORS');
  const color = String(colors['夜魂加持'] || '');
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('TL_BUFF_COLORS 缺少「夜魂加持」的十六进制颜色：' + JSON.stringify(color));
  const dup = Object.keys(colors).filter((k) => k !== '夜魂加持' && String(colors[k]).toLowerCase() === color.toLowerCase());
  if (dup.length) throw new Error(`「夜魂加持」颜色 ${color} 与其它类别重复：` + dup.join(','));
  // W2 状态源码规则钩子的移除原因中文（引擎 StatusRemove.reason）
  const reasonCn = g('tlAxesBuffRemoveReason');
  const want = { switch: '换人移除', recast: '重按刷新', resource: '资源耗尽' };
  for (const [k, cn] of Object.entries(want)) {
    if (reasonCn(k) !== cn) throw new Error(`移除原因 ${k} 的中文应为「${cn}」，实际「${reasonCn(k)}」`);
  }
  return `类别顺序 ${cats[i - 1]} → 夜魂加持 → ${cats[i + 1]}（共 ${cats.length} 类）；颜色 ${color}；移除原因 switch/recast/resource → 换人移除/重按刷新/资源耗尽`;
});

check('v0.21/W2②：真实引擎 + 真实数据 → 3 个角色的「夜魂加持」行分开、段名=角色名、时长=规则有限值（非“直到模拟结束”）', () => {
  const TLWorld = g('TLWorld');
  const TLRecorder = g('TLRecorder');
  const settings = g('tlNormalizeSettings')({
    ping: { min: 100, avg: 100, max: 100 }, ocr: { min: 50, avg: 50, max: 50 }, ancient: { min: 50, avg: 50, max: 50 },
    startSlot: 1, durationSec: 30, transfer: { min: 10, avg: 10, max: 10 },
  });
  const seedStates = (c, keys) => {
    let t = 700;
    for (const k of keys) c.statuses.set(k, {
      key: k, kind: 'status', op: 'added', src: 'skill', offAxis: false,
      startFrame: 0, endFrame: null, durationFrames: 0, infinite: true, token: ++t, stacks: 1,
    });
  };
  // 每个角色单独开一个世界（同一时刻只有前台角色能吃输入），再把事件合并给轴聚合：
  //   瓦雷莎 Q 起手 +3 帧施加夜魂加持 900 帧；
  //   希诺宁 / 恰斯卡都用冷启动 E 选中真实的“进入夜魂”变体（v0.36 第二阶段修希诺宁冷E/重按选取后不再需要种子）。
  const runOne = (name, setup) => {
    const rec = new TLRecorder();
    const world = new TLWorld({
      chars: [{ key: name, slot: 0, cons: 0, er: 100, energyStartPct: 1, hpMax: 20000 }],
      settings, seed: 1, rec,
    });
    for (const e of world._sched || []) if (e.kind === 'enemyAttack') e.dead = true;
    world.chars[0].invincibleUntil = 1e9;
    setup(world);
    world.advanceTo(20000);
    return { events: rec.events, char: { key: name, name, el: world.chars[0].el } };
  };
  const rV = runOne('瓦雷莎', (w) => { w.queueTap('Q', 0); });
  // v0.36：希诺宁冷 E 正确落进入型；旧 seed NS+recast-cd 再 tap E 现按源码走退出型，不会新增 NS 段。
  const rX = runOne('希诺宁', (w) => { w.queueTap('E', 0); });
  // v0.25 / Q102：恰斯卡 NS 中按 E 现按源码走“退出/重按型”变体（不再重进 NS）→ 改用真实冷启动 E 进 NS 建 10.0s 段
  // （冷 E 的进入型变体 NS 施加于起手 +1 帧、dur=600 帧，与种子 NS 的 10.0s 段等价）。
  const rC = runOne('恰斯卡', (w) => { w.queueTap('E', 0); });
  const evs = [].concat(rV.events, rX.events, rC.events);
  const axes = g('tlBuildAxes')(evs, {
    chars: [rV.char, rX.char, rC.char], durationMs: 20000, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
  });
  const nsRows = axes.rows.filter((r) => r.lane === 'buff' && r.cat === '夜魂加持');
  const rowChars = nsRows.map((r) => r.charName).sort();
  if (rowChars.length !== 3 || rowChars.join(',') !== ['恰斯卡', '希诺宁', '瓦雷莎'].sort().join(',')) {
    throw new Error('应有 3 条独立的「增益·夜魂加持」行（每角色一条），实际：' + JSON.stringify(rowChars)
      + '（全部增益段：' + JSON.stringify(axes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments.map((s) => s.labelSegs))) + '）');
  }
  const nsSegs = nsRows.flatMap((r) => r.segments);
  const byName = (n) => nsSegs.find((s) => s.labelSegs[1] === n) || null;
  // 第 2 段 = 角色名（Lead 2026-12-11 口径：4 段命名的第 2 段只放角色名，避免与类别前缀重复）
  for (const n of ['瓦雷莎', '希诺宁', '恰斯卡']) {
    if (!byName(n)) throw new Error(`缺少段名为「${n}」的夜魂加持段：` + JSON.stringify(nsSegs.map((s) => s.labelSegs)));
  }
  // 时长 = 规则有限值（瓦雷莎 900f=15.0s / 希诺宁 540f=9.0s / 恰斯卡 600f=10.0s），且不是“直到结束”
  const durOf = (s) => s.endMs - s.startMs;
  const expect = { '瓦雷莎': 15000, '希诺宁': 9000, '恰斯卡': 10000 };
  for (const [n, ms] of Object.entries(expect)) {
    const s = byName(n);
    if (Math.abs(durOf(s) - ms) > 20) throw new Error(`${n} 夜魂加持段时长应为 ${ms}ms，实际 ${durOf(s)}ms（label=${JSON.stringify(s.labelSegs)}）`);
    if (s.labelSegs[2] !== (ms / 1000).toFixed(1) + 's') throw new Error(`${n} 第 3 段应为有限时长 ${(ms / 1000).toFixed(1)}s，实际 ${s.labelSegs[2]}`);
    if (String(s.labelSegs.join('')).includes('直到')) throw new Error(`${n} 夜魂加持段不应显示“直到模拟结束”：` + JSON.stringify(s.labelSegs));
  }
  // tooltip：标题「夜魂加持 · 角色名」+ 分类
  const tip = (byName('瓦雷莎').tooltip || {});
  if (tip.title !== '夜魂加持 · 瓦雷莎') throw new Error('tooltip 标题应为「夜魂加持 · 瓦雷莎」，实际：' + tip.title);
  // 渲染：行标签「增益·夜魂加持」、段 data-ls 第 2 段=角色名、类别色 #ff6fd8 生效
  const tl0 = tlOf();
  const savedAxes = tl0._axes;
  const savedCollapsed = JSON.parse(JSON.stringify(tl0.collapsed || {}));
  try {
    tl0._axes = axes;
    tl0.collapsed = {};
    g('tlRenderChart')();
    const wrap = dom.window.$('tlChartWrap');
    const html = wrap.innerHTML;
    if (!html.includes('增益·夜魂加持')) throw new Error('渲染结果缺少行标签「增益·夜魂加持」');
    const segEls = [...wrap.querySelectorAll('.tl-seg-buff')];
    const lsList = segEls.map((el) => JSON.parse(el.getAttribute('data-ls') || '[]'));
    const v = lsList.find((a) => a[0] === '夜魂加持' && a[1] === '瓦雷莎');
    if (!v) throw new Error('渲染层没有 夜魂加持/瓦雷莎 段：' + JSON.stringify(lsList.filter((a) => a[0] === '夜魂加持')));
    const colorSeg = segEls.find((el) => {
      const a = JSON.parse(el.getAttribute('data-ls') || '[]');
      return a[0] === '夜魂加持' && a[1] === '瓦雷莎';
    });
    if (!String(colorSeg.getAttribute('style') || '').includes('#ff6fd8')) {
      throw new Error('夜魂加持段内联背景色应为 #ff6fd8，实际：' + colorSeg.getAttribute('style'));
    }
  } finally {
    tl0._axes = savedAxes;
    tl0.collapsed = savedCollapsed;
    tlClearTimers();
    g('tlRenderChart')();
  }
  return `3 行（瓦雷莎 15.0s / 希诺宁 9.0s / 恰斯卡 10.0s），段第 2 段=角色名、tooltip「夜魂加持 · 瓦雷莎」、行标签与 #ff6fd8 渲染通过`;
});

check('v0.21/W2③：隐藏状态（cat=其他 + offAxis）不出段（mualani-surfing）；诊断说明隐藏数量', () => {
  const evs = [
    { type: 'ActionStart', char: '玛拉妮', action: 'skill', t: 1000, tMs: 1000, frame: 60, actionId: 1, variantKey: '玛拉妮|skill|tap|ni0' },
    { type: 'StatusAdd', char: '玛拉妮', key: 'mualani-surfing', kind: 'status', t: 1033, tMs: 1033, frame: 62, durationFrames: 0, infinite: true, offAxis: true },
    { type: 'StatusRemove', char: '玛拉妮', key: 'mualani-surfing', t: 5000, tMs: 5000, frame: 300, reason: 'expire' },
  ];
  const axes = g('tlBuildAxes')(evs, {
    chars: [{ key: '玛拉妮', name: '玛拉妮' }], durationMs: 10000, buffs: g('TL_STATUSES'), charsData: g('TL_CHARS'),
  });
  const buffSegs = axes.rows.filter((r) => r.lane === 'buff').flatMap((r) => r.segments);
  if (buffSegs.length) throw new Error('offAxis 隐藏状态不应出任何增益段，实际：' + JSON.stringify(buffSegs.map((s) => s.labelSegs)));
  if (!axes.diagnostics.some((d) => /隐藏了 1 个次要效果/.test(String(d.text)))) {
    throw new Error('缺少 offAxis 隐藏诊断：' + axes.diagnostics.map((d) => d.text).join(' | '));
  }
  return 'mualani-surfing（offAxis）0 段 + 隐藏诊断 1 条';
});

// 后面的异步用例不依赖时间轴页的临时状态，跑完还原
tlRestoreTestState();

const asyncChecks = [];
const tick = () => new Promise(r => setTimeout(r, 0));
const checkAsync = (name, fn) => asyncChecks.push([name, fn]);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

checkAsync('本轮①a：编辑任意一处内容只落一次盘，之后不再反复保存 / 重建面板，输入框也不会被取消选中', async () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').strategy.info = { name: '循环', author: '', version: '', description: '', config: {}, preActions: [] };
  g('state').ui.editingCharacter = '芙宁娜';
  const a = richAction('循环e');
  const sibling = richAction('循环q');       // 同角色的第二条动作：卡片里会有「自动排除」勾选框
  sibling.type = 5; sibling.slot = 1;
  g('recomputeIndexes')(g('state').strategy.actions);
  const mp = a.morePriorities[0];
  g('state').ui.collapsed[a.id] = false;
  g('state').ui.detailsOpen = { [`${a.id}:more:0`]: true, [`${a.id}:moreadd`]: true };
  g('setTab')('actions');
  g('renderActionsPanel')();
  // 计数器：落盘次数 / 面板重建次数 / 条件文本写回次数
  g(`
    __saves = 0; __rebuilds = 0;
    const __sd0 = saveDraftNow; saveDraftNow = function () { __saves++; return __sd0.apply(null, arguments); };
    const __rf0 = refresh; refresh = function () { __rebuilds++; return __rf0.apply(null, arguments); };
    const __rc0 = rerenderCurrent; rerenderCurrent = function () { __rebuilds++; return __rc0.apply(null, arguments); };
  `);
  const q = (sel) => dom.document.querySelector(sel);
  const edits = [
    { name: '动作名称', el: () => q(`#paneActions input[data-kind="act"][data-field="name"]`), ev: 'input', value: '循环e2' },
    { name: '动作指令', el: () => q(`#paneActions textarea[data-kind="act"][data-field="action"]`), ev: 'input', value: 'e,wait(0.2)' },
    { name: '触发条件', el: () => q(`#paneActions textarea[data-kind="condtext"][data-field="text"]`), ev: 'input', value: 'low-hp && q-ready' },
    { name: '注释', el: () => q(`#paneActions textarea[data-kind="act"][data-field="tags"]`), ev: 'input', value: '改过的注释' },
    { name: '其他触发条件的触发条件', el: () => q(`#paneActions textarea[data-kind="moretext"][data-field="text"]`), ev: 'input', value: 't > 3' },
    { name: '命座要求的模式', el: () => q(`#paneActions select[data-kind="cons"][data-field="mode"]`), ev: 'change', value: 'close' },
    { name: '命座要求的勾选', el: () => q(`#paneActions input[data-kind="cons"][data-field="enabled"]`), ev: 'change', value: null },
    { name: '自动排除的勾选', el: () => q(`#paneActions input[data-kind="team"][data-field="autoExclude"]`), ev: 'change', value: null },
    { name: '尾数', el: () => q(`#paneActions select[data-kind="act"][data-field="slot"]`), ev: 'change', value: '2' },
  ];
  const notes = [];
  for (const e of edits) {
    const el = e.el();
    if (!el) throw new Error('找不到控件：' + e.name);
    g('__saves = 0; __rebuilds = 0;');
    el.focus();
    if (typeof el.setSelectionRange === 'function' && el.type !== 'checkbox') el.setSelectionRange(0, 0);
    if (e.ev === 'change' && el.type === 'checkbox') el.checked = !el.checked;
    else el.value = e.value;
    el.dispatch(e.ev);
    const immediate = g('__rebuilds');     // 有些改动本来就要重建一次面板（例如改动作类型）
    await sleep(900);                      // 跨过 600ms 的自动保存定时器
    const saves = g('__saves');
    const extra = g('__rebuilds') - immediate;
    if (saves !== 1) throw new Error(`编辑「${e.name}」之后应当只落一次盘，实际 ${saves} 次（说明保存/写回在自激）`);
    if (extra !== 0) throw new Error(`编辑「${e.name}」之后又重建了 ${extra} 次面板（选区与光标就是这样被清掉的）`);
    if (dom.document.activeElement !== el) throw new Error(`编辑「${e.name}」之后输入框被取消选中了`);
    notes.push(`${e.name}:1 次落盘`);
    await sleep(700);                      // 再等一个定时器周期：确认没有第二次保存
    if (g('__saves') !== 1) throw new Error(`编辑「${e.name}」之后仍在反复落盘（第二个周期又存了一次）`);
    // 面板可能在别的用例里被重建：重新渲染后再测下一个控件
    g('renderActionsPanel')();
  }
  return notes.join('；');
});

checkAsync('本轮①c：点角色（不改任何内容）不该触发草稿保存，也不该把角色列表滚回顶部', async () => {
  dom.localStorage.clear();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '芙宁娜';
  richAction('选人e');           // 带命座要求等全套控件
  richAction('选人q');           // 再来一条同角色动作：卡片里会有「自动排除」勾选框
  g('setTab')('actions');
  g('renderActionsPanel')();
  g(`
    __saves = 0; __rebuilds = 0;
    const __sd1 = saveDraftNow; saveDraftNow = function () { __saves++; return __sd1.apply(null, arguments); };
    const __rf1 = refresh; refresh = function () { __rebuilds++; return __rf1.apply(null, arguments); };
  `);
  const list = q => dom.document.querySelector(q);
  const scroller = list('#paneActions [data-scroll="charlist"]');
  if (!scroller) throw new Error('找不到角色列表的滚动容器');
  scroller.scrollTop = 120;
  // 点「琴」这一行（角色列表里的条目）
  const row = dom.document.querySelectorAll('[data-act="pick-char"]').find(x => x.getAttribute('data-char') === '琴');
  if (!row) throw new Error('角色列表里找不到琴');
  row.dispatch('click');
  // 选角色本身会重建一次面板（这是设计如此：右边要换成那个角色的动作），
  // 但**只能有这一次** —— 以前写回时的假差异会再触发 refresh，把列表顶回顶部并连带落盘。
  const afterClick = g('__rebuilds');
  if (afterClick !== 1) throw new Error(`选角色应当只重建 1 次面板，实际 ${afterClick} 次`);
  await sleep(900);
  if (g('__saves') !== 0) throw new Error(`只是选了个角色，却落盘了 ${g('__saves')} 次（内容并没有被编辑）`);
  if (g('__rebuilds') !== 1) throw new Error(`选角色之后又额外重建了 ${g('__rebuilds') - 1} 次面板（重建会让列表弹回顶部）`);
  const after = dom.document.querySelector('#paneActions [data-scroll="charlist"]');
  if (!after) throw new Error('选角色之后角色列表不见了');
  if (after.scrollTop !== 120) throw new Error(`角色列表的滚动位置被重置了：${after.scrollTop}（应当恢复成 120）`);
  if (g('state').ui.editingCharacter !== '琴') throw new Error('选中的角色没有生效');
  return '未落盘、未重建、滚动位置保留';
});

checkAsync('回归⑤b：角色选择弹窗允许同一个角色重复添加', async () => {
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '万叶e', action: 'e' });
  a.teammates.include = ['钟离'];
  g('renderActionsPanel')();
  let picked = null;
  g('pickAvatarsLive')({ title: '选择必要队友', selected: a.teammates.include.slice(), allowDuplicates: true, withMode: false })
    .then(r => { picked = r; });
  const pkList = $('pkList');
  if (!pkList.querySelector('[data-pkadd]')) throw new Error('重复模式下应提供「+ 添加」按钮');
  if (pkList.querySelector('[data-pk]')) throw new Error('重复模式下不应再是单选复选框');
  const addBtn = pkList.querySelectorAll('[data-pkadd]').find(b => b.getAttribute('data-pkadd') === '钟离');
  addBtn.click();
  addBtn.click();
  const sel = $('pkSel');
  if (sel.querySelectorAll('[data-pkrm]').length !== 3) throw new Error('同一个角色应能重复添加，实际标签数 ' + sel.querySelectorAll('[data-pkrm]').length);
  sel.querySelectorAll('[data-pkrm]')[0].click();
  if ($('pkCount').textContent !== '已选 2 个') throw new Error('删除一个后计数不对：' + $('pkCount').textContent);
  $('modalFoot').children.find(b => b.textContent.includes('确定')).click();
  await new Promise(r => setTimeout(r, 0));
  if (!picked || picked.names.join(',') !== '钟离,钟离') throw new Error('重复角色没有返回：' + JSON.stringify(picked));
  return '已选 ' + picked.names.join('、');
});

checkAsync('合并界面②：逐个字段 / 逐个动作询问后完成合并（含「全部使用当前版本」与汇总弹窗）', async () => {
  // 前面「导入示例策略走弹窗流程」那次点击留下的 Promise 链可能还停在 priority 确认弹窗上，先收拾干净
  g('closeModal')(null);
  await tick(); await tick();
  g('closeModal')(null);
  // 当前策略：info 的 name 与 description 都与导入版本不同；同名动作「芙芙e」内容不同；另一条是新动作
  const obj = {
    info: { name: '当前名', author: '当前作者', version: 'v1', description: '当前描述', config: {}, preActions: [] },
    actions: [
      { name: '芙芙e', character: '芙宁娜', action: 'e', index: g('makeIndex')(4, 3, 11, 1), condition: { expression: 'e-ready' } },
      { name: '检查战斗结束', character: '', action: 'check', index: 1, condition: { expression: 't>1.5' } },
    ],
  };
  const res = g('analyzeImport')(obj);
  if (res.fatal.length) throw new Error(res.fatal.join('；'));
  g('applyImport')(res);
  const imported = {
    info: { name: '导入名', author: '', version: 'v1', description: '导入描述', config: {}, preActions: [] },
    actions: [
      { name: '芙芙e', character: '芙宁娜', action: 'e,wait(0.3)', index: g('makeIndex')(4, 3, 11, 1), condition: { expression: 'e-ready && low-hp' } },
      { name: '芙芙q', character: '芙宁娜', action: 'q,wait(0.1),ready', index: g('makeIndex')(5, 3, 11, 1), condition: { expression: `since(${g('makeIndex')(4, 3, 11, 1)}) > 5` } },
    ],
  };
  g('doMergeFromText')(JSON.stringify(imported), '导入测试.json');
  await tick();   // 冲突弹窗在 Promise 链里打开，等一个 tick

  // ① info：策略名称不同
  if (!$('modalTitle').innerHTML.includes('info 内容不同：策略名称')) throw new Error('第一个弹窗应是策略名称冲突：' + $('modalTitle').innerHTML);
  if (!$('modalBody').innerHTML.includes('导入名') || !$('modalBody').innerHTML.includes('当前名')) throw new Error('弹窗里应展示两个版本的内容');
  $('modalFoot').children.find(b => b.textContent.includes('使用导入版本')).click();
  await tick();
  // ② info：描述不同 → 选「全部使用当前版本」
  if (!$('modalTitle').innerHTML.includes('info 内容不同：描述')) throw new Error('第二个弹窗应是描述冲突：' + $('modalTitle').innerHTML);
  const allCur = $('modalFoot').children.find(b => b.textContent.includes('全部使用当前版本'));
  if (!allCur) throw new Error('缺少「全部使用当前版本（后续不再询问）」');
  allCur.click();
  await tick();
  // ③ 动作「芙芙e」内容不同 → 使用导入版本替换
  if (!$('modalTitle').innerHTML.includes('动作「芙芙e」')) throw new Error('第三个弹窗应是动作冲突：' + $('modalTitle').innerHTML);
  const body = $('modalBody').innerHTML;
  if (!body.includes('动作指令') || !body.includes('e,wait(0.3)')) throw new Error('动作冲突弹窗应展示不同之处：' + body.slice(0, 300));
  if ($('modalFoot').children.some(b => b.textContent.includes('全部使用导入版本'))) throw new Error('不应提供「全部替换」的一键选择');
  $('modalFoot').children.find(b => b.textContent.includes('使用导入版本替换')).click();
  await tick();
  // ④ 汇总
  if (!$('modalTitle').innerHTML.includes('合并完成')) throw new Error('应弹出合并汇总：' + $('modalTitle').innerHTML);
  const sum = $('modalBody').innerHTML;
  if (!sum.includes('新增 1 条动作') || !sum.includes('用导入版本替换 1 条动作')) throw new Error('汇总内容不对：' + sum.slice(0, 300));
  g('closeModal')(null);

  const info = g('state').strategy.info;
  if (info.name !== '导入名') throw new Error('策略名称应改用导入版本：' + info.name);
  if (info.description !== '当前描述') throw new Error('描述应保留当前版本：' + info.description);
  if (info.author !== '当前作者') throw new Error('作者两边都有且相同（都是当前作者？）—— 未采用导入版本空值：' + info.author);
  const acts = g('state').strategy.actions;
  const e = acts.find(a => a.name === '芙芙e');
  if (e.action !== 'e,wait(0.3)' || e.conditionText !== 'e-ready && low-hp') throw new Error('替换结果不对：' + e.action + ' / ' + e.conditionText);
  const q = acts.find(a => a.name === '芙芙q');
  if (!q) throw new Error('新动作「芙芙q」没有导入');
  if (q.conditionText !== `since(${e.index}) > 5`) throw new Error('新动作里对芙芙e的引用应换算成本策略的 index：' + q.conditionText);
  const v = g('validateStrategy')();
  if (v.errors.length) throw new Error('合并后不应有错误：' + v.errors.map(x => x.text).join('；'));
  g('state').strategy.info = { name: '', author: '', version: '', description: '', config: {}, preActions: [] };
  g('state').strategy.actions = [];
  return `info：名称→导入 / 描述→当前；动作：芙芙e 已替换（index=${e.index}），芙芙q 新增（index=${q.index}）`;
});

checkAsync('合并界面③：点「导入的版本改名后保留」→ 新名称后加数字、重新分配 index', async () => {
  g('closeModal')(null);
  await tick();
  const obj = {
    info: { name: 'S', author: '', version: '', description: '', config: {}, preActions: [] },
    actions: [
      { name: '芙芙e', character: '芙宁娜', action: 'e', index: g('makeIndex')(4, 3, 11, 1), condition: { expression: 'e-ready' } },
      { name: '检查战斗结束', character: '', action: 'check', index: 1, condition: { expression: 't>1.5' } },
    ],
  };
  g('applyImport')(g('analyzeImport')(obj));
  const imported = {
    info: { name: 'S', author: '', version: '', description: '', config: {}, preActions: [] },
    actions: [{ name: '芙芙e', character: '芙宁娜', action: 'e,wait(0.3)', index: g('makeIndex')(4, 3, 11, 1), condition: { expression: 'e-ready && low-hp' } }],
  };
  g('doMergeFromText')(JSON.stringify(imported), '改名测试.json');
  await tick();
  if (!$('modalTitle').innerHTML.includes('动作「芙芙e」')) throw new Error('应直接进入动作冲突弹窗：' + $('modalTitle').innerHTML);
  $('modalFoot').children.find(b => b.textContent.includes('改名后保留')).click();
  await tick();
  if (!$('modalTitle').innerHTML.includes('合并完成')) throw new Error('应弹出合并汇总：' + $('modalTitle').innerHTML);
  g('closeModal')(null);
  const old = g('state').strategy.actions.find(a => a.name === '芙芙e');
  const fresh = g('state').strategy.actions.find(a => a.name === '芙芙e2');
  if (!old || old.action !== 'e') throw new Error('当前版本不应被改动');
  if (!fresh) throw new Error('应新增「芙芙e2」：' + g('state').strategy.actions.map(a => a.name).join(','));
  if (fresh.index !== g('makeIndex')(4, 3, 11, 2)) throw new Error('新动作应重新分配 index（尾数 2）：' + fresh.index);
  const v = g('validateStrategy')();
  if (v.errors.length) throw new Error('合并后不应有错误：' + v.errors.map(x => x.text).join('；'));
  g('state').strategy.actions = [];
  return `芙芙e 保留（${old.index}），芙芙e2 新增（${fresh.index}）`;
});

checkAsync('⑦ 复制动作给指定角色（异步确认）：改名 + 按目标角色重新分配 index', async () => {
  g('closeModal')(null);
  await tick();
  g('state').strategy.actions = [];
  g('state').ui.editingCharacter = '枫原万叶';
  const a = makeAction('枫原万叶', 4, { name: '枫原万叶e', action: 'e,wait(0.3)' });
  if (g('state').strategy.actions.length !== 1) throw new Error('前置清理不干净：' + g('state').strategy.actions.map(x => x.name).join(','));
  a.conditionText = 'low-hp && since(1) > 2';
  a.morePriorities.push({ id: g('newId')(), text: 'low-hp', priority: 10000, cmp: 'after', scope: { type: 4, element: '', character: '' }, manualPriority: false });
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  // 复制给钟离（钟离还没有同名动作）：标准名换成目标角色
  g('app').handlers['card-dup']({ getAttribute: () => a.id }, {});
  await tick();
  const row0 = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'))
    .find(r => r.querySelector('[data-cppick]').getAttribute('data-cppick') === '钟离');
  if (!row0) throw new Error('复制弹窗里找不到钟离');
  row0.querySelector('[data-cppick]').click();
  await tick();
  const toZhong = g('state').strategy.actions.find(x => x.character === '钟离');
  if (!toZhong) throw new Error('没有复制给钟离：' + g('state').strategy.actions.map(x => x.name + '/' + x.character).join(','));
  if (toZhong.name !== '钟离e') throw new Error('动作名里的标准名应换成目标角色：' + toZhong.name + '（当前动作：' + g('state').strategy.actions.map(x => x.name).join(',') + '）');
  if (toZhong.index !== g('makeIndex')(4, 6, 2, 1)) throw new Error('复制给钟离的 index 不对：' + toZhong.index + '（钟离 = 岩元素号 6 · 编号 02 · 类型 4 · 尾数 1）');
  if (toZhong.action !== 'e,wait(0.3)' || toZhong.conditionText !== 'low-hp && since(1) > 2') throw new Error('复制给钟离的内容不对');
  // 复制给芙宁娜（芙宁娜还没有动作）：同样是标准名替换
  g('app').handlers['card-dup']({ getAttribute: () => a.id }, {});
  await tick();
  const cp = dom.window.$('cpSearch');
  cp.value = '芙宁娜';
  cp.dispatch('input');
  const row = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'))
    .find(r => r.querySelector('[data-cppick]').getAttribute('data-cppick') === '芙宁娜');
  if (!row) throw new Error('搜索后找不到芙宁娜');
  row.querySelector('[data-cppick]').click();
  await tick();
  const copied = g('state').strategy.actions.find(x => x.character === '芙宁娜');
  if (!copied) throw new Error('没有复制出动作：' + g('state').strategy.actions.map(x => x.name).join(','));
  if (copied.name !== '芙宁娜e') throw new Error('动作名里的标准名应换成目标角色：' + copied.name);
  if (copied.index !== g('makeIndex')(4, 3, 11, 1)) throw new Error('复制出来的动作 index 不对：' + copied.index);
  if (copied.action !== 'e,wait(0.3)') throw new Error('复制出来的指令不对：' + copied.action);
  if (copied.conditionText !== 'low-hp && since(1) > 2') throw new Error('复制出来的条件不对：' + copied.conditionText);
  if ((copied.morePriorities || []).length !== 1) throw new Error('复制出来的其他触发条件数量不对：' + (copied.morePriorities || []).length);
  if (copied.morePriorities[0].id === a.morePriorities[0].id) throw new Error('复制出来的其他触发条件应使用新的内部 id');
  // 再复制给本角色 → 名称后加数字、尾数顺延
  g('state').ui.editingCharacter = '枫原万叶';
  g('renderActionsPanel')();
  g('app').handlers['card-dup']({ getAttribute: () => a.id }, {});
  await tick();
  const selfRow = dom.window.$('cpList').children.filter(r => r.classList.contains('roleitem'))
    .find(r => r.querySelector('[data-cppick]').getAttribute('data-cppick') === '枫原万叶');
  if (!selfRow) throw new Error('复制弹窗里应有「本角色」这一项');
  selfRow.querySelector('[data-cppick]').click();
  await tick();
  const same = g('state').strategy.actions.find(x => x.name === '枫原万叶e2');
  if (!same) throw new Error('复制给本角色时应生成「枫原万叶e2」：' + g('state').strategy.actions.map(x => x.name).join(','));
  if (same.character !== '枫原万叶') throw new Error('本角色复制的 character 不对：' + same.character);
  if (same.index !== g('makeIndex')(4, 5, 5, 2)) throw new Error('本角色复制的 index 不对：' + same.index + '（应为 45052：类型 4 · 风元素 5 · 枫原万叶 05 · 尾数 2）');
  const v = g('validateStrategy')();
  if (v.errors.length) throw new Error('复制后不应有错误：' + v.errors.map(x => x.text).join('；'));
  g('state').strategy.actions = [];
  return `复制到钟离 → ${toZhong.name}(${toZhong.index})；芙宁娜 → ${copied.name}(${copied.index})；本角色 → ${same.name}(${same.index})`;
});

for (const [name, fn] of asyncChecks) {
  try {
    const r = await fn();
    console.log(`✔ ${name}${r ? ' — ' + r : ''}`);
  } catch (e) {
    failures++;
    console.log(`✘ ${name}\n   ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n   ') : e}`);
  }
}

console.log(failures ? `\n共 ${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
