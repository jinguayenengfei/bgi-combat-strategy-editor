/* 动作轴预览：hitlag（命中冻结帧）与「攻击落空」判定 —— 纯逻辑模块（Q93 / Q94 / R-A18–R-A21）
 *
 * 依据：历史设计文档 §5.12（R-A18–R-A21 / Q93 / Q94）、历史接口文档 §2 / §4 / §6.1；
 *       gcsim 源码快照 D:\JsonAutoFightReserch\gcsim-main：
 *         - pkg/core/combat/attack.go:70-84：角色侧结算条件 = 命中（landed）且 !IsDeployable；
 *           `dur = HitlagHaltFrames + (DefHalt && CanBeDefenseHalted ? 3.6 : 0)`，**dur 本身不取整**；
 *         - pkg/core/player/character/hitlag.go:33-39：`frozen = ceil(dur × (1 − factor))`；
 *           重叠 hitlag 在 gcsim 是 `frozenFrames = max(new, old)`（不叠加），本模块只算“单次 hit 的冻结帧”，
 *           累计 / 覆盖策略由引擎接线决定（见模块末尾的接线建议注释）；
 *         - pkg/core/info/combat.go:64：`IsDeployable = true` 时该 hit 的 hitlag 不作用于施放者。
 *
 * 设计要点：
 *   - 纯逻辑、无 DOM、无 export / import / require（与 timeline_core.js 同风格）：全局函数以 tlHl 前缀、
 *     常量以 TL_HL_ 前缀。会被 build.mjs 的 JS_ORDER 内联进单文件 HTML，也会被 Node vm 单测加载。
 *   - 模块只接收**结构化对象**，不依赖数据来源：gcsim-extract 追加的逐 hit `hitlag_halt_frames /
 *     hitlag_factor / can_be_defense_halted / is_deployable`，或编辑器数据里 hxd 元组第 3/4/5 项的
 *     （haltFrames / factor / flags：bit0=CanBeDefenseHalted、bit1=IsDeployable），都由接线方解包后传入。
 *   - 不修改任何入参；缺省 / 非法数值一律按“不施加 / 0”兜底，不抛异常。
 *   - 帧语义：帧 = 游戏侧 60fps 帧号；`enemyHpPct` 是**比例 0–1**（0.45 = 45% HP），不是百分数。
 *
 * 模块 API（全局函数名固定，供引擎 / 轴侧 / 单测消费）：
 *   tlHlFramesOf(hitlagInfo, enemyHpPct)          → 单次 hit 的冻结帧数（整数，0 = 不施加）
 *   tlHlApplyToAction(actionTiming, frozen, at)   → 动作时间线后移（纯函数，命中帧及以前不动）
 *   tlHlApproachInit(rng, opts)                   → 敌人“剩余接近时间”初始化（ms）
 *   tlHlApproachTick(remainMs, dtMs)              → 剩余接近时间递减（max(0, …)）
 *   tlHlIsMiss({weapon, action, approachRemainMs})→ 该 hit 是否落空（R-A21）
 *   tlHlMissText(remainMs)                        → 落空文案「落空（剩余接近时间 x.xx s）」
 *   tlHlIsHitlagAction(action)                    → R-A18 动作范围门控（普攻 / 重击，瞄准射击与技能不启用）
 *   常量：TL_HL_DEF_BREAK_HP_PCT / TL_HL_DEF_HALT_BONUS / TL_HL_APPROACH_MAX_MS
 */

/* ---------------- 常量（规则数值集中在这里，便于复核） ---------------- */

/** 帧长（ms）。只用于 tlHlApplyToAction 同步事件的 tMs，与 timeline_core.js 的 tlCoreMsOf 同口径。 */
const TL_HL_FRAME_MS = 1000 / 60;

/** Q93 破韧近似（用户口径）：命中时刻敌人 HP **< 50%** 视为“已破韧”（不建韧性条，严格小于）。 */
const TL_HL_DEF_BREAK_HP_PCT = 0.5;

