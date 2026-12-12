'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

/**
 * For a transition that plays across a route change: ends it when the route
 * ends up anywhere but where the transition is going (the login page, say), or
 * leaves that place again.
 */
export function useFinishElsewhere(destination: string, finish: () => void) {
    const pathname = usePathname()
    const startPath = useRef(pathname)
    const arrived = useRef(false)

    useEffect(() => {
        if (pathname === destination) {
            arrived.current = true
            return
        }
        if (arrived.current || pathname !== startPath.current) finish()
    }, [pathname, destination, finish])
}
