/**
 * The session's boundary, enforced. The built-in AGENTS.md states it to the model ("安全边界"); this
 * module makes the tools keep to it (audit §20.4, layers A and B):
 *
 * - The file tools (read, grep, find, ls, write, edit) are checked before they run. They may read the
 *   workspace, the novel projection its novel/ links point into, and the skill folders in the prompt.
 *   They may write only under artifacts/.
 * - Shell commands run without the server's environment variables: the database location and the
 *   signing and credential secrets are not passed on. HOME and the temp folder point into the workspace.
 * - Shell commands are screened for paths that lead out of the workspace and for printing the
 *   environment. This stops habits such as drafts in /tmp. It is not a sandbox: a path built in a
 *   variable, or a file read from inside node or python, gets through. Isolating the shell (layer C)
 *   was decided against for now.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { BashSpawnHook, ExtensionFactory } from '@earendil-works/pi-coding-agent'

import { BASH_REDIRECTIONS, UNKNOWN, scanBash, scanPowerShell, type ShellToken, type ShellWord } from '@/lib/server/agent/shell-words'

export type WorkspaceScope = {
    /** The session workspace, every tool's working directory. */
    workspace: string
    /** The novel's projection, which the links under novel/ point into. Read-only. */
    novelRoot: string
    /** The skill folders listed in the session's prompt. Read-only. */
    skillRoots: readonly string[]
}

const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls'])
const WRITE_TOOLS = new Set(['write', 'edit'])

const code = (value: string) => `\`${value.replaceAll(UNKNOWN, '…')}\``

const blocked = {
    read: (raw: string) => `Blocked: ${code(raw)} is outside this session's workspace. You can read files in the workspace (novel/, artifacts/) and in the skill folders listed in the system prompt.`,
    novelWrite: 'Blocked: novel/ is read-only. Change the novel with ONW\'s tools (for example edit_chapter_content); write your own files under artifacts/.',
    workspaceWrite: (raw: string) => `Blocked: write files under artifacts/, not ${code(raw)}.`,
    outsideWrite: (raw: string) => `Blocked: ${code(raw)} is outside this session's workspace. Write files under artifacts/.`,
    commandPath: (word: string, temp: string) => `Blocked: the command names ${code(word)}, which is outside this session's workspace. Commands may use paths inside the workspace (relative paths such as novel/ and artifacts/) and the skill folders listed in the system prompt. Put drafts and scratch files under artifacts/; temporary files (${temp}) stay inside the workspace as well. Run programs by name, such as node, not by an absolute path.`,
    commandTilde: 'Blocked: ~ is not available in commands. Use paths relative to the workspace, which is the working directory.',
    commandEnvironment: 'Blocked: commands may not print environment variables. Commands run with a minimal environment (PATH, HOME, the temp folder, the locale); there is nothing else to read.',
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g

/** Pi's reading of /c/Users/… and /mnt/c/… on Windows (pi-coding-agent 1.8.0, normalizeWindowsShellPath). */
function normalizeWindowsShellPath(value: string) {
    if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return value
    const match = value.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i)
    if (!match) return value
    return `${match[1].toUpperCase()}:\\${match[2]?.replaceAll('/', '\\') ?? ''}`
}

/**
 * The file Pi's file tools open for `raw` (pi-coding-agent 1.8.0, resolveToCwd): unicode spaces made
 * plain, a leading @ dropped, ~ the server's home, file:// URLs, then relative to the working directory.
 * Pi does not export it, so it is repeated here; the tests pin the cases.
 */
export function resolveToolPath(raw: string, cwd: string) {
    let value = raw.replace(UNICODE_SPACES, ' ')
    if (value.startsWith('@')) value = value.slice(1)
    if (process.platform === 'win32') value = normalizeWindowsShellPath(value)
    if (value === '~') value = os.homedir()
    else if (value.startsWith('~/') || (process.platform === 'win32' && value.startsWith('~\\'))) value = path.join(os.homedir(), value.slice(2))
    else if (/^file:\/\//.test(value)) value = fileURLToPath(value)
    return path.resolve(cwd, value)
}

/**
 * Where `target` really is, every link followed. A path that does not exist yet resolves through its
 * nearest existing folder; a dangling link resolves to where writing through it would create a file.
 */
export function realTarget(target: string, linkHops = 0): string {
    try {
        return fs.realpathSync.native(target)
    } catch {
        // Missing, a dangling link, or not a folder on the way.
    }
    let link: string | undefined
    try {
        if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) link = fs.readlinkSync(target)
    } catch {
        // Treated as missing.
    }
    // A link loop past 40 hops fails for the tool as well; it is judged by where it sits.
    if (link !== undefined && linkHops < 40) return realTarget(path.resolve(path.dirname(target), link), linkHops + 1)
    const parent = path.dirname(target)
    if (parent === target) return target
    return path.join(realTarget(parent, linkHops), path.basename(target))
}

