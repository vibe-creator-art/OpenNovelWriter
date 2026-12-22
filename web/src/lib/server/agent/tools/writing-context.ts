import { z } from 'zod'

import { buildMentionRegex, findMentionsInText, getMentionPhrasesFromTitleAndAliases, toMentionPhraseKey } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import { prisma } from '@/lib/db'
import { markdownToPlainText } from '@/lib/markdown/plain-text'
import { quoteChapterEnding } from '@/lib/server/chapter-excerpt'
import { searchNovelChapters } from '@/lib/server/hybrid-retrieval'
import { buildNovelWorkspaceChapterFile, formatActHeading, formatChapterHeading, isChineseLanguage } from '@/lib/server/novel-workspace-projection.cjs'
import { assignUniqueTermFileNames } from '@/lib/server/novel-workspace-terms.cjs'
import { getStoryStateBeforeChapter, listStoryEntities, queryStoryFacts, type QueriedStoryFact } from '@/lib/server/story-state'
import { describeStoryStateCoverage } from '@/lib/server/story-state-coverage'
import { isStoryEvent } from '@/lib/story-state-model'
import { getTermStateEntries } from '@/lib/term-state'

import { requireSessionNovel, type OnwToolContext, type OnwToolSpec } from './context'
import { lengthWithShortIds } from './ids'
import { id, objectSchema, parse } from './story-state'
import { describeStoryFact, shareLimit } from './story-state-query'
import { inReadingOrder } from './structure'

const MIN_MAX_CHARS = 2_000
/** Also the default. */
const MAX_MAX_CHARS = 12_000
/**
 * What each part may take, its heading included. What the others leave goes to the outlines, then to the ending: a
 * model that is shown only the last page opens the chapter all the same, to hear how it sounds.
 */
const ROOM = { ending: 2_500, outline: 1_200, actOutline: 600, previous: 1_000, people: 1_600, related: 1_000 }
/** What the ending keeps while other parts can still give way. */
const ENDING_KEEPS = 1_200
/** A text cut shorter than this says nothing; the part then only names where to look. */
const SHORTEST_CUT = 80

const PREVIOUS_CHAPTERS = 3
/** In place of the summary a chapter does not have. */
const ENDING_FOR_SUMMARY = 300
const MAX_PEOPLE = 8
const MAX_OTHER_NAMES = 20
/** States given to a person before the next one is added at all. */
const FIRST_STATES = 3
const INTRO_LENGTH = 100
const RELATED_CHAPTERS = 3
/** With more chapters than this between the ledger and the chapter, its states are old; the previous chapters cannot fill the gap. */
const MAX_UNRECORDED = 3
/** What the next scene has to get right about someone, the most pressing first. */
const STATE_ORDER = ['LOCATION', 'CONDITION', 'POSSESSION', 'RELATION', 'INTENT']

type Language = 'zh' | 'en'
type Chapter = { id: string; title: string; actNumber: number; order: number; wordCount: number; summary: string | null; number: number }

