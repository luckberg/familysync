/**
 * GET /api/events — returns cached calendar events from MariaDB.
 *
 * Architecture invariant (T-03-02, anti-pattern guard):
 *   This route reads ONLY from the MariaDB cache. It NEVER calls Fastmail directly.
 *   All Fastmail I/O is owned exclusively by the broker module (src/broker/).
 *   No tsdav import here; no createFastmailClient import here.
 *
 * Mounted under /api/* in index.ts (Plan 04), so it is behind oidcAuthMiddleware.
 */

import { Hono } from 'hono'
import { db } from '../db/client.js'
import { calendarEvents } from '../db/schema.js'

export const eventsRouter = new Hono()

/**
 * GET /api/events
 * Returns all cached calendar events from the database.
 * Returns shape: { events: [...] } where each event has:
 *   id, uid, allDay, dtstartUtc, dtstartDate, calendarId, etag, updatedAt
 *
 * No live Fastmail call — broker poller keeps cache fresh every 5 minutes.
 */
eventsRouter.get('/', async (c) => {
  const events = await db.select().from(calendarEvents)
  return c.json({ events })
})
