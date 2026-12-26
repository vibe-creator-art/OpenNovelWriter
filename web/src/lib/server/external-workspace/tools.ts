import { createOnwToolSpecs } from '@/lib/server/agent/tools'
import type { OnwToolScope, OnwToolSpec } from '@/lib/server/agent/tools/context'

import { EXTERNAL_TOOL_NAMES } from './tool-names'

export function createExternalToolSpecs(context: OnwToolScope): OnwToolSpec[] {
    return createOnwToolSpecs(context).filter((spec) => EXTERNAL_TOOL_NAMES.has(spec.name))
}
