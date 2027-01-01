export function isAnimeId(id: number) {
  // Retired bundled films can still appear in saved library and watch-history entries.
  return Number.isSafeInteger(id) && (id > 0 || id >= -3 && id <= -1)
}
