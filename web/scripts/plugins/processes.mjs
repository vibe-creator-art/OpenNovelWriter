/** Child processes of the plugin start: package scripts, whose commands are .cmd files on Windows. */

import { spawn } from 'node:child_process'
import net from 'node:net'

const WINDOWS = process.platform === 'win32'
const MAX_LINES = 4000
const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/g

/** The arguments are our own fixed ones: on Windows they pass through the shell. */
export function spawnTool(command, args, options) {
    return spawn(command, args, { ...options, shell: WINDOWS })
}

/** Runs a command and hands its output over line by line, without colours. */
export function pipeProcess(command, args, { cwd, env, onLine = () => {} }) {
    return new Promise((resolve, reject) => {
        const child = spawnTool(command, args, { cwd, env: { ...process.env, ...env, NO_COLOR: '1', FORCE_COLOR: undefined }, stdio: ['ignore', 'pipe', 'pipe'] })
        const lines = []
        const follow = (stream) => {
            let rest = ''
            stream.setEncoding('utf8')
            stream.on('data', (chunk) => {
                const parts = (rest + chunk).replace(ANSI, '').split(/\r?\n/)
                rest = parts.pop() ?? ''
                for (const line of parts) take(line)
            })
            stream.on('end', () => rest && take(rest))
        }
        const take = (line) => {
            lines.push(line)
            if (lines.length > MAX_LINES) lines.shift()
            onLine(line)
        }
        follow(child.stdout)
        follow(child.stderr)
        // Stopping this process by its id stops the command too. Ctrl+C reaches both by itself.
        const stop = (signal) => {
            child.kill(signal)
            process.exit(1)
        }
        for (const signal of ['SIGTERM', 'SIGHUP']) process.once(signal, stop)
        child.on('error', reject)
        child.on('close', (code) => {
            for (const signal of ['SIGTERM', 'SIGHUP']) process.off(signal, stop)
            resolve({ code: code ?? 1, output: lines })
        })
    })
}

/** Whether a server can listen on the port, on every address, as Next.js does. */
export function isPortFree(port, host) {
    return new Promise((resolve) => {
        const server = net.createServer()
        server.once('error', () => resolve(false))
        server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)))
    })
}

export function canConnect(port) {
    return new Promise((resolve) => {
        const socket = net.connect({ port, host: 'localhost' })
        const done = (result) => {
            socket.destroy()
            resolve(result)
        }
        socket.setTimeout(1000, () => done(false))
        socket.once('connect', () => done(true))
        socket.once('error', () => done(false))
    })
}

export async function findFreePort(from, host) {
    for (let port = from; port < from + 50; port += 1) {
        if (await isPortFree(port, host)) return port
    }
    throw new Error(`No free port between ${from} and ${from + 49}.`)
}
