// 生成 src/js/data_avatars.js
// 数据来源（BetterGI 源码快照，自动探测 better-genshin-impact-*）：
//   1) BetterGenshinImpact/GameTask/AutoFight/Assets/combat_avatar.json
//      → 角色标准名、id、内置角色表次序（name 必须与之一致，否则动作会被静默过滤）
//      → 该文件里的 alias 列表：**只**用来在网页的搜索框里匹配角色，永远不会显示出来，
//        也不会写进任何导出的 JSON（页面上一律只显示标准名）。
//      → 0.67.0 起还有 elementalType（英文元素）：只作元素兜底/交叉校验（见下）。
//   2) BetterGenshinImpact/GameTask/AutoCombo[/ComboBuild]/AvatarProfiles.cs
//      → 元素标签（每个角色恰好一个 "X元素"），无档案者再走兜底链，最终才归入元素类型 0
//   3) genshin-db（可选）：①快照里连 AvatarProfiles.cs 都没有时，用中文名 → elementText 兜底；
//      ②角色星级（rarity 4/5）直接按中文名从 genshin-db 导入；genshin-db 未收录的新角色用
//        RARITY_FALLBACK 预置（当前：达妮卡 5★、安娜丝塔夏 5★；旅行者取 5★）。
//
// 编号规则（**已有角色必须稳定**，否则现有策略里的动作 index 会整体漂移）：
//   元素类型 0：当前角色(00，虚拟条目) / 旅行者(01) / 奇偶·男性(02) / 奇偶·女性(03)
//   元素类型 1..7（冰 火 水 雷 风 岩 草）：按 combat_avatar.json 中出现次序从 01 递增
//   星级直接取自 genshin-db（4/5）+ RARITY_FALLBACK 预置；网页直接显示默认星级（v0.28 起无人工补录入口；导出 JSON 不含星级）
//
// 稳定性保证：
//   - 生成前读取现有产物（默认 src/js/data_avatars.js，可 --baseline= 指定）作为基线；
//   - 基线里已有的角色，code/seq/id 原样保留（即使上游把新角色插到了中间，也不会让老角色漂移）；
//   - 基线里没有的新角色，按 combat_avatar.json 顺序追加到其元素组末尾（seq = 组内最大 + 1）；
//   - 生成后逐条断言“基线角色的 code/seq/id 完全不变”，有变化直接报错退出、不写文件；
//   - 只在快照里消失的老角色也原样保留（并告警），不静默删除。
//
// 用法：
//   node tools/gen_avatars.mjs                       # 自动探测快照，写回 src/js/data_avatars.js
//   node tools/gen_avatars.mjs 临时/输出.js           # 写别的路径（仍以 src/js/data_avatars.js 为基线）
//   node tools/gen_avatars.mjs --bgi=D:\...\better-genshin-impact-0.67.0
//   node tools/gen_avatars.mjs --out=... --baseline=... --genshindb=D:\...\genshin-db-main
//   也支持环境变量 JSONAF_BGI / JSONAF_GENSHINDB。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AVATAR_PATH = path.join(root, 'src', 'js', 'data_avatars.js');
const DEFAULT_BASE = 'D:\\JsonAutoFightReserch';

// ---------- 命令行参数 ----------
const argv = process.argv.slice(2);
const flags = {};
const positionals = [];
for (const a of argv) {
  const m = a.match(/^--([^=]+)=(.*)$/);
  if (m) flags[m[1]] = m[2];
  else if (/^--[^=]+$/.test(a)) flags[a.slice(2)] = true;
  else positionals.push(a);
}
const argStr = (k) => (typeof flags[k] === 'string' && flags[k] ? flags[k] : '');
const outPath = argStr('out') ? path.resolve(argStr('out')) : positionals[0] ? path.resolve(positionals[0]) : AVATAR_PATH;
const baselinePath = argStr('baseline') ? path.resolve(argStr('baseline')) : AVATAR_PATH;

