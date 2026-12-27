/* 动作轴预览：调度器（毫秒时钟）——纯函数、可 Node 直接跑（不依赖 DOM / import）
 *
 * 依据：历史接口文档 §3 / §4 / §7，历史设计文档 §5.2 / §5.3 / §5.4 / §5.8 / §5.10。
 *
 * tlSimulate({strategy, team, settings, seed}) 返回 {ok, events, chars, durationMs, summary, diagnostics, seed}。
 * 复用 core.js 的 expandPriorities / parseActionString / buildExpression / consHasRequirement（**不重写解析**）。
 */

/* ---------------- 时序常量（契约 §7；允许被 settings 覆盖的从 settings 取） ---------------- */

const TL_BGI_TIMING = {
  // ---- 动作间约 0.1s 的两段固定识别（本轮唯一一次共享截图；所有检测项共用，不再按检测项数量/单项识别分别加时） ----
  // 依据：用户实测“不切人时动作之间约 0.1s”；按 Q63 拆为两段固定值（与 OCR识别用时/古树检测用时采样无关：
  // 那两档只用于独立的单项识别，如 E CD OCR、Q 就绪 ONNX、切人/ready 轮询、战斗结束检测、未知识别）。
  condEvalRecogMs: 50,         // 每轮条件求值识别（共享截图；所有检测项共用）——固定值，不是采样
  actionSwitchRecogMs: 50,     // 动作级切人识别（所有检测项共用）：动作内第一条非宏指令触发的 Switch() 截图+模板识别；
                               // 不论动作是否指定角色、是否真的切人，每次执行动作都固定加一次
  jitterMinMs: 1, jitterMaxMs: 3,
  attackHitMs: 200,            // attack 每次点击后的 Sleep
  chargeDefaultMs: 1000,
  // ---- E 技能 CD 检测（BGI 0.67.0 源码精确模型） ----
  // e 点按（Avatar.cs:609-636 UseSkill）：按键后 **35ms 轮询 + 200ms 窗口**；
  // 每轮 = Sleep(35) + 截图 + AfterUseSkill（分类/OCR）；窗口内未记录 → 超时补检 1 次；
  // 仍失败 → ApplyFallback（ESkillCdTracker.cs:36-41 硬编码名单）。
  ePollMs: 35, eWindowMs: 200,
  // keyup/keypress(E)（CombatCommand.cs:323-359 TryTriggerESkillCdCheck + ESkillCdTracker.cs:59-114）：
  // 200ms 防抖（短时间多次触发只保留最后一次）+ 到期后最多 4 次 OCR（读到 CD>0 立即停，否则间隔 100ms）+ 兜底；
  // 检测是**后台异步**的，不阻塞指令时间；记录时刻 = 识别完成时刻（R-O1）。
  eDebounceMs: 200, eOcrRetryCount: 4, eOcrRetryGapMs: 100,
  // ApplyFallback 的硬编码名单（ESkillCdTracker.cs:36-41 CdFallbackMap）
  eFallbackSetFull: ['莉奈娅'], eFallbackMinRemaining: ['玛薇卡', '法尔伽'],
  // 兜底用的“完整 CD”（秒）：源码 ApplyFallback 读 DefaultAutoFightConfig.CombatAvatarMap 的 SkillCd
  // （combat_avatar.json；SkillCd>0 优先，否则 SkillHoldCd）。仅当 world 时序数据取不到时使用
  // （例如 莉奈娅 没有 gcsim 时序数据）；数值来自 0.67.0 源码资产，不是估算。
  eFallbackFullCdSec: { '玛薇卡': 15, '法尔伽': 12, '莉奈娅': 18 },
  eHoldMs: 1000,               // 通用长按：InputChannelBase.cs:95-98 KeyType.Hold = KeyDown+Sleep(1000)+KeyUp
  // 纳西妲/坎蒂丝长按 E 特化（AvatarSpecialActions.cs:147-202，SpecializedRules/ExecuteUseSkillSpecialized）：
  //  - 分派条件：(动作=UseSkill, 角色) 命中 且 args.Hold=true；命中后 Avatar.UseSkill **直接 return**
  //    （Avatar.cs:591-593）→ 不进入 0.2s CD 检测、**不写 CD 记录**（AfterUseSkill/LastSkillTime 都不执行）。
  //  - 按键是**逐段 Sleep 的序列**（不是一次 KeyHold）：
  //    纳西妲 = KeyDown(E) → Sleep(300) → 10×(MoveMouseBy(1000,0) + Sleep(50)) → Sleep(300) → KeyUp(E) = 1100ms，
  //             并处在 AvatarRecognition.BeginExclusiveOperation 内（v1 无逐帧检测/索敌可跳过，只写诊断）；
  //    坎蒂丝 = KeyDown(E) → Sleep(3000) → KeyUp(E) = 3000ms（源码未包 BeginExclusiveOperation）。
  //  - 帧表/动作轴不变：引擎仍按 hold 变体起手/结束；这里只决定 BGI 侧按键与阻塞时间。
  eSpecialHoldMs: { '纳西妲': 1100, '坎蒂丝': 3000 },
  eSpecialHoldSegments: {
    '纳西妲': [
      { ms: 300 },
      { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 },
      { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 },
      { ms: 50, moveX: 1000 }, { ms: 50, moveX: 1000 },
      { ms: 300 },
    ],
    '坎蒂丝': [{ ms: 3000 }],
  },
  // ---- 特化重击（AvatarSpecialActions.cs:204-440；Avatar.Charge ms==0 → 1000 再分派，Avatar.cs:1196-1209） ----
  // 分派不按角色名单硬编码在每个指令里，而是 (动作=Charge, 角色) 表：那维莱特 / 恰斯卡 / 桑多涅。
  // 源码按键节拍（世界时钟按拍推进；MoveMouseBy 无世界效果，v1 不模拟鼠标/镜头）：
  //  - 那维莱特：KeyDown(LMB) → while (ms>=0) { MoveMouseBy(1000*dpi,0); ms-=50; Sleep(50) } → KeyUp；
  //    注意源码是 **while (ms >= 0)**，1000ms 会多跑最后一拍 → 阻塞 1050ms（21 拍）。
  //  - 恰斯卡：KeyDown(LMB) → tick 从 -4 起，每拍按分段速率 MoveMouseBy(rateX*50*dpi, rateY*50*dpi)；
  //    tick=(tick+1)%100; Sleep(25); ms-=25 → 1000ms 阻塞 1025ms（41 拍）。
  //  - 桑多涅（v0.27 修订；AvatarSpecialActions.cs:304-436）：KeyDown(LMB) → while (elapsed < ms) {
  //    截图/识别（截图帧 = 当前世界时刻）：① (elapsed>=3s 起)红温连续 3 次 → 提前退出；② 血条/伤害数字追踪 →
  //    lastSeen=now；③ 没看到且 now-(lastSeen??start)>=1.5s（仅无传奇血条）→ 提前退出；④ 脱锁 >=LockLostWaitTime
  //    (settings.lockLostWaitMs，默认 0.5s) → MoveMouseBy(1000*dpi,0) 转视角；Sleep(frameIntervalMs) } → KeyUp。
  //    “红温”= 截图帧的 Power Overdrive 状态（≥100 进入 / <50 退出，19 帧进入延迟；gcsim charge.go:341-385）：
  //    调度侧读 world.sandroneOverdriveAt(key, 截图时刻)（纯历史查询，不预测未来/不回写）；不再用 decoding_power>=100 近似。
  //    目标可见性复用“战斗中持续索敌”模型：普通血条（敌人存活+在画面内，非传奇）或伤害数字（命中后 ~1s 可见，
  //    damageNumberMode=disable 时不可见）；世界BOSS 的传奇血条不进血条追踪分支且抑制 1.5s 早退（:360/:404）。
  //    循环每拍 = TargetingDetectionInterval（设置 targetingIntervalMs，默认 50ms；v1 不额外折算识别成本）。
  //  三者都在 AvatarRecognition.BeginExclusiveOperation 内（检测/索敌跳过；v1 无逐帧检测/索敌可跳过，只写诊断）。
  specialChargeTickMs: 50,          // 那维莱特每拍 Sleep(50)
  chascaChargeTickMs: 25,           // 恰斯卡每拍 Sleep(25)
  chascaChargeTickStart: -4,        // 源码 `int tick = -4;`（前 7 拍走高速段）
  sandroneOverheatAfterMs: 3000,    // 距重击开始 >=3s 才检测红温（:333）
  sandroneOverheatHits: 3,          // 连续 3 次命中红温 → 提前退出（:338-341）
  sandroneLockLostMs: 1500,         // 目标丢失 >=1.5s → 提前退出（硬编码 1.5s，:404；仅无传奇血条时）
  sandroneSpinStepPx: 1000,         // 脱锁旋转 MoveMouseBy(1000*dpi,0)（:413）；持续索敌是 250*dpi（:537）
  qRoundMs: 200,               // 每轮：按 Q + 200ms
  qSuccessMs: 1500,            // 成功 / 进入 CD 后的等待
  qMaxRounds: 10,
  // ready 轮询 / 动作级切人轮询（BGI Avatar.Switch）的每轮识别成本不写死：
  // 轮询模板识别属于「古树检测」性能检测项 → 每轮用 Math.round(ancientSample()) 采样一次。
  readySleepMs: 10, readyPollMs: 150, readyMaxPolls: 20,
  switchPollMs: 250, switchMaxRounds: 30,
  // v0.26 / Q106：Avatar.Switch() 第 10 次失败后的 PerformUnstuckAction（Avatar.cs:448-460）：
  //   Jump → Sleep(200) → 随机方向 KeyDown → Drop(X)+SwitchMember → Sleep(1000) → NormalAttack(LMB) → ReleaseAll
  // 方向集合 UnstuckDirections = MoveForward/Backward/Left/Right（W/S/A/D）；决策随机（用 seed rng，保证可复现）。
  switchUnstuckAtRound: 10,
  switchUnstuckJumpSleepMs: 200,
  switchUnstuckAfterSwitchMs: 1000,
  switchUnstuckDirections: ['W', 'S', 'A', 'D'],
  noHitDelayMs: 200,
  ensureCastMaxRetries: 5,
  ensureCastResetMs: 200,      // ReleaseAll + 普攻 + Drop + 200ms
  ensureCastExtraMs: 30,
  // ---- 战斗结束检测（历史设计文档 §5.3 / 附录 A：AutoFightTask.cs:102-135,654-795；AutoFightJsonTask.cs:279-313） ----
  // v0.19 默认值口径 = 内置默认战斗设置 §1/§2（用户实际 BGI 设置），不是 BGI 源码默认值：
  // DelayTime 1500→400；DetectDelay 450→400；CheckTime 5→0.4；Paimon 75→200；BlockCheck 0→1；
  // RotaryFactor 默认 12（旋转步进 50 + Mapping[12]/2 = 25ms）。
  // 检测的识别成本（截图 + 黄/白像素，或派蒙模板）不写死：每次检测进入时用 Math.round(ancientSample()) 采样一次
  // （= 「古树检测」性能检测项；能检测到敌人时也直接套用它）。战斗结束检测的时间在“动作间约 0.1s”之外额外追加。
  checkTimeMs: 400,            // FastCheck 最小间隔（CheckTime，秒→ms；0 = 只按人名触发）
  checkDelayMs: 400,           // 检测前延时 DelayTime（打开编队界面前；角色覆盖见 checkDelayTimes）
  checkSwitchDelayMs: 50,      // CheckAfterSwitchAvatar 且角色变化时的前延时
  checkDetectMs: 400,          // 按 L 后到像素检测（DetectDelayTime）
  checkPaimonMs: 200,          // 派蒙提前返回的检测延时（设置 0.2s；源码默认约 0.075s）
  checkSkipMax: 5,             // 敌人可见连续跳过上限（超过后强制检测，避免卡死）
  // 旋转寻敌的步进延时由 settings.rotaryFactor 决定（AutoFightSeek.cs:246-249,392）：
  // 50 + round(RotaryFactorMapping[factor] / divisor)，rotaryFactor<=12 时 divisor=2、>12 时 1.3。
  // 注意：TXT 结束检查路径（isEndCheck=true）首轮寻敌额外有“按 W 前进 100ms”；JSON FastCheck 调用
  // SeekAndFightAsync 时不传 isEndCheck（AutoFightJsonTask.cs:304-305 只传 delay/detectDelay），
  // 因此 JSON 路径**没有**这 100ms，不得再出现固定 150ms 的“找到”成本（checkSeekFoundMs 已删除）。
  checkBlockMaxSec: 10,        // BlockCheckBeforeBattleSeconds 值域 0–10（源码 clamp）
  // v0.43-3：旋转寻敌接近按键（JSON 路径默认固定正前方；是否还需接近由既有剩余接近标量>0编码为BGI height=3；已到位=7不接近）
  // MoveForward KeyDown → Task.Delay(1000, ct).Wait() → KeyUp（:318-323 首屏 found / :421-426 旋转后 found 的后台 Task.Run）
  seekApproachHoldMs: 1000,
  // ---- 持续索敌 / 世界BOSS 伤害数字（历史设计文档 §5.3；AvatarRecognition.cs:422-562） ----
  targetingIntervalMs: 50,     // TargetingDetectionInterval（后台循环间隔；v1 按主循环轮次结算，只记录）
  lockLostWaitMs: 500,         // LockLostWaitTime：脱锁等待 0.5s 后转视角
  damageNumberVisibleMs: 1000, // 命中后伤害数字可见时长（R-E7 目测约 1s）
  // ---- 大世界BOSS 脱锁旋转近似（Q67 / R-E12；只影响持续索敌的可见性/诊断与时间轴说明，不模拟镜头角度） ----
  // 依据：旋转寻敌以「2 秒一圈」为基准（用户实测）；旋转寻敌的鼠标步进 ≈ 屏宽/6（1920 下 320px/步，
  // AutoFightSeek.cs:377-390 imageWidth/6）；战斗中持续索敌脱锁旋转 MoveMouseBy(250,0)、50ms 间隔
  // （AvatarRecognition.cs:527-539）。故 N = 2 × (320/250) = 2.56s/圈。
  // 一圈里 N/4 秒算“对准敌人”；起旋时刻已过了上一次对准的中心 N/8，再经 3N/4 偏离后到达下一次对准 →
  // 从起旋到“恢复看见敌人”= N/8 + 3N/4 = 7N/8 = 2.24s。不按像素速度重算、不读 settings.zoom；
  // 以 1920 屏宽为基准（2560 时 N≈3.41s，本近似不覆盖）。
  targetingSpinBaseSec: 2,          // 用户实测「旋转寻敌 2 秒一圈」基准
  targetingSpinSeekStepPx: 320,     // 旋转寻敌鼠标步进 = 1920/6（AutoFightSeek.cs:377-390 的 imageWidth/6）
  targetingSpinTargetStepPx: 250,   // 持续索敌脱锁旋转 MoveMouseBy(250,0)、50ms 间隔（AvatarRecognition.cs:527-539）
  targetingSpinNSec: 2 * (320 / 250),                                  // = 2.56s/圈
  targetingSpinResumeMs: Math.round(2 * (320 / 250) * 1000 * 7 / 8),   // 7N/8 = 2240ms 后恢复“看见敌人”
  startupMinMs: 17, startupMaxMs: 33,
  preActionDelayMs: 300,
  timeoutMs: 120000,
  enemyDeathTruncateMs: 2000,
};

/* 契约 §5 的默认设置（引擎侧兜底副本；UI 正常会把 state.ui.timeline 归一化后传进来） */
const TL_FALLBACK_SETTINGS = {
  ping: { min: 75, avg: 80, max: 85 },
  scene: 'overworld',
  ocr: { min: 28, avg: 30, max: 35 },       // v0.31 发布默认
  ancient: { min: 4, avg: 5, max: 6 },      // v0.31 发布默认
  startSlot: 1,
  travelerGender: '荧',
  travelerElement: 1,
  cons: {},
  er: {},
  startEnergyPct: 100,
  durationSec: 120,
  dropRate: 100,
  transfer: { min: 3, avg: 10, max: 30 },
  lowHpThreshold: 30,
  charHp: 20000,
  seed: '',
  zoom: 10,                              // v0.37：默认 10×（与 core.js DEFAULT_TL_SETTINGS.zoom 同口径；引擎副本只透传不使用）
  // ---- 战斗结束检测 / 旋转寻敌 / 持续索敌（v0.19 默认值 = 内置默认战斗设置 §1/§2；
  //      不是 BGI 源码默认值。旧本地存档缺字段时补这些默认，已存在的值不主动覆盖；
  //      v0.31 起这些调试字段在 tlNormalizeSettings 中锁死为内置默认值 TL_LOCKED_DEBUG_DEFAULTS） ----
  fightFinishDetect: true,              // FightFinishDetectEnabled：FastCheck 与 check 指令的总开关
  fastCheck: true,                      // FastCheckEnabled：主循环命中后的快速战斗结束检测
  fastCheckParams: '0.4',               // 源码格式参数串：数字=CheckTime(秒)、人名=CheckNames
  checkTimeMs: TL_BGI_TIMING.checkTimeMs,   // 由 fastCheckParams 的数字解析（0.4 → 400ms）
  checkAfterSwitchAvatar: true,         // CheckAfterSwitchAvatar：切人后（而非切人前）检测
  skipFightEndCheckWhenEnemyVisible: false,
  blockCheckBeforeBattleSeconds: 1,     // BlockCheckBeforeBattleSeconds（秒，0–10；源码 clamp）
  checkPaimonEnabled: true,             // PaimonEndCheckEnabled
  checkPaimonMs: TL_BGI_TIMING.checkPaimonMs,
  rotateFind: true,                     // RotateFindEnemyEnabled（与“敌人可见跳过”互斥）
  rotaryFactor: 12,                     // RotaryFactor 1–13 整数（12 → 步进 25ms）
  checkBeforeBurst: false,              // CheckBeforeBurst（Q 前检测；JSON 策略路径不读取，仅记录）
  isFirstCheck: true,                   // IsFirstCheck（尝试面向敌人；JSON 策略路径不读取，仅记录）
  checkDelayMs: TL_BGI_TIMING.checkDelayMs,
  checkDelayTimes: { '钟离': 1400 },    // DelayTimes：'角色名' -> 检测前延时 ms（默认钟离 1.4s）
  checkDetectMs: TL_BGI_TIMING.checkDetectMs,
  checkSwitchDelayMs: TL_BGI_TIMING.checkSwitchDelayMs,
  combatTargeting: true,                // EnableCombatTargeting：战斗中持续索敌（v1 固定布尔，不再 null=按场景）
  lockLostWaitMs: TL_BGI_TIMING.lockLostWaitMs,
  targetingIntervalMs: TL_BGI_TIMING.targetingIntervalMs,
  damageNumberMode: 'color',            // DamageNumberRecognitionMode：'disable'|'ocr'|'color'
  checkNames: [],
};

const TL_SCENES = ['overworld', 'worldboss', 'domain'];
const TL_TRAVELER_ELEMENT_NAMES = ['', '冰', '火', '水', '雷', '风', '岩', '草'];
/** 伤害数字识别模式（BGI DamageNumberRecognitionMode）：禁用 / OCR 识别 / 颜色识别 */
const TL_DAMAGE_NUMBER_MODES = ['disable', 'ocr', 'color'];
/** 旋转因子映射表（AutoFightSeek.cs:246-250 RotaryFactorMapping，1–13） */
const TL_ROTARY_FACTOR_MAPPING = {
  1: 100, 2: 90, 3: 80, 4: 70, 5: 60, 6: 45, 7: 30, 8: 15, 9: 6, 10: 1, 11: -10, 12: -50, 13: -60,
};

/**
 * 旋转寻敌的“旋转一次”步进延时（AutoFightSeek.cs:392 `Task.Delay(50 + (int)(adjustedX / adjustedDivisor))`）：
 *  - adjustedX = RotaryFactorMapping[rotaryFactor]；
 *  - adjustedDivisor = rotaryFactor <= 12 ? 2 : 1.3（AutoFightSeek.cs:267-268）；
 *  - 用户默认 rotaryFactor=12 → adjustedX=-50，50 + (-50/2) = 25ms（docs §2 第 10 项）。
 * @param {number} rotaryFactor 1–13（越界按 clamp 后取值）
 * @returns {number} 旋转步进延时 ms（负数按 0 兜底，防御）
 */
function tlRotaryStepDelayMs(rotaryFactor) {
  const f = tlCoreClamp(Math.round(tlNumOr(rotaryFactor, 12)), 1, 13);
  const adjustedX = TL_ROTARY_FACTOR_MAPPING[f];
  const divisor = f <= 12 ? 2 : 1.3;
  return Math.max(0, 50 + Math.round(adjustedX / divisor));
}

/**
 * v0.43-3 返工：AutoFightSeek.SeekAndFightAsync 对候选血条连通域 height 的真实判定。
 * 源码 AutoFightSeek.cs:318-343（首张）/ :421-437（旋转后第二张）：
 *  - 3..6：Task.Run(MoveForwardTask.MoveForwardAsync(...)) 后台按新截图接近，方法返回 false（找到敌人）；
 *  - 7..24：返回 false，但不启动接近任务（固定血条 x=758/722 且 height=7/8 的首屏附加旋转不在此函数建模）；
 *  - height < 3 或 > 25：首屏直接 return null（不是敌人）；
 *  - height === 25：源码不命中任何返回分支，继续 while 的下一轮；由调用方决定如何简化。
 * 这里的整数与比较顺序逐字对应源码。BGI 没有欧氏测距器；它用血条包围盒高度作近远代理。
 */
function tlBgiSeekObservationVerdict(height) {
  const h = Number(height);
  if (h > 2 && h < 7) return 'approach';
  if (h > 6 && h < 25) return 'enemy-no-approach';
  if (h < 3 || h > 25) return 'not-enemy';
  return 'continue';
}

/**
 * v0.43-3 补正（默认距离来源）：编辑器不是真实图像/镜头几何，默认可见观测的“远近”必须来自既有
 * World 的“剩余接近时间”标量（_approachRemainMs(atMs)，R-A20/Q94；也就是攻击落空同源的剩余接近距离模型）。
 * - remain > 0：编辑器已有语义=还没有到位、仍需接近（单手剑/双手剑/长柄普攻/重击也会判落空）；
 * - remain === 0：已经足够近，不需要再接近（世界BOSS/秘境固定0继承此语义）。
 * BGI AutoFightSeek.cs 只有血条连通域 height 的分类，没有读取编辑器的标量。因此默认抽象观测把它编码成
 * **类别代表值**（不是声称真实像素测出来）：仍需接近 → height=3（BGI 3..6 接近带的下界）；已到位 → height=7
 * （BGI 7..24 “是敌人但不启动接近”带的下界）。两类的 x/y 固定正前方中心 (920,450)，不因距离改变位置。
 * 这样 height=3 进入真实 BGI 判定会得到“中心上部3..6→W hold”，height=7 则外层不 Task.Run、不产生接近 hold。
 * 双风 /1.1、夏洛蒂长按E慢区0.5×、转火/重生重采样都沿用原标量，不在本函数复制。
 */
function tlSeekDefaultHeightFromApproachRemain(remainMs) {
  const r = Number(remainMs);
  if (!Number.isFinite(r) || r < 0) return null;
  return r > 0 ? 3 : 7;
}

/**
 * v0.43-3 返工：AutoFightSeek.MoveForwardTask.MoveForwardAsync 的纯判定（AutoFightSeek.cs:48-230）。
 * 它先重新 CaptureToRectArea（不是复用 Seek 的首/二张截图），在截图的 1570/1920×970/1080 左上 ROI
 * 里取 threshold 后**第一个**4连通域 stats[0..3]=(x,y,height)。BGI 无真实世界距离或测距仪，这里判的是
 * 该血条的屏幕 x/y/height。返回值：
 *  - {kind:'hold', keys:[...], holdMs:1000}：后续在 Task.Run 内顺序 KeyDown 各键、等 1000ms、顺序 KeyUp；
 *  - {kind:'tap', keys:['S']}：SimulateAction(MoveBackward) 默认 KeyPress（单次点按）；
 *  - {kind:'none', keys:[]}：该分支不移动。
 * 分支顺序/严格边界直接照源码：外层首先 x<580 || x>1315 || y>800，含 y===800 与 x===500/1315 的回退；
 * 中心区域 x∈[580,1315] 且 y<=800，命中向前长按还要求 x∈(500,1315)、y<800、height∈[3,6]。
 */
function tlBgiApproachDecision(x, y, height) {
  x = Number(x); y = Number(y); height = Number(height);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height)) return { kind: 'none', keys: [], holdMs: 0 };
  const hold = (keys) => ({ kind: 'hold', keys: keys.slice(), holdMs: TL_BGI_TIMING.seekApproachHoldMs });
  const tapBackward = () => ({ kind: 'tap', keys: ['S'], holdMs: 0 });
  const none = () => ({ kind: 'none', keys: [], holdMs: 0 });
  if (x < 580 || x > 1315 || y > 800) {
    if (x < 500 && y < 800) return height <= 6 ? hold(['W', 'A']) : none();
    if (x > 1315 && y < 800) return height <= 6 ? hold(['W', 'D']) : none();
    if (x < 500 && y > 800) return height <= 6 ? hold(['S', 'A']) : none();
    if (x > 1315 && y > 800) return height <= 6 ? hold(['S', 'D']) : none();
    if (y < 800) return height <= 6 ? hold(['W']) : none();
    if (y > 800) return height <= 6 ? hold(['S']) : none();
    // 源码 :178-191：外层兜底。只有 height>6 且 x!==920 才单次 MoveBackward；height<=6 什么都不做。
    return height > 6 && x !== 920 ? tapBackward() : none();
  }
  // 中心区（x 580..1315，y<=800）；以下分支次序与源码 :195-229 一致。
  if (height > 6) return tapBackward();
  if (x < 1315 && x > 500 && y < 800 && height > 2) return hold(['W']);
  if (x < 1315 && x > 500 && y > 800 && height > 2) return hold(['S']); // 中心区已排除 y>800，保留源码不可达分支形状
  return tapBackward(); // height<3（:220）以及其余边界（x=1315 / y=800）都单次 MoveBackward
}

/* ---------------- 设置归一化 ---------------- */

function tlNumOr(v, def) {
  const n = Number(v);
  return isFinite(n) ? n : def;
}

/** 布尔兜底（与 core.js 的 tlSetBoolOr 同口径）：undefined/null 用默认值，否则按真假值转换。
 *  v0.19 的检测/索敌默认值来自 内置默认战斗设置，旧存档缺字段补默认、已存在值不覆盖。 */
function tlBoolOr(v, def) {
  return (v === undefined || v === null) ? !!def : !!v;
}

function tlNormDist(raw, def) {
  let d = def || { min: 0, avg: 0, max: 0 };
  if (raw && typeof raw === 'object') {
    let min = tlNumOr(raw.min, d.min);
    let avg = tlNumOr(raw.avg, d.avg);
    let max = tlNumOr(raw.max, d.max);
    if (min > max) { const t = min; min = max; max = t; }
    if (avg < min) avg = min;
    if (avg > max) avg = max;
    return { min, avg, max };
  }
  if (raw !== undefined && raw !== null && raw !== '') {
    const n = tlNumOr(raw, d.avg);
    return { min: n, avg: n, max: n };
  }
  return { min: d.min, avg: d.avg, max: d.max };
}

/** 距离分布 clamp 到 [lo,hi]（先由 tlNormDist 保证 min≤avg≤max；clamp 单调，顺序不变） */
function tlClampDist(d, lo, hi) {
  return {
    min: tlCoreClamp(d.min, lo, hi),
    avg: tlCoreClamp(d.avg, lo, hi),
    max: tlCoreClamp(d.max, lo, hi),
  };
}

/**
 * FastCheck 参数解析（对齐 AutoFightTask.TaskFightFinishDetectConfig.ParseCheckTimeString）：
 * 字符串用分号分割，纯数字 = CheckTime（秒），其余 = CheckNames（人名）。
 * 额外支持 settings.checkTimeMs / checkTimeSec / checkNames 覆盖，便于引擎调用方/测试直接指定。
 */
function tlParseCheckConfig(r) {
  const D = TL_FALLBACK_SETTINGS;
  let timeMs = Number.isFinite(Number(r.checkTimeMs)) ? Number(r.checkTimeMs)
    : (Number.isFinite(Number(r.checkTimeSec)) ? Number(r.checkTimeSec) * 1000 : D.checkTimeMs);
  const names = new Set();
  // 默认 fastCheckParams = '0.4'（docs §2 第 3 项）：缺字段时用默认，显式传空串则保持“无参数串”
  const rawParams = (r.fastCheckParams === undefined || r.fastCheckParams === null)
    ? D.fastCheckParams : r.fastCheckParams;
  if (typeof rawParams === 'string' && rawParams.trim()) {
    for (const segment of rawParams.split(';')) {
      const s = String(segment || '').trim();
      if (!s) continue;
      const n = Number(s);
      if (Number.isFinite(n)) { timeMs = Math.round(n * 1000); continue; }   // 数字 = CheckTime（秒）
      names.add(s);                                                          // 人名 = CheckNames
    }
  }
  if (Array.isArray(r.checkNames)) {
    for (const n of r.checkNames) {
      const s = String(n === undefined || n === null ? '' : n).trim();
      if (s) names.add(s);
    }
  }
  return { checkTimeMs: Math.max(0, Math.round(tlNumOr(timeMs, D.checkTimeMs))), checkNames: Array.from(names) };
}

