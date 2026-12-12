import type { ReactNode } from 'react'
import { HomeScene } from '@/components/home-scene'

/** The homepage and the pages for signing in share one scene, which stays up while they change. */
export default function FrontLayout({ children }: { children: ReactNode }) {
    return <HomeScene>{children}</HomeScene>
}
