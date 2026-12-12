import type { MaterialSearchHit } from '@/lib/materials'

/** One search hit as a line of text: the words around the match, with the match marked. */
export function MaterialHitSnippet({ hit }: { hit: Pick<MaterialSearchHit, 'before' | 'match' | 'after'> }) {
    return (
        <span className="break-words">
            {hit.before}
            <mark className="rounded-sm bg-yellow-300/60 text-foreground dark:bg-yellow-500/40">{hit.match}</mark>
            {hit.after}
        </span>
    )
}
