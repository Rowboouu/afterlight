import { NextResponse } from 'next/server'
import { hostedMode } from '@/server/hosted/config'
import { getHostedInvitationAdmin } from '@/server/hosted/invitations'
import { localWrite, sameOriginWrite } from '@/server/local-request'
import { providerControls } from '@/server/providers'
import { writePlaybackProviderSetting } from '@/server/providers/playback-provider-settings'

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

export async function PUT(request: Request) {
  const hosted = hostedMode()
  if (hosted) {
    if (!sameOriginWrite(request) || !(await getHostedInvitationAdmin())) return failure(403, 'Administrator access is required.')
  } else if (!localWrite(request)) {
    return failure(403, 'Local owner access is required.')
  }

  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > 1024) return failure(400, 'Invalid provider setting.')
  let body: unknown
  try {
    if (!request.body) return failure(400, 'Invalid provider setting.')
    const reader = request.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > 1024) { await reader.cancel(); return failure(400, 'Invalid provider setting.') }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    body = JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch { return failure(400, 'Invalid provider setting.') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, 'Invalid provider setting.')
  const payload = body as Record<string, unknown>
  const legacy = !Object.hasOwn(payload, 'id') && typeof payload.anivexaEnabled === 'boolean'
  const enabled = legacy ? payload.anivexaEnabled : payload.enabled
  const providers = providerControls()
  const provider = providers.find(({ id }) => id === (legacy ? 'anivexa' : payload.id))
  if (!provider || typeof enabled !== 'boolean') return failure(400, 'Choose a playback provider and supply its enabled state.')
  if (enabled && !provider.configured) return failure(400, `Configure ${provider.label} before enabling it.`)

  try {
    const configuredIds = providers.filter(item => item.configured).map(item => item.id)
    const settings = await writePlaybackProviderSetting(provider.id, enabled, configuredIds)
    if (!settings) return failure(409, 'Keep at least one configured playback provider enabled.')
    return NextResponse.json(legacy ? { anivexaEnabled: settings.anivexa } : { providers: providerControls(settings) })
  } catch {
    return failure(500, 'Could not save the playback provider setting.')
  }
}