/** gcsim `dur += 3.6`（0.06s × 60）：已破韧且 `CanBeDefenseHalted` 时的额外冻结帧（与 gcsim 一致）。 */
const TL_HL_DEF_HALT_BONUS = 3.6;

/** R-A20：普通场景“剩余接近时间”采样上限 2000ms（世界BOSS / 秘境固定 0；1/2 概率 0）。 */
const TL_HL_APPROACH_MAX_MS = 2000;

/** R-A21 落空判定范围：单手剑 / 双手剑 / 长柄武器的普通攻击 / 重击（其它武器与其它动作恒命中）。 */
const TL_HL_MISS_WEAPONS = {
  sword: 1, claymore: 1, polearm: 1,                    // 数据侧 wp 字段口径（data_timeline.js 的 wp）
  '单手剑': 1, '双手剑': 1, '长柄武器': 1,              // 中文口径（复核表 / 注释 / 人工输入）
};
const TL_HL_MISS_ACTIONS = { attack: 1, charge: 1, '普攻': 1, '重击': 1 };

/* ---------------- 小工具（防御式，全部 tlHl 前缀避免与 UI/数据代理同名全局冲突） ---------------- */

function tlHlNum(v, def) { const n = Number(v); return isFinite(n) ? n : def; }
function tlHlClamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
/** 帧号兜底：有限数 → 四舍五入整数；否则用 def。 */
function tlHlFrameOf(v, def) { const n = Number(v); return isFinite(n) ? Math.round(n) : def; }

/* ---------------- 1) hitlag 冻结帧结算（Q93 / R-A19） ---------------- */

/**
 * 单次 hit 的冻结帧数（R-A19 / R-A18，公式与 gcsim 一致）：
 *   1) `isDeployable` 为真（布尔或数据侧 hxd flags bit1 的 0/1 口径）→ 0（gcsim：IsDeployable 的 hit 不对施放者施加 hitlag）；
 *   2) `hitlagInfo` 缺省、`haltFrames` 缺省 / 非正 → 0（R-A18：HitlagHaltFrames=0 或缺失 = 该 hit 无 hitlag，正常现象）；
 *   3) `dur = haltFrames + (enemyHpPct < 0.5 && canBeDefenseHalted ? 3.6 : 0)`（gcsim 角色侧 dur 不取整）；
 *   4) `frozen = ceil(dur × (1 − factor))`，`dur <= 0` 或 `frozen <= 0` → 0。
 * 与 gcsim 的**有意简化**：R-A18 明确“HitlagHaltFrames=0 或缺失 → 该 hit 无 hitlag”，所以这里在 haltFrames<=0 时直接返回 0，
 * 不再检查 DefHalt 加成（gcsim combat/attack.go 的“dur=0+3.6>0 仍施加”边缘情形在本编辑器不启用；数据侧不应给 halt=0 的
 * hit 标 CanBeDefenseHalted）。接线方还可用 tlHlIsHitlagAction 先按动作范围门控。
 * @param {{haltFrames?:number, factor?:number, canBeDefenseHalted?:boolean, isDeployable?:boolean}|null} hitlagInfo
 * @param {number} enemyHpPct 命中时刻敌人 HP 比例 0–1（0.45 = 45%；缺省 / 非法视为满血 = 未破韧）
 * @returns {number} 冻结帧数（非负整数；0 = 本次 hit 不施加）
 */
function tlHlFramesOf(hitlagInfo, enemyHpPct) {
  const info = hitlagInfo || {};
  // IsDeployable：该 hit 的 hitlag 不作用于施放者（gcsim pkg/core/info/combat.go:64 / combat/attack.go:71）
  if (info.isDeployable) return 0;
  const haltRaw = Number(info.haltFrames);
  // “缺省 / 0 → 0”：没数据或没有基础冻结时长，直接不施加（R-A18；避免只有 DefHalt 加成的半数据生效）
  if (!isFinite(haltRaw) || haltRaw <= 0) return 0;
  const hp = Number(enemyHpPct);
  const broken = isFinite(hp) ? (hp < TL_HL_DEF_BREAK_HP_PCT) : false;   // 缺省 HP → 视为满血（未破韧）
  const dur = haltRaw + (broken && info.canBeDefenseHalted ? TL_HL_DEF_HALT_BONUS : 0);
  if (!(dur > 0)) return 0;
  // factor 缺省 = 0（Go 零值语义：未配置降幅 → 整段冻结）；防御式截断到 [0,1]，避免负冻结 / factor>1 反转。
  let factor = Number(info.factor);
  if (!isFinite(factor)) factor = 0;
  factor = tlHlClamp(factor, 0, 1);
  const frozen = Math.ceil(dur * (1 - factor));
  return frozen > 0 ? frozen : 0;
}

