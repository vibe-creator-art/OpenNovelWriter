import { parseLabelIdsJson } from '@/lib/labels'
import { parseTermIdsJson } from '@/lib/term-ids'

/** A stored chapter as the API sends it: label and term ids as lists. */
export function serializeChapter<T extends { labelIdsJson: string; termIdsJson: string }>(
    record: T
): Omit<T, 'labelIdsJson' | 'termIdsJson'> & { labelIds: string[]; termIds: string[] } {
    const { labelIdsJson, termIdsJson, ...rest } = record
    return {
        ...(rest as Omit<T, 'labelIdsJson' | 'termIdsJson'>),
        labelIds: parseLabelIdsJson(labelIdsJson),
        termIds: parseTermIdsJson(termIdsJson),
    }
}