/**
 * @param {object} [raw]
 * @param {{allowDebugOverrides?:boolean}} [opts] allowDebugOverrides 仅内部测试用（保留被锁定行为的回归测试能力）
 */
function tlNormalizeSettings(raw, opts) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const D = TL_FALLBACK_SETTINGS;
  // v0.31：「调试用选项」字段锁定。raw 上的 `_allowDebugOverrides` 标记只由内部测试夹具产出
  //（UI 存档路径先经 core.js 的 normalizeTlSettings，`_` 字段会被丢弃、不会带此标记）。
  const allowDebugOverrides = !!(opts && opts.allowDebugOverrides === true) || r._allowDebugOverrides === true;
  const lowHp = tlNumOr(r.lowHpThreshold, D.lowHpThreshold);
  const checkCfg = tlParseCheckConfig(r);
  // v0.19：所有检测/索敌开关都从 内置默认战斗设置 的默认值补齐（旧存档缺字段补默认，已有值不覆盖）
  const rotateFind = tlBoolOr(r.rotateFind, D.rotateFind);
  // DelayTimes：角色名 → 前延时 ms（源码 ParseFastCheckEndDelayString 的“名字,秒”格式）。
  // 缺字段时用默认 {'钟离':1400}；显式给了（含空对象）则按给定值（不主动覆盖旧存档里的已存在值）。
  let delayTimes;
  if (r.checkDelayTimes === undefined || r.checkDelayTimes === null) {
    delayTimes = Object.assign({}, D.checkDelayTimes);
  } else {
    delayTimes = {};
    if (typeof r.checkDelayTimes === 'object') {
      for (const [k, v] of Object.entries(r.checkDelayTimes)) {
        const n = Number(v);
        if (Number.isFinite(n)) delayTimes[String(k)] = Math.max(0, Math.round(n));
      }
    }
  }
  const damageNumberMode = TL_DAMAGE_NUMBER_MODES.includes(String(r.damageNumberMode || ''))
    ? String(r.damageNumberMode)
    : D.damageNumberMode;
  const out = {
    ping: tlNormDist(r.ping, D.ping),
    scene: TL_SCENES.includes(r.scene) ? r.scene : D.scene,
    ocr: tlNormDist(r.ocr, D.ocr),
    ancient: tlNormDist(r.ancient, D.ancient),
    startSlot: tlCoreClamp(Math.round(tlNumOr(r.startSlot, D.startSlot)), 1, 4),
    travelerGender: r.travelerGender === '空' ? '空' : '荧',
    travelerElement: tlCoreClamp(Math.round(tlNumOr(r.travelerElement, D.travelerElement)), 1, 7),
    cons: (r.cons && typeof r.cons === 'object') ? r.cons : {},
    // ER 的 0–500% 值域由 core.js 的 normalizeTlSettings 负责（另一代理）；这里原样透传、不做任何 clamp 或改写
    er: (r.er && typeof r.er === 'object') ? r.er : {},
    startEnergyPct: tlCoreClamp(tlNumOr(r.startEnergyPct, D.startEnergyPct), 0, 100),
    durationSec: tlCoreClamp(tlNumOr(r.durationSec, D.durationSec), 10, 600),   // Q36：10–600 秒
    dropRate: tlCoreClamp(tlNumOr(r.dropRate, D.dropRate), 0, 500),   // 契约 §5 / ui_timeline.js / core.js 都是 0–500%
    transfer: tlClampDist(tlNormDist(r.transfer, D.transfer), 1, 60),           // Q36：1–60 秒（min ≤ avg ≤ max 保持）
    lowHpThreshold: lowHp === 33 ? 33 : 30,
    charHp: Math.max(1, tlNumOr(r.charHp, D.charHp)),
    seed: r.seed,
    zoom: tlNumOr(r.zoom, D.zoom),       // v0.37：缺省 → 默认 10×（与 core.js 同口径）
    // ---- 战斗结束检测 / 旋转寻敌 / 持续索敌（v0.19 默认值；docs §1/§2） ----
    fightFinishDetect: tlBoolOr(r.fightFinishDetect, D.fightFinishDetect),
    fastCheck: tlBoolOr(r.fastCheck, D.fastCheck),
    // fastCheckParams：缺字段补默认 '0.4'；显式字符串原样保留（解析规则不变：纯数字=秒、人名=CheckNames）
    fastCheckParams: (r.fastCheckParams === undefined || r.fastCheckParams === null)
      ? D.fastCheckParams
      : String(r.fastCheckParams),
    rotateFind,
    // 与源码一致：旋转寻敌 与 “敌人可见时跳过” 互斥（AutoFightConfig 的两个 partial changed 方法）
    skipFightEndCheckWhenEnemyVisible: !rotateFind && tlBoolOr(r.skipFightEndCheckWhenEnemyVisible, D.skipFightEndCheckWhenEnemyVisible),
    blockCheckBeforeBattleSeconds: tlCoreClamp(tlNumOr(r.blockCheckBeforeBattleSeconds, D.blockCheckBeforeBattleSeconds), 0, TL_BGI_TIMING.checkBlockMaxSec),
    checkPaimonEnabled: tlBoolOr(r.checkPaimonEnabled, D.checkPaimonEnabled),
    checkAfterSwitchAvatar: tlBoolOr(r.checkAfterSwitchAvatar, D.checkAfterSwitchAvatar),
    checkDelayMs: Math.max(0, Math.round(tlNumOr(r.checkDelayMs, D.checkDelayMs))),
    checkDetectMs: Math.max(0, Math.round(tlNumOr(r.checkDetectMs, D.checkDetectMs))),
    checkPaimonMs: Math.max(0, Math.round(tlNumOr(r.checkPaimonMs, D.checkPaimonMs))),
    checkSwitchDelayMs: Math.max(0, Math.round(tlNumOr(r.checkSwitchDelayMs, D.checkSwitchDelayMs))),
    checkDelayTimes: delayTimes,
    checkTimeMs: checkCfg.checkTimeMs,
    checkNames: checkCfg.checkNames,
    // 旋转速度（1–13 整数）；步进延时 = 50 + mapping[factor]/divisor（tlRotaryStepDelayMs）
    rotaryFactor: tlCoreClamp(Math.round(tlNumOr(r.rotaryFactor, D.rotaryFactor)), 1, 13),
    // Q 前检测 / 尝试面向敌人：JSON 策略路径不读取（TXT 专用设置），只记录值 + 一条诊断
    checkBeforeBurst: tlBoolOr(r.checkBeforeBurst, D.checkBeforeBurst),
    isFirstCheck: tlBoolOr(r.isFirstCheck, D.isFirstCheck),
    // 战斗中持续索敌：v0.19 固定布尔（旧存档的 null = 按场景 → 回退默认 true）
    combatTargeting: (r.combatTargeting === undefined || r.combatTargeting === null)
      ? D.combatTargeting : !!r.combatTargeting,
    lockLostWaitMs: Math.max(0, tlNumOr(r.lockLostWaitMs, D.lockLostWaitMs)),
    targetingIntervalMs: tlCoreClamp(Math.round(tlNumOr(r.targetingIntervalMs, D.targetingIntervalMs)), 10, 1000),
    damageNumberMode,
    dropParticles: r.dropParticles === undefined ? true : !!r.dropParticles,
  };
  // v0.31：「调试用选项」字段锁死为内置默认值（旧存档 / 直接传参 / 篡改值一律强制覆盖）
  if (typeof TL_DEBUG_SETTINGS_LOCKED !== 'undefined' && TL_DEBUG_SETTINGS_LOCKED) {
    if (!allowDebugOverrides) {
      for (const k of Object.keys(TL_LOCKED_DEBUG_DEFAULTS)) {
        const lv = TL_LOCKED_DEBUG_DEFAULTS[k];
        out[k] = (lv && typeof lv === 'object') ? JSON.parse(JSON.stringify(lv)) : lv;
      }
    } else {
      out._allowDebugOverrides = true;   // 显式解锁的测试设置：让 tlSimulate 内部再次归一化时保留这些覆盖值
    }
  }
  return out;
}

/* ---------------- 队伍解析与校验 ---------------- */

