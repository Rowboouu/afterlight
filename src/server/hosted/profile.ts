import "server-only"
import { isAvatarId, type Profile } from "@/lib/profile"

export const defaultProfile: Profile = { avatarId: null }

export function validateProfile(value: unknown): Profile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some(key => key !== "avatarId")) return null
  const avatarId = candidate.avatarId
  if (avatarId !== null && !isAvatarId(avatarId)) return null
  return { avatarId }
}

export function readProfile(metadata: unknown): Profile {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return { ...defaultProfile }
  const profile = (metadata as Record<string, unknown>).afterlight_profile
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return { ...defaultProfile }
  const avatarId = (profile as Record<string, unknown>).avatarId
  return avatarId === null || isAvatarId(avatarId) ? { avatarId } : { ...defaultProfile }
}