// ---------- 快照探测：--bgi / JSONAF_BGI / 自动匹配 better-genshin-impact-* ----------
/** 把用户给的路径规范成“含 GameTask 的那一层”（BetterGenshinImpact 目录），失败返回 null */
function normalizeRepo(raw) {
  if (!raw) return null;
  const p = path.resolve(String(raw));
  for (const c of [p, path.join(p, 'BetterGenshinImpact')]) {
    if (fs.existsSync(path.join(c, 'GameTask'))) return c;
  }
  return null;
}
function repoScore(repo) {
  // 优先含 GameTask/AutoFight 的目录；其次含 GameTask 的任意快照
  if (fs.existsSync(path.join(repo, 'GameTask', 'AutoFight'))) return 0;
  if (fs.existsSync(path.join(repo, 'GameTask'))) return 1;
  return 2;
}
function autoDetectSnapshots() {
  const seen = new Set();
  const parents = [];
  for (const raw of [DEFAULT_BASE, path.join(root, '..'), root]) {
    const p = path.resolve(raw);
    if (seen.has(p)) continue;
    seen.add(p);
    parents.push(p);
  }
  const found = new Map(); // repo -> { repo, dir, parent, score, mtime }
  for (const parent of parents) {
    let ents = [];
    try { ents = fs.readdirSync(parent, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      if (!/^better-genshin-impact/i.test(e.name)) continue; // better-genshin-impact-main / -0.67.0 / ...
      const full = path.join(parent, e.name);
      const repo = normalizeRepo(full);
      if (!repo || found.has(repo)) continue;
      let mtime = 0;
      try { mtime = fs.statSync(repo).mtimeMs; } catch (e) { /* ignore */ }
      found.set(repo, { repo, dir: full, parent, score: repoScore(repo), mtime });
    }
  }
  return [...found.values()].sort((a, b) =>
    (a.score - b.score) || (b.mtime - a.mtime) || a.repo.localeCompare(b.repo));
}
function loadSnapshot() {
  const explicit = argStr('bgi') || String(process.env.JSONAF_BGI || '').trim();
  if (explicit) {
    const repo = normalizeRepo(explicit);
    if (!repo) {
      console.error('✗ --bgi / JSONAF_BGI 指定的路径不是 BetterGI 源码快照（找不到 GameTask 目录）：' + explicit);
      process.exit(2);
    }
    return { repo, dir: path.dirname(repo), how: 'explicit' };
  }
  const list = autoDetectSnapshots();
  if (!list.length) {
    console.error('✗ 找不到 BetterGI 源码快照（better-genshin-impact-*）。');
    console.error('  已尝试的目录：' + [DEFAULT_BASE, path.join(root, '..'), root].join('、'));
    console.error('  可以显式指定：node tools/gen_avatars.mjs --bgi=D:\\...\\better-genshin-impact-0.67.0');
    process.exit(2);
  }
  const hit = list[0];
  if (list.length > 1) {
    console.log('提示：发现 ' + list.length + ' 个 BetterGI 快照，按“含 GameTask/AutoFight 优先 → 修改时间新优先”选用：' +
      hit.dir + '（其它：' + list.slice(1).map((x) => path.basename(x.dir)).join('、') + '）');
  }
  return { repo: hit.repo, dir: hit.dir, how: 'auto' };
}
const snapshot = loadSnapshot();
const repo = snapshot.repo;
const avatarJsonPath = path.join(repo, 'GameTask', 'AutoFight', 'Assets', 'combat_avatar.json');
if (!fs.existsSync(avatarJsonPath)) {
  console.error('✗ 快照里找不到 ' + avatarJsonPath);
  process.exit(2);
}

// ---------- AvatarProfiles.cs ----------
/** BetterGI 挪过它的位置（AutoCombo / AutoCombo/ComboBuild），先试几个已知路径，再递归查找 */
function findProfileFile() {
  const known = [
    path.join(repo, 'GameTask', 'AutoCombo', 'AvatarProfiles.cs'),
    path.join(repo, 'GameTask', 'AutoCombo', 'ComboBuild', 'AvatarProfiles.cs'),
  ];
  for (const p of known) if (fs.existsSync(p)) return p;
  const stack = [repo];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name === 'AvatarProfiles.cs') return p;
    }
  }
  return null;
}
const profilesPath = findProfileFile();

