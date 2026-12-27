/* 临时测试数据（自造 fixture）：模拟 data_timeline.js 的全局结构，供 tools/test_timeline_engine.mjs
 * 用 vm.runInContext 加载。不要把这个文件当成正式数据产物（正式数据是 src/js/data_timeline.js）。
 *
 * 只包含引擎自测需要的 6 个角色 + 少量动作变体（含取消帧 / 长短按 / 效果 / 冷却 / 能量 / 粒子 / 命座差分 /
 * T10 空壳变体与兄弟带 CD 变体）。
 */

const TL_META = {
  version: 'fixture', generatedAt: '2026-11-30T00:00:00+08:00',
  sources: { gcsim: '(fixture)', genshinDb: '(fixture)' },
  stats: { chars: 9, actions: 44, statuses: 2, withTimeline: 9, noTimeline: 1 },
};

/* 14 个取消帧的完整顺序：
 * 0 to_skill, 1 to_burst, 2 to_attack, 3 to_charge, 4 to_high_plunge, 5 to_low_plunge,
 * 6 to_aim, 7 to_dash, 8 to_jump, 9 to_swap, 10 to_walk, 11 to_wait, 12 to_delay, 13 to_special_skill */
const TL_ACTIONS = [
  // 0 测试甲 N1：al=34，to_attack=30（用 30 便于测取消窗口边界）
  { c: '测试甲', a: 'attack', p: '', st: 'normal', ni: 1, al: 34, cq: 15,
    f: [12, 15, 30, 30, 34, 34, 12, 8, 34, 15, 34, 34, 34, 34],
    hm: [[15, 15, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 1 测试甲 N2
  { c: '测试甲', a: 'attack', p: '', st: 'normal', ni: 2, al: 40, cq: 20,
    f: [12, 15, 38, 38, 40, 40, 12, 8, 40, 15, 40, 40, 40, 40],
    hm: [[15, 15, 1, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 2 测试甲 E（点按）：带 buff 效果 + E 冷却（1200 帧 = 20s）+ 2 颗火微粒
  { c: '测试甲', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
    f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 2, 0]],
    ef: [[0, 10, 600, 0, 0]], cd: [[0, 0, 1200]], en: [], pa: [[2, 2, 10]], air: 0, sc: [] },
  // 3 测试甲 Q：扣 60 能量 + Q 冷却 + 一个长 buff
  { c: '测试甲', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
    f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
    hm: [[20, 20, 3, 0]],
    ef: [[0, 25, 600, 0, 0]], cd: [[1, 20, 1200]], en: [[0, 20, 60]], pa: [], air: 0, sc: [] },
  // 4 测试甲 重击
  { c: '测试甲', a: 'charge', p: '', st: 'charge', ni: 0, al: 50, cq: 25,
    f: [50, 50, 50, 50, 50, 50, 50, 25, 50, 50, 50, 50, 50, 50],
    hm: [[25, 25, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 5 测试甲 冲刺
  { c: '测试甲', a: 'dash', p: '', st: '', ni: 0, al: 20, cq: 8,
    f: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
    hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 6 测试甲 跳跃
  { c: '测试甲', a: 'jump', p: '', st: '', ni: 0, al: 60, cq: 0,
    f: [60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60],
    hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 7 测试甲 行走
  { c: '测试甲', a: 'walk', p: '', st: '', ni: 0, al: 20, cq: 0,
    f: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
    hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 8 测试乙 瞄准（弓）
  { c: '测试乙', a: 'aim', p: '', st: 'aim', ni: 0, al: 60, cq: 25,
    f: [60, 60, 60, 60, 60, 60, 60, 20, 60, 25, 60, 60, 60, 60],
    hm: [[20, 20, 0, 3]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 9 测试甲 E 长按（护盾 → 长按开盾霸体；带 shield 效果）
  { c: '测试甲', a: 'skill', p: 'hold=1', st: '', ni: 0, al: 50, cq: 25,
    f: [50, 25, 50, 50, 50, 50, 50, 25, 50, 25, 50, 50, 50, 50],
    hm: [[20, 20, 2, 0]],
    ef: [[1, 15, 1200, 4, 0]], cd: [[0, 0, 1200]], en: [], pa: [], air: 0, sc: [] },
  // 10 测试乙 N1
  { c: '测试乙', a: 'attack', p: '', st: 'normal', ni: 1, al: 30, cq: 12,
    f: [10, 12, 28, 28, 30, 30, 10, 8, 30, 12, 30, 30, 30, 30],
    hm: [[12, 12, 0, 3]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 11 测试乙 E
  { c: '测试乙', a: 'skill', p: '', st: '', ni: 0, al: 45, cq: 20,
    f: [45, 20, 45, 45, 45, 45, 45, 20, 45, 20, 45, 45, 45, 45],
    hm: [[18, 18, 2, 3]], ef: [], cd: [[0, 0, 900]], en: [], pa: [[1, 3, 6]], air: 0, sc: [] },
  // 12 测试乙 Q
  { c: '测试乙', a: 'burst', p: '', st: '', ni: 0, al: 55, cq: 30,
    f: [30, 55, 55, 55, 55, 55, 30, 20, 55, 30, 55, 55, 55, 55],
    hm: [[22, 22, 3, 3]], ef: [], cd: [[1, 20, 1200]], en: [[0, 20, 40]], pa: [], air: 0, sc: [] },
  // 13 测试丙 N1
  { c: '测试丙', a: 'attack', p: '', st: 'normal', ni: 1, al: 32, cq: 14,
    f: [12, 14, 30, 30, 32, 32, 12, 10, 32, 14, 32, 32, 32, 32],
    hm: [[14, 14, 0, 1]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 14 测试丙 E
  { c: '测试丙', a: 'skill', p: '', st: '', ni: 0, al: 42, cq: 20,
    f: [42, 20, 42, 42, 42, 42, 42, 20, 42, 20, 42, 42, 42, 42],
    hm: [[16, 16, 2, 1]], ef: [[0, 10, 300, 0, 0]], cd: [[0, 0, 720]], en: [], pa: [[1, 1, 8]], air: 0, sc: [] },
  // 15 测试丙 Q
  { c: '测试丙', a: 'burst', p: '', st: '', ni: 0, al: 58, cq: 30,
    f: [30, 58, 58, 58, 58, 58, 30, 20, 58, 30, 58, 58, 58, 58],
    hm: [[24, 24, 3, 1]], ef: [], cd: [[1, 20, 1200]], en: [[0, 20, 70]], pa: [], air: 0, sc: [] },
  // 16 测试丁 N1（草元素，4★）
  { c: '测试丁', a: 'attack', p: '', st: 'normal', ni: 1, al: 30, cq: 12,
    f: [10, 12, 28, 28, 30, 30, 10, 8, 30, 12, 30, 30, 30, 30],
    hm: [[12, 12, 0, 7]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 17 测试丁 E
  { c: '测试丁', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 20,
    f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 2, 7]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  // 18 测试戊 Q（rarity 缺失，用于验证“rarity 未知不再默认 5★ Q 无敌”；两段命中：20 / 40 帧）
  { c: '测试戊', a: 'burst', p: '', st: '', ni: 0, al: 60, cq: 30,
    f: [30, 60, 60, 60, 60, 60, 30, 20, 60, 30, 60, 60, 60, 60],
    hm: [[20, 20, 3, 0], [40, 40, 3, 0]], ef: [], cd: [[1, 20, 1200]], en: [[0, 20, 60]], pa: [], air: 0, sc: [] },
  // 19 测试甲 下落攻击（输入层不模拟腾空，测试里直接起动作，用于验证下落攻击霸体）
  { c: '测试甲', a: 'low_plunge', p: '', st: '', ni: 0, al: 40, cq: 0,
    f: [30, 40, 40, 40, 40, 40, 40, 20, 40, 30, 40, 40, 40, 40],
    hm: [[15, 15, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 20 测试己 E（T10 回归：sc=[[]] 的空壳变体，任何时候都匹配、且 cd=[]）
  { c: '测试己', a: 'skill', p: '', st: '', ni: 0, al: 38, cq: 18,
    f: [38, 18, 38, 38, 38, 38, 38, 18, 38, 18, 38, 38, 38, 38],
    hm: [[14, 14, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [[]] },
  // 21 测试己 E（同 (a,p,ni) 的兄弟变体：带 E 冷却，start_delay=13 帧；只在护盾状态时才会被选中）
  { c: '测试己', a: 'skill', p: '', st: '', ni: 0, al: 38, cq: 18,
    f: [38, 18, 38, 38, 38, 38, 38, 18, 38, 18, 38, 38, 38, 38],
    hm: [[14, 14, 2, 0]], ef: [], cd: [[0, 13, 900]], en: [], pa: [], air: 0, sc: [[1]] },

  /* ---- P1 腾空/落地/滑翔 fixture（air 字段：0=不腾空；1=SetAirborne；2=帧表下落窗口/普通跳跃） ---- */
  // 22 测试甲 高下落攻击（R-A2：落地 = 动作时长 74 帧）
  { c: '测试甲', a: 'high_plunge', p: '', st: '', ni: 0, al: 74, cq: 0,
    f: [74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74],
    hm: [[20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 23 测试庚 jump（air=1 → SetAirborne；to_high/low_plunge=20 帧可取消；R-A3/A5 用）
  { c: '测试庚', a: 'jump', p: '', st: 'jump', ni: 0, al: 60, cq: 5,
    f: [60, 60, 60, 60, 20, 20, 60, 60, 60, 60, 60, 60, 60, 60],
    hm: [], ef: [], cd: [], en: [], pa: [], air: 1, sc: [] },
  // 24 测试庚 高下落攻击（al=74）
  { c: '测试庚', a: 'high_plunge', p: '', st: '', ni: 0, al: 74, cq: 0,
    f: [74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74],
    hm: [[20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 25 测试庚 低下落攻击（al=73）
  { c: '测试庚', a: 'low_plunge', p: '', st: '', ni: 0, al: 73, cq: 0,
    f: [73, 73, 73, 73, 73, 73, 73, 73, 73, 73, 73, 73, 73, 73],
    hm: [[18, 18, 1, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 26 测试庚 skill（air=2 帧表下落窗口：to_high/low_plunge 都在 10 帧 → 同时暴露 low/high）
  { c: '测试庚', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 10,
    f: [40, 20, 40, 40, 10, 10, 40, 20, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 900]], en: [], pa: [], air: 2, sc: [] },
  // 27 测试辛 jump（air=0 → 未增强普通跳跃，R-A4：动画结束即落地、不能下落攻击）
  { c: '测试辛', a: 'jump', p: '', st: 'jump', ni: 0, al: 60, cq: 5,
    f: [60, 60, 60, 60, 31, 31, 60, 60, 60, 60, 60, 60, 60, 60],
    hm: [], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 28 测试辛 N1
  { c: '测试辛', a: 'attack', p: '', st: 'normal', ni: 1, al: 30, cq: 12,
    f: [10, 12, 28, 28, 30, 30, 10, 8, 30, 12, 30, 30, 30, 30],
    hm: [[12, 12, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 29 测试辛 skill（air=2 帧表下落窗口：只暴露 to_low_plunge=10 → 下落攻击只能选 low）
  { c: '测试辛', a: 'skill', p: '', st: '', ni: 0, al: 40, cq: 10,
    f: [40, 20, 40, 40, 40, 10, 40, 20, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 2, 0]], ef: [], cd: [[0, 0, 900]], en: [], pa: [], air: 2, sc: [] },
  // 30 测试辛 低下落攻击（al=68）
  { c: '测试辛', a: 'low_plunge', p: '', st: '', ni: 0, al: 68, cq: 0,
    f: [68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68, 68],
    hm: [[18, 18, 1, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },

  /* ---- v0.12 D18/Q48/Q53 fixture：hitmark 恰好落在“取消帧 / 自然结束帧 / 投射物发射后” ---- */
  // 31 测试壬 N1（用于在 skill 的取消帧取消它；to_attack=30）
  { c: '测试壬', a: 'attack', p: '', st: 'normal', ni: 1, al: 40, cq: 20,
    f: [20, 20, 30, 30, 40, 40, 20, 20, 20, 20, 40, 40, 40, 40],
    hm: [[20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 32 测试壬 skill：hitmark 帧 = to_attack = 20；effect 也在 20 帧起手（D18：取消帧上两者都要生效）
  { c: '测试壬', a: 'skill', p: '', st: '', ni: 0, al: 60, cq: 20,
    f: [60, 20, 20, 60, 60, 60, 60, 20, 60, 20, 60, 60, 60, 60],
    hm: [[20, 20, 2, 0]], ef: [[0, 20, 300, 0, 0]], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  // 33 测试壬 skill hold=1：hitmark 正好在 animation_length=40 的最后一帧（D18：自然结束帧 hitmark 不被吞）
  { c: '测试壬', a: 'skill', p: 'hold=1', st: '', ni: 0, al: 40, cq: 20,
    f: [40, 20, 40, 40, 40, 40, 40, 20, 40, 20, 40, 40, 40, 40],
    hm: [[40, 40, 2, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 34 测试弹 skill（投射物：发射 10 帧 / 命中 30 帧；to_attack=15）→ 发射后取消，命中仍生效
  { c: '测试弹', a: 'skill', p: '', st: '', ni: 0, al: 60, cq: 20,
    f: [60, 20, 15, 60, 60, 60, 60, 20, 60, 20, 60, 60, 60, 60],
    hm: [[10, 30, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  // 35 测试弹 skill hold=1（投射物：发射 10 帧 / 命中 30 帧；to_attack=5）→ 发射前取消，不再命中
  { c: '测试弹', a: 'skill', p: 'hold=1', st: '', ni: 0, al: 60, cq: 20,
    f: [60, 20, 5, 60, 60, 60, 60, 20, 60, 20, 60, 60, 60, 60],
    hm: [[10, 30, 2, 0]], ef: [], cd: [[0, 0, 600]], en: [], pa: [], air: 0, sc: [] },
  // 36 测试弹 N1（取消 skill 用）
  { c: '测试弹', a: 'attack', p: '', st: 'normal', ni: 1, al: 40, cq: 20,
    f: [20, 20, 30, 30, 40, 40, 20, 20, 20, 20, 40, 40, 40, 40],
    hm: [[20, 20, 0, 0]], ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },

  /* ---- v0.23 / Q93 + Q94 fixture：hitlag 与攻击落空 ----
   * hxd 与 hm 等长：hxd[i]=[icdIdx,durabApplied,haltFrames,factor,flags] 或 null；
   * flags bit0 CanBeDefenseHalted、bit1 IsDeployable、bit2 appliesElement。
   * 这里 haltFrames=4 / factor=0.5 → 未破韧 frozen = ceil(4×0.5) = 2；已破韧 = ceil(7.6×0.5) = 4。 */
  // 37 测试hl N1：三段命中 + 世界级 CD（offset 30）与能量（offset 40）+ 三段都可 hitlag 的 hxd
  { c: '测试hl', a: 'attack', p: '', st: 'normal', ni: 1, al: 60, cq: 20,
    f: [20, 20, 34, 34, 60, 60, 20, 10, 60, 20, 60, 60, 60, 60],
    hm: [[10, 10, 0, 0], [20, 20, 0, 0], [30, 30, 0, 0]],
    hxd: [[0, 25, 4, 0.5, 1], [0, 25, 4, 0.5, 1], [0, 25, 4, 0.5, 1]],
    ef: [], cd: [[0, 30, 120]], en: [[1, 40, 20]], pa: [], air: 0, sc: [] },
  // 38 测试hl 重击：两段命中；第 1 段可 hitlag，第 2 段 IsDeployable（flags=3）→ 第 2 段不施加
  { c: '测试hl', a: 'charge', p: '', st: 'charge', ni: 0, al: 50, cq: 25,
    f: [50, 50, 50, 50, 50, 50, 50, 25, 50, 50, 50, 50, 50, 50],
    hm: [[20, 20, 0, 0], [35, 35, 0, 0]],
    hxd: [[0, 25, 4, 0.5, 1], [0, 25, 4, 0.5, 3]],
    ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 39 测试hl N2：IsDeployable（flags bit1）→ 整段不施加 hitlag
  { c: '测试hl', a: 'attack', p: '', st: 'normal', ni: 2, al: 40, cq: 20,
    f: [20, 20, 34, 34, 40, 40, 20, 10, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 0, 0]], hxd: [[0, 25, 4, 0.5, 3]],
    ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 40 测试hl N3：haltFrames=0（R-A18 正常现象）→ 不施加
  { c: '测试hl', a: 'attack', p: '', st: 'normal', ni: 3, al: 40, cq: 20,
    f: [20, 20, 34, 34, 40, 40, 20, 10, 40, 20, 40, 40, 40, 40],
    hm: [[15, 15, 0, 0]], hxd: [[0, 25, 0, 0.5, 1]],
    ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 41 测试hl E（skill）：带 hxd（haltFrames=10）但动作范围不启用 hitlag
  { c: '测试hl', a: 'skill', p: '', st: '', ni: 0, al: 45, cq: 20,
    f: [45, 20, 45, 45, 45, 45, 45, 20, 45, 20, 45, 45, 45, 45],
    hm: [[15, 15, 2, 0]], hxd: [[0, 25, 10, 0, 1]],
    ef: [], cd: [[0, 0, 300]], en: [], pa: [], air: 0, sc: [] },
  // 42 测试hl 瞄准（aim）：带 hxd（haltFrames=10）但瞄准射击不启用 hitlag（Q93 明确）
  { c: '测试hl', a: 'aim', p: '', st: 'aim', ni: 0, al: 60, cq: 25,
    f: [60, 60, 60, 60, 60, 60, 60, 20, 60, 25, 60, 60, 60, 60],
    hm: [[20, 20, 0, 0]], hxd: [[0, 25, 10, 0, 1]],
    ef: [], cd: [], en: [], pa: [], air: 0, sc: [] },
  // 43 测试hl N4：与 37 完全同帧表 / 命中 / CD / 能量，但**没有 hxd** → 旧行为逐帧一致的回归对照
  { c: '测试hl', a: 'attack', p: '', st: 'normal', ni: 4, al: 60, cq: 20,
    f: [20, 20, 34, 34, 60, 60, 20, 10, 60, 20, 60, 60, 60, 60],
    hm: [[10, 10, 0, 0], [20, 20, 0, 0], [30, 30, 0, 0]],
    ef: [], cd: [[0, 30, 120]], en: [[1, 40, 20]], pa: [], air: 0, sc: [] },
];

const TL_CHARS = {
  '测试甲': {
    gk: 'test_a', n: '测试甲', en: 'TestA', el: 2, elName: '火元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60,
    tal: { a: '测试普攻', e: '测试战技', q: '测试爆发', t4: '', t5: '' },
    cnames: { 1: '测试一命', 2: '测试二命' },
    actions: [0, 1, 2, 3, 4, 5, 6, 7, 9, 19, 22],
    special: [],
  },
  '测试乙': {
    gk: 'test_b', n: '测试乙', en: 'TestB', el: 1, elName: '冰元素', wp: 'bow', rarity: 4,
    emax: 40, bcost: 40,
    tal: { a: '测试弓普攻', e: '测试弓箭战技', q: '测试弓箭爆发', t4: '', t5: '' },
    cnames: {},
    actions: [8, 10, 11, 12],
    special: [],
  },
  '测试丙': {
    gk: 'test_c', n: '测试丙', en: 'TestC', el: 3, elName: '水元素', wp: 'catalyst', rarity: 5,
    emax: 70, bcost: 70,
    tal: { a: '测试法器普攻', e: '测试法器战技', q: '测试法器爆发', t4: '', t5: '' },
    cnames: {},
    actions: [13, 14, 15],
    special: [],
  },
  '测试丁': {
    gk: 'test_d', n: '测试丁', en: 'TestD', el: 7, elName: '草元素', wp: 'sword', rarity: 4,
    emax: 50, bcost: 50,
    tal: { a: '测试丁普攻', e: '测试丁战技', q: '测试丁爆发', t4: '', t5: '' },
    cnames: {},
    actions: [16, 17],
    special: [],
  },
  // 注意：故意不写 rarity（数据里星级缺失的保守分支：不得被当成 5★ Q 无敌）
  '测试戊': {
    gk: 'test_e', n: '测试戊', en: 'TestE', el: 6, elName: '岩元素', wp: 'sword',
    emax: 60, bcost: 60,
    tal: { a: '测试戊普攻', e: '测试戊战技', q: '测试戊爆发', t4: '', t5: '' },
    cnames: {},
    actions: [18],
    special: [],
  },
  // T10 回归用：tap E 会被空壳变体（sc=[[]]）选中，但同 (a,p,ni) 的兄弟变体带 E 冷却
  '测试己': {
    gk: 'test_f', n: '测试己', en: 'TestF', el: 2, elName: '火元素', wp: 'sword', rarity: 4,
    emax: 60, bcost: 60,
    tal: { a: '测试己普攻', e: '测试己战技', q: '测试己爆发', t4: '', t5: '' },
    cnames: {},
    actions: [20, 21],
    special: [],
  },
  // P1 腾空/落地/滑翔：air=1 增强跳跃（SetAirborne）+ low/high 下落攻击 + air=2 帧表下落窗口
  '测试庚': {
    gk: 'test_g', n: '测试庚', en: 'TestG', el: 5, elName: '风元素', wp: 'sword', rarity: 5,
    emax: 60, bcost: 60,
    tal: { a: '测试庚普攻', e: '测试庚战技', q: '测试庚爆发', t4: '', t5: '' },
    cnames: {},
    actions: [23, 24, 25, 26],
    special: [],
  },
  // P1 R-A4：普通跳跃（air=0）不能触发下落攻击；帧表下落窗口只暴露 low 侧
  '测试辛': {
    gk: 'test_h', n: '测试辛', en: 'TestH', el: 2, elName: '火元素', wp: 'sword', rarity: 4,
    emax: 60, bcost: 60,
    tal: { a: '测试辛普攻', e: '测试辛战技', q: '测试辛爆发', t4: '', t5: '' },
    cnames: {},
    actions: [27, 28, 29, 30],
    special: [],
  },
  // v0.12 D18：skill 的 hitmark 正好落在取消帧（20）/ 自然结束帧（40）；effect 与 hitmark 同帧
  '测试壬': {
    gk: 'test_i', n: '测试壬', en: 'TestI', el: 2, elName: '火元素', wp: 'sword', rarity: 4,
    emax: 60, bcost: 60,
    tal: { a: '测试壬普攻', e: '测试壬战技', q: '测试壬爆发', t4: '', t5: '' },
    cnames: {},
    actions: [31, 32, 33],
    special: [],
  },
  // v0.12 Q53：投射物 skill（发射 / 命中分开），用于“发射后取消仍命中 / 发射前取消不命中”
  '测试弹': {
    gk: 'test_j', n: '测试弹', en: 'TestJ', el: 2, elName: '火元素', wp: 'sword', rarity: 4,
    emax: 60, bcost: 60,
    tal: { a: '测试弹普攻', e: '测试弹战技', q: '测试弹爆发', t4: '', t5: '' },
    cnames: {},
    actions: [34, 35, 36],
    special: [],
  },
  // v0.23 / Q93 + Q94：hitlag 与攻击落空（hxd 数据、isDeployable / haltFrames=0 / skill / aim 对照）
  '测试hl': {
    gk: 'test_hl', n: '测试hl', en: 'TestHL', el: 2, elName: '火元素', wp: 'sword', rarity: 4,
    emax: 60, bcost: 60,
    tal: { a: '测试hl普攻', e: '测试hl战技', q: '测试hl爆发', t4: '', t5: '' },
    cnames: {},
    actions: [37, 38, 39, 40, 41, 42, 43],
    special: [],
  },
};

const TL_STATUS_KEYS = ['test-buff', 'test-shield'];
const TL_STATUSES = {
  'test-buff': { n: '测试增益', kind: 'status', dur: 600, src: 'skill', cat: 'E', multi: false },
  'test-shield': { n: '测试护盾', kind: 'shield', dur: 1200, src: 'skill', cat: '护盾', multi: false },
};
const TL_KINDS = ['status', 'icd', 'modifier', 'gadget', 'shield', 'construct'];
const TL_OPS = ['added', 'refreshed', 'spawned', 'overridden', 'created'];
const TL_ABILITIES = ['Test Normal 1', 'Test Normal 2', 'Test Skill', 'Test Burst'];
const TL_ELEMENTS = ['physical', 'hydro', 'pyro', 'cryo', 'electro', 'anemo', 'geo', 'dendro'];

const TL_HOLD = {
  '测试甲': { skill: [{ p: '', holdMs: 0 }, { p: 'hold=1', holdMs: 500 }] },
  '测试乙': { aim: [{ p: '', holdMs: 0 }, { p: 'hold=1', holdMs: 1000 }] },
  // v0.12 D18/Q53：hold=1 变体（自然结束帧 hitmark / 发射前取消投射物）
  '测试壬': { skill: [{ p: '', holdMs: 0 }, { p: 'hold=1', holdMs: 300 }] },
  '测试弹': { skill: [{ p: '', holdMs: 0 }, { p: 'hold=1', holdMs: 300 }] },
};

// 敌人掉球表（P4 / §4.4）：fixture 用整数期望，便于断言“击杀后掉球数量/元素”（真实数据是小数期望）。
// 每击杀：2 颗无色（physical=0）+ 1 颗火（pyro=2）；dropRate 100% → 3 颗，200% → 6 颗。
// 结构说明见 tools/gen_timeline_data.mjs 的“6.5 敌人掉球表”注释。
const TL_ENEMY_DROPS = {
  v: 1,
  n: 2,
  cls: { slime: [1, 2], hilichurl: [1, 2] },
  skip: {},
  m: {
    'fixture-slime': [[0.6, 1, 0], [0, 1, 0]],
    'fixture-hilichurl': [[0.6, 1, 2], [0, 1, 2]],
  },
  perKill: [[2, 0], [1, 2]],
  total: 3,
  th: [[0.6, 2], [0, 2]],
  note: 'fixture 敌人掉球表（近似值，仅引擎测试用，不代表游戏实际掉落）',
};

// 测试甲 C2：N1 动画长度 34 → 30；新增一个 N3 变体；另加一条“非法字段”差分用于验证回退 C0。
// 测试甲 C1（P4c）：整表替换 hitmarks / effects / energy + cooldowns 差分 + 体力消耗覆盖。
const TL_CONS = {
  '测试甲': {
    '1': [
      { a: 'skill', v: 0, ch: [
        { field: 'cooldowns', from: [[0, 0, 1200]], to: [[0, 0, 1080]] },
        { field: 'hitmarks', to: [[20, 20, 2, 0], [30, 30, 2, 0]] },
        { field: 'effects', to: [[1, 5, 900, 4, 0], [0, 10, 300, 0, 0]] },
        { field: 'energy', to: [[0, 15, 10]] },
      ] },
      { a: 'charge', v: 0, ch: [{ field: 'stamina_cost', to: 0 }] },
    ],
    '2': [
      { a: 'attack', v: 0, ch: [{ field: 'animation_length', from: 34, to: 30 }] },
      { a: 'attack', v: 2, added: true, ni: 3, al: 36,
        f: [12, 15, 34, 34, 36, 36, 12, 8, 36, 15, 36, 36, 36, 36], hm: [[15, 15, 1, 0]] },
      // 非法 hitmark ability 下标 → 引擎应用后应回退 C0 并写 WorldNote
      { a: 'burst', v: 0, ch: [{ field: 'hitmarks', to: [[10, 10, 999, 0]] }] },
      // 非法新增变体（ability 下标越界）→ 引擎应移除该变体并写 WorldNote
      { a: 'attack', v: 3, added: true, ni: 9, al: 20, hm: [[10, 10, 999, 0]] },
    ],
  },
};
const TL_CONS_BLOCKED = { '测试甲': ['C2: 新变体只做了帧表，伤害倍率/额外命中未实现（fixture）'] };
const TL_NO_TIMELINE = ['无时序角色'];
const TL_TRAVELER = { 1: '旅行者（冰）', 2: '旅行者（火）' };

/* ---------------- v0.23 / Q92 元素反应 fixture（默认不注入引擎；由 test_timeline_engine.mjs 第 57 节在
 * 需要时用 tlRxSetData / 全局 TL_RX_MECH / TL_ELEM_APP 注入，测完恢复）。
 * 为什么不做成全局 TL_ICD / TL_RX_CONST：引擎以 “tlRxGetData() 是否有数据” 作为元素反应总开关，
 * 若 fixture 默认就带这些表，前面 1000+ 项“旧行为逐帧一致”的回归会全部进入新反应路径。 ------------- */
const TL_RX_FIXTURE = {
  icd: [
    // 0：附着倍率 1 / 0（第 2 次命中 0 倍率 = 拦截），60 帧重置
    { tag: 'ICDTagRxTest', group: 'ICDGroupRxTest', reset: 60, ele: [1, 0], dmg: [1, 1] },
    // 1：不重置（reset=0），只用于“无重置表也放行”
    { tag: 'ICDTagRxTestNoReset', group: 'ICDGroupRxTestNoReset', reset: 0, ele: [1], dmg: [1] },
  ],
  rxConst: {
    order: {
      1: ['vaporize', 'freeze', 'bloom', 'electrocharged'],
      2: ['overload', 'vaporize', 'melt', 'burning'],
      3: ['superconduct', 'melt', 'freeze'],
      4: ['aggravate', 'overload', 'electrocharged', 'superconduct', 'quicken'],
      5: ['swirl'],
      6: ['crystallize'],
      7: ['spread', 'quicken', 'burning', 'bloom'],
    },
    reactions: {
      overload: { kind: 'transform', consume: [[4, 2, 1], [2, 4, 1]], events: ['OnOverload'], gcd: 6 },
      vaporize: { kind: 'amplify', consume: [[2, 1, 0.5], [1, 2, 2]], events: ['OnVaporize'] },
      melt: { kind: 'amplify', consume: [[2, 3, 2], [3, 2, 0.5]], events: ['OnMelt'] },
      electrocharged: { kind: 'transform', consume: [], events: ['OnElectroCharged'] },
      superconduct: { kind: 'transform', consume: [], events: ['OnSuperconduct'], gcd: 6 },
      freeze: { kind: 'transform', consume: [], events: ['OnFrozen'] },
      crystallize: {
        kind: 'transform', consume: [], gcd: 60,
        events: ['OnCrystallizeCryo', 'OnCrystallizeElectro', 'OnCrystallizeHydro', 'OnCrystallizePyro'],
      },
      swirl: { kind: 'transform', consume: [], gcd: 6, events: ['OnSwirlCryo', 'OnSwirlElectro', 'OnSwirlHydro', 'OnSwirlPyro'] },
      quicken: { kind: 'catalyze', consume: [], events: ['OnQuicken'] },
      aggravate: { kind: 'catalyze', consume: [], events: ['OnAggravate'] },
      spread: { kind: 'catalyze', consume: [], events: ['OnSpread'] },
    },
  },
  // 规则表：char = 测试甲（fixture 角色，火）；只覆盖 4 种可执行 kind + 1 条别名匹配规则
  mech: [
    { // R0：雷→火 超载 → +10 能量，120 帧规则 ICD
      char: '测试甲', talent: 'R0', events: ['OnOverload'], consMin: 0, kind: 'energy',
      params: { energy: 10, icd_frames: 120 }, icdFrames: 120,
      onField: false, hitEnemy: false, confidence: 'high',
    },
    { // R1：感电 → 掉 2 颗雷微粒（粒子路径 + 10 帧后吸收）
      char: '测试甲', talent: 'R1', events: ['OnElectroCharged'], consMin: 0, kind: 'particle',
      params: { count: 2, element: 4 }, icdFrames: null,
      onField: false, hitEnemy: false, confidence: 'high',
    },
    { // R2：蒸发 → E CD -60 帧
      char: '测试甲', talent: 'R2', events: ['OnVaporize'], consMin: 0, kind: 'cooldown',
      params: { skill_cd_reduce_frames: 60 }, icdFrames: null,
      onField: false, hitEnemy: false, confidence: 'high',
    },
    { // R3：融化 → 施加 test-buff 状态 120 帧（StatusAdd + 到期移除）
      char: '测试甲', talent: 'R3', events: ['OnMelt'], consMin: 0, kind: 'status_apply',
      params: { status_key: 'test-buff', status_duration_frames: 120 }, icdFrames: null,
      onField: false, hitEnemy: false, confidence: 'high',
    },
    { // R4：别名匹配（结晶 → OnLunarCrystallize 别名）→ +7 能量
      char: '测试甲', talent: 'R4', events: ['OnLunarCrystallize'], consMin: 0, kind: 'energy',
      params: { energy: 7 }, icdFrames: null,
      onField: false, hitEnemy: false, confidence: 'medium',
    },
  ],
  // 效果元素附着：test-buff（TL_STATUS_KEYS[0]）激活期间每 30 帧附着 1 次雷元素（首跳 +10 帧）
  elemApp: [
    { ownerStatus: 0, element: 4, durability: 25, icdIdx: null, trigger: 'periodic', periodFrames: 30, firstOffsetFrames: 10, hitsPerTrigger: 1 },
  ],
};