function tlHashSeed(seed) {
  if (seed === undefined || seed === null || seed === '') return (Math.random() * 4294967296) >>> 0;
  const n = Number(seed);
  if (isFinite(n)) return (Math.round(n) >>> 0);
  const s = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** 某角色当前生效的命座（= 已勾选目标命座里最大的那个；0 = 没有启用高命手法） */
function tlConsLevelOf(actions, character) {
  let k = 0;
  if (typeof consHasRequirement !== 'function' || typeof consActiveState !== 'function') return k;
  for (const a of (actions || [])) {
    if (String(a.character || '') !== String(character || '')) continue;
    if (!consHasRequirement(a)) continue;
    if (consActiveState(a)) k = Math.max(k, Number(a.consTarget) || 0);
  }
  return k;
}

function tlTravelerKey(settings, travelers) {
  const el = settings.travelerElement;
  if (travelers && travelers[el]) return String(travelers[el]);
  return `旅行者（${TL_TRAVELER_ELEMENT_NAMES[el] || '冰'}）`;
}

/**
 * 队伍校验 + 世界角色初始化参数。
 * @returns {ok, error, errorCode, names, keys, chars, publicChars, byName, keyOf}
 */
function tlBuildRoster(team, settings, diag, actions) {
  const chars = (typeof TL_CHARS !== 'undefined' && TL_CHARS) ? TL_CHARS : null;
  const noTimeline = (typeof TL_NO_TIMELINE !== 'undefined' && Array.isArray(TL_NO_TIMELINE)) ? TL_NO_TIMELINE : [];
  const travelers = (typeof TL_TRAVELER !== 'undefined' && TL_TRAVELER) ? TL_TRAVELER : null;
  const bad = (code, msg) => ({ ok: false, errorCode: code, error: msg });

  if (!Array.isArray(team) || team.length !== 4) {
    return bad('team-invalid', `时间轴模拟需要 4 人队伍（当前 ${Array.isArray(team) ? team.length : 0} 人）：请选择 4 名角色并按 1–4 号位排好`);
  }
  const names = team.map((x) => (typeof x === 'string' ? x : (x && (x.name || x.key)) || '').trim());
  if (names.some((n) => !n)) return bad('team-invalid', '队伍中有空角色：请选择 4 名角色');
  const uniq = new Set(names);
  if (uniq.size !== 4) return bad('team-invalid', '队伍中有重复角色：4 个号位必须是不同角色');
  if (uniq.has('奇偶·男性') && uniq.has('奇偶·女性')) {
    return bad('team-invalid', '「奇偶·男性」与「奇偶·女性」不能同时出战（奇偶角色本身没有时序数据，也无法模拟）');
  }
  if (!chars || !Object.keys(chars).length) {
    return bad('no-timeline', '时序数据（data_timeline.js）尚未生成：请先运行 node tools/gen_timeline_data.mjs 生成数据后再模拟');
  }

  const byName = new Map();
  const worldChars = [];
  const publicChars = [];
  const keys = [];
  for (let slot = 0; slot < 4; slot++) {
    const editorName = names[slot];
    let key = editorName;
    let display = editorName;
    if (editorName === '旅行者') {
      key = tlTravelerKey(settings, travelers);
      display = '旅行者';
    } else if (/^旅行者[（(]/.test(editorName)) {
      key = editorName;
      display = '旅行者';
    }
    const def = chars[key] || null;
    if (!def) {
      const why = noTimeline.includes(editorName) ? '该角色没有 gcsim 时序数据' : '时序数据里没有该角色（可能名称不一致）';
      return bad('no-timeline', `「${editorName}」暂无时序数据：${why}，无法模拟。请换一名角色或重新生成数据`);
    }
    const consRaw = Object.prototype.hasOwnProperty.call(settings.cons, display)
      ? Number(settings.cons[display])
      : (Object.prototype.hasOwnProperty.call(settings.cons, key) ? Number(settings.cons[key]) : tlConsLevelOf(actions, display));
    // T15：publicChars 也要带 cons（0..6），轴聚合据此过滤 C1–C6 增益类别
    const cons = tlCoreClamp(isFinite(consRaw) ? consRaw : 0, 0, 6);
    const erDefined = Object.prototype.hasOwnProperty.call(settings.er, display)
      || Object.prototype.hasOwnProperty.call(settings.er, key);
    const erRaw = Object.prototype.hasOwnProperty.call(settings.er, display)
      ? Number(settings.er[display])
      : (Object.prototype.hasOwnProperty.call(settings.er, key) ? Number(settings.er[key]) : 200);
    // T6：ER=0 就是 0%（不再把 0 当成“未设置”回退 200%）；只有缺键或非法值才用默认 200%
    const er = erDefined && isFinite(erRaw) ? erRaw : 200;
    worldChars.push({
      key, name: display, slot, def,
      cons,
      er,   // 契约 §6.2 默认元素充能效率 200%
      energyStartPct: settings.startEnergyPct / 100,
      hpMax: settings.charHp,
      el: def.el, wp: def.wp, rarity: def.rarity,
    });
    publicChars.push({ key, name: display, el: def.el || 0, slot, cons });
    keys.push(key);
    byName.set(display, key);
    byName.set(key, key);
    if (display !== editorName) byName.set(editorName, key);
  }
  const keyOf = (name) => {
    if (!name) return null;
    return byName.get(String(name)) || null;
  };
  return { ok: true, names, keys, chars: worldChars, publicChars, byName, keyOf };
}

/* ---------------- 指令执行辅助 ---------------- */function tlMouseKeyOf(args) {
  const a = String((args && args[0]) || 'left').toLowerCase();
  if (a === 'right') return 'RMB';
  if (a === 'middle') return 'MMB';
  return 'LMB';
}

function tlVkToWorldKey(arg) {
  const s = String(arg === undefined || arg === null ? '' : arg).trim().toUpperCase().replace(/^VK_/, '');
  if (!s) return null;
  if (s === 'E' || s === 'Q' || s === 'X') return s;
  if (s === 'SPACE') return 'Space';
  if (s === 'SHIFT' || s === 'LSHIFT' || s === 'RSHIFT') return 'Shift';
  if (s === 'LBUTTON') return 'LMB';
  if (s === 'RBUTTON') return 'RMB';
  if (s === 'MBUTTON') return 'MMB';
  if (['W', 'A', 'S', 'D'].includes(s)) return s;
  if (/^[1-4]$/.test(s)) return s;
  // v0.43-4：编辑器认可的合法按键码全部放行：BGI User32Helper.ToVk 可编码的字母/数字/功能键（原先未建模的）转为不透明键
// 进入 core 全局原始输入 FIFO，参与按到达容量门限/按住/ReleaseAll/清旧 hold；不造动作/轴/诊断。数字键 1..N 由 core 按对应槽位走
  // SwitchMemberN（本次未确认的 0/5-9/越界数字和不映射键按不透明键处理）。
  if (/^[0-9]$/.test(s)) return s;
  if (/^[A-Z]$/.test(s)) return s;
  if (['ESCAPE', 'TAB', 'RETURN', 'BACK', 'DELETE', 'CONTROL', 'MENU'].includes(s)) return s;
  if (/^F([1-9]|1[0-2])$/.test(s)) return s;
  return null;
}

/* ---------------- 策略动作的兜底归一化 ----------------
 * 正常路径传进来的是编辑器 state.strategy（动作上有 conditionText / morePriorities[].text）。
 * 这里额外兼容“直接把 BetterGI JSON 原样传进来”的调用方：condition.expression → conditionText，
 * morePriorities[].expression → text。不修改原对象（只按需浅拷贝）。
 */
function tlPrepareActions(list) {
  return (Array.isArray(list) ? list : []).map((a) => {
    if (!a || typeof a !== 'object') return a;
    let out = a;
    const hasText = typeof a.conditionText === 'string' && a.conditionText.trim() !== '';
    const condExpr = a.condition && typeof a.condition === 'object' && typeof a.condition.expression === 'string'
      ? a.condition.expression : '';
    if (!hasText && condExpr) out = Object.assign({}, a, { conditionText: condExpr });
    const mps = Array.isArray(a.morePriorities) ? a.morePriorities : null;
    if (mps && mps.some((mp) => mp && mp.text === undefined && typeof mp.expression === 'string')) {
      if (out === a) out = Object.assign({}, a);
      out.morePriorities = mps.map((mp) => (mp && mp.text === undefined && typeof mp.expression === 'string'
        ? Object.assign({}, mp, { text: mp.expression }) : mp));
    }
    return out;
  });
}

/** 条目里“触发条件原文”（tooltip 用：不用组装后的 expression，避免混入队友/命座条件） */
function tlEntryConditionText(entry) {
  const e = entry || {};
  if (typeof e.condition === 'string' && e.condition) return e.condition;
  if (typeof e.conditionText === 'string' && e.conditionText) return e.conditionText;
  const act = e.action || {};
  if (typeof e.source === 'string' && e.source.startsWith('额外条件')) {
    const m = /#(\d+)/.exec(e.source);
    const idx = m ? Math.max(0, Number(m[1]) - 1) : -1;
    const mp = (idx >= 0 && Array.isArray(act.morePriorities)) ? act.morePriorities[idx] : null;
    if (mp && typeof mp.text === 'string' && mp.text.trim()) return mp.text.trim();
  }
  return String(act.conditionText || '').trim();
}

/* ---------------- 入口 ---------------- */

function tlCondEval(ast, env) {
  return condEval(ast, env);
}

/** 毫秒 → 游戏帧（与引擎 tlCoreFrameOf 同口径：floor(ms*60/1000)）。
 *  E CD 的读取必须在**截图时刻**的帧上算（R-O1），因此不能直接用 world 当前帧。 */
function tlSchedFrameOf(ms) {
  const n = Number(ms);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.floor(n * 60 / 1000);
}

/** 特殊资源 key → 中文名（TL_RES.names + TL_META.stats.resources.namesZh；缺失回退英文 key）。
 *  P3 / §2.1：ENGINE 的 qReadyDetail 用 'resource:<name>' 表达资源不足，这里只做展示映射。 */
function tlSchedResNameZh(name) {
  const res = (typeof TL_RES !== 'undefined' && TL_RES) ? TL_RES : null;
  const meta = (typeof TL_META !== 'undefined' && TL_META) ? TL_META : null;
  const names = (res && Array.isArray(res.names)) ? res.names.map(String) : [];
  const zh = (meta && meta.stats && meta.stats.resources && Array.isArray(meta.stats.resources.namesZh))
    ? meta.stats.resources.namesZh : [];
  const i = names.indexOf(String(name));
  return (i >= 0 && zh[i]) ? String(zh[i]) : String(name);
}

/** world.qReadyDetail(key).reasons → 中文原因文案（§4.8）。
 *  没有 detail（ENGINE 未合入）时返回旧文案；reasons 未知项原样列出，便于后续扩展。 */
function tlSchedQReasonText(reasons) {
  const names = {
    energy: '能量不足', cd: 'Q 冷却中', hitstun: '受击硬直', dead: '角色已死亡',
    'variant-forbid': '特殊 Q 的 pr 门槛不满足',
    // v0.27 / P2（R-O5 修订）：下落攻击 / 普通腾空 / 滑翔 / NS 结束后的下落阶段 → 当前帧 Q 图标不可识别（非“没就绪”）
    unrecognizable: '当前状态 Q 图标不可识别（下落攻击/腾空）',
  };
  const out = [];
  for (const r0 of (reasons || [])) {
    const r = String(r0);
    if (/^resource:/.test(r)) out.push(`特殊资源不足（${tlSchedResNameZh(r.slice(9))}）`);
    else out.push(names[r] || r);
  }
  return out.length ? out.join('、') : '能量不足 / 特殊 Q 的 pr 门槛 / Q CD / 硬直';
}

/**
 * v0.23 / Q95（R-U13）：单角色 Q 就绪快照（决策段 tooltip 用）。
 *
 * 口径：主循环每轮**截图那一帧**（roundStart，世界时钟尚未推进）抓取；`roundStart` 世界真值 = 截图帧
 * （§5.2.5），所以不读任何“识别完成后的未来状态”。数据来源 `world.qReadyDetail(key)`：
 *   `{ ok, reasons, detail:{ qKind, qCdLeftSec?, energy, energyMax, burstCost, resources?, blocked? } }`
 * 缺字段时防御式回退：qCdLeftSec → `world.qCdLeftSec` → `charState().cd.Q` 帧差；
 * energy/energyMax/burstCost → `charState()` → 角色对象。
 *
 * Q95 修复：
 *  1) 快照补 `energy` / `energyMax` / `burstCost` / `energyMin`：`energyMin` = 本轮 `blocked[].need` 里
 *     **最小**的能量门槛（多个候选都被能量挡住时，达到最小门槛即可解锁最容易的候选；特殊 Q 的 `pr[0]`
 *     常小于角色级 `burstCost`，例如瓦雷莎/菲林斯 30 vs 70/80）；
 *  2) engine 在 `cd` / `dead` / `hitstun` 早退分支**不填** `detail.resources`，这里用截图帧 `c.res` 按
 *     engine 同一口径（候选 `pr[2]` 门槛 → 角色全部已建模资源）兜底补齐，避免 Q 冷却期间资源值消失。
 *
 * v0.26 / P2：可选第 3 参 `atMs`（= roundStart 截图帧）→ 传 `world.qReadyDetail(key, atMs)` 读该帧快照缓存；
 * 缺省时与原调用完全一致（现场求值）。`world` 未合入 atMs 语义时第 2 参被忽略，自动退回旧行为。
 * 提取成顶层函数（world 显式传入）便于测试直接构造特殊 Q 状态；主循环内的 `qSnapOne(c, roundStartMs)` 只是绑定 world 的薄包装。
 * 旧字段（key/name/ready/qKind/reasons/qCdLeftSec/resources）语义与顺序不变，只追加新字段，旧消费方兼容。
 */
function tlSchedQSnapOne(world, c, atMs) {
  const key = String((c && c.key) || '');
  let d = null;
  try { if (world && typeof world.qReadyDetail === 'function') d = world.qReadyDetail(key, atMs); } catch (err) { d = null; }
  const detail = (d && d.detail) ? d.detail : {};
  const reasons = (d && Array.isArray(d.reasons)) ? d.reasons.map(String) : [];
  const ready = !!(d && d.ok);
  const numOr = (v, def) => { const n = Number(v); return isFinite(n) ? n : def; };
  let st = null;
  try { if (world && typeof world.charState === 'function') st = world.charState(key); } catch (err) { st = null; }

  // qCdLeftSec：优先 ENGINE detail.qCdLeftSec；其次 world.qCdLeftSec(key)；再次 charState().cd.Q 帧差
  let qCdLeftSec = 0;
  let gotDl = false;
  const dl = (detail && detail.qCdLeftSec !== undefined && detail.qCdLeftSec !== null)
    ? Number(detail.qCdLeftSec) : NaN;
  if (isFinite(dl)) { qCdLeftSec = Math.max(0, dl); gotDl = true; }
  if (!gotDl && world && typeof world.qCdLeftSec === 'function') {
    const v = Number(world.qCdLeftSec(key));
    if (isFinite(v)) { qCdLeftSec = Math.max(0, v); gotDl = true; }
  }
  if (!gotDl) {
    try {
      if (st && st.cd && isFinite(Number(st.cd.Q))) {
        qCdLeftSec = Math.max(0, (Number(st.cd.Q) - world.frame) / 60);
      }
    } catch (err) { /* 引擎旧版本：保持 0（tooltip 防御） */ }
  }

  // Q95：元素充能快照（对应 roundStart 世界真值；energyMax<=0 的角色没有能量门槛，轴侧不显示）
  const energy = numOr(detail.energy, numOr(st && st.energy, numOr(c && c.energy, 0)));
  const energyMax = numOr(detail.energyMax, numOr(st && st.energyMax, numOr(c && c.energyMax, 0)));
  const burstCost = numOr(detail.burstCost, numOr(st && st.burstCost, numOr(c && c.burstCost, 0)));
  // energyMin：blocked[].need 里的能量门槛（多个取最小 = 解锁最容易候选所需门槛；特殊 Q 的 pr[0] 在此暴露）
  // 契约 §2 把 blocked 记在返回对象顶层、engine 实际放在 detail 内 → 两处都兼容。
  const blocked = (detail && Array.isArray(detail.blocked)) ? detail.blocked
    : ((d && Array.isArray(d.blocked)) ? d.blocked : []);
  let energyMin = null;
  for (const b of blocked) {
    if (!b || String(b.reason || '') !== 'energy') continue;
    const n = Number(b.need);
    if (!isFinite(n) || !(n > 0)) continue;
    energyMin = (energyMin === null) ? n : Math.min(energyMin, n);
  }

  const resources = [];
  const pushRes = (name, zh, value, max, min) => {
    const n = String(name || '');
    if (!n) return;
    // min：资源下限门槛；0 / 缺失 = 无门槛 → null（轴侧只在有门槛时显示「门槛 ≥N」，避免“门槛 ≥0”噪声）
    const mn = Number(min);
    resources.push({
      name: n,
      zh: String(zh || tlSchedResNameZh(n)),
      value: isFinite(Number(value)) ? Number(value) : 0,
      max: isFinite(Number(max)) ? Number(max) : 0,
      min: (isFinite(mn) && mn > 0) ? mn : null,
    });
  };
  const engineRes = Array.isArray(detail.resources) ? detail.resources
    : ((d && Array.isArray(d.resources)) ? d.resources : null);
  if (engineRes && engineRes.length) {
    for (const r of engineRes) {
      if (!r) continue;
      pushRes(r.name || r.resName || tlSchedResNameZh(r.resIdx), r.zh, r.value, r.max, r.min);
    }
  } else if (c && c.res && typeof c.res === 'object') {
    // Q95 兜底（engine cd/dead/hitstun 早退分支 detail.resources 为空）：用截图帧角色资源补齐。
    // 门槛口径与 engine 的 _qReadyResourceList 一致：先取 burst 变体 pr[2] 门槛（同 resIdx 取最小值），
    // 有门槛时只列门槛资源、无门槛时列该角色全部已建模资源（min=null）。
    const mins = new Map();
    for (const v of (Array.isArray(c.variants) ? c.variants : [])) {
      if (!v || v.a !== 'burst') continue;
      for (const p of (v.pr || [])) {
        if (!Array.isArray(p) || (Number(p[0]) | 0) !== 2) continue;
        const idx = Number(p[1]) | 0;
        const mn = Number(p[2]);
        if (!isFinite(mn) || !(mn > 0)) continue;
        mins.set(idx, mins.has(idx) ? Math.min(mins.get(idx), mn) : mn);
      }
    }
    for (const nm of Object.keys(c.res)) {
      const r = c.res[nm];
      if (!r) continue;
      const idx = Number(r.i) | 0;
      if (mins.size && !mins.has(idx)) continue;
      pushRes(nm, tlSchedResNameZh(nm), r.value, r.max, mins.size ? mins.get(idx) : 0);
    }
  }
  return {
    key,
    name: String((c && c.name) || key),
    ready,
    qKind: String(detail.qKind || (ready ? 'normal' : 'none')),
    reasons,
    qCdLeftSec: Math.round(qCdLeftSec * 1000) / 1000,
    energy,
    energyMax,
    burstCost,
    energyMin,
    resources,
  };
}

/**
 * 跑一次完整的双时钟模拟。
 * @param {{strategy:object, team:string[], settings:object, seed:number|string}} opts
 */
function tlSimulate(opts) {
  opts = opts || {};
  const rawSettings = opts.settings || {};
  // v0.31：默认锁死调试字段；只有测试夹具显式携带 allowDebugOverrides / `_allowDebugOverrides` 时才保留覆盖值
  const allowDebugOverrides = opts.allowDebugOverrides === true || rawSettings._allowDebugOverrides === true;
  const settings = tlNormalizeSettings(rawSettings, { allowDebugOverrides });
  const seed = tlHashSeed(opts.seed !== undefined ? opts.seed : settings.seed);
  const rng = tlCoreMulberry32(seed);
  // v0.43-3：MoveForwardAsync 在独立 Task.Run 中做自己的截图/连通域，不能复用主线程已经消费过的首/二张截图结果，
  // 也不应插入主线程随机序列改变后续动作的时间。独立确定性流只用于模拟这个后台识别的采样耗时。
  const bgRng = tlCoreMulberry32(((seed ^ 0x9e3779b9) >>> 0));
  const rec = new TLRecorder();
  const diagnostics = [];
  const diagSeen = new Set();
  // v0.27：诊断可选携带时间轴时刻 tMs（毫秒）+ frame（帧号，60fps；frame = round(tMs × 60 / 1000)）。
  //  - 带 tMs 的诊断：去重键包含时刻（同一文本在不同时刻出现时各自保留，同一时刻的重复只留一条）；
  //  - 不带 tMs 的诊断（设置说明 / 开场说明等非时刻信息）：仍按 level|text 去重，不显示时刻。
  const diag = (level, text, tMs) => {
    const tNum = (tMs === undefined || tMs === null) ? NaN : Number(tMs);
    const timed = Number.isFinite(tNum) && tNum >= 0;
    const ms = timed ? Math.round(tNum) : null;
    const key = timed ? `${level}|${text}|@${ms}` : `${level}|${text}`;
    if (diagSeen.has(key)) return;
    diagSeen.add(key);
    const d = { level, text };
    if (timed) { d.tMs = ms; d.frame = Math.round(ms * 60 / 1000); }
    diagnostics.push(d);
  };
  const strategy = (opts.strategy && typeof opts.strategy === 'object') ? opts.strategy : { info: {}, actions: [] };
  const actions = tlPrepareActions(strategy.actions);

  // ---- 1. 队伍校验 ----
  const roster = tlBuildRoster(opts.team, settings, diag, actions);
  if (!roster.ok) {
    return {
      ok: false, errorCode: roster.errorCode, error: roster.error,
      events: [], chars: [], durationMs: 0, summary: tlEmptySummary(), diagnostics, seed,
      keyGate: { enabled: true, issued: 0, dropped: 0, byKey: {}, drops: [] },
    };
  }
  const keyOf = roster.keyOf;
  const charKeyOfName = (name) => (name ? keyOf(name) : null);

  // ---- 2. 优先级条目展开（复用 core.js） ----
  if (typeof expandPriorities !== 'function') {
    return {
      ok: false, errorCode: 'engine-missing', error: '引擎缺少 core.js 的 expandPriorities：请确认脚本加载顺序',
      events: [], chars: roster.publicChars, durationMs: 0, summary: tlEmptySummary(), diagnostics, seed,
      keyGate: { enabled: true, issued: 0, dropped: 0, byKey: {}, drops: [] },
    };
  }
  const activeActions = actions.filter((a) => a && a.enabled !== false);
  const entries = expandPriorities(activeActions, roster.names);
  if (!entries || !entries.length) {
    return {
      ok: false, errorCode: 'empty-priorities',
      error: '优先级展开后没有任何可执行条目：请确认策略里有动作，且动作角色都在当前队伍中',
      events: [], chars: roster.publicChars, durationMs: 0, summary: tlEmptySummary(), diagnostics, seed,
      keyGate: { enabled: true, issued: 0, dropped: 0, byKey: {}, drops: [] },
    };
  }
  const actionNames = (typeof allActionNames === 'function') ? allActionNames(activeActions) : [];
  const parsedEntries = entries.map((e) => {
    const expr = String(e.expression || '');
    const p = (typeof condParse === 'function') ? condParse(expr, actionNames) : { ast: null };
    if (p && p.error) diag('warn', `条目「${e.name}」(${e.source}) 的条件无法解析，已按恒假处理：${p.error}`);
    return Object.assign({}, e, {
      ast: (p && !p.error) ? p.ast : null,
      alwaysTrue: !p.error && !expr.trim(),          // 空表达式 = 恒真（BetterGI 语义）
      valid: !p.error,
    });
  });

  // ---- 3. 世界 ----
  // v0.44：用户给定的全局原始输入 FIFO（25ms串行/tap间隔50ms/容量门限）在动作轴预览/策略模拟中开启；直接 new TLWorld 默认关。
  const world = new TLWorld({ chars: roster.chars, settings, seed, rec, keyMacroGate: true });
  // 异步 E CD 检测（keyup/keypress(E)）：每次世界时钟推进前先按 E 任务到期时刻**微步进**（Q64 / R-O11）。
  // 这样 attempt 在 world.ms === dueMs === shotAt 的时刻执行、commit 在 doneAt 执行，读数严格来自截图帧，
  // 不会因为主循环一次大跳（Q 成功 1500ms 等）而把“跳跃终点的当前状态”当成截图帧。
  // 用包装而不是散点调用，保证 runFightFinishCheck / targetingTick 等间接推进也不会漏掉任务；顺序确定、同 seed 可复现。
  const _worldAdvanceTo = world.advanceTo.bind(world);
  world.advanceTo = function tlSchedAdvanceTo(ms) {
    const target = Math.max(0, Math.round(Number(ms) || 0));
    let guard = 0;
    for (;;) {
      runDueEChecks(world.ms);                // 当前时刻已到期的任务（含 dueMs === world.ms）
      const due = eNextDueMs();               // 下一个 attempt/commit 的到期毫秒（没有 → null）
      if (due === null || due > target) break;
      if (due <= world.ms) break;             // 防御：到期任务应已被 runDueEChecks 处理完
      if (++guard > 100000) break;            // 防御：E 任务 dueMs 恒单调前进，理论不会触发
      _worldAdvanceTo(due);
    }
    _worldAdvanceTo(target);
    runDueEChecks(world.ms);
  };
  // 元素共鸣（队伍级，模拟开始时算一次）
  const elCount = {};
  for (const c of world.chars) elCount[c.el] = (elCount[c.el] || 0) + 1;
  world.setAnemoResonance(() => (elCount[5] || 0) >= 2);
  if ((elCount[4] || 0) >= 2) {
    diag('info', '双雷共鸣：8 类雷元素反应触发时产生 1 颗雷元素微粒（首次不受 ICD 限制、之后 5s/300 帧 ICD；'
      + '由元素反应子系统驱动）');
  }
  if ((elCount[5] || 0) >= 2) {
    diag('info', '双风共鸣：E 技能 CD -5%、体力消耗 -15% 已生效；移动速度 +10% 仅作用于「剩余接近时间」'
      + '（按物理等价换算：剩余接近时间 = 采样初始值 / 1.1，初始约 -9.09%，随后随真实时间线性递减；初始 RNG 采样不变，不扩散到移动几何/位移时间）');
  }
  if (typeof TL_HP_MECH !== 'undefined' && Array.isArray(TL_HP_MECH) && TL_HP_MECH.length) {
    // v0.27 / P3：治疗 / 加血 / 扣血 / 生命之契统一折算为「% 最大生命」的说明（明细见动作轴 tooltip 与摘要）。
    const atkAssumed = (typeof TL_HP_META !== 'undefined' && TL_HP_META && Number(TL_HP_META.assumedAtk)) || 2000;
    diag('info', `治疗 / 加血 / 扣血 / 生命之契：按「% 最大生命」折算（${TL_HP_MECH.length} 条规则；`
      + `固定血量 ÷ 角色默认血量 ${settings.charHp}；攻击力倍率 × 假定攻击力 ${atkAssumed}；生命之契按最大生命比例直接转%；`
      + '行内为按实测实际治疗量口径：天赋 10 + 角色固有治疗加成（七七 +22.15%、心海 +25%、希格雯 hold 层级）；'
      + '圣遗物 / 武器 / 命座等额外治疗加成未建模）');
  }
  if (settings.scene === 'domain') diag('info', '秘境场景：战斗结束检测已被禁用（check 指令与 FastCheck 都只记录事件、不耗时）');
  if (settings.scene === 'worldboss') diag('info', '世界BOSS：敌人不会被击败、不重生，也不转火（不采样转火间隔，由引擎负责）；'
    + '命中后伤害数字约 1s 可见 → 触发“接近敌人”，超过 LockLostWaitTime（0.5s）看不见 → 转视角寻敌（v1 只发事件/诊断，不模拟镜头几何）');
  diag('info', 'v1 简化：敌人 HP 随时间线性下降、命中只判断“是否死亡”不计算伤害值；不模拟击退/镜头几何/攀爬游泳；'
    + '敌人掉球按怪物配置反推的近似值（受 dropRate 倍率影响）');
  if (!settings.fightFinishDetect) {
    diag('info', '自动检测战斗结束（fightFinishDetect）已关闭：主循环 FastCheck 不触发；check 指令按 0ms 无操作处理'
      + '（只记录一条 BattleEndCheck(reason=disabled)；FightFinishDetectEnabled=false，AutoFightJsonTask.cs:281,594）');
  } else if (settings.fastCheck) {
    const timeText = settings.checkTimeMs > 0 ? `${settings.checkTimeMs}ms 间隔` : '仅人名触发';
    diag('info', `FastCheck（主循环快速战斗结束检测）已开启：${timeText}${settings.checkNames.length ? `；人名触发：${settings.checkNames.join('、')}` : ''}；`
      + `${settings.checkAfterSwitchAvatar ? '切人后' : '切人前'}检测；检测成本计入决策时间`);
  }
  if (settings.rotateFind) {
    diag('info', '旋转寻敌（RotateFindEnemy）已开启：战斗结束检测先走 Seek——画面内有敌人血条 → 一次截图/识别（古树检测用时）直接返回 false；'
      + '画面内没有 → 先做一次编队界面检测（delayTime + detectDelayTime + 截图）再旋转一次（步进延时由 rotaryFactor 决定）+ 第二张截图，'
      + `按“旋转一次后视为找到”返回（v1 不模拟镜头几何）。JSON FastCheck 路径不传 isEndCheck，没有 TXT 的“前进 100ms”等待`);
  }
  if (settings.skipFightEndCheckWhenEnemyVisible) {
    diag('info', `敌人可见时跳过战斗结束检测已开启：最多连续跳过 ${TL_BGI_TIMING.checkSkipMax} 次后强制检测一次`);
  }
  // v0.19：Q 前检测 / 尝试面向敌人是 TXT 策略专用设置，JSON 路径不读取；记录值 + 一条诊断，不虚构行为
  diag('info', `JSON 策略路径不读取 Q 前检测/尝试面向敌人（TXT 专用设置，AutoFightTask.cs:404-410,474）：`
    + `checkBeforeBurst=${settings.checkBeforeBurst}、isFirstCheck=${settings.isFirstCheck}，已记录设置值但不改变模拟`);
  // 伤害数字识别模式：'disable' 不产“接近敌人”事件、只按脱锁等待转视角；'ocr'/'color' 行为一致（v1 近似）
  if (settings.damageNumberMode === 'disable') {
    diag('info', '伤害数字识别模式=禁用：后台索敌不产生“接近敌人”事件，只在命中后超过脱锁等待（LockLostWaitTime）时起脱锁旋转（v1 近似）');
  } else if (settings.damageNumberMode === 'ocr') {
    diag('info', '伤害数字识别模式=OCR 识别：v1 与颜色识别同口径近似（命中后约 1s 内视为看见伤害数字，不模拟 OCR 置信度差异）');
  } else {
    diag('info', '伤害数字识别模式=颜色识别：v1 以“命中后约 1s 内可见伤害数字”近似（与 OCR 识别模式行为一致，不模拟颜色阈值差异）');
  }
  if (settings.scene === 'worldboss' && settings.combatTargeting) {
    diag('info', '世界BOSS：持续索敌（EnableCombatTargeting）已开启的伤害数字可见性模拟：命中后约 1s 内看见数字 → 接近敌人；'
      + `脱锁 ${settings.lockLostWaitMs}ms 看不见 → 转视角寻敌；索敌识别间隔 targetingIntervalMs=${settings.targetingIntervalMs}ms`
      + '（v1 按主循环轮次近似，不折算指令时间）');
  } else if (settings.scene === 'worldboss' && !settings.combatTargeting) {
    diag('info', '持续索敌（EnableCombatTargeting）已关闭：世界BOSS 不模拟伤害数字可见性驱动的“接近/转视角”');
  } else if (settings.combatTargeting) {
    diagOnce('targeting-scene', 'info', `持续索敌（EnableCombatTargeting）已开启：v1 只在世界BOSS 场景产生接近/脱锁旋转事件`
      + `（targetingIntervalMs=${settings.targetingIntervalMs}ms 按主循环轮次近似，不折算指令时间）`);
  }
  const blocked = (typeof TL_CONS_BLOCKED !== 'undefined' && TL_CONS_BLOCKED) ? TL_CONS_BLOCKED : null;
  if (blocked) {
    // v0.27：数据条目说明里还带着内部设计编号（如「按 D4 不应用」），展示时改成自包含表述；
    // 数据源（gen_timeline_data.mjs）后续应同步清理，这里只做展示层兜底。
    const dsText = (s) => String(s || '')
      .replace(/按 D[0-9]+ 不应用/g, '未应用')
      .replace(/(?<![A-Za-z0-9_])D[0-9]+\b/g, '数据差分');
    let blockedLines = 0;
    for (const ch of Object.keys(blocked)) {
      if (!roster.names.includes(ch) && !roster.keys.includes(ch)) continue;
      const items = (blocked[ch] || []).filter((x) => String(x || '').trim());
      if (!items.length) continue;
      const head = items.slice(0, 3).map(dsText).join('；');
      diag('info', `命座机制未实现：${ch}（共 ${items.length} 条）—— ${head}${items.length > 3 ? ` …（其余 ${items.length - 3} 条未展开）` : ''}`);
      if (++blockedLines >= 8) break;
    }
  }

  // ---- 4. 模拟状态 ----
  const durationMs = Math.round(settings.durationSec * 1000);
  const timeoutMs = TL_BGI_TIMING.timeoutMs;
  const hardCap = Math.min(durationMs, timeoutMs);
  const histIndex = new Map();     // 动作 index -> [完成时刻ms]
  const histName = new Map();      // 动作名小写 -> [完成时刻ms]
  const eRec = new Map();          // 角色 world key -> E CD 记录就绪时刻 ms（记录制，模拟 OCR 误差；= OcrSkillCd）
  const eLastUse = new Map();      // 角色 world key -> 最近一次 E 释放/检测触发时刻 ms（= Avatar.LastSkillTime，Avatar.cs:652；
                                   // Q64：只在按键/触发时写一次且单调 max，attempt/commit 不回写过去时刻）
  let lastCheckMs = null;
  const counters = {
    // v0.43：开战阻断期内的静默检查调用计数（纯内部诊断/测试探针用，挂 res.tlStats；不进 summary / 轴 / 用户可见检测数）
    blockedCheckCount: 0, blockedCheckLastMs: null,
    idleMs: 0, subCommandCount: 0, unknownDetectMs: 0, qNotReadyCount: 0,
    qUnknownCount: 0, qRetryRounds: 0, retryCount: 0, actionCount: 0,
    // P2 / §4：E CD 检测模型计数（诊断与摘要用；不影响时间线）
    qBlockedByResourceCount: 0,      // execQ 因“特殊资源不足”被拒的次数（仅 world.qReadyDetail 可用时）
    eOcrCheckCount: 0,               // 完成的 E CD 检测次数（e 点按 + keyup/keypress 异步）
    eOcrAttemptCount: 0,             // OCR 识别尝试次数（35ms 轮询每轮 / 4 次重试每次各算一次）
    eRecordCount: 0,                 // 成功记录到 CD>0 的次数
    eFallbackCount: 0,               // 走 ESkillCdTracker.ApplyFallback 的次数（含 SetFull / MinRemaining）
    eFallbackSetFullCount: 0,
    eFallbackMinRemainingCount: 0,
    eFallbackMissCount: 0,           // 不在兜底名单 / 完整 CD 不可得 → 记录不变
    eSyncCheckCount: 0,              // e 点按的同步检测次数
    eAsyncCheckCount: 0,             // keyup/keypress(E) 的异步检测次数
    // P1/P2 / §4：BGI 特化动作（AvatarSpecialActions.cs；只影响调度侧按键序列/提前结束/诊断）
    specialHoldCount: 0,             // 长 E 特化（纳西妲 / 坎蒂丝）次数
    specialChargeCount: 0,           // 重击特化（那维莱特 / 恰斯卡 / 桑多涅）次数
    specialChargeTickCount: 0,       // 特化重击累计“拍”数（世界时钟推进次数）
    sandroneEarlyExitCount: 0,       // 桑多涅特化重击提前结束次数（红温连续 3 次 / 目标丢失 ≥1.5s）
    // v0.31：那维短重击分档计数（BGI charge(ms) 实际按住帧数 = blockMs→帧；仅 neuvillette）
    specialChargeShortCount: 0, specialChargeFullCount: 0, specialChargeTapCount: 0,
  };
  const closed = { t: 0 };
  // 特化动作的 WorldNote / 诊断只写一次（按 (类型, 角色)）；不影响事件流既有消费方
  const specialNoteSeen = new Set();
  function noteSpecialOnce(tag, tMs, text) {
    if (specialNoteSeen.has(tag)) return;
    specialNoteSeen.add(tag);
    rec.emit('WorldNote', tMs, { text, level: 'info' });
  }

  /* ---- 4.0 战斗结束检测 / 旋转寻敌 / 持续索敌状态（历史设计文档 §5.3） ---- */
  let fightStartMs = 0;                 // FightStartTime（preActions 之后、进入主循环前赋值）
  let skipCheckCounter = 0;             // _skipCheckCounter：敌人可见连续跳过计数（上限 5）
  let paimonCheckSeq = 0;               // 派蒙可见性的确定性抽样序号（v1 交替 true/false，不扰动 rng 序列）
  const seekState = { onScreen: true, lastKillMs: null }; // 简化“敌人血条是否在画面内”（Seek/跳过判定用；v1 不做镜头几何）
  // 持续索敌（AvatarRecognition.ContinuousTargetingLoopAsync）的伤害数字可见性状态（R-E7）
  const targetingEnabled = !!settings.combatTargeting;   // v0.19：固定布尔（不再 null=按场景）
  const wb = {
    lastHitMs: null,        // 最近一次命中时刻（伤害数字出现）
    lastSeenMs: null,       // 最近一次“看见伤害数字”的采样时刻
    approachForHit: null,   // 已为哪次命中发过“接近”
    rotate: null,           // 当前脱锁旋转计划 {startMs,durationMs,resumeAtMs,nSeconds}；null = 不在旋转中
    lastResumeAtMs: null,   // 上一次脱锁旋转到点恢复“看见敌人”的时刻（诊断用）
    rotateCancelledCount: 0,// 旋转期间被新命中取消的次数（命中优先）
    approachCount: 0,
    rotateCount: 0,
  };
  let evScanIdx = 0;        // 事件扫描游标（Hit / EnemyKill → 刷新索敌状态）

  function diagOnce(tag, level, text, tMs) {
    const k = `once|${tag}`;
    if (diagSeen.has(k)) return;
    diagSeen.add(k);
    diag(level, text, tMs);
  }

  function ancientSample() {
    return tlCoreTriangular(rng, settings.ancient.min, settings.ancient.avg, settings.ancient.max);
  }
  function ocrSample() {
    return tlCoreTriangular(rng, settings.ocr.min, settings.ocr.avg, settings.ocr.max);
  }

  /* ---- 4.0.2 E 技能 CD 检测模型（P2 / §4.1；BGI 0.67.0 源码） ----
   * 源码事实：
   *  - Avatar.UseSkill()（Avatar.cs:609-636）：按键后 0.2s 循环：Sleep(35) → 截图 → AfterUseSkill（分类/OCR）→
   *    读到 CD>0 记录并停；循环退出时仍未记录 → 再补检 1 次（慢速设备兜底）→ 仍失败 ApplyFallback。
   *  - ReadSkillCdFromScreenshot / ReadSkillCdByOcr（Avatar.cs:677-737）：OCR 读到的是**截图那一帧**的剩余 CD；
   *    记录时刻 = 识别完成时刻（R-O1）；显示值 = (剩余帧-1)/60 截断到 1 位小数（R-O4，600 帧 → 9.9s）。
   *  - CombatCommand.TryTriggerESkillCdCheck（CombatCommand.cs:323-359）：keyup/keypress(E) 触发
   *    ESkillCdTracker.TriggerECheck：200ms 防抖（多次触发只保留最后一次）+ 到期后最多 4 次 OCR（间隔 100ms）。
   *  - ESkillCdTracker（ESkillCdTracker.cs:36-114）：Record 只在 cd>0 时写；ApplyFallback 硬编码名单
   *    莉奈娅=SetFull、玛薇卡/法尔伽=MinRemaining；完整 CD 取 CombatAvatar.SkillCd / SkillHoldCd。
   * 与源码的已知差异（报告里说明）：
   *  - 源码防抖是**全局单 CTS**（不分角色）；仿真按“同一角色取消旧任务”实现（切人成本≥250ms，实际等价）。
   *  - 记录值保留“不早于已有记录”的 keep-max 语义（源码 Record 无条件覆盖），避免把已记录的 CD 提前。
   *  - OCR 成功/失败由仿真真值决定（读到 CD>0 即成功），不模拟分类器置信度 / “识别不到数字”的设备差异。
   */

  /** 某角色在 shotMs（截图时刻）的 E CD 剩余秒数（R-O1：截图那一毫秒的**屏显值**；R-O4：量化到 0.1s）。
   *  Q64 / R-O11–R-O12 严格口径：只用 ENGINE 的 `world.eCdOnScreenSec(key, shotMs)`（纯历史查询）。
   *  - 屏显从数据 cd.start_delay 结束帧才开始；start_delay 期间读到 0（不是预测值，也不读世界当前状态）；
   *  - 多充能 E 由引擎历史查询给出“有充能=0 / 全空=最早回补剩余”；
   *  - ENGINE 没有该接口（旧版本）→ 写一次诊断并按读不到处理（不再回退 eCdLeftSec 的“当前真值”，
   *    否则会把识别完成时的未来状态当成截图帧）。
   *  R-O4（用户 2026-12-11 口径，**单充能与多充能统一**）：屏显值一律
   *  `floor(max(0, 剩余冷却帧数 - 1) / 60 * 10) / 10`（截断到 1 位小数），>0 才返回；
   *  多充能 E 在“充能全空”后屏显同样是剩余秒数，因此也按同一口径量化（旧实现的 0.1s 四舍五入已删除）。
   *  返回 0 = 读到“就绪/无数字”（源码 AfterUseSkill 返回 0 的语义）。 */
  function eOcrReadCdAt(key, shotMs) {
    const c = (world.chars || []).find((x) => x.key === key);
    if (!c) return 0;
    // v0.27 / P2（R-O5 修订）：SCHED 只在“屏显可识别”时读数。下落攻击 / 普通腾空 / 滑翔 → 屏显不可识别，
    // 直接按“OCR 读不到”返回 0（后续仍走 BGI 的 0.2s 轮询 + 补检 + ApplyFallback；E 记录不更新/走兜底表，不伪造）。
    if (typeof world.recogGate === 'function') {
      let rg = null;
      try { rg = world.recogGate(key, shotMs); } catch (err) { rg = null; }
      if (rg && rg.eCd && rg.eCd.ok === false) {
        const why = rg.eCd.reason === 'plunge' ? '下落攻击中'
          : rg.eCd.reason === 'airborne' ? '普通腾空/滑翔中'
            : rg.eCd.reason === 'dead' ? '角色已死亡' : String(rg.eCd.reason || '不可识别');
        diagOnce(`e-ocr-unrecognizable|${key}|${rg.state}`, 'info',
          `E CD 识别：${displayNameOfKey(key)} 当前为 ${rg.state}（${why}）`
          + ' → 屏显不可识别，本次按读不到处理（记录不变或走 BGI 兜底表；不伪造 CD 记录）', shotMs);
        return 0;
      }
    }
    if (typeof world.eCdOnScreenSec !== 'function') {
      diagOnce('e-ocr-nohistory|' + key, 'warn',
        'ENGINE 缺少 eCdOnScreenSec(纯历史查询)：E CD 识别按读不到处理（请更新 timeline_core.js；不得回退当前真值）');
      return 0;
    }
    const rawSec = Number(world.eCdOnScreenSec(key, shotMs));        // 未量化；严格按截图时刻（R-O1）查询
    if (!isFinite(rawSec) || rawSec <= 0) return 0;
    const frames = Math.round(rawSec * 60);                          // 屏显秒数 → 剩余帧数
    // R-O4：读取被检测帧的剩余 CD 帧数 → (frames-1)/60，截断到 1 位小数（单充能 / 多充能同口径）
    const sec = Math.floor(Math.max(0, frames - 1) / 60 * 10) / 10;
    return sec > 0 ? sec : 0;
  }

  /** 记录一次 E CD（记录时刻 = 识别完成时刻 doneMs，R-O1）；返回实际记录的 CD 秒数。 */
  function eCommitRecord(key, shotMs, cdSec, doneMs, meta) {
    if (!key || !(cdSec > 0)) return 0;
    const readyAt = Math.round(doneMs + cdSec * 1000);
    const prev = eRec.get(key);
    if (prev === undefined || readyAt > prev) eRec.set(key, readyAt);
    counters.eRecordCount++;
    counters.eOcrCheckCount++;
    rec.emit('Ocr', doneMs, {
      tStart: shotMs, tEnd: doneMs, kind: 'E-CD', target: key, value: cdSec,
      readyAt, records: eRec.get(key), source: String((meta && meta.source) || 'e'),
      attempts: Number((meta && meta.attempts) || 1), fallback: null,
    });
    diagOnce(`e-cd|${key}`, 'info',
      'E 技能 CD 采用“记录制”：识别完成时刻记录截图那一帧的剩余 CD（量化到 0.1s），与游戏真值有几毫秒偏差');
    return cdSec;
  }

  /** 该角色 E 的**完整 CD 秒数快照**（兜底用）：只按数据里的动作变体算（帧数/60，含多段取最大；双风 -5%
   *  不在这里折算——那是世界真值 CD 的口径，兜底表按 BGI 数据口径），其次 BGI combat_avatar.json 的 SkillCd。
   *  Q64：不读 `c.cdFrames.E`（那是“最近一次释放”的状态，在识别完成/兜底时可能已被别的动作改掉）；
   *  调用方应在 trigger / 检测开始时取一次快照传给 commit。 */
  function eFullCdSec(key) {
    const c = (world.chars || []).find((x) => x.key === key);
    if (c) {
      let best = 0;
      for (const v of (c.variants || [])) {
        if (!v || v.a !== 'skill') continue;
        for (const cd of (v.cd || [])) {
          if (!Array.isArray(cd) || (Number(cd[0]) | 0) !== 0) continue;   // 只看 E
          const frames = Number(cd[2]) || 0;
          if (frames > best) best = frames;
        }
      }
      if (best > 0) return best / 60;
    }
    const name = displayNameOfKey(key);
    const cfg = TL_BGI_TIMING.eFallbackFullCdSec[name];
    const n = Number(cfg);
    return (isFinite(n) && n > 0) ? n : null;
  }

  /** Avatar 级 E CD 就绪时刻（Avatar.GetSkillCdSeconds，Avatar.cs:1108-1140；**只**给 e(fast)/e(wait) 用）：
   *  - 有“比最近一次使用更新”的 OCR 记录（OcrSkillCd）→ 用它；
   *  - 否则（从未记录 / 记录已过期，LastSkillTime >= OcrSkillCd）→ LastSkillTime + max(SkillHoldCd, SkillCd)。
   *  Q64：LastSkillTime = eLastUse（触发/按键时刻写一次，单调 max，不回写过去）；完整 CD = 数据动作变体快照
   *  （eFullCdSec，含双风 -5%），不读 c.cdFrames.E。
   *  注意：e-ready / e-cd **条件**不走这里（源码 ConditionEvaluator 只读 ESkillCdTracker 记录，见 makeCondEnv）。
   *  @returns {number|undefined} readyAt 毫秒；undefined = 从未释放过（就绪） */
  function eReadyAtMs(key) {
    const rec = eRec.get(key);
    const last = eLastUse.get(key);
    if (last !== undefined && (rec === undefined || last >= rec)) {
      const full = eFullCdSec(key);
      if (full !== null && full > 0) return Math.round(last + full * 1000);
    }
    return rec;
  }

  function eCdSecNow(key, nowMs) {
    const at = eReadyAtMs(key);
    if (at === undefined) return 0;
    return Math.max(0, (at - nowMs) / 1000);
  }
  function eIsReadyAt(key, nowMs) {
    const at = eReadyAtMs(key);
    return at === undefined || nowMs >= at;
  }

  /** ApplyFallback（ESkillCdTracker.ApplyFallback）：SetFull = 完整 CD；MinRemaining = min(当前剩余, 完整 CD)。
   *  不在名单 / 完整 CD 不可得 → 记录不变并写一次诊断（源码 Record 返回 0 → 只 warning）。
   *  @param {number|null} [fullCdSec] trigger / 检测开始时取的完整 CD 快照（Q64：不读 commit 时刻可能已变化的
   *        c.cdFrames）；缺省时按数据变体现算一次。 */
  function eCommitFallback(key, doneMs, attempts, fullCdSec) {
    const name = displayNameOfKey(key);
    const setFull = TL_BGI_TIMING.eFallbackSetFull.indexOf(name) >= 0;
    const minRemain = TL_BGI_TIMING.eFallbackMinRemaining.indexOf(name) >= 0;
    const full = (fullCdSec === undefined || fullCdSec === null) ? eFullCdSec(key) : fullCdSec;
    const prev = eRec.get(key);
    const remaining = prev === undefined ? 0 : Math.max(0, (prev - doneMs) / 1000);
    counters.eOcrCheckCount++;
    if ((setFull || minRemain) && full !== null && full > 0) {
      const actual = setFull ? full : (remaining > 0 ? Math.min(remaining, full) : full);
      const readyAt = Math.round(doneMs + actual * 1000);
      eRec.set(key, readyAt);
      counters.eFallbackCount++;
      if (setFull) counters.eFallbackSetFullCount++; else counters.eFallbackMinRemainingCount++;
      rec.emit('Ocr', doneMs, {
        tStart: doneMs, tEnd: doneMs, kind: 'E-CD', target: key, value: actual,
        readyAt, records: readyAt, source: 'fallback',
        attempts: Number(attempts) || 0, fallback: setFull ? 'SetFull' : 'MinRemaining',
      });
      // v0.27：每次识别失败都保留（带识别完成时刻 doneMs），UI 按文本聚合列出各自的时间轴时刻
      diag('info',
        `E 技能 CD 识别失败（${attempts} 次 OCR 未读到数字）：按 BGI 兜底表「${name} → ${setFull ? 'SetFull' : 'MinRemaining'}」`
        + `记录 CD=${actual.toFixed(2)}s（完整 CD ${full.toFixed(2)}s`
        + `${remaining > 0 ? `，当前剩余 ${remaining.toFixed(2)}s` : '，当前无剩余记录'}）`, doneMs);
      return actual;
    }
    counters.eFallbackMissCount++;
    rec.emit('Ocr', doneMs, {
      tStart: doneMs, tEnd: doneMs, kind: 'E-CD', target: key, value: 0,
      readyAt: prev === undefined ? null : prev, records: prev === undefined ? null : prev,
      source: 'fallback', attempts: Number(attempts) || 0, fallback: null,
    });
    diag('info',
      `E 技能 CD 识别失败（${attempts} 次 OCR 未读到数字）：角色「${name}」不在 BGI 兜底名单`
      + `${full === null ? '且完整 CD 不可得' : ''}，保持原记录不变（eReady/e-cd 条件不受影响）`, doneMs);
    return 0;
  }

  /* ---- 4.0.3 E CD 异步检测任务队列（keyup/keypress(E)；确定性、同 seed 可复现） ----
   * 任务 = {kind:'attempt'|'commit', dueMs, seq, ...}。world.advanceTo 包装**微步进**到每个 dueMs 执行到期任务：
   *  - attempt：防抖到期（或上一次 OCR 完成 + 100ms 间隔）后截图 → 识别 → 读到 CD>0 立即停，否则排下一次 attempt；
   *    执行时 world.ms === dueMs === shotAt，所以 eOcrReadCdAt 读的就是截图那一帧的屏显历史值（Q64 / R-O11）；
   *  - commit：doneAt 执行，识别完成时刻写入 eRec / 发 Ocr 事件（R-O1：记录时刻 = 识别完成时刻，不提前可见）。
   * 检测不推进主时钟（后台异步，不阻塞指令时间）；同一角色新触发取消旧链（防抖 / R-O6 同类型检测后一次取消前一次）。
   * Q64：`LastSkillTime`（eLastUse）在触发时刻写一次（单调 max），attempt / commit 不再写；完整 CD 快照在触发时取。 */
  const eAsyncToken = new Map();   // charKey -> 当前有效的检测链 token
  const eAttemptTasks = new Map(); // charKey -> { kind:'attempt', key, token, dueMs, seq, shotAt, attempt, fullCdSec }
  const eCommits = [];             // [{ kind:'commit', key, token, dueMs, seq, run }]
  let eTaskSeq = 0;

  function ePushCommit(dueMs, key, token, run) {
    eCommits.push({ kind: 'commit', key, token, dueMs: Math.max(0, Math.round(dueMs)), seq: ++eTaskSeq, run });
  }
  function eAsyncAlive(key, token) {
    return token !== undefined && eAsyncToken.get(key) === token;
  }

  /** 下一个 E 检测任务（attempt/commit）的到期毫秒；没有返回 null（供 advanceTo 微步进用） */
  function eNextDueMs() {
    let best = null;
    for (const t of eAttemptTasks.values()) {
      if (t && (best === null || t.dueMs < best)) best = t.dueMs;
    }
    for (const t of eCommits) {
      if (t && (best === null || t.dueMs < best)) best = t.dueMs;
    }
    return best;
  }

  /** 触发一次异步 E CD 检测：200ms 防抖（同角色新触发取消旧链；源码是全局单防抖，见差异说明）。
   *  Q64：AfterUseSkill 开头的 LastSkillTime = 触发时刻（写一次、单调 max，不写过去/不在 commit 回写）；
   *  完整 CD 兜底快照也在这里取一次，commit 直接用（不读 commit 时刻可能已变化的 c.cdFrames）。 */
  function eTriggerAsyncCheck(nowMs, key) {
    if (!key) return;
    const at = Math.max(0, Math.round(nowMs));
    const prevLast = eLastUse.get(key);
    if (prevLast === undefined || at > prevLast) eLastUse.set(key, at);
    const token = ++eTaskSeq;
    eAsyncToken.set(key, token);
    eAttemptTasks.set(key, {
      kind: 'attempt', key, token, seq: ++eTaskSeq,
      dueMs: at + TL_BGI_TIMING.eDebounceMs, shotAt: at + TL_BGI_TIMING.eDebounceMs, attempt: 1,
      fullCdSec: eFullCdSec(key),
    });
  }

  /** 执行一次异步 OCR attempt：读到 CD>0 → 排 commit（识别完成时刻记录）；否则排下一次 attempt（+100ms）；
   *  最后一次仍失败 → 排 commit 做 ApplyFallback。
   *  Q64：LastSkillTime 已在触发时刻写过，这里不再写（不把 shotAt 的过去时刻回写、也不在 commit 回写）；
   *  完整 CD 快照来自触发时保存的 task.fullCdSec。 */
  function eRunAsyncAttempt(task) {
    if (!eAsyncAlive(task.key, task.token)) return;
    if (task.attempt === 1) counters.eAsyncCheckCount++;   // 一次“检测”（防抖后整条 4 次重试链）只计一次
    const cd = eOcrReadCdAt(task.key, task.shotAt);
    const cost = Math.round(ocrSample());
    const doneAt = task.shotAt + cost;
    counters.eOcrAttemptCount++;
    if (cd > 0) {
      ePushCommit(doneAt, task.key, task.token, () => eCommitRecord(task.key, task.shotAt, cd, doneAt, { source: 'async', attempts: task.attempt }));
      return;
    }
    if (task.attempt >= TL_BGI_TIMING.eOcrRetryCount) {
      const full = task.fullCdSec;
      ePushCommit(doneAt, task.key, task.token, () => eCommitFallback(task.key, doneAt, task.attempt, full));
      return;
    }
    const nextShot = doneAt + TL_BGI_TIMING.eOcrRetryGapMs;   // Thread.Sleep(100)（CombatCommand.cs:346）
    eAttemptTasks.set(task.key, {
      kind: 'attempt', key: task.key, token: task.token, seq: ++eTaskSeq,
      dueMs: nextShot, shotAt: nextShot, attempt: task.attempt + 1, fullCdSec: task.fullCdSec,
    });
  }

  /** 执行所有到期（dueMs <= upToMs）任务：attempt 与 commit 合并按到期时刻排序，保证确定性。 */
  function runDueEChecks(upToMs) {
    const cap = Math.max(0, Math.round(Number(upToMs) || 0));
    for (;;) {
      let best = null;
      for (const t of eAttemptTasks.values()) {
        if (t.dueMs <= cap && (!best || t.dueMs < best.dueMs || (t.dueMs === best.dueMs && t.seq < best.seq))) best = t;
      }
      for (const t of eCommits) {
        if (t.dueMs <= cap && (!best || t.dueMs < best.dueMs || (t.dueMs === best.dueMs && t.seq < best.seq))) best = t;
      }
      if (!best) break;
      if (best.kind === 'attempt') {
        if (eAttemptTasks.get(best.key) === best) eAttemptTasks.delete(best.key);
        eRunAsyncAttempt(best);
      } else {
        const i = eCommits.indexOf(best);
        if (i >= 0) eCommits.splice(i, 1);
        if (!eAsyncAlive(best.key, best.token)) continue;   // 被新触发取消 → 不写记录（源码 token 检查语义）
        try { best.run(); } catch (err) { /* 异步任务异常不影响主模拟 */ }
      }
    }
  }

  /* ---- 4.0.1 战斗结束检测 / 旋转寻敌 / 持续索敌辅助（§5.3；附录 A 的 file:line） ---- */

  /** world key → 显示名（CheckNames/DelayTimes 用的是角色中文名） */
  function displayNameOfKey(k) {
    const c = (world.chars || []).find((x) => x.key === k);
    return c ? String(c.name || c.key || '') : String(k || '');
  }

  /** 画面内是否有敌人血条（v1 简化状态机；v1 不做镜头几何） */
  function enemyVisibleOnScreen() {
    if (seekState.onScreen) return true;
    // 敌人被击杀后新敌人立刻生成，但镜头通常要转一下才看得见（R-E5：约 0–1.5s）；v1 取固定 1.5s 后恢复可见
    if (seekState.lastKillMs !== null && (world.ms - seekState.lastKillMs) >= 1500) return true;
    return false;
  }

  /** CheckAfterSwitchAvatar 的“角色发生变化”判定（源码：checkAvatarName != prevName） */
  function checkAvatarChanged(prevName, targetName) {
    const checkAvatarName = targetName ? String(targetName) : displayNameOfKey(world.foreground);
    return checkAvatarName !== prevName;
  }

  /** 检测前延时：切人后角色变化 → 50ms；否则 DelayTimes[prevName]（默认 {'钟离':1400}），再回退全局 DelayTime */
  function chooseCheckDelay(prevName, targetName, afterSwitch) {
    if (afterSwitch && checkAvatarChanged(prevName, targetName)) return settings.checkSwitchDelayMs;
    // v0.19：删除“钟离”特判，统一走 checkDelayTimes（默认值里就含 钟离 1400ms），再回退 checkDelayMs
    if (prevName && Object.prototype.hasOwnProperty.call(settings.checkDelayTimes, prevName)) {
      return Number(settings.checkDelayTimes[prevName]) || 0;
    }
    return settings.checkDelayMs;
  }

  /**
   * 派蒙可见性：v1 用确定性交替（true/false），保证“提前返回（约 0.2s）”与“完整检测（约 0.4s）”
   * 两条耗时分支都会出现，同时不引入新的 rng 抽样（避免扰动种子序列）。
   */
  function samplePaimonVisible() { return (paimonCheckSeq++ % 2) === 0; }

  /**
   * v0.43-3 返工：模拟每张截图的“第一个血条连通域”观测（stats[0]=x, stats[1]=y, stats[3]=height）。
   * v1 没有真实图像/镜头几何：**默认由既有剩余接近标量世界状态驱动**——在 atMs（该次判定时刻，首/二张为主截图识别完成时，
   * 后台为它启动新截图时的 tFound）查询 world._approachRemainMs(atMs)，经 tlSeekDefaultHeightFromApproachRemain 映射到
   * BGI height 类别；x/y 固定正前方中心。标量>0才代表还需接近，标量=0（含世界BOSS/秘境）不接近，不再无视距离恒给height4。
   * 这仍不是从 BGI 实测像素，默认高度只是类别代表；测试可传 opts._seekObservation({phase,atMs}) 精确喂入含边界的
   * 首张/旋转后第二张/后台新截图观测（null=该张截图 numLabels<=1 没血条）；纯判定函数本身另有独立边界测试。
   * phase：seek-first（Seek 循环首张） / seek-after-rotate（旋转后第二张） / approach-background（MoveForwardAsync 自己新截图）。
   */
  function sampleSeekObservation(phase, atMs) {
    const sampleAtMs = Number.isFinite(Number(atMs)) ? Number(atMs) : world.ms;
    let raw;
    if (typeof opts._seekObservation === 'function') {
      raw = opts._seekObservation({ phase, atMs: sampleAtMs });
    } else if (enemyVisibleOnScreen()) {
      const remain = typeof world._approachRemainMs === 'function' ? Number(world._approachRemainMs(sampleAtMs)) : NaN;
      const h = tlSeekDefaultHeightFromApproachRemain(remain);
      raw = h === null ? null : {
        x: 920, y: 450, height: h,
        approachRemainMs: remain, distanceSource: 'remainingApproachScalar',
      };
    } else {
      raw = null;
    }
    if (!raw || typeof raw !== 'object') return null;
    const x = Number(raw.x), y = Number(raw.y), height = Number(raw.height);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height)) return null;
    const out = { x, y, height };
    // 默认标量的原始读数只作审计展示；注入边界观测无此字段时绝不补造。
    if (raw.approachRemainMs !== undefined && Number.isFinite(Number(raw.approachRemainMs))) out.approachRemainMs = Number(raw.approachRemainMs);
    if (raw.distanceSource !== undefined) out.distanceSource = String(raw.distanceSource);
    return out;
  }

  /**
   * AutoFightSeek.cs:318-323 / :421-426：Seek 的截图结论 height∈[3,6] 后，才 Task.Run 调 MoveForwardAsync；
   * 该方法 :48-230 自己重拍一张图、重新阈值/4连通域取第一个血条，然后才按 x/y/height 选择移动键。
   * - 后台任务不 await（外层马上 return false），所以不增加 seek/检测 cost；
   * - 但按下的发出时刻是**这张后台新截图识别完成之后**，即 tFound + bgRecogMs；松开是该次 down 发出后 1000ms。
   * - 之前把 down 塞在 tFound 同刻、并假定所有 found 都长按 W，都是错误的；这里删除该模型。
   * - 键序列严格按源码顺序：KeyDown keys... -> Delay1000 -> KeyUp keys...；单次后退是 KeyPress(S)。
   * - bgRecogMs 用独立确定性流采样古树耗时；不扰动主线程随机流，不人为错峰骗过 50ms 门控。
   */
  function scheduleBgiMoveForwardAfterCapture(tFound) {
    const captureObs = sampleSeekObservation('approach-background', tFound);
    const recogMs = Math.max(0, Math.round(tlCoreTriangular(bgRng, settings.ancient.min, settings.ancient.avg, settings.ancient.max)));
    const readyMs = tFound + recogMs;
    const decision = captureObs ? tlBgiApproachDecision(captureObs.x, captureObs.y, captureObs.height) : { kind: 'none', keys: [], holdMs: 0 };
    const plan = {
      eligible: true, captureStartMs: tFound, recogMs, readyMs,
      observation: captureObs, kind: decision.kind, keys: decision.keys.slice(), holdMs: decision.holdMs,
      issueMs: decision.kind === 'none' ? null : readyMs,
      releaseIssueMs: decision.kind === 'hold' ? readyMs + decision.holdMs : null,
    };
    if (decision.kind === 'hold') {
    // v0.44：自动hold从每个键Down的实际发射时刻起算；按顺序排队，Up 永不被排到本键 Down 之前。
    for (const k of decision.keys) world.queueHold(k, readyMs, decision.holdMs);
    } else if (decision.kind === 'tap') {
      for (const k of decision.keys) world.queueTap(k, readyMs);
    }
    return plan;
  }

  /**
   * Seek（AutoFightSeek.SeekAndFightAsync；JSON 的 CheckFightFinish/FastCheck 调用时 isEndCheck=false）。
   * 源码事实（AutoFightSeek.cs:263-447）：
   *  - 每个候选连通域必须先过 height 判定（tlBgiSeekObservationVerdict）：只有 3..6 才入后台接近；7..24 找到但不动；
   *    <3 或 >25 首屏直接 null；25 源码不返回、继续循环（v1 不展开无限旋转，作为 continue 控制）。
   *  - 首屏 isEndCheck=false：两次 MoveForward 即时点按（:312-316），这是寻找阶段的按键，不是接近长按；它们不保证送达。
   *  - 首屏没看到：Delay(delayTime)+编队检查 Delay(detectDelay)+截图（:348-367），旋转 + 步进延时后第二张截图（:375-440）。
   *  - 第二屏也没有 isEndCheck 的 100ms W；找到7..24只返回 false，不接近。默认观测固定正前中心：既有剩余接近标量>0
   *    才编码为 height=3（仍需接近），已到位/世界BOSS/秘境=0 编码为 height=7（不接近）；不是恒height4，也不是真实像素。
   * 成本：每张主截图各 shotMs，加内部 delays；后台新截图/1000ms hold 不阻塞 Seek 返回、不算入 costMs。
   */
  function seekStep(tStart, recogMs, configuredDelay) {
    const shotMs = Math.max(0, Math.round(Number(recogMs) || 0));
    const delayMs = Math.max(0, Math.round(Number(configuredDelay) || 0));
    const firstObs = sampleSeekObservation('seek-first', tStart + shotMs);
    if (firstObs) {
      const verdict = tlBgiSeekObservationVerdict(firstObs.height);
      if (verdict === 'not-enemy') return { found: false, rotated: false, costMs: shotMs, delayMs: 0, detectDelayMs: 0, rotateDelayMs: 0, observation: firstObs, verdict };
      if (verdict === 'approach' || verdict === 'enemy-no-approach') {
        return { found: true, rotated: false, approachEligible: verdict === 'approach', costMs: shotMs, delayMs: 0, detectDelayMs: 0, rotateDelayMs: 0, observation: firstObs, verdict };
      }
      // height===25：源码 :318-343 不命中返回，落到编队检查+旋转；v1 按有限的旋转一次继续。
    }
    const detectDelayMs = settings.checkDetectMs;
    const rotateDelayMs = tlRotaryStepDelayMs(settings.rotaryFactor);
    const costMs = shotMs + delayMs + detectDelayMs + shotMs + rotateDelayMs + shotMs;
    seekState.onScreen = true;
    const secondObs = sampleSeekObservation('seek-after-rotate', tStart + costMs);
    if (secondObs) {
      const verdict = tlBgiSeekObservationVerdict(secondObs.height);
      if (verdict === 'approach' || verdict === 'enemy-no-approach') {
        return { found: true, rotated: true, approachEligible: verdict === 'approach', costMs, delayMs, detectDelayMs, rotateDelayMs, observation: secondObs, verdict };
      }
      // 第二张 not-enemy 直接 null；25/未知继续 while：v1 不展开后续镜头，按本次未找到返回。
      return { found: false, rotated: true, approachEligible: false, costMs, delayMs, detectDelayMs, rotateDelayMs, observation: secondObs, verdict };
    }
    return { found: false, rotated: true, approachEligible: false, costMs, delayMs, detectDelayMs, rotateDelayMs, observation: null, verdict: 'no-component' };
  }

  /**
   * 统一战斗结束检测（AutoFightTask.CheckFightFinish 的 v1 简化，§5.3 / 附录 A AutoFightTask.cs:654-795）。
   * 顺序：开战阻断 → 刷新 LastFightFinishCheckTime → 敌人可见跳过(≤5) → 旋转 Seek → 前延时 →
   *       按 L + 派蒙提前返回/DetectDelay → 截图 + 黄/白像素（模板）识别。
   * 战斗结束检测的时间是“动作间约 0.1s”之外**额外追加**的；其中识别成本 = 截图 + 像素/模板识别
   * = 「古树检测用时」（每次检测进入时采样一次，能检测到敌人时也直接套用它）。
   * v1 的检测结果恒 false（敌人不会因为检测被判定为“战斗结束”）；但检测发生/成本/间隔都写进事件与摘要。
   * v0.43：① 开战阻断期（blockCheckBeforeBattleSeconds，默认 1s，已解锁为用户设置）纯静默——只刷新 lastCheckMs 后 return，不产生任何
   *   BattleEndCheck/Decision/耗时/诊断，返回 out.blocked=true；② 旋转寻敌的接近按键按 BGI 0.67.0 返工：
   *   Seek 首/二张截图先按连通域 height 判定，只有 3..6 才 Task.Run(MoveForwardAsync)；该后台任务自己**再截一张图**，
   *   用新连通域 x/y/height 决定 W/A/S/D 或单次 S，并于**后台识别完成后**才 down、down 后 1000ms 才 up。
   *   首屏 (isEndCheck=false) 的两次即时 W 点按只是寻找阶段按键，不是长按接近；不再在 tFound 同刻伪造 down/up。
   * @returns {{t, costMs, rotate, skipped, paimon, blocked, seekFound, seekCostMs, skipCount, delayMs}}
   */
  function runFightFinishCheck(callT, opts) {
    const o = opts || {};
    const reason = String(o.reason || 'normal');
    const configuredDelay = Number.isFinite(Number(o.delayMs)) ? Number(o.delayMs) : settings.checkDelayMs;
    const tStart = callT;
    const out = {
      t: callT, costMs: 0, rotate: false, skipped: false, paimon: false, blocked: false,
      seekFound: false, seekCostMs: 0, skipCount: 0, delayMs: configuredDelay,
    };
    const emitCheck = (tEnd, extra) => {
      world.advanceTo(tEnd);
      rec.emit('BattleEndCheck', tStart, Object.assign({
        tStart, tEnd, result: false, reason,
        costMs: Math.max(0, tEnd - tStart),
        delayMs: out.rotate ? 0 : configuredDelay,
        afterSwitch: !!o.afterSwitch,
        trigger: String(o.trigger || ''),
        prevName: o.prevName === undefined ? undefined : String(o.prevName),
        targetName: o.targetName === undefined ? undefined : String(o.targetName),
      }, extra || {}));
      out.t = tEnd;
      out.costMs = Math.max(0, tEnd - tStart);
    };

    // 秘境：战斗结束检测禁用（R-E8；FightFinishDetectEnabled=false）
    if (settings.scene === 'domain') {
      world.advanceTo(tStart);
      rec.emit('BattleEndCheck', tStart, { tStart, tEnd: tStart, result: false, reason: 'domain', costMs: 0, delayMs: 0 });
      return out;
    }
    // 开战后一段时间阻断战斗结束检查：同样刷新 LastFightFinishCheckTime，避免反复进入（AutoFightTask.cs:670-679）
    const blockMs = Math.round((settings.blockCheckBeforeBattleSeconds || 0) * 1000);
    if (blockMs > 0 && (callT - fightStartMs) < blockMs) {
      // v0.43：与 BGI 一样纯静默——只刷新 LastFightFinishCheckTime 后 return false（AutoFightTask.cs:670-679）：
      // 不截图/不 Delay/不按键/不写日志；这里也不发 BattleEndCheck、不落 Decision、不写轴段、不诊断、不耗时不采样 ancient。
      // 后续 FastCheck 的 checkInterval 仍从这次被阻断调用起算（lastCheckMs=callT）。
      lastCheckMs = callT;
      out.blocked = true;
      out.t = callT;
      counters.blockedCheckCount++;
      counters.blockedCheckLastMs = callT;
      return out;
    }
    // 源码：进入 CheckFightFinish 立即刷新 LastFightFinishCheckTime（被跳过/被阻断也算）
    lastCheckMs = callT;
    // 截图 + 像素/模板识别的用时 = 「古树检测用时」采样一次（每个检测项共用；能检测到敌人时也直接套用它）。
    // 注意：这是“动作间约 0.1s”之外**额外追加**的战斗结束检测成本，不改变源码延时（400/1400/200/50 等）。
    const recogMs = Math.round(ancientSample());
    let cost = 0;

    // 敌人可见时跳过（仅在 SkipFightEndCheckWhenEnemyVisible 开启时；与旋转寻敌互斥；连续跳过上限 5）
    if (settings.skipFightEndCheckWhenEnemyVisible) {
      if (skipCheckCounter < TL_BGI_TIMING.checkSkipMax && enemyVisibleOnScreen()) {
        skipCheckCounter++;
        cost = recogMs;   // 截图 + FindBloodBars（古树检测用时）
        emitCheck(tStart + cost, { skipped: true, skipCount: skipCheckCounter });
        out.skipped = true;
        out.skipCount = skipCheckCounter;
        diagOnce('check-skip', 'info', `敌人可见时跳过战斗结束检测：最多连续跳过 ${TL_BGI_TIMING.checkSkipMax} 次后强制检测一次`);
        return out;
      }
      skipCheckCounter = 0;
    }

    // 旋转寻敌（RotateFindEnemyEnabled）：检测前先走 Seek。
    // 源码：SeekAndFightAsync 返回非 null（true=战斗结束 / false=找到敌人）→ 直接返回；null（没找到）→ 继续编队界面检测。
    // v0.43-3：按观测 height 真实分类。只有3..24是找到（3..6才后台接近）；<3或>25首屏直接null，继续外层像素检测；
    // 没看到时旋转一次后取第二张抽象观测（默认固定正前，height由当时剩余接近标量>0/0决定），不再无视距离恒给接近。
    if (settings.rotateFind) {
      out.rotate = true;
      out.delayMs = 0;   // 外层不再 Delay(delayTime)：Seek 内部（旋转路径）自己已经 Delay(delayTime) 一次
      const seek = seekStep(tStart, recogMs, configuredDelay);
      out.seekFound = seek.found;
      out.seekRotated = !!seek.rotated;
      out.seekCostMs = seek.costMs;
      out.seekDelayMs = seek.delayMs;
      out.seekDetectDelayMs = seek.detectDelayMs;
      out.seekRotateDelayMs = seek.rotateDelayMs;
      out.seekObservation = seek.observation || null;
      out.seekVerdict = seek.verdict || null;
      out.seekApproach = null;
      cost += seek.costMs;
      diagOnce('check-rotate', 'info', '旋转寻敌（Seek）：画面内找到=一次截图/识别（古树检测用时采样）；'
        + '画面内没看到=先做一次编队界面检测（delayTime+detectDelay + 截图）再旋转一次（步进延时由 rotaryFactor 决定）'
        + '+ 第二张截图；每张先判 height：3..24 找到（3..6 才启后台接近），<3或>25不是敌人（v1默认固定正前，由既有剩余接近标量>0→height3需接近、=0→height7不接近；不是真实像素）。JSON FastCheck 不传 isEndCheck → 没有 TXT 的“前进 100ms”等待；'
        + '只有血条 height=3..6 才后台 Task.Run(MoveForwardAsync) 新截图，按首个连通域 x/y/height 判定移动；'
        + '识别完成后才发出按键，hold=KD…Delay1000…KU，单次后退=KeyPress；后台不占检测时间（AutoFightSeek.cs:48-230,318-323,421-426）');
      if (seek.found) {
        const tFound = tStart + cost;   // = tStart + seek.costMs：F1 首张识别完成；F2 第二张识别完成
        // Seek 的第一次判断完成、但尚未调度后台接近：先保留寻找阶段的即时点按（仅 F1 / isEndCheck=false）。
        if (!seek.rotated) { world.queueTap('W', tFound); world.queueTap('W', tFound); }
        // 只有 height 3..6：Task.Run 新截图识别完成后才发移动键。保存计划到检测事件与 out，供轴/测试审计。
        const approachPlan = seek.approachEligible ? scheduleBgiMoveForwardAfterCapture(tFound) : null;
        out.seekApproach = approachPlan;
        emitCheck(tFound, {
          rotate: true, seekResult: 'found', seekRotated: out.seekRotated,
          seekCostMs: seek.costMs, seekRotateDelayMs: seek.rotateDelayMs,
          seekDelayMs: seek.delayMs, seekDetectDelayMs: seek.detectDelayMs,
          seekObservation: seek.observation, seekVerdict: seek.verdict,
          seekApproach: approachPlan,
        });
        return out;
      }
    } else {
      // 未开启旋转：源码在按 L 前 Delay(delayTime)（默认 0.4s；钟离 1.4s）
      cost += configuredDelay;
    }

    // 按 L（打开编队界面）→ 派蒙提前返回 / DetectDelay → 截图 + 黄白像素 → 按 X
    if (settings.checkPaimonEnabled) {
      const paimonVisible = samplePaimonVisible();
      if (paimonVisible) {
        out.paimon = true;
        cost += settings.checkPaimonMs + recogMs;   // 派蒙可见 → 按 X 提前 return false
        emitCheck(tStart + cost, {
          paimon: true, rotate: out.rotate,
          seekResult: out.seekFound ? 'found' : 'not-found', seekRotated: !!out.seekRotated,
          seekCostMs: out.seekCostMs || 0, seekRotateDelayMs: out.seekRotateDelayMs || 0,
          seekDelayMs: out.seekDelayMs || 0, seekDetectDelayMs: out.seekDetectDelayMs || 0,
          seekObservation: out.seekObservation || null, seekVerdict: out.seekVerdict || null,
          seekApproach: out.seekApproach || null,
        });
        return out;
      }
      // 派蒙不可见 → 等待剩余时间后检查黄条（总耗时 = max(DetectDelay, PaimonDelay) + 截图识别）
      cost += Math.max(settings.checkDetectMs, settings.checkPaimonMs) + recogMs;
    } else {
      cost += settings.checkDetectMs + recogMs;
    }
    emitCheck(tStart + cost, {
      paimon: false, rotate: out.rotate,
      seekResult: out.seekFound ? 'found' : 'not-found', seekRotated: !!out.seekRotated,
      seekCostMs: out.seekCostMs || 0, seekRotateDelayMs: out.seekRotateDelayMs || 0,
      seekDelayMs: out.seekDelayMs || 0, seekDetectDelayMs: out.seekDetectDelayMs || 0,
      seekObservation: out.seekObservation || null, seekVerdict: out.seekVerdict || null,
      seekApproach: out.seekApproach || null,
    });
    return out;
  }

  /**
   * FastCheckFightFinishAsync（AutoFightJsonTask.cs:279-313 的 v1 实现）。
   * 触发条件（源码）：`_taskParam.FightFinishDetectEnabled === true && FinishDetectConfig.FastCheckEnabled`
   * （AutoFightJsonTask.cs:281）且 scene !== 'domain'；然后
   * (CheckTime > 0 && now - LastFightFinishCheckTime > CheckTime) || CheckNames.Contains(prevName)。
   * 检测结果 v1 恒 false；检测成本计入决策时间。
   * @returns {null|{triggered, t, costMs, rotate, skipped, paimon, seekFound, seekRotated, delayMs, trigger, afterSwitch, note}}
   */
  function runFastCheck(callT, prevName, targetName, afterSwitch) {
    // 总开关：FightFinishDetectEnabled=false 时 JSON 策略不会调用 CheckFightFinish（源码 AutoFightJsonTask.cs:281）
    if (settings.fightFinishDetect !== true || !settings.fastCheck || settings.scene === 'domain') return null;
    const byName = settings.checkNames.length > 0
      && (settings.checkNames.includes(prevName)
        || settings.checkNames.includes(displayNameOfKey(world.foreground)));
    const byInterval = settings.checkTimeMs > 0 && lastCheckMs !== null
      && (callT - lastCheckMs) > settings.checkTimeMs;
    if (!byName && !byInterval) return null;
    const delayMs = chooseCheckDelay(prevName, targetName, afterSwitch);
    const res = runFightFinishCheck(callT, {
      reason: 'fast', delayMs, afterSwitch: !!afterSwitch, trigger: byName ? 'name' : 'interval',
      prevName, targetName,
    });
    // v0.43：开战阻断期内 CheckFightFinish 纯静默 false（只刷新 LastFightFinishCheckTime）→ 不算 triggered：
    // 不落 check/rotate 决策、不写“检测耗时” note、不计数；本轮退回普通 plain/switch 决策（既有识别成本照旧）。
    if (res.blocked) return null;
    const parts = [];
    parts.push(byName ? `人名触发（${prevName}）` : `间隔触发（>${settings.checkTimeMs}ms）`);
    if (!res.rotate) parts.push(`检测前延时 ${delayMs}ms`);
    if (res.rotate) {
      parts.push(res.seekRotated
        ? '旋转寻敌：画面内没看到 → 编队界面检测 + 旋转一次后视为找到（v1 不模拟镜头几何）'
        : '旋转寻敌：画面内找到敌人血条（一次截图/识别）');
    }
    if (res.skipped) parts.push(`敌人可见跳过（第 ${res.skipCount} 次）`);
    else if (res.paimon) parts.push('派蒙可见提前返回');
    parts.push(`检测耗时 ${res.costMs}ms`);
    if (afterSwitch) parts.push('切人后检测');
    return {
      triggered: true, t: res.t, costMs: res.costMs, rotate: res.rotate, skipped: res.skipped,
      paimon: res.paimon, seekFound: res.seekFound, seekRotated: !!res.seekRotated,
      seekCostMs: res.seekCostMs, seekRotateDelayMs: res.seekRotateDelayMs,
      delayMs, trigger: byName ? 'name' : 'interval',
      afterSwitch: !!afterSwitch,
      note: `快速战斗结束检测：${parts.join('，')}（计入决策时间）`,
    };
  }

  /**
   * 持续索敌 tick（AvatarRecognition.ContinuousTargetingLoopAsync 的 v1 简化，R-E7 / Q67 / R-E12）：
   * 命中后伤害数字约 1s 可见；看见 → 发一次“接近敌人”事件；超过 LockLostWaitTime（0.5s）看不见 → 起一段
   * 脱锁旋转（近似 7N/8 = 2.24s 后恢复“看见敌人”，见 TL_BGI_TIMING.targetingSpinResumeMs）。
   * 旋转期间不再发“接近/新的旋转”，直到到点恢复或被打断（新命中会取消旋转，命中优先）。
   * v0.19 消费设置：damageNumberMode='disable' → 伤害数字不可见 → 不产生 approach，只在超过 lockLostWaitMs 后起脱锁旋转；
   * 'ocr'/'color' 行为一致（v1 近似，模拟开始各写一条诊断）；targetingIntervalMs 只写诊断/事件字段（不折算指令时间）。
   * v1 不模拟镜头几何、不增加主循环时间（后台并行），只发结构化事件 + 节流后的 WorldNote 诊断；
   * 起/止时刻取主循环的观测时刻（允许比解析值晚，不为此改事件时刻机制）。
   */
  function targetingTick(nowMs) {
    if (!targetingEnabled || settings.scene !== 'worldboss') return;
    // 脱锁旋转中：未到 resumeAtMs 前直接返回（visible=false，不发 approach / 不发新 rotate）；
    // 到点 → 记录恢复时刻并把 lastSeenMs 重置到恢复点，然后继续按正常可见性判断。
    if (wb.rotate) {
      if (nowMs < wb.rotate.resumeAtMs) return;
      wb.lastResumeAtMs = wb.rotate.resumeAtMs;
      wb.lastSeenMs = wb.rotate.resumeAtMs;
      wb.rotate = null;
    }
    if (wb.lastHitMs === null) return;
    // 伤害数字识别模式='disable' → 伤害数字不可见（不产生 approach），只按 lockLostWaitMs 起脱锁旋转
    const damageNumRecognized = settings.damageNumberMode !== 'disable';
    const visible = damageNumRecognized && (nowMs - wb.lastHitMs) <= TL_BGI_TIMING.damageNumberVisibleMs;
    if (visible) {
      wb.lastSeenMs = nowMs;
      if (wb.approachForHit !== wb.lastHitMs) {
        wb.approachForHit = wb.lastHitMs;
        wb.approachCount++;
        rec.emit('WorldBossTarget', nowMs, {
          tMs: nowMs, kind: 'approach', char: world.foreground,
          damageNumberMs: wb.lastHitMs, visibleMs: TL_BGI_TIMING.damageNumberVisibleMs,
          damageNumberMode: settings.damageNumberMode,
          targetingIntervalMs: settings.targetingIntervalMs,
        });
        if (wb.approachCount <= 3) {
          rec.emit('WorldNote', nowMs, {
            text: '世界BOSS：命中后伤害数字可见（约 1s）→ 触发“接近敌人”（v1 只发事件，不模拟移动几何）',
            level: 'info',
          });
        }
      }
      return;
    }
    const sinceMs = (wb.lastSeenMs === null) ? (nowMs - (wb.lastHitMs || 0)) : (nowMs - wb.lastSeenMs);
    if (sinceMs >= settings.lockLostWaitMs && !wb.rotate) {
      const plan = tlWbSpinPlan(nowMs);
      wb.rotate = plan;
      wb.rotateCount++;
      rec.emit('WorldBossTarget', nowMs, {
        tMs: nowMs, kind: 'rotate', char: world.foreground,
        lockLostWaitMs: settings.lockLostWaitMs,
        damageNumberMode: settings.damageNumberMode,
        targetingIntervalMs: settings.targetingIntervalMs,
        nSeconds: plan.nSeconds, rotateDurationMs: plan.durationMs, resumeAtMs: plan.resumeAtMs,
      });
      // 结构化决策事件（零长度；轴侧忽略，供测试/摘要与后续可视化的挂点）
      rec.emit('Decision', nowMs, {
        tStart: nowMs, tEnd: nowMs, reason: 'rotate', char: world.foreground,
        note: `世界BOSS：超过脱锁等待 ${settings.lockLostWaitMs}ms 看不见伤害数字${damageNumRecognized ? '' : '（伤害数字识别模式=禁用）'} → 转视角寻敌（`
          + `按 N≈${plan.nSeconds.toFixed(2)}s/圈近似，约 ${(plan.durationMs / 1000).toFixed(2)}s 后恢复看见；不模拟镜头几何）`,
      });
      if (wb.rotateCount <= 3) {
        rec.emit('WorldNote', nowMs, {
          text: `世界BOSS：超过脱锁等待 ${settings.lockLostWaitMs}ms 仍看不见伤害数字${damageNumRecognized ? '' : '（伤害数字识别模式=禁用，不产生接近事件）'} → 转视角寻敌。`
            + `按镜头 N≈${plan.nSeconds.toFixed(2)}s/圈近似，7N/8≈${(plan.durationMs / 1000).toFixed(2)}s 后恢复看见；`
            + '不模拟镜头角度，后台并行不占指令轴',
          level: 'info',
        });
      }
    }
  }

  /** 扫描新增事件：命中 → 伤害数字窗口（命中优先：新命中作废正在进行的脱锁旋转）；敌人击杀 → 新敌人在画面外（Seek 需要旋转） */
  function scanCombatEvents() {
    for (; evScanIdx < rec.events.length; evScanIdx++) {
      const e = rec.events[evScanIdx];
      if (!e) continue;
      if (e.type === 'Hit') {
        const t = tlSchedEventTime(e);
        if (wb.lastHitMs === null || t > wb.lastHitMs) wb.lastHitMs = t;
        // 命中优先（Q67）：旋转期间出现了新的伤害数字 → 镜头已重新对准，立即取消本段旋转，不等 resumeAtMs。
        if (wb.rotate) { wb.rotateCancelledCount++; wb.rotate = null; }
      } else if (e.type === 'EnemyKill') {
        // 新敌人立刻生成但镜头通常未朝向（R-E5：1/4 概率已朝向；v1 简化为“需要转一次视角/约 1.5s 后才可见”）
        seekState.onScreen = false;
        seekState.lastKillMs = tlSchedEventTime(e);
      }
    }
  }

  /* ---- 4.1 条件求值环境 ---- */
  function histFor(ref, entry) {
    // v0.27 / 条件与 BGI 对齐：since()/count()/last-exec() 缺省（不传目标）严格指代当前动作——
    // 序号与动作名两者都必须匹配（BGI TargetRef(currentIndex, _currentActionName) + MatchesTarget）。
    if (!ref || ref.self) {
      const nm = String((entry.action && entry.action.name) || entry.name || '').toLowerCase();
      const idx = Number(entry.index);
      const out = [];
      for (const r of (histIndex.get(idx) || [])) if (r.nm === nm) out.push(r.t);
      return out;
    }
    if (ref.index !== undefined) {
      const out = [];
      for (const r of (histIndex.get(Number(ref.index)) || [])) out.push(r.t);
      return out;
    }
    if (ref.name !== undefined) return histName.get(String(ref.name).toLowerCase()) || [];
    return [];
  }
  function makeCondEnv(entry, nowMs, onUnknownCost, baseMs) {
    const base = isFinite(baseMs) ? baseMs : 0;
    const nowSec = (nowMs - base) / 1000;
    const charName = entry.action && entry.action.character ? String(entry.action.character) : '';
    return {
      t: nowSec, nowMs,
      actionIndex: entry.index, actionName: entry.name, character: charName,
      // 策略中声明的全部动作名（含非队伍角色动作；与 BGI 的 _actionNames 同源）：供 since/count/last-exec
      // 按名称查询时校验“未知动作名 → 整条条件 false”（BGI ResolveTarget 抛错由 Evaluate 捕获）。
      knownActionNames: actionNames,
      sinceSec(ref) {
        const list = histFor(ref, entry);
        if (!list.length) return Number.POSITIVE_INFINITY;
        return (nowMs - list[list.length - 1]) / 1000;
      },
      countInRange(ref, startSec, endSec) {
        const list = histFor(ref, entry);
        let a = Number(startSec);
        let b = Number(endSec);
        if (!isFinite(a)) a = Number.NEGATIVE_INFINITY;
        if (!isFinite(b) || b === Number.POSITIVE_INFINITY) b = nowSec;
        let n = 0;
        for (const ms of list) {
          const s = (ms - base) / 1000;
          if (s >= a && s <= b) n++;
        }
        return n;
      },
      lastCheckSec() {
        if (lastCheckMs === null) return Number.POSITIVE_INFINITY;
        return (nowMs - lastCheckMs) / 1000;
      },
      // v0.26 / P2：条件求值读 roundStart 截图帧快照（world.qReady(key, nowMs) 命中 engine 快照缓存），
      // 不读“当前世界真值”；nowMs 即本轮 roundStart（调用时世界时钟尚未推进，缺快照时等价退回现场求值）。
      qReady(name) {
        if (name) {
          const key = charKeyOfName(name);
          return key ? world.qReady(key, nowMs) : false;
        }
        if (charName) {
          const key = charKeyOfName(charName);
          return key ? world.qReady(key, nowMs) : false;
        }
        // v0.27 / BGI 对齐：通用动作（character 为空）时 _currentCharacterName=""; EvalQReady 用空名过滤
        // 4 名角色 → 无人匹配 → 恒 false（不再退化为“队伍任意角色 Q 就绪”）。
        return false;
      },
      eReady(name) {
        // v0.27 / BGI 对齐：ESkillCdTracker.IsReady → GetRemainingCd(未知/空名) 返回 0 → 就绪 true。
        // 因此通用动作、未知角色、无记录角色都返回 true；只有已记录且未到期的角色才返回 false。
        const key = name ? charKeyOfName(name) : (charName ? charKeyOfName(charName) : null);
        if (!key) return true;
        // 记录制（源码 ConditionEvaluator.cs:636-646 → ESkillCdTracker.IsReady）：只读 eRec，
        // 不看 Avatar.GetSkillCdSeconds 的“LastSkillTime + 最大 CD”兜底，也不受截图缓存影响（§4.1.4）。
        const at = eRec.get(key);
        if (at === undefined) return true;      // 从未记录 → 就绪
        return nowMs >= at;
      },
      eCdSec(name) {
        // v0.27 / BGI 对齐：GetRemainingCd(未知/空名) 返回 0（不再返回 Infinity）。
        const key = name ? charKeyOfName(name) : (charName ? charKeyOfName(charName) : null);
        if (!key) return 0;
        // 记录制（源码 ConditionEvaluator.cs:654-664 → ESkillCdTracker.GetRemainingCd）：只读 eRec
        const at = eRec.get(key);
        if (at === undefined) return 0;
        return Math.max(0, (at - nowMs) / 1000);
      },
      lowHp() {
        const c = world.chars[world.foregroundSlot];
        return !!c && c.hpPct * 100 < settings.lowHpThreshold;
      },
      isOnfield() {
        if (!charName) return false;
        const key = charKeyOfName(charName);
        return !!key && world.foreground === key;
      },
      inParty(name) {
        const s = String(name || '');
        return roster.names.includes(s) || roster.keys.includes(s);
      },
      unknown(name) {
        const cost = ancientSample();
        counters.unknownDetectMs += cost;
        if (onUnknownCost) onUnknownCost(cost);
        diagOnce(`unknown|${name}`, 'warn', `条件里出现未实现的检测/函数「${name}」：已按古树检测用时分布取样一次并当作 false（同一检测只提示一次）`, nowMs);
        return false;
      },
    };
  }

  /* ---- 4.1.5 决策时间 Q 就绪快照（主循环截图帧 roundStart；附加到该轮 Decision 事件，供指令轴 tooltip） ----
   * 口径：主循环每轮**截图那一帧**（roundStart，世界时钟尚未推进）抓取 4 名队伍角色的 Q 就绪快照；
   * `roundStart` 世界真值 = 截图帧（§5.2.5），所以不读任何“识别完成后的未来状态”。
   * v0.26 / P2：截图帧快照由 ENGINE 缓存（`world.snapshotQReady(roundStart)`）；条件求值（qReady(q) 等）
   * 与 qSnap 读取同一份 roundStart 快照。世界推进后再读同一 atMs 仍是截图帧真值；不改 BGI 用时/决策。
   * 实现见顶层 `tlSchedQSnapOne(world, c)`（v0.23 / Q95 起补 energy/energyMax/burstCost/energyMin，
   * 并在 engine cd/dead/hitstun 早退分支用截图帧角色资源兜底 resources）。
   * 只附加到主循环产生的 Decision（no-hit / switch / check / rotate）；startup / preAction 的 Decision 不附加，
   * 决策事件保持向后兼容（旧消费方忽略新字段即可）。
   */
  function qSnapOne(c, atMs) { return tlSchedQSnapOne(world, c, atMs); }
  /** 截图帧的 4 人 Q 就绪快照（顺序 = world.chars 顺序 = 队伍槽位 1–4） */
  function snapshotQ(roundStartMs) {
    // 先在截图帧一次性抓取全队快照（engine 缓存）；随后的逐人展示读取同一份缓存（条件求值也命中它）。
    try { if (world && typeof world.snapshotQReady === 'function') world.snapshotQReady(roundStartMs); } catch (err) { /* 防御式：退回逐人现场快照 */ }
    return (world.chars || []).map((c) => qSnapOne(c, roundStartMs));
  }
  /** 把快照附加到 Decision payload（保持既有字段不变，只追加 qSnap / qSnapMs） */
  function attachQSnap(payload, qSnap, roundStartMs) {
    if (!payload) return payload;
    payload.qSnap = qSnap;
    payload.qSnapMs = Math.round(Number(roundStartMs) || 0);
    return payload;
  }

  /* ---- 4.2 记录动作完成时刻（since / count 用） ---- */
  function recordCompletion(entry) {
    const idx = Number(entry.index);
    if (!histIndex.has(idx)) histIndex.set(idx, []);
    const nm = String((entry.action && entry.action.name) || entry.name || '').toLowerCase();
    // 序号索引同时保存动作名：since()/count()/last-exec() 缺省时严格按“序号+名称”匹配（BGI MatchesTarget）。
    histIndex.get(idx).push({ t: closed.t, nm });
    if (nm) {
      if (!histName.has(nm)) histName.set(nm, []);
      histName.get(nm).push(closed.t);
    }
  }

  /* ---- 4.3 E CD 检测（P2 / §4.1：BGI 0.67.0 源码精确模型；记录制，模拟 OCR 误差） ---- */

  /** e 点按 / 长按后的**同步**检测（Avatar.UseSkill，Avatar.cs:609-636）：
   *  35ms 轮询 + 200ms 窗口（每轮 = Sleep(35) + 截图 + 识别）；窗口后补检 1 次；仍失败 → ApplyFallback。
   *  检测成本属于动作时间（会随 OCR 采样变化）；世界时钟随检测推进。
   *  Q64 / R-O11：每次识别只读截图那一帧的屏显历史值（start_delay 期间 → 读 0），补检同样只读截图帧；
   *  LastSkillTime 在检测开始写一次（单调 max），完整 CD 快照也在检测开始时取一次传给兜底。
   *  @returns {{t:number, recorded:number, attempts:number}} recorded = 实际记录/兜底的 CD 秒数（0 = 未记录） */
  function eDetectSync(startMs, key) {
    counters.eSyncCheckCount++;
    const fullCdSec = eFullCdSec(key);                 // Q64：兜底用的完整 CD 快照（不读之后可能变化的 cdFrames）
    const prevLast = eLastUse.get(key);                // AfterUseSkill 开头 LastSkillTime = UtcNow（只写一次、单调 max）
    if (prevLast === undefined || startMs > prevLast) eLastUse.set(key, startMs);
    let tt = startMs;
    const deadline = startMs + TL_BGI_TIMING.eWindowMs;
    let recorded = 0;
    let attempts = 0;
    while (recorded <= 0 && tt < deadline) {           // while (recordedCd <= 0 && now < deadline)
      tt += TL_BGI_TIMING.ePollMs;                     // _runtime.Sleep(35)
      world.advanceTo(tt);                             // 截图时刻的游戏状态（R-O1）
      const shotAt = tt;
      const cd = eOcrReadCdAt(key, shotAt);
      const cost = Math.round(ocrSample());            // 截图 + 分类/OCR（R-O2/R-O3；settings.ocr）
      tt += cost;
      world.advanceTo(tt);
      attempts++;
      counters.eOcrAttemptCount++;
      if (cd > 0) { recorded = eCommitRecord(key, shotAt, cd, tt, { source: 'e', attempts }); break; }
    }
    if (recorded <= 0) {
      // 超时补检 1 次（Avatar.cs:623-631：轮询中的检测可能跨过截止时间，CD 数字恰好在其后才出现）
      const shotAt = tt;
      const cd = eOcrReadCdAt(key, shotAt);
      const cost = Math.round(ocrSample());
      tt += cost;
      world.advanceTo(tt);
      attempts++;
      counters.eOcrAttemptCount++;
      if (cd > 0) recorded = eCommitRecord(key, shotAt, cd, tt, { source: 'e', attempts });
    }
    if (recorded <= 0) recorded = eCommitFallback(key, tt, attempts, fullCdSec);
    return { t: tt, recorded, attempts };
  }

  function eCdBefore(key) { return eRec.get(key); }
  function eCdChanged(key, before) {
    const after = eRec.get(key);
    return after !== undefined && (before === undefined || after > before);
  }

  /* ---- 4.4 指令执行 ---- */

  function execE(t, args) {
    const flags = new Set((args || []).map((x) => String(x)));
    const key = world.foreground;
    const name = displayNameOfKey(key);
    let tt = t;
    if (flags.has('fast')) {
      // CombatCommand.cs:142-149：fast = IsSkillReady() 不满足（记录制 CD）→ 直接返回，不按键
      if (!eIsReadyAt(key, tt)) return tt;
    } else if (flags.has('wait')) {
      // WaitSkillCd（Avatar.cs:1172-1183）：按记录制 CD 计算剩余 s，然后 Delay(ceil((s+0.2)*1000)) 一次
      if (!eIsReadyAt(key, tt)) {
        const s = eCdSecNow(key, tt) + 0.2;
        tt += Math.round(Math.ceil(s * 1000));
        world.advanceTo(tt);
      }
    }
    const hold = flags.has('hold');
    if (hold) {
      const specialMs = TL_BGI_TIMING.eSpecialHoldMs[name];
      const segments = TL_BGI_TIMING.eSpecialHoldSegments[name];
      if (specialMs !== undefined && Array.isArray(segments) && segments.length) {
        // 纳西妲 / 坎蒂丝 长按特化（AvatarSpecialActions.cs:169-202）：
        // 逐段推进世界时钟的按键序列；**不进入 0.2s CD 检测、不写 CD 记录**（Avatar.UseSkill 特化后直接 return，
        // 不执行 AfterUseSkill / LastSkillTime / ESkillCdTracker.Record）。
        // v0.28：KeyDown/KeyUp 仍一起排队（世界时钟按键时序不变）；长按档位由引擎按真实松开帧动态结算（无预知输入）。
        let total = 0;
        for (const seg of segments) total += Math.max(0, Math.round(Number(seg.ms) || 0));
    world.queueHold('E', tt, total);
        for (const seg of segments) {
          // MoveMouseBy(1000,0) 只动鼠标，对世界时钟/帧表无影响（v1 不模拟镜头几何）；这里只推进 Sleep 段
          tt += Math.max(0, Math.round(Number(seg.ms) || 0));
          world.advanceTo(tt);
        }
        counters.subCommandCount++;
        counters.specialHoldCount++;
        const exclusive = name === '纳西妲';   // 源码只有纳西妲分支使用 BeginExclusiveOperation
        const segText = segments.map((x) => Number(x.ms) || 0).join('+');
        diagOnce(`e-special|${key}`, 'info',
          `「${name}」长按 E 走 BGI 特化流程（AvatarSpecialActions.cs:169-202；`
          + `${exclusive ? 'BeginExclusiveOperation 内按键、期间检测/索敌跳过；' : ''}`
          + `逐段按键序列 ${segText} = ${total}ms，不进入 0.2s CD 检测、不写 CD 记录）`, t);
        noteSpecialOnce(`hold|${key}`, tt,
          `BGI 特化长 E（${name}）：KeyDown(E) → 逐段 Sleep(${segText})ms → KeyUp(E)，总 ${total}ms`
          + `${exclusive ? '；源码在 BeginExclusiveOperation 内（期间检测/索敌跳过）' : ''}。`
          + '近似：v1 不模拟鼠标位移与镜头，只按源码逐段推进世界时钟；'
          + '特化不写 E CD 记录（OCR 记录保持不变，e-ready 条件仍按旧记录判定）；动作轴帧表不变');
        return tt;
      }
      // 通用长按：InputChannelBase.cs:95-98 KeyType.Hold = KeyDown + Sleep(1000) + KeyUp；之后照常进入 0.2s 检测
    world.queueHold('E', tt, TL_BGI_TIMING.eHoldMs);
      tt += TL_BGI_TIMING.eHoldMs;
      world.advanceTo(tt);
    } else {
      world.queueTap('E', tt);
    }
    // Avatar.UseSkill：按键后立即进入 0.2s 循环检测（hold 为按住完成后）
    const det = eDetectSync(tt, key);
    counters.subCommandCount++;
    return det.t;
  }

  function execQ(t) {
    const key = world.foreground;
    // R-O10：按键前先做一次 Q 就绪分类（截图 + 分类 = 古树检测用时采样）；未就绪 → 立即返回、不进入 10 轮
    const preCost = Math.round(ancientSample());
    // v0.26 / P2：t = 当前执行时刻（世界时钟已推进到 t）；带 atMs 读取该帧快照/现场值（与旧行为等价）。
    if (!world.qReady(key, t)) {
      counters.qNotReadyCount++;
      // P4c / §2.3 / §4.8：qReady 可能因能量 / 特殊 Q pr 门槛 / Q CD / 硬直 / 特殊资源不足而失败。
      // 资源原因只能通过 ENGINE 的 world.qReadyDetail(key) 读到（防御式：未合入时退回旧文案，qBlockedByResourceCount=0）。
      const detail = (typeof world.qReadyDetail === 'function') ? world.qReadyDetail(key, t) : null;
      const reasons = (detail && Array.isArray(detail.reasons)) ? detail.reasons.map(String) : [];
      if (reasons.some((r) => /^resource:/.test(r))) counters.qBlockedByResourceCount++;
      const reasonText = tlSchedQReasonText(reasons);
      // 同一角色出现过的“原因组合”各提示一次（例如先“Q 冷却中”、CD 结束后再“特殊资源不足”）
      diagOnce(`q-not-ready|${key}|${reasons.join(',')}`, 'info',
        `Q 就绪判定失败（${reasonText}）：该指令本轮放弃（qNotReadyCount 计数；就绪分类成本 ${preCost}ms 计入动作时间）`, t);
      return t + preCost;
    }
    // 就绪分类本身有成本（源码在按键前 capture + 分类；之前实现只在“未就绪”时记账，已修正）
    let tt = t + preCost;
    for (let round = 0; round < TL_BGI_TIMING.qMaxRounds; round++) {
      counters.qRetryRounds++;
      const idx = rec.events.length;
      world.queueTap('Q', tt);
      tt += TL_BGI_TIMING.qRoundMs;              // _runtime.Sleep(200)
      world.advanceTo(tt);
      // Q64 / R-O11：截图快照 = 这一刻。先记录 shotT，只读该时刻的 qReady 与**已经发生的** ActionStart(burst)，
      // 再计识别成本并推进；判定一律用快照结果，不读“识别完成后的状态”（否则会读到未来）。
      const shotT = tt;
      // v0.26 / P2：显式 atMs=shotT → 读截图帧（此时世界时钟 = shotT 的当前帧；快照语义与条件求值同一套）。
      const qReadyAtShot = world.qReady(key, shotT);
      let cast = false;
      for (let i = idx; i < rec.events.length; i++) {
        const e = rec.events[i];
        if (e.type === 'ActionStart' && e.action === 'burst' && e.char === key && e.t <= shotT) { cast = true; break; }
      }
      tt += Math.round(ancientSample());         // 截图 + 判定（HasAnyIndexRect / 分类 = 古树检测用时）
      world.advanceTo(tt);
      // 成功（源码：找不到编号块 / 检测到进入 CD）→ Sleep(1500) 结束。
      // 仿真用真实 ActionStart(burst) 判定成功（不做 BGI 的 95% Q 动画识别成功率，见报告）。
      if (cast) { tt += TL_BGI_TIMING.qSuccessMs; world.advanceTo(tt); return tt; }
      if (qReadyAtShot) continue;                // 仍就绪（截图时刻）→ 下一轮（最多 10 轮）
      // Unknown：只检测这一轮就结束（不重试、不应用 1.5s）——历史设计文档的用户规则，与源码“Unknown 继续 1.5s”不同，保留并记录
      counters.qUnknownCount++;
      return tt;
    }
    diagOnce('q-timeout', 'warn', `Q 连续 ${TL_BGI_TIMING.qMaxRounds} 轮仍未放出（可能处于不可行动状态），已放弃该指令`, tt);
    return tt;
  }

  function execCheck(t) {
    // 秘境：战斗结束检测禁用（R-E8；scene 分支保持原有行为，先于总开关判断）
    if (settings.scene === 'domain') {
      rec.emit('BattleEndCheck', t, { tStart: t, tEnd: t, result: false, reason: 'domain', costMs: 0 });
      // 决策区（B）：秘境禁用检测，0ms 决策段（轴侧按零长度忽略），只保留事件供 tooltip/诊断
      rec.emit('Decision', t, { tStart: t, tEnd: t, reason: 'check', char: world.foreground, note: '秘境场景：check 被禁用' });
      diagOnce('check-domain', 'info', '秘境场景下 check 指令被禁用：只记录事件、不消耗检测时间');
      return t;
    }
    // 总开关 FightFinishDetectEnabled=false：check 指令在源码里不会调用 CheckFightFinish → 0ms 无操作，
    // 只记录一条 BattleEndCheck(reason='disabled', costMs=0, tStart==tEnd)，并写一次诊断。
    if (!settings.fightFinishDetect) {
      rec.emit('BattleEndCheck', t, { tStart: t, tEnd: t, result: false, reason: 'disabled', costMs: 0, delayMs: 0 });
      rec.emit('Decision', t, {
        tStart: t, tEnd: t, reason: 'check', char: world.foreground,
        note: '自动检测战斗结束已关闭（fightFinishDetect=false）：check 指令 0ms 无操作',
      });
      diagOnce('check-disabled', 'info', '自动检测战斗结束（fightFinishDetect）已关闭：check 指令按 0ms 无操作处理，'
        + '只记录 BattleEndCheck(reason=disabled)；FastCheck 同样不触发（FightFinishDetectEnabled=false，AutoFightJsonTask.cs:281,594）');
      return t;
    }
    // 指令内 check：源码 ExecuteAction 传 _finishDetectConfig.DelayTime / DetectDelayTime（不走 DelayTimes）
    const res = runFightFinishCheck(t, { reason: 'normal', delayMs: settings.checkDelayMs, trigger: 'command' });
    // v0.43：阻断期内的 check 指令：CheckFightFinish 静默 false → 0ms 返回；不落 BattleEndCheck / 不落 check|rotate 决策 / 不诊断 / 不耗世界时间。
    // 该 check 指令仍是“已执行的一次调用”：subCommandCount 保持 +1（与改动前一致；CommandStart/End 0ms 仍在）。
    if (res.blocked) { counters.subCommandCount++; return t; }
    const tEnd = res.t;
    if (res.rotate) {
      // 旋转寻敌单独一段（指令轴会按命令段裁剪；摘要/诊断里也能区分“开启旋转”）
      rec.emit('Decision', tEnd, {
        tStart: t,
        tEnd: Math.min(tEnd, t + (Number.isFinite(Number(res.seekCostMs)) ? Number(res.seekCostMs) : 0)),
        reason: 'rotate', char: world.foreground,
        note: res.seekRotated
          ? '旋转寻敌（Seek）：画面内没看到 → 编队界面检测 + 旋转一次后视为找到（v1 不模拟镜头几何）'
          : '旋转寻敌（Seek）：画面内找到敌人血条 → 一次截图/识别后直接返回 false（不打开编队界面）',
      });
    }
    // 决策区（B）：战斗结束检测的检测成本。它通常落在某条指令内部（轴侧会按命令段裁剪，不遮挡命令段）
    rec.emit('Decision', tEnd, {
      tStart: t, tEnd, reason: 'check', char: world.foreground,
      note: `战斗结束检测（检测成本计入指令时间；${res.costMs}ms${res.paimon ? '，派蒙可见提前返回' : ''}${res.skipped ? '，敌人可见跳过' : ''}）`,
    });
    diagOnce('check-result', 'info', '战斗结束检测 v1 恒返回 false（敌人不会在战斗中被系统判定为“战斗结束”，需要靠策略自身结束）');
    counters.subCommandCount++;
    return tEnd;
  }

  function execReady(t) {
    let tt = t + TL_BGI_TIMING.readySleepMs;
    world.advanceTo(tt);
    for (let i = 0; i < TL_BGI_TIMING.readyMaxPolls; i++) {
      // Q64：先读截图时刻（tt，= 当前世界时刻）的 canSwap 快照，再计识别成本并推进；
      // canSwap(nowMs) 已改成纯查询（不向未来取 max），所以判定不会读到更晚的状态。
      if (world.canSwap(tt)) return tt;
      tt += TL_BGI_TIMING.readyPollMs + Math.round(ancientSample());   // 轮询 + 截图/模板识别（= 古树检测用时）
      world.advanceTo(tt);
    }
    diagOnce('ready-timeout', 'warn', `ready 指令轮询 ${TL_BGI_TIMING.readyMaxPolls} 次后切人仍未就绪（换人 1s 锁），继续执行后续指令`, tt);
    return tt;
  }

  /** BGI 特化重击（AvatarSpecialActions.cs:204-440；三个角色分支都在 BeginExclusiveOperation 内，
   *  期间检测/索敌跳过——v1 没有逐帧检测/索敌可跳过，只写诊断）。
   *  只影响调度侧按键序列 / 提前结束 / 诊断，**不改动作轴数据帧表**：引擎仍按数据变体起手/结束；
   *  若按键序列跨过动作自然结束，保持现有引擎语义（不强改帧表）。
   *  - 那维莱特：50ms/拍（源码 while (ms>=0) → 多跑最后一拍）；恰斯卡：25ms/拍、tick 从 -4 起按分段速率；
   *  - 桑多涅：按 targetingIntervalMs 循环；>3s 红温连续 3 次 / 目标丢失 ≥1.5s 提前结束（v1 近似见内联注释）。
   *  @returns {number} 指令结束时刻（ms；= 按键序列结束时刻，提前结束时早于 charge 参数）
   */
  function runSpecialCharge(t, chName, kind, ms) {
    const key = world.foreground;
    let tt = t;
    let blockMs = ms;
    if (kind === 'neuvillette' || kind === 'chasca') {
      const plan = tlBgiSpecialChargeTicks(chName, ms);
      blockMs = (plan && plan.blockMs > 0) ? plan.blockMs : ms;
      // v0.31 那维短重击（raw-v41 / neuvillette/charge.go short 分支）：BGI 特化 charge(ms) 的**实际按住帧数** = blockMs
      // （50ms/拍，while(ms>=0) 多一拍）→ 与引擎同口径分档：≥232f full；15f..231f short；<15f 极短按（游戏上按 N1 处理）。
      // 仅那维（恰斯卡 aim / 桑多涅循环无短重击，不计数）。
      const holdFrames = Math.max(1, Math.round(blockMs * 60 / 1000));
      let chargeClass = '';
      if (kind === 'neuvillette' && typeof TL_CHARGE_HOLD !== 'undefined' && TL_CHARGE_HOLD && TL_CHARGE_HOLD[chName] && TL_CHARGE_HOLD[chName].short) {
        const chTab = TL_CHARGE_HOLD[chName];
        const sr = chTab.short;
        if (holdFrames >= Number(chTab.holdFrames)) { chargeClass = 'full'; counters.specialChargeFullCount++; }
        else if (holdFrames >= Number(sr.minHoldFrames)) { chargeClass = 'short'; counters.specialChargeShortCount++; }
        else { chargeClass = 'tap'; counters.specialChargeTapCount++; }
      }
      // v0.27 / P1：特化重击是 BGI Avatar.Charge 的专用节拍 → 强制动作 charge（恰斯卡为 aim），不受 LMB 长按阈值改判。
      // v0.28：特化路径不做“动态长按阶段”（按下即直起，保持旧行为）——blockMs 由本函数在按下前确定，随 keydown 一并告知
      // 引擎（forceAction 特化显式节拍，不是预读未来 keyup）；通用 charge(ms) 才走动态阶段。
        world.queueHold('LMB', tt, blockMs, { forceAction: kind === 'chasca' ? 'aim' : 'charge', holdMs: blockMs });
      if (plan) {
        for (const tick of plan.ticks) {
          tt += tick.waitMs;                        // Sleep(tickMs)：世界时钟按拍推进（MoveMouseBy 无世界效果）
          world.advanceTo(tt);
        }
      } else {
        tt += blockMs;
        world.advanceTo(tt);
      }
      counters.specialChargeTickCount += plan ? plan.ticks.length : 0;
      diagOnce(`charge-special|${key}`, 'info',
        `「${chName}」重击走 BGI 特化按键节拍（AvatarSpecialActions.cs，BeginExclusiveOperation 内、检测/索敌跳过）：`
        + `${plan ? `${plan.tickMs}ms/拍 × ${plan.ticks.length} 拍` : `${blockMs}ms`}`
        + ` = 阻塞 ${tt - t}ms（源码 while (ms >= 0) 会多跑最后一拍；charge 参数 ${ms}ms）`
        + (chargeClass ? `；那维按实按 ${blockMs}ms≈${holdFrames}f → ${chargeClass === 'full' ? '满蓄重击 full CA（p=\'\'）' : chargeClass === 'short' ? '短重击 short CA（p=\'short=1\'；windup/hit 由起手 active 状态定）' : '极短按→N1（<15f/250ms）'}（TL_CHARGE_HOLD.short）` : ''), t);
      noteSpecialOnce(`charge-special|${key}`, tt,
        `BGI 特化重击（${chName}）：左键 KeyDown → ${plan ? `${plan.tickMs}ms/拍 × ${plan.ticks.length} 拍` : `${blockMs}ms`}`
        + ` → KeyUp（阻塞 ${tt - t}ms；源码 while (ms >= 0) 比 charge 参数 ${ms}ms 多跑最后一拍）`
        + '。近似：v1 不模拟鼠标位移/镜头（MoveMouseBy 无世界效果），动作轴帧表仍由数据变体决定');
    } else {
      /* 桑多涅（AvatarSpecialActions.cs:304-436；v0.27）：循环每拍 = TargetingDetectionInterval（targetingIntervalMs）
       *  - 红温：截图帧（每拍 capture）是否处于 Power Overdrive（≥100 进入、<50 退出、19 帧进入延迟；gcsim charge.go:341-385）。
       *    距重击开始 ≥3s 起每拍检测，连续 3 次命中提前退出（:332-350）。旧 v1 的“decoding_power>=100 直接近似”已删除：
       *    本模型读 world.sandroneOverdriveAt(key, 截图时刻)（纯历史查询，不预测未来、不回写过去）。
       *  - 目标可见性（复用持续索敌模型，:352-418）：
       *    ① 血条：普通血条可见（敌人存活 + 在画面内 + 非传奇）→ lastSeen=now（:362-382）；
       *    ② 伤害数字：无普通血条时 FindDamageNumber（命中后 ~1s 可见；damageNumberMode=disable → 不可见）→ lastSeen=now（:385-399）；
       *    ③ 都看不到：无传奇血条且 elapsed-(lastSeen??start)>=1.5s → 提前退出（:404-409）；
       *    ④ 脱锁：从未看到或距 lastSeen>=LockLostWaitTime（settings.lockLostWaitMs）→ MoveMouseBy(1000*dpi,0) 转视角（:411-414）；
       *       镜头旋转成本：按 N≈2s×(320/1000)=0.64s/圈、7N/8≈560ms 后恢复“看见”（复用 tlWbSpinPlan 模型；旋转期间视为看不见）。
       *  - 传奇血条：世界BOSS 顶部血条（:360-362）→ 不进血条追踪分支、且抑制 1.5s 早退（:404）。
       */
      const intervalMs = Math.max(1, Math.round(
        Number(settings.targetingIntervalMs) || TL_BGI_TIMING.targetingIntervalMs));
      const lockLostWaitMs = Math.max(0, Number(settings.lockLostWaitMs) || 0);
      const legendaryBar = settings.scene === 'worldboss';
      const readOverdriveAt = (shotMs) => {
        // 截图帧世界状态：优先 core 纯历史查询（只读 ≤ 截图时刻的过载区间，不读未来、不回写）
        if (typeof world.sandroneOverdriveAt === 'function') return !!world.sandroneOverdriveAt(key, shotMs);
        if (typeof world.sandroneOverdrive === 'function') return !!world.sandroneOverdrive(key);
        try {
          const st = (typeof world.charState === 'function') ? world.charState(key) : null;
          return !!(st && st.sandroneOverdrive);
        } catch (err) { return false; }
      };
      if (typeof world.sandroneOverdriveAt !== 'function') {
        diagOnce(`sandrone-noat|${key}`, 'warn',
          '「桑多涅」红温判定需要 ENGINE 的 sandroneOverdriveAt(截图帧纯历史查询)（请更新 timeline_core.js）：当前退回实时 sandroneOverdrive');
      }
      const cam = { rotating: false, resumeAtMs: 0, rotateCount: 0 };
      const start = tt;
      // 目标可见性（截图帧）：血条 / 伤害数字（复用持续索敌模型）
      const targetVisibleNow = (nowMs) => {
        const en = world.enemy();
        const onScreen = !!(en && en.alive) && enemyVisibleOnScreen() && !cam.rotating;
        if (!onScreen) return false;
        if (!legendaryBar) return true;               // 普通血条可见 → 看到目标（:362-382）
        if (settings.damageNumberMode === 'disable') return false;
        const last = wb.lastHitMs;                    // 命中后伤害数字约 1s 可见（:385-399）
        return last !== null && (nowMs - last) <= TL_BGI_TIMING.damageNumberVisibleMs;
      };
      const onRotate = () => {
        if (cam.rotating) return;
        const plan = tlWbSpinPlan(world.ms, { stepPx: TL_BGI_TIMING.sandroneSpinStepPx, intervalMs });
        cam.rotating = true;
        cam.resumeAtMs = plan.resumeAtMs;
        cam.rotateCount++;
        noteSpecialOnce(`sandrone-rotate|${key}`, world.ms,
          `BGI 特化重击（桑多涅）：超过脱锁等待 ${lockLostWaitMs}ms 未看到目标 → 转视角寻敌`
          + `（MoveMouseBy(1000*dpi,0)，AvatarSpecialActions.cs:411-414；按旋转 N≈${plan.nSeconds.toFixed(2)}s/圈、`
          + `7N/8≈${plan.durationMs}ms 后恢复可见，近似；不模拟镜头角度）`);
      };
      // v0.27 / P1：桑多涅特化重击强制动作 charge（不受 LMB 长按阈值改判；按键节拍/循环仍按源码）
      // v0.28：特化路径按下即直起；上界 keyup 仅作按键时序（提前结束要作废它再补更早的 keyup）。
        const upperUp = world.queueHold('LMB', tt, ms, { forceAction: 'charge', holdMs: ms });
      const loop = tlBgiSandroneChargeLoop(ms, {
        intervalMs,
        lockLostWaitMs,
        beforeSample: (elapsedMs) => {
          tt = start + elapsedMs;
          world.advanceTo(tt);                      // 截图时刻的游戏状态（R-O1）
          scanCombatEvents();                       // 刷新 wb.lastHitMs（伤害数字可见窗口）/ EnemyKill → seekState
          if (cam.rotating && world.ms >= cam.resumeAtMs) cam.rotating = false;
        },
        isOverheated: () => readOverdriveAt(world.ms),
        targetSeen: () => targetVisibleNow(world.ms),
        isLegendaryBar: () => legendaryBar,
        onRotate: () => onRotate(),
      });
      tt = start + loop.blockMs;
      world.advanceTo(tt);
      counters.specialChargeTickCount += loop.ticks;
      if (loop.exit) {
        counters.sandroneEarlyExitCount++;
        world.cancelHold(upperUp);                          // 作废上界自动 keyup（提前松键后不应再有残留 keyup）
        world.queueUp('LMB', tt);                    // 提前结束 → 提前松开左键（源码 break 后 finally KeyUp）
        world.advanceTo(tt);
        const overheatText = `连续 ${TL_BGI_TIMING.sandroneOverheatHits} 次检测到红温（截图帧功率过载）`;
        const lostText = `目标丢失 ≥${TL_BGI_TIMING.sandroneLockLostMs}ms（血条/伤害数字均未出现，无传奇血条）`;
        diagOnce(`sandrone-exit|${key}`, 'info',
          `「桑多涅」特化重击提前结束（${loop.exit === 'overheat' ? overheatText : lostText}）：`
          + `实际阻塞 ${tt - t}ms < charge 参数 ${ms}ms（AvatarSpecialActions.cs:${loop.exit === 'overheat' ? '332-350' : '404-409'}）`, tt);
        noteSpecialOnce(`sandrone-exit|${key}`, tt,
          `BGI 特化重击（桑多涅）提前结束：${loop.exit === 'overheat' ? overheatText : lostText}`
          + `（第 ${loop.ticks} 拍 / ${tt - t}ms；AvatarSpecialActions.cs）。`
          + '近似：红温=截图帧 world.sandroneOverdriveAt（≥100 进入/<50 退出，19f 延迟；不模拟特征评分）；'
          + `目标可见性=血条（敌人存活+在画面内、非传奇）或伤害数字（命中后 ~1s）；脱锁 ${lockLostWaitMs}ms 后转视角 ${loop.rotateCalls} 次（7N/8 近似，不模拟镜头角度）`);
      }
      blockMs = tt - t;
      diagOnce(`charge-special|${key}`, 'info',
        `「桑多涅」重击走 BGI 特化循环（AvatarSpecialActions.cs，BeginExclusiveOperation 内、检测/索敌跳过）：`
        + `${loop.tickMs}ms/拍 × ${loop.ticks} 拍 = 阻塞 ${blockMs}ms`
        + `${loop.exit ? `（提前结束：${loop.exit}）` : `（charge 参数 ${ms}ms）`}`
        + `；红温=截图帧功率过载（连续 ${loop.overheatCount}/${TL_BGI_TIMING.sandroneOverheatHits}），`
        + `目标可见 ${loop.seenFrames}/${loop.ticks} 拍、脱锁转视角 ${loop.rotateCalls} 拍（镜头旋转 ${cam.rotateCount} 次）`, t);
      noteSpecialOnce(`charge-special|${key}`, tt,
        `BGI 特化重击（桑多涅）：左键 KeyDown → 按索敌识别间隔 ${loop.tickMs}ms 循环 ${loop.ticks} 拍 → KeyUp`
        + `（阻塞 ${blockMs}ms${loop.exit ? `，提前结束：${loop.exit}` : ''}）。`
        + '红温按截图帧解码功率（decoding_power）的功率过载状态：≥100 进入 / <50 退出（19 帧延迟，gcsim charge.go:341-385）；'
        + '目标可见性按血条/伤害数字（战斗中持续索敌模型：命中后 ~1s 伤害数字可见、脱锁 '
        + `${lockLostWaitMs}ms 后转视角 1000px/拍，7N/8 近似）；1.5s 目标丢失早退仅在无传奇血条时生效`);
    }
    counters.subCommandCount++;
    counters.specialChargeCount++;
    world.advanceTo(tt);
    return tt;
  }

  function execOne(canon, args, t, ctx) {
    switch (canon) {
      case 'attack': {
        let tt = t;
        let n = 1;
        if (args && args.length) {
          const s = Number(args[0]);
          n = isFinite(s) ? Math.max(1, Math.floor(s * 1000 / TL_BGI_TIMING.attackHitMs) + 1) : 1;
        }
        for (let i = 0; i < n; i++) {
          world.queueTap('LMB', tt);
          tt += TL_BGI_TIMING.attackHitMs;
          world.advanceTo(tt);
          ctx.counters.subCommandCount++;
        }
        return tt;
      }
      case 'charge': {
        // CombatCommand.cs:174-185（charge 参数是**秒**，转 ms）→ Avatar.Charge（Avatar.cs:1196-1209）：
        // ms == 0 → 1000 再分派；命中特化（那维莱特/恰斯卡/桑多涅）走 BGI 专用按键节拍，
        // 否则通用 KeyDown(LMB)+Sleep(ms)+KeyUp(LMB)。
        let s = (args && args.length) ? Number(args[0]) : 1;
        if (!isFinite(s)) s = 1;
        let holdMs = Math.round(s * 1000);
        if (!(holdMs > 0)) holdMs = TL_BGI_TIMING.chargeDefaultMs;   // 源码 ms==0 → 1000（无参 / charge(0) 同）
        const chName = displayNameOfKey(world.foreground);
        const chargeKind = tlBgiSpecialChargeKind(chName);
        if (chargeKind) return runSpecialCharge(t, chName, chargeKind, holdMs);
        // v0.28：通用重击 = 真实 LMB 按住 holdMs（不预读未来 keyup）；到达阈值即晋升 charge、未达阈值松开按 N1 非最大档 shift。
        world.queueHold('LMB', t, holdMs);
        ctx.counters.subCommandCount++;
        return t + holdMs;
      }
      case 'e': return execE(t, args);
      case 'q': return execQ(t);
      case 'wait': {
        const s = (args && args.length) ? Number(args[0]) : 0;
        return t + Math.max(0, Math.round(isFinite(s) ? s * 1000 : 0));
      }
      case 'ready': return execReady(t);
      case 'check': return execCheck(t);
      case 'walk': {
        const dir = String((args && args[0]) || 'w');
        const sec = Number((args && args[1]) || 0);
        const ms = Math.max(0, Math.round(isFinite(sec) ? sec * 1000 : 0));
        const key = dir.toUpperCase();
        world.queueHold(key, t, ms);
        ctx.counters.subCommandCount++;
        return t + ms;
      }
      case 'w': case 'a': case 's': case 'd': {
        const sec = Number((args && args[0]) || 0);
        const ms = Math.max(0, Math.round(isFinite(sec) ? sec * 1000 : 0));
        const key = canon.toUpperCase();
        world.queueHold(key, t, ms);
        ctx.counters.subCommandCount++;
        return t + ms;
      }
      case 'dash': {
        let s = (args && args.length) ? Number(args[0]) : 0;
        let ms = (isFinite(s) && s > 0) ? Math.round(s * 1000) : 200;
        // v0.43-4：BGI Avatar.Dash → GIActions.SprintMouse（默认鼠标右键 RMB，KeyBindingsConfig SprintMouse=MouseRightButton）。
        // 不是 SprintKeyboard(LeftShift)；默认/显式时长同样只改按键与释放时刻不变；RMB 同键仍过 50ms 门控。
        world.queueHold('RMB', t, ms);
        ctx.counters.subCommandCount++;
        return t + ms;
      }
      case 'jump': world.queueTap('Space', t); ctx.counters.subCommandCount++; return t;
      case 'click': world.queueTap(tlMouseKeyOf(args), t); ctx.counters.subCommandCount++; return t;
      case 'mousedown': world.queueDown(tlMouseKeyOf(args), t); ctx.counters.subCommandCount++; return t;
      case 'mouseup': world.queueUp(tlMouseKeyOf(args), t); ctx.counters.subCommandCount++; return t;
      case 'keydown': {
        const k = tlVkToWorldKey(args && args[0]);
        if (!k) { diagOnce('vk-unknown', 'warn', `keydown 的按键参数无法识别（${args && args[0]}），已忽略`, t); return t; }
        world.queueDown(k, t); ctx.counters.subCommandCount++; return t;
      }
      case 'keyup': {
        const k = tlVkToWorldKey(args && args[0]);
        if (!k) return t;
        world.queueUp(k, t); ctx.counters.subCommandCount++;
        // CombatCommand.cs:295-299：keyup(E) → TryTriggerESkillCdCheck（200ms 防抖 + 后台 OCR，不阻塞指令时间）
        if (k === 'E') eTriggerAsyncCheck(t, world.foreground);
        return t;
      }
      case 'keypress': {
        const k = tlVkToWorldKey(args && args[0]);
        if (!k) return t;
        world.queueTap(k, t); ctx.counters.subCommandCount++;
        // CombatCommand.cs:300-304：keypress(E) 同样是“按键 + 触发后台 E CD 检测”，指令本身 0ms
        if (k === 'E') eTriggerAsyncCheck(t, world.foreground);
        return t;
      }
      case 'moveby': diagOnce('moveby', 'info', 'moveby 只打断持续索敌旋转（v1 不模拟索敌/镜头），不产生游戏内动作'); return t;
      case 'scroll': diagOnce('scroll', 'info', 'scroll 指令按规则忽略（不产生游戏内动作）'); return t;
      case 'round': return t;
      case 'aim': diagOnce('aim', 'warn', 'aim 指令在 JSON 策略里不可用（校验器应已拦截），已忽略'); return t;
      default:
        diagOnce(`cmd-${canon}`, 'warn', `未实现的指令「${canon}」：已按 0ms 空操作处理`, t);
        return t;
    }
  }

  /**
   * 执行一条动作的完整指令串（CommandStart / CommandEnd 由主循环发）。
   * @returns {{t:number, eCast:boolean, qCast:boolean}}
   */
  function executeCommandString(act, tStart) {
    const parsed = (typeof parseActionString === 'function') ? parseActionString(act.action || '') : { parts: [], errors: [] };
    if (parsed.errors && parsed.errors.length) {
      for (const e of parsed.errors) diagOnce(`parse|${e}`, 'warn', `动作「${act.name || '(未命名)'}」的指令串有解析错误：${e}`, tStart);
    }
    let t = tStart;
    const ctx = { counters };
    // 动作内第一条非宏子指令触发的 Avatar.Switch() 截图 + 模板识别，已统一为“动作级切人识别”固定 50ms：
    // 在每次执行动作前（主循环 / preActions）一律加一次，不论动作是否指定角色、是否真的切人、首条指令是否宏。
    for (let pi = 0; pi < parsed.parts.length; pi++) {
      const part = parsed.parts[pi];
      if (!part || !part.method) continue;
      t = execOne(part.method.canonical, part.args || [], t, ctx);
      world.advanceTo(t);
      closed.t = Math.max(closed.t, t);
    }
    return { t, parts: parsed.parts };
  }

  /** 动作内是否真的放出了 E（用于 ensureCast 判定） */
  function eCastSince(idx) {
    for (let i = idx; i < rec.events.length; i++) {
      const e = rec.events[i];
      if (e.type === 'ActionStart' && e.action === 'skill') return true;
      if (e.type === 'CooldownStart' && e.skill === 'E') return true;
    }
    return false;
  }

  /**
   * 动作级切人（BGI Avatar.Switch，Avatar.cs:310-340：每轮 = 截图/模板识别（古树检测用时采样） + SimulateSwitchAction + Sleep(250)，最多 30 轮）
   * v0.26 / Q106：第 10 次失败后的第 11 次尝试（i==10）之后、Sleep(250) 之前，若战斗中执行 PerformUnstuckAction：
   *   Jump → Sleep(200) → 随机方向 KeyDown → Drop(X)+SwitchMember → Sleep(1000) → NormalAttack(LMB) → ReleaseAll。
   * 编辑器把该流程的按键与 Sleep 按 BGI 墙钟时间发到世界（Jump/Space、方向 W/S/A/D Hold、X、Switch、LMB、释放方向），
   * 并发 SwitchUnstuck 事件给指令轴/诊断；总用时进入 doActionSwitch 的返回时间。
   */
  function doActionSwitch(t, act) {
    const targetName = act.character ? String(act.character) : '';
    if (!targetName) return { t, switched: false, ok: true };
    const targetKey = charKeyOfName(targetName);
    if (!targetKey) return { t, switched: false, ok: true };
    if (world.foreground === targetKey) return { t, switched: false, ok: true };
    const slot = roster.keys.indexOf(targetKey);
    if (slot < 0) return { t, switched: false, ok: true };
    let tt = t;
    let ok = false;
    const fromKey = world.foreground;
    for (let round = 0; round < TL_BGI_TIMING.switchMaxRounds; round++) {
      // Q64：截图时刻 = 本轮开头（加识别成本之前）。先读截图上场角色；已是目标就返回，避免“未来读”。
      if (world.foreground === targetKey) { ok = true; break; }
      tt += Math.round(ancientSample());      // 截图 + 模板识别（GetActiveAvatarIndex）= 古树检测用时，每轮采样一次
      world.advanceTo(tt);
      // SimulateSwitchAction（Avatar.cs:314-338）：**先 Drop(X) 再目标数字键**；注释“反正会重试就不等落地了”。
      // Q106 用户定案：严格按源码每次尝试都发 Drop(X)。NS 中第 1 次尝试即按 X 结束 NS/开下落窗，
      // 换人请求在持续腾空期被拒，落地后约第 2–3 次尝试成功；30 轮只是上限。
      // X 与数字键同帧：_press 中 Drop 先于“同帧换人优先”处理（X 不是动作），故 X 生效。
      world.queueTap('X', tt);
      world.swapTo(slot, tt);                 // 数字键；锁定/换人中/持续腾空会被游戏忽略，下一轮再按（不会重启换人）
      if (round === TL_BGI_TIMING.switchUnstuckAtRound && world.foreground !== targetKey) {
        // BGI：if (i == 10 && AutoFightTask.FightStatusFlag) PerformUnstuckAction(Ct);
        // 1) Jump（keypress）+ Sleep(200)
        const jumpAt = tt;
        world.queueTap('Space', jumpAt);
        tt += TL_BGI_TIMING.switchUnstuckJumpSleepMs;
        world.advanceTo(tt);
        // 2) 随机方向 KeyDown（W/S/A/D；UnstuckDirections 顺序 forward/backward/left/right）
        const dirs = TL_BGI_TIMING.switchUnstuckDirections || ['W', 'S', 'A', 'D'];
        const dir = dirs[Math.floor(rng() * dirs.length) % dirs.length];
        world.queueDown(dir, tt);
        // 3) SimulateSwitchAction：Drop(X) + SwitchMember
        world.queueTap('X', tt);
        world.swapTo(slot, tt);
        const unstuckSwitchAt = tt;
        // 4) Sleep(1000)
        tt += TL_BGI_TIMING.switchUnstuckAfterSwitchMs;
        world.advanceTo(tt);
        // 5) NormalAttack（LMB keypress）→ 6) ReleaseAll（释放方向键）
        world.queueTap('LMB', tt);
        world.releaseAll(tt);   // v0.43-4：BGI ReleaseAll 不是只释放方向键，而是释放所有 BGI 已按下的键
        const releaseAt = tt;
        rec.emit('SwitchUnstuck', tt, {
          from: fromKey, to: targetKey, slot, round,
          direction: dir, jumpAt, unstuckSwitchAt, releaseAt, tMs: tt,
        });
      }
      tt += TL_BGI_TIMING.switchPollMs;
      world.advanceTo(tt);
    }
    // 最后一轮 Sleep(250) 之后也按截图口径确认一次（最多 30 轮，与源码 while 循环一致）
    if (!ok && world.foreground === targetKey) ok = true;
    if (!ok) diagOnce('switch-fail', 'warn', `切人到「${targetName}」在 ${TL_BGI_TIMING.switchMaxRounds} 轮（约 ${(TL_BGI_TIMING.switchMaxRounds * (settings.ancient.avg + TL_BGI_TIMING.switchPollMs) / 1000).toFixed(1)}s，按古树检测用时均值估算）内未完成，后续指令可能打在前台角色上`, tt);
    return { t: tt, switched: true, ok };
  }

  /* 起手延迟：识别队伍（古树检测用时）+ uniform(17,33)ms 的开场处理（§5.2.7） */
  let t = 0;
  rec.emit('SimStart', 0, { seed, durationMs: hardCap, chars: roster.publicChars });
  const startupMs = Math.round(tlCoreTriangular(rng, TL_BGI_TIMING.startupMinMs,
    (TL_BGI_TIMING.startupMinMs + TL_BGI_TIMING.startupMaxMs) / 2, TL_BGI_TIMING.startupMaxMs));
  t = tlCoreClamp(startupMs, TL_BGI_TIMING.startupMinMs, TL_BGI_TIMING.startupMaxMs);
  world.advanceTo(t);
  rec.emit('Decision', t, { tStart: 0, tEnd: t, reason: 'startup', char: world.foreground, note: '识别队伍（古树检测用时）+ 开场处理' });
  closed.t = t;
  // v0.27 / 条件与 BGI 对齐：BGI 在 preActions 之前构造 ConditionEvaluator（_battleStartTime = 此刻），
  // 因此条件里的 t()/battle-time()/count(起止秒) 的 0 点 = 队伍识别完成、preActions 开始之前；
  // preActions 的执行与 300ms 延迟都计入 t()。此前误用 fightT0（preActions 之后）导致 t()/count 偏小。
  const battleStartMs = t;

  const preActions = (strategy.info && Array.isArray(strategy.info.preActions)) ? strategy.info.preActions : [];
  for (const pa of preActions) {
    if (!pa) continue;
    let pt = closed.t;
    let preSwitchFrom = pt;
    let preSwitched = false;
    const preSwitchFromKey = world.foreground;   // R-N6/Q44：战斗前切人的下场角色（切人前前台 key）
    if (pa.character && charKeyOfName(pa.character) && world.foreground !== charKeyOfName(pa.character)) {
      const sw = doActionSwitch(pt, { character: pa.character });
      preSwitchFrom = pt;
      pt = sw.t;
      closed.t = pt;
      preSwitched = !!sw.switched;
    }
    // 动作级切人识别（固定 50ms，所有检测项共用）：与普通动作一致，放在 doActionSwitch 之后、指令串执行之前；
    // 不论该 preAction 是否指定角色 / 是否真的切人，每次执行都加一次。
    // v0.19 时间覆盖修复：先结算这 50ms，再发切人 Decision —— 决策段必须覆盖到紧接着的 CommandStart
    //（否则「决策 · 切人识别」会在 CommandStart 前留 50ms 空白；无切人的 50ms 间隔保持现状，文档注明）。
    pt += TL_BGI_TIMING.actionSwitchRecogMs;
    world.advanceTo(pt);
    closed.t = pt;
    if (preSwitched) {
      rec.emit('Decision', pt, {
        tStart: preSwitchFrom, tEnd: pt, reason: 'switch', char: world.foreground,
        switchFrom: preSwitchFromKey || '', switchTo: world.foreground || '',
        note: `战斗前切人到${pa.character}`,
      });
    }
    // 战斗前动作也按“指令”记录（D1：CommandStart/End 必须同时带 char；空 character 时落到当前前台角色）
    const paCharacter = pa.character ? String(pa.character) : '';
    const paChar = paCharacter ? (charKeyOfName(paCharacter) || paCharacter) : (world.foreground || '');
    const paParsed = (typeof parseActionString === 'function') ? parseActionString(pa.cmd || '') : { parts: [] };
    const paCmdName = (paParsed.parts[0] && paParsed.parts[0].method) ? paParsed.parts[0].method.canonical : '';
    rec.emit('CommandStart', pt, {
      tMs: pt, actionId: 'preaction', index: 0, priority: 0, name: '战斗前动作',
      character: paCharacter, char: paChar, cmdIndex: 0, cmdName: paCmdName, commands: pa.cmd || '',
      condition: String(pa.condition || ''),
    });
    const exec = executeCommandString({ action: pa.cmd || '', character: pa.character || '', name: 'preAction' }, pt);
    closed.t = exec.t;
    rec.emit('CommandEnd', closed.t, {
      tMs: closed.t, actionId: 'preaction', index: 0, priority: 0, name: '战斗前动作',
      character: paCharacter, char: paChar, cmdIndex: 0, retries: 0, result: 'ok',
    });
    closed.t += TL_BGI_TIMING.preActionDelayMs;
    world.advanceTo(closed.t);
  }
  t = closed.t;
  lastCheckMs = t;                       // BGI：LastFightFinishCheckTime = FightStartTime = now
  fightStartMs = t;                      // FightStartTime（开战阻断/索敌判定用）

  /* ---- 4.6 主循环 ---- */
  let endReason = null;
  let deathInfo = null;
  const hardEnd = hardCap;
  const fightT0 = t;                     // 开战时刻：条件里的 t() 从第一次决策前开始算
  while (t < hardEnd) {
    // 死亡截断：死亡后 +120 帧
    const death = world.firstDeath();
    if (death) { deathInfo = death; break; }
    const roundStart = t;
    targetingTick(roundStart);           // 持续索敌（后台）按轮次结算：伤害数字可见性 → 接近/转视角事件
    const roundCost = TL_BGI_TIMING.condEvalRecogMs   // 条件求值识别 50ms（共享截图；所有检测项共用，固定值）
      + TL_BGI_TIMING.jitterMinMs + rng() * (TL_BGI_TIMING.jitterMaxMs - TL_BGI_TIMING.jitterMinMs);
    // 旋转寻敌 / 战斗结束检测的识别成本不在这里加：它们在 runFastCheck / runFightFinishCheck 内按古树检测用时采样结算
    let unknownCost = 0;
    // 决策段时间的 Q 就绪快照：在截图帧 roundStart 抓取（世界时钟尚未推进；条件求值之前），
    // 之后无论本轮产生 no-hit / switch / check / rotate 的 Decision，都附加同一份快照。
    const qSnap = snapshotQ(roundStart);
    // 本轮条件检测（截图快照 = roundStart；成本在检测完之后结算）
    let hit = null;
    for (const entry of parsedEntries) {
      if (!entry.valid) continue;
      if (!entry.ast) { if (entry.alwaysTrue) { hit = entry; break; } continue; }
      const env = makeCondEnv(entry, roundStart, (c) => { unknownCost += c; }, battleStartMs);
      let ok = false;
      try { ok = condEvalTruthy(condEval(entry.ast, env)); } catch (err) {
        diagOnce(`eval|${entry.name}`, 'warn', `条目「${entry.name}」条件求值异常，已按恒假处理：${err && err.message ? err.message : err}`, roundStart);
        ok = false;
      }
      if (ok) { hit = entry; break; }
    }
    t = roundStart + Math.round(roundCost + unknownCost);
    world.advanceTo(t);
    closed.t = t;
    if (t >= hardEnd) break;

    if (!hit) {
      t += TL_BGI_TIMING.noHitDelayMs;
      world.advanceTo(t);
      closed.t = t;
      counters.idleMs += (t - roundStart);
      rec.emit('Decision', t, attachQSnap({
        tStart: roundStart, tEnd: t,
        // v0.19 修复：无命中轮次本身只是 Delay(200ms)，与「旋转寻敌」无关；旧实现会在 rotateFind 开启时
        // 把每一轮空转都标成 reason='rotate'（产品默认 rotateFind=true 后会让所有空转轮显示成「决策 · 旋转寻敌」）。
        reason: 'no-hit',
        char: world.foreground,
        note: '无命中：Delay(200ms)（条件求值识别 50ms 已计入）',
      }, qSnap, roundStart));
      continue;
    }

    // ---- 命中：主循环快速战斗结束检测（FastCheck）→ 动作级切人 → 切人后快速检测 ----
    const act = hit.action || {};
    const prevKey = world.foreground;
    const prevName = displayNameOfKey(prevKey);
    const targetName = act.character ? String(act.character) : '';
    // 默认时机：切人前检测（CheckAfterSwitchAvatar=false）；开启后改为切人后检测
    const preCheck = settings.checkAfterSwitchAvatar ? null : runFastCheck(t, prevName, targetName, false);
    if (preCheck) { t = preCheck.t; closed.t = t; }
    if (t >= hardEnd) break;
    const switchRes = doActionSwitch(t, act);
    if (switchRes.t !== t) { t = switchRes.t; closed.t = t; }
    let postCheck = null;
    if (settings.checkAfterSwitchAvatar) {
      postCheck = runFastCheck(t, prevName, targetName, true);
      if (postCheck) { t = postCheck.t; closed.t = t; }
    }
    // 动作级切人识别（固定 50ms，所有检测项共用）：在“快速战斗结束检测 / 动作级切人 / 切人后检测”全部完成之后、
    // 执行指令串之前结算；不论该动作是否指定角色、是否真的切人、首条指令是否宏，每次执行动作都固定加一次。
    // v0.19 决策时间覆盖修复：把这 50ms **先**结算，再发 Decision —— 该 50ms 按 Q63 属于决策时间，
    // 必须被「上一动作 CommandEnd → 本动作 CommandStart」之间的 Decision 完整覆盖（否则决策段尾部留 50ms 空白）。
    t += TL_BGI_TIMING.actionSwitchRecogMs;
    world.advanceTo(t);
    closed.t = t;
    // 决策段：动作级切人（doActionSwitch）+ 主循环快速检测 + 动作级切人识别成本都属于决策时间（§5.2.2）。
    const checkInfos = [preCheck, postCheck].filter(Boolean);
    const checkRotate = checkInfos.some((c) => c.rotate);
    const checkNotes = checkInfos.map((c) => c.note).filter(Boolean);
    if (switchRes.switched) {
      rec.emit('Decision', t, attachQSnap({
        tStart: roundStart, tEnd: t, reason: 'switch',
        char: world.foreground,
        // R-N6/Q44：下场 = 切人前前台（prevKey），上场 = 切人后前台（= char）；轴聚合据此双轴显示
        switchFrom: prevKey || '', switchTo: world.foreground || '',
        note: `切换到${act.character || '(当前角色)'}${switchRes.ok ? '' : '（未确认完成）'}`
          + (checkNotes.length ? `；${checkNotes.join('；')}` : ''),
      }, qSnap, roundStart));
    } else if (checkInfos.length) {
      rec.emit('Decision', t, attachQSnap({
        tStart: roundStart, tEnd: t,
        reason: checkRotate ? 'rotate' : 'check',
        char: world.foreground,
        note: checkNotes.join('；'),
      }, qSnap, roundStart));
    } else {
      // v0.22 / 用户 BUG2（C 口径）：所有动作前的普通决策段都要显示（不再按 Q70 默认隐藏）。
      // 没有 switch / check / rotate 时也发一条 plain Decision：tStart = 本轮 roundStart（= 上一动作 CommandEnd）、
      // tEnd = 本动作 CommandStart，覆盖「条件求值识别 50ms + 动作级切人识别 50ms + 抖动」整段决策时间；
      // 不改变任何时间（t 不变），也不重复发（有 switch/check 时不发）。startup / preAction 不新增。
      rec.emit('Decision', t, attachQSnap({
        tStart: roundStart, tEnd: t,
        reason: 'plain',
        char: world.foreground,
      note: '普通决策：条件求值识别 + 动作级切人识别（计入决策时间）',
      }, qSnap, roundStart));
    }
    if (t >= hardEnd) break;
    if (world.firstDeath()) { deathInfo = world.firstDeath(); break; }

    // ---- 执行指令串 + ensureCast 重试 ----
    const cmdStart = t;
    // D1：CommandStart/CommandEnd 必须同时带 char（= 实际执行角色）；旅行者等 display≠key 时用世界 key 才能挂到正确的轴行
    const cmdCharacter = act.character ? String(act.character) : '';
    const cmdChar = cmdCharacter ? (charKeyOfName(cmdCharacter) || cmdCharacter) : (world.foreground || '');
    const cmdCondition = tlEntryConditionText(hit);     // 触发条件原文（tooltip 用）
    const cmdName = (() => {
      const parsed = (typeof parseActionString === 'function') ? parseActionString(act.action || '') : { parts: [] };
      return (parsed.parts[0] && parsed.parts[0].method) ? parsed.parts[0].method.canonical : '';
    })();
    rec.emit('CommandStart', cmdStart, {
      tMs: cmdStart, actionId: act.id || '', index: hit.index, priority: hit.priority,
      name: hit.name, character: cmdCharacter, char: cmdChar, cmdIndex: 0, cmdName,
      commands: act.action || '', condition: cmdCondition, source: hit.source,
    });
    const hasE = (typeof hasESkill === 'function' && typeof parseActionString === 'function')
      ? hasESkill(parseActionString(act.action || '').parts) : false;
    const needEnsureCast = !!(act.ensureCast && hasE);
    let retries = 0;
    let eOk = true;
    let exec;
    for (;;) {
      const idx = rec.events.length;
      // Q64：eCdBefore 必须在指令串执行**之前**取快照——放在执行后会让记录已被本次检测更新，recOk 恒 false。
      // 取指令串执行前的当前前台角色（ensureCast 动作都在动作级切人之后执行）。
      const castKey = world.foreground;
      const before = eCdBefore(castKey);
      exec = executeCommandString(act, t);
      t = exec.t;
      // v0.43-4：BGI AutoFightJsonTask.ExecuteAction 的 finally 每次 InputHub.ReleaseAll()（成功/异常/重试都走）；
      // 在本条指令串推进到 t 之后、条件求值/ensureCast 重试/CommandEnd/下一轮之前释放，时间不额外 advance。preActions 不在此处。
      world.releaseAll(t);
      closed.t = t;
      if (!needEnsureCast) break;
      const did = eCastSince(idx);
      const recOk = eCdChanged(castKey, before);
      eOk = did || recOk;
      if (eOk) break;
      if (retries >= TL_BGI_TIMING.ensureCastMaxRetries) break;   // 最多重试 5 次
      retries++;
      counters.retryCount++;
      // ReleaseAll + 普攻 + Drop + 200ms；再额外 +30ms（§3.4）
      world.releaseAll(t);   // v0.43-4：对应 AutoFightJsonTask.cs:405 重试前显式 ReleaseAll（通过走外层 finally 视为同点）
      world.queueTap('LMB', t);
      world.queueTap('X', t);
      t += TL_BGI_TIMING.ensureCastResetMs + TL_BGI_TIMING.ensureCastExtraMs;
      world.advanceTo(t);
      closed.t = t;
      if (t >= hardEnd) break;
    }
    const result = !needEnsureCast ? 'ok' : (eOk ? (retries > 0 ? 'retry' : 'ok') : 'failed');
    counters.actionCount++;
    recordCompletion(hit);
    rec.emit('CommandEnd', t, {
      tMs: t, actionId: act.id || '', index: hit.index, priority: hit.priority,
      name: hit.name, character: cmdCharacter, char: cmdChar, cmdIndex: 0, retries, result,
    });
    if (result === 'failed') {
      diagOnce(`ensurecast|${act.name || ''}`, 'warn',
        `动作「${act.name || '(未命名)'}」勾选了确保 E 释放成功，但重试 ${retries} 次后仍未检测到 E 释放（E 仍可能在 CD 中）`, t);
    }
    // 动作执行完：刷新“命中 → 伤害数字可见窗口 / 敌人击杀 → 新敌人在画面外”状态，并结算一次持续索敌
    scanCombatEvents();
    targetingTick(t);
    closed.t = t;
    if (t >= hardEnd) break;
  }

  // ---- 4.7 结束与截断 ----
  let endAt;
  if (deathInfo) {
    deathInfo = world.firstDeath() || deathInfo;
    // 死亡后 120 帧（2s）计入模拟总时长；但仍不超过 durationSec 的总时长
    endAt = Math.min(hardCap, Math.max(t, deathInfo.tMs + TL_BGI_TIMING.enemyDeathTruncateMs));
    world.advanceTo(endAt);
    t = Math.max(t, endAt);
    endReason = 'death';
    // v0.27：死亡时刻由诊断的 tMs/frame 显示（秒 + 帧），正文不再重复写秒数
    diag('warn', `角色「${(world._charOf(deathInfo.char) || {}).name || deathInfo.char}」死亡：模拟在其被击败动作 120 帧后截断`, deathInfo.tMs);
  } else {
    endReason = durationMs <= timeoutMs ? 'duration' : 'timeout';
    endAt = hardCap;
    if (t < endAt) { world.advanceTo(endAt); t = endAt; }
    t = Math.max(t, endAt);
    // v0.27：截断时刻由诊断的 tMs/frame 显示（秒 + 帧）
    if (endReason === 'timeout') diag('warn', '模拟超过 Timeout 已截断', timeoutMs);
  }
  const finalT = Math.min(Math.max(endAt, 0), t);
  // 受击硬直在模拟截断时补发 HitstunEnd(sim-end)。必须传 finalT：duration 截断时 world._ms 可能已越过
  // finalT（无命中轮会多走 200ms+），不传 atMs 会让这条 End 被最终事件流的 t<=finalT 过滤掉。
  if (world && typeof world.closeHitstuns === 'function') {
    try { world.closeHitstuns('sim-end', finalT); } catch (err) { /* 引擎旧版本/异常时忽略，轴侧会兜底 */ }
  }
  // 持续索敌/世界BOSS 伤害数字的总结诊断（节流后的单条 WorldNote；次数以 summary 计数为准）
  if (targetingEnabled && settings.scene === 'worldboss' && (wb.approachCount > 0 || wb.rotateCount > 0)) {
    rec.emit('WorldNote', finalT, {
      text: `世界BOSS：持续索敌共触发“接近敌人” ${wb.approachCount} 次、“脱锁转视角” ${wb.rotateCount} 次（`
        + 'v1 不模拟镜头几何/移动距离，后台并行不计入动作/决策时间、不占指令轴）；'
        + '脱锁旋转按镜头 N≈2.56s/圈、7N/8≈2.24s 后恢复看见近似（不模拟镜头角度）',
      level: 'info',
      noTime: true,   // v0.27：全程总结（不是某个时刻发生的事件），不显示时间轴时刻
    });
  }
  rec.emit('SimEnd', finalT, { reason: endReason });
  closed.t = finalT;
  let events = rec.sorted().filter((e) => e.t <= finalT + 0.5);

  // ---- 4.8 摘要（从事件流统计，保证与轴一致） ----
  const summary = tlBuildSummary(events, world, settings, { endReason, finalT, idleMs: counters.idleMs, qNotReadyCount: counters.qNotReadyCount });
  summary.subCommandCount = counters.subCommandCount;
  summary.qRetryRounds = counters.qRetryRounds;
  summary.qUnknownCount = counters.qUnknownCount;
  summary.unknownDetectMs = Math.round(counters.unknownDetectMs);
  // P2 / §4.8：Q 资源门槛诊断计数（只有 world.qReadyDetail 可用时才可能 > 0；不可用时恒 0）
  summary.qBlockedByResourceCount = counters.qBlockedByResourceCount;
  // P2 / §4.1：E CD 检测模型计数（e 点按同步检测 / keyup·keypress 异步检测 / 兜底）
  summary.eOcrCheckCount = counters.eOcrCheckCount;
  summary.eOcrAttemptCount = counters.eOcrAttemptCount;
  summary.eRecordCount = counters.eRecordCount;
  summary.eSyncCheckCount = counters.eSyncCheckCount;
  summary.eAsyncCheckCount = counters.eAsyncCheckCount;
  summary.eFallbackCount = counters.eFallbackCount;
  summary.eFallbackSetFullCount = counters.eFallbackSetFullCount;
  summary.eFallbackMinRemainingCount = counters.eFallbackMinRemainingCount;
  summary.eFallbackMissCount = counters.eFallbackMissCount;
  // P1/P2 / §4：BGI 特化动作计数（AvatarSpecialActions.cs；字段是追加，旧消费方忽略即可）
  summary.specialHoldCount = counters.specialHoldCount;
  summary.specialChargeCount = counters.specialChargeCount;
  summary.specialChargeTickCount = counters.specialChargeTickCount;
  summary.sandroneEarlyExitCount = counters.sandroneEarlyExitCount;
  // v0.31：那维短重击分档计数（追加字段；旧消费方忽略即可）
  summary.specialChargeShortCount = counters.specialChargeShortCount;
  summary.specialChargeFullCount = counters.specialChargeFullCount;
  summary.specialChargeTapCount = counters.specialChargeTapCount;

  // v0.43：阻断期静默调用计数只挂内部 tlStats（只读引用，供诊断/测试探针）；不写入 summary / 轴 / 用户可见检测数。
  world.tlStats.blockedCheckCount = counters.blockedCheckCount;
  world.tlStats.blockedCheckLastMs = counters.blockedCheckLastMs;

  // v0.44：全局原始输入 FIFO 只读统计；仅当容量拒绝时追加聚合 warn（无拒绝不新增输出；不伪造输入/动作事件）。
  // 用户给定的简化模型：所有原始 Down/Up 全局 25ms 串行；非松开到达时 pending>=3 整条拒，松开 pending>=5 才拒。
  const keyGate = world.keyGateStats();
  if (keyGate.dropped > 0) {
    const fmtGateMs = (v) => { const n = Number(v); return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '?'; };
    const keyRows = Object.keys(keyGate.byKey)
      .map((k) => [k, keyGate.byKey[k]])
      .filter((row) => row[1] && row[1].dropped > 0)
      .sort((a, b) => (b[1].dropped - a[1].dropped) || (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)));
    const keyText = keyRows.slice(0, 6).map(([k, v]) => `${k}×${v.dropped}`).join('、')
      + (keyRows.length > 6 ? ` 等 ${keyRows.length} 键` : '');
    const earliest = keyGate.drops.slice().sort((a, b) => a.issueMs - b.issueMs).slice(0, 3)
      .map((d) => `${d.key} ${d.kind} @${fmtGateMs(d.issueMs)}ms（到达时排队 ${d.pendingBefore} 个，门限 ${d.limit}）`).join('；');
    diag('warn', `按键宏简化（用户给定的全局 25ms 原始输入队列）：排队已达门限、整条拒绝新指令 ${keyGate.dropped} 次（${keyText}）`
      + (earliest ? `；最早：${earliest}` : '')
      + (keyGate.dropped > keyGate.drops.length ? `；仅保留前 ${keyGate.drops.length} 条丢弃明细` : ''));
  }

  // 空的诊断兜底：至少要有一条 info，方便 UI 展示“无异常”
  if (!diagnostics.length) diag('info', '模拟完成：未发现异常');

  return {
    ok: true,
    events,
    chars: roster.publicChars,
    durationMs: Math.max(0, Math.round(finalT)),
    summary,
    diagnostics,
    seed,
  // v0.44：输入队列统计（只读拷贝）：{ enabled, issued, dropped, rawEvents/admissions（有界诊断）, byKey, drops（上限64条）}。轴/摘要不变。
    keyGate,
    // v0.26 / P2：引擎诊断计数（只读引用；供测试核对 q-ready 快照缓存命中/无 miss 等，不影响 events/summary）。
    tlStats: world.tlStats,
  };
}