const CHINESE = {
    chapter: (heading: string, chapterId: string) => `${heading} [${chapterId}]`,
    here: (chapter: string, act: string, words: number) => `${chapter}，${act}。${words > 0 ? `已写 ${count(words)} 字。` : '还没有正文。'}`,
    neighbours: (previous: string | null, next: string | null) => `上一章：${previous ?? '没有'}；下一章：${next ?? '没有'}。`,
    words: (words: number) => (words > 0 ? `，${count(words)} 字` : '，还没有正文'),
    ledger: (coverage: string) => `账本：${coverage}`,
    noOutline: (chapter: boolean, act: boolean): string => (chapter && act ? '本章没有章纲，本卷没有卷纲。' : chapter ? '本章没有章纲。' : '本卷没有卷纲。'),

    whole: '## 本章正文',
    wholeNote: (file: string) => `（到目前为止的全文，不用再读 ${file}）`,
    ending: '## 本章正文的结尾',
    endingNote: (words: number, line: number, file: string) => `（本章共 ${count(words)} 字，这里是结尾，从 ${file} 的第 ${line} 行起；往下接着写，看这些就够）`,
    previousWhole: (chapter: string) => `## 上文：${chapter}`,
    previousWholeNote: (file: string) => `（本章还没有正文。这是那一章的全文，不用再读 ${file}）`,
    previousEnding: (chapter: string) => `## 上文：${chapter}的结尾`,
    previousEndingNote: (words: number, line: number, file: string) => `（本章还没有正文。那一章共 ${count(words)} 字，这里从 ${file} 的第 ${line} 行起；往下接着写，看这些就够）`,
    noProse: '## 上文\n本章和前面的章都还没有正文。',

    outline: '## 本章章纲',
    actOutline: (act: string) => `## ${act}的卷纲`,
    cut: (length: number, file: string) => `（共 ${count(length)} 字符，这里没有给全，全文在 ${file}）`,

    previous: (chapters: number) => `## 前面 ${chapters} 章的摘要`,
    previousCut: '（有删节，摘要全文在 novel/outline.md）',
    noSummary: '（没有摘要，取结尾）',
    endingAbove: '（没有摘要，正文见上文）',

    people: '## 出场的人和物',
    nobody: '本章正文、章纲和 focus 里没有认出词条或账本里的名字。',
    states: { now: '状态是账本里现在成立的。', behind: (chapter: number) => `状态是账本里现在成立的，只记到第 ${chapter} 章，其后的变化看上面的摘要。` },
    statesAt: (label: string, momentId: string) => `状态取自本章之前的时间点「${label}」[${momentId}]，之后才发生的不在里面。`,
    statesOld: (chapter: number, unrecorded: number) => `账本只记到第 ${chapter} 章，到本章还隔着 ${unrecorded} 章正文，状态太旧，没有附上。`,
    statesNone: '账本里没有本章之前的内容，没有附上状态。',
    more: '列得不全的，用 query_story_state 查。',
    person: (name: string, notes: string[]) => `### ${name}${notes.length > 0 ? `（${notes.join('；')}）` : ''}`,
    term: (file: string) => `词条 ${file}`,
    stateCount: (shown: number, total: number) => (shown < total ? `状态共 ${total} 条，列出 ${shown} 条` : ''),
    others: (names: string[], total: number) => `还提到：${names.join('、')}${total > names.length ? ` 等 ${total} 个` : ''}`,

    related: '## 相关前文',
    relatedNote: '（按 focus 检索，只找本章之前的章）',
    passage: (chapter: string, file: string, first: number, last: number) => `### ${chapter}，${file} 第 ${first === last ? first : `${first}–${last}`} 行`,
    nothingRelated: '没有找到。',
    noRoom: (tool: string) => `（没有放下，用 ${tool} 查）`,
}

