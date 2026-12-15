import type { IconName } from 'lucide-react/dynamic.mjs'

/** An icon offered for a term category: its Lucide name, then the words that find it, Chinese first. */
export type TermIcon = { name: IconName; words: string }

export type TermIconGroupId = 'people' | 'places' | 'items' | 'powers' | 'nature' | 'other'

const icon = (name: IconName, words: string): TermIcon => ({ name, words })

/** By what a novel's categories are about. The picker lays them out nine to a row. */
export const TERM_ICON_GROUPS: ReadonlyArray<{ id: TermIconGroupId; icons: readonly TermIcon[] }> = [
    {
        id: 'people',
        icons: [
            icon('user-round', '人物 角色 person character'),
            icon('users', '人群 门派 组织 势力 group faction'),
            icon('crown', '王冠 皇室 帝王 国王 king royal'),
            icon('graduation-cap', '学位帽 学院 学生 师徒 student academy'),
            icon('baby', '婴儿 孩子 后代 child'),
            icon('venetian-mask', '面具 伪装 刺客 assassin'),
            icon('drama', '戏剧 身份 伪装 theater role'),
            icon('ghost', '鬼 魂 幽灵 spirit'),
            icon('skull', '骷髅 死亡 亡灵 反派 death undead villain'),
            icon('eye', '眼睛 瞳术 观察 vision'),
            icon('hand', '手 掌法 palm'),
            icon('footprints', '脚印 身法 轻功 行踪 steps movement'),
            icon('brain', '大脑 神识 精神 智慧 mind'),
            icon('heart', '心 感情 爱情 生命 love life'),
            icon('briefcase', '公文包 职业 工作 job work'),
            icon('chef-hat', '厨师帽 厨艺 美食 cook food'),
            icon('stethoscope', '听诊器 医术 医生 doctor medicine'),
            icon('fingerprint', '指纹 身份 线索 identity clue'),
        ],
    },
    {
        id: 'places',
        icons: [
            icon('castle', '城堡 城池 fortress city'),
            icon('landmark', '宫殿 宗门 庙堂 palace temple sect'),
            icon('house', '房子 家 住所 home'),
            icon('church', '教堂 信仰 教会 religion faith'),
            icon('store', '店铺 商铺 商会 shop'),
            icon('building-2', '高楼 公司 城市 company city'),
            icon('school', '学校 学院 academy'),
            icon('tent-tree', '营地 秘境 野外 camp wild'),
            icon('mountain', '山 山脉 山门 peak'),
            icon('map', '地图 地理 疆域 geography region'),
            icon('map-pin', '地点 位置 place location'),
            icon('compass', '罗盘 方向 探险 direction adventure'),
            icon('door-open', '门 入口 传送门 gate portal entrance'),
            icon('milestone', '境界 路标 阶段 等级 sign stage realm level'),
            icon('ship', '船 航行 飞舟 boat vessel'),
            icon('train-front', '火车 列车 交通 railway transport'),
            icon('rocket', '火箭 飞船 太空 space spaceship'),
            icon('globe', '世界 地球 国家 world country'),
        ],
    },
    {
        id: 'items',
        icons: [
            icon('sword', '剑 兵器 武器 weapon'),
            icon('swords', '双剑 战斗 对决 battle fight'),
            icon('shield', '盾 防御 护甲 defense armor'),
            icon('axe', '斧 兵器 weapon'),
            icon('bow-arrow', '弓箭 射术 archery weapon'),
            icon('hammer', '锤子 炼器 锻造 forge craft'),
            icon('anvil', '铁砧 炼器 锻造 forge smith'),
            icon('pickaxe', '镐 采矿 矿石 mine ore'),
            icon('gem', '宝石 灵石 珍宝 jewel treasure'),
            icon('coins', '钱币 货币 财富 money currency'),
            icon('scroll-text', '卷轴 功法 秘籍 文书 manual document'),
            icon('book-open', '书 典籍 知识 lore knowledge'),
            icon('key', '钥匙 线索 clue'),
            icon('flask-conical', '药剂 丹药 炼丹 实验 potion alchemy experiment'),
            icon('pill', '药丸 丹药 medicine'),
            icon('amphora', '陶罐 法器 古董 vessel relic antique'),
            icon('gift', '礼物 奖励 present reward'),
            icon('wrench', '扳手 工具 技术 tool technology'),
        ],
    },
    {
        id: 'powers',
        icons: [
            icon('sparkles', '天赋 灵气 异能 talent magic'),
            icon('wand-sparkles', '魔杖 法术 魔法 spell magic'),
            icon('zap', '雷 闪电 lightning thunder'),
            icon('flame', '火 火焰 异火 fire'),
            icon('droplet', '水 血 血脉 water blood'),
            icon('snowflake', '冰 雪 寒 ice snow'),
            icon('wind', '风 气 air'),
            icon('orbit', '星轨 阵法 轨道 formation planet'),
            icon('dna', '基因 血脉 种族 gene bloodline race'),
        ],
    },
    {
        id: 'nature',
        icons: [
            icon('leaf', '叶子 灵草 草药 herb plant'),
            icon('sprout', '嫩芽 种子 成长 seed growth'),
            icon('flower', '花 blossom'),
            icon('tree-pine', '树 森林 forest'),
            icon('sun', '太阳 日 光 light day'),
            icon('moon', '月亮 夜 night'),
            icon('star', '星星 重要 important'),
            icon('cloud', '云 天空 sky'),
            icon('waves', '海浪 海洋 河流 sea ocean river'),
            icon('paw-print', '爪印 妖兽 动物 beast animal'),
            icon('cat', '猫 宠物 pet'),
            icon('rabbit', '兔子 动物 animal'),
            icon('bird', '鸟 飞禽 animal'),
            icon('fish', '鱼 水族 animal'),
            icon('turtle', '乌龟 玄武 龟 tortoise animal'),
            icon('bug', '虫子 蛊 昆虫 insect'),
            icon('feather', '羽毛 写作 writing quill'),
            icon('clover', '三叶草 幸运 气运 luck'),
        ],
    },
    {
        id: 'other',
        icons: [
            icon('shapes', '图形 分类 通用 general category'),
            icon('trophy', '奖杯 比赛 成就 contest achievement'),
            icon('medal', '奖牌 荣誉 功勋 honor rank'),
            icon('target', '目标 任务 goal mission quest'),
            icon('scale', '天平 法律 规则 law rule justice'),
            icon('flag', '旗帜 阵营 国家 camp nation'),
            icon('calendar', '日历 事件 节日 event festival date'),
            icon('hourglass', '沙漏 时间 历史 time history'),
            icon('music', '音乐 音律 歌曲 song'),
            icon('palette', '调色盘 艺术 绘画 art painting'),
            icon('lightbulb', '灯泡 灵感 想法 idea'),
            icon('lock', '锁 秘密 封印 secret seal'),
            icon('megaphone', '喇叭 传闻 消息 rumor news'),
            icon('puzzle', '拼图 谜题 伏笔 mystery foreshadowing'),
            icon('bookmark', '书签 标记 mark'),
            icon('tag', '标签 label'),
            icon('camera', '相机 照片 影视 photo film'),
            icon('cpu', '芯片 科技 系统 chip technology system'),
        ],
    },
]

/** What an icon is called: its first Chinese word, or its Lucide name in words. */
export function termIconLabel({ name, words }: TermIcon, locale: string) {
    return locale.startsWith('zh') ? words.split(' ')[0] : name.replace(/-/g, ' ')
}

/** The groups with the icons `query` finds by name or word. A group's own name finds all of it. */
export function searchTermIcons(query: string, groupLabel: (id: TermIconGroupId) => string) {
    const wanted = query.trim().toLowerCase()
    return TERM_ICON_GROUPS
        .map(({ id, icons }) => {
            const label = groupLabel(id)
            if (!wanted || label.toLowerCase().includes(wanted)) return { id, label, icons }
            return { id, label, icons: icons.filter(({ name, words }) => words.includes(wanted) || name.replace(/-/g, ' ').includes(wanted)) }
        })
        .filter(({ icons }) => icons.length > 0)
}
