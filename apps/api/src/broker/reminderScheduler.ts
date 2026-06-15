/**
 * Reminder scheduler — per-event variable-lead reminder scan.
 *
 * Fires every minute via setInterval.  Each tick calls runReminderCheck() which:
 * (node-cron 4.2.1 silently skipped scheduled executions in the long-running server
 * process; setInterval fires reliably in the same process — replaced to fix the silent skip.)
 *
 *   1. Queries all events (shared AND personal) with a non-null reminderLeadMinutes
 *      whose dtstartUtc falls in the pre-filter window (now, now + MAX_LEAD_MINUTES].
 *      allDay events are also included; their alert time is computed in JS.
 *
 *   2. For each event, computes the fire time:
 *      - TIMED (allDay=false): fireTime = dtstartUtc - reminderLeadMinutes minutes.
 *        if reminderLeadMinutes === 0: skip (D-06: 0 on timed = None, same as NULL).
 *        Fires when fireTime is in the catch-up window (now - 60s, now].
 *      - ALL-DAY (allDay=true): handled by Plan 11-02 Task 3 (imported computeAlertInstantUtc).
 *
 *   3. Cross-joins with ALL push_subscriptions (reminder → every member, member-count-agnostic).
 *
 *   4. Deduplicates on uid:dtstartMs compound key so:
 *      - The same event fires EXACTLY ONCE regardless of consecutive ticks in window.
 *      - A rescheduled event (same uid, new dtstartMs) fires again (new compound key).
 *      NOTIF-06: uid:dtstartMs dedup + mark-sent-after-dispatch (WR-01) preserved.
 *
 *   5. Calls dispatchPush once per subscription per deduped event.
 *
 * Decisions enforced here:
 *   NOTIF-04 — fire at event's chosen lead time, not hardcoded 15-min lead.
 *   NOTIF-05 — NULL guard (IS NOT NULL) + timed-0 skip (no push when no reminder set).
 *              isShared restriction DROPPED — personal events fire too.
 *   NOTIF-06 — uid:dtstartMs dedup; all-day 9 AM fire branch (Task 3).
 *   D-06  — timed events with reminderLeadMinutes=0 are treated as None (skipped).
 *   D-09  — humanized push body via humanizeLeadMinutes(reminderLeadMinutes).
 *   D-11  — every push goes through dispatchPush which always sends a visible notification.
 *   D-12  — in-memory Map; no Redis; single-process deployment.
 *           Key: `uid:dtstartMs` (compound). Value: dtstart in ms (for pruning).
 *           Acceptable data loss on process restart for a two-person household.
 *
 * Threat mitigations:
 *   T-11-04 — Window capped at MAX_LEAD_MINUTES (2880 min); JS per-event fire-time filter.
 *   T-11-05 — uid:dtstartMs dedup + mark-sent-after-dispatch (WR-01); prune prevents growth.
 *   T-05-19 — per-subscription try/catch; dispatchPush already swallows 410/404.
 */