/* ---------------- 事件流派生统计（引擎 summary 与轴聚合共用，保证键名与口径一致） ---------------- */

/**
 * 脱锁旋转近似计划（Q67 / R-E12；纯函数，供调度器与测试共用）。
 * 基准：旋转寻敌 2s/圈（1920 屏宽步进 320px/50ms，AutoFightSeek.cs:377-390）→ 步进 X px/intervalMs 时
 * N = 2s × (320/X) × (intervalMs/50ms)；时长 7N/8：起旋时已过对准中心 N/8，再经 3N/4 偏离后到达下一次对准。
 * 缺省（持续索敌：250px/50ms）→ N=2.56s、7N/8=2240ms（与原实现一致）；桑多涅特化重击用 1000px/50ms
 * （AvatarSpecialActions.cs:413 MoveMouseBy(1000*dpi,0)）→ N≈0.64s、7N/8≈560ms。
 * 不读 settings.zoom；只描述“这段时长里看不见目标”，不模拟镜头角度。
 * @param {number} startMs 起旋的观测时刻（毫秒）
 * @param {{stepPx?:number, intervalMs?:number}} [opts] 旋转步进像素 / 拍间隔（缺省 = 持续索敌 250px/50ms）
 * @returns {{startMs:number, durationMs:number, resumeAtMs:number, nSeconds:number}}
 */