const ENGLISH: typeof CHINESE = {
    chapter: (heading, chapterId) => `${heading} [${chapterId}]`,
    here: (chapter, act, words) => `${chapter}, in ${act}. ${words > 0 ? `${count(words)} words so far.` : 'No prose yet.'}`,
    neighbours: (previous, next) => `Previous: ${previous ?? 'none'}. Next: ${next ?? 'none'}.`,
    words: (words) => (words > 0 ? `, ${count(words)} words` : ', no prose yet'),
    ledger: (coverage) => `Ledger: ${coverage}`,
    noOutline: (chapter, act) => (chapter && act ? 'Neither the chapter nor its act has a detailed outline.' : chapter ? 'The chapter has no detailed outline.' : 'The act has no detailed outline.'),

    whole: '## The chapter so far',
    wholeNote: (file) => `(All of its prose; no need to read ${file}.)`,
    ending: '## Where the chapter stops',
    endingNote: (words, line, file) => `(The end of its ${count(words)} words, from line ${line} of ${file}. Enough to write on from here.)`,
    previousWhole: (chapter) => `## What comes before: ${chapter}`,
    previousWholeNote: (file) => `(This chapter has no prose yet. This is all of that one; no need to read ${file}.)`,
    previousEnding: (chapter) => `## What comes before: the end of ${chapter}`,
    previousEndingNote: (words, line, file) => `(This chapter has no prose yet. That one has ${count(words)} words; this is from line ${line} of ${file}. Enough to write on from here.)`,
    noProse: '## What comes before\nNeither this chapter nor any before it has prose yet.',

    outline: '## Detailed outline of the chapter',
    actOutline: (act) => `## Detailed outline of ${act}`,
    cut: (length, file) => `(Cut off: ${count(length)} characters in all, in ${file}.)`,

    previous: (chapters) => `## Summaries of the ${chapters === 1 ? 'chapter' : `${chapters} chapters`} before`,
    previousCut: '(Shortened; the full summaries are in novel/outline.md.)',
    noSummary: '(No summary; this is its end.)',
    endingAbove: '(No summary; its prose is above.)',

    people: '## People and things that appear',
    nobody: 'No name of a term or of the ledger was recognized in the prose, the outline or focus.',
    states: { now: 'The states are those that hold now in the ledger.', behind: (chapter) => `The states are those that hold now in the ledger, which reaches chapter ${chapter} only; see the summaries above for what changed since.` },
    statesAt: (label, momentId) => `The states are those at "${label}" [${momentId}], a moment before this chapter; what happens later is left out.`,
    statesOld: (chapter, unrecorded) => `The ledger reaches chapter ${chapter} only, with ${unrecorded} written chapters between it and this one. Its states are too old and left out.`,
    statesNone: 'The ledger has nothing from before this chapter, so no states are given.',
    more: 'Where states are missing, use query_story_state.',
    person: (name, notes) => `### ${name}${notes.length > 0 ? ` (${notes.join('; ')})` : ''}`,
    term: (file) => `term ${file}`,
    stateCount: (shown, total) => (shown < total ? `${shown} of ${total} states` : ''),
    others: (names, total) => `Also named: ${names.join(', ')}${total > names.length ? `, ${total} in all` : ''}`,

    related: '## Related passages',
    relatedNote: '(Found by focus, in the chapters before this one only.)',
    passage: (chapter, file, first, last) => `### ${chapter}, ${file} ${first === last ? `line ${first}` : `lines ${first}-${last}`}`,
    nothingRelated: 'Nothing was found.',
    noRoom: (tool) => `(No room; use ${tool}.)`,
}

type Copy = typeof CHINESE

/**
 * One part of the answer. `write` gives it in at most this many characters: whole, shortened with a word on where the
 * rest is, or, with too little room even for that, only that word.
 */
type Part = { room: number; write: (most: number) => string }

const size = lengthWithShortIds

function count(value: number) {
    return value.toLocaleString('en-US')
}

function oneLine(text: string) {
    return text.replace(/\s+/gu, ' ').trim()
}

function clip(text: string, most: number) {
    return text.length <= most ? text : `${text.slice(0, Math.max(0, most - 1)).trimEnd()}…`
}

// --- The parts ----------------------------------------------------------------------------------

function outlinePart(copy: Copy, heading: string, text: string, file: string, room: number): Part {
    const note = copy.cut(text.length, file)
    return {
        room,
        write(most) {
            const whole = `${heading}\n${text}`
            if (size(whole) <= most) return whole
            const left = most - size(`${heading}\n\n${note}`)
            return left < SHORTEST_CUT ? `${heading}\n${note}` : `${heading}\n${clip(text, left)}\n${note}`
        },
    }
}

type ChapterFile = { markdown: string; firstProseLine: number }

function endingPart(chapterFile: ChapterFile, heading: (whole: boolean) => string, note: (firstLine: number, whole: boolean) => string): Part {
    const write = (most: number) => {
        const { firstLine, text, whole } = quoteChapterEnding(chapterFile, most)
        return `${heading(whole)}\n${note(firstLine, whole)}\n\n${text}`
    }
    return {
        room: ROOM.ending,
        write(most) {
            let room = most
            let text = write(room)
            while (size(text) > most && room > SHORTEST_CUT) {
                room = Math.max(SHORTEST_CUT, room - (size(text) - most))
                text = write(room)
            }
            return text
        },
    }
}

