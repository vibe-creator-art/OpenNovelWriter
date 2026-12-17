/** Why a plugin cannot be enabled, in words for the terminal. The plugin page has its own, in two languages. */

const REASONS = {
    database: 'the database belongs to ONW; a plugin keeps its data in files of its own',
    packages: 'npm packages go into "dependencies" of plugin.json',
    launcher: 'the launcher and its scripts run from the project folder, not from the copy with the plugins',
    outside: 'it is not a source file of the project',
    link: 'links are not allowed',
}

const MANIFEST = {
    missing: 'plugin.json is missing',
    json: 'plugin.json cannot be read',
    dependencies: 'plugin.json has a wrong entry in "dependencies"',
    id: 'the folder name may only have lower-case letters, digits and hyphens',
}

export function describeProblem(problem) {
    const place = [problem.file, problem.symbol].filter(Boolean).join(' > ')
    switch (problem.kind) {
        case 'manifest': return `${MANIFEST[problem.detail]}${problem.message ? `: ${problem.message}` : ''}`
        case 'forbidden': return `${place}: a plugin cannot change this, ${REASONS[problem.reason]}`
        case 'exists': return `${place}: ONW already has this file, so it has to be changed with a patch`
        case 'missing': return `${place}: this file is gone from the current version`
        case 'changed': return `${place}${problem.line ? ` (near line ${problem.line})` : ''}: the code the plugin changes is different in the current version${problem.text ? `: ${problem.text}` : ''}`
        case 'patch': return `changes.patch ${problem.message ?? `cannot be read for ${place}`}; save the plugin again with plugin.sh`
        case 'dependency': return `it needs ${problem.package} ${problem.wanted}, and ONW has ${problem.installed ?? 'another version'}; use an npm alias for a second version`
        default: return place
    }
}
