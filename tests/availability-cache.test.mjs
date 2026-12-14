import assert from "node:assert/strict"
import test from "node:test"
import { setImmediate } from "node:timers/promises"
import { getAvailability, refreshAvailability, requestAvailability } from "../src/components/catalog/availability-cache.ts"

test("a detail check refreshes cached count badges and skips older in-flight results", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const expiresAt = Date.now() + 60 * 60_000
  const unrelated = { counts: { sub: 5, dub: 3 }, expiresAt, retryAt: 0 }
  let stored = JSON.stringify({
    "12:": { counts: { sub: 11, dub: 2 }, expiresAt, retryAt: 0 },
    "99:999": unrelated,
  })
  const previousWindow = globalThis.window
  globalThis.window = { localStorage: {
    getItem: () => stored,
    setItem: (_, value) => { stored = value },
  } }
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })

  const first = Promise.withResolvers()
  const updated = { sub: 12, dub: 2 }
  const fetchCounts = t.mock.method(globalThis, "fetch", async () => first.promise)

  requestAvailability(12)
  requestAvailability(12, 345)
  t.mock.timers.tick(35)
  assert.equal(fetchCounts.mock.callCount(), 1)

  refreshAvailability(12, 345)
  assert.deepEqual(getAvailability(12), { sub: 11, dub: 2 })
  first.resolve({ ok: true, json: async () => ({ counts: { 12: { sub: 10, dub: 2 } }, expiresAt }) })
  await setImmediate()
  assert.equal(getAvailability(12, 345), undefined)

  fetchCounts.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ counts: { 12: updated }, expiresAt }) }))
  t.mock.timers.tick(35)
  await setImmediate()
  assert.equal(fetchCounts.mock.callCount(), 2)
  assert.equal(fetchCounts.mock.calls[1].arguments[0], "/api/availability?ids=12:345")
  assert.deepEqual(getAvailability(12), updated)
  assert.deepEqual(getAvailability(12, 345), updated)
  assert.deepEqual(JSON.parse(stored)["99:999"], unrelated)
})