/** `body` gives the summary, or what stands in for it, in at most this many characters. */
function previousPart(copy: Copy, chapters: Array<{ heading: string; length: number; body: (most: number) => string }>): Part {
    const heading = copy.previous(chapters.length)
    const write = (rooms: number[], cut: boolean) => [
        heading,
        ...chapters.flatMap((chapter, index) => [`### ${chapter.heading}`, chapter.body(rooms[index])]),
        ...(cut ? [copy.previousCut] : []),
    ].join('\n')
    const lengths = chapters.map((chapter) => chapter.length)
    return {
        room: ROOM.previous,
        write(most) {
            const whole = write(lengths, false)
            if (size(whole) <= most) return whole
            const left = most - size(write(lengths, true)) + lengths.reduce((sum, length) => sum + length, 0)
            return left < SHORTEST_CUT * chapters.length ? `${heading}\n${copy.previousCut}` : write(shareLimit(lengths, left), true)
        },
    }
}

type Person = { name: string; entityId: string | null; termFile: string | null; intro: string; states: QueriedStoryFact[] }

function peoplePart(copy: Copy, language: Language, people: Person[], ledgerNote: string): Part {
    const worthwhile = people.filter((person) => person.intro || person.states.length > 0).slice(0, MAX_PEOPLE)
    const block = (person: Person, shown: number) => [
        copy.person(person.entityId ? `${person.name} [${person.entityId}]` : person.name, [
            person.termFile ? copy.term(person.termFile) : '',
            copy.stateCount(shown, person.states.length),
        ].filter(Boolean)),
        ...(person.intro ? [person.intro] : []),
        ...person.states.slice(0, shown).map((fact) => describeStoryFact(fact, fact.subjectEntityId === person.entityId ? null : fact.subjectEntity.name, language)),
    ].join('\n')
    const write = (shown: Array<{ person: Person; states: number }>) => {
        const listed = new Set(shown.map(({ person }) => person))
        const others = people.filter((person) => !listed.has(person)).map((person) => person.name)
        const incomplete = shown.some(({ person, states }) => states < person.states.length)
        return [
            copy.people,
            ...[people.length === 0 ? copy.nobody : '', ledgerNote, incomplete ? copy.more : ''].filter(Boolean),
            ...shown.map(({ person, states }) => block(person, states)),
            ...(others.length > 0 ? [copy.others(others.slice(0, MAX_OTHER_NAMES), others.length)] : []),
        ].join('\n')
    }
    return {
        room: ROOM.people,
        write(most) {
            const shown: Array<{ person: Person; states: number }> = []
            for (const person of worthwhile) {
                const entry = { person, states: Math.min(FIRST_STATES, person.states.length) }
                // Without an introduction or a state there is only the name, and that is listed at the end.
                const fewest = person.intro ? 0 : 1
                shown.push(entry)
                while (entry.states > fewest && size(write(shown)) > most) entry.states -= 1
                if (size(write(shown)) <= most) continue
                shown.pop()
                break
            }
            // Then one more state for each in turn, so that the first does not take all the room.
            for (let round = FIRST_STATES + 1; round <= STATE_ORDER.length; round += 1) {
                for (const entry of shown) {
                    if (entry.states !== round - 1 || entry.person.states.length < round) continue
                    entry.states = round
                    if (size(write(shown)) > most) entry.states = round - 1
                }
            }
            return write(shown)
        },
    }
}

function relatedPart(copy: Copy, passages: Array<{ heading: string; text: string }>, warnings: string[]): Part {
    const head = [copy.related, copy.relatedNote, ...warnings].join('\n')
    return {
        room: ROOM.related,
        write(most) {
            if (passages.length === 0) return `${head}\n${copy.nothingRelated}`
            const blocks: string[] = []
            for (const { heading, text } of passages) {
                const block = `${heading}\n${text}`
                if (size([head, ...blocks, block].join('\n')) <= most) blocks.push(block)
            }
            return blocks.length > 0 ? [head, ...blocks].join('\n') : `${copy.related}\n${copy.noRoom('retrieve_story_context')}`
        },
    }
}