function isWithin(pathApi: typeof path.posix, root: string, target: string, foldCase: boolean) {
    const relative = foldCase
        ? pathApi.relative(root.toLowerCase(), target.toLowerCase())
        : pathApi.relative(root, target)
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relative))
}

/** Each path as given and as it really is, without repeats. */
function withRealPaths(paths: readonly string[]) {
    return [...new Set(paths.flatMap((entry) => {
        const resolved = path.resolve(entry)
        return [resolved, realTarget(resolved)]
    }))]
}

// ---------------------------------------------------------------------------
// Shell commands
// ---------------------------------------------------------------------------

export type ShellRules = {
    shell: 'bash' | 'powershell'
    /** The working directory, which relative paths are taken from. */
    workspace: string
    /** Folders a command may name, as given and as they really are. */
    roots: readonly string[]
    /** Single files a command may name: Pi's saved full output of an earlier command. */
    files: ReadonlySet<string>
    /** Names at the filesystem root, which tell /tmp/x from a pattern such as /^## /p (bash only). */
    rootEntries: ReadonlySet<string>
    /** macOS and Windows match paths regardless of case. */
    foldCase: boolean
}

/** Files every command may use. */
const DEVICE_FILES = new Set(['/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/stdin', '/dev/stdout', '/dev/stderr'])

