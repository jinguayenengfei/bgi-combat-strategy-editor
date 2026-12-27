#!/usr/bin/env node
/* 角色动作时序参考数据生成器（只读外部提取物与现有时间轴数据）。
 *
 * 最终列口径（labelPending=false）：
 * - 从 TL_ACTIONS 取有效 C0 档位（E/瞄准 hold 白名单；walk 与 hold 档别名的无参数重复行不上屏；
 *   真实未蓄力瞄准 hold=0 单列“瞄准（无蓄力）”上屏）；
 * - 同一角色/基础形态/条件集合的实测微差只保留最小 tlIndex；
 * - label 为中文简称主标题，conditions 为相对组内公共状态多出的实测形态短标签；
 * - raw/tl 内部键只用于追溯；category 只是动作族的机械映射。
 *
 * 时间口径：60fps 整数帧，均相对本动作起手（0 帧）。
 * Q1 首次有效命中/快照：TL.hm 再做 '(0 dmg)' 过滤后取最小 snapshot；
 * Q1b 末次有效命中/快照（v0.41）：仅资格列（全部 charge；最大档 aim；非 duration 的固定最大档 skill hold）
 *   用与 Q1 完全相同的 TL.hm 过滤取最大 snapshot；仅当 max > Q1 首次值时写可选字段 lastHit，其余记录省略该键；
 * Q3 效果：TL.ef 中未 offAxis、非 ICD、非“其他”、非 C1-C6；
 * Q4 冷却：v0.37 起 cooldownSpec 是唯一语义源（固定/条件替代/动态/退场锁定/不触发，起算分固定帧与事件）；
 *   rawCooldown/rawCooldowns 与 cooldownEvidence 仅保留原始帧审计；不再按族聚合最小/最大。
 *   多 raw 无显式 override 直接报错；普通固定行才由单条 raw 自动派生；资源/粒子按事件条数；
 * Q5 取消：TL.f 的九个目标类别；Q7 只输出有事件数据的资源。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..');
const DEFAULTS = {
  gcsim: 'D:/JsonAutoFightReserch/gcsim-extract',
  genshin: 'D:/JsonAutoFightReserch/genshin-db-main/src',
  timeline: path.join(WORKSPACE, 'src/js/data_timeline.js'),
  avatars: path.join(WORKSPACE, 'src/js/data_avatars.js'),
  out: path.join(WORKSPACE, 'src/js/data_action_timing.js'),
};

export const RESOURCE_ZH = Object.freeze({
  fighting_spirit: '战斗意志',
  serpents_subtlety: '蛇之狡谋',
  nightsoul: '夜魂值',
  radiance: '时隙浮光',
  decoding_power: '解码功率',
  verdant_dew: '草露',
  jahoda_flask: '呼噜噜秘藏瓶',
});

const TRANSITION_INDEX = Object.freeze({
  attack: 2, charge: 3, aim: 6, low_plunge: 5, high_plunge: 4,
  skill: 0, burst: 1, dash: 7, jump: 8, walk: 10, swap: 9,
});
const TRANSITION_KEYS = Object.freeze(Object.keys(TRANSITION_INDEX));
const TL_FRAME_FIELDS = [
  'to_skill', 'to_burst', 'to_attack', 'to_charge', 'to_high_plunge', 'to_low_plunge',
  'to_aim', 'to_dash', 'to_jump', 'to_swap', 'to_walk', 'to_wait', 'to_delay', 'to_special_skill',
];

export function parseArgs(argv = process.argv.slice(2)) {
  const out = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`未知参数：${arg}`);
    const key = arg.slice(2);
    if (!['gcsim', 'genshin', 'timeline', 'avatars', 'out'].includes(key)) {
      throw new Error(`未知参数：${arg}`);
    }
    if (i + 1 >= argv.length) throw new Error(`参数缺少值：${arg}`);
    out[key] = path.resolve(argv[++i]);
  }
  return out;
}

function loadTimeline(file) {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(file, 'utf8') +
      ';this.__t={TL_ACTIONS,TL_CHARS,TL_HOLD,TL_NO_TIMELINE,TL_STATUSES,TL_STATUS_KEYS,TL_ABILITIES,TL_META};',
    ctx, { timeout: 60000 },
  );
  const t = ctx.__t;
  for (const k of ['TL_ACTIONS', 'TL_CHARS', 'TL_HOLD', 'TL_NO_TIMELINE', 'TL_STATUSES', 'TL_STATUS_KEYS', 'TL_ABILITIES', 'TL_META']) {
    if (!t[k]) throw new Error(`data_timeline.js 缺少 ${k}`);
  }
  return t;
}

function loadAvatars(file) {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8') + ';this.__avatars=AVATARS;', ctx, { timeout: 20000 });
  if (!Array.isArray(ctx.__avatars)) throw new Error('data_avatars.js 缺少 AVATARS');
  return ctx.__avatars;
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return [];
  const header = rows.shift();
  return rows.filter((r) => r.length === header.length).map((r) => {
    const o = {};
    for (let i = 0; i < header.length; i++) o[header[i]] = r[i];
    return o;
  });
}

function paramString(params) {
  if (!params) return '';
  return Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join(',');
}

function normalizedRawP(action, params) {
  const p = paramString(params);
  if (action === 'aim' && p === 'hold=0') return '';
  return p;
}

function isTrueFlag(v) {
  if (v === true || v === 1) return true;
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function rawActionWindow(r) {
  const p = paramString(r && r.params);
  return `${(r && r.action) || ''}${p ? `[${p}]` : ''}`;
}

/** 上游 normal_cancel_summary.csv 的 variant 字符串（与 build_v3.compact_variant 同口径）。 */
function compactVariantFromRaw(r) {
  const anim = Number(r.animation_length || 0);
  let end = r.frames && r.frames.to_invalid;
  end = Number(end);
  if (!Number.isFinite(end) || !end) end = anim;
  const asf = end ? Math.round((anim / end) * 10000) / 10000 : 1;
  const parts = [r.state || '-'];
  const ps = paramString(r.params);
  if (ps) parts.push(ps);
  if (Math.abs(asf - 1) > 1e-4) parts.push(`asf=${asf.toFixed(3)}`);
  const ctx = [];
  for (const x of r.status_contexts || []) {
    const label = Array.isArray(x) ? x.join(',') : String(x);
    if (label) ctx.push(label);
  }
  if (ctx.length) parts.push('status=' + [...new Set(ctx)].sort().join('|').slice(0, 60));
  return parts.join('|');
}

function summaryFollowupKeys(rows) {
  const keys = new Set();
  for (const r of rows || []) {
    for (const part of String(r.followups_not_at_hitmark || '').split('|')) {
      const m = /^\s*([A-Za-z_]+)\s*:/.exec(part);
      if (m) keys.add(m[1]);
    }
  }
  return [...keys];
}

function loadAirborneRows(dataDir) {
  const runtimeFile = path.join(dataDir, 'airborne_runtime.csv');
  const checkFile = path.join(dataDir, 'airborne_window_check.csv');
  let file = '';
  if (fs.existsSync(runtimeFile)) file = runtimeFile;
  else if (fs.existsSync(checkFile)) file = checkFile;
  if (!file) return { rows: [], source: null };
  const source = path.basename(file);
  const rawRows = parseCsv(fs.readFileSync(file, 'utf8'));
  const rows = [];
  for (const r of rawRows) {
    const valid = file === runtimeFile ? r.window_valid : r.valid;
    if (!isTrueFlag(valid)) continue;
    const kind = String(r.plunge_kind || '').toLowerCase();
    const al = Number(r.animation_length);
    const toLow = r.to_low_plunge === undefined || r.to_low_plunge === '' ? Number.NaN : Number(r.to_low_plunge);
    const toHigh = r.to_high_plunge === undefined || r.to_high_plunge === '' ? Number.NaN : Number(r.to_high_plunge);
    let low = kind.includes('low');
    let high = kind.includes('high');
    if (!low && !high && Number.isFinite(al)) {
      low = Number.isFinite(toLow) && toLow < al;
      high = Number.isFinite(toHigh) && toHigh < al;
    }
    const start = r.plunge_start === undefined || r.plunge_start === '' ? Number.NaN : Number(r.plunge_start);
    if (!low && !high) continue;
    rows.push({
      character: String(r.character || ''),
      action: String(r.action || ''),
      params: String(r.params || ''),
      state: String(r.state || ''),
      animationLength: al,
      toLow, toHigh,
      low, high,
      start: Number.isFinite(start) ? start : null,
      windowKind: String(r.plunge_window_kind || r.window_kind || ''),
      source,
    });
  }
  return { rows, source };
}

function loadResourceEventMeta(dataDir) {
  const file = path.join(dataDir, 'resource_events.csv');
  if (!fs.existsSync(file)) return { map: new Map(), source: null };
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const map = new Map();
  for (const r of rows) {
    const win = r.action_window || r.owner_variant || '';
    if (!r.character || !win || !r.resource || !r.kind) continue;
    const key = [r.character, win, r.resource, r.kind, Number(r.start_delay), canonicalAmount(r.amount)].join('\u0001');
    const prev = map.get(key);
    map.set(key, {
      periodic: !!(prev && prev.periodic) || isTrueFlag(r.periodic),
      mechanism: r.mechanism || (prev && prev.mechanism) || '',
    });
  }
  return { map, source: 'resource_events.csv' };
}

function resourceMetaKey(gk, rawAction, e) {
  return [gk, rawActionWindow(rawAction), e.resource, e.kind, Number(e.start_delay), canonicalAmount(e.amount)].join('\u0001');
}

function isPeriodicResourceEvent(gk, rawAction, e, resourceMeta) {
  if (isTrueFlag(e.periodic)) return true;
  if (!resourceMeta || !resourceMeta.map.size) return false;
  const hit = resourceMeta.map.get(resourceMetaKey(gk, rawAction, e));
  return !!(hit && hit.periodic);
}

function tlKey(a, p, state, ni, al, cq) {
  return `${a}${p ? `[${p}]` : ''}|state=${state}|n=${ni || 0}|anim=${al}|cqa=${cq}`;
}

function splitTlKey(key) {
  const m = /^([^|\[]+)(?:\[([^\]]*)\])?\|state=([^|]*)\|n=(\d+)\|anim=([^|]+)\|cqa=([^|]+)$/.exec(key);
  if (!m) return null;
  return { a: m[1], p: m[2] || '', state: m[3], ni: Number(m[4]), al: m[5], cq: m[6] };
}

function stripNs(k) { return String(k).split('::').pop(); }
function uniqSorted(arr) { return [...new Set(arr)].sort(); }

function setListKey(sets) {
  return sets.map((s) => [...s].sort().join('\u0001')).sort().join('\u0002');
}

function rawContextSets(r) {
  return (r.status_contexts || []).map((set) => new Set((set || []).map(stripNs)));
}