import { and, gt, lte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { calendarEvents, pushSubscriptions } from '../db/schema.js';
import { dispatchPush } from '../lib/pushDispatcher.js';
import { computeAlertInstantUtc } from './vevent.js';
import type { NotificationPayload } from '../lib/pushDispatcher.js';
import { getHouseholdTimezone } from '../lib/householdTimezone.js';

// Maximum lead time preset (2880 min = 2 days for timed; 7 days for all-day is handled separately)
// Pre-filter window upper bound for timed events: fetch events starting up to MAX_LEAD_MINUTES out.
// JS-side per-event filter then checks exact fire time.
const MAX_LEAD_MINUTES = 2880;

// Maximum look-ahead for all-day events: 7 days (10080 min lead)
const MAX_ALLDAY_LEAD_DAYS = 7;

// ── In-memory dedup (D-12: single-process, no Redis) ─────────────────────────
// Key: `uid:dtstartMs` — compound key prevents re-fire on same event across ticks,
//      while allowing re-fire when the same uid is rescheduled to a new dtstart.
// Value: event's dtstart in ms — used by CR-01 pruning to drop started events.
// NOTIF-06: exactly-once guarantee per uid:dtstartMs pair.
const sentReminders = new Map<string, number>();

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Format a UTC Date as "YYYY-MM-DD" for calendar deep-link URLs.
 */
function yyyyMmDd(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Humanize a lead time in minutes to a human-readable string.
 *
 * CR-02 (Phase 11 Plan 05): added isAllDay parameter. All-day events use day-granularity
 * wording ("Today", "Tomorrow", "In N days/1 week") because the lead is day-based
 * and "Starts in 0 min" for a same-day all-day event (lead=0) is factually wrong.
 * Timed events keep the existing "Starts in N min/hours/days" wording (default isAllDay=false).
 *
 * D-09: "Starts in 30 min" / "Starts in 1 hour" / "Starts in 1 day" etc.
 * Branch order is important — check < 120 before the hours calculation to
 * prevent Math.round(90/60)=2 erroneously giving "2 hours" for a 90-min lead.
 */
export function humanizeLeadMinutes(leadMinutes: number, isAllDay = false): string {
  if (isAllDay) {
    // Day-granularity wording for all-day event reminders
    if (leadMinutes === 0) return 'Today';
    if (leadMinutes <= 1440) return 'Tomorrow';
    if (leadMinutes === 10080) return 'In 1 week';
    return `In ${Math.round(leadMinutes / 1440)} days`;
  }
  if (leadMinutes < 60) return `Starts in ${leadMinutes} min`;
  if (leadMinutes < 120) return 'Starts in 1 hour';
  if (leadMinutes < 1440) return `Starts in ${Math.round(leadMinutes / 60)} hours`;
  if (leadMinutes < 2880) return 'Starts in 1 day';
  return `Starts in ${Math.round(leadMinutes / 1440)} days`;
}

// ── Core scan ─────────────────────────────────────────────────────────────────

/**
 * Run one reminder scan cycle.
 *
 * Exported with an injectable `now` parameter so tests can control time without
 * needing the cron schedule to fire.  Production call passes no argument;
 * default = new Date() (current wall-clock time).
 */
export async function runReminderCheck(now = new Date()): Promise<void> {
  // Pre-filter window for TIMED events: fetch events whose dtstartUtc is in
  // (now, now + MAX_LEAD_MINUTES]. JS-side per-event filter then checks
  // the exact fire time: dtstartUtc - reminderLeadMinutes MINUTES ∈ (now - 60s, now].
  // T-11-04: window capped at max preset lead (2880 min).
  const timedWindowEnd = new Date(now.getTime() + MAX_LEAD_MINUTES * 60 * 1000);

  // Pre-filter window for ALL-DAY events: fetch all-day events with non-null lead
  // whose dtstartDate is within the next MAX_ALLDAY_LEAD_DAYS days.
  // JS-side: compute the 9 AM local alert instant and check the catch-up window.
  const allDayWindowEnd = new Date(now.getTime() + MAX_ALLDAY_LEAD_DAYS * 24 * 60 * 60 * 1000);

  // Catch-up window: fire time must fall in (now - 60s, now] to handle one missed tick
  const catchUpStart = new Date(now.getTime() - 60 * 1000);

  // ── TIMED events query ────────────────────────────────────────────────────
  // Drops: eq(calendars.isShared, true) [NOTIF-05: personal events fire too]
  //        eq(calendarEvents.allDay, false) [all-day handled separately below]
  // Adds:  reminderLeadMinutes IS NOT NULL [NOTIF-05: no reminder = no push]
  //        reminderLeadMinutes to .select() [needed for per-event fire time + body]
  //
  // Cross-join with ALL push_subscriptions fans every event to every subscriber.
  // With an empty push_subscriptions table the cross-join returns no rows (D-16 analogue).
  const timedRows = await db
    .select({
      uid: calendarEvents.uid,
      title: calendarEvents.title,
      dtstartUtc: calendarEvents.dtstartUtc,
      allDay: calendarEvents.allDay,
      reminderLeadMinutes: calendarEvents.reminderLeadMinutes,
      subId: pushSubscriptions.id,
      subUserId: pushSubscriptions.userId,
      subEndpoint: pushSubscriptions.endpoint,
      subP256dh: pushSubscriptions.p256dh,
      subAuth: pushSubscriptions.auth,
    })
    .from(calendarEvents)
    .innerJoin(pushSubscriptions, sql`1=1`)
    .where(
      and(
        sql`${calendarEvents.reminderLeadMinutes} IS NOT NULL`, // NOTIF-05: skip NULL (no reminder)
        sql`${calendarEvents.allDay} = false`, // timed-only in this query
        gt(calendarEvents.dtstartUtc, now), // strictly future (not already started)
        lte(calendarEvents.dtstartUtc, timedWindowEnd), // within max-lead pre-filter window
      ),
    );

  // ── ALL-DAY events query ──────────────────────────────────────────────────
  // Fetch all-day events with non-null reminder_lead_minutes whose dtstartDate
  // is within the next MAX_ALLDAY_LEAD_DAYS days. Alert time computed in JS.
  // D-06: reminderLeadMinutes=0 on all-day is VALID (same-day 9 AM) — do NOT skip 0.
  const allDayRows = await db
    .select({
      uid: calendarEvents.uid,
      title: calendarEvents.title,
      dtstartDate: calendarEvents.dtstartDate,
      allDay: calendarEvents.allDay,
      reminderLeadMinutes: calendarEvents.reminderLeadMinutes,
      subId: pushSubscriptions.id,
      subUserId: pushSubscriptions.userId,
      subEndpoint: pushSubscriptions.endpoint,
      subP256dh: pushSubscriptions.p256dh,
      subAuth: pushSubscriptions.auth,
    })
    .from(calendarEvents)
    .innerJoin(pushSubscriptions, sql`1=1`)
    .where(
      and(
        sql`${calendarEvents.reminderLeadMinutes} IS NOT NULL`, // NOTIF-05: skip NULL
        sql`${calendarEvents.allDay} = true`, // all-day only
        sql`${calendarEvents.dtstartDate} IS NOT NULL`,
        // dtstartDate within next MAX_ALLDAY_LEAD_DAYS days (string comparison safe for ISO dates)
        sql`${calendarEvents.dtstartDate} <= ${allDayWindowEnd.toISOString().slice(0, 10)}`,
      ),
    );

  // ── Group flat (event, subscription) rows by uid:dtstartMs ───────────────
  type SubRow = { id: number; userId: number; endpoint: string; p256dh: string; auth: string };
  const byKey = new Map<
    string,
    {
      uid: string;
      title: string | null;
      dtstartMs: number; // key component — used for compound dedup key
      pruneMs: number; // when to prune: dtstartUtc for timed; end-of-event-date for all-day
      reminderLeadMinutes: number;
      isAllDay: boolean; // CR-02 (Plan 05): needed for allDay-aware humanizeLeadMinutes
      dateStr: string;
      subs: SubRow[];
    }
  >();

  // Process TIMED events
  for (const row of timedRows) {
    const dtstartUtc = row.dtstartUtc as Date;
    const lead = row.reminderLeadMinutes as number;

    // D-06: skip timed events with reminderLeadMinutes=0 (0 on timed = None)
    if (lead === 0) continue;

    // Per-event fire time check: fireTime = dtstartUtc - lead minutes
    // Fire if fireTime ∈ (catchUpStart, now] — catch-up window of 60s
    const fireTimeMs = dtstartUtc.getTime() - lead * 60 * 1000;
    if (fireTimeMs <= catchUpStart.getTime() || fireTimeMs > now.getTime()) continue;

    const dtstartMs = dtstartUtc.getTime();
    const dedupKey = `${row.uid}:${dtstartMs}`;

    if (!byKey.has(dedupKey)) {
      byKey.set(dedupKey, {
        uid: row.uid,
        title: row.title ?? null,
        dtstartMs,
        pruneMs: dtstartMs, // timed: prune when event has started (dtstartUtc <= now)
        reminderLeadMinutes: lead,
        isAllDay: false, // CR-02: timed events use the existing "Starts in N..." wording
        dateStr: yyyyMmDd(dtstartUtc),
        subs: [],
      });
    }
    if (row.subId != null) {
      byKey.get(dedupKey)!.subs.push({
        id: row.subId,
        userId: row.subUserId,
        endpoint: row.subEndpoint,
        p256dh: row.subP256dh,
        auth: row.subAuth,
      });
    }
  }

  // Process ALL-DAY events
  // D-05: read the stored household timezone through the single accessor (no inline fallback).
  // D-06: getHouseholdTimezone falls back to process.env.TZ → Intl when no row is stored.
  const serverTz = await getHouseholdTimezone(db);
  for (const row of allDayRows) {
    // Drizzle's date() column type is Date|null in TS but mysql2 returns ISO string at runtime
    const dtstartDate = row.dtstartDate as unknown as string; // 'YYYY-MM-DD'
    const lead = row.reminderLeadMinutes as number;
    // D-06: all-day 0 is valid (same-day 9 AM) — do NOT skip

    // Compute 9 AM local alert instant for (dtstartDate - lead/1440 days)
    const leadDays = lead / 1440;
    const alertInstant = computeAlertInstantUtc(dtstartDate, leadDays, serverTz);

    // Fire if alertInstant ∈ (catchUpStart, now]
    const alertMs = alertInstant.getTime();
    if (alertMs <= catchUpStart.getTime() || alertMs > now.getTime()) continue;

    // Dedup key: uid + UTC-midnight ms of dtstartDate (stable across ticks, consistent)
    const [y, m, d] = dtstartDate.split('-').map(Number) as [number, number, number];
    const dtstartMs = Date.UTC(y, m - 1, d); // UTC midnight of event date
    const dedupKey = `${row.uid}:${dtstartMs}`;

    // Prune value for all-day events: start-of-next-day UTC.
    // Using UTC midnight of dtstartDate would be pruned immediately (it's in the past by 9 AM);
    // using end-of-event-day ensures the entry persists through the full fire window.
    const pruneMs = Date.UTC(y, m - 1, d + 1); // UTC midnight of event date + 1 day

    if (!byKey.has(dedupKey)) {
      byKey.set(dedupKey, {
        uid: row.uid,
        title: row.title ?? null,
        dtstartMs,
        pruneMs,
        reminderLeadMinutes: lead,
        isAllDay: true, // CR-02: all-day events use day-granularity wording
        dateStr: dtstartDate,
        subs: [],
      });
    }
    if (row.subId != null) {
      byKey.get(dedupKey)!.subs.push({
        id: row.subId,
        userId: row.subUserId,
        endpoint: row.subEndpoint,
        p256dh: row.subP256dh,
        auth: row.subAuth,
      });
    }
  }

  // ── Dedup and dispatch ────────────────────────────────────────────────────
  for (const [dedupKey, event] of byKey) {
    try {
      // uid:dtstartMs exactly-once dedup (NOTIF-06, D-12).
      // Same compound key fires at most once regardless of consecutive ticks in window.
      // A new dtstartMs (rescheduled event) produces a new key and fires again.
      if (sentReminders.has(dedupKey)) continue;

      const notification: NotificationPayload = {
        // Null-safe title fallback (D-02 / NOTIF-01): use uid if title is NULL.
        title: event.title ?? event.uid,
        // D-09: humanized body driven by the configured lead (DB ground truth), not live delta.
        // CR-02 (Plan 05): pass isAllDay so all-day events get day-granularity wording.
        body: humanizeLeadMinutes(event.reminderLeadMinutes, event.isAllDay),
        tag: `reminder-${event.uid}`,
        navigate: `/calendar?date=${event.dateStr}&event=${event.uid}`,
      };

      // Fan out to every subscriber (member-count-agnostic)
      for (const sub of event.subs) {
        try {
          await dispatchPush(sub, notification);
        } catch (err) {
          // Per-subscription error isolation (T-05-19): one bad sub never aborts the cycle.
          console.error(
            `[broker/reminderScheduler] Error dispatching reminder to sub id=${sub.id} for event uid=${event.uid}:`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      // WR-01: mark sent AFTER all dispatches have been attempted. Pre-marking before
      // dispatch prevents retry when dispatchPush throws — at-least-once delivery
      // requires not pre-marking.
      // Store pruneMs (not dtstartMs) so the CR-01 prune removes the entry at the right time:
      // - timed: pruneMs = dtstartUtc → pruned when event starts
      // - all-day: pruneMs = start-of-next-day → pruned after the event date
      sentReminders.set(dedupKey, event.pruneMs);
    } catch (err) {
      // Per-event error isolation (T-05-18): one bad event never aborts remaining events.
      console.error(
        `[broker/reminderScheduler] Error processing event uid=${event.uid}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // CR-01: Prune started events from sentReminders to prevent unbounded growth.
  // Any entry whose stored dtstartMs is <= now means the event has started;
  // remove it safely (it will never re-enter any fire window).
  for (const [key, dtstartMs] of sentReminders) {
    if (dtstartMs <= now.getTime()) {
      sentReminders.delete(key);
    }
  }
}

// ── Scheduler ─────────────────────────────────────────────────────────────────

/**
 * Start the 1-minute reminder scan schedule.
 * Call once from index.ts's isMainModule() guard — NOT at import time
 * (keeps the setInterval out of the test process; mirrors startBrokerPoller pattern).
 * Uses setInterval instead of node-cron: node-cron 4.2.1 silently skipped executions
 * in the long-running server process; setInterval fires reliably.
 */
export function startReminderScheduler(): void {
  setInterval(() => {
    runReminderCheck().catch((err: unknown) => {
      console.error('[broker/reminderScheduler] Unhandled runReminderCheck error:', err);
    });
  }, 60 * 1000);
}
