'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
    Bot,
    FolderOpen,
    PanelRightClose,
    Waypoints,
} from 'lucide-react'
import { useRef } from 'react'
import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { RightPanelAgent } from '@/components/editor/right-panel-agent'
import { RightPanelMaterials } from '@/components/editor/right-panel-materials'
import { RightPanelStoryState } from '@/components/editor/right-panel-story-state'
import { type WriteNavTarget } from '@/components/editor/plan-view'

interface RightPanelProps {
    novelId?: string
    width: number
    expanded: boolean
    canExpand: boolean
    onClose: () => void
    onWidthChange: (width: number) => void
    onExpandedChange: (expanded: boolean) => void
    onNavigateToWrite?: (target: WriteNavTarget) => void
}

export function RightPanel({
    novelId,
    width,
    expanded,
    canExpand,
    onClose,
    onWidthChange,
    onExpandedChange,
    onNavigateToWrite,
}: RightPanelProps) {
    const t = useTranslations('editor')
    const isResizingRight = useRef(false)
    const activeTab = useInfoPanelStore((s) => s.activeTab)
    const setActiveTab = useInfoPanelStore((s) => s.setActiveTab)
    const isCompact = width < 260

    const handleStartResize = (e: React.MouseEvent) => {
        e.preventDefault()
        isResizingRight.current = true
        let anchorX = e.clientX
        let anchorWidth = width
        let dragExpanded = expanded
        let leftmostX = e.clientX

        const handleMouseMove = (moveEvent: MouseEvent) => {
            if (!isResizingRight.current) return
            const x = moveEvent.clientX
            if (dragExpanded) {
                leftmostX = Math.min(leftmostX, x)
                if (x - leftmostX < 32) return
                dragExpanded = false
                anchorX = x
                anchorWidth = 520
                onExpandedChange(false)
                onWidthChange(520)
                return
            }

            const nextWidth = anchorWidth + anchorX - x
            if (canExpand && nextWidth >= 520 + 32) {
                dragExpanded = true
                leftmostX = x
                onWidthChange(520)
                onExpandedChange(true)
                return
            }
            onWidthChange(Math.max(180, Math.min(520, nextWidth)))
        }

        const handleMouseUp = () => {
            isResizingRight.current = false
            document.removeEventListener('mousemove', handleMouseMove)
            document.removeEventListener('mouseup', handleMouseUp)
        }

        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleMouseUp)
    }

    return (
        <>
            {/* Right resize handle */}
            <div
                className="w-1 hover:bg-primary/20 cursor-col-resize shrink-0 transition-colors max-md:hidden"
                onMouseDown={handleStartResize}
            />

            {/* Right sidebar */}
	            <aside
	                className="min-h-0 overflow-hidden bg-background/80 border-l flex flex-col shrink-0 max-md:!w-full"
	                style={{ width: expanded ? 520 + 256 : width }}
	            >
	                <div className="border-b">
	                    <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_2rem]">
	                        <Button
	                            variant="ghost"
	                            size="sm"
	                            className={cn(
	                                'w-full rounded-none text-xs gap-1 px-1 border-b-2',
	                                activeTab === 'agent' ? 'border-primary' : 'border-transparent'
	                            )}
	                            onClick={() => setActiveTab('agent')}
	                            title={t('infoPanel.tabs.agent')}
	                        >
	                            <Bot className="h-4 w-4" />
	                            {!isCompact && <span className="truncate">{t('infoPanel.tabs.agent')}</span>}
	                        </Button>

	                        <Button
	                            variant="ghost"
	                            size="sm"
	                            className={cn(
	                                'w-full rounded-none text-xs gap-1 px-1 border-b-2',
	                                activeTab === 'materials' ? 'border-primary' : 'border-transparent'
	                            )}
	                            onClick={() => setActiveTab('materials')}
	                            title={t('infoPanel.tabs.materials')}
	                        >
	                            <FolderOpen className="h-4 w-4" />
	                            {!isCompact && <span className="truncate">{t('infoPanel.tabs.materials')}</span>}
	                        </Button>

	                        <Button
	                            variant="ghost"
	                            size="sm"
	                            className={cn(
	                                'h-8 w-full rounded-none text-xs gap-1 px-1 border-b-2',
	                                activeTab === 'storyState' ? 'border-primary' : 'border-transparent'
	                            )}
	                            onClick={() => setActiveTab('storyState')}
	                            title={t('infoPanel.tabs.storyState')}
	                        >
	                            <Waypoints className="h-4 w-4" />
	                            {!isCompact && <span className="truncate">{t('infoPanel.tabs.storyState')}</span>}
	                        </Button>

	                        <Button
	                            variant="ghost"
	                            size="icon-sm"
	                            className="w-full rounded-none"
	                            onClick={onClose}
	                            title={t('infoPanel.hide')}
	                            aria-label={t('infoPanel.hide')}
	                        >
	                            <PanelRightClose className="h-4 w-4" />
	                        </Button>
	                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-hidden">
                    {activeTab === 'agent' ? (
                        <RightPanelAgent novelId={novelId} onNavigateToWrite={onNavigateToWrite} />
                    ) : activeTab === 'materials' ? (
                        <RightPanelMaterials novelId={novelId} />
                    ) : (
                        <RightPanelStoryState
                            novelId={novelId}
                            onNavigateToChapter={onNavigateToWrite ? (chapterId) => onNavigateToWrite({ kind: 'chapter', chapterId }) : undefined}
                        />
                    )}
                </div>
            </aside>
        </>
    )
}