/** Words after which the next word is still a command name. */
const COMMAND_PREFIXES = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'time', 'exec', 'command', 'builtin', 'nohup', 'sudo', 'xargs'])
const ENV_OPTIONS_WITH_VALUE = new Set(['-u', '--unset', '-C', '--chdir'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** Whether `env` at `start` runs a command, rather than printing the environment. */
function envRunsCommand(tokens: ShellToken[], start: number) {
    for (let k = start; k < tokens.length; k++) {
        const token = tokens[k]
        if (token.kind === 'op') {
            if (!BASH_REDIRECTIONS.has(token.text)) return false
            k++
            continue
        }
        if (token.data) continue
        if (token.text === '-S' || token.text.startsWith('--split-string')) return true
        if (token.text.startsWith('-')) {
            if (ENV_OPTIONS_WITH_VALUE.has(token.text)) k++
            continue
        }
        if (ASSIGNMENT.test(token.text)) continue
        return true
    }
    return false
}

/** `env` or `printenv` used to print the environment, in any command list of a bash command. */
function printsBashEnvironment(lists: ShellToken[][]) {
    for (const tokens of lists) {
        let expectCommand = true
        let redirectTarget = false
        for (let k = 0; k < tokens.length; k++) {
            const token = tokens[k]
            if (token.kind === 'op') {
                if (BASH_REDIRECTIONS.has(token.text)) redirectTarget = true
                else expectCommand = true
                continue
            }
            if (redirectTarget) {
                redirectTarget = false
                continue
            }
            if (!expectCommand || token.data || ASSIGNMENT.test(token.text)) continue
            if (COMMAND_PREFIXES.has(token.text)) continue
            expectCommand = false
            const name = token.text.split('/').pop()
            if (name === 'printenv') return true
            if (name === 'env' && !envRunsCommand(tokens, k + 1)) return true
        }
    }
    return false
}

/** A PowerShell word that reads the environment: the Env: drive or [Environment]::GetEnvironmentVariable(s). */
function readsPowerShellEnvironment(word: ShellWord) {
    return /^env:/i.test(word.text) || /GetEnvironmentVariables?$/i.test(word.text)
}

/** The parts of a word that may be a path: the word, and the value of NAME=value or --option=value. */
function pathCandidates(word: ShellWord, shell: ShellRules['shell']): Array<{ value: string; tilde: boolean }> {
    const candidates = [{ value: word.text, tilde: word.bareTildes.includes(0) }]
    const separator = shell === 'bash'
        ? /^(?:[A-Za-z_][A-Za-z0-9_]*|-{1,2}[A-Za-z0-9][\w-]*)=/.exec(word.text)
        : /^-[A-Za-z][\w-]*:/.exec(word.text)
    if (separator) {
        const start = separator[0].length
        candidates.push({ value: word.text.slice(start), tilde: word.bareTildes.includes(start) })
    }
    return candidates
}

/** Whether a word is an absolute path, rather than, say, a sed or awk pattern that starts with a slash. */
function isAbsoluteShellPath(value: string, rules: ShellRules) {
    if (rules.shell === 'powershell') return /^[A-Za-z]:(?:[\\/]|$)/.test(value) || /^(?:\\\\|\/\/)/.test(value)
    if (!value.startsWith('/')) return false
    const first = value.split('/').find(Boolean)
    if (first === undefined) return true
    return rules.rootEntries.has(rules.foldCase ? first.toLowerCase() : first)
}

/** Why a shell command is refused, or undefined when it may run. */
export function findShellViolation(command: string, rules: ShellRules): string | undefined {
    const pathApi = rules.shell === 'powershell' ? path.win32 : path.posix
    const lists = rules.shell === 'powershell' ? scanPowerShell(command) : scanBash(command)
    const words = lists.flat().filter((token): token is ShellWord => token.kind === 'word' && !token.data)

    if (rules.shell === 'bash' ? printsBashEnvironment(lists) : words.some(readsPowerShellEnvironment)) {
        return blocked.commandEnvironment
    }

    const fold = (value: string) => (rules.foldCase ? value.toLowerCase() : value)
    const files = new Set([...rules.files].map(fold))
    const allowed = (target: string) => DEVICE_FILES.has(target)
        || (rules.shell === 'bash' && target.startsWith('/dev/fd/'))
        || files.has(fold(target))
        || rules.roots.some((root) => isWithin(pathApi, root, target, rules.foldCase))
    const temp = rules.shell === 'powershell' ? '$env:TEMP' : 'mktemp, $TMPDIR'

    for (const word of words) {
        for (const candidate of pathCandidates(word, rules.shell)) {
            if (candidate.tilde) return blocked.commandTilde
            // An unknown part could be anything; the rest of the path is judged as written.
            const value = candidate.value.replaceAll(UNKNOWN, '_')
            if (isAbsoluteShellPath(value, rules)) {
                if (!allowed(pathApi.resolve(value))) return blocked.commandPath(candidate.value, temp)
            } else if (value.split(/[\\/]/).includes('..') && !candidate.value.startsWith(UNKNOWN)) {
                if (!allowed(pathApi.resolve(rules.workspace, value))) return blocked.commandPath(candidate.value, temp)
            }
        }
    }
    return undefined
}

let rootEntryCache: Set<string> | undefined

function rootEntries(foldCase: boolean) {
    rootEntryCache ??= new Set(fs.readdirSync('/').map((name) => (foldCase ? name.toLowerCase() : name)))
    return rootEntryCache
}

// ---------------------------------------------------------------------------
// The guard
// ---------------------------------------------------------------------------

export function createWorkspaceGuard(scope: WorkspaceScope) {
    const workspace = path.resolve(scope.workspace)
    const foldCase = process.platform === 'darwin' || process.platform === 'win32'
    const workspaceRoots = withRealPaths([workspace])
    const novelRoots = withRealPaths([path.join(workspace, 'novel'), scope.novelRoot])
    const writableRoots = withRealPaths([path.join(workspace, 'artifacts')])
    const readableRoots = withRealPaths([workspace, scope.novelRoot, ...scope.skillRoots])
    const outputFiles = new Set<string>()
    const within = (roots: readonly string[], target: string) => roots.some((root) => isWithin(path, root, target, false))

    const checkFile = (toolName: string, raw: string) => {
        const target = realTarget(resolveToolPath(raw, workspace))
        if (READ_TOOLS.has(toolName)) {
            return within(readableRoots, target) || outputFiles.has(target) ? undefined : blocked.read(raw)
        }
        if (within(writableRoots, target)) return undefined
        if (within(novelRoots, target)) return blocked.novelWrite
        return within(workspaceRoots, target) ? blocked.workspaceWrite(raw) : blocked.outsideWrite(raw)
    }

    const shellRules = (shell: ShellRules['shell']): ShellRules => ({
        shell,
        workspace,
        roots: readableRoots,
        files: outputFiles,
        rootEntries: shell === 'bash' ? rootEntries(foldCase) : new Set(),
        foldCase,
    })

    return {
        /** Why the call is refused, or undefined when it may run. */
        check(toolName: string, input: Record<string, unknown>): string | undefined {
            if (READ_TOOLS.has(toolName) || WRITE_TOOLS.has(toolName)) {
                return checkFile(toolName, typeof input.path === 'string' ? input.path : '.')
            }
            if ((toolName === 'bash' || toolName === 'powershell') && typeof input.command === 'string') {
                return findShellViolation(input.command, shellRules(toolName))
            }
            return undefined
        },
        /** Pi saved a long command's whole output to this file and named it in the result: it may be read. */
        allowOutputFile(file: string) {
            const resolved = path.resolve(file)
            outputFiles.add(resolved)
            outputFiles.add(realTarget(resolved))
        },
    }
}

/** Checks every tool call of one session before it runs; a refused call returns the reason to the model. */
export function createWorkspaceGuardExtension(scope: WorkspaceScope): ExtensionFactory {
    return (pi) => {
        const guard = createWorkspaceGuard(scope)
        pi.on('tool_call', (event) => {
            const reason = guard.check(event.toolName, event.input as Record<string, unknown>)
            return reason ? { block: true, reason } : undefined
        })
        pi.on('tool_result', (event) => {
            if (event.toolName !== 'bash' && event.toolName !== 'powershell') return
            const file = (event.details as { fullOutputPath?: unknown } | undefined)?.fullOutputPath
            if (typeof file === 'string') guard.allowOutputFile(file)
        })
    }
}

// ---------------------------------------------------------------------------
// The shell's environment
// ---------------------------------------------------------------------------

/** Kept from the server's environment: the search path and the locale. Nothing else is passed on. */
const POSIX_VARIABLES = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ']
/** Windows also needs its system folders and machine description; none of them holds a secret. */
const WINDOWS_VARIABLES = [
    'PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'OS',
    'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS',
    'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
    'ProgramData', 'PSModulePath',
]

/**
 * The environment of the session's shell commands, built from `env` (the server's, with Pi's tool
 * folder on PATH). The home and temp folders are the workspace's own, so a program that writes to
 * either stays inside it.
 */
export function createShellEnvironment(env: Readonly<Record<string, string | undefined>>, workspace: string, platform: NodeJS.Platform = process.platform) {
    const windows = platform === 'win32'
    const pathApi = windows ? path.win32 : path.posix
    const lookup = (name: string) => {
        if (!windows) return env[name]
        const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase())
        return key === undefined ? undefined : env[key]
    }
    const clean: Record<string, string> = {}
    for (const name of windows ? WINDOWS_VARIABLES : POSIX_VARIABLES) {
        const value = lookup(name)
        if (value !== undefined) clean[name] = value
    }
    const temp = pathApi.join(workspace, '.tmp')
    clean.HOME = workspace
    if (windows) {
        clean.USERPROFILE = workspace
        clean.APPDATA = pathApi.join(workspace, '.home', 'Roaming')
        clean.LOCALAPPDATA = pathApi.join(workspace, '.home', 'Local')
        clean.TEMP = temp
        clean.TMP = temp
    } else {
        clean.TMPDIR = temp
    }
    return clean
}

/** Pi's shell tools call this before every command; it swaps in the clean environment. */
export function createShellSpawnHook(workspace: string): BashSpawnHook {
    return (context) => {
        const env = createShellEnvironment(context.env, workspace)
        for (const folder of [env.TMPDIR, env.TEMP, env.APPDATA, env.LOCALAPPDATA]) {
            if (folder) fs.mkdirSync(folder, { recursive: true })
        }
        // Next's type for the environment insists on NODE_ENV, which the shell is not given.
        return { ...context, env: env as NodeJS.ProcessEnv }
    }
}
