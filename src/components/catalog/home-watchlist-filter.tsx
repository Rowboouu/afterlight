"use client"

import { Funnel } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import type { LibraryStatus } from "@/lib/contracts"
import { defaultHomeWatchlistStatuses, libraryStatusOptions } from "@/lib/library-statuses"

export function HomeWatchlistFilter({ statuses, onToggle }: { statuses: readonly LibraryStatus[]; onToggle: (status: LibraryStatus) => void }) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstCheckbox = useRef<HTMLInputElement>(null)
  const [panel, setPanel] = useState<{ above: boolean; maxHeight: number }>()
  const changed = statuses.length !== defaultHomeWatchlistStatuses.length ||
    defaultHomeWatchlistStatuses.some(status => !statuses.includes(status))

  function togglePanel() {
    if (panel) {
      setPanel(undefined)
      return
    }
    const bounds = trigger.current?.getBoundingClientRect()
    if (!bounds) return
    const mobileNav = document.querySelector(".mobile-nav")?.getBoundingClientRect()
    const bottom = mobileNav?.height ? mobileNav.top : window.innerHeight
    const below = bottom - bounds.bottom
    const above = bounds.top - (document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0)
    const openAbove = below < 260 && above > below
    setPanel({ above: openAbove, maxHeight: Math.max(56, Math.min(288, (openAbove ? above : below) - 12)) })
  }

  useEffect(() => {
    if (!panel) return
    firstCheckbox.current?.focus({ preventScroll: true })
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setPanel(undefined)
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  }, [panel])

  return <div ref={root} className="relative inline-flex" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setPanel(undefined)
  }} onKeyDown={event => {
    if (!panel || event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    setPanel(undefined)
    trigger.current?.focus({ preventScroll: true })
  }}>
    <button ref={trigger} type="button" className="catalog-button catalog-button--small"
      aria-label="Filter watchlist by status" aria-expanded={Boolean(panel)} aria-controls={panel ? id : undefined}
      onClick={togglePanel}>
      <Funnel size={17} className={changed ? "text-[var(--accent)]" : undefined} aria-hidden="true" />
    </button>
    {panel && <div id={id} role="group" aria-label="Watchlist statuses" style={{ maxHeight: panel.maxHeight }}
      className={`absolute right-0 z-30 w-44 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 text-sm text-[var(--foreground)] shadow-xl ${panel.above ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}>
      {libraryStatusOptions.map(({ value, label }, index) => <label key={value}
        className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-[var(--background)]">
        <input ref={index === 0 ? firstCheckbox : undefined} type="checkbox" checked={statuses.includes(value)}
          onChange={() => onToggle(value)} className="size-4 accent-[var(--accent)]" />
        {label}
      </label>)}
    </div>}
  </div>
}
