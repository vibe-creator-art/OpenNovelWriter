'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Novel } from '@/lib/api'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MoreVertical, Edit, SquareTerminal, Trash2 } from 'lucide-react'
import { ExternalWorkspaceDialog } from '@/components/external-workspace-dialog'
import { NovelCover } from '@/components/novel-cover'
import { measureCover, useNovelBookStore, type CoverPlace } from '@/lib/novel-book'
import { cn } from '@/lib/utils'

const CATEGORY_KEYS = ['fantasy', 'urban', 'scifi', 'wuxia', 'romance', 'mystery', 'history', 'game'] as const

interface NovelCardProps {
    novel: Novel
    onEdit: (novel: Novel) => void
    onDelete: (novel: Novel) => void
    /** Called with the novel and where its cover sits on the shelf. */
    onOpen: (novel: Novel, cover: CoverPlace) => void
}

function NovelCardMenu({
    novel,
    onEdit,
    onDelete,
    overlay,
}: {
    novel: Novel
    onEdit: (novel: Novel) => void
    onDelete: (novel: Novel) => void
    overlay?: boolean
}) {
    const t = useTranslations('novelCard')
    const [workspaceOpen, setWorkspaceOpen] = useState(false)

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className={
                            overlay
                                ? 'h-10 w-10 bg-black/45 text-white hover:bg-black/60 hover:text-white'
                                : 'h-8 w-8 -mr-2'
                        }
                        onClick={(event) => event.stopPropagation()}
                    >
                        <MoreVertical className="h-4 w-4" />
                        <span className="sr-only">{t('menu')}</span>
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem className="min-h-11 md:min-h-0" onClick={() => onEdit(novel)}>
                        <Edit className="mr-2 h-4 w-4" />
                        {t('edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-11 md:min-h-0" onClick={() => setWorkspaceOpen(true)}>
                        <SquareTerminal className="mr-2 h-4 w-4" />
                        {t('externalWorkspace')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onClick={() => onDelete(novel)}
                        className="min-h-11 text-red-600 focus:text-red-600 md:min-h-0"
                    >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('delete')}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ExternalWorkspaceDialog novel={novel} open={workspaceOpen} onOpenChange={setWorkspaceOpen} />
        </>
    )
}

export function NovelCard({ novel, onEdit, onDelete, onOpen }: NovelCardProps) {
    const chapterCount = novel._count?.chapters ?? 0
    const tBookshelf = useTranslations('bookshelf')
    const tCategories = useTranslations('novel.categories')
    const cardRef = useRef<HTMLDivElement>(null)
    const coverRef = useRef<HTMLDivElement>(null)
    // While this novel's book opens or closes, its cover is the book in NovelBookLayer.
    const isBookOut = useNovelBookStore((state) => state.transition?.novel.novelId === novel.id)
    const awaitsLanding = useNovelBookStore(
        (state) =>
            state.transition?.kind === 'closing' &&
            state.transition.novel.novelId === novel.id &&
            state.transition.landing === null,
    )

    // The book closing out of the editor lands on this card: bring it into view and say where it is.
    useEffect(() => {
        if (!awaitsLanding || !cardRef.current || !coverRef.current) return
        cardRef.current.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        useNovelBookStore.getState().setLanding(novel.id, measureCover(coverRef.current))
    }, [awaitsLanding, novel.id])

    const handleClick = () => {
        if (coverRef.current) onOpen(novel, measureCover(coverRef.current))
    }

    return (
        <Card
            ref={cardRef}
            className="group overflow-hidden gap-0 py-0 transition-all hover:shadow-lg hover:-translate-y-1 md:gap-6 md:py-6"
        >
            <div className="relative">
                <div
                    ref={coverRef}
                    className={cn('relative cursor-pointer', isBookOut && 'invisible')}
                    onClick={handleClick}
                >
                    <NovelCover
                        category={novel.category}
                        coverImage={novel.coverImage}
                        coverCrop={novel.coverCrop}
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                </div>
                <div className="absolute top-1.5 right-1.5 z-10 md:hidden">
                    <NovelCardMenu novel={novel} onEdit={onEdit} onDelete={onDelete} overlay />
                </div>
            </div>
            <CardHeader className="px-2.5 py-2 md:px-6 md:pb-2">
                <div className="flex items-start justify-between gap-1">
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={handleClick}>
                        <h3 className="font-semibold text-sm leading-snug line-clamp-2 hover:text-primary transition-colors md:text-lg md:line-clamp-1">
                            {novel.title}
                        </h3>
                    </div>
                    <div className="hidden md:block">
                        <NovelCardMenu novel={novel} onEdit={onEdit} onDelete={onDelete} />
                    </div>
                </div>
            </CardHeader>
            <CardContent className="hidden pb-2 md:block">
                {novel.description ? (
                    <p className="text-sm text-muted-foreground line-clamp-2">
                        {novel.description}
                    </p>
                ) : null}
            </CardContent>
            <CardFooter className="px-2.5 pb-2.5 pt-0 md:px-6 md:pt-0">
                <div className="flex min-w-0 items-center gap-2 w-full">
                    {novel.category && (
                        <Badge variant="secondary" className="max-w-[60%] truncate text-[10px] md:text-xs">
                            {CATEGORY_KEYS.includes(novel.category as (typeof CATEGORY_KEYS)[number])
                                ? tCategories(novel.category)
                                : novel.category}
                        </Badge>
                    )}
                    <span className="text-[10px] text-muted-foreground ml-auto shrink-0 md:text-xs">
                        {tBookshelf('chapters', { count: chapterCount })}
                    </span>
                </div>
            </CardFooter>
        </Card>
    )
}
