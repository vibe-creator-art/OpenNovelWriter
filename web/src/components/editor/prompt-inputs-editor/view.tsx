'use client'

import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { AdvancedDropdownOptionDialog } from '@/components/editor/prompt-inputs-editor/advanced-dropdown-option-dialog'
import { EditorPanel } from '@/components/editor/prompt-inputs-editor/editor-panel'
import { InputsListPanel } from '@/components/editor/prompt-inputs-editor/inputs-list-panel'
import { PreviewPanel } from '@/components/editor/prompt-inputs-editor/preview-panel'

export function InputsEditorView({ model }: { model: InputsEditorModel }) {
    return (
        <>
            {/* The columns follow the room the editor is given, not the window: side by side when
                all three fit, the preview under the other two when they do not, one column when narrow. */}
            <div className="@container">
                <div className="grid gap-x-8 gap-y-8 @[720px]:grid-cols-[260px_minmax(0,1fr)] @[1100px]:grid-cols-[260px_minmax(0,1.2fr)_minmax(0,1fr)]">
                    <InputsListPanel model={model} />
                    <EditorPanel model={model} />
                    <PreviewPanel model={model} className="@[720px]:col-span-2 @[1100px]:col-span-1" />
                </div>
            </div>

            <AdvancedDropdownOptionDialog model={model} />
        </>
    )
}
