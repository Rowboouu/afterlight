import "server-only"
import { createServerClient, type CookieOptions } from "@supabase/ssr"
import type { SupabaseClient } from "@supabase/supabase-js"
import { cookies } from "next/headers"
import { supabaseConfig } from "./config"

export async function getHostedSession(): Promise<{ client: SupabaseClient; userId: string } | null> {
  const config = supabaseConfig()
  if (!config) return null
  const jar = await cookies()
  const client = createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values: { name: string; value: string; options: CookieOptions }[]) => {
        try { for (const { name, value, options } of values) jar.set(name, value, options) } catch { /* Server components cannot write cookies. */ }
      },
    },
  })
  const { data: { user }, error } = await client.auth.getUser()
  return !error && user ? { client, userId: user.id } : null
}

