"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

type CheckboxProps = Omit<React.ComponentProps<"input">, "type" | "checked" | "onChange" | "ref"> & {
    checked: boolean
    /** Some but not all of what the box stands for is checked, e.g. a group's "select all". */
    indeterminate?: boolean
    onCheckedChange: (checked: boolean) => void
}

/** A native checkbox, so Space, labels and screen readers work as for any form control. */
function Checkbox({ checked, indeterminate = false, onCheckedChange, className, ...props }: CheckboxProps) {
    const ref = React.useRef<HTMLInputElement>(null)

    // `indeterminate` is a DOM property only; it also tells screen readers "mixed".
    React.useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate && !checked
    }, [checked, indeterminate])

    return (
        <input
            ref={ref}
            type="checkbox"
            data-slot="checkbox"
            checked={checked}
            onChange={(event) => onCheckedChange(event.target.checked)}
            className={cn(
                "h-4 w-4 shrink-0 cursor-pointer accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                className
            )}
            {...props}
        />
    )
}

export { Checkbox }
