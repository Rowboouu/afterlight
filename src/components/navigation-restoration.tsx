'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

type NavigationWithEntries = { currentEntry?: { key: string } | null }
const queryChanged = 'afterlight:query-changed'

function entryKey(create = true) {
  const navigation = (window as Window & { navigation?: NavigationWithEntries }).navigation
  if (navigation?.currentEntry?.key) return navigation.currentEntry.key
  const state = window.history.state as Record<string, unknown> | null
  if (typeof state?.__afterlightScrollKey === 'string') return state.__afterlightScrollKey
  if (!create) return `${window.location.pathname}${window.location.search}`
  const key = crypto.randomUUID()
  const appState = { ...(state ?? {}) }
  delete appState.__NA
  delete appState._N
  window.history.replaceState({ ...appState, __afterlightScrollKey: key }, '', window.location.href)
  return key
}

function storageKey(key: string) { return `afterlight:scroll:${key}` }
function stateStorageKey(key: string, name: string) { return `afterlight:entry:${key}:${name}` }

export function replaceAppHistoryUrl(url: string) {
  const state = { ...((window.history.state as Record<string, unknown> | null) ?? {}) }
  delete state.__NA
  delete state._N
  window.history.replaceState(state, '', url)
  window.dispatchEvent(new Event(queryChanged))
}

function subscribeToQuery(listener: () => void) {
  window.addEventListener(queryChanged, listener)
  window.addEventListener('popstate', listener)
  return () => {
    window.removeEventListener(queryChanged, listener)
    window.removeEventListener('popstate', listener)
  }
}

function currentQuery() { return window.location.search.slice(1) }

export function useAppHistoryQuery() {
  const serverQuery = useSearchParams()?.toString() ?? ''
  return useSyncExternalStore(subscribeToQuery, currentQuery, () => serverQuery)
}

function readNavigationState<T>(name: string, fallback: T): T {
  try {
    const saved = sessionStorage.getItem(stateStorageKey(entryKey(false), name))
    return saved === null ? fallback : JSON.parse(saved) as T
  } catch { return fallback }
}

function writeNavigationState<T>(name: string, value: T) {
  try { sessionStorage.setItem(stateStorageKey(entryKey(), name), JSON.stringify(value)) } catch { /* Storage may be unavailable. */ }
}

export function useNavigationEntryState<T>(name: string, initialValue: T): [T, (value: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState(initialValue)
  const currentValue = useRef(initialValue)
  const update = useCallback((next: T | ((current: T) => T)) => {
    const result = typeof next === 'function' ? (next as (current: T) => T)(currentValue.current) : next
    currentValue.current = result
    writeNavigationState(name, result)
    setValue(result)
  }, [name])
  useEffect(() => {
    const sync = () => {
      currentValue.current = readNavigationState(name, initialValue)
      setValue(currentValue.current)
    }
    sync()
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [name, initialValue])
  return [value, update]
}

export function NavigationRestoration() {
  const pathname = usePathname()
  const pendingKey = useRef<string | null>(null)
  const [traversal, setTraversal] = useState<{ key: string; pathname: string }>()

  useEffect(() => {
    let saveTimer = 0
    let pending: { key: string; y: number; regions: { name: string; x: number }[] } | undefined
    const flush = () => {
      window.clearTimeout(saveTimer)
      if (!pending) return
      const { key, y, regions } = pending
      try {
        sessionStorage.setItem(storageKey(key), String(y))
        regions.forEach(region => sessionStorage.setItem(`afterlight:hscroll:${key}:${region.name}`, String(region.x)))
      } catch { /* Storage may be unavailable. */ }
      pending = undefined
    }
    const save = () => {
      const key = entryKey()
      if (pendingKey.current === key) return
      if (pending && pending.key !== key) flush()
      window.clearTimeout(saveTimer)
      const regions: { name: string; x: number }[] = []
      document.querySelectorAll<HTMLElement>('[data-afterlight-scroll-region]').forEach(region => {
        const name = region.dataset.afterlightScrollRegion
        if (name) regions.push({ name, x: region.scrollLeft })
      })
      pending = { key, y: window.scrollY, regions }
      saveTimer = window.setTimeout(flush, 80)
    }
    const onPopState = () => {
      flush()
      const key = entryKey()
      pendingKey.current = key
      setTraversal({ key, pathname: window.location.pathname })
    }
    window.addEventListener('scroll', save, { passive: true, capture: true })
    window.addEventListener('pagehide', flush)
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('scroll', save, true)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('popstate', onPopState)
      flush()
    }
  }, [])

  useEffect(() => {
    const key = entryKey()
    if (!traversal || traversal.pathname !== pathname || traversal.key !== key || pendingKey.current !== key) return
    let observer: MutationObserver | undefined
    let frame = 0
    const restore = () => {
      observer?.disconnect()
      const main = document.querySelector('main')
      if (!main || main.querySelector('[aria-busy="true"]')) {
        observer = new MutationObserver(restore)
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] })
        return
      }
      frame = requestAnimationFrame(() => {
        if (entryKey() !== key) return
        try {
          const saved = sessionStorage.getItem(storageKey(key))
          if (saved !== null) window.scrollTo({ top: Number(saved), behavior: 'instant' })
          document.querySelectorAll<HTMLElement>('[data-afterlight-scroll-region]').forEach(region => {
            const name = region.dataset.afterlightScrollRegion
            const horizontal = name ? sessionStorage.getItem(`afterlight:hscroll:${key}:${name}`) : null
            if (horizontal !== null) region.scrollLeft = Number(horizontal)
          })
        } catch { /* Storage may be unavailable. */ }
        finally { pendingKey.current = null }
      })
    }
    restore()
    return () => { observer?.disconnect(); cancelAnimationFrame(frame) }
  }, [pathname, traversal])

  return null
}
