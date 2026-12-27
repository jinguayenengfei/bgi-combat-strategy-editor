// 动作卡片「角色动作时序参考」界面与视图模型自测：node tools/test_action_timing_ui.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { readSources, root } from './build.mjs';
import { createDom } from './dom.mjs';

let pass = 0;
let fail = 0;
const failures = [];
const check = (name, fn) => {
  try {
    const r = fn();
    pass++;
    console.log(`  ✔ ${name}${r ? ' — ' + r : ''}`);
  } catch (e) {
    fail++;
    failures.push(name + '：' + (e && e.message ? e.message : String(e)));
    console.log(`  ✘ ${name}\n     ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n     ') : e}`);
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
assert.equal = (a, b, msg) => { if (a !== b) throw new Error(`${msg || '值不相等'}（实际 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`); };
const same = (got, exp, msg) => assert.equal(JSON.stringify(got), JSON.stringify(exp), msg);

const dom = createDom();
const ctx = {
  console, window: dom.window, document: dom.document, localStorage: dom.localStorage,
  Blob: class { constructor() { } }, FileReader: class { readAsText() { } },
  alert: () => { }, confirm: () => true,
  setTimeout, clearTimeout, setInterval, clearInterval, URL: dom.window.URL,
};
ctx.globalThis = ctx;
vm.createContext(ctx);
const src = readSources({ skipMissing: true }).map((s) => s.code).join('\n');
assert(src.includes('role="group" aria-label="动作类别"'), 'ui_timing_ref.js 未进入打包顺序');
vm.runInContext(src, ctx);
const g = (code) => vm.runInContext(code, ctx);
const STATIC_IDS = ['tabs', 'hdrStatus', 'hdrIssues', 'btnIssues', 'paneInfo', 'paneActions', 'panePreview', 'paneTimeline', 'side', 'footInfo', 'modal', 'modalTitle', 'modalBody', 'modalFoot'];
for (const id of STATIC_IDS) dom.document.mount(dom.document.getElementById(id));
dom.window.dispatch('DOMContentLoaded');

function cleanupTimers() {
  clearTimeout(g('app')._tlSimTimer);
  clearTimeout(g('app')._tlSaveTimer);
}
function makeFresh(character, name) {
  g('state').strategy.actions = [];
  g('state').ui.collapsed = {};
  g('state').ui.detailsOpen = {};
  g('state').ui.timingRefCats = {};
  g('state').ui.editingCharacter = character;
  const r = g('addAction')(character, character ? 4 : 0, { name: name || (character || '当前') + '-参考', action: 'e' });
  assert(r && r.ok !== false, 'addAction 失败：' + JSON.stringify(r));
  const a = g('state').strategy.actions.find((x) => x.name === (name || (character || '当前') + '-参考'));
  assert(a, '找不到新建动作');
  g('state').ui.collapsed[a.id] = false;
  g('renderActionsPanel')();
  return a;
}
function refOf(a) { return dom.document.querySelector(`details[data-details="${a.id}:timingRef"]`); }
function visibleText(node) { return String(node && node.textContent || '').replace(/\s+/g, ' ').trim(); }
function plainHtml(html) { return String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(); }
// v0.35：参考表秒的百分位向上取整（ceiling 到两位小数）。测试用独立整数公式，不复用 UI 函数。
function expectedTimingSeconds(frames) {
  const hundredths = Math.floor((frames * 100 + 59) / 60);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}
function expectedTimingTimeText(frames) {
  return `${expectedTimingSeconds(frames)} 秒（${frames} 帧）`;
}
const TIMING_FOOTNOTES = Object.freeze([
  '时间均从本动作起手起算；未标注“（末次）”“（总次数）”的为首次值，冷却时间为不叠加冷却缩减的基础值。',
  '数据基准为：0命、天赋全部10级、100%攻速、无卡肉延时、0距离木桩。以60fps为帧率基准。由于数据的提取和后处理可能存在错误，且实际游戏中帧率不一定稳定60帧，因此数据仅供参考',
  '效果仅列动作轴预览中可见的0命效果；末次与总次数按去重后的观测事件计算，可能存在伪影。',
  '列名下方的小字是该时序变体测量时的状态或形态条件；同一动作在不同条件下可能单列一行。',
  '首次发射/击中行对应的时间，对投射物来说是最小发射延时，其他情况指最小击中出伤延时，实际发射/击中延时受按键时长和帧率影响。后接某种动作的行所对应的时间，表示的是最早可执行该种动作的时间。',
]);
function parentCommandDetails(node) {
  const own = node.getAttribute('data-details') || '';
  const expected = own.slice(0, -':timingRef'.length) + ':cmd';
  let p = node && node.parentNode;
  while (p) {
    if (p.getAttribute && p.getAttribute('data-details') === expected) return p;
    p = p.parentNode;
  }
  return null;
}
function clickChip(a, cat) {
  const chip = refOf(a) && refOf(a).querySelector(`[data-act="timing-ref-cat"][data-id="${a.id}"][data-category="${cat}"]`);
  assert(chip, '找不到类别按钮 ' + cat);
  chip.dispatch('click');
  return refOf(a);
}

/* ---------------- 纯格式与视图模型 ---------------- */
check('时间格式：秒按百分位 ceiling 到两位小数（非四舍五入），帧为整数，缺失不是 0', () => {
  const z = plainHtml(g('actionTimingTimeHtml')(0));
  assert(z === '0.00 秒（0 帧）', '0 帧格式错误：' + z);
  const cases = [
    [0, '0.00'], [1, '0.02'], [13, '0.22'], [14, '0.24'], [15, '0.25'], [30, '0.50'],
    [31, '0.52'], [48, '0.80'], [59, '0.99'], [60, '1.00'], [61, '1.02'], [70, '1.17'],
    [74, '1.24'], [78, '1.30'], [95, '1.59'], [107, '1.79'], [119, '1.99'], [120, '2.00'],
    [124, '2.07'], [131, '2.19'], [450, '7.50'], [900, '15.00'], [1080, '18.00'],
    [1200, '20.00'], [1259, '20.99'], [3600, '60.00'],
  ];
  for (const [frames, sec] of cases) {
    const got = plainHtml(g('actionTimingTimeHtml')(frames));
    assert(got === `${sec} 秒（${frames} 帧）`, `${frames} 帧应按 ceiling 显示 ${sec} 秒，实际 ${got}`);
    assert(sec === expectedTimingSeconds(frames), `测试期望值自身不符：${frames} 帧 ${sec}`);
  }
  // 明确锁住用户给的旧→新抽样，防止退回四舍五入。
  assert(plainHtml(g('actionTimingTimeHtml')(14)) === '0.24 秒（14 帧）', '14f 应为0.24而非旧0.23');
  assert(plainHtml(g('actionTimingTimeHtml')(74)) === '1.24 秒（74 帧）', '74f 应为1.24而非旧1.23');
  assert(plainHtml(g('actionTimingTimeHtml')(95)) === '1.59 秒（95 帧）', '95f 应为1.59而非旧1.58');
  assert(plainHtml(g('actionTimingTimeHtml')(1259)) === '20.99 秒（1259 帧）', '1259f 应为20.99而非旧20.98');
  // 所有小帧范围逐个核对整数 ceiling 公式，覆盖每一对相邻整秒边界。
  for (let frames = 0; frames <= 3600; frames += 1) {
    assert(plainHtml(g('actionTimingTimeHtml')(frames)) === expectedTimingTimeText(frames), `逐帧 ceiling 不符：${frames}`);
  }
  assert(plainHtml(g('actionTimingTimeHtml')(null)) === '—', 'null 应显示 —');
  assert(plainHtml(g('actionTimingTimeHtml')(undefined)) === '—', 'undefined 应显示 —');
  assert(plainHtml(g('actionTimingTimeHtml')(-1)) === '—', '负数帧应显示 —');
  assert(plainHtml(g('actionTimingTimeHtml')(Infinity)) === '—', 'Infinity 应显示 —');
  assert(!g('actionTimingTimeHtml')(null).includes('0.00'), '缺失值被误写成 0');
  assert(g('actionTimingCount')(2.6) === 3, '次数未规整为整数');
  assert(g('actionTimingCount')(null) === null, 'null 次数不是 null');
  assert(plainHtml(g('actionTimingCountHtml')(12)) === '12 次', '次数格式错误');
  return '0.00/0.24/1.24/1.59/18.00/20.00/20.99；0..3600逐帧核对';
});

check('v0.35 纯函数脚注：逐字五段、旧两段长文移除、无额外莉奈娅CD说明', () => {
  const data = g('ACTION_TIMING_DATA');
  g('state').ui.timingRefCats = {};
  const html = g('actionTimingTimelineHtml')({ id: 'v035-pure-footnote', character: '胡桃' }, '胡桃', data.chars['胡桃']);
  const marker = '<div class="tref-footnote">';
  assert(html.split(marker).length === 2, '动作时序 HTML 应恰有一个脚注块');
  const tail = html.slice(html.indexOf(marker) + marker.length);
  assert(tail.endsWith('</div>'), '脚注块结构不符');
  const body = tail.slice(0, -'</div>'.length);
  const divs = [...body.matchAll(/<div>(.*?)<\/div>/g)].map((m) => m[1]);
  assert(JSON.stringify(divs) === JSON.stringify(TIMING_FOOTNOTES), '纯函数脚注应与五段逐字期望一致：' + divs.join('｜'));
  for (const old of [
    '后接行只列该动作确有可行取消或实测的后续',
    '非弓不显示后接瞄准',
    '后接移动/换人表示最早可开始移动/换人的帧',
    '普通攻击的默认快速取消与异常取消已分开处理',
    '首次发射/击中行对应的时间，对投射物来说是发射时间，其他情况指击中出伤的时间。',
  ]) assert(!html.includes(old), '旧长脚注仍存在：' + old);
  assert(!html.includes('莉奈娅') && !html.includes('CD修正') && !html.includes('CD 修正'), '不应新增莉奈娅/CD修正说明');
  assert(html.includes('首次发射/击中行对应的时间，对投射物来说是最小发射延时，其他情况指最小击中出伤延时，实际发射/击中延时受按键时长和帧率影响。'), '新的最小发射/击中延时原文未逐字出现');
  return divs.length + ' 段逐字一致（含用户最新最小延时原文）';
});

check('五类标签与后接目标清单固定，补入移动/换人且不混入等待/特殊战技', () => {
  const cats = g('ACTION_TIMING_CATEGORIES').map((x) => x.label).join('|');
  assert(cats === '普通攻击|重击与下落攻击|元素战技|元素爆发|其他', '分类不符：' + cats);
  const ts = g('ACTION_TIMING_TRANSITIONS');
  const keys = ts.map((x) => x.key);
  assert(JSON.stringify(keys) === JSON.stringify(['attack', 'charge', 'aim', 'low_plunge', 'high_plunge', 'skill', 'burst', 'dash', 'jump', 'walk', 'swap']), '目标清单不符：' + keys.join(','));
  assert(!keys.some((k) => ['wait', 'delay', 'special_skill'].includes(k)), '混入了未确认的后接目标');
  assert(ts.find((x) => x.key === 'walk').label === '移动' && ts.find((x) => x.key === 'swap').label === '换人', '移动/换人中文标签错误');
  return ts.map((x) => x.label).join('、');
});

check('上表：首次/效果行及能量、资源、微粒的独立末次与总次数行', () => {
  const acts = [
    {
      category: 'skill', label: '点按E技能', conditions: ['测试状态'], hit: 14,
      effects: [{ key: '87', cat: 'E', name: '测试强化', start: 5 }, { key: '87b', cat: 'E', name: '测试强化', start: 2 }, { key: '88', cat: '护盾', name: '测试护盾', start: 3 }],
      energyConsume: { first: 2, last: 40, count: 4 }, particleGain: { first: 17, last: 122, count: 3 },
      resourceConsume: [{ resource: 'nightsoul', name: '夜魂值', first: 6, last: 313, count: 53 }],
      resourceGain: [{ resource: 'nightsoul', name: '夜魂值', first: 0, last: 87, count: 2 }],
      cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 14 }, duration: { kind: 'fixed', frame: 960 }, notes: [], source: 'raw' },
    },
    { category: 'burst', label: '元素爆发', hit: null, effects: [{ key: '87', cat: 'E', name: '测试强化', start: 5 }] },
  ];
  const rows = g('actionTimingUpperRows')(acts);
  const labels = rows.map((r) => r.label);
  const expectedStart = [
    '首次发射/击中', 'E · 测试强化 开始延时', '护盾 · 测试护盾 开始延时',
    '元素能量消耗', '元素能量消耗（末次）', '元素能量消耗（总次数）',
    '夜魂值消耗', '夜魂值消耗（末次）', '夜魂值消耗（总次数）',
    '元素微粒获取', '元素微粒获取（末次）', '元素微粒获取（总次数）',
    '夜魂值获取', '夜魂值获取（末次）', '夜魂值获取（总次数）',
    '技能冷却开始延时', '技能冷却时间',
  ];
  assert(JSON.stringify(labels) === JSON.stringify(expectedStart), '行顺序/文案不符：' + labels.join('|'));
  const by = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert(by['首次发射/击中'].values[0] === 14 && by['首次发射/击中'].values[1] === null, '首次命中值或缺失值错误');
  assert(by['E · 测试强化 开始延时'].values.join(',') === '2,5', '同名多实例效果没有合并为最早首次值：' + by['E · 测试强化 开始延时'].values.join(','));
  assert(rows.filter((r) => r.label === 'E · 测试强化 开始延时').length === 1, '同一可见效果名出现重复行');
  assert(by['护盾 · 测试护盾 开始延时'].values.join(',') === '3,', '效果行取值错误');
  assert(JSON.stringify(by['元素能量消耗'].values) === '[2,null]', '能量首次值错误');
  assert(by['元素能量消耗（末次）'].secondary === true && by['元素能量消耗（末次）'].values.join(',') === '40,', '能量末次值错误');
  assert(by['元素能量消耗（总次数）'].kind === 'count' && by['元素能量消耗（总次数）'].values.join(',') === '4,', '能量总次数不是独立计数行');
  assert(JSON.stringify(by['夜魂值消耗'].values) === '[6,null]' && by['夜魂值消耗（末次）'].values.join(',') === '313,' && by['夜魂值消耗（总次数）'].values.join(',') === '53,', '资源消耗行错误');
  assert(by['夜魂值获取（总次数）'].values.join(',') === '2,', '资源获取次数错误');
  assert(by['元素微粒获取（总次数）'].values.join(',') === '3,', '微粒总次数错误');
  assert(by['技能冷却开始延时'].values.join(',') === '14,', '冷却开始值错误');
  assert(by['技能冷却时间'].kind === 'time' && by['技能冷却时间'].values.join(',') === '960,', '固定单值只在“技能冷却时间”显示960帧');
  assert(!labels.some((x) => /冷却时间（最小）|冷却时间（最大）/.test(x)), '全表单值列不得出现最小/最大行');
  return rows.length + ' 行';
});

