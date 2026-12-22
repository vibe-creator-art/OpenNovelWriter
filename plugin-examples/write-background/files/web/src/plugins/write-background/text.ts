import { useLocale } from 'next-intl'

// A plugin keeps its texts in its own files: the app's message files change with almost every update.
const TEXT = {
    zh: {
        title: '写作背景',
        set: '设为写作背景',
        unset: '取消写作背景',
        current: '当前写作背景',
        veil: '遮罩浓度',
        clear: '清除背景',
        hint: '在词条的「画廊」里点开一张图，选「设为写作背景」。',
        missing: '图片已经不在了，现在显示的是普通背景。',
    },
    en: {
        title: 'Writing background',
        set: 'Set as writing background',
        unset: 'Clear writing background',
        current: 'Current writing background',
        veil: 'Veil',
        clear: 'Clear background',
        hint: 'Open an image in the gallery of a term and choose “Set as writing background”.',
        missing: 'The image is gone, so the normal background is shown.',
    },
}

export function useText() {
    return useLocale().startsWith('zh') ? TEXT.zh : TEXT.en
}
