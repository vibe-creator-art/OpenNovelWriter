import type { ReactNode } from 'react'
import Link from 'next/link'

/** Full-width submit / outline actions on auth cards. `md+` matches the old h-9 text-sm buttons. */
export const authSubmitButtonClassName = 'h-11 w-full text-base md:h-9 md:text-sm'

/** Taller fields on the phone; `md+` stays the default h-9. */
export const authInputClassName = 'h-11 md:h-9'

/** 44px tap target on the phone; inline link on `md+`. */
export const authLinkClassName =
    'inline-flex min-h-11 items-center text-primary hover:underline md:inline md:min-h-0'

/** Frames an auth card in the front pages' scene (HomeScene), under the name that leads back to the homepage. */
export function AuthPageShell({ children }: { children: ReactNode }) {
    return (
        <div className="onw-auth-frame">
            <div className="onw-home-rise flex w-full max-w-md flex-col items-center gap-5">
                <Link href="/" className="onw-home-brand">
                    OpenNovelWriter
                </Link>
                {children}
            </div>
        </div>
    )
}