check('v0.41 末次发射/击中：紧随首击、仅表内有 lastHit 时成行、真实数据格式与—占位', () => {
  const data = g('ACTION_TIMING_DATA');
  const actsOf = (name, cat) => data.chars[name].actions.filter((a) => a.category === cat);
  const rowsOf = (name, cat) => g('actionTimingUpperRows')(actsOf(name, cat));
  const rowOf = (rows, key) => rows.find((r) => r.key === key);
  const cellsText = (value) => plainHtml(value);

  // 1) 纯 fixture：有 lastHit 时紧跟“首次发射/击中”；无 lastHit 的列不误填。
  const fixtureRows = g('actionTimingUpperRows')([
    { category: 'skill', label: '长按E技能（一档）', conditions: [], hit: 31, lastHit: 116, effects: [] },
    { category: 'skill', label: '点按E技能', hit: 34, effects: [] },
  ]);
  assert.equal(JSON.stringify(fixtureRows.slice(0, 2).map((r) => r.label)), JSON.stringify(['首次发射/击中', '末次发射/击中']), '新行必须紧跟首击');
  assert.equal(rowOf(fixtureRows, 'hitLast').kind, 'time', '新行应是时间行');
  assert.equal(rowOf(fixtureRows, 'hitLast').secondary, true, '新行应沿用补充末次行的弱化样式');
  same(Array.from(rowOf(fixtureRows, 'hitLast').values), [116, null], '新行取值/缺省错误');
  assert.equal(cellsText(g('actionTimingValueHtml')(rowOf(fixtureRows, 'hitLast'), rowOf(fixtureRows, 'hitLast').values[0])), '1.94 秒（116 帧）', '新行时间格式应同首次行（秒 ceiling 两位+整数帧）');
  assert.equal(cellsText(g('actionTimingValueHtml')(rowOf(fixtureRows, 'hitLast'), rowOf(fixtureRows, 'hitLast').values[1])), '—', '无 lastHit 列应沿用—占位');
  // 无任何 lastHit 的旧数据不得新增行（保留原行集/顺序）。
  const legacyRows = g('actionTimingUpperRows')([{ category: 'skill', label: '点按E技能', hit: 14, effects: [] }]);
  assert(!legacyRows.some((r) => r.key === 'hitLast' || r.label === '末次发射/击中'), '旧数据无 lastHit 时不应出现末次行');
  assert.equal(legacyRows[0].label, '首次发射/击中', '旧数据首行仍应是首次发射/击中');

  // 2) 真实数据：桑多涅 重击表 首43/0.72s、末223/3.72s。
  const sanRows = rowsOf('桑多涅', 'charged');
  assert.equal(JSON.stringify(sanRows.slice(0, 2).map((r) => r.label)), JSON.stringify(['首次发射/击中', '末次发射/击中']), '桑多涅重击表行顺序错误：' + sanRows.map((r) => r.label).join('|'));
  same(Array.from(rowOf(sanRows, 'hit').values), [43], '桑多涅首击应仍为43');
  same(Array.from(rowOf(sanRows, 'hitLast').values), [223], '桑多涅末次应为223');
  g('state').ui.timingRefCats['v041-san'] = 'charged';
  const sanHtml = g('actionTimingTimelineHtml')({ id: 'v041-san', character: '桑多涅' }, '桑多涅', data.chars['桑多涅']);
  delete g('state').ui.timingRefCats['v041-san'];
  const firstIdx = sanHtml.indexOf('data-tref-row="hit"');
  const lastIdx = sanHtml.indexOf('data-tref-row="hitLast"');
  assert(firstIdx > 0 && lastIdx > firstIdx, '桑多涅重击 HTML 中末次行应在首次行之后');
  assert(sanHtml.includes('<tr class="tref-secondary" data-tref-row="hitLast"><th scope="row" class="tref-rowhead">末次发射/击中</th>'), '末次行标签必须严格为“末次发射/击中”');
  const sanTr = sanHtml.slice(sanHtml.lastIndexOf('<tr', lastIdx), sanHtml.indexOf('</tr>', lastIdx) + 5);
  assert(plainHtml(sanTr).includes('3.72 秒（223 帧）'), '桑多涅末次行应显示 3.72 秒（223 帧），实际：' + plainHtml(sanTr));
  const sanFirstTr = sanHtml.slice(sanHtml.lastIndexOf('<tr', firstIdx), sanHtml.indexOf('</tr>', firstIdx) + 5);
  assert(plainHtml(sanFirstTr).includes('0.72 秒（43 帧）'), '桑多涅首次行应仍显示 0.72 秒（43 帧）');
  assert(!sanHtml.includes('末次发射/击中 行对应') && !sanHtml.includes('末次发射/击中行对应'), '不得新增脚注长文');

  // 3) 其余真实入选表（含两列以上、空值占位）。
  const skirk = rowsOf('丝柯克', 'charged');
  same(Array.from(rowOf(skirk, 'hitLast').values), [34, 46], '丝柯克两重击行末次应分别34/46');
  same(Array.from(rowOf(skirk, 'hit').values), [27, 28], '丝柯克两重击行首击应仍27/28');
  const zhongli = rowsOf('钟离', 'skill');
  same(Array.from(rowOf(zhongli, 'hitLast').values), [48, null], '钟离长按E末次48、点按E为—');
  same(Array.from(rowOf(zhongli, 'hit').values), [0, 24], '钟离首击应仍0/24');
  const anemo = rowsOf('旅行者（风）', 'skill');
  same(Array.from(rowOf(anemo, 'hitLast').values), [116, null], '风主长按E末次116、点按E为—');
  const anemoLast = rowOf(anemo, 'hitLast');
  same(Array.from(anemoLast.values).map((v) => plainHtml(g('actionTimingValueHtml')(anemoLast, v))), ['1.94 秒（116 帧）', '—'], '风主末次行格式/占位错误');
  const chasca = rowsOf('恰斯卡', 'charged');
  same(Array.from(rowOf(chasca, 'hitLast').values), [null, null, 127, null], '恰斯卡仅一段·夜魂加持有末次127');
  const sigewinne = rowsOf('希格雯', 'charged');
  same(Array.from(rowOf(sigewinne, 'hitLast').values), [null, null, 104], '希格雯仅二段有末次104');
  const tighnari = rowsOf('提纳里', 'charged');
  same(Array.from(rowOf(tighnari, 'hitLast').values), [null, null, null, 185], '提纳里仅二段普通有末次185（一段·通塞识非最大档不填）');
  const ayaka = rowsOf('神里绫华', 'charged');
  const ayakaLast = rowOf(ayaka, 'hitLast');
  same(Array.from(ayakaLast.values), [39, null, null], '神里绫华重击39，其余下落列应为—');
  same(Array.from(ayakaLast.values).map((v) => plainHtml(g('actionTimingValueHtml')(ayakaLast, v))), ['0.65 秒（39 帧）', '—', '—'], '神里绫华末次行格式/—占位错误');
  const lynette = rowsOf('琳妮特', 'charged');
  same(Array.from(rowOf(lynette, 'hitLast').values), [13, null, null], '琳妮特仅重击有末次13（E长按为duration，不在本表）');

  // 4) 排除面（真实表）：这些表不得出现“末次发射/击中”行。
  const noRow = [
    ['甘雨', 'charged'], ['宵宫', 'charged'], ['夏沃蕾', 'skill'], ['琳妮特', 'skill'], ['娜维娅', 'skill'],
    ['夏沃蕾', 'charged'], ['娜维娅', 'charged'],
    ['爱可菲', 'skill'], ['罗莎莉亚', 'skill'], ['行秋', 'skill'], ['阿蕾奇诺', 'skill'],
    ['桑多涅', 'normal'], ['桑多涅', 'burst'], ['桑多涅', 'skill'], ['旅行者（风）', 'normal'], ['旅行者（风）', 'burst'],
    ['神里绫华', 'normal'], ['钟离', 'normal'], ['钟离', 'burst'], ['迪奥娜', 'skill'], ['菈乌玛', 'skill'],
  ];
  for (const [name, cat] of noRow) {
    const rows = rowsOf(name, cat);
    assert(!rows.some((r) => r.key === 'hitLast' || r.label === '末次发射/击中'), `${name}/${cat} 不应出现末次发射/击中行`);
    assert(rows[0] && rows[0].label === '首次发射/击中', `${name}/${cat} 首行应仍为首次发射/击中`);
  }
  // 既有“（末次）”资源/能量行及冷却行仍保留原标签（不被新行改名/替换）。
  const withRes = rowOf(rowsOf('旅行者（风）', 'skill'), 'hitLast');
  assert(withRes && withRes.label === '末次发射/击中', '风主长按E应有新行');
  const zhiRows = g('actionTimingUpperRows')([{ category: 'skill', label: 'E技能', hit: 3, effects: [],
    energyConsume: { first: 1, last: 10, count: 2 }, cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 3 }, duration: { kind: 'fixed', frame: 60 }, notes: [], source: 'raw' } }]);
  const zLabels = zhiRows.map((r) => r.label);
  assert(zLabels.includes('元素能量消耗（末次）') && zLabels.includes('元素能量消耗（总次数）'), '既有资源（末次）/（总次数）行标签被改动');
  assert(!zLabels.includes('末次发射/击中'), '无 lastHit 的表不应出现末次发射/击中');
  return 'fixture+真实表：桑多涅43→223、丝柯克34/46、钟离48、风主116、恰斯卡127、希格雯104、提纳里185；排除表无新行';
});

check('上表：零帧是有效值；没有特殊资源时不凭空增加资源行', () => {
  const rows = g('actionTimingUpperRows')([{ category: 'skill', label: 'E技能', hit: 0, effects: [],
    cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 0 }, duration: { kind: 'fixed', frame: 0 }, notes: [], source: 'raw' } }]);
  const by = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert(by['首次发射/击中'].values[0] === 0, '0 帧命中丢失');
  assert(by['技能冷却开始延时'].values[0] === 0 && by['技能冷却时间'].values[0] === 0, '0 帧冷却丢失');
  assert(!by['技能冷却时间（最小）'] && !by['技能冷却时间（最大）'], '单值0帧也不得制造最小/最大行');
  assert(!rows.some((r) => r.key.startsWith('resource:')), '无资源时出现了资源行');
  assert(rows.some((r) => r.label === '元素微粒获取（末次）'), '固定能量/微粒补充行应保留');
  return 'ok';
});

check('下表：按可见性只渲染可见目标，隐藏目标不给值，缺失不补 0', () => {
  // 兼容旧数据：没有可见性标记时，只有实际存在（非 null）的原始目标成行。
  const legacy = g('actionTimingLowerRows')([{ label: '冲刺', transitions: { attack: 12, charge: null, dash: 5, jump: 6 } }]);
  assert(legacy.length === 3, '旧数据兼容时目标行数应为 3，实际 ' + legacy.length);
  const rows = g('actionTimingLowerRows')([{
    label: '冲刺',
    transitions: { attack: 12, charge: null, aim: 4, low_plunge: 9, high_plunge: 10, skill: 20, burst: 22, dash: 5, jump: 6, walk: 8, swap: 7 },
    transitionsVisible: { attack: true, charge: false, aim: false, low_plunge: false, high_plunge: false, skill: false, burst: false, dash: true, jump: true, walk: true, swap: false },
    visibleTransitions: { attack: 12, charge: null, aim: null, low_plunge: null, high_plunge: null, skill: null, burst: null, dash: 5, jump: 6, walk: 8, swap: null },
  }]);
  assert(rows.length === 4, '下表目标行数应为 4（attack/dash/jump/walk），实际 ' + rows.length);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert(by['to:attack'].values[0] === 12 && by['to:dash'].values[0] === 5 && by['to:jump'].values[0] === 6, '转移帧读取错误');
  assert(by['to:walk'].values[0] === 8, '后接移动值读取错误');
  assert(!by['to:skill'] && !by['to:aim'] && !by['to:low_plunge'] && !by['to:swap'], '不可见目标仍成行');
  return 'ok';
});

