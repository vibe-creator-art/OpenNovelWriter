// node --test web/scripts/plugins/plugins.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { combinePlugins, createAnalyzer } from './analyze.mjs'
import { prepareCopy } from './copy.mjs'
import { checkPluginDependencies, mergeDependencies } from './dependencies.mjs'
import { listSnapshotFiles, readSnapshotFile, requireGitRepository, takeSnapshot } from './git.mjs'
import { forbiddenPathReason, isListName, matchSelection, readLists, readPlugin, readPlugins, repoPaths, ROOT_DIR, writeLists } from './store.mjs'

const PAGE = 'web/src/page.tsx'
const SOURCE = `import { a } from 'a'
import { b } from 'b'

export function First() {
    const one = 1
    const two = 2
    return one + two
}

export function Second() {
    const three = 3
    return three
}
`

const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', cwd, ...args], { encoding: 'utf8' })

/** A repository with one source file, removed when the test ends. */
function makeRepository(context) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-plugins-test-'))
    context.after(() => fs.rmSync(root, { recursive: true, force: true }))
    run(root, 'init', '-q')
    fs.writeFileSync(path.join(root, '.gitignore'), '/plugins/\n')
    write(root, PAGE, SOURCE)
    run(root, 'add', '.')
    run(root, 'commit', '-qm', 'start')
    return root
}

function write(root, file, content) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
}

/** Files of ONW itself, committed at their own paths. */
function commitOwnFiles(root, files) {
    for (const file of files) write(root, file, fs.readFileSync(path.join(ROOT_DIR, file)))
    run(root, 'add', '.')
    run(root, 'commit', '-qm', "ONW's own files")
}

/** A plugin made the way `plugin.sh save` makes one: from edits of the committed file. */
function makePlugin(root, id, { edits = [], files = {}, manifest = {} }) {
    const before = fs.readFileSync(path.join(root, PAGE), 'utf8')
    let after = before
    for (const [from, to] of edits) {
        assert.equal(after.split(from).length, 2, `anchor of ${id}`)
        after = after.replace(from, () => to)
    }
    write(root, PAGE, after)
    const patch = run(root, 'diff', '--full-index')
    write(root, PAGE, before)
    write(root, `plugins/${id}/plugin.json`, JSON.stringify({ name: id, ...manifest }))
    if (patch) write(root, `plugins/${id}/changes.patch`, patch)
    for (const [file, content] of Object.entries(files)) write(root, `plugins/${id}/files/${file}`, content)
    return path.join(root, 'plugins', id)
}

async function analyze(root, ids) {
    const analyses = await createAnalyzer(root)(await takeSnapshot(root), ids.map((id) => readPlugin(path.join(root, 'plugins', id))))
    return analyses
}

async function combine(root, ids) {
    const analyses = await analyze(root, ids)
    assert.deepEqual(analyses.flatMap(({ problems }) => problems), [])
    const { files, reports } = combinePlugins(analyses)
    return { text: files.get(PAGE)?.content?.toString('utf8'), files, reports }
}

test('changes in different places are all kept', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'top', { edits: [['const one = 1', 'const one = 10']] })
    makePlugin(root, 'bottom', { edits: [['const three = 3', 'const three = 30']] })
    const { text, reports } = await combine(root, ['top', 'bottom'])
    assert.equal(text, SOURCE.replace('one = 1', 'one = 10').replace('three = 3', 'three = 30'))
    assert.deepEqual([...reports.values()].flat().flatMap(({ lost }) => lost), [])
})

