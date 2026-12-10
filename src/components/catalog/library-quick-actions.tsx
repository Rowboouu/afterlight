"use client"

import { createPortal } from "react-dom"
import { Heart, ListPlus } from "lucide-react"
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react"
import type { Item, LibraryEntry, LibraryStatus } from "@/lib/contracts"
import { libraryStatusOptions } from "@/lib/library-statuses"

const eventName = "afterlight:library-updated"
let entries: LibraryEntry[] = []
let ready = false
let pending: Promise<void> | undefined
let loadError = false
let revision = 0
const listeners = new Set<() => void>()
const emit = () => { revision++; listeners.forEach(listener => listener()) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) }
const snapshot = () => revision

function loadLibrary() {
  if (ready) return Promise.resolve()
  if (pending) return pending
  pending = fetch("/api/store/library").then(async response => {
    if (!response.ok) throw new Error("Could not load your library.")
    const data = await response.json() as { entries?: LibraryEntry[] }
    entries = data.entries ?? []
    ready = true
    loadError = false
    emit()
  }).catch(error => { loadError = true; emit(); throw error }).finally(() => { pending = undefined })
  return pending
}

export function useLibraryEntries() {
  const version = useSyncExternalStore(subscribe, snapshot, () => 0)
  useEffect(() => { void loadLibrary().catch(() => {}) }, [])
  return { entries: version && ready ? entries : undefined, loading: !ready && !loadError, error: loadError }
}

async function updateLibrary(anime: Item, values: { status?: LibraryStatus | null; favorite?: boolean }) {
  // Serialize writes so rapid changes on duplicate cards cannot overwrite one another.
  const operation = pendingWrites.then(async () => {
    await loadLibrary()
    const response = await fetch("/api/store/library", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ anime, ...values }) })
    if (!response.ok) throw new Error("Could not update your library.")
    const previous = entries.find(entry => entry.anime.id === anime.id)
    const next: LibraryEntry = {
      anime,
      status: values.status === undefined ? previous?.status : values.status ?? undefined,
      favorite: values.favorite === undefined ? previous?.favorite ?? false : values.favorite,
      updatedAt: Date.now(),
    }
    entries = entries.filter(entry => entry.anime.id !== anime.id)
    if (next.status || next.favorite) entries = [next, ...entries]
    emit()
    window.dispatchEvent(new Event(eventName))
  })
  pendingWrites = operation.catch(() => {})
  await operation
}
let pendingWrites: Promise<void> = Promise.resolve()

function itemTitle(item: Item) { return item.english || item.title || item.romaji || item.native || "Untitled anime" }

