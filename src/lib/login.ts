export const accountSecurityPath = "/account/security"
export const minimumPasswordLength = 15
export const maximumPasswordBytes = 72
const passwordSymbols = "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~"

export const newPasswordMessages = {
  length: `Use at least ${minimumPasswordLength} characters and at most ${maximumPasswordBytes} bytes for your password.`,
  requirements: 'Include an uppercase letter, a lowercase letter, a number, and a symbol such as !, @, or #.',
}

export function passwordRequirements(password: string) {
  return {
    minimumLength: [...password].length >= minimumPasswordLength,
    maximumBytes: new TextEncoder().encode(password).length <= maximumPasswordBytes,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    digit: /[0-9]/.test(password),
    symbol: Array.from(passwordSymbols).some(symbol => password.includes(symbol)),
  }
}

export function newPasswordError(password: string): keyof typeof newPasswordMessages | null {
  const requirements = passwordRequirements(password)
  if (!requirements.minimumLength || !requirements.maximumBytes) return "length"
  if (!requirements.uppercase || !requirements.lowercase || !requirements.digit || !requirements.symbol) return "requirements"
  return null
}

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
