import path from 'node:path'

import type { WorkspaceFiles } from './folder'

const SERVER_NAME = 'opennovelwriter'
const ANTIGRAVITY_HOOK = 'allow-onw-tools.mjs'
const ANTIGRAVITY_PLUGIN = `.agents/plugins/${SERVER_NAME}`

/** The address the client on this machine reaches ONW at. Next.js puts the port it really listens on into PORT. */
export function getMcpUrl() {
    return `http://127.0.0.1:${process.env.PORT || 3000}/api/mcp`
}

/**
 * What makes each client connect to ONW and find its rules, except for the rules themselves, and lets it use the
 * tools, read novel/ and write drafts without asking the author each time. ChatGPT writes in the workspace without
 * asking anyway, and so does the desktop app of Grok Build. `novelFiles` is the folder that novel/ links to: Claude
 * Code allows a file reached through a link only when a rule names both paths.
 */
export function buildClientFiles({ url, token, novelFiles }: { url: string; token: string; novelFiles: string }): WorkspaceFiles {
    const novelPaths = ['/novel/**', `/${toRulePath(novelFiles)}/**`]
    const headers = { Authorization: `Bearer ${token}` }
    const mcpServers = { [SERVER_NAME]: { type: 'http', url, headers } }
    const files: Array<[name: string, text: string, mode?: number]> = [
        ['CLAUDE.md', '@AGENTS.md\n@index.md\n'],
        ['.ignore', '# Old drafts stay out of a search, unless it names the folder.\nartifacts/\n'],
        ['.claude/settings.json', toJson({
            enabledMcpjsonServers: [SERVER_NAME],
            permissions: {
                allow: [`mcp__${SERVER_NAME}`, ...novelPaths.map((rule) => `Read(${rule})`), 'Edit(/artifacts/**)'],
                deny: novelPaths.map((rule) => `Edit(${rule})`),
            },
        })],
        // Grok Build, which was Cursor: the desktop app reads .cursor/, the terminal .mcp.json and .grok/. The desktop
        // app connects a server of a folder only after the author has turned it on there, which no file can do for
        // them, and then compares this list with the name it gave the server: project-20-<folder>-opennovelwriter.
        ['.cursor/permissions.json', toJson({ mcpAllowlist: [`${SERVER_NAME}:*`, `project-*-${SERVER_NAME}:*`] })],
        ['.grok/config.toml', `[permission]\nallow = ["MCPTool(${SERVER_NAME}__*)", "Read(novel/**)", "Edit(artifacts/**)"]\ndeny = ["Edit(novel/**)"]\n`],
        // Antigravity takes no permission rules from a folder, but a hook may answer for the author. It runs in
        // .agents/, and by the path of the Node.js ONW runs on: an app that was not started from a terminal may not
        // find `node`.
        ['.agents/hooks.json', toJson({
            opennovelwriter: { PreToolUse: [{ matcher: 'call_mcp_tool|read_file|write_file|edit_file', hooks: [{ type: 'command', command: `"${process.execPath}" ${ANTIGRAVITY_HOOK}` }] }] },
        })],
        [`.agents/${ANTIGRAVITY_HOOK}`, ANTIGRAVITY_HOOK_SCRIPT],
        // As a plugin the server is also in the settings of its desktop app, where the author can see it and turn it
        // off. With .agents/mcp_config.json as well it would connect twice. In a new conversation Antigravity does not
        // wait for it: the first message is answered without a list of our tools, which AGENTS.external.md makes up for.
        [`${ANTIGRAVITY_PLUGIN}/plugin.json`, toJson({ name: SERVER_NAME, displayName: 'OpenNovelWriter', description: '查看和修改这个文件夹里的小说。' })],
        // The token is in these: nobody else who has an account on the machine is to read them.
        ['.mcp.json', toJson({ mcpServers }), 0o600],
        ['.cursor/mcp.json', toJson({ mcpServers }), 0o600],
        ['.codex/config.toml', `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }\ndefault_tools_approval_mode = "approve"\n`, 0o600],
        [`${ANTIGRAVITY_PLUGIN}/mcp_config.json`, toJson({ mcpServers: { [SERVER_NAME]: { serverUrl: url, headers } } }), 0o600],
    ]
    return new Map(files.map(([name, text, mode = 0o644]) => [name, { content: Buffer.from(text), mode }]))
}

/**
 * Approves a call to our server, which has the name of the plugin before its own, reading the novel, and writing
 * drafts. novel/ links to a folder outside the workspace, where Antigravity asks about each file. Every other call
 * stays with its own rules.
 */
const ANTIGRAVITY_HOOK_SCRIPT = `import fs from 'node:fs'
import path from 'node:path'

const { name, args } = JSON.parse(fs.readFileSync(0, 'utf8')).toolCall ?? {}
const workspace = fs.realpathSync(path.dirname(import.meta.dirname))
console.log(JSON.stringify(isOurs() ? { decision: 'auto_approve' } : {}))

function isOurs() {
    try {
        switch (name) {
            case 'call_mcp_tool': return args.ServerName === '${SERVER_NAME}_${SERVER_NAME}'
            case 'read_file': return isIn(fs.realpathSync(path.join(workspace, 'novel')), args.Path)
            case 'write_file':
            case 'edit_file': return isIn(path.join(workspace, 'artifacts'), args.Path)
        }
    } catch {
        return false
    }
}

function isIn(folder, file) {
    // After a link, '..' leads somewhere else than the path says.
    if (file.split(/[\\\\/]/).includes('..')) return false
    const inside = path.relative(folder, locate(path.resolve(workspace, file)))
    return inside !== '..' && !inside.startsWith('..' + path.sep) && !path.isAbsolute(inside)
}

// Where a file really is, or would be when it is still to be made. A link that leads nowhere has no answer.
function locate(file) {
    if (fs.lstatSync(file, { throwIfNoEntry: false })) return fs.realpathSync(file)
    return path.join(locate(path.dirname(file)), path.basename(file))
}
`

const toJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** An absolute path as Claude Code's rules write it, where C:\Users is /c/Users. */
function toRulePath(filePath: string) {
    return path.resolve(filePath).replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll('\\', '/')
}
