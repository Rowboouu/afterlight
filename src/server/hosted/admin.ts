import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let client: SupabaseClient | undefined

export function hostedAdminKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
}

export function hostedAdmin(): SupabaseClient {
  if (client) return client
  const { NEXT_PUBLIC_SUPABASE_URL } = process.env
  const url = NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = hostedAdminKey()
  if (!url || !key) throw new Error('Hosted mode requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)')
  client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return client
}
