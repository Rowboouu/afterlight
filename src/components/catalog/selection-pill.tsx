"use client"

import { useLayoutEffect, useRef } from "react"

type Bounds = { x: number; y: number; width: number; height: number }

function pillFrame({ x, y, width, height }: Bounds) {
  return { transform: `translate(${x}px, ${y}px)`, width: `${width}px`, height: `${height}px` }
}

function elasticFrames(from: Bounds, to: Bounds): Keyframe[] {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2)
  const dy = to.y + to.height / 2 - (from.y + from.height / 2)
  const distance = Math.hypot(dx, dy) || 1
  const horizontal = Math.abs(dx) / distance
  const vertical = Math.abs(dy) / distance
  const overshoot = Math.min(.09, 10 / distance)

  function pose(offset: number, travel: number, stretch: number): Keyframe {
    const width = (from.width + (to.width - from.width) * offset) * (1 + stretch * (horizontal - vertical * .6))
    const height = (from.height + (to.height - from.height) * offset) * (1 + stretch * (vertical - horizontal * .6))
    return {
      ...pillFrame({
        x: from.x + from.width / 2 + dx * travel - width / 2,
        y: from.y + from.height / 2 + dy * travel - height / 2,
        width, height,
      }),
      offset,
      easing: "ease-out",
    }
  }

  return [
    { ...pillFrame(from), offset: 0, easing: "ease-in" },
    pose(.35, .54, .27),
    pose(.64, 1 + overshoot, -.15),
    pose(.83, 1 - overshoot / 3, .045),
    { ...pillFrame(to), offset: 1 },
  ]
}

export function SelectionPill<Value extends string>({ as: Group = "div", label, options, value, onChange, className, buttonClassName }: {
  as?: "div" | "nav"
  label: string
  options: readonly { id: Value; label: string }[]
  value: Value
  onChange: (value: Value) => void
  className: string
  buttonClassName: string
}) {
  const pill = useRef<HTMLSpanElement>(null)
  const target = useRef<Bounds>(null)

  useLayoutEffect(() => {
    const indicator = pill.current
    const container = indicator?.parentElement
    const selected = container?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    if (!container || !indicator || !selected) return

    const alignPill = (animate: boolean) => {
      const next = { x: selected.offsetLeft, y: selected.offsetTop, width: selected.offsetWidth, height: selected.offsetHeight }
      const previous = target.current
      if (previous && next.x === previous.x && next.y === previous.y && next.width === previous.width && next.height === previous.height) return

      const canGlide = animate && previous && !window.matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches
      const visible = canGlide && indicator.getBoundingClientRect()
      const track = visible && container.getBoundingClientRect()

      indicator.getAnimations().forEach(animation => animation.cancel())
      Object.assign(indicator.style, pillFrame(next))
      target.current = next

      if (visible && track) {
        const from = {
          x: visible.left - track.left - container.clientLeft,
          y: visible.top - track.top - container.clientTop,
          width: visible.width,
          height: visible.height,
        }
        indicator.animate(elasticFrames(from, next), { duration: 430 })
      }
    }

    alignPill(true)
    container.dataset.pillReady = ""

    const observer = new ResizeObserver(() => alignPill(false))
    observer.observe(container)
    container.querySelectorAll("button").forEach(button => observer.observe(button))
    return () => observer.disconnect()
  }, [value, options])

  return (
    <Group className={`selection-pill ${className}`} aria-label={label} role={Group === "div" ? "group" : undefined}>
      <span ref={pill} className="selection-pill__indicator" aria-hidden="true" />
      {options.map(option => (
        <button key={option.id} type="button" aria-pressed={option.id === value} className={buttonClassName}
          onClick={() => onChange(option.id)}>{option.label}</button>
      ))}
    </Group>
  )
}
