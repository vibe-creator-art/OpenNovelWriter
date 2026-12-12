'use client'

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent as ReactPointerEvent,
    type Ref,
} from 'react'
import {
    ArrowUp,
    CircleAlert,
    CircleCheck,
    Loader2,
    MessageCircleReply,
} from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { AgentPetSprite, type PetFootprint } from '@/components/editor/agent-pet-sprite'
import { formatDuration } from '@/components/editor/agent-status-line'
import { useEditorAgentStore } from '@/components/editor/editor-agent-store'
import { ManuscriptNotSavedError, requestManuscriptFlush } from '@/lib/manuscript-flush-events'
import { Input } from '@/components/ui/input'
import { agentSessionApi, petApi, type AgentSession } from '@/lib/api'
import { getAgentSessionPreviewText, getAgentSessionPreviewTitle } from '@/lib/agent-message-preview'
import { getAgentSessionTimerStart } from '@/lib/agent-turn-timing'
import { PETS_CHANGED_EVENT } from '@/lib/pet-events'
import {
    PET_ANIMATIONS,
    PET_CELL_HEIGHT,
    PET_CELL_WIDTH,
    PET_LOOK_DIRECTION_COUNT,
    type PetAnimationName,
    type PetLookDirection,
    type PetSummary,
} from '@/lib/pets'
import { cn } from '@/lib/utils'

/** `summary` shows the most urgent session in a bubble, `expanded` lists them all, `compact` shows a count. */
type TrayMode = 'expanded' | 'summary' | 'compact'
type ActivityStatus = 'needs-input' | 'blocked' | 'ready' | 'running'
type PetActivity = { session: AgentSession; status: ActivityStatus }
type PetPosition = { x: number; bottom: number }
type PetDragState = {
    pointerId: number
    startClientX: number
    startClientY: number
    startPosition: PetPosition
    currentPosition: PetPosition
    lastClientX: number
    /** False until the pointer has left the spot it went down on: a press that never moves is a click. */
    moved: boolean
}
type PetTranslator = ReturnType<typeof useTranslations<'editor.agent.pet'>>
/** Inline styles with the custom properties the pet's rules in globals.css read. */
type PetStyle = CSSProperties & { '--pet-tail'?: string; '--pet-row'?: number }

const EMPTY_SESSIONS: AgentSession[] = []
const EMPTY_IDS: ReadonlySet<string> = new Set()
/** The pet waves twice when it appears: on load, after switching pets, and after the Agent installs one. */
const GREETING_MS = PET_ANIMATIONS.waving.durations.reduce((total, duration) => total + duration, 0) * 2
const PET_POSITION_STORAGE_KEY = 'onw.agentPet.position'
const VIEWPORT_MARGIN = 8
const PET_WIDTH = 154
const PET_HEIGHT = PET_WIDTH * PET_CELL_HEIGHT / PET_CELL_WIDTH
/** Where the pet sits until it is first dragged: the bottom-right corner, this far from both edges. */
const DEFAULT_PET_INSET = 20
const DRAG_THRESHOLD = 4
const BUBBLE_WIDTH = 300
const PANEL_WIDTH = 320
const TRAY_MAX_HEIGHT = 320
/** Between the pet and its bubble: room for the bubble's tail. */
const TRAY_GAP = 10
/** The panel's heading and padding, around its rows. */
const PANEL_CHROME = 44
/** The tail keeps this far from the bubble's corners. */
const TAIL_INSET = 26
/** Matches `agent-pet-out` in globals.css. */
const TRAY_CLOSE_MS = 150
/** Where the shadow lies until the sprite has been measured: under the middle of the cell's lower edge. */
const DEFAULT_FOOTPRINT: PetFootprint = { x: 0.5, y: 0.95, width: 0.42 }
/**
 * An idle version 2 pet looks toward the mouse. Within this distance of its centre it keeps its idle
 * animation (Codex's neutral dead zone); this long after the mouse stops, it goes back to idle.
 */