/**
 * The parts in their order, within `most` characters. Each takes at most its own room; what is left then goes to
 * those in `growFirst`, in that order. When it is too much, they are shortened in the order of `cutFirst`, each no
 * further than `keeps`.
 */
export function fitParts(head: string, parts: Array<Part | null>, order: { growFirst: Array<Part | null>; cutFirst: Array<{ part: Part | null; keeps?: number }> }, most: number) {
    const texts = new Map(parts.flatMap((part) => (part ? [[part, part.write(part.room)] as const] : [])))
    const whole = () => [head, ...texts.values()].join('\n\n')
    for (const part of order.growFirst) {
        const left = most - size(whole())
        if (part && left > 0) texts.set(part, part.write(size(texts.get(part)!) + left))
    }
    for (const { part, keeps = 0 } of order.cutFirst) {
        const over = size(whole()) - most
        if (!part || over <= 0) continue
        const now = size(texts.get(part)!)
        if (now > keeps) texts.set(part, part.write(Math.max(keeps, now - over)))
    }
    return whole()
}

// --- Who appears --------------------------------------------------------------------------------

type Named = { name: string; phrases: string[]; character: boolean; term: TermEntry | null; entityId: string | null }

/** The terms and the ledger's entities, one item for a term and the entity that stands for the same. */
function listNamed(terms: TermEntry[], entities: Awaited<ReturnType<typeof listStoryEntities>>): Named[] {
    const named = terms.filter((term) => !term.archived).map((term): Named => ({
        name: oneLine(term.title),
        phrases: getMentionPhrasesFromTitleAndAliases(term.title, term.aliases),
        character: term.categoryId === 'characters',
        term,
        entityId: null,
    }))
    const byPhrase = new Map(named.toReversed().flatMap((item) => item.phrases.map((phrase) => [toMentionPhraseKey(phrase), item])))
    for (const entity of entities) {
        const phrases = [entity.name, ...entity.aliases]
        const same = named.find((item) => item.term && item.term.id === entity.termId) ?? phrases.map((phrase) => byPhrase.get(toMentionPhraseKey(phrase))).find(Boolean)
        if (same && !same.entityId) {
            same.entityId = entity.id
            same.phrases.push(...phrases)
        } else {
            named.push({ name: oneLine(entity.name), phrases, character: entity.kind === 'CHARACTER', term: null, entityId: entity.id })
        }
    }
    // The author keeps these out of what a model is given.
    return named.filter((item) => item.term?.aiContextPolicy !== 'never')
}

const LATIN = /[\p{Script=Latin}\d]/u

/** How often each name stands in the text. One character alone is no name, nor is a part of a longer Latin word. */
function countMentions(named: Named[], text: string) {
    const owner = new Map<string, Named>()
    for (const item of named) {
        for (const phrase of item.phrases) {
            const key = toMentionPhraseKey(phrase)
            if ([...key].length > 1 && !owner.has(key)) owner.set(key, item)
        }
    }
    const counts = new Map<Named, number>()
    const regex = buildMentionRegex([...owner.keys()])
    for (const match of regex ? findMentionsInText(text, regex) : []) {
        const joined = (inside: string, outside: string | undefined) => LATIN.test(inside) && LATIN.test(outside ?? '')
        if (joined(match.text[0], text[match.start - 1]) || joined(match.text.at(-1)!, text[match.end])) continue
        const item = owner.get(toMentionPhraseKey(match.text))
        if (item) counts.set(item, (counts.get(item) ?? 0) + 1)
    }
    return counts
}

/** Who and what the chapter is about: those in focus first, then people before things, then the ones named most. */
function findPeople(named: Named[], focus: string, texts: string[]) {
    const inFocus = countMentions(named, focus)
    const inTexts = countMentions(named, texts.join('\n'))
    return named
        .filter((item) => inFocus.has(item) || inTexts.has(item) || item.term?.aiContextPolicy === 'always')
        .map((item) => ({ item, focus: inFocus.has(item), count: inTexts.get(item) ?? 0 }))
        .sort((left, right) => Number(right.focus) - Number(left.focus) || Number(right.item.character) - Number(left.item.character) || right.count - left.count)
        .map(({ item }) => item)
}

