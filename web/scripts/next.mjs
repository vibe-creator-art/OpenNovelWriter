import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'

const [, , command, ...args] = process.argv
if (!command) {
  throw new Error('A Next.js command is required.')
}

const require = createRequire(import.meta.url)
const nextBin = require.resolve('next/dist/bin/next')

if (command === 'build') {
  console.log('Refreshing generated build files...')
  await rm(new URL('../.next/dev/types/', import.meta.url), {
    recursive: true,
    force: true,
    maxRetries: 3,
  })
}

const child = spawn(process.execPath, [nextBin, command, ...args], {
  stdio: ['inherit', 'pipe', 'pipe'],
  env: {
    ...process.env,
    BASELINE_BROWSER_MAPPING_IGNORE_OLD_DATA: 'true',
    BROWSERSLIST_IGNORE_OLD_DATA: 'true',
  },
})

// Whoever stops this process by its id means Next.js, which would go on running and keep the port. Ctrl+C reaches
// both by itself.
for (const signal of ['SIGTERM', 'SIGHUP']) process.once(signal, () => child.kill(signal))

let suppressNextTraceLine = false

const shouldSuppressLine = (line) => {
  if (
    line.includes('[baseline-browser-mapping]') &&
    line.includes('The data in this module is over two months old')
  ) {
    return true
  }

  if (line.includes('--localstorage-file') && line.includes('valid path')) {
    suppressNextTraceLine = true
    return true
  }

  if (suppressNextTraceLine) {
    suppressNextTraceLine = false
    if (line.includes('node --trace-warnings')) {
      return true
    }
  }

  return false
}

const forwardStream = (stream, target) => {
  let buffer = ''

  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''

    for (const line of lines) {
      if (!shouldSuppressLine(line)) {
        target.write(`${line}\n`)
      }
    }
  })

  stream.on('end', () => {
    if (buffer && !shouldSuppressLine(buffer)) {
      target.write(buffer)
    }
  })
}

forwardStream(child.stdout, process.stdout)
forwardStream(child.stderr, process.stderr)

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})