check('v4.3 下表：keyTransitions 独立成行、同名合并，缺失值给—而非0，不混入普通目标', () => {
  const key = '连续点按E键或普攻键→特殊E技能';
  const vis = { attack: false, charge: false, aim: false, low_plunge: false, high_plunge: false, skill: false, burst: true, dash: true, jump: true, walk: true, swap: true };
  const one = {
    label: '起手', transitions: { attack: 33, skill: 33, burst: 15, dash: 14, jump: 14, walk: 32, swap: 13 },
    transitionsVisible: vis, visibleTransitions: { attack: null, charge: null, aim: null, low_plunge: null, high_plunge: null, skill: null, burst: 15, dash: 14, jump: 14, walk: 32, swap: 13 },
    keyTransitions: [{ label: key, frame: 13 }],
  };
  const two = { ...one, label: '究极', keyTransitions: [], transitionsVisible: { ...vis, attack: true, skill: true }, visibleTransitions: { ...one.visibleTransitions, attack: 124, skill: 124, burst: 124, dash: 70, jump: 70, walk: 107, swap: 124 } };
  const rows = g('actionTimingLowerRows')([one, two]);
  const keyRows = rows.filter((r) => r.key.startsWith('to:keymap:'));
  assert(keyRows.length === 1 && keyRows[0].label === key, '键位替换行应独立且同名只成一行：' + rows.map((r) => r.label).join('|'));
  assert(JSON.stringify(keyRows[0].values) === JSON.stringify([13, null]), '键位替换行值应为 [13, null]，缺失不得补0');
  assert(keyRows[0].key === 'to:keymap:0', '键位替换行不能用普通目标 to:* 键混入 ACTION_TIMING_TRANSITIONS');
  assert(!rows.some((r) => r.key === 'to:aim' || r.key === 'to:charge'), '隐藏的Aim/重击不应被 keyTransitions 带出');
  const attack = rows.find((r) => r.key === 'to:attack');
  assert(JSON.stringify(attack.values) === JSON.stringify([null, 124]), '普通attack仍只按普通目标可见性给值，不能被键位替代数值污染');
  const identical = g('actionTimingLowerRows')([one, { ...one }]);
  assert(identical.filter((r) => r.key.startsWith('to:keymap:')).length === 1, '两列都有同名按键替换时也不得重复成行');
  assert(JSON.stringify(identical.find((r) => r.key === 'to:keymap:0').values) === JSON.stringify([13, 13]), '同名按键替换两列应各自取13帧');
  return '独立行/合并/缺失—/不污染普通目标';
});

/* ---------------- 实际数据与动作卡片 ---------------- */
check('生成数据：123 个 gcsim 角色键（含 v4.2 新角色）与 10 个回落角色可用', () => {
  const data = g('ACTION_TIMING_DATA');
  assert(data && data.meta && data.chars && data.fallback, '数据缺少基本结构');
  const keys = Object.keys(data.chars);
  assert(keys.length === 123, 'gcsim 角色键应为 123（含 7 旅行者元素与 v4.2 两个新角色），实际 ' + keys.length);
  assert(keys.filter((k) => k.startsWith('旅行者（')).length === 7, '旅行者元素条目不是 7 个');
  assert(keys.includes('莉奈娅') && keys.includes('沃雅妮莎'), '缺少 v4.2 新角色莉奈娅/沃雅妮莎');
  const fb = Object.keys(data.fallback);
  assert(fb.length === 10, '回落名单应为 10，实际 ' + fb.length);
  assert(!fb.includes('莉奈娅') && !fb.includes('沃雅妮莎'), 'v4.2 新角色已有 TL，不应再进入回落');
  const withCd = fb.filter((k) => { const c = data.fallback[k].cooldowns || {}; return c.skill !== null || c.burst !== null; });
  assert(withCd.length === 6, '有技能冷却的回落角色应为 6，实际 ' + withCd.length);
  assert(fb.filter((k) => !withCd.includes(k)).length === 4, '无数据回落角色应为 4');
  return `${keys.length} + ${fb.length}（${withCd.length} 有冷却）`;
});

check('卡片接入：仅在角色动作卡片的动作指令内，标题正确且默认收起', () => {
  const a = makeFresh('芙宁娜', '芙宁娜-时序-默认收起');
  const d = refOf(a);
  assert(d, '找不到角色动作时序参考 details');
  assert(d.tagName === 'DETAILS' || String(d.tagName).toLowerCase() === 'details', '参考区不是原生 details');
  assert(!d.open, '参考区应默认收起');
  assert(d.querySelectorAll('summary').some((s) => visibleText(s) === '角色动作时序参考'), '标题不是「角色动作时序参考」');
  assert(parentCommandDetails(d), '参考区不在该动作卡片的「动作指令」details 内');
  return '默认收起且在动作指令内';
});

check('展开与状态保持：不重建策略，重渲染后展开项和类别保留', () => {
  const a = makeFresh('芙宁娜', '芙宁娜-时序-展开');
  let d = refOf(a);
  const before = JSON.stringify(g('state').strategy);
  d.open = true;
  d.dispatch('toggle');
  assert(g('state').ui.detailsOpen[a.id + ':timingRef'] === true, 'toggle 没有记录展开状态');
  d = clickChip(a, 'skill');
  assert(d && d.open === true, '切换类别后参考区被收起');
  assert(g('state').ui.timingRefCats[a.id] === 'skill', '类别选择没有保存在界面状态');
  const before2 = JSON.stringify(g('state').strategy);
  assert(before === before2, '展开/切换类别改变了策略模型');
  g('renderActionsPanel')();
  d = refOf(a);
  assert(d && d.open === true, '重渲染后参考区未保持展开');
  const activeChip = d.querySelectorAll('[data-act="timing-ref-cat"]').find((x) => x.className.split(/\s+/).includes('on'));
  assert(activeChip && activeChip.getAttribute('data-category') === 'skill', '重渲染后类别未保持');
  const before3 = JSON.stringify(g('state').strategy);
  assert(before === before3, '重渲染参考区改变了策略模型');
  return '展开与类别保留，策略未变';
});

check('真实卡片：五类互斥，普通攻击有上下表且不混入瞄准，其他只有下表', () => {
  const a = makeFresh('甘雨', '甘雨-时序-五类');
  let d = refOf(a);
  d.open = true; d.dispatch('toggle');
  const chips = d.querySelectorAll('[data-act="timing-ref-cat"]');
  assert(chips.length === 5, '类别按钮应为 5 个，实际 ' + chips.length);
  assert(chips.filter((x) => x.className.split(/\s+/).includes('on')).length === 1, '同时高亮类别不唯一');
  let tables = d.querySelectorAll('table[data-tref-table]');
  assert(tables.length === 2, '普通攻击应显示上下两表，实际 ' + tables.length);
  assert(tables[0].getAttribute('data-tref-table') === 'upper' && tables[1].getAttribute('data-tref-table') === 'lower', '上下表顺序错误');
  const entry = g('ACTION_TIMING_DATA').chars['甘雨'];
  const normal = entry.actions.filter((x) => x.category === 'normal');
  assert(normal.length > 0 && normal.every((x) => x.a === 'attack'), '普通攻击混入非普攻动作');
  assert(tables[0].querySelectorAll('thead th').length === normal.length + 1, '上表列数不等于当前类别动作数+1');
  assert(tables[1].querySelectorAll('thead th').length === normal.length + 1, '下表列数不等于当前类别动作数+1');
  assert(!/瞄准（无蓄力）|瞄准（一段）|瞄准（二段）/.test(visibleText(tables[0])), '未蓄力/蓄力瞄准不得混入普通攻击表');
  const text = visibleText(d);
  assert(!/hitmark/i.test(text), '可见文案出现英文 hitmark');
  assert(!/\b(undefined|null|NaN)\b/.test(text), '可见文案出现 undefined/null/NaN');

  d = clickChip(a, 'charged');
  const chargedLabels = d.querySelectorAll('thead th').map((x) => visibleText(x)).join('|');
  const charged = entry.actions.filter((x) => x.category === 'charged');
  assert(charged.some((x) => x.a === 'aim'), '生成数据没有把弓系蓄力归入重击与下落攻击');
  assert(charged.every((x) => ['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）'].includes(x.label)), '弓系瞄准应显示无蓄力/一段/二段新命名：' + charged.map((x) => x.label).join(','));
  assert(JSON.stringify(charged.map((x) => x.label)) === JSON.stringify(['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）']), '甘雨应显示无蓄力/一段/二段三列：' + charged.map((x) => x.label).join(','));
  assert(/瞄准（无蓄力）/.test(chargedLabels) && /瞄准（一段）/.test(chargedLabels) && /瞄准（二段）/.test(chargedLabels), '重击与下落攻击表头未显示无蓄力/一段/二段');
  assert(!/瞄准射击|hold=/.test(chargedLabels), '表头混入了旧瞄准射击名或内部档位');
  assert(d.querySelectorAll('table[data-tref-table]').length === 2, '重击与下落攻击应显示上下两表');

  d = clickChip(a, 'other');
  tables = d.querySelectorAll('table[data-tref-table]');
  assert(tables.length === 1 && tables[0].getAttribute('data-tref-table') === 'lower', '其他类别必须只有下表');
  const other = entry.actions.filter((x) => x.category === 'other' && x.a !== 'walk');
  assert(other.length > 0 && other.every((x) => ['dash', 'jump'].includes(x.a)), '其他类别不只有冲刺/跳跃：' + other.map((x) => x.label).join(','));
  assert(d.querySelectorAll('thead th').length === other.length + 1, '其他类别下表列数错误');
  assert(!d.querySelector('[data-tref-table="upper"]'), '其他类别不应出现上表');
  return '甘雨：普攻/蓄力/其他切换正常';
});

check('真实数据单元格：所有时间均为「两位小数秒（整数帧）」或 —，次数为整数+次', () => {
  const a = makeFresh('胡桃', '胡桃-时序-格式');
  const d = refOf(a);
  let timeCount = 0;
  let countCount = 0;
  let effectRows = 0;
  for (const cat of ['normal', 'charged', 'skill', 'burst', 'other']) {
    const cur = clickChip(a, cat);
    for (const table of cur.querySelectorAll('table[data-tref-table]')) {
      const rowLabels = table.querySelectorAll('tbody tr').map((tr) => visibleText(tr.querySelectorAll('.tref-rowhead')[0]));
      assert(new Set(rowLabels).size === rowLabels.length, `${cat} 的表格出现了同名重复行：` + rowLabels.filter((x, i) => rowLabels.indexOf(x) !== i).join('、'));
      effectRows += rowLabels.filter((x) => x.endsWith(' 开始延时')).length;
      for (const tr of table.querySelectorAll('tbody tr')) {
        for (const td of tr.querySelectorAll('.tref-val')) {
          const t = visibleText(td);
          if (t === '—') continue;
          let m = t.match(/^(\d+\.\d{2}) 秒（(\d+) 帧）$/);
          if (m) {
            timeCount++;
            assert(/^\d+\.\d{2}$/.test(m[1]) && /^\d+$/.test(m[2]), '格式不是两位小数秒/整数帧：' + t);
            assert(m[1] === expectedTimingSeconds(Number(m[2])), '秒与帧不符合 ceiling 百分位规则：' + t);
            continue;
          }
          m = t.match(/^(\d+) 次$/);
          if (m) { countCount++; assert(Number.isInteger(Number(m[1])) && Number(m[1]) >= 0, '次数不是非负整数：' + t); continue; }
          throw new Error('未知单元格格式：' + JSON.stringify(t));
        }
      }
    }
  }
  assert(timeCount > 0, '没有读到任何时间值');
  assert(countCount > 0, '没有读到任何总次数行');
  assert(effectRows > 0, '没有读到任何效果行');
  return `时间值 ${timeCount} 个，次数值 ${countCount} 个，效果行 ${effectRows} 行`;
});

