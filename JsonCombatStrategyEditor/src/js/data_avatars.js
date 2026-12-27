/* 自动生成，请勿手工编辑：由 tools/gen_avatars.mjs 从 BetterGI 源码生成。
 * 数据源：GameTask/AutoFight/Assets/combat_avatar.json + GameTask/AutoCombo[/ComboBuild]/AvatarProfiles.cs
 * 快照：better-genshin-impact-0.67.0（自动探测 better-genshin-impact-*；可用 --bgi 指定）
 * code=动作编号第2位(元素类型)，seq=第3~4位(角色标识)，两者决定动作检索次序。
 * 已有角色的 code/seq/id 由生成脚本与基线逐条比对，保证不漂移；新角色追加到元素组末尾。
 * rarity 默认来自 genshin-db（4/5）；genshin-db 未收录的新角色用 RARITY_FALLBACK 预置；网页直接显示默认星级（无人工补录入口）。 */
const AVATARS = [
 {
  "code": 0,
  "name": "当前角色",
  "seq": 0,
  "id": "",
  "element": 0,
  "noElement": true,
  "virtual": true,
  "note": "character 字段留空，动作对所有当前出战角色生效"
 },
 {
  "code": 0,
  "name": "旅行者",
  "seq": 1,
  "id": "20000000",
  "element": 0,
  "noElement": true,
  "rarity": 5,
  "note": "荧/空 同一角色的两种性别；元素随命途变化，BetterGI 不识别其元素属性",
  "alias": [
   "主角",
   "卑鄙的外乡人",
   "荣誉骑士",
   "爷",
   "主",
   "履刑者",
   "抽卡不歪真君",
   "女主",
   "女主角",
   "莹",
   "萤",
   "黄毛阿姨",
   "荧妹",
   "女爷",
   "包包",
   "宴宁",
   "男主",
   "男主角",
   "龙哥",
   "空哥",
   "男爷"
  ]
 },
 {
  "code": 0,
  "name": "奇偶·男性",
  "seq": 2,
  "id": "10000117",
  "element": 0,
  "noElement": true,
  "rarity": 5,
  "note": "无元素档案（主角类/特殊角色），BetterGI 不识别其元素属性",
  "alias": [
   "奇偶(男)",
   "MannequinBoy"
  ]
 },
 {
  "code": 0,
  "name": "奇偶·女性",
  "seq": 3,
  "id": "10000118",
  "element": 0,
  "noElement": true,
  "rarity": 5,
  "note": "无元素档案（主角类/特殊角色），BetterGI 不识别其元素属性",
  "alias": [
   "奇偶(女)",
   "MannequinGirl"
  ]
 },
 {
  "code": 1,
  "name": "神里绫华",
  "seq": 1,
  "id": "10000002",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Kamisato Ayaka",
   "Ayaka",
   "神里",
   "绫华",
   "神里凌华",
   "凌华",
   "白鹭公主",
   "神里大小姐",
   "龟",
   "龟龟",
   "乌龟"
  ]
 },
 {
  "code": 1,
  "name": "凯亚",
  "seq": 2,
  "id": "10000015",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kaeya",
   "盖亚",
   "凯子哥",
   "凯鸭",
   "矿工",
   "矿工头子",
   "骑兵队长",
   "凯子",
   "凝冰渡海真君"
  ]
 },
 {
  "code": 1,
  "name": "七七",
  "seq": 3,
  "id": "10000035",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Qiqi",
   "僵尸",
   "肚饿真君",
   "度厄真君",
   "77"
  ]
 },
 {
  "code": 1,
  "name": "重云",
  "seq": 4,
  "id": "10000036",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Chongyun",
   "纯阳之体",
   "冰棍"
  ]
 },
 {
  "code": 1,
  "name": "甘雨",
  "seq": 5,
  "id": "10000037",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Ganyu",
   "椰羊",
   "椰奶",
   "王小美"
  ]
 },
 {
  "code": 1,
  "name": "迪奥娜",
  "seq": 6,
  "id": "10000039",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Diona",
   "迪欧娜",
   "dio娜",
   "冰猫",
   "猫猫",
   "猫娘",
   "喵喵",
   "调酒师"
  ]
 },
 {
  "code": 1,
  "name": "罗莎莉亚",
  "seq": 7,
  "id": "10000045",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Rosaria",
   "罗莎莉娅",
   "白色史莱姆",
   "白史莱姆",
   "修女",
   "罗莎利亚",
   "罗莎利娅",
   "罗沙莉亚",
   "罗沙莉娅",
   "罗沙利亚",
   "罗沙利娅",
   "萝莎莉亚",
   "萝莎莉娅",
   "萝莎利亚",
   "萝莎利娅",
   "萝沙莉亚",
   "萝沙莉娅",
   "萝沙利亚",
   "萝沙利娅"
  ]
 },
 {
  "code": 1,
  "name": "优菈",
  "seq": 8,
  "id": "10000051",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Eula",
   "优拉",
   "尤拉",
   "尤菈",
   "浪花骑士",
   "记仇",
   "劳伦斯"
  ]
 },
 {
  "code": 1,
  "name": "埃洛伊",
  "seq": 9,
  "id": "10000062",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Aloy"
  ]
 },
 {
  "code": 1,
  "name": "申鹤",
  "seq": 10,
  "id": "10000063",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Shenhe",
   "神鹤",
   "小姨",
   "小姨子",
   "审鹤"
  ]
 },
 {
  "code": 1,
  "name": "莱依拉",
  "seq": 11,
  "id": "10000074",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Layla",
   "莱依菈",
   "来依菈",
   "来依拉"
  ]
 },
 {
  "code": 1,
  "name": "米卡",
  "seq": 12,
  "id": "10000080",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Mika",
   "鹦鹉",
   "凤头",
   "凤头鹦鹉"
  ]
 },
 {
  "code": 1,
  "name": "菲米尼",
  "seq": 13,
  "id": "10000085",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Freminet",
   "非米尼",
   "潜水员"
  ]
 },
 {
  "code": 1,
  "name": "莱欧斯利",
  "seq": 14,
  "id": "10000086",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Wriothesley",
   "莱欧",
   "枫丹桑博",
   "公爵",
   "典狱长",
   "牢大"
  ]
 },
 {
  "code": 1,
  "name": "夏洛蒂",
  "seq": 15,
  "id": "10000088",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Charlotte",
   "夏洛",
   "夏洛帝",
   "记者",
   "小记者",
   "佳能400D",
   "400D"
  ]
 },
 {
  "code": 1,
  "name": "茜特菈莉",
  "seq": 16,
  "id": "10000107",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Citlali",
   "西特菈莉",
   "西特拉莉",
   "茜特拉莉",
   "西特拉利",
   "黑曜石奶奶",
   "黑曜石",
   "奶奶"
  ]
 },
 {
  "code": 1,
  "name": "爱可菲",
  "seq": 17,
  "id": "10000112",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Escoffier",
   "厨师",
   "爱可非",
   "艾可菲",
   "艾可非"
  ]
 },
 {
  "code": 1,
  "name": "丝柯克",
  "seq": 18,
  "id": "10000114",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Skirk",
   "丝柯可",
   "斯柯克"
  ]
 },
 {
  "code": 1,
  "name": "洛恩",
  "seq": 19,
  "id": "10000129",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Lohen"
  ]
 },
 {
  "code": 1,
  "name": "桑多涅",
  "seq": 20,
  "id": "10000133",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Sandrone",
   "Marionette"
  ]
 },
 {
  "code": 1,
  "name": "奥黛塔",
  "seq": 21,
  "id": "10000150",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Odette"
  ]
 },
 {
  "code": 1,
  "name": "安娜丝塔夏",
  "seq": 22,
  "id": "10000149",
  "element": 1,
  "elementName": "冰元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Anastasya"
  ]
 },
 {
  "code": 2,
  "name": "迪卢克",
  "seq": 1,
  "id": "10000016",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Diluc",
   "卢姥爷",
   "姥爷",
   "卢老爷",
   "卢锅巴",
   "正义人",
   "正e人",
   "正E人",
   "卢本伟",
   "暗夜英雄",
   "卢卢伯爵",
   "落魄了",
   "落魄了家人们"
  ]
 },
 {
  "code": 2,
  "name": "安柏",
  "seq": 2,
  "id": "10000021",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Amber",
   "安伯",
   "兔兔伯爵",
   "飞行冠军",
   "侦查骑士",
   "点火姬",
   "点火机",
   "打火机",
   "打火姬"
  ]
 },
 {
  "code": 2,
  "name": "香菱",
  "seq": 3,
  "id": "10000023",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Xiangling",
   "香玲",
   "锅巴",
   "厨师",
   "万民堂厨师",
   "香师傅"
  ]
 },
 {
  "code": 2,
  "name": "可莉",
  "seq": 4,
  "id": "10000029",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "逃跑的太阳",
   "Klee",
   "嘟嘟可",
   "火花骑士",
   "蹦蹦炸弹",
   "炸鱼",
   "放火烧山",
   "放火烧山真君",
   "蒙德最强战力",
   "啦啦啦",
   "哒哒哒",
   "炸弹人",
   "禁闭室",
   "太阳",
   "小太阳"
  ]
 },
 {
  "code": 2,
  "name": "班尼特",
  "seq": 5,
  "id": "10000032",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Bennett",
   "点赞哥",
   "点赞",
   "倒霉少年",
   "倒霉蛋",
   "霹雳闪雷真君",
   "班神",
   "班爷",
   "倒霉",
   "蒙德火神",
   "六星真神"
  ]
 },
 {
  "code": 2,
  "name": "辛焱",
  "seq": 6,
  "id": "10000044",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Xinyan",
   "辛炎",
   "黑妹",
   "摇滚"
  ]
 },
 {
  "code": 2,
  "name": "胡桃",
  "seq": 7,
  "id": "10000046",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Hu Tao",
   "HuTao",
   "Hutao",
   "胡淘",
   "往生堂堂主",
   "火化",
   "抬棺的",
   "蝴蝶",
   "核桃",
   "堂主",
   "胡堂主",
   "雪霁梅香",
   "桃子",
   "桃"
  ]
 },
 {
  "code": 2,
  "name": "烟绯",
  "seq": 8,
  "id": "10000048",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Yanfei",
   "烟老师",
   "律师",
   "罗翔"
  ]
 },
 {
  "code": 2,
  "name": "宵宫",
  "seq": 9,
  "id": "10000049",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Yoimiya",
   "霄宫",
   "烟花",
   "肖宫",
   "肖工",
   "绷带女孩"
  ]
 },
 {
  "code": 2,
  "name": "托马",
  "seq": 10,
  "id": "10000050",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Thoma",
   "家政官",
   "太郎丸",
   "地头蛇",
   "男仆",
   "拖马"
  ]
 },
 {
  "code": 2,
  "name": "迪希雅",
  "seq": 11,
  "id": "10000079",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Dehya",
   "迪希亚",
   "迪希娅",
   "迪西雅",
   "迪西亚"
  ]
 },
 {
  "code": 2,
  "name": "林尼",
  "seq": 12,
  "id": "10000084",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Lyney",
   "林妮",
   "琳尼",
   "琳妮",
   "男魔术师",
   "魔术师"
  ]
 },
 {
  "code": 2,
  "name": "夏沃蕾",
  "seq": 13,
  "id": "10000090",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "chevreuse",
   "夏沃雷"
  ]
 },
 {
  "code": 2,
  "name": "嘉明",
  "seq": 14,
  "id": "10000092",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Gaming",
   "jiaming",
   "佳明",
   "嘉铭",
   "家明",
   "镖师",
   "舞狮少年",
   "舞狮"
  ]
 },
 {
  "code": 2,
  "name": "阿蕾奇诺",
  "seq": 15,
  "id": "10000096",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Arlecchino",
   "阿雷奇诺",
   "仆人",
   "黑优菈",
   "黑暗优菈",
   "父亲",
   "佩露薇利"
  ]
 },
 {
  "code": 2,
  "name": "玛薇卡",
  "seq": 16,
  "id": "10000106",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Mavuika",
   "火神",
   "马薇卡",
   "玛维卡",
   "马维卡",
   "马微卡",
   "玛微卡"
  ]
 },
 {
  "code": 2,
  "name": "杜林",
  "seq": 17,
  "id": "10000123",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Durin"
  ]
 },
 {
  "code": 2,
  "name": "尼可",
  "seq": 18,
  "id": "10000131",
  "element": 2,
  "elementName": "火元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Nicole"
  ]
 },
 {
  "code": 3,
  "name": "芭芭拉",
  "seq": 1,
  "id": "10000014",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Barbara",
   "巴巴拉",
   "内鬼",
   "加湿器",
   "肉身解咒",
   "肉身解咒真君",
   "闪耀偶像",
   "偶像"
  ]
 },
 {
  "code": 3,
  "name": "行秋",
  "seq": 2,
  "id": "10000025",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Xingqiu",
   "秋秋人",
   "秋妹妹",
   "书呆子",
   "枕玉",
   "飞云商会二少爷"
  ]
 },
 {
  "code": 3,
  "name": "达达利亚",
  "seq": 3,
  "id": "10000033",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Tartaglia",
   "Childe",
   "Ajax",
   "达达鸭",
   "达达利鸭",
   "公子",
   "玩具销售员",
   "玩具推销员",
   "钱包",
   "鸭鸭",
   "愚人众末席"
  ]
 },
 {
  "code": 3,
  "name": "莫娜",
  "seq": 4,
  "id": "10000041",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Mona",
   "穷鬼",
   "穷光蛋",
   "穷",
   "莫纳",
   "占星术士",
   "占星师",
   "讨龙真君",
   "半部讨龙真君",
   "阿斯托洛吉斯·莫娜·梅姬斯图斯",
   "梅姬斯图斯",
   "梅姬斯图斯姬"
  ]
 },
 {
  "code": 3,
  "name": "珊瑚宫心海",
  "seq": 5,
  "id": "10000054",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Sangonomiya Kokomi",
   "Kokomi",
   "心海",
   "军师",
   "珊瑚宫",
   "书记",
   "观赏鱼",
   "水母",
   "鱼",
   "美人鱼"
  ]
 },
 {
  "code": 3,
  "name": "夜兰",
  "seq": 6,
  "id": "10000060",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Yelan",
   "夜阑",
   "叶澜",
   "腋兰",
   "夜天后"
  ]
 },
 {
  "code": 3,
  "name": "神里绫人",
  "seq": 7,
  "id": "10000066",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Kamisato Ayato",
   "Ayato",
   "绫人",
   "神里凌人",
   "凌人",
   "0人",
   "神人",
   "零人",
   "大舅哥"
  ]
 },
 {
  "code": 3,
  "name": "妮露",
  "seq": 8,
  "id": "10000070",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Nilou",
   "尼露",
   "妮璐",
   "舞娘",
   "红牛"
  ]
 },
 {
  "code": 3,
  "name": "坎蒂丝",
  "seq": 9,
  "id": "10000072",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Candace",
   "坎迪斯"
  ]
 },
 {
  "code": 3,
  "name": "那维莱特",
  "seq": 10,
  "id": "10000087",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Neuvillette",
   "那维",
   "水龙王",
   "水龙",
   "审判官",
   "海獭",
   "龙王",
   "最高审判官",
   "水之龙王"
  ]
 },
 {
  "code": 3,
  "name": "芙宁娜",
  "seq": 11,
  "id": "10000089",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Furina",
   "Focalors",
   "水神",
   "芙芙",
   "芙卡洛斯",
   "傻芙芙"
  ]
 },
 {
  "code": 3,
  "name": "希格雯",
  "seq": 12,
  "id": "10000095",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Sigewinne",
   "希格文",
   "护士",
   "护士长"
  ]
 },
 {
  "code": 3,
  "name": "玛拉妮",
  "seq": 13,
  "id": "10000102",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Mualani",
   "马拉尼",
   "鲨鱼妹",
   "海豹妹",
   "海豹",
   "纳塔鲨",
   "逐浪客"
  ]
 },
 {
  "code": 3,
  "name": "塔利雅",
  "seq": 14,
  "id": "10000115",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Dahlia",
   "塔利亚",
   "塔丽雅",
   "主祭",
   "助祭"
  ]
 },
 {
  "code": 3,
  "name": "爱诺",
  "seq": 15,
  "id": "10000121",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Aino"
  ]
 },
 {
  "code": 3,
  "name": "哥伦比娅",
  "seq": 16,
  "id": "10000125",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Columbina",
   "少女",
   "库塔尔",
   "月神",
   "月之少女"
  ]
 },
 {
  "code": 3,
  "name": "沃雅妮莎",
  "seq": 17,
  "id": "10000140",
  "element": 3,
  "elementName": "水元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "沃",
   "水妖",
   "Vodyanitsa"
  ]
 },
 {
  "code": 4,
  "name": "丽莎",
  "seq": 1,
  "id": "10000006",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Lisa",
   "图书管理员",
   "图书馆管理员",
   "蔷薇魔女",
   "阿姨"
  ]
 },
 {
  "code": 4,
  "name": "雷泽",
  "seq": 2,
  "id": "10000020",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Razor",
   "狼少年",
   "狼崽子",
   "狼崽",
   "卢皮卡",
   "小狼",
   "小狼狗",
   "狼孩"
  ]
 },
 {
  "code": 4,
  "name": "北斗",
  "seq": 3,
  "id": "10000024",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Beidou",
   "大姐头",
   "大姐",
   "无冕的龙王"
  ]
 },
 {
  "code": 4,
  "name": "菲谢尔",
  "seq": 4,
  "id": "10000031",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Fischl",
   "皇女",
   "小艾米",
   "小艾咪",
   "奥兹",
   "断罪皇女",
   "中二病",
   "中二少女",
   "中二皇女",
   "奥兹发射器"
  ]
 },
 {
  "code": 4,
  "name": "刻晴",
  "seq": 5,
  "id": "10000042",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Keqing",
   "刻情",
   "氪晴",
   "刻师傅",
   "刻师父",
   "牛杂",
   "牛杂师傅",
   "斩尽牛杂",
   "免疫",
   "免疫免疫",
   "屁斜剑法",
   "玉衡星",
   "阿晴",
   "啊晴",
   "璃月雷神"
  ]
 },
 {
  "code": 4,
  "name": "雷电将军",
  "seq": 6,
  "id": "10000052",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Raiden Shogun",
   "Raiden",
   "雷神",
   "将军",
   "雷军",
   "巴尔",
   "阿影",
   "影",
   "巴尔泽布",
   "煮饭婆",
   "奶香一刀",
   "无想一刀",
   "宅女"
  ]
 },
 {
  "code": 4,
  "name": "九条裟罗",
  "seq": 7,
  "id": "10000056",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kujou Sara",
   "Sara",
   "九条",
   "九条沙罗",
   "裟罗",
   "沙罗",
   "天狗"
  ]
 },
 {
  "code": 4,
  "name": "八重神子",
  "seq": 8,
  "id": "10000058",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Yae Miko",
   "Miko",
   "八重",
   "神子",
   "狐狸",
   "想得美哦",
   "巫女",
   "屑狐狸",
   "骚狐狸",
   "八重宫司",
   "婶子",
   "小八",
   "八重寄子",
   "寄子",
   "八神虫子",
   "八神重子"
  ]
 },
 {
  "code": 4,
  "name": "久岐忍",
  "seq": 9,
  "id": "10000065",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kuki Shinobu",
   "Kuki",
   "Shinobu",
   "97忍",
   "小忍",
   "久歧忍",
   "97",
   "茄忍",
   "茄子",
   "紫茄子",
   "阿忍",
   "忍姐"
  ]
 },
 {
  "code": 4,
  "name": "多莉",
  "seq": 10,
  "id": "10000068",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Dori",
   "多利",
   "多力",
   "奸商"
  ]
 },
 {
  "code": 4,
  "name": "赛诺",
  "seq": 11,
  "id": "10000071",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Cyno",
   "塞诺",
   "胡狼",
   "大风纪官",
   "大风机关"
  ]
 },
 {
  "code": 4,
  "name": "赛索斯",
  "seq": 12,
  "id": "10000097",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Sethos",
   "塞索斯",
   "塞索思",
   "赛索思"
  ]
 },
 {
  "code": 4,
  "name": "克洛琳德",
  "seq": 13,
  "id": "10000098",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Clorinde",
   "琳德",
   "科洛琳德",
   "克洛林德",
   "克罗林德",
   "苹果姐"
  ]
 },
 {
  "code": 4,
  "name": "欧洛伦",
  "seq": 14,
  "id": "10000105",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Ororon",
   "庇笛",
   "孙子",
   "大孙子",
   "蝙蝠侠"
  ]
 },
 {
  "code": 4,
  "name": "伊安珊",
  "seq": 15,
  "id": "10000110",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Iansan",
   "123",
   "伊安姗",
   "教练",
   "依安珊"
  ]
 },
 {
  "code": 4,
  "name": "瓦雷莎",
  "seq": 16,
  "id": "10000111",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Varesa",
   "瓦蕾莎",
   "瓦蕾沙",
   "瓦蕾砂",
   "瓦雷沙",
   "牛头人",
   "牛战士",
   "牛牛",
   "雷牛",
   "雷牛牛",
   "奶牛",
   "粉牛"
  ]
 },
 {
  "code": 4,
  "name": "伊涅芙",
  "seq": 17,
  "id": "10000116",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Ineffa",
   "机器人",
   "机娘"
  ]
 },
 {
  "code": 4,
  "name": "菲林斯",
  "seq": 18,
  "id": "10000120",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Flins"
  ]
 },
 {
  "code": 4,
  "name": "阿罗夏",
  "seq": 19,
  "id": "10000148",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Alyosha"
  ]
 },
 {
  "code": 4,
  "name": "瓦列里",
  "seq": 20,
  "id": "10000137",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Valeriy"
  ]
 },
 {
  "code": 4,
  "name": "米提亚",
  "seq": 21,
  "id": "10000136",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Mitya",
   "米神",
   "天才小子"
  ]
 },
 {
  "code": 4,
  "name": "达妮卡",
  "seq": 22,
  "id": "10000147",
  "element": 4,
  "elementName": "雷元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Danica"
  ]
 },
 {
  "code": 5,
  "name": "琴",
  "seq": 1,
  "id": "10000003",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Jean",
   "团长",
   "代理团长",
   "琴团长",
   "蒲公英骑士"
  ]
 },
 {
  "code": 5,
  "name": "温迪",
  "seq": 2,
  "id": "10000022",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Venti",
   "温蒂",
   "风神",
   "卖唱的",
   "巴巴托斯",
   "巴巴脱丝",
   "芭芭托斯",
   "芭芭脱丝",
   "干点正事",
   "不干正事",
   "吟游诗人",
   "诶嘿",
   "唉嘿",
   "摸鱼"
  ]
 },
 {
  "code": 5,
  "name": "魈",
  "seq": 3,
  "id": "10000026",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Xiao",
   "打桩机",
   "插秧",
   "三眼五显仙人",
   "三眼五显真人",
   "降魔大圣",
   "护法夜叉",
   "快乐风男",
   "无聊",
   "靖妖傩舞",
   "矮子仙人",
   "三点五尺仙人",
   "跳跳虎",
   "风夜叉"
  ]
 },
 {
  "code": 5,
  "name": "砂糖",
  "seq": 4,
  "id": "10000043",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Sucrose",
   "sucrose"
  ]
 },
 {
  "code": 5,
  "name": "枫原万叶",
  "seq": 5,
  "id": "10000047",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Kaedehara Kazuha",
   "Kazuha",
   "万叶",
   "叶天帝",
   "天帝",
   "叶师傅"
  ]
 },
 {
  "code": 5,
  "name": "早柚",
  "seq": 6,
  "id": "10000053",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Sayu",
   "小狸猫",
   "狸猫",
   "忍者",
   "貉"
  ]
 },
 {
  "code": 5,
  "name": "鹿野院平藏",
  "seq": 7,
  "id": "10000059",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "shikanoin heizou",
   "Heizou",
   "鹿野苑",
   "鹿野院",
   "平藏",
   "鹿野苑平藏",
   "小鹿"
  ]
 },
 {
  "code": 5,
  "name": "流浪者",
  "seq": 8,
  "id": "10000075",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Wanderer",
   "散兵",
   "国崩",
   "雷电国崩",
   "大炮",
   "雷电大炮",
   "雷大炮",
   "伞兵",
   "斯卡拉姆齐"
  ]
 },
 {
  "code": 5,
  "name": "珐露珊",
  "seq": 9,
  "id": "10000076",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Faruzan",
   "法露珊",
   "法璐珊",
   "法露姗",
   "法璐姗",
   "珐露姗",
   "珐璐姗",
   "百岁珊",
   "百岁山",
   "前辈",
   "仙贝"
  ]
 },
 {
  "code": 5,
  "name": "琳妮特",
  "seq": 10,
  "id": "10000083",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Lynette",
   "林妮特",
   "林尼特",
   "琳尼特",
   "女魔术师",
   "魔术猫",
   "魔术喵",
   "登登"
  ]
 },
 {
  "code": 5,
  "name": "闲云",
  "seq": 11,
  "id": "10000093",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Xianyun",
   "流云",
   "刘云",
   "留云",
   "野鹤",
   "那个女人",
   "留云借风",
   "留云借风真君",
   "很会聊天",
   "很会聊天真君"
  ]
 },
 {
  "code": 5,
  "name": "恰斯卡",
  "seq": 12,
  "id": "10000104",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Chasca",
   "武卡",
   "调停人",
   "鸟人"
  ]
 },
 {
  "code": 5,
  "name": "蓝砚",
  "seq": 13,
  "id": "10000108",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Lanyan",
   "蓝燕",
   "兰砚",
   "兰燕",
   "藤编师",
   "风鹰侠",
   "蓝研",
   "蓝颜",
   "兰颜"
  ]
 },
 {
  "code": 5,
  "name": "梦见月瑞希",
  "seq": 14,
  "id": "10000109",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Yumemizuki Mizuki",
   "Mizuki",
   "梦见",
   "梦见月",
   "瑞希",
   "瑞幸",
   "木更",
   "梗小姐",
   "食梦貘",
   "梦魔",
   "魅魔",
   "心理医生",
   "心理诊疗师"
  ]
 },
 {
  "code": 5,
  "name": "伊法",
  "seq": 15,
  "id": "10000113",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Ifa",
   "哥们",
   "医生"
  ]
 },
 {
  "code": 5,
  "name": "雅珂达",
  "seq": 16,
  "id": "10000124",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Jahoda"
  ]
 },
 {
  "code": 5,
  "name": "法尔伽",
  "seq": 17,
  "id": "10000128",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Varka",
   "团长",
   "法尔加"
  ]
 },
 {
  "code": 5,
  "name": "布伦妮",
  "seq": 18,
  "id": "10000132",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Prune"
  ]
 },
 {
  "code": 5,
  "name": "薇斯纳",
  "seq": 19,
  "id": "10000143",
  "element": 5,
  "elementName": "风元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "没头脑",
   "风仙",
   "Vesna"
  ]
 },
 {
  "code": 6,
  "name": "凝光",
  "seq": 1,
  "id": "10000027",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Ningguang",
   "富婆",
   "天权星",
   "天权"
  ]
 },
 {
  "code": 6,
  "name": "钟离",
  "seq": 2,
  "id": "10000030",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Zhongli",
   "摩拉克斯",
   "岩王爷",
   "岩神",
   "钟师傅",
   "天动万象",
   "岩王帝君",
   "未来可期",
   "帝君",
   "拒收病婿"
  ]
 },
 {
  "code": 6,
  "name": "诺艾尔",
  "seq": 3,
  "id": "10000034",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Noelle",
   "女仆",
   "高达",
   "岩王帝姬"
  ]
 },
 {
  "code": 6,
  "name": "阿贝多",
  "seq": 4,
  "id": "10000038",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Albedo",
   "可莉哥哥",
   "升降机",
   "升降台",
   "电梯",
   "白垩之子",
   "贝爷",
   "白垩",
   "阿贝少",
   "花呗多",
   "阿贝夕",
   "阿师傅"
  ]
 },
 {
  "code": 6,
  "name": "五郎",
  "seq": 5,
  "id": "10000055",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Gorou",
   "柴犬",
   "土狗",
   "希娜",
   "希娜小姐"
  ]
 },
 {
  "code": 6,
  "name": "荒泷一斗",
  "seq": 6,
  "id": "10000057",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Arataki Itto",
   "Itto",
   "荒龙一斗",
   "荒泷天下第一斗",
   "一斗",
   "一抖",
   "荒泷",
   "1斗",
   "岩牛",
   "岩牛牛",
   "斗战岩牛",
   "斗子哥",
   "牛子哥",
   "牛子",
   "孩子王",
   "斗虫",
   "巧乐兹",
   "放牛的"
  ]
 },
 {
  "code": 6,
  "name": "云堇",
  "seq": 7,
  "id": "10000064",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Yun Jin",
   "yun jin",
   "云瑾",
   "云先生",
   "云锦",
   "神女劈观"
  ]
 },
 {
  "code": 6,
  "name": "娜维娅",
  "seq": 8,
  "id": "10000091",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "navia",
   "大小姐",
   "刺玫会",
   "黄豆",
   "流汗黄豆",
   "黄豆姐",
   "娜薇娅",
   "娜薇雅",
   "娜维雅"
  ]
 },
 {
  "code": 6,
  "name": "千织",
  "seq": 9,
  "id": "10000094",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Chiori",
   "千只",
   "设计师",
   "裁缝",
   "千织屋老板"
  ]
 },
 {
  "code": 6,
  "name": "卡齐娜",
  "seq": 10,
  "id": "10000100",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kachina",
   "卡奇娜",
   "卡齐纳",
   "卡齐那",
   "卡其那",
   "冲天钻钻",
   "岩莉莉"
  ]
 },
 {
  "code": 6,
  "name": "希诺宁",
  "seq": 11,
  "id": "10000103",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Xilonen",
   "豹女",
   "岩大猫",
   "大岩猫",
   "岩猫",
   "岩猫猫",
   "西诺宁"
  ]
 },
 {
  "code": 6,
  "name": "兹白",
  "seq": 12,
  "id": "10000126",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Zibai",
   "白马仙人",
   "白马"
  ]
 },
 {
  "code": 6,
  "name": "叶洛亚",
  "seq": 13,
  "id": "10000127",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Illuga",
   "少爷",
   "小少爷"
  ]
 },
 {
  "code": 6,
  "name": "莉奈娅",
  "seq": 14,
  "id": "10000130",
  "element": 6,
  "elementName": "岩元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Linnea"
  ]
 },
 {
  "code": 7,
  "name": "绮良良",
  "seq": 1,
  "id": "10000061",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kirara",
   "大猫猫",
   "大喵喵",
   "稻妻猫猫",
   "绮娘娘",
   "琦良良",
   "良良",
   "快递员",
   "草猫",
   "草猫猫",
   "草喵",
   "草喵喵",
   "猫又"
  ]
 },
 {
  "code": 7,
  "name": "柯莱",
  "seq": 2,
  "id": "10000067",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Collei",
   "柯来",
   "科莱",
   "科来",
   "小天使",
   "须弥安柏",
   "草安柏",
   "须弥飞行冠军"
  ]
 },
 {
  "code": 7,
  "name": "提纳里",
  "seq": 3,
  "id": "10000069",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Tighnari",
   "提那里",
   "小提",
   "驴"
  ]
 },
 {
  "code": 7,
  "name": "纳西妲",
  "seq": 4,
  "id": "10000073",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Nahida",
   "草神",
   "小吉祥",
   "大吉祥",
   "小草神",
   "大慈树王",
   "小吉祥草王",
   "草萝莉",
   "羽毛球",
   "摩诃善法大吉祥智慧主",
   "智慧主",
   "智慧之神",
   "布耶尔"
  ]
 },
 {
  "code": 7,
  "name": "瑶瑶",
  "seq": 5,
  "id": "10000077",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Yaoyao",
   "遥遥",
   "萝卜",
   "月桂"
  ]
 },
 {
  "code": 7,
  "name": "艾尔海森",
  "seq": 6,
  "id": "10000078",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Alhaitham",
   "海哥",
   "埃尔海森",
   "海森",
   "海参",
   "书记官"
  ]
 },
 {
  "code": 7,
  "name": "卡维",
  "seq": 7,
  "id": "10000081",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 4,
  "alias": [
   "Kaveh",
   "艾尔海森室友"
  ]
 },
 {
  "code": 7,
  "name": "白术",
  "seq": 8,
  "id": "10000082",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Baizhu",
   "长生",
   "白医生"
  ]
 },
 {
  "code": 7,
  "name": "艾梅莉埃",
  "seq": 9,
  "id": "10000099",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Emilie",
   "调香师",
   "艾梅",
   "香水设计师",
   "现场清理人"
  ]
 },
 {
  "code": 7,
  "name": "基尼奇",
  "seq": 10,
  "id": "10000101",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Kinich",
   "基哥",
   "基尼齐",
   "蜘蛛侠"
  ]
 },
 {
  "code": 7,
  "name": "菈乌玛",
  "seq": 11,
  "id": "10000119",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Lauma"
  ]
 },
 {
  "code": 7,
  "name": "奈芙尔",
  "seq": 12,
  "id": "10000122",
  "element": 7,
  "elementName": "草元素",
  "noElement": false,
  "rarity": 5,
  "alias": [
   "Nefer"
  ]
 }
];

