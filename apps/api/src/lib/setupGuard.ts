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
 *   1. Explicit: app_config.setup_complete === 'true'
 *   2. Effective: a member_credentials row exists AND VAPID_PRIVATE_KEY + VAPID_PUBLIC_KEY env set
 *
 * Real implementation (Plan 02): reads app_config.setup_complete + checks
 * member_credentials + VAPID env (effective-config branch, D-10).
 */

import { db } from '../db/client.js';
import { appConfig, memberCredentials } from '../db/schema.js';
import { eq } from 'drizzle-orm';

/** Returns true if the wizard is already locked. Re-evaluated fresh — NEVER cache at module level. */
export async function isSetupLocked(): Promise<boolean> {
  // Check 1: explicit setup_complete flag in app_config
  const [flagRow] = await db
    .select({ value: appConfig.value })
    .from(appConfig)
    .where(eq(appConfig.key, 'setup_complete'))
    .limit(1);
  if (flagRow?.value === 'true') return true;

  // Check 2: effective configuration — member_credentials row exists AND VAPID env set (D-10)
  const [credRow] = await db.select({ id: memberCredentials.id }).from(memberCredentials).limit(1);
  const vapidPresent = !!process.env.VAPID_PRIVATE_KEY && !!process.env.VAPID_PUBLIC_KEY;
  return !!credRow && vapidPresent;
}
