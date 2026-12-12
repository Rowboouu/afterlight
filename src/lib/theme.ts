export type Theme = "dark" | "light" | "system"
export const defaultTheme: Theme = "dark"

const storageKey = "afterlight:theme"
const themeChange = "afterlight:theme-change"
const colorScheme = "(prefers-color-scheme: light)"
let revision = 0
let saveQueue: Promise<void> = Promise.resolve()

/** Runs in the document head before paint. The cookie is read only for migration. */
export const themeBootstrap = `(() => {
  try {
    const key = "${storageKey}"
    const stored = localStorage.getItem(key)
    const legacy = document.cookie.match(/(?:^|;\\s*)theme=(dark|light|system)(?:;|$)/)
    if (stored === "dark" || stored === "light" || stored === "system") {
      document.documentElement.dataset.theme = stored
    } else if (legacy) {
      document.documentElement.dataset.theme = legacy[1]
      document.documentElement.dataset.themeMigrated = "true"
      localStorage.setItem(key, legacy[1])
    }
    if (legacy) document.cookie = "theme=; Path=/; Max-Age=0; SameSite=Lax"
  } catch { /* The document already defaults to dark. */ }
})()`

export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light" || value === "system"
}

export function readTheme(): Theme {
  const theme = document.documentElement.dataset.theme
  return isTheme(theme) ? theme : defaultTheme
}

function hasStoredTheme() {
  if (document.documentElement.dataset.themeMigrated === "true") return true
  try {
    return isTheme(window.localStorage.getItem(storageKey))
  } catch { return false }
}

export function applyTheme(theme: Theme, syncAccount = false) {
  revision += 1
  document.documentElement.dataset.theme = theme
  delete document.documentElement.dataset.themeMigrated
  try { window.localStorage.setItem(storageKey, theme) } catch { /* Keep this tab usable without storage. */ }
  window.dispatchEvent(new Event(themeChange))
  if (syncAccount) {
    saveQueue = saveQueue.then(async () => {
      await fetch("/api/store/theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme }),
        keepalive: true,
      })
    }).catch(() => undefined)
  }
}

export async function restoreAccountTheme(signal: AbortSignal) {
  if (hasStoredTheme()) return
  const startRevision = revision
  try {
    const response = await fetch("/api/store/theme", { signal })
    if (!response.ok) return
    const saved: { theme?: unknown } | null = await response.json()
    if (!signal.aborted && revision === startRevision && !hasStoredTheme() && isTheme(saved?.theme)) {
      applyTheme(saved.theme)
    }
  } catch { /* The browser theme remains usable if account settings are unavailable. */ }
}

export function isLightTheme() {
  const theme = readTheme()
  return theme === "light" || (theme === "system" && window.matchMedia(colorScheme).matches)
}

export function subscribeTheme(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return
    try {
      if (event.storageArea !== window.localStorage) return
    } catch { return }
    revision += 1
    document.documentElement.dataset.theme = isTheme(event.newValue) ? event.newValue : defaultTheme
    delete document.documentElement.dataset.themeMigrated
    listener()
  }
  window.addEventListener(themeChange, listener)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(themeChange, listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function subscribeEffectiveTheme(listener: () => void) {
  const unsubscribe = subscribeTheme(listener)
  const system = window.matchMedia(colorScheme)
  system.addEventListener("change", listener)
  return () => {
    unsubscribe()
    system.removeEventListener("change", listener)
  }
}
