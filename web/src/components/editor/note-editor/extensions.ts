import { Extension, Node, markInputRule, mergeAttributes, type AnyExtension } from '@tiptap/core'
import { Code } from '@tiptap/extension-code'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Placeholder from '@tiptap/extension-placeholder'
import { Table, TableCell, TableHeader, TableKit } from '@tiptap/extension-table'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node as DocumentNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'

import { TermMentionsExtension } from '@/components/editor/terms/term-mentions-extension'
import { isAllowedImageSrc } from '@/lib/markdown/parser'
import { findShortColumns, tableCellClass } from '@/lib/markdown/table-layout'

/** The note editor's schema: exactly what `markdownToDoc` produces and `docToMarkdown` can write. */

const NOTE_LINK_SCHEME_RE = /^(chapter|act|llm|model):\S/

/** An image inside a line of text, as in `![alt](src)`. */
const NoteImage = Node.create({
    name: 'image',
    group: 'inline',
    inline: true,
    draggable: true,

    addAttributes() {
        return {
            src: { default: null },
            alt: { default: '' },
        }
    },

    parseHTML() {
        return [{
            tag: 'img[src]',
            getAttrs: (element) => (isAllowedImageSrc((element as HTMLElement).getAttribute('src') ?? '') ? null : false),
        }]
    },

    renderHTML({ HTMLAttributes }) {
        return ['img', mergeAttributes(HTMLAttributes, { class: 'my-1 max-h-64 w-auto max-w-full rounded-lg border', loading: 'lazy' })]
    },
})

/** A column's alignment, as the `:---:` of a Markdown table gives it. */
const cellAlignment = {
    align: {
        default: null,
        parseHTML: (element: HTMLElement) => {
            const value = element.style.textAlign || element.getAttribute('align')
            return value === 'left' || value === 'center' || value === 'right' ? value : null
        },
        renderHTML: (attributes: { align?: string | null }) => (attributes.align ? { style: `text-align: ${attributes.align}` } : {}),
    },
}

/** A table in the same scrolling frame a rendered table gets, so a wide one scrolls on its own. */
const NoteTable = Table.extend({
    renderHTML({ HTMLAttributes }) {
        return ['div', { class: 'tableWrapper onw-table-scroll' }, ['table', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), ['tbody', 0]]]
    },
})

const NoteTableCell = TableCell.extend({
    addAttributes() {
        return { ...this.parent?.(), ...cellAlignment }
    },
})

const NoteTableHeader = TableHeader.extend({
    addAttributes() {
        return { ...this.parent?.(), ...cellAlignment }
    },
})

function tableColumnDecorations(doc: DocumentNode) {
    const decorations: Decoration[] = []
    doc.descendants((node, position) => {
        if (node.type.name !== 'table') return true
        const rows: { text: string; from: number; to: number }[][] = []
        node.forEach((row, rowOffset) => {
            const cells: { text: string; from: number; to: number }[] = []
            row.forEach((cell, cellOffset) => {
                const from = position + 1 + rowOffset + 1 + cellOffset
                const text = cell.textBetween(0, cell.content.size, '\n', (leaf) => (leaf.type.name === 'hardBreak' ? '\n' : ' '))
                cells.push({ text, from, to: from + cell.nodeSize })
            })
            rows.push(cells)
        })
        const short = findShortColumns(rows.map((row) => row.map((cell) => cell.text)))
        for (const row of rows) {
            row.forEach((cell, column) => decorations.push(Decoration.node(cell.from, cell.to, { class: tableCellClass(short[column]) })))
        }
        return false
    })
    return DecorationSet.create(doc, decorations)
}

const tableColumnLayoutKey = new PluginKey<DecorationSet>('noteTableColumnLayout')

/** Table cells get the classes a rendered table has, so a table looks the same while it is edited. */
const TableColumnLayout = Extension.create({
    name: 'noteTableColumnLayout',

    addProseMirrorPlugins() {
        return [new Plugin({
            key: tableColumnLayoutKey,
            state: {
                init: (_, state) => tableColumnDecorations(state.doc),
                apply: (transaction, decorations) => (transaction.docChanged ? tableColumnDecorations(transaction.doc) : decorations),
            },
            props: {
                decorations: (state) => tableColumnLayoutKey.getState(state),
            },
        })]
    },
})

/**
 * `**bold**`, `*italic*` and `~~strike~~` typed anywhere in a line. Tiptap's own rules want a
 * space before the opening mark, which Chinese text does not have.
 */
const InlineMarkInputRules = Extension.create({
    name: 'noteInlineMarkInputRules',

    addInputRules() {
        const { bold, italic, strike } = this.editor.schema.marks
        return [
            markInputRule({ find: /(\*\*(?!\s)([^*]+?)(?<!\s)\*\*)$/, type: bold }),
            markInputRule({ find: /(?<!\*)(\*(?![\s*])([^*]+?)(?<!\s)\*)$/, type: italic }),
            markInputRule({ find: /(~~(?!\s)([^~]+?)(?<!\s)~~)$/, type: strike }),
        ]
    },
})

export function createNoteEditorExtensions(placeholder: string): AnyExtension[] {
    return [
        StarterKit.configure({
            // Inline code may sit inside bold text or a link, as Markdown allows.
            code: false,
            // Markdown has no underline.
            underline: false,
            link: {
                openOnClick: false,
                isAllowedUri: (url, context) => NOTE_LINK_SCHEME_RE.test(url) || context.defaultValidate(url),
            },
        }),
        Code.extend({ excludes: '' }),
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
        NoteTable,
        NoteTableCell,
        NoteTableHeader,
        TableColumnLayout,
        NoteImage,
        InlineMarkInputRules,
        Placeholder.configure({ placeholder }),
        TermMentionsExtension,
    ]
}