/* ---------------- 2) 动作时间线后移（R-A19：冻结使动作剩余时长与其后 hitmark/效果后移） ---------------- */

/**
 * 给“动作时间线”整体后移 `frozenFrames` 帧的**纯函数**（不修改入参）。
 * 只后移 `frame > atFrame` 的未来事件（命中帧本身及更早的事件不动），动作结束帧后移 `frozenFrames`：
 *   - 输入：`{startFrame, al, events:[{frame, kind, ...}]}`（al = 基础动画时长；events 为当前剩余事件表）
 *   - 输出：`{startFrame, al, endFrame, events, shifted}`
 *       startFrame = 入参 startFrame（动作起点不后移）
 *       al         = 入参 al（**基础**动画时长，不含冻结；后续冻结请继续累计到 endFrame / 引擎自己的字段）
 *       endFrame   = startFrame + al + shifted（冻结一定延后动作结束帧）
 *       events     = 浅拷贝的新事件数组；后移事件的 frame 增加 shifted；
 *                    若事件带数字 tMs，同步按 60fps 重算（tMs = round(frame × 1000 / 60)），便于引擎直接替换调度项
 *       shifted    = 实际施加的冻结帧数（= 入参 frozen 的非负取整；不按“后移了几个事件”计数）
 * 用法（引擎）：每次 hit 到达时，用**当前仍是未来**的事件表调用（已后移过的事件帧已含此前的冻结），
 * 再让引擎把返回值写回调度队列（注意必须同步重算 tMs 并按 (tMs, phase, seq) 重排，见文件末尾接线建议）。
 * @param {{startFrame?:number, al?:number, events?:Array<{frame:number, kind?:string, tMs?:number}>}|null} actionTiming
 * @param {number} frozenFrames 冻结帧数（<0 / NaN 按 0）
 * @param {number} [atFrame] 命中帧；缺省 = startFrame（即 startFrame 之后的事件全部后移）
 * @returns {{startFrame:number, al:number, endFrame:number, events:Array<object>, shifted:number}}
 */
function tlHlApplyToAction(actionTiming, frozenFrames, atFrame) {
  const src = actionTiming || {};
  const startFrame = tlHlFrameOf(src.startFrame, 0);
  const al = Math.max(0, tlHlFrameOf(src.al, 0));
  const add = Math.max(0, tlHlFrameOf(frozenFrames, 0));
  const atRaw = Number(atFrame);
  const at = isFinite(atRaw) ? atRaw : startFrame;
  const inEvents = Array.isArray(src.events) ? src.events : [];
  const events = new Array(inEvents.length);
  for (let i = 0; i < inEvents.length; i++) {
    const e = inEvents[i] || {};
    const frame = tlHlFrameOf(e.frame, startFrame);
    const out = Object.assign({}, e);
    if (add > 0 && frame > at) {
      out.frame = frame + add;
      // 引擎的调度项按 tMs 排序：同步重算，避免“只改 frame 不改 tMs”导致事件其实没有被延后
      if (e.tMs !== undefined && e.tMs !== null && isFinite(Number(e.tMs))) {
        out.tMs = Math.round(out.frame * TL_HL_FRAME_MS);
      }
    } else {
      out.frame = frame;
    }
    events[i] = out;
  }
  return { startFrame, al, endFrame: startFrame + al + add, events, shifted: add };
}

/* ---------------- 3) 剩余接近时间（R-A20 / R-E5） ---------------- */

