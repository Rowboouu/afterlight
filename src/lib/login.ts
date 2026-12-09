export const accountSecurityPath = "/account/security"
export const minimumPasswordLength = 15

export function loginUsername(value: unknown): string | null {
  if (typeof value !== "string") return null
  const username = value.trim()
  return /^[a-zA-Z0-9_]{3,30}$/.test(username) ? username.toLowerCase() : null
}

export function loginEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}
