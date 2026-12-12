"use client"

import Image from "next/image"
import Link from "next/link"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Play, Star } from "lucide-react"
import type { Item } from "@/lib/contracts"
import { AvailabilityLabel } from "./episode-availability"
import { LibraryQuickActions } from "./library-quick-actions"
import { scoreOf, titleOf, yearOf } from "./catalog"

const arrowStyle = "catalog-hero__arrow absolute top-4 z-10 grid size-11 place-items-center rounded-full border border-white/70 bg-black/75 text-white shadow-lg hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 md:top-1/2 md:-translate-y-1/2"

function FeaturedTitle({ title }: { title: string }) {
  const heading = useRef<HTMLHeadingElement>(null)

  useLayoutEffect(() => {
    const element = heading.current
    if (!element) return

    const measure = document.createElement("div")
    measure.className = "catalog-hero__title"
    measure.textContent = title
    measure.setAttribute("aria-hidden", "true")
    measure.style.cssText = "position: fixed; top: 0; left: 0; visibility: hidden; pointer-events: none; max-height: none; margin: 0"
    document.body.append(measure)

    let width = 0
    let measurement = 0
    // Let the browser lay out each candidate size before reading its height.
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const fit = async () => {
      const revision = ++measurement
      width = element.clientWidth
      measure.style.width = `${width}px`
      measure.style.removeProperty("font-size")
      await nextFrame()
      if (revision !== measurement) return
      const heightBudget = parseFloat(getComputedStyle(element).maxHeight)
      if (!Number.isFinite(heightBudget)) {
        element.style.removeProperty("--featured-title-size")
        delete element.dataset.truncated
        return
      }
      const fits = () => measure.getBoundingClientRect().height <= heightBudget
      if (fits()) {
        element.style.removeProperty("--featured-title-size")
        delete element.dataset.truncated
        return
      }

      let upper = Math.floor(parseFloat(getComputedStyle(measure).fontSize))
      let size = Math.ceil(parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.375)
      measure.style.fontSize = `${size}px`
      await nextFrame()
      if (revision !== measurement) return
      const truncated = !fits()
      if (!truncated) {
        while (size < upper) {
          const candidate = Math.ceil((size + upper) / 2)
          measure.style.fontSize = `${candidate}px`
          await nextFrame()
          if (revision !== measurement) return
          if (fits()) size = candidate
          else upper = candidate - 1
        }
      }
      element.toggleAttribute("data-truncated", truncated)
      element.style.setProperty("--featured-title-size", `${size}px`)
    }

    void fit()
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width) fit()
    })
    observer.observe(element)
    window.addEventListener("resize", fit)
    return () => {
      measurement++
      observer.disconnect()
      window.removeEventListener("resize", fit)
      measure.remove()
    }
  }, [title])

  return <h1 ref={heading} className="catalog-hero__title" title={title}>{title}</h1>
}

export function Featured({ items }: { items: Item[] }) {
  const [active, setActive] = useState<{ index: number; direction?: "next" | "previous" }>({ index: 0 })
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const multiple = items.length > 1

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setReducedMotion(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])

  const move = useCallback((step: -1 | 1) => {
    setActive(({ index }) => ({
      index: (index + step + items.length) % items.length,
      direction: step === 1 ? "next" : "previous",
    }))
  }, [items.length])

  useEffect(() => {
    if (!multiple || hovered || focused || reducedMotion) return
    const timer = window.setInterval(() => move(1), 7000)
    return () => window.clearInterval(timer)
  }, [move, multiple, hovered, focused, reducedMotion])

  function selectSlide(index: number) {
    setActive(current => {
      const currentIndex = current.index % items.length
      if (index === currentIndex) return current
      return { index, direction: index > currentIndex ? "next" : "previous" }
    })
  }

  const activeIndex = active.index % items.length
  const item = items[activeIndex]
  if (!item) return null
  const heroImage = item.banner || item.cover
  const title = titleOf(item) ?? item.title

  return (
    <section
      className="catalog-hero"
      data-slide-direction={active.direction}
      aria-label="Featured anime"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
      onKeyDown={event => {
        if (!multiple || !(event.target as HTMLElement).closest("button")) return
        if (event.key === "ArrowLeft") { event.preventDefault(); move(-1) }
        if (event.key === "ArrowRight") { event.preventDefault(); move(1) }
      }}
    >
      {heroImage && (
        <Image
          key={item.id}
          className="catalog-hero__image"
          src={heroImage}
          alt=""
          fill
          preload={active.direction === undefined}
          loading={active.direction === undefined ? undefined : "eager"}
          sizes="100vw"
        />
      )}
      <div className="catalog-hero__shade" />
      <div className={`catalog-hero__copy w-full ${multiple ? "md:pt-[clamp(28px,6vw,60px)]! md:pl-24!" : ""}`} role="group" aria-roledescription="slide" aria-label={`${activeIndex + 1} of ${items.length}: ${title}`} aria-live={hovered || focused || reducedMotion ? "polite" : "off"}>
        <div key={item.id} className="catalog-hero__slide">
          <span className="catalog-eyebrow">{item.id === -1 ? "Open film" : "Featured anime"}</span>
          <FeaturedTitle title={title} />
          <div className="catalog-meta">
            {item.score != null && <span><Star size={14} fill="currentColor" /> {scoreOf(item)}</span>}
            {yearOf(item) && <span>{yearOf(item)}</span>}
            <AvailabilityLabel id={item.id} malId={item.malId} expected={item.episodes} />
          </div>
          {item.description && <p>{item.description}</p>}
          <div className="catalog-actions">
            {item.id === -1 && <Link className="catalog-button catalog-button--primary" href="/watch/-1/1"><Play size={17} fill="currentColor" /> Watch film</Link>}
            <Link className={item.id === -1 ? "catalog-button" : "catalog-button catalog-button--primary"} href={`/anime/${item.id}`}>View details</Link>
            {item.id !== -1 && <LibraryQuickActions anime={item} className="catalog-library-tools__quick" />}
          </div>
        </div>
        {multiple && <div className="catalog-featured" role="group" aria-label="Choose featured anime">
          {items.map((entry, index) => <button key={entry.id} type="button" aria-label={`Show ${titleOf(entry)}`} aria-current={index === activeIndex} onClick={() => selectSlide(index)} />)}
        </div>}
      </div>
      {multiple && <>
        <button type="button" className={`${arrowStyle} left-4 md:left-6`} aria-label="Previous featured anime" onClick={() => move(-1)}>
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
        <button type="button" className={`${arrowStyle} right-4 md:right-6`} aria-label="Next featured anime" onClick={() => move(1)}>
          <ChevronRight size={22} aria-hidden="true" />
        </button>
      </>}
    </section>
  )
}