check('定稿中文列名：无英文档位/占位键，弓系显示无蓄力/一段/二段，主名+条件唯一', () => {
  const data = g('ACTION_TIMING_DATA');
  assert(data.meta && data.meta.labelPending === false, '数据仍标记列标题待定');
  const allowed = /^(?:普攻[1-6]段|重击|短重击|E技能|再次施放E技能|点按E技能|长按E技能（[一二]档）|Q技能|瞄准（无蓄力）|瞄准（一段）|瞄准（二段）|低空下落|高空下落|冲刺|跳跃)$/;
  const linneaStageLabels = ['E技能（起手）', '特殊E技能（投喂第1～3次）', '特殊E技能（第4次·究极厉害形态）'];
  const v035NamedLabels = {
    哥伦比娅: ['月露重击'],
    布伦妮: ['特殊E技能（咚锵锵·裁魔之惩）'],
    法尔伽: ['苍噬', '特殊E技能（四风将起）'],
  };
  let total = 0;
  let leaves = 0;
  for (const [name, entry] of Object.entries(data.chars)) {
    const seen = new Set();
    let normals = 0;
    let hasSkill = false;
    let hasBurst = false;
    for (const a of entry.actions) {
      total++;
      assert(a.labelPending === false, `${name} 仍有 labelPending：${a.label}`);
      const labelOk = allowed.test(a.label)
        || (name === '莉奈娅' && a.a === 'skill' && linneaStageLabels.includes(a.label))
        || (v035NamedLabels[name] || []).includes(a.label);
      assert(labelOk, `${name} 出现词表外的主标题：${a.label}`);
      assert(!/hold|hitmark|attack|skill|burst|walk|[|=\[\]]/i.test(a.label), `${name} 主标题泄漏内部键：${a.label}`);
      assert(Array.isArray(a.conditions), `${name} ${a.label} 的 conditions 不是数组`);
      assert(new Set(a.conditions).size === a.conditions.length, `${name} ${a.label} 条件重复`);
      for (const c of a.conditions) {
        assert(typeof c === 'string' && c && !/[A-Za-z]/.test(c), `${name} ${a.label} 条件含英文或为空：${JSON.stringify(c)}`);
        leaves++;
      }
      const column = a.label + '\u0000' + a.conditions.join('；');
      assert(!seen.has(column), `${name} 出现无法区分的同名列：${a.label} / ${a.conditions.join('；')}`);
      seen.add(column);
      if (a.a === 'walk') throw new Error(name + ' 仍输出行走列');
      if (a.label === '瞄准（无蓄力）') assert(a.a === 'aim' && a.params && a.params.hold === 0 && a.aimDefaultTier === null, name + ' 的瞄准（无蓄力）不是真实 raw hold=0');
      if (a.label === '瞄准（一段）') assert(a.a === 'aim' && a.params && a.params.hold === 1, name + ' 的瞄准（一段）不是弓系 hold=1');
      if (a.label === '瞄准（二段）') assert(a.a === 'aim' && a.params && a.params.hold === 2, name + ' 的瞄准（二段）不是弓系 hold=2');
      if (a.a === 'aim') assert(['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）'].includes(a.label), name + ' 仍有其他瞄准标题：' + a.label);
      if (a.label.startsWith('普攻')) normals++;
      if (a.a === 'skill') hasSkill = true;
      if (a.a === 'burst') hasBurst = true;
      const expectedCategory = a.a === 'attack' ? 'normal'
        : (['charge', 'aim', 'low_plunge', 'high_plunge'].includes(a.a) ? 'charged'
          : (['dash', 'jump'].includes(a.a) ? 'other' : a.a));
      assert(a.category === expectedCategory, `${name} ${a.label} 分类错误：${a.category}`);
    }
    if (name === '莉奈娅') {
      assert(normals === 0 && !entry.actions.some((a) => a.a === 'attack'), '莉奈娅 gcsim TODO 占位普攻不应进入参考表');
      assert(hasSkill && hasBurst, '莉奈娅仍应有特殊E/Q列');
    } else {
      assert(normals >= 1 && hasSkill && hasBurst, `${name} 缺少普攻/E/Q 基本列`);
    }
  }
  assert(total === 1432, '最终动作列数应为 1432，实际 ' + total);
  assert(data.meta.stats.sourceActions === 1821 && data.meta.stats.validBeforeDedupe === 1464 && data.meta.stats.finalActions === 1432 && data.meta.stats.dedupeCollapsed === 32,
    '统计链应为 source1821 → valid1464 → final1432（collapsed32）');
  assert(JSON.stringify(data.meta.stats.excluded) === JSON.stringify({ invalidSkillHolds: 207, aimNotShown: 24, walk: 123, placeholderNormal: 3, total: 357 }),
    '排除项应为 invalid207/aim别名24/walk123/placeholderNormal3，合计357');
  assert(leaves > 0, '没有任何中文条件小字');
  const ganyu = data.chars['甘雨'].actions.filter((x) => x.a === 'aim').map((x) => x.label);
  assert(JSON.stringify(ganyu) === JSON.stringify(['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）']), '甘雨弓系应为瞄准（无蓄力）、瞄准（一段）、瞄准（二段）：' + ganyu.join(','));
  const hutao = data.chars['胡桃'].actions.filter((x) => x.a === 'charge');
  assert(hutao.length === 2 && hutao[0].label === '重击' && hutao[0].conditions.length === 0 && hutao[1].label === '重击' && hutao[1].conditions.join('；') === '蝶引来生', '胡桃重击应只有常态与蝶引来生两列');
  const linnea = data.chars['莉奈娅'].actions;
  assert(linnea.length === 6 && linnea.filter((x) => x.a === 'skill').map((x) => x.label).join('|') === linneaStageLabels.join('|'),
    '莉奈娅最终应仅6列：三阶段特殊E + Q/冲刺/跳跃（3条TODO占位普攻排除）');
  assert(linnea.some((x) => x.a === 'attack' || x.a === 'aim' || x.label.startsWith('普攻')) === false, '莉奈娅占位普攻与未实现Aim都不应成列');
  assert(linnea.filter((x) => x.label === '点按E技能').length === 0, '莉奈娅没有长按档，也不应再出现旧 tap 标题');
  const vodyN1 = data.chars['沃雅妮莎'].actions.filter((x) => x.a === 'attack' && x.normalIndex === 1);
  assert(vodyN1.length === 3, '沃雅妮莎 N1 应有基础/windup/BurstState三列，实际 ' + vodyN1.length);
  assert(vodyN1[0].animationLength === 28 && vodyN1[0].canQueueAfter === 15 && vodyN1[0].conditions.join('；') === '爆发状态中（+2帧）', '沃雅妮莎 N1 第一列应为 BurstState al28/cq15（+2帧条件）');
  assert(vodyN1[1].animationLength === 26 && vodyN1[1].conditions.join('；') === '十二弦的泪歌；宣叙·晨声纷流', '沃雅妮莎 N1 第二列应为常态/其它状态基础 al26（双状态条件）');
  assert(vodyN1[2].animationLength === 35 && vodyN1[2].variantMarker === 'attackWindup' && vodyN1[2].conditions.join('；') === '前摇延长9帧；十二弦的泪歌；宣叙·晨声纷流', '沃雅妮莎 N1 第三列应为 windup al35（前摇+双状态条件）');
  // v0.35 缺帧新变体：中文主名/形态小字沿用已批准口径，旧的同名行不丢，新行不能被折叠或乱造英文条件。
  const v035Expect = {
    芙宁娜: ['skill', ['E技能荒性', 'E技能芒性']],
    菲米尼: ['skill', ['E技能', 'E技能佩伊刻计', 'E技能四阶压力']],
    菈乌玛: ['charge', ['重击化为灵使', '重击常规重击']],
    布伦妮: ['skill', ['E技能', '特殊E技能（咚锵锵·裁魔之惩）']],
    哥伦比娅: ['charge', ['重击', '月露重击']],
    法尔伽: ['skill', ['E技能', '特殊E技能（四风将起）']],
  };
  for (const [name, [kind, expected]] of Object.entries(v035Expect)) {
    const actual = data.chars[name].actions.filter((a) => a.a === kind).map((a) => a.label + a.conditions.join('；'));
    assert(JSON.stringify(actual) === JSON.stringify(expected), `${name} ${kind} 命名/小字不符：${actual.join('|')}`);
  }
  const varkaCharges = data.chars['法尔伽'].actions.filter((a) => a.a === 'charge');
  assert(JSON.stringify(varkaCharges.map((a) => a.label + a.conditions.join('；'))) === JSON.stringify(['重击', '苍噬技能态起手（前摇14帧）', '苍噬普通攻击态起手（无前摇）']),
    '法尔伽重击应保留普通重击，并列出两种实测起手苍噬：' + varkaCharges.map((a) => a.label + a.conditions.join('；')).join('|'));
  return `${total} 列，${leaves} 条中文条件，无待定标题`;
});

check('v4.3 新角色卡片：莉奈娅三阶段E/键位替换行可见且无占位普攻，沃雅妮莎 N1 三变体命名正确', () => {
  const linneaRawActions = g('ACTION_TIMING_DATA').chars['莉奈娅'].actions;
  assert(linneaRawActions.filter((a) => a.a === 'skill').every((a) => a.rawCooldown && a.rawCooldown.duration === 1080
    && a.cooldownSpec && a.cooldownSpec.mode === 'fixed' && a.cooldownSpec.duration.frame === 1080 && a.rawCooldowns.length === 1
    && !Object.prototype.hasOwnProperty.call(a, 'cooldownRange') && !Object.prototype.hasOwnProperty.call(a.display, 'cooldown')),
  '莉奈娅三阶段E raw帧与cooldownSpec固定帧应保持1080，无旧范围/旧display冷却，格式化不得改帧、不得加修正');
  const linAction = makeFresh('莉奈娅', '莉奈娅-时序-v43');
  let d = refOf(linAction);
  assert(d, '莉奈娅应有角色动作时序参考');
  d.open = true; d.dispatch('toggle');
  let cur = clickChip(linAction, 'skill');
  const upper = cur.querySelector('[data-tref-table="upper"]');
  const lower = cur.querySelector('[data-tref-table="lower"]');
  assert(upper && lower, '莉奈娅元素战技应有上表动作时序与下表后摇取消');
  const linneaFoot = cur.querySelectorAll('.tref-footnote div').map((x) => visibleText(x));
  assert(JSON.stringify(linneaFoot) === JSON.stringify(TIMING_FOOTNOTES), '莉奈娅应与其他角色共用五段脚注，不得新增CD修正说明或新注释：' + linneaFoot.join('｜'));
  const stageLabels = ['E技能（起手）', '特殊E技能（投喂第1～3次）', '特殊E技能（第4次·究极厉害形态）'];
  const headers = upper.querySelectorAll('thead th').map((x) => visibleText(x));
  assert(JSON.stringify(headers) === JSON.stringify(['数据项', ...stageLabels]), '莉奈娅 E 上表应只有三阶段列，实际：' + headers.join('|'));
  assert(!/点按E技能|再次施放E技能|普攻[1-6]段/.test(headers.join('|')), '莉奈娅 E 表头不应再出现旧 tap/recast/占位普攻标题');
  const frameText = (f) => expectedTimingTimeText(f);
  const upperRows = Object.fromEntries(upper.querySelectorAll('tbody tr').map((tr) => [
    visibleText(tr.querySelector('th.tref-rowhead')),
    tr.querySelectorAll('td.tref-val').map((td) => visibleText(td)),
  ]));
  const superRow = 'E · 露米·超厉害形态（窗口结束未再点按时）';
  const ultRow = 'E · 露米·究极厉害形态（一击）';
  const normalFormRow = 'E · 露米·普通厉害形态（持续出击）';
  assert(Object.hasOwn(upperRows, superRow) && Object.hasOwn(upperRows, ultRow) && Object.hasOwn(upperRows, normalFormRow),
    '莉奈娅 E 上表缺少超厉害形态/究极一击/普通厉害形态效果行：' + Object.keys(upperRows).join('|'));
  assert(JSON.stringify(upperRows[superRow]) === JSON.stringify([frameText(48), frameText(48), '—']), '起手/投喂应只有超厉害形态@48（48帧），究极列无此效果：' + upperRows[superRow].join(','));
  assert(JSON.stringify(upperRows[ultRow]) === JSON.stringify(['—', '—', frameText(31)]), '究极一击应只在究极列@31：' + upperRows[ultRow].join(','));
  assert(JSON.stringify(upperRows[normalFormRow]) === JSON.stringify(['—', '—', frameText(0)]), '普通厉害形态应只在究极列@0（0帧有效，不是—）：' + upperRows[normalFormRow].join(','));
  assert(JSON.stringify(upperRows['首次发射/击中']) === JSON.stringify(['—', '—', frameText(31)]), '只有究极列应有直接 hit31，起手/投喂为—：' + upperRows['首次发射/击中'].join(','));
  assert(JSON.stringify(upperRows['元素微粒获取']) === JSON.stringify(['—', '—', frameText(131)])
    && JSON.stringify(upperRows['元素微粒获取（末次）']) === JSON.stringify(['—', '—', frameText(1259)])
    && JSON.stringify(upperRows['元素微粒获取（总次数）']) === JSON.stringify(['—', '—', '3 次']),
  '莉奈娅 E 粒子应仅究极列 first131/last1259/count3，起手/投喂三行均为—');
  assert(JSON.stringify(upperRows['技能冷却开始延时']) === JSON.stringify([frameText(78), frameText(78), frameText(30)]), '莉奈娅 E 冷却开始应为 +78/+78/+30：' + upperRows['技能冷却开始延时'].join(','));
  assert(JSON.stringify(upperRows['技能冷却时间']) === JSON.stringify([frameText(1080), frameText(1080), frameText(1080)]), '莉奈娅 E 固定单值应只在“技能冷却时间”全为1080帧');
  assert(!upperRows['技能冷却时间（最小）'] && !upperRows['技能冷却时间（最大）'], '莉奈娅固定单值不得出现最小/最大行');
  assert(!Object.keys(upperRows).some((k) => /CD修正|冷却修正/.test(k)), '不得加修正说明');

  const lowerRows = Object.fromEntries(lower.querySelectorAll('tbody tr').map((tr) => [
    visibleText(tr.querySelector('th.tref-rowhead')),
    tr.querySelectorAll('td.tref-val').map((td) => visibleText(td)),
  ]));
  const keyRow = '连续点按E键或普攻键→特殊E技能';
  assert(JSON.stringify(Object.keys(lowerRows)) === JSON.stringify([
    '后接普通攻击', '后接元素战技', '后接元素爆发', '后接冲刺', '后接跳跃', '后接移动', '后接换人', keyRow,
  ]), '莉奈娅 E 下表应仅7类真实普通目标 + 1条键位替换提示，实际：' + Object.keys(lowerRows).join('|'));
  assert(!Object.keys(lowerRows).some((x) => /后接重击|后接瞄准射击|后接低空下落|后接高空下落/.test(x)), '莉奈娅 E 下表不应出现重击/瞄准/下落目标行');
  assert(JSON.stringify(lowerRows[keyRow]) === JSON.stringify([frameText(13), frameText(13), '—']), keyRow + ' 应只在起手/投喂列显示13帧：' + lowerRows[keyRow].join(','));
  assert(JSON.stringify(lowerRows['后接普通攻击']) === JSON.stringify(['—', '—', frameText(124)]), '普通attack被拦截，仅究极列保留124帧：' + lowerRows['后接普通攻击'].join(','));
  assert(JSON.stringify(lowerRows['后接元素战技']) === JSON.stringify(['—', '—', frameText(124)]), '普通skill被拦截为特殊E，仅究极列保留124帧：' + lowerRows['后接元素战技'].join(','));
  assert(JSON.stringify(lowerRows['后接元素爆发']) === JSON.stringify([frameText(15), frameText(15), frameText(124)]), '特殊E各阶段后接Q帧值不符：' + lowerRows['后接元素爆发'].join(','));
  assert(JSON.stringify(lowerRows['后接移动']) === JSON.stringify([frameText(32), frameText(32), frameText(107)]), '特殊E各阶段后接移动帧值不符');
  assert(JSON.stringify(lowerRows['后接换人']) === JSON.stringify([frameText(13), frameText(13), frameText(124)]), '特殊E各阶段后接换人帧值不符');

  // TODO 占位普攻不上表：普通攻击/重击与下落类别均不画空壳表；Aim未实现，所有类别不出现后接瞄准。
  cur = clickChip(linAction, 'normal');
  assert(!cur.querySelector('[data-tref-table]') && !/普攻[1-6]段/.test(visibleText(cur)), '莉奈娅普通攻击类别不应有表或占位标题');
  assert(visibleText(cur).includes('该角色在此类别下暂无可展示的动作时序'), '莉奈娅普通攻击应明确提示此类别暂无时序，而非伪造0/dash');
  cur = clickChip(linAction, 'charged');
  assert(!cur.querySelector('[data-tref-table]'), '莉奈娅重击与下落类别不应有表');
  cur = clickChip(linAction, 'burst');
  const qLower = cur.querySelector('[data-tref-table="lower"]');
  assert(qLower, '莉奈娅 Q 应有下表');
  const qLowerLabels = qLower.querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
  assert(!qLowerLabels.some((x) => /后接瞄准射击|后接重击|后接低空下落|后接高空下落|连续点按/.test(x)), '莉奈娅 Q 不应显示Aim/重击/下落或键位替换行：' + qLowerLabels.join(','));
  assert(JSON.stringify(qLowerLabels) === JSON.stringify(['后接普通攻击', '后接元素战技', '后接元素爆发', '后接冲刺', '后接跳跃', '后接移动', '后接换人']), '莉奈娅 Q 下表可见目标不符：' + qLowerLabels.join(','));
  const qUpper = cur.querySelector('[data-tref-table="upper"]');
  assert(/露米[·]?超厉害形态 开始延时/.test(visibleText(qUpper)), '莉奈娅 Q 应显示露米·超厉害形态效果行');
  cur = clickChip(linAction, 'other');
  const otherLower = cur.querySelector('[data-tref-table="lower"]');
  assert(otherLower && !cur.querySelector('[data-tref-table="upper"]'), '莉奈娅其他类别应只有冲刺/跳跃下表');
  const otherLabels = otherLower.querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
  assert(!otherLabels.some((x) => /后接瞄准射击|后接重击|连续点按/.test(x)), '莉奈娅冲刺/跳跃也不应显示Aim/重击/键位替换行：' + otherLabels.join(','));

  const vodyAction = makeFresh('沃雅妮莎', '沃雅妮莎-时序-v43');
  d = refOf(vodyAction);
  assert(d, '沃雅妮莎应有角色动作时序参考');
  d.open = true; d.dispatch('toggle');
  cur = clickChip(vodyAction, 'normal');
  const vodyHeaders = cur.querySelector('[data-tref-table="upper"]').querySelectorAll('thead th').map((x) => visibleText(x));
  assert(JSON.stringify(vodyHeaders.slice(0, 4)) === JSON.stringify(['数据项', '普攻1段爆发状态中（+2帧）', '普攻1段十二弦的泪歌；宣叙·晨声纷流', '普攻1段前摇延长9帧；十二弦的泪歌；宣叙·晨声纷流']),
    '沃雅妮莎 N1 应按BurstState/基础/windup三列及各自条件显示：' + vodyHeaders.join('|'));
  assert((vodyHeaders.join('|').match(/普攻1段/g) || []).length === 3, '沃雅妮莎应有恰好三列普攻1段：' + vodyHeaders.join('|'));
  cur = clickChip(vodyAction, 'other');
  const vodyLower = cur.querySelector('[data-tref-table="lower"]');
  assert(vodyLower && !cur.querySelector('[data-tref-table="upper"]'), '沃雅妮莎其他分类应只有下表');
  assert(cur.querySelectorAll('thead th').length === 3, '沃雅妮莎其他分类应有冲刺/跳跃两列');
  return '莉奈娅 6 列（三阶段E/无占位普攻/Aim隐藏），沃雅妮莎 11 列（N1基础/windup/BurstState），键位替换行13帧正确';
});