function tlWbSpinPlan(startMs, opts) {
  const o = opts || {};
  const start = Math.round(Number(startMs) || 0);
  const stepPx = (Number(o.stepPx) > 0) ? Number(o.stepPx) : TL_BGI_TIMING.targetingSpinTargetStepPx;
  const intervalMs = (Number(o.intervalMs) > 0) ? Number(o.intervalMs) : TL_BGI_TIMING.targetingIntervalMs;
  // 基准 2s/圈（320px 步进、50ms 拍）；步进越大/拍越慢 → 圈时越短/越长
  const nSeconds = TL_BGI_TIMING.targetingSpinBaseSec
    * (TL_BGI_TIMING.targetingSpinSeekStepPx / stepPx)
    * (intervalMs / TL_BGI_TIMING.targetingIntervalMs);
  const durationMs = Math.round(nSeconds * 1000 * 7 / 8);
  return { startMs: start, durationMs, resumeAtMs: start + durationMs, nSeconds };
}

/* ---------------- BGI 特化动作（AvatarSpecialActions.cs，0.67.0）的纯函数分派/节拍 ----------------
 * 依据：AvatarSpecialAction.SpecializedRules（:127-134）+ ExecuteSpecializedAction（:147-164）
 *       + ExecuteUseSkillSpecialized（:169-202）+ ExecuteChargeSpecialized（:207-440）。
 * 这些函数只算“BGI 侧按键节拍 / 提前结束条件”，不碰动作轴帧表；调度器 execE / execOne('charge') 消费它们。
 */

