'use client'

import Image from 'next/image'
import { useRef, useState } from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Label } from '@/components/ui/label'
import { uploadApi } from '@/lib/api'
import { cn } from '@/lib/utils'

/** The novel's cover. The picture is its own upload target: click it, or drop an image on it. */
export function NovelCoverField({ value, onChange }: {
    /** The cover's URL; empty for none. */
    value: string
    onChange: (url: string) => void
}) {
    const t = useTranslations('novelSettings.cover')
    const inputRef = useRef<HTMLInputElement>(null)
    const [uploading, setUploading] = useState(false)
    const [dragging, setDragging] = useState(false)
    const [error, setError] = useState('')

    const upload = async (file: File | undefined) => {
        if (!file || uploading) return
        if (!file.type.startsWith('image/')) {
            setError(t('notImage'))
            return
        }
        setUploading(true)
        setError('')
        try {
            const result = await uploadApi.image(file)
            onChange(result.url)
        } catch (uploadError) {
            console.error('Failed to upload cover:', uploadError)
            setError(t('uploadFailed'))
        } finally {
            setUploading(false)
        }
    }

    const choose = () => inputRef.current?.click()

    return (
        <div className="space-y-1.5">
            <Label htmlFor="novel-cover">{t('title')}</Label>
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                    void upload(event.target.files?.[0])
                    // Choosing the same file again must count as a change.
                    event.target.value = ''
                }}
            />
            <button
                id="novel-cover"
                type="button"
                title={value ? t('replace') : t('upload')}
                onClick={choose}
                onDragOver={(event) => {
                    event.preventDefault()
                    setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                    event.preventDefault()
                    setDragging(false)
                    void upload(event.dataTransfer.files[0])
                }}
                className={cn(
                    // Children ignore the pointer, so dragging across them does not read as leaving the cover.
                    'relative block aspect-[2/3] w-28 overflow-hidden rounded-lg border bg-muted/30 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:w-full [&>*]:pointer-events-none',
                    !value && 'border-dashed hover:bg-muted/60',
                    dragging && 'border-primary bg-muted/60'
                )}
            >
                {value ? (
                    <Image src={value} alt="" fill sizes="144px" unoptimized className="object-cover" />
                ) : (
                    <span className="flex h-full flex-col items-center justify-center gap-2 px-2 text-center text-xs leading-4 text-muted-foreground">
                        <ImagePlus className="h-6 w-6" />
                        {t('dropHint')}
                    </span>
                )}
                {uploading && (
                    <span className="absolute inset-0 flex items-center justify-center bg-background/70">
                        <Loader2 className="h-5 w-5 animate-spin" />
                    </span>
                )}
            </button>
            {value && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <button type="button" className="hover:text-foreground" onClick={choose}>{t('replace')}</button>
                    <button type="button" className="hover:text-destructive" onClick={() => onChange('')}>{t('remove')}</button>
                </div>
            )}
            {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
    )
}