/**
 * 敌人“剩余接近时间”初始化（R-A20）：
 *   - `opts.scene === 'worldboss' | 'domain'` → 0（世界BOSS / 秘境敌人就在面前，且**不消耗 rng**）；
 *   - 其它场景（含缺省 overworld）：1/2 概率 0、另 1/2 均匀 0–2000ms（整数 ms）。
 * rng 调用次数：世界BOSS / 秘境 = 0 次；普通场景 = 1 次（命中 0 分支）或 2 次（非零分支：先分支、再取均匀值）。
 * 缺省 rng（非函数）时保守返回 0（不猜随机数）。
 * @param {() => number} rng 返回 [0,1) 的随机源（引擎用 this.rng / tlCoreMulberry32 的实例）
 * @param {{scene?:string}} [opts]
 * @returns {number} 剩余接近时间（非负整数 ms）
 */
function tlHlApproachInit(rng, opts) {
  const scene = String((opts && opts.scene) || 'overworld');
  if (scene === 'worldboss' || scene === 'domain') return 0;
  const rand = (typeof rng === 'function') ? rng : null;
  if (!rand) return 0;
  const head = Number(rand());
  if (!(head >= 0)) return 0;          // rng 输出非法（NaN 等）→ 0
  if (head < 0.5) return 0;            // 1/2 概率：不需要接近
  const u = Number(rand());
  const k = isFinite(u) ? tlHlClamp(u, 0, 1) : 0;
  return Math.round(k * TL_HL_APPROACH_MAX_MS);   // 另 1/2：均匀 0–2000ms
}

/**
 * 剩余接近时间递减（R-A20：随模拟时间线性递减到 0）：`max(0, remainMs - dtMs)`。
 * 防御式：非有限值按 0；dtMs 非正（含 0 / 负 / NaN）时返回当前值（不“回涨”）。
 * @param {number} remainMs
 * @param {number} dtMs 经过的毫秒数
 * @returns {number} 新的剩余接近时间（>= 0；dtMs 为帧时长时可能非整数）
 */
function tlHlApproachTick(remainMs, dtMs) {
  const remain = Math.max(0, tlHlNum(remainMs, 0));
  const dt = Number(dtMs);
  if (!(dt > 0)) return remain;
  return Math.max(0, remain - dt);
}

/* ---------------- 4) 攻击落空判定（Q94 / R-A21） ---------------- */

/**
 * 该 hit 是否落空（R-A21）：`剩余接近时间 > 0` 且武器 ∈ {单手剑, 双手剑, 长柄武器} 且动作 ∈ {普攻, 重击}。
 * 其它武器（弓 / 法器）与其它动作（技能 / 爆发 / 下落 / 冲刺 / 瞄准射击…）恒命中。
 * 武器字段依次取 `weapon`，缺失时回退 `wp`（数据侧 data_timeline.js 的 wp 口径）；中英文都接受。
 * @param {{weapon?:string, wp?:string, action?:string, approachRemainMs?:number}|null} info
 * @returns {boolean} true = 该 hit 落空（不扣血 / 不判死 / 不掉球；仍发 Hit 并带 miss:true）
 */
function tlHlIsMiss(info) {
  const it = info || {};
  if (!(Number(it.approachRemainMs) > 0)) return false;
  const weapon = String(
    (it.weapon !== undefined && it.weapon !== null && it.weapon !== '')
      ? it.weapon
      : (it.wp !== undefined && it.wp !== null ? it.wp : '')
  ).trim();
  if (!Object.prototype.hasOwnProperty.call(TL_HL_MISS_WEAPONS, weapon)) return false;
  const action = String(it.action || '').trim();
  return Object.prototype.hasOwnProperty.call(TL_HL_MISS_ACTIONS, action);
}

/**
 * 落空文案（动作轴 tooltip hitmark 行）：`落空（剩余接近时间 x.xx s）`（2 位小数）。
 * 防御式：非有限值 / 负值按 0.00 s。
 * @param {number} remainMs
 * @returns {string}
 */
function tlHlMissText(remainMs) {
  const ms = Number(remainMs);
  const v = isFinite(ms) ? Math.max(0, ms) : 0;
  return '落空（剩余接近时间 ' + (v / 1000).toFixed(2) + ' s）';
}

