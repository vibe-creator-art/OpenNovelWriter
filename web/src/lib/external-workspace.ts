/** Why a workspace cannot go into a folder. */
export type WorkspacePathProblem = 'reserved' | 'overlaps' | 'otherDisk' | 'notWritable' | 'unreadable'

type FolderRef = { name: string; path: string }

/** A folder of the machine ONW runs on, for the author to choose where a workspace goes. */
export type WorkspaceLocation = {
    path: string
    /** The one above it, null at the top. */
    parent: string | null
    home: string
    folders: FolderRef[]
} & (
    /** Where the workspace would be. `found` when it is there already, moved without ONW. */
    | { target: string; found: boolean }
    /** Or why it cannot be: `here` is where it is now, and no reason is given for the list of drives. `folder` is the one in question. */
    | { target: null; problem: WorkspacePathProblem | 'here' | null; folder: string }
)

/** A novel's external workspace: the folder in which an agent outside ONW (Claude Code, ChatGPT, Grok Build, Antigravity) works on it. */
export type ExternalWorkspaceState = {
    made: false
    /** Where it would go when the author does not choose a place. */
    path: string
} | ExternalWorkspaceStatus

export type ExternalWorkspaceStatus = {
    made: true
    /** On the machine ONW runs on. */
    path: string
    /** The folder is not there any more; ONW makes it again when the author asks for it. */
    missing: boolean
    /** The author's own skills that are in it. */
    skills: string[]
    /** The enabled ones that are not: for these tools that are not open there or, with none, because they start from the continuation panel. */
    skippedSkills: Array<{ name: string; tools: string[] }>
    /** Antigravity would cut the rules off. */
    rulesTooLong: boolean
    draftBytes: number
    /** What in artifacts/ nothing has changed in for 30 days, the oldest first. */
    oldDrafts: Array<{ name: string; bytes: number; modifiedAt: string }>
}