export function LibraryQuickActions({ anime, className = "", showFavorite = false }: { anime: Item; className?: string; showFavorite?: boolean }) {
  const detailed = className.includes("catalog-library-tools__quick")
  const inline = className.includes("library-quick-actions--inline")
  const { entries, loading, error: loadFailed } = useLibraryEntries()
  const entry = entries?.find(entry => entry.anime.id === anime.id)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusRestore = useRef(false)
  const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 360 })
  const updatePosition = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect()
    if (!rect) return
    const mobileNav = document.querySelector(".mobile-nav")?.getBoundingClientRect()
    const bottom = mobileNav?.height ? mobileNav.top : window.innerHeight
    const maxHeight = Math.max(56, Math.min(360, window.innerHeight * .7, bottom - 24))
    const height = Math.min(menuRef.current?.offsetHeight || 330, maxHeight)
    const preferredTop = rect.bottom + 7 + height > bottom ? rect.top - height - 7 : rect.bottom + 7
    const top = Math.max(12, Math.min(preferredTop, bottom - height - 12))
    setPosition({ top, left: Math.max(12, Math.min(rect.right - 220, window.innerWidth - 232)), maxHeight })
  }, [])

  useEffect(() => {
    if (!open) return
    updatePosition()
    const closeOutside = (event: PointerEvent) => {
      if (!buttonRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); focusRestore.current = true; setOpen(false) } }
    document.addEventListener("pointerdown", closeOutside)
    document.addEventListener("keydown", closeOnEscape)
    window.addEventListener("resize", updatePosition)
    window.addEventListener("scroll", updatePosition, true)
    return () => {
      document.removeEventListener("pointerdown", closeOutside)
      document.removeEventListener("keydown", closeOnEscape)
      window.removeEventListener("resize", updatePosition)
      window.removeEventListener("scroll", updatePosition, true)
    }
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) {
      if (focusRestore.current) { buttonRef.current?.focus(); focusRestore.current = false }
      return
    }
    const target = menuRef.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? menuRef.current?.querySelector<HTMLElement>("[role^=menuitem]")
    target?.focus()
    updatePosition()
  }, [open, entry?.status, updatePosition])

  function menuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") {
      buttonRef.current?.focus()
      setOpen(false)
      return
    }
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])].filter(item => !item.hasAttribute("disabled"))
    const current = items.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (event.key === "ArrowDown") next = (current + 1) % items.length
    else if (event.key === "ArrowUp") next = (current - 1 + items.length) % items.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = items.length - 1
    if (next >= 0 && items.length) { event.preventDefault(); items[next].focus() }
  }

  async function save(values: { status?: LibraryStatus | null; favorite?: boolean }) {
    setBusy(true); setError("")
    try { await updateLibrary(anime, values) }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update your library.") }
    finally { setBusy(false) }
  }

  async function toggleMenu() {
    if (busy || loading) return
    if (!loadFailed) { setOpen(value => !value); return }
    setBusy(true)
    setError("")
    try { await loadLibrary(); setOpen(true) }
    catch { setError("Library unavailable. Try again.") }
    finally { setBusy(false) }
  }

  const title = itemTitle(anime)
  const statusLabel = entry?.status ? libraryStatusOptions.find(option => option.value === entry.status)?.label : undefined

  return <div className={`library-quick-actions ${className}`}>
    <button ref={buttonRef} type="button" className={`catalog-card__favorite ${detailed ? "library-quick-actions__detail-button" : ""} ${inline ? "library-quick-actions__inline-button" : ""}`} aria-label={`Library actions for ${title}${statusLabel ? `, ${statusLabel}` : ""}`} aria-expanded={open} aria-haspopup="menu" aria-disabled={busy || loading || undefined} onClick={() => void toggleMenu()}>
      <ListPlus size={17} aria-hidden="true" />{detailed && (statusLabel ?? "Set status")}
    </button>
    {showFavorite && <button type="button" className={`catalog-card__favorite library-quick-actions__heart ${detailed ? "library-quick-actions__detail-button" : ""} ${inline ? "library-quick-actions__inline-button" : ""}`} aria-label={entry?.favorite ? `Remove ${title} from favorites` : `Add ${title} to favorites`} aria-pressed={entry?.favorite ?? false} disabled={busy || loading || loadFailed} onClick={() => void save({ favorite: !entry?.favorite })}>
      <Heart size={16} fill={entry?.favorite ? "currentColor" : "none"} aria-hidden="true" />{detailed && (entry?.favorite ? "Favorited" : "Add to favorites")}
    </button>}
    {open && typeof document !== "undefined" && createPortal(<div ref={menuRef} role="menu" aria-label={`${title} library actions`} className="library-quick-actions__menu" style={{ top: position.top, left: position.left }} onKeyDown={menuKeyDown}>
      <p className="library-quick-actions__heading">Library status</p>
      {libraryStatusOptions.map(option => <button role="menuitemradio" aria-checked={entry?.status === option.value} type="button" tabIndex={-1} key={option.value} disabled={busy} onClick={() => { void save({ status: option.value }); focusRestore.current = true; setOpen(false) }}>{option.label}</button>)}
      {entry?.status && <button role="menuitem" type="button" tabIndex={-1} disabled={busy} onClick={() => { void save({ status: null }); focusRestore.current = true; setOpen(false) }}>Remove status</button>}
      <div className="library-quick-actions__menu-divider" />
      <button role="menuitemcheckbox" aria-checked={entry?.favorite ?? false} type="button" tabIndex={-1} disabled={busy || loading} onClick={() => { void save({ favorite: !entry?.favorite }); focusRestore.current = true; setOpen(false) }}><Heart size={15} fill={entry?.favorite ? "currentColor" : "none"} aria-hidden="true" />{entry?.favorite ? "Remove favorite" : "Add to favorites"}</button>
    </div>, document.body)}
    {error && <span role="alert" className={`library-quick-actions__error ${detailed ? "library-quick-actions__error--detail" : ""}`}>{error}</span>}
  </div>
}
