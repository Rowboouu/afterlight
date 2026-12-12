import { FatalError, RetryableError, sleep } from 'workflow'
import {
  createSummaryAccumulator,
  parseSummaryPage,
  summaryFeedUrl,
  summaryPageDelayMs,
  summaryPageSize,
  summaryRetryDelay,
  type SummaryPage,
} from '../providers/anikoto-summary-feed'
import { takeHostedAnikotoRequestSlot } from './anikoto'
import { hostedAdmin } from './admin'
import { readBoundedJson } from '../bounded-upstream'

const requestTimeoutMs = 12_000
const maxPageResponseBytes = 512_000
const maxPageRetries = 5
const maxPages = 500
const slotRetryDelayMs = 25_000
const runLimitMs = 20 * 60_000

type SyncRow = { mal_id: number; sub_count: number | null; dub_count: number | null }

async function beginSync(runId: string): Promise<number | null> {
  'use step'
  const now = Date.now()
  const { data, error } = await hostedAdmin().rpc('begin_anikoto_cron_sync', {
    p_run_id: runId,
    p_now: now,
  })
  if (error) throw error
  return data === true ? now + runLimitMs : null
}

async function fetchSummaryPage(pageNumber: number, deadline: number): Promise<SummaryPage> {
  'use step'
  if (Date.now() >= deadline) throw new FatalError('Anikoto summary sync exceeded its time limit')
  if (!(await takeHostedAnikotoRequestSlot())) {
    throw new RetryableError('Anikoto shared request limit reached', { retryAfter: slotRetryDelayMs })
  }

  const url = new URL(summaryFeedUrl)
  url.searchParams.set('page', String(pageNumber))
  url.searchParams.set('per_page', String(summaryPageSize))
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    })
  } catch {
    throw new RetryableError(`Unable to fetch Anikoto summary page ${pageNumber}`, { retryAfter: 2_000 })
  }

  if (response.ok) {
    try {
      return parseSummaryPage(await readBoundedJson(response, maxPageResponseBytes, 'Anikoto summary response too large or invalid'), pageNumber)
    } catch {
      throw new FatalError(`Anikoto summary page ${pageNumber} was invalid`)
    }
  }

  if ([408, 425, 429, 500, 502, 503, 504].includes(response.status)) {
    const delay = summaryRetryDelay(response, 0)
    if (Date.now() + delay >= deadline) throw new FatalError('Anikoto requested a retry beyond the sync deadline')
    throw new RetryableError(`Anikoto returned HTTP ${response.status} for page ${pageNumber}`, { retryAfter: delay })
  }
  throw new FatalError(`Anikoto returned HTTP ${response.status} for page ${pageNumber}`)
}
fetchSummaryPage.maxRetries = maxPageRetries

async function finishSync(runId: string, rows: SyncRow[]): Promise<boolean> {
  'use step'
  const { data, error } = await hostedAdmin().rpc('finish_anikoto_cron_sync', {
    p_run_id: runId,
    p_rows: rows,
    p_finished_at: Date.now(),
  })
  if (error) throw error
  return data === true
}

async function releaseSync(runId: string): Promise<void> {
  'use step'
  const { error } = await hostedAdmin().rpc('release_anikoto_cron_sync', { p_run_id: runId })
  if (error) throw error
}

/** Fetch and atomically publish one complete Anikoto summary catalog. */
export async function runAnikotoCron(runId: string): Promise<{ published: boolean; rows: number }> {
  'use workflow'
  if (!runId || runId.length > 200) throw new Error('A valid workflow run ID is required')

  const deadline = await beginSync(runId)
  if (deadline === null) return { published: false, rows: 0 }

  try {
    const accumulator = createSummaryAccumulator()
    let totalPages = 1
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      const page = await fetchSummaryPage(pageNumber, deadline)
      if (pageNumber === 1) {
        totalPages = page.pagination.total_pages
        if (totalPages > maxPages) throw new Error(`Anikoto catalog exceeds the ${maxPages}-page safety limit`)
      }
      accumulator.addPage(page)
      if (pageNumber < totalPages) await sleep(summaryPageDelayMs)
    }

    if (accumulator.rows.size === 0) throw new Error('Refusing to publish an empty Anikoto summary')
    const rows = [...accumulator.rows.entries()].map(([malId, counts]) => ({
      mal_id: malId,
      sub_count: counts.sub,
      dub_count: counts.dub,
    }))
    const published = await finishSync(runId, rows)
    if (!published) throw new Error('Anikoto sync lease was lost or a fresher snapshot already exists')
    return { published: true, rows: rows.length }
  } catch (error) {
    try { await releaseSync(runId) } catch { /* The database lease expires if it cannot be released. */ }
    throw error
  }
}
