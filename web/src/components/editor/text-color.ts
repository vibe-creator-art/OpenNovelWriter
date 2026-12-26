import { InputRule, Mark } from '@tiptap/core'
import { Transform } from '@tiptap/pm/transform'
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { colorStyle, findColorTags, parseColor } from '@/lib/text-color.cjs'

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        textColor: {
            /** Color the selected text, or what is typed next. Any CSS color; one that is not valid changes nothing. */
            setTextColor: (color: string) => ReturnType
            unsetTextColor: () => ReturnType
        }
    }
}

export const TEXT_COLOR_MARK = 'textColor'

/** Stands for a place that holds no text of a tag, so that a tag is never read across it. */
const GAP = '\n'

/** The text of a range, and where each of its characters sits in the document. */
function readText(doc: ProseMirrorNode, from: number, to: number) {
    const colorMark = doc.type.schema.marks[TEXT_COLOR_MARK]
    let text = ''
    const at: number[] = []
    const gap = (pos: number) => {
        text += GAP
        at.push(pos)
    }
    doc.nodesBetween(from, to, (node, pos) => {
        if (node.isTextblock) {
            gap(pos)
            return node.type.allowsMarkType(colorMark)
        }
        if (node.isText) {
            const takesColor = !node.marks.some((mark) => mark.type.excludes(colorMark) && mark.type !== colorMark)
            for (let index = Math.max(0, from - pos); index < Math.min(node.nodeSize, to - pos); index += 1) {
                if (takesColor) {
                    text += node.text![index]
                    at.push(pos + index)
                } else {
                    gap(pos + index)
                }
            }
        } else if (node.isInline) {
            gap(pos)
        }
        return true
    })
    return { text, at }
}

/**
 * Turns color tags that stand in the text of a range into colored text. A line that held nothing
 * but tags goes with them. Returns whether there were any.
 */
export function convertColorTags(tr: Transform, from = 0, to = tr.doc.content.size): boolean {
    const { text, at } = readText(tr.doc, from, to)
    const tags = findColorTags(text)
    if (tags.length === 0) return false
    const places = tags.map((tag) => ({ from: at[tag.start], to: at[tag.end - 1] + 1, color: tag.color }))

    // Outer colors first: an inner one takes its text over.
    const { marks } = tr.doc.type.schema
    places.forEach((place, index) => {
        if (!place.color) return
        let depth = 1
        let end = index + 1
        while ((depth += places[end].color ? 1 : -1) > 0) end += 1
        tr.addMark(place.to, places[end].from, marks[TEXT_COLOR_MARK].create({ color: place.color }))
    })

    for (const place of places.reverse()) {
        tr.delete(place.from, place.to)
        const $pos = tr.doc.resolve(place.from)
        if ($pos.depth > 0 && $pos.parent.content.size === 0 && $pos.node(-1).childCount > 1) tr.delete($pos.before(), $pos.after())
    }
    return true
}

/** The same for text about to be pasted. */
export function convertColorTagsInSlice(slice: Slice, schema: Schema): Slice {
    // Text pasted into a line comes without the paragraph around it.
    const inline = slice.content.firstChild?.isInline ?? false
    const content = inline ? Fragment.from(schema.nodes.paragraph.create(null, slice.content)) : slice.content
    const tr = new Transform(schema.topNodeType.create(null, content))
    if (!convertColorTags(tr)) return slice
    const converted = inline ? tr.doc.firstChild!.content : tr.doc.content
    // The line at an end may be gone, and a section break beside it cannot be open.
    const most = Slice.maxOpen(converted)
    return new Slice(converted, Math.min(slice.openStart, most.openStart), Math.min(slice.openEnd, most.openEnd))
}

/**
 * Pasted HTML without its text colors, unless it was copied from an editor like this one. A web page
 * or a Word file sets a color on ordinary text too, such as black, which cannot be read on a dark page.
 */
export function dropForeignColors(html: string): string {
    if (html.includes('data-pm-slice')) return html
    return html.replace(/<[a-z][^<>]*\sstyle\s*=[^<>]*>/gi, (tag) => tag.replace(/([\s"';])color\s*:[^;"'>]*;?/gi, '$1'))
}

/** Colored text: a `<span>` with a color style, in the chapter's HTML as in what the author types or pastes. */
export const TextColor = Mark.create({
    name: TEXT_COLOR_MARK,
    // After bold and italic, so that it is written inside them.
    priority: 50,

    addAttributes() {
        return { color: { default: null, rendered: false } }
    },

    parseHTML() {
        return [{
            style: 'color',
            getAttrs: (value) => {
                const color = parseColor(value)
                return color ? { color } : false
            },
        }]
    },

    renderHTML({ mark }) {
        return ['span', { style: colorStyle(mark.attrs.color) }, 0]
    },

    addCommands() {
        return {
            setTextColor: (value) => ({ commands }) => {
                const color = parseColor(value)
                return color !== null && commands.setMark(this.name, { color })
            },
            unsetTextColor: () => ({ commands }) => commands.unsetMark(this.name),
        }
    },

    /** A tag typed by hand colors its text once it is closed. */
    addInputRules() {
        return [new InputRule({
            find: /<\/span>$/i,
            handler: ({ state, range, match }) => {
                const { tr } = state
                tr.insertText(match[0], range.from, range.to)
                if (!convertColorTags(tr, tr.doc.resolve(range.from).start(), range.from + match[0].length)) return null
                // What is typed next stands behind the closing tag.
                tr.removeStoredMark(this.type)
            },
        })]
    },

    addProseMirrorPlugins() {
        const { schema } = this.editor
        return [new Plugin({
            props: {
                transformPastedHTML: dropForeignColors,
                transformPasted: (slice) => convertColorTagsInSlice(slice, schema),
            },
        })]
    },
})
