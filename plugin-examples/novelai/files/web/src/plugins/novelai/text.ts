import { useLocale } from 'next-intl'

const TEXT = {
    zh: {
        description: '用你自己的 NovelAI 账号画图、改图、局部重绘和放大图片。填好密钥后，在 Agent 对话里点名要用 NovelAI 就行，每条消息画一张。',
        label: 'NovelAI API 密钥',
        help: '在 NovelAI 网站的账号设置里创建 Persistent API Token，粘贴到这里。密钥加密保存在这台服务器上，Agent 看不到。',
        save: '保存',
        checking: '正在验证',
        loading: '加载中',
        saved: '密钥已保存',
        unchecked: '暂时没能向 NovelAI 查到账号信息',
        planFree: '未订阅',
        trialOnly: 'NovelAI 的免费试用只能在它的网站上用，在这里画图需要订阅。',
        opusUsage: (percent: number) => `V5 用量剩 ${percent}%`,
        until: (date: string) => `${date} 到期`,
        replace: '更换',
        remove: '移除',
        cancel: '取消',
        invalidKey: 'NovelAI 不接受这个密钥，请检查是否复制完整',
        loadFailed: '加载 NovelAI 密钥失败',
        saveFailed: '没能向 NovelAI 验证密钥，请检查网络后重试',
        removeFailed: '移除密钥失败',
    },
    en: {
        description: 'Draw, change, repaint and enlarge images with your own NovelAI account. Once the key is saved, ask for NovelAI in an Agent conversation. One image per message.',
        label: 'NovelAI API key',
        help: 'Create a Persistent API Token in the account settings of the NovelAI website and paste it here. The key is stored encrypted on this server; the Agent cannot see it.',
        save: 'Save',
        checking: 'Checking',
        loading: 'Loading',
        saved: 'Key saved',
        unchecked: 'Could not ask NovelAI about the account right now',
        planFree: 'No subscription',
        trialOnly: 'NovelAI\'s free trial works only on its website. Drawing here needs a subscription.',
        opusUsage: (percent: number) => `${percent}% of V5 usage left`,
        until: (date: string) => `until ${date}`,
        replace: 'Replace',
        remove: 'Remove',
        cancel: 'Cancel',
        invalidKey: 'NovelAI does not accept this key. Check that you copied all of it.',
        loadFailed: 'Failed to load the NovelAI key',
        saveFailed: 'Could not check the key with NovelAI. Check the network and try again.',
        removeFailed: 'Failed to remove the key',
    },
}

export function useText() {
    return useLocale().startsWith('zh') ? TEXT.zh : TEXT.en
}
