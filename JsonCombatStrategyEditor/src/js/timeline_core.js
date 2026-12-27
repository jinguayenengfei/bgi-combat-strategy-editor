/* 动作轴预览：战斗世界（GameWorld，60fps 帧时钟）——纯逻辑、无 DOM、不依赖 import
 *
 * 依据：历史接口文档 §2 / §4，历史设计文档 §5.1 / §5.4 / §5.5 / §5.8 / §5.9。
 *
 * 设计要点：
 *   - 内部以「帧」为准，对外全部用毫秒整数；tMs = round(frame * 1000 / 60)。
 *   - 事件驱动：只推进到「下一个事件帧」，不做每帧全量遍历（命中 / 状态开始结束 / 动画结束 /
 *     按键生效 / CD / 能量 / 粒子 / 敌人攻击 / 换人完成 … 都进同一个有序事件队列）。
 *   - 输入在「入队时刻 +2 帧」被游戏接受（R-I1）；同一帧 down+up = 点按（R-I3）；
 *     按住时长决定短/长按（R-I6，阈值表 TL_HOLD）。
 *   - 动作变体选择：按 (a, p, ni) 过滤 + status_contexts 过滤（候选状态集 ⊆ 当前状态集），
 *     取状态集最大者；并列取先出现者并记录 WorldNote(ambiguous)。
 *   - 命座差分逐级应用（TL_CONS）：frames / animation_length / can_queue_after /
 *     input.release_frame / added_variant（+ hitmarks / effects / cooldowns / energy / particles 整表替换
 *     + P4c charges 充能次数整表替换）。
 *   - P4c 多充能（仅 E）：`cd` 条目第 4 元素 charges>1 时走「充能队列新路」（cdCharges[skill] =
 *     {max,left,ready}，每次 CooldownStart 消耗 1 个充能、到点由 cdRecharge 回补）；charges===1 的技能
 *     完全走原有「单 ready 帧旧路」，行为与旧版逐字节等价（D8/D10/D13/R-H4/Q45 回归依赖此双路径）。
 *   - P3 特殊资源：TL_RES.chars → _makeChar.res（{资源名:{i,value,max}}）；数据 sr / pr[2][3] 走
 *     'resource' 世界级 tick 事件（_onResource），发 ResourceChange；qReadyDetail 暴露 Q 失败原因与 qKind
 *     （normal / special；「资源要求为 0 的特殊 Q」= 无资源下限门槛的变体，**识别层** q-ready 恒真且不看 Q CD，
 *     但**执行层** _startAction 仍按 Q CD / 能量拒绝）；
 *     玛薇卡/丝柯克源码规则集中在 TL_SPECIAL_RESOURCE_RULES；实际变化为 0 的资源事件不产生任何事件。
 *   - P3 Wave2 / 兹白 radiance（时隙浮光）：数据 sr 不参与回放（一次探针的并发观察链），资源值完全由源码规则驱动——
 *     模式 zibai-skill 生效期间每 6 帧 +1（首拍与状态同帧）、模式内普攻命中 +5（30 帧 ICD）、
 *     特殊 E（模式内 E = 灵驹飞踏）消耗 70（C6 全部）、C1 进入模式 +100、C6 获取 ×1.5；
 *     每月结晶反应型获取（+35/4s）未建模 → 诊断注明“资源只会少不会多”。
 *   - P3 补丁 / Q64：eCdOnScreenSec 给出“截图那一帧游戏界面上显示的 E 剩余冷却”（纯历史查询：只读
 *     eCdScreen / eChargeHistory，屏显从 cd.start_delay 结束帧才开始，早于该帧一律 0），仅供 BGI OCR
 *     记录用；eCdLeftSec / CD 事件语义完全不变。
 *   - v0.21 / Q78（普通攻击可被立即取消）：普攻进行中收到**非普攻/重击/移动**的指令（E/Q/跳跃/冲刺/下落…）时
 *     立即取消当前普攻并同帧起手（即便还没到第一个 hitmark）；例外表 TL_NORMAL_CANCEL_LOCK 列出的
 *     (角色, normal_index) 不立即取消，继续按数据帧表 f[cancel] 走「取消窗口前缓冲、到帧才取消」。
 *     后续普攻/重击/弓瞄准/移动仍走 f[slot] 缓冲；无效输入（E 在 CD / Q 未就绪 / 无可用变体）不取消普攻。
 *     swap（换人）不受此规则限制（_onSwapInput 总是立即生效）；缺表/空表时该特性关闭（旧行为，fixture 兼容）。
 *   - 数据缺失时全部按空表兜底：没有 TL_CHARS 也不会在构造时抛异常（由 Scheduler 先行校验队伍）。
 *   - v0.21 / Q81 / R-A14（效果世界级排期）：`ef start_delay <= animation_length` 的 effectAdd 直接按世界级排期
 *     （不挂 rec.events、登记 rec.worldEvents），`late=1` 白名单同属世界级；动作以非自然原因结束且
 *     `!firstReleaseDone` 时作废尚未触发的世界级 effectAdd（含 late），已释放后保留。hitmark 仍按 D18 口径；
 *     `start>al` 且非 late 的 effect 仍按 D18 取消。
 *   - v0.21 / W2（状态源码规则）：`TL_STATUS_RULES` 按 gcsim 源码给出夜魂加持 10 条 + 6 条可恢复状态的实际时长与
 *     提前结束钩子（removeOnSwitch / removeOnSkillRecast / endOnResourceZero / 命座·长按·随 NS 覆盖）；
 *     数据 dur 只是“最大持续帧/观测值”，规则命中时以规则为准（`_onEffectAdd` 排期与 StatusAdd payload 都用实际帧数）。
 *   - v0.23 / Q93 / Q94（hitlag + 攻击落空，§5.12 R-A18–R-A21）：
 *     · hitlag：普通攻击 / 重击命中时按数据变体可选字段 `hxd[i]=[icdIdx,durabApplied,haltFrames,factor,flags]`
 *       （flags bit0 CanBeDefenseHalted、bit1 IsDeployable、bit2 appliesElement）结算冻结帧 `frozen`；只对“仍在执行”
 *       的动作生效（aim / 技能 / 爆发 / 下落 / 冲刺不启用）。冻结把 **rec.al、取消窗口帧 rec.f（复制后）**、
 *       “尚未触发的 hitLaunch / hit / effectAdd / actionEnd / normalReset”整体后移 frozen 帧；
 *       **世界级事件**（CD / 能量 / 粒子 / 资源 / 状态到期 / 敌人攻击 / 下落窗口）不后移（R-A19 近似）。
 *       同一 hit 只生效一次（rec.hitlagDone），累计后移量 rec.hitlagShift，世界统计 this.tlStats。
 *     · 攻击落空：敌人“剩余接近时间”标量（R-A20）在构造与每次击杀重生时采样（世界BOSS / 秘境恒 0），随机模拟
 *       时间递减；单手剑 / 双手剑 / 长柄武器的普攻 / 重击在该值 > 0 时判落空 → `Hit.miss / missText`，只影响展示与
 *       `tlStats.missCount`（本引擎敌人 HP 是**时间线性模型**，落空不扣血；v0.24 / Q99 起落空 hit 也不参与
 *       敌人判死 / 击杀：`_onHitEvent` 只在非落空时调用 `_checkEnemyKill`）。
 *     · 模块函数 `tlHl*` 由 `timeline_hitlag.js` 提供，全部 `typeof` 防御——模块缺失时行为与旧版逐帧一致。
 *   - v0.23 / Q92（简化元素反应，§5.11 R-RX1–R-RX9）：
 *     · 敌人元素附着 + 简化 ICD + 反应判定/事件全部由 `timeline_rx.js`（`tlRx*`）结算；本文件只做**接线**：
 *       `_onHitEvent` 按逐 hit `hxd` 调用 `tlRxApply`（无 hxd 的 elemental hit 按 1U 退化为附着）；
 *       附着到期用 `rxExpire` 世界级事件清理（不逐帧遍历）；`TL_ELEM_APP` 周期 tick 用 `rxElemApp` 事件 +
 *       状态实例 token（状态刷新/移除后旧 tick 自动失效）。
 *     · `TL_RX_MECH` 规则表驱动：规则命中后只结算时序相关 kind（energy / particle / cooldown / status_apply），
 *       其余 kind 只计数（`tlStats.rxMechSkipped`），`params.nightsoul_points` 近似映射为夜魂值回点。
 *     · 双雷共鸣：队伍 ≥2 雷元素时，8 类雷反应掉 1 颗雷微粒（首颗不受 ICD，之后 5s/300 帧）。
 *     · **数据/模块缺失时全部跳过**（`_rxReady()` 以 `tlRxGetData()` 是否有 ICD/RX_CONST 为准）→ 旧行为逐帧一致。
 *   - v0.23 剩余项（已归档的历史施工文档，§1/§2/§3）：
 *     · §1 变体可达性 fallback：`_pickVariant` 对「NS 角色 + skill + tap + 当前无 NS」启用“进入型变体优先”
 *       （取 `ef` 会施加 *::nightsoul-blessing 的候选；状态集最少 → hm 多 → 文件靠前）。修 玛薇卡/玛拉妮/恰斯卡/伊法/
 *       希诺宁 冷启动 tap E 不进入夜魂的数据侧问题；其余 111 个非 NS 角色与 hold E / Q 的选择逐帧不变。
 *     · §2 玛薇卡额外夜魂消耗（源码规则）：bike 冲刺 -10（dash.go:114）、bike 普攻每 hitmark -1（attack.go:171-175）、
 *       ring 形态 -3/120 帧（skill.go:298-330，独立 ringToken）、CAF 近似清点（charge.go:443-449）；统一受 Q 免消耗
 *       窗口约束（`_nsFreeNow`；CAF 直连 ConsumePoints 不受约束）。伊安珊/希诺宁同时补 dash -10/-5、冲刺后跳 -6/-20
 *       （只加规则字段，复用既有 `_ruleNsOnActionStart` 分支）。「下落 -3」在 mavuika 源码中不存在，**不实现**。
 *     · §3 伊安珊 Q 期回点（确定性 A1 部分）：每 60 帧 +1、首拍额外 +3（asc.go:75-87）；移动项无几何模型
 *       → `movePerSec` 默认 0（D3），误差方向：NS 仍偏短。
 *     · D2 双口径：状态计时 `maxFrames`（如玛薇卡 960）仍是规则上限；**实际结束帧**由资源归零决定（ring 约 744）。
 *     · D1：恰斯卡/伊法冷 E 接受进入型变体的长动画（al≈623/631）为近似，不要求数据侧补短变体。
 *     · D4/D5（special_resources 命座差分 / airborne 命座差分）本轮不做（见规格 §4/§5 与 task 报告）。
 *   - v0.24 / Q98 / Q99（§5.8.1 / §5.12 R-E13 / R-A22）：
 *     · 敌人攻击后移：**只有 freeze / overload 反应**改变下一次敌人攻击时间——freeze 后移本次冻结时长
 *       （gcsim 冻结附着衰减模型：d0 = 2×min(冰,水 units)×25、初速 10/60 耐久/帧、每帧 +2.5/3600；
 *       重叠冻结按「剩余耐久 + 新增」求增量；冻结已结束后再冻结按近似复位速率）；overload 固定 +1000ms。
 *       后移对象 = 调度队列里尚未结算的 enemyAttack 事件；累计量写进 EnemyAttack payload
 *       （delayFrames / delayMs / delayReasons / delayFrozenFrames / delayOverloadFrames）与 this.tlStats。
 *       **基础排期（上次攻击 + 新采样 interval）与 intervalMs / dmgPct / 轻-重受击判定完全不变（伤害不能变）**；
 *       敌人重生 / 转火（_checkEnemyKill）清空冻结状态与未结算后移。
 *     · 攻击落空：落空 hit **不施加 hitlag**（既有）且**不参与敌人判死 / 击杀**（不再调用 _checkEnemyKill）；
 *       其余 Q94 口径不变（仍发 Hit.miss、能量 / 状态 / 效果照常、元素反应不施加、动作时间不变）。
 */

const TL_FRAME_MS = 1000 / 60;

/** 动作 → 取消帧下标（TL_ACTIONS.f 的固定顺序） */
const TL_CANCEL_INDEX = {
  skill: 0, burst: 1, attack: 2, charge: 3, high_plunge: 4, low_plunge: 5, aim: 6,
  dash: 7, jump: 8, swap: 9, walk: 10, wait: 11, delay: 12, special_skill: 13,
};

/* ---- v0.39 / 爱可菲 E：长按即兴烹饪模式（用户实测口径） ----
 * 按住时长 H = 松开帧 R − 动作真实起手帧 S（缓冲等待不计）：
 *   H ≤ 21：原 tap 事件不变；
 *   22 ≤ H ≤ 30：按 H 推迟 CD / hit / particle / cancel / al（≤21 的早期 status 不动）；
 *   H ≥ 31：S+31 进入即兴模式，取消尚未发生的 hit / particle（本变体无攻击能力），
 *           CD 仍 S+53 开始 900f；cancel/al 按 +31（封顶，不随 H 继续增长）。
 * 即兴状态是 core 专用运行时状态（不改 data_timeline.js）：无限持续、无任何数值规则，
 * 唯一结束 = 下一次爱可菲 E 真正被接受起手 S2；换人/队友/受击/死亡不清。
 * 冷/即兴两模式互斥；效果轴 E 行用 modeMeta 呈现为“状态（无战斗效果，非增益）”。
 */
const TL_V039_ESCOFFIER = Object.freeze({
  charKey: '爱可菲',
  coldKey: 'escoffier-skill',
  modeKey: 'escoffier-impromptu',
  delayFromFrames: 22,
  holdEnterFrames: 31,
  cancelAddFrames: 31,
  modeMeta: Object.freeze({
    n: '即兴烹饪模式', kind: 'status', dur: 0, src: 'passive', cat: 'E', multi: false,
    noGain: true, untilRecast: true,
  }),
});

function tlV039IsEscoffier(c) {
  return !!(c && (c.key === TL_V039_ESCOFFIER.charKey || c.name === TL_V039_ESCOFFIER.charKey));
}

/* ---- v0.12 / Q48 / D18：同一帧内的事件阶段（gcsim：先 tick、后动作切换） ----
 * phase=0（tick 类）：hitLaunch / hit / effectAdd / effectRemove / cooldown / cdRecharge / energy /
 *   particleDrop / particleAbsorb / normalReset / hitstunEnd / airLand / enemyAttack —— 都是“到了这一帧就结算”的事件；
 * phase=1（transition 类）：inputDown / inputUp / inputTap / inputSwap / bufferCheck / holdProbe / swapEnd /
 *   actionEnd —— 都是“动作切换 / 按键生效”类事件。
 * 事件队列按 (tMs, phase, seq) 排序，因此动作结束帧（自然结束 / 取消 / 换人 / 打断 / 死亡）上到期的
 * hitmark 与效果一定先结算，动作才结束（D18 的根因就是缺少这张顺序）。
 */
const TL_TICK_EVENT_KINDS = new Set([
  'hitLaunch', 'hit', 'effectAdd', 'effectRemove', 'cooldown', 'cdRecharge', 'energy', 'resource',
  'specialResTick',
  // v0.26 / P3：菈乌玛草露生成 tick（月辉窗口内每 146f +1）/ 丝柯克 hold E +18f 虚空裂隙吸收
  'laumaDewTick', 'skirkRiftAbsorb',
  // v0.26 / P1-6 瓦雷莎：夜魂点数内部账本事件（E +20@+5 / Q +40@+3 / 火 passion 下落清点@+2；timedOnly 不建资源条）
  'varesaPts',
  // v0.37 / 流浪者：风姿点每6f−1（内部资源账本；归零走真实退出/唯一CD）
  'wandererPoints',
  // v0.30 / E 重按：基尼奇夜魂点数内部账本（E 进入@+9 清 0、+1/30f、Loop Shot 起手 +3、放炮@+36 清 0；timedOnly 之上）
  'kinichPts',
  // v0.22：夜魂值逐点 tick / 桑多涅解码功率 tick（世界级，同属“到帧结算”的 tick 类）
  'nsTick', 'sandroneTick',
  // v0.23 / Q92：元素反应附着到期 / 效果元素附着周期 tick（世界级，同属“到帧结算”的 tick 类）
  // v0.25 / D20：rxAbsorbCheck = TL_ELEM_APP 动态吸收元素条目的吸收检查（读敌人附着、首次命中后固定）
  'rxExpire', 'rxElemApp', 'rxAbsorbCheck',
  // v0.29 / 菲谢尔 recast：Oz tick 重锚（recast +2f；与 rxElemApp 同 phase=0，按 seq 排在旧基 tick 之后）
  'recastTickReset',
  // v0.30：达达利亚近战 30s 自然到期（eCast+1800f；gcsim 探针 b_c0_t1800：该帧先于同帧 E 输入执行自然退出→E 被拒；
  // 引擎 melee 状态 endFrame=eCast+1801（effect 偏移 0 施加 +1），故用 phase=0 的世界级到期事件在 eCast+1800 结算）。
  'tartaMeleeExpire',
  'particleDrop', 'particleAbsorb', 'normalReset', 'hitstunEnd', 'airLand', 'plungeRecogLand', 'enemyAttack',
  // v0.27 / P3：HP 规则结算（治疗 / 加血 / 扣血 / 生命之契）；tick 类、与 effectAdd/hit 同 phase=0。
  // 同帧顺序按排期 seq：动作触发的 hpMech 在 _onActionStart 里先于 hit/effect 排期（阿蕾奇诺 +12f 吸收 → masque）。
  'hpMech',
]);
function tlCoreEventPhase(kind) { return TL_TICK_EVENT_KINDS.has(String(kind || '')) ? 0 : 1; }

/** 粒子元素下标（TL_ELEMENTS：physical/hydro/pyro/cryo/electro/anemo/geo/dendro）
 *  → 编辑器元素号（data_avatars.js ELEMENTS：0未定 1冰 2火 3水 4雷 5风 6岩 7草） */
const TL_PARTICLE_ELEMENT = [0, 3, 2, 1, 4, 5, 6, 7];

/** 编辑器元素号（1冰 2火 3水 4雷 5风 6岩 7草）→ TL_ELEMENTS 下标（1水 2火 3冰 4雷 5风 6岩 7草）。
 *  两套编号并不相同：水/冰互换（编辑器 1=冰/3=水 vs TL 1=水/3=冰），其余 2/4/5/6/7 相同。
 *  TL_PARTICLE_ELEMENT 是「TL 下标 → 编辑器号」；本表是它的逆（数值恰相同、方向相反，但不要当成同一套编号）。
 *  用于：规则表 particle 的缺省元素（c.el 编辑器号 → ParticleDrop/ParticleAbsorb 的 TL 下标）。 */
const TL_EDITOR_TO_TL_ELEMENT = [0, 3, 2, 1, 4, 5, 6, 7];

const TL_STAMINA_MAX = 240;
const TL_STAMINA_REGEN_PER_SEC = 25;
/**
 * v0.44：用户指定的宏输入简化模型（不是对 BGI 0.67.0 注入源码的逐行复述）。
 * 所有键鼠原始 Down/Up 进入同一 FIFO，实际发射时刻至少相隔 25ms；任意两次 tap 的 Down 起发至少相隔 50ms。
 * 新指令到达时先结算「发射时刻 <= 到达时刻」的旧原始事件，再数仍在排队的原始事件：
 *  - 非松开指令：pending >= 3 → 整条指令拒绝；pending <= 2 → 接受（tap 的 Down+Up 原子一起接受）。
 *  - 松开指令：放宽至 pending >= 5 才拒绝（仍有限；不另设“已按下永不拒绝”）。
 * 到达、发射均用 BGI 发出时刻的毫秒时钟；原始事件实际发射后再 +2 帧被游戏接受。
 */
const TL_INPUT_QUEUE_POLICY = Object.freeze({
  rawEventSpacingMs: 25,
  tapSpacingMs: 50,
  nonReleasePendingLimit: 3,
  releasePendingLimit: 5,
  // 仅限制返回给调用方/诊断的审计样例；计数始终累计全部事件，不改变发射与容量判定。
  admissionSampleLimit: 4096,
  rawEventSampleLimit: 8192,
  dropSampleLimit: 64,
});
const TL_HITSTUN_LIGHT_FRAMES = 60;    // 1s
const TL_HITSTUN_HEAVY_FRAMES = 180;   // 3s
const TL_SWAP_LOCK_FRAMES = 60;        // 换人完成后 1s
const TL_NORMAL_RESET_FRAMES = 60;     // 普攻连段超时（R-A1）
// Q46/R-I6：通用重击的长按经验阈值 0.2s（Q7：没有更精确数据时按 0.2s）。
// 预输入放行时用它判定“最后一次按左键”最终是普攻还是重击（按住时长以“按下帧 → 松开帧”计，
// 预输入窗口不重置按住计时；仍按住时按“放行时刻 − 按下帧”计）。
const TL_CHARGE_HOLD_FRAMES = 12;
const TL_PARTICLE_ABSORB_FRAMES = 10;  // 粒子吸收 +10 帧（R-A7）
/**
 * v0.34 / 莉奈娅（gcsim linnea skill.go / attack.go / burst.go / linnea.go，见
 * ../gcsim-extract/data/special_mechanics/linnea_v43.json）：
 * 隐藏态、召唤物周期、CD/能量/状态全部由引擎隔离规则驱动（数据只提供三阶段动作帧表 lumiStage 与 burst 的 cd/en）。
 * 这里只放源码常量；动作帧表/状态索引/ability 名一律运行时按标签或名字解析，不写死索引。
 *  - 普攻键在 recast 窗口内 = 源码 Attack() 的 `return c.skillRecast()`：不出现普通 N1，不推进 NormalCounter。
 *  - fresh E 与 recast#1~3 每次起手都重置 48f 停手计时；停手到期 → super；recast#4 起手即 ultimate（al124/cq70）。
 *  - CD（v0.35 返工）：普通 E 起手即锚定并运行（ready=起手+1080+13）；图标被特殊 E 占用期间不登记 eCdScreen。
 *    reveal/首读 = 停手 timeout（最后动作+48）或 ultimate 起手+30；事件 frames=ready−reveal（动态，单按1045/最快1011）。
 *  - 露米命中/粒子均为世界级任务（QueueCharTask / Tasks.Add），不挂在某个动作上。
 */
const TL_LINNEA = {
  key: 'linnea',
  recastKey: 'linnea-skill-recast',
  standardKey: 'linnea-standard-power',
  superKey: 'linnea-super-power',
  recastDur: 48,
  powerDur: 1500,
  recastChain: 48,
  ultimateAt: 4,
  millionAt: 31,
  standardStart: 48,
  standardInterval: 120,
  secondHit: 21,
  superFirst: 122,
  superInterval: [62, 122, 90],   // skillSuperInterval[skillHitNum]（advance 之后的序号）
  superSeq: [0, 0, 1],            // 0=Pound-Pound，1=Heavy Overdrive（仅月笼 nearby 且序号 2）
  superHeavyIndex: 2,
  // v0.35 / B 返工（V4 用户确认口径，仅动作轴运行时）：gcsim 记莉奈娅 E CD=1080f 是缺陷；真实规则从最初普通 E
  // 起手锚定，普通 E 起手后冷却已运行，但被特殊 E 图标占用不可 OCR；图标恢复后才进入屏显历史并 reveal。
  // 未满4次特殊E停手：T=timeout帧−首个普通E起手（timeout=最后动作起手+48），R=timeout+30；remaining=base−T+13；
  //   newReady=R+remaining；屏显/CooldownStart 在 R，frames=remaining（按实际停手位置动态递减，不按次数写死）。
  // 满4次 ultimate：R=Ultimate起手+30，ready 用起手 provisional=首起手+base+13，frames=ready−R（等效 T=R−首起手）。
  // 双风等既有缩减只对 raw1080 base 应用一次（_onCooldown 对预计算值不再二次缩减）；base 存 st.cdBaseFrames。
  // data_action_timing.js（角色动作时序参考）保持原始 1080/18s，数据侧不做任何修正或注释；Q 等其它 CD 不动。
  cdRawFrames: 1080,
  cdCancelAfterNormal: 13,
  cdDelay: 30,
  particleIcd: 540,
  particleDelay: 100,
  particleCount: 3,
  geoElement: 6,                  // TL_ELEMENTS 下标（6=geo）；粒子元素走同一 TL 下标
  abilities: {
    pound1: 'Lumi Pound-Pound Pummeler 1',
    pound2: 'Lumi Pound-Pound Pummeler 2',
    million: 'Lumi Million Ton Crush',
    heavy: 'Lumi Heavy Overdrive Hammer',
  },
};
const TL_PROJECTILE_FLIGHT_FRAMES = 10; // R-A6 兜底飞行帧（数据里 damage-snapshot 优先）
const TL_ENEMY_FIRST_ATTACK_MS = 1000;
const TL_ENEMY_DEATH_TRUNCATE_FRAMES = 120;
const TL_ENEMY_DROP_RATE_MAX = 500;    // 敌人掉落微粒倍率上限（%，契约 §5：0–500，默认 100）
// v0.26 / P2：q-ready 截图快照缓存最多保留的帧数（每帧 = 一帧 4 人 qReadyDetail 结果；
// 主循环只读当轮 roundStart 的快照，保留最近 16 帧足够覆盖 execQ 的多轮重试，且内存有界）。
const TL_QREADY_SNAP_MAX_FRAMES = 16;

/* ---- v0.24 / Q98：冻结 / 超载后移下一次敌人攻击（§5.8.1 / §5.12 R-E13） ----
 * 只有 freeze（OnFrozen）与 overload（OnOverload）改变敌人侧攻击时间；其他反应 / hitlag / 受击 / 换人一律不改。
 * 冻结时长按 gcsim 冻结附着衰减模型（pkg/reactable/freeze.go:112-120 的 triggerFreeze +
 * pkg/reactable/reactable.go:52-55,450-466 的衰减）：
 *   d0 = 2 × min(冰附着 units, 水附着 units) × 25（1U = 25 耐久；FreezeResist 按 gcsim 默认 0，不建模敌人抗性）
 *   每帧消耗 = frzDecayCap + frzDelta × 已过帧数（frzDecayCap = 10/60 耐久/帧、frzDelta = 2.5/3600）
 *   n 帧累计消耗 = cap×n + frzDelta×n(n+1)/2 ⇔ d_f(s) = d0 − 10s − 1.25s²（s = n/60 秒）
 *   → 令消耗 = d0 解二次方程并 ceil 即冻结时长：1U+1U = 209 帧、0.5U+0.5U = 120、2U+2U = 348。
 * 重叠冻结：以「当前剩余耐久 + 新增 2×min×25」继续同一衰减模型求剩余时长，**增量 = 新总帧数 − 旧总帧数**；
 * 冻结已结束后再冻结按近似复位（衰减速率从 cap 重新开始；文档 Q98 允许的近似）。
 * 超载：固定后移 1000ms（60 帧，帧→ms 精确整除）。
 * 后移只改「何时打」，不改「打多疼」：该次 EnemyAttack 的 intervalMs / dmgPct / 轻-重受击判定仍按原采样 interval。
 */
const TL_ENEMY_FREEZE_UNIT_DURABILITY = 25;       // 1U 附着 = 25 耐久（gcsim durability）
const TL_ENEMY_FREEZE_DECAY_CAP = 10 / 60;        // 冻结耐久初速（耐久/帧 = 10/s）
const TL_ENEMY_FREEZE_DECAY_DELTA = 2.5 / 3600;   // 每帧再加速（耐久/帧² = 1.25/s²）
const TL_ENEMY_OVERLOAD_DELAY_MS = 1000;          // 超载固定后移 1000ms
const TL_ENEMY_OVERLOAD_DELAY_FRAMES = 60;        // = 1000ms（1s × 60fps 精确整除）
const TL_ENEMY_FREEZE_ICE_ELE = 3;                // TL_ELEMENTS：3 = 冰
const TL_ENEMY_FREEZE_HYDRO_ELE = 1;              // TL_ELEMENTS：1 = 水

/**
 * v0.24 / Q98：冻结附着耐久 d0 = 2 × min(冰 units, 水 units) × 25（FreezeResist = 0）。
 * units 为 TL_RX 的粗档 0.5/1/2/4；任一缺失按 0 处理（返回 0）。
 */
function tlCoreFreezeDurability(iceUnits, hydroUnits) {
  const ice = Math.max(0, Number(iceUnits) || 0);
  const hydro = Math.max(0, Number(hydroUnits) || 0);
  const u = Math.min(ice, hydro);
  return u > 0 ? 2 * u * TL_ENEMY_FREEZE_UNIT_DURABILITY : 0;
}

/**
 * v0.24 / Q98：从「冻结开始后已过 elapsedFrames 帧、剩余耐久 durability」出发，求还要多少帧才耗尽（ceil）。
 * elapsedFrames = 0 即从冻结开始求解；公式见上方注释（解 A·t² + B·t − d = 0）。
 * @returns {number} 非负整数帧数（durability <= 0 → 0）
 */
function tlCoreFreezeRemainingFrames(durability, elapsedFrames) {
  const d = Math.max(0, Number(durability) || 0);
  if (!(d > 0)) return 0;
  const e = Math.max(0, Math.round(Number(elapsedFrames) || 0));
  const A = TL_ENEMY_FREEZE_DECAY_DELTA / 2;
  const B = TL_ENEMY_FREEZE_DECAY_CAP + TL_ENEMY_FREEZE_DECAY_DELTA * (e + 0.5);
  const t = (-B + Math.sqrt(B * B + 4 * A * d)) / (2 * A);
  return Math.max(0, Math.ceil(t - 1e-9));
}

/* ---- 腾空 / 落地 / 滑翔（历史设计文档 §5.1.4 R-A2–A5 / R-A10）----
 * gcsim 没有落地时间模型（airborne.md §0），下面这些“凑数值”是计划定下的编辑侧规则：
 *  - R-A2 帧表暴露 to_low/high_plunge 的动作：落地 = 动画时长（窗口从最早可下落帧到动作结束）；同时有 low/high 优先 high。
 *  - R-A3 SetAirborne（数据 air=1）：按 X（BGI Drop）后 30 帧落地；否则“最后的 plunge 窗口结束”后 6 帧落地。
 *  - R-A4 未增强普通跳跃（数据 air≠1）：动画结束（60 帧）即落地，不能触发下落攻击（数据里 jump 的 to_plunge 帧不当作腾空）。
 *  - R-A5 可下落窗口内按跳跃 → 滑翔：剩余窗口 ×5，窗口结束后 30 帧落地；滑翔中按 X → 剩余窗口 ÷5，窗口结束后 6 帧落地。
 *  - R-A10 滑翔体力 10/s；R-A9 持续冲刺体力 25/s（R-A11 上限 240 / 回复 25/s 不变）。
 */
const TL_AIR_LAND_GRACE_FRAMES = 6;      // R-A3/R-A5：下落窗口结束后 6 帧落地
const TL_AIR_DROP_LAND_FRAMES = 30;      // R-A3：SetAirborne 按 X 后 30 帧落地
const TL_GLIDE_WINDOW_MULT = 5;         // R-A5：滑翔后剩余下落窗口 ×5
const TL_GLIDE_LAND_GRACE_FRAMES = 30;  // R-A5：滑翔窗口结束后 30 帧才落地
const TL_GLIDE_DROP_DIV = 5;            // R-A5：滑翔中按 X 剩余窗口 ÷5
const TL_GLIDE_STAMINA_PER_SEC = 10;    // R-A10：滑翔体力消耗 10/s（凑数值）
// v0.25 / Q102：持续腾空（夜魂加持 → 下落）常量
const TL_AIR_NS_FALL_FRAMES_FALLBACK = 37;   // NS 结束后下落总帧数兜底（优先取退出型 E 变体 f[to_swap]：恰斯卡 37 / 伊法 42）
const TL_AIR_NS_PLUNGE_FRAMES_FALLBACK = 26; // NS 结束后的 plunge-available 窗口兜底（数据 TL_STATUSES dur=26，源码 exitNightsoul AddStatus(...,26)）
const TL_SPRINT_STAMINA_PER_SEC = 25;   // R-A9：持续冲刺体力消耗 25/s（凑数值）
const TL_SPRINT_CHAIN_FRAMES = 30;      // R-A9：短时间内（0.5s）连续 2 次瞬时冲刺 → 不进入持续冲刺
/* ---- v0.37 / 闲云 Q 团队仙力助推 × 下落占位（用户 2026-12-20 授权 A+B）----
 * 真实来源（不是 E，也不属于 R-A4）：
 *   · xianyun/burst.go:21,24,88-94：Q「暮集竹星」起手 + burstHitmark(75) 时，给全队 Char
 *     AddStatus(xianyun-airborne-buff, 16*60=960, false)，并置 adeptalAssistStacks=8。
 *   · template/character/stam.go:116-146：仅 Jump 起手时该 buff 仍激活，才走 AirborneXianyun：
 *     low/high 最早 = 4/8（单手剑、长柄 = 5/9），动作长度 60；普通无 buff 跳仍为 R-A4，永不开窗。
 *   · xianyun/burst.go:107-170：OnApplyAttack 对有效的 low/high plunge 攻击事件扣 1 层（3 帧损失 ICD）；
 *     归零时 DeleteStatus 全队。不是输入/起手即扣，取消在有效攻击事件之前不扣。本引擎以 Hit 事件为对应点。
 * A 严格真实：本机 gcsim 对 55 名有真实 plunge 的角色中，有 46 名泛用 Jump + 双侧 AirborneXianyun handler、
 *   3 名自定义 Jump 委托泛用且有双侧 handler（迪希雅/玛薇卡/希诺宁）；魈走自己的 XY/XYX 帧表，
 *   不套泛用 4/5、8/9，先保持旧行为。其余 5 名单侧特殊行只在 B 的游戏机制外推下使用。
 * B 游戏机制外推（用户明确授权，不是 gcsim 实测）：仅当本增强 Jump token 生效、且该侧没有真实 variant 时，
 *   才按侧取独立数据层 TL_PLACEHOLDER.plunge；不动真实表、参考表或旧 E 暂缓。
 */
const TL_XIANYUN_ASSIST_STATUS = 'xianyun-airborne-buff';
const TL_XIANYUN_ASSIST_STACKS = 8;
const TL_XIANYUN_ASSIST_LOSS_ICD = 3;
const TL_XIANYUN_JUMP_KIND = 'xianyun-jump';
const TL_XIANYUN_JUMP_LENGTH = 60;
const TL_XIANYUN_JUMP_FRAMES_FAST = Object.freeze({ low: 4, high: 8 });   // 大剑 / 弓 / 法器
const TL_XIANYUN_JUMP_FRAMES_SLOW = Object.freeze({ low: 5, high: 9 });   // 单手剑 / 长柄

/* ---- P3 v1 / 施工规格 §2.1 / §2.4：特殊资源（TL_RES）与源码规则 ----
 * TL_RES 由数据代理在 data_timeline.js 生成（names + chars = 编辑器角色名 → [[resIdx,max,init],…]）。
 * 引擎在运行时按需读取（data_timeline.js 在打包顺序里排在 timeline_core.js 之后，但只在使用时才读）；
 * 没有 TL_RES / 角色不在其中的角色完全等价于旧行为（res = {}，不产生任何 ResourceChange）。
 * 资源下标固定：0=fighting_spirit 1=serpents_subtlety 2=nightsoul（规格 §1.1）。
 */
function tlCoreResDict() {
  return (typeof TL_RES !== 'undefined' && TL_RES && typeof TL_RES === 'object') ? TL_RES : null;
}

/** 源码规则集中表（规格 §2.4）：只按角色名精确匹配；以后删除/扩展只改这一处。 */
const TL_SPECIAL_RESOURCE_RULES = {
  // 玛薇卡：gcsim/internal/characters/mavuika/{burst.go:111-143, cons.go:27-32}、energy.md §4.3
  '玛薇卡': {
    fsRes: 'fighting_spirit',
    fsMax: 200,                              // burst.go:20 maxFightingSpirit（Q 释放后清零，上限恒 200）
    nightsoulRes: 'nightsoul',
    nightsoulToFs: true,                     // OnNightsoulConsume：每实际消耗 1 点夜魂 → +1 战斗意志
    naFsGain: 1.5,                           // OnEnemyDamage（普攻命中）→ +1.5
    naFsIcdFrames: 6,                        // 0.1 * 60 = 6 帧（AddStatus 激活时长，含施加帧 → F..F+6 激活，下一跳 F+7；见 _ruleMavuikaOnAttackHit）
    fsC1GainMul: 1.25,                       // C1：获取效率 ×1.25（c1FightingSpiritEff）
  },
  // 兹白（P3 Wave2）：时隙浮光 radiance。所有常量集中在这里，注释给 gcsim 源码行号（D:\JsonAutoFightReserch\gcsim-main）。
  //   zibai.go:11-17 char.radiance 为 float64 零值（NewChar/Init 无初始赋值）→ 初始 0；
  //   zibai.go:73-82 ActionReady：模式内 E 需要 radiance ≥70（否则 InsufficientStamina，E 完全放不出）；
  //   skill.go:26 skillKey='zibai-skill'；skill.go:29 maxRadiance=100；
  //   skill.go:91 普通 E AddStatus(skillKey, 15*60+18=918 帧)；skill.go:99-103 18 帧时启动 ticker 与 A1/C1；
  //   skill.go:200-213 ticker：模式激活时每 6 帧 +1，模式/实例失效即停；
  //   skill.go:215-226 普攻命中 +5、0.5s=30 帧 ICD（radianceCB 只挂在模式内 skillAttack 的 hitmark 上）；
  //   skill.go:228-242 月结晶反应 +35、4s=240 帧 ICD（依赖元素反应子系统，本模拟未建模，仅诊断）；
  //   cons.go:22-69 C1：进入模式立即 +100（addRadiance(100)），模式内特殊 E 次数上限 4→5（c1MaxSkillsPerSkill）；
  //   cons.go:161-214 C6：所有获取 ×1.5（c6RadianceEff）、特殊 E 消耗全部而非 70（c6ConsumeRadiance）；
  //   skill.go:168-173 特殊 E 每次 skillsUsed+1，达到上限后 DeleteStatus(skillKey)（模式立即结束）。
  //   中文名「时隙浮光」来自 genshin-db talents/zibai.json 文案；数据段（gen_timeline_data.mjs）负责 TL_RES 的 max/init。
  '兹白': {
    kind: 'zibai',
    radianceRes: 'radiance',
    radianceMax: 100,                        // skill.go:29 maxRadiance
    modeStatusKey: 'zibai-skill',            // skill.go:26 skillKey
    modeDurationFrames: 918,                 // skill.go:91 15*60+18（数据 ef dur，仅注释/校验用）
    tickFrames: 6,                           // skill.go:211 Tasks.Add(..., 6)
    tickGain: 1,                             // skill.go:210 addRadiance(1)
    naGain: 5,                               // skill.go:225 addRadiance(5)
    naIcdFrames: 30,                         // skill.go:224 0.5*60
    strideCost: 70,                          // zibai.go:76 / cons.go:207 consumeRadiance(70)
    strideNoEcd: true,                       // skill.go:136-181 skillSkill() 无 SetCD；zibai.go:73-82 ActionReady 绕过 CD
    c1ModeEnterGain: 100,                    // cons.go:67 addRadiance(100)
    maxStrideUsesBase: 4,                    // cons.go:56-61 C0 4 次
    maxStrideUsesC1: 5,                      // cons.go:60 C1+ 5 次
    c6GainMul: 1.5,                          // cons.go:198-203 c6RadianceEff
    c6ConsumeAll: true,                      // cons.go:205-214 c6ConsumeRadiance（上限 100 时实际等于消耗全部）
    lcrGainUnmodeled: 35,                    // skill.go:240 addRadiance(35)（未建模）
    lcrIcdFramesUnmodeled: 240,              // skill.go:239 4*60（未建模）
  },
  // 菈乌玛（v0.26 / P3）：草露 verdant_dew —— **玩家级**资源（上限 3、默认 0）。源码（D:\JsonAutoFightReserch\gcsim-main）：
  //   pkg/core/player/verdantdew.go:10-13（MaxVerdantDew=3、verdantDewEndFrame=149、maxPartialDew=146）；
  //   :16-21 verdantDewTick：dew>=3 或 expiry < F → return（满/停窗时不累计 partial）；
  //   :23-33 verdantDewGen：partial++，满 146 → +1 草露并清零 partial；
  //   :35-38 OnLunarBloom：expiry = F+149（下一帧写入；窗口 f∈(F, F+149] 计 149 个 tick）；
  //   :56-58 Dew()=verdantDew+moonridgeDew；:60-88 ConsumeDew 先扣草露再扣月露；
  //   lauma/skill.go:109-112 长按 E 起手 `Dew() <= 0` → 直接 error（硬门槛 Dew>=1；**Q 不看草露**，burst.go:45-70）；
  //   lauma/skill.go:144-160：起手 +29f `dewCount=min(Dew(),3)` → `ConsumeDew(dewCount)` + `addMoonSong(dewCount)`；
  //   lauma 被动 3（genshin-db talents/lauma.json）：菈乌玛在队时队伍触发绽放 → 转为月绽放（引擎 bloom→OnLunarBloom 别名
  //   在菈乌玛在队时即成立）。
  //   数据段：TL_RES 菈乌玛 [[5,3,0]]（草露 max3 / init0）；hold E 的数据 sr `[5,0,29,3]` 回放消耗（探针满值样本；
  //   max=3 下 clamp 后等价 min(Dew,3)=全部）；获取不由数据回放（数据无 gain 行），由本规则驱动。
  //   未建模：月露 moonridge_dew（哥伦比娅 A4，数据缺失）与哥伦比娅重击 LB 变体；月咏/苍色祷歌（只影响伤害/层数）。
  '菈乌玛': {
    kind: 'lauma',
    dewRes: 'verdant_dew',
    dewMax: 3,                               // verdantdew.go:10 MaxVerdantDew
    windowFrames: 149,                       // verdantdew.go:11 verdantDewEndFrame
    tickFrames: 146,                         // verdantdew.go:12 maxPartialDew
    holdGateMin: 1,                          // lauma/skill.go:109-112 Dew()<=0 → error
    holdConsumeFrame: 29,                    // lauma/skill.go:144-160（数据 sr 已表达，仅注释/测试用）
  },
  // 丝柯克（v0.26 / P3）：A1 虚空裂隙（void rifts）。源码（D:\JsonAutoFightReserch\gcsim-main\internal\characters\skirk）：
  //   asc.go:12-19 a1Dur=1054 / a1IcdKey / a1SSPauseKey；
  //   asc.go:26-47 a1Init：订阅 OnFrozen / OnSuperconduct / OnStellarConduct / OnSwirlCryo / OnStellarSwirl /
  //     OnCrystallizeCryo（敌方目标），150f(2.5s) ICD → createVoidRift；
  //   asc.go:56-65 absorbVoidRifts：只计未过期（src+1054>=F）的裂隙，随后清空队列；
  //   asc.go:67-78 onVoidAbsorb：每个裂隙 +8 蛇之狡谋、每裂隙 2 层停扣（0.3s）；
  //   asc.go:80-95 停扣：每 0.15s(9f) 减 1 层、上限 6 层；a1SSPauseKey 激活期间 skill.go:93-106 的 1.4/12f SS drain 跳过；
  //   asc.go:97-109 createVoidRift：hold E 动画（skirk-hold-e-anim）或特殊 Q 动画（skirk-burst-extinction-anim）中
  //     创建 → 立即吸收 1 个（不入队）；否则入队（RingQueue(3).PushOverwrite = 满 3 覆盖最旧）；
  //   skill.go:112-123 skillHold：+18f（skillHoldGainSS）时 +45 SS 并 absorbVoidRifts()；动画期间 AddStatus(hand E anim)；
  //   burst.go:129-145 BurstExtinction（七相中 Q，数据 al=41、ef 含 56+57）：起手 absorbVoidRifts()（burstVoids 仅伤害，不建模），
  //     动画 41f 内吸收新建裂隙；charge.go:85-112 ChargeAttackSkill（七相/技能态重击，数据 sc=[[59]]、hm 3 段
  //     "Charge (Skill) 0/1/2"）每段命中回调 absorbVoidRifts()；
  //   skirk.go:132-143 / burst.go:45-50 Q 门槛：七相中（BurstExtinction）不看 SS；普通 Q（BurstRuin）需 SS>=50 且七相禁用
  //     （数据 pr [[2,1,50],[1,59],[3,1,7]] 已表达）——本规则只补齐 A1 资源，不改 Q 门槛；
  //   数据段：TL_RES 丝柯克 [[1,100,100]]；sr 回放；`skirk-hold-e-anim`(58) 只由 hold=2 变体 ef 施加（hold=1 al=18 无该状态）。
  //   未建模：C1/C6 的裂隙额外收益（P4c/命座差分）；A1 吸裂隙的 burstVoids 伤害加成；A4 层数增伤；
  //     OnStellarConduct/OnStellarSwirl 独立星反应事件（本引擎无星反应，仅在超导/冰扩散/冰结晶时按 cryo 反应触发）。
  '丝柯克': {
    kind: 'skirk',
    ssRes: 'serpents_subtlety',
    sevenPhaseKey: 'seven-phase-flash',      // 七相一闪：被移除（自然结束/被删）→ 蛇之狡谋清零（既有规则）
    // v0.36 / 用户问题4（只读审计 + 同源 CD hygiene）：gcsim skirk/skill.go:78-89 exitSkillState
    // 是 E 冷却的唯一权威来源：自然 +754f 到期 / SS 扣到 0 / OnCharacterSwap 退出时才 SetCD(480)。
    skillCdFrames: 480,                       // skill.go:87 SetCD(ActionSkill, 8*60)：仅权威退出时起算
    riftMax: 3,                              // asc.go:27 NewRingQueue[int](3)
    riftDurFrames: 1054,                     // asc.go:13 a1Dur
    riftIcdFrames: 150,                      // asc.go:38 AddStatus(a1IcdKey, 2.5*60, true)
    riftSsGain: 8,                           // asc.go:72 float64(count)*8.0
    pauseTickFrames: 9,                      // asc.go:83/94 0.15*60
    pauseStacksPerRift: 2,                   // asc.go:85 count*2
    pauseMaxStacks: 6,                       // asc.go:85 min(..., 6)
    holdAbsorbFrame: 18,                     // skill.go:28 skillHoldGainSS / :116-120 QueueCharTask
    holdAnimKey: 'skirk-hold-e-anim',        // skill.go:29
    burstAnimKey: 'skirk-burst-extinction-anim', // burst.go:25
    chargeSkillAbilityPrefix: 'Charge (Skill)', // charge.go:99 fmt.Sprintf("Charge (Skill) %v", i)
  },
};

/** 取某角色的源码规则（没有则 null）；rule 表按角色名精确匹配（规格 §2.4）。 */
function tlCoreSpecialResourceRule(c) {
  if (!c) return null;
  if (Object.prototype.hasOwnProperty.call(TL_SPECIAL_RESOURCE_RULES, c.name)) return TL_SPECIAL_RESOURCE_RULES[c.name];
  if (Object.prototype.hasOwnProperty.call(TL_SPECIAL_RESOURCE_RULES, c.key)) return TL_SPECIAL_RESOURCE_RULES[c.key];
  return null;
}

/* ---- v0.26 / P4c：命座机制白名单（CD 重置；数据 TL_CONS_MECH 门控 + 源码逐角色核实） ----
 * 数据来源：data_timeline.js 的 TL_CONS_MECH（gen 的 CONS_MECH_RULES 白名单生成；每条必须能在
 * constellations.json 的 source_mechanics 找到证据才写出，且要过 check 的源数据对账）。引擎只在 c.cons >= lv 时启用。
 *   - resetEOnBurst（万叶 C1「千山红遍」）：Q 起手同步 ResetActionCooldown(ActionSkill) → 重置 E CD；
 *     源码 kazuha/burst.go:105-108（Burst() 同步调用，位于 Q 开始帧；E 的 -10% 已由 cooldowns 差分覆盖 360→324 / 540→486）。
 *   - ningguangScreenReset（凝光 C2「璇玑合璧」）：璇玑屏 OnDestruct 时重置 E CD，6s ICD（c2reset <= F-360）；
 *     源码 ningguang/screen.go:27-37（OnDestruct）、skill.go:61-66（先 SetCD(720) 再 Constructs.New(refresh) 替换旧屏 →
 *     旧屏 OnDestruct → 新 E 的 CD 被清）、burst.go:57-66（Q 起手 Constructs.Destroy(lastScreen) → 碎屏重置）、
 *     construct/handler.go:28-70（refresh 替换旧构造）、:99-127（1800 帧到期）。
 *     本引擎不建 construct 实体：屏幕存活 = 最近一次 E 起手后 1800 帧内且未被 Q 摧毁。自然到期重置在源码里不可达——
 *     当前屏的到期帧 = E+1800，而 E CD 只有 720 帧，到期时 E 必然已就绪 → `Cooldown(Skill) > 0` 不成立；
 *     因此 liveness 只用于判断 Q 是否真的碎屏（`Constructs.Destroy` 返回 false 时不触发 OnDestruct）。
 */
function tlCoreConsMechList(c) {
  if (!c) return [];
  const tbl = (typeof TL_CONS_MECH !== 'undefined' && TL_CONS_MECH) ? TL_CONS_MECH : null;
  if (!tbl || typeof tbl !== 'object') return [];
  const raw = Object.prototype.hasOwnProperty.call(tbl, c.name) ? tbl[c.name]
    : (Object.prototype.hasOwnProperty.call(tbl, c.key) ? tbl[c.key] : null);
  if (!Array.isArray(raw)) return [];
  const cons = Number(c.cons) | 0;
  if (cons <= 0) return [];
  return raw.filter((m) => m && (Number(m.lv) | 0) <= cons);
}

/* ---- v0.30：达达利亚「近战退出 E」动态 CD 公式（tartaglia/skill.go:194-228 onExitMeleeStance） ----
 * 源码：
 *   timeInMeleeStance := c.Core.F - c.eCast        // eCast = 进入近战那次 E 的起手帧（skill.go:109）
 *   switch { <2*60 → 7*60; [2*60,4*60) → 8*60; [4*60,5*60) → 9*60;
 *            [5*60,8*60) → 5*60+t; [8*60,30*60) → 6*60+t; ≥30*60 → 45*60 }
 *   if c.Base.Cons >= 1 { skillCD = int(float64(skillCD) * 0.8) }   // C1..C6 同（cons>=1）
 * 本函数只算时长：C6 的 mlBurstUsed → ResetActionCooldown 由调用方处理（不设 CD，故 ×0.8 无影响）。
 * 引擎帧 = gcsim 帧（1/60s），t 为整数帧；Math.floor(cd*0.8) 与 Go int(float64(cd)*0.8) 同为 IEEE double 截断。
 * 边界精确：t=120→480 / t=240→540 / t=300→600 / t=480→840 / t=1800→2700（`<`/`>=` 与源码一致）。
 */
function tlCoreTartagliaMeleeExitCd(timeInMelee, cons) {
  const t = Math.round(Number(timeInMelee) || 0);
  let cd = 0;
  if (t < 2 * 60) cd = 7 * 60;
  else if (t < 4 * 60) cd = 8 * 60;
  else if (t < 5 * 60) cd = 9 * 60;
  else if (t < 8 * 60) cd = 5 * 60 + t;
  else if (t < 30 * 60) cd = 6 * 60 + t;
  else cd = 45 * 60;
  if ((Number(cons) | 0) >= 1) cd = Math.floor(cd * 0.8);
  return cd;
}

/* v0.30：是否为达达利亚（gk=tartaglia 优先；角色 key/name 兜底，供合成 fixture）。 */
function tlCoreIsTartaglia(c) {
  if (!c) return false;
  if (c.def && c.def.gk === 'tartaglia') return true;
  return String(c.key || '') === '达达利亚' || String(c.name || '') === '达达利亚';
}

/* ---- 状态源码规则（W2 研究产出，已归档的历史施工文档 §4.2；2026-12-11） ----
 * 为什么需要：数据侧 TL_STATUSES 的 dur 只是 gcsim `AddStatus(key, dur)` 写入的“最大持续帧数”或数据观测值，
 * 而 `inf` 只是 gcsim 用 `AddStatus(-1)` 表示“由夜魂值/条件驱动结束”（W2 §1.3）；两者都不能当实际结束条件。
 * 本表按 gcsim 源码规则给出**实际时长**与“提前结束”钩子；只覆盖引擎的排期/移除，**不改**数据 / 生成器 / 复核表。
 * 字段（每条注释带 gcsim 源码 `文件:行号`，快照 D:\JsonAutoFightReserch\gcsim-main）：
 *   - match: RegExp，匹配**完整状态键**（引擎 StatusAdd.key，含数据侧 `<gk>::` 前缀，例如 `luminepyro::travelerpyro-e`）；
 *   - byChar: { 编辑器角色中文名: 子规则 }，match 命中后再按角色名取子规则（角色不在表内 → 不命中）；
 *   - maxFrames: C0 实际最大帧；consMaxFrames: { 命座: 帧 }（取 c.cons 命中的最高级，例如 {1:1440}）；
 *   - maxFramesByHold: { 0/1/2: 帧 }（按数据变体参数串 p 的 hold=1/2 解析，0 = 无参数；p 无 hold 时才回退 rec.holdTier）；
 *   - consMaxFramesByHold: { 命座: { 0/1/2: 帧 } }（命座覆盖优先于 maxFramesByHold，例如希格雯 C1）；
 *   - maxFramesFromNS: true → 用 owner 当前激活的 `*nightsoul-blessing*` 规则的 maxFrames；无激活 NS 时用 fallbackMaxFrames；
 *   - removeOnSwitch: 下场即移除（gcsim `OnCharacterSwap` → `DeleteStatus`，见 W2 §2.0 换人语义）；
 *   - removeOnSkillRecast: 该角色 skill 动作**开始帧**移除（gcsim 重按 E 立即结束，玛拉妮/恰斯卡/伊法/希诺宁）；
 *   - endOnResourceZero: 资源名，资源结算后归零即移除（复用既有 `_onResource` 事件；玛薇卡夜魂值）。
 * 已归「其他」不显示的 7+1 条（kinich-c4-dmgp / nilou-c6-* / masque / yaoyao::2/3/4 / mualani-surfing）
 * **不写规则**：数据 cat 已是「其他」且（除 masque 外）由 offAxis 隐藏，引擎照常施加/移除（W2 §3.3/§4.5 结论）。
 */
const TL_STATUS_RULES = [
  {
    match: /(^|::)nightsoul-blessing$/,
    byChar: {
      // 茜特菈莉：E 后 +18 帧 EnterTimedBlessing(20*60)，计时到 exitNightsoul；E 重按是刷新、换人不移除
      '茜特菈莉': { maxFrames: 1200, removeOnSwitch: false, removeOnSkillRecast: false,
        src: 'citlali/skill.go:57-70、93-99（20*60=1200；换人无 OnCharacterSwap）' },
      // 玛薇卡：v0.26 审计 P1-2 —— 源码 EnterBlessing(points) 是**无限**状态（nightsoul.go:99-101 无 exit timer），
      // 只由点数 ≤0.001 时 exitNightsoul 结束（skill.go:85-110）；旧 960/1440 只是 80/120 点自然耗尽帧、不是计时上限
      // （Q 在 NS 中只 +10、不刷新计时；E 才 +满）。回退规则只保留 endOnResourceZero；数据规则见 TL_STATUS_RULE_DATA。
      '玛薇卡': { endOnResourceZero: 'nightsoul', removeOnSwitch: false,
        src: 'mavuika/skill.go:68-120（扣点/耗尽退出）、cons.go:17-25（C1 上限 120）、burst.go:18/25-30/48-50（Q 免消耗、+10）' },
      // 玛拉妮（v0.26 / P1-3）：EnterBlessing(60) 无计时（数据 dur=0/inf）；NS 只由「点≤1e-5 / E 重按 / 换人」结束。
      // 旧 maxFrames 360 只是「不触发 A1 时 60 点 × 6f」的观测值；A1 两次 +20 后最多 100 点 → ~602f，故去掉硬截止。
      '玛拉妮': { removeOnSwitch: true, removeOnSkillRecast: true, endOnResourceZero: 'nightsoul',
        src: 'mualani/skill.go:49-105（EnterBlessing(60) 无计时、点尽结束、E 重按结束）、mualani.go:121-127（OnCharacterSwap）' },
      // 伊安珊：EnterTimedBlessing(54, 16*60) → 计时上限 960（自然 540，Q 回点可延长）；换人不移除
      '伊安珊': { maxFrames: 960, removeOnSwitch: false,
        src: 'iansan/skill.go:59-64、87-100（16*60=960；无 OnCharacterSwap）' },
      // 瓦雷莎：EnterTimedBlessing(40, 15*60) → 900；计时到 clearNightsoul
      '瓦雷莎': { maxFrames: 900, removeOnSwitch: false,
        src: 'varesa/varesa.go:84-95（15*60=900）' },
      // 恰斯卡：80÷8×6=600；E 重按结束；源码 ActionReady(Swap) 在夜魂值>0 时禁止换人（chasca.go:108-115）→
      // v0.25 / Q102：switchForbidden=true 驱动「持续腾空 + 禁换人」（removeOnSwitch 保留兜底，正常不可达）
      '恰斯卡': { maxFrames: 600, removeOnSwitch: true, removeOnSkillRecast: true, switchForbidden: true,
        src: 'chasca/skill.go:69-129（80÷8×6=600）、chasca.go:108-115（Swap 被禁止）' },
      // 伊法：80÷8×6=600；E 重按结束；源码 ActionReady(Swap) 在夜魂值>0 时禁止换人（ifa.go:85-88）→
      // v0.25 / Q102：switchForbidden=true 驱动「持续腾空 + 禁换人」（removeOnSwitch 保留兜底，正常不可达）
      '伊法': { maxFrames: 600, removeOnSwitch: true, removeOnSkillRecast: true, switchForbidden: true,
        src: 'ifa/skill.go:65-127（80÷8×6=600）、ifa.go:86-87（Swap 被禁止）' },
      // 希诺宁：天赋「夜魂值时间限制 9 秒」→ 540；C1 ≈771-783（W2 取 783）；E 重按结束；换人立即移除
      '希诺宁': { maxFrames: 540, consMaxFrames: { 1: 783 }, removeOnSwitch: true, removeOnSkillRecast: true,
        src: 'xilonen/skill.go:58-87、160-169（9s=540）、xilonen.go:78-85（OnCharacterSwap）、cons.go:41-53（C1 783）' },
      // 基尼奇：E 计时 10s+10f → 610；Q 在 NS 中只把到期延长 +102（由 TL_NS_VALUE_RULES.nsExtendOnAction 处理，
      // 数据 Q 的 NS@0/d574 行是探针上下文值、被规则拦截不按普通 effectAdd 施加）；换人立即移除
      '基尼奇': { maxFrames: 610, removeOnSwitch: true,
        src: 'kinich/skill.go:74-83、195-207（610）、burst.go:34-43（Q 在 NS 中延长 +102）、kinich.go:132-138（OnCharacterSwap）' },
      // 旅行者（火）：天赋「至多持续 12 秒」→ 720；换人不移除
      '旅行者（火）': { maxFrames: 720, removeOnSwitch: false,
        src: 'traveler/common/pyro/skill.go:92-142（12s=720）、253-269（exitNightsoul）' },
    },
  },
  // 流浪者：风姿华歌的 AddStatus(1200) 只是上限，真实寿命由独立 skydwellerPoints=100 每6f−1/Dash−15 驱动；
  // 本规则只给通用「持续腾空 + 禁换人」识别/下落窗口使用。实际点数/退出/CD 由 _ruleWandererOnActionStart 管。
  { match: /^windfavored-state$/, maxFrames: 1200, removeOnSwitch: false, removeOnSkillRecast: false, switchForbidden: true,
    src: 'wanderer/skill.go:29-38,95-128,137-140；wanderer/dash.go:48-62（风姿内禁换人；点数账本独立）' },
  { match: /^wanderer-c1-atkspd$/, maxFrames: 1200, removeOnSwitch: false,
    src: 'wanderer/cons.go:18-32（C1风姿内攻速buff，退出时手动删）' },
  // 埃洛伊：4 层线圈 → AddStatus(rushingIceKey, 600)，全程无 DeleteStatus、换人不移除（只清线圈）
  { match: /^rushingice$/, maxFrames: 600, removeOnSwitch: false,
    src: 'aloy/skill.go:29-30、150-158（AddStatus 600=10s）、193-209（换人只清线圈）' },
  // 希格雯：激愈水球弹跳 5 次后消失 → 首跳 35/66/90 + 4×107（点按/短按/长按 = 463/494/518）；
  // C1 弹跳 8 次 → +(7-4)×107（784/815/839）（sigewinne/skill.go:21-33、64-153；天赋「进行 5 次弹跳后消失」）
  {
    match: /^sigewinne-skill$/,
    maxFramesByHold: { 0: 463, 1: 494, 2: 518 },
    consMaxFramesByHold: { 1: { 0: 784, 1: 815, 2: 839 } },
    removeOnSwitch: false,
    src: 'sigewinne/skill.go:21-33、64-153（首跳 35/66/90+4×107）、sigewinne.go:47、62-64',
  },
  // 旅行者（火）长按 E「灼火之槛」：AddStatus(-1)，随夜魂加持结束一起删除 → 时长 = NS 剩余（上限 720）
  { match: /(^|::)travelerpyro-e$/, maxFramesFromNS: true, fallbackMaxFrames: 720, removeOnSwitch: false,
    src: 'traveler/common/pyro/skill.go:33、100、109-142、253-269（随夜魂加持结束）' },
  // 茜特菈莉「白燧」：夜魂值耗尽 / NS 结束时删除 → 时长 = NS 剩余（12s 上限 1200）
  { match: /^opal-fire-state$/, maxFramesFromNS: true, fallbackMaxFrames: 1200, removeOnSwitch: false,
    src: 'citlali/skill.go:93-99（NS 结束一起删）、107-149（点耗尽删除）' },
  // 赛索斯 T5「热砂炫影」：首次贯影箭命中后改成 5s=300 帧窗口，4 枚命中后删除
  { match: /^sethos-a4$/, maxFrames: 300, removeOnSwitch: false,
    src: 'sethos/asc.go:35-85（5s=300）' },
  // 塔利雅 Q「圣眷护盾」：护盾持续 12s=720；C4 +3s → 900（shield.go 的 Expires=-1 由任务在 +720/+900 删除）
  { match: /^Radiant Psalter \(Shield\)$/, maxFrames: 720, consMaxFrames: { 4: 900 }, removeOnSwitch: false,
    src: 'dahlia/burst.go:71-88、shield.go:13-38（+720 removeShield）、cons.go:45-52（C4 +900）' },
  // 奥黛塔「疾板·苍羽一梦」重按窗口（odette-skill-recast，数据 dur=394）：gcsim odette/skill.go:96 AddStatus(394)、
  // :165 重按 E 时 DeleteStatus(skillRecastKey)（重按起手即删窗口；本次动作 ef 再施加独舞倒影 64）。数据状态规则
  // 未覆盖此键 → 手写兜底（数据规则优先；若未来数据补登则自动让位）。无 OnCharacterSwap → 换人不移除。
  { match: /^odette-skill-recast$/, removeOnSkillRecast: true, removeOnSwitch: false,
    src: 'odette/skill.go:96、164-165（重按 E 起手 DeleteStatus(skillRecastKey)；SetCD(ActionSpecialSkill, 15*60)）' },
];

/* ---------------- v0.26 / P1：E 重按 CD 豁免（audit 发现；gcsim ActionReady 覆写） ----------------
 * 源码依据：
 *  - 菲米尼 freminet/freminet.go:43-48 + skill.go:57-60、207-208：Pers（freminet-pers-time）激活时 ActionSkill 恒 ready
 *    （无视 CD），Skill() 走 detonateSkill（数据 al=55 引爆变体，起手删 Pers）；冷 E 仍按数据 CD 拒绝。
 *  - 杜林 durin/durin.go:55-60 + skill.go:58-63、90-92：durin-essential-transformation 窗口内 E 恒 ready
 *    （数据 al=83 confirmation-of-purity，起手删窗口/黑态并施加 confirmation-of-purity）。
 *  - 奥黛塔 odette/odette.go:67-80 + skill.go:67-70、92-98、164-165：danceDouble && skillRecast 时 E 走
 *    ActionSpecialSkill（数据 al=76）；该动作每角色默认 1 充能（pkg/core/player/character/character.go:81）、重按时
 *    SetCD(ActionSpecialSkill, 15*60=900f) → 900f 内不能再重按（**不是无限次**）。窗口内重按消耗的 special 充能用
 *    c.eRecastSpecialReadyFrame 记录（普通 E 的 900f CD + start_delay 14 仍由数据 cd 驱动；重按变体 cd=[] 不另计 E CD）。
 * 判定 = 触发状态全部激活 + `_pickVariant` 真正选中的变体 al 在该行白名单内（冷 E / hold E 选中的进入型 al 不在白名单 →
 * 不豁免，仍按 CD 拒绝）。数据若定义 `TL_E_RECAST_CD_BYPASS`（数组）则优先于本兜底表。
 * 只改 CD 门槛：Q/E 能量/资源/pr 状态禁用门槛、R-H13 放行前复检、R-I5 预输入与硬直语义全部保持。
 */
// v0.26 基线 3 行（菲米尼/杜林/奥黛塔）为数据缺省时的 core 兜底；v0.27 / P1 新增的 3 行（迪卢克/闲云/蓝砚）只放数据表
// `TL_E_RECAST_CD_BYPASS`（gen 产出）：数据缺省时旧 3 人仍可豁免，新 3 人退回旧行为（不硬编码进 core）。
const TL_E_RECAST_CD_BYPASS_FALLBACK = [
  { chars: ['菲米尼'], statuses: ['freminet-pers-time'], variants: [55],
    src: 'freminet/freminet.go:43-48（Pers 中 E 恒 ready）、skill.go:57-60/207-208（detonate al=55 删 Pers）' },
  { chars: ['杜林'], statuses: ['durin-essential-transformation'], variants: [83],
    src: 'durin/durin.go:55-60（窗口内 E 恒 ready）、skill.go:58-63/90-92（recastWhite al=83 删窗口）' },
  { chars: ['奥黛塔'], statuses: ['odette-dance-double', 'odette-skill-recast'], variants: [76], specialCdFrames: 900,
    src: 'odette/odette.go:67-80（useSpecialSkill）、skill.go:67-70/164-165（al=76；SetCD(ActionSpecialSkill,900)）' },
];
function tlCoreERecastRows() {
  const data = (typeof TL_E_RECAST_CD_BYPASS !== 'undefined' && Array.isArray(TL_E_RECAST_CD_BYPASS)) ? TL_E_RECAST_CD_BYPASS : null;
  return (data && data.length) ? data : TL_E_RECAST_CD_BYPASS_FALLBACK;
}

/* ---------------- v0.29 / 姿态内普攻连段（TL_STANCE_ATTACK；赛诺 cyno-q 5 连 / 克洛琳德 clorinde-night-watch 3 连） ----------------
 * 数据里这些姿态普攻变体的 ni 全为 1，旧 `_pickVariant` 按 ni 选 → 首击取到文件靠前的 Pactsworn 3（al=36）/ Swift Hunt 1（al=17）、
 * 第 2 击起落回物理 Normal。gcsim 用姿态内独立计数器：cyno normalBCounter 0..4（cyno/attack.go:128-186；cyno.go:59-70）、
 * clorinde normalSCounter 0..2（clorinde/attack.go:119-175；clorinde.go:52-60），非普攻动作/换人归 0
 * （pkg/core/player/exec.go:168-170 ResetAllNormalCounter → ResetNormalCounter）。
 * 引擎 `lastAttackStreak`（连续普攻数；非普攻/换人归 0）恰为姿态内攻击序号 → `_pickVariant` 按 streak % seq.length 选段。
 * 数据表由 gen 产出（行为空表；旧 fixture 无该表 → 不启用，零影响）。 */
function tlCoreStanceAttackRows() {
  return (typeof TL_STANCE_ATTACK !== 'undefined' && Array.isArray(TL_STANCE_ATTACK)) ? TL_STANCE_ATTACK : [];
}

/**
 * 杜林「黑白重按互删」（durin/skill.go:90-94 / :127-130）。
 * v0.30：数据/gen 已产出同名表 `TL_ACTION_VARIANT_STATUS_REMOVE`（gen 由源码+数据变体自证生成，2 行），**优先读数据表**；
 * 本表降级为**旧数据/fixture 兜底**（数据无该表或为空数组时使用；两处同内容，缺表不崩溃、行为与 v0.29 一致）。
 * 源码两个重按分支互删对方的状态：
 *   · 白重按 skillRecastWhite（skill，al=83）：`DeleteStatus(skillWindowKey)` + `DeleteStatus(blackKey=denial-of-darkness)` + `AddStatus(whiteKey=confirmation-of-purity)`；
 *     数据 skill al=83 的 ef 只加 confirmation-of-purity → 缺“删 denial-of-darkness”（P0-4 已覆盖删窗口 removeOnSkillRecast）。
 *   · 黑重按 skillRecastBlack（普攻 N1，al=67）：`DeleteStatus(skillWindowKey)` + `DeleteStatus(whiteKey=confirmation-of-purity)` + `AddStatus(blackKey=denial-of-darkness)`；
 *     数据 attack ni=1 al=67 的 ef 只加 denial-of-darkness → 缺“删 confirmation-of-purity”（P0-4 已覆盖 attack 起手删窗口 TL_STATUS_END_ACTION）。
 * 判定：char + action + 选中变体 al（+可选 ni）；在 `_ruleStatusEndOnAction` 之后、effectAdd 之前执行（先删后加，同源码顺序）。
 * 数据表 `TL_ACTION_VARIANT_STATUS_REMOVE`（数组，非空）优先于本兜底表；当前数据 2 行与下面一致（v0.30 数据化）。
 */
const TL_ACTION_VARIANT_STATUS_REMOVE_FALLBACK = [
  { c: '杜林', action: 'skill', variants: [83], statuses: ['denial-of-darkness'],
    src: 'durin/skill.go:91-94（skillRecastWhite：DeleteStatus(window)+DeleteStatus(blackKey)+AddStatus(whiteKey)）' },
  { c: '杜林', action: 'attack', ni: 1, variants: [67], statuses: ['confirmation-of-purity'],
    src: 'durin/skill.go:127-130（skillRecastBlack：DeleteStatus(window)+DeleteStatus(whiteKey)+AddStatus(blackKey)）' },
];
function tlCoreActionVariantStatusRemoveRows() {
  const data = (typeof TL_ACTION_VARIANT_STATUS_REMOVE !== 'undefined' && Array.isArray(TL_ACTION_VARIANT_STATUS_REMOVE))
    ? TL_ACTION_VARIANT_STATUS_REMOVE : null;
  return (data && data.length) ? data : TL_ACTION_VARIANT_STATUS_REMOVE_FALLBACK;
}

/**
 * 取状态源码规则（W2 §4.2 / v0.22 数据消费）：**优先数据表 `TL_STATUS_RULE_DATA`**（v3.4，确定性生成，
 * 每条带 id / match{type:'regex'|'key',value} / byChar / maxFrames…/ category / displayName / src），
 * 缺失时回退手写 `TL_STATUS_RULES`（只作 override / 兜底：例如未来要临时改某条规则、或数据未覆盖的键）。
 * regex 只编译一次（数据是静态 const；引用变化时重建缓存）。
 * @param {string} charKey 引擎角色 key（旅行者隐藏条目是「旅行者（火）」这类带元素后缀的 key）
 * @param {string} charName 编辑器角色中文名（引擎 c.name；旅行者 7 个元素条目的 c.name 都是「旅行者」）
 * @param {string} statusKey 完整状态键（StatusAdd.key）
 * @returns {object|null} 合并后的规则（byChar 子规则字段覆盖公共字段），没有则 null
 */
let TL_STATUS_RULE_DATA_CACHE = null;
function tlCoreStatusDataRules() {
  const data = (typeof TL_STATUS_RULE_DATA !== 'undefined' && Array.isArray(TL_STATUS_RULE_DATA))
    ? TL_STATUS_RULE_DATA : null;
  if (!data || !data.length) return null;
  if (TL_STATUS_RULE_DATA_CACHE && TL_STATUS_RULE_DATA_CACHE.src === data) return TL_STATUS_RULE_DATA_CACHE.list;
  const list = [];
  for (const el of data) {
    if (!el || typeof el !== 'object') continue;
    const m = el.match || {};
    if (m.type === 'regex' && m.value) {
      let re = null;
      try { re = new RegExp(String(m.value)); } catch (e) { re = null; }
      if (!re) continue;
      list.push({ el, test: (key) => re.test(key) });
    } else if (m.type === 'key') {
      const v = String(m.value === undefined || m.value === null ? '' : m.value);
      if (!v) continue;
      list.push({ el, test: (key) => key === v });
    }
  }
  TL_STATUS_RULE_DATA_CACHE = { src: data, list };
  return list;
}

/** 数据规则 → 引擎规则（去掉 byChar/match，保留 category/displayName/src 供轴侧运行时读取）。 */
function tlCoreNormalizeDataRule(el) {
  const out = Object.assign({}, el);
  delete out.match;
  delete out.byChar;
  delete out.id;
  return out;
}

function tlCoreStatusRule(charKey, charName, statusKey) {
  const key = String(statusKey || '');
  if (!key) return null;
  // 1) 数据表优先（byChar 里查不到该角色时视为不命中，继续回退手写表）
  const dataList = tlCoreStatusDataRules();
  if (dataList) {
    for (const it of dataList) {
      if (!it.test(key)) continue;
      const el = it.el;
      if (!el.byChar) return tlCoreNormalizeDataRule(el);
      const names = [String(charName || ''), String(charKey || '')];
      for (const name of names) {
        if (!name) continue;
        if (!Object.prototype.hasOwnProperty.call(el.byChar, name)) continue;
        return tlCoreNormalizeDataRule(Object.assign({}, el, el.byChar[name]));
      }
      // 该 byChar 组不覆盖此角色 → 继续尝试后面的数据规则 / 手写表
    }
  }
  // 2) 手写表兜底（override 标记的条目不参与“数据优先”的语义，只在数据缺失时生效；
  //    与 v0.21 完全相同的匹配逻辑，保证 fixture / 数据缺字段时行为不变）
  if (!Array.isArray(TL_STATUS_RULES)) return null;
  for (const r of TL_STATUS_RULES) {
    if (!r || !(r.match instanceof RegExp)) continue;
    if (!r.match.test(key)) continue;
    if (!r.byChar) return Object.assign({}, r);
    const names = [String(charName || ''), String(charKey || '')];
    for (const name of names) {
      if (!name) continue;
      if (!Object.prototype.hasOwnProperty.call(r.byChar, name)) continue;
      return Object.assign({}, r, r.byChar[name]);
    }
    return null;
  }
  return null;
}

/** 命座覆盖取值：{1:帧,4:帧} → 取 ≤ c.cons 的最高级；没有返回 undefined。 */
function tlCoreConsPick(map, cons) {
  if (!map || typeof map !== 'object') return undefined;
  const lv = Number(cons) | 0;
  let best = -1;
  let out;
  for (const k of Object.keys(map)) {
    const n = Number(k) | 0;
    if (n >= 1 && n <= lv && n > best) { best = n; out = map[k]; }
  }
  return out;
}

/** 当前动作的长按档：0=无参数 / 1=短按 / 2=长按。
 *  以数据变体的参数串 `p` 的 `hold=1/2` 为准（它是数据侧的真实档位标签；例如希格雯的长按变体 p='hold=2'，
 *  但 TL_HOLD 里只有 2 个档位 → rec.holdTier 是**档位下标 1**，不能直接当 hold=2 用）；
 *  p 里没有 hold 参数时才回退到 rec.holdTier。 */
function tlCoreStatusHoldTier(rec) {
  const m = /(?:^|[&;])hold=([12])(?:[&;]|$)/.exec(String((rec && rec.p) || ''));
  if (m) return Number(m[1]) | 0;
  const ht = rec ? (Number(rec.holdTier) | 0) : 0;
  return (ht === 1 || ht === 2) ? ht : 0;
}

/** owner 当前激活的 nightsoul-blessing 规则（按 owner.statuses 里的完整键；没有返回 null）。 */
function tlCoreActiveNightsoulRule(owner) {
  if (!owner || !owner.statuses || typeof owner.statuses.keys !== 'function') return null;
  for (const raw of owner.statuses.keys()) {
    const key = String(raw || '');
    if (!/(^|::)nightsoul-blessing$/.test(key)) continue;
    const r = tlCoreStatusRule(owner.key, owner.name, key);
    if (r) return r;
  }
  return null;
}

/**
 * 解析规则给出的**实际最大帧**（>0 = 有限时长；0 = 规则不覆盖，沿用数据 dur）。
 * 优先级：maxFramesFromNS（递归 NS 规则 / fallback）→ 命座×长按 → 长按 → 命座 → maxFrames。
 * @param {object} rule tlCoreStatusRule 的返回值
 * @param {object} owner 引擎角色（需要 cons 与 statuses，供命座覆盖 / maxFramesFromNS 用）
 * @param {object} rec 动作记录（需要 holdTier / p 判定长按档）
 */
function tlCoreStatusRuleMaxFrames(rule, owner, rec) {
  if (!rule) return 0;
  const cons = owner ? (Number(owner.cons) | 0) : 0;
  if (rule.maxFramesFromNS) {
    const nsRule = tlCoreActiveNightsoulRule(owner);
    if (nsRule) {
      const nsFrames = tlCoreStatusRuleMaxFrames(nsRule, owner, rec);
      if (nsFrames > 0) return nsFrames;
    }
    const fb = Number(rule.fallbackMaxFrames);
    return fb > 0 ? Math.round(fb) : 0;
  }
  const hold = tlCoreStatusHoldTier(rec);
  const consHold = tlCoreConsPick(rule.consMaxFramesByHold, cons);
  if (consHold && Number(consHold[hold]) > 0) return Math.round(Number(consHold[hold]));
  if (rule.maxFramesByHold && Number(rule.maxFramesByHold[hold]) > 0) {
    return Math.round(Number(rule.maxFramesByHold[hold]));
  }
  const consFrames = tlCoreConsPick(rule.consMaxFrames, cons);
  if (Number(consFrames) > 0) return Math.round(Number(consFrames));
  const base = Number(rule.maxFrames);
  return base > 0 ? Math.round(base) : 0;
}

/* ---- v0.22 / P3：夜魂值（nightsoul）逐点模型 v1（W2 排查文档 §2 + gcsim 源码） ----
 * 背景：v0.21 之前 `TL_STATUS_RULES` 只按源码给夜魂加持排期“最大时长”（玛薇卡 960、玛拉妮 360…），
 * 夜魂值本身不是引擎资源（只有玛薇卡在 TL_RES 里有 nightsoul，且靠数据 sr 回放每 6 帧 -0.5/-0.9）。
 * v0.22 把夜魂值提升为**真正资源**：`charState().res.nightsoul` 可读、变化发 `ResourceChange`、
 * 归零结束夜魂加持（`StatusRemove.reason='resource'`）。数据 TL_RES 未建模该角色时用内部 fallback 资源
 * （等数据代理 v3.4 落地 TL_RES 后自动改用数据侧 max/init；本表只补“行为/速率/落点”）。
 *
 * 字段（每条注释带 gcsim 源码 `文件:行号`，快照 D:\JsonAutoFightReserch\gcsim-main）：
 *   - res/resIdx/max/maxByCons：资源名、TL_RES.names 下标（契约 §1 固定 2=nightsoul）、上限（C1 覆盖）；
 *   - enterAmount/enterActions：新进入 NS 时把点数**设为**该值（enterActions 限定动作；不命中则走 burstEnterAmount）；
 *   - burstEnterAmount：Q 进入 NS 时的点数（伊安珊 Q +40 帧若不在 NS 则 enterNightsoul(15)）；
 *   - enterAdd：每次 E 进入 NS 时**累加**该值（茜特菈莉 +24，封顶 max）；
 *   - enterAddOnlyOnEnter：只在“新进入”方向累加 enterAdd；NS 中刷新时改走 enterAmount 的“设为”（旅行者（火）：
 *       新进入 42+当前点 / 重按 set 42，traveler/common/pyro/skill.go:253-262）；
 *   - enterSetFullOn：该动作新进入 NS 时置满（玛薇卡 E = enterNightsoulOrRegenerate(MaxPoints)）；
 *   - enterFromData：点数完全由数据 sr 的 gain 回放（玛薇卡 Q +10 / E 刷新 +80），引擎只负责 tick；
 *   - tickFrames/tickCost：每 tickFrames 帧扣 tickCost（默认 6 帧）；
 *   - tickCostMulByCons：命中座时消耗倍率（希诺宁 C1 ×0.7）；
 *   - tickStatusKeys：只有这些状态之一激活时才扣点（茜特菈莉白燧 opal-fire-state；值本身供白燧判定）；
 *   - freeStatusKeys：这些状态激活时消耗 ×0（玛薇卡 Q「死生之炉」420 帧免消耗；v0.30 起为兜底，与 freeOnCast 窗口取“或”）；
 *   - freeOnCast：{action, frames, startDelayFrames?}：该动作起手帧 A 后延迟 startDelayFrames（缺省 0）起 frames 帧内消耗 ×0；
 *       窗口 = [A+delay, A+delay+frames)（左闭右开；v0.30 玛薇卡 Q：delay=105、frames=420 → [Q+105, Q+545)）；
 *   - bikeCostExtra/chargeCostExtra/armament：玛薇卡战车形态额外 +0.4 / 重击再 +0.2（源码 val=0.5+(bike?0.4)+(CA?0.2)）；
 *   - dashCost/jumpCost/jumpAfterDashCost：动作额外消耗（玛拉妮冲刺 -10 / 普通跳 -2 / 冲浪跳 -14；恰斯卡/伊法冲刺）；
 *   - zeroEps：点数 <= 该值视为耗尽；endOnZero：耗尽是否结束 NS；onZeroRemoveStatusKeys：不结束 NS 时改为删这些状态；
 *   - clearOnExit：NS 结束时清零点数（源码多数 exitNightsoul 调 ClearPoints；茜特菈莉/玛拉妮不调）；
 *   - onExitRemoveStatusKeys：NS 结束（点数耗尽/计时到）时一并移除的状态键（伊安珊 exitNightsoul 删 iansan-burst / precise-movement）；
 *   - nsExtendOnAction：该动作在 NS 激活时把当前 NS 到期延长 frames 帧、不新增/刷新实例（基尼奇 Q +102，timedOnly 角色也生效）；
 *   - refreshAddMaxActions：配合 refreshAddMax，只在这些动作的 NS 刷新时累加上限（玛薇卡仅 E：Q 在 NS 中只 +10，不刷新满点）；
 *   - burstGains：[{frames,amount}] Q 起手后的定时获取；mode=gainAny 不要求 NS 激活（茜特菈莉/旅行者（火））；
 *   - closeDataConsumeReplay：关闭数据 sr 里该资源的 consume 回放（玛薇卡：改由连续 tick 统一扣点，保留 gain/clear）；
 *   - timedOnly：只保留 v0.21 计时规则、不建模逐点（瓦雷莎/基尼奇，见 W2 §2.5/§2.9 与 Q80）。
 */
const TL_NS_RES_IDX_FALLBACK = 2;   // 契约 §1：TL_RES.names 固定下标 2 = nightsoul（v3.4 追加 4 = decoding_power）
const TL_NS_VALUE_RULES = {
  // 玛薇卡：mavuika/skill.go:68-83（0.5/6f；战车 +0.4；战车重击再 +0.2）、:112-120（E 置满）、
  // :85-110（<0.001 退出并 ClearPoints）、burst.go:18/25-30（Q 后 420 帧消耗 ×0）、burst.go:48-50（Q +87 帧 +10）、
  // cons.go:17-25（C1 上限 80→120）。数据 sr 已回放 E +80 / Q +10 的 gain；consume 改由连续 tick 统一扣。
  '玛薇卡': {
    res: 'nightsoul', resIdx: 2, max: 80, maxByCons: { 1: 120 },
    // 数据 v3.4 的 nightsoul sr（E +80 / Q +10 gain、每 6 帧 consume、结束 clear）与连续 tick 会双计，
    // 引擎统一关闭 nightsoul 的 sr 回放（见 _onResource），改由本表驱动：E 新进入置满、Q +87 帧 +10。
    enterFromData: false, enterSetFullOn: 'skill', burstEnterAmount: 10,
    // v0.26 / 审计 P1-2：E（非 recast 的 Skill 末尾 `enterNightsoulOrRegenerate(MaxPoints)`，skill.go:148）才 +满点/置满；
    // Q 在 NS 中只走 burst.go:48-50 的 `enterNightsoulOrRegenerate(10)` → GeneratePoints(10)（仅 +10，不刷新满点/不重置计时）。
    // 数据 Q 的 NS@87 行是“Q 冷放进入 NS”的观测，refresh 时由 `refreshAddMaxActions` 限定为只对 skill 生效。
    refreshAddMax: true, refreshAddMaxActions: ['skill'],
    qGain: { frames: 87, amount: 10 },
    tickFrames: 6, tickCost: 0.5, armament: true, bikeCostExtra: 0.4, chargeCostExtra: 0.2,
    // v0.23 / P1（规格 §2.3）源码里其余“额外消耗”落点（此前只建模了 0.5/6f + 战车额外 + 重击额外）：
    bikeDashCost: 10,                     // dash.go:19-25/114：仅 bike + NS 时 c.reduceNightsoulPoints(10)（× nightsoulConsumptionMul）
    bikeNaHitCost: 1,                     // attack.go:79/171-175：bike 普攻每个 hitmark 一次 reduceNightsoulPoints(1)
    ringTick: { frames: 120, cost: 3 },   // skill.go:298-330：ring 形态每 2*60 帧 -3（离开 ring 或 NS 结束即停）
    bikeCaFinalConsumeAll: true,          // charge.go:33/379/443-449：CAF 近似（剩余 ≤45 帧时清点并退出 NS；caFrames 无模型）
    // Q「死生之炉」消耗 ×0（v0.30 窗口修正）：源码 mavuika/burst.go:16/18/25-30/51-53 —— 免消耗只看 `mavuika-burst` 状态：
    //   Q 起手后 +105 帧（burstHitmark-1）AddStatus(burstKey, 420) → 状态激活 [Q+105, Q+545)；数据 Q 变体 ef [126,105,420] 同。
    //   freeOnCast.startDelayFrames=105：freeFrom = Q起手 A + 105，freeUntil = freeFrom + 420（左闭右开 [A+105, A+545)）；
    //   旧口径从 Q 起手帧起算 [A, A+420)（早 105 帧开始、早 105 帧结束；此前仅靠 freeStatusKeys 兜住后半段）。
    //   startDelayFrames 缺省 0（旧 fixture/合成规则 freeOnCast:{action,frames} 行为不变）；freeStatusKeys 保留作兜底。
    freeOnCast: { action: 'burst', frames: 420, startDelayFrames: 105 },
    freeStatusKeys: ['mavuika-burst'],
    closeDataConsumeReplay: true,
    zeroEps: 0.001, endOnZero: true, clearOnExit: true,
    src: 'mavuika/skill.go:68-120/298-330、burst.go:18/25-30/47-50、attack.go:79/171-175、dash.go:114、charge.go:33/379/443-449、cons.go:17-25',
  },
  // 玛拉妮：mualani/skill.go:53-105（EnterBlessing(60)）、:66-81（-1/6f）、dash.go:22（冲刺 -10）、
  // jump.go:23-25（冲浪跳 -14 / 普通跳 -2）、:49-64（点 <=0.00001 结束、exit 不清点）、mualani.go:40（上限 60）。
  '玛拉妮': {
    res: 'nightsoul', resIdx: 2, max: 60, enterAmount: 60, enterActions: ['skill'],
    // v0.29：玛拉妮的“冲刺后跳 -14”源码判 `LastAction.Type == ActionDash`（mualani/jump.go:22），不是 CurrentState
    // → 引擎 `prevAction==='dash'` 语义对它本来正确（冲刺自然结束后再跳仍 -14），**不设** jumpAfterDashByState。
    tickFrames: 6, tickCost: 1, dashCost: 10, jumpCost: 2, jumpAfterDashCost: 14,
    zeroEps: 1e-5, endOnZero: true, clearOnExit: false,
    // v0.26 / P1-3：A1「逐浪心得」（mualani/asc.go:8-36）：夜魂加持中「鲨鲨撕咬」命中后 +20f，若仍在夜魂加持 →
    // GeneratePoints(20)（clamp 上限 60）；每次进入 NS（E 的 EnterBlessing 时 a1Count=0）最多 2 次。
    // 数据 NS 普攻变体（attack ni=1 sc=[[194,193]] hm ability=171 "Sharky's Bite (0 momentum)"）命中即触发。
    attackGains: { frames: 20, amount: 20, maxCount: 2, abilityPrefix: 'Sharky', ni: 1, src: 'mualani/asc.go:8-36；attack.go:84-90（sharkBite，NormalCounter=0）' },
    src: 'mualani/skill.go:49-105、dash.go:22、jump.go:23-25、mualani.go:40',
  },
  // 恰斯卡：chasca/skill.go:69-77（EnterBlessing(80)）、:83-118（0.8/6f、<0.001 退出并 ClearPoints）、dash.go:18（-13.3）；
  // 上限 80（模板 MaxPoints 未赋值 → EnterBlessing 的 amount 只是点数，见 W2 §2.6）。
  '恰斯卡': {
    res: 'nightsoul', resIdx: 2, max: 80, enterAmount: 80, enterActions: ['skill'],
    tickFrames: 6, tickCost: 0.8, dashCost: 13.3,
    zeroEps: 0.001, endOnZero: true, clearOnExit: true,
    src: 'chasca/skill.go:69-118、dash.go:18',
  },
  // 伊法：ifa/skill.go:65-71（EnterBlessing(80)）、:94-103（0.8/6f）、:77-92（<0.001 退出）、dash.go:21（-13.5）。
  '伊法': {
    res: 'nightsoul', resIdx: 2, max: 80, enterAmount: 80, enterActions: ['skill'],
    tickFrames: 6, tickCost: 0.8, dashCost: 13.5,
    zeroEps: 0.001, endOnZero: true, clearOnExit: true,
    // v0.25 / Q102：NS 中 E hold=1 → 源码 `skillPlunge`（ifa/skill.go:105-173）：
    //   Skill 在 HasBlessing 且 p["hold"]==1 时返回 skillPlunge；AnimationLength=69、CanQueueAfter=63-19=44、
    //   hitmark/落地=skillCancelPlungeHitmark=39（QueueAttack 39/39 + Tasks.Add 39：exitNightsoul + DeleteStatus(plungeAvailableKey) + SwapCD=0）、
    //   anemo 低空下落倍率；帧表 skillCancelPlungeFrames = InitAbilSlice(69) + Attack50/Charge49/Skill39/Burst49/Dash44/Jump58/Swap55。
    // 数据提取的 hold=1 变体（al=631）是“未进 NS 的进入型”探针（没有 skill→holdE 场景），故 NS 内长按路径在引擎侧按源码登记合成变体；
    // 不写进 TL_ACTIONS / TL_HOLD，不影响 hold 档位与数据校验。
    skillPlunge: {
      p: 'hold=1', al: 69, cq: 44, hitFrame: 39, landAt: 39,
      f: [39, 49, 50, 49, 69, 69, 69, 44, 58, 55, 69, 69, 69, 69],
      ability: 'Low Plunge Attack', element: 'anemo', cd: [0, 39, 450],
      src: 'ifa/skill.go:19-51、105-173；exitNightsoul ifa/skill.go:77-92',
    },
    src: 'ifa/skill.go:65-103、dash.go:21',
  },
  // 希诺宁：xilonen/skill.go:58-72（EnterTimedBlessing(45, 9*60)）、:89-99（0.5/6f）、:74-87（exit 并 ClearPoints）、
  // cons.go:41-53（C1 消耗 ×0.7）、xilonen.go:42（上限 90）。C0 E 给 45 点（不是满）。
  '希诺宁': {
    res: 'nightsoul', resIdx: 2, max: 90, enterAmount: 45, enterActions: ['skill'],
    tickFrames: 6, tickCost: 0.5, tickCostMulByCons: { 1: 0.7 },
    // v0.23 / P1（规格 §2.3 同类发现）：冲刺 -5 / 冲刺后跳跃 -20（xilonen/dash.go:7-12、jump.go:7-12；普通跳不扣）。
    dashCost: 5, jumpAfterDashCost: 20,
    // v0.29：冲刺后跳判据是 `CurrentState()==DashState`（xilonen/jump.go:7-12），不是“上一个动作是冲刺”。
    // gcsim 帧末先 AnimationHandler.Tick() 再 Exec：冲刺动画到 start+al 即回 Idle → 只有“跳在冲刺自然结束前起手
    //（= 在取消窗口取消冲刺）”仍在 DashState 才扣 20；冲刺结束后的 jitter 期/之后才跳不扣（见 _ruleNsOnActionStart）。
    jumpAfterDashByState: true,
    zeroEps: 1e-6, endOnZero: true, clearOnExit: true,
    // v0.29：天赋「四境之约」A1（xilonen/asc.go:22-111）：
    //  - minConverted=2：队伍除希诺宁外火/水/冰/雷角色数（xilonen.go:49-62；<2 时是 +30% 普攻/下落增伤，不建模）；
    //  - 命中回调只挂 NS 中「Blade Roller」普攻（attack.go:147，4 段 rollerHitNum=4）与 NS 高下落（plunge.go:216-223）；
    //    低下落在 NS 中源码直接报错不可用（plunge.go:120-124）且无 a1cb，普通普攻/下落不挂；
    //  - +35（asc.go:66 GeneratePoints(35) → clamp 90）、6f 激活型 ICD（asc.go:61-65 AddStatus(a1IcdKey, 0.1*60=6)：
    //    含施加帧 → F..F+6 激活、下一跳 F+7 才可触发；v0.30 修正，见 _ruleXilonenA1OnHit）；
    //  - 满 90 → 清 0 + activeSampler 900f（asc.go:73-82；C2 窗口不建模）+ A4 ICD 840f 仅记时间戳（asc.go:103-111，+20% DEF 不建模）；
    //  - 清 0 后 Points<0.001 不再给点（asc.go:58）；NS 退出由下一 6f tick 在非普攻/下落动作中执行（skill.go:40-48）。
    a1: {
      minConverted: 2, gain: 35, icdFrames: 6,   // icdFrames = AddStatus 激活时长（含施加帧）：F..F+6 激活 → 下一跳 F+7（_ruleXilonenA1OnHit 用 now+frames+1 作 exclusive 上界）
      activeSamplerFrames: 900, a4IcdFrames: 840, // activeSampler 900f / A4 ICD 840f 保持旧口径（本轮仅改 6f 激活型 ICD 两处）
      hitActions: ['attack', 'high_plunge'], abilityPrefix: 'Blade Roller', plungeGeoElement: 6,
      src: 'xilonen/asc.go:22-111、xilonen.go:42-67、attack.go:147、plunge.go:120-124/216-223',
    },
    // v0.29：xilonen/skill.go:40-48 reduceNightsoulPoints 在普攻/下落状态中不退出（CurrentState 例外）：
    // 点数归零（消耗 tick 或 A1 清 0）时若正在 attack/low_plunge/high_plunge → 暂留 NS，等下一次 6f tick 且不在这些动作中才 exitNightsoul。
    zeroExitDeferActions: ['attack', 'low_plunge', 'high_plunge'],
    src: 'xilonen/skill.go:58-99、dash.go:7-12、jump.go:7-12、cons.go:41-53、xilonen.go:42',
  },
  // 茜特菈莉：citlali/skill.go:57-70（每次 E：EnterTimedBlessing(当前+24, 20*60)；上限 100 见 citlali.go:33）、
  // :107-149（白燧 opal-fire-state 激活时 -0.8/6f，点 <0.001 只删白燧、不结束 NS）、:93-99（NS 结束不清点）。
  // v0.26 / Q109：白燧改为**纯规则驱动**（数据 ef 里的 opal-fire-state 已由 gen 剔除，见 RULE_DRIVEN_EF_OMIT）：
  //   · E 进入/重按：enterAdd 24（技能 +18 帧 EnterTimedBlessing(Points()+24, 20*60)）；
  //   · Q：burstGains +24@+115（burst.go:71-73）与 +3@+210（:79-88 浮灵命中；单目标取 +210 近似）；
  //     GeneratePoints 不要求 NS 激活 → 先 Q 的点数保留，之后 E 的 Points()+24 会并入；
  //   · A1：reactionGains（asc.go:11-55）NS 加持中、**队伍**触发 Melt/Frozen → +16（480f ICD，仅 NS 激活时记 ICD）；
  //     A1 的火/水减抗属 buff，未建模；A4 的 OnNightsoulBurst +4 因引擎无夜魂迸发事件，未建模（已登记）；
  //   · C6：E 起手先 ConsumePoints(当前点数)（skill.go:79-83），随后 +18 帧才 +24；阈值只看“当前点数 ≥50 或 C6”。
  '茜特菈莉': {
    res: 'nightsoul', resIdx: 2, max: 100, enterAdd: 24,
    tickFrames: 6, tickCost: 0.8, tickStatusKeys: ['opal-fire-state'],
    zeroEps: 0.001, endOnZero: false, clearOnExit: false,
    onZeroRemoveStatusKeys: ['opal-fire-state'],
    // v0.26 / Q109：C6 不因点数耗尽删白燧（skill.go:137-145 的条件是 `Points() < 0.001 && c.Base.Cons < 6`）；
    // C0 仍按 onZeroRemoveStatusKeys 删白燧且不结束 NS；NS 计时 1200 结束（exitNightsoul :93-99）一律删白燧、不清点。
    onZeroRemoveSkipConsMin: 6,
    // Q 的夜魂值获取（从 Q 起手帧起算；无论 NS 是否激活都加：GeneratePoints 只做 +amount + clamp）。
    burstGains: [
      { frames: 115, amount: 24, src: 'citlali/burst.go:71-73 generateNightsoulPoints(24)@+115' },
      { frames: 210, amount: 3, src: 'citlali/burst.go:79-88 浮灵命中 +3（205..235f 随机，单目标一次；取 +210 近似）' },
    ],
    // A1（citlali/asc.go:15-55）：a1Hook 订阅 OnMelt/OnFrozen（队伍任意角色触发）+ NS 加持中 → +16，8s=480f ICD。
    reactionGains: { events: ['OnMelt', 'OnFrozen'], amount: 16, icdFrames: 480 },
    // C6：E 起手 ClearPoints 式的 ConsumePoints(currentPoints)（skill.go:79-83；C6 层数未建模）。
    c6SkillConsumeAll: true,
    // R-NS1（v0.22 接入，v0.26 修正）：真实施加点是 tryEnterOpalFireState（citlali/skill.go:107-122）：
    // NS 加持中、当前点数 ≥50（或 C6 免门槛）、opal 未激活 → AddStatus；按“获取后当前点数 ≥50 或 C6”判定
    // （不再要求“首次跨过 50”：Q 先攒点再进 NS 等场景点数已 ≥50 时源码同样施加）。
    // 白燧激活后复用扣点 tick；NS 结束或 C0 点数耗尽时移除（C6 耗尽不删）。
    thresholdStatus: { key: 'opal-fire-state', resMin: 50, c6IgnoreThreshold: true },
    src: 'citlali/skill.go:57-70、79-83、93-99、107-149、burst.go:71-73、79-88、asc.go:15-55、citlali.go:33',
  },
  // 伊安珊：iansan/skill.go:59-64、87-91（E enterNightsoul(54)）、:102-122（-0.6/6f、点 <=0.2 退出并 ClearPoints）、
  // burst.go:59-65（Q +40 帧：不在 NS 则 enterNightsoul(15)、否则 GeneratePoints(15)）、iansan.go:43（上限 54）。
  // R-NS2：54 点 ÷ 0.6 点/6 帧 = 540 帧自然结束（早于 v0.21 的 960 帧计时上限，符合“无 Q 情形”）；
  // v0.23 / P2（规格 §3.3）：Q 期回点做「确定性 A1 部分」——burst.go:111-136 每 60 帧一次，
  // a1Points=1/s（asc.go:75-87）+ 首拍 a1Increase 额外 +3（合计 4）；移动距离无模型 → movePerSec 默认 0（D3）。
  '伊安珊': {
    res: 'nightsoul', resIdx: 2, max: 54, enterAmount: 54, enterActions: ['skill'], burstEnterAmount: 15,
    qGain: { frames: 40, amount: 15 },
    // v0.26 / 审计 P1-5：iansan/skill.go:93-99 exitNightsoul → DeleteStatus('iansan-burst') + DeleteStatus('precise-movement')；
    // NS 任何方式结束（点数耗尽/计时到期）都走 `_ruleNsOnStatusRemoved` → 同帧删这两个状态（Q 回点任务因 burst 消失而停）。
    onExitRemoveStatusKeys: ['iansan-burst', 'precise-movement'],
    // v0.23 / P1（规格 §2.3 同类发现）：冲刺 -10 / 冲刺后跳跃 -6（iansan/dash.go:7-12、jump.go:7-12；普通跳不扣）。
    dashCost: 10, jumpAfterDashCost: 6,
    // v0.29：判据 `CurrentState()==DashState`（iansan/jump.go:7-12）：只有跳在冲刺自然结束前起手（取消冲刺）才扣 6。
    jumpAfterDashByState: true,
    qRestore: {
      statusKey: 'iansan-burst',   // burst.go:70-72：Q 给 12s iansan-burst（数据 dur 720）
      frames: 60,                  // burst.go:135 restorePointsTask 每 1*60 帧
      ratio: 0.67,                 // burst.go:33 restoreNSRatio（移动项乘它；movePerSec=0 时暂不体现）
      a1Points: 1,                 // asc.go:75-87：a1Key 激活时每秒 1.0
      a1FirstBonus: 3,             // asc.go:26-45 a1Increase 一次性额外 +3（合计 4.0 的首拍）
      movePerSec: 0,               // D3：移动距离/速度无模型 → 默认 0（可调；反推标定 ≈0.69 点/s，不是源码值）
    },
    tickFrames: 6, tickCost: 0.6,
    zeroEps: 0.2, endOnZero: true, clearOnExit: true,
    src: 'iansan/skill.go:59-122、burst.go:33/59-65/70-72/111-136、asc.go:26-45/75-87、dash.go:7-12、jump.go:7-12、iansan.go:43',
  },
  // 旅行者（火）：traveler/common/pyro/skill.go:253-262（enterNightsoul：`points=42; if !HasBlessing { points += Points() }`
  //   → 新进入 = 42 + 当前点数；已在 NS 重按 = 重置为 42）、:28-30/144-162（-0.7/6f）、:264-269（exit 并 ClearPoints）。
  // travelerpyro.go:36 `c.nightsoulState.MaxPoints = 80`（上限 80，源码明确赋值）。
  // v0.26 / 审计 P1-4：
  //   · E 进入型：`enterAdd:42 + enterAddOnlyOnEnter` → 新进入时在当前点数上 +42（先 Q 攒 28 → E 进入 70）；重按仍 set 42；
  //   · Q：burst.go:18/60/70-77 每跳 `GeneratePoints(7)` ×4（42/94/153/212 累计 +28），**不要求 NS 激活**（先 Q 攒点、E 时并入）；
  //   · NS 计时 720（EnterTimedBlessing(..., 12*60)）与点数自然耗尽（exit）并存。
  '旅行者（火）': {
    res: 'nightsoul', resIdx: 2, max: 80, enterAmount: 42,
    enterAdd: 42, enterAddOnlyOnEnter: true,
    burstGains: [
      { frames: 42, amount: 7, src: 'traveler/common/pyro/burst.go:18/60/70-77 nightsoulGainDelays[0]=42' },
      { frames: 94, amount: 7, src: '...+42+52=94' },
      { frames: 153, amount: 7, src: '...+94+59=153' },
      { frames: 212, amount: 7, src: '...+153+59=212（共 4 跳 +28；GeneratePoints 不要求 NS 激活）' },
    ],
    tickFrames: 6, tickCost: 0.7,
    zeroEps: 1e-5, endOnZero: true, clearOnExit: true,
    src: 'traveler/common/pyro/skill.go:28-30、144-162、253-269（E 42+当前点/重按 42）；burst.go:18/60/70-77（Q 4×+7）；travelerpyro.go:36（MaxPoints=80）',
  },
  // 瓦雷莎 / 基尼奇：v0.21 只按源码计时（瓦雷莎 900 = 15*60；基尼奇 610 = 10*60+10），不建模逐点
  // （W2 §2.5/§2.9 与 Q80；点位的下落攻击清点未建模）。
  // v0.26 / 审计 P1-1：基尼奇 Q **不是**“重新给 610/574”，而是仅当 NS 已激活时把现有到期时间延长 +102
  // （kinich/burst.go:34-43：`if HasBlessing { duration := Duration(); SetNightsoulExitTimer(duration+1.7*60) }`
  //   → 新 expiry = F + remaining + 102 = 旧 expiry + 102）；冷 Q 不进入 NS（Q 只 AddStatus ajaw）。
  // 数据 burst ef 的 `nightsoul-blessing@0/d574` 是探针“剩余 472 + 102”的上下文观测值（不是绝对时长），
  // 由 `nsExtendOnAction` 在规则层接管：Q 起手延长 expiry、该数据行不再按普通 effectAdd 施加（见 `_onEffectAdd` 拦截）。
  // 瓦雷莎（v0.26 / P1-6）：仍 timedOnly（不建夜魂值资源条/tick，NS 走计时 900f 规则）；这里只加「内部点数账本」用于
  // 冷下落是否进 NS 的判定（varesa.go:84-95：+25 点，仅当 !HasBlessing 且点数==40 → EnterTimedBlessing(40, 15*60)+freeSkill）。
  // 点数来源：E +20@+5（skill.go:89）、非 apex Q +40@+3（burst.go:63-66，GeneratePoints(MaxPoints)）、冷下落 +25@命中
  // （plunge.go:191）；NS 中下落（fiery）在 +2 清空点数（plunge.go:185-187）且动作末退出 NS（clearNightsoulCB）。
  // 点数只在角色内部 `c.varesa.pts`（0..40），不产生 ResourceChange；apex-drive→短 Q(Volcano Kablam)/C2 冷下落 apex/
  // freeSkill 仍按近似登记（见 docs 口径）。
  '瓦雷莎': {
    timedOnly: true, res: 'nightsoul', resIdx: 2, max: 40,
    varesaPoints: {
      nsKey: 'varesa::nightsoul-blessing', enterAt: 40, plungeGain: 25,
      skillGainDelay: 5, skillGain: 20, burstGainDelay: 3, burstGain: 40,
      fieryConsumeDelay: 2, apexKey: 'apex-drive', apexFrames: 140,
    },
    src: 'varesa/varesa.go:38/84-95（900/点数进 NS）、plunge.go:176-215（fiery 下落清点+动作末退出）、burst.go:44-66（Flying Kick +40）、skill.go:89（E +20）',
  },
  '基尼奇': {
    timedOnly: true, res: 'nightsoul', resIdx: 2, max: 20,
    // Q 在 NS 中把当前 NS 到期延长 +102 帧（1.7s；仅 NS 已激活时；不新增/刷新 NS 实例）；E 仍按数据 ef 610 新建/刷新。
    nsExtendOnAction: { action: 'burst', frames: 102 },
    // v0.30 / E 重按（recast30）：NS 点数内部账本（gcsim nightsoul.State；仍 timedOnly，不建资源条/不动 _onNsTick 通用逻辑）。
    //  - 进入型 E（al=42/43）：+enterDelay 帧 EnterTimedBlessing(0.) → 点数=0（skill.go:74-83；tap/+hold1=9、hold2=10）；
    //    之后 +1/30f：自进入后 +30 起（首次 = 起手+39/40；skill.go:179-187 timePassGenerateNSPoints）；
    //  - NS 中普攻 = Loop Shot：动作起手 +3（attack.go:129 → skill.go:172-177；先加后排命中，不看是否命中）；
    //  - 放炮（al=135）：要求 Points()==MaxPoints=20（skill.go:52-58；kinich.go:42），起手+36 帧 ConsumePoints(Points()) 清 0
    //    （skill.go:142-160：tap release=35 + pointsConsumptionsDelay=1；raw special_resources 观测 consume 20 @36）；
    //    不刷新 NS 到期 / 不设 E CD（data al=135 cd=[]；E CD 仍为进入时 29+1080=1109）。
    //  - 未建模：盲点 +4（attack.go:148-156，需角度追踪）、A1 燃烧/烈绽放 +7（asc.go:33-40，0.8s ICD）→ 保守下界：只可能晚报，不会早放。
    kinichPoints: {
      nsKey: 'kinich::nightsoul-blessing', max: 20,
      enterDelay: 9, tickFirstDelay: 30, tickEvery: 30, loopShotGain: 3,
      cannonAl: 135, consumeDelay: 36,
    },
    src: 'kinich/kinich.go:42、skill.go:74-83（E=10*60+10=610）、burst.go:34-43（Q 仅在 NS 中延长 +1.7*60=102）',
  },
};

/** 取某角色的夜魂逐点规则（按 c.name 再按 c.key；旅行者元素条目 c.name=旅行者，key=旅行者（火））。 */
function tlCoreNsValueRule(c) {
  if (!c) return null;
  const has = (k) => Object.prototype.hasOwnProperty.call(TL_NS_VALUE_RULES, k);
  if (c.name && has(c.name)) return TL_NS_VALUE_RULES[c.name];
  if (c.key && has(c.key)) return TL_NS_VALUE_RULES[c.key];
  return null;
}

/** 夜魂上限：maxByCons 取 ≤ 当前命座的最高级（玛薇卡 C1 120），否则 max。 */
function tlCoreNsMaxPoints(rule, cons) {
  if (!rule) return 0;
  const byCons = tlCoreConsPick(rule.maxByCons, cons);
  if (Number(byCons) > 0) return Math.round(Number(byCons));
  return Number(rule.max) > 0 ? Math.round(Number(rule.max)) : 0;
}

/** 是否 nightsoul-blessing 状态键（完整键，含数据侧 `<gk>::` 前缀）。 */
function tlCoreIsNightsoulKey(statusKey) {
  return /(^|::)nightsoul-blessing$/.test(String(statusKey || ''));
}

/** v0.23 / P1（规格 §1.3）：变体是否会施加夜魂加持（`ef` 里任一状态键命中 *::nightsoul-blessing）。 */
function tlCoreVariantAppliesNs(v) {
  const eff = (v && v.ef) || [];
  const keys = (typeof TL_STATUS_KEYS !== 'undefined' && TL_STATUS_KEYS) ? TL_STATUS_KEYS : null;
  for (let i = 0; i < eff.length; i++) {
    const e = eff[i];
    if (!Array.isArray(e)) continue;
    const key = keys ? keys[e[0] | 0] : '';
    if (key && tlCoreIsNightsoulKey(key)) return true;
  }
  return false;
}

/** v0.23 / P1（规格 §1.3）：候选的“状态集规模”（越小越通用；用于进入型变体内部排序）。 */
function tlCoreScSize(v) {
  let n = 0;
  for (const one of ((v && v.sc) || [])) if (Array.isArray(one)) n += one.length;
  return n;
}

/* ---- v0.22 / P3（v0.27 修订）：桑多涅「解码功率 decoding_power」规则（gcsim sandrone 源码） ----
 * 数据：v3.4 起 TL_RES 追加下标 4 = decoding_power（上限 100 / 初值 0）；未就绪时引擎用 fallback 资源对象，
 * 等数据代理落地后自动改用 TL_RES（本表只补行为/阈值，不写资源初值）。
 * 源码（sandrone 内部使用 10 倍整数存储 decode，maxDecode=1000；下列数值均已换算成实际点数）：
 *   - charge.go:18/23 decodeNeededForBeams=[0,128,458,788,1118,1448,1778]：beams 束门槛
 *     decode < (1000 - decodeNeededForBeams[beams]/c1Div)/10 → C0：1 束 87.2 / 2 束 54.2 / 3 束 21.2；
 *     C1：3 束 60.6 / 6 束 11.1（C1 caMaxBeams=6：cons.go:37；c1DecoderGainDiv=2：cons.go:56-61）。
 *     （旧版写 3 束 = 54.2/77.1 是错用了 decodeNeededForBeams[2]；实际取 [3]=788。）
 *   - charge.go:60-64 CA windup：当前状态 Idle/Jump/Dash/Swap → 25 帧，其余 0；chargeFirstTick=18（:18）。
 *     数据观测（gcsim-extract sandrone charge hitmarks/特殊资源）：CA 起手 +43 首次 heat（25+18）、
 *     +103 首束（25+18+60）；第 3 束 +223 同帧再 +3.2 → 100，+242 进入 Overdrive，+224 CA 退出，+254 首次衰减。
 *   - charge.go:313-339 gainHeatTicker：Decoding 模式每 12 帧 +3.2（C1 减半）；同时把 caLength 延到 F-caSrc+12
 *     （CA 持续“延长”，直到光束打完或进入 Overdrive 后 exitCA）。
 *   - charge.go:233-286 beamTicker：首束 windup+18+60 帧，之后每 60 帧一束；每束 +17（C1 8.5）；束数默认 3（C1 6）；
 *     最后一束后 exitCA（:279-283；1 帧后内层真正退出并排 +30 帧首跳衰减）。光束是时间驱动的 QueueAttack
 *     （AoE 框在玩家处，NewBoxHitOnTarget），**不依赖命中/目标可见性**。
 *   - charge.go:341-385 addDecode：decode 达到 100 后 **19 帧**才执行 reachedMaxDecode（Power Overdrive 进入延迟）；
 *     执行时 decode<max 则 abort；若仍在 Decoding 且 caToBeams（默认）→ exitCA（CA 结束）；若在 idle → stateOverdriveIdle。
 *   - charge.go:387-409 reduceDecode：decode < 50 → currFagio=stateIdle（退出 Power Overdrive；100 进 / <50 出 = 迟滞）。
 *   - charge.go:288-311 heatReduceTicker：非 Decoding（stateIdle/stateOverdriveIdle）每 30 帧 -2.5，后台 ×3；
 *     exitCA 内层设 decodeReduceSrc 并排 +30 帧首跳（观测：3 束 CA @223 → exit @224 → 首跳 @254）。
 *   - skill.go:60-69 Skill：施放立即 -70，之后 +6/+12/+18 帧各 -10（只在 SkillState 时结算）。
 * 近似/不做：C2 暴伤叠层（无伤害模型）、C6 第 3 束起的 Condensed Cluster Beam 附加攻击（数据 hm 无该 hit）、
 *   C4 反应协同攻击（不在 CA 光束内）均未建模；CA 起手处于 Overdrive 时 gcsim overdriveTicker 的慢速
 *   Power Overdrive 攻击（+21 首击、24f 间隔）未建模（数据 hm 只有 Decoding 观测）；数据 hm 的 3 束命中是
 *   从 0 开局观测的固定帧表——起始 decode 较高时 gcsim 会少发束，本规则资源侧按实际束数结算、命中事件仍按数据 hm。
 * 调度层：BGI 特化重击的“红温”= 截图帧的 Power Overdrive 状态（world.sandroneOverdriveAt(key, 截图时刻)）；
 *   进入/退出按 100/50 迟滞 + 19f 延迟，不再用 decoding_power>=100 直接近似。
 */
const TL_SANDRONE_RULE = {
  charName: '桑多涅',
  res: 'decoding_power', resIdx: 4, max: 100, init: 0,
  caWindupFrames: 25, caFirstTickFrames: 18,
  caHeatFrames: 12, caHeatGain: 3.2,
  beamFrames: 60, beamGain: 17, maxBeams: 3, maxBeamsC1: 6,
  firstTickOffsetFrames: 43,     // windup 25 + chargeFirstTick 18（数据观测：首次 heat/首次 Sweeping Fire）
  beamFirstOffsetFrames: 103,    // windup 25 + 18 + 60（数据观测：首束 Condensed Beam）
  skillCost: 70, skillTickFrames: 6, skillTickCost: 10, skillTickCount: 3,
  idleDecayFrames: 30, idleDecay: 2.5, offFieldMul: 3,
  overdriveAt: 100, overdriveExitBelow: 50, overdriveDelayFrames: 19,
  decodeNeededForBeams: [0, 128, 458, 788, 1118, 1448, 1778],
  c1GainDiv: 2,
  beamThreshold3: 21.2, beamThreshold3C1: 60.6,
  src: 'gcsim internal/characters/sandrone/{charge.go:18/23/60-64/100-131/233-339/341-409, skill.go:60-69, cons.go:37/56-61}',
};

/** 桑多涅规则（只按角色名/key 精确匹配；其它角色返回 null）。 */
function tlCoreSandroneRule(c) {
  if (!c) return null;
  const n = String(c.name || '');
  const k = String(c.key || '');
  if (n === TL_SANDRONE_RULE.charName || k === TL_SANDRONE_RULE.charName) return TL_SANDRONE_RULE;
  return null;
}

/**
 * 桑多涅 CA 光束门槛（charge.go:91-94）：decodeNeeded = maxDecode - decodeNeededForBeams[beams]/c1Div（10 倍整数）
 * → 实际点数 < (1000 - decodeNeededForBeams[beams]/c1Div)/10。
 * @param {number} beams 光束数（1..6；默认束数 C0=3 / C1=6）
 * @param {number} cons 命座（>=1 时 c1DecoderGainDiv=2）
 */
function tlCoreSandroneBeamThresholdFor(beams, cons) {
  const rule = TL_SANDRONE_RULE;
  const tbl = rule.decodeNeededForBeams;
  const n = tlCoreClamp(Math.round(Number(beams) || 0), 0, tbl.length - 1);
  const div = (Number(cons) | 0) >= 1 ? rule.c1GainDiv : 1;
  return (1000 - tbl[n] / div) / 10;
}

/* ---------------- 小工具（全部 tlCore 前缀，避免与 UI/数据代理的同名全局冲突） ---------------- */

function tlCoreClamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function tlCoreRound(v) { return Math.round(v); }
function tlCoreFrameOf(ms) { return Math.floor(ms * 60 / 1000); }
function tlCoreMsOf(frame) { return Math.round(frame * 1000 / 60); }
/**
 * 规范键：v0.44 全局原始输入 FIFO 仍用同一规范名归并鼠标/键盘物理键并分组统计（不再按同键直接丢弃）。
 * 大小写 / VK_ 前缀 / 鼠标键别名折叠为 world 规范名；Space/Shift 保持大小写（core 内部键名）。
 * 仅用于宏 gate 与 input 事件 key 规范化，不改变键的物理语义。
 */
function tlCoreMacroCanonKey(key) {
  const raw = String(key == null ? '' : key).trim();
  if (!raw) return '';
  let u = raw.toUpperCase().replace(/[\s_-]+/g, '');
  if (u.indexOf('VK') === 0) u = u.slice(2);
  switch (u) {
    case 'SPACE': return 'Space';
    case 'SHIFT': case 'LSHIFT': case 'RSHIFT': return 'Shift';
    case 'LBUTTON': case 'LEFT': case 'LEFTMOUSE': return 'LMB';
    case 'RBUTTON': case 'RIGHT': case 'RIGHTMOUSE': return 'RMB';
    case 'MBUTTON': case 'MMBUTTON': case 'MIDDLE': case 'MIDDLEMOUSE': return 'MMB';
    default: return u;
  }
}
/**
 * v0.15 / 帧语义一致性基线：gcsim 的排队任务用 `delay <= TimePassed` 判定，而动作代码在**开始帧末**才入队，
 * 所以偏移 0 的任务实际要到“开始帧的下一帧”才执行；偏移 >=1 的任务不受影响。
 * 动作自身排出的 hitmark / 效果 / CD / 能量 / 粒子都按 gcsim 的队列语义走这个换算（契约 §9 / 历史设计文档 §5.1.8）。
 */
function tlCoreQueueFrame(offset) {
  const n = Number(offset) || 0;
  return n > 0 ? n : 1;
}

/** mulberry32：确定性伪随机（seed 0..2^32-1） */
function tlCoreMulberry32(seed) {
  let a = (Number(seed) >>> 0) || 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 三角分布采样：min/avg/max（avg 为众数）；min<=avg<=max 由设置归一化保证 */
function tlCoreTriangular(rng, min, avg, max) {
  const a = Number(min), m = Number(avg), b = Number(max);
  if (!isFinite(a) && !isFinite(m) && !isFinite(b)) return 0;
  const lo = Math.min(isFinite(a) ? a : m, isFinite(m) ? m : a);
  const hi = Math.max(isFinite(b) ? b : m, isFinite(m) ? m : b);
  const md = tlCoreClamp(isFinite(m) ? m : (lo + hi) / 2, lo, hi);
  if (hi <= lo) return lo;
  const u = rng();
  const c = (md - lo) / (hi - lo);
  if (u < c) return lo + Math.sqrt(u * (hi - lo) * (md - lo));
  return hi - Math.sqrt((1 - u) * (hi - lo) * (hi - md));
}

/* ---------------- Recorder（引擎 → 轴 的事件流，契约 §4） ---------------- */

class TLRecorder {
  constructor() { this.events = []; this._seq = 0; }
  /** rec.emit(type, tMs, payload) → {t, type, ...payload} */
  emit(type, tMs, payload) {
    const e = Object.assign({ t: Math.max(0, Math.round(Number(tMs) || 0)) }, payload || {});
    // v0.23 / Q92：事件 type 是“事件种类”（Reaction / Hit / …），payload 里同名的 `type`
    // （Reaction 的 16 种反应 key，契约 R-RX5 要求）不能覆盖它——保留到 payloadType。
    if (payload && Object.prototype.hasOwnProperty.call(payload, 'type') && payload.type !== type) {
      e.payloadType = payload.type;
    }
    e.type = type;
    e._seq = this._seq++;
    this.events.push(e);
    return e;
  }
  /** 按 t 升序返回（同一时刻保持发生顺序）；去掉内部序号 */
  sorted() {
    const list = this.events.slice().sort((a, b) => (a.t - b.t) || (a._seq - b._seq));
    for (const e of list) delete e._seq;
    return list;
  }
}

/* ---------------- 命座差分（契约 §1 / 历史设计文档 §5.9） ---------------- */

function tlCoreCloneVariant(v) {
  v = v || {};
  return {
    c: v.c || '', a: v.a || '', p: v.p || '', st: v.st || '',
    ni: v.ni | 0, al: v.al | 0, cq: v.cq | 0,
    f: (v.f || []).slice(),
    hm: (v.hm || []).map(x => (x || []).slice()),
    ef: (v.ef || []).map(x => (x || []).slice()),
    // v0.22 / Q-v3.4：efp = 与 ef 等长的“施加前提”数组（元素为 null/空数组 = 无前提；
    // 每条前提形如 [0,statusIdx,active] / [1,resIdx,min] / [2,cons] / [3,resIdx,min,cons]）。
    efp: (Array.isArray(v.efp) ? v.efp : []).map((one) => (Array.isArray(one) ? one.map((p) => (Array.isArray(p) ? p.slice() : p)) : null)),
    cd: (v.cd || []).map(x => (x || []).slice()),
    en: (v.en || []).map(x => (x || []).slice()),
    pa: (v.pa || []).map(x => (x || []).slice()),
    sc: (v.sc || []).map(x => (x || []).slice()),
    air: v.air | 0,
    rf: (v.rf === undefined ? null : v.rf),
    // 命座可选覆盖：体力消耗（stamina.cost）。null/缺省 = 沿用引擎默认（重击 20 / 冲刺 18）。
    stm: (typeof v.stm === 'number' && isFinite(v.stm) ? v.stm : null),
    // P4c / §3.1：命座 charges 差分覆盖（总充能次数；null = 未覆盖，按 cd 第 4 元素/1 处理）
    chg: (typeof v.chg === 'number' && isFinite(v.chg) && v.chg >= 1 ? (v.chg | 0) : null),
    // P4c / §2.3：动作可用性门槛 [[0,energyMin], [1,statusIdx], [2,resIdx,min], [3,resIdx,delay]]
    pr: (v.pr || []).map((p) => (Array.isArray(p) ? p.slice() : [])),
    // P3 v1 / §1.2：特殊资源事件 [[resIdx, kind, startFrame, amount?], …]（kind 0/1/2/3）
    sr: (Array.isArray(v.sr) ? v.sr : []).filter(Array.isArray).map((s) => s.slice()),
    // v0.23 / Q93：逐 hit 的 hitlag/ICD 数据（与 hm 等长；元素 = null 或 [icdIdx,durabApplied,haltFrames,factor,flags]）。
    // 与 hm 一样是“整表替换”语义；缺失/非法一律按 null 处理（_hitmarkExtra 防御式读取，不参与变体合法性校验）。
    hxd: (Array.isArray(v.hxd) ? v.hxd.map((x) => (Array.isArray(x) ? x.slice() : null)) : null),
    // v0.29：前置动作谓词 pv（过去动作 token 数组）与 aim 有效档位 ht（aimDefault 行真实默认档）；
    // 缺失 = null/undefined（旧数据与未标注变体零影响）。
    pv: (Array.isArray(v.pv) ? v.pv.map((x) => String(x)) : null),
    ht: (v.ht === undefined || v.ht === null ? undefined : (v.ht | 0)),
    // v0.34 / 莉奈娅：三阶段标签（fresh / feed1to3 / ultimate）。仅作为引擎隔离规则的选表键，不参与旧逻辑。
    lumiStage: (typeof v.lumiStage === 'string' && v.lumiStage) ? v.lumiStage : undefined,
    // v0.35：缺帧候选元数据（v035.cond 由隔离状态过滤；无 v035 的普通行保持 undefined，不参与旧逻辑）。
    v035: (v.v035 && typeof v.v035 === 'object') ? v.v035 : undefined,
    // v0.37：原始动作时序凑数元数据（仅 action 轴来源标注/后续联动白名单用；真实变体为 undefined）。
    placeholder: (v.placeholder && typeof v.placeholder === 'object') ? Object.assign({}, v.placeholder) : undefined,
    // v0.37 / 闲云增强跳外推：保留独立数据层 TL_PLACEHOLDER.plunge 行的完整 plProxy 原始来源（真实变体无）。
    plProxy: (v.plProxy && typeof v.plProxy === 'object') ? Object.assign({}, v.plProxy) : undefined,
    added: !!v.added,
  };
}

function tlCoreValueEqual(cur, from) {
  if (from === undefined) return true;
  if (Array.isArray(from)) {
    if (!Array.isArray(cur) || cur.length !== from.length) return false;
    for (let i = 0; i < from.length; i++) if (Number(cur[i]) !== Number(from[i])) return false;
    return true;
  }
  if (Array.isArray(cur)) return false;
  return cur === from || (typeof from === 'number' && Number(cur) === from);
}

/**
 * 校验一个动作变体在应用命座差分后是否仍合法（§5.9 第 4 条）。
 * 返回问题字符串数组；空数组 = 合法。只校验引擎真正消费的字段。
 */
function tlCoreVariantIssues(v) {
  const issues = [];
  const num = (x) => Number(x);
  const isInt = (x) => Number.isInteger(num(x));
  if (!(isInt(v.al) && num(v.al) > 0)) issues.push('animation_length');
  if (!(isInt(v.cq) && num(v.cq) >= 0 && num(v.cq) <= num(v.al))) issues.push('can_queue_after');
  if (!Array.isArray(v.f) || v.f.length !== 14 || v.f.some((x) => !isInt(x) || num(x) < 0)) issues.push('frames');
  const abilityN = (typeof TL_ABILITIES !== 'undefined' && Array.isArray(TL_ABILITIES)) ? TL_ABILITIES.length : 0;
  const elementN = (typeof TL_ELEMENTS !== 'undefined' && Array.isArray(TL_ELEMENTS)) ? TL_ELEMENTS.length : 0;
  const statusN = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS)) ? TL_STATUS_KEYS.length : 0;
  const kinds = (typeof TL_KINDS !== 'undefined' && Array.isArray(TL_KINDS)) ? TL_KINDS : [];
  const ops = (typeof TL_OPS !== 'undefined' && Array.isArray(TL_OPS)) ? TL_OPS : [];
  for (const hm of (v.hm || [])) {
    if (!Array.isArray(hm) || hm.length !== 4 || !hm.every(isInt)) { issues.push('hitmarks 结构'); break; }
    if (num(hm[0]) < 0 || num(hm[1]) < 0 || num(hm[1]) < num(hm[0])) { issues.push('hitmarks 帧'); break; }
    if (abilityN && (num(hm[2]) < 0 || num(hm[2]) >= abilityN)) { issues.push('hitmarks ability 下标'); break; }
    if (elementN && (num(hm[3]) < 0 || num(hm[3]) >= elementN)) { issues.push('hitmarks element 下标'); break; }
  }
  for (const ef of (v.ef || [])) {
    // v0.13 / Q55：允许 5 元组（offAxis 省略 = 0）或 6 元组（第 6 元素 offAxis 只能是 0/1）
    // v0.20 / Q74：允许 7 元组，第 7 元素 late=1（世界级延迟效果；省略=0）
    if (!Array.isArray(ef) || (ef.length !== 5 && ef.length !== 6 && ef.length !== 7) || !ef.every(isInt)) { issues.push('effects 结构'); break; }
    if (statusN && (num(ef[0]) < 0 || num(ef[0]) >= statusN)) { issues.push('effects status 下标'); break; }
    if (num(ef[1]) < 0 || num(ef[2]) < 0) { issues.push('effects 帧'); break; }
    if (kinds.length && (num(ef[3]) < 0 || num(ef[3]) >= kinds.length || kinds[num(ef[3])] === 'icd')) { issues.push('effects kind'); break; }
    if (ops.length && (num(ef[4]) < 0 || num(ef[4]) >= ops.length)) { issues.push('effects operation'); break; }
    if (ef.length > 5 && num(ef[5]) !== 0 && num(ef[5]) !== 1) { issues.push('effects offAxis 结构'); break; }
    if (ef.length === 7 && num(ef[6]) !== 1) { issues.push('effects late 结构'); break; }
  }
  // v0.22 / v3.4：efp（施加前提）只校验“是数组”；每条前提在 _onEffectAdd 里逐条防御式解析
  // （未知类型忽略、结构非法忽略），避免一条坏数据让整个变体回退 C0。
  if (v.efp !== undefined && v.efp !== null && !Array.isArray(v.efp)) issues.push('effects 前提 efp 结构');
  for (const cd of (v.cd || [])) {
    // P4c：cd 允许可选第 4 元素 charges（总充能次数；省略 = 1）
    if (!Array.isArray(cd) || (cd.length !== 3 && cd.length !== 4) || !cd.every(isInt)) { issues.push('cooldowns 结构'); break; }
    if (num(cd[0]) !== 0 && num(cd[0]) !== 1) { issues.push('cooldowns 技能下标'); break; }
    if (num(cd[1]) < 0 || num(cd[2]) <= 0) { issues.push('cooldowns 帧'); break; }
    if (cd.length === 4 && !(isInt(cd[3]) && num(cd[3]) >= 1)) { issues.push('cooldowns charges'); break; }
  }
  for (const en of (v.en || [])) {
    if (!Array.isArray(en) || en.length !== 3) { issues.push('energy 结构'); break; }
    if (num(en[0]) !== 0 && num(en[0]) !== 1) { issues.push('energy kind'); break; }
    if (num(en[1]) < 0 || num(en[2]) < 0) { issues.push('energy 帧'); break; }
  }
  // P4c / §2.3：可用性门槛 pr（[0,energyMin] / [1,statusIdx]）；
  // P3 v1 / §2.3：新增 [2,resIdx,min] 资源下限门槛与 [3,resIdx,delayFrames] 动作开始时清零。
  if (v.pr !== undefined) {
    if (!Array.isArray(v.pr)) issues.push('preconditions 结构');
    else for (const p of v.pr) {
      if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3)) { issues.push('preconditions 结构'); break; }
      const type = num(p[0]) | 0;
      if (type === 0) {
        if (!(Number(p[1]) > 0)) { issues.push('preconditions 能量门槛'); break; }
      } else if (type === 1) {
        const idx = Number(p[1]);
        if (!isInt(idx) || idx < 0 || (statusN && idx >= statusN)) { issues.push('preconditions 状态下标'); break; }
      } else if (type === 2) {
        const idx = Number(p[1]);
        if (!isInt(idx) || idx < 0) { issues.push('preconditions 资源下标'); break; }
        if (!(Number(p[2]) > 0)) { issues.push('preconditions 资源门槛'); break; }
      } else if (type === 3) {
        const idx = Number(p[1]);
        if (!isInt(idx) || idx < 0) { issues.push('preconditions 资源清零下标'); break; }
        if (!(Number(p[2]) >= 0)) { issues.push('preconditions 资源清零延迟'); break; }
      } else {
        issues.push('preconditions 类型'); break;
      }
    }
  }
  // P3 v1 / §1.2：特殊资源事件 sr 不做变体合法性校验（数据构建期负责结构；引擎在结算时对非法条目防御式跳过，
  // 避免一条坏数据让整个变体回退 C0/被移除）。

  if (v.stm !== null && v.stm !== undefined && !(num(v.stm) >= 0)) issues.push('stamina_cost');
  return issues;
}

// §5.9 的应用顺序：frames → animation_length/can_queue_after → input.release_frame →
// hitmarks（整表）→ effects（整表）→ cooldowns（整表）→ energy/stamina/airborne。
// 数据里的字段顺序来自提取器（可能是 hitmarks 在前），这里按固定顺序重排，保证“先帧后表”。
const TL_CONS_FIELD_RANK = {
  frames: 0,
  animation_length: 1, al: 1, can_queue_after: 2, cq: 2,
  'input.release_frame': 3, release_frame: 3,
  hitmarks: 4, hm: 4,
  // v0.23 / Q93：hxd 与 hitmarks 绑定（同组整表替换），必须排在 hitmarks 之后应用，避免被 hm 分支清掉。
  hxd: 4.5,
  effects: 5, ef: 5,
  efp: 5.5,
  cooldowns: 6, cd: 6,
  // P4c：charges 是“按技能整表替换”的充能次数上限（只对 E 生效；Q 恒为 1）
  charges: 6.5,
  // v0.26 / P4c：D4 special_resources 白名单追加（只追加资源事件，不替换 C0 的 sr 链；排在 charges 之后、energy 之前）
  srAdd: 6.8,
  energy: 7, en: 7, 'stamina_cost': 7, stamina: 7,
  particles: 8, pa: 8, airborne: 9, air: 9, status_contexts: 10, sc: 10,
};
function tlCoreConsFieldRank(field) {
  const f = String(field || '');
  if (Object.prototype.hasOwnProperty.call(TL_CONS_FIELD_RANK, f)) return TL_CONS_FIELD_RANK[f];
  return 100;
}
function tlCoreApplyConsChanges(target, changes) {
  // 按固定顺序应用；同名 from 校验只用于帧/动画/取消（保持逐级累积的链式语义），
  // hm/ef/cd/en 是整表替换：直接覆盖，绝不按元素合并。
  const ordered = changes.slice().sort((x, y) => tlCoreConsFieldRank(x.field) - tlCoreConsFieldRank(y.field));
  for (const ch of ordered) {
    const field = String(ch.field || '');
    const from = ch.from;
    const to = ch.to;
    if (field === 'frames') {
      if (tlCoreValueEqual(target.f, from)) target.f = Array.isArray(to) ? to.slice() : [];
    } else if (field === 'animation_length' || field === 'al') {
      if (tlCoreValueEqual(target.al, from)) target.al = Number(to) || 0;
    } else if (field === 'can_queue_after' || field === 'cq') {
      if (tlCoreValueEqual(target.cq, from)) target.cq = Number(to) || 0;
    } else if (field === 'input.release_frame' || field === 'release_frame') {
      target.rf = (to === null || to === undefined) ? null : (Number(to) || 0);
    } else if (field === 'hitmarks' || field === 'hm') {
      target.hm = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
      // v0.23 / Q93：hitmarks 整表替换 → 与之等长的 hxd 必须同步；数据侧同条 change 显式给了 hxd 就用它，
      // 否则清空（命座差分的 hm 是元组，没有 hitlag/ICD 数据；保留旧 hxd 会与新 hm 下标错位）。
      target.hxd = Array.isArray(ch.hxd)
        ? ch.hxd.map((x) => (Array.isArray(x) ? x.slice() : null))
        : [];
    } else if (field === 'hxd') {
      // v0.23 / Q93（数据代理约定）：命座差分整表替换 hitmarks 时追加 { field:'hxd', to:null } 显式清空；
      // to = null/undefined → null（= 逐 hit 无 hitlag/ICD 数据）；数组 → 逐项防御式复制。
      target.hxd = (to === null || to === undefined || !Array.isArray(to))
        ? null
        : to.map((x) => (Array.isArray(x) ? x.slice() : null));
    } else if (field === 'effects' || field === 'ef') {
      target.ef = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
      // v0.22 / v3.4：effects 是**整表替换**，efp（与 ef 等长的前提数组）必须同步替换。
      // 数据侧显式给了 efp 就用它；没给则清空（= 无前提，退化为旧行为，绝不因旧前提错位而误跳过）。
      target.efp = Array.isArray(ch.efp)
        ? ch.efp.map((one) => (Array.isArray(one) ? one.map((p) => (Array.isArray(p) ? p.slice() : p)) : null))
        : [];
    } else if (field === 'efp') {
      target.efp = (Array.isArray(to) ? to : []).map((one) => (Array.isArray(one) ? one.map((p) => (Array.isArray(p) ? p.slice() : p)) : null));
    } else if (field === 'cooldowns' || field === 'cd') {
      target.cd = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
    } else if (field === 'charges') {
      // P4c / §3.1：命座 charges 差分（整表替换语义）→ 变体级覆盖；1 表示回到单充能旧路
      const n = Number(to);
      target.chg = (isFinite(n) && n >= 1) ? (n | 0) : null;
    } else if (field === 'energy' || field === 'en') {
      target.en = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
    } else if (field === 'stamina_cost' || field === 'stamina') {
      target.stm = (to === null || to === undefined) ? null : Number(to);
    } else if (field === 'particles' || field === 'pa') {
      target.pa = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
    } else if (field === 'airborne' || field === 'air') {
      // v0.26 / P4c：D5 airborne 差分带 from（0=不腾空/1=SetAirborne/2=帧表窗口）；from 存在时做链式校验，避免错级应用
      if (from === undefined || from === null || tlCoreValueEqual(target.air, from)) target.air = Number(to) || 0;
    } else if (field === 'srAdd') {
      // v0.26 / P4c / D4：special_resources 白名单追加（只追加，不改 C0 的消耗链）；去重后按 (start, kind, resIdx) 排序
      if (!Array.isArray(target.sr)) target.sr = [];
      for (const t of (Array.isArray(to) ? to : [])) {
        if (!Array.isArray(t) || t.length !== 4) continue;
        const item = [Number(t[0]) | 0, Number(t[1]) | 0, Number(t[2]) | 0, Number(t[3]) || 0];
        if (!target.sr.some((s) => Array.isArray(s) && s[0] === item[0] && s[1] === item[1] && s[2] === item[2] && s[3] === item[3])) target.sr.push(item);
      }
      target.sr.sort((a, b) => (a[2] - b[2]) || (a[1] - b[1]) || (a[0] - b[0]));
    } else if (field === 'status_contexts' || field === 'sc') {
      target.sc = (Array.isArray(to) ? to : []).map((x) => (x || []).slice());
    }
    // 其余未知字段（special_resources 等）在构建期已进 TL_CONS_BLOCKED，运行时忽略。
  }
}

/**
 * 生成某角色在指定命座下的动作变体表（C0 帧表 + C1..Ck 差分逐级应用）。
 * @param {number[]} baseIndices TL_CHARS[key].actions（TL_ACTIONS 下标）
 * @param {string} key 角色键
 * @param {number} consLevel 0..6
 * @param {string[]} notes 诊断输出（原地追加）
 * @returns {object[]} 克隆后的变体数组
 */
function tlCoreBuildVariants(baseIndices, key, consLevel, notes) {
  const list = Array.isArray(baseIndices) ? baseIndices : [];
  const tlActions = (typeof TL_ACTIONS !== 'undefined' && Array.isArray(TL_ACTIONS)) ? TL_ACTIONS : [];
  const variants = [];
  const baseSnap = [];   // C0 快照：命座差分应用后字段非法时回退用（§5.9 第 4 条）
  for (const idx of list) {
    const src = tlActions[idx];
    if (!src || !src.a) continue;
    const c = tlCoreCloneVariant(src);
    variants.push(c);
    baseSnap.push(tlCoreCloneVariant(src));
  }
  const consTable = (typeof TL_CONS !== 'undefined' && TL_CONS) ? TL_CONS[key] : null;
  const level = tlCoreClamp(Number(consLevel) || 0, 0, 6);
  if (!consTable || level <= 0) return tlCoreAppendPlaceholderVariants(variants, key);
  const pushNote = (text) => { if (notes && text) notes.push(text); };
  for (let lv = 1; lv <= level; lv++) {
    const entries = consTable[String(lv)];
    if (!Array.isArray(entries) || !entries.length) continue;
    for (const entry of entries) {
      if (!entry || !entry.a) continue;
      const matches = [];
      for (let i = 0; i < variants.length; i++) if (variants[i].a === entry.a) matches.push(i);
      const ord = entry.v === undefined || entry.v === null ? 0 : Number(entry.v) | 0;
      if (entry.added) {
        const nv = tlCoreCloneVariant({
          c: key, a: entry.a, p: entry.p || '',
          ni: entry.ni === undefined ? (entry.a === 'attack' ? ord + 1 : 0) : entry.ni,
          al: entry.al, cq: entry.cq, f: entry.f, hm: entry.hm, ef: entry.ef, efp: entry.efp,
          cd: entry.cd, en: entry.en, pa: entry.pa, sc: entry.sc, air: entry.air, rf: entry.rf,
          stm: entry.stm,
        });
        nv.added = true;
        nv.consLevel = lv;
        if (!(nv.al > 0)) nv.al = 1;
        // 新增变体在数据里只带 al：帧表/取消帧按动画长度补齐（与构建期 state 的补法一致）
        if (!Array.isArray(nv.f) || nv.f.length !== 14) nv.f = new Array(14).fill(nv.al);
        if (!Number.isFinite(Number(nv.cq)) || Number(nv.cq) < 0) nv.cq = nv.al;
        variants.push(nv);
        continue;
      }
      const target = matches[ord] === undefined ? null : variants[matches[ord]];
      if (!target) {
        pushNote(`C${lv} 差分未找到目标变体（${entry.a}${entry.p ? '|' + entry.p : ''} v=${ord}），已跳过`);
        continue;
      }
      const changes = Array.isArray(entry.ch) ? entry.ch : [];
      if (!changes.length) {
        const inline = { field: entry.field, from: entry.from, to: entry.to };
        if (inline.field !== undefined) changes.push(inline);
        for (const k of ['al', 'cq', 'f', 'hm', 'ef', 'efp', 'cd', 'en', 'pa', 'sc', 'air', 'stm']) {
          if (entry[k] !== undefined) changes.push({ field: k, from: undefined, to: entry[k], efp: entry.efp });
        }
      }
      tlCoreApplyConsChanges(target, changes);
    }
    // §5.9 第 4 条：每级应用后校验；非法 → 该变体回退 C0（新增变体直接移除），并记录诊断
    for (let i = 0; i < variants.length; i++) {
      const issues = tlCoreVariantIssues(variants[i]);
      if (!issues.length) continue;
      const bad = variants[i];
      if (bad.added) {
        variants.splice(i, 1);
        i--;
        pushNote(`C${lv} 应用后新增变体（${bad.a}）字段非法（${issues.join('、')}），已移除`);
      } else if (i < baseSnap.length) {
        variants[i] = tlCoreCloneVariant(baseSnap[i]);
        pushNote(`C${lv} 应用后 ${bad.a} 字段非法（${issues.join('、')}），已回退 C0 帧表`);
      }
    }
  }
  return tlCoreAppendPlaceholderVariants(variants, key);
}

/**
 * v0.37：只读 TL_PLACEHOLDER.actions[key]（独立凑数层；不修改 TL_ACTIONS/TL_CHARS/TL_HOLD/
 * TL_CHARGE_HOLD/TL_META，也不被 ACTION_TIMING_DATA 参考表生成器读取）。
 * 仅当该角色该动作族没有真实变体时追加；真实数据永远优先，未来真实数据补齐后整个族自动跳过凑数。
 */
function tlCoreAppendPlaceholderVariants(variants, key) {
  if (!Array.isArray(variants)) return variants;
  const ph = (typeof TL_PLACEHOLDER !== 'undefined' && TL_PLACEHOLDER && TL_PLACEHOLDER.actions && TL_PLACEHOLDER.actions[key]);
  if (!Array.isArray(ph) || !ph.length) return variants;
  const realFamilies = new Set(variants.map((v) => v && v.a).filter(Boolean));
  for (const src of ph) {
    if (!src || !src.a || realFamilies.has(src.a)) continue;
    const v = tlCoreCloneVariant(src);
    v.c = key;
    variants.push(v);
  }
  // 预留扩展点：后续 linked-charge 规则只可在此挂带 v.placeholder（kind=timing-approx）的合成变体；
  // 本轮无联动数值，默认 hook 原样返回。实现方须保证不改真实 variants。
  if (typeof tlCorePlaceholderLinkedChargeHook === 'function') {
    const hooked = tlCorePlaceholderLinkedChargeHook(variants, key);
    if (Array.isArray(hooked)) return hooked;
  }
  return variants;
}

/**
 * v0.37 预留 hook（linked-charge 后续对接点；对应 TL_PLACEHOLDER.linkedCharge）。
 * 参数：variants = 已含真实变体 + 合成时序变体的完整数组；key = 编辑器中文角色名。
 * 约束：只处理 v.placeholder && v.placeholder.kind==='timing-approx' 的合成 charge；
 *       不得改真实行，不得复制真实施主效果/技能数值；本轮保持原样（仅时序层）。
 */
function tlCorePlaceholderLinkedChargeHook(variants, key) {
  void key;
  return variants;
}

/**
 * v0.37 / linked-charge：动作轴预览专用联动规则（仅作用于带 placeholder.kind=timing-approx 的合成
 * charge，绝不改真实变体/真实表，也不写入状态、伤害或元素反应）。
 *
 * 本轮用户最终口径只实现能观察到的那一项：
 *   · 娜维娅：合成旋转重击起手时，若既有状态 navia-a1-dmg（E 后 240f＝4s）激活，则本次合成动作
 *     全程展示为岩元素，并标注天赋「不明流通渠道」固定的 +40% 增伤预览；窗口读取现有真实状态，
 *     不另造计时器/状态。无状态或到期后仍为物理，不借用时序施主诺艾尔的技能/元素/数值。
 *   · 雷泽：只有时序 pr 预选 guard（无联动标记）；迪卢克/北斗/卡维/迪希雅本轮无合成行，不建规则。
 *
 * snapshot='action-start' 与 gcsim 对真实普攻/重击附魔的 Snapshot 口径一致：起手冻结，动作中途状态
 * 到期也不把同一动作的后段命中改回物理；是否激活只在动作真正起手时判定。
 */
const TL_PREVIEW_LINKED_CHARGE_RULES = Object.freeze({
  '娜维娅': Object.freeze({
    ruleId: 'navia-a1',
    label: '不明流通渠道（A1）',
    statusKey: 'navia-a1-dmg',
    action: 'charge',
    element: 'geo',
    elementId: 6,
    bonusPct: 40,
    snapshot: 'action-start',
  }),
});

/* ---------------- Game World ---------------- */

class TLWorld {
  /**
   * @param {object} opts
   * @param {Array} opts.chars [{ key, slot, cons, er, energyStartPct, hpMax, name?, el?, wp?, rarity?, def? }]
   * @param {object} opts.settings 已归一化设置
   * @param {number} [opts.seed]
   * @param {object} [opts.rec] { emit(type, tMs, payload) }
   * @param {boolean} [opts.keyMacroGate] v0.44：开启用户指定的全局 25ms 原始输入 FIFO（沿用旧选项名；默认 false；tlSimulate 开启）
   */
  constructor(opts) {
    opts = opts || {};
    this.settings = opts.settings || {};
    this.seed = (Number(opts.seed) || 0) >>> 0;
    this.rng = tlCoreMulberry32(this.seed);
    this.rec = opts.rec && typeof opts.rec.emit === 'function' ? opts.rec : new TLRecorder();
    this.teamSize = 4;
    // 场景（§5.3 / §5.4 R-E7）：worldboss 下敌人永不被击败、不转火、不采样转火间隔；
    // domain 只影响 Scheduler 的战斗结束检测（引擎侧无差异），overworld 为常规刷怪。
    this._scene = String((this.settings && this.settings.scene) || 'overworld');

    this._ms = 0;
    this._frame = 0;
    this._sched = [];
    this._seq = 0;
    this._actionSeq = 0;      // v0.12：动作序号（HitLaunch/Hit/轴聚合按 actionId 归属动作段）
    this._statusToken = 0;
    this._inputToken = 0;
    this._chargeToken = 0;    // P4c：多充能回补事件的作废令牌（R-H4 回滚用）
    this._noteSeen = new Set();
    this._noteCount = 0;

    // 状态键 → 下标（status_contexts 过滤用）
    this._statusKeyIndex = new Map();
    const statusKeys = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS)) ? TL_STATUS_KEYS : [];
    statusKeys.forEach((k, i) => this._statusKeyIndex.set(k, i));
    this._statusMeta = (typeof TL_STATUSES !== 'undefined' && TL_STATUSES) ? TL_STATUSES : {};
    this._kinds = (typeof TL_KINDS !== 'undefined' && Array.isArray(TL_KINDS)) ? TL_KINDS : ['status', 'icd', 'modifier', 'gadget', 'shield', 'construct'];
    this._ops = (typeof TL_OPS !== 'undefined' && Array.isArray(TL_OPS)) ? TL_OPS : ['added', 'refreshed', 'spawned', 'overridden', 'created'];
    this._abilities = (typeof TL_ABILITIES !== 'undefined' && Array.isArray(TL_ABILITIES)) ? TL_ABILITIES : [];
    this._elements = (typeof TL_ELEMENTS !== 'undefined' && Array.isArray(TL_ELEMENTS)) ? TL_ELEMENTS : [];

    const consNotes = [];
    this.chars = (opts.chars || []).map((c, i) => this._makeChar(c, i, consNotes));
    // v0.29：希诺宁 A1「四境之约」的 samplersConverted = 队伍除希诺宁外火/水/冰/雷角色数
    // （xilonen/xilonen.go:49-62 Init()；编辑器元素号 1冰/2火/3水/4雷）。构造期一次性算好（源码 Init 同样一次性）。
    // 只在 A1 命中规则里作为门控（≥2 才触发 +35/清点）；<2 的 +30% 普攻/下落增伤与采样器减抗不建模。
    for (const x of this.chars) {
      if (String(x.key) !== '希诺宁' && String(x.name) !== '希诺宁' && String(x.gk) !== 'xilonen') continue;
      x.samplersConverted = this.chars.filter((o) => o !== x && [1, 2, 3, 4].indexOf(Number(o.el) | 0) >= 0).length;
    }
    // v0.27：命座/充能数据说明是静态说明（构造时 t=0），不属于某个时间轴时刻 → noTime
    for (const n of consNotes) this._worldNote('info', n, { noTime: true });

    this.teamSize = Math.max(1, this.chars.length);
    this._foregroundSlot = tlCoreClamp((Number(this.settings.startSlot) || 1) - 1, 0, Math.max(0, this.chars.length - 1));

    // 换人状态 / 敌人
    this._swapPending = null;
    this._held = new Map();       // key -> { frame, token }
    // v0.43-4：BGI 侧 InputChannelBase._pressed 的镜像（ReleaseAll 的成员来源），与 world._held 独立。
    // v0.44：在输入“到达发射器”时按 BGI KeyDown/KeyUp/KeyPress 的记账顺序更新；即使队列容量拒绝，BGI pressed 仍已变。
    this._macroPressed = new Map();
    // v0.44：全局原始输入发射队列。opt-in，默认关保留直测物理按键的旧回归。
    // 旧 v0.42 同键 50ms 直接丢弃器已删除；不再按 key 维护 lastMs。
    this._inputQueue = opts.keyMacroGate === true ? {
      enabled: true,
      policy: TL_INPUT_QUEUE_POLICY,
      pending: [],              // 已接纳、但发射时刻晚于当前到达时刻的原始事件（严格按 emitMs 递增）
      lastEmitMs: null,         // 已预约/已发射的最后一个原始事件时刻
      lastTapStartMs: null,     // 上一次被接纳的 tap 的 Down 发射时刻
      issued: 0, dropped: 0,    // 逻辑键指令：被接纳 / 因容量整条拒绝（tap 只算一条；releaseAll 按每键 Up 算）
      rawAccepted: 0, rawRejected: 0,
      byKey: new Map(), drops: [], admissions: [], rawEvents: [],
      nextRawSeq: 0, nextAdmissionSeq: 0, admissionsOmitted: 0, rawEventsOmitted: 0, lastAdmission: null,
    } : null;
    this._keyMacroGate = null;  // v0.44 不再使用；保留属性仅避免旧直测分支的空检查引用报错
    this._holdProbe = new Map();  // key -> token（按住 LMB 满 200ms 转重击/瞄准）
    this._buffer = null;          // 预输入缓冲（R-I5）
    // v0.28：长按动态阶段（按下不预选；到阶段 entry 且仍按住 → 晋升；非最大档在真实松开时按 shift 结算）
    this._hold = null;
    // v0.36：按住移动键跨动作延续——按下被接受（立即起走 / 进预输入缓冲）后仍按住时记录；
    // 被其它动作打断后到新动作的 to_walk 窗口（或自然结束）再提交 walk；松键（keyup）即清除待提交。
    this._moveHold = null;
    // v0.39：夏洛蒂 E 长按构图移动的静默状态 + 剩余接近时间慢速区间（绝对毫秒，跨重生/回拨纯积分）。
    this._charlotteHold = null;
    this._charlotteSlowIntervals = [];
    this._staminaFrame = 0;
    this._lastEnemyAttackFrame = null;
    // v0.24 / Q98：冻结附着状态（{startFrame, durability, frames}；null = 没有生效中的冻结）。
    // 只用于敌人攻击后移，不参与反应伤害 / 元素量；转火 / 重生时清空（_checkEnemyKill）。
    this._enemyFreeze = null;
    this._enemySpawnMs = 0;
    this._enemyTransferMs = this._sampleTransferMs();
    this._enemyKills = 0;
    // 敌人掉球表（§4.4）：由 monster.dm.go 的 HpDrop 反推的近似值（史莱姆+丘丘人）。
    // 数据缺失时完全禁用（不影响其它机制）；小数期望用独立 RNG 转概率，不扰动世界主 RNG 序列。
    this._enemyDrops = (typeof TL_ENEMY_DROPS !== 'undefined' && TL_ENEMY_DROPS
      && Array.isArray(TL_ENEMY_DROPS.perKill) && TL_ENEMY_DROPS.perKill.length) ? TL_ENEMY_DROPS : null;
    this._enemyDropRng = tlCoreMulberry32(((this.seed ^ 0x9E3779B9) >>> 0));
    // v0.43-5 / 流浪者 A4：gcsim makeA4CB 每次合格命中抽 Core.Rand.Float64()；用seed派生的独立
    // Mulberry32流，确定性可复现且不消耗世界主RNG（不影响输入延迟/敌人等既有随机序列）。
    this._wandererA4Rng = tlCoreMulberry32(((this.seed ^ 0x57414E34) >>> 0));
    // v0.23 / Q93 + Q94：世界级机制统计（Lead 接摘要用；默认全 0，旧行为等价）。
    //   hitlagCount / hitlagFrames = 实际施加的 hitlag 次数 / 累计冻结帧；missCount = 落空 hit 数。
    // v0.23 / Q92：追加元素反应统计（reactions byType/bySource/total、rxMechApplied / rxMechSkipped、
    // 双雷微粒、效果 tick、各元素附着到期次数）。
    this.tlStats = {
      hitlagCount: 0, hitlagFrames: 0, missCount: 0,
      // v0.24 / Q98：冻结 / 超载对敌人攻击的后移统计（供摘要 / UI 只读；无反应时保持 0）。
      //   enemyAttackDelayCount      = 实际被后移的 EnemyAttack 次数（在 _onEnemyAttack 结算时累加）
    //   enemyAttackFrozenFrames    = 结算时累计的冻结后移帧（与 summary / 轴摘要同口径：只统计已 emit 的 EnemyAttack）
    //   enemyAttackOverloadFrames  = 结算时累计的超载后移帧（每 1000ms = 60 帧；同上）
      //   enemyFreezeCount           = 冻结反应触发次数（Reaction 事件发出即计）
      //   enemyOverloadDelayCount    = 超载反应触发次数（同上；两者与轴摘要从事件流统计的口径一致）
      enemyAttackDelayCount: 0, enemyAttackFrozenFrames: 0, enemyAttackOverloadFrames: 0,
      enemyFreezeCount: 0, enemyOverloadDelayCount: 0,
      reactions: { byType: {}, bySource: {}, total: 0, suppressed: 0 },
      // TL_RX_MECH 可执行 kind 的生效次数（Lead 接摘要用）
      rxMechApplied: { byKind: {}, total: 0 },
      // TL_RX_MECH 跳过统计：非时序 kind（byKind）/ 门控（gated）/ 前置条件无法解析 / 执行失败原因
      rxMechSkipped: {
        totalRules: 0, matched: 0,
        byKind: {}, total: 0,
        gated: { cons: 0, onField: 0, icd: 0, precondition: 0 },
        precondUnknown: 0, execFailed: { byReason: {}, total: 0 },
        lowConfidenceApplied: 0, nightsoulGained: 0,
      },
      electroResonanceParticles: 0,
      rxEffectTicks: 0,
      // v0.26 / Q108：tick 列表（TL_ELEM_APP.tickOffsets）结算诊断：
      // rxTicksAtEnd = 命中帧 == 状态到期帧（offset==duration，含末跳，如万叶 Q 527 / 欧洛伦 540）；
      // rxTicksAfterEnd = 命中帧 > 到期帧（base==dur + travel，如菲谢尔 Q 610 / 艾斯科菲耶 1323 / 久岐忍 722）；
      // rxActionTicks = action_start 列表（瑶瑶 Q 月桂 / 梦见月 Q 零余果）按动作起手帧排期并结算的次数。
      rxTicksAtEnd: 0, rxTicksAfterEnd: 0, rxActionTicks: 0,
      auraExpired: 0,
      // v0.25 / D20：TL_ELEM_APP 动态吸收元素（Kazuha Q / Lynette BogglecatBox）的检查 / 命中 / 跳过计数
      rxAbsorbChecks: 0, rxAbsorbHits: 0, rxDynamicSkipped: 0,
      // v0.26 / P2：q-ready 截图帧快照（捕获条目数 / 缓存命中 / 无快照退回现场求值次数；诊断与测试用）
      qReadySnapCaptured: 0, qReadySnapHits: 0, qReadySnapMisses: 0,
  // v0.25 / Q102：持续腾空（夜魂加持 / NS 结束后的下落阶段）拒绝换人的次数（诊断；不产生 SwitchStart）
  switchRejected: 0,
  // v0.26 / Q105：换人窗口内原前台进入受击硬直而取消换人的次数（诊断；不产生 SwitchEnd）
  switchCanceled: 0,
    };
    // v0.26 / P2：q-ready 截图快照缓存（见 qReadyDetail / snapshotQReady）：
    //   _qReadySnaps    frame → Map(角色 key → qReadyDetail 结果)
    //   _qReadySnapObjs frame → snapshotQReady 返回的快照对象（同帧重复调用返回同一份）
    this._qReadySnaps = new Map();
    this._qReadySnapObjs = new Map();
    // v0.23 / Q92（R-RX1–R-RX9）：元素反应状态（每敌人一个；转火/重生走 tlRxResetEnemy）。
    // 模块缺失时 `_rx = null`，`_rxReady()` 恒 false → 所有接线点自动跳过（旧行为逐帧一致）。
    this._rx = (typeof tlRxCreateState === 'function') ? tlRxCreateState() : null;
    this._rxElemAppCache = undefined;         // TL_ELEM_APP 索引（懒构建：statusKey → 条目列表）
    this._rxAbsorb = new Map();               // v0.25 / D20：动态吸收记录（`char|status|entryIdx` → {token, element, …}）
    // v0.26 / Q108：自然到期后的末跳/飞行命中宽限表：gateKey → { charKey, statusKey, endFrame, maxFrame }。
    // 只有“状态本身自然到期（effectRemove reason=expire）”才登记；提前移除（吸收/重击/换人/规则删除）与刷新
    // 不登记 → 旧 tick 仍按 token 失配作废。gateKey = 状态实例 token（普通）或刷新链 chainKey（白朮护盾链）。
    this._rxExpiredTicks = new Map();
    this._rxMechCache = undefined;            // TL_RX_MECH 索引（懒构建：char → 规则列表）
    this._rxMechIcd = new Map();              // 规则级 ICD：`${ruleIdx}|${charKey}` → 结束帧
    this._rxStatusTokenKnownCache = null;     // 前置条件状态 token 是否存在于状态字典（缓存）
    this._rxElectroOn = undefined;            // 双雷共鸣（队伍 ≥2 雷）懒判定
    this._rxElectroIcdUntil = 0;              // 双雷雷微粒 5s/300f ICD
    // v0.23 / Q94（R-A20）：“剩余接近时间”标量用**独立 RNG 流**采样——绝不扰动世界主 RNG 的取数次数
    // （既有逐帧回归依赖 this.rng 序列；世界BOSS/秘境恒 0 且不消耗 rng）。
    this._approachRng = tlCoreMulberry32(((this.seed ^ 0x5F3759DF) >>> 0));
    this._enemyApproachInitMs = 0;      // 本只敌人生成时采样的初始剩余接近时间（ms）
    this._enemyApproachSpawnMs = 0;     // 采样锚点（敌人（重）生成时刻，ms）
    this._enemyApproachRemainMs = 0;    // 当前剩余接近时间（advanceTo 按 ms 差递减；只读查询见 _approachRemainMs）
    this._enemyApproachAtMs = 0;        // 上次递减到的模拟时刻（ms）
    this._initEnemyApproach();
    this._death = null;
    this.eCdResetCount = 0;
    // 世界BOSS：场上只有一个不会被击败的敌人；转火间隔只取平均值用于掉球表。
    // 敌人 HP 仍按线性规则下降到 0，但不会产生 EnemyKill、不会重生/转火（enemy().alive 恒 true）。
    if (this._scene === 'worldboss') {
      // v0.27：场景说明（开场说明）不属于某个时间轴时刻 → noTime
      this._noteOnce('scene-worldboss', 'info',
        '世界BOSS：敌人不会被击败、不转火；转火间隔只取平均值（不采样）供未来掉球表使用，敌人 HP 仍可降到 0', { noTime: true });
    }

    // 第一次敌人攻击：t0 + 1s + 首个采样 interval（Q33 / D4，§5.8.1）。
    // 先采样一次 interval，并把本次 interval 作为第一次攻击的伤害依据（不再固定按 1s 算成 7%）。
    const firstIntervalMs = this._sampleAttackIntervalMs();
    this._firstEnemyIntervalMs = firstIntervalMs;
    this._schedule(
      Math.round((TL_ENEMY_FIRST_ATTACK_MS + firstIntervalMs) * 60 / 1000),
      'enemyAttack', { intervalMs: firstIntervalMs });
  }

  /* ================= 时间推进 ================= */

  get ms() { return this._ms; }
  get frame() { return this._frame; }

  /** 推进到 tMs（事件在 t < tMs 时处理；最终时钟落在 tMs） */
  advanceTo(tMs) {
    const target = Math.max(0, Math.round(Number(tMs) || 0));
    if (target <= this._ms) {
      this._ms = Math.max(this._ms, target);
      this._frame = tlCoreFrameOf(this._ms);
      return;
    }
    for (;;) {      const ev = this._sched[0];
      if (!ev || ev.tMs >= target) break;
      this._sched.shift();
      if (ev.dead) continue;
      // R-H15/D16：标记“已处理”——动作被取消时只作废**尚未处理**的待办事件（同帧但还没轮到的事件也要作废，
      // 否则同一帧先起手、后换人时，起手帧排期的 CooldownStart 会残留成“被取消的 E 仍有 CD”）。
      ev.done = true;
      this._ms = ev.tMs;
      this._frame = ev.frame;
      this._approachAdvanceTo(ev.tMs);   // v0.23 / Q94（R-A20）：按事件时刻递减“剩余接近时间”
      this._run(ev);
    }
    this._ms = target;
    this._frame = tlCoreFrameOf(target);
    this._approachAdvanceTo(target);
    this._staminaTo(this._frame);
  }

  advanceMs(dtMs) { this.advanceTo(this._ms + Math.max(0, Math.round(Number(dtMs) || 0))); }

  /* ================= 输入（BGI 侧调用；都在“游戏收到”的帧生效：入队时刻 +2 帧，R-I1） ================= */

  // v0.27：返回排期事件。v0.44 起有队列时返回的是“到达发射器”的事件句柄。
  queueTap(key, atMs) { return this._scheduleInput('inputTap', key, atMs, null); }
  /** v0.27 / P1：extra 可带 `forceAction`（'charge'/'aim'）——BGI 特化重击（那维莱特/恰斯卡/桑多涅）的专用按键节拍，
   *  动作轴恒为 charge（恰斯卡 aim），不受 LMB 长按阈值表改判；缓冲放行时保留该强制动作。 */
  queueDown(key, atMs, extra) { return this._scheduleInput('inputDown', key, atMs, extra || null); }
  queueUp(key, atMs) { return this._scheduleInput('inputUp', key, atMs, null); }
  /**
   * v0.44：成对自动 hold（BGI KeyDown → Sleep(H) → KeyUp）。H 必须从 Down 的**实际原始发射时刻**起算；
   * 若把 Up 当作 atMs+H 的普通绝对到达，它会被前面25ms槽位推迟的 Down 缩短按住时间，故单列此接口。
   * 返回可传给 cancelHold 的句柄（桑多涅提前结束时取消尚未到期的上界 Up）；取消不占容量、不计拒绝。
   */
  queueHold(key, atMs, holdMs, extra) {
    const numAt = Number(atMs); const at = Number.isFinite(numAt) ? numAt : 0;
    const h = Number(holdMs); const duration = Number.isFinite(h) ? Math.max(0, h) : 0;
    const canon = tlCoreMacroCanonKey(key);
    const safeExtra = Object.assign({}, extra || {});
    if (safeExtra.upFrame !== undefined) delete safeExtra.upFrame;
    if (!this._inputQueue) {
      // 未开队列的直测：旧语义，Down at+2帧；Up 在 at+duration+2帧。
      const down = this._scheduleInput('inputDown', canon, at, safeExtra);
      const up = this._scheduleInput('inputUp', canon, at + duration, null);
      return { hold: true, dead: false, done: false, downEvent: down, upEvent: up, cancel() { if (!up.done) up.dead = true; this.dead = true; } };
    }
    const handle = {
      hold: true, dead: false, done: false, key: canon, atMs: at, holdMs: duration,
      cancelled: false, arrivalEvent: null, upEvent: null, downEmitMs: null, upDueMs: null,
    };
    handle.arrivalEvent = this._schedule(Math.ceil(at * 60 / 1000), 'inputArrival', {
      requestKind: 'inputHold', key: canon, issueMs: at, extra: safeExtra, holdHandle: handle,
    });
    return handle;
  }

  /** 作废一个自动 hold 尚未到期的上界 Up（以及尚未到达的 Down 到达事件）；已发出的原始事件不回收。 */
  cancelHold(handle) {
    if (!handle || !handle.hold) return false;
    if (handle.cancelled || handle.dead) return false;
    handle.cancelled = true; handle.dead = true;
    if (handle.arrivalEvent && !handle.arrivalEvent.done) handle.arrivalEvent.dead = true;
    if (handle.upEvent && !handle.upEvent.done) handle.upEvent.dead = true;
    return true;
  }

  _scheduleInput(kind, key, atMs, extra) {
    const numAt = Number(atMs);
    const issueMs = Number.isFinite(numAt) ? numAt : 0;
    // v0.32：调用方只能随按键携带“按下当刻已知”的信息；upFrame 是过去旧接口用来预告未来 keyup 的通道，
    // 在真实 keyup 到达前就把它当作已松开会让未来信息决定当前缓冲/取消判定。这里直接剥离；松开状态只由
    // 已处理的 inputUp 写入 releaseFrame。
    const safeExtra = (extra && typeof extra === 'object') ? Object.assign({}, extra) : {};
    if (Object.prototype.hasOwnProperty.call(safeExtra, 'upFrame')) delete safeExtra.upFrame;
    const canon = tlCoreMacroCanonKey(key);
    if (!this._inputQueue) {
      // 未开启简化模型：保持直接按原时刻 +2 帧送入 World 的低层直测接口。
      return this._schedule(tlCoreFrameOf(issueMs) + 2, kind,
        Object.assign({ key: canon, issueMs }, safeExtra));
    }
    // v0.44：atMs 是 BGI 发出这条逻辑键指令的时刻（也是它到达发射队列的时刻）。
    // 未来 Up（调用方提前预约）不是现在入队：在 issueMs 对应的到达事件才真正参与容量/发射。
    // 返回到达事件句柄，保留“作废尚未到达的上界 keyup”能力（桑多涅提前松键）。
    const arrivalFrame = Math.ceil(issueMs * 60 / 1000);
    return this._schedule(arrivalFrame, 'inputArrival', { requestKind: kind, key: canon, issueMs, extra: safeExtra });
  }

  /* ================= v0.44：全局原始输入 FIFO ================= */

  /** 到达时先结算发射时刻不晚于到达时刻的旧原始事件；它们在本次准入前已不占“排队中”名额。 */
  _inputQueueSettle(atMs) {
    const q = this._inputQueue;
    if (!q) return;
    while (q.pending.length && q.pending[0].emitMs <= atMs) {
      const e = q.pending.shift();
      e.emitted = true;
    }
  }

  _inputQueueKeyStat(key) {
    const q = this._inputQueue;
    const k = key || 'UNKNOWN';
    let b = q.byKey.get(k);
    if (!b) {
      b = { issued: 0, dropped: 0, lastArrivalMs: null,
        rawDownAccepted: 0, rawUpAccepted: 0, rawRejected: 0 };
      q.byKey.set(k, b);
    }
    return b;
  }

  _inputQueueRaw(key, requestKind, rawSide, logicalKind, issueMs, pendingBefore, info) {
    const q = this._inputQueue;
    const b = this._inputQueueKeyStat(key);
    const rec = Object.assign({
      rawSeq: q.nextRawSeq++, key, requestKind, side: rawSide, logicalKind,
      issueMs, accepted: true, emitMs: null, acceptedFrame: null, pendingBefore,
    }, info || {});
    if (q.rawEvents.length < q.policy.rawEventSampleLimit) q.rawEvents.push(rec);
    else q.rawEventsOmitted++;
    if (!rec.accepted) {
      q.rawRejected++; b.rawRejected++;
    } else if (rawSide === 'up') {
      q.rawAccepted++; b.rawUpAccepted++;
    } else {
      q.rawAccepted++; b.rawDownAccepted++;
    }
    return rec;
  }

  _inputQueueReject(req, key, kind, pending, limit, b) {
    const q = this._inputQueue;
    q.dropped++;
    const rej = {
      seq: q.nextAdmissionSeq++, key, requestKind: req.requestKind, kind,
      issueMs: req.issueMs, pendingBefore: pending, limit, accepted: false, reason: 'queue-full', rawSeqs: [],
    };
    q.lastAdmission = rej;
    if (q.admissions.length < q.policy.admissionSampleLimit) q.admissions.push(rej);
    else q.admissionsOmitted++;
    if (b) b.dropped++;
    if (q.drops.length < q.policy.dropSampleLimit) q.drops.push({
      key, kind, issueMs: req.issueMs, pendingBefore: pending, limit, reason: 'queue-full',
    });
    return rej;
  }

  /**
   * 接纳并排定一条已到达的逻辑指令。
   * - tap（含数字键切人）：作为整体只检查一次容量；pending 未达门限时 Down+Up 两枚原始事件一起入队。
   * - Down：容纳一枚 Down；其 Up 是未来另一次到达时再准入的独立松开尝试。
   * - Up：按释放门限准入；被拒就是没有发出这次释放（World 可能仍按住，正是输入残留候选）。
   */
  _inputQueueOffer(req, key, kind, logicalKind, rawEvents, extra) {
    const q = this._inputQueue;
    const at = req.issueMs;
    this._inputQueueSettle(at);
    const isRelease = kind === 'up';
    const limit = isRelease ? q.policy.releasePendingLimit : q.policy.nonReleasePendingLimit;
    const pending = q.pending.length;
    const b = this._inputQueueKeyStat(key);
    const admission = {
      key, requestKind: req.requestKind, kind,
      issueMs: at, pendingBefore: pending, limit, accepted: false, rawSeqs: [],
    };
    if (pending >= limit) {
      const rej = this._inputQueueReject(req, key, kind, pending, limit, b);
      admission.seq = rej.seq;
      admission.reason = rej.reason;
      // 被拒的逻辑指令没有“原始事件被接纳”；仍为每个原始 Down/Up 留审计记录。
      for (const r of rawEvents) {
        const rr = this._inputQueueRaw(key, req.requestKind, r.logicalKind, logicalKind, at, pending,
          { accepted: false, reason: 'queue-full' });
        admission.rawSeqs.push(rr.rawSeq);
      }
      // 补全上面 reject 返回的同一审计对象（即使已超过样例上限被省略，也不覆盖旧样例）。
      rej.rawSeqs = admission.rawSeqs;
      return false;
    }
    // 为整条逻辑指令分配发射时刻：每个原始事件至少相隔 25ms；tap 的 Down 距上一个 tap Down 至少 50ms。
    // 单条指令的原始事件原子连续预约：tap 的 Up 紧跟本 Down +25，后到指令只能排在其后。
    let prevEmit = null;
    const pendingRefs = [];
    for (const r of rawEvents) {
      let emit;
      if (prevEmit !== null) {
        emit = prevEmit + q.policy.rawEventSpacingMs;
      } else {
        emit = q.lastEmitMs === null ? at : Math.max(at, q.lastEmitMs + q.policy.rawEventSpacingMs);
        if (kind === 'tap' && r.logicalKind === 'down' && q.lastTapStartMs !== null) {
          emit = Math.max(emit, q.lastTapStartMs + q.policy.tapSpacingMs);
        }
      }
      prevEmit = emit;
      q.lastEmitMs = emit;
      if (kind === 'tap' && r.logicalKind === 'down') q.lastTapStartMs = emit;
      const rawRec = this._inputQueueRaw(key, req.requestKind, r.logicalKind, logicalKind, at, pending,
        { emitMs: emit, acceptedFrame: tlCoreFrameOf(emit) + 2 });
      const entry = {
        rawSeq: rawRec.rawSeq, key, side: r.logicalKind, logicalKind,
        requestKind: req.requestKind, arrivalMs: at, emitMs: emit,
        acceptedFrame: rawRec.acceptedFrame, extra: extra || null,
        emitted: false, rawRec,
      };
      q.pending.push(entry);
      pendingRefs.push(entry);
    }
    q.issued++;
    b.issued++;
    b.lastArrivalMs = at;
    admission.seq = q.nextAdmissionSeq++;
    admission.accepted = true;
    admission.emitMs = pendingRefs.map((p) => p.emitMs);
    admission.acceptedFrame = pendingRefs.map((p) => p.acceptedFrame);
    admission.rawSeqs = pendingRefs.map((p) => p.rawSeq);
    q.lastAdmission = admission;
    if (q.admissions.length < q.policy.admissionSampleLimit) q.admissions.push(admission);
    else q.admissionsOmitted++;
    // 原始事件实际发射时刻到后，才按 emitMs 对应的接受帧 +2 进入 World 输入语义。
    for (const p of pendingRefs) {
      const rawKind = p.side === 'down' ? 'rawInputDown' : 'rawInputUp';
      p.handle = this._schedule(p.acceptedFrame, rawKind, {
        key: p.key, side: p.side, logicalKind: p.logicalKind, requestKind: p.requestKind,
        issueMs: p.arrivalMs, emitMs: p.emitMs, rawSeq: p.rawSeq,
        extra: p.extra || null,
      });
    }
    return true;
  }

  _onInputArrival(d) {
    const q = this._inputQueue;
    if (!q) return;
    const at = Number.isFinite(d.issueMs) ? d.issueMs : this._ms;
    const req = { requestKind: d.requestKind, issueMs: at, extra: d.extra || {} };
    const kind = d.requestKind;
    if (kind === 'releaseAll') {
      // BGI ReleaseAll：在到达时快照并清空 BGI pressed；每键的 Up 是独立松开尝试，均受释放门限约束。
      const keys = Array.from(this._macroPressed.keys());
      this._macroPressed.clear();
      for (const k of keys) {
        this._inputQueueOffer(req, k, 'up', 'up', [{ logicalKind: 'up' }], null);
      }
      return;
    }
    if (kind === 'inputUp') {
      const k = d.key;
      this._macroPressed.delete(k); // KeyUp 在注入前已清 BGI pressed（即使容量拒绝也不回滚）
      this._inputQueueOffer(req, k, 'up', 'up', [{ logicalKind: 'up' }], null);
      return;
    }
    if (kind === 'inputDown') {
      const k = d.key;
      this._macroPressed.set(k, true); // BGI KeyDown 已记 pressed（后端容量拒绝不影响这层）
      this._inputQueueOffer(req, k, 'down', 'down', [{ logicalKind: 'down' }], d.extra || null);
      return;
    }
    if (kind === 'inputHold') {
      const k = d.key;
      const h = d.holdHandle;
      if (h && h.cancelled) return;
      this._macroPressed.set(k, true);
      const ok = this._inputQueueOffer(req, k, 'down', 'down', [{ logicalKind: 'down' }], d.extra || null);
      const adm = q.lastAdmission;
      // 自动松开：Down 被接纳时以它实际预约的原始发射时刻 + H 为到期；Down 被容量拒绝时仍按 BGI 的 Delay 到期尝试释放。
      const base = ok && adm && adm.emitMs && adm.emitMs.length ? adm.emitMs[0] : at;
      const due = base + (h ? h.holdMs : 0);
      if (h) { h.downEmitMs = ok ? base : null; h.upDueMs = due; }
      const upEv = this._schedule(Math.ceil(due * 60 / 1000), 'inputAutoRelease', {
        key: k, issueMs: due, holdHandle: h || null,
      });
      if (h) {
        h.upEvent = upEv;
        if (h.cancelled) upEv.dead = true;
      }
      return;
    }
    if (kind === 'inputTap') {
      const k = d.key;
      this._macroPressed.delete(k); // KeyPress/ButtonClick 先 SetPressed(false)
      this._inputQueueOffer(req, k, 'tap', 'tap',
        [{ logicalKind: 'down' }, { logicalKind: 'up' }], null);
      return;
    }
    if (kind === 'inputSwap') {
      const slot = Number(d.extra && d.extra.slot) | 0;
      const valid = slot >= 0 && slot < this.chars.length;
      if (!valid) {
        // 保留直连接口语义：无效槽位不是物理按键，按旧路径在 +2 帧交给 _onSwapInput。
        this._schedule(tlCoreFrameOf(at) + 2, 'rawSwapDirect', { slot });
        return;
      }
      const k = String(slot + 1);
      this._macroPressed.delete(k);
      this._inputQueueOffer(req, k, 'tap', 'swap',
        [{ logicalKind: 'down' }, { logicalKind: 'up' }], { slot });
    }
  }

  _inputQueueStats() {
    const q = this._inputQueue;
    if (!q) {
      return { enabled: false, issued: 0, dropped: 0, byKey: {}, drops: [], admissions: [], rawEvents: [],
        rawAccepted: 0, rawRejected: 0, pending: 0, admissionsOmitted: 0, rawEventsOmitted: 0 };
    }
    const pendingNow = q.pending.filter((e) => e.emitMs > this._ms).length; // 只读；不修改内部队列
    const byKey = {};
    for (const [k, v] of q.byKey) {
      byKey[k] = Object.assign({}, v, { lastIssuedMs: v.lastArrivalMs }); // 兼容旧字段名：最近一次被接纳的 BGI 发出时刻
    }
    const admissions = q.admissions.map((a) => Object.assign({}, a, {
      rawSeqs: a.rawSeqs.slice(),
      emitMs: Array.isArray(a.emitMs) ? a.emitMs.slice() : undefined,
      acceptedFrame: Array.isArray(a.acceptedFrame) ? a.acceptedFrame.slice() : undefined,
    }));
    const rawEvents = q.rawEvents.map((r) => Object.assign({}, r));
    return {
      enabled: true, issued: q.issued, dropped: q.dropped,
      rawAccepted: q.rawAccepted, rawRejected: q.rawRejected,
      pending: pendingNow, lastEmitMs: q.lastEmitMs, lastTapStartMs: q.lastTapStartMs,
      policy: Object.assign({}, q.policy), byKey,
      admissionsOmitted: q.admissionsOmitted, rawEventsOmitted: q.rawEventsOmitted,
      drops: q.drops.map((x) => Object.assign({}, x)),
      admissions, rawEvents,
    };
  }

  /** 兼容旧调用名；v0.44 起语义为全局原始输入 FIFO 快照（拷贝，不暴露内部可变引用）。 */
  keyGateStats() {
    return this._inputQueueStats();
  }

  /* v0.43-4 的旧直测分支使用；v0.44 开启队列时不参与新到达/准入记账。 */
  _keyMacroGateAdmit() { return true; }

  /** 旧格式保留（无实际门控）：仅在未开启队列的直接 TLWorld 回归分支调用。 */
  _legacyKeyMacroGateUnused() {
    const g = this._keyMacroGate;
    if (!g) return { enabled: false, issued: 0, dropped: 0, byKey: {}, drops: [] };
    const byKey = {};
    for (const [k, v] of g.byKey) byKey[k] = { issued: v.issued, dropped: v.dropped, lastIssuedMs: v.lastIssuedMs };
    return {
      enabled: true, issued: g.issued, dropped: g.dropped, byKey,
      drops: g.drops.map((d) => ({ key: d.key, kind: d.kind, issueMs: d.issueMs, lastIssuedMs: d.lastIssuedMs, gapMs: d.gapMs })),
    };
  }

  /**
   * v0.43-4：按 BGI InputChannelBase._pressed 的真实语义维护 _macroPressed（在门控判定之前调用；dead 事件不进 _run）。
 * - KeyDown：加入（即使这次 down 被容量拒绝，BGI 仍然认为该键按着，ReleaseAll 仍会尝试发 up）。
   * - KeyUp：移除（即使这次 up 被门控丢弃，BGI 的 _pressed 也已清掉，不会重试）。
   * - KeyPress/tap：先 SetPressed(false) 再 down+up，净结果是不在 pressed（且清掉旧的按住记录）。
   */
  _macroPressNote(kind, key) {
    const k = tlCoreMacroCanonKey(key);
    if (!k) return;
    if (kind === 'inputDown') this._macroPressed.set(k, true);
    else if (kind === 'inputUp' || kind === 'inputTap') this._macroPressed.delete(k);
  }

  /**
   * v0.43-4：输入键类别（规范名）。
   * action = 既有动作/缓冲语义键（原样走 _press）；digit = 0-9 数字键（1..N 映射队伍槽位切人，其余仅按住记账）；
   * opaque = 编辑器合法但未建模的原生键（F/R/F1/ESCAPE…）：只参与门控/按住/ReleaseAll/清旧 hold，不造动作/轴/诊断。
   */
  _inputKeyKind(key) {
    const k = tlCoreMacroCanonKey(key);
    if (!k) return 'opaque';
    if (k === 'Space' || k === 'Shift' || k === 'LMB' || k === 'RMB' || k === 'MMB'
      || k === 'W' || k === 'A' || k === 'S' || k === 'D' || k === 'E' || k === 'Q' || k === 'X') return 'action';
    if (/^[0-9]$/.test(k)) return 'digit';
    return 'opaque';
  }

  /** v0.43-4：数字键 1..N → 0-based 队伍槽位；无效/越界（如 0、5-9 或超出队伍人数）返回 -1（按不透明键处理）。 */
  _numberSlotOfKey(key) {
    const k = tlCoreMacroCanonKey(key);
    if (!/^[1-9]$/.test(k)) return -1;
    const slot = k.charCodeAt(0) - 49;
    return slot < this.chars.length ? slot : -1;
  }

  /**
   * v0.43-4 / v0.44：BGI InputHub.ReleaseAll() —— 取 BGI 侧 _macroPressed 快照并清空，对其中每个键各尝试一次
   * inputUp（按到达时序进入全局 FIFO、逐键走松开门限；被拒不重试、不影响 world 按住；通过则走真实 _onInputUp）。无伪键/无额外事件类型。
   * 与普通输入一样在 atMs + 2 帧执行；若此后时间不再推进到该帧，则不处理（与排队中的其他输入一致）。
   */
  releaseAll(atMs) {
    return this._scheduleInput('releaseAll', 'RELEASEALL', atMs, null);
  }

  /** 切人：游戏侧 2×ping 帧后完成（R-S1）；重复调用不重启 */
  swapTo(slot, atMs) {
    this._scheduleInput('inputSwap', 'SWAP', atMs, { slot: Number(slot) | 0 });
  }

  get foreground() { const c = this.chars[this._foregroundSlot]; return c ? c.key : ''; }
  get foregroundSlot() { return this._foregroundSlot; }

  /* ================= 查询（当前时刻的游戏真值） ================= */

  _charOf(key) {
    if (!key) return null;
    for (const c of this.chars) {
      if (c.key === key || c.name === key || (c.def && c.def.n === key)) return c;
    }
    return null;
  }

  _sameChar(key) {
    const c = this._charOf(key);
    return !!c && c === this.chars[this._foregroundSlot];
  }

  charState(key) {
    const c = this._charOf(key);
    if (!c) return null;
    this._staminaTo(this._frame);
    const action = c.action ? {
      a: c.action.a, p: c.action.p, startFrame: c.action.startFrame, frame: this._frame,
      al: c.action.al, cq: c.action.cq, done: false,
    } : null;
    // P3 v1 / §2.1：特殊资源快照（深拷贝一层，供测试/轴 tooltip 使用；没有资源 = 空对象）。
    const resSnap = {};
    if (c.res) {
      for (const rn of Object.keys(c.res)) {
        const v = c.res[rn];
        if (!v) continue;
        resSnap[rn] = { i: v.i, value: v.value, max: v.max };
      }
    }
    return {
      key: c.key, name: c.name, energy: c.energy, energyMax: c.energyMax,
      burstCost: c.burstCost, cons: c.cons, er: c.er, hpPct: c.hpPct, stamina: c.stamina,
      // v0.27 / P3：HP 百分比与生命之契快照。hpPct / bolPct 均为「最大生命」比例（0.65 = 65% 最大生命）；
      // hpMax = 该角色最大生命（默认 settings.charHp=20000）；hpValue / bolValue 为折算成点数的只读哈希。
      hpMax: c.hpMax, hpValue: Math.round(c.hpPct * c.hpMax * 100) / 100,
      bolPct: c.bolPct, bolValue: Math.round((c.bolPct || 0) * c.hpMax * 100) / 100,
      grounded: c.grounded, action, cd: { E: c.cd.E, Q: c.cd.Q },
      // P4c：多充能兼容字段（旧 cd 字段保持“下一次就绪帧”语义；charges/maxCharges 为剩余/上限）
      charges: { E: c.cdCharges.E.left, Q: c.cdCharges.Q.left },
      maxCharges: { E: c.cdCharges.E.max, Q: c.cdCharges.Q.max },
      // R-A2–A5 / R-A9：腾空与持续冲刺状态（UI/tooltip 与测试可见）
      airborneKind: c.airborneKind, fallFrom: c.fallFrom, fallUntil: c.fallUntil, landFrame: c.landFrame,
      gliding: !!c.glide, sprinting: !!(c.sprint && c.sprint.active),
      statuses: new Map(c.statuses), switchLockUntil: c.switchLockUntil,
      hitstunUntil: c.hitstunUntil, invincibleUntil: c.invincibleUntil,
      invincibleTailUntil: c.invincibleTailUntil || 0,
      superArmorUntil: c.superArmorUntil, dead: c.deadFrame !== null,
      // P3 v1 / §2.1：特殊资源快照（资源名 → {i, value, max}）；没有资源 = {}。
      res: resSnap,
      // v0.22 / P3：夜魂值逐点状态与桑多涅解码功率模式（调度层/测试可读；无对应规则时为 false / ''）。
      nsActive: tlCoreNsValueRule(c) ? !!this._nsActiveKey(c) : false,
      nsMode: (c.nsState && c.nsState.mode) || '',
      sandroneMode: (c.sandrone && c.sandrone.mode) || '',
      sandroneOverdrive: !!(c.sandrone && c.sandrone.mode === 'overdrive'),
    };
  }

  /** P4c：某技能的最早回补帧（多充能 ready 队列的最小帧；没有 ready 返回 0） */
  _earliestChargeFrame(cc) {
    if (!cc || !Array.isArray(cc.ready) || !cc.ready.length) return 0;
    let min = Infinity;
    for (const it of cc.ready) {
      const f = Number(it && it.frame);
      if (isFinite(f) && f < min) min = f;
    }
    return isFinite(min) ? min : 0;
  }

  /** P4c：E 的剩余 CD 秒数（多充能新路：有充能=0，全空=最早回补剩余；单充能旧路=原公式） */
  _eCdLeftSecOf(c) {
    if (!c) return 0;
    const cc = c.cdCharges && c.cdCharges.E;
    if (cc && cc.max > 1) {
      if (cc.left > 0) return 0;
      const next = this._earliestChargeFrame(cc);
      return next > 0 ? Math.max(0, (next - this._frame) / 60) : 0;
    }
    return Math.max(0, (c.cd.E - this._frame) / 60);
  }

  eCdLeftSec(key) {
    const c = this._charOf(key);
    if (!c) return 0;
    return this._eCdLeftSecOf(c);
  }

  /**
   * P3 补丁 / Q64（R-O11 / R-O12）：E 的**屏显剩余冷却秒数**（游戏界面上当时显示的数字）。
   * 严格口径：本函数是**纯历史查询**——只读该角色登记的屏显区间（`c.eCdScreen` / `c.eChargeHistory`），
   * 不读调用时的世界当前状态（`c.cd.E` / `c.eCdPending` / `cdCharges.left/ready` 都不参与判定），
   * 也不做“未来才会显示”的预测。BGI 的 OCR 读的是**截图那一帧**屏幕上的数字（R-O11），
   * 所以 start_delay 期间界面还没出现 CD 数字 → 一律返回 0（记录失败，不得用未来值）。
   *
   * 数据结构（见 _makeChar）：
   *  - 单充能 E：`eCdScreen = [{ startFrame, readyFrame, actionId }]`；startFrame = 动作开始帧 +
   *    `tlCoreQueueFrame(cd[1])`（数据 start_delay，即屏显开始帧，不是起手帧），readyFrame = startFrame + frames
   *    （双风 -5% 后）。多段 CD 每个 E cd 条目各登记一条；查询取覆盖该帧的区间里**最大** readyFrame。
   *  - 多充能 E：`eChargeHistory = [{ consumeFrame, readyFrame, actionId, token }]`（每次 CooldownStart 消耗 1 次充能）。
   *    查询：consumed = 满足 consumeFrame <= f < readyFrame 的条目数；consumed < maxCharges → 0（还有充能）；
   *    否则返回最早回补帧的剩余秒数（min(readyFrame) - f)/60。
   *
   * @returns {number} 秒；0 = 屏显“就绪/无数字”（含 start_delay 未显示、已回补、R-H4 撤销后）；无角色返回 0。
   * @param {number} [atMs] 可选：查询**过去**某一毫秒（截图时刻，R-O1）的屏显值；缺省 = 当前世界帧。
   *        给 SCHED 的 `eOcrReadCdAt(key, shotMs)` 用：任务执行时世界时钟可能已越过截图时刻。
   */
  eCdOnScreenSec(key, atMs) {
    const c = this._charOf(key);
    if (!c) return 0;
    const frame = (atMs !== undefined && atMs !== null && isFinite(Number(atMs)))
      ? tlCoreFrameOf(Number(atMs)) : this._frame;
    // v0.27 / P2（R-O5 修订）：不可识别状态（下落攻击 / 普通腾空 / 滑翔）→ 读不到屏显数字，按 OCR 失败返回 0；
    // 记录制下 SCHED 会走“记录不变 / BGI 兜底表”，不会伪造 CD 记录。
    const gate = this.recogGate(key, atMs);
    if (!gate.eCd.ok) return 0;
    // 多充能 E：纯历史（剩余充能数 = 覆盖该帧的“已消耗且未回补”条目数）
    const cc = c.cdCharges && c.cdCharges.E;
    if (cc && cc.max > 1) {
      let consumed = 0;
      let earliest = 0;
      for (const h of (c.eChargeHistory || [])) {
        if (!h) continue;
        if (h.consumeFrame <= frame && frame < h.readyFrame) {
          consumed++;
          if (earliest <= 0 || h.readyFrame < earliest) earliest = h.readyFrame;
        }
      }
      if (consumed < cc.max) return 0;
      return earliest > frame ? (earliest - frame) / 60 : 0;
    }
    // 单充能 E：覆盖该帧的屏显区间里取最晚 readyFrame（多段 CD 语义与 c.cd.E 的 max 一致）。
    // v0.27 / P2（R-O5）：E 图标处于“普通 E 变特殊 E”态时（NS 重按 E / 兹白模式 E / 菲米尼 Pers / 杜林窗口 /
    // 奥黛塔重按窗口），只读特殊 E 的屏显区间（`special:true`，目前仅奥黛塔 ActionSpecialSkill 900f），
    // 普通 E 的 CD 区间不参与（识别不到特殊 E 的 CD 时返回 0，而不是把普通 E 的剩余 CD 当成屏显）。
    const eSpecialOn = this._eSpecialOnAt(c, frame);
    let readyFrame = 0;
    for (const it of (c.eCdScreen || [])) {
      if (!it) continue;
      if (!!it.special !== eSpecialOn) continue;
      if (it.startFrame <= frame && frame < it.readyFrame && it.readyFrame > readyFrame) {
        readyFrame = it.readyFrame;
      }
    }
    return readyFrame > frame ? (readyFrame - frame) / 60 : 0;
  }

  qCdLeftSec(key) {
    const c = this._charOf(key);
    if (!c) return 0;
    return Math.max(0, (c.cd.Q - this._frame) / 60);
  }

  /**
   * P4c / §2.3：变体 pr 里的「状态禁用」门槛是否命中当前状态集。
   * pr 条目：[0,energyMin] 能量门槛；[1,statusIdx] 该状态激活时禁用；[2,resIdx,min] 资源门槛（本轮数据不输出，忽略）。
   */
  _variantForbidden(v, stateIdx) {
    for (const p of ((v && v.pr) || [])) {
      if (!Array.isArray(p)) continue;
      if ((Number(p[0]) | 0) !== 1) continue;
      const idx = Number(p[1]);
      if (isFinite(idx) && stateIdx && stateIdx.has(idx)) return true;
    }
    return false;
  }

  /** P4c / §2.3：变体 pr 里的能量门槛（多个取最严格 = 最大值；没有返回 null = 用角色级 bcost） */
  _variantEnergyMin(v) {
    let need = null;
    for (const p of ((v && v.pr) || [])) {
      if (!Array.isArray(p) || (Number(p[0]) | 0) !== 0) continue;
      const n = Number(p[1]);
      if (!isFinite(n)) continue;
      need = (need === null) ? n : Math.max(need, n);
    }
    return need;
  }

  /**
   * P4c / §2.3：当前状态下可选的 Q 变体候选（复用 _scScore 的 status_contexts 过滤逻辑，不重写选变体）。
   * 排除 pr 状态禁用命中的变体；没有任何状态集匹配时按 _pickVariant 的兜底口径退回全部 burst 变体。
   */
  _burstCandidates(c) {
    const stateIdx = this._statusIndexSet(c);
    const all = (c && Array.isArray(c.variants)) ? c.variants.filter((v) => v && v.a === 'burst') : [];
    if (!all.length) return { list: [], stateIdx };
    const matched = all.filter((v) => this._scScore(v.sc, stateIdx) >= 0 && !this._variantForbidden(v, stateIdx));
    if (matched.length) return { list: matched, stateIdx };
    return { list: all.filter((v) => !this._variantForbidden(v, stateIdx)), stateIdx };
  }

  /* ---- P3 v1 / §2.1 / §2.3：特殊资源门槛与 Q 就绪诊断 ---- */

  /** 资源下标 → 资源名（优先角色自己的 resNames，其次全局 TL_RES.names；未知返回 '')。 */
  _resNameOf(c, resIdx) {
    const idx = Number(resIdx) | 0;
    const own = (c && Array.isArray(c.resNames)) ? c.resNames : [];
    if (own[idx]) return own[idx];
    const dict = tlCoreResDict();
    if (dict && Array.isArray(dict.names) && dict.names[idx]) return dict.names[idx];
    return '';
  }

  /** 资源中文名（数据在 TL_META.stats.resources.namesZh；缺失回退资源 key，供 WorldNote/tooltip）。 */
  _resDisplayName(resIdx, resName) {
    const meta = (typeof TL_META !== 'undefined' && TL_META && TL_META.stats && TL_META.stats.resources) || null;
    const zh = (meta && Array.isArray(meta.namesZh)) ? meta.namesZh[Number(resIdx) | 0] : '';
    return zh || resName || ('资源#' + (Number(resIdx) | 0));
  }

  /**
   * 变体 pr 里的资源下限门槛（[2,resIdx,min]）。
   * 返回 [{ resIdx, name, zh, min, modeled, value, max }]；资源未建模（TL_RES 没有该资源 / 该角色没有该资源）时
   * modeled=false —— 调用方按“跳过该门槛、不锁死动作”处理（规格 §2.3）。
   */
  _variantResourceNeeds(v, c) {
    const out = [];
    for (const p of ((v && v.pr) || [])) {
      if (!Array.isArray(p) || (Number(p[0]) | 0) !== 2) continue;
      const resIdx = Number(p[1]) | 0;
      const min = Number(p[2]);
      const name = this._resNameOf(c, resIdx);
      const rv = (c && c.res && name) ? c.res[name] : null;
      out.push({
        resIdx, name, zh: this._resDisplayName(resIdx, name), min,
        modeled: !!rv, value: rv ? rv.value : null, max: rv ? rv.max : null,
      });
    }
    return out;
  }

  /**
   * v0.22 / v3.4：effect 施加前提 `efp` 单条解析（数据驱动、防御式）。
   * 前提类型（每条 = AND；未知类型忽略 = 不阻塞）：
   *   [0,statusIdx,active]     状态是否激活（active=1 需要激活；0 需要未激活）
   *   [1,resIdx,min]           资源值 ≥ min（资源未建模 → 视为满足，不锁死）
   *   [2,cons]                 命座 ≥ n
   *   [3,resIdx,min,cons]      OR：资源值 ≥ min **或** 命座 ≥ cons（v3.4 新增）
   * @returns {{ok:boolean, reason:string}}
   */
  _efpGate(c, efp) {
    const stateIdx = this._statusIndexSet(c);
    const resNeed = (resIdx, min) => {
      const r = this._variantResourceNeeds({ pr: [[2, resIdx, min]] }, c)[0];
      if (!r || !r.modeled) return true;            // 未建模资源：门槛跳过（不锁死动作）
      return (r.value + 1e-6) >= r.min;
    };
    for (const p of (efp || [])) {
      if (!Array.isArray(p) || !p.length) continue;
      const type = Number(p[0]) | 0;
      if (type === 0) {
        const idx = Number(p[1]) | 0;
        const want = Number(p[2]) !== 0;
        const has = stateIdx.has(idx);
        if (want ? !has : has) return { ok: false, reason: want ? 'status-active' : 'status-inactive' };
      } else if (type === 1) {
        if (!resNeed(Number(p[1]) | 0, Number(p[2]))) return { ok: false, reason: 'resource' };
      } else if (type === 2) {
        if (!(Number(c.cons) >= Number(p[1]))) return { ok: false, reason: 'cons' };
      } else if (type === 3) {
        const resOk = resNeed(Number(p[1]) | 0, Number(p[2]));
        const consOk = Number(c.cons) >= Number(p[3]);
        if (!resOk && !consOk) return { ok: false, reason: 'resource-or-cons' };
      }
      // 其它类型（未来扩展 / 坏数据）：忽略，不阻塞施加
    }
    return { ok: true, reason: '' };
  }

  /**
   * P3 v1 补充（用户口径）：特殊 Q「资源要求为 0」变体判定 —— 数据驱动启发式（当前真实数据只命中丝柯克
   * burst 257：七相一闪；无 pr、sr 为蛇之狡谋、sc=[[57,54,55]]）。
   * 判定条件（全部满足）：
   *   1) 角色有已建模的特殊资源（c.res 非空、c.resNames 有内容）；
   *   2) 变体是 burst（Q）；
   *   3) v.sr 里有来自该角色已建模资源的资源事件（resIdx → 资源名 → c.res 能对上）；
   *   4) v.pr 里没有资源下限门槛 [2,resIdx,min]（有门槛的是普通资源 Q，如玛薇卡 527、丝柯克 258）；
   *   5) v.sc 里有长度 > 0 的状态上下文（表示「只在特殊状态集里出现」）。
   * 用户口径：这类变体的资源要求为 0 —— **识别层 q-ready 恒真**（不看 Q CD / 能量 / 资源），
   * 执行层由 _startAction 的执行层 Q CD / 能量兜底 + pr 门槛决定（本函数不改动作可用性，也不改
   * _variantResourceNeeds 的「无 pr 不当资源门槛 0」语义；判定是额外分支）。
   */
  _variantIsSpecialQNoGate(v, c) {
    if (!v || v.a !== 'burst' || !c) return false;
    if (!c.res || !c.resNames || !c.resNames.length) return false;   // 没有已建模资源 → 旧行为等价
    let hasModeledSr = false;
    for (const s of (v.sr || [])) {
      if (!Array.isArray(s) || !s.length) continue;
      const name = this._resNameOf(c, s[0]);
      if (name && c.res[name]) { hasModeledSr = true; break; }
    }
    if (!hasModeledSr) return false;
    for (const p of (v.pr || [])) {
      if (Array.isArray(p) && (Number(p[0]) | 0) === 2) return false;   // 有资源下限门槛 → 普通资源 Q
    }
    return Array.isArray(v.sc) && v.sc.some((one) => Array.isArray(one) && one.length > 0);
  }

  /**
   * 特殊 Q 的状态上下文是否「已出现」（候选兜底分支需要额外校验，避免正常状态把特殊 Q 当可释放）。
   *  - 完整匹配（_scScore >= 0）直接算出现 —— matched 候选本来就来自 _burstCandidates 的状态集过滤，信任；
   *  - 匹配不上时退回「sc 集合里至少一个**非本变体自己施加的**状态当前激活」：七相一闪识别层只有主状态键 57，
   *    54/55（极恶技·灭 / 动画状态）是特殊 Q 自己 ef 施加的，严格匹配永远不可达；排除自身 ef 状态还能避免
   *    Q 放完后 54（750 帧）仍在的窗口里把普通 Q 误判成特殊 Q。
   * 没有任何状态命中 → 不是特殊 Q。
   */
  _specialQStateActive(v, stateIdx) {
    if (this._scScore(v.sc, stateIdx) >= 0) return true;
    const own = new Set();
    for (const ef of ((v && v.ef) || [])) {
      if (Array.isArray(ef)) own.add(Number(ef[0]) | 0);
    }
    for (const one of ((v && v.sc) || [])) {
      if (!Array.isArray(one) || !one.length) continue;
      for (const idx of one) {
        if (own.has(Number(idx) | 0)) continue;
        if (stateIdx && stateIdx.has(idx)) return true;
      }
    }
    return false;
  }

  /**
   * Q 是否可用：能量够 + 不在 Q CD + 不在不可行动状态；P4c / §2.3 起改为**变体感知**：
   *   候选 = 当前状态集合下可选的 burst 变体（排除 pr 状态禁用）；
   *   任一候选满足能量门槛（pr [0,n] 或角色级 bcost）→ ready。
   * P3 v1 / §2.1：新增 qReadyDetail(key) 暴露失败原因（dead/cd/hitstun/energy/resource:<name>/variant-forbid）；
   *   qReady 保持布尔语义（内部复用 detail）。资源门槛 [2,resIdx,min] 与能量门槛同口径（候选各自满足即可），
   *   资源未建模 → 跳过该条门槛。
   * P3 v1 补充（用户口径「资源要求为 0 的特殊 Q」）：候选里有 _variantIsSpecialQNoGate 命中、且其状态上下文
   *   已出现（_specialQStateActive）→ **识别层恒真**（qKind='special'；不判 Q CD / 能量 / 资源；dead / hitstun
   *   仍先排除）；普通路径照旧（qKind='normal' / 'none'）。该恒真只影响条件识别：实际执行走 _startAction 的
   *   执行层 Q CD / 能量兜底 + pr 能量 / 资源 / 状态禁用门槛（不放宽）。
   * 对没有 pr、没有状态上下文的普通角色，行为与旧逻辑完全等价。
   */
  /**
   * qReadyDetail.detail.resources（v0.22）：供调度层 q-ready tooltip / 资源条决策。
   * 规则（用户口径）：
   *  1) 先列**当前所有 burst 候选变体**的 pr 资源下限门槛 `[2,resIdx,min]`（按 resIdx 去重，min=门槛）；
   *     value/max 取当前世界真值；资源未建模（该角色没有该 res）时 value/max = null（门槛在 _startAction 会被跳过）；
   *  2) 候选**都没有**资源门槛（典型：special Q / 无 pr）时，列出该角色**全部已建模资源**且 min=null；
   *  3) 没有资源角色返回 []（与旧行为等价）。
   * 顺序：候选顺序 × pr 顺序（稳定、便于 tooltip / 测试断言）。
   */
  _qReadyResourceList(candList, c) {
    const out = [];
    const seen = new Set();
    for (const v of (candList || [])) {
      for (const p of ((v && v.pr) || [])) {
        if (!Array.isArray(p) || (Number(p[0]) | 0) !== 2) continue;
        const idx = Number(p[1]) | 0;
        const min = Number(p[2]);
        if (seen.has(idx)) continue;
        seen.add(idx);
        const name = this._resNameOf(c, idx);
        const rv = (c && c.res && name) ? c.res[name] : null;
        out.push({
          resIdx: idx, name, zh: this._resDisplayName(idx, name),
          value: rv ? rv.value : null, max: rv ? rv.max : null, min,
        });
      }
    }
    if (out.length) return out;
    if (c && c.res) {
      for (const name of Object.keys(c.res)) {
        const rv = c.res[name];
        if (!rv) continue;
        out.push({
          resIdx: rv.i | 0, name, zh: this._resDisplayName(rv.i, name),
          value: rv.value, max: rv.max, min: null,
        });
      }
    }
    return out;
  }

  /* ---- v0.26 / P2：q-ready 截图帧快照语义（R-O5 / 契约 §9 #9） ----
   * 背景：主循环每轮在截图帧 roundStart 抓 4 人 qSnap（世界时钟尚未推进）；条件求值也在 roundStart 运行。
   * 旧实现条件求值直接读当前世界真值——当前调用顺序下等价，但“先推进世界再取快照”的回归无法被发现。
   * 本实现：
   *   - `snapshotQReady(atMs)` 在当前帧抓取全队结果并缓存（同一帧重复调用返回同一份）；
   *   - `qReadyDetail(key, atMs)` / `qReady(key, atMs)` 带 atMs 时：先读该帧快照（缓存命中），
   *     无快照且 atMs 恰为当前帧 → 现场求值并缓存；atMs 指向其它帧且无快照 → 防御式退回当前真值（计 miss）；
   *     不带 atMs → 与旧实现逐字一致（现场求值，不写缓存，旧调用方完全兼容）；
   *   - 快照存的是【该帧的世界真值】：qCdLeftSec / energy / resources[].value / blocked 都定格在截图帧，
   *     世界推进后再读同一 atMs 仍是当时值。缓存最多保留最近 TL_QREADY_SNAP_MAX_FRAMES 帧。
   * 纯查询语义：不改任何 BGI 用时 / 决策 / 动作时序 / 事件流。
   */
  _qReadySnapFrame(atMs) {
    if (atMs === undefined || atMs === null) return null;
    const n = Number(atMs);
    return isFinite(n) ? tlCoreFrameOf(n) : null;
  }

  _qReadySnapGet(frame, key) {
    const s = this._qReadySnaps ? this._qReadySnaps.get(frame) : null;
    return (s && typeof s.get === 'function' && s.get(String(key))) || null;
  }

  _qReadySnapPut(frame, key, res) {
    if (!this._qReadySnaps) this._qReadySnaps = new Map();
    let s = this._qReadySnaps.get(frame);
    if (!s) {
      s = new Map();
      this._qReadySnaps.set(frame, s);
      while (this._qReadySnaps.size > TL_QREADY_SNAP_MAX_FRAMES) {
        const oldest = this._qReadySnaps.keys().next().value;
        this._qReadySnaps.delete(oldest);
        if (this._qReadySnapObjs) this._qReadySnapObjs.delete(oldest);
      }
    }
    s.set(String(key), res);
  }

  /**
   * 抓取当前帧的全队 Q 就绪快照并缓存。atMs 缺省 = 当前世界时刻；必须落在当前帧（否则返回 null，
   * 不伪造历史/未来）。返回 { atFrame, atMs, entries:[{key, ok, reasons, detail}] }，entries 顺序 = world.chars。
   */
  snapshotQReady(atMs) {
    const ms = (atMs === undefined || atMs === null) ? this._ms : Math.round(Number(atMs) || 0);
    const fr = tlCoreFrameOf(ms);
    if (fr !== this._frame) return null;          // 只能抓“现在”这一帧；过去帧不能事后重构
    if (!this._qReadySnaps) this._qReadySnaps = new Map();
    if (!this._qReadySnapObjs) this._qReadySnapObjs = new Map();
    const existed = this._qReadySnapObjs.get(fr);
    if (existed) return existed;
    const snap = { atFrame: fr, atMs: ms, entries: [] };
    this._qReadySnapObjs.set(fr, snap);
    for (const c of this.chars) {
      const res = this._qReadyDetailLive(c.key);
      this._qReadySnapPut(fr, c.key, res);
      snap.entries.push({ key: c.key, ok: !!res.ok, reasons: res.reasons, detail: res.detail });
    }
    this.tlStats.qReadySnapCaptured = (this.tlStats.qReadySnapCaptured | 0) + snap.entries.length;
    return snap;
  }

  qReady(key, atMs) { return this.qReadyDetail(key, atMs).ok; }

  /** 可选 atMs：读取该截图帧的 Q 就绪快照（见上方口径）；缺省 = 当前世界真值（旧行为）。 */
  qReadyDetail(key, atMs) {
    const atFrame = this._qReadySnapFrame(atMs);
    if (atFrame !== null) {
      const cached = this._qReadySnapGet(atFrame, key);
      if (cached) {
        this.tlStats.qReadySnapHits = (this.tlStats.qReadySnapHits | 0) + 1;
        return cached;
      }
      if (atFrame === this._frame) {
        const res = this._qReadyDetailLive(key);
        this._qReadySnapPut(atFrame, key, res);
        this.tlStats.qReadySnapCaptured = (this.tlStats.qReadySnapCaptured | 0) + 1;
        return res;
      }
      // 该帧没有抓过快照（调用方未按约定在截图帧抓取）：退回当前真值并计数，不锁死/不报错
      this.tlStats.qReadySnapMisses = (this.tlStats.qReadySnapMisses | 0) + 1;
      return this._qReadyDetailLive(key);
    }
    return this._qReadyDetailLive(key);
  }

  /** 现场求值（旧 qReadyDetail 本体；只被 qReadyDetail / snapshotQReady 调用）。 */
  _qReadyDetailLive(key) {
    const c = this._charOf(key);
    const base = () => ({
      char: c ? c.key : String(key || ''),
      energy: c ? c.energy : 0, energyMax: c ? c.energyMax : 0, burstCost: c ? c.burstCost : 0,
      qKind: 'none',
      // v0.22：detail 扩充（ok/reasons 语义不变）：Q 剩余秒（>=0）+ burst 候选的资源门槛/资源快照。
      qCdLeftSec: c ? Math.max(0, (c.cd.Q - this._frame) / 60) : 0,
      resources: [],
      // v0.27 / P2（R-O5 修订）：识别门控状态（'' = 可识别；否则 = 不可识别时的 state 分类）。
      recogGate: '',
    });
    if (!c) return { ok: false, reasons: ['dead'], detail: Object.assign(base(), { found: false }) };
    if (c.deadFrame !== null) return { ok: false, reasons: ['dead'], detail: base() };
    // v0.27 / P2（R-O5 修订）：下落攻击 / 普通腾空 / 滑翔 / NS 结束后的下落阶段 → Q 图标不可识别，返回 false + 原因
    // （不读 CD/能量/资源，也不把特殊 Q 的“恒真”带进不可识别状态；下落后重新落地即恢复原语义）。
    const rg = this.recogGate(c.key);
    if (!rg.qReady.ok) {
      return { ok: false, reasons: [rg.qReady.reason || 'unrecognizable'], detail: Object.assign(base(), { recogGate: rg.state }) };
    }
    if (this._frame < c.hitstunUntil) return { ok: false, reasons: ['hitstun'], detail: base() };
    // 没有已建模资源的角色不可能有特殊 Q：保留旧快路径（CD 判定在变体候选计算之前，减少条件求值开销）。
    const hasModeledRes = !!(c.res && c.resNames && c.resNames.length);
    if (!hasModeledRes && this._frame < c.cd.Q) return { ok: false, reasons: ['cd'], detail: base() };
    const cand = this._burstCandidates(c);
    const detail = base();
    // 特殊 Q（资源要求为 0）：当前状态上下文已出现 → 识别层恒真，必须先于 CD 判定（用户口径「无论 Q CD 是否满足」）。
    const special = cand.list.find((v) =>
      this._variantIsSpecialQNoGate(v, c) && this._specialQStateActive(v, cand.stateIdx));
    if (special) {
      detail.qKind = 'special';
      detail.specialVariant = this._variantKey(special, 0);
      detail.resources = this._qReadyResourceList([special], c);
      return { ok: true, reasons: [], detail };
    }
    if (this._frame < c.cd.Q) return { ok: false, reasons: ['cd'], detail };
    if (!cand.list.length) {
      // 数据没有 burst 变体（理论不会发生）：退回旧的“只看角色级能量”逻辑。
      // 但“有 burst 变体、却全部被 pr 状态禁用排除”属于变体禁用 → 明确诊断（_startAction 也会拒绝）。
      detail.resources = this._qReadyResourceList(cand.list, c);
      const allBurst = Array.isArray(c.variants) ? c.variants.filter((v) => v && v.a === 'burst') : [];
      const allForbidden = allBurst.length > 0 && allBurst.every((v) => this._variantForbidden(v, cand.stateIdx));
      if (allForbidden) {
        detail.allForbidden = allBurst.length;
        return { ok: false, reasons: ['variant-forbid'], detail };
      }
      if (c.energyMax > 0 && c.energy + 1e-6 < c.burstCost) return { ok: false, reasons: ['energy'], detail };
      detail.qKind = 'normal';
      return { ok: true, reasons: [], detail };
    }
    const reasons = [];
    const blocked = [];
    detail.candidates = cand.list.length;
    // v0.22：tooltip 用的资源门槛/资源快照（所有候选变体去重；没有门槛时列全部已建模资源、min=null）
    detail.resources = this._qReadyResourceList(cand.list, c);
    for (const v of cand.list) {
      let ok = true;
      if (c.energyMax > 0) {
        const need = this._variantEnergyMin(v);
        const req = (need === null) ? c.burstCost : need;
        if (c.energy + 1e-6 < req) {
          ok = false; reasons.push('energy');
          blocked.push({ reason: 'energy', need: req, value: c.energy });
        }
      }
      for (const rq of this._variantResourceNeeds(v, c)) {
        if (!rq.modeled) continue;                       // 资源未建模 → 门槛跳过
        if ((rq.value + 1e-6) < rq.min) {
          ok = false; reasons.push('resource:' + rq.name);
          blocked.push({ reason: 'resource:' + rq.name, resIdx: rq.resIdx, need: rq.min, value: rq.value });
        }
      }
      if (ok) {
        detail.qKind = 'normal';
        return { ok: true, reasons: [], detail };
      }
    }
    detail.blocked = blocked;
    return { ok: false, reasons: Array.from(new Set(reasons)), detail };
  }

  _qReadyRaw(c) { return c ? this.qReady(c.key) : false; }

  isIdle(key) {
    const c = this._charOf(key);
    if (!c || c.deadFrame !== null) return false;
    if (c !== this.chars[this._foregroundSlot]) return false;
    if (c.action) return false;
    if (this._swapPending) return false;
    if (this._frame < c.hitstunUntil) return false;
    return c.grounded;
  }

  /** 换人完成且已过 1s 锁。nowMs 为纯查询：传了就只看该时刻（不再向未来取 max），缺省 = 当前世界帧 */
  canSwap(nowMs) {
    if (this._swapPending) return false;
    const c = this.chars[this._foregroundSlot];
    if (!c || c.deadFrame !== null) return false;
    const at = (nowMs === undefined || nowMs === null) ? this._frame : tlCoreFrameOf(Number(nowMs));
    // v0.28 / ready：换人就绪 = ①不在换人段；②成功换人后的 1s 锁已结束；③当前动作已到「可换人帧」
    // （帧表 f[9]=to_swap；缺失/非法按动作结束 al）；④持续腾空/禁换人状态（恰斯卡/伊法夜魂加持等）下不可换人。
    // v0.36 q-invuln-swap（用户 2026-12-20 口径 B）：5★/芭芭拉 Q 的动画段在 to_swap 结束
    // （rec.animAl=to_swap；to_swap==al 如芭芭拉不变），ready/可换人同帧解锁；其它 Q 仍按整段 al（旧口径）。
    // 纯查询：只按 at 这一刻判定，不推进/不改状态。
    if (at < c.switchLockUntil) return false;
    if (this._persistentAirActive(c)) return false;
    const rec = c.action;
    if (rec && !rec.done) {
      const swapF = (Array.isArray(rec.f) && rec.f.length > 9) ? Number(rec.f[9]) : NaN;
      let unlockLen;
      if (rec.a === 'burst') {
        // v0.36：仅 5★/芭芭拉 Q 用动画结束帧 rec.animAl(=to_swap)；4★ 非芭芭拉 Q 仍等整段 al。
        unlockLen = this._isQBurstInvincibleChar(c)
          ? (Number(rec.animAl) || Number(rec.al) || 0)
          : (Number(rec.al) || 0);
      } else {
        unlockLen = (isFinite(swapF) && swapF >= 0) ? Math.min(swapF, Number(rec.al) || swapF) : (Number(rec.al) || 0);
      }
      const unlock = rec.startFrame + unlockLen;
      if (at < unlock) return false;
    }
    return true;
  }

  enemy() {
    // v0.23 / Q92：敌人当前元素附着（只读快照；旧字段 alive/hpPct/... 语义完全不变）。
    const auras = this._rxAuraSnapshot();
    const quicken = (this._rxReady() && this._rx && typeof tlRxQuickenActive === 'function')
      ? !!tlRxQuickenActive(this._rx, this._frame) : false;
    return {
      alive: true, hpPct: this._enemyHpPct(this._ms), spawnMs: this._enemySpawnMs,
      transferMs: this._enemyTransferMs, kills: this._enemyKills, scene: this._scene,
      // v0.23 / Q94（R-A20）：剩余接近时间（ms，随模拟时间线性递减；世界BOSS / 秘境恒 0）。
      // 旧字段（alive/hpPct/spawnMs/transferMs/kills/scene）语义完全不变。
      approachRemainMs: this._approachRemainMs(this._ms),
      // v0.27 / P3 双风：移速 +10% 只作用于“剩余接近时间”——实际初始剩余 = 采样值 / 1.1
      // （RNG 采样不变；详见 _approachAnemoMul / _approachInitMs 注释）。
      approachInitMs: this._approachInitMs(),
      approachAnemoMul: this._approachAnemoMul(),
      auras, quicken,
    };
  }

  /** 第一个死亡角色（Scheduler 用；没有返回 null） */
  firstDeath() { return this._death; }

  /* ================= 内部：角色 ================= */

  _makeChar(cfg, slot, notes) {
    cfg = cfg || {};
    const key = String(cfg.key || cfg.name || '');
    const def = cfg.def || ((typeof TL_CHARS !== 'undefined' && TL_CHARS) ? TL_CHARS[key] : null) || null;
    const name = cfg.name || (def && def.n) || key;
    const el = cfg.el !== undefined ? cfg.el : (def && def.el) || 0;
    const wp = cfg.wp || (def && def.wp) || 'sword';
    const rarity = cfg.rarity !== undefined ? cfg.rarity : (def && def.rarity);
    // T6 / §5.5 ER：设置里的元素充能效率**一律按百分比**解析（er=200 → ×2.0、er=10 → ×0.1、er=0 → ×0）。
    // 只有未传/非数字时才回退 100%（×1.0）。注意不能写 `|| 100`——那会把合法的 er=0 吞成 100%。
    const erRaw = (cfg.er === undefined || cfg.er === null) ? undefined : Number(cfg.er);
    const erPct = (erRaw === undefined || !isFinite(erRaw)) ? 100 : erRaw;
    const cons = tlCoreClamp(Number(cfg.cons) || 0, 0, 6);
    const hpMax = Number(cfg.hpMax) || 20000;
    const energyMax = Number(def && def.emax) || 0;
    const burstCost = Number(def && def.bcost) || 0;
    const startPct = Number(cfg.energyStartPct === undefined ? 1 : cfg.energyStartPct);
    const variantNotes = [];
    const variants = tlCoreBuildVariants(def && def.actions, key, cons, variantNotes);
    for (const n of variantNotes) notes.push(`${name}：${n}`);
    // P4c / §3.1：每个技能的充能状态（只有 charges>1 的 E 走新路；Q 恒为 1 = 旧路）
    const cdCharges = this._buildCdCharges(def, variants, notes, name);
    // P3 v1 / §2.1：特殊资源（TL_RES.chars[角色名] = [[resIdx,max,init], …]；没有则空对象 = 旧行为等价）。
    const resDict = tlCoreResDict();
    const resNames = (resDict && Array.isArray(resDict.names)) ? resDict.names.slice() : [];
    const resEntries = (resDict && resDict.chars && (Array.isArray(resDict.chars[key]) || Array.isArray(resDict.chars[name])))
      ? (resDict.chars[key] || resDict.chars[name]) : [];
    const res = {};
    for (const e of resEntries) {
      if (!Array.isArray(e)) continue;
      const ri = Number(e[0]) | 0;
      const rn = resNames[ri];
      const rmax = Number(e[1]);
      const rinit = Number(e[2]);
      if (!rn || !(rmax > 0) || !isFinite(rmax)) continue;
      res[rn] = { i: ri, value: tlCoreClamp(isFinite(rinit) ? rinit : 0, 0, rmax), max: rmax };
    }
    // v0.22 / P3：夜魂值（nightsoul）与桑多涅 decoding_power 提升为真正资源。
    // 数据 TL_RES 未覆盖该角色时用内部 fallback（en，等数据代理 v3.4 落地后自动改用数据 max/init）；
    // 命座上限覆盖（玛薇卡 C1 80→120）在这里统一钳制。
    this._makeNsValueResource(res, resNames, name, key, cons);
    this._makeSandroneResource(res, resNames, name, key);
    const erMul = erPct / 100;                         // 百分比 → 倍率（er=0 时就是 0，不能再被 `|| 1` 兜底）
    return {
      key, name, el, wp, rarity, slot: slot === undefined ? 0 : slot,
      cons, er: erMul, erPct, hpMax, hpPct: 1,
      // v0.27 / P3：生命之契（BoL，按最大生命比例，0..2；0.65 = 65% 最大生命）。默认 0；阿蕾奇诺等按 TL_HP_MECH 变化。
      bolPct: 0,
      // v0.27 / P3：命中型 HP 规则（如七七符箓 1s ICD / 阿蕾奇诺 NA 2f ICD）的逐规则冷却帧：rowIdx → 下次可用帧。
      hpMechIcd: {},
      // v0.27 / P3：阿蕾奇诺血偿勒令追踪（directive 状态在重击/Q 起手会被既有 TL_STATUS_END_ACTION 规则移除，
      // 不能再用状态存活判断吸收；这里独立记录勒令起始/到期帧，吸收后清空）。
      hpArleDirective: null,
      energyMax, burstCost, energy: tlCoreClamp(startPct, 0, 1) * energyMax,
      stamina: TL_STAMINA_MAX, staminaFrame: 0,
      grounded: true, action: null,
      // R-A2–A5：腾空/下落窗口状态（fallFrom/fallUntil 为窗口起止帧，landFrame 为落地帧）
      airborneKind: 'none', fallFrom: 0, fallUntil: 0, landFrame: 0, airToken: 0, glide: false,
      // v0.35 / C：下落攻击“落地后摇”的识别层提前恢复（不改 grounded/fallUntil/NS/Airborne 实际状态）。
      plungeRecogGround: false, plungeRecogFrame: 0, plungeRecogActionId: 0, plungeRecogToken: 0,
      // v0.25 / Q102：持续腾空（NS 加持 / NS 结束后的下落阶段）—— 落地前禁止换人、grounded=false；
      // persistentAirKey = 触发持续腾空的 switchForbidden 状态键；lastNsEndFrame = 最近一次 NS 结束帧（用于去重滞后的 plunge-available 数据 ef）
      persistentAir: false, persistentAirKey: '', lastNsEndFrame: -1,
      // R-A9：持续冲刺（按住移动键 + 冲刺键且不属于连续两次瞬时冲刺）
      sprint: { active: false, startFrame: 0 }, lastDashFrame: null, pendingSprint: false,
      normalCounter: 0, normalResetToken: 0,
      // v0.22：上一个真正起手的动作（玛拉妮冲浪跳 -14 的判定依赖“上一个动作是冲刺”，见 _ruleNsOnActionStart）
      lastActionA: '',
      // v0.29：上一动作的 E 长按档（tap=0 / hold=1→1 / hold=2→2；非 E 归 0）与连续普攻数（含上一动作），
      // 供 `_pickVariant` 的 pv（前置动作谓词）使用；只依赖截止当帧已发生的输入。
      lastActionHoldTier: 0, lastAttackStreak: 0,
      // v0.30：上一动作结束信息（仅 cancel 同帧替换时供 `_activeStateToken` 判定 CA windup；只读已发生动作）。
      lastActionEnd: null,
      statuses: new Map(),
      cd: { E: 0, Q: 0 }, cdFrames: { E: 0, Q: 0 },
      // P4c：多充能状态（旧字段 cd 保留 = 兼容“下一次就绪帧”语义）
      cdCharges,
      // Q64 / R-O11–R-O12：E 屏显 CD 的**历史区间表**（eCdOnScreenSec 的唯一数据源；纯历史查询，不用当前状态）。
      //  - eCdScreen（单充能 E）：[{ startFrame, readyFrame, actionId }]，startFrame = 动作开始帧 +
      //    tlCoreQueueFrame(cd[1])（数据 start_delay = 屏显开始帧），readyFrame = startFrame + frames（双风 -5% 后）；
      //  - eChargeHistory（多充能 E）：[{ consumeFrame, readyFrame, actionId, token }]，每次 CooldownStart 消耗 1 充能。
      //  - eCdPending：兼容字段（{startFrame, readyFrame, actionId}；startFrame 也是屏显开始帧），只给
      //    _syncEcDPending 把多段 CD 的 c.cd.E 提升到最晚 readyFrame 用，不再参与 eCdOnScreenSec 判定。
      eCdScreen: [],
      eChargeHistory: [],
      eCdPending: null,
      // v0.27 / P2（R-O5 修订）：识别可用性历史（见 _syncRecogHist / recogGate）：
      //   recogAirHist = [{frame, cls}]（腾空/下落攻击分类；默认 ground）；
      //   eSpecialHist = [{frame, on, kind, cdFrames}]（E 图标是否处于“特殊 E”态；eCdOnScreenSec 据此选屏显区间）。
      recogAirHist: [{ frame: 0, cls: 'ground' }],
      eSpecialHist: [{ frame: 0, on: false, kind: '', cdFrames: 0 }],
      switchLockUntil: 0, hitstunUntil: 0, invincibleUntil: 0, invincibleTailUntil: 0, superArmorUntil: 0,
      hitstunActive: false, hitstunToken: 0,
      deadFrame: null, deathTMs: null,
      variants, def,
      // P3 v1 / §2.1：特殊资源状态（资源名 → {i, value, max}）与资源名下标表；没有资源的角色为 {} / []。
      res, resNames,
      // 玛薇卡规则：普攻命中回战斗意志的 6 帧 ICD（帧）；其它角色恒 0（不影响行为）。
      fsNaIcdUntil: 0,
      // 兹白规则：模式实例 token（旧 ticker 据此自动停止）/ 本次模式内特殊 E 次数 / 达上限后的重入抑制帧 /
      // 普攻命中回 radiance 的 30 帧 ICD。其它角色不触发（规则按角色名匹配）。
      zibaiMode: { token: 0, used: 0, suppressUntil: -1 },
      zibaiNaIcdUntil: 0,
      // v0.22 / P3：夜魂值逐点模型实例（token 让旧 tick / 旧状态移除自动失效；mode = 玛薇卡 ring/bike）。
      nsState: { token: 0, active: false, key: '', mode: '' },
      // v0.22 / P3（v0.27 修订）：桑多涅解码功率状态机（idle / decoding / overdrive；decayToken 让旧衰减 tick 失效）。
      // odPending/odToken：达到 100 后 19 帧的 Overdrive 进入延迟；odHistory：过载区间（fromMs/toMs）供截图帧纯历史查询。
      sandrone: {
        mode: 'idle', token: 0, decayOn: false, decayToken: 0,
        odPending: false, odToken: 0, odHistory: [],
        caActive: false, caToken: 0, beamsLeft: 0, caToBeams: true,
        caExitToken: 0, skillToken: 0,
      },
      _noteTags: new Set(),
    };
  }

  /**
   * v0.22：为“有夜魂逐点规则”的角色建立 nightsoul 资源（数据 TL_RES 已有时只做上限/命座覆盖）。
   * 资源下标：TL_RES.names 里有 nightsoul 就用它的下标（契约固定 2），否则用契约兜底下标 2；
   * 数据代理在 v3.4 若把 10 个夜魂角色的 nightsoul 都写入 TL_RES，这里会直接沿用数据侧 max/init。
   * timedOnly（瓦雷莎/基尼奇）不创建/不覆盖：v0.21 的计时规则已经足够，避免凭空出现 0 值资源。
   */
  _makeNsValueResource(res, resNames, name, key, cons) {
    if (!res || !resNames) return;
    const rule = tlCoreNsValueRule({ name, key });
    if (!rule || rule.timedOnly) return;
    const nm = String(rule.res || 'nightsoul');
    const max = tlCoreNsMaxPoints(rule, cons);
    if (!(max > 0)) return;
    const names = Array.isArray(resNames) ? resNames : [];
    const idx = names.indexOf(nm) >= 0 ? names.indexOf(nm)
      : (rule.resIdx !== undefined && rule.resIdx !== null ? (Number(rule.resIdx) | 0) : TL_NS_RES_IDX_FALLBACK);
    const cur = res[nm];
    if (!cur) {
      res[nm] = { i: idx, value: tlCoreClamp(Number(rule.init) || 0, 0, max), max };
      return;
    }
    // 数据侧已有该资源：只按命座覆盖上限，并把当前值钳进新上限（玛薇卡 C1 80→120 时初值 0 不受影响）。
    cur.max = max;
    cur.value = tlCoreClamp(Number(cur.value) || 0, 0, max);
    if (!(Number(cur.i) >= 0)) cur.i = idx;
  }

  /**
   * v0.22：为桑多涅建立 decoding_power 资源（数据 v3.4 就绪后自动改用 TL_RES 的 max/init）。
   * 数据未就绪时用内部 fallback：`{ i:4, value:0, max:100 }`（契约 §1 规定 v3.4 追加下标 4）。
   */
  _makeSandroneResource(res, resNames, name, key) {
    if (!res || !resNames) return;
    const rule = tlCoreSandroneRule({ name, key });
    if (!rule) return;
    const nm = rule.res;
    const names = Array.isArray(resNames) ? resNames : [];
    const idx = names.indexOf(nm) >= 0 ? names.indexOf(nm) : (Number(rule.resIdx) | 0);
    const cur = res[nm];
    if (!cur) {
      res[nm] = { i: idx, value: tlCoreClamp(Number(rule.init) || 0, 0, rule.max), max: rule.max };
      return;
    }
    cur.max = Number(cur.max) > 0 ? Number(cur.max) : rule.max;
    cur.value = tlCoreClamp(Number(cur.value) || 0, 0, cur.max);
    if (!(Number(cur.i) >= 0)) cur.i = idx;
  }

  /**
   * P4c / §3.1：构建每个技能的充能状态。
   * 只有 charges>1 的 E 会走「多充能新路」；charges===1（绝大多数角色）完全走旧的单 ready 帧逻辑。
   * 数据来源优先级（charges 是“按技能整表替换”语义）：命座差分显式覆盖（变体 chg）> cd 第 4 元素。
   * 基线从 C0 的 TL_ACTIONS 也取一遍：命座 cooldowns 整表替换即使丢了第 4 元素，C0 的多充能也不会被抹掉。
   * Q 本轮不做多充能：数据构建期已把 Q 的 >1 降级为 1，这里再兜底按 1 处理并写一次诊断。
   */
  _buildCdCharges(def, variants, notes, name) {
    const tlActions = (typeof TL_ACTIONS !== 'undefined' && Array.isArray(TL_ACTIONS)) ? TL_ACTIONS : [];
    const fromCd = { E: 1, Q: 1 };
    let explicitE = 0, explicitQ = 0;
    const takeCd = (cd) => {
      if (!Array.isArray(cd) || cd.length < 4) return;
      const skill = (Number(cd[0]) | 0) === 0 ? 'E' : 'Q';
      const n = Number(cd[3]) | 0;
      if (!(n > 1)) return;
      if (skill === 'Q') {
        if (notes && !this._qChargeNote) {
          this._qChargeNote = true;
          notes.push(`${name}：Q 多充能数据（charges=${n}）本轮不启用，已按 1 个充能处理`);
        }
        return;
      }
      if (n > fromCd.E) fromCd.E = n;
    };
    const baseIdx = (def && Array.isArray(def.actions)) ? def.actions : [];
    for (const i of baseIdx) {
      const a = tlActions[i];
      if (a) for (const cd of (a.cd || [])) takeCd(cd);
    }
    for (const v of (variants || [])) {
      for (const cd of (v.cd || [])) takeCd(cd);
      if (v.chg !== null && v.chg !== undefined) {
        const skill = v.a === 'skill' ? 'E' : (v.a === 'burst' ? 'Q' : '');
        if (skill === 'E') explicitE = Math.max(explicitE, Number(v.chg) | 0);
        else if (skill === 'Q') explicitQ = Math.max(explicitQ, Number(v.chg) | 0);
      }
    }
    if (explicitQ > 1 && notes && !this._qChargeNote) {
      this._qChargeNote = true;
      notes.push(`${name}：Q 充能次数差分（charges=${explicitQ}）本轮不启用，已按 1 个充能处理`);
    }
    const maxE = explicitE >= 1 ? explicitE : fromCd.E;
    return {
      E: { max: Math.max(1, maxE), left: Math.max(1, maxE), ready: [] },
      Q: { max: 1, left: 1, ready: [] },
    };
  }

  /* ================= 内部：事件队列 ================= */

  _schedule(frame, kind, data, rec) {
    let f = Math.max(this._frame, Math.round(Number(frame) || 0));
    const tMs = tlCoreMsOf(f);
    // v0.12 / Q48 / D18：同帧内 tick 类事件先于 transition 类事件（gcsim：先 Tick 后动作切换）
    const phase = tlCoreEventPhase(kind);
    const ev = { frame: f, tMs, seq: this._seq++, phase, kind, data: data || {}, dead: false, done: false };
    const arr = this._sched;
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const m = arr[mid];
      if (m.tMs < tMs
        || (m.tMs === tMs && (m.phase < phase || (m.phase === phase && m.seq < ev.seq)))) lo = mid + 1;
      else hi = mid;
    }
    arr.splice(lo, 0, ev);
    if (rec && Array.isArray(rec.events)) rec.events.push(ev);
    return ev;
  }

  /**
   * v0.23 / Q93：hitlag 改了尚未触发事件的 frame / tMs 之后重排调度队列。
   * 键与 _schedule 的二分插入完全一致（tMs, phase, seq）；V8 的 Array#sort 是稳定排序，
   * 因此同键事件的相对顺序与插入时相同（seq 本身唯一，不会出现同键不同序）。
   */
  _resortSched() {
    this._sched.sort((a, b) => (a.tMs - b.tMs) || (a.phase - b.phase) || (a.seq - b.seq));
  }

  /** v0.27：opts.noTime=true → 带 noTime 标记（轴诊断不显示时间轴时刻；用于开场/场景/数据/总结类说明） */
  _worldNote(level, text, opts) {
    if (!text) return;
    this._noteCount++;
    const payload = { text: String(text), level: level || 'info' };
    if (opts && opts.noTime) payload.noTime = true;
    this.rec.emit('WorldNote', this._ms, payload);
  }

  _noteOnce(tag, level, text, opts) {
    if (this._suppressNotes) return;   // v0.29：长按共同效果判定对兄弟阶段做静默预选，不产生/不占用诊断 note
    if (this._noteSeen.has(tag)) return;
    this._noteSeen.add(tag);
    this._worldNote(level, text, opts);
  }

  _run(ev) {
    const d = ev.data || {};
    switch (ev.kind) {
        // v0.44：到达发射器（容量准入）→ 原始 Down/Up 队列 → 实际发射后 +2 帧进入 World 语义。
      case 'inputArrival': this._onInputArrival(d); break;
      case 'inputAutoRelease': {
        const h = d.holdHandle;
        if (h && (h.cancelled || h.dead)) break;
        const q = this._inputQueue;
        if (!q) break;
        const at = Number.isFinite(d.issueMs) ? d.issueMs : this._ms;
        this._macroPressed.delete(d.key); // BGI 到期 KeyUp：先清 pressed；是否被释放门限拒绝由准入记账
        if (h) h.done = true;
        this._inputQueueOffer({ requestKind: 'inputUp', issueMs: at, extra: { autoHold: true } },
          d.key, 'up', 'up', [{ logicalKind: 'up' }], null);
        break;
      }
      case 'rawInputDown': {
        // tap 在原始 Down 被接受时触发一次逻辑点按语义；配对 Up 只结束物理按下/占发射节拍，不再生成第二条动作。
        if (d.logicalKind === 'down') this._onInputDown(d.key, d.extra || d);
        else if (d.logicalKind === 'tap' || d.logicalKind === 'swap') {
          this._onInputTap(d.key);
        }
        break;
      }
      case 'rawInputUp': {
        // tap 的配对 Up 不再回调 _onInputTap 已经表达的语义；hold 的 Up 才真正结束长按/移动。
        if (d.logicalKind === 'up') this._onInputUp(d.key);
        break;
      }
      case 'rawSwapDirect': this._onSwapInput(Number(d.slot) | 0); break;
        // 未开启队列时的直测分支（旧回归）；开启后上方从 inputArrival 分流，不会再走到这里。
      case 'inputDown':
        this._macroPressNote('inputDown', d.key);
        if (this._keyMacroGateAdmit(ev.kind, d.key, d.issueMs)) this._onInputDown(d.key, d);
        break;
      case 'inputUp':
        this._macroPressNote('inputUp', d.key);     // v0.43-4：BGI KeyUp 无论是否被门控丢弃都清 pressed
        if (this._keyMacroGateAdmit(ev.kind, d.key, d.issueMs)) this._onInputUp(d.key);
        break;
      case 'inputTap':
        this._macroPressNote('inputTap', d.key);    // v0.43-4：KeyPress/ButtonClick = SetPressed(false)+down+up
        if (this._keyMacroGateAdmit(ev.kind, d.key, d.issueMs)) this._onInputTap(d.key);
        break;
      case 'inputSwap': {
        // v0.43-4：保留 inputSwap 接口/同帧优先级；自动切人的实际按键 = SwitchMemberN 数字键 KeyPress（tap），
        // 与 raw 数字键同键过 50ms 门控。被丢只跳过本次 _onSwapInput，X/后续命令/原重试循环不受影响。
        const slot = Number(d.slot) | 0;
        const valid = slot >= 0 && slot < this.chars.length;
        if (valid) {
          const digit = String(slot + 1);
          this._macroPressNote('inputTap', digit);
          if (!this._keyMacroGateAdmit('inputTap', digit, d.issueMs)) break;
          if (this._held.has(digit)) this._onInputUp(digit);   // KeyPress 先结束同键旧按住（仅已送达的 tap）
        }
        this._onSwapInput(d.slot);
        break;
      }
      case 'releaseAll': {
    // v0.43-4 / v0.44：BGI ReleaseAll：快照 BGI 侧 pressed 并清空；逐键真实 inputUp 尝试（全局 FIFO，松开门限），不产生伪键/事件。
        const keys = Array.from(this._macroPressed.keys());
        this._macroPressed.clear();
        for (const k of keys) {
          if (this._keyMacroGateAdmit('inputUp', k, d.issueMs)) this._onInputUp(k);
        }
        break;
      }
      case 'swapEnd': this._onSwapEnd(); break;
      case 'actionEnd': this._onActionEndEvent(d.rec); break;
      case 'actionAnimEnd': this._onActionAnimEndEvent(d.rec); break;
      case 'hit': this._onHitEvent(d.rec, d.hmIdx); break;
      case 'hitLaunch': this._onHitLaunch(d.rec, d.hmIdx); break;
      case 'effectAdd': this._onEffectAdd(d.rec, d.efIdx, !!d.late, !!d.worldLevel); break;
      case 'effectRemove': this._onEffectRemove(d.charKey, d.statusKey, d.token); break;
      // v0.30：达达利亚近战 30s 自然到期（eCast+1800；先于同帧输入结算 → 自然退出 / C6 reset；见 _onTartaMeleeExpire）
      case 'tartaMeleeExpire': this._onTartaMeleeExpire(d); break;
      case 'cooldown': this._onCooldown(d.rec, d.cdIdx, d.cdTuple); break;
      case 'cdRecharge': this._onCdRecharge(d.charKey, d.skill, d.token); break;
      case 'energy': this._onEnergy(d.rec, d.enIdx); break;
      case 'resource': this._onResource(d.rec, d.srIdx, d.consumeAllIdx); break;
      // v0.27 / P3：HP 变化规则表（治疗 / 加血 / 扣血 / 生命之契）的执行事件（动作/状态/命中触发器统一排期）
      case 'hpMech': this._onHpMech(d); break;
      case 'specialResTick': this._onSpecialResTick(d.charKey, d.token); break;
      // v0.26 / P3：菈乌玛草露生成 tick（月辉窗口内每 146f +1）/ 丝柯克 hold E +18f 虚空裂隙吸收
      case 'laumaDewTick': this._onLaumaDewTick(d.charKey, d.token); break;
      case 'laumaDeerBleed': this._onLaumaDeerBleedTick(d.charKey, d.token); break;
      case 'skirkRiftAbsorb': this._onSkirkRiftAbsorb(d.charKey, d.rec); break;
      case 'varesaPts': this._onVaresaPts(d.charKey, d); break;
      case 'wandererPoints': this._onWandererPointsTick(d); break;
      // v0.43-5 / A4：独立QueueAttack的四箭（发射/命中均是世界级任务，不挂原动作rec，不随动作取消）。
      case 'wandererA4Launch': this._onWandererA4Arrow(d, false); break;
      case 'wandererA4Hit': this._onWandererA4Arrow(d, true); break;
      // v0.43-5 / 第三包：布伦妮 C4 的 QueueAttackWithSnap(delay=63) 命中（世界级，不随动作取消）。
      case 'pruneC4Hit': this._onPruneRicochetHit(d); break;
      // v0.43-5 / 第三包-A8：burst DoT 真实 Swirl → QueueAttack(delay=45) 的 A1 命中（世界级，不随动作取消）。
      case 'pruneA1Hit': this._onPruneA1Hit(d); break;
      // v0.43-5 / A9：哥伦比娅 月露重击的 QueueCharTask(ConsumeDew(1),43+windup) 与 A4 18s 计数归零任务。
      case 'columbinaDewConsume': this._onColumbinaDewConsume(d); break;
      case 'columbinaA4Timer': this._onColumbinaA4Timer(d); break;
      case 'kinichPts': this._onKinichPts(d.charKey, d); break;
      case 'nsTick': this._onNsTick(d.charKey, d.token, d); break;
      case 'sandroneTick': this._onSandroneTick(d.charKey, d.token, d); break;
      case 'particleDrop': this._onParticleDrop(d.rec, d.paIdx); break;
      case 'particleAbsorb': this._onParticleAbsorb(d.charKey, d.element, d.count); break;
      // v0.23 / Q92（R-RX2 / R-RX8）：元素附着到期清理 / 效果元素附着周期 tick（世界级事件）
      case 'rxExpire': this._onRxExpire(d); break;
      case 'rxElemApp': this._onRxElemApp(d); break;
      // v0.29 / 菲谢尔 recast：Oz tick 计时重锚（recast +2f；行字段 tickReanchor 门控，其它角色/状态零影响）
      case 'recastTickReset': this._onRecastTickReset(d); break;
      // v0.25 / D20：动态吸收条目（Kazuha Q / Lynette BogglecatBox）的吸收检查（世界级事件）
      case 'rxAbsorbCheck': this._onRxAbsorbCheck(d); break;
      case 'normalReset': this._onNormalReset(d.charKey, d.token); break;
      case 'bufferCheck': this._onBufferCheck(d.token); break;
      // v0.36：仍按住的移动键在新动作的 to_walk 窗口（或该动作已自然结束）时提交 walk
      case 'heldMoveCheck': this._onHeldMoveCheck(d); break;
      // v0.39：夏洛蒂长按 E 构图期静默移动（仅影响剩余接近时间；不发 walk、不占 c.action、不取消 E）
      case 'charlotteHoldMove': this._onCharlotteHoldMove(d.token); break;
      case 'holdProbe': this._onHoldProbe(d.key, d.token); break;
      // v0.28：长按动态阶段——阶段 entry 晋升 / 剑长柄重击触发帧
      case 'holdPromote': this._onHoldPromote(d.token); break;
      case 'chargePromote': this._onChargePromote(d.key, d.token); break;
      case 'enemyAttack': this._onEnemyAttack(d); break;
      case 'hitstunEnd': this._onHitstunEnd(d.charKey, d.token); break;
      case 'airLand': this._onAirLand(d.charKey, d.token); break;
      case 'plungeRecogLand': this._onPlungeRecogLand(d); break;
      // v0.34 / 莉奈娅：隔离规则的 world-level 任务（状态刷新 / 停手转 super / #4 露米 / 周期命中 / CD / 粒子）
      case 'linneaRecastStatus': this._linneaRecastStatus(d); break;
      case 'linneaRecastTimeout': this._linneaRecastTimeout(d); break;
      case 'linneaBurstResummon': this._linneaBurstResummon(d); break;
      case 'linneaMillionHit': this._linneaMillionHit(d); break;
      case 'linneaStandardTick': this._linneaStandardTick(d); break;
      case 'linneaSuperTick': this._linneaSuperTick(d); break;
      case 'linneaPound2': this._linneaPound2(d); break;
      case 'linneaCooldown': this._linneaCooldown(d); break;
      case 'linneaParticleDrop': this._linneaParticleDrop(d); break;
      default: break;
    }
  }

  /* ================= 内部：输入与动作开始 ================= */

  _onInputDown(key, data) {
    // v0.43-4：数字键 / 未建模原生键只登记真实按住，不进入 _press（不产生动作/缓冲/取消/受击预输入）。
    // 有效数字键 1..N 在按下沿触发切人（等同 SwitchMemberN 一次 KeyDown）；无效数字与不透明键仅登记 _held。
    const keyKind = this._inputKeyKind(key);
    if (keyKind !== 'action') {
      const k = tlCoreMacroCanonKey(key);
      if (!k || this._held.has(k)) return;
      const token = ++this._inputToken;
      this._held.set(k, { frame: this._frame, token });
      if (keyKind === 'digit') {
        const slot = this._numberSlotOfKey(k);
        if (slot >= 0) this._onSwapInput(slot);
      }
      return;
    }
    if (this._held.has(key)) return;
    const token = ++this._inputToken;
    this._held.set(key, { frame: this._frame, token });
    // v0.39：夏洛蒂长按 E 构图期（含满画幅动作仍在播）的 WASD 只登记真实键控与静默移动；
    // 不走 _press 的普通“缓冲到 to_walk→取消 E”路径，否则会吞掉 P+112 的命中/效果；不产生 walk 事件。
    if (/^[WASD]$/i.test(key)) {
      const fgMove = this.chars[this._foregroundSlot];
      if (this._onCharlotteMoveKeyDown(fgMove, key)) return;
    }
    // v0.28：彻底清除“超时空预知输入”——不再扫描 _sched 里的未来 inputUp 求 holdFrames / 已知松开帧。
    // 按住时长只有在真实 keyup 到达（或阶段 entry 到达且仍按住）时才可得知；_press 只按“基础阶段”起步，
    // 后续由 _beginHold / _onHoldPromote / _resolveHoldRelease 动态定档（见下方 v0.28 长按动态阶段）。
    const forceAction = (data && (data.forceAction === 'charge' || data.forceAction === 'aim')) ? data.forceAction : null;
    // 特化 forceAction（那维/恰斯卡/桑多涅，BGI 显式节拍）：按下即直起、不走动态长按阶段，保持 v0.27 行为；
    // 按住时长由调度器在按下前确定并随 keydown 告知（data.holdMs，不是预读未来 keyup），供 hold 档变体选择。
    let holdFrames = 0, known = false;
    if (forceAction) {
      const fm = Number(data && data.holdMs);
      if (isFinite(fm) && fm > 0) { holdFrames = Math.max(1, Math.round(fm * 60 / 1000)); known = true; }
    }
    // v0.31：BGI 特化 charge 的实按帧数随 meta 传入（缓冲放行时据此分 short/full/N1，不因放行早于 keyup 误判点按）
    this._press(key, holdFrames, known, { forceAction, hold: !forceAction, forceHoldFrames: known ? holdFrames : 0 });
  }

  /**
   * v0.20 / Q77（契约 §4 ActionStart.pressFrame/releaseFrame）：按键输入接收帧（游戏侧 60fps 帧号）。
   * 只挂在“真正开始了一个动作”的有效输入上：_press / holdProbe / 缓冲放行才调用；被拒绝、被取消、
   * 只改腾空状态的输入（X / 窗口内跳跃滑翔）不会产生 ActionStart，也就不会挂到任何动作段。
   * 未知帧一律 null（轴侧不显示该行），不写 0 以免和「第 0 帧」混淆。
   */
  _inputInfo(key, pressFrame, releaseFrame) {
    const pf = Number(pressFrame);
    const rf = (releaseFrame === null || releaseFrame === undefined || releaseFrame === '') ? NaN : Number(releaseFrame);
    return {
      key: String(key || ''),
      pressFrame: (isFinite(pf) && pf >= 0) ? Math.round(pf) : null,
      releaseFrame: (isFinite(rf) && rf >= 0) ? Math.round(rf) : null,
    };
  }

  /**
   * Q77：预输入缓冲里的按键信息 → ActionStart 输入帧。
   * 松开帧只认真实已处理的 keyup（releaseFrame）；未知 = 放行时仍按住（null，
   * 等 _onInputUp 回填）。按下帧取缓冲建立时的接收帧（真实按下帧，不是放行帧）。
   */
  _bufferInputInfo(b) {
    if (!b) return null;
    const rel = (b.releaseFrame !== null && b.releaseFrame !== undefined) ? b.releaseFrame : null;
    return this._inputInfo(b.key, b.pressFrame, rel);
  }

  _onInputUp(key) {
    // v0.43-4：数字键（含无效/越界）与未建模原生键只结束真实按住；无长按/移动/冲刺/缓冲等动作侧效应。
    if (this._inputKeyKind(key) !== 'action') {
      const k = tlCoreMacroCanonKey(key);
      this._held.delete(k);
      this._holdProbe.delete(k);
      return;
    }
    // v0.28：真实松开 → 长按阶段结算（非最大档按 shift 后移；最大档已排期只回填 releaseFrame）。
    // 必须在 _held.delete 之前处理：晋升/结算时若仍按住，ActionStart 需登记到 held.starts 等这里回填。
    {
      const hold = this._hold;
      const fgH = this.chars[this._foregroundSlot];
      if (hold && fgH && hold.charKey === fgH.key && hold.key === key) {
        if (hold.mode === 'chargeN1') {
          // 剑/长柄：N1 已在 press 起手（最大阶段，不 shift）。trigger 前松开 → 只有 N1；
          // 同帧到达 trigger 且 inputUp 先于 chargePromote → 保留 hold，由 chargePromote 触发（releaseFrame 已记）。
          hold.releaseFrame = this._frame;
          if (this._frame < hold.triggerFrame || hold.auto) this._hold = null;
        } else {
          this._resolveHoldRelease(fgH, hold);
        }
      }
    }
    // v0.20 / Q77（契约 §4 ActionStart.pressFrame/releaseFrame）：这次按住的「松开接收帧」回填到它产生的
    // ActionStart 事件上。holdProbe（按住未知 → 第 12 帧升级重击/瞄准）与「缓冲放行时仍按住」都拿不到松开帧，
    // 只能等这里补写；事件对象在模拟结束后才被轴消费，因此改 payload 安全（Recorder 里存的是同一对象引用）。
    const heldUp = this._held.get(key);
    if (heldUp && Array.isArray(heldUp.starts)) {
      for (const ev of heldUp.starts) {
        if (ev && (ev.releaseFrame === null || ev.releaseFrame === undefined)) ev.releaseFrame = this._frame;
      }
    }
    this._held.delete(key);
    // v0.39：E 已满画幅晋升后 _hold=null，keyup 不再进上面的结算；这里在真实松开帧收尾“长按状态”，
    // 关闭剩余接近时间的慢速区间（E 动作本身继续到 P+112/P+110/P+138，不取消）。
    if (key === 'E') {
      const fgUpE = this.chars[this._foregroundSlot];
      if (fgUpE) this._onCharlotteEKeyUp(fgUpE);
    }
    // v0.39：移动是 WASD 集合的组合，不再“松开最后登记的那一个键就清掉整份延续”。
    // 任一键松开都按剩余仍按住的集合校正代表键（方向暂时为 0 则挂起）；最后一个仍按住的移动键也松开才清空。
    // 已提交过的 walk ActionStart 的 releaseFrame 已在上方回填。
    this._refreshMoveHoldAfterMoveKeyUp(key);
    this._dropStaleWalkBufferOnMoveUp(key);
    // v0.39：WASD 集合变化后同步夏洛蒂构图期静默移动（方向变化/松开/中途停又走）；普通角色/动作无副作用。
    {
      const fgMoveUp = this.chars[this._foregroundSlot];
      if (fgMoveUp) this._syncCharlotteHoldMove(fgMoveUp, this._frame, 'keyup');
    }
    this._holdProbe.delete(key);
    // v0.36：待定长按松键后（如剑/长柄 LMB 在 charge 晋级前松开）若还有仍按住的移动键待提交，立即按当前动作复查。
    if (!this._hold && this._moveHold && this._moveDirIndex() !== 0) {
      const fgM = this.chars[this._foregroundSlot];
      if (fgM && this._moveHold.charKey === fgM.key && fgM.action
        && this._moveHold.pendingActionId === fgM.action.actionId) {
        this._schedule(Math.max(this._frame + 1, this._walkUnlockFrame(fgM.action)), 'heldMoveCheck',
          { token: this._moveHold.token, actionId: fgM.action.actionId });
      }
    }
    // v0.27 / P3：桑多涅特化重击——BGI 松开左键 = CA 结束（游戏里松键即停止 Fagio 的攻击；gcsim 无 keyup 概念，
    // 默认 beams 路径等价于 exitCA）。若 CA 已自然结束（末束/Overdrive）则无事发生；只改解码/光束 tick 与动作收尾。
    if (key === 'LMB') {
      const fgSd = this.chars[this._foregroundSlot];
      if (fgSd && fgSd.sandrone && (fgSd.sandrone.caActive || fgSd.sandrone.mode === 'decoding')) {
        this._sandroneOnCaRelease(fgSd);
      }
    }
    // Q46：记录缓冲中左键预输入的实际松开帧（按住时长 = 松开帧 − 按下帧；预输入窗口不重置计时）
    const b = this._buffer;
    const fg = this.chars[this._foregroundSlot];
    if (b && b.key === key && fg && b.charKey === fg.key
      && (b.releaseFrame === null || b.releaseFrame === undefined)) {
      b.releaseFrame = this._frame;
      // v0.28：剑/长柄 LMB 预输入在 N1 的 to_attack 窗口之后、阈值帧之前松开 → 立刻按 N1 放行（不必等阈值确认帧）
      if (b.holdKey === 'LMB' && fg.action && fg.action.a === 'attack') {
        const hm = this._holdModeFor(fg, 'LMB');
        if (hm && hm.mode === 'chargeN1') {
          const cur = fg.action;
          const fAtk = (cur.f && cur.f[2] !== undefined) ? Number(cur.f[2]) : Number(cur.al) || 0;
          const P = (b.pressFrame !== null && b.pressFrame !== undefined && isFinite(Number(b.pressFrame))) ? Number(b.pressFrame) : this._frame;
          const baseWin = cur.startFrame + fAtk;
          if (this._frame >= baseWin && this._frame < P + this._chargeThresholdFrames(fg)) {
            this._onBufferCheck(b.token);
          }
        }
      }
    }
    // R-A9：松开冲刺键或移动键 → 持续冲刺结束（后摇按“移动”处理，不再额外扣体力）
    const c = this.chars[this._foregroundSlot];
    if (c && c.sprint && c.sprint.active && !this._sprintKeysHeld()) this._endSprint(c, 'release');
  }

  _onInputTap(key) {
    const k = tlCoreMacroCanonKey(key);
    // v0.43-4（扩自 v0.39 WASD 小范围）：BGI InputChannelBase.KeyPress/ButtonClick 对所有键都会先 SetPressed(key,false)，
    // 再发 down+up。所以任何键仍按住时收到 keypress，旧 hold 应在点按帧先结束（仅已送达的 tap 内部操作，不额外计门控）。
    if (this._held.has(k)) this._onInputUp(k);
    const kind = this._inputKeyKind(k);
    if (kind === 'digit') {
      const slot = this._numberSlotOfKey(k);
      if (slot >= 0) this._onSwapInput(slot);
      return;
    }
    if (kind === 'opaque') return;
    this._press(k, 0, true, { tap: true });
  }

  /* ================= v0.28：长按动态阶段（无预知输入） =================
   * 规则：动作在松开前已经开始发生、长按时长只改变变体时：
   *  - 最大阶段：到达 entry 且仍按住 → 晋升最大档，按原 offsets 排期（不 shift；offset<entry clamp 到 entry）；
   *  - 非最大阶段：真实松开时结算，shift = 松开帧 − 该阶段 entry 帧（按下当帧松开即进入的基础档 entry=0）；
   *    事件 / 取消窗口 f / al 全部后移 shift；hitLaunch/Hit/effectAdd clamp 到 >= 松开帧；CD/能量/粒子纯 shift；
   *  - 剑/长柄 LMB：按下即 N1（最大阶段，不 shift）；trigger = max(N1.f[to_charge], TL_CHARGE_HOLD 阈值帧)，
   *    仍按住到 trigger → 取消 N1、在 trigger 帧起 charge（不 shift）；trigger 前松开 → 仅 N1；
   *  - 法器/大剑 LMB：按下占位 N1（不排期）；达阈值 → 丢 N1、以 press 为锚起 charge（事件 max(阈值, press+offset)）；
   *    未达阈值松开 → N1 非最大档 shift=release；
   *  - 特化 forceAction（那维/恰斯卡/桑多涅）不走本机制（按下直起，保持原行为）。
   */

  /**
   * v0.37：合成 LMB 动作的当前状态可用性（只看带 placeholder 的凑数候选）。
   * 仅 `_checkActionStart` 的 `pr` 拒绝不够：LMB 若先被 `_holdModeFor`/`_intentFor` 当成 chargeDirect
   * 长按、到阈值后才被 pr 拒绝，会既无重击也无普攻落地（Q 普攻被吞）。所以预选阶段必须先在
   * 所有合成候选里找“没有被当前激活状态 pr 禁用”的一个；全部被禁则回落原有普通 attack 路径。
   * 真实变体（无 placeholder）不经过本判断，旧行为不变。
   */
  _placeholderLmbActionAllowed(c, action) {
    const cands = ((c && Array.isArray(c.variants)) ? c.variants : [])
      .filter((v) => v && v.a === action && v.placeholder && v.placeholder.kind === 'timing-approx');
    if (!cands.length) return true;
    const stateIdx = this._statusIndexSet(c);
    return cands.some((v) => {
      for (const p of (Array.isArray(v.pr) ? v.pr : [])) {
        if (Array.isArray(p) && (Number(p[0]) | 0) === 1 && stateIdx.has(Number(p[1]))) return false;
      }
      return true;
    });
  }

  /** 长按敏感判定：E 技能有 hold 档 / LMB 有重击或瞄准变体（弓） */
  _holdModeFor(c, key) {
    if (!c || c.deadFrame !== null || !c.variants || !c.variants.length) return null;
    if (key === 'E') {
      if (tlV039IsEscoffier(c)) return { mode: 'escoffierE', key };
      const tiers = this._holdTiers(c, 'skill');
      if (!tiers || tiers.length < 2) return null;
      return { mode: 'skill', key };
    }
    if (key === 'LMB') {
      if (c.wp === 'bow') {
        if (c.variants.some((v) => v && v.a === 'aim') && this._placeholderLmbActionAllowed(c, 'aim')) return { mode: 'aim', key };
        return null;
      }
      if (!c.variants.some((v) => v && v.a === 'charge')) return null;
      if (!this._placeholderLmbActionAllowed(c, 'charge')) return null;
      return { mode: (c.wp === 'sword' || c.wp === 'polearm') ? 'chargeN1' : 'chargeDirect', key };
    }
    return null;
  }

  _holdTiers(c, action) {
    if (typeof TL_HOLD === 'undefined' || !TL_HOLD || !c) return null;
    const tab = TL_HOLD[c.key];
    let tiers = tab && Array.isArray(tab[action]) ? tab[action] : null;
    // v0.37：真实 TL_HOLD 无此档时，才读独立凑数层（真实档位永远优先）。
    if ((!tiers || !tiers.length) && typeof TL_PLACEHOLDER !== 'undefined' && TL_PLACEHOLDER &&
        TL_PLACEHOLDER.hold && TL_PLACEHOLDER.hold[c.key] && Array.isArray(TL_PLACEHOLDER.hold[c.key][action])) {
      tiers = TL_PLACEHOLDER.hold[c.key][action];
    }
    return tiers && tiers.length ? tiers : null;
  }

  /** 变体首个 hitmark/effect 偏移（帧；aim tap 缺 releaseFrame 时兜底 entry） */
  _firstHitOffsetFrames(c, action, p) {
    let best = null;
    for (const v of (c.variants || [])) {
      if (!v || v.a !== action || String(v.p || '') !== String(p || '')) continue;
      for (const hm of (v.hm || [])) {
        if (!Array.isArray(hm)) continue;
        const off = tlCoreQueueFrame(Number(hm[0]) || 0);
        if (best === null || off < best) best = off;
      }
      for (const ef of (v.ef || [])) {
        if (!Array.isArray(ef)) continue;
        const off = tlCoreQueueFrame(Number(ef[1]) || 0);
        if (best === null || off < best) best = off;
      }
    }
    return best;
  }

  /**
   * 档位 entry 帧（从按下帧起）：tap=0；aim tap=首 hitmark；hold 档=阶段进入时间。
   * v0.29（用户 2026-12-16 规则 B）：TL_HOLD 每档显式 `entry` 优先（gen 写入；duration/aim=首 hitmark 证据帧，
   * stage/boolean/nsConditional=min(本档 CD 起, 首 hitmark 证据帧)）；缺失（fixture/旧数据）回退旧口径
   * （releaseFrame 证据帧或 holdMs 反推）。
   */
  _tierEntryFrames(c, action, tier, tierIdx) {
    if (tier && tier.entry !== undefined && tier.entry !== null && isFinite(Number(tier.entry))) {
      if (tierIdx <= 0 && action !== 'aim') return 0;
      return Math.max(1, Math.round(Number(tier.entry)));
    }
    if (tierIdx <= 0) {
      if (action === 'aim') {
        const rf = Number(tier && tier.releaseFrame);
        if (isFinite(rf) && rf > 0) return Math.max(1, Math.round(rf));
        return Math.max(1, this._firstHitOffsetFrames(c, 'aim', String((tier && tier.p) || '')) || 0);
      }
      return 0;
    }
    const rf = Number(tier && tier.releaseFrame);
    if (isFinite(rf) && rf > 0) return Math.max(1, Math.round(rf));
    const ms = Number(tier && tier.holdMs) || 0;
    return Math.max(1, Math.ceil((ms - 0.5) * 60 / 1000));
  }

  /**
   * v0.29（用户 2026-12-16 规则 A）：长按档的“区分事件 F”与“共同效果”判定（运行时、按当前状态与已选变体，不预知输入）。
   *  - 共同效果：同一动作各可选择阶段（skill：TL_HOLD.skill 的 tap/hold=1[/hold=2]；aim：TL_HOLD.aim 的 tap/hold=1[/hold=2]，
   *    不含基础 N1 档）在当前状态下各自选中的变体里“同状态键、同 start 偏移”都出现的效果（求交集）。
   *    共同效果不参与阶段选择/F（不因它把 entry 定在 0）、不受 entry 推迟与松开偏移，固定锚定在动作起手帧 + offset。
   *    上下文相关：如伊法冷 E 的 tap/hold=1 都是进入型（NS@0、plunge-available@598 共同）；NS 内 hold=1 是 skillPlunge
   *    （无 ef），交集为空；玛薇卡 NS 态共同 NS@0，重按窗口态共同 recast-cd@0。
   *  - F = 该档首个区分事件（首 hitmark：snapshot>0 用 snapshot，否则 damage_delay / 首非共同效果 start / 首 CD 起）的最小者；
   *    无区分事件 → 0。hold 档恒有 F <= entry（非 duration 的 entry=min(CD,hit)，duration/aim 的 entry=hit），
   *    故非最大档 A=max(entry,F)=entry；F 实际驱动 tap/基础档（entry=0）的偏移锚点。
   *  - ctx：{ action:'skill'|'aim'|'attack', p, base, baseNi, holdTier }；chosenV = 本次已选中的变体。
   * 返回 { common:Set<'statusKey|start'>, F:number }。
   */
  _holdStageFx(c, ctx, chosenV) {
    const empty = new Set();
    if (!c || !ctx || !chosenV) return { common: empty, F: 0 };
    const action = String(ctx.action || '');
    const chosenKey = String(ctx.p || '');
    let common = empty;
    // 基础档（弓 N1 / 直起重击 N1 占位）不参与“可选择阶段”交集：其效果均按区分事件处理。
    if (!ctx.base && (action === 'skill' || action === 'aim')) {
      const tiers = this._holdTiers(c, action) || [];
      const stages = [];
      for (let i = 0; i < tiers.length; i++) {
        const p = String((tiers[i] && tiers[i].p) || '');
        if (i > 0 && !c.variants.some((v) => v && v.a === action && String(v.p || '') === p)) continue;
        stages.push({ p, i });
      }
      const setOf = (v) => {
        const s = new Set();
        for (const ef of ((v && v.ef) || [])) {
          if (!Array.isArray(ef)) continue;
          s.add(this._statusKeyOf(ef) + '|' + String(Number(ef[1]) || 0));
        }
        return s;
      };
      let inter = null;
      for (const st of stages) {
        let sv;
        if (st.p === chosenKey) sv = chosenV;
        else {
          // 兄弟阶段按当前状态选变体（仅用于共同效果求交；压制其诊断 note，避免未选阶段产生噪声/占掉 _noteOnce）
          const prev = this._suppressNotes || 0;
          this._suppressNotes = prev + 1;
          try {
            sv = this._pickVariant(c, { action, p: st.p, holdTier: st.i | 0, ni: 0 });
          } finally {
            this._suppressNotes = prev;
          }
        }
        const s = setOf(sv);
        inter = inter === null ? s : new Set([...inter].filter((k) => s.has(k)));
      }
      if (inter) common = inter;
    }
    // F：区分事件最小偏移（排除共同效果）。
    let F = Infinity;
    for (const hm of (chosenV.hm || [])) {
      if (!Array.isArray(hm)) continue;
      const snap = Number(hm[0]) || 0;
      let dmg = Number(hm[1]);
      if (!isFinite(dmg) || dmg < snap) dmg = snap;
      const cand = snap > 0 ? snap : dmg;
      if (isFinite(cand) && cand >= 0) F = Math.min(F, cand);
    }
    for (const ef of (chosenV.ef || [])) {
      if (!Array.isArray(ef)) continue;
      const start = Number(ef[1]) || 0;
      const k = this._statusKeyOf(ef) + '|' + String(start);
      if (common.has(k)) continue;
      F = Math.min(F, start);
    }
    for (const cd of (chosenV.cd || [])) {
      if (!Array.isArray(cd)) continue;
      F = Math.min(F, Number(cd[1]) || 0);
    }
    if (!isFinite(F)) F = 0;
    return { common, F: Math.max(0, F) };
  }

  /** v0.37：真实 TL_CHARGE_HOLD 优先；没有真实表时才读独立凑数层的 chargeHold。 */
  _chargeHoldTable(c) {
    if (!c) return null;
    const real = (typeof TL_CHARGE_HOLD !== 'undefined' && TL_CHARGE_HOLD && TL_CHARGE_HOLD[c.key]) || null;
    if (real) return real;
    if (typeof TL_PLACEHOLDER !== 'undefined' && TL_PLACEHOLDER && TL_PLACEHOLDER.chargeHold && TL_PLACEHOLDER.chargeHold[c.key]) {
      return TL_PLACEHOLDER.chargeHold[c.key];
    }
    return null;
  }

  /** LMB 重击阈值帧（TL_CHARGE_HOLD/凑数表；缺表回退 0.2s 经验值） */
  _chargeThresholdFrames(c) {
    const tab = this._chargeHoldTable(c);
    const hf = tab ? Number(tab.holdFrames) : NaN;
    if (isFinite(hf) && hf > 0) return Math.round(hf);
    return Math.max(1, Math.round(this._lmbHoldProbeDelay(c)));
  }

  /**
   * v0.31 / 那维短重击（TL_CHARGE_HOLD[c.key].short；raw-v41）：非空仅当该角色带 short 规则（当前仅那维莱特）。
   * 语义（neuvillette/charge.go:69-81,154-193）：同一 LMB 按住时长 H 分档 ——
   *   H ≥ full 阈值（232f）→ full CA（p=''，原逻辑）；minHoldFrames（15f/250ms）≤ H < 232 → short CA（p='short=1'）；
   *   H < 15f → 点按/极短 → N1（无预知：真实松开才结算；BGI 特化 charge(ms) 用调度器给出的实按 holdFrames）。
   * 其它角色 / 无 short 字段（旧数据、fixture）→ null，行为逐字不变。
   */
  _chargeShortRule(c) {
    if (!c) return null;
    const tab = (typeof TL_CHARGE_HOLD !== 'undefined' && TL_CHARGE_HOLD && TL_CHARGE_HOLD[c.key]) || null;
    const s = tab && tab.short;
    if (!s || typeof s !== 'object') return null;
    const p = String(s.p || 'short=1');
    const min = Number(s.minHoldFrames);
    if (!p || !isFinite(min) || min <= 0) return null;
    return { p, minHoldFrames: Math.round(min), fullHoldFrames: this._chargeThresholdFrames(c) };
  }

  /**
   * 建长按计划并排晋升探针。
   * opts.originFrame = 真实按下帧（按住时长/entry 的起点）；opts.actionFloor = 动作最早起手帧
   * （正常按下 = originFrame；缓冲放行 = 放行帧）；opts.releaseFrame = 已知真实松开帧（仍按住 = null）。
   */
  _beginHold(c, key, mode, opts) {
    const P = (opts && opts.originFrame !== undefined) ? Math.max(0, Math.round(Number(opts.originFrame) || 0)) : this._frame;
    const S = (opts && opts.actionFloor !== undefined) ? Math.max(0, Math.round(Number(opts.actionFloor) || 0)) : P;
    const R = (opts && opts.releaseFrame !== undefined) ? opts.releaseFrame : null;
    const hold = {
      token: ++this._inputToken, key, charKey: c.key, mode: mode.mode,
      originFrame: P, actionFloor: S, releaseFrame: R, auto: false,
      stageIdx: 0, maxIdx: 0, stages: null, triggerFrame: 0, rec: null,
      baseNi: (c.normalCounter | 0) + 1, thresholdFrames: 0, _nextEntry: 1,
    };
    this._hold = hold;
    const hf0 = Math.max(0, S - P);
    if (mode.mode === 'escoffierE') {
      // v0.39：新 E 被接受起手（S）即结束旧即兴（先结束旧模式，再执行新动作）。
      // 待定期间不建 rec；其它键沿用 _bufferDuringHold/_holdProvisionalUnlock。
      this._v039RemoveImpromptu(c, 'escoffier-recast');
      hold.stages = null;
      hold.maxIdx = 1;
      hold.triggerFrame = S + TL_V039_ESCOFFIER.holdEnterFrames;
      this._schedule(Math.max(S + 1, hold.triggerFrame), 'holdPromote', { token: hold.token });
      return hold;
    }
    if (mode.mode === 'skill' || mode.mode === 'aim') {
      const action = mode.mode === 'skill' ? 'skill' : 'aim';
      let tiers = this._holdTiers(c, action);
      if (!tiers || !tiers.length) tiers = [{ p: '', holdMs: 0 }];
      const stages = [];
      // 弓：基础档 = N1（按下当帧松开即进入的阶段，entry=0）；其余档 = aim tap / hold=1/2
      if (mode.mode === 'aim') stages.push({ entry: 0, action: 'attack', p: '', holdTier: 0, ni: hold.baseNi, base: true });
      for (let i = 0; i < tiers.length; i++) {
        const p = String((tiers[i] && tiers[i].p) || '');
        if (i > 0 && !c.variants.some((v) => v && v.a === action && String(v.p || '') === p)) continue;
        // holdTier 保持旧口径 = 档位下标（tap=0 / hold=1→1 / hold=2→2；弓的 aim tap 也是 0），供 ActionStart.holdTier /
        // TL_FXHITS 的 action_start h 档选择（data28 v0.28：钟离岩脊 tap=24 / hold=48、希格雯 616/1133/1533）读取。
        stages.push({ entry: this._tierEntryFrames(c, action, tiers[i], i), action, p, holdTier: i, ni: 0 });
      }
      for (let i = 1; i < stages.length; i++) if (stages[i].entry <= stages[i - 1].entry) stages[i].entry = stages[i - 1].entry + 1;
      hold.stages = stages;
      hold.maxIdx = stages.length - 1;
      let idx = 0;
      for (let i = 1; i < stages.length; i++) if (stages[i].entry <= hf0) idx = i;
      hold.stageIdx = idx;
      hold._nextEntry = idx + 1;
      if (idx >= hold.maxIdx) {
        hold.auto = true;
        hold.triggerFrame = S;
      } else {
        hold.triggerFrame = P + stages[hold._nextEntry].entry;
        this._schedule(Math.max(S + 1, hold.triggerFrame), 'holdPromote', { token: hold.token });
      }
      this._beginCharlotteHold(c, hold);
      return hold;
    }
    // chargeDirect：占位 N1（不排期）+ 阈值探针
    hold.thresholdFrames = this._chargeThresholdFrames(c);
    hold.maxIdx = 1;
    hold.triggerFrame = P + hold.thresholdFrames;
    if (hf0 >= hold.thresholdFrames) hold.auto = true;
    else this._schedule(Math.max(S + 1, hold.triggerFrame), 'holdPromote', { token: hold.token });
    return hold;
  }

  /**
   * 最大档晋升：ActionStart 在按下帧（缓冲放行时为放行帧），事件按原 offsets 从锚点排期（不 shift）。
   * v0.29：hit/effect 及 energy/particle/resource 等 offset<entry 时 clamp 到 P+entry；CD 起永不因 entry 推迟；
   * 共同效果固定锚定动作起手帧 + offset；cancel 窗口不因松开帧 clamp（最大档时间线不随松开移动）。
   */
  _startHoldMax(c, hold, idx) {
    const st = hold.stages[idx];
    const P = hold.originFrame, S = hold.actionFloor;
    const hctx = st.base
      ? { action: 'attack', p: '', base: true, baseNi: st.ni || hold.baseNi, holdTier: 0 }
      : { action: st.action, p: st.p, base: false, baseNi: 0, holdTier: (st.holdTier | 0) };
    const intent = st.base
      ? { action: 'attack', p: '', holdTier: 0, ni: st.ni || hold.baseNi }
      : { action: st.action, p: st.p, holdTier: (st.holdTier | 0), ni: 0 };
    const input = this._inputInfo(hold.key, P, hold.releaseFrame === null ? null : hold.releaseFrame);
    const ok = this._startAction(c, intent, input, { anchorFrame: S, originFrame: P, entry: st.entry, emitFrame: S, holdCtx: hctx });
    const ctx = this._charlotteHold;
    if (ok && ctx && ctx.holdToken === hold.token && ctx.charKey === c.key && c.action && c.action.a === 'skill') {
      ctx.actionId = c.action.actionId;
      ctx.full = (st.holdTier | 0) > 0;
    }
    return ok;
  }

  /**
   * 真实松开（或中断结算）：非最大档按 v0.29 公式后移（shift 在 _startAction 内按已选变体的 F 计算）；
   * 同帧达到最大档 entry 时按最大档处理。
   */
  _resolveHoldRelease(c, hold) {
    if (!hold || hold.charKey !== c.key) return false;
    // 已记录的真实松开帧（缓冲放行时可能早于放行帧 S）优先；否则 = 当前帧（真实 keyup / 中断结算）
    const R = (hold.releaseFrame !== null && hold.releaseFrame !== undefined && hold.releaseFrame <= this._frame)
      ? hold.releaseFrame : this._frame;
    hold.releaseFrame = R;
    if (hold.auto) {
      this._endCharlotteHoldState(c, R, 'release', true, hold.token);
      return true;
    }
    if (this._hold === hold) this._hold = null;
    if (hold.mode === 'escoffierE') {
      // v0.39：H 从真正起手 S 算（不含缓冲等待）；H≤21 原样、22..30 按 H 推迟、≥31 进入即兴并封顶 31。
      const H = Math.max(0, R - hold.actionFloor);
      const enter = H >= TL_V039_ESCOFFIER.holdEnterFrames;
      const delayFrames = enter ? TL_V039_ESCOFFIER.cancelAddFrames
        : (H >= TL_V039_ESCOFFIER.delayFromFrames ? H : 0);
      return this._v039StartEscoffierE(c, hold, { delayFrames, impromptu: enter });
    }
    const P = hold.originFrame, S = hold.actionFloor;
    const hf = Math.max(0, R - P);
    if (hold.mode === 'skill' || hold.mode === 'aim') {
      let idx = 0;
      for (let i = 1; i < hold.stages.length; i++) if (hold.stages[i].entry <= hf) idx = i;
      if (idx >= hold.maxIdx) {
        const okMax = this._startHoldMax(c, hold, idx);
        this._endCharlotteHoldState(c, R, 'release', true, hold.token);
        return okMax;
      }
      const st = hold.stages[idx];
      const hctx = st.base
        ? { action: 'attack', p: '', base: true, baseNi: st.ni || hold.baseNi, holdTier: 0 }
        : { action: st.action, p: st.p, base: false, baseNi: 0, holdTier: (st.holdTier | 0) };
      const intent = st.base
        ? { action: 'attack', p: '', holdTier: 0, ni: st.ni || hold.baseNi }
        : { action: st.action, p: st.p, holdTier: (st.holdTier | 0), ni: 0 };
      const okTap = this._startAction(c, intent, this._inputInfo(hold.key, P, R),
        { anchorFrame: S, originFrame: P, entry: st.entry, releaseFrame: R, nonMax: true, emitFrame: S, holdCtx: hctx });
      const ctx = this._charlotteHold;
      if (okTap && ctx && ctx.holdToken === hold.token && ctx.charKey === c.key) {
        if (c.action && c.action.a === 'skill') ctx.actionId = c.action.actionId;
        ctx.full = false;
        this._endCharlotteHoldState(c, R, 'release', true, hold.token);
      }
      return okTap;
    }
    if (hold.mode === 'chargeDirect') {
      if (hf >= hold.thresholdFrames) {
        return this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 },
          this._inputInfo('LMB', P, R), { anchorFrame: S, originFrame: P, entry: hold.thresholdFrames, emitFrame: S });
      }
      // v0.31 那维短重击（TL_CHARGE_HOLD.short）：未达 full 阈值（232f）但按住 ≥ minHoldFrames（15f/250ms）→ short CA。
      // 无预知：真实松开/中断时才结算，事件锚点 = 实际松开帧 R（缓冲放行且松于窗口前则锚动作起点 S，避免早于旧动作结束）；
      // windup 状态锚点 = 动作起点 S（直接按住=P；缓冲放行=放行/取消帧）：上一动画同帧被 cancel → active:<旧动作>（windup0），
      // 否则 active:none / 上一动作自然结束 → windup14；由 short 变体 pv `active:*` 选 al=101(58) / al=87(30)。
      const sr = this._chargeShortRule(c);
      if (sr && hf >= sr.minHoldFrames) {
        const A = Math.max(R, S);
        return this._startAction(c, { action: 'charge', p: sr.p, holdTier: 0, ni: 0 },
          this._inputInfo('LMB', P, R),
          { anchorFrame: A, originFrame: P, entry: 0, stateAnchorFrame: S, emitFrame: A });
      }
      // 直起重击未达阈值 → N1 占位（基础档 entry=0；锚点 A=F=首区分事件；共同效果无）
      return this._startAction(c, { action: 'attack', p: '', holdTier: 0, ni: hold.baseNi },
        this._inputInfo('LMB', P, R), {
          anchorFrame: S, originFrame: P, entry: 0, releaseFrame: R, nonMax: true, emitFrame: S,
          holdCtx: { action: 'attack', p: '', base: true, baseNi: hold.baseNi, holdTier: 0 },
        });
    }
    return false;
  }

  /** 到阶段 entry 且仍按住：非最大档继续等；最大档晋升排期；直起重击达阈值切 charge */
  _onHoldPromote(token) {
    const hold = this._hold;
    if (!hold || hold.token !== token || hold.auto) return;
    if (hold.releaseFrame !== null && hold.releaseFrame < this._frame) { this._hold = null; return; }
    const c = this._charOf(hold.charKey);
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) { this._hold = null; return; }
    if (this._swapPending || this._swapInputPendingNow()) return;   // 同帧换人优先；hold 由换人路径结算
    const now = this._frame;
    if (hold.mode === 'escoffierE') {
      // 到 S+31 仍按住（或同帧 keyup 也按 H≥31 处理）→ 进入即兴。holdPromote 已排在该帧；swap 同帧优先走上面的 return。
      hold.auto = true;
      this._hold = null;
      return this._v039StartEscoffierE(c, hold, { delayFrames: TL_V039_ESCOFFIER.cancelAddFrames, impromptu: true });
    }
    if (hold.mode === 'skill' || hold.mode === 'aim') {
      let idx = hold.stageIdx;
      while (hold._nextEntry < hold.stages.length && hold.originFrame + hold.stages[hold._nextEntry].entry <= now) {
        idx = hold._nextEntry;
        hold._nextEntry++;
      }
      hold.stageIdx = idx;
      if (idx >= hold.maxIdx) {
        hold.auto = true;
        this._hold = null;
        this._startHoldMax(c, hold, idx);
        return;
      }
      if (hold._nextEntry < hold.stages.length) {
        this._schedule(Math.max(now + 1, hold.originFrame + hold.stages[hold._nextEntry].entry), 'holdPromote', { token: hold.token });
      }
      return;
    }
    if (hold.mode === 'chargeDirect') {
      hold.auto = true;
      this._hold = null;
      const P = hold.originFrame, S = hold.actionFloor;
      this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 },
        this._inputInfo('LMB', P, null), { anchorFrame: S, originFrame: P, entry: hold.thresholdFrames, emitFrame: S });
    }
  }

  /** 剑/长柄：N1 已在起手帧开始（最大阶段不 shift），在 trigger=max(to_charge, 阈值) 处挂探测 */
  _startHoldN1(c, originFrame, actionFloor, input, releaseFrame) {
    const hold = {
      token: ++this._inputToken, key: 'LMB', charKey: c.key, mode: 'chargeN1',
      originFrame: Math.max(0, Math.round(Number(originFrame) || 0)),
      actionFloor: Math.max(0, Math.round(Number(actionFloor) || 0)),
      releaseFrame: (releaseFrame === undefined ? null : releaseFrame),
      auto: false, stageIdx: 0, maxIdx: 1, stages: null, triggerFrame: 0, rec: null,
      baseNi: (c.normalCounter | 0) + 1, thresholdFrames: 0,
    };
    this._hold = hold;
    const ok = this._startAction(c, { action: 'attack', p: '', holdTier: 0, ni: hold.baseNi }, input);
    if (!ok) { if (this._hold === hold) this._hold = null; return false; }
    hold.rec = c.action;
    this._armChargeN1(c, hold, c.action);
    return true;
  }

  _armChargeN1(c, hold, rec) {
    const tc = Number((rec && rec.f && rec.f[3]) || 0);   // f[to_charge]
    const thr = this._chargeThresholdFrames(c);
    const rel = Math.max(1, isFinite(tc) ? Math.max(tc, thr) : thr);
    hold.thresholdFrames = thr;
    hold.triggerFrame = rec.startFrame + rel;
    this._schedule(Math.max(this._frame + 1, hold.triggerFrame), 'chargePromote', { key: 'LMB', token: hold.token });
  }

  /** 剑/长柄：仍按住到 trigger → 取消 N1、在 trigger 帧起 charge（最大阶段不 shift）；trigger 前松开只有 N1 */
  _onChargePromote(key, token) {
    const hold = this._hold;
    if (!hold || hold.token !== token || hold.mode !== 'chargeN1') return;
    if (hold.auto) { this._hold = null; return; }
    const c = this._charOf(hold.charKey);
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) { this._hold = null; return; }
    if (this._swapPending || this._swapInputPendingNow()) return;
    const now = this._frame;
    if (hold.releaseFrame !== null && hold.releaseFrame < now) { this._hold = null; return; }
    const n1 = hold.rec;
    if (c.action && c.action !== n1) { this._hold = null; return; }   // N1 已被其它动作取消
    hold.auto = true;
    this._hold = null;
    const relNow = (hold.releaseFrame === now) ? now : null;
    if (c.action === n1) this._endAction(c, 'cancel');
    if (c.action) return;   // 取消 N1 时放出了缓冲输入 → 缓冲优先（与旧 holdProbe 同口径）
    this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 },
      this._inputInfo('LMB', hold.originFrame, relNow));
  }

  /** 缓冲放行时启动长按计划（按下帧 = 真实按下帧；动作起点 = 放行帧） */
  _startHoldFromBuffer(c, b, relIntent) {
    const key = String((b && b.key) || '');
    const P = (b && b.pressFrame !== null && b.pressFrame !== undefined && isFinite(Number(b.pressFrame)))
      ? Math.max(0, Math.round(Number(b.pressFrame))) : this._frame;
    const S = this._frame;
    const R = (b && b.releaseFrame !== null && b.releaseFrame !== undefined && isFinite(Number(b.releaseFrame)))
      ? Math.round(Number(b.releaseFrame)) : null;
    const input = this._inputInfo(key, P, R);
    if (key === 'E' && this._eCdLeftSecOf(c) > 0) {
      const base = { action: 'skill', p: '', holdTier: 0, ni: 0 };
      const rec = this._eRecastIntent(c, base);
      if (rec) { this._startAction(c, rec, input); return true; }
      if (this._zibaiStrideIntent(c, base)) { this._startAction(c, base, input); return true; }
      return false;
    }
    const mode = this._holdModeFor(c, key);
    if (!mode) return this._startAction(c, relIntent, input);
    if (mode.mode === 'chargeN1') {
      // 硬直期间按住 LMB（hitstun 缓冲）：无 N1 可连带；到硬直结束帧仍按住且 hold ≥ 阈值 → 直接在结束帧起 charge
      //（与旧口径一致；未达阈值则按 N1 起手）。其余（取消窗口缓冲）走 N1 最大阶段 + trigger 探测。
      if (b && b.hitstun) {
        const endF = (R !== null) ? R : S;
        if (Math.max(0, endF - P) >= this._chargeThresholdFrames(c)) {
          return this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 }, input,
            { anchorFrame: S, originFrame: S, entry: 0, emitFrame: S });
        }
      }
      return this._startHoldN1(c, P, S, input, R);
    }
    const hold = this._beginHold(c, key, mode, { originFrame: P, actionFloor: S, releaseFrame: R });
    if (hold.auto) {
      this._hold = null;
      if (mode.mode === 'chargeDirect') {
        return this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 }, input,
          { anchorFrame: S, originFrame: P, entry: hold.thresholdFrames, emitFrame: S });
      }
      const okAuto = this._startHoldMax(c, hold, hold.maxIdx);
      const ctxAuto = this._charlotteHold;
      if (ctxAuto && ctxAuto.holdToken === hold.token && ctxAuto.charKey === c.key) {
        if (R !== null) this._endCharlotteHoldState(c, S, 'release', true, hold.token);
        else if (S >= ctxAuto.unlockFrame && this._moveDirIndex() !== 0) this._syncCharlotteHoldMove(c, S, 'hold-start');
      }
      return okAuto;
    }
    // 缓冲放行时按键已松开（R < S）：直接按 R 结算非最大档（shift=0、hitFloor=S、ActionStart@P/S、事件 S+offset）
    if (R !== null) return this._resolveHoldRelease(c, hold);
    // 缓冲放行时仍按住 E 且已过解锁帧：动作已真正落地，立即进入静默移动（不拖到 S+1；不发 walk 事件）。
    const ctxBuf = this._charlotteHold;
    if (ctxBuf && ctxBuf.holdToken === hold.token && ctxBuf.charKey === c.key
      && ctxBuf.stateActive && S >= ctxBuf.unlockFrame && this._moveDirIndex() !== 0) {
      this._syncCharlotteHoldMove(c, S, 'hold-start');
    }
    return true;
  }

  /** 中断/换人/死亡时结算待定长按：未落地动作按“当前帧松开”结算成 ActionStart@press，再交给 _endAction 收尾 */
  _resolveHoldForInterrupt(c) {
    const hold = this._hold;
    if (!hold || !c || hold.charKey !== c.key) return;
    if (hold.mode === 'chargeN1') {
      if (!c.action) this._hold = null;   // N1 已自然结束、还差 trigger：直接作废，不开 charge
      return;
    }
    if (!hold.auto && !c.action) this._resolveHoldRelease(c, hold);
    else if (hold.auto) this._hold = null;
  }

  /** 待定长按期间其它按键的临时取消窗口（此刻松开时的 unlock；仅用于排下一次 bufferCheck，最终以结算后 rec.f 为准） */
  _holdProvisionalUnlock(hold, intent) {
    const now = this._frame;
    if (!hold) return now + 1;
    const slot = (intent && TL_CANCEL_INDEX[intent.action] !== undefined) ? TL_CANCEL_INDEX[intent.action] : 12;
    const c = this._charOf(hold.charKey);
    if (!c) return now + 1;
    const P = hold.originFrame;
    // v0.28：非 LMB 输入（Shift/Space/E/Q/WASD…）按 gcsim 名义窗口 = 动作锚点帧 + f[slot]（+ 非最大档 shift）；
    // 待定期间拿不到最终 shift，这里只作“最早可能的窗口帧”唤醒（clamp 到 >= 下一帧）：
    //  - 若此时已晋升/结算 → _onBufferCheck 用 rec.startFrame + rec.f[slot]（已含 shift）重算真实窗口（见下）；
    //  - 仍待定 → 逐帧复查，直到结算/晋升那一帧按真实窗口放行（窗口已过则 clamp 到当前帧）。
    // 绝不能用“按键接受帧 + f[slot]”（旧 provisional：Shift@8 + f[7]=20 → 28，正确应为 起手 2 + 20 = 22）。
    if (hold.mode === 'escoffierE') {
      // 待定期间最早可能的取消窗口 = 提前松开时的 S + f[slot]（d=0）；实际若 22..30 松开或到31进即兴，
      // 结算后的 rec.f 已含 d，_onBufferCheck 会按 rec.f 重算并重排。到点仍待定则逐帧复查（最多到 S+31）。
      const v = this._pickVariant(c, { action: 'skill', p: '', holdTier: 0, ni: 0 });
      const fv = (v && Array.isArray(v.f) && v.f[slot] !== undefined) ? Number(v.f[slot]) : (v ? Number(v.al) || 0 : 0);
      return Math.max(now + 1, hold.actionFloor + (isFinite(fv) ? fv : 0));
    }
    if (hold.mode === 'skill' || hold.mode === 'aim') {
      let idx = 0;
      for (let i = 1; i < (hold.stages || []).length; i++) if (P + hold.stages[i].entry <= now) idx = i;
      const st = hold.stages && hold.stages[idx];
      if (!st) return now + 1;
      const v = this._pickVariant(c, { action: st.action, p: st.p, holdTier: 0, ni: st.base ? (st.ni || hold.baseNi) : 0 });
      const fv = (v && Array.isArray(v.f) && v.f[slot] !== undefined) ? Number(v.f[slot]) : (v ? Number(v.al) || 0 : 0);
      return Math.max(now + 1, P + (isFinite(fv) ? fv : 0));
    }
    if (hold.mode === 'chargeDirect') {
      const v = this._pickVariant(c, { action: 'attack', p: '', holdTier: 0, ni: hold.baseNi });
      const fv = (v && Array.isArray(v.f) && v.f[slot] !== undefined) ? Number(v.f[slot]) : (v ? Number(v.al) || 0 : 0);
      return Math.max(now + 1, P + (isFinite(fv) ? fv : 0));
    }
    return now + 1;
  }

  /** 待定长按期间（按下后尚未定档、动作未落地）的其它按键 → 进入缓冲，等 hold 结算后的真实取消窗口 */
  _bufferDuringHold(c, key, intent, m) {
    if (!intent || !this._hold) return false;
    if (intent.action === 'walk' && this._isLmbBuffer(this._buffer)) return false;
    if (intent.action === 'skill' && this._eCdLeftSecOf(c) > 0) {
      const rec = this._eRecastIntent(c, intent);
      if (!rec && !this._zibaiStrideIntent(c, intent)) return false;
    }
    if (intent.action === 'burst' && !this._qReadyRaw(c)) return false;
    // v0.32：后到的左键 / 移动不得覆盖更早已缓冲的非左键输入（见 _laterPressMustNotOverwriteEarlierBuffer）。
    if (this._laterPressMustNotOverwriteEarlierBuffer(c, this._buffer, intent)) return false;
    const at = this._holdProvisionalUnlock(this._hold, intent);
    const holdKey = this._holdModeFor(c, String(key || '')) ? String(key || '') : null;
    this._buffer = {
      charKey: c.key, rec: null, intent, token: ++this._inputToken, atFrame: at,
      key: String(key || ''), pressFrame: this._frame,
      upFrame: null,
      releaseFrame: (m.tap ? this._frame : null),
      forceAction: m.forceAction || null,
      forceHoldFrames: (m.forceAction && Number(m.forceHoldFrames) > 0) ? Math.round(Number(m.forceHoldFrames)) : 0,
      pendingHold: this._hold.token,
      holdKey,
    };
    // v0.36：被接受的移动按下 → 登记按住延续（若已被动作承接，由 _armMoveHold 同时排 to_walk 检查）
    if (intent.action === 'walk') this._armMoveHold(c, key, this._frame);
    this._schedule(Math.max(this._frame + 1, at), 'bufferCheck', { token: this._buffer.token });
    return false;
  }

  /* ================= v0.36：按住移动键跨动作延续（仅在按下已被接受后） =================
   * 用户回归：上一动作的可取消后摇 / 预输入窗口之前就按下并持续按住移动键，到窗口仍未松开时，
   * 移动动作（walk）不出现。历史行为只把 W 当作「一次按键」：进缓冲后在窗口被放行一次；一旦这次放行
   * 被立即生效的 E/Q（普攻立即取消）、后到的 LMB 预输入覆盖、或之前已经起过一段 walk，按住状态就丢失，
   * 之后即使键一直按着也不会再有 walk。
   * 规则（不改变既有优先级）：
   *  - 只有「这条移动按键被接受」才登记（立即起走 / 写入预输入缓冲 / 待定长按或硬直缓冲）；
   *    被既有左键缓冲挡掉的移动按下（Q46：移动不覆盖左键预输入）保持旧行为、不登记（test_v032 G1–G3）。
   *  - 任何非 walk 动作起手后，仍按住的已登记移动键把该动作记作待提交目标，在它的 to_walk 窗口
   *    （f[10]，缺失回退 al）排 heldMoveCheck：到窗口仍按住 → 取消该动作并起 walk（与 W 预输入放行同帧同口径）；
   *    该动作先自然结束 → 同帧补起 walk；被新动作替换 → 新动作的 _startAction 重排（旧事件因 actionId 不符作废）。
   *  - 已经有其它预输入缓冲时让它优先（等它的 bufferCheck 结算）；待定长按（_hold，剑/长柄重击晋级等）
   *    优先且延后复查，避免移动抢断 LMB 长按/让 holdProbe、重击误触发；持续冲刺中不插 walk。
   *  - 提交后 pendingActionId 归 0 → 不重复提交；起 walk 本身会重建为「已满足」记录。
   *  - 松键（_onInputUp）清除记录 → 取消待提交；受击打断 / 死亡 / 换人同清（不跨这些边界延后补 walk）。
   */

  /** 当前动作的 to_walk 窗口帧（rec.f[10]；缺失/非数回退 al；含长按 shift/clamp） */
  _walkUnlockFrame(rec) {
    if (!rec) return this._frame;
    const raw = (rec.f && rec.f[10] !== undefined && rec.f[10] !== null) ? Number(rec.f[10]) : Number(rec.al);
    const off = isFinite(raw) ? Math.max(0, raw) : 0;
    return (Number(rec.startFrame) || 0) + off;
  }

  /**
   * v0.39：从当前仍按住的 WASD 集合挑一个代表键。非零方向只从真正贡献该方向轴的键里挑
   * （如 W+D+S 的有效方向是右，代表键取 D，不取被 W 抵消的 S）；方向为 0 时仅用于把延续
   * “挂起”在最新仍按住的键上，等后续松键后重新求方向。token 最大 = 最近一次真实 keydown。
   */
  _moveHoldContributorKey() {
    const dir = this._moveDirIndex();
    if (dir) {
      const want = [];
      if (dir === 1 || dir === 2 || dir === 8) want.push('W');
      if (dir === 5 || dir === 4 || dir === 6) want.push('S');
      if (dir === 3 || dir === 2 || dir === 4) want.push('D');
      if (dir === 7 || dir === 8 || dir === 6) want.push('A');
      let pick = null, bestTok = -1;
      for (const k of want) {
        if (!this._held.has(k)) continue;
        const tk = Number((this._held.get(k) || {}).token) || 0;
        if (tk > bestTok) { pick = k; bestTok = tk; }
      }
      if (pick) return pick;
    }
    let pick = null, bestTok = -1;
    for (const k of ['W', 'D', 'S', 'A']) {
      if (!this._held.has(k)) continue;
      const tk = Number((this._held.get(k) || {}).token) || 0;
      if (tk > bestTok) { pick = k; bestTok = tk; }
    }
    return pick;
  }

  /**
   * v0.39：任意 WASD 松开后，按仍按住的集合校正待提交移动的代表键（不改 _held 的共享 set 语义，
   * 不引入 owner/refcount）。只在已有 _moveHold 时重建，避免把 interrupt/swap/death 已清掉的延续复活。
   */
  _refreshMoveHoldAfterMoveKeyUp(key) {
    if (!/^[WASD]$/i.test(String(key || ''))) return;
    const mh = this._moveHold;
    if (!mh) return;
    const dir = this._moveDirIndex();
    const pick = this._moveHoldContributorKey();
    if (!pick) { this._moveHold = null; return; }
    // 方向被同轴异向暂时抵消，但原代表键仍按着：保留原 token/pending，挂起等下一次松键/窗口复查。
    if (dir === 0 && this._held.has(mh.key)) return;
    // 有效方向仍在且原代表键仍是有效贡献键（最近按下者）：沿用同一 pending，不重排。
    if (dir !== 0 && pick === mh.key) return;
    const c = this._charOf(mh.charKey);
    if (!c) { this._moveHold = null; return; }
    const hk = this._held.get(pick) || {};
    this._armMoveHold(c, pick, hk.frame);
  }

  /**
   * v0.39：松开的键若是当前 walk 预输入的来源，而仍按住的移动集合已经接管（_moveHold 尚在），
   * 丢掉这份旧移动缓冲，防止它先于 heldMoveCheck 在同一窗口放行已松开/已不贡献方向的旧 intent。
   * 已无任何仍按键时 _moveHold=null，不丢缓冲，保持 A6「E 窗口前已松 W 仍按名义窗口放行」旧口径。
   */
  _dropStaleWalkBufferOnMoveUp(key) {
    const mh = this._moveHold;
    if (!mh) return;
    const b = this._buffer;
    if (!b || b.charKey !== mh.charKey || b.key !== key) return;
    if (b.intent && b.intent.action === 'walk') this._buffer = null;
  }

  /* ===================== v0.39：夏洛蒂长按 E 构图期移动（静默状态，只影响剩余接近时间） =====================
   * 用户核定（仅 Charlotte，E 长按）：
   *   · 可移动估测起于 P+29（沿用短按 E CD 开始的 29 帧；满/未满画幅无关；不新增满画幅阈值）。
   *   · 满画幅命中/CD/End 仍为 P+112/P+110/P+138；未满松开仍走现行 tap 非最大档（shift 公式不变）。
   *   · 构图移动不得取消 E；W 仍真实进入 _held/_moveDir，但不发任何伪 walk ActionStart/ActionEnd、不占 _actionSeq。
   *     内部只跟踪是否实际在动（moveActive）/方向；E 动作自然结束后若 W 仍按，交回原引擎 heldMoveCheck 发普通 walk。
   *   · 移动速度减半为用户估测，仅用于“剩余接近时间”标量：慢速区间内该标量递减速率为正常 0.5×；
   *     不改 walk/E 帧长/CD/几何，不写进动作事件或轴段。区间按绝对时刻记录，供 _approachRemainAtMs 积分。
   * 其它角色、其它长按、charge/aim 等均不进入这套 helper（_isCharlotteChar/_charlotteHold 双重门控）。
   */
  _isCharlotteChar(c) {
    if (!c) return false;
    const k = String(c.key || c.gk || c.name || '');
    return c.gk === 'charlotte' || k === 'charlotte' || k === 'Charlotte' || k === '夏洛蒂';
  }

  /** 当前是否仍需保护 Charlotte E 长按动作不被普通 walk 取消：
   *  构图状态未结束（待定/满档按住中）、静默移动继续中，或已满档松开但 E 动作还没自然结束（含松开后才新按 W）。
   *  未满松开后 full=false、stateActive=false、moveActive=false → 不保护，回到普通短按移动规则（可取消收尾，但 hit 已发）。 */
  _charlotteMoveProtected(c) {
    if (!c || !this._isCharlotteChar(c)) return false;
    const ctx = this._charlotteHold;
    if (!ctx || ctx.charKey !== c.key) return false;
    if (ctx.stateActive || ctx.moveActive) return true;
    return !!(ctx.full && ctx.actionId && c.action && c.action.actionId === ctx.actionId);
  }

  /** 构图期按下/改向 WASD：只接管受保护的 Charlotte 事件；普通输入返回 false 原路走 _press。 */
  _onCharlotteMoveKeyDown(c, key) {
    const k = String(key || '');
    if (!c || !/^[WASD]$/i.test(k)) return false;
    if (!this._charlotteMoveProtected(c)) return false;
    const pick = this._moveHoldContributorKey() || k;
    const hk = this._held.get(pick) || {};
    const pf = Number(hk.frame);
    this._armMoveHold(c, pick, isFinite(pf) && pf >= 0 ? Math.round(pf) : this._frame);
    this._syncCharlotteHoldMove(c, this._frame, 'keydown');
    return true;
  }

  /** P+29 解禁回调：W 在解锁前已按住/解锁前按下时，到解锁帧起静默移动；未解锁前松开则无事发生。 */
  _onCharlotteHoldMove(token) {
    const ctx = this._charlotteHold;
    if (!ctx || ctx.token !== token || !ctx.stateActive) return;
    const c = this._charOf(ctx.charKey);
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) return;
    if (this._frame < ctx.unlockFrame) {
      this._schedule(ctx.unlockFrame, 'charlotteHoldMove', { token });
      return;
    }
    if (this._moveDirIndex() === 0) return;
    this._syncCharlotteHoldMove(c, this._frame, 'hold-unlock');
  }

  /** E 真实松开（只处理已满档晋升、_hold 已为 null 的情形；未满/同帧晋升由 _resolveHoldRelease 收尾）。 */
  _onCharlotteEKeyUp(c) {
    const ctx = this._charlotteHold;
    if (!c || !ctx || ctx.charKey !== c.key || ctx.key !== 'E' || !ctx.stateActive) return;
    if (!ctx.actionId || !c.action || c.action.actionId !== ctx.actionId) return;
    this._endCharlotteHoldState(c, this._frame, 'release', true);
  }

  /** _beginHold 时登记 Charlotte E 长按状态（只 mode=skill、key=E、Charlotte）；返回是否命中。 */
  _beginCharlotteHold(c, hold) {
    if (!this._isCharlotteChar(c) || !hold || hold.key !== 'E' || hold.mode !== 'skill') return false;
    const old = this._charlotteHold;
    if (old && old.charKey === c.key) this._abortCharlotteHold(c, 'new-hold-start');
    const unlockFrame = Math.max(hold.actionFloor, hold.originFrame + 29);
    this._charlotteHold = {
      token: hold.token, holdToken: hold.token, hold,
      charKey: c.key, key: 'E', originFrame: hold.originFrame, actionFloor: hold.actionFloor,
      unlockFrame, stateActive: true, full: false, actionId: 0, endFrame: null, endReason: '',
      moveActive: false, moveDir: 0, slowActive: false, slowInterval: null, noteEmitted: false,
    };
    // S 可能晚于 P（缓冲放行）：不能回填到按键前的取消/移动段；S 当帧若已解禁由 _startHoldFromBuffer 立即同步。
    this._schedule(Math.max(hold.actionFloor + 1, unlockFrame), 'charlotteHoldMove', { token: hold.token });
    return true;
  }

  /** 结束“长按状态”（构图结束/满档自然结束/取消）：关闭当前慢速区间；keepMove=true 时静默移动继续到 E 收尾。 */
  _endCharlotteHoldState(c, frame, reason, keepMove, holdToken) {
    const ctx = this._charlotteHold;
    if (!c || !ctx || ctx.charKey !== c.key || !ctx.stateActive) return false;
    if (holdToken !== undefined && holdToken !== null && ctx.holdToken !== holdToken) return false;
    ctx.stateActive = false;
    ctx.endFrame = frame;
    ctx.endReason = String(reason || 'end');
    this._closeCharlotteSlow(ctx, frame);
    if (!keepMove) ctx.moveActive = false;
    return true;
  }

  /** E 动作（tap 非最大档 / hold=1 满档）结束时收尾上下文：
   *  natural：若 W 仍按且静默移动仍在，交回原引擎 heldMoveCheck 在 E 结束帧开普通可见 walk；其它情况只清上下文。
   *  非 natural（被 Q/受击/换人等取消）：关闭慢速区间与静默移动，不补 walk。 */
  _onCharlotteSkillEnd(c, rec, reason) {
    if (!c || !rec || rec.a !== 'skill') return;
    const ctx = this._charlotteHold;
    if (!ctx || ctx.charKey !== c.key || !ctx.actionId || ctx.actionId !== rec.actionId) return;
    const frame = this._frame;
    if (ctx.stateActive) {
      this._endCharlotteHoldState(c, frame, reason === 'natural' ? 'natural-end' : reason, true, ctx.holdToken);
    }
    const wantWalk = reason === 'natural' && ctx.moveActive && this._moveDirIndex() !== 0;
    this._closeCharlotteSlow(ctx, frame);
    ctx.moveActive = false;
    ctx.moveDir = 0;
    this._charlotteHold = null;
    if (wantWalk) this._scheduleCharlotteWalkTakeover(c, frame);
  }

  /** E 自然收尾后按原引擎规则接管：只排普通 heldMoveCheck，不自行造事件/不改 action/inputKey/pressFrame 口径。 */
  _scheduleCharlotteWalkTakeover(c, frame) {
    if (!c || this._moveDirIndex() === 0) return false;
    const pick = this._moveHoldContributorKey();
    if (!pick || !this._held.has(pick)) return false;
    const mh0 = this._moveHold;
    if (!mh0 || mh0.charKey !== c.key || mh0.key !== pick || !this._held.has(mh0.key)) {
      const hk = this._held.get(pick) || {};
      const pf = Number(hk.frame);
      this._armMoveHold(c, pick, isFinite(pf) && pf >= 0 ? Math.round(pf) : frame);
    }
    const mh = this._moveHold;
    if (!mh || mh.charKey !== c.key || !this._held.has(mh.key)) return false;
    this._schedule(Math.max(this._frame, Math.round(Number(frame) || 0)), 'heldMoveCheck',
      { token: mh.token, actionId: mh.pendingActionId });
    return true;
  }

  /** 异常边界（换人/死亡/其它新动作起手）收掉静默状态与慢速区间；不产生任何动作或诊断事件。 */
  _abortCharlotteHold(c, reason) {
    void reason;
    const ctx = this._charlotteHold;
    if (!ctx || (c && ctx.charKey !== c.key)) return;
    this._closeCharlotteSlow(ctx, this._frame);
    ctx.stateActive = false;
    ctx.moveActive = false;
    ctx.moveDir = 0;
    this._charlotteHold = null;
  }

  /** 按当前仍按住的 WASD 集合同步静默移动：停到 dir0→置 false 并关闭慢区间；改向连续→只更新方向、不重置区间。 */
  _syncCharlotteHoldMove(c, frame, source) {
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) return false;
    const ctx = this._charlotteHold;
    if (!ctx || ctx.charKey !== c.key) return false;
    if (!ctx.moveActive && !this._charlotteMoveProtected(c)) return false;
    const dir = this._moveDirIndex();
    if (!ctx.moveActive) {
      if (dir === 0) return true;
      if (ctx.stateActive) {
        if (frame < ctx.unlockFrame) return true;
      } else if (!(ctx.full && ctx.actionId && c.action && c.action.actionId === ctx.actionId)) {
        return true;
      }
      this._activateCharlotteMove(c, frame, source || 'hold-move');
      return true;
    }
    if (dir === 0) {
      ctx.moveActive = false;
      ctx.moveDir = 0;
      this._closeCharlotteSlow(ctx, frame);
      return true;
    }
    ctx.moveDir = dir;        // 改向连续等价：慢速区间不在方向变化处断点/重置
    return true;
  }

  /** 真正开始静默移动：登记慢速区间 + 首次进入时底部提示一次；不发 walk 事件、不碰 _actionSeq。 */
  _activateCharlotteMove(c, frame, source) {
    void source;
    const ctx = this._charlotteHold;
    if (!c || !ctx || ctx.charKey !== c.key || ctx.moveActive || !this._isCharlotteChar(c)) return false;
    const dir = this._moveDirIndex();
    if (dir === 0) return false;
    const pick = this._moveHoldContributorKey();
    if (!pick) return false;
    const hk = this._held.get(pick);
    if (!hk) return false;
    const mh = this._moveHold;
    if (!mh || mh.charKey !== c.key || mh.key !== pick || !this._held.has(pick)) {
      const pf0 = Number(hk.frame);
      this._armMoveHold(c, pick, isFinite(pf0) && pf0 >= 0 ? Math.round(pf0) : frame);
    }
    ctx.moveActive = true;
    ctx.moveDir = dir;
    // 清掉构图期可能残留的旧一次性 walk 预输入（仅自己角色的 walk；其它预输入如 Q 保持不动）。
    const b = this._buffer;
    if (b && b.charKey === c.key && b.intent && b.intent.action === 'walk') this._buffer = null;
    if (ctx.stateActive) {
      this._openCharlotteSlow(ctx, frame);
      if (!ctx.noteEmitted && !this._suppressNotes) {
        ctx.noteEmitted = true;
        this._worldNote('info',
          '提示：夏洛蒂长按E构图期移动速度约0.5×（用户估测）；该估测仅影响“剩余接近时间”的递减速率，不改排轴、动作时序或位移几何');
      }
    }
    return true;
  }

  /** 打开慢速区间（绝对毫秒；endMs=Infinity 直到关闭）。同一时刻只允许一个活动区间。 */
  _openCharlotteSlow(ctx, frame) {
    if (!ctx || ctx.slowActive) return false;
    const startMs = tlCoreMsOf(frame);
    const iv = { startMs, endMs: Infinity };
    this._charlotteSlowIntervals.push(iv);
    ctx.slowInterval = iv;
    ctx.slowActive = true;
    return true;
  }

  /** 关闭活动慢速区间；结束时刻取同一帧毫秒换算，保证同帧边界确定。 */
  _closeCharlotteSlow(ctx, frame) {
    if (!ctx || !ctx.slowActive) return false;
    const iv = ctx.slowInterval;
    const endMs = tlCoreMsOf(frame);
    if (iv) iv.endMs = Math.max(iv.startMs, endMs);
    ctx.slowInterval = null;
    ctx.slowActive = false;
    return true;
  }

  /** 慢速区间与 [fromMs,toMs] 的重叠总时长（ms）。回拨/重生都按绝对时刻纯查询，不修改区间或缓存。 */
  _charlotteSlowOverlapMs(fromMs, toMs) {
    const from = Number(fromMs), to = Number(toMs);
    if (!isFinite(from) || !isFinite(to) || !(to > from)) return 0;
    let total = 0;
    const list = this._charlotteSlowIntervals || [];
    for (const iv of list) {
      if (!iv) continue;
      const a = Math.max(from, Number(iv.startMs) || 0);
      const b = Math.min(to, Number(iv.endMs));
      if (b > a) total += b - a;
    }
    return total;
  }

  /**
   * 登记一次「已被接受的移动按下」。仅 WASD 且仍在 _held 中才有效；_moveHold.key/pressFrame 只是当前
   * 仍按住集合的代表键（方向由 _held/_moveDirIndex 求；集合变化时 _refreshMoveHoldAfterMoveKeyUp 重建）。
   * 若当前已有非 walk 动作，立即排 heldMoveCheck。
   */
  _armMoveHold(c, key, pressFrame) {
    if (!c || !key) return;
    const k = String(key);
    if (!/^[WASD]$/i.test(k)) return;
    if (!this._held || !this._held.has(k)) return;
    const pf = Number(pressFrame);
    const mh = {
      key: k, charKey: c.key,
      pressFrame: (isFinite(pf) && pf >= 0) ? Math.round(pf) : this._frame,
      token: ++this._inputToken, pendingActionId: 0,
    };
    this._moveHold = mh;
    const cur = c.action;
    if (cur && !cur.done && cur.a !== 'walk') {
      mh.pendingActionId = cur.actionId;
      this._schedule(Math.max(this._frame + 1, this._walkUnlockFrame(cur)), 'heldMoveCheck',
        { token: mh.token, actionId: cur.actionId });
    }
  }

  /**
   * v0.36：到窗口（或目标动作已在本帧自然结束）时提交仍按住的 walk。
   * 到期时会重新确认：同角色前台存活、未换人/硬直/持续冲刺、目标动作仍是同一个（actionId）、移动键仍按住。
   */
  _onHeldMoveCheck(d) {
    const mh = this._moveHold;
    if (!mh || !d || mh.token !== d.token || mh.pendingActionId !== d.actionId) return;
    const c = this._charOf(mh.charKey);
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) return;
    if (!this._held.has(mh.key)) return;
    if (this._moveDirIndex() === 0) return;                           // v0.39：W/S 或 A/D 同按相消时不提交单键 walk
    if (this._swapPending || this._swapInputPendingNow()) return;
    if (c.sprint && c.sprint.active) return;                            // 持续冲刺中不插入 walk
    if (this._frame < c.hitstunUntil) {                                 // 硬直中：等硬直结束帧再复查（与 R-I5 同帧口径）
      this._schedule(Math.max(this._frame + 1, c.hitstunUntil), 'heldMoveCheck',
        { token: mh.token, actionId: d.actionId });
      return;
    }
    // v0.39：夏洛蒂长按 E 构图/续行移动由静默状态承接；普通 heldMoveCheck 不得再把 W 提交成取消 E 的 walk。
    // E 自然结束前会清掉 ctx 并另排一次本检查接管为普通可见 walk；未满已松且未在静默移动时照旧走短按 to_walk 规则。
    if (this._isCharlotteChar(c) && this._charlotteMoveProtected(c)) return;
    const cur = c.action;
    if (cur && cur.actionId !== d.actionId) return;                     // 已被新动作替换：由新动作重排的检查接手
    // W+冲刺键仍按住时的瞬时冲刺：结束后会进持续冲刺（移动由 Sprint 承接），不要让 walk 在 to_walk 窗口提前取消 dash。
    // 到 dash 自然结束后一帧再复查：若那时冲刺键已松开 → 补 walk；仍在冲刺 → 上面 sprint.active 直接返回。
    if (cur && cur.a === 'dash' && c.pendingSprint && this._sprintKeysHeld()) {
      this._schedule(Math.max(this._frame + 1, cur.startFrame + cur.al + 1), 'heldMoveCheck',
        { token: mh.token, actionId: d.actionId });
      return;
    }
    // 待定长按优先：不抢断 LMB/E 长按（含剑/长柄 N1→charge 晋级）；到其 trigger 后再复查（charge 起手会经 _startAction 重排）。
    if (this._hold && this._hold.charKey === c.key && !this._hold.auto) {
      const at = Math.max(this._frame + 1, Number(this._hold.triggerFrame) || (this._frame + 1));
      this._schedule(at, 'heldMoveCheck', { token: mh.token, actionId: d.actionId });
      return;
    }
    if (cur && !cur.done) {
      const unlock = this._walkUnlockFrame(cur);
      if (this._frame < unlock) {
        this._schedule(unlock, 'heldMoveCheck', { token: mh.token, actionId: d.actionId });
        return;
      }
      if (this._buffer && this._buffer.charKey === c.key) {
        if (this._buffer.intent && this._buffer.intent.action === 'walk') {
          // v0.39：仍按住的移动集合已由本检查接管（即使 _moveHold 的代表键已换成另一个仍按住的键）。
          // 旧移动缓冲可能属于已松开的 D 或已不贡献方向的键，不能让它在同一窗口用旧 intent 覆盖当前 W/D 组合。
          // 若已无仍按住的键，_moveHold 会在松键时清空，本函数不会走到这里；A6 的“已松键仍按原缓冲放行”保留。
          this._buffer = null;
        } else {
          // 其它预输入仍按既有优先级先结算（左键预输入 / 非左键保护）；它若放出新动作会重排本检查。
          const at = Math.max(this._frame + 1, Number(this._buffer.atFrame) || (this._frame + 1));
          this._schedule(at, 'heldMoveCheck', { token: mh.token, actionId: d.actionId });
          return;
        }
      }
      mh.pendingActionId = 0;
      this._endAction(c, 'cancel');
      if (c.action) return;             // 取消时放出了缓冲输入：新动作的 _startAction 会重新排 heldMoveCheck
    }
    if (c.sprint && c.sprint.active) return;
    if (c.action) return;
    // 到 to_walk 窗口仍按住（或该动作已在本帧自然结束）→ 提交 walk：按下帧 = 最初真实 keydown 帧，松开帧等 keyup 回填。
    mh.pendingActionId = 0;
    const intent = this._intentFor(c, mh.key, 0, false);
    if (!intent || intent.action !== 'walk') return;
    this._startAction(c, intent, this._inputInfo(mh.key, mh.pressFrame, null));
  }

  /** 按键 → 意图（action / 参数串 / ni / holdTier） */
  _intentFor(c, key, holdFrames, held, forceAction) {
    // v0.27 / P1：BGI 特化重击（AvatarSpecialActions.cs：那维莱特/恰斯卡/桑多涅）是显式 charge 节拍，动作轴恒为
    // charge（弓恰斯卡 aim），不做“普攻 ↔ 重击”长按阈值阶段判定；通用 charge(ms) / 宏 / LMB 才走阈值表。
    if (forceAction === 'charge' || forceAction === 'aim') {
      const fs_ = Math.max(0, Number(holdFrames) || 0);
      // v0.31：那维短重击（BGI `charge(ms)` 特化节拍 / forceAction='charge'）按**实际按住帧数**分档：
      //   fs_ ≥ full 阈值 232f → full（p=''）；15f ≤ fs_ < 232f → short（p='short=1'）；0 < fs_ < 15f → 点按 N1；
      //   fs_ === 0（调用方没给 holdMs/按住帧数，例如纯 forceAction 节拍测试）→ 保持旧行为 full。
      //   恰斯卡（forceAction='aim'）/ 桑多涅（无 short 规则）逐字不变。
      if (forceAction === 'charge') {
        const sr = this._chargeShortRule(c);
        if (sr && fs_ > 0) {
          if (fs_ >= sr.fullHoldFrames) return { action: 'charge', p: '', holdTier: 0, ni: 0, holdMs: tlCoreMsOf(fs_), forceAction };
          if (fs_ >= sr.minHoldFrames) return { action: 'charge', p: sr.p, holdTier: 0, ni: 0, holdMs: tlCoreMsOf(fs_), forceAction };
          return { action: 'attack', p: '', holdTier: 0, ni: (c.normalCounter | 0) + 1, holdMs: tlCoreMsOf(fs_), forceAction };
        }
      }
      const tier = this._holdTier(c, forceAction, fs_);
      return { action: forceAction, p: tier.p, holdTier: tier.tier, ni: 0, holdMs: tlCoreMsOf(fs_), forceAction };
    }
    switch (key) {
      case 'LMB': {
        // R-A2/A5：处于下落窗口（含滑翔）时，空中 LMB 优先下落攻击；同时暴露 low/high 时优先 high
        if (this._canPlunge(c)) {
          const plunge = this._plungeActionFor(c);
          if (plunge) return { action: plunge, p: '', holdTier: 0, ni: 0, fromAir: true };
        }
        // R-I6 / Q46 + v0.27 / P1：按住时长按**角色阈值表**判阶段（重击：TL_CHARGE_HOLD 首个 hitmark/effect；
        // 弓：TL_HOLD.aim 一段/二段瞄准首个 hitmark），不再统一 0.2s。
        // （v0.26 / R-I5：已知松开帧的短按也必须按阈值判成普攻，否则会错误地按 `to_charge` / `to_aim` 窗口缓冲。）
        {
          const act = c.wp === 'bow' ? 'aim' : 'charge';
          // v0.37：结合当前状态过滤合成候选（如雷泽 Q 禁重击）；全被禁时回落普攻，不能到
          // _checkActionStart 才拒绝，否则 Q 内按住 LMB 会吞掉普攻。
          const hasAct = c.variants.some((v) => v && v.a === act) && this._placeholderLmbActionAllowed(c, act);
          if (hasAct && this._lmbHoldReached(c, holdFrames)) {
            const tier = this._holdTier(c, act, holdFrames);
            return { action: act, p: tier.p, holdTier: tier.tier, ni: 0, holdMs: tlCoreMsOf(holdFrames) };
          }
        }
        return { action: 'attack', p: '', holdTier: 0, ni: (c.normalCounter | 0) + 1 };
      }
      case 'RMB':
      case 'Shift': return { action: 'dash', p: '', holdTier: 0, ni: 0, dir: this._moveDirIndex() };
      case 'Space': {
        // R-A5：可下落攻击（下落窗口/滑翔前）时按跳跃 → 进入滑翔，而不是起跳动作
        if (this._fallActive(c)) return { action: 'glide', p: '', holdTier: 0, ni: 0 };
        return { action: 'jump', p: '', holdTier: 0, ni: 0 };
      }
      // R-A3：X = BGI 的 Drop 键 → “下落 / 取消滑翔”意图（不是角色动作，直接改腾空状态）
      case 'X': return { action: 'drop', p: '', holdTier: 0, ni: 0 };
      case 'E': {
        if (holdFrames > 0) {
          const tier = this._holdTier(c, 'skill', holdFrames);
          return { action: 'skill', p: tier.p, holdTier: tier.tier, ni: 0 };
        }
        const tier = this._holdTier(c, 'skill', 0);
        return { action: 'skill', p: tier.p, holdTier: 0, ni: 0 };
      }
      case 'Q': return { action: 'burst', p: '', holdTier: 0, ni: 0 };
      case 'W': case 'A': case 'S': case 'D': {
        // R-N5/Q43：walk 带八方向编号（W→1 / D→3 / S→5 / A→7；单键点按不在 _held 里时按按键兜底）。
        // v0.39：有效方向 0 要区分“没有移动键”与“同轴异向相消”。后者（key 仍在 _held）必须拒绝；
        // 只有真正不在 _held 的纯点按才允许单键 fallback，不能把 W+S 同按误发成 S 的向后 walk。
        const dirNum = this._moveDirIndex();
        if (dirNum) return { action: 'walk', p: '', holdTier: 0, ni: 0, dir: dirNum };
        const heldKey = !!(this._held && this._held.has(String(key || '').toUpperCase()));
        if (heldKey) return null;
        const tapDir = ({ w: 1, d: 3, s: 5, a: 7 })[String(key || '').toLowerCase()] || 0;
        if (!tapDir) return null;
        return { action: 'walk', p: '', holdTier: 0, ni: 0, dir: tapDir };
      }
      default: return null;
    }
  }

  /** 按住时长 → 档位（TL_HOLD；v0.25/Q104：角色/动作无表时 hold 也回退 tap；仅 TL_HOLD 整体未定义（fixture）才 hold→p 最大） */
  _holdTier(c, action, holdFrames) {
    const hasHoldData = typeof TL_HOLD !== 'undefined';
    // v0.37：含独立凑数层的合成 aimed 档位。兼容 v0.25 起测试的 bare-call：
    // TLWorld.prototype._holdTier.call({}, ...) 没有实例方法，此时按“无档位表”的旧兜底走（不得抛 TypeError）。
    const tiers = (this && typeof this._holdTiers === 'function') ? this._holdTiers(c, action) : null;
    const holdMs = tlCoreMsOf(holdFrames);
    if (tiers && tiers.length) {
      let pick = null, tierIdx = 0;
      for (let i = 0; i < tiers.length; i++) {
        const need = Number(tiers[i] && tiers[i].holdMs) || 0;
        // v0.29：按 entry（阶段进入帧）判档；缺失 entry（fixture/旧数据）回退 holdMs 证据口径。
        const t = tiers[i];
        const hasEntry = !!(t && t.entry !== undefined && t.entry !== null && isFinite(Number(t.entry)));
        const reached = hasEntry ? (holdFrames + 0.5 >= Number(t.entry)) : (holdMs + 0.5 >= need);
        if (reached) { pick = t; tierIdx = i; }
      }
      if (!pick) pick = tiers[0];
      return { p: pick && pick.p !== undefined ? String(pick.p) : '', tier: tierIdx };
    }
    // v0.25 / Q104：有 TL_HOLD 数据但该角色/动作无档位表（源码不读 hold / hold 无独立行为，如 ignore 85 角色与弓的 skill）：
    // hold 与 tap 等价 → 回退 p==''（tap 变体）；不再取 p 最大的 hold 变体（那是探针产物，可能丢 effect/走错状态集）。
    if (hasHoldData) return { p: '', tier: 0 };
    // TL_HOLD 整体未定义（旧 fixture / 无数据环境）：保留旧行为 —— tap 用 p==''，hold 用 p 最大的变体
    if (holdFrames <= 0) return { p: '', tier: 0 };
    let bestP = '', bestN = -1, bestIdx = 0;
    c.variants.forEach((v) => {
      if (v.a !== action) return;
      const n = parseInt(String(v.p || '').replace(/[^0-9]/g, ''), 10);
      const pn = isFinite(n) ? n : 0;
      if (pn > bestN) { bestN = pn; bestP = v.p || ''; bestIdx = pn; }
    });
    return { p: bestP, tier: bestN };
  }

  /**
   * v0.27 / P1：左键长按阈值（ms）—— 普攻 ↔ 重击（弓：普攻 ↔ 瞄准）的阶段切换点。
   * 口径（Q7/Q104 同标准：首个 hitmark / 首个 effect start_delay，不统一 0.2s）：
   *  - 非弓：数据 `TL_CHARGE_HOLD[角色].holdMs`（构建期由重击变体自身首个 hitmark（snapshot>0 用 snapshot，否则
   *    damage_delay）→ 无 hitmark 时首个非瞬时 effect → 无证据回退 0.2s）；缺表/无数据回退 `TL_CHARGE_HOLD_FRAMES`（0.2s）。
   *  - 弓：保持“按住 0.2s 进瞄准”的旧口径（aim 档位/二段/三段仍由 `TL_HOLD.aim` 首个正档 holdMs 选，见 `_holdTier`）；
   *    不把“进入瞄准”与“hold=1 二段瞄准”的 74f/86f 阈值混用（否则 0.2s..1.2s 的按住会被判成普攻，与 Q104 的
   *    “弓 aim 保持一段/二段瞄准 hitmark”口径及 R-I5 的 to_aim 窗口语义冲突）。
   */
  _lmbHoldThresholdMs(c) {
    const fallback = tlCoreMsOf(TL_CHARGE_HOLD_FRAMES);
    if (!c) return fallback;
    if (c.wp === 'bow') return fallback;
    const tab = this._chargeHoldTable(c);
    const ms = tab ? Number(tab.holdMs) : NaN;
    if (isFinite(ms) && ms > 0) return ms;
    return fallback;
  }

  /** 按住帧数是否达到重击/瞄准阶段（v0.27：按角色阈值表判定，等同 `_holdTier` 的 ms+0.5 比较口径） */
  _lmbHoldReached(c, holdFrames) {
    const need = this._lmbHoldThresholdMs(c);
    return tlCoreMsOf(holdFrames) + 0.5 >= need;
  }

  /** 按住未知（keydown 后才 keyup）时 holdProbe 的触发帧：刚好达到重击/瞄准阈值的那一帧（替代固定 12 帧） */
  _lmbHoldProbeDelay(c) {
    const need = this._lmbHoldThresholdMs(c);
    return Math.max(1, Math.ceil((need - 0.5) * 60 / 1000));
  }

  /**
   * 预输入缓冲是否属于“左键族”（普攻 / 重击 / 弓瞄准）。
   * Q46：移动键不取消这类缓冲，其它输入会取消它；换人键单独处理（也算一种动作）。
   */
  _isLmbBuffer(b) {
    if (!b || !b.intent) return false;
    const a = b.intent.action;
    return a === 'attack' || a === 'charge' || a === 'aim'
      || a === 'low_plunge' || a === 'high_plunge';
  }

  /**
   * v0.32（输入因果不变量）：已经进入预输入缓冲的非左键输入（E 长按 / Q / 跳跃 / 冲刺 …）是已经发生的前置输入，
   * 后到的任何动作输入（左键族 / 移动，乃至后按的另一个技能 / 跳跃 / 冲刺）都不得把它覆盖、清除或挤掉。
   * 此前缓冲只有一个槽，后到的 LMB 直接 `this._buffer = {...}` 覆盖了先前已缓冲的 E：表现为「先长按 E 没出现，
   * 中间点按普攻反而只留下普攻」——用未来才收到的按键阻止了先前已接受输入的释放。这里统一拒绝这类后到写入；
   * Q46 已规定的反向规则（已缓冲的是左键时，后到的非左键取消它、移动不取消它、同一左键族最后一次生效）保持不变。
   * 非左键缓冲在真正放行、被换人取消、受击打断或命中硬直时按既有路径清空；它在缓冲期间只认更早的它自己。
   * v0.33：以上保护只适用于「仍有机会放行」的缓冲。若缓冲里的非左键输入此刻已被放行门槛判死
   * （如 E 在 CD 且无重按/特殊 E 资格、Q 未就绪 —— `_canReleaseBuffer` 当前帧返回 null），它到放行帧
   * 也只会被丢弃，却占着唯一的缓冲槽把后到且**当下就能立即生效**的输入（典型：E 帧表下落窗口内的
   * LMB 点按 → high/low_plunge）全部吞掉。用户报告「枫原万叶 E 后连续点按普攻，下落攻击被吞」即此：
   * 例行动作 `...keyup(e),wait(0.05),e,attack(0.5)` 里第二次 e 在 E 的 CD 中被缓冲（无重按资格），
   * 随后的 attack 连点（含窗口内应触发 high_plunge 的两下）全被 v0.32 守卫忽略，E 结束时该缓冲又被
   * CD 拒绝丢弃 → 整段没有下落攻击。此处只对「死缓冲 + 新输入现在立即生效（_willBufferPress=false）」
   * 放行；仍可放行的缓冲、以及新输入只是进缓冲的情况（如 N1 后的 LMB 预输入）保持 v0.32 原样。
   */
  _laterPressMustNotOverwriteEarlierBuffer(c, b, intent) {
    if (!c || !b || !b.intent || !intent) return false;
    if (b.charKey !== c.key) return false;
    if (this._isLmbBuffer(b) || b.intent.action === 'walk') return false;
    if (this._bufferedInputDeadNow(c, b) && !this._willBufferPress(c, intent)) return false;
    return true;
  }

  /**
   * v0.33：这条非左键缓冲在**当前帧**是否已经确定放不掉（被 _canReleaseBuffer 的既有门槛拒绝）。
   * 只读当前状态（不看未来）；会随时间/受击/换人变化的门槛一律保守跳过，避免误伤：
   *  - 硬直按住缓冲（b.hitstun）与硬直期间：等硬直结束帧再结算，不能按当前帧判死；
   *  - 换人段内 / 非前台 / 已死亡 / 当前动作已不是缓冲所属动作：保持旧路径，不参与判定。
   * 可放行（仍有机会）→ false。注意这里**不会**清缓冲、也不会起手任何动作，纯查询。
   */
  _bufferedInputDeadNow(c, b) {
    if (!c || !b || !b.intent) return false;
    if (b.hitstun) return false;
    if (b.charKey !== c.key) return false;
    if (this._isLmbBuffer(b) || b.intent.action === 'walk') return false;
    if (c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) return false;
    if (this._swapPending || this._swapInputPendingNow()) return false;
    if (this._frame < c.hitstunUntil) return false;
    if (c.action && c.action !== b.rec) return false;
    return !this._canReleaseBuffer(c, b, b.rec);
  }

  /**
   * Q46：这条输入会不会取消已缓冲的左键预输入？
   * 用户口径：后一输入只要不是普攻 / 重击 / 移动，就取消普攻（重击同理）的预输入；
   * 换人也算一种动作（在 _onSwapInput 里取消）。判定放在 CD / 能量等校验之前：
   * 按键本身已经发生，即使这次 E/Q 因为 CD/能量被拒绝，也要先取消上一发左键预输入。
   */
  _isBufferCancelIntent(intent) {
    if (!intent) return false;
    const a = intent.action;
    return a !== 'attack' && a !== 'charge' && a !== 'aim' && a !== 'walk';
  }

  /* ---- v0.21 / Q78：普通攻击“立即取消”与例外表（TL_NORMAL_CANCEL_LOCK）----
   * 用户口径（游戏机制，不是 gcsim）：普通攻击进行中收到**非普攻/重击/移动**的指令（E/Q/跳跃/冲刺/下落…）
   * 时，游戏会**立即取消**当前普攻——即便还没到第一个 hitmark；后续的普攻/重击/弓瞄准/移动仍必须等各自的
   * 取消帧 f[slot]（预输入缓冲，R-I5）。唯一例外是 gcsim 提取的 normal_cancel_anomalies.csv 列出的
   * (角色, normal_index)：这些普攻的“后续动作取消帧”与自身 snapshot hitmark 不一致，说明它们不会在自身
   * hitmark 时被立即取消，必须继续按数据帧表 f[slot] 走“取消窗口前缓冲、到帧才取消”。
   * 数据由 tools/gen_timeline_data.mjs 生成 TL_NORMAL_CANCEL_LOCK = { '角色中文名': [normalIndex…] }；
   * 缺失 / 空表 / 非对象 → 关闭该特性（fixture 与旧数据行为不变）。
   * swap（换人）不在本规则内：换人不受普攻取消窗口限制、总是立即生效（_onSwapInput，游戏内切人随时发生）。 */

  /** “立即取消普通攻击”特性是否启用：TL_NORMAL_CANCEL_LOCK 必须存在且至少锁了一条
   *  （缺失 / 空表 / 非对象 → 关闭该特性，fixture 与旧数据行为完全不变） */
  _normalCancelLockActive() {
    if (typeof TL_NORMAL_CANCEL_LOCK === 'undefined'
      || !TL_NORMAL_CANCEL_LOCK || typeof TL_NORMAL_CANCEL_LOCK !== 'object') return false;
    for (const k in TL_NORMAL_CANCEL_LOCK) {
      const list = TL_NORMAL_CANCEL_LOCK[k];
      if (Array.isArray(list) && list.length) return true;
    }
    return false;
  }

  /** 当前普攻是否被“不会在自身 hitmark 被立即取消”的例外表锁定（只读；缺表=不锁定） */
  _normalCancelLocked(c, rec) {
    if (!rec || rec.a !== 'attack') return false;
    if (typeof TL_NORMAL_CANCEL_LOCK === 'undefined'
      || !TL_NORMAL_CANCEL_LOCK || typeof TL_NORMAL_CANCEL_LOCK !== 'object') return false;
    // 表的键 = data_timeline.js 的 TL_CHARS 键（普通角色 = 编辑器角色名；旅行者是隐藏条目名「旅行者（X）」，
    // 而引擎里 def.n 会把它显示成「旅行者」）→ 两个键都试，避免旅行者条目查不到。
    const list = TL_NORMAL_CANCEL_LOCK[c.name] || TL_NORMAL_CANCEL_LOCK[c.key];
    if (!Array.isArray(list) || !list.length) return false;
    const ni = rec.ni | 0;
    // v0.29 / 姿态内普攻连段：姿态普攻的 rec.ni 已推进为姿态内序号 idx+1（赛诺 1..5 / 克洛琳德 1..3），而
    // TL_NORMAL_CANCEL_LOCK 按提取时的 normal_index 登记（姿态变体原始 ni=1；克洛琳德 SC0/1/2 三段都登记在 1：
    // gcsim normal_cancel_anomalies 的 state=clorinde-night-watch 行 hitmark 8/9 → to_skill 17/18/20，均晚于 hitmark）。
    // 故同时比对变体原始 ni：姿态内各段沿用 raw ni=1 的锁；普通普攻 raw ni === rec.ni，行为不变。
    const rawNi = rec.v ? (rec.v.ni | 0) : 0;
    for (let i = 0; i < list.length; i++) {
      const k = list[i] | 0;
      if (k === ni || (rawNi > 0 && k === rawNi)) return true;
    }
    return false;
  }

  /** 该输入意图是否能“立即取消普通攻击”（= 非普攻/重击/弓瞄准/移动；换人走 _onSwapInput 单独路径） */
  _isImmediateNormalCancelIntent(intent) {
    return this._isBufferCancelIntent(intent);
  }

  /**
   * Q46：缓冲里的左键意图在“放行那一刻”重新判定普攻 / 重击（最后按的那一次生效）。
   * 按住时长 = 松开帧 − 按下帧（R-I6；预输入窗口不重置按住计时），仍按住时按“当前帧 − 按下帧”兜底；
   * 不足 0.2s（12 帧）→ 普攻；否则按 _intentFor 的规则（单手剑/双手剑/长柄/法器 = 重击，弓 = 瞄准档位）。
   * 非左键缓冲（E/Q/跳跃…）保持按下时的意图不变。
   */
  _bufferedIntentForRelease(c, b) {
    if (!b) return null;
    if (b.key !== 'LMB' || !b.intent) return b.intent;
    const original = b.intent.action;
    // 只有“左键普攻 / 重击 / 弓瞄准”需要在放行时按按住时长重新判定；
    // 下落攻击（空中 LMB）等在按下时已经决定，保持原意图。
    if (original !== 'attack' && original !== 'charge' && original !== 'aim') return b.intent;
    const pressFrame = Number(b.pressFrame);
    if (!isFinite(pressFrame)) return b.intent;
    let endFrame;
    if (b.releaseFrame !== null && b.releaseFrame !== undefined && isFinite(Number(b.releaseFrame))) {
      endFrame = Number(b.releaseFrame);
    } else {
      // v0.32：不再读取 upFrame / 未来 keyup；只有真实松开的 releaseFrame 或“到当前帧仍按住”。
      endFrame = this._frame;
    }
    // v0.31：BGI 特化 charge 的按住帧数由调度器在按下时给出（data.holdMs → forceHoldFrames；显式节拍，不是预读未来 keyup）：
    // 被取消窗口缓冲放行时仍按该实按帧数分档（short/full/N1），不因放行帧早于 keyup 而误判成点按。
    const forceHF = (b.forceAction === 'charge' && Number(b.forceHoldFrames) > 0) ? Math.round(Number(b.forceHoldFrames)) : null;
    const holdFrames = forceHF !== null ? forceHF : Math.max(0, endFrame - pressFrame);
    // v0.27 / P1：放行时按角色阈值（重击首个 hitmark / 弓瞄准档）重判普攻 ↔ 重击，不再统一 0.2s；
    // 无对应变体（大剑/弓缺数据）时 _intentFor 回退普攻。
    // v0.27 / P1：特化重击强制动作（forceAction）在放行时保留，不重新按阈值判定
    const it = this._intentFor(c, 'LMB', holdFrames, true, b.forceAction);
    if (!it) return b.intent;
    if (it.action === 'attack' && b.intent && b.intent.action === 'attack' && holdFrames < this._lmbHoldThresholdMs(c)) {
      // 没到长按阈值：普通攻击（连段号按放行时的 normalCounter 重算；超出帧表时 _pickVariant 会退回首段）
      return { action: 'attack', p: '', holdTier: 0, ni: (c.normalCounter | 0) + 1 };
    }
    return it;
  }

  /**
   * v0.28：长按缓冲放行时的“意图”判定（只用于 R-I5 是否要求按住到窗口 / E 重按归一化；真正的档位由 hold 计划决定）。
   * 弓：按住 ≥ 瞄准 entry 帧 → aim（按名义窗口，不要求按到窗口）；否则 N1（真实预输入，须按到窗口）。
   * E：恒为 tap 名义窗口（重按由 _canReleaseBuffer / _startHoldFromBuffer 按放行时状态判定）。
   */
  _holdBufferIntent(c, b) {
    const key = String((b && b.key) || '');
    if (key === 'E') return { action: 'skill', p: '', holdTier: 0, ni: 0 };
    if (key === 'LMB') {
      const P = (b.pressFrame !== null && b.pressFrame !== undefined && isFinite(Number(b.pressFrame))) ? Number(b.pressFrame) : this._frame;
      const rel = this._bufferReleaseFrame(b);
      const end = rel !== null ? rel : this._frame;
      const hf = Math.max(0, end - P);
      const mode = this._holdModeFor(c, 'LMB');
      if (mode && mode.mode === 'aim') {
        const tiers = this._holdTiers(c, 'aim');
        const entry = (tiers && tiers.length) ? this._tierEntryFrames(c, 'aim', tiers[0], 0) : 15;
        if (hf >= entry) return { action: 'aim', p: '', holdTier: 0, ni: 0 };
      }
      return { action: 'attack', p: '', holdTier: 0, ni: (c.normalCounter | 0) + 1 };
    }
    return b.intent || null;
  }

  /**
   * R-I5（v0.26 / P1 完整预输入）：这次缓冲放行是否要求“按键仍按住到窗口帧”（true = 窗口前已松开就丢弃）。
   * 原文（历史设计文档 §5.1.5 R-I5）：“只有普攻 / 重击（可能下落，不含弓瞄准）是‘真实支持预输入’，其他按键按 gcsim 的
   * 名义窗口处理。”因此：
   *  - 真实预输入 = LMB 的普攻 / 重击 / 下落攻击（含空中 LMB 在下落窗口放行时重判成的 low/high_plunge）：
   *    必须按住到窗口（`to_<target>` 帧 / 硬直结束帧）；窗口前已松开（tap 或提前 keyup）→ 丢弃，不再在窗口放行；
   *  - 弓瞄准（aim，“不含弓瞄准”）与 E/Q/跳跃/冲刺/下落(X) 等非 LMB 输入：按 gcsim 名义窗口处理，保持既有
   *    “进缓冲 → 到帧放行”的行为（tap 也照常在窗口放行；R-H13 的 CD/能量/硬直/换人复检不变）；
   *  - 硬直期间按下的缓冲（`b.hitstun`，见 `_bufferHitstunHold`）：按 §5.8.3“按住到硬直结束可生效；点按丢失”，
   *    任何按键都要求按到硬直结束帧。
   * 旧 fixture 手工构造的 `_buffer`（缺 key / releaseFrame / upFrame）不命中本判定 → 保持旧行为，不崩溃。
   */
  _holdRequiredAtWindow(b, relIntent) {
    if (!b) return false;
    if (b.hitstun) return true;
    if (b.key !== 'LMB') return false;
    const a = relIntent && relIntent.action;
    return a === 'attack' || a === 'charge' || a === 'low_plunge' || a === 'high_plunge';
  }

  /** R-I5：缓冲输入记录的“松开帧”——只认真实已处理的 keyup（releaseFrame）；未知 = 仍按住（null）。
   *  v0.32：旧 upFrame（未来 keyup 预告）不再参与判定。 */
  _bufferReleaseFrame(b) {
    if (!b) return null;
    if (b.releaseFrame !== null && b.releaseFrame !== undefined && isFinite(Number(b.releaseFrame))) return Number(b.releaseFrame);
    return null;
  }

  /** R-I5：缓冲输入是否在窗口帧（放行时刻 = 本次 `_canReleaseBuffer` 的当前帧）之前已经松开；仍按住 / 未知 → false */
  _bufferReleasedBefore(b, windowFrame) {
    const rel = this._bufferReleaseFrame(b);
    return rel !== null && rel < windowFrame;
  }

  /**
   * 是否有一条“本帧就要处理”的换人输入还没轮到（R-H15 / D16 同帧竞态）。
   * advanceTo 按 tMs + seq 顺序处理事件：输入 +2 帧后可能与“缓冲放行（bufferCheck）/ 动作自然结束（actionEnd）/
   * 按住探测（holdProbe）”落在同一帧。这些事件在建立时就分配了更小的 seq，会先于换人执行；若不特殊处理，
   * 就会出现「换人同帧先起手一个动作、再被换人结束」的 0 长度动作（以及被取消的 E 仍进 CD、重击白扣体力）。
   * 规则：同一帧里换人优先 —— 放行 / 起手 / 按住探测都让位给这一帧的换人输入。
   */
  _swapInputPendingNow() {
    for (const ev of this._sched) {
      if (ev.dead) continue;
      if (ev.tMs !== this._ms) {
        if (ev.tMs > this._ms) break;
        continue;
      }
      // v0.44：队列模式下自动切人变成原始 tap 的 Down（requestKind=inputSwap），同样享有同帧换人优先。
      if (ev.kind === 'inputSwap') return true;
      if (ev.kind === 'rawInputDown' && ev.data && ev.data.requestKind === 'inputSwap') return true;
    }
    return false;
  }

  /** 取消已缓冲的左键预输入，并让它的 holdProbe 失效（Q46：被取消的输入不能还在 +12 帧强转重击） */
  _cancelLmbBuffer() {
    if (!this._isLmbBuffer(this._buffer)) return false;
    this._buffer = null;
    this._holdProbe.delete('LMB');
    return true;
  }

  /**
   * R-I5（v0.26 / P1 完整预输入）：硬直期间按下的键不立即生效 —— 按住到硬直结束帧才生效，点按（窗口前松开）丢弃。
   * 实现：把这次按键按普通预输入缓冲的字段记下来并标 `hitstun: true`，在 `c.hitstunUntil` 排一次 `bufferCheck`；
   * 硬直被后续受击延长（R-H5）时 `_onBufferCheck` 会继续等新的硬直结束帧；放行前仍走 `_canReleaseBuffer`
   * 的 R-H13 复检（CD / 能量 / 硬直 / 换人）与 R-I5“松开即丢弃”判定（`_holdRequiredAtWindow` 对 hitstun 缓冲恒真）。
   * - 换人键不走这里：`_onSwapInput` 仍即时生效（v0.25 / D19；硬直期间换人优先）。
   * - X（Drop）/ 窗口内 Space（滑翔）不是动作，不建立缓冲（硬直期间不生效，维持既有“其余按键仍受硬直限制”）。
   * - Q46 取消/覆盖规则在调用本函数之前已执行：非普攻/重击/移动输入先取消已缓冲的左键预输入；移动不覆盖左键缓冲。
   */
  _bufferHitstunHold(c, key, intent, m, holdMode) {
  if (!c || !intent) return false;
  if (intent.action === 'drop' || intent.action === 'glide') return false;
  // v0.32：硬直期间同样不得用后到的左键 / 移动覆盖已缓冲的非左键输入。
  if (this._laterPressMustNotOverwriteEarlierBuffer(c, this._buffer, intent)) return false;
  if (intent.action === 'walk' && this._isLmbBuffer(this._buffer)) return false;
    const at = Math.max(this._frame + 1, c.hitstunUntil | 0);
    this._buffer = {
      charKey: c.key, rec: c.action || null, intent, token: ++this._inputToken, atFrame: at,
      key: String(key || ''), pressFrame: this._frame,
      upFrame: null,
      releaseFrame: (m.tap ? this._frame : null),
      holdKey: holdMode ? String(key || '') : null,
      hitstun: true,
      forceAction: m.forceAction || null,
      forceHoldFrames: (m.forceAction && Number(m.forceHoldFrames) > 0) ? Math.round(Number(m.forceHoldFrames)) : 0,
    };
    if (intent.action === 'walk') this._armMoveHold(c, key, this._frame);   // v0.36
    this._schedule(at, 'bufferCheck', { token: this._buffer.token });
    return false;
  }

  /**
   * v0.27 / P1：这次按键是否会进入“取消窗口预输入缓冲”（而不是立即起手 / 立即取消普攻）。
   * 与 `_press` 的缓冲分支同口径（当前动作仍在且未到 to_<target> 取消帧；普攻立即取消生效时不算缓冲）。
   */
  _willBufferPress(c, intent) {
    const cur = c && c.action;
    if (!cur || cur.done || !intent) return false;
    if (cur.a === 'attack' && this._isImmediateNormalCancelIntent(intent) && this._normalCancelLockActive()) {
      if (!this._normalCancelLocked(c, cur)) return false;
    }
    const slot = TL_CANCEL_INDEX[intent.action] === undefined ? 12 : TL_CANCEL_INDEX[intent.action];
    let unlock = cur.startFrame + (cur.f[slot] === undefined ? cur.al : cur.f[slot]);
    const lzEager = this._linneaEagerUnlock(c, intent, cur);
    if (lzEager > 0) unlock = lzEager;
    if ((intent.action === 'low_plunge' || intent.action === 'high_plunge') && intent.fromAir
      && this._canPlunge(c) && (unlock > c.fallUntil || !!this._xianyunEnhancedJumpCurrent(c))) unlock = this._frame;
    return this._frame < unlock;
  }

  /** 真正的按键处理：决定动作能否现在开始（取消窗口 / 预输入 / CD / 能量） */
  _press(key, holdFrames, known, meta) {
    const c = this.chars[this._foregroundSlot];
    if (!c || c.deadFrame !== null) return false;
    const m = meta || {};
    let intent = this._intentFor(c, key, holdFrames, known, m.forceAction);
    // v0.28：长按敏感按键（E 有 hold 档 / LMB 有重击或瞄准变体）按下时不预选档位，只按基础阶段起步
    let holdMode = null;
    if (m.hold && !m.tap && !m.forceAction && intent && intent.action !== 'drop' && intent.action !== 'glide') {
      holdMode = this._holdModeFor(c, key);
      // v0.29：非弓角色在帧表下落窗口内按住 LMB（keydown→按住，非 tap）→ 下落意图优先（_intentFor 已返回
      // high/low_plunge + fromAir）：不走 chargeN1/chargeDirect 长按计划，否则会被 _startHoldN1/_startHoldPress 吞成 N1/重击。
      // 弓（aim）保持 v0.28 口径：LMB 按住到窗口 = aim hold1，不改为下落攻击。
      if (holdMode && holdMode.mode !== 'aim' && intent.fromAir
        && (intent.action === 'high_plunge' || intent.action === 'low_plunge')) holdMode = null;
    }
    // Q46/D16：后一输入只要不是普攻 / 重击 / 移动，就取消已经缓冲的左键预输入。
    // 必须放在“这条输入本身是否有效”的判定之前：否则 E 在 CD 中被拒绝时，上一发左键预输入会残留到动作结束。
    if (intent && this._isBufferCancelIntent(intent)) this._cancelLmbBuffer();
    else if (!intent && key && !/^[WASD]$/i.test(String(key))) this._cancelLmbBuffer();
    if (this._swapPending) return false;                      // 换人段内不可操作（§5.2.4）
    // R-I5：硬直期间按键不生效 —— 按住到硬直结束可生效；点按（窗口前松开）丢弃（§5.8.3 打断后的输入）。
    // 注意：这里必须在“换人段内”之后、任何动作起手 / CD 能量判定之前；CD/能量/硬直在放行瞬间由 _canReleaseBuffer 复检。
    if (this._frame < c.hitstunUntil) return this._bufferHitstunHold(c, key, intent, m, holdMode);
    if (!intent) return false;
    // R-A3/A5：X（Drop）与“窗口内按跳跃→滑翔”不改角色动作，只改腾空状态
    // v0.26 / Q106：BGI SimulateSwitchAction 先发 Drop(X) 再发 SwitchMember（同帧）；X 不是“动作”，
    // 必须在“同帧换人优先”之前处理，否则脱困/换人尝试里的 X 会被同帧 inputSwap 吞掉（NS 无法解除）。
    if (intent.action === 'drop') return this._applyDropIntent(c);
    if (this._swapInputPendingNow()) return false;            // R-H15：同帧换人优先，本帧不做任何动作 / 缓冲
    if (intent.action === 'glide') return this._startGlide(c);
    // v0.28：待定长按期间（动作尚未落地）的其它按键 → 进入缓冲，等 hold 结算后的真实取消窗口
    // （按的可以是任意键：E/Shift/Q/WASD…；本键自己不可能重复按下（_held 去重））
    if (this._hold && this._hold.charKey === c.key && this._hold.key !== key
      && !this._hold.auto && !this._hold.rec && !c.action) {
      return this._bufferDuringHold(c, key, intent, m);
    }
    // P3 Wave2 / 兹白：模式内特殊 E 绕过普通 E 的 CD 门槛（zibai.go:73-82 ActionReady 覆写只看 radiance）。
    // v0.26 / P1-6 + v0.27 / P1：E 重按 CD 豁免（gcsim ActionReady 覆写：菲米尼 Pers / 杜林窗口 / 奥黛塔 danceDouble+
    // skillRecast / 迪卢克 e-window / 闲云 cloud / 蓝砚 leap-back）——仅当选中变体是重按/退出型且触发状态激活
    // （`_eRecastIntent`；命中时改用归一化意图，重按不看 hold）；冷 E 仍按 CD 拒绝。
    // v0.27 / P1“后摇时间内重按”：本次按键会被缓冲到当前动作的取消帧时，CD 门槛延后到放行瞬间 `_canReleaseBuffer`
    // 复检（状态/重按窗口在放行帧已激活即可生效；仍不满足则在放行时丢弃）——与 gcsim readyCheck 在可取消帧之后
    // 逐帧复检一致。不会被缓冲（立即起手/立即取消普攻）时仍在按下帧拒绝：无效 E 不取消普攻、不建立缓冲。
    if (intent.action === 'skill' && this._eCdLeftSecOf(c) > 0) {
      const rec = this._eRecastIntent(c, intent);
      if (rec) { intent = rec; holdMode = null; }   // 重按不看 hold：按归一化意图直起 / 缓冲（v0.28 同口径）
      else if (!this._linneaRecastReady(c, intent) && !this._zibaiStrideIntent(c, intent) && !this._willBufferPress(c, intent)) return false;
    }   // E 未就绪（单充能/多充能统一）：按键无效
    if (intent.action === 'burst' && !this._qReadyRaw(c)) return false;    // Q 未就绪：按键无效
    // v0.32（输入因果不变量）：已经缓冲的非左键输入（E 长按 / Q / 跳跃 / 冲刺 …）优先保留；
    // 后到的左键 / 移动键在走到“立即取消当前动作”或“写入缓冲槽”之前就被忽略，避免后来输入把先前已接受的 E 挤掉。
    if (this._laterPressMustNotOverwriteEarlierBuffer(c, this._buffer, intent)) return false;
    // v0.21 / Q78：普通攻击进行中收到“非普攻/重击/移动”指令 → **立即取消**当前普攻并同帧起手（用户口径，游戏机制）。
    // 位置：E/Q 的 CD/能量校验之后、取消窗口缓冲逻辑之前 —— 无效输入（E 在 CD / Q 未就绪）已在上面的门槛被拒绝，
    // 这里再用 _checkActionStart 做“只读预检”（与 _startAction 同一套门槛：无变体 / pr 状态禁用 / 能量 / 资源 /
    // 特殊 E 门槛），确认这次按键确实能起手；按键无效果时**不取消**普攻（游戏里按键没有反应）。
    // 例外表锁定的普攻 / 后续普攻·重击·弓瞄准（LMB 族）/ 移动（walk）→ 落到下面原有的 f[slot] 缓冲逻辑，行为不变。
    {
      const cur = c.action;
      const immediate = !!(cur && !cur.done && cur.a === 'attack' && this._isImmediateNormalCancelIntent(intent));
      // 特性关闭（缺表/空表/fixture/旧数据）→ 不进入本段，行为与旧版逐帧一致。
      if (immediate && this._normalCancelLockActive()) {
        // 先做“只读预检”：按键无效果（无可用变体 / pr 门槛拒绝）→ 不取消、也不进入 f[slot] 缓冲。
        // 否则会走到取消帧先把普攻结束掉、再起手失败，等于“无效按键也取消了普攻”（用户口径 4）。
        const canStart = this._checkActionStart(c, intent, true);
        if (!canStart) return false;
        if (!this._normalCancelLocked(c, cur)) {
          this._buffer = null;               // 先清空，避免 _endAction 里再次放出同一份预输入
          this._endAction(c, 'cancel');
          if (c.action) return false;
          const input = this._inputInfo(key, this._frame, m.tap ? this._frame : null);
          if (holdMode) return this._startHoldPress(c, key, holdMode, input);
          return this._startAction(c, intent, input);
        }
        // 被例外表锁定的普攻：继续走下面原有的 f[slot] 缓冲逻辑（到帧才取消），行为不变。
      }
    }
    const rec = c.action;
    let targetSlot = TL_CANCEL_INDEX[intent.action] === undefined ? 12 : TL_CANCEL_INDEX[intent.action];
    // v0.43-5 / A9：哥伦比娅月露重击（al124）的 ActionCharge 槽闭包 80/89（columbina/charge.go:106-111）.
    // 引擎 LMB 长按的预输入先以 attack 意图进入缓冲、到点再按按住判成 charge；而 gcsim 这次输入的下一个动作就是
    // ActionCharge，必须读 Frames(ActionCharge)。故 bloom 行进行中按住 LMB 时，缓冲解锁帧改用 f[3]（80/89），
    // 不能误用 f[2]=82（to_attack）。其它角色/其它意图/非 bloom 行原样。
    if (holdMode && holdMode.key === 'LMB' && intent.action === 'attack'
      && rec && rec.a === 'charge' && rec.v && Number(rec.v.al) === 124
      && this._v035GapIs(c, '哥伦比娅', 'columbina')) {
      targetSlot = TL_CANCEL_INDEX.charge;
    }
    if (rec && !rec.done) {
      let unlock = rec.startFrame + (rec.f[targetSlot] === undefined ? rec.al : rec.f[targetSlot]);
      // v0.34 / 莉奈娅：gcsim CanQueueAfter（13/70）是动作排队门槛；E/LMB 重按链按 13f 连续，不能被 f 槽位拖到 33/44。
      const lzEager = this._linneaEagerUnlock(c, intent, rec);
      if (lzEager > 0) unlock = lzEager;
      // v0.25 / Q102：NS 结束后的下落窗口由持续腾空机制打开，窗口起点可能早于本动作帧表的静态 to_low_plunge
      // （进入型 E 的 f[5]=al=623/631）：若静态取消帧落在窗口结束之后（X 提前下落 / 冲刺提前耗尽 / 伊法自然耗尽），
      // 窗口内按 LMB 会被缓冲到窗口外而永远无法下坠 → 以“窗口内立即取消当前动作”为准。
      if ((intent.action === 'low_plunge' || intent.action === 'high_plunge') && intent.fromAir
        && this._canPlunge(c) && (unlock > c.fallUntil || !!this._xianyunEnhancedJumpCurrent(c))) unlock = this._frame;
      if (this._frame < unlock) {
        // Q46：移动不取消也不覆盖已缓冲的左键预输入（WASD 是按住型输入，不是“下一个动作”）
        // v0.32：后到的左键 / 移动也不得覆盖已缓冲的非左键输入（E 长按 / Q / 跳跃 / 冲刺 …）。
        if (this._laterPressMustNotOverwriteEarlierBuffer(c, this._buffer, intent)) return false;
        if (intent.action === 'walk' && this._isLmbBuffer(this._buffer)) return false;
        this._buffer = {
          charKey: c.key, rec, intent, token: ++this._inputToken, atFrame: unlock,
          // Q46：记录按键本身的信息，放行时重新判定普攻 / 重击（最后一次按下生效）
          key: String(key || ''), pressFrame: this._frame,
          upFrame: null,
          releaseFrame: (m.tap ? this._frame : null),
          forceAction: m.forceAction || null,
          forceHoldFrames: (m.forceAction && Number(m.forceHoldFrames) > 0) ? Math.round(Number(m.forceHoldFrames)) : 0,
          holdKey: holdMode ? String(key || '') : null,
        };
        if (intent.action === 'walk') this._armMoveHold(c, key, this._frame);   // v0.36
        this._schedule(unlock, 'bufferCheck', { token: this._buffer.token });
        return false;
      }
      this._buffer = null;                 // 先清空，避免 _endAction 里再次放出同一份预输入
      this._endAction(c, 'cancel');
      if (c.action) return false;
    }
    this._buffer = null;
    // v0.20 / Q77：把这次按键的接收帧挂到 ActionStart（点按 = 按下/松开同帧；排队已知 keyup 时直接带松开帧，
    // 未知松开帧由 _onInputUp 回填）。
    const input = this._inputInfo(key, this._frame, m.tap ? this._frame : null);
    if (holdMode) return this._startHoldPress(c, key, holdMode, input);
    return this._startAction(c, intent, input);
  }

  /** 按下即起手（无缓冲）时的长按入口：剑/长柄起 N1 并挂重击探测；其余进待定阶段 */
  _startHoldPress(c, key, holdMode, input) {
    if (holdMode.mode === 'chargeN1') return this._startHoldN1(c, this._frame, this._frame, input, null);
    this._beginHold(c, key, holdMode);
    return true;
  }

  /**
   * R-H13 / D13 / Q45 / Q46：预输入“放行前”的统一校验（_onBufferCheck 与 _endAction 的放预输入路径共用）。
   * 返回放行时真正要执行的意图（null = 必须丢弃缓冲：不产生 ActionStart，也不产生新的 CooldownStart）。
   * 放行时会按 Q46 重新判定左键预输入是普攻还是重击。
   * refRec：这份缓冲对应的旧动作记录（_onBufferCheck 时旧动作可能仍在；_endAction 时已清空）。
   */
  _canReleaseBuffer(c, b, refRec) {
    if (!b) return null;
    if (!c || c.deadFrame !== null) return null;           // 角色已死亡
    if (c !== this.chars[this._foregroundSlot]) return null;  // D16/R-H15：只有前台角色能执行动作
    if (this._swapPending) return null;                    // 换人未完成（§5.2.4）
    if (this._swapInputPendingNow()) return null;          // R-H15：同帧换人优先，本帧不放行预输入
    if (this._frame < c.hitstunUntil) return null;         // 受击硬直期间点按丢失（§5.8.3）
    // 同角色旧动作：要么已经结束，要么就是这份缓冲对应的那个动作（取消窗口由调用方继续排期）
    if (c.action && c.action !== refRec) return null;
    // v0.28：长按缓冲（E hold / LMB 重击·瞄准）按新阶段语义判定放行意图（不再用未来松开帧预选档位）
    let relIntent = (b.holdKey ? this._holdBufferIntent(c, b) : this._bufferedIntentForRelease(c, b));
    if (!relIntent) return null;
    // v0.34 / 莉奈娅：recast 窗口内 LMB/E 的缓冲放行 → 源码 Attack()/Skill() 都走 skillRecast()。
    // 放在 R-I5 与 E CD 门槛之前：缓冲到期已到放行帧，此时按 skill 名义（tap 也可放行，与 E 相同）。
    relIntent = this._linneaNormalizeIntent(c, relIntent);
    // R-I5（v0.26 / P1）：真实预输入（普攻 / 重击 / 下落攻击）必须按住到窗口帧 —— 窗口前已松开（tap / 提前 keyup）
    // 就丢掉，不再在取消窗口放行；弓瞄准与 E/Q/跳跃/冲刺等按 gcsim 名义窗口处理；硬直期间按下的输入按到硬直结束。
    // 窗口帧 = 本次放行时刻（`_onBufferCheck` 的解锁帧 / `_endAction` 的结束帧 / 硬直结束帧）。
    if (this._holdRequiredAtWindow(b, relIntent) && this._bufferReleasedBefore(b, this._frame)) return null;
    // R-A2/A5：下落攻击的预输入在放行时必须重新确认「窗口仍开 + 目标仍有效」——
    // 否则窗口结束（airLand 已回地面）后还会凭空放出一发下落；下落动作期间也会从缓冲里再挤出第二发。
    if (relIntent.action === 'high_plunge' || relIntent.action === 'low_plunge') {
      if (!this._canPlunge(c)) return null;
      if (!this._plungeActionFor(c)) return null;
    }
    // P3 Wave2 / 兹白：模式内特殊 E 绕过普通 E 的 CD 门槛（同 _press；zibai.go:73-82）。
    // v0.26 / P1-6 + v0.27 / P1：与 `_press` 同口径的 E 重按 CD 豁免（放行瞬间用放行时状态复检；命中时改用归一化
    // 重按意图，重按不看 hold）。放行前仍走 R-H13 其余门槛：硬直/换人/能量/资源/pr 状态禁用。
    if (relIntent.action === 'skill' && this._eCdLeftSecOf(c) > 0) {
      const rec = this._eRecastIntent(c, relIntent);
      if (rec) relIntent = rec;
      else if (!this._linneaRecastReady(c, relIntent) && !this._zibaiStrideIntent(c, relIntent)) return null;   // E 在 CD 中拒绝（D8/D13；多充能按剩余充能判断）
    }
    if (relIntent.action === 'burst' && !this._qReadyRaw(c)) return null;    // Q 未就绪拒绝
    return relIntent;
  }

  _onBufferCheck(token) {
    const b = this._buffer;
    if (!b || b.token !== token) return;
    const c = this._charOf(b.charKey);
    // D16/R-H15：后台角色不得执行动作（历史缺陷：换人时把预输入放出来，导致下场角色继续普攻）
    if (!c || c.deadFrame !== null || c !== this.chars[this._foregroundSlot]) { this._buffer = null; return; }
    if (c.action && c.action !== b.rec) { this._buffer = null; return; }
    // R-I5 硬直按住：硬直被后续受击延长（R-H5 重置剩余硬直）时，缓冲继续等新的硬直结束帧（不提前丢弃 / 不放行）。
    // 到原结束帧时 `_onHitstunEnd` 的 token 已失效，硬直仍 active；下次在新结束帧再检查（点按仍会因窗口前松开被丢弃）。
    if (b.hitstun && c.hitstunUntil > this._frame) {
      this._schedule(c.hitstunUntil, 'bufferCheck', { token });
      return;
    }
    // v0.28：长按待定（动作尚未落地）→ 按 hold 当前阶段的临时取消窗口继续等；结算后以 rec.f（已含 shift）为准
    {
      const hp = this._hold;
      if (hp && hp.charKey === c.key && !c.action && !hp.auto) {
        const at = Math.max(this._frame + 1, this._holdProvisionalUnlock(hp, b.intent));
        this._schedule(at, 'bufferCheck', { token });
        return;
      }
    }
    // v0.28：剑/长柄 LMB 预输入（重击须在普攻后；无预知）——见 _chargeN1BufferStep
    // v0.32：N1 重击状态机只属于真正的普攻动作（c.action.a==='attack'），不能拿 E/Q 等其它动作的 f[2]/f[3] 当作
    // N1 的 to_attack/to_charge 来延迟取消并放出普攻；那会让已松开的 LMB 点按在更晚的 P+thr 帧取消 E。
    if (b.holdKey === 'LMB' && (b.c1 || (c.action && c.action.a === 'attack'))) {
      if (this._chargeN1BufferStep(c, b, token)) return;
    }
    if (c.action) {
      const slot = TL_CANCEL_INDEX[b.intent.action] === undefined ? 12 : TL_CANCEL_INDEX[b.intent.action];
      let unlock = c.action.startFrame + (c.action.f[slot] === undefined ? c.action.al : c.action.f[slot]);
      const lzEager = this._linneaEagerUnlock(c, b.intent, c.action);
      if (lzEager > 0) unlock = lzEager;
      if (this._frame < unlock) { this._schedule(unlock, 'bufferCheck', { token }); return; }
    }
    // 预输入真正生效前再校验一次 CD / 能量（D8：E/Q 冷却中不得放出来）；R-H13/D13 起统一走 _canReleaseBuffer
    const relIntent = this._canReleaseBuffer(c, b, b.rec);
    if (!relIntent) { this._buffer = null; return; }
    // Q77：预输入放行也是“真实的一次按下/松开”，ActionStart 带缓冲里记录的真实接收帧（不是放行帧）
    const input = this._bufferInputInfo(b);
    if (c.action) {
      this._buffer = null;             // 先清空，避免 _endAction 里再次放出同一份预输入
      this._endAction(c, 'cancel');
      if (c.action) return;
      this._releaseBufferStart(c, b, relIntent, input);
      return;
    }
    this._buffer = null;
    this._releaseBufferStart(c, b, relIntent, input);
  }

  /** 缓冲放行：长按类缓冲走长按计划（有 hold 档 / 重击·瞄准），其余正常起手 */
  _releaseBufferStart(c, b, relIntent, input) {
    if (b && b.holdKey === 'LMB' && relIntent
      && (relIntent.action === 'attack' || relIntent.action === 'charge' || relIntent.action === 'aim')) {
      return this._startHoldFromBuffer(c, b, relIntent);
    }
    if (b && b.holdKey === 'E' && relIntent && relIntent.action === 'skill') {
      return this._startHoldFromBuffer(c, b, relIntent);
    }
    return this._startAction(c, relIntent, input);
  }

  /**
   * v0.28：剑/长柄 LMB 预输入的动态状态机（无预知）。返回 true = 已处理（放行/重排/丢弃）。
   *  - 到 N1 的 to_attack 窗口：按住 < 阈值（或已松开 < 阈值）→ 按 N1 起手（最大阶段不 shift）；
   *  - 仍按住且已够阈值 / 已松开但按住 ≥ 阈值 → 等 holdWin = max(N1.to_charge, 按下+阈值)：
   *      仍按住（或松于窗口帧）→ 在 holdWin 起 charge；窗口前松开 → 丢弃（只有旧 N1，旧 B2 口径）；
   *  - N1 自然结束早于 holdWin（N1.al < to_charge）时由 _endAction 保留缓冲并写入 b.c1，到 holdWin 再按本状态机结算。
   */
  _chargeN1BufferStep(c, b, token) {
    const hmode = this._holdModeFor(c, 'LMB');
    if (!hmode || hmode.mode !== 'chargeN1') return false;
    const now = this._frame;
    const cur = c.action || null;
    if (!b.c1 && (!cur || cur.a !== 'attack')) return false;
    if (b.c1 && cur && cur.a !== 'attack') { this._buffer = null; return true; }
    if (!b.c1) {
      if (!cur) return false;
      const P = (b.pressFrame !== null && b.pressFrame !== undefined && isFinite(Number(b.pressFrame))) ? Number(b.pressFrame) : now;
      const thr = this._chargeThresholdFrames(c);
      const fAtk = (cur.f && cur.f[2] !== undefined) ? Number(cur.f[2]) : Number(cur.al) || 0;
      const fChg = (cur.f && cur.f[3] !== undefined) ? Number(cur.f[3]) : Number(cur.al) || 0;
      b.c1 = { P, thr, baseWin: cur.startFrame + fAtk, holdWin: Math.max(cur.startFrame + fChg, P + thr) };
    }
    const { P, thr, baseWin, holdWin } = b.c1;
    const rel = this._bufferReleaseFrame(b);
    if (now < baseWin) { this._schedule(Math.max(now + 1, baseWin), 'bufferCheck', { token }); return true; }
    if (rel !== null && rel < baseWin) { this._buffer = null; return true; }            // 窗口前已松开（R-I5）
    if (rel === null && now < P + thr && now < holdWin) {
      this._schedule(Math.max(now + 1, P + thr), 'bufferCheck', { token });
      return true;
    }
    const hf = rel !== null ? Math.max(0, rel - P) : Math.max(0, now - P);
    if (hf < thr) {
      // 按住 < 阈值 → N1（最大阶段不 shift）；锚点 = 窗口帧（已过则当前帧）
      const anchor = Math.max(baseWin, now);
      this._buffer = null;
      if (cur) { this._endAction(c, 'cancel'); if (c.action) return true; }
      this._startAction(c, { action: 'attack', p: '', holdTier: 0, ni: (c.normalCounter | 0) + 1 },
        this._inputInfo('LMB', P, rel), { anchorFrame: anchor, originFrame: anchor, entry: 0, emitFrame: anchor });
      return true;
    }
    if (now < holdWin) { this._schedule(Math.max(now + 1, holdWin), 'bufferCheck', { token }); return true; }
    if (rel !== null && rel < holdWin) { this._buffer = null; return true; }            // 取消帧前松开 → 只有旧 N1
    const at = Math.max(holdWin, now);
    this._buffer = null;
    if (cur) { this._endAction(c, 'cancel'); if (c.action) return true; }
    this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 },
      this._inputInfo('LMB', P, (rel !== null && rel >= at) ? rel : null),
      { anchorFrame: at, originFrame: at, entry: 0, emitFrame: at });
    return true;
  }

  _onHoldProbe(key, token) {
    if (this._holdProbe.get(key) !== token) return;
    if (!this._held.has(key)) return;
    const c = this.chars[this._foregroundSlot];
    if (!c || c.deadFrame !== null) return;
    // R-H15：同帧换人优先 —— 本帧还有换人输入未处理时，按住探测不能先起手一个重击（否则会白扣体力）
    if (this._swapInputPendingNow()) { this._holdProbe.delete(key); return; }
    // Q46：如果这次按住已经被缓冲成左键预输入，只更新缓冲里的意图（普攻 → 重击/瞄准），
    // 不得打断当前动作（否则会在取消窗口之前强行结束上一段普攻，等于“按住即取消”）。
    // 若缓冲里是其它输入（E/Q/跳跃…），同样不允许 holdProbe 强拆当前动作——是否放行由缓冲在取消窗口决定。
    const b = this._buffer;
    if (b) {
      if (b.key === 'LMB' && b.charKey === c.key) {
        const pressFrame = isFinite(Number(b.pressFrame)) ? Number(b.pressFrame) : this._frame;
        const holdFrames = Math.max(0, this._frame - pressFrame);
        const it = this._intentFor(c, 'LMB', holdFrames, true);
        if (it) b.intent = it;
      }
      return;
    }
    if (!c.action || c.action.a !== 'attack' || c.action.startFrame + c.action.al <= this._frame) return;
    const held = this._held.get(key);
    const holdFrames = this._frame - (held ? held.frame : this._frame);
    const act = c.wp === 'bow' ? 'aim' : 'charge';
    // v0.27 / P1：按角色阈值与变体可达性判定；缺重击/瞄准变体（数据缺口）时不要把普攻取消成空动作
    if (!this._lmbHoldReached(c, holdFrames) || !c.variants.some((v) => v && v.a === act)) return;
    const tier = this._holdTier(c, act, holdFrames);
    this._endAction(c, 'cancel');
    if (c.action) return;
    // Q77：按住探测起的动作，按下帧 = 这次 keydown 的接收帧；松开帧未知（keyup 时由 _onInputUp 回填）。
    this._startAction(c, { action: act, p: tier.p, holdTier: tier.tier, ni: 0, holdMs: tlCoreMsOf(holdFrames) },
      this._inputInfo(key, held ? held.frame : this._frame, null));
    this._holdProbe.delete(key);
  }

  /* ================= 内部：腾空 / 落地 / 滑翔（R-A2–A5 / R-A10） ================= */

  /**
   * 帧表里某动作的“最早真实可下落帧”（to_high_plunge / to_low_plunge）。
   * 判据（gcsim-extract 修正口径）：to_plunge 必须**早于** to_delay（f[12]，本数据里恒等于 to_invalid）
   * 才算真实可下落 —— 否则 to_plunge == to_delay == al 只是“没有可取消目标”的假帧表
   * （重云/米卡/雷泽的 N1–N4 等 149 条假阳性即此类）。===al 仍视为未暴露。
   * f[12] 缺失/非数字时退回旧口径（只比较 al），保证 fixture / 旧数据兼容。
   */
  _exposedPlungeStart(frames, al) {
    const delay = Array.isArray(frames) ? Number(frames[12]) : NaN;   // 12=to_delay（≈ to_invalid）
    const hasDelay = isFinite(delay);
    let best = null;
    for (const idx of [4, 5]) {                      // 4=to_high_plunge, 5=to_low_plunge
      const f = Array.isArray(frames) ? Number(frames[idx]) : NaN;
      if (!isFinite(f) || f < 0 || f >= al) continue;
      if (hasDelay && !(f < delay)) continue;        // to_plunge 不早于 to_delay → 不是真实下落窗口
      if (best === null || f < best) best = f;
    }
    return best;
  }

  /** 角色是否有某动作的帧表（下落攻击是否可用） */
  _charHasAction(c, action) {
    return !!(c && Array.isArray(c.variants) && c.variants.some((v) => v && v.a === action));
  }

  /** 下落窗口是否处于“可操作”区间（窗口开始 .. 窗口结束） */
  _fallActive(c) {
    return !!c && c.fallUntil > this._frame && this._frame >= (c.fallFrom | 0);
  }

  /** 当前帧是否可触发下落攻击（R-A2/R-A5：下落窗口内） */
  _canPlunge(c) {
    return this._fallActive(c);
  }

  /** v0.37 / 闲云增强跳 B 外推：只读独立数据层 P.plunge 的对应角色/缺失侧行，不回写任何真实表。 */
  _xianyunFallbackRow(c, action) {
    if (!c || (action !== 'high_plunge' && action !== 'low_plunge')) return null;
    if (typeof TL_PLACEHOLDER === 'undefined' || !TL_PLACEHOLDER) return null;
    const pl = TL_PLACEHOLDER.plunge;
    const map = pl && pl.actions;
    if (!map) return null;
    const rows = map[c.key] || map[c.name];
    if (!Array.isArray(rows)) return null;
    return rows.find((r) => r && r.a === action && r.c === (c.key || r.c)) || null;
  }

  /** 把 P.plunge.plProxy 适配为动作轴可读的 placeholder；保留原算法/施主/样本数并明确外推口径。 */
  _xianyunFallbackPlaceholder(px) {
    if (!px || typeof px !== 'object') return null;
    const donors = (px.sample && Array.isArray(px.sample.donors)) ? px.sample.donors.slice() : [];
    return Object.assign({}, px, {
      kind: 'weapon-mean-plunge',
      style: 'weapon-mean-plunge',
      styleLabel: '游戏机制外推 · 同武器普通单段下落时序模板（众数均值模板）',
      donors,
      basisSummary: px.sampleBasis || px.meanAlgorithm || '同武器同动作普通单段基线逐字段均值半入取整',
      methodLabel: px.meanAlgorithm || '',
      gameMechanicExtrapolation: true,
      gcsimVerified: false,
      sourceNote: '游戏机制外推 / 众数均值模板 / 非gcsim实测。仅在闲云Q「暮集竹星」仙力助推增强Jump生效且该侧缺真实variant时启用；'
        + '实际取值为同武器普通单段基线逐字段等权算术均值后半入取整。仅借时序，不复制真实角色伤害、效果、元素附魔、状态、资源或冷却；'
        + '不写真实表/参考表。',
    });
  }

  /** 只在当前仍是那个增强 Jump token（buff 已在起手时验证）时返回按侧外推 variant；平时恒 null。 */
  _xianyunFallbackVariant(c, action) {
    if (!this._xianyunEnhancedJumpCurrent(c)) return null;
    const row = this._xianyunFallbackRow(c, action);
    if (!row) return null;
    const v = tlCoreCloneVariant(row);
    v.placeholder = this._xianyunFallbackPlaceholder(row.plProxy);
    v.plProxy = row.plProxy && typeof row.plProxy === 'object' ? Object.assign({}, row.plProxy) : undefined;
    v.xianyunGameExtrapolation = true;
    v.xianyunFallbackOnly = true;
    return v;
  }

  /** 只有当前动作仍是 Q buff 下起手的增强 Jump（未结束/未取消）时，增强 token 才有效。 */
  _xianyunEnhancedJumpCurrent(c) {
    if (!c || c.airborneKind !== TL_XIANYUN_JUMP_KIND || this.foreground !== c.key) return null;
    const xj = c.xianyunAssistJump;
    if (!xj || !(xj.until > this._frame)) return null;
    const rec = c.action;
    // 起手选择下落时 _press 会先 _endAction(jump,cancel)，随后 _pickVariant 在 c.action=null 的过渡瞬间取按侧占位；
    // 因此允许“当前仍是增强 jump”或清空动作的瞬间；一旦开了别的动作（如普攻）或离开该空中态立即失效。
    if (!rec) return xj;
    if (rec.a === 'jump' && rec.xianyunEnhancedJump === true && !rec.cancelled && !rec.done) return xj;
    return null;
  }

  /** 增强 Jump 的武器类最早可用帧：单手剑/长柄 5/9，其余 4/8；总长 60（gcsim stam.go:116-146）。 */
  _xianyunJumpProfile(c) {
    return (c && (c.wp === 'sword' || c.wp === 'polearm'))
      ? TL_XIANYUN_JUMP_FRAMES_SLOW : TL_XIANYUN_JUMP_FRAMES_FAST;
  }

  /**
   * A/B 启用范围：
   *  · A：真实 high/low 兼有且 gcsim 泛用 Jump + 双侧 AirborneXianyun handler 可证的 49 人（魈的 XY/XYX 专用帧表除外；
   *    迪希雅 Q 踢击窗中的特殊 Jump 不是泛用跳，保持旧规则）。真实覆盖优先于占位。
   *  · B：TL_PLACEHOLDER.plunge 的目标（实际缺失侧、共72人），包括单侧特殊真实行者；只在缺失侧使用 P.plunge。
   *  无真实数据/非目标的角色不新开任何窗；哥伦比娅等例外按游戏机制外推、非gcsim可证，详见测试/报告。
   */
  _xianyunEnhancedJumpEnabled(c, rec) {
    if (!c || !rec || rec.a !== 'jump') return false;
    // 特殊真实跳跃规则优先且隔离：流浪者/恰斯卡/伊法/玛拉妮的自身腾空/夜魂 Jump 仍按原规则，不被 Q buff 覆写；
    // 只有这些状态不在时，B 才可对缺侧做通用增强跳外推（它们是否受 gcsim 支持另见报告）。
    if (c.persistentAir || this._switchForbiddenStatusKey(c)) return false;
    const both = this._charHasAction(c, 'high_plunge') && this._charHasAction(c, 'low_plunge');
    if (both && c.name !== '魈') {
      if (c.name === '迪希雅' && !(rec.al === 60 && (rec.cq | 0) <= 5)) return false;
      return true;
    }
    return !!(this._xianyunFallbackRow(c, 'high_plunge') || this._xianyunFallbackRow(c, 'low_plunge'));
  }

  /**
   * 下落攻击目标（R-A2：同一动作同时暴露 low/high 时优先 high）。
   * R-A2 扩展：high/low 的暴露判据与 _exposedPlungeStart 一致（to_plunge < al 且 < to_delay），
   * 保证“窗口内选 high/low”与“是否开窗”用的是同一套真暴露口径；f[12] 缺失时退回旧判据。
   * 两侧都暴露/无当前动作时按“有 high 就 high”兜底。
   */
  _plungeActionFor(c) {
    if (!c) return null;
    // v0.37 / 闲云 Q 增强 Jump：动态 low/high 时点（不是 TL 普通 Jump 的静态 f 表）。早段只 low，high 时点后 high 优先。
    const xj = this._xianyunEnhancedJumpCurrent(c);
    if (xj) {
      const hasHigh = this._charHasAction(c, 'high_plunge') || !!this._xianyunFallbackRow(c, 'high_plunge');
      const hasLow = this._charHasAction(c, 'low_plunge') || !!this._xianyunFallbackRow(c, 'low_plunge');
      const hi = this._frame >= xj.highAt;
      const lo = this._frame >= xj.lowAt;
      if (hi && hasHigh) return 'high_plunge';
      if (lo && hasLow) return 'low_plunge';
      return null;
    }
    const hasHigh = this._charHasAction(c, 'high_plunge');
    const hasLow = this._charHasAction(c, 'low_plunge');
    let hi = false, lo = false;
    if (c.action && Array.isArray(c.action.f)) {
      const f = c.action.f;
      const delay = Number(f[12]);
      const hasDelay = isFinite(delay);
      const sideOk = (idx) => {
        const x = Number(f[idx]);
        if (!isFinite(x) || x < 0 || x >= c.action.al) return false;
        return !hasDelay || x < delay;
      };
      hi = sideOk(4);
      lo = sideOk(5);
    }
    if (hi && hasHigh) return 'high_plunge';
    if (lo && hasLow) return 'low_plunge';
    if (hasHigh) return 'high_plunge';
    if (hasLow) return 'low_plunge';
    return null;
  }

  /**
   * 统一设置腾空状态并重排落地事件（R-A2–A5）。
   * @param {object} c 角色
   * @param {{grounded?:boolean, kind?:string, fallFrom?:number, fallUntil?:number,
   *          landFrame?:number, grace?:number, glide?:boolean, event?:string, reason?:string}} st
   */
  _setAirState(c, st) {
    if (!c) return;
    this._staminaTo(this._frame);             // 先按旧状态结清体力，再切状态（滑翔 10/s）
    st = st || {};
    if (st.grounded !== undefined) c.grounded = !!st.grounded;
    if (st.kind !== undefined) c.airborneKind = String(st.kind);
    // v0.37 / 闲云增强跳 token 只属于本次 Jump；切入任何别的空中/地面状态立即失效（不会回头升级普通跳）。
    if (st.kind !== undefined && st.kind !== TL_XIANYUN_JUMP_KIND) c.xianyunAssistJump = null;
    if (st.fallFrom !== undefined) c.fallFrom = Math.max(0, st.fallFrom | 0);
    if (st.fallUntil !== undefined) c.fallUntil = Math.max(0, st.fallUntil | 0);
    c.glide = !!st.glide;
    const grace = st.grace === undefined ? 0 : (st.grace | 0);
    const landFrame = st.landFrame !== undefined ? (st.landFrame | 0)
      : (c.grounded ? c.fallUntil : c.fallUntil + grace);
    this._scheduleAirLanding(c, landFrame);
    if (st.event) {
      this.rec.emit('Airborne', this._ms, {
        char: c.key, kind: String(st.event), tMs: this._ms, frame: this._frame,
        grounded: c.grounded, airborneKind: c.airborneKind, gliding: !!c.glide,
        fallFrom: c.fallFrom, fallUntil: c.fallUntil, landFrame: c.landFrame,
        reason: st.reason || '',
      });
    }
    this._syncRecogHist(c);                   // v0.27 / P2：腾空状态迁移 → 识别可用性历史
  }

  /** 重排落地事件（旧事件靠 token 失效；landFrame 允许等于当前帧 —— 同帧落地由 _onAirLand 在后续事件中结算） */
  _scheduleAirLanding(c, landFrame) {
    const token = (c.airToken | 0) + 1;
    c.airToken = token;
    // v0.28：允许同帧落地（landFrame === 当前帧）。典型：伊法 NS 中 hold E 的 skillPlunge —— 最大档 entry=39，
    // 按下 100 → 第 139 帧晋升起手，落点 = start(100)+la(39) = 139 = 当前帧；若要求严格 > 当前帧则永远不会排 airLand，
    // 导致 NS 不按 landing 移除、grounded 不置 true、persistentAir 残留、换人被拒。
    // 同帧 airLand 在 _schedule 中按 seq 排在 ActionStart/HitLaunch/Hit/effectAdd（均先于 _applyAirWindows 排期）之后。
    if (landFrame >= this._frame) {
      c.landFrame = landFrame;
      this._schedule(landFrame, 'airLand', { charKey: c.key, token });
    } else {
      c.landFrame = 0;
    }
  }

  /**
   * v0.35 / C：下落攻击（真实 low/high_plunge）到最小可执行 cancel 帧后的“落地后摇”识别恢复。
   * 只登记识别层（recogAirHist → ground），不修改 grounded/fallUntil/airborneKind/persistentAir/NS：
   * 动作合法性与取消帧表、Airborne land 时点、NS 持续与解除全部保持旧行为（避免 v025/v033 回归）。
   * token + actionId 绑定：动作提前取消/被替换/落地时事件失效。
   */
  _onPlungeRecogLand(d) {
    const c = this._charOf(d && d.charKey);
    if (!c) return;
    if ((c.plungeRecogToken | 0) !== (d.token | 0)) return;
    const rec = c.action;
    if (!rec || rec.done || (rec.actionId | 0) !== (d.actionId | 0)) return;
    if (c.airborneKind !== 'plunge') return;
    if (this._frame < (d.recogFrame | 0)) return;
    c.plungeRecogGround = true;
    c.plungeRecogFrame = d.recogFrame | 0;
    c.plungeRecogActionId = d.actionId | 0;
    this._syncRecogHist(c);
  }

  /** 落地事件：回到地面（R-A2/A3/A5） */
  _onAirLand(charKey, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    if ((c.airToken | 0) !== (token | 0)) return;           // 已被滑翔/X/下落攻击重排
    if (this._frame < (c.landFrame | 0)) return;
    this._staminaTo(this._frame);
    const wasAir = !c.grounded || !!c.glide;
    const wasGlide = !!c.glide;
    const wasPersistent = !!c.persistentAir;
    // v0.25 / Q102：落地结束持续腾空。若落地时夜魂仍激活（伊法 E hold=1 的 skillPlunge 下落攻击落地，
    // 或其它“下落攻击落地结束夜魂”路径）→ 立即移除 NS（reason='landing'，不再开下落窗口），再回到地面。
    if (wasPersistent || this._switchForbiddenStatusKey(c)) {
      const nsKey = this._switchForbiddenStatusKey(c);
      if (nsKey) this._removeStatusNow(c, nsKey, 'landing');
      const pk = this._plungeAvailableKeyOf(c);
      if (pk && this._statusActive(c, pk)) this._removeStatusNow(c, pk, 'landing');
      c.persistentAir = false;
      c.persistentAirKey = '';
    }
    c.grounded = true;
    c.airborneKind = 'none';
    c.xianyunAssistJump = null;               // v0.37：增强 Jump 落地即失效（buff 可仍在，下一次起跳重新判定）
    c.fallFrom = 0;
    c.fallUntil = 0;
    c.landFrame = 0;
    c.glide = false;
    c.airToken = (c.airToken | 0) + 1;
    // v0.35 / C：实际落地（仍为旧 al/la 时点）清掉识别层提前恢复标记并作废尚未触发的 plungeRecogLand。
    c.plungeRecogGround = false;
    c.plungeRecogFrame = 0;
    c.plungeRecogActionId = 0;
    c.plungeRecogToken = (c.plungeRecogToken | 0) + 1;
    this.rec.emit('Airborne', this._ms, {
      char: c.key, kind: 'land', tMs: this._ms, frame: this._frame,
      grounded: true, airborneKind: 'none', gliding: false, landFrame: 0,
      wasAirborne: wasAir, wasGliding: wasGlide, wasPersistentAirborne: wasPersistent,
    });
    this._syncRecogHist(c);                   // v0.27 / P2：落地 → 识别可用性历史（恢复正常识别）
  }

  /**
   * v0.35 / C：真实 low/high_plunge 的最小可执行 cancel 帧（相对动作起手）= min(rec.f 中有限且 >=0 且 <al 的值)。
   * 证据：extract_frames_main.go 明确 frames["to_<action>"] = 该后继动作最早可起手帧（源码各 action 的 cancel 表，
   * 不是 CanQueueAfter 的缓冲门槛）；导出 f 按 action enum 的 14 个真实目标（invalid/AnimationLength 槽不写入 f）。
   * 全 122 条 low/high：121 条有效（多数==cq，7 条 cq≠min），温迪 high 全槽 58=al 无有效 <al → 返回 null（保持旧 al）。
   */
  _minPlungeCancelFrame(frames, al) {
    const a = Number(al) | 0;
    if (!Array.isArray(frames) || !(a > 0)) return null;
    let best = null;
    for (let i = 0; i < frames.length; i++) {
      const x = Number(frames[i]);
      if (!Number.isFinite(x) || x < 0 || x >= a) continue;
      if (best === null || x < best) best = x;
    }
    return best;
  }

  /**
   * 动作开始时布置腾空/下落窗口（R-A2–A5）：
   *  - 下落攻击动作：落地 = 动作时长（R-A2）；
   *  - air=1（SetAirborne）：动作开始时腾空，窗口 = 动画长度；窗口结束 6 帧后落地（R-A3）；
   *  - jump 且 air≠1：普通跳跃不腾空、不能下落，动画结束即落地（R-A4）；
   *  - 帧表真实暴露 to_low/high_plunge 的（非跳跃）动作：下落窗口 [最早可下落帧, 动作结束]，
   *    落地时间 = 动作持续时长（R-A2）。R-A2 扩展：判据只看帧表真暴露（f<al 且 f<to_delay），
   *    **不看 air 字段** —— air=0 的万叶 E 等也能开窗；假阳性（to_plunge==to_delay==al）由判据排除。
   *  - 显式暂缓：闲云 skill（云化增强跳跃）暂不进入下落窗口（用户口径，留后续专项）。
   */
  _applyAirWindows(c, rec) {
    if (!c || !rec) return;
    const start = rec.startFrame;
    const end = start + rec.al;
    const isJump = rec.a === 'jump';
    // v0.25 / Q102：伊法 NS 中 E hold=1 的 skillPlunge 合成变体（rec.v.pl=1）也是下落攻击：按落点帧 la 落地。
    const isPlunge = rec.a === 'low_plunge' || rec.a === 'high_plunge' || !!(rec.v && rec.v.pl);
    const exposed = this._exposedPlungeStart(rec.f, rec.al);
    if (isPlunge) {
      const hasExplicitLa = !!(rec.v && Number(rec.v.la) > 0);
      const landAt = hasExplicitLa ? (Number(rec.v.la) | 0) : rec.al;
      // v0.28：最大档/直起重击的 start 是锚点（按下帧），动作实际在 entry/阈值帧才成立 → 落点不得早于当前帧
      //（伊法 NS 中 hold E：start=100、la=39、entry=39 → 落点 139 = 当前帧；若 la < entry 也 clamp 到当前帧立即落地）。
      const landFrame = Math.max(start + landAt, this._frame);
      // v0.35 / C：真实 low/high_plunge 的“落地后摇”在最小可执行 cancel 帧恢复识别（默认旧 al；无有效 cancel → al）。
      // 只排识别层事件；_setAirState/grounded/fallUntil/Airborne land/NS 解除完全保持旧时点与旧行为。
      const isRealPlunge = rec.a === 'low_plunge' || rec.a === 'high_plunge';
      c.plungeRecogGround = false;
      c.plungeRecogFrame = 0;
      c.plungeRecogActionId = 0;
      c.plungeRecogToken = (c.plungeRecogToken | 0) + 1;
      this._setAirState(c, {
        grounded: false, kind: 'plunge', glide: false,
        fallFrom: start, fallUntil: landFrame, landFrame,
        event: 'plunge', reason: 'plunge-landing-by-duration',
      });
      if (isRealPlunge && !hasExplicitLa) {
        const minCancel = this._minPlungeCancelFrame(rec.f, rec.al);
        if (minCancel !== null && minCancel < rec.al) {
          const recogFrame = start + minCancel;
          const target = Math.max(recogFrame, this._frame);
          const tk = (c.plungeRecogToken | 0) + 1;
          c.plungeRecogToken = tk;
          const aid = Number(rec.actionId) | 0;
          c.plungeRecogActionId = aid;
          this._schedule(target, 'plungeRecogLand', { charKey: c.key, actionId: aid, token: tk, recogFrame, minCancel });
        }
      }
      return;
    }
    // v0.25 / Q102：NS 结束后的下落阶段（持续腾空但 NS 已结束）由 NS 结束钩子维护窗口 [NS_end, NS_end+26] 与落地帧；
    // 本动作帧表里的 to_low_plunge（如 E 重按的 2/6 帧）不覆盖已开的窗口与落地（避免把落地从 +37/+42 拖到 al+6）。
    if (c.persistentAir && !this._switchForbiddenStatusKey(c)) return;
    if (isJump && rec.xianyunEnhancedJump === true) {
      // v0.37 / 闲云 Q「暮集竹星」团队仙力助推：这是独立的 AirborneXianyun 类，不是普通跳 R-A4。
      // rec.al 已在起手前改为60；早段只到 lowAt（武器类 4/5），highAt（8/9）起两者可达且 high 优先。
      // 落点 = 增强 Jump 的60帧末；buff 起手时已验真，之后窗口中即便自然到期，本次已选中的增强跳仍按 gcsim 已设的
      // AirborneXianyun 完成落地（不在中途撤销窗口；层数耗尽/自然到期只影响下一次 Jump）。
      const prof = rec.xianyunJumpProfile || this._xianyunJumpProfile(c);
      const lowAt = start + prof.low, highAt = start + prof.high, until = start + TL_XIANYUN_JUMP_LENGTH;
      c.xianyunAssistJump = { actionId: rec.actionId, start, lowAt, highAt, until };
      this._setAirState(c, {
        grounded: false, kind: TL_XIANYUN_JUMP_KIND, glide: false,
        fallFrom: lowAt, fallUntil: until, landFrame: until,
        event: 'xianyunJump', reason: 'xianyun-adeptal-assistance',
      });
      return;
    }
    if (rec.air === 1) {
      // SetAirborne 类：X 后 30 帧 / 窗口（动画）结束 6 帧后落地（R-A3）
      this._setAirState(c, {
        grounded: false, kind: 'set', glide: false,
        fallFrom: start, fallUntil: end, grace: TL_AIR_LAND_GRACE_FRAMES,
        event: 'set', reason: 'set-airborne',
      });
      return;
    }
    // R-A4：普通跳跃（数据 air≠1）动画结束即落地，不进入下落窗口。
    // 注意 fixture 的 jump 帧表可能 f4/f12 同时很小而被真暴露判据误判，这里必须无条件排除。
    if (isJump) return;
    // 显式暂缓（用户要求）：闲云 E（云化增强跳跃）暂不做帧表下落窗口，避免 E 后凭空下落。
    if (rec.a === 'skill' && c.name === '闲云') return;
    if (exposed !== null) {
      // R-A2：帧表真实暴露下落 cancel 的动作 → 下落窗口到动作结束（落地 = 动作持续时长）。
      // class (a) 保持原 grounded 语义（gcsim 里仍是 Grounded，**不强制离地**，否则 X 会走 SetAirborne 的 30 帧分支）。
      const fallFrom = start + exposed;
      this._setAirState(c, {
        grounded: c.grounded, kind: c.grounded ? 'none' : c.airborneKind, glide: !!c.glide,
        fallFrom, fallUntil: end, landFrame: c.grounded ? end : undefined,
        grace: c.grounded ? 0 : TL_AIR_LAND_GRACE_FRAMES,
        event: 'window', reason: 'frame-table-plunge-window',
      });
      // R-A2 扩展：记下本窗口归属，动作提前结束（取消/换人/受击/死亡）时按此清理（见 _endAction）
      rec.plungeWindow = { from: fallFrom, until: end };
    }
  }

  /** X（BGI Drop）意图：R-A3 落地 / R-A5 滑翔中 ÷5 */
  _applyDropIntent(c) {
    if (!c) return false;
    // v0.25 / Q102：持续腾空（夜魂加持中）按 X → 立即结束夜魂 + 立即开启 26f 下落窗口（不再走旧“X 后 30 帧落地”）。
    // 窗口/落地由 NS 结束钩子 _onPersistentNsEnd 统一开（Airborne{kind:'drop', reason:'drop-ns-end'}）。
    const nsKey = this._switchForbiddenStatusKey(c);
    if (nsKey) {
      // 已在下落攻击中（伊法 NS 中 hold E 的 skillPlunge）：落地由动作落点帧负责并结束 NS，X 不改落点/不提前结束 NS。
      const cur0 = c.action;
      if (cur0 && !cur0.done && (cur0.a === 'low_plunge' || cur0.a === 'high_plunge' || (cur0.v && cur0.v.pl))) return false;
      // v0.28：待定长按（E 按下后尚未到 entry）若其最大档会选中会下落攻击的变体（伊法 NS 中 hold E 的 skillPlunge，v.pl=1）→
      //   entry 前按 X 也不 drop（动作尚未落地但已确定将以下落攻击结束夜魂）；否则 115 帧误 drop 后 139 帧因 NS 已删
      //   退回进入型 hold=1 变体，出现“下落中重进 NS”。生效判定仍由 139 帧动作落点/_onAirLand 完成。
      const hp = this._hold;
      if (hp && hp.charKey === c.key && !hp.auto && !c.action && (hp.mode === 'skill' || hp.mode === 'aim')) {
        for (const st of (hp.stages || [])) {
          if (!st || st.base || !((st.holdTier | 0) > 0)) continue;
          const v = this._pickVariant(c, {
            action: st.action || 'skill', p: st.p || '', holdTier: st.holdTier | 0, ni: 0,
          });
          if (v && (v.pl || v.a === 'low_plunge' || v.a === 'high_plunge')) return false;
        }
      }
      this._removeStatusNow(c, nsKey, 'drop'); return true;
    }
    if (c.persistentAir) return false;   // 已处于 NS 结束后的下落阶段：窗口/落地已排期，X 不重复开窗、不改落地
    const inWindow = this._fallActive(c);
    if (!inWindow && c.grounded) return false;       // 地面且无下落窗口：Drop 对动作轴无影响
    if (c.glide) {
      // R-A5：按 X → 剩余窗口 ÷5，窗口结束后 6 帧落地
      const remaining = Math.max(0, c.fallUntil - this._frame);
      const windowEnd = this._frame + Math.ceil(remaining / TL_GLIDE_DROP_DIV);
      this._setAirState(c, {
        grounded: false, kind: 'set', glide: false,
        fallFrom: this._frame, fallUntil: windowEnd,
        landFrame: windowEnd + TL_AIR_LAND_GRACE_FRAMES,
        event: 'glideEnd', reason: 'drop',
      });
      return true;
    }
    if (!c.grounded) {
      // R-A3：SetAirborne 类按 X 后 30 帧落地
      this._setAirState(c, {
        grounded: false, kind: c.airborneKind === 'none' ? 'set' : c.airborneKind, glide: false,
        fallFrom: this._frame, fallUntil: this._frame,
        landFrame: this._frame + TL_AIR_DROP_LAND_FRAMES,
        event: 'drop', reason: 'drop-land-30f',
      });
      return true;
    }
    // 地面上的“帧表下落窗口”（class a）：X 放弃下落窗口，窗口结束 6 帧后落地（R-A5 的 6 帧口径近似）
    this._setAirState(c, {
      grounded: true, kind: 'none', glide: false,
      fallFrom: this._frame, fallUntil: this._frame,
      landFrame: this._frame + TL_AIR_LAND_GRACE_FRAMES,
      event: 'drop', reason: 'drop-ground-window',
    });
    return true;
  }

  /** R-A5：可下落窗口内按跳跃 → 滑翔（剩余窗口 ×5，窗口结束后 30 帧落地） */
  _startGlide(c) {
    if (!c || c.deadFrame !== null) return false;
    if (!this._fallActive(c)) return false;
    if (c.glide) return false;
    const remaining = Math.max(0, c.fallUntil - this._frame);
    const windowEnd = this._frame + remaining * TL_GLIDE_WINDOW_MULT;
    this._setAirState(c, {
      grounded: false, kind: 'glide', glide: true,
      fallFrom: this._frame, fallUntil: windowEnd,
      landFrame: windowEnd + TL_GLIDE_LAND_GRACE_FRAMES,
      event: 'glide', reason: 'jump-in-window',
    });
    return true;
  }

  /* ================= v0.27 / P2（R-O5 修订）：E CD / Q 就绪的“识别可用性”门控 =================
   * 用户 2026-12-15 口径：
   *  - 下落攻击中（low/high_plunge 或伊法 NS hold E 的 skillPlunge 的空中段）：E CD 与 Q 图标都不可识别；
   *  - 持续腾空（NS 加持中 / NS 结束后的下落阶段）不再整体阻断：
   *      · NS 加持中（switchForbidden 状态激活且非下落攻击）：E（退场/重按型特殊 E）与 Q（NS 中可释放的 Q）可识别；
   *      · NS 结束后的下落阶段：E 仍识别“持续腾空用 E（特殊 E / 退场 E）”的屏显 CD（恰斯卡/伊法 E 重按后 0.2s 检测窗口
   *        就落在这一阶段，且源 exitNightsoul 的 SetCD 正显示在普通 E 图标上）；Q 在该阶段不可释放 → 不可识别；
   *  - 其它腾空（SetAirborne / 滑翔 / 帧表窗口离地）：不可识别；
   *  - 帧表仅暴露下落窗口但角色仍 grounded（class a，如万叶/流浪者 E）：不算腾空 → 可识别（旧 R-O5 同口径）；
   *  - 地面：可识别；特殊 E 态下 E 屏显只读特殊 E 的 CD（见 eCdOnScreenSec / _eSpecialEStateOf），特殊 Q 保持既有语义。
   * 历史口径（R-O1）：状态迁移时登记两张历史表，查询按 atMs 所在帧判定，不读调用时的世界当前状态：
   *   c.recogAirHist = [{frame, cls}]             cls ∈ ground / plunge / fall / persistent-ns / persistent-fall
   *   c.eSpecialHist = [{frame, on, kind, cdFrames}]  E 图标是否处于“普通 E 变特殊 E”态（NS / 兹白模式 / E 重按行）
   * 不可识别时：eCdOnScreenSec 返回 0（SCHED 按 OCR 读不到处理：记录不变或走 BGI 兜底表，不伪造记录）；
   * qReadyDetail 返回 { ok:false, reasons:['unrecognizable'], detail.recogGate:cls }（Q 图标不可识别）。
   * 实现注意：`_syncRecogHist` 是幂等的（只有分类变化才追加一行），调用点 = 腾空状态迁移 + 状态表增删 + 死亡清空。
   */
  _airRecogClass(c) {
    if (!c) return 'ground';
    if (c.airborneKind === 'plunge') {
      // v0.35 / C：真实 low/high_plunge 过了最小 cancel 帧即视为“落地后摇”恢复识别（仅识别层；
      // 实际 grounded/fallUntil/landFrame/NS 仍按旧 al/la，直到旧 _onAirLand）。
      const ra = c.action;
      if (c.plungeRecogGround && ra && !ra.done && (Number(ra.actionId) | 0) === (c.plungeRecogActionId | 0)) return 'ground';
      return 'plunge';
    }
    const nsKey = this._switchForbiddenStatusKey(c);
    if (c.persistentAir || nsKey) return nsKey ? 'persistent-ns' : 'persistent-fall';
    if (!c.grounded || c.glide) return 'fall';
    return 'ground';
  }

  /** 当前 E 图标是否处于“普通 E 变特殊 E”态（NS 重按/退场 E；菲米尼 Pers；杜林窗口；奥黛塔重按窗口；兹白模式）。 */
  _eSpecialEStateOf(c) {
    if (!c) return null;
    const nsKey = this._switchForbiddenStatusKey(c);
    if (nsKey) return { kind: 'ns', statusKey: nsKey, cdFrames: 0 };
    const zr = tlCoreSpecialResourceRule(c);
    if (zr && zr.kind === 'zibai' && this._statusActive(c, zr.modeStatusKey)) {
      return { kind: 'zibai', statusKey: String(zr.modeStatusKey), cdFrames: 0 };
    }
    const names = [String(c.key || ''), String(c.name || '')];
    for (const row of tlCoreERecastRows()) {
      if (!row || typeof row !== 'object') continue;
      const chars = Array.isArray(row.chars) ? row.chars : (row.char ? [row.char] : []);
      if (chars.length && !chars.some((x) => names.indexOf(String(x)) >= 0)) continue;
      const need = Array.isArray(row.statuses) ? row.statuses : (row.status ? [row.status] : []);
      if (!need.length || !need.every((k) => this._statusActive(c, k))) continue;
      // v0.28 / C2：maxCasts 行重按次数用尽（count >= maxCasts-1）→ 重按不可用，E 图标回普通态（如迪希雅领域重按用后）
      const mmax = Number(row.maxCasts) | 0;
      if (mmax > 0 && ((c.eRecastCastCount | 0) >= (mmax - 1))) continue;
      return { kind: 'recast', statusKey: '', cdFrames: Number(row.specialCdFrames) > 0 ? (Number(row.specialCdFrames) | 0) : 0 };
    }
    return null;
  }

  /** 登记识别历史（幂等）；调用于腾空状态迁移 / 状态表增删 / 死亡清空之后。 */
  _syncRecogHist(c) {
    if (!c) return;
    if (!Array.isArray(c.recogAirHist)) c.recogAirHist = [{ frame: 0, cls: 'ground' }];
    const cls = this._airRecogClass(c);
    const ah = c.recogAirHist;
    if (ah[ah.length - 1].cls !== cls) ah.push({ frame: this._frame, cls });
    if (!Array.isArray(c.eSpecialHist)) c.eSpecialHist = [{ frame: 0, on: false, kind: '', cdFrames: 0 }];
    const eh = c.eSpecialHist;
    const last = eh[eh.length - 1];
    const sp = this._eSpecialEStateOf(c);
    const on = !!sp;
    const kind = sp ? sp.kind : '';
    if (last.on !== on || last.kind !== kind) {
      eh.push({ frame: this._frame, on, kind, cdFrames: sp ? (sp.cdFrames | 0) : 0 });
    }
  }

  _recogAirClassAt(c, frame) {
    const hist = (c && Array.isArray(c.recogAirHist)) ? c.recogAirHist : null;
    if (!hist || !hist.length) return c ? this._airRecogClass(c) : 'dead';
    let cls = hist[0].cls;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i].frame <= frame) cls = hist[i].cls; else break;
    }
    return cls;
  }

  _eSpecialOnAt(c, frame) {
    const hist = (c && Array.isArray(c.eSpecialHist)) ? c.eSpecialHist : null;
    if (!hist || !hist.length) return !!this._eSpecialEStateOf(c);
    let on = !!hist[0].on;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i].frame <= frame) on = !!hist[i].on; else break;
    }
    return on;
  }

  /**
   * v0.27 / P2（R-O5 修订）：某角色在 atMs（缺省 = 当前帧）的 E CD / Q 就绪识别可用性（纯查询、不改世界）。
   * 返回 { state, eCd:{ok, reason}, qReady:{ok, reason} }：
   *   state ∈ ground / plunge / fall / persistent-ns / persistent-fall（无角色时 dead）；
   *   reason ∈ '' | 'plunge'（下落攻击中）| 'airborne'（普通腾空/滑翔）| 'unrecognizable'（Q 图标不可识别）。
   * SCHED / 测试按此决定“读不读屏显/图标”；eCdOnScreenSec / qReadyDetail 内部已按同一门控收口。
   */
  recogGate(key, atMs) {
    const c = this._charOf(key);
    const frame = (atMs !== undefined && atMs !== null && isFinite(Number(atMs)))
      ? tlCoreFrameOf(Number(atMs)) : this._frame;
    if (!c || c.deadFrame !== null) {
      return { state: 'dead', eCd: { ok: false, reason: 'dead' }, qReady: { ok: false, reason: 'dead' } };
    }
    const state = this._recogAirClassAt(c, frame);
    const gate = { state, eCd: { ok: true, reason: '' }, qReady: { ok: true, reason: '' } };
    if (state === 'plunge') {
      gate.eCd = { ok: false, reason: 'plunge' };
      gate.qReady = { ok: false, reason: 'unrecognizable' };
    } else if (state === 'fall') {
      gate.eCd = { ok: false, reason: 'airborne' };
      gate.qReady = { ok: false, reason: 'unrecognizable' };
    } else if (state === 'persistent-fall') {
      gate.qReady = { ok: false, reason: 'unrecognizable' };
    }
    return gate;
  }

  /* ================= 内部：v0.25 / Q102 持续腾空（夜魂加持 → 下落） ================= */

  /**
   * 当前激活的“禁止换人”状态键（`TL_STATUS_RULE_DATA` 里 `switchForbidden: true` 的规则；
   * 当前数据只有恰斯卡/伊法夜魂加持）。通用机制：状态/规则驱动，不写死角色名；无此规则时返回 ''（旧行为逐帧不变）。
   * 源码：chasca.go:108-115 / ifa.go:85-88 的 `ActionReady(Swap)` 在夜魂值>0 时失败；exitNightsoul 置 SwapCD=37，
   * 故“持续腾空”覆盖 NS 结束后的下落阶段直到落地（对齐 `skillCancelFrames[Swap]` 的 37/42 帧）。
   */
  _switchForbiddenStatusKey(c) {
    if (!c || !c.statuses || typeof c.statuses.keys !== 'function') return '';
    for (const key of c.statuses.keys()) {
      if (!this._statusActive(c, key)) continue;
      const r = tlCoreStatusRule(c.key, c.name, key);
      if (r && r.switchForbidden) return key;
    }
    return '';
  }

  /** 规则表里该角色是否有任何 switchForbidden 状态（Q102 目标角色：恰斯卡/伊法）；其它角色（如流浪者）保持旧行为静默。 */
  _hasSwitchForbiddenRule(c) {
    if (!c) return false;
    const rules = (typeof TL_STATUS_RULE_DATA !== 'undefined' && Array.isArray(TL_STATUS_RULE_DATA)) ? TL_STATUS_RULE_DATA : null;
    if (!rules) return false;
    for (const r of rules) {
      if (!r || !r.byChar) continue;
      for (const k of Object.keys(r.byChar)) {
        const x = r.byChar[k];
        if (x && x.switchForbidden && (k === c.key || k === c.name)) return true;
      }
    }
    return false;
  }

  /** 是否处于持续腾空（NS 加持中，或 NS 结束后尚未落地的下落阶段）→ 换人输入必须被拒绝。 */
  _persistentAirActive(c) {
    return !!(c && (c.persistentAir || this._switchForbiddenStatusKey(c)));
  }

  /** 角色自己的 `*-plunge-available` 状态键（数据键名 = `<gk>-plunge-available`；无则 ''）。 */
  _plungeAvailableKeyOf(c) {
    if (!c || !c.def) return '';
    const gk = String(c.def.gk || '');
    if (!gk) return '';
    const cands = [gk + '-plunge-available', gk + '::plunge-available'];
    const keys = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS)) ? TL_STATUS_KEYS : [];
    for (const k of cands) if (keys.indexOf(k) >= 0) return k;
    const meta = (typeof TL_STATUSES !== 'undefined' && TL_STATUSES) ? TL_STATUSES : null;
    for (const k of cands) if (meta && meta[k]) return k;
    return '';
  }

  _isPlungeAvailableKey(c, statusKey) {
    const k = String(statusKey || '');
    if (!/-plunge-available$/.test(k)) return false;
    const own = this._plungeAvailableKeyOf(c);
    return !!own && own === k;
  }

  /** 下落窗口时长：优先数据 `TL_STATUSES[key].dur`（26），否则兜底 26（源码 exitNightsoul AddStatus(...,26)）。 */
  _plungeWindowFrames(c, key) {
    const k = key || this._plungeAvailableKeyOf(c);
    const meta = (k && this._statusMeta) ? this._statusMeta[k] : null;
    const d = meta ? Number(meta.dur) : 0;
    return (d > 0 ? d : TL_AIR_NS_PLUNGE_FRAMES_FALLBACK) | 0;
  }

  /**
   * NS 结束后下落总帧数：取退出/重按型 E 变体的 `f[to_swap]`（恰斯卡 37 / 伊法 42，
   * 对齐 gcsim `skillCancelFrames[Swap]` 与 exitNightsoul 的 `SwapCD=37`）→ 落地前一直禁止换人。
   */
  _nsFallFrames(c, reason) {
    // v0.37 / 流浪者：skillEndRoutine 固定返回26f下落delay并施加26f plunge-available；不套恰斯卡/伊法37/42。
    if (c && (String(c.name || '') === '流浪者' || String(c.key || '') === '流浪者')) return 26;
    // 自然耗尽（reason='resource'）：源码 exitNightsoul 只设 SwapCD=37（恰斯卡/伊法均 37）；E 的 to_swap=631（589+42）
    // 是 E 动作自身的换人帧，不是自然耗尽后落地帧；取 max(to_swap, NS_end+SwapCD) 约为 NS_end+37。
    // 42 只适用于 E 取消 / X（skillCancelFrames[Swap]=42、退出型 E 变体 f[to_swap]=42）。
    if (reason === 'resource') return TL_AIR_NS_FALL_FRAMES_FALLBACK;
    if (c && Array.isArray(c.variants)) {
      for (const v of c.variants) {
        if (!v || v.a !== 'skill') continue;
        if (String(v.p || '') !== '') continue;
        if (tlCoreVariantAppliesNs(v)) continue;
        if (!Array.isArray(v.f)) continue;
        const t = Number(v.f[9]);                       // 9 = to_swap
        if (isFinite(t) && t > 0 && t < (Number(v.al) || 0) && t <= 120) return t | 0;
      }
    }
    return TL_AIR_NS_FALL_FRAMES_FALLBACK;
  }

  /** 进入持续腾空：NS（switchForbidden 状态）施加/刷新时调用（_onEffectAdd 钩子）。 */
  _enterPersistentAir(c, statusKey) {
    if (!c || c.deadFrame !== null) return;
    const wasPersistent = !!c.persistentAir;
    c.persistentAir = true;
    c.persistentAirKey = String(statusKey || '');
    // 已在持续腾空中（NS 重复施加/刷新）且没有在下落窗口里：不重复发事件、不重置腾空起点
    if (wasPersistent && c.grounded === false && c.airborneKind === 'persistent' && !(c.fallUntil > 0)) return;
    this._setAirState(c, {
      grounded: false, kind: 'persistent', glide: false,
      fallFrom: this._frame, fallUntil: 0, landFrame: 0,
      event: 'persistent', reason: 'switchForbidden-status',
    });
  }

  /**
   * switchForbidden 状态（NS）结束：进入“NS 结束后的下落阶段”（persistentAir 保持到落地），并开 plunge-available 窗口。
   *  - 自然耗尽 / E 重按 / X：窗口 [now, now+26]，无 plunge 时 landFrame = now + 37/42（恰/伊）；
   *  - landing（下落攻击落地结束 NS）：不重开窗口，清 persistentAir（由 _onAirLand 回地面）；
   *  - switch/death（兜底）：清 persistentAir、不开窗。
   */
  _onPersistentNsEnd(c, statusKey, reason) {
    if (!c || !statusKey) return;
    const r = tlCoreStatusRule(c.key, c.name, statusKey);
    if (!r || !r.switchForbidden) return;
    if (this._switchForbiddenStatusKey(c)) return;          // 仍有其它持续腾空状态：继续腾空
    // 作废旧 NS 动作排下的滞后事件（+600/598 的 plunge-available 与旧 E CD），避免提前结束后再开窗/重置 CD
    this._dropStaleNsFallEvents(c, reason);
    c.lastNsEndFrame = this._frame;
    if (reason === 'landing' || reason === 'switch' || reason === 'death') {
      c.persistentAir = false;
      c.persistentAirKey = '';
      this._syncRecogHist(c);                 // v0.27 / P2：持续腾空被强制结束 → 识别可用性历史
      return;
    }
    c.persistentAir = true;
    c.persistentAirKey = String(statusKey || '');
    this._openNsFallWindow(c, reason);
    this._syncRecogHist(c);                   // v0.27 / P2：NS 结束进入下落阶段（persistent-fall）
  }

  /**
   * 打开 NS 结束后的下落窗口：状态 `*-plunge-available`（dur=26）+ 腾空窗口 [from, from+26] + 落地帧 from+37/42。
   * 不 plunge 时由 airLand 落地；窗口内 low_plunge 会由 _applyAirWindows 改写成“落地=动作结束”。
   */
  _openNsFallWindow(c, reason, opts) {
    if (!c) return false;
    const o = opts || {};
    const key = o.key || this._plungeAvailableKeyOf(c);
    const dur = o.dur > 0 ? (o.dur | 0) : this._plungeWindowFrames(c, key);
    const fall = o.fallFrames > 0 ? (o.fallFrames | 0) : this._nsFallFrames(c, reason);
    const from = this._frame;
    // 1) 状态：数据 ef 已先施加（自然耗尽：plunge-available 与 NS 结束同帧）→ 沿用；否则引擎按源码窗口施加等价状态。
    if (o.applyStatus !== false && key && !this._statusActive(c, key)) {
      this._applyPlungeAvailableStatus(c, key, dur, reason);
    }
    // 2) 下落窗口 + 落地：持续腾空保持到落地；窗口 [from, from+dur]；未 plunge 时 landFrame = from + fall。
    const drop = reason === 'drop';
    this._setAirState(c, {
      grounded: false, kind: 'persistent', glide: false,
      fallFrom: from, fallUntil: from + dur, landFrame: from + fall,
      event: drop ? 'drop' : 'window',
      reason: drop ? 'drop-ns-end' : (reason === 'recast' ? 'ns-recast' : 'plunge-available'),
    });
    return true;
  }

  /**
   * 引擎按源码窗口施加 `*-plunge-available` 状态（等价于数据 ef；offAxis=true 不画增益轴）。
   * 用于 E 重按 / X / 提前结束 NS 时数据里没有对应 +0 帧 ef 的情形。
   */
  _applyPlungeAvailableStatus(c, key, dur, reason) {
    if (!c || !key) return null;
    if (!(dur > 0)) return null;
    const meta = this._statusMeta[key] || null;
    const kind = (meta && meta.kind) || 'status';
    const token = ++this._statusToken;
    const existed = c.statuses.get(key) || null;
    const active = !!existed && (existed.endFrame === null || existed.endFrame > this._frame);
    const entry = {
      key, kind, op: active ? 'refreshed' : 'added', src: 'rule', offAxis: true,
      startFrame: this._frame, endFrame: this._frame + dur,
      durationFrames: dur, infinite: false, token, stacks: active ? ((existed.stacks | 0) + 1) : 1, rule: true,
    };
    c.statuses.set(key, entry);
    this.rec.emit('StatusAdd', this._ms, {
      char: c.key, key, kind, frame: this._frame, tMs: this._ms,
      durationFrames: dur, infinite: false, operation: entry.op, offAxis: true, rule: true,
      nsWindow: true, reason: String(reason || ''),
    });
    this._schedule(this._frame + dur, 'effectRemove', { charKey: c.key, statusKey: key, token });
    this._syncRecogHist(c);                   // v0.27 / P2：状态表增删 → 识别可用性历史
    return entry;
  }

  /** 数据 ef 施加 `*-plunge-available`（或刷新）后的落点（_onEffectAdd 钩子）。 */
  _onPlungeAvailableAdded(c, statusKey) {
    if (!c || !this._isPlungeAvailableKey(c, statusKey)) return;
    // 自然耗尽：源码 exitNightsoul 在 NS 结束时 AddStatus(plungeAvailableKey,26)；数据 ef 与 NS 结束同帧先到 →
    // 这里按“夜魂值耗尽”结束 NS（reason='resource'，清点），随后 NS 结束钩子沿用已施加的状态开窗（窗口从当前帧起）。
    const nsKey = this._switchForbiddenStatusKey(c);
    if (nsKey) { this._removeStatusNow(c, nsKey, 'resource'); return; }
    if (c.persistentAir) {
      // NS 结束后下落阶段内的同类状态（数据 ef）：已由 NS 结束钩子开过窗则跳过；否则按状态 dur 重排窗口。
      if (c.lastNsEndFrame >= 0 && this._frame <= c.lastNsEndFrame + 1 && c.fallFrom === c.lastNsEndFrame) return;
      const entry = c.statuses.get(statusKey);
      const dur = Number(entry && entry.durationFrames) || this._plungeWindowFrames(c, statusKey);
      this._openNsFallWindow(c, 'plunge-available', { key: statusKey, dur, applyStatus: false });
      return;
    }
    // 非腾空/地面（如恰斯卡地面 Q 的 +102 行）：源码只登记状态；无腾空不开放下落窗口（保持旧行为，记一次诊断）。
    // 仅对 Q102 目标角色（规则含 switchForbidden）记诊断；其它角色（流浪者等）保持旧行为完全静默。
    if (!this._hasSwitchForbiddenRule(c)) return;
    this._noteOnce(`plunge-avail-ground|${c.key}|${statusKey}`, 'info',
      `${c.name} 在非腾空状态获得「${statusKey}」（数据 ef）：仅登记状态，不开放下落窗口（低空下落只在 NS 结束后的下落阶段可达）`);
  }

  /** Q102 状态施加钩子（_onEffectAdd 在 NS 钩子之后调用）：NS → 持续腾空；plunge-available → 下落窗口/结束 NS。 */
  _rulePersistentAirOnStatusAdded(c, statusKey) {
    if (!c || !statusKey) return;
    const r = tlCoreStatusRule(c.key, c.name, statusKey);
    if (r && r.switchForbidden) { this._enterPersistentAir(c, statusKey); return; }
    if (this._isPlungeAvailableKey(c, statusKey)) this._onPlungeAvailableAdded(c, statusKey);
  }

  /**
   * 数据 ef 里的 `*-plunge-available` 是否已被“NS 结束帧引擎补窗”覆盖（同一窗口的重复登记）→ 跳过。
   * 仅当：持续腾空 + NS 已结束 + 该 ef 落在 NS 结束的下一帧 + 窗口正是 NS 结束帧开的 + 状态已激活。
   * 自然耗尽时 NS 仍激活 → 不跳过（由它触发 NS 结束）；地面 Q 的 plunge-available 不满足 persistentAir → 不跳过。
   */
  _isRedundantEnginePlungeEffect(c, statusKey) {
    if (!c || !this._isPlungeAvailableKey(c, statusKey)) return false;
    if (!c.persistentAir) return false;
    if (this._switchForbiddenStatusKey(c)) return false;
    if (c.lastNsEndFrame < 0 || this._frame > c.lastNsEndFrame + 1) return false;
    if (c.fallFrom !== c.lastNsEndFrame) return false;
    return this._statusActive(c, statusKey);
  }

  /**
   * NS 结束时清理旧 NS 动作（进入型 E）排下的滞后世界级事件：
   *  - 尚未触发的 `*-plunge-available` effectAdd 作废（数据里的 +598/+600 行只在自然耗尽时有效）；
   *  - 旧 E 的 CD：E 重按 / skillPlunge 有新 E CD 时作废旧 CD；X / 冲刺提前结束时把旧 CD 提前到实际 NS 结束帧
   *    （对齐源码 exitNightsoul 的 SetCD 落点：恰斯卡 390、伊法 450）。
   */
  _dropStaleNsFallEvents(c, reason) {
    if (!c) return;
    if (!(reason === 'recast' || reason === 'landing' || reason === 'drop' || reason === 'resource' || reason === 'expire')) return;
    let touched = false;
    const cur = c.action;
    const newSkillCd = !!(cur && cur.a === 'skill' && cur.v && Array.isArray(cur.v.cd) && cur.v.cd.length);
    for (const ev of this._sched) {
      if (!ev || ev.done || ev.dead) continue;
      const rec = ev.data && ev.data.rec;
      if (!rec || rec.charKey !== c.key) continue;
      if (ev.frame <= this._frame) continue;
      if (rec.a !== 'skill' || !tlCoreVariantAppliesNs(rec.v)) continue;
      if (ev.kind === 'effectAdd') {
        const ef = (rec.v.ef || [])[ev.data.efIdx];
        const sk = Array.isArray(ef) ? this._statusKeyOf(ef) : '';
        if (this._isPlungeAvailableKey(c, sk)) { ev.dead = true; touched = true; }
        continue;
      }
      if (ev.kind === 'cooldown') {
        if (newSkillCd && cur !== rec) {
          ev.dead = true; touched = true;
          // 旧 E 的屏显预测区间/待同步值一并清掉（新动作起手会登记自己的）
          if (c.eCdPending && c.eCdPending.actionId === rec.actionId) c.eCdPending = null;
          if (Array.isArray(c.eCdScreen)) c.eCdScreen = c.eCdScreen.filter((it) => !(it && it.actionId === rec.actionId));
          continue;
        }
        if (reason === 'drop' || reason === 'resource' || reason === 'expire') {
          const cd = (rec.v.cd || [])[ev.data.cdIdx];
          let frames = Array.isArray(cd) ? (Number(cd[2]) || 0) : 0;
          if (frames > 0 && this._anemoResonance && this._anemoResonance()) frames = Math.max(1, Math.round(frames * 0.95));
          ev.frame = this._frame;
          ev.tMs = tlCoreMsOf(ev.frame);
          if (frames > 0 && c.eCdPending && c.eCdPending.actionId === rec.actionId) {
            c.eCdPending.startFrame = this._frame;
            c.eCdPending.readyFrame = this._frame + frames;
          }
          if (Array.isArray(c.eCdScreen)) c.eCdScreen = c.eCdScreen.filter((it) => !(it && it.actionId === rec.actionId));
          touched = true;
        }
      }
    }
    if (touched) this._resortSched();
  }

  /**
   * 构造“技能帧表的下落攻击”合成变体（v0.25 / Q102；伊法 NS 中 E hold=1 的 skillPlunge）。
   * 源码 ifa/skill.go:105-173：Skill 在 NS 中且 p["hold"]==1 → skillPlunge：
   *   AnimationLength=69、CanQueueAfter=63-19=44、hitmark/落地=skillCancelPlungeHitmark=39、anemo 低空下落倍率、
   *   39 帧 exitNightsoul + DeleteStatus(plungeAvailableKey) + SwapCD=0；帧表 skillCancelPlungeFrames。
   * 数据提取里没有“先进入 NS 再长按 E”的探针（hold=1 的 al=631 是未进 NS 的进入型），故在引擎侧按源码登记；
   * 仅当 NS 激活且 intent.p==='hold=1' 时选中，不写进 TL_ACTIONS / TL_HOLD（不影响 hold 档位与数据校验）。
   */
  _makeSkillPlungeVariant(c, spec) {
    if (!c || !spec) return null;
    const abilNames = (typeof TL_ABILITIES !== 'undefined' && Array.isArray(TL_ABILITIES)) ? TL_ABILITIES : [];
    const elems = (typeof TL_ELEMENTS !== 'undefined' && Array.isArray(TL_ELEMENTS)) ? TL_ELEMENTS : [];
    let ai = abilNames.indexOf(String(spec.ability || 'Low Plunge Attack'));
    if (ai < 0) ai = 0;
    let ei = elems.indexOf(String(spec.element || 'anemo'));
    if (ei < 0) ei = 5;                                     // 元素编号 5=风（TL_ELEMENTS）
    const hit = Number(spec.hitFrame) || 39;
    const land = Number(spec.landAt) > 0 ? (Number(spec.landAt) | 0) : hit;
    const p = String(spec.p || 'hold=1');
    return {
      c: c.name, a: 'skill', p, st: 'plunge', ni: 0,
      al: Number(spec.al) || 69, cq: Number(spec.cq) || 44,
      f: Array.isArray(spec.f) ? spec.f.slice() : [hit, 49, 50, 49, 69, 69, 69, 44, 58, 55, 69, 69, 69, 69],
      hm: [[hit, hit, ai, ei]],
      ef: [], cd: Array.isArray(spec.cd) ? [spec.cd.slice()] : [[0, hit, 450]],
      en: [], pa: [], air: 0, sc: [], rf: null, hxd: null,
      // pl=1：技能帧表的下落攻击（_applyAirWindows 按 la 落地；落地时结束夜魂，见 _onAirLand）
      pl: 1, la: land,
    };
  }

  /* ================= 内部：持续冲刺（R-A9） ================= */

  /**
   * 八方向编号（R-N5 / Q43）：1 前 / 2 右前 / 3 右 / 4 右后 / 5 后 / 6 左后 / 7 左 / 8 左前；
   * 0 = 未知（没有按住任何方向键，或 W/S 与 A/D 分别同按互相抵消）。
   * 方向 = 「当前按下的方向键 + 已按住的方向键」组合（W/S、A/D 同按抵消，R-I4）。
   */
  _moveDirIndex() {
    const ns = (this._held.has('W') ? 1 : 0) - (this._held.has('S') ? 1 : 0);   // 前 +1 / 后 -1
    const ew = (this._held.has('D') ? 1 : 0) - (this._held.has('A') ? 1 : 0);   // 右 +1 / 左 -1
    if (ns > 0) return ew > 0 ? 2 : (ew < 0 ? 8 : 1);
    if (ns < 0) return ew > 0 ? 4 : (ew < 0 ? 6 : 5);
    if (ew > 0) return 3;
    if (ew < 0) return 7;
    return 0;
  }

  /** 有效移动键（W/S、A/D 同按互相抵消，R-I4；任一方向有效即算“按住移动键”） */
  _moveKeyHeld() {
    return this._moveDirIndex() !== 0;
  }

  _sprintKeyHeld() {
    return this._held.has('Shift') || this._held.has('RMB');
  }

  _sprintKeysHeld() {
    return this._moveKeyHeld() && this._sprintKeyHeld();
  }

  _beginSprint(c, reason) {
    if (!c || (c.sprint && c.sprint.active)) return false;
    this._staminaTo(this._frame);
    c.sprint.active = true;
    // v0.22 BUG 修复：持续冲刺是一种“实际动作”（不是普攻），开始即重置普攻连段计数器。
    c.normalCounter = 0;
    c.sprint.startFrame = this._frame;
    // R-N5/Q43：方向取“进入持续冲刺时按住的方向键组合”，八方向编号见 _moveDirIndex
    const dir = this._moveDirIndex();
    this.rec.emit('Sprint', this._ms, {
      char: c.key, kind: 'start', tMs: this._ms, frame: this._frame,
      stamina: c.stamina, reason: reason || 'hold', dir,
    });
    return true;
  }

  _endSprint(c, reason) {
    if (!c || !c.sprint || !c.sprint.active) return false;
    this._staminaTo(this._frame);
    c.sprint.active = false;
    this.rec.emit('Sprint', this._ms, {
      char: c.key, kind: 'end', tMs: this._ms, frame: this._frame,
      stamina: c.stamina, reason: reason || 'release',
    });
    return true;
  }

  /**
   * R-A9 进入判定（在 dash 动作开始时记录候选）：按住移动键 + 冲刺键，
   * 且不是“短时间内连续 2 次瞬时冲刺”；真正的进入发生在 dash 结束且键仍按住时（见 _endAction）。
   */
  _markSprintCandidate(c, rec) {
    if (!c || !rec || rec.a !== 'dash') return;
    const moveHeld = this._moveKeyHeld();
    const sprintHeld = this._sprintKeyHeld();
    const prev = (c.lastDashFrame === null || c.lastDashFrame === undefined)
      ? Infinity : (rec.startFrame - c.lastDashFrame);
    const chained = prev <= TL_SPRINT_CHAIN_FRAMES;   // 短时间连续 2 次瞬时冲刺 → 不进入持续冲刺
    c.lastDashFrame = rec.startFrame;
    c.pendingSprint = !!(moveHeld && sprintHeld && !chained);
    rec.dashChained = chained;
  }

  /* ================= 内部：动作生命周期 ================= */

  _normalCounterOf(c) { return c.normalCounter | 0; }

  /* ---------------- v0.35 六项缺帧：最小隔离状态（仅这些角色/条件；旧角色不分配） ----------------
   * 数据侧的 v035.cond 标记候选行；这里只保留选择器/动作起手所需的隐藏状态，不接管伤害/反应系统。
   * 限制：Furina 只记 arkhe；Freminet C0 无 burst stacks；Lauma deerReady/240f；Columbina Dew 最小账本；
   *       Varka sturm + 队伍可转化元素 + 两次 special charges。每个状态只在对应角色分支读写。 */
  _v035GapState(c) {
    if (!c._v035Gap) c._v035Gap = {
      furinaArkhe: 'ousia', furinaChargeStart: null,
      freminetStacks: 0, freminetPersSeen: false,
      laumaReady: true, laumaEntered: false, laumaSaw: false, laumaCooldownUntil: 0, laumaPendingUntil: 0,
      laumaBleedToken: 0,
      columbinaDew: 0, columbinaDewPendingAt: null, columbinaDewQAction: null,
      columbinaDewConsumeAt: null, columbinaDewChargeAction: null,
      varkaChargeReady: [],
      varkaAvail: 2,             // v0.37：真实可用 charge（首次转换前角色有2）；varkaChargeReady仅保留兼容旧诊断
      varkaQueue: [],            // 排队中的 special charge 就绪帧（按序，每发660）
      varkaFreeCAUntil: -1,      // C6：非免费特殊E / +39 给 freeCA 180f
      varkaFreeSkillUntil: -1,   // C6：非免费 Azure 给 freeSkill 180f
    };
    return c._v035Gap;
  }

  /* ================= v0.43-5 / 菈乌玛鹿形态逐帧体力（第二包-B） =================
   * 源码意图（lauma/charge.go:49,93-102,149-160；cons.go:69-80）：
   *   鹿形态状态在实际施加帧 S=chargeStart+49 同时开始 bleed；每帧在本帧扣费前检查
   *   Stam < 25/60*(C0 1.0 / C1+ 0.6)，不足即 endDeerState（删状态、240f 后才 ready）；
   *   否则 UseStam 后继续下一帧。C0 25/s、C1+ 15/s；C1 还令数据状态时长600→900f。
   * 重要上游备注：gcsim 取证版本 charge.go:100 仅调用返回闭包的工厂而未执行 `()`（闭包在159行
   * 才会自排下一帧），按Go字面实际不会启动 bleed。本引擎按任务指定的设计意图/源码注释与闭包实现，
   * 并在报告中标明该上游调用点缺漏，不把它伪装成“上游已实际执行”的观测事实。
   * 实现边界：仅接管菈乌玛鹿形态的体力段；沿用本引擎既有“动作扣体力后即回复25/s”的基线口径，
   * 在S前结算基线，S起逐帧扣，不回复；任何退出/换人/自然到期立即停扣。不接管其他角色/动作。
   */
  _ruleLaumaOnDeerStatusAdded(owner, statusKey, entry) {
    if (!this._v035GapIs(owner, '菈乌玛', 'lauma') || statusKey !== 'lauma-spirit-envoy') return;
    if (!entry || !(Number(entry.endFrame) > this._frame)) return;
    // 先把进入前到S的既有体力消耗/回复结清；标记生效前不会倒扣此前帧。
    this._staminaTo(this._frame);
    const s = this._v035GapState(owner);
    const old = owner._laumaBleed;
    const token = ((old && old.token) || s.laumaBleedToken || 0) + 1;
    s.laumaBleedToken = token;
    owner._laumaBleed = {
      active: true, token, startFrame: this._frame, endFrame: Number(entry.endFrame),
      rate: (Number(owner.cons) | 0) >= 1 ? (25 * 0.6 / 60) : (25 / 60),
      paidFrames: 0, lastPaidFrame: null, exhaustedFrame: null,
    };
    this._onLaumaDeerBleedTick(owner.key, token);
  }

  _ruleLaumaOnDeerStatusRemoved(c, statusKey) {
    if (!c || statusKey !== 'lauma-spirit-envoy') return;
    const b = c._laumaBleed;
    if (!b || !b.active) return;             // 耗尽分支已自行停账并写状态，不重复处理
    b.active = false;
    if (!this._v035GapIs(c, '菈乌玛', 'lauma')) return;
    // 自然到期/换人/规则等其他退出也走同一 endDeerState：立即停扣，并从退出帧重新起算240f。
    const s = this._v035GapState(c);
    s.laumaReady = false; s.laumaEntered = false; s.laumaSaw = false;
    s.laumaPendingUntil = 0; s.laumaCooldownUntil = this._frame + 240;
  }

  _onLaumaDeerBleedTick(charKey, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    const b = c._laumaBleed;
    if (!b || !b.active || b.token !== token) return;
    if (!this._statusActive(c, 'lauma-spirit-envoy')) { b.active = false; return; }
    this._staminaTo(this._frame);               // b.active=true 时 _staminaTo 只结清、不允许回复
    const cost = Number(b.rate);
    if (!(cost > 0)) return;
    if (c.stamina < cost) {
      // deerStateStaminaBleed:155-158先endDeerState，随后UseStam把余量钳到0；下一帧不再继续扣/排期。
      c.stamina = Math.max(0, c.stamina - cost);
      c.staminaFrame = this._frame;
      b.exhaustedFrame = this._frame;
      b.active = false;
      const s = this._v035GapState(c);
      s.laumaReady = false; s.laumaEntered = false; s.laumaSaw = false;
      s.laumaPendingUntil = 0; s.laumaCooldownUntil = this._frame + 240;
      this._removeStatusNow(c, 'lauma-spirit-envoy', 'lauma-stamina-exhausted');
      return;
    }
    c.stamina = Math.max(0, c.stamina - cost);
    c.staminaFrame = this._frame;
    b.paidFrames = (b.paidFrames | 0) + 1;
    b.lastPaidFrame = this._frame;
    // 源闭包每帧自排；只在状态仍有效区间 [S,endFrame) 内排，endFrame帧交由自然到期清除。
    if (this._frame + 1 < b.endFrame) this._schedule(this._frame + 1, 'laumaDeerBleed', { charKey: c.key, token });
  }

  _v035GapIs(c, editor, gk) {
    return !!c && (String(c.key || '') === gk || String(c.key || '') === editor
      || String(c.name || '') === editor || String(c.name || '') === gk || String(c.gk || '') === gk);
  }
  _v035GapFurinaArkhe(c) {
    if (!this._v035GapIs(c, '芙宁娜', 'furina')) return '';
    const s = this._v035GapState(c);
    if (s.furinaChargeStart !== null && s.furinaChargeStart !== undefined && this._frame >= (s.furinaChargeStart | 0) + 34) {
      s.furinaArkhe = s.furinaArkhe === 'pneuma' ? 'ousia' : 'pneuma';
      s.furinaChargeStart = null;
    }
    return s.furinaArkhe;
  }
  _v035GapFreminetStacks(c) {
    if (!this._v035GapIs(c, '菲米尼', 'freminet')) return 0;
    const s = this._v035GapState(c);
    if (!this._statusActive(c, 'freminet-pers-time')) {
      s.freminetStacks = 0; s.freminetPersSeen = false; return 0;
    }
    if (!s.freminetPersSeen) { s.freminetPersSeen = true; s.freminetStacks = 0; }
    return Math.max(0, Math.min(4, s.freminetStacks | 0));
  }
  _v035GapLaumaState(c) {
    if (!this._v035GapIs(c, '菈乌玛', 'lauma')) return { ready: true, active: false };
    const s = this._v035GapState(c);
    const active = this._statusActive(c, 'lauma-spirit-envoy');
    if (s.laumaEntered) {
      if (active) s.laumaSaw = true;
      else if (s.laumaSaw) {
        // 鹿形态自然结束：ready 不立即恢复，仍等 240f（endDeerState 口径）。
        s.laumaEntered = false; s.laumaSaw = false;
        s.laumaReady = false; s.laumaCooldownUntil = this._frame + 240;
      } else if (s.laumaPendingUntil && this._frame > s.laumaPendingUntil) {
        // 进入重击被取消/在状态施加前结束：释放这次未成功的 enter 标记，避免永久卡死。
        s.laumaEntered = false; s.laumaReady = true; s.laumaPendingUntil = 0;
      }
    }
    if (!s.laumaReady && s.laumaCooldownUntil && this._frame >= s.laumaCooldownUntil) {
      s.laumaReady = true; s.laumaCooldownUntil = 0;
    }
    return { ready: !!s.laumaReady, active };
  }
  _v035GapColumbinaDew(c) {
    if (!this._v035GapIs(c, '哥伦比娅', 'columbina')) return 0;
    // v0.43-5 / A9：玩家级共享草露池（verdant_dew + moonridge_dew）总点数；Q 不再有固定@+110来源。
    return this._dewTotal();
  }
  /** v0.37：推进 Varka 的 ordered charge 队列并清理过期 C6 免费窗口。 */
  _v035GapVarkaSync(c) {
    const s = this._v035GapState(c);
    if (!Array.isArray(s.varkaQueue)) s.varkaQueue = [];
    if (s.varkaAvail === undefined || s.varkaAvail === null) s.varkaAvail = 2;
    s.varkaQueue.sort((a, b) => (a | 0) - (b | 0));
    while (s.varkaQueue.length && (s.varkaQueue[0] | 0) <= this._frame && (s.varkaAvail | 0) < 2) {
      s.varkaQueue.shift();
      s.varkaAvail = Math.min(2, (s.varkaAvail | 0) + 1);
    }
    return s;
  }
  _v035GapVarkaCanSpecial(c, kind) {
    if (!this._v035GapIs(c, '法尔伽', 'varka')) return false;
    if (!this._statusActive(c, 'sturm-und-drang')) return false;
    // gcsim getConversionElem：队伍里除 Varka 外须有 火/水/雷/冰（编辑器 el: 1冰/2火/3水/4雷）。
    const conv = this.chars.some((x) => x !== c && [1, 2, 3, 4].indexOf(Number(x.el) | 0) >= 0);
    if (!conv) return false;
    const s = this._v035GapVarkaSync(c);
    if ((s.varkaAvail | 0) > 0) return true;
    if ((Number(c.cons) | 0) < 6) return false;
    if (String(kind || 'skill') === 'charge') return this._frame < (Number(s.varkaFreeCAUntil) | 0);
    return this._frame < (Number(s.varkaFreeSkillUntil) | 0);
  }
  /** 旧接口保留：删一个真实可用 charge；已无可用返回false（不再把任意旧数组项延后当假消费）。 */
  _v035GapVarkaConsumeCharge(c, atFrame) {
    const s = this._v035GapVarkaSync(c);
    if ((s.varkaAvail | 0) <= 0) return false;
    s.varkaAvail = (s.varkaAvail | 0) - 1;
    const at = atFrame | 0;
    if (at > this._frame) s.varkaQueue.push(at);
    s.varkaChargeReady = s.varkaQueue.slice();
    return true;
  }
  /** v0.35 候选条件过滤：在 p 过滤之后、sc/pv 评分之前只移除“条件明确不匹配”的带 cond 行。 */
  _v035GapFilterPool(c, action, pool) {
    if (!c || !Array.isArray(pool)) return pool;
    const nm = String(c.name || ''), key = String(c.key || '');
    const condOf = (v) => (v && v.v035 && v.v035.cond) ? v.v035.cond : null;
    if (this._v035GapIs(c, '芙宁娜', 'furina') && action === 'skill') {
      const ark = this._v035GapFurinaArkhe(c);
      return pool.filter((v) => {
        const cd = condOf(v);
        if (!cd || cd.kind !== 'furina-arkhe') return true;
        return String(cd.arkhe) === String(ark);
      });
    }
    if (this._v035GapIs(c, '菲米尼', 'freminet') && action === 'skill') {
      const st = this._v035GapFreminetStacks(c);
      // v0.43-5：源码 freminet/skill.go:53-62 / attack.go:44-46 在 Pers active 且 stacks>=4 时直接
      // detonateSkill（Lv4 al59）。候选 Lv4 行只带 ["freminet-pers-time"]，Q 的 freminet-stalking
      // 同时存在时与入口 al46 行同具体度而 ambiguous 取到入口（CD中→E被拒）。此时入口不可达，只留 Lv4。
      if (st === 4 && this._statusActive(c, 'freminet-pers-time')) {
        return pool.filter((v) => {
          const cd = condOf(v);
          return !!(cd && cd.kind === 'freminet-stacks' && (Number(cd.stacks) | 0) === 4);
        });
      }
      return pool.filter((v) => {
        const cd = condOf(v);
        if (!cd || cd.kind !== 'freminet-stacks') return true;
        return (Number(cd.stacks) | 0) === st;
      });
    }
    if (this._v035GapIs(c, '菈乌玛', 'lauma') && action === 'charge') {
      const ls = this._v035GapLaumaState(c);
      return pool.filter((v) => {
        const cd = condOf(v);
        if (!cd || cd.kind !== 'lauma-deer') return true;
        return cd.state === 'enter' ? ls.ready : !ls.ready;
      });
    }
    if (this._v035GapIs(c, '哥伦比娅', 'columbina') && action === 'charge') {
      const dew = this._v035GapColumbinaDew(c);
      const out = [];
      const stTok = this._activeStateToken(c);
      for (const v of pool) {
        const cd = condOf(v);
        const isBloom = !!(cd && cd.kind === 'columbina-dew');
        if ((dew > 0) !== isBloom) continue;
        // v0.43-5 / A9：columbina/charge.go:48-56 / 82-89 windup 按 CurrentState：
        //   Moondew Cleanse（Bloom）：ChargeAttackState=3, NormalAttackState=-5, 其它=12；
        //   普通 ChargeAttack：ChargeAttackState=3, NormalAttackState=-2, 其它=15。
        // 数据候选行是 idle 值（bloom hitmarks 50/58/80+12=62/70/92；普通 hit 57+15=72）；这里派生本次行并平移 hit，
        // 不改 c.variants；f(取消窗)保持数据静态（bloom 的 ActionCharge 80/89 由 _dewSyncChargeFrame 动态同步）。
        // 消费帧 43+windup（仅 bloom 有）由 _v035GapOnStart 排期。
        const windup = stTok === 'active:charge' ? 3
          : (stTok === 'active:attack' ? (isBloom ? -5 : -2) : (isBloom ? 12 : 15));
        const baseWindup = isBloom ? 12 : 15;
        const nv = Object.assign({}, v, {
          hm: Array.isArray(v.hm) ? v.hm.map((h) => (Array.isArray(h)
            ? [Number(h[0]) + (windup - baseWindup), Number(h[1]) + (windup - baseWindup), h[2], h[3]] : h)) : v.hm,
          f: Array.isArray(v.f) ? v.f.slice() : v.f,
          hxd: Array.isArray(v.hxd) ? v.hxd.map((h) => (Array.isArray(h) ? h.slice() : h)) : v.hxd,
          columbinaWindup: windup, v043Derived: (isBloom ? 'columbina-bloom-windup:' : 'columbina-ca-windup:') + windup + ':' + stTok,
        });
        out.push(nv);
      }
      return out;
    }
    if (this._v035GapIs(c, '法尔伽', 'varka') && (action === 'skill' || action === 'charge')) {
      const canE = this._v035GapVarkaCanSpecial(c, 'skill');
      const canCa = this._v035GapVarkaCanSpecial(c, 'charge');
      return pool.filter((v) => {
        const cd = condOf(v);
        if (!cd) return true;
        if (cd.kind === 'varka-special-e') return canE;
        if (cd.kind === 'varka-azure-ca') {
          return canCa;
        }
        return true;
      });
    }
    return pool;
  }
  /** v0.35 动作起手钩子：在 action 已确定、事件已排期之前更新最小隔离状态。 */
  _v035GapOnStart(c, intent, v) {
    if (!c || !v || !intent) return;
    const a = String(v.a || '');
    const cd = (v.v035 && v.v035.cond) || null;
    if (this._v035GapIs(c, '芙宁娜', 'furina')) {
      if (a === 'charge') {
        const s = this._v035GapState(c);
        s.furinaChargeStart = Number(c.action && c.action.startFrame) || this._frame;
      }
      return;
    }
    if (this._v035GapIs(c, '菲米尼', 'freminet')) {
      if (a === 'attack' && this._statusActive(c, 'freminet-pers-time')) {
        const s = this._v035GapState(c);
        // v0.43-5 / P2 残余：freminet/attack.go:108-116，Pers中的普攻每次+1；Q的freminet-stalking
        // 激活期间 amt=2（两者均在同一 Attack() 执行时叠、cap4）。Q自身/无Pers普攻不叠。
        const amt = this._statusActive(c, 'freminet-stalking') ? 2 : 1;
        s.freminetStacks = Math.min(4, (this._v035GapFreminetStacks(c) | 0) + amt);
      } else if (a === 'skill' && cd && cd.kind === 'freminet-stacks'
        && (Number(c.cons) | 0) >= 2) {
        // v0.43-5 / P2 残余：freminet/skill.go:202-209 detonateSkill执行末尾调c2()；
        // cons.go:42-53 AddEnergy：当时stacks==4 → +3，否则+2。初E al46没有cond，不触发。
        // 候选 skill al55/al59 即 detonateSkill（含Lv0..3、Lv4）；能量为即时世界级资源，影响Q就绪。
        const stacks = Number(cd.stacks) | 0;
        this._rxGainEnergy(c, stacks === 4 ? 3 : 2, 'other');
      }
      return;
    }
    if (this._v035GapIs(c, '菈乌玛', 'lauma')) {
      const s = this._v035GapState(c);
      const sf = Number(c.action && c.action.startFrame) || this._frame;
      if (a === 'charge' && cd && cd.kind === 'lauma-deer' && cd.state === 'enter') {
        s.laumaReady = false; s.laumaEntered = true; s.laumaSaw = false;
        s.laumaCooldownUntil = 0; s.laumaPendingUntil = sf + 650;
      } else if (a !== 'jump' && a !== 'walk' && this._statusActive(c, 'lauma-spirit-envoy')) {
        // 候选/源码：鹿形态中除 Jump/Walk 外的任何可执行动作（attack/charge/skill/burst/dash/plunge…）都会 endDeerState。
        this._removeStatusNow(c, 'lauma-spirit-envoy', 'v035-lauma-exit');
        s.laumaReady = false; s.laumaEntered = false; s.laumaSaw = false;
        s.laumaPendingUntil = 0; s.laumaCooldownUntil = sf + 240;
      }
      return;
    }
    if (this._v035GapIs(c, '布伦妮', 'prune')) {
      if (a === 'skill' && (Number(v.al) | 0) === 82 && this._statusActive(c, 'prune-skill-recast-window')) {
        this._removeStatusNow(c, 'prune-skill-recast-window', 'v035-prune-convert');
      } else if (a === 'skill' && (Number(v.al) | 0) === 59) {
        // v0.43-5 / A8：prune/skill.go:48-51 初始E Skill() 入口 c.skillConvertEle = NoElement；
        // 转换E不重置。防止上一轮扩散元素残留（先E扩散→窗口过期→再初始E不扩散时不得沿用旧元素）。
        c.pruneConvertEle = 0;
      }
      return;
    }
    if (this._v035GapIs(c, '哥伦比娅', 'columbina')) {
      if (a === 'charge' && (Number(v.al) | 0) === 124) {
        // v0.43-5 / A9：columbina/charge.go:82-123 ChargeAttackBloom。
        // QueueCharTask(ConsumeDew(1), 43+windup)：CharTask 不随动作取消/换人清除（character/character.go Tick→queue），
        // 所以这里排世界级任务，取消在扣款前发生也照常扣1；windup 来自 _v035GapFilterPool 的派生行。
        const sf = Number(c.action && c.action.startFrame) || this._frame;
        const windup = Number.isFinite(Number(v.columbinaWindup)) ? (Number(v.columbinaWindup) | 0) : 12;
        if (c.action) c.action.dewChargeF3 = Number(v.f && v.f[3]) || 80;
        this._schedule(sf + 43 + windup, 'columbinaDewConsume', {
          charKey: c.key, token: 0, windup, sourceFrame: sf, actionId: c.action ? c.action.actionId : 0,
        });
        this._dewSyncChargeFrame();
      }
      return;
    }
    if (this._v035GapIs(c, '法尔伽', 'varka')) {
      const s = this._v035GapVarkaSync(c);
      if (a === 'skill' && (Number(v.al) | 0) === 55 && !this._statusActive(c, 'sturm-und-drang')) {
        // v0.37 真实账本（varka/skill.go:108-124）：转换E时逐个 SetCD 消费现有 charge，排入 ordered 660f 队列。
        // C1 在此之后 ResetActionCooldown 只 +1 availability 并重置剩余队列；不是初始给2发立即可用。
        const S = Number.isFinite(Number(c.action && c.action.startFrame)) ? Number(c.action.startFrame) : this._frame;
        const oldAvail = Math.max(0, Math.min(2, s.varkaAvail | 0));
        s.varkaAvail = 0; s.varkaQueue = [];
        for (let i = 0; i < oldAvail; i++) s.varkaQueue.push(S + 39 + 660 * (i + 1));
        if ((Number(c.cons) | 0) >= 1 && oldAvail > 0) {
          s.varkaQueue.shift();
          s.varkaAvail = 1;
          for (let i = 0; i < s.varkaQueue.length; i++) s.varkaQueue[i] = S + 39 + 660 * (i + 1);
        }
        s.varkaFreeCAUntil = -1; s.varkaFreeSkillUntil = -1;
        s.varkaChargeReady = s.varkaQueue.slice();
      } else if (a === 'skill' && (Number(v.al) | 0) === 68) {
        const S = Number.isFinite(Number(c.action && c.action.startFrame)) ? Number(c.action.startFrame) : this._frame;
        const isFree = (Number(c.cons) | 0) >= 6 && S < (Number(s.varkaFreeSkillUntil) | 0);
        if (isFree) {
          s.varkaFreeSkillUntil = -1;                   // c6OnFreeSkill：起手即删，不扣 charge、不 SetCD
        } else if (this._v035GapVarkaConsumeCharge(c, S + 39 + 660)) {
          // fourWinds: +39 QueueCharTask(SetCD660, c6OnSkill)；C6 freeCA 在 +39 起生效180f。
          if ((Number(c.cons) | 0) >= 6) s.varkaFreeCAUntil = S + 39 + 180;
        }
      } else if (a === 'charge' && ((Number(v.al) | 0) === 89 || (Number(v.al) | 0) === 75)) {
        const S = Number.isFinite(Number(c.action && c.action.startFrame)) ? Number(c.action.startFrame) : this._frame;
        const isFree = (Number(c.cons) | 0) >= 6 && S < (Number(s.varkaFreeCAUntil) | 0);
        if (isFree) {
          s.varkaFreeCAUntil = -1;                      // c6OnFreeCA：Azure 免费分支消费 freeCA，不扣charge
        } else if (this._v035GapVarkaConsumeCharge(c, S + 660)) {
          // Azure：起手立即 SetCD660 并 c6OnSkillCA → freeSkill 180f。
          if ((Number(c.cons) | 0) >= 6) s.varkaFreeSkillUntil = S + 180;
        }
      }
      return;
    }
  }
  /* ---------------- v0.37 legacy gaps：仅瓦雷莎/妮可的源码派生（不动通用重击/瞄准生成层） ----------------
   * 这些行可由已存在的数据基行按 gcsim 源码精确派生，不另造与角色其它逻辑耦合的状态。
   * 返回新对象而不改 c.variants；命中标签仍走原 TL_ABILITIES/TL_ELEMENTS 管线。 */
  /** v0.37 / 凝光独立确定性 RNG：从本 TLWorld.seed 派生独立流；peek不推进，commit（真实动作起手）才推进。 */
  _v037NingRngBit(commit) {
    if (this._v037NingRngState === undefined) {
      this._v037NingRngState = ((((Number(this.seed) || 0) >>> 0) ^ 0x4E474E20) >>> 0);
    }
    const a = (this._v037NingRngState + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    if (commit) this._v037NingRngState = a;
    return u < 0.5 ? 0 : 1;
  }

  /** v0.37 / 流浪者：把 source windup（负数或0）加到动作各时序；保留攻击数据既有 hxd/额外伪hitmark。 */
  _v037WandererRow(base, windup, tag) {
    const d = Number(windup) | 0;
    const sh = (x) => Math.max(0, (Number(x) | 0) + d);
    const out = Object.assign({}, base, {
      f: Array.isArray(base.f) ? base.f.map(sh) : base.f,
      hm: Array.isArray(base.hm) ? base.hm.map((h) => {
        const q = h.slice();
        if ((Number(h[0]) | 0) > 0) {
          q[0] = sh(q[0]); q[1] = sh(q[1]);
        }
        return q;
      }) : base.hm,
      hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => (Array.isArray(h) ? h.slice() : h)) : base.hxd,
      ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
      cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
      en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
      pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
      sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
      v037Derived: tag || ('wanderer-windup' + d), v037WandererWindup: d,
    });
    if (Array.isArray(base.f)) {
      out.al = sh(base.al); out.cq = sh(base.cq);
      out.rf = (base.rf === null || base.rf === undefined) ? base.rf : sh(base.rf);
    }
    return out;
  }

  _v037LegacyPickVariant(c, intent, wantNi) {
    if (!c || !intent) return null;
    const a = String(intent.action || '');
    if (this._v035GapIs(c, '法尔伽', 'varka')) {
      const cloneRow = (base, tag) => Object.assign({}, base, {
        p: base.p || '',
        hm: Array.isArray(base.hm) ? base.hm.map((h) => h.slice()) : base.hm,
        hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
        ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
        cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
        en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
        pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
        sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
        v037Derived: tag,
      });
      // varka/skill.go:85；varka.go:71-77：sturm+四元素转化且存在 charge/freeSkill 才可选四风。
      if (a === 'skill' && String(intent.p || '') === '' && (intent.holdTier | 0) === 0
        && this._v035GapVarkaCanSpecial(c, 'skill')) {
        const base = c.variants.find((v) => v && v.a === 'skill' && (v.al | 0) === 68
          && v.v035 && v.v035.cond && v.v035.cond.kind === 'varka-special-e');
        if (base) return cloneRow(base, 'varka-special-e');
      }
      // varka/charge.go:47-56,95-105,150-155：sturm+转化且 charge/freeCA 可用才是 Azure；
      // windup0 仅 NormalAttackState/ChargeAttackState（同帧取消也仍 active），其余默认 windup14。
      if (a === 'charge' && this._v035GapVarkaCanSpecial(c, 'charge')) {
        const tok = this._activeStateToken(c);
        const zeroWindup = tok === 'active:attack' || tok === 'active:charge';
        const wantAl = zeroWindup ? 75 : 89;
        const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === wantAl
          && v.v035 && v.v035.cond && v.v035.cond.kind === 'varka-azure-ca');
        if (base) return cloneRow(base, 'varka-azure-ca');
      }
      // v0.43-5 / P2 残余：sturm已激活但无Azure资格（无可用特殊charge/freeCA，或无转换元素）时，
      // gcsim 仍走 skillCharge() 的非Azure分支（varka/charge.go:95-147），不是普通物理Charge行。
      // 两段都是 Sturm und Drang Charge@41；Normal/ChargeState windup0 → al67/cq41，
      // 其它状态 windup14 → al81/cq55（命中仍@41）。帧表由 charge.go:27-35 的槽位整体平移得到。
      if (a === 'charge' && !this._v035GapVarkaCanSpecial(c, 'charge')
        && this._statusActive(c, 'sturm-und-drang')) {
        const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === 81
          && (v.cq | 0) === 55 && Array.isArray(v.f) && v.f.length === 14 && !v.v035);
        const sturmId = this._abilities.indexOf('Sturm und Drang Charge');
        const sturmHm = base && Array.isArray(base.hm) ? base.hm.find((h) => (Number(h[2]) | 0) === sturmId) : null;
        if (!base || sturmId < 0 || !sturmHm) return null;
        const tok = this._activeStateToken(c);
        const zeroWindup = tok === 'active:attack' || tok === 'active:charge';
        const row = cloneRow(base, zeroWindup ? 'varka-sturm-charge-windup0' : 'varka-sturm-charge-windup14');
        if (zeroWindup) {
          row.al = 67; row.cq = 41;
          row.f = [59, 58, 58, 67, 67, 67, 67, 41, 41, 49, 49, 67, 67, 67];
        }
        row.hm = [sturmHm.slice(), sturmHm.slice()];
        row.v043Derived = row.v037Derived;
        row.v043VarkaWindup = zeroWindup ? 0 : 14;
        return row;
      }
      return null;
    }
    if (this._v035GapIs(c, '流浪者', 'wanderer')) {
      const windOn = this._statusActive(c, 'windfavored-state') || !!(c.wanderer && c.wanderer.active);
      const ptok = this._prevActionToken(c);
      if (windOn && a === 'attack') {
        const base = c.variants.find((v) => v && v.a === 'attack' && (v.ni | 0) === (wantNi | 0)
          && Array.isArray(v.sc) && v.sc.some((s) => Array.isArray(s) && s.includes(285)));
        if (!base) return null;
        // attack.go:201-210：风姿普攻 windup 只由 LastAction 决定：Dash=-3、Charge/Jump=-2、其它0（Attack不再+3）。
        let d = 0;
        if (ptok === 'dash') d = -3; else if (ptok === 'charge' || ptok === 'jump') d = -2;
        return this._v037WandererRow(base, d, d ? ('wanderer-windfavored-attack-windup' + d) : 'wanderer-windfavored-attack');
      }
      if (windOn && a === 'charge') {
        const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === 70
          && Array.isArray(v.sc) && v.sc.some((s) => Array.isArray(s) && s.includes(285)));
        if (!base) return null;
        // charge.go:132-145：Attack=-4、Charge/Jump=-7、Burst=-2、Dash=-9，其它0。
        let d = 0;
        if (ptok === 'attack') d = -4; else if (ptok === 'charge' || ptok === 'jump') d = -7;
        else if (ptok === 'burst') d = -2; else if (ptok === 'dash') d = -9;
        return this._v037WandererRow(base, d, d ? ('wanderer-windfavored-charge-windup' + d) : 'wanderer-windfavored-charge');
      }
      if (!windOn && a === 'charge' && ptok === 'low_plunge') {
        // charge.go:121-130：普通重击仅 Attack=-2(数据已有 pv 行)/LowPlunge=-4；后者数据缺变体，由默认行整体−4。
        const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === 69);
        if (!base) return null;
        return this._v037WandererRow(base, -4, 'wanderer-normal-charge-lowplunge-windup');
      }
    }
    if (this._v035GapIs(c, '流浪者', 'wanderer') && a === 'skill') {
      // v0.37 / 流浪者：数据把 al28 激活行错标成“需已有风姿的重按行”，冷E只能落 al26 退出壳。
      // skill.go:29-86/137-140：无状态必激活(al28，挂状态、100点、不写E CD)；有状态必退出(al26/cq7，清点、唯一CD360、26f下落)。
      const skills = c.variants.filter((v) => v && v.a === 'skill');
      const active = this._statusActive(c, 'windfavored-state') || !!(c.wanderer && c.wanderer.active);
      if (active) {
        const base = skills.find((v) => v.al === 26 && Array.isArray(v.hm) && v.hm.length === 0 && Array.isArray(v.f) && v.f.length === 14);
        if (!base) return null;
        return Object.assign({}, base, {
          p: '', sc: [], ef: [], cd: [], f: base.f.slice(),
          v037Derived: 'wanderer-windfavored-exit', v037WandererSkill: 'exit',
        });
      }
      const base = skills.find((v) => v.al === 28 && Array.isArray(v.hm) && v.hm.length === 1
        && Array.isArray(v.ef) && v.ef.some((e) => e[0] === 285) && !v.ef.some((e) => e[0] === 286));
      if (!base) return null;
      return Object.assign({}, base, {
        p: '', sc: [], ef: [], cd: [], f: base.f.slice(), hm: base.hm.map((h) => h.slice()),
        hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => (Array.isArray(h) ? h.slice() : h)) : base.hxd,
        v037Derived: 'wanderer-windfavored-activate', v037WandererSkill: 'activate',
      });
    }
    if (this._v035GapIs(c, '凝光', 'ningguang') && (a === 'attack' || a === 'charge')) {
      // v0.37 / 凝光：gcsim attack.go:89-122 的 prevAttack Markov + Rand.Intn(2)；
      // charge.go:79-88 的随机抽签（即便被 NormalAttackState 覆盖也先消耗一次）与 :103-164 的 windup15。
      // 独立确定性流（由 TLWorld.seed 派生，绝不扰动既有 ping/世界主 RNG）：
      // 只有真正 _startAction 提交时消耗；hold provisional / 只读预检用 peek，不提前推进序列。
      const commit = !!this._v037NingguangCommit;
      const bit = this._v037NingRngBit(commit);
      const prevRaw = c.ningguangPrevAttack;
      const prev = (prevRaw === 1 || prevRaw === 2) ? prevRaw : 0; // NewChar: prevAttack=Left
      const opts = prev === 0 ? [1, 2] : (prev === 1 ? [0, 2] : [0, 1]);
      const tok = this._activeStateToken(c);
      if (a === 'attack') {
        let nt = opts[bit];
        if (tok === 'active:dash') nt = 0;               // dash > NA 永远是 Left（RNG仍已抽）
        const wantAl = nt === 0 ? 61 : (nt === 1 ? 56 : 66);
        const base = c.variants.find((v) => v && v.a === 'attack' && (v.al | 0) === wantAl);
        if (!base) return null;
        if (commit) c.ningguangPrevAttack = nt;
        return Object.assign({}, base, {
          v037Derived: tok === 'active:dash' ? 'ningguang-dash-left' : 'ningguang-markov-random',
          v037NingAttackType: ['Left', 'Right', 'Twirl'][nt], v037NingPrevBefore: prev, v037NingRngBit: bit,
        });
      }
      let ct = opts[bit];
      const inNA = tok === 'active:attack';
      const inCA = tok === 'active:charge';
      if (inNA) ct = prev === 1 ? 1 : 0;                 // NormalAttackState: prev Right→Right；Left/Twirl→Left
      const windup = (inNA || inCA) ? 15 : 0;
      const wantAl = ct === 0 ? 52 : (ct === 1 ? 74 : 82);
      const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === wantAl);
      if (!base) return null;
      const out = Object.assign({}, base, {
        f: Array.isArray(base.f) ? base.f.slice() : base.f,
        hm: Array.isArray(base.hm) ? base.hm.map((h) => h.slice()) : base.hm,
        hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
        ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
        cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
        en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
        pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
        sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
        v037Derived: windup ? 'ningguang-charge-windup15' : 'ningguang-charge-random',
        v037NingChargeType: ['Left', 'Right', 'Twirl'][ct], v037NingPrevBefore: prev,
        v037NingRngBit: bit, v037NingWindup: windup,
      });
      if (windup) {
        out.al = Math.max(0, (base.al | 0) - windup);
        out.cq = Math.max(0, (base.cq | 0) - windup);
        out.rf = (base.rf === null || base.rf === undefined) ? base.rf : Math.max(0, (base.rf | 0) - windup);
        out.f = base.f.map((x) => Math.max(0, (Number(x) | 0) - windup));
        out.hm = base.hm.map((h) => {
          const q = h.slice();
          q[0] = Math.max(0, (Number(q[0]) | 0) - windup);
          q[1] = Math.max(0, (Number(q[1]) | 0) - windup);
          return q;
        });
      }
      return out;
    }
    if (this._v035GapIs(c, '玛拉妮', 'mualani') && a === 'attack' && this._nsActiveKey(c)) {
      // v0.37 / 玛拉妮 momentum 局部可证链（mualani/attack.go:123-132,184-197；cons.go:25-30）：
      // 进入时捕获当前 stack 决定本次标签，命中 task 时清零。C2 初2→首次命中清0→命中+20反馈回1（源码 c2puffer）；
      // C0 敌人真实碰撞叠层仍不建模，绝不按时间或每次命中凭空加层。
      const rawM = c.mualaniMomentum;
      const m = rawM === undefined || rawM === null ? 0 : (Number(rawM) | 0);
      if (m < 0 || m > 3) return null;                 // gcsim momentumStacks cap3；非法值不冒用 m0/m2 帧表
      const base = c.variants.find((v) => v && v.a === 'attack' && (v.ni | 0) === 1
        && Array.isArray(v.hm) && v.hm.some((h) => /^Sharky's Bite \(/.test(String(this._abilities[h[2]] || ''))));
      if (!base) return null;
      // v0.43-5 / P2 残余：m=3 源码有完整独立表（mualani/attack.go:70-76,142-145,184-197）：
      // al258；minAction强制Dash → cq=frame[Dash]=78；f 槽位按源 sharkBiteFrames[3]；
      // 命中延迟 sharkBiteHitmarks[3]=42；标签固定 Sharky's Surging Bite（不带“(3 momentum)”）。
      // 源码 AttackInfo 未设 hitlag，hxd=null；不冒用 C2 的 m=2 al215/cq39/命中7 行。
      const label = m === 3 ? "Sharky's Surging Bite" : ("Sharky's Bite (" + m + ' momentum)');
      let abilityId = this._abilities.indexOf(label);
      if (abilityId < 0) {
        this._abilities = this._abilities.slice();
        abilityId = this._abilities.length;
        this._abilities.push(label);
      }
      const hm = base.hm.map((h) => h.slice());
      hm[0][2] = abilityId;
      if (m === 3) { hm[0][0] = 42; hm[0][1] = 42; }
      return Object.assign({}, base, m === 3 ? {
        al: 258, cq: 78,
        f: [79, 82, 144, 258, 258, 258, 258, 78, 81, 258, 81, 258, 258, 258],
      } : {}, {
        hm,
        ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
        cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
        en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
        pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
        sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
        // m3 的 hxd 必须保持 null；Object.assign 的顺序使上面的 hxd:null 不被 base.hxd 覆盖。
        hxd: m === 3 ? null : (Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd),
        v037Derived: m === 3 ? 'mualani-surging-bite' : 'mualani-momentum-label',
        v037MualaniMomentum: m,
      });
    }
    if (this._v035GapIs(c, '瓦雷莎', 'varesa') && a === 'charge') {
      // varesa/charge.go:95-142：NS 中必为 fiery；follow-up active 时用 fiery 快速表，
      // 仅 HighPlunge 81→23（quickAbilFunc(fieryChargeFrames,58)），命中提前到 11。
      if (!this._statusActive(c, 'varesa::nightsoul-blessing') || !this._statusActive(c, 'follow-up')) return null;
      const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === 143 && (v.cq | 0) === 69
        && Array.isArray(v.hm) && v.hm.length === 1 && (v.hm[0][2] | 0) === 258);
      if (!base) return null;
      const f = base.f.slice(); f[4] = 23;
      const hm = base.hm.map((h) => h.slice()); hm[0][0] = 11; hm[0][1] = 11;
      // 数据只有“Fiery Passion Charged Attack”，没有源码追加后缀的组合串。只在世界私有标签表追加一项，
      // 不改 TL_ABILITIES/TL_ACTIONS 生成数据；Hit/轴均走同一 _abilities[id]。
      const label = 'Fiery Passion Charged Attack (Follow-Up Strike)';
      let abilityId = this._abilities.indexOf(label);
      if (abilityId < 0) {
        this._abilities = this._abilities.slice();
        abilityId = this._abilities.length;
        this._abilities.push(label);
      }
      hm[0][2] = abilityId;
      return Object.assign({}, base, {
        cq: 11, rf: 11, f, hm,
        hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
        ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
        cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
        en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
        pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
        sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
        v037Derived: 'varesa-fiery-followup',
      });
    }
    if (this._v035GapIs(c, '玛薇卡', 'mavuika') && a === 'skill' && this._nsActiveKey(c)
      && c.nsState && c.nsState.mode === 'bike') {
      // mavuika/skill.go:139-149,249-273：bike+NS 中且非 recast 的 E 是 skillBikeRefresh，
      // 即使 Q 的 mavuika-burst 免耗状态已过期也仍保持 bike；它不读 hold 分支，统一 al39/cq24。
      const base = c.variants.find((v) => v && v.a === 'skill' && String(v.p || '') === '' && (v.al | 0) === 39 && (v.cq | 0) === 24
        && Array.isArray(v.hm) && v.hm.length && (v.hm[0][0] | 0) === 16);
      if (!base) return null;
      return Object.assign({}, base, {
        sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
        hm: base.hm.map((h) => h.slice()),
        hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
        ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
        cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
        en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
        pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
        v037Derived: 'mavuika-bike-refresh',
      });
    }
    if (this._v035GapIs(c, '尼可', 'nicole')) {
      const tok = this._activeStateToken(c);
      if (a === 'attack' && ((wantNi | 0) || 1) === 1 && tok === 'active:charge') {
        // nicole/attack.go:42-51,92-96：ChargeAttackState 中 Attack windup+3，全部命中/取消/动画帧平移。
        const base = c.variants.find((v) => v && v.a === 'attack' && (v.ni | 0) === 1
          && (v.al | 0) === 26 && (v.cq | 0) === 10 && Array.isArray(v.hm) && v.hm.length
          && (v.hm[0][0] | 0) === 10);
        if (!base) return null;
        const hm = base.hm.map((h) => h.slice());
        for (const h of hm) { h[0] = (h[0] | 0) + 3; h[1] = (h[1] | 0) + 3; }
        return Object.assign({}, base, {
          al: 29, cq: 13, f: base.f.map((x) => (x | 0) + 3), hm,
          hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
          ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
          cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
          en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
          pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
          sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
          v037Derived: 'nicole-chargestate-attack-n1',
        });
      }
      if (a === 'charge' && tok !== 'active:none') {
        // nicole/charge.go:27-33：仅 Idle windup=2；Normal/Charge 等非 Idle windup=0。
        // 数据基行已扣 2（al97/cq64）；恢复原始窗口 = 每项 +2，命中绝对时点仍为 start+66。
        const base = c.variants.find((v) => v && v.a === 'charge' && (v.al | 0) === 97 && (v.cq | 0) === 64
          && Array.isArray(v.hm) && v.hm.length && (v.hm[0][0] | 0) === 66);
        if (!base) return null;
        return Object.assign({}, base, {
          al: 99, cq: 66, f: base.f.map((x) => (x | 0) + 2),
          hm: base.hm.map((h) => h.slice()),
          hxd: Array.isArray(base.hxd) ? base.hxd.map((h) => h.slice()) : base.hxd,
          ef: Array.isArray(base.ef) ? base.ef.map((h) => h.slice()) : base.ef,
          cd: Array.isArray(base.cd) ? base.cd.map((h) => h.slice()) : base.cd,
          en: Array.isArray(base.en) ? base.en.map((h) => h.slice()) : base.en,
          pa: Array.isArray(base.pa) ? base.pa.map((h) => h.slice()) : base.pa,
          sc: Array.isArray(base.sc) ? base.sc.map((h) => h.slice()) : base.sc,
          v037Derived: 'nicole-nonidle-charge',
        });
      }
    }
    return null;
  }

  _pickVariant(c, intent) {
    const action = intent.action;
    // v0.37 / 闲云增强 Jump 专属：仅该 token 当前有效且整侧没有真实 variant 时，按需返回 P.plunge 的克隆；
    // 不加入 c.variants，所以普通跳、真实技能窗及任何其他候选池完全看不到它。有真实侧则照旧由下文选真实行。
    if ((action === 'low_plunge' || action === 'high_plunge')
      && this._xianyunEnhancedJumpCurrent(c) && !this._charHasAction(c, action)) {
      const fv = this._xianyunFallbackVariant(c, action);
      if (fv) return fv;
    }
    // v0.34 / 莉奈娅：E 的 fresh / recast#1~3 / recast#4 ultimate 三阶段共享同一 (a,p,ni,sc) 判定域，
    // 仅凭 status_contexts 无法区分 #4（按下时 48f 重按状态同样激活）。数据用 lumiStage 标签给出三张帧表；
    // 这里按引擎隐藏计数 recastCount 选阶段。没有 lumiStage 标签（旧数据/fixture）→ 完全走旧逻辑。
    if (action === 'skill') {
      const lv = this._linneaPickSkillVariant(c, intent);
      if (lv) return lv;
    }
    let wantNi = action === 'attack' ? Math.max(1, intent.ni | 0) : 0;
    // v0.26 / P1-3 玛拉妮：夜魂加持中的普攻 = 源码 sharkBite（attack.go:84-90 `c.NormalCounter = 0`），
    // 数据里该类 NS 普攻只有 ni=1 变体（sc [[194,193]]、ability "Sharky's Bite"）；连段号在 NS 中不推进，
    // 故 NS 激活时恒按 ni=attackGains.ni 选（否则第 2 次普攻会落到 ni=2 的普通 2 段）。只对带该字段的规则生效。
    if (action === 'attack') {
      const nsAtkRule = tlCoreNsValueRule(c);
      if (nsAtkRule && nsAtkRule.attackGains && Number(nsAtkRule.attackGains.ni) > 0 && this._nsActiveKey(c)) {
        wantNi = Number(nsAtkRule.attackGains.ni) | 0;
      }
    }
    // v0.37：瓦雷莎 fiery+follow-up、妮可 ChargeState/非Idle 的两组局部源码派生。
    const v037Legacy = this._v037LegacyPickVariant(c, intent, wantNi);
    if (v037Legacy) return v037Legacy;
    const stateIdx = this._statusIndexSet(c);
    const all = [];
    for (let i = 0; i < c.variants.length; i++) {
      const v = c.variants[i];
      if (v.a !== action) continue;
      all.push(v);
    }
    if (!all.length) return null;
    let candidates = all;
    if (action === 'attack') {
      const byNi = all.filter((v) => (v.ni | 0) === wantNi);
      if (byNi.length) candidates = byNi;
      else {
        // 连段号超出帧表：退回 1 段再找（Scheduler / 调用方会同步把 counter 归零）
        const byOne = all.filter((v) => (v.ni | 0) === 1);
        candidates = byOne.length ? byOne : all;
      }
    }
    // v0.29 / 姿态内普攻连段（TL_STANCE_ATTACK）：赛诺 Q/E 启示（cyno-q）5 连、克洛琳德 E 夜巡（clorinde-night-watch）3 连。
    // 数据里这些变体 ni 全为 1，不能按 ni 选；命中行 + 状态激活时按 c.lastAttackStreak（= 姿态内攻击序号；非普攻/换人归 0）
    // % seq.length 从 all（不能从已按 ni 过滤的 candidates）里按 al(+sc) 唯一选段，并写 intent.ni = idx+1 供起手推进
    // rec.ni / normalCounter（连段显示/取消/结束逻辑保持）。无表 / 状态不激活 / 匹配不到 → 完全走旧逻辑（旧数据零影响）。
    // 只读“截止按下帧”的已发生输入：lastAttackStreak 由 _startAction 上次起手写入；不看未来输入。
    if (action === 'attack') {
      const stanceRows = tlCoreStanceAttackRows();
      if (stanceRows.length) {
        const names = [String(c.key || ''), String(c.name || '')];
        let row = null;
        for (const r of stanceRows) {
          if (!r || typeof r !== 'object' || !Array.isArray(r.seq) || !r.seq.length) continue;
          const rc = Array.isArray(r.chars) ? r.chars : (r.c ? [r.c] : []);
          if (!rc.some((x) => names.indexOf(String(x)) >= 0)) continue;
          const need = Array.isArray(r.statuses) ? r.statuses : (r.status ? [r.status] : []);
          const any = Array.isArray(r.statusAny) ? r.statusAny.filter((k) => typeof k === 'string' && k) : [];
          if (!need.length && !any.length) continue;
          if (need.length && !need.every((k) => this._statusActive(c, k))) continue;
          // v0.30/v4.2：statusAny = 任一状态激活即可（妮露 Sword Dance 的 pirouette / lunarprayer 二选一）；
          // 只写 statusAny 的行也必须能命中（旧代码在 need=[] 时提前 continue，注释有而路径不可达）。
          if (any.length && !any.some((k) => this._statusActive(c, k))) continue;
          row = r;
          break;
        }
        if (row) {
          // v4.2：可选 seqCounterKey 用角色独立计数器（妮露 skillStep：不随冲刺/跳跃等非普攻清零，
          // 仅 E 起手（resetSeqOnSkill）与换人清零）；旧行无该键时仍用 lastAttackStreak，行为不变。
          const seqCounterKey = typeof row.seqCounterKey === 'string' && row.seqCounterKey ? row.seqCounterKey : '';
          const streak = seqCounterKey ? Math.max(0, c[seqCounterKey] | 0) : Math.max(0, c.lastAttackStreak | 0);
          const idx = streak % row.seq.length;
          const item = row.seq[idx] || {};
          const needSc = Array.isArray(item.sc) ? item.sc : null;
          // v0.30：同 al 同 sc 的姿态变体消歧（基尼奇 al=53 的 Loop Shot 0/1）：按选中变体 hm 的 ability 前缀 / 元素过滤。
          // 旧行无 hmAbil/hmElem → 条件恒真，赛诺/克洛琳德行为逐字不变。
          const abils = (typeof TL_ABILITIES !== 'undefined' && Array.isArray(TL_ABILITIES)) ? TL_ABILITIES : [];
          const elems = (typeof TL_ELEMENTS !== 'undefined' && Array.isArray(TL_ELEMENTS)) ? TL_ELEMENTS : [];
          const wantAbil = item.hmAbil ? String(item.hmAbil) : '';
          const wantElem = item.hmElem !== undefined && item.hmElem !== null ? String(item.hmElem) : '';
          const hits = all.filter((v) => (v.al | 0) === (item.al | 0)
            && (!needSc || needSc.some((req) => Array.isArray(req)
              && (v.sc || []).some((set) => Array.isArray(set) && req.every((si) => set.includes(si)))))
            && (!wantAbil || (v.hm || []).some((h) => String(abils[h[2]] || '').startsWith(wantAbil)))
            && (!wantElem || (v.hm || []).some((h) => String(elems[h[3]] || '') === wantElem)));
          if (hits.length === 1) {
            const v = hits[0];
            intent.ni = idx + 1;
            intent.stanceAttackNi = idx + 1;
            if (seqCounterKey) intent.stanceSeqCounterKey = seqCounterKey;
            // v0.30：基尼奇 NS 内 Loop Shot 不推进 NormalCounter（kinich.go:69-82：NormalCounter 仅在非 NS 普攻推进）。
            if (row.keepNormalCounter) intent.stanceKeepNormalCounter = true;
            this._noteOnce(`pick-stance-attack|${c.key}|${idx}`, 'info',
              `${c.name} 在「${row.status || (Array.isArray(row.statusAny) ? row.statusAny.join('/') : '')}」内的第 ${idx + 1}/${row.seq.length} 击普攻（${seqCounterKey ? '姿态计数' : '连续普攻数'} ${streak}）→ 按 TL_STANCE_ATTACK 选 al=${v.al}`);
            return v;
          }
        }
      }
    }
    // v0.25 / Q102：「持续腾空」角色（当前激活了 switchForbidden 的 NS 规则）在 NS 中按 E → 源码分支是
    // 「退出/重按」（恰斯卡任意 E；伊法 hold!=1）或 skillPlunge（伊法 hold==1），而不是数据里那些“施加 NS 的进入型”
    // 变体（它们 sc 要求 NS 已激活，在 NS 中会压过重按型 1286/1329，导致 E 重按把 NS 重新刷新）。
    // v0.36 第二阶段：希诺宁也属于「NS 中 E 先判 HasBlessing → exitNightsoul」的源码分支
    // （xilonen/skill.go:160-169），但她的 NS 可换人，规则无 switchForbidden；只在本地复用同一
    // “选退出型而非进入型”特判，不改变她可换人/自然到期/其它动作，也不改通用变体框架。
    const xilonenNsExit = String(c.name || c.key || '') === '希诺宁' && !!this._nsActiveKey(c);
    if (action === 'skill' && (this._switchForbiddenStatusKey(c) || xilonenNsExit)) {
      const nsRule = tlCoreNsValueRule(c);
      const holdP = String(intent.p || '');
      if (nsRule && nsRule.skillPlunge && holdP === String(nsRule.skillPlunge.p || 'hold=1')) {
        const sv = this._makeSkillPlungeVariant(c, nsRule.skillPlunge);
        if (sv) {
          this._noteOnce(`pick-ns-skillplunge|${c.key}`, 'info',
            `${c.name} 在夜魂加持中长按 E（hold=1）→ 按源码 skillPlunge 变体（al=${sv.al}，落点 ${nsRule.skillPlunge.landAt} 帧）`);
          return sv;
        }
      }
      const exits = all.filter((v) => v && v.a === 'skill' && !tlCoreVariantAppliesNs(v) && !v.pl);
      if (exits.length) {
        let pick = exits;
        const exact = exits.filter((x) => String(x.p || '') === holdP);
        if (exact.length) pick = exact;
        else {
          // 该长按档没有退出型（恰斯卡 E 源码不读 hold：任意长按也走重按）→ 用 tap 退出型
          const tap = exits.filter((x) => String(x.p || '') === '');
          if (tap.length) pick = tap;
        }
        const chosen = pick[0];
        this._noteOnce(`pick-ns-exit|${c.key}|${chosen.a}|${chosen.p || ''}`, 'info',
          `${c.name} 在夜魂加持中按 E → 按源码选“退出/重按型”变体（al=${chosen.al}；不重新施加夜魂加持）`);
        return chosen;
      }
    }
    // p 过滤：先精确匹配（tap p==''；hold 有 TL_HOLD 时用档位 p）
    let pool = candidates;
    if (action !== 'attack') {
      const exact = candidates.filter((x) => String(x.p || '') === String(intent.p || ''));
      if (exact.length) pool = exact;
      else if (intent.holdTier > 0) {
        // 没有该档位：退回 p 最大的变体（契约 §1 TL_HOLD 兜底规则）
        let bestP = null, bestN = -1;
        for (const x of candidates) {
          const n = parseInt(String(x.p || '').replace(/[^0-9]/g, ''), 10);
          const pn = isFinite(n) ? n : 0;
          if (pn > bestN) { bestN = pn; bestP = x.p || ''; }
        }
        const byP = candidates.filter((x) => String(x.p || '') === String(bestP));
        if (byP.length) pool = byP;
    } else {
      const tap = candidates.filter((x) => String(x.p || '') === '');
      if (tap.length) pool = tap;
      }
    }
    // v0.35：只对带 v035.cond 的候选行按隐藏状态做精确过滤；普通池原样返回。
    pool = this._v035GapFilterPool(c, action, pool);
    // v0.29 / 变体选择（task-32）：前置动作谓词 pv + aim 有效档位 ht。
    // 只读“截止按下帧”的输入历史：c.lastActionA / c.lastActionHoldTier / c.lastAttackStreak（由 _startAction 起手时写入），
    // 不使用任何未来输入 / 未来释放。规则：
    //   ① sc 最具体仍优先（下方循环按 _scScore 选）；
    //   ② 同 sc 时命中 pv 的候选排在无 pv 候选之前（带 pv 但不命中的候选被排除）；
    //   ③ 若没有任何 pv 候选命中 → pv 规则整体不生效（旧行为）；无 pv 的历史数据零影响。
    {
      const pvToken = this._prevActionToken(c);
      const pvStreak = c.lastAttackStreak | 0;
      // v0.30/v4.2：`active:<状态>` token（任意动作族的 pv 都可使用；只读动作起手时仍在执行的动作 / 同帧 cancel 的前一动作）。
      // 通用化：只有当本池确实存在 active:* pv 时才计算，普通动作/旧 pv 规则不承担额外分支。
      // 当前使用：玛拉妮/那维莱特重击、沃雅妮莎 N1（attack）；其它角色无 active pv，旧行为逐字不变。
      const needsActiveToken = pool.some((v) => Array.isArray(v.pv)
        && v.pv.some((t) => String(t).startsWith('active:')));
      const activeToken = needsActiveToken ? this._activeStateToken(c) : '';
      const withPv = pool.filter((v) => Array.isArray(v.pv) && v.pv.length);
      if (withPv.length) {
        const matched = withPv.filter((v) => this._pvMatches(v.pv, pvToken, pvStreak, activeToken));
        if (matched.length) {
          const plain = pool.filter((v) => !(Array.isArray(v.pv) && v.pv.length));
          pool = matched.concat(plain);
        }
      }
      if (action === 'aim') {
        // ht：raw params=null 的 aimDefault 行真实档位 = 角色默认长按档（多数 hold=1；甘雨/林尼/赛索斯 hold=2）。
        // 当前意图档位（tap→0 / hold=1→1 / hold=2→2）与 ht 不同的候选被排除 → tap 不再误选“满蓄”行；
        // 无 ht 的候选（显式 hold=0/1/2 与旧数据）不受影响；若过滤后为空则保持原 pool（旧行为兜底）。
        const pm = /^hold=(\d+)$/.exec(String(intent.p || ''));
        const targetHt = pm ? (Number(pm[1]) | 0) : ((intent.holdTier | 0) > 0 ? (intent.holdTier | 0) : 0);
        const htOk = pool.filter((v) => v.ht === undefined || (v.ht | 0) === targetHt);
        if (htOk.length) pool = htOk;
      }
    }
    // v0.23 / P1（已归档的历史施工文档 §1.3）：「冷启动 tap E 进夜魂」的进入型变体优先。
    // 数据侧问题：玛薇卡/玛拉妮/恰斯卡/伊法/希诺宁 的进入型 tap E 变体被提取成 status_contexts 要求 NS 已激活，
    // 冷启动时这些候选全被 _scScore 判负 → 旧逻辑退回首候选（空壳/重按型），E 放完后没有夜魂加持。
    // 只对「NS 角色 + skill + tap + 当前无 NS」启用（其余 111 个非 NS 角色与其它动作、hold E、Q 逐帧不变）；
    // 进入型候选之间：状态集最少（最通用）→ hm 多 → 文件中靠前（规格 §1.3 的比较键）。
    {
      const nsRule = tlCoreNsValueRule(c);
      const isColdSkillTap = action === 'skill' && !(intent.holdTier > 0)
        && String(intent.p || '') === '' && !this._nsActiveKey(c);
      if (nsRule && !nsRule.timedOnly && isColdSkillTap) {
        const entries = pool.filter(tlCoreVariantAppliesNs);
        if (entries.length) {
          const idxOf = new Map();
          for (let i = 0; i < c.variants.length; i++) idxOf.set(c.variants[i], i);
          const idx = (v) => (idxOf.has(v) ? idxOf.get(v) : 0);
          entries.sort((a, b) => tlCoreScSize(a) - tlCoreScSize(b)
            || ((b.hm || []).length - (a.hm || []).length)
            || (idx(a) - idx(b)));
          const pick = entries[0];
          this._noteOnce(`pick-ns-entry|${c.key}`, 'info',
            `${c.name} 的「skill」冷启动按“进入型变体优先”选中 ${pick.a}${pick.p ? ' ' + pick.p : ''}`);
          return pick;
        }
      }
    }
    // v0.26 / P3 丝柯克特殊 Q（七相一闪 → BurstExtinction，数据 al=41）：特殊 Q 的 sc 含自身 ef 施加的
    // `skirk-burst-extinction-anim`(57)+`skirk-burst-extinction`(56)，起手前严格 sc 匹配不可达；而普通 Q 的 sc=[] 会匹配
    // 但被 pr `[1,59]` 禁用 → 旧逻辑选中普通 Q 后在 _checkActionStart 被拒（qReady 却因 _variantIsSpecialQNoGate 报 true，
    // 即「q-ready=true 但按 Q 被拒」）。gcsim skirk.go:132-143 + burst.go:45-50：七相中 Q 走 BurstExtinction（不看 SS>=50；
    // Q CD 仍生效）。本兜底仅在 burst 且「存在特殊 Q 候选（状态上下文已出现、未被 pr 禁用）+ 所有 sc 可匹配的非特殊候选
    // 都被 pr 禁用」时生效；全表扫描当前真实数据仅丝柯克命中（burst al=41、sc=[[59,56,57]]、无 pr、sr 引蛇之狡谋），
    // 其他角色与普通 Q 逐字不变。
    if (action === 'burst') {
      const specials = pool.filter((v) => this._variantIsSpecialQNoGate(v, c)
        && this._specialQStateActive(v, stateIdx) && !this._variantForbidden(v, stateIdx));
      if (specials.length) {
        const normalOk = pool.some((v) => !this._variantIsSpecialQNoGate(v, c)
          && this._scScore(v.sc, stateIdx) >= 0 && !this._variantForbidden(v, stateIdx));
        if (!normalOk) {
          this._noteOnce(`pick-special-q|${c.key}`, 'info',
            `${c.name} 在特殊状态下按 Q → 按源码选特殊 Q 变体（BurstExtinction/无 SS 门槛；Q CD 仍生效）`);
          return specials[0];
        }
      }
    }
    // v0.27 / P1：charge 多变的冷态并列 tie-break → TL_CHARGE_HOLD.primaryAl（actions.csv 的 `charge_direct` 冷态默认重击；
    // 一斗 al=131 / 赛诺 al=63 / 流浪者 al=69 / 玛拉妮 al=113 等旧逻辑按文件首候选会选到 skill 后/after_n1 变体）。
    // v0.28 / C2：maxCasts 行重按次数用尽（count >= maxCasts-1）→ 排除白名单重按变体（回落进入型/收点型）。
    // 仅影响带 maxCasts 的行（迪卢克/闲云/迪希雅领域）；其余角色/动作不变。
    if (action === 'skill') {
      const mr = this._eRecastMaxCastsRow(c);
      if (mr) {
        const mneed = Array.isArray(mr.statuses) ? mr.statuses : (mr.status ? [mr.status] : []);
        const mactive = mneed.length && mneed.every((k) => this._statusActive(c, k));
        const mmax = Number(mr.maxCasts) | 0;
        if (mactive && mmax > 0 && ((c.eRecastCastCount | 0) >= (mmax - 1))) {
          const mwl = Array.isArray(mr.variants) ? mr.variants.map(Number) : [];
          const left = pool.filter((x) => !mwl.some((al) => al === (x.al | 0)));
          if (left.length) pool = left;
        }
      }
    }
    const chargePrimaryAl = action === 'charge' ? this._chargePrimaryAl(c) : null;
    let best = null, bestScore = -1, tie = 0;
    for (const v of pool) {
      const sc = this._scScore(v.sc, stateIdx);
      if (sc < 0) continue;
      if (sc > bestScore) { best = v; bestScore = sc; tie = 1; }
      else if (sc === bestScore) {
        tie++;
        // 只对“数据原生变体”做 tie-break；命座 added_variant 可能同名 al 且带 stm/字段覆盖（如玛薇卡 C1 新增 al=99 sc=[]），
        // 不能盖掉命座差分已替换的默认变体（否则 C1 重击体力覆盖 20→0 失效）。
        if (chargePrimaryAl !== null && !v.added && (v.al | 0) === chargePrimaryAl && (best.al | 0) !== chargePrimaryAl) best = v;
      }
    }
    if (!best) {
      // 所有候选都被状态集过滤掉了：退回第一个候选，保底能出动作
      best = pool[0];
      this._noteOnce(`pick-fallback|${c.key}|${action}`, 'warn',
        `${c.name} 的「${action}」没有匹配当前状态集（status_contexts）的变体，已退回第一个候选帧表`);
    }
    if (tie > 1) {
      this._noteOnce(`pick-ambiguous|${c.key}|${action}|${intent.p || ''}|${wantNi}`, 'info',
        chargePrimaryAl !== null && best && (best.al | 0) === chargePrimaryAl
          ? `${c.name} 的「${action}${intent.p ? ' ' + intent.p : ''}」有 ${tie} 个同样具体的状态集候选，已按冷态主变体（charge_direct，al=${chargePrimaryAl}）选取`
          : `${c.name} 的「${action}${intent.p ? ' ' + intent.p : ''}」有 ${tie} 个同样具体的状态集候选，已取文件中靠前者（ambiguous）`);
    }
    return best;
  }

  /** v0.27 / P1：该角色 LMB 重击的冷态主变体 al（TL_CHARGE_HOLD.primaryAl；无表返回 null）。 */
  _chargePrimaryAl(c) {
    if (!c) return null;
    const tab = this._chargeHoldTable(c);
    const al = tab ? Number(tab.primaryAl) : NaN;
    return isFinite(al) ? al : null;
  }

  /** v0.29：当前可观测的“上一动作”token（只依赖截止当帧的输入历史，不看未来输入）。 */
  _prevActionToken(c) {
    const a = c.lastActionA || '';
    if (!a) return 'none';
    if (a === 'skill') return 'skill' + ((c.lastActionHoldTier | 0) > 0 ? (c.lastActionHoldTier | 0) : 0);
    return a;
  }

  /** v0.29：pv（past-action predicate）匹配；token 语义见 gen 文件头 PV_RULES：
   *  'attack' 命中任意普攻；'attack#N' / 'attack#N+' 命中连续第 N / ≥N 个普攻（截至上一动作，含上一动作）；
   *  其余（none/skill0-2/burst/charge/aim/jump/dash/walk/low_plunge/high_plunge/glide/drop）精确匹配。 */
  _pvMatches(pv, token, streak, activeToken) {
    if (!Array.isArray(pv) || !pv.length) return false;
    for (const t of pv) {
      const s = String(t || '');
      // v0.30：`active:<state>` = CA 起手时前一动画是否仍在执行（gcsim mualani/charge.go:28-34 CurrentState()）。
      // 仅当调用方给出 activeToken 时参与匹配；旧 pv 规则不含该前缀 → 行为不变。
      if (s.startsWith('active:')) {
        if (activeToken && s === activeToken) return true;
        continue;
      }
      if (s === token) return true;
      if (token === 'attack' && s.startsWith('attack#')) {
        const m = /^attack#(\d+)(\+?)$/.exec(s);
        if (!m) continue;
        const n = Number(m[1]) | 0;
        if (m[2] === '+') { if ((streak | 0) >= n) return true; }
        else if ((streak | 0) === n) return true;
      }
    }
    return false;
  }

  /** v0.30/v4.2：gcsim CurrentState() 等价物（用于 pv 的 active:* 判定；只读已发生动作/当前帧）。
   *  - 当前动作仍在执行（c.action 未 done）→ active:<该动作类型>（gcsim: 新动作函数内 CurrentState = 旧动画 state）；
   *  - 同帧以 cancel 结束前一动作（取消窗口替换；`_endAction` 记 lastActionEnd）→ active:<被取消动作类型>；
   *  - 其它（无动作 / 前一动作自然结束 / 换人 / 受击打断）→ active:none（gcsim Idle → windup 13）。
   * 状态映射：attack/charge/skill/burst/aim 原样；low_plunge/high_plunge → plunge（均不在 windup-13 集合 → windup 0）。 */
  _activeStateToken(c) {
    if (!c) return 'active:none';
    const kindOf = (a) => {
      switch (a) {
        case 'attack': return 'attack';
        case 'charge': return 'charge';
        case 'skill': return 'skill';
        case 'burst': return 'burst';
        case 'aim': return 'aim';
        case 'low_plunge': case 'high_plunge': return 'plunge';
        case 'dash': return 'dash';
        case 'jump': return 'jump';
        case 'walk': return 'walk';
        case 'swap': return 'swap';
        default: return 'none';
      }
    };
    if (c.action && !c.action.done) return 'active:' + kindOf(c.action.a);
    const le = c.lastActionEnd;
    // v0.30：锚点帧（长按结算/缓冲放行的 `_startAction` 会把 anchorFrame 暂存在 `_pickAnchor`；其余=当前帧）。
    // 上一动作在此锚点帧被 cancel 替换（取消窗口）→ 该动画仍算“执行中”（gcsim action 函数内 CurrentState=旧 state）。
    const anchor = (this._pickAnchor === undefined || this._pickAnchor === null) ? this._frame : this._pickAnchor;
    if (le && le.frame === anchor && le.reason === 'cancel') return 'active:' + kindOf(le.a);
    return 'active:none';
  }

  _statusIndexSet(c) {
    const set = new Set();
    for (const [key, st] of c.statuses) {
      if (st && st.endFrame !== null && st.endFrame <= this._frame) continue;
      const idx = this._statusKeyIndex.get(key);
      if (idx !== undefined) set.add(idx);
    }
    return set;
  }

  /** status_contexts 打分：候选的某个状态集 ⊆ 当前状态集 → 该集合大小；都不满足返回 -1 */
  _scScore(sc, stateIdx) {
    if (!sc || !sc.length) return 0;
    let best = -1;
    for (const one of sc) {
      if (!Array.isArray(one)) continue;
      let okAll = true;
      for (const idx of one) { if (!stateIdx.has(idx)) { okAll = false; break; } }
      if (okAll) best = Math.max(best, one.length);
    }
    return best;
  }

  _variantKey(v, ni) {
    return `${v.c || ''}|${v.a}|${v.p || 'tap'}|ni${ni | 0}`;
  }

  /**
   * v0.21 / Q78：动作能否真正起手的**只读预检**（无副作用；与 _startAction 的门槛完全同口径）：
   * 无变体 / 多充能 E 无充能 / 特殊 Q 的 Q CD 与能量兜底 / pr 状态禁用与能量门槛 / pr 资源下限 / 兹白特殊 E 门槛。
   * 返回 { pick, intent } 或 null。silent=true 时不写 WorldNote（给“普攻立即取消”的
   * 探测用法，避免无效按键提前产生诊断；真正的拒绝诊断仍由随后的 _startAction 写）。
   * 抽出来的目的：普通攻击进行中收到 E/Q/跳跃/冲刺/下落时，必须先确认“这次按键真的能起手”才能取消普攻
   * （无效输入不取消普攻，用户口径 4）。
   */
  _checkActionStart(c, intent, silent) {
    const note = (tag, level, text) => { if (!silent) this._noteOnce(tag, level, text); };
    let pick = this._pickVariant(c, intent);
    if (!pick && intent.action === 'attack') {
      // 旧 _startAction 行为：attack 找不到变体时连段计数归零（连段回退到首段再试）
      c.normalCounter = 0;
      const retry = Object.assign({}, intent, { ni: 1 });
      pick = this._pickVariant(c, retry);
      if (pick) intent = retry;
    }
    if (!pick) {
      note(`no-variant|${c.key}|${intent.action}`, 'warn',
        `${c.name} 没有可用的「${intent.action}」时序帧表，本次输入被忽略（无时序数据）`);
      return null;
    }
    const v = pick;
    // P4c：多充能技能没有可用充能时拒绝（按键 / 缓冲放行路径已按 eCdLeftSec 校验，这里是兜底）
    if (v.a === 'skill') {
      const cc = c.cdCharges && c.cdCharges.E;
      if (cc && cc.max > 1 && cc.left <= 0) {
        // v0.28 / C5：瓦雷莎 NS 内 freeSkill 的免费 E 不消耗充能、也不看剩余充能（varesa.go:62-65 + skill.go:72-78）
        const er = this._eRecastCdBypassRow(c, v);
        const freeOk = !!(er && er.freeFirst && c.varesa && c.varesa.freeSkill && this._statusActive(c, er.statuses && er.statuses[0]));
        if (!freeOk) {
          note(`no-charge|${c.key}`, 'info',
            `${c.name} 的 E 当前没有可用充能，本次输入被忽略`);
          return null;
        }
      }
    }
    // v0.29 / E 重按：特殊 E / 重放变体自身 CD（specialCdFrames 或 recastCdFrames）未就绪 → 拒绝。
    // 按键层只在 E CD>0 时走 _eRecastIntent；E CD 已回满（==0）但处于赛诺 burst/revelation（special 180f）
    // 或菲谢尔 Oz 在场（recast 92f）时不会经过那里 → 这里按同一就绪帧兜底（gcsim ActionReady 的 CD 检查）。
    if (v.a === 'skill') {
      const er = this._eRecastCdBypassRow(c, v);
      const scd = (Number(er && er.specialCdFrames) | 0) || (Number(er && er.recastCdFrames) | 0);
      if (er && (scd > 0 || er.recastCdStatus) && this._frame < this._eRecastReadyAt(c, er)) {
        note(`special-cd|${c.key}|${scd || 92}`, 'info',
          `${c.name} 的特殊 E 仍在冷却中（就绪帧 ${this._eRecastReadyAt(c, er)}），本次输入被忽略`);
        return null;
      }
    }
    // v0.30 / 基尼奇：放炮（requiresFullNsPoints 行）要求 NS 点数 == 20（skill.go:52-58；不足按源码 error 拒绝）。
    // 正常 NS 内 E CD 恒 >0（29+1080=1109），按键层已由 _eRecastIntent 拦下；这里兜底 E CD==0（被重置等）路径。
    if (v.a === 'skill') {
      const erp = this._eRecastCdBypassRow(c, v);
      if (erp && erp.requiresFullNsPoints && !this._kinichPointsFull(c)) {
        const kcfg = (tlCoreNsValueRule(c) || {}).kinichPoints || {};
        const pts = (c.kinich && (Number(c.kinich.pts) || 0)) || 0;
        note(`ns-points|${c.key}|${v.al}`, 'info',
          `${c.name} 的放炮需要满夜魂点数（${Number(kcfg.max) || 20}），当前 ${pts}，本次输入被忽略`);
        return null;
      }
    }
    // P3 v1 补充（用户口径 5）：特殊 Q 的 q-ready 恒真**只影响条件识别** —— 实际执行 Q 时引擎仍按
    // Q CD / 能量拒绝（拒绝时同样不产生 ActionStart / CooldownStart，_press / _canReleaseBuffer 的 Q 前置
    // 门槛用的是 qReady，会被特殊 Q 恒真绕过，所以这里必须有独立兜底）：
    //  - Q CD：独立兜底（特殊 Q 变体可能没有 pr，不能指望下面的 pr 检查）；
    //  - 能量：v.pr 的 [0,n] 检查只对有 pr 的变体生效，这里按 qReady 普通路径同口径补角色级 bcost 兜底。
    if (intent.action === 'burst') {
      if (this._frame < c.cd.Q) {
        note(`q-cd|${c.key}`, 'info',
          `${c.name} 的 Q 仍在冷却中（特殊 Q 的 q-ready 恒真只影响条件识别），本次输入被忽略`);
        return null;
      }
      if (c.energyMax > 0) {
        const need = this._variantEnergyMin(v);
        const req = (need === null) ? c.burstCost : need;
        if (c.energy + 1e-6 < req) {
          note(`q-energy|${c.key}|${req}`, 'info',
            `${c.name} 的 Q 需要能量 ≥${req}，当前 ${c.energy.toFixed(1)}（特殊 Q 的 q-ready 恒真只影响条件识别），本次输入被忽略`);
          return null;
        }
      }
    }
    // P4c / §2.3：动作可用性门槛（preconditions）—— 状态禁用 + 能量门槛。
    // 拒绝时**不产生 ActionStart / CooldownStart**（调度器的 E/Q 校验已通过，这里是最终门槛）。
    if (Array.isArray(v.pr) && v.pr.length) {
      const stateIdx = this._statusIndexSet(c);
      for (const p of v.pr) {
        if (!Array.isArray(p) || (Number(p[0]) | 0) !== 1) continue;
        const idx = Number(p[1]);
        if (!isFinite(idx) || !stateIdx.has(idx)) continue;
        const stKey = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS) && TL_STATUS_KEYS[idx]) || `status#${idx}`;
        const stName = (this._statusMeta && this._statusMeta[stKey] && this._statusMeta[stKey].n) || stKey;
        note(`pr-forbid|${c.key}|${v.a}|${idx}`, 'info',
          `${c.name} 的「${v.a}」在「${stName}」状态下不可用（数据 preconditions.status.forbid，已拒绝本次输入）`);
        return null;
      }
      const need = this._variantEnergyMin(v);
      if (need !== null && c.energyMax > 0 && c.energy + 1e-6 < need) {
        note(`pr-energy|${c.key}|${v.a}|${need}`, 'info',
          `${c.name} 的「${v.a}」需要能量 ≥${need}（特殊 Q 门槛），当前 ${c.energy.toFixed(1)}，已拒绝本次输入`);
        return null;
      }
      // P3 v1 / §2.3：资源下限门槛 [2,resIdx,min]。未建模资源 → 视为不生效（跳过并写一次 WorldNote，
      // 不得锁死动作）；不足 → 拒绝（不产生 ActionStart/CD，写一次 WorldNote）。
      for (const rq of this._variantResourceNeeds(v, c)) {
        if (!rq.modeled) {
          note(`pr-res-unmodeled|${c.key}|${v.a}|${rq.resIdx}`, 'info',
            `${c.name} 的「${v.a}」有特殊资源门槛（${rq.zh} ≥${rq.min}）但该资源未建模：门槛已跳过（不锁死动作）`);
          continue;
        }
        if ((rq.value + 1e-6) < rq.min) {
          note(`pr-res|${c.key}|${v.a}|${rq.resIdx}|${rq.min}`, 'info',
            `${c.name} 的「${v.a}」需要 ${rq.zh} ≥${rq.min}（当前 ${rq.value}，特殊资源门槛），已拒绝本次输入`);
          return null;
        }
      }
    }
    // P3 Wave2 / 兹白源码规则（zibai.go:73-82 ActionReady）：模式内 E（灵驹飞踏）需要时隙浮光 ≥70，
    // 否则 gcsim 返回 InsufficientStamina、E 完全放不出。数据里的 pr [2,3,70] 只落在“观测到该前置条件”的
    // 1 个特殊 E 变体上（其余模式内 skill 变体没有 pr）；若只靠数据 pr，模式内未激活 zibai-a1 时选中的变体
    // 会绕过门槛 → 这里按源码规则补齐同一门槛。顺序上先走数据 pr：数据已拒绝时不会到达这里（不重复拒绝）。
    if (intent.action === 'skill') {
      const zr = tlCoreSpecialResourceRule(c);
      if (zr && zr.kind === 'zibai' && this._statusActive(c, zr.modeStatusKey)) {
        const rv = c.res && c.res[zr.radianceRes];
        if (rv && (rv.value + 1e-6) < zr.strideCost) {
          note(`zibai-stride-gate|${c.key}|${zr.strideCost}`, 'info',
            `${c.name} 的「E（灵驹飞踏）」需要 ${this._resDisplayName(rv.i, zr.radianceRes)} ≥${zr.strideCost}，` +
            `当前 ${rv.value}（模式内特殊 E，gcsim zibai.go:73-82 ActionReady），已拒绝本次输入`);
          return null;
        }
      }
      // v0.26 / P3 菈乌玛源码规则（lauma/skill.go:109-112）：长按 E 起手要求 Dew()>0（至少 1 枚草露）。
      // 草露由月辉反应驱动获取（OnLunarBloom 149f 窗口、每 146f +1、上限 3），默认 0 → 未获取前点按 E 可用、
      // 长按 E 被拒（gcsim 返回 error，不产生 ActionStart/CooldownStart）；**Q 无草露门槛**（lauma/burst.go:45-70
      // 不看 Dew），故 Q 可用性/动作不因草露变化。Dew()=verdantDew+moonridgeDew；本引擎只建模 verdant_dew
      //（月露未建模，登记近似）。资源未建模（fixture/旧数据）→ 跳过门槛，不锁死动作。
      const lr = tlCoreSpecialResourceRule(c);
      const isHoldSkill = (Number(intent.holdTier) | 0) > 0
        || /(?:^|[&;])hold=[12](?:[&;]|$)/.test(String(v.p || ''));
      if (lr && lr.kind === 'lauma' && isHoldSkill) {
        const rv = c.res && c.res[lr.dewRes];
        // v0.43-5 / A9：gcsim Dew() = verdantDew + moonridgeDew（玩家级共享池）；门槛读总池而非仅 verdant 镜像。
        const dewNow = this._dewTotal();
        if (rv && (dewNow + 1e-6) < lr.holdGateMin) {
          note(`lauma-dew-gate|${c.key}|${lr.holdGateMin}`, 'info',
            `${c.name} 的长按 E 需要 ${this._resDisplayName(rv.i, lr.dewRes)} ≥${lr.holdGateMin}，` +
            `当前 ${dewNow}（草露由月辉反应获取；gcsim lauma/skill.go:109-112 无草露时报错），已拒绝本次输入`);
          return null;
        }
      }
    }
    return { pick, intent };
  }

  /**
   * @param {object} c 角色
   * @param {object} intent 意图（_intentFor 的结果）
   * @param {{key?:string,pressFrame?:number|null,releaseFrame?:number|null}} [input]
   *   v0.20 / Q77：这次动作由哪次按键输入产生（真实接收帧，游戏侧 60fps）。只由真正放行动作的调用方传。
   */
  _startAction(c, intent, input, opts) {
    if (!c) return false;
    // D16/R-H15：动作轴不变量 —— 只有前台角色能执行动作，且同一角色同时只能有一个动作。
    // 历史缺陷（换人时把预输入放行）会在这里被兜住，不允许“换人与普攻同时执行”“后台角色继续执行动作”。
    if (c !== this.chars[this._foregroundSlot]) {
      this._noteOnce(`bg-action|${c.key}`, 'warn',
        `${c.name} 处于后台，不能开始动作（已忽略这次输入；后台角色不会继续执行动作）`);
      return false;
    }
    if (c.action) {
      this._noteOnce(`busy-action|${c.key}`, 'warn',
        `${c.name} 已经在执行「${c.action.a}」，不能同时开始第二个动作（已忽略）`);
      return false;
    }
    // R-H15：换人段内 / 本帧还有换人输入未处理时不得开始动作（同帧竞态兜底）
    if (this._swapPending || this._swapInputPendingNow()) return false;
    // v0.39：夏洛蒂静默移动只属于本次 E 长按结算（tap 非最大档 / hold=1 满档）；
    // 其它真正的新动作开始前先收掉静默状态与慢速区间（若还有残留；新动作自身的移动预输入规则照旧）。
    const keepCharlotteHold = !!(opts && opts.holdCtx && intent && intent.action === 'skill'
      && this._charlotteHold && this._charlotteHold.charKey === c.key && this._isCharlotteChar(c));
    if (this._charlotteHold && this._charlotteHold.charKey === c.key && !keepCharlotteHold) {
      this._abortCharlotteHold(c, 'action-start');
    }
    // v0.29：长按动态阶段的排期参数（仅长按结算 / 缓冲放行传入；普通起手全为默认值，行为不变）
    //  anchorFrame  S：动作锚点（正常=当前帧；长按=真实按下帧 P；缓冲放行=放行帧 S）
    //  originFrame  P：真实按下帧（按住时长/entry 的起点；默认=锚点）
    //  entry：该档阶段进入帧（从 P 起）；hit/effect/energy/particle/resource 等早于 P+entry 时 clamp 到 entry 帧
    //  releaseFrame R（仅非最大档）：松开帧；cancel 窗口 f 表与 al clamp 到 ≥R；shift = max(0, R − max(S, P + max(entry, F)))
    //  nonMax：非最大档 → 启用 shift 与 cancel clamp；否则（最大档/重击）shift=0、cancel 不 clamp
    //  holdCtx：长按阶段上下文（用于运行时算共同效果与区分事件 F；见 _holdStageFx）
    //  emitFrame：ActionStart 的事件帧（长按=锚点帧，可在当前帧之前 → 补发）
    const o = opts || {};
    const oAnchor = (o.anchorFrame === undefined || o.anchorFrame === null) ? this._frame : Math.max(0, Math.round(Number(o.anchorFrame) || 0));
    // v0.31：短重击（generic LMB 释放锚定）的事件锚点=松开帧 R，而 windup 状态锚点=动作起点 S（按下帧 / 缓冲放行取消帧）：
    // `_activeStateToken` 以该锚点比较 `lastActionEnd.frame` / 当前 c.action。其它动作不传 → 与 oAnchor 相同，逐字不变。
    const oStateAnchor = (o.stateAnchorFrame === undefined || o.stateAnchorFrame === null) ? null : Math.max(0, Math.round(Number(o.stateAnchorFrame) || 0));
    // v0.36 q-invuln-swap（口径 B）：目标 Q 的动画段在 to_swap 自然结束后，残留无敌尾仍到 al；
    // 若本动作在残留尾内接管（含 to_swap 同帧的预输入放行、to_swap 之后手动起手），残留无敌在这一帧提前结束。
    if (Number(c.invincibleTailUntil) > oAnchor) {
      c.invincibleUntil = Math.min(c.invincibleUntil, Math.max(0, oAnchor));
    }
    c.invincibleTailUntil = 0;
    const oOrigin = (o.originFrame === undefined || o.originFrame === null) ? oAnchor : Math.max(0, Math.round(Number(o.originFrame) || 0));
    const oEntry = Math.max(0, Math.round(Number(o.entry) || 0));
    const oEntryFrame = oOrigin + oEntry;
    const oRelease = (o.releaseFrame === undefined || o.releaseFrame === null) ? null : Math.max(0, Math.round(Number(o.releaseFrame) || 0));
    const oNonMax = !!o.nonMax;
    const oEmitFrame = (o.emitFrame === undefined || o.emitFrame === null) ? oAnchor : Math.max(0, Math.round(Number(o.emitFrame) || 0));
    // v0.39 / 爱可菲 E 专用：延迟 d 只加在 raw offset ≥22 的动作事件上；effectAdd(0)→S+1 不动。
    // 不走 v0.29 的 entry clamp / F 公式；CD 也按同一 d 推迟（封顶 31），并由调用方在需要时取消 hit/particle。
    const oV039 = !!o.v039Escoffier;
    const oV039D = oV039 ? Math.max(0, Math.round(Number(o.v039Delay) || 0)) : 0;
    const oV039Impromptu = oV039 && !!o.v039Impromptu;
    let oShift = Math.max(0, Math.round(Number(o.shift) || 0));
    let oCommon = (o.commonFx instanceof Set) ? o.commonFx : null;
    // cancel 窗口下限（相对锚点 S）：非最大档 = R − S（松开帧；预输入更久时 S 更晚 → 下限更小）
    const oCancelFloor = (oNonMax && oRelease !== null) ? Math.max(0, oRelease - oAnchor) : 0;
    const commonOf = (offset, sid) => !!(oCommon && sid !== undefined && sid !== null
      && oCommon.has(String(sid) + '|' + String(Number(offset) || 0)));
    // v0.29 事件帧：
    //  - 共同效果（effectAdd 且 key|start ∈ holdCommon）：固定锚点 S + queueFrame(offset)（不 shift、不受 entry 推迟）；
    //  - CD 起：永不因 entry clamp（非最大档纯 shift；最大档自然 offset）；
    //  - 其余（hitLaunch/hit/非共同 effectAdd/energy/particleDrop/resource/rx…）：S + queueFrame(offset) + shift，
    //    仍早于 P+entry 时 clamp 到 P+entry（规则 A：首 hitmark/效果等早于进入时间 → 推迟到 entry）。
    const recEvFrame = (offset, kind, sid) => {
      const qf = tlCoreQueueFrame(offset);
      if (oV039) {
        const raw = Number(offset) || 0;
        return oAnchor + qf + (raw >= TL_V039_ESCOFFIER.delayFromFrames ? oV039D : 0);
      }
      if (kind === 'effectAdd' && commonOf(offset, sid)) return oAnchor + qf;
      const f = oAnchor + qf + oShift;
      if (kind === 'cooldown') return f;
      return Math.max(oEntryFrame, f);
    };
    // 允许“过去帧”事件（共同效果@起手 / CD offset<entry / 首事件前 hitLaunch 等）：
    // 低于当前帧的事件不放进 _sched（advanceTo 只会向未来走），统一收集后按帧升序补跑（时钟临时回拨到该帧）。
    const pastEvents = [];
    const schedEv = (offset, kind, data, own, sid) => {
      const frame = recEvFrame(offset, kind, sid);
      if (frame < this._frame) {
        const ev = { frame, tMs: tlCoreMsOf(frame), seq: this._seq++, phase: 0, kind, data: data || {}, dead: false, done: false };
        pastEvents.push(ev);
        return ev;
      }
      return this._schedule(frame, kind, data, own);
    };
    // v0.34 / 莉奈娅：recast 窗口内 E / LMB 族在真正起手处归一为 skillRecast（源码 Skill()/Attack() 同一分支）。
    // 必须在 _checkActionStart/_pickVariant 之前；不改变按下时用于缓冲解锁的按键槽位。
    intent = this._linneaNormalizeIntent(c, intent);
    // v0.35：Freminet 在 Pers 满4层时 LMB 也进入 detonateSkill（Attack() 直接 return，State=skill/al59）。
    if (intent && intent.action === 'attack' && this._v035GapIs(c, '菲米尼', 'freminet')
      && this._v035GapFreminetStacks(c) >= 4) {
      intent = Object.assign({}, intent, {
        action: 'skill', p: '', ni: 0, holdTier: 0,
        v035FromAttack: true,
      });
    }
    // R-A9：持续冲刺中开始其它动作（非冲刺）→ 冲刺结束（后摇按移动处理，不再额外扣体力）
    if (c && c.sprint && c.sprint.active && intent && intent.action !== 'dash') this._endSprint(c, 'action');
    // v0.21 / Q78：起手门槛抽成只读预检（_checkActionStart），供“普攻立即取消”路径先确认能否真正起手；
    // _startAction 的拒绝行为 / 顺序 / 诊断文字完全不变。
    // v0.30：把本次动作锚点（正常=当前帧；长按/缓冲可达更早的取消帧）暂存给 `_activeStateToken` 判定
    // 玛拉妮重击 windup（同帧 cancel 替换 / 锚定到被取消动作的取消帧 → 前一动画仍在执行）。只读已发生动作。
    this._pickAnchor = (oStateAnchor === null ? oAnchor : oStateAnchor);
    // v0.37：凝光随机变体只在真实提交预检时抽签；预输入peek/其它只读 _pickVariant 不消耗。
    this._v037NingguangCommit = true;
    let gate;
    try { gate = this._checkActionStart(c, intent, false); }
    finally { this._v037NingguangCommit = false; }
    this._pickAnchor = null;
    if (!gate) return false;
    intent = gate.intent;
    const v = gate.pick;
    // v0.29：长按档的区分事件 F 与共同效果（运行时按当前状态/已选变体判定；tap/基础档 entry=0 时 shift 锚点取 A=F）。
    const holdCtx = (o.holdCtx && typeof o.holdCtx === 'object') ? o.holdCtx : null;
    if (holdCtx) {
      const fx = this._holdStageFx(c, holdCtx, v);
      oCommon = fx.common;
      if (oNonMax) {
        const A = Math.max(oEntry, fx.F);
        oShift = Math.max(0, (oRelease === null ? this._frame : oRelease) - Math.max(oAnchor, oOrigin + A));
      }
    }
    // v0.26 / P1-6：本次 E 是否是“重按/退出型”变体（菲米尼 al=55 / 杜林 al=83 / 奥黛塔 al=76；触发状态此时仍激活）。
    // 用于：①奥黛塔 special 充能就绪帧；②跳过 T10 兄弟变体 CD 补登（重按变体 cd=[] 是源码语义，不另计 E CD）。
    const eRecastRow = this._eRecastCdBypassRow(c, v);
    // v0.28 / C5：瓦雷莎 NS 内首个 E 免费（varesa.go:84-90 进 NS 置 freeSkill；skill.go:72-78 免费 E 不 SetCD/不发粒子）
    let varesaFreeE = false;
    if (eRecastRow && eRecastRow.freeFirst) {
      const vst = this._varesaState(c);
      const vns = Array.isArray(eRecastRow.statuses) && eRecastRow.statuses.length
        && eRecastRow.statuses.every((k) => this._statusActive(c, k));
      varesaFreeE = !!(vst.freeSkill && vns);
      vst.freeSkill = false;
    }
    // v0.27 / P1：maxCasts 行（迪卢克 e-window / 闲云 cloud-transmogrification，源码 3 次上限）维护“已重按次数”：
    // 起手时触发状态已激活 → +1（本次为第 N 次重按）；未激活（进入型 E）→ 归零。必须在 effectAdd / removeOnSkillRecast 之前
    // 判定（源码 eCounter/skillCounter 在 Skill() 内先递增；本动作 ef 尚未施加）。
    {
      // v0.28 / C1：只对 E（skill）起手维护；Q/其它动作不得改动计数（否则迪希雅 Q 起手会把领域重按计数清零）。
      if (intent.action === 'skill') {
        const maxRow = this._eRecastMaxCastsRow(c);
        if (maxRow) {
          const need = Array.isArray(maxRow.statuses) ? maxRow.statuses : (maxRow.status ? [maxRow.status] : []);
          const wl = Array.isArray(maxRow.variants) ? maxRow.variants.map(Number) : [];
          const active = need.length && need.every((k) => this._statusActive(c, k));
          const isRecast = active && wl.some((al) => al === Number(v.al));
          // 只有“本轮 maxCasts 行的重按变体”才 +1；其它行（如迪希雅 Q 内 E=al27）不改计数；
          // 进入型/收点型（非重按变体）→ 归零（迪希雅 needPickup 重放置 = hasRecastSkill=false）。
          const isOtherRow = !!(eRecastRow && eRecastRow !== maxRow);
          if (isRecast) c.eRecastCastCount = (c.eRecastCastCount | 0) + 1;
          else if (!isOtherRow) c.eRecastCastCount = 0;
        }
      }
    }
    // v0.22 BUG 修复：任何**非普攻**动作真正开始（E/Q/重击/瞄准/下落/冲刺/跳跃/移动…）都重置普攻连段计数器。
    // 旧实现只在普攻超时（R-A1，+60 帧）与“找不到普攻变体”时归零，于是 N1→E 后下一发普攻会取 N2/N3（“E 后接 N3”）。
    // 只有在动作**真正起手**（已通过 _checkActionStart 的全部门槛）时才重置：无效输入 / CD 中的 E / Q 未就绪 /
    // 缓冲中的中间态都不会走到这里，连段语义不受影响。普攻自然结束、普攻被普攻/重击/瞄准/移动取消仍保持连段。
    // v0.30：姿态普攻 keepNormalCounter（基尼奇 NS Loop Shot）需保留起手前 normalCounter（NS 内不推进 NormalCounter）。
    const prevNormalCounter = c.normalCounter | 0;
    // v0.34 / 莉奈娅：Skill()/skillRecast() 与 Attack()→skillRecast() 均不触碰 NormalCounter
    // （attack.go:33-37 先于 AdvanceNormalIndex 直接 return；linnea/skill.go Skill/skillRecast 不写该字段）。
    const linneaKeepCounter = this._linneaIsChar(c) && intent.action === 'skill';
    if (intent.action !== 'attack' && !linneaKeepCounter) c.normalCounter = 0;
    // 记录“上一个真正的动作”（玛拉妮冲浪跳的 -14 点按源码要求“前一个动作是冲刺”；见 _ruleNsOnActionStart）。
    const prevAction = c.lastActionA || '';
    c.lastActionA = intent.action;
    // v0.29：同步记录“上一动作”的 E 长按档与连续普攻数（供下一次 _pickVariant 的 pv 谓词；只依赖已发生的输入）。
    c.lastActionHoldTier = intent.action === 'skill' ? (intent.holdTier | 0) : 0;
    c.lastAttackStreak = intent.action === 'attack' ? (prevAction === 'attack' ? ((c.lastAttackStreak | 0) + 1) : 1) : 0;
    // v4.2：姿态独立序号（妮露 skillStep）。普攻起手递增的是姿态规则选择的那个计数器（而非 lastAttackStreak）；
    // 非普攻不清零（冲刺/跳跃不断舞步），仅在 E 起手（resetSeqOnSkill）与换人时归 0。
    if (intent.action === 'attack' && intent.stanceSeqCounterKey) {
      const ck = String(intent.stanceSeqCounterKey);
      c[ck] = (Number(c[ck]) | 0) + 1;
    }
    if (intent.action === 'skill') {
      const cNames = [String(c.key || ''), String(c.name || '')];
      for (const sr of tlCoreStanceAttackRows()) {
        if (!sr || !sr.resetSeqOnSkill || typeof sr.seqCounterKey !== 'string' || !sr.seqCounterKey) continue;
        const srChars = Array.isArray(sr.chars) ? sr.chars : (sr.c ? [sr.c] : []);
        if (srChars.some((x) => cNames.indexOf(String(x)) >= 0)) c[sr.seqCounterKey] = 0;
      }
    }
    // v0.37 / 闲云 Q 增强 Jump：gcsim stam.go:116-146 的 AirborneXianyun 泛用分支（AnimationLength 60，
    // low/high 可取消帧按武器类 4/8 或 5/9）；必须在起手时 buff 已激活，且只对 A 的可证真实角色或 B 外推目标启用。
    const xianyunJumpProfile = (intent.action === 'jump' && this._statusActive(c, TL_XIANYUN_ASSIST_STATUS)
      && this._xianyunEnhancedJumpEnabled(c, { a: 'jump', al: v.al | 0, cq: v.cq | 0 }))
      ? this._xianyunJumpProfile(c) : null;
    const rec = {
      // v0.29：姿态内普攻用 intent.stanceAttackNi（= 姿态内序号 idx+1）推进 rec.ni / normalCounter；其它普攻仍取 v.ni。
      a: intent.action, p: v.p || '', ni: intent.action === 'attack' ? Math.max(1, (intent.stanceAttackNi | 0) || (v.ni | 0)) : 0,
      v, startFrame: oAnchor,
      // v0.39 / 爱可菲：本动作的 ≥22 事件统一延迟（d=0/22..30/31）与“即兴无命中”标记；供 _hitmarkInfo 等只读口径使用。
      v039Delay: oV039D, v039Impromptu: oV039Impromptu,
      al: xianyunJumpProfile ? Math.max(TL_XIANYUN_JUMP_LENGTH + oShift, oCancelFloor)
        : Math.max(1, (v.al | 0) + oShift + oV039D, oCancelFloor),
      cq: xianyunJumpProfile ? Math.max(xianyunJumpProfile.low + oShift, oCancelFloor) : ((v.cq | 0) + oV039D),
      xianyunEnhancedJump: !!xianyunJumpProfile,
      xianyunJumpProfile,
      // D8/R-H12：世界级 CD/资源事件需要在动作结束（甚至换人）后仍能解析角色
      charKey: c.key,
      // v0.12 / D18：动作序号 + 已发射 hitmark 集合（动作结束后在途投射物的命中仍要能归属）
      actionId: ++this._actionSeq, launchedHits: [], hitLaunchCount: 0,
      // v0.29：非最大档 cancel 窗口 clamp 到 ≥松开帧（R − S）；最大档不 clamp。
      // gcsim 增强 Jump 的 Frames：仅 low=lowPlunge、high=highPlunge，其它动作（含E/Q/换人）一律到60才可取消；
      // 不能沿用 TL 普通跳的32帧f表，否则会在增强空中被E等提前取消，既非源码也绕过R-A4。
      f: Array.isArray(v.f) ? v.f.map((x, idx) => {
        if (xianyunJumpProfile) {
          const gf = idx === 4 ? xianyunJumpProfile.high : (idx === 5 ? xianyunJumpProfile.low : TL_XIANYUN_JUMP_LENGTH);
          return Math.max(gf + oShift, oCancelFloor);
        }
        return Math.max((Number(x) || 0) + oShift + oV039D, oCancelFloor);
      }) : [],
      done: false, cancelled: false, events: [],
      hitCount: 0, firstReleaseFrame: null, firstReleaseDone: false,
      // v0.23 / Q93：hitlag 状态 —— 累计后移帧 / 施加次数 / 每个 hit 只生效一次的去重表 /
      // 每个 hitmark 的发射与命中帧各自的后移量（_hitmarkInfo 据此报出冻结后的真实帧）。
      hitlagShift: 0, hitlagCount: 0, hitlagDone: {},
      hmLaunchShift: [], hmImpactShift: [],
      appliedCd: [], appliedEnergy: [],
      // P3 v1 / §2.2 / §2.5：本轮已应用的资源变化（R-H4 逆序回滚用；规则产生的 FS 增量也记在这里）
      appliedRes: [],
      // v0.20 / Q74：本轮排的“世界级延迟效果”（ef 第 7 元素 late=1）——不挂 rec.events（动作结束/取消/
      // 换人/受击/死亡都不撤销），只在这里登记，供 R-H4（首个命中/效果前受击打断）作废。
      lateEvents: [],
      // v0.21 / Q81 / R-A14：世界级 effectAdd（late=1 ∨ start_delay<=animation_length）——同样不挂 rec.events，
      // 在这里登记供“非自然结束且首个命中/效果尚未释放”时统一作废（natural 自然结束 / 已释放后一律保留）。
      worldEvents: [],
      // R-N5/Q43：dir = 移动/冲刺八方向编号（1..8，0 = 未知）；非移动类动作为 0
      holdTier: intent.holdTier | 0, dir: Number(intent.dir) || 0,
      air: v.air | 0,          // R-A2–A5：0=不腾空；1=SetAirborne；2=帧表下落窗口/普通跳跃
      // v0.28 / C5：freeFirst 行只有免费 E 才跳过 CD 补登/充能消耗；非免费 NS E 照常走 T10（540/2 充能）
      eRecastBypass: !!eRecastRow && (!eRecastRow.freeFirst || varesaFreeE), // v0.26 / P1-6：E 重按/退出型变体（cd=[] 不另计 CD，跳过 T10 兄弟补登）
      varesaFreeE,
      // v0.27 / P2（R-O5）：E 重按行自带的“特殊 E 自身 CD 帧数”（奥黛塔 ActionSpecialSkill 900f；其它行 0）。
      // 必须在 removeOnSkillRecast 之前取（奥黛塔重按 E 起手即删 recast 状态，之后 _setEcDPending 已无法按状态匹配行）。
      eRecastSpecialCdFrames: eRecastRow ? (Number(eRecastRow.specialCdFrames) | 0) : 0,
      // v0.29：special E CD 的触发延迟（赛诺 26f：burst 内 E 起手 +26 才 SetCD(special,180)）
      // 与重放自身 CD（菲谢尔 92f：recast-cd 只作就绪门控，不登记 special 屏显）。
      eRecastSpecialCdDelay: eRecastRow ? (Number(eRecastRow.specialCdDelay) | 0) : 0,
      eRecastRecastCdFrames: eRecastRow ? (Number(eRecastRow.recastCdFrames) | 0) : 0,
      // v0.29：长按动态阶段的排期修正（_hitmarkInfo / _setEcDPending / _scheduleSiblingCdFallback / 规则钩子共用）
      //  holdEntryFrame：P+entry（hit/effect/能量/粒子等早于 entry 时 clamp 到该帧；CD 除外）
      //  holdCommon：共同效果 key 集合（"statusKey|start"）；固定锚点 S + queueFrame(offset)，不 shift、不受 entry 推迟
      holdShift: oShift, holdEntryFrame: oEntryFrame, holdAnchor: oAnchor, holdOrigin: oOrigin,
      holdNonMax: oNonMax, holdCommon: oCommon, holdCancelFloor: oCancelFloor,
    };
    // v0.37 / linked-charge：联动预览的“动作起手快照”（在 c.action 赋值与任何起手副作用之前读当前状态）。
    // 只给合成 charge 挂；真实动作恒为 null，不改变命座/状态/伤害/冷却。见 _previewLinkedChargeAtStart。
    rec.previewLinked = this._previewLinkedChargeAtStart(c, rec) || null;
    // v0.36 q-invuln-swap：动画段长度（5★/芭芭拉 Q → to_swap；其余 = al）。rec.al 仍是 gcsim AnimationLength。
    rec.animAl = this._actionAnimFrames(c, rec);
    // 首个 hitmark / 首个效果（谁先到算谁）→ 受击打断时判断“是否已释放”
    // v0.12 / Q53：hitmark 取 **snapshot 帧**（投射物的“释放”= 发射，不是命中）；非投射物 snapshot===damage。
    const starts = [];
    for (const hm of v.hm || []) {
      if (!Array.isArray(hm)) continue;
      starts.push(tlCoreQueueFrame(Number(hm[0]) || 0));
    }
    for (const ef of v.ef || []) starts.push(tlCoreQueueFrame(Number(ef[1]) || 0));
    rec.firstReleaseFrame = starts.length ? Math.min.apply(null, starts) : null;
    // P3 Wave2 / 兹白：模式内 E = 特殊 E「灵驹飞踏」→ 不走普通 E 的 CD 通道。
    // gcsim 的 skillSkill()（skill.go:136-181）没有 SetCD，且 zibai.go:73-82 的 ActionReady 在模式内覆写为
    // 只看 radiance（绕过基础 CD 检查）→ 特殊 E 不产生 CooldownStart、也不触发 T10 兄弟变体补登 CD。
    {
      const zr = tlCoreSpecialResourceRule(c);
      rec.zibaiStride = !!(zr && zr.kind === 'zibai' && rec.a === 'skill'
        && this._statusActive(c, zr.modeStatusKey));
    }

    c.action = rec;
    this._v035GapOnStart(c, intent, v);
    // v0.28：待定长按期间建立的缓冲（pendingHold）在 hold 结算成这个动作后归属该动作（供 _onBufferCheck / _canReleaseBuffer 的
    // “同角色旧动作”判定；否则 c.action !== b.rec(null) 会把缓冲误清掉）。
    if (this._buffer && this._buffer.rec === null && this._buffer.pendingHold !== undefined && this._buffer.pendingHold !== null) {
      this._buffer.rec = rec;
    }
    // v0.34 / 莉奈娅：隔离规则（gcsim linnea）。隐藏 recastCount、recast/super/standard 状态、露米周期与 E CD
    // 全部由引擎世界级任务驱动；必须排在通用 hitmark/effect/CD 排期之前（与源码 Skill()/skillRecast() 同序）。
    this._linneaOnActionStart(c, rec, v, prevAction);
    // v0.26 / P1-6：奥黛塔重按 E（al=76）消耗 ActionSpecialSkill 充能并 SetCD(ActionSpecialSkill, 15*60=900f)
    // （odette/skill.go:164-165；每角色默认 1 充能）。普通 E 的 900f CD + start_delay 14 仍由数据 cd 驱动，
    // 重按变体不另计 E CD；这里记录 special 充能就绪帧，供 `_eRecastCdBypass` 下一次重按判定。
    // v0.29：specialCdDelay（赛诺 26f）/ recastCdFrames（菲谢尔 92f）→ 就绪帧 = 起手 + delay + frames；
    // delay=0（奥黛塔/菲林斯）与旧行为逐字等价。
    {
      const spCd = eRecastRow ? ((Number(eRecastRow.specialCdFrames) | 0) || (Number(eRecastRow.recastCdFrames) | 0)) : 0;
      if (eRecastRow && spCd > 0) {
        c.eRecastSpecialReadyFrame = this._frame + (Number(eRecastRow.specialCdDelay) | 0) + spCd;
      }
    }
    // W2 / E2：重按 E 立即结束 removeOnSkillRecast 的状态（玛拉妮 / 恰斯卡 / 伊法 / 希诺宁）。
    // 对齐 gcsim：E 重按在**动作开始帧**就 DeleteStatus(NS)（mualani/skill.go:84-92、xilonen/skill.go:160-169 等），
    // 随后本次动作自己的 effectAdd 再按数据 start 重新施加（刷新语义）。只有真正起手的动作才执行 —— 被拒绝的输入到不了这里。
    // v0.25 / Q102：伊法 NS 内 E hold=1 的 skillPlunge 是“下落攻击”而非 E 重按（ifa/skill.go:105-109）：
    // 它不在此处结束 NS（源码在 hitmark/落地 39 帧才 exitNightsoul），由 _onAirLand 落地钩子结束夜魂。
    // v0.30：达达利亚近战退出 CD 公式（tartaglia/skill.go:194-228）需要“起手前 melee 是否激活”——removeOnSkillRecast 会先删 melee。
    const tartaMeleeBefore = intent.action === 'skill' && this._statusActive(c, 'tartagliamelee');
    if (intent.action === 'skill' && !(v && v.pl)) this._ruleStatusRemoveByHook(c, 'removeOnSkillRecast', 'recast');
    // v0.39 / 爱可菲：新 E 被接受起手（S）→ 旧即兴结束于 S（先结束旧模式，再执行新动作）。
    // 待定长按路径在 _beginHold(S) 已先移除；此处再调用是幂等的，覆盖 tap / 普通直达起手。
    if (intent.action === 'skill' && tlV039IsEscoffier(c)) this._v039RemoveImpromptu(c, 'escoffier-recast');
    // v0.25 / 规格 §8：按动作族移除白名单状态（数据 TL_STATUS_END_ACTION；如迪希雅 Q 中 jump 结束 dehya-burst）。
    // 放在 removeOnSkillRecast 之后：先结束 NS 再按表；同样只有真正起手的动作才执行，reason='action'。
    this._ruleStatusEndOnAction(c, intent.action);
    // v0.29：按「角色+动作+选中变体 al」移除互斥状态（杜林黑白重按互删：白 recast al=83 删 denial-of-darkness /
    // 黑 recast attack ni=1 al=67 删 confirmation-of-purity；durin/skill.go:91-94 / :127-130）。先删后加，顺序同源码。
    this._ruleActionVariantStatusRemove(c, rec, intent.action);
    // v0.26 / P4c：命座 CD 重置钩子（TL_CONS_MECH 白名单：万叶 C1 Q 起手重置 E；凝光 C2 璇玑屏重置/6s ICD）。
    // 必须在 _setEcDPending 之前：凝光重放 E 时以 rec.consResetE 跳过本次 E 的 CD/屏显登记（见 _setEcDPending/_onCooldown）。
    this._ruleConsMechOnActionStart(c, rec, v);
    // v0.30：达达利亚近战退出 E 的动态 CD（C0 六段 / C1 ×0.8；C6 mlBurstUsed → reset 由上方 C6 分支置 rec.consResetE）。
    // 必须在 _setEcDPending 之前：退出变体按动态时长登记屏显区间（data cd[2]=480/384 仅旧近似）。
    this._ruleTartagliaOnActionStart(c, rec, v, tartaMeleeBefore);
    // v0.36 / 问题4：雅珂达/玛拉妮提前重按取代旧超时/归零任务 → 在登记本次屏显与排期之前作废旧待发 E CD。
    this._ruleV036RecastCancelOldECd(c, rec);
    // Q64（R-O11/R-O12）：E 起手时按数据 cd.start_delay 登记“屏显 CD 历史区间”（屏显开始帧 = 起手帧 + start_delay，
    // 不是起手帧本身）；BGI 的 OCR 只读截图帧，start_delay 期间读不到就是 0。
    // 只在单充能 E + 选中变体自身带 cd 时登记（多段 CD 每个 E 条目各一条）；多充能 / T10 兄弟变体补登不在这里登记。
    this._setEcDPending(c, rec, v);
    if (intent.action === 'attack') {
      c.normalCounter = rec.ni;
      // v0.30 / 基尼奇：NS 内 Loop Shot 的 rec.ni（1/2）只用于显示/锁/姿态序号；NormalCounter 保持 NS 前的值
      // （gcsim kinich.go:69-82：HasBlessing 时只推进 normalSCounter；NormalCounter 仅在非 NS 普攻推进）。
      // 故 NS 到期/换人后第一发普通普攻从原 Normal 段继续（通常 Normal 0 al47），而不是 N2/N3。
      if (intent.stanceKeepNormalCounter) c.normalCounter = prevNormalCounter;
      // v0.26 / P1-3 玛拉妮：NS 普攻 = sharkBite，源码在动作开头把 NormalCounter 置 0（attack.go:89）；
      // 这里在动作起手即归零 → NS 中下一次普攻仍从 ni=1 选（NS 结束后也回到普通 1 段）。只对带 attackGains.ni 的规则生效。
      const nsAtkRule2 = tlCoreNsValueRule(c);
      if (nsAtkRule2 && nsAtkRule2.attackGains && Number(nsAtkRule2.attackGains.ni) > 0
        && this._nsActiveKey(c)
        && (rec.v && (rec.v.ni | 0) === (Number(nsAtkRule2.attackGains.ni) | 0))) {
        c.normalCounter = 0;
      }
      const token = ++c.normalResetToken;
      this._schedule(Math.max(this._frame + 1, rec.startFrame + rec.al + TL_NORMAL_RESET_FRAMES), 'normalReset', { charKey: c.key, token });
    }
    // v0.20 / Q77（契约 §4）：ActionStart 带按键输入接收帧，供动作轴 tooltip 显示「按下 / 松开接收帧」。
    // 只有真正开始动作的调用方传入 input（_press / 按住探测 / 缓冲放行）；无效 / 被拒绝 / 被取消的输入到不了这里。
    const inp = this._inputInfo(input && input.key, input && input.pressFrame, input && input.releaseFrame);
    const ph = (rec && rec.v && rec.v.placeholder && typeof rec.v.placeholder === 'object') ? rec.v.placeholder : null;
    const startPayload = {
      char: c.key, action: rec.a, variantKey: this._variantKey(v, rec.ni),
      actionId: rec.actionId,
      frame: oAnchor, startMs: tlCoreMsOf(oAnchor), normalIndex: rec.ni, holdTier: rec.holdTier,
      // R-N5/Q43：移动/冲刺方向编号（1 前 / 2 右前 / … / 8 左前，0 = 未知），供动作轴命名
      dir: rec.dir,
      // Q77：游戏侧 60fps 接收帧（null = 未知；inputKey 为空串 = 无按键来源，例如手工/测试事件）
      inputKey: inp.key, pressFrame: inp.pressFrame, releaseFrame: inp.releaseFrame,
      // v0.37：动作轴凑数来源（真实行 null）；动作轴 tooltip 存在时显式标注“凑数/施主/取值依据”。
      placeholder: ph,
    };
    // v0.37 / linked-charge：仅起手时命中的预览联动带字段；真实动作/无联动合成动作的 ActionStart 形状不变。
    if (rec.previewLinked) startPayload.previewLinked = rec.previewLinked;
    const startEv = this.rec.emit('ActionStart', tlCoreMsOf(oEmitFrame), startPayload);
    // Q77：松开帧未知（按住探测 / 缓冲放行时仍按住）→ 登记到 held 上，keyup 时回填 releaseFrame
    if (startEv && inp.key && inp.releaseFrame === null) {
      const held = this._held.get(inp.key);
      if (held) {
        if (!Array.isArray(held.starts)) held.starts = [];
        held.starts.push(startEv);
      }
    }
    // 动画自然结束
    this._schedule(Math.max(this._frame, rec.startFrame + rec.al), 'actionEnd', { rec }, rec);
    // v0.36 q-invuln-swap（用户 2026-12-20 口径 B）：5★/芭芭拉 Q 的「动画段」在 to_swap=rec.animAl 就结束
    // → 该帧单独发公开 ActionEnd(natural)（动作轴/ready 用）；引擎内部动作（取消窗口/缓冲/active:burst 状态/
    // 命中口径）仍到 rec.al 才真正结束（见 _onActionAnimEndEvent；保持其它既有时序不变）。
    if (rec.animAl < rec.al) this._schedule(rec.startFrame + rec.animAl, 'actionAnimEnd', { rec });
    // v0.36：按住移动键跨动作延续——walk 起手即记为「已满足」；其它动作起手后，仍按住的已登记移动键
    // 改挂到这个新动作上，并在它的 to_walk 窗口排 heldMoveCheck（同一 token 旧事件因 actionId 不符作废，保证只提交一次）。
    if (rec.a === 'walk') {
      if (inp.key && /^[WASD]$/i.test(String(inp.key)) && this._held.has(inp.key)) {
        const hk = this._held.get(inp.key) || {};
        this._armMoveHold(c, inp.key, hk.frame);
      }
    } else if (this._moveHold && this._moveHold.charKey === c.key
      && this._held.has(this._moveHold.key) && this._moveDirIndex() !== 0) {
      this._moveHold.pendingActionId = rec.actionId;
      this._schedule(Math.max(this._frame + 1, this._walkUnlockFrame(rec)), 'heldMoveCheck',
        { token: this._moveHold.token, actionId: rec.actionId });
    }
    // P3 Wave2 / 兹白：模式内 E = 特殊 E「灵驹飞踏」→ 消耗时隙浮光（C0–C5 固定 70；C6 消耗全部）。
    // 普通 E（进入模式的那次）在动作开始时模式状态尚未生效 → 不消耗。
    // 消耗走 rec.appliedRes（kind=0、cause='rule'）→ R-H4（首个命中/效果前被受击打断）按 §2.5 回滚。
    // 模式内特殊 E 次数达上限（C0=4 / C1+=5）→ 按 skill.go:171-173 的 DeleteStatus(skillKey) 让模式立即结束
    // （随后数据变体若在同一动作 +1 帧再施加 zibai-skill，会被 suppressUntil 抑制，见 _ruleZibaiOnModeEffectAdded）。
    {
      const zr = tlCoreSpecialResourceRule(c);
      if (rec.zibaiStride && zr && zr.kind === 'zibai') {
        const rv = c.res && c.res[zr.radianceRes];
        if (rv) {
          if (c.cons >= 6 && zr.c6ConsumeAll) this._setSpecialRes(c, zr.radianceRes, 0, 'rule', rec, 0);
          else this._setSpecialRes(c, zr.radianceRes, Math.max(0, rv.value - zr.strideCost), 'rule', rec, 0);
        }
        const mode = c.zibaiMode || (c.zibaiMode = { token: 0, used: 0, suppressUntil: -1 });
        mode.used = (mode.used | 0) + 1;
        rec.zibaiStrideUsed = true;
        if (mode.used >= this._zibaiStrideLimit(c, zr)) {
          this._removeStatusNow(c, zr.modeStatusKey, 'rule');
          mode.used = 0;
          mode.suppressUntil = this._frame + 2;
        }
      }
    }
    // v0.22 / P3：夜魂值逐点模型与桑多涅解码功率的动作开始落点
    // （玛薇卡战车形态 / 冲刺跳跃额外扣点 / 伊安珊 Q 回点；桑多涅 E -70 与 CA 解码模式）。
    this._ruleNsOnActionStart(c, rec, prevAction);
    this._ruleWandererOnActionStart(c, rec, v);
    this._ruleSandroneOnActionStart(c, rec);
    // v0.26 / P3 丝柯克 A1：hold E +18f 吸收裂隙 / 特殊 Q 起手吸收（只改资源，不改时序；见 _ruleSkirkOnActionStart）。
    this._ruleSkirkOnActionStart(c, rec);
    // v0.26 / P1-6 瓦雷莎：内部夜魂点数账本（E +20@+5 / 非 apex Q +40@+3 / NS 中下落清点@+2+动作末退出 NS）。
    this._ruleVaresaOnActionStart(c, rec);
    // v0.30 / 基尼奇：内部 NS 点数账本（E 进入清 0 + 起 tick / Loop Shot 起手 +3 / 放炮 @+36 清 0）。
    this._ruleKinichOnActionStart(c, rec);
    // v0.29 / E 重按：赛诺 C4（special ready 记账 / burst 内延长 cyno-q / 无 Skill 充能时跳过 data E CD）
    // 与菲谢尔 Oz tick 重锚（recast +2f；行字段 tickReanchor 门控，其它角色/状态零影响）。
    this._ruleCynoOnActionStart(c, rec);
    this._ruleFischlRecastOnActionStart(c, rec, eRecastRow);
    // v0.27 / P3：HP 规则表动作触发（芭芭拉 Q / 希格雯 E / 阿蕾奇诺重击·Q）；排在 hit/effect 之前，
    // 保证同帧 hpMech（如阿蕾奇诺 +12f 吸收）先于 effectAdd（masque）结算。
    this._hpOnActionStart(c, rec, v);
    // 命中 / 效果 / CD / 能量 / 粒子
    // v0.12 / Q50/Q53：每个 hitmark 排两条事件 —— hitLaunch（snapshot 帧 = 发射/击中）与 hit（damage 帧 = 命中）。
    // 非投射物两者同帧；投射物发射后即使动作被取消，命中仍然有效（见 _endAction）。
    (v.hm || []).forEach((hm, i) => {
      if (!Array.isArray(hm)) return;
      // v0.39：长按进入即兴 → 特殊变体没有任何攻击能力，取消尚未发生的全部 hit（本 action 内不排 hitLaunch/hit）。
      if (oV039Impromptu) return;
      const snap = Number(hm[0]) || 0;
      let dmg = Number(hm[1]);
      if (!isFinite(dmg)) dmg = snap;
      if (dmg < snap) dmg = snap;
      const projectile = dmg > snap;
      const info = { rec, hmIdx: i, projectile, element: hm[3], ability: hm[2] };
      // v0.43-5 / A9：哥伦比娅 Moondew Cleanse（al124）三段 hit 在 gcsim 是 c.Core.QueueAttack 世界级任务
      // （columbina/charge.go:114-121）：不随动作取消/换人撤销，且连打时上一发的第三段(+92)晚于下一发起手(+80/+89)
      // 仍应命中（旧路径挂在 rec.events 上，会在接力起手 cancel 时吞掉+92；见 DEWC2）。这里把三段 HitLaunch/Hit
      // 排成世界级 sched（不挂 rec），并预置 launchedHits/认为已释放：R-H4 不清算已入队的 QueueAttack/QueueCharTask。
      if (this._v035GapIs(c, '哥伦比娅', 'columbina') && rec.a === 'charge' && (Number(v.al) | 0) === 124) {
        if (!rec.launchedHits) rec.launchedHits = [];
        rec.launchedHits[i] = true;
        rec.firstReleaseDone = true;
        this._schedule(rec.startFrame + snap, 'hitLaunch', { rec, hmIdx: i }, null);
        this._schedule(rec.startFrame + dmg, 'hit', { rec, hmIdx: i }, null);
        return;
      }
      schedEv(snap, 'hitLaunch', info, rec);
      schedEv(dmg, 'hit', info, rec);
    });
    (v.ef || []).forEach((ef, i) => {
      if (!Array.isArray(ef)) return;
      const efStatusKey = this._statusKeyOf(ef);
      // v0.34 / 莉奈娅：recast / standard / super 三个状态由 _linnea* 规则按源码时机精确施加/删除；
      // 数据里的静态 ef 只是观测汇总（例：burst 的 super@92 实际要按执行时 standard 是否激活分支），一律跳过。
      if (this._linneaIsChar(c) && this._linneaOwnsStatusKey(efStatusKey)) return;
      const start = Number(ef[1]) || 0;
      // v0.20 / Q74（已归档的历史施工文档）：ef 第 7 元素 late=1 = 由本动作自己排的
      // gcsim 世界级延迟任务（QueueCharTask / Tasks.Add / 命中回调在 animation_length 之后才 AddStatus，
      // 例：伊涅芙 E 的薇尔琪塔 68>al32、旅行者雷 E 的丰穰勾玉 107>al57）。它不挂 rec.events →
      // _endAction 的“结束/取消帧之后作废”循环天然不碰；只登记到 rec.lateEvents 供 R-H4 作废。
      const late = ef.length > 6 && (Number(ef[6]) | 0) === 1;
      // v0.21 / Q81 / R-A14（用户 2026-12-11 口径）：`ef start_delay <= animation_length` 的 effect 直接按
      // **世界级延时任务**排期（比较原始 start 与 al；start==al 也算；偏移 0 仍走 tlCoreQueueFrame → 下一帧，Q58）。
      // `start>al` 的仅 late=1 白名单按世界级；名单外仍按 D18 取消口径（挂 rec.events）。
      const worldLevel = late || start <= rec.al;
        // v0.29：共同效果（key|start ∈ holdCommon）固定锚定起手帧 + offset（见 recEvFrame）；需把 statusKey 传入排期。
        const ev = schedEv(start, 'effectAdd', { rec, efIdx: i, late, worldLevel }, worldLevel ? null : rec, efStatusKey);
      if (worldLevel) rec.worldEvents.push(ev);
      if (late) rec.lateEvents.push(ev);
    });
    (v.cd || []).forEach((cd, i) => {
      if (!Array.isArray(cd)) return;
      if (this._v036IgnoreExtractedECd(c, rec, cd)) return;
      schedEv(cd[1], 'cooldown', { rec, cdIdx: i }, rec);
    });
    // T10 兜底：选中“无 CD 的空壳变体”时，用同组兄弟变体的 cooldowns 补登 CD（见方法注释）
    this._scheduleSiblingCdFallback(c, rec, v);
    (v.en || []).forEach((en, i) => {
      if (!Array.isArray(en)) return;
      schedEv(en[1], 'energy', { rec, enIdx: i }, rec);
    });
    (v.pa || []).forEach((pa, i) => {
      if (!Array.isArray(pa)) return;
      if (rec.varesaFreeE) return; // v0.28 / C5：免费 E 不产球（varesa/skill.go:72-74 particleCB=nil）
      if (oV039Impromptu) return;  // v0.39：即兴无命中 → 无命中回调粒子
      schedEv(pa[2], 'particleDrop', { rec, paIdx: i }, rec);
    });
    // P3 v1 / §2.3 / §2.6：特殊资源事件是世界级 tick 事件（取消/换人/自然结束/死亡不撤销；R-H4 例外）。
    // sr 的 startFrame 偏移 0 → 开始帧下一帧（tlCoreQueueFrame，与 Q58 同口径）；偏移 ≥1 不变。
    (v.sr || []).forEach((s, i) => {
      if (!Array.isArray(s)) return;
      schedEv(s[2], 'resource', { rec, srIdx: i }, rec);
    });
    // P3 v1 / §2.3：pr [3,resIdx,delay] —— 动作开始时清零该资源（按 Q58 换算偏移；同一 resIdx 只排一次）。
    {
      const seen = new Set();
      for (const p of (v.pr || [])) {
        if (!Array.isArray(p) || (Number(p[0]) | 0) !== 3) continue;
        const resIdx = Number(p[1]) | 0;
        if (seen.has(resIdx)) continue;
        seen.add(resIdx);
        schedEv(p[2], 'resource', { rec, srIdx: -1, consumeAllIdx: resIdx }, rec);
      }
    }
    // v0.26 / Q108：action_start tick 列表（瑶瑶 Q 月桂 / 梦见月 Q 零余果等）按**动作起手帧**排世界级 tick。
    // 只在“本动作的 effects 确实添加了该 tick 列表的 owner 状态 + tickAction 匹配动作族（burst/dash/skill…）”时排期，
    // 避免同一状态被普攻/重击/战技添加时误触发 burst 的 tick 列表；缺失 tickAction 时安全不排（不退回旧 period 排期）。
    this._rxScheduleActionTicks(c, rec, v);
    this._applyActionWindows(c, rec);
    this._consumeStamina(c, rec);
    // v0.28：补跑“过去帧”事件（CD/能量/粒子等纯 shift 后可早于松开帧）——按帧升序、临时回拨时钟；
    // 期间不推进 _sched、不改序列号；事件对象已按当前序号登记，补跑完恢复时钟继续正常推进。
    if (pastEvents.length) this._runPastEvents(pastEvents);
    return true;
  }

  /** v0.28：补跑过去帧事件（长按非最大档的 CD/能量/粒子 offset<entry 情形）；时钟回拨到事件帧，跑完恢复 */
  _runPastEvents(events) {
    if (!events || !events.length) return;
    events.sort((a, b) => (a.frame - b.frame) || (a.seq - b.seq));
    const savedMs = this._ms, savedFrame = this._frame;
    const savedApproach = { remain: this._enemyApproachRemainMs, at: this._enemyApproachAtMs, init: this._enemyApproachInitMs, spawn: this._enemyApproachSpawnMs };
    for (const ev of events) {
      if (!ev || ev.dead || ev.done) continue;
      ev.done = true;
      this._ms = tlCoreMsOf(ev.frame);
      this._frame = ev.frame;
      // 敌人接近时间标量随模拟时间线性递减（R-A20）；回拨时按目标时刻重算，避免时间倒流造成负值
      if (typeof this._approachRemainAtMs === 'function') {
        this._enemyApproachRemainMs = this._approachRemainAtMs(ev.tMs);
        this._enemyApproachAtMs = ev.tMs;
      }
      this._run(ev);
    }
    this._ms = savedMs;
    this._frame = savedFrame;
    if (this._enemyApproachInitMs === savedApproach.init && this._enemyApproachSpawnMs === savedApproach.spawn) {
      this._enemyApproachRemainMs = savedApproach.remain;
      this._enemyApproachAtMs = savedApproach.at;
    }
  }

  /**
   * T10 / 复核报告 §3.2：菲米尼、奥黛塔、杜林、蓝砚 的 E 存在“空壳变体”（status_contexts 在空状态下被选中、
   * cd=[]），而同 (a, p, ni) 的兄弟变体带 cooldowns。选中空壳变体时，按**兄弟变体**的 cooldowns 补登
   * 世界级 CD 事件（与正常 CD 一样在 startFrame + start_delay 生效），并只发一次 WorldNote 说明数据歧义。
   * 已经有 cd 的变体完全不介入；同一变体每次动作只登记一次（CD 语义与正常路径一致）。
   */
  _scheduleSiblingCdFallback(c, rec, v) {
    const action = rec.a;
    if (action !== 'skill' && action !== 'burst') return;
    // v0.37 / 流浪者：激活不写CD、退出由 _wandererExit 在真实退出帧唯一 SetCD360；数据 cd/兄弟行都不参与。
    if (v && v.v037WandererSkill) return;
    // P3 Wave2 / 兹白：模式内特殊 E 没有 CD（见 rec.zibaiStride）→ 不用普通 E 的 CD 补登。
    if (rec.zibaiStride) return;
    // v0.26 / P1-6：E 重按/退出型变体（菲米尼 al=55 / 杜林 al=83 / 奥黛塔 al=76）的 cd=[] 是源码语义——
    // 重按不 SetCD(ActionSkill)（菲米尼 detonateSkill / 杜林 recastWhite 均无 SetCD；奥黛塔只 SetCD(ActionSpecialSkill)），
    // 原 E CD 继续走；若按 T10 兄弟补登会把 E CD 刷新/延长，与 gcsim 不符 → 不补登。
    if (rec.eRecastBypass) return;
    if ((v.cd || []).length) return;                 // 自身有 CD：不介入
    let sibling = null;
    for (const x of c.variants) {
      if (!x || x.a !== action) continue;
      if (String(x.p || '') !== String(v.p || '')) continue;
      if ((Number(x.ni) | 0) !== (Number(v.ni) | 0)) continue;
      if ((x.cd || []).length) { sibling = x; break; }
    }
    if (!sibling) return;                            // 同组没有带 CD 的兄弟：保持原行为（复核报告白名单）
    const label = action === 'skill' ? 'E（元素战技）' : 'Q（元素爆发）';
    this._noteOnce(`cd-backfill|${c.key}|${action}|${String(v.p || '')}|${Number(v.ni) | 0}`, 'info',
      `${c.name} 的「${label}」选中变体没有冷却数据，已按同组兄弟变体的冷却补登 CD（数据歧义）`);
    (sibling.cd || []).forEach((cd) => {
      if (!Array.isArray(cd)) return;
      this._schedule(this._holdEventFrame(rec, cd[1], 'cooldown'), 'cooldown', { rec, cdIdx: -1, cdTuple: cd.slice() }, rec);
    });
  }

  /** Q64：登记一条单充能 E 的屏显区间（actionId + startFrame + readyFrame 去重；供 eCdOnScreenSec 历史查询）。
   *  v0.27 / P2：opts.special=true → 特殊 E（奥黛塔 ActionSpecialSkill）的屏显区间，只在特殊 E 态被 eCdOnScreenSec 读取。 */
  _registerEcDScreen(c, actionId, startFrame, readyFrame, opts) {
    if (!c) return;
    if (!Array.isArray(c.eCdScreen)) c.eCdScreen = [];
    const st = Math.round(Number(startFrame) || 0);
    const rf = Math.round(Number(readyFrame) || 0);
    if (!(rf > st)) return;
    const special = !!(opts && opts.special);
    for (const it of c.eCdScreen) {
      if (it && it.actionId === actionId && it.startFrame === st && it.readyFrame === rf && !!it.special === special) return;
    }
    c.eCdScreen.push(special ? { startFrame: st, readyFrame: rf, actionId, special: true } : { startFrame: st, readyFrame: rf, actionId });
  }

  /** Q64：登记一次多充能 E 的“消耗 → 回补”历史（token 去重；供 eCdOnScreenSec 历史查询） */
  _registerECharge(c, actionId, consumeFrame, readyFrame, token) {
    if (!c) return;
    if (!Array.isArray(c.eChargeHistory)) c.eChargeHistory = [];
    const cf = Math.round(Number(consumeFrame) || 0);
    const rf = Math.round(Number(readyFrame) || 0);
    if (!(rf > cf)) return;
    for (const it of c.eChargeHistory) {
      if (it && it.actionId === actionId && it.token === token) return;
    }
    c.eChargeHistory.push({ consumeFrame: cf, readyFrame: rf, actionId, token });
  }

  /**
   * Q64（R-O11/R-O12）：E 动作起手时登记屏显 CD 历史区间。
   * 屏显开始帧 = 动作开始帧 + `tlCoreQueueFrame(cd[1])`（数据 start_delay；不是起手帧），
   * 所以 start_delay 期间 eCdOnScreenSec 返回 0（BGI 的 OCR 只能读截图那一帧屏上已经有的数字）。
   * 只在：动作是 skill + 选中变体自身带 cd + 单充能 E 时登记；多段 CD 每个 E 条目各登记一条。
   * 多充能 E（cdCharges.E.max>1）走 eChargeHistory（在 _onCooldown 登记）；T10 兄弟变体补登（v.cd 为空）
   * 在 CooldownStart 到达时由 _onCooldown 兜底登记。
   * 语义与 _onCooldown 完全一致（含双风 E CD -5% 的 frames 修正）。
   */
  /* ---- v0.26 / P4c：命座 CD 重置（数据门控：TL_CONS_MECH；源码证据见模块级注释） ---- */

  /**
   * ResetActionCooldown 语义（gcsim template/character/cooldown.go:96-104）：
   *   可用充能未满 → +1 并弹出最早待回补的充能；单充能时等价于“在 CD 中则清 CD”。
   * 返回是否真的重置；E 的屏显历史（eCdScreen / eChargeHistory）同步裁剪，保证 BGI OCR 语义立即显示就绪。
   */
  _consResetSkillCd(c, skill) {
    if (!c) return false;
    const key = skill === 'Q' ? 'Q' : 'E';
    const cc = c.cdCharges && c.cdCharges[key];
    if (cc && cc.max > 1) {
      if (cc.left >= cc.max) return false; // 充能已满 → gcsim 直接 return，不刷新 CD
      let idx = -1;
      let best = Infinity;
      for (let i = 0; i < (cc.ready || []).length; i++) {
        const f = Number(cc.ready[i] && cc.ready[i].frame);
        if (isFinite(f) && f < best) { best = f; idx = i; }
      }
      if (idx < 0) return false;
      const removed = cc.ready.splice(idx, 1)[0];
      // 被弹出的充能对应的 cdRecharge 事件作废（_onCdRecharge 对找不到 token 的事件直接 return）
      for (const ev of (this._sched || [])) {
        if (ev && !ev.dead && ev.kind === 'cdRecharge' && ev.data && ev.data.token === removed.token) ev.dead = true;
      }
      if (Array.isArray(c.eChargeHistory)) {
        const hi = c.eChargeHistory.findIndex((h) => h && h.token === removed.token);
        if (hi >= 0) c.eChargeHistory.splice(hi, 1);
      }
      cc.left = Math.min(cc.max, cc.left + 1);
      c.cd[key] = this._earliestChargeFrame(cc);
      return true;
    }
    if ((c.cd[key] || 0) > this._frame) {
      c.cd[key] = this._frame; // eCdLeftSec = max(0, (cd - frame)/60) → 立即就绪
      if (cc) cc.left = 1;
      if (key === 'E' && Array.isArray(c.eCdScreen)) {
        // 屏显：只去掉“当前活跃段”；已结束/尚未开始的段不受影响
        c.eCdScreen = c.eCdScreen.filter((it) => !(it && it.startFrame <= this._frame && this._frame < it.readyFrame));
      }
      return true;
    }
    return false;
  }

  /**
   * 动作开始帧的命座机制钩子（放在 _setEcDPending 之前：凝光重放 E 需要标记 rec.consResetE 跳过新 CD 事件，
   * 万叶 Q 起手重置 E 在 E 的 CooldownStart 已应用之后；均在 _startAction 里 c.action = rec 之后执行）。
   * 只处理 TL_CONS_MECH 白名单中的 kind；未知 kind 忽略。
   */
  _ruleConsMechOnActionStart(c, rec, v) {
    if (!c || !rec) return;
    const mechs = tlCoreConsMechList(c);
    if (!mechs.length) return;
    const has = (k) => mechs.some((m) => m.kind === k);
    if (has('resetEOnBurst') && rec.a === 'burst') {
      // 万叶 C1：Q 起手即重置 E（kazuha/burst.go:105-108）；E 未在 CD 时 no-op（gcsim 同）
      this._consResetSkillCd(c, 'E');
    }
    if (has('ningguangScreenReset')) {
      // 6s ICD（screen.go:32：c2reset <= F-360）；初值 -9999 等价于“从未触发”
      if (c.ningResetAt === undefined) c.ningResetAt = -9999;
      const frame = this._frame;
      const screenAlive = () => !!(c.ningScreen && frame < c.ningScreen.expiry);
      if (rec.a === 'skill') {
        // 重放 E：源码先 SetCD(720) 再 Constructs.New(refresh=true) 替换旧屏 → 旧屏 OnDestruct（此时 Cooldown 因刚 SetCD 而 >0）。
        // 本引擎的 CD 事件在 +1 帧才落，故用 rec.consResetE 模拟“SetCD 后立刻 ResetActionCooldown”的净效果（新 E 的 CD 被清）。
        if (screenAlive() && c.ningResetAt <= frame - 360) {
          rec.consResetE = true;
          c.ningResetAt = frame;
        }
        c.ningScreen = { at: frame, expiry: frame + 1800 }; // E 起手同步创建（skill.go:61-66；dur=1800=30s）
      } else if (rec.a === 'burst' && screenAlive()) {
        // Q 起手 Constructs.Destroy(lastScreen) → OnDestruct（burst.go:57-66 同步执行）；要求 E 在 CD 中且过 6s ICD
        c.ningScreen = null;
        if (c.ningResetAt <= frame - 360 && (c.cd.E || 0) > frame) {
          this._consResetSkillCd(c, 'E');
          c.ningResetAt = frame;
        }
      }
    }
    // v0.27 / P4c：达达利亚 C6「近战形态 Q 后退出近战重置 E CD」（T_MECH 证据 constellation_mechanics.json#
    // tartaglia_c1_reset_is_really_c6_mlburstused；源码 tartaglia/burst.go:67-70 + skill.go:221-226）。
    //  - 近战 Q 起手（tartagliamelee 激活）：置 mlBurstUsed（仅 C6，由 TL_CONS_MECH 的 lv 门控）；
    //  - 退出近战的 E（E 重按：removeOnSkillRecast 已删 melee，且该变体 ef 不再施加 tartagliamelee）：
    //    mlBurstUsed → ResetActionCooldown(Skill) 并清标志（源码 skill.go:221-223；不走 SetCDWithDelay 动态公式）；
    //    引擎用 _consResetSkillCd 清“进入近战时 SetCD(60,14)”残留，并用 rec.consResetE 抑制退出变体数据 cd [[0,11,480]]。
    //    v0.30：非 mlBurstUsed 的退出走 C0 动态公式（_ruleTartagliaOnActionStart 算时长 → _onCooldown/_setEcDPending 替换 480/384）；
    //    换人退出在 _onSwapEnd、30s 自动退出在 _onEffectRemove 处理（同样走 _tartaMeleeExitCd → 公式 / C6 reset）。
    if (has('tartagliaC6MeleeBurstResetE')) {
      const meleeKey = 'tartagliamelee';
      const meleeActive = this._statusActive(c, meleeKey);
      if (rec.a === 'burst' && meleeActive) {
        if ((Number(c.cons) | 0) >= 6) c.tartaMlBurstUsed = true;
      } else if (rec.a === 'skill' && c.tartaMlBurstUsed) {
        const addsMelee = !!(v && Array.isArray(v.ef)
          && v.ef.some((ef) => Array.isArray(ef) && String(this._statusKeyOf(ef)) === meleeKey));
        if (addsMelee) {
          // 重新进入近战（此前 30s 自动退出时引擎未清标志，对齐 gcsim 的 onExitMeleeStance：清标志）
          c.tartaMlBurstUsed = false;
        } else if (!meleeActive) {
          // 退出近战的 E（E 重按；removeOnSkillRecast 已删 melee，且本变体不再施加 tartagliamelee）
          c.tartaMlBurstUsed = false;
          this._consResetSkillCd(c, 'E');
          rec.consResetE = true;
        }
      }
    }
  }

  /**
   * v0.30：达达利亚「近战退出 E CD 动态公式」起手钩子（C0 六段 / C1 ×0.8 / C6 mlBurstUsed → reset）。
   * 源码：tartaglia/skill.go:78-146（E 重按退出 / 进入近战处 c.eCast = 当前帧）+ :194-228 onExitMeleeStance。
   *   - 进入近战（选中的 E 变体 ef 施加 tartagliamelee）：记 c.tartaECastFrame = 本动作起手帧（= gcsim c.eCast）。
   *   - E 重按退出（起手前 melee 激活，且本变体不再施加 tartagliamelee；removeOnSkillRecast 已删状态）：
   *     timeInMelee = 退出起手帧 − eCast → 动态时长挂到 rec.tartaExitCdFrames；_setEcDPending/_onCooldown 用它替换
   *     数据 cd[2]（旧 480 / C1 384 只是静态近似），CD 起点仍用数据 cd[1]=11（= 源码 onExitMeleeStance(11) 的 SetCDWithDelay）。
   *     C6 mlBurstUsed 的 ResetActionCooldown 由上方 _ruleConsMechOnActionStart（tartagliaC6MeleeBurstResetE 白名单）
   *     处理并置 rec.consResetE → 这里只清 eCast 记账（不设 CD、不登记屏显）。
   * 仅对达达利亚（gk=tartaglia / 角色名）生效；其它角色/其它动作零影响。
   */
  _ruleTartagliaOnActionStart(c, rec, v, meleeBefore) {
    if (!c || !rec || rec.a !== 'skill') return;
    if (!tlCoreIsTartaglia(c)) return;
    const meleeKey = 'tartagliamelee';
    const addsMelee = !!(v && Array.isArray(v.ef)
      && v.ef.some((ef) => Array.isArray(ef) && String(this._statusKeyOf(ef)) === meleeKey));
    if (addsMelee) {
      // E 进入近战：gcsim c.eCast = c.Core.F（本动作起手帧；换人/自然退出后再进会覆盖）。
      c.tartaECastFrame = rec.startFrame;
      // gcsim：AddStatus(meleeKey, 30*60) 后 QueueCharTask(30*60) 在 eCast+1800 先于同帧 E 输入执行自然退出
      // （探针 b_c0_t1800：E@eCast+1800 被拒、CD 自 eCast+1800 起 2700）。引擎 melee 状态 endFrame=eCast+1801
      // （effect 偏移 0 施加 +1），故单独排 phase=0 的世界级到期事件在 eCast+1800 结算并移除 melee。
      if (c.tartaMeleeExpireEv && !c.tartaMeleeExpireEv.dead && !c.tartaMeleeExpireEv.done) c.tartaMeleeExpireEv.dead = true;
      c.tartaMeleeExpireEv = this._schedule(rec.startFrame + 1800, 'tartaMeleeExpire', { charKey: c.key, eCast: rec.startFrame });
      return;
    }
    if (!meleeBefore) return;
    // E 重按退出近战：先按退出起手帧算 timeInMelee（c.Core.F − c.eCast）；C6 mlBurstUsed → 只清记账（CD 由 C6 分支 reset）。
    const eCast = (c.tartaECastFrame === undefined || c.tartaECastFrame === null) ? rec.startFrame : Number(c.tartaECastFrame);
    c.tartaECastFrame = null;
    if (rec.consResetE) return;
    const t = rec.startFrame - eCast;
    rec.tartaExitTimeInMelee = t;
    rec.tartaExitCdFrames = tlCoreTartagliaMeleeExitCd(t, c.cons);
  }

  /**
   * v0.30：达达利亚非 E 重按的「退出近战」→ onExitMeleeStance 结算（自然 30s 到期 / 换人）。
   * 调用点：_onEffectRemove（tartagliamelee 自然到期；源码 skill.go:139-145 QueueCharTask 30*60 → onExitMeleeStance(0)）与
   *         _onSwapEnd（换人完成；源码 skill.go:181-191 onExitField → ResetActionCooldown + onExitMeleeStance(0)）。
   * 语义（skill.go:200-227）：
   *   - mlBurstUsed（仅 C6 会置位）→ ResetActionCooldown(Skill) + 清标志，不设新 CD（C6 与 C1 同解锁时公式 ×0.8 先算也无影响）；
   *   - 否则先 ResetActionCooldown（清进入近战的 60f CD 残留；仅当仍在 CD 中才生效），再按公式 SetCDWithDelay(skillCD, 0)
   *     → 新 CD 从退出帧起、时长 = 公式（C1 ×0.8）。
   * 走既有单充能 CD 通道（合成最小 rec 调 _onCooldown）：发 CooldownStart / 排 cdRecharge / 登记 eCdScreen，屏显与 cd 一致。
   */
  _tartaMeleeExitCd(c, timeInMelee) {
    if (!c || !tlCoreIsTartaglia(c)) return false;
    if (c.tartaMlBurstUsed && (Number(c.cons) | 0) >= 6) {
      c.tartaMlBurstUsed = false;
      c.tartaECastFrame = null;
      this._consResetSkillCd(c, 'E');
      return true;
    }
    const frames = tlCoreTartagliaMeleeExitCd(timeInMelee, c.cons);
    c.tartaECastFrame = null;
    this._consResetSkillCd(c, 'E');   // 源码先 ResetActionCooldown（清旧 CD / 旧屏显活跃段）
    const pseudoRec = {
      charKey: c.key, actionId: 0, v: { cd: [] }, appliedCd: [],
      tartaExitCdFrames: frames, tartaExitTimeInMelee: timeInMelee,
    };
    this._onCooldown(pseudoRec, 0, [0, 0, frames]);
    return true;
  }

  /**
   * v0.30：达达利亚近战 30s 自然到期事件（tartaMeleeExpire；phase=0，在 eCast+1800 早于同帧 E 输入）。
   * 对应 gcsim skill.go:139-145 的 QueueCharTask(30*60)：`src == c.eCast && StatusIsActive(meleeKey)` → onExitMeleeStance(0)
   * 并 DeleteStatus(meleeKey)。CD 自本帧（= eCast+1800 = t≥1800 段）起、delay 0；C6 mlBurstUsed → reset；随后移除 melee。
   * 若期间已 E 重按/换人退出（eCast 清空）或已重新进入（eCast 不同）→ 旧计时作废，直接返回。
   */
  _onTartaMeleeExpire(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !tlCoreIsTartaglia(c)) return;
    if (c.tartaECastFrame === undefined || c.tartaECastFrame === null) return;
    if (Number(c.tartaECastFrame) !== Number(d.eCast)) return;
    if (!this._statusActive(c, 'tartagliamelee')) return;
    this._tartaMeleeExitCd(c, this._frame - Number(c.tartaECastFrame));
    // 源码 onExitMeleeStance 末尾 DeleteStatus(meleeKey)：提前 1 帧移除（否则 1801 的 data effectRemove 还会残留一帧）。
    this._removeStatusNow(c, 'tartagliamelee', 'expire');
  }

  /**
   * v0.27 / P4c：命中时的命座机制（TL_CONS_MECH 门控；源码证据见 TL_CONS_MECH 条目 note）。
   *   - ifaC1Energy（伊法 C1）：Tonic Shot 命中且 ifa-c1-energy-icd 未激活 → AddEnergy 6 + 480f ICD
   *     （ifa/cons.go:18-27 c1CB；挂 attack.go:125 / charge.go:115）。数据 C1 差分只覆盖 attack 形态且 gen 丢弃
   *     add_energy → 这里按 hit 的 ability（「Tonic Shot」=312）统一结算：NS 普攻与长按援护射击均生效。
   */
  _ruleConsMechOnHit(c, rec, info) {
    if (!c || !rec || !info) return;
    const mechs = tlCoreConsMechList(c);
    if (!mechs.length) return;
    const abil = String((this._abilities && this._abilities[info.abilityId]) || '');
    if (mechs.some((m) => m.kind === 'ifaC1Energy') && abil === 'Tonic Shot') {
      if (c.ifaC1EnergyAt === undefined) c.ifaC1EnergyAt = -9999;
      if (this._frame - c.ifaC1EnergyAt >= 480) {
        c.ifaC1EnergyAt = this._frame;
        this._rxGainEnergy(c, 6, 'other');
      }
    }
  }

  /*
   * v0.36 / 用户问题4：提取数据的 E CD 归因卫生。
   * gcsim 的 cooldown_triggered 由“退出时当前正在跑的动作”记录到探针；提取器把这个观察归给了
   * 当时动作（普攻/重击/跳跃/aim 等），于是模式退出会被误当成这些动作自己的独立 CD。
   *  - 丝柯克：所有数据 E CD 都不可信（含 tap E 固定 +773），只保留源码 skillHold 的真实
   *    SetCDWithDelay 行；退出统一由 _skirkExit 在真实退出帧经 _onCooldown 发一次。
   *  - 雅珂达/玛拉妮：非 skill 动作上的是 ghost（行为归属由各自重按/换人/自然退出规则与 skill 行负责）。
    *  - 达达利亚/伊法/希诺宁：真实进入/退出动态 CD 都挂在 skill 行或已有专用规则；非 skill 的 E CD 是 ghost。
    *  - 希诺宁 C1+：进入型 skill 行的固定 +540f 数据 CD 是 C0 计时归因（C1+ NS duration=783f，耗点×0.7）；
    *    该行在 C1+ 不再权威，统一由 _ruleXilonenOnNsExitForCd 在真实 NS 退出（资源归零/计时到期/重按/换人）当帧发一次。
   * 仅运行期消费层过滤，不改生成数据；白名单角色之外逐字保持原逻辑。
   */
  _v036IgnoreExtractedECd(c, rec, cd) {
    if (!c || !rec || !Array.isArray(cd)) return false;
    if ((Number(cd[0]) | 0) !== 0) return false;
    // 已在真实退出帧由专用规则结算（希诺宁重按）：该动作行自己的 delay0 数据 CD 不得再于 +1 帧重发。
    if (rec.v036SkipDataECd) return true;
    // 权威规则/既有动态退出使用的合成 rec：不是提取动作行，绝不能拦。
    if (rec.v036AuthECd || rec.skirkAuthExit || rec.tartaExitCdFrames > 0) return false;
    const name = String(c.name || c.key || '');
    if (name === '丝柯克') {
      if (rec.a !== 'skill') return true;
      const isHold = (Number(rec.holdTier) | 0) > 0
        || /(?:^|[&;])hold=[12](?:[&;]|$)/.test(String(rec.p || ''));
      return !isHold;                            // hold 是 skill.go:125 SetCDWithDelay 的真实行
    }
    if (name === '希诺宁') {
      if (rec.a !== 'skill') return true;
      // 仅 C1+ 的进入型（会施加 NS）skill 固定数据 CD 被资源/计时权威退出取代；C0 仍保留真实 @542 行。
      if ((Number(c.cons) | 0) >= 1 && tlCoreVariantAppliesNs(rec.v)) return true;
      return false;
    }
    if (name === '雅珂达' || name === '玛拉妮' || name === '达达利亚' || name === '伊法') {
      return rec.a !== 'skill';
    }
    return false;
  }

  /** 作废某角色尚未触发的 E 数据 CD 事件及其屏显预测；供重按/换人替代旧排期（只白名单调用）。 */
  _dropPendingECdForChar(c, keepActionId) {
    if (!c) return false;
    let touched = false;
    const oldIds = new Set();
    for (const ev of this._sched) {
      if (!ev || ev.done || ev.dead || ev.kind !== 'cooldown') continue;
      const rec = ev.data && ev.data.rec;
      if (!rec || rec.charKey !== c.key) continue;
      if (keepActionId !== undefined && keepActionId !== null && Number(rec.actionId) === Number(keepActionId)) continue;
      const tuple = (rec.v && Array.isArray(rec.v.cd)) ? rec.v.cd[ev.data.cdIdx] : null;
      if (!Array.isArray(tuple) || (Number(tuple[0]) | 0) !== 0) continue;
      ev.dead = true;
      touched = true;
      oldIds.add(Number(rec.actionId));
    }
    if (c.eCdPending && (keepActionId === undefined || keepActionId === null
      || Number(c.eCdPending.actionId) !== Number(keepActionId))) c.eCdPending = null;
    if (oldIds.size && Array.isArray(c.eCdScreen)) {
      c.eCdScreen = c.eCdScreen.filter((it) => !(it && oldIds.has(Number(it.actionId))));
    }
    if (touched) this._resortSched();
    return touched;
  }

  /**
   * v0.36 / 问题4：雅珂达提前重按 / 玛拉妮提前重按都是源码 cancelPursuit / cancelNightsoul 取代旧超时任务；
   * 新动作自己的 skill CD 行仍然保留（Jahoda +1f / Mualani +0f 时刻与原数据正测一致），旧待发 E CD 必须取消。
   */
  _ruleV036RecastCancelOldECd(c, rec) {
    if (!c || !rec || rec.a !== 'skill') return false;
    const name = String(c.name || c.key || '');
    if (name !== '雅珂达' && name !== '玛拉妮' && name !== '希诺宁') return false;
    const touched = this._dropPendingECdForChar(c, rec.actionId);
    if (name === '希诺宁') {
      // 希诺宁重按已在 NS 移除当帧@62 由权威 exit 补发；本次重按变体自身数据 delay0 CD（通常@63）跳过。
      // 只标记“移除钩子确已在本动作起手帧结算”的 rec；自然到期不受影响。
      if (Number(c.v036XilonenRecastAuthFrame) === Number(this._frame)) rec.v036SkipDataECd = true;
      c.v036XilonenRecastAuthFrame = -1;
    }
    return touched;
  }

  _setEcDPending(c, rec, v) {
    if (!c || !rec || !v) return;
    if (rec.a !== 'skill') return;                   // 其它动作开始时不得清掉已登记的 E 屏显状态
    if (v.v037WandererSkill) { c.eCdPending = null; return; }
    // v0.26 / P4c：凝光 C2 重放 E 替换旧屏时新 E 的 CD 被重置（rec.consResetE）→ 不登记屏显/预测 CD
    if (rec.consResetE) { c.eCdPending = null; return; }
    // P3 Wave2 / 兹白：特殊 E 不产生 E CD（见 _startAction 的 rec.zibaiStride）→ 不登记屏显 CD 历史。
    if (rec.zibaiStride) return;
    // v0.27 / P2（R-O5）：E 重按/特殊 E（菲米尼 Pers / 杜林窗口 / 奥黛塔重按窗口；cd=[] 不另计 E CD）。
    // 奥黛塔 ActionSpecialSkill 自带 900f 充能 CD（gcsim skill.go:164-165 SetCD(ActionSpecialSkill, 15*60)，delay 0）：
    // 按“特殊 E 的 CD”登记一条 special 屏显区间 [起手+1, +900]，只在该特殊 E 态被 eCdOnScreenSec 读取；
    // 不写 eCdPending / c.cd.E（普通 E 的 900f CD 与 start_delay 14 仍由数据 + 原逻辑驱动，执行层语义不变）。
    if (rec.eRecastBypass) {
      c.eCdPending = null;
      const sFrames = rec.eRecastSpecialCdFrames | 0;
      if (sFrames > 0) {
        // v0.29：specialCdDelay（赛诺 26f：burst E 的 special CD 在起手+26 才起）→ 屏显区间 [起手+delay, +delay+frames]；
        // delay=0（奥黛塔/菲林斯）与旧行为逐字等价（_holdEventFrame(rec, 0) = 起手+1）。
        const sf = this._holdEventFrame(rec, rec.eRecastSpecialCdDelay | 0, 'cooldown');
        this._registerEcDScreen(c, rec.actionId, sf, sf + sFrames, { special: true });
      }
      return;
    }
    c.eCdPending = null;
    if (!Array.isArray(v.cd) || !v.cd.length) return;
    const cc = c.cdCharges && c.cdCharges.E;
    if (cc && cc.max > 1) return;                    // 多充能：没有单充能屏显区间
    let startFrame = null;
    let readyFrame = null;
    for (const cd of v.cd) {
      if (!Array.isArray(cd)) continue;
      if ((Number(cd[0]) | 0) !== 0) continue;       // 只看 E 条目（skill=0）
      if (this._v036IgnoreExtractedECd(c, rec, cd)) continue;
      let frames = Number(cd[2]) || 0;
      if (frames <= 0) continue;
      // v0.30：达达利亚近战退出 E → 用动态 CD 时长登记屏显区间（屏显起点仍为数据 cd[1]=11）；其它角色 rec 无此字段。
      if (rec.tartaExitCdFrames > 0) frames = rec.tartaExitCdFrames | 0;
      if (this._anemoResonance && this._anemoResonance()) frames = Math.max(1, Math.round(frames * 0.95));
      const sf0 = this._holdEventFrame(rec, cd[1], 'cooldown');
      // v0.29 / 菲谢尔：normalScreenDelay（18f）——gcsim 把 18f CD 延迟并入 duration（SetCD 25*60+18，skill.go:74-76）；
      // 普通 E 的 CD 数字在 +18 才出现（同时图标已被 recast 态取代）→ 屏显起点后移、就绪帧不变。
      const nsd = this._eNormalScreenDelay(c);
      const sf = sf0 + (nsd > 0 ? nsd : 0);
      const rf = sf0 + frames;
      this._registerEcDScreen(c, rec.actionId, sf, rf);
      if (startFrame === null || sf < startFrame) startFrame = sf;
      if (readyFrame === null || rf > readyFrame) readyFrame = rf;
    }
    // 兼容字段：startFrame 也改成新的屏显开始帧（_syncEcDPending 只用 readyFrame/actionId）
    if (readyFrame !== null) c.eCdPending = { startFrame, readyFrame, actionId: rec.actionId };
  }

  /**
   * v0.36 q-invuln-swap（用户 2026-12-20 口径 B）：只有 5★ 或芭芭拉的 Q 属于“Q 无敌”口径。
   * rarity 缺失 / 其它角色 → false（4★ 非芭芭拉 Q 仍只给霸体，不动；旅行者/埃洛伊按 TL_CHARS.rarity=5 计入）。
   */
  _isQBurstInvincibleChar(c) {
    if (!c) return false;
    return Number(c.rarity) === 5 || c.name === '芭芭拉';
  }

  /**
   * v0.36 q-invuln-swap：目标角色（5★/芭芭拉）Q 的“动画段”长度（相对起手）。
   * gcsim 的 AnimationLength（rec.al）仍是整个动作长度（无敌尾到 al / 命中口径到 al）；
   * 但动画段在最早可换人帧 f[9]=to_swap 就自然结束（用户 2026-12-20 口径 B；to_swap==al 如芭芭拉自然不变）。
   * f[9] 缺失/非法/≥al → 回退 al；其它动作 / 4★ 非芭芭拉 Q → al（旧口径不变）。
   */
  _actionAnimFrames(c, rec) {
    const al = Math.max(1, Number(rec && rec.al) || 0);
    if (!rec || rec.a !== 'burst' || !this._isQBurstInvincibleChar(c)) return al;
    const sw = (Array.isArray(rec.f) && rec.f.length > 9) ? Number(rec.f[9]) : NaN;
    if (!isFinite(sw) || sw < 0 || sw >= al) return al;
    return sw;
  }

  _applyActionWindows(c, rec) {
    const endFrame = rec.startFrame + rec.al;
    const isBurst = rec.a === 'burst';
    const isDash = rec.a === 'dash';
    const isPlunge = rec.a === 'low_plunge' || rec.a === 'high_plunge';
    const isSkillHold = rec.a === 'skill' && rec.holdTier > 0;
    // D3/§5.8.2：rarity 严格 ===5（或芭芭拉）才是 Q 无敌；rarity 为 null/undefined 时保守处理（不再默认当 5★）
    const isBarbara = c.name === '芭芭拉';
    const isFiveStar = Number(c.rarity) === 5;
    const isFourStar = Number(c.rarity) === 4;
    // 无敌（§5.8.2）：瞬时冲刺到 can_queue_after；5★（含芭芭拉）Q 整个动作
    if (isDash) {
      c.invincibleUntil = Math.max(c.invincibleUntil, rec.startFrame + Math.max(1, rec.cq || 1));
      rec.grantedInvincible = true;
    }
    if (isBurst && (isFiveStar || isBarbara)) {
      c.invincibleUntil = Math.max(c.invincibleUntil, endFrame);
      rec.grantedInvincible = true;
      // v0.36 q-invuln-swap：动画段已在 rec.animAl(=to_swap) 自然结束，但 Q 无敌仍覆盖整个动作到 al；
      // 残留无敌尾 c.invincibleTailUntil 在下一动作/换人接管当帧被截断（见 _startAction / _onSwapInput），
      // 自然等到 al 时 invincibleUntil 自然到期（不截断）。to_swap==al（芭芭拉等）没有残留尾。
      if (Number(rec.animAl) > 0 && Number(rec.animAl) < Number(rec.al)) {
        c.invincibleTailUntil = endFrame;
        rec.invincibleTailUntil = endFrame;
      }
    }
    // 霸体：4★（芭芭拉除外）Q、下落攻击、长按开盾 E
    const shieldHold = isSkillHold && (this._variantHasShieldEffect(rec) || this._tableMarksShieldHold(c, rec));
    if ((isBurst && isFourStar && !isBarbara) || isPlunge || shieldHold) {
      c.superArmorUntil = Math.max(c.superArmorUntil, endFrame);
      rec.grantedSuperArmor = true;
    }
    // 可选全局表防御式支持（数据里可能不存在，不存在时完全按上面的规则）：
    //   TL_IMMUNITY[char]     → 该动作整个动作期间无敌
    //   TL_SHIELD_HOLD[char]  → 该动作视为“长按开盾” → 霸体（上面已处理）
    const immunity = this._specialTableEntry(
      (typeof TL_IMMUNITY !== 'undefined' && TL_IMMUNITY) ? TL_IMMUNITY : null, c);
    if (immunity !== null && this._tableVariantMatch(immunity, rec)) {
      c.invincibleUntil = Math.max(c.invincibleUntil, endFrame);
      rec.grantedInvincible = true;
    }
    // R-A9：瞬时冲刺开始 → 记录持续冲刺候选（键位状态在 dash 结束时复核）
    if (isDash) this._markSprintCandidate(c, rec);
    // R-A2–A5：腾空/下落窗口/滑翔（下落攻击的落地也在这里排期）
    this._applyAirWindows(c, rec);
  }

  /** 可选全局表读取：先按角色 key，再按 gcsim key（表不存在/没有该角色 → null） */
  _specialTableEntry(table, c) {
    if (!table || typeof table !== 'object' || !c) return null;
    if (Object.prototype.hasOwnProperty.call(table, c.key)) return table[c.key];
    const gk = c.def && c.def.gk;
    if (gk && Object.prototype.hasOwnProperty.call(table, gk)) return table[gk];
    return null;
  }

  /** 可选表条目是否命中当前动作变体；支持 true / 'burst' / 'burst|hold=1' / ['burst', …] / [{a,p}] */
  _tableVariantMatch(entry, rec) {
    if (!rec) return false;
    const a = rec.a || '';
    const p = rec.p || '';
    const variant = `${a}|${p || 'tap'}`;
    if (entry === true) return true;
    if (typeof entry === 'string') return entry === a || entry === variant;
    if (Array.isArray(entry)) return entry.some((x) => this._tableVariantMatch(x, rec));
    if (entry && typeof entry === 'object') {
      const ea = entry.action !== undefined ? entry.action : entry.a;
      if (ea !== undefined && String(ea) !== a) return false;
      const ep = entry.p;
      if (ep !== undefined && String(ep) !== p) return false;
      return true;
    }
    return false;
  }

  /** 可选全局表 TL_SHIELD_HOLD 是否把该动作标成“长按开盾” */
  _tableMarksShieldHold(c, rec) {
    const entry = this._specialTableEntry(
      (typeof TL_SHIELD_HOLD !== 'undefined' && TL_SHIELD_HOLD) ? TL_SHIELD_HOLD : null, c);
    if (entry === null) return false;
    return this._tableVariantMatch(entry, rec);
  }

  _variantHasShieldEffect(rec) {
    const shieldKind = this._kinds.indexOf('shield');
    for (const ef of rec.v.ef || []) {
      if (!Array.isArray(ef)) continue;
      if ((Number(ef[3]) | 0) === shieldKind) return true;
      const meta = this._statusMeta[this._statusKeyOf(ef)];
      if (meta && meta.kind === 'shield') return true;
    }
    return false;
  }

  _statusKeyOf(ef) {
    const idx = Array.isArray(ef) ? (Number(ef[0]) | 0) : 0;
    const keys = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS)) ? TL_STATUS_KEYS : [];
    return keys[idx] || `status#${idx}`;
  }

  _consumeStamina(c, rec) {
    this._staminaTo(this._frame);
    let cost = 0;
    // §5.9/预算 Q8：命座差分可以覆盖重击/冲刺的体力消耗（例如胡桃 C1 重击 25→0）。
    // 数据里有 stamina_cost 覆盖时优先用；否则沿用 v1 默认值（重击 20 / 冲刺 18）。
    const v = rec && rec.v;
    if (v && typeof v.stm === 'number' && isFinite(v.stm)) {
      if (rec.a === 'charge' || rec.a === 'dash') cost = Math.max(0, v.stm);
    } else if (rec.a === 'charge') cost = 20;
    else if (rec.a === 'dash') cost = 18;
    // §5.10 双风共鸣：体力消耗 -15%（乘算，最终消耗值；240 上限 / 25 每秒回复不变）。
    if (cost > 0 && this._anemoResonance && this._anemoResonance()) cost *= 0.85;
    if (cost > 0) c.stamina = Math.max(0, c.stamina - cost);
    c.staminaFrame = this._frame;
  }

  _staminaTo(frame) {
    for (const c of this.chars) {
      if (!(c.staminaFrame >= 0) || frame <= c.staminaFrame) continue;
      const dt = frame - c.staminaFrame;
      // R-A9 / R-A10：持续冲刺 25/s、滑翔 10/s 期间不回复（两者都按“凑数值”常量处理）
      const drain = (c.sprint && c.sprint.active) ? TL_SPRINT_STAMINA_PER_SEC
        : (c.glide ? TL_GLIDE_STAMINA_PER_SEC : 0);
      if (drain > 0) c.stamina = Math.max(0, c.stamina - drain * dt / 60);
      else if (!(c._laumaBleed && c._laumaBleed.active)) c.stamina = Math.min(TL_STAMINA_MAX, c.stamina + TL_STAMINA_REGEN_PER_SEC * dt / 60);
      c.staminaFrame = frame;
    }
  }

  _onActionEndEvent(rec) {
    if (!rec || rec.cancelled) return;
    const owner = this._ownerOfAction(rec);
    if (!owner || owner.action !== rec) return;
    this._endAction(owner, 'natural');
  }

  /**
   * v0.36 q-invuln-swap（用户 2026-12-20 口径 B）：目标角色（5★/芭芭拉）Q 的「动画段」在 to_swap=rec.animAl 结束。
   * 这一帧发出公开的 ActionEnd(reason=natural)（动作轴段/ready 用），但**不**结束动作本身：
   * 引擎内部动作仍到 rec.al 才自然结束（取消窗口 / 预输入缓冲 / active:burst 状态 / 命中口径都保持原样）；
   * 在 (to_swap, al] 被动作/换人/受击接管时，由原有的 _endAction(非 natural) 提前结束并截断无敌（不再重复发 ActionEnd）。
   */
  _onActionAnimEndEvent(rec) {
    if (!rec || rec.cancelled || rec.animEndEmitted) return;
    const owner = this._ownerOfAction(rec);
    if (!owner || owner.action !== rec) return;
    rec.animEndEmitted = true;
    this.rec.emit('ActionEnd', this._ms, {
      char: owner.key, action: rec.a, actionId: rec.actionId, endFrame: this._frame, endMs: this._ms, reason: 'natural',
    });
  }

  _ownerOfAction(rec) {
    for (const c of this.chars) if (c.action === rec) return c;
    return null;
  }

  /**
   * v0.12 / Q48 / D18：动作结束（含被取消）前，先把“本帧已到期、但还没轮到处理”的 tick 类事件按序处理掉。
   * 正常路径下 `phase` 排序已保证这些事件先执行；这里兜底 `_endAction` 由别的 tick 事件（例如敌人攻击）触发、
   * 或同一帧里还有 seq 更大的到期 hitmark / 效果的情况 —— 保证“结束帧 / 取消帧上到期的 hitmark、效果一定生效”。
   * 不含 actionEnd（避免 _onActionEndEvent 递归回到 _endAction）。
   */
  _flushDueTicks(rec) {
    if (!rec || !Array.isArray(rec.events)) return;
    const due = [];
    for (const ev of rec.events) {
      if (!ev || ev.dead || ev.done) continue;
      if (ev.kind === 'actionEnd') continue;
      if (ev.frame > this._frame) continue;
      due.push(ev);
    }
    // v0.21 / Q81（R-A14）：世界级 effectAdd 不挂 rec.events，但“结束/取消帧上到期的效果先生效”（Q48）同样适用——
    // 否则同一帧内更早 seq 的敌人攻击触发 interrupt 时，本帧到期的世界级效果会被“首个释放前取消”门槛误作废。
    if (Array.isArray(rec.worldEvents)) {
      for (const ev of rec.worldEvents) {
        if (!ev || ev.dead || ev.done) continue;
        if (ev.kind !== 'effectAdd') continue;
        if (ev.frame > this._frame) continue;
        due.push(ev);
      }
    }
    if (!due.length) return;
    due.sort((a, b) => (a.frame - b.frame) || (a.seq - b.seq));
    const savedMs = this._ms, savedFrame = this._frame;
    // v0.23 / Q94：本函数会把时钟临时拨回“本帧更早的事件时刻”再恢复；剩余接近时间同样按事件时刻取值并在结束后恢复。
    const savedApproach = {
      remain: this._enemyApproachRemainMs, at: this._enemyApproachAtMs,
      init: this._enemyApproachInitMs, spawn: this._enemyApproachSpawnMs,
    };
    for (const ev of due) {
      if (ev.dead || ev.done) continue;
      ev.done = true;
      this._ms = Math.max(savedMs, ev.tMs);
      this._frame = Math.max(savedFrame, ev.frame);
      this._enemyApproachRemainMs = this._approachRemainAtMs(ev.tMs);
      this._enemyApproachAtMs = ev.tMs;
      this._run(ev);
    }
    this._ms = savedMs;
    this._frame = savedFrame;
    // 只有“本帧 flush 期间没有发生敌人重生成（EnemyKill 会重新采样）”时才恢复；
    // 否则保留新生成的 approach 状态（init/spawn 已经是新值，不能再把 remain 拨回旧值）。
    if (this._enemyApproachInitMs === savedApproach.init && this._enemyApproachSpawnMs === savedApproach.spawn) {
      this._enemyApproachRemainMs = savedApproach.remain;
      this._enemyApproachAtMs = savedApproach.at;
    }
  }

  _endAction(c, reason) {
    if (!c || !c.action) return;
    const rec = c.action;
    // v0.12 / Q48 / D18：先把本帧到期的 tick 事件结算掉，再结束动作（否则结束帧上的 hitmark / 效果会被吞）
    this._flushDueTicks(rec);
    // v0.30：记录本次结束（类型/原因/帧）；`_activeStateToken` 仅在“同帧 cancel 替换”时视为前一动画仍在执行。
    c.lastActionEnd = { a: rec.a, reason: reason, frame: this._frame };
    rec.cancelled = true;
    rec.done = true;
    rec.endFrame = this._frame;
    c.action = null;
    // v0.39：Charlotte 长按 E 的静默移动随 E 动作收尾：自然结束且 W 仍按→交回原引擎 heldMoveCheck 发普通 walk；
    // 取消/换人/受击/死亡→关闭慢速区间与静默状态（不造伪动作）。
    this._onCharlotteSkillEnd(c, rec, reason);
    // v0.35 / C：下落攻击提前结束/被替换时，作废尚未触发的识别层恢复，识别回到旧的腾空状态口径
    // （自然结束到旧 al 时，同帧 phase0 的 _onAirLand 已先清掉标记）。
    if (c.plungeRecogGround && (Number(rec.actionId) | 0) === (c.plungeRecogActionId | 0)) {
      c.plungeRecogGround = false;
      c.plungeRecogFrame = 0;
      c.plungeRecogActionId = 0;
      c.plungeRecogToken = (c.plungeRecogToken | 0) + 1;
      this._syncRecogHist(c);
    }
    // v0.28：长按动态阶段收尾——
    //  · 剑/长柄 N1 自然结束：保留 hold 等 trigger（若 N1.al < trigger，期间动作段空档；若已松开且早于 trigger 则作废）；
    //  · 其余原因（cancel/switch/interrupt/death）或其它长按已落地动作：清掉 hold。
    if (this._hold && this._hold.charKey === c.key) {
      const h = this._hold;
      if (h.mode === 'chargeN1' && h.rec === rec && reason === 'natural') {
        if (h.releaseFrame !== null && h.releaseFrame < h.triggerFrame) this._hold = null;
      } else if (h.rec === rec || h.mode === 'chargeN1' || (h.auto && !h.rec)) {
        this._hold = null;
      }
    }
    // v0.36：受击打断 / 死亡 / 换人不延续按住移动（旧口径：这三类边界不自动放行输入）；cancel/natural 保留待提交，
    // 由当前动作之后的 _startAction 重排、或同帧/之后到期的 heldMoveCheck 在 to_walk 窗口提交。
    if ((reason === 'interrupt' || reason === 'death' || reason === 'switch')
      && this._moveHold && this._moveHold.charKey === c.key) this._moveHold = null;
    // R-A2 扩展：动作被取消/换人/受击/死亡提前结束时，作废由该动作打开的帧表下落窗口，
    // 防止窗口残留（最典型：万叶 E 后立刻换人 → 换回来还能凭空下落）。
    // 守卫：只有 fallFrom/fallUntil 仍与 rec.plungeWindow 完全一致才清理 ——
    //  - 自然结束帧上 airLand（phase 0）先跑，窗口已被清空 → 不再对应，no-op；
    //  - 滑翔 / X 已把窗口改写成新值 → 不误清（它们要继续生效）。
    const pw = rec.plungeWindow;
    if (pw) {
      if (c.fallFrom === pw.from && c.fallUntil === pw.until) {
        c.fallFrom = 0;
        c.fallUntil = 0;
        c.landFrame = 0;
        c.airToken = (c.airToken | 0) + 1;   // 作废已排期的 airLand，避免窗口结束后仍产出 land 事件
        if (c.grounded) {
          c.airborneKind = 'none';
          c.glide = false;
        } else {
          // 非地面：保留腾空种类，但按“窗口已结束”补一个 grace 落地，避免永远腾空
          c.glide = false;
          this._scheduleAirLanding(c, this._frame + TL_AIR_LAND_GRACE_FRAMES);
        }
      }
      rec.plungeWindow = null;
    }
    // R-A9：非 dash 动作结束时清掉上一段冲刺候选（必须在下面“放预输入”之前，
    // 否则新开始的 dash 候选会被旧动作的清理覆盖）
    if (rec.a !== 'dash') c.pendingSprint = false;
    // 无敌/霸体窗口随动作结束（§5.8.2：Q 被其他动作打断时无敌随动作结束）
    if (reason !== 'natural') {
      if (rec.grantedInvincible) c.invincibleUntil = Math.min(c.invincibleUntil, this._frame);
      if (rec.grantedSuperArmor) c.superArmorUntil = Math.min(c.superArmorUntil, this._frame);
      // v0.36 q-invuln-swap：非自然结束（含动画到 to_swap 之后的残留尾被接管）→ 残留无敌尾同帧清掉。
      c.invincibleTailUntil = 0;
    }
    // R-H4（§5.8.3）：受击打断且动作的“首个命中/效果”尚未释放 → 视为动作未执行，
    // 撤销本轮已应用的 CD 与资源，并取消该动作尚未触发的 cooldown/energy（D8 的例外）。
    const interruptBeforeRelease = reason === 'interrupt' && !rec.firstReleaseDone;
    if (interruptBeforeRelease) {
      // P3 补丁 / Q64：R-H4 视为动作未执行 → 清掉该动作登记的屏显 CD 历史（单充能区间 + 多充能消耗记录），
      // CD 事件会被下面作废。
      if (c.eCdPending && c.eCdPending.actionId === rec.actionId) c.eCdPending = null;
      if (Array.isArray(c.eCdScreen)) c.eCdScreen = c.eCdScreen.filter((x) => x && x.actionId !== rec.actionId);
      if (Array.isArray(c.eChargeHistory)) c.eChargeHistory = c.eChargeHistory.filter((x) => x && x.actionId !== rec.actionId);
      for (let i = rec.appliedCd.length - 1; i >= 0; i--) {
        const x = rec.appliedCd[i];
        if (x.multi) {
          // P4c 多充能新路回滚：恢复被消耗的充能 + 撤销本轮排的 cdRecharge/ready 项（用 token 作废旧事件）
          const cc = c.cdCharges && c.cdCharges[x.skill];
          if (cc) {
            cc.left = x.prevLeft;
            cc.ready = (x.prevReady || []).slice();
            c.cd[x.skill] = this._earliestChargeFrame(cc);
          } else {
            c.cd[x.skill] = 0;
          }
          c.cdFrames[x.skill] = 0;
          for (const ev of this._sched) {
            if (!ev.dead && ev.kind === 'cdRecharge' && ev.data && ev.data.token === x.token) ev.dead = true;
          }
        } else {
          // 单充能旧路（保持既有行为；charges 兼容字段一并恢复）
          c.cd[x.skill] = x.prev;
          c.cdFrames[x.skill] = 0;
          const cc = c.cdCharges && c.cdCharges[x.skill];
          if (cc && x.prevLeft !== null && x.prevLeft !== undefined) cc.left = x.prevLeft;
        }
        // R-H4 的 CD 回滚：轴聚合据此修剪/标记被撤销的 0 长度 CD 段
        // （已发出的历史 CooldownStart 事件不撤回、也不改写，只补这条“撤销”事件）
        this.rec.emit('CooldownReset', this._ms, {
          char: c.key, skill: x.skill, tMs: this._ms, frame: this._frame,
          reason: 'interrupt-before-release',
        });
      }
      if (rec.appliedCd.length) this.eCdResetCount++;
      for (let i = rec.appliedEnergy.length - 1; i >= 0; i--) {
        const d = rec.appliedEnergy[i];
        c.energy = tlCoreClamp(c.energy - d, 0, c.energyMax);
        this.rec.emit('EnergyChange', this._ms, { char: c.key, tMs: this._ms, delta: -d, reason: 'other' });
      }
      // P3 v1 / §2.5：逆序回滚本轮已应用的资源变化（规则产生的战斗意志增量也记在 appliedRes 里，一并回滚）。
      for (let i = rec.appliedRes.length - 1; i >= 0; i--) {
        const x = rec.appliedRes[i];
        if (!x || Math.abs(Number(x.delta) || 0) < 1e-9) continue;   // P3 补丁：0 变化不回滚、不发 r-h4 事件
        // v0.43-5 / A9：玩家级草露池（verdant/moonridge）的回滚按共享池恢复，并同步菈乌玛镜像资源。
        if (x.dewPool) {
          const st = this._dewPoolState();
          const host = this._charOf(x.dewHostKey) || c;
          if (x.dewPool === 'moonridge') {
            const before = Number(st.moonridge) || 0;
            st.moonridge = tlCoreClamp(before - x.delta, 0, 3);
            const dd = st.moonridge - before;
            if (Math.abs(dd) > 1e-9) this._dewEmitMoonridge(x.kind, dd, 'r-h4', rec, host);
          } else {
            const before = Number(st.verdant) || 0;
            st.verdant = tlCoreClamp(before - x.delta, 0, 3);
            const dd = st.verdant - before;
            if (Math.abs(dd) > 1e-9) this._dewEmitVerdant(x.kind, dd, 'r-h4', rec, host);
          }
          this._dewPlan();
          this._dewSyncChargeFrame();
          continue;
        }
        const rv = (c.res && x.name) ? c.res[x.name] : null;
        if (!rv) continue;
        rv.value = tlCoreClamp(rv.value - x.delta, 0, rv.max);
        this._emitResourceChange(c, { name: x.name, v: rv }, x.kind, -x.delta, 'r-h4', rec);
      }
      // P3 Wave2 / 兹白：特殊 E 被 R-H4 视为未执行 → 本次模式内特殊 E 次数一并回退（模式若仍激活才回退；
      // 已达次数上限而移除模式的那次打断属于极边缘情况，明确不做“恢复模式”，避免凭空复活状态）。
      if (rec.zibaiStrideUsed && c.zibaiMode) {
        const zr = tlCoreSpecialResourceRule(c);
        if (zr && zr.kind === 'zibai' && this._statusActive(c, zr.modeStatusKey)) {
          c.zibaiMode.used = Math.max(0, (c.zibaiMode.used | 0) - 1);
        }
        rec.zibaiStrideUsed = false;
      }
      if (rec.appliedCd.length || rec.appliedEnergy.length || rec.appliedRes.length) {
        this._noteOnce(`rh4-reset|${c.key}`, 'info',
          `${c.name} 的「${rec.a}」在首个命中/效果释放前被受击打断：视为未执行，重置本轮技能 CD 与已消耗资源`);
      }
      // v0.20 / Q74：世界级延迟效果在 R-H4 下同样属于“动作未执行” → 作废尚未触发的 late effectAdd
      // （它们不在 rec.events 里，上面的取消循环碰不到；非 R-H4 的取消/换人/自然结束/死亡仍保留）。
      if (Array.isArray(rec.lateEvents)) {
        for (const ev of rec.lateEvents) if (ev && !ev.done) ev.dead = true;
      }
      rec.appliedCd.length = 0;
      rec.appliedEnergy.length = 0;
      rec.appliedRes.length = 0;
    }
    // v0.21 / Q81 / R-A14：效果（ef）世界级排期的唯一取消判定 ——
    // 动作以**非自然**原因（cancel / switch / interrupt / death）结束且首个命中/效果尚未释放
    // （rec.firstReleaseDone === false）→ 作废该动作尚未触发的**全部世界级 effectAdd（含 late）**；
    // 首个命中/效果已释放 → 保留（世界级，与 CD/能量/资源同口径）；natural 自然结束不作废。
    // 注意：世界级 effectAdd 不挂 rec.events，下面的取消循环天然不碰；hitmark 仍按 D18 口径（循环里照旧处理）。
    if (reason !== 'natural' && !rec.firstReleaseDone) {
      for (const ev of rec.worldEvents || []) if (ev && !ev.done) ev.dead = true;
    }
    // 取消该动作尚未触发的事件（状态已添加的移除事件不在此列，效果继续存在）。
    // D8/R-H12：cooldown / energy 是世界级事件，动作取消/换人/自然结束**不**撤销；
    // 只有 R-H4（首个命中/效果前被打断）才把它们一起作废。
    // 判断口径用“是否已处理”（ev.done）：同一帧里还没轮到的事件也要作废，否则「同一帧先起手、后换人」
    // 会留下零长度动作的 CooldownStart（被取消的 E 仍然进 CD）。
    // v0.12 / Q48 / D18：本帧到期的 tick 事件已在 _flushDueTicks 里结算；这里只处理“排在本帧之后”的事件。
    // v0.12 / Q53：已发射（snapshot 帧 <= 结束帧）的投射物命中保留 —— 在途命中不受动作结束/取消影响。
    for (const ev of rec.events) {
      if (!ev || ev.dead || ev.done) continue;
      if (ev.kind === 'hit') {
        const info = this._hitmarkInfo(rec, ev.data && ev.data.hmIdx);
        if (info && info.launchFrame <= this._frame) continue;   // 已发射：保留命中
        ev.dead = true;
      } else if (ev.kind === 'hitLaunch') {
        ev.dead = true;
      } else if (ev.kind === 'effectAdd' || ev.kind === 'particleDrop' || ev.kind === 'actionEnd') {
        ev.dead = true;
      } else if (interruptBeforeRelease && (ev.kind === 'cooldown' || ev.kind === 'energy' || ev.kind === 'resource')) {
        // P3 v1 / §2.5：R-H4 时资源事件与 CD/energy 一致 —— 作废尚未触发的 resource 事件。
        // 注意：非 R-H4 的取消/换人/自然结束/死亡**不**作废（世界级语义，见上面 D8/R-H12 注释）。
        ev.dead = true;
      } else if (ev.kind === 'hpMech') {
        // v0.27 / P3：HP 规则事件（治疗 tick / 扣血 / BoL 等）。
        // 首个命中/效果前被打断（R-H4）→ 动作视为未执行，作废；已释放后取消/换人/自然结束 → 保留（领域/召唤物继续生效）。
        if (reason !== 'natural' && !rec.firstReleaseDone) ev.dead = true;
      }
    }
    // v0.36 q-invuln-swap：目标 Q 的公开 ActionEnd 已在动画段结束帧（to_swap）发出 → 内部真正结束/取消时不再重复发。
    if (!rec.animEndEmitted) {
      this.rec.emit('ActionEnd', this._ms, {
        char: c.key, action: rec.a, actionId: rec.actionId, endFrame: this._frame, endMs: this._ms, reason,
      });
    }
    // v0.22 / P3：桑多涅动作结束落点（E 的 6 帧扣点序列作废；CA 非自然结束立即退出解码模式）。
    this._ruleSandroneOnActionEnd(c, rec, reason);
    // v0.26 / P1-6 瓦雷莎：NS 中下落（fiery）动作结束 → 退出夜魂加持（plunge.go OnRemoved→clearNightsoulCB；next=Burst 的组合近似登记）。
    this._ruleVaresaOnActionEnd(c, rec, reason);
    // 预输入：自然结束/主动取消时把缓冲的输入放出来（同帧开始）；
    // 受击打断/死亡时硬直期间按键不生效（R-H5 简化：点按丢弃），缓冲一并丢弃。
    // R-H13/D13/Q45：放行前必须和普通按键走同一套校验（CD / 能量 / 硬直 / 换人 / 同角色动作），
    // 不满足就丢弃缓冲——不得直接 _startAction 绕过复检。
    const buf = this._buffer;
    if (buf && buf.charKey === c.key && !this._swapPending
      && reason !== 'interrupt' && reason !== 'death') {
      // v0.28：剑/长柄 LMB 预输入在 N1 自然结束帧（=to_charge）结算：仍按住且够阈值 → 起 charge；
      // N1 自然结束早于 holdWin（al < to_charge）→ 保留缓冲等 holdWin；窗口前松开且够阈值 → 丢弃（只有本次 N1）。
      let bufHeld = false;
      if (buf.holdKey === 'LMB' && rec) {
        const hm = this._holdModeFor(c, 'LMB');
        if (hm && hm.mode === 'chargeN1') {
          const P = (buf.pressFrame !== null && buf.pressFrame !== undefined && isFinite(Number(buf.pressFrame)))
            ? Number(buf.pressFrame) : this._frame;
          const thr = this._chargeThresholdFrames(c);
          const fAtk = (rec.f && rec.f[2] !== undefined) ? Number(rec.f[2]) : Number(rec.al) || 0;
          const fChg = (rec.f && rec.f[3] !== undefined) ? Number(rec.f[3]) : Number(rec.al) || 0;
          const c1 = buf.c1 || (buf.c1 = { P, thr, baseWin: rec.startFrame + fAtk, holdWin: Math.max(rec.startFrame + fChg, P + thr) });
          const rel = this._bufferReleaseFrame(buf);
          if (this._frame < c1.holdWin) {
            this._schedule(Math.max(this._frame + 1, c1.holdWin), 'bufferCheck', { token: buf.token });
            bufHeld = true;
          } else if (rel !== null && rel < c1.holdWin) {
            if (Math.max(0, rel - c1.P) >= c1.thr) { this._buffer = null; bufHeld = true; }
          } else {
            this._buffer = null;
            this._startAction(c, { action: 'charge', p: '', holdTier: 0, ni: 0 },
              this._inputInfo('LMB', c1.P, rel !== null ? rel : null));
            bufHeld = true;
          }
        }
      }
      if (!bufHeld) {
        this._buffer = null;
        const relIntent = this._canReleaseBuffer(c, buf, null);
        if (relIntent) this._releaseBufferStart(c, buf, relIntent, this._bufferInputInfo(buf));
      }
    } else if (buf && buf.charKey === c.key) {
      this._buffer = null;
    }
    // R-A9：瞬时冲刺结束（自然结束或 cancel）时，若冲刺键与移动键仍按住 → 进入持续冲刺。
    // 若刚放出了预输入动作（c.action 非空），说明是“连续 2 次瞬时冲刺”，不进入。
    if (rec.a === 'dash') {
      const canSprint = c.pendingSprint && !c.action
        && reason !== 'death' && reason !== 'interrupt' && reason !== 'switch';
      c.pendingSprint = false;
      if (canSprint && this._sprintKeysHeld()) this._beginSprint(c, 'dash-end');
    }
    // 受击/死亡/换人：持续冲刺立刻结束
    if (reason === 'death' || reason === 'interrupt' || reason === 'switch') {
      this._endSprint(c, reason);
    }
  }

  _onNormalReset(charKey, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    if ((c.normalResetToken | 0) !== (token | 0)) return;
    c.normalCounter = 0;
  }

  /* ================= 内部：命中 / 效果 / CD / 能量 / 粒子 ================= */

  /**
   * v0.37 / linked-charge：动作起手快照（只读）。
   * 只认“合成 timing-approx charge + 本轮白名单角色 + 当前真实状态激活”，返回给 ActionStart/Hit
   * 展示的独立快照对象；真实变体、其它角色、Q 禁用状态或到期后一律 null。不写 owner.statuses、
   * 不发 StatusAdd、不改伤害/反应/CD/资源。调用点必须在动作起手副作用之前。
   */
  _previewLinkedChargeAtStart(c, rec) {
    const v = rec && rec.v;
    const ph = v && v.placeholder;
    if (!c || !v || rec.a !== 'charge' || !ph || typeof ph !== 'object' || ph.kind !== 'timing-approx') return null;
    const rule = TL_PREVIEW_LINKED_CHARGE_RULES[c.key];
    if (!rule || rule.action !== rec.a || !this._statusActive(c, rule.statusKey)) return null;
    return {
      ruleId: rule.ruleId,
      label: rule.label,
      element: rule.element,
      elementId: rule.elementId,
      bonusPct: rule.bonusPct,
      snapshot: rule.snapshot,
      previewOnly: true,
    };
  }

  /**
   * v0.37 / linked-charge：事件展示元素的只读覆写（Hit/HitLaunch payload 用）。只认动作起手时已冻结的
   * rec.previewLinked；不改 _hitmarkInfo/info.element，后者继续是真实 hm 的物理(0)，供 _rxOnHit 等内部逻辑
   * 走原路。合成行只借时序、无 hxd/倍率/附着数据，不能因为展示为岩就凭空产生结晶/伤害等真实结果。
   */
  _previewHitElement(rec, info) {
    const raw = info ? (Number(info.element) | 0) : 0;
    const p = rec && rec.previewLinked;
    if (!p) return raw;
    const id = Number(p.elementId);
    return Number.isFinite(id) && id > 0 ? (id | 0) : raw;
  }

  /** 单个 hitmark 的帧信息（v0.12 / Q53）：snapshot = 发射/击中帧，damage = 命中帧；非投射物两者相同。 */
  _hitmarkInfo(rec, hmIdx) {
    const hm = (rec && rec.v && Array.isArray(rec.v.hm)) ? rec.v.hm[hmIdx] : null;
    if (!Array.isArray(hm)) return null;
    const snap = Number(hm[0]) || 0;
    let dmg = Number(hm[1]);
    if (!isFinite(dmg) || dmg < snap) dmg = snap;
    // v0.23 / Q93：hitlag 已把该 hitmark 的发射 / 命中事件后移（rec.hmLaunchShift / hmImpactShift）时，
    // 这里报出的“真实帧”必须同步后移——两条事件分别累计（投射物可能“发射已发生、命中在后”，两者位移不同）。
    const ls = (rec.hmLaunchShift && Number(rec.hmLaunchShift[hmIdx])) || 0;
    const is = (rec.hmImpactShift && Number(rec.hmImpactShift[hmIdx])) || 0;
    const extra = this._hitmarkExtra(rec, hmIdx);
    // v0.28：长按非最大档 shift / 最大档 floor 下的真实帧（hitLaunch/Hit/effect 同口径 clamp 到 ≥hitFloor/floor）
    const lf0 = this._holdEventFrame(rec, snap, 'hitLaunch');
    const if0 = this._holdEventFrame(rec, dmg, 'hit');
    return {
      snap, dmg, projectile: dmg > snap,
      launchFrame: lf0 + ls,
      impactFrame: if0 + is,
      abilityId: Number(hm[2]) | 0, element: Number(hm[3]) | 0,
      // v0.23 / Q93 / Q94：hxd 解包（hitlag 参数与 ICD 附着信息；无数据 = null，行为与旧版一致）
      hxd: extra ? extra.hxd : null,
      hitlag: extra ? extra.hitlag : null,
      icd: extra ? extra.icd : null,
    };
  }

  /**
   * v0.29：长按动态阶段下某 offset 事件的实际帧（与 _startAction 的 recEvFrame 同口径）。
   *  基准 = rec.startFrame(锚点 S) + queueFrame(offset) + holdShift；
   *  - 共同效果（effectAdd 且 sid|offset ∈ holdCommon）：固定 = S + queueFrame(offset)（不 shift、不受 entry 推迟）；
   *  - CD 起（kind='cooldown'）：永不因 entry clamp（非最大档纯 shift；最大档自然 offset）；
   *  - 其余（hitLaunch/hit/非共同 effectAdd/能量/粒子/资源/rx）：仍早于 holdEntryFrame（P+entry）时 clamp 到 entry 帧。
   */
  _holdEventFrame(rec, offset, kind, sid) {
    if (!rec) return 0;
    const anchor = Number(rec.startFrame) || 0;
    const qf = tlCoreQueueFrame(offset);
    // v0.39 / 爱可菲：与 _startAction 的 oV039 recEvFrame 同口径（raw≥22 + d；早期 effect 不动）。
    const v039D = Number(rec.v039Delay) || 0;
    if (v039D > 0) {
      if (kind === 'effectAdd' && (Number(offset) || 0) < TL_V039_ESCOFFIER.delayFromFrames) return anchor + qf;
      return anchor + qf + ((Number(offset) || 0) >= TL_V039_ESCOFFIER.delayFromFrames ? v039D : 0);
    }
    const common = rec.holdCommon;
    if (kind === 'effectAdd' && sid !== undefined && sid !== null && common
      && common.has(String(sid) + '|' + String(Number(offset) || 0))) return anchor + qf;
    const sh = Number(rec.holdShift) || 0;
    const f = anchor + qf + sh;
    if (kind === 'cooldown') return f;
    return Math.max(Number(rec.holdEntryFrame) || 0, f);
  }

  /**
   * v0.23 / Q93 + Q94：解包动作变体可选字段 `hxd[hmIdx]`（与 hm 等长）。
   * 元素约定（数据代理 v0.23 fixed）：null 或 [icdIdx, durabApplied, haltFrames, factor, flags]，
   * flags bit0 CanBeDefenseHalted、bit1 IsDeployable、bit2 appliesElement。
   * 防御式：hxd 缺失 / 该 hit 为 null / 长度不足 5 / 非数组 → 全部当“无 hitlag、无 ICD 数据”，不抛异常、不报警。
   * @returns {{hxd:any, hitlag:null|{haltFrames:number,factor:number,canBeDefenseHalted:boolean,isDeployable:boolean},
   *            icd:null|{icdIdx:number,durabApplied:number,appliesElement:boolean}}}
   */
  _hitmarkExtra(rec, hmIdx) {
    const hxd = (rec && rec.v && Array.isArray(rec.v.hxd)) ? rec.v.hxd[hmIdx] : null;
    if (!Array.isArray(hxd) || hxd.length < 5) return { hxd: null, hitlag: null, icd: null };
    const flags = Number(hxd[4]) | 0;
    return {
      hxd,
      hitlag: {
        haltFrames: Number(hxd[2]) || 0,
        factor: Number(hxd[3]) || 0,
        canBeDefenseHalted: !!(flags & 1),
        isDeployable: !!(flags & 2),
      },
      icd: {
        icdIdx: Number(hxd[0]) | 0,
        durabApplied: Number(hxd[1]) || 0,
        appliesElement: !!(flags & 4),
      },
    };
  }

  /** v0.23 / Q94（R-A21）：该 hit 是否落空（模块缺失 / 参数非法 → 恒 false = 旧行为“全部命中”） */
  _isHitMiss(owner, rec, approachRemainMs) {
    if (!(Number(approachRemainMs) > 0)) return false;
    if (typeof tlHlIsMiss !== 'function') return false;
    try {
      return !!tlHlIsMiss({
        weapon: owner ? owner.wp : '',
        action: rec ? rec.a : '',
        approachRemainMs: Number(approachRemainMs) || 0,
      });
    } catch (e) {
      return false;
    }
  }

  /** v0.23 / Q94：落空文案（模块缺失时用同口径本地兜底，保证 Hit.missText 字段可用） */
  _missText(remainMs) {
    if (typeof tlHlMissText === 'function') {
      try { return String(tlHlMissText(remainMs)); } catch (e) { /* 走本地兜底 */ }
    }
    const ms = Math.max(0, Number(remainMs) || 0);
    return '落空（剩余接近时间 ' + (ms / 1000).toFixed(2) + ' s）';
  }

  /**
   * v0.12 / Q50 / Q53：hitmark 的“发射 / 击中”时刻（snapshot 帧）。
   * 动作轴 tooltip 的「击中时间 / 发射时间」、hitmark 竖线、动作段 hit 标记、R-H4 的首个释放判定都以它为准；
   * 投射物的“命中帧”只在 `Hit` 事件里出现（伤害 / 判死 / 掉球 / 回能按命中帧）。
   */
  /**
   * v0.43-5 / 第三包-A8：布伦妮转换E（skillConvert）的元素覆写。
   * gcsim prune/skill.go:131-146：转换E的 AttackInfo.Element = c.skillConvertEle（skill.go:104 在真实
   * Swirl 回调里记下扩散元素；Skill() 初始施放时重置为 NoElement）。数据候选中该 hit 的静态元素只是 Pyro，
   * 仅用于展示/未扩散时的占位；真实命中（HitLaunch/Hit/Rx）必须跟随实际扩散元素。只对 转换E 的 skill 真实
   * hitmark 生效；初始E（ability 不同）、普攻/重击/爆发命中一律返回 0（不覆写）。
   */
  _pruneConvertElement(owner, rec, info) {
    if (!owner || !rec || !info) return 0;
    if (!this._v035GapIs(owner, '布伦妮', 'prune')) return 0;
    if (String(rec.a || '') !== 'skill') return 0;
    const ability = (this._abilities && this._abilities[info.abilityId]) || '';
    if (ability !== 'Clang Clang! Witch-tribution Comes! DMG') return 0;
    const ele = Number(owner.pruneConvertEle) | 0;
    return ele > 0 ? ele : 0;
  }

  _onHitLaunch(rec, hmIdx) {
    if (!rec) return;
    const info = this._hitmarkInfo(rec, hmIdx);
    if (!info) return;
    rec.firstReleaseDone = true;
    rec.hitLaunchCount = (rec.hitLaunchCount | 0) + 1;
    if (!rec.launchedHits) rec.launchedHits = [];
    rec.launchedHits[hmIdx] = true;
    const owner = this._ownerOfAction(rec) || this._charOf(rec.charKey);
    const convertEle = this._pruneConvertElement(owner, rec, info);
    const launchElement = convertEle > 0 ? convertEle : this._previewHitElement(rec, info);
    const launchPayload = {
      char: owner ? owner.key : String(rec.charKey || ''),
      actionId: rec.actionId,
      ability: this._abilities[info.abilityId] || '',
      frame: this._frame, tMs: this._ms,
      snapshotFrame: info.launchFrame, damageFrame: info.impactFrame,
      element: launchElement, elementName: (this._elements[launchElement] || ''),
      projectile: info.projectile,
    };
    if (rec.previewLinked) launchPayload.previewLinked = rec.previewLinked;
    this.rec.emit('HitLaunch', this._ms, launchPayload);
  }

  _onHitEvent(rec, hmIdx) {
    if (!rec) return;
    const info = this._hitmarkInfo(rec, hmIdx);
    if (!info) return;
    // v0.12 / Q53：动作结束后只允许“已经发射过的投射物”的命中（在途命中不受取消/换人影响）；
    // 发射前的命中事件不应残留（防御式丢弃，正常路径已在 _endAction 里作废）。
    if (rec.cancelled && !(rec.launchedHits && rec.launchedHits[hmIdx])) return;
    const owner = this._ownerOfAction(rec) || this._charOf(rec.charKey);
    rec.hitCount++;
    rec.firstReleaseDone = true;
    // v0.23 / Q94（R-A21）+ v0.24 / Q99（R-A22）：攻击落空判定 —— 只对“单手剑 / 双手剑 / 长柄武器的普攻 / 重击
    // + 剩余接近时间 > 0”成立。落空只影响展示与统计（Hit.miss / missText / tlStats.missCount）：仍照常发 Hit 事件、
    // 照常走既有规则；但落空 hit **不施加 hitlag**（见下方门控）且**不参与敌人判死 / 击杀**（不调用 _checkEnemyKill）。
    const approachRemainMs = this._approachRemainMs(this._ms);
    const miss = this._isHitMiss(owner, rec, approachRemainMs);
    if (miss) this.tlStats.missCount++;
    const convertEle = this._pruneConvertElement(owner, rec, info);
    const hitElement = convertEle > 0 ? convertEle : this._previewHitElement(rec, info);
    const hitPayload = {
      char: owner ? owner.key : String(rec.charKey || (rec.v && rec.v.c) || ''),
      actionId: rec.actionId,
      ability: this._abilities[info.abilityId] || '',
      frame: this._frame, tMs: this._ms,
      snapshotFrame: info.launchFrame, damageFrame: info.impactFrame,
      element: hitElement, elementName: (this._elements[hitElement] || ''),
      projectile: info.projectile,
      // v0.23：hitmark 下标（轴侧 tooltip 定位“落空 hitmark 行”用；旧字段全部保持不变）
      hitmarkIndex: hmIdx,
    };
    // v0.37 / linked-charge：仅展示层给合成重击的 Hit 覆写元素并附快照；info.element 保持原数据供命中判定/
    // 反应/其它内部规则使用（合成时序行无 hxd/伤害，不得靠“展示成岩”凭空触发结晶等真实反应）。
    if (rec.previewLinked) hitPayload.previewLinked = rec.previewLinked;
    if (miss) {
      hitPayload.miss = true;
      hitPayload.missText = this._missText(approachRemainMs);
      hitPayload.approachRemainMs = Math.round(approachRemainMs);
    }
    // v0.37 / 玛拉妮：Sharky's Bite 在命中 task 里先捕获/清0（mualani/attack.go:124-128），随后才 QueueAttack。
    // 标签已在上面的 hitPayload 固定为起手捕获值；这里清状态供第二发取0。取消且未到命中帧的动作不经过此处，保留原stack。
    if (owner && rec.v && rec.v.v037MualaniMomentum !== undefined && !rec.v037MualaniReset) {
      owner.mualaniMomentum = 0;
      rec.v037MualaniReset = true;
    }
    this.rec.emit('Hit', this._ms, hitPayload);
    // v0.37 / 闲云 Q 仙力助推：以有效下落攻击事件扣层（对应 gcsim OnApplyAttack；起手/输入不扣，取消在命中前不扣）。
    if (owner) this._ruleXianyunOnPlungeHit(owner, rec);
    // v0.23 / Q92（R-RX2–R-RX5）：命中元素附着 + 简化 ICD + 反应判定（落空不施加；模块/数据缺失 → 跳过）。
    // 顺序：先发 Hit 再结算反应（同一 hit 的反应事件在命中帧、Hit 之后）；反应规则产生的能量/粒子/CD/状态
    // 都是世界级事件，不挂 rec.events、不受动作取消影响（与 D8/R-H12 的 CD/资源口径一致）。
    this._rxOnHit(owner, rec, info, miss);
    // P3 v1 / §2.4：玛薇卡 普攻命中 → 战斗意志 +1.5（6 帧 ICD；只对 rec.a==='attack' 的命中）。
    if (owner) this._ruleMavuikaOnAttackHit(owner, rec);
    // v0.23 / P1（规格 §2.3）：玛薇卡 bike 普攻每个 hitmark -1 夜魂值（attack.go:79/171-175；
    // 源码在命中 task 里调用 reduceNightsoulPoints(1)，受 Q 免消耗窗口 ×0 约束）。
    if (owner) {
      const nsRule = tlCoreNsValueRule(owner);
      if (nsRule && nsRule.armament && Number(nsRule.bikeNaHitCost) > 0 && rec.a === 'attack') {
        const nst = owner.nsState;
        if (nst && nst.mode === 'bike' && this._nsActiveKey(owner) && !this._nsFreeNow(owner, nsRule, nst)) {
          this._nsConsume(owner, nsRule, Number(nsRule.bikeNaHitCost), null);
        }
      }
    }
    // P3 Wave2：兹白 模式内普攻命中 → 时隙浮光 +5（30 帧 ICD）。
    if (owner) this._ruleZibaiOnAttackHit(owner, rec);
    // v0.26 / P3 丝柯克 A1：七相一闪/技能态重击（"Charge (Skill) 0/1/2"）命中 → 吸收全部虚空裂隙
    // （charge.go:101-111 每段挂 absorbVoidRiftCB；asc.go:49-65 只认敌方目标、与落空无关）。第一段吸完后队列清空，
    // 后两段为空操作。落空 hit 仍发 Hit 事件（CB 在 gcsim 命中回调里同样会触发）→ 不按 miss 跳过。
    if (owner) this._ruleSkirkOnHit(owner, rec, hitPayload);
    // v0.26 / P1-3 玛拉妮 A1：夜魂加持中「鲨鲨撕咬」命中 → +20f 若仍在 NS 则夜魂值 +20（每次进入 NS 最多 2 次）。
    if (owner) this._ruleNsOnAttackHit(owner, rec, hitPayload);
    if (owner) this._ruleWandererOnAttackHit(owner, rec, hitPayload);
    // v0.43-5 / 第三包：布伦妮转换E的 makeC1CB / c4Ricochet（A1模块尚未接入，见方法注释边界）。
    if (owner) this._rulePruneOnCallbackHit(owner, rec, hitPayload);
    // v0.29：希诺宁 A1「四境之约」（xilonen/asc.go:22-111）：NS 中 Blade Roller 普攻 / NS 高下落命中 → +35 / 6f ICD / 满 90 清 0。
    // 落空 hit 仍发 Hit 事件并照常走既有规则（见上 miss 注释；与玛拉妮 A1/丝柯克 A1 同口径）。
    if (owner) this._ruleXilonenA1OnHit(owner, rec, hitPayload);
    // v0.27 / P4c：命中时的命座机制（TL_CONS_MECH 门控；伊法 C1 Tonic Shot 回能 +6 / 480f ICD）。
    if (owner) this._ruleConsMechOnHit(owner, rec, info);
    // v0.27 / P3：命中型 HP 规则（芭芭拉/心海普攻重击治疗、七七符箓治疗、阿蕾奇诺 NA 消耗生命之契）。
    // 落空不触发（没有接触；与 hitlag / 敌人判死同口径）。
    if (owner && !miss) this._hpOnHit(owner, rec, hmIdx);
    // v0.23 / Q93（R-A19）+ v0.24 / Q99（R-A22）：命中后的 hitlag 冻结。落空不施加（没有接触，Q99 明确）；
    // 命中被取消/换人/打断的动作不施加。
    if (!miss) this._applyHitlagOnHit(rec, hmIdx, info, owner);
    // v0.24 / Q99（R-A22）：落空 hit 不参与敌人判死 / 击杀（不触发 EnemyKill / 转火 / 掉落）。
    if (!miss) this._checkEnemyKill();
  }

  /**
   * v0.23 / Q93 / R-A18–R-A19：命中帧施加 hitlag 冻结，返回本次冻结帧数（0 = 未施加）。
   *
   * 门控（顺序与历史设计文档一致）：
   *   1) 模块 `tlHlFramesOf` 存在（缺失 → 0，旧行为等价）；
   *   2) 动作仍在执行：`c.action === rec` 且未 cancelled（已结束 / 换人 / 受击打断 / 在途投射物命中都不再施加）；
   *   3) 动作范围：普攻 / 重击（aim 不启用；技能 / 爆发 / 下落 / 冲刺不启用）；
   *   4) 数据 `hxd[hmIdx]` 存在且 `isDeployable=false` 且 `haltFrames>0`（haltFrames=0 属正常现象，不报警）；
   *   5) 同一 hit 只生效一次（rec.hitlagDone[hmIdx]）；
   *   6) 冻结帧 frozen = tlHlFramesOf(hitlagInfo, 敌人当前 HP 比例) > 0。
   *
   * 冻结效果（R-A19）：
   *   - `rec.al += frozen`；取消窗口帧 `rec.f` **复制后**把“>= 当前帧相对起点的窗口帧”同幅后移；
   *   - rec.events 里尚未触发（!done && !dead）且 frame > 当前帧的 hitLaunch / hit / effectAdd 后移，
   *     actionEnd（含本帧 phase=1 的同一帧结束事件）无条件后移；
   *   - `normalReset`（不挂 rec.events）按 (charKey, token) 在 this._sched 里找到后同步后移；
   *   - 改完 frame/tMs 后重排 this._sched；
   *   - **世界级事件不后移**（cooldown / energy / particle* / resource / nsTick / sandroneTick / 状态到期 /
   *     敌人攻击 / rec.worldEvents 里的世界级 effectAdd / 下落窗口）：R-A19 明确的近似。
   * 统计：rec.hitlagShift / rec.hitlagCount 与 this.tlStats，并发 `Hitlag` 事件（char/actionId/frames/defHalted/
   * haltFrames/factor）。
   */
  _applyHitlagOnHit(rec, hmIdx, info, owner) {
    if (!rec || typeof tlHlFramesOf !== 'function') return 0;
    const c = owner || this._ownerOfAction(rec);
    if (!c || c.action !== rec || rec.cancelled) return 0;
    if (typeof tlHlIsHitlagAction === 'function') {
      if (!tlHlIsHitlagAction(rec.a)) return 0;
    } else if (rec.a !== 'attack' && rec.a !== 'charge') {
      return 0;
    }
    if (!rec.hitlagDone || typeof rec.hitlagDone !== 'object') rec.hitlagDone = {};
    if (rec.hitlagDone[hmIdx]) return 0;
    const extra = (info && info.hitlag !== undefined) ? info : this._hitmarkExtra(rec, hmIdx);
    const hl = extra && extra.hitlag;
    if (!hl || hl.isDeployable) return 0;
    if (!(Number(hl.haltFrames) > 0)) return 0;
    const hpPct = this._enemyHpPct(this._ms);
    let frozen = 0;
    try { frozen = Number(tlHlFramesOf(hl, hpPct)); } catch (e) { frozen = 0; }
    frozen = Math.round(isFinite(frozen) ? frozen : 0);
    if (!(frozen > 0)) return 0;
    rec.hitlagDone[hmIdx] = true;
    const defHalted = hpPct < 0.5 && !!hl.canBeDefenseHalted;
    const atFrame = this._frame;
    // 1) 动作剩余时长（累计；endFrame 由 actionEnd 事件承载，不在这里写）
    rec.al = Math.max(1, (Number(rec.al) | 0) + frozen);
    // 2) 取消窗口帧：f 与变体对象共享，必须复制后再改；只后移“冻结点及之后”的窗口（相对动作起点）。
    const rel = Math.max(0, atFrame - rec.startFrame);
    if (Array.isArray(rec.f)) {
      const nf = rec.f.slice();
      for (let i = 0; i < nf.length; i++) {
        const v = Number(nf[i]);
        if (isFinite(v) && v >= rel) nf[i] = v + frozen;
      }
      rec.f = nf;
    }
    // 3) 未来事件后移（发射 / 命中分别累计到 hmLaunchShift / hmImpactShift，供 _hitmarkInfo 报真实帧）
    const hmLaunchShift = Array.isArray(rec.hmLaunchShift) ? rec.hmLaunchShift : (rec.hmLaunchShift = []);
    const hmImpactShift = Array.isArray(rec.hmImpactShift) ? rec.hmImpactShift : (rec.hmImpactShift = []);
    let touched = false;
    for (const ev of rec.events) {
      if (!ev || ev.done || ev.dead) continue;
      let delta = 0;
      const idx = ev.data ? (Number(ev.data.hmIdx) | 0) : -1;
      if (ev.kind === 'hitLaunch') {
        if (ev.frame > atFrame) {
          delta = frozen;
          if (idx >= 0) hmLaunchShift[idx] = (Number(hmLaunchShift[idx]) || 0) + frozen;
        }
      } else if (ev.kind === 'hit') {
        if (ev.frame > atFrame) {
          delta = frozen;
          if (idx >= 0) hmImpactShift[idx] = (Number(hmImpactShift[idx]) || 0) + frozen;
        }
      } else if (ev.kind === 'effectAdd') {
        // 只有挂在 rec.events 上的“动作内”effectAdd 才后移；世界级 effectAdd 不在这里（天然不动）。
        if (ev.frame > atFrame) delta = frozen;
      } else if (ev.kind === 'actionEnd') {
        // 动作结束帧一定后移：命中恰好落在结束帧时该事件是“本帧 phase=1、尚未处理”，也要延后。
        delta = frozen;
      }
      if (delta > 0) { ev.frame += delta; ev.tMs = tlCoreMsOf(ev.frame); touched = true; }
    }
    // 4) normalReset（普攻连段超时）：不在 rec.events 里，按当前 token 在调度队列中找。
    for (const ev of this._sched) {
      if (!ev || ev.done || ev.dead) continue;
      if (ev.kind !== 'normalReset' || !ev.data) continue;
      if ((Number(ev.data.token) | 0) !== (Number(c.normalResetToken) | 0)) continue;
      if (ev.frame <= atFrame) continue;      // 本帧已到期的由 D18 flush 结算，不重复后移
      ev.frame += frozen;
      ev.tMs = tlCoreMsOf(ev.frame);
      touched = true;
    }
    if (touched) this._resortSched();
    // 5) 统计 + Hitlag 事件
    rec.hitlagShift = (Number(rec.hitlagShift) || 0) + frozen;
    rec.hitlagCount = (Number(rec.hitlagCount) || 0) + 1;
    this.tlStats.hitlagCount++;
    this.tlStats.hitlagFrames += frozen;
    this.rec.emit('Hitlag', this._ms, {
      char: c.key, actionId: rec.actionId, frame: atFrame, tMs: this._ms,
      frames: frozen, defHalted, haltFrames: Number(hl.haltFrames) || 0, factor: Number(hl.factor) || 0,
      hpPct, hitlagShift: rec.hitlagShift, hitmarkIndex: hmIdx,
    });
    return frozen;
  }

  /**
   * v0.37 / 闲云 Q「暮集竹星」仙力助推：gcsim xianyun/burst.go:107-170 OnApplyAttack 订阅的等价点。
   * 只有当前前台角色真实产生了一次 low/high plunge 攻击事件（本引擎的 Hit，不是输入/起手），且其
   * xianyun-airborne-buff 仍激活、闲云仍有层数、距上次有效消耗 ≥3 帧才扣 1 层；归零删除全队 buff。
   * 同一动作的碰撞/多段同一帧受3帧损失ICD只扣一次；取消在命中前无 Hit 不扣。落空仍会发 Hit（gcsim
   * ApplyAttack 在 hit test 之前 Emit OnApplyAttack），口径同样不因 miss 豁免。占位普通单段命中同样消耗。
   */
  _ruleXianyunOnPlungeHit(owner, rec) {
    if (!owner || !rec) return;
    const isPlungeAttack = rec.a === 'low_plunge' || rec.a === 'high_plunge'
      || !!(rec.v && rec.v.pl);
    if (!isPlungeAttack) return;
    if (this.foreground !== owner.key) return;               // gcsim 只认当前 active 的 AttackEvent
    if (!this._statusActive(owner, TL_XIANYUN_ASSIST_STATUS)) return;
    let caster = null;
    for (const x of this.chars || []) {
      if ((x.key === '闲云' || x.name === '闲云') && x.xianyunAssist) { caster = x; break; }
    }
    if (!caster || !caster.xianyunAssist) return;
    const ast = caster.xianyunAssist;
    if ((ast.stacks | 0) <= 0) return;
    if (ast.lastHitFrame !== null && ast.lastHitFrame > -1000000
      && this._frame - ast.lastHitFrame < TL_XIANYUN_ASSIST_LOSS_ICD) return;
    ast.lastHitFrame = this._frame;
    ast.stacks = (ast.stacks | 0) - 1;
    ast.consumed = (ast.consumed | 0) + 1;
    ast.lastConsume = { frame: this._frame, char: owner.key, action: rec.a, actionId: rec.actionId };
    if (ast.stacks <= 0) this._ruleXianyunExhaustAssist(caster, 'xianyun-assist-exhausted');
  }

  /** 8层耗尽：与 gcsim burst.go:163-166 一致，删除全队（含闲云自己、后台）xianyun-airborne-buff。 */
  _ruleXianyunExhaustAssist(caster, reason) {
    if (!caster) return;
    if (caster.xianyunAssist) caster.xianyunAssist.stacks = 0;
    for (const a of Array.from(this.chars || [])) {
      if (a && a.statuses && a.statuses.get(TL_XIANYUN_ASSIST_STATUS)) {
        this._removeStatusNow(a, TL_XIANYUN_ASSIST_STATUS, reason || 'xianyun-assist-exhausted');
      }
    }
  }

  /** 闲云 Q 真实 effect 成功施加 buff 后：同帧同 duration 扩散 team，并重置8层；离场不清，到期统一清。 */
  _ruleXianyunOnAssistAdded(owner, statusKey, entry, existed, rec, flags) {
    if (!owner || statusKey !== TL_XIANYUN_ASSIST_STATUS) return;
    if (owner.key !== '闲云' && owner.name !== '闲云') return;
    const dur = Number(entry && entry.durationFrames) | 0;
    owner.xianyunAssist = {
      stacks: TL_XIANYUN_ASSIST_STACKS, consumed: 0, lastHitFrame: -1000000,
      sourceAction: String(rec && rec.a || 'burst'), sourceFrame: this._frame,
    };
    if (!(dur > 0)) return;
    const kind = String(entry.kind || 'status');
    const op = String(entry.op || 'added');
    const offAxis = !!entry.offAxis;
    for (const ally of this.chars || []) {
      if (!ally || ally === owner) continue;
      const token = ++this._statusToken;
      const ae = {
        key: statusKey, kind, op, src: String(rec && rec.a || 'burst'), offAxis,
        startFrame: this._frame, endFrame: this._frame + dur, durationFrames: dur, infinite: false,
        token, stacks: 1, xianyunTeam: true, sourceOwner: owner.key,
      };
      ally.statuses.set(statusKey, ae);
      this._syncRecogHist(ally);
      this.rec.emit('StatusAdd', this._ms, {
        char: ally.key, key: statusKey, kind, frame: this._frame, tMs: this._ms,
        durationFrames: dur, infinite: false, operation: op, offAxis,
        late: !!(flags && flags.late), world: !!(flags && flags.world),
        teamSource: 'xianyun-burst', teamRule: 'xianyun-adeptal-assistance', sourceOwner: owner.key,
      });
      this._schedule(this._frame + dur, 'effectRemove', { charKey: ally.key, statusKey, token });
    }
  }

  /** 闲云自己的 buff 自然到期后同步删除其余队员（各人旧 token 的到期任务再跑时自然 no-op）。 */
  _ruleXianyunOnAssistExpired(owner) {
    if (!owner || (owner.key !== '闲云' && owner.name !== '闲云')) return;
    if (owner.xianyunAssist) owner.xianyunAssist.stacks = 0;
    for (const a of Array.from(this.chars || [])) {
      if (a && a !== owner && a.statuses && a.statuses.get(TL_XIANYUN_ASSIST_STATUS)) {
        this._removeStatusNow(a, TL_XIANYUN_ASSIST_STATUS, 'expire');
      }
    }
  }

  _onEffectAdd(rec, efIdx, late, worldLevel) {
    // v0.20 / Q74：late（世界级延迟任务）在动作结束/取消后仍要生效；其余效果保持 D18 取消口径。
    // v0.21 / Q81 / R-A14：start_delay<=al 的 effect 同样是世界级（worldLevel），动作结束后仍要生效。
    const world = !!(worldLevel || late);
    if (!rec || (rec.cancelled && !world)) return;
    // 动作结束后 rec 已不是前台动作（换人/新动作/受击/死亡），世界级任务按 charKey 兜底解析 owner。
    const owner = this._ownerOfAction(rec) || (world ? this._charOf(rec.charKey) : null);
    if (!owner) return;
    const v = rec.v;
    const ef = (v.ef || [])[efIdx];
    if (!Array.isArray(ef)) return;
    const statusKey = this._statusKeyOf(ef);
    // v0.26 / 审计 P1-1：基尼奇 Q 的 NS 数据行（`nightsoul-blessing@0/d574` = 探针上下文“剩余 472 + 102”）由
    // `nsExtendOnAction` 接管：Q 起手已在 `_ruleNsOnActionStart` 把当前 NS 到期延长 +102；这里不再按普通 effectAdd
    // 施加（否则冷 Q 会凭空进入 NS、NS 中 Q 会被重置成 610/574）。E 的 NS 行（rec.a='skill'）不受影响。
    if (owner && tlCoreIsNightsoulKey(statusKey)) {
      const nsr = tlCoreNsValueRule(owner);
      if (nsr && nsr.nsExtendOnAction && rec.a === String(nsr.nsExtendOnAction.action || '')) {
        rec.firstReleaseDone = true;
        return;
      }
    }
    // v0.26 / P1-6 瓦雷莎：夜魂加持数据行的条件施加（冷下落 +25 点 ≠40 不进入；NS 中 Q / 下落不刷新 900）。
    if (owner && tlCoreIsNightsoulKey(statusKey)) {
      if (this._ruleVaresaOnEffectAdd(owner, rec, statusKey) === 'skip') { rec.firstReleaseDone = true; return; }
    }
    // v0.22 / v3.4：施加前提（efp，与 ef 等长）。不满足 → **跳过施加**：不发 StatusAdd、不排 effectRemove、
    // 不设 rec.firstReleaseDone（research §2.4），WorldNote 每 (角色, 状态键) 只写一次。
    // efp 缺省 / null / 空数组 = 无前提 → 逐帧与旧行为等价。
    const efp = (rec.v && Array.isArray(rec.v.efp)) ? rec.v.efp[efIdx] : null;
    if (Array.isArray(efp) && efp.length) {
      const gate = this._efpGate(owner, efp);
      if (!gate.ok) {
        this._noteOnce(`efp|${owner.key}|${statusKey}`, 'info',
          `${owner.name} 的「${statusKey}」施加前提不满足（${gate.reason}；数据 efp），本次跳过施加（不当作错误）`);
        return;
      }
    }
    // v0.25 / Q102：NS 结束帧引擎已按源码窗口补上 `*-plunge-available`（E 重按的 +0 帧数据 ef 在下一帧才到，
    // 属同一窗口）→ 去重跳过，避免刷新 startFrame 把落地从 +37/+42 拖后 1 帧。自然耗尽时 NS 仍激活，不跳过。
    if (this._isRedundantEnginePlungeEffect(owner, statusKey)) {
      rec.firstReleaseDone = true;
      return;
    }
    // W2 / E1：状态源码规则给出的实际最大帧覆盖数据 dur（数据的 dur 只是 gcsim AddStatus 写入的最大值 / 观测值，inf 也只是 -1）。
    // 规则命中时忽略 ef[2]（包括 inf）；未命中/规则未给时长时沿用数据 dur（含 0 = 不排移除）。
    let dur = Number(ef[2]) || 0;
    const statusRule = tlCoreStatusRule(owner.key, owner.name, statusKey);
    if (statusRule) {
      const ruleFrames = tlCoreStatusRuleMaxFrames(statusRule, owner, rec);
      if (ruleFrames > 0) dur = ruleFrames;
    }
    const kindIdx = Number(ef[3]) | 0;
    const opIdx = Number(ef[4]) | 0;
    const kind = this._kinds[kindIdx] || (this._statusMeta[statusKey] && this._statusMeta[statusKey].kind) || 'status';
    const op = this._ops[opIdx] || 'added';
    // v0.13 / Q55 / R-B2：ef 第 6 元素 offAxis=1 表示“引擎照常施加状态、增益轴不画段”。
    // 只写进事件/状态条目供轴聚合过滤；状态施加、去重兜底、R-H4 首个效果判定、移除排期完全不变。
    const offAxis = ef.length > 5 && (Number(ef[5]) | 0) === 1;
    const token = ++this._statusToken;
    const entry = {
      key: statusKey, kind, op, src: rec.a, offAxis,
      startFrame: this._frame, endFrame: dur > 0 ? this._frame + dur : null,
      durationFrames: dur, infinite: !(dur > 0), token, stacks: 1,
    };
    const existed = owner.statuses.get(statusKey) || null;
    // D7/R-H11 兜底：同一角色同一 status_key、同一 startFrame + 同一 durationFrames 的重复登记
    // （数据构建期把同一动作在多个 status_contexts 下观测到的 effects 合并后可能出现两条）只发一条。
    // 不同开始时间（刷新）或不同 duration 的登记仍然保留。
    if (existed && (existed.endFrame === null || existed.endFrame > this._frame)
      && (existed.startFrame | 0) === (this._frame | 0)
      && (Number(existed.durationFrames) | 0) === (Number(dur) | 0)) {
      rec.firstReleaseDone = true;
      return;
    }
    if (existed && existed.endFrame !== null) entry.stacks = (existed.stacks | 0) + 1;
    owner.statuses.set(statusKey, entry);
    this._syncRecogHist(owner);               // v0.27 / P2：状态表增删 → 识别可用性历史（NS / 特殊 E 态）
    rec.firstReleaseDone = true;
    this.rec.emit('StatusAdd', this._ms, {
      char: owner.key, key: statusKey, kind, frame: this._frame, tMs: this._ms,
      durationFrames: dur, infinite: !(dur > 0), operation: op, offAxis: !!offAxis,
      // v0.20 / Q74：世界级延迟任务（动作已结束/被取消后才施加），轴侧只作诊断/tooltip 用，不改变段语义
      late: !!late,
      // v0.21 / Q81/R-A14：世界级 effectAdd（late=1 ∨ start<=al）；与 late 同口径，只是来源不同
      world: !!world,
    });
    // v0.23 / Q92（R-RX8）+ v0.26 / Q108：效果元素附着（TL_ELEM_APP）——按状态实例 token / tick 列表排期。
    // 放在 effectRemove 排期**之前**：末跳命中帧 == 状态到期帧时，同帧 rxElemApp（seq 更小）先于 effectRemove 结算，
    // 保证「offset == duration 仍出伤」且 StatusRemove 在末跳之后（D18：到帧 tick 先于动作切换/状态收尾）。
    this._rxOnEffectAdded(owner, statusKey, entry, existed, String(rec.a || ''));
    if (dur > 0) {
      // 状态移除事件不挂在动作上（动作取消后已释放的效果仍然继续存在）
      this._schedule(this._frame + dur, 'effectRemove', { charKey: owner.key, statusKey, token });
    }
    // v0.22 / P3：夜魂加持施加/刷新 → 夜魂值进入/刷新 + 启动逐点 tick；
    // 白燧等辅助状态施加 → 若 NS 已激活则恢复其 tick（茜特菈莉 opal-fire-state）。
    if (owner) {
      this._ruleNsOnStatusAdded(owner, statusKey, existed, rec);
      this._ruleNsOnAuxStatusAdded(owner, statusKey);
      // v0.25 / Q102：NS（switchForbidden）→ 持续腾空；`*-plunge-available` → NS 结束 / 下落窗口
      this._rulePersistentAirOnStatusAdded(owner, statusKey);
      // v0.27 / P3：HP 规则表状态触发（班尼特 Q 领域 tick / 芭芭拉 E / 七七 E / 心海 E / 芙宁娜 E 扣血）与阿蕾奇诺红死之宴同步
      this._hpOnStatusAdded(owner, statusKey, op, existed, rec);
    }
    // P3 Wave2：兹白模式状态（zibai-skill）→ radiance 规则（模式实例/首拍 ticker/C1/未建模诊断）。
    if (owner) this._ruleZibaiOnModeEffectAdded(owner, statusKey, existed);
    // v0.37 / 闲云 Q「暮集竹星」：真实 effect 成功施加后扩散团队仙力助推（连同层数重置；祇有297，不扩散 xianyun-burst）。
    if (owner) this._ruleXianyunOnAssistAdded(owner, statusKey, entry, existed, rec, { late, world });
    // v0.43-5 / 菈乌玛鹿形态：状态实际施加的同帧启动逐帧体力账本（源码意图见 charge.go:49,93-102,149-160）。
    if (owner) this._ruleLaumaOnDeerStatusAdded(owner, statusKey, entry);
  }

  _onEffectRemove(charKey, statusKey, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    const cur = c.statuses.get(statusKey);
    if (!cur) return;
    if (token !== undefined && token !== null && cur.token !== token) return; // 已被刷新：保留新实例
    if (cur.endFrame !== null && cur.endFrame > this._frame) return;
    // v0.26 / Q108：自然到期且该实例排过 tick 列表（rxTickMaxFrame）→ 登记末跳/飞行命中宽限（只在 effectRemove 自然到期时）。
    // 刷新链（白朮护盾）：只有到期帧正好落在链尾锚点 rxTickChainEnd 才登记（链中途断掉 → 剩余 tick 作废）。
    {
      const tickMax = Number(cur.rxTickMaxFrame);
      if (cur.endFrame !== null && cur.endFrame !== undefined && isFinite(tickMax) && tickMax >= cur.endFrame) {
        const chain = cur.rxTickGateKind === 'chain';
        const record = !chain || Math.abs(Number(cur.rxTickChainEnd) - Number(cur.endFrame)) <= 1;
        if (record) {
          const gate = chain ? (Number(cur.rxTickChainKey) | 0) : (Number(cur.token) | 0);
          if (gate > 0) {
            const map = this._rxExpiredTicks || (this._rxExpiredTicks = new Map());
            map.set(gate, {
              charKey: c.key, statusKey: String(statusKey), endFrame: Number(cur.endFrame), maxFrame: tickMax,
              tickEpoch: Number(cur.rxTickEpoch) | 0,   // v0.29：recast tick 重锚后旧 epoch 的末跳事件仍须作废
            });
            if (map.size > 512) { const k = map.keys().next().value; map.delete(k); }
          }
        }
      }
    }
    // v0.30：达达利亚近战 30s 自然退出的兜底：正常路径由 phase=0 的 'tartaMeleeExpire' 在 eCast+1800 结算并删除 melee
    // （见 _onTartaMeleeExpire；对应 gcsim skill.go:139-145 → onExitMeleeStance(0)）。若走到这里说明到期事件未结算/melee 由
    // 数据 effectRemove 自然到期（eCast+1801，+1 为状态施加口径）：仍按动态公式补设 CD（≥30s 段 45s / C1 2160；C6 reset）。
    if (statusKey === 'tartagliamelee' && tlCoreIsTartaglia(c)
      && c.tartaECastFrame !== undefined && c.tartaECastFrame !== null) {
      this._tartaMeleeExitCd(c, this._frame - Number(c.tartaECastFrame));
    }
    c.statuses.delete(statusKey);
    this.rec.emit('StatusRemove', this._ms, {
      char: c.key, key: statusKey, frame: this._frame, tMs: this._ms, reason: 'expire',
    });
    this._syncRecogHist(c);                   // v0.27 / P2：状态到期 → 识别可用性历史（NS 结束 / 特殊 E 态退出）
    // v0.37 / 闲云 Q 团队仙力助推：闲云身上的自然到期与队友共享结束帧；同步移除其余仍在的队员实例。
    if (statusKey === TL_XIANYUN_ASSIST_STATUS && c.key === '闲云') this._ruleXianyunOnAssistExpired(c);
    // P3 v1 / §2.4：丝柯克 七相一闪被移除（自然结束/被删）→ 蛇之狡谋清零（cause:'rule'）。
    this._ruleSkirkOnSevenPhaseEnd(c, statusKey);
    // v0.22 / P3：夜魂加持到期 → 停止逐点 tick（多数角色清点；见 _ruleNsOnStatusRemoved）。
    this._ruleNsOnStatusRemoved(c, statusKey, 'expire');
    this._ruleLaumaOnDeerStatusRemoved(c, statusKey);
  }

  _onCooldown(rec, cdIdx, cdTuple) {
    // D8/R-H12：CD 是世界级事件——动作被取消/换人/自然结束后仍然记账（不再看 rec.cancelled）。
    // 只有 R-H4 打断（_endAction 里）会把未触发的 cooldown 事件作废并撤销已应用项。
    if (!rec) return;
    const owner = this._charOf(rec.charKey) || this._ownerOfAction(rec);
    if (!owner) return;
    // cdTuple：T10 兜底补登时直接携带兄弟变体的 cooldowns 条目（此时选中变体自身 v.cd 为空）
    const cd = Array.isArray(cdTuple) ? cdTuple : (rec.v.cd || [])[cdIdx];
    if (!Array.isArray(cd)) return;
    const skill = (Number(cd[0]) | 0) === 0 ? 'E' : 'Q';
    // v0.36 / 问题4：排期入口已过滤；这里再兜底 T10 sibling / 其它误入路径。权威合成 rec 豁免。
    if (skill === 'E' && this._v036IgnoreExtractedECd(owner, rec, cd)) return;
    // v0.26 / P4c：凝光 C2 重放 E 替换旧屏时，源码顺序是 SetCD(720) → 旧屏 OnDestruct → ResetActionCooldown(ActionSkill)
    // （skill.go:61-66 + screen.go:27-37），净效果等于本次 E 不进入 CD → 跳过本次 E 的 CooldownStart（含 T10 补登）。
    if (rec.consResetE && skill === 'E') return;
    let frames = Number(cd[2]) || 0;
    if (frames <= 0) return;
    // v0.30：达达利亚近战退出 E 的动态 CD（起手帧按 timeInMelee 算好挂在 rec 上；数据 cd[2]=480/384 仅旧近似）。
    // 放在双风 -5% 之前：与旧数据路径同口径（先得 C0/C1 时长，再吃双风削减）。
    if (skill === 'E' && rec.tartaExitCdFrames > 0) frames = rec.tartaExitCdFrames | 0;
    // P3 Wave2 / 兹白：模式内特殊 E 不进入 E CD（gcsim skill.go:136-181 无 SetCD，ActionReady 覆写绕过 CD）。
    if (rec.zibaiStride && skill === 'E') return;
    // v0.29 / 赛诺：triggerSkillCD 只在 Skill 还有充能时 SetCD(Skill, 450)（cyno/skill.go:181-184）；
    // 起手+26 时 E CD 仍 >0（无充能）→ 本次 data E CD 不生效（由 _ruleCynoOnActionStart 置 rec.cynoSkipSkillCd）。
    if (rec.cynoSkipSkillCd && skill === 'E') return;
    // 双风共鸣：E 技能 CD -5%（§5.10）
    // v0.35 / B 返工：莉奈娅的预计算 reveal 帧数已在锚定计算里应用过双风缩减，不得再减一次。
    if (skill === 'E' && this._anemoResonance && this._anemoResonance() && !rec.linneaCdPrecomputed) frames = Math.max(1, Math.round(frames * 0.95));
    const cc = owner.cdCharges && owner.cdCharges[skill];
    // ===== P4c 多充能新路（仅 charges>1 的 E）=====
    // 每次 CooldownStart 消耗 1 个充能，并把 (now+frames) 推进 ready 队列；
    // ready 队列里的充能到点后由 'cdRecharge' tick 事件回补（left++ 并移除该项）。
    // eCdLeftSec：left>0 → 0（可以再放）；left===0 → 最早 ready 剩余（全部为空时 0）。
    if (cc && cc.max > 1) {
      const readyFrame = this._frame + frames;
      const token = ++this._chargeToken;
      const prevLeft = cc.left;
      const prevReady = cc.ready.slice();
      cc.left = Math.max(0, cc.left - 1);
      cc.ready.push({ frame: readyFrame, token });
      // Q64：多充能屏显历史（每次消耗 1 个充能；剩余充能数由 eCdOnScreenSec 按历史条目数算，不读当前状态）
      this._registerECharge(owner, rec.actionId, this._frame, readyFrame, token);
      // 兼容旧字段 cd：存“最早回补帧”（有充能可放时 eCdLeftSec 仍返回 0，不看它）
      owner.cd[skill] = this._earliestChargeFrame(cc);
      owner.cdFrames[skill] = frames;
      rec.appliedCd.push({ skill, multi: true, token, prevLeft, prevReady });
      this.rec.emit('CooldownStart', this._ms, {
        char: owner.key, skill, frame: this._frame, tMs: this._ms, frames,
        chargesRemain: cc.left, chargesMax: cc.max,
      });
      this._schedule(readyFrame, 'cdRecharge', { charKey: owner.key, skill, token });
      this._syncEcDPending(owner, rec, skill);
      return;
    }
    // ===== 单充能旧路（charges===1；CD 语义与原实现完全一致）=====
    // 附加：charges/maxCharges 兼容字段在这条路上也维护（CD 中 charges=0、到点回补 1），
    // 但 eCdLeftSec / 按键校验仍使用旧的单 ready 帧公式（不引入新的判定路径）。
    const prev = owner.cd[skill];
    const readyFrame = this._frame + frames;
    rec.appliedCd.push({ skill, prev, prevLeft: (cc ? cc.left : null) });
    owner.cd[skill] = Math.max(prev, readyFrame);
    owner.cdFrames[skill] = frames;
    if (cc) cc.left = 0;
    // Q64：屏显区间从 CooldownStart 这一帧（= 动作开始帧 + start_delay）开始。
    // 起手时 _setEcDPending 已按同口径登记过（去重）；这里覆盖 T10 兄弟变体补登（起手时 v.cd 为空）。
    if (skill === 'E') {
      // v0.29 / 菲谢尔：normalScreenDelay（18f）——CD 数值在 +18 才出现（图标当时已被 recast 态取代）；
      // 屏显起点后移、readyFrame 不变（与 _setEcDPending 同口径；其它角色 nsd=0 → 逐字不变）。
      const nsd = this._eNormalScreenDelay(owner);
      this._registerEcDScreen(owner, rec.actionId, this._frame + (nsd > 0 ? nsd : 0), readyFrame);
    }
    this.rec.emit('CooldownStart', this._ms, {
      char: owner.key, skill, frame: this._frame, tMs: this._ms, frames,
      chargesRemain: 0, chargesMax: 1,
    });
    this._schedule(readyFrame, 'cdRecharge', { charKey: owner.key, skill, token: -1 });
    this._syncEcDPending(owner, rec, skill);
  }

  /**
   * P3 补丁：CooldownStart 到达时同步/清除 E 的“屏显 CD”兼容字段（eCdPending）。
   * Q64 之后 eCdOnScreenSec 只读历史区间（eCdScreen / eChargeHistory），不再读 eCdPending；
   * 这里只保留它的世界语义作用：
   * - 只处理登记该预测的动作（actionId 相同）：旧动作迟到的 CD 事件不会清掉新动作的状态；
   * - 多段 CD：把 c.cd.E 提升到预测的最晚 readyFrame，避免第一个 CooldownStart 把 CD 真值回落到第一段。
   */
  _syncEcDPending(owner, rec, skill) {
    if (!owner || skill !== 'E') return;
    const p = owner.eCdPending;
    if (!p) return;
    if (rec && p.actionId !== rec.actionId) return;
    owner.cd.E = Math.max(Number(owner.cd.E) || 0, Number(p.readyFrame) || 0);
    owner.eCdPending = null;
  }

  /** P4c：多充能回补（世界级 tick 事件）；单充能旧路只负责把 charges 兼容字段恢复为 1 */
  _onCdRecharge(charKey, skill, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    const cc = c.cdCharges && c.cdCharges[skill];
    if (!cc) return;
    if (cc.max <= 1) {
      cc.left = 1;
      return;
    }
    const idx = cc.ready.findIndex((x) => x && x.token === token);
    // v0.26 / P4c：token 已被重置弹出（_consResetSkillCd）时该回补事件作废，不得再 +1 充能
    if (idx < 0) return;
    cc.ready.splice(idx, 1);
    cc.left = Math.min(cc.max, cc.left + 1);
    c.cd[skill] = this._earliestChargeFrame(cc);
  }

  _onEnergy(rec, enIdx) {
    // D8/R-H12：资源扣/回同样是世界级事件（动作取消/换人/死亡不撤销）；R-H4 例外见 _endAction。
    if (!rec) return;
    const owner = this._charOf(rec.charKey) || this._ownerOfAction(rec);
    if (!owner) return;
    const en = (rec.v.en || [])[enIdx];
    if (!Array.isArray(en)) return;
    const kind = Number(en[0]) | 0;
    const amount = Number(en[2]) || 0;
    const delta = kind === 0 ? -Math.abs(amount) : Math.abs(amount);
    owner.energy = tlCoreClamp(owner.energy + delta, 0, owner.energyMax);
    rec.appliedEnergy.push(delta);
    this.rec.emit('EnergyChange', this._ms, {
      char: owner.key, tMs: this._ms, delta, reason: kind === 0 ? 'drain' : 'other',
    });
  }

  /* ---- P3 v1 / §2.2：特殊资源事件结算 ---- */

  /**
   * 资源变化事件（引擎 → 轴/摘要）。payload 全字段（规格 §2.2）：
   * { char, resource, resIdx, kind(0..3), delta(实际变化量), value(结算后值), max, frame, tMs, actionId, cause }
   * cause：'action'（数据 sr / pr consume_all）、'rule'（玛薇卡/丝柯克源码规则）、'r-h4'（R-H4 回滚）。
   */
  _emitResourceChange(c, res, kind, delta, cause, rec) {
    this.rec.emit('ResourceChange', this._ms, {
      char: c ? c.key : '',
      resource: res ? res.name : '',
      resIdx: res ? (res.v.i | 0) : -1,
      kind: kind | 0,
      delta,
      value: res ? res.v.value : 0,
      max: res ? res.v.max : 0,
      frame: this._frame,
      tMs: this._ms,
      actionId: rec ? (rec.actionId | 0) : 0,
      cause: cause || 'action',
    });
  }

  /** 规则用：给某资源加上 amount（clamp 到 [0,max]），发 cause 事件并记录回滚项；返回实际 delta。 */
  _gainSpecialRes(c, resName, amount, cause, rec) {
    const v = (c && c.res) ? c.res[resName] : null;
    if (!v) return 0;
    const before = v.value;
    v.value = tlCoreClamp(before + (Number(amount) || 0), 0, v.max);
    const delta = v.value - before;
    if (Math.abs(delta) <= 1e-9) return 0;
    if (rec && Array.isArray(rec.appliedRes)) rec.appliedRes.push({ resIdx: v.i, name: resName, delta, kind: 1 });
    this._emitResourceChange(c, { name: resName, v }, 1, delta, cause || 'rule', rec);
    return delta;
  }

  /** 规则用：把某资源直接设为 value（clamp），发 cause 事件并记录回滚项；返回实际 delta。 */
  _setSpecialRes(c, resName, value, cause, rec, kind) {
    const v = (c && c.res) ? c.res[resName] : null;
    if (!v) return 0;
    const before = v.value;
    v.value = tlCoreClamp(Number(value) || 0, 0, v.max);
    const delta = v.value - before;
    if (Math.abs(delta) <= 1e-9) return 0;
    if (rec && Array.isArray(rec.appliedRes)) rec.appliedRes.push({ resIdx: v.i, name: resName, delta, kind: kind === undefined ? 3 : (kind | 0) });
    this._emitResourceChange(c, { name: resName, v }, kind === undefined ? 3 : (kind | 0), delta, cause || 'rule', rec);
    return delta;
  }

  /**
   * P3 v1 / §2.2 / §2.6：一次特殊资源事件结算。
   * @param {object} rec 动作记录（世界级事件：允许动作已取消）
   * @param {number} srIdx 数据 sr 下标（-1 = 由 pr [3] 产生的 consume_all）
   * @param {number} [consumeAllIdx] 非空 = 该资源清零（kind=2；pr [3,resIdx,delay]）
   * kind：0 consume / 1 gain / 2 consume_all / 3 clear；clamp 后 delta 为**实际**变化量。
   */
  _onResource(rec, srIdx, consumeAllIdx) {
    // D8/R-H12 同口径：资源事件是世界级事件（动作取消/换人/自然结束/死亡不撤销）；R-H4 例外见 _endAction。
    if (!rec) return;
    const owner = this._charOf(rec.charKey) || this._ownerOfAction(rec);
    if (!owner) return;
    const fromPr = (consumeAllIdx !== undefined && consumeAllIdx !== null);
    let resIdx;
    let kind;
    let amount = 0;
    if (fromPr) {
      resIdx = Number(consumeAllIdx) | 0;
      kind = 2;
    } else {
      const s = (rec.v && Array.isArray(rec.v.sr)) ? rec.v.sr[srIdx] : null;
      if (!Array.isArray(s)) return;
      resIdx = Number(s[0]) | 0;
      kind = Number(s[1]) | 0;
      amount = Number(s[3]);
    }
    if (!(kind >= 0 && kind <= 3)) return;
    const name = this._resNameOf(owner, resIdx);
    const v = (name && owner.res) ? owner.res[name] : null;
    if (!name || !v) {
      // 资源未建模（数据不该产出；防御式）：跳过并只写一次说明，不锁死任何动作。
      this._noteOnce(`res-unmodeled|${owner.key}|${resIdx}`, 'info',
        `${owner.name} 的特殊资源事件指向未建模资源（下标 ${resIdx}），已跳过`);
      return;
    }
    // v0.43-5 / A9：菈乌玛 hold E 的草露消耗改走玩家级共享池（verdant 先、moonridge 后；数量=min(Dew(),3)；
    // 取消/换人不撤销，与数据 sr 的世界级语义一致）。不再用单角色 c.res clamp（否则 moonridge 会被漏扣）。
    {
      const lr0 = tlCoreSpecialResourceRule(owner);
      if (lr0 && lr0.kind === 'lauma' && String(name) === String(lr0.dewRes) && kind === 0) {
        this._dewConsume(Math.min(this._dewTotal(), 3), owner, 'action', rec);
        return;
      }
    }
    // v0.22 / P3 + v3.4 数据：夜魂值的 sr 回放整体关闭（由 `TL_NS_VALUE_RULES` 的连续 6 帧 tick 统一驱动）。
    // 数据代理 v3.4 起给 8 个夜魂角色补了 nightsoul 的 sr（gain/consume/clear），若与连续 tick 同时生效会**双扣/双加**
    // （实测：伊法 E 进入 80 后第 6 帧被数据 consume 多扣 0.8；希诺宁 E 45 + 数据 gain 45 = 90）。
    // 只关闭 **nightsoul 资源本身**、且只在 NS 激活时（fixture / 无 NS 的手造 sr 单测仍按旧行为回放）；
    // 其它资源（战斗意志/蛇之狡谋/时隙浮光/解码功率）的 sr 语义完全不变。
    {
      const nsRule = tlCoreNsValueRule(owner);
      if (nsRule && !nsRule.timedOnly && String(name) === String(nsRule.res) && this._nsActiveKey(owner)) {
        return;
      }
    }
    // v0.26 / P3 丝柯克：特殊 Q（BurstExtinction，al=41）数据 sr 里的 1.4/12f SS drain 是对「已在进行的七相 drain 任务」
    // 的重复观测（BurstExtinction 自己不启动新 drain 任务，burst.go:129-145；tap E 的 sr 已含完整 754f 序列、+773f 清零）。
    // 七相只能由 tap E 进入，故特殊 Q 的 kind=0 SS 消耗总是与 tap E 的后续 drain 重复；回放会双扣 SS、压低后续 Q 门槛。
    // 这里只跳过「特殊 Q 动作记录上的 SS consume」；tap E 的 drain 序列、A1 停扣跳过、普通 Q 的 consume_all 均不变。
    if (kind === 0 && owner && String(name) === 'serpents_subtlety'
      && this._ruleSkirkIsBurstExtinction(owner, rec)) return;
    // v0.36 / 问题4：旧 tap E 会话的 drain 排期晚于真实退出（SS 归零/换人）时一律失效。
    // 当前会话的 tick 必须带一致的 entry actionId；退出结算先置 settled，之后绝不扣到新会话/发假 ResourceChange。
    if (kind === 0 && owner && String(name) === 'serpents_subtlety') {
      const skr = tlCoreSpecialResourceRule(owner);
      if (skr && skr.kind === 'skirk') {
        const st = owner.skirkPhaseSession;
        if (!st || st.settled || !st.active || Number(st.actionId) !== Number(rec.actionId)) return;
      }
    }
    // v0.26 / P3 丝柯克 A1：虚空裂隙吸收后的「停扣」窗口（skirk/asc.go:80-95：每层 0.15s=9f、每裂隙 2 层、上限 6 层）
    // 期间，七相/特殊 Q 的 1.4/12f SS drain 跳过（skill.go:93-106 在 a1SSPauseKey 激活时不扣；数据 sr 是探针在
    // 无裂隙时的 drain 观察值，故按规则抑制、不改数据；只影响 `丝柯克` + `serpents_subtlety` 的 kind=0 消耗）。
    if (kind === 0 && owner && this._ruleSkirkSsDrainPaused(owner)) return;
    const before = v.value;
    let after;
    if (kind === 0) after = tlCoreClamp(before - Math.abs(Number(amount) || 0), 0, v.max);
    else if (kind === 1) after = tlCoreClamp(before + Math.abs(Number(amount) || 0), 0, v.max);
    else after = 0;                                   // kind 2 consume_all / kind 3 clear
    v.value = after;
    const delta = after - before;
    // P3 补丁：实际变化为 0 的事件不产生 ResourceChange / 回滚项 / 规则触发（值本身不变，语义无损）。
    // 典型噪声：玛薇卡 Q 从夜魂=0 开始时数据里 30 条 consume 全被 clamp 成 0；UI tooltip/摘要会被 0→0 撑大。
    if (Math.abs(delta) < 1e-9) return;
    rec.appliedRes.push({ resIdx, name, delta, kind });
    this._emitResourceChange(owner, { name, v }, kind, delta, 'action', rec);
    // 源码规则钩子（§2.4）：玛薇卡 夜魂实际消耗 → 战斗意志。
    // gcsim 的 OnNightsoulConsume 只由 ConsumePoints 触发（ClearPoints 不发事件），所以只对 kind=0 触发。
    if (kind === 0 && delta < 0) this._ruleMavuikaOnNightsoulConsume(owner, -delta, rec);
    // W2 / E4：资源结算后归零 → 移除 endOnResourceZero 匹配该资源的激活状态（玛薇卡夜魂值 → 夜魂加持）。
    // gcsim 在每 6 帧扣点的 tick 里判断 points < 0.001 → exitNightsoul（mavuika/skill.go:85-110）；这里复用数据 sr 事件。
    if (after === 0) this._ruleStatusOnResourceZero(owner, name);
    // v0.36 / 问题4：丝柯克 SS 实际扣到 0 的当帧即 exitSkillState（skirk/skill.go:91-109）。
    // A1 停扣已在上方提前 return；这里只处理当前七相 tap 会话，自然到期仍由状态移除钩子结算。
    if (after === 0 && kind === 0 && owner && String(name) === 'serpents_subtlety') {
      const skr0 = tlCoreSpecialResourceRule(owner);
      const st0 = owner.skirkPhaseSession;
      if (skr0 && skr0.kind === 'skirk' && st0 && st0.active && !st0.settled
        && Number(st0.actionId) === Number(rec.actionId) && this._statusActive(owner, skr0.sevenPhaseKey)) {
        this._skirkExit(owner, 'ss-zero');
      }
    }
  }

  /* ---- P3 v1 / §2.4：源码规则实现（集中对象 + 钩子；只影响 res 值，不改变事件/顺序） ---- */

  /** 玛薇卡 OnNightsoulConsume：实际消耗 amount 点夜魂 → 战斗意志 +amount × (C1 ? 1.25 : 1)，上限 200。 */
  _ruleMavuikaOnNightsoulConsume(c, amount, rec) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || !rule.nightsoulToFs) return;
    if (!(amount > 1e-7)) return;
    this._gainSpecialRes(c, rule.fsRes, amount * (c.cons >= 1 ? rule.fsC1GainMul : 1), 'rule', rec);
  }

  /**
   * 玛薇卡 OnEnemyDamage（普攻命中）→ 战斗意志 +1.5，6 帧**激活型** ICD（burst.go:128-142：AddStatus(energyNAICDKey, 0.1*60=6)）。
   * v0.30：按 gcsim 精确到期语义 —— AddStatus 在命中帧 F 施加，ModExpiry = F+6（character/mods.go:49-64）；
   * StatusIsActive→modifier.FindCheckExpiry 只在 `Expiry < f` 时失效（modifier.go:125-134；status.go:65 `expiry <= f` 同口径）
   * → 状态在 F..F+6 均激活，下一跳要 F+7 才可触发。故 `fsNaIcdUntil` = F + naFsIcdFrames(6) + 1 = F+7（exclusive 上界）；
   * 判定 `frame < icdUntil` → F+6 被拒、F+7 放行（旧口径 F+6 即放行，早 1 帧）。仅本处与希诺宁 A1 两处 6f 规则改此口径，
   * 其它 ICD（480/840/150 等）保持原实现不动。
   */
  _ruleMavuikaOnAttackHit(c, rec) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || !(rule.naFsGain > 0)) return;
    if (!rec || rec.a !== 'attack') return;
    if (this._frame < (c.fsNaIcdUntil | 0)) return;
    c.fsNaIcdUntil = this._frame + (rule.naFsIcdFrames | 0) + 1;
    this._gainSpecialRes(c, rule.fsRes, rule.naFsGain * (c.cons >= 1 ? rule.fsC1GainMul : 1), 'rule', rec);
  }

  /**
   * v0.36 / 问题4：丝柯克唯一权威退出结算（gcsim skirk/skill.go:78-89 exitSkillState）。
   * 自然 +754f / SS==0 / OnCharacterSwap 都只经这里：先 settled 防重入，删七相与凋尽，
   * 当帧经 _onCooldown 发一次 E CD（保留双风/屏显/ready 统一通道），最后 SS 清零。
   * 只处理有 tap E 会话的状态；没有会话的 fixture/历史 seed 七相仍走下方资源清零兜底。
   */
  _skirkExit(c, reason) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk' || !c) return false;
    const st = c.skirkPhaseSession;
    if (!st || st.settled) return false;
    st.settled = true;
    st.active = false;
    st.exitReason = String(reason || 'end');
    st.exitFrame = this._frame;
    if (this._statusActive(c, rule.sevenPhaseKey)) this._removeStatusNow(c, rule.sevenPhaseKey, reason || 'rule');
    if (this._statusActive(c, 'skirk-burst-extinction')) this._removeStatusNow(c, 'skirk-burst-extinction', reason || 'rule');
    const pseudoRec = {
      charKey: c.key, actionId: st.actionId | 0, v: { cd: [] }, appliedCd: [],
      skirkAuthExit: true, v036AuthECd: true,
    };
    this._onCooldown(pseudoRec, 0, [0, 0, Number(rule.skillCdFrames) || 480]);
    if (c.res && c.res[rule.ssRes]) this._setSpecialRes(c, rule.ssRes, 0, 'rule', null, 3);
    return true;
  }

  /** 丝柯克：七相一闪被移除 → 权威退出结算；无会话的手工状态仍仅清零（原语义，供历史资源单测）。 */
  _ruleSkirkOnSevenPhaseEnd(c, statusKey) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || !rule.sevenPhaseKey) return;
    if (String(statusKey || '') !== rule.sevenPhaseKey) return;
    const st = c && c.skirkPhaseSession;
    if (st) {
      if (st.settled) return;                   // _skirkExit 内部删状态的重入：结算正在继续
      this._skirkExit(c, 'end');
      return;
    }
    if (!c.res || !c.res[rule.ssRes]) return;
    this._setSpecialRes(c, rule.ssRes, 0, 'rule', null, 3);
  }

  /* ================= v0.26 / P3：菈乌玛 草露（verdant_dew）与 丝柯克 A1 虚空裂隙 =================
   * 两者都是「反应驱动 / 动画窗口吸收」的条件型资源获取，真值与常量见 TL_SPECIAL_RESOURCE_RULES 注释。
   * 只改资源值（ResourceChange）与动作门槛；不改动作时序、不改其它角色。 */

  /* ---- v0.43-5 / A9：玩家级草露共享池（verdant_dew + moonridge_dew） ----
   * 源码（gcsim-main）：
   *   pkg/core/player/verdantdew.go：MaxVerdantDew=3、verdantDewEndFrame=149、maxPartialDew=146；
   *     OnLunarBloom：verdantDewEnd=F+149（F+1 写入）；verdantDewTick：verdant<3 且 expiry>=F 时 partial++，
   *     满146 → AddVerdantDew(1) 并 partial=0；满3 直接 return（partial 冻结）；窗口外不计 partial。
   *     草露是 **Player.Handler** 上的单一池：不随角色，菈乌玛来源与哥伦比娅来源共用同一 verdantDew/moonridgeDew。
   *     lunarbloom.go：OnLunarBloom 只在 LunarBloomEnableKey 置位时触发（lauma/asc.go:101 或 columbina/asc.go:23 在队）。
   *   columbina/asc.go:83-148 A4：
   *     enemy OnLunarBloom + StatusIsActive(burstBuffKey) + moonridge-dew-icd(3f) → a4MoondewCount<3 才
   *     AddMoonridgeDew(1)；首次 gain 时 AddStatus(moonridge-dew-timer, 18*60=1080f) + QueueCharTask(reset count,1080)；
   *     后续 gain 不再刷新计时；到点只把计数归零（gcsim 没有 60s 清除 moonridge dew 的机制）。
   *     burstBuffKey 由 burst.go:93-105 每 48f 刷新持续 72f 的 ReactBonusMod 挂到全队（StatusIsActive 与其共用模组表）。
   *   columbina/charge.go:82-123：总 Dew>0 时 ActionCharge 选 Moondew Cleanse（al124）；windup 按 CurrentState
   *     （CA=3 / NA=-5 / 其它=12）；hitmark [50,58,80]+windup；QueueCharTask(ConsumeDew(1),43+windup)。
   *     ConsumeDew：先扣 verdantDew，再扣 moonridgeDew（每次1点，总量不足则 clamp）。
   *     chargeLBFrames 的 ActionCharge 槽闭包：next==ActionCharge 且 Dew()<=0 → 89，否则 80。
   *   lauma/skill.go:109-112 hold E 门槛 Dew()<=0 拒绝；:153-154 dewCount=min(Dew(),3)，ConsumeDew(dewCount)。
   *
   * 账本表示为 world._dewPool（玩家级，唯一权威）：{verdant,moonridge,partial,expiryFrame,lastTickFrame,...}；
   *   菈乌玛在队时 c.res.verdant_dew 作为 verdant 的显示镜像（legacy ResourceChange/测试继续读它）；
   *   moonridge 以伪资源名 'moonridge_dew'（resIdx=6）发 ResourceChange（char=在队哥伦比娅）；无菈乌玛时 verdant
   *   的 ResourceChange 也发在触发/消费角色上（pseudo resIdx=5 value=pool.verdant）。
   *   边界（沿用旧实现，不改Lauma旧回归）：OnLunarBloom 的 F+1 写入被近似为同帧开窗、tick 从 F+1 起计（旧测试
   *   2.8 断 F+146 得1）；hitlag 不延长 A4 3f ICD/1080f 计数窗；单目标（反应都视为敌方目标）。
   */
  _dewPoolState() {
    if (!this._dewPool || typeof this._dewPool !== 'object') {
      this._dewPool = {
        verdant: 0, moonridge: 0, partial: 0, expiryFrame: -1,
        lastTickFrame: Number(this._frame) || 0, tickToken: 0, tickAt: null,
      };
    }
    return this._dewPool;
  }

  _dewTotal() {
    const p = this._dewPoolState();
    return Math.max(0, Number(p.verdant) || 0) + Math.max(0, Number(p.moonridge) || 0);
  }

  _dewCharOf(kind) {
    for (const c of (this.chars || [])) {
      if (!c) continue;
      if (kind === 'lauma') {
        const r = tlCoreSpecialResourceRule(c);
        if (r && r.kind === 'lauma') return c;
      } else if (kind === 'columbina') {
        if (this._v035GapIs(c, '哥伦比娅', 'columbina')) return c;
      }
    }
    return null;
  }

  /** 玩家级草露窗口是否应工作：gcsim 只有菈乌玛（asc.go:101）或哥伦比娅（asc.go:23）置 LunarBloomEnableKey。 */
  _dewTeamEnabled() {
    return !!(this._dewCharOf('lauma') || this._dewCharOf('columbina'));
  }

  /** 发 verdant 的 ResourceChange（菈乌玛在队→挂在她的镜像资源上；否则 pseudo，由 fallback 角色承载）。 */
  _dewEmitVerdant(kind, delta, cause, rec, fallback) {
    const st = this._dewPoolState();
    const lauma = this._dewCharOf('lauma');
    if (lauma && lauma.res && lauma.res.verdant_dew) lauma.res.verdant_dew.value = st.verdant;
    const host = lauma || fallback || this.chars[this._foregroundSlot] || null;
    if (!host) return;
    const v = (lauma && lauma.res && lauma.res.verdant_dew)
      ? lauma.res.verdant_dew : { i: 5, name: 'verdant_dew', value: st.verdant, max: 3 };
    this._emitResourceChange(host, { name: 'verdant_dew', v }, kind, delta, cause, rec);
  }

  /** 发 moonridge 的 ResourceChange（挂在在队哥伦比娅上，pseudo resIdx=6；她不在队时挂 fallback）。 */
  _dewEmitMoonridge(kind, delta, cause, rec, fallback) {
    const st = this._dewPoolState();
    const host = this._dewCharOf('columbina') || fallback || this.chars[this._foregroundSlot] || null;
    if (!host) return;
    this._emitResourceChange(host,
      { name: 'moonridge_dew', v: { i: 6, name: 'moonridge_dew', value: st.moonridge, max: 3 } },
      kind, delta, cause, rec);
  }

  _dewAddVerdant(amount, cause, rec, fallback) {
    const st = this._dewPoolState();
    const before = Number(st.verdant) || 0;
    st.verdant = tlCoreClamp(before + (Number(amount) || 0), 0, 3);
    const delta = st.verdant - before;
    if (Math.abs(delta) > 1e-9) {
      this._dewEmitVerdant(1, delta, cause || 'reaction', rec, fallback);
      if (rec && Array.isArray(rec.appliedRes)) {
        rec.appliedRes.push({ resIdx: 5, name: 'verdant_dew', delta, kind: 1, dewPool: 'verdant', dewHostKey: (this._dewCharOf('lauma') || fallback || {}).key || '' });
      }
    }
    this._dewSyncChargeFrame();
    return delta;
  }

  _dewAddMoonridge(amount, cause, rec, fallback) {
    const st = this._dewPoolState();
    const before = Number(st.moonridge) || 0;
    st.moonridge = tlCoreClamp(before + (Number(amount) || 0), 0, 3);
    const delta = st.moonridge - before;
    if (Math.abs(delta) > 1e-9) {
      this._dewEmitMoonridge(1, delta, cause || 'reaction', rec, fallback);
      if (rec && Array.isArray(rec.appliedRes)) {
        rec.appliedRes.push({ resIdx: 6, name: 'moonridge_dew', delta, kind: 1, dewPool: 'moonridge', dewHostKey: (this._dewCharOf('columbina') || fallback || {}).key || '' });
      }
    }
    this._dewSyncChargeFrame();
    return delta;
  }

  /**
   * 从玩家级共享池扣 amount 点（gcsim ConsumeDew：先 verdantDew，再 moonridgeDew，各自 clamp）。
   * actor=发起消耗的角色（fallback）；rec 非空时写入 appliedRes（带 dewPool 标记，R-H4 回滚按池恢复）。
   */
  _dewConsume(amount, actor, cause, rec) {
    const st = this._dewPoolState();
    this._dewAdvanceTo(this._frame);           // gcsim 同帧先跑 player.verdantDewTick，再跑角色 task（ConsumeDew）
    let remaining = Math.max(0, Number(amount) || 0);
    const vBefore = Math.max(0, Number(st.verdant) || 0);
    const mBefore = Math.max(0, Number(st.moonridge) || 0);
    const vUsed = Math.min(remaining, vBefore); remaining -= vUsed;
    const mUsed = Math.min(remaining, mBefore); remaining -= mUsed;
    if (vUsed > 0) {
      st.verdant = vBefore - vUsed;
      this._dewEmitVerdant(0, -vUsed, cause || 'rule', rec, actor);
      if (rec && Array.isArray(rec.appliedRes)) {
        rec.appliedRes.push({ resIdx: 5, name: 'verdant_dew', delta: -vUsed, kind: 0, dewPool: 'verdant', dewHostKey: (this._dewCharOf('lauma') || actor || {}).key || '' });
      }
    }
    if (mUsed > 0) {
      st.moonridge = mBefore - mUsed;
      this._dewEmitMoonridge(0, -mUsed, cause || 'rule', rec, actor);
      if (rec && Array.isArray(rec.appliedRes)) {
        rec.appliedRes.push({ resIdx: 6, name: 'moonridge_dew', delta: -mUsed, kind: 0, dewPool: 'moonridge', dewHostKey: (this._dewCharOf('columbina') || actor || {}).key || '' });
      }
    }
    this._dewPlan();                            // 扣后若 verdant<3 且窗口仍激活：从下一帧恢复 partial 累积
    this._dewSyncChargeFrame();
    return { verdant: vUsed, moonridge: mUsed, total: vUsed + mUsed };
  }

  /** 把共享池 partial 结算到 toFrame（含）：满值冻结；窗口外不计；146 tick → verdant +1。 */
  _dewAdvanceTo(toFrame) {
    const st = this._dewPoolState();
    const target = Math.round(Number(toFrame)); if (!Number.isFinite(target)) return;
    const from = Math.max(st.lastTickFrame, -1) + 1;
    if (target >= from) {
      for (let t = from; t <= target; t++) {
        if ((Number(st.verdant) || 0) >= 3 - 1e-9) break;      // 满值：partial 冻结（gcsim verdantDewTick 早退）
        if (t > st.expiryFrame) continue;                      // 停窗：不计 partial（保留原值）
        st.partial++;
        if (st.partial >= 146) {
          st.partial = 0;
          this._dewAddVerdant(1, 'reaction', null, null);
        }
      }
    }
    st.lastTickFrame = Math.max(st.lastTickFrame, target);
  }

  /** 窗口内还能攒满146 tick → 排一个 laumaDewTick；token 防旧排期误触发（共享池只排一份）。 */
  _dewPlan() {
    const st = this._dewPoolState();
    if ((Number(st.verdant) || 0) >= 3 - 1e-9) return;
    if (st.expiryFrame <= st.lastTickFrame) return;
    const need = Math.max(1, 146 - (st.partial | 0));
    const grantFrame = st.lastTickFrame + need;
    if (grantFrame > st.expiryFrame) return;
    if (st.tickAt === grantFrame && st.tickToken) return;
    st.tickToken = (st.tickToken | 0) + 1;
    st.tickAt = grantFrame;
    const host = this._dewCharOf('lauma') || this._dewCharOf('columbina');
    this._schedule(grantFrame, 'laumaDewTick', { charKey: host ? host.key : '', token: st.tickToken });
  }

  /**
   * v0.43-5 / A9：玩家级 OnLunarBloom 窗口（verdant）. 由菈乌玛或哥伦比娅在队启用（gcsim LunarBloomEnableKey）；
   * 引擎 `_rxReactionAliases` 把 bloom 映射为 OnLunarBloom。只到真实 Reaction 事件才开窗，不凭角色/动作。
   */
  _ruleLaumaOnReaction(payload) {
    if (!payload) return;
    const type = String(payload.type || '');
    const events = Array.isArray(payload.events) ? payload.events : [];
    const isLunarBloom = type === 'bloom' || String(payload.event || '') === 'OnLunarBloom'
      || events.indexOf('OnLunarBloom') >= 0;
    if (!isLunarBloom) return;
    if (!this._dewTeamEnabled()) return;
    const st = this._dewPoolState();
    this._dewAdvanceTo(this._frame);                 // 先结算到当前帧（旧窗口；可能已过期）
    st.expiryFrame = Math.max(st.expiryFrame, this._frame + 149);
    this._dewPlan();
  }

  _onLaumaDewTick(charKey, token) {
    const st = this._dewPoolState();
    if ((token | 0) !== (st.tickToken | 0)) return;
    st.tickAt = null;
    this._dewAdvanceTo(this._frame);
    this._dewPlan();
  }

  /* ---- v0.43-5 / A9：哥伦比娅 A4（moonridge dew 来源）+ 月露重击消费/取消窗 ---- */

  _columbinaA4State(c) {
    if (!c.columbinaA4) {
      c.columbinaA4 = {
        count: 0, icdUntil: -1, timerUntil: -1, timerToken: 0,
        gainCount: 0, lastGainFrame: -1, lastResetFrame: -1,
      };
    }
    return c.columbinaA4;
  }

  /**
   * columbina/asc.go:92-148 a4OnLunarBloom：
   *   只接受敌方目标 OnLunarBloom（引擎反应只有敌方目标）；burstBuff active；3f ICD；a4MoondewCount<3；
   *   +1 moonridge dew（玩家池，上限3）并 count++；首次 gain（timer 不激活）启动 1080f 计时，后续不刷新；
   *   1080f 到点 QueueCharTask 仅把 count 归零（不扣已获得的 moonridge dew，也没有额外 60s 清除）。
   */
  _ruleColumbinaOnLunarBloom(payload) {
    if (!payload) return;
    const type = String(payload.type || '');
    const events = Array.isArray(payload.events) ? payload.events : [];
    const isLunarBloom = type === 'bloom' || String(payload.event || '') === 'OnLunarBloom'
      || events.indexOf('OnLunarBloom') >= 0;
    if (!isLunarBloom) return;
    const c = this._dewCharOf('columbina');
    if (!c) return;
    if (!this._statusActive(c, 'columbina-q-buff')) return;
    const a = this._columbinaA4State(c);
    if (this._frame < a.icdUntil) return;
    if ((a.count | 0) >= 3) return;
    a.count = (a.count | 0) + 1;
    a.icdUntil = this._frame + 3;
    a.gainCount = (a.gainCount | 0) + 1;
    a.lastGainFrame = this._frame;
    this._dewAddMoonridge(1, 'reaction', null, c);
    if (!(this._frame <= a.timerUntil)) {             // 计时未激活（首次 gain）
      a.timerUntil = this._frame + 1080;
      a.timerToken = (a.timerToken | 0) + 1;
      this._schedule(a.timerUntil, 'columbinaA4Timer', { charKey: c.key, token: a.timerToken });
    }
  }

  _onColumbinaA4Timer(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !this._v035GapIs(c, '哥伦比娅', 'columbina')) return;
    const a = this._columbinaA4State(c);
    if ((Number(d && d.token) | 0) !== (a.timerToken | 0)) return;
    if (this._frame < a.timerUntil) return;
    a.count = 0;
    a.lastResetFrame = this._frame;
  }

  /** columbina/charge.go:114-121 QueueCharTask(ConsumeDew(1),43+windup)：世界级，动作取消/换人不撤销。 */
  _onColumbinaDewConsume(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !this._v035GapIs(c, '哥伦比娅', 'columbina')) return;
    this._dewConsume(1, c, 'rule', null);
  }

  /** charge.go:17-23 ActionCharge 槽闭包：总 Dew<=0 → 89，否则 80。同步当前月露重击行的 f[3]。 */
  _dewSyncChargeFrame() {
    const total = this._dewTotal();
    for (const c of (this.chars || [])) {
      if (!c || !this._v035GapIs(c, '哥伦比娅', 'columbina')) continue;
      const r = c.action;
      if (!r || r.a !== 'charge' || Number(r.v && r.v.al) !== 124) continue;
      if (!Array.isArray(r.f) || r.f.length < 4) continue;
      const base = Number.isFinite(Number(r.dewChargeF3)) ? Number(r.dewChargeF3) : 80;
      const want = base + (total > 0 ? 0 : 9);
      const old = Number(r.f[3]);
      if (old !== want) {
        r.f = r.f.slice(); r.f[3] = want;
        // 若已有本次月露重击的 LMB 预输入被 89 挡在缓冲里，而草露在 80 窗口被恢复到>0：立即唤醒重算（gcsim 逐帧读 Frames）。
        if (want < old && this._buffer && this._buffer.charKey === c.key) {
          this._schedule(this._frame + 1, 'bufferCheck', { token: this._buffer.token });
        }
      }
    }
  }

  /* ---- 丝柯克 A1：虚空裂隙（冰相关反应 150f ICD 生成；队列上限 3、1054f 过期；吸收 +8 SS + 0.3s 停扣） ---- */

  _skirkA1State(c) {
    if (!c) return null;
    if (!c.skirkA1) {
      c.skirkA1 = { rifts: [], icdUntil: -1, pauseStacks: 0, pauseNextTick: null, pauseUntil: 0 };
    }
    return c.skirkA1;
  }

  _skirkStatusIndex(key) {
    if (typeof TL_STATUS_KEYS === 'undefined' || !Array.isArray(TL_STATUS_KEYS)) return -1;
    return TL_STATUS_KEYS.indexOf(String(key || ''));
  }

  /** 本次动作是否是丝柯克特殊 Q（BurstExtinction，数据 al=41、ef 含 skirk-burst-extinction-anim(57)）。 */
  _ruleSkirkIsBurstExtinction(c, rec) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk' || !rec || rec.a !== 'burst') return false;
    const idx = this._skirkStatusIndex(rule.burstAnimKey);
    if (idx < 0) return false;
    return !!(rec.v && Array.isArray(rec.v.ef)
      && rec.v.ef.some((ef) => Array.isArray(ef) && (Number(ef[0]) | 0) === idx));
  }

  /**
   * 反应事件钩子（asc.go:31-46）：OnFrozen / OnSuperconduct / OnStellarConduct / OnSwirlCryo / OnStellarSwirl /
   * OnCrystallizeCryo，敌方目标，150f ICD → 生成裂隙（在队即生效，含后台）。本引擎可对应：冻结/超导/冰扩散(auraEle=3)/
   * 冰结晶(auraEle=3)；OnStellarConduct/OnStellarSwirl 是 gcsim 独立星反应事件，本引擎无星反应子系统（`_rxReactionAliases`
   * 把它们无条件别名到任意超导/扩散上），故这里按「反应类型 + 冰附着」判定，避免火/水/雷扩散误触发。
   * 假设：编辑器中角色按满突破（A1/A4 生效）；引擎无 ascension 字段。
   */
  _ruleSkirkOnReaction(payload) {
    if (!payload) return;
    const type = String(payload.type || '');
    const auraEle = Number(payload.auraElement) || 0;
    const isCryoRx = type === 'freeze' || type === 'superconduct'
      || (type === 'swirl' && auraEle === 3)
      || (type === 'crystallize' && auraEle === 3);
    if (!isCryoRx) return;
    for (const c of this.chars) {
      const rule = tlCoreSpecialResourceRule(c);
      if (!rule || rule.kind !== 'skirk') continue;
      const st = this._skirkA1State(c);
      if (this._frame < st.icdUntil) continue;
      st.icdUntil = this._frame + (rule.riftIcdFrames | 0);
      this._ruleSkirkCreateRift(c, rule);
    }
  }

  /** asc.go:97-109 createVoidRift：hold E / 特殊 Q 动画期间生成的裂隙立即吸收 1 个；否则入队（满 3 覆盖最旧）。 */
  _ruleSkirkCreateRift(c, rule) {
    const st = this._skirkA1State(c);
    if (!st) return;
    if (this._statusActive(c, rule.holdAnimKey) || this._statusActive(c, rule.burstAnimKey)) {
      this._ruleSkirkAbsorbRifts(c, 'anim', null, 1);
      return;
    }
    st.rifts.push(this._frame);
    while (st.rifts.length > (rule.riftMax | 0)) st.rifts.shift();   // RingQueue.PushOverwrite：满 3 覆盖最旧
  }

  /**
   * asc.go:56-78 absorbVoidRifts + onVoidAbsorb：只计未过期（src+1054>=F）的裂隙，清空队列；
   * 每个 +8 蛇之狡谋（clamp 上限）并 +2 层停扣。fixedCount 非空 = 动画中新建即吸取 1 个（不碰队列）。
   */
  _ruleSkirkAbsorbRifts(c, why, rec, fixedCount) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk') return 0;
    const st = this._skirkA1State(c);
    if (!st) return 0;
    let count = 0;
    if (fixedCount !== undefined && fixedCount !== null) {
      count = Math.max(0, Number(fixedCount) | 0);
    } else {
      const dur = rule.riftDurFrames | 0;
      for (const src of st.rifts) if ((Number(src) | 0) + dur >= this._frame) count++;
      st.rifts = [];
    }
    if (count <= 0) return 0;
    this._gainSpecialRes(c, rule.ssRes, count * (rule.riftSsGain | 0), 'rule', rec || null);
    this._ruleSkirkAddSsPause(c, rule, count);
    return count;
  }

  /** 停扣 ticker 惰性结算到 now（asc.go:80-95：每 0.15s=9f 减 1 层，0 层即删状态）。 */
  _ruleSkirkPauseAdvance(c, rule, now) {
    const st = this._skirkA1State(c);
    if (!st) return;
    const tick = Math.max(1, rule.pauseTickFrames | 0);
    if (st.pauseStacks <= 0 || st.pauseNextTick === null) {
      st.pauseStacks = 0; st.pauseNextTick = null; st.pauseUntil = 0;
      return;
    }
    while (st.pauseStacks > 0 && st.pauseNextTick <= now) {
      st.pauseStacks--;
      st.pauseNextTick += tick;
    }
    if (st.pauseStacks <= 0) {
      st.pauseStacks = 0; st.pauseNextTick = null; st.pauseUntil = 0;
      return;
    }
    st.pauseUntil = st.pauseNextTick + tick * (st.pauseStacks - 1);
  }

  /** 吸收 count 个裂隙 → 停扣层数 +count*2（上限 6）；若 ticker 未在跑则 0.15s 后第一拍。 */
  _ruleSkirkAddSsPause(c, rule, count) {
    const st = this._skirkA1State(c);
    if (!st) return;
    const add = Math.max(0, (Number(count) | 0) * (rule.pauseStacksPerRift | 0));
    if (!add) return;
    const tick = Math.max(1, rule.pauseTickFrames | 0);
    this._ruleSkirkPauseAdvance(c, rule, this._frame);
    if (st.pauseStacks <= 0) st.pauseNextTick = this._frame + tick;
    st.pauseStacks = Math.min((st.pauseStacks | 0) + add, rule.pauseMaxStacks | 0);
    st.pauseUntil = st.pauseNextTick + tick * (st.pauseStacks - 1);
  }

  /** 当前帧是否处于停扣窗口（_onResource 的 SS 1.4 drain 据此跳过；skill.go:93-106）。 */
  _ruleSkirkSsDrainPaused(c) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk') return false;
    const st = c.skirkA1;
    if (!st || !(st.pauseUntil > 0)) return false;
    this._ruleSkirkPauseAdvance(c, rule, this._frame);
    return st.pauseUntil > this._frame;
  }

  /**
   * 动作起手钩子（_startAction 调用；只影响资源，不改时序）：
   *  - hold E：+18f 吸收全部裂隙（与数据 +45 SS 同帧；挂 rec，动作若在此前取消/打断则 handler 跳过）；
   *  - 特殊 Q（BurstExtinction，ef 含 skirk-burst-extinction-anim 57）：起手立即吸收全部（burst.go:132）；动画期间新建由
   *    _ruleSkirkCreateRift 的动画状态判定即时吸收。
   */
  _ruleSkirkOnActionStart(c, rec) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk' || !rec) return;
    if (rec.a === 'skill') {
      const isHold = (Number(rec.holdTier) | 0) > 0
        || /(?:^|[&;])hold=[12](?:[&;]|$)/.test(String(rec.p || ''));
      if (!isHold) {
        // v0.36 / 问题4：tap E 开始一次会话；此刻不发 CD（可能被 R-H4 打断而从未进入七相），
        // 只有真实 StatusAdd 七相后的退出/SS归零/换人才由 _skirkExit 结算。
        c.skirkPhaseSession = {
          actionId: rec.actionId | 0, rec, entryFrame: rec.startFrame | 0,
          active: true, settled: false, exitReason: '', exitFrame: -1,
        };
        return;
      }
        this._schedule(Math.max(this._frame, rec.startFrame + (rule.holdAbsorbFrame | 0) + (rec.holdShift || 0)), 'skirkRiftAbsorb', { charKey: c.key, rec }, rec);
      return;
    }
    if (rec.a === 'burst') {
      if (this._ruleSkirkIsBurstExtinction(c, rec)) this._ruleSkirkAbsorbRifts(c, 'burst', null);
    }
  }

  _onSkirkRiftAbsorb(charKey, rec) {
    const c = this._charOf(charKey);
    if (!c) return;
    if (rec && (rec.cancelled || rec.done)) return;
    this._ruleSkirkAbsorbRifts(c, 'hold', null);
  }

  /** 七相/技能态重击命中吸收（charge.go:101-111 的 absorbVoidRiftCB；能力名 "Charge (Skill) N"）。 */
  _ruleSkirkOnHit(c, rec, hit) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'skirk') return;
    if (!rec || rec.a !== 'charge') return;
    const ab = String((hit && hit.ability) || '');
    if (ab.indexOf(String(rule.chargeSkillAbilityPrefix || 'Charge (Skill)')) !== 0) return;
    this._ruleSkirkAbsorbRifts(c, 'charge', null);
  }

  /* ---- v0.22 / P3：夜魂值（nightsoul）逐点模型 ---- */

  /** 取/建某角色的 nightsoul 资源（规则命中但数据 TL_RES 未建模时的运行期 fallback；返回 {name,v}）。 */
  _nsResOf(c, rule) {
    if (!c || !rule) return null;
    const nm = String(rule.res || 'nightsoul');
    if (!c.res) c.res = {};
    let v = c.res[nm];
    if (!v) {
      const max = tlCoreNsMaxPoints(rule, c.cons);
      if (!(max > 0)) return null;
      const dict = tlCoreResDict();
      const names = (dict && Array.isArray(dict.names)) ? dict.names : [];
      const idx = names.indexOf(nm) >= 0 ? names.indexOf(nm)
        : (rule.resIdx !== undefined && rule.resIdx !== null ? (Number(rule.resIdx) | 0) : TL_NS_RES_IDX_FALLBACK);
      v = { i: idx, value: tlCoreClamp(Number(rule.init) || 0, 0, max), max };
      c.res[nm] = v;
    }
    return { name: nm, v };
  }

  /** 当前生效的 nightsoul-blessing 完整状态键（优先 nsState.key；没有返回 ''）。 */
  _nsActiveKey(c) {
    if (!c || !c.statuses || typeof c.statuses.keys !== 'function') return '';
    const st = c.nsState;
    if (st && st.key && this._statusActive(c, st.key)) return st.key;
    for (const key of c.statuses.keys()) {
      if (!tlCoreIsNightsoulKey(key)) continue;
      if (this._statusActive(c, key)) return key;
    }
    return '';
  }

  /** 夜魂值设为 value（按门槛/上限 clamp；实际变化发 cause=nightsoul 的 ResourceChange）。返回实际 delta。 */
  _nsSetValue(c, rule, value, rec) {
    const rv = this._nsResOf(c, rule);
    if (!rv) return 0;
    const target = tlCoreClamp(Number(value) || 0, 0, rv.v.max);
    if (target > rv.v.value) return this._nsGain(c, rule, target - rv.v.value, rec);
    if (target < rv.v.value) return -this._nsConsume(c, rule, rv.v.value - target, rec);
    return 0;
  }

  /** 夜魂值增加（cause='nightsoul'）；实际变化为 0 不发事件。 */
  _nsGain(c, rule, amount, rec) {
    const rv = this._nsResOf(c, rule);
    if (!rv) return 0;
    const amt = Math.abs(Number(amount) || 0);
    if (!(amt > 1e-9)) return 0;
    const before = rv.v.value;
    rv.v.value = tlCoreClamp(before + amt, 0, rv.v.max);
    const delta = rv.v.value - before;
    if (Math.abs(delta) <= 1e-9) {
      // v0.26 / Q109：点数已满（clamp 后 delta=0）时源码仍会在“获取后”调 tryEnterOpalFireState
      // （E 的 EnterTimedBlessing 后、generateNightsoulPoints 后都调）→ 仍做一次阈值判定（不要求点数有变化）。
      this._ruleNsOnThreshold(c, rule, before, rv.v.value);
      return 0;
    }
    if (rec && Array.isArray(rec.appliedRes)) rec.appliedRes.push({ resIdx: rv.v.i, name: rv.name, delta, kind: 1 });
    this._emitResourceChange(c, rv, 1, delta, 'nightsoul', rec);
    this._nsAfterValueChange(c, rule, before, rv.v.value, 'gain');
    return delta;
  }

  /** 夜魂值减少（cause='nightsoul'；玛薇卡“夜魂实际消耗 → 战斗意志”源码规则在这里挂钩）。 */
  _nsConsume(c, rule, amount, rec) {
    const rv = this._nsResOf(c, rule);
    if (!rv) return 0;
    const amt = Math.abs(Number(amount) || 0);
    if (!(amt > 1e-9)) return 0;
    const before = rv.v.value;
    rv.v.value = tlCoreClamp(before - amt, 0, rv.v.max);
    const delta = rv.v.value - before;          // <= 0
    if (Math.abs(delta) <= 1e-9) return 0;
    if (rec && Array.isArray(rec.appliedRes)) rec.appliedRes.push({ resIdx: rv.v.i, name: rv.name, delta, kind: 0 });
    this._emitResourceChange(c, rv, 0, delta, 'nightsoul', rec);
    // 玛薇卡：OnNightsoulConsume（burst.go:111-143）：每实际消耗 1 点 → 战斗意志 +1（C1 ×1.25）。
    // 数据 sr 的 consume 回放被关闭后，这里的连续 tick 是唯一消耗来源，规则仍能收到同一份实际消耗。
    this._ruleMavuikaOnNightsoulConsume(c, -delta, rec);
    this._nsAfterValueChange(c, rule, before, rv.v.value, 'consume');
    return -delta;
  }

  /**
   * 夜魂值变化后的统一判定：归零结束 NS（或只删白燧等辅助状态）；获取（dir='gain'）后做阈值状态（白燧）判定。
   * v0.26 / Q109：阈值判定只在“获取”方向执行（源码 tryEnterOpalFireState 只在 E 进入与每次 generateNightsoulPoints 后调用；
   * 白燧扣点 tick 的消耗不触发）；C6 时点耗尽不删 onZeroRemoveStatusKeys（skill.go:137-145 `&& c.Base.Cons < 6`）。
   */
  _nsAfterValueChange(c, rule, before, after, dir) {
    if (!c || !rule) return;
    const rv = this._nsResOf(c, rule);
    if (!rv) return;
    if (!this._nsActiveKey(c)) return;            // NS 未激活：不做归零判定（茜特菈莉白燧只在 NS 内存在）
    const eps = Number(rule.zeroEps);
    const zero = rv.v.value <= (isFinite(eps) ? eps : 0);
    if (zero) {
      if (rule.endOnZero === false) {
        // 茜特菈莉：值耗尽只结束白燧状态，NS 本身按 1200 帧计时结束（W2 §2.1 / citlali/skill.go:141-145）。
        // v0.26 / Q109：C6 时源码不删白燧（`if Points() < 0.001 && c.Base.Cons < 6`），白燧保留到 NS 计时结束；
        // onZeroRemoveSkipConsMin=6 → 命座 ≥6 跳过本轮移除（C0..C5 仍删）。
        const skipMin = Number(rule.onZeroRemoveSkipConsMin) || 0;
        const keepByCons = skipMin > 0 && (Number(c.cons) | 0) >= skipMin;
        if (!keepByCons) {
          for (const k of (rule.onZeroRemoveStatusKeys || [])) {
            if (this._statusActive(c, k)) this._removeStatusNow(c, k, 'resource');
          }
        }
      } else {
        // 归零结束夜魂加持（StatusRemove.reason='resource'，契约 §4 / W2 §4.3 E4 的通用化）。
        // v0.29：希诺宁 reduceNightsoulPoints 在普攻/下落状态中不退出（xilonen/skill.go:40-48 `switch CurrentState()
        // case NormalAttackState, PlungeAttackState: return`）→ 点数归零也暂留 NS，由下一次 6f tick（_onNsTick）在
        // 非普攻/下落动作中 exitNightsoul；其它角色无 zeroExitDeferActions → 保持立即移除。
        const key = (c.nsState && c.nsState.key) || this._nsActiveKey(c);
        if (key) {
          if (this._nsZeroExitDeferred(c, rule)) return;
          this._removeStatusNow(c, key, 'resource'); return;
        }
      }
    }
    // R-NS1：阈值状态（茜特菈莉白燧）只在获取后判定（消耗/扣点不触发）。
    if (dir === 'gain') this._ruleNsOnThreshold(c, rule, before, after);
  }

  /**
   * v0.29：点数归零时是否延后退出 NS。希诺宁 reduceNightsoulPoints 在普攻/下落状态中直接 return 不 exitNightsoul
   * （xilonen/skill.go:40-48 `switch c.Core.Player.CurrentState() { case NormalAttackState, PlungeAttackState: return }`）；
   * 引擎以当前动作族（rec.a）等价动画状态。其它规则无 zeroExitDeferActions → 恒 false（行为不变）。
   */
  _nsZeroExitDeferred(c, rule) {
    const acts = rule && rule.zeroExitDeferActions;
    if (!Array.isArray(acts) || !acts.length) return false;
    const a = c && c.action && c.action.a;
    return !!a && acts.indexOf(String(a)) >= 0;
  }

  /**
   * 阈值状态施加（茜特菈莉白燧）：只在“NS 激活 + 未激活该状态 +（当前点数 ≥resMin 或 C6 免门槛）”时触发。
   * v0.26 / Q109：改为按“获取后的当前点数”判定（源码 tryEnterOpalFireState：`Points() < 50 && Cons < 6 → return`），
   * 不再要求“首次跨过 50”——例如 Q 先攒点、NS 结束后再 E 进入时点数已 ≥50，源码同样 AddStatus。
   */
  _ruleNsOnThreshold(c, rule, before, after) {
    const t = c && rule && rule.thresholdStatus;
    if (!t || !t.key) return;
    if (!this._nsActiveKey(c)) return;
    if (this._statusActive(c, t.key)) return;
    const min = Number(t.resMin) || 0;
    const now = Number(after);
    if (!isFinite(now)) return;
    const c6ok = !!t.c6IgnoreThreshold && (Number(c.cons) | 0) >= 6;
    if (!c6ok && !(now >= min)) return;
    this._applyStatusByRule(c, t.key, 'resource-threshold');
  }

  /** 规则驱动地施加一个状态（不依附动作 rec；发 StatusAdd 并按状态规则排期移除）。 */
  _applyStatusByRule(c, statusKey, reason, overrideDur, forceRefresh) {
    if (!c || !statusKey) return false;
    const rule = tlCoreStatusRule(c.key, c.name, statusKey);
    let dur = rule ? tlCoreStatusRuleMaxFrames(rule, c, {}) : 0;
    if (Number.isFinite(Number(overrideDur)) && Number(overrideDur) > 0) dur = Math.round(Number(overrideDur));
    if (!(dur > 0)) dur = 0;
    const meta = this._statusMeta[statusKey] || null;
    const kind = (meta && meta.kind) || 'status';
    const token = ++this._statusToken;
    const existed = c.statuses.get(statusKey) || null;
    const activeExisted = !!existed && (existed.endFrame === null || existed.endFrame > this._frame);
    if (activeExisted && !forceRefresh) return false; // 已激活：默认只在“未激活”时施加；forceRefresh用于源码明确AddStatus覆盖刷新
    const entry = {
      key: statusKey, kind, op: 'added', src: 'skill', offAxis: false,
      startFrame: this._frame, endFrame: dur > 0 ? this._frame + dur : null,
      durationFrames: dur, infinite: !(dur > 0), token, stacks: 1,
      rule: true, ruleReason: String(reason || ''),
    };
    if (existed) entry.stacks = (existed.stacks | 0) + 1;
    c.statuses.set(statusKey, entry);
    this._syncRecogHist(c);                   // v0.27 / P2：状态表增删 → 识别可用性历史
    this.rec.emit('StatusAdd', this._ms, {
      char: c.key, key: statusKey, kind, frame: this._frame, tMs: this._ms,
      durationFrames: dur, infinite: !(dur > 0), operation: 'added', offAxis: false,
      rule: true,
    });
    // v0.26 / Q108：与 _onEffectAdd 同口径 —— 先排 rx tick（末跳同帧先于 effectRemove 结算），再排到期移除。
    this._rxOnEffectAdded(c, statusKey, entry, existed, '');
    if (dur > 0) this._schedule(this._frame + dur, 'effectRemove', { charKey: c.key, statusKey, token });
    // 白燧施加 → 启动夜魂值扣点 tick（若 NS 已激活；值本身也是白燧判定输入）。
    this._ruleNsOnAuxStatusAdded(c, statusKey);
    return true;
  }

  /** NS 状态施加/刷新钩子（_onEffectAdd 在状态登记后调用）。 */
  _ruleNsOnStatusAdded(c, statusKey, existed, rec) {
    if (!c || !tlCoreIsNightsoulKey(statusKey)) return;
    const rule = tlCoreNsValueRule(c);
    if (!rule || rule.timedOnly) return;
    const st = c.nsState || (c.nsState = { token: 0, active: false, key: '', mode: '' });
    const prev = existed || null;
    const prevActive = !!prev && !(prev.endFrame !== null && prev.endFrame <= this._frame);
    if (prevActive) this._nsOnRefresh(c, rule, rec);
    else this._nsOnEnter(c, rule, rec);
    // v0.37 / 玛拉妮 C2：Skill 非NS分支进入时 QueueCharTask(skillDelay=2) 内 c2() 把 momentum 设2
    // （mualani/skill.go:94-105、cons.go:25-30）；本地 NS 状态施加点与之对齐。C0/C1 为0。
    if (!prevActive && String(c.name || c.key || '') === '玛拉妮') {
      c.mualaniMomentum = (Number(c.cons) | 0) >= 2 ? 2 : 0;
    }
    st.key = String(statusKey || '');
    this._nsEnsureTicker(c, rule);
    // v0.23 / P1（规格 §2.3）：E 首次进入 NS（ring 形态）时 ring 周期扣点的起点在这里 —— 动作起点处 NS 尚未激活，
    // _ruleNsOnActionStart 的 ring 分支进不去（玛薇卡 skill.go:298-330 的 skillRingTask 从进入 ring 起算）。
    // 已有排期时不重置（NS 刷新不应把 ring 周期推后）。
    if (rule.ringTick && st.mode === 'ring' && !((st.ringNext | 0) > this._frame)) this._nsEnsureRingTicker(c, rule);
  }

  /** 新进入夜魂加持：按源码把点数设为/累加到规则值。 */
  _nsOnEnter(c, rule, rec) {
    if (rule.enterFromData) {
      // 兼容旧口径（数据 sr gain 驱动）；v3.4 起 nightsoul sr 回放被关闭，玛薇卡改走 enterSetFullOn + qGain。
      if (rule.enterSetFullOn && rec && rec.a === rule.enterSetFullOn) {
        this._nsSetValue(c, rule, tlCoreNsMaxPoints(rule, c.cons), rec);
      }
      return;
    }
    if (rule.enterAdd > 0) { this._nsGain(c, rule, rule.enterAdd, rec); return; }
    const act = rec ? String(rec.a || '') : '';
    // E 新进入置满（玛薇卡 enterNightsoulOrRegenerate(MaxPoints)：C0 80 / C1 120，skill.go:112-120）
    if (rule.enterSetFullOn && act === rule.enterSetFullOn) {
      this._nsSetValue(c, rule, tlCoreNsMaxPoints(rule, c.cons), rec);
      return;
    }
    if (Array.isArray(rule.enterActions) && rule.enterActions.indexOf(act) >= 0 && rule.enterAmount > 0) {
      this._nsSetValue(c, rule, rule.enterAmount, rec);
      return;
    }
    // Q 进入 NS 的特殊值（伊安珊不在 NS 时 enterNightsoul(15)；玛薇卡 Q +87 帧 enterNightsoulOrRegenerate(10)）
    if (act === 'burst' && rule.burstEnterAmount > 0) {
      this._nsSetValue(c, rule, rule.burstEnterAmount, rec);
      return;
    }
    if (rule.enterAmount > 0) this._nsSetValue(c, rule, rule.enterAmount, rec);
  }

  /** 刷新夜魂加持（E 重按等）：按源码“设为 enterAmount”或“累加 enterAdd”。 */
  _nsOnRefresh(c, rule, rec) {
    if (rule.enterFromData) return;               // 旧口径：刷新点数由数据 sr gain 表达
    // 玛薇卡 E：gcsim Skill 末尾 enterNightsoulOrRegenerate(MaxPoints)（skill.go:148）→ GeneratePoints(MaxPoints)，clamp 到上限。
    // v0.26 / 审计 P1-2：仅 `refreshAddMaxActions` 列出的动作（玛薇卡 E）才 +满；Q 在 NS 中只走 burst.go:48-50 的 +10
    // （qGain），数据 Q 的 NS@87 刷新不得再给满点（否则 80+10 被吞 / 点数凭空回满）。
    if (rule.refreshAddMax) {
      const acts = rule.refreshAddMaxActions;
      if (!Array.isArray(acts) || (rec && acts.indexOf(String(rec.a || '')) >= 0)) {
        this._nsGain(c, rule, tlCoreNsMaxPoints(rule, c.cons), rec);
        return;
      }
    }
    // v0.26 / 审计 P1-4：enterAddOnlyOnEnter（旅行者（火））→ 只有“新进入”累加 enterAdd；NS 中刷新改走下面的 enterAmount “设为”。
    if (rule.enterAdd > 0 && !rule.enterAddOnlyOnEnter) { this._nsGain(c, rule, rule.enterAdd, rec); return; }
    // 只有“进入类动作”才按 enterAmount 重置点数：伊安珊 Q 带 NS 刷新时源码是 GeneratePoints(15)
    // （burst.go:59-65），不是 EnterTimedBlessing(54)；Q 回点由 qGain 单独排期。
    if (Array.isArray(rule.enterActions) && rec && rule.enterActions.indexOf(String(rec.a || '')) < 0) return;
    if (rule.enterAmount > 0) this._nsSetValue(c, rule, rule.enterAmount, rec);
  }

  /** 启动夜魂值 tick（已有 tick / NS 未激活 / 依赖的辅助状态未激活时不动）。 */
  _nsEnsureTicker(c, rule) {
    if (!c || !rule || rule.timedOnly) return;
    const st = c.nsState;
    if (!st || st.active) return;
    if (!this._nsActiveKey(c)) return;
    if (Array.isArray(rule.tickStatusKeys)) {
      let any = false;
      for (const k of rule.tickStatusKeys) if (this._statusActive(c, k)) { any = true; break; }
      if (!any) return;                             // 茜特菈莉：等白燧施加后再启动（_ruleNsOnAuxStatusAdded）
    }
    st.active = true;
    st.token = (st.token | 0) + 1;
    this._schedule(this._frame + (Number(rule.tickFrames) || 6), 'nsTick', { charKey: c.key, token: st.token });
  }

  /** 停止夜魂值 tick（token 自增使已排期 tick 失效）。 */
  _nsStopTicker(c) {
    const st = c && c.nsState;
    if (!st) return;
    st.active = false;
    st.token = (st.token | 0) + 1;
  }

  /**
   * v0.26 / 审计 P1-1：把当前激活 NS 的到期时间延长 frames 帧，不新增/刷新 StatusAdd 事件实例。
   * 源码等价：`SetNightsoulExitTimer(Duration()+frames, cb)`（nightsoul.go:51-67）→ AddStatus 覆盖 expiry
   * 为 now + remaining + frames = 旧 expiry + frames；这里只更新既有实例并重排 effectRemove（旧 token 失效）。
   * 仅对有限时长 NS 生效（无限时长 Duration()=-1，源码 `if duration > 0` 不执行）；NS 未激活 → false。
   */
  _nsExtendActiveNs(c, frames) {
    const add = Number(frames) || 0;
    if (!c || !(add > 0)) return false;
    const key = this._nsActiveKey(c);
    if (!key) return false;
    const e = c.statuses.get(key);
    if (!e || e.endFrame === null || !(e.endFrame > this._frame)) return false;
    e.endFrame += add;
    e.durationFrames = (Number(e.durationFrames) || 0) + add;
    const token = ++this._statusToken;
    e.token = token;
    this._schedule(e.endFrame, 'effectRemove', { charKey: c.key, statusKey: key, token });
    return true;
  }

  /**
   * v0.23 / P1（规格 §2.3）：当前是否处于「夜魂消耗 ×0」窗口（玛薇卡 Q 死生之炉；源码 burst.go:25-30）。
   * v0.30：freeOnCast 窗口按 [freeFrom, freeUntil) 判定（freeFrom = 动作锚点 A + startDelayFrames，缺省 0；
   *   freeUntil = freeFrom + frames）。只 seed `freeUntil`（无 `freeFrom`，旧 fixture）视为 freeFrom=0，保持旧行为。
   *   freeStatusKeys 与窗口取“或”（状态实际激活时同样免消耗；玛薇卡 mavuika-burst 由数据 ef 在 Q+105 施加）。
   */
  _nsFreeNow(c, rule, st) {
    for (const k of ((rule && rule.freeStatusKeys) || [])) if (this._statusActive(c, k)) return true;
    if (rule && rule.freeOnCast && st && (Number(st.freeUntil) | 0) > this._frame
      && this._frame >= (Number(st.freeFrom) | 0)) return true;
    return false;
  }

  /**
   * v0.23 / P1（规格 §2.3）：ring 形态周期扣点（玛薇卡 skill.go:298-330）。
   * 独立 token（`ringToken`）避免与 6 帧主 tick 互踢；离开 ring / NS 结束 / 重进 ring 都会使旧排期失效。
   */
  _nsEnsureRingTicker(c, rule) {
    const st = c && c.nsState;
    if (!st || !rule || !rule.ringTick) return;
    const frames = Number(rule.ringTick.frames) || 120;
    st.ringToken = (st.ringToken | 0) + 1;
    st.ringNext = this._frame + frames;
    this._schedule(this._frame + frames, 'nsTick',
      { charKey: c.key, ringToken: st.ringToken, mode: 'ring' });
  }

  /**
   * v0.36 / 问题4（第二阶段）：玛拉妮 cancelNightsoul（mualani/skill.go:56-64）的完整退出副作用。
   *  - 所有退出（自然耗点/重按/换人）最后都 `DeleteStatus(surfingKey)`；此前只修 CD 留下冲浪状态残留。
   *  - 换人完成没有对应新动作行，须当帧补 SetCD(E,360)；重按由新 skill 行在起手+1 时刻发 CD，自然耗点由 entry 行发。
   *  - 仅换人时先取消旧 entry 待发 E CD/屏显预测，再由 _onCooldown 统一走单充能/双风/屏显；源码顺序 SetCD 后删冲浪。
   */
  /**
   * v0.37 / 流浪者 风姿华歌真实资源账本 + 退出/唯一 E CD。
   * 源码：skill.go:29-38 初始100/排每6f deplete；:130-135 每跳−1；:95-127 唯一退出清点/删状态/C1/CD360/26f下落；
   * dash.go:48-62 风姿冲刺−15；:137-140 状态内按E退出，冷E激活。C1状态+数据f攻速帧已建；A4概率/A1吸收/C2伤害幅度见报告残余。
   */
  _ruleWandererOnActionStart(c, rec, v) {
    if (!c || !rec || String(c.name || c.key || '') !== '流浪者') return;
    const tag = v && v.v037WandererSkill;
    if (tag === 'activate') {
      let w = c.wanderer;
      if (!w) w = c.wanderer = {};
      w.active = true;
      w.points = 100;
      w.max = 100;
      w.c6Count = 0;
      w.c6IcdUntil = -1;
      w.a4Prob = 0.16;
      if (w.a4IcdUntil === undefined || w.a4IcdUntil === null) w.a4IcdUntil = -1;
      w.a4RollCount = 0;
      w.a4LastRoll = null;
      w.a4LastProb = null;
      w.a4LastResult = '';
      w.token = (w.token | 0) + 1;
      w.activatedFrame = this._frame;
      w.lastReason = '';
      // 自管状态/时段：避免数据 ef 的“1200f挂住”与退出后残留；通用持续腾空用于识别/禁换人/26f窗口。
      if (this._statusActive(c, 'windfavored-state')) this._removeStatusNow(c, 'windfavored-state', 'rule');
      this._applyStatusByRule(c, 'windfavored-state', 'wanderer-activate');
      this._enterPersistentAir(c, 'windfavored-state');
      if ((Number(c.cons) | 0) >= 1) this._applyStatusByRule(c, 'wanderer-c1-atkspd', 'wanderer-activate');
      this._schedule(this._frame + 6, 'wandererPoints', { charKey: c.key, token: w.token });
      return;
    }
    if (tag === 'exit') {
      this._wandererExit(c, 'recast');
      return;
    }
    if (rec.a === 'dash' && c.wanderer && c.wanderer.active) {
      const w = c.wanderer;
      // v0.43-5：WindfavoredDash先 a4()；成功（A4 active且无prevent）则免扣15并射四箭；
      // 否则才 skydwellerPoints -= 15（dash.go:48-62）。
      if (!this._wandererA4Consume(c, 'dash')) {
        w.points = Math.max(0, (Number(w.points) || 0) - 15);
        if (w.points <= 0) this._wandererExit(c, 'resource');
      }
    }
  }

  _onWandererPointsTick(d) {
    const c = this._charOf(d && d.charKey);
    const w = c && c.wanderer;
    if (!w || !w.active || (w.token | 0) !== (d.token | 0)) return;
    w.points = Math.max(0, (Number(w.points) || 0) - 1);
    if (w.points <= 0) { this._wandererExit(c, 'resource'); return; }
    this._schedule(this._frame + 6, 'wandererPoints', { charKey: c.key, token: w.token });
  }

  /**
   * v0.43-5 / 流浪者 C6 可观察资源部分。gcsim cons.go:50-95 的 makeC6Callback 每次调用都新建
   * 局部 done=false 闭包；attack.go:108-117,161-170 为每个普攻命中 QueueAttack 分别传一个。
   * 因此每个有效风姿普攻命中均可触发一次（不是每动作一次）；仍受全局12f ICD、c6Count<5、
   * points<40、风姿中且points>0限制。数据C6 row内的 Shugen 追击是规则产生的伤害，不带回调，不能再计。
   * 重击（charge.go:100-107）没有 makeC6Callback，不触发；普通非风姿命中因w.active为假也不触发。
   */
  _ruleWandererOnAttackHit(owner, rec, hitPayload) {
    if (!owner || !rec || String(owner.name || owner.key || '') !== '流浪者') return;
    const w = owner.wanderer;
    if (!w || !w.active) return;
    if (hitPayload && hitPayload.miss) return;
    const abil = String((hitPayload && hitPayload.ability) || '');
    if (/^Shugen:/.test(abil)) return;              // C6自身的追击伤害不递归触发
    // A4：attack.go的Attack/WindfavoredAttack与charge.go的Charge/WindfavoredCharge都挂makeA4CB。
    // C6自己的Shugen与A4自己的Gales都不带A4回调，已由上面/世界级箭路径隔离。
    if (rec.a === 'attack' || rec.a === 'charge') this._ruleWandererA4OnHit(owner, rec);
    if (rec.a !== 'attack' || !(Number(w.points) > 0)) return;
    if ((Number(owner.cons) | 0) < 6) return;
    if ((w.c6Count | 0) >= 5 || this._frame < (Number(w.c6IcdUntil) || -1)) return;
    if (!((Number(w.points) || 0) < 40)) return;
    w.c6Count = (w.c6Count | 0) + 1;
    w.c6IcdUntil = this._frame + 12;
    w.points = (Number(w.points) || 0) + 4;
  }

  /**
   * v0.43-5 / 第三包-A8：布伦妮 C1/C4 能量与 C4 追击（prune/cons.go:23-38,80-134；skill.go:148-157；
   * burst.go:69-106 + asc.go:25-90 A1 链路）。
   *
   * 三个真实触发面（全部只在真实 Hit 上接线，不凭“有Q/有E”凭空发能量或追击）：
   *   1) 转换E「Clang Clang! Witch-tribution Comes! DMG」真实Hit（元素已由 _pruneConvertElement 跟随扩散元素）。
   *   2) burst DoT「Witchlure Bell」的周期性风元素附着（TL_ELEM_APP ownerStatus=prune-burst）真实触发 Swirl 后，
   *      asc.go:25-63：A1 共享 1.2s(72f) ICD 通过 → QueueAttack delay45 → 「Banehunter Oathhammer (A1)」命中。
   *      A1 的 AttackInfo 为Element=被扩散元素、Durability=0（不附着/不反应）、Tag=Burst；回调为
   *      makeA4CB + makeC1CB + c4Ricochet(ele, Burst) + makeC2CB。引擎只落账行动/资源轴：C1 回能 + C4 追击；
   *      A4/C2 是纯伤害/攻击力增益（非资源、非CD、非动作轴），本引擎不建模其数值，故不产生假事件。
   *   3) C4 的延迟追击「Banehunter Oathhammer Ricochet (C4)」命中：只再走 makeC1CB，不递归 c4Ricochet。
   *   - makeC1CB：C1+ 且对敌命中、prune-c1-icd(108f)未激活 → 设ICD并 AddEnergy +2（raw，非ER乘算）。
   *     初始E的QueueAttack只挂particleCB；Q初始命中、A1、C4追击各自的回调面里都没有C1（除A1/C4带C1外）。
   *   - c4Ricochet：C4+ 且6f ICD未激活 → 设ICD；QueueAttackWithSnap delay63，同元素/同tag倍率0.8、durability0。
   *     世界级排期不挂动作rec，动作取消/换人不撤销。
   *   - ICD 上界口径：沿用本引擎已验收的规则ICD口径 `frame < until`（until=触发帧+dur；同流浪者A4 6f），
   *     即 C1 下一次最早 F+108、C4 F+6、A1 F+72；gcsim StatusIsActive 的 `Expiry < f` 会再晚1帧，属全局状态时钟
   *     既有近似，本包不改全局语义（测试显式断言 F+108/F+6/F+72 的边界与 F-1 拒绝）。
   *
   * 仍未建模的边界（不冒充完成）：burst DoT / A1 的“伤害数值”本身不在本引擎（它只做动作轴+资源轴）；
   * A4/C2 的伤害/攻击力增益不落账；C4 对“附近另一敌人”的目标选择与命中几何不建模（单目标，同源A1/A4）；
   * A1 是 Ascension>=1 被动，本引擎与其它角色被动一样按已解锁处理。
   */
  _rulePruneOnCallbackHit(owner, rec, hitPayload) {
    if (!owner || !hitPayload) return false;
    if (!this._v035GapIs(owner, '布伦妮', 'prune')) return false;
    if (hitPayload.miss) return false;
    const ability = String(hitPayload.ability || '');
    if (ability !== 'Clang Clang! Witch-tribution Comes! DMG') return false;
    this._rulePruneC1OnEnemyHit(owner);
    this._rulePruneC4OnCallback(owner, hitPayload, rec, 'skill');
    return true;
  }

  /** prune/cons.go:23-38 makeC1CB：对敌命中 + C1 + 108f独立ICD；每次成功严格+2 raw。 */
  _rulePruneC1OnEnemyHit(owner) {
    if (!owner || !this._v035GapIs(owner, '布伦妮', 'prune')) return false;
    if ((Number(owner.cons) | 0) < 1) return false;
    if (this._frame < (Number(owner.pruneC1IcdUntil) || -1)) return false;
    owner.pruneC1IcdUntil = this._frame + 108;
    this._rxGainEnergy(owner, 2, 'other');
    return true;
  }

  /** prune/cons.go:80-134 c4Ricochet：C4 + 6f ICD；QueueAttackWithSnap delay63，同元素/同tag倍率0.8。 */
  _rulePruneC4OnCallback(owner, hitPayload, rec, tag) {
    if (!owner || !this._v035GapIs(owner, '布伦妮', 'prune')) return false;
    if ((Number(owner.cons) | 0) < 4) return false;
    if (this._frame < (Number(owner.pruneC4IcdUntil) || -1)) return false;
    owner.pruneC4IcdUntil = this._frame + 6;
    // v0.43-5 修正：元素取“触发本次回调的真实Hit元素”（转换E=扩散元素；A1=被扩散元素），不再优先读 owner 上
    // 可能已过期的 pruneConvertEle（否则 A1 会被上一轮转换E的元素污染）。
    const element = Number(hitPayload && hitPayload.element) | 0;
    const actionId = rec && rec.actionId !== undefined ? rec.actionId
      : (hitPayload && hitPayload.actionId !== undefined ? hitPayload.actionId : 0);
    this._schedule(this._frame + 63, 'pruneC4Hit', {
      charKey: owner.key, element, sourceFrame: this._frame, actionId, tag: String(tag || ''),
    });
    return true;
  }

  /** C4 ricochet的延迟命中：发世界级Hit（展示/日志/能量前置），再调用makeC1CB；不给A4/C2/A6假回调。 */
  _onPruneRicochetHit(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !this._v035GapIs(c, '布伦妮', 'prune')) return;
    let abilityId = this._abilities.indexOf('Banehunter Oathhammer Ricochet (C4)');
    if (abilityId < 0) {
      this._abilities = this._abilities.slice();
      abilityId = this._abilities.length;
      this._abilities.push('Banehunter Oathhammer Ricochet (C4)');
    }
    const ele = Number(d && d.element) | 0;
    this.rec.emit('Hit', this._ms, {
      char: c.key, actionId: Number(d && d.actionId) || 0,
      ability: this._abilities[abilityId],
      frame: this._frame, tMs: this._ms,
      snapshotFrame: Number(d && d.sourceFrame), damageFrame: this._frame,
      element: ele, elementName: (this._elements[ele] || ''), projectile: false,
      pruneC4: true, pruneC4SourceFrame: Number(d && d.sourceFrame) | 0,
      pruneC4Tag: String((d && d.tag) || ''),
    });
    // durability0/ICDTagNone：无元素附着、不触发反应。只结算追加攻击自带makeC1CB。
    this._rulePruneC1OnEnemyHit(c);
  }

  /**
   * v0.43-5 / A8：burst DoT「Witchlure Bell」周期性附着（_onRxElemApp statusKey=prune-burst）真实触发 Swirl 后的 A1。
   * asc.go:25-63：A1 共享 prune-a1-swirl-check-icd 72f；触发帧排队 +45f 的 A1 命中（世界级，不随动作取消）。
   * 仅接受 reaction base='swirl'（OnSwirl* 由 _rxEmitReaction 的 events 别名覆盖），且未被 GCD 抑制。
   */
  _rulePruneOnBurstDotSwirl(owner, statusKey, res) {
    if (!owner || !this._v035GapIs(owner, '布伦妮', 'prune')) return false;
    if (String(statusKey || '') !== 'prune-burst') return false;
    const rx = res && res.reaction;
    if (!rx || rx.suppressed) return false;
    const base = (typeof tlRxBaseReactionKey === 'function') ? tlRxBaseReactionKey(rx.key) : String(rx.key || '');
    if (base !== 'swirl') return false;
    const ele = Number(rx.auraEle) | 0;
    if (!(ele > 0 && ele !== 5)) return false;      // 被扩散元素（Anemo自身不可被扩散；防坏数据）
    if (this._frame < (Number(owner.pruneA1SwirlIcdUntil) || -1)) return false;
    owner.pruneA1SwirlIcdUntil = this._frame + 72;
    this._schedule(this._frame + 45, 'pruneA1Hit', {
      charKey: owner.key, element: ele, sourceFrame: this._frame, triggerFrame: this._frame,
      sourceStatus: 'prune-burst',
    });
    return true;
  }

  /** asc.go:49-90：A1「Banehunter Oathhammer (A1)」命中（+45f）→ makeC1CB + c4Ricochet(ele, Burst)。 */
  _onPruneA1Hit(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !this._v035GapIs(c, '布伦妮', 'prune')) return;
    let abilityId = this._abilities.indexOf('Banehunter Oathhammer (A1)');
    if (abilityId < 0) {
      this._abilities = this._abilities.slice();
      abilityId = this._abilities.length;
      this._abilities.push('Banehunter Oathhammer (A1)');
    }
    const ele = Number(d && d.element) | 0;
    this.rec.emit('Hit', this._ms, {
      char: c.key, actionId: 0, ability: this._abilities[abilityId],
      frame: this._frame, tMs: this._ms,
      snapshotFrame: Number(d && d.sourceFrame), damageFrame: this._frame,
      element: ele, elementName: (this._elements[ele] || ''), projectile: false,
      pruneA1: true, pruneA1SourceFrame: Number(d && d.sourceFrame) | 0,
      pruneA1TriggerFrame: Number(d && d.triggerFrame) | 0,
    });
    // A1 durability=0/ICDTagNone：不产生元素附着/反应；回调 makeA4CB(数值,略) + makeC1CB + c4Ricochet(ele,Burst) + makeC2CB(数值,略)。
    this._rulePruneC1OnEnemyHit(c);
    this._rulePruneC4OnCallback(c, { element: ele, actionId: 0 }, null, 'burst');
  }

  /**
   * v0.43-5 / 流浪者 A4 概率链（wanderer/asc.go:29-56 makeA4CB；skill.go:100-108退出重置）。
   * 只有风姿中、A4未激活、A4-ICD(6f)已过才掷一次；抽到 u>p 失败并 p+=0.12，不设prevent；
   * 成功 p归0.16、A4挂1200f；若此刻ActionState为Dash，立即a4()（见 _wandererA4Consume）。
   * 注意 prevent 只挡a4()消费，不挡makeA4CB设置A4；因此此处故意不查prevent。
   */
  _ruleWandererA4OnHit(owner, rec) {
    const w = owner && owner.wanderer;
    if (!w || !w.active) return null;
    if (this._statusActive(owner, 'wanderer-a4')) return null;
    if (this._frame < (Number(w.a4IcdUntil) || -1)) return null;
    w.a4IcdUntil = this._frame + 6;
    const prob = Number.isFinite(Number(w.a4Prob)) ? Number(w.a4Prob) : 0.16;
    const u = Number(this._wandererA4Rng());
    w.a4RollCount = (w.a4RollCount | 0) + 1;
    w.a4LastRoll = u;
    w.a4LastProb = prob;
    if (u > prob) {
      w.a4Prob = prob + 0.12;
      w.a4LastResult = 'fail';
      return { roll: u, prob, success: false };
    }
    w.a4Prob = 0.16;
    w.a4LastResult = 'success';
    this._applyStatusByRule(owner, 'wanderer-a4', 'wanderer-a4-proc', 1200);
    const act = owner.action;
    if (act && act.a === 'dash' && !act.done && !act.cancelled) this._wandererA4Consume(owner, 'hit-dash');
    return { roll: u, prob, success: true };
  }

  /**
   * v0.43-5 / 流浪者 A4消费（asc.go:59-98 a4()）：A4 active且prevent未激活才删A4、挂20f prevent，
   * 排四箭；成功返回true令Dash免扣15。makeA4CB在DashState成功时立即调用本函数（此时不影响已扣的点）。
   */
  _wandererA4Consume(c, trigger) {
    const w = c && c.wanderer;
    if (!w || !w.active) return false;
    if (!this._statusActive(c, 'wanderer-a4')) return false;
    if (this._statusActive(c, 'wanderer-a4-prevent')) return false;
    this._removeStatusNow(c, 'wanderer-a4', 'wanderer-a4-proc');
    this._applyStatusByRule(c, 'wanderer-a4-prevent', 'wanderer-a4-proc', 20);
    this._wandererFireA4Arrows(c, trigger || 'a4');
    return true;
  }

  /** a4()四箭：release=[16,18,21,25]，hitmark=30 → 命中相对触发帧 [46,48,51,55]（asc.go:9,13,92-95）。 */
  _wandererFireA4Arrows(c, trigger) {
    if (!c) return;
    const release = [16, 18, 21, 25];
    const act = c.action || null;
    const actionId = act && act.actionId !== undefined ? act.actionId : 0;
    const base = this._frame;
    for (let i = 0; i < release.length; i++) {
      const launchFrame = base + release[i];
      const impactFrame = launchFrame + 30;
      const d = {
        charKey: c.key, arrowIndex: i, actionId, launchFrame, impactFrame, trigger: String(trigger || 'a4'),
      };
      this._schedule(launchFrame, 'wandererA4Launch', Object.assign({}, d));
      this._schedule(impactFrame, 'wandererA4Hit', Object.assign({}, d));
    }
  }

  /** 四箭的发射/命中都是世界级QueueAttack（不被动作取消/换人清除）；每箭Anemo 25耐久，无hitlag。 */
  _onWandererA4Arrow(d, isHit) {
    const c = this._charOf(d && d.charKey);
    if (!c) return;
    let abilityId = this._abilities.indexOf('Gales of Reverie');
    if (abilityId < 0) {
      this._abilities = this._abilities.slice();
      abilityId = this._abilities.length;
      this._abilities.push('Gales of Reverie');
    }
    const payload = {
      char: c.key, actionId: Number(d.actionId) || 0,
      ability: this._abilities[abilityId],
      frame: this._frame, tMs: this._ms,
      snapshotFrame: Number(d.launchFrame), damageFrame: Number(d.impactFrame),
      element: 5, elementName: (this._elements[5] || ''), projectile: true,
      wandererA4: true, a4ArrowIndex: Number(d.arrowIndex) | 0, a4Trigger: String(d.trigger || ''),
    };
    if (!isHit) {
      this.rec.emit('HitLaunch', this._ms, payload);
      return;
    }
    payload.hitmarkIndex = Number(d.arrowIndex) | 0;
    this.rec.emit('Hit', this._ms, payload);
    // 风之箭本来就是25耐久Anemo attack；无独立hitlag/动作rec，按世界级命中接线简化反应。
    this._rxOnHit(c, { charKey: c.key, a: 'dash', actionId: Number(d.actionId) || 0 }, { element: 5, durability: 25 }, false);
  }

  _wandererExit(c, reason) {
    const w = c && c.wanderer;
    if (!w || !w.active) return false;
    w.active = false;
    w.points = 0;
    w.token = (w.token | 0) + 1;
    w.lastReason = String(reason || 'resource');
    const rr = w.lastReason === 'recast' ? 'recast' : 'resource';
    if (this._statusActive(c, 'windfavored-state')) this._removeStatusNow(c, 'windfavored-state', rr);
    if (this._statusActive(c, 'wanderer-c1-atkspd')) this._removeStatusNow(c, 'wanderer-c1-atkspd', rr);
    // skill.go:95-127 唯一退出清 A4/A4-Prevent/A1雷附魔；skill.go:108 概率重置0.16。
    // A4-ICD只有6f且源码退出未显式DeleteStatus，保留绝对到期帧让其自然过期；已排队四箭不撤销。
    for (const k of ['wanderer-a4', 'wanderer-a4-prevent', 'wanderer-a1-electro']) {
      if (this._statusActive(c, k)) this._removeStatusNow(c, k, rr);
    }
    w.a4Prob = 0.16;
    // 唯一 skillEndRoutine：解除持续腾空 → 26f下落/plunge窗口（应用状态+落地帧统一由通用窗口管理）。
    this._onPersistentNsEnd(c, 'windfavored-state', rr);
    // SetCD(ActionSkill,360) 只在此结算一次；合成 rec 标 v036AuthECd 绕过提取行过滤，仍吃双风共鸣。
    const aid = -(1000000 + ((c.action && c.action.actionId) || 1));
    const prec = {
      charKey: c.key, a: 'skill', actionId: aid, v: { cd: [] }, appliedCd: [], appliedRes: [],
      v036AuthECd: true, startFrame: this._frame,
    };
    this._onCooldown(prec, 0, [0, 0, 360]);
    return true;
  }

  _ruleMualaniOnNsExit(c, reason) {
    if (!c || String(c.name || c.key || '') !== '玛拉妮') return false;
    // v0.37 / 玛拉妮 C2 momentum 局部状态：cancelNightsoul（mualani/skill.go:56-64）清0；
    // 自然耗尽、E 重按、换人退出全部经过本钩子。重新进入 NS 时由 _ruleNsOnStatusAdded 重新 c2()=2。
    c.mualaniMomentum = 0;
    let emitted = false;
    if (String(reason || '') === 'switch') {
      this._dropPendingECdForChar(c, null);
      const pseudoRec = {
        charKey: c.key, actionId: 0, v: { cd: [] }, appliedCd: [], v036AuthECd: true,
      };
      this._onCooldown(pseudoRec, 0, [0, 0, 360]);
      emitted = true;
    }
    // 源码在 cancelNightsoul 末尾 DeleteStatus(surfingKey)；自然/重按/换人都删。mualani-surfing 不命中 NS key 正则，不会递归。
    if (this._statusActive(c, 'mualani-surfing')) this._removeStatusNow(c, 'mualani-surfing', reason || 'rule');
    return emitted;
  }

  /**
   * v0.36 第二阶段：希诺宁 exitNightsoul（xilonen/skill.go:36-87,160-169）的权威 E CD 补结算。
   *  - 计时到来源 exit@F+540：数据 entry skill 行 cd[+540] 已准确（@542），保留；
   *  - E 重按：选中退出型变体时 NS 在动作起手@62移除，源码 Skill 同步 exitNightsoul SetCD；这里在移除当帧
     *    补一次 420f，并把本次重按 rec 的数据 delay0 E CD 标 skip（否则引擎通用+1会到@63重复）；旧 entry CD取消；
   *  - 资源提前扣空（冲刺等 reduceNightsoulPoints）与换人：同样取消旧@542行并在此当帧补一次 420f。
   *  - C1+：入口固定 +540f 数据 CD 已在消费层过滤（真实 duration=783f、耗点更慢），故 expire 也由本规则结算；
   *    正常 C1+ 引擎通用NS资源模型在@777归零（source理论@776为既有1帧量化边界），本规则跟随引擎实际退出帧。
   * C0 expire 仍由 entry 行 F+540=@542 准确结算，本规则不重复；其它角色不进入。
   */
  _ruleXilonenOnNsExitForCd(c, reason) {
    if (!c || String(c.name || c.key || '') !== '希诺宁') return false;
    const rs = String(reason || '');
    const c1PlusExpire = rs === 'expire' && (Number(c.cons) | 0) >= 1;
    if (rs !== 'recast' && rs !== 'switch' && rs !== 'resource' && !c1PlusExpire) return false;
    this._dropPendingECdForChar(c, null);
    if (rs === 'recast') c.v036XilonenRecastAuthFrame = Number(this._frame);
    const pseudoRec = {
      charKey: c.key, actionId: 0, v: { cd: [] }, appliedCd: [], v036AuthECd: true,
    };
    this._onCooldown(pseudoRec, 0, [0, 0, 420]);
    return true;
  }

  /**
   * v0.37 / 希诺宁 C6（xilonen/cons.go:159-204 + skill.go:36-41）：
   * 当前台且 NS 中，攻击/重击/下落/冲刺触发；15s(900f) ICD；成功时获得 300f 免夜魂消耗窗口并
   * SetNightsoulExitTimer(Duration()+300)（仅延长一次既有到期，不新增 StatusAdd）。
   * 这里只建模数值/时间语义；治疗量与 C6 增伤不建模。
   */
  _ruleXilonenC6Proc(c, atFrame) {
    if (!c || String(c.name || c.key || '') !== '希诺宁' || (Number(c.cons) | 0) < 6) return false;
    if (!this._nsActiveKey(c)) return false;
    const T = Number.isFinite(Number(atFrame)) ? Number(atFrame) : Number(this._frame);
    if (T < (Number(c.xilonenC6IcdUntil) || -1)) return false;
    c.xilonenC6IcdUntil = T + 900;
    c.xilonenC6Until = T + 300;
    this._nsExtendActiveNs(c, 300);
    this._noteOnce(`xilonen-c6|${c.key}|${T}`, 'info',
      `${c.name} C6 触发（攻击/重击/下落/冲刺）：夜魂消耗暂停300帧，NS到期+300，15s ICD；下一轮最早@${T + 900}`);
    return true;
  }
  _xilonenC6FreeNow(c) {
    return !!c && String(c.name || c.key || '') === '希诺宁' && (Number(c.cons) | 0) >= 6
      && this._frame < (Number(c.xilonenC6Until) || -1);
  }

  /** NS 状态移除钩子（到期 / recast / switch / resource / 规则移除都走这里）。 */
  _ruleNsOnStatusRemoved(c, statusKey, reason) {
    if (!c || !tlCoreIsNightsoulKey(statusKey)) return;
    // 希诺宁 C6 免耗窗口随 exitNightsoul 的 DeleteStatus(c6key) 结束；15s ICD 仍保留。
    if (String(c.name || c.key || '') === '希诺宁') c.xilonenC6Until = -1;
    const rule = tlCoreNsValueRule(c);
    // v0.30 / 基尼奇：NS 结束（到期 / 换人 / 其它）→ cancelNightsoul 的 ClearPoints（skill.go:195-207）+ 作废旧 tick。
    // 仅对带 kinichPoints 的规则（基尼奇）生效；其它 timedOnly 角色无该字段 → 逐字不变。
    if (rule && rule.kinichPoints) {
      const kst = c.kinich;
      if (kst) { kst.pts = 0; kst.token = (kst.token | 0) + 1; }
    }
    if (!rule || rule.timedOnly) return;
    const st = c.nsState;
    if (st) {
      st.active = false;
      st.token = (st.token | 0) + 1;
      st.ringToken = (st.ringToken | 0) + 1;     // 规格 §2.6：让已排期的 ring tick 失效
      st.ringNext = 0;
      st.key = '';
    }
    // 源码：多数 exitNightsoul 会 ClearPoints；茜特菈莉/玛拉妮不调（保留余点，见规则表注释）。
    if (rule.clearOnExit && !this._nsActiveKey(c)) this._setSpecialRes(c, rule.res, 0, 'nightsoul', null, 3);
    // R-NS1：白燧随夜魂加持结束一起删除（citlali/skill.go:93-99 exitNightsoul → DeleteStatus(opalFireStateKey)）。
    const t = rule.thresholdStatus;
    if (t && t.key && this._statusActive(c, t.key)) this._removeStatusNow(c, t.key, 'resource');
    // v0.26 / 审计 P1-5：NS 结束（点数耗尽/计时到/其它 exitNightsoul 路径）→ 联动删除规则列出的状态。
    // 伊安珊 iansan/skill.go:93-99：`DeleteStatus(burstStatus)` + `DeleteStatus(a1Key)`；Q 回点任务随后因 burst 失效而停。
    // 用 NS 移除同帧、同一 reason（点数耗尽→resource；计时到→expire），保证轴/摘要同帧成对。
    if (Array.isArray(rule.onExitRemoveStatusKeys)) {
      for (const k of rule.onExitRemoveStatusKeys) {
        if (k && this._statusActive(c, k)) this._removeStatusNow(c, k, reason || 'resource');
      }
    }
    // v0.25 / Q102：switchForbidden 的 NS 结束 → 进入下落阶段（持续腾空保持到落地）并开 plunge-available 窗口。
    this._onPersistentNsEnd(c, statusKey, reason);
    // v0.36 / 问题4：玛拉妮退出清 surfing + 换人补权威 E CD（自然/重按 CD仍由真实数据行，不在此重复）。
    this._ruleMualaniOnNsExit(c, reason);
    // v0.36 第二阶段：希诺宁资源提前扣空/换人退出的权威 E CD；自然/重按由真实数据行，不在此重复。
    this._ruleXilonenOnNsExitForCd(c, reason);
  }

  /** 辅助状态（白燧 opal-fire-state 等）施加 → 若 NS 激活则恢复 tick（NS 先于白燧施加的常见顺序）。 */
  _ruleNsOnAuxStatusAdded(c, statusKey) {
    if (!c || !statusKey) return;
    const rule = tlCoreNsValueRule(c);
    if (!rule || rule.timedOnly || !Array.isArray(rule.tickStatusKeys)) return;
    if (rule.tickStatusKeys.indexOf(String(statusKey)) < 0) return;
    if (!this._nsActiveKey(c)) return;
    this._nsEnsureTicker(c, rule);
  }

  /**
   * v0.26 / Q109：夜魂规则驱动的反应获取（茜特菈莉 A1，citlali/asc.go:15-55）。
   * a1Hook 订阅 OnMelt/OnFrozen（**队伍任意角色**触发，非仅茜特菈莉本人）；handler 内先 `if !HasBlessing() return`，
   * 再判 480f ICD（citlali-a1-ns-icd）：ICD 就绪 → AddStatus(icd, 480) → +16 夜魂值（generateNightsoulPoints → 阈值判定）。
   * 故：仅当本角色 NS 加持中才计；ICD 只在 NS 激活且反应命中时写入（源码在 ICD 判定前已 return）；
   * 仅对在队且规则含 reactionGains 的角色生效，不改 Reaction 事件本身、不影响其他角色/反应。
   */
  _ruleNsOnReaction(payload) {
    if (!payload) return;
    const events = Array.isArray(payload.events) ? payload.events.map(String) : [];
    const event = String(payload.event || '');
    const type = String(payload.type || '');
    for (const c of this.chars) {
      const rule = tlCoreNsValueRule(c);
      const rg = rule && rule.reactionGains;
      if (!rg || !(Number(rg.amount) > 0)) continue;
      const want = Array.isArray(rg.events) ? rg.events.map(String) : [];
      const hit = want.some((e) => events.indexOf(e) >= 0 || (e && e === event) || (e && e.toLowerCase() === type.toLowerCase()));
      if (!hit) continue;
      if (!this._nsActiveKey(c)) continue;
      const icd = Math.max(0, Number(rg.icdFrames) || 0);
      if (icd > 0 && this._frame < (Number(c.nsReactionIcdUntil) | 0)) continue;
      if (icd > 0) c.nsReactionIcdUntil = this._frame + icd;
      const delta = this._nsGain(c, rule, Number(rg.amount) || 0, null);
      if (Math.abs(delta) > 1e-9) {
        const skipped = this.tlStats.rxMechSkipped;
        if (skipped) skipped.nightsoulGained = (skipped.nightsoulGained || 0) + delta;
      }
    }
  }

  /** 夜魂值 tick：扣点（Q 免消耗/命座倍率/战车额外消耗）→ 归零结束 NS → 排下一次。 */
  _onNsTick(charKey, token, data) {
    const c = this._charOf(charKey);
    if (!c) return;
    const rule = tlCoreNsValueRule(c);
    if (!rule || rule.timedOnly) return;
    const st = c.nsState;
    if (!st) return;
    const d = data || {};
    if (d.mode === 'gain') {
      // 伊安珊 Q 的 +40 帧 +15（burst.go:59-65）；只有 NS 仍激活时才计入（否则 template 的 GeneratePoints 会丢点）。
      // 不依赖逐点 ticker 是否已启动（Q 会同时刷新 NS 状态，ticker 可能刚被重建）。
      if (this._nsActiveKey(c)) {
        this._nsGain(c, rule, Number(d.amount) || 0, null);
        // v0.43-5 / P2 残余：玛拉妮 A1 callback 的同一 +20f task 内在 +20 点之后调用 c2puffer/c4puffer。
        if (d.mualaniA1) this._ruleMualaniOnA1Feedback(c, Number(d.mualaniA1) | 0);
      }
      return;
    }
    if (d.mode === 'gainAny') {
      // v0.26 / Q109：茜特菈莉 Q 的 generateNightsoulPoints（burst.go:71-73 +24@+115、:79-88 浮灵 +3）→
      // GeneratePoints 只做 +amount + clamp，**不要求 NS 激活**：Q 先放时点数保留，之后 E 的 Points()+24 会并入
      // （Points() 保留：exitNightsoul 不清点、enter 用当前+24）。不依赖逐点 ticker 的 token。
      this._nsGain(c, rule, Number(d.amount) || 0, null);
      return;
    }
    if (d.mode === 'ring') {
      // v0.23 / P1（规格 §2.3）：玛薇卡 ring 形态周期 -3/120 帧（skill.go:298-330）。
      // 独立 ringToken 校验（不与 6 帧主 tick 的 token 互踢）；离开 ring / NS 结束 / 重进 ring 都让旧排期失效。
      if (!rule.ringTick) return;
      if (st.mode !== 'ring' || (st.ringToken | 0) !== (Number(d.ringToken) | 0)) return;
      if (!this._nsActiveKey(c)) return;
      if (!this._nsFreeNow(c, rule, st)) this._nsConsume(c, rule, Number(rule.ringTick.cost) || 0, null);
      if (!this._nsActiveKey(c)) return;                  // 归零结束 NS（token 已失效）
      this._schedule(this._frame + (Number(rule.ringTick.frames) || 120), 'nsTick',
        { charKey: c.key, ringToken: st.ringToken, mode: 'ring' });
      return;
    }
    if (d.mode === 'consumeAll') {
      // v0.23 / P2 近似（规格 §2.3）：玛薇卡战车重击终结（CAF）清空剩余点并退出 NS（charge.go:443-449）。
      // 源码直接 ConsumePoints（不乘 nightsoulConsumptionMul）→ 不受 Q 免消耗窗口影响。
      if (!this._nsActiveKey(c)) return;
      this._nsSetValue(c, rule, 0, null);
      return;
    }
    if (d.mode === 'qRestore') {
      // v0.23 / P2（规格 §3.3）：伊安珊 Q 期每秒回点（burst.go:111-136）。确定性部分 = A1 的 1/s + 首拍额外 +3（合计 4）；
      // 移动项无几何模型（movePerSec 默认 0，D3）→ 只发 ResourceChange(gain)，不发 StatusAdd。
      // 不校验逐点 ticker 的 token（Q 期间 NS 可能刷新/重进、token 会变）；只校验 iansan-burst 是否仍激活。
      const q = rule.qRestore;
      if (!q) return;
      if (!this._statusActive(c, String(q.statusKey || ''))) return;
      const seq = Number(d.qSeq) || 0;
      let amount = Number(q.a1Points) || 0;
      if (seq === 0 && Number(q.a1FirstBonus) > 0) amount += Number(q.a1FirstBonus);
      amount += Number(q.movePerSec) || 0;
      if (amount > 0 && this._nsActiveKey(c)) this._nsGain(c, rule, amount, null);
      this._schedule(this._frame + (Number(q.frames) || 60), 'nsTick',
        { charKey: c.key, mode: 'qRestore', qSeq: seq + 1 });
      return;
    }
    if ((st.token | 0) !== (token | 0) || !st.active) return;
    const key = this._nsActiveKey(c);
    if (!key) { this._nsStopTicker(c); return; }
    if (Array.isArray(rule.tickStatusKeys)) {
      let any = false;
      for (const k of rule.tickStatusKeys) if (this._statusActive(c, k)) { any = true; break; }
      if (!any) { this._nsStopTicker(c); return; }  // 白燧结束 → 暂停扣点（等下次白燧施加再续）
    }
    let cost = Number(rule.tickCost) || 0;
    if (rule.tickCostMulByCons) {
      const mul = tlCoreConsPick(rule.tickCostMulByCons, c.cons);
      if (mul !== undefined && mul !== null) cost *= Number(mul);
    }
    // v0.30：免消耗统一走 `_nsFreeNow`（freeStatusKeys 或 freeOnCast 窗口 [freeFrom, freeUntil)；非法/缺省 freeFrom=0）。
    const free = this._nsFreeNow(c, rule, st) || this._xilonenC6FreeNow(c);
    if (free) {
      cost = 0;                                     // 玛薇卡 Q「死生之炉」420 帧消耗 ×0（连战车额外消耗一起免）
    } else if (rule.armament && st.mode === 'bike') {
      cost += Number(rule.bikeCostExtra) || 0;
      if (c.action && c.action.a === 'charge') cost += Number(rule.chargeCostExtra) || 0;
    }
    if (cost > 0) this._nsConsume(c, rule, cost, null);
    if (!st.active) return;                         // 归零被移除（_nsStopTicker 已自增 token）
    if (!this._nsActiveKey(c)) { this._nsStopTicker(c); return; }
    // v0.29：点数已为 0（A1 满点清 0 或消耗归零）而 NS 仍在（普攻/下落状态中延后退出，xilonen/skill.go:40-48）：
    // 本 tick 时若已不在普攻/下落动作 → exitNightsoul（删 NS + 清点走既有 _ruleNsOnStatusRemoved 路径）；
    // 若仍在普攻/下落 → 继续排下一 tick 再判。其它角色无 zeroExitDeferActions/归零已即时移除 → 不命中本段。
    if (rule.endOnZero !== false && this._nsActiveKey(c)) {
      const rvNow = this._nsResOf(c, rule);
      const epsNow = Number(rule.zeroEps);
      const zeroNow = !!rvNow && rvNow.v.value <= (isFinite(epsNow) ? epsNow : 0);
      if (zeroNow && !this._nsZeroExitDeferred(c, rule)) {
        const keyNow = (st.key || this._nsActiveKey(c));
        if (keyNow) { this._removeStatusNow(c, keyNow, 'resource'); return; }
      }
    }
    this._schedule(this._frame + (Number(rule.tickFrames) || 6), 'nsTick', { charKey: c.key, token: st.token });
  }

  /**
   * v0.26 / P1-3：玛拉妮 A1「逐浪心得」（mualani/asc.go:8-36）：夜魂加持中「鲨鲨撕咬」命中后 +20f，若仍在 NS →
   * GeneratePoints(20)（clamp 上限 60）；每次进入 NS（NS 状态新实例；a1Count 在 EnterBlessing 时清零）最多 2 次。
   * 只在命中时登记「+20f 后若 NS 仍激活则 +amount」——复用既有 nsTick mode:'gain'（仅 NS 激活时 _nsGain）。
   * 只对带 `rule.attackGains` 的角色生效（当前仅玛拉妮）；不改变任何动作时序与其它角色。
   */
  _ruleNsOnAttackHit(c, rec, hit) {
    if (!c || !hit) return;
    const rule = tlCoreNsValueRule(c);
    if (!rule || rule.timedOnly || !rule.attackGains) return;
    const ag = rule.attackGains;
    const key = this._nsActiveKey(c);
    if (!key) return;                                  // 源码只在 HasBlessing 时 Attack→sharkBite 才挂 a1cb
    const ab = String(hit.ability || '');
    const prefix = String(ag.abilityPrefix || '');
    if (!prefix || ab.indexOf(prefix) !== 0) return;
    const ent = c.statuses && typeof c.statuses.get === 'function' ? c.statuses.get(key) : null;
    const inst = ent ? (ent.startFrame | 0) : -1;
    const st = c.nsAttackGain || (c.nsAttackGain = { inst: -2, count: 0 });
    if (st.inst !== inst) { st.inst = inst; st.count = 0; }   // 新一次 NS 进入（EnterBlessing）→ a1Count=0
    if ((st.count | 0) >= (ag.maxCount | 0)) return;
    st.count = (st.count | 0) + 1;
    this._schedule(this._frame + (Number(ag.frames) | 0), 'nsTick', {
      charKey: c.key, mode: 'gain', amount: Number(ag.amount) || 0, src: 'attack-a1',
      // 仅玛拉妮：tags此task为该次A1回调（第1/2次），到点且NS仍active时在+20点之后执行C2/C4反馈。
      mualaniA1: this._v035GapIs(c, '玛拉妮', 'mualani') ? (Number(st.count) | 0) : 0,
    });
  }

  /**
   * v0.43-5 / P2 残余：玛拉妮 A1 callback 后半段（mualani/asc.go:27-32；cons.go:32-48,67-76）。
   * 调用时机=有效Sharky命中+20f的task内，且此时仍 HasBlessing；普通+20点已由调用者先结算。
   * C2：momentumStacks=min(+1,3)；仅第2次A1再排12个各+1点的无NS门控任务（延迟 i*10+10）。
   * C4：同一次回调 AddEnergy +8（不要求C2，只要求C4且A1；仍受外层HasBlessing门控）。
   * 不触碰C0/C1碰撞叠层：momentum只由源码的C2回馈与命中清零改变，绝不按时间凭空加。
   */
  _ruleMualaniOnA1Feedback(c, a1Count) {
    if (!c || !this._v035GapIs(c, '玛拉妮', 'mualani')) return;
    if (!this._nsActiveKey(c)) return;
    const cons = Number(c.cons) | 0;
    if (cons >= 2) {
      c.mualaniMomentum = Math.min(3, Math.max(0, (Number(c.mualaniMomentum) | 0) + 1));
      if ((a1Count | 0) === 2) {
        for (let i = 0; i < 12; i++) {
          this._schedule(this._frame + i * 10 + 10, 'nsTick', {
            charKey: c.key, mode: 'gainAny', amount: 1, src: 'mualani-c2-a1',
          });
        }
      }
    }
    if (cons >= 4) this._rxGainEnergy(c, 8, 'other');
  }

  /* ================= v0.29：希诺宁 A1「四境之约」（xilonen/asc.go:22-111） =================
   * 源码（a1cb，asc.go:51-71）：命中回调（AttackCB）里依次检查
   *   Ascension≥1（模型取 A6，不设门控）→ samplersConverted≥2 → Points()≥0.001 → a1IcdKey 未激活；
   *   → AddStatus(a1IcdKey, 0.1*60=6, true)；GeneratePoints(35)（内部 clamp 到 MaxPoints=90）；
   *   → Points()≥MaxPoints 时 a4MaxPoints（A4，840f ICD，仅记时间戳；+20% DEF 不建模）+ a1MaxPoints（清 0 + activeSampler 900f + C2 窗口[不建模]）。
   * 挂点（源码 a1cb 只在三处 QueueAttack）：NS 中「Blade Roller」普攻 attack.go:147（4 段）；NS 高下落 plunge.go:216-223。
   *   注：design doc 写的 low_plunge 挂 a1cb 有误 —— 源码 lowPlungeXY 无 a1cb，且 NS 中 LowPlungeAttack 直接报错不可用
   *   （plunge.go:120-124）；故 low_plunge 不触发 A1。
   * 清 0 的连带（skill.go:40-48、:74-87）：ConsumePoints 本身不 exit；下一次 6f reduce tick 若不在普攻/下落动作中才
   *   exitNightsoul（否则继续 NS；见 zeroExitDeferActions/_nsZeroExitDeferred + _onNsTick）。清 0 后 Points<0.001 → 不再给点（不自启）。
   * 未建模：采样器转化/减抗、C2/C6、A4 +20% DEF、samplersConverted<2 的 +30% 增伤；换人重激活只 WorldNote/计数。
   */
  _xilonenA1Stat() {
    if (!this.tlStats.xilonenA1) {
      this.tlStats.xilonenA1 = { hits: 0, gains: 0, maxClears: 0, a4IcdSkips: 0, swapReactivations: 0, belowMinHits: 0 };
    }
    return this.tlStats.xilonenA1;
  }

  _ruleXilonenA1OnHit(c, rec, hit) {
    if (!c || !rec || !hit) return;
    const rule = tlCoreNsValueRule(c);
    const a1 = rule && rule.a1;
    if (!a1) return;
    // 命中动作范围：NS 中 Blade Roller 普攻 / NS 高下落（geo）。普通普攻/普通下落不挂 a1cb。
    const ab = String(hit.ability || '');
    let inScope = false;
    if (rec.a === 'attack') inScope = ab.indexOf(String(a1.abilityPrefix || 'Blade Roller')) === 0;
    else if (rec.a === 'high_plunge') inScope = (Number(hit.element) | 0) === (Number(a1.plungeGeoElement) | 0);
    if (!inScope) return;
    const stat = this._xilonenA1Stat();
    stat.hits++;
    // 队伍门控：samplersConverted < 2 → A1 走 +30% 增伤分支（不建模），不给点。
    if ((Number(c.samplersConverted) | 0) < (Number(a1.minConverted) | 0)) { stat.belowMinHits++; return; }
    if (!this._nsActiveKey(c)) return;
    const rv = this._nsResOf(c, rule);
    if (!rv) return;
    // asc.go:58：清 0 后 Points()<0.001 → 直接 return（不自启）。
    if (rv.v.value < 0.001) return;
    const now = this._frame;
    // v0.30 / 6f 激活型 ICD（asc.go:61-65 AddStatus(a1IcdKey, 0.1*60=6)）：AddStatus 在命中帧 F 施加，ModExpiry = F+6
    // （character/mods.go:49-64）；modifier.FindCheckExpiry 只在 `Expiry < f` 时失效（modifier.go:125-134）→ 状态 F..F+6 均激活，
    // 下一跳 F+7 才可触发。icdUntil 为 exclusive 上界 = F + icdFrames(6) + 1 = F+7；`now < icdUntil` → F+6 被拒、F+7 放行。
    // （旧口径 now+6 会在 F+6 放行，早 1 帧；与 _ruleMavuikaOnAttackHit 同口径；其它 150/840/480 等 ICD 本轮不动。）
    if (now < (Number(c.xilonenA1IcdUntil) | 0)) return;
    c.xilonenA1IcdUntil = now + (Number(a1.icdFrames) | 0) + 1;
    this._nsGain(c, rule, Number(a1.gain) || 0, rec);          // +35，内部 clamp 到 max=90
    stat.gains++;
    // asc.go:67-70：Points() >= MaxPoints → a4MaxPoints + a1MaxPoints。
    if (rv.v.value >= rv.v.max - 1e-9) this._xilonenA1MaxPoints(c, rule, a1, rec, stat);
  }

  /** 希诺宁 A1 满点：清 0（不触发 endOnZero 即时退出，源码 ConsumePoints 不 exit）+ activeSampler 900f + A4 ICD 840f。 */
  _xilonenA1MaxPoints(c, rule, a1, rec, stat) {
    const rv = this._nsResOf(c, rule);
    if (!rv || !(rv.v.value > 1e-9)) return;
    const now = this._frame;
    // a4MaxPoints（asc.go:103-111）：AS≥4 且 xilonen-a4-icd 未激活 → 记 840f ICD + 发 OnNightsoulBurst（+20% DEF 属属性，不建模）；
    // ICD 激活期间满点不再触发（只记跳过计数）。
    {
      const st = stat || this._xilonenA1Stat();
      const a4icd = Number(a1.a4IcdFrames) | 0;
      if (a4icd > 0) {
        if (now < (Number(c.xilonenA1A4IcdUntil) | 0)) st.a4IcdSkips++;
        else c.xilonenA1A4IcdUntil = now + a4icd;
      }
    }
    // 清 0：直接写资源 + 发 ResourceChange（跳过 _nsAfterValueChange → 不立即 exitNightsoul；退出交给下一次 6f tick）。
    const before = rv.v.value;
    rv.v.value = 0;
    const delta = -before;
    if (rec && Array.isArray(rec.appliedRes)) rec.appliedRes.push({ resIdx: rv.v.i, name: rv.name, delta, kind: 0 });
    this._emitResourceChange(c, rv, 0, delta, 'nightsoul', rec);
    // activeSamplerKey 900f（asc.go:75）：仅内部时间戳 + 诊断（采样器减抗不建模；不新增 TL 状态键/状态数）。
    c.xilonenA1ActiveUntil = now + (Number(a1.activeSamplerFrames) | 0);
    const st = stat || this._xilonenA1Stat();
    st.maxClears++;
    this._noteOnce(`xilonen-a1-max|${c.key}|${now}`, 'info',
      `${c.name} 的四境之约点数达上限 → 清空点数并激活采样器 ${Number(a1.activeSamplerFrames) | 0} 帧（xilonen/asc.go:51-82；采样器减抗/A4 增防/C2 窗口不建模）`);
  }

  /** 希诺宁换人回到前台时 A1 采样器重激活（asc.go:27-33 OnCharacterSwap：activeSampler 激活 → 重激活采样器）：只诊断/计数。 */
  _ruleXilonenA1OnField(c) {
    if (!c) return;
    const rule = tlCoreNsValueRule(c);
    const a1 = rule && rule.a1;
    if (!a1) return;
    if ((Number(c.samplersConverted) | 0) < (Number(a1.minConverted) | 0)) return;
    if (this._frame >= (Number(c.xilonenA1ActiveUntil) | 0)) return;
    const st = this._xilonenA1Stat();
    st.swapReactivations++;
    this._noteOnce(`xilonen-a1-swap|${c.key}|${this._frame}`, 'info',
      `${c.name} 换人回场：四境之约采样器窗口仍激活 → 按源码重激活采样器（xilonen/asc.go:27-33；减抗数值不建模）`);
  }

  /* ---- v0.26 / P1-6 瓦雷莎：内部夜魂点数账本（冷下落进 NS 判定 / NS 中下落清点退出；仍 timedOnly，不建资源条） ---- */

  _varesaState(c) {
    if (!c) return null;
    if (!c.varesa) c.varesa = { pts: 0 };
    return c.varesa;
  }

  _onVaresaPts(charKey, d) {
    const c = this._charOf(charKey);
    if (!c) return;
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.varesaPoints;
    if (!cfg) return;
    const st = this._varesaState(c);
    if (d && d.set !== undefined && d.set !== null) {
      st.pts = Math.max(0, Math.min(cfg.enterAt, Number(d.set) || 0));
    } else {
      st.pts = Math.max(0, Math.min(cfg.enterAt, (Number(st.pts) || 0) + (Number(d && d.amount) || 0)));
    }
  }

  /**
   * 瓦雷莎动作起手落点（只动内部点数/标记，不改时序）：
   *  - E：+20 点 @+5（skill.go:89 GeneratePoints(20)）；
   *  - 非 apex Q（Flying Kick）：+40 点 @+3（burst.go:63-66 GeneratePoints(MaxPoints)，随后 generatePlungeNightsoul 再 +25 仍 clamp 40）；
   *    apex Q（Volcano Kablam，sc 含 apex-drive）不加点（burst.go:44-46 早退）；
   *  - NS 中下落（fiery）：+2 清空点数（plunge.go:185-187 ConsumePoints(Points())）、动作结束退出 NS（_ruleVaresaOnActionEnd）。
   */
  _ruleVaresaOnActionStart(c, rec) {
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.varesaPoints;
    if (!cfg || !rec) return;
    const f0 = rec.startFrame;
    if (rec.a === 'skill') {
      this._schedule(f0 + (cfg.skillGainDelay | 0), 'varesaPts', { charKey: c.key, amount: cfg.skillGain | 0 });
      return;
    }
    if (rec.a === 'burst') {
      const hasNsRow = !!(rec.v && Array.isArray(rec.v.ef)
        && rec.v.ef.some((ef) => Array.isArray(ef) && String(this._statusKeyOf(ef)) === String(cfg.nsKey)));
      if (hasNsRow) this._schedule(f0 + (cfg.burstGainDelay | 0), 'varesaPts', { charKey: c.key, amount: cfg.burstGain | 0 });
      return;
    }
    if (rec.a === 'high_plunge' || rec.a === 'low_plunge') {
      if (this._nsActiveKey(c)) {
        rec.varesaFiery = true;
        this._schedule(f0 + (cfg.fieryConsumeDelay | 0), 'varesaPts', { charKey: c.key, set: 0 });
      }
    }
  }

  /* ---- v0.30 / E 重按：基尼奇内部 NS 点数账本（仍 timedOnly；只挂自己的 kinichPts 事件，不动 _onNsTick / _nsFreeNow 通用逻辑） ---- */

  _kinichState(c) {
    if (!c) return null;
    if (!c.kinich) c.kinich = { pts: 0, token: 0 };
    return c.kinich;
  }

  /** 基尼奇 NS 点数是否满 20（放炮门槛；skill.go:52-58）。非基尼奇/无账本 → false（仅被 requiresFullNsPoints 行调用）。 */
  _kinichPointsFull(c) {
    if (!c) return false;
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.kinichPoints;
    if (!cfg) return false;
    const st = c.kinich;
    return !!(st && (Number(st.pts) || 0) >= (Number(cfg.max) || 20));
  }

  /**
   * 基尼奇点数账本事件（只改内部 c.kinich.pts，0..20 clamp）：
   *  - set：直接赋值（E 进入 @+9 清 0；放炮 @+36 ConsumePoints 清 0）；
   *  - tick：mode='tick'，校验 token（每次进入 E token+1；旧 tick 作废）且 NS 仍激活 → +amount 并续排 +30f；
   *  - 其它：默认 add（Loop Shot 起手 +3）。
   */
  _onKinichPts(charKey, d) {
    const c = this._charOf(charKey);
    if (!c) return;
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.kinichPoints;
    if (!cfg) return;
    const st = this._kinichState(c);
    const max = Number(cfg.max) || 20;
    const mode = String((d && d.mode) || '');
    if (mode === 'tick') {
      if ((st.token | 0) !== (Number(d && d.token) | 0)) return;
      if (!this._statusActive(c, cfg.nsKey)) return;
      st.pts = Math.max(0, Math.min(max, (Number(st.pts) || 0) + (Number(d && d.amount) || 0)));
      this._schedule(this._frame + (Number(cfg.tickEvery) || 30), 'kinichPts',
        { charKey: c.key, mode: 'tick', token: st.token, amount: 1 });
      return;
    }
    if (d && d.set !== undefined && d.set !== null) {
      st.pts = Math.max(0, Math.min(max, Number(d.set) || 0));
    } else {
      st.pts = Math.max(0, Math.min(max, (Number(st.pts) || 0) + (Number(d && d.amount) || 0)));
    }
  }

  /**
   * 基尼奇动作起手落点（只动内部点数，不改时序/CD/资源条）：
   *  - 放炮变体（al=135，非进入型）：+consumeDelay(36) 帧清 0（skill.go:142-160 ConsumePoints(Points())）；
   *  - 进入型 E（al=42/43）：token+1 作废旧 tick；@enterDelay（tap/+hold1=9、hold2=10）清 0（EnterTimedBlessing(0.)），
   *    @enterDelay+30 起 +1/30f（timePassGenerateNSPoints，skill.go:179-187）；
   *  - NS 中普攻（Loop Shot，TL_STANCE_ATTACK 选 al=53）：动作起手 +3（attack.go:129；skill.go:172-177）。
   * 未建模：盲点 +4 / A1 燃烧·烈绽放 +7（见规则注释）；仅自己角色（cfg 门控）生效。
   */
  _ruleKinichOnActionStart(c, rec) {
    if (!c || !rec) return;
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.kinichPoints;
    if (!cfg) return;
    const st = this._kinichState(c);
    const f0 = rec.startFrame;
    if (rec.a === 'skill') {
      const al = rec.v ? (rec.v.al | 0) : (rec.al | 0);
      if (al === (Number(cfg.cannonAl) | 0)) {
        this._schedule(f0 + (Number(cfg.consumeDelay) || 36), 'kinichPts', { charKey: c.key, set: 0 });
        return;
      }
      const enterDelay = (Number(cfg.enterDelay) || 9) + ((rec.holdTier | 0) >= 2 ? 1 : 0);
      st.token = (st.token | 0) + 1;
      this._schedule(f0 + enterDelay, 'kinichPts', { charKey: c.key, set: 0 });
      this._schedule(f0 + enterDelay + (Number(cfg.tickFirstDelay) || 30), 'kinichPts',
        { charKey: c.key, mode: 'tick', token: st.token, amount: 1 });
      return;
    }
    if (rec.a === 'attack' && this._statusActive(c, cfg.nsKey)) {
      // NS 内所有普攻均为 Loop Shot（普通 N1..N3 的 sc=[[],[ajaw]] 在 NS 下分数低于 al=53 的 [[NS]]）；
      // 源码在 skillAttack 起手同步 GeneratePoints(3)（attack.go:129），不是命中时 → 此处按起手计。
      this._onKinichPts(c.key, { amount: cfg.loopShotGain | 0 });
    }
  }

  /** 瓦雷莎 NS 中下落（fiery）动作结束：清点 + 退出夜魂加持（plunge.go OnRemoved→clearNightsoulCB）。 */
  _ruleVaresaOnActionEnd(c, rec, reason) {
    if (!c || !rec || !rec.varesaFiery) return;
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.varesaPoints;
    if (!cfg) return;
    const st = this._varesaState(c);
    st.pts = 0;
    st.freeSkill = false; // v0.28 / C5：退出 NS 清免费标记（clearNightsoul → freeSkill=false，varesa.go:92-95）
    if (this._statusActive(c, cfg.nsKey)) this._removeStatusNow(c, cfg.nsKey, 'resource');
  }

  /**
   * 瓦雷莎夜魂加持数据行的条件施加（`_onEffectAdd` 钩子；返回 'skip' 表示不施加/不刷新）：
   *  - 冷下落（NS 未激活）：+25 点；仅当点数到 40 → 施加 NS（数据 NS@命中行 + 规则 900）；否则跳过（gcsim varesa.go:84-95）；
   *  - NS 中下落：不刷新 900（由 fiery 变体清点 + 动作末退出接管；此处为兜底）；
   *  - NS 中 Q：不刷新计时（gcsim 只在 !HasBlessing 时 EnterTimedBlessing；数据 NS@3 行是探针在非 NS 的观测）。
   */
  _ruleVaresaOnEffectAdd(c, rec, statusKey) {
    const rule = tlCoreNsValueRule(c);
    const cfg = rule && rule.varesaPoints;
    if (!cfg) return null;
    if (String(statusKey) !== String(cfg.nsKey)) return null;
    const nsActive = !!this._nsActiveKey(c);
    if (rec.a === 'burst') {
      if (nsActive) return 'skip';
      this._varesaState(c).freeSkill = true; // v0.28 / C5：Q 的 generatePlungeNightsoul → 进 NS 置 freeSkill（varesa.go:84-90）
      return null;
    }
    if (rec.a === 'high_plunge' || rec.a === 'low_plunge') {
      if (rec.varesaFiery || nsActive) return 'skip';
      const st = this._varesaState(c);
      const before = Number(st.pts) || 0;
      const pts = Math.min(cfg.enterAt, before + (cfg.plungeGain | 0));
      st.pts = pts;
      if (pts < cfg.enterAt - 1e-6) {
        this._noteOnce(`varesa-cold-plunge|${c.key}`, 'info',
          `${c.name} 的冷下落获得 ${cfg.plungeGain} 点夜魂（${before} → ${pts}，未达 ${cfg.enterAt} 点）→ 不进入夜魂加持（gcsim varesa.go:84-95）`);
        return 'skip';
      }
      this._noteOnce(`varesa-cold-plunge-enter|${c.key}`, 'info',
        `${c.name} 的冷下落把夜魂点数推到 ${cfg.enterAt}（${before} → ${pts}）→ 进入夜魂加持 900 帧（gcsim varesa.go:84-95）`);
      this._varesaState(c).freeSkill = true; // v0.28 / C5：冷下落满点进 NS 同样置 freeSkill（varesa.go:84-90）
      return null;
    }
    return null;
  }

  /** 动作开始落点：玛薇卡战车形态（影响扣点速率）、冲刺/跳跃额外扣点、伊安珊 Q 回点。 */
  _ruleNsOnActionStart(c, rec, prevAction) {
    if (!c || !rec) return;
    const rule = tlCoreNsValueRule(c);
    if (!rule) return;
    // v0.28：动作相对排期一律以“动作锚点帧” rec.startFrame 起算（普通动作 = 当前帧；长按最大档 = 真实按下帧，
    // 到达 entry/阈值才结算 → 过去帧由 _schedule clamp 到结算帧，等价于 max(entry, 按下+offset)）。
    const A = (rec.startFrame !== undefined && rec.startFrame !== null) ? rec.startFrame : this._frame;
    // v0.26 / 审计 P1-1：基尼奇 Q 在 NS 中把当前到期时间延长 +102（kinich/burst.go:34-43：duration=Duration(); +1.7*60）；
    // 冷 Q（NS 未激活）不进入 NS；不新增/刷新 NS 实例。数据 Q 的 NS 行由 `_onEffectAdd` 拦截、不按普通 effectAdd 施加。
    // 新 expiry = F + remaining + 102 = 旧 expiry + 102（与 Q 在 NS 中的时机无关）。
    if (rule.nsExtendOnAction && rec.a === String(rule.nsExtendOnAction.action || '') && this._nsActiveKey(c)) {
      this._nsExtendActiveNs(c, Number(rule.nsExtendOnAction.frames) || 0);
    }
    if (rule.timedOnly) return;
    const st = c.nsState || (c.nsState = { token: 0, active: false, key: '', mode: '' });
    // v0.26 / Q109：茜特菈莉 C6 的 E 在动作入口先 ConsumePoints(当前点数)（citlali/skill.go:79-83），
    // 随后 +18 帧的 EnterTimedBlessing(Points()+24) 才 +24；与 NS 是否激活无关（Q 先攒的点数也会被清掉）。
    // 记入 rec.appliedRes → R-H4（首个命中/效果前被打断）按“动作未执行”回滚。
    if (rule.c6SkillConsumeAll && rec.a === 'skill' && (Number(c.cons) | 0) >= 6) {
      const rv0 = this._nsResOf(c, rule);
      if (rv0 && rv0.v.value > 1e-9) this._nsSetValue(c, rule, 0, rec);
    }
    // 玛薇卡战车/环形态（R-NS3 核对 gcsim 源码后确认的落点）：
    //   - Q 燔天之时：burst.go:47 `c.enterBike()` → bike；
    //   - E 长按 skillHold：skill.go:214 `c.enterBike()` → bike（所以“只有 Q 进 bike”的说法不成立）；
    //   - E 点按 skillPress：skill.go:242 `c.exitBike()` → ring；
    //   - E 重按（skillRecast）：ring→bike（skill.go:174）/ bike→ring（skill.go:183）→ 点按在 NS 中按“切换”处理；
    //   - skillBikeRefresh（已在 bike 时重按）不改变形态（skill.go:249 起）。
    const prevNsMode = st.mode;
    if (rule.armament) {
      if (rec.a === 'burst') {
        st.mode = 'bike';
      } else if (rec.a === 'skill') {
        const hold = rec.holdTier > 0 || /(?:^|[&;])hold=[12](?:[&;]|$)/.test(String(rec.p || ''));
        // v0.37：skillBikeRefresh 在 bike 已激活时只补点/重排CD，不改形态（包括 Q 免耗窗已结束的残差窗口）。
        // 数据原行仅在 burst+NS 可取；_v037LegacyPickVariant 为冷/过期后的 bike+NS 提供同源行并打此标记。
        const bikeRefresh = !!(rec.v && (rec.v.v037Derived === 'mavuika-bike-refresh'
          || ((rec.v.al | 0) === 39 && (rec.v.cq | 0) === 24)));
        if (bikeRefresh) { /* 保持 st.mode（应为 bike），不进入下方 recast/press 的 toggle */ }
        else if (hold) st.mode = 'bike';
        else if (this._nsActiveKey(c) && st.mode === 'bike') st.mode = 'ring';
        else if (this._nsActiveKey(c) && st.mode === 'ring') st.mode = 'bike';
        else st.mode = 'ring';
      }
    }
    // v0.30：玛薇卡 Q「死生之炉」免消耗窗口对齐源码（burst.go:18/25-30/51-53：Q 后 +105 帧施加 mavuika-burst 420 帧；
    // 数据 Q 变体 ef [126,105,420] 同）→ freeFrom = A + startDelayFrames(105)，freeUntil = freeFrom + frames(420)，
    // 即 [Q+105, Q+545)（左闭右开；A = 动作锚点 rec.startFrame）。startDelayFrames 缺省 0 → 旧规则/fixture 不变。
    // 例：Q@20 且 E@2 已进 NS → 21..119 的 tick 正常扣（Q 后 21/27/…/119 共 18 跳 ×0.9）、125..539 免、545 起恢复；
    //     冷 Q@74 → NS@161（10 点）→ 167/173 两跳扣 → 179..593 免（179 与 mavuika-burst@179 同帧）→ 599 起恢复。
    if (rule.freeOnCast && rec.a === rule.freeOnCast.action) {
      const delay = Math.max(0, Number(rule.freeOnCast.startDelayFrames) || 0);
      const from = A + delay;
      st.freeFrom = from;
      st.freeUntil = from + (Number(rule.freeOnCast.frames) || 0);
    }
    // v0.23 / P2（规格 §3.3）：伊安珊 Q 期每秒回点（确定性 A1 部分）——从 Q 起手 +60 起每 60 帧一次，
    // 直到 iansan-burst 结束（burst.go:111-136；不依赖此刻 NS 是否已激活：Q 常常是在 +40 帧才进入 NS）。
    if (rule.qRestore && rec.a === 'burst') {
      this._schedule(A + (Number(rule.qRestore.frames) || 60), 'nsTick',
        { charKey: c.key, mode: 'qRestore', qSeq: 0 });
    }
    // v0.26 / Q109：茜特菈莉 Q 的夜魂值获取（burst.go:71-73 +115 +24；:79-88 浮灵命中 +3）。
    // GeneratePoints 不要求 NS 激活（Points 保留到下次 E 的 EnterTimedBlessing(Points()+24)），
    // 故在“NS 是否激活”分支之前排期；阈值判定由 _nsGain 内部完成（NS 未激活时不会施加白燧）。
    if (Array.isArray(rule.burstGains) && rec.a === 'burst') {
      for (const g of rule.burstGains) {
        const at = Math.max(0, Number(g && g.frames) || 0);
        const amount = Number(g && g.amount) || 0;
        if (!(amount > 0)) continue;
        this._schedule(A + at, 'nsTick', {
          charKey: c.key, mode: 'gainAny', amount, src: String((g && g.src) || ''),
        });
      }
    }
    if (!this._nsActiveKey(c)) return;
    // v0.37 / 希诺宁 C6：攻击（含重击/下落）或冲刺起手触发；触发成功后同一动作的冲刺消耗也由免耗窗口覆盖。
    if (String(c.name || c.key || '') === '希诺宁' && (Number(c.cons) | 0) >= 6
      && ['attack', 'charge', 'high_plunge', 'low_plunge', 'dash'].indexOf(String(rec.a || '')) >= 0) {
      this._ruleXilonenC6Proc(c, A);
    }
    // v0.29：冲刺动画自然结束帧 = 锚点 + 动画长度（rec.startFrame + rec.al；冲刺无长按 shift）。
    // 供“冲刺后跳”按源码 CurrentState()==DashState 判定（伊安珊/希诺宁 jump.go:7-12）：gcsim 帧末先 AnimationHandler.Tick()
    // 再 Exec，冲刺到 start+al 即回 Idle；只有跳在结束帧**之前**起手（= 取消窗口取消冲刺）才仍在 DashState。
    if (rec.a === 'dash') c.lastDashEndFrame = A + (Number(rec.al) || 0);
    // 动作额外消耗（gcsim 在动作代码里直接 ConsumePoints；这里按“动作开始帧”落点，R-H4 可回滚 rec.appliedRes）。
    if (rec.a === 'dash' && Number(rule.dashCost) > 0) {
      if (!this._xilonenC6FreeNow(c)) this._nsConsume(c, rule, Number(rule.dashCost), rec);
    } else if (rec.a === 'jump' && (Number(rule.jumpCost) > 0 || Number(rule.jumpAfterDashCost) > 0)) {
      // v0.29 冲刺后跳：
      //  - 伊安珊/希诺宁：`jumpAfterDashByState` → 源码 CurrentState()==DashState（iansan/jump.go:7-12、xilonen/jump.go:7-12），
      //    只有 prevAction==='dash' 且跳在冲刺自然结束帧前起手才扣 jumpAfterDashCost；冲刺结束（含结束后的 jitter 期）再跳只扣
      //    普通 jumpCost（两者均为 0 → 不扣）。
      //  - 玛拉妮：源码 `LastAction.Type == ActionDash`（mualani/jump.go:22）→ 延续 prevAction 语义（结束后再跳仍 -14）。
      const afterDash = Number(rule.jumpAfterDashCost) > 0 && prevAction === 'dash'
        && (!rule.jumpAfterDashByState || this._frame < (Number(c.lastDashEndFrame) || 0));
      if (!this._xilonenC6FreeNow(c)) this._nsConsume(c, rule, afterDash ? Number(rule.jumpAfterDashCost) : Number(rule.jumpCost), rec);
    }
    // 伊安珊 Q：+40 帧 +15（仅在 Q 开始时 NS 已激活；若不在 NS，则由 +40 帧数据 effectAdd 的 NS 进入钩子给 15 点）。
    if (rule.qGain && rec.a === 'burst' && this._nsActiveKey(c)) {
      this._schedule(A + (Number(rule.qGain.frames) || 40), 'nsTick', {
        charKey: c.key, token: st.token, mode: 'gain', amount: Number(rule.qGain.amount) || 0,
      });
    }
    // v0.23 / P1（规格 §2.3）：玛薇卡 bike 冲刺 -10（dash.go:114；仅 bike + NS + 非 Q 免消耗窗口）。
    if (rule.armament && Number(rule.bikeDashCost) > 0 && rec.a === 'dash'
      && st.mode === 'bike' && !this._nsFreeNow(c, rule, st)) {
      this._nsConsume(c, rule, Number(rule.bikeDashCost), rec);
    }
    // v0.23 / P1（规格 §2.3）：ring 形态周期扣点起点（E 重按回到 ring / 站桩时；首次进入由 _ruleNsOnStatusAdded 起）。
    // 只在「本次动作把形态切到 ring」或「没有已排期的 ring tick」时重启；普通动作（N1/E 之外的）不重置周期。
    if (rule.ringTick && st.mode === 'ring' && this._nsActiveKey(c)
      && (st.mode !== prevNsMode || !((st.ringNext | 0) > this._frame))) {
      this._nsEnsureRingTicker(c, rule);
    }
    // v0.23 / P2 近似（规格 §2.3）：玛薇卡战车重击终结（CAF）清点 —— 剩余 NS 帧数（按每 6 帧总消耗折返）<= 45 时，
    // 在剩余帧数处一次性清空并退出 NS（charge.go:33/379/443-449；caFrames 无模型 → 用 45 这个保守下界）。
    // v0.29 / CAF 125：源码在 CAF 起手那一刻取 GetRemainingNightSoulDuration() 并在 `nightSoulDuration` 帧后清点
    // （charge.go:443-449 QueueCharTask(..., nightSoulDuration)）；CAF 起手 ≈ 重击成立帧（本方法被调用时的 this._frame，
    // = 按下锚点 P + 重击 entry；旧 entry 79 → 81，hold29 新 entry 15 → 17）。旧实现用锚点 A（=按下帧 P）排期，
    // 2+44=46 落在过去帧被 _schedule clamp 到成立帧 81 → 等于是“成立帧立刻清 0”（早 44 帧）。现改为 `this._frame + 剩余帧`：
    //   旧 entry 79：81 + 44 = 125；新 entry 15：17 + 44 = 61（= 实际 charge 起手帧 + 剩余帧，阈值无关）。
    if (rule.bikeCaFinalConsumeAll && rule.armament && rec.a === 'charge' && st.mode === 'bike'
      && this._nsActiveKey(c)) {
      const rv = this._nsResOf(c, rule);
      const perTick = (Number(rule.tickCost) || 0) + (Number(rule.bikeCostExtra) || 0) + (Number(rule.chargeCostExtra) || 0);
      if (rv && perTick > 0) {
        const remainFrames = Math.round((Number(rv.v.value) || 0) / perTick * 6);
        if (remainFrames <= 45) {
          this._schedule(this._frame + Math.max(1, remainFrames), 'nsTick',
            { charKey: c.key, mode: 'consumeAll' });
        }
      }
    }
  }

  /* ---- v0.22 / P3：桑多涅 decoding_power（解码功率） ---- */

  /** 取/建 decoding_power 资源（数据未就绪时 fallback；数据就绪后自动用 TL_RES 值）。 */
  _sandroneResOf(c) {
    if (!c) return null;
    const rule = tlCoreSandroneRule(c);
    if (!rule) return null;
    if (!c.res) c.res = {};
    let v = c.res[rule.res];
    if (!v) {
      const dict = tlCoreResDict();
      const names = (dict && Array.isArray(dict.names)) ? dict.names : [];
      const idx = names.indexOf(rule.res) >= 0 ? names.indexOf(rule.res) : (Number(rule.resIdx) | 0);
      v = { i: idx, value: tlCoreClamp(Number(rule.init) || 0, 0, rule.max), max: rule.max };
      c.res[rule.res] = v;
    }
    return { name: rule.res, v };
  }

  /** 桑多涅规则用：把资源设为 value（cause='rule'，实际变化为 0 不发事件）。 */
  _sandroneSet(c, value, kind, rec) {
    const rv = this._sandroneResOf(c);
    if (!rv) return 0;
    const delta = this._setSpecialRes(c, rv.name, value, 'rule', rec, kind);
    this._sandroneAfterValue(c);
    return delta;
  }

  /** 桑多涅规则用：资源 +amount / -amount（cause='rule'）。 */
  _sandroneGain(c, amount, rec) {
    const rv = this._sandroneResOf(c);
    if (!rv) return 0;
    const delta = this._setSpecialRes(c, rv.name, rv.v.value + Math.abs(Number(amount) || 0), 'rule', rec, 1);
    this._sandroneAfterValue(c);
    return delta;
  }

  _sandroneConsume(c, amount, rec) {
    const rv = this._sandroneResOf(c);
    if (!rv) return 0;
    const delta = this._setSpecialRes(c, rv.name, rv.v.value - Math.abs(Number(amount) || 0), 'rule', rec, 0);
    this._sandroneAfterValue(c);
    return delta;
  }

  /** Power Overdrive 当前真值（>=100 进入、<50 退出；19 帧进入延迟见 _sandroneAfterValue）。 */
  sandroneOverdrive(key) {
    const c = this._charOf(key);
    return !!(c && c.sandrone && c.sandrone.mode === 'overdrive');
  }

  /**
   * 截图帧口径的 Power Overdrive 查询（v0.27；BGI“红温”判定用）：**纯历史查询**，只读已登记的过载区间，
   * 不预测未来、不回写过去。过载区间在真正进入/退出时登记（fromMs/toMs = 事件发生的毫秒）。
   *  - atMs 缺省/非法 → 当前真值；
   *  - atMs 晚于当前世界时刻 → 按当前时刻 clamp（不预测未来）；
   *  - 区间判定：fromMs <= atMs < toMs（toMs=null = 持续到当前）。
   * 调度器在每拍截图帧（world.advanceTo(tt) 之后）读取：此时历史只登记到 ≤ 当前时刻，
   * 因此结果与“截图那一毫秒的世界状态”一致（同 R-O1；不会读入更晚的进入/退出事件）。
   * @param {string} key 角色 key
   * @param {number} [atMs] 截图时刻（毫秒）
   */
  sandroneOverdriveAt(key, atMs) {
    const c = this._charOf(key);
    if (!c || !c.sandrone) return false;
    const st = c.sandrone;
    const raw = (atMs === undefined || atMs === null || !isFinite(Number(atMs))) ? null : Number(atMs);
    if (raw === null) return st.mode === 'overdrive';
    const at = Math.min(raw, this._ms);
    const hist = Array.isArray(st.odHistory) ? st.odHistory : [];
    if (!hist.length) return st.mode === 'overdrive' && at >= this._ms;
    for (const iv of hist) {
      if (!iv || !(Number(iv.fromMs) <= at)) continue;
      if (iv.toMs === null || iv.toMs === undefined || at < Number(iv.toMs)) return true;
    }
    return false;
  }

  /** 过载区间只读副本（测试/诊断）：[{fromMs, toMs|null}, …] */
  sandroneOverdriveHistory(key) {
    const c = this._charOf(key);
    const h = (c && c.sandrone && Array.isArray(c.sandrone.odHistory)) ? c.sandrone.odHistory : [];
    return h.map((iv) => ({ fromMs: iv.fromMs, toMs: iv.toMs }));
  }

  /** 记录 Overdrive 进入（区间开始；已在未闭合区间内不重复登记）。 */
  _sandroneOdOpen(c) {
    const st = c && c.sandrone;
    if (!st) return;
    if (!Array.isArray(st.odHistory)) st.odHistory = [];
    const last = st.odHistory[st.odHistory.length - 1];
    if (last && last.toMs === null) return;
    st.odHistory.push({ fromMs: this._ms, toMs: null });
  }

  /** 记录 Overdrive 退出（闭合当前区间）。 */
  _sandroneOdClose(c) {
    const st = c && c.sandrone;
    if (!st || !Array.isArray(st.odHistory)) return;
    const last = st.odHistory[st.odHistory.length - 1];
    if (last && last.toMs === null) last.toMs = this._ms;
  }

  /** CA 光束门槛（默认 3 束）：C0 21.2 / C1 60.6（charge.go:91-94；decodeNeededForBeams[3]=788）。 */
  sandroneBeamThreshold(cons, beams) {
    return tlCoreSandroneBeamThresholdFor(beams === undefined || beams === null ? 3 : beams, cons);
  }

  /** 任意束数门槛：decodeNeededForBeams[beams]/c1Div（C0：1 束 87.2 / 2 束 54.2 / 3 束 21.2；C1：6 束 11.1）。 */
  sandroneBeamThresholdFor(beams, cons) {
    return tlCoreSandroneBeamThresholdFor(beams, cons);
  }

  /** CA 默认光束数：C0=3；C1+=6（cons.go:37 caMaxBeams=6）。 */
  sandroneMaxBeams(cons) {
    return (Number(cons) | 0) >= 1 ? TL_SANDRONE_RULE.maxBeamsC1 : TL_SANDRONE_RULE.maxBeams;
  }

  /** 桑多涅当前是否处于“CA 解码模式”（世界级 tick 在动作结束后仍可能继续到最后一束）。 */
  _sandroneBusy(c) {
    const a = c && c.action;
    if (a && (a.a === 'skill' || a.a === 'charge')) return true;
    const st = c && c.sandrone;
    return !!(st && st.caActive);                    // gcsim 的 CA 是无限动画：动作自然结束后解码/超载 tick 仍在跑
  }

  /** 非解码模式衰减 tick 的启动/维持（heatReduceTicker：-2.5/30f，后台 ×3）。 */
  _sandroneEnsureDecay(c) {
    const st = c && c.sandrone;
    const rule = c && tlCoreSandroneRule(c);
    const rv = c && this._sandroneResOf(c);
    if (!st || !rule || !rv) return;
    if (!(rv.v.value > 0) || this._sandroneBusy(c) || st.decayOn) return;
    st.decayOn = true;
    st.decayToken = (st.decayToken | 0) + 1;
    this._schedule(this._frame + (Number(rule.idleDecayFrames) || 30), 'sandroneTick', {
      charKey: c.key, token: st.decayToken, mode: 'decay',
    });
  }

  _sandroneStopDecay(c) {
    const st = c && c.sandrone;
    if (!st) return;
    st.decayOn = false;
    st.decayToken = (st.decayToken | 0) + 1;
  }

  /** CA 退出收尾排期：gcsim exitCA() 在 +1 帧执行内层（stateDecoding→stateIdle / stateOverdriveCharge→stateOverdriveIdle，
   *  caSrc=-1），随后 +30 帧首跳 heatReduceTicker（charge.go:136-152）。 */
  _sandroneScheduleCaExit(c) {
    const st = c && c.sandrone;
    if (!st) return;
    const token = (st.caExitToken | 0) + 1;
    st.caExitToken = token;
    this._schedule(this._frame + 1, 'sandroneTick', { charKey: c.key, token, mode: 'caExit' });
  }

  /** 桑多涅 CA 松键收尾（v0.27）：BGI KeyUp（或提前结束）→ CA 立即退出解码（等效 exitCA：+1 帧内层 + 30 帧首跳衰减），
   *  动作自然结束改到松键帧 +1。数据 hm 里晚于松键的命中按 D18 作废。 */
  _sandroneOnCaRelease(c) {
    const st = c && c.sandrone;
    if (!st || !(st.caActive || st.mode === 'decoding')) return;
    if (st.mode === 'decoding') st.mode = 'idle';
    st.caActive = false;
    st.caToken = (st.caToken | 0) + 1;
    st.caExitToken = (st.caExitToken | 0) + 1;   // 作废已排的 caExit，由本次收尾重排
    const rec = (c.action && c.action.a === 'charge') ? c.action : null;
    if (rec) this._sandroneExtendActionEnd(c, rec, (this._frame - rec.startFrame) + 1);
    this._sandroneScheduleCaExit(c);
  }

  /**
   * 把 CA 动作的自然结束帧推到 gcsim exitCA 收尾帧（rec.startFrame + relFrames；不小于数据 al）。
   * 依据：gcsim CA 的 AnimationLength = MaxInt，实际时长由光束数 / 进入 Overdrive 决定（charge.go:130）；
   * 数据变体的 al=72 只是“最小结束帧”（to_charge 口径），若按 72 结束，数据 hm 里 +103/+163/+223 的
   * Sweeping Fire / Condensed Beam 命中会因 D18（launchFrame > endFrame 作废）全部丢失。
   * 延长后按 gcsim 真实收尾时刻结束：3 束 CA → 末束 +223 后 exitCA 内层 +224；提前进入 Overdrive 时由
   * overdriveEnter 改成 F+1（其后未发射的 hm 仍按 D18 作废，等价于 gcsim 不再出招）。
   */
  _sandroneExtendActionEnd(c, rec, relFrames) {
    if (!rec || !Array.isArray(rec.events)) return;
    const al = Number(rec.al) || 0;
    const rel = Math.max(al, Math.round(Number(relFrames) || 0));
    const frame = rec.startFrame + rel;
    for (const ev of rec.events) {
      if (!ev || ev.kind !== 'actionEnd' || ev.done || ev.dead) continue;
      if (ev.frame === frame) break;
      ev.frame = frame;
      ev.tMs = tlCoreMsOf(frame);
      this._resortSched();
      break;
    }
  }

  /** 桑多涅数值变化后的统一状态机维护（进入/退出 Overdrive、停止 0 值衰减、空闲时启动衰减）。 */
  _sandroneAfterValue(c) {
    const rule = c && tlCoreSandroneRule(c);
    const rv = c && this._sandroneResOf(c);
    const st = c && c.sandrone;
    if (!rule || !rv || !st) return;
    const v = rv.v.value;
    // 退出：decode < 50（charge.go:395-397 reduceDecode → stateIdle；天赋：低于 50 退出功率过载）
    if (st.mode === 'overdrive' && v < rule.overdriveExitBelow) {
      st.mode = 'idle';
      this._sandroneOdClose(c);
    }
    // 进入：>=100 后 19 帧才真正切到 Overdrive（charge.go:358-385 addDecode → reachedMaxDecode 延迟 19f）
    if (v >= rule.overdriveAt && st.mode !== 'overdrive') {
      if (!st.odPending) {
        st.odPending = true;
        st.odToken = (st.odToken | 0) + 1;
        this._schedule(this._frame + (Number(rule.overdriveDelayFrames) || 19), 'sandroneTick', {
          charKey: c.key, token: st.odToken, mode: 'overdriveEnter',
        });
      }
    } else if (v < rule.overdriveAt && st.odPending) {
      // 19f 窗口内掉回 100 以下 → reachedMaxDecode 执行时 decode<max 会 abort（charge.go:363-366）；作废本次待进入
      st.odPending = false;
      st.odToken = (st.odToken | 0) + 1;
    }
    if (!(v > 0)) {
      st.mode = 'idle';
      this._sandroneOdClose(c);
      this._sandroneStopDecay(c);
      return;
    }
    if (!this._sandroneBusy(c)) this._sandroneEnsureDecay(c);
  }

  /** 桑多涅动作开始落点：E 修复消耗（-70，然后 +6/+12/+18 帧各 -10）/ CA 进入 Decoding 或 Overdrive。 */
  _ruleSandroneOnActionStart(c, rec) {
    if (!c || !rec) return;
    const rule = tlCoreSandroneRule(c);
    const rv = this._sandroneResOf(c);
    if (!rule || !rv) return;
    // v0.28：CA/skill 的相对排期以动作锚点帧 rec.startFrame 起算（直起重击最大档锚点=真实按下帧；
    // 到阈值帧才结算 → 过去帧被 _schedule clamp 到阈值帧 = max(阈值, 按下+offset)）。
    const A = (rec.startFrame !== undefined && rec.startFrame !== null) ? rec.startFrame : this._frame;
    const st = c.sandrone || (c.sandrone = { mode: 'idle', token: 0, decayOn: false, decayToken: 0 });
    if (rec.a === 'skill') {
      // skill.go:60-69：施放立即 reduceDecode(700)=70；之后每 6 帧 reduceDecode(100)=10，共 3 次（仅 SkillState 时结算）。
      this._sandroneStopDecay(c);
      st.caActive = false;
      st.caToken = (st.caToken | 0) + 1;
      this._sandroneConsume(c, rule.skillCost, rec);
      st.skillToken = (st.skillToken | 0) + 1;
      const token = st.skillToken;
      for (let i = 1; i <= (Number(rule.skillTickCount) | 0); i++) {
        this._schedule(A + i * (Number(rule.skillTickFrames) || 6), 'sandroneTick', {
          charKey: c.key, token, mode: 'skill',
        });
      }
      return;
    }
    if (rec.a !== 'charge') return;
    this._sandroneStopDecay(c);
    st.caActive = false;
    st.beamsLeft = 0;
    st.caToBeams = true;
    if (st.mode === 'overdrive') {
      // 已在 Power Overdrive：charge.go:105-112 → stateOverdriveCharge，不进入 Decoding（无 heat/beam、CA 不延长）。
      // 近似：不模拟 overdriveTicker 的慢速 Power Overdrive 攻击（数据 hm 只有 Decoding 观测）；CA 收尾由动作帧表决定，
      // 动作结束（自然/取消）后 _ruleSandroneOnActionEnd 恢复 idle 衰减（gcsim exitCA → +30f 首跳）。
      return;
    }
    // Decoding 模式：stateDecoding；beam 数 = C0 3 / C1 6；首次 heat = 起手 +43（windup 25 + chargeFirstTick 18），
    // 首束 = 起手 +103（windup 25 + 18 + 60），之后每 60 帧一束（数据观测 hitmarks：43/103/163/223）。
    st.caActive = true;
    st.caToken = (st.caToken | 0) + 1;
    const token = st.caToken;
    st.mode = 'decoding';
    st.beamsLeft = (Number(rule.maxBeams) | 0) || 3;
    if ((Number(c.cons) | 0) >= 1) st.beamsLeft = (Number(rule.maxBeamsC1) | 0) || 6;
    // CA 延长：末束（beamFirstOffset + (束数-1)*60）后 exitCA 内层 +1 帧为自然结束（数据 hm 的后段命中才会发射）。
    this._sandroneExtendActionEnd(c, rec,
      (Number(rule.beamFirstOffsetFrames) || 103)
      + Math.max(0, (st.beamsLeft | 0) - 1) * (Number(rule.beamFrames) || 60) + 1);
    this._schedule(A + (Number(rule.firstTickOffsetFrames) || 43), 'sandroneTick', {
      charKey: c.key, token, mode: 'caHeat',
    });
    this._schedule(A + (Number(rule.beamFirstOffsetFrames) || 103), 'sandroneTick', {
      charKey: c.key, token, mode: 'beam',
    });
  }

  /** 桑多涅 tick 结算（caHeat / beam / overdriveEnter / caExit / skill / decay）。 */
  _onSandroneTick(charKey, token, data) {
    const c = this._charOf(charKey);
    if (!c) return;
    const rule = tlCoreSandroneRule(c);
    const rv = this._sandroneResOf(c);
    if (!rule || !rv) return;
    const st = c.sandrone;
    if (!st) return;
    const d = data || {};
    const div = (Number(c.cons) | 0) >= 1 ? rule.c1GainDiv : 1;
    if (d.mode === 'skill') {
      if ((st.skillToken | 0) !== (token | 0)) return;
      if (c.action && c.action.a === 'skill') this._sandroneConsume(c, rule.skillTickCost, null);
      return;
    }
    if (d.mode === 'caHeat') {
      if ((st.caToken | 0) !== (token | 0) || !st.caActive || st.mode !== 'decoding') return;
      this._sandroneGain(c, rule.caHeatGain / div, null);
      if ((st.caToken | 0) !== (token | 0) || !st.caActive || st.mode !== 'decoding') return;
      this._schedule(this._frame + (Number(rule.caHeatFrames) || 12), 'sandroneTick', {
        charKey: c.key, token, mode: 'caHeat',
      });
      return;
    }
    if (d.mode === 'beam') {
      if ((st.caToken | 0) !== (token | 0) || !st.caActive || st.mode !== 'decoding') return;
      this._sandroneGain(c, rule.beamGain / div, null);
      st.beamsLeft = Math.max(0, (st.beamsLeft | 0) - 1);
      if (!st.beamsLeft) {
        // 最后一束后 exitCA（charge.go:279-283）；此帧不立刻清 caActive：同帧稍后的 gainHeatTicker 仍会 +3.2
        // （观测：第 3 束 @223 同帧 +3.2 → 100），caExit 内层在 +1 帧收尾并启动 +30f 衰减（观测：+224 exit / +254 首跳）。
        this._sandroneScheduleCaExit(c);
        return;
      }
      this._schedule(this._frame + (Number(rule.beamFrames) || 60), 'sandroneTick', {
        charKey: c.key, token, mode: 'beam',
      });
      return;
    }
    if (d.mode === 'overdriveEnter') {
      // reachedMaxDecode（charge.go:363-385）：达到 100 后 19 帧执行；执行时 decode<max 则 abort
      if ((st.odToken | 0) !== (token | 0)) return;
      st.odPending = false;
      if (!(rv.v.value >= rule.overdriveAt)) return;
      if (st.mode === 'overdrive') return;
      const wasDecoding = st.mode === 'decoding' || st.caActive;
      st.mode = 'overdrive';
      this._sandroneOdOpen(c);
      this._noteOnce(`sandrone-overdrive|${c.key}`, 'info',
        `${c.name} 的解码功率达到 ${rv.v.value}（上限 ${rule.max}）→ 19 帧延迟后进入 Power Overdrive`
        + `（不能进入 Decoding；<${rule.overdriveExitBelow} 退出）`);
      if (wasDecoding) {
        // stateDecoding → stateOverdriveCharge；默认 caToBeams=true → exitCA()（CA 结束；内层 +1 帧 + 30f 衰减）。
        st.caActive = false;
        st.caToken = (st.caToken | 0) + 1;
        // CA 提前收尾：动作自然结束改到 exitCA 内层 F+1（其后未发射的 hm 按 D18 作废 = gcsim 不再出招）。
        const rec = (c.action && c.action.a === 'charge') ? c.action : null;
        if (rec) this._sandroneExtendActionEnd(c, rec, (this._frame - rec.startFrame) + 1);
        this._sandroneScheduleCaExit(c);
      } else {
        // 在 idle 达到 100：stateIdle → stateOverdriveIdle（CA 已结束，无需 exitCA）
        this._sandroneAfterValue(c);
      }
      return;
    }
    if (d.mode === 'caExit') {
      // exitCA 内层（+1 帧）：stateDecoding→stateIdle / stateOverdriveCharge→stateOverdriveIdle；caSrc=-1；排 +30f 衰减
      if ((st.caExitToken | 0) !== (token | 0)) return;
      st.caActive = false;
      st.caToken = (st.caToken | 0) + 1;
      if (st.mode === 'decoding') st.mode = 'idle';
      this._sandroneAfterValue(c);
      return;
    }
    if (d.mode === 'decay') {
      if ((st.decayToken | 0) !== (token | 0)) return;
      st.decayOn = false;
      if (this._sandroneBusy(c)) return;            // CA/E 期间不衰减（heatReduceTicker 的 state 分支）
      if (!(rv.v.value > 0)) { st.mode = 'idle'; return; }
      const offField = c !== this.chars[this._foregroundSlot];
      const amt = (Number(rule.idleDecay) || 0) * (offField ? (Number(rule.offFieldMul) || 1) : 1);
      this._sandroneConsume(c, amt, null);
      // _sandroneAfterValue 在值仍 >0 且空闲时会重新排下一次衰减（decayOn 已被置 false）。
      return;
    }
  }

  /** 桑多涅动作结束落点：E 的 6 帧扣点序列作废（只有 SkillState 才扣）；CA 取消时停止解码 tick。 */
  _ruleSandroneOnActionEnd(c, rec, reason) {
    if (!c || !rec) return;
    if (!tlCoreSandroneRule(c)) return;
    const st = c.sandrone;
    if (!st) return;
    if (rec.a === 'skill') {
      st.skillToken = (st.skillToken | 0) + 1;
      this._sandroneEnsureDecay(c);
    } else if (rec.a === 'charge') {
      // gcsim 的 CA 是“无限动画 + 光束结束/进入 Overdrive 才 exitCA”；自然结束时保留世界级光束/热 tick，
      // 非自然结束（取消/换人/打断/死亡）则立即结束解码模式（近似；gcsim 无取消路径）。
      if (reason !== 'natural') {
        st.caActive = false;
        st.caToken = (st.caToken | 0) + 1;
        st.caExitToken = (st.caExitToken | 0) + 1;   // 作废已排的 caExit（立即退出，不再等 +1 帧）
        if (st.mode === 'decoding') st.mode = 'idle';
      }
      this._sandroneAfterValue(c);
    }
  }

  /* ---- P3 Wave2 / 兹白 radiance（时隙浮光）源码规则（常量见 TL_SPECIAL_RESOURCE_RULES['兹白']） ---- */

  /** 状态是否仍在生效（按 endFrame 判定，避免“移除事件尚未执行”的边界帧误判）。 */
  _statusActive(c, key) {
    if (!c || !key) return false;
    const st = c.statuses.get(key);
    if (!st) return false;
    if (st.endFrame !== null && st.endFrame <= this._frame) return false;
    return true;
  }

  /** 兹白 C6：所有 radiance 获取 ×1.5（cons.go:198-203）；其它角色/其它资源恒 ×1。 */
  _zibaiGainMul(c, rule) {
    return (c && c.cons >= 6 && rule) ? rule.c6GainMul : 1;
  }

  /** 兹白模式内特殊 E 次数上限：C0=4、C1+=5（cons.go:56-61 c1MaxSkillsPerSkill）。 */
  _zibaiStrideLimit(c, rule) {
    return (c && c.cons >= 1) ? rule.maxStrideUsesC1 : rule.maxStrideUsesBase;
  }

  /**
   * 该意图是否是“兹白模式内特殊 E（灵驹飞踏）”：模式状态激活时的 E。
   * gcsim 的模式内 ActionReady 覆写（zibai.go:73-82）只看 radiance、**绕过普通 E 的 CD 检查**，
   * 所以按键层（_press / _canReleaseBuffer）也要对特殊 E 跳过 E CD 门槛（普通 E 仍按 CD 拒绝）。
   */
  _zibaiStrideIntent(c, intent) {
    if (!c || !intent || intent.action !== 'skill') return false;
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'zibai') return false;
    return this._statusActive(c, rule.modeStatusKey);
  }

  /**
   * E 重按 CD 豁免行匹配（v0.26 / P1-6）：角色命中 + 触发状态全部激活 + 选中变体 al 在白名单内。
   * 数据表 `TL_E_RECAST_CD_BYPASS` 优先，缺省用 core 兜底表（见文件上方常量注释）。
   * 冷 E / hold E 选中的进入型变体 al 不在白名单 → 返回 null（仍按 CD 拒绝）。`_pickVariant` 只读。
   */
  _eRecastCdBypassRow(c, v) {
    if (!c || !v || v.a !== 'skill') return null;
    const names = [String(c.key || ''), String(c.name || '')];
    for (const row of tlCoreERecastRows()) {
      if (!row || typeof row !== 'object') continue;
      const chars = Array.isArray(row.chars) ? row.chars : (row.char ? [row.char] : []);
      if (chars.length && !chars.some((x) => names.indexOf(String(x)) >= 0)) continue;
      const need = Array.isArray(row.statuses) ? row.statuses : (row.status ? [row.status] : []);
      if (!need.length || !need.every((k) => this._statusActive(c, k))) continue;
      if (Array.isArray(row.variants) && row.variants.length
        && !row.variants.some((al) => Number(al) === Number(v.al))) continue;
      return row;
    }
    return null;
  }

  /**
   * v0.27 / P1：E 重按 CD 豁免的“有效意图”（`_press` / `_canReleaseBuffer` 同口径；`_eRecastCdBypass` 是它的布尔包装）。
   * 判定：角色 + 触发状态全激活 + `_pickVariant` 真选中的变体 al 在该行白名单内 + 特别 CD（奥黛塔 900f）/次数上限
   * （迪卢克/闲云 maxCasts:3，entry + 2 次重按）未到。
   * 重按分支不看 hold（源码 Skill() 先判状态再读 hold；如蓝砚 leap-back 激活时任何 hold E 都走 reathermoonRings）：
   * 原意图（可能 p='hold=1'）选中进入型变体时，退回 tap 档（p='', holdTier=0）再匹配一次；命中则返回归一化意图，
   * 由调用方用它起手/放行，确保 `_pickVariant` 真正选中重按变体（而不是 hold=1 进入型）。
   * 冷 E / 触发状态未激活 → null（仍按 CD 拒绝）。
   */
  _eRecastIntent(c, intent) {
    if (!c || !intent || intent.action !== 'skill') return null;
    // 先按角色/触发状态粗筛（不命中的角色不调用 _pickVariant，避免任何额外 WorldNote/开销）
    const names = [String(c.key || ''), String(c.name || '')];
    let anyRow = false;
    for (const row of tlCoreERecastRows()) {
      if (!row || typeof row !== 'object') continue;
      const chars = Array.isArray(row.chars) ? row.chars : (row.char ? [row.char] : []);
      if (chars.length && !chars.some((x) => names.indexOf(String(x)) >= 0)) continue;
      const need = Array.isArray(row.statuses) ? row.statuses : (row.status ? [row.status] : []);
      if (need.length && need.every((k) => this._statusActive(c, k))) { anyRow = true; break; }
    }
    if (!anyRow) return null;
    const tryIntent = (it) => {
      const v = this._pickVariant(c, it);
      if (!v) return null;
      const row = this._eRecastCdBypassRow(c, v);
      if (!row) return null;
      // v0.30 / 基尼奇：requiresFullNsPoints 行（放炮）要求 NS 点数满 20（skill.go:52-58）；不足 → 拒绝（按源码 error）。
      if (row.requiresFullNsPoints && !this._kinichPointsFull(c)) return null;
      // v0.28 / C5：freeFirst 行（瓦雷莎 NS 首个 E）只有 freeSkill 仍在时才允许无视 E CD/充能
      if (row.freeFirst) {
        const vst = c.varesa;
        if (!(vst && vst.freeSkill)) return null;
      }
      // v0.29：特殊 E 自身 CD（specialCdFrames：赛诺 180f / 奥黛塔 900f / 菲林斯 360f）或重放自身 CD
      // （recastCdFrames + recastCdStatus：菲谢尔 92f，只作门控、不登记 special 屏显）未就绪 → 拒绝。
      const spCd = (Number(row.specialCdFrames) | 0) || (Number(row.recastCdFrames) | 0);
      if ((spCd > 0 || row.recastCdStatus) && this._frame < this._eRecastReadyAt(c, row)) return null;
      // v0.27 / P1：重按次数上限（迪卢克/闲云 maxCasts:3：entry 已重置计数，这里只放行前 2 次重按）
      const maxCasts = Number(row.maxCasts) | 0;
      if (maxCasts > 0 && (((c.eRecastCastCount | 0) + 1) > (maxCasts - 1))) return null;
      return it;
    };
    const direct = tryIntent(intent);
    if (direct) return direct;
    // 重按不看 hold：原意图是 hold 档时退回 tap 档再匹配一次
    if (String(intent.p || '') !== '' || (intent.holdTier | 0) > 0) {
      const hit = tryIntent(Object.assign({}, intent, { p: '', holdTier: 0 }));
      if (hit) return hit;
    }
    return null;
  }

  /** E 重按 CD 豁免判定（布尔；v0.26 / P1-6 接口保持；v0.27 起由 `_eRecastIntent` 派生） */
  _eRecastCdBypass(c, intent) {
    return !!this._eRecastIntent(c, intent);
  }

  /** v0.27 / P1：带 maxCasts 的 E 重按行（迪卢克/闲云；用于起手时维护 c.eRecastCastCount）。 */
  _eRecastMaxCastsRow(c) {
    if (!c) return null;
    const names = [String(c.key || ''), String(c.name || '')];
    for (const row of tlCoreERecastRows()) {
      if (!row || typeof row !== 'object' || !(Number(row.maxCasts) > 0)) continue;
      const chars = Array.isArray(row.chars) ? row.chars : (row.char ? [row.char] : []);
      if (chars.length && !chars.some((x) => names.indexOf(String(x)) >= 0)) continue;
      return row;
    }
    return null;
  }

  /**
   * v0.29 / 菲谢尔：普通 E 屏显起始的额外延迟（行字段 normalScreenDelay）。
   * gcsim skill.go:74-80：普通 E 的 CD 延迟 18f 被并入 duration（SetCD(25*60+18) 在动作起手调用）——
   * 真实 CD 数字要到 +18 才出现，而那一刻图标已被 recast 态取代（fischl.go:89-99），
   * BGI OCR 在 Oz 在场读不到任何 CD 数字（combat_avatar.json 菲谢尔条目：必须手动设置冷却为 25 秒）。
   * 屏显起点后移、就绪帧不变；其它角色/行无该字段 → 0（行为不变）。
   */
  _eNormalScreenDelay(c) {
    if (!c) return 0;
    const names = [String(c.key || ''), String(c.name || '')];
    for (const row of tlCoreERecastRows()) {
      if (!row || typeof row !== 'object' || !(Number(row.normalScreenDelay) > 0)) continue;
      const chars = Array.isArray(row.chars) ? row.chars : (row.char ? [row.char] : []);
      if (chars.length && !chars.some((x) => names.indexOf(String(x)) >= 0)) continue;
      return Number(row.normalScreenDelay) | 0;
    }
    return 0;
  }

  /**
   * v0.29 / 菲谢尔：重放就绪帧 = max(行 CD 就绪帧, recast-cd 状态到期帧)。
   * 数据 ef 在普通 E（@18,92f）与重放（@0,92f）都施加 `fischl-skill-recast-cd`（= gcsim skillRecastCDKey）：
   *  · 普通 E 后：状态 add = 起手+18、endFrame = 起手+110 → 就绪帧 110（引擎状态区间 [add, endFrame) 口径）；
   *  · 重放后：状态 add = 起手+1、endFrame = 起手+93 → 就绪帧 93（gcsim AddStatus@R 92f 的 ActionReady 首次通过帧同为 R+93）。
   * 行字段 recastCdStatus 只给带 recast-cd 状态的角色（菲谢尔）；其它行只用 eRecastSpecialReadyFrame。
   */
  _eRecastReadyAt(c, row) {
    let r = Number(c && c.eRecastSpecialReadyFrame) | 0;
    const sk = (row && row.recastCdStatus) ? String(row.recastCdStatus) : '';
    if (sk && c) {
      const st = c.statuses.get(sk);
      if (st && st.endFrame !== null && st.endFrame !== undefined) r = Math.max(r, Number(st.endFrame));
    }
    return r;
  }

  /**
   * v0.29 / 赛诺（BATCH2_PATCH §5：C3=数据行 + specialCdDelay，C4=本规则；**C3/C4 是 core 改动编号，不是命座**；
   * 时序按 C0 基线，C1Rev 延长 / C2 / C4 伤害 / C6 等命座时序未建模；伤害/能量类不在本规则范围）。
   * 源码：
   *   - cyno/cyno.go:96-110 ActionReady：burst 内看 ActionSpecialSkill 充能、否则看 ActionSkill；
   *   - cyno/skill.go:17-21/181-188 triggerSkillCD：Skill 450f（仅“还有充能”才 SetCD）、Special 180f，
   *     延迟 17f（非爆发 E）/ 26f（爆发 E）；两者同帧登记；
   *   - cyno/skill.go:162-166：burst 内 E 且 burstExtension<2 → ExtendStatus(burstKey, 240)、burstExtension++；
   *   - cyno/stellar.go:24-46：非爆发 E 触发 revelation：cyno-q 379f、burstExtension=2（不可延长）；
   *   - cyno/burst.go:28/33：Q 起手 burstExtension=0、cyno-q 712f（刷新）。
   * 数据：al=43（冷 E）ef 自带 cyno-q@0 379f；al=34（burst E）cd=[0,26,450] 由数据排期，但按源码“无充能不 SetCD”
   * → 起手+26 时 E CD 仍 >0 则置 rec.cynoSkipSkillCd 让 _onCooldown 跳过（否则 E CD 会被无脑推后）。
   * 屏显：cyno-q 激活 → _eSpecialEStateOf 报 recast 态；special 屏显区间 = [起手+delay, +delay+180]：
   *   · 冷 E：规则登记 [起手+17, +197]（revelation 期间图标为特殊 E；cyno-q 于起手+1 施加）；
   *   · burst E：_setEcDPending 用 specialCdDelay=26 登记 [起手+26, +206]。
   */
  _ruleCynoOnActionStart(c, rec) {
    if (!c || !rec) return;
    const names = [String(c.key || ''), String(c.name || '')];
    if (names.indexOf('cyno') < 0 && names.indexOf('赛诺') < 0) return;
    const qKey = 'cyno-q';
    if (rec.a === 'burst') { c.cynoBurstExt = 0; return; }             // burst.go:28
    if (rec.a !== 'skill') return;
    const inBurst = this._statusActive(c, qKey);
    const dly = inBurst ? 26 : 17;                                     // skill.go:20-21
    const ready = rec.startFrame + dly + 180;
    c.eRecastSpecialReadyFrame = Math.max(c.eRecastSpecialReadyFrame | 0, ready);
    if (!inBurst) {
      c.cynoBurstExt = 2;                                              // stellar.go:45：revelation 不可延长
      // 冷 E：cyno-q 于起手+1 施加（数据 ef@0），special E 图标从此亮起；special CD 于起手+17 起、+197 就绪。
      this._registerEcDScreen(c, rec.actionId, rec.startFrame + 17, rec.startFrame + 17 + 180, { special: true });
      return;
    }
    // burst 内：triggerSkillCD 只在 Skill 仍有充能时 SetCD(Skill,450)（skill.go:182-184；单充能下充能>0 ⇔ 起手+26 时 E CD 已到期）
    if ((Number(c.cd && c.cd.E) || 0) > rec.startFrame + 26) rec.cynoSkipSkillCd = true;
    const ext = c.cynoBurstExt | 0;
    if (ext < 2) {                                                     // skill.go:162-166：最多 2 次
      c.cynoBurstExt = ext + 1;
      const ent = c.statuses.get(qKey);
      if (ent && ent.endFrame !== null && ent.endFrame !== undefined && ent.endFrame > this._frame) {
        ent.endFrame += 240;
        ent.durationFrames = (Number(ent.durationFrames) || 0) + 240;
        const token = ++this._statusToken;
        ent.token = token;
        this._schedule(ent.endFrame, 'effectRemove', { charKey: c.key, statusKey: qKey, token });
      }
    }
  }

  /**
   * v0.29 / 菲谢尔：Oz 重放（al=37）起手 → recast +2f 重置 Oz tick 计时（fischl/skill.go:109-124）。
   * 只在行带 tickReanchor 时生效（其它角色/状态零影响）；实际重锚在 +delayFrames 的世界级事件里做。
   */
  _ruleFischlRecastOnActionStart(c, rec, eRecastRow) {
    if (!c || !rec || rec.a !== 'skill' || !eRecastRow || !eRecastRow.tickReanchor) return;
    const ta = eRecastRow.tickReanchor;
    const st = Array.isArray(eRecastRow.statuses) ? eRecastRow.statuses : [];
    const statusKey = String(st[0] || '');
    if (!statusKey || !this._statusActive(c, statusKey)) return;
    const delay = Math.max(0, Number(ta.delayFrames) | 0);
    const ent = c.statuses.get(statusKey);
    this._schedule(Math.max(this._frame + 1, rec.startFrame + delay), 'recastTickReset', {
      charKey: c.key, statusKey, action: String(rec.a || ''), baseFrame: rec.startFrame,
      token: ent ? (Number(ent.token) | 0) : 0, ta,
    });
  }

  /**
   * v0.29 / 菲谢尔 recast tick 重锚（fischl/skill.go:119-124 ozTickSrc 重置）：
   *   +2f 重置 ozTickSrc = R+2，Tasks.Add(ozTick, 60) → 新 tick 基 = R+2+60+59k；
   *   ozTick 命中 = tick 基 + 10f（ozTravel）→ 相对 R 的命中偏移 = 72 + 59k；
   *   仅当 tick 基 <= oz-active 结束帧才跳（gcsim StatusIsActive 含到期帧；与数据 tickNote 同口径：末跳可落在到期帧后 10f 飞行）；
   *   epoch +1：旧基（epoch 0）待发 tick 由 _rxTickGateAllowed 作废，旧末跳宽限也按 epoch 比对；
   *   oz-active 实例/结束帧不变（recast 不刷新 oz-active）；结束后不再排。
   */
  _onRecastTickReset(data) {
    const d = data || {};
    const c = this._charOf(d.charKey);
    if (!c) return;
    const statusKey = String(d.statusKey || '');
    const entry = c.statuses.get(statusKey);
    const tok = Number(d.token) | 0;
    if (!entry || !this._statusActive(c, statusKey)) {
      // gcsim skill.go:111-117：重放 +2f 的 ozTickSrc 重置**无条件**执行（不看 oz 是否还在）→ 旧基 tick 即使还在
      // 飞行/待发也失配作废；新基 tick 在触发时见 StatusIsActive=false 不跳 → 这里不排新 tick，只作废旧基。
      // 状态已到期时没有实例可 bump epoch：改 _rxExpiredTicks 里同 token 的末跳宽限记录 epoch（旧事件 epoch=0 被拒）。
      if (entry) entry.rxTickEpoch = ((Number(entry.rxTickEpoch) | 0) + 1);
      const ex = (tok > 0 && this._rxExpiredTicks) ? this._rxExpiredTicks.get(tok) : null;
      if (ex) ex.tickEpoch = (Number(ex.tickEpoch) | 0) + 1;
      return;
    }
    const ta = d.ta || {};
    const idx = this._rxElemAppIndex();
    if (!idx) return;
    const list = idx.byStatus.get(statusKey) || [];
    const action = String(d.action || '');
    let target = null;
    let fallback = null;
    for (const it of list) {
      const app = it && it.entry;
      if (!app || !this._rxHasTickList(app)) continue;
      const h = String(app.tickActionHint || '');
      if (action && h === action) { target = it; break; }
      if (!fallback && !h) fallback = it;
    }
    if (!target) target = fallback;
    if (!target) return;
    const app = target.entry;
    const R = Number.isFinite(Number(d.baseFrame)) ? Math.round(Number(d.baseFrame)) : this._frame;
    const delay = Math.max(0, Number(ta.delayFrames) | 0);
    const firstTick = Math.max(0, Number(ta.firstTickFrames) | 0);
    const travel = Math.max(0, Number(ta.travelFrames) | 0);
    const period = Math.max(1, Number(ta.periodFrames) | 0);
    const endF = (entry.endFrame === null || entry.endFrame === undefined) ? Infinity : Number(entry.endFrame);
    const offs = [];
    for (let k = 0; k < 128; k++) {
      const base = R + delay + firstTick + period * k;
      if (base > endF) break;
      offs.push(delay + firstTick + travel + period * k);
    }
    // 即使新基无 tick（R+62 > 到期帧；如重放 @580..637），也必须 bump epoch 作废旧基待发/末跳 tick。
    entry.rxTickEpoch = ((Number(entry.rxTickEpoch) | 0) + 1);
    if (!offs.length) return;
    this._rxScheduleTickList(c, statusKey, entry.token, Number(target.idx) | 0, app, entry, R, offs);
  }

  /** 立即移除一个状态（源码规则驱动的 DeleteStatus：兹白模式内特殊 E 次数达上限，skill.go:171-173）。 */
  /* ================= v0.39 / 爱可菲 E 长按即兴模式（core 专用运行时状态） ================= */

  /** 以真实输入（按下/松开帧）启动一次爱可菲 E；oV039* 选项只对本次 E 生效。 */
  _v039StartEscoffierE(c, hold, opts) {
    const oo = opts || {};
    const S = hold.actionFloor;
    const P = hold.originFrame;
    const R = (hold.releaseFrame === undefined) ? null : hold.releaseFrame;
    const input = this._inputInfo(hold.key, P, R);
    const o = {
      anchorFrame: S, originFrame: P, entry: 0, emitFrame: S,
      v039Escoffier: true,
      v039Delay: Math.max(0, Math.round(Number(oo.delayFrames) || 0)),
      v039Impromptu: !!oo.impromptu,
    };
    if (R !== null) o.releaseFrame = R;
    const ok = this._startAction(c, { action: 'skill', p: '', holdTier: 0, ni: 0 }, input, o);
    // 提交帧 = S+31：_startAction 已补跑 S+1 的 ColdStorage effectAdd（pastEvents），此刻切换为即兴。
    if (ok && o.v039Impromptu) this._v039EnterImpromptuNow(c);
    return ok;
  }

  /** 移除即兴状态（只在爱可菲新 E 被接受起手时调用；幂等）。 */
  _v039RemoveImpromptu(c, reason) {
    if (!c || !c.statuses || !c.statuses.has(TL_V039_ESCOFFIER.modeKey)) return false;
    return this._removeStatusNow(c, TL_V039_ESCOFFIER.modeKey, reason || 'escoffier-recast');
  }

  /**
   * S+31 进入即兴：先移除本轮/当前的低温冷藏（被替换），再以 durationFrames=0（infinite）加即兴状态。
   * 不排 effectRemove、不挂 rec.events、不排任何元素附着/tick/资源/伤害；唯一移除入口是下一次 E 起手。
   */
  _v039EnterImpromptuNow(c) {
    if (!c || !tlV039IsEscoffier(c)) return false;
    this._removeStatusNow(c, TL_V039_ESCOFFIER.coldKey, 'escoffier-impromptu');
    const key = TL_V039_ESCOFFIER.modeKey;
    if (c.statuses.has(key)) this._removeStatusNow(c, key, 'escoffier-recast');
    const token = ++this._statusToken;
    const entry = {
      key, kind: 'status', op: 'added', src: 'passive', offAxis: false,
      startFrame: this._frame, endFrame: null, durationFrames: 0, infinite: true, token, stacks: 1,
    };
    c.statuses.set(key, entry);
    this._syncRecogHist(c);
    this.rec.emit('StatusAdd', this._ms, {
      char: c.key, key, kind: 'status', frame: this._frame, tMs: this._ms,
      durationFrames: 0, infinite: true, operation: 'added', offAxis: false, late: false, world: true,
    });
    return true;
  }

  _removeStatusNow(c, statusKey, reason) {
    if (!c || !statusKey) return false;
    const cur = c.statuses.get(statusKey);
    if (!cur) return false;
    c.statuses.delete(statusKey);
    this.rec.emit('StatusRemove', this._ms, {
      char: c.key, key: statusKey, frame: this._frame, tMs: this._ms, reason: reason || 'rule',
    });
    this._syncRecogHist(c);                   // v0.27 / P2：状态移除 → 识别可用性历史
    // v0.22 / P3：夜魂加持提前移除（recast/switch/resource/rule）→ 停止夜魂值 tick 并按源码清点。
    this._ruleNsOnStatusRemoved(c, statusKey, reason || 'rule');
    this._ruleLaumaOnDeerStatusRemoved(c, statusKey);
    // v0.36 / 问题4：丝柯克换人/交换规则删除七相时同样走权威退出（自然 expiry 走 _onEffectRemove；两路由会话去重）。
    this._ruleSkirkOnSevenPhaseEnd(c, statusKey);
    return true;
  }

  /**
   * W2 / E2·E3：按源码规则字段批量移除角色当前激活的状态（removeOnSwitch / removeOnSkillRecast）。
   * @param {object} c 角色
   * @param {string} field 规则字段名（'removeOnSwitch' | 'removeOnSkillRecast'）
   * @param {string} reason StatusRemove.reason（'switch' | 'recast'）
   */
  _ruleStatusRemoveByHook(c, field, reason) {
    if (!c || !field || !c.statuses || !c.statuses.size) return 0;
    // Array.from：_removeStatusNow 会修改 statuses，不能边遍历边删
    let n = 0;
    for (const key of Array.from(c.statuses.keys())) {
      const r = tlCoreStatusRule(c.key, c.name, key);
      if (!r || !r[field]) continue;
      if (!this._statusActive(c, key)) continue;
      if (this._removeStatusNow(c, key, reason)) n++;
    }
    return n;
  }

  /**
   * v0.25 / 规格 §8：按「动作族 → 目标状态」白名单移除状态（数据 TL_STATUS_END_ACTION；来源 effect_conditions.end_conditions
   * 中 reason='end_with_status' 的人工白名单，只收「动作起手即语义」的条目）。
   * 行 = { c:'编辑器角色名', target:'TL 状态键', acts:['jump'…], src:'file:line', unless?:['TL 状态键'…] }：
   *  · 只在目标状态此刻仍激活时移除（reason='action'）；被拒绝/未起手的输入不会调用本方法；
   *  · `unless` 任一状态激活 → 按源码守卫不移除（如迪希雅 jump.go:11-28：jumpKickWindow 激活时跳跃变踢击、
   *    burst-kick 激活时跳跃被拒，都不删 dehya-burst）；
   *  · 数据缺失（fixture / 旧数据）时安全空转。调用点：_startAction 起手后（removeOnSkillRecast 之后）。
   * @returns {number} 本次移除的状态个数
   */
  _ruleStatusEndOnAction(c, action) {
    if (!c || !action || !c.statuses || !c.statuses.size) return 0;
    const table = (typeof TL_STATUS_END_ACTION !== 'undefined' && Array.isArray(TL_STATUS_END_ACTION)) ? TL_STATUS_END_ACTION : null;
    if (!table || !table.length) return 0;
    let n = 0;
    for (const row of table) {
      if (!row || !row.target || !Array.isArray(row.acts)) continue;
      // 行按编辑器角色名（c）归属；兼容 c.key 直接是编辑器名的调用方
      if (String(row.c) !== String(c.name) && String(row.c) !== String(c.key)) continue;
      if (row.acts.indexOf(String(action)) < 0) continue;
      if (Array.isArray(row.unless) && row.unless.some((k) => this._statusActive(c, k))) continue;
      if (this._statusActive(c, row.target) && this._removeStatusNow(c, row.target, 'action')) n++;
    }
    return n;
  }

  /**
   * v0.29：按「角色 + 动作 + 选中变体 al（+ni）」移除互斥状态（杜林黑白重按互删；durin/skill.go:91-94 / :127-130）。
   * core 兜底表 TL_ACTION_VARIANT_STATUS_REMOVE_FALLBACK（数据未来若产出 TL_ACTION_VARIANT_STATUS_REMOVE 则优先）。
   * 调用点：_startAction 起手后、_ruleStatusEndOnAction 之后（先删窗口/对方状态，再 effectAdd 施加自身状态；reason='action'）。
   */
  _ruleActionVariantStatusRemove(c, rec, action) {
    if (!c || !rec || !action || !c.statuses || !c.statuses.size) return 0;
    const v = rec.v || null;
    if (!v) return 0;
    const al = Number(v.al) | 0;
    const ni = Number(rec.ni) | 0;
    let n = 0;
    for (const row of tlCoreActionVariantStatusRemoveRows()) {
      if (!row || !row.action || !Array.isArray(row.statuses)) continue;
      if (String(row.c) !== String(c.name) && String(row.c) !== String(c.key)) continue;
      if (String(row.action) !== String(action)) continue;
      if (Array.isArray(row.variants) && row.variants.map(Number).indexOf(al) < 0) continue;
      if (row.ni !== undefined && row.ni !== null && (Number(row.ni) | 0) !== ni) continue;
      for (const k of row.statuses) {
        if (k && this._statusActive(c, k) && this._removeStatusNow(c, k, 'action')) n++;
      }
    }
    return n;
  }

  /** W2 / E4：资源结算后归零 → 移除 endOnResourceZero 匹配该资源名的激活状态（当前只有玛薇卡夜魂值）。 */
  _ruleStatusOnResourceZero(c, resName) {
    if (!c || !resName || !c.statuses || !c.statuses.size) return 0;
    let n = 0;
    for (const key of Array.from(c.statuses.keys())) {
      const r = tlCoreStatusRule(c.key, c.name, key);
      if (!r || !r.endOnResourceZero) continue;
      if (String(r.endOnResourceZero) !== String(resName)) continue;
      if (this._removeStatusNow(c, key, 'resource')) n++;
    }
    return n;
  }

  /**
   * 兹白进入模式（effectAdd zibai-skill 且此前没有生效中的同一状态 = 新进入，不是刷新）：
   *  - C1：立即 +100（cons.go:67 addRadiance(100)；受 max 100 限制；C6 时 ×1.5 后 clamp 仍是 100）；
   *  - 重置模式实例 token 与本次模式内特殊 E 次数；
   *  - 立即 +1（skill.go:99-103：ticker 首拍与状态同帧，间隔 18f 的近似由数据 ef start 决定）并排下一次 6 帧后的 tick；
   *  - 写一条诊断：月结晶反应型 +35/4s 未建模（无元素反应子系统）→ 资源只会少不会多。
   * 刷新（数据里特殊 E 变体可能重复带 zibai-skill 效果）不重置 token/次数，也不重复给 C1。
   */
  _ruleZibaiOnModeEnter(c) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'zibai') return;
    const mode = c.zibaiMode || (c.zibaiMode = { token: 0, used: 0, suppressUntil: -1 });
    if (c.cons >= 1) {
    this._gainSpecialRes(c, rule.radianceRes, rule.c1ModeEnterGain * this._zibaiGainMul(c, rule), 'rule', null);
    }
    // v0.23 / Q92：元素反应子系统接入后，月结晶反应型获取由 TL_RX_MECH 规则表通用路径结算（兹白 skill 规则：
    // OnLunarCrystallize + 需 zibai-skill + 240 帧 ICD + radiance_gain）。数据缺失（_rxReady()=false）时
    // 保持旧诊断“未建模 → 资源只会少不会多”，行为与旧版一致。
    if (!this._rxReady()) {
    this._noteOnce(`zibai-lcr-unmodeled|${c.key}`, 'info',
      `${c.name} 的时隙浮光获取：月结晶反应型 +${rule.lcrGainUnmodeled}/${rule.lcrIcdFramesUnmodeled / 60}s 未建模` +
      `（本模拟无元素反应子系统 → 资源只会少不会多；C0 上限 ${rule.radianceMax}）`, { noTime: true });
  } else {
    this._noteOnce(`zibai-lcr-modeled|${c.key}`, 'info',
      `${c.name} 的时隙浮光获取：月结晶反应型由元素反应规则表（TL_RX_MECH：OnLunarCrystallize + zibai-skill 状态）`
      + `在反应事件命中时结算（C0 上限 ${rule.radianceMax}）`, { noTime: true });
  }
    mode.token = (mode.token | 0) + 1;
    mode.used = 0;
    mode.suppressUntil = -1;
    this._gainSpecialRes(c, rule.radianceRes, rule.tickGain * this._zibaiGainMul(c, rule), 'rule', null);
    this._schedule(this._frame + rule.tickFrames, 'specialResTick', { charKey: c.key, token: mode.token });
  }

  /**
   * effectAdd 钩子：兹白模式状态 zibai-skill 被施加。
   * - 已有生效中的同状态 = 刷新（数据里特殊 E 变体也可能重复带 zibai-skill 效果）→ 不重置实例/次数；
   * - 新进入模式 → _ruleZibaiOnModeEnter；
   * - 例外：模式内特殊 E 达到次数上限时源码 DeleteStatus(skillKey)（skill.go:171-173），但数据变体可能在同一动作
   *   +1 帧又带一条 zibai-skill 效果 → 按源码语义视为“已结束”，立即移除并抑制这次重入（suppressUntil）。
   */
  _ruleZibaiOnModeEffectAdded(c, statusKey, existed) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'zibai') return;
    if (String(statusKey || '') !== rule.modeStatusKey) return;   // 只处理模式主状态（zibai-a1 等其它效果不算进入模式）
    const prev = existed || null;
    const prevActive = !!prev && !(prev.endFrame !== null && prev.endFrame <= this._frame);
    if (prevActive) return;                                     // 刷新：保持当前模式实例
    if (this._frame <= (c.zibaiMode.suppressUntil | 0)) {
      this._removeStatusNow(c, rule.modeStatusKey, 'rule');
      return;
    }
    this._ruleZibaiOnModeEnter(c);
  }

  /** 兹白模式内普攻命中 → radiance +5，30 帧 ICD（skill.go:215-226；只对 rec.a==='attack' 的命中）。 */
  _ruleZibaiOnAttackHit(c, rec) {
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'zibai') return;
    if (!rec || rec.a !== 'attack') return;
    if (!this._statusActive(c, rule.modeStatusKey)) return;
    if (this._frame < (c.zibaiNaIcdUntil | 0)) return;
    c.zibaiNaIcdUntil = this._frame + (rule.naIcdFrames | 0);
    this._gainSpecialRes(c, rule.radianceRes, rule.naGain * this._zibaiGainMul(c, rule), 'rule', rec);
  }

  /**
   * 模式 ticker（skill.go:200-213）：token 仍是当前模式实例 + 模式状态仍激活 → +1（C6 ×1.5）并排下一次 +6 帧。
   * 模式被移除 / 刷新出新实例后旧 ticker 的 token 对不上 → 自动停止（不需要额外作废事件）。
   */
  _onSpecialResTick(charKey, token) {
    const c = this._charOf(charKey);
    if (!c) return;
    const rule = tlCoreSpecialResourceRule(c);
    if (!rule || rule.kind !== 'zibai') return;
    const mode = c.zibaiMode;
    if (!mode || (mode.token | 0) !== (token | 0)) return;
    if (!this._statusActive(c, rule.modeStatusKey)) return;
    this._gainSpecialRes(c, rule.radianceRes, rule.tickGain * this._zibaiGainMul(c, rule), 'rule', null);
    this._schedule(this._frame + rule.tickFrames, 'specialResTick', { charKey: c.key, token });
  }

  /* ================= v0.34 / 莉奈娅（gcsim linnea）：recast 链 + 露米周期（隔离规则） =================
   * 源码依据（../gcsim-extract/data/special_mechanics/linnea_v43.json + tool/v43_linnea_build_src/internal/characters/linnea）：
   *  - Skill()：recast 状态激活 → skillRecast()；否则删 standard/super、recastCount=0、AddStatus(recast,48)、
   *    QueueCharTask(+48)（若期间无新 E/recast → summonLumiSuper + SetCDWithDelay(Skill,1080,30)）。
   *  - skillRecast()：recastCount++；==4 → DeleteStatus(recast) + summonLumiUltimate + SetCDWithDelay(30)；
   *    否则 QueueCharTask(+48) 同上（每次重按刷新 48f 停手计时）。
   *  - Attack()：recast 状态激活 → return skillRecast()（不普攻、不 AdvanceNormalIndex）。
   *  - Burst()：skillSrc=src；+92 若 standard 激活 → 重置 standard，否则重召 super。
   *  - 所有露米命中都是世界级 QueueCharTask/Tasks.Add，独立于当前动作；只有 skillSrc 相同才继续。
   * 状态由本规则 helper 直接施加（不走数据 ef）；动作帧表由数据 lumiStage=fresh/feed1to3/ultimate 提供。
   */
  /** 角色身份：TL_CHARS 的 key 是编辑器标准名（莉奈娅），c.key/c.name 均为该名；gk=linnea 仅在数据层。
   *  同时接受 gk/英文名，防止后续改 key。 */
  _linneaIsChar(c) {
    if (!c) return false;
    const names = [String(c.key || ''), String(c.name || ''), String(c.gk || '')];
    return names.indexOf('linnea') >= 0 || names.indexOf('莉奈娅') >= 0;
  }
  _linneaState(c) {
    if (!c.linnea) c.linnea = {
      recastCount: 0, chainToken: 0, src: 0, hitNum: 0, particleIcdUntil: 0, moondrift: false,
      // v0.35 / B 返工：CD 锚定最初普通 E 起手；cdEffectiveReady 初始为 provisional(start+缩减后1080+13)，
      // 非满停手 timeout 时按实际窗口总时长 T 重算；cdRevealedAnchor 防重复 reveal。
      cdToken: 0, cdAnchorStart: -1, cdBaseFrames: 0, cdEffectiveReady: 0, cdRevealedAnchor: -1,
    };
    return c.linnea;
  }
  _linneaNextSeq() {
    this._linneaSeq = (this._linneaSeq | 0) + 1;
    return this._linneaSeq;
  }
  _linneaOwnsStatusKey(key) {
    return key === TL_LINNEA.recastKey || key === TL_LINNEA.standardKey || key === TL_LINNEA.superKey;
  }
  /** 月笼 nearby 是场景事实（gcsim C2 月笼/月结晶反应产物，本引擎不建构物/位置模型）：默认 false（无月笼）。
   *  设为 true 后，超厉害形态按源码 skillSequence/advanceSkillIndex 循环（可出 Heavy Overdrive；需源状态 active）。 */
  setLinneaMoondrift(keyOrSlot, on) {
    const c = (typeof keyOrSlot === 'number') ? this.chars[keyOrSlot] : this._charOf(keyOrSlot);
    if (!c || !this._linneaIsChar(c)) return false;
    this._linneaState(c).moondrift = !!on;
    return true;
  }
  /** 纯映射（无副作用）：recast 状态激活时，Skill 与 LMB 族（Attack()/重击/瞄准同属 Attack() 入口）→ skillRecast。
   *  不改 _intentFor 的 LMB 槽位（否则首轮 unlock 会从 f[attack]=33 错成 f[skill]=44）；只在真正起手/缓冲放行处归一。 */
  _linneaNormalizeIntent(c, intent) {
    if (!c || !this._linneaIsChar(c) || !intent) return intent;
    if (intent.linneaRecast) return intent;
    const a = intent.action;
    if (!(a === 'skill' || a === 'attack' || a === 'charge' || a === 'aim')) return intent;
    if (!this._statusActive(c, TL_LINNEA.recastKey)) return intent;
    return Object.assign({}, intent, {
      action: 'skill', p: '', holdTier: 0, holdMode: null, holdFrames: 0, ni: 0, forceAction: null, linneaRecast: true,
    });
  }
  /** gcsim 的 CanQueueAfter：莉奈娅 skill 动作（fresh/feed/ultimate）的下一动作排队门槛就是 data.cq
   *  （fresh/feed=13，ultimate=70），不是各目标动作的 f 槽位（fresh f[skill]=44/f[attack]=33；ultimate 多数=124）。
   *  实测 probe：E 后 LMB 在 +13 即触发重按；#4 后 attack/burst 可在 +70 起手。仅作用当前动作是莉奈娅 skill；
   *  其它角色/其它动作/旧数据（无 lumiStage）零影响。返回 0 = 用原 f[slot]。 */
  _linneaEagerUnlock(c, intent, rec) {
    if (!intent || !rec || rec.a !== 'skill' || !rec.v || !rec.v.lumiStage) return 0;
    if (!this._linneaIsChar(c)) return 0;
    return rec.startFrame + Math.max(1, Number(rec.cq) || rec.al);
  }
  /** linnea.go:45-50 ActionReady：a==Skill 且 skillRecast 状态激活 → 恒 ready（绕过 E CD）。
   *  v0.35 / B 返工后：普通 E 起手即进入真实 CD（owner.cd.E=锚定 ready），不再延迟到 +78；重按链从 recast 状态
   *  (+1f) 起靠本豁免继续，停手 timeout(+48) 撤 recast 后即恢复正常 E CD 校验。 */
  _linneaRecastReady(c, intent) {
    return !!(this._linneaIsChar(c) && intent && intent.action === 'skill'
      && this._statusActive(c, TL_LINNEA.recastKey));
  }
  /** lumiStage 三阶段选择：无 recast 状态 → fresh；激活且隐藏 recastCount<3 → feed1to3；==3 → ultimate。
   *  数据没有 lumiStage（旧 TL/fixture）→ 返回 null，完全走原 _pickVariant。 */
  _linneaPickSkillVariant(c, intent) {
    if (!c || !this._linneaIsChar(c) || !Array.isArray(c.variants)) return null;
    const all = c.variants.filter((v) => v && v.a === 'skill' && v.lumiStage);
    if (!all.length) return null;
    const st = this._linneaState(c);
    const active = this._statusActive(c, TL_LINNEA.recastKey);
    const stage = !active ? 'fresh'
      : ((Number(st.recastCount) | 0) >= TL_LINNEA.ultimateAt - 1 ? 'ultimate' : 'feed1to3');
    let pool = all.filter((v) => v.lumiStage === stage);
    if (!pool.length) pool = all.filter((v) => v.lumiStage === 'fresh');
    if (!pool.length) return null;
    const p = String((intent && intent.p) || '');
    const sameP = pool.filter((v) => String(v.p || '') === p);
    if (sameP.length) pool = sameP;
    return pool[0];
  }
  _linneaOnActionStart(c, rec, v, prevAction) {
    if (!c || !this._linneaIsChar(c) || !rec) return;
    const st = this._linneaState(c);
    if (rec.a === 'skill') {
      const stage = (v && v.lumiStage) || '';
      if (stage === 'fresh') {
        // Skill()：DeleteStatus(standard/super)；recastCount=0；AddStatus(recast,48)；QueueCharTask(+48)
        this._linneaClearPower(c);
        st.recastCount = 0;
        st.chainToken = this._linneaNextSeq();
        // v0.35 / B 返工：普通 E 起手即锚定并进入真实 E CD（ready=start+1080+13）；屏显要等图标恢复才 reveal。
        this._linneaAnchorCooldown(c, rec, st);
        const token = st.chainToken;
        this._schedule(rec.startFrame + 1, 'linneaRecastStatus', { charKey: c.key, token });
        this._schedule(rec.startFrame + TL_LINNEA.recastChain, 'linneaRecastTimeout',
          { charKey: c.key, token, actionId: rec.actionId });
      } else if (stage === 'feed1to3') {
        // skillRecast() #1~3：recastCount++；AddStatus(recast,48,true) 刷新停手计时；无 CD。
        st.recastCount = (Number(st.recastCount) | 0) + 1;
        st.chainToken = this._linneaNextSeq();
        const token = st.chainToken;
        this._schedule(rec.startFrame + 1, 'linneaRecastStatus', { charKey: c.key, token });
        this._schedule(rec.startFrame + TL_LINNEA.recastChain, 'linneaRecastTimeout',
          { charKey: c.key, token, actionId: rec.actionId });
      } else if (stage === 'ultimate') {
        // skillRecast() #4：DeleteStatus(recast)；summonLumiUltimate（+0 standard 1500、+31 MillionTon、
        // +79 首对 Pound-Pound 后每 120f）；SetCDWithDelay(Skill,1080,30)。
        st.recastCount = (Number(st.recastCount) | 0) + 1;
        st.chainToken = this._linneaNextSeq();     // 旧 +48 停手任务作废（不再转 super）
        if (this._statusActive(c, TL_LINNEA.recastKey)) this._removeStatusNow(c, TL_LINNEA.recastKey, 'rule');
        const src = this._linneaNextSeq();
        st.src = src;
        st.hitNum = 0;
        this._linneaPowerOn(c, TL_LINNEA.standardKey, 'skill');
        this._schedule(rec.startFrame + TL_LINNEA.millionAt, 'linneaMillionHit', { charKey: c.key });
        this._schedule(rec.startFrame + TL_LINNEA.millionAt + TL_LINNEA.standardStart, 'linneaStandardTick',
          { charKey: c.key, src });
        this._schedule(rec.startFrame + TL_LINNEA.cdDelay, 'linneaCooldown',
          { charKey: c.key, actionId: rec.actionId, cdToken: st.cdToken });
      }
    } else if (rec.a === 'burst') {
      // Burst()：c.skillSrc = src（+92 前旧露米 loop 的 src 校验全部失效）；+92 再按当时状态决定重召形态。
      const src = this._linneaNextSeq();
      st.src = src;
      this._schedule(rec.startFrame + 92, 'linneaBurstResummon', { charKey: c.key, src });
    }
  }
  /**
   * v0.35 / B 返工（V4）：普通 E(fresh) 起手时锚定冷却（仅运行时；参考表仍 1080）。
   * 初始 provisional readyFrame = freshActionStart + adjustedBase + 13；双风 -5% 等既有缩减只在此对
   * raw1080 基础值应用一次（cdBaseFrames=adjustedBase，供 timeout 按实际 T 重算）。
   * 起手即写 owner.cd.E=provisional readyFrame（普通 E 确实在 CD 中）；特殊 E 图标占用期间不登记 eCdScreen。
   * 满4次 ultimate：_linneaCooldown 在起手+30 reveal，使用 provisional ready（等效 T=U+30−S=82，remaining=base−T+13）。
   * 未满停手：_linneaRecastTimeout 在 timeout=最后起手+48 取实际 T=timeout−S，newReady=(timeout+30)+base−T+13，
   * 然后 +30 后才 reveal（frames=base−T+13）。返回 provisional ready（测试/诊断可读；不由返回驱动规则）。
   */
  _linneaAnchorCooldown(c, rec, st) {
    let base = Math.max(1, Number(TL_LINNEA.cdRawFrames) || 1080);
    if (this._anemoResonance && this._anemoResonance()) base = Math.max(1, Math.round(base * 0.95));
    const start = Number(rec.startFrame) | 0;
    const ready = start + base + (Number(TL_LINNEA.cdCancelAfterNormal) || 0);
    st.cdToken = (Number(st.cdToken) | 0) + 1;
    st.cdAnchorStart = start;
    st.cdBaseFrames = base;                    // 已应用双风（若有）的 base；timeout 重算 remaining 用，不再二次缩减
    st.cdEffectiveReady = ready;
    st.cdRevealedAnchor = -1;
    c.cd.E = Math.max(Number(c.cd.E) || 0, ready);
    c.cdFrames.E = ready - start;
    const cc = c.cdCharges && c.cdCharges.E;
    if (cc) cc.left = 0;
    // 新的普通 E 覆盖旧图标：作废尚未到 ready 的旧正常屏显区间（若外部提前重置 CD 后再次普通 E）；
    // 已到期的旧区间保留（历史读数可回查），不影响新锚点。
    if (Array.isArray(c.eCdScreen)) {
      c.eCdScreen = c.eCdScreen.filter((it) => !(it && !it.special && Number(it.readyFrame) > start));
    }
    return ready;
  }
  _linneaClearPower(c) {
    if (this._statusActive(c, TL_LINNEA.standardKey)) this._removeStatusNow(c, TL_LINNEA.standardKey, 'rule');
    if (this._statusActive(c, TL_LINNEA.superKey)) this._removeStatusNow(c, TL_LINNEA.superKey, 'rule');
  }
  /** 规则施加状态：字段与 _onEffectAdd 的状态条目一致（token 防旧 effectRemove 串；刷新时 endFrame 重设）。
   *  持续时间/来源不受数据静态 ef 支配；仍照常进入 c.statuses、recognition 历史与状态轴事件。 */
  _linneaAddStatusNow(c, key, dur, srcLabel) {
    const meta = (this._statusMeta && this._statusMeta[key]) || null;
    const kind = (meta && meta.kind) || 'status';
    // v0.35 / A：规则状态也按数据分类决定是否画增益轴：cat==='其他'（如 linnea-skill-recast
    // “对策·露米呀吼吼！”）属于隐藏次要窗口 → offAxis:true；cat E 的 standard/super 仍显示。
    // 仅影响轴侧是否出段；状态表施加/刷新/删除、recog 历史、重按与 CD 规则完全照常。
    const offAxis = !!(meta && meta.cat === '其他');
    const old = c.statuses.get(key) || null;
    const token = ++this._statusToken;
    const entry = {
      key, kind, op: old ? 'refreshed' : 'added', src: srcLabel || 'skill', offAxis,
      startFrame: this._frame, endFrame: dur > 0 ? this._frame + dur : null,
      durationFrames: dur, infinite: !(dur > 0), token, stacks: old ? ((old.stacks | 0) + 1) : 1,
    };
    c.statuses.set(key, entry);
    this._syncRecogHist(c);
    this.rec.emit('StatusAdd', this._ms, {
      char: c.key, key, kind, frame: this._frame, tMs: this._ms, durationFrames: dur, infinite: !(dur > 0),
      operation: entry.op, offAxis, late: false, world: true,
    });
    if (dur > 0) this._schedule(this._frame + dur, 'effectRemove', { charKey: c.key, statusKey: key, token });
    return entry;
  }
  _linneaPowerOn(c, key, srcLabel) {
    // summonLumiStandard / summonLumiSuper / summonLumiUltimate 都先 DeleteStatus(standard) + DeleteStatus(super)
    this._linneaClearPower(c);
    this._linneaAddStatusNow(c, key, TL_LINNEA.powerDur, srcLabel);
  }
  _linneaRecastStatus(d) {
    const c = this._charOf(d.charKey);
    if (!c || !this._linneaIsChar(c)) return;
    this._linneaAddStatusNow(c, TL_LINNEA.recastKey, TL_LINNEA.recastDur, 'skill');
  }
  _linneaRecastTimeout(d) {
    const c = this._charOf(d.charKey);
    const st = c && this._linneaIsChar(c) ? this._linneaState(c) : null;
    if (!st || st.chainToken !== d.token) return;            // 期间有新 E/recast → 旧 QueueCharTask 条件不成立
    // v0.35 / B 再返工（V4，用户确认口径）：未满4次特殊E时按“实际停手位置”动态递减，且按特殊 E 窗口的
    // 实际总持续时长 T = timeout帧 − 首个普通 E 的 ActionStart 帧 计算（timeout=最后动作起手+48，随每次重按刷新）。
    //   R（首可OCR） = timeout + cdDelay30
    //   remaining = base − T + cdCancelAfterNormal(13)   （base 为已应用双风一次的 cdBaseFrames）
    //   newReady = R + remaining = (timeout+30) + base − T + 13；_linneaCooldown 到 R 时动态算 frames=ready−R。
    // timeout 帧仍只撤 recast + 招 super（动画/状态时点不变）；CD 屏显/CooldownStart 延后 +30 → 最后动作+78。
    // cdToken 在此 schedule 时捕获：期间新普通 E 重置 anchor/token 时旧任务在 _linneaCooldown 作废。
    if (this._statusActive(c, TL_LINNEA.recastKey)) this._removeStatusNow(c, TL_LINNEA.recastKey, 'expire');
    this._linneaSummonSuper(c, d.token);
    const anchorStart = Number(st.cdAnchorStart);
    if (anchorStart >= 0) {
      let base = Number(st.cdBaseFrames);
      if (!(base > 0)) {
        base = Math.max(1, Number(TL_LINNEA.cdRawFrames) || 1080);
        if (this._anemoResonance && this._anemoResonance()) base = Math.max(1, Math.round(base * 0.95));
      }
      const windowTotal = this._frame - anchorStart;                 // 实际 T：首个普通 E 起手 → 本次 timeout
      const revealFrame = this._frame + TL_LINNEA.cdDelay;          // R = timeout + 30
      const remaining = base - windowTotal + (Number(TL_LINNEA.cdCancelAfterNormal) || 0);
      const newReady = revealFrame + remaining;
      st.cdEffectiveReady = newReady;
      c.cd.E = Math.max(Number(c.cd.E) || 0, newReady);
      c.cdFrames.E = newReady - anchorStart;                        // 相对首锚的剩余总量；reveal 时 _onCooldown 写动态 frames
    }
    this._schedule(this._frame + TL_LINNEA.cdDelay, 'linneaCooldown',
      { charKey: c.key, actionId: d.actionId, cdToken: st.cdToken });
  }
  _linneaBurstResummon(d) {
    const c = this._charOf(d.charKey);
    if (!c || !this._linneaIsChar(c)) return;
    if (this._statusActive(c, TL_LINNEA.standardKey)) {
      // Burst() +92：现 standard 激活 → summonLumiStandard(src)：重置 1500、首击 +48。
      this._linneaSummonStandard(c, d.src, TL_LINNEA.standardStart);
    } else {
      // 否则 summonLumiSuper(src)：重置 1500、首击 +122（每 122 一对 / 月笼时按序列）。
      this._linneaSummonSuper(c, d.src);
    }
  }
  _linneaSummonStandard(c, src, firstDelay) {
    this._linneaPowerOn(c, TL_LINNEA.standardKey, 'skill');
    const st = this._linneaState(c);
    st.src = src;
    st.hitNum = 0;
    this._schedule(this._frame + firstDelay, 'linneaStandardTick', { charKey: c.key, src });
  }
  _linneaSummonSuper(c, src) {
    this._linneaPowerOn(c, TL_LINNEA.superKey, 'skill');
    const st = this._linneaState(c);
    st.src = src;
    st.hitNum = 1;
    if (st.moondrift) this._linneaAdvanceSuperIndex(st);      // summon 时先 advanceSkillIndex（源码在排首击前）
    this._schedule(this._frame + TL_LINNEA.superFirst, 'linneaSuperTick', { charKey: c.key, src });
  }
  _linneaAdvanceSuperIndex(st) {
    if (!st || !st.moondrift) return;
    st.hitNum = ((Number(st.hitNum) | 0) + 1) % TL_LINNEA.superSeq.length;
  }
  _linneaStandardTick(d) {
    const c = this._charOf(d.charKey);
    const st = c && this._linneaIsChar(c) ? this._linneaState(c) : null;
    if (!st || st.src !== d.src) return;
    if (!this._statusActive(c, TL_LINNEA.standardKey)) return; // 状态已过期/被删：loop 自然终止
    this._linneaPound(c, d.src);
    this._schedule(this._frame + TL_LINNEA.standardInterval, 'linneaStandardTick', { charKey: c.key, src: d.src });
  }
  _linneaSuperTick(d) {
    const c = this._charOf(d.charKey);
    const st = c && this._linneaIsChar(c) ? this._linneaState(c) : null;
    if (!st || st.src !== d.src) return;
    if (!this._statusActive(c, TL_LINNEA.superKey)) return;
    const seq = TL_LINNEA.superSeq[(Number(st.hitNum) | 0) % TL_LINNEA.superSeq.length];
    if (seq === 1) this._linneaEmitLumiHit(c, TL_LINNEA.abilities.heavy);   // Heavy Overdrive（单发）
    else this._linneaPound(c, d.src);
    this._linneaAdvanceSuperIndex(st);
    const delay = TL_LINNEA.superInterval[(Number(st.hitNum) | 0) % TL_LINNEA.superInterval.length] || TL_LINNEA.superFirst;
    this._schedule(this._frame + delay, 'linneaSuperTick', { charKey: c.key, src: d.src });
  }
  _linneaPound(c, src) {
    this._linneaEmitLumiHit(c, TL_LINNEA.abilities.pound1);
    // poundPoundHammer：第二击 +21；只校验 skillSrc（不校验 power 状态）。
    this._schedule(this._frame + TL_LINNEA.secondHit, 'linneaPound2', { charKey: c.key, src });
  }
  _linneaPound2(d) {
    const c = this._charOf(d.charKey);
    const st = c && this._linneaIsChar(c) ? this._linneaState(c) : null;
    if (!st || st.src !== d.src) return;
    this._linneaEmitLumiHit(c, TL_LINNEA.abilities.pound2);
  }
  _linneaMillionHit(d) {
    const c = this._charOf(d.charKey);
    if (!c || !this._linneaIsChar(c)) return;
    // millionTonHammer：MillionTon 直击 +31，无 src/状态校验（源码 QueueCharTask 固定排期）。
    this._linneaEmitLumiHit(c, TL_LINNEA.abilities.million);
  }
  _linneaEmitLumiHit(c, abilityName) {
    const el = TL_LINNEA.geoElement;
    const payload = {
      char: c.key, ability: String(abilityName || ''), frame: this._frame, tMs: this._ms,
      snapshotFrame: this._frame, damageFrame: this._frame,
      element: el, elementName: (this._elements && this._elements[el]) || 'geo', projectile: false,
      source: 'linnea-lumi',
    };
    // 世界级露米命中：不带 actionId → 轴按“当前打开的同角色动作段”归属；后台/无动作时仅进事件流（summary 会统计 Hit）。
    this.rec.emit('HitLaunch', this._ms, payload);
    this.rec.emit('Hit', this._ms, Object.assign({}, payload, { miss: false }));
    this._linneaParticleHit(c);
  }
  /** 源码 particleCB：任意 Lumi 命中（Pound-Pound 任一击 / MillionTon / Heavy Overdrive）→
   *  若 linnea-particle-icd(540f) 未激活 → 设 ICD，并 QueueParticle(3 岩, delay 100f)。 */
  _linneaParticleHit(c) {
    const st = this._linneaState(c);
    if (this._frame < (Number(st.particleIcdUntil) | 0)) return;
    st.particleIcdUntil = this._frame + TL_LINNEA.particleIcd;
    this._schedule(this._frame + TL_LINNEA.particleDelay, 'linneaParticleDrop',
      { charKey: c.key, element: TL_LINNEA.geoElement, count: TL_LINNEA.particleCount });
  }
  _linneaParticleDrop(d) {
    const c = this._charOf(d.charKey);
    if (!c) return;
    this.rec.emit('ParticleDrop', this._ms, { char: c.key, tMs: this._ms, element: d.element, count: d.count });
    this._schedule(this._frame + TL_PARTICLE_ABSORB_FRAMES, 'particleAbsorb',
      { charKey: c.key, element: d.element, count: d.count });
  }
  _linneaCooldown(d) {
    const c = this._charOf(d && d.charKey);
    if (!c || !this._linneaIsChar(c)) return;
    const st = this._linneaState(c);
    // token 绑定最初普通 E 锚点：新普通 E 重置 anchor 后，旧链迟到的 reveal 事件不得生效。
    if (d && d.cdToken !== undefined && (Number(d.cdToken) | 0) !== (Number(st.cdToken) | 0)) return;
    const anchor = Number(st.cdAnchorStart);
    if (!(anchor >= 0)) return;
    if (Number(st.cdRevealedAnchor) === anchor) return;       // 同一锚点只 reveal 一次
    const ready = Number(st.cdEffectiveReady) || 0;
    const frames = ready - this._frame;
    st.cdRevealedAnchor = anchor;
    if (!(frames > 0)) return;                                 // 已到/过 ready：图标已恢复，无剩余屏显区间
    // v0.35 / B 返工（V4）：ready 在普通 E 起手时以 provisional（start+缩减后1080+13）锚定；若未满4次特殊E停手，
    // _linneaRecastTimeout 已按实际 T 重算 cdEffectiveReady；此处把 ready−当前reveal帧 作为动态 frames 交给既有
    // 单充能 CD 路径，登记 eCdScreen(start=当前 reveal 帧, readyFrame=ready) 并发 CooldownStart。
    // pseudo 用 owner 当前真实 actionId 关联事件/屏显；linneaCdPrecomputed=true 防止 _onCooldown 对双风再次缩减。
    const pseudo = {
      charKey: c.key, actionId: d.actionId || 0, v: { cd: [] }, appliedCd: [], linneaCdPrecomputed: true,
    };
    this._onCooldown(pseudo, 0, [0, 0, frames]);
  }

  _onParticleDrop(rec, paIdx) {
    if (!rec || rec.cancelled) return;
    const owner = this._ownerOfAction(rec);
    if (!owner) return;
    const pa = (rec.v.pa || [])[paIdx];
    if (!Array.isArray(pa)) return;
    const count = Number(pa[0]) || 0;
    if (count <= 0) return;
    const element = Number(pa[1]) | 0;
    this.rec.emit('ParticleDrop', this._ms, { char: owner.key, tMs: this._ms, element, count });
    this._schedule(this._frame + TL_PARTICLE_ABSORB_FRAMES, 'particleAbsorb', { charKey: owner.key, element, count });
  }

  _onParticleAbsorb(charKey, element, count) {
    // charKey 为空 = 敌人击杀掉落（没有“产生者”角色）；吸收仍然作用于全队。
    if (charKey && !this._charOf(charKey)) return;
    const elCode = TL_PARTICLE_ELEMENT[element] === undefined ? 0 : TL_PARTICLE_ELEMENT[element];
    const offField = 1 - 0.1 * Math.min(4, this.teamSize);
    for (const c of this.chars) {
      let base;
      if (elCode === 0) base = 2;                        // 无色
      else if (elCode === Number(c.el)) base = 3;        // 同色
      else base = 1;                                     // 异色
      const onField = c === this.chars[this._foregroundSlot];
      // ER 是倍率（er=0 → 0 回能；不能用 `|| 1` 把 0 吞成 100%）
      const erMul = (typeof c.er === 'number' && isFinite(c.er)) ? c.er : 1;
      const gain = count * base * (onField ? 1 : offField) * erMul;
      const before = c.energy;
      c.energy = tlCoreClamp(c.energy + gain, 0, c.energyMax);
      const delta = c.energy - before;
      if (Math.abs(delta) > 1e-9) {
        this.rec.emit('EnergyChange', this._ms, { char: c.key, tMs: this._ms, delta, reason: 'particle' });
      }
      this.rec.emit('ParticleAbsorb', this._ms, { char: c.key, tMs: this._ms, element, count });
    }
  }

  /* ================= 内部：元素反应（v0.23 / Q92 / R-RX1–R-RX9） =================
   * 结算核心 = timeline_rx.js 的 tlRx*（附着/ICD/反应判定/事件名）；本区只做**引擎接线**：
   *  - R-RX2/R-RX3/R-RX4/R-RX5：命中施加附着、反应事件（Reaction）与统计；
   *  - R-RX6：TL_RX_MECH 规则表驱动（只结算 energy / particle / cooldown / status_apply，其余 kind 只计数）；
   *  - R-RX7：双雷共鸣 8 类雷反应 → 雷微粒（5s ICD、首颗不受限）；兹白月结晶 +35/4s 由规则表通用路径结算；
   *  - R-RX8：TL_ELEM_APP 效果元素附着周期 tick（绑定状态实例 token）；
   *  - R-RX9：转火/重生清空附着 + ICD；模块或数据缺失时所有接线点跳过（旧行为逐帧一致）。
   * 性能：附着到期 / 周期 tick 全部用世界级事件调度（不做逐帧全量遍历）；规则表与效果表各建一次索引。
   */

  /** 元素反应模块 + 数据是否就绪（模块缺失 / 数据表缺失 → 全部走旧行为） */
  _rxReady() {
    if (typeof tlRxApply !== 'function' || typeof tlRxCreateState !== 'function') return false;
    if (typeof tlRxGetData === 'function') {
      try {
        const d = tlRxGetData();
        return !!(d && (d.icd || d.rxConst));
      } catch (e) { return false; }
    }
    return true;
  }

  _rxEnsure() {
    if (!this._rxReady()) return null;
    if (!this._rx) this._rx = tlRxCreateState();
    return this._rx;
  }

  /** 敌人当前附着快照（enemy().auras / getReactionStats 用；只读，不做到期清理） */
  _rxAuraSnapshot() {
    const out = [];
    if (!this._rx || typeof tlRxAuraList !== 'function') return out;
    let list = [];
    try { list = tlRxAuraList(this._rx, this._frame) || []; } catch (e) { return out; }
    for (const a of list) {
      out.push({
        element: a.ele | 0,
        elementName: this._elements[a.ele] || '',
        units: a.units, rawUnits: a.rawUnits, expireFrame: a.expireFrame,
      });
    }
    return out;
  }

  /**
   * 施加一次元素（命中 / 效果 / 规则都走这里）：tlRxApply → 排附着到期事件 → 发 Reaction。
   * @returns {object|null} tlRxApply 的返回值（模块/数据缺失 → null）
   */
  _rxApplyElement(opts) {
    const o = opts || {};
    const st = this._rxEnsure();
    if (!st) return null;
    const frame = (o.frame === undefined || o.frame === null) ? this._frame : Math.round(Number(o.frame) || 0);
    const args = {
      frame,
      element: Number(o.element) || 0,
      durability: (o.durability === undefined || o.durability === null) ? 25 : (Number(o.durability) || 0),
      charKey: o.charKey === undefined || o.charKey === null ? '' : String(o.charKey),
    };
    if (o.icdIdx !== undefined && o.icdIdx !== null && o.icdIdx !== '') args.icdIdx = Number(o.icdIdx);
    if (o.appliesElement !== undefined) args.appliesElement = !!o.appliesElement;
    let res = null;
    try { res = tlRxApply(st, args); } catch (e) { return null; }
    if (!res) return null;
    if (res.attach) this._rxScheduleAttachExpire(res.attach);
    this._rxEmitReaction(res.reaction, {
      charKey: args.charKey, source: o.source || 'hit', actionId: o.actionId, frame, attach: res.attach,
    });
    return res;
  }

  /** 附着到期清理事件（R-RX2：不逐帧遍历；同一元素刷新后旧事件自动变成 no-op） */
  _rxScheduleAttachExpire(attach) {
    const ef = Number(attach && attach.expireFrame);
    if (!(ef > this._frame)) return;
    this._schedule(ef, 'rxExpire', { ele: Number(attach.ele) | 0 });
  }

  _onRxExpire(data) {
    const st = this._rx;
    if (!st || !st.auras) return;
    const ele = Number(data && data.ele) | 0;
    if (!(ele > 0)) return;
    const a = st.auras[ele];
    if (!a) return;
    if (Number(a.expireFrame) > this._frame) return;   // 同元素之后又刷新过 → 这条旧事件不处理
    if (typeof tlRxTick !== 'function') return;
    const expired = tlRxTick(st, this._frame) || [];
    if (expired.length) this.tlStats.auraExpired = (this.tlStats.auraExpired | 0) + expired.length;
  }

  /** 反应事件别名（R-RX5 简化：仅供规则表匹配；不新增月/星专属反应逻辑） */
  _rxReactionAliases(key) {
    const base = (typeof tlRxBaseReactionKey === 'function') ? tlRxBaseReactionKey(key) : String(key || '');
    switch (String(base || '')) {
      case 'electrocharged': return ['OnLunarCharged'];
      case 'bloom': return ['OnLunarBloom'];
      case 'crystallize': return ['OnLunarCrystallize'];
      case 'superconduct': return ['OnStellarConduct'];
      case 'swirl': return ['OnStellarSwirl'];
      default: return [];
    }
  }

  /** 发 Reaction 事件 + 统计 + 规则表 / 双雷共鸣联动（suppressed = 落在反应 GCD 内，不发事件） */
  _rxEmitReaction(reaction, ctx) {
    if (!reaction) return null;
    const s = this.tlStats;
    if (reaction.suppressed) {
      if (s && s.reactions) s.reactions.suppressed = (s.reactions.suppressed | 0) + 1;
      return null;
    }
    const c = ctx || {};
    const frame = (c.frame === undefined || c.frame === null) ? this._frame : Math.round(Number(c.frame) || 0);
    const events = [];
    for (const n of (reaction.events || [])) {
      const v = String(n || '');
      if (v && events.indexOf(v) < 0) events.push(v);
    }
    for (const n of this._rxReactionAliases(reaction.key)) if (events.indexOf(n) < 0) events.push(n);
    const event = String(reaction.event || events[0] || '');
    const auraEle = Number(reaction.auraEle) || 0;
    const triggerEle = Number(reaction.triggerEle) || 0;
    const payload = {
      char: c.charKey ? String(c.charKey) : '',
      type: String(reaction.key || ''),
      reactionType: String(reaction.key || ''),
      event, events,
      auraElement: auraEle,
      triggerElement: triggerEle,
      auraElementName: this._elements[auraEle] || '',
      triggerElementName: this._elements[triggerEle] || '',
      source: c.source || 'hit',
      actionId: c.actionId === undefined || c.actionId === null ? 0 : (Number(c.actionId) | 0),
      frame, tMs: tlCoreMsOf(frame),
      consumedUnits: Number(reaction.consumedUnits) || 0,
      note: reaction.kind === 'amplify' ? '增幅吃整个附着、攻击元素不附着' : undefined,
    };
    if (c.attach) {
      payload.attach = {
        element: c.attach.ele | 0, units: c.attach.units,
        rawUnits: c.attach.rawUnits, expireFrame: c.attach.expireFrame,
      };
    }
    this.rec.emit('Reaction', payload.tMs, payload);
    if (s && s.reactions) {
      s.reactions.total = (s.reactions.total | 0) + 1;
      s.reactions.byType[payload.type] = (s.reactions.byType[payload.type] | 0) + 1;
      s.reactions.bySource[payload.source] = (s.reactions.bySource[payload.source] | 0) + 1;
    }
    // v0.24 / Q98（§5.8.1 / R-E13）：只有 freeze / overload 改变下一次敌人攻击时间
    // （其他反应 / hitlag / 受击 / 换人一律不改；被 GCD 抑制的反应在上面已提前 return，不会走到这里）。
    this._enemyOnReaction(payload, reaction, frame);
    this._rxApplyMech(payload);
    // v0.26 / Q109：夜魂规则驱动的反应获取（茜特菈莉 A1：NS 加持中、队伍触发 Melt/Frozen → +16，480f ICD）。
    // 挂在 Reaction 事件（未 suppressed 的真实反应）之后；其他角色无 reactionGains → 零影响。
    this._ruleNsOnReaction(payload);
    // v0.26 / P3：反应驱动的条件型资源获取（不改变 Reaction 事件本身、不影响其他角色/反应）：
    //   菈乌玛：月辉 OnLunarBloom → 草露生成窗口；丝柯克 A1：冰相关反应（150f ICD）→ 虚空裂隙入队/动画即时吸收。
    this._ruleLaumaOnReaction(payload);
    // v0.43-5 / A9：哥伦比娅 A4 敌方 OnLunarBloom + burstBuff → moonridge dew（玩家级共享池）。
    this._ruleColumbinaOnLunarBloom(payload);
    this._ruleSkirkOnReaction(payload);
    this._rxElectroResonance(payload);
    return payload;
  }

  /** 命中接线（R-RX2）：hxd 有数据时按数据推进 ICD/附着；无 hxd 的 elemental hit 退化为 1U 附着 */
  _rxOnHit(owner, rec, info, miss) {
    if (miss || !info) return null;
    if (!this._rxReady()) return null;
    const charKey = owner ? owner.key : String((rec && rec.charKey) || '');
    // v0.43-5 / A8：布伦妮转换E真实附着/反应元素跟随实际扩散元素（同 Hit 展示；见 _pruneConvertElement）。
    const element = this._pruneConvertElement(owner, rec, info) || (Number(info.element) || 0);
    const icd = info.icd || null;
    let res = null;
    if (icd) {
      // gcsim：durability<=0 不进 WillApplyEle（tlRxApply 内部同样提前返回）；物理 hit 也会推进 ICD 计数器。
      res = this._rxApplyElement({
        frame: this._frame, element,
        durability: Number(icd.durabApplied) || 0,
        icdIdx: icd.icdIdx,
        appliesElement: !!icd.appliesElement,
        charKey, source: 'hit', actionId: rec && rec.actionId,
      });
    } else if (element > 0) {
      this._noteOnce('rx-no-hxd', 'info',
        '部分 hit 缺少 hxd（逐 hit 附着数据）：elemental hit 按 element>0 退化为 1U（25 durability）附着，ICD 不削减', { noTime: true });
      res = this._rxApplyElement({
        frame: this._frame, element, durability: 25, charKey, source: 'hit', actionId: rec && rec.actionId,
      });
    }
    // v0.43-5 / 布伦妮：只从本次真实命中的反应结果判断“自身初始E造成Swirl”，不改Reaction事件形状。
    if (res) this._rulePruneOnHitReaction(owner, rec, info, res);
    return res;
  }

  /**
   * v0.43-5 / 布伦妮（第二包-C）：prune/skill.go:75-113 的四个普通Swirl + StellarSwirl回调。
   * 必须同时满足：真实敌人反应未suppressed；反应基类型swirl；施放者=布伦妮本人；来源=命中；
   * 本次动作=skill 且命中的AttackInfo.Abil正是初始“Ring-A-Ding-Ding! Hexhunter Chime DMG”。
   * 队友、其他技能/普攻/C4追击、仅挂元素无反应、无附着等都不开窗。
   * 共享0.2s ICD(12f)以prune-skill-swirl-check-icd实现；触发后skillConvertEle本引擎只建模窗口，
   * 开窗364f且第二E起手由数据al82/cq65的转换变体、本次起手删窗。不是“命中必开窗”。
   */
  _rulePruneOnHitReaction(owner, rec, info, res) {
    if (!owner || !rec || !info || !res) return false;
    if (!this._v035GapIs(owner, '布伦妮', 'prune')) return false;
    if (String(rec.a || '') !== 'skill') return false;
    const ability = this._abilities[info.abilityId] || '';
    if (ability !== 'Ring-A-Ding-Ding! Hexhunter Chime DMG') return false;
    const rx = res.reaction;
    if (!rx || rx.suppressed) return false;
    const base = (typeof tlRxBaseReactionKey === 'function') ? tlRxBaseReactionKey(rx.key) : String(rx.key || '');
    if (String(base || '') !== 'swirl') return false;
    if (this._statusActive(owner, 'prune-skill-swirl-check-icd')) return false;
    this._applyStatusByRule(owner, 'prune-skill-swirl-check-icd', 'prune-skill-swirl-proc', 12);
    // gcsim AddStatus(mod) 对同key是覆盖写入（mods.go:49-63；不同于RefreshOrAddStatus），
    // 因此检查ICD满12f后的下一次合格Swirl会把仍在的窗刷新到当前帧+364，并留下新StatusAdd。
    this._applyStatusByRule(owner, 'prune-skill-recast-window', 'prune-skill-swirl-proc', 364, true);
    owner.pruneConvertEle = Number(rx.auraEle) | 0; // Skill(): skillConvertEle=发生Swirl的元素，供转换E/C4追击元素标签
    return true;
  }

  /* ---- R-RX8：效果元素附着（TL_ELEM_APP） ---- */

  /** TL_ELEM_APP 索引（statusKey → 条目列表；懒构建一次） */
  _rxElemAppIndex() {
    if (this._rxElemAppCache !== undefined) return this._rxElemAppCache;
    this._rxElemAppCache = null;
    const table = (typeof TL_ELEM_APP !== 'undefined' && Array.isArray(TL_ELEM_APP)) ? TL_ELEM_APP : null;
    if (!table) {
      this._noteOnce('rx-elem-app-missing', 'info', '缺少 TL_ELEM_APP：效果元素附着周期 tick 未启用（请重新生成数据）', { noTime: true });
      return null;
    }
    const keys = (typeof TL_STATUS_KEYS !== 'undefined' && Array.isArray(TL_STATUS_KEYS)) ? TL_STATUS_KEYS : [];
    const byStatus = new Map();
    // v0.29：ownerless action_start 索引（char|anchorAction → [{entry,idx}]；无 owner 状态、按动作起手锚定）。
    const byOwnerless = new Map();
    let resolved = 0, noStatus = 0, unresolved = 0, dynAbsorb = 0, dynSkip = 0;
    let ownerless = 0, ownerlessScheduled = 0, ownerlessHit = 0, ownerlessMirror = 0;
    table.forEach((app, idx) => {
      if (!app || typeof app !== 'object') { unresolved++; return; }
      const os = app.ownerStatus;
      if (os === null || os === undefined) {
        noStatus++;                                                        // 被动/召唤物：天然无状态键（非失败）
        // v0.29：ownerless action_start 条目（ownerStatus 仍为 null；数据带 char/anchorAction/ownerlessAction）。
        if (String(app.ownerlessAction || '') === 'action_start') {
          const ch = String(app.char || '');
          const act = String(app.anchorAction || '');
          if (ch && act) {
            const k = ch + '|' + act;
            if (!byOwnerless.has(k)) byOwnerless.set(k, []);
            byOwnerless.get(k).push({ entry: app, idx });
            ownerless++;
            if (String(app.ownerlessApply || '') === 'hit') ownerlessHit++;
            else if (String(app.ownerlessApply || '') === 'mirror') ownerlessMirror++;   // v0.30：跨性别镜像登记（只登记不排）
            else ownerlessScheduled++;
          }
        }
        return;
      }
      const key = keys[Number(os)];
      if (!key) { unresolved++; return; }
      if (!byStatus.has(key)) byStatus.set(key, []);
      byStatus.get(key).push({ entry: app, idx });
      resolved++;
      // v0.25 / D20：动态元素条目计数（absorb = 按吸收策略动态取元素；skip = 无策略安全跳过）
      if (String(app.dynamic || '') === 'absorb') dynAbsorb++;
      else if (String(app.dynamic || '') === 'skip') dynSkip++;
    });
    this._rxElemAppCache = { byStatus, byOwnerless, resolved, noStatus, unresolved, total: table.length, dynAbsorb, dynSkip, ownerless, ownerlessScheduled, ownerlessHit, ownerlessMirror };
    this._noteOnce('rx-elem-app-stats', 'info',
      `TL_ELEM_APP：${resolved}/${table.length} 条绑定到已建模状态（无状态键 ${noStatus} 条、解析失败 ${unresolved} 条）` +
      `；ownerless action_start ${ownerless} 条（按动作起手排期 ${ownerlessScheduled} + 由动作 hit 的 hxd 覆盖 ${ownerlessHit} + 跨性别镜像登记 ${ownerlessMirror}；ownerStatus 仍为 null）` +
      `；动态吸收 ${dynAbsorb} 条、安全跳过 ${dynSkip} 条`, { noTime: true });
    return this._rxElemAppCache;
  }

  /** 动态吸收记录 key：`char|status|entryIdx`；token 失配即旧状态实例作废 */
  _rxAbsorbKey(charKey, statusKey, entryIdx) {
    return String(charKey) + '|' + String(statusKey) + '|' + (Number(entryIdx) | 0);
  }

  /** 当前敌人附着里按 absorbPriority 取第一个可得元素（TL_ELEMENTS 编号；0 = 没有可吸收元素）；只读 */
  _rxAbsorbPick(app) {
    const priority = Array.isArray(app && app.absorbPriority) ? app.absorbPriority : [];
    if (!this._rx || typeof tlRxAbsorbPick !== 'function') return 0;
    try { return Number(tlRxAbsorbPick(this._rx, this._frame, priority)) | 0; } catch (e) { return 0; }
  }

  /** 在给定帧做一次吸收检查；命中 → 固定元素（tickFromAbsorb 的条目同时开始排 DoT tick）。返回是否命中 */
  _rxAbsorbCheckNow(c, rec, app) {
    this.tlStats.rxAbsorbChecks = (this.tlStats.rxAbsorbChecks | 0) + 1;
    rec.checks = (rec.checks | 0) + 1;
    if (rec.element > 0) return true;
    const ele = this._rxAbsorbPick(app);
    if (!(ele > 0)) return false;
    rec.element = ele;
    this.tlStats.rxAbsorbHits = (this.tlStats.rxAbsorbHits | 0) + 1;
    if (app && app.absorbTickFromAbsorb) {
      const useList = this._rxHasTickList(app) && String(app.tickReference || '') === 'absorb_start';
      if (useList) {
        // v0.26 / Q108：琳妮特 Vivid Shot 用审计后的 absorb_start 偏移列表（[149,283,417,551,685] 相对吸收帧）。
        // 吸收成功才排；之后不再按 period 续排；末跳/飞行命中由 _rxTickGateAllowed 的到期宽限放行。
        const entry = c.statuses.get(String(rec.statusKey));
        if (entry && (Number(entry.token) | 0) === (Number(rec.token) | 0)) {
          this._rxScheduleTickList(c, rec.statusKey, rec.token, rec.entryIdx, app, entry, this._frame);
        }
      } else {
        // 旧数据（无 tickOffsets）：首跳 = 吸收帧 + firstOffsetFrames，之后 _onRxElemApp 按 periodFrames 续排；
        // 与 gcsim bogglecatbox.go absorbRoutine 内 `Tasks.Add(..., burstVividInterval)` 一致。
        const first = Math.max(0, Math.trunc(Number(app.firstOffsetFrames) || 0));
        this._schedule(this._frame + first, 'rxElemApp', {
          charKey: c.key, statusKey: rec.statusKey, token: rec.token, entryIdx: rec.entryIdx,
        });
      }
    }
    return true;
  }

  /** 排期第 k 次吸收检查（状态实例开始帧 + checkStart + k*interval） */
  _rxScheduleAbsorbCheck(c, rec, app, k) {
    const start = Math.max(0, Math.trunc(Number(app.absorbCheckStartFrames) || 0));
    const interval = Math.max(1, Math.trunc(Number(app.absorbCheckIntervalFrames) || 18));
    this._schedule(rec.startFrame + start + (k | 0) * interval, 'rxAbsorbCheck', {
      charKey: rec.charKey, statusKey: rec.statusKey, token: rec.token, entryIdx: rec.entryIdx, k: k | 0,
    });
  }

  /** 开始一个动态吸收状态实例：登记记录 + 立即/排期吸收检查；tickFromAbsorb 条目等吸收成功后才排 tick */
  _rxBeginAbsorb(c, statusKey, token, entryIdx, app) {
    if (!this._rxAbsorb) this._rxAbsorb = new Map();
    const key = this._rxAbsorbKey(c.key, statusKey, entryIdx);
    const rec = {
      token: token | 0, entryIdx: entryIdx | 0, statusKey: String(statusKey), charKey: c.key,
      element: 0, checks: 0, startFrame: this._frame,
    };
    this._rxAbsorb.set(key, rec);
    const count = Math.max(1, Math.trunc(Number(app.absorbCheckCount) || 1));
    const start = Math.max(0, Math.trunc(Number(app.absorbCheckStartFrames) || 0));
    if (start <= 0) {
      // 状态开始帧立即检查（万叶 Q：burstHitmark-1 = 状态开始帧，先于 82 帧的初始斩击；琳妮特：出厂即检查）
      if (!this._rxAbsorbCheckNow(c, rec, app) && count > 1) this._rxScheduleAbsorbCheck(c, rec, app, 1);
    } else {
      this._rxScheduleAbsorbCheck(c, rec, app, 0);
    }
    // 注：万叶 Q 等非 tickFromAbsorb 条目的 tick 不再在这里排 —— 统一由 _rxOnEffectAdded → _rxScheduleEntryTicks 排
    // （tick 列表按审计偏移；旧数据按 first+period），避免与列表排期重复。
  }

  /** 吸收检查事件：token/状态失配即作废；命中后不再排期；未命中则续排下一次（到 absorbCheckCount 为止） */
  _onRxAbsorbCheck(data) {
    const d = data || {};
    const c = this._charOf(d.charKey);
    if (!c || !this._rx || typeof tlRxAbsorbPick !== 'function') return;
    const statusKey = String(d.statusKey || '');
    const token = Number(d.token) | 0;
    const entryIdx = Number(d.entryIdx) | 0;
    const rec = this._rxAbsorb ? this._rxAbsorb.get(this._rxAbsorbKey(c.key, statusKey, entryIdx)) : null;
    if (!rec || (rec.token | 0) !== token || rec.element > 0) return;
    const entry = c.statuses.get(statusKey);
    if (!entry || (Number(entry.token) | 0) !== token) return;
    if (!this._statusActive(c, statusKey)) return;
    const table = (typeof TL_ELEM_APP !== 'undefined' && Array.isArray(TL_ELEM_APP)) ? TL_ELEM_APP : null;
    const app = table ? table[entryIdx] : null;
    if (!app || typeof app !== 'object' || String(app.dynamic || '') !== 'absorb') return;
    if (this._rxAbsorbCheckNow(c, rec, app)) return;
    const count = Math.max(1, Math.trunc(Number(app.absorbCheckCount) || 1));
    const k = Math.trunc(Number(d.k) || 0);
    if (k + 1 < count) this._rxScheduleAbsorbCheck(c, rec, app, k + 1);
  }

  /** 是否带可消费的 tick 偏移列表（v0.26 / Q108：periodic + tickOffsets 非空） */
  _rxHasTickList(app) {
    if (!app || typeof app !== 'object') return false;
    if (String(app.trigger || '') !== 'periodic') return false;
    return Array.isArray(app.tickOffsets) && app.tickOffsets.length > 0;
  }

  /**
   * v0.26 / Q108：action_start tick 列表排期（动作起手帧 + offset；世界级任务，登记 rec.worldEvents 以便 R-H4/释放前打断作废）。
   * 只在本动作的 effects 确实添加该 tick 列表的 owner 状态、且 app.tickAction === 动作族（burst/dash/skill…）时排期：
   *  - 瑶瑶 Q「Radish (Burst)」/ 梦见月 Q「Munen Shockwave」的 owner gadget 状态也被普攻/重击/战技添加，
   *    不按 tickAction 归属会让普攻也触发 burst 的 tick 列表（旧数据 period=2 更会无限每 2 帧附着）；
   *  - tickAction 缺失（旧数据/数据缺口）→ 不排期、不退回旧 period 排期（安全，写一次 Note）。
   */
  _rxScheduleActionTicks(c, rec, v) {
    if (!c || !rec || !this._rxReady()) return;
    const table = (typeof TL_ELEM_APP !== 'undefined' && Array.isArray(TL_ELEM_APP)) ? TL_ELEM_APP : null;
    if (!table || !table.length) return;
    const index = this._rxElemAppIndex();
    if (!index) return;
    const action = String(rec.a || '');
    // v0.29：ownerless action_start（无 owner 状态）→ 与下方 owner 状态 branch 相互独立；无 ef 门槛，按 char+anchorAction 匹配。
    this._rxScheduleOwnerlessActionTicks(c, rec, index, action);
    const efKeys = new Set();
    for (const ef of (v && v.ef) || []) {
      if (!Array.isArray(ef)) continue;
      const key = this._statusKeyOf(ef);
      if (key) efKeys.add(key);
    }
    if (!efKeys.size) return;
    for (const key of efKeys) {
      const list = index.byStatus.get(key);
      if (!list || !list.length) continue;
      for (const it of list) {
        const app = it.entry;
        if (!app || typeof app !== 'object') continue;
        if (!this._rxHasTickList(app)) continue;
        if (String(app.tickReference || '') !== 'action_start') continue;
        if (String(app.dynamic || '') === 'skip') continue;
        const tickAction = String(app.tickAction || '');
        if (!tickAction) {
          this._noteOnce('rx-action-tick-missing|' + it.idx, 'info',
            `TL_ELEM_APP#${it.idx} 为 action_start tick 列表但缺 tick_action（数据缺口）：不排期且不退回旧 period 排期`, { noTime: true });
          continue;
        }
        if (tickAction !== action) continue;
        for (const raw of app.tickOffsets) {
          const off = Math.round(Number(raw));
          if (!isFinite(off) || off < 0) continue;
          const ev = this._schedule(Math.max(this._frame, this._holdEventFrame(rec, off, 'rx')), 'rxElemApp', {
            charKey: c.key, statusKey: key, token: 0, entryIdx: it.idx,
            tickList: true, tickRef: 'action_start', tickAction,
          });
          if (Array.isArray(rec.worldEvents)) rec.worldEvents.push(ev);
        }
      }
    }
  }

  /**
   * v0.29：ownerless action_start 条目排期（无 owner 状态；数据字段 ownerlessAction='action_start' + char + anchorAction +
   * anchorTickOffsets / anchorTickOffsetsByHold + ownerlessApply）。
   *  - 只在动作确实起手（_startAction 已通过全部门槛）且 rec.a === anchorAction、角色匹配（编辑器名/name/def.n/gk）时排；
   *  - 帧 = max(当前帧, rec.startFrame + queueFrame(off) + holdShift) = _holdEventFrame(rec, off, 'rx')；非最大档（tap 且
   *    hold 时长 < hold=1 entry，如千织 E 0.5s：shift=11）整体后移（60→71 = press+60+shift，等价 spawn@P+19+shift+41）；
   *  - 登记 rec.worldEvents：非自然结束且首个命中/效果尚未释放时由 _endAction 作废（与 effectAdd 同口径）；
   *  - ownerlessApply='hit'：动作 hit 的 hxd 已结算同一附着（神里 Bloom/Cutting、莫娜 Explode）→ 只登记不排 tick，
   *    避免与 hit 共用 icdIdx 重复施加/改写 ICD 序列；数据计数见 TL_META.stats.reactions.elemApp.ownerless*；
   *  - holdTier 在 anchorTickOffsetsByHold 中缺档 → 不排期并写一次 info Note（不猜）。
   */
  _rxScheduleOwnerlessActionTicks(c, rec, index, action) {
    const by = index && index.byOwnerless;
    if (!by || !by.size) return;
    const names = [];
    for (const nm of [c.key, c.name, c.def && c.def.n, c.def && c.def.gk]) {
      const s = nm === null || nm === undefined ? '' : String(nm);
      if (s && names.indexOf(s) < 0) names.push(s);
    }
    const seen = new Set();
    for (const nm of names) {
      const list = by.get(nm + '|' + action);
      if (!list || !list.length) continue;
      for (const it of list) {
        if (!it || seen.has(it.idx)) continue;
        seen.add(it.idx);
        const app = it.entry;
        if (!app || typeof app !== 'object') continue;
        if (String(app.dynamic || '') === 'skip') continue;
        if (String(app.ownerlessApply || '') === 'hit') continue;      // 由动作 hit 的 hxd 结算，不重复排 tick
        if (String(app.ownerlessApply || '') === 'mirror') continue;   // v0.30：跨性别镜像行只登记不排（编辑器单角色采用另一性别动作帧，避免同一次普攻双计）
        // v0.30：anchorAction='attack' 的条目只在指定普攻段（anchorNormalIndex，1 基，= TL_ACTIONS ni）起手时排；
        // 如旅行者 A1/A4 仅在 N5 起手（NormalCounter==NormalHitNum-1）由 Attack() 末尾 c.a1()/c.a4() 触发，N1..N4 不排。
        if (action === 'attack') {
          const wantNi = Number(app.anchorNormalIndex) | 0;
          if (!(wantNi >= 1)) continue;
          if ((Number(rec.ni) | 0) !== wantNi) continue;
        }
        const tier = Number(rec.holdTier) | 0;
        const offs = this._rxOwnerlessOffsets(app, tier);
        if (!offs || !offs.length) {
          this._noteOnce('rx-ownerless-hold-missing|' + it.idx + '|' + tier, 'info',
            `TL_ELEM_APP#${it.idx} ownerless 条目在 holdTier=${tier} 无对应偏移（不猜、不排期）`, { noTime: true });
          continue;
        }
        for (const raw of offs) {
          const off = Math.round(Number(raw));
          if (!isFinite(off) || off < 0) continue;
          const ev = this._schedule(Math.max(this._frame, this._holdEventFrame(rec, off, 'rx')), 'rxElemApp', {
            charKey: c.key, statusKey: '', token: 0, entryIdx: it.idx,
            tickList: true, tickRef: 'action_start', tickAction: action,
          });
          if (Array.isArray(rec.worldEvents)) rec.worldEvents.push(ev);
        }
      }
    }
  }

  /** v0.29：ownerless 偏移选择（holdTier 分档优先；无分档时用 anchorTickOffsets）。缺档返回 null（不猜）。 */
  _rxOwnerlessOffsets(app, holdTier) {
    if (!app || typeof app !== 'object') return null;
    const byHold = app.anchorTickOffsetsByHold;
    if (byHold && typeof byHold === 'object') {
      const arr = byHold[String(Number(holdTier) | 0)];
      return Array.isArray(arr) && arr.length ? arr : null;
    }
    return Array.isArray(app.anchorTickOffsets) && app.anchorTickOffsets.length ? app.anchorTickOffsets : null;
  }

  /**
   * 排一条 tick 列表（baseFrame + offsets）。entry 记录 rxTickMaxFrame / rxTickGateKind：
   *  - 普通：gate = 状态实例 token；末跳 offset==duration 与飞行命中 offset>duration 在自然到期后按 gate 宽限放行；
   *  - 刷新链（白朮护盾 tickAnchorOffsets）：gate = chainKey（首实例 token），刷新实例继承 chainKey，最后一次到期锚点
   *    正好等于链尾 rxTickChainEnd 时登记宽限 → 链尾 tick（expiry anchor + delta）可结算。
   */
  _rxScheduleTickList(c, statusKey, token, entryIdx, app, entry, baseFrame, offsOverride) {
    // v0.29 / 菲谢尔 recast：offsOverride 给定时按新基偏移列表排（相对 baseFrame；重锚用）；否则用数据 tickOffsets。
    const offs = Array.isArray(offsOverride) ? offsOverride : ((app && Array.isArray(app.tickOffsets)) ? app.tickOffsets : []);
    const base = Math.round(Number(baseFrame === undefined || baseFrame === null ? this._frame : baseFrame) || 0);
    const chain = !!(entry && entry.rxTickGateKind === 'chain' && (Number(entry.rxTickChainKey) | 0) > 0);
    const gate = chain ? (Number(entry.rxTickChainKey) | 0) : (Number(token) | 0);
    // v0.29：tick 事件携带 epoch（entry.rxTickEpoch）；重锚时 bump epoch → 旧 tick 在 _rxTickGateAllowed 作废。
    const tickEpoch = (entry && (Number(entry.rxTickEpoch) | 0)) || 0;
    let maxF = 0;
    for (const raw of offs) {
      const off = Math.round(Number(raw));
      if (!isFinite(off) || off < 0) continue;
      const f = base + off;
      if (f > maxF) maxF = f;
      this._schedule(f, 'rxElemApp', {
        charKey: c.key, statusKey: String(statusKey), token: Number(token) | 0, entryIdx: Number(entryIdx) | 0,
        tickList: true, tickRef: String(app.tickReference || 'status_start'), gateKey: gate, tickEpoch,
      });
    }
    if (entry && (Number(entry.token) | 0) === (Number(token) | 0)) {
      entry.rxTickMaxFrame = Math.max(Number(entry.rxTickMaxFrame) || 0, maxF);
      if (!entry.rxTickGateKind) entry.rxTickGateKind = 'token';
    }
    // v0.26 / Q108：tickCountKind='dynamic' 行的 tick 列表只是**基线**、不是上限（extract 明确：白燧 [59..413] 7 帧、
    // 玛薇卡战意 [120..720] 6 帧，真实次数由 NS 点数/规则移除/状态重加门控；C1 等可更多）。列表末尾之后按 periodFrames
    // 续排，直到 gate 失效（提前移除/重加旧 token 作废/自然到期后不续）。action_start 动态行（梦见月 Munen、莫娜 A1）
    // 不续排：其世界级 tick 没有单一状态门控（月桂/零余果链是固定个数）。
    const periodDyn = Math.trunc(Number(app.periodFrames) || 0);
    if (periodDyn > 0 && String(app.tickCountKind || '') === 'dynamic' && !chain
        && String(app.tickReference || 'status_start') === 'status_start') {
      let lastOff = -1;
      for (const raw of offs) {
        const off = Math.round(Number(raw));
        if (isFinite(off) && off > lastOff) lastOff = off;
      }
      if (lastOff >= 0) {
        this._schedule(base + lastOff + periodDyn, 'rxElemApp', {
          charKey: c.key, statusKey: String(statusKey), token: Number(token) | 0, entryIdx: Number(entryIdx) | 0,
          tickList: true, tickRef: 'status_start', gateKey: gate, tickContinue: true, tickEpoch,
        });
      }
    }
  }

  /**
   * 为一条 TL_ELEM_APP 条目排 tick（v0.26 / Q108）：
   *  - periodic + tickOffsets + status_start：按审计列表排每个命中帧（含末跳）；白朮护盾刷新链首实例排全量、后续刷新继承 chainKey；
   *  - periodic + tickOffsets + absorb_start：等吸收成功后在 _rxAbsorbCheckNow 排（此处不排）；
   *  - periodic + tickOffsets + action_start：由 _startAction → _rxScheduleActionTicks 按 tickAction 排（此处不排，也不退回旧 period）；
   *  - 旧数据（无 tickOffsets）/ 非 periodic：完全保留旧行为（状态开始 + firstOffsetFrames，periodic 由 _onRxElemApp 按 periodFrames 续排）。
   */
  _rxScheduleEntryTicks(c, statusKey, token, entryIdx, app, entry, prevEntry) {
    if (!app || typeof app !== 'object') return;
    const hasList = this._rxHasTickList(app);
    const ref = String(app.tickReference || 'status_start');
    if (hasList && ref === 'action_start') return;
    if (!hasList) {
      const first = Math.max(0, Math.trunc(Number(app.firstOffsetFrames) || 0));
      this._schedule(this._frame + first, 'rxElemApp', {
        charKey: c.key, statusKey: String(statusKey), token: token | 0, entryIdx: entryIdx | 0,
      });
      return;
    }
    if (ref === 'absorb_start') return;
    if (Array.isArray(app.tickAnchorOffsets) && app.tickAnchorOffsets.length) {
      const prevActive = !!prevEntry && (prevEntry.endFrame === null || prevEntry.endFrame > this._frame);
      if (prevActive && (Number(prevEntry.rxTickChainKey) | 0) > 0) {
        // 刷新：继承链（初始实例已排全部 tick；刷新不重排、不重置 token 约束）
        entry.rxTickChainKey = Number(prevEntry.rxTickChainKey) | 0;
        entry.rxTickChainStart = Number(prevEntry.rxTickChainStart) || 0;
        entry.rxTickChainEnd = Number(prevEntry.rxTickChainEnd) || 0;
        entry.rxTickMaxFrame = Number(prevEntry.rxTickMaxFrame) || 0;
        entry.rxTickGateKind = 'chain';
        return;
      }
      const anchors = app.tickAnchorOffsets.map((x) => Math.round(Number(x))).filter((x) => isFinite(x) && x >= 0);
      entry.rxTickChainKey = token | 0;
      entry.rxTickChainStart = this._frame;
      entry.rxTickChainEnd = this._frame + (anchors.length ? Math.max.apply(null, anchors) : 0);
      entry.rxTickGateKind = 'chain';
    }
    this._rxScheduleTickList(c, statusKey, token, entryIdx, app, entry, this._frame);
  }

  /**
   * tick 列表 gate 判定（v0.26 / Q108）。返回 { ok, endFrame }；endFrame 供诊断计数（== / > 到期帧）。
   *  - 状态实例仍存在：普通条目 gate == 当前 token；刷新链 gate == 当前 chainKey；允许 frame <= 到期帧（inclusive 末跳），
   *    以及到期帧之后到 rxTickMaxFrame 的飞行命中；
   *  - 状态实例已自然到期：查 _rxExpiredTicks（只有自然到期登记、提前移除/刷新不登记）；frame <= maxFrame 放行；
   *  - 状态被刷新/提前移除（entry 存在但 token/chainKey 不匹配，或 entry 不存在且无到期记录）→ 作废。
   */
  _rxTickGateAllowed(c, statusKey, gate, entry, tickEpoch) {
    // v0.29 / 菲谢尔 recast tick 重锚：事件带 epoch；与实例当前 rxTickEpoch 不同 → 旧基 tick 作废（entry 存在时）。
    // 其它角色/状态从不写 rxTickEpoch、事件 tickEpoch=0 → 与原逻辑逐帧等价。
    const ep = (tickEpoch === undefined || tickEpoch === null) ? 0 : (Number(tickEpoch) | 0);
    if (entry) {
      if (ep !== (Number(entry.rxTickEpoch) | 0)) return { ok: false, endFrame: null };
      if (entry.rxTickGateKind === 'chain') {
        if ((Number(entry.rxTickChainKey) | 0) !== gate) return { ok: false, endFrame: null };
      } else if ((Number(entry.token) | 0) !== gate) {
        return { ok: false, endFrame: null };
      }
      const endFrame = (entry.endFrame === null || entry.endFrame === undefined) ? null : Number(entry.endFrame);
      if (endFrame === null) return { ok: true, endFrame: null };
      if (this._frame <= endFrame) return { ok: true, endFrame };
      const maxF = Number(entry.rxTickMaxFrame);
      if (isFinite(maxF) && this._frame <= maxF) return { ok: true, endFrame };
      return { ok: false, endFrame: null };
    }
    const ex = this._rxExpiredTicks ? this._rxExpiredTicks.get(gate) : null;
    if (!ex || ex.charKey !== c.key || ex.statusKey !== statusKey) return { ok: false, endFrame: null };
    if (ep !== (Number(ex.tickEpoch) | 0)) return { ok: false, endFrame: null };
    if (this._frame > ex.maxFrame) return { ok: false, endFrame: null };
    if (this._frame >= ex.maxFrame) this._rxExpiredTicks.delete(gate);
    return { ok: true, endFrame: Number(ex.endFrame) };
  }

  /** 状态施加/刷新后登记周期 tick（token = 状态实例 token；刷新/移除后旧 tick 自动失配；tick 列表按审计偏移排期） */
  _rxOnEffectAdded(c, statusKey, entry, prevEntry, recA) {
    if (!c || !statusKey || !this._rxReady()) return;
    const index = this._rxElemAppIndex();
    if (!index) return;
    const list = index.byStatus.get(String(statusKey));
    if (!list || !list.length) return;
    const token = Number(entry && entry.token) | 0;
    const actionHint = String(recA || '');
    for (const it of list) {
      const app = it.entry;
      if (!app) continue;
      // v0.26 / Q108：同一状态被多个动作添加时按 tickActionHint 筛 tick 列表（oz-active：burst→Oz (Burst) [79..610]、
      // skill→Oz (Skill) [74..605]）；只筛 tick 列表条目，非 periodic/无 hint 的条目（on_reaction 等）保持旧行为。
      if (actionHint && this._rxHasTickList(app)) {
        const h = String(app.tickActionHint || '');
        if (h && h !== actionHint) continue;
      }
      const dyn = String(app.dynamic || '');
      if (dyn === 'skip') {
        // 动态元素但无吸收策略：安全跳过，绝不按占位元素附着
        this.tlStats.rxDynamicSkipped = (this.tlStats.rxDynamicSkipped | 0) + 1;
        this._noteOnce('rx-dynamic-skip|' + it.idx, 'info',
          `TL_ELEM_APP#${it.idx} 为动态元素条目但无吸收策略，已安全跳过（不按占位元素附着）`, { noTime: true });
        continue;
      }
      if (dyn === 'absorb') {
        // v0.25 / D20：动态吸收（Kazuha Q / Lynette BogglecatBox）；元素在首次可吸收时点固定，不从 app.element 取
        this._rxBeginAbsorb(c, String(statusKey), token, it.idx, app);
        // 万叶 Q（固定绝对时点）/ 旧数据：tick 在状态开始排期；琳妮特（absorbTickFromAbsorb）：等吸收成功后在 _rxAbsorbCheckNow 排。
        if (!app.absorbTickFromAbsorb) this._rxScheduleEntryTicks(c, String(statusKey), token, it.idx, app, entry, prevEntry);
        continue;
      }
      this._rxScheduleEntryTicks(c, String(statusKey), token, it.idx, app, entry, prevEntry);
    }
  }

  _onRxElemApp(data) {
    const d = data || {};
    const c = this._charOf(d.charKey);
    if (!c) return;
    const table = (typeof TL_ELEM_APP !== 'undefined' && Array.isArray(TL_ELEM_APP)) ? TL_ELEM_APP : null;
    const app = table ? table[Number(d.entryIdx) | 0] : null;
    if (!app || typeof app !== 'object') return;
    const statusKey = String(d.statusKey || '');
    const token = Number(d.token) | 0;
    const tickList = !!d.tickList;
    const tickRef = tickList ? String(d.tickRef || app.tickReference || 'status_start') : '';
    const entry = c.statuses.get(statusKey);
    let tickEndFrame = null;
    if (tickList && tickRef === 'action_start') {
      // 动作起手基准：世界级队列任务（已登记 rec.worldEvents；R-H4/首个命中效果释放前被打断时由 _endAction 作废）；
      // 不绑定 owner 状态实例（瑶瑶月桂/梦见月零余果是多装置链，tick 早于最后一个 gadget 状态出现）。
      // v0.29：ownerless 条目（statusKey=''、entry 不存在）同样走本分支：tickList+action_start 已带齐，不需要 entry/token，
      // 也不得落入下方旧 token 分支；_rxApplyElement 只依赖 charKey/element/icd/durability，因此正常施加。
    } else if (tickList) {
      const g = this._rxTickGateAllowed(c, statusKey, Number(d.gateKey) | 0, entry, d.tickEpoch);
      if (!g.ok) return;
      tickEndFrame = g.endFrame;
    } else {
      // 旧数据 / 旧逻辑：严格 token + 独占到期帧（与 v0.25 行为逐帧一致）
      if (!entry || (Number(entry.token) | 0) !== token) return;   // 状态已被刷新/移除 → 旧 tick 作废
      if (!this._statusActive(c, statusKey)) return;
    }
    const dyn = String(app.dynamic || '');
    if (dyn === 'skip') return;                                   // 无策略动态条目：不施加
    let element = Number(app.element) | 0;
    if (dyn === 'absorb') {
      // 动态吸收条目：只施加「已吸收并固定」的元素；未吸收时跳过本次（如万叶 Q 只保留 anemo 部分）。
      const rec = this._rxAbsorb ? this._rxAbsorb.get(this._rxAbsorbKey(c.key, statusKey, Number(d.entryIdx) | 0)) : null;
      if (!rec || (rec.token | 0) !== token || !(rec.element > 0)) {
        this.tlStats.rxDynamicSkipped = (this.tlStats.rxDynamicSkipped | 0) + 1;
        if (tickList) return;                                     // 列表已预排后续 tick，不续排
        const period0 = Math.trunc(Number(app.periodFrames) || 0);
        if (String(app.trigger || '') === 'periodic' && period0 > 0) {
          this._schedule(this._frame + period0, 'rxElemApp', {
            charKey: c.key, statusKey, token, entryIdx: d.entryIdx,
          });
        }
        return;
      }
      element = rec.element;
    } else if (!(element > 0)) {
      return;
    }
    this.tlStats.rxEffectTicks = (this.tlStats.rxEffectTicks | 0) + 1;
    if (tickList && tickEndFrame !== null) {
      // 诊断：末跳（命中帧 == 到期帧）与飞行命中（命中帧 > 到期帧，base==dur + travel）
      if (this._frame >= tickEndFrame) this.tlStats.rxTicksAtEnd = (this.tlStats.rxTicksAtEnd | 0) + 1;
      if (this._frame > tickEndFrame) this.tlStats.rxTicksAfterEnd = (this.tlStats.rxTicksAfterEnd | 0) + 1;
    }
    if (tickList && tickRef === 'action_start') this.tlStats.rxActionTicks = (this.tlStats.rxActionTicks | 0) + 1;
    const hits = Math.max(1, Math.trunc(Number(app.hitsPerTrigger) || 1));
    for (let i = 0; i < hits; i++) {
      const res = this._rxApplyElement({
        frame: this._frame, element,
        durability: Number(app.durability) || 25,
        icdIdx: (app.icdIdx === null || app.icdIdx === undefined) ? undefined : app.icdIdx,
        appliesElement: true, charKey: c.key, source: 'effect',
      });
      // v0.43-5 / A8：布伦妮 burst DoT（ownerStatus=prune-burst）真实触发 Swirl → asc.go A1 QueueAttack(+45f)。
      if (res) this._rulePruneOnBurstDotSwirl(c, statusKey, res);
    }
    if (!tickList) {
      // 旧数据 / 旧逻辑：periodic 按 periodFrames 续排（tick 列表已预排，不再续排）
      const period = Math.trunc(Number(app.periodFrames) || 0);
      if (String(app.trigger || '') === 'periodic' && period > 0) {
        this._schedule(this._frame + period, 'rxElemApp', {
          charKey: c.key, statusKey, token, entryIdx: d.entryIdx,
        });
      }
    } else if (d.tickContinue) {
      // v0.26 / Q108：dynamic 行基线列表之后按 periodFrames 续排（下一次到帧时再走 gate 判定；失效则自然停止）
      const periodC = Math.trunc(Number(app.periodFrames) || 0);
      if (periodC > 0) {
        this._schedule(this._frame + periodC, 'rxElemApp', {
          charKey: c.key, statusKey, token, entryIdx: d.entryIdx,
          tickList: true, tickRef: 'status_start', gateKey: Number(d.gateKey) | 0, tickContinue: true,
        });
      }
    }
  }

  /* ---- R-RX6：TL_RX_MECH 规则表驱动 ---- */

  /** 规则表索引（char → [{rule, idx}]；懒构建一次） */
  _rxMechIndex() {
    if (this._rxMechCache !== undefined) return this._rxMechCache;
    this._rxMechCache = null;
    const table = (typeof TL_RX_MECH !== 'undefined' && Array.isArray(TL_RX_MECH)) ? TL_RX_MECH : null;
    if (!table) {
      this._noteOnce('rx-mech-missing', 'info',
        '缺少 TL_RX_MECH：元素反应只发事件、不驱动状态/资源/粒子/CD（请重新生成数据）', { noTime: true });
      return null;
    }
    const byChar = new Map();
    table.forEach((rule, idx) => {
      if (!rule || typeof rule !== 'object') return;
      const name = String(rule.char || '');
      if (!name) return;
      if (!byChar.has(name)) byChar.set(name, []);
      byChar.get(name).push({ rule, idx });
    });
    this._rxMechCache = { byChar, total: table.length, chars: byChar.size };
    this.tlStats.rxMechSkipped.totalRules = table.length;
    return this._rxMechCache;
  }

  /** 规则角色名 → 在队角色（英文 gk / 中文名 / 编辑器 key 全兼容；防御式，找不到返回 null） */
  _rxResolveRuleChar(name) {
    const raw = String(name || '');
    if (!raw) return null;
    const direct = this._charOf(raw);
    if (direct) return direct;
    const low = raw.toLowerCase();
    for (const c of this.chars) {
      const def = c.def || ((typeof TL_CHARS !== 'undefined' && TL_CHARS) ? TL_CHARS[c.key] : null);
      if (!def) continue;
      if (String(def.gk || '') === raw || String(def.n || '') === raw) return c;
      if (String(def.en || '').toLowerCase() === low) return c;
    }
    return null;
  }

  /** 一次反应事件 → 按 char 索引遍历规则表（只处理在队角色；data 缺失已由 _rxMechIndex 诊断一次） */
  _rxApplyMech(payload) {
    const index = this._rxMechIndex();
    if (!index || !payload) return;
    for (const c of this.chars) {
      const list = index.byChar.get(c.key) || index.byChar.get(c.name);
      if (!list || !list.length) continue;
      for (const item of list) this._rxEvalRule(item, c, payload);
    }
  }

  _rxRuleMatches(rule, events) {
    const list = Array.isArray(rule && rule.events) ? rule.events : [];
    if (!list.length || !Array.isArray(events) || !events.length) return false;
    for (const e of list) {
      const v = String(e || '');
      if (v && events.indexOf(v) >= 0) return true;
    }
    return false;
  }

  _rxRuleIcdFrames(rule) {
    let v = rule ? rule.icdFrames : null;
    if (v === undefined || v === null) v = rule && rule.params ? rule.params.icd_frames : null;
    const n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  /** 状态 token 是否在状态字典里存在（'nightsoul-blessing' 这类后缀 token 也能匹配） */
  _rxStatusTokenKnown(tok) {
    if (!this._rxStatusTokenKnownCache) this._rxStatusTokenKnownCache = new Map();
    if (this._rxStatusTokenKnownCache.has(tok)) return this._rxStatusTokenKnownCache.get(tok);
    let ok = false;
    for (const k of this._statusKeyIndex.keys()) {
      if (k === tok || k.indexOf(tok) >= 0) { ok = true; break; }
    }
    this._rxStatusTokenKnownCache.set(tok, ok);
    return ok;
  }

  /** 状态 token 检查：'active' | 'inactive' | 'unknown'（未知 token → 规则跳过并计数一次诊断） */
  _rxStatusTokenState(c, tok) {
    const raw = String(tok || '');
    if (!raw) return 'unknown';
    if (this._statusActive(c, raw)) return 'active';
    if (!this._rxStatusTokenKnown(raw)) return 'unknown';
    for (const k of c.statuses.keys()) {
      if (k === raw || k.indexOf(raw) >= 0) {
        if (this._statusActive(c, k)) return 'active';
      }
    }
    return 'inactive';
  }

  /**
   * 规则前置条件（R-RX6 简化门控）：只支持少量已知 token（requires_status / nightsoul-blessing /
   * zibai-skill / requires_active_character_trigger / requires_active_attacker / requires_self_trigger /
   * requires_enemy*）；其余无法解析的 requires_* → 跳过并计数一次诊断。
   */
  _rxPrecondition(rule, c, payload) {
    const p = (rule && rule.params && typeof rule.params === 'object') ? rule.params : {};
    const tokens = [];
    if (typeof p.requires_status === 'string') tokens.push(p.requires_status);
    if (typeof p.requires_triggerer_status === 'string') tokens.push(p.requires_triggerer_status);
    if (p.requires_nightsoul_blessing) tokens.push('nightsoul-blessing');
    for (const tok of tokens) {
      const state = this._rxStatusTokenState(c, tok);
      if (state === 'unknown') return { ok: false, kind: 'unknown', reason: 'status:' + tok };
      if (state !== 'active') return { ok: false, kind: 'status', reason: 'status:' + tok };
    }
    // 触发者必须在场 / 前台（与 rule.onField 同口径的 params 写法）
    if (p.requires_active_character_trigger || p.requires_active_attacker) {
      if (!payload.char || payload.char !== this.foreground) return { ok: false, kind: 'onfield' };
    }
    // 必须由规则角色本人触发
    if (p.requires_self_trigger && payload.char !== c.key) return { ok: false, kind: 'self' };
    // 敌人相关要求：本引擎反应恒发生在敌人身上（hitEnemy 门控等价恒真）
    const KNOWN = {
      requires_enemy: 1, requires_enemy_target: 1,
      requires_active_character_trigger: 1, requires_active_attacker: 1, requires_self_trigger: 1,
      requires_nightsoul_blessing: 1, requires_status: 1, requires_triggerer_status: 1,
    };
    const unknown = [];
    for (const k of Object.keys(p)) {
      if (k.indexOf('requires_') !== 0 || KNOWN[k]) continue;
      const v = p[k];
      if (v === false || v === null || v === undefined) continue;
      if (Array.isArray(v) ? !v.length : (typeof v === 'string' && !v.trim())) continue;
      unknown.push(k);
    }
    if (unknown.length) return { ok: false, kind: 'unknown', reason: unknown.join('、') };
    return { ok: true };
  }

  /** 规则数值：显式键优先；energy 类再按键名兜底（兼容 cyno_energy_when_other_triggers 这类数据键） */
  _rxRuleAmount(p, keys) {
    for (const k of keys) {
      const n = Number(p[k]);
      if (isFinite(n) && n > 0) return n;
    }
    for (const k of Object.keys(p)) {
      if (!/energy/i.test(k)) continue;
      if (/frame|ratio|icd|per_|bonus_|_mul|max_/i.test(k)) continue;
      const n = Number(p[k]);
      if (isFinite(n) && n > 0) return n;
    }
    return 0;
  }

  /** 能量接收者解析（rule.char / 前台 / 全队 / 指定角色；exclude_self 近似） */
  _rxRecipients(c, p, payload) {
    const out = [];
    const add = (t) => { if (t && out.indexOf(t) < 0) out.push(t); };
    const rec = (p.recipient === undefined || p.recipient === null) ? '' : String(p.recipient).trim().toLowerCase();
    let mode = 'self';
    if (rec) {
      if (/party|team|all|全队|队伍/.test(rec)) mode = 'all';
      else if (/trigger|active|foreground|前台|当前/.test(rec)) mode = 'trigger';
      else if (/self|owner|自身/.test(rec)) mode = 'self';
      else mode = 'named';
    }
    if (mode === 'all') {
      for (const t of this.chars) add(t);
    } else if (mode === 'trigger') {
      add(this._charOf(payload.char) || this.chars[this._foregroundSlot]);
    } else if (mode === 'named') {
      add(this._rxResolveRuleChar(rec) || this._charOf(rec) || c);
    } else {
      add(c);
    }
    if (p.exclude_self || p.excludes_self) {
      const i = out.indexOf(c);
      if (i >= 0) out.splice(i, 1);
      if (!out.length) {
        const trig = this._charOf(payload.char);
        if (trig && trig !== c) add(trig);
        else add(this.chars[this._foregroundSlot]);
        const j = out.indexOf(c);
        if (j >= 0) out.splice(j, 1);
      }
    }
    return out;
  }

  _rxGainEnergy(c, amount, cause) {
    if (!c || !(amount > 0)) return 0;
    const before = c.energy;
    c.energy = tlCoreClamp(before + amount, 0, c.energyMax);
    const delta = c.energy - before;
    if (Math.abs(delta) > 1e-9) {
      this.rec.emit('EnergyChange', this._ms, { char: c.key, tMs: this._ms, delta, reason: cause || 'reaction' });
    }
    return delta;
  }

  /** params.nightsoul_points → 夜魂值回点（近似；只对已建模 nightsoul 资源的角色生效） */
  _rxGainNightsoul(c, amount) {
    if (!c || !(amount > 0) || !c.res || !c.res.nightsoul) return 0;
    const delta = this._gainSpecialRes(c, 'nightsoul', amount, 'reaction', null);
    if (Math.abs(delta) > 1e-9) {
      this.tlStats.rxMechSkipped.nightsoulGained = (this.tlStats.rxMechSkipped.nightsoulGained || 0) + delta;
    }
    return delta;
  }

  _rxGainResourceByRule(c, p) {
    const rn = String(p.resource || '');
    if (!rn) return { ok: false, reason: 'no-resource' };
    const rv = c.res ? c.res[rn] : null;
    if (!rv) return { ok: false, reason: 'no-resource:' + rn };
    const amount = this._rxRuleAmount(p, ['radiance_gain', 'resource_gain', 'energy_gain', 'energy', 'gain']);
    if (!(amount > 0)) return { ok: false, reason: 'no-resource-amount' };
    this._gainSpecialRes(c, rn, amount, 'reaction', null);
    return { ok: true, amount };
  }

  _rxExecEnergy(rule, c, p, payload) {
    if (typeof p.resource === 'string' && p.resource) return this._rxGainResourceByRule(c, p);
    const amount = this._rxRuleAmount(p, ['energy', 'energy_gain', 'energy_refund', 'c4_energy_bonus']);
    if (!(amount > 0)) return { ok: false, reason: 'no-energy-amount' };
    const targets = this._rxRecipients(c, p, payload);
    let gained = 0;
    for (const t of targets) gained += this._rxGainEnergy(t, amount, 'reaction');
    if (!targets.length) return { ok: false, reason: 'no-recipient' };
    return { ok: true, amount: gained };
  }

  _rxExecParticle(rule, c, p, payload) {
    const rawCount = p.count !== undefined ? p.count : (p.particles !== undefined ? p.particles : p.amount);
    const count = Math.max(1, Math.trunc(Number(rawCount) || 1));
    let element = null;
    const rawEl = p.element;
    if (typeof rawEl === 'string') {
      element = (typeof tlRxEleIndex === 'function') ? tlRxEleIndex(rawEl) : null;
      } else if (rawEl !== undefined && rawEl !== null && isFinite(Number(rawEl))) {
        // 数值 element 按 TL_ELEMENTS 下标（与粒子/ParticleDrop 全链路约定一致；当前源数据无 particle 规则，仅夹具/扩展用）
        element = Number(rawEl) | 0;
      }
      if (element === null || element < 0) {
        // 缺省 = rule.char 的元素：c.el 是编辑器元素号（1冰 2火 3水 4雷 5风 6岩 7草），
        // ParticleDrop/ParticleAbsorb 的 element 是 TL_ELEMENTS 下标（1水 2火 3冰 4雷 5风 6岩 7草）。
        // 用 TL_EDITOR_TO_TL_ELEMENT 换算（水/冰互换）；不要直接拿 c.el 当 TL 下标。
        const av = Number(c.el) || 0;
        element = TL_EDITOR_TO_TL_ELEMENT[av] === undefined ? 0 : TL_EDITOR_TO_TL_ELEMENT[av];
      }
    this.rec.emit('ParticleDrop', this._ms, { char: c.key, tMs: this._ms, element, count, source: 'reaction' });
    this._schedule(this._frame + TL_PARTICLE_ABSORB_FRAMES, 'particleAbsorb', {
      charKey: c.key, element, count, source: 'reaction',
    });
    return { ok: true, count, element };
  }

  _rxExecCooldown(rule, c, p, payload) {
    let frames = Number(p.skill_cd_reduce_frames);
    if (!(frames > 0)) frames = Number(p.cd_frames);
    if (!(frames > 0)) frames = Number(p.cd);
    if (!(frames > 0)) return { ok: false, reason: 'no-cd-frames' };
    const skill = String(p.skill || p.skill_type || '').toUpperCase() === 'Q' ? 'Q' : 'E';
    const before = Number(c.cd[skill]) || 0;
    if (!(before > this._frame)) return { ok: false, reason: 'cd-not-running' };
    const after = Math.max(this._frame, before - frames);
    c.cd[skill] = after;
    const cc = c.cdCharges && c.cdCharges[skill];
    if (cc && Array.isArray(cc.ready)) {
      for (const r of cc.ready) {
        if (r && Number(r.frame) > this._frame) r.frame = Math.max(this._frame, Number(r.frame) - frames);
      }
    }
    this.rec.emit('CooldownReduce', this._ms, {
      char: c.key, skill, frames: before - after, tMs: this._ms, frame: this._frame,
      cdBefore: before, cdAfter: after, cause: 'reaction',
    });
    return { ok: true, frames: before - after, skill };
  }

  _rxStatusKeyKnown(key) {
    return !!(key && (this._statusKeyIndex.has(key) || this._statusMeta[key]));
  }

  /** 规则驱动地施加状态（世界级排期；刷新复用同 key 条目并换 token，旧到期事件自动失效） */
  _rxAddStatus(c, statusKey, dur, rule) {
    const meta = this._statusMeta[statusKey] || null;
    const kind = (meta && meta.kind) || 'status';
    const existing = c.statuses.get(statusKey) || null;
    const active = !!existing && (existing.endFrame === null || existing.endFrame > this._frame);
    const token = ++this._statusToken;
    let entry = null;
    let op = 'added';
    if (active) {
      op = 'refreshed';
      existing.endFrame = Math.max(Number(existing.endFrame) || 0, this._frame + dur);
      existing.durationFrames = dur;
      existing.token = token;
      existing.rule = true;
      entry = existing;
    } else {
      entry = {
        key: statusKey, kind, op, src: 'reaction', offAxis: false,
        startFrame: this._frame, endFrame: this._frame + dur,
        durationFrames: dur, infinite: false, token, stacks: 1, rule: true, rx: true,
      };
      if (existing) entry.stacks = (existing.stacks | 0) + 1;
      c.statuses.set(statusKey, entry);
    }
    this._syncRecogHist(c);                   // v0.27 / P2：反应状态增删 → 识别可用性历史
    this.rec.emit('StatusAdd', this._ms, {
      char: c.key, key: statusKey, kind, frame: this._frame, tMs: this._ms,
      durationFrames: dur, infinite: false, operation: op, offAxis: false,
      rule: true, reaction: true, talent: rule ? String(rule.talent || '') : '',
    });
    // 刷新时 endFrame 取「旧值 / 新值更大者」，到期事件必须按最终 endFrame 排（否则短刷新会留下永不删除的状态）
    const endFrame = Number(entry.endFrame);
    if (endFrame > this._frame) this._schedule(endFrame, 'effectRemove', { charKey: c.key, statusKey, token });
    return entry;
  }

  _rxExecStatus(rule, c, p, payload) {
    const nsp = Number(p.nightsoul_points);
    let nsGain = 0;
    if (isFinite(nsp) && nsp > 0) nsGain = this._rxGainNightsoul(c, nsp);
    let key = p.status_key !== undefined ? p.status_key
      : (p.status !== undefined ? p.status : (p.core_owner_status !== undefined ? p.core_owner_status : p.source_status));
    key = (key === undefined || key === null) ? '' : String(key);
    if (!key || !this._rxStatusKeyKnown(key)) {
      // 无法解析状态键 → 只计数（夜魂值回点近似照常生效）
      return { ok: false, skipKind: true, reason: 'status-unresolved', nightsoul: nsGain };
    }
    let dur = this._rxRuleAmount(p, ['status_duration_frames', 'duration_frames', 'duration', 'sprout_duration_frames']);
    if (!(dur > 0)) {
      const meta = this._statusMeta[key];
      dur = Number(meta && meta.dur) || 0;
    }
    if (!(dur > 0)) return { ok: false, reason: 'status-no-duration', nightsoul: nsGain };
    this._rxAddStatus(c, key, dur, rule);
    return { ok: true, statusKey: key, durationFrames: dur, nightsoul: nsGain };
  }

  _rxExecRule(rule, c, payload) {
    const p = (rule && rule.params && typeof rule.params === 'object') ? rule.params : {};
    const kind = String((rule && rule.kind) || '');
    if (kind === 'energy') return this._rxExecEnergy(rule, c, p, payload);
    if (kind === 'particle') return this._rxExecParticle(rule, c, p, payload);
    if (kind === 'cooldown') return this._rxExecCooldown(rule, c, p, payload);
    if (kind === 'status_apply') return this._rxExecStatus(rule, c, p, payload);
    return { ok: false, skipKind: true };
  }

  /** 单条规则求值（门控 → ICD → 执行 → 统计） */
  _rxEvalRule(item, c, payload) {
    const rule = item.rule;
    const applied = this.tlStats.rxMechApplied;
    const skipped = this.tlStats.rxMechSkipped;
    if (!this._rxRuleMatches(rule, payload.events)) return;
    skipped.matched = (skipped.matched | 0) + 1;
    if ((Number(rule.consMin) || 0) > (Number(c.cons) || 0)) { skipped.gated.cons++; return; }
    if (rule.onField && payload.char !== this.foreground) { skipped.gated.onField++; return; }
    // v0.26 / 审计 P1-9：赛诺 C4（cyno/cons.go:173-251）双分支特判（自触发全队 +3×≤5/Q；他人触发需 C1 状态 + Q 中 + 1080f ICD）。
    // 旧实现走通用 energy：任何雷反应无条件给赛诺 +20（Q 外/无 C1/自触发全错）。详见 `_rxCynoEvalC4`。
    if (this._rxCynoIsC4(c, rule)) { this._rxCynoEvalC4(c, rule, payload, item); return; }
    const kind = String(rule.kind || '');
    const EXEC = { energy: 1, particle: 1, cooldown: 1, status_apply: 1 };
    if (!EXEC[kind]) {
      skipped.byKind[kind || '(none)'] = (skipped.byKind[kind || '(none)'] | 0) + 1;
      skipped.total = (skipped.total | 0) + 1;
      const p = (rule.params && typeof rule.params === 'object') ? rule.params : {};
      const nsp = Number(p.nightsoul_points);
      // v0.26 / Q109：规则含 reactionGains 的角色（茜特菈莉 A1）由 _ruleNsOnReaction 按源码做 NS 加持/480f ICD/阈值判定，
      // 这里不再用“无条件 +16 近似”重复加（旧近似缺少 NS 激活与 ICD 门控，且不触发白燧阈值）。
      const nsRule = tlCoreNsValueRule(c);
      const nsRuleHandles = !!(nsRule && nsRule.reactionGains);
      // v0.26 / 审计 P1-9：旅行者（火）C2（traveler/common/pyro/cons.go:47-82）——
      //   7 种反应仅在 `travelerpyro-c2` 生效（E 起手施加 12s）且“每次 E 最多 2 次”时 +14 夜魂值；
      //   旧实现任意反应无条件 +14（无状态/无上限）。详见 `_rxTravelerC2Allow`。
      let allowC2 = true;
      if (this._rxIsTravelerC2(c, rule)) {
        allowC2 = this._rxTravelerC2Allow(c);
        if (!allowC2) skipped.gated.precondition++;
      }
      if (isFinite(nsp) && nsp > 0 && !nsRuleHandles && allowC2) this._rxGainNightsoul(c, nsp);
      return;
    }
    const gate = this._rxPrecondition(rule, c, payload);
    if (!gate.ok) {
      if (gate.kind === 'unknown') {
        skipped.precondUnknown = (skipped.precondUnknown | 0) + 1;
        this._noteOnce(`rx-precond-unknown|${item.idx}`, 'info',
          `TL_RX_MECH#${item.idx}（${c.name}/${rule.talent || ''}）前置条件无法解析（${gate.reason}），该规则跳过`, { noTime: true });
      } else {
        skipped.gated.precondition++;
      }
      return;
    }
    const icd = this._rxRuleIcdFrames(rule);
    const icdKey = item.idx + '|' + c.key;
    if (icd > 0 && this._frame < (this._rxMechIcd.get(icdKey) | 0)) { skipped.gated.icd++; return; }
    let out = null;
    try { out = this._rxExecRule(rule, c, payload); } catch (e) { out = { ok: false, reason: 'exception' }; }
    if (!out || !out.ok) {
      if (out && out.skipKind) {
        skipped.byKind[kind] = (skipped.byKind[kind] | 0) + 1;
        skipped.total = (skipped.total | 0) + 1;
      } else {
        const reason = (out && out.reason) || 'unknown';
        skipped.execFailed.byReason[reason] = (skipped.execFailed.byReason[reason] | 0) + 1;
        skipped.execFailed.total = (skipped.execFailed.total | 0) + 1;
        this._noteOnce(`rx-exec-fail|${item.idx}|${reason}`, 'info',
          `TL_RX_MECH#${item.idx}（${c.name}/${rule.talent || ''}/${kind}）本次未结算：${reason}`);
      }
      return;
    }
    if (icd > 0) this._rxMechIcd.set(icdKey, this._frame + icd);
    applied.byKind[kind] = (applied.byKind[kind] | 0) + 1;
    applied.total = (applied.total | 0) + 1;
    if (String(rule.confidence || '') !== 'high') skipped.lowConfidenceApplied = (skipped.lowConfidenceApplied | 0) + 1;
  }

  /* ==================== v0.26 / 审计 P1-9：RX_MECH 误触发修正（旅行者（火）C2 / 赛诺 C4） ==================== */

  /** 是否是旅行者（火）C2 的“反应 +14 夜魂值”行（traveler/common/pyro/cons.go:47-82）。 */
  _rxIsTravelerC2(c, rule) {
    return !!(c && String(c.key || '') === '旅行者（火）' && rule && /^C2$/i.test(String(rule.talent || ''))
      && String(rule.kind || '') === 'other' && rule.params && Number(rule.params.nightsoul_points) === 14
      && Array.isArray(rule.events) && rule.events.length > 0);
  }

  /**
   * 旅行者（火）C2 反应加点的前置与计数（源码 traveler/common/pyro/cons.go:47-82）：
   *   · c2Init 反应钩子：`if !StatusIsActive(c2StatusKey) return`（E 起手 c2OnSkill 施加 `travelerpyro-c2` 12s=720f）；
   *   · `if c2ActivationsPerSkill < 2 { c2ActivationsPerSkill++; GeneratePoints(14) }` → 每次 E 最多 2 次（第 3 次起不给）；
   *   · c2OnSkill（skill.go:84，E 起手）：`AddStatus(c2StatusKey, 12*60, true); c2ActivationsPerSkill = 0` → 每次 E 重置计数。
   * 引擎：状态窗口实例 = `travelerpyro-c2` 条目 token（E 起手刷新会分配新 token）；计数挂在 c.rxC2 上，token 变化即清零。
   * 返回 true = 本次允许 +14；false = 前置/上限拦住。
   */
  _rxTravelerC2Allow(c) {
    const key = 'travelerpyro-c2';
    const ent = c && c.statuses ? c.statuses.get(key) : null;
    if (!ent || !this._statusActive(c, key)) return false;
    const st = c.rxC2 || (c.rxC2 = { token: -1, count: 0 });
    const tok = Number(ent.token) || 0;
    if (st.token !== tok) { st.token = tok; st.count = 0; }
    const max = 2;                                  // cons.go:57 `c.c2ActivationsPerSkill < 2`
    if (st.count >= max) return false;
    st.count++;
    return true;
  }

  /** 是否是赛诺 C4 的 energy 行（cyno/cons.go:173-251）。 */
  _rxCynoIsC4(c, rule) {
    return !!(c && String(c.key || '') === '赛诺' && rule && /^C4$/i.test(String(rule.talent || ''))
      && String(rule.kind || '') === 'energy' && rule.params && typeof rule.params === 'object');
  }

  /** 按正则找当前激活状态的实例 token（无 = 0）；用于识别“当前这次 Q / C1 状态是否生效”。 */
  _rxStatusInstanceToken(c, re) {
    if (!c || !c.statuses || !c.statuses.size) return 0;
    for (const [k, e] of c.statuses) {
      if (!e || !re.test(String(k))) continue;
      if (e.endFrame === null || e.endFrame > this._frame) return (Number(e.token) | 0) || 1;
    }
    return 0;
  }

  /**
   * 触发者是否带赛诺 C1「Together We Rise」（源码 c1RevKey = "cyno-together-we-rise"）：
   * 源码 `ch.StatusIsActive(c1RevKey)`（cons.go:184）——由赛诺 Q 起手 `c1RevelationOnPactsworn` 施加给赛诺、
   * 换人时转交给入场角色；且仅当 `isStellarRadiance()`=polestar-field（Stellar-Conduct 月感电）生效。
   * 本引擎未建模 polestar-field / Together We Rise 传递（数据无该状态键）→ 规则层约定：
   *   · 显式带 `cyno-c1-revelation`（审计/规格命名）或 `cyno-together-we-rise`（源码键）状态时视为“带 C1 状态”；
   *   · 不自动补状态（无 Stellar-Conduct 前置时不该凭空生效）；未带 → 他人触发 +20 不结算（旧实现无条件 +20）。
   *   真实队伍若接入该状态（seed/后续规则施加）本规则即生效。
   */
  _rxCynoRevelationOn(trig) {
    return this._rxStatusInstanceToken(trig, /cyno-c1-revelation|cyno-together-we-rise/) > 0;
  }

  /**
   * 赛诺 C4（cyno/cons.go:173-251 + c4Init/c4Counter）：
   *   - 事件 9 种雷相关反应（OnOverload/OnElectroCharged/OnLunarCharged/OnSuperconduct/OnStellarConduct/
   *     OnQuicken/OnAggravate/OnHyperbloom/OnSwirlElectro）；赛诺 C4 解锁（consMin=4，已在 _rxEvalRule 检查）。
   *   - 自触发（`atk.Info.ActorIndex == c.Index()`）：`if c4Counter > 4 return; c4Counter++`；全队除赛诺 +3 能量
   *     （party_energy=3）；每次 Q 最多 5 次（c4Counter 在 Q 起手清零，burst.go:29）。
   *   - 他人触发（actor != 赛诺）：`if !c.revelation return`（月感电模式）、`if !ch.StatusIsActive(c1RevKey) return`、
   *     `if c.StatusIsActive(c4RevICDKey) return` → AddStatus(icd, 18*60=1080f) → 赛诺 +20 能量
   *     （cyno_energy_when_other_triggers=20）；ICD 记在赛诺身上。
   *   - 两分支都要求赛诺 Q（Pactsworn Pathclearer，`cyno-q`）生效：Q 外触发不结算（源码 c4Counter 仅在 Q 起手清零；
   *     天赋文案限定 Q 状态；旧实现任何时机都 +20）。
   *   - 旧实现走通用 energy EXEC：`_rxRuleAmount` 取到 cyno_energy_when_other_triggers=20 → 任何雷反应无条件给赛诺 +20；
   *     既不区分自触发/他人触发，也不检查 Q/C1/ICD/上限。此处特判后不再走通用路径。
   */
  _rxCynoEvalC4(c, rule, payload, item) {
    const p = (rule.params && typeof rule.params === 'object') ? rule.params : {};
    const skipped = this.tlStats.rxMechSkipped;
    const applied = this.tlStats.rxMechApplied;
    const qTok = this._rxStatusInstanceToken(c, /(^|::)cyno-q$/);
    if (!qTok) { skipped.gated.precondition++; return; }        // Q 外（Pactsworn 未激活）
    const st = c.rxC4 || (c.rxC4 = { qToken: -1, count: 0 });
    if (st.qToken !== qTok) { st.qToken = qTok; st.count = 0; } // 每次 Q 起手清零 c4Counter（burst.go:29）
    const bumpApplied = () => {
      applied.byKind.energy = (applied.byKind.energy | 0) + 1;
      applied.total = (applied.total | 0) + 1;
      if (String(rule.confidence || '') !== 'high') skipped.lowConfidenceApplied = (skipped.lowConfidenceApplied | 0) + 1;
    };
    const self = !!(payload && String(payload.char || '') === c.key);
    if (self) {
      const max = Number(p.max_triggers_per_burst_state) || 5;  // cons.go:204 `if c.c4Counter > 4 return`
      if (st.count >= max) { skipped.gated.icd++; return; }     // 超过每次 Q 5 次上限（按次数上限计，无额外 ICD）
      st.count++;
      const party = Number(p.party_energy) || 3;                // cons.go:210 `AddEnergy("cyno-c4", 3)` 全队除赛诺
      for (const t of this.chars) {
        if (!t || t === c) continue;
        this._rxGainEnergy(t, party, 'reaction');
      }
      bumpApplied();
      return;
    }
    // 他人触发：需触发者带 C1「Together We Rise」状态（且 Cyno Q 中，已判）；否则不给 +20。
    const trig = this._charOf(payload && payload.char);
    if (!this._rxCynoRevelationOn(trig)) { skipped.gated.precondition++; return; }
    const icd = this._rxRuleIcdFrames(rule) || Number(p.other_trigger_icd_frames) || 0;
    const icdKey = item && item.idx !== undefined ? (item.idx + '|' + c.key) : ('cyno-c4|' + c.key);
    if (icd > 0 && this._frame < (this._rxMechIcd.get(icdKey) | 0)) { skipped.gated.icd++; return; }
    const amount = Number(p.cyno_energy_when_other_triggers) || 20;   // cons.go:188 AddEnergy("cyno-c4-revelation", 20)
    if (this._rxGainEnergy(c, amount, 'reaction') > 0) {
      if (icd > 0) this._rxMechIcd.set(icdKey, this._frame + icd);
      bumpApplied();
    }
  }

  /* ---- R-RX7：双雷共鸣雷微粒（队伍 ≥2 雷；8 类雷反应 → 1 颗雷微粒，首颗不受 ICD，之后 5s/300f） ---- */

  _rxElectroResonanceOn() {
    if (this._rxElectroOn === undefined) {
      let n = 0;
      for (const c of this.chars) if ((Number(c.el) | 0) === 4) n++;
      this._rxElectroOn = n >= 2;
    }
    return this._rxElectroOn;
  }

  _rxElectroResonance(payload) {
    if (!this._rxElectroResonanceOn()) return;
    const EVENTS = {
      OnOverload: 1, OnSuperconduct: 1, OnStellarConduct: 1, OnElectroCharged: 1,
      OnLunarCharged: 1, OnQuicken: 1, OnAggravate: 1, OnHyperbloom: 1,
    };
    const events = payload && Array.isArray(payload.events) ? payload.events : [];
    let hit = false;
    for (const e of events) if (EVENTS[e]) { hit = true; break; }
    if (!hit) return;
    if (this._frame < (this._rxElectroIcdUntil | 0)) return;
    this._rxElectroIcdUntil = this._frame + 300;      // 首颗不受 ICD：只有掉过之后才起算
    this.tlStats.electroResonanceParticles = (this.tlStats.electroResonanceParticles | 0) + 1;
    this.rec.emit('ParticleDrop', this._ms, {
      char: payload.char || '', tMs: this._ms, element: 4, count: 1, source: 'resonance',
    });
    this._schedule(this._frame + TL_PARTICLE_ABSORB_FRAMES, 'particleAbsorb', {
      charKey: payload.char || '', element: 4, count: 1, source: 'resonance',
    });
  }

  /** 元素反应摘要（Lead 接 summary / UI 用；纯只读快照） */
  getReactionStats() {
    const s = this.tlStats || {};
    const reactions = s.reactions || { byType: {}, bySource: {}, total: 0, suppressed: 0 };
    const applied = s.rxMechApplied || { byKind: {}, total: 0 };
    const skipped = s.rxMechSkipped || null;
    let quicken = false;
    if (this._rxReady() && this._rx && typeof tlRxQuickenActive === 'function') {
      try { quicken = !!tlRxQuickenActive(this._rx, this._frame); } catch (e) { quicken = false; }
    }
    return {
      available: this._rxReady(),
      total: reactions.total | 0,
      byType: Object.assign({}, reactions.byType || {}),
      bySource: Object.assign({}, reactions.bySource || {}),
      suppressed: reactions.suppressed | 0,
      auras: this._rxAuraSnapshot(),
      quicken,
      mech: skipped ? {
        total: skipped.totalRules | 0,
        matched: skipped.matched | 0,
        applied: { total: applied.total | 0, byKind: Object.assign({}, applied.byKind || {}) },
        skippedKind: { total: skipped.total | 0, byKind: Object.assign({}, skipped.byKind || {}) },
        gated: Object.assign({}, skipped.gated || {}),
        precondUnknown: skipped.precondUnknown | 0,
        execFailed: {
          total: skipped.execFailed.total | 0,
          byReason: Object.assign({}, skipped.execFailed.byReason || {}),
        },
        lowConfidenceApplied: skipped.lowConfidenceApplied | 0,
        nightsoulGained: skipped.nightsoulGained || 0,
      } : null,
      electroResonanceParticles: s.electroResonanceParticles | 0,
      effectTicks: s.rxEffectTicks | 0,
      // v0.26 / Q108：tick 列表诊断 —— 末跳（命中帧 == 状态到期帧）/ 飞行命中（命中帧 > 到期帧）/ action_start 结算次数
      ticksAtEnd: s.rxTicksAtEnd | 0,
      ticksAfterEnd: s.rxTicksAfterEnd | 0,
      actionTicks: s.rxActionTicks | 0,
      auraExpired: s.auraExpired | 0,
      // v0.25 / D20：动态吸收（TL_ELEM_APP dynamic:'absorb'）——命中/跳过计数 + 已固定的元素
      dynamic: {
        checks: s.rxAbsorbChecks | 0,
        hits: s.rxAbsorbHits | 0,
        skipped: s.rxDynamicSkipped | 0,
        absorbed: this._rxAbsorbList(),
      },
    };
  }

  /** 动态吸收记录快照（只读；只列已吸收到元素的记录；供 getReactionStats / 测试 / 诊断） */
  _rxAbsorbList() {
    const out = [];
    if (!this._rxAbsorb) return out;
    for (const [key, rec] of this._rxAbsorb) {
      if (!rec || !(rec.element > 0)) continue;
      out.push({
        key, char: rec.charKey, statusKey: rec.statusKey, entryIdx: rec.entryIdx,
        element: rec.element, elementName: this._elements[rec.element] || '',
      });
    }
    return out;
  }

  /* ================= 内部：换人 ================= */

  _onSwapInput(slot) {
    // Q46/D16：切人键也算一种“非普攻 / 重击 / 移动”的输入 → 先取消已缓冲的预输入与按住探测。
    // 必须在结束旧动作之前清掉：否则下面的 _endAction('switch') 会在换人开始的同一帧
    // 把缓冲的普攻“放出来”，出现“换人与普攻同时执行、并且下场角色继续执行动作”的荒谬情况。
    // 放在 slot 校验之前：按切人键这个“输入”本身就要取消预输入（即使该槽位不合法）。
    this._buffer = null;
    this._moveHold = null;          // v0.36：换人取消按住移动的待提交（不跨换人自动补 walk）
    this._holdProbe.delete('LMB');
    const to = Number(slot);
    if (!(to >= 0 && to < this.chars.length)) return;
    if (this._swapPending) {
      this._noteOnce('swap-pending', 'warn', '换人尚未完成，重复按下切人键不会重启换人动作（BGI 的无效按键）');
      return;
    }
    const from = this.chars[this._foregroundSlot];
    if (from && this._frame < from.switchLockUntil) {
      this._noteOnce('swap-lock', 'warn', '换人完成后 1 秒内不能再次切人，本次切人被忽略');
      return;
    }    if (to === this._foregroundSlot) return;
    // v0.25 / Q102：持续腾空（NS 加持 / NS 结束后的下落阶段）禁止换人 —— 源码 chasca.go:108-115 / ifa.go:85-88
    // 的 ActionReady(Swap) 在夜魂值>0 时返回 SwapCD，exitNightsoul 再置 SwapCD=37（恰斯卡 Idle / 伊法总是）。
    // 判定按状态/规则驱动（当前激活 switchForbidden NS 状态 或 persistentAir），不写死角色名。
    // 拒绝语义：不建 _swapPending、不发 SwitchStart/SwitchEnd、不收尾旧动作/硬直；只发诊断 + 记一次 WorldNote。
    // 夜魂结束并落地（_onAirLand 清 persistentAir）后恢复可换人。
    if (from && this._persistentAirActive(from)) {
      const nsKey = this._switchForbiddenStatusKey(from);
      const toChar0 = this.chars[to];
      const reason = nsKey ? 'nightsoul-switch-forbidden' : 'persistent-airborne';
      this.tlStats.switchRejected = (this.tlStats.switchRejected | 0) + 1;
      this.rec.emit('SwitchRejected', this._ms, {
        from: from.key, to: toChar0 ? toChar0.key : '', slot: to, tMs: this._ms, frame: this._frame,
        reason, statusKey: nsKey || '', persistentAir: !!from.persistentAir,
        landingFrame: from.landFrame | 0,
      });
      this._noteOnce(`swap-forbidden-persistent|${from.key}`, 'info',
        `${from.name} 处于持续腾空（${nsKey ? '夜魂加持' : '下落'}，源码禁止换人），本次切人输入被拒绝（不产生 SwitchStart）；落地后可换人`);
      return;
    }
    // v0.36 q-invuln-swap：目标 Q 的动画段在 to_swap 自然结束、但残留无敌尾仍到 al；有效换人接管时
    // 残留无敌在本帧提前结束（此时 from.action 可能已为 null，不能只靠下方 _endAction('switch') 的截断）。
    if (from) {
      if (Number(from.invincibleTailUntil) > this._frame) {
        from.invincibleUntil = Math.min(from.invincibleUntil, this._frame);
      }
      from.invincibleTailUntil = 0;
    }
    // v0.22 BUG 修复：换人是一种“实际动作”，有效换人开始即重置下场角色的普攻连段计数器
    // （无效切人 / 同槽位 / 换人锁 / 换人中的按键在上面已提前 return，不会重置）。
    if (from) from.normalCounter = 0;
    // v0.29 / 姿态内普攻连段：换人同 gcsim ResetAllNormalCounter（player.go:121 → exec.go:168-170 同口径）→ 连续普攻数归 0，
    // 换回后姿态内首击从 seq[0] 开始（如赛诺 Q 中 2 连 → 换人 → 回场再普攻 = Pactsworn 0）。
    if (from) from.lastAttackStreak = 0;
    // v4.2：妮露 skillStep 等姿态独立序号在换人时归 0（nilou onExitField；换回后从 Sword Dance 0 起）。
    if (from) {
      for (const sr of tlCoreStanceAttackRows()) {
        if (sr && typeof sr.seqCounterKey === 'string' && sr.seqCounterKey) from[sr.seqCounterKey] = 0;
      }
    }
    const ping = tlCoreTriangular(this.rng,
      this._dist('ping', 'min', 75), this._dist('ping', 'avg', 80), this._dist('ping', 'max', 85));
    const swapFrames = Math.max(1, tlCoreRound(2 * ping * 60 / 1000));
    const toChar = this.chars[to];
    // v0.28：待定长按先按“当前帧松开”结算（ActionStart@press），再由下面的 _endAction('switch') 收尾
    //（N1 已自然结束、还差 trigger 的剑/长柄长按直接作废）；换人取消时旧前台的 ActionEnd.reason=switch。
    // 必须在 `_swapPending` 赋值之前结算 —— 否则 _startAction 会因“换人段内不可操作”早退拒绝起手，
    // 导致 E 在待定期间被换人时既无 ActionStart 也无 ActionEnd(switch)（49.4 / v0.28 修复）。
    if (from && this._hold && this._hold.charKey === from.key) this._resolveHoldForInterrupt(from);
    // D16：先进入“换人中”状态，再结束旧动作 —— _endAction 的“放预输入”分支会因此被跳过
    //（R-I5/§5.2.4：换人段内不可操作，换人不会和任何动作同时执行）。
    this._swapPending = {
      fromSlot: this._foregroundSlot, toSlot: to, fromKey: from ? from.key : '',
      toKey: toChar ? toChar.key : '', completeFrame: this._frame + swapFrames, startFrame: this._frame,
    };
    // v0.26 / Q105（D19 修正）：换人窗口内旧前台仍是前台/受击目标——**不在 SwitchStart 收尾旧前台硬直**
    //（若窗口内进入受击硬直，会取消换人、旧前台保留硬直；见 _onEnemyAttack/_cancelSwap）。
    // removeOnSwitch 状态也改为换人**成功完成**（_onSwapEnd）时移除：换人被硬直取消时原角色状态不得被提前剥掉。
    // 换人仍保持即时（不对硬直做拒绝，与 R-S1 / 「换人总是立即生效」一致）。
    if (from && from.action) this._endAction(from, 'switch');
    if (from) this._abortCharlotteHold(from, 'switch');
    this.rec.emit('SwitchStart', this._ms, {
      from: from ? from.key : '', to: toChar ? toChar.key : '', slot: to, tMs: this._ms, frame: this._frame,
      // v0.20 / Q77：换人段也是动作轴上的动作 → 带按键接收帧（切人键是点按，按下/松开同帧）。
      // 只有走到这里的有效换人才有这两帧：槽位非法 / 换人中 / 1s 锁 / 同槽位的无效按键都已在上面提前 return。
      pressFrame: this._frame, releaseFrame: this._frame,
    });
    this._schedule(this._frame + swapFrames, 'swapEnd', {});
  }

  _onSwapEnd() {
    const p = this._swapPending;
    if (!p) return;
    const fromCh = this.chars[p.fromSlot];
    // v0.26 / Q105：只有成功完成的换人才移除 removeOnSwitch 状态（对齐 gcsim OnCharacterSwap 的真实下场时点）；
    // 被受击硬直取消的换人由 _cancelSwap 处理，不会走到这里，原角色状态保留。
    // v0.27 / P4c：达达利亚 C6 近战 Q 后换人退出近战 → E CD 清零（tartaglia/skill.go:181-191 onExitField →
    // onExitMeleeStance:221-223：mlBurstUsed → ResetActionCooldown(Skill)）。只在换人前 melee 仍激活时生效（源码同）。
    // v0.30：换人退出也是 onExitMeleeStance(0)（skill.go:181-191 → :225 SetCDWithDelay(skillCD, 0)）：
    //   C0–C5（或 C6 未用近战 Q）按动态公式从换人完成帧起设 E CD；C6 mlBurstUsed 仍走 reset（_tartaMeleeExitCd 内合并）。
    // 只在换人前 melee 仍激活时生效（源码同）；必须在 removeOnSwitch 删 tartagliamelee 之前判定。
    const tartaMeleeBeforeSwap = !!(fromCh && p.fromSlot !== p.toSlot
      && tlCoreIsTartaglia(fromCh) && this._statusActive(fromCh, 'tartagliamelee'));
    if (fromCh && p.fromSlot !== p.toSlot) this._ruleStatusRemoveByHook(fromCh, 'removeOnSwitch', 'switch');
    if (tartaMeleeBeforeSwap) {
      const eCast = (fromCh.tartaECastFrame === undefined || fromCh.tartaECastFrame === null)
        ? this._frame : Number(fromCh.tartaECastFrame);
      this._tartaMeleeExitCd(fromCh, this._frame - eCast);
    }
    this._foregroundSlot = p.toSlot;
    // v0.26 / Q105：换人成功完成时收尾旧前台硬直（含换人开始前已存在的硬直，以及窗口内未导致取消的旧前台硬直）；
    // 幂等：没有活动硬直时 _endHitstun 直接返回。被硬直取消的路径不会走到这里。
    if (fromCh && p.fromSlot !== p.toSlot) this._endHitstun(fromCh, 'switch');
    const c = this.chars[p.toSlot];
    if (c) c.switchLockUntil = this._frame + TL_SWAP_LOCK_FRAMES;
    // v0.29：希诺宁换人回场且 A1 采样器窗口仍激活 → 源码重激活采样器（xilonen/asc.go:27-33；仅诊断/计数，减抗不建模）。
    if (c) this._ruleXilonenA1OnField(c);
    this.rec.emit('SwitchEnd', this._ms, { from: p.fromKey, to: p.toKey, slot: p.toSlot, tMs: this._ms, frame: this._frame });
    this._swapPending = null;
    // D16/R-H15 兜底：换人完成后后台角色不得继续执行动作（正常路径在 _endAction('switch') 已收尾；
    // 这里防御旧缺陷路径 / 异常状态，保证“后台角色不会继续执行动作”这一不变量）。
    const fg = this.chars[this._foregroundSlot];
    for (const ch of this.chars) {
      if (ch !== fg && ch.action) this._endAction(ch, 'switch');
    }
  }

  /**
   * v0.26 / Q105：取消进行中的换人（换人窗口内原前台进入受击硬直时）。
   * 语义：清 `_swapPending`、不切前台、不移动受击目标、不改原角色状态/硬直；发 SwitchCancel（不再发 SwitchEnd）。
   * 已排期的 swapEnd 事件之后到达时 _onSwapEnd 因 _swapPending=null 直接返回。
   * 不写 switchLockUntil：换人未完成，不产生成功换人的 1s 锁；BGI 下一轮可立即重试。
   */
  _cancelSwap(reason) {
    const p = this._swapPending;
    if (!p) return false;
    this._swapPending = null;
    this.tlStats.switchCanceled = (this.tlStats.switchCanceled | 0) + 1;
    this.rec.emit('SwitchCancel', this._ms, {
      from: p.fromKey, to: p.toKey, slot: p.toSlot, reason: String(reason || 'hitstun'),
      tMs: this._ms, frame: this._frame,
    });
    this._noteOnce(`swap-cancel|${p.fromKey}`, 'info',
      `${p.fromKey} 换人期间进入受击硬直，换人已取消：保持原前台，硬直正常保留（不切到 ${p.toKey}）`);
    return true;
  }

  _dist(name, field, def) {
    const d = this.settings && this.settings[name];
    if (!d || typeof d !== 'object') return def;
    const v = Number(d[field]);
    return isFinite(v) ? v : def;
  }

  /* ================= 内部：敌人 ================= */

  _sampleTransferMs() {
    const s = this.settings && this.settings.transfer;
    const avgMs = (s && Number(s.avg) * 1000) || 10000;
    // R-E2 / R-E7：世界BOSS 下**不采样**转火间隔，只取平均值（供未来掉球表用）。
    // 其它场景每次生成敌人时按三角分布采样（min/avg/max）。
    if (this._scene === 'worldboss') return Math.max(1000, avgMs);
    const sec = tlCoreTriangular(this.rng,
      (s && Number(s.min) * 1000) || 3000, avgMs, (s && Number(s.max) * 1000) || 30000);
    return Math.max(1000, sec);
  }

  /** 敌人攻击间隔：1s / 5s / 10s 对称三角分布（§5.8.1，固定不提供设置） */
  _sampleAttackIntervalMs() {
    return tlCoreTriangular(this.rng, 1000, 5000, 10000);
  }

  /* ---- v0.23 / Q94（R-A20 / R-E5）：敌人“剩余接近时间”标量 ----
   * 语义：敌人新生成时采样一次（世界BOSS / 秘境固定 0；普通场景 1/2 概率 0、另 1/2 均匀 0–2000ms），
   * 随模拟时间线性递减到 0；转火 / 重生时重新采样。不做移动几何、不消费输入、不画移动动作。
   * 采样用独立 RNG 流（this._approachRng），不扰动世界主 RNG 序列（既有逐帧回归依赖它）。
   * 模块缺失（typeof tlHlApproachInit !== 'function'）时恒 0 = 旧行为等价（全部命中）。
   */
  _initEnemyApproach() {
    let ms = 0;
    if (this._scene !== 'worldboss' && this._scene !== 'domain'
      && typeof tlHlApproachInit === 'function') {
      try { ms = Number(tlHlApproachInit(this._approachRng, { scene: this._scene })); } catch (e) { ms = 0; }
    }
    if (!isFinite(ms) || ms < 0) ms = 0;
    this._enemyApproachInitMs = Math.round(ms);
    this._enemyApproachSpawnMs = this._ms;
    this._enemyApproachRemainMs = this._approachInitMs();
    this._enemyApproachAtMs = this._ms;
  }

  /**
   * v0.27 / P3 双风共鸣：移动速度 +10% 只影响“剩余接近时间”（不扩散到移动几何/位移时间/落空几何）。
   * 物理等价：同样距离下移速 ×1.1 ⇒ 所需时间 / 1.1；因此剩余接近时间 = 采样初始值 / 1.1，
   * 随后随真实时间线性递减（等价于在 init/1.1 时刻归零）。初始采样 RNG 序列不变。
   */
  _approachAnemoMul() {
    return (typeof this._anemoResonance === 'function' && this._anemoResonance()) ? 1.1 : 1;
  }

  /** 生效的初始剩余接近时间（ms）：单风 = 采样值；双风 = 采样值 / 1.1。 */
  _approachInitMs() {
    const raw = Math.max(0, Number(this._enemyApproachInitMs) || 0);
    return raw / this._approachAnemoMul();
  }

  /** 只读：nowMs 时刻的剩余接近时间（世界级标量，从敌人（重）生成时刻线性递减） */
  _approachRemainAtMs(nowMs) {
    const t = Number(nowMs);
    if (!isFinite(t)) return Math.max(0, Number(this._enemyApproachRemainMs) || 0);
    const dt = Math.max(0, t - (Number(this._enemyApproachSpawnMs) || 0));
    const init = this._approachInitMs();
    if (dt <= 0) return init;
    // v0.39：夏洛蒂长按 E 构图期实际移动时，剩余接近时间的递减速率按用户估测降为正常 0.5×。
    // 区间按绝对毫秒积分（只取与本次敌人生存区间 [spawn,t] 的重叠），其余时间/角色/双风/重生规则不变。
    // 纯查询：不改区间/缓存/独立 RNG，_runPastEvents/_flushDueTicks 回拨时刻重算也安全。
    const slowMs = (typeof this._charlotteSlowOverlapMs === 'function')
      ? this._charlotteSlowOverlapMs(this._enemyApproachSpawnMs, t) : 0;
    const effectiveDt = Math.max(0, dt - slowMs * 0.5);
    if (typeof tlHlApproachTick === 'function') {
      try {
        const r = Number(tlHlApproachTick(init, effectiveDt));
        if (isFinite(r)) return Math.max(0, r);
      } catch (e) { /* 模块异常 → 走下面的线性兜底 */ }
    }
    return Math.max(0, init - effectiveDt);
  }

  /** 时间推进时递减（advanceTo 的每个事件时刻 + 最终目标时刻各调一次；按 ms 差推进，不重复扣） */
  _approachAdvanceTo(nowMs) {
    const t = Number(nowMs);
    if (!isFinite(t) || t <= (Number(this._enemyApproachAtMs) || 0)) return;
    this._enemyApproachRemainMs = this._approachRemainAtMs(t);
    this._enemyApproachAtMs = t;
  }

  /**
   * 只读查询：剩余接近时间（ms）。
   *  - 不传 nowMs / 传当前时刻 → 当前值；
   *  - 传任意时刻 → 按标量线性模型换算（落空判定在事件时刻取值用）。
   */
  _approachRemainMs(nowMs) {
    if (nowMs === undefined || nowMs === null) return Math.max(0, Number(this._enemyApproachRemainMs) || 0);
    return this._approachRemainAtMs(nowMs);
  }

  _enemyHpPct(nowMs) {
    const t = Math.max(0, nowMs - this._enemySpawnMs);
    return tlCoreClamp(1 - t / this._enemyTransferMs, 0, 1);
  }

  _checkEnemyKill() {
    // R-E7 / Q13：世界BOSS 的敌人永不被击败、不转火——即使 HP 已到 0 也不产生 EnemyKill、不重生。
    // （HP 仍按 §5.4 R-E3 线性下降到 0；enemy().alive 语义保持 true，供“伤害数字可见性”等后续使用。）
    if (this._scene === 'worldboss') return;
    if (this._enemyHpPct(this._ms) > 0) return;
    // R-E4 滞后修正：击杀时算出“超时”（life 超过上一只敌人名义 T 的部分），从下一只敌人的 T 里扣掉，
    // 让实际转火间隔更贴近名义值（否则每次都要等下一个 hitmark，系统性偏长一个命中节奏）。
    //   life     = killT - spawnT
    //   overshoot = max(0, life - prevT)
    //   nextT    = max(1000, sampledT - overshoot)
    const prevT = this._enemyTransferMs;
    const life = Math.max(0, this._ms - this._enemySpawnMs);
    const overshoot = Math.max(0, life - prevT);
    this._enemyKills++;
    this.rec.emit('EnemyKill', this._ms, { tMs: this._ms, hpPct: 0, lifeMs: life, overshootMs: overshoot });
    // §4.4 / §5.5：击杀后按 TL_ENEMY_DROPS × settings.dropRate 产生敌人掉球（近似值）。
    // worldboss 分支已在函数开头 return，永远不会走到这里（R-E7：敌人不死→不掉球）。
    this._emitEnemyKillDrops();
    this._enemySpawnMs = this._ms;
    // v0.23 / Q94（R-A20）：转火 / 重生 → 重新采样“剩余接近时间”（世界BOSS 不重生，已在函数开头 return）
    this._initEnemyApproach();
    // v0.23 / Q92（R-RX9）：转火 / 重生 → 清空全部元素附着 + ICD 计数器 + 激化状态 + 反应 GCD。
    if (this._rx && typeof tlRxResetEnemy === 'function') tlRxResetEnemy(this._rx);
    // v0.24 / Q98（R-E13）：转火 / 重生 → 清空冻结状态与调度队列里尚未结算的后移
    // （新敌人的攻击从基础排期重新开始，不继承上一只敌人的冻结窗口）。
    this._enemyResetFreezeAndDelay();
    const sampled = this._sampleTransferMs();
    this._enemyTransferMs = Math.max(1000, sampled - overshoot);
  }

  /**
   * 敌人掉落微粒倍率（%）：契约 §5 为 0–500，默认 100；引擎侧再 clamp 一次兜底。
   */
  _enemyDropRate() {
    const raw = Number(this.settings && this.settings.dropRate);
    const pct = isFinite(raw) ? raw : 100;
    return tlCoreClamp(pct, 0, TL_ENEMY_DROP_RATE_MAX) / 100;
  }

  /**
   * 击杀掉落（§4.4，近似）：对 TL_ENEMY_DROPS.perKill 每个元素，期望 = 表值 × dropRate；
   * 整数部分直接掉，小数部分按概率（独立 RNG，保持 seed 确定性且不影响既有主 RNG 序列）。
   * 每颗微粒都在击杀帧发 ParticleDrop，+10 帧后走与技能粒子完全相同的吸收/回能公式（R-A7）。
   * 表是“从怪物配置反推的平均值”，界面/诊断里必须保留这一近似说明（见 WorldNote）。
   */
  _emitEnemyKillDrops() {
    const table = this._enemyDrops;
    if (!table) {
      this._noteOnce('enemy-drops-missing', 'warn',
        '缺少 TL_ENEMY_DROPS：敌人掉球未启用（请重新运行 node tools/gen_timeline_data.mjs 生成数据）', { noTime: true });
      return;
    }
    const rate = this._enemyDropRate();
    this._noteOnce('enemy-drops-approx', 'info',
      '敌人掉球：按怪物配置（史莱姆+丘丘人 HpDrop）反推的近似值，不代表游戏实际掉落'
      + '（掉落微粒倍率 ' + Math.round(rate * 100) + '%）', { noTime: true });
    if (!(rate > 0)) return;
    for (const row of table.perKill) {
      if (!Array.isArray(row)) continue;
      const exp = Number(row[0]) * rate;
      const element = Number(row[1]) | 0;
      if (!(exp > 0) || !isFinite(exp)) continue;
      let count = Math.floor(exp + 1e-9);
      const frac = exp - count;
      if (frac > 1e-9 && this._enemyDropRng() < frac) count++;
      if (count <= 0) continue;
      this.rec.emit('ParticleDrop', this._ms, {
        char: '', tMs: this._ms, element, count, source: 'enemy',
      });
      this._schedule(this._frame + TL_PARTICLE_ABSORB_FRAMES, 'particleAbsorb', {
        charKey: '', element, count, source: 'enemy',
      });
    }
  }

  _hasShield(target) {
    // D2 / R-H8：护盾状态挂在**施加者**身上，但保护**当前前台角色**（切人后仍然生效）。
    // 因此判定“前台是否受任一在队角色的 kind=shield 且未过期状态保护”，而不是只看 target 自己的状态。
    // （target 参数保留是为了兼容旧调用；判定按当前前台/全队口径。）
    void target;
    const frames = this._frame;
    for (const c of this.chars) {
      if (!c) continue;
      for (const st of c.statuses.values()) {
        if (!st) continue;
        if (st.kind !== 'shield') continue;
        if (st.endFrame === null || st.endFrame > frames) return true;
      }
    }
    return false;
  }

  /* ---- 受击硬直（D3 / R-H5 / R-H9） ---- */

  /**
   * 关闭当前硬直段并发 HitstunEnd（成对；幂等）。reason: 'expire'|'death'|'sim-end'|'switch'
   * （'switch' = v0.25 / D19：换人开始 / 完成时收尾旧前台的硬直，旧前台不再在后台保留「（虚拟）受击」）
   * @param {number} [atMs] 可选：指定事件的时刻/帧（Scheduler 截断时传 finalT，避免世界时钟已越过 finalT
   *        导致这条模拟截断事件被最终事件流按 `t <= finalT` 过滤掉）。
   */
  _endHitstun(c, reason, atMs) {
    if (!c || !c.hitstunActive) return false;
    const hasAt = atMs !== undefined && atMs !== null && isFinite(Number(atMs));
    const tMs = hasAt ? Math.max(0, Math.round(Number(atMs))) : this._ms;
    const frame = hasAt ? tlCoreFrameOf(tMs) : this._frame;
    c.hitstunActive = false;
    c.hitstunToken = (c.hitstunToken | 0) + 1;      // 让已排期的旧 hitstunEnd 事件失效
    c.hitstunUntil = Math.min(c.hitstunUntil, frame);
    const payload = { char: c.key, tMs, frame, reason: reason || 'expire' };
    // v0.43-2：硬直段携带触发它的同一次 EnemyAttack 的实际血量字段（Start/End 配对同一份）。
    if (c.hitstunHp && typeof c.hitstunHp === 'object') Object.assign(payload, c.hitstunHp);
    c.hitstunHp = null;
    this.rec.emit('HitstunEnd', tMs, payload);
    return true;
  }

  /**
   * 应用一次“命中”的硬直（§5.8.3）。
   * R-H5 连续受击：只有当“本次硬直结束帧”大于当前剩余硬直结束帧时才重置：
   *   - 先关闭上一段（HitstunEnd reason='expire'，保证 Start/End 一一配对），
   *   - 再发新的 HitstunStart（durationFrames = 新剩余 = 本次硬直时长）；
   * 否则不叠加、不改剩余硬直，也不发事件。
   * 轴侧契约（Q37/R-H5）：连续受击时期望动作轴上出现**两段连续的「（虚拟）受击」段**
   * （旧段在本次受击帧收尾，新段从同一帧开始）；轴聚合也可以把同帧相邻的两段合并显示，
   * 但不得把“重置”误当成叠加（总硬直时长以最后一段的 durationFrames 为准）。
   */
  _applyHitstun(c, intervalMs, dmgPct, hpInfo) {
    if (!c) return null;
    const heavy = Number(intervalMs) > 5000;
    const stunFrames = heavy ? TL_HITSTUN_HEAVY_FRAMES : TL_HITSTUN_LIGHT_FRAMES;
    const endFrame = this._frame + stunFrames;
    if (endFrame <= c.hitstunUntil) return { heavy, stunFrames, reset: false };
    if (c.hitstunActive) this._endHitstun(c, 'expire');   // 上一段截断点 = 本次受击帧
    c.hitstunUntil = endFrame;
    c.hitstunActive = true;
    const token = ++c.hitstunToken;
    // v0.43-2：附带同一 EnemyAttack 的实际扣血字段；旧直接调用无 hpInfo 时保持旧 payload。
    const hpExtra = {};
    if (hpInfo && isFinite(Number(hpInfo.hpBeforePct)) && isFinite(Number(hpInfo.hpAfterPct)) && isFinite(Number(hpInfo.hpDropPct))) {
      hpExtra.hpBeforePct = Number(hpInfo.hpBeforePct);
      hpExtra.hpAfterPct = Number(hpInfo.hpAfterPct);
      hpExtra.hpDropPct = Number(hpInfo.hpDropPct);
    }
    c.hitstunHp = Object.keys(hpExtra).length ? hpExtra : null;
    this._schedule(endFrame, 'hitstunEnd', { charKey: c.key, token });
    this.rec.emit('HitstunStart', this._ms, {
      char: c.key, tMs: this._ms, frame: this._frame, durationFrames: stunFrames,
      heavy, dmgPct, attackResult: 'hit',
      ...hpExtra,
    });
    return { heavy, stunFrames, reset: true };
  }

  _onHitstunEnd(charKey, token) {
    const c = this._charOf(charKey);
    if (!c || !c.hitstunActive) return;
    if ((c.hitstunToken | 0) !== (token | 0)) return;     // 已被后续受击重置或死亡关闭
    this._endHitstun(c, 'expire');
  }

  /**
   * 模拟截断时由 Scheduler 调用：给所有还开着的硬直段补 HitstunEnd('sim-end')（幂等）。
   * @param {string} [reason] 默认 'sim-end'
   * @param {number} [atMs] 可选：截断时刻（建议 Scheduler 传 finalT；见 _endHitstun 说明）
   */
  closeHitstuns(reason, atMs) {
    for (const c of this.chars) {
      if (c.hitstunActive) this._endHitstun(c, reason || 'sim-end', atMs);
    }
  }

  /* ---- v0.24 / Q98：冻结 / 超载后移下一次敌人攻击（§5.8.1 / §5.12 R-E13） ---- */

  /** 调度队列里下一次尚未结算（!done && !dead）的敌人攻击事件；没有返回 null */
  _enemyPendingAttack() {
    for (const ev of this._sched) {
      if (ev && ev.kind === 'enemyAttack' && !ev.done && !ev.dead) return ev;
    }
    return null;
  }

  /**
   * 把「下一次敌人攻击」后移 extraFrames 帧；累计量写进该事件 data（EnemyAttack payload 输出用）并重排队列。
   * 只改「何时打」：事件的 data.intervalMs（→伤害 / 轻-重受击判定）完全不变。
   * @returns {number} 实际后移帧数（没有待结算攻击 → 0；不凭空造事件）
   */
  _enemyDelayPendingAttack(reason, extraFrames) {
    const df = Math.max(0, Math.round(Number(extraFrames) || 0));
    if (!(df > 0)) return 0;
    const ev = this._enemyPendingAttack();
    if (!ev) return 0;
    const d = ev.data || (ev.data = {});
    if (!d._delayBase) d._delayBase = { frame: Number(ev.frame) | 0, tMs: Number(ev.tMs) | 0 };
    ev.frame = (Number(ev.frame) | 0) + df;
    ev.tMs = tlCoreMsOf(ev.frame);
    d.delayFrames = (Number(d.delayFrames) | 0) + df;
    d.delayMs = Math.max(0, ev.tMs - (Number(d._delayBase.tMs) | 0));
    if (reason === 'freeze') d.delayFrozenFrames = (Number(d.delayFrozenFrames) | 0) + df;
    else if (reason === 'overload') d.delayOverloadFrames = (Number(d.delayOverloadFrames) | 0) + df;
    if (!Array.isArray(d.delayReasons)) d.delayReasons = [];
    d.delayReasons.push(String(reason || 'reaction'));
    this._resortSched();
    return df;
  }

  /**
   * 冻结后移帧数（Q98）。粗档 units 来自 timeline_rx 的 reaction.auraUnitsBefore / reaction.triggerUnits：
   *   新增耐久 = 2×min(冰 units, 水 units)×25（FreezeResist=0；units 缺失按 1U+1U 近似兜底）。
   * 重叠冻结：当前冻结未结束 → 耐久累加后按同一衰减模型求「新总帧数」，增量 = 新总帧数 − 旧总帧数；
   * 冻结已结束 / 尚无冻结 → 新冻结（衰减速率从 cap 重新开始，文档 Q98 允许的近似）。
   * @returns {{frames:number, durability:number, elapsed:number, overlapped:boolean}}
   */
  _enemyFreezeDelayFrames(reaction, frame) {
    const r = reaction || {};
    const auraEle = Number(r.auraEle) || 0;
    const triggerEle = Number(r.triggerEle) || 0;
    let iceUnits = 0, hydroUnits = 0;
    if (auraEle === TL_ENEMY_FREEZE_ICE_ELE) iceUnits = Math.max(0, Number(r.auraUnitsBefore) || 0);
    else if (auraEle === TL_ENEMY_FREEZE_HYDRO_ELE) hydroUnits = Math.max(0, Number(r.auraUnitsBefore) || 0);
    if (triggerEle === TL_ENEMY_FREEZE_ICE_ELE) iceUnits = iceUnits || Math.max(0, Number(r.triggerUnits) || 0);
    else if (triggerEle === TL_ENEMY_FREEZE_HYDRO_ELE) hydroUnits = hydroUnits || Math.max(0, Number(r.triggerUnits) || 0);
    let added = tlCoreFreezeDurability(iceUnits, hydroUnits);
    // 防御：旧版 tx 模块 / 未知来源没有 units 字段时按 1U+1U 近似，保证冻结仍然后移（新字段只增不改）。
    if (!(added > 0)) added = tlCoreFreezeDurability(1, 1);
    const fRaw = Number(frame);
    const f = Math.max(0, Math.round(isFinite(fRaw) ? fRaw : this._frame));
    const cur = this._enemyFreeze;
    const active = !!cur && f < (Number(cur.startFrame) | 0) + (Number(cur.frames) | 0);
    if (!active) {
      const n = tlCoreFreezeRemainingFrames(added, 0);
      this._enemyFreeze = { startFrame: f, durability: added, frames: n };
      return { frames: n, durability: added, elapsed: 0, overlapped: false };
    }
    // 冻结中再次冻结：继续同一衰减模型（d0 累加），增量 = 新总帧数 − 旧总帧数
    const durability = (Number(cur.durability) || 0) + added;
    const n = tlCoreFreezeRemainingFrames(durability, 0);
    const frames = Math.max(0, n - (Number(cur.frames) | 0));
    const elapsed = Math.max(0, f - (Number(cur.startFrame) | 0));
    cur.durability = durability;
    cur.frames = n;
    return { frames, durability, elapsed, overlapped: true };
  }

  /**
   * Reaction 事件发出后的 Q98 接线：只有 freeze / overload 会改变下一次敌人攻击时间。
   * - overload：固定 +1000ms（60 帧）；
   * - freeze：按 gcsim 冻结附着衰减模型算本次冻结时长（重叠按剩余耐久求增量）；
   * - 被反应 GCD 抑制（suppressed）的反应不发 Reaction 事件，也不后移（与「反应实际发生」口径一致）。
   * @returns {{reason:string, frames:number, durability?:number}|null} 非 freeze/overload → null
   */
  _enemyOnReaction(payload, reaction, frame) {
    const key = String((payload && payload.type) || (reaction && reaction.key) || '');
    if (key !== 'overload' && key !== 'freeze') return null;
    const s = this.tlStats;
    // 注意：这里只统计“反应发生次数”（与轴摘要从 Reaction 事件计数的口径一致）；
    // 后移帧数 enemyAttackFrozenFrames / enemyAttackOverloadFrames 在 EnemyAttack 结算时累加
    // （与 summary / 轴摘要从 EnemyAttack.delay*Frames 统计严格同口径，见 _onEnemyAttack）。
    if (key === 'overload') {
      s.enemyOverloadDelayCount = (s.enemyOverloadDelayCount | 0) + 1;
      return { reason: 'overload', frames: this._enemyDelayPendingAttack('overload', TL_ENEMY_OVERLOAD_DELAY_FRAMES) };
    }
    const info = this._enemyFreezeDelayFrames(reaction, frame);
    s.enemyFreezeCount = (s.enemyFreezeCount | 0) + 1;
    let frames = 0;
    if (info.frames > 0) frames = this._enemyDelayPendingAttack('freeze', info.frames);
    return { reason: 'freeze', frames, durability: info.durability };
  }

  /**
   * 敌人重生 / 转火（_checkEnemyKill）：清空冻结状态与调度队列里「尚未结算」的后移
   * （把被后移的 enemyAttack 恢复为基础排期，清掉 delay* 累计字段）。
   * v0.25 / D21：恢复基础排期时不得把事件拨回“过去”——若基础排期已早于当前帧（冻结把攻击推到了
   * 敌人被击杀之后），钳到当前帧结算（仍只打一次，下一次攻击从当前帧 + 新采样间隔排期）。
   * 否则事件会以过去的 tMs 被结算（世界时钟倒退、事件流乱序），轴上表现为“过去时间点 / 换人窗口 /
   * 后台角色被受击”；还可能从过去帧起连锁倒回多发攻击。
   */
  _enemyResetFreezeAndDelay() {
    this._enemyFreeze = null;
    let touched = false;
    for (const ev of this._sched) {
      if (!ev || ev.kind !== 'enemyAttack' || ev.done || ev.dead) continue;
      const d = ev.data || (ev.data = {});
      if (d._delayBase) {
        const baseFrame = Number(d._delayBase.frame) | 0;
        const baseTMs = Number(d._delayBase.tMs) | 0;
        // v0.25 / D21：基础排期已过去 → 钳到当前帧（不早于 reset 时刻）；frame/tMs 保持同口径。
        ev.frame = Math.max(baseFrame, this._frame);
        ev.tMs = Math.max(baseTMs, this._ms, tlCoreMsOf(ev.frame));
        touched = true;
      }
      delete d._delayBase;
      delete d.delayFrames;
      delete d.delayMs;
      delete d.delayReasons;
      delete d.delayFrozenFrames;
      delete d.delayOverloadFrames;
    }
    if (touched) this._resortSched();
  }

  /** v0.24 / Q98：敌人攻击后移统计 / 冻结态快照（只读；供测试 / UI / 诊断） */
  getEnemyAttackStats() {
    const s = this.tlStats || {};
    const ev = this._enemyPendingAttack();
    const ed = ev && ev.data ? ev.data : {};
    return {
      delayCount: s.enemyAttackDelayCount | 0,
      frozenFrames: s.enemyAttackFrozenFrames | 0,
      overloadFrames: s.enemyAttackOverloadFrames | 0,
      freezeCount: s.enemyFreezeCount | 0,
      overloadCount: s.enemyOverloadDelayCount | 0,
      freeze: this._enemyFreeze ? {
        startFrame: Number(this._enemyFreeze.startFrame) | 0,
        frames: Number(this._enemyFreeze.frames) | 0,
        durability: Number(this._enemyFreeze.durability) || 0,
      } : null,
      pending: ev ? {
        frame: Number(ev.frame) | 0, tMs: Number(ev.tMs) | 0,
        delayFrames: Number(ed.delayFrames) | 0,
        delayMs: Number(ed.delayMs) | 0,
        delayReasons: Array.isArray(ed.delayReasons) ? ed.delayReasons.slice() : [],
      } : null,
    };
  }

  /**
   * v0.26 / Q105（D19 修正，取代 v0.25“窗口内一律打 incoming”）：
   * 敌人攻击的受击目标 = **结算帧的当前前台**（EnemyAttack.target / HitstunStart / 扣血 / 死亡判定统一使用它）。
   *   - 换人未完成（`SwitchStart` 后、`SwitchEnd` 前）：旧前台尚未下场，仍是前台 → 打旧前台；
   *     若该次攻击使其进入受击硬直 → `_onEnemyAttack` 调 `_cancelSwap()` 取消换人、保持原前台（Q105）。
   *   - 换人完成帧（`frame >= completeFrame`）：`_onEnemyAttack` 先调 `_onSwapEnd()` 让前台与受击目标**同步**变为
   *     incoming（新前台），再取目标 → 打 incoming；原角色在该帧已下场，不再承伤。
   *   - 同帧 inputSwap（tick 先于 transition）：换人尚未开始 → 打旧前台（Q48）。
   *   - 换人窗口内未产生硬直的受击（护盾 / 无敌 / 霸体 / 伤害后死亡）不取消换人；死亡时换人照常完成。
   */
  _enemyAttackTarget() {
    return this.chars[this._foregroundSlot] || null;
  }

  /* ================= v0.27 / P3：HP 变化（治疗 / 加血 / 扣血 / 生命之契 → % 最大生命） ================= */
  // 规则表：TL_HP_MECH / TL_HP_META（数据源 tools/timeline_hp_mech.json → gen → data_timeline.js）。
  // 触发方式：
  //   t='status'：状态施加/刷新（_onEffectAdd 钩子）时按 at/every/count 排期；
  //              例：班尼特 Q 领域 tick、芭芭拉 E/七七 E/心海 E 周期治疗、芙宁娜 E 沙龙扣血。
  //   t='action'：动作起手（_startAction 钩子）时按 at/every/count 排期；例：芭芭拉 Q、希格雯 E、阿蕾奇诺重击/Q。
  //   t='hit'：非落空命中（_onHitEvent 钩子）时结算；例：芭芭拉/心海普攻重击治疗、七七符箓治疗、阿蕾奇诺 NA 消耗 BoL。
  // 折算（统一为「% 最大生命」）：%MaxHP 型直接取 pct；固定血量 flat ÷ 最大生命；ATK 倍率 atkPct × TL_HP_META.assumedAtk ÷ 最大生命。
  // 生命之契：c.bolPct（按最大生命比例，0.65 = 65% 最大生命；上限 2.0，阿蕾奇诺 35s 内 1.45）。
  // 事件：HpChange（kind=heal|drain；amountPct/beforePct/afterPct 均为「最大生命」比例，0.1715 = 17.15%）；
  //       BondOfLife（kind=gain|consume；deltaPct 为带符号变化量，同样为最大生命比例）。
  _hpMechRows() {
    return (typeof TL_HP_MECH !== 'undefined' && Array.isArray(TL_HP_MECH)) ? TL_HP_MECH : [];
  }

  _hpMechAtk() {
    const v = (typeof TL_HP_META !== 'undefined' && TL_HP_META) ? Number(TL_HP_META.assumedAtk) : NaN;
    return (isFinite(v) && v > 0) ? v : 2000;
  }

  /** 单条规则相对「施法者最大生命」的比例（pct + flat/hpMax + atkPct×假定ATK/hpMax）。 */
  _hpRowFrac(source, row) {
    const hpMax = Math.max(1, Number(source && source.hpMax) || 20000);
    let f = 0;
    if (row && isFinite(Number(row.pct))) f += Number(row.pct);
    if (row && isFinite(Number(row.flat))) f += Number(row.flat) / hpMax;
    if (row && isFinite(Number(row.atkPct))) f += Number(row.atkPct) * this._hpMechAtk() / hpMax;
    return f;
  }

  /** 施法者治疗量折算到「目标最大生命」的比例（默认全队同 charHp，二者相等；支持逐角色 hpMax 不等）。 */
  _hpTargetFrac(source, target, row) {
    const srcMax = Math.max(1, Number(source && source.hpMax) || 20000);
    const tgtMax = Math.max(1, Number(target && target.hpMax) || srcMax);
    return this._hpRowFrac(source, row) * srcMax / tgtMax;
  }

  /** 阿蕾奇诺血偿勒令等级：C2+ 恒 2 层；否则 E 后 ≥5s（300f）升为 2 层，<5s 为 1 层；无 directive 状态 = 0。 */
  _hpDirectiveLevel(c) {
    const d = c && c.hpArleDirective;
    if (!d) return 0;
    if (this._frame > Number(d.endFrame)) { c.hpArleDirective = null; return 0; }
    if ((c.cons | 0) >= 2) return 2;
    return (this._frame - (Number(d.startFrame) || 0) >= 300) ? 2 : 1;
  }

  /** 阿蕾奇诺红死之宴同步：BoL < 30% 最大生命时移除 masque-of-the-red-death（数据只在重击/Q 加状态，不会自动移除）。 */
  _hpSyncArlecchino(c) {
    if (!c || c.key !== '阿蕾奇诺') return;
    if (this._statusActive(c, 'masque-of-the-red-death') && (Number(c.bolPct) || 0) < 0.3) {
      this._removeStatusNow(c, 'masque-of-the-red-death', 'rule');
    }
  }

  _hpSourceOk(source, row) {
    if (!source || !row) return false;
    if (row.req) {
      if (!this._statusActive(source, String(row.req))) return false;
      if (row.reqAgeMin !== undefined || row.reqAgeMax !== undefined) {
        const st = source.statuses.get(String(row.req));
        const age = this._frame - (Number(st && st.startFrame) || 0);
        if (row.reqAgeMin !== undefined && age < Number(row.reqAgeMin)) return false;
        if (row.reqAgeMax !== undefined && age > Number(row.reqAgeMax)) return false;
      }
    }
    if (row.consMin !== undefined && (source.cons | 0) < Number(row.consMin)) return false;
    if (row.consMax !== undefined && (source.cons | 0) > Number(row.consMax)) return false;
    return true;
  }

  _hpTargetOk(tgt, row) {
    if (!tgt || tgt.deadFrame !== null) return false;
    const hp = Number(tgt.hpPct);
    if (row.hpLt !== undefined && !(hp < Number(row.hpLt))) return false;
    if (row.hpGt !== undefined && !(hp > Number(row.hpGt))) return false;
    if (row.bolGte !== undefined && !((Number(tgt.bolPct) || 0) >= Number(row.bolGte))) return false;
    return true;
  }

  /** 目标解析：self=施法者；active=当前前台（命中型 = 命中者）；team=全队存活；others=除施法者外存活；allies=全队存活（逐个过条件）。 */
  _hpTargets(source, row, hitOwner) {
    const mode = String((row && row.target) || 'self');
    const live = (this.chars || []).filter((c) => c && c.deadFrame === null);
    const active = this.chars[this._foregroundSlot] || null;
    if (mode === 'self') return source ? [source] : [];
    if (mode === 'active') {
      const t = hitOwner || active;
      return t ? [t] : [];
    }
    if (mode === 'team' || mode === 'allies') return live;
    if (mode === 'others') return live.filter((c) => c !== source);
    return source ? [source] : [];
  }

  _hpEmitHpChange(x) {
    const tgtMax = Math.max(1, Number(x.targetHpMax) || 20000);
    const ev = {
      tMs: this._ms, frame: this._frame,
      char: x.char, target: x.target, kind: x.kind,
      amountPct: x.amountPct, beforePct: x.beforePct, afterPct: x.afterPct,
      amountHp: Math.round(x.amountPct * tgtMax * 100) / 100,
      targetHpMax: tgtMax,
      by: x.by || x.char, action: x.action || '', actionId: (x.actionId === undefined ? null : x.actionId),
      formula: x.formula || '', src: x.src || '', rowIdx: x.rowIdx,
      trigger: x.trigger || '', overhealPct: x.overhealPct || 0,
    };
    this.rec.emit('HpChange', this._ms, ev);
    return ev;
  }

  _hpEmitBol(x) {
    const ev = {
      tMs: this._ms, frame: this._frame,
      char: x.char, target: x.target, kind: x.kind,
      deltaPct: x.deltaPct, beforePct: x.beforePct, afterPct: x.afterPct,
      by: x.by || x.char, action: x.action || '', actionId: (x.actionId === undefined ? null : x.actionId),
      formula: x.formula || '', src: x.src || '', rowIdx: x.rowIdx,
      trigger: x.trigger || '',
    };
    this.rec.emit('BondOfLife', this._ms, ev);
    return ev;
  }

  /** 排期一条 HP 规则（at 为触发后首帧；every/count 为重复 tick）。rec 非空 → 动作内事件（受 R-H4/取消规则约束）。 */
  _hpScheduleRow(row, rowIdx, opts, rec) {
    const o = opts || {};
    const startFrame = isFinite(Number(o.triggerFrame)) ? Number(o.triggerFrame) : this._frame;
    const at = Math.max(0, Number(row.at) || 0);
    const every = Math.max(0, Number(row.every) || 0);
    const count = Math.max(1, Number(row.count) || 1);
    for (let i = 0; i < count; i++) {
      const frame = startFrame + at + i * every;
      this._schedule(frame, 'hpMech', {
        row, rowIdx, sourceKey: o.ownerKey || row.c,
        trigger: o.trigger || '', srcStatus: o.srcStatus || '',
        action: o.action || '', actionId: (o.actionId === undefined ? null : o.actionId),
        triggerFrame: startFrame, tickIndex: i,
      }, rec || undefined);
    }
  }

  /** 状态施加/刷新钩子：排期 t='status' 规则；并同步阿蕾奇诺红死之宴（BoL<30% 时移除）。 */
  _hpOnStatusAdded(owner, statusKey, op, existed, rec) {
    if (!owner || !statusKey) return;
    // 阿蕾奇诺：记录血偿勒令起始/到期（directive 状态本身会在重击/Q 起手被既有规则移除；吸收时用本追踪判断）。
    if (owner.key === '阿蕾奇诺' && statusKey === 'directive') {
      const st = owner.statuses ? owner.statuses.get('directive') : null;
      const startFrame = st ? (Number(st.startFrame) || this._frame) : this._frame;
      const endFrame = st && st.endFrame !== null ? Number(st.endFrame) : (startFrame + 1800);
      owner.hpArleDirective = { startFrame, endFrame };
    }
    if (statusKey === 'masque-of-the-red-death') this._hpSyncArlecchino(owner);
    const rows = this._hpMechRows();
    if (!rows.length) return;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.t !== 'status') continue;
      if (row.c !== owner.key || row.s !== statusKey) continue;
      if (row.op && row.op !== 'any' && row.op !== op) continue;
      this._hpScheduleRow(row, i, {
        ownerKey: owner.key, triggerFrame: this._frame,
        trigger: 'status:' + statusKey + ':' + op, srcStatus: statusKey,
        action: rec ? (rec.a || '') : '', actionId: rec ? rec.actionId : null,
      }, null);
    }
  }

  /** 动作起手钩子：排期 t='action' 规则（挂 rec.events；R-H4 前被打断作废，释放后保留）。 */
  _hpOnActionStart(c, rec, v) {
    if (!c || !rec) return;
    const rows = this._hpMechRows();
    if (!rows.length) return;
    const p = String((rec && rec.p) || '');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.t !== 'action' || row.c !== c.key) continue;
      if (row.a !== rec.a) continue;
      if (row.p !== undefined && String(row.p) !== p) continue;
      this._hpScheduleRow(row, i, {
        ownerKey: c.key, triggerFrame: rec.startFrame + (rec.holdShift || 0), trigger: 'action:' + rec.a,
        action: rec.a, actionId: rec.actionId,
      }, rec);
    }
  }

  /** 命中钩子（仅非落空命中）：结算 t='hit' 规则（支持 by='any' 与逐规则 ICD）。 */
  _hpOnHit(hitOwner, rec, hmIdx) {
    if (!hitOwner || !rec) return;
    const rows = this._hpMechRows();
    if (!rows.length) return;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.t !== 'hit') continue;
      const byAny = row.by === 'any';
      if (!byAny && row.c !== hitOwner.key) continue;
      // by='any'：施法者为 row.c（如七七符箓）；by='self'：施法者 = 命中者（芭芭拉/心海/阿蕾奇诺）。
      const source = byAny ? this._charOf(row.c) : hitOwner;
      if (!source || source.deadFrame !== null) continue;
      if (row.a && row.a !== 'any' && row.a !== rec.a) continue;
      if (row.p !== undefined && String(row.p) !== String(rec.p || '')) continue;
      if (!this._hpSourceOk(source, row)) continue;
      const icd = Math.max(0, Number(row.icd) || 0);
      if (icd > 0) {
        if (!source.hpMechIcd) source.hpMechIcd = {};
        const next = Number(source.hpMechIcd[i]) || 0;
        if (this._frame < next) continue;
        source.hpMechIcd[i] = this._frame + icd;
      }
      this._hpApplyRow(row, i, source, {
        action: rec.a || '', actionId: rec.actionId, trigger: 'hit:' + (rec.a || ''), hitOwner,
      });
    }
  }

  /** 执行一条已到期的 HP 规则（由 _onHpMech 调用；hit 型直接走 _hpOnHit → _hpApplyRow）。 */
  _hpApplyRow(row, rowIdx, source, ctx) {
    const x = ctx || {};
    if (!row || !source) return;
    const kind = String(row.kind || '');
    const hitOwner = x.hitOwner || null;
    const action = x.action || '';
    const actionId = (x.actionId === undefined ? null : x.actionId);
    const trigger = x.trigger || '';
    const formula = String(row.formula || '');
    const src = String(row.src || '');
    const evChar = hitOwner ? hitOwner.key : source.key;   // 动作轴挂载归属：命中型挂在命中动作上
    const atk = this._hpMechAtk();

    if (kind === 'bol_gain') {
      if (hitOwner && hitOwner !== source) return;
      if (!this._hpSourceOk(source, row)) return;
      const level = row.directive ? this._hpDirectiveLevel(source) : 0;
      if (row.directive && !level) return;
      const frac = row.directive
        ? (level >= 2 ? Number(row.pct2) : Number(row.pct))
        : this._hpRowFrac(source, row);
      if (!isFinite(frac) || frac <= 0) return;
      const before = Number(source.bolPct) || 0;
      const capStatus = String(row.capStatus || '');
      const cap = (capStatus && this._statusActive(source, capStatus)) ? Number(row.cap) : Number(row.hardCap || 2);
      const capEff = (isFinite(cap) && cap > 0) ? cap : 2;
      const after = Math.max(0, Math.min(capEff, before + frac));
      // 源码 skill.go:153-165：吸收后无论是否被 35s 上限截断，血偿勒令都会被消耗。
      if (row.consumeReq && row.req) this._removeStatusNow(source, String(row.req), 'hpMechanic');
      const actual = after - before;
      if (actual > 1e-9) {
        source.bolPct = after;
        const dynFormula = row.directive
          ? ('吸收血偿勒令·' + level + ' 层：' + (level >= 2 ? '1.3' : '0.65') + '×最大生命')
          : formula;
        this._hpEmitBol({
          char: source.key, target: source.key, kind: 'gain',
          deltaPct: actual, beforePct: before, afterPct: after,
          by: source.key, action, actionId, formula: dynFormula, src, rowIdx, trigger,
        });
      }
      // 吸收后消耗血偿勒令（既有 TL_STATUS_END_ACTION 已在重击/Q 起手移除 directive 状态；这里清追踪）。
      if (row.directive) source.hpArleDirective = null;
      this._hpSyncArlecchino(source);
      return;
    }

    if (kind === 'bol_consume') {
      if (hitOwner && hitOwner !== source) return;
      if (!this._hpTargetOk(source, row)) return;
      const before = Number(source.bolPct) || 0;
      const pct = Number(row.pctOfBol) || 0;
      const actual = Math.max(0, Math.min(before, before * pct));
      if (actual > 1e-9) {
        const after = before - actual;
        source.bolPct = after;
        this._hpEmitBol({
          char: source.key, target: source.key, kind: 'consume',
          deltaPct: -actual, beforePct: before, afterPct: after,
          by: source.key, action, actionId, formula, src, rowIdx, trigger,
        });
      }
      this._hpSyncArlecchino(source);
      return;
    }

    if (kind === 'bol_heal') {
      // 阿蕾奇诺 Q：治疗量先用当前生命之契抵扣，再回血；清空 BoL。实际回血 = 0.5×BoL + 1.5×ATK。
      if (hitOwner && hitOwner !== source) return;
      if (source.deadFrame !== null) return;
      const hpMax = Math.max(1, Number(source.hpMax) || 20000);
      const beforeBol = Number(source.bolPct) || 0;
      const healFrac = (Number(row.pctOfBol) || 0) * beforeBol + (Number(row.atkPct) || 0) * atk / hpMax;
      const before = source.hpPct;
      const actual = Math.max(0, Math.min(healFrac, 1 - before));
      if (beforeBol > 1e-9) {
        source.bolPct = 0;
        this._hpEmitBol({
          char: source.key, target: source.key, kind: 'consume',
          deltaPct: -beforeBol, beforePct: beforeBol, afterPct: 0,
          by: source.key, action, actionId,
          formula: 'Q 治疗消耗当前生命之契（先抵扣治疗量）', src, rowIdx, trigger,
        });
      }
      if (actual > 1e-9) {
        source.hpPct = before + actual;
        this._hpEmitHpChange({
          char: source.key, target: source.key, kind: 'heal',
          amountPct: actual, beforePct: before, afterPct: source.hpPct, targetHpMax: hpMax,
          by: source.key, action, actionId, formula, src, rowIdx, trigger,
          overhealPct: Math.max(0, healFrac - actual),
        });
      }
      this._hpSyncArlecchino(source);
      return;
    }

    if (kind !== 'heal' && kind !== 'drain') return;
    const targets = this._hpTargets(source, row, hitOwner);
    for (const tgt of targets) {
      if (!tgt || tgt.deadFrame !== null) continue;
      if (!this._hpTargetOk(tgt, row)) continue;
      const hpMax = Math.max(1, Number(tgt.hpMax) || 20000);
      const frac = this._hpTargetFrac(source, tgt, row);
      if (!isFinite(frac) || frac <= 0) continue;
      const before = tgt.hpPct;
      if (kind === 'heal') {
        // 源码 arlecchino.go:79-82：阿蕾奇诺忽略其他角色的治疗（只接受自身 Q 治疗）。
        if (tgt.key === '阿蕾奇诺' && source.key !== '阿蕾奇诺') {
    this._noteOnce('arle-ignore-external-heal', 'info',
      '阿蕾奇诺只接受自身 Q 治疗：其他角色的治疗 / 加血对她无效（arlecchino/arlecchino.go:79-82）；她的生命之契由自身 Q 治疗清除。', { noTime: true });
          continue;
        }
        const actual = Math.max(0, Math.min(frac, 1 - before));
        if (actual > 1e-9) {
          tgt.hpPct = before + actual;
          this._hpEmitHpChange({
            char: evChar, target: tgt.key, kind: 'heal',
            amountPct: actual, beforePct: before, afterPct: tgt.hpPct, targetHpMax: hpMax,
            by: source.key, action, actionId, formula, src, rowIdx, trigger,
            overhealPct: Math.max(0, frac - actual),
          });
        }
      } else {
        const actual = Math.max(0, Math.min(frac, before));
        if (actual > 1e-9) {
          tgt.hpPct = Math.max(0, before - actual);
          this._hpEmitHpChange({
            char: evChar, target: tgt.key, kind: 'drain',
            amountPct: actual, beforePct: before, afterPct: tgt.hpPct, targetHpMax: hpMax,
            by: source.key, action, actionId, formula, src, rowIdx, trigger,
          });
          if (tgt.hpPct <= 1e-9) this._killChar(tgt);
        }
      }
    }
    if (source.key === '阿蕾奇诺' || (hitOwner && hitOwner.key === '阿蕾奇诺')) this._hpSyncArlecchino(source.key === '阿蕾奇诺' ? source : hitOwner);
  }

  _onHpMech(d) {
    const data = d || {};
    const row = data.row;
    if (!row) return;
    const source = this._charOf(data.sourceKey || row.c);
    if (!source || source.deadFrame !== null) return;
    // 状态触发的周期 tick：状态已被提前移除/到期 → 不再执行（如 E 被覆盖 / 自然结束后的残余排期）。
    if (data.srcStatus && !this._statusActive(source, data.srcStatus)) return;
    if (!this._hpSourceOk(source, row)) return;
    // v0.27：机制假设说明（不是某个时间轴时刻发生的事件）→ noTime，不显示时刻
    this._noteOnce('hp-mech-assumption', 'info',
      '治疗 / 加血 / 扣血 / 生命之契统一折算为「% 最大生命」：% 最大生命型直接取%；固定血量 ÷ 角色最大生命（settings.charHp，默认 20000）；攻击力倍率 × 假定攻击力 ' + this._hpMechAtk() + '；行内为实测实际治疗量（天赋 10 + 角色固有治疗加成）；圣遗物 / 武器 / 命座等额外治疗加成未建模；生命之契按最大生命比例直接转%。', { noTime: true });
    this._hpApplyRow(row, data.rowIdx, source, {
      action: data.action || '', actionId: data.actionId, trigger: data.trigger || '', hitOwner: null,
    });
  }

  _onEnemyAttack(data) {
    const d = data || {};
    const nowFrame = this._frame;
    // v0.26 / Q105：与 SwitchEnd 同帧时先完成换人（前台与受击目标同步替换为 incoming），再结算本次攻击；
    // 这样“换人结束帧”不会打到旧前台，也不会误触发受击硬直取消。正常相位下 swapEnd 事件随后到达时 no-op。
    if (this._swapPending && nowFrame >= (this._swapPending.completeFrame | 0)) this._onSwapEnd();
    let intervalMs = Number(d.intervalMs);
    if (!isFinite(intervalMs) || intervalMs <= 0) {
      // 兼容旧事件（没有 data.intervalMs）：第一次回退到 1s，之后按实际间隔
      intervalMs = this._lastEnemyAttackFrame === null
        ? TL_ENEMY_FIRST_ATTACK_MS
        : Math.max(1, tlCoreRound((nowFrame - this._lastEnemyAttackFrame) * 1000 / 60));
    }
    this._lastEnemyAttackFrame = nowFrame;
    const dmgPct = 70 * tlCoreClamp(intervalMs / 10000, 0, 1);   // §5.8.1：70% × clamp(interval/10s)
    const heavy = intervalMs > 5000;                              // 重受击：间隔 > 5s（最大间隔的一半）
    // v0.26 / Q105：结算帧的当前前台（换人窗口内 = 旧前台；完成帧已先同步为 incoming）。
    const target = this._enemyAttackTarget();
    // 下一次攻击 = 上次攻击 + 新采样间隔（§5.8.1 / Q33）
    const nextMs = this._sampleAttackIntervalMs();
    this._schedule(nowFrame + Math.max(1, tlCoreRound(nextMs * 60 / 1000)), 'enemyAttack', { intervalMs: nextMs });
    if (!target || target.deadFrame !== null) return;
    // 命中判定顺序（§5.8.2）：无敌 → 护盾 → 霸体 → 命中
    let result;
    if (target.invincibleUntil > nowFrame) result = 'invincible';
    else if (this._hasShield(target)) result = 'shield';
    else if (target.superArmorUntil > nowFrame) result = 'superarmor';
    else result = 'hit';
    // v0.43-2：记录本次敌人攻击的实际 HP 前/后/扣血（轴面判定实际下降用，不改判定/数值行为）。
    const hpBeforePct = target.hpPct;
    if (result === 'hit' || result === 'superarmor') {
      target.hpPct = Math.max(0, target.hpPct - dmgPct / 100);
    }
    const hpAfterPct = target.hpPct;
    const hpDropPct = Math.max(0, (hpBeforePct - hpAfterPct) * 100);   // 百分点（与 dmgPct 同单位），由同源前后值计算
    // v0.24 / Q98：本事件此前被冻结 / 超载后移的累计量（未后移 = 0 / 空数组）。
    // intervalMs / dmgPct / heavy 仍取原采样 interval（伤害与轻-重受击判定不受后移影响）。
    // 统计口径：delayCount / FrozenFrames / OverloadFrames 全部在**结算时**累加
    //（与引擎 tlBuildSummary / 轴 tlAxesSummary 从事件流统计的口径严格一致；
    //  模拟结束前未结算的后移不计入 summary，也不计入 tlStats）。
    const delayFrames = Number(d.delayFrames) | 0;
    const delayMs = Math.max(0, Number(d.delayMs) | 0);
    const delayFrozenFrames = Math.max(0, Number(d.delayFrozenFrames) | 0);
    const delayOverloadFrames = Math.max(0, Number(d.delayOverloadFrames) | 0);
    if (delayFrames > 0) {
      this.tlStats.enemyAttackDelayCount = (this.tlStats.enemyAttackDelayCount | 0) + 1;
      this.tlStats.enemyAttackFrozenFrames = (this.tlStats.enemyAttackFrozenFrames | 0) + delayFrozenFrames;
      this.tlStats.enemyAttackOverloadFrames = (this.tlStats.enemyAttackOverloadFrames | 0) + delayOverloadFrames;
    }
    this.rec.emit('EnemyAttack', this._ms, {
      tMs: this._ms, target: target.key, dmgPct, intervalMs, result,
      heavy, hpPct: target.hpPct, hpBeforePct, hpAfterPct, hpDropPct,
      delayFrames,
      delayMs,
      delayReasons: Array.isArray(d.delayReasons) ? d.delayReasons.slice() : [],
      delayFrozenFrames,
      delayOverloadFrames,
    });
    if (result === 'hit') {
      this._applyHitstun(target, intervalMs, dmgPct, { hpBeforePct, hpAfterPct, hpDropPct });
      // v0.28：待定长按被受击打断 → 先按“当前帧松开”结算成 ActionStart@press，再由 _endAction('interrupt') 收尾
      //（R-H4 首个命中/效果前打断会回滚 CD/资源/世界级效果；N1 自然结束后的空档长按直接作废）。
      if (this._hold && this._hold.charKey === target.key) this._resolveHoldForInterrupt(target);
      if (target.action) this._endAction(target, 'interrupt');
      // v0.26 / Q105：换人窗口内原前台进入受击硬直 → 取消换人、保持原前台；原角色受击硬直照常保留。
      // 若该次命中直接击杀原角色（目标已死亡 / 或在下方 _killChar 死亡），不取消换人：允许换人照常完成、incoming 上场。
      if (this._swapPending && target.hpPct > 0) this._cancelSwap('hitstun');
    }
    if (target.hpPct <= 0) this._killChar(target);
  }

  _killChar(c) {
    if (c.deadFrame !== null) return;
    c.deadFrame = this._frame;
    c.deathTMs = this._ms;
    if (this._hold && this._hold.charKey === c.key) this._resolveHoldForInterrupt(c);
    if (c.action) this._endAction(c, 'death');
    this._abortCharlotteHold(c, 'death');
    if (this._hold && this._hold.charKey === c.key) this._hold = null;
    if (this._moveHold && this._moveHold.charKey === c.key) this._moveHold = null;   // v0.36：死亡清按住移动延续
    // R-A2–A5 / R-A9：死亡清空腾空/滑翔/持续冲刺状态
    if (c.sprint && c.sprint.active) this._endSprint(c, 'death');
    c.grounded = true;
    c.airborneKind = 'none';
    c.fallFrom = 0;
    c.fallUntil = 0;
    c.landFrame = 0;
    c.glide = false;
    c.airToken = (c.airToken | 0) + 1;
    c.persistentAir = false;
    c.persistentAirKey = '';
    // v0.35 / C：死亡清掉下落识别提前恢复标记（actual state 已全部回地面 → 后续识别必为 ground）
    c.plungeRecogGround = false;
    c.plungeRecogFrame = 0;
    c.plungeRecogActionId = 0;
    c.plungeRecogToken = (c.plungeRecogToken | 0) + 1;
    this._syncRecogHist(c);                       // v0.27 / P2：死亡清空腾空 → 识别可用性历史
    this._endHitstun(c, 'death');                 // 硬直段以 death 收尾（与最近一条 Start 配对）
    if (this._buffer && this._buffer.charKey === c.key) this._buffer = null;  // 死亡后不再消耗输入
    this.rec.emit('Death', this._ms, { char: c.key, tMs: this._ms });
    if (!this._death) this._death = { char: c.key, key: c.key, frame: this._frame, tMs: this._ms, truncateFrame: this._frame + TL_ENEMY_DEATH_TRUNCATE_FRAMES };
  }

  /** 队伍里的风元素角色数（双风共鸣，§5.10；由 Scheduler 设置） */
  setAnemoResonance(fn) { this._anemoResonance = typeof fn === 'function' ? fn : null; }
}

/* 兼容：契约里提到的全局入口名（部分文档写作 GameWorld） */
const TLGameWorld = TLWorld;
