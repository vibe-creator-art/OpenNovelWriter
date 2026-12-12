"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

interface SwitchProps {
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    disabled?: boolean
    id?: string
    className?: string
    /** Name for a switch without a visible label, e.g. one per row of a list. */
    "aria-label"?: string
    title?: string
    /** `sm` fits a row of a list. */
    size?: "default" | "sm"
}

function Switch({ checked, onCheckedChange, disabled, id, className, "aria-label": ariaLabel, title, size = "default" }: SwitchProps) {
    const small = size === "sm"
    return (
        <button
            type="button"
            role="switch"
            id={id}
            aria-checked={checked}
            aria-label={ariaLabel}
            title={title}
            disabled={disabled}
            onClick={() => onCheckedChange(!checked)}
            data-slot="switch"
            className={cn(
                "peer inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
                small ? "h-4 w-7" : "h-6 w-11",
                checked ? "bg-primary" : "bg-input",
                className
            )}
        >
            <span
                className={cn(
                    "pointer-events-none block rounded-full bg-background ring-0 transition-transform",
                    small ? "h-3 w-3 shadow-sm" : "h-5 w-5 shadow-lg",
                    checked ? (small ? "translate-x-3" : "translate-x-5") : "translate-x-0"
                )}
            />
        </button>
    )
}

export { Switch }
