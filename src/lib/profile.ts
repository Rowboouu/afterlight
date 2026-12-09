export const profileAvatars = [
  { id: "hitagi", label: "Hitagi Senjougahara", src: "/avatars/hitagi.webp" },
  { id: "frieren", label: "Frieren", src: "/avatars/frieren.webp" },
  { id: "spike", label: "Spike Spiegel", src: "/avatars/spike.webp" },
  { id: "gojo", label: "Satoru Gojo", src: "/avatars/gojo.webp" },
] as const

export type AvatarId = (typeof profileAvatars)[number]["id"]
export type Profile = { displayName: string; avatarId: AvatarId | null }
export const profileAvatarCookie = "afterlight-avatar"

export function isAvatarId(value: unknown): value is AvatarId {
  return profileAvatars.some(avatar => avatar.id === value)
}
