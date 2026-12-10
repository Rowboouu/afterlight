"use client"

import { Check, ChevronDown } from "lucide-react"
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"

type Option<Value> = { value: Value; label: string }

export function Dropdown<Value extends string | number>({ label, value, options, onChange, disabled, className }: {
  label: string
  value: Value
  options: Option<Value>[]
  onChange: (value: Value) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [panel, setPanel] = useState<{ above: boolean; maxHeight: number }>()
  const [active, setActive] = useState(0)
  const selected = options.findIndex(option => option.value === value)

  function open(index: number) {
    if (disabled || !options.length || !trigger.current) return
    const bounds = trigger.current.getBoundingClientRect()
    const mobileNav = document.querySelector(".mobile-nav")?.getBoundingClientRect()
    const bottom = mobileNav?.height ? mobileNav.top : window.innerHeight
    const above = bounds.top - (document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0)
    const below = bottom - bounds.bottom
    const openAbove = below < 220 && above > below
    setActive(index)
    setPanel({ above: openAbove, maxHeight: Math.max(56, Math.min(256, (openAbove ? above : below) - 16)) })
  }

  function close() {
    setPanel(undefined)
    trigger.current?.focus({ preventScroll: true })
  }

  function choose(index: number) {
    const option = options[index]
    if (!option) return
    close()
    if (option.value !== value) onChange(option.value)
  }

  useEffect(() => {
    if (!panel) return
    list.current?.focus({ preventScroll: true })
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setPanel(undefined)
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  }, [panel])

  useEffect(() => {
    const box = list.current
    const option = box?.children[active] as HTMLElement | undefined
    if (!panel || !box || !option) return
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < box.scrollTop) box.scrollTop = top
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight
  }, [active, panel])

  function navigate(event: KeyboardEvent<HTMLUListElement>) {
    switch (event.key) {
      case "ArrowDown": setActive(index => Math.min(options.length - 1, index + 1)); break
      case "ArrowUp": setActive(index => Math.max(0, index - 1)); break
      case "Home": setActive(0); break
      case "End": setActive(options.length - 1); break
      case "Enter":
      case " ": choose(active); break
      case "Escape": close(); break
      case "Tab": close(); return
      default: return
    }
    event.preventDefault()
  }

  return <div ref={root} className="relative inline-flex max-w-full" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setPanel(undefined)
  }}>
    <button
      ref={trigger}
      type="button"
      className={className}
      aria-label={`${label}: ${options[selected]?.label ?? label}`}
      aria-haspopup="listbox"
      aria-expanded={Boolean(panel)}
      aria-controls={panel ? id : undefined}
      aria-disabled={disabled || undefined}
      onClick={() => panel ? close() : open(Math.max(0, selected))}
      onKeyDown={event => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
        event.preventDefault()
        open(selected >= 0 ? selected : event.key === "ArrowUp" ? options.length - 1 : 0)
      }}
    >
      {options[selected]?.label ?? label}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {panel && <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${id}-${active}`}
      tabIndex={-1}
      onKeyDown={navigate}
      style={{ maxHeight: panel.maxHeight }}
      className={`absolute left-0 z-30 min-w-full w-max max-w-[calc(100vw_-_2.5rem)] overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 text-sm text-[var(--foreground)] shadow-xl focus-visible:outline-none ${panel.above ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
    >
      {options.map((option, index) => <li
        key={option.value}
        id={`${id}-${index}`}
        role="option"
        aria-selected={index === selected}
        onMouseDown={event => event.preventDefault()}
        onClick={() => choose(index)}
        className={`flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 hover:bg-[var(--background)] ${index === active ? "bg-[var(--background)] outline outline-1 -outline-offset-1 outline-[var(--accent)]" : ""}`}
      >
        {option.label}
        {index === selected && <Check size={14} aria-hidden="true" />}
      </li>)}
    </ul>}
  </div>
}
