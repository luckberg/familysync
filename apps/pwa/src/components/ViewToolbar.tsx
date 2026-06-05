/**
 * ViewToolbar — calendar navigation and view switcher.
 *
 * UI-SPEC §ViewToolbar:
 *   - Buttons: Today | < | > | [Day] [Week] [Month] [Agenda]
 *   - Font: 13px label weight
 *   - Active view: subtle surface tint (NOT accent) — --color-member-0 at 12% opacity
 *   - Touch targets: 44px minimum height
 *   - role="button", keyboard-activatable with Enter/Space
 *
 * Reviewer note: ViewToolbar is secondary chrome — accent colors NOT on chrome.
 * Active state uses a subtle surface tint, not the accent color directly.
 *
 * Schedule-X integration: selected view drives the Schedule-X calendar's view
 * via calendarApp API; prev/next/today drive navigation.
 */

import { useCalendarStore } from '../store/calendarStore.js'

type ViewId = 'day' | 'week' | 'month-grid' | 'month-agenda'

interface ViewConfig {
  id: ViewId
  label: string
}

const VIEWS: ViewConfig[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month-grid', label: 'Month' },
  { id: 'month-agenda', label: 'Agenda' },
]

interface ViewToolbarProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  calendarApp: any | null
}

export function ViewToolbar({ calendarApp }: ViewToolbarProps) {
  const { selectedView, setSelectedView } = useCalendarStore()

  /**
   * Navigate using the internal Schedule-X CalendarAppSingleton API.
   * CalendarApp.$app is private in TypeScript but accessible at runtime.
   * CalendarState.setRange(date) navigates to the given date's range.
   * CalendarState.setView(viewId, date) switches view.
   *
   * Access pattern: calendarApp?.$app?.calendarState
   */
  const navigate = (direction: 'prev' | 'next' | 'today') => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const $app = calendarApp?.$app
    if (!$app) return
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const state = $app.calendarState
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const currentRange = state?.range?.value
    if (!state) return

    if (direction === 'today') {
      // Navigate to today using Temporal.PlainDate
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
      state.setRange(Temporal.Now.plainDateISO())
    } else {
      // Navigate via range increment/decrement using current range
      if (!currentRange) return
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
        const currentStart: Temporal.ZonedDateTime = currentRange.start
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
        const currentEnd: Temporal.ZonedDateTime = currentRange.end
        const duration = currentStart.until(currentEnd)
        const unit = Math.abs(duration.days) <= 1 ? { days: 1 } :
                     Math.abs(duration.days) <= 7 ? { weeks: 1 } :
                     { months: 1 }
        const newDate =
          direction === 'prev'
            ? currentStart.toPlainDate().subtract(unit)
            : currentStart.toPlainDate().add(unit)
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
        state.setRange(newDate)
      } catch {
        // Range navigation failed — no-op rather than crashing the toolbar
      }
    }
  }

  const switchView = (viewId: ViewId) => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const $app = calendarApp?.$app
    if (!$app) return
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const state = $app.calendarState
    if (!state) return
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    state.setView(viewId, Temporal.Now.plainDateISO())
    setSelectedView(viewId)
  }

  const buttonBase: React.CSSProperties = {
    background: 'none',
    border: '1px solid var(--color-border)',
    cursor: 'pointer',
    minHeight: '44px',
    padding: '0 var(--space-3)',
    fontSize: 'var(--text-label-size)',
    fontWeight: 'var(--text-label-weight)',
    lineHeight: 'var(--text-label-line-height)',
    color: 'var(--color-text-primary)',
    borderRadius: 'var(--space-1)',
    fontFamily: 'var(--font-family-base)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background 0.1s',
  }

  const activeButtonStyle: React.CSSProperties = {
    ...buttonBase,
    // Subtle surface tint — NOT accent color (UI-SPEC 60/30/10 rule)
    // Active state: --color-member-0 at 12% opacity over white
    background: 'rgba(74, 144, 217, 0.12)',
    fontWeight: 600,
    border: '1px solid rgba(74, 144, 217, 0.3)',
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        padding: 'var(--space-2) var(--space-4)',
        borderBottom: '1px solid var(--color-border)',
        background: 'var(--color-surface)',
        flexWrap: 'wrap',
        fontFamily: 'var(--font-family-base)',
        minHeight: '48px',
      }}
      role="toolbar"
      aria-label="Calendar navigation"
    >
      {/* Today button */}
      <button
        role="button"
        onClick={() => navigate('today')}
        style={buttonBase}
        aria-label="Go to today"
      >
        Today
      </button>

      {/* Prev / Next */}
      <button
        role="button"
        onClick={() => navigate('prev')}
        style={{ ...buttonBase, minWidth: '44px' }}
        aria-label="Previous period"
      >
        ‹
      </button>
      <button
        role="button"
        onClick={() => navigate('next')}
        style={{ ...buttonBase, minWidth: '44px' }}
        aria-label="Next period"
      >
        ›
      </button>

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* View switcher */}
      <div
        style={{
          display: 'flex',
          gap: 'var(--space-1)',
        }}
        role="group"
        aria-label="View selector"
      >
        {VIEWS.map((view) => (
          <button
            key={view.id}
            role="button"
            onClick={() => switchView(view.id)}
            style={selectedView === view.id ? activeButtonStyle : buttonBase}
            aria-pressed={selectedView === view.id}
            aria-label={`Switch to ${view.label} view`}
          >
            {view.label}
          </button>
        ))}
      </div>
    </div>
  )
}
