'use client'

import type { InputsEditorProps } from '@/components/editor/prompt-inputs-editor/model'
import { useInputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { InputsEditorView } from '@/components/editor/prompt-inputs-editor/view'

export function InputsEditor(props: InputsEditorProps) {
    const model = useInputsEditorModel(props)

    return <InputsEditorView model={model} />
}