/** (动作, 角色) 特化分派表（AvatarSpecialActions.cs:127-134）：
 *  - UseSkill + hold=true → 纳西妲 / 坎蒂丝（由 TL_BGI_TIMING.eSpecialHoldMs 表达）；
 *  - Charge + 任意参数 → 那维莱特 / 恰斯卡 / 桑多涅。
 *  @returns {'neuvillette'|'chasca'|'sandrone'|null} 命中返回特化类型，未命中返回 null（走通用逻辑） */
function tlBgiSpecialChargeKind(charName) {
  const n = String(charName || '');
  if (n === '那维莱特') return 'neuvillette';
  if (n === '恰斯卡') return 'chasca';
  if (n === '桑多涅') return 'sandrone';
  return null;
}

/** 恰斯卡特化重击的分段速率（AvatarSpecialActions.cs:256-288）。
 *  源码：`int tick = -4;` 每拍按 tick 选速率，MoveMouseBy((int)(rateX*50*dpi),(int)(rateY*50*dpi))，
 *  `tick = (tick+1) % 100; Sleep(25); ms -= 25`。dpi 不建模（按 1 计，鼠标位移对世界时钟无影响）。
 *  @param {number} tick 当前拍（从 -4 开始）
 *  @returns {{rateX:number, rateY:number}} */
