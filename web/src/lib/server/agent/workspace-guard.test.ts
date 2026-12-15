import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, test } from 'node:test'

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai'
import {
    createAgentSession,
    createBashToolDefinition,
    DefaultResourceLoader,
    ModelRuntime,
    SessionManager,
    SettingsManager,
    type ToolDefinition,
} from '@earendil-works/pi-coding-agent'

import { UNKNOWN, scanBash, type ShellToken } from './shell-words'
import {
    createShellEnvironment,
    createShellSpawnHook,
    createWorkspaceGuard,
    createWorkspaceGuardExtension,
    findShellViolation,
    resolveToolPath,
    type ShellRules,
} from './workspace-guard'

const words = (lists: ShellToken[][], index = 0) => lists[index].flatMap((token) => (token.kind === 'word' ? [token.text] : []))

describe('scanning bash', () => {
    test('quotes, escapes and variables', () => {
        assert.deepEqual(words(scanBash(`echo 'a b' "c $HOME d" e\\ f`)), ['echo', 'a b', `c ${UNKNOWN} d`, 'e f'])
    })

    test('heredoc bodies and comments are not words', () => {
        const lists = scanBash("cat > artifacts/x.md <<'EOF'\nfrom /tmp/x and ~/y and ../..\nEOF\nls # /etc\n\tcat <<-END\n\t/etc/passwd\n\tEND\npwd")
        assert.deepEqual(words(lists), ['cat', 'artifacts/x.md', 'ls', 'cat', 'pwd'])
    })

    test('a descriptor number belongs to its redirection', () => {
        assert.deepEqual(words(scanBash('ls novel 2>/dev/null 2>&1')), ['ls', 'novel', '/dev/null', '1'])
    })

    test('substitutions are command lists of their own', () => {
        const lists = scanBash('echo "x=$(cat /etc/hosts)" `printenv` <(sort a)')
        assert.deepEqual(words(lists, 0), ['echo', `x=${UNKNOWN}`, UNKNOWN, UNKNOWN])
        assert.deepEqual(lists.slice(1).map((list) => words([list])), [['cat', '/etc/hosts'], ['printenv'], ['sort', 'a']])
    })

    test('here-string text is data', () => {
        const [list] = scanBash('cat <<< /etc/hosts')
        assert.deepEqual(list.filter((token) => token.kind === 'word').map((token) => token.kind === 'word' && token.data), [false, true])
    })
})

