import type { Source } from './contracts'

const sourceLabels: Record<string, string> = {
  '': 'Automatic',
  local: 'Local library',
  remote: 'AniKoto',
  official: 'Official YouTube',
  consumet: 'Consumet',
  anivexa: 'Anivexa',
}

export const defaultSourceSettingId = 'default-source'
export const defaultSourceSettingsHref = `/settings#${defaultSourceSettingId}`

export function isSourcePreference(value: unknown, hosted = false): value is string {
  return typeof value === 'string' && Object.hasOwn(sourceLabels, value) && (!hosted || value !== 'local')
}

export function sourcePreferenceLabel(id: string): string {
  return isSourcePreference(id) ? sourceLabels[id] : sourceLabels['']
}
type SourceSelection = {
  pendingProviders?: readonly string[]
  anikotoPending?: boolean
  anivexaPending?: boolean
  preferredUrls?: ReadonlySet<string>
}

export function defaultSourceIndex(
  sources: readonly Source[],
  failed: ReadonlySet<string>,
  preference: string,
  { pendingProviders, anikotoPending, anivexaPending, preferredUrls }: SourceSelection,
): number {
  if (preference) {
    const preferred = sources.findIndex(source => source.provider === preference && !failed.has(source.id))
    if (preferred >= 0) return preferred
    const equivalent = sources.findIndex(source => preferredUrls?.has(source.url) && !failed.has(source.id))
    if (equivalent >= 0) return equivalent
    if (pendingProviders?.includes(preference) || (preference === 'anivexa' && anivexaPending)) return -1
  }
  const first = sources.findIndex(source => !failed.has(source.id))
  return anikotoPending && sources[first]?.type === 'youtube' ? -1 : first
}