/* ---------------- 5) 动作范围门控（R-A18，接线辅助） ---------------- */

/**
 * R-A18：hitlag 默认对**普通攻击与重击**启用（不论武器）；**瞄准射击（aim）不启用**（BGI 无法让瞄准射击对准
 * 敌人弱点）；技能 / 爆发 / 下落 / 冲刺本轮不启用。
 * 引擎在 `_onHitEvent` 里应先用这个门控再调 tlHlFramesOf（aim 与本函数返回 false 的动作不结算）。
 * @param {string} action 引擎动作名（rec.a：attack / charge / aim / skill / burst / high_plunge …）
 * @returns {boolean} true = 该动作范围启用 hitlag
 */
function tlHlIsHitlagAction(action) {
  const a = String(action || '').trim();
  return a === 'attack' || a === 'charge' || a === '普攻' || a === '重击';
}

/*
 * ---------------- 引擎接线建议（Lead / 引擎代理；本模块不直接依赖引擎） ----------------
 *
 * 1) `_onHitEvent(rec, hmIdx)` 里的**调用顺序**（建议）：
 *    a. 保留现有 `rec.cancelled && !launchedHits[hmIdx]` 防御后，先取 `info = this._hitmarkInfo(rec, hmIdx)`；
 *    b. **先做落空判定（Q94）**：`const miss = tlHlIsMiss({weapon: owner.wp, action: rec.a, approachRemainMs: this._approachRemainMs})`
 *       → Hit 事件 payload 追加 `miss: !!miss, approachRemainMs: ...`；落空时 `rec.missCount++`（或 this._missCount++）并
 *       **跳过** `_checkEnemyKill()`（不扣血 / 不判死 / 不掉球；能量 / 状态 / 效果照常）；
 *    c. **再做 hitlag（Q93）**：`if (!miss && tlHlIsHitlagAction(rec.a) && !rec.cancelled)` →
 *       `const frozen = tlHlFramesOf(this._hitlagInfoOf(rec, hmIdx), this._enemyHpPct(this._ms))`；
 *       数据解包建议新增 `_hitlagInfoOf(rec, hmIdx)`：按数据侧 `hxd` 元组第 3/4/5 项 = haltFrames / factor /
 *       flags（bit0 CanBeDefenseHalted、bit1 IsDeployable；具体下标口径由 Lead / 数据代理确定），缺失 → 0（按 0 处理，不报警）；
 *    d. `frozen > 0` 时：先按“该 hit 只生效一次”去重（`rec.hitlagDone[hmIdx] = true`），再后移；
 *    e. 可选：`rec.emit('Hitlag', this._ms, { char, actionId, frame, frozenFrames: frozen, haltFrames, factor,
 *       broken, isDeployable, hmIdx })` 供轴侧画冻结段 / 诊断（是否新增事件类型由 Lead 定；也可只写 WorldNote）。
 *
 * 2) **如何扩展 action end 与未触发事件**（核心）：
 *    - 不能直接把 `rec.al` 当“剩余”用：`rec.al` 是基础动画时长，`_schedule(rec.startFrame + rec.al, 'actionEnd', …)`
 *      在起手时就排好了。冻结时建议：
 *        `const plan = tlHlApplyToAction({startFrame: rec.startFrame, al: rec.al, events: <rec.events 里未触发的未来事件>}, frozen, this._frame)`；
 *      - 作废旧 actionEnd 事件（`ev.dead = true`），按 `plan.endFrame` 重新 `_schedule(plan.endFrame, 'actionEnd', {rec}, rec)`；
 *      - 同时把 `rec.al = plan.al`、`rec.endFrame` / `rec.hitlagFrames`（新增，累计冻结帧）按需更新（`rec.al` 保持基础值，
 *        重复 hit 时以“原始 al + rec.hitlagFrames”推算 endFrame，避免多次调用叠加错乱）；
 *      - 对 `rec.events` 里 `kind ∈ {hitLaunch, hit, effectAdd}` 且 `done/dead === false` 的未来事件：
 *        用 `plan.events` 里对应项的新 `frame` / `tMs` 回写，**并从 this._sched 移除后重新插入**
 *        （最稳：旧 ev 标记 `dead = true`，再 `this._schedule(newFrame, kind, data, null)` 生成新 ev，并把旧 ev 从
 *        rec.events 替换为新 ev；只改 frame/tMs 不重排，advanceTo 永远不会在更晚的帧取到它）；
 *      - **世界级事件不后移**（R-A19 近似）：`cooldown / energy / particle* / resource / nsTick / sandroneTick /
 *        effectRemove / enemyAttack` 以及 `start_delay <= al` 的 worldEvents（`rec.worldEvents`）都不动；
 *      - `_flushDueTicks` / `_endAction` 的 D18 / R-H4 口径不变；已取消 / 换人 / 打断的动作（`rec.cancelled`）**不再施加**，
 *        但“已发射投射物在动作结束后命中”的 hit（`launchedHits[hmIdx]` 为真）也不后移动作（动作已结束，无可后移）。
 *
 * 3) **如何保存 approachRemainMs**（R-A20）：
 *    - 世界级标量：`this._approachInitMs`（生成时的初始值）+ 复用现有 `this._enemySpawnMs`（转火 / 重生时已重置），
 *      计算 `this._approachRemainMs = tlHlApproachTick(this._approachInitMs, this._ms - this._enemySpawnMs)`；
 *      这样无需逐帧 tick、不会漏扣，且与 R-E4 转火滞后修正的 `_enemySpawnMs` 自动对齐（推荐）。
 *      也可逐帧 `this._approachRemainMs = tlHlApproachTick(prev, dtMs)`，但事件驱动时钟会跳帧，需用两次事件间的 dt。
 *    - 初始化 / 重新采样：构造函数（`_enemySpawnMs = 0` 处）与 `_checkEnemyKill()` 重生（`this._enemySpawnMs = this._ms` 处）
 *      调用 `this._approachInitMs = tlHlApproachInit(this.rng, {scene: this._scene})`；世界BOSS / 秘境恒 0 且**不消耗 rng**；
 *      世界BOSS 不重生（R-E7）故无需重采。转火（同场景重生）时重新采样（R-A20）。
 *    - 落空记录：`Hit.miss`（布尔）+ `Hit.approachRemainMs`；统计 `missCount`（rec.missCount / world 级 this._missCount），
 *      轴侧 tooltip 用 `tlHlMissText(hit.approachRemainMs)`；摘要 `missCount` 只统计 true。
 *
 * 4) **已知近似与风险**：
 *    - 破韧 = 敌人 HP < 50%（无韧性条；世界BOSS HP 线性下降 → “破韧”时刻与真实韧性无关）；
 *    - gcsim 重叠 hitlag 是 `max(new, old)`：本模块只做“单次 hit 结算 + 顺序后移剩余事件”，同帧多 hit 会重复施加
 *      （建议引擎同帧只取最大 frozen 或只施加第一个并记诊断；“只累计不重复结转”用 hitlagDone[hmIdx] 保证同一 hit 只生效一次）；
 *    - 角色侧 gcsim 的 `dur` 不取整（enemy 路径才 `math.Ceil(dur)`）；若数据提取按 enemy 侧口径先 ceil 再乘，差 ≤1 帧；
 *    - 世界级事件（CD / 能量 / 粒子 / 资源 / 状态到期 / 敌人攻击）不随冻结后移（计划明确的近似）；
 *    - `normalReset`（普攻连段超时）、`invincibleUntil` / `superArmorUntil`、下落窗口等“起手时按 rec.startFrame + rec.al
 *      排期”的世界级项不会自动跟着 action end 后移 → 接线时需一并延后或登记为已知偏差；
 *    - 落空是单标量近似（无多目标 / 移动几何 / 朝向）：一旦 approachRemainMs = 0，后续全部命中；
 *    - `factor` 缺省按 0（Go 零值 = 整段冻结）；若数据侧期望“缺省 = 1（不冻结）”需在提取侧显式给 factor。
 */