const LOOK_DEAD_ZONE = 96
const LOOK_HOLD_MS = 3000
const STATUS_PRIORITY: Record<ActivityStatus, number> = {
    'needs-input': 0,
    ready: 1,
    running: 2,
    blocked: 3,
}

type AgentPetProps = {
    novelId: string
    petId: string
    onOpenSession: (sessionId: string) => void
}

export function AgentPet({ novelId, petId, onOpenSession }: AgentPetProps) {
    const t = useTranslations('editor.agent.pet')
    const tAgent = useTranslations('editor.agent')
    const sessionState = useEditorAgentStore((state) => state.sessionsByNovel[novelId])
    const userInputRequests = useEditorAgentStore((state) => state.userInputRequestsBySession)
    const loadSessions = useEditorAgentStore((state) => state.loadSessions)
    const selectSession = useEditorAgentStore((state) => state.selectSession)
    const stopSession = useEditorAgentStore((state) => state.stop)
    const sendMessage = useEditorAgentStore((state) => state.sendMessage)
    const [pets, setPets] = useState<PetSummary[]>([])
    const [trayMode, setTrayMode] = useState<TrayMode>('summary')
    const [trayLeaving, setTrayLeaving] = useState(false)
    const [followUpSessionId, setFollowUpSessionId] = useState<string | null>(null)
    const [followUp, setFollowUp] = useState('')
    const [sending, setSending] = useState(false)
    /** Why the last follow-up did not go out. What was typed stays in the box. */
    const [followUpError, setFollowUpError] = useState<string | null>(null)
    const [position, setPosition] = useState<PetPosition | null>(null)
    const [dragAnimation, setDragAnimation] = useState<PetAnimationName | null>(null)
    const [lifted, setLifted] = useState(false)
    const [hovering, setHovering] = useState(false)
    const [greeting, setGreeting] = useState(false)
    const [look, setLook] = useState<PetLookDirection | null>(null)
    const [footprint, setFootprint] = useState<PetFootprint>(DEFAULT_FOOTPRINT)
    const [trayContentHeight, setTrayContentHeight] = useState(0)
    /** Sessions seen at work here. One that then ends well is celebrated, once. */
    const [watchedIds, setWatchedIds] = useState<ReadonlySet<string>>(EMPTY_IDS)
    const rootRef = useRef<HTMLDivElement>(null)
    const petRef = useRef<HTMLDivElement>(null)
    const dragRef = useRef<PetDragState | null>(null)
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
        void loadSessions(novelId)
    }, [loadSessions, novelId])

    useEffect(() => {
        let active = true
        let greetingTimer: ReturnType<typeof setTimeout> | null = null
        // The pet waves when it appears and when its own spritesheet changes, not for other pets.
        let greetedSprite: string | null = null
        const load = () => {
            void petApi.list()
                .then((result) => {
                    if (!active) return
                    setPets(result.pets)
                    const current = result.pets.find((item) => item.id === petId)
                    if (!current || current.spriteUrl === greetedSprite) return
                    greetedSprite = current.spriteUrl
                    setGreeting(true)
                    if (greetingTimer) clearTimeout(greetingTimer)
                    greetingTimer = setTimeout(() => setGreeting(false), GREETING_MS)
                })
                .catch((error) => console.error('Failed to load Agent pet:', error))
        }
        load()
        window.addEventListener(PETS_CHANGED_EVENT, load)
        return () => {
            active = false
            if (greetingTimer) clearTimeout(greetingTimer)
            window.removeEventListener(PETS_CHANGED_EVENT, load)
        }
    }, [petId])

    const pet = pets.find((item) => item.id === petId) ?? null
    const canLook = pet?.spriteVersionNumber === 2
    const sessions = sessionState?.sessions ?? EMPTY_SESSIONS
    const activities = useMemo(() => sessions
        .map((session): PetActivity | null => {
            if (userInputRequests[session.id]?.length) return { session, status: 'needs-input' }
            if (session.status === 'error') {
                return session.unreadCompletionAt ? { session, status: 'blocked' } : null
            }
            if (session.unreadCompletionAt) return { session, status: 'ready' }
            if (session.status === 'running') return { session, status: 'running' }
            return null
        })
        .filter((activity): activity is PetActivity => activity !== null)
        .sort((left, right) =>
            STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status]
            || new Date(right.session.updatedAt).getTime() - new Date(left.session.updatedAt).getTime()
        ), [userInputRequests, sessions])

    const workingIds = activities
        .filter((activity) => activity.status === 'running' || activity.status === 'needs-input')
        .map((activity) => activity.session.id)
    if (workingIds.some((sessionId) => !watchedIds.has(sessionId))) {
        setWatchedIds(new Set([...watchedIds, ...workingIds]))
    }

    useEffect(() => {
        if (!pet) return
        const frame = window.requestAnimationFrame(() => {
            const root = rootRef.current
            if (!root) return
            setPosition(clampPetPosition(readStoredPetPosition() ?? defaultPetPosition(), root))
        })
        return () => window.cancelAnimationFrame(frame)
    }, [pet])

    useEffect(() => {
        if (!canLook) return
        let timer: ReturnType<typeof setTimeout> | null = null
        const follow = (event: PointerEvent) => {
            // Only a mouse points somewhere between taps.
            if (event.pointerType !== 'mouse') return
            const rect = petRef.current?.getBoundingClientRect()
            if (!rect) return
            setLook(lookDirectionToward(rect, event.clientX, event.clientY))
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => setLook(null), LOOK_HOLD_MS)
        }
        window.addEventListener('pointermove', follow, { passive: true })
        return () => {
            window.removeEventListener('pointermove', follow)
            if (timer) clearTimeout(timer)
        }
    }, [canLook])

    useEffect(() => {
        if (!pet) return
        const root = rootRef.current
        if (!root) return
        const keepInViewport = () => {
            setPosition((current) => current ? clampPetPosition(current, root) : current)
        }
        window.addEventListener('resize', keepInViewport)
        return () => window.removeEventListener('resize', keepInViewport)
    }, [pet])

    useEffect(() => () => {
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }, [])

    // The height the bubble, or the panel's rows, would take without a limit: it decides which side
    // of the pet they go.
    const measureTrayContent = useCallback((node: HTMLDivElement | null) => {
        if (!node) return
        const measure = () => setTrayContentHeight(node.getBoundingClientRect().height)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        return () => observer.disconnect()
    }, [])

    if (!pet) return null

    const primaryActivity = activities[0] ?? null
    const animation = dragAnimation
        ?? (hovering ? 'jumping' : greeting ? 'waving' : activityAnimation(primaryActivity?.status))
    // Anything the pet is doing for the author comes first; only an idle pet looks around.
    const lookDirection = canLook && animation === 'idle' ? look : null
    // A list of one is the summary: the list only matters while there is more than one session.
    const mode: TrayMode = trayMode === 'expanded' && activities.length < 2 ? 'summary' : trayMode
    // Only the pet is kept inside the window, so it can reach every edge. The tray floats beside it:
    // centred on the pet where there is room, sliding back inside the window near a side edge with
    // its tail still on the pet, and going below the pet when it does not fit above.
    const placement = position ?? defaultPetPosition()
    const trayWidth = Math.min(mode === 'expanded' ? PANEL_WIDTH : BUBBLE_WIDTH, window.innerWidth - 32)
    const maximumTrayLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - VIEWPORT_MARGIN - trayWidth)
    const trayLeft = Math.min(Math.max(placement.x + (PET_WIDTH - trayWidth) / 2, VIEWPORT_MARGIN), maximumTrayLeft)
    const tail = Math.min(Math.max(placement.x + PET_WIDTH / 2 - trayLeft, TAIL_INSET), trayWidth - TAIL_INSET)
    const spaceAbove = window.innerHeight - placement.bottom - PET_HEIGHT - VIEWPORT_MARGIN - TRAY_GAP
    const spaceBelow = placement.bottom - VIEWPORT_MARGIN - TRAY_GAP
    const trayHeight = Math.min(trayContentHeight + (mode === 'expanded' ? PANEL_CHROME : 0), TRAY_MAX_HEIGHT)
    const trayBelow = trayHeight > spaceAbove && spaceBelow > spaceAbove
    const trayHeightLimit = Math.min(TRAY_MAX_HEIGHT, Math.max(trayBelow ? spaceBelow : spaceAbove, 0))

    const trayStyle: PetStyle = {
        width: trayWidth,
        left: trayLeft - placement.x,
        '--pet-tail': `${tail}px`,
        ...(trayBelow ? { top: '100%', marginTop: TRAY_GAP } : { bottom: '100%', marginBottom: TRAY_GAP }),
    }

    const openSession = (sessionId: string) => {
        selectSession(novelId, sessionId)
        onOpenSession(sessionId)
    }

    const submitFollowUp = async (activity: PetActivity) => {
        const content = followUp.trim()
        if (!content || sending) return
        setSending(true)
        setFollowUpError(null)
        try {
            if (activity.session.status === 'running') {
                await requestManuscriptFlush()
                await agentSessionApi.steerMessage(activity.session.id, content)
            } else {
                await sendMessage(novelId, activity.session.id, content)
            }
            setFollowUp('')
            setFollowUpSessionId(null)
        } catch (error) {
            console.error('Failed to send Agent pet follow-up:', error)
            // The manuscript could not be saved first, so nothing went out.
            if (error instanceof ManuscriptNotSavedError) setFollowUpError(tAgent('manuscriptNotSaved'))
        } finally {
            setSending(false)
        }
    }

    const toggleFollowUp = (sessionId: string) => {
        setFollowUpSessionId((current) => current === sessionId ? null : sessionId)
        setFollowUp('')
        setFollowUpError(null)
    }

    /** A click on the pet puts its sessions away, leaving a count, or brings them back. */
    const toggleTray = () => {
        if (activities.length === 0 || trayLeaving) return
        if (mode === 'compact') {
            setTrayMode('summary')
            return
        }
        setTrayLeaving(true)
        closeTimerRef.current = setTimeout(() => {
            setTrayLeaving(false)
            setTrayMode('compact')
        }, TRAY_CLOSE_MS)
    }

    const startDragging = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        const root = rootRef.current
        if (!root) return
        const startPosition = clampPetPosition(placement, root)
        dragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startPosition,
            currentPosition: startPosition,
            lastClientX: event.clientX,
            moved: false,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.preventDefault()
    }

    const continueDragging = (event: ReactPointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        const root = rootRef.current
        if (!drag || drag.pointerId !== event.pointerId || !root) return
        const deltaX = event.clientX - drag.startClientX
        const deltaY = event.clientY - drag.startClientY
        if (!drag.moved) {
            if (Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) return
            drag.moved = true
            setLifted(true)
        }
        const nextPosition = clampPetPosition({
            x: drag.startPosition.x + deltaX,
            bottom: drag.startPosition.bottom - deltaY,
        }, root)
        const horizontalMovement = event.clientX - drag.lastClientX
        if (Math.abs(horizontalMovement) >= 1) {
            setDragAnimation(horizontalMovement > 0 ? 'running-right' : 'running-left')
        }
        drag.currentPosition = nextPosition
        drag.lastClientX = event.clientX
        setPosition(nextPosition)
    }

    const stopDragging = (event: ReactPointerEvent<HTMLDivElement>, released: boolean) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        if (drag.moved) savePetPosition(drag.currentPosition)
        else if (released) toggleTray()
        setDragAnimation(null)
        setLifted(false)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
    }

    const cardProps = (activity: PetActivity) => ({
        activity,
        celebrate: activity.status === 'ready' && watchedIds.has(activity.session.id),
        followUpOpen: followUpSessionId === activity.session.id,
        followUp,
        followUpError,
        sending,
        t,
        onFollowUp: () => toggleFollowUp(activity.session.id),
        onFollowUpChange: setFollowUp,
        onSubmit: () => void submitFollowUp(activity),
        onStop: () => void stopSession(novelId, activity.session.id),
        onCelebrated: () => setWatchedIds((current) => {
            const next = new Set(current)
            next.delete(activity.session.id)
            return next
        }),
    })

    return (
        <div
            ref={rootRef}
            className="agent-pet-root pointer-events-none fixed z-40"
            style={{ left: placement.x, bottom: placement.bottom, width: PET_WIDTH }}
        >
            {mode !== 'compact' && primaryActivity && (
                <div
                    key={mode}
                    className="agent-pet-tray"
                    data-side={trayBelow ? 'below' : 'above'}
                    data-leaving={trayLeaving ? 'true' : undefined}
                    style={trayStyle}
                >
                    {mode === 'summary' ? (
                        <>
                            {activities.length > 2 && <span aria-hidden="true" className="agent-pet-sheet" data-depth="2" />}
                            {activities.length > 1 && <span aria-hidden="true" className="agent-pet-sheet" data-depth="1" />}
                            <ActivityBubble
                                {...cardProps(primaryActivity)}
                                contentRef={measureTrayContent}
                                more={activities.length - 1}
                                onOpen={() => openSession(primaryActivity.session.id)}
                                onClick={() => {
                                    if (activities.length > 1) setTrayMode('expanded')
                                    else openSession(primaryActivity.session.id)
                                }}
                            />
                        </>
                    ) : (
                        <div className="agent-pet-bubble pointer-events-auto p-1.5">
                            <div className="flex h-8 items-center pl-2 pr-1 text-xs font-semibold text-muted-foreground">
                                <span>{t('sessions', { count: activities.length })}</span>
                                <button
                                    type="button"
                                    className="ml-auto rounded-md px-1.5 py-1 font-medium transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                    onClick={() => setTrayMode('summary')}
                                >
                                    {t('collapseList')}
                                </button>
                            </div>
                            {/* The rows scroll inside the panel, so the panel's own shadow is never cut off. */}
                            <div
                                className="agent-pet-rows overflow-y-auto overscroll-contain"
                                style={{ maxHeight: Math.max(trayHeightLimit - PANEL_CHROME, 96) }}
                            >
                                <div ref={measureTrayContent}>
                                    {activities.map((activity, index) => (
                                        <ActivityRow
                                            key={activity.session.id}
                                            {...cardProps(activity)}
                                            index={index}
                                            onOpen={() => openSession(activity.session.id)}
                                        />
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            <div
                ref={petRef}
                role="button"
                tabIndex={0}
                aria-label={pet.displayName}
                aria-expanded={activities.length > 0 ? mode !== 'compact' : undefined}
                className="agent-pet pointer-events-auto relative cursor-grab touch-none select-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                data-lifted={lifted ? 'true' : undefined}
                data-hop={animation === 'jumping' ? 'true' : undefined}
                title={t('hint')}
                onPointerDown={startDragging}
                onPointerEnter={(event) => setHovering(event.pointerType === 'mouse')}
                onPointerLeave={() => setHovering(false)}
                onPointerMove={continueDragging}
                onPointerUp={(event) => stopDragging(event, true)}
                onPointerCancel={(event) => stopDragging(event, false)}
                onLostPointerCapture={(event) => stopDragging(event, false)}
                onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
                    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                    event.preventDefault()
                    toggleTray()
                }}
            >
                <span
                    aria-hidden="true"
                    className="agent-pet-shadow"
                    style={{
                        left: `${footprint.x * 100}%`,
                        top: `${footprint.y * 100 - 1.5}%`,
                        width: `${Math.min(Math.max(footprint.width * 1.15, 0.42), 0.6) * 100}%`,
                    }}
                />
                <div className="agent-pet-body">
                    <AgentPetSprite
                        sprite={pet}
                        animation={animation}
                        look={lookDirection}
                        width={PET_WIDTH}
                        onFootprint={setFootprint}
                    />
                </div>
                {mode === 'compact' && primaryActivity && (
                    <span aria-hidden="true" className="agent-pet-count" data-status={primaryActivity.status}>
                        {activities.length}
                    </span>
                )}
            </div>
        </div>
    )
}

type ActivityCardProps = {
    activity: PetActivity
    /** The run ended well while the author watched: its mark pops in. */
    celebrate: boolean
    followUpOpen: boolean
    followUp: string
    followUpError: string | null
    sending: boolean
    t: PetTranslator
    onOpen: () => void
    onFollowUp: () => void
    onFollowUpChange: (value: string) => void
    onSubmit: () => void
    onStop: () => void
    onCelebrated: () => void
}

/** The most urgent session, as something the pet says: its status, what it is about, and its latest words. */
function ActivityBubble({
    activity,
    celebrate,
    followUpOpen,
    followUp,
    followUpError,
    sending,
    t,
    contentRef,
    more,
    onOpen,
    onClick,
    onFollowUp,
    onFollowUpChange,
    onSubmit,
    onStop,
    onCelebrated,
}: ActivityCardProps & {
    contentRef: Ref<HTMLDivElement>
    /** How many other sessions wait behind this one. */
    more: number
    onClick: () => void
}) {
    return (
        <div
            ref={contentRef}
            role="button"
            tabIndex={0}
            className="agent-pet-bubble agent-pet-card agent-pet-hover pointer-events-auto cursor-pointer px-3.5 pb-3 pt-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-status={activity.status}
            onClick={onClick}
            onKeyDown={(event) => activateOnKey(event, onClick)}
        >
            {celebrate && (
                <span aria-hidden="true" className="agent-pet-sparks" onAnimationEnd={onCelebrated}>
                    <i /><i /><i /><i /><i /><i />
                </span>
            )}
            <div className="flex h-[22px] items-center gap-1.5 text-xs">
                <StatusMark status={activity.status} pop={celebrate} />
                <span className="agent-pet-status font-semibold" data-status={activity.status}>
                    {t(`label.${activity.status}`)}
                </span>
                <ActivityTime activity={activity} t={t} separated />
                {more > 0 && (
                    <span className="agent-pet-fade ml-auto rounded-full bg-foreground/[0.07] px-1.5 py-px text-[11px] font-semibold tabular-nums text-muted-foreground">
                        +{more}
                    </span>
                )}
            </div>
            <ActivityTools activity={activity} t={t} className="right-2 top-[7px]" onFollowUp={onFollowUp} onStop={onStop} />
            <div className="mt-0.5 truncate text-sm font-semibold leading-5">
                {getAgentSessionPreviewTitle(activity.session, t('untitled'))}
            </div>
            <div className="mt-px line-clamp-2 text-[13px] leading-[19px] text-muted-foreground">
                {getAgentSessionPreviewText(activity.session, t(`status.${activity.status}`))}
            </div>
            {activity.status === 'needs-input' && (
                <button
                    type="button"
                    className="mt-2 inline-flex h-7 items-center rounded-lg bg-ss-episodes px-2.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    onClick={(event) => {
                        event.stopPropagation()
                        onOpen()
                    }}
                >
                    {t('answer')}
                </button>
            )}
            {followUpOpen && (
                <FollowUpField
                    className="mt-2.5"
                    value={followUp}
                    error={followUpError}
                    sending={sending}
                    t={t}
                    onChange={onFollowUpChange}
                    onSubmit={onSubmit}
                    onCancel={onFollowUp}
                />
            )}
        </div>
    )
}

/** One session in the open list. */
function ActivityRow({
    activity,
    celebrate,
    followUpOpen,
    followUp,
    followUpError,
    sending,
    t,
    index,
    onOpen,
    onFollowUp,
    onFollowUpChange,
    onSubmit,
    onStop,
    onCelebrated,
}: ActivityCardProps & { index: number }) {
    const timerStart = activity.status === 'running' ? getAgentSessionTimerStart(activity.session) : null
    // Rows come in one after another, by their place in the list.
    const rowStyle: PetStyle = { '--pet-row': index }
    return (
        <div
            role="button"
            tabIndex={0}
            className="agent-pet-row agent-pet-hover relative cursor-pointer rounded-xl px-2 py-[7px] outline-none"
            data-status={activity.status}
            style={rowStyle}
            onClick={onOpen}
            onKeyDown={(event) => activateOnKey(event, onOpen)}
        >
            <div className="flex items-center gap-2">
                <StatusMark status={activity.status} pop={celebrate} onPopped={onCelebrated} />
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-5">
                    {getAgentSessionPreviewTitle(activity.session, t('untitled'))}
                </span>
                <span className="agent-pet-status agent-pet-fade shrink-0 text-xs font-semibold tabular-nums" data-status={timerStart === null ? undefined : activity.status}>
                    {timerStart === null ? t(`label.${activity.status}`) : <LiveDuration startedAt={timerStart} />}
                </span>
            </div>
            <ActivityTools activity={activity} t={t} className="right-1 top-[5px]" onFollowUp={onFollowUp} onStop={onStop} />
            <div className="ml-[22px] truncate text-[12.5px] leading-[18px] text-muted-foreground">
                {getAgentSessionPreviewText(activity.session, t(`status.${activity.status}`))}
            </div>
            {followUpOpen && (
                <FollowUpField
                    className="ml-[22px] mt-2"
                    value={followUp}
                    error={followUpError}
                    sending={sending}
                    t={t}
                    onChange={onFollowUpChange}
                    onSubmit={onSubmit}
                    onCancel={onFollowUp}
                />
            )}
        </div>
    )
}

function StatusMark({ status, pop, onPopped }: { status: ActivityStatus; pop: boolean; onPopped?: () => void }) {
    const Icon = status === 'ready' ? CircleCheck : status === 'blocked' ? CircleAlert : null
    return (
        <span
            aria-hidden="true"
            className="agent-pet-mark"
            data-status={status}
            data-kind={Icon ? 'icon' : 'dot'}
            data-pop={pop ? 'true' : undefined}
            onAnimationEnd={onPopped}
        >
            {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={2.4} fill="currentColor" fillOpacity={0.14} />}
        </span>
    )
}

/** How long the run has taken so far, or how long ago it ended. A question has no time of its own. */
function ActivityTime({ activity, t, separated = false }: { activity: PetActivity; t: PetTranslator; separated?: boolean }) {
    const timerStart = activity.status === 'running' ? getAgentSessionTimerStart(activity.session) : null
    const endedAt = activity.status === 'ready' || activity.status === 'blocked'
        ? Date.parse(activity.session.unreadCompletionAt ?? '')
        : NaN
    if (timerStart === null && !Number.isFinite(endedAt)) return null
    return (
        <span className="tabular-nums text-muted-foreground">
            {separated && <span aria-hidden="true" className="mr-1.5 opacity-60">·</span>}
            {timerStart !== null ? <LiveDuration startedAt={timerStart} /> : <TimeAgo at={endedAt} t={t} />}
        </span>
    )
}

function LiveDuration({ startedAt }: { startedAt: number }) {
    const now = useNow(1000)
    return <>{formatDuration(now - startedAt)}</>
}

function TimeAgo({ at, t }: { at: number; t: PetTranslator }) {
    const format = useFormatter()
    const now = useNow(30_000)
    return <>{now - at < 60_000 ? t('justNow') : format.relativeTime(at, now)}</>
}

function useNow(intervalMs: number) {
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
        return () => window.clearInterval(timer)
    }, [intervalMs])
    return now
}

