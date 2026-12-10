"use client"

import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Bookmark, CircleUserRound, Compass, House, Search, Settings } from "lucide-react"
import { profileAvatars, type AvatarId } from "@/lib/profile"

const destinations = [
  { href: "/", label: "Home", icon: House },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/library", label: "My library", icon: Bookmark },
]

export function Navigation({ hosted, avatarId }: { hosted: boolean; avatarId: AvatarId | null }) {
  const pathname = usePathname()
  const avatar = profileAvatars.find(option => option.id === avatarId)
  const authPage = pathname === "/sign-in" || pathname === "/forgot-password"
  const links = destinations.map(({ href, label, icon: Icon }) => (
    <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
      <Icon size={19} aria-hidden="true" /><span>{label}</span>
    </Link>
  ))
  return <>
    <header className="site-header">
      <Link className="brand" href="/" aria-label="Afterlight home">
        <span className="brand-mark" aria-hidden="true"><span /></span>
        Afterlight
      </Link>
      <nav className="primary-nav" aria-label="Main navigation">{links}</nav>
      <div className="header-actions">
        <Link className="header-action header-action--search" href="/discover" aria-label="Search anime"><Search size={21} /></Link>
        <Link className="header-action" href="/settings" aria-label="Settings" aria-current={pathname === "/settings" ? "page" : undefined}><Settings size={20} /></Link>
        {hosted && !authPage && (
          <Link className="header-action" href="/profile" aria-label="Profile" aria-current={pathname === "/profile" ? "page" : undefined}>
            {avatar ? <Image src={avatar.src} width={26} height={26} className="size-[26px] rounded-full object-cover" alt="" unoptimized /> : <CircleUserRound size={20} aria-hidden="true" />}
          </Link>
        )}
      </div>
    </header>
    {!authPage && <nav className="mobile-nav" aria-label="Main navigation">{links}</nav>}
  </>
}
