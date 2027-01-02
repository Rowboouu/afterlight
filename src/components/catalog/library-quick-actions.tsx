"use client"

import { createPortal } from "react-dom"
import { Check, Heart, ListPlus } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react"
import type { Item, LibraryFlags, LibraryStatus } from "@/lib/contracts"
import { libraryStatusOptions } from "@/lib/library-statuses"

const eventName = "afterlight:library-updated"
const statusFeedbackMs = 450
let entries: LibraryFlags[] = []
const pendingFavorites = new Map<number, boolean>()
const pendingStatuses = new Map<number, LibraryStatus | null>()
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
  pending = fetch("/api/store/library/flags").then(async response => {
    if (!response.ok) throw new Error("Could not load your library.")
    const data = await response.json() as { entries?: LibraryFlags[] }
    entries = data.entries ?? []
    ready = true
    loadError = false
    emit()
  }).catch(error => { loadError = true; emit(); throw error }).finally(() => { pending = undefined })
  return pending
}

function useLibraryEntries() {
  const version = useSyncExternalStore(subscribe, snapshot, () => 0)
  useEffect(() => { void loadLibrary().catch(() => {}) }, [])
  return { entries: version && ready ? entries : undefined, loading: !ready && !loadError, error: loadError }
}

export function usePersonalLibraryStatus(animeId: number) {
  const { entries } = useLibraryEntries()
  const pendingStatus = pendingStatuses.get(animeId)
  return pendingStatus === undefined ? entries?.find(entry => entry.animeId === animeId)?.status : pendingStatus
}

async function updateLibrary(anime: Item, values: { status?: LibraryStatus | null; favorite?: boolean }) {
  // Serialize writes so rapid changes on duplicate cards cannot overwrite one another.
  const operation = pendingWrites.then(async () => {
    await loadLibrary()
    const response = await fetch("/api/store/library", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ anime, ...values }) })
    if (!response.ok) throw new Error("Could not update your library.")
    const previous = entries.find(entry => entry.animeId === anime.id)
    const next: LibraryFlags = {
      animeId: anime.id,
      status: values.status === undefined ? previous?.status : values.status ?? undefined,
      favorite: values.favorite === undefined ? previous?.favorite ?? false : values.favorite,
    }
    entries = entries.filter(entry => entry.animeId !== anime.id)
    if (next.status || next.favorite) entries = [next, ...entries]
    emit()
    if (values.status === undefined) window.dispatchEvent(new Event(eventName))
  })
  pendingWrites = operation.catch(() => {})
  await operation
}
let pendingWrites: Promise<void> = Promise.resolve()

function itemTitle(item: Item) { return item.english || item.title || item.romaji || item.native || "Untitled anime" }

function FavoriteHeart({ ref, size }: { ref: Ref<HTMLSpanElement>; size: number }) {
  return <span className="library-heart" ref={ref} aria-hidden="true">
    <Heart size={size} />
    <Heart size={size} className="library-heart__fill" fill="currentColor" stroke="none" />
  </span>
}