function ActivityTools({ activity, t, className, onFollowUp, onStop }: {
    activity: PetActivity
    t: PetTranslator
    className: string
    onFollowUp: () => void
    onStop: () => void
}) {
    return (
        <div className={cn('agent-pet-tools', className)} onClick={(event) => event.stopPropagation()}>
            <button type="button" className="agent-pet-tool" onClick={onFollowUp} title={t('followUp')} aria-label={t('followUp')}>
                <MessageCircleReply className="h-3.5 w-3.5" />
            </button>
            {activity.session.status === 'running' && (
                <button type="button" className="agent-pet-tool" data-danger="true" onClick={onStop} title={t('stop')} aria-label={t('stop')}>
                    <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-current" />
                </button>
            )}
        </div>
    )
}

function FollowUpField({ className, value, error, sending, t, onChange, onSubmit, onCancel }: {
    className: string
    value: string
    /** Why the last try did not go out, shown under the box. */
    error: string | null
    sending: boolean
    t: PetTranslator
    onChange: (value: string) => void
    onSubmit: () => void
    onCancel: () => void
}) {
    return (
        <div
            className={className}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <div className="flex items-center gap-1.5">
                <Input
                    autoFocus
                    className="h-8 rounded-lg text-[13px]"
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    placeholder={t('followUpPlaceholder')}
                    disabled={sending}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') onCancel()
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                            event.preventDefault()
                            onSubmit()
                        }
                    }}
                />
                <button
                    type="button"
                    className="agent-send"
                    disabled={!value.trim() || sending}
                    aria-busy={sending}
                    onClick={onSubmit}
                    title={t('send')}
                    aria-label={t('send')}
                >
                    {sending ? <Loader2 className="animate-spin" /> : <ArrowUp strokeWidth={2.4} />}
                </button>
            </div>
            {error && <p role="alert" className="mt-1.5 text-xs leading-[17px] text-destructive">{error}</p>}
        </div>
    )
}