// ---------- 可选数据源：genshin-db（元素兜底） ----------
function findGenshinDb() {
  const seen = new Set();
  const cands = [];
  for (const raw of [argStr('genshindb'), String(process.env.JSONAF_GENSHINDB || '').trim(),
    path.join(DEFAULT_BASE, 'genshin-db-main'), path.join(root, '..', 'genshin-db-main'), path.join(root, 'genshin-db-main')]) {
    if (!raw) continue;
    const p = path.resolve(String(raw));
    if (seen.has(p)) continue;
    seen.add(p);
    for (const b of [p, path.join(p, 'src', 'data')]) {
      if (fs.existsSync(path.join(b, 'index', 'ChineseSimplified', 'characters.json')) &&
          fs.existsSync(path.join(b, 'ChineseSimplified', 'characters'))) return b;
    }
  }
  return null;
}
const dbRoot = findGenshinDb();

// ---------- 读快照 ----------
const avatars = JSON.parse(fs.readFileSync(avatarJsonPath, 'utf8'));

// BetterGI 源码快照还没有、但确认会在下个版本实装的新角色：先手工预留在角色表里。
// 等上游 combat_avatar.json 补上同名角色后，这里的条目会自动跳过（不会重复）。
const EXTRA_AVATARS = [
  {
    after: '瓦列里',
    entry: { id: '10000136', name: '米提亚', nameEn: 'Mitya', alias: ['米提亚', 'Mitya', '米神', '天才小子'] },
  },
];
for (const ex of EXTRA_AVATARS) {
  if (avatars.some((a) => a.name === ex.entry.name)) continue;
  const i = avatars.findIndex((a) => a.name === ex.after);
  avatars.splice(i < 0 ? avatars.length : i + 1, 0, ex.entry);
}

/** combat_avatar.json 里每个角色的 alias（只用于网页搜索框匹配，不参与编号/不导出/不显示） */
const aliasOf = new Map();
for (const a of avatars) {
  const list = Array.isArray(a.alias) ? a.alias : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const t = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!t || t === a.name || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  aliasOf.set(a.name, out);
}
function mergedAlias(names) {
  const seen = new Set();
  const out = [];
  for (const n of names) for (const t of (aliasOf.get(n) || [])) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

// ---------- 元素解析（多级兜底，禁止静默归 0） ----------
const ELEMENT_CODE = { '冰元素': 1, '火元素': 2, '水元素': 3, '雷元素': 4, '风元素': 5, '岩元素': 6, '草元素': 7 };
const ELEMENT_EN = { pyro: '火元素', hydro: '水元素', electro: '雷元素', cryo: '冰元素', anemo: '风元素', geo: '岩元素', dendro: '草元素' };

// 1) AvatarProfiles.cs
const elementOf = new Map();
let profileParseNote = '未找到 AvatarProfiles.cs';
if (profilesPath) {
  const cs = fs.readFileSync(profilesPath, 'utf8');
  // new("角色名", "描述", [ "标签", ... ])
  const re = /new\("([^"]+)",\s*"(?:[^"\\]|\\.)*",\s*\[([^\]]*)\]\s*\)/g;
  let m;
  while ((m = re.exec(cs)) !== null) {
    const name = m[1];
    const tags = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    const elems = tags.filter((t) => t.endsWith('元素'));
    if (elems.length === 1) elementOf.set(name, elems[0]);
  }
  profileParseNote = path.relative(snapshot.dir, profilesPath).replace(/\\/g, '/') + ' 解析到 ' + elementOf.size + ' 个角色元素';
}

// 2) combat_avatar.json 的 elementalType（0.67.0 起有；与 AvatarProfiles.cs 交叉校验）
const elementFromJson = new Map();
for (const a of avatars) {
  const raw = String(a.elementalType || '').trim();
  if (!raw) continue;
  const zh = ELEMENT_EN[raw.toLowerCase()];
  if (zh) elementFromJson.set(a.name, zh);
}
let crossChecked = 0;
const crossConflicts = [];
for (const [name, zh] of elementFromJson) {
  const fromProfile = elementOf.get(name);
  if (!fromProfile) continue;
  crossChecked++;
  if (fromProfile !== zh) crossConflicts.push(name + '（' + fromProfile + ' vs ' + zh + '）');
}

