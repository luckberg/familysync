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
 * Two-branch lock logic (D-10):
 *   1. Explicit: app_config.setup_complete === 'true'  (unconditional — lock once written)
 *   2. Effective: a member_credentials row exists AND VAPID_PRIVATE_KEY + VAPID_PUBLIC_KEY env set
 *      EXCEPT when an unclaimed local wizard user exists (oidcIss IS NULL, claimed=false),
 *      which means the wizard is still in-progress and /complete has not yet run.
 *
 * Real implementation (Plan 02): reads app_config.setup_complete + checks
 * member_credentials + VAPID env (effective-config branch, D-10).
 *
 * CR-01 fix: the effective-config branch must not fire while the wizard is in-progress.
 * After POST /credential writes a member_credentials row but before POST /complete writes
 * setup_complete, any production container with VAPID env set would have the effective-config
 * branch return true, permanently blocking /complete. The unclaimed-user sentinel prevents this:
 *   - During wizard (credential written, /complete not yet called): unclaimed user exists → false
 *   - After /complete: setup_complete='true' → Check 1 locks (unconditional)
 *   - Post-setup first OIDC login: first-login-claims sets claimed=true → no unclaimed user →
 *     effective-config branch fires correctly for legacy-recovery (no setup_complete key) instances
 *   - Env-only configured instance (no wizard): no wizard-created unclaimed user →
 *     effective-config lock fires as expected
 */

import { db } from '../db/client.js';
import { appConfig, memberCredentials, users } from '../db/schema.js';
import { eq, isNull, and } from 'drizzle-orm';

/** Returns true if the wizard is already locked. Re-evaluated fresh — NEVER cache at module level. */
export async function isSetupLocked(): Promise<boolean> {
  // Check 1: explicit setup_complete flag in app_config (unconditional — always locks once written)
  const [flagRow] = await db
    .select({ value: appConfig.value })
    .from(appConfig)
    .where(eq(appConfig.key, 'setup_complete'))
    .limit(1);
  if (flagRow?.value === 'true') return true;

  // Check 2: effective-config (legacy recovery for pre-Phase-12 instances that have no
  // setup_complete key but are fully configured). Only applies when the wizard is NOT
  // in-progress. An unclaimed local user (oidcIss IS NULL, claimed=false) is the definitive
  // "wizard still in-progress" signal: /credential creates it before /complete is called,
  // and first-login-claims sets claimed=true after the first OIDC login post-setup.
  const [unclaimedRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNull(users.oidcIss), eq(users.claimed, false)))
    .limit(1);
  if (unclaimedRow) return false; // wizard in-progress — never effective-lock

  const [credRow] = await db.select({ id: memberCredentials.id }).from(memberCredentials).limit(1);
  const vapidPresent = !!process.env.VAPID_PRIVATE_KEY && !!process.env.VAPID_PUBLIC_KEY;
  return !!credRow && vapidPresent;
}
