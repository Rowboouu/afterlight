import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const fixtureCatalog = `
  export async function getAnimeIdentity() {
    return { titles: ['Fixture ReAnime Title'] }
  }
  export async function getAnime() { return null }
`

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../catalog.ts' && context.parentURL?.endsWith('/src/server/providers/community-wrapper.ts')) {
      return {
        url: 'data:text/javascript,' + encodeURIComponent(fixtureCatalog),
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

import { cachedCommunityEpisodes, communityWrapperProviders } from '../src/server/providers/community-wrapper.ts'

const [consumet] = communityWrapperProviders
const anime = { id: 101 }
const fixtureSecret = 'a'.repeat(64)

function configure(t, overrides = {}) {
  const settings = {
    AFTERLIGHT_MODE: 'local',
    VERCEL: '0',
    AFTERLIGHT_CONSUMET_ORIGIN: 'http://127.0.0.1:3100',
    AFTERLIGHT_CONSUMET_CATALOG: 'reanime',
    AFTERLIGHT_CONSUMET_REANIME_EMBEDS: '1',
    AFTERLIGHT_CONSUMET_EPISODES: '{"101":{"1":"fixture-series/episode/1","2":"../watch/episode/2"}}',
    AFTERLIGHT_STREAM_HOSTS: 'flixcloud.cc',
    CONSUMET_API_SECRET: fixtureSecret,
    ...overrides,
  }
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

test('ReAnime mode ignores manually configured episode mappings', async t => {
  configure(t)
  assert.equal(consumet.match(anime), true)
  assert.deepEqual(cachedCommunityEpisodes(anime.id), [])
})

test('ReAnime discovers its own slug and verifies episodes before resolving embeds', async t => {
  configure(t, {
    AFTERLIGHT_CONSUMET_EPISODES: '{"101":{"1":"manual-series/episode/1"}}',
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    if (url.origin === 'https://reanime.cz' && url.pathname === '/api/v1/search') {
      assert.equal(url.searchParams.get('q'), 'Fixture ReAnime Title')
      assert.equal(new Headers(options.headers).has('authorization'), false)
      return Response.json({ results: [{ anime_id: 'fixture-series', anilist_id: 101, can_watch: false }] })
    }
    if (url.origin === 'https://reanime.cz' && url.pathname === '/api/v1/anime/fixture-series/episodes') {
      assert.equal(new Headers(options.headers).has('authorization'), false)
      return Response.json({ data: [{ episode_number: 1 }, { episode_number: 3 }] })
    }
    assert.equal(url.href, 'http://127.0.0.1:3100/anime/reanime/servers/fixture-series/episode/3')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, `Bearer ${fixtureSecret}`)
    return Response.json([
      { name: 'HD-1', url: 'https://flixcloud.cc/e/test-three?v=3' },
      { name: 'Duplicate', url: 'https://flixcloud.cc/e/test-three?v=3' },
      { name: 'Other host', url: 'https://outside.example/e/test-three' },
    ])
  })

  assert.deepEqual(await consumet.episodes(anime), [1, 3])
  assert.deepEqual(cachedCommunityEpisodes(anime.id), [1, 3])
  assert.deepEqual(await consumet.resolve(anime, 2), [])
  assert.equal(requests.some(({ url }) => url.pathname.endsWith('/episode/2')), false)
  const sources = await consumet.resolve(anime, 3)
  assert.deepEqual(sources.map(({ provider, type, url }) => [provider, type, url]), [
    ['consumet', 'embed', 'https://flixcloud.cc/e/test-three?v=3'],
  ])
  assert.equal(requests.filter(({ url }) => url.origin === 'https://reanime.cz').length, 2)
})

test('Consumet ReAnime enforces the embed host and reserves HTTP loopback for local mode', async t => {
  configure(t, { AFTERLIGHT_MODE: 'hosted' })
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))

  assert.equal(consumet.healthy(), false)
  process.env.AFTERLIGHT_CONSUMET_ORIGIN = 'https://wrapper.example'
  process.env.AFTERLIGHT_STREAM_HOSTS = 'media.example'
  assert.equal(consumet.healthy(), false)
  process.env.AFTERLIGHT_STREAM_HOSTS = 'flixcloud.cc'
  assert.equal(consumet.healthy(), true)
  assert.equal(upstream.mock.callCount(), 0)
})

test('the standard Consumet watch route remains available without the ReAnime embed setting', async t => {
  configure(t, {
    AFTERLIGHT_CONSUMET_ORIGIN: 'https://wrapper.example',
    AFTERLIGHT_CONSUMET_REANIME_EMBEDS: '0',
    AFTERLIGHT_STREAM_HOSTS: 'media.example',
  })
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.href, 'https://wrapper.example/anime/reanime/watch/fixture-series%2Fepisode%2F1')
    return Response.json({ sources: [{ url: 'https://media.example/test.m3u8', isM3U8: true }] })
  })

  const [source] = await consumet.resolve(anime, 1)
  assert.equal(source.type, 'hls')
  assert.equal(source.url, 'https://media.example/test.m3u8')
})

test('a malformed Consumet secret disables its requests and is never sent to HiAnime', async t => {
  configure(t, {
    CONSUMET_API_SECRET: fixtureSecret + '\n',
    AFTERLIGHT_HIANIME_ORIGIN: 'https://hianime.example',
    AFTERLIGHT_HIANIME_EPISODES: '{"101":{"1":"test-episode"}}',
    AFTERLIGHT_STREAM_HOSTS: 'flixcloud.cc,media.example',
  })
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://hianime.example')
    assert.equal(options.headers.Authorization, undefined)
    return Response.json({ success: true, data: { sources: [{ url: 'https://media.example/test.m3u8' }] } })
  })
  assert.equal(consumet.healthy(), false)
  assert.deepEqual(await consumet.resolve(anime, 1), [])
  assert.equal(upstream.mock.callCount(), 0)
  const [, hianime] = communityWrapperProviders
  const [source] = await hianime.resolve(anime, 1)
  assert.equal(source.type, 'hls')
  assert.equal(upstream.mock.callCount(), 1)
})