test('the lower plugin wins a line, and both plugins are told about it', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'top', { edits: [['const one = 1', 'const one = 10'], ['const three = 3', 'const three = 30']] })
    makePlugin(root, 'bottom', { edits: [['const one = 1', 'const one = 99']] })

    const { text, reports } = await combine(root, ['top', 'bottom'])
    assert.equal(text, SOURCE.replace('one = 1', 'one = 99').replace('three = 3', 'three = 30'))
    const row = (id, symbol) => reports.get(id).find((item) => item.symbol === symbol)
    assert.deepEqual(row('top', 'First').lost.map(({ id }) => id), ['bottom'])
    assert.deepEqual(row('top', 'Second').lost, [])
    assert.deepEqual(row('bottom', 'First').wins.map(({ id }) => id), ['top'])

    const turned = await combine(root, ['bottom', 'top'])
    assert.equal(turned.text, SOURCE.replace('one = 1', 'one = 10').replace('three = 3', 'three = 30'))
})

test('lines added at the same place stay in load order, and an identical import appears once', async (context) => {
    const root = makeRepository(context)
    const anchor = "import { b } from 'b'\n"
    const shared = "import { same } from 'same'\n"
    makePlugin(root, 'top', { edits: [[anchor, `${anchor}${shared}import { top } from 'top'\n`]] })
    makePlugin(root, 'bottom', { edits: [[anchor, `${anchor}${shared}import { bottom } from 'bottom'\n`]] })
    const { text } = await combine(root, ['top', 'bottom'])
    assert.equal(text.split(shared).length, 2)
    assert.ok(text.indexOf("'top'") < text.indexOf("'bottom'"))
    assert.ok(text.endsWith(SOURCE.slice(SOURCE.indexOf('export function First'))))
})

test('a plugin follows a newer version when the code it changes is the same there', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'one', { edits: [['const three = 3', 'const three = 30']] })
    const moved = `// a new first line\n${SOURCE.replace('const one = 1', 'const one = 5')}`
    write(root, PAGE, moved)
    run(root, 'commit', '-qam', 'newer')
    assert.equal((await combine(root, ['one'])).text, moved.replace('three = 3', 'three = 30'))
})

test('a plugin whose target changed is named with the function and the old code', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'one', { edits: [['const three = 3', 'const three = 30']] })
    write(root, PAGE, SOURCE.replace('const three = 3', 'const three = await load()'))
    run(root, 'commit', '-qam', 'newer')
    const [{ problems }] = await analyze(root, ['one'])
    assert.equal(problems.length, 1)
    assert.equal(problems[0].kind, 'changed')
    assert.equal(problems[0].symbol, 'Second')
    assert.match(problems[0].text, /const three = 3/)
})

test('a removed file and a path ONW uses now are problems', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'edits', { edits: [['const three = 3', 'const three = 30']] })
    makePlugin(root, 'adds', { files: { 'web/src/new.ts': 'export {}\n' } })
    run(root, 'mv', PAGE, 'web/src/new.ts')
    run(root, 'commit', '-qam', 'moved')
    const analyses = await analyze(root, ['edits', 'adds'])
    assert.deepEqual(analyses.map(({ problems }) => problems.map(({ kind }) => kind)), [['missing'], ['exists']])
})

test('local changes of the source are part of the snapshot', async (context) => {
    const root = makeRepository(context)
    makePlugin(root, 'one', { edits: [['const three = 3', 'const three = 30']] })
    write(root, PAGE, SOURCE.replace('const one = 1', 'const one = 7'))
    const snapshot = await takeSnapshot(root)
    assert.equal(snapshot.dirty, true)
    assert.ok((await listSnapshotFiles(root, snapshot)).has(PAGE))
    assert.match((await combine(root, ['one'])).text, /const one = 7[\s\S]*const three = 30/)
    assert.equal(run(root, 'stash', 'list'), '')
})

test('a file that was only touched is not a local change', async (context) => {
    const root = makeRepository(context)
    fs.utimesSync(path.join(root, PAGE), new Date(), new Date(Date.now() + 60_000))
    const snapshot = await takeSnapshot(root)
    assert.equal(snapshot.dirty, false)
    assert.equal(snapshot.commit, snapshot.head)
})