const ELEMENTS = [
  { code: 0, name: '元素未定', color: '#9aa0a6' },
  { code: 1, name: '冰', color: '#8fe3ff' },
  { code: 2, name: '火', color: '#ff7a52' },
  { code: 3, name: '水', color: '#4cc2ff' },
  { code: 4, name: '雷', color: '#b98cff' },
  { code: 5, name: '风', color: '#6fe0b8' },
  { code: 6, name: '岩', color: '#ffd166' },
  { code: 7, name: '草', color: '#9ade4b' },
];

const ACTION_TYPES = [
  { code: 0, name: '战斗检查与标记', short: '检查与标记', cn: '仅为独立的战斗结束检测循环和不指定角色的标记动作预留的位置，可在“当前角色”下新增动作时选择' },
  { code: 1, name: '开盾', short: '开盾', cn: '开启护盾的技能当然是最优先的，并且要保证释放成功，护盾提供的是至关重要的抗打断能力和生存能力' },
  { code: 2, name: '先手', short: '先手', cn: '需要在开始爆发前一定时间释放的技能，和持续时间比较长的挂先手元素技能' },
  { code: 3, name: '后台输出', short: '后台', cn: '可以在后台持续造成较多伤害的技能，有这种技能的一般被认为是后台副C' },
  { code: 4, name: '辅助', short: '辅助', cn: '持续时间或次数有限的，具备减抗和增伤等效果的辅助技能，用于增加后续爆发伤害' },
  { code: 5, name: '爆发', short: '爆发', cn: '能在短时间内造成大量伤害的输出技能，可以挂额外优先级条目在关键辅助技能释放后优先执行' },
  { code: 6, name: '前台长轴输出', short: '前台', cn: '需要较长时间才能完全释放大量伤害的动作组，可以利用额外优先级条目在必要前置动作后一定时间内循环执行' },
  { code: 7, name: '回血或低收益技能', short: '低收益', cn: '包括回血技能在内的，伤害较低的技能，请绝对不要忘记挂额外优先级条目在低血量下优先执行回血技能' },
  { code: 8, name: '纯挂元素普攻', short: '元素普攻', cn: '字面意思，若没有其他动作可以执行，用普攻挂点元素与后台技能发生反应，并提供充能' },
  { code: 9, name: '兜底普攻/等待', short: '兜底', cn: '实在没有其他动作可以执行了，那就只能来点物理攻击了，或者至少得在日志里输出点什么' },
];