function chooseRawCandidate(t, candidates, statusKeys) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const tlSets = (t.sc || []).map((set) => new Set((set || []).map((i) => stripNs(statusKeys[i]))));
  const wantKey = setListKey(tlSets);
  const exact = candidates.filter((r) => setListKey(rawContextSets(r)) === wantKey);
  if (exact.length === 1) return exact[0];
  const required = new Set(tlSets.filter((s) => s.size).flatMap((s) => [...s]));
  const wantActive = tlSets.some((s) => s.size > 0);
  const scored = candidates.map((r, idx) => {
    let score = 0;
    const rc = rawContextSets(r);
    if (setListKey(rc) === wantKey) score += 1000;
    let best = 0;
    for (const set of rc) {
      let n = 0;
      for (const k of set) if (required.has(k)) n++;
      if (n > best) best = n;
    }
    score += best * 50;
    const eff = new Set((r.effects || []).map((e) => stripNs(e.key)));
    let e = 0;
    for (const k of required) if (eff.has(k)) e++;
    score += e * 30;
    const active = (r.special_resources || []).some((x) => ['consume', 'gain', 'enter'].includes(x.kind));
    score += active === wantActive ? 20 : -5;
    return { r, score, idx };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored[0].r;
}

/** raw 候选的 frames 是否与 TL 动作已提取的后接帧完全一致（用于区分同 raw 签名的真实分支）。 */
function rawMatchesTlFrames(raw, action) {
  const frames = raw && raw.frames;
  if (!frames) return false;
  for (const k of Object.keys(TRANSITION_INDEX)) {
    const value = frames['to_' + k];
    if (value === undefined) continue;
    if (value !== action.transitions[k]) return false;
  }
  return true;
}

function readRawCharacter(dataDir, gk, cache) {
  if (cache.has(gk)) return cache.get(gk);
  const file = path.join(dataDir, 'characters', `${gk}.json`);
  if (!fs.existsSync(file)) throw new Error(`缺少原始角色文件 ${file}`);
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  cache.set(gk, obj);
  return obj;
}

function dedupeEvents(events, keys) {
  const seen = new Set();
  const out = [];
  for (const e of events || []) {
    const key = keys.map((k) => String(e[k] ?? '')).join('\u0001');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

function summarize(times) {
  if (!times.length) return null;
  const nums = times.map(Number);
  if (nums.some((x) => !Number.isFinite(x))) throw new Error('事件时间不是数字');
  return { first: Math.min(...nums), last: Math.max(...nums), count: nums.length };
}

function canonicalAmount(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  // 浮点累加尾差（如 18.200000000000003）不应把同一事件拆成两次。
  return String(Number(n.toFixed(6)));
}

/**
 * 资源观测事件去重签名：同一变体、同一资源、同一事件组（consume 或 acquire=gain+enter）、
 * 同一 start_delay、同一 amount（按 1e-6 归一）即视为同一“获得/消耗”观测。
 * 上游一个 raw 动作会合并多个探针情境的 special_resources 行，因此 previous/final 会因
 * 起始资源量不同而不同；同一时刻/同量的 enter、gain 也会各记一行。这些都不能算多次事件。
 * 观测上无法区分同一时刻、同量、同组的两个独立事件，故也不把 source（统一为 debug_log）
 * 或 previous/final 纳入签名；按上述签名只计一次。
 */
function dedupeResourceEvents(rawEvents, kindSet, group) {
  const seen = new Set();
  const out = [];
  for (const e of rawEvents || []) {
    if (!kindSet.has(e.kind)) continue;
    const sig = JSON.stringify([e.resource, group, Number(e.start_delay), canonicalAmount(e.amount)]);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(e);
  }
  return out;
}

function summarizeResourceEvents(evs) {
  const byRes = new Map();
  for (const e of evs || []) {
    if (!RESOURCE_ZH[e.resource]) throw new Error(`未映射资源中文名：${e.resource}`);
    if (!byRes.has(e.resource)) byRes.set(e.resource, []);
    byRes.get(e.resource).push(Number(e.start_delay));
  }
  return [...byRes.entries()].map(([resource, times]) => ({
    resource,
    name: RESOURCE_ZH[resource],
    ...summarize(times),
  })).sort((a, b) => a.first - b.first || a.resource.localeCompare(b.resource));
}

function fmtInternalLabel(t) {
  return `${t.a}${t.p ? `[${t.p}]` : ''}|${t.st}|n${t.ni || 0}|al${t.al}|cq${t.cq}`;
}

function displayCategory(a) {
  switch (a) {
    case 'attack': return 'normal';
    case 'charge': case 'aim': case 'high_plunge': case 'low_plunge': return 'charged';
    case 'skill': return 'skill';
    case 'burst': return 'burst';
    default: return 'other'; // dash/jump/walk；最终列取舍待新口径，先保留全部 TL 候选
  }
}

// ---------- 最终上屏列：主标题/条件规则（列标题已定稿，不再 pending） ----------
// 只保留面向玩家的 C0 有效档位：
//   · skill：paramText='' 或 TL_HOLD[角色].skill 中存在的 hold 档；
//   · aim：保留 TL_HOLD[角色].aim 认可的一段/二段蓄力，以及真实 hold=0 未蓄力瞄准（raw params.hold=0）；
//     TL 中 p='' 但带 ht=1/2 的行只是无参数 raw 的蓄力档别名，继续不上屏，避免与正式档位重复；
//   · walk 不上屏；其余 TL 候选独立有效档位由条件集合去重保留。
//
// 条件只写“该变体实测状态/形态”中相对组内公共交集多出来的部分。
// 以下键不写进条件：
//   · riptide / ayato-burst-mark：达达利亚远程断流、绫人普通攻击的寻常共存/基准状态，
//     对应候选作为裸基线（见用户确认）；
//   · mavuika-a4 / mavuika-skill-recast-cd / desolation / skirk-burst-extinction(-anim) /
//     durin-burst-white / xilonen-e-recast-cd：被动增益或实现窗口/动作自身状态，不决定玩家可见形态；
//   · chasca-plunge-available / ifa-plunge-available：E 后短暂下落窗口，不把基准普攻/E 误标为条件；
//   · wanderer-a4：除重击外（重击有两条都带风姿华歌的时序，需要保留它区分），其余作为实现窗口噪声；
//   · wanderer-plunge-available：通常只是下落窗口；仅流浪者普攻2段存在只带该窗口的独立时序，
//     此时显示为“下落窗口”，避免与普通普攻2段同列名。
const CONDITION_IGNORE_ALWAYS = new Set([
  'riptide', 'ayato-burst-mark', 'mavuika-a4', 'mavuika-skill-recast-cd',
  'chasca-plunge-available', 'ifa-plunge-available', 'desolation',
  'skirk-burst-extinction', 'skirk-burst-extinction-anim', 'durin-burst-white',
  'xilonen-e-recast-cd',
]);

function isConditionIgnored(name, action, key) {
  if (CONDITION_IGNORE_ALWAYS.has(key)) return true;
  if (key === 'wanderer-a4') return action.a !== 'charge';
  if (key === 'wanderer-plunge-available') {
    return !(name === '流浪者' && action.a === 'attack' && action.normalIndex === 2);
  }
  return false;
}

function conditionLabel(name, action, key, statuses) {
  if (key.endsWith('::nightsoul-blessing')) return '夜魂加持';
  if (key === 'tartagliamelee') return '近战状态';
  if (key === 'wanderer-plunge-available') return '下落窗口';
  const info = statuses[key];
  if (!info || !info.n) throw new Error(`条件状态缺少中文名：${key}`);
  let label = String(info.n).trim();
  if (label.startsWith('普通攻击·')) label = label.slice('普通攻击·'.length);
  return label;
}

function holdParamSet(tlHold, name, kind) {
  return new Set(((tlHold[name] && tlHold[name][kind]) || []).map((x) => x.p || ''));
}

function baseActionLabel(name, action, tlHold) {
  const p = action.paramText;
  switch (action.a) {
    case 'attack': return `普攻${action.normalIndex}段`;
    case 'charge': return p === 'short=1' ? '短重击' : '重击'; // 那维莱特 v4.1 短重击与普通重击是两种基础形态
    case 'high_plunge': return '高空下落';
    case 'low_plunge': return '低空下落';
    case 'dash': return '冲刺';
    case 'jump': return '跳跃';
    case 'burst': return 'Q技能';
    case 'aim':
      if (p === '') return '瞄准（无蓄力）';
      if (p === 'hold=1') return '瞄准（一段）';
      if (p === 'hold=2') return '瞄准（二段）';
      return '';
    case 'skill':
      if (p === 'hold=1') return '长按E技能（一档）';
      if (p === 'hold=2') return '长按E技能（二档）';
      return [...holdParamSet(tlHold, name, 'skill')].some((x) => x !== '') ? '点按E技能' : 'E技能';
    default: throw new Error(`无法命名的动作族：${action.a}`);
  }
}

/**
 * v4.2 新角色里存在“条件集合相同但确实是不同动作分支”的少量情况；不能按旧探针噪声折叠：
 * - 莉奈娅 E：raw notes 明示 E tap / E recast branch；两条 TL 共享同一 raw 签名，故用已提取的
 *   frames（tap 的 to_attack=33、recast 的 to_attack=to_skill=16）区分，notes 只作存在性证据；
 * - 沃雅妮莎 N1：raw notes 明示 windup+9f 分支（al 35/cq 22；基础 N1 为 al 26/cq 13）。
 * 以 raw 候选的 notes 为证据来源，只有这两个新角色/形态返回标记；旧角色的探针微差仍走原折叠规则。
 */
function variantMarker(name, action, candidates) {
  const notes = (candidates || []).flatMap((r) => (Array.isArray(r.notes) ? r.notes : (r.notes ? [r.notes] : []))).join(' ');
  if (name === '莉奈娅' && action.a === 'skill') {
    const hasEvidence = /E recast branch/i.test(notes) || /\bE tap\b/i.test(notes);
    if (hasEvidence) {
      const tr = action.transitions || {};
      if (Number.isFinite(tr.attack) && Number.isFinite(tr.skill) && tr.attack === tr.skill) return 'skillRecast';
      return 'skillTap';
    }
  }
  if (name === '沃雅妮莎' && action.a === 'attack' && action.normalIndex === 1 && action.animationLength === 35) {
    return 'attackWindup';
  }
  return '';
}

/**
 * v0.35 缺帧候选的 TL 行带 v035.cond 形态元数据。只有「同条件键、同基准名/参数」但确属不同按键分支的行
 * 才需要写入 variantMarker 参与同条件去重；其余新行由 conditionKeys 或主名差异自然分开。
 * - 菈乌玛重击 al64（进鹿形态）/ al68（常规重击）TL sc 都为 [[]]；
 * - 法尔伽两种苍噬 al89/al75 与普通重击 al81 的 TL sc 同为 [[sturm-und-drang]]（普通重击是组内基线）。
 */
function v035BranchMarker(t) {
  const cond = t && t.v035 && t.v035.cond;
  if (!cond) return '';
  if (cond.kind === 'lauma-deer' && (cond.state === 'enter' || cond.state === 'normal')) {
    return `v035:lauma-deer:${cond.state}`;
  }
  if (cond.kind === 'varka-azure-ca' && (cond.prevState === 'skill' || cond.prevState === 'normal')) {
    return `v035:varka-azure:${cond.prevState}`;
  }
  return '';
}

function specialVariantConditions(action) {
  const name = action.character;
  const al = action.animationLength;
  // v0.35 缺帧真实变体：主标题保持动作族共性，实测形态/起手状态用中文小字区分（lead 已确认口径）。
  if (name === '芙宁娜' && action.a === 'skill') {
    if (al === 54) return ['荒性'];
    if (al === 57) return ['芒性'];
  }
  if (name === '菲米尼' && action.a === 'skill') {
    if (al === 46) return [];
    if (al === 55) return ['佩伊刻计'];
    if (al === 59) return ['四阶压力'];
  }
  if (name === '菈乌玛' && action.a === 'charge') {
    if (al === 64) return ['化为灵使'];
    if (al === 68) return ['常规重击'];
  }
  if (name === '法尔伽' && action.a === 'charge') {
    if (al === 89) return ['技能态起手（前摇14帧）'];
    if (al === 75) return ['普通攻击态起手（无前摇）'];
  }
  // v4.3 隔离实测：BurstState 中按 N1 源码 windup=2，TL 新增 al28/cq15；
  // 它与基础 al26 都属常态攻击，必须给出可见的中文形态小字，不能出现两列无法区分的“普攻1段”。
  if (action.character === '沃雅妮莎' && action.a === 'attack' && action.normalIndex === 1 && action.animationLength === 28) {
    return ['爆发状态中（+2帧）'];
  }
  if (action.variantMarker === 'attackWindup') return ['前摇延长9帧'];
  return [];
}

// 证据明确的少量主名特例：E 再施放（不是额外条件）。
//   · 菲谢尔 oz-active（raw params {recast:1} 归并出的重按候选）；
//   · 刻晴 keqingstiletto（星斗归位二段）；
//   · 希诺宁 E 的 al=1 无命中短施放（音火锻淬的再次施放）。
//   · 莉奈娅 E 的 recast 分支用“再次施放E技能”；tap 是基准，走 baseActionLabel（无长按档 → E技能），
//     不因为 variantMarker=skillTap 就自动写“点按E技能”；只有确有长按档者才由 base 写点按E技能。
function specialActionLabel(name, action) {
  // v4.3：莉奈娅三个真实按键阶段（用户确认：投喂第1~3次同帧合并，究极形态单列）。
  if (name === '莉奈娅' && action.lumiStage) {
    const labels = {
      fresh: 'E技能（起手）',
      feed1to3: '特殊E技能（投喂第1～3次）',
      ultimate: '特殊E技能（第4次·究极厉害形态）',
    };
    return { label: labels[action.lumiStage] || '', consumedKeys: ['linnea-skill-recast'] };
  }
  const al = action.animationLength;
  // v0.35：中文简称主标题 + 已批准的特殊形态小字；这些行的 TL sc 键只用于机制追溯，
  // 不再把原始状态名（万众狂欢/孤心沙龙/寻猎模式/引力涟漪等）叠加到已策展的小字上。
  if (name === '芙宁娜' && action.a === 'skill' && (al === 54 || al === 57)) {
    return { label: 'E技能', consumedKeys: action.conditionKeys };
  }
  if (name === '菲米尼' && action.a === 'skill' && (al === 46 || al === 55 || al === 59)) {
    return { label: 'E技能', consumedKeys: action.conditionKeys };
  }
  if (name === '布伦妮' && action.a === 'skill' && (al === 59 || al === 82)) {
    return { label: al === 82 ? '特殊E技能（咚锵锵·裁魔之惩）' : 'E技能', consumedKeys: action.conditionKeys };
  }
  if (name === '哥伦比娅' && action.a === 'charge' && (al === 101 || al === 124)) {
    return { label: al === 124 ? '月露重击' : '重击', consumedKeys: action.conditionKeys };
  }
  if (name === '法尔伽' && action.a === 'skill' && al === 68) {
    return { label: '特殊E技能（四风将起）', consumedKeys: action.conditionKeys };
  }
  if (name === '法尔伽' && action.a === 'charge' && (al === 89 || al === 75)) {
    return { label: '苍噬', consumedKeys: action.conditionKeys };
  }
  if (action.a === 'skill') {
    if (action.variantMarker === 'skillRecast') return { label: '再次施放E技能', consumedKeys: [] };
    if (action.conditionKeys.includes('oz-active') || action.conditionKeys.includes('keqingstiletto')) {
      return { label: '再次施放E技能', consumedKeys: ['oz-active', 'keqingstiletto'] };
    }
    if (name === '希诺宁' && action.animationLength === 1) {
      return { label: '再次施放E技能', consumedKeys: [] };
    }
  }
  return { label: '', consumedKeys: [] };
}

/** 原始冷却记录：保留同一条动作行的全部 (start,duration)，去重后按 start、duration 升序。 */
function parseCooldownEntries(cd) {
  const seen = new Set();
  const out = [];
  for (const e of cd || []) {
    const start = Number(e[1]);
    const duration = Number(e[2]);
    if (!Number.isFinite(start) || !Number.isFinite(duration)) continue;
    const key = `${start}\u0001${duration}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ start, duration });
  }
  out.sort((x, y) => x.start - y.start || x.duration - y.duration);
  return out;
}

/*
 * v0.37 冷却语义：cooldownSpec 是参考表唯一语义来源。
 * - rawCooldown/rawCooldowns 只保存 TL 原始帧供审计，不直接作为冷却真值渲染；
 * - 普通 E/Q 的固定值由单条 raw 自动派生；多 raw 而没有显式 override 直接报错，禁止再按族做假 min/max；
 * - 动态、条件替代、事件起算、退场锁定、归因修正均在此显式建模；
 * - notes 的 kind：condition=条件，modifier=减CD/重置，source=来源强弱，unimplemented=未实现/待核实，lockout=退场锁定，info=说明。
 */
const CN = (kind, text) => ({ kind, text });
const CN_FIXED_TALENT = 'talent+gcsim';
const CN_FIXED_RAW = 'raw-gcsim';

export const COOLDOWN_SPEC_OVERRIDES = Object.freeze({
  // ===== A 类：必须重做 =====
  '达达利亚/625': {
    action: 'skill', expectRaw: '14:60',
    mode: 'lockout',
    start: { kind: 'none', label: '不计正式冷却（退场时）' },
    duration: { kind: 'none', text: '退场时才起算正式冷却' },
    lockout: { startFrame: 14, durationFrame: 60 },
    notes: [
      CN('lockout', '进入近战时不起算E冷却。进入后约1.00秒（60帧，gcsim自+14帧）内不能再次按E退出；可换人解除。'),
      CN('source', 'gcsim实现：进入时SetCD(ActionSkill,60帧,14帧)是退场锁定占位，不是正式E冷却；raw只有此首见场景记录，不能把它当E最小冷却。'),
    ],
    source: 'gcsim',
  },
  '达达利亚/626': {
    action: 'skill', expectRaw: '11:480',
    mode: 'dynamic',
    // v0.43：动态开始延时的展示最小值；probeFrame=11 只是普通退出样本，Walk/Dash 退出的 cdDelay=0 才是模型最小。
    start: { kind: 'event', label: '退出近战姿态时', probeFrame: 11, minFrame: 0 },
    duration: {
      kind: 'dynamic', minFrame: 360, maxFrame: 2160, autoFrame: 2700,
      rangeText: '6.00～36.00秒（随近战持续时间增长）',
      autoText: '30秒自动回远程：45.00秒',
    },
    notes: [
      CN('condition', '机制：近战持续越久，冷却越长（天赋6–36秒）；30秒自动耗尽回远程为45秒。冷却在退出/结束时才开始，不在进入时。'),
      CN('source', '天赋原文（6–36秒、30秒自动耗尽45秒、退场才进入冷却）；gcsim分段：<2s=7s，2–4s=8s，4–5s=9s，5–8s=5s+t，8–30s=6s+t，≥30s=45s（t=近战持续秒数）。短时档为gcsim实现口径，与Fandom简化式有差异，非官方逐秒实测。'),
      CN('source', 'raw 480帧来自skill_hold1_then_skill：buffer120使约139f重按，落入gcsim的2–4秒档；raw只保留该族首见场景的冷却，不是E最大冷却。原始11/480保留在rawCooldown审计。'),
    ],
    source: 'talent+gcsim+external',
  },
  '菲林斯/1098': {
    action: 'skill', expectRaw: '19:960',
    notes: [
      CN('info', '本列是普通E「古律·孤灯遗秘」；幽焰显迹状态下再按E触发的北国枪阵另见下一列。'),
      CN('source', '普通E固定16.00秒（960帧，施放后19帧起算）；gcsim/raw一致，C0口径。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '菲林斯/1099': {
    action: 'skill', expectRaw: '0:498',
    mode: 'fixed', start: { kind: 'frame', frame: 0 }, duration: { kind: 'fixed', frame: 360 },
    notes: [
      CN('condition', '幽焰显迹状态下再按E施放北国枪阵，按独立冷却6.00秒（360帧）处理，不是与普通E共用一个最小/最大范围。'),
      CN('source', '强：天赋原文“北国枪阵的基础冷却时间为6秒，该冷却时间不会受到其他效果影响”；gcsim C0=360帧。raw的498帧是提取器把original_cd绝对帧(F+360=498、F=138)当duration且缺modified_cd_by_cdr的bug；原始498/0保留在cooldownEvidence审计。'),
    ],
    source: 'talent+gcsim',
    evidenceNote: 'raw498/0为绝对帧日志/提取缺陷：event F=138，original_cd=F+360=498，modified_cd_by_cdr缺失导致modified_duration=0；按天赋6秒+gcsim C0=360帧纠正，raw保留审计。',
  },
  '菲米尼/190': {
    action: 'skill', expectRaw: '35:180,35:600',
    mode: 'conditional',
    start: { kind: 'frame', frame: 35 },
    duration: {
      kind: 'options',
      options: [
        { when: '常态', frame: 600 },
        { when: '潜猎模式（Q后10秒）', frame: 180 },
      ],
    },
    notes: [
      CN('condition', '常态10.00秒（600帧）与潜猎模式3.00秒（180帧）是条件替代的两个确定值，不是同一动作的最小/最大；普通E施放后35帧（0.59秒）起算。'),
      CN('modifier', 'A1：高压粉碎压力等级<4时，本次高压粉碎使浮冰增压的当前冷却再−1.00秒（60帧）；四阶压力=4不触发该减CD。Q施放重置E冷却。'),
      CN('source', '天赋：潜猎模式内E冷却缩短70%（10秒→3秒），Q重置E；gcsim：常规600帧/潜猎180帧、Ascension Reduce60帧、Burst Reset已实现；raw只采到静态冷却，不反映减CD/重置。'),
    ],
    source: 'talent+gcsim',
  },
  '菲米尼/191': {
    action: 'skill', expectRaw: '',
    mode: 'none',
    start: { kind: 'none', label: '不新触发' },
    duration: { kind: 'none', text: '共享当前E冷却' },
    notes: [
      CN('condition', '佩伊刻计形态再按E不新触发冷却，沿用本次施放E的当前冷却（仍为常态10秒或潜猎3秒替代值之一）。'),
      CN('modifier', 'A1：高压粉碎压力等级<4时，本次高压粉碎使当前E冷却再−1.00秒（60帧）。'),
      CN('source', 'gcsim：仅E施放/状态切换时设置冷却，再按特殊E不SetCD；raw无独立冷却记录。'),
    ],
    source: 'talent+gcsim',
  },
  '菲米尼/196': {
    action: 'skill', expectRaw: '',
    mode: 'none',
    start: { kind: 'none', label: '不新触发' },
    duration: { kind: 'none', text: '共享当前E冷却' },
    notes: [
      CN('condition', '四阶压力形态再按E不新触发冷却，沿用本次施放E的当前冷却。'),
      CN('modifier', '四阶压力=4，不触发A1“压力<4时−1秒”的追加减CD；A1只对压力不足4阶的高压粉碎生效。'),
      CN('source', 'gcsim：特殊E不SetCD；raw无独立冷却记录。'),
    ],
    source: 'talent+gcsim',
  },
  '玛拉妮/767': {
    action: 'skill', expectRaw: '362:360',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 362 },
    duration: { kind: 'fixed', frame: 360 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,360帧=6.00秒)；raw start=362是自动耗尽探针，不是进入E的固定起手延时，只保留在审计字段。'),
      CN('info', '鲨鲨撕咬有独立1.80秒ActionAttack冷却，按旧约定普通攻击/重击表不显示；它不改变E的6秒冷却。'),
    ],
    source: 'gcsim',
  },
  '玛拉妮/766': {
    action: 'skill', expectRaw: '0:360',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 0 },
    duration: { kind: 'fixed', frame: 360 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,360帧=6.00秒)；raw start=0是夜魂中重按E退出探针，不是固定起手延时，只保留审计。'),
      CN('info', '“夜魂加持”是该形态采样的状态标签；冷却在状态结束（重按/耗尽）才起算。'),
    ],
    source: 'gcsim',
  },
  '伊法/1347': {
    action: 'skill', expectRaw: '598:450',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 598 },
    duration: { kind: 'fixed', frame: 450 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,450帧=7.50秒)；raw start=598是自动耗尽探针，不是固有起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '伊法/1350': {
    action: 'skill', expectRaw: '0:450',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 0 },
    duration: { kind: 'fixed', frame: 450 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,450帧=7.50秒)；raw start=0是重按退出探针，不是固定起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '伊法/1351': {
    action: 'skill', expectRaw: '598:450',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 598 },
    duration: { kind: 'fixed', frame: 450 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,450帧=7.50秒)；该raw是自动耗尽探针598，仅审计，不是起手延时。'),
    ],
    source: 'gcsim',
  },
  '希诺宁/1542': {
    action: 'skill', expectRaw: '540:420',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 540 },
    duration: { kind: 'fixed', frame: 420 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,420帧=7.00秒)；raw start=540是自动耗尽探针（状态9秒），不是固定起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '希诺宁/1543': {
    action: 'skill', expectRaw: '0:420',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 0 },
    duration: { kind: 'fixed', frame: 420 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,420帧=7.00秒)；raw start=0是重按退出探针，不是固定起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '恰斯卡/1306': {
    action: 'skill', expectRaw: '0:390',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 0 },
    duration: { kind: 'fixed', frame: 390 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,390帧=6.50秒)；raw start=0是重按退出探针，不是固定起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '恰斯卡/1307': {
    action: 'skill', expectRaw: '600:390',
    mode: 'fixed',
    start: { kind: 'event', label: '夜魂加持结束时（重按立即结束则即起算）', probeFrame: 600 },
    duration: { kind: 'fixed', frame: 390 },
    notes: [
      CN('source', 'gcsim：夜魂加持结束时SetCD(skill,390帧=6.50秒)；raw start=600是自动耗尽探针，不是固定起手延时，仅审计。'),
    ],
    source: 'gcsim',
  },
  '流浪者/1239': {
    action: 'skill', expectRaw: '0:360',
    notes: [
      CN('condition', '本列是退出/结束动作：再次按E结束「优风倾姿」、空居力耗尽或离场时，立即开始E冷却6.00秒（360帧）。进入风姿的列另见下一列，不在进入时立即起算。'),
      CN('source', 'gcsim：skillEndRoutine结束时SetCD(ActionSkill,360帧)；raw退出为0/360、进入为无cd；天赋未写数值/起算时点，起算语义为gcsim口径。'),
    ],
    source: 'gcsim',
  },
  '流浪者/1240': {
    action: 'skill', expectRaw: '',
    mode: 'fixed',
    start: { kind: 'event', label: '「优风倾姿」结束时（再次施放/空居力耗尽/离场）' },
    duration: { kind: 'fixed', frame: 360 },
    notes: [
      CN('condition', '本列是进入「羽画·风姿华歌」：进入时不立即起算E冷却；风姿结束时（再次按E/空居力耗尽/离场）才开始6.00秒冷却。'),
      CN('source', 'gcsim：进入无SetCD，skillEndRoutine退出时SetCD(ActionSkill,360帧)；raw进入无cd、退出探针在另列。天赋未写数值/起算时点。'),
    ],
    source: 'gcsim',
  },
  '丝柯克/267': {
    action: 'skill', expectRaw: '18:480',
    mode: 'fixed',
    start: { kind: 'event', label: '长按终结七相状态时（+18帧起算）' },
    duration: { kind: 'fixed', frame: 480 },
    notes: [
      CN('condition', '长按E一档的+18帧（0.30秒）是gcsim的冷却起算延迟；冷却8.00秒（480帧）在七相状态结束时起算。'),
      CN('source', 'gcsim：长按在状态结束时SetCDWithDelay(skill,480帧, extraDuration+18)；raw start=18为该档真起算延时。'),
    ],
    source: 'gcsim',
  },
  '丝柯克/269': {
    action: 'skill', expectRaw: '773:480',
    mode: 'fixed',
    start: { kind: 'event', label: '七相状态结束时（若层数/SS提前耗尽或长按则更早）', probeFrame: 773 },
    duration: { kind: 'fixed', frame: 480 },
    notes: [
      CN('condition', '点按先进入七相状态（约+19帧）、自然持续约754帧，状态结束才起算8.00秒（480帧）；若中途提前结束则起算更早。'),
      CN('source', 'gcsim：skillDelay=19、skillDur=754，exit时才SetCD(skill,8秒)；raw start=773是自然自动耗尽探针（19+754），不是固定的起手冷却延时，只保留审计。'),
    ],
    source: 'gcsim',
  },
  '雅珂达/1364': {
    action: 'skill', expectRaw: '364:930',
    mode: 'fixed',
    start: { kind: 'event', label: '暗影追击状态结束时（自动耗尽/重按）', probeFrame: 364 },
    duration: { kind: 'fixed', frame: 930 },
    notes: [
      CN('condition', '本列E在暗影追击状态结束时起算冷却（自动结束/重按结束）。原条件“奇策·财富分配方案”只是采样时残留的Q状态，不是E冷却的条件或原因。'),
      CN('source', 'gcsim：skillCD=900帧+windup30帧=930帧（15.50秒），状态结束时SetCD；raw start=364是自动耗尽探针，不是固定起手延时，只保留审计。天赋只给冷却标签、无本地数值；15.50秒为gcsim口径，与游戏面板是否一致待核实。'),
    ],
    source: 'gcsim',
  },
  '雅珂达/1365': {
    action: 'skill', expectRaw: '1:930',
    mode: 'fixed',
    start: { kind: 'event', label: '暗影追击状态结束时（自动耗尽/重按）', probeFrame: 1 },
    duration: { kind: 'fixed', frame: 930 },
    notes: [
      CN('condition', '本列E在暗影追击状态结束时起算冷却。原条件“奇策·财富分配方案”只是残留的Q状态，不是E冷却的条件/原因。'),
      CN('source', 'gcsim：skillCD=900帧+windup30帧=930帧（15.50秒）；raw start=1是重按退出探针，不是固定起手延时，只保留审计；天赋只给标签，数值待游戏核实。'),
    ],
    source: 'gcsim',
  },
  '迪卢克/308': {
    action: 'skill', expectRaw: '0:600',
    notes: [
      CN('condition', '本列实为首次E在Q「黎明」期间采样：首次E施放后立即起算10.00秒（600帧），与是否处于Q状态无关；Q不改变E冷却。后续E2/E3共享本次冷却、不新触发（见另一列）。'),
      CN('source', 'gcsim：仅首次E SetCD(skill,600帧=10秒)，后再施放不SetCD；raw首次E为0/600（该变体在burst_then_skill场景带diluc-q状态），第二/三段无独立冷却；天赋只写可连放3次/超时进冷却，未给具体秒数。归因以gcsim/raw语义修正。'),
    ],
    source: 'talent+gcsim',
  },
  '迪卢克/309': {
    action: 'skill', expectRaw: '',
    mode: 'none',
    start: { kind: 'none', label: '不新触发' },
    duration: { kind: 'none', text: '共享首次E的10.00秒冷却' },
    notes: [
      CN('condition', '本列实际为E2/E3再次施放，不新触发冷却：共享首次E的10.00秒（600帧）冷却；不是“普通E没有冷却”。Q「黎明」不改变E冷却。'),
      CN('source', 'gcsim：仅首次E SetCD 600帧，后续段只重开连段窗口；raw第二段无cd，首次E的raw 0/600在带Q状态的场景被采样。'),
    ],
    source: 'talent+gcsim',
  },
  '闲云/1286': {
    action: 'skill', expectRaw: '0:720',
    notes: [
      CN('condition', '本列实为首次E在Q「暮集竹星」期间采样：首次E施放后立即起算12.00秒（720帧），Q不改变数值；若鹤云幻化期间没有释放闲云冲击波，下一次E的冷却时间再−3.00秒（180帧）。'),
      CN('source', '天赋：未释放冲击波时下一次E冷却−3秒、步天梯循环机制；gcsim：首次/每三次循环才SetCD(skill,720帧=12秒)、无冲击波ReduceActionCooldown(skill,180帧)；raw首次E为0/720（带Q状态），再次施放无cd。归因以gcsim/raw语义修正。'),
    ],
    source: 'talent+gcsim',
  },
  '闲云/1287': {
    action: 'skill', expectRaw: '',
    mode: 'none',
    start: { kind: 'none', label: '不新触发' },
    duration: { kind: 'none', text: '共享首次E的12.00秒冷却' },
    notes: [
      CN('condition', '本列实际为鹤云幻化/步天梯状态中再次施放E：不新触发冷却，共享首次E的12.00秒（720帧）冷却；不是“普通E没有冷却”。Q「暮集竹星」不改变E冷却。'),
      CN('modifier', '若鹤云幻化期间没有释放闲云冲击波，下一次E的冷却时间−3.00秒（180帧）；gcsim中首次/每三次循环才重新SetCD。'),
      CN('source', 'gcsim：再施放只推进连段计数，不每次SetCD；raw再次施放无cd、首次E 0/720在带Q状态的场景采样。'),
    ],
    source: 'talent+gcsim',
  },
  '早柚/1198': {
    action: 'skill', expectRaw: '51:360',
    mode: 'dynamic',
    // v0.43：开始延时=50+按住帧数，hold 最小 1 → 最小开始延时 51 帧。
    start: { kind: 'event', label: '风风轮效果结束时（越久冷却越长）', probeFrame: 51, minFrame: 51 },
    duration: {
      kind: 'dynamic', minFrame: 360, maxFrame: 660, autoFrame: null,
      rangeText: '6.00～11.00秒（6 + 0.5×持续秒数）',
    },
    notes: [
      CN('condition', '长按：从风风轮结束才进入冷却；按住1–600帧（最长10秒），CD=6秒+0.5×按住秒数，最高660帧=11.00秒。点按固定6.00秒（另列）。'),
      CN('source', '机制强：天赋“效果结束时技能进入冷却；持续时间越长冷却越长”；系数为gcsim：360+0.5×durationFrames。raw hold1仅360f/start51、hold2仅361f（未进最终表），只是1/2帧极小探针，不是动态范围证据。'),
    ],
    source: 'talent+gcsim',
  },
  '早柚/1200': {
    action: 'skill', expectRaw: '14:360',
    notes: [
      CN('source', '点按E固定6.00秒（360帧，施放后14帧起算）；gcsim/raw一致。长按随持续时长变化，见另一列。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '绮良良/1587': {
    action: 'skill', expectRaw: '15:480',
    mode: 'dynamic',
    // v0.43：开始延时=14+按住帧数，hold 最小 1 → 最小开始延时 15 帧。
    start: { kind: 'event', label: '猫箱急件效果结束时（越久冷却越长）', probeFrame: 15, minFrame: 15 },
    duration: {
      kind: 'dynamic', minFrame: 480, maxFrame: 720, autoFrame: null,
      rangeText: '8.00～12.00秒（480 + floor(按住帧数/30)×12 帧）',
    },
    notes: [
      CN('condition', '长按：猫箱急件效果结束时才进入冷却；按住1–600帧（最长10秒），每按住30帧冷却增加12帧，最高720帧=12.00秒。点按固定8.00秒（另列）。'),
      CN('source', '机制强：天赋“效果结束时进入冷却；持续时间越长冷却越长”；系数为gcsim：480+floor(duration/30)×12。raw hold1/hold2均480f，是极小探针，不是动态范围证据。'),
    ],
    source: 'talent+gcsim',
  },
  '绮良良/1589': {
    action: 'skill', expectRaw: '12:480',
    notes: [
      CN('source', '点按E固定8.00秒（480帧，施放后12帧起算）；gcsim/raw一致。长按随持续时长变化，见另一列。'),
    ],
    source: CN_FIXED_TALENT,
  },

  // ===== B 类：基础值保留，必须带条件减CD/重置/未实现说明 =====
  '班尼特/365': {
    action: 'skill', expectRaw: '43:360',
    notes: [
      CN('modifier', '基础值已含A1静态−20%。在班尼特Q「美妙旅程」领域内再−50%：长按一档为3.00秒（180帧）、点按为2.00秒（120帧）、长按二档为4.00秒（240帧）。'),
      CN('source', '天赋A1静态−20% + A4领域内−50%；gcsim已实现两层；raw只采到领域外值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '班尼特/366': {
    action: 'skill', expectRaw: '110:480',
    notes: [
      CN('modifier', '基础值已含A1静态−20%。在班尼特Q「美妙旅程」领域内再−50%：长按二档为4.00秒（240帧）、点按为2.00秒（120帧）、长按一档为3.00秒（180帧）。'),
      CN('source', '天赋A1/A4与gcsim一致；raw为领域外值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '班尼特/367': {
    action: 'skill', expectRaw: '14:240',
    notes: [
      CN('modifier', '基础值已含A1静态−20%。在班尼特Q「美妙旅程」领域内再−50%：点按为2.00秒（120帧）、长按一档为3.00秒（180帧）、长按二档为4.00秒（240帧）。'),
      CN('source', '天赋A1/A4与gcsim一致；raw为领域外值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '阿蕾奇诺/524': {
    action: 'skill', expectRaw: '16:1800',
    notes: [
      CN('modifier', '红死之宴状态下普攻消耗生命之契时，每次使E冷却缩短0.80秒（48帧），每0.03秒至多1次；Q「厄月将升」后约1.78秒（107帧）清空E冷却。'),
      CN('source', '天赋+gcsim：ReduceActionCooldown(skill,0.8×60)与Q后Reset已实现；raw只显示基础30秒，不反映减CD/清空。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '雷泽/843': {
    action: 'skill', expectRaw: '52:491',
    notes: [
      CN('modifier', '基础帧已含A1静态−18%；Q「雷牙」施放时重置E冷却。gcsim取整得295/491帧（数学值295.2/492帧），本表保留原始帧。'),
      CN('source', '天赋A1/Q与gcsim一致；raw只反映静态值，Q重置未在raw体现。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '雷泽/844': {
    action: 'skill', expectRaw: '52:491',
    notes: [
      CN('modifier', '基础帧已含A1静态−18%；Q「雷牙」施放时重置E冷却。带“雷牙”状态采样不会改变基础冷却；gcsim取整295/491帧（数学295.2/492帧）。'),
      CN('source', '天赋A1/Q与gcsim一致；raw只反映静态值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '雷泽/846': {
    action: 'skill', expectRaw: '30:295',
    notes: [
      CN('modifier', '基础帧已含A1静态−18%；Q「雷牙」施放时重置E冷却。gcsim取整得295/491帧（数学值295.2/492帧）。'),
      CN('source', '天赋A1/Q与gcsim一致；raw只反映静态值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '雷泽/847': {
    action: 'skill', expectRaw: '31:295',
    notes: [
      CN('modifier', '基础帧已含A1静态−18%；Q「雷牙」施放时重置E冷却。带“雷牙”状态采样不改变基础冷却；gcsim取整295/491帧（数学295.2/492帧）。'),
      CN('source', '天赋A1/Q与gcsim一致；raw只反映静态值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '优菈/119': {
    action: 'skill', expectRaw: '46:600',
    notes: [
      CN('modifier', 'C0 E冷却基础值：点按4.00秒/长按10.00秒。Q「凝浪之光剑」施放时重置E冷却；C2会把长按改为4.00秒，不属本表C0。'),
      CN('source', '天赋：Q重置E；gcsim Reset已实现；raw为静态基础值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '优菈/121': {
    action: 'skill', expectRaw: '16:240',
    notes: [
      CN('modifier', 'C0 E冷却基础值：点按4.00秒/长按10.00秒。Q「凝浪之光剑」施放时重置E冷却；C2长按改4.00秒不属本表。'),
      CN('source', '天赋：Q重置E；gcsim Reset已实现；raw为静态基础值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '嘉明/508': {
    action: 'skill', expectRaw: '4:360',
    notes: [
      CN('modifier', 'Q召唤的猊兽·文仔回场并成功与嘉明会合时，刷新E冷却。'),
      CN('source', '天赋+gcsim：会合回调ResetActionCooldown(skill)已实现；raw只显示基础值。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '八重神子/942': {
    action: 'skill', expectRaw: '16:240',
    notes: [
      CN('modifier', '施放Q时每摧毁一株杀生樱，重置一次E冷却。'),
      CN('source', '天赋A1+gcsim：Q重置已实现；raw只显示基础4秒。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '多莉/966': {
    action: 'skill', expectRaw: '16:540',
    notes: [
      CN('modifier', 'A1：与灯中幽精相连的角色触发指定反应后，E冷却−1.00秒（60帧）。'),
      CN('source', '天赋A1+gcsim：ReduceActionCooldown(skill,60帧)已实现；raw只显示基础9秒。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '诺艾尔/1439': {
    action: 'skill', expectRaw: '6:1440',
    notes: [
      CN('modifier', 'A4：普通攻击或重击累计命中4次后，E冷却−1.00秒（60帧）。'),
      CN('source', '天赋A4+gcsim：ReduceActionCooldown(skill,60帧)已实现；raw只显示基础24秒。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '旅行者（雷）/1779': {
    action: 'skill', expectRaw: '20:810',
    notes: [
      CN('modifier', 'A1：其他角色拾取雷影剑产生的丰穰勾玉时，每次使E冷却−1.50秒（90帧/枚）。'),
      CN('source', '天赋A1+gcsim：按拾取勾玉数ReduceActionCooldown(skill,90×枚数)已实现；raw只显示基础13.50秒。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '基尼奇/1711': {
    action: 'skill', expectRaw: '9:1080',
    notes: [
      CN('unimplemented', '天赋：若「悬猎·游骋高狩」施放时身边没有敌人且没有可攻击物，将改为空中摆荡，并使冷却缩短60% → 7.20秒（432帧）；另有特殊交互不进入冷却。gcsim/raw未实现该分支。'),
      CN('condition', '当前18.00秒（1080帧）仅是有目标/可攻击物时的基础冷却；无目标钩空实际更短，不能把18秒当任意场景真值。'),
      CN('source', '天赋原文（强）；gcsim skill.go固定skillCD=18×60且从未按无目标分支减CD，raw始终有木桩；7.20秒由−60%算得，仅来源注释，不是raw实测。'),
    ],
    source: 'talent（gcsim未实现）',
  },
  '瓦雷莎/1057': {
    action: 'burst', expectRaw: '0:1080',
    notes: [
      CN('condition', '普通Q冷却18.00秒（1080帧）。特殊Q「角力搏摔」（另列）在极限驱动状态下可施放并可直接无视Q冷却；不是Q永久无CD。'),
      CN('source', '天赋：极限驱动状态无视元素爆发冷却；gcsim/runtime已有对应条件；普通Q仍18秒。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '瓦雷莎/1058': {
    action: 'burst', expectRaw: '',
    mode: 'none',
    start: { kind: 'none', label: '条件许可' },
    duration: { kind: 'none', text: '不新触发（特殊Q无视Q冷却）' },
    notes: [
      CN('condition', '特殊Q「角力搏摔」仅在极限驱动状态下可施放，并可无视Q冷却；这不是Q永久无CD，也不改变普通Q的18.00秒。'),
      CN('source', '天赋条件机制+gcsim/runtime；raw无独立冷却记录。'),
    ],
    source: 'talent+gcsim',
  },
  '菈乌玛/1721': {
    action: 'skill', expectRaw: '13:720',
    notes: [
      CN('info', 'E本身固定12.00秒（720帧），不参与被动减CD。被动2缩短的是重击「灵使化形」的冷却（每点元素精通0.02%，至多20%），不属于E冷却。'),
      CN('source', '天赋原文：减CD对象为重击灵使化形；gcsim charge.go实现重击CD；E固定12秒与raw一致。重击冷却按旧约定不在本表显示。'),
    ],
    source: CN_FIXED_TALENT,
  },
  '菈乌玛/1723': {
    action: 'skill', expectRaw: '13:720',
    notes: [
      CN('info', 'E本身固定12.00秒（720帧），不参与被动减CD。被动2只缩短重击「灵使化形」的冷却（每点元素精通0.02%，至多20%）。'),
      CN('source', '天赋原文：减CD对象为重击灵使化形；gcsim charge.go实现重击CD；E固定12秒与raw一致。'),
    ],
    source: CN_FIXED_TALENT,
  },

  // ===== D/U 类：天赋分档未被 gcsim/raw 正确区分 =====
  '法尔伽/1383': {
    action: 'skill', expectRaw: '39:960',
    mode: 'conditional',
    start: { kind: 'frame', frame: 39 },
    duration: {
      kind: 'options',
      options: [
        { when: '点按', frame: 960 },
        { when: '长按', frame: 480 },
      ],
    },
    notes: [
      CN('condition', 'E按施放方式分档：点按16.00秒（960帧），长按8.00秒（480帧）；不是同一动作的最小/最大。起算39帧为gcsim/raw普通E探针值。'),
      CN('source', '天赋combat2分列点按(param19)/长按(param20)/四风将起(param18)三个独立冷却标签；外部17173攻略表列点按16.0秒、长按8.0秒（长按数值为中高外站证据）。gcsim skillCD=16×60、不读hold；raw hold1/hold2/无参均960帧：长按被模型算成16秒，是错的。'),
      CN('modifier', '被动3：大世界里每有一名蒙德角色，长按E「烈风终坠」冷却缩短5%；在秘境、征讨领域、深境螺旋中无效；gcsim未实现该团队减CD。'),
      CN('unimplemented', 'gcsim未实现点按/长按分档（长按也16秒）；长按8.00秒依据天赋分档+外站，不是gcsim/raw实测；raw 960原始帧保留审计。'),
    ],
    source: 'talent+external；gcsim未实现分档',
    evidenceNote: '天赋分列点按/长按/四风将起CD；gcsim仅固定16s且不读hold；raw hold1/hold2/无参均960f；外站17173点按16.0s、长按8.0s。',
  },
  '法尔伽/1385': {
    action: 'skill', expectRaw: '',
    mode: 'fixed', start: { kind: 'frame', frame: 39 }, duration: { kind: 'fixed', frame: 660 },
    notes: [
      CN('condition', '特殊E「四风将起」是独立特殊E冷却11.00秒（660帧，gcsim在施放后39帧起算）；不是普通E的16/8秒，也不是Q冷却。'),
      CN('source', 'gcsim实现：fourWindsCD=11×60；四风将起在+39帧SetCD(ActionSpecialSkill,660帧)。天赋有“四风将起冷却时间”独立标签。raw/TL未匹配该动作（rawMatch=unmatched，无skill/burst冷却记录），rawCooldown为空仅审计；不伪造raw帧证据。'),
    ],
    source: 'gcsim+talent标签（raw未匹配）',
    evidenceNote: 'TL1385 rawMatch=unmatched，raw无special-skill动作冷却记录；11秒(660f)+39f来自gcsim fourWinds实现，天赋有独立四风将起CD标签；rawCooldown为空。',
  },
  '爱可菲/247': {
    action: 'skill', expectRaw: '22:900',
    mode: 'conditional',
    start: { kind: 'frame', frame: 22 },
    duration: {
      kind: 'options',
      options: [
        { when: '点按', frame: 900 },
        { when: '长按', frame: null, text: '待核实（gcsim按15秒计算，未证实）' },
      ],
    },
    notes: [
      CN('condition', '天赋combat2明确区分点按冷却(param6)与长按冷却(param7)，二者是不同分支；点按15.00秒（900帧）有gcsim+外站攻略确认；长按数值本地无来源，不能证明也是15秒。'),
      CN('source', 'gcsim实现：skillCD=900帧，Skill()只读p["travel"]、不读hold，所有hold1/hold2/无参raw记录均22/900帧——它把长按折叠成同一CD，不等于游戏真值。外站4399攻略只确认战技CD15秒（点按模式）。'),
      CN('unimplemented', '长按冷却：待实测/待补源（当前不伪造数值，也不把gcsim统一的15秒写成已核实真值）；raw保留hold1/2/无参900帧审计。'),
    ],
    source: 'talent+gcsim+external；长按待核实',
    evidenceNote: '天赋分列点按/长按冷却标签；gcsim固定900f且不读hold；raw hold1/hold2/无参均900f；外站只确认点按15s。',
  },
  '夏洛蒂/221': {
    action: 'skill', expectRaw: '110:1080',
    notes: [
      CN('condition', '长按一档当前按18.00秒（1080帧）展示，这是gcsim/外站满画幅值；天赋另列“冷却时间(param9，12秒)”与“最大画幅施放冷却时间(param10，18秒)”，描述明确达到最大画幅后施放冷却更长。'),
      CN('unimplemented', '待实测：未满画幅短长按是否也为18.00秒，本地无法定论（gcsim对任意hold>0一律按1080帧，不判最大画幅；外站称点按12秒、长按/满画幅18秒）。当前保留18.00秒并标注“满画幅/长按值；未满画幅档待核实”，不伪造“未满画幅=12秒”。'),
      CN('modifier', 'A1：击败带「聚焦印象」的敌人时，E冷却−2.00秒（120帧），每12秒至多4次。'),
      CN('source', 'gcsim：skillHoldCD=1080、skillPressCD=720，任意hold>0都1080，raw hold1(111f起手/start110)/hold2均1080；外站九游/BiliGame给点按12秒、长按/满18秒；U待实测。'),
    ],
    source: 'talent+external；gcsim未判满画幅（U待实测）',
    evidenceNote: 'raw hold1=start110/duration1080、hold2也1080；gcsim任意hold>0按1080不判满画幅；天赋最大画幅CD更长；未满画幅档待实测。',
  },
  '夏洛蒂/223': {
    action: 'skill', expectRaw: '29:720',
    notes: [
      CN('modifier', 'A1：击败带「聚焦印象」的敌人时，E冷却−2.00秒（120帧），每12秒至多4次。'),
      CN('source', '点按E固定12.00秒（720帧，施放后29帧起算）；天赋+gcsim/raw一致；A1减CD未在raw反映。'),
    ],
    source: CN_FIXED_TALENT,
  },

  // ===== 非展示类（普通攻击/重击）：只为多raw显式定性，参考表不渲染其冷却 =====
  '玛拉妮/759': {
    action: 'charge', expectRaw: '0:360,198:360',
    mode: 'none',
    start: { kind: 'none' }, duration: { kind: 'none', text: '普通攻击/重击表不显示冷却' },
    notes: [
      CN('info', '普通攻击/重击表按旧约定不显示冷却。两条type=skill的360帧记录是E在夜魂结束时的延迟触发，不是重击自己的冷却；raw保留仅审计。'),
    ],
    source: 'raw',
  },
  '伊法/1343': {
    action: 'charge', expectRaw: '113:450,473:450',
    mode: 'none',
    start: { kind: 'none' }, duration: { kind: 'none', text: '普通攻击/重击表不显示冷却' },
    notes: [
      CN('info', '普通攻击/重击表按旧约定不显示冷却。两条type=skill的450帧记录是E在夜魂结束时的延迟触发，不是重击自己的冷却；raw保留仅审计。'),
    ],
    source: 'raw',
  },
});

function cooldownRawKey(a) {
  return a.rawCooldowns.map((r) => `${r.start}:${r.duration}`).join(',');
}

/** 唯一语义解析入口；导出供回归测试验证“多 raw 无 override 必须报错”。 */
export function resolveCooldownSpec(a, overrides = COOLDOWN_SPEC_OVERRIDES) {
  const key = `${a.character}/${a.tlIndex}`;
  const ov = overrides[key];
  const rawKey = cooldownRawKey(a);
  const isDisplay = a.category === 'skill' || a.category === 'burst';
  if (ov) {
    if (ov.action && ov.action !== a.a) {
      throw new Error(`冷却 override 键错位：${key} 期望动作 ${ov.action}，实际 ${a.a}`);
    }
    const expectRaw = Object.prototype.hasOwnProperty.call(ov, 'expectRaw') ? ov.expectRaw : '';
    if (rawKey !== expectRaw) {
      throw new Error(`冷却 override 原始帧变更：${key} 期望 ${expectRaw || '∅'}，实际 ${rawKey || '∅'}`);
    }
    const { action: _action, expectRaw: _expectRaw, evidenceNote: _evidenceNote, ...spec } = ov;
    if (!spec.mode) {
      if (a.rawCooldowns.length !== 1) throw new Error(`冷却 override 未指定 mode 且 raw 非单条：${key}`);
      const r = a.rawCooldowns[0];
      spec.mode = 'fixed';
      spec.start = { kind: 'frame', frame: r.start };
      spec.duration = { kind: 'fixed', frame: r.duration };
    }
    if (!Array.isArray(spec.notes)) spec.notes = [];
    if (!spec.source) spec.source = 'raw';
    if (_evidenceNote) spec.evidenceNote = _evidenceNote;
    return spec;
  }
  if (a.rawCooldowns.length > 1) {
    throw new Error(`多条原始冷却记录缺少 cooldownSpec override（禁止按族取 min/max）：${key} ${a.character} ${a.label} raw=${rawKey}`);
  }
  if (!isDisplay) return null;
  if (a.rawCooldowns.length === 0) {
    return { mode: 'none', start: { kind: 'none' }, duration: { kind: 'none' }, notes: [], source: 'raw' };
  }
  const r = a.rawCooldowns[0];
  return {
    mode: 'fixed',
    start: { kind: 'frame', frame: r.start },
    duration: { kind: 'fixed', frame: r.duration },
    notes: [],
    source: 'raw',
  };
}

function rawCooldownEvidenceOf(a, selectedRaw, spec) {
  const raw = (selectedRaw && Array.isArray(selectedRaw.cooldowns) ? selectedRaw.cooldowns : []).map((c) => ({
    type: c.type ?? null,
    startDelay: c.start_delay ?? null,
    duration: c.duration ?? null,
    modifiedDuration: c.modified_duration ?? null,
    startOrigin: c.start_origin ?? null,
    durationOrigin: c.duration_origin ?? null,
  }));
  const ev = {
    rawMatch: a.rawMatch,
    selectedRawParams: selectedRaw && selectedRaw.params ? { ...selectedRaw.params } : null,
    rawCooldownCount: raw.length,
    rawCooldowns: raw,
  };
  if (spec && spec.evidenceNote) ev.note = spec.evidenceNote;
  return ev;
}

function extractEffects(t, statusKeys, statuses) {
  const byKey = new Map();
  for (const e of t.ef || []) {
    if (Number(e[5]) === 1) continue;
    const key = statusKeys[Number(e[0])];
    const info = statuses[key];
    if (!info) throw new Error(`TL 状态不存在：${t.c}/${t.a} sid=${e[0]} key=${key}`);
    const cat = String(info.cat || '');
    if (cat === '其他' || /^C[1-6]$/.test(cat) || info.kind === 'icd') continue;
    const start = Number(e[1]);
    if (!Number.isFinite(start)) throw new Error(`效果 start 非数字：${key}`);
    const old = byKey.get(key);
    if (!old || start < old.start) {
      byKey.set(key, { key, cat, name: String(info.n || key), start });
    }
  }
  return [...byKey.values()].sort((a, b) => a.start - b.start || a.cat.localeCompare(b.cat) || a.key.localeCompare(b.key));
}

function extractHit(t, abilities) {
  let hit = null;
  for (const h of t.hm || []) {
    const snap = Number(h[0]), dmg = Number(h[1]);
    const ability = String(abilities[Number(h[2])] || '');
    if (!Number.isFinite(snap) || !Number.isFinite(dmg) || snap < 0 || dmg < 0) continue;
    if (ability.includes('(0 dmg)')) continue;
    if (hit === null || snap < hit) hit = snap;
  }
  return hit;
}

/** 与 extractHit 完全同一套 TL.hm 有效项过滤，只把最小值换成最大值（同取 snapshot_delay）。 */
function extractLastHit(t, abilities) {
  let last = null;
  for (const h of t.hm || []) {
    const snap = Number(h[0]), dmg = Number(h[1]);
    const ability = String(abilities[Number(h[2])] || '');
    if (!Number.isFinite(snap) || !Number.isFinite(dmg) || snap < 0 || dmg < 0) continue;
    if (ability.includes('(0 dmg)')) continue;
    if (last === null || snap > last) last = snap;
  }
  return last;
}

/** TL_HOLD 某一族中 hold 数值最大的一档参数串（如 hold=2）；没有合法 hold 档返回 ''。 */
function maxHoldParam(tlHold, name, kind) {
  const tiers = (tlHold && tlHold[name] && Array.isArray(tlHold[name][kind])) ? tlHold[name][kind] : [];
  let best = '', bestN = -Infinity;
  for (const tier of tiers) {
    const m = /^hold=(\d+)$/.exec(String((tier && tier.p) || ''));
    if (!m) continue;
    const n = Number(m[1]);
    if (n > bestN) { bestN = n; best = tier.p; }
  }
  return best;
}

/** TL_META 的 skill hold 模型；找不到时返回 ''（不误判为 duration）。 */
function skillHoldModel(tl, name) {
  const detail = tl && tl.TL_META && tl.TL_META.stats && tl.TL_META.stats.hold && tl.TL_META.stats.hold.tiersDetail;
  if (!Array.isArray(detail)) return '';
  const row = detail.find((x) => x && x.c === name && x.a === 'skill');
  return row ? String(row.model || '') : '';
}

/**
 * v0.41 末次行资格（与用户确认口径一致）：
 * - 全部 charge（含七相一闪、梦想一心、月露重击、苍噬、短重击等条件变体）；
 * - aim 的 TL_HOLD 最大 hold 档（无蓄力与一段/二段中非最大档不算）；
 * - skill 的 TL_HOLD 最大 hold 档，且 skill hold 模型不是随按住时长平移的 duration。
 */
function isLastHitEligible(tl, t) {
  const p = t.p || '';
  if (t.a === 'charge') return true;
  if (t.a === 'aim') return p !== '' && p === maxHoldParam(tl.TL_HOLD, t.c, 'aim');
  if (t.a === 'skill') {
    return p !== '' && skillHoldModel(tl, t.c) !== 'duration' && p === maxHoldParam(tl.TL_HOLD, t.c, 'skill');
  }
  return false;
}

function extractTransitions(t) {
  const o = {};
  for (const [k, idx] of Object.entries(TRANSITION_INDEX)) {
    const v = Array.isArray(t.f) ? Number(t.f[idx]) : NaN;
    o[k] = Number.isFinite(v) ? v : null;
  }
  return o;
}

/**
 * 每个角色实际可用的后接目标动作族（只认 TL_CHARS.actions 指向的可用变体）。
 *
 * TL 的 frames.to_* 对“角色没有的目标”也会填一个数字，例如弓手的 to_charge 常等于
 * 自身 animation_length；它只是占位帧，不能据此认为角色拥有重击。
 * 瞄准则不同：弓手的武器类能力就是可瞄准/蓄力瞄准，像莉奈娅这类 TL/raw 暂未拆出
 * 独立 aim 变体行的弓手，后接瞄准也不能被误删。
 * 此外 `swap`（换人）由队伍提供，不属于角色动作族；低空/高空下落允许由本动作的
 * airborne 实测窗口提供依据（见下方 findPlungeWindow），不能只按 TL 动作族一刀切。
 */
function availableTargetFamilies(tl) {
  const out = new Map();
  for (const [name, ck] of Object.entries(tl.TL_CHARS || {})) {
    const set = new Set();
    for (const idx of (ck && ck.actions) || []) {
      const a = tl.TL_ACTIONS[idx];
      if (a && TRANSITION_KEYS.includes(a.a)) set.add(a.a);
    }
    if (String((ck && ck.wp) || '').toLowerCase() === 'bow') set.add('aim');
    out.set(name, set);
  }
  return out;
}

function fallbackData({ tlNoTimeline, genshinRoot, avatars }) {
  const talentsDir = path.join(genshinRoot, 'data/ChineseSimplified/talents');
  const statsFile = path.join(genshinRoot, 'data/stats/talents.json');
  const stats = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
  const files = fs.readdirSync(talentsDir).filter((f) => f.endsWith('.json')).sort();
  const pages = new Map();
  for (const f of files) {
    const obj = JSON.parse(fs.readFileSync(path.join(talentsDir, f), 'utf8'));
    if (tlNoTimeline.includes(obj.name)) pages.set(obj.name, { key: f.slice(0, -5), obj });
  }
  const avatarByName = new Map((avatars || []).map((a) => [a.name, a]));
  const asciiSlug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const cooldownFrames = (page, combat) => {
    const node = page.obj[combat];
    if (!node) return null;
    const label = (node.attributes && node.attributes.labels || []).find((x) => String(x).split('|')[0].includes('冷却'));
    if (!label) return null;
    const m = /\{param(\d+):/.exec(label);
    if (!m) return null;
    const row = page.key && stats[page.key] && stats[page.key][combat];
    const val = row && row[`param${m[1]}`];
    const sec = Array.isArray(val) ? val[9] : val;
    const num = Number(sec);
    return Number.isFinite(num) ? Math.round(num * 60) : null;
  };
  const out = {};
  for (const name of tlNoTimeline) {
    const page = pages.get(name);
    const av = avatarByName.get(name);
    const gk = page ? page.key : asciiSlug((av && (av.alias || []).find((x) => /^[\x20-\x7e]+$/.test(x))) || name);
    if (!page) {
      out[name] = {
        gk,
        unavailable: true,
        cooldowns: { skill: null, burst: null },
        reason: 'genshin-db 无该角色天赋页；无可用冷却数据',
      };
      continue;
    }
    const skill = cooldownFrames(page, 'combat2');
    const burst = cooldownFrames(page, 'combat3');
    if (skill === null && burst === null) {
      out[name] = { gk, unavailable: true, cooldowns: { skill: null, burst: null }, reason: 'genshin-db 天赋页缺少冷却字段' };
    } else {
      out[name] = { gk, unavailable: false, cooldowns: { skill, burst } };
    }
  }
  return out;
}

export function buildDataset(opts = DEFAULT_ARGS()) {
  opts = { ...DEFAULTS, ...(opts || {}) };
  const gcsimDir = path.resolve(opts.gcsim);
  const dataDir = path.join(gcsimDir, 'data');
  // v4.3：莉奈娅特殊E由隔离探针重提，不能再用 v4.2 混有露米周期命中的旧 raw E 做归属。
  const linneaSpecial = JSON.parse(fs.readFileSync(path.join(dataDir, 'special_mechanics', 'linnea_v43.json'), 'utf8'));
  const genshinRoot = path.resolve(opts.genshin);
  const timelineFile = path.resolve(opts.timeline);
  const avatarsFile = path.resolve(opts.avatars);
  const tl = loadTimeline(timelineFile);
  const avatars = loadAvatars(avatarsFile);
  const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'));
  const fps = Number(index.fps || 60);
  if (fps !== 60) throw new Error(`fps 口径变化：${fps}，本生成器按 60fps 实现`);

  const rawCache = new Map();
  const rawByChar = new Map();
  for (const gk of new Set(Object.values(tl.TL_CHARS).map((x) => x.gk))) {
    rawByChar.set(gk, readRawCharacter(dataDir, gk, rawCache));
  }

  const rawActionsByGk = new Map();
  for (const gk of rawByChar.keys()) {
    const c = rawByChar.get(gk);
    const groups = new Map();
    (c.actions || []).forEach((r, rawIndex) => {
      const key = tlKey(r.action, normalizedRawP(r.action, r.params), r.state || '', r.normal_index || 0, r.animation_length, r.can_queue_after);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ r, rawIndex, key });
    });
    rawActionsByGk.set(gk, { groups, all: c.actions || [] });
  }

  const particleRows = parseCsv(fs.readFileSync(path.join(dataDir, 'particles.csv'), 'utf8'));
  const summaryFile = path.join(dataDir, 'normal_cancel_summary.csv');
  const summaryRows = fs.existsSync(summaryFile) ? parseCsv(fs.readFileSync(summaryFile, 'utf8')) : [];
  const airborneInfo = loadAirborneRows(dataDir);
  const resourceEventMeta = loadResourceEventMeta(dataDir);

  const candidateActions = [];
  const rawSelection = new Map();
  const rawCandidatesByTl = new Map();
  const eventStore = {
    rawResourceRows: 0, activeResourceRows: 0, uniqueResourceEvents: 0,
    duplicateResourceRows: 0, ignoredResourceKindRows: 0,
  };
  const particleStats = {
    sourceRows: particleRows.length, ownerUniqueRows: 0, ownerAmbiguousRows: 0,
    ownerUnmappedRows: 0, dedupedRows: 0, attachedEvents: 0,
    byTriggerKind: {}, unassigned: [],
  };
  tl.TL_ACTIONS.forEach((t, tlIndex) => {
    const ck = tl.TL_CHARS[t.c];
    if (!ck) throw new Error(`TL_CHARS 缺少角色：${t.c}`);
    const gk = ck.gk;
    const rawObj = rawByChar.get(gk);
    const rawBag = rawActionsByGk.get(gk);
    const canon = tlKey(t.a, t.p || '', t.st || '', t.ni || 0, t.al, t.cq);
    const cand = t.lumiStage ? [] : (rawBag.groups.get(canon) || []).slice();
    let candidates = cand.map((x) => x.r);
    let matchedBy = t.lumiStage ? 'specialCurated' : (candidates.length ? 'exact' : '');
    if (!candidates.length && t.a === 'aim' && !t.p) {
      const alt = tlKey('aim', 'hold=0', t.st || '', t.ni || 0, t.al, t.cq);
      candidates = (rawBag.groups.get(alt) || []).map((x) => x.r);
      if (candidates.length) matchedBy = 'aimHold0Normalized';
    }
    if (!candidates.length) {
      const loose = rawBag.all.filter((r) =>
        r.action === t.a && normalizedRawP(r.action, r.params) === (t.p || '') &&
        (r.state || '') === (t.st || '') && (r.normal_index || 0) === (t.ni || 0) &&
        r.animation_length == null);
      candidates = loose;
      if (candidates.length) matchedBy = 'fallbackIgnoringAnimationLength';
    }
    const selectedRaw = chooseRawCandidate(t, candidates, tl.TL_STATUS_KEYS);
    rawSelection.set(tlIndex, selectedRaw);
    rawCandidatesByTl.set(tlIndex, candidates);

    const cdEntries = parseCooldownEntries(t.cd);
    const firstHit = extractHit(t, tl.TL_ABILITIES);
    const action = {
      character: t.c,
      id: `tl:${String(tlIndex).padStart(4, '0')}|${fmtInternalLabel(t)}`,
      category: displayCategory(t.a),
      label: '',
      labelPending: false,
      a: t.a,
      params: candidates[0] && candidates[0].params ? { ...candidates[0].params } : {},
      paramText: t.p || '',
      state: t.st || '',
      normalIndex: t.ni || 0,
      animationLength: t.al ?? null,
      canQueueAfter: t.cq ?? null,
      tlIndex,
      tlKey: canon,
      rawKey: canon,
      rawKeys: uniqSorted(candidates.map((r) => tlKey(r.action, normalizedRawP(r.action, r.params), r.state || '', r.normal_index || 0, r.animation_length, r.can_queue_after))),
      rawMatch: matchedBy || 'unmatched',
      rawProbe: selectedRaw ? selectedRaw.probe === true : false,
      conditionKeys: uniqSorted((t.sc || []).flatMap((set) => (set || []).map((i) => tl.TL_STATUS_KEYS[i]))),
      conditions: [],
      hit: firstHit,
      effects: extractEffects(t, tl.TL_STATUS_KEYS, tl.TL_STATUSES),
      energyConsume: null,
      particleGain: null,
      resourceConsume: [],
      resourceGain: [],
      rawCooldown: cdEntries[0] || null,
      rawCooldowns: cdEntries,
      transitions: extractTransitions(t),
    };
    // v0.41：可选末次 hitmark（仅资格列且严格晚于首击才写键）；不改 hit，其余记录省略 lastHit。
    if (isLastHitEligible(tl, t)) {
      const lastHit = extractLastHit(t, tl.TL_ABILITIES);
      if (firstHit !== null && lastHit !== null && lastHit > firstHit) action.lastHit = lastHit;
    }
    action.lumiStage = t.lumiStage || '';
    // 仅用于判定/审计：TL_META.variantHoldTier 给 raw params 无 hold 的瞄准别名标出真实默认档位。
    // 参考表不展示这些别名行，而是把它们对应的 hold=1/2 正式档位各显示一次。
    if (t.a === 'aim') action.aimDefaultTier = t.ht ? Number(t.ht) : null;
    action.variantMarker = action.lumiStage
      ? 'lumi:' + action.lumiStage
      : (v035BranchMarker(t) || variantMarker(t.c, action, candidates));

    // 元素能量消耗：只取 drain；同签名 raw 多候选时用 chooseRawCandidate 消歧。
    if (selectedRaw) {
      const rawRes = selectedRaw.special_resources || [];
      const consumeEvs = dedupeResourceEvents(rawRes, new Set(['consume']), 'consume');
      const acquireEvs = dedupeResourceEvents(rawRes, new Set(['gain', 'enter']), 'acquire');
      const drains = dedupeEvents(
        (selectedRaw.energy || []).filter((x) => x.kind === 'drain'),
        ['start_delay', 'amount', 'source'],
      );
      action.energyConsume = summarize(drains.map((x) => x.start_delay));
      action.resourceConsume = summarizeResourceEvents(consumeEvs);
      action.resourceGain = summarizeResourceEvents(acquireEvs);
    }

    candidateActions.push(action);
  });

  // ---------- 有效档位过滤、同条件去重、中文主标题与短条件定稿 ----------
  const validity = {
    sourceActions: candidateActions.length,
    invalidSkillHolds: 0, excludedAim: 0, excludedWalk: 0,
    excludedPlaceholderNormal: 0,
    validBeforeDedupe: 0, dedupeCollapsed: 0,
  };
  const validActions = [];
  const skillHoldCache = new Map();
  for (const a of candidateActions) {
    const name = a.character;
    if (a.a === 'walk') { validity.excludedWalk++; continue; }
    // v4.3 / 用户确认：gcsim 莉奈娅普通攻击帧明确标 TODO: implement frames（占位），
    // 瞄准 Aimed() 直接未实现；占位普通攻击暂不上参考表，只在动作轴/审计 raw 中保留。
    // 她的按键替换期间按普攻实际进入特殊E（见三阶段），不能把占位 N1/N2/N3 当真实参考。
    if (name === '莉奈娅' && a.a === 'attack') { validity.excludedPlaceholderNormal++; continue; }
    let keep = true;
    if (a.a === 'skill' && a.paramText !== '') {
      if (!skillHoldCache.has(name)) skillHoldCache.set(name, holdParamSet(tl.TL_HOLD, name, 'skill'));
      keep = skillHoldCache.get(name).has(a.paramText);
      if (!keep) validity.invalidSkillHolds++;
    } else if (a.a === 'aim') {
      // 新口径：真实未蓄力瞄准（hold=0）补回“重击与下落攻击”表；一段/二段继续只认 TL_HOLD 白名单。
      // TL 的 p='' 且 aimDefaultTier=1/2 行是 raw 无 hold 的别名（同一蓄力档的重复观测），排除。
      if (a.paramText === 'hold=1' || a.paramText === 'hold=2') {
        keep = holdParamSet(tl.TL_HOLD, name, 'aim').has(a.paramText);
      } else if (a.paramText === '' && a.aimDefaultTier === null && Number(a.params && a.params.hold) === 0) {
        keep = true;
      } else {
        keep = false;
      }
      if (!keep) validity.excludedAim++;
    }
    if (keep) validActions.push(a);
  }
  validity.validBeforeDedupe = validActions.length;

  // 同一角色 + 同一基础形态（a+normalIndex+paramText）下条件集合相同的多条实测微差：
  // 属于探针/帧噪声，只保留最小 tlIndex 的一条。
  const dedupedActions = [];
  const sameConditionSeen = new Set();
  for (const a of validActions) {
    // variantMarker 只标记 v4.2 有 raw notes 证据的真实同条件分支（莉奈娅 tap/recast、沃雅妮莎 N1 windup）；
    // 其余旧角色的同条件多条仍视为探针/帧噪声折叠。
    const signature = JSON.stringify([a.character, a.a, a.normalIndex, a.paramText, a.conditionKeys.slice().sort(), a.variantMarker || '']);
    if (sameConditionSeen.has(signature)) { validity.dedupeCollapsed++; continue; }
    sameConditionSeen.add(signature);
    dedupedActions.push(a);
  }

  const actionGroups = new Map();
  for (const a of dedupedActions) {
    const gk = JSON.stringify([a.character, a.a, a.normalIndex, a.paramText]);
    if (!actionGroups.has(gk)) actionGroups.set(gk, []);
    actionGroups.get(gk).push(a);
  }

  const actions = [];
  const actionsByChar = new Map();
  const actionsByGk = new Map();
  const tlIndexToAction = new Map();
  const displayKeys = new Set();
  let multiGroups = 0;
  for (const group of actionGroups.values()) {
    const gs = group.slice().sort((x, y) => x.tlIndex - y.tlIndex);
    const sets = gs.map((x) => new Set(x.conditionKeys));
    const common = gs[0].conditionKeys.filter((k) => sets.every((s) => s.has(k)));
    // 优先条件集合等于组公共交集的候选（裸基线）；同为裸基线时，真实 recast 分支让位于 tap/基础分支
    // （莉奈娅 tap/recast 条件集合相同，需按“E技能（tap基准）在前、再次施放E技能在后”排列）。
    // 注意：若没有中性基线，该候选仍保留自身相对公共交集多出的条件，不伪装成无条件。
    const bare = (x) => x.conditionKeys.length === common.length && common.every((k) => x.conditionKeys.includes(k));
    let baseline = gs.find((x) => bare(x) && x.variantMarker !== 'skillRecast')
      || gs.find(bare);
    if (!baseline) baseline = gs[0];
    const ordered = [baseline, ...gs.filter((x) => x !== baseline)];
    // v0.35：芙宁娜两形态E、哥伦比娅两重击的既有行带场景状态键、新行是干净的 controls；
    // 按纯 conditionKeys 选 baseline 会把新行排到旧行前。两者均保留旧行在前、新增行在后。
    if ((gs[0].character === '芙宁娜' && gs[0].a === 'skill')
      || (gs[0].character === '哥伦比娅' && gs[0].a === 'charge')) {
      ordered.sort((x, y) => x.tlIndex - y.tlIndex);
    }
    if (gs.length > 1) multiGroups++;
    for (const a of ordered) {
      const sp = specialActionLabel(a.character, a);
      const label = sp.label || baseActionLabel(a.character, a, tl.TL_HOLD);
      if (!label) throw new Error(`动作主标题为空：tl${a.tlIndex} ${a.character}/${a.a}`);
      const labels = [];
      for (const zh of specialVariantConditions(a)) if (!labels.includes(zh)) labels.push(zh);
      for (const key of a.conditionKeys) {
        if (common.includes(key)) continue;
        if (sp.consumedKeys.includes(key)) continue;
        if (isConditionIgnored(a.character, a, key)) continue;
        const zh = conditionLabel(a.character, a, key, tl.TL_STATUSES);
        if (!labels.includes(zh)) labels.push(zh);
      }
      a.label = label;
      a.conditions = labels;
      a.labelPending = false;
      const displayKey = JSON.stringify([a.character, a.label, a.conditions.slice().sort()]);
      if (displayKeys.has(displayKey)) throw new Error(`主标题+条件不唯一：${a.character} ${a.label} [${a.conditions.join(' / ')}]`);
      displayKeys.add(displayKey);
      actions.push(a);
      tlIndexToAction.set(a.tlIndex, a);
      if (!actionsByChar.has(a.character)) actionsByChar.set(a.character, []);
      actionsByChar.get(a.character).push(a);
      const gk = tl.TL_CHARS[a.character].gk;
      if (!actionsByGk.has(gk)) actionsByGk.set(gk, []);
      actionsByGk.get(gk).push(a);
    }
  }

  // ---------- v4.3：莉奈娅特殊E的策展参考字段（外部隔离实测 + 源码） ----------
  // 通用 raw 归一化会把 Lumi 的周期攻击误当 E 本体命中、把 tap 与 recast 帧表对调。
  // 这里只在已由 lumiStage 标记的 3 条策展动作上覆写展示语义，其它所有角色/旧逻辑不变。
  {
    const stages = Object.fromEntries((linneaSpecial.stages || []).map((s) => [s.stage_id, s]));
    const curated = {
      fresh: {
        stage: stages['linnea.special_e.fresh'], display: 'E技能（起手）', hit: null,
        effects: [{
          key: 'linnea-super-power', cat: 'E', name: '露米·超厉害形态', start: 48,
          rowLabel: 'E · 露米·超厉害形态（窗口结束未再点按时）',
        }],
        particleGain: null, cooldown: { start: 78, duration: 1080 },
        keyTransitions: [{ label: '连续点按E键或普攻键→特殊E技能', frame: 13 }],
        note: '起手本身无直接命中；若无特殊E/普攻键重按，gcsim 在+48才以超厉害形态呼唤露米。48f窗口为源码FIXME占位；周期命中不属于本体。',
      },
      feed1to3: {
        stage: stages['linnea.special_e.recast_1to3'], display: '特殊E技能（投喂第1～3次）', hit: null,
        effects: [{
          key: 'linnea-super-power', cat: 'E', name: '露米·超厉害形态', start: 48,
          rowLabel: 'E · 露米·超厉害形态（窗口结束未再点按时）',
        }],
        particleGain: null, cooldown: { start: 78, duration: 1080 },
        keyTransitions: [{ label: '连续点按E键或普攻键→特殊E技能', frame: 13 }],
        note: 'E键或普攻键在48f重按窗口内等价进入本阶段，刷新窗口；#1~#3帧表相同，隐藏recastCount不同。此阶段无直接命中；停手后+48才进入超厉害形态，+78触发CD。',
      },
      ultimate: {
        stage: stages['linnea.special_e.recast_4_ultimate'], display: '特殊E技能（第4次·究极厉害形态）', hit: 31,
        effects: [
          { key: 'linnea-ultimate-form', cat: 'E', name: '露米·究极厉害形态（一击）', start: 31, rowLabel: 'E · 露米·究极厉害形态（一击）' },
          { key: 'linnea-standard-power', cat: 'E', name: '露米·普通厉害形态', start: 0, rowLabel: 'E · 露米·普通厉害形态（持续出击）' },
        ],
        particleGain: { first: 131, last: 1259, count: 3 }, cooldown: { start: 30, duration: 1080 },
        keyTransitions: [],
        note: '第4次特殊E（从起手算第5次按键）触发究极：+0进入普通厉害形态，+31究极一击（DirectLunarCrystallize快照），+30触发CD；普通形态露米+79起周期出击。周期命中不计作角色动作本体首次命中。',
      },
    };
    for (const a of actions) {
      if (!a.lumiStage) continue;
      const ref = curated[a.lumiStage];
      if (!ref || !ref.stage) throw new Error('莉奈娅策展阶段缺少候选：' + a.lumiStage);
      a.rawMatch = 'specialCurated';
      a.rawKey = 'curated:linnea:' + a.lumiStage;
      a.rawKeys = [a.rawKey];
      a.rawProbe = false;
      a.label = ref.display;
      a.conditions = [];
      a.conditionKeys = [];
      a.hit = ref.hit;
      a.effects = ref.effects.map((e) => ({ ...e }));
      a.energyConsume = null;
      a.particleGain = ref.particleGain ? { ...ref.particleGain } : null;
      a.resourceConsume = [];
      a.resourceGain = [];
      a.rawCooldown = ref.cooldown ? { ...ref.cooldown } : null;
      a.rawCooldowns = a.rawCooldown ? [{ ...a.rawCooldown }] : [];
      a.keyTransitions = (ref.keyTransitions || []).map((k) => ({ ...k }));
      a.linneaSpecial = {
        stageId: a.lumiStage, note: ref.note,
        keyMapping: ref.stage.input_keys, inputKeyEffects: ref.stage.input_key_effects,
        source: 'gcsim-extract/data/special_mechanics/linnea_v43.json',
        evidence: 'gcsim-extract/V43_LINNEA_REPORT.md',
      };
      a.energyConsume = null;
    }
  }

  // ---------- v0.37 冷却语义：cooldownSpec 唯一语义源；rawCooldown/rawCooldowns 仅审计 ----------
  // 禁止再按动作变体族聚合 min/max。多 raw 没有 override 会在 resolveCooldownSpec 中直接抛错。
  const usedCooldownOverrides = new Set();
  for (const a of actions) {
    const key = `${a.character}/${a.tlIndex}`;
    if (Object.prototype.hasOwnProperty.call(COOLDOWN_SPEC_OVERRIDES, key)) usedCooldownOverrides.add(key);
    a.cooldownSpec = resolveCooldownSpec(a);
    if (a.category === 'skill' || a.category === 'burst') {
      a.cooldownEvidence = rawCooldownEvidenceOf(a, rawSelection.get(a.tlIndex), a.cooldownSpec);
    }
  }
  const unusedCooldownOverrides = Object.keys(COOLDOWN_SPEC_OVERRIDES).filter((k) => !usedCooldownOverrides.has(k));
  if (unusedCooldownOverrides.length) {
    throw new Error(`冷却 override 未被任何最终动作使用（tlIndex/角色可能已变）：${unusedCooldownOverrides.join(', ')}`);
  }

  // 最终动作列的资源 raw 守恒（被剔除的候选不计入最终 stats）。
  const rawMatch = { exact: 0, aimHold0Normalized: 0, fallbackIgnoringAnimationLength: 0, specialCurated: 0, unmatched: 0 };
  for (const a of actions) {
    if (!(a.rawMatch in rawMatch)) throw new Error(`未知 rawMatch=${a.rawMatch}`);
    rawMatch[a.rawMatch]++;
    const selectedRaw = rawSelection.get(a.tlIndex);
    if (!selectedRaw) continue;
    const rawRes = selectedRaw.special_resources || [];
    const consumeEvs = dedupeResourceEvents(rawRes, new Set(['consume']), 'consume');
    const acquireEvs = dedupeResourceEvents(rawRes, new Set(['gain', 'enter']), 'acquire');
    const activeRows = rawRes.filter((e) => ['consume', 'gain', 'enter'].includes(e.kind)).length;
    eventStore.rawResourceRows += rawRes.length;
    eventStore.activeResourceRows += activeRows;
    eventStore.uniqueResourceEvents += consumeEvs.length + acquireEvs.length;
    eventStore.duplicateResourceRows += activeRows - consumeEvs.length - acquireEvs.length;
    eventStore.ignoredResourceKindRows += rawRes.length - activeRows;
  }

  // 粒子：所有 trigger_kind 都进入；先按 owner_variant_key 归 TL 变体，再按事件身份去重场景重复。
  const particleGroups = new Map();
  const particleEventsByTl = new Map();
  for (const p of particleRows) {
    const normalizedGk = p.character.startsWith('aether') ? `lumine${p.character.slice('aether'.length)}` : p.character;
    // particles.csv 对少数 raw 的 null 动画长写成字面量 None；与 rawKeys 的 null 对齐。
    const ownerKeys = String(p.owner_variant_key || '').split(',').map((x) => x.trim().replace('|anim=None|', '|anim=null|')).filter(Boolean);
    let hits = new Set();
    for (const k of ownerKeys) {
      // owner_variant_key 是 raw 签名；在该角色 TL 变体中找相同 rawKey/别名。
      const aliasKeys = [k];
      const parsed = splitTlKey(k);
      if (parsed && parsed.a === 'aim' && parsed.p === 'hold=0') {
        aliasKeys.push(tlKey('aim', '', parsed.state, parsed.ni, parsed.al, parsed.cq));
      }
      for (const action of actionsByGk.get(normalizedGk) || []) {
        if (action.rawKey === k || aliasKeys.includes(action.rawKey) || (action.rawKeys || []).includes(k)) hits.add(action.tlIndex);
      }
    }
    // v4.2 新角色同签名多分支（莉奈娅 E tap/recast）：若粒子行带 scenario，且命中的多个 TL 变体共享
    // 同一个 rawKey（旧数据的 ambiguous 通常是不同的 rawKey，不走这里），用 frames 选中的 raw 候选的
    // scenarios 进一步收敛；Lumi 2 只出现在 tap 的 scenarios → 可定位；Lumi 1 在两分支都出现 → 仍 ambiguous。
    if (hits.size > 1 && p.scenario) {
      const hitActions = [...hits].map((tlIndex) => tlIndexToAction.get(tlIndex)).filter(Boolean);
      if (hitActions.length > 1 && new Set(hitActions.map((a) => a.rawKey)).size === 1) {
        const byScenario = new Set();
        for (const a of hitActions) {
          const candidates = rawCandidatesByTl.get(a.tlIndex) || [];
          if (candidates.some((r) => rawMatchesTlFrames(r, a) && Array.isArray(r.scenarios) && r.scenarios.includes(p.scenario))) {
            byScenario.add(a.tlIndex);
          }
        }
        if (byScenario.size) hits = byScenario;
      }
    }
    if (hits.size === 1) {
      particleStats.ownerUniqueRows++;
      const tlIndex = [...hits][0];
      if (!particleGroups.has(tlIndex)) particleGroups.set(tlIndex, []);
      particleGroups.get(tlIndex).push(p);
    } else if (hits.size > 1) {
      particleStats.ownerAmbiguousRows++;
      particleStats.unassigned.push({ character: p.character, owner_variant: p.owner_variant, trigger_kind: p.trigger_kind, trigger_ability: p.trigger_ability, absorbed_at: Number(p.absorbed_at), reason: 'owner_variant_key 命中多个 TL 变体' });
    } else {
      particleStats.ownerUnmappedRows++;
      particleStats.unassigned.push({
        character: p.character, owner_variant: p.owner_variant, trigger_kind: p.trigger_kind,
        trigger_ability: p.trigger_ability, absorbed_at: Number(p.absorbed_at), owner_variant_key: p.owner_variant_key,
        reason: p.character.startsWith('aether')
          ? 'aether 性别变体：TL 只保留 Lumine 代表，男女动作帧签名不同，不能可靠映射'
          : 'owner_variant_key 无对应最终 TL 动作列（已剔除档位或无对应变体）',
      });
    }
  }
  for (const [tlIndex, rows] of particleGroups) {
    const seen = new Set();
    const events = [];
    for (const p of rows) {
      const k = [p.trigger_kind, p.trigger_ability, p.absorbed_at, p.element, p.drop_delay].join('\u0001');
      if (seen.has(k)) { particleStats.dedupedRows++; continue; }
      seen.add(k);
      events.push(p);
    }
    const action = tlIndexToAction.get(tlIndex);
    particleEventsByTl.set(tlIndex, events);
    action.particleGain = summarize(events.map((p) => p.absorbed_at));
    particleStats.attachedEvents += events.length;
    for (const p of events) particleStats.byTriggerKind[p.trigger_kind] = (particleStats.byTriggerKind[p.trigger_kind] || 0) + 1;
  }

  // ---------- 普攻取消异常：normal_cancel_summary.csv 的 compact variant ↔ raw 候选 ----------
  const summaryIndex = new Map();
  summaryRows.forEach((row, idx) => {
    const key = [row.character, Number(row.normal_index) || 0, row.variant].join('\u0001');
    if (!summaryIndex.has(key)) summaryIndex.set(key, []);
    summaryIndex.get(key).push({ idx, row });
  });
  const matchedSummaryIdx = new Set();
  for (const a of actions) {
    a.normalCancelEvidence = null;
    if (a.a !== 'attack') continue;
    const gk = tl.TL_CHARS[a.character].gk;
    const hits = new Map();
    for (const raw of rawCandidatesByTl.get(a.tlIndex) || []) {
      const key = [gk, raw.normal_index || 0, compactVariantFromRaw(raw)].join('\u0001');
      for (const item of summaryIndex.get(key) || []) hits.set(item.idx, item.row);
    }
    if (!hits.size) continue;
    const rows = [...hits.values()];
    for (const idx of hits.keys()) matchedSummaryIdx.add(idx);
    a.normalCancelEvidence = {
      source: 'normal_cancel_summary.csv',
      rows: rows.length,
      variants: uniqSorted(rows.map((r) => String(r.variant || ''))),
      followups: uniqSorted(summaryFollowupKeys(rows)),
    };
  }
  const unmatchedSummaryRows = summaryRows.map((row, idx) => ({ idx, row }))
    .filter((x) => !matchedSummaryIdx.has(x.idx))
    .map(({ row }) => ({
      character: row.character,
      normal_index: Number(row.normal_index) || 0,
      variant: row.variant,
    }));

  // ---------- 腾空/下落窗口：airborne_runtime.csv（无则 window_check；最终内容以最新提取为准） ----------
  const airborneByBase = new Map();
  for (const row of airborneInfo.rows) {
    const key = [row.character, row.action, row.params, row.state, String(row.animationLength)].join('\u0001');
    if (!airborneByBase.has(key)) airborneByBase.set(key, []);
    airborneByBase.get(key).push(row);
  }
  const findPlungeWindow = (a) => {
    const gk = tl.TL_CHARS[a.character].gk;
    const key = [gk, a.a, a.paramText || '', a.state || '', String(a.animationLength)].join('\u0001');
    let matches = (airborneByBase.get(key) || []).slice();
    if (matches.length > 1) {
      const exact = matches.filter((r) =>
        Number.isFinite(r.toHigh) && Number.isFinite(r.toLow) &&
        r.toHigh === a.transitions.high_plunge && r.toLow === a.transitions.low_plunge);
      if (exact.length) matches = exact;
    }
    if (matches.length) {
      let low = false, high = false, lowStart = null, highStart = null;
      const kinds = new Set();
      for (const r of matches) {
        kinds.add(r.low && r.high ? 'low+high' : r.low ? 'low' : 'high');
        if (r.low) {
          low = true;
          lowStart = r.start !== null ? r.start : a.transitions.low_plunge;
        }
        if (r.high) {
          high = true;
          highStart = r.start !== null ? r.start : a.transitions.high_plunge;
        }
      }
      return { low, high, lowStart, highStart, source: airborneInfo.source || 'airborne-data', rows: matches.length, kind: [...kinds].join('+') };
    }
    // 提取物没有 airborne 表时仍允许跳跃（air=2 的通用腾空），但绝不把普通攻击等的地面默认值当窗口。
    if (a.a === 'jump' && !airborneInfo.source) {
      const al = a.animationLength;
      const low = a.transitions.low_plunge !== null && (al === null || a.transitions.low_plunge < al);
      const high = a.transitions.high_plunge !== null && (al === null || a.transitions.high_plunge < al);
      const has = low || high;
      return {
        low, high,
        lowStart: low ? a.transitions.low_plunge : null,
        highStart: high ? a.transitions.high_plunge : null,
        source: has ? 'jump-fallback' : null, rows: 0, kind: low && high ? 'low+high' : low ? 'low' : high ? 'high' : '',
      };
    }
    return { low: false, high: false, lowStart: null, highStart: null, source: null, rows: 0, kind: '' };
  };

  // ---------- 下表可见性 + 显式 cancelProfile；transitions 保留 TL f 原始 11 项供审计 ----------
  const visibleTargetCounts = Object.fromEntries(TRANSITION_KEYS.map((k) => [k, 0]));
  const targetFamilies = availableTargetFamilies(tl);
  let normalDefaultActions = 0;
  let normalSummaryActions = 0;
  let airborneMatchedActions = 0;
  let plungeFallbackActions = 0;
  for (const a of actions) {
    const ck = tl.TL_CHARS[a.character];
    let wp = String((ck && ck.wp) || '').toLowerCase();
    if (!wp) {
      const rawChar = rawByChar.get(ck && ck.gk);
      wp = String((rawChar && (rawChar.weapon_type || rawChar.weapon)) || '').toLowerCase();
    }
    const bow = wp === 'bow';
    const evidence = a.normalCancelEvidence;
    const plunge = findPlungeWindow(a);
    const raw = a.transitions || {};
    const vis = {};
    const visible = {};
    for (const k of TRANSITION_KEYS) { vis[k] = false; visible[k] = null; }
    const setVisible = (k, value) => {
      if (value === null || value === undefined) return;
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) return;
      vis[k] = true;
      visible[k] = n;
    };
    if (a.a === 'attack') {
      // 大多数普攻可随时被非普攻/重击/移动动作取消：只展示普通攻击/重击/移动。
      for (const k of ['attack', 'charge', 'walk']) setVisible(k, raw[k]);
      if (evidence && evidence.rows > 0) {
        // 异常普攻：summary 实测的其他后续 + 换人（换人/移动无论是否列在差异串都可取消）。
        setVisible('swap', raw.swap);
        for (const k of evidence.followups) {
          if (k === 'aim' && !bow) continue;
          if (k === 'low_plunge' || k === 'high_plunge') continue;
          if (Object.prototype.hasOwnProperty.call(raw, k)) setVisible(k, raw[k]);
        }
      }
    } else {
      for (const k of TRANSITION_KEYS) {
        if (k === 'low_plunge' || k === 'high_plunge') continue;
        if (k === 'aim' && !bow) continue;
        setVisible(k, raw[k]);
      }
    }
    if (plunge.low) setVisible('low_plunge', plunge.lowStart !== null ? plunge.lowStart : raw.low_plunge);
    if (plunge.high) setVisible('high_plunge', plunge.highStart !== null ? plunge.highStart : raw.high_plunge);
    // 目标动作存在性白名单：frames 里非 null 不等于角色拥有该目标动作。
    // 例：弓手/无重击数据的角色 raw.to_charge 仍可能是占位帧，必须整项隐藏，不能只按动作自身能否取消来选列。
    const canTarget = (k) => {
      const fams = targetFamilies.get(a.character) || new Set();
      if (k === 'swap') return true; // 换人是队伍操作，不是本角色动作族
      if (k === 'low_plunge') return fams.has(k) || plunge.low; // 高空/低空窗口也可由真实腾空/技能实测证明
      if (k === 'high_plunge') return fams.has(k) || plunge.high;
      return fams.has(k);
    };
    for (const k of TRANSITION_KEYS) {
      if (vis[k] && !canTarget(k)) {
        vis[k] = false;
        visible[k] = null;
      }
    }
    a.transitionsVisible = vis;
    a.visibleTransitions = visible;
    // v4.3 / 莉奈娅按键替换：gcsim Aimed() 未实现，不把弓手武器位或 to_aim 占位当可用目标；
    // 起手/投喂窗口内 E、普攻键都被拦截为特殊E，不能把声明帧冒充为普通普攻/普通E。
    // 真实特殊E输入实测最早13f，由 keyTransitions 单独行展示；普通目标行绝不指鹿为马。
    if (a.character === '莉奈娅') {
      const hideTarget = (k) => { vis[k] = false; visible[k] = null; };
      hideTarget('aim');
      if (a.lumiStage === 'fresh' || a.lumiStage === 'feed1to3') {
        hideTarget('attack');
        hideTarget('skill');
      }
    }
    const isNormalSummary = a.a === 'attack' && evidence && evidence.rows > 0;
    a.cancelProfile = {
      kind: a.a === 'attack' ? (isNormalSummary ? 'normal-summary' : 'normal-default') : 'general',
      normalSummary: evidence ? { rows: evidence.rows, variants: evidence.variants, followups: evidence.followups } : null,
      plunge: plunge.source ? { source: plunge.source, kind: plunge.kind, low: plunge.low, high: plunge.high, lowStart: plunge.lowStart, highStart: plunge.highStart } : null,
      bow,
    };
    if (a.a === 'attack') {
      if (isNormalSummary) normalSummaryActions++;
      else normalDefaultActions++;
    }
    if (plunge.source && plunge.source !== 'jump-fallback') airborneMatchedActions++;
    if (plunge.source === 'jump-fallback') plungeFallbackActions++;
    for (const k of TRANSITION_KEYS) if (vis[k]) visibleTargetCounts[k]++;
  }

  // ---------- 上表事件可见性：normal/charged 只留首次命中与效果；E/Q 用可审计的保守伪影过滤 ----------
  const blankDisplay = () => ({
    energyConsume: null, particleGain: null, resourceConsume: [], resourceGain: [],
  });
  const rawDisplay = (a) => ({
    energyConsume: a.energyConsume,
    particleGain: a.particleGain,
    resourceConsume: a.resourceConsume,
    resourceGain: a.resourceGain,
  });
  const artifactFilter = {
    policy: 'normal/charged 上表不显示能量/资源/粒子/冷却（原始字段保留审计）；skill/burst 的 display 仅保留动作动画窗口内非周期性资源/能量与由本动作直接触发或同动作窗口内持续效果产生的微粒。冷却不放在 display：统一由 cooldownSpec 语义层和 rawCooldown/cooldownEvidence 审计层承担。',
    normalChargedHidden: {
      normal: hiddenActionStats('normal'),
      charged: hiddenActionStats('charged'),
    },
    skillBurst: {
      energy: { sourceEvents: 0, displayedEvents: 0, excludedByReason: { afterAnimation: 0 } },
      resourceConsume: { sourceEvents: 0, displayedEvents: 0, excludedByReason: { afterAnimation: 0, periodic: 0 } },
      resourceGain: { sourceEvents: 0, displayedEvents: 0, excludedByReason: { afterAnimation: 0, periodic: 0 } },
      particles: { sourceEvents: 0, displayedEvents: 0, excludedByReason: { mismatchedTrigger: 0, persistentAfterAnimation: 0, indirectTrigger: 0 } },
    },
    resourceMetadataSource: resourceEventMeta.source || null,
    particleAttributionSource: 'particles.csv',
    rawAuditFields: ['energyConsume', 'particleGain', 'resourceConsume', 'resourceGain', 'rawCooldown', 'rawCooldowns', 'cooldownEvidence'],
  };
  function hiddenActionStats(cat) {
    const list = actions.filter((a) => a.category === cat);
    const sumCount = (pick) => list.reduce((n, a) => n + (pick(a) || 0), 0);
    return {
      actions: list.length,
      withEnergyConsume: list.filter((a) => a.energyConsume !== null).length,
      withParticleGain: list.filter((a) => a.particleGain !== null).length,
      withResourceConsume: list.filter((a) => a.resourceConsume.length > 0).length,
      withResourceGain: list.filter((a) => a.resourceGain.length > 0).length,
      withCooldown: list.filter((a) => a.rawCooldown !== null).length,
      rawEvents: {
        energy: sumCount((a) => a.energyConsume && a.energyConsume.count),
        particles: sumCount((a) => a.particleGain && a.particleGain.count),
        resourceConsume: list.reduce((n, a) => n + a.resourceConsume.reduce((m, x) => m + x.count, 0), 0),
        resourceGain: list.reduce((n, a) => n + a.resourceGain.reduce((m, x) => m + x.count, 0), 0),
      },
    };
  }
  const sb = artifactFilter.skillBurst;
  const afterAnimation = (time, al) => al !== null && Number.isFinite(Number(time)) && Number(time) > Number(al);
  const addReason = (bucket, reason) => { bucket.excludedByReason[reason] = (bucket.excludedByReason[reason] || 0) + 1; };
  for (const a of actions) {
    if (a.category === 'normal' || a.category === 'charged') {
      a.display = blankDisplay();
      continue;
    }
    if (a.category !== 'skill' && a.category !== 'burst') {
      a.display = rawDisplay(a);
      continue;
    }
    const gk = tl.TL_CHARS[a.character].gk;
    const selectedRaw = rawSelection.get(a.tlIndex);
    const al = a.animationLength;
    const energyKept = [];
    const consumeKept = [];
    const acquireKept = [];
    const particleKept = [];
    if (selectedRaw) {
      const drains = dedupeEvents(
        (selectedRaw.energy || []).filter((x) => x.kind === 'drain'),
        ['start_delay', 'amount', 'source'],
      );
      sb.energy.sourceEvents += drains.length;
      for (const e of drains) {
        if (afterAnimation(e.start_delay, al)) addReason(sb.energy, 'afterAnimation');
        else { energyKept.push(e); sb.energy.displayedEvents++; }
      }
      for (const [bucket, evs] of [
        [sb.resourceConsume, dedupeResourceEvents(selectedRaw.special_resources || [], new Set(['consume']), 'consume')],
        [sb.resourceGain, dedupeResourceEvents(selectedRaw.special_resources || [], new Set(['gain', 'enter']), 'acquire')],
      ]) {
        bucket.sourceEvents += evs.length;
        for (const e of evs) {
          if (afterAnimation(e.start_delay, al)) addReason(bucket, 'afterAnimation');
          else if (isPeriodicResourceEvent(gk, selectedRaw, e, resourceEventMeta)) addReason(bucket, 'periodic');
          else {
            bucket.displayedEvents++;
            if (bucket === sb.resourceConsume) consumeKept.push(e);
            else acquireKept.push(e);
          }
        }
      }
    }
    const pEvents = particleEventsByTl.get(a.tlIndex) || [];
    sb.particles.sourceEvents += pEvents.length;
    for (const p of pEvents) {
      const triggerFamily = String(p.trigger_action || '').split('[')[0];
      let reason = '';
      if (triggerFamily !== a.a) reason = 'mismatchedTrigger';
      else if (p.trigger_kind === 'direct_hit') reason = '';
      else if (p.trigger_kind === 'persistent_effect') {
        if (afterAnimation(p.absorbed_at, al)) reason = 'persistentAfterAnimation';
      } else reason = 'indirectTrigger';
      if (reason) addReason(sb.particles, reason);
      else { particleKept.push(p); sb.particles.displayedEvents++; }
    }
    a.display = {
      energyConsume: summarize(energyKept.map((e) => e.start_delay)),
      particleGain: summarize(particleKept.map((p) => p.absorbed_at)),
      resourceConsume: summarizeResourceEvents(consumeKept),
      resourceGain: summarizeResourceEvents(acquireKept),
    };
  }
  // 莉奈娅三条策展特殊E不走旧 raw 的伪影归属：展示字段直接来自隔离实测，原始周期命中留作审计。
  for (const a of actions) {
    if (!a.lumiStage) continue;
    a.display = {
      energyConsume: null,
      particleGain: a.particleGain ? { ...a.particleGain } : null,
      resourceConsume: [],
      resourceGain: [],
    };
  }
  // ---------- v0.35 六角色缺帧：粒子按隔离 probe 的实际 particle 事件策展 ----------
  // TL.pa 是按 action|params|state 回放的模板 [count,element,drop_delay]，会给新 al59/al82/al68 等
  // 继承旧模板粒子，且不是参考表使用的 absorbed_at；这里不读取 TL.pa。参考表仍以事件条数 count 计，
  // 单次粒子数量（probe 的 count:2，即 amount6 的两颗）不是事件条数。
  // 其余新行（Furina芒性E/Lauma常规重击/Prune特殊E/Columbina月露重击/Varka特殊E与两种苍噬）均无自身
  // particle 事件，显式保持 null；旧 Freminet al46 修正旧 CSV 混入的 Lv4@70，只留自身上挑@129。
  {
    const curated = [
      { character: '菲米尼', action: 'skill', al: 46, value: { first: 129, last: 129, count: 1 },
        source: 'special_mechanics/v035/freminet_pressure_candidates.json:entry_variant.timeline_rel_to_action_start.energy_timeline',
        note: '旧CSV将Lv4回调@70误归到入口al46；entry_variant自身上挑仅一条particle@129。' },
      { character: '菲米尼', action: 'skill', al: 59, value: { first: 137, last: 137, count: 1 },
        source: 'special_mechanics/v035/freminet_pressure_candidates.json:pressure_variants[4].timeline_rel_to_action_start.energy_timeline',
        note: 'Lv4自身一条particle@137（count:2为单次两颗，事件条数=1）；旧al55保持null。' },
      { character: '芙宁娜', action: 'skill', al: 57, value: null, source: 'furina_pneuma_e_candidate.json:variants[0]', note: '无粒子' },
      { character: '菈乌玛', action: 'charge', al: 68, value: null, source: 'lauma_normal_charge_candidate.json:normal_charge_after_exit', note: '无粒子' },
      { character: '布伦妮', action: 'skill', al: 82, value: null, source: 'prune_skill_convert_candidate.json:convert_variant', note: '特殊E自身无粒子；模板pa不可作参考' },
      { character: '哥伦比娅', action: 'charge', al: 124, value: null, source: 'columbina_charge_bloom_candidate.json:charge_bloom_variant', note: '无粒子' },
      { character: '法尔伽', action: 'skill', al: 68, value: null, source: 'varka_special_candidates.json:variants.special_e_fourwinds', note: '无自身particle事件' },
      { character: '法尔伽', action: 'charge', al: 89, value: null, source: 'varka_special_candidates.json:variants.special_ca_azure_skillstate_windup14', note: '无自身particle事件；adding energy不是particle' },
      { character: '法尔伽', action: 'charge', al: 75, value: null, source: 'varka_special_candidates.json:variants.special_ca_azure_normalstate_windup0', note: '无自身particle事件；adding energy不是particle' },
    ];
    particleStats.curatedOverrides = [];
    for (const c of curated) {
      const hits = actions.filter((a) => a.character === c.character && a.a === c.action && a.animationLength === c.al);
      if (hits.length !== 1) throw new Error(`v0.35 粒子策展定位失败：${c.character}/${c.action}/al${c.al} 命中 ${hits.length}`);
      const a = hits[0];
      const rawBefore = a.particleGain ? a.particleGain.count : 0;
      const shownBefore = a.display && a.display.particleGain ? a.display.particleGain.count : 0;
      a.particleGain = c.value ? { ...c.value } : null;
      if (a.display) a.display.particleGain = a.particleGain ? { ...a.particleGain } : null;
      const rawAfter = a.particleGain ? a.particleGain.count : 0;
      const shownAfter = a.display && a.display.particleGain ? a.display.particleGain.count : 0;
      // artifactFilter 汇总同步到策展后的真实事件口径：移出旧al46的Lv4@70误归因（原本 mismatchedTrigger），
      // 加入新al59自身probe particle@137；事件守恒（source=shown+excluded）仍成立。
      sb.particles.sourceEvents += rawAfter - rawBefore;
      sb.particles.displayedEvents += shownAfter - shownBefore;
      if (c.character === '菲米尼' && c.al === 46) sb.particles.excludedByReason.mismatchedTrigger -= 1;
      particleStats.curatedOverrides.push({ character: c.character, action: c.action, animationLength: c.al, tlIndex: a.tlIndex, particleGain: c.value, source: c.source, note: c.note });
    }
  }

  const transitionStats = {
    normalCancelSummary: {
      source: summaryRows.length ? 'normal_cancel_summary.csv' : null,
      sourceRows: summaryRows.length,
      matchedRows: matchedSummaryIdx.size,
      unmatchedRows: unmatchedSummaryRows.length,
      unmatched: unmatchedSummaryRows,
    },
    normal: {
      all: actions.filter((a) => a.a === 'attack').length,
      defaultActions: normalDefaultActions,
      summaryActions: normalSummaryActions,
    },
    airborne: {
      source: airborneInfo.source || null,
      validRows: airborneInfo.rows.length,
      matchedActions: airborneMatchedActions,
      jumpFallbackActions: plungeFallbackActions,
    },
    visibleTargetActions: visibleTargetCounts,
  };

  const chars = {};
  for (const name of Object.keys(tl.TL_CHARS)) {
    chars[name] = { gk: tl.TL_CHARS[name].gk, actions: actionsByChar.get(name) || [] };
  }

  const fb = fallbackData({ tlNoTimeline: tl.TL_NO_TIMELINE, genshinRoot, avatars });
  const byCategory = {};
  for (const a of actions) byCategory[a.category] = (byCategory[a.category] || 0) + 1;
  const byFamily = {};
  for (const fam of ['attack', 'charge', 'high_plunge', 'low_plunge', 'aim', 'skill', 'burst', 'dash', 'jump']) {
    byFamily[fam] = actions.filter((a) => a.a === fam).length;
  }
  const countWhere = (fn) => actions.filter(fn).length;
  const cooldownCell = (a) => ({
    tlIndex: a.tlIndex, label: a.label, conditions: a.conditions.slice(),
    rawCooldown: a.rawCooldown ? { ...a.rawCooldown } : null,
    rawCooldowns: a.rawCooldowns.map((r) => ({ ...r })),
  });
  const multiRecordActions = actions.filter((a) => a.rawCooldowns.length > 1).map((a) => ({
    character: a.character, action: a.a, paramText: a.paramText, normalIndex: a.normalIndex,
    ...cooldownCell(a),
  }));
  const sourceTlRowsWithMultipleEntries = candidateActions.filter((a) => a.rawCooldowns.length > 1).map((a) => ({
    character: a.character, action: a.a, paramText: a.paramText, normalIndex: a.normalIndex, tlIndex: a.tlIndex,
    rawCooldowns: a.rawCooldowns.map((r) => ({ ...r })),
    includedInFinal: tlIndexToAction.has(a.tlIndex),
    reason: tlIndexToAction.has(a.tlIndex) ? '' : (a.a === 'skill' && a.paramText ? 'TL_HOLD.skill 无此长按档，按既有规则排除' : '按既有有效档位/占位规则排除'),
  }));
  const cooldownDisplayActions = actions.filter((a) => a.category === 'skill' || a.category === 'burst');
  const cooldownModeCounts = {};
  for (const a of cooldownDisplayActions) {
    const mode = a.cooldownSpec ? a.cooldownSpec.mode : 'MISSING';
    cooldownModeCounts[mode] = (cooldownModeCounts[mode] || 0) + 1;
  }
  const stats = {
    chars: Object.keys(chars).length,
    sourceActions: validity.sourceActions,
    validBeforeDedupe: validity.validBeforeDedupe,
    dedupeCollapsed: validity.dedupeCollapsed,
    excluded: {
      invalidSkillHolds: validity.invalidSkillHolds,
      aimNotShown: validity.excludedAim,
      walk: validity.excludedWalk,
      placeholderNormal: validity.excludedPlaceholderNormal,
      total: validity.invalidSkillHolds + validity.excludedAim + validity.excludedWalk + validity.excludedPlaceholderNormal,
    },
    finalActions: actions.length,
    actions: actions.length,
    byCategory,
    byFamily,
    aimTiers: {
      uncharged: countWhere((a) => a.a === 'aim' && a.paramText === '' && Number(a.params && a.params.hold) === 0),
      hold1: countWhere((a) => a.a === 'aim' && a.paramText === 'hold=1'),
      hold2: countWhere((a) => a.a === 'aim' && a.paramText === 'hold=2'),
    },
    withHit: countWhere((a) => a.hit !== null),
    withLastHit: countWhere((a) => Object.prototype.hasOwnProperty.call(a, 'lastHit')),
    // v0.41 声明式白名单：仅供 checker/test 独立重算对账，UI 不读取本块。
    lastHit: {
      policy: 'v0.41：资格 = 全部 charge；TL_HOLD 中 hold 数值最大的 aim 档；TL_HOLD 中 hold 数值最大且 hold 模型非 duration 的 skill 档。lastHit 与 hit 共用同一 TL.hm 有效项过滤（snap/dmg>=0、非 (0 dmg)），取最大 snapshot；仅当严格大于 hit 时写入动作记录。',
      rowLabel: '末次发射/击中',
      count: countWhere((a) => Object.prototype.hasOwnProperty.call(a, 'lastHit')),
      entries: actions.filter((a) => Object.prototype.hasOwnProperty.call(a, 'lastHit')).map((a) => ({
        character: a.character,
        id: a.id,
        category: a.category,
        label: a.label,
        conditions: a.conditions.slice(),
        tlIndex: a.tlIndex,
        first: a.hit,
        last: a.lastHit,
      })),
    },
    withEffects: countWhere((a) => a.effects.length > 0),
    effectRows: actions.reduce((n, a) => n + a.effects.length, 0),
    withEnergyConsume: countWhere((a) => a.energyConsume !== null),
    withParticleGain: countWhere((a) => a.particleGain !== null),
    withResourceConsume: countWhere((a) => a.resourceConsume.length > 0),
    withResourceGain: countWhere((a) => a.resourceGain.length > 0),
    withCooldown: countWhere((a) => a.rawCooldown !== null),
    withCooldownSpec: countWhere((a) => a.cooldownSpec !== null && a.cooldownSpec !== undefined),
    cooldownDisplay: {
      policy: 'v0.37：cooldownSpec 是唯一语义源；每列只描述该动作/该状态自身的确定值、条件替代、动态范围或起算事件；不再按同动作变体族聚合最小/最大。rawCooldown/rawCooldowns 与 cooldownEvidence 保留原始帧仅审计，不直接渲染。动态与条件列由显式 override 建模；普通固定列才由单条 raw 自动派生；多 raw 无 override 在生成时报错。',
      // v0.38：展示恢复原约定（行由当前表数值决定是否出现）；这里仅列出可能出现的行标签作元数据。
      rowLabels: ['技能冷却开始延时', '技能冷却开始延时（最小）', '技能冷却时间', '技能冷却时间（最小）', '技能冷却时间（最大）'],
      modes: cooldownModeCounts,
      displayActions: cooldownDisplayActions.length,
      overrideCount: Object.keys(COOLDOWN_SPEC_OVERRIDES).length,
      sourceTlRowsWithMultipleEntries,
      multiRecordActions,
    },
    rawMatch,
    fallback: {
      total: Object.keys(fb).length,
      available: Object.values(fb).filter((x) => !x.unavailable).length,
      unavailable: Object.values(fb).filter((x) => x.unavailable).length,
    },
    particles: particleStats,
    resources: {
      sourceEventRows: eventStore.rawResourceRows,
      activeEventRows: eventStore.activeResourceRows,
      selectedRawEventRows: eventStore.uniqueResourceEvents,
      uniqueObservationEvents: eventStore.uniqueResourceEvents,
      duplicateObservationRows: eventStore.duplicateResourceRows,
      ignoredKindRows: eventStore.ignoredResourceKindRows,
      resourceNames: Object.keys(RESOURCE_ZH).length,
      eventsWithResourceData: actions.reduce((n, a) => n + a.resourceConsume.length + a.resourceGain.length, 0),
    },
    transitionVisibility: transitionStats,
    artifactFilter,
    displayRows: {
      withEnergyConsume: countWhere((a) => a.display && a.display.energyConsume !== null),
      withParticleGain: countWhere((a) => a.display && a.display.particleGain !== null),
      withResourceConsume: countWhere((a) => a.display && a.display.resourceConsume.length > 0),
      withResourceGain: countWhere((a) => a.display && a.display.resourceGain.length > 0),
      withCooldown: countWhere((a) => (a.category === 'skill' || a.category === 'burst') && a.cooldownSpec),
    },
    labelPending: false,
    naming: {
      mode: '中文常用简称主标题 + 实测变体短条件',
      multiVariantGroups: multiGroups,
      labelsPending: 0,
    },
    totals: {
      resources: 7,
      fallback: 12,
    },
  };

  // 源文件 mtime 取最大值作为确定性 generatedAt，不使用当前墙钟。
  const sourceFiles = [
    path.join(dataDir, 'index.json'), path.join(dataDir, 'characters.json'), path.join(dataDir, 'particles.csv'),
    path.join(dataDir, 'normal_cancel_summary.csv'), path.join(dataDir, 'airborne_runtime.csv'),
    path.join(dataDir, 'airborne_window_check.csv'), path.join(dataDir, 'resource_events.csv'),
    timelineFile, path.join(genshinRoot, 'data/stats/talents.json'),
  ].filter((f) => fs.existsSync(f));
  const generatedAt = new Date(Math.max(...sourceFiles.map((f) => fs.statSync(f).mtimeMs))).toISOString();
  const data = {
    meta: {
      schemaVersion: 1,
      generatedAt,
      fps,
      dataVersion: index.data_version || null,
      labelPending: false,
      sources: {
        gcsimExtract: gcsimDir.replace(/\\/g, '/'),
        gcsimData: dataDir.replace(/\\/g, '/'),
        gcsimDataVersion: index.data_version || null,
        timeline: 'src/js/data_timeline.js',
        timelineGeneratedAt: tl.TL_META.generatedAt || null,
        genshinDb: genshinRoot.replace(/\\/g, '/'),
        avatars: 'src/js/data_avatars.js',
        normalCancelSummary: fs.existsSync(path.join(dataDir, 'normal_cancel_summary.csv')) ? 'data/normal_cancel_summary.csv' : null,
        airborneRuntime: airborneInfo.source ? `data/${airborneInfo.source}` : null,
        resourceEvents: resourceEventMeta.source ? 'data/resource_events.csv' : null,
      },
      stats,
      limits: [
        'C0 / 天赋10 / 100%攻速 / 无hitlag / 单角色对0距离木桩 / 60fps 的 gcsim 静态参考，不是任意装备、队伍或网络下的保证。',
        'label 为已定稿的中文动作主标题；conditions 只表示该时序变体在提取物中实测到的状态/形态短标签（相对同组公共状态多出的部分），不是完整触发门槛清单，也不代表任意操作下必须满足；实际时序随配装、操作、命座与敌人条件变化。',
        '已剔除 TL_ACTIONS 中不面向玩家的无效 E hold 档、walk、莉奈娅 TODO 占位普攻与瞄准 hold 档别名（TL p="" 且 ht=1/2 的无参数重复行）；真实 hold=0 未蓄力瞄准按“瞄准（无蓄力）”保留，与“瞄准（一段）”“瞄准（二段）”同列“重击与下落攻击”。同一角色/基础形态/条件集合的实测微差只保留最早 tlIndex；其余不同条件集合的变体以 conditions 区分。',
        '技能冷却（v0.37）：cooldownSpec 是唯一语义源。每列只描述该动作/该状态自身：固定帧、条件替代（如常态/潜猎、点按/长按）、动态范围（随持续时间变化，效果结束时起算）、退场锁定或不触发；冷却起算分固定帧与事件（如“夜魂加持结束时”），事件起算列不把raw探针帧当起手。旧“同族最小/最大”聚合字段已删除。rawCooldown/rawCooldowns保留该TL行原始(start,duration)，cooldownEvidence保留选中的gcsim raw冷却记录（含modifiedDuration/来源/场景或未匹配说明）仅审计；UI不直接以raw生成真值。条件减CD/重置、来源强弱、gcsim未实现/待实测项写在notes；静态帧的秒按百分位ceiling，动态/条件/公式文本是显式语义不是静态换算。',
        'category 只是动作族的机械映射；raw/tl 内部键（id、tlKey、rawKey、rawKeys、conditionKeys）保留追溯，不应直接作为界面文案。',
        'hit 使用 TL.hm 中排除 (0 dmg) 后的最早 snapshot；TL 已剔除负值、前序残留与 damage_only 再归一化。',
        'lastHit（v0.41）仅给资格列（全部 charge；最大档 aim；非 duration 的固定最大档 skill hold）中与 hit 同一 TL.hm 过滤下末次 snapshot 严格晚于首击的记录；其余记录不含该键，不展示末次值；不改 hit。',
        'effects 只取 TL.ef 未 offAxis、非 ICD、非“其他”、非 C1-C6；一个 key 只保留最早 start。规则/前提可能改变实际是否出现。',
        '粒子来自 particles.csv 的观测 absorbed_at；raw particleGain 保留所有 trigger_kind（以 owner_variant_key 归 TL 变体、按 trigger_ability/kind/absorbed_at/element 去重场景重复，absorbed_at 为观测分发帧，不建模飞行）。v0.35 六角色缺帧行按隔离 probe 的 action-relative energy_timeline 实际 particle 事件策展：仅 Freminet al59 为 {first137,last137,count1}，并修正旧al46为 {first129,last129,count1}（旧CSV误混入Lv4@70）；其余新行均无自身粒子。TL pa 为模板回放 [count,element,drop_delay]，不作参考表粒子来源；count 始终是去重事件条数，不是单次粒子数量。',
        '特殊资源取自选中 raw 动作的 actions[].special_resources（与 resource_events 同源）；同一变体同一资源的 consume 与 gain+enter 分别按 (resource, 组别, start_delay, amount[1e-6归一]) 去重后计事件次数，不把多探针重复或 enter+gain 双记算成多次；exit/clear 不计；只输出有事件数据的资源。',
        '下表可见性：后接目标先按角色实际拥有/可用的动作白名单过滤，再套实测取消规则。普通攻击默认列后接普通攻击/移动，确有重击变体的角色再列后接重击；无重击数据的弓手及其他角色不显示后接重击（raw to_charge 占位帧不算拥有目标）。弓手按武器类能力保留瞄准/蓄力瞄准的后接瞄准，非弓不显示瞄准。只有命中 normal_cancel_summary.csv 的异常普攻才额外显示其 summary 实测且角色拥有的其他后续并补后接换人。低空/高空下落须有 TL 变体或 airborne_runtime.csv（无该表时用 airborne_window_check.csv，仍无则仅跳跃回落）确认的腾空/下落窗口，显示值取窗口开始 plunge_start；raw TL f[0..13] 对应的 11 个可见目标原值仍在 transitions 中，供审计。',
        '上表可见性：normal/charged 不显示技能冷却、能量/资源消耗获取、粒子；这些原始事件仍保留在 energyConsume/particleGain/resourceConsume/resourceGain/cooldown 字段。skill/burst 的 display 字段是可见过滤值：资源/能量仅在动作动画窗口内且资源事件非周期；粒子仅保留由本动作直接触发（trigger_action 同动作族）的 direct_hit，或同一动作窗口内的 persistent_effect；源归属不符、被动/反应粒子或窗口外持续效果保留在 raw particleGain 供审计。',
      ],
    },
    resources: { ...RESOURCE_ZH },
    chars,
    fallback: fb,
  };
  return data;
}

function DEFAULT_ARGS() { return { ...DEFAULTS }; }

function renderModule(data) {
  return '/* 自动生成，请勿手工编辑；生成器 tools/gen_action_timing_data.mjs。\n' +
    ' * label 为已定稿中文简称主标题；conditions 为实测变体短条件；内部键仅供追溯。\n' +
    ' */\n' +
    `const ACTION_TIMING_DATA = ${JSON.stringify(data)};\n`;
}

function main() {
  const args = parseArgs();
  const data = buildDataset(args);
  const text = renderModule(data);
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, text, 'utf8');
  const s = data.meta.stats;
  console.log(`已生成 ${path.relative(WORKSPACE, args.out)} (${Buffer.byteLength(text, 'utf8')} bytes, ${data.meta.generatedAt})`);
  console.log(`chars=${s.chars} source=${s.sourceActions}->valid=${s.validBeforeDedupe}->final=${s.finalActions} collapsed=${s.dedupeCollapsed} excluded=${JSON.stringify(s.excluded)}`);
  console.log(`byCategory=${JSON.stringify(s.byCategory)} byFamily=${JSON.stringify(s.byFamily)} aim=${JSON.stringify(s.aimTiers)} multiGroups=${s.naming.multiVariantGroups}`);
  console.log(`hit=${s.withHit} lastHit=${s.withLastHit} effects=${s.effectRows} energy=${s.withEnergyConsume} particles=${s.withParticleGain} resources(consume/gain chars)=${s.withResourceConsume}/${s.withResourceGain} rawCooldown=${s.withCooldown} cooldownSpec=${s.withCooldownSpec} modes=${JSON.stringify(s.cooldownDisplay.modes)}`);
  console.log(`particles: rows=${s.particles.sourceRows} unique=${s.particles.ownerUniqueRows} ambiguous=${s.particles.ownerAmbiguousRows} unmapped=${s.particles.ownerUnmappedRows} events=${s.particles.attachedEvents} deduped=${s.particles.dedupedRows} kinds=${JSON.stringify(s.particles.byTriggerKind)}`);
  console.log(`fallback=${s.fallback.available} available / ${s.fallback.unavailable} unavailable; resources source/selected=${s.resources.sourceEventRows}/${s.resources.selectedRawEventRows}`);
  console.log(`transitions: normal=${s.transitionVisibility.normal.all} default=${s.transitionVisibility.normal.defaultActions} summary=${s.transitionVisibility.normal.summaryActions}; summaryRows=${s.transitionVisibility.normalCancelSummary.matchedRows}/${s.transitionVisibility.normalCancelSummary.sourceRows}; airborne=${s.transitionVisibility.airborne.source} matchedActions=${s.transitionVisibility.airborne.matchedActions} fallback=${s.transitionVisibility.airborne.jumpFallbackActions}`);
  console.log(`artifact display: rows energy=${s.displayRows.withEnergyConsume} particles=${s.displayRows.withParticleGain} rc=${s.displayRows.withResourceConsume} rg=${s.displayRows.withResourceGain} cd=${s.displayRows.withCooldown}; E/Q particle source/display=${s.artifactFilter.skillBurst.particles.sourceEvents}/${s.artifactFilter.skillBurst.particles.displayedEvents}`);
  if (s.rawMatch.unmatched) console.warn(`警告：${s.rawMatch.unmatched} 个 TL 变体没有匹配到 raw 动作`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e && e.stack || e); process.exitCode = 1; }
}