// 3) genshin-db：中文名 → elementText（"水"/"火"…，仅在前两级都缺失时兜底）与 rarity（4/5，直接作为默认星级）
const elementFromDb = new Map();
const rarityFromDb = new Map();
let dbNote = '未找到 genshin-db（跳过元素兜底）';
if (dbRoot) {
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(dbRoot, 'index', 'ChineseSimplified', 'characters.json'), 'utf8'));
    const zh2key = new Map(Object.entries(idx.namemap || {}).map(([k, v]) => [v, k]));
    for (const a of avatars) {
      const key = zh2key.get(a.name);
      if (!key) continue;
      const p = path.join(dbRoot, 'ChineseSimplified', 'characters', key + '.json');
      if (!fs.existsSync(p)) continue;
      const c = JSON.parse(fs.readFileSync(p, 'utf8'));
      const t = String(c.elementText || '').trim();
      if (t && t !== '无' && ELEMENT_CODE[t + '元素']) elementFromDb.set(a.name, t + '元素');
      const rr = Number(c.rarity);
      if (rr === 4 || rr === 5) rarityFromDb.set(a.name, rr);
    }
    dbNote = 'genshin-db ' + Object.keys(idx.namemap || {}).length + ' 个中文名，可兜底 ' + elementFromDb.size + ' 个角色；导入星级 '
      + rarityFromDb.size + ' 个（4★ ' + [...rarityFromDb.values()].filter((x) => x === 4).length
      + ' / 5★ ' + [...rarityFromDb.values()].filter((x) => x === 5).length + '）';
  } catch (e) {
    dbNote = 'genshin-db 读取失败（跳过元素兜底）：' + e.message;
  }
}

// 星级手工预置（仅 genshin-db 未收录的角色；db 命中时以 db 为准，这里自动让位）：
//   达妮卡 / 安娜丝塔夏：用户 2026-12-15 确认均为五星（genshin-db 快照尚无这两个角色）；
//   旅行者：genshin-db 的「空/荧」均为五星，编辑器合并条目取五星。
const RARITY_FALLBACK = { '达妮卡': 5, '安娜丝塔夏': 5, '旅行者': 5 };
const raritySource = new Map(); // name -> 来源说明（用于控制台报告）
function resolveRarity(name) {
  if (rarityFromDb.has(name)) { raritySource.set(name, 'genshin-db'); return rarityFromDb.get(name); }
  if (RARITY_FALLBACK[name]) { raritySource.set(name, 'RARITY_FALLBACK 预置'); return RARITY_FALLBACK[name]; }
  raritySource.set(name, '缺');
  return undefined;
}

// 4) 手工档案：AvatarProfiles.cs 里还没有这些角色的档案（源码快照滞后）时先手工指定，档案优先。
//    等 AvatarProfiles.cs 补上档案后，可以把对应的条目删掉，再重跑本脚本。
const ELEMENT_FALLBACK = {
  '沃雅妮莎': '水元素',   // 依据战斗数据里的别名推定（0.67.0 快照已有 AvatarProfiles 档案，条目仅留作手册）
  '薇斯纳': '风元素',     // 同上
  '瓦列里': '雷元素',     // 0.67.0 快照 combat_avatar.json 的 elementalType=Electro
  '米提亚': '雷元素',     // 同上（该角色已由 0.67.0 快照收录）
  '达妮卡': '雷元素',     // 0.67.0 快照 combat_avatar.json 的 elementalType=Electro（AvatarProfiles.cs 尚无档案）
  '安娜丝塔夏': '冰元素', // 0.67.0 快照 combat_avatar.json 的 elementalType=Cryo（AvatarProfiles.cs 尚无档案）
};
const elementSource = new Map(); // name -> 来源说明（用于控制台报告）
function resolveElement(name, avatar) {
  if (elementOf.has(name)) { elementSource.set(name, 'AvatarProfiles.cs'); return elementOf.get(name); }
  if (ELEMENT_FALLBACK[name]) { elementSource.set(name, 'ELEMENT_FALLBACK 手工表'); return ELEMENT_FALLBACK[name]; }
  if (elementFromJson.has(name)) { elementSource.set(name, 'combat_avatar.json.elementalType'); return elementFromJson.get(name); }
  if (elementFromDb.has(name)) { elementSource.set(name, 'genshin-db 中文名映射'); return elementFromDb.get(name); }
  elementSource.set(name, '未定（归入元素类型 0）');
  return null;
}

