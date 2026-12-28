"use client"

import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { ChevronRight, Clapperboard, Search, X } from "lucide-react"
import type { CatalogSearchResult, Item } from "@/lib/contracts"
import { replaceAppHistoryUrl } from "./navigation-restoration"

const previewLimit = 5
const searchDelay = 300

export function HeaderSearch({ onDiscover }: { onDiscover: boolean }) {
  const router = useRouter()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [composing, setComposing] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [lookup, setLookup] = useState<{ query: string; items?: Item[] }>()
  const query = text.trim()
  const showPreview = open && !composing && query.length > 0
  const result = lookup?.query === query ? lookup : undefined
  const items = result?.items ?? []
  const hasOptions = showPreview && items.length > 0
  const active = hasOptions ? items[activeIndex] : undefined
  const listId = `${id}-results`
  const activeId = active ? `${listId}-${active.id}` : undefined

  useEffect(() => {
    if (!showPreview) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/catalog/search?${new URLSearchParams({ q: query })}`, { signal })
        if (!response.ok) throw new Error()
        const data: CatalogSearchResult = await response.json()
        if (!signal.aborted) setLookup({ query, items: data.items.slice(0, previewLimit) })
      } catch {
        if (!signal.aborted) setLookup({ query })
      }
    }, searchDelay)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, showPreview])

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" })
  }, [activeId])

  const alignOrigin = useCallback(() => {
    const panel = form.current
    const button = trigger.current?.getBoundingClientRect()
    if (!panel || !button) return
    const center = button.left + button.width / 2 - panel.getBoundingClientRect().left
    panel.style.setProperty("--header-search-origin", `${center}px`)
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown", dismiss)
    window.addEventListener("resize", alignOrigin)
    input.current?.focus({ preventScroll: true })
    input.current?.select()
    return () => {
      document.removeEventListener("pointerdown", dismiss)
      window.removeEventListener("resize", alignOrigin)
    }
  }, [open, alignOrigin])

  function close() {
    trigger.current?.focus({ preventScroll: true })
    setOpen(false)
  }

  return (
    <div className="header-search" ref={root} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }} onKeyDown={event => {
      if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault()
        close()
      }
    }}>
      <button ref={trigger} className="header-action header-action--search" type="button" aria-label="Search anime"
        aria-expanded={open} aria-controls={id} tabIndex={open ? -1 : undefined} onClick={() => {
          alignOrigin()
          setActiveIndex(-1)
          setOpen(true)
        }}>
        <Search size={21} aria-hidden="true" />
      </button>
      <form ref={form} id={id} className="header-search__form" role="search" aria-label="Catalog search" inert={!open}
        action="/discover" onSubmit={event => {
          event.preventDefault()
          if (composing) return
          if (!query) {
            input.current?.focus()
            return
          }
          const destination = `/discover?${new URLSearchParams({ q: query })}`
          close()
          if (onDiscover) {
            replaceAppHistoryUrl(destination)
            window.scrollTo(0, 0)
          } else router.push(destination)
        }}>
        <input ref={input} name="q" type="search" role="combobox" aria-label="Anime title" placeholder="Search anime titles"
          aria-autocomplete="list" aria-expanded={hasOptions} aria-controls={hasOptions ? listId : undefined}
          aria-activedescendant={activeId} maxLength={120} autoComplete="off" enterKeyHint="search" required
          value={text} onChange={event => {
            setText(event.target.value)
            setActiveIndex(-1)
          }}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onKeyDown={event => {
            if (!hasOptions || event.nativeEvent.isComposing) return
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              setActiveIndex(index => event.key === "ArrowDown"
                ? (index + 1) % items.length
                : index <= 0 ? items.length - 1 : index - 1)
            } else if (event.key === "Enter" && active) {
              event.preventDefault()
              close()
              router.push(`/anime/${active.id}`)
            }
          }} />
        <button type="submit" aria-label="Submit anime search"><Search size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="Close search" onClick={close}><X size={18} aria-hidden="true" /></button>
      </form>
      {showPreview && <div className="header-search__results">
        {hasOptions ? (
          <>
            <p className="sr-only" role="status">{items.length} matching {items.length === 1 ? "title" : "titles"} shown.</p>
            <ul id={listId} role="listbox" aria-label="Matching anime">
              {items.map((item, index) => {
                const title = item.english || item.title || item.romaji || item.native
                const subtitle = [item.year, item.format?.replaceAll("_", " ")].filter(Boolean).join(" · ")
                return <li key={item.id} role="presentation">
                  <Link href={`/anime/${item.id}`} id={`${listId}-${item.id}`} role="option" tabIndex={-1}
                    aria-selected={index === activeIndex} prefetch={false} onNavigate={close}>
                    <span className="header-search__cover" aria-hidden="true">
                      {item.cover ? <Image src={item.cover} alt="" fill sizes="32px" /> : <Clapperboard size={15} />}
                    </span>
                    <span className="header-search__result-copy">
                      <strong>{title}</strong>
                      {subtitle && <small>{subtitle}</small>}
                    </span>
                  </Link>
                </li>
              })}
            </ul>
          </>
        ) : <p className="header-search__status" role="status">
          {!result ? "Searching…" : !result.items ? "Search is temporarily unavailable." : "No matching titles."}
        </p>}
        <button className="header-search__all" type="submit" form={id}>
          See all results <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>}
    </div>
  )
}
