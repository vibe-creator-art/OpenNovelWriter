import {
    Brain,
    CalendarClock,
    CircleDashed,
    CircleDot,
    Eye,
    Gem,
    HeartPulse,
    IdCard,
    Link2,
    MapPin,
    Package,
    Target,
    Zap,
    type LucideIcon,
} from 'lucide-react'

import { STORED_STORY_FACT_CATEGORIES } from '@/lib/story-state-model'

// How a Story State fact's category is drawn, wherever facts appear. Names come from the messages
// `editor.storyState.categories.<KEY>` (the category) and `editor.storyState.categoryRows.<KEY>` (the
// question it answers on an entity's card: 在哪, 持有 …).

const CATEGORY_ICONS: Record<string, LucideIcon> = {
    LOCATION: MapPin,
    POSSESSION: Package,
    CONDITION: HeartPulse,
    IDENTITY: IdCard,
    RELATION: Link2,
    ABILITY: Zap,
    KNOWLEDGE: Eye,
    BELIEF: Brain,
    INTENT: Target,
    TRAIT: Gem,
    EVENT: CalendarClock,
    OTHER: CircleDot,
    UNCATEGORIZED: CircleDashed,
}

/** The category's part of the `onw-cat-*` class and `--ss-cat-*` variable of globals.css. */
const CATEGORY_PIGMENTS: Record<string, string> = {
    LOCATION: 'location',
    POSSESSION: 'possession',
    CONDITION: 'condition',
    IDENTITY: 'identity',
    RELATION: 'relation',
    ABILITY: 'ability',
    KNOWLEDGE: 'knowledge',
    BELIEF: 'belief',
    INTENT: 'intent',
    TRAIT: 'trait',
    EVENT: 'event',
    OTHER: 'other',
}

const NEUTRAL_TINT = 'bg-foreground/[0.06] text-muted-foreground'
const NEUTRAL_COLOR = '#a1a1aa'

/** Puts categories in Story State's own order: where, what, who … then events, the catch-all, the unfiled. */
export function compareStoryFactCategories(a: string, b: string) {
    const order: readonly string[] = STORED_STORY_FACT_CATEGORIES
    return order.indexOf(a) - order.indexOf(b)
}

export function StoryFactCategoryIcon({ category, className }: { category: string; className?: string }) {
    const Icon = CATEGORY_ICONS[category] ?? CircleDashed
    return <Icon className={className} />
}

/** A soft fill and a matching text colour for the category, for a small mark beside a fact. */
export function storyFactCategoryTint(category: string) {
    const pigment = CATEGORY_PIGMENTS[category]
    return pigment ? `onw-cat onw-cat-${pigment}` : NEUTRAL_TINT
}

/** The category's pigment as a CSS value, the same in every theme: for strokes and dots where a class cannot reach. */
export function storyFactCategoryColor(category: string) {
    const pigment = CATEGORY_PIGMENTS[category]
    return pigment ? `var(--ss-cat-${pigment})` : NEUTRAL_COLOR
}
