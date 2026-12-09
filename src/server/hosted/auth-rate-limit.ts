import "server-only"
import { createHmac } from "node:crypto"
import { isIP } from "node:net"
import { hostedAdmin, hostedAdminKey } from "./admin"

export async function takeAuthRequestSlot(request: Request, action: "sign-in" | "password-reset"): Promise<boolean> {
  const key = hostedAdminKey()
  if (!key) throw new Error("Hosted authentication rate limits require a Supabase server key.")

  // Vercel supplies this header. In loopback mode, ignore client-provided forwarding headers.
  const forwarded = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() ?? "" : ""
  const client = isIP(forwarded) ? forwarded : process.env.VERCEL === "1" ? "unknown" : "loopback"
  const hash = createHmac("sha256", key).update("afterlight-auth-rate-limit:").update(client).digest("hex")
  const { data, error } = await hostedAdmin().rpc("take_auth_request_slot", { p_action: action, p_client_hash: hash })
  if (error || typeof data !== "boolean") {
    console.error("Auth rate limit lookup failed.", error?.code ?? typeof data)
    throw new Error("The authentication rate limit is unavailable.")
  }
  return data
}