check('v0.35 六角色缺帧变体真实DOM：新旧列并存、批准的主名/形态小字、粒子/命中/冷却按策展显示', () => {
  const frameText = (f) => expectedTimingTimeText(f);
  const renderCase = (name, category) => {
    const action = makeFresh(name, `${name}-时序-v035`);
    const d = refOf(action);
    assert(d, `${name} 应有动作时序参考`);
    d.open = true; d.dispatch('toggle');
    const cur = clickChip(action, category);
    const upper = cur.querySelector('[data-tref-table="upper"]');
    assert(upper, `${name} ${category} 应有上表`);
    const headers = upper.querySelectorAll('thead th').map((x) => visibleText(x));
    const rows = Object.fromEntries(upper.querySelectorAll('tbody tr').map((tr) => [
      visibleText(tr.querySelector('th.tref-rowhead')),
      tr.querySelectorAll('td.tref-val').map((td) => visibleText(td)),
    ]));
    return { headers, rows };
  };
  const checkHeaders = (name, category, expected) => {
    const { headers, rows } = renderCase(name, category);
    assert(JSON.stringify(headers) === JSON.stringify(['数据项', ...expected]),
      `${name} ${category} 表头应为 ${expected.join('|')}，实际 ${headers.join('|')}`);
    return rows;
  };

  // 芙宁娜：两形态E都叫 E技能，靠“荒性/芒性”小字区分；芒性无直接命中，冷却起始+10帧/时长1200未改。
  let rows = checkHeaders('芙宁娜', 'skill', ['E技能荒性', 'E技能芒性']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(18), '—']), '芙宁娜 E 命中应为荒性18帧 / 芒性—：' + rows['首次发射/击中'].join('|'));
  assert(JSON.stringify(rows['技能冷却开始延时']) === JSON.stringify([frameText(0), frameText(10)]), '芙宁娜 E 冷却开始应为荒性0帧 / 芒性10帧：' + rows['技能冷却开始延时'].join('|'));
  assert(JSON.stringify(rows['技能冷却时间']) === JSON.stringify([frameText(1200), frameText(1200)]), '芙宁娜 E 两个固定单值应只在“技能冷却时间”显示1200帧');
  assert(!rows['技能冷却时间（最小）'] && !rows['技能冷却时间（最大）'], '芙宁娜固定单值不得出现最小/最大行');

  // 菲米尼：al46 无附加、al55 佩伊刻计、新al59 四阶压力；粒子只显示策展后的 absorbed_at。
  rows = checkHeaders('菲米尼', 'skill', ['E技能', 'E技能佩伊刻计', 'E技能四阶压力']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(0), frameText(0), frameText(0)]), '菲米尼三条E的首次值帧应均为0');
  assert(JSON.stringify(rows['元素微粒获取']) === JSON.stringify([frameText(129), '—', frameText(137)]), '菲米尼 E 粒子首次应为 入口129 / al55— / Lv4新行137：' + rows['元素微粒获取'].join('|'));
  assert(JSON.stringify(rows['元素微粒获取（末次）']) === JSON.stringify([frameText(129), '—', frameText(137)]), '菲米尼 E 粒子末次应与策展 absorbed_at 一致');
  assert(JSON.stringify(rows['元素微粒获取（总次数）']) === JSON.stringify(['1 次', '—', '1 次']), '菲米尼 E 粒子总次数应按去重事件条数显示1，不是单次粒子数量2：' + rows['元素微粒获取（总次数）'].join('|'));
  assert(JSON.stringify(rows['技能冷却开始延时']) === JSON.stringify([frameText(35), '—', '—']), '只有入口有固定起算35帧，再按两列无起算—');
  assert(JSON.stringify(rows['技能冷却时间（最小）']) === JSON.stringify([frameText(180), '—', '—']), '入口条件替代值最小应取180帧，再按两列—');
  assert(JSON.stringify(rows['技能冷却时间（最大）']) === JSON.stringify([frameText(600), '—', '—']), '入口条件替代值最大应取600帧，再按两列—');
  assert(!Object.prototype.hasOwnProperty.call(rows, '技能冷却时间'), '全表无单值列时不新增全—的“技能冷却时间”空行');

  // 菈乌玛：两列主名均“重击”，旧=化为灵使(al64无直接hit)，新=常规重击(al68 hit68)。
  rows = checkHeaders('菈乌玛', 'charged', ['重击化为灵使', '重击常规重击']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify(['—', frameText(68)]), '菈乌玛两重击命中应为 化为灵使— / 常规重击68帧：' + rows['首次发射/击中'].join('|'));
  assert(Object.keys(rows).some((x) => /灵使形态 开始延时/.test(x)), '菈乌玛重击上表应仍显示灵使形态效果行');
  assert(JSON.stringify(rows[Object.keys(rows).find((x) => /灵使形态 开始延时/.test(x))]) === JSON.stringify([frameText(49), '—']), '灵使形态应只在旧化为灵使列@49');

  // 布伦妮：旧E al59保持，新特殊E al82单列，无额外自动英文/状态小字。
  rows = checkHeaders('布伦妮', 'skill', ['E技能', '特殊E技能（咚锵锵·裁魔之惩）']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(26), frameText(30)]), '布伦妮 E/特殊E命中应为26/30帧：' + rows['首次发射/击中'].join('|'));
  assert(JSON.stringify(rows['技能冷却开始延时']) === JSON.stringify([frameText(25), '—']), '特殊E convert不新设普通E CD，al82应显示—');
  assert(JSON.stringify(rows['技能冷却时间']) === JSON.stringify([frameText(900), '—']), '普通E固定单值应只在“技能冷却时间”保持900帧，特殊E—');
  assert(!rows['技能冷却时间（最小）'] && !rows['技能冷却时间（最大）'], '布伦妮固定单值不得出现最小/最大行');
  assert(JSON.stringify(rows['元素微粒获取']) === JSON.stringify([frameText(126), '—']), '布伦妮特殊E自身无粒子，al82应—（不得继承旧模板）');

  // 哥伦比娅：旧重击在主名保持，新增月露重击 al124 单列且不混入旧E的引力涟漪效果。
  rows = checkHeaders('哥伦比娅', 'charged', ['重击', '月露重击']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(72), frameText(62)]), '哥伦比娅 普通重击/月露重击命中应为72/62帧：' + rows['首次发射/击中'].join('|'));
  assert(Object.keys(rows).every((x) => !/引力涟漪/.test(x)), '月露重击不应误挂普通E的引力涟漪');

  // 法尔伽：普通E/重击保持；四风特殊E与两种实测起手苍噬各单列，形态小字逐字显示。
  rows = checkHeaders('法尔伽', 'skill', ['E技能', '特殊E技能（四风将起）']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(40), frameText(34)]), '法尔伽 普通E/四风特殊E命中应为40/34帧：' + rows['首次发射/击中'].join('|'));
  rows = checkHeaders('法尔伽', 'charged', ['重击', '苍噬技能态起手（前摇14帧）', '苍噬普通攻击态起手（无前摇）']);
  assert(JSON.stringify(rows['首次发射/击中']) === JSON.stringify([frameText(41), frameText(40), frameText(40)]), '法尔伽 普通重击/两苍噬命中应为41/40/40帧：' + rows['首次发射/击中'].join('|'));
  return '六角色新旧列并存；批准的中文主名/小字逐字可见；菲米尼粒子129/137与事件数1正确，其余新行粒子不继承模板';
});

check('真实数据：普通/重击隐藏冷却与资源粒子；E/Q 的末次/总次数行独立且资源可见', () => {
  const a = makeFresh('玛薇卡', '玛薇卡-时序-资源');
  const d = refOf(a);
  d.open = true; d.dispatch('toggle');
  let cur = d;
  let sawResource = false;
  for (const cat of ['normal', 'charged', 'skill', 'burst']) {
    cur = clickChip(a, cat);
    const labels = cur.querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
    assert(labels.includes('首次发射/击中'), `${cat} 缺少首次命中行`);
    if (cat === 'normal' || cat === 'charged') {
      for (const bad of ['元素能量消耗', '元素微粒获取', '技能冷却']) {
        assert(!labels.some((x) => x.startsWith(bad)), `${cat} 不应显示 ${bad}`);
      }
      assert(!labels.some((x) => /^夜魂值(消耗|获取)$/.test(x)), `${cat} 不应显示特殊资源行`);
    } else {
      if (labels.some((x) => /消耗$/.test(x) && !/元素能量消耗$/.test(x))) sawResource = true;
      for (const base of ['元素能量消耗', '元素微粒获取']) {
        for (const suffix of ['', '（末次）', '（总次数）']) {
          assert(labels.includes(base + suffix), `${cat} 缺少独立行：${base + suffix}`);
        }
      }
      const hasCdMin = labels.includes('技能冷却时间（最小）');
      const hasCdMax = labels.includes('技能冷却时间（最大）');
      assert(labels.includes('技能冷却开始延时'), `${cat} 缺少“技能冷却开始延时”行`);
      assert.equal(hasCdMin, hasCdMax, `${cat} 最小/最大必须成对出现`);
      assert(labels.includes('技能冷却时间') || (hasCdMin && hasCdMax), `${cat} 缺少单值“技能冷却时间”或多值最小/最大行`);
      assert(!labels.includes('冷却起算') && !labels.includes('冷却时间'), `${cat} 不得出现擅自改版的新标签`);
      const energyTimes = labels.filter((x) => /^(元素微粒获取|.*消耗|.*获取)（末次）$/.test(x));
      assert(energyTimes.length >= 1, `${cat} 没有补全的末次行`);
    }
  }
  assert(sawResource, '玛薇卡应有已提取的特殊资源行');
  return '普通/重击只留命中与效果；E/Q 有资源/微粒的独立末次/总次数行';
});

