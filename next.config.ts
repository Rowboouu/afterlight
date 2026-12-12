import type { NextConfig } from "next"
import { withWorkflow } from "workflow/next"

const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingExcludes: {
    "/*": ["./.env*", "./data/**/*", "./**/*.sqlite", "./**/*.sqlite-shm", "./**/*.sqlite-wal"],
  },
  images: {
    maximumRedirects: 0,
    remotePatterns: [
      { protocol: "https", hostname: "s4.anilist.co" },
      { protocol: "https", hostname: "cdn.myanimelist.net" },
      { protocol: "https", hostname: "cdn.anipixcdn.co", port: "", pathname: "/thumbnail/*", search: "" },
      { protocol: "https", hostname: "img1.ak.crunchyroll.com", port: "", pathname: "/i/**" },
      { protocol: "https", hostname: "i.ytimg.com", port: "", pathname: "/vi/*/mqdefault.jpg", search: "" },
      { protocol: "https", hostname: "artworks.thetvdb.com", port: "", pathname: "/banners/episodes/**", search: "" },
      { protocol: "https", hostname: "artworks.thetvdb.com", port: "", pathname: "/banners/v4/episode/**", search: "" },
    ],
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        {
          key: "Content-Security-Policy",
          value: "base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; frame-src https://www.youtube.com https://megaplay.buzz https://flixcloud.cc",
        },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }]
  },
}
export default withWorkflow(config)