test('new files are part of the snapshot before Git tracks them; ignored files and what the user keeps are not', async (context) => {
    const root = makeRepository(context)
    // The real rules: they decide what stays out of a build.
    commitOwnFiles(root, ['.gitignore', 'web/.gitignore'])
    const tracked = await listSnapshotFiles(root, await takeSnapshot(root))

    const added = ['web/instrumentation.ts', 'web/public/icon.webp', 'web/src/announced.ts', 'web/src/new.ts', 'web/src/新的 组件/panel.tsx']
    for (const file of added) write(root, file, `content of ${file}`)
    run(root, 'add', '--intent-to-add', 'web/src/announced.ts')
    for (const file of [
        '.plugin-build/web/src/page.tsx', '.plugin-dev/mine/web/src/page.tsx', 'plugins/mine/files/web/src/mine.ts', 'plugins/mine/plugin.json',
        'web/.env', 'web/.env.production.local', 'web/.next/BUILD_ID', 'web/node_modules/react/index.js', 'web/prisma/dev.db',
        'web/public/uploads/.trash/1.jpg', 'web/public/uploads/2.png', 'web/public/uploads/3.jpg', 'web/public/uploads/4.webp',
        'launcher-output.txt',
    ]) write(root, file, 'not source')
    write(root, 'web/src/other-repository/index.ts', 'not source')
    run(path.join(root, 'web/src/other-repository'), 'init', '-q')

    const snapshot = await takeSnapshot(root)
    assert.equal(snapshot.dirty, true)
    assert.deepEqual([...await listSnapshotFiles(root, snapshot)].sort(), [...tracked, ...added].sort())
    for (const file of added) assert.equal((await readSnapshotFile(root, snapshot, file)).toString(), `content of ${file}`)
})

test('a snapshot has the files as they are, and leaves them, the index and the stash list alone', async (context) => {
    const root = makeRepository(context)
    write(root, 'web/src/removed.ts', 'removed\n')
    write(root, 'web/src/staged.ts', 'committed\n')
    run(root, 'add', '.')
    run(root, 'commit', '-qm', 'more files')
    write(root, PAGE, `${SOURCE}// in the stash\n`)
    run(root, 'stash')

    write(root, 'web/src/staged.ts', 'staged\n')
    write(root, 'web/src/staged-new.ts', 'staged\n')
    run(root, 'add', '.')
    write(root, 'web/src/staged.ts', 'changed since\n')
    write(root, 'web/src/new.ts', 'new\n')
    fs.rmSync(path.join(root, 'web/src/removed.ts'))

    const read = () => ({
        index: fs.readFileSync(path.join(root, '.git/index')).toString('base64'),
        // Without the option, `git status` writes the index itself.
        status: run(root, '--no-optional-locks', 'status', '--porcelain'),
        stash: run(root, 'stash', 'list'),
        head: run(root, 'rev-parse', 'HEAD'),
        branches: run(root, 'for-each-ref'),
        files: Object.fromEntries(fs.readdirSync(path.join(root, 'web/src')).map((name) => [name, fs.readFileSync(path.join(root, 'web/src', name), 'utf8')])),
    })
    const before = read()
    assert.equal(before.stash.trim().split('\n').length, 1)
    const snapshot = await takeSnapshot(root)
    assert.deepEqual(read(), before)

    const source = [...await listSnapshotFiles(root, snapshot)].filter((file) => file.startsWith('web/src/'))
    const contents = await Promise.all(source.map(async (file) => [path.basename(file), (await readSnapshotFile(root, snapshot, file)).toString()]))
    assert.deepEqual(Object.fromEntries(contents), before.files)
})

test('a change in the same second as the last commit is part of the snapshot', async (context) => {
    const root = makeRepository(context)
    // Without this, Git may notice the change by a time that a test cannot set.
    run(root, 'config', 'core.trustctime', 'false')
    const setTime = (file) => fs.utimesSync(path.join(root, file), 1_750_000_000, 1_750_000_000)
    setTime(PAGE)
    run(root, 'add', '.')
    setTime('.git/index')
    write(root, PAGE, SOURCE.replace('const one = 1', 'const one = 7'))
    setTime(PAGE)
    assert.match((await readSnapshotFile(root, await takeSnapshot(root), PAGE)).toString(), /const one = 7/)
})

