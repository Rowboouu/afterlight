"use client"

import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Bookmark, CircleUserRound, Compass, House, Menu, Search, Settings, X } from "lucide-react"
import { profileAvatars, type AvatarId } from "@/lib/profile"
import { Button } from "@/components/ui/button"

const destinations = [
  { href: "/", label: "Home", icon: House },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/library", label: "My library", icon: Bookmark },
]

export function Navigation({ hosted, avatarId }: { hosted: boolean; avatarId: AvatarId | null }) {
  const pathname = usePathname()
  const [openPath, setOpenPath] = useState<string | null>(null)
  const open = openPath === pathname
  const avatar = profileAvatars.find(option => option.id === avatarId)
  return (
    <header className="site-header">
      <Link className="brand" href="/" onClick={() => setOpenPath(null)} aria-label="Afterlight home">
        <span className="brand-mark" aria-hidden="true"><span /></span>
        Afterlight
      </Link>
      <nav className={open ? "primary-nav nav-open" : "primary-nav"} id="primary-navigation" aria-label="Main navigation">
        {destinations.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} onClick={() => setOpenPath(null)}>
            <Icon size={17} aria-hidden="true" />{label}
          </Link>
        ))}
      </nav>
      <div className="header-actions">
        <Link className="header-action" href="/discover" aria-label="Search anime"><Search size={21} /></Link>
        <Link className="header-action" href="/settings" aria-label="Settings" aria-current={pathname === "/settings" ? "page" : undefined}><Settings size={20} /></Link>
        {hosted && pathname !== "/sign-in" && (
          <Link className="header-action" href="/profile" aria-label="Profile" aria-current={pathname === "/profile" ? "page" : undefined}>
            {avatar ? <Image src={avatar.src} width={26} height={26} className="size-[26px] rounded-full object-cover" alt="" unoptimized /> : <CircleUserRound size={20} aria-hidden="true" />}
          </Link>
        )}
        <Button className="menu-button" variant="ghost" size="icon" type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} aria-controls="primary-navigation" onClick={() => setOpenPath(open ? null : pathname)}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </Button>
      </div>
    </header>
  )
}
