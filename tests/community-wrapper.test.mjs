import assert from 'node:assert/strict'
import { test } from 'node:test'
import { communityWrapperProviders } from '../src/server/providers/community-wrapper.ts'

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

test('Consumet ReAnime resolves allowlisted FlixCloud embeds through the server listing', async t => {
  configure(t)
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'http://127.0.0.1:3100/anime/reanime/servers/fixture-series/episode/1')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, `Bearer ${fixtureSecret}`)
    return Response.json([
      { name: 'HD-1', url: 'https://flixcloud.cc/e/test-one?v=1' },
      { name: 'Duplicate', url: 'https://flixcloud.cc/e/test-one?v=1' },
      { name: 'HD-1', url: 'https://flixcloud.cc/e/test-two?v=2' },
      { name: 'Foreign', url: 'https://outside.example/e/foreign' },
      { name: 'Invalid player', url: 'https://flixcloud.cc/watch/wrong' },
      { name: 'Invalid query', url: 'https://flixcloud.cc/e/wrong?id=1' },
    ])
  })

  assert.deepEqual(consumet.episodes(anime), [1])
  assert.deepEqual(await consumet.resolve(anime, 2), [])
  assert.equal(upstream.mock.callCount(), 0)
  const sources = await consumet.resolve(anime, 1)
  assert.equal(upstream.mock.callCount(), 1)
  assert.deepEqual(sources.map(({ label, provider, type, url, audio }) => [label, provider, type, url, audio]), [
    ['ReAnime (HD-1)', 'consumet', 'embed', 'https://flixcloud.cc/e/test-one?v=1', undefined],
    ['ReAnime (HD-1 2)', 'consumet', 'embed', 'https://flixcloud.cc/e/test-two?v=2', undefined],
  ])
})

test('Consumet ReAnime enforces the embed host and reserves HTTP loopback for local mode', async t => {
  configure(t, { AFTERLIGHT_MODE: 'hosted' })
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))

  assert.equal(consumet.healthy(), false)
  process.env.AFTERLIGHT_CONSUMET_ORIGIN = 'https://wrapper.example'
  process.env.AFTERLIGHT_STREAM_HOSTS = 'media.example'
  assert.equal(consumet.healthy(), false)
  assert.deepEqual(await consumet.resolve(anime, 1), [])
  assert.equal(upstream.mock.callCount(), 0)

  process.env.AFTERLIGHT_STREAM_HOSTS = 'flixcloud.cc'
  assert.equal(consumet.healthy(), true)
  assert.deepEqual(await consumet.resolve(anime, 1), [])
  assert.equal(upstream.mock.callCount(), 1)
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