/** The newest state of each kind that matters, then the second newest, and so on; the other kinds last. */
function byUrgency(states: QueriedStoryFact[]) {
    const seen = new Map<string, number>()
    const place = (fact: QueriedStoryFact) => {
        const index = STATE_ORDER.indexOf(fact.category)
        return index < 0 ? STATE_ORDER.length : index
    }
    return states
        .map((fact) => {
            const turn = seen.get(fact.category) ?? 0
            seen.set(fact.category, turn + 1)
            return { fact, turn: place(fact) === STATE_ORDER.length ? Infinity : turn }
        })
        .sort((left, right) => (left.turn === right.turn ? place(left.fact) - place(right.fact) : left.turn - right.turn))
        .map(({ fact }) => fact)
}

type LedgerView = { usable: boolean; note: string }

/** Whether the ledger's states fit the chapter, and what to say about them. */
function viewLedger(copy: Copy, ledger: Awaited<ReturnType<typeof getStoryStateBeforeChapter>>): LedgerView {
    const { lastRecorded, unrecorded, recordedLater, moment } = ledger
    // The line on how far the ledger reaches has said so already.
    if (ledger.coverage.recorded === 0) return { usable: false, note: '' }
    if (lastRecorded === null || (recordedLater && !moment)) return { usable: false, note: copy.statesNone }
    if (unrecorded > MAX_UNRECORDED) return { usable: false, note: copy.statesOld(lastRecorded, unrecorded) }
    if (recordedLater && moment) return { usable: true, note: copy.statesAt(oneLine(moment.label), moment.id) }
    return { usable: true, note: unrecorded > 0 ? copy.states.behind(lastRecorded) : copy.states.now }
}

// --- The tool -----------------------------------------------------------------------------------

function parseTerms(stateJson: string | undefined) {
    let state: unknown = null
    try {
        state = JSON.parse(stateJson ?? 'null')
    } catch {
        // A term state that cannot be read is no reason to go without the rest.
    }
    return getTermStateEntries(state).filter((entry) => typeof entry.id === 'string' && typeof entry.title === 'string' && entry.title.trim()) as unknown as TermEntry[]
}

