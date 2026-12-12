#!/usr/bin/env node
// onw-pet-studio entry point:
//   node pet.mjs <prepare|base|retry|mirror-left|build|look|anchors|register|assemble|blind|package|check> [--flag value]...
// Prints exactly one JSON object to stdout. See ../SKILL.md for the workflow.

let output
try {
    const { main } = await import('./lib/cli.mjs')
    const result = await main(process.argv.slice(2))
    output = result.output
    process.exitCode = result.exitCode
} catch (error) {
    // Only reached when the modules (or sharp) cannot be loaded.
    output = { ok: false, error: `cannot load the pet scripts: ${error instanceof Error ? error.message : String(error)}` }
    process.exitCode = 1
}
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