function tlBgiChascaChargeRate(tick) {
  const constLow = 0.7, constHigh = 50;
  if (tick < 3) return { rateX: constHigh, rateY: constHigh * 0.23 };
  if (tick < 40) return { rateX: constLow * 0.7, rateY: 0 };
  if (tick < 43) return { rateX: constHigh, rateY: constHigh * 0.4 };
  if (tick < 70) return { rateX: constLow * 0.9, rateY: 0 };
  if (tick < 73) return { rateX: constHigh, rateY: constHigh };
  return { rateX: constLow, rateY: 0 };
}

/**
 * 那维莱特 / 恰斯卡特化重击的按键节拍（纯函数；AvatarSpecialActions.cs:212-302）。
 * 源码循环是 `while (ms >= 0)`：每拍先 MoveMouseBy、再 `ms -= tickMs`、再 `Sleep(tickMs)`，
 * 因此 **ms=1000 时那维莱特 = 21 拍 = 1050ms、恰斯卡 = 41 拍 = 1025ms**（比参数多跑最后一拍）；
 * 这是源码事实，不是四舍五入误差（见历史设计文档 §2.6「charge 特化」）。
 * @param {string} charName 角色显示名
 * @param {number} ms charge 参数（Avatar.Charge 已把 0 归一化成 1000）
 * @returns {{kind:string, tickMs:number, ticks:Array<{waitMs:number,dx:number,dy:number}>, blockMs:number}|null}
 *          null = 该角色没有“固定拍长”的特化（桑多涅是事件驱动的变长循环，见 tlBgiSandroneChargeLoop） */