// ---------- 基线（现有产物）：保证已有角色 code/seq/id 不变 ----------
function loadBaseline(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const code = fs.readFileSync(file, 'utf8');
    const arr = vm.runInContext(code + '\n;AVATARS', vm.createContext({}));
    if (!Array.isArray(arr) || !arr.length) return null;
    const map = new Map();
    for (const e of arr) if (e && e.name) map.set(String(e.name), e);
    return map;
  } catch (e) {
    console.warn('⚠ 基线文件无法解析（' + file + '）：' + e.message + '；本次按“无基线”生成');
    return null;
  }
}
const baseline = loadBaseline(baselinePath);
const baselineSet = baseline || new Map();

// ---------- 组装角色表 ----------
const NO_ELEMENT_NAMES = ['旅行者', '荧', '空', '奇偶·男性', '奇偶·女性'];
const EXCLUDED = new Set(['未知角色']); // BetterGI 无法识别角色时的兜底名
const MERGE_INTO_TRAVELER = new Set(['荧', '空']); // 与「旅行者」是同一角色的不同性别

/** 只有搜索用的其它写法时，才写进数据文件 */
function withAlias(obj, names) {
  const alias = mergedAlias(names);
  if (alias.length) obj.alias = alias;
  return obj;
}
/** 基线里已有该角色时，code/seq/id 一律沿用基线（id 以基线为准；快照 id 变了只告警） */
function applyBaselineIdentity(entry, snapId) {
  const b = baselineSet.get(entry.name);
  if (!b) return false;
  entry.code = b.code;
  entry.seq = b.seq;
  entry.id = b.id;
  if (snapId !== undefined && String(b.id || '') !== String(snapId || '')) {
    idDrift.push(entry.name + '：基线 id=' + b.id + '，快照 id=' + snapId + '（保留基线 id）');
  }
  // 别名只用于搜索框匹配：基线里已有的旧写法（如手工预留的新角色词条）继续保留，避免搜索能力退化
  if (Array.isArray(b.alias)) {
    const set = new Set(entry.alias || []);
    for (const t of b.alias) if (t && t !== entry.name && !set.has(t)) set.add(t);
    if (set.size) entry.alias = [...set];
  }
  // 星级：默认始终取 genshin-db / 预置（不沿用基线里的旧值）；只有当前来源缺失时才保留基线值
  if (entry.rarity === undefined && (b.rarity === 4 || b.rarity === 5)) entry.rarity = b.rarity;
  return true;
}

const result = [];
const counters = {};           // 新角色：元素组内下一个 seq（基线组内最大 + 1）
const added = [];              // 本次新增角色
const idDrift = [];            // 已有角色 id 在快照里变了（保留基线）
const elementChanged = [];     // 已有角色元素在快照里变了（属于危险漂移）
const missingElement = [];     // 完全没有元素来源的角色
const missingRarity = [];      // 没有星级来源的角色（应为 0；缺了会提示补 genshin-db / RARITY_FALLBACK）
const baselineNames = new Set(baselineSet.keys());

// 初始化每个元素组的下一个 seq：基线里同组最大 seq + 1
for (const b of baselineSet.values()) {
  if (!Number.isInteger(b.code)) continue;
  counters[b.code] = Math.max(counters[b.code] || 0, (Number(b.seq) || 0) + 1);
}
// 元素类型 0 的固定次序：当前角色 / 旅行者 / 奇偶·男性 / 奇偶·女性
let seq0 = Math.max(counters[0] || 0, 2);

