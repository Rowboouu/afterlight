export function isAnimeId(id: number) {
  return Number.isSafeInteger(id) && (id > 0 || id >= -3 && id <= -1)
}