/** What to have at hand before writing prose for a chapter, gathered in one call. */
export function createWritingContextTool(context: OnwToolContext): OnwToolSpec {
    const { ownerId, novelId } = context
    const scope = { ownerId, novelId }
    const input = z.object({
        chapterId: id,
        focus: z.string().trim().optional(),
        maxChars: z.number().int().min(MIN_MAX_CHARS).max(MAX_MAX_CHARS).optional(),
    }).strict()

    return {
        name: 'get_writing_context',
        direct: true,
        readOnly: true,
        description: 'Everything to have at hand before you write prose for a chapter yourself: continue it, rewrite part of it, or write it from its outline. Call this first instead of opening files one by one. Returns where the chapter stands, how its prose ends (an empty chapter: how the last one before it ends), its detailed outline and its act\'s, the summaries of the 3 chapters before it, the people and things that appear with their terms and states, and, with focus, related passages from earlier chapters. What had to be cut says where the rest is. It shows the end of the chapter only: to change prose that is already there, read the chapter too.',
        narrowHint: 'Pass a lower maxChars.',
        parameters: objectSchema({
            chapterId: { type: 'string', description: 'The chapter to write in.' },
            focus: { type: 'string', description: 'Who, where and what the new passage is about, by name, such as "林羽 and 苏雪 at the inn, the rusted sword". Not the task ("continue chapter 12"), which finds nothing. Leave it out while you do not know yet: the people of the ending and the outline are found without it, and retrieve_story_context finds passages later.' },
            maxChars: { type: 'integer', minimum: MIN_MAX_CHARS, maximum: MAX_MAX_CHARS, description: `Default ${MAX_MAX_CHARS}.` },
        }, ['chapterId']),
        async run(args, { signal }) {
            const { chapterId, focus = '', maxChars = MAX_MAX_CHARS } = parse(input, args)
            const novel = await requireSessionNovel(context)
            const language: Language = isChineseLanguage(novel.language) ? 'zh' : 'en'
            const copy = language === 'zh' ? CHINESE : ENGLISH

            const [rows, acts, outlines, termState, entities, ledger] = await Promise.all([
                prisma.chapter.findMany({ where: { novelId }, select: { id: true, title: true, actNumber: true, order: true, wordCount: true, summary: true } }),
                prisma.act.findMany({ where: { novelId }, select: { number: true, title: true } }),
                prisma.outline.findMany({ where: { novelId }, select: { type: true, chapterId: true, actNumber: true, content: true } }),
                prisma.novelTermState.findUnique({ where: { novelId }, select: { stateJson: true } }),
                listStoryEntities(prisma, scope),
                getStoryStateBeforeChapter(prisma, { ...scope, chapterId }),
            ])
            const chapters = inReadingOrder(rows).map((chapter, index): Chapter => ({ ...chapter, number: index + 1 }))
            const at = chapters.findIndex((chapter) => chapter.id === chapterId)
            const chapter = chapters[at]
            const written = chapters.slice(0, at).filter((item) => item.wordCount > 0)
            const previous = written.slice(-PREVIOUS_CHAPTERS)
            /** The chapter whose end the new prose follows. */
            const last = chapter.wordCount > 0 ? chapter : previous.at(-1)

            const nameOf = (item: Chapter) => copy.chapter(formatChapterHeading(item.number, item.title, novel.language), item.id)
            const fileOf = (item: Chapter) => `novel/chapters/${item.id}.md`
            const actName: string = formatActHeading(chapter.actNumber, acts.find((act) => act.number === chapter.actNumber)?.title, novel.language)
            const outlineText = (content: string | undefined) => (content && markdownToPlainText(content) ? content.trim() : '')
            const chapterOutline = outlineText(outlines.find((outline) => outline.type === 'CHAPTER' && outline.chapterId === chapterId)?.content)
            const actOutline = outlineText(outlines.find((outline) => outline.type === 'ACT' && outline.actNumber === chapter.actNumber)?.content)

            // The files as the workspace has them, so that the lines and the text match.
            const quoted = [...new Set([...(last ? [last] : []), ...previous.filter((item) => !item.summary?.trim())])]
            const contents = await prisma.chapter.findMany({ where: { id: { in: quoted.map((item) => item.id) } }, select: { id: true, title: true, summary: true, content: true } })
            const files = new Map(contents.map((item) => [item.id, buildNovelWorkspaceChapterFile({ ...item, language: novel.language }) as ChapterFile]))

            const ending = last ? endingPart(
                files.get(last.id)!,
                (whole) => (last === chapter ? whole ? copy.whole : copy.ending : whole ? copy.previousWhole(nameOf(last)) : copy.previousEnding(nameOf(last))),
                (firstLine, whole) => (last !== chapter ? whole ? copy.previousWholeNote(fileOf(last)) : copy.previousEndingNote(last.wordCount, firstLine, fileOf(last))
                    : whole ? copy.wholeNote(fileOf(last)) : copy.endingNote(last.wordCount, firstLine, fileOf(last))),
            ) : null

            const summaries = previous.length > 0 ? previousPart(copy, previous.map((item) => {
                const heading = nameOf(item)
                const summary = item.summary?.trim()
                if (summary) return { heading, length: summary.length, body: (most) => clip(summary, most) }
                if (item === last) return { heading, length: copy.endingAbove.length, body: () => copy.endingAbove }
                const end = quoteChapterEnding(files.get(item.id)!, ENDING_FOR_SUMMARY)
                const whole = `${copy.noSummary}${end.text}`
                return {
                    heading,
                    length: whole.length,
                    body: (most) => (whole.length <= most ? whole : `${copy.noSummary}${quoteChapterEnding(files.get(item.id)!, most - copy.noSummary.length).text}`),
                }
            })) : null

            const terms = parseTerms(termState?.stateJson)
            const termFiles: Map<string, string> = assignUniqueTermFileNames(terms.filter((term) => !term.archived).map((term) => ({ id: term.id.trim(), title: term.title.trim() })))
            const people = findPeople(listNamed(terms, entities), focus, [chapterOutline, last ? quoteChapterEnding(files.get(last.id)!, ROOM.ending).text : ''])

            const view = viewLedger(copy, ledger)
            const entityIds = view.usable ? people.flatMap((person) => person.entityId ?? []) : []
            // Without their end: where one is known, it comes after the time looked at.
            const states = entityIds.length === 0 ? [] : (await queryStoryFacts(prisma, {
                ...scope,
                entityIds,
                ...(ledger.recordedLater ? { atMomentId: ledger.moment!.id, knownFromChapterIds: chapters.slice(0, at).map((item) => item.id) } : {}),
            })).facts.filter((fact) => !isStoryEvent(fact)).map((fact) => ({ ...fact, validToMoment: null }))
            // A state of two of them is listed once, with the one named first.
            const told = new Set<QueriedStoryFact>()
            const appearing = people.map((person): Person => {
                const own = states.filter((fact) => !told.has(fact) && [fact.subjectEntityId, fact.objectEntityId].includes(person.entityId ?? ''))
                for (const fact of own) told.add(fact)
                const file = person.term ? termFiles.get(person.term.id.trim()) : undefined
                return {
                    name: person.name,
                    entityId: person.entityId,
                    termFile: file ? `novel/terms/${file}` : null,
                    intro: person.term ? clip(oneLine([person.term.subtitle, markdownToPlainText(person.term.description ?? '')].filter(Boolean).join(' ')), INTRO_LENGTH) : '',
                    states: byUrgency(own),
                }
            })

            // The chapter quoted above is not quoted again.
            const searched = written.filter((item) => item !== last).map((item) => item.id)
            const search = focus && searched.length > 0
                ? await searchNovelChapters(prisma, { ...scope, query: focus, topK: RELATED_CHAPTERS, chapterIds: searched, signal })
                : null
            const byId = new Map(chapters.map((item) => [item.id, item]))
            const related = search ? relatedPart(copy, search.results.flatMap((result) => {
                const item = byId.get(result.chapterId)!
                const passage = [...result.excerpts].sort((left, right) => right.score - left.score)[0]
                return passage ? [{ heading: copy.passage(nameOf(item), fileOf(item), passage.firstLine, passage.lastLine), text: passage.text }] : []
            }), search.warnings) : null

            const outline = chapterOutline ? outlinePart(copy, copy.outline, chapterOutline, `novel/DetailedOutline/chapters/${chapterId}.md`, ROOM.outline) : null
            const actPart = actOutline ? outlinePart(copy, copy.actOutline(actName), actOutline, `novel/DetailedOutline/acts/${chapter.actNumber}.md`, ROOM.actOutline) : null
            const cast = peoplePart(copy, language, appearing, people.length > 0 ? view.note : '')
            const neighbour = (item: Chapter | undefined) => (item ? `${nameOf(item)}${copy.words(item.wordCount)}` : null)
            const head = [
                copy.here(nameOf(chapter), actName, chapter.wordCount),
                copy.neighbours(neighbour(chapters[at - 1]), neighbour(chapters[at + 1])),
                copy.ledger(describeStoryStateCoverage(ledger.coverage, language)),
                ...(outline && actPart ? [] : [copy.noOutline(!outline, !actPart)]),
                ...(ending ? [] : ['', copy.noProse]),
            ].join('\n')
            return fitParts(
                head,
                [ending, outline, actPart, summaries, cast, related],
                {
                    growFirst: [outline, actPart, ending],
                    cutFirst: [{ part: actPart }, { part: related }, { part: ending, keeps: ENDING_KEEPS }, { part: cast }, { part: summaries }, { part: outline }, { part: ending }],
                },
                maxChars,
            )
        },
    }
}
