"use client"

import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"
import { Bookmark, CircleUserRound, Compass, House, LogOut, Settings } from "lucide-react"
import { profileAvatars, type AvatarId } from "@/lib/profile"
import { applyTheme, isLightTheme, restoreAccountTheme, subscribeEffectiveTheme } from "@/lib/theme"
import { HeaderSearch } from "./header-search"
import brandIcon from "../../public/afterlight.png"
import dayIcon from "../../public/afterlight-day.png"
import brandWordmark from "../../public/afterlight_text.png"

const destinations = [
  { href: "/", label: "Home", icon: House },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/library", label: "My library", icon: Bookmark },
]

function ProfileMenu({ avatarId, current }: { avatarId: AvatarId | null; current: boolean }) {
  const avatar = profileAvatars.find(option => option.id === avatarId)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const itemClass = "flex min-h-10 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left hover:bg-[var(--background)] focus-visible:outline-offset-[-2px]"

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  }, [open])

  return <div ref={root} className="relative" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (!open || event.key !== "Escape") return
    event.preventDefault()
    setOpen(false)
    trigger.current?.focus()
  }}>
    <button ref={trigger} className="header-action" type="button" aria-label="Profile" aria-expanded={open}
      aria-controls={id} onClick={() => setOpen(value => !value)}>
      {avatar ? <Image src={avatar.src} width={26} height={26} className="size-[26px] rounded-full object-cover" alt="" unoptimized /> : <CircleUserRound size={20} aria-hidden="true" />}
    </button>
    <div id={id} hidden={!open}
      className="absolute right-0 top-full mt-2 w-44 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 text-sm font-medium text-[var(--foreground)] shadow-xl">
      <Link className={itemClass} href="/profile" aria-current={current ? "page" : undefined} onClick={() => setOpen(false)}>
        <CircleUserRound size={17} aria-hidden="true" /> Profile Settings
      </Link>
      <form action="/auth/sign-out" method="post">
        <button type="submit" className={itemClass}>
          <LogOut size={17} aria-hidden="true" /> Sign Out
        </button>
      </form>
    </div>
  </div>
}

export function Navigation({ hosted, avatarId }: { hosted: boolean; avatarId: AvatarId | null }) {
  const pathname = usePathname()
  const authPage = pathname === "/sign-in" || pathname === "/forgot-password"
  const light = useSyncExternalStore(subscribeEffectiveTheme, isLightTheme, () => false)

  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!icon) return
    icon.setAttribute("href", light ? "/afterlight-day.png" : "/afterlight.png")
  }, [light, pathname])

  useEffect(() => {
    if (!hosted || authPage) return
    const controller = new AbortController()
    void restoreAccountTheme(controller.signal)
    return () => controller.abort()
  }, [hosted, authPage])

  function toggleTheme() {
    applyTheme(isLightTheme() ? "dark" : "light", hosted && !authPage)
  }

  const links = destinations.map(({ href, label, icon: Icon }) => (
    <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
      <Icon size={19} aria-hidden="true" /><span>{label}</span>
    </Link>
  ))
  return <>
    <header className="site-header">
      <div className="header-brand">
        <button type="button" className="brand-theme-toggle" aria-label="Light mode" aria-pressed={light}
          title={light ? "Switch to Dark mode" : "Switch to Light mode"} onClick={toggleTheme}>
          <Image src={brandIcon} className="brand-icon brand-icon--night" alt="" unoptimized />
          <span className="brand-icon brand-icon--day" aria-hidden="true"
            style={{ maskImage: `url("${dayIcon.src}")`, aspectRatio: dayIcon.width / dayIcon.height }} />
        </button>
        <Link className="brand" href="/" aria-label="Afterlight home">
          <Image src={brandWordmark} className="brand-wordmark" alt="" loading="eager" unoptimized />
        </Link>
      </div>
      <nav className="primary-nav" aria-label="Main navigation">{links}</nav>
      <div className="header-actions">
        <HeaderSearch key={`search:${pathname}`} onDiscover={pathname === "/discover"} />
        <Link className="header-action" href="/settings" aria-label="Settings" aria-current={pathname === "/settings" ? "page" : undefined}><Settings size={20} /></Link>
        {hosted && !authPage && (
          <ProfileMenu key={`profile:${pathname}`} avatarId={avatarId} current={pathname === "/profile"} />
        )}
      </div>
    </header>
    {!authPage && <nav className="mobile-nav" aria-label="Main navigation">{links}</nav>}
  </>
}
