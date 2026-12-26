import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import {
    getSiteProtectionCookieValue,
    getSiteProtectionCredentials,
    isAuthorizedBySiteProtectionCookie,
    isAuthorizedBySiteProtection,
    isSiteProtectionEnabled,
    SITE_PROTECTION_COOKIE_NAME,
} from '@/lib/site-protection'

function unauthorizedResponse() {
    return new NextResponse('Authentication required.', {
        status: 401,
        headers: {
            'WWW-Authenticate': 'Basic realm="OpenNovelWriter", charset="UTF-8"',
            'Cache-Control': 'no-store',
        },
    })
}

/** Agents outside ONW send their workspace's own token as `Authorization: Bearer`, where the site's password would go. The route checks it. */
const MCP_PATH = '/api/mcp'

export function proxy(request: NextRequest) {
    if (!isSiteProtectionEnabled() || request.nextUrl.pathname === MCP_PATH) {
        return NextResponse.next()
    }

    if (!getSiteProtectionCredentials()) {
        return new NextResponse('Site protection is enabled but credentials are missing.', {
            status: 500,
            headers: {
                'Cache-Control': 'no-store',
            },
        })
    }

    const siteProtectionCookie = request.cookies.get(SITE_PROTECTION_COOKIE_NAME)?.value
    if (isAuthorizedBySiteProtectionCookie(siteProtectionCookie)) {
        return NextResponse.next()
    }

    if (isAuthorizedBySiteProtection(request.headers.get('authorization'))) {
        const response = NextResponse.next()
        const cookieValue = getSiteProtectionCookieValue()

        if (cookieValue) {
            response.cookies.set({
                name: SITE_PROTECTION_COOKIE_NAME,
                value: cookieValue,
                httpOnly: true,
                sameSite: 'lax',
                secure: process.env.NODE_ENV === 'production',
                path: '/',
            })
        }

        return response
    }

    return unauthorizedResponse()
}

export const config = {
    matcher: ['/((?!_next/static|_next/image|favicon.ico|uploads).*)'],
}