test("ONW's own new files are in the copy a plugin is written in, but not in the saved plugin", async (context) => {
    const root = makeRepository(context)
    const scripts = fs.readdirSync(path.join(ROOT_DIR, 'web/scripts/plugins')).filter((name) => name.endsWith('.mjs')).map((name) => `web/scripts/plugins/${name}`)
    commitOwnFiles(root, ['.gitignore', 'web/.gitignore', 'web/src/lib/server/prisma-sqlite.cjs', ...scripts])
    fs.symlinkSync(path.join(ROOT_DIR, 'web/node_modules'), path.join(root, 'web/node_modules'), 'junction')
    const plugin = (...args) => execFileSync(process.execPath, [path.join(root, 'web/scripts/plugins/author.mjs'), ...args], { encoding: 'utf8' })

    write(root, 'web/src/new.ts', 'new in ONW\n')
    plugin('new', 'mine')
    const copy = path.join(root, '.plugin-dev/mine')
    assert.equal(fs.readFileSync(path.join(copy, 'web/src/new.ts'), 'utf8'), 'new in ONW\n')
    write(copy, PAGE, SOURCE.replace('const one = 1', 'const one = 10'))
    write(copy, 'web/src/plugins/mine/index.ts', 'new in the plugin\n')
    plugin('save', 'mine')

    const { added, patch } = readPlugin(path.join(root, 'plugins/mine'))
    assert.deepEqual([...added.keys()], ['web/src/plugins/mine/index.ts'])
    assert.deepEqual(patch.toString().match(/^diff --git .*$/gm), [`diff --git a/${PAGE} b/${PAGE}`])
})

test('a folder inside another repository is not a checkout of its own', async (context) => {
    const root = makeRepository(context)
    await requireGitRepository(root)
    await assert.rejects(requireGitRepository(path.join(root, 'web')), /Git checkout/)
})

test('the copy to start from is no folder right inside the project, where VS Code would list it', async (context) => {
    const root = makeRepository(context)
    const { buildCopy } = repoPaths(root)
    await prepareCopy(root, buildCopy, await takeSnapshot(root))
    assert.equal(fs.readFileSync(path.join(buildCopy, PAGE), 'utf8'), SOURCE)
    const inside = fs.readdirSync(root).filter((name) => name !== '.git' && fs.existsSync(path.join(root, name, '.git')))
    assert.deepEqual(inside, [])
})

test('the old copy is deleted, also with a new one in it, and the packages it links to stay', async (context) => {
    const root = makeRepository(context)
    write(root, 'web/node_modules/real/index.js', 'real')
    const snapshot = await takeSnapshot(root)
    const old = path.join(root, '.plugin-build')
    for (const copies of [[old], [old, repoPaths(root).buildCopy]]) {
        for (const copy of copies) await prepareCopy(root, copy, snapshot)
        assert.equal(fs.readFileSync(path.join(old, 'node_modules/real/index.js'), 'utf8'), 'real')
        execFileSync(process.execPath, [path.join(import.meta.dirname, 'remove-old-copy.mjs'), root])
        assert.equal(fs.existsSync(old), false)
        assert.equal(fs.readFileSync(path.join(root, 'web/node_modules/real/index.js'), 'utf8'), 'real')
        assert.equal(run(root, 'worktree', 'list').trim().split('\n').length, 1)
    }
    assert.equal(fs.readFileSync(path.join(root, PAGE), 'utf8'), SOURCE)
})

