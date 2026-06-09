/**
 * Wave-0 RED stubs for ListDetail component.
 *
 * Covers D-07: optimistic update — the editing member's change shows instantly,
 * then reconciles against the server (rollback on rejection).
 *
 * Downstream plans implement the actual ListDetail.tsx component.
 *
 * Run: pnpm --filter @familysync/pwa test
 */

import { describe, it } from 'vitest'

describe('ListDetail — D-07 optimistic update + rollback', () => {
  it.todo('checking an item immediately updates the UI before server responds')
  it.todo('unchecking an item immediately updates the UI before server responds')
  it.todo('rolls back the checked state if the server PATCH returns an error')
  it.todo('adding an item shows it in the list immediately (optimistic insert)')
  it.todo('removes the optimistically-added item if the server POST returns an error')
  it.todo('completed items sink to the "completed" section at the bottom (D-05)')
})
