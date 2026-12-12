import type { Metadata } from "next"
import Link from "next/link"
import { cookies, headers } from "next/headers"
import { Navigation } from "@/components/navigation"
import { NavigationRestoration } from "@/components/navigation-restoration"
import { hostedMode } from "@/server/hosted/config"
import { isAvatarId, profileAvatarCookie } from "@/lib/profile"
import { defaultTheme, themeBootstrap } from "@/lib/theme"
import { browserNonceHeader } from "@/server/browser-policy"
import "./globals.css"

export const metadata: Metadata = {
  title: { default: "Afterlight — Anime for the evening", template: "%s · Afterlight" },
  description: "Discover anime and watch your own collection in a private, local library.",
  icons: { icon: { url: "/afterlight.png", type: "image/png" } },
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const jar = await cookies()
  const nonce = (await headers()).get(browserNonceHeader) ?? undefined
  const hosted = hostedMode()
  const avatar = jar.get(profileAvatarCookie)?.value
  return (
    <html lang="en" data-theme={defaultTheme} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body>
        <Navigation hosted={hosted} avatarId={hosted && isAvatarId(avatar) ? avatar : null} />
        <NavigationRestoration />
        {children}
        <footer className="site-footer">
          <Link className="brand" href="/">Afterlight</Link>
          <div><Link href="/anime/-1">Open film</Link><Link href="/settings">Media settings</Link></div>
          <span>Catalog by AniList and Jikan</span>
        </footer>
      </body>
    </html>
  )
}
