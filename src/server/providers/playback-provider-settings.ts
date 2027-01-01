import 'server-only'
import { hostedAdmin } from '../hosted/admin'
import { hostedMode } from '../hosted/config'
import { sqlite } from '../library/db'

type HostedSettingRow = { anivexa_enabled: boolean; disabled_providers: string[] | null }

function sparseSettings(row: HostedSettingRow | null): Record<string, boolean> {
  const settings: Record<string, boolean> = { anivexa: row?.anivexa_enabled === true }
  for (const id of row?.disabled_providers ?? []) {
    if (typeof id === 'string' && id !== 'anivexa') settings[id] = false
  }
  return settings
}

function readLocalSettings() {
  const row = sqlite.prepare(`SELECT
    (SELECT anivexa_enabled FROM playback_provider_settings WHERE id = 1) AS anivexa_enabled,
    (SELECT json_group_array(provider_id) FROM playback_provider_disabled) AS disabled_json`).get() as {
    anivexa_enabled: number | null; disabled_json: string;
  }
  return sparseSettings({ anivexa_enabled: row.anivexa_enabled === 1, disabled_providers: JSON.parse(row.disabled_json) as string[] })
}

export async function readPlaybackProviderSettings(): Promise<Record<string, boolean>> {
  if (hostedMode()) {
    const { data, error } = await hostedAdmin()
      .from('playback_provider_settings')
      .select('anivexa_enabled,disabled_providers')
      .eq('id', 1)
      .abortSignal(AbortSignal.timeout(2_000))
      .maybeSingle()
    if (error) throw error
    return sparseSettings(data as HostedSettingRow | null)
  }

  return readLocalSettings()
}

export async function writePlaybackProviderSetting(
  id: string,
  enabled: boolean,
  eligibleIds: readonly string[],
): Promise<Record<string, boolean> | null> {
  const validId = /^[a-z][a-z0-9-]{0,99}$/
  if (!validId.test(id)) throw new TypeError('Invalid playback provider id.')
  if (typeof enabled !== 'boolean') throw new TypeError('Playback provider enabled must be a boolean.')
  if (!eligibleIds.length || eligibleIds.length > 100 || eligibleIds.some(providerId => !validId.test(providerId)) || new Set(eligibleIds).size !== eligibleIds.length || (enabled && !eligibleIds.includes(id))) {
    throw new TypeError('Invalid eligible playback provider ids.')
  }

  if (hostedMode()) {
    const { data, error } = await hostedAdmin().rpc('set_playback_provider_enabled', {
      p_provider_id: id,
      p_enabled: enabled,
      p_eligible_ids: [...eligibleIds],
    })
    if (error) throw error
    const result = data as HostedSettingRow | null
    return result ? sparseSettings(result) : null
  }

  sqlite.exec('BEGIN IMMEDIATE')
  try {
    const settings = readLocalSettings()
    if (id !== 'anivexa' && enabled) delete settings[id]
    else settings[id] = enabled
    if (!eligibleIds.some(providerId => settings[providerId] !== false)) {
      sqlite.exec('ROLLBACK')
      return null
    }

    if (id === 'anivexa') {
      sqlite.prepare(`INSERT INTO playback_provider_settings (id, anivexa_enabled) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET anivexa_enabled = excluded.anivexa_enabled`).run(enabled ? 1 : 0)
    } else if (enabled) {
      sqlite.prepare('DELETE FROM playback_provider_disabled WHERE provider_id = ?').run(id)
    } else {
      sqlite.prepare('INSERT INTO playback_provider_disabled (provider_id) VALUES (?) ON CONFLICT(provider_id) DO NOTHING').run(id)
    }
    sqlite.exec('COMMIT')
    return settings
  } catch (error) {
    sqlite.exec('ROLLBACK')
    throw error
  }
}
