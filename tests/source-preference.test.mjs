import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultSourceIndex } from '../src/lib/source-preference.ts'

const anikoto = { id: 'remote-1', provider: 'remote', type: 'embed', url: 'https://media.example/anikoto' }
const consumet = { id: 'consumet-1', provider: 'consumet', type: 'embed', url: 'https://media.example/consumet' }
const youtube = { id: 'official-1', provider: 'official', type: 'youtube', url: 'https://www.youtube.com/watch?v=example' }
const noFailures = new Set()

test('the player waits for the default provider and falls back when its lookup ends', () => {
  assert.equal(defaultSourceIndex([anikoto], noFailures, 'consumet', { pendingProviders: ['consumet'] }), -1)
  assert.equal(defaultSourceIndex([anikoto, consumet], noFailures, 'consumet', {}), 1)
  assert.equal(defaultSourceIndex([anikoto], noFailures, 'consumet', {}), 0)
  assert.equal(defaultSourceIndex([anikoto, consumet], new Set([consumet.id]), 'consumet', {}), 0)
})

test('deferred Anivexa can choose an identical URL already in the source list', () => {
  assert.equal(defaultSourceIndex([anikoto, consumet], noFailures, 'anivexa', { anivexaPending: true }), -1)
  assert.equal(defaultSourceIndex([anikoto, consumet], noFailures, 'anivexa', { preferredUrls: new Set([consumet.url]) }), 1)
  assert.equal(defaultSourceIndex([anikoto], noFailures, 'anivexa', {}), 0)
})

test('an explicit YouTube preference takes precedence while AniKoto is pending', () => {
  assert.equal(defaultSourceIndex([youtube], noFailures, 'official', { anikotoPending: true }), 0)
  assert.equal(defaultSourceIndex([youtube], noFailures, '', { anikotoPending: true }), -1)
  assert.equal(defaultSourceIndex([youtube], noFailures, '', {}), 0)
})
