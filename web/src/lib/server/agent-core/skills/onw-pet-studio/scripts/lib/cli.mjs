// Argument parsing and dispatch for pet.mjs. main() never throws: it returns the JSON object
// to print and the exit code.

import { parseArgs } from 'node:util'

import { base, build, check, mirrorLeft, prepare, retry } from './commands.mjs'
import { anchors, assemble, blind, look, packagePet, register } from './look-commands.mjs'
import { CliError } from './paths.mjs'

const text = { type: 'string' }
const list = { type: 'string', multiple: true }
const flag = { type: 'boolean' }

const COMMANDS = {
    prepare: {
        options: {
            run: text,
            id: text,
            name: text,
            description: text,
            notes: text,
            reference: list,
            style: text,
            'style-notes': text,
            'from-atlas': text,
        },
        required: ['run', 'id', 'name', 'description'],
        handler: prepare,
    },
    base: { options: { run: text, image: text }, required: ['run', 'image'], handler: base },
    retry: { options: { run: text, state: list, note: text, short: flag }, required: ['run', 'state'], handler: retry },
    'mirror-left': { options: { run: text, note: text }, required: ['run', 'note'], handler: mirrorLeft },
    build: { options: { run: text, 'stable-slots': list }, required: ['run'], handler: build },
    look: { options: { run: text, direction: list, row: text, note: text, short: flag }, required: ['run'], handler: look },
    anchors: { options: { run: text }, required: ['run'], handler: anchors },
    register: { options: { run: text }, required: ['run'], handler: register },
    assemble: { options: { run: text }, required: ['run'], handler: assemble },
    blind: { options: { run: text }, required: ['run'], handler: blind },
    package: { options: { run: text }, required: ['run'], handler: packagePet },
    check: { options: { package: text }, required: ['package'], handler: check },
}

const USAGE = `usage: node pet.mjs <${Object.keys(COMMANDS).join('|')}> [--flag value]...`

function isMissing(value) {
    if (value === undefined) return true
    if (Array.isArray(value)) return value.every((item) => !item.trim())
    return typeof value === 'string' && !value.trim()
}

export async function main(argv) {
    try {
        const [command, ...args] = argv
        const spec = Object.hasOwn(COMMANDS, command ?? '') ? COMMANDS[command] : null
        if (!spec) throw new CliError(USAGE)
        let values
        try {
            ({ values } = parseArgs({ args, options: spec.options, strict: true, allowPositionals: false }))
        } catch (error) {
            throw new CliError(`${command}: ${error.message}`)
        }
        const missing = spec.required.filter((name) => isMissing(values[name]))
        if (missing.length > 0) throw new CliError(`${command} needs ${missing.map((name) => `--${name}`).join(', ')}`)
        return await spec.handler(values)
    } catch (error) {
        const message = error instanceof CliError ? error.message : `unexpected error: ${error instanceof Error ? error.message : String(error)}`
        return { output: { ok: false, error: message }, exitCode: 1 }
    }
}