test('a plugin cannot reach the database, the packages, the launcher or anything outside', () => {
    const reasons = {
        'web/prisma/schema.prisma': 'database',
        'web/package.json': 'packages',
        'launcher.sh': 'launcher',
        'launcher-plugins.bat': 'launcher',
        'web/scripts/next.mjs': 'launcher',
        '../elsewhere.ts': 'outside',
        '/etc/hosts': 'outside',
        'C:/file.ts': 'outside',
        'web/../../x.ts': 'outside',
        '.git/hooks/pre-commit': 'outside',
        'web/.env': 'outside',
        'web/node_modules/react/index.js': 'outside',
        'web/src/plugins/mine/index.ts': null,
        'web/src/app/page.tsx': null,
        'web/public/plugins/mine/icon.png': null,
    }
    for (const [file, reason] of Object.entries(reasons)) assert.equal(forbiddenPathReason(file), reason, file)
})

test('a forbidden file or a link keeps a plugin from being enabled', async (context) => {
    const root = makeRepository(context)
    const dir = makePlugin(root, 'one', { files: { 'web/prisma/schema.prisma': 'x' } })
    fs.symlinkSync(os.tmpdir(), path.join(dir, 'files', 'link'))
    const [{ problems }] = await analyze(root, ['one'])
    assert.deepEqual(problems.map(({ kind, reason }) => `${kind} ${reason}`).sort(), ['forbidden database', 'forbidden link'])
})

const needs = (id, dependencies) => ({ id, manifest: { dependencies } })

test("ONW's own version of a package is used when it fits", () => {
    const core = new Map([['zod', '4.1.0']])
    assert.deepEqual(checkPluginDependencies(needs('a', { zod: '^4.0.0', other: '^1.0.0' }), core), [])
    assert.deepEqual(checkPluginDependencies(needs('a', { zod: '^3.0.0' }), core), [{ kind: 'dependency', package: 'zod', wanted: '^3.0.0', installed: '4.1.0' }])
    assert.deepEqual(mergeDependencies([needs('a', { zod: '^4.0.0' })], core), { packages: {}, conflicts: [] })
})

test('two plugins share a package when one version suits both, and conflict when none does', () => {
    const core = new Map()
    const { packages, conflicts } = mergeDependencies([needs('a', { x: '^1.2.0' }), needs('b', { x: '>=1.3.0' })], core)
    assert.deepEqual(conflicts, [])
    assert.match(packages.x, /1\.2\.0.*1\.3\.0/)
    assert.deepEqual(mergeDependencies([needs('a', { x: '>=1.0.0' }), needs('b', { x: '^2.0.0' }), needs('c', { x: '^1.0.0' })], core).conflicts, [
        { package: 'x', plugins: ['b', 'c'], specs: ['^2.0.0', '^1.0.0'] },
    ])
    assert.equal(mergeDependencies([needs('a', { x: 'npm:y@^1.0.0' }), needs('b', { x: 'npm:y@^2.0.0' })], core).conflicts.length, 1)
})

test('saved lists survive a round trip; new plugins go to the bottom, off, and missing ones are named', (context) => {
    const root = makeRepository(context)
    const selection = { order: ['b', 'gone', 'a'], enabled: ['a', 'gone'] }
    writeLists(root, { last: selection, lists: { 日常写作: selection } })
    const { last, lists } = readLists(root)
    assert.deepEqual(last, selection)
    assert.deepEqual(lists, { 日常写作: selection })
    assert.deepEqual(matchSelection(last, ['a', 'b', 'c']), { order: ['b', 'a', 'c'], enabled: ['a'], missing: ['gone'] })
    for (const name of ['日常写作', 'two words']) assert.ok(isListName(name), name)
    for (const name of ['', ' a', 'a"b', '%PATH%', 'a&b', 'a\nb', 'x'.repeat(41)]) assert.ok(!isListName(name), name)
})

test("the user's copy of an example replaces it", (context) => {
    const root = makeRepository(context)
    write(root, 'plugin-examples/one/plugin.json', '{"name":"example"}')
    write(root, 'plugin-examples/two/plugin.json', '{"name":"example"}')
    write(root, 'plugins/one/plugin.json', '\uFEFF{"name":"mine"}')
    assert.deepEqual(readPlugins(root).map(({ id, example, manifest }) => [id, example, manifest.name]), [['one', false, 'mine'], ['two', true, 'example']])
})
