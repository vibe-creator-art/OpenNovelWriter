#!/usr/bin/env node
/**
 * Deletes the copy with the plugins from where it was until December 2026: .plugin-build itself, now the folder
 * around it (see copy.mjs). There is nothing of the user's in it, and the next start with plugins builds a new one.
 *
 *   node scripts/plugins/remove-old-copy.mjs [project folder]
 *
 * One-time, run by the launchers when they find such a copy: remove this file, its test and the step in both
 * launchers after March 2027.
 */

import path from 'node:path'

import { removeCopy } from './copy.mjs'
import { repoPaths, ROOT_DIR } from './store.mjs'

const root = process.argv[2] ?? ROOT_DIR
const { buildCopy } = repoPaths(root)

try {
    // First the new one, if there is one by now: it has links to the real packages as well.
    await removeCopy(root, buildCopy)
    await removeCopy(root, path.dirname(buildCopy))
    console.log('\n==> Removed the old copy with plugins in .plugin-build. The next start with plugins builds a new one.')
} catch (error) {
    // It is only in the way, so ONW starts all the same. The launcher tries again the next time.
    console.error(`\nWarning: Could not remove the old copy with plugins in .plugin-build: ${error.message}`)
}
