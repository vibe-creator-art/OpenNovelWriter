import { getRequestConfig } from 'next-intl/server'

type Locale = 'zh' | 'en'

const locales: Locale[] = ['zh', 'en']
const defaultLocale: Locale = 'zh'

export default getRequestConfig(async ({ requestLocale }) => {
    let locale = await requestLocale

    // Validate that the incoming `locale` parameter is valid
    if (!locale || !locales.includes(locale as Locale)) {
        locale = defaultLocale
    }

    return {
        locale,
        messages: (await import(`../messages/${locale}.json`)).default
    }
})