function tlBgiSpecialChargeTicks(charName, ms) {
  const kind = tlBgiSpecialChargeKind(charName);
  const total = Math.max(0, Math.round(Number(ms) || 0));
  if (kind === 'neuvillette') {
    const tickMs = TL_BGI_TIMING.specialChargeTickMs;                 // 50
    const ticks = [];
    for (let left = total; left >= 0; left -= tickMs) {
      ticks.push({ waitMs: tickMs, dx: 1000, dy: 0 });                // MoveMouseBy(1000*dpi, 0)
    }
    const blockMs = ticks.reduce((a, x) => a + x.waitMs, 0);
    return { kind, tickMs, ticks, blockMs };
  }
  if (kind === 'chasca') {
    const tickMs = TL_BGI_TIMING.chascaChargeTickMs;                  // 25
    const ticks = [];
    let tick = TL_BGI_TIMING.chascaChargeTickStart;                   // -4（源码 `int tick = -4;`）
    for (let left = total; left >= 0; left -= tickMs) {
      const r = tlBgiChascaChargeRate(tick);
      ticks.push({ waitMs: tickMs, dx: Math.trunc(r.rateX * 50), dy: Math.trunc(r.rateY * 50) });
      tick = (tick + 1) % 100;                                        // 与 C# % 负数语义一致（-4→-3→…→0）
    }
    const blockMs = ticks.reduce((a, x) => a + x.waitMs, 0);
    return { kind, tickMs, ticks, blockMs };
  }
  return null;
}

/**
 * 桑多涅特化重击的决策循环（纯函数；AvatarSpecialActions.cs:304-436；v0.27 修订）。
 * 源码：KeyDown(LMB) → `while (!cancel && elapsed < ms)`：
 *   1) 截图/识别（v1 不折算识别成本，每拍固定 intervalMs；截图帧 = 世界时钟当前时刻）；
 *   2) `elapsed >= 3s` 起每拍判红温（截图帧 Power Overdrive）：连续 3 次命中 → 提前退出（否则计数清零）；
 *   3) 血条/伤害数字追踪：看到目标刷新 lastSeen；没看到且 `elapsed - (lastSeen ?? 0) >= 1.5s`
 *      **且无传奇血条** → 提前退出（:404-409）；脱锁等待 LockLostWaitTime（默认 0.5s，settings.lockLostWaitMs）
 *      后每拍转视角（:411-414，onRotate 回调）；
 *   4) `Sleep(TargetingDetectionInterval)`。
 * 真实世界时钟推进由调用方的 `beforeSample(elapsedMs)` 完成（集成时在其中 advanceTo + 扫描命中/击杀 + 镜头旋转恢复），
 * 因此本函数可以在 Node 测试里用可注入的 isOverheated/targetSeen/isLegendaryBar 单独验证早退/旋转条件。
 * @param {number} ms 计划时长（Avatar.Charge 归一化后的 ms，默认 1000）
 * @param {object} opts {intervalMs, overheatAfterMs, overheatHits, lockLostMs, lockLostWaitMs,
 *                      beforeSample?, isOverheated?, targetSeen?, isLegendaryBar?, onRotate?}
 * @returns {{tickMs:number, ticks:number, blockMs:number, exit:null|'overheat'|'target-lost',
 *            exitAtMs:number|null, overheatCount:number, lastSeenMs:number|null,
 *            rotateCalls:number, seenFrames:number, legendaryBar:boolean}}
 */
function tlBgiSandroneChargeLoop(ms, opts) {
  const o = opts || {};
  const totalMs = Math.max(0, Math.round(Number(ms) || 0));
  const intervalMs = Math.max(1, Math.round(Number(o.intervalMs) || TL_BGI_TIMING.targetingIntervalMs));
  const overheatAfterMs = (o.overheatAfterMs !== undefined && isFinite(Number(o.overheatAfterMs)))
    ? Number(o.overheatAfterMs) : TL_BGI_TIMING.sandroneOverheatAfterMs;
  const overheatHits = Math.max(1, Math.round(Number(o.overheatHits) || TL_BGI_TIMING.sandroneOverheatHits));
  const lockLostMs = (o.lockLostMs !== undefined && isFinite(Number(o.lockLostMs)))
    ? Number(o.lockLostMs) : TL_BGI_TIMING.sandroneLockLostMs;
  const lockLostWaitMs = (o.lockLostWaitMs !== undefined && isFinite(Number(o.lockLostWaitMs)))
    ? Math.max(0, Number(o.lockLostWaitMs)) : TL_BGI_TIMING.lockLostWaitMs;
  const isOverheated = (typeof o.isOverheated === 'function') ? o.isOverheated : () => false;
  const targetSeen = (typeof o.targetSeen === 'function') ? o.targetSeen : () => true;
  const isLegendaryBar = (typeof o.isLegendaryBar === 'function') ? o.isLegendaryBar : () => false;
  const onRotate = (typeof o.onRotate === 'function') ? o.onRotate : null;
  const beforeSample = (typeof o.beforeSample === 'function') ? o.beforeSample : null;
  let elapsed = 0;
  let ticks = 0;
  let overheatCount = 0;
  let lastSeenMs = null;
  let exit = null;
  let rotateCalls = 0;
  let seenFrames = 0;
  let legendaryBar = false;
  while (elapsed < totalMs) {
    if (beforeSample) beforeSample(elapsed);                          // 集成：把世界时钟推进到 start+elapsed、扫描命中/击杀、更新镜头
    ticks++;
    if (elapsed >= overheatAfterMs) {                                 // :332-350 距开始 >=3s 才检测红温
      if (isOverheated(elapsed)) {
        overheatCount++;
        if (overheatCount >= overheatHits) { exit = 'overheat'; break; }
      } else {
        overheatCount = 0;
      }
    }
    if (targetSeen(elapsed)) {                                        // 血条 / 伤害数字（:355-399）
      lastSeenMs = elapsed;
      seenFrames++;
    } else {
      legendaryBar = !!isLegendaryBar(elapsed);                       // 传奇血条：抑制 1.5s 早退（:360/:404）
      const since = elapsed - (lastSeenMs === null ? 0 : lastSeenMs); // lastSeen ?? start（:404）
      if (!legendaryBar && since >= lockLostMs) {
        exit = 'target-lost';                                         // :404-409 目标丢失 ≥1.5s
        break;
      }
      // :411-414 转视角：`!lastSeenTargetTime || now-lastSeen >= LockLostWaitTime` → 从未看到时**立即**转
      // （旧近似误把“从未看到”也等 0.5s；世界BOSS 开局无伤害数字的第 1 拍就会转）。
      const unseenMs = (lastSeenMs === null) ? null : (elapsed - lastSeenMs);
      if (unseenMs === null || unseenMs >= lockLostWaitMs) {
        rotateCalls++;
        if (onRotate) onRotate(elapsed, lastSeenMs);
      }
    }
    elapsed += intervalMs;                                            // :421 runtime.Sleep(frameIntervalMs)
  }
  return {
    tickMs: intervalMs, ticks, blockMs: elapsed,
    exit, exitAtMs: exit === null ? null : elapsed, overheatCount, lastSeenMs,
    rotateCalls, seenFrames, legendaryBar,
  };
}

/** 事件时间（毫秒；兼容只写了 tMs 的 payload） */
function tlSchedEventTime(e) {
  const t = Number(e && e.t);
  if (Number.isFinite(t)) return t;
  const t2 = Number(e && e.tMs);
  return Number.isFinite(t2) ? t2 : 0;
}

/** 帧 → 毫秒（四舍五入；非法值按 0） */
function tlSchedFramesToMs(f) {
  const n = Number(f);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000 / 60) : 0;
}

/** 合并区间（[start,end)）；输入无需有序，返回按 start 升序；非正长度区间丢弃 */
function tlMergeIntervals(list) {
  const arr = (list || [])
    .filter(iv => Array.isArray(iv) && Number.isFinite(iv[0]) && Number.isFinite(iv[1]) && iv[1] > iv[0])
    .map(iv => [iv[0], iv[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const iv of arr) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else out.push(iv);
  }
  return out;
}

/**
 * 护盾“时间覆盖率”（契约 §6.1 / 历史设计文档 §5.8.2 / D3）：
 * 前台角色处于任意在队护盾保护下的毫秒数 / durationMs。
 * 护盾由施加者持有、但保护当前前台角色（切人后仍然生效），因此需要“护盾区间 × 前台时间线”。
 * @param {Array} events 事件流（契约 §4；StatusAdd/StatusRemove 的 kind=shield + SwitchStart/End）
 * @param {{durationMs:number, chars?:Array, initialFront?:string}} opts
 * @returns {{ms:number, pct:number|null}} pct 保留 1 位小数；durationMs<=0（没有模拟）时为 null
 */
function tlShieldCoverageFromEvents(events, opts) {
  const o = opts || {};
  const durationMs = Math.max(0, Math.round(Number(o.durationMs) || 0));
  const chars = Array.isArray(o.chars) ? o.chars : [];
  const statuses = (typeof TL_STATUSES !== 'undefined' && TL_STATUSES) ? TL_STATUSES : {};
  const evs = Array.isArray(events) ? events : [];
  if (!(durationMs > 0) || !evs.length) return { ms: 0, pct: null };

  // 1) 护盾区间：StatusAdd/StatusRemove 按 (char,key) 配对；infinite → 到模拟结束；无 Remove → durationFrames 兜底
  const open = new Map();   // `${char}\u0001${key}` -> [{start, ev}]
  const shields = [];
  const closeShield = (st, endMs) => {
    if (!st) return;
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    if (end > durationMs) end = durationMs;
    if (end > st.start) shields.push([st.start, end]);
  };
  for (const e of evs) {
    const ch = String((e && e.char) || '');
    if (!ch) continue;
    if (e.type === 'StatusAdd') {
      const key = String(e.key || '');
      const meta = statuses[key] || {};
      const kind = String(e.kind || meta.kind || '');
      if (kind !== 'shield') continue;
      const k = ch + '\u0001' + key;
      if (!open.has(k)) open.set(k, []);
      open.get(k).push({ start: tlSchedEventTime(e), ev: e });
    } else if (e.type === 'StatusRemove') {
      const k = ch + '\u0001' + String(e.key || '');
      const list = open.get(k);
      if (!list || !list.length) continue;
      const st = list.shift();
      if (!list.length) open.delete(k);
      closeShield(st, tlSchedEventTime(e));
    }
  }
  for (const list of open.values()) {
    for (const st of list) {
      if (st.ev.infinite) closeShield(st, durationMs);
      else closeShield(st, st.start + tlSchedFramesToMs(st.ev.durationFrames));
    }
  }
  const shieldMerged = tlMergeIntervals(shields);

  // 2) 前台时间线：初始前台 = 参数 → 首个 SwitchStart.from → 首个 ActionStart 角色 → 1 号位
  let initial = String(o.initialFront || '');
  const switchEnds = [];
  for (const e of evs) {
    if (e.type === 'SwitchStart') {
      if (!initial && e.from) initial = String(e.from);
    } else if (e.type === 'SwitchEnd') {
      switchEnds.push(e);
    }
  }
  if (!initial) {
    const a = evs.find(e => e.type === 'ActionStart' && String(e.char || '') !== '');
    if (a) initial = String(a.char);
  }
  if (!initial && chars.length) initial = String(chars[0].key || chars[0].name || '');
  const front = [];
  let cur = initial, prev = 0;
  for (const e of switchEnds) {
    const t = Math.min(durationMs, Math.max(prev, tlSchedEventTime(e)));
    if (cur && t > prev) front.push([prev, t]);
    cur = String(e.to || '');
    prev = t;
  }
  if (cur && durationMs > prev) front.push([prev, durationMs]);

  // 3) 前台 × 护盾 交集
  let ms = 0;
  for (const [fs, fe] of front) {
    for (const [ss, se] of shieldMerged) {
      const a = Math.max(fs, ss);
      const b = Math.min(fe, se);
      if (b > a) ms += b - a;
    }
  }
  return { ms: Math.round(ms), pct: Math.round(ms / durationMs * 1000) / 10 };
}

/**
 * 受击硬直统计（R-H9 / Q37 / 契约 §4 的 HitstunStart/HitstunEnd）。
 * 连续受击：新 HitstunStart 出现时把上一段在本次受击瞬间收尾（引擎也会同帧补 HitstunEnd，二者等价）。
 * @returns {{count:number, ms:number}} count = HitstunStart 条数；ms = 合并后的总硬直时长
 */
function tlHitstunStatsFromEvents(events, durationMs) {
  const cut = Math.max(0, Math.round(Number(durationMs) || 0));
  const open = new Map();   // char -> {start, frames}
  const closed = [];
  const closeAt = (st, endMs) => {
    if (!st) return;
    let end = Number(endMs);
    if (!Number.isFinite(end) || end < st.start) end = st.start;
    if (cut > 0 && end > cut) end = cut;
    if (end > st.start) closed.push([st.start, end]);
  };
  let count = 0;
  for (const e of events || []) {
    if (!e) continue;
    const ch = String(e.char || '');
    const t = tlSchedEventTime(e);
    if (e.type === 'HitstunStart') {
      count++;
      const prev = open.get(ch);
      if (prev) closeAt(prev, t);       // 连续受击重置：上一段到本次受击瞬间结束
      open.set(ch, { start: t, frames: Number(e.durationFrames) || 0 });
    } else if (e.type === 'HitstunEnd') {
      const st = open.get(ch);
      if (!st) continue;
      open.delete(ch);
      closeAt(st, t);
    }
  }
  for (const st of open.values()) {
    const end = st.frames > 0 ? st.start + tlSchedFramesToMs(st.frames) : (cut > 0 ? cut : st.start);
    closeAt(st, end);
  }
  let ms = 0;
  for (const [a, b] of tlMergeIntervals(closed)) ms += b - a;
  return { count, ms: Math.round(ms) };
}

function tlEmptySummary() {
  return {
    actionCount: 0, commandCount: 0, eCount: 0, qCount: 0, hitCount: 0,
    switchCount: 0, switchCancelCount: 0, switchUnstuckCount: 0, checkCount: 0, retryCount: 0, idleMs: 0,
    enemyAttackCount: 0, enemyKillCount: 0, interruptedCount: 0, lightHitCount: 0, heavyHitCount: 0,
    hitstunCount: 0, hitstunMs: 0, shieldCoverMs: 0, shieldCoverPct: null,
    death: null, eCdResetCount: 0,
    qNotReadyCount: 0, durationMs: 0,
    // P2 / §4：Q 资源门槛诊断计数 + E CD 检测模型计数（没有模拟/不适用时 0）
    qBlockedByResourceCount: 0,
    eOcrCheckCount: 0, eOcrAttemptCount: 0, eRecordCount: 0,
    eSyncCheckCount: 0, eAsyncCheckCount: 0,
    eFallbackCount: 0, eFallbackSetFullCount: 0, eFallbackMinRemainingCount: 0, eFallbackMissCount: 0,
    // P1/P2 / §4：BGI 特化动作计数（AvatarSpecialActions.cs；只给摘要/诊断用，不影响既有字段与时间线）
    specialHoldCount: 0, specialChargeCount: 0, specialChargeTickCount: 0, sandroneEarlyExitCount: 0,
    // v0.31：那维专精 charge(ms) 实按帧数分档计数（仅 neuvillette；<15f 归 tap→N1；恰斯卡/桑多涅不计）
    specialChargeShortCount: 0, specialChargeFullCount: 0, specialChargeTapCount: 0,
    // 战斗结束检测 / 旋转寻敌 / 世界BOSS 伤害数字（§5.3；引擎侧与轴侧同口径，从事件流统计）
    fastCheckCount: 0, checkCostMs: 0, checkRotateCount: 0, checkSkipCount: 0, checkPaimonCount: 0,
    worldBossApproachCount: 0, worldBossRotateCount: 0,
    // v0.23 / Q93 / Q94 / Q92：hitlag / 攻击落空 / 元素反应计数（从事件流统计；无相关事件时保持 0，UI 只在 >0 时显示）
    hitlagCount: 0, hitlagFrames: 0, missCount: 0,
    reactionCount: 0, reactionsByType: {},
    // v0.27 / P3：治疗 / 扣血 / 生命之契统计（从 HpChange / BondOfLife 事件流统计；百分比均为「% 最大生命」合计）。
    // healPct = 实际回复量合计（已扣 overheal）；drainPct = 实际扣血合计；bol*Pct = 生命之契增减合计（正数）。
    healCount: 0, healPct: 0, drainCount: 0, drainPct: 0,
    bolGainCount: 0, bolGainPct: 0, bolConsumeCount: 0, bolConsumePct: 0,
    // v0.24 / Q98（§5.8.1 / R-E13）：冻结 / 超载对敌人攻击的后移（与轴摘要同键同值，都从事件流统计）
    //   enemyAttackDelayCount     = 被后移的 EnemyAttack 次数（EnemyAttack.delayFrames > 0）
    //   enemyAttackFrozenFrames   = 冻结后移累计帧（EnemyAttack.delayFrozenFrames 之和）
    //   enemyAttackOverloadFrames = 超载后移累计帧（EnemyAttack.delayOverloadFrames 之和）
    //   enemyFreezeCount          = 冻结反应发生次数（Reaction.reactionType === 'freeze'）
    //   enemyOverloadDelayCount   = 超载反应发生次数（Reaction.reactionType === 'overload'）
    enemyAttackDelayCount: 0, enemyAttackFrozenFrames: 0, enemyAttackOverloadFrames: 0,
    enemyFreezeCount: 0, enemyOverloadDelayCount: 0,
  };
}

function tlBuildSummary(events, world, settings, ctx) {
  const s = tlEmptySummary();
  let eCount = 0, qCount = 0, commandCount = 0, checkCount = 0, retryCount = 0;
  let atk = 0, light = 0, heavy = 0, interrupted = 0, hitCount = 0, switchCount = 0, switchCancelCount = 0, switchUnstuckCount = 0, eCdResetByNote = 0, eCdResetByEvent = 0;
  let enemyKillCount = 0;
  let fastCheckCount = 0, checkCostMs = 0, checkRotateCount = 0, checkSkipCount = 0, checkPaimonCount = 0;
  let wbApproach = 0, wbRotate = 0;
  let hitlagCount = 0, hitlagFrames = 0, missCount = 0, reactionCount = 0;
  // v0.27 / P3：治疗 / 扣血 / 生命之契（% 最大生命；与轴摘要同键同值）
  let healCount = 0, healPct = 0, drainCount = 0, drainPct = 0;
  let bolGainCount = 0, bolGainPct = 0, bolConsumeCount = 0, bolConsumePct = 0;
  // v0.24 / Q98：冻结 / 超载后移统计（从 EnemyAttack / Reaction 事件流统计，与轴摘要同口径）
  let enemyAttackDelayCount = 0, enemyAttackFrozenFrames = 0, enemyAttackOverloadFrames = 0;
  let enemyFreezeCount = 0, enemyOverloadDelayCount = 0;
  const reactionsByType = {};
  let death = null;
  for (const e of events) {
    switch (e.type) {
      case 'ActionStart': {
        s.actionCount++;
        if (e.action === 'skill') eCount++;
        if (e.action === 'burst') qCount++;
        break;
      }
      case 'ActionEnd': if (String(e.reason) === 'interrupt') interrupted++; break;
      case 'CommandStart': commandCount++; break;
      case 'CommandEnd': retryCount += Number(e.retries) || 0; break;
      case 'Hit': hitCount++; if (e.miss) missCount++; break;
      // v0.23 / Q93：hitlag 事件计数与累计冻结帧（动作剩余时长已被引擎后移，这里只做展示统计）
      case 'Hitlag': hitlagCount++; hitlagFrames += Math.max(0, Math.round(Number(e.frames) || 0)); break;
      // v0.23 / Q92：元素反应事件计数（按 16 种反应 key 分组；同一次反应只发一条 Reaction 事件）
      case 'Reaction': {
        reactionCount++;
        const rk = String(e.reactionType || e.key || e.reaction || '');
        if (rk) reactionsByType[rk] = (reactionsByType[rk] || 0) + 1;
        // v0.24 / Q98：冻结 / 超载反应次数（只有这两种反应会改变下一次敌人攻击时间）
        if (rk === 'freeze') enemyFreezeCount++;
        else if (rk === 'overload') enemyOverloadDelayCount++;
        break;
      }
      case 'SwitchEnd': switchCount++; break;
      case 'SwitchCancel': switchCancelCount++; break;
      case 'SwitchUnstuck': switchUnstuckCount++; break;
      case 'BattleEndCheck': {
        if (e.reason !== 'domain') checkCount++;
        if (e.reason === 'fast') fastCheckCount++;
        checkCostMs += Number(e.costMs) || 0;
        if (e.rotate) checkRotateCount++;
        if (e.skipped) checkSkipCount++;
        if (e.paimon) checkPaimonCount++;
        break;
      }
      case 'WorldBossTarget': {
        if (String(e.kind) === 'approach') wbApproach++;
        else if (String(e.kind) === 'rotate') wbRotate++;
        break;
      }
      case 'EnemyAttack': {
        atk++;
        // v0.24 / Q98：被冻结 / 超载后移的累计量（未后移的事件 delayFrames = 0）
        if ((Number(e.delayFrames) | 0) > 0) {
          enemyAttackDelayCount++;
          enemyAttackFrozenFrames += Math.max(0, Number(e.delayFrozenFrames) | 0);
          enemyAttackOverloadFrames += Math.max(0, Number(e.delayOverloadFrames) | 0);
        }
        if (e.result === 'hit') {
          // v1.2 引擎给 heavy；旧引擎/缺失时按 intervalMs > 5s 判定（§5.8.3）
          const isHeavy = (typeof e.heavy === 'boolean') ? e.heavy : (Number(e.intervalMs) > 5000);
          if (isHeavy) heavy++; else light++;
        }
        break;
      }
      case 'EnemyKill': enemyKillCount++; break;
      // v0.27 / P3：HP 变化事件摘要（HpChange.kind = heal | drain；amountPct 为「最大生命」比例，摘要换算成百分点）
      case 'HpChange': {
        const pctPts = Math.max(0, Number(e.amountPct) || 0) * 100;
        if (String(e.kind) === 'drain') { drainCount++; drainPct += pctPts; }
        else { healCount++; healPct += pctPts; }
        break;
      }
      case 'BondOfLife': {
        const pts = Math.abs(Number(e.deltaPct) || 0) * 100;
        if (String(e.kind) === 'consume') { bolConsumeCount++; bolConsumePct += pts; }
        else { bolGainCount++; bolGainPct += pts; }
        break;
      }
      case 'Death': if (!death) death = { char: String(e.char || ''), tMs: tlSchedEventTime(e) }; break;
      case 'CooldownReset': eCdResetByEvent++; break;
      case 'WorldNote': {
        const text = String(e.text || '');
        if (text.includes('E') && text.includes('重置')) eCdResetByNote++;
        break;
      }
      default: break;
    }
  }
  const durationMs = Math.round(ctx.finalT || 0);
  const startSlot = Math.max(0, (Number(settings && settings.startSlot) || 1) - 1);
  const worldChars = (world && Array.isArray(world.chars)) ? world.chars : [];
  const initialFront = worldChars.length ? String((worldChars[Math.min(startSlot, worldChars.length - 1)] || {}).key || '') : '';
  const cover = tlShieldCoverageFromEvents(events, { durationMs, chars: worldChars, initialFront });
  const hs = tlHitstunStatsFromEvents(events, durationMs);

  s.eCount = eCount;
  s.qCount = qCount;
  s.commandCount = commandCount;
  s.checkCount = checkCount;
  s.retryCount = retryCount;
  s.hitCount = hitCount;
  s.switchCount = switchCount;
  s.switchCancelCount = switchCancelCount;
  s.switchUnstuckCount = switchUnstuckCount;
  s.enemyAttackCount = atk;
  s.enemyKillCount = enemyKillCount;
  s.lightHitCount = light;
  s.heavyHitCount = heavy;
  s.hitstunCount = hs.count;
  s.hitstunMs = hs.ms;
  s.shieldCoverMs = cover.ms;
  s.shieldCoverPct = cover.pct;
  s.interruptedCount = interrupted;
  s.death = death;
  s.fastCheckCount = fastCheckCount;
  s.checkCostMs = Math.round(checkCostMs);
  s.checkRotateCount = checkRotateCount;
  s.checkSkipCount = checkSkipCount;
  s.checkPaimonCount = checkPaimonCount;
  s.worldBossApproachCount = wbApproach;
  s.worldBossRotateCount = wbRotate;
  // v0.23 / Q92–Q94：hitlag 冻结帧 / 攻击落空 / 元素反应（无事件时保持 0）
  s.hitlagCount = hitlagCount;
  s.hitlagFrames = hitlagFrames;
  s.missCount = missCount;
  s.reactionCount = reactionCount;
  s.reactionsByType = reactionsByType;
  // v0.27 / P3：治疗 / 扣血 / 生命之契合计（% 最大生命，保留 2 位小数；无事件时保持 0）
  s.healCount = healCount;
  s.healPct = Math.round(healPct * 100) / 100;
  s.drainCount = drainCount;
  s.drainPct = Math.round(drainPct * 100) / 100;
  s.bolGainCount = bolGainCount;
  s.bolGainPct = Math.round(bolGainPct * 100) / 100;
  s.bolConsumeCount = bolConsumeCount;
  s.bolConsumePct = Math.round(bolConsumePct * 100) / 100;
  // v0.24 / Q98：冻结 / 超载后移（与轴摘要同键同值）
  s.enemyAttackDelayCount = enemyAttackDelayCount;
  s.enemyAttackFrozenFrames = enemyAttackFrozenFrames;
  s.enemyAttackOverloadFrames = enemyAttackOverloadFrames;
  s.enemyFreezeCount = enemyFreezeCount;
  s.enemyOverloadDelayCount = enemyOverloadDelayCount;
  const worldReset = (world && typeof world.eCdResetCount === 'number') ? world.eCdResetCount : 0;
  s.eCdResetCount = Math.max(worldReset, eCdResetByNote, eCdResetByEvent);
  s.idleMs = Math.round(ctx.idleMs || 0);
  s.qNotReadyCount = Math.max(0, Math.round(Number(ctx.qNotReadyCount) || 0));
  s.durationMs = durationMs;
  s.endReason = ctx.endReason || 'duration';
  return s;
}