function playFavoriteAnimation(heart: HTMLSpanElement | null, favorite: boolean) {
  if (!heart) return
  heart.getAnimations({ subtree: true }).forEach(animation => animation.cancel())
  if (!favorite || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

  const bounce = heart.animate([
    { transform: "scale(.86, 1.12)", offset: 0 },
    { transform: "scale(1.32, 1.2)", offset: .42 },
    { transform: "scale(.94, .88)", offset: .72 },
    { transform: "scale(1)", offset: 1 },
  ], { duration: 460, easing: "ease-out" })
  const fill = heart.querySelector(".library-heart__fill")?.animate([
    { clipPath: "ellipse(70% 0% at 50% 92%)" },
    { clipPath: "ellipse(88% 110% at 50% 75%)" },
  ], { duration: 340, easing: "ease-out" })

  return Promise.allSettled([bounce.finished, fill?.finished])
}

export function LibraryQuickActions({ anime, className = "", showFavorite = false }: { anime: Item; className?: string; showFavorite?: boolean }) {
  const detailed = className.includes("catalog-library-tools__quick")
  const inline = className.includes("library-quick-actions--inline")
  const { entries, loading, error: loadFailed } = useLibraryEntries()
  const entry = entries?.find(entry => entry.animeId === anime.id)
  const pendingStatus = pendingStatuses.get(anime.id)
  const status = pendingStatus === undefined ? entry?.status : pendingStatus
  const pendingFavorite = pendingFavorites.get(anime.id)
  const isFavorite = pendingFavorite ?? entry?.favorite ?? false
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const heartRef = useRef<HTMLSpanElement>(null)
  const menuHeartRef = useRef<HTMLSpanElement>(null)
  const focusRestore = useRef(false)
  const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 360, transformOrigin: "50% 50%" })
  const updatePosition = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect()
    const menu = menuRef.current
    if (!rect || !menu) return
    const mobileNav = document.querySelector(".mobile-nav")?.getBoundingClientRect()
    const bottom = mobileNav?.height ? mobileNav.top : window.innerHeight
    const maxHeight = Math.max(56, Math.min(360, window.innerHeight * .7, bottom - 24))
    const height = Math.min(menu.scrollHeight + menu.offsetHeight - menu.clientHeight, maxHeight)
    const preferredTop = rect.bottom + 7 + height > bottom ? rect.top - height - 7 : rect.bottom + 7
    const top = Math.max(12, Math.min(preferredTop, bottom - height - 12))
    const left = Math.max(12, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 12))
    const originX = Math.max(0, Math.min(menu.offsetWidth, rect.left + rect.width / 2 - left))
    const originY = Math.max(0, Math.min(height, rect.top + rect.height / 2 - top))
    setPosition({ top, left, maxHeight, transformOrigin: `${originX}px ${originY}px` })
  }, [])

  useLayoutEffect(() => {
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
  }, [open, error, status, updatePosition])

  useEffect(() => {
    if (!open) {
      if (focusRestore.current) { buttonRef.current?.focus(); focusRestore.current = false }
      return
    }
    const target = menuRef.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? menuRef.current?.querySelector<HTMLElement>("[role^=menuitem]")
    target?.focus({ preventScroll: true })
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

  async function save(values: { status?: LibraryStatus | null; favorite?: boolean }, sourceMenu?: HTMLDivElement | null) {
    const { favorite, status } = values
    if (favorite !== undefined && pendingFavorites.has(anime.id)) return
    if (status !== undefined && pendingStatuses.has(anime.id)) return

    setBusy(true); setError("")
    const heart = heartRef.current
    const menuHeart = sourceMenu ? menuHeartRef.current : null
    try {
      let menuFeedback: Promise<unknown> | undefined
      if (favorite !== undefined) {
        pendingFavorites.set(anime.id, favorite)
        emit()
        void playFavoriteAnimation(heart, favorite)
        menuFeedback = playFavoriteAnimation(menuHeart, favorite)
      }
      if (status !== undefined) {
        pendingStatuses.set(anime.id, status)
        emit()
        menuFeedback = new Promise<void>(resolve => window.setTimeout(resolve, statusFeedbackMs))
      }
      await updateLibrary(anime, values)
      if (sourceMenu) {
        await menuFeedback
        if (menuRef.current === sourceMenu) {
          focusRestore.current = true
          setOpen(false)
        }
      }
      // A filtered library can remove the card after refresh, so publish after showing the selection.
      if (status !== undefined) window.dispatchEvent(new Event(eventName))
    } catch (cause) {
      if (favorite !== undefined) {
        void playFavoriteAnimation(heart, false)
        void playFavoriteAnimation(menuHeart, false)
      }
      setError(cause instanceof Error ? cause.message : "Could not update your library.")
    } finally {
      if (favorite !== undefined) {
        pendingFavorites.delete(anime.id)
        emit()
      }
      if (status !== undefined) {
        pendingStatuses.delete(anime.id)
        emit()
      }
      setBusy(false)
    }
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
  const statusLabel = libraryStatusOptions.find(option => option.value === status)?.label
  const statusDisabled = busy || pendingStatus !== undefined
  const favoriteDisabled = busy || loading || loadFailed || pendingFavorite !== undefined

  return <div className={`library-quick-actions ${className}`}>
    <button ref={buttonRef} type="button" className={`catalog-card__favorite ${detailed ? "library-quick-actions__detail-button" : ""} ${inline ? "library-quick-actions__inline-button" : ""}`} aria-label={`Library actions for ${title}${statusLabel ? `, ${statusLabel}` : ""}`} aria-expanded={open} aria-haspopup="menu" aria-disabled={busy || loading || undefined} onClick={() => void toggleMenu()}>
      <ListPlus size={17} aria-hidden="true" />{detailed && (statusLabel ?? "Set status")}
    </button>
    {showFavorite && <button type="button" className={`catalog-card__favorite library-quick-actions__heart ${detailed ? "library-quick-actions__detail-button" : ""} ${inline ? "library-quick-actions__inline-button" : ""}`} aria-label={isFavorite ? `Remove ${title} from favorites` : `Add ${title} to favorites`} aria-pressed={isFavorite} disabled={favoriteDisabled} onClick={() => void save({ favorite: !isFavorite })}>
      <FavoriteHeart ref={heartRef} size={16} />
      {detailed && (isFavorite ? "Favorited" : "Add to favorites")}
    </button>}
    {open && typeof document !== "undefined" && createPortal(<div ref={menuRef} role="menu" aria-label={`${title} library actions`} className="library-quick-actions__menu" style={{ top: position.top, left: position.left, maxHeight: position.maxHeight, transformOrigin: position.transformOrigin }} onKeyDown={menuKeyDown}>
      <p className="library-quick-actions__heading">Library status</p>
      {libraryStatusOptions.map(option => (
        <button role="menuitemradio" aria-checked={status === option.value} type="button" tabIndex={-1} key={option.value}
          aria-disabled={statusDisabled || undefined} onClick={() => { if (!statusDisabled) void save({ status: option.value }, menuRef.current) }}>
          {option.label}{status === option.value && <Check size={15} aria-hidden="true" />}
        </button>
      ))}
      {(status || pendingStatus === null) && (
        <button role="menuitemradio" aria-checked={pendingStatus === null} type="button" tabIndex={-1}
          aria-disabled={statusDisabled || undefined} onClick={() => { if (!statusDisabled) void save({ status: null }, menuRef.current) }}>
          {pendingStatus === null ? "Status removed" : "Remove status"}{pendingStatus === null && <Check size={15} aria-hidden="true" />}
        </button>
      )}
      <div className="library-quick-actions__menu-divider" />
      <button role="menuitemcheckbox" aria-checked={isFavorite} type="button" tabIndex={-1} aria-disabled={favoriteDisabled || undefined}
        onClick={() => { if (!favoriteDisabled) void save({ favorite: !isFavorite }, menuRef.current) }}>
        <FavoriteHeart ref={menuHeartRef} size={15} />
        {isFavorite ? "Remove favorite" : "Add to favorites"}
      </button>
      {error && <p role="alert" className="library-quick-actions__menu-error">{error}</p>}
    </div>, document.body)}
    {!open && error && <span role="alert" className={`library-quick-actions__error ${detailed ? "library-quick-actions__error--detail" : ""}`}>{error}</span>}
  </div>
}
