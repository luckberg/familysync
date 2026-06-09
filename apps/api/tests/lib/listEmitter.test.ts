/**
 * Wave-0 RED stubs for listEmitter (in-memory EventEmitter fan-out).
 *
 * Covers D-04: SSE fan-out MUST be scoped to who can see a list.
 * These are pure-unit tests — no DB or HTTP server needed.
 *
 * Downstream plans implement the actual listEmitter.ts module that these stubs test.
 *
 * Run: pnpm --filter @familysync/api test
 */

import { describe, it } from 'vitest'

describe('listEmitter — scoped fan-out correctness (D-04)', () => {
  it.todo('publishListEvent emits only to subscribers for the matching listId')
  it.todo('publishListEvent does NOT emit to subscribers for a different listId')
  it.todo('subscribeListEvents returns an unsubscribe function that stops future events')
  it.todo('unsubscribed handler is not called after unsubscribe()')
  it.todo('multiple subscribers for the same listId all receive the event')
  it.todo('emitter handles 100+ concurrent subscribers without error (D-18 scale check)')
})