// 虚拟条目「当前角色」
{
  const entry = {
    code: 0, name: '当前角色', seq: 0, id: '', element: 0, noElement: true,
    virtual: true, note: 'character 字段留空，动作对所有当前出战角色生效',
  };
  const b = baselineSet.get('当前角色');
  if (b) { entry.code = b.code; entry.seq = b.seq; entry.id = b.id; }
  result.push(entry);
}
// 旅行者：荧/空 同一角色，只保留标准名「旅行者」
{
  const entry = withAlias({
    code: 0, name: '旅行者', seq: 1, id: '20000000', element: 0, noElement: true,
    rarity: resolveRarity('旅行者'),
    note: '荧/空 同一角色的两种性别；元素随命途变化，BetterGI 不识别其元素属性',
  }, ['旅行者', '荧', '空']);
  const b = baselineSet.get('旅行者');
  if (b) { entry.code = b.code; entry.seq = b.seq; entry.id = b.id; }
  result.push(entry);
}

for (const a of avatars) {
  const name = a.name;
  if (EXCLUDED.has(name)) continue;
  if (MERGE_INTO_TRAVELER.has(name)) continue;
  if (name === '旅行者') continue; // 已手工加入

  const b = baselineSet.get(name);

  // 元素未定（主角类/特殊角色）
  if (NO_ELEMENT_NAMES.includes(name)) {
    const entry = withAlias({
      code: 0, name, seq: b ? b.seq : seq0, id: a.id, element: 0, noElement: true,
      rarity: resolveRarity(name),
      note: '无元素档案（主角类/特殊角色），BetterGI 不识别其元素属性',
    }, [name]);
    if (applyBaselineIdentity(entry, a.id)) {
      seq0 = Math.max(seq0, entry.seq + 1);
    } else {
      seq0++;
      added.push(entry.name);
    }
    result.push(entry);
    continue;
  }

  const elemName = resolveElement(name, a);
  if (!elemName || !ELEMENT_CODE[elemName]) {
    missingElement.push(name + '（' + (elemName || '无来源') + '）');
    const entry = withAlias({
      code: 0, name, seq: b ? b.seq : seq0, id: a.id, element: 0, noElement: true,
      rarity: resolveRarity(name),
      note: 'AvatarProfiles.cs 中无元素档案，且没有其它来源，已归入元素类型 0',
    }, [name]);
    if (applyBaselineIdentity(entry, a.id)) {
      seq0 = Math.max(seq0, entry.seq + 1);
    } else {
      seq0++;
      added.push(entry.name);
    }
    result.push(entry);
    continue;
  }

  const resolvedCode = ELEMENT_CODE[elemName];
  const code = b ? b.code : resolvedCode;
  const seq = b ? b.seq : (counters[resolvedCode] || 1);
  const entry = withAlias({
    code, name, seq, id: a.id, element: code,
    elementName: elemName, noElement: false,
    rarity: resolveRarity(name),
  }, [name]);
  if (applyBaselineIdentity(entry, a.id)) {
    if (entry.code !== resolvedCode) {
      elementChanged.push(name + '：基线 code=' + entry.code + '，快照解析=' + resolvedCode + '（' + elemName + '）');
    }
  } else {
    counters[resolvedCode] = seq + 1;
    added.push(entry.name);
  }
  result.push(entry);
}

// 基线里有、但新快照里消失的老角色：原样保留（删除会让动作 index 全部漂移），并告警
const keptRemoved = [];
for (const [name, b] of baselineSet) {
  if (result.some((r) => r.name === name)) continue;
  const keptEntry = JSON.parse(JSON.stringify(b));
  if (keptEntry.rarity === undefined) keptEntry.rarity = resolveRarity(name);
  result.push(keptEntry);
  keptRemoved.push(name);
}

// 排序：元素类型 0..7，同元素按 seq
result.sort((a, b) => (a.code - b.code) || (a.seq - b.seq) || String(a.name).localeCompare(String(b.name), 'zh'));