check('v0.38 冷却展示恢复原约定：单值只有“技能冷却时间”，仅多值列出现最小/最大；Tartaglia/Flins/Freminet/重击隐藏', () => {
  const frameText = (f) => expectedTimingTimeText(f);
  const rowMap = (upper) => Object.fromEntries(upper.querySelectorAll('tbody tr').map((tr) => [
    visibleText(tr.querySelector('th.tref-rowhead')),
    tr.querySelectorAll('td.tref-val').map((td) => visibleText(td)),
  ]));
  // 纯视图模型：只读本列 cooldownSpec；旧 cooldown/cooldownRange/rawCooldown 的 480/498 等错数一律不展示。
  const single = {
    category: 'skill', label: 'E技能', hit: null, effects: [],
    rawCooldown: { start: 11, duration: 480 }, rawCooldowns: [{ start: 11, duration: 480 }],
    cooldown: { start: 11, duration: 480 }, cooldownRange: { minDuration: 60, maxDuration: 480 },
    cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 14 }, duration: { kind: 'fixed', frame: 60 }, notes: [{ kind: 'condition', text: '长文notes不得显示' }], source: 'test' },
  };
  const vmRows = g('actionTimingUpperRows')([single], 'skill');
  const vmBy = Object.fromEntries(vmRows.map((r) => [r.label, r]));
  assert(JSON.stringify(vmRows.map((r) => r.label).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时', '技能冷却时间']), '固定单值只应有开始延时+冷却时间两行：' + vmRows.map((r) => r.label).join('|'));
  assert(vmRows.filter((r) => r.key.startsWith('cooldown:')).every((r) => r.kind === 'time'), '冷却恢复旧 kind=time（纯数字/null），不再是html');
  assert(JSON.stringify(vmBy['技能冷却开始延时'].values) === JSON.stringify([14]), '固定起算取 spec.start.frame=14');
  assert(JSON.stringify(vmBy['技能冷却时间'].values) === JSON.stringify([60]), '固定单值只取 spec.duration.frame=60，不读 raw480/旧范围');
  assert(!vmBy['技能冷却时间（最小）'] && !vmBy['技能冷却时间（最大）'], '固定单值绝不出现最小/最大');
  assert(JSON.stringify(vmRows).includes('长文notes不得显示') === false, 'notes 不得进入视图模型');

  // 条件多值：finite options 排序去重→180/600；none 列—；全表只有多值+无值，不新增全—的时间行。
  const cond = {
    category: 'skill', label: 'E技能', hit: null, effects: [],
    cooldownSpec: { mode: 'conditional', start: { kind: 'frame', frame: 35 }, duration: { kind: 'options', options: [{ when: '常态', frame: 600 }, { when: '潜猎', frame: 180 }] }, notes: [], source: 'test' },
  };
  const condRows = g('actionTimingUpperRows')([cond, { category: 'skill', label: 'E技能', hit: null, effects: [], cooldownSpec: { mode: 'none', start: { kind: 'none' }, duration: { kind: 'none', text: '共享' }, notes: [], source: 'test' } }], 'skill');
  const condBy = Object.fromEntries(condRows.map((r) => [r.label, r]));
  assert(JSON.stringify(condRows.map((r) => r.label).slice(-3)) === JSON.stringify(['技能冷却开始延时', '技能冷却时间（最小）', '技能冷却时间（最大）']), '多值列只加最小/最大，不新增全—时间空行：' + condRows.map((r) => r.label).join('|'));
  assert(JSON.stringify(condBy['技能冷却开始延时'].values) === JSON.stringify([35, null]), '条件列固定起算35，none列—');
  assert(JSON.stringify(condBy['技能冷却时间（最小）'].values) === JSON.stringify([180, null]), '条件多值最小取排序后180');
  assert(JSON.stringify(condBy['技能冷却时间（最大）'].values) === JSON.stringify([600, null]), '条件多值最大取排序后600');
  assert(!condBy['技能冷却时间'], '全表没有单值列时不得有“技能冷却时间”空行');

  // 动态：min/maxFrame + autoFrame计入最大；dynamic/event 开始行唯一改（最小）并显示显式 minFrame（0 不能丢）；不显示事件文字/notes。
  const dyn = {
    category: 'skill', label: 'E技能', hit: null, effects: [],
    cooldownSpec: { mode: 'dynamic', start: { kind: 'event', label: '退出近战姿态时', probeFrame: 11, minFrame: 0 }, duration: { kind: 'dynamic', minFrame: 360, maxFrame: 2160, autoFrame: 2700, rangeText: '长文范围不得显示', autoText: '长文耗尽不得显示' }, notes: [{ kind: 'source', text: '来源notes不得显示' }], source: 'test' },
  };
  const dRows = g('actionTimingUpperRows')([dyn], 'skill');
  const dBy = Object.fromEntries(dRows.map((r) => [r.label, r]));
  assert(JSON.stringify(dRows.map((r) => r.label).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时（最小）', '技能冷却时间（最小）', '技能冷却时间（最大）']), 'dynamic/event 表开始行唯一改（最小）：' + dRows.map((r) => r.label).join('|'));
  assert(JSON.stringify(dBy['技能冷却开始延时（最小）'].values) === JSON.stringify([0]), 'dynamic/event 开始显示显式 minFrame=0，不能当空值/不能显示 probe11 或事件文字');
  assert(!dBy['技能冷却开始延时'], '（最小）行不得与基本开始行同时出现');
  assert(JSON.stringify(dBy['技能冷却时间（最小）'].values) === JSON.stringify([360]), '动态最小取360');
  assert(JSON.stringify(dBy['技能冷却时间（最大）'].values) === JSON.stringify([2700]), '动态最大必须计入autoFrame=2700');
  assert(JSON.stringify(dRows).includes('退出近战姿态时') === false && JSON.stringify(dRows).includes('长文') === false && JSON.stringify(dRows).includes('来源notes') === false, '事件/长文/notes都不得进入视图模型');
  const dynLowAuto = { ...dyn, cooldownSpec: { ...dyn.cooldownSpec, duration: { ...dyn.cooldownSpec.duration, autoFrame: 30 } } };
  const dLowRows = g('actionTimingUpperRows')([dynLowAuto], 'skill');
  const dLowBy = Object.fromEntries(dLowRows.map((r) => [r.label, r]));
  assert(JSON.stringify(dLowBy['技能冷却时间（最小）'].values) === JSON.stringify([360]) && JSON.stringify(dLowBy['技能冷却时间（最大）'].values) === JSON.stringify([2160]),
    'autoFrame只能参与最大值，不能把动态下界拉到30或降低上界');
  // 混合表：dynamic/event + 固定帧；开始行唯一（最小）标签，动态列取 minFrame，固定列原值14保留；冷却时间单值/最小/最大位置不变。
  const fixedMixed = { category: 'skill', label: 'E技能', hit: null, effects: [], cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 14 }, duration: { kind: 'fixed', frame: 360 }, notes: [], source: 'test' } };
  const dynMixed = { ...dyn, cooldownSpec: { ...dyn.cooldownSpec, start: { ...dyn.cooldownSpec.start, minFrame: 7 } } };
  const mRows = g('actionTimingUpperRows')([dynMixed, fixedMixed], 'skill');
  const mBy = Object.fromEntries(mRows.map((r) => [r.label, r]));
  assert(JSON.stringify(mRows.map((r) => r.label).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时（最小）', '技能冷却时间', '技能冷却时间（最小）', '技能冷却时间（最大）']), '混合表仅一条（最小）开始行+原冷却行集合：' + mRows.map((r) => r.label).join('|'));
  assert(JSON.stringify(mBy['技能冷却开始延时（最小）'].values) === JSON.stringify([7, 14]), '混合表开始值应为动态minFrame7与固定帧原值14');
  assert(!mBy['技能冷却开始延时'], '混合表不得同时渲染基本开始行');
  assert(JSON.stringify(mBy['技能冷却时间'].values) === JSON.stringify([null, 360]) && JSON.stringify(mBy['技能冷却时间（最小）'].values) === JSON.stringify([360, null]) && JSON.stringify(mBy['技能冷却时间（最大）'].values) === JSON.stringify([2700, null]), '混合表冷却时间各列位置和值必须原样');
  // 固定冷却时长 + 事件起算（14条 fixed/event 同类）：不是dynamic，保持基本标签与—，不得扩域。
  const fixedEvent = { category: 'skill', label: 'E技能', hit: null, effects: [], cooldownSpec: { mode: 'fixed', start: { kind: 'event', label: '退出近战姿态时', probeFrame: 11 }, duration: { kind: 'fixed', frame: 360 }, notes: [], source: 'test' } };
  const feRows = g('actionTimingUpperRows')([fixedEvent], 'skill');
  const feBy = Object.fromEntries(feRows.map((r) => [r.label, r]));
  assert(JSON.stringify(feRows.map((r) => r.label).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时', '技能冷却时间']), 'fixed/event 仍用基本标签，不得改（最小）');
  assert(JSON.stringify(feBy['技能冷却开始延时'].values) === JSON.stringify([null]), 'fixed/event 开始延时必须仍为—，不得显示probe11/事件文字');

  const data = g('ACTION_TIMING_DATA');
  // 达达利亚 E：进入退场锁定=无正式CD（—），退出 dynamic/event 开始=minFrame0；冷却最小360/最大2700(45s)。重击与两种瞄准均保留。
  const tartaAct = makeFresh('达达利亚', '达达利亚-v038CD');
  let d = refOf(tartaAct);
  d.open = true; d.dispatch('toggle');
  let cur = clickChip(tartaAct, 'skill');
  let upper = cur.querySelector('[data-tref-table="upper"]');
  assert(JSON.stringify(upper.querySelectorAll('thead th').map((x) => visibleText(x))) === JSON.stringify(['数据项', 'E技能', 'E技能近战状态']), '达达利亚 E 表头应保留常态/近战两列');
  let rows = rowMap(upper);
  assert(JSON.stringify(Object.keys(rows).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时（最小）', '技能冷却时间（最小）', '技能冷却时间（最大）']), '达达利亚E只有（最小）开始行+最小+最大（无单值不加时间空行）：' + Object.keys(rows).filter((k) => k.startsWith('技能冷却')).join('|'));
  assert(JSON.stringify(rows['技能冷却开始延时（最小）']) === JSON.stringify(['—', frameText(0)]), '达达利亚开始行应为— | 0.00秒（0帧）：动态退出minFrame0，进入lockout仍—');
  assert(!rows['技能冷却开始延时'], '达达利亚不得同时出现基本开始行');
  assert(JSON.stringify(rows['技能冷却时间（最小）']) === JSON.stringify(['—', frameText(360)]), '进入列冷却—，退出列最小6.00s/360f');
  assert(JSON.stringify(rows['技能冷却时间（最大）']) === JSON.stringify(['—', frameText(2700)]), '进入列冷却—，退出列最大45.00s/2700f（autoFrame）');
  assert(!rows['技能冷却时间'], '达达利亚E不得出现单值“技能冷却时间”行');
  const tartaText = visibleText(upper);
  for (const bad of ['冷却起算', '冷却时间\n', 'tref-cd-note', 'data-cd-note', '待核实', '退出近战姿态时', '游戏机制外推', '1.00 秒（60 帧）', '8.00 秒（480 帧）', '2.00 秒（120 帧）', '34.00 秒（2040 帧）']) {
    assert(!tartaText.includes(bad), '达达利亚E不应显示新标签/notes/旧raw错数/事件文字：' + bad);
  }
  assert(!upper.innerHTML.includes('tref-cd-') && !upper.innerHTML.includes('data-cd-note'), '不得有旧改版notes/cd包装DOM');
  cur = clickChip(tartaAct, 'charged');
  upper = cur.querySelector('[data-tref-table="upper"]');
  const tartaCharged = data.chars['达达利亚'].actions.filter((a) => a.category === 'charged');
  const tartaHeaders = upper.querySelectorAll('thead th').map((x) => visibleText(x));
  assert(JSON.stringify(tartaHeaders) === JSON.stringify(['数据项', ...tartaCharged.map((a) => a.label + a.conditions.join('；'))]),
    '达达利亚重击与瞄准表头应与真实数据一致：' + tartaHeaders.join('|'));
  assert(tartaHeaders.some((x) => x.startsWith('重击')) && tartaHeaders.some((x) => x.startsWith('瞄准（无蓄力）')) && tartaHeaders.some((x) => x.startsWith('瞄准（一段）')),
    '达达利亚必须同时保留重击与瞄准（无蓄力/一段），不可误删其一：' + tartaHeaders.join('|'));
  const tartaChargedRows = rowMap(upper);
  assert(!Object.keys(tartaChargedRows).some((k) => k.startsWith('技能冷却')), '达达利亚重击与瞄准所在表不应显示技能冷却');
  assert(tartaChargedRows['首次发射/击中'][tartaHeaders.indexOf('重击') - 1] === frameText(14), '达达利亚重击首次命中14帧应正常显示');
  assert(tartaChargedRows['首次发射/击中'][tartaHeaders.indexOf('瞄准（无蓄力）') - 1] === frameText(15), '达达利亚瞄准（无蓄力）首次值15帧应正常显示');
  assert(tartaChargedRows['首次发射/击中'][tartaHeaders.indexOf('瞄准（一段）') - 1] === frameText(86), '达达利亚瞄准（一段）首次值86帧应正常显示');

  // 菲林斯 E：普通16.00s(960f)/北国枪阵6.00s(360f) 各自单值；不存在最小/最大，也不显示raw498。
  const flinsAct = makeFresh('菲林斯', '菲林斯-v038CD');
  d = refOf(flinsAct); d.open = true; d.dispatch('toggle');
  cur = clickChip(flinsAct, 'skill');
  upper = cur.querySelector('[data-tref-table="upper"]');
  assert(JSON.stringify(upper.querySelectorAll('thead th').map((x) => visibleText(x))) === JSON.stringify(['数据项', 'E技能', 'E技能幽焰显迹']), '菲林斯 E 表头应为E技能/幽焰显迹两列');
  rows = rowMap(upper);
  assert(JSON.stringify(Object.keys(rows).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时', '技能冷却时间']), '菲林斯固定单值只应有开始延时+冷却时间');
  assert(JSON.stringify(rows['技能冷却开始延时']) === JSON.stringify([frameText(19), frameText(0)]), '菲林斯 E 开始延时应为19/0：' + rows['技能冷却开始延时'].join('|'));
  assert(JSON.stringify(rows['技能冷却时间']) === JSON.stringify([frameText(960), frameText(360)]), '菲林斯 E 两列单值应为16.00s/960f与6.00s/360f');
  assert(!visibleText(upper).includes('8.30 秒') && !visibleText(upper).includes('498 帧') && !/最小|最大/.test(visibleText(upper).split('数据项').slice(1).join('数据项')), '菲林斯不得把raw498/最小最大展示出来');

  // 菲米尼 E：入口条件替代180/600→最小3.00s/180f、最大10.00s/600f；另两列无正式CD为—，且无单值“冷却时间”空行。
  const frenAct = makeFresh('菲米尼', '菲米尼-v038CD');
  d = refOf(frenAct); d.open = true; d.dispatch('toggle');
  cur = clickChip(frenAct, 'skill');
  upper = cur.querySelector('[data-tref-table="upper"]');
  rows = rowMap(upper);
  assert(JSON.stringify(Object.keys(rows).filter((k) => k.startsWith('技能冷却'))) === JSON.stringify(['技能冷却开始延时', '技能冷却时间（最小）', '技能冷却时间（最大）']), '菲米尼只有开始延时+最小+最大，不新增全—时间空行');
  assert(JSON.stringify(rows['技能冷却开始延时']) === JSON.stringify([frameText(35), '—', '—']), '菲米尼 E 只有入口列有冷却开始35帧');
  assert(JSON.stringify(rows['技能冷却时间（最小）']) === JSON.stringify([frameText(180), '—', '—']), '菲米尼 E 条件替代最小应为180帧');
  assert(JSON.stringify(rows['技能冷却时间（最大）']) === JSON.stringify([frameText(600), '—', '—']), '菲米尼 E 条件替代最大应为600帧');
  assert(!/\[条件\]|\[来源\]|待核实|共享当前/.test(visibleText(upper)), '菲米尼不得显示notes/条件/来源/共享文案');

  // 隐藏冷却的重击：玛拉妮360/360、伊法450/450 只存审计字段，重击与下落表没有冷却行。
  for (const [name, tlIndex, dur] of [['玛拉妮', 759, 360], ['伊法', 1343, 450]]) {
    const rawAct = data.chars[name].actions.find((a) => a.tlIndex === tlIndex);
    assert(rawAct && rawAct.rawCooldowns.length === 2 && rawAct.cooldownSpec.mode === 'none' && rawAct.rawCooldown.duration === dur, name + ' 重击多raw只存审计并用none显式定性');
    assert(!Object.prototype.hasOwnProperty.call(rawAct, 'cooldownRange'), name + ' 不应再有旧范围字段');
    const oneAct = makeFresh(name, name + '-v038CD-重击隐藏');
    const oneRef = refOf(oneAct); oneRef.open = true; oneRef.dispatch('toggle');
    const chargedView = clickChip(oneAct, 'charged');
    const allLabels = chargedView.querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
    assert(!allLabels.some((x) => x.startsWith('技能冷却')), name + ' 重击表不应显示技能冷却行（即使原始有两条记录）');
  }
  return 'Tartaglia 开始—/0f、min360/max2700；Flins 960/360单值；Freminet min180 max600；重击隐藏；旧raw错数/notes/事件文字全无';
});
check('真实数据：下表按可见性过滤（普攻默认三类、异常补后续/换人、非弓无瞄准、真实腾空窗口）', () => {
  const data = g('ACTION_TIMING_DATA');
  const hu = data.chars['胡桃'].actions;
  const huN1 = hu.find((x) => x.a === 'attack' && x.normalIndex === 1);
  const huLower = g('actionTimingLowerRows')([huN1]);
  assert(JSON.stringify(huLower.map((r) => r.label)) === JSON.stringify(['后接普通攻击', '后接重击', '后接移动']),
    '普通普攻默认只显示后接攻击/重击/移动：' + huLower.map((r) => r.label).join(','));
  assert(huLower.find((r) => r.key === 'to:walk').values[0] === huN1.transitions.walk, '后接移动值不是 transitions.walk');
  assert(!huLower.some((r) => r.key === 'to:swap'), '默认普攻不应显示换人');
  assert(!huLower.some((r) => r.key === 'to:aim' || r.key === 'to:low_plunge' || r.key === 'to:high_plunge'), '默认普攻不应显示瞄准/下落');

  const upperRows = g('actionTimingUpperRows')([huN1], 'normal');
  assert(!upperRows.some((r) => /元素能量消耗|元素微粒获取|技能冷却|夜魂值/.test(r.label)), '普通攻击上表不应有资源/粒子/冷却行');
  assert(upperRows.some((r) => r.key === 'hit'), '普通攻击上表仍应有首次命中');
  const huCharge = hu.find((x) => x.a === 'charge');
  const chargedRows = g('actionTimingUpperRows')([huCharge], 'charged');
  assert(!chargedRows.some((r) => /元素能量消耗|元素微粒获取|技能冷却|夜魂值/.test(r.label)), '重击上表不应有资源/粒子/冷却行');
  // 视图模型优先使用 display；资源/粒子过滤后为空不显示；冷却只读 cooldownSpec，不读 display/raw 旧字段。
  const filteredRows = g('actionTimingUpperRows')([{
    category: 'skill', label: 'E技能', hit: 1, effects: [],
    energyConsume: { first: 2, last: 3, count: 4 }, particleGain: { first: 4, last: 5, count: 6 },
    cooldownSpec: { mode: 'fixed', start: { kind: 'frame', frame: 5 }, duration: { kind: 'fixed', frame: 600 }, notes: [], source: 'raw' },
    display: { energyConsume: null, particleGain: null, resourceConsume: [], resourceGain: [] },
  }], 'skill');
  assert(filteredRows.every((r) => !r.label.startsWith('元素能量消耗') || r.values[0] === null), '上表未优先使用 display 隐藏能量');
  assert(filteredRows.every((r) => !r.label.startsWith('元素微粒获取') || r.values[0] === null), '上表未优先使用 display 隐藏粒子');
  const cdRows = filteredRows.filter((r) => r.key.startsWith('cooldown:'));
  assert(cdRows.length === 2 && cdRows[0].label === '技能冷却开始延时' && cdRows[1].label === '技能冷却时间', '冷却应只有原约定单值两行');
  assert(cdRows[0].values[0] === 5 && cdRows[1].values[0] === 600, '冷却值应取 cooldownSpec 的5/600');

  const barbaraN4 = data.chars['芭芭拉'].actions.find((x) => x.a === 'attack' && x.normalIndex === 4);
  const anomalyLower = g('actionTimingLowerRows')([barbaraN4]);
  const anomalyKeys = anomalyLower.map((r) => r.key);
  assert(anomalyKeys.includes('to:swap') && anomalyKeys.includes('to:walk') && anomalyKeys.includes('to:dash') && anomalyKeys.includes('to:jump'),
    '异常普攻应显示实测的其他后续与换人/移动：' + anomalyKeys.join(','));
  assert(!anomalyKeys.includes('to:aim'), '非弓异常普攻也不应显示瞄准');
  assert(anomalyLower.find((r) => r.key === 'to:swap').values[0] === barbaraN4.visibleTransitions.swap, '后接换人值不是 visibleTransitions.swap');

  const chascaQ = data.chars['恰斯卡'].actions.find((x) => x.a === 'burst' && x.animationLength === 114);
  const chascaRows = g('actionTimingLowerRows')([chascaQ]);
  assert(chascaRows.some((r) => r.key === 'to:low_plunge') && chascaRows.find((r) => r.key === 'to:low_plunge').values[0] === 102, '真实低空窗口应按 plunge_start=102 显示');
  assert(!chascaRows.some((r) => r.key === 'to:high_plunge'), '仅低空窗口不应显示高空下落');
  assert(chascaRows.some((r) => r.key === 'to:aim'), '弓系恰斯卡在后接可行时应显示瞄准');
  const mavuikaQ = data.chars['玛薇卡'].actions.find((x) => x.a === 'burst' && x.animationLength === 141);
  const mavuikaRows = g('actionTimingLowerRows')([mavuikaQ]);
  assert(!mavuikaRows.some((r) => r.key === 'to:aim'), '非弓玛薇卡不应显示瞄准');

  const plainChar = Object.entries(data.chars).find(([, ch]) => {
    const ns = ch.actions.filter((x) => x.category === 'normal');
    return ns.length > 0 && ns.every((x) => x.cancelProfile.kind === 'normal-default');
  });
  assert(plainChar, '找不到全部为常规普攻的角色用于界面验证');
  const plainAction = makeFresh(plainChar[0], '常规普攻-' + plainChar[0] + '-时序');
  let d = refOf(plainAction);
  d.open = true; d.dispatch('toggle');
  d = clickChip(plainAction, 'normal');
  const domLowerLabels = d.querySelector('[data-tref-table="lower"]').querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
  const plainHasCharge = plainChar[1].actions.some((x) => x.category === 'normal' && x.transitionsVisible.charge);
  const expectedPlainLabels = plainHasCharge ? ['后接普通攻击', '后接重击', '后接移动'] : ['后接普通攻击', '后接移动'];
  assert(JSON.stringify(domLowerLabels) === JSON.stringify(expectedPlainLabels), '常规普攻真实下表行不符：' + domLowerLabels.join(','));

  // 全部脚注逐字核对：保留时间起算/基准/效果/口径小字四段，旧两段后接长文只换成用户新短句。
  const huAction = makeFresh('胡桃', '胡桃-时序-脚注');
  d = refOf(huAction);
  d.open = true; d.dispatch('toggle');
  const foot = d.querySelectorAll('.tref-footnote div').map((x) => visibleText(x));
  assert(JSON.stringify(foot) === JSON.stringify(TIMING_FOOTNOTES), 'DOM 脚注应与五段逐字期望一致：' + foot.join('｜'));
  const allText = visibleText(d);
  assert(!allText.includes('基准：C0、天赋 10'), '旧基准脚注仍存在');
  assert(!allText.includes('后接行只列该动作确有可行取消或实测的后续'), '旧后接长脚注一仍存在');
  assert(!allText.includes('后接移动/换人表示最早可开始移动/换人的帧'), '旧后接长脚注二仍存在');
  assert(!allText.includes('非弓不显示后接瞄准'), '旧瞄准长脚注仍存在');
  assert(allText.includes('首次发射/击中行对应的时间，对投射物来说是最小发射延时，其他情况指最小击中出伤延时，实际发射/击中延时受按键时长和帧率影响。后接某种动作的行所对应的时间，表示的是最早可执行该种动作的时间。'), '新的最小延时原文/后接说明未逐字出现');
  assert(!allText.includes('首次发射/击中行对应的时间，对投射物来说是发射时间，其他情况指击中出伤的时间。'), '旧“发射时间/击中出伤时间”脚注仍存在');
  return '默认普攻/异常普攻/真实下落窗口 + 五段逐字脚注（旧句已替换为最小延时原文）';
});

check('真实数据回归：后接目标按实际动作白名单；无重击弓手隐藏重击但保留已实现瞄准，非弓隐藏瞄准；莉奈娅Aim未实现全隐藏', () => {
  const data = g('ACTION_TIMING_DATA');
  const noChargeBows = ['宵宫', '甘雨', '温迪'];
  for (const name of noChargeBows) {
    const list = data.chars[name].actions;
    assert(list.length > 0, name + ' 应有时序数据');
    assert(list.some((a) => a.transitions.charge !== null), name + ' 应有 raw to_charge 占位/取消帧用于防回归');
    for (const a of list) {
      assert(a.transitionsVisible.charge === false, `${name}/${a.id}: 没有重击变体却可见后接重击`);
      assert(a.visibleTransitions.charge === null, `${name}/${a.id}: 隐藏的后接重击仍带数值`);
    }
    assert(list.some((a) => a.transitionsVisible.aim === true), name + ' 是弓手，应保留后接瞄准');
  }
  for (const name of ['神里绫华', '重云', '玛薇卡']) {
    const list = data.chars[name].actions;
    assert(list.length > 0, name + ' 应有时序数据');
    for (const a of list) {
      assert(a.transitionsVisible.aim === false, `${name}/${a.id}: 非弓不应显示后接瞄准`);
    }
  }
  for (const name of ['重云', '优菈', '迪卢克', '嘉明']) {
    const list = data.chars[name].actions;
    assert(list.some((a) => a.transitions.charge !== null), name + ' 应有 raw to_charge 用于防回归');
    assert(list.every((a) => a.transitionsVisible.charge === false), name + ': 非弓无重击数据也应隐藏后接重击');
  }
  assert(data.chars['胡桃'].actions.some((a) => a.transitionsVisible.charge === true), '有重击变体的角色不应被误删后接重击');
  // v4.3：莉奈娅虽为弓，但 gcsim Aimed() 未实现；raw to_aim 仍为每个动作的动画帧占位，
  // 不能当真实可用目标。Q/冲刺/跳跃与三阶段E 全部隐藏后接瞄准且值整项为 null；普通重击同样隐藏。
  const linnea = data.chars['莉奈娅'].actions;
  assert(JSON.stringify(linnea.map((a) => a.a)) === JSON.stringify(['burst', 'dash', 'jump', 'skill', 'skill', 'skill']), '莉奈娅应按Q/冲刺/跳跃/三阶段E提供6列');
  for (const a of linnea) {
    assert(a.transitions.aim !== null, `莉奈娅/${a.label}: raw to_aim 占位仍应保留供审计`);
    assert(a.transitionsVisible.aim === false, `莉奈娅/${a.label}: Aim未实现，不应显示后接瞄准`);
    assert(a.visibleTransitions.aim === null, `莉奈娅/${a.label}: 隐藏的后接瞄准仍带值`);
    assert(a.transitionsVisible.charge === false && a.visibleTransitions.charge === null, `莉奈娅/${a.label}: 无重击变体不应显示后接重击`);
  }
  assert(JSON.stringify(linnea.filter((a) => ['burst', 'dash', 'jump'].includes(a.a)).map((a) => a.label)) === JSON.stringify(['Q技能', '冲刺', '跳跃']), '莉奈娅Q/冲刺/跳跃三行应存在并逐一核对Aim隐藏');
  const linneaE = linnea.filter((a) => a.a === 'skill');
  assert(linneaE.length === 3 && linneaE.every((a) => a.transitionsVisible.aim === false), '莉奈娅三阶段E同样不得显示Aim');

  // 真实 DOM：宵宫的“重击与下落攻击”只有瞄准/蓄力瞄准变体，不应出现“后接重击”。
  const yoi = data.chars['宵宫'];
  const yoiAim = yoi.actions.find((a) => a.a === 'aim' && a.paramText === 'hold=1');
  assert(yoiAim, '宵宫应有一段瞄准/蓄力瞄准变体');
  const yoiAct = makeFresh('宵宫', '宵宫-时序-无重击');
  let d = refOf(yoiAct);
  d.open = true; d.dispatch('toggle');
  d = clickChip(yoiAct, 'charged');
  const table = d.querySelector('[data-tref-table="lower"]');
  assert(table, '宵宫重击与下落分类应显示后接取消延时表');
  const labels = table.querySelectorAll('tbody tr th.tref-rowhead').map((x) => visibleText(x));
  assert(!labels.some((x) => x.includes('后接重击')), '宵宫无重击变体，界面仍显示后接重击：' + labels.join(','));
  assert(labels.includes('后接瞄准射击'), '宵宫有瞄准/蓄力瞄准，界面却删掉了后接瞄准：' + labels.join(','));
  return '宵宫/甘雨/温迪保留瞄准；莉奈娅6行全隐藏Aim/重击；非弓隐藏瞄准';
});

check('真实数据：胡桃 E 的零伤害标记不作为首次命中，甘雨无蓄力/一段/二段取最小发射帧', () => {
  const data = g('ACTION_TIMING_DATA');
  const hutao = data.chars['胡桃'];
  const e = hutao.actions.find((x) => x.category === 'skill' && x.a === 'skill' && !x.paramText);
  assert(e, '找不到胡桃点按 E');
  assert(e.hit === null, '胡桃 E 的零伤害标记被误作首次命中：' + e.hit);
  const ganyu = data.chars['甘雨'];
  const aimCharged = ganyu.actions.find((x) => x.a === 'aim' && x.label === '瞄准（一段）' && x.hit !== null);
  assert(aimCharged, '找不到甘雨瞄准（一段）的命中数据');
  assert(aimCharged.hit === 74, '甘雨一段蓄力应取发射帧 74，实际 ' + aimCharged.hit);
  const aimUncharged = ganyu.actions.find((x) => x.a === 'aim' && x.label === '瞄准（无蓄力）');
  assert(aimUncharged && aimUncharged.hit === 15 && aimUncharged.params.hold === 0, '甘雨瞄准（无蓄力）应来自 raw hold=0 且首次值15帧');
  const aimSecond = ganyu.actions.find((x) => x.a === 'aim' && x.label === '瞄准（二段）');
  assert(aimSecond && aimSecond.hit === 103 && aimSecond.params.hold === 2, '甘雨瞄准（二段）应仍保留首次值103帧');
  const a = makeFresh('甘雨', '甘雨-时序-瞄准');
  const d = clickChip(a, 'charged');
  const headers = d.querySelector('[data-tref-table="upper"]').querySelectorAll('thead th').map((x) => visibleText(x));
  assert(headers.join('|') === '数据项|瞄准（无蓄力）|瞄准（一段）|瞄准（二段）', '甘雨重击与下落攻击表头应恰为无蓄力/一段/二段：' + headers.join('|'));
  const chargedShown = ganyu.actions.filter((x) => x.category === 'charged' && x.a !== 'walk');
  const colAt = chargedShown.findIndex((x) => x.label === '瞄准（一段）');
  assert(colAt >= 0, '瞄准（一段）列不存在');
  const idx = colAt + 1;
  const hitText = visibleText(d.querySelector('[data-tref-table="upper"] [data-tref-row="hit"]').querySelectorAll('.tref-val')[idx - 1]);
  assert(hitText === '1.24 秒（74 帧）', '甘雨一段蓄力首次发射显示错误（74f ceiling 应为1.24）：' + hitText);
  const hitCells = d.querySelector('[data-tref-table="upper"] [data-tref-row="hit"]').querySelectorAll('.tref-val').map((td) => visibleText(td));
  assert(JSON.stringify(hitCells) === JSON.stringify(['0.25 秒（15 帧）', '1.24 秒（74 帧）', '1.72 秒（103 帧）']), '甘雨无蓄力/一段/二段真实首次值不符：' + hitCells.join('|'));
  return '胡桃 E=—，甘雨瞄准（无蓄力/一段/二段）=15/74/103 帧';
});

check('回落：无 gcsim 角色只显示紧凑 E/Q 冷却小表，不显示类别按钮', () => {
  const data = g('ACTION_TIMING_DATA');
  const name = '洛恩';
  assert(data.fallback[name] && !data.chars[name], '洛恩应在回落名单');
  const a = makeFresh(name, name + '-时序-回落');
  const d = refOf(a);
  d.open = true; d.dispatch('toggle');
  assert(d.querySelectorAll('[data-act="timing-ref-cat"]').length === 0, '回落角色仍显示类别按钮');
  const tables = d.querySelectorAll('table[data-tref-table]');
  assert(tables.length === 1 && tables[0].getAttribute('data-tref-table') === 'fallback', '回落区不是唯一的紧凑冷却表');
  const headers = tables[0].querySelectorAll('thead th').map((x) => visibleText(x));
  assert(headers.join('|') === '数据项|元素战技|元素爆发', '回落表头不符：' + headers.join('|'));
  const vals = tables[0].querySelectorAll('.tref-val').map((x) => visibleText(x));
  assert(vals.length === 2 && vals.every((x) => /^\d+\.\d{2} 秒（\d+ 帧）$/.test(x)), '回落冷却格式错误：' + vals.join(' / '));
  const cd = data.fallback[name].cooldowns;
  const expectedFallback = [expectedTimingTimeText(cd.skill), expectedTimingTimeText(cd.burst)];
  assert(JSON.stringify(vals) === JSON.stringify(expectedFallback), '回落冷却应按 ceiling 显示且与帧数据一致：' + vals.join(' / ') + ' 期望 ' + expectedFallback.join(' / '));
  assert(!/hitmark|nightsoul/i.test(visibleText(d)), '回落可见文案泄漏内部键');
  return vals.join(' / ');
});

check('无数据角色：奇偶·男性只显示暂无说明，不画空表不显示 0', () => {
  const a = makeFresh('奇偶·男性', '奇偶男-时序-无数据');
  const d = refOf(a);
  assert(d.querySelectorAll('table').length === 0, '无数据角色不应画表');
  const text = visibleText(d);
  assert(text.includes('暂无可用时序/冷却数据'), '缺少无数据说明');
  assert(!text.includes('0.00 秒'), '无数据角色显示了 0 秒');
  assert(d.querySelectorAll('[data-act="timing-ref-cat"]').length === 0, '无数据角色不应有类别按钮');
  return 'ok';
});

check('当前角色：角色字段为空时只说明随实际出战角色变化，不借编辑筛选或队伍猜角色', () => {
  const a = makeFresh('', '当前角色-时序-虚拟');
  const d = refOf(a);
  const text = visibleText(d);
  assert(text.includes('随实际出战角色变化') && text.includes('具体角色'), '空角色缺少说明');
  assert(d.querySelectorAll('table').length === 0 && d.querySelectorAll('[data-act="timing-ref-cat"]').length === 0, '空角色不应显示某个角色的数据');
  g('state').ui.editingCharacter = '甘雨';
  const html2 = g('renderActionTimingReference')(a);
  assert(html2.includes('随实际出战角色变化') && !html2.includes('<table'), '改变左栏筛选后空角色被误映射');
  return 'ok';
});

check('旅行者：按当前元素显式展示 7 个参考，切换元素后参考随之改变', () => {
  g('state').ui.timeline.travelerElement = 1;
  const a = makeFresh('旅行者', '旅行者-时序-元素');
  let d = refOf(a);
  d.open = true; d.dispatch('toggle');
  const firstResolved = g('actionTimingResolveCharacter')('旅行者').resolved;
  assert(firstResolved.startsWith('旅行者（') && firstResolved !== '旅行者', '旅行者没有解析到元素条目');
  assert(visibleText(d).includes('当前参考：' + firstResolved), '未显式展示旅行者当前参考元素');
  const seen = new Set();
  for (let el = 1; el <= 7; el++) {
    g('state').ui.timeline.travelerElement = el;
    g('renderActionsPanel')();
    d = refOf(a);
    const info = g('actionTimingResolveCharacter')('旅行者');
    assert(info.kind === 'timeline' && info.entry, '旅行者元素 ' + el + ' 没有对应数据');
    seen.add(info.resolved);
    assert(visibleText(d).includes('当前参考：' + info.resolved), '元素切换后参考标签未更新：' + info.resolved);
    assert(d.querySelectorAll('table[data-tref-table="upper"]').length === 1, '旅行者元素 ' + el + ' 没有正常渲染上表');
    assert(visibleText(d).includes('“动作轴预览”的时间轴模拟设置'), '旅行者未说明元素来源');
  }
  assert(seen.size === 7, '旅行者 7 个元素未产生 7 个不同参考条目：' + [...seen].join(','));
  return [...seen].join('、');
});

check('回落/异常渲染函数自防：未知角色不抛错；单边冷却为缺失时仍留 —', () => {
  const info = g('actionTimingResolveCharacter')('不存在的角色XYZ');
  assert(info.kind === 'missing', '未知角色类型错误');
  const html = g('actionTimingFallbackHtml')('测试角色', { cooldowns: { skill: 450, burst: null } });
  assert(html.includes('7.50 秒') && html.includes('450 帧'), '单边冷却未格式化');
  assert(html.includes('tref-none') && html.includes('—'), '缺失侧没有显示 —');
  const ceilHtml = g('actionTimingFallbackHtml')('测试角色-ceil', { cooldowns: { skill: 14, burst: 95 } });
  assert(ceilHtml.includes('0.24 秒') && ceilHtml.includes('14 帧'), '回落表单边冷却未按 ceiling 显示14f=0.24：' + plainHtml(ceilHtml));
  assert(ceilHtml.includes('1.59 秒') && ceilHtml.includes('95 帧'), '回落表另一侧冷却未按 ceiling 显示95f=1.59：' + plainHtml(ceilHtml));
  return 'ok';
});

check('样式：参考区自带横向滚动、粘性首列与不换行数值，不污染全局表格规则', () => {
  const css = fs.readFileSync(root + '/src/index.html', 'utf8');
  assert(/\.tref-tablewrap\{[^}]*overflow-x:auto/.test(css), '缺少参考区横向滚动');
  assert(/\.tref-table th\.tref-rowhead[^}]*position:sticky;left:0/.test(css), '缺少粘性首列规则');
  assert(/\.tref-table td\.tref-val\{[^}]*white-space:nowrap/.test(css), '时间值可能被折成两行');
  assert(css.includes('.tref-table{border-collapse:separate'), '参考表未隔离默认折叠边框');
  return 'ok';
});

cleanupTimers();
console.log(`\n动作时序参考界面自测：通过 ${pass}，失败 ${fail}`);
if (fail) {
  console.error('失败项：\n - ' + failures.join('\n - '));
  process.exitCode = 1;
}
