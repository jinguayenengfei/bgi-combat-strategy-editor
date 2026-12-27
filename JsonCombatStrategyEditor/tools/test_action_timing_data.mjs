#!/usr/bin/env node
/* 数据层行为/语义自测：独立重算 TL 能给出的字段，核对原始事件归属、代表样例与生成确定性。 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildDataset, parseArgs } from './gen_action_timing_data.mjs';
import { checkData } from './check_action_timing_data.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..');
const DATA_FILE = path.join(WORKSPACE, 'src/js/data_action_timing.js');
const GCSIM = 'D:/JsonAutoFightReserch/gcsim-extract/data';

function loadGenerated() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(DATA_FILE, 'utf8') + ';this.__out=ACTION_TIMING_DATA;', ctx, { timeout: 30000 });
  // vm 内对象原型属于另一 realm；先 JSON 归一，便于宿主 assert.deepEqual 做值比较。
  return JSON.parse(JSON.stringify(ctx.__out));
}

function loadTimeline() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(WORKSPACE, 'src/js/data_timeline.js'), 'utf8') +
      ';this.__out={TL_ACTIONS,TL_CHARS,TL_HOLD,TL_NO_TIMELINE,TL_STATUSES,TL_STATUS_KEYS,TL_ABILITIES,TL_META};',
    ctx, { timeout: 30000 },
  );
  return ctx.__out;
}

function rawParamString(params) {
  if (!params) return '';
  return Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join(',');
}
function rawKey(r) {
  let p = rawParamString(r.params);
  if (r.action === 'aim' && p === 'hold=0') p = '';
  return `${r.action}${p ? `[${p}]` : ''}|state=${r.state || ''}|n=${r.normal_index || 0}|anim=${r.animation_length}|cqa=${r.can_queue_after}`;
}

function summarize(events, kindFilter, dedupeFields) {
  const seen = new Set(), kept = [];
  for (const e of events || []) {
    if (!kindFilter(e)) continue;
    const k = dedupeFields.map((f) => String(e[f] ?? '')).join('\u0001');
    if (seen.has(k)) continue;
    seen.add(k); kept.push(e);
  }
  if (!kept.length) return null;
  const times = kept.map((e) => Number(e.start_delay));
  return { first: Math.min(...times), last: Math.max(...times), count: kept.length };
}
function canonicalAmount(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return String(Number(n.toFixed(6)));
}
function rawResourceSummary(r, kinds, group) {
  const by = new Map();
  const seen = new Set();
  for (const e of (r && r.special_resources) || []) {
    if (!kinds.includes(e.kind)) continue;
    const k = JSON.stringify([e.resource, group, Number(e.start_delay), canonicalAmount(e.amount)]);
    if (seen.has(k)) continue;
    seen.add(k);
    if (!by.has(e.resource)) by.set(e.resource, []);
    by.get(e.resource).push(Number(e.start_delay));
  }
  return [...by.entries()].map(([resource, times]) => ({ resource, ...{ first: Math.min(...times), last: Math.max(...times), count: times.length } }))
    .sort((a, b) => a.first - b.first || a.resource.localeCompare(b.resource));
}
function normResources(arr) {
  return (arr || []).map((x) => ({ resource: x.resource, first: x.first, last: x.last, count: x.count }));
}

function testParseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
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
  const header = rows.shift() || [];
  return rows.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i]])));
}
function testTrue(v) {
  return v === true || v === 1 || ['true', '1', 'yes'].includes(String(v ?? '').trim().toLowerCase());
}
function testCompactVariant(r) {
  const anim = Number(r.animation_length || 0);
  let end = r.frames && r.frames.to_invalid;
  end = Number(end);
  if (!Number.isFinite(end) || !end) end = anim;
  const asf = end ? Math.round((anim / end) * 10000) / 10000 : 1;
  const parts = [r.state || '-'];
  const ps = rawParamString(r.params);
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
function testSummaryFollowups(row) {
  const out = [];
  for (const part of String(row.followups_not_at_hitmark || '').split('|')) {
    const m = /^\s*([A-Za-z_]+)\s*:/.exec(part);
    if (m) out.push(m[1]);
  }
  return out;
}

function main() {
  const data = loadGenerated();
  const checked = checkData(data);
  assert.deepEqual(checked.errors, [], 'checkData 应无错误');

  // 1) 确定性 + 生成物与当前源一致
  const args = parseArgs([]);
  const built1 = buildDataset(args);
  const built2 = buildDataset(args);
  assert.equal(JSON.stringify(built1), JSON.stringify(built2), '两次构建应逐字节等价');
  assert.equal(JSON.stringify(data), JSON.stringify(built1), 'src/js/data_action_timing.js 应由当前源生成、无手改');

  // 2) 独立从 data_timeline.js 重算每个动作的 hit/effects/cooldown/transitions/元数据
  const tl = loadTimeline();
  // v0.41：独立重算末次 hitmark 的资格与数值（不调用生成器内部函数）。
  const tierNoOf = (p) => { const m = /^hold=(\d+)$/.exec(String(p || '')); return m ? Number(m[1]) : null; };
  const maxHoldTierOf = (name, kind) => {
    let bestP = '', bestNo = -1;
    for (const x of ((tl.TL_HOLD[name] && tl.TL_HOLD[name][kind]) || [])) {
      const no = tierNoOf(x && x.p);
      if (no !== null && no > bestNo) { bestNo = no; bestP = x.p; }
    }
    return bestP;
  };
  const skillModelByChar = new Map();
  for (const row of ((((tl.TL_META || {}).stats || {}).hold || {}).tiersDetail || [])) {
    if (row && row.a === 'skill' && !skillModelByChar.has(row.c)) skillModelByChar.set(row.c, String(row.model || ''));
  }
  const isLastHitEligible = (name, a) => {
    if (a.a === 'charge') return true;
    if (a.a !== 'aim' && a.a !== 'skill') return false;
    if (!a.paramText) return false;
    if (a.a === 'aim') return a.paramText === maxHoldTierOf(name, 'aim');
    return skillModelByChar.get(name) !== 'duration' && a.paramText === maxHoldTierOf(name, 'skill');
  };
  const TRANS = { attack: 2, charge: 3, aim: 6, low_plunge: 5, high_plunge: 4, skill: 0, burst: 1, dash: 7, jump: 8, walk: 10, swap: 9 };
  let recomputed = 0;
  for (const [name, ch] of Object.entries(data.chars)) {
    for (const a of ch.actions) {
      const t = tl.TL_ACTIONS[a.tlIndex];
      assert.ok(t, `tlIndex ${a.tlIndex} 应存在`);
      assert.equal(t.c, name);
      assert.equal(a.a, t.a);
      assert.equal(a.paramText, t.p || '');
      assert.equal(a.state, t.st || '');
      assert.equal(a.normalIndex, t.ni || 0);
      assert.equal(a.animationLength, t.al ?? null);
      assert.equal(a.canQueueAfter, t.cq ?? null);
      const curatedStage = name === '莉奈娅' && !!a.lumiStage;
      if (curatedStage) {
        // 三阶段特殊E是隔离实测策展行，命中/效果/CD/粒子不取自旧 TL 原始周期事件。
        // 这里只核对来源标记；精确语义由下方 v4.3 独立断言逐字段检查。
        assert.equal(t.lumiStage, a.lumiStage, `${name}/${a.id}: TL 的 lumiStage 应一致`);
        assert.equal(Object.prototype.hasOwnProperty.call(a, 'lastHit'), false, `${name}/${a.id}: 策展特殊E不是长按最大档，不应有 lastHit`);
      } else {
        let hit = null;
        for (const h of t.hm || []) {
          if (!Number.isFinite(h[0]) || h[0] < 0 || h[1] < 0) continue;
          if (String(tl.TL_ABILITIES[h[2]] || '').includes('(0 dmg)')) continue;
          if (hit === null || h[0] < hit) hit = h[0];
        }
        assert.equal(a.hit, hit, `${name}/${a.id}: hit 重算不一致`);
        let expectedLastHit = null;
        if (isLastHitEligible(name, a)) {
          let lastSnap = null;
          for (const h of t.hm || []) {
            if (!Number.isFinite(h[0]) || h[0] < 0 || h[1] < 0) continue;
            if (String(tl.TL_ABILITIES[h[2]] || '').includes('(0 dmg)')) continue;
            if (lastSnap === null || h[0] > lastSnap) lastSnap = h[0];
          }
          if (hit !== null && lastSnap !== null && lastSnap > hit) expectedLastHit = lastSnap;
        }
        assert.equal(Object.prototype.hasOwnProperty.call(a, 'lastHit'), expectedLastHit !== null,
          `${name}/${a.id}: lastHit 存在性应与独立重算资格/严格晚于首击一致（期望 ${expectedLastHit}）`);
        if (expectedLastHit !== null) {
          assert.equal(a.lastHit, expectedLastHit, `${name}/${a.id}: lastHit 应等于最大有效 snapshot`);
          assert.ok(a.lastHit > a.hit, `${name}/${a.id}: lastHit 必须严格大于 hit`);
        }

        const expectedEffects = new Map();
        for (const e of t.ef || []) {
          if (Number(e[5]) === 1) continue;
          const key = tl.TL_STATUS_KEYS[e[0]];
          const info = tl.TL_STATUSES[key];
          assert.ok(info, `TL 状态应存在 ${key}`);
          if (info.kind === 'icd' || info.cat === '其他' || /^C[1-6]$/.test(info.cat)) continue;
          if (!expectedEffects.has(key) || e[1] < expectedEffects.get(key).start) {
            expectedEffects.set(key, { key, cat: info.cat, name: info.n, start: e[1] });
          }
        }
        const expe = [...expectedEffects.values()].sort((x, y) => x.start - y.start || x.cat.localeCompare(y.cat) || x.key.localeCompare(y.key));
        assert.deepEqual(a.effects, expe, `${name}/${a.id}: effects 重算不一致`);

        const cdSeen = new Set();
        const cdEntries = [];
        for (const e of t.cd || []) {
          const start = Number(e[1]), duration = Number(e[2]);
          const key = `${start}:${duration}`;
          if (cdSeen.has(key)) continue;
          cdSeen.add(key);
          cdEntries.push({ start, duration });
        }
        cdEntries.sort((x, y) => x.start - y.start || x.duration - y.duration);
        assert.deepEqual(a.rawCooldowns, cdEntries, `${name}/${a.id}: rawCooldowns 应保留全部原始冷却记录`);
        assert.deepEqual(a.rawCooldown, cdEntries[0] || null, `${name}/${a.id}: rawCooldown 重算不一致`);
        assert.equal(Object.prototype.hasOwnProperty.call(a, 'cooldown'), false, `${name}/${a.id}: 不应再有旧 cooldown 字段`);
        assert.equal(Object.prototype.hasOwnProperty.call(a, 'cooldowns'), false, `${name}/${a.id}: 不应再有旧 cooldowns 字段`);
        assert.equal(Object.prototype.hasOwnProperty.call(a, 'cooldownRange'), false, `${name}/${a.id}: 不应再有旧 cooldownRange 字段`);
      }
      assert.equal(Object.keys(a.transitions).length, 11, `${name}/${a.id}: transitions 应有 11 个可见目标键（含 walk/swap）`);
      for (const [k, idx] of Object.entries(TRANS)) assert.equal(a.transitions[k], t.f ? t.f[idx] : null, `${name}/${a.id}: transition.${k}`);
      recomputed++;
    }
  }
  assert.equal(recomputed, 1432);
  {
    const withLastHit = Object.values(data.chars).flatMap((ch) => ch.actions).filter((a) => Object.prototype.hasOwnProperty.call(a, 'lastHit'));
    assert.equal(withLastHit.length, 36, `独立重算 lastHit 列应为 36，实际 ${withLastHit.length}`);
    assert.equal(data.meta.stats.withLastHit, 36, 'stats.withLastHit 应为 36');
    assert.ok(data.meta.stats.lastHit && Array.isArray(data.meta.stats.lastHit.entries) && data.meta.stats.lastHit.entries.length === 36, 'stats.lastHit 声明白名单应为 36 条');
  }

  // 2b) 独立重算最终动作列：hold 白名单 → 同条件去重 → 组内基线/条件 → 中文主名/条件。
  const holdSetOf = (name, kind) => new Set(((tl.TL_HOLD[name] && tl.TL_HOLD[name][kind]) || []).map((x) => x.p || ''));
  const rawNotesOf = (gk) => JSON.parse(fs.readFileSync(path.join(GCSIM, 'characters', gk + '.json'), 'utf8'))
    .actions.flatMap((r) => (Array.isArray(r.notes) ? r.notes : [])).join(' ');
  const vodyanitsaRawNotes = rawNotesOf('vodyanitsa');
  const expectedVariantMarker = (t) => {
    // v4.3：莉奈娅三阶段特殊E由隔离实测策展，TL 行自带 lumiStage；不再沿用旧 tap/recast 两条标记。
    if (t.lumiStage) return `lumi:${t.lumiStage}`;
    // v0.35：同条件键的不同实测分支以 TL.v035.cond 标记；Freminet 压力层数不单列（只影响命中构成，不改变时序）。
    const vc = t.v035 && t.v035.cond;
    if (vc && vc.kind === 'lauma-deer' && (vc.state === 'enter' || vc.state === 'normal')) return `v035:lauma-deer:${vc.state}`;
    if (vc && vc.kind === 'varka-azure-ca' && (vc.prevState === 'skill' || vc.prevState === 'normal')) return `v035:varka-azure:${vc.prevState}`;
    if (t.c === '沃雅妮莎' && t.a === 'attack' && (t.ni || 0) === 1 && t.al === 35
      && /windup\+9f|windup/i.test(vodyanitsaRawNotes)) return 'attackWindup';
    return '';
  };
  const expectedValid = [];
  let exInvalidSkill = 0, exAim = 0, exWalk = 0, exPlaceholderNormal = 0;
  tl.TL_ACTIONS.forEach((t, idx) => {
    // gcsim TODO 占位普攻不是可用动作，最终参考表必须排除；仅莉奈娅当前有这类占位行。
    if (t.c === '莉奈娅' && t.a === 'attack') { exPlaceholderNormal++; return; }
    if (t.a === 'walk') { exWalk++; return; }
    let keep = true;
    if (t.a === 'skill' && (t.p || '') !== '') {
      keep = holdSetOf(t.c, 'skill').has(t.p || '');
      if (!keep) exInvalidSkill++;
    } else if (t.a === 'aim') {
      const p = t.p || '';
      if (p === 'hold=1' || p === 'hold=2') keep = holdSetOf(t.c, 'aim').has(p);
      else if (p === '' && !t.ht) keep = true; // 真实 hold=0 未蓄力；带 ht 的是蓄力档别名
      else keep = false;
      if (!keep) exAim++;
    }
    if (!keep) return;
    expectedValid.push({
      name: t.c, a: t.a, p: t.p || '', ni: t.ni || 0, al: t.al ?? null, tlIndex: idx,
      conditionKeys: [...new Set((t.sc || []).flatMap((set) => (set || []).map((i) => tl.TL_STATUS_KEYS[i])))].sort(),
      variantMarker: expectedVariantMarker(t), lumiStage: t.lumiStage || '',
    });
  });
  assert.equal(expectedValid.length, 1464);
  assert.equal(exInvalidSkill, 207);
  assert.equal(exAim, 24);
  assert.equal(exWalk, 123);
  assert.equal(exPlaceholderNormal, 3);
  const expDeduped = [];
  const seenCond = new Set();
  for (const a of expectedValid) {
    const sig = JSON.stringify([a.name, a.a, a.ni, a.p, a.conditionKeys, a.variantMarker]);
    if (seenCond.has(sig)) continue;
    seenCond.add(sig); expDeduped.push(a);
  }
  assert.equal(expDeduped.length, 1432);
  const expGroups = new Map();
  for (const a of expDeduped) {
    const gk = JSON.stringify([a.name, a.a, a.ni, a.p]);
    if (!expGroups.has(gk)) expGroups.set(gk, []);
    expGroups.get(gk).push(a);
  }
  const IGNORE_ALWAYS = new Set([
    'riptide', 'ayato-burst-mark', 'mavuika-a4', 'mavuika-skill-recast-cd',
    'chasca-plunge-available', 'ifa-plunge-available', 'desolation',
    'skirk-burst-extinction', 'skirk-burst-extinction-anim', 'durin-burst-white',
    'xilonen-e-recast-cd',
  ]);
  const ignoredInTest = (name, a, key) => {
    if (IGNORE_ALWAYS.has(key)) return true;
    if (key === 'wanderer-a4') return a.a !== 'charge';
    if (key === 'wanderer-plunge-available') return !(name === '流浪者' && a.a === 'attack' && a.ni === 2);
    return false;
  };
  const condZhTest = (key) => {
    if (key.endsWith('::nightsoul-blessing')) return '夜魂加持';
    if (key === 'tartagliamelee') return '近战状态';
    if (key === 'wanderer-plunge-available') return '下落窗口';
    let n = String(tl.TL_STATUSES[key].n).trim();
    if (n.startsWith('普通攻击·')) n = n.slice('普通攻击·'.length);
    return n;
  };
  const baseNameTest = (name, a) => {
    switch (a.a) {
      case 'attack': return `普攻${a.ni}段`;
      case 'charge': return a.p === 'short=1' ? '短重击' : '重击';
      case 'high_plunge': return '高空下落';
      case 'low_plunge': return '低空下落';
      case 'dash': return '冲刺';
      case 'jump': return '跳跃';
      case 'burst': return 'Q技能';
      case 'aim': return a.p === '' ? '瞄准（无蓄力）' : a.p === 'hold=1' ? '瞄准（一段）' : '瞄准（二段）';
      case 'skill':
        if (a.p === 'hold=1') return '长按E技能（一档）';
        if (a.p === 'hold=2') return '长按E技能（二档）';
        return [...holdSetOf(name, 'skill')].some((x) => x !== '') ? '点按E技能' : 'E技能';
      default: throw new Error(`测试未知动作族 ${a.a}`);
    }
  };
  const specialTest = (name, a) => {
    if (a.lumiStage) {
      const labels = {
        fresh: 'E技能（起手）',
        feed1to3: '特殊E技能（投喂第1～3次）',
        ultimate: '特殊E技能（第4次·究极厉害形态）',
      };
      return { label: labels[a.lumiStage] || '', consumed: a.conditionKeys };
    }
    // v0.35 批准口径：主标题中文简称 + 实测形态小字；原始 TL sc 键只作机制追溯，不再重复叠成小字。
    if (name === '芙宁娜' && a.a === 'skill' && (a.al === 54 || a.al === 57)) return { label: 'E技能', consumed: a.conditionKeys };
    if (name === '菲米尼' && a.a === 'skill' && (a.al === 46 || a.al === 55 || a.al === 59)) return { label: 'E技能', consumed: a.conditionKeys };
    if (name === '布伦妮' && a.a === 'skill' && (a.al === 59 || a.al === 82)) {
      return { label: a.al === 82 ? '特殊E技能（咚锵锵·裁魔之惩）' : 'E技能', consumed: a.conditionKeys };
    }
    if (name === '哥伦比娅' && a.a === 'charge' && (a.al === 101 || a.al === 124)) {
      return { label: a.al === 124 ? '月露重击' : '重击', consumed: a.conditionKeys };
    }
    if (name === '法尔伽' && a.a === 'skill' && a.al === 68) return { label: '特殊E技能（四风将起）', consumed: a.conditionKeys };
    if (name === '法尔伽' && a.a === 'charge' && (a.al === 89 || a.al === 75)) return { label: '苍噬', consumed: a.conditionKeys };
    if (a.a === 'skill') {
      if (a.variantMarker === 'skillRecast') return { label: '再次施放E技能', consumed: [] };
      if (a.conditionKeys.includes('oz-active') || a.conditionKeys.includes('keqingstiletto')) {
        return { label: '再次施放E技能', consumed: ['oz-active', 'keqingstiletto'] };
      }
      if (name === '希诺宁' && a.al === 1) return { label: '再次施放E技能', consumed: [] };
    }
    return { label: '', consumed: [] };
  };
  const expectedFinal = [];
  for (const group of expGroups.values()) {
    const gs = group.slice().sort((x, y) => x.tlIndex - y.tlIndex);
    const sets = gs.map((x) => new Set(x.conditionKeys));
    const common = gs[0].conditionKeys.filter((k) => sets.every((s) => s.has(k)));
    const bare = (x) => x.conditionKeys.length === common.length && common.every((k) => x.conditionKeys.includes(k));
    let baseline = gs.find((x) => bare(x) && x.variantMarker !== 'skillRecast') || gs.find(bare);
    if (!baseline) baseline = gs[0];
    const ordered = [baseline, ...gs.filter((x) => x !== baseline)];
    // 芙宁娜两形态E、哥伦比娅两重击：批准口径为既有行在前、新增行在后（按源TL顺序，而非按谁更“中性”）。
    if ((gs[0].name === '芙宁娜' && gs[0].a === 'skill') || (gs[0].name === '哥伦比娅' && gs[0].a === 'charge')) {
      ordered.sort((x, y) => x.tlIndex - y.tlIndex);
    }
    for (const a of ordered) {
      const sp = specialTest(a.name, a);
      const conditions = [];
      if (a.variantMarker === 'attackWindup') conditions.push('前摇延长9帧');
      if (a.name === '沃雅妮莎' && a.a === 'attack' && (a.ni | 0) === 1 && a.al === 28) conditions.push('爆发状态中（+2帧）');
      if (a.name === '芙宁娜' && a.a === 'skill') conditions.push(a.al === 54 ? '荒性' : '芒性');
      if (a.name === '菲米尼' && a.a === 'skill') {
        if (a.al === 55) conditions.push('佩伊刻计');
        if (a.al === 59) conditions.push('四阶压力');
      }
      if (a.name === '菈乌玛' && a.a === 'charge') conditions.push(a.al === 64 ? '化为灵使' : '常规重击');
      if (a.name === '法尔伽' && a.a === 'charge') {
        if (a.al === 89) conditions.push('技能态起手（前摇14帧）');
        if (a.al === 75) conditions.push('普通攻击态起手（无前摇）');
      }
      for (const k of a.conditionKeys) {
        if (common.includes(k) || sp.consumed.includes(k) || ignoredInTest(a.name, a, k)) continue;
        const zh = condZhTest(k);
        if (!conditions.includes(zh)) conditions.push(zh);
      }
      expectedFinal.push({
        tlIndex: a.tlIndex, name: a.name, a: a.a, paramText: a.p, normalIndex: a.ni,
        label: sp.label || baseNameTest(a.name, a), conditions, variantMarker: a.variantMarker,
      });
    }
  }
  const dataFlat = [];
  for (const [name, ch] of Object.entries(data.chars)) for (const a of ch.actions) dataFlat.push({ ...a, name });
  assert.equal(expectedFinal.length, 1432);
  assert.deepEqual(dataFlat.map((a) => a.tlIndex), expectedFinal.map((a) => a.tlIndex), '最终动作列 tlIndex 集合/顺序应独立重算一致');
  for (let i = 0; i < expectedFinal.length; i++) {
    const e = expectedFinal[i], a = dataFlat[i];
    assert.equal(a.name, e.name);
    assert.equal(a.a, e.a);
    assert.equal(a.paramText, e.paramText);
    assert.equal(a.normalIndex, e.normalIndex);
    assert.equal(a.label, e.label, `tl${a.tlIndex} 主标题`);
    assert.deepEqual(a.conditions, e.conditions, `tl${a.tlIndex} 条件`);
    assert.equal(a.variantMarker || '', e.variantMarker, `tl${a.tlIndex} 真实分支标记`);
    if (a.variantMarker === 'skillTap') {
      const hasLongHold = [...holdSetOf(a.name, 'skill')].some((x) => x !== '');
      assert.equal(a.label, hasLongHold ? '点按E技能' : 'E技能', `${a.name}: skillTap 主名应按 TL_HOLD 长按档决定`);
    }
  }
  assert.equal(dataFlat.filter((a) => a.a === 'walk').length, 0);
  const unchargedAim = dataFlat.filter((a) => a.a === 'aim' && a.paramText === '');
  assert.equal(unchargedAim.length, 20, '真实未蓄力瞄准应补回 20 列');
  assert.ok(unchargedAim.every((a) => a.label === '瞄准（无蓄力）' && Number(a.params && a.params.hold) === 0 && a.aimDefaultTier === null), '未蓄力瞄准应有 raw hold=0 证据且命名正确');
  assert.ok(dataFlat.filter((a) => a.a === 'aim' && a.paramText === 'hold=1').every((a) => a.label === '瞄准（一段）' && Number(a.params && a.params.hold) === 1), '一段蓄力命名/证据错误');
  assert.ok(dataFlat.filter((a) => a.a === 'aim' && a.paramText === 'hold=2').every((a) => a.label === '瞄准（二段）' && Number(a.params && a.params.hold) === 2), '二段蓄力命名/证据错误');
  assert.ok(dataFlat.filter((a) => a.a === 'aim').every((a) => a.category === 'charged'), '全部瞄准（含无蓄力）都应在重击与下落攻击表');
  assert.deepEqual(data.meta.stats.byFamily, {
    attack: 575, charge: 105, high_plunge: 59, low_plunge: 61, aim: 50,
    skill: 196, burst: 132, dash: 127, jump: 127,
  });
  assert.deepEqual(data.meta.stats.byCategory, { normal: 575, burst: 132, charged: 275, other: 254, skill: 196 });
  assert.deepEqual(data.meta.stats.aimTiers, { uncharged: 20, hold1: 24, hold2: 6 });
  assert.deepEqual(data.meta.stats.excluded, { invalidSkillHolds: 207, aimNotShown: 24, walk: 123, placeholderNormal: 3, total: 357 });
  assert.equal(data.meta.stats.sourceActions, 1821);
  assert.equal(data.meta.stats.validBeforeDedupe, 1464);
  assert.equal(data.meta.stats.finalActions, 1432);
  assert.equal(data.meta.stats.dedupeCollapsed, 32);
  // 2c) v0.37：冷却语义只走 cooldownSpec；旧族内 min/max 与 cooldownRange 必须不存在。
  assert.equal(dataFlat.some((a) => Object.prototype.hasOwnProperty.call(a, 'cooldownRange')), false, '不得再有 action.cooldownRange');
  for (const a of dataFlat) {
    assert.equal(Object.prototype.hasOwnProperty.call(a, 'cooldown'), false, `${a.name}/${a.id}: 旧 cooldown 应删除`);
    assert.equal(Object.prototype.hasOwnProperty.call(a, 'cooldowns'), false, `${a.name}/${a.id}: 旧 cooldowns 应删除`);
    assert.equal(Object.prototype.hasOwnProperty.call(a.display || {}, 'cooldown'), false, `${a.name}/${a.id}: display 不应再有 cooldown`);
    assert.ok(Array.isArray(a.rawCooldowns), `${a.name}/${a.id}: rawCooldowns 审计数组`);
    assert.deepEqual(a.rawCooldown, a.rawCooldowns[0] || null, `${a.name}/${a.id}: rawCooldown 应为 rawCooldowns 首条审计`);
    if (a.rawCooldowns.length > 1) assert.ok(a.cooldownSpec && typeof a.cooldownSpec === 'object', `${a.name}/${a.id}: 多 raw 必须有显式 cooldownSpec`);
  }
  // 全 123 角色：skill/burst 每列必须有 cooldownSpec；普通/重击/其他默认无 spec（仅多raw显式定性例外）。
  for (const a of dataFlat) {
    if (a.category === 'skill' || a.category === 'burst') {
      assert.ok(a.cooldownSpec && typeof a.cooldownSpec === 'object', `${a.name}/${a.id}: E/Q 缺 cooldownSpec`);
      assert.ok(a.cooldownEvidence && typeof a.cooldownEvidence === 'object', `${a.name}/${a.id}: E/Q 缺 cooldownEvidence`);
    } else if (a.rawCooldowns.length <= 1) {
      assert.equal(a.cooldownSpec, null, `${a.name}/${a.id}: 非展示行（单raw/无raw）不应制造语义冷却`);
    }
  }
  const cdStats = data.meta.stats.cooldownDisplay;
  assert.ok(cdStats, 'meta.stats.cooldownDisplay 应存在');
  assert.deepEqual(cdStats.rowLabels, ['技能冷却开始延时', '技能冷却开始延时（最小）', '技能冷却时间', '技能冷却时间（最小）', '技能冷却时间（最大）']);
  assert.equal(Object.prototype.hasOwnProperty.call(cdStats, 'multiDurationFamilies'), false, '旧 multiDurationFamilies 应删除');
  assert.deepEqual(cdStats.modes, { fixed: 301, conditional: 3, none: 20, lockout: 1, dynamic: 3 });
  assert.equal(cdStats.displayActions, 328);
  assert.equal(cdStats.overrideCount, 57);
  assert.equal(data.meta.stats.withCooldownSpec, 330, 'cooldownSpec 330 = 328 E/Q + 2 个隐藏重击多raw显式定性');
  assert.equal(data.meta.stats.withCooldown, 322, 'rawCooldown 审计应有 322 个动作');
  assert.equal(data.meta.stats.displayRows.withCooldown, 328, '展示层 withCooldown 应统计 328 个 E/Q 语义冷却');
  assert.deepEqual(cdStats.sourceTlRowsWithMultipleEntries.map((x) => [x.tlIndex, x.includedInFinal]),
    [[188, false], [190, true], [759, true], [1343, true]], 'TL 原始多条冷却源行应恰为 4 条（菲米尼 E hold=1/空、玛拉妮重击、伊法重击）');
  assert.deepEqual(cdStats.multiRecordActions.map((x) => [x.character, x.action, x.tlIndex]), [
    ['菲米尼', 'skill', 190], ['玛拉妮', 'charge', 759], ['伊法', 'charge', 1343],
  ]);
  assert.equal(cdStats.multiRecordActions.every((x) => Array.isArray(x.rawCooldowns) && !('cooldowns' in x)), true, 'multiRecordActions 用 rawCooldowns 审计字段');
  // 达达利亚：进入=退场锁定（不计正式冷却），退出=事件起算动态 6–36/45；保留重击与瞄准。
  const tartaglia = data.chars['达达利亚'].actions;
  const tartagliaE = tartaglia.filter((a) => a.a === 'skill');
  assert.equal(tartagliaE.length, 2, '达达利亚 E 应保留常态/近战两列');
  assert.deepEqual(tartagliaE.map((a) => a.rawCooldown), [{ start: 14, duration: 60 }, { start: 11, duration: 480 }], '达达利亚 raw 帧审计仍保留 14/60 与 11/480');
  assert.deepEqual(tartagliaE.map((a) => a.cooldownSpec.mode), ['lockout', 'dynamic']);
  assert.equal(tartagliaE[0].cooldownSpec.lockout.durationFrame, 60);
  assert.equal(tartagliaE[0].cooldownSpec.duration.kind, 'none', '进入列不得把60帧锁当正式冷却时长');
  assert.equal(tartagliaE[1].cooldownSpec.start.kind, 'event');
  assert.equal(tartagliaE[1].cooldownSpec.start.probeFrame, 11, '达达利亚 raw 普通退出探针 start=11 保留审计');
  assert.equal(tartagliaE[1].cooldownSpec.start.minFrame, 0, '达达利亚动态开始延时最小值来自 gcsim Walk/Dash 退出分支=0，不是 raw 探针11');
  assert.deepEqual([tartagliaE[1].cooldownSpec.duration.minFrame, tartagliaE[1].cooldownSpec.duration.maxFrame, tartagliaE[1].cooldownSpec.duration.autoFrame], [360, 2160, 2700]);
  // v0.43：只有 dynamic/event 显式携带开始延时 minFrame；其他固定/条件/事件/none/lockout 不扩域。
  const dynamicStartRows = dataFlat.filter((a) => a.cooldownSpec && a.cooldownSpec.mode === 'dynamic').map((a) => ({
    character: a.name, tlIndex: a.tlIndex, probeFrame: a.cooldownSpec.start.probeFrame, minFrame: a.cooldownSpec.start.minFrame,
  }));
  assert.deepEqual(dynamicStartRows, [
    { character: '达达利亚', tlIndex: 626, probeFrame: 11, minFrame: 0 },
    { character: '早柚', tlIndex: 1198, probeFrame: 51, minFrame: 51 },
    { character: '绮良良', tlIndex: 1587, probeFrame: 15, minFrame: 15 },
  ], 'dynamic/event 三条开始延时最小值应显式为 0/51/15，probeFrame 保持原样');
  const minFrameRows = dataFlat.filter((a) => a.cooldownSpec && a.cooldownSpec.start && a.cooldownSpec.start.minFrame !== undefined);
  assert.equal(minFrameRows.length, 3, 'start.minFrame 只能出现在三条 dynamic/event');
  assert.equal(dataFlat.filter((a) => a.cooldownSpec && a.cooldownSpec.mode === 'fixed' && a.cooldownSpec.start && a.cooldownSpec.start.kind === 'event')
    .every((a) => !Object.prototype.hasOwnProperty.call(a.cooldownSpec.start, 'minFrame')), true, '14条 fixed/event 不得借 v0.43 扩域携带 minFrame');
  assert.ok(tartaglia.some((a) => a.a === 'charge' && a.category === 'charged'), '达达利亚重击数据不可删');
  assert.deepEqual(tartaglia.filter((a) => a.a === 'aim').map((a) => a.label), ['瞄准（无蓄力）', '瞄准（一段）'], '达达利亚瞄准（无蓄力/一段）数据不可删');
  const chargeNames = new Set(dataFlat.filter((a) => a.a === 'charge').map((a) => a.name));
  const aimNames = new Set(dataFlat.filter((a) => a.a === 'aim').map((a) => a.name));
  const bothChargeAim = [...aimNames].filter((n) => chargeNames.has(n));
  assert.deepEqual(bothChargeAim, ['达达利亚'], '只有达达利亚同时有重击与瞄准数据');
  // 菲米尼：常态600/潜猎180是条件替代，不是最小/最大；再按两列不新触发。
  const freminetSkill = data.chars['菲米尼'].actions.filter((a) => a.a === 'skill');
  assert.deepEqual(freminetSkill.map((a) => [a.tlIndex, a.cooldownSpec.mode]), [[190, 'conditional'], [191, 'none'], [196, 'none']]);
  assert.deepEqual(freminetSkill[0].cooldownSpec.duration.options, [
    { when: '常态', frame: 600 }, { when: '潜猎模式（Q后10秒）', frame: 180 },
  ]);
  assert.deepEqual(freminetSkill[0].rawCooldowns, [{ start: 35, duration: 180 }, { start: 35, duration: 600 }], '菲米尼 raw 180/600 保留审计');
  // 菲林斯：普通E 960；特殊北国枪阵按天赋6秒/源码360修正，raw 498/0保留 audit。
  const flinsE = data.chars['菲林斯'].actions.filter((a) => a.a === 'skill');
  assert.deepEqual(flinsE.map((a) => [a.tlIndex, a.cooldownSpec.mode, a.cooldownSpec.start.frame, a.cooldownSpec.duration.frame]),
    [[1098, 'fixed', 19, 960], [1099, 'fixed', 0, 360]]);
  assert.deepEqual(flinsE.map((a) => a.rawCooldown), [{ start: 19, duration: 960 }, { start: 0, duration: 498 }], '菲林斯 raw 498/0 保留审计');
  assert.match(flinsE[1].cooldownEvidence.note, /绝对帧/);
  assert.deepEqual(flinsE[1].cooldownEvidence.rawCooldowns.map((c) => [c.startDelay, c.duration, c.modifiedDuration]), [[0, 498, 0]], 'Flins raw 提取缺陷证据必须保留');
  // 隐藏冷却的重击保留原始多记录（仅审计，不上表）；多raw显式定性为 none，不猜冷却。
  for (const [name, tlIndex, start2, dur] of [['玛拉妮', 759, 198, 360], ['伊法', 1343, 473, 450]]) {
    const a = data.chars[name].actions.find((x) => x.tlIndex === tlIndex);
    assert.ok(a && a.category === 'charged');
    assert.deepEqual(a.rawCooldowns, [{ start: a.rawCooldowns[0].start, duration: dur }, { start: start2, duration: dur }]);
    assert.equal(a.cooldownSpec.mode, 'none', `${name} 重击多raw只能用 none 显式定性（延迟E触发，不是重击CD）`);
    assert.match(a.cooldownSpec.notes[0].text, /不是重击自己的冷却/);
    assert.equal(Object.prototype.hasOwnProperty.call(a.display, 'cooldown'), false, `${name} 重击 display 不显示技能冷却`);
    assert.deepEqual(a.display, { energyConsume: null, particleGain: null, resourceConsume: [], resourceGain: [] });
  }
  // raw 多冷却证据：仅 freminet(2条)/mualani/ifa 共 4 条 raw 动作；TL 4 条源行与之一一对应。
  const rawMulti = [];
  for (const gk of ['freminet', 'mualani', 'ifa']) {
    const raw = JSON.parse(fs.readFileSync(path.join(GCSIM, 'characters', `${gk}.json`), 'utf8'));
    for (const r of raw.actions || []) if ((r.cooldowns || []).length > 1) rawMulti.push([raw.name || gk, r.action, r.cooldowns.map((x) => [x.start_delay, x.duration])]);
  }
  assert.deepEqual(rawMulti, [
    ['freminet', 'skill', [[35, 180], [35, 600]]],
    ['freminet', 'skill', [[35, 180], [35, 600]]],
    ['mualani', 'charge', [[0, 360], [198, 360]]],
    ['ifa', 'charge', [[113, 450], [473, 450]]],
  ], 'gcsim raw 多冷却证据应完整覆盖 freminet×2 / mualani / ifa');
  for (const [name, ch] of Object.entries(data.chars)) {
    assert.ok(ch.actions.length > 0, `${name}: 应有候选动作列`);
    const fams = new Set(ch.actions.map((a) => a.a));
    if (name === '莉奈娅') {
      assert.equal(fams.has('attack'), false, '莉奈娅: gcsim TODO 占位普攻不得进入参考表');
      for (const fam of ['skill', 'burst']) assert.ok(fams.has(fam), `${name}: 缺少 ${fam}`);
    } else {
      for (const fam of ['attack', 'skill', 'burst']) assert.ok(fams.has(fam), `${name}: 缺少 ${fam}`);
    }
  }

  // 3) 原始事件：每个非空摘要至少能对应到该变体的一个 raw 候选动作；不凭空造值
  const rawCache = new Map();
  const rawIndex = new Map();
  const getRaw = (gk) => {
    if (!rawCache.has(gk)) rawCache.set(gk, JSON.parse(fs.readFileSync(path.join(GCSIM, 'characters', `${gk}.json`), 'utf8')));
    return rawCache.get(gk);
  };
  const getRawMap = (gk) => {
    if (!rawIndex.has(gk)) {
      const m = new Map();
      for (const r of getRaw(gk).actions || []) {
        const k = rawKey(r);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(r);
      }
      rawIndex.set(gk, m);
    }
    return rawIndex.get(gk);
  };
  let rawChecked = 0;
  for (const [name, ch] of Object.entries(data.chars)) {
    for (const a of ch.actions) {
      if (!a.energyConsume && !a.resourceConsume.length && !a.resourceGain.length) continue;
      const gk = ch.gk;
      const candidates = [];
      for (const k of a.rawKeys || []) for (const r of getRawMap(gk).get(k) || []) if (!candidates.includes(r)) candidates.push(r);
      assert.ok(candidates.length, `${name}/${a.id}: 应有 raw 候选`);
      if (a.energyConsume) {
        const expected = candidates.map((r) => summarize((r.energy || []).filter((x) => x.kind === 'drain'), () => true, ['start_delay', 'amount', 'source'])).filter(Boolean);
        assert.ok(expected.some((x) => JSON.stringify(x) === JSON.stringify(a.energyConsume)), `${name}/${a.id}: energyConsume 不来自 raw drain`);
      }
      if (a.resourceConsume.length) {
        const expected = candidates.map((r) => rawResourceSummary(r, ['consume'], 'consume')).filter((x) => x.length);
        assert.ok(expected.some((x) => JSON.stringify(x) === JSON.stringify(normResources(a.resourceConsume))), `${name}/${a.id}: resourceConsume 不来自 raw`);
      } else {
        assert.ok(candidates.some((r) => rawResourceSummary(r, ['consume'], 'consume').length === 0), `${name}/${a.id}: raw 所有候选都有 consume 但输出为空`);
      }
      if (a.resourceGain.length) {
        const expected = candidates.map((r) => rawResourceSummary(r, ['gain', 'enter'], 'acquire')).filter((x) => x.length);
        assert.ok(expected.some((x) => JSON.stringify(x) === JSON.stringify(normResources(a.resourceGain))), `${name}/${a.id}: resourceGain 不来自 raw`);
      } else {
        assert.ok(candidates.some((r) => rawResourceSummary(r, ['gain', 'enter'], 'acquire').length === 0), `${name}/${a.id}: raw 所有候选都有 gain/enter 但输出为空`);
      }
      rawChecked++;
    }
  }

  // 3b) 资源事件去重映射：全量 raw 观测 7708 → 有效组 7501 → 唯一事件 7027；
  //    生成物只取 TL 选中 raw，但同样满足 行数 = 有效行 + 忽略行、有效行 = 唯一事件 + 重复行，
  //    且所有动作各资源条目的 count 之和等于唯一事件数。
  const rawAll = JSON.parse(fs.readFileSync(path.join(GCSIM, 'index.json'), 'utf8'));
  let rawAllRows = 0, rawActiveRows = 0, rawUniqueEvents = 0;
  for (const c of rawAll.characters) {
    const chRaw = getRaw(c.key);
    for (const r of chRaw.actions || []) {
      const evs = r.special_resources || [];
      rawAllRows += evs.length;
      const sigs = new Set();
      for (const e of evs) {
        if (!['consume', 'gain', 'enter'].includes(e.kind)) continue;
        rawActiveRows++;
        const group = e.kind === 'consume' ? 'consume' : 'acquire';
        sigs.add(JSON.stringify([e.resource, group, Number(e.start_delay), canonicalAmount(e.amount)]));
      }
      rawUniqueEvents += sigs.size;
    }
  }
  assert.equal(rawAllRows, 7708, '全量 raw special_resources 行数');
  assert.equal(rawActiveRows, 7501, '全量 raw 有效资源行（consume+gain+enter）');
  assert.equal(rawUniqueEvents, 7027, '全量 raw 去重后唯一观测事件数');
  assert.equal(rawActiveRows - rawUniqueEvents, 474, '全量 raw 重复观测行数');
  const rs = data.meta.stats.resources;
  assert.equal(rs.sourceEventRows, rs.activeEventRows + rs.ignoredKindRows, '选中 raw 资源行守恒');
  assert.equal(rs.activeEventRows, rs.uniqueObservationEvents + rs.duplicateObservationRows, '选中 raw 去重守恒');
  assert.equal(rs.selectedRawEventRows, rs.uniqueObservationEvents);
  let summaryEventCount = 0;
  for (const ch of Object.values(data.chars)) {
    for (const a of ch.actions) {
      for (const x of a.resourceConsume) summaryEventCount += x.count;
      for (const x of a.resourceGain) summaryEventCount += x.count;
    }
  }
  assert.equal(summaryEventCount, rs.uniqueObservationEvents, '输出 count 之和应等于去重后唯一事件数');

  // 4) 粒子：所有 trigger_kind 都进入，已知触发与去重/未归属统计
  const ps = data.meta.stats.particles;
  assert.equal(ps.sourceRows, 211);
  assert.equal(ps.ownerUniqueRows + ps.ownerAmbiguousRows + ps.ownerUnmappedRows, ps.sourceRows);
  assert.equal(Object.values(ps.byTriggerKind).reduce((a, b) => a + b, 0), ps.attachedEvents);
  assert.ok(ps.attachedEvents + ps.dedupedRows === ps.ownerUniqueRows, '唯一归属行=去重后事件+场景重复行');
  assert.equal(ps.ownerUniqueRows, 194);
  assert.equal(ps.ownerAmbiguousRows, 4);
  assert.equal(ps.ownerUnmappedRows, 13);
  assert.equal(ps.attachedEvents, 190);
  assert.equal(ps.dedupedRows, 4);
  assert.deepEqual(ps.byTriggerKind, { direct_hit: 147, persistent_effect: 38, passive_on_hit: 4, reaction: 1 });
  const byChar = (c) => data.chars[c].actions;
  assert.deepEqual(byChar('纳西妲').find((a) => a.tlIndex === 1632).particleGain, { first: 126, last: 126, count: 1 });
  assert.deepEqual(byChar('凯亚').find((a) => a.tlIndex === 28).particleGain, { first: 103, last: 128, count: 2 });
  assert.deepEqual(byChar('丝柯克').find((a) => a.tlIndex === 250).particleGain, { first: 112, last: 112, count: 1 });
  assert.deepEqual(byChar('丝柯克').find((a) => a.tlIndex === 261).particleGain, { first: 209, last: 209, count: 1 });
  const unassigned = ps.unassigned;
  assert.ok(unassigned.every((x) => x.reason.startsWith('owner_variant_key') || x.reason.startsWith('aether 性别变体')));
  assert.ok(unassigned.some((x) => x.character === 'tartaglia' && x.reason.includes('多个')));
  assert.ok(unassigned.some((x) => x.character === 'aetheranemo'));
  // v4.3：莉奈娅旧 TL 的周期命中不再归属到三条隔离实测特殊E行；Lumi 1/2 两条均保留在未归属审计中，
  // 起手/投喂/究极三行的粒子全部来自策展块：前两行为 null，究极只取 first131/last1259/count3。
  const linneaStages = byChar('莉奈娅').filter((a) => a.a === 'skill');
  assert.deepEqual(linneaStages.map((a) => a.lumiStage), ['fresh', 'feed1to3', 'ultimate']);
  for (const a of linneaStages) {
    if (a.lumiStage === 'ultimate') assert.deepEqual(a.particleGain, { first: 131, last: 1259, count: 3 });
    else assert.equal(a.particleGain, null, `${a.label}: 粒子应为 null`);
  }
  assert.ok(unassigned.some((x) => x.character === 'linnea' && x.trigger_ability === 'Lumi Pound-Pound Pummeler 1' && x.absorbed_at === 270 && x.reason.startsWith('owner_variant_key') && x.reason.includes('无对应最终 TL 动作列')));
  assert.ok(unassigned.some((x) => x.character === 'linnea' && x.trigger_ability === 'Lumi Pound-Pound Pummeler 2' && x.absorbed_at === 535 && x.reason.startsWith('owner_variant_key')), 'Lumi 2 在三条隔离实测 E 行确立后也应留未归属审计，不得强塞给任一阶段');
  const vodyESkill = byChar('沃雅妮莎').find((a) => a.a === 'skill');
  assert.deepEqual(vodyESkill.particleGain, { first: 134, last: 324, count: 2 });
  assert.deepEqual(vodyESkill.display.particleGain, { first: 134, last: 134, count: 1 }, 'Vody E 保留 direct_hit，隐藏 al=59 之后的 persistent 粒子');
  assert.equal(byChar('莉奈娅').find((a) => a.a === 'burst').energyConsume.first, 4);
  assert.equal(byChar('沃雅妮莎').find((a) => a.a === 'burst').energyConsume.first, 8);
  // v0.35：粒子不读 TL 模板 pa，按候选 probe 的实际 particle 事件策展。只 Freminet al59 有自身粒子；
  // count 是去重事件条数=1（probe 单次粒子数量2不是事件数）。旧 al46 修正旧 CSV 的 Lv4@70 混入。
  const freminetSkills = byChar('菲米尼').filter((a) => a.a === 'skill');
  assert.deepEqual(freminetSkills.map((a) => [a.animationLength, a.label, a.conditions.join('/'), a.particleGain, a.display.particleGain]), [
    [46, 'E技能', '', { first: 129, last: 129, count: 1 }, { first: 129, last: 129, count: 1 }],
    [55, 'E技能', '佩伊刻计', null, null],
    [59, 'E技能', '四阶压力', { first: 137, last: 137, count: 1 }, { first: 137, last: 137, count: 1 }],
  ]);
  const curatedParticles = ps.curatedOverrides;
  assert.ok(Array.isArray(curatedParticles) && curatedParticles.length === 9, '应记录9条 v0.35 粒子策展（2条有值 + 7条明确null）');
  const cp = (n, al) => curatedParticles.find((x) => x.character === n && x.animationLength === al);
  assert.deepEqual(cp('菲米尼', 46).particleGain, { first: 129, last: 129, count: 1 });
  assert.match(cp('菲米尼', 46).source, /entry_variant\.timeline_rel_to_action_start\.energy_timeline/);
  assert.deepEqual(cp('菲米尼', 59).particleGain, { first: 137, last: 137, count: 1 });
  assert.match(cp('菲米尼', 59).source, /pressure_variants\[4\]\.timeline_rel_to_action_start\.energy_timeline/);
  for (const [n, al] of [['芙宁娜', 57], ['菈乌玛', 68], ['布伦妮', 82], ['哥伦比娅', 124], ['法尔伽', 68], ['法尔伽', 89], ['法尔伽', 75]]) {
    assert.equal(cp(n, al).particleGain, null, `${n} al${al}: 应显式策展为无自身粒子`);
    const row = byChar(n).find((a) => a.animationLength === al && ['skill', 'charge'].includes(a.a));
    assert.equal(row.particleGain, null, `${n} al${al}: 原始粒子参考应为 null`);
    assert.equal(row.display.particleGain, null, `${n} al${al}: 上表粒子应为 null`);
  }
  assert.deepEqual(byChar('胡桃').find((a) => a.a === 'charge' && a.conditions.includes('蝶引来生')).particleGain,
    { first: 103, last: 103, count: 1 }, '重击重复微差折叠后粒子只归属保留的动作列');

  // 5) Q1/Q3/Q4/Q7 代表样例
  const ht = byChar('胡桃');
  const htE = ht.find((a) => a.a === 'skill' && a.paramText === '');
  assert.equal(ht.filter((a) => a.a === 'skill' && a.paramText === '').length, 1, '胡桃 E 同条件重复变体折叠为一条');
  assert.equal(htE.label, 'E技能');
  assert.equal(htE.hit, null, '胡桃 E 的 Paramita (0 dmg) 不应算首次命中');
  assert.deepEqual(htE.effects, [{ key: 'paramita', cat: 'E', name: '蝶引来生', start: 0 }]);
  assert.deepEqual(htE.rawCooldown, { start: 14, duration: 960 });
  assert.deepEqual([htE.cooldownSpec.mode, htE.cooldownSpec.start.frame, htE.cooldownSpec.duration.frame], ['fixed', 14, 960]);
  assert.equal(ht.find((a) => a.a === 'attack' && a.normalIndex === 1).hit, 12);
  const htQ = ht.find((a) => a.a === 'burst');
  assert.equal(htQ.hit, 0);
  assert.deepEqual(htQ.energyConsume, { first: 68, last: 68, count: 1 });

  const gy = byChar('甘雨');
  const gyAims = gy.filter((a) => a.a === 'aim');
  assert.deepEqual(gyAims.map((a) => [a.paramText, a.label, a.hit]), [['', '瞄准（无蓄力）', 15], ['hold=1', '瞄准（一段）', 74], ['hold=2', '瞄准（二段）', 103]], '甘雨应按无蓄力/一段/二段三列输出，初段未蓄力命中15不得丢失');
  assert.ok(gyAims.every((a) => a.category === 'charged'), '甘雨三种瞄准均应位于重击与下落攻击表');
  const xyAims = byChar('宵宫').filter((a) => a.a === 'aim');
  assert.deepEqual(xyAims.map((a) => [a.paramText, a.label, a.hit, a.animationLength]), [['', '瞄准（无蓄力）', 15, 26], ['hold=1', '瞄准（一段）', 86, 97], ['hold=2', '瞄准（二段）', 103, 114]], '宵宫高蓄力二段亦应保留，新增无蓄力命中15');

  const sk = byChar('丝柯克');
  const skE = sk.find((a) => a.a === 'skill' && a.paramText === '' && a.animationLength === 43);
  assert.equal(skE.cooldownSpec.start.kind, 'event', '丝柯克 E 点按以状态结束为冷却起算事件');
  assert.ok(skE.rawCooldown.start > skE.animationLength, '丝柯克 E raw 自动耗尽探针晚于动作结束，保留审计');
  assert.ok(skE.resourceConsume.some((x) => x.resource === 'serpents_subtlety' && x.count > 1 && x.last > x.first));
  assert.ok(skE.resourceGain.some((x) => x.resource === 'serpents_subtlety' && x.count >= 1));
  const skB = sk.find((a) => a.a === 'burst' && a.animationLength === 151);
  assert.deepEqual(skB.particleGain, { first: 209, last: 209, count: 1 });

  for (const a of byChar('伊法').filter((x) => x.a === 'burst' && x.animationLength === 95)) {
    if (a.conditionKeys.includes('ifa::nightsoul-blessing')) {
      assert.ok(a.resourceConsume.some((x) => x.resource === 'nightsoul' && x.first === 5 && x.last === 179 && x.count === 30));
    } else {
      assert.equal(a.resourceConsume.length, 0);
    }
  }
  const nv = byChar('那维莱特');
  const nvShort = nv.find((a) => a.a === 'charge' && a.paramText === 'short=1');
  assert.equal(nvShort.animationLength, 101);
  assert.equal(nvShort.hit, 58);
  assert.equal(nvShort.label, '短重击');
  assert.deepEqual(nv.filter((a) => a.a === 'charge' && a.paramText === 'short=1').length, 1);
  assert.equal(nv.find((a) => a.a === 'skill' && a.paramText === '').rawCooldown.start, 20);
  const fz = byChar('芙宁娜');
  assert.deepEqual(fz.find((a) => a.a === 'skill' && a.paramText === '').particleGain, { first: 208, last: 1168, count: 3 });
  const mv = byChar('玛薇卡');
  assert.ok(mv.find((a) => a.a === 'skill' && a.animationLength === 28).resourceConsume.some((x) => x.resource === 'nightsoul'));
  const mvE28 = mv.find((a) => a.a === 'skill' && a.animationLength === 28);
  assert.deepEqual(mvE28.resourceGain.find((x) => x.resource === 'nightsoul'), {
    resource: 'nightsoul', name: '夜魂值', first: 0, last: 0, count: 1,
  }, '玛薇卡 E al28 同 @0 amount80 的 enter+gain 只算一次获得');
  const mvQ = mv.find((a) => a.a === 'burst' && a.animationLength === 141);
  assert.deepEqual(mvQ.resourceGain.find((x) => x.resource === 'nightsoul'), {
    resource: 'nightsoul', name: '夜魂值', first: 87, last: 87, count: 1,
  }, '玛薇卡 Q @87 三次探针观察到的 nightsoul +10 只算一次获得');
  const mvQConsumeNs = mvQ.resourceConsume.find((x) => x.resource === 'nightsoul');
  assert.ok(mvQConsumeNs && mvQConsumeNs.count > 1 && mvQConsumeNs.last > mvQConsumeNs.first, '不同时刻的消耗事件仍分别计数');

  // 5b) 最终命名/条件固定样例：中文主标题、条件只写真正差异，不把寻常状态或实现窗口当必须条件。
  assert.equal(data.meta.labelPending, false);
  assert.equal(dataFlat.every((a) => a.labelPending === false), true);
  assert.equal(dataFlat.some((a) => a.conditions.some((c) => c.includes('断流'))), false, '断流是寻常共存，不应写为必须条件');
  const tarta = byChar('达达利亚');
  for (const a of tarta) {
    assert.equal(a.conditions.includes('断流'), false);
    assert.equal(a.conditions.some((c) => c.includes('魔王武装')), false, '近战状态用短标签，不用状态全名');
  }
  assert.deepEqual(tarta.filter((a) => a.a === 'attack' && a.normalIndex === 1).map((a) => [a.conditions, a.label]),
    [[[], '普攻1段'], [['近战状态'], '普攻1段']], '达达利亚远程断流候选为裸基线，近战候选标近战状态');
  assert.deepEqual(tarta.find((a) => a.a === 'burst' && a.conditions.length === 0).conditions, [], '达达利亚远程 Q 为裸基线');
  assert.deepEqual(tarta.find((a) => a.a === 'skill' && a.conditions.includes('近战状态')).conditions, ['近战状态']);

  const ayato = byChar('神里绫人');
  assert.equal(ayato.some((a) => a.conditions.includes('普通攻击·神里流·转')), false, 'ayato-burst-mark 不显示为条件');
  assert.deepEqual(ayato.filter((a) => a.a === 'attack' && a.normalIndex === 1).map((a) => [a.conditions, a.label]),
    [[[], '普攻1段'], [['泷廻鉴花'], '普攻1段']], '绫人普攻以 burst-mark 候选为裸基线，E 状态标泷廻鉴花');

  assert.deepEqual(ht.filter((a) => a.a === 'charge').map((a) => [a.label, a.conditions]),
    [['重击', []], ['重击', ['蝶引来生']]], '胡桃重击只留无状态基线与蝶引来生两条');
  assert.deepEqual(ht.filter((a) => a.a === 'attack' && a.normalIndex === 5).map((a) => a.conditions),
    [[], ['蝶引来生']]);
  assert.deepEqual(ht.filter((a) => a.a === 'attack' && a.normalIndex === 6).map((a) => a.conditions),
    [[], ['蝶引来生']]);
  assert.deepEqual(ht.filter((a) => a.a === 'low_plunge' || a.a === 'high_plunge').map((a) => [a.label, a.conditions]), [
    ['高空下落', []], ['高空下落', ['蝶引来生']], ['低空下落', []], ['低空下落', ['蝶引来生']],
  ]);

  assert.deepEqual(mv.filter((a) => a.a === 'attack' && a.normalIndex === 1).map((a) => [a.label, a.conditions]),
    [['普攻1段', []], ['普攻1段', ['死生之炉']]], '玛薇卡普攻公共夜魂/a4 不写，只有死生之炉变体带条件');
  assert.deepEqual(mv.filter((a) => a.a === 'skill').map((a) => [a.label, a.conditions]), [
    ['长按E技能（一档）', []], ['长按E技能（一档）', ['死生之炉']], ['点按E技能', []], ['点按E技能', ['死生之炉']],
  ]);
  const durinQ = byChar('杜林').filter((a) => a.a === 'burst');
  assert.deepEqual(durinQ.map((a) => [a.label, a.conditions]), [['Q技能', ['白化之是']], ['Q技能', ['黑度之否']]], '杜林 Q 黑白形态均带条件，无伪装的无条件基线');
  const varesaBurst = byChar('瓦雷莎').filter((a) => a.a === 'burst');
  assert.deepEqual(varesaBurst.map((a) => [a.label, a.conditions]), [['Q技能', ['逐击', '夜魂加持']], ['Q技能', ['角力搏摔']]], '瓦雷莎 Q 特化形态均带条件');
  assert.deepEqual(byChar('菲谢尔').filter((a) => a.a === 'skill').map((a) => [a.label, a.conditions]),
    [['E技能', []], ['再次施放E技能', []]], '菲谢尔 oz-active 重按用专用主名');
  assert.deepEqual(byChar('刻晴').filter((a) => a.a === 'skill').map((a) => [a.label, a.conditions]),
    [['E技能', []], ['再次施放E技能', []]], '刻晴星斗归位二段用专用主名');
  assert.deepEqual(byChar('希诺宁').filter((a) => a.a === 'skill').map((a) => [a.label, a.conditions]),
    [['再次施放E技能', []], ['E技能', ['夜魂加持']]], '希诺宁短施放用专用主名，普通 E 的夜魂态标夜魂加持');
  const wandererCharge = byChar('流浪者').filter((a) => a.a === 'charge');
  assert.deepEqual(wandererCharge.map((a) => [a.label, a.conditions]), [
    ['重击', []], ['重击', ['梦迹一风', '羽画·风姿华歌']], ['重击', ['羽画·风姿华歌']],
  ], '流浪者重击两条风姿华歌变体用 a4 区分，a4 只在此保留');
  assert.deepEqual(byChar('流浪者').filter((a) => a.a === 'attack' && a.normalIndex === 2).map((a) => [a.label, a.conditions]), [
    ['普攻2段', []], ['普攻2段', ['羽画·风姿华歌']], ['普攻2段', ['下落窗口']],
  ], '流浪者普攻2段的下落窗口独立候选不折叠、不伪装成普通普攻');
  assert.equal(byChar('基尼奇').filter((a) => a.a === 'attack' && a.normalIndex === 1).some((a) => a.conditions.includes('普通攻击·夜阳斗技')), false, 'desolation 普通状态名不作为条件');
  assert.equal(dataFlat.some((a) => a.a === 'aim' && a.label === '瞄准射击'), false, '不得使用旧“瞄准射击”名');
  assert.equal(dataFlat.filter((a) => a.a === 'aim').every((a) => ['瞄准（无蓄力）', '瞄准（一段）', '瞄准（二段）'].includes(a.label)), true, '瞄准主标题只允许无蓄力/一段/二段三种新命名');
  assert.equal(dataFlat.some((a) => a.a === 'aim' && a.label === '一段'), false, '旧孤零零“一段”标题不得残留');

  // 无事件数据不等于 0：流浪者没有 resource 行；草元素等无资源角色不输出空资源组
  assert.equal(byChar('流浪者').every((a) => a.resourceConsume.length === 0 && a.resourceGain.length === 0), true);

  // 5c) normal_cancel_summary 独立匹配：summary.compact variant ↔ raw 动作 ↔ 最终显示的普攻变体。
  const summaryRows = testParseCsv(fs.readFileSync(path.join(GCSIM, 'normal_cancel_summary.csv'), 'utf8'));
  const summaryByTl = new Map();
  let matchedSummaryRows = 0;
  let retiredSummaryRows = 0;
  summaryRows.forEach((row, ri) => {
    const rawActions = (getRaw(row.character).actions || []).filter((r) =>
      (r.normal_index || 0) === (Number(row.normal_index) || 0) && testCompactVariant(r) === row.variant);
    assert.ok(rawActions.length > 0, `summary ${row.character}/${row.normal_index}/${row.variant} 应能反查到 raw 动作`);
    const keySet = new Set(rawActions.map(rawKey));
    // v0.35：Freminet attack-key 探针实际进入的是 Lv4 特殊E，gcsim-data 已在 TL 中归为 skill al59；
    // 旧 CSV 的 freminet/1/skill 行是探针里的 state=skill 误名，保留审计但不得再挂到任何普通普攻列。
    if (row.character === 'freminet' && String(row.normal_index) === '1' && row.variant === 'skill') {
      const falselyAttached = dataFlat.some((a) => a.a === 'attack' && a.character === '菲米尼' && (a.rawKeys || []).some((k) => keySet.has(k)));
      assert.equal(falselyAttached, false, '已归为特殊E的 Freminet skill-state 探针不得再标成异常普攻');
      assert.deepEqual(byChar('菲米尼').filter((a) => a.a === 'attack').map((a) => [a.normalIndex, a.animationLength]),
        [[1, 47], [2, 49], [3, 65], [4, 86]], 'Freminet 普通普攻只保留四个真实 normal-state 段');
      retiredSummaryRows++;
      return;
    }
    let found = false;
    for (const a of dataFlat) {
      if (a.a !== 'attack') continue;
      if (data.chars[a.character].gk !== row.character) continue;
      if (!(a.rawKeys || []).some((k) => keySet.has(k))) continue;
      found = true;
      if (!summaryByTl.has(a.tlIndex)) summaryByTl.set(a.tlIndex, { idx: new Set(), followups: new Set() });
      const entry = summaryByTl.get(a.tlIndex);
      entry.idx.add(ri);
      for (const k of testSummaryFollowups(row)) entry.followups.add(k);
    }
    assert.ok(found, `summary ${row.character}/${row.normal_index}/${row.variant} 应匹配至少一个最终显示的普攻变体`);
    if (found) matchedSummaryRows++;
  });
  assert.equal(retiredSummaryRows, 1, '仅 freminet/1/skill 一行因实际为特殊E而退出普攻匹配');
  assert.equal(matchedSummaryRows, summaryRows.length - 1, '除已查明的一行外，所有 normal_cancel_summary 行仍须匹配最终普攻');
  for (const a of dataFlat.filter((x) => x.a === 'attack')) {
    const entry = summaryByTl.get(a.tlIndex);
    if (entry) {
      assert.equal(a.cancelProfile.kind, 'normal-summary', `${a.character}/${a.id}: 异常普攻 cancelProfile`);
      assert.equal(a.cancelProfile.normalSummary.rows, entry.idx.size);
      assert.deepEqual(a.normalCancelEvidence.followups, [...entry.followups].sort());
      assert.deepEqual(a.cancelProfile.normalSummary.followups, [...entry.followups].sort());
      assert.equal(a.normalCancelEvidence.source, 'normal_cancel_summary.csv');
    } else {
      assert.equal(a.cancelProfile.kind, 'normal-default', `${a.character}/${a.id}: 普通普攻 cancelProfile`);
      assert.equal(a.cancelProfile.normalSummary, null);
      assert.equal(a.normalCancelEvidence, null);
    }
  }
  assert.equal(data.meta.stats.transitionVisibility.normalCancelSummary.sourceRows, summaryRows.length);
  assert.equal(data.meta.stats.transitionVisibility.normalCancelSummary.matchedRows, summaryRows.length - 1);
  assert.equal(data.meta.stats.transitionVisibility.normalCancelSummary.unmatchedRows, 1);
  assert.deepEqual(data.meta.stats.transitionVisibility.normalCancelSummary.unmatched, [{ character: 'freminet', normal_index: 1, variant: 'skill' }]);
  assert.equal(data.meta.stats.transitionVisibility.normal.summaryActions, summaryByTl.size);
  assert.equal(data.meta.stats.transitionVisibility.normal.defaultActions,
    dataFlat.filter((x) => x.a === 'attack').length - summaryByTl.size);

  // 5d) 下表可见性独立重算：普攻默认三类、异常普攻 summary 实测后续+换人、非弓无瞄准、真实腾空窗口。
  const VIS_KEYS = ['attack', 'charge', 'aim', 'low_plunge', 'high_plunge', 'skill', 'burst', 'dash', 'jump', 'walk', 'swap'];
  const runtimeFile = path.join(GCSIM, 'airborne_runtime.csv');
  const runtimeSource = fs.existsSync(runtimeFile) ? 'airborne_runtime.csv' : null;
  const runtimeRows = fs.existsSync(runtimeFile)
    ? testParseCsv(fs.readFileSync(runtimeFile, 'utf8')).filter((r) => testTrue(r.window_valid)).map((r) => ({
      character: r.character, action: r.action, params: r.params || '', state: r.state || '',
      animationLength: Number(r.animation_length),
      toLow: Number(r.to_low_plunge), toHigh: Number(r.to_high_plunge),
      kind: String(r.plunge_kind || '').toLowerCase(),
      start: r.plunge_start === '' || r.plunge_start === undefined ? null : Number(r.plunge_start),
    })) : [];
  const expectedPlunge = (a, name) => {
    const gk = data.chars[name].gk;
    let matches = runtimeRows.filter((r) =>
      r.character === gk && r.action === a.a && r.params === (a.paramText || '') &&
      r.state === (a.state || '') && r.animationLength === a.animationLength);
    if (matches.length > 1) {
      const exact = matches.filter((r) => r.toHigh === a.transitions.high_plunge && r.toLow === a.transitions.low_plunge);
      if (exact.length) matches = exact;
    }
    if (matches.length) {
      let low = false, high = false, lowStart = null, highStart = null;
      for (const r of matches) {
        let rLow = r.kind.includes('low');
        let rHigh = r.kind.includes('high');
        if (!rLow && !rHigh) {
          rLow = r.toLow < r.animationLength;
          rHigh = r.toHigh < r.animationLength;
        }
        if (rLow) { low = true; lowStart = r.start !== null ? r.start : a.transitions.low_plunge; }
        if (rHigh) { high = true; highStart = r.start !== null ? r.start : a.transitions.high_plunge; }
      }
      return { low, high, lowStart, highStart, source: runtimeSource };
    }
    if (a.a === 'jump') {
      const low = a.transitions.low_plunge !== null && a.transitions.low_plunge < a.animationLength;
      const high = a.transitions.high_plunge !== null && a.transitions.high_plunge < a.animationLength;
      return { low, high, lowStart: low ? a.transitions.low_plunge : null, highStart: high ? a.transitions.high_plunge : null,
        source: low || high ? 'jump-fallback' : null };
    }
    return { low: false, high: false, lowStart: null, highStart: null, source: null };
  };
  const expectedVisibleTargetCounts = Object.fromEntries(VIS_KEYS.map((k) => [k, 0]));
  // 目标动作白名单只认该角色 TL_CHARS.actions 里真正存在的可用变体族；
  // 弓手的瞄准/蓄力瞄准是武器类能力（无独立 aim 变体行也不能误删），
  // 换人由队伍提供，低空/高空下落另可由本动作的实测腾空窗口证明。
  const targetFamiliesByChar = new Map();
  for (const [name, ch] of Object.entries(data.chars)) {
    const tlc = tl.TL_CHARS[name];
    const fams = new Set(((tlc && tlc.actions) || []).map((i) => tl.TL_ACTIONS[i].a));
    const rawFamilies = new Set((getRaw(ch.gk).actions || []).map((r) => r.action));
    for (const k of VIS_KEYS) {
      if (k === 'swap' || !fams.has(k)) continue;
      assert.ok(rawFamilies.has(k), `${name}: TL_CHARS 有 ${k} 变体，但 raw 没有实际动作`);
    }
    if (String((tlc && tlc.wp) || '').toLowerCase() === 'bow') fams.add('aim');
    targetFamiliesByChar.set(name, fams);
  }
  let checkedVisibility = 0;
  for (const [name, ch] of Object.entries(data.chars)) {
    const bow = String((tl.TL_CHARS[name] && tl.TL_CHARS[name].wp) || '').toLowerCase() === 'bow';
    const targetFamilies = targetFamiliesByChar.get(name);
    for (const a of ch.actions) {
      const raw = a.transitions;
      const ev = summaryByTl.get(a.tlIndex);
      const expVis = Object.fromEntries(VIS_KEYS.map((k) => [k, false]));
      const expVal = Object.fromEntries(VIS_KEYS.map((k) => [k, null]));
      const set = (k, v) => {
        if (v === null || v === undefined) return;
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) { expVis[k] = true; expVal[k] = n; }
      };
      if (a.a === 'attack') {
        for (const k of ['attack', 'charge', 'walk']) set(k, raw[k]);
        if (ev) {
          set('swap', raw.swap);
          for (const k of ev.followups) {
            if (k === 'aim' && !bow) continue;
            if (k === 'low_plunge' || k === 'high_plunge') continue;
            if (Object.prototype.hasOwnProperty.call(raw, k)) set(k, raw[k]);
          }
        }
      } else {
        for (const k of VIS_KEYS) {
          if (k === 'low_plunge' || k === 'high_plunge') continue;
          if (k === 'aim' && !bow) continue;
          set(k, raw[k]);
        }
      }
      const plunge = expectedPlunge(a, name);
      if (plunge.low) set('low_plunge', plunge.lowStart !== null ? plunge.lowStart : raw.low_plunge);
      if (plunge.high) set('high_plunge', plunge.highStart !== null ? plunge.highStart : raw.high_plunge);
      const canTarget = (k) => {
        if (k === 'swap') return true;
        if (k === 'low_plunge') return targetFamilies.has(k) || plunge.low;
        if (k === 'high_plunge') return targetFamilies.has(k) || plunge.high;
        return targetFamilies.has(k);
      };
      for (const k of VIS_KEYS) {
        if (expVis[k] && !canTarget(k)) { expVis[k] = false; expVal[k] = null; }
      }
      // v4.3 / 莉奈娅：Aim 未实现，武器弓位与 raw to_aim 占位均不算可用目标（所有行隐藏瞄准）；
      // 起手/投喂窗口内 E键/普攻键被真实拦截为特殊E，普通 attack/skill 目标行必须隐藏，
      // 改用 keyTransitions 单独提示“连续点按E键或普攻键→特殊E技能”13f。究极行普通目标仍可见。
      if (name === '莉奈娅') {
        expVis.aim = false;
        expVal.aim = null;
        if (a.lumiStage === 'fresh' || a.lumiStage === 'feed1to3') {
          expVis.attack = false;
          expVal.attack = null;
          expVis.skill = false;
          expVal.skill = null;
        }
      }
      assert.deepEqual(a.transitionsVisible, expVis, `${name}/${a.id}: transitionsVisible 重算不一致`);
      assert.deepEqual(a.visibleTransitions, expVal, `${name}/${a.id}: visibleTransitions 重算不一致`);
      assert.equal(a.transitionsVisible.aim && !bow, false, `${name}/${a.id}: 非弓不应有后接瞄准`);
      if (name === '莉奈娅') assert.equal(a.transitionsVisible.aim, false, `${name}/${a.id}: Aim未实现，不应显示后接瞄准`);
      for (const k of VIS_KEYS) {
        if (!a.transitionsVisible[k] || k === 'swap') continue;
        assert.ok(canTarget(k), `${name}/${a.id}: 后接 ${k} 可见但角色没有该目标动作的变体/能力/窗口证据`);
      }
      for (const k of VIS_KEYS) {
        if (k === 'low_plunge' || k === 'high_plunge') continue;
        if (a.transitionsVisible[k]) assert.equal(a.visibleTransitions[k], a.transitions[k], `${name}/${a.id}: ${k} 可见值应取 raw`);
      }
      if (plunge.low || plunge.high) {
        assert.ok(a.cancelProfile.plunge, `${name}/${a.id}: 真实腾空窗口缺 plunge 证据`);
        assert.equal(a.cancelProfile.plunge.low, plunge.low);
        assert.equal(a.cancelProfile.plunge.high, plunge.high);
        assert.equal(a.cancelProfile.plunge.source, plunge.source);
      } else {
        assert.equal(a.cancelProfile.plunge, null, `${name}/${a.id}: 非腾空不应声称有 plunge`);
        assert.equal(a.transitionsVisible.low_plunge, false);
        assert.equal(a.transitionsVisible.high_plunge, false);
      }
      for (const k of VIS_KEYS) if (expVis[k]) expectedVisibleTargetCounts[k]++;
      checkedVisibility++;
    }
  }
  assert.equal(checkedVisibility, data.meta.stats.finalActions);
  assert.deepEqual(data.meta.stats.transitionVisibility.visibleTargetActions, expectedVisibleTargetCounts);
  assert.equal(data.meta.stats.transitionVisibility.airborne.source, runtimeSource);
  assert.equal(data.meta.stats.transitionVisibility.airborne.jumpFallbackActions,
    dataFlat.filter((a) => a.cancelProfile.plunge && a.cancelProfile.plunge.source === 'jump-fallback').length);

  // 普通普攻默认只显示普通攻击/重击/移动；异常普攻才额外有实测的 others 与换人。
  const huN1 = ht.find((a) => a.a === 'attack' && a.normalIndex === 1);
  assert.deepEqual(Object.keys(huN1.transitionsVisible).filter((k) => huN1.transitionsVisible[k]).sort(), ['attack', 'charge', 'walk']);
  assert.equal(huN1.transitionsVisible.swap, false);
  const barbaraN4 = byChar('芭芭拉').find((a) => a.a === 'attack' && a.normalIndex === 4);
  assert.equal(barbaraN4.cancelProfile.kind, 'normal-summary');
  assert.deepEqual(Object.keys(barbaraN4.transitionsVisible).filter((k) => barbaraN4.transitionsVisible[k]).sort(),
    ['attack', 'charge', 'dash', 'jump', 'swap', 'walk']);
  assert.equal(barbaraN4.visibleTransitions.swap, barbaraN4.transitions.swap);
  assert.equal(barbaraN4.transitions.aim, 32, 'raw transitions.aim 仍保留供审计，但非弓不可见');
  assert.equal(barbaraN4.visibleTransitions.walk, barbaraN4.transitions.walk);
  const chascaQ = byChar('恰斯卡').find((a) => a.a === 'burst' && a.animationLength === 114);
  assert.equal(chascaQ.transitions.low_plunge, 114, 'TL raw 默认 animation_length 保留审计');
  assert.equal(chascaQ.visibleTransitions.low_plunge, 102, '真实 status 下落窗口显示 plunge_start=102');
  assert.equal(chascaQ.transitionsVisible.high_plunge, false, '仅 low 窗口不显示高空下落');
  assert.equal(byChar('甘雨').find((a) => a.a === 'aim' && a.paramText === 'hold=1').transitionsVisible.aim, true);
  assert.equal(byChar('神里绫华').find((a) => a.a === 'skill').transitionsVisible.aim, false);
  const alhaithamSkillOne = byChar('艾尔海森').find((a) => a.a === 'skill' && a.paramText === 'hold=1');
  assert.equal(alhaithamSkillOne.transitionsVisible.low_plunge, true);
  assert.equal(alhaithamSkillOne.visibleTransitions.low_plunge, 35);
  assert.equal(alhaithamSkillOne.transitionsVisible.high_plunge, false);
  const varesaN1Special = byChar('瓦雷莎').find((a) => a.a === 'attack' && a.animationLength === 143);
  assert.equal(varesaN1Special.visibleTransitions.high_plunge, 20);
  assert.equal(varesaN1Special.transitionsVisible.low_plunge, false);
  const wandererN2Window = byChar('流浪者').find((a) => a.a === 'attack' && a.animationLength === 65);
  assert.equal(wandererN2Window.visibleTransitions.low_plunge, 0);
  assert.equal(wandererN2Window.transitionsVisible.high_plunge, false);
  const xiaoJump = byChar('魈').find((a) => a.a === 'jump' && a.animationLength === 58);
  assert.equal(xiaoJump.transitionsVisible.low_plunge, true);
  assert.equal(xiaoJump.transitionsVisible.high_plunge, true);
  assert.equal(xiaoJump.visibleTransitions.low_plunge, 5);
  assert.equal(xiaoJump.visibleTransitions.high_plunge, 5);
  for (const a of dataFlat.filter((x) => x.cancelProfile.kind === 'normal-default')) {
    const targetFamilies = targetFamiliesByChar.get(a.character);
    for (const k of ['aim', 'skill', 'burst', 'dash', 'jump', 'swap', 'low_plunge', 'high_plunge']) {
      assert.equal(a.transitionsVisible[k], false, `${a.character}/${a.id}: 默认普攻不应显示 ${k}`);
    }
    if (!targetFamilies.has('charge')) assert.equal(a.transitionsVisible.charge, false, `${a.character}/${a.id}: 无重击变体不应显示后接重击`);
  }
  // 5d-2) 后接目标白名单回归：无重击数据的角色（含弓手）不能靠 to_charge 占位帧显示“后接重击”；
  // 有已实现瞄准/蓄力瞄准的弓手仍保留“后接瞄准”，非弓仍隐藏；其他无重击数据的角色同样隐藏。
  // 莉奈娅的 Aimed() 未实现属 v4.3 显式例外，由 5f 块逐行精确断言全部隐藏后接瞄准。
  for (const name of ['宵宫', '甘雨', '温迪']) {
    const rawAct = getRaw(data.chars[name].gk).actions || [];
    assert.equal(rawAct.some((r) => r.action === 'charge'), false, `${name}: raw 不应有重击变体`);
    assert.ok(rawAct.some((r) => r.action === 'aim'), `${name}: raw 应有瞄准/蓄力瞄准变体`);
    const list = byChar(name);
    assert.ok(list.length > 0, `${name}: 应有动作数据`);
    for (const a of list) {
      assert.equal(a.transitionsVisible.charge, false, `${name}/${a.id}: 无重击数据不应显示后接重击`);
      assert.equal(a.visibleTransitions.charge, null, `${name}/${a.id}: 后接重击应整项为 null`);
    }
    assert.ok(list.some((a) => a.transitionsVisible.aim === true), `${name}: 有瞄准/蓄力瞄准的弓手应保留后接瞄准`);
  }
  for (const name of ['重云', '优菈', '迪卢克', '嘉明']) {
    assert.equal((getRaw(data.chars[name].gk).actions || []).some((r) => r.action === 'charge'), false, `${name}: raw 不应有重击变体`);
    assert.ok(byChar(name).every((a) => a.transitionsVisible.charge === false), `${name}: 非弓无重击数据同样应隐藏后接重击`);
  }
  assert.ok(byChar('胡桃').some((a) => a.transitionsVisible.charge === true), '有重击变体的角色应保留后接重击');
  assert.ok(byChar('神里绫华').every((a) => a.transitionsVisible.aim === false), '非弓应隐藏后接瞄准');

  // 5e) 上表伪影过滤：normal/charged 原始字段保留但 display 空白；skill/burst 仅保留可证明的窗口内事件。
  const af = data.meta.stats.artifactFilter;
  const sumSummaryCounts = (actions, pick) => actions.reduce((n, a) => n + (pick(a) || 0), 0);
  const sbActionsAll = dataFlat.filter((a) => a.category === 'skill' || a.category === 'burst');
  // v4.3：莉奈娅三阶段E的展示字段由隔离实测策展，绕过对旧TL原始事件的 artifactFilter；
  // artifactFilter 汇总只统计实际经过该过滤器的行，三阶段E的精确字段/粒子由 5f 独立断言覆盖。
  const sbActions = sbActionsAll.filter((a) => !a.lumiStage);
  assert.equal(af.skillBurst.energy.sourceEvents, sumSummaryCounts(sbActions, (a) => a.energyConsume && a.energyConsume.count));
  assert.equal(af.skillBurst.energy.displayedEvents, sumSummaryCounts(sbActions, (a) => a.display.energyConsume && a.display.energyConsume.count));
  for (const [bucket, field] of [['resourceConsume', 'resourceConsume'], ['resourceGain', 'resourceGain']]) {
    assert.equal(af.skillBurst[bucket].sourceEvents,
      sbActions.reduce((n, a) => n + a[field].reduce((m, x) => m + x.count, 0), 0), `${bucket} raw source events`);
    assert.equal(af.skillBurst[bucket].displayedEvents,
      sbActions.reduce((n, a) => n + a.display[field].reduce((m, x) => m + x.count, 0), 0), `${bucket} display events`);
  }
  assert.equal(af.skillBurst.particles.sourceEvents, sumSummaryCounts(sbActions, (a) => a.particleGain && a.particleGain.count));
  assert.equal(af.skillBurst.particles.displayedEvents, sumSummaryCounts(sbActions, (a) => a.display.particleGain && a.display.particleGain.count));
  for (const bucket of ['energy', 'resourceConsume', 'resourceGain', 'particles']) {
    const b = af.skillBurst[bucket];
    assert.equal(b.displayedEvents + Object.values(b.excludedByReason).reduce((x, y) => x + y, 0), b.sourceEvents, `${bucket} 事件守恒`);
  }
  for (const a of sbActionsAll) {
    assert.ok(a.display, `${a.character}/${a.id}: 缺 display`);
    if (a.display.energyConsume) {
      assert.ok(a.display.energyConsume.last <= a.animationLength, `${a.character}/${a.id}: display 能量应在动画窗口内`);
      assert.ok(!a.energyConsume || a.display.energyConsume.count <= a.energyConsume.count);
    }
    for (const [field] of [['resourceConsume'], ['resourceGain']]) {
      for (const d of a.display[field]) {
        assert.ok(d.last <= a.animationLength, `${a.character}/${a.id}: display ${field} 应在动画窗口内`);
        const r = a[field].find((x) => x.resource === d.resource);
        assert.ok(r, `${a.character}/${a.id}: display ${field}.${d.resource} 不在 raw 中`);
        assert.ok(d.count <= r.count && d.first >= r.first && d.last <= r.last, `${a.character}/${a.id}: display ${field} 应是 raw 子集`);
      }
    }
    if (a.display.particleGain) {
      assert.ok(a.particleGain && a.display.particleGain.count <= a.particleGain.count, `${a.character}/${a.id}: display 粒子应是 raw 子集`);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(a.display, 'cooldown'), false, `${a.character}/${a.id}: display 不再承载冷却`);
    assert.ok(a.cooldownSpec && typeof a.cooldownSpec === 'object', `${a.character}/${a.id}: E/Q 冷却改由 cooldownSpec 表达`);
  }
  for (const a of dataFlat.filter((x) => x.category === 'normal' || x.category === 'charged')) {
    assert.deepEqual(a.display, { energyConsume: null, particleGain: null, resourceConsume: [], resourceGain: [] },
      `${a.character}/${a.id}: normal/charged 上表只能留首次命中/效果`);
  }
  const normalHidden = af.normalChargedHidden.normal;
  const chargedHidden = af.normalChargedHidden.charged;
  assert.equal(normalHidden.withParticleGain, dataFlat.filter((a) => a.category === 'normal' && a.particleGain !== null).length);
  assert.equal(normalHidden.withResourceConsume, dataFlat.filter((a) => a.category === 'normal' && a.resourceConsume.length > 0).length);
  assert.equal(chargedHidden.withCooldown, dataFlat.filter((a) => a.category === 'charged' && a.rawCooldown !== null).length);
  assert.ok(normalHidden.withParticleGain > 0 && normalHidden.withResourceConsume > 0, '普攻原始粒子/资源伪影确实存在但被 UI 隐藏');
  const mvESample = mv.find((a) => a.a === 'skill' && a.animationLength === 28);
  assert.equal(mvESample.resourceConsume[0].last, 744);
  assert.equal(mvESample.display.resourceConsume[0].last <= 28, true);
  assert.equal(mvESample.display.resourceConsume[0].count <= mvESample.resourceConsume[0].count, true);
  assert.deepEqual(mvESample.display.particleGain, { first: 98, last: 98, count: 1 });
  const mvQSample = mv.find((a) => a.a === 'burst' && a.animationLength === 141);
  assert.equal(mvQSample.resourceConsume.find((x) => x.resource === 'nightsoul').last, 585);
  assert.equal(mvQSample.display.resourceConsume.find((x) => x.resource === 'nightsoul').last <= 141, true);
  assert.equal(mvQSample.display.resourceGain.find((x) => x.resource === 'nightsoul').first, 87);
  const skESample = byChar('丝柯克').find((a) => a.a === 'skill' && a.paramText === '' && a.animationLength === 43);
  assert.equal(skESample.resourceConsume[0].count, 64);
  assert.deepEqual(skESample.display.resourceConsume, [], '丝柯克 E 的长尾周期消耗只保留 raw');
  assert.equal(skESample.display.resourceGain[0].resource, 'serpents_subtlety');
  const furinaESample = byChar('芙宁娜').find((a) => a.a === 'skill' && a.animationLength === 54);
  assert.equal(furinaESample.particleGain.count, 3);
  assert.equal(furinaESample.display.particleGain, null, '芙宁娜 E 的后台持续效果粒子不应显示在 E 上');
  const ganyuESample = byChar('甘雨').find((a) => a.a === 'skill' && a.animationLength === 28);
  assert.ok(ganyuESample.particleGain && ganyuESample.particleGain.count === 1);
  assert.equal(ganyuESample.display.particleGain, null);
  const nahidaESample = byChar('纳西妲').find((a) => a.a === 'skill' && a.animationLength === 32);
  assert.ok(nahidaESample.particleGain && nahidaESample.particleGain.count === 1);
  assert.equal(nahidaESample.display.particleGain, null);
  assert.equal(af.resourceMetadataSource, 'resource_events.csv');
  assert.equal(af.particleAttributionSource, 'particles.csv');
  assert.deepEqual(af.rawAuditFields, ['energyConsume', 'particleGain', 'resourceConsume', 'resourceGain', 'rawCooldown', 'rawCooldowns', 'cooldownEvidence']);

  // 5f) v4.3 审计角色（莉奈娅/沃雅妮莎）+ v0.35 六个缺帧角色均单独精确断言；
  // 其余 115 个未涉本轮缺帧接入的角色仍逐项通用聚合，并与 v4.3 最终快照完全一致（只缩小快照范围，不放松重算）。
  const v035GapNames = ['芙宁娜', '菲米尼', '菈乌玛', '布伦妮', '哥伦比娅', '法尔伽'];
  const newNames = ['莉奈娅', '沃雅妮莎', ...v035GapNames];
  const oldFlat = dataFlat.filter((a) => !newNames.includes(a.name));
  const oldCount = (fn) => oldFlat.filter(fn).length;
  const oldSum = (fn) => oldFlat.reduce((n, a) => n + fn(a), 0);
  assert.equal(new Set(oldFlat.map((a) => a.name)).size, 115);
  assert.equal(oldFlat.length, 1345, '115 个未涉缺帧接入角色的动作列数应按 v4.3 快照 + 本轮补回 20 条未蓄力瞄准');
  assert.equal(oldFlat.filter((a) => a.a === 'aim' && a.paramText === '').length, 20, '本轮补回的 20 条真实无蓄力瞄准均应位于这批角色');
  assert.equal(oldCount((a) => a.hit !== null), 1032, '补回 20 条未蓄力瞄准首次命中后旧快照命中列 1012→1032');
  // v0.43-5：此旧角色子集(115人，不含布伦妮)旧快照346条effects含流浪者A4假effect1条；剔除后345条。
  // 布伦妮在下方v035Cases单独精确断言effects=[]（她原本不计入本老角色聚合）。
  assert.equal(oldSum((a) => a.effects.length), 345);
  assert.equal(oldCount((a) => a.energyConsume !== null), 121);
  assert.equal(oldCount((a) => a.particleGain !== null), 164);
  assert.equal(oldCount((a) => a.rawCooldown !== null), 302);
  const oldCategories = (cat) => oldFlat.filter((a) => a.category === cat).length;
  assert.deepEqual({ normal: oldCategories('normal'), burst: oldCategories('burst'), charged: oldCategories('charged'), other: oldCategories('other'), skill: oldCategories('skill') },
    { normal: 542, burst: 124, charged: 261, other: 238, skill: 180 }, '115 个未涉缺帧接入角色的分类统计应按 v4.3 快照 + 20 条未蓄力瞄准（重击与下落攻击表）');
  for (const name of newNames) {
    assert.ok(data.chars[name], `缺少 v4.3 审计角色 ${name}`);
    assert.equal(Object.prototype.hasOwnProperty.call(data.fallback, name), false, `${name} 已有 TL，不应进入 fallback`);
  }
  const linneaActions = byChar('莉奈娅');
  const vodyActions = byChar('沃雅妮莎');
  // ---- 莉奈娅：只允许三阶段特殊E + Q/冲刺/跳跃；gcsim TODO 占位普攻 3 列不进入最终表 ----
  assert.equal(tl.TL_ACTIONS.filter((t) => t.c === '莉奈娅' && t.a === 'attack').length, 3, 'TL 中仍应保留 3 条莉奈娅占位普攻供审计');
  assert.equal(data.meta.stats.excluded.placeholderNormal, 3);
  assert.equal(linneaActions.length, 6);
  assert.deepEqual(linneaActions.map((a) => a.label), ['Q技能', '冲刺', '跳跃', 'E技能（起手）', '特殊E技能（投喂第1～3次）', '特殊E技能（第4次·究极厉害形态）']);
  assert.equal(linneaActions.some((a) => a.a === 'attack'), false, '莉奈娅 TODO 占位普攻不应上表');
  assert.equal(linneaActions.some((a) => a.a === 'aim'), false, 'Aim 未实现，不应有莉奈娅瞄准列');
  assert.ok(linneaActions.every((a) => a.conditions.length === 0), '莉奈娅 v4.3 六行均无旧状态条件小字');
  const linneaByStage = Object.fromEntries(linneaActions.filter((a) => a.lumiStage).map((a) => [a.lumiStage, a]));
  assert.deepEqual(Object.keys(linneaByStage), ['fresh', 'feed1to3', 'ultimate']);
  const [linneaFresh, linneaFeed, linneaUlt] = [linneaByStage.fresh, linneaByStage.feed1to3, linneaByStage.ultimate];
  const linneaRawTransitions = {
    fresh: { attack: 33, charge: 44, aim: 44, low_plunge: 44, high_plunge: 44, skill: 44, burst: 15, dash: 14, jump: 14, walk: 32, swap: 13 },
    feed1to3: { attack: 16, charge: 44, aim: 44, low_plunge: 44, high_plunge: 44, skill: 16, burst: 15, dash: 14, jump: 14, walk: 32, swap: 13 },
    ultimate: { attack: 124, charge: 124, aim: 124, low_plunge: 124, high_plunge: 124, skill: 124, burst: 124, dash: 70, jump: 70, walk: 107, swap: 124 },
  };
  for (const [stage, a] of [['fresh', linneaFresh], ['feed1to3', linneaFeed], ['ultimate', linneaUlt]]) {
    assert.equal(a.a, 'skill');
    assert.equal(a.category, 'skill');
    assert.equal(a.variantMarker, `lumi:${stage}`, `莉奈娅 ${stage} 真实分支标记`);
    assert.equal(a.linneaSpecial.stageId, stage, `莉奈娅 ${stage} 数据来源 stageId`);
    assert.equal(a.linneaSpecial.source, 'gcsim-extract/data/special_mechanics/linnea_v43.json');
    assert.deepEqual(a.transitions, linneaRawTransitions[stage], `莉奈娅 ${stage}: 原始 transitions 应保留 TL f 原值供审计，包含已隐藏的占位目标`);
  }
  // 起手/投喂：无直接命中；只保留超厉害形态@48；停手 CD +78/1080；无粒子；隐藏普通 attack/skill 并给出按键→特殊E的 13f。
  const linneaSuperEffect = [{ key: 'linnea-super-power', cat: 'E', name: '露米·超厉害形态', start: 48, rowLabel: 'E · 露米·超厉害形态（窗口结束未再点按时）' }];
  for (const [stage, a] of [['fresh', linneaFresh], ['feed1to3', linneaFeed]]) {
    assert.equal(a.hit, null, `莉奈娅 ${stage}: 起手/投喂无直接命中`);
    assert.equal(a.energyConsume, null, `莉奈娅 ${stage}: 直接充能应 null`);
    assert.equal(a.particleGain, null, `莉奈娅 ${stage}: 粒子应 null`);
    assert.equal(a.display.particleGain, null, `莉奈娅 ${stage}: 上表粒子应 null`);
    assert.deepEqual(a.rawCooldown, { start: 78, duration: 1080 }, `莉奈娅 ${stage}: 停手 raw CD +78/1080`);
    assert.deepEqual([a.cooldownSpec.mode, a.cooldownSpec.start.frame, a.cooldownSpec.duration.frame], ['fixed', 78, 1080]);
    assert.deepEqual(a.effects, linneaSuperEffect, `莉奈娅 ${stage}: 只保留超厉害形态@48`);
    assert.deepEqual(a.keyTransitions, [{ label: '连续点按E键或普攻键→特殊E技能', frame: 13 }]);
    assert.deepEqual(a.transitionsVisible, {
      attack: false, charge: false, aim: false, low_plunge: false, high_plunge: false, skill: false,
      burst: true, dash: true, jump: true, walk: true, swap: true,
    }, `莉奈娅 ${stage}: 普通 attack/skill/aim/重击/下落均隐藏，其余可取消`);
    assert.deepEqual(a.visibleTransitions, {
      attack: null, charge: null, aim: null, low_plunge: null, high_plunge: null, skill: null,
      burst: 15, dash: 14, jump: 14, walk: 32, swap: 13,
    });
  }
  // 究极：hit31；究极一击@31 + 普通厉害形态@0；CD +30/1080；粒子 first131/last1259/count3；
  // 只有普通 attack/skill/burst/dash/jump/walk/swap 可见，aim/charge/下落隐藏。
  assert.equal(linneaUlt.hit, 31, '莉奈娅 ultimate: 直接 hit 应为31');
  assert.equal(linneaUlt.energyConsume, null);
  assert.deepEqual(linneaUlt.rawCooldown, { start: 30, duration: 1080 }, '莉奈娅 ultimate: raw CD +30/1080');
  assert.deepEqual([linneaUlt.cooldownSpec.mode, linneaUlt.cooldownSpec.start.frame, linneaUlt.cooldownSpec.duration.frame], ['fixed', 30, 1080]);
  assert.deepEqual(linneaUlt.particleGain, { first: 131, last: 1259, count: 3 }, '莉奈娅 ultimate: 粒子 first131/last1259/count3');
  assert.deepEqual(linneaUlt.display.particleGain, { first: 131, last: 1259, count: 3 });
  assert.deepEqual(linneaUlt.effects, [
    { key: 'linnea-ultimate-form', cat: 'E', name: '露米·究极厉害形态（一击）', start: 31, rowLabel: 'E · 露米·究极厉害形态（一击）' },
    { key: 'linnea-standard-power', cat: 'E', name: '露米·普通厉害形态', start: 0, rowLabel: 'E · 露米·普通厉害形态（持续出击）' },
  ]);
  assert.deepEqual(linneaUlt.keyTransitions, []);
  assert.deepEqual(linneaUlt.transitionsVisible, {
    attack: true, charge: false, aim: false, low_plunge: false, high_plunge: false, skill: true,
    burst: true, dash: true, jump: true, walk: true, swap: true,
  });
  assert.deepEqual(linneaUlt.visibleTransitions, {
    attack: 124, charge: null, aim: null, low_plunge: null, high_plunge: null, skill: 124,
    burst: 124, dash: 70, jump: 70, walk: 107, swap: 124,
  });
  // Q/dash/jump 及三阶段 E：所有行 Aim 未实现，后接瞄准必须全隐藏；Q/dash/jump 重击同样无数据隐藏。
  for (const a of linneaActions) {
    assert.equal(a.transitionsVisible.aim, false, `莉奈娅/${a.label}: Aim 未实现，后接瞄准应隐藏`);
    assert.equal(a.visibleTransitions.aim, null);
    assert.equal(a.transitionsVisible.charge, false, `莉奈娅/${a.label}: 无重击变体，后接重击应隐藏`);
    assert.equal(a.visibleTransitions.charge, null);
  }
  // Q/dash/jump 仍保留普通解析；Q 效果为露米·超厉害形态@92（Q 本身无直接命中）。
  const linneaQ = linneaActions.find((a) => a.a === 'burst');
  assert.equal(linneaQ.hit, null);
  assert.deepEqual(linneaQ.effects.map((e) => [e.name, e.start]), [['露米·超厉害形态', 92]]);
  assert.deepEqual(linneaQ.rawCooldown, { start: 0, duration: 900 });
  assert.deepEqual([linneaQ.cooldownSpec.mode, linneaQ.cooldownSpec.start.frame, linneaQ.cooldownSpec.duration.frame], ['fixed', 0, 900]);
  assert.equal(linneaQ.particleGain, null);
  for (const a of linneaActions.filter((x) => ['dash', 'jump'].includes(x.a))) {
    assert.equal(a.hit, null);
    assert.equal(a.rawCooldown, null);
    assert.equal(a.cooldownSpec, null);
    assert.equal(a.particleGain, null);
  }

  // ---- 沃雅妮莎：N1 三变体（基础 al26 / windup al35 / 爆发状态中al28）与当前TL快照一致 ----
  assert.equal(vodyActions.length, 11);
  assert.deepEqual(vodyActions.map((a) => a.label), ['普攻1段', '普攻1段', '普攻1段', '普攻2段', '普攻3段', '普攻4段', 'Q技能', '重击', '冲刺', '跳跃', 'E技能']);
  const vodyN1 = vodyActions.filter((a) => a.a === 'attack' && a.normalIndex === 1);
  assert.equal(vodyN1.length, 3);
  assert.deepEqual(vodyN1.map((a) => [a.tlIndex, a.animationLength, a.canQueueAfter, a.conditions.join('/'), a.variantMarker || '', a.hit]), [
    [815, 28, 15, '爆发状态中（+2帧）', '', 15], // 爆发状态中：Q中 N1（源码 windup=2）
    [804, 26, 13, '十二弦的泪歌/宣叙·晨声纷流', '', 13], // 基础/其它状态
    [805, 35, 22, '前摇延长9帧/十二弦的泪歌/宣叙·晨声纷流', 'attackWindup', 22], // windup
  ]);
  assert.equal(vodyN1[0].variantMarker || '', '');
  assert.equal(vodyN1[1].variantMarker || '', '');
  assert.equal(vodyN1[2].variantMarker, 'attackWindup');
  assert.deepEqual(vodyActions.map((a) => [a.label, a.conditions.join('/'), a.hit]), [
    ['普攻1段', '爆发状态中（+2帧）', 15], ['普攻1段', '十二弦的泪歌/宣叙·晨声纷流', 13],
    ['普攻1段', '前摇延长9帧/十二弦的泪歌/宣叙·晨声纷流', 22], ['普攻2段', '', 13], ['普攻3段', '', 23],
    ['普攻4段', '', 34], ['Q技能', '', 95], ['重击', '', 52], ['冲刺', '', null], ['跳跃', '', null], ['E技能', '', 34],
  ]);
  assert.deepEqual(vodyActions.find((a) => a.a === 'skill').effects.map((e) => e.name), ['宣叙·晨声纷流', '十二弦的泪歌']);
  // 能量/资源/粒子：Q 各自消耗 60（事件时刻 4/8）；新角色没有 special_resources 资源事件。E 的粒子见上方。
  for (const [name, list, first] of [['莉奈娅', linneaActions, 4], ['沃雅妮莎', vodyActions, 8]]) {
    const q = list.find((a) => a.a === 'burst');
    assert.deepEqual(q.energyConsume, { first, last: first, count: 1 }, `${name} Q 能量消耗`);
    assert.deepEqual(q.display.energyConsume, q.energyConsume, `${name} Q 能量应保留（窗口内）`);
    for (const a of list) {
      assert.deepEqual(a.resourceConsume, [], `${name} 无消费资源`);
      assert.deepEqual(a.resourceGain, [], `${name} 无获取资源`);
    }
  }
  assert.equal(vodyActions.find((a) => a.a === 'skill').display.particleGain.first, 134);
  // 非弓沃雅妮莎不显示瞄准；莉奈娅因 Aim 未实现亦全隐藏。两者都没有可用重击变体，后接重击必须隐藏。
  assert.equal(vodyActions.some((a) => a.transitionsVisible.aim), false, '法器沃雅妮莎不应有后接瞄准');
  assert.equal(linneaActions.some((a) => a.transitionsVisible.aim), false, '莉奈娅 Aim 未实现，不应有后接瞄准');
  assert.equal(linneaActions.some((a) => a.transitionsVisible.charge), false, '岩弓莉奈娅无重击变体，不应有后接重击');

  // 5g) v0.35 六角色真实缺帧：命名/条件/命中/效果/CD/粒子全部按批准口径与 TL 数值逐字段断言。
  const v035Counts = { 芙宁娜: 12, 菲米尼: 12, 菈乌玛: 10, 布伦妮: 9, 哥伦比娅: 9, 法尔伽: 18 };
  for (const [name, n] of Object.entries(v035Counts)) assert.equal(byChar(name).length, n, `${name}: v0.35 动作列数`);
  const v035Cases = [
    ['芙宁娜', 'skill', [
      ['E技能', ['荒性'], 54, 18, 18, ['孤心沙龙@0'], { start: 0, duration: 1200 }, { first: 208, last: 1168, count: 3 }, ''],
      ['E技能', ['芒性'], 57, 15, null, ['孤心沙龙@0'], { start: 10, duration: 1200 }, null, ''],
    ]],
    ['菈乌玛', 'charge', [
      ['重击', ['化为灵使'], 64, 49, null, ['灵使形态@49'], null, null, 'v035:lauma-deer:enter'],
      ['重击', ['常规重击'], 68, 67, 68, [], null, null, 'v035:lauma-deer:normal'],
    ]],
    ['布伦妮', 'skill', [
      // v0.43-5：旧['振铃鼓舞@26']是无条件动作effect；现只允许本人初始E命中真实Swirl后由核心开窗，数据动作表effects=[]。
      ['E技能', [], 59, 27, 26, [], { start: 25, duration: 900 }, { first: 126, last: 126, count: 1 }, ''],
      ['特殊E技能（咚锵锵·裁魔之惩）', [], 82, 65, 30, [], null, null, ''],
    ]],
    ['哥伦比娅', 'charge', [
      ['重击', [], 101, 57, 72, [], null, null, ''],
      ['月露重击', [], 124, 43, 62, [], null, null, ''],
    ]],
    ['法尔伽', 'charge', [
      ['重击', [], 81, 55, 41, [], null, null, ''],
      ['苍噬', ['技能态起手（前摇14帧）'], 89, 74, 40, [], null, null, 'v035:varka-azure:skill'],
      ['苍噬', ['普通攻击态起手（无前摇）'], 75, 60, 40, ['苍牙之誓@40'], null, null, 'v035:varka-azure:normal'],
    ]],
  ];
  for (const [name, kind, expected] of v035Cases) {
    const actual = byChar(name).filter((a) => a.a === kind).map((a) => [
      a.label, a.conditions, a.animationLength, a.canQueueAfter, a.hit,
      a.effects.map((e) => `${e.name}@${e.start}`), a.rawCooldown, a.particleGain, a.variantMarker || '',
    ]);
    assert.deepEqual(actual, expected, `${name} 的 v0.35 ${kind} 精确断言`);
  }
  const varkaSkillRows = byChar('法尔伽').filter((a) => a.a === 'skill');
  assert.deepEqual(varkaSkillRows.map((a) => [
    a.label, a.conditions, a.animationLength, a.canQueueAfter, a.hit, a.effects.map((e) => `${e.name}@${e.start}`),
    a.rawCooldown, a.particleGain, a.variantMarker || '',
  ]), [
    ['E技能', [], 55, 43, 40, ['狂飙突进@39'], { start: 39, duration: 960 }, { first: 97, last: 97, count: 1 }, ''],
    ['特殊E技能（四风将起）', [], 68, 55, 34, ['苍牙之誓@43'], null, null, ''],
  ], '法尔伽普通E与四风特殊E应并存且各自数值来自TL');
  for (const [name, kind] of v035Cases) {
    for (const a of byChar(name).filter((x) => x.a === kind)) {
      assert.deepEqual(a.energyConsume, null, `${name}/${a.label}: 本轮缺帧skill/charge均无直接充能事件`);
      assert.deepEqual(a.resourceConsume, [], `${name}/${a.label}: 无special_resources消费`);
      assert.deepEqual(a.resourceGain, [], `${name}/${a.label}: 无special_resources获取`);
    }
  }
  const varkaSpecialE = varkaSkillRows.find((a) => a.animationLength === 68);
  assert.deepEqual(varkaSpecialE.energyConsume, null, '法尔伽四风特殊E无直接充能');
  assert.deepEqual(varkaSpecialE.resourceConsume, []);
  assert.deepEqual(varkaSpecialE.resourceGain, []);
  for (const a of freminetSkills) {
    assert.deepEqual(a.energyConsume, null, `菲米尼/${a.label}: E行无直接充能`);
    assert.deepEqual(a.resourceConsume, []);
    assert.deepEqual(a.resourceGain, []);
  }
  for (const name of ['菈乌玛', '哥伦比娅', '法尔伽']) {
    for (const a of byChar(name).filter((x) => x.a === 'charge')) {
      assert.deepEqual(a.resourceConsume, [], `${name}/${a.label}: 重击无special_resources消费`);
      assert.deepEqual(a.resourceGain, [], `${name}/${a.label}: 重击无special_resources获取`);
    }
  }
  // 新行是 rawMatch=unmatched 的 TL 真实候选行（含不单列的 Freminet 压力重复观测），不伪装成旧 raw 匹配，
  // 也不据旧 raw 回填粒子/资源。
  assert.equal(dataFlat.filter((a) => a.rawMatch === 'unmatched').length, 9);
  assert.equal(data.meta.stats.rawMatch.unmatched, 9);
  assert.equal(data.meta.stats.rawMatch.specialCurated, 3, 'specialCurated 仍只指莉奈娅隔离实测三行');
  for (const name of v035GapNames) {
    assert.equal(Object.prototype.hasOwnProperty.call(data.fallback, name), false, `${name} 已有TL，不应进入fallback`);
  }

  // 6) fallback 10 人：v4.2 新角色已有 TL，不再回落；6 个面板 E/Q 秒值转帧，4 个明确无数据
  const expectedFallback = {
    '奇偶·男性': null, '奇偶·女性': null, '洛恩': [1080, 900], '安娜丝塔夏': null,
    '瓦列里': [600, 900], '米提亚': [1080, 900], '达妮卡': null,
    '薇斯纳': [1080, 900], '卡齐娜': [1200, 1080], '奈芙尔': [540, 900],
  };
  assert.deepEqual(Object.keys(data.fallback), Object.keys(expectedFallback));
  for (const [name, exp] of Object.entries(expectedFallback)) {
    const x = data.fallback[name];
    if (exp === null) {
      assert.equal(x.unavailable, true);
      assert.deepEqual(x.cooldowns, { skill: null, burst: null });
      assert.ok(x.reason);
    } else {
      assert.equal(x.unavailable, false);
      assert.deepEqual([x.cooldowns.skill, x.cooldowns.burst], exp, `${name} fallback 冷却帧`);
    }
  }

  console.log('PASS action timing data test');
  console.log(`  generated=${fs.statSync(DATA_FILE).size} bytes; actions=${recomputed}; event-bearing raw-checked=${rawChecked}`);
  console.log(`  hit=${data.meta.stats.withHit}; effects=${data.meta.stats.effectRows}; energy=${data.meta.stats.withEnergyConsume}; particles=${data.meta.stats.withParticleGain}; cooldown=${data.meta.stats.withCooldown}`);
  console.log(`  particles rows=${ps.sourceRows} unique=${ps.ownerUniqueRows} ambiguous=${ps.ownerAmbiguousRows} unmapped=${ps.ownerUnmappedRows} events=${ps.attachedEvents} deduped=${ps.dedupedRows} kinds=${JSON.stringify(ps.byTriggerKind)}`);
  console.log(`  resources selectedRows=${rs.sourceEventRows} active=${rs.activeEventRows} unique=${rs.uniqueObservationEvents} dupRows=${rs.duplicateObservationRows} ignoredKinds=${rs.ignoredKindRows}; allRaw=${rawAllRows}/${rawActiveRows}/${rawUniqueEvents}; fallback=${data.meta.stats.fallback.available}/${data.meta.stats.fallback.unavailable}`);
}

try { main(); } catch (e) { console.error(e && e.stack || e); process.exitCode = 1; }
