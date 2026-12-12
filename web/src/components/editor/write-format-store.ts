'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const WRITE_FONT_FAMILIES = [
    'sans',
    'songti',
    'heiti',
    'kaiti',
    'fangsong',
    'times',
    'georgia',
    'arial',
] as const
export type WriteFontFamily = (typeof WRITE_FONT_FAMILIES)[number]
export type WriteTextSize = 'sm' | 'md' | 'lg' | 'xl'
export type WriteTextIndent = 'none' | 'sm' | 'md'
export type WriteLineHeight = 'tight' | 'normal' | 'relaxed' | 'loose'
export type WriteParagraphSpacing = 'none' | 'sm' | 'md' | 'lg'

export type WriteJumpPosition = 'start' | 'end'
export type WriteAiOutputStyle = 'none' | 'card'
/** The parts of a continuation's output that can each be shown as a tinted card. */
export type WriteAiOutputPart = 'planning' | 'reasoning' | 'content'

/** The card of each part: its border and tint. Padding and radius are left to where it is drawn. */
export const WRITE_AI_OUTPUT_CARD_CLASS: Record<WriteAiOutputPart, string> = {
    planning: 'border-sky-200/70 bg-gradient-to-br from-sky-50/80 via-background to-cyan-50/60 dark:border-sky-900/50 dark:from-sky-950/30 dark:to-cyan-950/20',
    reasoning: 'border-amber-200/70 bg-gradient-to-br from-amber-50/80 via-background to-orange-50/60 dark:border-amber-900/50 dark:from-amber-950/30 dark:to-orange-950/20',
    content: 'border-violet-200/70 bg-gradient-to-br from-violet-50/80 via-background to-indigo-50/60 dark:border-violet-900/50 dark:from-violet-950/30 dark:to-indigo-950/20',
}

export const WRITE_FONT_FAMILY_STACK: Record<WriteFontFamily, string> = {
    sans: 'var(--font-sans)',
    songti: '"Songti SC", STSong, SimSun, "Noto Serif CJK SC", "Source Han Serif SC", "Noto Serif SC", serif',
    heiti: '"Heiti SC", STHeiti, SimHei, "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC", sans-serif',
    kaiti: '"Kaiti SC", STKaiti, KaiTi, "AR PL UKai CN", serif',
    fangsong: 'STFangsong, FangSong, "FangSong_GB2312", serif',
    times: '"Times New Roman", Times, serif',
    georgia: 'Georgia, "Times New Roman", Times, serif',
    arial: 'Arial, Helvetica, sans-serif',
}

export type WriteFormatSettings = {
    fontFamily: WriteFontFamily
    textSize: WriteTextSize
    textIndent: WriteTextIndent
    lineHeight: WriteLineHeight
    paragraphSpacing: WriteParagraphSpacing
    planningStyle: WriteAiOutputStyle
    reasoningStyle: WriteAiOutputStyle
    contentStyle: WriteAiOutputStyle
    jumpPosition: WriteJumpPosition
    rememberCursor: boolean
    typewriterMode: boolean
    smoothFollow: boolean
}

const DEFAULT_SETTINGS: WriteFormatSettings = {
    fontFamily: 'sans',
    textSize: 'md',
    textIndent: 'md',
    lineHeight: 'normal',
    paragraphSpacing: 'md',
    planningStyle: 'none',
    reasoningStyle: 'none',
    contentStyle: 'none',
    jumpPosition: 'start',
    rememberCursor: false,
    typewriterMode: false,
    smoothFollow: true,
}

type WriteFormatState = WriteFormatSettings & {
    setFontFamily: (fontFamily: WriteFontFamily) => void
    setTextSize: (textSize: WriteTextSize) => void
    setTextIndent: (textIndent: WriteTextIndent) => void
    setLineHeight: (lineHeight: WriteLineHeight) => void
    setParagraphSpacing: (paragraphSpacing: WriteParagraphSpacing) => void
    setPlanningStyle: (planningStyle: WriteAiOutputStyle) => void
    setReasoningStyle: (reasoningStyle: WriteAiOutputStyle) => void
    setContentStyle: (contentStyle: WriteAiOutputStyle) => void
    setJumpPosition: (jumpPosition: WriteJumpPosition) => void
    setRememberCursor: (rememberCursor: boolean) => void
    setTypewriterMode: (typewriterMode: boolean) => void
    setSmoothFollow: (smoothFollow: boolean) => void
    reset: () => void
}

export const useWriteFormatStore = create<WriteFormatState>()(
    persist(
        (set) => ({
            ...DEFAULT_SETTINGS,
            setFontFamily: (fontFamily) => set({ fontFamily }),
            setTextSize: (textSize) => set({ textSize }),
            setTextIndent: (textIndent) => set({ textIndent }),
            setLineHeight: (lineHeight) => set({ lineHeight }),
            setParagraphSpacing: (paragraphSpacing) => set({ paragraphSpacing }),
            setPlanningStyle: (planningStyle) => set({ planningStyle }),
            setReasoningStyle: (reasoningStyle) => set({ reasoningStyle }),
            setContentStyle: (contentStyle) => set({ contentStyle }),
            setJumpPosition: (jumpPosition) => set({ jumpPosition }),
            setRememberCursor: (rememberCursor) => set({ rememberCursor }),
            setTypewriterMode: (typewriterMode) => set({ typewriterMode }),
            setSmoothFollow: (smoothFollow) => set({ smoothFollow }),
            reset: () => set(DEFAULT_SETTINGS),
        }),
        {
            name: 'onw-write-format',
            partialize: (state) => ({
                fontFamily: state.fontFamily,
                textSize: state.textSize,
                textIndent: state.textIndent,
                lineHeight: state.lineHeight,
                paragraphSpacing: state.paragraphSpacing,
                planningStyle: state.planningStyle,
                reasoningStyle: state.reasoningStyle,
                contentStyle: state.contentStyle,
                jumpPosition: state.jumpPosition,
                rememberCursor: state.rememberCursor,
                typewriterMode: state.typewriterMode,
                smoothFollow: state.smoothFollow,
            }),
        }
    )
)
