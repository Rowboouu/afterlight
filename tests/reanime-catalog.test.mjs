import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cachedReanimeEpisodes, canDiscoverReanime, discoverReanime } from '../src/server/providers/reanime-catalog.ts'

test('ReAnime discovery only accepts exact numeric AniList IDs', async t => {
  const animeId = 741_230_101
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    return Response.json({ results: [{ anilist_id: String(animeId), anime_id: 'wrong-type', can_watch: true }] })
  })

  assert.equal(canDiscoverReanime(animeId), true)
  assert.equal(canDiscoverReanime(0), false)
  assert.equal(canDiscoverReanime(-1), false)
  assert.equal(canDiscoverReanime(1_000_000_000), false)
  assert.equal(canDiscoverReanime(1.5), false)
  assert.equal(await discoverReanime(animeId, async () => ['Fixture Exact ID']), null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].searchParams.get('q'), 'Fixture Exact ID')
})

test('ReAnime discovery rejects invalid slugs without requesting their episode path', async t => {
  const animeId = 741_230_102
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ results: [{ anilist_id: animeId, anime_id: '../unsafe', can_watch: true }] })
  })

  await assert.rejects(discoverReanime(animeId, async () => ['Fixture Invalid Slug']), /ReAnime catalog unavailable/)
  assert.equal(calls, 1)
})

test('ReAnime discovery returns deduplicated sorted episode numbers and caches successful results', async t => {
  const animeId = 741_230_103
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    if (url.pathname === '/api/v1/search') {
      return Response.json({ results: [{ anilist_id: animeId, anime_id: 'fixture-series', can_watch: false }] })
    }
    return Response.json({ data: [
      { episode_number: 4 },
      { episode_number: 2 },
      { episode_number: 4 },
      { episode_number: 0 },
      { episode_number: 1.5 },
      null,
      { episode_number: 1 },
    ] })
  })

  assert.deepEqual(await discoverReanime(animeId, async () => ['Fixture Episodes']), {
    slug: 'fixture-series',
    episodes: [1, 2, 4],
  })
  assert.deepEqual(cachedReanimeEpisodes(animeId), [1, 2, 4])
  assert.deepEqual(await discoverReanime(animeId, async () => { throw new Error('cache should be used') }), {
    slug: 'fixture-series',
    episodes: [1, 2, 4],
  })
  assert.equal(urls.length, 2)
  assert.equal(urls[1].pathname, '/api/v1/anime/fixture-series/episodes')
  assert.equal(urls[1].searchParams.get('limit'), '2000')
})

test('ReAnime discovery rejects malformed episode collections and coalesces concurrent lookups', { timeout: 1_000 }, async t => {
  const animeId = 741_230_104
  let calls = 0
  let releaseEpisodeResponse
  t.mock.method(globalThis, 'fetch', async url => {
    calls++
    if (url.pathname === '/api/v1/search') {
      return Response.json({ results: [{ anilist_id: animeId, anime_id: 'fixture-malformed', can_watch: true }] })
    }
    await new Promise(resolve => { releaseEpisodeResponse = resolve })
    return Response.json({ data: 'not-an-array' })
  })

  const titles = async () => ['Fixture Concurrent Lookup']
  const first = discoverReanime(animeId, titles)
  const second = discoverReanime(animeId, titles)
  while (!releaseEpisodeResponse) await new Promise(resolve => setImmediate(resolve))
  releaseEpisodeResponse()
  await assert.rejects(first, /ReAnime catalog unavailable/)
  await assert.rejects(second, /ReAnime catalog unavailable/)
  assert.equal(calls, 2)
  assert.deepEqual(cachedReanimeEpisodes(animeId), [])
})
