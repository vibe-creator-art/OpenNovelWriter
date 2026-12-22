// Runs the tests: `npm test` for all of them, `npm test -- src/lib/markdown` for the files whose path
// contains that text.
//
// The tests are written for node:test, and no single runner loads all of them:
// - Bun runs the TypeScript tests. The component tests depend on its JSX handling.
// - Node runs the .cjs and .mjs tests.
// - Node, loading TypeScript through jiti, runs the TypeScript tests Bun cannot run: the ones that open a
//   real SQLite database (Bun cannot load better-sqlite3) and the ones listed in NODE_ONLY.
//
// No runner is given the database of .env: DATABASE_URL is an empty in-memory database, which is enough
// for the modules that build the Prisma client when they are imported.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const TEST_ROOTS = ['src', 'scripts']
const TEST_FILE = /\.test\.(ts|tsx|cjs|mjs)$/

/** A TypeScript test that imports one of these opens a database through better-sqlite3. */
const DATABASE_IMPORT = /(?:from\s*|require\(\s*)['"][^'"]*(?:better-sqlite3|migration-test-db|retrieval-test-fixtures)[^'"]*['"]/

/** TypeScript tests that go to Node for another reason. */
const NODE_ONLY = new Set([
  // Compares the wording of an error that V8 writes; the server runs on Node.
  'src/lib/prompt-template-render.test.ts',
])

function findTests(directory) {
  const found = []
  for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') found.push(...findTests(relative))
    } else if (TEST_FILE.test(entry.name)) {
      found.push(relative)
    }
  }
  return found
}

function runnerOf(file) {
  if (file.endsWith('.cjs') || file.endsWith('.mjs')) return 'node'
  if (NODE_ONLY.has(file) || DATABASE_IMPORT.test(readFileSync(path.join(root, file), 'utf8'))) return 'jiti'
  return 'bun'
}

function run(label, command, args, files, extraEnv = {}) {
  const count = `${files.length} test ${files.length === 1 ? 'file' : 'files'}`
  if (files.length === 0) return null
  console.log(`\n${label}: ${count}`)
  const result = spawnSync(command, [...args, ...files.map((file) => `./${file}`)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: ':memory:', ...extraEnv },
  })
  if (result.error?.code === 'ENOENT') {
    console.error(`${command} is not installed, so these tests were not run.`)
    return { label, count, passed: false }
  }
  if (result.error) throw result.error
  return { label, count, passed: result.status === 0 }
}

if (!existsSync(path.join(root, 'src/generated/prisma/client.ts'))) {
  console.error('The Prisma client has not been generated. Run `npm run prisma:generate` first.')
  process.exit(1)
}

const filters = process.argv.slice(2).map((filter) => filter.replaceAll('\\', '/').replace(/^\.\//, ''))
const tests = TEST_ROOTS.flatMap(findTests)
  .sort()
  .filter((file) => filters.length === 0 || filters.some((filter) => file.includes(filter)))

if (tests.length === 0) {
  console.error(`No test file has ${filters.map((filter) => `"${filter}"`).join(' or ')} in its path.`)
  process.exit(1)
}

const byRunner = Object.groupBy(tests, runnerOf)

const results = [
  run('Bun', 'bun', ['test'], byRunner.bun ?? []),
  run('Node', process.execPath, ['--test'], byRunner.node ?? []),
  run('Node with jiti', process.execPath, ['--import', 'jiti/register', '--test'], byRunner.jiti ?? [], {
    JITI_ALIAS: JSON.stringify({ '@': path.join(root, 'src') }),
  }),
].filter(Boolean)

console.log('')
for (const result of results) {
  console.log(`${result.passed ? 'passed' : 'FAILED'}  ${result.label}, ${result.count}`)
}
process.exit(results.every((result) => result.passed) ? 0 : 1)
