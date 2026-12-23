"use client"

import Image from "next/image"
import Link from "next/link"
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type RefObject } from "react"
import { createPortal } from "react-dom"
import "./anime-preview-link.css"

type CardLinkProps = Pick<ComponentProps<typeof Link>, "href" | "children" | "className" | "prefetch" | "aria-label">
type AnimePreview = {
  title: string
  description?: string
  year?: number
  format?: string
  genres?: readonly string[]
  banner?: string
  cover?: string
}

const previewDelay = 1500
const pointerGrace = 180
const exitDelay = 150
let activePreview: { id: string; dismiss: () => void } | undefined

function shortSynopsis(description?: string) {
  const text = description?.replace(/\s+/g, " ").trim()
  if (!text || text.length <= 300) return text
  const excerpt = Array.from(text).slice(0, 300).join("")
  const lastSpace = excerpt.lastIndexOf(" ")
  return `${lastSpace >= 240 ? excerpt.slice(0, lastSpace) : excerpt}…`
}

function placePreview(preview: HTMLDivElement, anchor: DOMRect) {
  const gap = 8
  const margin = 12
  const { width, height } = preview.getBoundingClientRect()
  const viewportWidth = document.documentElement.clientWidth
  const viewportHeight = window.innerHeight
  let left = anchor.left
  let top = anchor.top + (anchor.height - height) / 2

  if (anchor.right + gap + width <= viewportWidth - margin) {
    left = anchor.right + gap
  } else if (anchor.left - gap - width >= margin) {
    left = anchor.left - gap - width
  } else {
    const below = viewportHeight - anchor.bottom
    top = below >= height + gap + margin || below >= anchor.top ? anchor.bottom + gap : anchor.top - gap - height
  }

  preview.style.left = `${Math.max(margin, Math.min(left, viewportWidth - width - margin))}px`
  preview.style.top = `${Math.max(margin, Math.min(top, viewportHeight - height - margin))}px`
  preview.style.visibility = "visible"
}

function Preview({ id, preview, anchor, closing, onClose, onPointerEnter, onPointerLeave }: {
  id: string
  preview: AnimePreview
  anchor: RefObject<HTMLAnchorElement | null>
  closing: boolean
  onClose: () => void
  onPointerEnter: (event: PointerEvent) => void
  onPointerLeave: (event: PointerEvent) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const [failedBanner, setFailedBanner] = useState<string>()
  const [failedCover, setFailedCover] = useState<string>()
  const banner = preview.banner === failedBanner ? undefined : preview.banner
  const cover = preview.cover === failedCover ? undefined : preview.cover
  const synopsis = shortSynopsis(preview.description)
  const meta = [preview.year, preview.format?.replaceAll("_", " ")].filter(Boolean).join(" · ")
  const genres = preview.genres?.slice(0, 3)

  useLayoutEffect(() => {
    const target = anchor.current
    const panel = popup.current
    if (!target || !panel) return
    const position = () => placePreview(panel, target.getBoundingClientRect())
    position()
    const observer = new ResizeObserver(position)
    observer.observe(panel)

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose()
    }
    function closeOnScroll(event: Event) {
      if (!(event.target instanceof Node) || !panel?.contains(event.target)) onClose()
    }
    document.addEventListener("keydown", closeOnEscape)
    window.addEventListener("scroll", closeOnScroll, true)
    window.addEventListener("resize", onClose)
    return () => {
      observer.disconnect()
      document.removeEventListener("keydown", closeOnEscape)
      window.removeEventListener("scroll", closeOnScroll, true)
      window.removeEventListener("resize", onClose)
    }
  }, [anchor, onClose])

  return createPortal(
    <div id={id} ref={popup} role={closing ? undefined : "tooltip"} aria-hidden={closing || undefined}
      data-closing={closing ? "" : undefined} className="anime-card-preview" style={{ visibility: "hidden" }}
      onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
      {banner && <div className="anime-card-preview__art">
        <Image src={banner} alt="" fill sizes="340px" onError={() => setFailedBanner(banner)} />
      </div>}
      <div className="anime-card-preview__body">
        <div className="anime-card-preview__intro">
          {!banner && cover && <div className="anime-card-preview__cover">
            <Image src={cover} alt="" fill sizes="74px" onError={() => setFailedCover(cover)} />
          </div>}
          <div className="anime-card-preview__heading">
            <p className="anime-card-preview__title">{preview.title}</p>
            {meta && <p className="anime-card-preview__meta">{meta}</p>}
          </div>
        </div>
        {synopsis && <p className="anime-card-preview__synopsis">{synopsis}</p>}
        {!!genres?.length && <ul className="anime-card-preview__genres">{genres.map(genre => <li key={genre}>{genre}</li>)}</ul>}
      </div>
    </div>,
    document.body,
  )
}

export function AnimePreviewLink({ preview, className, ...link }: CardLinkProps & { preview: AnimePreview }) {
  const id = useId()
  const anchor = useRef<HTMLAnchorElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hovered = useRef(false)
  const focused = useRef(false)
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed")
  const open = phase === "open"

  const close = useCallback(() => {
    clearTimeout(timer.current)
    hovered.current = false
    if (activePreview?.id === id) activePreview = undefined
    setPhase(current => current === "open" ? "closing" : current)
  }, [id])

  useEffect(() => () => {
    clearTimeout(timer.current)
    if (activePreview?.id === id) activePreview = undefined
  }, [id])

  useEffect(() => {
    if (phase !== "closing") return
    const dismiss = setTimeout(() => setPhase("closed"), exitDelay)
    return () => clearTimeout(dismiss)
  }, [phase])

  function startPreview() {
    clearTimeout(timer.current)
    if (activePreview?.id === id) return
    timer.current = setTimeout(() => {
      activePreview?.dismiss()
      activePreview = { id, dismiss: close }
      setPhase("open")
    }, previewDelay)
  }

  function endPreview() {
    if (hovered.current || focused.current) return
    clearTimeout(timer.current)
    if (activePreview?.id === id) timer.current = setTimeout(close, pointerGrace)
  }

  function pointerEnter(event: PointerEvent) {
    if (event.pointerType === "touch") return
    hovered.current = true
    startPreview()
  }

  function pointerLeave(event: PointerEvent) {
    if (event.pointerType === "touch") return
    hovered.current = false
    endPreview()
  }

  return <>
    <Link {...link} ref={anchor} aria-describedby={open ? id : undefined}
      className={`anime-preview-trigger${className ? ` ${className}` : ""}`} data-preview-open={open ? "" : undefined}
      onPointerEnter={pointerEnter} onPointerLeave={pointerLeave} onClick={close}
      onFocus={event => {
        if (event.currentTarget.matches(":focus-visible")) {
          focused.current = true
          startPreview()
        }
      }}
      onBlur={() => { focused.current = false; endPreview() }}
      onKeyDown={event => { if (event.key === "Escape") close() }} />
    {phase !== "closed" && <Preview id={id} preview={preview} anchor={anchor} closing={phase === "closing"} onClose={close}
      onPointerEnter={pointerEnter} onPointerLeave={pointerLeave} />}
  </>
}
