import "server-only"
import { isAvatarId, type Profile } from "@/lib/profile"

export const defaultProfile: Profile = { displayName: "", avatarId: null }

export function validateProfile(value: unknown): Profile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some(key => key !== "displayName" && key !== "avatarId")) return null
  if (typeof candidate.displayName !== "string") return null
  const displayName = candidate.displayName.trim()
  if (displayName.length > 40 || /[\u0000-\u001f\u007f-\u009f]/u.test(displayName)) return null
  const avatarId = candidate.avatarId
  if (avatarId !== null && !isAvatarId(avatarId)) return null
  return { displayName, avatarId }
}

export function readProfile(metadata: unknown): Profile {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return { ...defaultProfile }
  const profile = (metadata as Record<string, unknown>).afterlight_profile
  return validateProfile(profile) ?? { ...defaultProfile }
}