describe('shell commands', () => {
    const bash: ShellRules = {
        shell: 'bash',
        workspace: '/data/sessions/u/s1',
        roots: ['/data/sessions/u/s1', '/data/novels/u/n1', '/app/agent-core/skills/onw-pet-studio'],
        files: new Set(['/var/folders/xy/T/pi-bash-0123456789abcdef.log']),
        rootEntries: new Set(['tmp', 'etc', 'usr', 'dev', 'proc', 'var', 'data', 'app']),
        foldCase: false,
    }
    const allowed = (command: string) => assert.equal(findShellViolation(command, bash), undefined, command)
    const refused = (command: string, pattern: RegExp) => assert.match(findShellViolation(command, bash) ?? 'allowed', pattern, command)

    test('ordinary commands in the workspace run', () => {
        allowed('ls novel/chapters && head -40 novel/chapters.md | tail -5')
        allowed("sed -n '/^## /p' novel/outline.md; awk '/chapter_id/ {print}' novel/chapters.md")
        allowed("grep -E '/(a|b)/' artifacts/x.txt")
        allowed('node "/app/agent-core/skills/onw-pet-studio/scripts/pet.mjs" build --run artifacts/pets/run1')
        allowed('cat "/data/sessions/u/s1/artifacts/a b.md" 2>/dev/null')
        allowed('cd /data/sessions/u/s1 && ls novel/../artifacts')
        allowed('cat /data/novels/u/n1/chapters.md')
        allowed("cat > artifacts/draft.md << 'EOF'\n写到 /tmp/x，回到 ~ 和 ../.. 都只是正文\nEOF")
        allowed('t=$(mktemp) && echo x > "$t" && wc -c "$TMPDIR"/x')
        allowed('env LC_ALL=C sort artifacts/x.txt')
        allowed('curl -s "https://example.com/a?x=/etc/passwd"')
        allowed('echo a~b && [[ $x =~ ^a ]]')
        allowed('sed -n 1,40p /var/folders/xy/T/pi-bash-0123456789abcdef.log')
    })

    test('paths outside the workspace are refused', () => {
        refused("cat > /tmp/ch145.txt << 'EOF'\n正文\nEOF", /`\/tmp\/ch145\.txt`/)
        refused('ls ..', /outside/)
        refused('cat novel/../../other/x.md', /outside/)
        refused('cat /etc/hosts', /`\/etc\/hosts`/)
        refused('find / -name x', /`\/`/)
        refused('ls /tmp/*', /outside/)
        refused('echo $(cat /etc/passwd)', /\/etc\/passwd/)
        refused('python3 run.py --out=/tmp/x', /\/tmp\/x/)
        refused('FOO=/etc/x node a.js', /\/etc\/x/)
        refused('cat /data/sessions/u/s10/artifacts/x', /outside/)
        refused('diff <(cat /etc/a) artifacts/b', /\/etc\/a/)
        refused('/usr/local/bin/node a.js', /by name/)
        refused('sed -n 1p /var/folders/xy/T/pi-bash-ffffffffffffffff.log', /outside/)
    })

    test('~ is refused', () => {
        refused('cd ~ && ls', /~ is not available/)
        refused('ls ~/Desktop', /~ is not available/)
        refused('HOME_COPY=~/x cp a b', /~ is not available/)
    })

    test('printing the environment is refused', () => {
        refused('env', /environment/)
        refused('env | grep KEY', /environment/)
        refused('printenv HOME', /environment/)
        refused('/usr/bin/env -u X', /environment/)
        refused('ls && echo $(printenv)', /environment/)
        refused('if true; then env; fi', /environment/)
    })

    const powershell: ShellRules = {
        shell: 'powershell',
        workspace: 'C:\\Data\\sessions\\u\\s1',
        roots: ['C:\\Data\\sessions\\u\\s1', 'C:\\App\\agent-core\\skills\\onw-pet-studio'],
        files: new Set(),
        rootEntries: new Set(),
        foldCase: true,
    }
    const psAllowed = (command: string) => assert.equal(findShellViolation(command, powershell), undefined, command)
    const psRefused = (command: string, pattern: RegExp) => assert.match(findShellViolation(command, powershell) ?? 'allowed', pattern, command)

    test('PowerShell follows the same rules', () => {
        psAllowed('Get-Content novel\\chapters.md | Select-Object -First 20')
        psAllowed('node "C:\\App\\agent-core\\skills\\onw-pet-studio\\scripts\\pet.mjs" check --package artifacts\\p')
        psAllowed('Get-Content c:\\data\\sessions\\u\\s1\\artifacts\\x.md')
        psAllowed("$t = @'\nC:\\Windows\\win.ini\n'@\nSet-Content artifacts\\x.txt $t")
        psRefused('Get-Content C:\\Windows\\win.ini', /outside/)
        psRefused('Get-ChildItem ..', /outside/)
        psRefused('Set-Content -Path:C:\\temp\\x.txt -Value a', /outside/)
        psRefused('Get-Content \\\\server\\share\\x', /outside/)
        psRefused('Write-Output $(Get-Content C:\\x.txt)', /outside/)
        psRefused('Get-ChildItem ~', /~ is not available/)
        psRefused('Get-ChildItem Env:', /environment/)
        psRefused('[Environment]::GetEnvironmentVariables()', /environment/)
    })
})

const roots: string[] = []
after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true })
})

/**
 * A session laid out as ONW lays it out, under the system temp folder (a link on macOS, so the scope
 * is given through it and the real paths differ).
 */