/** Enter or Space on the card itself, not on a button or field inside it. */
function activateOnKey(event: ReactKeyboardEvent<HTMLDivElement>, action: () => void) {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    action()
}

/** Dragging runs left or right and hovering jumps; otherwise the pet shows its most urgent session. */
function activityAnimation(status: ActivityStatus | undefined): PetAnimationName {
    if (status === 'needs-input') return 'waiting'
    if (status === 'blocked') return 'failed'
    if (status === 'ready') return 'review'
    if (status === 'running') return 'running'
    return 'idle'
}

/** The look direction toward a point, or null inside the dead zone around the pet's centre. */
function lookDirectionToward(rect: DOMRect, x: number, y: number): PetLookDirection | null {
    const dx = x - (rect.left + rect.width / 2)
    const dy = y - (rect.top + rect.height / 2)
    if (Math.hypot(dx, dy) < LOOK_DEAD_ZONE) return null
    // Degrees clockwise from straight up, which is how the atlas orders its look directions.
    const degrees = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360
    return Math.round(degrees / (360 / PET_LOOK_DIRECTION_COUNT)) % PET_LOOK_DIRECTION_COUNT
}

function defaultPetPosition(): PetPosition {
    return { x: window.innerWidth - DEFAULT_PET_INSET - PET_WIDTH, bottom: DEFAULT_PET_INSET }
}

/** The root is the pet alone. Its bubble floats outside it and does not limit where the pet can go. */
function clampPetPosition(position: PetPosition, root: HTMLDivElement): PetPosition {
    const rect = root.getBoundingClientRect()
    const maximumX = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN)
    const maximumBottom = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN)
    return {
        x: Math.min(Math.max(position.x, VIEWPORT_MARGIN), maximumX),
        bottom: Math.min(Math.max(position.bottom, VIEWPORT_MARGIN), maximumBottom),
    }
}

function readStoredPetPosition(): PetPosition | null {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(PET_POSITION_STORAGE_KEY) ?? 'null')
        if (!value || typeof value !== 'object') return null
        const position = value as Partial<PetPosition>
        if (!Number.isFinite(position.x) || !Number.isFinite(position.bottom)) return null
        return { x: position.x as number, bottom: position.bottom as number }
    } catch {
        return null
    }
}

function savePetPosition(position: PetPosition) {
    try {
        localStorage.setItem(PET_POSITION_STORAGE_KEY, JSON.stringify(position))
    } catch {
        // The pet remains draggable when browser storage is unavailable.
    }
}
