import assert from "node:assert/strict"
import test from "node:test"
import { readBoundedJson } from "../src/server/bounded-upstream.ts"

test("upstream JSON enforces its byte limit before buffering the whole body", async () => {
  const bytes = new TextEncoder().encode('{"title":"日本語"}')
  const chunks = [bytes.slice(0, 12), bytes.slice(12)]
  const stream = new ReadableStream({
    pull(controller) {
      if (chunks.length) controller.enqueue(chunks.shift())
      else controller.close()
    },
  })
  assert.deepEqual(await readBoundedJson(new Response(stream), bytes.length, "invalid body"), { title: "日本語" })

  let cancelled = false
  const oversized = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(4)) },
    cancel() { cancelled = true },
  })
  await assert.rejects(readBoundedJson(new Response(oversized), 6, "invalid body"), /invalid body/)
  assert.equal(cancelled, true)
})
