/**
 * setupGuard.ts — Phase 12 setup-wizard lock gate.
 *
 * Exports: isSetupLocked() — returns true when the setup wizard has already been
 * completed and no further calls to the /api/setup/* surface should be accepted.
 *
 * Key constraint (D-10): NEVER cache the result at module level.
 * This function MUST be called fresh at the top of every /api/setup/* handler so
 * that a concurrent POST /api/setup/complete (Pitfall 8 / SETUP-04) is reflected
 * immediately on the next call — even if two requests arrive within the same
 * event-loop tick. The per-call freshness pattern mirrors db.select() in health.ts.
 *
 * Wave-0 stub (Plan 01): returns false (setup always appears incomplete).
 * Real implementation (Plan 02): reads app_config.setup_complete + checks
 * member_credentials + VAPID env (effective-config branch, D-10).
 */
export async function isSetupLocked(): Promise<boolean> {
  // STUB — Wave-0 placeholder. Real impl: Plan 02.
  // Re-evaluated fresh on every call — NEVER cache at module level (D-10).
  return false;
}
