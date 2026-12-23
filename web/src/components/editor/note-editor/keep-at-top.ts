/**
 * Runs `load`, which puts other text into the editor `content`. What is scrolled to its very top
 * stays there.
 *
 * When something changes above the text in view, browsers scroll along, so that this text stays in
 * its place. Safari does not, so there ProseMirror does it, but also at the very top, where browsers
 * leave the page alone. A note would then open scrolled past its title: it is loaded into an empty
 * editor, and ProseMirror follows the empty paragraph, which becomes the one below the title.
 */
export function keepAtTop(content: Element, load: () => void) {
    const atTop: Element[] = []
    for (let box = content.parentElement; box; box = box.parentElement) {
        // Below zero while Safari lets the page be pulled down past its top.
        if (box.scrollTop <= 0) atTop.push(box)
    }
    load()
    for (const box of atTop) {
        if (box.scrollTop > 0) box.scrollTop = 0
    }
}