// ---------- 自检 / 断言 ----------
const errors = [];
const seenName = new Set();
const seenCodeSeq = new Map();
for (const r of result) {
  if (r.virtual) continue;
  if (!(r.rarity === 4 || r.rarity === 5)) missingRarity.push(r.name);
}
for (const r of result) {
  if (seenName.has(r.name)) errors.push('角色重复：' + r.name);
  seenName.add(r.name);
  const k = r.code + '-' + r.seq;
  if (seenCodeSeq.has(k)) errors.push('code/seq 冲突：' + k + '（' + seenCodeSeq.get(k) + ' / ' + r.name + '）');
  seenCodeSeq.set(k, r.name);
}
let kept = 0;
for (const [name, b] of baselineSet) {
  const r = result.find((x) => x.name === name);
  if (!r) { errors.push('基线角色在生成结果里消失：' + name); continue; }
  if (r.code !== b.code || r.seq !== b.seq || String(r.id || '') !== String(b.id || '')) {
    errors.push('已有角色 code/seq/id 发生变化：' + name + '：基线(' + b.code + '/' + b.seq + '/' + b.id + ') → 生成(' +
      r.code + '/' + r.seq + '/' + r.id + ')');
  } else kept++;
}

// ---------- 输出 ----------
const lines = [];
lines.push('/* 自动生成，请勿手工编辑：由 tools/gen_avatars.mjs 从 BetterGI 源码生成。');
lines.push(' * 数据源：GameTask/AutoFight/Assets/combat_avatar.json + GameTask/AutoCombo[/ComboBuild]/AvatarProfiles.cs');
lines.push(' * 快照：' + path.basename(snapshot.dir) + '（自动探测 better-genshin-impact-*；可用 --bgi 指定）');
lines.push(' * code=动作编号第2位(元素类型)，seq=第3~4位(角色标识)，两者决定动作检索次序。');
lines.push(' * 已有角色的 code/seq/id 由生成脚本与基线逐条比对，保证不漂移；新角色追加到元素组末尾。');
lines.push(' * rarity 默认来自 genshin-db（4/5）；genshin-db 未收录的新角色用 RARITY_FALLBACK 预置；网页直接显示默认星级（无人工补录入口）。 */');
lines.push('const AVATARS = ' + JSON.stringify(result, null, 1) + ';');
lines.push('');
lines.push('const ELEMENTS = [');
lines.push("  { code: 0, name: '元素未定', color: '#9aa0a6' },");
lines.push("  { code: 1, name: '冰', color: '#8fe3ff' },");
lines.push("  { code: 2, name: '火', color: '#ff7a52' },");
lines.push("  { code: 3, name: '水', color: '#4cc2ff' },");
lines.push("  { code: 4, name: '雷', color: '#b98cff' },");
lines.push("  { code: 5, name: '风', color: '#6fe0b8' },");
lines.push("  { code: 6, name: '岩', color: '#ffd166' },");
lines.push("  { code: 7, name: '草', color: '#9ade4b' },");
lines.push('];');
lines.push('');
lines.push('const ACTION_TYPES = [');
lines.push("  { code: 0, name: '战斗检查与标记', short: '检查与标记', cn: '仅为独立的战斗结束检测循环和不指定角色的标记动作预留的位置，可在“当前角色”下新增动作时选择' },");
lines.push("  { code: 1, name: '开盾', short: '开盾', cn: '开启护盾的技能当然是最优先的，并且要保证释放成功，护盾提供的是至关重要的抗打断能力和生存能力' },");
lines.push("  { code: 2, name: '先手', short: '先手', cn: '需要在开始爆发前一定时间释放的技能，和持续时间比较长的挂先手元素技能' },");
lines.push("  { code: 3, name: '后台输出', short: '后台', cn: '可以在后台持续造成较多伤害的技能，有这种技能的一般被认为是后台副C' },");
lines.push("  { code: 4, name: '辅助', short: '辅助', cn: '持续时间或次数有限的，具备减抗和增伤等效果的辅助技能，用于增加后续爆发伤害' },");
lines.push("  { code: 5, name: '爆发', short: '爆发', cn: '能在短时间内造成大量伤害的输出技能，可以挂额外优先级条目在关键辅助技能释放后优先执行' },");
lines.push("  { code: 6, name: '前台长轴输出', short: '前台', cn: '需要较长时间才能完全释放大量伤害的动作组，可以利用额外优先级条目在必要前置动作后一定时间内循环执行' },");
lines.push("  { code: 7, name: '回血或低收益技能', short: '低收益', cn: '包括回血技能在内的，伤害较低的技能，请绝对不要忘记挂额外优先级条目在低血量下优先执行回血技能' },");
lines.push("  { code: 8, name: '纯挂元素普攻', short: '元素普攻', cn: '字面意思，若没有其他动作可以执行，用普攻挂点元素与后台技能发生反应，并提供充能' },");
lines.push("  { code: 9, name: '兜底普攻/等待', short: '兜底', cn: '实在没有其他动作可以执行了，那就只能来点物理攻击了，或者至少得在日志里输出点什么' },");
lines.push('];');
lines.push('');