function makeSession() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-guard-'))
    roots.push(root)
    const workspace = path.join(root, 'sessions', 'u', 's1')
    const novelRoot = path.join(root, 'novels', 'u', 'n1')
    const skill = path.join(root, 'skills', 'edit-terms')
    const outside = path.join(root, 'outside')
    for (const folder of [path.join(workspace, 'artifacts'), path.join(workspace, 'novel', 'chapters'), path.join(novelRoot, 'chapters'), path.join(novelRoot, 'materials', 'm1'), skill, outside]) {
        fs.mkdirSync(folder, { recursive: true })
    }
    // The materials are linked as one folder, not file by file.
    fs.writeFileSync(path.join(novelRoot, 'materials', 'm1', '0001.md'), '<!-- 1/1 -->\n\n一八三二年改革法案。\n', { mode: 0o444 })
    fs.symlinkSync(path.relative(path.join(workspace, 'novel'), path.join(novelRoot, 'materials')), path.join(workspace, 'novel', 'materials'), 'dir')
    fs.writeFileSync(path.join(novelRoot, 'chapters', 'c1.md'), '# 第一章\n', { mode: 0o444 })
    fs.writeFileSync(path.join(novelRoot, 'chapters.md'), '# 书\n')
    fs.symlinkSync(path.relative(path.join(workspace, 'novel', 'chapters'), path.join(novelRoot, 'chapters', 'c1.md')), path.join(workspace, 'novel', 'chapters', 'c1.md'))
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: edit-terms\n---\n')
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    // The generated map at the root, written as agent-workspace-index.ts writes it.
    fs.writeFileSync(path.join(workspace, 'index.md'), '# 工作区索引\n', { mode: 0o444 })
    fs.writeFileSync(path.join(workspace, 'artifacts', 'a.md'), 'a')
    fs.symlinkSync(path.join('..', '..', '..', '..', 'outside'), path.join(workspace, 'artifacts', 'escape'))
    fs.symlinkSync(path.join('..', '..', '..', '..', 'outside', 'new.txt'), path.join(workspace, 'artifacts', 'dangling'))
    return { root, workspace, novelRoot, skill, outside, scope: { workspace, novelRoot, skillRoots: [skill] } }
}

describe('tool paths, read as Pi reads them', () => {
    test('@, ~, file:// and odd spaces', () => {
        const space = String.fromCharCode(0x00a0)
        assert.equal(resolveToolPath('@artifacts/a.md', '/w'), '/w/artifacts/a.md')
        assert.equal(resolveToolPath('~', '/w'), os.homedir())
        assert.equal(resolveToolPath('~/notes.md', '/w'), path.join(os.homedir(), 'notes.md'))
        assert.equal(resolveToolPath('file:///etc/hosts', '/w'), '/etc/hosts')
        assert.equal(resolveToolPath(`artifacts/a${space}b.md`, '/w'), '/w/artifacts/a b.md')
        assert.equal(resolveToolPath('novel/../../x', '/w/s1'), '/w/x')
    })
})

