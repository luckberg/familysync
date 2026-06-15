/**
 * householdTimezone — shared accessor for the stored household timezone (D-05).
 *
 * D-05: single accessor so reminderScheduler.ts and outboxWorker.ts cannot drift.
 * D-06: fallback chain when household_timezone is unset:
 *        stored value → process.env.TZ → Intl.DateTimeFormat().resolvedOptions().timeZone
 *
 * Do NOT use Intl.supportedValuesOf for IANA validation — it omits 'UTC' (RESEARCH Pitfall 2).
 * Use try/catch on Intl.DateTimeFormat construction instead.
 */

import { eq } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import type * as schema from '../db/schema.js';
import { appConfig } from '../db/schema.js';

/**
 * Returns the stored household timezone from app_config, or falls back to:
 *   1. process.env.TZ (only if set and non-empty — empty/whitespace is ignored, WR-01)
 *   2. Intl.DateTimeFormat().resolvedOptions().timeZone
 *
 * This is the D-05 single source of truth for the server-side all-day "9 AM local"
 * reminder computation in reminderScheduler.ts and outboxWorker.ts.
 */
export async function getHouseholdTimezone(
  db: MySql2Database<typeof schema>,
): Promise<string> {
  const [row] = await db
    .select({ value: appConfig.value })
    .from(appConfig)
    .where(eq(appConfig.key, 'household_timezone'))
    .limit(1);

  return resolveHouseholdTimezone(row?.value ?? null);
}

/**
 * Resolves the household timezone from an already-fetched stored value, applying
 * the D-06 fallback chain. Centralizing the policy here (D-05) means callers that
 * have already read the row — e.g. the GET /config/timezone handler — can reuse it
 * without a second DB round-trip (IN-01), and there is exactly one place where the
 * fallback rules live (IN-02).
 *
 * WR-01: `??` only short-circuits on null/undefined, so a set-but-empty
 * `process.env.TZ` (`TZ=` or `TZ='   '`) would otherwise leak through and yield an
 * invalid IANA zone that throws inside `Intl.DateTimeFormat({ timeZone })` downstream.
 * Empty/whitespace-only candidate values are treated as absent so they fall through.
 */
export function resolveHouseholdTimezone(storedValue: string | null): string {
  const stored = storedValue?.trim();
  if (stored) {
    return stored;
  }

  const envTz = process.env.TZ?.trim();
  if (envTz) {
    return envTz;
  }

  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Returns true if `tz` is a valid IANA timezone identifier recognized by the
 * runtime's Intl implementation, false otherwise.
 *
 * Uses try/catch on Intl.DateTimeFormat construction — NOT Intl.supportedValuesOf,
 * which omits 'UTC' in some environments (RESEARCH Pitfall 2).
 */
export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
