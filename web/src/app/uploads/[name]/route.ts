import fs from 'fs/promises'
import { NextResponse } from 'next/server'

import { managedUploadContentType, resolveManagedUploadPath, UPLOADS_PUBLIC_PREFIX } from '@/lib/server/storage'

type RouteParams = { params: Promise<{ name: string }> }

/**
 * Uploads saved since the server started. `next start` serves only the files public/ held when it
 * started and answers 404 for the rest until a restart; the files it knows never reach this route.
 * Like those, an upload is served without sign-in: the proxy leaves /uploads alone.
 */
export async function GET(_request: Request, { params }: RouteParams) {
    const { name } = await params
    const filePath = resolveManagedUploadPath(`${UPLOADS_PUBLIC_PREFIX}${name}`)
    const contentType = filePath ? managedUploadContentType(filePath) : null
    const stat = filePath && contentType ? await fs.lstat(filePath).catch(() => null) : null
    if (!filePath || !contentType || !stat?.isFile()) {
        return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
    }
    const bytes = await fs.readFile(filePath)
    return new NextResponse(new Uint8Array(bytes), {
        headers: {
            'Content-Type': contentType,
            // An upload's name is never given to other bytes (see saveImageBuffer).
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
        },
    })
}
