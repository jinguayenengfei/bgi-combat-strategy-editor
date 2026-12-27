#!/usr/bin/env node
/* 纯数据自检：读取 data_action_timing.js，并以 data_timeline.js 的 TL_CHARS/actions 核对后接目标存在性；不依赖生成器即可运行。 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..');
const DATA_FILE = path.join(WORKSPACE, 'src/js/data_action_timing.js');
const TIMELINE_FILE = path.join(WORKSPACE, 'src/js/data_timeline.js');
const CATEGORIES = ['normal', 'charged', 'skill', 'burst', 'other'];
const FAMILIES = ['attack', 'charge', 'high_plunge', 'low_plunge', 'aim', 'skill', 'burst', 'dash', 'jump'];
const TRANSITIONS = ['attack', 'charge', 'aim', 'low_plunge', 'high_plunge', 'skill', 'burst', 'dash', 'jump', 'walk', 'swap'];
const RES_KEYS = ['fighting_spirit', 'serpents_subtlety', 'nightsoul', 'radiance', 'decoding_power', 'verdant_dew', 'jahoda_flask'];
const LINNEA_STAGE_LABELS = {
  fresh: 'E技能（起手）',
  feed1to3: '特殊E技能（投喂第1～3次）',
  ultimate: '特殊E技能（第4次·究极厉害形态）',
};

function loadData(file = DATA_FILE) {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8') + ';this.__out=ACTION_TIMING_DATA;', ctx, { timeout: 30000 });
  if (!ctx.__out) throw new Error('未找到全局 ACTION_TIMING_DATA');
  return ctx.__out;
}

function loadTimeline(file = TIMELINE_FILE) {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8') + ';this.__out={TL_CHARS,TL_ACTIONS,TL_HOLD,TL_ABILITIES,TL_META};', ctx, { timeout: 60000 });
  if (!ctx.__out || !ctx.__out.TL_CHARS || !ctx.__out.TL_ACTIONS) throw new Error('未找到 TL_CHARS/TL_ACTIONS');
  return ctx.__out;
}

function isInt(v) { return typeof v === 'number' && Number.isInteger(v); }
function isTime(v) { return isInt(v) && v >= 0; }
function summaryProblem(s) {
  if (!s || typeof s !== 'object') return '不是对象';
  if (!isTime(s.first) || !isTime(s.last) || !isInt(s.count)) return 'first/last/count 类型错误';
  if (s.count < 1 || s.first > s.last) return 'count/first/last 关系错误';
  return '';
}

// v0.41 末次 hitmark：独立于生成器，从 TL_ACTIONS/TL_HOLD/TL_META 重新推导资格与最大有效 snapshot。
function lastHitTierNo(paramText) {
  const m = /^hold=(\d+)$/.exec(String(paramText || ''));
  return m ? Number(m[1]) : null;
}
function lastHitMaxTier(tlHold, name, family) {
  let best = '';
  let bestNo = -1;
  for (const tier of (((tlHold || {})[name] || {})[family] || [])) {
    const no = lastHitTierNo(tier && tier.p);
    if (no !== null && no > bestNo) { bestNo = no; best = tier.p; }
  }
  return best;
}
function buildLastHitSkillModels(tl) {
  const map = new Map();
  const rows = (((tl.TL_META || {}).stats || {}).hold || {}).tiersDetail;
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (row && row.a === 'skill' && !map.has(row.c)) map.set(row.c, String(row.model || ''));
  }
  return map;
}
function lastHitEligibleOf(tl, skillModels, name, a) {
  if (a.a === 'charge') return true;
  if (a.paramText === '') return false;
  if (a.a === 'aim') return a.paramText === lastHitMaxTier(tl.TL_HOLD, name, 'aim');
  if (a.a === 'skill') {
    return skillModels.get(name) !== 'duration' && a.paramText === lastHitMaxTier(tl.TL_HOLD, name, 'skill');
  }
  return false;
}
function lastHitExpected(tl, skillModels, name, a, t) {
  if (!lastHitEligibleOf(tl, skillModels, name, a)) return null;
  let last = null;
  for (const h of ((t && t.hm) || [])) {
    const snap = Number(h[0]);
    const dmg = Number(h[1]);
    if (!Number.isFinite(snap) || !Number.isFinite(dmg) || snap < 0 || dmg < 0) continue;
    if (String(tl.TL_ABILITIES[Number(h[2])] || '').includes('(0 dmg)')) continue;
    if (last === null || snap > last) last = snap;
  }
  if (last === null || a.hit === null || !(last > a.hit)) return null;
  return last;
}

const CD_MODES = new Set(['fixed', 'conditional', 'dynamic', 'lockout', 'none']);
const CD_NOTE_KINDS = new Set(['condition', 'modifier', 'source', 'unimplemented', 'lockout', 'info']);

function validateCooldownSpec(a, where, err) {
  const isDisplay = a.category === 'skill' || a.category === 'burst';
  for (const old of ['cooldown', 'cooldowns', 'cooldownRange']) {
    if (Object.prototype.hasOwnProperty.call(a, old)) err(`${where}: 旧冷却字段 ${old} 必须删除（改用 cooldownSpec + rawCooldown* 审计）`);
  }
  if (isDisplay && (!a.cooldownSpec || typeof a.cooldownSpec !== 'object')) {
    err(`${where}: ${a.category} 行必须有 cooldownSpec`);
    return;
  }
  if (a.cooldownSpec === null || a.cooldownSpec === undefined) {
    if (a.rawCooldowns.length > 1) err(`${where}: 多 raw 冷却必须有 cooldownSpec（禁止缺省聚合）`);
    return;
  }
  const spec = a.cooldownSpec;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) { err(`${where}: cooldownSpec 非对象`); return; }
  if (!CD_MODES.has(spec.mode)) err(`${where}: cooldownSpec.mode 非法 ${spec.mode}`);
  if (typeof spec.source !== 'string' || !spec.source) err(`${where}: cooldownSpec.source 应为来源说明字符串`);
  if (!Array.isArray(spec.notes)) err(`${where}: cooldownSpec.notes 应为数组`);
  else for (const [i, n] of spec.notes.entries()) {
    if (!n || typeof n !== 'object' || !CD_NOTE_KINDS.has(n.kind) || typeof n.text !== 'string' || !n.text.trim()) {
      err(`${where}: cooldownSpec.notes[${i}] 非法 ${JSON.stringify(n)}`);
    }
  }
  if (spec.lockout !== undefined) {
    const l = spec.lockout;
    if (!l || !isTime(l.startFrame) || !isInt(l.durationFrame) || l.durationFrame <= 0) err(`${where}: cooldownSpec.lockout 非法`);
  }
  const start = spec.start;
  if (!start || typeof start !== 'object') err(`${where}: cooldownSpec.start 缺失`);
  else if (start.kind === 'frame') {
    if (!isTime(start.frame)) err(`${where}: 固定起算帧非法`);
  } else if (start.kind === 'event') {
    if (typeof start.label !== 'string' || !start.label) err(`${where}: 事件起算缺少 label`);
    if (start.probeFrame !== undefined && !isTime(start.probeFrame)) err(`${where}: start.probeFrame 非法`);
    if (spec.mode === 'dynamic') {
      if (!isTime(start.minFrame)) err(`${where}: dynamic/event 开始延时必须显式给 start.minFrame（非负整数帧）`);
    } else if (start.minFrame !== undefined) {
      err(`${where}: 只有 dynamic/event 才能携带 start.minFrame（不能扩大动态开始延时范围）`);
    }
  } else if (start.kind === 'none') {
    if (start.label !== undefined && (typeof start.label !== 'string' || !start.label)) err(`${where}: 无起算 label 非法`);
  } else err(`${where}: cooldownSpec.start.kind 非法 ${start.kind}`);
  const d = spec.duration;
  if (!d || typeof d !== 'object') { err(`${where}: cooldownSpec.duration 缺失`); return; }
  const mode = spec.mode;
  if (mode === 'fixed') {
    if (d.kind !== 'fixed' || !isInt(d.frame) || d.frame <= 0) err(`${where}: fixed 必须有正整数 duration.frame`);
    if ('options' in d || 'minFrame' in d || 'maxFrame' in d) err(`${where}: fixed 不应携带 range/options`);
  } else if (mode === 'conditional') {
    if (d.kind !== 'options' || !Array.isArray(d.options) || d.options.length < 2) {
      err(`${where}: conditional 必须有至少两个 options 条件值`);
    } else {
      let numeric = 0; const whens = new Set();
      for (const [i, opt] of d.options.entries()) {
        if (!opt || typeof opt.when !== 'string' || !opt.when) err(`${where}: options[${i}].when 非法`);
        else if (whens.has(opt.when)) err(`${where}: options when 重复 ${opt.when}`);
        else whens.add(opt.when);
        if (opt.frame === null) {
          if (typeof opt.text !== 'string' || !opt.text) err(`${where}: options[${i}] frame=null 时必须给 text 待核实说明`);
        } else if (!isInt(opt.frame) || opt.frame <= 0) err(`${where}: options[${i}].frame 非法`);
        else numeric++;
      }
      if (numeric < 1) err(`${where}: options 至少要有一个确定数值`);
    }
  } else if (mode === 'dynamic') {
    if (d.kind !== 'dynamic') err(`${where}: dynamic 必须 duration.kind=dynamic`);
    if (!isInt(d.minFrame) || !isInt(d.maxFrame) || d.minFrame <= 0 || d.maxFrame <= d.minFrame) err(`${where}: dynamic minFrame/maxFrame 非法（应 0<min<max）`);
    if (typeof d.rangeText !== 'string' || !d.rangeText) err(`${where}: dynamic 缺少 rangeText`);
    if (d.autoFrame !== null && d.autoFrame !== undefined && (!isInt(d.autoFrame) || d.autoFrame <= 0)) err(`${where}: dynamic autoFrame 非法`);
    if ('frame' in d) err(`${where}: dynamic 不应携带单一静态 frame`);
  } else if (mode === 'lockout') {
    if (d.kind !== 'none') err(`${where}: lockout 不应有正式冷却 duration`);
    if (!spec.lockout || !spec.notes.some((n) => n && n.kind === 'lockout')) err(`${where}: lockout 缺 lockout 数据或退场锁定说明`);
  } else if (mode === 'none') {
    if (d.kind !== 'none') err(`${where}: mode=none 必须 duration.kind=none`);
    if (d.text !== undefined && (typeof d.text !== 'string' || !d.text)) err(`${where}: duration.text 非法`);
  }
  if (isDisplay) {
    const ev = a.cooldownEvidence;
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) err(`${where}: 缺少 cooldownEvidence 原始帧审计`);
    else {
      if (typeof ev.rawMatch !== 'string' || !ev.rawMatch) err(`${where}: cooldownEvidence.rawMatch 缺失`);
      if (!Array.isArray(ev.rawCooldowns)) err(`${where}: cooldownEvidence.rawCooldowns 非数组`);
      else {
        if (ev.rawCooldownCount !== ev.rawCooldowns.length) err(`${where}: cooldownEvidence.rawCooldownCount 与数组长度不符`);
        for (const [i, r] of ev.rawCooldowns.entries()) {
          if (!r || typeof r !== 'object' || (r.startDelay !== null && !isTime(r.startDelay)) || (r.duration !== null && !isTime(r.duration))
            || (r.modifiedDuration !== null && !isTime(r.modifiedDuration))) err(`${where}: cooldownEvidence.rawCooldowns[${i}] 非法`);
        }
      }
      if (ev.note !== undefined && (typeof ev.note !== 'string' || !ev.note)) err(`${where}: cooldownEvidence.note 非法`);
    }
  }
}

export function checkData(data, opts = {}) {
  const errors = [];
  const err = (m) => { if (errors.length < 80) errors.push(m); };
  if (!data || typeof data !== 'object') throw new Error('数据根不是对象');
  const tl = opts.timeline || loadTimeline();
  const targetFamilies = new Map();
  for (const [name, ck] of Object.entries(tl.TL_CHARS || {})) {
    const fams = new Set();
    for (const idx of (ck && ck.actions) || []) {
      const ta = tl.TL_ACTIONS[idx];
      if (ta && TRANSITIONS.includes(ta.a)) fams.add(ta.a);
    }
    // 弓手可瞄准/蓄力瞄准属于武器类能力；缺独立 aim 变体行时仍保留后接瞄准。
    if (String((ck && ck.wp) || '').toLowerCase() === 'bow') fams.add('aim');
    targetFamilies.set(name, fams);
  }
  if (!data.meta || data.meta.fps !== 60) err('meta.fps 应为 60');
  if (data.meta.labelPending !== false) err('meta.labelPending 应为 false');
  if (data.meta.labelPending === true) err('列标题仍处 pending');
  if (!data.meta.generatedAt || Number.isNaN(Date.parse(data.meta.generatedAt))) err('meta.generatedAt 非法');
  if (!data.meta.sources || typeof data.meta.sources !== 'object') err('meta.sources 缺失');
  if (!data.meta.stats || typeof data.meta.stats !== 'object') err('meta.stats 缺失');
  if (!data.resources || typeof data.resources !== 'object') err('resources 缺失');
  for (const k of RES_KEYS) {
    if (!data.resources || !data.resources[k]) err(`resources 缺少 ${k}`);
  }
  if (Object.keys(data.resources || {}).length !== RES_KEYS.length) err(`resources 应为 ${RES_KEYS.length} 种`);
  const chars = data.chars || {};
  if (Object.keys(chars).length !== 123) err(`chars 应为 123，实际 ${Object.keys(chars).length}`);
  const ids = new Set();
  const displayKeys = new Set();
  let actionCount = 0, actionWithHit = 0, actionWithCd = 0, effectRows = 0;
  let actionWithLastHit = 0;
  const lastHitSkillModels = buildLastHitSkillModels(tl);
  const lastHitActualEntries = [];
  const byCategory = {};
  const byFamily = {};
  const aimTiers = { uncharged: 0, hold1: 0, hold2: 0 };
  for (const [name, ch] of Object.entries(chars)) {
    if (!ch || typeof ch.gk !== 'string' || !ch.gk) err(`${name}: gk 缺失`);
    if (!Array.isArray(ch.actions)) { err(`${name}: actions 不是数组`); continue; }
    for (const a of ch.actions) {
      actionCount++;
      const where = `${name}/${a.id}`;
      if (typeof a.id !== 'string' || !a.id || ids.has(a.id)) err(`${where}: id 缺失或重复`);
      ids.add(a.id);
      if (!CATEGORIES.includes(a.category)) err(`${where}: category=${a.category}`);
      else byCategory[a.category] = (byCategory[a.category] || 0) + 1;
      if (!FAMILIES.includes(a.a)) err(`${where}: a=${a.a} 不应进入最终列`);
      else byFamily[a.a] = (byFamily[a.a] || 0) + 1;
      if (typeof a.label !== 'string' || !a.label) err(`${where}: label 为空`);
      else {
        if (!/[\u4e00-\u9fff]/.test(a.label)) err(`${where}: label 不含中文：${a.label}`);
        if (/[A-Za-z]{2,}/.test(a.label)) err(`${where}: label 含内部英文串：${a.label}`);
        const labelOk =
          (a.a === 'attack' && /^普攻[1-6]段$/.test(a.label)) ||
          (a.a === 'charge' && (
            ['重击', '短重击'].includes(a.label) ||
            (name === '哥伦比娅' && a.label === '月露重击') ||
            (name === '法尔伽' && a.label === '苍噬')
          )) ||
          (a.a === 'high_plunge' && a.label === '高空下落') ||
          (a.a === 'low_plunge' && a.label === '低空下落') ||
          (a.a === 'dash' && a.label === '冲刺') ||
          (a.a === 'jump' && a.label === '跳跃') ||
          (a.a === 'burst' && a.label === 'Q技能') ||
          (a.a === 'aim' && ['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）'].includes(a.label)) ||
          (a.a === 'skill' && (
            ['E技能', '点按E技能', '长按E技能（一档）', '长按E技能（二档）', '再次施放E技能'].includes(a.label) ||
            (name === '莉奈娅' && Object.values(LINNEA_STAGE_LABELS).includes(a.label)) ||
            (name === '布伦妮' && a.label === '特殊E技能（咚锵锵·裁魔之惩）') ||
            (name === '法尔伽' && a.label === '特殊E技能（四风将起）')
          ));
        if (!labelOk) err(`${where}: 主标题不在定稿命名规则：${a.label}`);
      }
      if (a.labelPending !== false) err(`${where}: labelPending 应 false/无 pending`);
      if (typeof a.a !== 'string' || !a.a) err(`${where}: 原始动作族 a 缺失`);
      if (a.a === 'walk') err(`${where}: walk 不应输出`);
      if (a.a === 'aim') {
        if (a.paramText === '') {
          aimTiers.uncharged++;
          if (a.label !== '瞄准（无蓄力）') err(`${where}: hold=0 未蓄力主标题应为瞄准（无蓄力）`);
          if (!a.params || Number(a.params.hold) !== 0) err(`${where}: 未蓄力瞄准须有 raw params.hold=0 证据，实际 ${JSON.stringify(a.params)}`);
          if (a.aimDefaultTier !== null) err(`${where}: 未蓄力瞄准不应带 hold 档别名标记 aimDefaultTier=${a.aimDefaultTier}`);
        } else if (a.paramText === 'hold=1') {
          aimTiers.hold1++;
          if (a.label !== '瞄准（一段）') err(`${where}: hold=1 主标题应为瞄准（一段）`);
          if (!a.params || Number(a.params.hold) !== 1) err(`${where}: 一段蓄力须有 raw params.hold=1 证据`);
          if (a.aimDefaultTier !== null) err(`${where}: hold=1 正式档位不应带别名标记`);
        } else if (a.paramText === 'hold=2') {
          aimTiers.hold2++;
          if (a.label !== '瞄准（二段）') err(`${where}: hold=2 主标题应为瞄准（二段）`);
          if (!a.params || Number(a.params.hold) !== 2) err(`${where}: 二段蓄力须有 raw params.hold=2 证据`);
          if (a.aimDefaultTier !== null) err(`${where}: hold=2 正式档位不应带别名标记`);
        } else {
          err(`${where}: aim 只允许 hold=0/1/2 三种真实档位，实际 paramText=${a.paramText}`);
        }
      }
      if (a.a === 'skill' && !['', 'hold=1', 'hold=2'].includes(a.paramText)) err(`${where}: skill 只允许 tap/hold1/hold2，实际 ${a.paramText}`);
      if (a.a === 'attack' && a.label !== `普攻${a.normalIndex}段`) err(`${where}: 普攻主标题与 normalIndex 不符`);
      if (a.lumiStage !== undefined) {
        if (!['', 'fresh', 'feed1to3', 'ultimate'].includes(a.lumiStage)) err(`${where}: lumiStage=${a.lumiStage}`);
        if (a.lumiStage && name !== '莉奈娅') err(`${where}: 仅莉奈娅可以有 lumiStage`);
        if (a.lumiStage && a.a !== 'skill') err(`${where}: lumiStage 只允许出现在莉奈娅 E 行`);
      }
      if (a.keyTransitions !== undefined) {
        if (!Array.isArray(a.keyTransitions)) err(`${where}: keyTransitions 非数组`);
        else for (const kt of a.keyTransitions) {
          if (!kt || typeof kt.label !== 'string' || !kt.label || !isTime(kt.frame)) err(`${where}: keyTransitions 条目非法`);
        }
      }
      if (!Array.isArray(a.conditions)) err(`${where}: conditions 非数组`);
      else {
        const condSeen = new Set();
        for (const c of a.conditions) {
          if (typeof c !== 'string' || !c) err(`${where}: condition 非非空字符串`);
          else {
            if (!/[\u4e00-\u9fff]/.test(c)) err(`${where}: condition 不含中文：${c}`);
            if (/[A-Za-z]/.test(c)) err(`${where}: condition 含英文：${c}`);
            if (condSeen.has(c)) err(`${where}: condition 同义/同中文重复：${c}`);
          }
          condSeen.add(c);
        }
        const dk = JSON.stringify([name, a.label, a.conditions.slice().sort()]);
        if (displayKeys.has(dk)) err(`${where}: 主名+条件不唯一：${a.label} [${a.conditions.join(' / ')}]`);
        displayKeys.add(dk);
      }
      if (typeof a.state !== 'string') err(`${where}: state 非字符串`);
      if (!a.params || typeof a.params !== 'object' || Array.isArray(a.params)) err(`${where}: params 非对象`);
      if (typeof a.paramText !== 'string') err(`${where}: paramText 非字符串`);
      if (!isInt(a.normalIndex) || a.normalIndex < 0) err(`${where}: normalIndex 非法`);
      if (!isInt(a.tlIndex) || a.tlIndex < 0) err(`${where}: tlIndex 非法`);
      if (typeof a.tlKey !== 'string' || !a.tlKey) err(`${where}: tlKey 缺失`);
      if (typeof a.rawKey !== 'string' || !a.rawKey) err(`${where}: rawKey 缺失`);
      if (!Array.isArray(a.rawKeys) || a.rawKeys.some((x) => typeof x !== 'string')) err(`${where}: rawKeys 非法`);
      if (!Array.isArray(a.conditionKeys)) err(`${where}: conditionKeys 非数组`);
      if (typeof a.rawProbe !== 'boolean') err(`${where}: rawProbe 非布尔`);
      if (a.animationLength !== null && !isTime(a.animationLength)) err(`${where}: animationLength 非法`);
      if (a.canQueueAfter !== null && !isTime(a.canQueueAfter)) err(`${where}: canQueueAfter 非法`);
      if (a.hit !== null && !isTime(a.hit)) err(`${where}: hit 非法`);
      if (a.hit !== null) actionWithHit++;
      {
        const expectedLast = lastHitExpected(tl, lastHitSkillModels, name, a, tl.TL_ACTIONS[a.tlIndex]);
        const hasLast = Object.prototype.hasOwnProperty.call(a, 'lastHit');
        if (hasLast) {
          actionWithLastHit++;
          if (!isInt(a.lastHit) || a.lastHit < 0) err(`${where}: lastHit 非法 ${JSON.stringify(a.lastHit)}`);
          else if (expectedLast === null) err(`${where}: lastHit 不应写入（非资格列或无严格更晚的末次 snapshot）`);
          else if (a.lastHit !== expectedLast) err(`${where}: lastHit=${a.lastHit} 与独立重算 max(snapshot)=${expectedLast} 不一致`);
          if (expectedLast !== null && isInt(a.lastHit) && !(a.lastHit > a.hit)) err(`${where}: lastHit 必须严格大于 hit（${a.hit} -> ${a.lastHit}）`);
          lastHitActualEntries.push({
            character: name, id: a.id, category: a.category, label: a.label,
            conditions: (a.conditions || []).slice(), tlIndex: a.tlIndex, first: a.hit, last: a.lastHit,
          });
        } else if (expectedLast !== null) {
          err(`${where}: 缺少 lastHit（独立重算期望 ${expectedLast}）`);
        }
      }
      if (a.rawCooldown !== null) actionWithCd++;
      if (!Array.isArray(a.effects)) err(`${where}: effects 非数组`);
      else {
        const seen = new Set();
        for (const e of a.effects) {
          effectRows++;
          if (!e || typeof e.key !== 'string' || !e.key) err(`${where}: effect.key 非法`);
          if (seen.has(e.key)) err(`${where}: effect 重复 ${e.key}`);
          seen.add(e.key);
          if (typeof e.cat !== 'string' || !e.cat || e.cat === '其他' || /^C[1-6]$/.test(e.cat)) err(`${where}: effect.cat 不应输出 ${e.cat}`);
          if (typeof e.name !== 'string' || !e.name) err(`${where}: effect.name 为空`);
          if (!isTime(e.start)) err(`${where}: effect.start 非法 ${e.key}`);
        }
      }
      if (a.energyConsume !== null) {
        const p = summaryProblem(a.energyConsume);
        if (p) err(`${where}: energyConsume ${p}`);
      }
      if (a.particleGain !== null) {
        const p = summaryProblem(a.particleGain);
        if (p) err(`${where}: particleGain ${p}`);
      }
      for (const [field, arr] of [['resourceConsume', a.resourceConsume], ['resourceGain', a.resourceGain]]) {
        if (!Array.isArray(arr)) { err(`${where}: ${field} 非数组`); continue; }
        const seen = new Set();
        for (const r of arr) {
          if (!r || !data.resources[r.resource] || r.name !== data.resources[r.resource]) err(`${where}: ${field} 资源名非法 ${r && r.resource}`);
          if (seen.has(r.resource)) err(`${where}: ${field} 资源重复 ${r.resource}`);
          seen.add(r.resource);
          const p = summaryProblem(r);
          if (p) err(`${where}: ${field}.${r.resource} ${p}`);
        }
      }
      // v0.37 原始帧审计字段：rawCooldown/rawCooldowns 与 cooldownEvidence 保留证据；
      // cooldownSpec 才是语义/展示来源（由 validateCooldownSpec 严格校验）。
      if (a.rawCooldown !== null && (!a.rawCooldown || !isTime(a.rawCooldown.start) || !isTime(a.rawCooldown.duration) || a.rawCooldown.duration <= 0)) err(`${where}: rawCooldown 非法`);
      if (!Array.isArray(a.rawCooldowns)) err(`${where}: rawCooldowns 应为数组`);
      else if (a.rawCooldown === null) {
        if (a.rawCooldowns.length !== 0) err(`${where}: rawCooldown 为空但 rawCooldowns 非空`);
      } else {
        if (!a.rawCooldowns.length) err(`${where}: 有 rawCooldown 但 rawCooldowns 为空`);
        else {
          const seen = new Set();
          let prev = null;
          for (const r of a.rawCooldowns) {
            if (!r || !isTime(r.start) || !isTime(r.duration) || r.duration <= 0) { err(`${where}: rawCooldowns 条目非法 ${JSON.stringify(r)}`); continue; }
            const key = `${r.start}:${r.duration}`;
            if (seen.has(key)) err(`${where}: rawCooldowns 重复 ${key}`);
            seen.add(key);
            if (prev && (r.start < prev.start || (r.start === prev.start && r.duration <= prev.duration))) err(`${where}: rawCooldowns 应按 start、duration 升序`);
            prev = r;
          }
          if (JSON.stringify(a.rawCooldown) !== JSON.stringify(a.rawCooldowns[0])) err(`${where}: rawCooldown 应为 rawCooldowns 的首条兼容审计字段`);
        }
      }
      validateCooldownSpec(a, where, err);
      if (!a.transitions || typeof a.transitions !== 'object') err(`${where}: transitions 缺失`);
      else {
        if (Object.keys(a.transitions).length !== TRANSITIONS.length) err(`${where}: transitions 字段数错误`);
        for (const k of TRANSITIONS) {
          const v = a.transitions[k];
          if (v !== null && !isTime(v)) err(`${where}: transitions.${k} 非法`);
        }
      }
      if (!a.transitionsVisible || typeof a.transitionsVisible !== 'object') err(`${where}: transitionsVisible 缺失`);
      else {
        if (Object.keys(a.transitionsVisible).length !== TRANSITIONS.length) err(`${where}: transitionsVisible 字段数错误`);
        for (const k of TRANSITIONS) if (typeof a.transitionsVisible[k] !== 'boolean') err(`${where}: transitionsVisible.${k} 非布尔`);
      }
      if (!a.visibleTransitions || typeof a.visibleTransitions !== 'object') err(`${where}: visibleTransitions 缺失`);
      else {
        if (Object.keys(a.visibleTransitions).length !== TRANSITIONS.length) err(`${where}: visibleTransitions 字段数错误`);
        for (const k of TRANSITIONS) {
          const v = a.visibleTransitions[k];
          if (a.transitionsVisible && a.transitionsVisible[k] === true) {
            if (!isTime(v)) err(`${where}: visibleTransitions.${k} 可见但不是非负整数`);
          } else if (v !== null) err(`${where}: visibleTransitions.${k} 不可见却非 null`);
        }
      }
      if (!a.cancelProfile || typeof a.cancelProfile !== 'object') err(`${where}: cancelProfile 缺失`);
      else {
        const cp = a.cancelProfile;
        const kinds = ['normal-default', 'normal-summary', 'general'];
        if (!kinds.includes(cp.kind)) err(`${where}: cancelProfile.kind=${cp.kind}`);
        if (a.a === 'attack') {
          if (!['normal-default', 'normal-summary'].includes(cp.kind)) err(`${where}: 普通攻击 cancelProfile 种类错误`);
          if (cp.kind === 'normal-summary' && (!cp.normalSummary || cp.normalSummary.rows < 1)) err(`${where}: normal-summary 缺 summary 证据`);
          if (cp.kind === 'normal-default' && cp.normalSummary !== null) err(`${where}: normal-default 不应带 summary 证据`);
        } else if (cp.kind !== 'general') err(`${where}: 非普通攻击 cancelProfile 应为 general`);
        if (cp.plunge !== null) {
          if (!cp.plunge || typeof cp.plunge.source !== 'string') err(`${where}: cancelProfile.plunge.source 缺失`);
          else {
            if (cp.plunge.low && !isTime(cp.plunge.lowStart)) err(`${where}: plunge.lowStart 非法`);
            if (cp.plunge.high && !isTime(cp.plunge.highStart)) err(`${where}: plunge.highStart 非法`);
          }
        }
        // 后接目标存在性：非 null 的取消帧不等于角色拥有目标动作（弓手没有重击，
        // raw.to_charge 仍可能填自身动画长度）。只允许 TL_CHARS 中有可用变体的目标；
        // aim 另按 TL_CHARS.wp === 'bow' 的弓手能力保留（不误删缺独立变体行的弓手）；
        // swap 是队伍操作；低空/高空下落还可由该动作已核实的腾空/技能窗口证明。
        if (a.transitionsVisible) {
          const fams = targetFamilies.get(name);
          if (!fams) err(`${name}: TL_CHARS 缺少该角色，无法核对后接目标动作`);
          else {
            for (const k of TRANSITIONS) {
              if (a.transitionsVisible[k] !== true || k === 'swap') continue;
              const plungeOk = (k === 'low_plunge' && cp.plunge && cp.plunge.low)
                || (k === 'high_plunge' && cp.plunge && cp.plunge.high);
              if (!fams.has(k) && !plungeOk) {
                err(`${where}: 后接 ${k} 可见，但 ${name} 在 TL_CHARS/raw 无可用 ${k} 变体/能力且无实测窗口`);
              }
            }
          }
        }
      }
      if (!a.display || typeof a.display !== 'object') err(`${where}: display 缺失`);
      else {
        const d = a.display;
        for (const f of ['energyConsume', 'particleGain']) {
          if (d[f] !== null) { const p = summaryProblem(d[f]); if (p) err(`${where}: display.${f} ${p}`); }
        }
        for (const [field, arr] of [['resourceConsume', d.resourceConsume], ['resourceGain', d.resourceGain]]) {
          if (!Array.isArray(arr)) { err(`${where}: display.${field} 非数组`); continue; }
          for (const r of arr) {
            if (!r || !data.resources[r.resource] || r.name !== data.resources[r.resource]) err(`${where}: display.${field} 资源非法`);
            const p = summaryProblem(r); if (p) err(`${where}: display.${field} ${p}`);
          }
        }
        if (Object.prototype.hasOwnProperty.call(d, 'cooldown')) err(`${where}: display 不应保留 cooldown（唯一语义源是 cooldownSpec，raw 审计在 action 顶层）`);
        if (a.category === 'normal' || a.category === 'charged') {
          if (d.energyConsume !== null || d.particleGain !== null || d.resourceConsume.length || d.resourceGain.length) {
            err(`${where}: normal/charged display 应只留首次命中与效果（其余可见事件必须为空）`);
          }
        }
      }
    }
    const fams = new Set(ch.actions.map((a) => a.a));
    const required = name === '莉奈娅' ? ['skill', 'burst'] : ['attack', 'skill', 'burst'];
    for (const fam of required) {
      if (!fams.has(fam)) err(`${name}: 缺少 ${fam} 候选列`);
    }
    if (name === '莉奈娅' && fams.has('attack')) err('莉奈娅: gcsim TODO 占位普攻不应进入最终表（应排除全部 attack 占位列）');
  }
  // 冷却语义不再按族聚合：逐行 cooldownSpec 已在上面校验；多 raw 无 override 由生成器硬报错（新专项测试覆盖）。
  for (const name of ['莉奈娅', '沃雅妮莎']) {
    if (!chars[name]) err(`缺少 v4.3 新角色：${name}`);
  }
  if (chars['莉奈娅']) {
    const actions = chars['莉奈娅'].actions;
    const skills = actions.filter((a) => a.a === 'skill');
    const want = [LINNEA_STAGE_LABELS.fresh, LINNEA_STAGE_LABELS.feed1to3, LINNEA_STAGE_LABELS.ultimate];
    if (skills.length !== 3 || skills.map((a) => a.label).join('|') !== want.join('|')) {
      err(`莉奈娅 E 应恰为三阶段 ${want.join(' / ')}，实际 ${skills.map((a) => a.label).join(' / ')}`);
    }
    if (actions.length !== 6 || actions.some((a) => a.a === 'attack')) {
      err(`莉奈娅最终应仅 6 列（三阶段E + Q/冲刺/跳跃，3 条 TODO 占位普攻排除），实际 ${actions.length} 列`);
    }
    for (const stage of ['fresh', 'feed1to3', 'ultimate']) {
      const a = skills.find((x) => x.lumiStage === stage);
      if (!a) { err(`莉奈娅缺少 lumiStage=${stage} 的 E 行`); continue; }
      if (a.label !== LINNEA_STAGE_LABELS[stage]) err(`莉奈娅 ${stage} 标签应为 ${LINNEA_STAGE_LABELS[stage]}，实际 ${a.label}`);
      if (a.variantMarker !== `lumi:${stage}`) err(`莉奈娅 ${stage} variantMarker 应为 lumi:${stage}，实际 ${a.variantMarker}`);
      if (!a.linneaSpecial || a.linneaSpecial.stageId !== stage) err(`莉奈娅 ${stage} 缺隔离实测来源 linneaSpecial.stageId=${stage}`);
      if (a.conditions.length !== 0) err(`莉奈娅 ${stage} 隔离实测行 conditions 应为空`);
    }
    for (const stage of ['fresh', 'feed1to3']) {
      const a = skills.find((x) => x.lumiStage === stage);
      if (!a) continue;
      if (a.hit !== null || a.energyConsume !== null || a.particleGain !== null) err(`莉奈娅 ${stage}: 应无直接 hit/充能/粒子`);
      if (!a.rawCooldown || a.rawCooldown.start !== 78 || a.rawCooldown.duration !== 1080) err(`莉奈娅 ${stage}: 停手 raw CD 应为 +78/1080`);
      if (!a.cooldownSpec || a.cooldownSpec.mode !== 'fixed' || !a.cooldownSpec.start || a.cooldownSpec.start.frame !== 78
        || !a.cooldownSpec.duration || a.cooldownSpec.duration.frame !== 1080) err(`莉奈娅 ${stage}: cooldownSpec 应映射 +78/1080 固定帧`);
      if (!a.display || a.display.particleGain !== null) err(`莉奈娅 ${stage}: 上表粒子应为 null`);
      if (a.effects.length !== 1 || a.effects[0].name !== '露米·超厉害形态' || a.effects[0].start !== 48) {
        err(`莉奈娅 ${stage}: 上表应只有“露米·超厉害形态”@48，实际 ${a.effects.map((e) => `${e.name}@${e.start}`).join(' / ')}`);
      }
      const kt = a.keyTransitions || [];
      if (kt.length !== 1 || kt[0].label !== '连续点按E键或普攻键→特殊E技能' || kt[0].frame !== 13) {
        err(`莉奈娅 ${stage}: keyTransitions 应为“连续点按E键或普攻键→特殊E技能”13f，实际 ${JSON.stringify(kt)}`);
      }
      for (const k of ['attack', 'skill']) {
        if (a.transitionsVisible[k] !== false || a.visibleTransitions[k] !== null) err(`莉奈娅 ${stage}: 普通 ${k} 实际被拦截为特殊E，下表应隐藏`);
      }
      if (a.visibleTransitions.burst !== 15 || a.visibleTransitions.dash !== 14 || a.visibleTransitions.jump !== 14 || a.visibleTransitions.walk !== 32 || a.visibleTransitions.swap !== 13) {
        err(`莉奈娅 ${stage}: 特殊E阶段可取消目标/帧值不符`);
      }
    }
    const ult = skills.find((x) => x.lumiStage === 'ultimate');
    if (ult) {
      if (ult.hit !== 31 || ult.energyConsume !== null) err('莉奈娅 ultimate: 直接 hit 应为31，充能 null');
      if (!ult.rawCooldown || ult.rawCooldown.start !== 30 || ult.rawCooldown.duration !== 1080) err('莉奈娅 ultimate: raw CD 应为 +30/1080');
      if (!ult.cooldownSpec || ult.cooldownSpec.mode !== 'fixed' || !ult.cooldownSpec.start || ult.cooldownSpec.start.frame !== 30
        || !ult.cooldownSpec.duration || ult.cooldownSpec.duration.frame !== 1080) err('莉奈娅 ultimate: cooldownSpec 应映射 +30/1080 固定帧');
      if (!ult.particleGain || ult.particleGain.first !== 131 || ult.particleGain.last !== 1259 || ult.particleGain.count !== 3
        || !ult.display || !ult.display.particleGain || ult.display.particleGain.first !== 131 || ult.display.particleGain.last !== 1259 || ult.display.particleGain.count !== 3) {
        err('莉奈娅 ultimate: 粒子应为 first131/last1259/count3');
      }
      const fx = ult.effects.map((e) => `${e.name}@${e.start}`);
      if (fx.join('|') !== '露米·究极厉害形态（一击）@31|露米·普通厉害形态@0') err(`莉奈娅 ultimate: 效果应为究极一击@31 + 普通厉害形态@0，实际 ${fx.join(' / ')}`);
      if (!Array.isArray(ult.keyTransitions) || ult.keyTransitions.length !== 0) err('莉奈娅 ultimate: keyTransitions 应为空数组');
      const wantUlt = { attack: 124, charge: null, aim: null, low_plunge: null, high_plunge: null, skill: 124, burst: 124, dash: 70, jump: 70, walk: 107, swap: 124 };
      if (JSON.stringify(ult.visibleTransitions) !== JSON.stringify(wantUlt)) err(`莉奈娅 ultimate: 可见目标/帧值不符 ${JSON.stringify(ult.visibleTransitions)}`);
    }
    for (const a of actions) if (a.transitionsVisible.aim !== false || a.visibleTransitions.aim !== null) err('莉奈娅: Aim 未实现，所有行都不应显示后接瞄准');
  }
  if (chars['沃雅妮莎']) {
    const n1s = chars['沃雅妮莎'].actions.filter((a) => a.a === 'attack' && a.normalIndex === 1);
    if (n1s.length !== 3) err(`沃雅妮莎普攻1段应保留基础/windup/BurstState 三个真实变体，实际 ${n1s.length}`);
    const base = n1s.find((a) => a.animationLength === 26);
    const burstState = n1s.find((a) => a.animationLength === 28);
    const windup = n1s.find((a) => a.variantMarker === 'attackWindup' && a.animationLength === 35);
    if (!base || base.canQueueAfter !== 13 || base.conditions.join('|') !== '十二弦的泪歌|宣叙·晨声纷流') err('沃雅妮莎普攻1段常态基础变体应为 al26/cq13 并保留原始双状态条件');
    if (!burstState || burstState.canQueueAfter !== 15 || burstState.conditions.join('|') !== '爆发状态中（+2帧）') err('沃雅妮莎普攻1段 BurstState 变体应为 al28/cq15，并明确标注“爆发状态中（+2帧）”');
    if (!windup || windup.conditions[0] !== '前摇延长9帧' || windup.conditions.join('|') !== '前摇延长9帧|十二弦的泪歌|宣叙·晨声纷流') err('沃雅妮莎普攻1段 windup 变体应为 al35 并带前摇延长及双状态条件');
  }
  // v0.35 六角色真实缺帧：新变体主名/形态小字/帧长与首命中/效果/CD/粒子口径（数值来自 TL，不在参考层硬编）。
  const v035Expect = {
    芙宁娜: { a: 'skill', rows: [
      ['E技能', ['荒性'], 54, 18, 18, ['孤心沙龙@0'], { start: 0, duration: 1200 }, { first: 208, last: 1168, count: 3 }, ''],
      ['E技能', ['芒性'], 57, 15, null, ['孤心沙龙@0'], { start: 10, duration: 1200 }, null, ''],
    ] },
    菲米尼: { a: 'skill', rows: [
      ['E技能', [], 46, 31, 0, ['佩伊刻计@0'], { start: 35, duration: 180 }, { first: 129, last: 129, count: 1 }, ''],
      ['E技能', ['佩伊刻计'], 55, 47, 0, [], null, null, ''],
      ['E技能', ['四阶压力'], 59, 41, 0, [], null, { first: 137, last: 137, count: 1 }, ''],
    ] },
    菈乌玛: { a: 'charge', rows: [
      ['重击', ['化为灵使'], 64, 49, null, ['灵使形态@49'], null, null, 'v035:lauma-deer:enter'],
      ['重击', ['常规重击'], 68, 67, 68, [], null, null, 'v035:lauma-deer:normal'],
    ] },
布伦妮: { a: 'skill', rows: [
// v0.43-5：窗口只在本人初始E命中真实Swirl后由core规则开启；数据动作表不再带无条件effect。
['E技能', [], 59, 27, 26, [], { start: 25, duration: 900 }, { first: 126, last: 126, count: 1 }, ''],
      ['特殊E技能（咚锵锵·裁魔之惩）', [], 82, 65, 30, [], null, null, ''],
    ] },
    哥伦比娅: { a: 'charge', rows: [
      ['重击', [], 101, 57, 72, [], null, null, ''],
      ['月露重击', [], 124, 43, 62, [], null, null, ''],
    ] },
    法尔伽: { a: 'charge', rows: [
      ['重击', [], 81, 55, 41, [], null, null, ''],
      ['苍噬', ['技能态起手（前摇14帧）'], 89, 74, 40, [], null, null, 'v035:varka-azure:skill'],
      ['苍噬', ['普通攻击态起手（无前摇）'], 75, 60, 40, ['苍牙之誓@40'], null, null, 'v035:varka-azure:normal'],
    ] },
  };
  for (const [name, spec] of Object.entries(v035Expect)) {
    const rows = (chars[name] && chars[name].actions.filter((a) => a.a === spec.a)) || [];
    const actual = rows.map((a) => [
      a.label, a.conditions, a.animationLength, a.canQueueAfter, a.hit,
      a.effects.map((e) => `${e.name}@${e.start}`), a.rawCooldown, a.particleGain, a.variantMarker || '',
    ]);
    if (JSON.stringify(actual) !== JSON.stringify(spec.rows)) err(`v0.35 ${name} 的 ${spec.a} 行不符：${JSON.stringify(actual)}`);
  }
  const varkaSkills = (chars['法尔伽'] && chars['法尔伽'].actions.filter((a) => a.a === 'skill')) || [];
  const varkaSpecialE = varkaSkills.find((a) => a.animationLength === 68);
  if (!varkaSpecialE || varkaSpecialE.label !== '特殊E技能（四风将起）' || varkaSpecialE.conditions.length !== 0 || varkaSpecialE.hit !== 34 || varkaSpecialE.effects.map((e) => `${e.name}@${e.start}`).join('|') !== '苍牙之誓@43') {
    err('v0.35 法尔伽特殊E al68 应为“特殊E技能（四风将起）”、无额外小字、hit34、苍牙之誓@43');
  }
  const freminetAttacks = (chars['菲米尼'] && chars['菲米尼'].actions.filter((a) => a.a === 'attack')) || [];
  if (freminetAttacks.length !== 4 || freminetAttacks.some((a) => a.animationLength === 59)) {
    err('v0.35 菲米尼旧误归类 Attack al59 不应再进入普攻列，普通普攻应只有 N1–N4 四段');
  }
  if (actionCount !== 1432) err(`最终 actions 应为 1432，实际 ${actionCount}`);
  if (data.meta.stats) {
    const s = data.meta.stats;
    if (data.meta.stats.chars !== 123) err(`stats.chars 应为 123，实际 ${data.meta.stats.chars}`);
    if (s.sourceActions !== 1821) err(`stats.sourceActions 应为 1821，实际 ${s.sourceActions}`);
    if (s.finalActions !== actionCount) err('stats.finalActions 不一致');
    if (data.meta.stats.actions !== actionCount) err('stats.actions 不一致');
    if (data.meta.stats.withHit !== actionWithHit) err('stats.withHit 不一致');
    if (s.withLastHit !== actionWithLastHit || actionWithLastHit !== 36) {
      err(`stats.withLastHit 应为 36（31 charge + 3 最大档 aim + 2 固定最大档 skill），实际声明 ${s.withLastHit} / 独立重算 ${actionWithLastHit}`);
    }
    if (!s.lastHit || typeof s.lastHit !== 'object') err('stats.lastHit 声明缺失');
    else {
      if (s.lastHit.rowLabel !== '末次发射/击中') err(`stats.lastHit.rowLabel 应为末次发射/击中，实际 ${s.lastHit.rowLabel}`);
      if (s.lastHit.count !== actionWithLastHit) err('stats.lastHit.count 与独立重算不一致');
      if (!Array.isArray(s.lastHit.entries) || s.lastHit.entries.length !== actionWithLastHit) err('stats.lastHit.entries 数量与独立重算不一致');
      else if (JSON.stringify(s.lastHit.entries) !== JSON.stringify(lastHitActualEntries)) err('stats.lastHit.entries 白名单（角色/列/条件/tlIndex/首末帧/顺序）与独立重算不一致');
    }
    if (data.meta.stats.withCooldown !== actionWithCd || s.withCooldown !== 322) err(`stats.withCooldown 应为 322，实际 ${data.meta.stats.withCooldown}`);
    const specActions = Object.values(chars).flatMap((ch) => ch.actions).filter((a) => a.cooldownSpec !== null && a.cooldownSpec !== undefined);
    if (s.withCooldownSpec !== specActions.length || specActions.length !== 330) err(`stats.withCooldownSpec 应为 330（328 E/Q + 2 隐藏重击多raw显式定性），实际 ${s.withCooldownSpec}`);
    if (data.meta.stats.effectRows !== effectRows) err('stats.effectRows 不一致');
    if (JSON.stringify(data.meta.stats.byCategory) !== JSON.stringify(byCategory)) err('stats.byCategory 不一致');
    const canonicalCounts = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
    if (canonicalCounts(s.byFamily) !== canonicalCounts(byFamily)) err('stats.byFamily 不一致');
    if (JSON.stringify(s.aimTiers) !== JSON.stringify(aimTiers)) err('stats.aimTiers 不一致');
    if (!s.excluded || typeof s.excluded !== 'object') err('stats.excluded 缺失');
    else {
      const ex = s.excluded;
      if (ex.invalidSkillHolds !== 207) err(`excluded.invalidSkillHolds 应为 207，实际 ${ex.invalidSkillHolds}`);
      if (ex.aimNotShown !== 24) err(`excluded.aimNotShown 应为 24（仅 p="" 且 ht=1/2 的蓄力档别名行），实际 ${ex.aimNotShown}`);
      if (ex.walk !== 123) err(`excluded.walk 应为 123，实际 ${ex.walk}`);
      if (ex.placeholderNormal !== 3) err(`excluded.placeholderNormal 应为 3（莉奈娅 TODO 普攻），实际 ${ex.placeholderNormal}`);
      if (ex.total !== 357 || ex.total !== ex.invalidSkillHolds + ex.aimNotShown + ex.walk + ex.placeholderNormal) err('excluded.total 不守恒');
    }
    if (s.validBeforeDedupe !== 1464) err(`validBeforeDedupe 应为 1464，实际 ${s.validBeforeDedupe}`);
    if (s.dedupeCollapsed !== 32) err(`dedupeCollapsed 应为 32，实际 ${s.dedupeCollapsed}`);
    if (s.sourceActions !== s.finalActions + s.dedupeCollapsed + (s.excluded ? s.excluded.total : 0)) {
      err('sourceActions 应 = finalActions + dedupeCollapsed + excluded.total');
    }
    if (s.labelPending !== false) err('stats.labelPending 应为 false');
    if (!s.naming || s.naming.labelsPending !== 0) err('naming.labelsPending 应为 0');
    // v0.37 冷却语义：旧族内 min/max 已删除；cooldownSpec 逐行、raw 证据与 stats 从数据反查。
    const cdStats = s.cooldownDisplay;
    if (!cdStats || typeof cdStats !== 'object') err('stats.cooldownDisplay 缺失');
    else {
      if (JSON.stringify(cdStats.rowLabels) !== JSON.stringify(['技能冷却开始延时', '技能冷却开始延时（最小）', '技能冷却时间', '技能冷却时间（最小）', '技能冷却时间（最大）'])) {
        err('cooldownDisplay.rowLabels 应为原有紧凑展示标签 + dynamic 开始延时（最小）');
      }
      if (Object.prototype.hasOwnProperty.call(cdStats, 'multiDurationFamilies')) err('cooldownDisplay 不应再有 multiDurationFamilies 旧聚合');
      const displayActions = Object.values(chars).flatMap((ch) => ch.actions).filter((a) => a.category === 'skill' || a.category === 'burst');
      const actualModes = {};
      for (const a of displayActions) actualModes[a.cooldownSpec.mode] = (actualModes[a.cooldownSpec.mode] || 0) + 1;
      const wantModes = { fixed: 301, conditional: 3, none: 20, lockout: 1, dynamic: 3 };
      if (JSON.stringify(actualModes) !== JSON.stringify(wantModes)) err(`E/Q cooldownSpec.mode 计数不符：${JSON.stringify(actualModes)}`);
      if (JSON.stringify(cdStats.modes) !== JSON.stringify(wantModes)) err(`cooldownDisplay.modes 应为 ${JSON.stringify(wantModes)}，实际 ${JSON.stringify(cdStats.modes)}`);
      if (cdStats.displayActions !== 328 || cdStats.displayActions !== displayActions.length) err(`cooldownDisplay.displayActions 应为 328，实际 ${cdStats.displayActions}`);
      if (cdStats.overrideCount !== 57) err(`cooldownDisplay.overrideCount 应为 57，实际 ${cdStats.overrideCount}`);
      const srcSig = (x) => JSON.stringify([x.character, x.action, x.paramText, x.tlIndex, x.includedInFinal, x.rawCooldowns]);
      const wantSrc = [
        { character: '菲米尼', action: 'skill', paramText: 'hold=1', tlIndex: 188, includedInFinal: false, rawCooldowns: [{ start: 35, duration: 180 }, { start: 35, duration: 600 }] },
        { character: '菲米尼', action: 'skill', paramText: '', tlIndex: 190, includedInFinal: true, rawCooldowns: [{ start: 35, duration: 180 }, { start: 35, duration: 600 }] },
        { character: '玛拉妮', action: 'charge', paramText: '', tlIndex: 759, includedInFinal: true, rawCooldowns: [{ start: 0, duration: 360 }, { start: 198, duration: 360 }] },
        { character: '伊法', action: 'charge', paramText: '', tlIndex: 1343, includedInFinal: true, rawCooldowns: [{ start: 113, duration: 450 }, { start: 473, duration: 450 }] },
      ];
      const src = Array.isArray(cdStats.sourceTlRowsWithMultipleEntries) ? cdStats.sourceTlRowsWithMultipleEntries : [];
      if (JSON.stringify(src.map(srcSig).sort()) !== JSON.stringify(wantSrc.map(srcSig).sort())) {
        err(`cooldownDisplay.sourceTlRowsWithMultipleEntries 不符：${JSON.stringify(src)}`);
      }
      if (src.some((x) => x.includedInFinal === false && !(typeof x.reason === 'string' && x.reason))) err('cooldownDisplay 被排除的多条冷却源行缺 reason');
      const mrSig = (x) => JSON.stringify([x.character, x.action, x.paramText, x.tlIndex, x.rawCooldowns]);
      const wantMr = [
        { character: '菲米尼', action: 'skill', paramText: '', tlIndex: 190, rawCooldowns: [{ start: 35, duration: 180 }, { start: 35, duration: 600 }] },
        { character: '玛拉妮', action: 'charge', paramText: '', tlIndex: 759, rawCooldowns: [{ start: 0, duration: 360 }, { start: 198, duration: 360 }] },
        { character: '伊法', action: 'charge', paramText: '', tlIndex: 1343, rawCooldowns: [{ start: 113, duration: 450 }, { start: 473, duration: 450 }] },
      ];
      const mr = Array.isArray(cdStats.multiRecordActions) ? cdStats.multiRecordActions : [];
      if (JSON.stringify(mr.map(mrSig).sort()) !== JSON.stringify(wantMr.map(mrSig).sort())) {
        err(`cooldownDisplay.multiRecordActions 不符：${JSON.stringify(mr)}`);
      }
      const actualMr = [];
      for (const [name, ch] of Object.entries(chars)) for (const a of ch.actions) if (a.rawCooldowns.length > 1) actualMr.push(JSON.stringify([name, a.a, a.paramText, a.tlIndex, a.rawCooldowns]));
      if (JSON.stringify(actualMr.sort()) !== JSON.stringify(wantMr.map(mrSig).sort())) err('cooldownDisplay.multiRecordActions 与最终数据不一致');
    }
    const ps = s.particles;
    if (!ps) err('stats.particles 缺失');
    else {
      if (ps.ownerUniqueRows + ps.ownerAmbiguousRows + ps.ownerUnmappedRows !== ps.sourceRows) err('粒子归属行数不守恒');
      if (Object.values(ps.byTriggerKind).reduce((a, b) => a + b, 0) !== ps.attachedEvents) err('粒子 trigger_kind 总数与 attachedEvents 不一致');
      if (ps.attachedEvents + ps.dedupedRows !== ps.ownerUniqueRows) err('粒子唯一归属行=去重事件+重复行 不守恒');
      for (const kind of ['direct_hit', 'persistent_effect', 'passive_on_hit', 'reaction']) {
        if (!ps.byTriggerKind[kind]) err(`粒子缺少 trigger_kind=${kind}`);
      }
    }
    const rs = data.meta.stats.resources;
    if (!rs || typeof rs !== 'object') err('stats.resources 缺失');
    else {
      if (rs.sourceEventRows !== rs.activeEventRows + rs.ignoredKindRows) err('resources 行数不守恒（raw = active + ignoredKind）');
      if (rs.activeEventRows !== rs.uniqueObservationEvents + rs.duplicateObservationRows) err('resources 行数不守恒（active = unique + duplicate）');
      if (rs.ignoredKindRows < 0 || rs.duplicateObservationRows < 0) err('resources 去重/忽略计数为负');
      if (rs.selectedRawEventRows !== rs.uniqueObservationEvents) err('resources.selectedRawEventRows 应等于唯一观测事件数');
    }
    const tv = s.transitionVisibility;
    if (!tv) err('stats.transitionVisibility 缺失');
    else {
      const nc = tv.normalCancelSummary || {};
      if ((nc.matchedRows || 0) + (nc.unmatchedRows || 0) !== nc.sourceRows) err('normal_cancel_summary 行数不守恒');
      if (!tv.normal || tv.normal.defaultActions + tv.normal.summaryActions !== tv.normal.all) err('普通攻击 default + summary 行数不守恒');
      if (tv.normal && tv.normal.all !== byFamily.attack) err('普通攻击取消统计与 byFamily.attack 不一致');
      if (!tv.airborne || !tv.visibleTargetActions) err('transitionVisibility 缺 airborne/visibleTargetActions');
      else for (const k of TRANSITIONS) if (typeof tv.visibleTargetActions[k] !== 'number') err(`visibleTargetActions.${k} 缺失`);
    }
    if (!s.artifactFilter) err('stats.artifactFilter 缺失');
    else {
      const af = s.artifactFilter;
      if (!af.normalChargedHidden || !af.skillBurst) err('artifactFilter 缺分块');
      else {
        for (const cat of ['normal', 'charged']) if (!af.normalChargedHidden[cat]) err(`artifactFilter 缺 ${cat}`);
        for (const bucket of ['energy', 'resourceConsume', 'resourceGain', 'particles']) {
          const b = af.skillBurst[bucket];
          if (!b) { err(`artifactFilter.skillBurst 缺 ${bucket}`); continue; }
          if (b.displayedEvents + Object.values(b.excludedByReason).reduce((x, y) => x + y, 0) !== b.sourceEvents) {
            err(`artifactFilter.skillBurst.${bucket} 事件守恒失败`);
          }
        }
      }
    }
  }
  const fb = data.fallback || {};
  if (Object.keys(fb).length !== 10) err(`fallback 应为 10（v4.2 新角色已有 TL），实际 ${Object.keys(fb).length}`);
  for (const name of ['莉奈娅', '沃雅妮莎']) if (fb[name]) err(`fallback 不应再包含 ${name}`);
  let unavailable = 0, available = 0;
  for (const [name, x] of Object.entries(fb)) {
    if (!x || typeof x.gk !== 'string' || !x.gk) err(`fallback.${name}: gk 非法`);
    if (typeof x.unavailable !== 'boolean') err(`fallback.${name}: unavailable 非布尔`);
    const c = x.cooldowns || {};
    if (c.skill !== null && !isTime(c.skill)) err(`fallback.${name}: skill 非空非法`);
    if (c.burst !== null && !isTime(c.burst)) err(`fallback.${name}: burst 非空非法`);
    if (x.unavailable) {
      unavailable++;
      if (c.skill !== null || c.burst !== null) err(`fallback.${name}: unavailable 时冷却应全 null`);
      if (typeof x.reason !== 'string' || !x.reason) err(`fallback.${name}: unavailable 缺 reason`);
    } else {
      available++;
      if (c.skill === null && c.burst === null) err(`fallback.${name}: 可用角色却无 E/Q 冷却`);
    }
  }
  if (available !== 6 || unavailable !== 4) err(`fallback 应为 6 可用 / 4 不可用，实际 ${available}/${unavailable}`);
  return { errors, stats: { chars: Object.keys(chars).length, actions: actionCount, byCategory, actionWithHit, actionWithLastHit, effectRows, available, unavailable } };
}

function main() {
  const args = process.argv.slice(2);
  let file = DATA_FILE;
  for (let i = 0; i < args.length; i++) if (args[i] === '--data' && args[i + 1]) file = path.resolve(args[++i]);
  const data = loadData(file);
  const res = checkData(data);
  if (res.errors.length) {
    console.error(`FAIL: ${res.errors.length} 项\n` + res.errors.map((e) => `- ${e}`).join('\n'));
    process.exitCode = 1;
    return;
  }
  console.log(`PASS action timing data check: ${path.relative(WORKSPACE, file)}`);
  console.log(JSON.stringify(res.stats));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