// 先报告再写文件：有任何断言失败就不写
console.log('快照：' + snapshot.dir + (snapshot.how === 'auto' ? '（自动探测）' : '（--bgi / JSONAF_BGI 指定）'));
console.log('元素：' + profileParseNote);
if (crossChecked) {
  console.log('交叉校验：AvatarProfiles.cs ↔ combat_avatar.json.elementalType 共有角色 ' + crossChecked + ' 个，冲突 ' + crossConflicts.length + ' 个' +
    (crossConflicts.length ? '：' + crossConflicts.slice(0, 8).join('、') : ''));
}
console.log('genshin-db：' + dbNote);
console.log('角色条目：' + result.length + '（基线已有 ' + baselineSet.size + ' 个，基线角色 code/seq/id 保持不变 ' + kept + ' 个）');
if (added.length) console.log('新增角色（' + added.length + '）：' + added.join('、'));
for (const name of added) {
  const r = result.find((x) => x.name === name);
  if (r) console.log('  · ' + name + ' → code=' + r.code + ' / seq=' + r.seq + ' / element=' + (r.elementName || r.element) +
    ' / 来源：' + (elementSource.get(name) || '未知'));
}
if (missingElement.length) console.log('⚠ 元素未定（已归入元素类型 0）：' + missingElement.join('、'));
if (missingRarity.length) console.log('⚠ 星级缺失（请在 genshin-db 或 RARITY_FALLBACK 补上）：' + missingRarity.join('、'));
if (idDrift.length) console.log('⚠ 快照 id 与基线不同（已保留基线 id）：' + idDrift.join('；'));
if (elementChanged.length) console.log('⚠ 已有角色的元素在快照里变了（code 由基线保留，请人工确认）：' + elementChanged.join('；'));
if (keptRemoved.length) console.log('⚠ 快照里已移除、但基线保留的角色：' + keptRemoved.join('、'));

if (errors.length) {
  console.error('✗ 生成自检失败，未写文件（' + errors.length + ' 条）：');
  for (const e of errors.slice(0, 40)) console.error('  - ' + e);
  if (errors.length > 40) console.error('  … 还有 ' + (errors.length - 40) + ' 条');
  process.exit(1);
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log('✓ 已生成 ' + path.relative(root, outPath).replace(/\\/g, '/') + '（' + result.length + ' 条）');
// 尾部再给一份元素分布，方便和上游核对
const stat = {};
for (const r of result) stat[r.code] = (stat[r.code] || 0) + 1;
const names = { 0: '元素未定', 1: '冰', 2: '火', 3: '水', 4: '雷', 5: '风', 6: '岩', 7: '草' };
console.log('元素分布：' + Object.entries(stat).map(([k, v]) => k + '(' + (names[k] || '?') + ') ' + v).join(' / '));
const rarStat = { 5: 0, 4: 0, 缺: 0 };
for (const r of result) { if (r.virtual) continue; if (r.rarity === 5) rarStat[5]++; else if (r.rarity === 4) rarStat[4]++; else rarStat['缺']++; }
console.log('星级分布：5★ ' + rarStat[5] + ' / 4★ ' + rarStat[4] + ' / 缺 ' + rarStat['缺']
  + '（来源：genshin-db ' + [...raritySource.values()].filter((x) => x === 'genshin-db').length
  + ' / 预置 ' + [...raritySource.values()].filter((x) => x === 'RARITY_FALLBACK 预置').length + '）');