describe('file tools', () => {
    const session = makeSession()
    const guard = createWorkspaceGuard(session.scope)
    const check = (toolName: string, input: Record<string, unknown>) => guard.check(toolName, input)

    test('reading the workspace, the novel and the skills is allowed', () => {
        assert.equal(check('read', { path: 'novel/chapters/c1.md' }), undefined)
        assert.equal(check('read', { path: 'artifacts/a.md' }), undefined)
        assert.equal(check('read', { path: path.join(session.skill, 'SKILL.md') }), undefined)
        assert.equal(check('read', { path: path.join(session.novelRoot, 'chapters.md') }), undefined)
        assert.equal(check('grep', { pattern: 'x' }), undefined)
        assert.equal(check('ls', {}), undefined)
        assert.equal(check('find', { pattern: '*.md', path: 'novel' }), undefined)
        assert.equal(check('read', { path: 'artifacts/not-yet.md' }), undefined)
    })

    test('a folder linked whole reads like the rest of the novel', () => {
        assert.equal(check('read', { path: 'novel/materials/m1/0001.md' }), undefined)
        assert.equal(check('ls', { path: 'novel/materials' }), undefined)
        assert.equal(check('grep', { pattern: '改革', path: 'novel/materials/m1' }), undefined)
        assert.equal(check('find', { pattern: '*.md', path: 'novel/materials' }), undefined)
        assert.equal(check('bash', { command: 'rg -n 改革 novel/materials/m1' }), undefined)
        assert.match(check('write', { path: 'novel/materials/m1/0001.md', content: '' }) ?? '', /novel\/ is read-only/)
        assert.match(check('write', { path: 'novel/materials/m1/new.md', content: '' }) ?? '', /novel\/ is read-only/)
        assert.match(check('edit', { path: 'novel/materials/index.md', edits: [] }) ?? '', /novel\/ is read-only/)
        assert.match(check('read', { path: 'novel/materials/../../../s2/artifacts/a.md' }) ?? '', /outside/)
    })

    test('reading anything else is refused', () => {
        assert.match(check('read', { path: path.join(session.outside, 'secret.txt') }) ?? '', /outside this session's workspace/)
        assert.match(check('read', { path: '../s2/artifacts/a.md' }) ?? '', /outside/)
        assert.match(check('read', { path: '~/.ssh/id_rsa' }) ?? '', /outside/)
        assert.match(check('read', { path: 'artifacts/escape/secret.txt' }) ?? '', /outside/)
        assert.match(check('ls', { path: '..' }) ?? '', /outside/)
        assert.match(check('find', { pattern: '*', path: '/' }) ?? '', /outside/)
        assert.match(check('grep', { pattern: 'x', path: path.dirname(session.skill) }) ?? '', /outside/)
    })

    test('writing is allowed under artifacts/ only', () => {
        assert.equal(check('write', { path: 'artifacts/new/b.md', content: '' }), undefined)
        assert.equal(check('write', { path: '@artifacts/c.md', content: '' }), undefined)
        assert.equal(check('edit', { path: `file://${path.join(session.workspace, 'artifacts', 'a.md')}`, edits: [] }), undefined)
        assert.match(check('write', { path: 'notes.md', content: '' }) ?? '', /under artifacts\//)
        assert.match(check('write', { path: 'novel/chapters/c1.md', content: '' }) ?? '', /novel\/ is read-only/)
        assert.match(check('edit', { path: path.join(session.novelRoot, 'chapters.md'), edits: [] }) ?? '', /novel\/ is read-only/)
        assert.match(check('edit', { path: path.join(session.skill, 'SKILL.md'), edits: [] }) ?? '', /outside/)
        assert.match(check('write', { path: 'artifacts/dangling', content: '' }) ?? '', /outside/)
        assert.match(check('write', { path: 'artifacts/escape/x.md', content: '' }) ?? '', /outside/)
    })

    test('the generated index.md at the root may be read, not written', () => {
        assert.equal(check('read', { path: 'index.md' }), undefined)
        assert.equal(check('grep', { pattern: '词条', path: 'index.md' }), undefined)
        assert.match(check('write', { path: 'index.md', content: '' }) ?? '', /index\.md is generated by ONW and rewritten/)
        assert.match(check('edit', { path: 'index.md', edits: [] }) ?? '', /index\.md is generated by ONW and rewritten/)
        assert.match(check('edit', { path: path.join(session.workspace, 'index.md'), edits: [] }) ?? '', /index\.md is generated/)
        assert.match(check('write', { path: 'novel/../index.md', content: '' }) ?? '', /index\.md is generated/)
        assert.match(check('write', { path: '@index.md', content: '' }) ?? '', /index\.md is generated/)
        // Only the root file: an index.md of the agent's own is a draft like any other.
        assert.equal(check('write', { path: 'artifacts/index.md', content: '' }), undefined)
        assert.equal(check('edit', { path: 'artifacts/notes/index.md', edits: [] }), undefined)
        assert.match(check('edit', { path: 'novel/materials/index.md', edits: [] }) ?? '', /novel\/ is read-only/)
        assert.match(check('write', { path: 'other.md', content: '' }) ?? '', /under artifacts\//)
    })

    test('a link to index.md is judged by where it leads', () => {
        const link = path.join(session.workspace, 'artifacts', 'map.md')
        fs.symlinkSync(path.join('..', 'index.md'), link)
        try {
            assert.match(check('write', { path: 'artifacts/map.md', content: '' }) ?? '', /index\.md is generated/)
            assert.equal(check('read', { path: 'artifacts/map.md' }), undefined)
        } finally {
            fs.unlinkSync(link)
        }
    })

    test('a saved full output may be read once Pi has named it', () => {
        const file = path.join(session.outside, 'pi-bash-0123456789abcdef.log')
        fs.writeFileSync(file, 'long output')
        assert.match(check('read', { path: file }) ?? '', /outside/)
        guard.allowOutputFile(file)
        assert.equal(check('read', { path: file }), undefined)
        assert.equal(check('bash', { command: `tail -5 ${file}` }), undefined)
        assert.match(check('read', { path: path.join(session.outside, 'secret.txt') }) ?? '', /outside/)
    })

    test('shell commands are checked against the same places', () => {
        assert.equal(check('bash', { command: `node "${path.join(session.skill, 'run.mjs')}" artifacts/a.md` }), undefined)
        assert.match(check('bash', { command: `cat ${path.join(session.outside, 'secret.txt')}` }) ?? '', /outside/)
    })
})

describe('the shell environment', () => {
    const server = {
        PATH: '/pi/bin:/usr/bin',
        LANG: 'zh_CN.UTF-8',
        HOME: '/Users/someone',
        TMPDIR: '/var/folders/xy/T/',
        DATABASE_URL: 'file:/data/onw.db',
        JWT_SECRET: 'jwt',
        AI_CREDENTIALS_SECRET: 'key',
        SITE_BASIC_AUTH_PASSWORD: 'pw',
        PI_SESSION_FILE: '/data/agent/state/u/s1/session.jsonl',
        PI_CODING_AGENT_DIR: '/data/agent/pi',
    }

    test('keeps the search path and locale; home and temp are the workspace', () => {
        assert.deepEqual(createShellEnvironment(server, '/w/s1', 'linux'), {
            PATH: '/pi/bin:/usr/bin',
            LANG: 'zh_CN.UTF-8',
            HOME: '/w/s1',
            TMPDIR: '/w/s1/.tmp',
        })
    })

    test('on Windows keeps the system folders and moves the profile into the workspace', () => {
        const env = createShellEnvironment({ Path: 'C:\\pi\\bin;C:\\Windows', SystemRoot: 'C:\\Windows', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', OPENAI_API_KEY: 'sk' }, 'C:\\w\\s1', 'win32')
        assert.deepEqual(env, {
            PATH: 'C:\\pi\\bin;C:\\Windows',
            SystemRoot: 'C:\\Windows',
            HOME: 'C:\\w\\s1',
            USERPROFILE: 'C:\\w\\s1',
            APPDATA: 'C:\\w\\s1\\.home\\Roaming',
            LOCALAPPDATA: 'C:\\w\\s1\\.home\\Local',
            TEMP: 'C:\\w\\s1\\.tmp',
            TMP: 'C:\\w\\s1\\.tmp',
        })
    })

    test('the spawn hook creates the temp folder', () => {
        const { workspace } = makeSession()
        const context = createShellSpawnHook(workspace)({ command: 'true', cwd: workspace, env: { ...server, NODE_ENV: 'production' } })
        assert.equal(context.env.TMPDIR, path.join(workspace, '.tmp'))
        assert.equal(context.env.NODE_ENV, undefined)
        assert.ok(fs.statSync(path.join(workspace, '.tmp')).isDirectory())
    })
})

describe('in a Pi session', () => {
    test('refused calls reach the model as errors, and commands run without the server environment', async () => {
        const session = makeSession()
        const agentDir = path.join(session.root, 'agent')
        process.env.PI_OFFLINE = '1'
        process.env.ONW_GUARD_TEST_SECRET = 'leaked'
        const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false })
        const faux = fauxProvider()
        runtime.registerNativeProvider(faux.provider)
        const settingsManager = SettingsManager.inMemory({ defaultTools: ['+grep', '+ls'], cacheWarming: 'off', defaultProjectTrust: 'never' }, { projectTrusted: false })
        const resourceLoader = new DefaultResourceLoader({
            cwd: session.workspace,
            agentDir,
            settingsManager,
            noExtensions: true,
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
            noContextFiles: true,
            extensionFactories: [createWorkspaceGuardExtension(session.scope)],
            systemPromptOverride: () => 'Test.',
            appendSystemPromptOverride: () => [],
        })
        await resourceLoader.reload()
        const bash = createBashToolDefinition(session.workspace, { spawnHook: createShellSpawnHook(session.workspace), exposeSessionEnvironment: false })
        const { session: agent } = await createAgentSession({
            cwd: session.workspace,
            agentDir,
            modelRuntime: runtime,
            model: faux.getModel(),
            thinkingLevel: 'off',
            resourceLoader,
            settingsManager,
            customTools: [bash as unknown as ToolDefinition],
            sessionManager: SessionManager.inMemory(session.workspace),
        })
        await agent.bindExtensions({})

        const calls = {
            readOutside: fauxToolCall('read', { path: path.join(session.outside, 'secret.txt') }, { id: 'c1' }),
            writeNovel: fauxToolCall('write', { path: 'novel/chapters/c1.md', content: 'x' }, { id: 'c2' }),
            catTmp: fauxToolCall('bash', { command: 'cat /etc/hosts' }, { id: 'c3' }),
            printenv: fauxToolCall('bash', { command: 'printenv' }, { id: 'c4' }),
            echo: fauxToolCall('bash', { command: 'echo "secret=${ONW_GUARD_TEST_SECRET:-none} home=$HOME tmp=$TMPDIR jwt=${JWT_SECRET:-none}"' }, { id: 'c5' }),
            writeArtifact: fauxToolCall('write', { path: 'artifacts/ok.md', content: 'ok' }, { id: 'c6' }),
            readMaterial: fauxToolCall('read', { path: 'novel/materials/m1/0001.md' }, { id: 'c7' }),
            listMaterials: fauxToolCall('ls', { path: 'novel/materials/m1' }, { id: 'c8' }),
            writeMaterial: fauxToolCall('write', { path: 'novel/materials/m1/0002.md', content: 'x' }, { id: 'c9' }),
            editIndex: fauxToolCall('edit', { path: 'index.md', edits: [{ oldText: '工作区索引', newText: 'x' }] }, { id: 'c10' }),
            readIndex: fauxToolCall('read', { path: 'index.md' }, { id: 'c11' }),
        }
        faux.setResponses([
            fauxAssistantMessage(Object.values(calls), { stopReason: 'toolUse' }),
            fauxAssistantMessage('done'),
        ])
        try {
            await agent.prompt('go')
        } finally {
            delete process.env.ONW_GUARD_TEST_SECRET
            agent.dispose()
        }

        const results = new Map<string, { isError: boolean; text: string }>()
        for (const message of agent.messages) {
            if (message.role !== 'toolResult') continue
            const text = message.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
            results.set(message.toolCallId, { isError: message.isError, text })
        }
        assert.equal(results.size, 11)
        assert.match(results.get('c1')?.text ?? '', /^Blocked: .*outside this session's workspace/)
        assert.equal(results.get('c1')?.isError, true)
        assert.match(results.get('c2')?.text ?? '', /novel\/ is read-only/)
        assert.match(results.get('c3')?.text ?? '', /`\/etc\/hosts`/)
        assert.match(results.get('c4')?.text ?? '', /environment variables/)
        assert.equal(results.get('c5')?.isError, false)
        assert.equal(results.get('c5')?.text.trim(), `secret=none home=${session.workspace} tmp=${path.join(session.workspace, '.tmp')} jwt=none`)
        assert.equal(results.get('c6')?.isError, false)
        assert.equal(fs.readFileSync(path.join(session.workspace, 'artifacts', 'ok.md'), 'utf8'), 'ok')
        assert.equal(fs.readFileSync(path.join(session.novelRoot, 'chapters', 'c1.md'), 'utf8'), '# 第一章\n')
        assert.equal(results.get('c7')?.isError, false)
        assert.match(results.get('c7')?.text ?? '', /一八三二年改革法案。/)
        assert.equal(results.get('c8')?.isError, false)
        assert.match(results.get('c8')?.text ?? '', /0001\.md/)
        assert.match(results.get('c9')?.text ?? '', /novel\/ is read-only/)
        assert.deepEqual(fs.readdirSync(path.join(session.novelRoot, 'materials', 'm1')), ['0001.md'])
        assert.equal(results.get('c10')?.isError, true)
        assert.match(results.get('c10')?.text ?? '', /index\.md is generated by ONW/)
        assert.equal(fs.readFileSync(path.join(session.workspace, 'index.md'), 'utf8'), '# 工作区索引\n')
        assert.equal(results.get('c11')?.isError, false)
        assert.match(results.get('c11')?.text ?? '', /工作区索引/)
    })
})
