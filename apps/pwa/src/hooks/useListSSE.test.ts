/**
 * Wave-0 RED stubs for useListSSE hook.
 *
 * Covers D-11: bounded (capped exponential) backoff before showing the
 * "disconnected / updates paused" indicator.
 *
 * Tests use a mock EventSource that simulates connect/disconnect scenarios.
 * Downstream plans implement the actual useListSSE.ts hook.
 *
 * Run: pnpm --filter @familysync/pwa test
 */

import { describe, it } from 'vitest'

describe('useListSSE — D-11 bounded backoff', () => {
  it.todo('starts connected when EventSource fires the open event')
  it.todo('attempts to reconnect with exponential backoff on error')
  it.todo('stops retrying after the configured max attempts and sets status to disconnected')
  it.todo('resets backoff counter on successful reconnect')
  it.todo('calls onMessage callback with parsed event data when a message arrives')
  it.todo('cleans up EventSource on unmount')
})
