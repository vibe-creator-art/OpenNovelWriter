/**
 * pi-web-access settings (plan §5.6.1). The extension takes the path of DATA/agent/pi/web-search.json
 * from PI_CODING_AGENT_DIR when its module is evaluated, and reads parts of the file only once per
 * process. So ensureAgentEnvironment() writes the file before the first session, and web-access.ts
 * imports the extension only after that.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * pi-web-access uses a ChatGPT login only from a provider with this id. Each user's runtime
 * registers an alias under it for the bypass connection (connections.ts).
 */
export const CHATGPT_SEARCH_PROVIDER_ID = 'openai-codex'

/** Server-wide DeepSeek key for search. Not DEEPSEEK_API_KEY: Pi's deepseek provider would pick that up too. */
export const DEEPSEEK_SEARCH_KEY_ENV = 'ONW_DEEPSEEK_SEARCH_KEY'

/**
 * The settings V5 verified, without anything that opens pages or browsers on the server, clones
 * repositories or reads browser cookies. Search tries the user's ChatGPT subscription, then
 * DeepSeek (when the server has a key), then Exa, which needs no key.
 */
export function buildWebSearchConfig(env: NodeJS.ProcessEnv = process.env) {
    return {
        toolExposure: 'deferred',
        toolActivation: 'none',
        workflow: 'none',
        commands: {
            websearch: { enabled: false },
            curator: { enabled: false },
            search: { enabled: false },
            'google-account': { enabled: false },
        },
        allowBrowserCookies: false,
        autoOpenBrowser: false,
        githubClone: { enabled: false },
        fetch: { allowedModes: ['readable', 'raw'] },
        openaiSearchProviders: [CHATGPT_SEARCH_PROVIDER_ID],
        // A "$VAR" reference counts as configured even when the variable is empty, and then fails
        // instead of being skipped, so it is written only when the key is set.
        ...(env[DEEPSEEK_SEARCH_KEY_ENV]?.trim() ? { deepseekApiKey: `$${DEEPSEEK_SEARCH_KEY_ENV}` } : {}),
        searchRouting: {
            providers: ['openai', 'deepseek', 'exa'],
            fallbackOn: ['transient', 'quota', 'network', 'invalid-response', 'empty'],
        },
    }
}

export async function writeWebSearchConfig(piDir: string) {
    const target = path.join(piDir, 'web-search.json')
    const temp = `${target}.${process.pid}.tmp`
    await fs.writeFile(temp, `${JSON.stringify(buildWebSearchConfig(), null, 2)}\n`, { mode: 0o600 })
    await fs.rename(temp, target)
}
