// 生成 src/js/data_timeline.js（「动作轴预览」的数据产物）
//
// 数据源：
//   1) gcsim-extract/data（默认 D:\JsonAutoFightReserch\gcsim-extract\data）
//      index.json / names.csv / actions.csv / characters/<key>.json / statuses.csv /
//      particles.csv / constellations.json —— 动作帧表、命中、效果、冷却、能量、粒子、命座差分。
//   2) genshin-db-main/src/data（默认 D:\JsonAutoFightReserch\genshin-db-main）
//      ChineseSimplified/{characters,talents,constellations}/*.json + stats/talents.json + English/talents/*.json
//      —— 星级 / 元素 / 武器 / 天赋中文名 / 命座中文名 / 持续时间（状态中文名启发式）；
//      v0.14 起 English/talents 与中文 labels 按索引一一对应，用于状态键 ↔ 英文效果名对照消歧。
//   3) src/js/data_avatars.js 的 AVATARS：编辑器角色标准名（唯一键来源）。
//   4) gcsim 源码 gcsim-main/pkg/catalog/monster.dm.go：敌人掉球表（HpDrop，§4.4）。
//
// 产物只定义浏览器全局 const（无副作用），运行时以「编辑器角色标准名」索引。
// 找不到数据源时：保留旧产物，退出码 2；只有 monster.dm.go 缺失时降级为空的敌人掉球表（警告）。
//
// 用法：
//   node tools/gen_timeline_data.mjs
//   node tools/gen_timeline_data.mjs --gcsim=D:\...\gcsim-extract --genshindb=D:\...\genshin-db-main --gcsimmain=D:\...\gcsim-main
//   也支持环境变量 JSONAF_GCSIM / JSONAF_GENSHINDB / JSONAF_GCSIMMAIN。
//   默认同时生成 tools/review_tables/ 下的 效果名复核表 .md/.csv（Q54）；加 --no-review 可跳过复核表生成。
//   注意：--bgi 只用于 gen_avatars.mjs（本脚本不读 BGI 源码），这里不解析。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_PATH = path.join(ROOT, 'src', 'js', 'data_timeline.js');
const AVATAR_PATH = path.join(ROOT, 'src', 'js', 'data_avatars.js');
const DEFAULT_BASE = 'D:\\JsonAutoFightReserch';

// ---------- v0.26 / Q109：规则驱动剔除的 effect 行（不写进数据 ef/efp；由 core 规则驱动施加） ----------
// 茜特菈莉「白燧」opal-fire-state 的真实施加点是 tryEnterOpalFireState（citlali/skill.go:107-122）：
//   NS 加持中、当前夜魂值 ≥50（C6 免门槛）且白燧未激活 → AddStatus。数据里的观测行只是探针场景下
//   “恰好在该动作窗口内被触发”的痕迹：C0 burst@210（Q 的 +24@115 / 浮灵 +3@~210 把点数推过 50）与
//   C6 skill@18（C6 免门槛，E 进 NS 即施加）。若保留在 ef/efp 里会被误读为“Q 专属 / E 专属”，且与
//   core 的阈值规则重复/错位触发 → 从数据 ef/efp、effect_owners 自动 late 统计与人工 late 名单中剔除；
//   状态表 TL_STATUSES 与 TL_STATUS_RULE_DATA（opal-fire-state：maxFramesFromNS + fallback 1200）仍保留。
// 说明：本块必须在 OWNERS / effect 解析之前定义（effect_owners 统计在文件前部执行）。
const RULE_DRIVEN_EF_OMIT = [
  {
    gk: 'citlali', raw: 'opal-fire-state',
    src: 'citlali/skill.go:107-122（tryEnterOpalFireState）',
    note: '白燧由规则驱动；C0 burst@210 / C6 skill@18 的观测 row 不写数据 ef（gen 剔除）',
  },
  {
    gk: 'wanderer', raw: 'wanderer-a4',
    src: 'wanderer/asc.go:29-56（makeA4CB）；wanderer/skill.go:100-108（退出清理/重置概率）',
    note: 'v0.43-5：A4为命中时每0.1s窗口的概率事件，不是动作时间轴的确定效果；C0 N3@45与C6 N2@8的观测ef/efp是某次取证随机成功的痕迹，必须剔除，由core的_seed确定流规则驱动',
  },
  {
    gk: 'prune', raw: 'prune-skill-recast-window',
    src: 'prune/skill.go:75-113（OnSwirl* → skillConvertEle/window）',
    note: 'v0.43-5：窗口只在布伦妮本人初始E命中真实触发Swirl后开364f，共享12f检查ICD；取证时E命中@28无条件挂窗的ef只是该场景有可扩散元素的观测痕迹，必须剔除，由core反应结果规则驱动',
  },
];
const RULE_DRIVEN_EF_OMIT_SET = new Set(RULE_DRIVEN_EF_OMIT.map((o) => String(o.gk) + '\u0000' + String(o.raw)));
const ruleDrivenEfOmitStat = { total: 0, c0: 0, cons: 0, byKey: {} };
/** 若 (gk, raw) 在规则驱动剔除表中，返回 key（非空），否则 ''。 */
function ruleDrivenEfOmitOf(gk, raw) {
  const k = String(gk || '') + '\u0000' + String(raw || '');
  return RULE_DRIVEN_EF_OMIT_SET.has(k) ? k : '';
}

// ---------- v0.26 / 触发条件审计（A 类）：变体 status_contexts 覆写 ----------
// 背景：提取器记录的 status_contexts 是“动作 +0 施加/删除之后”的状态集，而引擎 _pickVariant 在“动作开始前”匹配。
// 进入型若把自身 @0 施加的状态写进 sc（自指），退出/引爆/升级型又带 []，冷态就会先命中退出/升级型（或 fallback 选错），
// 导致整块机制失效。这里只对已核实的具体变体覆写 sc（不改生成主流程）：
//   · 进入/常规型：带 [] + 可共存的前置状态（冷态可匹配）；
//   · 退出/引爆/重按/黑态型：只要求对应状态已激活（更具体 → 分数更高，覆盖常规型）。
// 逐条源码证据（../gcsim-main 快照）：
//   tartaglia : skill.go:78-110（非近战 +0 AddStatus(meleeKey,30*60)、ranged al=39；近战 onExitMeleeStance al=18）
//   freminet  : skill.go:58-64（非 Pers +0 AddStatus(persTimeKey,600)、skillThrustFrames=46；Pers 中 detonateSkill al=55）
//   odette    : skill.go:66-106（useSpecialSkill = danceDouble && skillRecast，odette.go:68-70；常规 al=42 加 skillRecast/danceDouble；
//               skillRecast al=76）
//   durin     : skill.go:59-73（窗口外 al=49 加 essential-transformation；窗口内 E=skillRecastWhite al=83；attack.go:46-47
//               窗口内普攻=skillRecastBlack al=67）
const VARIANT_SC_OVERRIDES = [
  { gk: 'tartaglia', a: 'skill', p: '', ni: 0, al: 39, sc: [[], ['riptide']] },
  { gk: 'tartaglia', a: 'skill', p: '', ni: 0, al: 18, sc: [['tartagliamelee'], ['riptide', 'tartagliamelee']] },
  { gk: 'freminet', a: 'skill', p: '', ni: 0, al: 46, sc: [[], ['freminet-stalking']] },
  { gk: 'freminet', a: 'skill', p: '', ni: 0, al: 55, sc: [['freminet-pers-time'], ['freminet-stalking', 'freminet-pers-time']] },
  { gk: 'odette', a: 'skill', p: '', ni: 0, al: 42, sc: [[], ['odette-dance-double'], ['odette-skill-recast']] },
  { gk: 'odette', a: 'skill', p: '', ni: 0, al: 76, sc: [['odette-dance-double', 'odette-skill-recast']] },
  { gk: 'durin', a: 'skill', p: '', ni: 0, al: 49, sc: [[]] },
  { gk: 'durin', a: 'skill', p: '', ni: 0, al: 83, sc: [['durin-essential-transformation']] },
  { gk: 'durin', a: 'attack', p: '', ni: 1, al: 29, sc: [[]] },
  { gk: 'durin', a: 'attack', p: '', ni: 1, al: 67, sc: [['durin-essential-transformation']] },
  // v0.26 / 审计 P1-6（p2p3）瓦雷莎：NS 中下落 = Fiery Passion High/Low Plunge（plunge.go:176-208 HasBlessing 分支）。
  // 提取器只观测到 apex-drive 已激活时的 fiery 变体（sc 含 apex-drive 256，自指不可达）；覆写为「NS +（若有）E 的
  // follow-up/rainbow-crash」：NS 中恒比普通下落（sc [[] / [257,258]]）更具体 → 选 fiery（al=91/hm 40/ability 249/250、
  // ef apex-drive@0）；非 NS 时 fiery 不匹配，仍选普通下落（apex/短 Q 链与 C2 冷下落 apex 仍登记为近似）。
  { gk: 'varesa', a: 'high_plunge', p: '', ni: 0, al: 91, sc: [['nightsoul-blessing', 'follow-up', 'rainbow-crash'], ['nightsoul-blessing']] },
  { gk: 'varesa', a: 'low_plunge', p: '', ni: 0, al: 91, sc: [['nightsoul-blessing', 'follow-up', 'rainbow-crash'], ['nightsoul-blessing']] },
  // v0.27 / P1（后摇重按）：蓝砚 lanyan/skill.go:40-45（ActionReady：leap-back 激活 → reathermoonRings al=41）：
  // 提取器把 al=41（重按）与 al=80（进入型）都观测成 sc=[[]]（冷态并列取先出现会错误选到重按型 al=41，且 E CD 由兄弟补登
  // 掩盖了 al=41 的 cd=[]）；按源码覆写：进入型 al=80 → [[]]；重按 al=41 → [['leap-back']]（leap-back 由入口 E 命中 @+7 施加）。
  { gk: 'lanyan', a: 'skill', p: '', ni: 0, al: 80, sc: [[]] },
  { gk: 'lanyan', a: 'skill', p: '', ni: 0, al: 41, sc: [['leap-back']] },
  // v0.35 / 选择器审计（以源码条件为准，去掉 raw 探针场景带进来的伴随状态）：
  //   dehya dash：dash.go:18-22 只看 dehya-burst；同时施加 dehya-jump-kick-window(17f)。raw 把自身施加的
  //     window 写进 sc → 旧数据自指不可达，dash 永远选无窗口行。用 fromScHas 在两条同 al=22 的 raw 行间消歧。
  //   dehya jump：jump.go:11-14 要 dehya-burst && window 才变踢击 al=76；否则普通跳 al=60（并结束 Q）。
  //   flins burst：burst.go:45-47 只看 thunderous-symphony；raw 的 manifest-flame+spearstorm-cd 是场景伴随状态
  //     （C1 下 spearstorm-cd 240f 早于 360f 的 thunderous-symphony 结束，旧 sc 会漏选特化 Q al=81）。
  //   zibai skill：zibai.go:73-82 + skill.go:75-78：模式外 E→al52；模式内 E→al61（radiance≥70 由既有 pr=[2,3,70] 门槛负责）。
  //     al52 的 raw sc 含动作自身施加的 zibai-skill → 改 [[]]；al61 去掉无关 a1 Buff（4s 会先过期）。
  //   odette/lyney 的原始 hold 探针行：源码不按 hold 切分支（先判状态）；补齐为与 tap 同一状态条件，供显式 hold 探针一致。
  { gk: 'dehya', a: 'dash', p: '', ni: 0, al: 22, sc: [['dehya-burst']], fromScHas: 'dehya-jump-kick-window',
    src: 'dehya/dash.go:18-22（burst 内 dash：cq22 + 施加 jump-kick-window 17f）' },
  { gk: 'dehya', a: 'jump', p: '', ni: 0, al: 76, sc: [['dehya-burst', 'dehya-jump-kick-window']],
    src: 'dehya/jump.go:11-14（burst && jumpKickWindow → burstKick al76）' },
  { gk: 'flins', a: 'burst', p: '', ni: 0, al: 81, sc: [['thunderous-symphony']],
    src: 'flins/burst.go:45-47（thunderousSymphonyKey → thunderousSymphony al81）' },
  { gk: 'zibai', a: 'skill', p: '', ni: 0, al: 52, sc: [[]] },
  { gk: 'zibai', a: 'skill', p: 'hold=1', ni: 0, al: 52, sc: [[]] },
  { gk: 'zibai', a: 'skill', p: 'hold=2', ni: 0, al: 52, sc: [[]] },
  { gk: 'zibai', a: 'skill', p: '', ni: 0, al: 61, sc: [['zibai-skill']],
    src: 'zibai/zibai.go:73-82 + skill.go:75-78（仅 zibai-skill 模式门控；70 点下限由 pr [2,3,70]）' },
  // Mavuika：Q→E 的实证（mavuika/skill.go:128-145，bike && HasBlessing → skillBikeRefresh al39）只看
  // armamentState==bike，不看 a4/skill-recast-cd；旧 sc 要求 a4+burst+recast-cd+NS，Q 后无 recast-cd 就落 al28。
  // 数据侧先用「mavuika-burst + NS」覆盖 Q 期间（burst 在 bike Q 内必激活）；E-hold 进入 bike、burst 已结束且
  // recast-cd 仅 60f 的部分仍需 core 暴露 armament 模式，见本轮未闭合项。
  { gk: 'mavuika', a: 'skill', p: '', ni: 0, al: 39, sc: [['mavuika-burst', 'mavuika::nightsoul-blessing']],
    src: 'mavuika/skill.go:125-145（bike && NS → skillBikeRefresh al39；Q 期部分覆盖，E-hold 长尾待 armament 选择）' },
  { gk: 'mavuika', a: 'skill', p: 'hold=1', ni: 0, al: 39, sc: [['mavuika-burst', 'mavuika::nightsoul-blessing']],
    src: 'mavuika/skill.go:125-145（bike && NS 分支优先于 hold → al39）' },
  { gk: 'odette', a: 'skill', p: 'hold=1', ni: 0, al: 76, sc: [['odette-dance-double', 'odette-skill-recast']],
    src: 'odette/odette.go:68-70 + skill.go:66-68（useSpecialSkill 需两状态；hold 不参与分支）' },
  { gk: 'lyney', a: 'skill', p: 'hold=1', ni: 0, al: 39, sc: [['lyney-q']],
    src: 'lyney/skill.go:48-51（仅 burstKey=lyney-q；hat 不是选择条件，hold 不参与分支）' },
];
const scOverrideStat = { count: 0, keys: [] };
/** 取某变体的 sc 覆写（原始 status key 数组）；无则 null。 */
function variantScOverrideOf(gk, action, p, ni, al, rawSc) {
  const rawHas = (key) => Array.isArray(rawSc) && rawSc.some((one) => Array.isArray(one) && one.includes(key));
  const hit = VARIANT_SC_OVERRIDES.find((o) => o.gk === gk && o.a === action && String(o.p) === String(p || '') &&
    (ni | 0) === (o.ni | 0) && (al | 0) === (o.al | 0) && (!o.fromScHas || rawHas(o.fromScHas)))
    || E_RECAST_SKILL_SC_OVERRIDES.find((o) => o.gk === gk && o.a === action && String(o.p) === String(p || '') &&
      (ni | 0) === (o.ni | 0) && (al | 0) === (o.al | 0));
  return hit ? hit.sc : null;
}

// ---------- v0.29 / 变体选择（task-32）：前置动作谓词 pv + aim 有效档位 ht + 状态类 sc 补全 ----------
// 背景：TL_ACTIONS 有 46 组同 (c,a,ni,p,sc) 重复候选（105 变体）。逐组核实 raw context/scenarios + gcsim 源码后分三类：
//   1) 直接前置动作 / E 长按档决定 → pv（past-action predicate；只写必要变体）；
//   2) 前置动作留下的状态决定 → 补 sc（VARIANT_SC_OVERRIDES_V029；状态键来自 TL_STATUS_KEYS）；
//   3) 连段/层数/随机型（非单步前驱可判定）→ 不写 pv，维持旧选法并在 backup/tmp-v029-variant/REPORT.md 登记残差。
// pv token 语义（core `_prevActionToken` / `_pvMatches`，只读截止按下帧的输入历史，不看未来输入）：
//   'none'                     无前置动作（战斗开始/换人清空时 c.lastActionA 为空）
//   'attack'                   上一动作 = 普攻（任意连段）
//   'attack#N' / 'attack#N+'   上一动作 = 普攻，且截至上一动作为连续第 N 个普攻（N+ 表示 ≥N）
//   'skill0'/'skill1'/'skill2' 上一动作 = E，且该次 E 的最终长按档 = 0/1/2（tap=0；最大档晋升的 E 也按最终档记）
//   'burst'/'charge'/'aim'/'jump'/'dash'/'walk'/'low_plunge'/'high_plunge'/'glide'/'drop' 其它上一动作
// 选择优先级（core）：先 sc 最具体；同 sc 时命中 pv 的候选优先于无 pv 候选（不命中的 pv 候选排除）；
//   无任何 pv 命中时 pv 规则不生效（旧行为）。ht：raw params=null 的 aim 行（aimDefault）真实档位=角色默认档
//   （多数 hold=1；甘雨/林尼/赛索斯 hold=2）→ tap(p='') 不再误选“满蓄”行。
const PV_UNIVERSE = ['none', 'attack', 'aim', 'burst', 'charge', 'dash', 'drop', 'glide', 'high_plunge', 'jump', 'low_plunge', 'walk', 'skill0', 'skill1', 'skill2'];
const pvExcept = (...ex) => PV_UNIVERSE.filter((t) => !ex.includes(t));
/** aimDefault 的默认长按档（gcsim internal/characters/<char>/aimed.go：多数 AimParamLv1；甘雨/林尼/赛索斯 AimParamLv2）。 */
const AIM_DEFAULT_HOLD = { ganyu: 2, lyney: 2, sethos: 2 };
/** pv 规则（gk + a + al 唯一；可选 ni）；来源 = gcsim 源码分支条件（见 src）。 */
const PV_RULES = [
  // 枫原万叶 high_plunge：E tap → al55；E hold1 → al61；其余（起手/jump/burst/下落链…）→ al73。
  // kazuha/plunge.go:51-62 + HighPlungeAttack（LastAction.Type==skill 时按 skill hold 档选 plungePress/HoldFrames）。
  { gk: 'kaedeharakazuha', a: 'high_plunge', al: 55, pv: ['skill0'], src: 'kazuha/plunge.go:51-62,150-200' },
  { gk: 'kaedeharakazuha', a: 'high_plunge', al: 61, pv: ['skill1'], src: 'kazuha/plunge.go:51-62,150-200' },
  { gk: 'kaedeharakazuha', a: 'high_plunge', al: 73, pv: pvExcept('skill0', 'skill1'), src: 'kazuha/plunge.go:51-62,150-200' },
  // 流浪者 普攻 N1：attackWindupNormal（wanderer/attack.go:186-199）：上一动作 attack→+3；charge/burst→-2；否则 0。
  { gk: 'wanderer', a: 'attack', ni: 1, al: 38, pv: ['attack'], src: 'wanderer/attack.go:186-199' },
  { gk: 'wanderer', a: 'attack', ni: 1, al: 33, pv: ['burst', 'charge'], src: 'wanderer/attack.go:186-199' },
  { gk: 'wanderer', a: 'attack', ni: 1, al: 35, pv: pvExcept('attack', 'burst', 'charge'), src: 'wanderer/attack.go:186-199' },
  // 流浪者 重击：chargeWindupNormal（wanderer/charge.go:121-130）：上一动作 attack→-2（67）；low_plunge→-4（数据无 65 变体，记残差）；否则 69。
  { gk: 'wanderer', a: 'charge', al: 67, pv: ['attack'], src: 'wanderer/charge.go:121-130' },
  { gk: 'wanderer', a: 'charge', al: 69, pv: pvExcept('attack'), src: 'wanderer/charge.go:121-130' },
  // 丝柯克 普攻 N1（七相一闪内）：AttackSkill 的 windupRemove=2 仅当 NormalCounter==0 且当前是普攻/爆发态（上一动作 attack/burst）→ al28；否则 al30。
  { gk: 'skirk', a: 'attack', ni: 1, al: 28, pv: ['attack', 'burst'], src: 'skirk/attack.go:156-200' },
  { gk: 'skirk', a: 'attack', ni: 1, al: 30, pv: pvExcept('attack', 'burst'), src: 'skirk/attack.go:156-200' },
  // 荒泷一斗 普攻 N1：attackState（itto/attack.go:58-72,126-131）：爆发中/已有「荒泷第一斗气」层→ al33；0 层且非爆发→ al41。
  // 近似：一斗层数由 N2/N4 命中、E（skill.go:104,111）、爆发 N1/N3 命中累积，引擎未建模层数 → 用「上一动作∈{普攻,爆发,E}」近似。
  { gk: 'aratakiitto', a: 'attack', ni: 1, al: 33, pv: ['attack', 'burst', 'skill0', 'skill1', 'skill2'], src: 'itto/attack.go:58-72,126-131' },
  { gk: 'aratakiitto', a: 'attack', ni: 1, al: 41, pv: pvExcept('attack', 'burst', 'skill0', 'skill1', 'skill2'), src: 'itto/attack.go:58-72,126-131' },
  // 荒泷一斗 重击：slashState.Next（itto/charge.go:85-104,201-273）：0 层 Saichimonji al131；1 层 Final al109；>1 层 Combo al104。
  // E 给 1 层（itto/skill.go:111）→ 上一动作=E → al109；4 连普攻后层数≥3 → al104；其余（含 N1→CA 的 0 层）→ al131。
  // 近似：E→N1→CA（应 al109，1 层）与 2~3 连普攻→CA 归 al131（数据缺「N 连击后唯一层数」的区分，见 REPORT 残差表）。
  { gk: 'aratakiitto', a: 'charge', al: 109, pv: ['skill0', 'skill1', 'skill2'], src: 'itto/charge.go:85-104,201-273; itto/skill.go:111' },
  { gk: 'aratakiitto', a: 'charge', al: 104, pv: ['attack#4+'], src: 'itto/charge.go:85-104,201-273' },
  { gk: 'aratakiitto', a: 'charge', al: 131, pv: ['none', 'aim', 'burst', 'charge', 'dash', 'drop', 'glide', 'high_plunge', 'jump', 'low_plunge', 'walk', 'attack#1', 'attack#2', 'attack#3'], src: 'itto/charge.go:85-104,201-273' },
  // 凝光 普攻 N1：dash 后固定 Left 攻击（ningguang/attack.go:58-66）；其余 Left/Right/Twirl 为随机 → 仅 dash 写 pv，其它维持默认 al56。
  { gk: 'ningguang', a: 'attack', ni: 1, al: 61, pv: ['dash'], src: 'ningguang/attack.go:58-66' },
  // 玛拉妮 重击（v0.30 / variant30）：mualani/charge.go:28-34 windup=13 仅当 CurrentState() ∈ {Idle,Dash,Jump,Walk,Swap}；
  //   否则 windup=0（前一动作的动画仍在执行：attack/charge/skill/burst/aim/plunge）。al=100（windup0，hm@71）/
  //   al=113（windup13，hm@84）；两行 sc 相同 → 用 `active:<前一动画状态>` token 消歧（core `_activeStateToken`）：
  //   active:attack/charge/skill/burst/aim/plunge → al100；active:none/dash/jump/walk/swap → al113。
  //   只读“CA 起手时仍在执行的动作 / 同帧 cancel 的前一动作”（已发生），不看未来输入；idle 后 lastActionA 仍 attack → active:none → 113。
  { gk: 'mualani', a: 'charge', al: 100, pv: ['active:attack', 'active:charge', 'active:skill', 'active:burst', 'active:aim', 'active:plunge'], src: 'mualani/charge.go:28-34,40-44' },
  { gk: 'mualani', a: 'charge', al: 113, pv: ['active:none', 'active:dash', 'active:jump', 'active:walk', 'active:swap'], src: 'mualani/charge.go:28-34,40-44' },
  // 那维莱特 短重击（v0.31 / neuv short，raw-v41）：neuvillette/charge.go:69-81,154-193：shortChargeHitmark=27，
  //   windup=14 当 CurrentState() ∈ {Idle,Dash,Jump,Walk,Swap}，否则 0（Attack/Skill/Burst/Charge/... 动画仍在执行）。
  //   hit = (windup+3) + (27+windup) = 30+2*windup → 58 / 30；al=101 / 87；cq=39 / 25；两行 sc 相同（[]）→ `active:<状态>` 消歧：
  //   active:attack/skill/burst/charge/aim/plunge → al87（windup0，hit30）；active:none/dash/jump/walk/swap → al101（windup14，hit58）。
  //   只读“短重击起手时仍在执行的动作 / 同帧 cancel 的前一动作”（已发生）；idle/自然结束后 lastActionEnd 不 match → active:none → 101。
  { gk: 'neuvillette', a: 'charge', al: 101, pv: ['active:none', 'active:dash', 'active:jump', 'active:walk', 'active:swap'], src: 'neuvillette/charge.go:69-81,154-193；raw-v41 charge_direct/dash/jump_short（windup 14 → hit 58/al 101）' },
  { gk: 'neuvillette', a: 'charge', al: 87, pv: ['active:attack', 'active:skill', 'active:burst', 'active:charge', 'active:aim', 'active:plunge'], src: 'neuvillette/charge.go:69-81,154-193；raw-v41 charge_after_n1/skill/burst_short（windup 0 → hit 30/al 87）' },
  // 沃雅妮莎 普攻 N1（v4.2 / vodyanitsa/attack.go:52-60,93-103）：NormalCounter==0 时
  //   CurrentState() ∈ {ChargeAttackState, NormalAttackState, SkillState} → windup=9（al35/cq22，hm=22）；
  //   其余（Idle/Aim/Dash/Jump/Walk/Swap/Plunge）→ windup=0（al26/cq13，hm=13）。
  //   raw N1 的 status_contexts 重叠：基础 al26 同时带 [] 与 [a4,skill]，技能状态激活时与 al35 同分；
  //   旧逻辑没有 pv，同分按文件顺序恒取 al26（E 内按普攻/取消窗内 N1 都错）。这里用 active:<前一动画状态> 消歧：
  //   active:attack/charge/skill → al35；其余 active:* → al26。只看起手时仍执行/同帧 cancel 的前一动作，不看未来输入。
  //   BurstState windup=2（al28/cq15/hit15）由隔离探针候选补入 TL（原始 raw log sha256 校验，见 buildChar 前 helper）；
  //   N4→N1 由 active:attack 覆盖；其余三档现已齐。
  { gk: 'vodyanitsa', a: 'attack', ni: 1, al: 35, pv: ['active:attack', 'active:charge', 'active:skill'], src: 'vodyanitsa/attack.go:52-60,93-103；raw-v42 tail_skill_nb_attack_chain_then_skill（windup+9；hit22 为报告注明的合成）' },
  { gk: 'vodyanitsa', a: 'attack', ni: 1, al: 28, pv: ['active:burst'], src: 'vodyanitsa/attack.go:52-60,93-103；tool/v42_linnea_candidate/vodyanitsa_burst_state_n1_candidate.json（Q 动画中 rel99 实测 windup2 → al28/cq15/snapshot15/damage25；raw log sha256 cbbe9e1c…）' },
  { gk: 'vodyanitsa', a: 'attack', ni: 1, al: 26, pv: ['active:none', 'active:aim', 'active:dash', 'active:jump', 'active:walk', 'active:swap', 'active:plunge'], src: 'vodyanitsa/attack.go:52-60,93-103；raw-v42 基础 N1（windup0；Idle/Aim/Dash/Jump/Walk/Swap/Plunge）' },
  // 妮可（尼可）普攻 N1（nicole/attack.go:42-51）：CurrentState==NormalAttackState 且 NormalCounter==0 → windup=7（al26→33）；
  //   其余状态（含 Idle/重击/技能/爆发）→ al26。raw al33 来自 tail_skill_nb_attack_chain_then_skill（N4 动画中 N1）；
  //   残差：ChargeAttackState 源码 +3（任意 counter，N1 al29 / N2 +3），raw/TL 无对应变体，active:charge 暂落 al26。
  { gk: 'nicole', a: 'attack', ni: 1, al: 33, pv: ['active:attack'], src: 'nicole/attack.go:42-51；raw-v42 tail_skill_nb_attack_chain_then_skill（windup+7 → al33）' },
  { gk: 'nicole', a: 'attack', ni: 1, al: 26, pv: ['active:none', 'active:charge', 'active:skill', 'active:burst', 'active:aim', 'active:dash', 'active:jump', 'active:walk', 'active:swap', 'active:plunge'], src: 'nicole/attack.go:42-51；raw-v42 基础 N1（active:charge 的 +3 变体缺 raw 数据，残差）' },
  // 哥伦比娅 普攻 N1（columbina/attack.go:37-47）：NormalCounter==0 且 CurrentState ∈ {NormalAttackState, ChargeAttackState} → windup=2（al36→38）；
  //   其余（Idle/技能/爆发/…）→ al36。raw al38 来自 tail_skill_nb_attack_chain_then_skill（前一段攻击动画中 N1）。
  { gk: 'columbina', a: 'attack', ni: 1, al: 38, pv: ['active:attack', 'active:charge'], src: 'columbina/attack.go:37-47；raw-v42 tail_skill_nb_attack_chain_then_skill（windup+2 → al38）' },
  { gk: 'columbina', a: 'attack', ni: 1, al: 36, pv: ['active:none', 'active:skill', 'active:burst', 'active:aim', 'active:dash', 'active:jump', 'active:walk', 'active:swap', 'active:plunge'], src: 'columbina/attack.go:37-47；raw-v42 基础 N1（windup0）' },
];
/** 状态类 sc 补全（v0.29）：gk + a + al 必填；可选 p / ni；可选 hmElem（raw hitmark 任一 element）/ hmAbil（raw hitmark ability 前缀）。 */
const VARIANT_SC_OVERRIDES_V029 = [
  // 重云 N1-N4：E 领域内普攻冰附魔（chongyun/skill.go:60-82 每 60f 刷新 chongyun-field 174f）→ raw 命中带 cryo。
  { gk: 'chongyun', a: 'attack', hmElem: 'cryo', sc: [['chongyun-field']], src: 'chongyun/skill.go:60-82' },
  // 胡桃：E「彼岸蝶舞」paramita（554f）下 重击/下落/5-6 段普攻 变体（hutao/attack.go:81-120; charge.go:39,80; plunge.go:87,178,277）。
  { gk: 'hutao', a: 'attack', hmElem: 'pyro', sc: [['paramita']], src: 'hutao/attack.go:81-120（paramitaBuff→ppAttack）' },
  { gk: 'hutao', a: 'charge', hmElem: 'pyro', sc: [['paramita']], src: 'hutao/charge.go:39,80' },
  { gk: 'hutao', a: 'high_plunge', hmElem: 'pyro', sc: [['paramita']], src: 'hutao/plunge.go:87,178' },
  { gk: 'hutao', a: 'low_plunge', hmElem: 'pyro', sc: [['paramita']], src: 'hutao/plunge.go:87,178' },
  // 雷泽：Q「雷牙」razor-q 900f 内 普攻附加狼魂雷击（razor/attack.go:66）与 E 变体（razor/skill.go:68,95,105,160）。
  { gk: 'razor', a: 'attack', hmElem: 'electro', sc: [['razor-q']], src: 'razor/attack.go:66; razor/burst.go:25,43' },
  { gk: 'razor', a: 'skill', p: '', al: 76, sc: [['razor-q']], src: 'razor/skill.go:68,95,105' },
  { gk: 'razor', a: 'skill', p: 'hold=1', al: 96, sc: [['razor-q']], src: 'razor/skill.go:68,95,105' },
  // 蓝砚：E 后 leap-back 状态内下一次普攻转为 Reathermoon Rings（lanyan/attack.go:57-58; skill.go:13,15）。
  { gk: 'lanyan', a: 'attack', al: 41, sc: [['leap-back']], src: 'lanyan/attack.go:57-58; lanyan/skill.go:13,15' },
  // 瓦雷莎：E 后 follow-up（300f）内普攻转为「蓄力重击·追身」（varesa/attack.go:65; charge.go:74-78; skill.go:21,90）。
  // 普通 N1（al43）raw sc 被 E 的 rainbow-crash 污染 → 覆写为 []（冷态/追身消耗后可达）；al143 需 follow-up。
  { gk: 'varesa', a: 'attack', al: 43, sc: [[]], src: 'varesa/attack.go:65; varesa/charge.go:74-78' },
  { gk: 'varesa', a: 'attack', al: 143, sc: [['follow-up', 'rainbow-crash'], ['follow-up']], src: 'varesa/attack.go:65; varesa/charge.go:74-78; varesa/skill.go:21,90' },
  // 九条裟罗：E 后 sara-e-cover（18s）内满蓄瞄准变为 A1「天狗咒雷·伏兵」（sara/aimed.go:66,91,122）。
  { gk: 'kujousara', a: 'aim', al: 60, sc: [['sara-e-cover']], src: 'sara/aimed.go:66,91,122' },
  // 珐露珊：E 后 faruzan-e 内满蓄瞄准变为「飓风箭」（faruzan/aimed.go:58,93）。
  { gk: 'faruzan', a: 'aim', al: 60, sc: [['faruzan-e']], src: 'faruzan/aimed.go:58,93' },
  // 赛诺：Q/启示（cyno-q）内普攻为「圣仪·煟煌随狼行」形态（cyno/attack.go:41-42 attackB；技能 ef 的 cyno-q@0+379 亦由启示施加）。
  { gk: 'cyno', a: 'attack', hmAbil: 'Pactsworn Pathclearer', sc: [['cyno-q']], src: 'cyno/attack.go:41-42; cyno/stellar.go:24-35' },
  // 玛拉妮：夜魂加持中按 E 为退出型（al17）；冷态 E 为进入型（al69）（mualani/skill.go:72,84）。
  { gk: 'mualani', a: 'skill', al: 17, sc: [['mualani::nightsoul-blessing']], src: 'mualani/skill.go:72,84' },
  // ---- v4.2 / 39 组同分候选逐项复核（源码 + raw contexts）----
  // 达达利亚：riptide 是敌人身上的断流状态，不是近战/远程的攻击变体选择条件（tartaglia/attack.go:58-70、burst.go:48-61 只看 meleeKey）。
  //   raw 把 ranged 变体写成 sc=[][+riptide]；近战时 riptide 与 tartagliamelee 可共存，会与近战变体同分并按文件顺序误选 ranged。
  //   覆写：近战变体已 sc=[[tartagliamelee]]；ranged 变体只留 [[]]（不要求、也不被 riptide 加权）。
  { gk: 'tartaglia', a: 'attack', p: '', ni: 1, al: 26, sc: [[]], src: 'tartaglia/attack.go:58-70（meleeKey → attackMelee，否则 ranged；riptide 不参与选择）' },
  { gk: 'tartaglia', a: 'attack', p: '', ni: 2, al: 27, sc: [[]], src: 'tartaglia/attack.go:58-70' },
  { gk: 'tartaglia', a: 'attack', p: '', ni: 3, al: 33, sc: [[]], src: 'tartaglia/attack.go:58-70' },
  { gk: 'tartaglia', a: 'attack', p: '', ni: 4, al: 32, sc: [[]], src: 'tartaglia/attack.go:58-70' },
  { gk: 'tartaglia', a: 'burst', p: '', al: 55, sc: [[]], src: 'tartaglia/burst.go:48-61（meleeKey ? burstMelee al103 : burstRanged al55；riptide 不参与选择）' },
  // 神里绫人：普通攻击数组仅在非「神里流·镜花」状态使用（ayato/kamisa... 以实际 gk=kamisatoayato 检索；attack.go:81-104）。
  //   raw 普通变体带 ayato-burst-mark（Q 的标记状态）与 []；技能 soukaikanka 可与 burst-mark 共存，届时普通 al21/27/34 与技能 al23 同分并按顺序误选普通。
  //   覆写：普通变体只留 [[]]；技能变体保持 [[soukaikanka]]（更具体 → 镜花内恒选技能）。
  { gk: 'kamisatoayato', a: 'attack', ni: 1, al: 21, sc: [[]], src: 'ayato/attack.go（Attack: StatusIsActive(skillBuffKey) → skillAttack；否则普通数组；ayato-burst-mark 不参与）' },
  { gk: 'kamisatoayato', a: 'attack', ni: 2, al: 27, sc: [[]], src: 'ayato/attack.go（同上）' },
  { gk: 'kamisatoayato', a: 'attack', ni: 3, al: 34, sc: [[]], src: 'ayato/attack.go（同上）' },
  // 赛诺：重击/下落只在 Q 的 cyno-q 状态用 Pactsworn 变体（cyno/charge.go:55-62; plunge.go；raw sc 的 cyno-a1 是 E 启示，误作 Q 门控）。
  //   raw Q 变体 sc=[][,cyno-a1] 与物理同为 [] + 可能的 a1；单独 a1（无 Q）时会误选 Pactsworn。覆写为只认 cyno-q。
  { gk: 'cyno', a: 'charge', p: '', ni: 0, al: 65, sc: [['cyno-q']], src: 'cyno/charge.go:55-62（StatusIsActive(burstKey=cyno-q)）' },
  { gk: 'cyno', a: 'high_plunge', p: '', ni: 0, al: 74, sc: [['cyno-q']], src: 'cyno/plunge.go（StatusIsActive(burstKey=cyno-q)）' },
  { gk: 'cyno', a: 'low_plunge', p: '', ni: 0, al: 74, sc: [['cyno-q']], src: 'cyno/plunge.go（StatusIsActive(burstKey=cyno-q)）' },
  // 伊法：NS 中普攻为 Tonic Shot al54（ifa/attack.go:40-60 HasBlessing 分支）；否则普通 al27。
  //   raw 普通 al27 sc 被 ifa-plunge-available 污染、al54 sc 同时带 plungeAvailable 与 NS；NS 激活时同分按顺序误选 al27。
  { gk: 'ifa', a: 'attack', al: 27, sc: [[]], src: 'ifa/attack.go:40-60（HasBlessing ? Tonic Shot al54 : 普通 al27）' },
  { gk: 'ifa', a: 'attack', al: 54, sc: [['ifa::nightsoul-blessing']], src: 'ifa/attack.go:40-60' },
  // 恰斯卡：NS 中普攻为 Tonic Shot al39（chasca/attack.go:42-62 HasBlessing）；否则普通 al32。
  //   raw 普通 al32 sc 被 chasca-plunge-available 污染、al39 sc=[NS]；NS 激活且仍有 plungeAvailable 时同分按顺序误选 al32。
  { gk: 'chasca', a: 'attack', al: 32, sc: [[]], src: 'chasca/attack.go:42-62（HasBlessing ? Tonic Shot al39 : 普通 al32）' },
  { gk: 'chasca', a: 'attack', al: 39, sc: [['chasca::nightsoul-blessing']], src: 'chasca/attack.go:42-62' },
  // 伊安珊：普攻 N1：fastSkill 激活 → Swift Stormflight al33（iansan/attack.go:42-50 → charge.go:60 后 DeleteStatus(fastSkill)）；否则普通 al27。
  //   raw al33 sc=[NS]、al27 sc=[NS 或 iansan-burst+NS]；NS 中 fastSkill 未激活时同分误选 al33，NS 中真正触发 al33 是 fastSkill（E 给 300f）。
  //   覆写：al33 → [[fast-skill]]；al27 → [[]]（普通 N1 不受 NS/burst 门控；NS 仅提高攻速/走 fast-skill 分支）。
  { gk: 'iansan', a: 'attack', al: 33, sc: [['fast-skill']], src: 'iansan/attack.go:42-50; charge.go:60；skill.go fastSkill=300f' },
  { gk: 'iansan', a: 'attack', al: 27, sc: [[]], src: 'iansan/attack.go:42-50（无 fastSkill 时普通 N1）' },
  // 瓦雷莎：NS 中普攻 N2/N3 用 Fiery Passion（varesa/attack.go:90-123 HasBlessing 优先于普通），普通 N2/N3 al30/59
  //   raw sc 被 rainbow-crash（a1 暴击标记，25s）污染；NS 激活且 rainbow 仍在时与 fiery al41/57 同分，按顺序误选普通。
  { gk: 'varesa', a: 'attack', al: 30, sc: [[]], src: 'varesa/attack.go:90-123（HasBlessing → Fiery Passion；普通 N2 only if not NS）' },
  { gk: 'varesa', a: 'attack', al: 59, sc: [[]], src: 'varesa/attack.go:90-123（普通 N3 only if not NS）' },
  // 瓦雷莎重击：NS → fieryChargeAttack（charge.go:51-53）；follow-up（skillStatus E 后 300f）→ Follow-Up Strike（:74-78/:115-120）。
  //   普通重击 raw sc 被 rainbow-crash 污染；同 al143 三行需按 hm ability 精确区分。普通 → [[]]；追身 → [[follow-up]]；fiery 保持 [[NS]]。
  //   残差：NS+follow-up 源码要 Fiery Passion Follow-Up（数据未提取独立 fiery follow-up 行），当前只能落普通追身行（非 fiery 名称/倍率）。
  { gk: 'varesa', a: 'charge', al: 143, hmAbilExact: 'Charged Attack', sc: [[]], src: 'varesa/charge.go:47-78（普通重击，非 NS/非 follow-up）' },
  { gk: 'varesa', a: 'charge', al: 143, hmAbilExact: 'Charged Attack (Follow-Up Strike)', sc: [['follow-up']], src: 'varesa/charge.go:74-78; skill.go:21,90（follow-up 300f）；raw rainbow-crash 为 a1 污染' },
  // 雅珂达：E 重按（jahoda-shadow-pursuit 激活）走短版 al48；否则长版 al412（skill.go:55-65 / :105-114）。
  //   长版 raw sc 带 jahoda-burst-dot（Q 的持续伤害状态，可与 shadow-pursuit 共存）；同分时按顺序误选长版。长版全 p 只留 [[]]。
  { gk: 'jahoda', a: 'skill', al: 412, sc: [[]], src: 'jahoda/skill.go:55-65,105-114（shadowPursuitKey ? short al48 : long al412；burst-dot 不参与）' },
  // 法尔伽：普通攻击 vs Sturm und Drang（skillKey）由状态选择（varka/attack.go:52-55）；普通各段 raw sc 被 sturm-und-drang 污染。
  //   普通 N1 al51 / N2 al51 / N3 al65 / N4 al52 覆写为 [[]]；sturm 变体保持 [[sturm-und-drang]]。
  //   残差：两侧源码还有 CurrentState ∈ {Idle,Swap,Jump,Dash}(+Walk for sturm) → windup +5，raw 未提取分开的 +5 变体。
  { gk: 'varka', a: 'attack', p: '', ni: 1, al: 51, sc: [[]], src: 'varka/attack.go:52-61（!skillKey → 普通 N1，sturm-und-drang 仅用于技能攻击选择）' },
  { gk: 'varka', a: 'attack', p: '', ni: 2, al: 51, sc: [[]], src: 'varka/attack.go:52-61（普通 N2）' },
  { gk: 'varka', a: 'attack', p: '', ni: 3, al: 65, sc: [[]], src: 'varka/attack.go:52-61（普通 N3）' },
  { gk: 'varka', a: 'attack', p: '', ni: 4, al: 52, sc: [[]], src: 'varka/attack.go:52-61（普通 N4）' },
];
const pvStat = { rules: PV_RULES.length, variants: 0, chars: new Set(), byToken: {} };
const htStat = { variants: 0, chars: new Set(), byTier: {} };
const scV029Stat = { count: 0, keys: [] };
const pvRuleMap = new Map();
for (const r of PV_RULES) {
  const k = r.gk + '\u0000' + r.a + '\u0000' + (r.al | 0);
  if (pvRuleMap.has(k)) throw new Error('PV_RULES 重复键：' + k);
  pvRuleMap.set(k, r);
}
/** 取某变体的 pv（前置动作谓词 token 数组）；无则 null。 */
function variantPvOf(gk, action, al) {
  const r = pvRuleMap.get(gk + '\u0000' + action + '\u0000' + (al | 0));
  return r ? r.pv : null;
}
/** v0.29 状态类 sc 覆写（按 raw hm 元素/ability 前缀消歧同 al 重复行）；无则 null。 */
function variantScOverrideV029Of(gk, raw, p, ni, al) {
  if (!raw || !Array.isArray(raw.hitmarks)) return null;
  const els = raw.hitmarks.map((h) => String(h.element || ''));
  const abils = raw.hitmarks.map((h) => String(h.ability || ''));
  const hit = VARIANT_SC_OVERRIDES_V029.find((o) => o.gk === gk && o.a === raw.action
    && (o.p === undefined || String(o.p) === String(p || ''))
    && (o.ni === undefined || (ni | 0) === (o.ni | 0))
    && (o.al === undefined || (al | 0) === (o.al | 0))
    && (o.hmElem === undefined || els.includes(o.hmElem))
    && (o.hmAbil === undefined || abils.some((x) => x.startsWith(o.hmAbil)))
    && (o.hmAbilExact === undefined || abils.includes(o.hmAbilExact)));
  return hit ? hit.sc : null;
}

// ---------- v0.30 / 变体选择残差（variant30）：基尼奇 Loop Shot 1 提取伪影修正 ----------
// 源码 kinich/attack.go:74-105,112-166：夜魂加持（HasBlessing）中普攻 = Loop Shot（skillAttack），
//   skillAttackHitmarks={{30,38},{31,38}}（Loop Shot 0 / Loop Shot 1），帧表 skillAttackFrames[0/1]；
//   normalSCounter 0→1→0 循环（skillHitNum=2；kinich.go:69-77 AdvanceNormalIndex；ResetNormalCounter/换人归 0）。
// 提取伪影：raw attack al=53 第二行（Loop Shot 1）的 hitmarks 合并了上一次 Loop Shot 0 的残留 [4,12]（及 desolation@4/12），
//   且 tlHmFromRaw 的跨动作族过滤把真实 Loop Shot 1 [31,38] 全部丢弃（"Loop Shot 1" 也出现在 skill al=135 的 raw 残留里
//   → types={attack,skill}）。旧 TL 行因此为 hm=[[4,4,Loop Shot 0],[12,12,Loop Shot 0]]、hxd/ef 对应残留。
// 修正：仅对 raw attack/normal_index=1/al=53 且 raw hitmarks 含 "Loop Shot 1" 的行，hm/hxd 取 raw 的 Loop Shot 1 两击
//   （[31,31]/[38,38]，dendro；hxd 同 Loop Shot 0 行结构），ef 只保留 Loop Shot 1 两击的 desolation@31/38（镜像 Loop Shot 0
//   行 @30/38：720f、kind=status、op=refreshed、offAxis=1）；al=53/cq=21/ni=1/f=skillAttackFrames[1] 已正确，不动。
function v030KinichLoopShotFix(gk, a, al) {
  if (gk !== 'kinich' || a.action !== 'attack' || (al | 0) !== 53 || (num(a.normal_index) | 0) !== 1) return null;
  const raws = (a.hitmarks || []).filter((h) => !Array.isArray(h) && String(h.ability || '') === 'Loop Shot 1');
  if (raws.length !== 2) return null;
  const newHm = raws.map((h) => [num(h.snapshot_delay) | 0, num(h.damage_delay) | 0, abilityIdx('Loop Shot 1'), elementIndexOf('dendro')]);
  if (newHm[0][0] !== 31 || newHm[0][1] !== 31 || newHm[1][0] !== 38 || newHm[1][1] !== 38) {
    throw new Error('[v030 KINICH_LOOP_SHOT_1] 源码 hitmarks 应 [31,31]/[38,38]，实际 ' + JSON.stringify(newHm));
  }
  const newHxd = raws.map((h) => hxdFromRawHit(h, false));
  const desSid = registerStatusFromCsv(gk, 'desolation');
  if (desSid < 0) throw new Error('[v030 KINICH_LOOP_SHOT_1] desolation 状态键不存在');
  const newEf = newHm.map((h) => [desSid, h[1], 720, 0, 1, 1]);
  return { hm: newHm, hxd: newHxd, ef: newEf };
}

// ---------- v0.27 / P1：E 重按 CD 豁免表（TL_E_RECAST_CD_BYPASS；与 core 兜底表同口径） ----------
// 依据 = gcsim 角色 `ActionReady` 覆写（E 在触发状态内无视 CD）+ 数据里对应重按/退出/升级型变体（cd=[]）。
// 判定在引擎 `_eRecastIntent`：触发状态全部激活 + `_pickVariant` 选中的变体 al 在白名单内；重按分支不看 hold
// （原意图 hold 档选到进入型时退回 tap 档再匹配）；maxCasts = 每轮触发状态内总 E 次数上限（含进入型 E）。
// v0.28 / E 重按第 1 批已入表：刻晴/克洛琳德/林尼/迪希雅(Q 内 E)/菲林斯/妮露（配 E_RECAST_SKILL_SC_OVERRIDES +
// 2 条 removeOnSkillRecast 覆写；零 core 改动）。
// v0.28 / 第 2 批已入表：迪希雅领域重按（maxCasts=2，配 C1/C2 core 小改）、瓦雷莎 NS 免费 E（freeFirst，配 C5 core 小改）。
// v0.29 / E 重按（recast29）：新增 赛诺（C3/C4 = core 改动编号，非命座；special E 180f + 26f 延迟 + burst 内 E 延长 cyno-q +240×2）、
//   菲谢尔（Oz 重放 al=37；BGI 无 recast 参数：Oz 在场按 E 即重放；recastCdFrames=92 仅就绪门控、不登记 special 屏显，OCR 读不到 CD）。
// 仍未入表（证据见 backup/tmp-v028-erecast/REPORT.md / backup/tmp-v029-erecast/REPORT.md）：
//   基尼奇（NS 点数 20 门槛/清空未建模）、千织（强制换人 + a1Tapestry 未建模 → 纯提取不能解决，搁置）；流浪者（ActionReady 覆写本就不允许 E）。
const E_RECAST_CD_BYPASS_ROWS = [
  { chars: ['菲米尼'], statuses: ['freminet-pers-time'], variants: [55, 59],
    src: 'freminet/freminet.go:43-48（Pers 中 E 恒 ready）、skill.go:57-60/207-208（detonate al=55/59 删 Pers；v0.35 加 Lv4 al59）' },
  { chars: ['杜林'], statuses: ['durin-essential-transformation'], variants: [83],
    src: 'durin/durin.go:55-60（窗口内 E 恒 ready）、skill.go:58-63/90-92（recastWhite al=83 删窗口）' },
  { chars: ['奥黛塔'], statuses: ['odette-dance-double', 'odette-skill-recast'], variants: [76], specialCdFrames: 900,
    src: 'odette/odette.go:67-80（useSpecialSkill）、skill.go:67-70/164-165（al=76；SetCD(ActionSpecialSkill,900)）' },
  { chars: ['迪卢克'], statuses: ['diluc-e-window'], variants: [38], maxCasts: 3,
    src: 'diluc/diluc.go:58-63（eWindow 内 E 恒 ready）、skill.go:56-62/143-154（重按 al=38；第 3 次后 eCounter 归零删窗口）' },
  { chars: ['闲云'], statuses: ['cloud-transmogrification'], variants: [243], maxCasts: 3,
    src: 'xianyun/xianyun.go:54-59（skillState 且 skillCounter<3 → E 恒 ready）、skill.go:67-121（重按 al=243；3 次后需下落刷新）' },
  { chars: ['蓝砚'], statuses: ['leap-back'], variants: [41],
    src: 'lanyan/lanyan.go:42-47（leap-back 激活 → E 恒 ready）、skill.go:40-45（reathermoonRings al=41；ef 刷新 leap-back）' },
  // ── v0.28 / E 重按第 1 批（6 行，零 core 改动；逐角色证据见 REPORT.md §1/§2）──
  { chars: ['刻晴'], statuses: ['keqingstiletto'], variants: [43],
    src: 'keqing/keqing.go:50-56（stiletto 在场 E 恒 ready）、skill.go:74/76（stiletto 5*60+20=320f、E CD 7*60+30=450f@+20）、skill.go:141（recast 起手删 stiletto；a1 由 recast al=43 自身 ef 施加 asc.go:9-12）' },
  { chars: ['克洛琳德'], statuses: ['clorinde-night-watch'], variants: [43],
    src: 'clorinde/clorinde.go:70-76（夜巡状态内 E 恒 ready）、skill.go:54/56（状态 6+7.5*60=456f、E CD 16*60=960f@+6）、skill.go:66-79（skillDash al=43 不设 CD）' },
  { chars: ['林尼'], statuses: ['lyney-q'], variants: [39],
    src: 'lyney/lyney.go:70-76（Q 状态内 E 恒 ready）、skill.go:48-51/98-107（skillBurst al=39 不设 CD）、burst.go:83-87（explosiveFirework 起手删 lyney-q → removeOnSkillRecast）' },
  { chars: ['迪希雅'], statuses: ['dehya-burst'], variants: [27],
    src: 'dehya/dehya.go:66-68（Q/kick 内 E 恒 ready）、burst.go:139-151（UseBurstAction→burstPunch al=27 无 CD）；仅 Q 内 E；领域重按 al=74 需 core（第 2 批）；Q 内 E 的变体歧义见 E_RECAST_SKILL_SC_OVERRIDES（al=27/al=74）' },
  { chars: ['菲林斯'], statuses: ['manifest-flame'], variants: [42], specialCdFrames: 360,
    src: 'flins/flins.go:52-59（manifest-flame 且无 spearstorm-cd 时 E ready）、skill.go:108/121（重按加 spearstorm-cd 360f（C1 240）、thunderous-symphony 360f）、skill.go:94-129（spearStorm al=42 不设 E CD）' },
  { chars: ['妮露'], statuses: ['pirouette'], variants: [33], maxCasts: 4,
    src: 'nilou/nilou.go:59-65（pirouette 内 E ready）、skill.go:119-121（pirouette 10*60=600f、E CD 18*60=1080f）、skill.go:147-199（dancestep 0→1→2→0，第 3 步后 +40f 删 pirouette）→ maxCasts=4=进入+3 步' },
  // ── v0.28 / E 重按第 2 批（Dehya 领域重按 maxCasts=2 / Varesa NS 免费 E；配 C1/C2/C5 core 小改）──
  { chars: ['迪希雅'], statuses: ['dehya-field-status'], variants: [74], maxCasts: 2,
    src: 'dehya/dehya.go:62-65（field 在场且 !hasRecastSkill → E 恒 ready）、skill.go:52-108（重按 al=74 不设 E CD；needPickup 重放置重置 hasRecastSkill）、skill.go:148-193（重按领域刷新 +a1-reduction 360f）' },
  { chars: ['瓦雷莎'], statuses: ['varesa::nightsoul-blessing'], variants: [52], freeFirst: true,
    src: 'varesa/varesa.go:62-65（freeSkill 时 E 恒 ready）、varesa.go:84-90（进 NS 置 freeSkill=true）、skill.go:72-78（免费 E 不 SetCD；非免费 SetCD(E, 9*60=540)）、skill.go:89（E +20 点）' },
  // ── v0.29 / E 重按（recast29）：赛诺（special CD 180+26 延迟 / burst 内延长）+ 菲谢尔（Oz 重放；无 BGI recast 参数）──
  { chars: ['赛诺'], statuses: ['cyno-q'], variants: [34], specialCdFrames: 180, specialCdDelay: 26,
    src: 'cyno/cyno.go:96-110（ActionReady：burst 内看 ActionSpecialSkill 充能、否则看 ActionSkill）、cyno/skill.go:17-21（skillCD 450 / skillBCD 180 / 延迟 17/26）、cyno/skill.go:41-44（burst 内 E→skillB al=34）、cyno/skill.go:181-188（triggerSkillCD：有充能才 SetCD）、cyno/skill.go:162-166（burst 内 E 延长 cyno-q +240f，最多 2 次）、cyno/stellar.go:24-46（revelation 冷 E：cyno-q 379f + burstExtension=2 不可延长）、cyno/burst.go:28/33（Q 起手重置 burstExtension=0；cyno-q 712f）' },
  { chars: ['菲谢尔'], statuses: ['oz-active'], variants: [37], recastCdFrames: 92, recastCdStatus: 'fischl-skill-recast-cd', normalScreenDelay: 18,
    tickReanchor: { delayFrames: 2, firstTickFrames: 60, travelFrames: 10, periodFrames: 59 },
    src: 'fischl/fischl.go:89-99（ActionReady：recast 参数且 Oz 在场看 recast CD；Oz 在场时普通 E 不可用）、fischl/skill.go:25-26（recastCD 92 / key）、fischl/skill.go:37-41（skillRecastFrames：37f/attack36/burst35/dash4/jump5）、fischl/skill.go:109-124（skillRecast：recast-cd@0 92f；+2f 重置 ozTickSrc、+60 起跳；不设 E CD、不刷 oz-active）、fischl/skill.go:74-80（普通 E：SetCD 25*60+18，18f CD 延迟并入 duration；recast-cd 于 +18 施加）、fischl/skill.go:174-201（ozTick：src 失配/oz 不活跃即不跳；命中 = tick 基 + 10f 飞行；每 59f 续）' },
  // ── v0.30 / E 重按（recast30）：基尼奇 NS 放炮（al=135）；配 core kinichPoints 内部点数账本 ──
  // 门控：ActionReady 在 NS 内恒 ready（kinich.go:61-67）；Skill() 只要 HasBlessing 即进放炮分支，点数==MaxPoints(20) 才放、
  // 否则 error 拒绝（skill.go:52-58；kinich.go:42 MaxPoints=20）。E CD：进入 E 的 18*60=1080@+9 仍有效（放炮不 SetCD，skill.go:80/95-170）。
  // requiresFullNsPoints=true：core 在 _eRecastIntent / _checkActionStart 用 kinichPoints 账本要求点数==20（只对带该字段的行生效）。
  { chars: ['基尼奇'], statuses: ['kinich::nightsoul-blessing'], variants: [135], requiresFullNsPoints: true,
    src: 'kinich/kinich.go:42（MaxPoints=20）、kinich.go:61-67（NS 内 E 恒 ready）、skill.go:51-58（HasBlessing → 点数==MaxPoints 才放炮，否则 error）、skill.go:74-83（进入：EnterTimedBlessing(0.)@+9、SetCD 1080@+9；timePassGenerateNSPoints +1/30f 自 +39 起）、skill.go:95-170（ScalespikerCannon：tap release=35、@+36 ConsumePoints(Points()) 清 0、不设 E CD、不刷新 NS）、skill.go:172-177 + attack.go:129（Loop Shot 起手 +3）、asc.go:33-40（A1 燃烧/烈绽放 +7，0.8s ICD；未建模）、attack.go:148-156（盲点 +4；未建模）' },
  // ── v0.35 缺帧候选：Prune 风窗口重按 / Varka sturm 内特殊 E（charges/conversion 由 gcsim-data 的 v035 隔离状态过滤） ──
  { chars: ['布伦妮'], statuses: ['prune-skill-recast-window'], variants: [82],
    src: 'prune/skill.go:45-129,159：初始 E 命中 swirl 后开窗 364f，窗口内 ActionReady 允许 E；Skill→skillConvert al82，不新设 E CD；起手删窗' },
  { chars: ['法尔伽'], statuses: ['sturm-und-drang'], variants: [68],
    src: 'varka/varka.go:67-79 + skill.go:四风；useSpecialSkill=sturm-und-drang && team conversionElem四元素，special charges>0；fourWinds al68/cq55，+39 消耗1 charge(660f)' },
];

// ---------- v0.28 / E 重按第 1 批：重按/进入型 skill 变体 sc 覆写（gen 消费侧合并进 variantScOverrideOf） ----------
// 数据里这些角色的 skill sc 存在两类歧义，必须按源码覆写（否则重按型选不中或进入型错选）：
//   ①自指：重按型/进入型的 sc 含“本动作自己 @0 施加的状态”（如刻晴 keqinginfuse、林尼 grinmalkinhat、菲林斯
//     spearstorm-cd/thunderous-symphony、妮露 pirouette）→ 冷态/窗口内永远不匹配或反向匹配；进入型又因自指在冷态
//     靠 fallback 选中。
//   ②同类并列：进入型与重按型都带触发状态（克洛琳德进入/重按均 sc=[[clorinde-night-watch]]；妮露 al=22 sc 含
//     pirouette）→ 同分取文件靠前，重按型永远选不中。
// 口径同 VARIANT_SC_OVERRIDES：进入型 → [[]]（冷态可匹配）；重按型 → 只要求触发状态（更具体 → 分更高）。
// 逐条源码证据（../gcsim-main 快照）：
//   keqing  : keqing.go:50-56（只看 stilettoKey）→ 进入 al=37；重按 al=43→[['keqingstiletto']]
//   clorinde: clorinde.go:70-76（只看 skillStateKey）→ 进入 al=33；重按 al=43→[['clorinde-night-watch']]
//   lyney   : lyney.go:70-76（只看 burstKey=lyney-q）→ 进入 al=43（已是 []）；重按 al=39→[['lyney-q']]
//   flins   : flins.go:52-59（manifest-flame 且无 spearstorm-cd）→ 进入 al=44；重按 al=42→[['manifest-flame']]
//   nilou   : nilou.go:59-65（只看 pirouette）→ 进入 al=22；重按 al=33→[['pirouette']]
//   dehya   : dehya.go:61-73（Q 内 E→burstPunch al=27；领域重按 al=74 只在非 Q）；数据 al=74 的 sc 含 dehya-a1-reduction
//             （Q 起手 pickUpField 也会施加，360f）→ Q 期间 al=74 以 2 分压过 al=27 的 1 分；故 al=27 加
//             [dehya-burst, dehya-a1-reduction] 更具体集（Q 起手即施加，覆盖整个 burst 246f），al=74 去掉 a1-reduction 自指。
//             ⚠ al=74 的 sc 覆写同时为第 2 批“领域重按”铺路（第 2 批加行 + C1/C2）。
//   varesa  : varesa.go:62-65/80-93（NS 内 E 变 fiery：al=52；freeSkill 时恒 ready）；数据 al=52 的 sc 自指
//             follow-up/rainbow-crash（E 自身 @0 施加）→ 冷/NS 都匹配失败；进入型 al=43 去自指，NS 型只要求 NS。
// 注：刻晴 al=37 / 林尼 al=43 的进入型在原数据已是 sc=[[]]，无需覆写；TL_HOLD 无表 → hold E 走 tap 档，p='' 覆写同时生效。
const E_RECAST_SKILL_SC_OVERRIDES = [
  { gk: 'keqing', a: 'skill', p: '', ni: 0, al: 43, sc: [['keqingstiletto']] },
  { gk: 'clorinde', a: 'skill', p: '', ni: 0, al: 33, sc: [[]] },
  { gk: 'clorinde', a: 'skill', p: '', ni: 0, al: 43, sc: [['clorinde-night-watch']] },
  { gk: 'lyney', a: 'skill', p: '', ni: 0, al: 39, sc: [['lyney-q']] },
  { gk: 'flins', a: 'skill', p: '', ni: 0, al: 44, sc: [[]] },
  { gk: 'flins', a: 'skill', p: '', ni: 0, al: 42, sc: [['manifest-flame']] },
  { gk: 'nilou', a: 'skill', p: '', ni: 0, al: 22, sc: [[]] },
  { gk: 'nilou', a: 'skill', p: '', ni: 0, al: 33, sc: [['pirouette']] },
  { gk: 'dehya', a: 'skill', p: '', ni: 0, al: 27, sc: [['dehya-burst', 'dehya-a1-reduction'], ['dehya-burst']] },
  { gk: 'dehya', a: 'skill', p: '', ni: 0, al: 74, sc: [['dehya-field-status']] },
  { gk: 'varesa', a: 'skill', p: '', ni: 0, al: 43, sc: [[]] },
  { gk: 'varesa', a: 'skill', p: '', ni: 0, al: 52, sc: [['varesa::nightsoul-blessing']] },
  // v0.29 / 赛诺：cyno-q 在场 → burst 型 al=34（al=43 的 ef 自带 cyno-q@0 379f，冷 E 只匹配 al=43）；
  //   fischl：oz-active 在场 → 重放 al=37（BGI 无 recast 参数，E 键即重放）；普通 E al=43 只在无 Oz 时可用。
  { gk: 'cyno', a: 'skill', p: '', ni: 0, al: 34, sc: [['cyno-q']] },
  { gk: 'cyno', a: 'skill', p: '', ni: 0, al: 43, sc: [[]] },
  // v4.2 / 39 组复核：赛诺 raw 还保留 probe 的 hold=1 / hold=2 档（技能不读 hold，同一套 al34/43）；
  // 原覆写只覆盖 p=''，hold=1 的 al34/al43 仍 sc=[[]] → 同分/冷态误选 al34。补齐到 hold 档。
  { gk: 'cyno', a: 'skill', p: 'hold=1', ni: 0, al: 34, sc: [['cyno-q']] },
  { gk: 'cyno', a: 'skill', p: 'hold=1', ni: 0, al: 43, sc: [[]] },
  { gk: 'cyno', a: 'skill', p: 'hold=2', ni: 0, al: 43, sc: [[]] },
  { gk: 'fischl', a: 'skill', p: '', ni: 0, al: 37, sc: [['oz-active']] },
  { gk: 'fischl', a: 'skill', p: '', ni: 0, al: 43, sc: [[]] },
  // v0.30 / 基尼奇：放炮 al=135 的数据 sc=[[desolation, nightsoul-blessing]] 是提取场景（tail_skill_nb_attack_chain_then_skill：
  //   先打 Loop Shot 挂上 desolation 再放炮）的观测上下文；源码门控只看 HasBlessing + 点数==20（skill.go:51-58），与 desolation 无关。
  //   覆写为只要求 NS（更具体于进入型 al=42 的 sc=[[], [ajaw]] → NS 内恒选 al=135；冷态 al=135 不匹配仍选 al=42）。
  //   放炮后不删 NS/desolation（NS 仍按原到期；desolation 由命中 a1CB 刷新，asc.go:45-58），因此无需 removeOnSkillRecast。
  { gk: 'kinich', a: 'skill', p: '', ni: 0, al: 135, sc: [['kinich::nightsoul-blessing']] },
];

// ---------- v0.26 / 触发条件审计（A 类）：换人移除（removeOnSwitch）补登 ----------
// extractor 只把 OnCharacterSwap 处理器里“直接 DeleteStatus”的 key 标成 switch_remove；以下状态在源码里经 helper
// 间接删除（onExitField / onExitMeleeStance / triggerBurst / removeBurst / exitSkillState / cancelDreamDrifterState /
// endDeerState），数据 switch_remove 缺失、规则没有 removeOnSwitch → 换人后仍按到期残留。这里补登（引擎按完整 key 匹配）。
// 逐条源码证据（../gcsim-main 快照）：
//   eula-q                 : eula/burst.go:160-166 onExitField→triggerBurst→DeleteStatus(burstKey)（:124）
//   tartagliamelee         : tartaglia/skill.go:181-191 onExitMeleeStance→DeleteStatus(meleeKey)
//   seven-phase-flash      : skirk/skirk.go:200-206 onExitField→exitSkillState（skill.go:78-89 DeleteStatus(skillKey)）
//   skirk-burst-extinction : 同上（skill.go:78-89 DeleteStatus(burstExtinctKey)）
//   yaoyaoburst            : yaoyao/burst.go:84-93 onExitField→removeBurst→DeleteStatus(burstKey)（:92-93）
//   yaoyao::2 / ::3 / ::4  : 同上 removeBurst 里 Kill 正在跳跃的月桂（yaoyao/burst.go:94-101；::4 为颠扑连环枪攻击体）
//   dreamdrifter-state     : mizuki/skill.go:176-183 onExitField→cancelDreamDrifterState→DeleteStatus(:227)
//   lauma-spirit-envoy     : lauma/charge.go:131-146 OnCharacterSwap→endDeerState→DeleteStatus(:164)
const SWITCH_REMOVE_OVERRIDES = [
  { gk: 'eula', raw: 'eula-q', src: 'eula/burst.go:160-166、124（onExitField→triggerBurst→DeleteStatus(burstKey)）' },
  { gk: 'tartaglia', raw: 'tartagliamelee', src: 'tartaglia/skill.go:181-191（onExitMeleeStance→DeleteStatus(meleeKey)）' },
  { gk: 'skirk', raw: 'seven-phase-flash', src: 'skirk/skirk.go:200-206、skill.go:78-89（onExitField→exitSkillState→DeleteStatus(skillKey)）' },
  { gk: 'skirk', raw: 'skirk-burst-extinction', src: 'skirk/skirk.go:200-206、skill.go:78-89（onExitField→exitSkillState→DeleteStatus(burstExtinctKey)）' },
  { gk: 'yaoyao', raw: 'yaoyaoburst', src: 'yaoyao/burst.go:84-93（onExitField→removeBurst→DeleteStatus(burstKey)）' },
  { gk: 'yaoyao', raw: '2', src: 'yaoyao/burst.go:84-101（onExitField→removeBurst→Kill 跳跃月桂）' },
  { gk: 'yaoyao', raw: '3', src: 'yaoyao/burst.go:84-101（onExitField→removeBurst→Kill 跳跃月桂）' },
  { gk: 'yaoyao', raw: '4', src: 'yaoyao/burst.go:84-101（onExitField→removeBurst→Kill 跳跃月桂/颠扑连环枪）' },
  { gk: 'yumemizukimizuki', raw: 'dreamdrifter-state', src: 'mizuki/skill.go:176-183、227（onExitField→cancelDreamDrifterState→DeleteStatus）' },
  { gk: 'lauma', raw: 'lauma-spirit-envoy', src: 'lauma/charge.go:131-146、164（OnCharacterSwap→endDeerState→DeleteStatus(deerStatusKey)）' },
];
const SWITCH_REMOVE_OVERRIDE_SET = new Set(SWITCH_REMOVE_OVERRIDES.map((o) => o.gk + '\u0000' + o.raw));
const switchRemoveOverrideStat = { rules: 0, subs: 0, onlySubs: 0, keys: [] };

// ---------- v0.26 / 触发条件审计（A 类）：状态规则行为字段补登 ----------
// removeOnSkillRecast：extractor 的 recast 字段没覆盖“重按 E 时由动作分支 DeleteStatus”的状态（E 退出/引爆型变体 ef=[]，
// 删除动作不在 effects 行里）。补登后：E 重按起手即删（引擎 _ruleStatusRemoveByHook('removeOnSkillRecast','recast')）；
// 冷 E（状态未激活）不受影响、随后由 ef 施加。
//   tartagliamelee     : tartaglia/skill.go:79-86、181-191（近战中再按 E→onExitMeleeStance→DeleteStatus(meleeKey)）
//   freminet-pers-time : freminet/skill.go:58-61、203-209（Pers 中再按 E→detonateSkill→DeleteStatus(persTimeKey)）
//   keqingstiletto     : keqing/skill.go:141（重按 E→skillRecast→DeleteStatus(stilettoKey)）v0.28
//   lyney-q            : lyney/burst.go:83-87（Q 内 E→explosiveFirework→DeleteStatus(burstKey)）v0.28
const STATUS_RULE_BEHAVIOR_OVERRIDES = [
  { gk: 'tartaglia', raw: 'tartagliamelee', field: 'removeOnSkillRecast', value: true,
    src: 'tartaglia/skill.go:79-86、181-191（近战中再按 E→onExitMeleeStance→DeleteStatus(meleeKey)；退出变体 ef=[] 无删除行）' },
  { gk: 'freminet', raw: 'freminet-pers-time', field: 'removeOnSkillRecast', value: true,
    src: 'freminet/skill.go:58-61、203-209（Pers 中再按 E→detonateSkill→DeleteStatus(persTimeKey)；引爆变体 ef=[] 无删除行）' },
  { gk: 'durin', raw: 'durin-essential-transformation', field: 'removeOnSkillRecast', value: true,
    src: 'durin/skill.go:59-61、91（窗口内再按 E→skillRecastWhite→+0 DeleteStatus(skillWindowKey)；白重按变体 ef 只加 confirmation-of-purity）' },
  // v0.28 / E 重按第 1 批：重按变体 ef 只加自身效果、不含“起手删触发状态”的删除行，需补登（与奥黛塔/杜林同型）。
  { gk: 'keqing', raw: 'keqingstiletto', field: 'removeOnSkillRecast', value: true,
    src: 'keqing/skill.go:141（skillRecast 起手 DeleteStatus(stilettoKey)；al=43 的 ef 只加 keqinginfuse，无删除行）' },
  { gk: 'lyney', raw: 'lyney-q', field: 'removeOnSkillRecast', value: true,
    src: 'lyney/burst.go:83-87（Q 内 E→explosiveFirework 起手 DeleteStatus(burstKey)；al=39 的 ef 无删除行）' },
];
// end_with_status / TL_STATUS_END_ACTION 人工补充（effect_conditions 的 explicit_delete 不在 end_with_status 行里，白名单机制覆盖不到）：
// 行结构同 TL_STATUS_END_ACTION（{c,target,acts,src}）；由 _ruleStatusEndOnAction 在动作起手时按目标状态激活移除。
//   durin-essential-transformation ← attack：durin/attack.go:46-47 窗口内普攻→skillRecastBlack→skill.go:127 +0 DeleteStatus(skillWindowKey)。
//     （E 重按删窗口走 removeOnSkillRecast；两者互补；attack 仅在窗口激活时命中，窗口外普攻不受影响）
const STATUS_END_ACTION_OVERRIDES = [
  { c: '杜林', target: 'durin-essential-transformation', acts: ['attack'],
    src: 'durin/attack.go:46-47、skill.go:127（窗口内普攻→skillRecastBlack→DeleteStatus(skillWindowKey)）' },
];
const statusEndActionOverrideStat = { rows: 0 };
const STATUS_RULE_BEHAVIOR_OVERRIDE_SET = new Set(STATUS_RULE_BEHAVIOR_OVERRIDES.map((o) => o.gk + '\u0000' + o.raw + '\u0000' + o.field));
const statusRuleBehaviorOverrideStat = { subs: 0, keys: [] };
function statusRuleBehaviorOverrideOf(gk, raw, field) {
  return STATUS_RULE_BEHAVIOR_OVERRIDE_SET.has(gk + '\u0000' + raw + '\u0000' + field);
}

// ---------- v0.26 / 触发条件审计（A 类）：efp 行级前提补登 ----------
// yaoyao Q 的「月桂·弹跳型 / 颠扑连环枪」观测行（yaoyao::2/3/4 @104/162/221）是 Q 期间定时任务 newYueguiJump 的产物；
// 源码 yuegui.go:56-57 有 `if !c.StatusIsActive(burstKey) { return }` 守卫 → 只应在「桂子仙机」(yaoyaoburst) 激活时施加。
// 数据行无 apply_preconditions（extractor 未给），且换人/提前结束 Q 后延迟任务仍会被数据 ef 无条件施加（与 P1-7 配套）。
// 这里给这些行补 efp [0,yaoyaoburst,1]；eff 在施加时刻判前提 → burst 已删则跳过。
const EFP_ROW_OVERRIDES = [
  { gk: 'yaoyao', action: 'burst', raw: '2', start: 104, pre: [[0, 'yaoyaoburst', 1]], src: 'yuegui.go:56-57（newYueguiJump 需 burstKey 激活）' },
  { gk: 'yaoyao', action: 'burst', raw: '3', start: 104, pre: [[0, 'yaoyaoburst', 1]], src: 'yuegui.go:56-57（newYueguiJump 需 burstKey 激活）' },
  { gk: 'yaoyao', action: 'burst', raw: '4', start: 162, pre: [[0, 'yaoyaoburst', 1]], src: 'yuegui.go:56-57（newYueguiJump 需 burstKey 激活）' },
  { gk: 'yaoyao', action: 'burst', raw: '3', start: 162, pre: [[0, 'yaoyaoburst', 1]], src: 'yuegui.go:56-57（newYueguiJump 需 burstKey 激活）' },
  { gk: 'yaoyao', action: 'burst', raw: '4', start: 221, pre: [[0, 'yaoyaoburst', 1]], src: 'yuegui.go:56-57（newYueguiJump 需 burstKey 激活）' },
];
const efpRowOverrideStat = { rows: 0 };
/** 行级 efp 补登：命中返回 pre 元组数组（原始 key 里 status 用 raw 字符串，调用处解析下标），否则 null。 */
function efpRowOverrideOf(gk, action, raw, start) {
  const hit = EFP_ROW_OVERRIDES.find((o) => o.gk === gk && o.action === action && o.raw === raw && (o.start | 0) === (start | 0));
  return hit ? hit.pre : null;
}

// ---------- 命令行 / 环境变量 / 默认路径 ----------
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  const m = a.match(/^--([^=]+)=(.*)$/);
  if (m) args[m[1]] = m[2];
  else if (/^--(gcsim|genshindb|gcsimmain)$/.test(a) && process.argv[i + 1]) args[a.slice(2)] = process.argv[++i];
}
function probe(cliName, envName, dirName, valid) {
  const cands = [];
  if (args[cliName]) cands.push(args[cliName]);
  if (process.env[envName]) cands.push(process.env[envName]);
  cands.push(path.join(DEFAULT_BASE, dirName), path.join(ROOT, '..', dirName), path.join(ROOT, dirName));
  for (const raw of cands) {
    if (!raw) continue;
    const p = path.resolve(raw);
    if (valid(p)) return p;
  }
  return null;
}
const gcsimDataOk = (p) => fs.existsSync(path.join(p, 'index.json')) && fs.existsSync(path.join(p, 'characters'));
const gcsimArg = probe('gcsim', 'JSONAF_GCSIM', 'gcsim-extract', (p) => gcsimDataOk(p) || gcsimDataOk(path.join(p, 'data')));
const dbOk = (p) => {
  const bases = [p, path.join(p, 'src', 'data')];
  return bases.some((b) => fs.existsSync(path.join(b, 'ChineseSimplified', 'talents')) &&
    fs.existsSync(path.join(b, 'index', 'ChineseSimplified', 'characters.json')));
};
const dbArg = probe('genshindb', 'JSONAF_GENSHINDB', 'genshin-db-main', dbOk);
if (!gcsimArg || !dbArg) {
  console.error('✗ 找不到数据源，保留现有产物并退出（退出码 2）');
  console.error('  gcsim-extract : ' + (gcsimArg || '未找到（--gcsim / JSONAF_GCSIM / ' + DEFAULT_BASE + '\\gcsim-extract）'));
  console.error('  genshin-db    : ' + (dbArg || '未找到（--genshindb / JSONAF_GENSHINDB / ' + DEFAULT_BASE + '\\genshin-db-main）'));
  process.exit(2);
}
const GCSIM = gcsimDataOk(gcsimArg) ? gcsimArg : path.join(gcsimArg, 'data');
const DB = fs.existsSync(path.join(dbArg, 'ChineseSimplified')) ? dbArg : path.join(dbArg, 'src', 'data');
const GCSIM_SRC = path.dirname(GCSIM);
const DB_SRC = path.dirname(DB);

// 敌人掉球表的数据源是 gcsim 的生成代码（不在 gcsim-extract 的数据目录里）。
// 探测顺序：--gcsimmain / JSONAF_GCSIMMAIN / 相邻 gcsim-main / gcsim-extract 的兄弟目录。
const monsterBases = [];
if (args.gcsimmain) monsterBases.push(args.gcsimmain);
if (process.env.JSONAF_GCSIMMAIN) monsterBases.push(process.env.JSONAF_GCSIMMAIN);
monsterBases.push(path.join(DEFAULT_BASE, 'gcsim-main'));
monsterBases.push(path.join(GCSIM_SRC, '..', 'gcsim-main'));
monsterBases.push(path.join(ROOT, '..', 'gcsim-main'));
const MONSTER_GO = (() => {
  for (const raw of monsterBases) {
    if (!raw) continue;
    const base = path.resolve(raw);
    const cands = [
      path.join(base, 'pkg', 'catalog', 'monster.dm.go'),
      path.join(base, 'monster.dm.go'),
    ];
    for (const p of cands) if (fs.existsSync(p)) return p;
  }
  return null;
})();

// ---------- v0.24 / Q100 + v0.25 / Q104：gcsim 源码 hold 证据（TL_HOLD 逐角色语义收窄用） ----------
// 从 monster.dm.go 推 gcsim-main 根 → internal/characters；用 **/zz_<gk>.dm.go 建 gk→角色目录映射。
// v0.25 / Q104：扫角色目录下全部非 zz_*.go（旅行者同时扫 traveler/common/<elem>/*.go），记录所有
// `p["hold"]` / `Param["hold"]` 读取行（非注释行；如夜兰 `// hold := p["hold"]` 不算证据）。
// skill 语义以 skill.go（旅行者 common skill.go）的 `p["hold"]` 为准 → ev.skillRead / ev.holdLine / ev.src；
// 语义分类（stage / boolean / duration / ignore）与逐档阈值证据见 HOLD_SKILL_MODEL / HOLD_EVIDENCE_OVERRIDE / buildHold。
const GCSIM_MAIN_ROOT = MONSTER_GO ? path.resolve(path.dirname(MONSTER_GO), '..', '..') : null;
const GCSIM_CHARS_ROOT = GCSIM_MAIN_ROOT ? path.join(GCSIM_MAIN_ROOT, 'internal', 'characters') : null;
const HOLD_READ_RE = /p\[\s*"hold"\s*\]|Param\[\s*"hold"\s*\]/;
const holdEvidenceByGk = new Map();   // gk -> { gk, dir, skillGo, skillGoExists, skillRead, holdLine, holdText, src, reads:[{file,line,text}] }
(function collectHoldEvidence() {
  if (!GCSIM_CHARS_ROOT || !fs.existsSync(GCSIM_CHARS_ROOT)) {
    console.warn('⚠ 找不到 gcsim 角色源码（' + (GCSIM_CHARS_ROOT || '未找到 gcsim-main') + '）：TL_HOLD 不按源码语义收窄（保守：仅保留旧合并行为）');
    return;
  }
  const dirByGk = new Map();
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else {
        const m = ent.name.match(/^zz_(.+)\.dm\.go$/);
        if (m && !dirByGk.has(m[1])) dirByGk.set(m[1], path.dirname(p));
      }
    }
  };
  walk(GCSIM_CHARS_ROOT);
  for (const [gk, dir] of dirByGk) {
    const rel = path.relative(GCSIM_CHARS_ROOT, dir).replace(/\\/g, '/');
    let skillGo = null;
    if (rel.startsWith('traveler/')) {
      const m = rel.match(/^traveler\/([^/]+)\//);
      if (m) skillGo = path.join(GCSIM_CHARS_ROOT, 'traveler', 'common', m[1], 'skill.go');
    } else {
      skillGo = path.join(dir, 'skill.go');
    }
    const ev = {
      gk, dir: rel,
      skillGo: skillGo ? path.relative(GCSIM_MAIN_ROOT, skillGo).replace(/\\/g, '/') : '',
      skillGoExists: false, skillRead: false, holdLine: 0, holdText: '', src: '', reads: [],
    };
    const files = [];
    if (rel.startsWith('traveler/')) {
      const m = rel.match(/^traveler\/([^/]+)\//);
      const cd = m ? path.join(GCSIM_CHARS_ROOT, 'traveler', 'common', m[1]) : null;
      if (cd && fs.existsSync(cd)) {
        for (const f of fs.readdirSync(cd)) if (f.endsWith('.go')) files.push({ abs: path.join(cd, f), isSkill: f === 'skill.go' });
      }
    }
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.go') && !f.startsWith('zz_')) files.push({ abs: path.join(dir, f), isSkill: f === 'skill.go' });
    for (const f of files) {
      const lines = fs.readFileSync(f.abs, 'utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const text = lines[i].trim();
        if (!text || text.startsWith('//')) continue; // 注释掉的 hold 读取不算证据
        if (!HOLD_READ_RE.test(lines[i])) continue;
        const file = path.relative(GCSIM_MAIN_ROOT, f.abs).replace(/\\/g, '/');
        ev.reads.push({ file, line: i + 1, text });
        if (f.isSkill && /p\[\s*"hold"\s*\]/.test(lines[i]) && !ev.skillRead) {
          ev.skillRead = true;
          ev.holdLine = i + 1;
          ev.holdText = text;
          ev.src = file + ':' + ev.holdLine;
        }
      }
    }
    if (skillGo && fs.existsSync(skillGo)) ev.skillGoExists = true;
    holdEvidenceByGk.set(gk, ev);
  }
})();

// ---------- 通用工具 ----------
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const readJsonIf = (p) => (fs.existsSync(p) ? readJson(p) : null);
function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows = [];
  let header = null;
  const parseLine = (s) => {
    const out = [];
    let cur = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
        else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  for (const line of lines) {
    if (!line) continue;
    const cells = parseLine(line);
    if (!header) { header = cells.map((h) => h.replace(/^\uFEFF/, '')); continue; }
    const obj = {};
    header.forEach((h, i) => { obj[h] = cells[i] === undefined ? '' : cells[i]; });
    rows.push(obj);
  }
  return rows;
}
const readCsv = (p) => parseCsv(fs.readFileSync(p, 'utf8'));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// ---------- 常量（与历史接口文档 §1 一致） ----------
const TL_ELEMENTS = ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro'];
const ELEM_INDEX = Object.fromEntries(TL_ELEMENTS.map((e, i) => [e, i]));
const EL_ZH_TO_NO = { '冰': 1, '火': 2, '水': 3, '雷': 4, '风': 5, '岩': 6, '草': 7 };
const TRAVELER_ELEM = { 1: 'cryo', 2: 'pyro', 3: 'hydro', 4: 'electro', 5: 'anemo', 6: 'geo', 7: 'dendro' };
const TRAVELER_ELEM_ZH = { 1: '冰', 2: '火', 3: '水', 4: '雷', 5: '风', 6: '岩', 7: '草' };
const FRAME_FIELDS = [
  'to_skill', 'to_burst', 'to_attack', 'to_charge', 'to_high_plunge', 'to_low_plunge',
  'to_aim', 'to_dash', 'to_jump', 'to_swap', 'to_walk', 'to_wait', 'to_delay', 'to_special_skill',
];
const TL_KINDS = ['status', 'icd', 'modifier', 'gadget', 'shield', 'construct'];
const TL_OPS = ['added', 'refreshed', 'spawned', 'overridden', 'created'];
const CATS = ['护盾', '召唤物', '岩造物', '夜魂加持', 'A', 'E', 'Q', 'T4', 'T5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', '其他'];
const SRCS = ['attack', 'skill', 'burst', 'passive', 'other'];

// ---------- 元素反应数据（v3.6 / Q92 数据层） ----------
// 数据源：gcsim-extract/data 的 v3.6 元素反应 7 项增补（总说明见 gcsim-extract/README-reaction.md；
// 产物语义见 历史数据契约）。本段只新增常量 TL_ICD / TL_RX_CONST / TL_RX_MECH /
// TL_ELEM_APP 与动作变体的可选字段 hxd，不改既有 TL_ACTIONS / TL_STATUSES / TL_CONS 语义。
// 文件缺失时各表退化为空表并打印警告（生成仍然成功，绝不写坏数据）。
const ICD_GROUPS_PATH = path.join(GCSIM, 'icd_groups.csv');
const ICD_TAGS_PATH = path.join(GCSIM, 'icd_tags.csv');
const HIT_APPLICATION_PATH = path.join(GCSIM, 'hit_application.csv');
const RX_CONST_PATH = path.join(GCSIM, 'reaction_constants.json');
const RX_MECH_PATH = path.join(GCSIM, 'reaction_mechanics.json');
const ELEM_APP_PATH = path.join(GCSIM, 'effect_elemental_application.json');
// 16 种主反应 key（顺序固定；月/星反应只在 reaction_constants 里收录，不进主集）。
const RX_MAIN_KEYS = [
  'overload', 'superconduct', 'freeze', 'shatter', 'electrocharged', 'swirl', 'crystallize', 'burning',
  'bloom', 'burgeon', 'hyperbloom', 'quicken', 'aggravate', 'spread', 'melt', 'vaporize',
];
const RX_AMPLIFY = new Set(['melt', 'vaporize']);
const RX_CATALYZE = new Set(['aggravate', 'spread', 'quicken']);
const RX_KINDS = ['amplify', 'transform', 'catalyze'];
const RX_EFFECT_TYPES = ['damage', 'buff_dmg', 'buff_crit', 'buff_em', 'buff_res_shred', 'buff_def', 'heal', 'shield',
  'energy', 'particle', 'status_apply', 'consume_aura', 'cooldown', 'stack', 'summon', 'other'];
const RX_TRIGGERS = ['on_hit', 'on_reaction', 'on_trigger', 'periodic', 'single'];
// check_timeline_data.mjs「元素反应数据」小节的断言条数（check 实算后与此对账；两处必须同步修改）。
const RX_CHECK_ASSERTIONS = 64;   // = check 的 rcheck() 实算条数 + 1（tools/check_timeline_data.mjs §5d；v0.35 附加 v035 对账走 fail 不计入）
// 反应常量的原始 JSON（TL_RX_CONST）与规则表 JSON（TL_RX_MECH 的事件索引共用），缺失时为 null。
const RX_CONST_DATA = readJsonIf(RX_CONST_PATH);
const RX_MECH_DATA = readJsonIf(RX_MECH_PATH);

/** ICD 表：由 icd_groups.csv（重置帧 + 附着/伤害序列）+ icd_tags.csv（Tag 枚举）生成。
 *  一行 = 数据里实际引用过的一个 (tag, group) 组合（去重；tag/group 用 gcsim 枚举原文）。
 *  reset/ele/dmg 是该 ICDGroup 的运行时真值；ele/dmg 是**附着/伤害倍率序列**（0/1/1.5），
 *  不是元素下标（元素编号只用于 TL_RX_CONST.order / TL_ELEM_APP.element / hxd 的调用方语义）。 */
function buildIcdTable() {
  const stat = {
    available: false,
    source: 'icd_groups.csv + icd_tags.csv',
    tags: 0,
    groups: 0,
    referencedPairs: 0,
    entries: 0,
    fromHitApplication: 0,
    fromElementalApplication: 0,
    fromReactionConstants: 0,
    skippedPairs: [],
    missingGroup: [],
    missingTag: [],
    note: 'tag/group 为 gcsim 枚举原文；reset=ICDGroupResetTimer 帧（60fps）；ele/dmg=该组附着/伤害倍率序列' +
      '（越界取末位；ICDTagNone 无 ICD）。只收录数据实际引用到的 (tag,group) 组合，按 tag/group 升序输出。',
  };
  const idx = new Map();     // `${tag}\u0000${group}` -> TL_ICD 下标
  const table = [];
  const tagRows = fs.existsSync(ICD_TAGS_PATH) ? readCsv(ICD_TAGS_PATH) : [];
  const groupRows = fs.existsSync(ICD_GROUPS_PATH) ? readCsv(ICD_GROUPS_PATH) : [];
  if (!tagRows.length || !groupRows.length) {
    console.warn('⚠ 元素反应 ICD 表数据缺失（' + ICD_TAGS_PATH + ' / ' + ICD_GROUPS_PATH + '）：TL_ICD 写为空数组');
    return { table, idx, stat };
  }
  const tagName = new Set(tagRows.map((r) => String(r.name || '')));
  const groupByName = new Map(groupRows.map((r) => [String(r.name || ''), r]));
  const pairs = new Map();   // key -> Set(引用来源)
  const addPair = (tag, group, ref) => {
    const t = String(tag || '');
    const g = String(group || '');
    if (!t || !g) return;
    const k = t + '\u0000' + g;
    if (!pairs.has(k)) pairs.set(k, new Set());
    pairs.get(k).add(ref);
  };
  // 引用来源 1：逐 hit 附着表（全量；用于与 CSV 逐条对账，含被 hm 过滤掉的 hit）
  if (fs.existsSync(HIT_APPLICATION_PATH)) {
    for (const r of readCsv(HIT_APPLICATION_PATH)) addPair(r.icd_tag, r.icd_group, 'hit');
  } else {
    stat.skippedPairs.push('hit_application.csv 缺失');
  }
  // 引用来源 2：召唤物/持续效果的元素附着表
  const effData = readJsonIf(ELEM_APP_PATH);
  for (const e of ((effData && effData.entries) || [])) addPair(e.icd_tag, e.icd_group, 'effect');
  // 引用来源 3：反应常量里各反应伤害自身的 ICD（本轮不结算反应伤害，先收录供未来使用）
  const addRxDmg = (o) => {
    if (!o || !o.damage || !o.damage.icd_tag || !o.damage.icd_group) return;
    addPair(o.damage.icd_tag.name, o.damage.icd_group.name, 'reaction');
  };
  for (const k of ['reactions', 'amplifying', 'catalyze']) {
    for (const v of Object.values((RX_CONST_DATA && RX_CONST_DATA[k]) || {})) addRxDmg(v);
  }
  for (const k of ['lunar', 'stellar']) {
    for (const v of Object.values((RX_CONST_DATA && RX_CONST_DATA[k]) || {})) addRxDmg(v);
  }
  stat.tags = tagName.size;
  stat.groups = groupByName.size;
  stat.referencedPairs = pairs.size;
  for (const k of [...pairs.keys()].sort()) {
    const sep = k.indexOf('\u0000');
    const tag = k.slice(0, sep);
    const group = k.slice(sep + 1);
    const g = groupByName.get(group);
    if (!g) { stat.missingGroup.push(tag + '|' + group); continue; }
    if (!tagName.has(tag)) { stat.missingTag.push(tag + '|' + group); continue; }
    const splitSeq = (s) => String(s || '').split(' ').filter((x) => x !== '').map((x) => Number(x));
    table.push({
      tag,
      group,
      reset: num(g.reset_frames) | 0,
      ele: splitSeq(g.ele_application_sequence),
      dmg: splitSeq(g.damage_sequence),
    });
    idx.set(k, table.length - 1);
    const refs = pairs.get(k);
    if (refs.has('hit')) stat.fromHitApplication++;
    if (refs.has('effect')) stat.fromElementalApplication++;
    if (refs.has('reaction')) stat.fromReactionConstants++;
  }
  stat.available = true;
  stat.entries = table.length;
  stat.skipped = stat.missingGroup.length + stat.missingTag.length;
  return { table, idx, stat };
}

/** gcsim 反应名（含 swirl-/crystallize-/superconduct-frozen 等别名）→ 16 主反应 key。 */
function rxBaseKeyOf(s) {
  const t = String(s || '').trim().split(' ')[0];
  if (!t) return '';
  if (t.startsWith('superconduct')) return 'superconduct';
  if (t.startsWith('swirl')) return 'swirl';
  if (t.startsWith('crystallize')) return 'crystallize';
  return t;
}
/** gcsim 事件名 → 主反应 key（只收 reacts 事件；OnEnemyDamage/OnEnemyHit 等通用事件不映射）。 */
function rxKeysOfEvent(ev) {
  const s = String(ev || '');
  if (!s.startsWith('On')) return [];
  const body = s.slice(2);
  if (/^Swirl(Anemo|Cryo|Pyro|Hydro|Electro|Geo|Dendro)$/.test(body)) return ['swirl'];
  if (/^Crystallize(Anemo|Cryo|Pyro|Hydro|Electro|Geo|Dendro)$/.test(body)) return ['crystallize'];
  const map = {
    Overload: 'overload', Superconduct: 'superconduct', ElectroCharged: 'electrocharged',
    Frozen: 'freeze', Freeze: 'freeze', Shatter: 'shatter', Burning: 'burning', Bloom: 'bloom',
    Burgeon: 'burgeon', Hyperbloom: 'hyperbloom', Quicken: 'quicken', Aggravate: 'aggravate',
    Spread: 'spread', Melt: 'melt', Vaporize: 'vaporize',
  };
  return map[body] ? [map[body]] : [];
}
/** 由 reaction_mechanics 的 trigger_events 反查每种主反应在编辑器事件系统里会出现的事件名集合。 */
function buildRxEventsIndex() {
  const byKey = new Map();
  for (const r of ((RX_MECH_DATA && RX_MECH_DATA.rows) || [])) {
    const evs = (Array.isArray(r.trigger_events) && r.trigger_events.length) ? r.trigger_events : [r.trigger_event];
    for (const ev of evs) for (const key of rxKeysOfEvent(ev)) {
      if (!byKey.has(key)) byKey.set(key, new Set());
      byKey.get(key).add(String(ev));
    }
  }
  const out = {};
  for (const key of RX_MAIN_KEYS) out[key] = [...(byKey.get(key) || [])].sort();
  return out;
}
/** 反应常量：order（元素编号 → 判定顺序，别名折叠到 16 主 key）+ reactions（16 主 key 的 kind/consume/events/…）。 */
function buildRxConst() {
  const stat = {
    available: false,
    source: 'reaction_constants.json',
    reactions: 0,
    orderElements: 0,
    eventsTotal: 0,
    reactionsWithEvents: 0,
    note: 'order 保留源码判定顺序并折叠 swirl-/crystallize-/superconduct-frozen 别名；consume=[[攻击元素, 被消耗附着元素, 倍率]…]' +
      '（0.5/1/2 来自源码）；amplify 另带 ampMult；freeze/shatter 无 consume 数组（consume=[]）。',
  };
  const table = { order: {}, reactions: {}, elementNames: TL_ELEMENTS.slice() };
  if (!RX_CONST_DATA) {
    console.warn('⚠ 反应常量数据缺失（' + RX_CONST_PATH + '）：TL_RX_CONST 写为空表');
    return { table, stat };
  }
  for (const [elName, list] of Object.entries(RX_CONST_DATA.reaction_order || {})) {
    const ei = ELEM_INDEX[String(elName).toLowerCase()];
    if (ei === undefined) continue;
    const arr = [];
    for (const s of (list || [])) {
      const base = rxBaseKeyOf(s);
      if (base && RX_MAIN_KEYS.includes(base) && !arr.includes(base)) arr.push(base);
    }
    table.order[ei] = arr;
  }
  const eventsByKey = buildRxEventsIndex();
  for (const key of RX_MAIN_KEYS) {
    const src = (RX_CONST_DATA.reactions && RX_CONST_DATA.reactions[key])
      || (RX_CONST_DATA.amplifying && RX_CONST_DATA.amplifying[key])
      || (RX_CONST_DATA.catalyze && RX_CONST_DATA.catalyze[key]) || {};
    const kind = RX_AMPLIFY.has(key) ? 'amplify' : RX_CATALYZE.has(key) ? 'catalyze' : 'transform';
    const consume = [];
    for (const c of (Array.isArray(src.consume) ? src.consume : [])) {
      if (!c || typeof c !== 'object') continue;
      // 大多数反应是单个 aura_element；绽放（bloom）用 aura_elements 数组（含 quicken/burning-fuel 等伪附着）：
      // 只保留能映射到 7 元素的项（伪附着不入 16 反应表的附着集合，避免把 0=物理 当成真实元素）。
      const auras = Array.isArray(c.aura_elements) ? c.aura_elements : [c.aura_element];
      for (const a of auras) {
        const ue = elementIndexOf(a);
        if (!(ue > 0)) continue;
        consume.push([elementIndexOf(c.attack_element), ue, num(c.factor)]);
      }
    }
    const entry = { kind, consume, events: eventsByKey[key] || [] };
    if (src.damage && Number.isFinite(Number(src.damage.coefficient))) entry.coefficient = Number(src.damage.coefficient);
    if (Number.isFinite(Number(src.gcd_frames))) entry.gcd = num(src.gcd_frames);
    if (src.consume_rule) entry.consumeRule = String(src.consume_rule);
    if (src.trigger) entry.trigger = String(src.trigger);
    if (RX_AMPLIFY.has(key) && src.amp_mult && typeof src.amp_mult === 'object') {
      entry.ampMult = Object.entries(src.amp_mult).map(([k, v]) => [k, num(v)]);
    }
    table.reactions[key] = entry;
  }
  stat.available = true;
  stat.reactions = Object.keys(table.reactions).length;
  stat.orderElements = Object.keys(table.order).length;
  stat.eventsTotal = Object.values(table.reactions).reduce((n, r) => n + r.events.length, 0);
  stat.reactionsWithEvents = Object.values(table.reactions).filter((r) => r.events.length).length;
  return { table, stat };
}

const icdBuilt = buildIcdTable();
const TL_ICD = icdBuilt.table;
const RX_ICD_IDX = icdBuilt.idx;
const icdStat = icdBuilt.stat;
const rxConstBuilt = buildRxConst();
const TL_RX_CONST = rxConstBuilt.table;
const rxConstStat = rxConstBuilt.stat;

// 「时长 ↔ 名称」容差三档（Q54 / R-N7）：
//   严格 ≤12 帧（约 0.2s，沿用 v0.11 口径；标签优先、正文次之）
//   放宽 ≤30 帧（约 0.5s）：该天赋组窗口内的效果名必须唯一（多个不同名字=歧义，不采信）
//   弱证据 ≤60 帧（约 1s）：在放宽基础上，还要求“标签与正文互相印证”或“该天赋组只有这一个带时长的效果名”；
//     并且必须有“标签”证据（v0.13 实测收紧：只凭正文名字会把不同效果贴到相近时长上，如伊安珊「夜魂加持」→「标准动作」）
// 绝对错误基准 = 所有数据的最大 CD 开始延迟（TL_ACTIONS[].cd[1] 与 TL_CONS 的 cooldowns to[][1] 取 max，
// 当前 1017 帧 ≈ 16.95s）；任何差值超过它的候选一律不得采信。基准在角色处理完后算（见 §8.7）。
const NAME_TOL = { strict: 12, relaxed: 30, weak: 60 };
const NAME_TIERS = ['strict', 'relaxed', 'weak'];
const NAME_TIER_ZH = { strict: '严格', relaxed: '放宽', weak: '弱证据', near: '近邻容差', far: '远差值（精确匹配）' };
let MAX_CD_START_DELAY = 0;          // 绝对错误基准（帧）
let MAX_CD_START_DELAY_WHERE = '';   // 基准来源（诊断用）
// Q54 复核表生成物（写到 tools/review_tables/；默认生成，--no-review 跳过）
const REVIEW_MD_PATH = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果名复核表.md');
const REVIEW_CSV_PATH = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果名复核表.csv');
const NO_REVIEW = process.argv.slice(2).includes('--no-review');
// v0.18 用户复核确认覆盖表（tools/timeline_name_overrides.json）：
// 用户已人工确认的效果名/分类，以及新增数据里需要保留“待复核”标记的状态键。
// 键 = (gk, raw status_key)；命中后在构建期覆盖 cat/name，并在复核表写「用户复核确认」/「新增数据待复核」结论。
// 只覆盖显示口径，**不改动**时长/分类统计之外的数据；规则输出与用户口径不一致的条目会记入重叠清单，报告里说明。
const OVERRIDE_PATH = path.join(ROOT, 'tools', 'timeline_name_overrides.json');
const NAME_OVERRIDES = (() => {
  const raw = readJsonIf(OVERRIDE_PATH);
  const map = new Map();
  if (!raw || !Array.isArray(raw.entries)) return map;
  for (const e of raw.entries) {
    if (!e || !e.gk || !e.raw) continue;
    if (e.status !== 'confirmed' && e.status !== 'pending') continue;
    // 条目未写 confirmedAt 时用覆盖表顶层的确认日期（保证复核表“用户复核确认（日期）”可追溯）
    if (!e.confirmedAt && raw.confirmedAt) e.confirmedAt = raw.confirmedAt;
    map.set(String(e.gk) + '\u0000' + String(e.raw), e);
  }
  return map;
})();
// v0.21 收尾（用户 2026-12-11 最终决定）：otherEntries = 用户明确确认「转其他、不显示」的状态键。
// entries 覆盖后结论是「✅（用户复核确认）」并在增益轴显示；otherEntries 覆盖后分类固定「其他」、
// 结论「⬛转其他（不显示）」（引擎照常施加、增益轴不显示，offAxis 同规则1/5 口径），
// 名称保留在复核表里便于排查 BUG（计入 convertedOther，不参与名称/分类的“已确认”显示口径）。
const NAME_OTHER_OVERRIDES = (() => {
  const raw = readJsonIf(OVERRIDE_PATH);
  const map = new Map();
  if (!raw || !Array.isArray(raw.otherEntries)) return map;
  for (const e of raw.otherEntries) {
    if (!e || !e.gk || !e.raw) continue;
    if (!e.confirmedAt && raw.confirmedAt) e.confirmedAt = raw.confirmedAt;
    map.set(String(e.gk) + '\u0000' + String(e.raw), e);
  }
  return map;
})();

// ---------- v0.20 / Q74：延迟效果白名单（ef 第 7 元素 late=1） ----------
// 依据 已归档的历史施工文档：`start_delay > animation_length` 的 effect 里，只有“由本动作自己排的
// gcsim 世界级延迟任务”（QueueCharTask / Tasks.Add / 命中回调在动画结束后 AddStatus，例：伊涅芙 E 的薇尔琪塔
// 68>al32、旅行者雷 E 的丰穰勾玉 107>al57）才应该在动作结束后仍生效；其余同构行是“别的动作/场地 tick 落在本次
// 探针窗口”的并发观察伪影，保持 D18 取消口径。数据层无法自动区分（字段同构），所以用人工核对 gcsim 源码的
// 确定性白名单（键 = gk|action|normal_index|raw status key）标记；名单条目带 rows/starts 供构建期对账，
// 数据再生成后若行数/start 漂移会报警。新增同类问题时的维护流程见历史设计文档 Q74 / 历史接口文档 §1。
const LATE_PATH = path.join(ROOT, 'tools', 'timeline_late_effects.json');
const LATE_ALLOW = (() => {
  const raw = readJsonIf(LATE_PATH);
  const map = new Map();
  if (!raw || !Array.isArray(raw.entries)) {
    console.warn('⚠ 延迟效果白名单缺失或结构不合法（' + LATE_PATH + '）：本次不标记任何 late=1');
    return { map, raw: null };
  }
  for (const e of raw.entries) {
    if (!e || !e.gk || !e.action || !e.key) continue;
    map.set(lateKeyOf(e.gk, e.action, Number(e.ni) | 0, e.key), e);
  }
  return { map, raw };
})();
function lateKeyOf(gk, action, ni, rawKey) {
  return String(gk) + '\u0000' + String(action) + '\u0000' + (Number(ni) | 0) + '\u0000' + String(rawKey);
}


// ---------- v0.14 Q56①：状态键 ↔ 英文效果名匹配 ----------
// 用途：严格档同组歧义（同一天赋组内多个名字时长相同）时，用英文标签名与状态键匹配消歧，
// 并用于“双 E/Q 词条按词条挂载判分类”（如 ineffa 的 birgitta ↔ Birgitta）。
// 评分是一个确定性启发式，取以下各项最大值（0..1）；阈值集中在这里，便于人工复核调整。
const KEY_EN = {
  MIN_SCORE: 0.55,    // 采信英文匹配的最低分；低于此分视为“不匹配”
  MARGIN: 0.12,       // “唯一且明显更高分”：与次优“不同名字”候选的最小分差
  EXACT: 0.95,        // 视为精确匹配：差值 > 弱证据窗口时只允许精确匹配的候选（仍标 🟡 供复核）
  TOKEN_MIN: 4,       // token 互相包含/相等的最短 token 长度（过短的 token 易误配）
  MIN_KEY_LEN: 3,     // 状态键有效字母数下限（数字型/无字母键如 neuvillette::2 / 钟离 25 直接跳过）
  CONTAIN: 0.92,      // 归一化后一方完整包含另一方（长度 ≥4）
  TOKEN_EQ: 0.90,     // token 完全相等
  TOKEN_AFFIX: 0.80,  // token 前缀/后缀匹配（较长 token）
  TOKEN_PART: 0.74,   // token 互相包含（较长 token）
  LCS_WEIGHT: 0.75,   // × 最长公共子串 / 较短串长度
  DICE_WEIGHT: 0.80,  // × 字符 bigram Dice 系数
};
/** 归一化：小写、非字母数字→空格、去首尾（用于英文名/状态键比对） */
function keyEnNorm(raw) {
  return String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
/** 去掉 `<gk>::` 前缀（跨角色共用 raw key 在 TL_STATUS_KEYS 里会加前缀；匹配用原始 key） */
function keyEnKeyOf(rawKey) {
  return String(rawKey || '').replace(/^.*::/, '');
}
function keyEnTokens(rawKey) {
  return keyEnKeyOf(rawKey).toLowerCase().split(/[^a-z0-9]+/).filter((t) => /[a-z]/.test(t) && t.length >= 2);
}
function enNameTokens(enName) {
  return keyEnNorm(enName).split(' ').filter((t) => /[a-z]/.test(t) && t.length >= 2 && t !== 's');
}
function longestCommonSubstr(a, b) {
  if (!a || !b) return 0;
  let prev = new Array(b.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) best = cur[j]; }
    }
    prev = cur;
  }
  return best;
}
function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const ga = grams(a), gb = grams(b);
  let inter = 0, total = 0;
  for (const [g, n] of ga) { total += n; inter += Math.min(n, gb.get(g) || 0); }
  for (const [, n] of gb) total += n;
  return total ? (2 * inter) / total : 0;
}
/** 状态键与英文效果名的匹配分（0..1）；数字型/无字母键返回 0（跳过）。
 *  例：`soukaikanka` ↔ `Takimeguri Kanka`（token 后缀 kanka 0.80）、
 *      `lauma-pale-hymn-moonsong` ↔ `Moon Song`（包含 0.92）、`birgitta` ↔ `Birgitta`（完全相等 1.0）、
 *      `ineffa-a4` ↔ `Birgitta`（无公共 token/包含，得分 < MIN_SCORE，不匹配）。 */
function keyEnScore(rawKey, enName) {
  const key = keyEnNorm(keyEnKeyOf(rawKey));
  const name = keyEnNorm(enName);
  if (!key || !name) return 0;
  const keyJoined = key.replace(/ /g, '');
  const nameJoined = name.replace(/ /g, '');
  if (!keyJoined || !nameJoined) return 0;
  if (keyJoined === nameJoined) return 1;
  if (keyJoined.replace(/[0-9]/g, '').length < KEY_EN.MIN_KEY_LEN) return 0;   // 数字型/过短键跳过
  let best = 0;
  const contains = (a, b) => a.includes(b) && b.length >= 4;
  if (contains(keyJoined, nameJoined) || contains(nameJoined, keyJoined)) best = Math.max(best, KEY_EN.CONTAIN);
  for (const k of keyEnTokens(rawKey)) {
    for (const n of enNameTokens(enName)) {
      if (k === n && n.length >= KEY_EN.TOKEN_MIN) best = Math.max(best, KEY_EN.TOKEN_EQ);
      else if (n.length >= 5 && (k.endsWith(n) || k.startsWith(n))) best = Math.max(best, KEY_EN.TOKEN_AFFIX);
      else if (k.length >= 5 && (n.endsWith(k) || n.startsWith(k))) best = Math.max(best, KEY_EN.TOKEN_AFFIX);
      else if (Math.min(k.length, n.length) >= KEY_EN.TOKEN_MIN && (k.includes(n) || n.includes(k))) best = Math.max(best, KEY_EN.TOKEN_PART);
    }
  }
  const lcs = longestCommonSubstr(keyJoined, nameJoined);
  best = Math.max(best, KEY_EN.LCS_WEIGHT * (lcs / Math.max(1, Math.min(keyJoined.length, nameJoined.length))));
  best = Math.max(best, KEY_EN.DICE_WEIGHT * bigramDice(keyJoined, nameJoined));
  return Math.round(best * 1000) / 1000;
}

// ---------- 1. 编辑器角色表 ----------
if (!fs.existsSync(AVATAR_PATH)) {
  console.error('✗ 找不到 ' + AVATAR_PATH + '，保留现有产物并退出（退出码 2）');
  process.exit(2);
}
const AVATARS = vm.runInContext(fs.readFileSync(AVATAR_PATH, 'utf8') + '\n;AVATARS', vm.createContext({}));
const editorChars = AVATARS.filter((a) => !a.virtual).map((a) => ({ name: a.name, element: a.element }));
const editorNames = new Set(editorChars.map((c) => c.name));

// ---------- 2. 读 gcsim-extract ----------
const names = readCsv(path.join(GCSIM, 'names.csv'));
const nameByKey = new Map(names.map((n) => [n.key, n]));
const isTravelerKey = (k) => /^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/.test(k);
const normalGcsim = names.filter((n) => !isTravelerKey(n.key));
const gcsimByZh = new Map(normalGcsim.map((n) => [n.name_zh, n]));

// 万一中文名对不上时的别名（实际数据大多能直接对上）
const MANUAL_ALIAS = {
  '桑多涅': 'sandrone', '杜林': 'durin', '尼可': 'nicole', '爱诺': 'aino', '哥伦比娅': 'columbina',
  '法尔伽': 'varka', '兹白': 'zibai', '菈乌玛': 'lauma', '菲林斯': 'flins', '奥黛塔': 'odette',
  '阿罗夏': 'alyosha', '雅珂达': 'jahoda', '布伦妮': 'prune', '叶洛亚': 'illuga', '伊涅芙': 'ineffa',
  '瓦雷莎': 'varesa', '恰斯卡': 'chasca', '基尼奇': 'kinich',
};
const editorToGk = new Map();
for (const ec of editorChars) {
  if (ec.name === '旅行者') continue;
  let hit = gcsimByZh.get(ec.name) || null;
  if (!hit && MANUAL_ALIAS[ec.name]) hit = nameByKey.get(MANUAL_ALIAS[ec.name]) || null;
  if (hit) editorToGk.set(ec.name, hit.key);
}
const noTimeline = editorChars.filter((c) => c.name !== '旅行者' && !editorToGk.has(c.name)).map((c) => c.name);
const gcsimOnly = normalGcsim.filter((n) => !editorNames.has(n.name_zh)).map((n) => n.name_zh + '(' + n.key + ')');

const csvActions = readCsv(path.join(GCSIM, 'actions.csv'));
const csvByChar = new Map();
for (const r of csvActions) {
  if (!csvByChar.has(r.character)) csvByChar.set(r.character, []);
  csvByChar.get(r.character).push(r);
}
const particlesCsv = readCsv(path.join(GCSIM, 'particles.csv'));
const statusesCsv = readCsv(path.join(GCSIM, 'statuses.csv'));
const constellationsJson = readJsonIf(path.join(GCSIM, 'constellations.json')) || {};

const statusKeyOwners = new Map();
const statusRowsByChar = new Map();
for (const r of statusesCsv) {
  if (!statusKeyOwners.has(r.status_key)) statusKeyOwners.set(r.status_key, new Set());
  statusKeyOwners.get(r.status_key).add(r.character);
  if (!statusRowsByChar.has(r.character)) statusRowsByChar.set(r.character, []);
  statusRowsByChar.get(r.character).push(r);
}
// v0.14：每个 (角色, raw status_key) 实际出现在哪些动作族（用于“双 E/Q 词条按词条挂载判分类”与复核表“出现动作”列）
const FAMILY_LETTER = { attack: 'A', skill: 'E', burst: 'Q', other: '其他' };
const statusFamiliesByGk = new Map();   // gk -> Map(rawKey -> Set(family))
for (const r of statusesCsv) {
  if (!r.status_key) continue;
  if (!statusFamiliesByGk.has(r.character)) statusFamiliesByGk.set(r.character, new Map());
  const byKey = statusFamiliesByGk.get(r.character);
  if (!byKey.has(r.status_key)) byKey.set(r.status_key, new Set());
  byKey.get(r.status_key).add(familyOfAction(r.source_action));
}

// ---------- 2.5 v3.4 / Q81 第三轮：effect_owners.csv（每条 action-effect 行的源码归属）→ 自动 late 规则 ----------
// v0.21 白名单只有人工核对的 41 条目 / 409 行；v3.4 起 gcsim-extract 提供 effect_owners.csv：
// 每行带 relation（world=本动作自己排的世界级任务/命中回调；artifact=别的动作/场地/召唤物的并发观察；
// conditional=能添加但需要别的动作施加的前置状态）与 delayed（start_delay > animation_length）。
// 用户口径（v0.22）：把 relation=world 的 delayed 行**行级**纳入 late=1（含此前因「其他/offAxis」被 world-skip 的行——
// 引擎照常施加、offAxis 只是不画）；conditional 行在能表达前置条件时标 late 并附 efp 前提；artifact 不标。
// 人工名单 timeline_late_effects.json 继续作为 override（含 effect_owners 覆盖不到的行）：
// 人工命中的行无论 relation 一律保留 late（以人工核对为准，差异在 TL_META.stats.late.overrideConflicts 里列出）。
const OWNERS_PATH = path.join(GCSIM, 'effect_owners.csv');
const OWNERS = (() => {
  const stat = {
    rows: 0, byRelation: { world: 0, artifact: 0, conditional: 0 },
    delayed: 0, delayedByRelation: { world: 0, artifact: 0, conditional: 0 },
    autoRows: 0, autoKeys: 0, autoChars: new Set(), autoVariants: new Set(), autoStarts: 0,
    condRows: 0, condKeys: 0, condChars: new Set(),
    auto: new Map(),        // lateKey -> { rows, starts:Set, raw, action }
    cond: new Map(),        // lateKey -> { rows, starts:Set, requires:Set }
    delayedStartRel: new Map(),   // lateKey -> Map(start -> Set(relation))
    delayedStartKind: new Map(),  // lateKey -> Map(start -> Set(kind))
  };
  if (!fs.existsSync(OWNERS_PATH)) {
    console.warn('⚠ effect_owners.csv 缺失（' + OWNERS_PATH + '）：v3.4 自动 late 规则不可用，只保留人工名单');
    return stat;
  }
  const rows = readCsv(OWNERS_PATH);
  for (const r of rows) {
    const gk = String(r.character || '');
    const action = String(r.action || '');
    const raw = String(r.raw_key || '');
    if (!gk || !action || !raw) continue;
    // v0.26 / Q109：规则驱动剔除的 effect 行不计入 late 自动规则统计（与 check 的 ownersRule 同口径；
    // 否则该行在数据 ef 被剔除后会变成“auto 命中不到”的假漂移）。
    if (ruleDrivenEfOmitOf(gk, raw)) { stat.ruleDrivenOmit = (stat.ruleDrivenOmit || 0) + 1; continue; }
    const ni = Number(r.normal_index) | 0;
    const lk = lateKeyOf(gk, action, ni, raw);
    const rel = String(r.relation || '');
    const delayed = String(r.delayed || '') === '1';
    const kind = String(r.kind || '');
    stat.rows++;
    if (stat.byRelation[rel] !== undefined) stat.byRelation[rel]++;
    if (!delayed) continue;
    stat.delayed++;
    if (stat.delayedByRelation[rel] !== undefined) stat.delayedByRelation[rel]++;
    const start = Number(r.start_delay) | 0;
    if (!stat.delayedStartRel.has(lk)) stat.delayedStartRel.set(lk, new Map());
    const byStart = stat.delayedStartRel.get(lk);
    if (!byStart.has(start)) byStart.set(start, new Set());
    byStart.get(start).add(rel);
    if (!stat.delayedStartKind.has(lk)) stat.delayedStartKind.set(lk, new Map());
    const kindByStart = stat.delayedStartKind.get(lk);
    if (!kindByStart.has(start)) kindByStart.set(start, new Set());
    kindByStart.get(start).add(kind);
    // 行级候选：delayed && relation=world && kind!=icd（与 effect_owners.late_candidate 列完全同口径）
    if (rel === 'world' && kind !== 'icd') {
      stat.autoRows++;
      if (!stat.auto.has(lk)) stat.auto.set(lk, { rows: 0, starts: new Set(), raw, action, chars: new Set(), variants: new Set() });
      const a = stat.auto.get(lk);
      a.rows++;
      a.starts.add(start);
      a.chars.add(gk);
      a.variants.add(gk + '|' + action + '|' + ni);
      stat.autoChars.add(gk);
      stat.autoVariants.add(gk + '|' + action + '|' + ni);
    } else if (rel === 'conditional' && kind !== 'icd') {
      stat.condRows++;
      if (!stat.cond.has(lk)) stat.cond.set(lk, { rows: 0, starts: new Set(), requires: new Set() });
      const c = stat.cond.get(lk);
      c.rows++;
      c.starts.add(start);
      c.chars = c.chars || new Set();
      c.chars.add(gk);
      // preconditions 文本形如 "requires alyosha-hunters-mark" → 提取需要的前置状态原始键
      for (const m of String(r.preconditions || '').matchAll(/requires\s+([A-Za-z0-9_\-:'. ]+)/g)) {
        c.requires.add(m[1].trim());
      }
    }
  }
  stat.autoKeys = stat.auto.size;
  for (const a of stat.auto.values()) stat.autoStarts += a.starts.size;
  stat.condKeys = stat.cond.size;
  for (const c of stat.cond.values()) for (const k of (c.chars || [])) stat.condChars.add(k);
  // v0.23 / §7：原始行保留给 efp 行级前提索引（fxRowPre / buildEffectRowPre 复用这次读取，避免读两遍 CSV）
  stat.csvRows = rows;
  return stat;
})();

// ---------- 2.6 v3.4 / Q80 数据化：effect_conditions.json（每 (角色, 原始状态键) 的施加前提与提前结束条件） ----------
// 供任务 C：TL_STATUS_RULE_DATA（状态实际时长/结束条件规则，替代 core 手写 TL_STATUS_RULES）与 efp（效果施加前提）。
// 数据来源：gcsim-extract/data/effect_conditions.json（486 键；见 gcsim-extract/EFFECT-METADATA.md §2.2/§4）。
const EFFECT_CONDITIONS_PATH = path.join(GCSIM, 'effect_conditions.json');
const EFFECT_CONDITIONS = (() => {
  const raw = readJsonIf(EFFECT_CONDITIONS_PATH);
  if (!raw || typeof raw !== 'object') {
    console.warn('⚠ effect_conditions.json 缺失（' + EFFECT_CONDITIONS_PATH + '）：TL_STATUS_RULE_DATA/efp 只保留人工值');
    return {};
  }
  return raw;
})();
// effect_conditions 的 cons_max_frames / cons_max_frames_by_hold 只给数值、不给命座等级；等级来自人工核对表
// （来源：gcsim-extract/EFFECT-METADATA.md §4.1 表 + 历史设计文档 Q80 / 已归档的历史施工文档）：
const CONS_MAX_LEVEL = {
  'mavuika\u0000nightsoul-blessing': 1,        // 玛薇卡 C1 夜魂上限 120 → 1440（cons.go:17-25）
  'xilonen\u0000nightsoul-blessing': 1,        // 希诺宁 C1 → 783（cons.go:41-53）
  'dahlia\u0000Radiant Psalter (Shield)': 4,   // 塔利雅 C4 +3s → 900（cons.go:45-52）
  'sigewinne\u0000sigewinne-skill': 1,         // 希格雯 C1 弹跳 8 次 → 784/815/839（cons.go）
};
// efp 统计（在 buildAllConstellations 内联生成命座 efp 时也会写入，故提前声明）
const efpStat = { variants: 0, entries: 0, keys: new Set(), consVariants: 0, consEntries: 0, deferred: [] };
// efp 修正（Lead 2026-12-11 对照 已归档的历史施工文档 §2）：
//   · cyno-a1 的 requires 文本与源码不一致（revelationOnSkill 默认参数即可排 a1@265）→ 整条删除。
// v0.23 / 规格 §7（D7）：yanfei-seal 的 Q 前提是**行级**的——只有 Q 续印 hook（burst.go:109）产生的行需要
// yanfei-q；Q 初始命中（burst.go:56）与 attack.go:60 / skill.go:44 的合法施加行不需要 Q。旧的 key 级
// EFP_ACTION_ONLY（只允许 burst 变体）导致 burst 16/16 全门控（含 start=24 的过度门控）+ attack/skill
// 18 行真缺口 → 改为 effect_owners.csv `preconditions_json` 的行级 join（见 8.5b 的 fxRowPre），
// EFP_ACTION_ONLY 已清空（保留常量以便将来出现真正 key 级特例时再填）。
const EFP_ACTION_ONLY = {};
// v0.23 / §7：efp 行级前提白名单（首期只 yanfei-seal；cyno-a1 继续由 EFP_BLOCKED 整条拦截，D7 未做）。
// 白名单内的 raw key **以行级表为准**：命中不到行级前提 = 不门控，不再回退 key 级 efpPreFor，
// 否则 charge/plunge 的 artifact 行会被 key 级前提误门控（effect_conditions 里 yanfei-seal 本身就有 yanfei-q 前提）。
const EFFECT_ROW_PRE_KEYS = new Set(['yanfei-seal']);
const EFP_BLOCKED = new Set(['cyno-a1']);

// ---------- 3. 读 genshin-db ----------
const dbNamemap = readJson(path.join(DB, 'index', 'ChineseSimplified', 'characters.json')).namemap;
const dbByZh = new Map(Object.entries(dbNamemap).map(([k, v]) => [v, k]));
const statsAll = readJson(path.join(DB, 'stats', 'talents.json'));

// ---------- 3.1 状态中文名候选：genshin-db 的天赋标签 + 天赋正文（确定性提取） ----------
// 历史设计文档 §5.6.1：效果名只能来自 genshin-db 文本，且必须与状态的持续时间对得上（容差 ≤12 帧）；
// 拿不准（同一时长对应多个不同名字）就不取名、回退到天赋名，绝不编造。
// 候选只从“标签里的持续时间 + 名字”和“正文里同一段落内的名字与持续时间”两类确定性证据里取。
const TALENT_KEYS = ['combat1', 'combat2', 'combat3', 'passive1', 'passive2'];
const TALENT_CAT = { combat1: 'A', combat2: 'E', combat3: 'Q', passive1: 'T4', passive2: 'T5' };
// 通用词/描述性短语不能当效果名（命中规则 4：找不到效果名就回退天赋名）
const GENERIC_STATUS_NAMES = new Set([
  '护盾', '屏障', '领域', '持续', '持续时间', '伤害', '治疗', '护盾量', '护盾值', '领域伤害', '状态', '效果', '基础',
  '持续伤害', '持续治疗量', '攻击力', '攻击力加成', '水', '印记', '刻印', '结界', '造物', '召唤物', '持续效果', '附魔',
  '最大', '最长', '力量', '三级', '喷火', '风元', '血偿', '收招', '后续', '结束', '期间', '普通攻击',
  // v0.18：正文“获得如下效果：”里的指代词不是效果名（颜色标记也会包住它）
  '如下', '以下', '下列', '上述', '上面',
]);
const GENERIC_STATUS_RE = /^(该|此|上述|本次|其|这|每|对|使|并|将|和|与|被|当|若|如果|所|出|进入|处于|获得|赋予|施加|形成|召唤|展开|创造|产生|制作|架设|唤出|所有|队伍|角色|附近|当前|场上)/;
const BAD_NAME_SUBSTR = /(元素|伤害|抗性|加成|治疗量|吸收量|护盾量|生命值|攻击力|防御力|元素能量|持续时间|冷却时间|触发|几率|上限|比例|层数|每秒|每点|精通|能量|附魔$|产生|造成|获得|提高|提升|降低|增加|恢复|提供|给予|赋予|所有|队伍|角色|附近|当前|场上|敌人|目标|消耗|附着|叠加|刷新|免疫|抵挡|吸收|施放|释放|进行|力量|风元|刃|剑|枪|弓|箭|法器|法杖|长枪|大剑|伤害|的$)/;
// 统一的“效果名”清洗：去掉引号/星号/句读，过滤通用词与描述性短语，限制 2–12 字、纯中文。
// 带斜杠的（如标签“点按/长按持续时间”清洗出的“点按/长按”）是把操作说明当名字了，不是效果名，直接拒绝。
function cleanEffectName(raw) {
  let n = String(raw === null || raw === undefined ? '' : raw)
    .replace(/^[「『*·\s]+/, '').replace(/[」』*\s]+$/, '').replace(/[，,。；;、:：]+$/, '')
    .replace(/[·・\-—_]+$/, '').trim();
  if (n.length < 2 || n.length > 12) return '';
  if (/[\/\\]/.test(n)) return '';
  if (GENERIC_STATUS_NAMES.has(n)) return '';
  if (GENERIC_STATUS_RE.test(n) || BAD_NAME_SUBSTR.test(n)) return '';
  if (/[0-9%]/.test(n)) return '';
  return n;
}
function stripNameSuffix(n) {
  return String(n).replace(/(状态|效果|印记|刻印)$/, '').trim();
}
/** 标签名（"护盾持续时间"/"奥兹存在时间"/"「临事场域」持续时间"…）→ 效果名；纯“持续时间”返回 '' */
function cleanLabelName(label) {
  let s = String(label || '').replace(/\|.*$/, '').trim();
  s = s.replace(/[：:]\s*$/, '').trim();
  s = s.replace(/(?:最大|基础|最长)?(?:持续|存在)?时间$/, '').trim();
  s = s.replace(/[：:]?\s*(?:持续|存在)时间.*$/, '').trim();
  s = s.replace(/^[「『]\s*/, '').replace(/\s*[」』]$/, '').trim();
  // 标签里的“月之领域/白焰之龙/伊兹帕帕/无郤气护盾”都是完整效果名，不能把 领域/护盾/模式 当后缀砍掉；
  // 只去掉“状态/效果/印记”这类泛化后缀（如“夜巡状态持续时间”→ 夜巡）。
  return cleanEffectName(stripNameSuffix(s));
}
/** 英文标签名（"Takimeguri Kanka Duration"/"Birgitta Duration"/"元素抗性降低"…）→ 英文效果名；纯 "Duration" 返回 ''
 *  v0.14 / Q56①：genshin-db 的 CN/EN 天赋 `attributes.labels` 数组按索引一一对应，
 *  同一 label 索引用英文标签名去掉 “Duration/Time” 后缀，得到该候选的英文对照名。 */
function cleanEnLabelName(label) {
  let s = String(label || '').replace(/\|.*$/, '').trim();
  s = s.replace(/[：:]\s*$/, '').trim();
  s = s.replace(/\s*(?:Duration|Time)$/i, '').trim();
  s = s.replace(/^["'「『]\s*/, '').replace(/\s*["'」』]$/, '').trim();
  if (!s || /^(duration|time)$/i.test(s)) return '';
  return s;
}
function enLabelAt(talEn, tk, li) {
  const en = talEn && talEn[tk];
  const labels = (en && en.attributes && en.attributes.labels) || [];
  const lab = labels[li];
  return lab === undefined ? '' : cleanEnLabelName(lab);
}
/** 只认“XX持续时间 / XX存在时间 / 持续时间”这类标签；冷却时间走 CD 轴，不参与增益轴命名。
 *  v0.14：同时记录 label 索引 li 与英文对照名 enName（英文文件缺失/索引不匹配时为空，安全降级）。 */
function durationLabelCands(tal, stat, talEn, tk) {
  const out = [];
  if (!tal) return out;
  const labels = (tal.attributes && tal.attributes.labels) || [];
  for (let li = 0; li < labels.length; li++) {
    const lab = labels[li];
    const nm = String(lab).split('|')[0].trim();
    if (!nm || /冷却/.test(nm)) continue;
    if (!/(?:持续|存在)时间$/.test(nm)) continue;
    const mm = String(lab).match(/\{param(\d+):/);
    if (!mm) continue;
    const arr = stat && stat['param' + Number(mm[1])];
    const val = Array.isArray(arr) ? arr[9] : undefined; // 天赋 10 级
    if (typeof val !== 'number' || !(val > 0)) continue;
    out.push({ frame: Math.round(val * 60), name: cleanLabelName(nm), via: 'label', li, enName: enLabelAt(talEn, tk, li) });
  }
  return out;
}
function durationOccurrences(text) {
  const out = [];
  const res = [
    /持续(?:时间)?(?:为|约)?\s*(?:至多|最多)?\s*([0-9]+(?:\.[0-9]+)?)\s*秒/g,
    /接下来的\s*([0-9]+(?:\.[0-9]+)?)\s*秒内/g,
  ];
  for (const re of res) {
    let m;
    while ((m = re.exec(text)) !== null) out.push({ frame: Math.round(Number(m[1]) * 60), index: m.index, end: m.index + m[0].length });
  }
  return out.sort((a, b) => a.index - b.index);
}
// 后缀本身是名字的一部分时保留（潜猎模式 / 月之领域 / 护盾结界…）；只把“状态/效果”当泛化后缀去掉
const KEEP_NAME_SUFFIX = /^(模式|领域|护盾|结界|姿态|印记|刻印|礼赞|赐福)$/;
// 正文里的“效果名”候选（都要求有“状态/效果/模式/领域/…”后缀，或出现在“持续N秒…的「X」”里）：
//   A. 进入/获得/处于/赋予/施加/形成/召唤/… + [数量] + [持续N秒的] + 「名字」+ 状态/效果/…
//   B. 名字 + 状态/效果/… + (至多)持续N秒
//   C. 持续N秒…的「名字」
const DESC_NAME_PATTERNS = [
  { re: /(?:进入|处于|获得|赋予|施加|形成|召唤|展开|创造|产生|制造|制作|架设|唤出|激活|汲取|引发)(?:出|来)?(?:[0-9一二三四五六七八九十]+(?:枚|个|名|道|位|层))?(?:持续[0-9.]+秒的)?「?([\u4e00-\u9fff·]{2,12})」?(状态|效果|模式|领域|护盾|结界|姿态|印记|刻印|礼赞|赐福)/g, group: 1, suffixGroup: 2 },
  { re: /([\u4e00-\u9fff·]{2,10})(状态|效果|模式|领域|护盾|结界|姿态)(?:至多|最多)?持续/g, group: 1, suffixGroup: 2 },
  { re: /持续(?:时间)?(?:为|约)?\s*[0-9]+(?:\.[0-9]+)?\s*秒[^。\n]{0,24}?的「([^」]{2,20})」/g, group: 1, suffixGroup: 0 },
];
function descNameCands(text) {
  const out = [];
  const seenPos = new Set();
  for (const p of DESC_NAME_PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(text)) !== null) {
      const raw = m[p.group] || '';
      let name = cleanEffectName(raw);
      if (!name) continue;
      const suffix = p.suffixGroup ? String(m[p.suffixGroup] || '') : '';
      if (suffix && KEEP_NAME_SUFFIX.test(suffix)) name = cleanEffectName(name + suffix);
      if (!name) continue;
      const at = m.index + m[0].indexOf(raw);
      const key = at + '|' + name;
      if (seenPos.has(key)) continue;
      seenPos.add(key);
      out.push({ name, index: at });
    }
  }
  return out;
}
/** 同一段落内按“字符距离最近（≤40 字）”把效果名与持续时间配对；有并列歧义就不配对 */
function descDurationNameCands(tal) {
  const out = [];
  if (!tal) return out;
  for (const para of descTextOf(tal).split(/\n+/)) {
    const p = para.trim();
    if (!p) continue;
    const durs = durationOccurrences(p);
    if (!durs.length) continue;
    const names = descNameCands(p);
    if (!names.length) continue;
    for (const d of durs) {
      let best = null, bestDist = Infinity, tie = false;
      for (const nm of names) {
        const dist = nm.index <= d.index ? d.index - nm.index : nm.index - d.end;
        if (dist > 40) continue;
        if (dist < bestDist - 1e-9) { best = nm; bestDist = dist; tie = false; }
        else if (Math.abs(dist - bestDist) < 1e-9 && best && nm.name !== best.name) tie = true;
      }
      if (!best || tie) continue;
      out.push({ frame: d.frame, name: best.name, via: 'desc' });
    }
  }
  return out;
}
// 护盾 / 召唤物 / 岩造物：类别专用命名（形成玉璋护盾、展开安眠帷幕护盾、产生源水之滴、召唤寒病鬼差…）
function kindNameCands(tal, kind) {
  const out = [];
  if (!tal) return out;
  const text = descTextOf(tal);
  const KV = '(?:形成|展开|唤出|创造|生成|构造|凝聚|制作|召唤|产生|架设|制造)';
  const pats = [];
  if (kind === 'shield') pats.push(new RegExp(KV + '(?:出|来)?(?:护体的|一个|一层)?(?:「([^」]{2,20})」|([\\u4e00-\\u9fff·]{2,14}))护盾', 'g'));
  else if (kind === 'construct') pats.push(new RegExp(KV + '(?:出|来)?(?:一个|一根)?(?:「([^」]{2,20})」|([\\u4e00-\\u9fff·]{2,14}))(?:岩脊|岩造物|造物|璇玑屏|岩柱|阳华|图腾)', 'g'));
  else pats.push(new RegExp(KV + '(?:出|来)?(?:[0-9一二三四五六七八九十]+(?:枚|个|名|道|位|顶|只|座|条|柄|台|朵|面|张|件|块|片))?(?:持续[0-9.]+秒的)?(?:「([^」]{2,20})」|([\\u4e00-\\u9fff·]{2,14}))', 'g'));
  for (const re of pats) {
    for (const m of text.matchAll(re)) {
      let n = cleanEffectName(m[1] || m[2] || '');   // 先在完整串上过滤（例如“风元素的力量”会被“元素”拦住）
      if (!n) continue;
      const idx = n.lastIndexOf('的');
      if (idx >= 0 && n.length - idx - 1 >= 2) n = cleanEffectName(n.slice(idx + 1));
      n = String(n).replace(/(?:来)?帮忙$|来$|一起$|同行$/, '');
      if (kind === 'gadget' && n.length > 3) n = cleanEffectName(n.replace(/[时后]$/, ''));
      if (!n) continue;
      if (kind === 'shield') n = n + '护盾';
      out.push({ name: n, via: 'kind' });
    }
  }
  return out;
}
/** 旧版“时长证据”：只要天赋文本里出现“持续N秒”或**持续时间类标签**就登记（名字留空）。
 *  作用：保持“该天赋组里确实有这个时长”的判定口径与旧版一致，避免命名改进顺手改了类别/回退顺序。
 *  v0.14：label 来源的候选同时记录 li / enName；正文里的“持续N秒”没有 li（用于区分“通用持续时间”证据来源）。
 *  v0.18：标签只认“持续时间 / 存在时间 / 最大持续时间”（排除“持续伤害 / 持续攻击伤害”这类
 *  伤害倍率标签——它们的 {param} 是伤害百分比，按“时长”登记会造出 10 帧之类的假时长，
 *  污染规则5 的“天赋最短明确时长”与 Q54 证据）。与 durationLabelCands 的口径保持一致。 */
function legacyDurationCands(tal, stat, talEn, tk) {
  const out = [];
  if (!tal) return out;
  const labels = (tal.attributes && tal.attributes.labels) || [];
  for (let li = 0; li < labels.length; li++) {
    const lab = labels[li];
    const nm = String(lab).split('|')[0].trim();
    if (!nm || /冷却/.test(nm)) continue;
    if (!/(?:持续|存在)时间$/.test(nm)) continue;
    const mm = String(lab).match(/\{param(\d+):/);
    if (!mm) continue;
    const arr = stat && stat['param' + Number(mm[1])];
    const val = Array.isArray(arr) ? arr[9] : undefined;
    if (typeof val === 'number' && val > 0) {
      out.push({ frame: Math.round(val * 60), name: '', via: 'legacy', li, enName: enLabelAt(talEn, tk, li) });
    }
  }
  const re = /持续(?:时间)?\s*(?:为|约)?\s*([0-9]+(?:\.[0-9]+)?)\s*秒/g;
  let m;
  while ((m = re.exec(descTextOf(tal))) !== null) out.push({ frame: Math.round(Number(m[1]) * 60), name: '', via: 'legacy' });
  return out;
}

// ---------- v0.18 效果名复核新规（用户人工复核口径）：富文本清理 / 颜色标记定位效果名 / 英文正文时间名配对 ----------
// 背景：genshin-db 的 talents/*.json 同时提供 `description`（已去标签）与 `descriptionRaw`（保留 <color=…>、
// {LINK#…} 等富文本）。杜林「黑度之否 / 白化之是」这类状态名在正文里**紧邻持续时间且带颜色标记**，
// 只靠去标签文本的正则会因为强调标记（`**名字**`）漏掉名字，因此：
//   1) 统一用 descriptionRaw 去标签后的文本做“持续N秒”与名字解析；
//   2) 把 <color=…>名字</color> 的颜色包裹片段当作高置信名字候选（中英文都做）；
//   3) 中/英文正文按段落一一配对（段落数相等时按下标，否则只接受“同一帧两侧各唯一”的配对），
//      给中文候选补 enName，供“状态键 ↔ 英文效果名”精确匹配（如 denial-of-darkness ↔ Denial of Darkness）。
/** 去掉 {LINK#…}/{/LINK} 与 <color=…>/</color> 标签（保留其余文本；中文不补空格，英文标签外本身有空格） */
function stripRichText(raw) {
  return String(raw === null || raw === undefined ? '' : raw)
    .replace(/\{LINK#[^}]*\}/gi, '').replace(/\{\/LINK\}/gi, '')
    .replace(/<color=[^>]*>/gi, '').replace(/<\/color>/gi, '');
}
/** 天赋正文明文：优先 descriptionRaw 去标签（保留强调标记的等效纯文本），否则回退 description */
function descTextOf(tal) {
  if (!tal) return '';
  if (typeof tal.descriptionRaw === 'string' && tal.descriptionRaw) return stripRichText(tal.descriptionRaw);
  return String(tal.description || '');
}
/** 富文本 → { text: 去标签文本, spans: [{ text, start }] }：spans 是颜色标记包裹的片段在 text 里的起始下标。
 *  只处理单层 <color>…</color>（数据里没有嵌套）；结构异常时整体退化为 stripRichText、spans 为空。 */
function richColorSpans(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw);
  const spans = [];
  let text = '', i = 0;
  while (i < s.length) {
    const open = s.indexOf('<color', i);
    if (open < 0) { text += s.slice(i); break; }
    text += s.slice(i, open);
    const openEnd = s.indexOf('>', open);
    if (openEnd < 0) { text += s.slice(open); break; }
    const close = s.indexOf('</color>', openEnd + 1);
    if (close < 0) { text += s.slice(openEnd + 1); i = openEnd + 1; continue; }
    let inner = s.slice(openEnd + 1, close).replace(/\{LINK#[^}]*\}/gi, '').replace(/\{\/LINK\}/gi, '');
    if (/<[a-z/]/i.test(inner)) return { text: stripRichText(s), spans: [] };
    spans.push({ text: inner, start: text.length });
    text += inner;
    i = close + '</color>'.length;
  }
  return { text, spans };
}
/** 英文正文里的“持续时间”（for 30s / for 30 seconds / lasts for …） */
const EN_DURATION_RES = [
  /for\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\b/gi,
  /last(?:s|ed)?\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\b/gi,
];
function enDurationOccurrences(text) {
  const out = [];
  for (const re of EN_DURATION_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) out.push({ frame: Math.round(Number(m[1]) * 60), index: m.index, end: m.index + m[0].length });
  }
  return out.sort((a, b) => a.index - b.index);
}
/** 英文效果名清洗：Title Case、3–40 字符、≤5 个词；过滤元素/伤害/属性等描述性短语（与中文 cleanEffectName 同口径） */
const EN_NAME_BLOCK = /(DMG|RES\b|ATK|DEF\b|HP\b|Elemental|Stamina|Energy|Shield|Duration|Cooldown|Bonus|Increase|Decrease|Cryo|Pyro|Hydro|Electro|Anemo|Geo|Dendro|Physical|DMG\b|Charged|Normal Attack|Plunging|Healing|Reaction|Stack|Stacks)/;
function cleanEnEffectName(raw) {
  const n = String(raw === null || raw === undefined ? '' : raw).replace(/\s+/g, ' ').trim();
  if (n.length < 3 || n.length > 40) return '';
  if (!/^[A-Z]/.test(n) || !/[a-z]/.test(n)) return '';
  if (EN_NAME_BLOCK.test(n)) return '';
  if (n.split(' ').length > 5) return '';
  return n;
}
/** 同一段落里“名字 ↔ 持续时间”按字符距离（≤40）就近配对；并列歧义不配对。
 *  names: [{name, index}]，durs: [{frame, index, end}] → [{name, frame}] */
function pairNamesToDurations(names, durs) {
  const out = [];
  for (const d of durs) {
    let best = null, bestDist = Infinity, tie = false;
    for (const nm of names) {
      const dist = nm.index <= d.index ? d.index - nm.index : nm.index - d.end;
      if (dist > 40) continue;
      if (dist < bestDist - 1e-9) { best = nm; bestDist = dist; tie = false; }
      else if (Math.abs(dist - bestDist) < 1e-9 && best && nm.name !== best.name) tie = true;
    }
    if (!best || tie) continue;
    out.push({ name: best.name, frame: d.frame, index: d.index });
  }
  return out;
}
// 颜色标记片段≠效果名：金色标记同样包裹天赋名/形态名/机制名（锅巴出击、噬罪的告解、引力干涉、白焰之龙…），
// 只有出现在“进入/获得/形成/施加…”后或紧接“状态/效果/模式…”后缀时才当效果名候选。
const CN_COLOR_CTX_BEFORE = /(?:进入|获得|处于|施加|赋予|形成|召唤|展开|创造|产生|架设|唤出|激活|引发|转为|替换为|变为|成为|称作|称为)[^。，、；\n]{0,8}$/;
// 后缀型语境必须紧跟“持续/时间/为”：排除“X效果结束时”“X效果如下”这类引用式写法（如锅巴出击效果结束时）
const CN_COLOR_CTX_AFTER = /^(?:状态|效果|模式|领域|护盾|结界|姿态|印记|刻印|礼赞|赐福)[，,]?(?:至多|最多)?(?:持续|时间|为)/;
const EN_COLOR_CTX_BEFORE = /(?:enter(?:s|ed|ing)?|gain(?:s|ed|ing)?|obtain(?:s|ed|ing)?|appl(?:y|ies|ied|ying)|inflict(?:s|ed|ing)?|creat(?:e|es|ed|ing)|summon(?:s|ed|ing)?|form(?:s|ed|ing)?|becom(?:e|es|ing|ame)|activ(?:e|es|ed|ating))\s+(?:the\s+|a\s+|an\s+)?$/i;
const EN_COLOR_CTX_AFTER = /^\s*(?:state|effect|status|mode|field|form)\b/i;
/** 颜色标记名候选：中文要求颜色前有“进入/获得/…”语境或颜色后紧跟“状态/效果/…”；
 *  英文要求颜色前有 enter/gain/… 且颜色后紧跟 state/effect/…。返回 [{name, index}] */
function colorNameSpans(rich, lang) {
  const out = [];
  for (const sp of rich.spans) {
    const clean = lang === 'en' ? cleanEnEffectName(sp.text) : cleanEffectName(sp.text);
    if (!clean) continue;
    const start = sp.start, end = sp.start + sp.text.length;
    const before = rich.text.slice(Math.max(0, start - 12), start);
    const after = rich.text.slice(end, end + 8);
    const ok = lang === 'en'
      ? (EN_COLOR_CTX_BEFORE.test(before) && EN_COLOR_CTX_AFTER.test(after))
      : (CN_COLOR_CTX_BEFORE.test(before) || CN_COLOR_CTX_AFTER.test(after) || /[「『]$/.test(before));
    if (ok) out.push({ name: clean, index: start });
  }
  return out;
}
/** 富文本→正文名候选（颜色标记优先；无颜色标记时回退到中文正则），返回 [{name, frame, index}] */
function richDescNamePairs(raw, lang) {
  const rich = richColorSpans(raw);
  const text = rich.text;
  const durs = lang === 'en' ? enDurationOccurrences(text) : durationOccurrences(text);
  if (!durs.length) return { text, pairs: [], colorUsed: false };
  let names = colorNameSpans(rich, lang);
  let colorUsed = names.length > 0;
  if (!names.length && lang !== 'en') {
    for (const nm of descNameCands(text)) names.push(nm);
  }
  return { text, pairs: pairNamesToDurations(names, durs), colorUsed };
}
/** 中英文正文配对：返回 [{frame, name, enName}]（按天赋 10 个段落口径，段落数相等时按下标配对；
 *  否则只接受“同一帧两侧各唯一”的配对）。用于给中文候选补 enName。 */
function talentEnDescPairs(cnTal, enTal) {
  const out = [];
  if (!cnTal || !enTal) return out;
  const cnRaw = String(cnTal.descriptionRaw || cnTal.description || '');
  const enRaw = String(enTal.descriptionRaw || enTal.description || '');
  if (!cnRaw || !enRaw) return out;
  const cnParas = cnRaw.split(/\n{2,}/);
  const enParas = enRaw.split(/\n{2,}/);
  const collect = (cnP, enP) => {
    const cn = richDescNamePairs(cnP, 'cn');
    const en = richDescNamePairs(enP, 'en');
    if (!cn.pairs.length || !en.pairs.length) return;
    if (cn.pairs.length === en.pairs.length) {
      // 段落内条数相等：按出现顺序配对（同一段里名字与持续时间的先后结构中英一致）
      for (let i = 0; i < cn.pairs.length; i++) {
        if (cn.pairs[i].frame === en.pairs[i].frame) out.push({ frame: cn.pairs[i].frame, name: cn.pairs[i].name, enName: en.pairs[i].name });
      }
      return;
    }
    // 条数不同：只接受“两侧在同一帧各只有 1 条”的配对
    const frameCount = (list) => list.reduce((m, x) => m.set(x.frame, (m.get(x.frame) || 0) + 1), new Map());
    const cc = frameCount(cn.pairs), ec = frameCount(en.pairs);
    for (const c of cn.pairs) {
      if ((cc.get(c.frame) || 0) !== 1 || (ec.get(c.frame) || 0) !== 1) continue;
      const e = en.pairs.find((x) => x.frame === c.frame);
      if (e) out.push({ frame: c.frame, name: c.name, enName: e.name });
    }
  };
  if (cnParas.length === enParas.length) {
    for (let i = 0; i < cnParas.length; i++) collect(cnParas[i], enParas[i]);
  } else {
    collect(cnRaw, enRaw);
  }
  return out;
}

function loadDbInfo(dbKey, charZh) {
  const info = {
    dbKey, name: charZh,
    tal: { a: '', e: '', q: '', t4: '', t5: '' },
    cnames: {},
    rarity: null,
    candidates: [],       // [{tk, frame, name, via}]：标签 + 正文里的“持续时间 → 效果名”
    kindNames: { shield: [], gadget: [], construct: [] },
    explicitDurs: [],     // 明确写出的持续时间（标签 + 正文“持续N秒”，不含冷却），v0.18 规则5 用
    explicitDurMin: 0,    // 上述时间的最小值（帧）；0 = 该角色没有任何明确时间
    extDurs: [],          // “延长/增加N秒”类扩展时长（规则4 A+B 合成时长的追溯证据，不做语义推导）
  };
  const char = readJsonIf(path.join(DB, 'ChineseSimplified', 'characters', dbKey + '.json'));
  if (char && typeof char.rarity === 'number') info.rarity = char.rarity;
  const tal = readJsonIf(path.join(DB, 'ChineseSimplified', 'talents', dbKey + '.json'));
  // v0.14 / Q56①：英文天赋文本（与 ChineseSimplified 平级）；缺失/结构不符时安全降级为空（候选不带 enName）
  const talEn = readJsonIf(path.join(DB, 'English', 'talents', dbKey + '.json'));
  info.talEn = talEn;
  const stat = statsAll[dbKey] || {};
  if (tal) {
    if (tal.combat1 && tal.combat1.name) info.tal.a = '普通攻击·' + tal.combat1.name;
    if (tal.combat2 && tal.combat2.name) info.tal.e = tal.combat2.name;
    if (tal.combat3 && tal.combat3.name) info.tal.q = tal.combat3.name;
    if (tal.passive1 && tal.passive1.name) info.tal.t4 = tal.passive1.name;
    if (tal.passive2 && tal.passive2.name) info.tal.t5 = tal.passive2.name;
    for (const tk of TALENT_KEYS) {
      const t = tal[tk];
      if (!t) continue;
      const legacy = legacyDurationCands(t, stat[tk], talEn, tk);
      for (const c of legacy) info.candidates.push({ ...c, tk });
      for (const c of durationLabelCands(t, stat[tk], talEn, tk)) info.candidates.push({ ...c, tk });
      for (const c of descDurationNameCands(t)) info.candidates.push({ ...c, tk });
      // v0.18 规则3/6：rich 正文的“颜色标记名字 + 持续N秒”配对；中英文段落配对后给候选补 enName。
      // 中文颜色标记命中的名字作为候选追加（via 仍记 desc，color=1 只用于复核表追溯）。
      const cnRich = richDescNamePairs(String(t.descriptionRaw || t.description || ''), 'cn');
      for (const p of cnRich.pairs) {
        const exist = info.candidates.find((c) => c.tk === tk && c.frame === p.frame && c.name === p.name);
        if (!exist) info.candidates.push({ tk, frame: p.frame, name: p.name, via: 'desc', color: true });
        else if (!exist.color) exist.color = true;
      }
      const enPairs = talentEnDescPairs(t, talEn && talEn[tk]);
      for (const p of enPairs) {
        const c = info.candidates.find((x) => x.tk === tk && x.frame === p.frame && x.name === p.name);
        if (c && !c.enName) c.enName = p.enName;
      }
      // 明确写出的持续时间（规则5）：标签 + 正文“持续N秒”（不含冷却；ICD 的“每N秒”不在其中）
      for (const c of legacy) if (c.frame > 0) info.explicitDurs.push(c.frame);
      // “延长/增加N秒”扩展时长（规则4：A+B 合成时长的追溯证据；不参与命名与容差）
      const extRe = /(?:延长|增加)(\d+(?:\.\d+)?)\s*秒/g;
      let em;
      while ((em = extRe.exec(descTextOf(t))) !== null) {
        const f = Math.round(Number(em[1]) * 60);
        if (f > 0) info.extDurs.push({ tk, frames: f, text: em[0] });
      }
      for (const kind of ['shield', 'gadget', 'construct']) {
        for (const c of kindNameCands(t, kind)) info.kindNames[kind].push({ ...c, tk });
      }
    }
  }
  const explicitUniq = [...new Set(info.explicitDurs)].sort((a, b) => a - b);
  info.explicitDurs = explicitUniq;
  info.explicitDurMin = explicitUniq.length ? explicitUniq[0] : 0;
  const cons = readJsonIf(path.join(DB, 'ChineseSimplified', 'constellations', dbKey + '.json'));
  if (cons) {
    for (let i = 1; i <= 6; i++) if (cons['c' + i] && cons['c' + i].name) info.cnames[i] = cons['c' + i].name;
  }
  return info;
}

// ---------- 4. 状态字典 ----------
const statusKeyId = new Map();
const statusKeys = [];
const statusMeta = new Map();
const dbInfoByGk = new Map();
// v0.15： (gk, 原始 status_key) → 最终唯一状态键 的登记表（只读辅助，不改变 ensureStatusKey 的既有结果）。
// 效果自身 hitmark（TL_FXHITS）按「角色 gcsim key + owner.status_key」反查编辑器状态键，必须复用同一套
// 共享状态键（gk::raw）规则，否则会拿到错误的下标/键。
const statusKeyByGkRaw = new Map();
const statusPairKey = (gk, rawKey) => String(gk) + '\u0000' + String(rawKey);
// v0.18 规则2：gk → Map(actionKey → 该动作组最大 animation_length)。动作键形如 "skill" / "skill[hold=1]"，
// 与 statuses.csv 的 source_action 字符串一致；用于“近邻容差（≤180 帧）档”的“偏差 ≤ 源动作 al”判据。
const actionAlByGk = new Map();
/** characters/<gk>.json 单条 action 的 animation_length（与 buildChar 变体构建完全同一口径：
 *  缺失/≤0 时用 frames/can_queue_after 兜底；退化变体返回 null（构建期会被丢弃，不参与 al 组）） */
function actionAlOf(a) {
  const rawAl = typeof a.animation_length === 'number' ? a.animation_length : null;
  const rawFrames = FRAME_FIELDS.map((k) => {
    const v = a.frames && a.frames[k];
    return typeof v === 'number' ? v : null;
  });
  const cq = Math.max(0, num(a.can_queue_after));
  if (rawAl === 0 && cq <= 0 && rawFrames.every((v) => !v)) return null;
  return typeof rawAl === 'number' && rawAl > 0 ? rawAl : Math.max(0, ...rawFrames.filter((v) => v !== null), cq, 1);
}
function buildActionAlMap(actions) {
  const map = new Map();
  for (const a of (actions || [])) {
    const al = actionAlOf(a);
    if (al === null) continue;
    const p = paramsString(a);
    const key = a.action + (p ? '[' + p + ']' : '');
    map.set(key, Math.max(map.get(key) || 0, al));
  }
  return map;
}
/** 状态键 source_action → 源动作 al（优先精确动作+参数；缺失时退到同动作组最大 al；再缺失 0=未知） */
function actionAlOfSource(gk, srcAction) {
  const byAction = actionAlByGk.get(gk);
  if (!byAction) return 0;
  const s = String(srcAction || '');
  const m = s.match(/^([a-z_]+)(?:\[(.+)\])?$/);
  const action = m ? m[1] : s;
  const params = m && m[2] ? m[2] : '';
  if (params) {
    const exact = byAction.get(action + '[' + params + ']');
    if (exact !== undefined) return exact;
  }
  let best = byAction.get(action);
  if (best !== undefined) return best;
  best = 0;
  for (const [k, v] of byAction) if (k === action || k.startsWith(action + '[')) best = Math.max(best, v);
  return best;
}

function familyOfAction(srcAction) {
  const s = String(srcAction || '');
  if (s.startsWith('skill')) return 'skill';
  if (s.startsWith('burst')) return 'burst';
  if (/^(attack|charge|aim|jump|plunge|high_plunge|low_plunge)/.test(s)) return 'attack';
  return 'other';
}
function ensureStatusKey(gk, rawKey) {
  if (!rawKey) return -1;
  const owners = statusKeyOwners.get(rawKey);
  const shared = !!(owners && owners.size > 1);
  let cand = shared ? gk + '::' + rawKey : rawKey;
  if (statusKeyId.has(cand)) {
    statusKeyByGkRaw.set(statusPairKey(gk, rawKey), cand);
    return statusKeyId.get(cand);
  }
  if (!shared && statusKeyId.has(rawKey)) cand = gk + '::' + rawKey;
  if (statusKeyId.has(cand)) {
    statusKeyByGkRaw.set(statusPairKey(gk, rawKey), cand);
    return statusKeyId.get(cand);
  }
  const id = statusKeys.length;
  statusKeys.push(cand);
  statusKeyId.set(cand, id);
  statusKeyByGkRaw.set(statusPairKey(gk, rawKey), cand);
  return id;
}
function mergeStatusMeta(uniqueKey, meta) {
  const old = statusMeta.get(uniqueKey);
  if (!old) { statusMeta.set(uniqueKey, meta); return; }
  old.dur = Math.max(old.dur, meta.dur);
  old.inf = old.inf || meta.inf;
  if (['shield', 'gadget', 'construct'].includes(meta.kind)) old.kind = meta.kind;
  if (!old.srcAction) old.srcAction = meta.srcAction;
  // v0.18 规则2：al 取该状态所有出现行的最大值（保守放行）
  if (meta.al > (old.al || 0)) old.al = meta.al;
}
function metaFromCsvRows(gk, rawKey, rows) {
  const kinds = new Set(rows.map((r) => r.kind));
  let kind = 'status';
  for (const k of ['shield', 'gadget', 'construct', 'modifier', 'status']) if (kinds.has(k)) { kind = k; break; }
  if (kinds.size === 1 && kinds.has('icd')) kind = 'icd';
  let dur = 0, inf = false, srcAction = '', al = 0;
  for (const r of rows) {
    const d = num(r.duration);
    if (r.infinite === 'True') inf = true;
    if (d > dur) dur = d;
    if (!srcAction && r.source_action) srcAction = r.source_action;
    al = Math.max(al, actionAlOfSource(gk, r.source_action));
  }
  if (inf) dur = 0;
  return { gk, raw: rawKey, kind, dur, inf, srcAction, al, multi: false };
}
function registerStatusFromCsv(gk, rawKey, fallback) {
  const sid = ensureStatusKey(gk, rawKey);
  const rows = (statusRowsByChar.get(gk) || []).filter((r) => r.status_key === rawKey);
  mergeStatusMeta(statusKeys[sid], rows.length ? metaFromCsvRows(gk, rawKey, rows) : {
    gk, raw: rawKey,
    kind: (fallback && fallback.kind) || 'status',
    dur: (fallback && fallback.dur) || 0,
    inf: !!(fallback && fallback.inf),
    srcAction: (fallback && fallback.srcAction) || '',
    al: 0,
    multi: false,
  });
  return sid;
}

// 状态中文名来源统计（历史进展记录 §3 P3：回退条数 / 映射覆盖率）
const heuristic = {
  talentMatch: 0,     // 家族天赋（A/E/Q）里“时长对得上”的唯一效果名
  passiveMatch: 0,    // 被动 T4/T5 里“时长对得上”的唯一效果名
  kindMatch: 0,       // 护盾/召唤物/岩造物的类别专用名
  crossMatch: 0,      // 家族天赋没有证据、但全角色文本里唯一的名字（如那维莱特源水之滴）
  consCat: 0,         // raw key 里带 cN → 用命座名
  fallbackTalent: 0,  // 回退到天赋名（找不到效果名，允许）
  fallbackName: 0,    // 连天赋名都没有 → 角色名·状态
  durMismatch: 0,     // 时长和所有文本都对不上
};
// v0.14 / Q56：分类变化与改挂名单（用于复核表/汇报；不改变模拟语义）
const catChangeRecords = [];   // 状态键硬分类（-e/-skill/-q/-burst）导致的分类变化
const nameChangeRecords = [];  // 硬分类后把“旧家族天赋名”改挂到硬分类家族天赋名
// 用户第四轮复核：a1/a4 强证据（raw key 以 -a1/-a4 结尾且无尾缀）改判清单（含未变化的条目，供复核表列清单）
const a1a4Records = [];
// v0.19：C1–C6 不规范命名（yelanc4 / xlc6 / Bubbly Shield (C2) / Traveler (Hydro) C4 等）硬分类扩展命中
const cScanRecords = [];
// v0.18：用户复核确认覆盖记录（tools/timeline_name_overrides.json 命中的状态）
const overrideRecords = [];
// v0.21 收尾：用户明确确认「转其他、不显示」的记录（tools/timeline_name_overrides.json 的 otherEntries 命中）
const otherRecords = [];
function familyTalentNameOf(di, srcFamily) {
  if (srcFamily === 'attack') return di.tal.a;
  if (srcFamily === 'skill') return di.tal.e;
  if (srcFamily === 'burst') return di.tal.q;
  return di.tal.e || di.tal.q || di.tal.a;
}
function familyTalKeyOf(srcFamily) {
  return srcFamily === 'attack' ? 'combat1' : srcFamily === 'skill' ? 'combat2' : srcFamily === 'burst' ? 'combat3' : null;
}
function familyCatOf(srcFamily) {
  return srcFamily === 'attack' ? 'A' : srcFamily === 'skill' ? 'E' : srcFamily === 'burst' ? 'Q' : null;
}
/** 某天赋组里与状态时长对得上的唯一效果名（容差三档，Q54 / R-N7）。没有/有歧义/超出绝对错误基准都返回 null。
 *  返回 { name, via:'label'|'desc', tier:'strict'|'relaxed'|'weak', diff:差值帧 }。
 *  · 严格 ≤12 帧：标签优先（多个标签同名时长沿用旧版“取先出现者”的确定性口径），否则窗口内名字须唯一；
 *  · 放宽 ≤30 帧：窗口内效果名须唯一（含严格档候选；多个不同名字=歧义，不采信）；
 *  · 弱证据 ≤60 帧：在放宽基础上，还要求“标签与正文互相印证”或“该天赋组只有这一个带时长的效果名”；
 *  · 任何差值 > MAX_CD_START_DELAY（所有数据的最大 CD 开始延迟）的候选一律排除（绝对错误）。
 *  maxTier 限制本次最多放宽到哪一档（调用方按“先家庭天赋、再被动；先严格、再放宽、最后弱证据”的顺序问）。
 *  onlyLabel=true 时只认“持续时间 label”候选（v0.14 双 E/Q 词条规则用）。 */
function pickNameInTalent(di, tk, dur, maxTier, onlyLabel) {
  if (!di.candidates || !tk || !(dur > 0)) return null;
  const cap = NAME_TOL[maxTier || 'weak'] || NAME_TOL.weak;
  const named = di.candidates.filter((c) => c.tk === tk && c.frame > 0 && c.name && (!onlyLabel || c.via === 'label') &&
    Math.abs(c.frame - dur) <= cap && Math.abs(c.frame - dur) <= MAX_CD_START_DELAY);
  if (!named.length) return null;
  const diffOf = (c) => Math.abs(c.frame - dur);
  // 严格档（≤12 帧）：标签优先，其次窗口内名字唯一
  const strict = named.filter((c) => diffOf(c) <= NAME_TOL.strict);
  if (cap >= NAME_TOL.strict) {
    const label = strict.filter((c) => c.via === 'label');
    if (label.length) {
      const f = label[0];
      return { name: f.name, via: 'label', tier: 'strict', diff: diffOf(f) };
    }
    const names = [...new Set(strict.map((c) => c.name))];
    if (names.length === 1) {
      const f = strict[0];
      return { name: f.name, via: f.via === 'label' ? 'label' : 'desc', tier: 'strict', diff: diffOf(f) };
    }
    if (names.length > 1) return null;   // 严格档已歧义：更宽的窗口只会引入更多名字，不采信
  }
  if (maxTier === 'strict') return null;
  // 放宽档（≤30 帧）：窗口内名字必须唯一
  const relaxed = named.filter((c) => diffOf(c) <= NAME_TOL.relaxed);
  const relNames = [...new Set(relaxed.map((c) => c.name))];
  if (relNames.length === 1) {
    const nm = relNames[0];
    const f = relaxed.find((c) => c.name === nm);
    const labelHit = relaxed.some((c) => c.name === nm && c.via === 'label');
    return { name: nm, via: labelHit ? 'label' : 'desc', tier: 'relaxed', diff: diffOf(f) };
  }
  if (relNames.length > 1) return null;
  if (maxTier === 'relaxed') return null;
  // 弱证据档（≤60 帧）：窗口内名字唯一 + 标签/正文互证 或 该天赋组只有这一个带时长的效果名。
  // v0.13 实测收紧（Q54）：必须至少有“标签”证据——仅有正文名字时曾把伊安珊 Q 的「夜魂加持」贴成
  // T4 的「标准动作」（同为 ~15s）、把柯莱 E 的状态贴成「新叶」；这类张冠李戴宁可回退天赋名。
  const weakNames = [...new Set(named.map((c) => c.name))];
  if (weakNames.length !== 1) return null;
  const nm = weakNames[0];
  const labelHit = named.some((c) => c.name === nm && c.via === 'label');
  const descHit = named.some((c) => c.name === nm && c.via === 'desc');
  if (!labelHit) return null;
  const groupNames = [...new Set(di.candidates.filter((c) => c.tk === tk && c.frame > 0 && c.name).map((c) => c.name))];
  if (!(descHit || groupNames.length === 1)) return null;
  const f = named.find((c) => c.name === nm);
  return { name: nm, via: 'label', tier: 'weak', diff: diffOf(f) };
}
/** 护盾/召唤物/岩造物：家族天赋里唯一的类别名（如“形成玉璋护盾”“唤出喷火的锅巴”） */
function pickKindNameFamily(di, kind, srcFamily) {
  if (!di.kindNames || !di.kindNames[kind]) return null;
  const famKey = familyTalKeyOf(srcFamily);
  const names = [...new Set(di.kindNames[kind].filter((x) => x.tk === famKey).map((x) => x.name))];
  return names.length === 1 ? names[0] : null;
}
/** 类别名的跨天赋兜底：只在该天赋也有“与状态时长对得上”的文本证据时才采信（如托马大招护盾名来自 E 文本） */
function pickKindNameCross(di, kind, srcFamily, dur) {
  if (dur <= 0 || !di.kindNames || !di.kindNames[kind]) return null;
  const famKey = familyTalKeyOf(srcFamily);
  const byTk = new Map();
  for (const x of di.kindNames[kind]) {
    if (x.tk === famKey) continue;
    if (!byTk.has(x.tk)) byTk.set(x.tk, new Set());
    byTk.get(x.tk).add(x.name);
  }
  const names = [];
  for (const [tk, set] of byTk) {
    if (set.size !== 1) continue;
    if (!talentHasEvidence(di, tk, dur)) continue;
    names.push([...set][0]);
  }
  const uniq = [...new Set(names)];
  return uniq.length === 1 ? uniq[0] : null;
}
/** 某天赋组里是否有“与状态时长对得上（严格档 ≤12 帧）”的文本证据（标签或正文里的“持续N秒”，含无名候选）。
 *  分类（cat）判定沿用严格档口径，避免命名放宽顺手改掉类别/回退顺序。 */
function talentHasEvidence(di, tk, dur) {
  if (!di.candidates || !tk || !(dur > 0)) return false;
  return di.candidates.some((c) => c.tk === tk && c.frame > 0 &&
    Math.abs(c.frame - dur) <= NAME_TOL.strict && Math.abs(c.frame - dur) <= MAX_CD_START_DELAY);
}
function talentFallbackNameOf(di, tk) {
  return { combat1: di.tal.a, combat2: di.tal.e, combat3: di.tal.q, passive1: di.tal.t4, passive2: di.tal.t5 }[tk] || '';
}
// ---------- v0.14 Q56：英文对照 / 双 E/Q 词条 / 通用持续时间 / 键名分类 ----------
const TK_CAT = { combat1: 'A', combat2: 'E', combat3: 'Q', passive1: 'T4', passive2: 'T5' };
const TK_FAMILY = { combat1: 'attack', combat2: 'skill', combat3: 'burst' };
const COMBAT_TKS = ['combat1', 'combat2', 'combat3'];
function tkCatOf(tk) { return TK_CAT[tk] || null; }
function tkFamilyOf(tk) { return TK_FAMILY[tk] || null; }
/** 状态键格式作为分类证据（v0.14 Q56⑤ / 规则 13；用户第四轮复核扩充分类扫描）：
 *  -cN → CN（硬，扩展见下）；-e/-skill → E、-q/-burst → Q（硬，实体类除外，由调用方判断）；
 *  -a1 / -a4 只有“以 -a1/-a4 结尾且没有尾缀”才算**强证据**（T4/T5），其余情况仍只是弱提示。
 *  只按 `-`/`_`/`::` 分隔的 token 判断，避免把 kleeq / yanfei-seal 这类单词内部字母误判；
 *  单字母 e/q 只在分隔 token 里认，不做“词内字母”扫描（歧义太大）。
 *  C1–C6 扩展：除 `-cN`/`_cN` 外，也认词尾无分隔的 `yelanc4`/`xlc6`、括号的 `Bubbly Shield (C2)`、
 *  空格的 `Traveler (Hydro) C4`（这三类是用户点名的“不规范命名”状态键）。 */
function statusKeyHint(rawKey) {
  const k = String(rawKey || '').replace(/^.*::/, '');
  // token 允许单字母（-e / -q 是硬分类证据），a1/a4 也保留
  const toks = k.toLowerCase().split(/[^a-z0-9]+/).filter((t) => /[a-z]/.test(t));
  const cm = k.match(/(?:^|[^a-z0-9])c([1-6])(?=$|[^a-z0-9])/i)
    || k.match(/[a-z]c([1-6])$/i)
    || k.match(/\(c([1-6])\)/i);
  const cN = cm ? cm[1] : null;
  const hardCat = (toks.includes('e') || toks.includes('skill')) ? 'E'
    : (toks.includes('q') || toks.includes('burst')) ? 'Q' : null;
  const weakCat = toks.includes('a1') ? 'T4' : toks.includes('a4') ? 'T5' : null;
  // a1/a4 强证据：raw key 以 -a1 / -a4 结尾且后面没有任何尾缀（collei-a4-modcheck / wanderer-a1-electro 不算）
  const strongA1A4 = /(?:^|[-_])a1$/i.test(k) ? 'T4' : /(?:^|[-_])a4$/i.test(k) ? 'T5' : null;
  return { raw: k, cN, hardCat, weakCat, strongA1A4 };
}
/** 英文对照候选列表（复核表“英文·键名对照”列/英文消歧记录用）：带 enName 的 label 候选按匹配分排序 */
function enCandidateList(di, dur, limit) {
  if (!(dur > 0) || !di.candidates) return [];
  const seen = new Set();
  const out = [];
  for (const c of di.candidates) {
    // v0.18 规则3：标签候选之外，正文（含颜色标记定位）配对出的英文名也可用于键名对照
    //（杜林 denial-of-darkness ↔ Denial of Darkness / confirmation-of-purity ↔ Confirmation of Purity）。
    if (!c.name || !c.enName || !(c.frame > 0)) continue;
    if (c.via !== 'label' && c.via !== 'desc') continue;
    const diff = Math.abs(c.frame - dur);
    if (diff > MAX_CD_START_DELAY) continue;
    const k = c.name + '|' + c.frame;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: c.name, enName: c.enName, frame: c.frame, tk: c.tk, diff, score: keyEnScore(di._statusRawKey, c.enName), via: c.via });
  }
  return out.sort((a, b) => b.score - a.score || a.diff - b.diff || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, limit || 3);
}
/** 可被英文对照采信的候选：分数 ≥ MIN_SCORE，且差值 ≤ 弱证据窗口；差值更大的候选只允许“精确匹配”（≥ EXACT） */
function enLabelCandidates(di, dur) {
  return enCandidateList(di, dur, 99).filter((c) => c.score >= KEY_EN.MIN_SCORE &&
    (c.diff <= NAME_TOL.weak || (c.diff <= MAX_CD_START_DELAY && c.score >= KEY_EN.EXACT)));
}
/** 用“状态键 ↔ 英文效果名”消歧/补名（v0.14 Q56①）：要求唯一且明显更高分。
 *  “同一窗口内优先”：先只用 ≤弱证据窗口的候选；窗口内没有达标候选时，才用差值较大但精确匹配的候选。
 *  分数接近时，用“候选挂载的战斗天赋族是否属于该状态实际出现的动作族”做确定性第二判据
 *  （例：lauma-pale-hymn-moonsong 同时命中 Moon Song / Pale Hymn，状态出现在 E → 选 combat2 的月咏）。 */
function pickNameByKeyEn(di, dur) {
  const pool = enLabelCandidates(di, dur);
  if (!pool.length) return null;
  const near = pool.filter((c) => c.diff <= NAME_TOL.weak);
  let use = near.length ? near : pool.filter((c) => c.score >= KEY_EN.EXACT);
  if (!use.length) return null;
  use = use.slice().sort((a, b) => b.score - a.score || a.diff - b.diff || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const best = use[0];
  const rivals = use.filter((c) => c.name !== best.name);
  const close = rivals.filter((c) => best.score - c.score < KEY_EN.MARGIN);
  if (close.length) {
    const fams = di._statusFamilies || new Set();
    const cands = [best, ...close].map((c) => ({ c, fam: tkFamilyOf(c.tk) })).filter((x) => x.fam);
    const inFam = cands.filter((x) => fams.has(x.fam));
    if (inFam.length) {
      const names = [...new Set(inFam.map((x) => x.c.name))];
      if (names.length === 1) return { ...inFam[0].c, cat: tkCatOf(inFam[0].c.tk) };
    }
    return null;   // 分数接近且无法用“出现动作族”区分 → 有歧义，不采信
  }
  return { ...best, cat: tkCatOf(best.tk) };
}
/** Q54 三档名称选择（v0.13 口径，v0.14 保持）：家族天赋优先、被动次之；严格→放宽→弱证据。
 *  返回 { name, cat, source, via, tier, diff, tk, ambiguous:null|名字列表 }。 */
function pickNameByTiers(di, srcFamily, dur) {
  if (!(dur > 0)) return null;
  const familyCat = familyCatOf(srcFamily);
  const familyTalKey = familyTalKeyOf(srcFamily);
  const groups = [];
  if (srcFamily !== 'other' && familyTalKey) groups.push({ tk: familyTalKey, cat: familyCat, kindOf: 'family' });
  groups.push({ tk: 'passive1', cat: 'T4', kindOf: 'passive' });
  groups.push({ tk: 'passive2', cat: 'T5', kindOf: 'passive' });
  for (const tier of NAME_TIERS) {
    for (const g of groups) {
      const r = pickNameInTalent(di, g.tk, dur, tier);
      if (!r) continue;
      if (g.kindOf === 'family') heuristic.talentMatch++;
      else heuristic.passiveMatch++;
      // 歧义：该档窗口内同组还有别的名字（严格档“多个标签同名时长取先出现”是旧口径，v0.14 用英文对照消歧）
      const windowNames = [...new Set(di.candidates
        .filter((c) => c.tk === g.tk && c.frame > 0 && c.name && Math.abs(c.frame - dur) <= NAME_TOL[tier])
        .map((c) => c.name))];
      return {
        name: r.name, cat: g.cat, source: g.kindOf === 'family' ? 'talent' : 'passive',
        via: r.via, tier: r.tier, diff: r.diff, tk: g.tk,
        ambiguous: windowNames.length > 1 ? windowNames : null,
      };
    }
  }
  return null;
}
/** 双 E/Q 词条（v0.14 Q56③ / 规则 11）：状态出现在多个动作族、当前家族天赋没可采信名字时，
 *  找“另一个战斗天赋（combat1/2/3）的持续时间 label”候选（唯一名字）→ 用其名并按该 label 所属天赋判分类。
 *  要求候选挂载的天赋族确实出现在该状态的动作族里（避免挂到无关天赋）。 */
function pickDualCombatName(di, dur, srcFamily) {
  if (!(dur > 0)) return null;
  const fams = di._statusFamilies || new Set();
  if (fams.size < 2) return null;
  const ownTk = familyTalKeyOf(srcFamily);
  for (const tier of NAME_TIERS) {
    const found = [];
    for (const tk of COMBAT_TKS) {
      if (tk === ownTk) continue;
      const fam = tkFamilyOf(tk);
      if (!fams.has(fam)) continue;
      // 该天赋组在这一档窗口内必须只有一个 label 名字（多个不同名字=歧义，交给英文对照/回退，不静默取先出现）
      const names = [...new Set(di.candidates
        .filter((c) => c.tk === tk && c.via === 'label' && c.frame > 0 && c.name && Math.abs(c.frame - dur) <= NAME_TOL[tier])
        .map((c) => c.name))];
      if (names.length !== 1) continue;
      const r = pickNameInTalent(di, tk, dur, tier, true);
      if (r) found.push({ ...r, tk, cat: tkCatOf(tk) });
    }
    if (!found.length) continue;
    const names = [...new Set(found.map((x) => x.name))];
    if (names.length !== 1) return null;   // 多个不同名字=歧义，不采信
    const f = found[0];
    return { name: f.name, cat: f.cat, source: 'dual', via: 'label', tier: f.tier, diff: f.diff, tk: f.tk, dual: true };
  }
  return null;
}
/** 通用“持续时间”= 天赋名（v0.14 Q56② / 规则 10）：天赋组里有该时长的通用证据（label clean 后为空 /
 *  正文只有“持续N秒”），但没有可确定的效果名 → 直接回退该天赋名；复核表结论写“✅天赋名（通用持续时间）”。
 *  注意：该组若有名字候选（只是歧义/差值对不上）不算“通用持续时间”。 */
function genericDurationFallback(di, srcFamily, dur) {
  if (!(dur > 0)) return null;
  const familyTalKey = familyTalKeyOf(srcFamily);
  const tryTk = (tk, cat, talentName, tol) => {
    if (!tk || !talentName) return null;
    const hasEvidence = di.candidates.some((c) => c.tk === tk && c.frame > 0 && Math.abs(c.frame - dur) <= tol);
    if (!hasEvidence) return null;
    const hasNamed = di.candidates.some((c) => c.tk === tk && c.frame > 0 && c.name && Math.abs(c.frame - dur) <= tol);
    if (hasNamed) return null;
    heuristic.genericDuration = (heuristic.genericDuration || 0) + 1;
    return { name: talentName, cat, source: 'fallback', via: null, tier: null, diff: null, tk, fallback: 'talent', generic: true };
  };
  if (familyTalKey) {
    // 家族天赋：弱证据窗口（≤60 帧）即可——类别不变，只是“没独立效果名 → 用天赋名”
    const r = tryTk(familyTalKey, familyCatOf(srcFamily), familyTalentNameOf(di, srcFamily), NAME_TOL.weak);
    if (r) return r;
  }
  // 被动 T4/T5：沿用旧版“严格档证据才跨天赋回退”的口径（v0.13 前行为），避免仅凭弱证据把 E/Q 状态改判成 T4/T5
  for (const [key, cat] of [['passive1', 'T4'], ['passive2', 'T5']]) {
    const r = tryTk(key, cat, talentFallbackNameOf(di, key), NAME_TOL.strict);
    if (r) return r;
  }
  return null;
}
/**
 * 状态 → { name, cat, source, via, tier, diff, tk, fallback, generic, dual, enName, enScore, enCandidates, ambiguousNames }。
 * 优先级（v0.18 用户人工复核口径：规则1/2/3/5/6）：
 *   纯数字召唤物/岩造物（规则1）→ 护盾/岩造物类别名 → Q54 三档名称 →
 *   近邻容差档（规则2：词条偏小、差 ≤180 帧、差 ≤ 源动作 al 或该时间无其他状态键）→
 *   （英文近差值 → 通用持续时间严格档 → 英文远差值）→ 类别名跨天赋 → 双 E/Q → 通用持续时间 → 回退天赋名。
 */
const NEAR_TOL = 180;   // 用户第四轮复核：近邻容差上限 126 → 180 帧（3s）；词条时长须偏小，且偏差 ≤ 源动作 al 或该时间无其他状态键严格对上
// v0.18 规则5(a)：“剩余时间偏差太大”的判定阈值：最近的有名文本候选差值 > 6s（360 帧）视为“偏差太大”。
// 依据：规则2 已把 ≤180 帧（3s）纳入采信窗口；6s 以上才明显不是同一效果（用户示例 columbina-gravity = 480 帧）。
// 120 / 360 / 1017（Q54 绝对错误基准）三档改动量已在报告里给出，便于人工再校准。
const RULE5_DEV_TOL = 360;
/** 同角色其他状态键里时长与 frame 严格对上（|dur-frame| ≤ tol）的键（排除自身；infinite/ICD/命座行不参与） */
function statusOtherKeyMatch(gk, selfKey, frame, tol) {
  const out = [];
  for (const k of statusKeys) {
    if (k === selfKey) continue;
    const m = statusMeta.get(k);
    if (!m || m.gk !== gk || m.inf || m.kind === 'icd' || !(m.dur > 0)) continue;
    // 命座行（-cN）：时长来自命座说明，不能作为“这个通用持续时间词条属于另一个状态”的证据
    if (/(?:^|[-_])c[1-6](?:[-_]|$)/i.test(String(m.raw || ''))) continue;
    if (Math.abs(m.dur - frame) <= tol) out.push(k);
  }
  return out;
}
/** 纯数字 / “角色英文名::数字” 状态键（规则1：召唤物/岩造物的基本形式） */
function isNumericSummonKey(rawKey) {
  return /^(?:[^:]+::)?\d+$/.test(String(rawKey || ''));
}
/** 该状态“相关的战斗天赋组”：源动作天赋优先，其次是状态实际出现过的动作族对应的战斗天赋 */
function relevantCombatTks(di, srcFamily) {
  const out = [];
  const own = familyTalKeyOf(srcFamily);
  if (own) out.push(own);
  const fams = di._statusFamilies || new Set();
  for (const tk of COMBAT_TKS) {
    if (tk === own) continue;
    if (fams.has(tkFamilyOf(tk))) out.push(tk);
  }
  return out;
}
/**
 * v0.18 规则1：召唤物/岩造物（纯数字状态键）的确定性裁决。
 *   (1) 时间对得上的专门名称（源动作天赋优先，其次该状态出现过的其他战斗天赋；三档容差，唯一名字）；
 *   (2) 源动作天赋里的类别专用名（如“锅巴”“岩脊”“源水之滴”，同一天赋内唯一）；
 *   (3) 源动作天赋没有任何时间词条时：E/Q → 用该天赋名（安柏“爆弹玩偶”口径）；
 *   (4) 源动作天赋有“通用持续时间”且严格对上 → 用天赋名（须确认没有其他状态键对上这个时间）；
 *   (5) 其余 → 转「其他」、增益轴不显示（避免错误名称误导）。
 * 返回 { name, cat, source, via, tier, diff, tk, rule1Branch } 或 { skip:true, reason }。
 */
function pickSummonNumericName(di, meta, srcFamily, dur) {
  const kind = di._kindOfStatus;
  const kindCat = kind === 'shield' ? '护盾' : kind === 'gadget' ? '召唤物' : kind === 'construct' ? '岩造物' : null;
  const famTk = familyTalKeyOf(srcFamily);
  // (1) 时间对得上的专门名称：源动作天赋优先（弱证据窗口 ≤60 帧），其次该状态出现过的其他战斗天赋
  //     （放宽窗口 ≤30 帧）。召唤物/岩造物不适用规则2 的近邻容差，宁缺毋滥。
  const relTks = relevantCombatTks(di, srcFamily);
  for (let i = 0; i < relTks.length; i++) {
    const tk = relTks[i];
    const tol = i === 0 ? 'weak' : 'relaxed';
    const r = pickNameInTalent(di, tk, dur, tol);
    if (!r || !r.name) continue;
    return { name: r.name, cat: kindCat, source: 'summon', via: r.via, tier: r.tier, diff: r.diff, tk, rule1Branch: 'timeNamed' };
  }
  // (2) 源动作天赋的类别专用名（唯一）
  const kindName = pickKindNameFamily(di, kind, srcFamily);
  if (kindName) return { name: kindName, cat: kindCat, source: 'summon', via: 'kind', tier: null, diff: null, tk: famTk, rule1Branch: 'kindName' };
  // (3) 源动作天赋完全没有时间词条 → E/Q 直接用天赋名
  const famHasTime = !!(famTk && (di.candidates || []).some((c) => c.tk === famTk && c.frame > 0));
  const talentName = familyTalentNameOf(di, srcFamily);
  if (!famHasTime) {
    if ((srcFamily === 'skill' || srcFamily === 'burst') && talentName) {
      return { name: talentName, cat: kindCat, source: 'summon', via: null, tier: null, diff: null, tk: famTk, fallback: 'talent', rule1Branch: 'talentNoTime' };
    }
    return { skip: true, reason: 'summonNoTime' };
  }
  // (4) 通用“持续时间”严格对上（无名字）且没有其他状态键能对上这个时间 → 天赋名
  if (dur > 0 && famTk) {
    const genFrames = [...new Set(di.candidates.filter((c) => c.tk === famTk && c.frame > 0 && !c.name && Math.abs(c.frame - dur) <= NAME_TOL.strict).map((c) => c.frame))];
    for (const f of genFrames) {
      if (statusOtherKeyMatch(meta.gk, meta.uniqueKey, f, NAME_TOL.strict).length) continue;
      heuristic.genericDuration = (heuristic.genericDuration || 0) + 1;
      return { name: familyTalentNameOf(di, srcFamily), cat: kindCat, source: 'summon', via: null, tier: null, diff: null, tk: famTk, fallback: 'talent', generic: true, rule1Branch: 'genericStrict' };
    }
  }
  return { skip: true, reason: 'summonNoTime' };
}
/**
 * 规则2：近邻容差档（非召唤物/岩造物状态键的兜底）。用户第四轮复核把上限从 126 帧扩到 180 帧，
 * 并把“偏差 ≤ 源动作 animation_length（al）”明确为独立采信依据（动作内施加状态时计时起点差的合理解释）。
 * 条件（全部满足）：
 *   · 现有 Q54 三档 / 英文近差值 / 通用持续时间都没给出名字；
 *   · 词条时长**偏小**（candidate.frame < 状态时长），偏差 ≤ 180 帧（3s）；
 *   · 命中依据二选一：
 *       (a) 偏差 ≤ 源动作 animation_length（≤180）——状态在动作内施加，差多少都 ≤ 动作时长即可解释
 *           （夏洛蒂 charlotte-e 差 48 ≤ al 49 → 瞬时剪影；charlotte-hold-e 差 54 ≤ al 139 → 聚焦印象）；
 *       (b) 偏差 > 弱证据窗口（60 帧）且该词条时间没有其他状态键能严格对上——避免抢用别的状态的时间证据
 *           （爱可菲 escoffier-skill 差 118、al=35 但 1200 帧没有其他状态键对应；可莉 kleeq 差 146、无其他键对上 600 帧）；
 *   · 同一依据的窗口内名字唯一（多个名字=歧义，不采信）。
 * 该档排在 Q54 三档 / 英文近差值之后、英文远差值之前（优先级不变）。
 */
function pickNearMissName(di, meta, srcFamily, dur) {
  if (!(dur > 0)) return null;
  const groups = [];
  const famTk = familyTalKeyOf(srcFamily);
  if (famTk) groups.push({ tk: famTk, cat: familyCatOf(srcFamily) });
  groups.push({ tk: 'passive1', cat: 'T4' });
  groups.push({ tk: 'passive2', cat: 'T5' });
  const alCap = (meta.al || 0) > 0 ? Math.min(meta.al, NEAR_TOL) : 0;
  for (const g of groups) {
    const nearCands = di.candidates.filter((c) => c.tk === g.tk && c.frame > 0 && c.name &&
      c.frame < dur && (dur - c.frame) <= NEAR_TOL);
    if (!nearCands.length) continue;
    const alCands = alCap > 0 ? nearCands.filter((c) => (dur - c.frame) <= alCap) : [];
    const branch = alCands.length ? 'al' : 'key';
    const pickList = alCands.length ? alCands : nearCands.filter((c) => (dur - c.frame) > NAME_TOL.weak);
    if (!pickList.length) continue;
    const names = [...new Set(pickList.map((c) => c.name))];
    if (names.length !== 1) continue;   // 同组窗口歧义：不采信，继续看下一组
    const nm = names[0];
    const pick = pickList.find((c) => c.name === nm);
    const diff = dur - pick.frame;
    if (branch === 'key') {
      const keyOk = statusOtherKeyMatch(meta.gk, meta.uniqueKey, pick.frame, NAME_TOL.strict).length === 0;
      if (!keyOk) continue;
    }
    heuristic.nearMiss = (heuristic.nearMiss || 0) + 1;
    return {
      name: nm, cat: g.cat, source: 'near', via: pick.via === 'label' ? 'label' : 'desc',
      tier: 'near', diff, tk: g.tk, nearAl: meta.al || 0, nearBranch: branch,
    };
  }
  // (4') 通用“持续时间”条目也参与近邻容差：时长偏小且偏差 ≤ NEAR_TOL，偏差 ≤ 源动作 al 或该时间无其他状态键 → 天赋名。
  //     例：甘雨 Q 的通用“持续时间 15s”（900 帧）vs 数据 1022 帧、al=125；可莉 kleeq 900 帧 vs 数据 746 帧、
  //     600 帧无其他状态键对应（差 146 > al 139）→ 用 Q 天赋名「轰轰火花」、分类 Q。
  const genTk = familyTalKeyOf(srcFamily);
  if (genTk) {
    const genCands = di.candidates.filter((c) => c.tk === genTk && c.frame > 0 && !c.name &&
      c.frame < dur && (dur - c.frame) <= NEAR_TOL);
    const frames = [...new Set(genCands.map((c) => c.frame))];
    if (frames.length === 1) {
      const diff = dur - frames[0];
      const alOk = (meta.al || 0) > 0 && diff <= meta.al;
      const keyOk = statusOtherKeyMatch(meta.gk, meta.uniqueKey, frames[0], NAME_TOL.strict).length === 0;
      const tn = familyTalentNameOf(di, srcFamily);
      if ((alOk || keyOk) && tn) {
        heuristic.nearMiss = (heuristic.nearMiss || 0) + 1;
        heuristic.genericDuration = (heuristic.genericDuration || 0) + 1;
        return { name: tn, cat: familyCatOf(srcFamily), source: 'nearGeneric', via: null, tier: 'near', diff, tk: genTk, generic: true, nearBranch: alOk ? 'al' : 'key' };
      }
    }
  }
  return null;
}
/** 状态键 token 里不作为“效果名证据”的通用/机制词（nightsoul、bonus 等在每个天赋描述里都可能出现） */
const KEY_TOKEN_GENERIC = new Set([
  'nightsoul', 'blessing', 'bonus', 'buff', 'debuff', 'status', 'effect', 'state', 'stack', 'stacks',
  'duration', 'level', 'damage', 'mark', 'stance', 'mode', 'phase', 'reset', 'window', 'value',
]);
/**
 * 状态键 token ↔ 天赋英文正文的确定性匹配（用户第四轮复核意见4）。
 *   · 取 raw status_key 里 ≥4 字母的 token（`qiqi-talisman` → `talisman`；等于 gcsim 角色 key 的 token 不算），
 *     要求作为独立单词出现在某天赋（A/E/Q/T4/T5）的**英文正文**里；
 *   · 该天赋必须同时有“明确持续时间”证据（label 或正文里的持续N秒/lasts Ns，来自 candidates），
 *     且与数据时长在严格/放宽档容差内（≤30 帧）；
 *   · 唯一化：多个天赋都满足 token+时长时，优先“该天赋动作族确实出现在状态的出现动作族里”的候选，
 *     仍有多个不同天赋/名字 → 歧义，不采信（绝不编造）。
 *  例：七七 `qiqi-talisman`：Q 英文正文 “marking nearby opponents with a Fortune-Preserving Talisman”、
 *  15s=900 帧（E 也有 15s 但状态出现动作族是 burst）→ 用 Q 天赋名、分类 Q。
 */
function pickKeyTokenDescTalent(di, meta, dur) {
  if (!(dur > 0) || !di.talEn) return null;
  const k = String(meta.raw || '').replace(/^.*::/, '').toLowerCase();
  const gk = String(meta.gk || '').toLowerCase();
  const toks = [...new Set(k.split(/[^a-z]+/).filter((t) => t.length >= 4 && t !== gk && !gk.includes(t) &&
    !KEY_TOKEN_GENERIC.has(t)))];
  if (!toks.length) return null;
  const fams = di._statusFamilies || new Set();
  const found = [];
  for (const tk of TALENT_KEYS) {
    const en = di.talEn[tk];
    const enRaw = en && (en.descriptionRaw || en.description);
    if (!enRaw) continue;
    const text = stripRichText(enRaw);
    const token = toks.find((t) => new RegExp('\\b' + t + '\\b', 'i').test(text));
    if (!token) continue;
    const cands = (di.candidates || []).filter((c) => c.tk === tk && c.frame > 0 && Math.abs(c.frame - dur) <= NAME_TOL.relaxed);
    if (!cands.length) continue;
    const name = talentFallbackNameOf(di, tk);
    if (!name) continue;
    const diff = Math.min(...cands.map((c) => Math.abs(c.frame - dur)));
    found.push({ tk, cat: TK_CAT[tk], name, token, diff, tier: diff <= NAME_TOL.strict ? 'strict' : 'relaxed', fam: tkFamilyOf(tk) });
  }
  if (!found.length) return null;
  const inFam = found.filter((f) => f.fam && fams.has(f.fam));
  const pool = inFam.length ? inFam : found;
  const tks = [...new Set(pool.map((f) => f.tk))];
  if (tks.length !== 1) return null;   // 多个天赋都满足 token+时长 → 歧义，不采信
  const best = pool.filter((f) => f.tk === tks[0]).sort((a, b) => a.diff - b.diff)[0];
  heuristic.keyDesc = (heuristic.keyDesc || 0) + 1;
  return {
    name: best.name, cat: best.cat, source: 'keyDesc', via: 'desc', tier: best.tier,
    diff: best.diff, tk: best.tk, keyToken: best.token,
  };
}
function pickStatusName(di, srcFamily, dur, inf, meta) {
  const familyCat = familyCatOf(srcFamily);
  const familyTalKey = familyTalKeyOf(srcFamily);
  const talentName = familyTalentNameOf(di, srcFamily);
  const kind = di._kindOfStatus;
  const passiveOrder = [['passive1', 'T4'], ['passive2', 'T5']];
  let enCandsCache = null;
  const enCands = () => {
    if (enCandsCache === null) enCandsCache = enCandidateList(di, dur, 3);
    return enCandsCache;
  };
  const ret = (obj) => Object.assign({ enCandidates: enCands() }, obj);
  // 0) v0.18 规则6：infinite / 0 时长不做名称复核（展示口径不变：沿用旧命名路径，复核表标“无需复核”）
  // 1) v0.18 规则1：纯数字召唤物/岩造物键 → 独立确定性裁决（0/∞ 时长不参与，保持旧口径；
  //    源动作未知（families 为空/other）时不裁决，沿用旧命名路径）
  if ((kind === 'gadget' || kind === 'construct') && isNumericSummonKey(meta.raw) && dur > 0 && !inf && srcFamily !== 'other') {
    const s = pickSummonNumericName(di, meta, srcFamily, dur);
    if (s && !s.skip) return ret(s);
    return ret({ name: '', cat: '其他', source: 'summon', via: null, tier: null, diff: null, tk: familyTalKey, hide: true, rule1Branch: 'noTime' });
  }
  // 2) 护盾/召唤物/岩造物：本天赋里的类别名最可信（类别名不参与“时长 ↔ 名称”容差）
  if (kind) {
    const nm = pickKindNameFamily(di, kind, srcFamily);
    if (nm) return ret({ name: nm, cat: familyCat || '其他', source: 'kind', via: 'kind', tier: null, diff: null, tk: familyTalKey });
  }
  // 3) Q54 三档名称（v0.13 行为，保持）
  const normal = pickNameByTiers(di, srcFamily, dur);
  // 4) 英文对照 / 近邻容差 / 通用持续时间的先后（v0.18）：
  //    · 英文**近**差值精确匹配（≤60 帧）优先；
  //    · 规则3「通用持续时间严格对上」挡在“近邻容差”与“英文远差值精确匹配”之前
  //      （abundance-amulet：E 自身“持续时间”6s 严格对上 → 天赋名「雷影剑」，不被远差值「丰穰勾玉」覆盖；
  //      胡桃 paramita：E 的“持续时间 9s”通用词条严格对上 → 天赋名，不被 74 帧外的「血梅香」贴错）；
  //    · 近邻容差（规则2）只在 Q54 + 通用严格档都拿不到名字时采信；
  //    · 英文远差值精确匹配（🟡英文对照）放在最后。
  let enNear = null, enFar = null;
  if (dur > 0 && !di._cHint && (!normal || normal.ambiguous)) {
    const en = pickNameByKeyEn(di, dur);
    if (en) {
      if (en.diff <= NAME_TOL.weak) enNear = en;
      else if (!kind) enFar = en;   // 实体类不吃英文远差值（类别名/回退优先）
    }
  }
  if (enNear) {
    heuristic.enMatch = (heuristic.enMatch || 0) + 1;
    return ret({
      name: enNear.name, cat: enNear.cat, source: 'en', via: 'label',
      tier: enNear.diff <= NAME_TOL.strict ? 'strict' : enNear.diff <= NAME_TOL.relaxed ? 'relaxed' : 'weak',
      diff: enNear.diff, tk: enNear.tk, enName: enNear.enName, enScore: enNear.score,
      prevName: normal ? normal.name : '', prevCat: normal ? normal.cat : '',
    });
  }
  // Q54 已给出且无歧义 → 直接采信（后面各档只在“没名字/有歧义”时介入）
  if (normal && !normal.ambiguous) return ret(normal);
  // 5) 类别名跨天赋兜底（实体类；对方天赋必须也有该时长的严格证据）
  if (kind) {
    const nm = pickKindNameCross(di, kind, srcFamily, dur);
    if (nm) {
      heuristic.kindMatch++;
      return ret({ name: nm, cat: familyCat || '其他', source: 'kind', via: 'kind', tier: null, diff: null, tk: null });
    }
  }
  // 6) 双 E/Q 词条（v0.14 Q56③；实体类与 C 命座行不在本规则内）
  if (!kind && !di._cHint && dur > 0) {
    const dual = pickDualCombatName(di, dur, srcFamily);
    if (dual) { heuristic.dualMatch = (heuristic.dualMatch || 0) + 1; return ret(dual); }
  }
  // 7) 通用“持续时间”= 天赋名（v0.14 Q56②；v0.18 提到近邻容差/英文远差值之前）
  if (!di._cHint && !kind) {
    const gen = genericDurationFallback(di, srcFamily, dur);
    if (gen) return ret(gen);
  }
  // 8) v0.18 规则2：近邻容差档
  if (dur > 0 && !di._cHint && !normal) {
    const near = pickNearMissName(di, meta, srcFamily, dur);
    if (near) return ret(near);
  }
  // 9) 英文远差值精确匹配（🟡英文对照，规则2 拿不到名字时才采信）
  if (enFar) {
    heuristic.enMatch = (heuristic.enMatch || 0) + 1;
    return ret({
      name: enFar.name, cat: enFar.cat, source: 'en', via: 'label', tier: 'far',
      diff: enFar.diff, tk: enFar.tk, enName: enFar.enName, enScore: enFar.score,
      prevName: normal ? normal.name : '', prevCat: normal ? normal.cat : '',
    });
  }
  // 10) 用户第四轮复核意见4：状态键 token ↔ 天赋英文正文（token ≥4 字母 + 该天赋明确持续时间严格/放宽对上）。
  //     放在所有“时长 ↔ 名称”档与英文对照之后、回退天赋名之前：只在常规证据都拿不到名字时兜底，
  //     避免覆盖已确认的标签/正文/英文对照结论。例：qiqi-talisman → Q 天赋名（Fortune-Preserving Talisman，900 帧 = 15s）；
  //     多天赋都满足 token+时长时优先“动作族出现在该状态的出现动作族里”的候选，仍有歧义不采信；实体类不参与。
  if (dur > 0 && !di._cHint && !kind && (!normal || normal.ambiguous)) {
    const kd = pickKeyTokenDescTalent(di, meta, dur);
    if (kd) return ret(kd);
  }
  if (normal) return ret(normal);
  // 7) 有严格档时长证据但名字无法确定 → 回退该天赋名（旧版行为，类别不变）
  if (dur > 0) {
    if (familyTalKey && talentHasEvidence(di, familyTalKey, dur)) {
      heuristic.talentMatch++;
      return ret({ name: talentName, cat: familyCat, source: 'fallback', via: null, tier: null, diff: null, tk: familyTalKey, fallback: 'talent' });
    }
    for (const [key, cat] of passiveOrder) {
      if (!talentHasEvidence(di, key, dur)) continue;
      heuristic.passiveMatch++;
      return ret({ name: talentFallbackNameOf(di, key), cat, source: 'fallback', via: null, tier: null, diff: null, tk: key, fallback: 'talent' });
    }
  }
  if (talentName) {
    heuristic.fallbackTalent++;
    // 旧口径：来源动作族未知（other）的被动兜底不计入 durMismatch，保持口径可比
    if (srcFamily !== 'other') heuristic.durMismatch++;
    return ret({ name: talentName, cat: familyCat || '其他', source: 'fallback', via: null, tier: null, diff: null, tk: null, fallback: 'talent' });
  }
  heuristic.fallbackName++;
  return ret({ name: '', cat: '其他', source: 'fallback', via: null, tier: null, diff: null, tk: null, fallback: 'char' });
}
// 状态命名复核记录（Q54/Q56 复核表用）：uniqueKey -> { method, tier, via, diff, tk, candidates, ... }
//   method: 'label' | 'desc' | 'kind' | 'cons' | 'generic' | 'dual' | 'fallbackTalent' | 'fallbackChar' | 'icd'
//   tier  : 'strict' | 'relaxed' | 'weak' | 'far' | null
const statusNameRecords = new Map();
// 名称证据档计数（写进 TL_META.stats.statusNaming.via）：六类之和 = 状态总数（含 ICD/C/类别名）
// v0.18：新增 near（规则2 近邻容差档）；用户第四轮复核：新增 key（a1/a4 状态键强证据档）
const namingViaCount = { strict: 0, relaxed: 0, weak: 0, near: 0, key: 0, fallback: 0 };
function bumpNamingVia(tier) {
  if (tier === 'strict' || tier === 'relaxed' || tier === 'weak') namingViaCount[tier]++;
  else if (tier === 'near') namingViaCount.near++;
  else if (tier === 'key') namingViaCount.key++;
  else namingViaCount.fallback++;
}
/** 把最终名字归类成复核表里的“名称来源”（标签/正文/类别名/命座名/通用持续时间/双E/Q/天赋回退/角色回退/内置冷却） */
function namingRecordOf(di, meta, kind, cm, n, source, picked, srcFamily) {
  const talNames = [di.tal.a, di.tal.e, di.tal.q, di.tal.t4, di.tal.t5];
  const rec = { method: 'fallbackTalent', tier: null, via: null, diff: null, tk: null, candidates: [], generic: false, dual: false };
  if (kind === 'icd') { rec.method = 'icd'; return rec; }
  if (cm && di.cnames[cm[1]] && n === di.cnames[cm[1]]) { rec.method = 'cons'; return rec; }
  if (picked && picked.via === 'kind' && n === picked.name) { rec.method = 'kind'; return rec; }
  if (picked && picked.source === 'en' && n === picked.name) {
    rec.method = 'label';
    rec.tier = picked.tier; rec.diff = picked.diff; rec.tk = picked.tk;
    rec.enName = picked.enName; rec.enScore = picked.enScore; rec.enMatched = true;
    rec.prevName = picked.prevName || '';
    rec.ambiguousNames = picked.enCandidates && picked.enCandidates.length > 1
      ? [...new Set(picked.enCandidates.map((c) => c.name))] : null;
    return rec;
  }
  if (picked && picked.source === 'keyDesc' && n === picked.name) {
    rec.method = 'keyDesc';
    rec.tier = picked.tier;
    rec.diff = picked.diff;
    rec.tk = picked.tk;
    rec.keyToken = picked.keyToken;
    return rec;
  }
  if (picked && picked.source === 'dual' && n === picked.name) {
    rec.method = 'dual';
    rec.tier = picked.tier; rec.diff = picked.diff; rec.tk = picked.tk; rec.dual = true;
    return rec;
  }
  if (picked && picked.via && picked.tier && n === picked.name) {
    rec.method = picked.via === 'label' ? 'label' : 'desc';
    rec.tier = picked.tier;
    rec.diff = picked.diff;
    rec.tk = picked.tk;
    // 严格档沿用旧版“多个标签同名时长 → 取先出现者”的确定性口径（v0.14 用英文对照消歧）。
    if (picked.ambiguous && picked.ambiguous.length > 1) rec.ambiguousNames = picked.ambiguous;
    const enRef = (di.candidates || []).find((c) => c.tk === picked.tk && c.name === n && c.enName && c.frame > 0);
    if (enRef) { rec.enName = enRef.enName; rec.enScore = keyEnScore(meta.raw, enRef.enName); }
    return rec;
  }
  // 通用“持续时间”= 天赋名（v0.14 Q56②）：名字是天赋名，但来源是“该天赋只有通用时长证据”
  if (picked && picked.generic && n === picked.name) {
    rec.method = 'generic';
    rec.generic = true;
    rec.tk = picked.tk;
    return rec;
  }
  if (talNames.includes(n)) { rec.method = 'fallbackTalent'; }
  else if (String(n).endsWith('·状态')) rec.method = 'fallbackChar';
  // 最近的带名字文本候选（不过滤绝对错误基准）：供复核表判定 ⛔绝对离谱
  rec.nearest = null;
  if (meta.dur > 0) {
    for (const c of (di.candidates || [])) {
      if (!(c.frame > 0) || !c.name) continue;
      const d = Math.abs(c.frame - meta.dur);
      if (!rec.nearest || d < rec.nearest.diff) rec.nearest = { name: c.name, frame: c.frame, diff: d, tk: c.tk, via: c.via };
    }
  }
  return rec;
}
/** 复核表“分类依据”列（v0.14 Q56）：实体kind / 状态键 cN / 状态键 e·q / 天赋词条label / 天赋正文desc /
 *  源动作启发式；英文对照、双 E/Q、通用持续时间在名称来源/结论列另有标注。
 *  优先级按“名称/分类最终来源”：英文对照命中 → 英文对照（可附键名 e·q 提示）；双 E/Q → 双E/Q词条；
 *  状态键硬分类生效 → 状态键 e·q；实体/C 最高优先；其余沿用标签/正文/源动作启发式。 */
function classificationBasisOf(kindCat, cm, hint, picked, rec, cat) {
  if (rec && rec.userOther) return '用户口径（转其他）';
  if (cm) return '状态键 cN';
  if (picked && picked.a1a4) return '状态键 a1/a4（强证据）';
  if (kindCat) return picked && picked.rule1Hide ? '规则1召唤物裁决' : '实体kind';
  if (rec && rec.rule5) return rec.rule5 === 'short' ? '规则5（短于天赋最短明确时长）' : '规则5（偏差过大且无可信名称）';
  if (picked && picked.source === 'summon') return '规则1召唤物裁决';
  if (hint.hardCat && hint.hardCat === cat && rec && rec.catChanged) return '状态键 e·q';
  if (picked && picked.source === 'keyDesc') return '状态键 token·英文正文';
  if (picked && (picked.source === 'near' || picked.source === 'nearGeneric')) return '近邻容差（≤180 帧）';
  if (picked && picked.source === 'en') {
    return hint.hardCat && hint.hardCat === cat ? '英文对照（键名 e·q）' : '英文对照';
  }
  if (picked && picked.source === 'dual') return '双E/Q词条';
  if (rec.method === 'generic') return '天赋词条label';
  if (rec.method === 'label') return '天赋词条label';
  if (rec.method === 'desc') return '天赋正文desc';
  if (rec.method === 'near') return '近邻容差（≤180 帧）';
  if (rec.method === 'keyDesc') return '状态键 token·英文正文';
  return '源动作启发式';
}
/** 复核表的“文本候选”：离状态时长最近的带名字候选（最多 2 条；不按绝对错误基准过滤，超出基准的也列出来，
 *  结论列标 ⛔绝对离谱，方便人工确认“为什么没采信”）。采信的名字若不在最近的 2 条里，强制补进来，
 *  保证任何采信都能追溯到候选与差值帧。 */
function reviewCandidateList(di, meta, kind, picked) {
  const dur = meta.dur;
  const out = [];
  if (dur > 0) {
    const named = (di.candidates || [])
      .filter((c) => c.frame > 0 && c.name)
      .map((c) => ({ name: c.name, frame: c.frame, diff: Math.abs(c.frame - dur), via: c.via, tk: c.tk }))
      .sort((a, b) => a.diff - b.diff || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.frame - b.frame);
    const seen = new Set();
    for (const c of named) {
      const k = c.name + '|' + c.frame;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
  }
  if (!out.length && picked && picked.via === 'kind') {
    const seen = new Set();
    for (const x of ((di.kindNames && di.kindNames[kind]) || [])) {
      if (seen.has(x.name)) continue;
      seen.add(x.name);
      out.push({ name: x.name, frame: null, diff: null, via: 'kind', tk: x.tk });
    }
  }
  const top = out.slice(0, 2);
  // 采信的名字必须出现在候选列（否则人工无法追溯）：不在前 2 条时强制补到最前面
  if (dur > 0 && picked && picked.name && picked.tier && !top.some((c) => c.name === picked.name)) {
    const adj = (di.candidates || []).find((c) => c.tk === picked.tk && c.name === picked.name && c.frame > 0);
    if (adj) {
      top.unshift({ name: adj.name, frame: adj.frame, diff: Math.abs(adj.frame - dur), via: adj.via, tk: adj.tk });
      top.length = Math.min(top.length, 2);
    }
  }
  return top;
}
/** 该状态最近的有名文本候选差值（帧；没有候选返回 Infinity） */
function nearestNamedDiff(di, dur) {
  let best = Infinity;
  if (!(dur > 0)) return best;
  for (const c of (di.candidates || [])) {
    if (!(c.frame > 0) || !c.name) continue;
    const d = Math.abs(c.frame - dur);
    if (d < best) best = d;
  }
  return best;
}
/** v0.18 规则4：gcsim 直接采用“A+B”计算结果的时长不做语义推导，但复核表要能追溯。
 *  条件：采信的是英文远差值精确匹配（🟡英文对照），且状态时长 ≈ 该词条时长 + 另一天赋“延长/增加N秒”。
 *  例：达达利亚 riptide 1080 帧 = combat1「断流」10s（600）+ passive1「断流效果的持续时间延长8秒」（480）。
 *  返回可追溯文案；不满足返回 ''（仅标注，不改变名称/分类）。 */
function aPlusBEvidence(di, dur, picked) {
  if (!(dur > 0) || !picked || picked.tier !== 'far' || !picked.tk || !picked.name) return '';
  const base = (di.candidates || []).find((c) => c.tk === picked.tk && c.name === picked.name && c.frame > 0);
  if (!base) return '';
  for (const x of (di.extDurs || [])) {
    if (x.tk === picked.tk) continue;
    if (Math.abs(base.frame + x.frames - dur) <= NAME_TOL.strict) {
      return 'A+B 合成时长（' + picked.name + '@' + base.frame + '帧[' + picked.tk + '] + ' + x.text +
        '[' + x.tk + ' ' + x.frames + '帧] = ' + (base.frame + x.frames) + '帧，数据 ' + dur + ' 帧；保留名称，不做语义推导）';
    }
  }
  return '';
}
function buildStatusDictionary() {
  const statuses = {};
  const nameStat = { total: 0, effect: 0, talent: 0, cons: 0, char: 0 };
  const sourceStat = { talent: 0, passive: 0, kind: 0, cross: 0, cons: 0, en: 0, dual: 0, near: 0, summon: 0, keyDesc: 0, fallbackTalent: 0, fallbackChar: 0 };
  for (const uniqueKey of statusKeys) {
    const meta = statusMeta.get(uniqueKey) || { gk: '', raw: uniqueKey, kind: 'status', dur: 0, inf: false, srcAction: '', al: 0, multi: false };
    meta.uniqueKey = uniqueKey;
    const di = dbInfoByGk.get(meta.gk) || { name: meta.gk, tal: {}, cnames: {}, candidates: [], kindNames: { shield: [], gadget: [], construct: [] } };
    const kind = TL_KINDS.includes(meta.kind) ? meta.kind : 'status';
    const kindCat = kind === 'shield' ? '护盾' : kind === 'gadget' ? '召唤物' : kind === 'construct' ? '岩造物' : null;
    const srcFamily = familyOfAction(meta.srcAction);
    const hint = statusKeyHint(meta.raw);
    // C1–C6：扩展扫描（-cN / 词尾 cN / 括号 cN / 空格 cN）统一走 cm；具体分类在下面 cat 分支处理
    const cm = hint.cN ? ['', hint.cN] : null;
    const cScanExtended = !!(cm && !/(?:^|[-_])c[1-6](?:[-_]|$)/i.test(hint.raw));
    // a1/a4 强证据（结尾且无尾缀）；C 命座优先级更高，护盾/召唤物/岩造物实体键与 ICD 除外
    const hardA = (hint.strongA1A4 && !cm && !kindCat && kind !== 'icd') ? hint.strongA1A4 : null;
    di._kindOfStatus = kindCat ? kind : null;
    di._statusRawKey = meta.raw;
    di._statusFamilies = (statusFamiliesByGk.get(meta.gk) || new Map()).get(meta.raw) || new Set();
    di._cHint = !!cm;
    const picked = pickStatusName(di, srcFamily, meta.dur, meta.inf, meta);
    di._kindOfStatus = null;
    di._cHint = false;
    let cat, n, source;
    if (kind === 'icd') {
      cat = '其他';
      n = di.name + '·内置冷却';
      source = 'cons'; // ICD 不参与增益轴显示（仅 status_contexts 引用），保持原样
    } else if (picked.hide) {
      // v0.18 规则1：召唤物/岩造物没有时间严格对应的名称 → 「其他」（增益轴不显示，避免错误名称误导）
      cat = '其他';
      n = picked.name || familyTalentNameOf(di, srcFamily);
      source = 'summon';
    } else if (cm) {
      // C1–C6 硬分类（优先级高于实体 kind：Bubbly Shield (C2) / Traveler (Hydro) C4 等命座护盾键按命座处理）
      heuristic.consCat++;
      cat = 'C' + cm[1];
      n = di.cnames[cm[1]] || picked.name;
      source = 'cons';
    } else if (kindCat) {
      cat = kindCat;
      n = picked.name;
      source = picked.source;
    } else {
      cat = picked.cat || '其他';
      n = picked.name;
      source = picked.source;
    }
    // v0.18 规则5：剩余效果的时间偏差太大/没有可采信名称/短于该角色所有天赋明确写出的时间 → 「其他」、不显示。
    //   · short    ：持续时间 < 该角色 5 个天赋里“明确写出的持续时间”的最小值（即使有名字/键名分类也转其他）；
    //   · deviation：名称只是回退天赋名（没有时长证据）+ 最近的有名候选偏差 > 360 帧 + 状态键也没有分类提示。
    //   C 命座行（时间来自命座说明）、实体类（护盾/召唤物/岩造物，规则1 单独裁决）与 ICD 不参与本规则。
    let rule5 = null;
    if (kind !== 'icd' && !cm && !kindCat && !hardA && meta.dur > 0 && !meta.inf) {
      const explicitMin = di.explicitDurMin || 0;
      // 通用持续时间（picked.generic）是 Q56② 认可的“可信名称”，不算回退天赋名
      const isFallbackTalent = source === 'fallback' && picked.fallback === 'talent' && !picked.generic;
      if (explicitMin > 0 && meta.dur < explicitMin) rule5 = 'short';
      // deviation 需有“可比对的明确时间”才有意义：该角色没有任何明确持续时间时，回退天赋名是唯一可用名称，不判偏差过大
      else if (explicitMin > 0 && isFallbackTalent && !hint.hardCat && !hint.weakCat && !hint.cN && nearestNamedDiff(di, meta.dur) > RULE5_DEV_TOL) rule5 = 'deviation';
      if (rule5) { cat = '其他'; heuristic.rule5 = (heuristic.rule5 || 0) + 1; }
    }
    // v0.14 Q56⑤ / 规则 13：状态键硬分类（-e/-skill → E、-q/-burst → Q；实体类与 C 命座行不参与）
    let hardCatApplied = false;
    if (!rule5 && !kindCat && !cm && !hardA && kind !== 'icd' && hint.hardCat && cat !== hint.hardCat) {
      hardCatApplied = true;
      heuristic.catChanges = (heuristic.catChanges || 0) + 1;
      catChangeRecords.push({ key: uniqueKey, role: di.name, from: cat, fromName: n, to: hint.hardCat, raw: hint.raw });
      cat = hint.hardCat;
      // 名字若还是“旧家族天赋名”的回退，改挂到硬分类对应家族的天赋名，避免出现“Q 类别配普通攻击天赋名”
      if (source === 'fallback' && picked.fallback === 'talent' && n && n === familyTalentNameOf(di, srcFamily)) {
        const newTk = hint.hardCat === 'E' ? 'combat2' : 'combat3';
        const nm = talentFallbackNameOf(di, newTk);
        if (nm && nm !== n) {
          nameChangeRecords.push({ key: uniqueKey, role: di.name, from: n, to: nm, raw: hint.raw });
          n = nm;
        }
      }
    }
    // 用户第四轮复核意见2：状态键以 -a1 / -a4 结尾（且没有尾缀）→ 强证据，分类固定 T4/T5、名称取对应被动天赋名。
    //   覆盖 label/正文/回退/规则5 结论（“即使时长很短或没扫出来也照常采信”）；C 命座优先级更高、实体键除外（见 hardA 定义）。
    if (hardA) {
      const atk = hardA === 'T4' ? 'passive1' : 'passive2';
      const nm = talentFallbackNameOf(di, atk);
      if (nm) {
        const beforeCat = cat, beforeName = n;
        cat = hardA;
        n = nm;
        source = 'fallback';
        picked.a1a4 = hardA;
        heuristic.a1a4 = (heuristic.a1a4 || 0) + 1;
        if (beforeCat === hardA && beforeName === n) heuristic.a1a4Same = (heuristic.a1a4Same || 0) + 1;
        a1a4Records.push({ key: uniqueKey, role: di.name, raw: hint.raw, cat: hardA, tk: atk, fromCat: beforeCat, fromName: beforeName, toCat: cat, toName: n });
      }
    }
    // C1–C6 扩展扫描命中（不规范命名状态键）：记录清单供复核表/报告人工核对
    if (cScanExtended && cm) {
      cScanRecords.push({ key: uniqueKey, role: di.name, raw: hint.raw, cat: 'C' + cm[1], name: n });
      heuristic.cScanExtended = (heuristic.cScanExtended || 0) + 1;
    }
    if (!CATS.includes(cat)) cat = '其他';
    if (!n || GENERIC_STATUS_NAMES.has(String(n))) { n = familyTalentNameOf(di, srcFamily) || di.name + '·' + (cat === '其他' ? '状态' : cat); }
    if (!n || /^[A-Za-z0-9_\-: ]+$/.test(String(n))) n = di.name + '·' + cat;
    // v0.18 用户复核确认覆盖（tools/timeline_name_overrides.json）：命中后覆盖 cat/name（只改显示口径）
    let ovRec = null;
    const ov = NAME_OVERRIDES.get(String(meta.gk) + '\u0000' + String(meta.raw));
    if (ov) {
      const beforeCat = cat, beforeName = n;
      if (ov.cat && CATS.includes(ov.cat)) cat = ov.cat;
      if (ov.name) n = String(ov.name);
      if (!CATS.includes(cat)) cat = '其他';
      ovRec = {
        key: uniqueKey, role: di.name, gk: meta.gk, raw: meta.raw,
        beforeCat, beforeName, afterCat: cat, afterName: n,
        status: ov.status, evidence: ov.evidence || '', confirmedAt: ov.confirmedAt || '',
        changed: beforeCat !== cat || beforeName !== n,
      };
      overrideRecords.push(ovRec);
      if (ov.status === 'confirmed') heuristic.overrideConfirmed = (heuristic.overrideConfirmed || 0) + 1;
      else heuristic.overridePending = (heuristic.overridePending || 0) + 1;
    }
    // v0.21 收尾：用户明确确认「转其他、不显示」的状态键（otherEntries）→ 分类固定「其他」
    let otherOv = null;
    const ovOther = NAME_OTHER_OVERRIDES.get(String(meta.gk) + '\u0000' + String(meta.raw));
    if (!ov && ovOther) {
      otherOv = {
        key: uniqueKey, role: di.name, gk: meta.gk, raw: meta.raw,
        beforeCat: cat, beforeName: n, evidence: ovOther.evidence || '', confirmedAt: ovOther.confirmedAt || '',
        changed: cat !== '其他',
      };
      cat = '其他';
      otherRecords.push(otherOv);
    }
    const obj = { n: String(n), kind, dur: Math.max(0, meta.dur | 0), src: srcFamily, cat, multi: ['shield', 'gadget', 'construct'].includes(kind) };
    if (meta.inf) obj.inf = true;
    statuses[uniqueKey] = obj;
    // Q54/Q56 复核记录：名称来源 + 证据档 + 分类依据 + 英文/键名证据 + 候选（表格生成用；与最终名字逐条对应）
    const rec = namingRecordOf(di, meta, kind, cm, obj.n, source, picked, srcFamily);
    rec.candidates = reviewCandidateList(di, meta, kind, picked);
    rec.enCandidates = picked.enCandidates || [];
    rec.keyHint = hint;
    rec.finalCat = obj.cat;
    // v0.18：规则1（召唤物裁决）/ 规则5（转其他）/ 规则6（0 或 ∞ 无需复核）的复核记录
    rec.rule1Branch = picked.rule1Branch || '';
    rec.rule1Hide = !!picked.hide;
    rec.rule5 = rule5 || '';
    rec.noReview = !!(meta.inf || !(meta.dur > 0));
    rec.nearMiss = picked.source === 'near';
    if (picked.hide) { rec.method = 'rule1Other'; rec.tier = null; rec.via = null; }
    else if (picked.source === 'summon') {
      if (picked.rule1Branch === 'timeNamed') rec.method = rec.method;   // 名称来源保持标签/正文
      else if (picked.rule1Branch === 'kindName') rec.method = 'kind';
      else if (picked.rule1Branch === 'genericStrict') { rec.method = 'generic'; rec.generic = true; }
      else if (picked.rule1Branch === 'talentNoTime') { rec.method = 'summonTalent'; rec.tier = null; rec.via = null; }
    }
    if (picked.source === 'near') { rec.method = 'near'; rec.tier = 'near'; }
    if (picked.source === 'nearGeneric') { rec.method = 'generic'; rec.generic = true; rec.tier = 'near'; rec.via = null; rec.nearMiss = true; }
    if (rule5) { rec.method = rule5 === 'short' ? 'rule5Short' : 'rule5Dev'; rec.tier = null; rec.via = null; }
    // 用户第四轮复核：a1/a4 强证据档 / C1–C6 扩展扫描命中 / 状态键 token ↔ 英文正文的复核记录
    if (hardA) {
      rec.method = 'a1a4'; rec.tier = 'key'; rec.via = null; rec.diff = null;
      rec.tk = hardA === 'T4' ? 'passive1' : 'passive2'; rec.a1a4 = hardA; rec.nearMiss = false; rec.rule5 = '';
    }
    if (cm) { rec.cScan = 'C' + cm[1]; if (cScanExtended) rec.cScanExtended = true; }
    if (picked.source === 'keyDesc') {
      rec.method = 'keyDesc'; rec.tier = picked.tier; rec.via = 'desc'; rec.diff = picked.diff; rec.tk = picked.tk; rec.keyToken = picked.keyToken;
    }
    // v0.18 用户复核确认覆盖：结论/重点复核标记以用户口径为准
    if (ovRec) {
      rec.userOverride = ovRec.status;
      rec.userEvidence = ovRec.evidence;
      rec.userConfirmedAt = ovRec.confirmedAt;
      rec.conclusionOverride = ovRec.status === 'confirmed' ? '✅（用户复核确认）' : '⚠️新增数据待复核（用户确认）';
      rec.needOverride = ovRec.status === 'pending';
      rec.method = ovRec.status === 'confirmed' ? 'userConfirmed' : 'userPending';
      rec.tier = null; rec.via = null;
    }
    // v0.21 收尾：用户明确确认「转其他、不显示」（otherEntries）→ 结论固定「⬛转其他」、不计入重点复核。
    if (otherOv) {
      rec.userOther = true;
      rec.userOtherEvidence = otherOv.evidence;
      rec.userOtherConfirmedAt = otherOv.confirmedAt;
      rec.method = 'userOther';
      rec.tier = null; rec.via = null;
    }
    // v0.18 规则4：A+B 合成时长的追溯标注（不改变名称/分类）
    rec.aPlusB = aPlusBEvidence(di, meta.dur, picked);
    // 若不采用英文/双E-Q 等附加规则时的“基线分类”（= 按源动作族启发式），用于统计英文对照改挂条数
    rec.baseCat = familyCatOf(srcFamily) || '其他';
    if (!kindCat && !cm && kind !== 'icd' && hint.weakCat && obj.cat !== hint.weakCat) {
      rec.keyHintConflict = hint.weakCat;
    }
    if (hardCatApplied && !otherOv) rec.catChanged = true;
    rec.catBasis = classificationBasisOf(kindCat, cm, hint, picked, rec, obj.cat);
    statusNameRecords.set(uniqueKey, rec);
    bumpNamingVia(rec.tier);
    // 最终名字的归类（统计“回退天赋名”的真实条数，供自检/报告使用）。
    // 用 di.tal / di.cnames 判定，与复核表的名称来源口径一致：旅行者隐藏条目的 di.name 是“旅行者”
    // 而不是 TL_CHARS 的 key（如 '旅行者（火）'），旧写法查 tlChars[di.name] 会拿不到天赋名，
    // 把旅行者隐藏条目的“回退天赋名”误计成 effect（v0.13 修正：effect 100→89、talent 215→226）。
    nameStat.total++;
    const talNames = [di.tal.a, di.tal.e, di.tal.q, di.tal.t4, di.tal.t5];
    if (cm && di.cnames[cm[1]] && obj.n === di.cnames[cm[1]]) nameStat.cons++;
    else if (talNames.includes(obj.n)) nameStat.talent++;
    else if (String(obj.n).endsWith('·状态')) nameStat.char++;
    else nameStat.effect++;
    const srcKey = source === 'fallback' ? (talNames.includes(obj.n) ? 'fallbackTalent' : 'fallbackChar') : source;
    if (sourceStat[srcKey] !== undefined) sourceStat[srcKey]++;
    else sourceStat.fallbackChar++;
    if (process.env.JSONAF_DEBUG_STATUS && process.env.JSONAF_DEBUG_STATUS.split(',').includes(uniqueKey)) {
      console.error('[DBG] ' + uniqueKey + ' ' + JSON.stringify({
        gk: meta.gk, kind, dur: meta.dur, inf: meta.inf, srcAction: meta.srcAction, srcFamily,
        name: obj.n, cat, source, tier: rec.tier, diff: rec.diff, method: rec.method,
        catBasis: rec.catBasis, enName: rec.enName || null, enScore: rec.enScore === undefined ? null : rec.enScore,
        keyHintConflict: rec.keyHintConflict || null, hardCatApplied,
        near: (di.candidates || []).filter((c) => c.frame > 0 && Math.abs(c.frame - meta.dur) <= NAME_TOL.weak),
        kindNames: di.kindNames,
      }));
    }
  }
  // v0.14 新增统计（Q56）：英文对照命中数 / 通用持续时间数 / 键名冲突数 / 分类变化数（+ 双 E/Q 词条数）
  // 分类变化总数 = 状态键 e/q 硬分类（catChanges）+ 双 E/Q 词条（dualCombat）+ 英文对照改挂（englishCatMove；
  // 最终分类 ≠ 按源动作族启发式得到的基线分类的英文对照行，当前 7 条）。
  const recStat = { enMatch: 0, genericDuration: 0, dualCombat: 0, keyConflict: 0, catChanges: 0, englishCatMove: 0, catChangeTotal: 0, methods: {},
    nearMiss: 0, rule1: { timeNamed: 0, kindName: 0, talentNoTime: 0, genericStrict: 0, noTime: 0 }, rule5: { short: 0, deviation: 0 }, noReview: 0, convertedOther: 0,
    a1a4: 0, a1a4Same: 0, keyDesc: 0, cScanExtended: 0,
    userConfirmed: 0, userPending: 0, userOther: 0, overrideChanged: 0, overrideMismatch: [], otherMismatch: [] };
  for (const rec of statusNameRecords.values()) {
    if (rec.enMatched) recStat.enMatch++;
    if (rec.generic) recStat.genericDuration++;
    if (rec.dual) recStat.dualCombat++;
    if (rec.keyHintConflict) recStat.keyConflict++;
    if (rec.catChanged) recStat.catChanges++;
    if (rec.enMatched && rec.baseCat && rec.finalCat && rec.finalCat !== rec.baseCat) recStat.englishCatMove++;
    recStat.methods[rec.method] = (recStat.methods[rec.method] || 0) + 1;
    if (rec.nearMiss) recStat.nearMiss++;
    if (rec.a1a4) recStat.a1a4++;
    if (rec.keyToken) recStat.keyDesc++;
    if (rec.cScanExtended) recStat.cScanExtended++;
    if (rec.rule1Branch) recStat.rule1[rec.rule1Branch] = (recStat.rule1[rec.rule1Branch] || 0) + 1;
    if (rec.rule5) recStat.rule5[rec.rule5]++;
    if (rec.noReview && !rec.userOverride && !rec.userOther) recStat.noReview++;
    if (rec.rule1Hide || rec.rule5 || rec.userOther) recStat.convertedOther++;
    if (rec.userOverride === 'confirmed') recStat.userConfirmed++;
    if (rec.userOverride === 'pending') recStat.userPending++;
    if (rec.userOther) recStat.userOther++;
  }
  // 覆盖表命中明细：规则输出与用户口径是否一致（不一致的以用户口径为准，报告里说明）
  recStat.a1a4Same = a1a4Records.filter((r) => r.fromCat === r.toCat && r.fromName === r.toName).length;
  for (const r of overrideRecords) {
    if (r.changed) {
      recStat.overrideChanged++;
      recStat.overrideMismatch.push(r);
    }
  }
  // v0.21 收尾：otherEntries 命中明细（分类被用户口径从规则输出改到「其他」的条目；全部记录供报告/对账）
  const otherMatchedPairs = new Set();
  for (const r of otherRecords) {
    otherMatchedPairs.add(String(r.gk) + '\u0000' + String(r.raw));
    if (r.changed) recStat.otherMismatch.push(r);
  }
  recStat.otherUnresolved = [...NAME_OTHER_OVERRIDES.keys()].filter((p) => !otherMatchedPairs.has(p))
    .map((p) => p.replace(/\u0000/g, '::'));
  if (recStat.otherUnresolved.length) {
    console.warn('⚠ 覆盖表 otherEntries 有 ' + recStat.otherUnresolved.length + ' 条未命中任何状态键：' + recStat.otherUnresolved.join('、'));
  }
  // 显示口径统计（v0.18）：去掉“用户复核确认/待复核”覆盖行后，各机制计数应与复核表结论列一一对应。
  // 机制计数（enMatch/genericDuration/convertedOther/rule1.talentNoTime/nearMiss）保持“命名管线”口径不变。
  const display = { enMatch: 0, genericDuration: 0, convertedOther: 0, rule1TalentNoTime: 0, nearMiss: 0, a1a4: 0, keyDesc: 0, cScanExtended: 0 };
  for (const rec of statusNameRecords.values()) {
    if (rec.userOverride) continue;
    // v0.21 收尾：otherEntries 行最终结论是「⬛转其他」，只计入 convertedOther；其余显示口径按结论列口径排除
    if (rec.userOther) {
      display.convertedOther++;
      if (rec.cScanExtended) display.cScanExtended++;
      continue;
    }
    if (rec.enMatched) display.enMatch++;
    if (rec.generic) display.genericDuration++;
    if (rec.rule1Hide || rec.rule5) display.convertedOther++;
    if (rec.rule1Branch === 'talentNoTime') display.rule1TalentNoTime++;
    if (rec.nearMiss) display.nearMiss++;
    if (rec.a1a4 && !rec.noReview) display.a1a4++;
    if (rec.keyToken && !rec.noReview) display.keyDesc++;
    if (rec.cScanExtended) display.cScanExtended++;
  }
  recStat.display = display;
  recStat.catChangeTotal = recStat.catChanges + recStat.dualCombat + recStat.englishCatMove;
  buildStatusDictionary.lastStats = { name: nameStat, source: sourceStat, via: namingViaCount, extra: recStat };
  // 诊断用（v0.14 英文对照/键名匹配校准）：JSONAF_DUMP_NAMING=1 时把候选与英文对照名落到临时 JSON。
  // 只在显式设置环境变量时执行，正常生成不产生任何额外文件。
  if (process.env.JSONAF_DUMP_NAMING) {
    const dump = statusKeys.map((k) => {
      const m = statusMeta.get(k) || {};
      const di = dbInfoByGk.get(m.gk) || {};
      const st = statuses[k] || {};
      return {
        key: k, raw: m.raw || '', gk: m.gk || '', char: di.name || '', dur: m.dur | 0, inf: !!m.inf,
        kind: st.kind || '', cat: st.cat || '', name: st.n || '', srcAction: m.srcAction || '',
        al: m.al || 0, explicitDurs: di.explicitDurs || [], explicitDurMin: di.explicitDurMin || 0,
        families: [...((statusFamiliesByGk.get(m.gk) || new Map()).get(m.raw) || [])],
        candidates: (di.candidates || []).map((c) => ({ tk: c.tk, frame: c.frame, name: c.name, via: c.via, li: c.li, enName: c.enName || '', color: !!c.color })),
        kindNames: di.kindNames || {},
        otherDurs: statusKeys.filter((x) => x !== k && (statusMeta.get(x) || {}).gk === m.gk).map((x) => ({ key: x, dur: (statusMeta.get(x) || {}).dur | 0, inf: !!(statusMeta.get(x) || {}).inf })),
      };
    });
    fs.writeFileSync(path.join(process.env.TEMP || '.', 'tl_naming_dump.json'), JSON.stringify(dump));
  }
  return statuses;
}

// ---------- 5. 命中过滤（只保留“本角色动作自身命中”，不确定的保留并统计） ----------
const EFFECT_NAME_RE = [
  /\(Tick\)$/, /\bTick\b/, /\bDoT\b/, /Coordinated Attack/, /\(Level \d+\)$/, /\(Summon\)$/,
  /\(Explosion\)/i, /\(Bounce\)/i, /\(A\d\)$/, /^Salon Member:/, /^Oz /, /^Guoba$/, /^Radish \(/,
  /^Lumidouce Case/, /Sesshou Sakura/, /^Stone Stele \(Tick\)/, /^Riptide (Slash|Flash)/,
  /^Exquisite Throw/, /^Xingqiu Orbital/, /^Cannon Fire Support/, /^Birgitta$/, /^Frostpierce Star$/,
  /^Blazing Threshold DMG$/, /^Scorching Threshold$/, /^Cool Your Jets Ducky$/, /^Fulgurite Hunting Field$/,
  /^Tugarin$/, /^Dragon of White Flame$/, /^"Wing" Dance Move$/, /^"Plume" Dance Move$/,
  /^Soundwave Collision DMG$/, /^Munen Shockwave$/, /^Witchlure Bell$/, /^Rings of Searing Radiance$/,
  /^Flame-Mane's Fist$/, /^Molten Inferno/, /^Incineration Drive$/, /^Blood Debt Directive$/,
  /^Focused Impression Mark$/, /^Snappy Silhouette Mark$/, /^Trump-Card Kitty/, /^Jumpy Dumpty/,
  /^Illusory Bubble/, /^Kamisato Art: Suiyuu$/, /^Starwicker$/, /^Frostgrove Sanctuary$/, /^Abiogenesis/,
  /^Grass Ring of Sanctification$/, /^Fluttering Hasode \(Tamato\)/, /^Pressurized Collapse$/, /^Dreamdrifter/,
  /^Herald of Frost:/, /^Bogglecat Box$/, /^Celestial Shower$/, /^Charmed Cloudstrider$/,
  /^Shooting Star$/, /^Baron Bunny$/, /^Ice Lotus$/, /^Eye of Stormy Judgement$/, /^Signature Mix \(Tick\)/,
  /^Super Saturated Syringing$/, /Sparks'n'Splash/, /^Spiritbreath Thorn/, /^Guhua Sword: Raincutter/,
  /^Blood Blossom$/, /^Pressurized Floe: Pers Time Frost$/, /^Soulseeker Shell$/,
  /^Mirror Reflection of Doom \(A1 Explode\)/, /^Dewdrop \(Hold\)$/,
];
const HIT_FAMILY_OWN = {
  attack: [/^Normal \d/, /^Normal( \(|$)/, /^Charge/],
  charge: [/^Charge/, /^Charged/],
  high_plunge: [/^High Plunge/],
  low_plunge: [/^Low Plunge/],
  aim: [/^Aimed Shot/, /^Fully-Charged Aimed Shot/],
  dash: [/^Dash$/],
};
function isGenericOwnAbility(ability, action) {
  const list = HIT_FAMILY_OWN[action];
  return !!(list && list.some((re) => re.test(ability)));
}
function buildHitIndex(charJson) {
  const map = new Map();
  for (const a of charJson.actions) {
    for (const h of (a.hitmarks || [])) {
      if (!map.has(h.ability)) map.set(h.ability, { types: new Set(), minSnap: Infinity });
      const e = map.get(h.ability);
      e.types.add(a.action);
      e.minSnap = Math.min(e.minSnap, num(h.snapshot_delay));
    }
  }
  return map;
}
const hmStat = { total: 0, kept: 0, dropNegative: 0, dropCross: 0, dropName: 0, uncertainKept: 0, uncertainAbil: new Map() };
// v0.30 / variant30：基尼奇 Loop Shot 1 提取伪影修正计数（见 v030KinichLoopShotFix）。
const kinichLoopShotStat = { fixed: 0, chars: [], hm: null, hxd: null, ef: null, note: '仅 raw attack al=53 第二行（含 Loop Shot 1 raw hitmarks）：hm/hxd 改为 [31,38] Loop Shot 1；ef 只保留 desolation@31/38；f/al/cq 不动' };
// v0.23 / Q92：逐 hit 元素附着 + hitlag 的 hxd 覆盖率统计（与 hm 同步裁剪；缺 v3.6 字段/hitlag 字段都兼容）。
const hxdStat = {
  hitmarks: 0,        // 与 hm 等长的 hxd 槽位总数（= C0 保留 hit 数）
  withData: 0,        // 非 null 槽位（有 v3.6 逐 hit 附着数据 + 能解析到 TL_ICD 下标）
  noV36: 0,           // 缺 v3.6 新字段（durability_applied/icd_tag/icd_group）→ hxd=null
  noIcdIdx: 0,        // 有 v3.6 字段但 (tag,group) 不在 TL_ICD → hxd=null
  variants: 0,        // 带 hxd 字段的 TL_ACTIONS 变体数
  chars: new Set(),   // 有 hxd 数据的编辑器角色
  hitlagFields: 0,    // 含 hitlag 字段（hitlag_halt_frames 等）的 hit 数
  hitlagMissing: 0,   // hitlag 字段缺失（按 0/0 写；gcsim 未观测，最保守口径）
  halts: {},          // haltFrames 分布（诊断）
  consCleared: 0,     // 命座差分替换 hitmarks 时清空 hxd 的变体数
  syntheticVariants: 0, // 明确标 hxdSyn 的合成候选变体（不参与旧 raw hit_application 逐 hit 对账）
  syntheticHitmarks: 0, // 合成候选中有 hxd 数据的槽位数
  syntheticSources: [],
};
const effStat = { total: 0, icd: 0, zeroDur: 0, kept: 0 };
const energyStat = { drain: 0, addDropped: 0 };
const alStat = { fallback: 0, droppedDegenerate: 0 };
const airStat = { none: 0, setAirborne: 0, window: 0 };
const particleStat = { total: particlesCsv.length, direct: 0, attached: 0, droppedKind: 0 };
const consStat = {
  levels: 0, kept: 0, added: 0, fallbackTarget: 0, noTarget: 0, viFallback: 0,
  blockedFields: {},
  repl: { hitmarks: 0, effects: 0, cooldowns: 0, energy: 0, stamina: 0 },
  skip: { hitmarks: 0, effects: 0, cooldowns: 0, energy: 0, stamina: 0 },
  hmEntries: 0, efEntries: 0, cdEntries: 0, enEntries: 0, efMarked: 0,
  unknownAbilityElem: 0, cdMiss: 0,
  // P4c / §3.1：充能次数（charges_remain）差分统计
  chargeChanges: 0,     // constellations.json 里识别到的 charges_remain 子路径变化条数
  chargeEmitted: 0,     // 输出到 TL_CONS 的 {field:'charges'} 条目数（每个目标变体每条）
  chargeChars: new Set(),
  chargeBurstIgnored: 0, // 理论上没有：Q 多充能本轮不启用，出现则降级并计数
  chargeConflict: 0,
  // v0.26 / P4c：D4 special_resources 白名单追加（srAdd）+ D5 airborne 差分（air）+ CD 重置机制分类统计
  //   sr：rawDeclared=constellations.json 里 special_resources 差分行数（按行，一次）；
  //       rawItems=逐目标应用计数；appliedItems=白名单追加命中条数；blockedItems=写进 TL_CONS_BLOCKED 的条数。
  sr: { rawDeclared: 0, rawItems: 0, appliedItems: 0, blockedItems: 0, unmapped: 0, declaredChars: new Set(), appliedChars: new Set(), blockedChars: new Set(), rules: 0 },
  //   air：rawDeclared=airborne.* 字段变化条数（15）；rawItems=逐目标计数；appliedItems/noopItems/mismatchItems 同口径；
  //        emitted=实际写进 TL_CONS 的 {field:'air'} 条目数。
  //        artifactItems=整行判为探针/合并伪影的字段数（伊法 C6 3 条；不应用、不计 noop/mismatch）；artifactChars=对应角色。
  air: { rawDeclared: 0, rawItems: 0, appliedItems: 0, noopItems: 0, artifactItems: 0, mismatchItems: 0, emitted: 0, unmapped: 0, declaredChars: new Set(), appliedChars: new Set(), noopChars: new Set(), artifactChars: new Set() },
  //   rowArtifacts：整行 changes 判为探针/合并伪影的原始行（CONS_ROW_ARTIFACTS；伊法 C6 charge||normal|0），
  //   逐项记录被跳过的字段数；不应用、不产生 TL_CONS 条目（added_variant al=65 真机制另行保留）。
  rowArtifacts: [],
  //   newActionArtifacts（v0.28）：constellations.json 的 new_actions_vs_previous 动作键其实在 C0 变体表已存在
  //   （fast 探针差分伪影；希诺宁 C1 attack||normal|4）。动作已在 TL_ACTIONS → 不写 blocked、不写 TL_CONS added。
  newActionArtifacts: [],
  //   机制分类：impl=已实现（TL_CONS_MECH）/ covered=数据已覆盖 / misattributed=extract 误归属 / blocked=未实现登记
    mech: { entries: 0, rules: 0, impl: [], covered: [], misattributed: [], misattributedImplemented: [], dynamic: [], notes: [] },
};
// P4c：C0 多充能变体的构建期降级统计（多段 CD + 充能本轮不组合；Q 不做多充能）
const chargeStat = { c0Variants: 0, c0Chars: new Set(), degradedMultiSegment: 0, degradedBurst: 0, degradedEntries: 0 };
// P4c / §2.3：动作可用性门槛（preconditions）统计。
// 本轮（v0.17 / P3）起：能量门槛、状态禁用（forbid）之外，**已建模资源**的资源门槛也输出
// （[2,resIdx,min] 下限 / [3,resIdx,delay] 动作开始清零）；未建模资源的门槛仍不输出（避免把动作永久锁死）。
const precondStat = {
  total: 0, variantsWithPr: 0,
  energy: 0, forbid: 0, forbidUnmapped: 0,
  forbidStatusKeys: new Set(),
  // P3 / §1.4 新增：资源门槛输出统计（已建模 2 条 min + 2 条 consume_all；未建模 2 条跳过）。
  resourceMin: 0, resourceConsumeAll: 0, resourceSkippedUnmodeled: 0,
  skippedResource: 0, skippedStatusRequired: 0, skippedOther: 0,
};

// ---------- P3 / §1：特殊资源（TL_RES + TL_ACTIONS[].sr） ----------
// 资源下标固定顺序（落盘 TL_RES.names 同序；**下标只追加、不得改动既有 0/1/2/3/4**）：
// 0=fighting_spirit、1=serpents_subtlety、2=nightsoul、3=radiance、4=decoding_power（v0.22 追加）、
// 5=verdant_dew（v0.26 / P3 追加；菈乌玛「草露」，玩家级资源）。
const TL_RES_NAMES = ['fighting_spirit', 'serpents_subtlety', 'nightsoul', 'radiance', 'decoding_power', 'verdant_dew'];
const TL_RES_IDX = { fighting_spirit: 0, serpents_subtlety: 1, nightsoul: 2, radiance: 3, decoding_power: 4, verdant_dew: 5 };
const TL_RES_NAMES_ZH = ['战斗意志', '蛇之狡谋', '夜魂值', '时隙浮光', '解码功率', '草露'];
// v0.22 建模 5 资源 / 11 角色。夜魂 max 以 gcsim special_resources.csv 的 max 列为准（空值取 observed_max/游戏上限并注明）：
// 玛拉妮 60 / 恰斯卡 80（空·observed 80）/ 伊法 80（空·80）/ 希诺宁 90 / 茜特菈莉 100 / 伊安珊 54 /
// 旅行者（火）80（空·observed 67.2；80 = 游戏夜魂上限）；桑多涅 decoding_power 100（无中文文案 → 暂用「解码功率」）。
// 既有数值（玛薇卡 200/80、丝柯克 100、兹白 100）不变。
// v0.26 / P3 追加菈乌玛 verdant_dew（草露）：max=3（gcsim `pkg/core/player/verdantdew.go:12` MaxVerdantDew=3；
// extract special_resources.json 同）；**init=0** —— gcsim 默认不预置草露（仅 `set_starting_verdant_dew` sysfunc 预置），
// extract 的 C0 探针强制 SetVerdantDew(3)，所以它观测到的 hold E consume=3 是“消耗所有草露”在满值下的样本；
// 引擎按 max=3 clamp + `min(Dew,3)`：满值时 consume 3、低值时 clamp 到 0（等价消耗全部）。真值：`lauma/skill.go:109-172`。
const TL_RES_CHARS = {
  '玛薇卡': [[0, 200, 200], [2, 80, 0]],
  '丝柯克': [[1, 100, 100]],
  '兹白': [[3, 100, 0]],
  '菈乌玛': [[5, 3, 0]],
  '玛拉妮': [[2, 60, 0]],
  '恰斯卡': [[2, 80, 0]],
  '伊法': [[2, 80, 0]],
  '希诺宁': [[2, 90, 0]],
  '茜特菈莉': [[2, 100, 0]],
  '伊安珊': [[2, 54, 0]],
  '旅行者（火）': [[2, 80, 0]],
  '桑多涅': [[4, 100, 0]],
};
// §1.3-2 kind 归一化：enter→gain、exit/clear→clear（输出只出现 0/1/2/3）。
const RES_KIND = { consume: 0, gain: 1, consume_all: 2, enter: 1, exit: 3, clear: 3 };
const RES_CHAIN_EPS = 0.02;   // §1.3-4 previous→final 连续性容差
// 兜底续链开关：lead 指定的“start == last.start+Δ 且 amount 相同”兜底在实测中会把**不同观测场景**拼在一起
// （玛薇卡 burst 的 84→90：链尾 52.9、链头 previous=62.9，值不连续），导致 Q 之后又凭空消耗 3 点夜魂、
// 引擎「Q 后 FS≈0」断言变成 2.7。Δ 搜索本身已能在不使用兜底的情况下重建出玛薇卡 tap E 的完整 drain 链
// （6~744、130 条、净 −80），故默认关闭；如需启用改 true（gen/check 必须同步）。
const RES_CHAIN_FALLBACK = false;
// v0.17 第二轮（lead 实测修复）：sr 只对 skill / burst 动作变体输出。
// 原因：characters.json 的 actions[].special_resources 是 C0 探针里“并发观察到的全部资源变化”，
// 攻击/重击/下落/跳跃等变体里记录的 consume/exit/clear 实际是夜魂祝福 / 七相一闪期间的**背景 drain 观察痕迹**，
// 不是该动作自身产生的事件。若按动作回放，E 之后一按普攻就会把夜魂清零
// （实测源 action 5/6 带 exit@54、clear@54：54 帧后夜魂 56.3→0，后续 drain 全是 delta=0，战斗意志永久停滞）。
// 丝柯克同理（攻击变体回放 12s drain 链）。这些动作的资源变化由引擎的世界级状态/规则模型负责。
const RES_SR_ACTIONS = new Set(['skill', 'burst']);
// v0.22 / 任务 C3：sr 回放口径只对“已按数据事件验证过的角色”开启；C3 新增的 TL_RES 角色（夜魂 7 人 + 桑多涅）
// 仅提供资源条/门槛数据，characters.json 的 special_resources 是探针并发观察链，回放会破坏引擎资源模型。
// v0.26 / P3：加入菈乌玛 —— 其 special_resources 只有 hold E `[consume 3 @ +29f]`（`resource_events.csv` 两行，
// hold=1/hold=2 各一；无 gain/periodic 链，不会带背景 drain）；消耗由数据回放，获取由引擎源码规则驱动（见 core
// `TL_SPECIAL_RESOURCE_RULES['菈乌玛']`：月辉 OnLunarBloom 149f 窗口、每 146f +1、上限 3）。
const RES_SR_REPLAY_CHARS = new Set(['玛薇卡', '丝柯克', '兹白', '菈乌玛']);
const resStat = {
  raw: 0, droppedRes: 0, droppedNormalQ: 0, unknownKind: 0, enterNoAmount: 0, noAmount: 0,
  dedupExact: 0, duplicatedChainDropped: 0, variants: 0, events: 0,
  chars: new Set(), chainWarn: [],
  // v0.17 第二轮：非 skill/burst 动作里被丢弃的资源事件（原始条数，按动作类型明细）。
  droppedNonSkillActionEvents: 0, droppedNonSkillByAction: {},
  // P3 Wave2：兹白 radiance 由引擎源码规则驱动 → sr 固定输出 []
  //（skill/burst 变体里的一次探针并发观察链不回放，避免与规则重复计数）。
  ruleDrivenVariants: 0, ruleDrivenRawEvents: 0,
  // v0.22 / 任务 C3：新增 TL_RES 角色（夜魂 7 人 / 桑多涅）的 sr 事件不回放，只计数
  replaySkippedEvents: 0, replaySkippedByResource: {},
};
/** 该角色是否已建模该资源（TL_RES.chars 覆盖）。 */
function resModeled(charName, resName) {
  const list = TL_RES_CHARS[charName];
  if (!list) return false;
  const ri = TL_RES_IDX[resName];
  return ri !== undefined && list.some(([x]) => x === ri);
}
const resRound4 = (x) => Math.round(Number(x) * 1e4) / 1e4;
const resFiniteNum = (v) => (v === undefined || v === null || v === '') ? undefined : (Number.isFinite(Number(v)) ? Number(v) : undefined);

// ---------- P3 / §1.3-4（v0.17 第二轮）：周期链重建 ----------
// 旧算法“只保留最长链”会把玛薇卡 tap E（blessing 期间观测，源 action 20）的 255 条 consume 截成 22 条片段：
// 该变体里同一段 drain 被探针观测了两遍（相差 1 帧交错），排序后相邻差是 1/5，最长连续链只有 120~239。
// 新算法：
//   1) 按 (resIdx,kind) 分组；估计周期候选 Δ = 组内“相邻 start 正差”（排序相邻 ∪ 数据原顺序相邻），
//      对每个候选 Δ 重建链，取“覆盖资源变化量最大”的链（并列取更长链、再并列取更小 Δ）。
//      本例 Δ=6 时重建出 6~744、130 条、净消耗 −80（完整 drain）；Δ=1 只能拼出 −65.5，故不会被选中。
//   2) 从每个事件出发贪心建链：在未用事件里找 start≥last.start 且 |previous−last.final|≤0.02 的候选，
//      多个候选取 start 最接近 last.start+Δ 者；找不到时用 start==last.start+Δ 且 amount 相同兜底续链。
//   3) 保留最长链（并列取起始最早者，再并列取数据原顺序靠前者），其余丢弃并计数/warn。
//   4) 分组内没有任何事件同时带 previous/final（丝柯克周期 drain）→ 跳过本步、保留全部。
/** 周期候选 Δ：排序相邻正差 ∪ 数据原顺序相邻正差（去重、升序）。 */
function resDeltaCandidates(sorted) {
  const out = [];
  const add = (d) => { if (d > 0 && !out.includes(d)) out.push(d); };
  for (let i = 1; i < sorted.length; i++) add(sorted[i].start - sorted[i - 1].start);
  const bySeq = [...sorted].sort((x, y) => x.seq - y.seq);
  for (let i = 1; i < bySeq.length; i++) add(bySeq[i].start - bySeq[i - 1].start);
  return out.sort((x, y) => x - y);
}
/** 从 sorted[startIdx] 出发贪心建一条链；返回 { chain: [sorted 下标…], usedFallback } */
function resBuildChain(sorted, startIdx, delta) {
  const used = new Set([startIdx]);
  const chain = [startIdx];
  let last = sorted[startIdx];
  let usedFallback = false;
  while (true) {
    let chosen = -1;
    let bestD = Infinity;
    for (let j = 0; j < sorted.length; j++) {
      if (used.has(j)) continue;
      const e = sorted[j];
      if (e.start < last.start) continue;
      if (last.final === undefined || e.previous === undefined) continue;
      if (Math.abs(e.previous - last.final) > RES_CHAIN_EPS) continue;
      const dd = delta === null ? 0 : Math.abs(e.start - (last.start + delta));
      if (dd < bestD || (dd === bestD && (chosen < 0 || e.start < sorted[chosen].start))) { bestD = dd; chosen = j; }
    }
    if (chosen < 0 && RES_CHAIN_FALLBACK && delta !== null) {
      // 兜底续链：周期位置相同且 amount 相同（用于跨“漏拍”的观测断点）
      for (let j = 0; j < sorted.length; j++) {
        if (used.has(j)) continue;
        const e = sorted[j];
        if (e.start === last.start + delta && e.amount === last.amount) { chosen = j; usedFallback = true; break; }
      }
    }
    if (chosen < 0) break;
    used.add(chosen);
    chain.push(chosen);
    last = sorted[chosen];
  }
  return { chain, usedFallback };
}
/** 从每个事件出发建链，取最长（并列取起始 start 最早、再并列取原顺序靠前）。 */
function resPickBestChain(sorted, delta) {
  let best = null;
  for (let s = 0; s < sorted.length; s++) {
    const r = resBuildChain(sorted, s, delta);
    if (!best || r.chain.length > best.chain.length
      || (r.chain.length === best.chain.length && r.chain.length
        && (sorted[r.chain[0]].start < sorted[best.chain[0]].start
          || (sorted[r.chain[0]].start === sorted[best.chain[0]].start
            && sorted[r.chain[0]].seq < sorted[best.chain[0]].seq)))) {
      best = r;
    }
  }
  return best;
}
/** 对一个 (resIdx,kind) 分组选链；返回 { events, delta, usedFallback, skipped } */
function resSelectChain(sorted) {
  if (!sorted.some((e) => e.previous !== undefined && e.final !== undefined)) {
    return { events: sorted, delta: null, usedFallback: false, skipped: true };
  }
  const cands = resDeltaCandidates(sorted);
  let best = null;
  for (const delta of (cands.length ? cands : [null])) {
    const r = resPickBestChain(sorted, delta);
    const events = r.chain.map((i) => sorted[i]);
    const coverage = events.reduce((s, e) => s + Math.abs(e.amount), 0);
    const better = !best || coverage > best.coverage
      || (coverage === best.coverage && (events.length > best.events.length
        || (events.length === best.events.length && delta !== null && (best.delta === null || delta < best.delta))));
    if (better) best = { events, delta, coverage, usedFallback: r.usedFallback };
  }
  return { events: best.events, delta: best.delta, usedFallback: best.usedFallback, skipped: false };
}

/**
 * P3 / §1.3：把 characters/<key>.json 的 actions[i].special_resources 清洗成 TL_ACTIONS[].sr。
 * 步骤：动作过滤（只 skill/burst）→ 资源过滤 → 归一化 → 精确去重 → 周期链重建取最长链 → 排序/取整。
 * 返回 [resIdx, kind, startFrame, amount?] 元组数组；角色未建模时返回 null。
 */
function tlSrFromRaw(editorName, a) {
  if (!TL_RES_CHARS[editorName]) return null;
  // [A] sr 只对 skill/burst 动作输出；其它动作的 special_resources 是背景 drain 的并发观察痕迹（见上）。
  if (!RES_SR_ACTIONS.has(a.action)) {
    const n = (a.special_resources || []).length;
    if (n) {
      resStat.droppedNonSkillActionEvents += n;
      resStat.droppedNonSkillByAction[a.action] = (resStat.droppedNonSkillByAction[a.action] || 0) + n;
    }
    return [];
  }
  // [B] P3 Wave2 / 兹白：radiance 由引擎源码规则驱动（模式 ticker +1/6f、普攻命中 +5/0.5s ICD、
  //   特殊 E 消耗 70（C6 全部）；月结晶 +35/4s 未建模），资源值本身不能按数据事件回放：
  //   characters/zibai.json 的 special_resources 是单次 C0 探针的并发观察链（1246 条 gain），
  //   回放会与引擎规则**重复计数**（每个变体都记录整段 ticker 链）。因此这里固定输出 []
  //   （执行层由 timeline_core.js 的 TL_SPECIAL_RESOURCE_RULES['兹白'] 负责），只计入统计与注释。
  if (editorName === '兹白') {
    const n = (a.special_resources || []).length;
    if (n) {
      resStat.ruleDrivenVariants++;
      resStat.ruleDrivenRawEvents += n;
    }
    return [];
  }
  // [B2] v0.22 / 任务 C3：新增 TL_RES 角色（夜魂 7 人 + 桑多涅）只提供资源条/门槛，探针事件不回放（sr 固定 []），
  // 只计数；玛薇卡/丝柯克/兹白保持既有回放口径。
  if (!RES_SR_REPLAY_CHARS.has(editorName)) {
    const n = (a.special_resources || []).length;
    if (n) {
      resStat.replaySkippedEvents += n;
      for (const e of (a.special_resources || [])) {
        const rn = String((e && e.resource) || '');
        resStat.replaySkippedByResource[rn] = (resStat.replaySkippedByResource[rn] || 0) + 1;
      }
    }
    return [];
  }
  // 普通 Q（burst 且 status_contexts 恰为 [[]]）自带的 consume(7,100) 由 pr [3] consume_all 表达 → 丢弃。
  const isNormalQ = a.action === 'burst'
    && Array.isArray(a.status_contexts) && a.status_contexts.length === 1
    && Array.isArray(a.status_contexts[0]) && a.status_contexts[0].length === 0;
  const list = [];
  let seq = 0;
  for (const e of (a.special_resources || [])) {
    if (!e || typeof e !== 'object') continue;
    resStat.raw++;
    const resName = String(e.resource || '');
    // 1) 过滤：只保留已建模资源；玛薇卡只输出夜魂（战斗意志的获取/消耗由引擎源码规则与 pr consume_all 负责）。
    if (!resModeled(editorName, resName)) { resStat.droppedRes++; continue; }
    if (editorName === '玛薇卡' && resName !== 'nightsoul') { resStat.droppedRes++; continue; }
    const resIdx = TL_RES_IDX[resName];
    // 2) 归一化：known kind 映射；enter 必须有 amount；未知 kind 丢弃并计数。
    const kind = RES_KIND[e.kind];
    if (kind === undefined) { resStat.unknownKind++; continue; }
    if (e.kind === 'enter' && (e.amount === undefined || e.amount === null)) { resStat.enterNoAmount++; continue; }
    if (editorName === '丝柯克' && isNormalQ && e.kind === 'consume') { resStat.droppedNormalQ++; continue; }
    const amount = (kind === 2 || kind === 3) ? undefined : resRound4(resFiniteNum(e.amount));
    // kind 0/1 的 amount 必须可解析为正数；数据里存在 1 条无 amount 的 consume（丝柯克 skill-exit 场景），
    // 无法确定扣减量 → 丢弃并计数（§1.6-2 要求落盘 amount 是有限正数）。
    if ((kind === 0 || kind === 1) && !(typeof amount === 'number' && isFinite(amount) && amount > 0)) {
      resStat.noAmount++;
      continue;
    }
    const previous = resFiniteNum(e.previous);
    const final = resFiniteNum(e.final);
    const start = num(e.start_delay) | 0;
    list.push({ resIdx, kind, start, amount, previous, final, seq: seq++ });
  }
  // 3) 精确去重：按 (resIdx, kind, startFrame, amount) 去重（保留数据中先出现者）。
  const seen = new Set();
  const dedup = [];
  for (const ev of list) {
    const key = ev.resIdx + '|' + ev.kind + '|' + ev.start + '|' + (ev.amount === undefined ? 'u' : ev.amount);
    if (seen.has(key)) { resStat.dedupExact++; continue; }
    seen.add(key);
    dedup.push(ev);
  }
  // 4) 周期链重建（只对 kind=0/1 的数值事件）：按 (resIdx,kind) 分组，选“覆盖资源变化量最大”的链，其余丢弃。
  const groups = new Map();
  for (const ev of dedup) {
    if (ev.kind !== 0 && ev.kind !== 1) continue;
    const gk = ev.resIdx + '|' + ev.kind;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(ev);
  }
  const dropped = new Set();
  for (const evs of groups.values()) {
    const sorted = [...evs].sort((x, y) => (x.start - y.start) || (x.seq - y.seq));
    const sel = resSelectChain(sorted);
    if (sel.skipped) continue;
    const keep = new Set(sel.events);
    for (const ev of evs) if (!keep.has(ev)) dropped.add(ev);
  }
  const droppedHere = dropped.size;
  if (droppedHere > 0) {
    const pTxt = paramsString(a);
    resStat.duplicatedChainDropped += droppedHere;
    resStat.chainWarn.push({ c: editorName, a: a.action, p: pTxt, n: droppedHere });
    console.warn('⚠ 特殊资源清洗：' + editorName + ' 的「' + a.action + (pTxt ? '[' + pTxt + ']' : '') +
      '」有 ' + droppedHere + ' 条重复链事件已丢弃（保留最长链）');
  }
  // 5) 输出：amount 最多 4 位小数（kind 2/3 省略）；startFrame 为整数；
  //    按 (startFrame, kind, resIdx) 稳定升序（同键保持数据原顺序，供引擎同帧按 seq 结算）。
  const out = [];
  for (const ev of dedup) {
    if (dropped.has(ev)) continue;
    const t = [ev.resIdx, ev.kind, ev.start];
    if (ev.kind !== 2 && ev.kind !== 3) t.push(ev.amount);
    out.push({ t, seq: ev.seq });
  }
  out.sort((x, y) => (x.t[2] - y.t[2]) || (x.t[1] - y.t[1]) || (x.t[0] - y.t[0]) || (x.seq - y.seq));
  return out.map((x) => x.t);
}

// ---------- 5.5 命座差分的原始表转换（与 C0 共用同一套过滤/去重逻辑） ----------
// C0 构建与命座差分必须使用同一套编号：hitmarks 的 ability/element 下标、effects 的 status 键下标
// 都由这里的 tlHmFromRaw / tlEfFromRaw 产生，避免命座差分引入另一套键。
/** 单条原始 hitmark → hxd 条目（v3.6 逐 hit 附着 + v0.23 hitlag；缺失/元组 → null）。
 *  hxd 元素 = [icdIdx, durabApplied, haltFrames, factor, flags]：
 *    icdIdx → TL_ICD 下标；durabApplied = durability_applied（number）；
 *    haltFrames/factor = gcsim hitlag 原值（hitlag_halt_frames / hitlag_factor；字段缺失或 null → 0/0，不编造）；
 *    flags 位掩码 1=CanBeDefenseHalted、2=IsDeployable、4=appliesElement。 */
function hxdFromRawHit(h, tuple) {
  if (tuple || !h || typeof h !== 'object') { hxdStat.noV36++; return null; }
  const tag = String(h.icd_tag || '');
  const group = String(h.icd_group || '');
  const durabRaw = h.durability_applied;
  if (!tag || !group || durabRaw === undefined || durabRaw === null) { hxdStat.noV36++; return null; }
  const icdIdx = RX_ICD_IDX.get(tag + '\u0000' + group);
  if (icdIdx === undefined) { hxdStat.noIcdIdx++; return null; }
  const haltRaw = h.hitlag_halt_frames;
  const factorRaw = h.hitlag_factor;
  const halt = (haltRaw === undefined || haltRaw === null) ? 0 : num(haltRaw);
  const factor = (factorRaw === undefined || factorRaw === null) ? 0 : num(factorRaw);
  if (haltRaw === undefined || haltRaw === null) hxdStat.hitlagMissing++;
  else hxdStat.hitlagFields++;
  if (halt > 0) hxdStat.halts[halt] = (hxdStat.halts[halt] || 0) + 1;
  let flags = 0;
  if (h.can_be_defense_halted === true) flags |= 1;
  if (h.is_deployable === true) flags |= 2;
  if (h.applies_element === true) flags |= 4;
  return [icdIdx, num(durabRaw), halt, factor, flags];
}

/** 原始 hitmark（characters.json 对象 或 constellations.json 的 [ability,snap,dmg] 元组）→ 紧凑 hm 条目。
 *  hxdSink 给出时同长度追加 hxd 槽位（与 hm 走完全相同的过滤/丢弃决策，保证等长）。 */
function tlHmFromRaw(rawList, actionName, hitIndex, abilityElem, fallbackElement, stat, hxdSink) {
  const out = [];
  for (const h of (rawList || [])) {
    const tuple = Array.isArray(h);
    const ability = String(tuple ? (h[0] || '') : (h.ability || ''));
    const snap = num(tuple ? h[1] : h.snapshot_delay);
    const dmg = num(tuple ? h[2] : h.damage_delay);
    if (stat) stat.total++;
    if (snap < 0) { if (stat) stat.dropNegative++; continue; }
    if (EFFECT_NAME_RE.some((re) => re.test(ability))) { if (stat) stat.dropName++; continue; }
    const info = hitIndex.get(ability);
    const genericOwn = isGenericOwnAbility(ability, actionName);
    if (!genericOwn && info) {
      const types = [...info.types];
      if (types.length >= 3) { if (stat) stat.dropCross++; continue; }
      if (types.length === 2) {
        const set = new Set(types);
        const ownPair = (set.has('attack') && set.has('charge')) || (set.has('high_plunge') && set.has('low_plunge'));
        if (!ownPair) { if (stat) stat.dropCross++; continue; }
      }
    }
    let elName = tuple ? (h[3] === undefined ? null : h[3]) : (h.element || null);
    if (!elName) {
      elName = (abilityElem && abilityElem.get(ability)) || fallbackElement || 'physical';
      if (stat) stat.unknownElem = (stat.unknownElem || 0) + 1;
    }
    out.push([snap, dmg, abilityIdx(ability), elementIndexOf(elName)]);
    if (hxdSink) hxdSink.push(hxdFromRawHit(h, tuple));
    if (stat) {
      stat.kept++;
      if (!genericOwn && info && info.types.size === 1) {
        stat.uncertainKept++;
        stat.uncertainAbil.set(ability, (stat.uncertainAbil.get(ability) || 0) + 1);
      }
    }
  }
  return out;
}

/** 原始 effect（characters.json 对象，允许附加 _inf:true）→ 紧凑 ef 条目（去重 + ICD/零时长过滤） */
function tlEfFromRaw(rawList, gk, statusByKey, stat, scope) {
  const ef = [];
  const efSeen = new Set();
  let dup = 0;
  for (const e of (rawList || [])) {
    if (stat) stat.total++;
    if (e.kind === 'icd') { if (stat) stat.icd++; continue; }
    const key = String(e.key || '');
    // v0.26 / Q109：规则驱动剔除（不写数据 ef；统计到 ruleDrivenEfOmitStat，由 TL_META.stats.ruleDrivenEf 对账）。
    const omittedK = ruleDrivenEfOmitOf(gk, key);
    if (omittedK) {
      if (stat) stat.ruleDrivenOmit = (stat.ruleDrivenOmit || 0) + 1;
      const sc = scope || 'c0';
      ruleDrivenEfOmitStat.total++;
      ruleDrivenEfOmitStat[sc] = (ruleDrivenEfOmitStat[sc] || 0) + 1;
      ruleDrivenEfOmitStat.byKey[omittedK.replace('\u0000', '::')] = (ruleDrivenEfOmitStat.byKey[omittedK.replace('\u0000', '::')] || 0) + 1;
      // v0.43-5：剔除的是“动作确定触发效果”，不是状态本身。仍按该原始观测登记状态元数据
      // （名称证据/展示时长/分类不变），否则只有这一条观测的状态（如Prune振铃鼓舞364f）会
      // 误退化成天赋名+dur0；不写回 ef/efp/effect_owners，实际施加只由 core 规则/反应驱动。
      const omitRows = key ? (statusByKey.get(key) || []) : [];
      const omitInf = e._inf === true || omitRows.some((r) => r.infinite === 'True');
      const omitDur = num(e.duration);
      if (e.kind !== 'icd' && (omitDur > 0 || omitInf)) {
        const omitKind = e.kind || 'status';
        const omitSid = registerStatusFromCsv(gk, key, { kind: omitKind, dur: Math.max(0, omitDur), inf: omitInf });
        mergeStatusMeta(statusKeys[omitSid], { gk, raw: key, kind: omitKind, dur: Math.max(0, omitDur), inf: omitInf, srcAction: '', multi: false });
        if (omitInf) { const mm = statusMeta.get(statusKeys[omitSid]); mm.inf = true; mm.dur = 0; }
      }
      continue;
    }
    const rows = key ? (statusByKey.get(key) || []) : [];
    const isInf = e._inf === true || rows.some((r) => r.infinite === 'True');
    const dur = num(e.duration);
    if (!(dur > 0 || isInf)) { if (stat) stat.zeroDur++; continue; }
    const kind = e.kind || 'status';
    const sid = registerStatusFromCsv(gk, key, { kind, dur: Math.max(0, dur), inf: isInf });
    mergeStatusMeta(statusKeys[sid], { gk, raw: key, kind, dur: Math.max(0, dur), inf: isInf, srcAction: '', multi: false });
    if (isInf) { const mm = statusMeta.get(statusKeys[sid]); mm.inf = true; mm.dur = 0; }
    const start = num(e.start_delay) | 0;
    const durF = isInf ? 0 : dur | 0;
    const kindIdx = Math.max(0, TL_KINDS.indexOf(kind));
    const dupKey = sid + '|' + start + '|' + durF + '|' + kindIdx;
    if (efSeen.has(dupKey)) { dup++; continue; }
    efSeen.add(dupKey);
    if (stat) stat.kept++;
    ef.push([sid, start, durF, kindIdx, Math.max(0, TL_OPS.indexOf(e.operation || 'added'))]);
  }
  if (stat) stat.dup = (stat.dup || 0) + dup;
  return ef;
}

// T20（Q55 / R-B2）：同一动作变体内、同一天赋/命座类别只显示一个“主要效果”。
// v0.13 起不再从数据里删除次要效果：给次要效果的 ef 条目追加第 6 个元素 offAxis=1
//（引擎照常施加状态，增益轴过滤掉它）。C0 与命座差分两条路径共用本函数。
// 裁决规则不变：每个 cat∈{A,E,Q,T4,T5} 只保留一个主要效果名，优先持续时间更长者（infinite 视为最长），
// 平局取 ef 中先出现者；同名的多次登记（刷新/多段）全部保留且不标 offAxis。
// v0.18：类别为「其他」的效果（规则1/5 裁决为其他 = 增益轴不显示）一律标 offAxis；
// 其他类别本身在轴侧仍是“其他（未分类）”行，这里按用户口径不显示（引擎照常施加）。
// 返回 { ef, marked, keep:[...], markedNames }；marked=0 时 ef 原样返回。
function trimEfTableEntries(ef, statuses) {
  const before = (ef || []).length;
  if (!before) return { ef: ef || [], marked: 0, keep: [], markedNames: [] };
  const TALENT = new Set(['A', 'E', 'Q', 'T4', 'T5']);
  const perCat = new Map();      // cat -> Map(效果名 -> {dur, first})
  for (let i = 0; i < ef.length; i++) {
    const e = ef[i];
    if (!Array.isArray(e)) continue;
    const st = statuses[statusKeys[e[0]]];
    if (!st || !TALENT.has(st.cat)) continue;
    if (!perCat.has(st.cat)) perCat.set(st.cat, new Map());
    const byName = perCat.get(st.cat);
    const dur = (e[2] > 0) ? e[2] : (st.inf ? Infinity : 0);
    const prev = byName.get(st.n);
    if (!prev) byName.set(st.n, { dur, first: i });
    else if (dur > prev.dur) prev.dur = dur;
  }
  const keep = new Map();        // cat -> 主要效果名
  for (const [cat, byName] of perCat) {
    if (byName.size < 2) continue;
    let bestName = null, bestDur = -Infinity;
    for (const [name, info] of byName) {
      if (info.dur > bestDur) { bestDur = info.dur; bestName = name; }
    }
    keep.set(cat, bestName);
  }
  const markedNames = [];
  const out = (ef || []).map((e) => {
    if (!Array.isArray(e)) return e;
    const st = statuses[statusKeys[e[0]]];
    if (!st) return e;
    if (e.length > 5 && e[5] === 1) return e;      // 已标记过（命座逐级重建时会带过来）
    // v0.18 规则1/5：转「其他」的效果不在增益轴显示（offAxis：引擎照常施加状态）
    if (st.cat === '其他') {
      markedNames.push('其他·' + st.n);
      return [e[0], e[1], e[2], e[3], e[4], 1];
    }
    if (!keep.has(st.cat)) return e;
    if (st.n === keep.get(st.cat)) return e;      // 主要效果（同名多次登记也走这里，不标记）
    markedNames.push(st.cat + '·' + st.n);
    return [e[0], e[1], e[2], e[3], e[4], 1];
  });
  return {
    ef: out, marked: markedNames.length,
    keep: [...keep.entries()].map(([cat, nm]) => cat + '·' + nm), markedNames,
  };
}

// ---------- 6. 粒子（只保留 direct_hit，按 owner 变体聚合） ----------
function normalizeParams(raw) {
  const s = String(raw || '');
  const m = s.match(/hold=(\d+)/);
  if (m && Number(m[1]) > 0) return 'hold=' + m[1];
  if (/(^|[\[;,])short=1($|[\]\;,])/.test(s)) return 'short=1';
  return '';
}
/** 动作变体的参数规范串：从 characters/<key>.json 的 actions[].params 对象读 hold / short。
 *  v0.31：short=1 = 那维短重击（neuvillette/charge.go short 分支；raw-v41 的 charge_*_short），与 full CA（p=''）区分；
 *  其它角色/动作无 short 参数 → 逐字不变。 */
function paramsString(a) {
  const p = (a && a.params && typeof a.params === 'object') ? a.params : null;
  const h = p && p.hold !== undefined ? Number(p.hold) : 0;
  if (h > 0) return 'hold=' + h;
  if (p && Number(p.short) > 0) return 'short=1';
  return '';
}
function variantKeyOf(action, params, state, ni) {
  return action + '|' + normalizeParams(params) + '|' + (state || '') + '|' + (ni || 0);
}
const particleMap = new Map();
for (const p of particlesCsv) {
  if (p.trigger_kind !== 'direct_hit') { particleStat.droppedKind++; continue; }
  particleStat.direct++;
  const ov = p.owner_variant || p.owner_action || '';
  const m = String(ov).match(/^([a-z_]+)(?:\[(.+)\])?$/);
  let action = m ? m[1] : p.owner_action;
  const params = m && m[2] ? m[2] : '';
  if (action === 'plunge') action = p.trigger_action === 'low_plunge' ? 'low_plunge' : 'high_plunge';
  const state = p.owner_state || (action === 'attack' ? 'normal' : action);
  const elem = ELEM_INDEX[p.element] !== undefined ? ELEM_INDEX[p.element] : 0;
  const key = p.character + '|' + variantKeyOf(action, params, state, num(p.owner_normal_index));
  if (!particleMap.has(key)) particleMap.set(key, []);
  particleMap.get(key).push([Math.round(num(p.count)), elem, num(p.drop_delay) | 0]);
}

/* ---------- 6.5 敌人掉球表（monster.dm.go 的 HpDrop 反推；历史设计文档 §4.4 / 契约 §1） ----------
 *
 * 数据来源：gcsim-main/pkg/catalog/monster.dm.go（该文件由 gcsim pipeline 从游戏解包数据生成）。
 *   HpDrop: [{DropId, HpPercent}]，DropId 编码（与 pkg/enemy/attack.go:218-226 的解析一致）：
 *     count   = (DropId/10)%10        —— 本次掉球的微粒数量
 *     gcsimEl = DropId%10             —— 0=无色 1=火 2=水 3=草 4=雷 5=风 6=冰 7=岩
 *   HpPercent 是“剩余 HP 比例 ≤ 该值时触发”；没有 HpPercent 的条目是击杀掉落（=0，game 的 KillDropId）。
 *   注意 gcsimEl 与 TL_ELEMENTS 的下标顺序不同，必须经 GCSIM_PARTICLE_TO_TL 转换。
 *
 * 纳入规则（按计划的“史莱姆类 + 丘丘人类，排除精英/BOSS/地方传奇”；monster.dm.go 没有分类字段，
 * 以 Key 命名 + BaseHp 量级为准，先写临时探针确认）：
 *   - 纳入：Key 以 slime 结尾（史莱姆，含 large / mutant 变体）；Key 含 hilichurl（普通丘丘人/射手/掷弹兵/盾卫）。
 *   - 跳过：slimeballoon（机关史莱姆气球，不是史莱姆本体）、battlehardened*（战意强化/精英变体）、
 *           *hilichurlrogue（丘丘游侠，BaseHp 67.92 ≈ 普通丘丘人 13.58 的 5 倍，按精英处理）、
 *           unusualhilichurl（诡异丘丘人，特殊稀有刷新，不参与普通刷怪期望）。
 *   - 对每次击杀：所有 HpDrop 条目（含阈值掉落 + 击杀掉落）的数量/元素求和，再对纳入的怪物类型取平均。
 *
 * 产物结构（紧凑；体积 < 10KB）：
 *   TL_ENEMY_DROPS = {
 *     v: 1,                                   // 表版本
 *     n: 28,                                  // 纳入怪物类型数
 *     cls: { slime:[15,3.6], hilichurl:[13,2] }, // 类别 -> [怪物数, 每击杀平均微粒数]
 *     skip: { balloon:2, battlehardened:1, rogue:2, unusual:1 }, // 被排除的候选及原因计数
 *     m: { anemoslime: [[0.6,1,5],[0,1,5]], ... }, // 怪物 Key -> HpDrop 条目 [hpPercent 阈值(0=击杀), count, gcsimEl]
 *     perKill: [[0.928571,0],[0.25,1],...],   // 每击杀期望：[微粒数期望, TL_ELEMENTS 元素下标]（只列 >0 的元素）
 *     total: 2.857143,                        // 每击杀期望微粒总数（= perKill 求和）
 *     th: [[0.66,8],[0.6,20],[0.33,8],[0,28]],// 阈值语义：[HpPercent, 在纳入怪物中出现在该阈值的掉落条目数]
 *     note: '...'                             // 近似值说明（gcsim 不模拟敌人被击败掉球）
 *   }
 * 引擎只在 EnemyKill 时使用 perKill（整数部分 + 小数转概率），th 仅作口径说明/自检用。 */
const GCSIM_PARTICLE_TO_TL = [0, 2, 1, 7, 4, 5, 3, 6]; // gcsim DropId%10（0无/1火/2水/3草/4雷/5风/6冰/7岩）→ TL_ELEMENTS 下标
const enemyDropStat = { monsters: 0, candidates: 0, included: 0, skipped: {}, byClass: {}, total: 0, elements: {} };
const r6 = (x) => Math.round(Number(x) * 1e6) / 1e6;

/** 归类：返回 { cls:'slime'|'hilichurl'|'', skip:'balloon'|'battlehardened'|'rogue'|'unusual'|'' }；非候选返回 null */
function enemyDropClassOf(key) {
  const isSlime = /slime$/.test(key);
  const isHilichurl = /hilichurl/.test(key);
  const isBalloon = /slimeballoon$/.test(key);
  if (!isSlime && !isHilichurl && !isBalloon) return null;
  let skip = '';
  if (isBalloon) skip = 'balloon';                                    // 机关史莱姆气球（不是史莱姆本体）
  else if (/^battlehardened/.test(key)) skip = 'battlehardened';      // 战意强化/精英
  else if (/hilichurlrogue$/.test(key)) skip = 'rogue';               // 丘丘游侠（高血量精英）
  else if (/unusualhilichurl$/.test(key)) skip = 'unusual';           // 诡异丘丘人（特殊稀有）
  return { cls: skip ? '' : (isSlime ? 'slime' : 'hilichurl'), skip };
}

function buildEnemyDrops() {
  const table = {
    v: 1, n: 0, cls: {}, skip: {}, m: {}, perKill: [], total: 0, th: [],
    note: '由 monster.dm.go 的 HpDrop 反推的近似值：gcsim 不模拟“敌人被击败掉球”，不代表游戏实际掉落。'
      + '仅纳入史莱姆类 + 丘丘人类（排除精英/BOSS/地方传奇）；掉落倍率由设置 dropRate 控制。',
  };
  if (!MONSTER_GO) {
    console.warn('⚠ 找不到 monster.dm.go（--gcsimmain / JSONAF_GCSIMMAIN / D:\\...\\gcsim-main）：敌人掉球表为空');
    return table;
  }
  const src = fs.readFileSync(MONSTER_GO, 'utf8');
  const chunks = src.split(/^\t(\d+): \{\n/m);            // 每个条目以 "\t<Id>: {" 开头
  const included = [];                                    // [{ key, cls, drops:[[hp,count,gcsimEl]] }]
  const hpCounts = new Map();                             // 阈值 -> 掉落条目数
  for (let i = 1; i < chunks.length; i += 2) {
    const body = chunks[i + 1] || '';
    const key = (body.match(/Key: "([^"]+)"/) || [])[1] || '';
    if (!key) continue;
    const cls = enemyDropClassOf(key);
    if (!cls) continue;                                   // 不关心的怪物（非史莱姆/丘丘人）
    enemyDropStat.monsters++;
    if (cls.skip) { enemyDropStat.skipped[cls.skip] = (enemyDropStat.skipped[cls.skip] || 0) + 1; continue; }
    // HpDrop 块：从 "HpDrop: []*model.MonsterHPDrop{" 到该字段的 "\t\t\t}," 收尾
    const block = (body.match(/HpDrop: \[\]\*model\.MonsterHPDrop\{([\s\S]*?)\n\t\t\t\},/) || [])[1] || '';
    const drops = [];
    for (const dm of block.matchAll(/\{([^{}]*DropId[^{}]*)\}/g)) {
      const entry = dm[1];
      const idm = entry.match(/DropId:\s*(\d+)/);
      if (!idm) continue;
      const dropId = Number(idm[1]);
      // 与 pkg/enemy/attack.go 一致：只认 22010001..22010099；数量 0 视为无掉球
      if (!(dropId > 22010000 && dropId < 22010100)) continue;
      const count = Math.floor(dropId / 10) % 10;
      if (count <= 0) continue;
      const hpm = entry.match(/HpPercent:\s*([\d.]+)/);
      const hp = hpm ? Number(hpm[1]) : 0;                // 无 HpPercent = 击杀掉落
      drops.push([hp, count, dropId % 10]);
      hpCounts.set(hp, (hpCounts.get(hp) || 0) + 1);
    }
    if (!drops.length) continue;                          // 理论上只有气球会没有 HpDrop
    drops.sort((a, b) => b[0] - a[0]);                    // 阈值从高到低、击杀掉落（0）在最后（与 gcsim 消费顺序一致）
    enemyDropStat.candidates++;
    included.push({ key, cls: cls.cls, drops });
  }
  const n = included.length;
  if (!n) { console.warn('⚠ monster.dm.go 里没有找到可纳入的史莱姆/丘丘人 HpDrop'); return table; }
  const byEl = new Array(8).fill(0);
  const byClassCount = { slime: 0, hilichurl: 0 };
  const byClassTotal = { slime: 0, hilichurl: 0 };
  for (const inc of included) {
    byClassCount[inc.cls]++;
    for (const d of inc.drops) {
      byEl[GCSIM_PARTICLE_TO_TL[d[2]]] += d[1];
      byClassTotal[inc.cls] += d[1];
    }
    table.m[inc.key] = inc.drops.map((d) => [d[0], d[1], d[2]]);
  }
  table.n = n;
  table.cls = {};
  for (const c of ['slime', 'hilichurl']) {
    if (byClassCount[c]) table.cls[c] = [byClassCount[c], r6(byClassTotal[c] / byClassCount[c])];
  }
  table.skip = enemyDropStat.skipped;
  const perKill = [];
  for (let e = 0; e < 8; e++) if (byEl[e] > 0) perKill.push([r6(byEl[e] / n), e]);
  table.perKill = perKill;
  table.total = r6(perKill.reduce((s, r) => s + r[0], 0));
  table.th = [...hpCounts.entries()].sort((a, b) => b[0] - a[0]).map(([hp, c]) => [hp, c]);
  enemyDropStat.included = n;
  enemyDropStat.total = table.total;
  for (const [cnt, el] of perKill) enemyDropStat.elements[TL_ELEMENTS[el]] = cnt;
  return table;
}
const tlEnemyDrops = buildEnemyDrops();

// ---------- 7. 主构建 ----------
const tlActions = [];
const tlChars = {};
const tlAbilities = [];
const abilityId = new Map();
const abilityIdx = (name) => {
  if (!abilityId.has(name)) { abilityId.set(name, tlAbilities.length); tlAbilities.push(name); }
  return abilityId.get(name);
};
const tlHold = {};
// v0.27 / P1：左键长按（普攻 ↔ 重击）阶段阈值表（见 buildChargeHold；不改 TL_HOLD 结构与校验）。
const tlChargeHold = {};
const chargeHoldStat = { chars: 0, variants: 0, multiChars: [], anomalyChars: [], anomalies: [], shortChars: [], shortVariants: 0, shortMinFrames: 15 };
// v0.25 / Q104：TL_HOLD 逐角色 hold 语义重算（可对账统计；旧 Q100 的 holdNo×500 / 500ms / 1000ms 猜测全部废弃）。
// 语义分类（仅对源码 skill.go 读 p["hold"] 的 40 个 gk，含 6 个旅行者 gk；其余 88 个 gk 源码不读 hold → 无 skill 档位）：
//   · stage   = 数值=离散段数（hold=1/2 各有独立帧表/命中）：tap + hold=1 + hold=2
//   · boolean = 只做 0/非0（或仅 ==1）开关：tap + hold=1 单长按档
//   · duration= 数值=持续帧数（1..N 连续，不是离散档）：tap + hold=1 单长按档（hold=1=最短 hold）
//   · ignore  = 不读 hold / 仅起手延迟 / 仅 NS 派生（伊法、基尼奇）：不建 skill 档位表
// 阈值 = “按住多久才能确定选到该档”的最短可证明时长：本动作自身首个 hitmark（snapshot>0 用 snapshot，否则 damage_delay；
//   覆盖 release_frame=0 但 hitmark 非 0 的希格雯/万叶/温迪等）→ 无 hitmark 时首个非瞬时 effect / special resource 延时
//   → 希格雯 skill 用源码 hitmark 常量（66/90；Rebound Hydrotherapy 的 raw hitmark 被跨动作族裁剪）。弓 aim 保持“一段/二段瞄准 hitmark”。
const HOLD_SKILL_MODEL = {
  // ---- stage：hold 数值 = 离散段数 ----
  bennett: { model: 'stage', src: 'bennett/skill.go:65-90（level := p["hold"]；0/1/2 → Press/Lv1/Lv2；raw hitmarks 45/112）' },
  yunjin: { model: 'stage', src: 'yunjin/skill.go:51-53（chargeLevel := min(p["hold"], 2)；raw hitmarks 50/93）' },
  sigewinne: { model: 'stage', src: 'sigewinne/skill.go:73-85（switch hold：case 1 短按 hitmark 66 / case 2 长按 hitmark 90）' },
  // ---- boolean：hold 只做 0/非0（或仅 ==1）开关 ----
  alhaitham: { model: 'boolean', src: 'alhaitham/skill.go:62-64（hold == 1 → SkillHold，否则 tap）' },
  alyosha: { model: 'boolean', src: 'alyosha/skill.go:51-53（ok && hold > 0 → skillHold）' },
  candace: { model: 'boolean', src: 'candace/skill.go:39-44（chargeLevel := min(p["hold"], 1)）' },
  chiori: { model: 'boolean', src: 'chiori/skill.go:72-86（hold := min(max(p["hold"],0),1)；skillFrames/hitmarks[hold]）' },
  diona: { model: 'boolean', src: 'diona/skill.go:45-48（hold == 1 → skillHold，否则 press）' },
  eula: { model: 'boolean', src: 'eula/skill.go:80-83（hold != 0 → holdSkill）' },
  shikanoinheizou: { model: 'boolean', src: 'shikanoinheizou/skill.go:132-136（hold != 0 → skillHold）' },
  illuga: { model: 'boolean', src: 'illuga/skill.go:40-43（hold == 1 → skillHold，否则 tap）' },
  kaedeharakazuha: { model: 'boolean', src: 'kaedeharakazuha/skill.go:53-60（hold == 0 → press，否则 SkillHold）' },
  lauma: { model: 'boolean', src: 'lauma/skill.go:66-70（hold == 0 → press，否则 skillHold）' },
  lisa: { model: 'boolean', src: 'lisa/skill.go:49-53（hold == 1 → skillHold，否则 press）' },
  mavuika: { model: 'boolean', src: 'mavuika/skill.go:123-145（h > 0 → skillHold；recast 时 h>0 报错）' },
  mika: { model: 'boolean', src: 'mika/skill.go:51-55（hold != 0 → skillHold）' },
  mona: { model: 'boolean', src: 'mona/skill.go:40-44（hold != 0 → hold=1）' },
  razor: { model: 'boolean', src: 'razor/skill.go:72-75（hold > 0 → SkillHold）' },
  shenhe: { model: 'boolean', src: 'shenhe/skill.go:50-54（hold != 0 → skillHold）' },
  venti: { model: 'boolean', src: 'venti/skill.go:58-62（hold != 0 → hold 分支；hitmark 74）' },
  zhongli: { model: 'boolean', src: 'zhongli/skill.go:38-42（h > 0 → skillHold）' },
  lumineanemo: { model: 'boolean', src: 'traveler/common/anemo/skill.go:260-262（p["hold"] == 1 → holdTicks=6）' },
  luminehydro: { model: 'boolean', src: 'traveler/common/hydro/skill.go:212-226（hold := p["hold"] == 1；否则 tap）' },
  luminepyro: { model: 'boolean', src: 'traveler/common/pyro/skill.go:73-84（hold 只接受 0/1）' },
  // ---- duration：hold 数值 = 持续帧数（非离散档） ----
  amber: { model: 'duration', src: 'amber/skill.go:25-33（hold 加到 bunnyLand/帧表，仅 +hold 帧；gcsim 不建模投掷距离）' },
  charlotte: { model: 'duration', src: 'charlotte/skill.go:59,89-108（p["hold"]==0 → press；hold := clamp(p["hold"],1,809)；hitmark = hold+111）' },
  chevreuse: { model: 'duration', src: 'chevreuse/skill.go:52,95-100（p["hold"]==0 → press；hold := clamp(p["hold"],1,301)-1；hitmark = hold+19）' },
  jean: { model: 'duration', src: 'jean/skill.go:30,45（hold := min(p["hold"],300)；hitmark = 21+hold）' },
  kirara: { model: 'duration', src: 'kirara/skill.go:70-76（hold > 0 → skillHold(hold)，上限 600）' },
  lanyan: { model: 'duration', src: 'lanyan/skill.go:46-58（hold 加到 detectHitmark/帧表，clamp 610）' },
  lynette: { model: 'duration', src: 'lynette/skill.go:64-72（hold > 0 → skillHold(hold+34)，1..150）' },
  nahida: { model: 'duration', src: 'nahida/skill.go:51,89-97（p["hold"]==0 → press；hold := clamp(p["hold"],1,300)-1；hitmark = hold+33）' },
  navia: { model: 'duration', src: 'navia/skill.go:109-125（hold > 0 → holdIndex=1；hold := max(p["hold"],0)-1；firingTime = 41+hold）' },
  sayu: { model: 'duration', src: 'sayu/skill.go:64-69,208-260（hold > 0 → skillHold(hold)，上限 600；DoT 自 18 帧起）' },
  skirk: { model: 'duration', src: 'skirk/skill.go:50-54,113-135（h > 0 → skillHold；extraDuration := min(hold,184)-1；SS +45 @18f）' },
  // ---- ignore：hold 无独立长按行为（不读 / 仅起手延迟 / 仅 NS 派生） ----
  // 伊法：非 NS 下 hold 与 tap 全等（都进 NS）；NS 下 hold==1 → skillPlunge（Q102 引擎合成变体依赖 p="hold=1"）。
  // 因此保留单个 hold=1 档（nsConditional：不能因“非 NS hold=1 == tap”删档）；hold=2 在 NS 走退出，是探针假档。
  ifa: { model: 'boolean', nsConditional: true, src: 'ifa/skill.go:106-110（NS 中 hold==1 → skillPlunge；非 NS 忽略 hold（进入 NS）；hold=2 在 NS 走退出=探针假档；NS 内 plunge 由 Q102 引擎合成变体，依赖 p="hold=1"）' },
  kinich: { model: 'ignore', src: 'kinich/skill.go:60-90（hold 仅作起手延迟：hold>0 时 hold--；hold=1 变体与 tap 全等）' },
};
// 源码 hitmark 常量覆盖（第一优先）：希格雯 skill 的 Rebound Hydrotherapy 因跨动作族裁剪不在 TL_ACTIONS.hm，
// 其 raw damage_delay 66/90 与 skill.go:25/27 的常量一致（release_frame=0，不能用 0）。
const HOLD_EVIDENCE_OVERRIDE = {
  ifa: {
    'skill|hold=1': { frame: 39, basis: 'src-hitmark', detail: 'skillCancelPlungeHitmark=39（NS 内 hold==1 → skillPlunge 落地/首个 hitmark；Q102 合成变体 al=69/cq=44）', src: 'ifa/skill.go:22' },
  },
  sigewinne: {
    'skill|hold=1': { frame: 66, basis: 'src-hitmark', detail: 'skillShortHoldHitmark=66（raw Rebound Hydrotherapy damage_delay=66）', src: 'sigewinne/skill.go:25' },
    'skill|hold=2': { frame: 90, basis: 'src-hitmark', detail: 'skillHoldHitmark=90（raw Rebound Hydrotherapy damage_delay=90）', src: 'sigewinne/skill.go:27' },
  },
};
const holdStat = {
  chars: 0, tables: 0, tiers: 0, skillTables: 0, aimTables: 0,
  modelChars: { stage: [], boolean: [], duration: [], ignore: [] },
  aimChars: [],
  tiersDetail: [],   // 每个非 tap 档位：{c,a,p,holdMs,frame,basis,detail,src,model,old:[旧档位]}
  dropped: [],       // 旧有 skill 档位但 Q104 删除的：{c,a,old,reason,model,src}
  legacy: { chars: 0, tables: 0, tiers: 0 },   // 旧 Q100 逻辑（legacyHoldTiers 复算）用于“与旧值对比”
  // BGI 通用 e(hold)=1000ms 落档对比（旧 Q100 表 → 新表；仅 skill；_holdTier 取 holdMs≤1000 的最高档）
  eHold1000: { ms: 1000, changed: [], fallToTap: [], above1000: [] },
};
const tlCons = {};
const tlConsBlocked = {};
// v0.26 / P4c：CD 重置等“逐角色硬编码 + 数据 source_mechanics/cons 门控”的命座机制（引擎规则消费；见 timeline_core.js
// TL_CONS_MECH 与 _ruleConsMechOnActionStart）。只收录在 constellations.json source_mechanics 里有证据的条目。
const tlConsMech = {};
const consCtx = new Map();   // 编辑名 -> 命座差分所需的原始变体上下文（状态字典/T20 之后统一构建）

function elementIndexOf(name) {
  const k = String(name || '').toLowerCase();
  return ELEM_INDEX[k] !== undefined ? ELEM_INDEX[k] : 0;
}

// v4.2 / 沃雅妮莎 BurstState N1（al28/cq15/hit15）：普通自动提取用默认 Buffer=120，Q 已自然结束才按 N1 → 只得到 Idle al26；
// 隔离无缓冲探针在 Q 动画仍为 BurstState 的 rel99 按 N1，实测 al28。候选文件带原始日志与 sha256，不覆盖/不修改外部 data；
// 这里读取候选、校验 raw log sha 后克隆 Vody 基础 N1 raw 结构补齐动作行；保留原 al26/al35 两行（不破坏 raw 溯源）。
function vodyanitsaBurstCandidateAction(charJson) {
  const gcsimRoot = path.dirname(GCSIM); // GCSIM 默认 ...\gcsim-extract\data
  const candFile = path.join(gcsimRoot, 'tool', 'v42_linnea_candidate', 'vodyanitsa_burst_state_n1_candidate.json');
  if (!fs.existsSync(candFile)) return null;
  const cand = readJson(candFile);
  if (cand.schema !== 'gcsim-v43-vodyanitsa-burststate-n1-candidate/1' || cand.character !== 'vodyanitsa') {
    throw new Error('沃雅妮莎 BurstState N1 候选 schema/character 不符：' + candFile);
  }
  const logFile = path.join(gcsimRoot, String(cand.raw_log || ''));
  if (!fs.existsSync(logFile)) throw new Error('沃雅妮莎 BurstState N1 候选 raw log 不存在：' + logFile);
  const logSha = crypto.createHash('sha256').update(fs.readFileSync(logFile)).digest('hex');
  if (logSha !== String(cand.raw_log_sha256 || '').toLowerCase()) {
    throw new Error('沃雅妮莎 BurstState N1 候选 raw log sha256 不符：' + logFile);
  }
  const prop = cand.proposed_action_variant || {};
  const step = cand.n1_burststate_step || {};
  if (prop.normal_index !== 1 || prop.animation_length !== 28 || prop.can_queue_after !== 15
    || step.animation_length !== 28 || step.can_queue_after !== 15) {
    throw new Error('沃雅妮莎 BurstState N1 候选动作/步骤关键帧不符（应为 N1 al28/cq15）');
  }
  const template = (charJson.actions || []).find((a) => a.action === 'attack' && (a.normal_index || 0) === 1 && a.animation_length === 26);
  if (!template || !template.hitmarks || !template.hitmarks[0]) throw new Error('找不到沃雅妮莎基础 N1（al26）raw 模板');
  const declared = prop.frames_declared || {};
  const frames = {};
  for (const k of ['skill', 'aim', 'special_skill', 'high_plunge', 'dash', 'jump', 'delay', 'invalid', 'charge', 'swap', 'walk', 'wait', 'burst', 'attack', 'low_plunge']) {
    if (typeof declared[k] !== 'number') throw new Error('沃雅妮莎 BurstState N1 候选 frames_declared 缺 ' + k);
    frames['to_' + k] = declared[k];
  }
  if (frames.to_invalid !== 28) throw new Error('沃雅妮莎 BurstState N1 候选 frames.to_invalid 必须等于 animation_length 28');
  const measuredHits = Array.isArray(step.hitmarks_relative_to_n1_start) ? step.hitmarks_relative_to_n1_start : [];
  if (measuredHits.length !== 1 || measuredHits[0].snapshot_delay !== 15) throw new Error('沃雅妮莎 BurstState N1 候选应恰有 1 个 snapshot_delay=15 的自身命中');
  const mh = measuredHits[0];
  const hm = Object.assign({}, template.hitmarks[0], {
    ability: String(mh.ability || 'Normal 0'), snapshot_delay: Number(mh.snapshot_delay), damage_delay: Number(mh.damage_delay),
    travel_delay: Number(mh.travel_delay || 0), element: String(mh.element || 'hydro'),
  });
  const out = JSON.parse(JSON.stringify(template));
  Object.assign(out, {
    action: 'attack', state: 'normal', normal_index: 1, animation_length: 28, can_queue_after: 15,
    frames, hitmarks: [hm], status_contexts: [], cooldowns: [], effects: [], energy: [], special_resources: [],
    // 明确标记：该行 hxd 来自隔离探针候选（模板 raw 的 v3.6 ICD 字段 + 候选实测 hit 时刻），
    // 不是旧 raw actions / hit_application.csv 的原始行；check 对它只做结构/ICD 合法性校验，
    // 不纳入旧 raw 的逐 hit CSV 对账；TL 动作行保留 hxdSyn 供追溯。
    hxdSyn: 'v42-vodyanitsa-burststate-n1-candidate',
    scenarios: [String(cand.scenario || '')],
    contexts: [{ active_statuses: [], normal_counter: 0, scenario: String(cand.scenario || '') }],
    input: {},
    notes: [
      'v4.3 candidate: Vodyanitsa N1 started while previous BurstState animation still current (isolated NoBuffer probe at rel99; burst al102/cq99). Source attack.go:52-60 windup=2 -> al28/cq15/snapshot15/damage25.',
      'candidate=' + path.relative(ROOT, candFile).replace(/\\/g, '/') + ' raw_log=' + String(cand.raw_log || '').replace(/\\/g, '/') + ' raw_log_sha256=' + logSha,
    ],
    preconditions: [], variant_selector: { distinguishing_statuses: [] },
  });
  return out;
}

// ---------- v0.35 六项真实缺帧候选（稳定目录 data/special_mechanics/v035） ----------
// 只从晋升后的稳定候选 JSON 取 ActionInfo/hits/status/cooldown；逐文件校验 PROMOTION_MANIFEST.sha256。
// 候选附加行带 v035 元数据（file/key/sha256/cond），hxd 为模板继承的合成数据，统一标 hxdSyn 交 checker 区分。
const V035_GAP_DIR = path.join(GCSIM, 'special_mechanics', 'v035');
const V035_GAP_MANIFEST = 'PROMOTION_MANIFEST.json';
const v035GapStat = {
  dir: V035_GAP_DIR, loaded: false, manifestSha256: '', files: {}, added: [], patched: [], removed: [], notes: [],
};
let v035GapCache = null;
function v035Sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function v035LoadCandidates() {
  if (v035GapCache) return v035GapCache;
  const mp = path.join(V035_GAP_DIR, V035_GAP_MANIFEST);
  if (!fs.existsSync(mp)) throw new Error('[v035-gaps] 缺少稳定晋升清单：' + mp);
  const mb = fs.readFileSync(mp);
  const man = JSON.parse(mb.toString('utf8'));
  if (man.status !== 'stable_curated') throw new Error('[v035-gaps] 晋升清单 status 非 stable_curated：' + man.status);
  v035GapStat.manifestSha256 = v035Sha256(mb);
  const files = {};
  for (const f of (man.files || [])) {
    const p = path.join(V035_GAP_DIR, f.name);
    if (!fs.existsSync(p)) throw new Error('[v035-gaps] 缺少候选文件：' + p);
    const buf = fs.readFileSync(p);
    const sha = v035Sha256(buf);
    if (sha !== f.sha256) throw new Error(`[v035-gaps] SHA256 不符 ${f.name}: ${sha} != ${f.sha256}`);
    if (/\.json$/i.test(f.name)) files[f.name] = JSON.parse(buf.toString('utf8'));
    v035GapStat.files[f.name] = { sha256: sha, bytes: buf.length };
  }
  v035GapStat.loaded = true;
  v035GapCache = { man, files };
  return v035GapCache;
}
function v035Frames(ai) {
  const d = ai.frames_declared || {};
  const keys = ['skill', 'burst', 'attack', 'charge', 'high_plunge', 'low_plunge', 'aim', 'dash', 'jump', 'swap', 'walk', 'wait', 'delay', 'special_skill'];
  const out = {};
  for (const k of keys) out['to_' + k] = Number.isFinite(Number(d[k])) ? Number(d[k]) : Number(ai.animation_length) | 0;
  out.to_invalid = Number.isFinite(Number(d.invalid)) ? Number(d.invalid) : (Number(ai.animation_length) | 0);
  return out;
}
function v035HitsFromTimeline(v) {
  const tl = (v && v.timeline_rel_to_action_start) || {};
  const hs = Array.isArray(tl.hitmarks) ? tl.hitmarks : [];
  // snapshot_paired=true 是主命中；swirl-/bloom 是反应附带日志/后续反应伤害，不入动作自身 hitmarks。
  return hs.filter((h) => h && h.snapshot_paired === true
    && !/^(swirl-|bloom)/i.test(String(h.ability || '')));
}
function v035Cooldowns(v) {
  const tl = (v && v.timeline_rel_to_action_start) || {};
  const out = [];
  for (const e of (tl.cooldown_timeline || [])) {
    if (e.op !== 'triggered') continue;
    if (e.type !== 'skill' && e.type !== 'burst') continue;
    const dur = Number(e.modified_cd_by_cdr ?? e.original_cd) | 0;
    if (!(dur > 0)) continue;
    out.push({
      type: e.type, start_delay: Number(e.frame_rel) | 0, duration: dur, modified_duration: dur,
      charges_remain: Number(e.charges_remain) | 0, cooldown_queue: String(e.cooldown_queue ?? dur),
      start_origin: 'cooldown_triggered', duration_origin: 'cooldown_triggered',
    });
  }
  return out;
}
function v035Effects(v, allowKeys) {
  const allow = new Set(allowKeys || []);
  const tl = (v && v.timeline_rel_to_action_start) || {};
  const out = [];
  for (const e of (tl.status_timeline || [])) {
    if (e.op !== 'added' || !allow.has(String(e.key || ''))) continue;
    const key = String(e.key);
    const dur = Number(e.duration) | 0;
    out.push({
      kind: /icd/i.test(key) ? 'icd' : 'status', key,
      start_delay: Number(e.frame_rel) | 0, duration: dur,
      infinite: !!e.infinite || !(dur > 0), operation: 'added',
      _v035Gap: true,
    });
  }
  return out;
}
function v035ApplyOverlay(charJson, gk) {
  const g = v035LoadCandidates();
  const editor = ({ furina: '芙宁娜', freminet: '菲米尼', lauma: '菈乌玛', prune: '布伦妮', columbina: '哥伦比娅', varka: '法尔伽' })[gk];
  if (!editor) return;
  const fname = {
    furina: 'furina_pneuma_e_candidate.json', freminet: 'freminet_pressure_candidates.json',
    lauma: 'lauma_normal_charge_candidate.json', prune: 'prune_skill_convert_candidate.json',
    columbina: 'columbina_charge_bloom_candidate.json', varka: 'varka_special_candidates.json',
  }[gk];
  const file = g.files[fname];
  if (!file) throw new Error('[v035-gaps] 未加载 ' + fname);
  const fsha = v035GapStat.files[fname].sha256;
  const acts = charJson.actions || (charJson.actions = []);
  const findRaw = (a, al) => acts.find((x) => x.action === a && (x.animation_length | 0) === (al | 0) && !x._v035Gap);
  const baseTemplate = (a, al) => {
    const r = findRaw(a, al);
    if (!r || !Array.isArray(r.hitmarks) || !r.hitmarks.length) throw new Error(`[v035-gaps] 找不到 ${gk} ${a} al${al} 命中模板`);
    return r;
  };
  const mkRaw = (key, v, action, opt) => {
    const ai = v.action_info;
    const o = opt || {};
    const tmpl = baseTemplate(o.templateAction || action, o.templateAl);
    const phys = o.physTemplateAl ? baseTemplate('attack', o.physTemplateAl) : null;
    const hs = v035HitsFromTimeline(v);
    const hitmarks = hs.map((h) => {
      const src = (phys && String(h.element) === 'physical') ? phys.hitmarks[0] : tmpl.hitmarks[0];
      const hh = JSON.parse(JSON.stringify(src));
      hh.ability = String(h.ability || '');
      hh.snapshot_delay = Number(h.snapshot_frame_rel) | 0;
      hh.damage_delay = Number(h.damage_frame_rel) | 0;
      hh.travel_delay = Number(h.travel_delay) | 0;
      hh.element = String(h.element || hh.element || 'physical');
      return hh;
    });
    const raw = {
      action: action, state: String(ai.state || action), normal_index: action === 'attack' ? 1 : 0,
      animation_length: Number(ai.animation_length) | 0, can_queue_after: Number(ai.can_queue_after) | 0,
      frames: v035Frames(ai), hitmarks, status_contexts: o.sc || [[]],
      cooldowns: v035Cooldowns(v), effects: v035Effects(v, o.statusAllow || []),
      energy: [], special_resources: [], scenarios: [`v035_gap:${key}`], input: {}, context: [], contexts: [],
      preconditions: [], probe: { v035_gap: true }, notes: ['v035 gap candidate; see v035 metadata'],
      _v035Gap: { file: fname, key, sha256: fsha, actionKey: action, cond: o.cond || null, note: o.note || '' },
    };
    if (o.p) raw.params = o.p.includes('=') ? Object.fromEntries(o.p.split('&').map((x) => { const [k, val] = x.split('='); return [k, Number(val)]; })) : { hold: Number(o.p) };
    if (o.pv) raw._v035Pv = o.pv;
    if (o.hxdSyn !== false) raw.hxdSyn = `v035-gaps:${fname}:${key}`;
    return raw;
  };
  const push = (key, v, action, opt) => {
    const raw = mkRaw(key, v, action, opt);
    acts.push(raw);
    const row = { c: editor, a: action, al: raw.animation_length, key, file: fname };
    v035GapStat.added.push(row);
  };
  if (gk === 'furina') {
    push('variants.0', file.variants[0], 'skill', {
      templateAl: 54, sc: [[]], statusAllow: ['furina-skill'],
      cond: { kind: 'furina-arkhe', arkhe: 'pneuma' },
      note: 'Pneuma E: Charge+34 切芒性；无伤害；status furina-skill 1746 / skill CD@10 1200。',
    });
  } else if (gk === 'freminet') {
    // raw attack al59 是 Attack 键在 stacks4 下的误归类（真实 State=skill）；移入 skill 池，不保留 attack 行。
    const oldIdx = acts.findIndex((x) => x.action === 'attack' && (x.animation_length | 0) === 59 && !x._v035Gap);
    const pv = file.pressure_variants || [];
    for (const v of pv) {
      const st = Number(v.stacks);
      if (st === 0) {
        const r0 = acts.find((x) => x.action === 'skill' && (x.animation_length | 0) === 55 && !x._v035Gap);
        if (r0) { r0._v035Cond = { kind: 'freminet-stacks', stacks: 0 }; r0._v035Note = 'stacks0（raw al55 保留）'; v035GapStat.patched.push({ c: editor, a: 'skill', al: 55, key: 'stacks0' }); }
        continue;
      }
      push(`pressure_variants[${st}]`, v, 'skill', {
        templateAl: 55, physTemplateAl: 59, sc: [['freminet-pers-time']], statusAllow: [],
        cond: { kind: 'freminet-stacks', stacks: st },
        note: st === 4 ? 'stacks4: LMB/E 都走 detonateSkill al59/cq41，仅 Physical Lvl4；Attack 键由 core 路由到 skill。'
          : `stacks${st}: E al55/cq47，Cryo Lvl${st}+Physical Lvl${st} 同帧。`,
      });
    }
    if (oldIdx >= 0) { acts.splice(oldIdx, 1); v035GapStat.removed.push({ c: editor, a: 'attack', al: 59, why: '旧误归类 Attack al59；真实 stacks4 State=skill' }); }
  } else if (gk === 'lauma') {
    const old = findRaw('charge', 64);
    if (old) {
      old._v035Cond = { kind: 'lauma-deer', state: 'enter' };
      // 旧 raw 的 context 只来自 burst/c1 场景；源码门槛是 deerStateReady + 无鹿形态，不是这些状态。
      old.status_contexts = [[]];
      v035GapStat.patched.push({ c: editor, a: 'charge', al: 64, key: 'enter' });
    }
    push('normal_charge_after_exit', file.normal_charge_after_exit, 'charge', {
      templateAl: 64, sc: [[]], statusAllow: [], cond: { kind: 'lauma-deer', state: 'normal' },
      note: '非 ready（鹿形态中或退出后240f冷却）普通重击 al68；ready 时旧 al64 进鹿形态。',
    });
  } else if (gk === 'prune') {
    push('convert_variant', file.convert_variant, 'skill', {
      templateAl: 59, sc: [['prune-skill-recast-window']], statusAllow: [], cond: { kind: 'prune-recast' },
      note: '窗口内重按 E → skillConvert al82，命中元素随吸收元素（候选 Pyro）；不新设 E CD，起手删窗口。',
    });
    // 把真实初始 E 的窗口状态挂到普通 E：候选只在 Pyro aura 下由真实 swirl 触发；TL 无 aura 条件，近似为 E 命中即开窗（限制）。
    const init = file.initial_e_variant;
    const eff = v035Effects(init, ['prune-skill-recast-window']);
    const old = acts.find((x) => x.action === 'skill' && (x.animation_length | 0) === 59 && !x._v035Gap
      && (!x.params || !Object.keys(x.params).length));
    if (old && eff.length) {
      old.effects = (old.effects || []).concat(eff);
      old._v035Note = 'E+26 加 prune-skill-recast-window(364f)；受控 Pyro aura/swirl 条件近似为命中即开窗（限制）';
      v035GapStat.patched.push({ c: editor, a: 'skill', al: 59, key: 'initial-window-effect' });
    } else throw new Error('[v035-gaps] Prune 初始 E 窗口 effect 注入失败');
  } else if (gk === 'columbina') {
    push('charge_bloom_variant', file.charge_bloom_variant, 'charge', {
      templateAl: 101, sc: [[]], statusAllow: [], cond: { kind: 'columbina-dew', min: 1 }, pv: null,
      note: 'Dew>0 时 ChargeAttackBloom al124；三段 Moondew Cleanse +62/+70/+92，Dew 在+55消耗；本模型只记 Dew>0/消耗，不建完整 VerdantDew。',
    });
  } else if (gk === 'varka') {
    const vv = file.variants || {};
    // 普通 E 的 raw sc 被 sturm-und-drang 污染；特殊 E 以 sturm 状态 + core 的 conversion/charges 条件严格门控。
    for (const row of acts) {
      if (row.action === 'skill' && (row.animation_length | 0) === 55 && !row._v035Gap && (!row.params || !Object.keys(row.params).length)) {
        row.status_contexts = [[]];
      }
    }
    // 旧普通重击 al81 是 non-Azure 回退（无 sturm/无转化/无 charges）；Azure 候选出现时不得与 sturm 同分抢首位。
    for (const row of acts) {
      if (row.action === 'charge' && (row.animation_length | 0) === 81 && !row._v035Gap) {
        row.status_contexts = [[]];
      }
    }
    push('variants.special_e_fourwinds', vv.special_e_fourwinds, 'skill', {
      templateAl: 55, sc: [['sturm-und-drang']], statusAllow: ['varka-a4-stacks'],
      cond: { kind: 'varka-special-e' },
      note: 'useSpecialSkill=sturm-und-drang && conversionElem四元素；消耗1 special charge(660f)；+34 Pyro/+43 Anemo。',
    });
    push('variants.special_ca_azure_skillstate_windup14', vv.special_ca_azure_skillstate_windup14, 'charge', {
      templateAl: 81, sc: [['sturm-und-drang']], statusAllow: ['varka-a4-stacks'], pv: ['active:skill'],
      cond: { kind: 'varka-azure-ca', prevState: 'skill' },
      note: 'Azure Devour: sturm + conversion + special charge；前态 SkillState → windup14 al89。',
    });
    push('variants.special_ca_azure_normalstate_windup0', vv.special_ca_azure_normalstate_windup0, 'charge', {
      templateAl: 81, sc: [['sturm-und-drang']], statusAllow: ['varka-a4-stacks'], pv: ['active:attack'],
      cond: { kind: 'varka-azure-ca', prevState: 'normal' },
      note: 'Azure Devour: sturm + conversion + special charge；前态 NormalAttackState → windup0 al75。',
    });
  }
}
function v035ActionMeta(a) {
  if (!a || (!a._v035Gap && !a._v035Cond && !a._v035Pv && !a._v035Note)) return null;
  const g = a._v035Gap || null;
  const out = {
    source: 'data/special_mechanics/v035',
    cond: a._v035Cond || (g && g.cond) || null,
    note: (g && g.note) || a._v035Note || '',
  };
  if (g) { out.file = g.file; out.key = g.key; out.sha256 = g.sha256; }
  return out;
}

function buildChar(editorName, gk, opts) {
  const charJson = readJson(path.join(GCSIM, 'characters', gk + '.json'));
  if (gk === 'vodyanitsa') {
    const candAction = vodyanitsaBurstCandidateAction(charJson);
    if (candAction) {
      if ((charJson.actions || []).some((a) => a.action === 'attack' && (a.normal_index || 0) === 1 && a.animation_length === 28)) {
        throw new Error('vodyanitsa raw 已含 al28 N1，勿重复叠加候选');
      }
      charJson.actions.push(candAction);
    } else {
      console.warn('⚠ 未找到沃雅妮莎 BurstState N1 候选文件，al28 变体不加入 TL');
    }
  }
  v035ApplyOverlay(charJson, gk);
  const isTraveler = !!opts.isTraveler;
  const di = loadDbInfo(opts.dbKey, isTraveler ? '旅行者' : editorName);
  dbInfoByGk.set(gk, di);
  const entry = {
    gk,
    n: isTraveler ? '旅行者' : editorName,
    en: charJson.name_en || (isTraveler ? 'Lumine' : editorName),
    el: opts.elementNo,
    elName: (charJson.element_zh || TRAVELER_ELEM_ZH[opts.elementNo] || '') + '元素',
    wp: charJson.weapon_class || '',
    rarity: (charJson.rarity === 4 || charJson.rarity === 5) ? charJson.rarity : (di.rarity || null),
    emax: num(charJson.energy && charJson.energy.max),
    bcost: num(charJson.energy && charJson.energy.burst_cost),
    tal: { a: di.tal.a, e: di.tal.e, q: di.tal.q, t4: di.tal.t4, t5: di.tal.t5 },
    cnames: {},
    actions: [],
    special: [],
  };
  for (let i = 1; i <= 6; i++) if (di.cnames[i]) entry.cnames[String(i)] = di.cnames[i];
  if (isTraveler) entry.hidden = true;
  tlChars[editorName] = entry;

  const csvRows = csvByChar.get(gk) || [];
  const hitIndex = buildHitIndex(charJson);
  // hitmark 元素兜底表：命座差分里的 hitmarks 是 [ability, snapshot, damage] 三元组（无 element），
  // 用 C0 全角色 hitmark 的 ability→element 映射补齐；仍然查不到的按角色元素兜底并计数。
  const abilityElem = new Map();
  for (const a of charJson.actions) {
    for (const h of (a.hitmarks || [])) if (h && h.ability && !abilityElem.has(h.ability)) abilityElem.set(h.ability, h.element || '');
  }
  const statusByKey = new Map();
  for (const r of (statusRowsByChar.get(gk) || [])) {
    if (!statusByKey.has(r.status_key)) statusByKey.set(r.status_key, []);
    statusByKey.get(r.status_key).push(r);
  }
  // v0.18 规则2：源动作 animation_length（帧）索引 —— 状态键的 source_action 形如 "skill[hold=1]"/"burst"，
  // 与 characters/<gk>.json 的 actions[].action+params 一一对应；同一动作组取最大 al（保守：越大的 al 越容易放行）。
  actionAlByGk.set(gk, buildActionAlMap(charJson.actions));
  // 状态字典覆盖 statuses.csv 里所有非 ICD 的 status_key（含只被命座/上下文引用的）
  for (const [rawKey, rows] of statusByKey) {
    const kinds = new Set(rows.map((r) => r.kind));
    if (kinds.size === 1 && kinds.has('icd')) continue;
    registerStatusFromCsv(gk, rawKey);
  }
  // 命座 effects 差分会引用 C0 没有、statuses.csv 也可能没有的状态键：先注册进字典，
  // 保证 TL_STATUSES 与 ef 的 status 下标在同一套编号里（否则命座新增效果会指向不存在的键）。
  preregisterConsStatuses(gk);

  const variants = [];
  for (let i = 0; i < charJson.actions.length; i++) {
    const a = charJson.actions[i];
    const p = paramsString(a);
    const st = a.state || '';
    const ni = num(a.normal_index);
    const rawFrames = FRAME_FIELDS.map((k) => {
      const v = a.frames && a.frames[k];
      return typeof v === 'number' ? v : null; // null = 数据缺失（不是合法的 0 帧）
    });
    const cq = Math.max(0, num(a.can_queue_after));
    const rawAl = typeof a.animation_length === 'number' ? a.animation_length : null;
    const alCalc = actionAlOf(a);
    if (alCalc === null) { alStat.droppedDegenerate++; continue; }
    const al = alCalc;
    if (rawAl === null || (typeof rawAl === 'number' && rawAl <= 0)) alStat.fallback++;
    const frames = rawFrames.map((v) => (v === null ? al : v));
    const rf = a.input && typeof a.input.release_frame === 'number' ? a.input.release_frame : null;

    // 命中（与命座差分共用 tlHmFromRaw；过滤规则见 §5.1.7 / EFFECT_NAME_RE / 跨动作族裁剪）
    // v0.23 / Q92：同一过滤决策下同步产出 hxd（与 hm 等长；全部无数据时不写该可选字段）。
    const hxd = [];
    const hm = tlHmFromRaw(a.hitmarks, a.action, hitIndex, abilityElem, charJson.element || '', hmStat, hxd);
    hxdStat.hitmarks += hxd.length;
    for (const x of hxd) if (x) hxdStat.withData++;

    // 效果（只保留非 ICD 且 duration>0 / infinite）
    //
    // 去重（v1.2 / 历史进展记录 D7）：gcsim 的 actions[] 会把同一动作在多个 status_contexts 下观测到的
    // effects 合并到一条记录里（例如茜特菈莉 tap E 的 status_contexts = [[], ['nightsoul-blessing']]，
    // 同一条 effect 因此出现两次，operation 分别是 overridden/refreshed 与 added）。
    // 引擎按 status_key 存状态，同 key 同一时刻重复登记只会让增益轴画出重复段并重复调度移除事件，
    // 因此构建期按「status + start + duration + kind」去掉完全重复的条目（保留先出现的一条；
    // 同 key 但 start/duration 不同的条目是真实的刷新/多段，不能删）。
    const ef = tlEfFromRaw(a.effects, gk, statusByKey, effStat, 'c0');
    // v0.30 / variant30：基尼奇 Loop Shot 1 提取伪影修正（hm/hxd/ef；见 v030KinichLoopShotFix）。
    {
      const fix = v030KinichLoopShotFix(gk, a, al);
      if (fix) {
        hm.splice(0, hm.length, ...fix.hm);
        hxd.splice(0, hxd.length, ...fix.hxd);
        ef.splice(0, ef.length, ...fix.ef);
        kinichLoopShotStat.fixed++;
        if (!kinichLoopShotStat.chars.includes(editorName)) kinichLoopShotStat.chars.push(editorName);
        kinichLoopShotStat.hm = fix.hm;
        kinichLoopShotStat.hxd = fix.hxd;
        kinichLoopShotStat.ef = fix.ef;
      }
    }

    // 冷却（P4c / §3.1）：cd 条目扩成可选 4 元组 [type, start, duration, charges]。
    //   · charges = characters.json 的 cooldowns[].charges_remain + 1（总充能次数；1 省略以省体积）；
    //   · 「多段 CD + 充能」本轮不组合：charges>1 的变体必须只有 1 条 cd 条目，否则构建期降级为 1 并计数；
    //   · Q（burst）本轮不做多充能（引擎只对 E 多充能），数据里若出现 >1 同样降级为 1 并计数。
    const cd = [];
    for (const c of (a.cooldowns || [])) {
      const type = c.type === 'skill' ? 0 : c.type === 'burst' ? 1 : -1;
      if (type < 0) continue;
      const charges = Math.max(1, (num(c.charges_remain) | 0) + 1);
      cd.push({ type, start: num(c.start_delay) | 0, duration: num(c.duration) | 0, charges });
    }
    let multiDegraded = false;
    if (cd.some((x) => x.charges > 1)) {
      const badSegment = cd.length !== 1;
      const badBurst = cd[0].type !== 0;
      if (badSegment || badBurst) {
        if (badSegment) chargeStat.degradedMultiSegment++;
        if (badBurst) chargeStat.degradedBurst++;
        chargeStat.degradedEntries += cd.filter((x) => x.charges > 1).length;
        for (const x of cd) x.charges = 1;
        multiDegraded = true;
      }
    }
    const cdOut = cd.map((x) => (x.charges > 1 ? [x.type, x.start, x.duration, x.charges] : [x.type, x.start, x.duration]));
    if (multiDegraded) {
      console.warn('⚠ ' + editorName + ' 的「' + a.action + '」带多段 CD / Q 充能（charges_remain），本轮不组合 → 已降级为 1 个充能');
    }
    if (cdOut.some((x) => x.length > 3 && x[3] > 1)) {
      chargeStat.c0Variants++;
      chargeStat.c0Chars.add(editorName);
    }

    // 能量（只保留 drain；add_energy 是随机回能，v1 不模拟）
    const en = [];
    for (const e of (a.energy || [])) {
      if (e.kind === 'drain') { en.push([0, num(e.start_delay) | 0, num(e.amount)]); energyStat.drain++; }
      else if (e.kind === 'add_energy') energyStat.addDropped++;
    }

    // 粒子
    const pa = particleMap.get(gk + '|' + variantKeyOf(a.action, p, st, ni)) || [];
    particleStat.attached += pa.length;

    // 腾空：0=不腾空，1=SetAirborne，2=jump 窗口/下落窗口
    let air = 0;
    const row = csvRows[i];
    if (row) {
      if (row.airborne_sets === 'True') air = 1;
      else if ((row.airborne_trigger || '').trim() || (row.plunge_window || '').trim()) air = 2;
    }
    if (air === 0) airStat.none++; else if (air === 1) airStat.setAirborne++; else airStat.window++;

    // 状态上下文（v0.26 触发条件审计：已核实变体用 VARIANT_SC_OVERRIDES 覆写；见文件头表）
    // v0.29：先查状态类补全族（VARIANT_SC_OVERRIDES_V029，按 raw hm 元素/ability 消歧同 al 重复行），再回退既有表。
    const scOverrideV029 = variantScOverrideV029Of(gk, a, p, ni, al);
  const scOverride = scOverrideV029 || variantScOverrideOf(gk, a.action, p, ni, al, a.status_contexts);
    const sc = (scOverride || a.status_contexts || []).map((set) => set.map((k) => registerStatusFromCsv(gk, k)));
    if (scOverrideV029) {
      scV029Stat.count++;
      scV029Stat.keys.push(gk + '/' + a.action + (p ? '[' + p + ']' : '') + '/ni' + ni + '/al' + al);
    }
    if (scOverride) {
      scOverrideStat.count++;
      scOverrideStat.keys.push(gk + '/' + a.action + (p ? '[' + p + ']' : '') + '/ni' + ni + '/al' + al);
    }

    // ---------- P4c / §2.3 + P3 / §1.4：动作可用性门槛（preconditions → 可选 pr 数组） ----------
    // pr 元素：
    //   [0, energyMin]     该变体可用需要能量 ≥ energyMin（数据里只有菲林斯/瓦雷莎的特殊 Q 是 30；
    //                      普通 Q 用角色级 bcost，不写。generic「Energy == EnergyMax」amount==bcost 的条目跳过）
    //   [1, statusKeyIdx]  该变体在对应状态激活时禁用（status.forbid 共 13 条：丝柯克七相 E/普通 Q、
    //                      基尼奇/玛拉妮/希诺宁夜魂加持 CA、闲云云化 N1/CA）
    //   [2, resIdx, min]   P3 新增：资源下限门槛（已建模资源：玛薇卡 burst 战斗意志 100、丝柯克普通 Q 蛇之狡谋 50、
    //                      兹白特殊 E 时隙浮光 70；未建模资源（桑多涅 decoding_power）不输出，只计数）
    //   [3, resIdx, delay] P3 新增：动作开始时把该资源清零（玛薇卡 Q delay 0；丝柯克普通 Q delay 7）
    const pr = [];
    for (const p of (a.preconditions || [])) {
      if (!p || typeof p !== 'object') continue;
      precondStat.total++;
      if (p.kind === 'energy') {
        const amt = num(p.amount);
        // 特殊 Q（短 Q 30）才低于角色级 Q 消耗；generic「Energy == EnergyMax」amount==bcost 不写
        if (amt > 0 && amt < entry.bcost && !pr.some((x) => x[0] === 0 && x[1] === amt)) {
          pr.push([0, amt]);
          precondStat.energy++;
        }
        continue;
      }
      if (p.kind === 'status') {
        if (p.forbid) {
          const raw = String(p.status || '');
          const sid = raw ? registerStatusFromCsv(gk, raw) : -1;
          if (sid < 0) { precondStat.forbidUnmapped++; continue; }
          if (!pr.some((x) => x[0] === 1 && x[1] === sid)) {
            pr.push([1, sid]);
            precondStat.forbid++;
            precondStat.forbidStatusKeys.add(statusKeys[sid]);
          }
        } else {
          // 正面状态要求：由变体选择（status_contexts）负责，本轮不写 pr
          precondStat.skippedStatusRequired++;
        }
        continue;
      }
      if (p.kind === 'resource') {
        // §1.4：已建模资源 → [2] 下限门槛 / [3] 动作开始清零；未建模 → 不输出（保持旧行为，只计数）。
        // skippedResource 口径不变：所有 kind=resource 的 preconditions 都计入（当前 6 条）。
        precondStat.skippedResource++;
        const resName = String(p.resource || '');
        const resIdx = TL_RES_IDX[resName];
        const modeled = resIdx !== undefined && resModeled(editorName, resName);
        if (p.min !== undefined && p.min !== null) {
          if (modeled) {
            const min = num(p.min);
            if (min > 0 && !pr.some((x) => x[0] === 2 && x[1] === resIdx)) {
              pr.push([2, resIdx, min]);
              precondStat.resourceMin++;
            }
          } else {
            precondStat.resourceSkippedUnmodeled++;
          }
          continue;
        }
        if (p.consume_all) {
          if (modeled) {
            const delay = Math.max(0, num(p.delay_frames) | 0);
            if (!pr.some((x) => x[0] === 3 && x[1] === resIdx)) {
              pr.push([3, resIdx, delay]);
              precondStat.resourceConsumeAll++;
            }
          } else {
            precondStat.resourceSkippedUnmodeled++;
          }
          continue;
        }
        // p.max（桑多涅 CA 的 < max）等无法建模的资源条件：本轮不输出
        precondStat.resourceSkippedUnmodeled++;
        continue;
      }
      precondStat.skippedOther++;
    }
    if (pr.length) precondStat.variantsWithPr++;

    // ---------- P3 / §1.2-1.3：特殊资源事件（可选 sr） ----------
    const sr = tlSrFromRaw(editorName, a);
    if (sr && sr.length) {
      resStat.variants++;
      resStat.events += sr.length;
      resStat.chars.add(editorName);
    }

    const idx = tlActions.length;
    const actionRec = {
      c: editorName, a: a.action, p, st, ni, al, cq, f: frames, hm, ef, cd: cdOut, en, pa, air, sc, rf,
    };
    // v0.23 / Q92：可选字段 hxd（与 hm 等长；元素 null 或 [icdIdx,durabApplied,haltFrames,factor,flags]）。
    // 全部槽位都无数据（缺 v3.6 字段）时省略该字段，保持旧产物形态（引擎/工具按可选处理）。
    if (hxd.length && hxd.some((x) => x !== null)) {
      actionRec.hxd = hxd;
      hxdStat.variants++;
      hxdStat.chars.add(editorName);
    }
    // v4.2：候选补入行显式标 synthetic（当前仅沃雅妮莎 BurstState N1 al28）；校验器按此跳过旧 raw CSV 逐 hit 对账，
    // 但仍校验 hxd 长度/元组/ICD 下标/ICD 对存在。不得给 raw 行设置该字段。
    if (a.hxdSyn) {
      actionRec.hxdSyn = String(a.hxdSyn);
      hxdStat.syntheticVariants++;
      hxdStat.syntheticHitmarks += hxd.filter((x) => x !== null).length;
      if (!hxdStat.syntheticSources.includes(String(a.hxdSyn))) hxdStat.syntheticSources.push(String(a.hxdSyn));
    }
    if (pr.length) actionRec.pr = pr;
    if (sr && sr.length) actionRec.sr = sr;
    // v0.29：前置动作谓词 pv（仅“直接前置动作/长按档”决定的变体；见文件头 PV_RULES）。
    const pv = variantPvOf(gk, a.action, al);
    if (pv && pv.length) {
      actionRec.pv = pv;
      pvStat.variants++;
      pvStat.chars.add(editorName);
      for (const t of pv) pvStat.byToken[t] = (pvStat.byToken[t] || 0) + 1;
    }
    // v0.35 缺帧候选：部分变体只按当前动作族 pv（Varka Azure CA windup）选择；meta 供 selector tests 追溯。
    if (Array.isArray(a._v035Pv) && a._v035Pv.length) {
      actionRec.pv = a._v035Pv.slice();
      if (!(pv && pv.length)) {
        pvStat.variants++;
        pvStat.chars.add(editorName);
        for (const t of actionRec.pv) pvStat.byToken[t] = (pvStat.byToken[t] || 0) + 1;
      }
    }
    const v035meta = v035ActionMeta(a);
    if (v035meta) actionRec.v035 = v035meta;
    // v0.29：aimDefault 行（raw params 无 hold）真实档位=角色默认档 → 写 ht，供 core 按意图档位过滤（tap 不误选满蓄行）。
    if (a.action === 'aim' && !(a.params && Object.prototype.hasOwnProperty.call(a.params, 'hold'))) {
      const htTier = AIM_DEFAULT_HOLD[gk] || 1;
      actionRec.ht = htTier;
      htStat.variants++;
      htStat.chars.add(editorName);
      htStat.byTier[htTier] = (htStat.byTier[htTier] || 0) + 1;
    }
    tlActions.push(actionRec);
    entry.actions.push(idx);
    // v0.26 / Q108：ns_context=true 是“NS 内特化变体”（伊法 skillPlunge 等）；hold 档位/旧值复算不应把它算进常规 hold 档
    variants.push({ a: a.action, p, st, ni, al, cq, f: frames, rf, ordinal: 0, raw: a, tlIdx: idx, ns: !!a.ns_context });
  }

  // 同一动作类型组内的序号（TL_CONS 的 v）
  const ord = new Map();
  for (const v of variants) {
    const n = ord.get(v.a) || 0;
    v.ordinal = n;
    ord.set(v.a, n + 1);
  }

  buildHold(editorName, gk, variants, charJson, hitIndex);
  buildChargeHold(editorName, gk, variants);
  // 命座差分放到状态字典与 T20 裁决之后统一构建（见 buildAllConstellations）：
  // effects 的 status 键下标与 T20 裁决都依赖最终 TL_STATUSES。
  consCtx.set(editorName, {
    gk, variants, charJson, hitIndex, abilityElem, statusByKey,
    fallbackElement: charJson.element || '',
  });
}

// ---------- 短长按阈值（历史设计文档 §5.1.5 / R-I6；v0.25 / Q104 逐角色 hold 语义重算） ----------
// Q104 规则（替换 v0.24/Q100 的 holdNo×500 兜底、Math.max(500, rf) 最小阈值与 1000ms 硬拆）：
//   ① 阈值 = “按住多久才能确定选到该档”的最短可证明时长：
//      本动作自身首个 hitmark（snapshot>0 用 snapshot，否则 damage_delay —— 覆盖 release_frame=0 但 hitmark 非 0 的
//      希格雯/万叶/温迪/钟离等）→ 无 hitmark 时首个非瞬时 effect → 首个正延时 special resource → 源码 hitmark 常量
//      （仅希格雯 skill：Rebound Hydrotherapy 被跨动作族裁剪，取 skill.go:25/27 的 66/90）。全无证据 → 删档，不填猜测值。
//   ② skill 档位按源码 hold 语义（HOLD_SKILL_MODEL）：stage → tap+hold=1+hold=2；boolean/duration → tap+hold=1；
//      源码不读 hold / 仅起手延迟 / 仅 NS 派生 → 不建表（引擎无表兜底：hold 取 p 最大变体）。
//   ③ 弓 aim 保持“一段/二段瞄准 hitmark”：每档取同 p 多变体里最早的自身 hitmark（如提纳里 hold=1 取 Wreath 33f）。
//   ④ 行为复核：hold=1 与 tap 全等、或 stage 的 hold=2 与 hold=1 全等、或 stage 阈值非递增 → 对应档删除并留痕。
// ---------- v0.27 / P1：左键长按阶段阈值（TL_CHARGE_HOLD，不改 TL_HOLD 结构与校验） ----------
// 用户口径：重击的长按时间选择优先参照首个 hitmark；普攻/重击仍按长按时间做阶段选择（tap/短按=普攻，达到阈值=重击）。
// 阈值证据（Q7/Q104 同标准）：
//   charge 变体自身首个 hitmark（TL_ACTIONS.hm：snapshot>0 用 snapshot，否则 damage_delay）
//   → 无 hitmark 时首个非瞬时 effect（TL_ACTIONS.ef start_delay>0）
//   → 无证据回退重击经验值 0.2s（12f，记 anomaly:no-evidence，不编造）。
// 多 charge 变体：状态型（sc 非空）仍由引擎按当前状态选；主变体 = scenarios 含 `charge_direct`（冷态默认重击）
//   → 其次 `charge_after_n1` → 再其次首个（Lead 核对 actions.csv）；阈值取主变体证据；引擎 `_pickVariant` 对 charge
//   sc 并列时 tie-break 到 primaryAl。非状态型并列变体阈值不同者逐条记 anomaly 交用户决策（不按 hold 在并列变体间硬切）。
//   release_frame（探针“跨动作族首个 hit 快照”，如夏洛蒂 rf=50 而自身 Charge@67）只作异常对照，不当阈值。
function buildChargeHold(editorName, gk, variants) {
  const ms = (f) => Math.round((f * 1000) / 60);
  const items = variants.filter((v) => v.a === 'charge');
  if (!items.length) return;
  const isShort = (v) => String((v && v.p) || '') === 'short=1';
  const firstHit = (rec) => {
    const arr = (rec.hm || []).map((h) => ((Number(h[0]) || 0) > 0 ? Number(h[0]) : Number(h[1]) || 0)).filter((f) => f > 0).sort((a, b) => a - b);
    if (!arr.length) return null;
    const hit = (rec.hm || []).find((h) => ((Number(h[0]) || 0) > 0 ? Number(h[0]) : Number(h[1]) || 0) === arr[0]);
    return { frame: arr[0], basis: 'hm', detail: `hm @snap${hit ? hit[0] : '?'}/dmg${hit ? hit[1] : '?'}` };
  };
  const firstEf = (rec) => {
    const efs = (rec.ef || []).map((e) => Number(e[1]) || 0).filter((f) => f > 0).sort((a, b) => a - b);
    return efs.length ? { frame: efs[0], basis: 'ef', detail: `ef start @${efs[0]}` } : null;
  };
  const hasScenario = (v, name) => !!(v.raw && Array.isArray(v.raw.scenarios) && v.raw.scenarios.includes(name));
  const rows = items.map((v) => {
    const rec = tlActions[v.tlIdx] || {};
    const ev = firstHit(rec) || firstEf(rec);
    return {
      al: v.al, rf: (v.rf === null || v.rf === undefined ? null : v.rf),
      scEmpty: (rec.sc || []).some((s) => Array.isArray(s) && s.length === 0),
      scenarios: (v.raw && Array.isArray(v.raw.scenarios)) ? v.raw.scenarios.slice() : [],
      frame: ev ? ev.frame : null, basis: ev ? ev.basis : 'fallback-0.2s',
      detail: ev ? ev.detail : '无 hitmark/effect 证据 → 回退重击经验值 0.2s（12f）',
    };
  });
  // 主变体（v0.27 / P1 按 Lead 核对 actions.csv）：`charge_direct`（冷态默认重击）优先 → `charge_after_n1` → 首个。
  // 例：荒泷一斗 al=131（不是文件中首个 al=109，那是 skill 后 Kesagiri Final）；赛诺 al=63（al=65 是 cyno-a1 burst 态）；
  // 流浪者 al=69（al=67 是 after_n1）；玛拉妮 al=113（al=100 是 after_n1）；伊安珊 al=55；凝光 al=82；胡桃 al=62；
  // 玛薇卡 al=99；丝柯克 al=53；伊法 al=86；瓦雷莎 al=143。
  let primary = items.findIndex((v) => hasScenario(v, 'charge_direct'));
  if (primary < 0) primary = items.findIndex((v) => hasScenario(v, 'charge_after_n1'));
  if (primary < 0) primary = 0;
  const prim = rows[primary];
  // v0.29 / 规则 C（用户 2026-12-16）：进入重击的实际长按时间与 hitmark 解耦 —— 除多段蓄力重击（那维莱特保留 232f）外，
  // 其余重击统一按 15f 处理；hitmark/effect 证据帧仅作记录（evidenceFrame/evidenceBasis），不再当作阈值。
  const ruleFrames = gk === 'neuvillette' ? 232 : 15;
  const ruleTag = gk === 'neuvillette' ? 'v0.29-charge-232f（多段蓄力重击保留）' : 'v0.29-charge-15f';
  const holdFrames = ruleFrames;
  const holdMs = ms(holdFrames);
  const evidenceFrame = prim.frame !== null ? prim.frame : 12;
  const anomaly = [];
  if (prim.frame === null) anomaly.push('no-evidence:fallback-0.2s');
  else {
    if (holdFrames < 10) anomaly.push(`short:${holdFrames}f(${holdMs}ms)`);
    if (holdFrames > 90) anomaly.push(`long:${holdFrames}f(${holdMs}ms)`);
    // v0.27 / P1（Lead 核对）：阈值 >1000ms → BGI 通用 `charge()`（默认 1000ms）会判成普攻（与弓 Q104 甘雨 74f 同口径）；
    // 全部列入 anomaly，不静默改阈值。
    if (holdMs > 1000) anomaly.push(`over-1000ms:${holdFrames}f(${holdMs}ms)`);
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i !== primary && r.frame !== null) {
      if (isShort(items[i])) continue;   // v0.31：短重击（p='short=1'）的 hit 30/58 是短重击自身证据，不是 full 阈值变体 → 不记 multi-variant/过短
      if (r.frame < 3) anomaly.push(`variant${i}-too-short:${r.frame}f`);
      if (prim.frame !== null && r.frame !== prim.frame) anomaly.push(`multi-variant:primary=${prim.frame}f/v${i}=${r.frame}f`);
      if (r.frame !== null && ms(r.frame) > 1000) anomaly.push(`over-1000ms:v${i}:${r.frame}f(${ms(r.frame)}ms)`);
    }
    if (r.frame !== null && r.rf !== null && r.rf > 0 && r.rf !== r.frame) anomaly.push(`rf≠evidence:v${i}:rf=${r.rf}/ev=${r.frame}`);
    if (r.basis === 'ef') anomaly.push(`no-hm:v${i}:ef@${r.frame}`);
  }
  for (let i = 0; i < items.length; i++) {
    const rec = tlActions[items[i].tlIdx] || {};
    const h = firstHit(rec);
    const e = firstEf(rec);
    if (h && e && h.frame !== e.frame) anomaly.push(`hm≠ef:v${i}:hm=${h.frame}/ef=${e.frame}`);
  }
  const uniq = [...new Set(anomaly)];
  // 那维莱特额外口径（Lead 核对源码）：232f 是 initialLegalEvalDur=209 无水滴时首 tick（3 水滴可降到 0）；
  // v0.31：shortChargeHitmark=27 的 short CA 已提取（raw-v41，见 short 字段）→ 阈值仍按 full 232f；short 走短重击分支。
  if (gk === 'neuvillette') uniq.push('source:initialLegalEvalDur=209（无水滴首 tick；3 水滴可降到 0）；shortChargeHitmark=27（short CA 已提取 raw-v41：hit=(windup+3)+(27+windup)=30+2*windup → 30/58；full 232f 阈值保留）');
  tlChargeHold[editorName] = {
    holdMs, holdFrames, basis: prim.basis, detail: prim.detail,
    rule: ruleFrames === 232 ? 'v0.29-charge-232f' : 'v0.29-charge-15f',
    ruleFrames,
    evidenceFrame, evidenceBasis: prim.basis, evidenceDetail: prim.detail,
    src: `v0.29 规则 C：阈值 = ${ruleFrames}f（${ruleTag}）；证据帧 ${evidenceFrame}f（${prim.basis === 'hm' ? '首个自身 hitmark' : prim.basis === 'ef' ? '首个 effect start_delay' : '无证据 → 0.2s 经验值'}）；gcsim-extract characters/${gk}.json charge 变体（${items.length} 个）`,
    primaryAl: prim.al, primaryScenario: prim.scenarios.includes('charge_direct') ? 'charge_direct' : (prim.scenarios.includes('charge_after_n1') ? 'charge_after_n1' : 'first'), multi: items.length,
    variants: rows.map((r, i) => ({ al: r.al, holdFrames: r.frame, holdMs: r.frame === null ? null : ms(r.frame), basis: r.basis, detail: r.detail, rf: r.rf, scenarios: r.scenarios, ...(isShort(items[i]) ? { short: true } : {}) })),
    anomaly: uniq,
  };
  // v0.31 / 那维短重击：p='short=1' 的 short CA 变体（raw-v41 两个：windup 14 → al101/hit58；windup 0 → al87/hit30）。
  // 与 full CA 的关系：同一 LMB 输入/特化 charge(ms) 的按住时长分档 —— full 阈值 holdFrames=232 保留（≥232 → p='' full）；
  // 短重击至少按到 short.minHoldFrames（15f/250ms，v0.29 统一长按阈值）才成立；更短仍是 N1。选哪一行由 pv `active:*` 决定
  // （起手时上一动画是否仍在执行；core `_activeStateToken`）；full 不走 pv。
  if (gk === 'neuvillette') {
    const sRows = [];
    for (let i = 0; i < items.length; i++) {
      if (!isShort(items[i])) continue;
      const rec = tlActions[items[i].tlIdx] || {};
      const h = firstHit(rec);
      sRows.push({
        al: items[i].al, cq: (rec.cq === undefined ? null : rec.cq), windup: (items[i].al | 0) - 87,
        hit: h ? h.frame : null, pv: Array.isArray(rec.pv) ? rec.pv.slice() : [],
        scenarios: rows[i].scenarios,
      });
    }
    sRows.sort((a, b) => b.al - a.al);
    tlChargeHold[editorName].short = {
      p: 'short=1',
      minHoldFrames: chargeHoldStat.shortMinFrames, minHoldMs: ms(chargeHoldStat.shortMinFrames),
      fullHoldFrames: ruleFrames, fullHoldMs: holdMs,
      variants: sRows,
      rule: 'v0.31 那维短重击：按住 H 帧（BGI 特化=实际 KeyDown→KeyUp 帧数；generic LMB=释放帧−按下帧）：H≥232 → full CA（p=\'\'，按下帧锚点）；15≤H<232 → short CA（p=\'short=1\'）；H<15 → N1（点按/极短）。短重击 windup 由起手时 active 状态选：active:none/dash/jump/walk/swap → windup14（al101/hit58）；active:attack/skill/burst/charge/aim/plunge → windup0（al87/hit30）。',
      src: 'neuvillette/charge.go:27,69-81,154-193（shortChargeHitmark=27；windup 14/0；hit=(windup+3)+(27+windup)=30/58；al=87/101；cq=25/39；Charge Attack 命中 Hydro/dur25/ICDTagNone）；raw-v41 charge_*_short',
    };
    chargeHoldStat.shortChars.push(editorName);
    chargeHoldStat.shortVariants += sRows.length;
  }
  chargeHoldStat.chars++;
  chargeHoldStat.variants += items.length;
  if (items.length > 1) chargeHoldStat.multiChars.push(editorName);
  if (uniq.length) { chargeHoldStat.anomalyChars.push(editorName); for (const a of uniq) chargeHoldStat.anomalies.push({ c: editorName, a }); }
}

function buildHold(editorName, gk, variants, charJson, hitIndex) {
  const ms = (f) => Math.round((f * 1000) / 60);
  const evOf = holdEvidenceByGk.get(gk) || null;
  const modelInfo = HOLD_SKILL_MODEL[gk] || null;
  const skillRead = !!(evOf && evOf.skillRead);
  let skillModel = modelInfo ? modelInfo.model : (skillRead ? 'boolean' : 'ignore');
  let skillModelSrc = modelInfo ? modelInfo.src : (skillRead ? 'auto: skill.go 读 p["hold"]（未登记语义 → 按 boolean 单长按档收窄）' : '源码 skill 未读 p["hold"]');
  if (modelInfo && modelInfo.model !== 'ignore' && !skillRead) {
    skillModel = 'ignore';
    skillModelSrc = '降级：model=' + modelInfo.model + ' 但源码 skill 未读 p["hold"]';
  }
  // 行为签名：剔除探针噪声字段（rf 输入时序、sc 状态上下文、pa 粒子观测、hxd 命中附着），
  // 只比较动作实际的帧表/命中/效果/冷却/能量/空战/源动作字段。
  const behaviorSigOf = (v) => {
    const rec = tlActions[v.tlIdx];
    if (!rec) return JSON.stringify({ al: v.al, cq: v.cq, f: v.f });
    const o = {};
    for (const k of ['al', 'cq', 'f', 'hm', 'ef', 'cd', 'en', 'air', 'pr', 'sr']) if (rec[k] !== undefined) o[k] = rec[k];
    return JSON.stringify(o);
  };
  const sigSet = (action, p) => new Set(variants.filter((v) => v.a === action && (v.p || '') === p).map(behaviorSigOf));
  const sameSigSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  // 自身 hitmark 的动作族白名单：skill 允许 aim（希格雯 Rebound Hydrotherapy 会出现在 aim tail 探针里）；aim 只允许 aim。
  // 其他动作族（burst/attack/charge/plunge…）的跨场景命中与探针 tail 命中不计入阈值证据。
  const ownAllowed = (action) => (action === 'aim' ? new Set(['aim']) : new Set(['skill', 'aim']));
  const ownHit = (ability, action) => {
    const info = hitIndex && hitIndex.get ? hitIndex.get(ability) : null;
    if (!info || !info.types) return true;
    const allow = ownAllowed(action);
    for (const t of info.types) if (!allow.has(t)) return false;
    return true;
  };
  const evidenceOf = (v, action) => {
    const p = v.p || '';
    const ov = HOLD_EVIDENCE_OVERRIDE[gk] && HOLD_EVIDENCE_OVERRIDE[gk][action + '|' + p];
    if (ov && ov.frame > 0) return { frame: ov.frame, basis: ov.basis, detail: ov.detail, src: ov.src };
    const raw = v.raw || {};
    const hs = (raw.hitmarks || [])
      .filter((h) => Number(h.snapshot_delay) >= 0 && ownHit(h.ability, action))
      .map((h) => {
        const snap = Number(h.snapshot_delay) || 0;
        const dmg = Number(h.damage_delay) || 0;
        return { f: snap > 0 ? snap : dmg, snap, dmg, ability: h.ability };
      })
      .filter((x) => x.f > 0)
      .sort((x, y) => x.f - y.f);
    if (hs.length) {
      const h = hs[0];
      return { frame: h.f, basis: h.snap > 0 ? 'hm-snap' : 'hm-dmg', detail: h.ability + ' @snap' + h.snap + '/dmg' + h.dmg, src: gk + '.json hitmarks' };
    }
    const efs = (raw.effects || []).map((e) => ({ f: Number(e.start_delay) || 0, key: e.key })).filter((x) => x.f > 0).sort((x, y) => x.f - y.f);
    if (efs.length) return { frame: efs[0].f, basis: 'ef-start', detail: 'effect ' + efs[0].key + ' @' + efs[0].f, src: gk + '.json effects' };
    const srs = (raw.special_resources || []).map((e) => ({ f: Number(e.start_delay) || 0, k: e.kind, r: e.resource })).filter((x) => x.f > 0).sort((x, y) => x.f - y.f);
    if (srs.length) return { frame: srs[0].f, basis: 'sr-gain', detail: srs[0].r + ' ' + srs[0].k + ' @' + srs[0].f, src: gk + '.json special_resources' };
    return null;
  };
  const evOfP = (action, p) => {
    const evs = variants.filter((v) => v.a === action && (v.p || '') === p).map((v) => evidenceOf(v, action)).filter((e) => e && e.frame > 0);
    if (!evs.length) return null;
    evs.sort((x, y) => x.frame - y.frame);
    return evs[0];
  };
  // 旧 Q100 逻辑复算（仅写入 TL_META.stats.hold 做“与旧值对比”；不参与产物生成）。
  // 逻辑与原 buildHold 一致：raw release_frame 取同 p 最早；skill 阈值 max(500, rf)/缺 rf→holdNo×500；
  // 高 hold 档阈值 <= 前档时，仅当 skill hold=2 + 源码读 hold + hold1/hold2 全字段有差异才按 500/1000 拆档，否则后档覆盖前档。
  const legacyCache = {};
  const legacyTiersOf = (action) => {
    if (action in legacyCache) return legacyCache[action];
    // v0.26 / Q108：旧值复算只看常规变体（ns_context 是 v3.8 新增的 NS 内特化变体，不应改写旧 Q100 档位）
    const legacyVariants = variants.filter((v) => !v.ns);
    const variantSigOf = (v) => {
      const rec = tlActions[v.tlIdx];
      if (!rec) return JSON.stringify({ al: v.al, cq: v.cq, f: v.f, rf: v.rf });
      const sig = {};
      for (const k of Object.keys(rec).sort()) if (k !== 'c' && k !== 'a' && k !== 'p') sig[k] = rec[k];
      return JSON.stringify(sig);
    };
    const s1 = new Set(legacyVariants.filter((v) => v.a === 'skill' && (v.p || '') === 'hold=1').map(variantSigOf));
    const s2 = new Set(legacyVariants.filter((v) => v.a === 'skill' && (v.p || '') === 'hold=2').map(variantSigOf));
    const hold2Differs = !(s1.size && s2.size && s1.size === s2.size && [...s1].every((x) => s2.has(x)));
    const byP = new Map();
    for (const v of legacyVariants) {
      if (v.a !== action) continue;
      const key = v.p || '';
      if (!byP.has(key)) byP.set(key, { releaseFrames: [] });
      if (typeof v.rf === 'number' && v.rf >= 0) byP.get(key).releaseFrames.push(v.rf);
    }
    if (byP.size < 2) { legacyCache[action] = null; return null; }
    const pKeys = [...byP.keys()].sort((x, y) => {
      const px = x ? Number((x.match(/\d+/) || [0])[0]) : 0;
      const py = y ? Number((y.match(/\d+/) || [0])[0]) : 0;
      return px - py;
    });
    const tiers = [];
    for (const p of pKeys) {
      const rfs = byP.get(p).releaseFrames;
      const releaseFrame = rfs.length ? Math.min(...rfs) : null;
      const holdNo = p ? Number((p.match(/\d+/) || [0])[0]) : 0;
      let holdMs;
      if (holdNo === 0) holdMs = 0;
      else if (action === 'aim') holdMs = releaseFrame !== null ? Math.round((releaseFrame * 1000) / 60) : holdNo * 500;
      else holdMs = releaseFrame !== null ? Math.max(500, Math.round((releaseFrame * 1000) / 60)) : holdNo * 500;
      const prev = tiers[tiers.length - 1];
      if (prev && holdMs <= prev.holdMs) {
        const fallbackMs = holdNo * 500;
        const isSplitCandidate = action === 'skill' && p === 'hold=2' && prev.p === 'hold=1' && fallbackMs > prev.holdMs;
        if (isSplitCandidate && evOf && evOf.holdLine && hold2Differs) {
          tiers.push({ p, holdMs: fallbackMs, _no: holdNo, releaseFrame: null });
          continue;
        }
        if (holdNo >= (prev._no || 0)) { prev.p = p; prev._no = holdNo; if (releaseFrame !== null) prev.releaseFrame = releaseFrame; }
        continue;
      }
      tiers.push({ p, holdMs, _no: holdNo, releaseFrame });
    }
    for (const t of tiers) { delete t._no; if (t.releaseFrame === null || t.releaseFrame === undefined) delete t.releaseFrame; }
    if (!tiers.length) { legacyCache[action] = null; return null; }
    if (tiers[0].p !== '') tiers.unshift({ p: '', holdMs: 0 });
    legacyCache[action] = tiers;
    return tiers;
  };
  const out = {};
  // v0.29 / 规则 B（用户 2026-12-16）：长按阶段“进入时间”与命中证据解耦。
  //  - duration 模型（hold 为时长语义，gcsim 有对应参数）：entry = 首 hitmark/证据帧（沿用 releaseFrame）；
  //  - stage / boolean / nsConditional 模型（gcsim 无时长参数）：entry = min(本档 CD 起, 首 hitmark 证据帧)；
  //    CD 起 = 同 (action,p) 全部变体里有效 cd（frames>0）的最小 start_delay；证据帧来自 raw（TL_ACTIONS 被裁掉的
  //    跨族 hitmark 也计入，如 旅行者（水）60、莫娜 101），伊法/希格雯用 HOLD_EVIDENCE_OVERRIDE 的 src-hitmark；
  //  - aim：瞄准不改（仍按首 hitmark 证据帧，releaseFrame）。
  // 语义：按住时长达到 entry 即进入该档（旧语义是达到 releaseFrame）；releaseFrame/holdMs 保留为“证据帧”对账。
  const cdStartOf = (action, p) => {
    let best = null;
    for (const v of variants) {
      if (v.a !== action || (v.p || '') !== p) continue;
      const rec = tlActions[v.tlIdx] || {};
      for (const cd of (rec.cd || [])) {
        if (!Array.isArray(cd)) continue;
        if (!((Number(cd[2]) || 0) > 0)) continue;
        const s = Number(cd[1]) || 0;
        if (best === null || s < best) best = s;
      }
    }
    return best;
  };
  const tierEntryOf = (action, p, ev, model) => {
    if (action === 'aim' || model === 'duration') return Math.max(1, Math.round(Number(ev.frame) || 0));
    const cd = cdStartOf(action, p);
    const e = cd === null ? ev.frame : Math.min(ev.frame, cd);
    return Math.max(1, Math.round(Number(e) || 0));
  };
  const pushTier = (action, p, ev, model) => {
    if (!out[action]) out[action] = [{ p: '', holdMs: 0 }];
    const holdMs = ms(ev.frame);
    const entry = tierEntryOf(action, p, ev, model);
    out[action].push({ p, holdMs, releaseFrame: ev.frame, entry });
    holdStat.tiersDetail.push({ c: editorName, a: action, p, holdMs, frame: ev.frame, entry, entryMs: ms(entry), basis: ev.basis, detail: ev.detail, src: ev.src, model, old: legacyTiersOf(action) });
  };
  const dropSkill = (p, reason) => holdStat.dropped.push({ c: editorName, a: 'skill', p, reason, model: skillModel, old: legacyTiersOf('skill'), src: skillModelSrc });
  // ---- aim：一段/二段瞄准 hitmark（p=hold=1/hold=2 取同 p 多变体里最早的自身 hitmark） ----
  {
    const aimHoldPs = ['hold=1', 'hold=2'].filter((p) => variants.some((v) => v.a === 'aim' && (v.p || '') === p));
    if (aimHoldPs.length) {
      out.aim = [{ p: '', holdMs: 0 }];
      const tapEv = evOfP('aim', '');
      if (tapEv) { out.aim[0].releaseFrame = tapEv.frame; out.aim[0].entry = Math.max(1, tapEv.frame); }
      for (const p of aimHoldPs) {
        const ev = evOfP('aim', p);
        if (!ev) { holdStat.dropped.push({ c: editorName, a: 'aim', p, reason: 'no-evidence', model: 'aim', old: legacyTiersOf('aim'), src: 'aim 无自身 hitmark 证据' }); continue; }
        pushTier('aim', p, ev, 'aim');
      }
      if (out.aim.length < 2) delete out.aim;
    }
  }
  // ---- skill：按源码 hold 语义逐角色决定档位 ----
  {
    const hasHold = variants.some((v) => v.a === 'skill' && /^hold=/.test(v.p || ''));
    if (hasHold) {
      if (skillModel === 'ignore') {
        holdStat.dropped.push({ c: editorName, a: 'skill', p: 'hold=1/2', reason: 'ignore-hold', model: 'ignore', old: legacyTiersOf('skill'), src: skillModelSrc });
      } else {
        const stagePs = skillModel === 'stage' ? ['hold=1', 'hold=2'].filter((p) => variants.some((v) => v.a === 'skill' && (v.p || '') === p)) : ['hold=1'];
        let kept = [];
        for (const p of stagePs) {
          if (!variants.some((v) => v.a === 'skill' && (v.p || '') === p)) { dropSkill(p, 'variant-missing'); continue; }
          const ev = evOfP('skill', p);
          if (!ev) { dropSkill(p, 'no-evidence'); continue; }
          kept.push({ p, ev });
        }
        // 伊法（nsConditional）：非 NS 下 hold=1 与 tap 全等，差异只在 NS 内（Q102 引擎合成）；不能按“==tap”删档。
        const skipTapEq = !!(modelInfo && modelInfo.nsConditional);
        if (skipTapEq && variants.some((v) => v.a === 'skill' && (v.p || '') === 'hold=2')) {
          holdStat.dropped.push({ c: editorName, a: 'skill', p: 'hold=2', reason: 'hold2-probe-only', model: skillModel, old: legacyTiersOf('skill'), src: skillModelSrc });
        }
        // 行为复核：hold=1 与 tap 全等 → 无长按行为；stage 的 hold=2 与 hold=1 全等 → 不硬拆两档（Q104）。
        if (!skipTapEq && kept.length && sameSigSet(sigSet('skill', kept[0].p), sigSet('skill', ''))) {
          dropSkill(kept[0].p, 'hold-equals-tap');
          kept = [];
        }
        if (kept.length === 2 && sameSigSet(sigSet('skill', 'hold=1'), sigSet('skill', 'hold=2'))) {
          dropSkill('hold=2', 'hold2-equals-hold1');
          kept = [kept[0]];
        }
        // 单调性：stage 的 hold=2 进入时间 <= hold=1（数据异常）→ 不猜测，删除 hold=2 并留痕。
        if (kept.length === 2 && ms(tierEntryOf('skill', kept[1].p, kept[1].ev, skillModel)) <= ms(tierEntryOf('skill', kept[0].p, kept[0].ev, skillModel))) {
          dropSkill('hold=2', 'non-monotonic');
          kept = [kept[0]];
        }
        if (kept.length) {
          out.skill = [{ p: '', holdMs: 0 }];
          for (const t of kept) pushTier('skill', t.p, t.ev, skillModel);
        }
      }
    }
  }
  // 角色语义清单（供 check_timeline_data 对账）：有 skill 表的按实际模型，否则 ignore。
  holdStat.modelChars[out.skill ? skillModel : 'ignore'].push(editorName);
  if (out.aim) holdStat.aimChars.push(editorName);
  if (Object.keys(out).length) {
    tlHold[editorName] = out;
    holdStat.chars++;
    for (const [a, tiers] of Object.entries(out)) {
      holdStat.tables++;
      holdStat.tiers += tiers.length;
      if (a === 'aim') holdStat.aimTables++; else holdStat.skillTables++;
    }
  }
  // 旧表汇总（legacy）：Q100 逻辑对全部 121 角色都会建 skill 表、20 弓另建 aim 表。
  let legacyAny = false;
  for (const action of ['aim', 'skill']) {
    const lt = legacyTiersOf(action);
    if (lt) { holdStat.legacy.tables++; holdStat.legacy.tiers += lt.length; legacyAny = true; }
  }
  if (legacyAny) holdStat.legacy.chars++;
  // BGI 通用 e(hold)=1000ms 落档对比（旧 Q100 表 → 新表；e 键只驱动 skill）。
  // 旧选档 = legacy skill 表里 holdMs≤1000 的最高档；新选档 = 新 skill 表里 **entry（v0.29 阶段进入帧）** ≤1000ms 的最高档
  // （与引擎 _holdTier 同口径；无 skill 表 = 引擎兜底 tap）。
  {
    const pick1000 = (tiers) => {
      if (!Array.isArray(tiers) || !tiers.length) return null;
      let pick = tiers[0];
      for (const t of tiers) if (1000 + 0.5 >= (Number(t.holdMs) || 0)) pick = t;
      return pick;
    };
    const pick1000Entry = (tiers) => {
      if (!Array.isArray(tiers) || !tiers.length) return null;
      let pick = tiers[0];
      for (const t of tiers) {
        const entryFrames = (t.entry !== undefined && t.entry !== null) ? Number(t.entry) : null;
        const needMs = entryFrames !== null ? Math.round((entryFrames * 1000) / 60) : (Number(t.holdMs) || 0);
        if (1000 + 0.5 >= needMs) pick = t;
      }
      return pick;
    };
    const oldPick = pick1000(legacyTiersOf('skill'));
    const oldP = oldPick ? (oldPick.p || '') : '';
    const oldHoldMs = oldPick ? (Number(oldPick.holdMs) || 0) : 0;
    let newP = '', newHoldMs = 0, newEntryFrames = 0;
    if (out.skill) {
      const np = pick1000Entry(out.skill);
      newP = np ? (np.p || '') : '';
      newEntryFrames = np && np.entry !== undefined ? (Number(np.entry) || 0) : 0;
      newHoldMs = np ? Math.round((newEntryFrames * 1000) / 60) : 0;
    }
    // 无 skill 表 → v0.25/Q104 引擎 _holdTier 回退 tap（p=''）；不再取 p 最大 hold 变体。
    const sameBehavior = sameSigSet(sigSet('skill', oldP), sigSet('skill', newP));
    if (oldP !== newP) {
      holdStat.eHold1000.changed.push({ c: editorName, a: 'skill', oldP, oldHoldMs, newP, newHoldMs, newEntryFrames, sameBehavior });
      if (oldP !== '' && newP === '') holdStat.eHold1000.fallToTap.push({ c: editorName, oldP, oldHoldMs });
    }
    if (out.skill) for (const t of out.skill) {
      if (t.p === '') continue;
      const eMs = Math.round(((Number(t.entry) || 0) * 1000) / 60);
      if (eMs > 1000) holdStat.eHold1000.above1000.push({ c: editorName, a: 'skill', p: t.p, entryFrames: t.entry, entryMs: eMs });
    }
  }
}

// ---------- 命座差分（历史设计文档 §5.9 / Q8） ----------
// 差分链来自 constellations.json 的 changes_vs_previous（边际：每条 from 等于上一级 to）。
// 构建期把每级变化应用到 characters.json 的“原始表”上，再用与 C0 相同的过滤/去重/T20 逻辑转成紧凑结构：
//   · hitmarks / energy：changes 的 from/to 是整表 → 整表替换
//   · effects：按 (kind,key,type,operation) 身份做列表替换，最后在该动作的完整效果表上重建（整表替换，非元素合并）
//   · cooldowns：按 ('type', start_delay) 身份 + 列表下标做子路径替换（duration/modified_duration）
//   · cooldowns[].charges_remain：P4c 已建模 → 输出 {field:'charges', to:n}（整表替换语义；只对 E 启用多充能）
//   · stamina.cost：标量覆盖（引擎只对 charge/dash 应用）
// 做不了的字段（special_resources / airborne / stamina.use_delay / Q 多充能）逐条写进 TL_CONS_BLOCKED，
// 不静默丢弃。目标变体用 from 值定位；同名变体（同一 action|params|state|ni 有多条）无法唯一确定时
// 退回 variant_index 并在统计里计数。
// 放在状态字典与 T20 裁决之后执行：ef 的 status 键下标/T20 都依赖最终 TL_STATUSES。

/** 注册命座 effects 引用、但 C0 里可能没有的状态键（保证 status 下标与 C0 同一套编号） */
function preregisterConsStatuses(gk) {
  const source = constellationsJson[gk];
  if (!source) return;
  for (let lv = 1; lv <= 6; lv++) {
    const src = source[String(lv)];
    if (!src || !Array.isArray(src.changes_vs_previous)) continue;
    for (const ch of src.changes_vs_previous) {
      for (const c of (ch.changes || [])) {
        const id = effectIdentityFromField(c.field);
        if (!id || !id.key || id.kind === 'icd') continue;
        let dur = 0, inf = false;
        for (const it of (Array.isArray(c.to) ? c.to : []).concat(Array.isArray(c.from) ? c.from : [])) {
          if (!Array.isArray(it)) continue;
          const d = num(it[1]);
          if (it[2] === true || d < 0) inf = true;
          if (d > dur) dur = d;
        }
        registerStatusFromCsv(gk, id.key, { kind: id.kind || 'status', dur: inf ? 0 : Math.max(0, dur), inf });
      }
    }
  }
}

function consActionKeyOf(ch) {
  const m = String((ch && ch.action) || '').match(/^([a-z_]+)\|([^|]*)\|([^|]*)\|(\d+)$/);
  if (!m) return null;
  return { a: m[1], p: normalizeParams(m[2]), st: m[3], ni: Number(m[4]) };
}
function effectIdentityOf(e) {
  return String((e && e.kind) || '') + '\u0000' + String((e && e.key) || '') + '\u0000' +
    String((e && e.type) || '') + '\u0000' + String((e && e.operation) || '');
}
function effectIdentityFromField(field) {
  const m = String(field || '').match(/^effects\[\((.*)\)\]$/);
  if (!m) return null;
  const parts = m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
  if (parts.length < 4) return null;
  return { kind: parts[0] || '', key: parts[1] || '', type: parts[2] || '', operation: parts[3] || '' };
}
/** 某动作当前效果表中某个 effect 身份的规范化列表：[start, duration, infinite] */
function effectIdentityListOf(list, idStr) {
  return (list || []).filter((e) => effectIdentityOf(e) === idStr).map((e) => {
    const durRaw = num(e.duration);
    return [num(e.start_delay) | 0, durRaw < 0 ? 0 : durRaw | 0, !!(e._inf || durRaw < 0)];
  });
}
function effectListNormFromDiff(from) {
  return (Array.isArray(from) ? from : []).map((it) => {
    if (!Array.isArray(it)) return [0, 0, false];
    const d = num(it[1]);
    return [num(it[0]) | 0, d < 0 ? 0 : d | 0, it[2] === true || d < 0];
  });
}
function consHmSig(list, actionName, ctx) {
  return JSON.stringify(tlHmFromRaw(list, actionName, ctx.hitIndex, ctx.abilityElem, ctx.fallbackElement, null)
    .map((h) => [h[0], h[1], h[2]]));
}
function consEnergyNorm(list) {
  return (list || []).map((e) => (Array.isArray(e)
    ? [String(e[0] || ''), num(e[1]), num(e[2]), String(e[3] === undefined ? '' : e[3])]
    : [String(e.kind || ''), num(e.start_delay), num(e.amount), String(e.source || '')]));
}
function consEnergySig(list) {
  return JSON.stringify(consEnergyNorm(list).map((x) => JSON.stringify(x)).sort());
}
function consCdIdentity(field) {
  const m = String(field || '').match(/^cooldowns\[\('([^']+)',\s*(-?\d+)\)\](?:\[(\d+)\])?(?:\.(\w+))?$/);
  if (!m) return null;
  return {
    type: m[1], start: num(m[2]),
    idx: m[3] === undefined ? -1 : (num(m[3]) | 0),
    prop: m[4] || '',
  };
}
/** 把一条 cooldowns 子路径差分应用到原始 cooldown 表（返回新表；to=null 表示整条删除）。
 *  P4c：charges_remain 子路径已建模，返回 charge='sub'（整表替换时返回 'whole'）。 */
function consApplyCooldownChange(cdList, field, to) {
  const id = consCdIdentity(field);
  if (!id) return { ok: false, list: cdList, charge: false };
  const mine = (o) => o && o.type === id.type && num(o.start_delay) === id.start;
  const list = (cdList || []).slice();
  const group = list.filter(mine);
  if (!id.prop) {
    const kept = list.filter((o) => !mine(o));
    if (Array.isArray(to)) for (const o of to) kept.push(Object.assign({}, o));
    const hasSkillCharges = Array.isArray(to)
      && to.some((o) => o && o.type === 'skill' && o.charges_remain !== undefined);
    return { ok: true, list: kept, charge: hasSkillCharges ? 'whole' : false };
  }
  const target = group[id.idx];
  if (!target) { consStat.cdMiss++; return { ok: false, list, charge: false }; }
  if (id.prop === 'duration' || id.prop === 'modified_duration') {
    target[id.prop] = num(to);
    return { ok: true, list, charge: false };
  }
  if (id.prop === 'charges_remain') {
    target.charges_remain = num(to);
    // P4c / §3.1：充能次数已建模（整表替换语义同其它 cooldowns 字段；构建期输出 {field:'charges', to:n}）
    return { ok: true, list, charge: 'sub' };
  }
  return { ok: false, list, charge: false };
}
/** 某变体原始 cooldown 表里的“总充能次数”（charges_remain+1；没有 skill CD 时按 1） */
function consSkillChargesOf(cdList) {
  let n = 1;
  for (const o of (cdList || [])) {
    if (!o || o.type !== 'skill') continue;
    const total = Math.max(1, (num(o.charges_remain) | 0) + 1);
    if (total > n) n = total;
  }
  return n;
}
/** 把一条 effects 身份差分应用到原始效果表：删除该身份旧条目、按 to 追加新条目 */
function consApplyEffectsChange(list, field, to) {
  const id = effectIdentityFromField(field);
  if (!id) return { ok: false, list };
  const idStr = effectIdentityOf(id);
  const next = (list || []).filter((e) => effectIdentityOf(e) !== idStr);
  for (const it of (Array.isArray(to) ? to : [])) {
    if (!Array.isArray(it)) continue;
    const d = num(it[1]);
    next.push({
      kind: id.kind, key: id.key, type: id.type, operation: id.operation,
      start_delay: num(it[0]) | 0, duration: d < 0 ? 0 : d, _inf: it[2] === true || d < 0,
    });
  }
  return { ok: true, list: next };
}

/** 用 from 值判断候选变体是否就是差分目标（返回是否有可校验字段且全部一致） */
function consCandidateMatchesFrom(v, changes, ctx) {
  let checked = 0;
  for (const c of changes) {
    const f = String(c.field || '');
    const from = c.from;
    if (from === undefined) continue;
    if (f.startsWith('frames.')) {
      const pos = FRAME_FIELDS.indexOf(f.slice('frames.'.length));
      if (pos < 0 || !v.knownFrames) continue;
      checked++;
      if (v.f[pos] !== from) return false;
    } else if (f === 'animation_length') {
      checked++; if (v.al !== from) return false;
    } else if (f === 'can_queue_after') {
      checked++; if (v.cq !== from) return false;
    } else if (f === 'input.release_frame') {
      checked++; if (v.rf !== from) return false;
    } else if (f === 'hitmarks') {
      checked++;
      if (consHmSig(v.rawState.hm, v.a, ctx) !== consHmSig(from, v.a, ctx)) return false;
    } else if (f.startsWith('effects[')) {
      const id = effectIdentityFromField(f);
      if (!id) continue;
      checked++;
      const cur = JSON.stringify(effectIdentityListOf(v.rawState.ef, effectIdentityOf(id)));
      const prev = JSON.stringify(effectListNormFromDiff(from));
      if (cur !== prev) return false;
    } else if (f === 'energy') {
      checked++;
      if (consEnergySig(v.rawState.en) !== consEnergySig(from)) return false;
    } else if (f.startsWith('cooldowns[')) {
      const id = consCdIdentity(f);
      if (!id) continue;
      checked++;
      const group = v.rawState.cd.filter((o) => o && o.type === id.type && num(o.start_delay) === id.start);
      if (!id.prop) { if (JSON.stringify(group) !== JSON.stringify(from)) return false; }
      else {
        const t = group[id.idx];
        if (!t) return false;
        if (id.prop === 'duration' || id.prop === 'modified_duration') {
          if (num(t[id.prop]) !== num(from)) return false;
        } else if (id.prop === 'charges_remain') {
          if (num(t.charges_remain) !== num(from)) return false;
        }
      }
    } else if (f === 'stamina.cost') {
      checked++; if (num(v.rawState.stm) !== num(from)) return false;
    }
  }
  return checked > 0;
}

// ---------- v0.26 / P4c：命座机制白名单（CD 重置 / special_resources 追加 / airborne 差分） ----------
// 设计原则（已归档的历史施工文档 §3.4–§5 + 历史评估记录 §3.4）：
//   1) 命座里“CD 重置/额外次数/额外命中”等机制必须逐角色读 gcsim 源码；能由引擎现有事件流确定性驱动的，
//      写成白名单规则（CONS_MECH_RULES → TL_CONS_MECH），并由 constellations.json source_mechanics 门控；
//      数据已覆盖的（普通 CD/充能差分）不重复实现；extract gate 误归属的登记到真实命座；
//      做不了的（缺动作/多目标/依赖复杂事件）明确写进 TL_CONS_BLOCKED，不硬编码猜测。
//   2) special_resources 差分只允许**追加一条资源事件**（srAdd），禁止整表替换（D4）；未命中白名单的
//      行按“D4 不应用”登记（非引擎缺失）。
//   3) airborne 差分按 from/to 应用；同一级内镜像自相消（净变化 0，如闲云 C3/C5）→ 不产生 TL_CONS 条目。
const CONS_MECH_RULES = [
  {
    gk: 'kaedeharakazuha', lv: 1, kind: 'resetEOnBurst', trigger: 'burst_start', target: 'skill',
    api: 'ResetActionCooldown', file: 'internal/characters/kazuha/burst.go', line: 107,
    src: 'internal/characters/kazuha/burst.go:105-108',
    note: '万叶 C1「千山红遍」：Q 起手同步 ResetActionCooldown(ActionSkill) → 重置 E CD（E 的 -10% 已由 cooldowns 差分 360→324 / 540→486 覆盖）',
  },
  {
    gk: 'ningguang', lv: 2, kind: 'ningguangScreenReset', trigger: 'screen_destroyed', target: 'skill',
    api: 'ResetActionCooldown', file: 'internal/characters/ningguang/screen.go', line: 35,
    src: 'internal/characters/ningguang/screen.go:27-37 + skill.go:61-66 + burst.go:57-66',
    note: '凝光 C2「璇玑合璧」：璇玑屏破碎/被替换（OnDestruct）时重置 E CD，6s ICD（c2reset）；重放 E 替换旧屏发生在 SetCD 之后 → 新 E 的 CD 被清',
  },
  // ---- v0.27 / P4c 扩展（task-24）：消费 gcsim-extract/data/constellation_mechanics.json（v3.8 审计文件）的机制条目。 ----
  // 证据门控：规则给 mechId 时，除 source_mechanics 命中外，还接受 constellation_mechanics.json 里同 character/cons 的条目
  //   （该文件是 v3.8 逐角色源码复核的结论；伊法 C1 c1CB 与达达利亚 C6 mlBurstUsed 在 source_mechanics 里分别未被识别/误记 C1）。
  {
    gk: 'ifa', lv: 1, kind: 'ifaC1Energy', trigger: 'tonic_shot_hit', target: 'self',
    api: 'c1CB', file: 'internal/characters/ifa/cons.go', line: 25,
    mechId: 'ifa_c1_tonic_shot_energy_6',
    src: 'internal/characters/ifa/cons.go:18-27（c1CB）+ attack.go:125 / charge.go:115（Tonic Shot 命中挂 c1CB）',
    note: '伊法 C1：Tonic Shot（ability「Tonic Shot」=312；NS 普攻 attack||normal|1 与长按援护射击 charge||normal|0）命中时若 ifa-c1-energy-icd 未激活 → AddEnergy 6 + AddStatus(icd,480)。' +
      '数据 C1 差分只给了 attack 形态且 gen 的 energy 差分只保留 drain → 改由规则按 hit ability 统一结算（+6 能量 / 480f ICD）；证据 constellation_mechanics.json#ifa_c1_tonic_shot_energy_6。',
  },
  {
    gk: 'tartaglia', lv: 6, kind: 'tartagliaC6MeleeBurstResetE', trigger: 'melee_burst_then_exit', target: 'skill',
    api: 'ResetActionCooldown', file: 'internal/characters/tartaglia/skill.go', line: 222,
    mechId: 'tartaglia_c1_reset_is_really_c6_mlburstused',
    src: 'internal/characters/tartaglia/skill.go:221-226 + burst.go:67-70',
    note: '达达利亚 C6：近战形态 Q 置 mlBurstUsed（burst.go:68-70，仅 C6）；退出近战（E 重按 skill.go:79-86 / 换人 skill.go:181-191）时若 mlBurstUsed → ResetActionCooldown(Skill)（skill.go:221-223）并清标志，否则走 C0 动态 CD 公式（skill.go:202-215、225）。' +
      'extract 按 gate_line 217 把 ResetActionCooldown 误记到 C1；C1 真实机制是 ×0.8（cooldowns 480→384 已覆盖）。证据 constellation_mechanics.json#tartaglia_c1_reset_is_really_c6_mlburstused。',
  },
];
// v0.27 / P4c：命座机制证据补充文件（gcsim-extract/data/constellation_mechanics.json；v3.8 新增审计文件，此前 gen 不消费）。
// 只用于规则门控：规则带 mechId 且文件里存在同 character/cons 的条目 → 视为有源码证据。
const CONS_MECH_PATH = path.join(GCSIM, 'constellation_mechanics.json');
const CONS_MECH_JSON = readJsonIf(CONS_MECH_PATH);
function consMechEvidenceEntry(id) {
  const es = (CONS_MECH_JSON && Array.isArray(CONS_MECH_JSON.entries)) ? CONS_MECH_JSON.entries : [];
  return es.find((e) => e && String(e.id || '') === String(id || '')) || null;
}
/** 规则的补充证据：mechId 指向 constellation_mechanics.json 条目，且 character/cons 与规则一致。 */
function consMechRuleEvidenceOk(r) {
  if (!r || !r.mechId) return false;
  const e = consMechEvidenceEntry(r.mechId);
  if (!e) return false;
  return String(e.character || '') === String(r.gk || '') && (num(e.cons) | 0) === (num(r.lv) | 0);
}
// source_mechanics 里已由数据/规则覆盖的调用（不再计入“机制未实现”）：
//   misc 缺省 = 数据差分覆盖；misc='misattributed' = extract 把别的命座机制记到本 level（真实机制在 realLv，未实现 → 登记到 realLv）；
//   misc='c0_dynamic' = C0 起就存在的动态公式，C1 的系数已由 cooldowns 差分覆盖，但动态时长未建模（保留一条 blocked 说明）。
const CONS_MECH_COVERED = [
  // —— 数据差分已覆盖（普通 Q/E CD 或充能次数已在 TL_ACTIONS / TL_CONS）——
  { gk: 'kaedeharakazuha', lv: 1, api: 'SetCD', file: 'internal/characters/kazuha/burst.go', why: 'Q 常规 CD 900 已在 TL_ACTIONS（C1 无 Q CD 差分）' },
  { gk: 'kaedeharakazuha', lv: 6, api: 'SetCDWithDelay', file: 'internal/characters/kazuha/skill.go', why: 'E 常规 CD 已在数据（C1 改 324/486）；C6 门控只是 c6() 播报' },
  { gk: 'ningguang', lv: 6, api: 'SetCD', file: 'internal/characters/ningguang/burst.go', why: 'Q 常规 CD 720 已在 TL_ACTIONS；C6 只加星璇（伤害层）' },
  { gk: 'tartaglia', lv: 6, api: 'SetCDWithDelay', file: 'internal/characters/tartaglia/burst.go', why: 'Q CD 900 已在数据（start_delay 66/0）' },
  { gk: 'xiao', lv: 1, api: 'SetNumCharges', file: 'internal/characters/xiao/xiao.go', why: 'C1 充能 2→3 已在 TL_CONS charges' },
  { gk: 'xiao', lv: 6, api: 'SetCD', file: 'internal/characters/xiao/skill.go', why: 'E 常规 CD 600 已在数据；C6 只在 xiao-c6 buff（1.2s 忽略 CD）期间跳过 SetCD（另见 blocked 注）' },
  { gk: 'xianyun', lv: 1, api: 'SetNumCharges', file: 'internal/characters/xianyun/cons.go', why: 'C1 充能 1→2 已在 TL_CONS charges' },
  { gk: 'mavuika', lv: 1, api: 'MaxPoints', file: 'internal/characters/mavuika/cons.go', why: 'C1 夜魂上限 80→120 已由 maxByCons 建模（本模拟 TL_RES 夜魂上限固定 120）' },
  // —— extract 误归属 / C0 既有动态公式（不是 C1 的独立机制）——
  { gk: 'tartaglia', lv: 1, api: 'ResetActionCooldown', file: 'internal/characters/tartaglia/skill.go', misc: 'misattributed', realLv: 6,
    why: 'skill.go:222 的真实门控是 mlBurstUsed（C6；burst.go:68-70 / skill.go:221），extract 按 gate_line 217（C1 的 ×0.8）误记到 C1' },
  { gk: 'tartaglia', lv: 1, api: 'SetCDWithDelay', file: 'internal/characters/tartaglia/skill.go', misc: 'c0_dynamic',
    why: '近战退出 E 的 CD 公式 C0 起就存在（<2s 7s / 2–4s 8s / 4–5s 9s / 5–8s 5s+t / 8–30s 6s+t / ≥30s 45s）；C1 的 ×0.8 已由 cooldowns 差分 480→384 覆盖；动态时长未建模（C0/C1 共通既有近似）' },
];
// 机制未实现的自定义说明（key = gk|lv|api；无则用 source 文件:行）
const CONS_MECH_NOTES = {
  'varka|1|ResetActionCooldown': 'ActionSpecialSkill（四风特殊 E）重置：该动作未在 actions.csv / 引擎动作集（仅 transitions 有 to_special_skill），无法驱动；C1 额外倍率 c1OnSpecialSkill（cons.go:30-44）同缺',
  'tartaglia|6|ResetActionCooldown': '近战 Q 后退出近战重置 E CD（mlBurstUsed，skill.go:221-223；C6 机制）；extract 误记在 C1',
  'xiao|6|ResetActionCooldown': '需一次下落命中 ≥2 个敌人（cons.go:53-79，挂 plunge.go:173/256）；本模拟单敌人模型不可达；另 1.2s「忽略 CD/不耗充能」（xiao-c6，skill.go:70-75）同未建模',
};
// D4：special_resources 白名单——只允许“追加一条资源事件”。匹配条件（缺一不可，全部通过才输出 srAdd）：
//   gk/lv/action + from 的每一行在 to 里原样保留 + to\from 恰好多出该规则的 gain 行（resource/kind/amount 一致）
//   + 该 gain 的 start 与 C0 变体同资源 gain 行对齐（允许 ±1 帧探针差，取 C0 的 start 落点）。
const CONS_SR_ADD = [
  {
    gk: 'skirk', lv: 2, action: 'skill', res: 'serpents_subtlety', kind: 'gain', amount: 10,
    note: '丝柯克 C2「坠渊」：E（tap/hold=1/hold=2）额外 +10 蛇之狡谋（与 C0 的 +45 同帧：hold +18 / tap +19）',
  },
];

/** 一行 change 的 airborne.* 组合 → air 值（0=不腾空 / 1=SetAirborne / 2=帧表窗口）。缺 airborne.enabled 无法还原 → underivable。 */
function consAirRow(changes) {
  let fEn, tEn, fWin, tWin, count = 0;
  for (const c of (changes || [])) {
    const f = String((c && c.field) || '');
    if (!f.startsWith('airborne.')) continue;
    count++;
    if (f === 'airborne.enabled') { fEn = c.from; tEn = c.to; }
    else if (f === 'airborne.plunge_window') { fWin = c.from; tWin = c.to; }
  }
  if (!count) return null;
  if (fEn === undefined || tEn === undefined) return { count, underivable: true, fromAir: null, toAir: null };
  const air = (en, win) => (en ? ((win === null || win === undefined) ? 1 : 2) : 0);
  return { count, underivable: false, fromAir: air(!!fEn, fWin), toAir: air(!!tEn, tWin) };
}

/**
 * D5：一级内多条 airborne 行的净变化。同一级内可能出现镜像对（闲云 C3/C5：true→false 与 false→true，
 * extract 的 diff 行顺序不保证与上一级状态衔接）→ 先抵消反向行；剩余行从 start（上一级 air）沿链应用。
 * 返回 { final: number|null, canceledItems, appliedItems }；final=null 表示剩余行与 start 断链（mismatch）。
 */
function consAirNet(transitions, start) {
  const edges = new Map();
  let total = 0;
  for (const t of transitions) {
    const k = t.fromAir + '>' + t.toAir;
    const cur = edges.get(k);
    if (cur) cur.n += t.count; else edges.set(k, { a: t.fromAir, b: t.toAir, n: t.count });
    total += t.count;
  }
  for (const k of [...edges.keys()]) {
    const e = edges.get(k);
    if (!e || e.n <= 0) continue;
    const r = edges.get(e.b + '>' + e.a);
    if (!r || r.n <= 0) continue;
    const c = Math.min(e.n, r.n);
    e.n -= c; r.n -= c;
  }
  const rest = [...edges.values()].filter((e) => e.n > 0);
  if (!rest.length) return { final: start, canceledItems: total, appliedItems: 0 };
  // 链式应用：沿 from=当前 的剩余边走（同向重复行按一条边处理，条数只用于统计）
  let cur = start, applied = 0, progress = true;
  while (progress) {
    progress = false;
    for (const e of rest) {
      if (e.n <= 0 || e.a !== cur) continue;
      applied += e.n;
      cur = e.b;
      e.n = 0;
      progress = true;
      break;
    }
  }
  if (rest.some((e) => e.n > 0)) return { final: null, canceledItems: total - applied, appliedItems: applied };
  return { final: cur, canceledItems: total - applied, appliedItems: applied };
}

// ---------- v0.26 / P4c 修正（task-17）：探针/合并伪影行（整行 changes 不应用） ----------
// 依据：gcsim-extract/data/constellation_mechanics.json 条目 ifa_c6_charge_airborne_and_sr_probe_artifact（version v3.8）。
// 伊法 C6 的 `charge||normal|0` 差分（cooldowns[113] / effects 去 ifa-plunge-available+加 ifa-c1-energy-icd / energy /
// airborne 2→0 / special_resources 21→20）全部来自探针分组差异：C5 取晚 charge 组（NS@charge≈14.4 → +113 清空）、
// C6 取早 charge 组（NS≈62.4 → +473 超默认窗口）；C5/C6 实跑逐事件一致（NS 耗尽同样 exitNightsoul → ifa-plunge-available 26f，
// ifa/skill.go:77-92），源码 C6 仅 c6OnHoldAttackSkill（ifa/cons.go:64-104：50% 追加 Tonic Shot C6、间隔 +11f；charge.go:119,127），
// 无 airborne/NS 消耗/上限/exitNightsoul/plunge 改动；ifa-c1-energy 回能/粒子属 C1（cons.go:15-29 c1CB），不记在 C6。
// C6 真机制：数据 added_variant `charge||normal|0` al=65（Tonic Shot C6）保留；50% 概率/额外命中/间隔未建模（blocked 注明）。
// 处理：整行 changes 不应用（airborne 计 artifactItems；special_resources 仍按 D4 不应用计数；其余字段不输出）；
//       在 blocked 追加机制/伪影说明（airNote + extra note）。
const CONS_ROW_ARTIFACTS = [
  {
    gk: 'ifa', lv: 6, action: 'charge||normal|0',
    src: 'gcsim-extract/data/constellation_mechanics.json#ifa_c6_charge_airborne_and_sr_probe_artifact；ifa/cons.go:64-104、ifa/charge.go:119,127、ifa/skill.go:77-92',
    note: (nAir, nSr, nOther) => 'gcsim 机制未实现：Tonic Shot 50% 追加命中（c6OnHoldAttackSkill，ifa/cons.go:64-104 / charge.go:119,127；数据 added charge al=65 已保留，50% 额外命中/间隔未建模）；' +
      '同组差分（cooldowns[113] / effects / energy / airborne ' + nAir + ' 字段 / special_resources ' + nSr + ' 行 / 其它 ' + nOther + ' 字段）判为探针/合并伪影（C5/C6 实跑逐事件一致，NS 耗尽同样 exitNightsoul→ifa-plunge-available 26f；ifa-c1-energy 回能/粒子属 C1）→ 不应用；C0 Tonic Shot 的 NS 耗尽下落窗口保留；证据：gcsim-extract/data/constellation_mechanics.json#ifa_c6_charge_airborne_and_sr_probe_artifact',
  },
];
function consRowArtifactOf(gk, lv, ch) {
  if (!ch || ch.added_variant) return null;
  return CONS_ROW_ARTIFACTS.find((a) => a.gk === gk && a.lv === lv && String(ch.action || '') === a.action) || null;
}

/**
 * D4 白名单：判断一条 special_resources 差分行是否恰为“追加规则资源事件”。
 * 返回按 (start,kind,resIdx) 排序后的 sr 元组数组 `[[resIdx, kind, start, amount], …]`；不满足白名单 → null（交回 blocked）。
 */
function consSrAddForRow(gk, lv, key, c, v) {
  const rules = CONS_SR_ADD.filter((r) => r.gk === gk && r.lv === lv && r.action === key.a);
  if (!rules.length) return null;
  const from = Array.isArray(c.from) ? c.from : [];
  const to = Array.isArray(c.to) ? c.to : [];
  const norm = (row) => JSON.stringify(row);
  // 只允许追加：from 的每一行必须在 to 里原样保留（缺行 = 删除/整表替换了 C0 链 → 白名单不处理）
  const toKeys = new Set(to.map(norm));
  for (const row of from) if (!toKeys.has(norm(row))) return null;
  // to 比 from 多出来的行（多重集差）
  const left = new Map();
  for (const row of from) left.set(norm(row), (left.get(norm(row)) || 0) + 1);
  const extras = [];
  for (const row of to) {
    const k = norm(row);
    const n = left.get(k) || 0;
    if (n > 0) left.set(k, n - 1); else extras.push(row);
  }
  if (!extras.length) return null;
  const used = new Set();
  const adds = [];
  for (const rule of rules) {
    const resIdx = TL_RES_IDX[rule.res];
    const kind = RES_KIND[rule.kind];
    if (resIdx === undefined || kind === undefined) return null;
    const c0Starts = (v.sr || []).filter((s) => Array.isArray(s) && s[0] === resIdx && s[1] === kind).map((s) => Number(s[2]) | 0);
    if (!c0Starts.length) return null;
    let hit = -1;
    for (let i = 0; i < extras.length; i++) {
      if (used.has(i)) continue;
      const ex = extras[i];
      if (!Array.isArray(ex)) continue;
      if (String(ex[0]) !== rule.res || String(ex[1]) !== rule.kind) continue;
      if (!(Math.abs(num(ex[3]) - rule.amount) < 1e-6)) continue;
      hit = i; break;
    }
    if (hit < 0) return null;
    used.add(hit);
    const rawStart = Number(extras[hit][2]) | 0;
    let start = null;
    for (const s of c0Starts) if (s === rawStart) { start = s; break; }
    if (start === null) for (const s of c0Starts) if (Math.abs(s - rawStart) <= 1) { start = s; break; }
    if (start === null) return null;
    adds.push([resIdx, kind, start, rule.amount]);
  }
  if (used.size !== extras.length) return null; // 有白名单解释不了的额外行
  adds.sort((a, b) => (a[2] - b[2]) || (a[1] - b[1]) || (a[0] - b[0]));
  return adds;
}

/** 预统计 constellations.json 里 special_resources 行数 / airborne 字段条数（D4/D5 对账用；不依赖 target 匹配） */
function countConsRawDeclared() {
  const mapped = new Set();
  for (const [, ctx] of consCtx) if (ctx && ctx.gk) mapped.add(ctx.gk);
  for (const [gk, levels] of Object.entries(constellationsJson)) {
    if (!levels || typeof levels !== 'object') continue;
    for (const lv of Object.keys(levels)) {
      const s = levels[lv];
      if (!s || !Array.isArray(s.changes_vs_previous)) continue;
      for (const ch of s.changes_vs_previous) {
        for (const c of (ch.changes || [])) {
          const f = String((c && c.field) || '');
          if (f === 'special_resources') {
            consStat.sr.rawDeclared++;
            consStat.sr.declaredChars.add(gk);
            if (!mapped.has(gk)) consStat.sr.unmapped++;
          }
          if (f.startsWith('airborne.')) {
            consStat.air.rawDeclared++;
            consStat.air.declaredChars.add(gk);
            if (!mapped.has(gk)) consStat.air.unmapped++;
          }
        }
      }
    }
  }
}

// v0.28：解析 constellations.json 的 new_actions_vs_previous 动作键（格式同 extract action_key：
//   action|params|state|normal_index；params 形如 "hold=1" 或空）。用于判定该动作是否已在 C0 变体表。
function consNewActionKeyOf(key) {
  const parts = String(key || '').split('|');
  if (parts.length < 4) return null;
  const ni = Number(parts[parts.length - 1]);
  return {
    a: parts[0] || '',
    p: parts.slice(1, parts.length - 2).join('|'),
    st: parts[parts.length - 2] || '',
    ni: Number.isFinite(ni) ? ni | 0 : 0,
  };
}

function buildConstellations(editorName, ctx) {
  const source = constellationsJson[ctx.gk];
  if (!source) return;
  const levels = {};
  const blocked = [];
  let any = false;
  const state = ctx.variants.map((v) => {
    const raw = v.raw || {};
    const tl = tlActions[v.tlIdx] || {};
    return {
      a: v.a, p: v.p, st: v.st, ni: v.ni, al: v.al, cq: v.cq, f: v.f.slice(), rf: v.rf,
      ordinal: v.ordinal, knownFrames: true,
      rawState: {
        hm: (raw.hitmarks || []).slice(),
        ef: (raw.effects || []).slice(),
        cd: (raw.cooldowns || []).map((o) => Object.assign({}, o)),
        en: (raw.energy || []).slice(),
        stm: raw.stamina ? num(raw.stamina.cost) : null,
      },
      last: {
        hm: JSON.parse(JSON.stringify(tl.hm || [])),
        ef: JSON.parse(JSON.stringify(tl.ef || [])),
        // v0.23 / Q92：hxd 与 hm 等长；命座差分没有逐 hit 附着数据，替换 hitmarks 后清空（见下方 hitmarks 分支）。
        hxd: Array.isArray(tl.hxd) ? JSON.parse(JSON.stringify(tl.hxd)) : null,
        // P4c：charges 已从 cd 表拆成独立字段（{field:'charges'}），这里只比较 3 元组（起始/时长）
        cd: (tl.cd || []).map((c) => [num(c[0]) | 0, num(c[1]) | 0, num(c[2]) | 0]),
        en: JSON.parse(JSON.stringify(tl.en || [])),
      },
      lastCharges: consSkillChargesOf(raw.cooldowns),
      lastStm: null,
      // v0.26 / P4c：D5 airborne 差分当前值（C0 = TL_ACTIONS.air）与 D4 sr 追加的当前表（C0 = TL_ACTIONS.sr）
      air: Number(tl.air) || 0,
      sr: Array.isArray(tl.sr) ? JSON.parse(JSON.stringify(tl.sr)) : [],
    };
  });
  for (let lv = 1; lv <= 6; lv++) {
    const src = source[String(lv)];
    if (!src || !Array.isArray(src.changes_vs_previous) || !src.changes_vs_previous.length) continue;
    consStat.levels++;
    const addedList = [];
    const changedList = [];
    for (const ch of src.changes_vs_previous) {
      const key = consActionKeyOf(ch);
      if (!key) continue;
      (ch.added_variant ? addedList : changedList).push({ ch, key });
    }
    const entries = [];
    const pending = new Map();     // state 条目 -> 本级的累计变更（同一变体多条 chang 合并）
    const levelBlocked = new Map();
    const levelExtraBlocked = [];  // 行级伪影/机制说明（原样追加，不经 BLOCKED_TEXT 计数）
    const noteBlocked = (kind, n) => levelBlocked.set(kind, (levelBlocked.get(kind) || 0) + (n || 1));
    // 先加新增变体（追加到同动作组末尾）
    addedList.sort((x, y) => (num(x.ch.variant_index) || 0) - (num(y.ch.variant_index) || 0));
    // v0.28 / 希诺宁 C1 核查：new_actions_vs_previous 是「-fast 探针差分」的相对差集，不等于 C0 没有该动作。
    //   - 若动作键在 C0 变体表（ctx.variants）已存在（希诺宁 attack||normal|4：C0 full 的 tail 场景无 120f buffer，
    //     NS 内可打到 N4 → C0 data/actions.csv 已含完整帧表；-fast 每步 +120f buffer，C0 NS 540f 撑不到 N4、
    //     C1 783f 才够 → 被差分误记成 C1 新增），则动作已在 TL_ACTIONS，不需要也不能再记成 C1 blocked/added。
    //   - 仅当动作键在 C0 变体表确实不存在时，才保留原 blocked 文案（缺帧表/hitmarks 无法加入）。
    const newActKeys = Array.isArray(src.new_actions_vs_previous)
      ? src.new_actions_vs_previous.filter((x) => typeof x === 'string' && x) : [];
    for (const actKey of newActKeys) {
      const k = consNewActionKeyOf(actKey);
      const inC0 = !!k && state.some((v) => v.a === k.a && (v.p || '') === k.p && (v.st || '') === k.st && (v.ni | 0) === k.ni);
      if (inC0) {
        consStat.newActionArtifacts.push({ gk: ctx.gk, name: editorName, lv, key: actKey });
        continue;
      }
      blocked.push('C' + lv + '：新增动作 ' + actKey +
        ' 只在 new_actions_vs_previous 里给出动作键、缺少帧表/hitmarks，未加入（added_variant 差分仍按 changes_vs_previous 处理）');
    }
    for (const { ch, key } of addedList) {
      const ordinal = state.filter((v) => v.a === key.a).length;
      const al = Math.max(1, num(ch.animation_length) || 1);
      state.push({
        a: key.a, p: key.p, st: key.st, ni: key.ni, al, cq: al, f: new Array(14).fill(al), rf: null,
        ordinal, knownFrames: false,
        rawState: { hm: [], ef: [], cd: [], en: [], stm: null },
        last: { hm: [], ef: [], cd: [], en: [], hxd: null },
        lastCharges: 1,
        lastStm: null,
        air: 0,
        sr: [],
      });
      entries.push({ a: key.a, v: ordinal, p: key.p, st: key.st, ni: key.ni, added: true, al });
      consStat.added++;
      any = true;
    }
    // 再应用字段差分：先用 action key + from 值定位目标变体，同一变体的多条变更合并
    for (const { ch, key } of changedList) {
      const changes = ch.changes || [];
      // v0.26 / P4c 修正（task-17）：探针/合并伪影行 → 整行 changes 不应用；airborne 计 artifact、SR 仍按 D4 不应用、其余跳过；
      // 保留 added_variant（伊法 C6 al=65 真机制）与 blocked 说明（见 CONS_ROW_ARTIFACTS）。
      const rowArtifact = consRowArtifactOf(ctx.gk, lv, ch);
      if (rowArtifact) {
        let nAir = 0, nSr = 0, nOther = 0;
        for (const c of changes) {
          const f = String((c && c.field) || '');
          if (f.startsWith('airborne.')) nAir++;
          else if (f === 'special_resources') nSr++;
          else nOther++;
        }
        consStat.rowArtifacts.push({
          gk: ctx.gk, name: editorName, lv, action: String(ch.action || ''), air: nAir, sr: nSr, other: nOther, src: rowArtifact.src,
        });
        if (nAir) {
          consStat.air.rawItems += nAir;
          consStat.air.artifactItems += nAir;
          consStat.air.artifactChars.add(editorName);
          noteBlocked('airborne_artifact', nAir);
        }
        if (nSr) {
          consStat.sr.rawItems += nSr;
          consStat.sr.blockedItems += nSr;
          consStat.sr.blockedChars.add(editorName);
          noteBlocked('special_resources', nSr);
        }
        levelExtraBlocked.push('C' + lv + '：' + rowArtifact.note(nAir, nSr, nOther));
        continue;
      }
      const all = state.filter((v) => v.a === key.a);
      // 命中优先级：完整 key → 忽略 state 的 (a,p,ni) → 同动作类型兜底
      let cands = all.filter((v) => (v.p || '') === key.p && (v.st || '') === key.st && (v.ni | 0) === key.ni);
      if (!cands.length) {
        const noState = all.filter((v) => (v.p || '') === key.p && (v.ni | 0) === key.ni);
        if (noState.length) { cands = noState; consStat.sameKeyStateFallback = (consStat.sameKeyStateFallback || 0) + 1; }
        else cands = all;
      }
      if (!cands.length) { consStat.noTarget++; continue; }
      const airRow = consAirRow(changes);
      const airUsable = !!(airRow && !airRow.underivable && airRow.fromAir !== null);
      let targets = [];
      const vi = num(ch.variant_index) | 0;
      if (cands.length === 1) targets = cands;
      else {
        // D5：airborne 差分优先按 from 的 air 值筛目标（伊法 charge 等同 key 多候选时避免错目标）
        if (airUsable) {
          const am = cands.filter((v) => (v.air | 0) === airRow.fromAir);
          if (am.length) cands = am;
        }
        const matched = cands.filter((v) => consCandidateMatchesFrom(v, changes, ctx));
        if (matched.length === 1) targets = matched;
        else if (matched.length > 1) {
          // 多个候选的 from 都一致（典型是“新增某个身份的效果”，各变体当前表相同）：
          // 优先用 variant_index 指定的候选；越界/不在匹配集里时对该组全部应用。
          if (cands[vi] && matched.indexOf(cands[vi]) >= 0) targets = [cands[vi]];
          else targets = matched;
        } else if (cands[vi]) {
          targets = [cands[vi]];
          consStat.viFallback++;
        }
      }
      if (!targets.length) { consStat.fallbackTarget++; continue; }
      for (const v of targets) {
        if (!pending.has(v)) {
          pending.set(v, {
            v, chOut: [], dirty: new Set(), frameFrom: v.f.slice(), frameTo: v.f.slice(), hasFrame: false, chargeTouched: false,
            srAdds: [], airFrom: null, airTransitions: [],
          });
        }
        const p = pending.get(v);
        // D5：airborne 行级收集（一次行 = enabled/plunge_window/plunge_available_from 三个字段的组合；
        // 一级内可能有多行镜像/链式，统一在级末按 consAirNet 求净变化后再写 {field:'air'}）
        if (airUsable) {
          if (p.airFrom === null) p.airFrom = v.air | 0;
          p.airTransitions.push({ fromAir: airRow.fromAir, toAir: airRow.toAir, count: airRow.count });
          consStat.air.rawItems += airRow.count;
        }
        for (const c of changes) {
          const f = String(c.field || '');
          if (f === 'frames.to_invalid') { consStat.skipFrameInvalid = (consStat.skipFrameInvalid || 0) + 1; continue; }
          if (f.startsWith('frames.')) {
            const pos = FRAME_FIELDS.indexOf(f.slice('frames.'.length));
            if (pos < 0) { noteBlocked('frames.to_invalid'); continue; }
            if (!v.knownFrames || typeof c.to !== 'number') continue;
            p.frameTo[pos] = c.to;
            p.hasFrame = true;
          } else if (f === 'animation_length') {
            if (typeof c.to !== 'number') continue;
            p.chOut.push({ field: 'animation_length', from: v.al, to: c.to });
            v.al = c.to;
          } else if (f === 'can_queue_after') {
            if (typeof c.to !== 'number') continue;
            p.chOut.push({ field: 'can_queue_after', from: v.cq, to: c.to });
            v.cq = c.to;
          } else if (f === 'input.release_frame') {
            p.chOut.push({ field: 'input.release_frame', from: v.rf, to: c.to });
            v.rf = c.to;
          } else if (f === 'hitmarks') {
            v.rawState.hm = (Array.isArray(c.to) ? c.to : []).slice();
            p.dirty.add('hitmarks');
          } else if (f.startsWith('effects[')) {
            const r = consApplyEffectsChange(v.rawState.ef, f, c.to);
            if (!r.ok) { noteBlocked('effects'); continue; }
            v.rawState.ef = r.list;
            p.dirty.add('effects');
          } else if (f.startsWith('cooldowns[')) {
            const r = consApplyCooldownChange(v.rawState.cd, f, c.to);
            // P4c：charges_remain 子路径已建模（不再进 TL_CONS_BLOCKED）；整表替换里的充能同样按新值处理
            if (r.charge) {
              p.chargeTouched = true;
              if (r.charge === 'sub') consStat.chargeChanges++;
            }
            if (!r.ok) { noteBlocked('cooldowns'); continue; }
            v.rawState.cd = r.list;
            p.dirty.add('cooldowns');
          } else if (f === 'energy') {
            v.rawState.en = (Array.isArray(c.to) ? c.to : []).slice();
            p.dirty.add('energy');
          } else if (f === 'stamina.cost') {
            v.rawState.stm = num(c.to);
            p.dirty.add('stamina');
          } else if (f === 'stamina.use_delay') {
            noteBlocked('stamina.use_delay');
          } else if (f.startsWith('stamina.')) {
            noteBlocked('stamina');
          } else if (f === 'special_resources') {
            // D4：只允许白名单“追加一条资源事件”；其余整表差分按 D4 不应用（不静默丢弃，写 TL_CONS_BLOCKED）
            consStat.sr.rawItems++;
            const srAdds = consSrAddForRow(ctx.gk, lv, key, c, v);
            if (srAdds) {
              for (const a of srAdds) {
                const dup = (v.sr || []).some((s) => Array.isArray(s) && s[0] === a[0] && s[1] === a[1] && s[2] === a[2] && s[3] === a[3]);
                if (dup) continue;
                v.sr.push(a);
                p.srAdds.push(a);
                consStat.sr.appliedItems++;
                consStat.sr.appliedChars.add(editorName);
              }
            } else {
              consStat.sr.blockedItems++;
              consStat.sr.blockedChars.add(editorName);
              noteBlocked('special_resources');
            }
          } else if (f.startsWith('airborne.')) {
            // D5：能由 enabled/plunge_window 还原的已在行级应用（airUsable）；还原不了的逐条登记
            if (!airUsable) { consStat.air.rawItems++; noteBlocked('airborne'); }
          } else if (f.startsWith('input.')) {
            noteBlocked('input.' + f.slice(6));
          } else {
            noteBlocked(f.split('[')[0].split('.')[0] || 'unknown');
          }
        }
      }
    }
    // 每级结束后：把原始表转成紧凑结构；只有与上一级不同才写整表替换 to
    for (const p of pending.values()) {
      const v = p.v;
      if (p.hasFrame && v.knownFrames) {
        p.chOut.unshift({ field: 'frames', from: p.frameFrom, to: p.frameTo });
        v.f = p.frameTo;
      }
      if (p.dirty.has('hitmarks')) {
        const hmNew = tlHmFromRaw(v.rawState.hm, v.a, ctx.hitIndex, ctx.abilityElem, ctx.fallbackElement, null);
        consStat.hmEntries += hmNew.length;
        if (JSON.stringify(hmNew) !== JSON.stringify(v.last.hm)) {
          p.chOut.push({ field: 'hitmarks', to: hmNew });
          v.last.hm = hmNew;
          consStat.repl.hitmarks++;
          // v0.23 / Q92：命座差分的 hitmarks 是 [ability,snap,dmg] 元组（无附着/hitlag 数据）→ hxd=null。
          // 与 hitmarks 整表替换成对写出（引擎在 hitmarks 整表替换时会把变体级 hxd 清成 []，必须显式写回 null，
          // 避免旧 hxd/空数组与新 hm 错位；即使上一级已清空也要写，因为每次整表替换都会重置）。
          p.chOut.push({ field: 'hxd', to: null });
          v.last.hxd = null;
          hxdStat.consCleared++;
        } else consStat.skip.hitmarks++;
      }
      if (p.dirty.has('effects')) {
        const efNew = tlEfFromRaw(v.rawState.ef, ctx.gk, ctx.statusByKey, null, 'cons');
        const tr = trimEfTableEntries(efNew, TL_STATUSES);
        consStat.efEntries += tr.ef.length;
        consStat.efMarked += tr.marked;
        if (JSON.stringify(tr.ef) !== JSON.stringify(v.last.ef)) {
          p.chOut.push({ field: 'effects', to: tr.ef });
          v.last.ef = tr.ef;
          consStat.repl.effects++;
          // v0.22 / Q74 数据化：effects 整表替换时同步整表替换 efp（与 ef 等长；只在有前提时写出）
          const efpNew = efpForEffects(ctx.gk, tr.ef, v.a, v.ni, v.p);
          if (efpNew) p.chOut.push({ field: 'efp', to: efpNew });
        } else consStat.skip.effects++;
      }
      // P4c / §3.1：充能次数差分（整表替换语义）→ {field:'charges', to:n}。
      // 只对 E（skill）输出；Q 多充能本轮不启用（数据里不存在，出现则降级为 1 并计入诊断）。
      if (p.chargeTouched && p.dirty.has('cooldowns')) {
        const chargesNow = consSkillChargesOf(v.rawState.cd);
        if (v.a === 'skill') {
          if (chargesNow !== v.lastCharges) {
            p.chOut.push({ field: 'charges', to: chargesNow });
            v.lastCharges = chargesNow;
            consStat.chargeEmitted++;
            consStat.chargeChars.add(editorName);
          }
        } else if (chargesNow > 1) {
          consStat.chargeBurstIgnored++;
          noteBlocked('charges_burst');
        }
      }
      if (p.dirty.has('cooldowns')) {
        const cdNew = [];
        for (const o of v.rawState.cd) {
          const t = o.type === 'skill' ? 0 : o.type === 'burst' ? 1 : -1;
          if (t < 0) continue;
          cdNew.push([t, num(o.start_delay) | 0, num(o.duration) | 0]);
        }
        consStat.cdEntries += cdNew.length;
        // 多充能技能在整表替换的 to 里保留第 4 元素（与 TL_ACTIONS 的 cd 口径一致，避免替换后丢充能）
        const cdOut = cdNew.map((c) => (v.lastCharges > 1 && c[0] === 0 ? [c[0], c[1], c[2], v.lastCharges] : c));
        if (JSON.stringify(cdOut) !== JSON.stringify(v.last.cd)) {
          p.chOut.push({ field: 'cooldowns', to: cdOut });
          v.last.cd = cdOut;
          consStat.repl.cooldowns++;
        } else consStat.skip.cooldowns++;
      }
      if (p.dirty.has('energy')) {
        const enNew = [];
        for (const e of (v.rawState.en || [])) {
          // 原始 C0 是对象 {kind,start_delay,amount}；constellations 差分 to 是 [kind,start,amount,source] 元组
          const tuple = Array.isArray(e);
          const kind = tuple ? e[0] : (e && e.kind);
          if (kind !== 'drain') continue;
          enNew.push([0, num(tuple ? e[1] : e.start_delay) | 0, num(tuple ? e[2] : e.amount)]);
        }
        consStat.enEntries += enNew.length;
        if (JSON.stringify(enNew) !== JSON.stringify(v.last.en)) {
          p.chOut.push({ field: 'energy', to: enNew });
          v.last.en = enNew;
          consStat.repl.energy++;
        } else consStat.skip.energy++;
      }
      // D4：special_resources 白名单追加 → {field:'srAdd', to:[[resIdx,kind,start,amount], …]}（只追加，不替换）
      if (p.srAdds.length) {
        v.sr.sort((a, b) => (a[2] - b[2]) || (a[1] - b[1]) || (a[0] - b[0]));
        const dedup = [];
        for (const a of p.srAdds) {
          if (!dedup.some((x) => x[0] === a[0] && x[1] === a[1] && x[2] === a[2] && x[3] === a[3])) dedup.push(a);
        }
        if (dedup.length) p.chOut.push({ field: 'srAdd', to: dedup });
      }
      // D5：airborne 差分 → {field:'air', from, to}；同一级内镜像自相消（净变化 0，如闲云 C3/C5）不写条目，只登记 noop
      if (p.airTransitions.length) {
        const net = consAirNet(p.airTransitions, p.airFrom);
        const totalItems = p.airTransitions.reduce((s, t) => s + t.count, 0);
        if (net.final === null) {
          // 剩余行与上一级 air 断链：不应用，登记 mismatch
          consStat.air.mismatchItems += totalItems;
          noteBlocked('airborne_mismatch', totalItems);
        } else if (net.final === p.airFrom) {
          consStat.air.noopItems += totalItems;
          consStat.air.noopChars.add(editorName);
          noteBlocked('airborne_noop', totalItems);
        } else {
          v.air = net.final;
          p.chOut.push({ field: 'air', from: p.airFrom, to: v.air });
          consStat.air.emitted++;
          consStat.air.appliedItems += net.appliedItems;
          consStat.air.noopItems += net.canceledItems;
          consStat.air.appliedChars.add(editorName);
        }
      }
      if (p.dirty.has('stamina') && v.rawState.stm !== null && v.lastStm !== v.rawState.stm) {
        p.chOut.push({ field: 'stamina_cost', to: v.rawState.stm });
        v.lastStm = v.rawState.stm;
        consStat.repl.stamina++;
      }
      // 应用后校验：animation_length>0、can_queue_after<=animation_length（异常就地修正并写回差分，保证引擎侧一致）
      if (!(v.al > 0)) { v.al = 1; consStat.badAfterApply = (consStat.badAfterApply || 0) + 1; }
      if (v.cq > v.al) {
        p.chOut.push({ field: 'can_queue_after', from: v.cq, to: v.al });
        v.cq = v.al;
        consStat.badAfterApply = (consStat.badAfterApply || 0) + 1;
      }
      if (p.chOut.length) {
        entries.push({ a: v.a, v: v.ordinal, p: v.p, st: v.st, ni: v.ni, ch: p.chOut });
        consStat.kept++;
        any = true;
      }
    }
    // 未实现字段：逐级写 TL_CONS_BLOCKED（同名条目合并计数）
    const BLOCKED_LABEL = {
      'special_resources': '特殊资源（special_resources）',
      'airborne': '腾空/下落窗口（airborne）',
      'airborne_noop': '腾空/下落窗口（airborne）',
      'airborne_mismatch': '腾空/下落窗口（airborne）',
      'airborne_artifact': '腾空/下落窗口（airborne）',
      'stamina.use_delay': '体力消耗起始帧（stamina.use_delay）',
      'charges_burst': 'Q 充能次数（charges_remain，本轮只对 E 启用多充能）',
      'effects': '效果身份路径',
      'cooldowns': '冷却子路径',
    };
    // D4/D5 的 blocked 文案：不再称“引擎未建模/未实现”（避免与已纳入的 srAdd/air 冲突，也反映真实原因）
    const BLOCKED_TEXT = {
      'special_resources': (n) => 'C' + lv + '：特殊资源（special_resources）差分 ' + n + ' 条按 D4 不应用（C 级探针窗口截断 / 回放闸门；仅白名单追加，非引擎缺失）',
      'airborne_noop': (n) => 'C' + lv + '：腾空/下落窗口（airborne）差分 ' + n + ' 条自相消（净变化 0，不应用）',
      'airborne_mismatch': (n) => 'C' + lv + '：腾空/下落窗口（airborne）差分 ' + n + ' 条 from 与当前值不匹配（已跳过）',
      'airborne': (n) => 'C' + lv + '：腾空/下落窗口（airborne）差分 ' + n + ' 条无法由 airborne.enabled/plunge_window 还原（未应用）',
      'airborne_artifact': (n) => 'C' + lv + '：腾空/下落窗口（airborne）差分 ' + n + ' 条判为探针/合并伪影（C6 非机制；不应用）',
    };
    for (const [kind, n] of levelBlocked) {
      const label = BLOCKED_LABEL[kind] || kind;
      const tf = BLOCKED_TEXT[kind];
      blocked.push(tf ? tf(n) : ('C' + lv + '：' + label + ' 差分 ' + n + ' 条未实现（引擎 v1 未建模）'));
      consStat.blockedFields[kind] = (consStat.blockedFields[kind] || 0) + n;
    }
    for (const t of levelExtraBlocked) blocked.push(t);
    if (entries.length) levels[String(lv)] = entries;
  }
  if (any) tlCons[editorName] = levels;
  if (blocked.length) tlConsBlocked[editorName] = (tlConsBlocked[editorName] || []).concat(blocked);
}
function buildAllConstellations() {
  countConsRawDeclared();
  for (const [name, ctx] of consCtx) buildConstellations(name, ctx);
}
/**
 * v0.26 / P4c：CD 重置/额外次数/额外命中 等 gcsim 机制的**全量分类**（不看该级有没有数据差分——旧口径会把
 * “无 changes 的机制级”（凝光 C2、法尔伽 C1、魈 C6）整级漏掉；cons_gate 只是门控，不算机制）：
 *   - CONS_MECH_RULES 命中（且 constellations.json source_mechanics 有证据）→ 写 TL_CONS_MECH（已实现）；
 *   - CONS_MECH_COVERED：数据差分已覆盖（普通 Q/E CD、充能次数）→ 不登记；
 *   - misc='misattributed'：extract 把真实机制记在了错误 level → 在 realLv 登记“gcsim 机制未实现”+ 误归属说明；
 *   - misc='c0_dynamic'：C0 起存在的动态公式（C1 系数已由数据覆盖，动态时长未建模）→ 保留 blocked 说明；
 *   - 其余 → 按 level 写进 TL_CONS_BLOCKED（附源码位置 + 自定义原因；不猜）。
 */
function finalizeConsBlocked() {
  const byGk = new Map();
  for (const [name, ctx] of consCtx) if (ctx && ctx.gk) byGk.set(ctx.gk, name);
  const perCharBlocked = new Map(); // editorName -> Map(lv -> [{api, note}])
  const pushMech = (name, lv, item) => {
    if (!perCharBlocked.has(name)) perCharBlocked.set(name, new Map());
    const m = perCharBlocked.get(name);
    if (!m.has(lv)) m.set(lv, []);
    m.get(lv).push(item);
  };
  // 通用“数据是否已覆盖”判断（不属于 5 人子集/显式白名单的其它角色也按同一原则分类，避免把普通 CD 误报成未实现）：
  //   SetNumCharges ↔ TL_CONS charges；ActionStam ↔ stamina_cost；Reduce/AddCooldownMod ↔ cooldowns 差分；
  //   SetCD/SetCDWithDelay 常量 ↔ 该动作在 C0/≤lv 差分里的 (start_delay, duration)；变量时长（动态 CD）无法核对 → 保留 blocked。
  const mechDataCovered = (name, lv, api, code) => {
    const flds = new Set();
    for (let l = 1; l <= lv; l++) for (const e of ((tlCons[name] || {})[String(l)] || [])) for (const c of (e.ch || [])) flds.add(c.field);
    if (api === 'SetNumCharges') return flds.has('charges') ? '充能次数已在 TL_CONS charges' : '';
    if (api === 'ActionStam') return flds.has('stamina_cost') ? '体力消耗已在 TL_CONS stamina_cost' : '';
    if (api === 'ReduceActionCooldown' || api === 'AddCooldownMod' || api === 'CooldownMod') {
      return flds.has('cooldowns') ? 'CD 缩减已体现在 cooldowns 差分' : '';
    }
    if (api === 'SetCD' || api === 'SetCDWithDelay') {
      const mm = String(code || '').match(/SetCD(?:WithDelay)?\(\s*action\.Action(\w+)\s*,\s*([^,)]+)(?:,\s*([^)]+))?\)/);
      if (!mm) return '';
      const act = mm[1] === 'Skill' ? 'skill' : mm[1] === 'Burst' ? 'burst' : '';
      if (!act) return '';
      const evalNum = (s) => {
        const t = String(s).trim();
        if (!/^[0-9+\-*/().\s*]+$/.test(t)) return null;
        try { const v = Number(Function('return (' + t + ')')()); return Number.isFinite(v) ? v : null; } catch (e) { return null; }
      };
      const dur = evalNum(mm[2]);
      if (dur === null) return '';
      const delay = mm[3] !== undefined ? evalNum(mm[3]) : 0;
      if (delay === null) return '';
      const wantType = act === 'skill' ? 0 : 1;
      const cand = [];
      for (const idx of ((tlChars[name] || {}).actions || [])) {
        const a = tlActions[idx];
        if (a && a.a === act) for (const c of (a.cd || [])) if (c[0] === wantType) cand.push([c[1], c[2]]);
      }
      for (let l = 1; l <= lv; l++) for (const e of ((tlCons[name] || {})[String(l)] || [])) {
        if (e.a !== act) continue;
        for (const c of (e.ch || [])) if (c.field === 'cooldowns') for (const x of (c.to || [])) if (x[0] === wantType) cand.push([x[1], x[2]]);
      }
      if (cand.some(([d, du]) => d === delay && du === dur)) return '常规 CD 已在数据（' + act + ' cd dur ' + dur + ' / start ' + delay + '）';
      return '';
    }
    return '';
  };
  const ruleHit = new Map(); // CONS_MECH_RULES 命中计数（用于规则自检 & TL_CONS_MECH 生成）
  for (const gk of byGk.keys()) {
    const name = byGk.get(gk);
    const source = constellationsJson[gk];
    if (!source) continue;
    for (let lv = 1; lv <= 6; lv++) {
      const src = source[String(lv)];
      if (!src || !Array.isArray(src.source_mechanics)) continue;
      for (const m of src.source_mechanics) {
        const api = String((m && m.api) || '');
        if (!api || api === 'cons_gate') continue;
        const file = String((m && m.file) || '');
        const line = num(m && m.line) | 0;
        const code = String((m && m.code) || '');
        consStat.mech.entries++;
        const covered = CONS_MECH_COVERED.find((r) => r.gk === gk && r.lv === lv && r.api === api && r.file === file);
        if (covered) {
          if (covered.misc === 'misattributed' && covered.realLv) {
            const rl = Number(covered.realLv) | 0;
            // v0.27 / P4c：误归属机制在真实 level 有白名单规则（如达达利亚 C6）→ 按已实现登记（计入 impl，不再计入
            //   misattributed/notes 也未写 blocked；审计信息记入 misattributedImplemented）。分类恒等式不变。
            const implReal = CONS_MECH_RULES.find((r) => r.gk === gk && r.lv === rl && r.api === api && r.file === file);
            if (implReal) {
              ruleHit.set(implReal, (ruleHit.get(implReal) || 0) + 1);
              consStat.mech.impl.push({ gk, lv: rl, api, file, line, kind: implReal.kind });
              consStat.mech.misattributedImplemented.push({ gk, recordedLv: lv, realLv: rl, api, file, line, kind: implReal.kind, why: covered.why || '' });
              continue;
            }
            consStat.mech.misattributed.push({ gk, lv, toLv: rl, api, file, line, why: covered.why || '' });
            pushMech(name, rl, {
              api, file, line,
              note: CONS_MECH_NOTES[gk + '|' + rl + '|' + api] || covered.why || (file + ':' + line),
              why: covered.why || '',
            });
            continue;
          }
          if (covered.misc === 'c0_dynamic') {
            consStat.mech.dynamic.push({ gk, lv, api, file, line, why: covered.why || '' });
            pushMech(name, lv, {
              api, file, line,
              note: covered.why || (file + ':' + line),
              why: covered.why || '',
            });
            continue;
          }
          consStat.mech.covered.push({ gk, lv, api, file, line, why: covered.why || '' });
          continue;
        }
        const impl = CONS_MECH_RULES.find((r) => r.gk === gk && r.lv === lv && r.api === api && r.file === file);
        if (impl) {
          ruleHit.set(impl, (ruleHit.get(impl) || 0) + 1);
          consStat.mech.impl.push({ gk, lv, api, file, line, kind: impl.kind });
          continue;
        }
        const whyData = mechDataCovered(name, lv, api, code);
        if (whyData) {
          consStat.mech.covered.push({ gk, lv, api, file, line, why: whyData });
          continue;
        }
        const note = CONS_MECH_NOTES[gk + '|' + lv + '|' + api] || (file + ':' + line);
        consStat.mech.notes.push({ gk, lv, api, file, line, why: note });
        pushMech(name, lv, { api, file, line, note, why: note });
      }
    }
  }
  // 规则自检：每条 CONS_MECH_RULES 必须命中 source_mechanics；否则不生成 TL_CONS_MECH（引擎侧也不启用）
  for (const r of CONS_MECH_RULES) {
    // v0.27：证据门控 = source_mechanics 命中，或规则 mechId 在 constellation_mechanics.json 有同 character/cons 条目。
    if (!ruleHit.get(r) && !consMechRuleEvidenceOk(r)) {
      console.warn('⚠ CONS_MECH_RULES 未在 constellations.json source_mechanics 找到证据（已跳过，不生成 TL_CONS_MECH）：' +
        r.gk + ' C' + r.lv + ' ' + r.api + ' ' + r.file);
      continue;
    }
    const name = byGk.get(r.gk);
    if (!name) { console.warn('⚠ CONS_MECH_RULES 的 gk 未映射到编辑器角色（已跳过）：' + r.gk); continue; }
    if (!tlConsMech[name]) tlConsMech[name] = [];
    tlConsMech[name].push({ lv: r.lv, kind: r.kind, trigger: r.trigger, target: r.target, src: r.src, note: r.note });
    consStat.mech.rules++;
  }
  // 写 TL_CONS_BLOCKED：同角色同 level 合并成一行，附源码位置与原因
  for (const [name, m] of perCharBlocked) {
    for (const [lv, items] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
      const text = 'C' + lv + '：gcsim 机制未实现：' + items.map((it) => it.api + '（' + it.note + '）').join('；');
      tlConsBlocked[name] = (tlConsBlocked[name] || []).concat(text);
    }
  }
}

// ---------- 8. 处理角色 ----------
for (const ec of editorChars) {
  if (ec.name === '旅行者') continue;
  const gk = editorToGk.get(ec.name);
  if (!gk) continue;
  const row = nameByKey.get(gk);
  const dbKey = dbByZh.get(row.name_zh) || gk;
  if (!dbByZh.has(row.name_zh)) console.warn('⚠ genshin-db 缺少角色：' + ec.name + '（' + row.name_zh + '），中文名回退 gcsim');
  buildChar(ec.name, gk, { isTraveler: false, dbKey, elementNo: EL_ZH_TO_NO[row.element_zh] || ec.element || 0 });
}
// 旅行者：7 个元素隐藏条目（数据取 lumine* 变体；n 仍显示“旅行者”）
const tlTraveler = {};
for (const elNo of [1, 2, 3, 4, 5, 6, 7]) {
  const elem = TRAVELER_ELEM[elNo];
  const gk = 'lumine' + elem;
  const entryName = '旅行者（' + TRAVELER_ELEM_ZH[elNo] + '）';
  if (!nameByKey.has(gk)) continue;
  buildChar(entryName, gk, { isTraveler: true, dbKey: 'traveler' + elem, elementNo: elNo });
  tlTraveler[elNo] = entryName;
}

// ---------- 8.7 “绝对错误”基准：所有数据的最大 CD 开始延迟（Q54 / R-N7） ----------
// 取 TL_ACTIONS[].cd[1] 与命座差分 cooldowns 的 to[][1]（原始 constellations.json，等价于最终 TL_CONS 的来源）
// 的最大值。任何“数据时长 ↔ 文本时间”差值超过该基准的候选一律不得采信（当前 1017 帧来自达达利亚 E）。
function computeMaxCdStartDelay(actions, consRaw) {
  let max = 0, where = '';
  for (const a of (actions || [])) {
    for (const c of (a.cd || [])) {
      if (!Array.isArray(c)) continue;
      const v = num(c[1]);
      if (v > max) { max = v; where = a.c + '/' + a.a + (a.p ? ' ' + a.p : ''); }
    }
  }
  for (const [gk, src] of Object.entries(consRaw || {})) {
    for (let lv = 1; lv <= 6; lv++) {
      const lvl = src && src[String(lv)];
      if (!lvl || !Array.isArray(lvl.changes_vs_previous)) continue;
      for (const ch of lvl.changes_vs_previous) {
        for (const c of (ch.changes || [])) {
          if (!String(c.field || '').startsWith('cooldowns[')) continue;
          for (const it of (Array.isArray(c.to) ? c.to : [])) {
            const v = Array.isArray(it) ? Number(it[1]) : NaN;
            if (Number.isFinite(v) && v > max) { max = v; where = gk + ' C' + lv; }
          }
        }
      }
    }
  }
  return { max, where };
}
const cdBaseline = computeMaxCdStartDelay(tlActions, constellationsJson);
MAX_CD_START_DELAY = cdBaseline.max;
MAX_CD_START_DELAY_WHERE = cdBaseline.where;

// ---------- 9. 生成产物 ----------
const TL_STATUSES = buildStatusDictionary();
const statusNaming = buildStatusDictionary.lastStats;

// ---------- v4.3 / 莉奈娅特殊E：以隔离实测候选取代 v4.2 误归一的 raw E ----------
// v4.2 的普通自动提取把两次同签名 skillRecast 与露米周期命中混在一起，不能当普通 E 使用。
// 外部权威候选：gcsim-extract/data/special_mechanics/linnea_v43.json（由隔离 instrumented run
// 与源码交叉核实，报告 V43_LINNEA_REPORT.md）。此处仅重建三个可用于时序参考/动作轴索引的
// 真实角色动作入口；露米周期命中、形态计时与按键拦截由 timeline_linnea.js 规则引擎负责，
// 不塞进角色本体 hm/ef，避免再把召唤物攻击算成 E 本体命中。
{
  // 露米形态状态：raw 旧探针只见过 super-power，未驱动到 #4，故 standard-power 需按源码补入字典。
  // 标准姿态是独立 1500f 状态（skill.go:198-230），不是把露米攻击算成角色动作。
  const lumiStdKey = 'linnea-standard-power';
  if (!statusKeys.includes(lumiStdKey)) {
    statusKeys.push(lumiStdKey);
    TL_STATUSES[lumiStdKey] = { n: '露米·普通厉害形态', kind: 'status', dur: 1500, src: 'skill', cat: 'E', multi: false };
  }
  if (TL_STATUSES['linnea-super-power']) TL_STATUSES['linnea-super-power'].n = '露米·超厉害形态';
  // 隔离实测的究极一击、月笼条件重击名称补入内部能力字典（只追加，旧索引不变；参考表本体 hm 不含周期攻击）。
  for (const abil of ['Lumi Million Ton Crush', 'Lumi Heavy Overdrive Hammer']) {
    if (!tlAbilities.includes(abil)) tlAbilities.push(abil);
  }
  const linneaChain = tlChars['莉奈娅'];
  const recastIdx = statusKeys.indexOf('linnea-skill-recast');
  if (!linneaChain || recastIdx < 0) throw new Error('v4.3 莉奈娅特殊E叠加失败：找不到角色或 recast 状态');
  const lumiSpecial = (stage, al, cq, f, sc) => ({
    c: '莉奈娅', a: 'skill', p: '', st: 'skill', ni: 0, al, cq, f,
    hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc, rf: null,
    lumiStage: stage, source: 'special_mechanics/linnea_v43.json',
  });
  // f 顺序：skill,burst,attack,charge,high_plunge,low_plunge,aim,dash,jump,swap,walk,wait,delay,special_skill
  const fresh = lumiSpecial('fresh', 44, 13,
    [44, 15, 33, 44, 44, 44, 44, 14, 14, 13, 32, 44, 44, 44], [[]]);
  const feed = lumiSpecial('feed1to3', 44, 13,
    [16, 15, 16, 44, 44, 44, 44, 14, 14, 13, 32, 44, 44, 44], [[recastIdx]]);
  // #4 的 ActionInfo：dash/jump70、walk107；attack/skill/burst/swap 声明124。
  // ReadyCheck 对 attack/skill/burst 实测最早合法124（forced Exec@70 不是取消帧）；aim 在 gcsim 未实现。
  const ultimate = lumiSpecial('ultimate', 124, 70,
    [124, 124, 124, 124, 124, 124, 124, 70, 70, 124, 107, 124, 124, 124], [[recastIdx]]);
  const oldSkills = linneaChain.actions.filter((i) => tlActions[i] && tlActions[i].a === 'skill');
  if (oldSkills.length !== 2) throw new Error('v4.3 莉奈娅特殊E叠加失败：v4.2 应恰有两条待替换 skill，实际 ' + oldSkills.length);
  // 注意：不要写死索引。原版提取新增沃雅妮莎变体后所有后续角色索引会顺移；
  // 从该角色自己的动作列表定位被替换的两条旧 E，并原位复用槽位，避免误覆盖其它动作。
  const oldSkillSet = new Set(oldSkills);
  tlActions[oldSkills[0]] = fresh;
  tlActions[oldSkills[1]] = feed;
  const ultimateIndex = tlActions.length;
  tlActions.push(ultimate);
  // 保持角色动作列表按普通攻击、爆发、技能三阶段、冲刺/跳跃/行走的可读次序；其它角色索引完全不动。
  const kept = linneaChain.actions.filter((i) => !oldSkillSet.has(i));
  const beforeDash = kept.filter((i) => tlActions[i] && ['attack', 'burst'].includes(tlActions[i].a));
  const afterSkill = kept.filter((i) => tlActions[i] && !['attack', 'burst'].includes(tlActions[i].a));
  linneaChain.actions = [...beforeDash, oldSkills[0], oldSkills[1], ultimateIndex, ...afterSkill];
}

// ---------- 8.5 T20：同一动作变体内、同一天赋/命座类别只保留一个主要效果（offAxis 标记） ----------
// 规则依据：历史设计文档 §5.6.1 规则 3 / Q26 / Q55 / 复核报告 §4.7。
// 同一 (a,p,ni) 变体的 ef 里若同一 cat∈{A,E,Q,T4,T5} 出现多个**不同效果名**，会导致增益轴把同一天赋
// 画成多行/多段（例：玛薇卡 Q 的“燔天之时”与“死生之炉”）。构建期裁决：
//   - 每个 cat 只选一个主要效果名；
//   - 优先持续时间更长者（infinite 视为最长），平局取 ef 中先出现者；
//   - 其余效果名的 ef 条目追加第 6 个元素 offAxis=1（v0.13：不再删除；同名多次登记=刷新/多段，不标记）；
//   - 护盾/召唤物/岩造物（多实例共用一条轴）与「其他」兜底类不参与裁决。
// 放在状态字典构建之后执行：此时 TL_STATUSES 的 cat/n 已是最终值（与 check_timeline_data 口径一致）。
const TALENT_CATS = new Set(['A', 'E', 'Q', 'T4', 'T5']);
const effectTrim = { variants: 0, marked: 0, details: [] };
function trimTalentSingleEffect() {
  for (const a of tlActions) {
    if (!Array.isArray(a.ef) || !a.ef.length) continue;
    const r = trimEfTableEntries(a.ef, TL_STATUSES);
    if (!r.marked) continue;
    a.ef = r.ef;
    effectTrim.variants++;
    effectTrim.marked += r.marked;
    effectTrim.details.push(a.c + ' / ' + a.a + (a.p ? ' ' + a.p : '') +
      '：标记 offAxis ' + (r.markedNames || []).join('、') + '；主要效果 ' + (r.keep || []).join('、'));
  }
}
trimTalentSingleEffect();

// ---------- 8.5b v0.23 / 规格 §7：effect_owners.csv 行级 apply 前提 → efp 行级门控 ----------
// 行键 = `${gk}|${action}|${params}|${normal_index}|${start_delay}`：
//   · params 与 TL_ACTIONS 变体的 p 同口径（'' / 'hold=1' / 'hold=2'），用于区分 skill 的按住档位；
//   · normal_index 用 owners 的 normal_index（普攻连段号；其他动作恒 0）；
//   · start_delay 与 ef 元组的第 2 元素（相对帧）同口径。
// 只收集 EFFECT_ROW_PRE_KEYS 白名单内的 raw key；同一行键的多行前提取并集（AND 语义：行级前提的每一项都必须在同一行上成立）。
// 过滤与 efpPreFor 同口径（existingStatusIdx / 自指过滤 / 未注册状态计数）；无法表达为 AND 状态元组的行整行丢弃并计入 deferred。
// 位置：必须在 buildAllConstellations()（8.6，命座 effects 整表替换时也会生成 efp）之前构建。
const fxRowPreStat = { rows: 0, keys: 0, entries: 0, gatedRows: 0, gatedByAction: {}, deferred: [] };
const fxRowPre = new Map();          // 行键 -> [[0,statusIdx,1], …]
function fxRowPreKey(gk, action, params, ni, start) {
  return [String(gk || ''), String(action || ''), String(params || ''), Number(ni) | 0, Number(start) | 0].join('|');
}
/** preconditions_json → efp 元组数组；不能表达为 AND 状态前提时返回 null（并计入 deferred）。 */
function fxRowPreTuples(gk, raw, j) {
  // effect_owners.csv 的 preconditions_json 形如 [{op:'all',items:[…]}, …]：外层数组是 AND；
  // 只有 op='all' 的组能归一成 efp 元组；op='any'（OR）无法用现有 AND 结构表达 → 整行丢弃（不门控）。
  const groups = Array.isArray(j) ? j : (j && typeof j === 'object' ? [j] : null);
  if (!groups || !groups.length) {
    fxRowPreStat.deferred.push(gk + '/' + raw + '：preconditions_json 结构不支持（空/非对象）');
    return null;
  }
  const own = existingStatusIdx(gk, raw);
  const out = [];
  for (const g of groups) {
    if (!g || typeof g !== 'object') continue;
    const op = String(g.op || 'all');
    if (op !== 'all') {
      fxRowPreStat.deferred.push(gk + '/' + raw + '：前提组合 op=' + op + '（只支持 AND/all）');
      return null;
    }
    const items = Array.isArray(g.items) ? g.items : [g];
    for (const p of items) {
      if (!p || typeof p !== 'object') { continue; }
      // 只接受正向状态前提；active:false 守卫 / 资源 / 命座 / 反应等无法用 AND 状态元组表达 → 整行丢弃（不门控，避免过度门控）
      if (p.type !== 'status' || p.active !== true || !p.key) {
        fxRowPreStat.deferred.push(gk + '/' + raw + '：行级前提类型不支持（' + String(p.type || '?') +
          (p.active === false ? '/active:false' : '') + '）');
        return null;
      }
      const si = existingStatusIdx(gk, String(p.key));
      if (si < 0) { fxRowPreStat.deferred.push(gk + '/' + raw + '：行级前提状态 ' + p.key + ' 不在状态表'); return null; }
      if (si === own) continue;    // 自指（启发式噪声，与 efpPreFor 同口径跳过）
      out.push([0, si, 1]);
    }
  }
  const uniq = [];
  const seen = new Set();
  for (const x of out) { const k = x.join('|'); if (seen.has(k)) continue; seen.add(k); uniq.push(x); }
  return uniq.length ? uniq : null;
}
(function buildEffectRowPre() {
  for (const r of (OWNERS.csvRows || [])) {
    const gk = String(r.character || '');
    const action = String(r.action || '');
    const raw = String(r.raw_key || '');
    if (!gk || !action || !EFFECT_ROW_PRE_KEYS.has(raw)) continue;
    fxRowPreStat.rows++;
    const txt = String(r.preconditions_json || '').trim();
    if (!txt) continue;                     // 无前提行不贡献前提（同键多行并集）
    let j = null;
    try { j = JSON.parse(txt); } catch (e) {
      fxRowPreStat.deferred.push(gk + '/' + raw + '：preconditions_json 解析失败（' + e.message + '）');
      continue;
    }
    const tuples = fxRowPreTuples(gk, raw, j);
    if (!tuples) continue;
    const key = fxRowPreKey(gk, action, r.params, r.normal_index, r.start_delay);
    const cur = fxRowPre.get(key) || [];
    const seen = new Set(cur.map((x) => x.join('|')));
    for (const t of tuples) { const k = t.join('|'); if (seen.has(k)) continue; seen.add(k); cur.push(t); }
    fxRowPre.set(key, cur);
  }
  fxRowPreStat.keys = fxRowPre.size;
  for (const v of fxRowPre.values()) fxRowPreStat.entries += v.length;
})();

// ---------- 8.6 命座差分（在状态字典 + T20 之后构建；ef 的 status 下标/T20 都依赖最终 TL_STATUSES） ----------
buildAllConstellations();
finalizeConsBlocked();

// ---------- 8.6b v0.22 / Q80+Q74 数据化：TL_STATUS_RULE_DATA（状态时长/结束条件）+ efp（效果施加前提） ----------
// 与 timeline_core.js 手写 TL_STATUS_RULES 同语义（match 用字符串 + type 表达；引擎侧 new RegExp(value)）；
// efp 元素 [0,statusIdx,activeFlag] / [1,resIdx,min] / [2,cons] / [3,resIdx,min,cons]（OR 语义，opal-fire-state）。
const editorNameByGk = new Map();
for (const [en, ch] of Object.entries(tlChars)) if (ch && ch.gk && !editorNameByGk.has(ch.gk)) editorNameByGk.set(ch.gk, en);
// v0.24 / Q101：switch_remove 全部启用后，原来“仅 removeOnSwitch”被跳过的子规则不再进 skippedFields，
// 改为在 onlySwitchEnabled 里登记（作为“曾经 deferred”对账清单），最终写进 stats.statusRules.switchRemove。
const ruleDataStat = {
  rules: 0, subs: 0, byField: {}, manual: [], coreDiff: [], missing: [], skippedFields: [],
  onlySwitchEnabled: [],
};
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const RULE_GROUPS = new Map();   // raw -> [{ fullKey, gk, en, sub }]
// v0.26 / 审计 P1-2：状态规则人工修正（在 effect_conditions 自动字段之后覆盖；null = 删除该字段）。
//   玛薇卡夜魂加持：源码 EnterBlessing(points) 是**无限**状态（nightsoul.go:99-101 无 exit timer），只由点数 ≤0.001
//   时 exitNightsoul 结束（mavuika/skill.go:85-110）。effect_conditions 的 max_frames=960 / cons_max_frames=1440 只是
//   “80/120 点按基础速率自然耗尽”的观测帧数，不是计时上限；Q 在 NS 中只 +10（不刷新计时）、E 才 +满。
//   若保留硬到期：E→Q 时把 expiry 重置为 Q+960（实测 Q@100/200/500 到期偏差 -108/-24/+275 帧）。
//   故删去 maxFrames/consMaxFrames，仅保留 endOnResourceZero → 点数耗尽结束；C1 上限 120 由 TL_NS_VALUE_RULES.maxByCons 保留。
const STATUS_RULE_SUB_OVERRIDES = {
  'mavuika\u0000nightsoul-blessing': { maxFrames: null, consMaxFrames: null },
  // v0.26 / 审计 P1-3（p2p3）：玛拉妮 E 是 EnterBlessing(60)（mualani/skill.go:53-58），无限状态、无 360 计时；
  // 只由点数 ≤1e-5（:66-81）/ E 重按 / 换人结束。删 maxFrames，保留 endOnResourceZero/removeOnSwitch/removeOnSkillRecast。
  'mualani\u0000nightsoul-blessing': { maxFrames: null },
};
for (const fullKey of statusKeys) {
  const meta = statusMeta.get(fullKey) || {};
  const st = TL_STATUSES[fullKey];
  const gk = String(meta.gk || '');
  const raw = String(meta.raw || '');
  const en = editorNameByGk.get(gk);
  if (!gk || !raw || !st || !en) continue;
  if (String(st.kind) === 'icd') continue;
  const c = (EFFECT_CONDITIONS[gk] || {})[raw];
  if (!c) continue;
  const sub = {};
  const consLevel = CONS_MAX_LEVEL[gk + '\u0000' + raw];
  if (Number(c.max_frames) > 0 && !c.follows_nightsoul) { sub.maxFrames = Number(c.max_frames) | 0; }
  if (Number(c.cons_max_frames) > 0 && consLevel) { sub.consMaxFrames = { [consLevel]: Number(c.cons_max_frames) | 0 }; }
  if (Array.isArray(c.max_frames_by_hold) && c.max_frames_by_hold.length) {
    sub.maxFramesByHold = {};
    c.max_frames_by_hold.forEach((v, i) => { if (Number(v) > 0) sub.maxFramesByHold[i] = Number(v) | 0; });
  }
  if (Array.isArray(c.cons_max_frames_by_hold) && c.cons_max_frames_by_hold.length && consLevel) {
    const m = {};
    c.cons_max_frames_by_hold.forEach((v, i) => { if (Number(v) > 0) m[i] = Number(v) | 0; });
    if (Object.keys(m).length) sub.consMaxFramesByHold = { [consLevel]: m };
  }
  if (c.follows_nightsoul) {
    sub.maxFramesFromNS = true;
    const fb = Number(c.max_frames) > 0 ? Number(c.max_frames) | 0 : (raw === 'opal-fire-state' ? 1200 : 0);
    if (fb > 0) sub.fallbackMaxFrames = fb;
    else { sub.fallbackMaxFrames = 1200; ruleDataStat.skippedFields.push(fullKey + '.fallbackMaxFrames=1200(人工)'); }
  }
  const switchForbidden = !!c.switch_forbidden;
  const switchRemoveOverride = SWITCH_REMOVE_OVERRIDE_SET.has(gk + '\u0000' + raw);
  if (c.switch_remove || switchForbidden || switchRemoveOverride) sub.removeOnSwitch = true;
  if (switchRemoveOverride && !c.switch_remove && !switchForbidden) {
    switchRemoveOverrideStat.subs++;
    switchRemoveOverrideStat.keys.push(fullKey);
  }
  const recastOverride = statusRuleBehaviorOverrideOf(gk, raw, 'removeOnSkillRecast');
  if (c.recast === 'end' || recastOverride) sub.removeOnSkillRecast = true;
  if (recastOverride && c.recast !== 'end') {
    statusRuleBehaviorOverrideStat.subs++;
    statusRuleBehaviorOverrideStat.keys.push(fullKey);
  }
  if (c.end_on_resource) {
    const resName = String(c.end_on_resource);
    const resIdx = TL_RES_IDX[resName];
    if (resIdx !== undefined && resModeled(en, resName)) sub.endOnResourceZero = resName;
    else ruleDataStat.skippedFields.push(fullKey + '.endOnResourceZero=' + resName + '（资源未建模）');
  }
  // v0.26 / 审计 P1-2：人工覆盖（见 STATUS_RULE_SUB_OVERRIDES 注释）；null 删除字段。
  {
    const subOv = STATUS_RULE_SUB_OVERRIDES[gk + '\u0000' + raw];
    if (subOv) {
      for (const k of Object.keys(subOv)) {
        if (subOv[k] === null || subOv[k] === undefined) delete sub[k];
        else sub[k] = subOv[k];
      }
    }
  }
  if (switchForbidden) sub.switchForbidden = true;
  if (!Object.keys(sub).length) continue;
  // v0.24 / Q101（取代 v0.23 第②条）：v3.5 起 effect_conditions 给大量状态补的 `switch_remove`
  // （换人移除修正）**全部启用** —— 仅 removeOnSwitch 的规则同样进入 TL_STATUS_RULE_DATA。
  // `switchForbidden` 在 v0.25 / Q102 起参与运行时换人判定（持续腾空禁换人；removeOnSwitch 保留作异常兜底）。机制修正优先，旧“v0.22 黄金基线”不再约束。
  // 这里只登记“曾经在 v0.23 deferred 的仅 switch_remove 子规则”（新增后仍照常补 category/displayName/src）。
  {
    const behaviorFields = Object.keys(sub).filter((k) => k !== 'removeOnSwitch');
    if (!behaviorFields.length) {
      // v0.26 审计补登（SWITCH_REMOVE_OVERRIDES）单独计数，不改“原 v0.23 deferred”对账清单
      if (switchRemoveOverride) switchRemoveOverrideStat.onlySubs++;
      else ruleDataStat.onlySwitchEnabled.push(fullKey);
    }
  }
  sub.category = st.cat;
  sub.displayName = st.n;
  sub.src = String(c.source || '');
  if (!RULE_GROUPS.has(raw)) RULE_GROUPS.set(raw, []);
  RULE_GROUPS.get(raw).push({ fullKey, gk, en, sub });
}
// 人工补充：effect_conditions 未覆盖、但 core 手写规则有源码证据的（任务 C1 允许保留人工值）
const MANUAL_STATUS_RULES = [
  { raw: 'rushingice', gk: 'aloy', en: '埃洛伊',
    sub: { maxFrames: 600, category: 'E', displayName: '冰驰', src: 'aloy/skill.go:29-30、150-158（AddStatus 600=10s）、193-209（换人只清线圈）' } },
];
for (const m of MANUAL_STATUS_RULES) {
  const hit = statusKeys.find((k) => String((statusMeta.get(k) || {}).raw) === m.raw && String((statusMeta.get(k) || {}).gk) === m.gk);
  if (!hit) { ruleDataStat.missing.push(m.gk + '::' + m.raw); continue; }
  const st = TL_STATUSES[hit];
  const sub = Object.assign({}, m.sub, { category: st.cat, displayName: st.n, manual: true });
  if (!RULE_GROUPS.has(m.raw)) RULE_GROUPS.set(m.raw, []);
  RULE_GROUPS.get(m.raw).push({ fullKey: hit, gk: m.gk, en: m.en, sub });
  ruleDataStat.manual.push(hit);
}
// 同一 raw 状态键可能同时被自动规则（effect_conditions）与人工规则（MANUAL_STATUS_RULES）命中：
// byChar 以角色名为键，重复角色名会让后写者覆盖前写者，导致 stats.statusRules.subs 与产物条目数不一致
// （v3.6 数据下实测 1 处）。去重口径：同一 (raw, 角色) 只保留一条，优先 manual=true（人工核对），否则保留先出现者。
ruleDataStat.dedup = 0;
ruleDataStat.dedupDetails = [];
for (const [raw, list] of RULE_GROUPS) {
  if (list.length < 2) continue;
  const byEn = new Map();
  for (const it of list) {
    if (!byEn.has(it.en)) { byEn.set(it.en, it); continue; }
    ruleDataStat.dedup++;
    if (ruleDataStat.dedupDetails.length < 8) ruleDataStat.dedupDetails.push(raw + '::' + it.en);
    const prev = byEn.get(it.en);
    if (it.sub && it.sub.manual && !(prev.sub && prev.sub.manual)) byEn.set(it.en, it);
  }
  if (byEn.size !== list.length) RULE_GROUPS.set(raw, [...byEn.values()]);
}
if (ruleDataStat.dedup) {
  console.warn('⚠ 状态规则数据化：同一 (raw,角色) 的重复规则去重 ' + ruleDataStat.dedup + ' 条（byChar 键冲突；优先人工规则）：' +
    ruleDataStat.dedupDetails.join('、'));
}
const TL_STATUS_RULE_DATA = [];
for (const [raw, list] of [...RULE_GROUPS.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
  if (list.length === 1) {
    const it = list[0];
    const rule = { id: 'rule-' + raw, match: { type: 'regex', value: '^' + escRe(it.fullKey) + '$' } };
    Object.assign(rule, it.sub);
    TL_STATUS_RULE_DATA.push(rule);
    ruleDataStat.subs++;
  } else {
    const rule = { id: 'rule-' + raw, match: { type: 'regex', value: '(^|::)' + escRe(raw) + '$' }, byChar: {} };
    for (const it of list.slice().sort((a, b) => (a.en < b.en ? -1 : a.en > b.en ? 1 : 0))) rule.byChar[it.en] = it.sub;
    TL_STATUS_RULE_DATA.push(rule);
    ruleDataStat.subs += list.length;
  }
}
ruleDataStat.rules = TL_STATUS_RULE_DATA.length;
for (const r of TL_STATUS_RULE_DATA) {
  const subs = r.byChar ? Object.values(r.byChar) : [r];
  for (const s of subs) for (const k of Object.keys(s)) ruleDataStat.byField[k] = (ruleDataStat.byField[k] || 0) + 1;
}
// 与 core 手写 TL_STATUS_RULES 的基线逐条对账（基线 = v0.21 的 16 组手写值；数据化后只剩有意差异）
const CORE_STATUS_RULES_BASELINE = [
  { raw: 'nightsoul-blessing', key: '茜特菈莉', maxFrames: 1200, removeOnSwitch: false, removeOnSkillRecast: false },
  // v0.26 / 审计 P1-2：玛薇卡 NS 是无限状态（EnterBlessing），960/1440 不是计时上限 → 基线改为仅 endOnResourceZero
  { raw: 'nightsoul-blessing', key: '玛薇卡', endOnResourceZero: 'nightsoul', removeOnSwitch: false },
  // v0.26 / 审计 P1-3（p2p3）：玛拉妮 EnterBlessing(60) 无计时 → 基线去 maxFrames；endOnResourceZero 仍为有意新增差异
  { raw: 'nightsoul-blessing', key: '玛拉妮', removeOnSwitch: true, removeOnSkillRecast: true },
  { raw: 'nightsoul-blessing', key: '伊安珊', maxFrames: 960, removeOnSwitch: false },
  { raw: 'nightsoul-blessing', key: '瓦雷莎', maxFrames: 900, removeOnSwitch: false },
  { raw: 'nightsoul-blessing', key: '恰斯卡', maxFrames: 600, removeOnSwitch: true, removeOnSkillRecast: true },
  { raw: 'nightsoul-blessing', key: '伊法', maxFrames: 600, removeOnSwitch: true, removeOnSkillRecast: true },
  { raw: 'nightsoul-blessing', key: '希诺宁', maxFrames: 540, consMaxFrames: { 1: 783 }, removeOnSwitch: true, removeOnSkillRecast: true },
  { raw: 'nightsoul-blessing', key: '基尼奇', maxFrames: 610, removeOnSwitch: true },
  { raw: 'nightsoul-blessing', key: '旅行者（火）', maxFrames: 720, removeOnSwitch: false },
  { raw: 'rushingice', maxFrames: 600, removeOnSwitch: false },
  { raw: 'sigewinne-skill', maxFramesByHold: { 0: 463, 1: 494, 2: 518 }, consMaxFramesByHold: { 1: { 0: 784, 1: 815, 2: 839 } }, removeOnSwitch: false },
  { raw: 'travelerpyro-e', maxFramesFromNS: true, fallbackMaxFrames: 720, removeOnSwitch: false },
  { raw: 'opal-fire-state', maxFramesFromNS: true, fallbackMaxFrames: 1200, removeOnSwitch: false },
  { raw: 'sethos-a4', maxFrames: 300, removeOnSwitch: false },
  { raw: 'Radiant Psalter (Shield)', maxFrames: 720, consMaxFrames: { 4: 900 }, removeOnSwitch: false },
];
function normRuleSub(s) {
  return {
    maxFrames: s.maxFrames || 0,
    consMaxFrames: s.consMaxFrames || {},
    maxFramesByHold: s.maxFramesByHold || {},
    consMaxFramesByHold: s.consMaxFramesByHold || {},
    maxFramesFromNS: !!s.maxFramesFromNS,
    fallbackMaxFrames: s.maxFramesFromNS ? (s.fallbackMaxFrames || 0) : 0,
    removeOnSwitch: !!s.removeOnSwitch,
    removeOnSkillRecast: !!s.removeOnSkillRecast,
    endOnResourceZero: s.endOnResourceZero || '',
  };
}
const ruleDataByKey = new Map();
for (const r of TL_STATUS_RULE_DATA) {
  const raw = String(r.id).replace(/^rule-/, '');
  if (!r.byChar) {
    const fullKey = statusKeys.find((k) => new RegExp(r.match.value).test(k));
    const meta = fullKey ? (statusMeta.get(fullKey) || {}) : {};
    ruleDataByKey.set(raw + '|' + String(meta.gk || ''), normRuleSub(r));
    ruleDataByKey.set(raw + '|' + String(editorNameByGk.get(String(meta.gk || '')) || ''), normRuleSub(r));
  } else {
    for (const [en, s] of Object.entries(r.byChar)) ruleDataByKey.set(raw + '|' + en, normRuleSub(s));
  }
}
for (const b of CORE_STATUS_RULES_BASELINE) {
  let got = null;
  if (b.key) got = ruleDataByKey.get(b.raw + '|' + b.key) || null;
  if (!got) {
    for (const [k, v] of ruleDataByKey) if (k.startsWith(b.raw + '|')) { got = v; break; }
  }
  const genKey = b.raw + (b.key ? '|' + b.key : '');
  if (!got) { ruleDataStat.coreDiff.push({ key: genKey, note: '数据化规则缺失（需要人工补）', baseline: normRuleSub(b) }); continue; }
  const want = normRuleSub(b);
  const diffs = {};
  for (const f of Object.keys(want)) {
    if (JSON.stringify(want[f]) !== JSON.stringify(got[f])) diffs[f] = { core: want[f], data: got[f] };
  }
  if (Object.keys(diffs).length) ruleDataStat.coreDiff.push({ key: genKey, diffs });
}
if (ruleDataStat.coreDiff.length) {
  console.log('状态规则数据化 vs core 基线差异（' + ruleDataStat.coreDiff.length + ' 条，均为有意新增/修正）：');
  for (const d of ruleDataStat.coreDiff.slice(0, 30)) console.log('  · ' + d.key + '：' + JSON.stringify(d.diffs || d.note));
}
// v0.24 / Q101：换人移除修正（v3.5 switch_remove）启用对账。
// rules/subs = 含 removeOnSwitch 的规则数 / 子规则数；onlySubs/onlyKeys = 仅 removeOnSwitch 的子规则
// （v0.23 曾 deferred，v0.24 起全部启用）；previouslyDeferred = 启用前会进 skippedFields 的条数。
const switchRemoveStat = { rules: 0, subs: 0, onlySubs: 0, onlyKeys: [], previouslyDeferred: ruleDataStat.onlySwitchEnabled.length + switchRemoveOverrideStat.onlySubs };
const fullKeyByRawEn = new Map();
const fullKeyByRaw = new Map();
for (const k of statusKeys) {
  const m = statusMeta.get(k) || {};
  const en = editorNameByGk.get(String(m.gk || ''));
  if (!m.raw) continue;
  if (!fullKeyByRaw.has(String(m.raw))) fullKeyByRaw.set(String(m.raw), k);
  if (en) fullKeyByRawEn.set(String(m.raw) + '\u0000' + en, k);
}
{
  // “其它行为字段”：出现任意一个就不再是“仅 switch_remove”子规则（id/match/category/displayName/src 是元信息）。
  const BEHAVIOR_FIELDS = ['maxFrames', 'consMaxFrames', 'maxFramesByHold', 'consMaxFramesByHold', 'maxFramesFromNS',
    'fallbackMaxFrames', 'removeOnSkillRecast', 'endOnResourceZero', 'switchForbidden'];
  for (const r of TL_STATUS_RULE_DATA) {
    const raw = String(r.id).replace(/^rule-/, '');
    const list = r.byChar ? Object.entries(r.byChar).map(([en, s]) => ({ en, s })) : [{ en: '', s: r }];
    let ruleHasSwitch = false;
    for (const { en, s } of list) {
      if (!s || !s.removeOnSwitch) continue;
      ruleHasSwitch = true;
      switchRemoveStat.subs++;
      const hasOtherBehavior = BEHAVIOR_FIELDS.some((f) => s[f] !== undefined && s[f] !== false);
      if (!hasOtherBehavior) {
        switchRemoveStat.onlySubs++;
        const fullKey = fullKeyByRawEn.get(raw + '\u0000' + en) || (en === '' ? fullKeyByRaw.get(raw) : undefined);
        if (fullKey) switchRemoveStat.onlyKeys.push(fullKey);
      }
    }
    if (ruleHasSwitch) switchRemoveStat.rules++;
  }
  switchRemoveStat.onlyKeys.sort();
  if (switchRemoveStat.onlySubs !== switchRemoveStat.previouslyDeferred ||
    switchRemoveStat.onlyKeys.length !== switchRemoveStat.onlySubs) {
    console.warn('⚠ 状态规则数据化：仅 switch_remove 子规则对账不一致（启用 ' + switchRemoveStat.onlySubs +
      ' / 曾 deferred ' + switchRemoveStat.previouslyDeferred + ' / 键 ' + switchRemoveStat.onlyKeys.length + '）');
  }
}
console.log('状态规则数据化（v0.24 / Q101）：' + ruleDataStat.rules + ' 规则 / ' + ruleDataStat.subs + ' 子规则；' +
  '换人移除修正（v3.5 switch_remove）启用 ' + switchRemoveStat.rules + ' 规则 / ' + switchRemoveStat.subs + ' 子规则' +
  '（其中仅 removeOnSwitch ' + switchRemoveStat.onlySubs + ' 条 = 原 v0.23 deferred，现已全部启用）；' +
  'skippedFields 剩 ' + ruleDataStat.skippedFields.length + ' 条（资源未建模/人工兜底）');
console.log('v0.26 触发条件审计（A 类）：变体 sc 覆写 ' + scOverrideStat.count + ' 个变体（' + scOverrideStat.keys.join(', ') + '）；' +
  'removeOnSwitch 补登 ' + switchRemoveOverrideStat.subs + ' 子规则（仅 removeOnSwitch ' + switchRemoveOverrideStat.onlySubs + '；' + switchRemoveOverrideStat.keys.join(', ') + '）；' +
  'efp 行补登 ' + efpRowOverrideStat.rows + ' 行（yaoyao Q 月桂 2/3/4 → 需 yaoyaoburst 激活）；' +
  '状态行为补登 ' + statusRuleBehaviorOverrideStat.subs + ' 条（' + statusRuleBehaviorOverrideStat.keys.join(', ') + ' → removeOnSkillRecast）');
// ---------- 8.6c v0.25 / 规格 §8：end_with_status 白名单 → TL_STATUS_END_ACTION + refreshOnSkillRecast 统计登记 ----------
// 数据依据：effect_conditions.json 的 end_conditions[]（当前 35 行 reason='end_with_status'：target_key 有值 28 行 / null 7 行）。
// 只做白名单 3 条（源码证据见各条 note；当前数据对这三条都只按 duration 到期 / removeOnSwitch，未表达“按动作族结束”）：
//  · 迪希雅 dehya-burst ← jump（dehya/jump.go:26）：Q 中跳跃取消 Q 状态；jumpKickWindow/kick 激活时按源码守卫不移除（unless）。
//  · 阿蕾奇诺 directive ← burst,charge（arlecchino/skill.go:164 absorbDirectives）：Q/重击吸收「万相化灰」后 30s 标记提前结束。
//  · 雷泽 razor-sigil ← burst（razor/burst.go:73 clearSigil +7f）：Q 起手清雷之印并转能量。
// 不接：7 条 event 行（target_key=null / 触发日志事件，引擎无对应事件模型）；
//  3 条 guard_other/curated 跨状态行（dehya-jump-kick-window / lyney-q-mark / wanderer-a4）：数据 target_key 取的是守卫状态
//  而不是 DeleteStatus 的参数（dehya/jump.go:13 删 jumpKickWindowKey、lyney/burst.go:96 删 burstMarkKey="lyney-q-mark"、
//  wanderer/skill.go:101 删 a4Key）→ 按 target_key 落地会误删 burst / 标记，故排除并记入 excludedCrossTarget。
//  其余 self_guard 行多数已被数据 effects / 到期 / 刷新覆盖或需计数/命中时机（如提纳里/赛索斯按第 3/4 次瞄准、可莉在 snapshot 删），
//  未进白名单（notWhitelisted 计数）。
// 行结构：{ c:'编辑器角色名', target:'<TL 状态键>', acts:['jump'…], src:'file:line', unless?:['<TL 状态键>'…] }
//  · acts 默认取数据 owner_abilities（去重排序）；白名单可显式收窄（必须是 owner_abilities 的子集；雷泽只取 burst）。
//  · unless = 这些状态任一激活时不移除（源码守卫；迪希雅 jump.go:11-28）。
const STATUS_END_ACTION_WHITELIST = [
  { gk: 'dehya', raw: 'dehya-burst', target: 'dehya-burst',
    unless: ['dehya-jump-kick-window', 'dehya-burst-kick'],
    note: 'dehya/jump.go:11-28：burst 激活时 jump 的 else 分支 DeleteStatus(burstKey)；' +
      'burst+jumpKickWindow 时跳变 burstKick（不删 burst）、kick 激活时跳被拒（不删 burst）→ unless 两键。' },
  { gk: 'arlecchino', raw: 'directive', target: 'directive',
    note: 'arlecchino/skill.go:143-164 absorbDirectives：burst.go:41（+22f；cq=111）与 charge.go:38（12-windup 帧；cq=37）吸收并删 directive；' +
      '动作起手即删为近似（早 ≤22f；两动作必达 absorb 帧，不会中途取消）。' },
  { gk: 'razor', raw: 'razor-sigil', target: 'razor-sigil', acts: ['burst'],
    note: 'razor/burst.go:73：Q 起手 +7f clearSigil 删印并转能量（cq=32 必达）；数据 owner_abilities 含 skill（hold E 也清印，skill.go:172），' +
      '但 TL 动作族 skill 不区分 tap（skill.go:32 addSigil 加印）→ acts 只取 burst（owner_abilities 子集）。' },
  // ---- v0.27 / §8 扩展（task-24）：22 条 notWhitelisted 里逐条读源码确认「动作族消费/覆盖状态」的 17 行（13 键）。 ----
  // 判定口径：源码里该状态在动作起手/命中/快照时被 DeleteStatus 或被同一动作重挂覆盖；引擎统一在动作起手帧移除（reason='action'），
  //   命中/快照/替换语义的条目在 note 里注明“起手近似（早 ≤命中帧）”。按计数（第 N 次/层）或由计时任务结束的不接（留在 notWhitelisted）。
  { gk: 'chasca', raw: 'chasca-plunge-available', target: 'chasca-plunge-available',
    note: 'chasca/plunge.go:31-36：LowPlungeAttack 先检 StatusIsActive(plungeAvailableKey)，随即可用即 DeleteStatus → 低空下落起手消费（精确）。' },
  { gk: 'ifa', raw: 'ifa-plunge-available', target: 'ifa-plunge-available',
    note: 'ifa/plunge.go:32-37：LowPlungeAttack 起手 DeleteStatus(plungeAvailableKey) → 低空下落起手消费（精确；与 skill.go:130/159 的 exitNightsoul 删除互补）。' },
  { gk: 'wanderer', raw: 'wanderer-plunge-available', target: 'wanderer-plunge-available',
    note: 'wanderer/plunge.go:31-39：LowPlungeAttack 起手 DeleteStatus(plungeAvailableKey) → 低空下落起手消费（精确）。' },
  { gk: 'iansan', raw: 'fast-skill', target: 'fast-skill',
    note: 'iansan/attack.go:41-45（Attack 中 fastSkill 激活 → ChargeAttack）+ charge.go:39-42（ChargeAttack 起手 DeleteStatus(fast-skill) → chargedSwift）；' +
      '即普攻/重击起手消费「电掣雷驰」快速重击标记（精确）。' },
  { gk: 'varesa', raw: 'apex-drive', target: 'apex-drive',
    note: 'varesa/skill.go:88-93：E 命中后若 apex-drive 激活则 DeleteStatus(apexState)（apex 由下落命中 plunge.go:368 施加、C4/爆裂另有删除）→ E 起手近似（源码在 E 的命中/结算后段删除）。' },
  { gk: 'varesa', raw: 'follow-up', target: 'follow-up',
    note: 'varesa/attack.go:65-68（follow-up 激活时普攻转 ChargeAttack）+ charge.go:74-78、115-119（重击起手 DeleteStatus(skillStatus)）→ 普攻/重击起手消费（精确）。' },
  { gk: 'klee', raw: 'a1-spark', target: 'a1-spark',
    note: 'klee/charge.go:59-65：重击快照任务里若 a1-spark 激活 → 增伤并 DeleteStatus（chargeSnapshot 帧消费）→ 重击起手近似（早 ≤快照帧；状态本身在快照前只影响显示）。' },
  { gk: 'jahoda', raw: 'jahoda-shadow-pursuit', target: 'jahoda-shadow-pursuit',
    note: 'jahoda/skill.go:58-67（pursuit 激活时 E 重按立即 drainFlask）+ :229-236（drainFlask → cancelPursuit）+ :292-298（SetCD + DeleteStatus(shadowPursuitKey)）→ E 重按起手结束追猎（精确）。' },
  { gk: 'lyney', raw: 'lyney-q', target: 'lyney-q', acts: ['skill'],
    note: 'lyney/skill.go:98-99（skillBurst → explosiveFirework）+ burst.go:83-87（DeleteStatus(burstKey)）：Q 期间按 E 提前结束 Q；' +
      'Q 自然到期由数据 dur 表达（burst.go:41 QueueCharTask(explosiveFirework, burstDuration)）→ 只收 skill（owner_abilities 子集；burst 不出现在 acts）。' },
  { gk: 'charlotte', raw: 'charlotte-e', target: 'charlotte-e',
    note: 'charlotte/skill.go:157-177 / 179-199：新 E 命中时先 DeleteStatus(旧 press/hold 标记) 再 AddStatus(新标记) → 标记覆盖；起手近似（早 ≤命中帧；同一动作随后重挂）。' },
  { gk: 'charlotte', raw: 'charlotte-hold-e', target: 'charlotte-hold-e',
    note: 'charlotte/skill.go:167-172 / 189-194：同一命中回调同时删 press/hold 两种标记后按 tap/hold 重挂 → 标记覆盖；起手近似（早 ≤命中帧）。' },
  { gk: 'alyosha', raw: 'alyosha-hunters-mark', target: 'alyosha-hunters-mark',
    note: 'alyosha/skill.go:161-189（triggerSkillMarkCB）：普攻/战技/爆发命中带「弋猎」目标的回调里 DeleteStatus(skillMarkKey) → 叠层/回能，6f 后按 canApply 重挂 → 起手近似（早 ≤命中+6f 帧）。' },
  { gk: 'tartaglia', raw: 'riptide', target: 'riptide',
    note: 'tartaglia/riptide.go:224-236（rtBlastCallback：近战 Q 命中爆裂清断流）+ burst.go:60-70（近战/远程分支）：近战 Q 命中清断流；远程 Q 命中 ef@70 重挂 riptide → Q 起手近似（早 ≤命中帧；远程由 ef 重挂）。' },
  { gk: 'kinich', raw: 'ajaw', target: 'ajaw',
    note: 'kinich/burst.go:34-36（Q 起手 AddStatus(burstKey) 刷新）+ :70-82（旧激光按 ajawSrc 停发；DeleteStatus 实际在第 8 次激光 step==7）→ Q 重按等价刷新（起手删旧 + 同变体 ef@0 重挂）；第 8 次激光的命中数到期未建模。' },
];
const statusEndActionStat = {
  raw: 0, eventSkipped: 0, mapped: 0, unmapped: 0, emitted: 0, notWhitelisted: 0,
  // v0.27：同键多源行（charlotte press/hold 各 2 行、varesa follow-up 2 行）去重后只落 1 行 → 单独计数，保持对账恒等式。
  deduped: 0,
  byChar: {}, whitelist: [], excludedCrossTarget: [], unmappedKeys: [], whitelistUnmatched: [], manualOverrides: [],
};
const TL_STATUS_END_ACTION = (() => {
  const wl = new Map();   // `${gk}|${raw}|${target}` -> { w, key, hit }
  for (const w of STATUS_END_ACTION_WHITELIST) {
    const target = String(w.target || w.raw);
    const key = w.gk + '|' + w.raw + '|' + target;
    if (wl.has(key)) console.warn('⚠ statusEndAction 白名单重复键：' + key);
    wl.set(key, { w, key, hit: 0 });
  }
  const rows = [];
  const seen = new Set();
  for (const [gk, statuses] of Object.entries(EFFECT_CONDITIONS)) {
    for (const [raw, c] of Object.entries(statuses || {})) {
      for (const ec of ((c && c.end_conditions) || [])) {
        if (!ec || ec.reason !== 'end_with_status') continue;
        statusEndActionStat.raw++;
        const tk = (ec.target_key === null || ec.target_key === undefined) ? '' : String(ec.target_key);
        if (!tk || ec.trigger_event || ec.target_basis === 'event') { statusEndActionStat.eventSkipped++; continue; }
        const si = existingStatusIdx(gk, tk);
        const fullKey = si >= 0 ? String(statusKeys[si] || '') : '';
        const en = editorNameByGk.get(gk) || '';
        if (!fullKey || !en) {
          statusEndActionStat.unmapped++;
          statusEndActionStat.unmappedKeys.push(gk + '|' + raw + '->' + tk + (fullKey ? '(无编辑器名)' : ''));
          continue;
        }
        statusEndActionStat.mapped++;
        const key = gk + '|' + raw + '|' + tk;
        const ent = wl.get(key);
        if (!ent) {
          // 跨状态行（guard_other / curated：target_key 不是 DeleteStatus 参数）单独登记排除；其余记为未列入白名单。
          if (String(ec.target_basis || '') !== 'self_guard' || tk !== raw) statusEndActionStat.excludedCrossTarget.push(key);
          else statusEndActionStat.notWhitelisted++;
          continue;
        }
        ent.hit++;
        if (seen.has(key)) { statusEndActionStat.deduped++; continue; }
        seen.add(key);
        const ownerAb = [...new Set((Array.isArray(ec.owner_abilities) ? ec.owner_abilities : []).map(String).filter(Boolean))].sort();
        const acts = ent.w.acts ? [...new Set(ent.w.acts.map(String).filter(Boolean))].sort() : ownerAb;
        const badActs = acts.filter((a) => ownerAb.indexOf(a) < 0);
        if (badActs.length) {
          console.warn('⚠ statusEndAction 白名单 ' + key + '：acts 不在数据 owner_abilities 内：' + badActs.join(',') +
            '（owner_abilities=' + ownerAb.join(',') + '）');
        }
        const row = { c: en, target: fullKey, acts, src: String(ec.source || ((ec.file || '') ? ec.file + ':' + ec.line : '')) };
        if (Array.isArray(ent.w.unless) && ent.w.unless.length) row.unless = [...new Set(ent.w.unless.map(String))].sort();
        rows.push(row);
      }
    }
  }
  for (const ent of wl.values()) if (!ent.hit) statusEndActionStat.whitelistUnmatched.push(ent.key);
  // v0.26 触发条件审计：人工补充行（不走 whitelist 对账；不进 emitted 计数）
  for (const o of STATUS_END_ACTION_OVERRIDES) {
    rows.push({ c: o.c, target: o.target, acts: [...o.acts], src: o.src });
    statusEndActionOverrideStat.rows++;
    statusEndActionStat.manualOverrides.push(o.c + ':' + o.target);
  }
  rows.sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0));
  const byChar = {};
  for (const r of rows) byChar[r.c] = (byChar[r.c] || 0) + 1;
  // emitted 只计白名单/数据行（人工补充行单独计数，不参与原对账等式）
  statusEndActionStat.emitted = rows.length - statusEndActionOverrideStat.rows;
  statusEndActionStat.byChar = byChar;
  statusEndActionStat.whitelist = [...wl.keys()].sort();
  statusEndActionStat.excludedCrossTarget.sort();
  statusEndActionStat.unmappedKeys.sort();
  statusEndActionStat.whitelistUnmatched.sort();
  if (statusEndActionStat.whitelistUnmatched.length) {
    console.warn('⚠ statusEndAction 白名单未命中数据行（gk|raw|target 写错或数据已变）：' + statusEndActionStat.whitelistUnmatched.join('、'));
  }
  if (statusEndActionStat.emitted + statusEndActionStat.deduped + statusEndActionStat.excludedCrossTarget.length + statusEndActionStat.notWhitelisted !==
    statusEndActionStat.mapped) {
    console.warn('⚠ statusEndAction 对账不一致：emitted ' + statusEndActionStat.emitted + ' + deduped ' + statusEndActionStat.deduped + ' + excludedCrossTarget ' +
      statusEndActionStat.excludedCrossTarget.length + ' + notWhitelisted ' + statusEndActionStat.notWhitelisted +
      ' != mapped ' + statusEndActionStat.mapped);
  }
  return rows;
})();
// v0.25 / §8：refreshOnSkillRecast 登记（**只统计、不改行为**）。
// effect_conditions 用 recast 字段表达：'refresh' 3 条（aetherpyro/citlali/luminepyro 的 nightsoul-blessing）已由数据
// effects 的 StatusAdd 刷新语义表达（重按 E 的变体自带同一 NS 状态 → T18 刷新=旧段截断+新段），不生成 removeOnSkillRecast；
// 'end' 4 条（恰斯卡/伊法/玛拉妮/希诺宁）已由 gen 写 removeOnSkillRecast。两项都只登记供 check 对账。
const recastStat = {
  refreshRaw: 0, refreshRawKeys: [], refreshKeys: [], refreshByChar: {},
  endRaw: 0, endRawKeys: [], endKeys: [], endByChar: {},
};
for (const [gk, statuses] of Object.entries(EFFECT_CONDITIONS)) {
  for (const [raw, c] of Object.entries(statuses || {})) {
    const rc = c && c.recast;
    if (rc !== 'refresh' && rc !== 'end') continue;
    const rawKey = gk + '::' + raw;
    const si = existingStatusIdx(gk, raw);
    const fullKey = si >= 0 ? String(statusKeys[si] || '') : '';
    const en = editorNameByGk.get(gk) || '';
    if (rc === 'refresh') {
      recastStat.refreshRaw++;
      recastStat.refreshRawKeys.push(rawKey);
      if (fullKey && en && recastStat.refreshKeys.indexOf(fullKey) < 0) {
        recastStat.refreshKeys.push(fullKey);
        recastStat.refreshByChar[en] = (recastStat.refreshByChar[en] || 0) + 1;
      }
    } else {
      recastStat.endRaw++;
      recastStat.endRawKeys.push(rawKey);
      if (fullKey && en && recastStat.endKeys.indexOf(fullKey) < 0) {
        recastStat.endKeys.push(fullKey);
        recastStat.endByChar[en] = (recastStat.endByChar[en] || 0) + 1;
      }
    }
  }
}
recastStat.refreshKeys.sort();
recastStat.refreshRawKeys.sort();
recastStat.endKeys.sort();
recastStat.endRawKeys.sort();
console.log('end_with_status 白名单（v0.25 / §8）：raw ' + statusEndActionStat.raw + ' / mapped ' + statusEndActionStat.mapped +
  ' / emitted ' + statusEndActionStat.emitted + ' / deduped ' + statusEndActionStat.deduped + ' / eventSkipped ' + statusEndActionStat.eventSkipped +
  ' / unmapped ' + statusEndActionStat.unmapped + ' / excludedCrossTarget ' + statusEndActionStat.excludedCrossTarget.length +
  ' / notWhitelisted ' + statusEndActionStat.notWhitelisted + '；TL_STATUS_END_ACTION = ' +
  (TL_STATUS_END_ACTION.map((r) => r.c + ':' + r.target + '←' + r.acts.join('/') + (r.unless ? '（unless ' + r.unless.join('/') + '）' : '')).join('、') || '空') +
  '；v0.26 审计人工补充 ' + statusEndActionOverrideStat.rows + ' 行（杜林 durin-essential-transformation ← attack）');
console.log('refreshOnSkillRecast 登记（v0.25 / §8）：recast=refresh raw ' + recastStat.refreshRaw + ' / mapped ' + recastStat.refreshKeys.length +
  ' → ' + recastStat.refreshKeys.join('、') + '（数据 StatusAdd 刷新表达，不生成 removeOnSkillRecast）；recast=end raw ' +
  recastStat.endRaw + ' / mapped ' + recastStat.endKeys.length + ' → ' + recastStat.endKeys.join('、') + '（已生成 removeOnSkillRecast）');
function efpPreFor(gk, raw) {
  if (EFP_BLOCKED.has(raw)) return null;
  const c = (EFFECT_CONDITIONS[gk] || {})[raw];
  if (!c || !Array.isArray(c.apply_preconditions) || !c.apply_preconditions.length) return null;
  const own = existingStatusIdx(gk, raw);
  const out = [];
  for (const p of c.apply_preconditions) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'status' && p.active === true) {
      const si = existingStatusIdx(gk, String(p.key || ''));
      if (si < 0) { efpStat.deferred.push(gk + '/' + raw + '：前提状态 ' + p.key + ' 不在状态表'); continue; }
      if (si === own) { efpStat.deferred.push(gk + '/' + raw + '：前提状态与自身同键（启发式噪声，跳过）'); continue; }
      out.push([0, si, 1]);
    } else if (p.type === 'resource') {
      if (raw === 'opal-fire-state') {
        const ri = TL_RES_IDX[String(p.name || '')];
        const min = Number(p.value);
        if (ri !== undefined && min > 0) out.push([3, ri, min, 6]);   // 资源≥min 或 命座≥cons
        else efpStat.deferred.push(gk + '/' + raw + '：资源前提无法表达（' + p.name + '）');
      } else {
        efpStat.deferred.push(gk + '/' + raw + '：资源前提 ' + p.name + '（无法用 AND 前提表达，跳过）');
      }
    } else if (p.type === 'constellation') {
      efpStat.deferred.push(gk + '/' + raw + '：命座前提 OR 条件（跳过）');
    }
  }
  const uniq = [];
  const seen = new Set();
  for (const x of out) { const k = x.join('|'); if (seen.has(k)) continue; seen.add(k); uniq.push(x); }
  return uniq.length ? uniq : null;
}
function efpForEffects(gk, efList, action, ni, params) {
  if (!Array.isArray(efList) || !efList.length) return null;
  const arr = [];
  let any = false;
  for (const e of efList) {
    const meta = statusMeta.get(statusKeys[(Number(e && e[0]) | 0)]);
    const raw = meta && meta.raw ? String(meta.raw) : '';
    const rowStart = Number(e && e[1]) | 0;
    const rowLevel = raw ? EFFECT_ROW_PRE_KEYS.has(raw) : false;
    // 白名单键：行级表为准（行级没有前提 = 不门控，不回退 key 级，避免 charge/plunge artifact 行被误门控）；
    // 其余键：沿用 key 级 efpPreFor（opal-fire-state 等）。
    let pre = rowLevel
      ? (fxRowPre.get(fxRowPreKey(gk, action, params, ni, rowStart)) || null)
      : (raw ? efpPreFor(gk, raw) : null);
    // v0.26 触发条件审计：行级 efp 补登（如瑶瑶 Q 的月桂行需 yaoyaoburst 激活；见文件头 EFP_ROW_OVERRIDES）
    const rowOvr = raw ? efpRowOverrideOf(gk, action, raw, rowStart) : null;
    if (rowOvr) {
      pre = rowOvr.map((p) => (Number(p[0]) === 0 ? [0, ensureStatusKey(gk, String(p[1])), Number(p[2]) !== 0 ? 1 : 0] : p.slice()));
      efpRowOverrideStat.rows++;
    }
    const only = raw ? EFP_ACTION_ONLY[raw] : null;
    if (pre && only && !only.has(String(action || ''))) pre = null;
    if (pre) any = true;
    arr.push(pre);
  }
  return any ? arr : null;
}
// C0：给带前提的效果挂 efp（T20 之后、late 标记之前；conditional late 的 efp 在 8.7 里追加合并）
for (const a of tlActions) {
  const ch = tlChars[a.c];
  if (!ch || !Array.isArray(a.ef)) continue;
  const arr = efpForEffects(ch.gk, a.ef, a.a, a.ni, a.p);
  if (!arr) continue;
  a.efp = arr;
  efpStat.variants++;
  for (let j = 0; j < arr.length; j++) {
    if (!arr[j]) continue;
    efpStat.entries++;
    const raw = String((statusMeta.get(statusKeys[a.ef[j][0]]) || {}).raw || '');
    efpStat.keys.add(ch.gk + '::' + raw);
    if (EFFECT_ROW_PRE_KEYS.has(raw)) {
      fxRowPreStat.gatedRows++;
      fxRowPreStat.gatedByAction[a.a] = (fxRowPreStat.gatedByAction[a.a] || 0) + 1;
    }
  }
}
// 命座差分 effects 整表替换时的 efp（由 buildAllConstellations 内联生成；这里只汇总已写入的 field:'efp'）
for (const levels of Object.values(tlCons)) {
  for (const arr of Object.values(levels || {})) {
    for (const en of (Array.isArray(arr) ? arr : [])) {
      for (const ch of (en.ch || [])) {
        if (ch.field !== 'efp' || !Array.isArray(ch.to)) continue;
        efpStat.consVariants++;
        for (const x of ch.to) if (x) efpStat.consEntries++;
      }
    }
  }
}

// ---------- 8.7 v0.20 / Q74 + v0.22：延迟效果（ef 第 7 元素 late=1）标记 + 名单/自动规则对账 ----------
// 标记来源（v0.22 起三级）：1) 人工名单 override；2) effect_owners.csv 自动规则（relation=world 且 delayed>al 且
// kind!=icd 的行级 starts，含此前因「其他/offAxis」被 world-skip 的行：offAxis 只影响轴显示、引擎照常施加）；
// 3) relation=conditional 且前置状态能在 efp 里表达 → late=1 + efp 前提。命座差分整表替换仍只按人工名单。
const lateStat = {
  allowEntries: LATE_ALLOW.map.size,
  allowRows: 0,
  c0Rows: 0, c0Keys: new Set(), c0Chars: new Set(), c0Variants: new Set(),
  consRows: 0, consKeys: new Set(), consChars: new Set(), consVariants: new Set(),
  hits: new Map(),
  c0Hits: new Map(),   // C0 侧每名单条目命中（rows/starts 对账口径；命座差分整表替换的行不参与名单 rows 对账）
  mismatch: [],
  // v0.22 / effect_owners.csv 自动规则统计（源侧 + 编辑器侧）
  autoSourceRows: OWNERS.autoRows,
  autoEntries: OWNERS.autoKeys,
  autoSourceChars: OWNERS.autoChars.size,
  autoSourceVariants: OWNERS.autoVariants.size,
  autoSourceStarts: OWNERS.autoStarts,
  autoMarkedRows: 0,
  manualMarkedRows: 0,
  bothRows: 0,
  autoOnlyRows: 0,
  autoEntriesHit: new Set(),
  autoEntriesNoHit: [],
  condRows: 0, condKeys: new Set(), condUnmapped: [],
  manualOnlyEntries: 0,
  overrideConflicts: [],
  byRelation: Object.assign({}, OWNERS.delayedByRelation),
  skipped: { artifact: 0, conditional: 0, icd: 0, unmatchedStart: 0, unmatchedKey: 0 },
  skippedKeys: { unmatchedKey: [] },
};
for (const e of LATE_ALLOW.map.values()) lateStat.allowRows += Number(e.rows) || 0;
function lateHitOf(key, scope) {
  const m = (scope === 'c0') ? lateStat.c0Hits : lateStat.hits;
  if (!m.has(key)) m.set(key, { rows: 0, starts: new Set() });
  return m.get(key);
}
/** 给一条最终 ef 加上 late=1（保持 offAxis 在第 6 元素：5 元组补 0 再补 1；6 元组直接补 1） */
function markEfLate(ef, key, start, scope, variantId) {
  if (!Array.isArray(ef)) return false;
  if (ef.length > 6 && (Number(ef[6]) | 0) === 1) return false;   // 幂等
  if (scope === 'cons' && !LATE_ALLOW.map.has(key)) return false; // 命座差分只走人工名单
  if (ef.length === 6) ef.push(1);
  else ef.push(0, 1);
  const h = lateHitOf(key, scope);
  h.rows++;
  h.starts.add(start);
  // 汇总（诊断/报告用，不参与名单 rows 对账）
  if (!lateStat.hits.has(key)) lateStat.hits.set(key, { rows: 0, starts: new Set() });
  lateStat.hits.get(key).rows++;
  lateStat.hits.get(key).starts.add(start);
  if (scope === 'c0') {
    lateStat.c0Rows++;
    lateStat.c0Keys.add(key);
    lateStat.c0Chars.add(String(key).split('\u0000')[0]);
    lateStat.c0Variants.add(variantId);
  } else {
    lateStat.consRows++;
    lateStat.consKeys.add(key);
    lateStat.consChars.add(String(key).split('\u0000')[0]);
    lateStat.consVariants.add(variantId);
  }
  return true;
}
function statusRawKeyOf(ef) {
  const meta = statusMeta.get(statusKeys[(Number(ef && ef[0]) | 0)]);
  return meta && meta.raw ? String(meta.raw) : '';
}
// conditional 行的前置状态：只接受“字典里已存在”的状态键（不因条件缺状态而新注册空状态）
function existingStatusIdx(gk, raw) {
  const pair = statusPairKey(gk, raw);
  if (statusKeyByGkRaw.has(pair)) {
    const k = statusKeyByGkRaw.get(pair);
    const id = statusKeyId.get(k);
    if (id !== undefined) return id;
  }
  if (statusKeyId.has(String(raw))) return statusKeyId.get(String(raw));
  return -1;
}
// efp[j]：效果施加前提（与 ef 等长；null=无前提）。元素 [0,statusIdx,activeFlag] / [1,resIdx,min] / [2,cons] /
// [3,resIdx,min,cons]（资源≥min 或 命座≥cons 的 OR 语义，v0.22 为 opal-fire-state 新增）
function setEfp(a, j, pre) {
  if (!Array.isArray(a.efp)) a.efp = (a.ef || []).map(() => null);
  while (a.efp.length < (a.ef || []).length) a.efp.push(null);
  a.efp[j] = pre;
}
for (const a of tlActions) {
  const ch = tlChars[a.c];
  if (!ch || !Array.isArray(a.ef)) continue;
  const gk = ch.gk;
  const al = Math.max(0, Number(a.al) | 0);
  const variantId = gk + '|' + a.a + '|' + (a.p || '') + '|' + (a.st || '') + '|' + (a.ni | 0);
  for (let j = 0; j < a.ef.length; j++) {
    const ef = a.ef[j];
    if (!Array.isArray(ef)) continue;
    const start = Number(ef[1]) || 0;
    if (!(start > al)) continue;
    const raw = statusRawKeyOf(ef);
    if (!raw) continue;
    const key = lateKeyOf(gk, a.a, a.ni | 0, raw);
    const isManual = LATE_ALLOW.map.has(key);
    const autoEnt = OWNERS.auto.get(key);
    const autoHit = !!(autoEnt && autoEnt.starts.has(start));
    const condEnt = OWNERS.cond.get(key);
    const condHit = !!(condEnt && condEnt.starts.has(start));
    let how = isManual ? 'manual' : autoHit ? 'auto' : condHit ? 'cond' : null;
    if (how === 'cond') {
      // 只有前置状态能表达才标（宁缺毋滥）；前提状态 unknown → 不标 late、计 condUnmapped。
      // cyno-a1 的 requires 文本与源码不一致（revelationOnSkill 默认参数即可排 a1@265），整条删除。
      const req = raw === 'cyno-a1' ? [] : [...new Set([...condEnt.requires].map((r) => existingStatusIdx(gk, r)))].filter((i) => i >= 0);
      if (!req.length) {
        lateStat.condUnmapped.push(key.replace(/\u0000/g, '|') + '@' + start);
        how = null;
      } else {
        setEfp(a, j, req.map((si) => [0, si, 1]));
      }
    }
    if (how) {
      markEfLate(ef, key, start, 'c0', variantId);
      if (isManual) lateStat.manualMarkedRows++;
      if (autoHit) {
        lateStat.autoMarkedRows++;
        lateStat.autoEntriesHit.add(key);
        if (isManual) lateStat.bothRows++;
      }
      if (how === 'auto') lateStat.autoOnlyRows++;
      if (how === 'cond') { lateStat.condRows++; lateStat.condKeys.add(key); }
      continue;
    }
    // 未标 late 的 start>al 行：按 effect_owners 的 relation/kind 分类原因（用于回报“剩余 world 行原因”）
    const relMap = OWNERS.delayedStartRel.get(key);
    if (!relMap) {
      lateStat.skipped.unmatchedKey++;
      if (lateStat.skippedKeys.unmatchedKey.length < 20) lateStat.skippedKeys.unmatchedKey.push(key.replace(/\u0000/g, '|') + '@' + start);
      continue;
    }
    const rels = relMap.get(start);
    if (!rels) { lateStat.skipped.unmatchedStart++; continue; }
    if (rels.has('artifact')) { lateStat.skipped.artifact++; continue; }
    if (rels.has('conditional')) { lateStat.skipped.conditional++; continue; }
    lateStat.skipped.icd++;
  }
}
for (const key of OWNERS.auto.keys()) {
  if (!lateStat.autoEntriesHit.has(key)) lateStat.autoEntriesNoHit.push(key.replace(/\u0000/g, '|'));
}
for (const key of LATE_ALLOW.map.keys()) {
  const relMap = OWNERS.delayedStartRel.get(key);
  if (!relMap) { lateStat.manualOnlyEntries++; continue; }
  const rels = new Set();
  for (const s of relMap.values()) for (const r of s) rels.add(r);
  if (!rels.has('world')) lateStat.overrideConflicts.push({ key: String(key).replace(/\u0000/g, '|'), relations: [...rels].sort() });
}
if (!OWNERS.rows) {
  console.warn('⚠ effect_owners.csv 缺失：本次只有人工 late 名单（' + lateStat.allowEntries + ' 条目 / ' + lateStat.allowRows + ' 行）');
}
for (const [editorName, levels] of Object.entries(tlCons)) {
  const ch = tlChars[editorName];
  if (!ch || !levels) continue;
  const gk = ch.gk;
  // 与 check_timeline_data 相同的顺序模型：C0 变体表 + 逐级 added 变体追加；en.v 是“同动作变体数组”的下标。
  const consState = (ch.actions || []).map((i) => tlActions[i]).filter(Boolean)
    .map((v) => ({ v, a: v.a, al: Math.max(1, Number(v.al) | 0) }));
  for (let lv = 1; lv <= 6; lv++) {
    const arr = levels[String(lv)];
    if (!Array.isArray(arr)) continue;
    for (const en of arr) {
      if (!en || !Array.isArray(en.ch)) continue;
      if (en.added) {
        // 新增变体只带 al（无 effects 整表替换），只登记以保持后续 en.v 下标语义
        consState.push({ v: null, a: en.a, al: Math.max(1, Number(en.al) | 0) });
        continue;
      }
      const same = consState.filter((s) => s.v && s.a === en.a);
      const target = same[Number(en.v) | 0];
      if (!target) continue;
      // 命座帧表/动画长度覆盖：late 判定用逐级应用后的 al（frames 是取消帧，不影响动画长度）
      for (const c of en.ch) {
        if (c && (c.field === 'animation_length' || c.field === 'al') && Number(c.to) > 0) target.al = Number(c.to) | 0;
      }
      const al = target.al;
      for (const chg of en.ch) {
        if (!chg || chg.field !== 'effects' || !Array.isArray(chg.to)) continue;
        for (const ef of chg.to) {
          if (!Array.isArray(ef)) continue;
          const start = Number(ef[1]) || 0;
          if (!(start > al)) continue;
          const raw = statusRawKeyOf(ef);
          if (!raw) continue;
          markEfLate(ef, lateKeyOf(gk, en.a, en.ni | 0, raw), start, 'cons',
            gk + '|' + en.a + '|' + (en.p || '') + '|' + (en.st || '') + '|' + (en.ni | 0));
        }
      }
    }
  }
}
// 名单对账：预期 rows / starts 必须与实际 C0 命中一致（不一致=数据漂移，需要重新核对名单）
for (const [key, e] of LATE_ALLOW.map) {
  const h = lateStat.c0Hits.get(key) || { rows: 0, starts: new Set() };
  const starts = [...h.starts].sort((x, y) => x - y);
  const expectStarts = (Array.isArray(e.starts) ? e.starts : []).map((x) => Number(x) | 0).sort((x, y) => x - y);
  if (h.rows !== (Number(e.rows) | 0) || JSON.stringify(starts) !== JSON.stringify(expectStarts)) {
    lateStat.mismatch.push({
      key: String(key).replace(/\u0000/g, '|'),
      expectRows: Number(e.rows) | 0, actualRows: h.rows,
      expectStarts, actualStarts: starts,
    });
  }
}
if (lateStat.mismatch.length) {
  for (const m of lateStat.mismatch) {
    console.warn('⚠ 延迟效果名单对账不一致：' + m.key + ' 预期 rows=' + m.expectRows + ' starts=' + JSON.stringify(m.expectStarts)
      + '，实际 rows=' + m.actualRows + ' starts=' + JSON.stringify(m.actualStarts));
  }
}


// ---------- 8.8 统计：权威最大 CD 开始延迟 + offAxis 标记条数（C0 / 命座差分） ----------
// stats 里的 maxCdStartDelay 从最终产物取（TL_ACTIONS[].cd[1] 与 TL_CONS 的 cooldowns to[][1]）；
// 命名阶段用的是一个预估值（扫原始 constellations.json，是最终产物的超集），正常情况下两者相等。
function maxCdStartDelayOfOutput() {
  let max = 0, where = '';
  for (const a of tlActions) {
    for (const c of (a.cd || [])) {
      const v = Array.isArray(c) ? num(c[1]) : 0;
      if (v > max) { max = v; where = a.c + '/' + a.a; }
    }
  }
  for (const [nm, levels] of Object.entries(tlCons)) {
    for (const arr of Object.values(levels || {})) {
      for (const en of (Array.isArray(arr) ? arr : [])) {
        for (const ch of (en.ch || [])) {
          if (ch.field !== 'cooldowns') continue;
          for (const c of (Array.isArray(ch.to) ? ch.to : [])) {
            const v = Array.isArray(c) ? num(c[1]) : 0;
            if (v > max) { max = v; where = nm; }
          }
        }
      }
    }
  }
  return { max, where };
}
const maxCdExact = maxCdStartDelayOfOutput();
if (maxCdExact.max !== MAX_CD_START_DELAY) {
  console.warn('⚠ 命名阶段预计算的最大 CD 开始延迟（' + MAX_CD_START_DELAY + ' 帧）与最终产物（' + maxCdExact.max +
    ' 帧）不一致；TL_META 取最终产物值。');
}
// offAxis 标记条数：C0 ef 与 TL_CONS 的 effects 整表替换里第 6 元素为 1 的条目
const offAxisStat = { c0: 0, cons: 0, total: 0 };
for (const a of tlActions) for (const e of (a.ef || [])) if (Array.isArray(e) && e.length > 5 && e[5] === 1) offAxisStat.c0++;
for (const levels of Object.values(tlCons)) {
  for (const arr of Object.values(levels || {})) {
    for (const en of (Array.isArray(arr) ? arr : [])) {
      for (const ch of (en.ch || [])) {
        if (ch.field !== 'effects') continue;
        for (const e of (Array.isArray(ch.to) ? ch.to : [])) if (Array.isArray(e) && e.length > 5 && e[5] === 1) offAxisStat.cons++;
      }
    }
  }
}
offAxisStat.total = offAxisStat.c0 + offAxisStat.cons;
const c0EfCount = tlActions.reduce((n, a) => n + (a.ef || []).length, 0);
const consEfCount = Object.values(tlCons).reduce((n, levels) =>
  n + Object.values(levels || {}).reduce((m, arr) => m + (Array.isArray(arr) ? arr : []).reduce((k, en) =>
    k + (en.ch || []).reduce((j, ch) => j + (ch.field === 'effects' ? (ch.to || []).length : 0), 0), 0), 0), 0);

// ---------- 8.9 v0.15：效果自身 hitmark（TL_FXHITS）数据管道 ----------
// 数据源：gcsim-extract/data/effect_hitmarks.json（128 条；字段说明见 gcsim-extract/README-effect-hitmarks.md）。
// 这些是 gcsim 提取的「效果自身命中」（协同攻击 / 持续伤害 tick / 召唤物攻击等）时序，用于增益轴把
// 「效果自身 hitmark」挂到对应状态段上（历史设计文档 §5.1.7 / Q52 缺口）。
// 接入规则（只新增数据，不改 TL_ACTIONS/TL_STATUSES/TL_CONS 语义）：
//   - 参考系 primary.reference ∈ {status_start, trigger_action_start}（相对状态开始 / 触发动作开始，可直接挂段）；
//   - v0.25：action_start（相对动作起点，可带连段号 n / hold 档 h）与 trigger_hit（相对触发命中帧，带触发族 g）
//     只接 tools/timeline_fx_triggers.json 的保守白名单（无触发 ICD 争议 / 动作锚点可确定），其余进
//     skipped.notWhitelisted / triggerNiUnknown / reactionPending；白名单与源数据逐条对账（ticks/hits/a/trigger）。
//   - owner.status_key 必须能解析到最终状态字典 TL_STATUS_KEYS（旅行者 aether* 与 lumine* 都映射到隐藏条目
//     「旅行者（X）」的 gk = lumine<elem>；共享状态键沿用 ensureStatusKey 的 gk::raw 规则）；
//   - 同一状态键可有多个效果条目（芙宁娜三名沙龙成员、艾梅莉埃 Lv1/2/3、枫原万叶 Q 两种 DoT、奥黛塔 Wing/Plume…）；
//   - 同一状态键内 (m,r,t,i,a) 完全相同的条目（aether*/lumine* 镜像）去重，不同的保留。
// 数据文件缺失时：TL_FXHITS = {}、stats.available = false、打印警告，生成仍然成功（绝不写坏数据）。
const FX_HITMARK_PATH = path.join(GCSIM, 'effect_hitmarks.json');
const FX_MODELS = ['periodic', 'on_trigger', 'single'];
const FX_REFS = ['status_start', 'trigger_action_start', 'trigger_hit', 'action_start'];
const FX_ATTACH_REFS = new Set(['status_start', 'trigger_action_start']);
const FX_TRIGGER_PATH = path.join(ROOT, 'tools', 'timeline_fx_triggers.json');
// v0.25：action_start / trigger_hit 白名单（key = gk|owner.status_key 或 raw_key|ability）。
// 文件缺失时：白名单为空 → action_start / trigger_hit 全部按 notWhitelisted / triggerNiUnknown / reactionPending 跳过，生成仍成功。
const FX_TRIGGER_ALLOW = (() => {
  const raw = readJsonIf(FX_TRIGGER_PATH);
  const map = new Map();
  const entries = raw && Array.isArray(raw.entries) ? raw.entries : [];
  for (const w of entries) {
    if (!w || !w.key) continue;
    map.set(String(w.key), w);
  }
  return { raw, entries, excluded: raw && Array.isArray(raw.excluded) ? raw.excluded : [], map };
})();
function fxKeyOf(gk, owner, ability) {
  const o = owner || {};
  const ok = String(o.status_key || o.raw_key || '');
  return String(gk) + '|' + ok + '|' + String(ability || '');
}
// action_start 连段号：非普攻 → 0（不区分）；普攻 → trigger_queue_offsets 唯一一个 "Normal N" → N+1；否则 null（不可确定）。
function fxNormalIndexOf(e, trigAction) {
  if (String(trigAction || '') !== 'attack') return 0;
  const keys = Object.keys((e && e.trigger_queue_offsets) || {});
  const ns = [];
  for (const k of keys) {
    const m = /^Normal\s+(\d+)$/.exec(k);
    if (m) ns.push(Number(m[1]));
  }
  return ns.length === 1 ? ns[0] + 1 : null;
}
function fxNonNegInts(a) {
  return Array.isArray(a) && a.length > 0 && a.every((v, i) => Number.isInteger(v) && v >= 0 && (i === 0 || v > a[i - 1]));
}
function fxTicksOk(a) {
  return Array.isArray(a) && a.length > 0 && a.every((v, i) => Number.isInteger(v) && v >= 0 && (i === 0 || v >= a[i - 1]));
}
function fxWlHoldOf(wl, ticks) {
  if (!wl || wl.h === undefined) return { h: null };
  if (!Array.isArray(wl.h) || wl.h.length < 1 || wl.h.length > 3) return { bad: 'h.shape' };
  const h = [];
  for (const arr of wl.h) {
    const nums = Array.isArray(arr) ? arr.map((v) => Number(v)) : null;
    if (!fxNonNegInts(nums)) return { bad: 'h.ticks' };
    h.push(nums);
  }
  if (JSON.stringify(h[0]) !== JSON.stringify(ticks)) return { bad: 'h[0]!=ticks' };
  return { h };
}
// 输出到 data_timeline.js 的数据源路径不能是绝对路径（check 限制盘符路径条数 = TL_META.sources 的 2 处）。
const FX_SOURCE_TEXT = (() => {
  const rel = path.relative(DEFAULT_BASE, FX_HITMARK_PATH);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/');
  return 'effect_hitmarks.json';
})();
// 角色 gcsim key：旅行者 aether<elem> / lumine<elem> 都解析到编辑器隐藏条目「旅行者（X）」（gk = lumine<elem>）。
function fxGkOf(charKey) {
  const s = String(charKey || '');
  const m = s.match(/^(aether|lumine)(anemo|cryo|dendro|electro|geo|hydro|pyro)$/);
  return m ? 'lumine' + m[2] : s;
}
function buildFxHitmarks() {
  const stat = {
    source: FX_SOURCE_TEXT,
    available: false,
    total: 0,
    models: Object.fromEntries(FX_MODELS.map((m) => [m, 0])),
    references: Object.fromEntries(FX_REFS.map((r) => [r, 0])),
    mappedEntries: 0,
    mappedStatusKeys: 0,
    attachedEntries: 0,
    attachedStatusKeys: 0,
    attachedByRef: Object.fromEntries(FX_REFS.map((r) => [r, 0])),
    skipped: {
      reactionPending: 0, triggerNiUnknown: 0, notWhitelisted: 0,
      unmappedStatus: 0, unmappedChar: 0, duplicate: 0,
    },
    whitelist: {
      source: 'tools/timeline_fx_triggers.json',
      entries: FX_TRIGGER_ALLOW.entries.length,
      excluded: FX_TRIGGER_ALLOW.excluded.length,
      mismatch: 0,
    },
    note: '单角色 C0 基准（天赋 10 / 100% 攻速 / 无 hitlag / 0 距离木桩 / 60fps）的 gcsim 运行时提取 + 源码审计；' +
      '只描述效果自身出伤时序，不参与敌人扣血计算（引擎为线性 HP 模型，仅用于增益轴出伤可视化）；' +
      'action_start 按动作起点、trigger_hit 按触发命中帧（Hit→ActionStart join）依 tools/timeline_fx_triggers.json 保守白名单挂载；' +
      'trigger_hit 同一动作只取首个非落空 Hit 作触发（避免效果自身 Hit 自触发）且触发 Hit 须落在状态段生效期间 [startMs,endMs)，tick 再按窗口裁切；' +
      'on_reaction、含触发 ICD 或动作锚点不可确定的条目暂未接入（见 skipped 与复核表未接入原因）。',
  };
  const fx = {};
  const rows = [];
  const gkToEditor = new Map();
  for (const [name, ch] of Object.entries(tlChars)) if (ch && ch.gk && !gkToEditor.has(ch.gk)) gkToEditor.set(ch.gk, name);
  const data = readJsonIf(FX_HITMARK_PATH);
  if (!data) {
    console.warn('⚠ 效果自身 hitmark 数据缺失（' + FX_HITMARK_PATH + '）：TL_FXHITS 写为空对象，stats.available=false');
    return { fx, stat, rows };
  }
  const entries = Array.isArray(data) ? data : (Array.isArray(data.entries) ? data.entries : []);
  const mappedKeys = new Set();
  const fxSig = new Map();   // 状态键 -> Set(内容签名)，用于同键去重
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i] || {};
    const owner = e.owner || {};
    const inf = e.inferred || {};
    const primary = inf.primary || {};
    const charKey = String(e.character || '');
    const gk = fxGkOf(charKey);
    const rawKey = String(owner.status_key || '');
    const ability = String(e.ability || '');
    const model = String(inf.model || '');
    const ref = String(primary.reference || '');
    const trigAction = typeof inf.trigger_action === 'string' ? inf.trigger_action : '';
    const trig = String(inf.trigger || e.trigger || '');
    const ticks = Array.isArray(primary.tick_offsets) ? primary.tick_offsets.map((v) => Number(v)) : [];
    const interval = (primary.interval_frames === null || primary.interval_frames === undefined) ? null : Number(primary.interval_frames);
    const key = rawKey ? statusKeyByGkRaw.get(statusPairKey(gk, rawKey)) : undefined;
    const keyOk = !!key && statusKeyId.has(key);
    if (keyOk) { stat.mappedEntries++; mappedKeys.add(key); }
    if (stat.models[model] !== undefined) stat.models[model]++;
    else stat.models[model] = (stat.models[model] || 0) + 1;
    if (stat.references[ref] !== undefined) stat.references[ref]++;
    else stat.references[ref] = (stat.references[ref] || 0) + 1;
    // 未接入原因（互斥；全部计入 stats.skipped，可对账）：
    //   status_start / trigger_action_start：参考系 → 角色 → 状态键 → 字段（v0.15 口径不变）；
    //   trigger_hit：on_reaction → 角色 → 状态键 → 白名单 → 对账/字段；
    //   action_start：角色 → 状态键 → 连段号（未列入白名单时）→ 白名单 → 对账/字段。
    let reason = '';
    let nEff = 0;
    let gEff = '';
    let hEff = null;
    let wlKey = '';
    let wl = null;
    if (ref === 'trigger_hit') {
      gEff = trig;
      wlKey = fxKeyOf(gk, owner, ability);
      wl = FX_TRIGGER_ALLOW.map.get(wlKey) || null;
      if (gEff === 'on_reaction') reason = 'reactionPending';
      else if (!gkToEditor.has(gk)) reason = 'unmappedChar';
      else if (!keyOk) reason = 'unmappedStatus';
      else if (!wl) reason = 'notWhitelisted';
      else if (String(wl.ref || '') !== 'trigger_hit') reason = 'whitelistMismatch';
      else {
        const errs = [];
        if (String(wl.trigger || '') !== gEff) errs.push('trigger');
        if (String(wl.a || '') !== trigAction) errs.push('a');
        if (String(wl.model || '') !== model) errs.push('model');
        if (JSON.stringify((Array.isArray(wl.ticks) ? wl.ticks : []).map(Number)) !== JSON.stringify(ticks)) errs.push('ticks');
        if (((wl.interval === null || wl.interval === undefined) ? null : Number(wl.interval)) !== interval) errs.push('interval');
        if (Number(wl.hits) !== Number(primary.hits_per_trigger)) errs.push('hits');
        if (Number(wl.rows) !== 1) errs.push('rows');
        if (wl.h !== undefined) errs.push('h');
        if (errs.length) reason = 'whitelistMismatch';
        else if (!FX_MODELS.includes(model) || (model !== 'on_trigger' && model !== 'single')) reason = 'invalidModel';
        else if (!fxTicksOk(ticks)) reason = 'invalidTicks';
      }
    } else if (ref === 'action_start') {
      wlKey = fxKeyOf(gk, owner, ability);
      wl = FX_TRIGGER_ALLOW.map.get(wlKey) || null;
      if (!gkToEditor.has(gk)) reason = 'unmappedChar';
      else if (!keyOk) reason = 'unmappedStatus';
      else if (!wl || String(wl.ref || '') !== 'action_start') {
        if (!wl && String(trigAction) === 'attack' && fxNormalIndexOf(e, trigAction) === null) reason = 'triggerNiUnknown';
        else reason = wl ? 'whitelistMismatch' : 'notWhitelisted';
      } else {
        const aEff = String(wl.a || trigAction);
        if (aEff === 'attack') {
          const nat = fxNormalIndexOf(e, aEff);
          if (nat === null) reason = 'triggerNiUnknown';
          else nEff = nat;
        } else nEff = 0;
        if (!reason) {
          const hold = fxWlHoldOf(wl, ticks);
          hEff = hold.h || null;
          const errs = [];
          if (aEff !== trigAction && !String(wl.aOverride || '').trim()) errs.push('aOverride');
          if (aEff === trigAction && String(wl.aOverride || '').trim()) errs.push('aOverride.redundant');
          if (String(wl.trigger || '') !== trig) errs.push('trigger');
          if (String(wl.model || '') !== model) errs.push('model');
          if (JSON.stringify((Array.isArray(wl.ticks) ? wl.ticks : []).map(Number)) !== JSON.stringify(ticks)) errs.push('ticks');
          if (((wl.interval === null || wl.interval === undefined) ? null : Number(wl.interval)) !== interval) errs.push('interval');
          if (Number(wl.hits) !== Number(primary.hits_per_trigger)) errs.push('hits');
          if (Number(wl.rows) !== 1) errs.push('rows');
          if (Number(wl.n) !== nEff) errs.push('n');
          if (hold.bad) errs.push(hold.bad);
          if (errs.length) { reason = 'whitelistMismatch'; hEff = null; }
          else if (!FX_MODELS.includes(model)) reason = 'invalidModel';
          else if (!fxTicksOk(ticks)) reason = 'invalidTicks';
        }
      }
    } else if (!FX_ATTACH_REFS.has(ref)) reason = 'invalidRef';
    else if (!gkToEditor.has(gk)) reason = 'unmappedChar';
    else if (!keyOk) reason = 'unmappedStatus';
    else if (!FX_MODELS.includes(model)) reason = 'invalidModel';
    else if (!Array.isArray(primary.tick_offsets)) reason = 'invalidTicks';
    if (!reason) {
      let entry;
      const sigFields = [model, ref, ticks, interval];
      if (ref === 'trigger_hit') {
        entry = { m: model, r: ref, t: ticks, i: interval, a: trigAction, g: gEff };
        sigFields.push(trigAction, '', gEff, null);
      } else if (ref === 'action_start') {
        const aEff = String(wl.a || trigAction);
        entry = { m: model, r: ref, t: ticks, i: interval, a: aEff, n: nEff };
        if (hEff) entry.h = hEff;
        sigFields.push(aEff, nEff, '', hEff || null);
      } else {
        entry = { m: model, r: ref, t: ticks, i: interval, a: trigAction };
        sigFields.push(trigAction);
      }
      const sig = JSON.stringify(sigFields);
      if (!fxSig.has(key)) fxSig.set(key, new Set());
      if (fxSig.get(key).has(sig)) reason = 'duplicate';
      else {
        fxSig.get(key).add(sig);
        if (!fx[key]) fx[key] = [];
        fx[key].push(entry);
        stat.attachedByRef[ref] = (stat.attachedByRef[ref] || 0) + 1;
      }
    }
    if (reason) {
      stat.skipped[reason] = (stat.skipped[reason] || 0) + 1;
      if (reason === 'whitelistMismatch') stat.whitelist.mismatch++;
    }
    rows.push({
      index: i,
      character: charKey,
      characterZh: String(e.character_zh || ''),
      ability,
      ownerType: String(owner.type || ''),
      ownerRaw: String(owner.raw_key || ''),
      ownerKey: rawKey,
      trigger: String(e.trigger || ''),
      model,
      ref,
      ticks,
      interval,
      confidence: String((e.source_audit && e.source_audit.confidence) || ''),
      gk,
      editorChar: gkToEditor.get(gk) || '',
      statusKey: keyOk ? key : '',
      attached: !reason,
      reason,
      wl: !!wl,
      a: ref === 'action_start' ? (wl && wl.a ? String(wl.a) : trigAction) : trigAction,
      aOverride: !!(ref === 'action_start' && wl && wl.a && wl.a !== trigAction && wl.aOverride),
      h: (ref === 'action_start' && hEff) ? hEff : null,
      n: nEff,
      g: gEff,
    });
  }
  // 键顺序按状态字典确定（不依赖来源文件顺序），条目顺序按来源条目顺序（已去重）——除 generatedAt 外完全确定性。
  const ordered = {};
  for (const k of statusKeys) if (fx[k] && fx[k].length) ordered[k] = fx[k];
  let attached = 0;
  for (const k of Object.keys(ordered)) attached += ordered[k].length;
  stat.available = true;
  stat.total = entries.length;
  stat.mappedStatusKeys = mappedKeys.size;
  stat.attachedEntries = attached;
  stat.attachedStatusKeys = Object.keys(ordered).length;
  // 键顺序归一化后再回填（statusKeys 之外的键不应出现；若出现说明映射越界，交给 check 报错）。
  for (const k of Object.keys(fx)) if (!ordered[k]) ordered[k] = fx[k];
  return { fx: ordered, stat, rows };
}
const fxBuilt = buildFxHitmarks();
const TL_FXHITS = fxBuilt.fx;

// ---------- 8.9b v0.23 / Q92：反应→机制规则表（TL_RX_MECH）与效果元素附着表（TL_ELEM_APP） ----------
// 数据源：gcsim-extract/data/reaction_mechanics.json（134 行 / 56 角色键）与
// effect_elemental_application.json（源 115 条；v0.25 审计：旅行者 aether*/lumine* 别名去重 6 条 → 109 条）。只做数据化，不改既有语义；未映射的行只计数登记（不编造）。
function buildRxMech() {
  const stat = {
    available: false,
    source: 'reaction_mechanics.json',
    total: 0,
    mapped: 0,
    unmapped: 0,
    unmappedChars: [],
    chars: 0,
    events: 0,
    byKind: {},
    byTalent: {},
    confidence: {},
    rulesPerReaction: {},
    reactionsCovered: 0,
    icdFrames: 0,
    note: 'char 映射为编辑器 TL_CHARS 键（traveler-<元素> → 隐藏条目「旅行者（X）」，其余按 gcsim key）；' +
      'events=trigger_events（无则取 trigger_event）；params=源码 params JSON 解析后对象（解析失败保留字符串）；' +
      'icdFrames 只取 params.icd_frames，缺失时仅当 precondition_icd 文本里恰有 1 个「Nf」时取 N，否则 null（不臆测）。',
  };
  const table = [];
  if (!RX_MECH_DATA || !Array.isArray(RX_MECH_DATA.rows)) {
    console.warn('⚠ 反应机制规则表数据缺失（' + RX_MECH_PATH + '）：TL_RX_MECH 写为空数组');
    return { table, stat };
  }
  stat.available = true;
  stat.total = RX_MECH_DATA.rows.length;
  // gcsim key → 编辑器角色名（与 TL_FXHITS 同口径；旅行者 traveler-<元素> → 「旅行者（X）」）。
  const gkToEditor = new Map();
  for (const [name, ch] of Object.entries(tlChars)) if (ch && ch.gk && !gkToEditor.has(ch.gk)) gkToEditor.set(ch.gk, name);
  const travelerByElem = new Map();
  for (const elNo of [1, 2, 3, 4, 5, 6, 7]) travelerByElem.set(TRAVELER_ELEM[elNo], '旅行者（' + TRAVELER_ELEM_ZH[elNo] + '）');
  const editorOf = (charKey) => {
    const s = String(charKey || '');
    const m = s.match(/^traveler-(anemo|cryo|dendro|electro|geo|hydro|pyro)$/);
    if (m) return travelerByElem.get(m[1]) || '';
    return gkToEditor.get(s) || '';
  };
  const chars = new Set();
  for (const r of RX_MECH_DATA.rows) {
    if (!r || typeof r !== 'object') continue;
    const char = editorOf(r.character);
    if (!char || !tlChars[char]) {
      stat.unmapped++;
      if (stat.unmappedChars.length < 20) stat.unmappedChars.push(String(r.character || '') + '/' + String(r.rule_id || ''));
      continue;
    }
    const events = (Array.isArray(r.trigger_events) && r.trigger_events.length)
      ? r.trigger_events.map(String)
      : (r.trigger_event ? [String(r.trigger_event)] : []);
    let params = {};
    if (r.params !== undefined && r.params !== null && r.params !== '') {
      if (typeof r.params === 'object') params = r.params;
      else { try { params = JSON.parse(String(r.params)); } catch (e) { params = { raw: String(r.params) }; } }
    }
    let icdFrames = null;
    if (params && Number.isFinite(Number(params.icd_frames))) icdFrames = num(params.icd_frames) | 0;
    else {
      const hits = [...String(r.precondition_icd || '').matchAll(/(\d+)f\b/g)].map((m) => Number(m[1]));
      if (hits.length === 1) icdFrames = hits[0] | 0;
    }
    if (icdFrames !== null) stat.icdFrames++;
    const kind = String(r.effect_type || 'other');
    const talent = String(r.talent || '');
    const confidence = String(r.confidence || '');
    const consMin = (r.precondition_cons === null || r.precondition_cons === undefined) ? 0 : (num(r.precondition_cons) | 0);
    table.push({
      char,
      talent,
      events,
      consMin,
      kind,
      params,
      icdFrames,
      onField: r.precondition_on_field === true,
      hitEnemy: r.precondition_hit_enemy === true,
      confidence,
    });
    stat.mapped++;
    chars.add(char);
    for (const k of table[table.length - 1].events) {
      for (const key of rxKeysOfEvent(k)) stat.rulesPerReaction[key] = (stat.rulesPerReaction[key] || 0) + 1;
    }
    stat.byKind[kind] = (stat.byKind[kind] || 0) + 1;
    stat.byTalent[talent] = (stat.byTalent[talent] || 0) + 1;
    stat.confidence[confidence] = (stat.confidence[confidence] || 0) + 1;
  }
  stat.chars = chars.size;
  const evSet = new Set();
  for (const t of table) for (const e of t.events) evSet.add(e);
  stat.events = evSet.size;
  stat.reactionsCovered = RX_MAIN_KEYS.filter((k) => (stat.rulesPerReaction[k] || 0) > 0).length;
  return { table, stat };
}

/* ---- v0.25 / D20：动态吸收元素（Element 为变量 / 吸收 / 动态元素）----
 * effect_elemental_application.json 里 evidence='static' 且 notes 标「Element 为变量（吸收/动态元素）」的条目，
 * 其 element 只是运行时观测到的占位值（当前两条都观测到 pyro），**不能**当固定元素无条件附着，
 * 否则无火队也会凭空出现火附着 → 超载/蒸发等非法反应。已知源码吸收策略（优先级按 TL_ELEMENTS 编号：
 * 1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草；吸收后固定到该状态实例结束）：
 *   - 枫原万叶 `Kazuha Slash (Absorb DoT)`：`kazuha/burst.go:121-134` AbsorbCheck(Pyro, Hydro, Electro, Cryo)
 *       → 火(2) > 水(1) > 雷(4) > 冰(3)；检查自状态开始（burstHitmark-1 = 81 帧）起每 18 帧一次、最多 17 次
 *       （int(310/18)）；吸收 DoT 是固定绝对时点（状态开始 + 59 + 117k），未吸收时只出 anemo 部分（另一条 static 条目）。
 *   - 琳妮特 `Vivid Shot`：`lynette/bogglecatbox.go:144-149` AbsorbCheck(Cryo, Pyro, Hydro, Electro)
 *       → 冰(3) > 火(2) > 水(1) > 雷(4)；BogglecatBox（源码类型名与数据 owner_raw_key 均为 BogglecatBox）在 Q+14 帧（= 状态 `lynette::2` 开始）出厂，每 18 帧（0.3s）检查；
 *       吸收后 Vivid Shot 从吸收时点起每 134 帧出伤（+15 帧飞行 → first_offset 149），元素固定为吸收元素。
 * 其它未来新增的动态条目（notes 命中但本表无策略）一律标 `dynamic:'skip'`：引擎安全跳过、绝不按占位元素附着。
 * （注：琳妮特源码首个 0.3s think 在出厂后 18 帧；effect_hitmarks 的 first_offset=149 按「出厂即吸收」口径推算，
 *   故本表 checkStart 取 0；若吸收发生得更晚，tickFromAbsorb 会把 Vivid Shot 整体顺延到吸收时点。） */
const DYNAMIC_ABSORB_POLICY = {
  'kaedeharakazuha|kazuha-q|Kazuha Slash (Absorb DoT)': {
    mode: 'absorb', priority: [2, 1, 4, 3], checkStart: 0, checkInterval: 18, checkCount: 17,
    tickFromAbsorb: false, source: 'internal/characters/kazuha/burst.go:121-134',
  },
  'lynette|BogglecatBox|Vivid Shot': {
    mode: 'absorb', priority: [3, 2, 1, 4], checkStart: 0, checkInterval: 18, checkCount: 42,
    tickFromAbsorb: true, source: 'internal/characters/lynette/bogglecatbox.go:144-149',
  },
};
const DYNAMIC_NOTE_RE = /Element\s*为变量|吸收\s*\/\s*动态元素/;

/* ---- v0.28：TL_ELEM_APP 主状态别名表（gen 别名表；不改 extract 源 effect_elemental_application.json）----
 * 源行 owner_status_key 为空（"无状态键"）但效果确实挂在某个宿主持有状态上时，按 (角色 gk|ability) 映射：
 *   kind='host'：效果所属的状态本身（时点/门控都精确，状态段在引擎里真实存在）；
 *   kind='gate'：同一动作添加的状态，仅作 action_start tick 列表的 ef 门控（tick 以动作起手为基准，状态本身不是效果宿主）。
 * 只收录时点可逐帧验证的条目（证据见 why/src）；不能精确映射的保持 noStatusKey（见 backup/tmp-v028-data 报告）。
 * 其余 13 条无状态键的审计结论（v0.28）：
 *   - ayaka Soumetsu (Bloom/Cutting)：burst ef=[]（数据无领域状态），无锚点可挂；
 *   - venti Wind's Grand Ode：全表无任何 venti 状态；
 *   - xinyan Riff Revolution (DoT)：burst ef=[]（护盾来自 E）；
 *   - klee Jumpy Dumpty (Mine)：E 只加 a1-spark@+71，first=240 以动作起手为基准 → 映射错位 +71；
 *   - mona Mirror Reflection of Doom (Explode)：first=329 以动作起手为基准，omen-debuff 加在 +86/+101 → 错位；
 *   - mona Mirror Reflection of Doom (Tick)：tick_offsets 是 tap 的 [86,145,204,263]；hold E 实为 [101,160,219,278]
 *       （mona/skill.go:44 skillHitmarks={86,101}、:61）→ 映射到 omen-debuff 会把 hold 错 15f（需 extract 按 hold 分档）；
 *   - mona Mirror Reflection of Doom (A1 Explode)：tick_action=dash，dash ef=[]；
 *   - aetheranemo/lumineanemo Slitting Wind (A1)、aethergeo/luminegeo Frenzied Rockslide (A4)、
 *     yanfei Blazing Eye (A4)：passive on-hit，无状态/无 action 锚点，且观测样本极少（见源 observed）。 */
const ELEM_APP_ALIAS_PATH = path.join(ROOT, 'tools', 'timeline_elem_app_alias.json');
const ELEM_APP_OWNER_ALIAS = (() => {
  const cfg = readJsonIf(ELEM_APP_ALIAS_PATH);
  if (!cfg || !cfg.aliases || typeof cfg.aliases !== 'object') {
    console.warn('⚠ TL_ELEM_APP 别名表缺失/非法（' + ELEM_APP_ALIAS_PATH + '）：不应用别名');
    return {};
  }
  return cfg.aliases;
})();;
// v0.29：ownerless action_start 登记（同一别名表的 ownerless 段）：无 owner 状态、按动作起手（或动作 hit 的 hxd）结算的条目。
const ELEM_APP_OWNERLESS = (() => {
  const cfg = readJsonIf(ELEM_APP_ALIAS_PATH);
  if (!cfg || !cfg.ownerless || typeof cfg.ownerless !== 'object') return {};
  return cfg.ownerless;
})();

function buildElemApp() {
  const stat = {
    available: false,
    source: 'effect_elemental_application.json',
    total: 0,
    mappedStatus: 0,
    noStatusKey: 0,
    unresolvedStatus: 0,
    unresolvedStatusSamples: [],
    unresolvedIcd: 0,
    unresolvedIcdSamples: [],
    // v0.28：别名表命中（noStatusKey → 宿主/门控状态）；ownerAlias 合计 = host + gate。
    ownerAlias: 0,
    ownerAliasHost: 0,
    ownerAliasGate: 0,
    ownerAliasItems: [],
    // v0.29：ownerless action_start（无 owner 状态、按动作起手锚定）。ownerStatus 仍为 null；旧 noStatusKey/unresolvedStatus
    // 保持源口径（check 对账用），剩余待办由 noStatusKeyPending / unresolvedStatusPending 给出。
    ownerlessActionStart: 0,
    ownerlessActionStartFromNoStatus: 0,
    ownerlessActionStartFromUnresolved: 0,
    ownerlessScheduled: 0,
    ownerlessHitCovered: 0,
    // v0.30：跨性别镜像登记行（旅行者 aether* 男帧行：同机制另一性别偏移，只登记不排 tick，避免同一段 N5 双计）。
    ownerlessGenderMirrors: 0,
    ownerlessActionStartItems: [],
    noStatusKeyPending: 0,
    unresolvedStatusPending: 0,
    byTrigger: {},
    byElement: {},
    sourceUnresolved: 0,
    sourceEntries: 0,
    duplicateAlias: 0,
    duplicateAliasSamples: [],
    dynamic: 0,
    dynamicAbsorb: 0,
    dynamicSkip: 0,
    dynamicSamples: [],
    dynamicPolicies: Object.keys(DYNAMIC_ABSORB_POLICY),
    // v0.26 / Q108：周期附着 tick 次数/末跳（gcsim-extract v3.8：tick_offsets / tick_group_offsets / tick_count /
    // last_tick / tick_reference / tick_count_kind / source / tick_source_refs / tick_note；action_start 行另有 tickAction，
    // 白朮护盾刷新链另有 tickAnchorOffsets / tickAnchorDeltaFrames）。
    tickRows: 0,
    tickListed: 0,
    tickNull: 0,
    tickAnchorRows: 0,
    tickActionRows: 0,
    tickActionMissing: 0,
    tickActionFromHitmarks: 0,
    tickHintRows: 0,
    tickByReference: {},
    tickByCountKind: {},
    tickBySource: {},
    note: 'ownerStatus → TL_STATUS_KEYS 下标（按 (角色 gcsim key, owner_status_key) 精确解析；解析不到=null 并登记）；' +
      'icdIdx → TL_ICD 下标（(icd_tag,icd_group) 不在 TL_ICD=null 并登记）；element 为 TL_ELEMENTS 下标（0 物理 / 1 水 / 2 火 / 3 冰 / 4 雷 / 5 风 / 6 岩 / 7 草；元素反应用 1..7，与 TL_ELEMENTS 下标一致）。' +
      '动态吸收条目（v0.25 / D20）：额外带 dynamic=absorb + absorbPriority/absorbCheck*/absorbTickFromAbsorb；' +
      '无策略的动态条目 dynamic=skip（安全跳过）。动态条目的 element 是观测占位值，引擎不直接使用。' +
      '别名去重（v0.25 / D20 审计）：aether*/lumine* 合并为同一编辑器旅行者后，源里男女两份完全相同条目只保留 1 条' +
      '（否则同一状态同元素同时点被施加两次）；同角色但 ability 不同的多段命中不折叠。' +
      '主状态别名（v0.28）：源 owner_status_key 为空但效果挂在宿主持有状态时，gen 别名表 ELEM_APP_OWNER_ALIAS 按 ' +
      '(gk|ability) 映射（diluc Dawn Tick/Explode→diluc-q[host]；kujousara Stormcluster→sara-attack-buff[gate]），' +
      '计入 ownerAlias/ownerAliasHost/ownerAliasGate（不计 noStatusKey）；其余无状态键/未解析保持 null 并在报告列证据。' +
      'ownerless 动作起手（v0.29；v0.30 扩 attack 锚点/跨性别镜像）：无 owner 状态但可由动作起手锚定的条目（别名表 ownerless 段，key=<gk>|<ability>|<owner_status_key>）' +
      '追加 ownerlessAction=\'action_start\' + char（编辑器角色名）+ anchorAction（burst/skill/attack）+ anchorTickOffsets / anchorTickOffsetsByHold（相对动作起手的命中帧；单跳为 [off]）' +
      '+ ownerlessApply（\'effect\'=引擎按动作起手+hold shift 排 ELEM_APP tick；\'hit\'=动作 hit 的 hxd 已结算同一附着，只登记不排 tick，避免重复/破坏 ICD；\'mirror\'=跨性别镜像登记，同一机制另一性别偏移，只登记不排 tick，避免同一段普攻双计）' +
      '+ ownerlessWhy/ownerlessSrc；ownerStatus 仍为 null，源 tick_* 字段保持原值不动（chiori 源 tick_reference=status_start 指人偶生成，动作起手偏移在 anchorTickOffsetsByHold）。' +
      'v0.30：anchorAction=\'attack\' 的条目另带 anchorNormalIndex（= 别名表 normalIndex，1 基段号；引擎只在 rec.ni 等于它时排期，如旅行者 A1/A4 = N5 起手 S+21/19、S+20/18）；mirrorRawChars 内的源行 ownerlessApply=\'mirror\'（旅行者 aether* 男帧行：编辑器单角色采用荧/lumine 女帧动作表，男帧行只登记不排）。' +
      '统计：ownerlessActionStart=FromNoStatus+FromUnresolved=Scheduled+HitCovered+GenderMirrors；noStatusKeyPending=noStatusKey−FromNoStatus、unresolvedStatusPending=unresolvedStatus−FromUnresolved。' +
      '周期 tick 列表（v0.26 / Q108）：periodic 行若源带 tick_offsets 则追加 tickOffsets（命中帧，含末跳；null=随机/未知不猜）、' +
      'tickGroupOffsets（多段组起点）、tickCount/lastTick/tickReference（status_start|action_start|absorb_start）/tickCountKind/' +
      'tickSource/tickSourceRefs/tickNote；action_start 行追加 tickAction（源 tick_action；缺失时回退 effect_hitmarks 的 inferred.trigger_action，' +
      '两者都没有则 null=引擎不排期且不退回旧 period 排期）；白朮护盾刷新链追加 tickAnchorOffsets/tickAnchorDeltaFrames。' +
      '同一状态被多个动作添加时（如 oz-active：Q→Oz (Burst) [79..610] / E→Oz (Skill) [74..605]），按技能名末尾括号动作族派生 tickActionHint' +
      '（仅 burst/skill/charge/attack/plunge/dash/hold/press/aim；只用于筛 tick 列表，不是 tick 帧数据），引擎只在动作匹配时排对应列表；' +
      '无 hint 的条目（多装置/多段）不筛。' +
      '旧字段 periodFrames/firstOffsetFrames 保持源值不动；引擎在 tickOffsets 存在且参考系可消费时按列表排期，否则走旧 first+period 逻辑。',
  };
  const table = [];
  // v0.29：gk → 编辑器角色名（ownerless 条目的 char；_charOf 兼容 key/name/def.n，core 另兼容 def.gk）。
  const gkToEditorForElemApp = new Map();
  for (const [nm0, ch0] of Object.entries(tlChars)) if (ch0 && ch0.gk && !gkToEditorForElemApp.has(ch0.gk)) gkToEditorForElemApp.set(ch0.gk, nm0);
  const data = readJsonIf(ELEM_APP_PATH);
  if (!data || !Array.isArray(data.entries)) {
    console.warn('⚠ 效果元素附着表数据缺失（' + ELEM_APP_PATH + '）：TL_ELEM_APP 写为空数组');
    return { table, stat };
  }
  stat.available = true;
  stat.sourceEntries = data.entries.length;
  stat.sourceUnresolved = Array.isArray(data.unresolved) ? data.unresolved.length : 0;
  const seenRows = new Set();
  // v0.26 / Q108：action_start tick 列表的“归属动作”兜底 —— 源行没有 tick_action 时取 effect_hitmarks.json 的
  // inferred.trigger_action（仅用于 action_start 行；status_start 行的 trigger_action 是触发来源、不是归属动作，不可用）。
  const hitmarkActionByKey = new Map();
  {
    const fxData = readJsonIf(FX_HITMARK_PATH);
    if (fxData && Array.isArray(fxData.entries)) {
      for (const h of fxData.entries) {
        if (!h || typeof h !== 'object') continue;
        const ta = h.inferred && h.inferred.trigger_action;
        if (ta) hitmarkActionByKey.set(fxGkOf(h.character) + '|' + String(h.ability || ''), String(ta));
      }
    }
  }
  for (const e of data.entries) {
    if (!e || typeof e !== 'object') continue;
    const gk = fxGkOf(e.character);
    const rawOwnerKey = String(e.owner_raw_key || '');
    const ability = String(e.ability || '');
    // v0.29：ownerless action_start（无 owner 状态；源 owner_status_key 为空或非状态键如 chiori skillDoll）。
    // v0.30：key 第三段统一用 owner_status_key（与 alias unmapped 键 / check 的 uk 同口径；v0.29 误用 owner_raw_key——
    // 旧 7 条两值相同故未暴露；aether*/lumine* 的 owner_raw_key 是 ability、mona A1=mona-a1、yanfei=yanfei-a4 时不同，
    // 若用 raw 会导致旅行者 ownerless 键匹配不到）。
    const ownerlessKey = gk + '|' + ability + '|' + String(e.owner_status_key || '');
    const ownerlessCfg = Object.prototype.hasOwnProperty.call(ELEM_APP_OWNERLESS, ownerlessKey) ? ELEM_APP_OWNERLESS[ownerlessKey] : null;
    // v0.28：先看别名表（只对源 owner_status_key 为空/解析不到的行有意义；命中后按目标 rawKey 走同一解析路径）。
    let rawKey = String(e.owner_status_key || '');
    let aliasHit = null;
    const elemAliasKey = gk + '|' + ability;
    if (!ownerlessCfg && Object.prototype.hasOwnProperty.call(ELEM_APP_OWNER_ALIAS, elemAliasKey)) {
      aliasHit = ELEM_APP_OWNER_ALIAS[elemAliasKey];
      rawKey = aliasHit.rawKey;
    }
    let ownerStatus = null;
    if (ownerlessCfg) {
      // 不解析 ownerStatus（保持 null）；源口径统计不动：无状态键仍计 noStatusKey，非空 owner 键仍计 unresolvedStatus
      // （chiori skillDoll 保留在源口径 unresolvedStatus/Samples 里，check/旧测试对账用），剩余待办由
      // unresolvedStatusPending = unresolvedStatus - FromUnresolved 给出（7 无状态键 + 4 未解析）。
      if (rawKey) {
        stat.unresolvedStatus++;
        if (stat.unresolvedStatusSamples.length < 12) stat.unresolvedStatusSamples.push(String(e.character || '') + '/' + rawKey);
        stat.ownerlessActionStartFromUnresolved++;
      }
      else { stat.noStatusKey++; stat.ownerlessActionStartFromNoStatus++; }
    }
    else if (rawKey) {
      const key = statusKeyByGkRaw.get(statusPairKey(gk, rawKey));
      const sid = key !== undefined ? statusKeyId.get(key) : undefined;
      if (sid !== undefined) {
        ownerStatus = sid;
        if (aliasHit) {
          stat.ownerAlias++;
          if (aliasHit.kind === 'host') stat.ownerAliasHost++;
          else stat.ownerAliasGate++;
          stat.ownerAliasItems.push({
            char: String(e.character || ''), gk, ability, raw: rawKey, kind: aliasHit.kind,
            key, tickReference: e.tick_reference || null, tickAction: e.tick_action || null,
            ticks: Array.isArray(e.tick_offsets) ? e.tick_offsets.slice() : null,
            firstOffsetFrames: e.first_offset_frames === null || e.first_offset_frames === undefined ? null : (num(e.first_offset_frames) | 0),
            why: aliasHit.why, src: aliasHit.src,
          });
        }
      }
      else {
        stat.unresolvedStatus++;
        if (stat.unresolvedStatusSamples.length < 12) stat.unresolvedStatusSamples.push(String(e.character || '') + '/' + rawKey);
      }
    } else stat.noStatusKey++;
    const tag = String(e.icd_tag || '');
    const group = String(e.icd_group || '');
    let icdIdx = null;
    if (tag && group) {
      const x = RX_ICD_IDX.get(tag + '\u0000' + group);
      if (x !== undefined) icdIdx = x;
      else {
        stat.unresolvedIcd++;
        if (stat.unresolvedIcdSamples.length < 12) stat.unresolvedIcdSamples.push(String(e.character || '') + '/' + tag + '|' + group);
      }
    } else {
      stat.unresolvedIcd++;
      if (stat.unresolvedIcdSamples.length < 12) stat.unresolvedIcdSamples.push(String(e.character || '') + '/<空 ICD>');
    }
    const elem = elementIndexOf(e.element);
    const trig = String(e.trigger || '');
    const asNum = (v) => (v === null || v === undefined) ? null : (num(v) | 0);
    const row = {
      ownerStatus,
      element: elem,
      durability: num(e.durability),
      icdIdx,
      trigger: trig,
      periodFrames: asNum(e.period_frames),
      firstOffsetFrames: asNum(e.first_offset_frames),
      hitsPerTrigger: e.hits_per_trigger === null || e.hits_per_trigger === undefined ? 1 : (num(e.hits_per_trigger) | 0),
    };
    // v0.26 / Q108：周期 tick 次数/末跳（gcsim-extract v3.8）。只对源行带 tick_offsets 键的 periodic 行追加；
    // 旧数据（源无该键）不写任何 tick 字段 → 引擎自动走旧 first+period 逻辑。
    if (Object.prototype.hasOwnProperty.call(e, 'tick_offsets')) {
      const tickList = Array.isArray(e.tick_offsets) && e.tick_offsets.length ? e.tick_offsets.map((v) => num(v) | 0) : null;
      const groupList = Array.isArray(e.tick_group_offsets) && e.tick_group_offsets.length ? e.tick_group_offsets.map((v) => num(v) | 0) : null;
      const tickRef = String(e.tick_reference || 'status_start');
      row.tickOffsets = tickList;
      row.tickGroupOffsets = groupList;
      row.tickCount = asNum(e.tick_count);
      row.lastTick = asNum(e.last_tick);
      row.tickReference = tickRef;
      row.tickCountKind = e.tick_count_kind ? String(e.tick_count_kind) : null;
      row.tickSource = e.source ? String(e.source) : null;
      row.tickSourceRefs = e.tick_source_refs ? String(e.tick_source_refs) : null;
      row.tickNote = e.tick_note ? String(e.tick_note) : null;
      // tickActionHint（v0.26 / Q108 动作归属提示，非 tick 帧数据）：技能名末尾括号里的动作族（Burst/Skill/Charge/Attack/…）。
      // 仅用于「同一状态被多个动作添加」时筛选 tick 列表：oz-active 由 Q→Oz (Burst) 与 E→Oz (Skill) 添加，
      // 两条 periodic tick 列表分别是 burst 的 [79..610] 与 skill 的 [74..605]；不按动作筛选会把两套都排（旧引擎即如此）。
      // action_start 行的归属动作用源 tick_action（不使用本提示作为归属）。
      {
        const pm = String(ability || '').match(/\(([^()]+)\)\s*$/);
        const word = pm ? String(pm[1]).trim().toLowerCase() : '';
        const hint = ({
          burst: 'burst', skill: 'skill', charge: 'charge', attack: 'attack', plunge: 'plunge',
          dash: 'dash', hold: 'hold', press: 'press', aim: 'aim',
        })[word] || '';
        if (hint) {
          row.tickActionHint = hint;
          stat.tickHintRows++;
        }
      }
      if (tickRef === 'action_start') {
        let act = e.tick_action ? String(e.tick_action) : '';
        if (!act) {
          act = hitmarkActionByKey.get(gk + '|' + ability) || '';
          if (act) stat.tickActionFromHitmarks++;
        }
        row.tickAction = act || null;
      }
      const tickAnchors = Array.isArray(e.tick_anchor_offsets) && e.tick_anchor_offsets.length
        ? e.tick_anchor_offsets.map((v) => num(v) | 0) : null;
      if (tickAnchors) {
        row.tickAnchorOffsets = tickAnchors;
        row.tickAnchorDeltaFrames = asNum(e.tick_anchor_delta_frames);
      }
      stat.tickRows++;
      if (tickList) stat.tickListed++; else stat.tickNull++;
      stat.tickByReference[tickRef] = (stat.tickByReference[tickRef] || 0) + 1;
      if (row.tickCountKind) stat.tickByCountKind[row.tickCountKind] = (stat.tickByCountKind[row.tickCountKind] || 0) + 1;
      if (row.tickSource) stat.tickBySource[row.tickSource] = (stat.tickBySource[row.tickSource] || 0) + 1;
      if (tickAnchors) stat.tickAnchorRows++;
      if (tickRef === 'action_start') {
        if (row.tickAction) stat.tickActionRows++; else stat.tickActionMissing++;
      }
    }
    // v0.25 / D20：动态元素（吸收）条目标记；无已知策略时安全跳过（禁止按占位元素附着）。
    const dynNote = DYNAMIC_NOTE_RE.test(String(e.notes || ''));
    const dynKey = gk + '|' + (rawOwnerKey || rawKey) + '|' + ability;
    const policy = DYNAMIC_ABSORB_POLICY[dynKey] || null;
    // v0.25 / D20 审计：旅行者 aether* / lumine* 经 fxGkOf 合并到同一 gk/状态键，源里男女两份完全相同条目
    // 若不折叠 → 同一状态、同元素、同时点重复施加（冰 E 冰棱 / 草 Q 草灯莲等双倍附着）。
    // 只折叠「同 gk + 同 ability + 同解析状态 + 数值字段全同」的别名重复；同 gk 不同 ability 的多段命中保留。
    const aliasKey = [gk, ability, ownerStatus === null ? 'null' : ownerStatus, elem, num(e.durability),
      icdIdx === null ? '' : icdIdx, trig, row.periodFrames === null ? '' : row.periodFrames,
      row.firstOffsetFrames === null ? '' : row.firstOffsetFrames, row.hitsPerTrigger,
      tag, group, (policy ? 'absorb:' + policy.priority.join(',') : dynNote ? 'skip' : ''),
      row.tickOffsets ? row.tickOffsets.join(',') : '', row.tickReference || '', row.tickAction || ''].join('|');
    if (seenRows.has(aliasKey)) {
      stat.duplicateAlias++;
      if (stat.duplicateAliasSamples.length < 12) stat.duplicateAliasSamples.push(gk + '/' + ability);
      continue;
    }
    seenRows.add(aliasKey);
    if (policy || dynNote) {
      stat.dynamic++;
      if (stat.dynamicSamples.length < 12) stat.dynamicSamples.push(gk + '/' + (rawOwnerKey || rawKey) + '/' + ability);
      if (policy && policy.mode === 'absorb') {
        stat.dynamicAbsorb++;
        row.dynamic = 'absorb';
        row.absorbPriority = policy.priority.slice();
        row.absorbCheckStartFrames = policy.checkStart | 0;
        row.absorbCheckIntervalFrames = policy.checkInterval | 0;
        row.absorbCheckCount = policy.checkCount | 0;
        if (policy.tickFromAbsorb) row.absorbTickFromAbsorb = true;
        row.absorbSource = policy.source;
      } else {
        stat.dynamicSkip++;
        row.dynamic = 'skip';
      }
    }
    // v0.29：ownerless action_start 字段（无 owner 状态、按动作起手/动作 hit 覆盖）。源 tick_* 字段保持原值不动。
    if (ownerlessCfg) {
      const oa = String(ownerlessCfg.anchorAction || '');
      // v0.30：ownerless 扩到普攻段锚点（anchorAction='attack' + normalIndex=N：仅 rec.ni===N 时排）与跨性别镜像登记：
      // mirrorRawChars 内的源行 ownerlessApply='mirror'（同一机制的另一性别偏移，只登记不排；如旅行者 aether* 男帧行）。
      if (ownerlessCfg.mirrorRawChars !== undefined && !Array.isArray(ownerlessCfg.mirrorRawChars)) {
        throw new Error('TL_ELEM_APP ownerless mirrorRawChars 应为数组（' + ownerlessKey + '）');
      }
      const isMirror = Array.isArray(ownerlessCfg.mirrorRawChars)
        && ownerlessCfg.mirrorRawChars.map((s) => String(s)).indexOf(String(e.character || '')) >= 0;
      const baseApply = String(ownerlessCfg.applyVia || 'effect');
      const applyVia = isMirror ? 'mirror' : baseApply;
      if (oa !== 'burst' && oa !== 'skill' && oa !== 'attack') throw new Error('TL_ELEM_APP ownerless anchorAction 非法（' + ownerlessKey + '）：' + oa);
      if (baseApply !== 'hit' && baseApply !== 'effect') throw new Error('TL_ELEM_APP ownerless applyVia 非法（' + ownerlessKey + '）：' + baseApply);
      let normalIndex = 0;
      if (oa === 'attack') {
        normalIndex = Number(ownerlessCfg.normalIndex) | 0;
        if (!(normalIndex >= 1)) throw new Error('TL_ELEM_APP ownerless anchorAction=attack 需 normalIndex≥1（' + ownerlessKey + '）：' + ownerlessCfg.normalIndex);
        if (isMirror && baseApply !== 'effect') throw new Error('TL_ELEM_APP ownerless mirrorRawChars 仅支持 applyVia=effect（' + ownerlessKey + '）');
      } else if (ownerlessCfg.normalIndex !== undefined) {
        throw new Error('TL_ELEM_APP ownerless 非 attack 条目不应带 normalIndex（' + ownerlessKey + '）');
      }
      if (isMirror && (oa !== 'attack' || baseApply !== 'effect')) throw new Error('TL_ELEM_APP ownerless mirrorRawChars 仅支持 attack/effect（' + ownerlessKey + '）');
      const offsOf = (arr) => (Array.isArray(arr) && arr.length ? arr.map((v) => num(v) | 0) : null);
      const baseOffs = offsOf(ownerlessCfg.offsets);
      let byHold = null;
      if (ownerlessCfg.offsetsByHold && typeof ownerlessCfg.offsetsByHold === 'object') {
        byHold = {};
        for (const k of Object.keys(ownerlessCfg.offsetsByHold).sort((a, b) => Number(a) - Number(b))) {
          const arr = offsOf(ownerlessCfg.offsetsByHold[k]);
          if (!arr) throw new Error('TL_ELEM_APP ownerless offsetsByHold 非法（' + ownerlessKey + '.' + k + '）');
          byHold[String(Number(k) | 0)] = arr;
        }
        if (!Object.keys(byHold).length) byHold = null;
      }
      let anchorOffs = baseOffs;
      if (!anchorOffs && !byHold) {
        // 未显式给偏移时：取源值（仅限源 tick_reference=action_start 的 tick 列表，或单跳 first_offset_frames=相对起手）。
        if (Array.isArray(e.tick_offsets) && e.tick_offsets.length && String(e.tick_reference || '') === 'action_start') anchorOffs = e.tick_offsets.map((v) => num(v) | 0);
        else if (e.first_offset_frames !== null && e.first_offset_frames !== undefined) anchorOffs = [num(e.first_offset_frames) | 0];
      }
      if (!anchorOffs && byHold) anchorOffs = byHold['0'] || null;
      if (!anchorOffs) throw new Error('TL_ELEM_APP ownerless 缺偏移（' + ownerlessKey + '）：需 offsets / offsetsByHold，或源 action_start tick/first_offset_frames');
      // 源 action_start 行若带 tick_action，必须与 anchorAction 一致（防锚点漂移）。
      if (String(e.tick_reference || '') === 'action_start' && e.tick_action && String(e.tick_action) !== oa) {
        console.warn('⚠ TL_ELEM_APP ownerless ' + ownerlessKey + '：源 tick_action=' + String(e.tick_action) + ' ≠ anchorAction=' + oa);
      }
      // 单跳 first_offset_frames 应等于 anchor 首跳（chiori 源是 spawn 基准、不走此校验）。
      const firstSrc = e.first_offset_frames === null || e.first_offset_frames === undefined ? null : (num(e.first_offset_frames) | 0);
      if (firstSrc !== null && String(e.tick_reference || '') === 'action_start' && anchorOffs[0] !== firstSrc && !byHold) {
        console.warn('⚠ TL_ELEM_APP ownerless ' + ownerlessKey + '：anchor 首跳=' + anchorOffs[0] + ' ≠ 源 first_offset_frames=' + firstSrc);
      }
      row.ownerlessAction = 'action_start';
      row.char = gkToEditorForElemApp.get(gk) || String(e.character_zh || '');
      row.anchorAction = oa;
      if (normalIndex > 0) row.anchorNormalIndex = normalIndex;
      row.ownerlessApply = applyVia;
      row.anchorTickOffsets = anchorOffs;
      if (byHold) row.anchorTickOffsetsByHold = byHold;
      row.ownerlessWhy = String(ownerlessCfg.why || '');
      row.ownerlessSrc = String(ownerlessCfg.src || '');
      stat.ownerlessActionStart++;
      if (applyVia === 'mirror') stat.ownerlessGenderMirrors++;
      else if (applyVia === 'hit') stat.ownerlessHitCovered++;
      else stat.ownerlessScheduled++;
      stat.ownerlessActionStartItems.push({
        char: row.char, rawChar: String(e.character || ''), gk, ability, anchorAction: oa, normalIndex: normalIndex || null, applyVia,
        offsets: anchorOffs.slice(), offsetsByHold: byHold,
        ownerStatusKey: String(e.owner_status_key || ''), tickReference: e.tick_reference || null, tickAction: e.tick_action || null,
        why: row.ownerlessWhy, src: row.ownerlessSrc,
      });
    }
    table.push(row);
    stat.byTrigger[trig] = (stat.byTrigger[trig] || 0) + 1;
    stat.byElement[elem] = (stat.byElement[elem] || 0) + 1;
  }
  stat.total = table.length;
  stat.mappedStatus = table.filter((r) => r.ownerStatus !== null).length;
  stat.noStatusKeyPending = stat.noStatusKey - stat.ownerlessActionStartFromNoStatus;
  stat.unresolvedStatusPending = stat.unresolvedStatus - stat.ownerlessActionStartFromUnresolved;
  return { table, stat };
}

const rxMechBuilt = buildRxMech();
const TL_RX_MECH = rxMechBuilt.table;
const rxMechStat = rxMechBuilt.stat;
const elemAppBuilt = buildElemApp();
const TL_ELEM_APP = elemAppBuilt.table;
const elemAppStat = elemAppBuilt.stat;

// ---------- 8.10 v0.21 / Q78：普通攻击“不会在自身 hitmark 被立即取消”的例外表（TL_NORMAL_CANCEL_LOCK） ----------
// 用户口径（游戏机制，不是 gcsim）：普通攻击进行中收到**非普攻/重击/移动**的指令（E/Q/跳跃/冲刺/下落…）时，
// 游戏会**立即取消**当前普攻——即便还没到第一个 hitmark。唯一例外是 gcsim 提取的
// data/normal_cancel_anomalies.csv 列出的普攻：这些行的“后续动作取消帧”（to_next）不等于该普攻自身的
// snapshot hitmark（delta≠0，正=取消帧晚于 hitmark，负=早于），说明它们**不会在自身 hitmark 时被立即取消**，
// 引擎要继续按数据帧表 f[cancel] 走「取消窗口前缓冲、到帧才取消」。
// 保守口径：CSV 的 variant 有 4 组多 variant 差异（normal / normal|asf=* / normal|status=* / charge|status=* 等），
// 因此按 **(角色, normal_index)** 整组锁定——只要 CSV 有任意一行提到该普攻就锁，不做 variant 级细分。
// 输出：TL_NORMAL_CANCEL_LOCK = { '角色中文名': [normalIndex…] }（角色名升序 / 数组升序，完全确定性）。
// 引擎只读该表；缺失 / 空表时关闭“立即取消”特性（fixture 与旧数据行为不变）。
const normalCancelAnomaliesPath = path.join(GCSIM, 'normal_cancel_anomalies.csv');
const tlNormalCancelLock = {};
const normalCancelLockStat = { chars: 0, pairs: 0, rows: 0 };
{
  const gkToEditor = new Map();
  for (const [name, gk] of editorToGk) if (!gkToEditor.has(gk)) gkToEditor.set(gk, name);
  // 旅行者：gcsim gk lumine<elem>（以及旧提取里的 aether<elem>）→ 编辑器隐藏条目名「旅行者（X）」
  // （与上面“8. 处理角色”的 TL_TRAVELER 同口径；当前 CSV 没有旅行者行，但表结构保持可覆盖）。
  for (const elNo of [1, 2, 3, 4, 5, 6, 7]) {
    const hidden = '旅行者（' + TRAVELER_ELEM_ZH[elNo] + '）';
    gkToEditor.set('lumine' + TRAVELER_ELEM[elNo], hidden);
    gkToEditor.set('aether' + TRAVELER_ELEM[elNo], hidden);
  }
  const lockByChar = new Map();     // 编辑器角色名 -> Set(normal_index)
  const unmatched = [];             // 映射到角色但数据里没有该 ni 的 attack 变体（数据漂移，打警告但按保守口径照锁）
  const dropped = [];               // 无法映射到编辑器角色的行（gk / 非法 normal_index）
  if (fs.existsSync(normalCancelAnomaliesPath)) {
    const anomalyRows = readCsv(normalCancelAnomaliesPath);
    for (const r of anomalyRows) {
      normalCancelLockStat.rows++;
      const gk = String(r.character || '');
      const ni = parseInt(r.normal_index, 10);
      const nameZh = nameByKey.get(gk) ? String(nameByKey.get(gk).name_zh || '') : '';
      const editorName = gkToEditor.get(gk) || (nameZh && editorNames.has(nameZh) ? nameZh : '');
      if (!editorName || !tlChars[editorName] || !isFinite(ni) || ni <= 0) {
        dropped.push(gk + '#' + (r.normal_index || ''));
        continue;
      }
      if (!lockByChar.has(editorName)) lockByChar.set(editorName, new Set());
      lockByChar.get(editorName).add(ni | 0);
    }
    // 角色名按 UTF-16 码元升序（不用 localeCompare：保证任何 Node/ICU 环境下产物逐字节确定）
    const names = [...lockByChar.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const list = [...lockByChar.get(name)].sort((a, b) => a - b);
      tlNormalCancelLock[name] = list;
      normalCancelLockStat.pairs += list.length;
      // 数据对账：被锁的 (角色, normal_index) 必须能在 TL_ACTIONS 里找到对应普攻变体（找不到=数据漂移）。
      const variants = tlChars[name].actions || [];
      for (const ni of list) {
        const hit = variants.some((idx) => {
          const a = tlActions[idx];
          return a && a.a === 'attack' && (a.ni | 0) === ni;
        });
        if (!hit) unmatched.push(name + '#' + ni);
      }
    }
    normalCancelLockStat.chars = names.length;
    if (dropped.length) {
      console.warn('⚠ normal_cancel_anomalies.csv：' + dropped.length + ' 行无法映射到编辑器角色/普攻（已跳过）：' +
        dropped.slice(0, 8).join('、') + (dropped.length > 8 ? ' …' : ''));
    }
    if (unmatched.length) {
      console.warn('⚠ 普通攻击立即取消例外表：' + unmatched.length + ' 个 (角色, normal_index) 在 TL_ACTIONS 里没有对应普攻变体：' +
        unmatched.slice(0, 8).join('、') + (unmatched.length > 8 ? ' …' : ''));
    }
  } else {
    console.warn('⚠ 找不到 ' + normalCancelAnomaliesPath + '：TL_NORMAL_CANCEL_LOCK 写空表 {}（引擎关闭“普攻立即取消”特性）');
  }
}

// ---------- P3 / §1.1：TL_RES 落盘 + §1.5 stats.resources ----------
// TL_RES.chars 是 [[resIdx, max, init], ...]；init 同时写进 stats.resources.init（供 UI/tooltip）。
const TL_RES = { names: TL_RES_NAMES, chars: TL_RES_CHARS };
const resInit = {};
for (const [charName, list] of Object.entries(TL_RES_CHARS)) {
  resInit[charName] = {};
  for (const [ri, , init] of list) resInit[charName][TL_RES_NAMES[ri]] = init;
}

// ---------- v0.29 / 姿态内普攻连段（TL_STANCE_ATTACK）：赛诺 cyno-q 5 连 / 克洛琳德 clorinde-night-watch 3 连 ----------
// 数据里这些姿态普攻变体的 ni 全为 1（提取时按普通连段编号），core 旧逻辑按 ni 选 → 首击取到文件靠前的
// Pactsworn 3（al=36）/ Swift Hunt 1（al=17）、第 2 击起落回物理 Normal。gcsim 实际用姿态内独立计数器：
//   · 赛诺：normalBCounter 0..4（cyno/attack.go:128-186；attackBHitmarks={{12},{14},{18},{5,14},{40}}、
//     Al=al36/41/35/62/28 对应 normalBCounter=3/2/1/4/0），burst 中 AdvanceNormalIndex 到 5 归 0（cyno.go:59-70）；
//   · 克洛琳德：normalSCounter 0..2（clorinde/attack.go:119-175；skillAttackHitmarks={8,8,9}；al18/17/20 对应
//     SC0/SC1/SC2），state 内 AdvanceNormalIndex 到 3 归 0（clorinde.go:52-60）。
// 非普攻动作/换人归 0（pkg/core/player/exec.go:168-170 ResetAllNormalCounter → ResetNormalCounter）。
// 引擎侧 `lastAttackStreak`（连续普攻数；非普攻/换人归 0）= 姿态内攻击序号 → core `_pickVariant` 按
// streak % seq.length 选；不按 ni（ni 仍推进到姿态内序号 idx+1）。
// 输出行：{ c, status, source, seq:[{al, sc?}] }；sc 为状态索引数组（与 TL_ACTIONS[].sc 同口径），仅 al 在 attack
// 变体中重复时写（赛诺 al=28：Pactsworn sc=[[cyno-q]] vs 物理 sc=[[]]）。每项必须在 TL_ACTIONS 中唯一匹配，否则报错退出。
const STANCE_ATTACK_RULES = [
  { c: '赛诺', status: 'cyno-q', source: 'cyno/attack.go:128-186; cyno.go:59-70',
    seq: [{ al: 28, sc: [['cyno-q']] }, { al: 35 }, { al: 41 }, { al: 36 }, { al: 62 }] },
  { c: '克洛琳德', status: 'clorinde-night-watch', source: 'clorinde/attack.go:119-175; clorinde.go:52-60',
    seq: [{ al: 18 }, { al: 17 }, { al: 20 }] },
  // v0.30 / variant30：基尼奇 NS 内普攻 = Loop Shot 0/1（kinich/attack.go:74-105,112-166；kinich.go:69-86,139-149）。
  //   NS 加持 kinich::nightsoul-blessing 内按 normalSCounter 0↔1 循环（skillHitNum=2；N3 起不是普通 N3/N4，而是 Loop Shot 0）；
  //   非普攻/换人归 0（exec.go:168-170；onExitField→cancelNightsoul）；NS 到期/换人后回普通 Normal（NormalCounter 不随 NS 推进）。
  //   两行 al=53 同 sc → item.hmAbil（TL_ABILITIES 前缀）消歧；keepNormalCounter：NS 内 rec.ni 仅供显示，不写 normalCounter。
  { c: '基尼奇', status: 'kinich::nightsoul-blessing', source: 'kinich/attack.go:74-105,112-166; kinich.go:69-86,139-149',
    keepNormalCounter: true,
    seq: [{ al: 53, hmAbil: 'Loop Shot 0' }, { al: 53, hmAbil: 'Loop Shot 1' }] },
  // v4.2 / 39 组逐项复核：妮露 Sword Dance 三段（nilou/attack.go:58-82 + skill.go:147-258）。
  //   Attack：pirouette 激活 → Pirouette(Dance)→SwordDance(s)；否则 lunarprayer 激活 → SwordDance(s)；否则普通 N1 al24。
  //   SwordDance 读独立 Tag(skillStep)（E 施放归0；每次 SwordDance 命中后 AdvanceSkillIndex 0→1→2→0，:201-258, :339），
  //   不推进 NormalCounter、不因冲刺/跳跃/其他非普攻动作归 0；仅再次 E / 换人归 0（:119, :339；onExitField）。
  //   数据：al20=Sword Dance 0 / al23=Sword Dance 1 / al60=Luminous Illusion（技能快照里已夹带两状态），不能按 sc 或 ni 选。
  //   statusAny 二选一；seqCounterKey 使用独立持续计数器（不随非普攻清零，resetSeqOnSkill 在 E 起手清零；换人由 core 归 0）。
  { c: '妮露', statusAny: ['pirouette', 'lunarprayer'], source: 'nilou/attack.go:58-82; skill.go:147-258,339',
    seqCounterKey: 'nilouDanceStep', resetSeqOnSkill: true, keepNormalCounter: true,
    seq: [{ al: 20, hmAbil: 'Sword Dance 0' }, { al: 23, hmAbil: 'Sword Dance 1' }, { al: 60, hmAbil: 'Luminous Illusion' }] },
];
const TL_STANCE_ATTACK_ROWS = [];
const stanceAttackStat = {
  chars: 0, rules: 0, seq: [],
  source: 'gcsim internal/characters/{cyno,clorinde,kinich,nilou}/attack.go + {cyno,clorinde,kinich}.go + nilou/skill.go；计数器/重置口径 pkg/core/player/exec.go:168-170；数据=TL_ACTIONS（姿态普攻变体 ni 全为 1，按姿态内计数器选段）；v0.30 加基尼奇 Loop Shot 0/1（hmAbil 消歧、keepNormalCounter）；v4.2 加妮露 Sword Dance 0/1/Luminous Illusion（statusAny、独立 skillStep 持续计数器）',
};
for (const rule of STANCE_ATTACK_RULES) {
  const needStatusKeys = Array.isArray(rule.statusAny) ? rule.statusAny : [rule.status];
  for (const sk of needStatusKeys) {
    if (statusKeys.indexOf(sk) < 0) throw new Error('[TL_STANCE_ATTACK] 状态键不存在：' + sk + '（' + rule.c + '）');
  }
  const seq = [];
  for (let i = 0; i < rule.seq.length; i++) {
    const item = rule.seq[i];
    const need = Array.isArray(item.sc) ? item.sc.map((set) => set.map((k) => {
      const idx = statusKeys.indexOf(String(k));
      if (idx < 0) throw new Error('[TL_STANCE_ATTACK] seq.sc 状态键不存在：' + k + '（' + rule.c + '#' + i + '）');
      return idx;
    })) : null;
    // v0.30：item.hmAbil = 选中变体 hm 任一 ability 以该前缀开头（同 al 同 sc 的姿态变体消歧，如基尼奇 al=53 Loop Shot 0/1）。
    const hmAbil = item.hmAbil ? String(item.hmAbil) : '';
    const hit = tlActions.filter((v) => v.c === rule.c && v.a === 'attack' && (v.al | 0) === (item.al | 0)
      && (!need || need.some((req) => (v.sc || []).some((set) => Array.isArray(set) && req.every((si) => set.includes(si)))))
      && (!hmAbil || (v.hm || []).some((h) => String(tlAbilities[h[2]] || '').startsWith(hmAbil))));
    if (hit.length !== 1) {
      throw new Error('[TL_STANCE_ATTACK] seq 项无法唯一匹配 TL_ACTIONS：' + rule.c + '#' + i + ' al=' + item.al
        + ' 命中 ' + hit.length + ' 条' + (hit.length > 1 ? '（需用 sc/hmAbil 消歧）' : ''));
    }
    const seqItem = { al: item.al | 0 };
    if (need) seqItem.sc = need;
    if (hmAbil) seqItem.hmAbil = hmAbil;
    seq.push(seqItem);
  }
  const outRow = { c: rule.c, source: rule.source, seq };
  if (Array.isArray(rule.statusAny)) outRow.statusAny = rule.statusAny.slice();
  else outRow.status = rule.status;
  if (rule.seqCounterKey) outRow.seqCounterKey = rule.seqCounterKey;
  if (rule.resetSeqOnSkill) outRow.resetSeqOnSkill = true;
  // v0.30：keepNormalCounter（基尼奇）= 姿态内普攻不推进 normalCounter（仅 rec.ni 显示/锁沿用姿态内序号）。
  if (rule.keepNormalCounter) outRow.keepNormalCounter = true;
  TL_STANCE_ATTACK_ROWS.push(outRow);
  stanceAttackStat.chars++;
  stanceAttackStat.rules++;
  stanceAttackStat.seq.push([rule.c, seq.length]);
}

// ---------- v0.30 / 杜林黑白重按互删数据化（TL_ACTION_VARIANT_STATUS_REMOVE） ----------
// v0.29 的 core 兜底表 TL_ACTION_VARIANT_STATUS_REMOVE_FALLBACK 迁入数据并保留为旧数据/fixture 兜底；两处同内容。
// 源码：durin/skill.go:90-94（skillRecastWhite：DeleteStatus(window)+DeleteStatus(blackKey=denial-of-darkness)+AddStatus(whiteKey=confirmation-of-purity)）
//       durin/skill.go:127-130（skillRecastBlack：DeleteStatus(window)+DeleteStatus(whiteKey=confirmation-of-purity)+AddStatus(blackKey=denial-of-darkness)）
//       durin/attack.go:45-48（窗口 skillWindowKey 激活时普攻改走 skillRecastBlack）；durin.go:56-60（窗口内 E 恒 ready）。
// 变体证据（本数据）：白重按 skill al=83（p=''，sc=[[durin-essential-transformation]]、ef 仅加 confirmation-of-purity=135/1800f）；
//   黑重按 attack ni=1 al=67（sc=[[durin-essential-transformation]]、ef 仅加 denial-of-darkness=130/1800f）。
// 生成时逐行核对：变体唯一匹配 + sc 要求窗口状态 + ef 施加“己方状态(adds)”且不含“待删对方状态(statuses)”，
// 否则报错退出（防止数据漂移后表悄悄失效）。输出行：{ c, action, ni?, variants:[al], statuses:[key], src }。
const ACTION_VARIANT_STATUS_REMOVE_RULES = [
  { c: '杜林', action: 'skill', variants: [83], statuses: ['denial-of-darkness'], adds: 'confirmation-of-purity', window: 'durin-essential-transformation',
    src: 'durin/skill.go:90-94（skillRecastWhite：DeleteStatus(window)+DeleteStatus(blackKey=denial-of-darkness)+AddStatus(whiteKey=confirmation-of-purity)）；skill al=83 sc=[[durin-essential-transformation]] ef 仅加 confirmation' },
  { c: '杜林', action: 'attack', ni: 1, variants: [67], statuses: ['confirmation-of-purity'], adds: 'denial-of-darkness', window: 'durin-essential-transformation',
    src: 'durin/skill.go:127-130（skillRecastBlack：DeleteStatus(window)+DeleteStatus(whiteKey=confirmation-of-purity)+AddStatus(blackKey=denial-of-darkness)）；attack.go:45-48 窗口内普攻→黑重按；attack ni=1 al=67 sc=[[durin-essential-transformation]] ef 仅加 denial' },
];
const ACTION_VARIANT_STATUS_REMOVE_ROWS = [];
const actionVariantStatusRemoveStat = {
  rows: 0, chars: [], actions: [], statuses: [],
  note: 'v0.30：杜林黑白重按互删数据化（角色+动作+选中变体 al(+ni) → 删互斥状态，reason=action；先删后加，同源码顺序）。白重按 skill al=83 删 denial-of-darkness；黑重按 attack ni=1 al=67 删 confirmation-of-purity。core tlCoreActionVariantStatusRemoveRows() 优先读本表；旧数据/fixture 缺表时回退 v0.29 兜底表（同内容）。',
};
for (const rule of ACTION_VARIANT_STATUS_REMOVE_RULES) {
  const idxOf = (k, what) => {
    const i = statusKeys.indexOf(String(k));
    if (i < 0) throw new Error('[TL_ACTION_VARIANT_STATUS_REMOVE] ' + what + ' 状态键不存在：' + k + '（' + rule.c + ' ' + rule.action + '）');
    return i;
  };
  const winIdx = idxOf(rule.window, 'window');
  const addIdx = idxOf(rule.adds, 'adds');
  const rmIdx = rule.statuses.map((k) => idxOf(k, 'statuses'));
  const hits = tlActions.filter((v) => v.c === rule.c && v.a === rule.action
    && (rule.variants || []).some((al) => (v.al | 0) === (al | 0))
    && (rule.ni === undefined || (v.ni | 0) === (rule.ni | 0)));
  if (hits.length !== 1) {
    throw new Error('[TL_ACTION_VARIANT_STATUS_REMOVE] 变体无法唯一匹配 TL_ACTIONS：' + rule.c + ' ' + rule.action
      + ' al=' + JSON.stringify(rule.variants) + (rule.ni !== undefined ? ' ni=' + rule.ni : '') + ' 命中 ' + hits.length + ' 条');
  }
  const v = hits[0];
  if (!(v.sc || []).some((g) => Array.isArray(g) && g.includes(winIdx))) {
    throw new Error('[TL_ACTION_VARIANT_STATUS_REMOVE] 变体 sc 未要求窗口状态 ' + rule.window + '：' + rule.c + ' ' + rule.action + ' al=' + v.al);
  }
  if (!(v.ef || []).some((x) => (x[0] | 0) === addIdx)) {
    throw new Error('[TL_ACTION_VARIANT_STATUS_REMOVE] 变体 ef 未施加己方状态 ' + rule.adds + '：' + rule.c + ' ' + rule.action + ' al=' + v.al);
  }
  if ((v.ef || []).some((x) => rmIdx.includes(x[0] | 0))) {
    throw new Error('[TL_ACTION_VARIANT_STATUS_REMOVE] 变体 ef 已含待删状态 ' + JSON.stringify(rule.statuses) + '，无需本表：' + rule.c + ' ' + rule.action + ' al=' + v.al);
  }
  const row = { c: rule.c, action: rule.action };
  if (rule.ni !== undefined) row.ni = rule.ni | 0;
  row.variants = (rule.variants || []).map((al) => al | 0);
  row.statuses = rule.statuses.slice();
  row.src = rule.src;
  ACTION_VARIANT_STATUS_REMOVE_ROWS.push(row);
  actionVariantStatusRemoveStat.rows++;
  if (!actionVariantStatusRemoveStat.chars.includes(rule.c)) actionVariantStatusRemoveStat.chars.push(rule.c);
  if (!actionVariantStatusRemoveStat.actions.includes(rule.action)) actionVariantStatusRemoveStat.actions.push(rule.action);
  for (const k of rule.statuses) if (!actionVariantStatusRemoveStat.statuses.includes(k)) actionVariantStatusRemoveStat.statuses.push(k);
}

// ---------- v4.2 / 最终元数据回收（动态 overlay 之后） ----------
// 状态字典/累计统计在构建期先算好；随后莉奈娅 overlay 会追加状态（linnea-standard-power）并原位替换旧 E
// （旧 E 的空/非空 hm 被移除，ultimate 加的是空 hm 动作）。因此这里按最终 statusKeys/tlActions 回收统计，
// 不靠放宽校验：statusNaming 四类/via 六类仍须等于最终状态数；hxd 各项按最终 TL 数组重算，合成候选单独显式计数。
{
  const namedTotal = Number(statusNaming.name.total) || 0;
  const dynamicDelta = statusKeys.length - namedTotal;
  if (dynamicDelta > 0) {
    // 当前仅 linnea-standard-power：源码确认的手工状态条目，按「效果名/key 证据」计入 effect + via.key。
    statusNaming.name.total = namedTotal + dynamicDelta;
    statusNaming.name.effect = (Number(statusNaming.name.effect) || 0) + dynamicDelta;
    statusNaming.via.key = (Number(statusNaming.via.key) || 0) + dynamicDelta;
  }
  if (dynamicDelta < 0) throw new Error('statusNaming.total 大于最终状态数，统计异常：' + namedTotal + ' > ' + statusKeys.length);
  let finalSlots = 0, finalWithData = 0, finalHxdVariants = 0, finalSynVariants = 0, finalSynHits = 0;
  const finalHxdChars = new Set();
  const finalSynSources = [];
  const finalHalts = {};
  for (const a of tlActions) {
    finalSlots += (a.hm || []).length;
    if (a.hxd === undefined) continue;
    finalHxdVariants++;
    finalHxdChars.add(a.c);
    if (a.hxdSyn !== undefined) {
      finalSynVariants++;
      const sy = String(a.hxdSyn);
      if (!finalSynSources.includes(sy)) finalSynSources.push(sy);
    }
    for (const x of a.hxd) {
      if (x === null) continue;
      finalWithData++;
      if (a.hxdSyn !== undefined) finalSynHits++;
      const halt = Number(x[2]) || 0;
      if (halt > 0) finalHalts[halt] = (finalHalts[halt] || 0) + 1;
    }
  }
  hxdStat.hitmarks = finalSlots;
  hxdStat.withData = finalWithData;
  hxdStat.variants = finalHxdVariants;
  hxdStat.chars = finalHxdChars;
  hxdStat.halts = finalHalts;
  hxdStat.syntheticVariants = finalSynVariants;
  hxdStat.syntheticHitmarks = finalSynHits;
  hxdStat.syntheticSources = finalSynSources;
  hxdStat.noV36 = Math.max(0, finalSlots - finalWithData - (Number(hxdStat.noIcdIdx) || 0));
  hxdStat.hitlagMissing = Math.min(finalWithData, Math.max(0, Number(hxdStat.hitlagMissing) || 0));
  // hitlag 字段是否存在无法从最终 hxd 元组反推；沿用累计的 missing 数，其余有数据槽位均视为含字段。
  hxdStat.hitlagFields = Math.max(0, finalWithData - hxdStat.hitlagMissing);
}

const stats = {
  chars: Object.keys(tlChars).length,
  actions: tlActions.length,
  statuses: statusKeys.length,
  withTimeline: editorChars.filter((c) => (c.name === '旅行者'
    ? Object.keys(tlTraveler).length === 7
    : editorToGk.has(c.name))).length,
  noTimeline: noTimeline.length,
  enemyDrops: tlEnemyDrops.n,
  fxHitmarks: fxBuilt.stat,
  // v0.23 / Q92 元素反应数据层：各表规模 / 逐 hit hxd 覆盖率 / 映射失败计数 / check 断言数对账。
  // 数据语义见 历史数据契约；引擎规则见 历史设计文档 §5.11。
  reactions: {
    icd: icdStat,
    rxConst: rxConstStat,
    rxMech: rxMechStat,
    elemApp: elemAppStat,
    hxd: {
      hitmarks: hxdStat.hitmarks,
      withData: hxdStat.withData,
      coverage: hxdStat.hitmarks ? Number((hxdStat.withData / hxdStat.hitmarks).toFixed(4)) : 0,
      noV36: hxdStat.noV36,
      noIcdIdx: hxdStat.noIcdIdx,
      variants: hxdStat.variants,
      chars: hxdStat.chars.size,
      hitlagFields: hxdStat.hitlagFields,
      hitlagMissing: hxdStat.hitlagMissing,
      halts: hxdStat.halts,
      consCleared: hxdStat.consCleared,
      syntheticVariants: hxdStat.syntheticVariants,
      syntheticHitmarks: hxdStat.syntheticHitmarks,
      syntheticSources: hxdStat.syntheticSources,
      note: 'hxd 与 hm 等长；元素 null 或 [icdIdx,durabApplied,haltFrames,factor,flags]。' +
        'hitlag 字段缺失（gcsim-extract 尚未追加或该 hit 未观测）时 haltFrames/factor=0，不编造；' +
        '命座差分替换 hitmarks 时整表清空 hxd 为 null（命座差分没有逐 hit 附着数据）。' +
        'hxdSyn 标记的合成候选（沃雅妮莎 BurstState N1 al28）不参与旧 raw hit_application 逐 hit 对账；其余行口径不变。',
    },
    check: {
      assertions: RX_CHECK_ASSERTIONS,
      source: 'tools/check_timeline_data.mjs「元素反应数据（v0.23 / Q92）」小节；check 实算断言条数并与本值对账',
    },
  },
  // v0.35 六项真实缺帧（稳定候选目录 + SHA256 清单）；TL 动作行带 v035 元数据供追溯/正反例测试。
  v035Gaps: {
    source: 'gcsim-extract/data/special_mechanics/v035（PROMOTION_MANIFEST status=stable_curated）',
    manifestSha256: v035GapStat.manifestSha256,
    files: v035GapStat.files,
    added: v035GapStat.added,
    patched: v035GapStat.patched,
    removed: v035GapStat.removed,
    limits: [
      'Prune 初始 E 的窗口状态来自受控 Pyro aura 下真实 swirl；TL 无敌人 aura 条件，近似为 E 动作命中时间线加窗（非通用保证）。',
      'Columbina 只建 Dew>0/消耗的最小内部账本；完整 VerdantDew(moonridge+verdant,18s/上限3/A4触发) 未建模，Bloom 后续反应伤害不入自身 hitmarks。',
      'Varka 只建 sturm-und-drang + 队伍可转化元素(火水雷冰) + 2 special charges(660f/次) 最小状态；非 Azure skillCharge(al81/67) 未实测，不作候选。',
      'Freminet 只用 C0 无 burst：NA 每次+1 stack、上限4；burst 时 NA +2 与 Lv4 粒子数变化未测。',
      'Furina 只建模 arkhe Ousia↔Pneuma 切换（Charge+34）；Pneuma Singer 治疗不入 TL 事件，C6 未测。',
      '新增候选 hxd 为相邻同族 raw hit 模板继承（hitlag/ICD 未在候选中实测），统一 hxdSyn 标记，checker 仅做结构与 ICD 合法性校验。',
    ],
  },
  // 状态中文名覆盖率（历史进展记录 §3 P3）：effect=来自天赋/命座文本的效果名，talent=回退天赋名，
  // cons=命座名（raw key 带 cN），char=连天赋名都没有的兜底；四者相加 = statuses。
  // via（v0.13 / Q54；v0.18 新增 near）：名称证据档计数
  // （strict/relaxed/weak=Q54 三档采信，near=规则2 近邻容差档，fallback=非时长匹配来源，
  //   含回退天赋名/角色名/命座名/类别名/内置冷却），五者相加 = statuses。
  statusNaming: {
    total: statusNaming.name.total,
    effect: statusNaming.name.effect,
    talent: statusNaming.name.talent,
    cons: statusNaming.name.cons,
    char: statusNaming.name.char,
    durMismatch: heuristic.durMismatch,
    source: statusNaming.source,
    via: {
      strict: statusNaming.via.strict || 0,
      relaxed: statusNaming.via.relaxed || 0,
      weak: statusNaming.via.weak || 0,
      near: statusNaming.via.near || 0,
      key: statusNaming.via.key || 0,
      fallback: statusNaming.via.fallback || 0,
    },
    tolerance: { strict: NAME_TOL.strict, relaxed: NAME_TOL.relaxed, weak: NAME_TOL.weak, near: NEAR_TOL, rule5Dev: RULE5_DEV_TOL },
    maxCdStartDelay: maxCdExact.max,
    // v0.14 / Q56 新增统计：英文对照命中数 / 通用持续时间数 / 键名冲突数 / 分类变化数（另附双 E/Q 词条数）
    enMatch: statusNaming.extra.enMatch,
    genericDuration: statusNaming.extra.genericDuration,
    keyConflict: statusNaming.extra.keyConflict,
    catChanges: statusNaming.extra.catChanges,
    dualCombat: statusNaming.extra.dualCombat,
    // 分类变化总数（v0.14 收尾）：键硬分类 + 双E/Q + 英文对照改挂
    catChangeTotal: statusNaming.extra.catChangeTotal,
    catChangeBreakdown: {
      hardKey: statusNaming.extra.catChanges,
      dual: statusNaming.extra.dualCombat,
      en: statusNaming.extra.englishCatMove,
    },
    keyEnThresholds: { minScore: KEY_EN.MIN_SCORE, margin: KEY_EN.MARGIN, exact: KEY_EN.EXACT },
    // v0.18 用户人工复核口径：规则1 召唤物裁决 / 规则2 近邻容差 / 规则5 转其他 / 规则6 无需复核
    rule1: statusNaming.extra.rule1,
    nearMiss: statusNaming.extra.nearMiss,
    rule5: statusNaming.extra.rule5,
    noReview: statusNaming.extra.noReview,
    convertedOther: statusNaming.extra.convertedOther,
    // v0.18 用户复核确认覆盖表（tools/timeline_name_overrides.json）
    userConfirmed: statusNaming.extra.userConfirmed,
    userPending: statusNaming.extra.userPending,
    // v0.21 收尾：用户明确确认「转其他、不显示」的条数（otherEntries；计入 convertedOther）
    userOther: statusNaming.extra.userOther,
    otherMismatch: statusNaming.extra.otherMismatch.map((x) => ({ key: x.key, role: x.role, beforeCat: x.beforeCat, afterCat: x.afterCat })),
    overrideChanged: statusNaming.extra.overrideChanged,
    overrideMismatch: statusNaming.extra.overrideMismatch.map((x) => ({ key: x.key, role: x.role, beforeCat: x.beforeCat, beforeName: x.beforeName, afterCat: x.afterCat, afterName: x.afterName })),
    // 用户第四轮复核：状态键硬证据统计（a1/a4 强证据 / C1–C6 扩展扫描命中 / 状态键 token ↔ 英文正文）
    keyEvidence: {
      a1a4: statusNaming.extra.a1a4,
      a1a4Same: statusNaming.extra.a1a4Same,
      a1a4Changed: a1a4Records.length - statusNaming.extra.a1a4Same,
      cScanExtended: statusNaming.extra.cScanExtended,
      keyDesc: statusNaming.extra.keyDesc,
    },
    // 显示口径（去掉用户覆盖行）：与复核表结论列一一对应
    display: statusNaming.extra.display,
  },
  // T20 offAxis 标记条数（v0.13 / Q55）：ef 第 6 元素为 1 的条目（引擎保留、增益轴不显示）
  offAxis: offAxisStat,
  // v0.21 / Q78：普通攻击“立即取消”例外表（TL_NORMAL_CANCEL_LOCK）规模（角色数 / (角色,N) 组数 / CSV 行数）。
  // 空表时三项都是 0（引擎据此关闭“普通攻击被非普攻/重击/移动输入立即取消”的特性）。
  normalCancelLock: {
    chars: normalCancelLockStat.chars,
    pairs: normalCancelLockStat.pairs,
    rows: normalCancelLockStat.rows,
  },
  // v0.22 / Q80 数据化：状态时长/结束条件规则（effect_conditions.json → TL_STATUS_RULE_DATA）
  statusRules: {
    total: ruleDataStat.rules,
    subs: ruleDataStat.subs,
    dedup: ruleDataStat.dedup || 0,
    byField: ruleDataStat.byField,
    manual: ruleDataStat.manual,
    missing: ruleDataStat.missing,
    coreDiff: ruleDataStat.coreDiff,
    // v0.24 / Q101：v3.5 换人移除修正（`switch_remove`）全部启用 —— 仅 removeOnSwitch 的子规则不再 deferred。
    // rules/subs = 含 removeOnSwitch 的规则 / 子规则数；onlySubs/onlyKeys = 仅 removeOnSwitch 的子规则（原 v0.23 skipped）；
    // previouslyDeferred = 启用前会被计入 skippedFields 的条数（= onlySubs，用于对账）。
    switchRemove: {
      rules: switchRemoveStat.rules,
      subs: switchRemoveStat.subs,
      onlySubs: switchRemoveStat.onlySubs,
      onlyKeys: switchRemoveStat.onlyKeys,
      previouslyDeferred: switchRemoveStat.previouslyDeferred,
    },
    // v0.24 / Q101 起 skippedFields 只剩「资源未建模 / 人工兜底」类，不再含 removeOnSwitch-only。
    skippedFields: [...ruleDataStat.skippedFields].sort(),
    // v0.25 / §8：refreshOnSkillRecast 登记（**只统计、不改行为**）。
    // recast='refresh'（raw 3：aetherpyro/citlali/luminepyro 的 nightsoul-blessing；映射到 TL 2 键，火主 aether/lumine 同表）
    // 已由数据 effects 的 StatusAdd 刷新语义表达（重按 E 变体自带同一 NS 状态 → T18 刷新=旧段截断+新段），不生成 removeOnSkillRecast；
    // recast='end'（raw 4：恰斯卡/伊法/玛拉妮/希诺宁）已由 gen 写 removeOnSkillRecast，此处并列对账。
    recastRefresh: {
      raw: recastStat.refreshRaw,
      mapped: recastStat.refreshKeys.length,
      keys: recastStat.refreshKeys,
      rawKeys: recastStat.refreshRawKeys,
      byChar: recastStat.refreshByChar,
      note: 'recast="refresh" 由数据 StatusAdd 刷新表达（不生成 removeOnSkillRecast）；只登记统计。',
    },
    recastEnd: {
      raw: recastStat.endRaw,
      mapped: recastStat.endKeys.length,
      keys: recastStat.endKeys,
      rawKeys: recastStat.endRawKeys,
      byChar: recastStat.endByChar,
      note: 'recast="end" 已生成 removeOnSkillRecast（恰斯卡/伊法/玛拉妮/希诺宁）；只对账。',
    },
    note: 'v0.24 / Q101：v3.5 switch_remove 全部启用（机制修正优先，旧 v0.22 黄金基线不作约束）；' +
      'switchForbidden 2 条（恰斯卡 / 伊法）自 v0.25 / Q102 起参与运行时换人判定（持续腾空禁换人）；refreshOnSkillRecast 只登记不改行为。',
  },
  // v0.25 / §8：end_with_status 白名单（effect_conditions.end_conditions → TL_STATUS_END_ACTION；按动作族移除状态）。
  // raw = end_with_status 行数；eventSkipped = target_key 为空/事件类；mapped = target_key 能映射到 TL 状态键（且角色在编辑器表）；
  // unmapped = target_key 有值但映射失败；emitted = 写入 TL_STATUS_END_ACTION 的白名单行数；
  // notWhitelisted = mapped 中未列入白名单（数据已覆盖/需计数时机/收益不足）；excludedCrossTarget = 跨状态行排除清单
  // （guard_other/curated：target_key 取守卫状态而非 DeleteStatus 参数；按 target_key 落地会误删）。
  // 对账：raw = mapped + unmapped + eventSkipped；mapped = emitted + deduped + excludedCrossTarget + notWhitelisted。
  statusEndAction: {
    raw: statusEndActionStat.raw,
    mapped: statusEndActionStat.mapped,
    emitted: statusEndActionStat.emitted,
    deduped: statusEndActionStat.deduped,
    eventSkipped: statusEndActionStat.eventSkipped,
    unmapped: statusEndActionStat.unmapped,
    notWhitelisted: statusEndActionStat.notWhitelisted,
    byChar: statusEndActionStat.byChar,
    whitelist: statusEndActionStat.whitelist,
    excludedCrossTarget: statusEndActionStat.excludedCrossTarget,
    unmappedKeys: statusEndActionStat.unmappedKeys,
    whitelistUnmatched: statusEndActionStat.whitelistUnmatched,
    manualOverrides: statusEndActionStat.manualOverrides,
    note: 'v0.25 / §8：白名单 3 条（迪希雅 dehya-burst←jump、阿蕾奇诺 directive←burst/charge、雷泽 razor-sigil←burst）；' +
      'v0.27 / §8 扩展：22 条 notWhitelisted 中逐条读 gcsim 源码新增 14 行（13 键：chasca/ifa/wanderer 的 *-plunge-available←low_plunge、' +
      'iansan fast-skill、varesa apex-drive/follow-up、klee a1-spark、jahoda shadow-pursuit、lyney-q←skill、charlotte press/hold 标记、' +
      'alyosha hunters-mark、tartaglia riptide、kinich ajaw）；剩余 notWhitelisted 5 条按计数/计时/概率不接（tighnari/sethos/sigewinne/wanderer-a4/citlali）；' +
      'deduped=同键多源行（charlotte 各 2 行、varesa follow-up 2 行）去重后未重复落表的行数；' +
      '7 条 event 类不接；3 条跨状态行（dehya-jump-kick-window/lyney-q-mark/wanderer-a4）因 target_key 取守卫状态而非删除目标被排除。' +
      'v0.26 触发条件审计：人工补充 1 条（杜林 durin-essential-transformation←attack；gen STATUS_END_ACTION_OVERRIDES）；' +
      'manualOverrides 列人工行，不参与 emitted/whitelist 对账（emitted = 数据/白名单行数）。',
  },
  // v0.25 / Q104：TL_HOLD 逐角色 hold 语义重算统计与逐档证据（详见 buildHold / HOLD_SKILL_MODEL 注释）。
  // modelChars = 121 角色按 skill hold 语义分类（stage/boolean/duration/ignore；ignore 含源码不读 hold 与基尼奇；
  //   伊法归 boolean 但 nsConditional：非 NS hold=1 与 tap 全等，档位用于 NS 内长按 E → skillPlunge（Q102 合成变体，依赖 p="hold=1"））；
  // aimChars = 有 aim 档位表的角色；tiersDetail = 每个非 tap 档位（holdMs / frame / 依据 / 旧值）；
  // dropped = 旧有但 Q104 删除的档位；legacy = 旧 Q100 逻辑复算（121 角色 / 141 表 / 330 档），仅用于“与旧值对比”；
  // eHold1000 = BGI 通用 e(hold) 实际按住 1000ms 的落档变化清单（changed / fallToTap / above1000）；
  // approximations = 已登记剩余近似（不声称精确）。
  hold: {
    chars: holdStat.chars,
    tables: holdStat.tables,
    tiers: holdStat.tiers,
    skillTables: holdStat.skillTables,
    aimTables: holdStat.aimTables,
    modelChars: {
      stage: holdStat.modelChars.stage.slice().sort(),
      boolean: holdStat.modelChars.boolean.slice().sort(),
      duration: holdStat.modelChars.duration.slice().sort(),
      ignore: holdStat.modelChars.ignore.slice().sort(),
    },
    aimChars: holdStat.aimChars.slice().sort(),
    tiersDetail: holdStat.tiersDetail.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.a < b.a ? -1 : a.a > b.a ? 1 : a.p < b.p ? -1 : a.p > b.p ? 1 : 0)),
    dropped: holdStat.dropped.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.a < b.a ? -1 : a.a > b.a ? 1 : a.p < b.p ? -1 : a.p > b.p ? 1 : 0)),
    legacy: holdStat.legacy,
    eHold1000: {
      ms: holdStat.eHold1000.ms,
      rule: 'v0.29：BGI e(hold) 实际按住 1000ms → 引擎 _holdTier 取 entry（阶段进入帧）≤1000ms 的最高档（e 点按 → tap）；无 skill 表（源码不读 hold / hold 无独立行为）时 hold → tap（p=""）。旧版按 releaseFrame 证据帧（holdMs）选档，长按档进入帧缩短后落档变化见 changed。',
      changed: holdStat.eHold1000.changed.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0)),
      fallToTap: holdStat.eHold1000.fallToTap.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0)),
      above1000: holdStat.eHold1000.above1000.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.p < b.p ? -1 : 1)),
    },
    approximations: [
      {
        id: 'release-threshold-semantics',
        affects: '全部 hold 档（aim 除外）',
        desc: 'v0.29（用户 2026-12-16 规则 B）：阶段进入时间 entry 与命中证据解耦 —— duration 模型（hold 为时长语义，gcsim 有对应参数）保留首 hitmark 证据帧为 entry；stage/boolean/nsConditional 模型（gcsim 无时长参数）取 entry = min(本档 CD 起, 首 hitmark 证据帧)。releaseFrame/holdMs 保留为“证据帧”语义（首 hitmark/效果），不再直接等于入口时间。BGI e(hold)=1000ms 按 entry 选 ≤1000ms 最高档；entry >1000ms 的档需宏指令（keydown/wait/keyup）。',
      },
      {
        id: 'nonmax-shift-anchor',
        affects: '全部非最大档（tap / hold=1 非最大 / 弓 aim 非最大 / 直起重击的 N1 占位）',
        chars: [],
        desc: 'v0.29（规则 A/C 口径）：非最大档 shift = 松开帧 R − max(动作最早起手帧 S, 按下帧 P + A)，A = max(entry, F)，F = 该档首个“区分事件”（首 hitmark / 首非共同效果 / 首 CD 起）的最小者；共同效果（各可选择阶段同键同帧出现的效果）不参与 F、不受 entry 推迟、固定锚定在动作起手帧 S + queueFrame(offset)；hit/effect 及 energy/particle/resource 若仍早于 entry 则 clamp 到 P+entry；cancel 窗口（f 表与 al）clamp 到 ≥R；CD 起永不因 entry clamp（duration 档可早于 entry/松开帧；非 duration 因 entry=min(CD,hit) 自然 ≥entry）。',
      },
      {
        id: 'charge-15f-rule',
        affects: '全部 88 个有 charge 变体的角色（那维莱特除外）',
        chars: ['那维莱特'],
        desc: 'v0.29（规则 C）：进入重击的实际长按时间与 hitmark 解耦 —— 除多段蓄力重击（那维莱特保留 232f）外，其余重击统一按 15f（250ms）处理；TL_CHARGE_HOLD 的 releaseFrame/holdMs 旧值降级为 evidenceFrame/evidenceBasis 证据记录（逐变体仍保留），anomaly 仅作证据观察。弓 aim 不变（仍按 TL_HOLD.aim 首 hitmark 选档）。',
      },
      {
        id: 'duration-hold1-sample',
        affects: 'duration ' + holdStat.modelChars.duration.length + ' 角色（hold 数值=持续帧数）',
        chars: holdStat.modelChars.duration.slice().sort(),
        desc: 'duration 模型只保留 hold=1 单档，引擎按 hold=1 样本执行（al/帧表/hitmark 为 hold=1 的观测值）；实际按住更久（如 e(hold)=60f）时 gcsim hold=N 变体的 al/帧表会随 N 增长，当前引擎不按实际按住帧数外推 → 动作时长与后续 hitmark 被低估（Charlotte/Navia/Lynette/Sayu/Kirara/Nahida/Chevreuse/Jean/Lanyan/Amber/Skirk）。属剩余近似；精确化需引擎按实际 holdFrames 合成 hold=N 变体（后续项）。',
      },
      {
        id: 'ignore-hold-fallback',
        affects: 'ignore ' + holdStat.modelChars.ignore.length + ' 角色（源码不读 hold / 无独立 hold 行为）',
        chars: holdStat.modelChars.ignore.slice().sort(),
        desc: '无 skill 档位表；v0.25/Q104 引擎 _holdTier 对“有 TL_HOLD 数据但该角色/动作无表”回退 tap（p=""）——源码不读 hold / hold 无独立行为时 hold 与 tap 等价，不再选 p 最大的 hold 探针变体（旧 Q100 表对 121 角色都建表，e(hold) 常选到 hold=2 探针变体：33 个 ignore 角色的 hold=2 与 tap 行为字段不同，如瑶瑶少 18 条 effect、雅珂达少 2 条、基尼奇 +1 帧、恰斯卡 hold=2 只匹配 NS 状态集会触发 sc 兜底 warn；现统一走 tap，语义更准）。代价：旧版 500–999ms 宏在 9 个旧拆档角色（莱欧斯利/宵宫/嘉明/玛拉妮/九条裟罗/克洛琳德/雅珂达/基尼奇/伊法）曾选 hold=1，现除伊法（boolean hold=1@650）外均回退 tap。',
      },
      {
        id: 'ifa-ns-conditional',
        affects: '伊法',
        chars: ['伊法'],
        desc: '伊法 skill 无独立 hold 行为：非 NS 下 hold 与 tap 全等（都进入 NS）；NS 内 hold=1 → skillPlunge，由 Q102 引擎合成变体（al=69/cq=44/落地 39f）并依赖 intent.p==="hold=1"；tap → 退出 NS。TL_HOLD["伊法"].skill = tap / hold=1@650ms（39f=skillCancelPlungeHitmark，源码 skill.go:22）；hold=2（NS 内退出）为探针假档已删除。e(hold)=1000ms 选 hold=1 → NS 内触发 plunge（旧表 e(hold) 会选 hold=2 → 退出，已修复）。',
      },
    ],
    source: {
      root: (() => {
        if (!GCSIM_MAIN_ROOT) return '';
        const rel = path.relative(ROOT, GCSIM_MAIN_ROOT);
        return path.isAbsolute(rel) ? path.basename(GCSIM_MAIN_ROOT) : rel.replace(/\\/g, '/');
      })(),
      mappedGks: holdEvidenceByGk.size,
      skillHoldReadGks: [...holdEvidenceByGk.values()].filter((e) => e.skillRead).length,
      holdReadAnyGks: [...holdEvidenceByGk.values()].filter((e) => e.reads.length).length,
      rule: 'v0.29（用户 2026-12-16 规则 A/B）：releaseFrame/holdMs = 证据帧（本动作自身首个 hitmark（snapshot>0 用 snapshot，否则 damage_delay）→ 首个非瞬时 effect → 首个正延时 special resource → 源码 hitmark 常量/覆写）；entry = 阶段进入时间（duration/aim = 证据帧；stage/boolean/nsConditional = min(本档 CD 起, 首 hitmark 证据帧)），按住达到 entry 即进入该档；非最大档偏移/cancel/共同效果/重击 15f 见 approximations',
    },
    note: 'v0.29（用户 2026-12-16 长按/重击新规则）在 v0.25/Q104 档位表上改口径：每档新增 entry（阶段进入时间）；duration 11 角色保留首 hitmark 证据帧为 entry；stage 3 / boolean 22（含 nsConditional 伊法）改 entry=min(CD 起, 首 hitmark 证据帧)（希格雯 66/90→40/66、温迪 74→34、万叶 33→31、云堇 50/93→48/90、班尼特 45/112→43/110、莫娜 101→24、菈乌玛 45→13 等；旅行者（水）60、伊法 39 不变；逐条见 tiersDetail.entry/old 与 eHold1000）；holdMs=releaseFrame 证据帧保留对账；重击阈值统一 15f（那维莱特保留 232f）；BGI e(hold)=1000ms 改按 entry 落档（温迪/希格雯等原 >1000ms 落 tap 者现落 hold=1；丽莎/夏洛蒂等仍 >1000ms 需宏指令）。阈值语义与近似见 eHold1000 / approximations。',
  },
  // v0.27 / P1：TL_CHARGE_HOLD 左键长按（普攻 ↔ 重击）阶段阈值表（详见 buildChargeHold）。
  // 阈值 = 主 charge 变体（冷态/并列先出现）首个自身 hitmark → 首个 effect start → 无证据回退 0.2s(12f)；
  // 多 charge 变体：状态型仍由 sc 选；并列/非状态型变体阈值差异、rf≠证据、hm≠ef、过短/过长/无证据逐条记 anomalies。
  // 弓不在此表：沿用 TL_HOLD.aim 一段/二段瞄准阈值。无 charge 变体角色（14 大剑/3 弓无 aim）不建表 → 长按 LMB 回退普攻。
  chargeHold: {
    chars: chargeHoldStat.chars,
    variants: chargeHoldStat.variants,
    fallbackMs: Math.round(12 * 1000 / 60),
    multiChars: chargeHoldStat.multiChars.slice().sort(),
    anomalyChars: chargeHoldStat.anomalyChars.slice().sort(),
    anomalies: chargeHoldStat.anomalies.slice().sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : a.a < b.a ? -1 : a.a > b.a ? 1 : 0)),
    shortChars: chargeHoldStat.shortChars.slice().sort(),
    shortVariants: chargeHoldStat.shortVariants,
    shortMinFrames: chargeHoldStat.shortMinFrames,
    shortMinMs: Math.round(chargeHoldStat.shortMinFrames * 1000 / 60),
    rule: 'v0.29（用户 2026-12-16 规则 C）：进入重击的长按阈值与 hitmark 解耦 —— 除多段蓄力重击（那维莱特）保留 232f 外，其余重击统一 15f（250ms）；旧 v0.27/P1 的证据帧（主 charge 变体自身首个 hitmark → 首个 effect → 无证据回退 12f）降级为 evidenceFrame/evidenceBasis/evidenceDetail 与逐变体 variants[*] 记录；anomaly 仅作证据观察；primaryAl/primaryScenario 口径不变（charge 变体并列 tie-break 到 primaryAl）',
    note: 'TL_HOLD 保持 skill/aim 两动作不变（v0.29 新增 entry 阶段进入帧）；本表只驱动 LMB 长按的普攻↔重击切换（_lmbHoldReached / 放行时重判 / chargeN1 的 trigger=max(N1.to_charge, 阈值)）。BGI charge(ms) 仍是显式 LMB 按住 ms（默认 1000）；e(hold) 与 hold E 不受本表影响。弓不在此表：aim 不变，仍按 TL_HOLD.aim 首 hitmark 选档。v0.31：那维莱特新增 short（短重击，p=\'short=1\'，raw-v41）：full 232f 阈值不变；short 至少按 15f/250ms 才成立（<15f 仍 N1）；同一 LMB 输入按实际按住 H 帧分档 full(≥232)/short([15,232))/N1(<15)；短重击 windup 14/0 由 active:* 选 → hit 58/30、al 101/87、cq 39/25；其余角色仍只有 full/N1。',
  },
  // v0.27 / P1：E 重按 CD 豁免表（TL_E_RECAST_CD_BYPASS）与 core 兜底同内容。
  eRecastCdBypass: {
      rows: E_RECAST_CD_BYPASS_ROWS.length,
      chars: E_RECAST_CD_BYPASS_ROWS.map((r) => r.chars[0]),
      maxCasts: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.maxCasts).map((r) => ({ c: r.chars[0], maxCasts: r.maxCasts })),
      specialCd: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.specialCdFrames).map((r) => (r.specialCdDelay ? { c: r.chars[0], frames: r.specialCdFrames, delay: r.specialCdDelay } : { c: r.chars[0], frames: r.specialCdFrames })),
      // v0.29：recastCdFrames = 重放自身 CD（菲谢尔 92f；只作就绪门控，不登记 special 屏显：BGI OCR 在 Oz 在场读不到 CD 数字）
      recastCd: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.recastCdFrames).map((r) => ({ c: r.chars[0], frames: r.recastCdFrames })),
      // v0.29：normalScreenDelay = 普通 E 屏显起始相对起手的额外延迟（菲谢尔 18f：gcsim 把 18f CD 延迟并入 duration）
      normalScreenDelay: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.normalScreenDelay).map((r) => ({ c: r.chars[0], frames: r.normalScreenDelay })),
      tickReanchor: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.tickReanchor).map((r) => ({ c: r.chars[0], variants: r.variants, ...r.tickReanchor })),
      freeFirst: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.freeFirst).map((r) => ({ c: r.chars[0], variants: r.variants })),
      // v0.30：requiresFullNsPoints = 放炮需 NS 点数满 20（基尼奇 al=135；点数账本在 core TL_NS_VALUE_RULES['基尼奇'].kinichPoints）
      fullNsPoints: E_RECAST_CD_BYPASS_ROWS.filter((r) => r.requiresFullNsPoints).map((r) => ({ c: r.chars[0], variants: r.variants })),
      scOverrides: E_RECAST_SKILL_SC_OVERRIDES.length,
      note: 'v0.27/P1：新增 迪卢克/闲云/蓝砚 3 行（后摇重按覆盖）；v0.28 / E 重按第 1 批：新增 刻晴/克洛琳德/林尼/迪希雅(Q 内 E)/菲林斯/妮露 6 行（6→12）+ 10 条 sc 覆写 + 2 条 removeOnSkillRecast，零 core 改动；v0.28 / 第 2 批：新增 迪希雅领域重按（al=74,maxCasts=2；配 C1 计数只认本行重按/其它行不改/进入型归零、C2 用尽过滤 + 特殊态用尽即非特殊态）+ 瓦雷莎 NS 免费 E（al=52,freeFirst；配 C5 进 NS 置 freeSkill、免费 E 跳过 CD/充能/粒子、非免费 NS E 走 T10 540f/2 充能）。重按不看 hold（原意图 hold 档选中进入型时退回 tap 档再匹配）；maxCasts 行在 _startAction 维护计数（entry/重放置归零，每次重按 +1，超限走 CD 拒绝）；迪卢克/闲云第 3 次后的状态删除/刷新未单独建模（仅按次数封顶）；妮露仅按 maxCasts=4 封顶（dancestep 三档 al 33/62/63 数据只到 33、第 3 步后 +40f 删 pirouette 未建模）；菲林斯 specialCdFrames=360 即 spearstorm-cd（C1=240 未建模）；赛诺/基尼奇/菲谢尔/千织 未入表（见 backup/tmp-v028-erecast/REPORT.md / BATCH2_PATCH.md）；v0.29 / E 重按（recast29）：+赛诺（al=34,cyno-q,specialCdFrames=180+specialCdDelay=26；配 C3 specialCdDelay 屏显/就绪帧 + C4 规则：任意 E 记 specialReady、Q 重置 ext、冷 E ext=2 不可延、burst 内 E 延长 cyno-q +240×2、无 Skill 充能时跳过 data E CD）+ 菲谢尔（al=37,oz-active,recastCdFrames=92,normalScreenDelay=18,tickReanchor；配 C6 自动重放/就绪门控/普通 E 屏显延后/Oz tick 重锚；BGI 无 recast 参数、OCR 读不到 CD）；sc 覆写 12→16；基尼奇/千织 未入表（见 backup/tmp-v029-erecast/REPORT.md）。v0.30 / E 重按（recast30）：+基尼奇 NS 放炮（al=135,kinich::nightsoul-blessing,requiresFullNsPoints:true；配 core kinichPoints 内部点数账本：E 进入@+9 清 0、+1/30f 自 +39 起、Loop Shot 起手 +3、放炮要求点数==20 且 @+36 清 0，不新增 E CD；盲点 +4 / A1 燃烧·烈绽放 +7 未建模 → 保守下界）；sc 覆写 16→17（kinich al=135 → [["kinich::nightsoul-blessing"]]）；千织仍搁置（强制换人 + a1Tapestry 协同命中未建模，见 backup/tmp-v030-recast/REPORT.md）。',
  },
  // v0.22 / Q74 数据化：效果施加前提 efp（与 ef 等长）
  efp: {
    variants: efpStat.variants,
    entries: efpStat.entries,
    keys: efpStat.keys.size,
    consVariants: efpStat.consVariants,
    consEntries: efpStat.consEntries,
    // v0.23 / §7（D7）：yanfei-seal 行级门控统计（来源 effect_owners.csv 的 preconditions_json）。
    // whitelist = EFFECT_ROW_PRE_KEYS 白名单；sourceRows = CSV 里白名单 raw key 的行数；
    // keys/entries = 行级索引的（行键数 / AND 合并后元组数）；gatedRows/byAction = TL_ACTIONS 里实际被行级门控的 ef 行。
    rowPre: {
      whitelist: [...EFFECT_ROW_PRE_KEYS].sort(),
      sourceRows: fxRowPreStat.rows,
      keys: fxRowPreStat.keys,
      entries: fxRowPreStat.entries,
      gatedRows: fxRowPreStat.gatedRows,
      gatedByAction: Object.assign({}, fxRowPreStat.gatedByAction),
      deferred: [...new Set(fxRowPreStat.deferred)],
    },
    deferred: [...new Set(efpStat.deferred)],
  },
  // v0.26 / Q109：规则驱动剔除的 effect 行（不写进数据 ef/efp；由 core 规则施加）。
  // 详见 gen 的 RULE_DRIVEN_EF_OMIT 与 core TL_NS_VALUE_RULES['茜特菈莉']。
  // 为什么数据里不再有 Q ef：C0 的 burst@210 opal-fire-state 只是 Q 的 +24@115 / 浮灵 +3@~210 把点数推过 50 后
  // 触发 tryEnterOpalFireState 的观测痕迹；C6 的 skill@18 opal 是 C6 免门槛后 E 进 NS 即触发的观测痕迹。
  // 两者都不是“Q/E 专属机制”，保留会与 core 的阈值/获取规则重复且错位 → 数据剔除，状态与状态规则保留。
  ruleDrivenEf: {
    omit: RULE_DRIVEN_EF_OMIT.map((o) => ({ gk: o.gk, raw: o.raw, src: o.src, note: o.note })),
    rows: { c0: ruleDrivenEfOmitStat.c0, cons: ruleDrivenEfOmitStat.cons, total: ruleDrivenEfOmitStat.total },
    byKey: Object.assign({}, ruleDrivenEfOmitStat.byKey),
    ownersRowsExcluded: OWNERS.ruleDrivenOmit || 0,
    note: 'citlali::opal-fire-state 的观测 ef（C0 burst@210、C6 skill@18）已从数据 ef/efp 与 effect_owners 自动 late 统计中剔除；' +
      '状态表 TL_STATUSES 与 TL_STATUS_RULE_DATA（maxFramesFromNS + fallback 1200）保留。真实施加点 tryEnterOpalFireState 由 core 规则驱动：' +
      'NS 加持中 + 当前夜魂值 ≥50（C6 免门槛）+ 白燧未激活 → 施加；NS 结束（1200）或 C0 点数耗尽删除，C6 点数耗尽不删。' +
      'v0.43-5：wanderer::wanderer-a4 的取证观测 ef/efp（C0 风姿N3@45、C6 风姿N2@8）同样剔除；A4是命中回调的6f ICD概率链，由 core 独立seed随机流驱动，非动作确定效果。' +
      'prune::prune-skill-recast-window 的取证观测 ef（初始E@28挂窗）亦剔除；窗口只能由布伦妮本人初始E命中真实造成Swirl的回调开启364f（共享12f检查ICD），不是无条件动作效果。',
  },
  // v0.20 / Q74：延迟效果（ef 第 7 元素 late=1 = 动作结束后仍生效的 gcsim 世界级延迟任务）
  // 名单 tools/timeline_late_effects.json 的 rows/starts 与实际命中逐条对账（mismatch 为空才算通过）。
  late: {
    allowEntries: lateStat.allowEntries,
    allowRows: lateStat.allowRows,
    autoEntries: lateStat.autoEntries,
    autoSourceRows: lateStat.autoSourceRows,
    autoSourceChars: lateStat.autoSourceChars,
    autoSourceVariants: lateStat.autoSourceVariants,
    autoSourceStarts: lateStat.autoSourceStarts,
    autoMarkedRows: lateStat.autoMarkedRows,
    manualMarkedRows: lateStat.manualMarkedRows,
    bothRows: lateStat.bothRows,
    autoOnlyRows: lateStat.autoOnlyRows,
    autoEntriesNoHit: lateStat.autoEntriesNoHit,
    manualOnlyEntries: lateStat.manualOnlyEntries,
    condRows: lateStat.condRows,
    condKeys: [...lateStat.condKeys].map((k) => String(k).replace(/\u0000/g, '|')),
    condUnmapped: lateStat.condUnmapped.length,
    overrideConflicts: lateStat.overrideConflicts,
    byRelation: lateStat.byRelation,
    skipped: lateStat.skipped,
    c0Rows: lateStat.c0Rows,
    c0Keys: lateStat.c0Keys.size,
    c0Chars: lateStat.c0Chars.size,
    c0Variants: lateStat.c0Variants.size,
    consRows: lateStat.consRows,
    consKeys: lateStat.consKeys.size,
    consChars: lateStat.consChars.size,
    consVariants: lateStat.consVariants.size,
    mismatch: lateStat.mismatch,
    note: 'late=1 = 人工名单 ∪ effect_owners.csv 自动规则（relation=world 且 start>al 且 kind!=icd 的行级 starts）∪ conditional（附 efp）；命座差分仍只按人工名单；动作结束不撤销，R-H4 例外',
  },
  // P4c / §3.1 充能次数（charges_remain）：C0 多充能变体数/角色数 + 命座 charges 差分条数（check_timeline_data 对账）
  charges: {
    c0Variants: chargeStat.c0Variants,
    c0Chars: chargeStat.c0Chars.size,
    consChanges: consStat.chargeChanges,
    consEmitted: consStat.chargeEmitted,
    consChars: consStat.chargeChars.size,
    degraded: {
      multiSegment: chargeStat.degradedMultiSegment,
      burst: chargeStat.degradedBurst,
      entries: chargeStat.degradedEntries,
    },
  },
  // v0.26 / P4c：D4 special_resources 命座差分白名单（srAdd）统计（check 对账）。
  //   rawDeclared=constellations.json 里 special_resources 差分行数（205 行 / 13 角色；一次计数）；
  //   rawItems=逐目标应用计数；appliedItems=白名单追加命中（skirk C2 3 行 → 3 条 +10）；blockedItems=按 D4 不应用条数。
  consSpecial: {
    rawDeclared: consStat.sr.rawDeclared,
    rawItems: consStat.sr.rawItems,
    appliedItems: consStat.sr.appliedItems,
    blockedItems: consStat.sr.blockedItems,
    unmapped: consStat.sr.unmapped,
    rawChars: consStat.sr.declaredChars.size,
    appliedChars: consStat.sr.appliedChars.size,
    blockedChars: consStat.sr.blockedChars.size,
    rules: CONS_SR_ADD.length,
    note: 'D4：special_resources 整表差分不可信（C 级探针窗口互换会截断 C0 消耗长链 / 回放闸门），只允许白名单“追加资源事件”→ TL_CONS srAdd；其余按 D4 不应用并写 TL_CONS_BLOCKED（非引擎缺失）',
  },
  // v0.26 / P4c：D5 airborne 命座差分（{field:'air', from, to}）统计（check 对账）。
  //   rawDeclared=airborne.* 字段变化条数（15：伊法 C6 3 + 闲云 C3/C5 各 6）；
  //   appliedItems/noopItems/mismatchItems/artifactItems=逐目标应用口径；emitted=写进 TL_CONS 的 air 条目数（0）；
  //   noop=同一级内镜像自相消（闲云 C3/C5：true→false→true 净变化 0，不产生 TL_CONS 条目）；
  //   artifact=探针/合并伪影（伊法 C6 3 条：extract constellation_mechanics.json 判定 C6 非机制；不应用）；
  //   恒等：rawItems = appliedItems + noopItems + artifactItems + mismatchItems；rawDeclared = rawItems + unmapped。
  consAirborne: {
    rawDeclared: consStat.air.rawDeclared,
    rawItems: consStat.air.rawItems,
    appliedItems: consStat.air.appliedItems,
    noopItems: consStat.air.noopItems,
    artifactItems: consStat.air.artifactItems,
    mismatchItems: consStat.air.mismatchItems,
    emitted: consStat.air.emitted,
    unmapped: consStat.air.unmapped,
    rawChars: consStat.air.declaredChars.size,
    appliedChars: consStat.air.appliedChars.size,
    noopChars: consStat.air.noopChars.size,
    artifactChars: consStat.air.artifactChars.size,
    note: 'D5（v3.8 修正）：air 0=不腾空 / 1=SetAirborne / 2=帧表下落窗口；15=伊法 C6 3 条探针/合并伪影（不应用；extract constellation_mechanics.json）+ 闲云 C3/C5 12 条镜像自相消（净 0）；applied/emitted=0；断链(from 不匹配)只在 blocked 登记',
  },
  // v0.26 / P4c 修正（task-17）：整行 changes 判为探针/合并伪影的原始行（当前仅伊法 C6 charge||normal|0）。
  //   rows=被跳过的原始差分行数；items=逐行字段计数（airFields/srRows/otherFields）+ 证据路径。
  consRowArtifacts: {
    rows: consStat.rowArtifacts.length,
    chars: [...new Set(consStat.rowArtifacts.map((r) => r.name))],
    items: consStat.rowArtifacts.map((r) => ({
      char: r.name, cons: r.lv, action: r.action,
      fields: r.air + r.sr + r.other, airFields: r.air, srRows: r.sr, otherFields: r.other, src: r.src,
    })),
    note: '探针/合并伪影行整行不应用（airborne 计 artifactItems；special_resources 仍按 D4 不应用计数；cooldowns/effects/energy 跳过）；C6 真机制 added charge al=65 保留；证据 constellation_mechanics.json#ifa_c6_charge_airborne_and_sr_probe_artifact',
  },
  // v0.28：new_actions_vs_previous 的「fast 探针差分伪影」（动作键已在 C0 变体表 / TL_ACTIONS）。
  //   rows=伪影动作键数；items=逐键位置；不计 blocked、不写 TL_CONS added。
  consProbeArtifacts: {
    rows: consStat.newActionArtifacts.length,
    items: consStat.newActionArtifacts.map((r) => ({ char: r.name, cons: r.lv, action: r.key })),
    note: 'fast 探针差分伪影：new_actions_vs_previous 给出的动作键在 C0 变体表已存在（希诺宁 C1 attack||normal|4：C0 full tail 场景无 120f buffer 可观测 N4，C0 data/actions.csv 已有完整帧表；-fast 每步 +120f buffer，C0 NS 540f 到不了 N4、C1 783f 才到 → 误记成 C1 新增）；动作保留在 C0 TL_ACTIONS，不写 TL_CONS added、不写 blocked；源码 xilonen/attack.go（N4 无 Cons 门控）、xilonen/skill.go:58-99、xilonen/cons.go:41-53',
  },
  // v0.26 / P4c：CD 重置/额外次数/额外命中 等 gcsim 机制分类（源码逐角色核实；TL_CONS_MECH 已实现规则 + blocked 登记）。
  //   entries=非 cons_gate 的 source_mechanics 总数；rules=TL_CONS_MECH 规则数；impl/covered/misattributed/dynamic/notes=分类计数；
  //   恒等：entries = impl + covered + misattributed + dynamic + notes。
  consMech: {
    entries: consStat.mech.entries,
    rules: consStat.mech.rules,
    impl: consStat.mech.impl.length,
    covered: consStat.mech.covered.length,
    misattributed: consStat.mech.misattributed.length,
    // v0.27：误归属条目中已在真实 level 落地规则的（达达利亚 C6 mlBurstUsed）——计入 impl，不计入 misattributed。
    misattributedImplemented: consStat.mech.misattributedImplemented,
    dynamic: consStat.mech.dynamic.length,
    notes: consStat.mech.notes.length,
    rulesDeclared: CONS_MECH_RULES.length,
    coveredDeclared: CONS_MECH_COVERED.length,
    // v0.27 / P4c：规则证据补充（constellation_mechanics.json 条目；不计入 source_mechanics 的 entries 恒等式）。
    evidenceRules: CONS_MECH_RULES.filter((r) => r.mechId && consMechRuleEvidenceOk(r)).map((r) => ({ gk: r.gk, lv: r.lv, kind: r.kind, mechId: r.mechId })),
    // 仅靠 constellation_mechanics.json 证据、source_mechanics 的 entries 里没有的规则（伊法 C1）；
    //   TL_CONS_MECH 条数 = impl（source_mechanics 已实现：万叶/凝光/达达利亚 C6）+ evidenceOnly（伊法 C1）。
    evidenceOnly: CONS_MECH_RULES.filter((r) => r.mechId && consMechRuleEvidenceOk(r)
      && !consStat.mech.impl.some((i) => i.gk === r.gk && i.lv === r.lv)).map((r) => ({ gk: r.gk, lv: r.lv, kind: r.kind, mechId: r.mechId })),
    evidenceNote: 'v0.27：伊法 C1（ifa_c1_tonic_shot_energy_6）与达达利亚 C6（tartaglia_c1_reset_is_really_c6_mlburstused）的证据来自 constellation_mechanics.json；' +
      '达达利亚 C6 在 source_mechanics 中被误记到 C1（misattributed 仍计 1），真实 level 规则落地后计入 impl / TL_CONS_MECH 而不计入 notes',
    note: 'impl=TL_CONS_MECH（万叶 C1 Q 起手重置 E；凝光 C2 璇玑屏破碎/替换重置 E；达达利亚 C6 近战 Q 后退出近战清 E CD；另伊法 C1 Tonic Shot 回能由 constellation_mechanics.json 证据门控，不计入 entries）；covered=数据差分已覆盖（普通 CD/充能）；' +
      'misattributed=仍停留在误归属 level 且未实现的条目（v0.27 后为 0）；misattributedImplemented=误归属但已在真实 level 落地规则的（达达利亚 C1 的 Reset 实为 C6 mlBurstUsed → 计入 impl，不写 blocked）；' +
      'dynamic=达达利亚近战退出 E 动态 CD 公式（C1 ×0.8 已由数据 480→384 覆盖）；' +
      'notes=未实现登记（法尔伽 C1 四风特殊 E 缺动作、魈 C6 需 ≥2 目标）；cons_gate 不计',
  },
  // P3 / §1.5 特殊资源（TL_RES + TL_ACTIONS[].sr）统计；events/variants 落盘后用于 check 对账。
  // v0.17 第二轮：sr 只对 skill/burst 输出 → 非 skill/burst 动作的原始资源事件数记在 droppedNonSkillActionEvents。
  resources: {
    total: TL_RES_NAMES.length,
    chars: Object.keys(TL_RES_CHARS).length,
    variants: resStat.variants,
    events: resStat.events,
    namesZh: TL_RES_NAMES_ZH,
    init: resInit,
    dedupExact: resStat.dedupExact,
    duplicatedChainDropped: resStat.duplicatedChainDropped,
    chainWarn: resStat.chainWarn,
    droppedNonSkillActionEvents: resStat.droppedNonSkillActionEvents,
    droppedNonSkillByAction: resStat.droppedNonSkillByAction,
    // v0.22 / 任务 C3：新增 TL_RES 角色（夜魂 7 人 + 桑多涅）的探针事件不回放（只提供资源条/门槛）
    replaySkippedEvents: resStat.replaySkippedEvents,
    replaySkippedByResource: resStat.replaySkippedByResource,
    // P3 Wave2：由引擎源码规则驱动、**不按数据事件回放**的资源（sr 固定 []）。统计用于 check 对账。
    ruleDriven: {
      chars: ['兹白'],
      variants: resStat.ruleDrivenVariants,
      rawEvents: resStat.ruleDrivenRawEvents,
      note: '兹白 radiance：模式 ticker +1/6f、普攻命中 +5（30f ICD）、特殊 E 消耗 70（C6 全部）；月结晶 +35/4s 未建模',
    },
    // v0.26 / P3：菈乌玛 verdant_dew（草露）—— 消耗走数据 sr（hold E +29f consume 3），
    // 获取走引擎源码规则（月辉 OnLunarBloom 149f 窗口 / 每 146f +1 / 上限 3；数据无 gain 行，不回放）。
    // 真值：../gcsim-main/pkg/core/player/verdantdew.go:12-44、lauma/skill.go:109-191。
    laumaDew: {
      char: '菈乌玛', res: 'verdant_dew', max: 3, init: 0,
      consume: { startFrame: 29, amount: 3, note: '数据 consume 3（探针满值）；max=3 下等价 min(Dew,3)=全部' },
      gainRule: 'OnLunarBloom → 149f 窗口；窗口内每帧 partial++，每 146f +1（上限 3）；停窗后 partial 保留',
    },
  },
  // v0.26 / Q109：夜魂值获取/白燧规则补全登记（引擎规则表在 core TL_NS_VALUE_RULES；本块供审计/对账）。
  // 已建模（茜特菈莉）：E 进入/重按 +24（累加、上限 100）；Q +24@+115、浮灵 +3@+210（单目标一次；多目标最多 3 次，
  //   205..235f 随机 → 取 210 近似）；A1 队伍触发 Melt/Frozen → +16（480f ICD，仅 NS 加持中）；
  //   白燧 tick -0.8/6f；NS 1200 计时；C0 点耗尽只删白燧；C6 免 50 门槛、点耗尽不删白燧、E 起手 ConsumePoints(当前点数)。
  // 未建模：A4「夜魂迸发」OnNightsoulBurst +4（引擎/数据均无 Nightsoul Burst 事件源）；A1 的火/水抗性削减（-20%/-40%）。
  nightSoul: {
    citlali: {
      eEnterAdd: 24,
      qGains: [{ frames: 115, amount: 24 }, { frames: 210, amount: 3 }],
      a1: {
        modeled: true, events: ['OnMelt', 'OnFrozen'], amount: 16, icdFrames: 480,
        scope: 'party', requiresNightsoulBlessing: true, resShredUnmodeled: true,
        src: 'citlali/asc.go:15-55',
      },
      a4: { modeled: false, event: 'OnNightsoulBurst', amount: 4, src: 'citlali/asc.go:57-64' },
      threshold: { statusKey: 'opal-fire-state', resMin: 50, c6IgnoreThreshold: true, src: 'citlali/skill.go:107-122' },
      c6: { skillConsumeCurrentPoints: true, zeroKeepsOpal: true, src: 'citlali/skill.go:79-83、137-145' },
      tick: { frames: 6, cost: 0.8, statusKey: 'opal-fire-state', src: 'citlali/skill.go:124-149' },
      nsMaxFrames: 1200,
      src: 'citlali/skill.go:57-70、79-83、93-99、107-149；burst.go:71-73、79-88；asc.go:15-64；citlali.go:33',
    },
    unmodeled: [
      {
        char: '茜特菈莉', talent: 'A4', event: 'OnNightsoulBurst', effect: '夜魂值 +4（夜魂迸发）',
        reason: '引擎无 Nightsoul Burst（夜魂迸发）事件源，数据/提取也无该事件 → 未建模、已登记',
        src: 'citlali/asc.go:57-64',
      },
    ],
    note: 'v0.26 / Q109：白燧改为规则驱动（数据 ef 剔除 opal-fire-state，见 ruleDrivenEf）；A1 夜魂值 +16 由反应钩子按 NS 加持/480f ICD 结算；A4 未建模登记于此。',
  },
  // P4c / §2.3 + P3 / §1.4 动作可用性门槛（preconditions）：能量门槛 + 状态禁用（forbid）+ 已建模资源门槛；
  // 未建模资源门槛 → 不输出只计数（check_timeline_data 对账）。
  preconditions: {
    total: precondStat.total,
    variants: precondStat.variantsWithPr,
    energy: precondStat.energy,
    forbid: precondStat.forbid,
    forbidStatuses: precondStat.forbidStatusKeys.size,
    forbidUnmapped: precondStat.forbidUnmapped,
    resourceMin: precondStat.resourceMin,
    resourceConsumeAll: precondStat.resourceConsumeAll,
    resourceSkippedUnmodeled: precondStat.resourceSkippedUnmodeled,
    skippedResource: precondStat.skippedResource,
    skippedStatusRequired: precondStat.skippedStatusRequired,
    skippedOther: precondStat.skippedOther,
  },
  // v0.29 / 变体选择（task-32）：pv（前置动作谓词）/ ht（aim 有效档位）/ 状态类 sc 补全计数（docs 引用）。
  variantPrev: {
    rules: pvStat.rules,
    variants: pvStat.variants,
    chars: [...pvStat.chars],
    byToken: pvStat.byToken,
    note: 'pv = 过去动作 token（none/attack/attack#N/skill0-2/burst/...）或起手时仍执行/同帧 cancel 的前一动画状态 active:<attack|charge|skill|burst|aim|plunge|dash|jump|walk|swap|none>（见 _activeStateToken）；只写由前置动作/状态或长按档决定的变体；选择时 sc 最具体优先，同 sc 命中 pv 优先。',
  },
  variantHoldTier: {
    variants: htStat.variants,
    chars: [...htStat.chars],
    byTier: htStat.byTier,
    note: 'ht = aimDefault（raw params 无 hold）行的真实默认长按档；core 在 aim 选变体时按意图档位过滤（tap 不误选满蓄行）。',
  },
  variantScV029: {
    count: scV029Stat.count,
    keys: scV029Stat.keys,
    note: 'v0.29 状态类 sc 补全（VARIANT_SC_OVERRIDES_V029）：前置动作留下的状态决定变体时补 sc（paramita/chongyun-field/razor-q/leap-back/follow-up/sara-e-cover/faruzan-e/cyno-q/mualani::nightsoul-blessing）。',
  },
  // v0.29 / 姿态内普攻连段（TL_STANCE_ATTACK）：赛诺 5 连 / 克洛琳德 3 连；seq 为 [角色, 段数]。
  stanceAttack: stanceAttackStat,
  // v0.30 / 变体残差：基尼奇 Loop Shot 1 提取伪影修正（hm/hxd/ef；al/f/cq 不变）。
  kinichLoopShot: kinichLoopShotStat,
  // v0.30 / 杜林黑白重按互删数据化（TL_ACTION_VARIANT_STATUS_REMOVE）：2 行，白重按删黑 / 黑重按删白。
  actionVariantStatusRemove: actionVariantStatusRemoveStat,
};
// ---------- v0.27 / P3：HP 变化规则表（治疗 / 加血 / 扣血 / 生命之契 → % 最大生命） ----------
// 证据与折算公式见 tools/timeline_hp_mech.json（每行带 src 源码位置与 formula/note）；消费端：
// core `_hpOnStatusAdded` / `_hpOnActionStart` / `_hpOnHit` / `_onHpMech`；`TL_HP_META.assumedAtk` 为 ATK 倍率折算的假定面板。
// 只产出 TL_HP_META / TL_HP_MECH 两张新表，不改既有表语义。
const hpMechPath = path.join(ROOT, 'tools', 'timeline_hp_mech.json');
let hpMechDef = { meta: { version: 1, assumedAtk: 1000, note: 'timeline_hp_mech.json 缺失：未加载 HP 规则表', atkNote: '', coverage: '' }, rows: [] };
try {
  const raw = JSON.parse(fs.readFileSync(hpMechPath, 'utf8'));
  if (raw && Array.isArray(raw.rows)) hpMechDef = { meta: raw.meta || hpMechDef.meta, rows: raw.rows };
  else console.warn('⚠ tools/timeline_hp_mech.json 缺少 rows 数组，TL_HP_MECH 为空');
} catch (e) {
  console.warn('⚠ 读取 tools/timeline_hp_mech.json 失败（TL_HP_MECH 为空）：' + (e && e.message));
}
const TL_HP_META = hpMechDef.meta;
const TL_HP_MECH = hpMechDef.rows;

// ---------- 9.9 v0.37：动作轴重击 / 瞄准凑数层（TL_PLACEHOLDER） ----------
// 只给「动作轴预览」提供运行期近似时序；不写 TL_ACTIONS / TL_CHARS / TL_HOLD /
// TL_CHARGE_HOLD / TL_META.stats，因此不进入 ACTION_TIMING_DATA，也不冒充真实实测。
// 用户 2026-12-20 口径：
//   · 旋转大剑型 9 人：只取唯一严格同型真实样本诺艾尔（同武器、同「持续耗体力旋转大剑+终止强化挥砍」）；
//   · 连续斩击型 5 人：严格无同类真实样本，暂不生成（不拿荒泷一斗资源门控逆袈裟近似）；
//   · 莉奈娅：仅入战普通瞄准（脱战 passive4 快捷箭不纳入），按 gcsim 实际档位取其他
//     最多 hold=0/1 的 14 名弓手；逐字段「唯一众数优先，最高频并列/全不同则均值半入取整」。
// 凑数只含时序/通用动作语义：al/cq/f/hm 时序；不复制诺艾尔的技能数值、效果、冷却、能量、
// 状态、资源、体力覆盖、元素附着/ICD（hxd）或专有 ability 名；stm 留空走引擎既有重击默认，
// cd 留空不伪造冷却。目标已有真实机制/命座/规则由引擎原逻辑保留。
const TL_PH_SPIN_TARGETS = ['重云', '菲米尼', '辛焱', '嘉明', '爱诺', '雷泽', '多莉', '早柚', '娜维娅'];
const TL_PH_SLASH_TARGETS = ['优菈', '迪卢克', '迪希雅', '北斗', '卡维'];
const TL_PH_LINNEA = '莉奈娅';
const TL_PH_SPIN_DONOR = '诺艾尔';
const TL_PH_GENERIC_CHARGE_ABILITY = 41;          // TL_ABILITIES[41] = 'Charge Attack'
const TL_PH_GENERIC_CHARGE_FINISHER = 353;       // TL_ABILITIES[353] = 'Charge Attack (Finisher)'
const TL_PH_AIM_TAP_ABILITY = 20;                // TL_ABILITIES[20] = 'Aimed Shot'
const TL_PH_AIM_FULL_ABILITY = 21;               // TL_ABILITIES[21] = 'Fully-Charged Aimed Shot'
const TL_PH_ELEMENT_PHYSICAL = 0;                // TL_ELEMENTS[0] = 'physical'
const TL_PH_ELEMENT_GEO = 6;                     // TL_ELEMENTS[6] = 'geo'
const TL_PH_HOLD_FRAMES = 15;                    // 全重击 v0.29 统一阈值
const TL_PH_HOLD_MS = 250;

/** 众数优先 / 均值兜底（半入取整）。只对有限数值生效，缺失不按 0 计票，不参与分母。 */
function tlPhStat(values) {
  const nums = (Array.isArray(values) ? values : []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) {
    return { n: 0, freq: [], mode: null, tiedTop: [], meanRaw: null, meanHalfUp: null, chosen: null, basis: 'insufficient' };
  }
  const counts = new Map();
  for (const v of nums) counts.set(v, (counts.get(v) || 0) + 1);
  const freq = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const maxCount = freq[0][1];
  const top = freq.filter(([, c]) => c === maxCount).map(([v]) => v).sort((a, b) => a - b);
  const mode = top.length === 1 ? top[0] : null;
  const sum = nums.reduce((a, b) => a + b, 0);
  const meanRaw = sum / nums.length;
  const meanHalfUp = Math.floor(meanRaw + 0.5);
  return {
    n: nums.length, freq, mode, tiedTop: top.length > 1 ? top : [],
    meanRaw: Number(meanRaw.toFixed(6)), meanHalfUp,
    chosen: mode !== null ? mode : meanHalfUp,
    basis: mode !== null ? 'mode' : 'mean',
  };
}

/** 某角色的真实 TL_ACTIONS 行（按 TL_CHARS.actions 引用，不读凑数表）。 */
function tlPhRealRows(name) {
  const ch = tlChars[name];
  if (!ch || !Array.isArray(ch.actions)) return [];
  return ch.actions.map((i) => tlActions[i]).filter((a) => a && a.c === name);
}

/** 目标特有的现成状态禁用门槛（仅保留目标机制；不复制施主限制）。 */
function tlPhPrForbidStatusKeys(keys) {
  return (keys || []).map((key) => {
    const idx = statusKeys.indexOf(key);
    if (idx < 0) throw new Error('TL_PLACEHOLDER: 状态键不存在：' + key);
    return [1, idx];
  });
}

/** 构造通用「凑数」来源元数据；具体数值证据放在 TL_PLACEHOLDER.recipes。 */
function tlPhMeta(recipe, extra) {
  return Object.assign({
    kind: 'timing-approx', version: 'v0.37', recipe,
    linkedCharge: { hook: 'tlCorePlaceholderLinkedChargeHook', owner: 'linked-charge', status: 'reserved' },
  }, extra || {});
}

function tlPhAimCanonicalRow(name, rawAim) {
  const hold = rawAim && rawAim.params && Number.isInteger(rawAim.params.hold) ? rawAim.params.hold : null;
  if (hold === null) return null;
  const p = hold === 0 ? '' : 'hold=' + hold;
  const rows = tlPhRealRows(name).filter((a) => a.a === 'aim');
  return rows.find((a) => a.p === p && a.al === rawAim.animation_length && a.cq === rawAim.can_queue_after && a.ht === undefined) || null;
}

// ---------- 9.9b v0.37：下落攻击纯数据占位（TL_PLACEHOLDER.plunge） ----------
// 用户最终口径（2026-12-20）：只补数据，不开放普通跳；保留 R-A4 与现运行期选中逻辑。
// 本表是独立可审计来源层，不写入 TL_ACTIONS/TL_CHARS/TL_META，不被 timeline_core 读取，
// 也不被 gen_action_timing_data 读取。未来若接入运行期，必须另经用户授权并补 R-A4 测试。
const TL_PH_PLUNGE_TEMPLATE = 'weapon-mean-plain-plunge-v1';
const TL_PH_PLUNGE_RECIPE = 'weaponMeanPlunge';
const TL_PH_PLUNGE_WEAPONS = [
  { key: 'sword', zh: '单手剑' },
  { key: 'claymore', zh: '双手剑' },
  { key: 'polearm', zh: '长枪' },
  { key: 'bow', zh: '弓' },
  { key: 'catalyst', zh: '法器' },
];
const TL_PH_PLUNGE_DEFS = [
  { action: 'high_plunge', abilityId: 9, abilityName: 'High Plunge', zh: '高空下落攻击' },
  { action: 'low_plunge', abilityId: 10, abilityName: 'Low Plunge', zh: '低空下落攻击' },
];
// TL_CHARS[].el / editor el 是 gcsim/编辑器枚举（1冰/2火/3水/4雷/5风/6岩/7草），
// 与 TL_ELEMENTS 下标（0物理/1水/2火/3冰/4雷/5风/6岩/7草）不同序，不能直接把 ck.el 写进 hm[3]。
const TL_PH_PLUNGE_EDITOR_EL_TO_TL = Object.freeze({ 1: 3, 2: 2, 3: 1, 4: 4, 5: 5, 6: 6, 7: 7 });
// 报告 §4 口径 A 的普通基线样本量；锁定期望值，数据源意外变化必须显式重新审计而非静默变模板。
const TL_PH_PLUNGE_EXPECTED_N = {
  'sword/high_plunge': 8, 'sword/low_plunge': 8,
  'claymore/high_plunge': 6, 'claymore/low_plunge': 6,
  'polearm/high_plunge': 5, 'polearm/low_plunge': 5,
  'bow/high_plunge': 1, 'bow/low_plunge': 1,
  'catalyst/high_plunge': 6, 'catalyst/low_plunge': 6,
};
const TL_PH_PLUNGE_EXPECTED = {
  rows: 139, targets: 72, high: 71, low: 68,
  realRows: 122, realHigh: 61, realLow: 61,
};
const TL_PH_PLUNGE_EXCLUDED = Object.freeze({
  '菈乌玛': '用户明确跳过她的两条下落占位：她已有真实动作，仅“唤灵之祷”未实现，不应把下落缺口扩大为整角色偏差；现有真实动作一条不删。',
});
const TL_PH_PLUNGE_MEAN_ALGO =
  '逐字段算术均值(sum/n)后四舍五入（非负整数半入：Math.floor(mean+0.5)）；' +
  '仅终止槽 f[4]=f[5]=f[6]=f[12] 归一为 al；f[7] 保留自身均值，不强改为 cq。';

/**
 * 口径 A 的逐字段统计：与现有重击/瞄准的“众数优先”不同，下落模板用户明确选普通单段基线均值。
 * 缺失值不按 0 计票；当前锁定样本均完整且为非负整数。
 */
function tlPhPlungeStat(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length || nums.length !== values.length) {
    throw new Error('TL_PLACEHOLDER.plunge: 均值样本缺失/非有限值，n=' + nums.length + '/' + values.length);
  }
  const sum = nums.reduce((a, b) => a + b, 0);
  const meanRaw = sum / nums.length;
  const chosen = Math.floor(meanRaw + 0.5);
  if (!Number.isFinite(chosen) || chosen < 0 || Math.floor(chosen) !== chosen) {
    throw new Error('TL_PLACEHOLDER.plunge: 均值结果不是非负整数：' + chosen);
  }
  return { n: nums.length, sum: Number(sum.toFixed(6)), meanRaw: Number(meanRaw.toFixed(6)), chosen };
}

/** 单条下落占位的独立来源标记。不含真实角色的效果/元素附魔/资源/冷却/ICD。 */
function tlPhPlungeProxy(recipe, element) {
  return {
    kind: 'weapon-mean-plunge', version: 'v0.37',
    source: 'derived-from-real-TL_ACTIONS-plain-baseline',
    template: TL_PH_PLUNGE_TEMPLATE, recipeKey: recipe.key,
    weapon: recipe.weapon, action: recipe.action,
    sampleCount: recipe.sampleCount, sampleBasis: recipe.sampleBasis,
    sample: { n: recipe.sampleCount, donors: recipe.donors.slice() },
    meanAlgorithm: TL_PH_PLUNGE_MEAN_ALGO,
    element,
  };
}

function buildTimelinePlungePlaceholders(generatedAt) {
  for (const def of TL_PH_PLUNGE_DEFS) {
    if (tlAbilities[def.abilityId] !== def.abilityName) {
      throw new Error('TL_PLACEHOLDER.plunge: 能力下标漂移：' + def.abilityId + '=' + tlAbilities[def.abilityId] + '，期望 ' + def.abilityName);
    }
  }
  const allRealPlunge = tlActions.filter((a) => a && (a.a === 'high_plunge' || a.a === 'low_plunge'));
  const realHigh = allRealPlunge.filter((a) => a.a === 'high_plunge').length;
  const realLow = allRealPlunge.filter((a) => a.a === 'low_plunge').length;
  const realChars = new Set(allRealPlunge.map((a) => a.c)).size;
  if (allRealPlunge.length !== TL_PH_PLUNGE_EXPECTED.realRows || realHigh !== TL_PH_PLUNGE_EXPECTED.realHigh ||
      realLow !== TL_PH_PLUNGE_EXPECTED.realLow) {
    throw new Error('TL_PLACEHOLDER.plunge: 真实下落基数漂移，实际 ' + allRealPlunge.length + '/' + realHigh + '/' + realLow);
  }

  // 1) 从真实 TL 行重建报告口径 A 样本池：同武器/同动作/无条件普通变体/单段通用能力9或10/非法器物理。
  const pooled = {};
  for (const def of TL_PH_PLUNGE_DEFS) {
    for (const w of TL_PH_PLUNGE_WEAPONS) pooled[w.key + '/' + def.action] = [];
  }
  for (const [name, ch] of Object.entries(tlChars)) {
    if (!ch || !Array.isArray(ch.actions)) continue;
    for (const index of ch.actions) {
      const a = tlActions[index];
      if (!a || a.c !== name) continue;
      const def = TL_PH_PLUNGE_DEFS.find((d) => d.action === a.a);
      if (!def) continue;
      const hm = Array.isArray(a.hm) ? a.hm : [];
      const hit = hm[0];
      const key = ch.wp + '/' + a.a;
      // 报告口径 A 的唯一特例：弓系没有通用能力10普通low；恰斯卡的 al80/cq50/low 是弓唯一真实low，
      // N=1 直接作模板（hm 仍重映射为通用 Low Plunge=10，不把303冒充为通用实测）。
      const bowLowSpecial = key === 'bow/low_plunge' && Array.isArray(hit) && hit[2] === 303;
      if (hm.length !== 1 || !Array.isArray(hit) || (hit[2] !== def.abilityId && !bowLowSpecial)) continue;
      const plain = Array.isArray(a.sc) && a.sc.length === 1 && Array.isArray(a.sc[0]) && a.sc[0].length === 0;
      if (!plain) continue;
      if (ch.wp === 'catalyst') {
        // 法器普通单段应为自身元素（经 editor 元素码 → TL_ELEMENTS 下标转换）。
        if (hit[3] !== TL_PH_PLUNGE_EDITOR_EL_TO_TL[ch.el]) continue;
      } else if (hit[3] !== 0) continue; // 其他武器的普通无附魔基线是物理0
      if (!Object.prototype.hasOwnProperty.call(pooled, key)) continue;
      if (!Array.isArray(a.f) || a.f.length !== 14 || !Number.isInteger(a.al) || !Number.isInteger(a.cq) ||
          !Number.isFinite(hit[0]) || hit[0] < 0 || a.al < 0 || a.cq < 0) {
        throw new Error('TL_PLACEHOLDER.plunge: 普通基线行字段异常：' + name + '#' + index);
      }
      pooled[key].push({
        name, gk: ch.gk, wp: ch.wp, index, tl: a, hit: hit[0], element: hit[3],
        donorAbilityId: hit[2], donorAbilityException: bowLowSpecial ? 'bow-low-special-303-to-generic-10' : '',
      });
    }
  }

  const recipes = {};
  for (const w of TL_PH_PLUNGE_WEAPONS) {
    for (const def of TL_PH_PLUNGE_DEFS) {
      const key = w.key + '/' + def.action;
      const rows = pooled[key];
      const expectedN = TL_PH_PLUNGE_EXPECTED_N[key];
      if (!expectedN || rows.length !== expectedN) {
        throw new Error('TL_PLACEHOLDER.plunge: ' + key + ' 样本数漂移，实际 ' + rows.length + '，期望 ' + expectedN);
      }
      const uniqueNames = new Set(rows.map((r) => r.name));
      if (uniqueNames.size !== rows.length) {
        throw new Error('TL_PLACEHOLDER.plunge: ' + key + ' 基线样本出现重复角色，口径需重新审计');
      }
      const stats = {
        al: tlPhPlungeStat(rows.map((r) => r.tl.al)),
        cq: tlPhPlungeStat(rows.map((r) => r.tl.cq)),
        hit: tlPhPlungeStat(rows.map((r) => r.hit)),
        f: Array.from({ length: 14 }, (_, i) => tlPhPlungeStat(rows.map((r) => r.tl.f[i]))),
      };
      const al = stats.al.chosen;
      const rawRoundedF = stats.f.map((s) => s.chosen);
      const f = rawRoundedF.slice();
      const terminalSlots = [4, 5, 6, 12];
      for (const slot of terminalSlots) f[slot] = al;
      const sampleBasis =
        '同武器·同action；sc=[[]]无条件普通变体；hm恰1段且能力下标=' + def.abilityId + '（' + def.abilityName + '）；' +
        (key === 'bow/low_plunge' ? '弓low唯一特例：恰斯卡实测能力303，仅借其al80/cq50/low时序，占位命中重映射通用10；' : '') +
        (w.key === 'catalyst' ? '法器取自身元素（各目标 ch.el）' : '普通无附魔命中元素=0物理') +
        '；排除多段、条件/姿态变体、特殊能力303。';
      const recipe = {
        key, weapon: w.key, weaponZh: w.zh, action: def.action, actionZh: def.zh,
        abilityId: def.abilityId, abilityName: def.abilityName,
        method: 'per-field-arithmetic-mean-round-half-up',
        meanAlgorithm: TL_PH_PLUNGE_MEAN_ALGO,
        sampleBasis, sampleCount: rows.length,
        donors: rows.map((r) => r.name),
        sampleRows: rows.map((r) => ({
          name: r.name, gk: r.gk, tlIndex: r.index,
          al: r.tl.al, cq: r.tl.cq, hit: r.hit, element: r.element, f: r.tl.f.slice(),
          donorAbilityId: r.donorAbilityId, donorAbilityException: r.donorAbilityException,
        })),
        stats,
        rounding: {
          rule: 'non-negative half-up: Math.floor(rawMean+0.5)',
          rawRoundedF,
          normalization: {
            terminalSlots, terminalSource: 'al', normalizedF: f.slice(),
            f7Policy: 'own-field-mean, never forced to cq',
            rawF7: stats.f[7].meanRaw, roundedF7: rawRoundedF[7], cqRounded: stats.cq.chosen,
          },
        },
        donorAbilityPolicy: key === 'bow/low_plunge'
          ? 'N=1 恰斯卡特殊能力303唯一真实弓low；模板al/cq/f/hit直接采用，占位输出能力下标10'
          : '仅通用能力' + def.abilityId + '（' + def.abilityName + '）',
        chosen: { al, cq: stats.cq.chosen, hit: stats.hit.chosen, abilityId: def.abilityId, f: f.slice() },
        elementPolicy: w.key === 'catalyst'
          ? { target: 'self-element', field: 'TL_CHARS[target].el (editor enum) → TL_ELEMENTS index via fixed map', editorToTl: Object.assign({}, TL_PH_PLUNGE_EDITOR_EL_TO_TL) }
          : { target: 'physical', id: 0 },
        sourceNote: '动作轴纯数据近似：同武器同动作普通单段基线逐字段均值；仅保留时序/通用命中语义；不复制任何真实施主的伤害数值、技能效果、元素附魔、状态、资源、冷却、体力或ICD。',
        notCopied: ['真实角色伤害/倍率', 'ef/efp/cd/en/pa/sr/stm', 'sc状态条件', 'hxd/ICD/hitlag', '真实角色专有能力名(仅通用9/10)'],
        targetElement: w.key === 'catalyst' ? 'own element: TL_PH_PLUNGE_EDITOR_EL_TO_TL[TL_CHARS[target].el]' : 0,
      };
      recipes[key] = recipe;
    }
  }

  // 2) 逐 TL_CHARS 顺序补缺侧；已有真实侧不写；整角色排除者不在 tlChars；菈乌玛显式只跳两条下落。
  const actions = {};
  const targets = {};
  const excluded = [];
  const byWeapon = {};
  for (const w of TL_PH_PLUNGE_WEAPONS) byWeapon[w.key] = { targets: 0, rows: 0, high: 0, low: 0 };
  let highCount = 0, lowCount = 0, rowCount = 0;
  for (const [name, ch] of Object.entries(tlChars)) {
    if (!ch || !Array.isArray(ch.actions)) continue;
    const realOwn = ch.actions.map((i) => tlActions[i]).filter((a) => a && a.c === name);
    const have = new Set(realOwn.map((a) => a.a));
    const missingDefs = TL_PH_PLUNGE_DEFS.filter((d) => !have.has(d.action));
    if (!missingDefs.length) continue;
    const missingActions = missingDefs.map((d) => d.action);
    if (Object.prototype.hasOwnProperty.call(TL_PH_PLUNGE_EXCLUDED, name)) {
      if (name !== '菈乌玛' || missingActions.join(',') !== 'high_plunge,low_plunge') {
        throw new Error('TL_PLACEHOLDER.plunge: 显式跳过对象状态漂移：' + name + ' 缺 ' + missingActions.join(','));
      }
      excluded.push({
        name, gk: ch.gk, weapon: ch.wp, missingSides: missingActions,
        realOwnActionCount: realOwn.length,
        reason: TL_PH_PLUNGE_EXCLUDED[name],
      });
      continue;
    }
    const rows = [];
    const element = ch.wp === 'catalyst' ? TL_PH_PLUNGE_EDITOR_EL_TO_TL[ch.el] : 0;
    if (!Number.isInteger(element) || element < 0 || element >= TL_ELEMENTS.length || !TL_ELEMENTS[element]) {
      throw new Error('TL_PLACEHOLDER.plunge: 目标元素下标非法：' + name + ' editorEl=' + ch.el + ' tlElement=' + element);
    }
    for (const def of missingDefs) {
      const recipe = recipes[ch.wp + '/' + def.action];
      if (!recipe) throw new Error('TL_PLACEHOLDER.plunge: 缺少模板 ' + ch.wp + '/' + def.action);
      const al = recipe.chosen.al, cq = recipe.chosen.cq, hit = recipe.chosen.hit;
      const row = {
        c: name, a: def.action, p: '', st: 'plunge', ni: 0,
        al, cq, f: recipe.chosen.f.slice(),
        hm: [[hit, hit, def.abilityId, element]],
        // 只在独立数据表白名单：不复制任何真实角色效果/元素附魔/状态/冷却/能量/粒子/资源/ICD/体力。
        ef: [], efp: [], cd: [], en: [], pa: [], sr: [], sc: [[]],
        air: 0, rf: null, hxd: null, stm: null, pr: [],
        plProxy: tlPhPlungeProxy(recipe, element),
      };
      rows.push(row);
      rowCount++;
      if (def.action === 'high_plunge') highCount++; else lowCount++;
      const wc = byWeapon[ch.wp];
      wc.rows++;
      if (def.action === 'high_plunge') wc.high++; else wc.low++;
    }
    actions[name] = rows;
    byWeapon[ch.wp].targets++;
    targets[name] = {
      gk: ch.gk, weapon: ch.wp, editorEl: ch.el, element,
      elementName: TL_ELEMENTS[element],
      generated: rows.map((r) => r.a),
      existingRealSides: TL_PH_PLUNGE_DEFS.filter((d) => have.has(d.action)).map((d) => d.action),
    };
  }
  if (rowCount !== TL_PH_PLUNGE_EXPECTED.rows || Object.keys(actions).length !== TL_PH_PLUNGE_EXPECTED.targets ||
      highCount !== TL_PH_PLUNGE_EXPECTED.high || lowCount !== TL_PH_PLUNGE_EXPECTED.low) {
    throw new Error('TL_PLACEHOLDER.plunge: 汇总漂移，实际 rows=' + rowCount + ' targets=' + Object.keys(actions).length +
      ' high=' + highCount + ' low=' + lowCount + '，期望 ' + JSON.stringify(TL_PH_PLUNGE_EXPECTED));
  }
  if (excluded.length !== 1 || excluded[0].name !== '菈乌玛') {
    throw new Error('TL_PLACEHOLDER.plunge: 显式排除名单漂移，实际 ' + excluded.map((x) => x.name).join('、'));
  }
  return {
    version: 'v0.37', kind: 'timing-approx', generatedAt,
    recipe: TL_PH_PLUNGE_RECIPE, template: TL_PH_PLUNGE_TEMPLATE,
    purpose: '下落攻击纯数据占位：只供审计/未来显式接入，不进入现运行期动作选择，不进入参考表',
    consumerPolicy: 'data-only：timeline_core 不读取 TL_PLACEHOLDER.plunge；保留 R-A4 与现有动作选择；参考表不读取 TL_PLACEHOLDER',
    policy: '口径A：同武器·同action的普通单段基线（sc=[[]]；能力9/10；非法器物理0/法器自身元素）；逐字段等权算术均值后半入取整；仅 f4/f5/f6/f12 归一为al；f7保留自身均值；只生成非真实缺失侧',
    referenceTablePolicy: '零写入：不改变 TL_ACTIONS/TL_CHARS/TL_HOLD/TL_CHARGE_HOLD/TL_META.stats，也不重生成或修改 data_action_timing.js',
    sourceRealCounts: { characters: realChars, rows: allRealPlunge.length, high: realHigh, low: realLow },
    summary: {
      rows: rowCount, targets: Object.keys(actions).length, high: highCount, low: lowCount,
      byAction: { high_plunge: highCount, low_plunge: lowCount },
      byWeapon, templates: Object.keys(recipes).length,
    },
    exclusions: {
      explicitNoPlungeFill: excluded,
      wholeCharacterNoTimeline: {
        source: 'TL_NO_TIMELINE', policy: '整角色无动作时序，不在 TL_CHARS；不补任何下落动作',
        count: noTimeline.length, names: noTimeline.slice(),
      },
      note: '米提亚/无 gcsim 的整角色已在 TL_NO_TIMELINE；不因缺下落而新增任何角色级排除。菈乌玛的真实动作与已有真实 high/low 全保留，只不生成她的两条占位。',
    },
    recipes, actions, targets,
  };
}

function buildTimelinePlaceholders() {
  const actions = {};
  const hold = {};
  const chargeHold = {};
  let aimRecipe = null;

  // ---- A. 旋转大剑型：唯一严格同型真实样本诺艾尔 ----
  const spinRows = tlPhRealRows(TL_PH_SPIN_DONOR).filter((a) => a.a === 'charge');
  if (spinRows.length !== 1) {
    throw new Error('TL_PLACEHOLDER: 旋转型真实同型施主诺艾尔应恰有 1 条 charge，实际 ' + spinRows.length);
  }
  const spinDonor = spinRows[0];
  if (!Array.isArray(spinDonor.hm) || spinDonor.hm.length !== 2 ||
      spinDonor.hm[0][2] !== TL_PH_GENERIC_CHARGE_ABILITY || spinDonor.hm[1][2] !== TL_PH_GENERIC_CHARGE_FINISHER) {
    throw new Error('TL_PLACEHOLDER: 诺艾尔 charge 命中语义标签与 v0.37 配方不符，拒绝静默套用');
  }
  const spinTiming = {
    al: tlPhStat([spinDonor.al]),
    cq: tlPhStat([spinDonor.cq]),
    f: Array.from({ length: 14 }, (_, i) => tlPhStat([spinDonor.f[i]])),
    hits: spinDonor.hm.map((h, i) => ({
      index: i, abilityId: i === 0 ? TL_PH_GENERIC_CHARGE_ABILITY : TL_PH_GENERIC_CHARGE_FINISHER, element: TL_PH_ELEMENT_PHYSICAL,
      snap: tlPhStat([h[0]]), dmg: tlPhStat([h[1]]),
    })),
  };
  const spinBasisSummary = '单施主诺艾尔唯一同型真实样本：al/cq/f/两段命中均单值直接采用（单样本下众数=均值=原值；非实测）';
  const spinSourceNote = '动作轴凑数：同武器·旋转大剑型，真实同型施主仅诺艾尔；只借时序，不移植技能数值/效果/资源/伤害/附着';
  const spinFirstHit = spinDonor.hm[0][0];
  const spinChargeHoldTemplate = Object.assign({}, tlChargeHold[TL_PH_SPIN_DONOR] || {});
  for (const target of TL_PH_SPIN_TARGETS) {
    if (!tlChars[target]) throw new Error('TL_PLACEHOLDER: 缺少旋转型目标角色 ' + target);
    if (tlPhRealRows(target).some((a) => a.a === 'charge')) continue; // 真实数据优先：有真实 charge 者整族跳过
    const pr = target === '雷泽' ? tlPhPrForbidStatusKeys(['razor-q']) : [];
    // 迪希雅属连续斩击 5 人，本轮严格不生成；雷泽 Q（状态211）明文禁重击，借现成 pr 门槛。
    const ph = tlPhMeta('spinClaymore', {
      style: 'spin-claymore', styleLabel: '旋转大剑型重击', method: 'single-same-style-donor-copy',
      methodLabel: '唯一同型施主同值采用（单样本众数=均值）',
      donors: [TL_PH_SPIN_DONOR], donorCount: 1,
      basisSummary: spinBasisSummary, sourceNote: spinSourceNote,
      targetStateRule: pr.length ? '自身状态禁令（pr）' : '',
    });
    actions[target] = [{
      c: target, a: 'charge', p: '', st: 'charge', ni: 0,
      al: spinDonor.al, cq: spinDonor.cq, f: spinDonor.f.slice(),
      // 命中时序来自真实施主；标签重映射为目标通用语义（41/353），元素为物理 0；不复制施主专有技能名。
      hm: spinDonor.hm.map((h, i) => [Number(h[0]), Number(h[1]), i === 0 ? TL_PH_GENERIC_CHARGE_ABILITY : TL_PH_GENERIC_CHARGE_FINISHER, TL_PH_ELEMENT_PHYSICAL]),
      // 白名单之外全部清空：目标自身可用的既有状态/机制仍由 core 原逻辑处理；不覆盖默认重击体力消耗。
      ef: [], efp: [], cd: [], en: [], pa: [], sr: [], sc: [[]], air: 0, rf: null, hxd: null, stm: null, pr,
      placeholder: ph,
    }];
    chargeHold[target] = {
      holdMs: TL_PH_HOLD_MS, holdFrames: TL_PH_HOLD_FRAMES, basis: 'placeholder',
      rule: spinChargeHoldTemplate.rule || 'v0.29-charge-15f', ruleFrames: TL_PH_HOLD_FRAMES,
      evidenceFrame: spinFirstHit, evidenceBasis: 'hm', evidenceDetail: 'TL_PLACEHOLDER←诺艾尔首 hit snapshot=' + spinFirstHit,
      primaryAl: spinDonor.al, primaryScenario: 'charge_direct', multi: 1,
      placeholder: { kind: 'timing-approx', recipe: 'spinClaymore', donors: [TL_PH_SPIN_DONOR] },
    };
  }

  // ---- B. 连续斩击型：严格无同型真实完整样本 → 本轮不生成 ----
  // 说明：荒泷一斗是乱神之怪力资源门控、离散「荒泷逆袈裟」单斩（另有无线冷态单斩），
  // 不是「持续消耗体力快速连续斩击」的同类完整动作；按 2026-12-20 用户最终口径暂不填。
  // 迪希雅、优菈、迪卢克、北斗、卡维均保持无合成 charge（真实数据若未来加入则自动可选中）。
  const slashReserved = {
    action: 'charge', style: 'continuous-slash', targets: TL_PH_SLASH_TARGETS.slice(), status: 'not-generated',
    reason: '严格口径无同武器同攻击方式的真实完整样本；用户已决定暂不填（不拿荒泷一斗资源门控逆袈裟近似）',
    evaluatedButNotEligibleDonors: ['荒泷一斗（逆袈裟为乱神之怪力门控；冷态默认实为无层数 Saichimonji 单斩）'],
  };

  // ---- C. 莉奈娅：入战普通弓两档（tap hold=0 / 满蓄 hold=1），同数据档数弓手14人 ----
  if (!tlPhRealRows(TL_PH_LINNEA).some((a) => a.a === 'aim')) {
    const donorRows = { 0: [], 1: [] };
    const includedDonors = [];
    const excludedHold2 = [];
    for (const [name, ch] of Object.entries(tlChars)) {
      if (name === TL_PH_LINNEA || !ch || ch.wp !== 'bow') continue;
      const raw = readJsonIf(path.join(GCSIM, 'characters', ch.gk + '.json'));
      if (!raw || !Array.isArray(raw.actions)) continue;
      const rawAims = raw.actions.filter((a) => a.action === 'aim');
      const holds = rawAims.map((a) => (a.params && Number.isInteger(a.params.hold) ? a.params.hold : null)).filter((x) => x !== null);
      const maxExplicitHold = holds.length ? Math.max(...holds) : -1;
      if (holds.includes(2)) {
        excludedHold2.push({ name, gk: ch.gk, maxExplicitHold, reason: 'gcsim raw 有 hold=2，档数结构与莉奈娅（最多 hold=1）不同' });
        continue;
      }
      if (maxExplicitHold > 1) continue;
      const raw0 = rawAims.find((a) => a.params && a.params.hold === 0);
      // 多 row（如九条/珐露珊/恰斯卡的状态特化）只取通用原始满蓄命中；别名 params 缺失行不取。
      // 夜兰是单档弓但唯一 hold=1 原始行叫 Breakthrough Barb（脱战破局特殊观测），
      // 她仍是一档弓手；按报告口径保留为普通 hold=1 唯一行，不能因结果离群剔除。
      const hold1Raw = rawAims.filter((a) => a.params && a.params.hold === 1);
      const raw1 = hold1Raw.find((a) => (a.hitmarks || []).some((h) => h.ability === 'Fully-Charged Aimed Shot')) ||
        (hold1Raw.length === 1 ? hold1Raw[0] : null);
      const tl0 = raw0 ? tlPhAimCanonicalRow(name, raw0) : null;
      const tl1 = raw1 ? tlPhAimCanonicalRow(name, raw1) : null;
      if (!tl0 || !tl1) {
        excludedHold2.push({ name, gk: ch.gk, maxExplicitHold, reason: '没有可配对的通用 hold=0/1 真实 TL 行，不参与统计' });
        continue;
      }
      donorRows[0].push({ name, gk: ch.gk, tl: tl0 });
      donorRows[1].push({ name, gk: ch.gk, tl: tl1 });
      includedDonors.push(name);
    }
    if (!donorRows[0].length || donorRows[0].length !== donorRows[1].length) {
      throw new Error('TL_PLACEHOLDER: 莉奈娅同档弓手样本为空或两档不配对');
    }
    const aimStats = {};
    for (const tier of ['0', '1']) {
      const rows = donorRows[tier];
      const scalars = {};
      for (const fld of ['al', 'cq']) scalars[fld] = tlPhStat(rows.map((r) => r.tl[fld]));
      const fstats = Array.from({ length: 14 }, (_, i) => tlPhStat(rows.map((r) => (r.tl.f || [])[i])));
      const snap = tlPhStat(rows.map((r) => (r.tl.hm && r.tl.hm[0] ? r.tl.hm[0][0] : null)));
      const dmg = tlPhStat(rows.map((r) => (r.tl.hm && r.tl.hm[0] ? r.tl.hm[0][1] : null)));
      const all = { al: scalars.al, cq: scalars.cq, f: fstats, snap, dmg };
      for (const [k, s] of [['al', scalars.al], ['cq', scalars.cq], ['snap', snap], ['dmg', dmg], ...fstats.map((s, i) => ['f' + i, s])]) {
        if (s.n === 0 || s.chosen === null) throw new Error('TL_PLACEHOLDER: 莉奈娅 hold=' + tier + ' 字段 ' + k + ' 无可统计样本');
        if (!Number.isFinite(s.chosen) || s.chosen < 0 || Math.floor(s.chosen) !== s.chosen) throw new Error('TL_PLACEHOLDER: 非整数统计值 ' + k);
      }
      aimStats[tier] = all;
    }
    const aimChosenRow = (tier) => {
      const st = aimStats[tier];
      return {
        al: st.al.chosen, cq: st.cq.chosen, f: st.f.map((s) => s.chosen),
        snap: st.snap.chosen, dmg: st.dmg.chosen,
      };
    };
    const chosen0 = aimChosenRow('0');
    const chosen1 = aimChosenRow('1');
    const donorNames = includedDonors.slice();
    const a0st = aimStats['0'].al;
    const a0Tie = a0st.tiedTop.length ? a0st.tiedTop.join('/') : String(a0st.mode);
    const a0TopCount = a0st.freq.length ? a0st.freq[0][1] : 0;
    const aimBasis1 = '逐字段众数优先：全部字段有唯一众数（n=' + donorNames.length + '；al/cq/f/主命中），无均值兜底';
    const aimBasis0 = '逐字段众数优先：cq、f[to_dash]、f[to_jump]、主命中取唯一众数；al 与其余 f 槽最高频 ' +
      a0Tie + ' 并列（各' + a0TopCount + '票）→均值' + a0st.meanRaw + '→半入取整' + a0st.chosen + '（n=' + a0st.n + '）';
    const aimSourceNote = '动作轴凑数：入战普通瞄准（不采用脱战被动4快捷箭）；同武器·同数据蓄力档数（gcsim 仅 hold=0/1）的其他弓手' + donorNames.length + '人；逐字段唯一众数优先，最高频并列/全不同则均值半入取整';
    const basePh = (tier) => tlPhMeta('linneaAim', {
      style: 'linnea-aim-in-combat', styleLabel: '入战普通瞄准（' + (tier === '1' ? '满蓄 hold=1' : '未蓄力 tap hold=0') + '）',
      method: 'per-field-mode-else-mean-half-up',
      methodLabel: '逐字段唯一众数优先；最高频并列/全不同则等权均值半入取整',
      donors: donorNames.slice(), donorCount: donorNames.length,
      state: 'in-combat', tier: tier === '1' ? 'hold=1' : 'hold=0', maxHold: 1,
      basisSummary: tier === '1' ? aimBasis1 : aimBasis0, sourceNote: aimSourceNote,
      passive4OutOfCombatUsed: false,
    });
    // 主输出：两档 aim。p='' 是弓 LMB tap 落点，p='hold=1' 是入战满蓄；没有 hold=2，也没有 charge。
    actions[TL_PH_LINNEA] = [
      {
        c: TL_PH_LINNEA, a: 'aim', p: '', st: 'aim', ni: 0,
        al: chosen0.al, cq: chosen0.cq, f: chosen0.f, hm: [[chosen0.snap, chosen0.dmg, TL_PH_AIM_TAP_ABILITY, TL_PH_ELEMENT_PHYSICAL]],
        ef: [], efp: [], cd: [], en: [], pa: [], sr: [], sc: [[]], air: 0, rf: null, hxd: null, stm: null, pr: [],
        placeholder: basePh('0'),
      },
      {
        c: TL_PH_LINNEA, a: 'aim', p: 'hold=1', st: 'aim', ni: 0,
        al: chosen1.al, cq: chosen1.cq, f: chosen1.f, hm: [[chosen1.snap, chosen1.dmg, TL_PH_AIM_FULL_ABILITY, TL_PH_ELEMENT_GEO]],
        ef: [], efp: [], cd: [], en: [], pa: [], sr: [], sc: [[]], air: 0, rf: null, hxd: null, stm: null, pr: [],
        placeholder: basePh('1'),
      },
    ];
    hold[TL_PH_LINNEA] = {
      aim: [
        { p: '', holdMs: 0, releaseFrame: chosen0.snap, entry: chosen0.snap },
        { p: 'hold=1', holdMs: Math.round(chosen1.snap * 1000 / 60), releaseFrame: chosen1.snap, entry: chosen1.snap },
      ],
    };
    aimRecipe = {
      action: 'aim', state: 'in-combat', maxHold: 1, tiers: ['hold=0', 'hold=1'],
      method: 'per-field unique mode else unweighted mean; non-negative frames round half up',
      includedDonors: donorNames.slice(), excludedHold2, excludedNote: '希格雯天赋未写明文二段，但 gcsim 实际有 hold=2（三档），为保持同数据档数排除；脱战 passive4 与 hold=2 均不进池',
      donorRowsByTier: { '0': donorRows[0].map((r) => r.name), '1': donorRows[1].map((r) => r.name) },
      chosen: { '0': chosen0, '1': chosen1 }, stats: aimStats,
      holdTiers: hold[TL_PH_LINNEA].aim,
    };
  }

  const summary = {
    actionRows: Object.values(actions).reduce((n, a) => n + a.length, 0),
    actionTargets: Object.keys(actions).length,
    chargeTargets: Object.keys(chargeHold).length, aimTargets: hold[TL_PH_LINNEA] ? 1 : 0,
    spinTargets: Object.values(actions).filter((rows) => rows.some((a) => a.a === 'charge')).length,
    slashTargets: 0,
  };
  return {
    version: 'v0.37', kind: 'timing-approx', generatedAt: new Date().toISOString(),
    purpose: '动作轴预览专用纯时序凑数；不进入 TL_ACTIONS/TL_CHARS/TL_HOLD/TL_CHARGE_HOLD/TL_META/ACTION_TIMING_DATA',
    policy: '同武器+同类攻击方式；一施主一规范代表行；逐字段唯一众数优先，最高频并列/全不同则均值半入取整；只取时序不复制技能数值/状态/资源/伤害',
    referenceTablePolicy: '不进入 ACTION_TIMING_DATA（参考表生成器不读取本常量）',
    cohorts: {
      spinClaymore: { style: '旋转大剑型', targets: TL_PH_SPIN_TARGETS.slice(), donor: TL_PH_SPIN_DONOR, status: 'generated' },
      continuousSlashClaymore: slashReserved,
      linneaAim: { style: '入战普通弓两档（同数据档数）', target: TL_PH_LINNEA, status: hold[TL_PH_LINNEA] ? 'generated' : 'skipped-real-exists' },
    },
    // 给后续 linked-charge 的预留扩展点：本轮不写任何联动数值/规则；后续只应作用于带 placeholder 的合成行。
    linkedCharge: {
      hook: 'tlCorePlaceholderLinkedChargeHook', owner: 'linked-charge', status: 'reserved-not-implemented',
      targets: ['迪卢克', '北斗', '娜维娅', '卡维'],
      note: '本轮仅时序层，不含四条联动数值；后续规则只可挂 placeholder.kind=timing-approx 的合成 charge 变体，禁止改真实变体；Q 状态门控由 core 预选 guard + pr 处理（雷泽 razor-q=211 已写入合成行 pr）。',
    },
    recipes: {
      spinClaymore: {
        donor: TL_PH_SPIN_DONOR, targetStyle: '旋转大剑型（持续耗体力旋转大剑+终止强化挥砍，诺艾尔原文同型）',
        method: '唯一严格同型真实施主单值直接采用（单样本下众数=均值），只取 al/cq/f/hm 时序',
        fieldBasis: { al: 'single', cq: 'single', f: 'single-per-slot', hits: 'single' }, stats: spinTiming,
        limitations: '诺艾尔为唯一同型真实样本；9 人实际帧数/旋转跳数/终击时点未实测。诺艾尔行最早可排队79f、终击118f、动画200f；若79f即换动作，终击/后摇按引擎取消语义不会走完。',
        notCopied: ['abilityId(专有)', 'effects/ef/efp', 'cooldowns/cd', 'energy/en', 'particles/pa', 'status/sc', 'special_resources/sr', 'stamina override/stm', 'hxd/ICD/hitlag', 'pv/ht/v035', '元素（统一目标物理0）'],
      },
      continuousSlashClaymore: slashReserved,
      linneaAim: aimRecipe || { action: 'aim', status: 'skipped-real-exists（目标已有真实 aim，不生成凑数）' },
    },
    actions, hold, chargeHold, summary,
  };
}

const TL_PLACEHOLDER = buildTimelinePlaceholders();
// v0.37 / plunge-data：独立下落占位子层；不改动上面既有重击/瞄准 placeholder 的任何字段/形状。
// 仅新增顶层 P.plunge；timeline_core 只读 P.actions/hold/chargeHold，不读本子层。
TL_PLACEHOLDER.plunge = buildTimelinePlungePlaceholders(TL_PLACEHOLDER.generatedAt);
const generatedAt = new Date().toISOString();
const meta = {
  version: '1',
  generatedAt,
  sources: { gcsim: GCSIM_SRC.replace(/\\/g, '/'), genshinDb: DB_SRC.replace(/\\/g, '/') },
  stats,
};
const tlAlias = {};
for (const [name, gk] of editorToGk) tlAlias[name] = gk;

const out = [];
out.push('/* 自动生成，请勿手工编辑：由 tools/gen_timeline_data.mjs 从 gcsim-extract + genshin-db 生成。');
out.push(' * 只定义全局 const，无副作用；运行时以「编辑器角色标准名」（data_avatars.js 的 AVATARS[].name）索引。');
out.push(' * 数据源与生成时间见 TL_META；不要在本文件里写逻辑。 */');
const push = (name, value) => out.push('const ' + name + ' = ' + JSON.stringify(value) + ';');
push('TL_META', meta);
// P3 / §1.1：特殊资源字典（Wave2：4 资源 / 3 角色；未列入的角色资源门槛不输出）
push('TL_RES', TL_RES);
push('TL_CHARS', tlChars);
push('TL_ACTIONS', tlActions);
push('TL_STANCE_ATTACK', TL_STANCE_ATTACK_ROWS);
push('TL_STATUS_KEYS', statusKeys);
push('TL_STATUSES', TL_STATUSES);
push('TL_KINDS', TL_KINDS);
push('TL_OPS', TL_OPS);
push('TL_ABILITIES', tlAbilities);
push('TL_ELEMENTS', TL_ELEMENTS);
push('TL_HOLD', tlHold);
// v0.27 / P1：LMB 长按（普攻 ↔ 重击）阶段阈值与 E 重按 CD 豁免表
push('TL_CHARGE_HOLD', tlChargeHold);
// v0.37：动作轴专用纯时序凑数层（独立常量；不参与 TL_ACTIONS/参考表/真实 hold 表统计）
push('TL_PLACEHOLDER', TL_PLACEHOLDER);
push('TL_E_RECAST_CD_BYPASS', E_RECAST_CD_BYPASS_ROWS);
// v0.30：杜林黑白重按互删数据表（v0.29 core 兜底表迁移；旧数据缺表时 core 仍回退兜底）
push('TL_ACTION_VARIANT_STATUS_REMOVE', ACTION_VARIANT_STATUS_REMOVE_ROWS);
push('TL_ENEMY_DROPS', tlEnemyDrops);
push('TL_CONS', tlCons);
push('TL_CONS_BLOCKED', tlConsBlocked);
// v0.26 / P4c：CD 重置等命座机制白名单（逐角色硬编码 + source_mechanics/cons 门控；引擎侧 TL_CONS_MECH）
push('TL_CONS_MECH', tlConsMech);
push('TL_NO_TIMELINE', noTimeline);
push('TL_ALIAS', tlAlias);
push('TL_TRAVELER', tlTraveler);
// v0.15：效果自身 hitmark（按最终状态键挂载；只新增常量，不改既有常量/语义）
push('TL_FXHITS', TL_FXHITS);
// v0.22 / Q80：状态时长/结束条件规则（effect_conditions.json 数据化；与 core 手写 TL_STATUS_RULES 同语义）
push('TL_STATUS_RULE_DATA', TL_STATUS_RULE_DATA);
// v0.25 / §8：end_with_status 白名单（动作族 → 目标状态移除；白名单驱动，见 gen 8.6c）
push('TL_STATUS_END_ACTION', TL_STATUS_END_ACTION);
// v0.21 / Q78：普通攻击“立即取消”例外表（(角色, normal_index) 锁定；空表也写 {}，引擎可判空）
push('TL_NORMAL_CANCEL_LOCK', tlNormalCancelLock);
// v0.23 / Q92：元素反应数据层（ICD 表 / 反应常量 / 反应→机制规则 / 效果元素附着表；
// 逐 hit 附着与 hitlag 在 TL_ACTIONS[].hxd 可选字段，与 hm 等长）。
push('TL_ICD', TL_ICD);
push('TL_RX_CONST', TL_RX_CONST);
push('TL_RX_MECH', TL_RX_MECH);
push('TL_ELEM_APP', TL_ELEM_APP);
// v0.27 / P3：HP 变化规则表（治疗 / 加血 / 扣血 / 生命之契 → % 最大生命；数据见 tools/timeline_hp_mech.json）
push('TL_HP_META', TL_HP_META);
push('TL_HP_MECH', TL_HP_MECH);
const code = out.join('\n') + '\n';
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, code, 'utf8');
const size = Buffer.byteLength(code, 'utf8');
const kb = (n) => (n / 1024).toFixed(1) + 'KB';

// ---------- 10. 统计输出 ----------
console.log('已生成 ' + path.relative(ROOT, OUT_PATH).replace(/\\/g, '/') + '（' + (size > 1024 * 1024 ? (size / 1024 / 1024).toFixed(2) + 'MB' : kb(size)) + '）');
// v0.23：数据扩张后的体积验收上限（Q92 数据层新增 TL_ICD/TL_RX_CONST/TL_RX_MECH/TL_ELEM_APP + 逐 hit hxd）。
if (size >= 1024 * 1024) {
  console.warn('⚠ data_timeline.js 体积 ' + (size / 1024).toFixed(1) + 'KB 达到/超过 v0.23 的 1MB 验收上限（需压缩设计）');
}
console.log('角色：' + stats.chars + ' 条（含旅行者隐藏条目 ' + Object.keys(tlTraveler).length + '）；动作变体：' + stats.actions +
  '；状态：' + stats.statuses + '；命座：' + consStat.levels + ' 个等级 / ' + Object.keys(tlCons).length + ' 个角色有差分');
console.log('v0.37 动作轴凑数 TL_PLACEHOLDER（不进参考表）：' + TL_PLACEHOLDER.summary.actionRows + ' 行 / ' +
  TL_PLACEHOLDER.summary.actionTargets + ' 角色；旋转大剑 ' + TL_PLACEHOLDER.summary.spinTargets +
  ' 人（施主 ' + TL_PH_SPIN_DONOR + '）；连续斩击 ' + TL_PLACEHOLDER.summary.slashTargets + ' 人（严格口径暂不填）；莉奈娅 aim ' +
  TL_PLACEHOLDER.summary.aimTargets + ' 人 / 2 档（同档施主 ' + ((TL_PLACEHOLDER.recipes.linneaAim.includedDonors || []).length) + ' 人）');
console.log('v0.37 下落纯数据占位 TL_PLACEHOLDER.plunge（不消费/不进参考表）：' + TL_PLACEHOLDER.plunge.summary.rows + ' 行 / ' +
  TL_PLACEHOLDER.plunge.summary.targets + ' 角色（high ' + TL_PLACEHOLDER.plunge.summary.high + ' / low ' +
  TL_PLACEHOLDER.plunge.summary.low + '；显式跳过菈乌玛2条，真实 high/low 122条不改）');
console.log('无时序角色（' + noTimeline.length + '）：' + (noTimeline.join('、') || '无'));
console.log('gcsim 有数据但编辑器没有的角色：' + (gcsimOnly.join('、') || '无'));
console.log('命中裁剪：总 ' + hmStat.total + '，保留 ' + hmStat.kept + '，裁剪 ' + (hmStat.dropNegative + hmStat.dropCross + hmStat.dropName) +
  '（负数 snapshot ' + hmStat.dropNegative + ' / 跨动作族 ' + hmStat.dropCross + ' / 命名模式 ' + hmStat.dropName + '）');
const uncertainTop = [...hmStat.uncertainAbil.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
if (hmStat.uncertainKept) {
  console.log('  无法用跨动作族进一步判定的保留命中：' + hmStat.uncertainKept + ' 条 / ' + hmStat.uncertainAbil.size +
    ' 种 ability（按“宁可保留”处理；例：' + uncertainTop.map(([a]) => a).join('、') + '）');
}
console.log('效果：总 ' + effStat.total + '，保留 ' + effStat.kept + '；裁剪 ICD ' + effStat.icd + ' / duration<=0 ' + effStat.zeroDur + ' / 重复 ' + (effStat.dup || 0));
if (ruleDrivenEfOmitStat.total) {
  console.log('规则驱动剔除 effect（v0.26/Q109）：' + ruleDrivenEfOmitStat.total + ' 行（C0 ' + ruleDrivenEfOmitStat.c0 +
    ' / 命座变体 ' + ruleDrivenEfOmitStat.cons + '）；' + Object.keys(ruleDrivenEfOmitStat.byKey).map((k) => k + '×' + ruleDrivenEfOmitStat.byKey[k]).join('、') +
    '（opal-fire-state 改由 core 规则驱动，数据不再有 Q/C6 专属 ef；effect_owners 自动规则同步排除 ' + (OWNERS.ruleDrivenOmit || 0) + ' 行）');
}
{
  const efAfter = tlActions.reduce((n, a) => n + (a.ef || []).length, 0);
  if (effectTrim.variants) {
    console.log('天赋单效果裁决（T20/§5.6.1 规则 3，v0.13 改为 offAxis 标记）：处理 ' + effectTrim.variants + ' 个变体，标记 ' +
      effectTrim.marked + ' 条次要效果 offAxis=1（A/E/Q/T4/T5 每个类别只保留一个主要效果名；优先持续时间更长者、infinite 视为最长、平局取先出现；不再删除；v0.18 起「其他」类别也标 offAxis 不显示）；裁决后效果 ' + efAfter + ' 条');
    // 详细清单可能上百行：只打印前 12 条，便于排查且不刷屏
    for (const d of effectTrim.details.slice(0, 12)) console.log('  · ' + d);
    if (effectTrim.details.length > 12) console.log('  · …其余 ' + (effectTrim.details.length - 12) + ' 个变体省略（完整清单见 TL_META.stats）');
  } else {
    console.log('天赋单效果裁决（T20）：没有需要裁决的变体；效果 ' + efAfter + ' 条');
  }
}
console.log('能量：drain ' + energyStat.drain + ' 条保留；add_energy ' + energyStat.addDropped + ' 条已丢弃（v1 不模拟随机回能）');
console.log('粒子：direct_hit ' + particleStat.direct + ' 行，聚合到变体 ' + particleStat.attached + ' 条；persistent/passive/reaction ' + particleStat.droppedKind + ' 行未挂到动作');
console.log('腾空标记：0=' + airStat.none + '，1=' + airStat.setAirborne + '，2=' + airStat.window + '（C0 数据没有 SetAirborne 的 1 类）');
if (alStat.fallback || alStat.droppedDegenerate) console.log('动画长度补洞：' + alStat.fallback + ' 个变体用帧表补 al；丢弃退化变体 ' + alStat.droppedDegenerate + ' 个');
console.log('状态中文名：' + statusNaming.name.total + ' 条（效果名 ' + statusNaming.name.effect + ' / 命座名 ' + statusNaming.name.cons +
  ' / 回退天赋名 ' + statusNaming.name.talent + ' / 回退角色名 ' + statusNaming.name.char + '）');
console.log('  取名来源（最终名字口径）：标签 ' + (statusNaming.extra.methods.label || 0) + ' / 正文 ' + (statusNaming.extra.methods.desc || 0) +
  ' / 类别名 ' + (statusNaming.extra.methods.kind || 0) + ' / 命座名 ' + (statusNaming.extra.methods.cons || 0) +
  ' / 通用持续时间 ' + (statusNaming.extra.methods.generic || 0) + ' / 双E/Q词条 ' + (statusNaming.extra.methods.dual || 0) +
  ' / 近邻容差 ' + (statusNaming.extra.methods.near || 0) + ' / 召唤物天赋名 ' + (statusNaming.extra.methods.summonTalent || 0) +
  ' / a1·a4 强证据 ' + (statusNaming.extra.methods.a1a4 || 0) + ' / 键名·英文正文 ' + (statusNaming.extra.methods.keyDesc || 0) +
  ' / 回退天赋名 ' + (statusNaming.extra.methods.fallbackTalent || 0) + ' / 回退角色名 ' + (statusNaming.extra.methods.fallbackChar || 0) +
  '（其中英文对照 ' + statusNaming.extra.enMatch + '；时长与所有文本都对不上 ' + heuristic.durMismatch + '）');
console.log('  证据档（Q54/R-N7）：严格 ≤' + NAME_TOL.strict + ' 帧 ' + statusNaming.via.strict + ' / 放宽 ≤' + NAME_TOL.relaxed + ' 帧 ' +
  statusNaming.via.relaxed + ' / 弱证据 ≤' + NAME_TOL.weak + ' 帧 ' + statusNaming.via.weak + ' / 近邻容差 ≤' + NEAR_TOL + ' 帧 ' +
  (statusNaming.via.near || 0) + ' / 状态键强证据（a1/a4）' + (statusNaming.via.key || 0) + ' / 非时长匹配（回退/类别名/命座名/ICD）' + statusNaming.via.fallback +
  '；绝对错误基准（最大 CD 开始延迟）' + stats.statusNaming.maxCdStartDelay + ' 帧' +
  (MAX_CD_START_DELAY_WHERE ? '（C0 来自 ' + MAX_CD_START_DELAY_WHERE + '）' : ''));
console.log('  第四轮复核（状态键硬证据）：a1/a4 强证据 ' + statusNaming.extra.a1a4 + ' 条（其中分类/名称变化 ' +
  (a1a4Records.length - statusNaming.extra.a1a4Same) + ' 条）/ C1–C6 扩展扫描命中 ' + statusNaming.extra.cScanExtended +
  ' 条 / 状态键 token ↔ 天赋英文正文 ' + statusNaming.extra.keyDesc + ' 条');
console.log('  v0.18 用户复核口径：规则1 召唤物（时间对上 ' + (statusNaming.extra.rule1.timeNamed || 0) + ' / 类别名 ' +
  (statusNaming.extra.rule1.kindName || 0) + ' / E、Q 无时间词条 ' + (statusNaming.extra.rule1.talentNoTime || 0) +
  ' / 通用严格对上 ' + (statusNaming.extra.rule1.genericStrict || 0) + ' / 转其他 ' + (statusNaming.extra.rule1.noTime || 0) + '）；' +
  '近邻容差 ' + statusNaming.extra.nearMiss + '；转其他 ' + statusNaming.extra.convertedOther +
  '（规则5 短时长 ' + statusNaming.extra.rule5.short + ' / 偏差过大 ' + statusNaming.extra.rule5.deviation + '）；无需复核 ' + statusNaming.extra.noReview);
console.log('  v0.14 第二轮复核（Q56）：英文对照命中 ' + statusNaming.extra.enMatch + ' / 通用持续时间 ' + statusNaming.extra.genericDuration +
  ' / 双E/Q词条 ' + statusNaming.extra.dualCombat + ' / 键名冲突（a1/a4 弱提示与证据分类不符）' + statusNaming.extra.keyConflict +
  ' / 状态键硬分类变化 ' + statusNaming.extra.catChanges);
if (catChangeRecords.length) {
  console.log('  状态键硬分类变化清单：');
  for (const r of catChangeRecords) {
    const ren = nameChangeRecords.find((x) => x.key === r.key);
    console.log('  · ' + r.role + ' / ' + r.key + '：' + r.from + ' → ' + r.to + '（键含 ' + r.raw + '）' +
      (ren ? '；天赋名 ' + ren.from + ' → ' + ren.to : ''));
  }
}
if (a1a4Records.length) {
  console.log('  a1/a4 强证据清单（' + a1a4Records.length + ' 条，按 -a1 → T4 / -a4 → T5）：');
  for (const r of a1a4Records) {
    const ch = (r.fromCat !== r.toCat || r.fromName !== r.toName);
    console.log('  · ' + r.role + ' / ' + r.key + '：' + r.fromCat + '·' + r.fromName + (ch ? ' → ' : '（不变）') + r.toCat + '·' + r.toName);
  }
}
if (cScanRecords.length) {
  console.log('  C1–C6 扩展扫描命中清单（' + cScanRecords.length + ' 条，不规范命名）：');
  for (const r of cScanRecords) console.log('  · ' + r.role + ' / ' + r.key + '：' + r.cat + '·' + r.name + '（raw ' + r.raw + '）');
}
console.log('offAxis 标记（T20/Q55）：C0 ' + offAxisStat.c0 + ' 条 / 命座差分 ' + offAxisStat.cons + ' 条（合计 ' + offAxisStat.total +
  ' 条；ef 条目第 6 元素，引擎保留、增益轴不显示）；最终产物 ef 条目数：C0 ' + c0EfCount + ' / 命座差分 ' + consEfCount +
  '（6 元组新增约 ' + (2 * offAxisStat.total) + ' 字节）');
console.log('延迟效果（v0.20/Q74 late=1）：人工白名单 ' + lateStat.allowEntries + ' 条目 / ' + lateStat.allowRows + ' 行；C0 标记 ' +
  lateStat.c0Rows + ' 行 / ' + lateStat.c0Keys.size + ' 键 / ' + lateStat.c0Chars.size + ' 角色 / ' + lateStat.c0Variants.size +
  ' 变体（人工 ' + lateStat.manualMarkedRows + ' / 自动 ' + lateStat.autoMarkedRows + '（仅自动 ' + lateStat.autoOnlyRows +
  '、重叠 ' + lateStat.bothRows + '）/ conditional ' + lateStat.condRows + '）；命座差分标记 ' + lateStat.consRows +
  ' 行（名单对账 ' + (lateStat.mismatch.length ? '失败 ' + lateStat.mismatch.length + ' 条' : '通过') + '）');
console.log('  effect_owners 自动规则：源 ' + lateStat.autoSourceRows + ' 行 / ' + lateStat.autoEntries + ' 键 / ' + lateStat.autoSourceChars +
  ' 角色 / ' + lateStat.autoSourceStarts + ' 个 starts（relation delayed 分布 world ' + lateStat.byRelation.world + ' / artifact ' +
  lateStat.byRelation.artifact + ' / conditional ' + lateStat.byRelation.conditional + '）；未命中编辑器数据的 auto 键 ' + lateStat.autoEntriesNoHit.length +
  ' 个；手动 override 无 owners 组 ' + lateStat.manualOnlyEntries + ' 条；人工与 owners 冲突 ' + lateStat.overrideConflicts.length + ' 条');
console.log('  未标 late 的 start>al 行分类：artifact ' + lateStat.skipped.artifact + ' / conditional ' + lateStat.skipped.conditional +
  ' / icd ' + lateStat.skipped.icd + ' / 无 owners 键 ' + lateStat.skipped.unmatchedKey + ' / start 不在 owners delayed 行 ' + lateStat.skipped.unmatchedStart +
  (lateStat.skippedKeys.unmatchedKey.length ? '（示例 ' + lateStat.skippedKeys.unmatchedKey.slice(0, 8).join('、') + '）' : ''));
if (lateStat.condUnmapped.length) console.warn('⚠ conditional 行前置状态无法表达，未标 late：' + lateStat.condUnmapped.join('、'));
if (lateStat.overrideConflicts.length) {
  console.warn('⚠ 人工名单与 effect_owners 冲突（尊重人工、保留 late）：' + lateStat.overrideConflicts.map((x) => x.key + '[' + x.relations.join('/') + ']').join('、'));
}
console.log('普通攻击立即取消例外表（v0.21/Q78 TL_NORMAL_CANCEL_LOCK）：' + normalCancelLockStat.chars + ' 角色 / ' +
  normalCancelLockStat.pairs + ' 个 (角色,normal_index) 组 / ' + normalCancelLockStat.rows + ' 行 CSV' +
  '（表内角色数 ' + Object.keys(tlNormalCancelLock).length + '；空表 = 关闭“普攻立即取消”特性）');
{
  const fxs = stats.fxHitmarks;
  if (!fxs.available) {
    console.warn('⚠ 效果自身 hitmark：数据不可用（TL_FXHITS 为空）');
  } else {
    const sk = Object.entries(fxs.skipped).filter(([, n]) => n > 0).map(([k, n]) => k + ' ' + n).join(' / ') || '无';
    console.log('效果自身 hitmark（v0.15 / §5.1.7 / Q52）：来源 ' + fxs.source + '，总 ' + fxs.total + ' 条；' +
      '模型 ' + FX_MODELS.map((m) => m + ' ' + fxs.models[m]).join(' / ') + '；' +
      '参考系 ' + FX_REFS.map((r) => r + ' ' + fxs.references[r]).join(' / '));
    console.log('  已接入 TL_FXHITS：' + fxs.attachedEntries + ' 条目 / ' + fxs.attachedStatusKeys + ' 状态键（映射到状态键 ' +
      fxs.mappedEntries + ' 条目 / ' + fxs.mappedStatusKeys + ' 键）；未接入：' + sk);
    console.log('  按参考系：' + FX_REFS.map((r) => r + ' ' + (fxs.attachedByRef[r] || 0)).join(' / ') +
      '；白名单 ' + fxs.whitelist.source + '：' + fxs.whitelist.entries + ' 条（excluded ' + fxs.whitelist.excluded +
      ' 条，对账 mismatch ' + fxs.whitelist.mismatch + ' 条）');
  }
}
{
  const rxs = stats.reactions;
  const m = rxs.rxMech;
  console.log('元素反应数据（v0.23 / Q92；gcsim-extract v3.6）：TL_ICD ' + rxs.icd.entries + ' 个 (tag,group) 组合 / ' +
    rxs.icd.referencedPairs + ' 个引用组合（tag ' + rxs.icd.tags + ' / group ' + rxs.icd.groups + '）；' +
    'TL_RX_CONST ' + rxs.rxConst.reactions + ' 反应 / ' + rxs.rxConst.orderElements + ' 元素判定顺序 / 事件名 ' + rxs.rxConst.eventsTotal + ' 条');
  console.log('  TL_RX_MECH ' + m.mapped + ' 行 / ' + m.chars + ' 角色键（源 ' + m.total + ' 行，映射失败 ' + m.unmapped +
    '；覆盖反应 ' + m.reactionsCovered + '/' + RX_MAIN_KEYS.length + '）；TL_ELEM_APP ' + rxs.elemApp.total + ' 条（状态键解析 ' +
    rxs.elemApp.mappedStatus + ' / 无状态键 ' + rxs.elemApp.noStatusKey + ' / 状态键未解析 ' + rxs.elemApp.unresolvedStatus +
    ' / ICD 未解析 ' + rxs.elemApp.unresolvedIcd + '；源 unresolved ' + rxs.elemApp.sourceUnresolved +
    '；ownerless 动作起手 ' + rxs.elemApp.ownerlessActionStart + ' 条（排期 ' + rxs.elemApp.ownerlessScheduled +
    ' / hit-hxd 覆盖 ' + rxs.elemApp.ownerlessHitCovered + ' / 跨性别镜像登记 ' + (rxs.elemApp.ownerlessGenderMirrors || 0) + '；待办 无状态键 ' + rxs.elemApp.noStatusKeyPending +
    ' / 未解析 ' + rxs.elemApp.unresolvedStatusPending + '）' +
    '；动态吸收 ' + rxs.elemApp.dynamicAbsorb + ' / 动态跳过 ' + rxs.elemApp.dynamicSkip +
    '；别名去重 ' + rxs.elemApp.duplicateAlias + ' 条（aether*/lumine* 合并旅行者，源 ' + rxs.elemApp.sourceEntries + ' → 表 ' + rxs.elemApp.total + '））');
  console.log('  周期 tick 列表（v0.26 / Q108）：' + rxs.elemApp.tickRows + ' 行带 tick 字段（有 tickOffsets ' + rxs.elemApp.tickListed +
    ' / null ' + rxs.elemApp.tickNull + '；参考系 ' + Object.entries(rxs.elemApp.tickByReference || {}).map(([k, n]) => k + ' ' + n).join(' / ') +
    '；countKind ' + Object.entries(rxs.elemApp.tickByCountKind || {}).map(([k, n]) => k + ' ' + n).join(' / ') +
    '；source ' + Object.entries(rxs.elemApp.tickBySource || {}).map(([k, n]) => k + ' ' + n).join(' / ') +
    '；action_start 归属动作 ' + rxs.elemApp.tickActionRows + ' 行（其中 hitmarks 兜底 ' + rxs.elemApp.tickActionFromHitmarks +
    '；缺失 ' + rxs.elemApp.tickActionMissing + '；缺失=引擎不排期且不退回旧 period）' +
    '；刷新链 anchor ' + rxs.elemApp.tickAnchorRows + ' 行；动作筛选 hint ' + rxs.elemApp.tickHintRows + ' 行）');
  const h = rxs.hxd;
  console.log('  逐 hit hxd：' + h.hitmarks + ' 槽位 / 有数据 ' + h.withData + '（' + (h.coverage * 100).toFixed(1) + '%）' +
    '；变体 ' + h.variants + ' / 角色 ' + h.chars + '；hitlag 字段 ' +
    (h.hitlagFields ? '已出现 ' + h.hitlagFields + ' 个 hit（halt 分布 ' + JSON.stringify(h.halts) + '）' : '缺失（haltFrames/factor 按 0，不编造）') +
    '；命座替换清空 hxd ' + h.consCleared + ' 个');
  if (m.unmapped) console.warn('⚠ TL_RX_MECH 角色映射失败 ' + m.unmapped + ' 行：' + m.unmappedChars.slice(0, 8).join('、'));
  if (rxs.elemApp.unresolvedStatusPending) console.warn('⚠ TL_ELEM_APP owner_status 未解析（待办 ' + rxs.elemApp.unresolvedStatusPending + ' 条；源口径 ' + rxs.elemApp.unresolvedStatus + ' 条，含 ownerless 已落地 ' + rxs.elemApp.ownerlessActionStartFromUnresolved + ' 条）：' + rxs.elemApp.unresolvedStatusSamples.filter((s) => { const k = s.split('/')[0]; return !rxs.elemApp.ownerlessActionStartItems.some((it) => it && it.gk === k); }).slice(0, 8).join('、'));
  if (rxs.elemApp.dynamicSkip) console.warn('⚠ TL_ELEM_APP 动态元素条目无已知吸收策略、已标 skip：' + rxs.elemApp.dynamicSkip + ' 条（' + rxs.elemApp.dynamicSamples.slice(0, 8).join('、') + '）');
  if (rxs.elemApp.tickActionMissing) console.warn('⚠ TL_ELEM_APP action_start 行缺少 tick_action（且 effect_hitmarks 无 trigger_action 兜底）：' + rxs.elemApp.tickActionMissing + ' 条（引擎不排期该 tick 列表）');
  if (rxs.icd.skipped) console.warn('⚠ TL_ICD 跳过 ' + rxs.icd.skipped + ' 个 (tag,group)：' + [...rxs.icd.missingTag, ...rxs.icd.missingGroup].slice(0, 8).join('、'));
}
console.log('命座：保留差分条目 ' + consStat.kept + ' 条，新增变体 ' + consStat.added + ' 条；' +
  '整表替换纳入 hitmarks ' + consStat.repl.hitmarks + ' / effects ' + consStat.repl.effects +
  ' / cooldowns ' + consStat.repl.cooldowns + ' / energy ' + consStat.repl.energy + ' / stamina ' + consStat.repl.stamina +
  ' 条（其中随 hitmarks 清空 hxd ' + hxdStat.consCleared + ' 个）' +
  '（与上一级相同跳过 hm ' + consStat.skip.hitmarks + ' / ef ' + consStat.skip.effects +
  ' / cd ' + consStat.skip.cooldowns + ' / en ' + consStat.skip.energy + '）；' +
  '变体定位：from 回退 variant_index ' + consStat.viFallback + ' / 无目标 ' + consStat.noTarget + ' / 回退目标 ' + consStat.fallbackTarget);
console.log('命座紧凑结构：hm 条目 ' + consStat.hmEntries + ' / ef 条目（重建累计）' + consStat.efEntries +
  '（最终写出的差分里 offAxis 标记 ' + offAxisStat.cons + ' 条；重建试算标记共 ' + consStat.efMarked + ' 条）/ cd 条目 ' + consStat.cdEntries + ' / en 条目 ' + consStat.enEntries +
  '；hitmark 元素兜底 ' + consStat.unknownAbilityElem + ' 处；CD 子路径丢失 ' + consStat.cdMiss +
  '；charges_remain 变化 ' + consStat.chargeChanges + ' 条 → 写出 charges 差分 ' + consStat.chargeEmitted + ' 条');
console.log('充能次数（P4c / §3.1）：C0 多充能变体 ' + chargeStat.c0Variants + ' 个 / 角色 ' + chargeStat.c0Chars.size +
  ' 个；命座 charges 差分 ' + consStat.chargeChanges + ' 条 / ' + consStat.chargeChars.size + ' 个角色写出 ' + consStat.chargeEmitted + ' 条' +
  '；构建期降级（多段CD+充能 ' + chargeStat.degradedMultiSegment + ' / Q 多充能 ' + chargeStat.degradedBurst + '）');
console.log('可用性门槛（P4c / §2.3 + P3 / §1.4）：检查 preconditions ' + precondStat.total + ' 条 → ' + precondStat.variantsWithPr +
  ' 个变体写出 pr（能量门槛 ' + precondStat.energy + ' / 状态禁用 ' + precondStat.forbid + ' 条 / 涉及状态键 ' + precondStat.forbidStatusKeys.size +
  ' / 资源下限 ' + precondStat.resourceMin + ' + 资源清零 ' + precondStat.resourceConsumeAll + '）；' +
  '资源门槛共 ' + precondStat.skippedResource + ' 条（其中已建模写出 ' + (precondStat.resourceMin + precondStat.resourceConsumeAll) +
  ' / 未建模跳过 ' + precondStat.resourceSkippedUnmodeled + '：桑多涅 decoding_power）/ 正面状态要求 ' +
  precondStat.skippedStatusRequired + '（由 status_contexts 负责）/ 其它 ' + precondStat.skippedOther +
  (precondStat.forbidUnmapped ? ' / forbid 状态映射失败 ' + precondStat.forbidUnmapped : ''));
console.log('特殊资源（P3 / §1）：TL_RES ' + TL_RES_NAMES.length + ' 资源 / ' + Object.keys(TL_RES_CHARS).length + ' 角色（' +
  TL_RES_NAMES.map((n, i) => n + '=' + TL_RES_NAMES_ZH[i]).join('、') + '）；写出 sr 的变体 ' + resStat.variants +
  ' 个 / 事件 ' + resStat.events + ' 条（skill/burst 原始 ' + resStat.raw + ' 条 → 丢弃未建模资源 ' + resStat.droppedRes +
  (resStat.droppedNormalQ ? ' / 普通 Q 自带 consume_all 由 pr 表达 ' + resStat.droppedNormalQ : '') +
  (resStat.unknownKind ? ' / 未知 kind ' + resStat.unknownKind : '') +
  (resStat.enterNoAmount ? ' / enter 缺 amount ' + resStat.enterNoAmount : '') +
  (resStat.noAmount ? ' / 数值事件缺 amount ' + resStat.noAmount : '') +
  '；精确去重 ' + resStat.dedupExact + ' 条 / 重复链丢弃 ' + resStat.duplicatedChainDropped + ' 条）');
console.log('  非 skill/burst 动作不输出 sr（背景 drain 观察痕迹）：丢弃原始资源事件 ' + resStat.droppedNonSkillActionEvents +
  ' 条，按动作 ' + (Object.entries(resStat.droppedNonSkillByAction).map(([k, n]) => k + ' ' + n).join(' / ') || '无'));
console.log('  源码规则驱动、不回放 sr 的角色：' + stats.resources.ruleDriven.chars.join('、') + '（skill/burst 变体 ' +
  resStat.ruleDrivenVariants + ' 个 / 原始事件 ' + resStat.ruleDrivenRawEvents + ' 条按规则忽略）');
if (resStat.chainWarn.length) {
  console.log('  重复链清理明细（保留最长链；chainWarn 已写入 TL_META.stats.resources）：');
  for (const w of resStat.chainWarn) console.log('  · ' + w.c + ' / ' + w.a + (w.p ? '[' + w.p + ']' : '') + '：丢弃 ' + w.n + ' 条');
}
const blockedTxt = Object.entries(consStat.blockedFields).filter(([, n]) => n > 0).map(([f, n]) => f + ' ' + n).join('、');
if (blockedTxt) console.log('命座未实现字段（已写入 TL_CONS_BLOCKED）：' + blockedTxt);
if (consStat.badAfterApply) console.log('命座应用后非法值就地修正：' + consStat.badAfterApply + ' 处');
console.log('TL_HOLD：' + holdStat.chars + ' 个角色有短/长按分档（' + holdStat.tables + ' 个动作表 / ' + holdStat.tiers + ' 档；' +
  'skill ' + holdStat.skillTables + ' 表 / aim ' + holdStat.aimTables + ' 表）；旧 Q100 逻辑复算 = ' +
  holdStat.legacy.chars + ' 角色 / ' + holdStat.legacy.tables + ' 表 / ' + holdStat.legacy.tiers + ' 档');
console.log('  v0.25/Q104 语义分类：stage ' + holdStat.modelChars.stage.length + '（' + holdStat.modelChars.stage.join('、') + '）/ boolean ' +
  holdStat.modelChars.boolean.length + ' / duration ' + holdStat.modelChars.duration.length + ' / ignore ' + holdStat.modelChars.ignore.length +
  '；源码 skill.go 读 p["hold"] 的 gk ' + [...holdEvidenceByGk.values()].filter((e) => e.skillRead).length +
  ' / 任意文件读 hold 的 gk ' + [...holdEvidenceByGk.values()].filter((e) => e.reads.length).length);
for (const d of holdStat.dropped) {
  const oldTxt = (d.old || []).map((t) => t.p + '@' + t.holdMs).join('+') || '无表';
  console.log('  · 删档 ' + d.c + '/' + d.a + ' ' + d.p + '（' + d.reason + '）：旧 ' + oldTxt + ' → 新 ' +
    (d.reason === 'ignore-hold' ? '无 skill 档位表（引擎兜底 hold→p 最大变体）' : '无该档') + '；语义 ' + d.model + '（' + d.src + '）');
}
{
  const ign = new Set(holdStat.modelChars.ignore);
  const fallIgnore = holdStat.eHold1000.fallToTap.filter((x) => ign.has(x.c));
  const fallTable = holdStat.eHold1000.fallToTap.filter((x) => !ign.has(x.c));
  console.log('  BGI e(hold)=1000ms 落档：fallToTap ' + holdStat.eHold1000.fallToTap.length + ' 人 = ignore 无表回退 tap ' + fallIgnore.length +
    ' + 有 skill 表但阈值>1000ms ' + fallTable.length + '（' + fallTable.map((x) => x.c + ' 旧 ' + x.oldP + '@' + x.oldHoldMs).join('、') + '）' +
    '；p 变化 ' + holdStat.eHold1000.changed.length + ' 人；阈值 >1000ms 的 skill 档 ' + holdStat.eHold1000.above1000.length + ' 个（' +
    holdStat.eHold1000.above1000.map((x) => x.c + '/' + x.p + '@' + x.holdMs).join('、') + '）');
}
if (tlEnemyDrops.n) {
  const clsTxt = Object.entries(tlEnemyDrops.cls).map(([c, v]) => c + ' ' + v[0] + ' 种/平均 ' + v[1] + ' 颗').join('、');
  const skipTxt = Object.entries(tlEnemyDrops.skip).map(([k, v]) => k + ' ' + v).join('、') || '无';
  console.log('敌人掉球表（§4.4，monster.dm.go 反推）：纳入 ' + tlEnemyDrops.n + ' 种怪物（' + clsTxt + '）；跳过候选：' + skipTxt);
  console.log('  每击杀期望 ' + tlEnemyDrops.total + ' 颗：' +
    tlEnemyDrops.perKill.map(([c, e]) => TL_ELEMENTS[e] + ' ' + c).join(' / ') +
    '；阈值条目 ' + tlEnemyDrops.th.map(([hp, c]) => (hp ? hp : '击杀') + '×' + c).join('、'));
} else {
  console.warn('⚠ 敌人掉球表为空（未纳入任何怪物；引擎会禁用敌人掉球）');
}
if (size > 1.6 * 1024 * 1024) console.warn('⚠ 产物超过 1.6MB 目标（' + (size / 1024 / 1024).toFixed(2) + 'MB），已优先保留帧表差分');
if (size > 2 * 1024 * 1024) console.warn('⚠⚠ 产物超过 2MB，构建脚本会告警；请降低命座/粒子精度');

// ---------- 11. Q54/Q56 效果名复核表（tools/review_tables/ 下的 效果名复核表 .md / .csv） ----------
// 每个状态一行，便于人工逐条检查「分类 / 机制 / 名称」是否对得上号（Q54 + v0.14 Q56 第二轮复核）。
// 列：角色、状态键、分类、分类依据、机制(kind/operation)、名称、名称来源、英文·键名对照、出现动作、
//     数据时长、文本候选(名称@帧±差值帧，最多 2 条)、使用次数(ef 条目数，含命座)、结论。
// 生成确定性：行按 TL_STATUS_KEYS 顺序，候选/英文候选按“分数→差值帧→名字”排序；除 TL_META.generatedAt 外不含时间/随机内容。
const REVIEW_CONC_ORDER = [
  '✅（用户复核确认）', '⚠️新增数据待复核（用户确认）', '✅严格', '🟡英文对照', '🟡放宽', '🟡弱证据', '✅近邻容差', '✅类别名', '✅C命座名',
  '✅状态键 a1/a4（强证据）', '✅英文正文·键名',
  '✅天赋名（通用持续时间）', '✅天赋名（E/Q 无时间词条）', '⚠️回退天赋名', '⚠️回退角色名', '⬛转其他（不显示）', '⛔绝对离谱',
  '·无需复核（∞/0 时长）', '·内置冷却',
];
const REVIEW_NEED = new Set(['🟡英文对照', '🟡放宽', '🟡弱证据', '⚠️回退天赋名', '⚠️回退角色名', '⚠️新增数据待复核（用户确认）']);
const REVIEW_METHOD_LABEL = {
  label: '标签', desc: '正文', kind: '类别名', cons: '命座名', generic: '天赋名（通用持续时间）',
  dual: '标签（双E/Q词条）', near: '近邻容差（≤180 帧）', summonTalent: '天赋名（E/Q 无时间词条）',
  a1a4: '状态键 a1/a4 强证据', keyDesc: '状态键 token·天赋英文正文',
  rule1Other: '规则1：无时间对应', rule5Short: '规则5：短于天赋最短明确时长', rule5Dev: '规则5：偏差过大且无可信名称',
  userConfirmed: '用户复核确认', userPending: '用户复核确认（待复核）', userOther: '用户口径（转其他）',
  fallbackTalent: '天赋回退', fallbackChar: '角色回退', icd: '内置冷却',
};
const REVIEW_SOURCE_LABEL = REVIEW_METHOD_LABEL;   // 兼容旧引用
function reviewDurText(st) {
  return st.inf ? '0 帧 / ∞（infinite）' : st.dur + ' 帧 / ' + (st.dur / 60).toFixed(2) + 's';
}
function reviewDiffSign(c, dur) {
  const d = c.diff;
  return (c.frame > dur ? '+' : c.frame < dur ? '-' : '±') + d;
}
/** 动作类型 → 动作族字母（复核表“出现动作”列：A/E/Q/其他） */
function reviewActionFamily(a) {
  const s = String(a || '');
  if (s === 'skill' || s.startsWith('skill')) return 'E';
  if (s === 'burst' || s.startsWith('burst')) return 'Q';
  if (/^(attack|charge|aim)/.test(s)) return 'A';
  return '其他';
}
const REVIEW_ACTION_ORDER = ['A', 'E', 'Q', '其他'];
/** 英文·键名对照列（v0.14 收尾）：采信行用 ✔ 英文名（分 x）；未采信时只列达到阈值（≥ MIN_SCORE）的候选；
 *  完全没有达标候选但存在低分候选时，用“—（候选 X 分 0.09，未达阈值）”明确标注，避免读者误以为低分候选也是依据。 */
function reviewScoreText(score) {
  const n = Number(score);
  return (Math.round(n * 100) / 100).toFixed(2);
}
function reviewEnCompareText(rec, dur) {
  if (rec.enMatched && rec.enName) {
    return '✔ ' + rec.enName + '（分 ' + reviewScoreText(rec.enScore) + '）';
  }
  const list = rec.enCandidates || [];
  const qual = list.filter((c) => c.score >= KEY_EN.MIN_SCORE).slice(0, 2);
  if (qual.length) {
    return qual.map((c) => {
      const sign = c.frame === dur ? '±' : c.frame > dur ? '+' : '-';
      return c.name + '（' + c.enName + '，差' + sign + c.diff + '，分' + reviewScoreText(c.score) + '）';
    }).join('；');
  }
  if (list.length) return '—（候选 ' + list[0].name + ' 分 ' + reviewScoreText(list[0].score) + '，未达阈值）';
  if (rec.enName) return rec.enName + (rec.enScore !== undefined ? '（分 ' + reviewScoreText(rec.enScore) + '）' : '');
  return '—';
}
function buildReviewRows() {
  const usageMap = new Map();
  const opsMap = new Map();
  const actionsMap = new Map();
  const noteEf = (ef, actionType) => {
    for (const e of (ef || [])) {
      if (!Array.isArray(e)) continue;
      const key = statusKeys[e[0]];
      if (key === undefined) continue;
      usageMap.set(key, (usageMap.get(key) || 0) + 1);
      if (!opsMap.has(key)) opsMap.set(key, new Set());
      opsMap.get(key).add(TL_OPS[e[4]] || '');
      if (!actionsMap.has(key)) actionsMap.set(key, new Set());
      actionsMap.get(key).add(reviewActionFamily(actionType));
    }
  };
  for (const a of tlActions) noteEf(a.ef, a.a);
  for (const levels of Object.values(tlCons)) {
    for (const arr of Object.values(levels || {})) {
      for (const en of (Array.isArray(arr) ? arr : [])) {
        for (const ch of (en.ch || [])) if (ch.field === 'effects') noteEf(ch.to, en.a);
      }
    }
  }
  // statuses.csv 里的动作族兜底（只出现在 status_contexts、未被 ef 使用的状态也能显示）
  for (const key of statusKeys) {
    const m = statusMeta.get(key) || {};
    const fams = (statusFamiliesByGk.get(m.gk) || new Map()).get(m.raw);
    if (!fams) continue;
    if (!actionsMap.has(key)) actionsMap.set(key, new Set());
    for (const fam of fams) actionsMap.get(key).add(FAMILY_LETTER[fam] || '其他');
  }
  const editorByGk = new Map();
  for (const [nm, c] of Object.entries(tlChars)) if (!editorByGk.has(c.gk)) editorByGk.set(c.gk, nm);
  const diFor = (gk) => dbInfoByGk.get(gk) || {};
  const baseline = stats.statusNaming.maxCdStartDelay;
  const rows = [];
  for (const key of statusKeys) {
    const st = TL_STATUSES[key];
    const meta = statusMeta.get(key) || {};
    const rec = statusNameRecords.get(key) || { method: 'fallbackTalent', tier: null, via: null, tk: null, candidates: [] };
    rec.durForEn = st.dur;
    const dur = st.dur;
    const candTxt = (rec.candidates && rec.candidates.length)
      ? rec.candidates.map((c) => (c.frame === null || c.diff === null)
        ? c.name + (c.via === 'kind' ? '（类别名）' : '')
        : c.name + '@' + c.frame + '帧（差' + reviewDiffSign(c, dur) + '，' + (c.tk || '?') + '/' + (c.via || '?') + '）').join('；')
      : '—';
    // 结论（v0.18 结论集；历史设计文档 §5.6.1 + 用户人工复核口径）
    let conclusion;
    if (rec.method === 'icd') conclusion = '·内置冷却';
    else if (rec.conclusionOverride) conclusion = rec.conclusionOverride;
    // v0.21 收尾：用户 2026-12-11 决定按「其他」处理的状态键（otherEntries）
    else if (rec.userOther) conclusion = '⬛转其他（不显示）';
    else if (rec.noReview) conclusion = '·无需复核（∞/0 时长）';
    else if (rec.rule5) conclusion = '⬛转其他（不显示）';
    else if (rec.rule1Hide) conclusion = '⬛转其他（不显示）';
    else if (rec.method === 'cons') conclusion = '✅C命座名';
    else if (rec.method === 'a1a4') conclusion = '✅状态键 a1/a4（强证据）';
    else if (rec.method === 'keyDesc') conclusion = '✅英文正文·键名';
    else if (rec.enMatched) conclusion = '🟡英文对照';
    else if (rec.method === 'summonTalent') conclusion = '✅天赋名（E/Q 无时间词条）';
    else if (rec.generic) conclusion = '✅天赋名（通用持续时间）';
    else if (rec.dual) conclusion = rec.tier === 'strict' ? '✅严格' : rec.tier === 'relaxed' ? '🟡放宽' : '🟡弱证据';
    else if (rec.method === 'kind') conclusion = '✅类别名';
    else if (rec.method === 'near') conclusion = '✅近邻容差';
    else if (rec.method === 'label' || rec.method === 'desc') {
      conclusion = rec.tier === 'strict' ? '✅严格' : rec.tier === 'relaxed' ? '🟡放宽' : rec.tier === 'near' ? '✅近邻容差' : '🟡弱证据';
    } else if (rec.method === 'fallbackChar') conclusion = '⚠️回退角色名';
    else {
      // 回退天赋名：最近的带名字文本候选若超过绝对错误基准 → ⛔绝对离谱
      conclusion = (rec.nearest && rec.nearest.diff > baseline) ? '⛔绝对离谱' : '⚠️回退天赋名';
    }
    // 名称来源
    let sourceTxt = REVIEW_METHOD_LABEL[rec.method] || '—';
    if (rec.userOther) {
      sourceTxt = '用户复核确认（' + (rec.userOtherConfirmedAt || '') + '，转「其他」）';
    } else if (rec.userOverride) {
      sourceTxt = rec.userOverride === 'confirmed'
        ? '用户复核确认（' + (rec.userConfirmedAt || '') + '）'
        : '用户复核确认（新增数据待复核）';
    } else if (rec.enMatched) sourceTxt = '标签·' + NAME_TIER_ZH[rec.tier] + '（英文对照）';
    else if (rec.dual) sourceTxt = '标签·' + NAME_TIER_ZH[rec.tier] + '（双E/Q词条）';
    else if (rec.generic) sourceTxt = '天赋名（通用持续时间）';
    else if (rec.method === 'near') sourceTxt = '近邻容差（≤' + NEAR_TOL + ' 帧，差 ' + rec.diff + ' 帧）';
    else if (rec.method === 'a1a4') sourceTxt = '状态键 -a1/-a4 强证据（' + rec.a1a4 + '，名称取对应被动天赋名）';
    else if (rec.method === 'keyDesc') sourceTxt = '状态键 token「' + (rec.keyToken || '') + '」·天赋英文正文（差 ' + rec.diff + ' 帧）';
    else if (rec.method === 'summonTalent') sourceTxt = '天赋名（E/Q 无时间词条）';
    else if (rec.method === 'rule1Other') sourceTxt = '规则1：无时间对应（转其他）';
    else if (rec.method === 'rule5Short') sourceTxt = '规则5：短于天赋最短明确时长（转其他）';
    else if (rec.method === 'rule5Dev') sourceTxt = '规则5：偏差过大且无可信名称（转其他）';
    else if (rec.method === 'label' || rec.method === 'desc') sourceTxt = REVIEW_METHOD_LABEL[rec.method] + '·' + NAME_TIER_ZH[rec.tier];
    if ((rec.method === 'label' || rec.method === 'desc' || rec.enMatched || rec.dual) && rec.diff !== null && rec.diff !== undefined) {
      sourceTxt += '（差 ' + rec.diff + ' 帧）';
    }
    if (rec.aPlusB) sourceTxt += '；' + rec.aPlusB;
    if (rec.ambiguousNames && !rec.enMatched && !rec.dual) {
      sourceTxt += '（英文未消歧：' + rec.ambiguousNames.join('、') + '，按旧口径取先出现者）';
    }
    if (rec.keyHintConflict) sourceTxt += ' ※键名提示' + rec.keyHintConflict + '与分类不符';
    const opNames = [...(opsMap.get(key) || [])].filter(Boolean)
      .sort((a, b) => TL_OPS.indexOf(a) - TL_OPS.indexOf(b));
    const actionTxt = [...(actionsMap.get(key) || [])]
      .sort((a, b) => REVIEW_ACTION_ORDER.indexOf(a) - REVIEW_ACTION_ORDER.indexOf(b)).join('/') || '—';
    const basisTxt = (rec.catBasis || '源动作启发式') + (rec.keyHintConflict ? ' ※' + rec.keyHintConflict + '提示' : '');
    const row = {
      role: editorByGk.get(meta.gk) || meta.gk || '',
      key,
      cat: st.cat,
      catBasis: basisTxt,
      kindOp: st.kind + (opNames.length ? ' / ' + opNames.join(',') : ''),
      name: st.n,
      source: sourceTxt,
      tierZh: rec.tier ? NAME_TIER_ZH[rec.tier] : '',
      enCompare: reviewEnCompareText(rec, dur),
      actions: actionTxt,
      durTxt: reviewDurText(st),
      frames: st.inf ? 0 : dur,
      inf: st.inf ? 1 : 0,
      candTxt,
      usage: usageMap.get(key) || 0,
      conclusion,
      need: REVIEW_NEED.has(conclusion) ? 1 : 0,
      keyConflict: rec.keyHintConflict ? 1 : 0,
      hintCat: rec.keyHintConflict || '',
      enMatched: rec.enMatched ? 1 : 0,
      generic: rec.generic ? 1 : 0,
      dual: rec.dual ? 1 : 0,
      prevName: rec.prevName || '',
      enCandidates: rec.enCandidates || [],
      ambiguousNames: rec.ambiguousNames || null,
      dup: false,
      // v0.18：规则记录（复核表清单/对账用）
      rule: rec.userOther ? 'user' : (rec.rule5 || (rec.rule1Hide ? 'rule1' : '')),
      rule1Branch: rec.rule1Branch || '',
      nearMiss: rec.nearMiss ? 1 : 0,
      noReview: rec.noReview ? 1 : 0,
      userOther: rec.userOther ? 1 : 0,
      a1a4Cat: rec.a1a4 || '',
      cScanExtended: rec.cScanExtended ? 1 : 0,
      keyDesc: rec.method === 'keyDesc' ? 1 : 0,
      aPlusB: rec.aPlusB || '',
      userOverride: rec.userOverride || '',
      userEvidence: rec.userEvidence || '',
      explicitMin: diFor(meta.gk).explicitDurMin || 0,
    };
    rows.push(row);
  }
  const summary = {
    conclusions: Object.fromEntries(REVIEW_CONC_ORDER.map((c) => [c, 0])),
    methods: {},
    need: 0,
    absurd: [],
    enRows: [],
    conflictRows: [],
    dualRows: [],
    nearRows: [],
    otherRows: [],
    rule1Rows: [],
    a1a4Rows: [],
    cScanRows: [],
    keyDescRows: [],
    noReviewRows: [],
    aPlusBRows: [],
    userRows: [],
    pendingRows: [],
  };
  for (const r of rows) {
    summary.conclusions[r.conclusion] = (summary.conclusions[r.conclusion] || 0) + 1;
    const m = (statusNameRecords.get(r.key) || {}).method || 'fallbackTalent';
    summary.methods[m] = (summary.methods[m] || 0) + 1;
    if (r.need) summary.need++;
    if (r.conclusion === '⛔绝对离谱') summary.absurd.push(r);
    if (r.conclusion === '🟡英文对照' || r.enCandidates.filter((c) => c.score >= KEY_EN.MIN_SCORE).length >= 2) summary.enRows.push(r);
    if (r.keyConflict) summary.conflictRows.push(r);
    if (r.dual) summary.dualRows.push(r);
    if (r.nearMiss && !r.rule) summary.nearRows.push(r);
    if (r.conclusion === '⬛转其他（不显示）') summary.otherRows.push(r);
    if (r.rule1Branch) summary.rule1Rows.push(r);
    if (r.a1a4Cat) summary.a1a4Rows.push(r);
    if (r.cScanExtended) summary.cScanRows.push(r);
    if (r.keyDesc) summary.keyDescRows.push(r);
    if (r.noReview && !r.userOverride) summary.noReviewRows.push(r);
    if (r.aPlusB) summary.aPlusBRows.push(r);
    if (r.userOverride === 'confirmed') summary.userRows.push(r);
    if (r.userOverride === 'pending') summary.pendingRows.push(r);
  }
  return { rows, summary };
}
function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function generateReviewTable() {
  const { rows, summary } = buildReviewRows();
  if (rows.length !== statusKeys.length) {
    console.warn('⚠ 复核表行数（' + rows.length + '）与状态数（' + statusKeys.length + '）不一致');
  }
  const via = stats.statusNaming.via;
  const sn = stats.statusNaming;
  const concLine = REVIEW_CONC_ORDER.map((c) => c + ' ' + (summary.conclusions[c] || 0)).join(' / ');
  const methodLine = ['label', 'desc', 'kind', 'cons', 'generic', 'dual', 'near', 'summonTalent', 'a1a4', 'keyDesc', 'userConfirmed', 'userPending', 'userOther', 'rule1Other', 'rule5Short', 'rule5Dev', 'fallbackTalent', 'fallbackChar']
    .map((m) => (REVIEW_METHOD_LABEL[m] || m) + ' ' + (summary.methods[m] || 0)).join(' / ');
  const needByConc = REVIEW_CONC_ORDER.filter((c) => REVIEW_NEED.has(c))
    .map((c) => c.replace(/^[✅🟡⚠️⛔]+/, '') + ' ' + (summary.conclusions[c] || 0)).join(' / ');
  const sortRows = (list) => list.slice().sort((a, b) => {
    const da = REVIEW_CONC_ORDER.indexOf(a.conclusion), db = REVIEW_CONC_ORDER.indexOf(b.conclusion);
    if (da !== db) return da - db;
    if (a.role !== b.role) return a.role < b.role ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  const needRows = sortRows(rows.filter((r) => r.need));
  const absurdRows = sortRows(summary.absurd);
  const enRows = sortRows(summary.enRows);
  const conflictRows = sortRows(summary.conflictRows);
  const dualRows = sortRows(summary.dualRows);
  const nearRows = sortRows(summary.nearRows);
  const otherRows = sortRows(summary.otherRows);
  const rule1Rows = sortRows(summary.rule1Rows);
  const a1a4Rows = sortRows(summary.a1a4Rows);
  const cScanRows = sortRows(summary.cScanRows);
  const keyDescRows = sortRows(summary.keyDescRows);
  const noReviewRows = sortRows(summary.noReviewRows);
  const aPlusBRows = sortRows(summary.aPlusBRows);
  const userRows = sortRows(summary.userRows);
  const pendingRows = sortRows(summary.pendingRows);
  const md = [];
  md.push('# 效果名复核表（Q54/Q56，用户人工复核口径）');
  md.push('');
  md.push('> 自动生成，请勿手工编辑：由 `tools/gen_timeline_data.mjs` 从 gcsim-extract + genshin-db 生成（`--no-review` 可跳过）。');
  md.push('> 用途：逐条检查每个状态的「分类 / 机制 / 名称」是否对得上号。确定性规则：');
  md.push('> 规则1 纯数字召唤物/岩造物裁决、规则2 近邻容差（≤180 帧 + 源动作 al）、规则3 通用持续时间/颜色标记名、');
  md.push('> 规则4 A+B 合成时长例外标注、规则5 转「其他」（不显示）、规则6 0/∞ 时长无需复核；');
  md.push('> 状态键硬证据：C1–C6 分类扫描（含 `yelanc4`/`Bubbly Shield (C2)` 等不规范命名）、以 `-a1`/`-a4` 结尾的键 → T4/T5 强证据、');
  md.push('> 状态键 token ↔ 天赋英文正文（如 `talisman`）。结论与名称来源全部可追溯，未编造名称。');
  md.push('> 生成时间（TL_META.generatedAt）：' + meta.generatedAt + '；数据：' + stats.chars + ' 角色 / ' +
    stats.actions + ' 动作变体 / ' + statusKeys.length + ' 状态。');
  md.push('');
  md.push('## 汇总');
  md.push('');
  md.push('- 结论：' + concLine);
  md.push('- 名称来源：' + methodLine);
  md.push('- 证据档（via）：严格 ≤' + NAME_TOL.strict + ' 帧 ' + via.strict + ' / 放宽 ≤' + NAME_TOL.relaxed + ' 帧 ' + via.relaxed +
    ' / 弱证据 ≤' + NAME_TOL.weak + ' 帧 ' + via.weak + ' / 近邻容差 ≤' + NEAR_TOL + ' 帧 ' + (via.near || 0) +
    ' / 状态键 a1/a4 强证据 ' + (via.key || 0) +
    ' / 非时长匹配（回退/类别名/命座名/ICD）' + via.fallback +
    '（六者之和 = ' + (via.strict + via.relaxed + via.weak + (via.near || 0) + (via.key || 0) + via.fallback) + '，状态数 ' + statusKeys.length + '）');
  md.push('- 绝对错误基准：所有数据的最大 CD 开始延迟 = **' + sn.maxCdStartDelay + ' 帧**（差超过它的候选一律不采信）');
  md.push('- 需要重点复核：**' + summary.need + ' 条**（' + needByConc + '）；另有绝对离谱 **' + absurdRows.length + ' 条**单独列出');
  md.push('- v0.14 第二轮复核（Q56）：英文对照命中 **' + sn.enMatch + '** / 通用持续时间 **' + sn.genericDuration +
    '** / 双 E/Q 词条 **' + sn.dualCombat + '** / 键名提示冲突 **' + sn.keyConflict + '** / 状态键硬分类变化 **' + sn.catChanges + '**');
  {
    const ccb = sn.catChangeBreakdown || { hardKey: 0, dual: 0, en: 0 };
    md.push('- 分类变化：**' + sn.catChangeTotal + ' 条**（状态键 e/q 硬分类 ' + ccb.hardKey + ' / 双 E/Q 词条 ' + ccb.dual +
      ' / 英文对照改挂 ' + ccb.en + '）');
  }
  {
    const ke = sn.keyEvidence || {};
    md.push('- 状态键硬证据：a1/a4 强证据 **' + (ke.a1a4 || 0) + '** 条（分类/名称变化 **' + (ke.a1a4Changed || 0) +
      '** 条）/ C1–C6 扩展扫描命中 **' + (ke.cScanExtended || 0) + '** 条 / 状态键 token·英文正文 **' + (ke.keyDesc || 0) + '** 条');
  }
  md.push('- v0.18 新规裁决：规则1 召唤物（时间对上 **' + (sn.rule1.timeNamed || 0) + '** / 类别名 **' + (sn.rule1.kindName || 0) +
    '** / E、Q 无时间词条用天赋名 **' + (sn.rule1.talentNoTime || 0) + '** / 通用严格对上 **' + (sn.rule1.genericStrict || 0) +
    '** / 无时间对应转其他 **' + (sn.rule1.noTime || 0) + '**）；近邻容差采信 **' + sn.nearMiss + '**；' +
    '转「其他」合计 **' + sn.convertedOther + '**（规则1 ' + (sn.rule1.noTime || 0) + ' + 规则5 短时长 ' + (sn.rule5.short || 0) +
    ' + 规则5 偏差过大 ' + (sn.rule5.deviation || 0) + ' + 用户口径 ' + (sn.userOther || 0) + '）；无需复核（0/∞ 时长）**' + sn.noReview + '**');
  md.push('- 规则5 阈值：短时长 = 持续时间 < 该角色 5 个天赋里“明确写出的持续时间”最小值；偏差过大 = 回退天赋名且最近有名候选差 > ' +
    RULE5_DEV_TOL + ' 帧且状态键无分类提示。规则2 近邻容差上限 ' + NEAR_TOL + ' 帧（3s），且偏差 ≤ 源动作 al 或该时间无其他状态键严格对上');
  md.push('- 用户复核确认覆盖表：确认 **' + sn.userConfirmed + '** 条 / 新增数据待复核 **' + sn.userPending +
    '** 条 / 用户口径转其他 **' + (sn.userOther || 0) + '** 条 / 与规则输出不一致（以用户口径为准）**' + sn.overrideChanged + '** 条（来源：`tools/timeline_name_overrides.json`）');
  md.push('- 英文/键名匹配阈值：MIN_SCORE=' + KEY_EN.MIN_SCORE + '、MARGIN=' + KEY_EN.MARGIN + '、EXACT=' + KEY_EN.EXACT +
    '；出现动作族来自 gcsim actions 的 ef 使用（含命座差分）+ statuses.csv 的 source_action');
  md.push('');
  md.push('### 结论图例');
  md.push('');
  md.push('- `✅严格`：效果名来自标签/正文且与数据时长差 ≤' + NAME_TOL.strict + ' 帧');
  md.push('- `🟡英文对照`：Q54 有歧义/无名字时，用状态键 ↔ 英文天赋标签匹配消歧/补名（唯一且明显更高分；供人工复核）');
  md.push('- `🟡放宽`：差 ≤' + NAME_TOL.relaxed + ' 帧，且该天赋组窗口内效果名唯一');
  md.push('- `🟡弱证据`：差 ≤' + NAME_TOL.weak + ' 帧、该天赋组窗口内效果名唯一，且至少有标签证据，并且标签/正文互证或该天赋组只有这一个带时长的效果名');
  md.push('- `✅近邻容差`：规则2 —— 词条时长偏小、偏差 ≤ ' + NEAR_TOL + ' 帧（3s），且（偏差 ≤ 源动作 animation_length 或该时间没有其他状态键严格对上）；同天赋组窗口内名字唯一才采信');
  md.push('- `✅类别名`：护盾/召唤物/岩造物的类别专用名（不参与“时长 ↔ 名称”容差）');
  md.push('- `✅C命座名`：C1–C6 直接用命座名（状态键 cN 已提供分类：`-cN`/`_cN`、词尾 `yelanc4`/`xlc6`、括号/空格 `Bubbly Shield (C2)`/`Traveler (Hydro) C4` 等硬扫描命中；实体护盾键同样按命座分类）');
  md.push('- `✅状态键 a1/a4（强证据）`：状态键以 `-a1`/`-a4` 结尾且没有尾缀 → 分类固定 T4/T5、名称取对应被动天赋名；即使时长很短或时间没扫出来也采信（C 命座优先级更高、护盾/召唤物/岩造物实体键除外）');
  md.push('- `✅英文正文·键名`：状态键里 ≥4 字母的 token（如 `talisman`）出现在某天赋英文正文，且该天赋明确持续时间与数据时长严格/放宽对上、结果唯一 → 用该天赋名与类别');
  md.push('- `✅天赋名（通用持续时间）`：天赋里只有通用“持续时间/Duration”证据、没有独立效果名 → 直接用天赋名（Q56②，不算待复核）');
  md.push('- `✅天赋名（E/Q 无时间词条）`：规则1 —— 召唤物/岩造物没有任何时间词条可对上、但源动作是 E/Q 且该天赋没有任何持续时间 → 直接用该天赋名（安柏「爆弹玩偶」口径）');
  md.push('- `✅（用户复核确认）`：用户人工确认过的效果名/分类（`tools/timeline_name_overrides.json`），不算待复核');
  md.push('- `⚠️新增数据待复核（用户确认）`：新增提取数据里无法确定名称/分类的状态键，分类「其他」不显示、重点复核 1');
  md.push('- `⚠️回退天赋名` / `⚠️回退角色名`：没有可采信的效果名，回退天赋名/角色名（文本候选列给出候选与差值帧）');
  md.push('- `⬛转其他（不显示）`：规则1/规则5 判为「其他」——增益轴不显示（引擎照常施加状态；offAxis 标记），避免错误名称误导。清单见下方专节');
  md.push('- `⛔绝对离谱`：最近的文本候选差值超过最大 CD 开始延迟基准，不得采信');
  md.push('- `·无需复核（∞/0 时长）`：infinite 或 0 时长状态，规则6 不做名称复核（展示口径不变：infinite 显示到模拟结束）');
  md.push('- `·内置冷却`：ICD 状态，不参与增益轴显示（仅 status_contexts 引用）');
  md.push('');
  md.push('## 需要重点复核清单（' + needRows.length + ' 条）');
  md.push('');
  if (!needRows.length) md.push('（无）');
  for (const r of needRows) {
    md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜' + r.conclusion + '｜' + r.source);
  }
  md.push('');
  md.push('## 绝对离谱清单（' + absurdRows.length + ' 条）');
  md.push('');
  if (!absurdRows.length) md.push('（无）');
  for (const r of absurdRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜候选：' + r.candTxt);
  md.push('');
  md.push('## 英文对照消歧记录（' + enRows.length + ' 条）');
  md.push('');
  md.push('> 规则：同一天赋组窗口内出现多个名字、或 Q54 三档拿不到名字时，用状态键与英文标签名匹配（唯一且明显更高分才采信）；');
  md.push('> 英文映射按 genshin-db CN/EN `attributes.labels` 索引一一对应；差值 > 弱证据窗口的候选只允许精确匹配，且本轮一律标 🟡英文对照。');
  if (!enRows.length) md.push('（无）');
  for (const r of enRows) {
    md.push('- ' + r.role + '｜`' + r.key + '`｜' + (r.prevName ? '原：' + r.prevName + ' → ' : '') + '最终：' + r.name +
      '｜英文候选：' + r.enCompare + '｜' + r.conclusion);
  }
  md.push('');
  md.push('## 双 E/Q 词条按标签挂载判分类（' + dualRows.length + ' 条）');
  md.push('');
  md.push('> 状态同时出现在 E/Q 等多个动作族、当前家族天赋没有可采信名字时，用“另一个战斗天赋的持续时间 label”唯一名字并按其天赋判分类。');
  md.push('');
  if (!dualRows.length) md.push('（无）');
  for (const r of dualRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜分类 ' + r.cat + '｜' + r.source + '｜' + r.conclusion);
  md.push('');
  md.push('## a1/a4 状态键强证据清单（' + a1a4Rows.length + ' 条）');
  md.push('');
  md.push('> 规则：raw status_key 以 `-a1`/`-a4` 结尾且没有尾缀时视作强证据 —— 分类固定 T4（a1）/ T5（a4），名称取该角色对应被动天赋名；');
  md.push('> 覆盖 label/正文/回退/规则5 结论（即使时长很短或时间没扫出来也采信）；C1–C6 硬分类优先级更高，护盾/召唤物/岩造物实体键不适用。');
  md.push('> 带尾缀的键（`collei-a4-modcheck`、`wanderer-a1-electro`、`navia-a1-dmg`、`xianyun-a4-window` 等）不适用本档。');
  md.push('');
  if (!a1a4Rows.length) md.push('（无）');
  for (const r of a1a4Rows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.a1a4Cat + '｜' + r.name + '｜' + r.durTxt + '｜' + r.conclusion);
  md.push('');
  md.push('## C1–C6 扩展扫描命中清单（' + cScanRows.length + ' 条）');
  md.push('');
  md.push('> 除 `-cN`/`_cN` 外，词尾无分隔（`yelanc4`/`xlc6`）、括号（`Bubbly Shield (C2)`）、空格（`Traveler (Hydro) C4`）这三类明显模式也判 Cx；');
  md.push('> 名称取该角色命座名 `di.cnames[x]`；单字母 e/q 不做词内扫描（歧义太大）。');
  md.push('');
  if (!cScanRows.length) md.push('（无）');
  for (const r of cScanRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.cat + '｜' + r.name + '｜' + r.durTxt + '｜' + r.conclusion);
  md.push('');
  md.push('## 状态键 token · 天赋英文正文（' + keyDescRows.length + ' 条）');
  md.push('');
  md.push('> 状态键里 ≥4 字母的 token 作为独立单词出现在某天赋（A/E/Q/T4/T5）的英文正文里，且该天赋有明确持续时间（label / 持续N秒 / lasts Ns）');
  md.push('> 与数据时长严格/放宽对上；多个天赋都满足时优先“动作族出现在该状态的出现动作族里”的候选，仍有歧义则不采信。');
  md.push('');
  if (!keyDescRows.length) md.push('（无）');
  for (const r of keyDescRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.cat + '｜' + r.name + '｜' + r.durTxt + '｜' + r.source + '｜' + r.conclusion);
  md.push('');
  md.push('## 键名提示与分类不符（待复核，' + conflictRows.length + ' 条）');
  md.push('');
  md.push('> 只有“带尾缀”的 `a1`/`a4` 仍作弱提示（如 `wanderer-a1-electro`、`navia-a1-dmg`）；以 `-a1`/`-a4` 结尾且无尾缀的键已按 T4/T5 强证据采信，不再列在这里。');
  md.push('');
  if (!conflictRows.length) md.push('（无）');
  for (const r of conflictRows) {
    md.push('- ' + r.role + '｜`' + r.key + '`｜实际分类 ' + r.cat + '（' + r.catBasis + '）｜名称 ' + r.name + '｜提示分类 ' + r.hintCat);
  }
  md.push('');
  md.push('## 召唤物/岩造物（纯数字状态键）裁决清单（' + rule1Rows.length + ' 条，规则1）');
  md.push('');
  md.push('> 规则1：纯数字 / “角色英文名::数字”状态键按“时间严格对应的专门名称 → 源动作天赋类别名 → E/Q 无时间词条用天赋名 → 通用持续时间严格对上 → 否则转其他不显示”裁决；');
  md.push('> 召唤物/岩造物不适用规则2 的近邻容差（宁缺毋滥）。');
  md.push('');
  if (!rule1Rows.length) md.push('（无）');
  for (const r of rule1Rows) {
    const branch = { timeNamed: '时间对应', kindName: '源天赋类别名', talentNoTime: 'E/Q 无时间词条→天赋名', genericStrict: '通用持续时间严格对上', noTime: '无时间对应→转其他' }[r.rule1Branch] || r.rule1Branch;
    md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜' + r.cat + '｜' + branch + '｜' + r.durTxt + '｜' + r.source + '｜' + r.conclusion);
  }
  md.push('');
  md.push('## 近邻容差采信清单（' + nearRows.length + ' 条，规则2）');
  md.push('');
  md.push('> 规则2：词条时长偏小、偏差 ≤' + NEAR_TOL + ' 帧（3s），且（偏差 ≤ 源动作 animation_length，或偏差 > ' + NAME_TOL.weak +
    ' 帧且该时间没有其他状态键严格对上）；同天赋组窗口内名字唯一才采信。');
  md.push('');
  if (!nearRows.length) md.push('（无）');
  for (const r of nearRows) {
    md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜分类 ' + r.cat + '｜' + r.source + '｜' + r.durTxt + '｜' + r.conclusion);
  }
  md.push('');
  md.push('## 转「其他」（不显示）清单（' + otherRows.length + ' 条）');
  md.push('');
  md.push('> 规则1/规则5 裁决：这些状态在 `TL_STATUSES` 里分类为「其他」，构建期给 ef 条目打 offAxis=1（引擎照常施加状态、增益轴不显示），避免错误名称误导。');
  md.push('> 规则5 短时长 = 持续时间 < 该角色 5 个天赋里“明确写出的持续时间”最小值；规则5 偏差过大 = 回退天赋名 + 最近有名候选差 > ' +
    RULE5_DEV_TOL + ' 帧 + 状态键无分类提示。C 命座行/实体类（护盾/召唤物/岩造物）与 0/∞ 时长不参与规则5。');
  md.push('');
  if (!otherRows.length) md.push('（无）');
  for (const r of otherRows) {
    const reason = r.rule === 'rule1' ? '规则1' : (r.rule === 'short' ? '规则5短时长' : r.rule === 'deviation' ? '规则5偏差过大' : r.rule === 'user' ? '用户口径' : '—');
    md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜' + reason + '｜' + r.durTxt + '｜' + r.source);
  }
  md.push('');
  md.push('## A+B 合成时长例外（' + aPlusBRows.length + ' 条，规则4）');
  md.push('');
  md.push('> gcsim 直接采用“A+B”计算结果的时长不做语义推导：保留现有名称，仅在此标注可追溯的证据（词条 A 帧数 + 另一天赋“延长/增加 N 秒”）。');
  md.push('');
  if (!aPlusBRows.length) md.push('（无）');
  for (const r of aPlusBRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜分类 ' + r.cat + '｜' + r.durTxt + '｜' + r.aPlusB);
  md.push('');
  md.push('## 无需复核（0 或 ∞ 时长，' + noReviewRows.length + ' 条，规则6）');
  md.push('');
  md.push('> 持续时间为 0 或 infinite 的状态不做名称复核；展示口径不变（infinite 显示到模拟结束）。');
  md.push('');
  if (!noReviewRows.length) md.push('（无）');
  for (const r of noReviewRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.name + '｜' + r.cat + '｜' + r.durTxt + '｜' + r.source);
  md.push('');
  md.push('## 用户复核确认（' + userRows.length + ' 条）');
  md.push('');
  md.push('> 用户已人工确认的效果名/分类：构建期按 (gk, raw status_key) 覆盖分类与名称，结论标「用户复核确认」、不再计入重点复核；证据逐条列在下方。');
  md.push('> 来源：`tools/timeline_name_overrides.json`。规则输出与用户口径不一致的条目以用户口径为准（TL_META.stats.statusNaming.overrideMismatch 列出差异）。');
  md.push('');
  if (!userRows.length) md.push('（无）');
  for (const r of userRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.cat + '｜' + r.name + '｜' + r.durTxt + '｜' + r.userEvidence);
  md.push('');
  md.push('## 新增数据待复核（' + pendingRows.length + ' 条）');
  md.push('');
  md.push('> 新增提取数据里尚无法确定名称/分类的状态键：分类「其他」不显示，结论标「新增数据待复核」、重点复核 1，等用户确认后再补覆盖表。');
  md.push('');
  if (!pendingRows.length) md.push('（无）');
  for (const r of pendingRows) md.push('- ' + r.role + '｜`' + r.key + '`｜' + r.cat + '｜' + r.name + '｜' + r.durTxt + '｜' + r.userEvidence);
  md.push('');
  md.push('## 逐条复核表（' + rows.length + ' 行 = 状态数）');
  md.push('');
  md.push('| 角色 | 状态键 | 分类 | 分类依据 | 机制(kind/operation) | 名称 | 名称来源 | 英文·键名对照 | 出现动作 | 数据时长 | 文本候选（名称@帧±差值帧，最多2条） | 使用次数 | 结论 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    md.push('| ' + [r.role, r.key, r.cat, r.catBasis, r.kindOp, r.name, r.source, r.enCompare, r.actions, r.durTxt, r.candTxt, r.usage, r.conclusion]
      .map((v) => String(v).replace(/\|/g, '\\|')).join(' | ') + ' |');
  }
  md.push('');
  fs.mkdirSync(path.dirname(REVIEW_MD_PATH), { recursive: true });
  fs.writeFileSync(REVIEW_MD_PATH, md.join('\n'), 'utf8');
  const csvHead = [
    '角色', '状态键', '分类', '分类依据', '机制', '名称', '名称来源', '证据档', '英文·键名对照', '出现动作',
    '数据时长', '数据帧', '无限', '文本候选', '使用次数', '结论', '重点复核', '键名冲突',
  ];
  const csv = [csvHead.map(csvCell).join(',')];
  for (const r of rows) {
    csv.push([r.role, r.key, r.cat, r.catBasis, r.kindOp, r.name, r.source, r.tierZh, r.enCompare, r.actions,
      r.durTxt, r.frames, r.inf, r.candTxt, r.usage, r.conclusion, r.need, r.keyConflict].map(csvCell).join(','));
  }
  fs.writeFileSync(REVIEW_CSV_PATH, '\uFEFF' + csv.join('\r\n') + '\r\n', 'utf8');
  const mbMd = Buffer.byteLength(md.join('\n'), 'utf8');
  const mbCsv = Buffer.byteLength(csv.join('\r\n'), 'utf8');
  console.log('已生成复核表 ' + path.relative(ROOT, REVIEW_MD_PATH).replace(/\\/g, '/') + '（' + rows.length + ' 行，' + kb(mbMd) +
    '）与 ' + path.relative(ROOT, REVIEW_CSV_PATH).replace(/\\/g, '/') + '（' + rows.length + ' 行 + 表头，UTF-8 BOM，' + kb(mbCsv) + '）');
  console.log('  复核表汇总：' + concLine + '；名称来源 ' + methodLine);
  console.log('  需要重点复核 ' + summary.need + ' 条（' + needByConc + '）；绝对离谱 ' + absurdRows.length + ' 条；英文对照记录 ' +
    enRows.length + ' 条；双E/Q词条 ' + dualRows.length + ' 条；键名冲突 ' + conflictRows.length + ' 条');
  console.log('  v0.18 规则裁决：规则1 清单 ' + rule1Rows.length + ' 条（时间对上 ' + (sn.rule1.timeNamed || 0) + ' / 类别名 ' +
    (sn.rule1.kindName || 0) + ' / E、Q 无时间词条 ' + (sn.rule1.talentNoTime || 0) + ' / 通用严格对上 ' + (sn.rule1.genericStrict || 0) +
    ' / 转其他 ' + (sn.rule1.noTime || 0) + '）；近邻容差采信 ' + nearRows.length + ' 条；转「其他」' + otherRows.length +
    ' 条（规则5 短时长 ' + (sn.rule5.short || 0) + ' / 偏差过大 ' + (sn.rule5.deviation || 0) + '）；A+B 例外 ' + aPlusBRows.length +
    ' 条；无需复核 ' + noReviewRows.length + ' 条');
  console.log('  用户复核确认 ' + sn.userConfirmed + ' 条 / 新增数据待复核 ' + sn.userPending + ' 条 / 覆盖表与规则输出不一致 ' +
    sn.overrideChanged + ' 条（来源 tools/timeline_name_overrides.json）');
  console.log('  状态键硬证据：a1/a4 强证据 ' + a1a4Rows.length + ' 条 / C1–C6 扩展扫描命中 ' + cScanRows.length +
    ' 条 / 状态键 token·英文正文 ' + keyDescRows.length + ' 条');
  for (const m of (sn.overrideMismatch || [])) console.log('  · 覆盖差异 ' + m.role + ' / ' + m.key + '：' + m.beforeCat + '·' + m.beforeName + ' → ' + m.afterCat + '·' + m.afterName);
}
// ---------- 12. v0.15 效果自身 hitmark 复核表（tools/review_tables/ 下的 效果命中复核表 .md） ----------
// 128 条源数据逐条列出：角色 / 能力 / owner 类型与键 / 编辑器状态键 / 触发 / 模型 / 参考系 / tick 偏移 /
// 间隔 / 源码置信 / 是否接入 / 未接入原因；并分原因列出未接入清单与已接入状态键一览。
// 除 TL_META.generatedAt 外完全确定性：行按 (角色 gcsim key, 能力, 源条目序号) 稳定排序，不依赖 Map 迭代偶然顺序。
const FX_REVIEW_MD_PATH = path.join(ROOT, 'tools', 'review_tables', '动作轴预览-效果命中复核表.md');
const FX_REASON_ORDER = ['reactionPending', 'triggerNiUnknown', 'notWhitelisted', 'unmappedStatus', 'unmappedChar', 'duplicate'];
const FX_REASON_LABEL = {
  reactionPending: 'trigger_hit 为 on_reaction（待 Q92 Reaction 事件）',
  triggerNiUnknown: 'action_start 连段号/触发动作不可确定',
  notWhitelisted: '白名单未纳入（触发 ICD / 触发条件 / 归类歧义待复核）',
  unmappedStatus: '状态键解析不到',
  unmappedChar: '角色无编辑器条目',
  duplicate: '重复条目（同签名 / aether·lumine 镜像）',
  invalidRef: '参考系无法识别',
  invalidModel: '模型字段非法',
  invalidTicks: 'tick 偏移字段缺失',
  whitelistMismatch: '白名单与源数据对账不一致',
};
const fxRowsSorted = fxBuilt.rows.slice().sort((a, b) => {
  if (a.character !== b.character) return a.character < b.character ? -1 : 1;
  if (a.ability !== b.ability) return a.ability < b.ability ? -1 : 1;
  return a.index - b.index;
});
function fxTickText(t) {
  if (!Array.isArray(t) || !t.length) return '—';
  const head = t.slice(0, 8).map((v) => String(v));
  return t.length > 8 ? head.join(',') + '…（共 ' + t.length + '）' : head.join(',');
}
function fxOwnerText(r) {
  const key = r.ownerKey ? r.ownerKey : '—';
  let s = (r.ownerType || '—') + ' / ' + key;
  if (r.ownerRaw && r.ownerRaw !== r.ownerKey) s += '（raw: ' + r.ownerRaw + '）';
  return s;
}
function fxReasonText(r) { return r.reason ? (FX_REASON_LABEL[r.reason] || r.reason) : '—'; }
function fxRoleText(r) { return (r.characterZh || r.character) + '（' + r.character + '）'; }
function fxRefText(r) {
  if (!r.ref) return '—';
  if (!r.attached) return r.ref;
  if (r.ref === 'trigger_action_start') return r.ref + '（a=' + r.a + '）';
  if (r.ref === 'action_start') return r.ref + '（a=' + r.a + '，n=' + (r.n || 0) + (r.aOverride ? '；aOverride' : '') + '）';
  if (r.ref === 'trigger_hit') return r.ref + '（a=' + r.a + '，g=' + r.g + '）';
  return r.ref;
}
function fxTickCell(r) {
  let s = fxTickText(r.ticks);
  if (Array.isArray(r.h) && r.h.length > 1) {
    const extra = r.h.slice(1).map((arr, k) => 'hold=' + (k + 1) + '：' + fxTickText(arr)).join(' / ');
    s += '；' + extra;
  }
  return s;
}
function generateFxReviewTable() {
  const fxs = stats.fxHitmarks;
  if (!fxs.available) {
    console.warn('⚠ 效果自身 hitmark 数据不可用，跳过复核表生成（' + path.relative(ROOT, FX_REVIEW_MD_PATH) + '）');
    return;
  }
  const attachedByRef = {};
  const attachedByModel = {};
  for (const list of Object.values(TL_FXHITS)) {
    for (const e of list) {
      attachedByRef[e.r] = (attachedByRef[e.r] || 0) + 1;
      attachedByModel[e.m] = (attachedByModel[e.m] || 0) + 1;
    }
  }
  const reasonOf = (code) => fxBuilt.rows.filter((r) => r.reason === code).length;
  const extraReasons = Object.keys(fxs.skipped).filter((c) => !FX_REASON_ORDER.includes(c) && fxs.skipped[c] > 0);
  const reasonOrder = FX_REASON_ORDER.concat(extraReasons);
  const md = [];
  md.push('# 效果命中复核表（v0.15 / §5.1.7 / Q52）');
  md.push('');
  md.push('> 自动生成，请勿手工编辑：由 `tools/gen_timeline_data.mjs` 从 gcsim-extract/data/effect_hitmarks.json 生成（`--no-review` 可跳过）。');
  md.push('> 用途：逐条复核「效果自身命中」时序到编辑器增益轴状态段的映射；数据基准为单角色 C0（天赋 10 / 100% 攻速 / 无 hitlag / 0 距离木桩 / 60fps）。');
  md.push('> 时序单位：帧（60fps）。`t` = 相对参考系的出伤偏移；`i` = 周期（null = 非等间隔，按 t 使用）。');
  md.push('');
  md.push('## 汇总');
  md.push('');
  md.push('- 总条目：**' + fxs.total + '**（覆盖 ' + new Set(fxBuilt.rows.map((r) => r.character)).size + ' 个 gcsim 角色键）');
  md.push('- 已接入 `TL_FXHITS`：**' + fxs.attachedEntries + '** 条目 / **' + fxs.attachedStatusKeys + '** 状态键（按参考系：' +
    FX_REFS.map((r) => r + ' ' + (attachedByRef[r] || 0)).join(' / ') +
    '；按模型：' + FX_MODELS.map((m) => m + ' ' + (attachedByModel[m] || 0)).join(' / ') + '）');
  md.push('- 白名单 `' + (fxs.whitelist ? fxs.whitelist.source : 'tools/timeline_fx_triggers.json') + '`：**' +
    ((fxs.whitelist && fxs.whitelist.entries) || 0) + '** 条（action_start ' +
    FX_TRIGGER_ALLOW.entries.filter((w) => w.ref === 'action_start').length + ' / trigger_hit ' +
    FX_TRIGGER_ALLOW.entries.filter((w) => w.ref === 'trigger_hit').length + '）；未纳入候选 excluded **' +
    ((fxs.whitelist && fxs.whitelist.excluded) || 0) + '** 条（见下节，不参与生成）；白名单对账 mismatch **' +
    ((fxs.whitelist && fxs.whitelist.mismatch) || 0) + '** 条');
  md.push('- 已解析到状态键（无论是否接入）：**' + fxs.mappedEntries + '** 条目 / **' + fxs.mappedStatusKeys + '** 状态键');
  md.push('- 未接入原因分布：' + reasonOrder.map((c) => FX_REASON_LABEL[c] + ' ' + (fxs.skipped[c] || 0)).join(' / ') +
    '（合计 ' + (fxs.total - fxs.attachedEntries) + ' 条）');
  md.push('- 模型分布（全部条目）：' + FX_MODELS.map((m) => m + ' ' + fxs.models[m]).join(' / '));
  md.push('- 参考系分布（全部条目）：' + FX_REFS.map((r) => r + ' ' + fxs.references[r]).join(' / '));
  md.push('- 数据源：`' + fxs.source + '`；生成时间（TL_META.generatedAt）：' + meta.generatedAt);
  md.push('');
  md.push('### 接入规则与图例');
  md.push('');
  md.push('- `r=status_start`：偏移相对状态/召唤物/构造物出现帧（来源状态最近一次添加/刷新）→ **已接入**（挂对应状态段）。');
  md.push('- `r=trigger_action_start`：偏移相对触发动作开始帧（协同攻击等）→ **已接入**（挂状态段 + 触发动作族 `a`）。');
  md.push('- `r=trigger_hit`：偏移相对触发命中帧（`Hit` 事件；用 Hit→ActionStart join 出动作族，按 `g` 匹配：on_normal_attack / on_aim / on_charge / on_skill / on_burst / on_hit / on_plunge）→ **仅白名单接入**（无触发 ICD 争议、每次触发都出伤且触发源是动作 Hit 的条目）。轴侧口径：同一动作只取**首个非落空 Hit** 作触发（引擎 N3/N4 的 hitmarks 含狼灵自身 Hit，避免自触发）；触发 Hit 必须落在状态段生效期间 `[startMs,endMs)`，tick 再按窗口裁切（不做周期扩展）；on_reaction 待 Q92 Reaction 事件，有触发 ICD 的条目不接（见未接入原因）。');
  md.push('- `r=action_start`：偏移相对动作开始帧（`ActionStart`；普攻用连段号 `n` 匹配，非普攻 n=0 不区分；技能长按档可用 `h[holdTier]` 给分档偏移）→ **仅白名单接入**（动作锚点可确定；效果 hitmark 默认不落在动作本体 hitmark 上；例外：效果自身首跳即 E 本体 hitmark——心海、钟离——已在条目 note 说明，同帧展示同一击、不视为额外伤害）；连段号不可确定的普攻记 triggerNiUnknown。');
  md.push('- `m=periodic` 周期（持续伤害/召唤物攻击）、`m=on_trigger` 触发型（协同攻击/反击）、`m=single` 单次。');
  md.push('- 未接入原因互斥、按“参考系 → on_reaction → 角色 → 状态键 → 白名单 → 对账/字段”优先级归类；同键条目按 `(m,r,t,i,a,n,g,h)` 签名去重（aether*/lumine* 镜像、razor 普攻 4 连段同签名）；白名单 `tools/timeline_fx_triggers.json` 的 `excluded` 为考虑过但未纳入的候选。');
  md.push('');
  md.push('## 逐条复核表（' + fxRowsSorted.length + ' 行 = 源数据条数）');
  md.push('');
  md.push('| 角色 | 能力(ability) | owner 类型与键 | 编辑器状态键 | 触发(trigger) | 模型 | 参考系 | tick 偏移（最多 8 个） | 间隔 | 源码置信(confidence) | 是否接入 | 未接入原因 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of fxRowsSorted) {
    const cells = [
      fxRoleText(r), r.ability || '—', fxOwnerText(r), r.statusKey || '—', r.trigger || '—', r.model || '—',
      fxRefText(r), fxTickCell(r), r.interval === null ? '—' : r.interval + ' 帧', r.confidence || '—',
      r.attached ? '✅ 接入' : '❌ 未接入', fxReasonText(r),
    ];
    md.push('| ' + cells.map((v) => String(v).replace(/\|/g, '\\|')).join(' | ') + ' |');
  }
  md.push('');
  // 白名单未纳入候选（考虑过但未接；不参与生成，仅供复核）
  const wlExcluded = FX_TRIGGER_ALLOW.excluded || [];
  if (wlExcluded.length) {
    md.push('## 白名单未纳入候选（' + wlExcluded.length + ' 条，考虑过但未接，不参与生成）');
    md.push('');
    for (const x of wlExcluded) {
      md.push('- `' + String(x.key || '—').replace(/\|/g, '\\|') + '`｜' + (x.ref || '—') + '｜' +
        (FX_REASON_LABEL[x.reason] || x.reason || '—') + '｜' + (x.why || '—') + '｜源码：' + (x.src || '—'));
    }
    md.push('');
  }
  md.push('## 未接入清单（' + (fxs.total - fxs.attachedEntries) + ' 条，按原因分组）');
  md.push('');
  for (const code of reasonOrder) {
    const list = fxRowsSorted.filter((r) => r.reason === code);
    md.push('### ' + FX_REASON_LABEL[code] + '（' + list.length + ' 条）');
    md.push('');
    if (!list.length) md.push('（无）');
    for (const r of list) {
      md.push('- ' + fxRoleText(r) + '｜' + (r.ability || '—') + '｜' + fxOwnerText(r) +
        '｜编辑器状态键 ' + (r.statusKey || '—') + '｜t=' + fxTickText(r.ticks));
    }
    md.push('');
  }
  // 已接入状态键一览（按 TL_FXHITS 的键顺序 = 状态字典顺序）
  md.push('## 已接入状态键一览（' + fxs.attachedStatusKeys + ' 个）');
  md.push('');
  for (const [key, list] of Object.entries(TL_FXHITS)) {
    const abil = [];
    for (const r of fxRowsSorted) {
      if ((r.attached || (r.wl && r.reason === 'duplicate')) && r.statusKey === key && !abil.includes(r.ability)) abil.push(r.ability);
    }
    const combos = [...new Set(list.map((e) => e.m + '/' + e.r))];
    md.push('- `' + key + '`｜' + list.length + ' 条｜' + combos.join('、') + '｜能力：' + (abil.join('；') || '—'));
  }
  md.push('');
  const body = md.join('\n');
  fs.mkdirSync(path.dirname(FX_REVIEW_MD_PATH), { recursive: true });
  fs.writeFileSync(FX_REVIEW_MD_PATH, body, 'utf8');
  const mb = Buffer.byteLength(body, 'utf8');
  console.log('已生成效果命中复核表 ' + path.relative(ROOT, FX_REVIEW_MD_PATH).replace(/\\/g, '/') + '（' + fxRowsSorted.length +
    ' 行 = 源数据条数，' + kb(mb) + '；已接入 ' + fxs.attachedEntries + ' / 未接入 ' + (fxs.total - fxs.attachedEntries) + '）');
  console.log('  未接入原因：' + reasonOrder.map((c) => c + ' ' + (fxs.skipped[c] || 0)).join(' / ') +
    '；原因分组条数合计 ' + reasonOrder.reduce((n, c) => n + (fxs.skipped[c] || 0), 0));
  for (const c of Object.keys(fxs.skipped)) {
    if (reasonOf(c) !== fxs.skipped[c]) console.warn('⚠ 复核表未接入原因 ' + c + ' 行数（' + reasonOf(c) + '）与 stats（' + fxs.skipped[c] + '）不一致');
  }
}
if (NO_REVIEW) {
  console.log('复核表：已按 --no-review 跳过生成（保留现有 tools/review_tables/ 下的复核表）');
} else {
  generateReviewTable();
  generateFxReviewTable();
}
