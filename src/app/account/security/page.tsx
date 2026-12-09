import { notFound, redirect } from "next/navigation"
import { hostedMode } from "@/server/hosted/config"

export const metadata = { title: "Sign-in settings | Afterlight" }

export default async function AccountSecurityPage({ searchParams }: {
  searchParams: Promise<{ error?: string; saved?: string; recovery?: string; section?: string }>
}) {
  if (!hostedMode()) notFound()
  const params = await searchParams
  const target = new URL("/profile", "http://local")
  for (const key of ["saved", "error", "recovery", "section"] as const) {
    const value = params[key]
    if (value) target.searchParams.set(key, value)
  }
  const passwordError = ["mismatch", "length", "weak", "same", "session"].includes(params.error ?? "")
  const anchor = params.recovery === "1" || params.saved === "password" || passwordError || params.section === "password"
    ? "password"
    : "username"
  target.hash = anchor
  redirect(`${target.pathname}${target.search}${target.hash}`)
}
