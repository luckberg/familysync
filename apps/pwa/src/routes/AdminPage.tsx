/**
 * AdminPage — /admin route (D-02: dedicated gated route, not SettingsSheet extension).
 *
 * Non-admin users are redirected to /calendar at the App.tsx route level (UX, D-03).
 * The server enforces 403 on every /api/admin/* request (Plan 03, requireAdmin).
 *
 * UI-SPEC §Surface 1 (/admin route):
 *   - "Admin Settings" heading (18px/600)
 *   - Centered content column, maxWidth 640px on desktop
 *   - var(--space-12) top/bottom padding, var(--space-6) horizontal padding
 *
 * UI-SPEC §Surface A (MEMBERS section — Phase 20):
 *   - Tappable MemberRow with trailing ChevronRight + "Admin" badge when isAdmin
 *   - Single "Add member" ghost trigger at the bottom (opens MemberEditorSheet in create mode)
 *   - No per-row action-button cluster; no always-open inline add form
 *
 * UI-SPEC §Surface 5 (SHARED CALENDAR section):
 *   - Radio group, one row per synced calendar
 *   - "Currently shared" label on active selection
 *   - Two-tap Save (disabled until selection differs from saved)
 *   - Empty state when no calendars synced
 *
 * Security: client isAdmin gate is UX only. Server 403 is the real boundary (D-03).
 */

import { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, AlertCircle, ChevronRight, Plus } from 'lucide-react';
import {
  fetchAdminMembers,
  fetchAdminCalendars,
  setSharedCalendar,
  fetchAdminTimezone,
  setAdminTimezone,
  type AdminMember,
  type AdminCalendar,
} from '../api/client.js';
import { MemberEditorSheet } from '../components/MemberEditorSheet.js';
import { useIsPhone } from '../hooks/useIsPhone.js';

// ── Styles ─────────────────────────────────────────────────────────────────

const sectionLabelStyle: React.CSSProperties = {
  fontSize: 'var(--text-label-size, 13px)',
  fontWeight: 600,
  color: 'var(--color-text-muted)',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  marginBottom: 'var(--space-2, 8px)',
};

// ── AdminPage ──────────────────────────────────────────────────────────────

export function AdminPage() {
  const queryClient = useQueryClient();

  // Phone detection for toast bottom offset (WR-05: resize-aware)
  const phone = useIsPhone();

  // Success toast state (D-08).
  // WR-03: store a unique id per toast so an identical repeated message still
  // re-announces (aria-live re-fires on remount) and the 3s timer resets.
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const showToast = (msg: string) => setToast({ id: Date.now(), msg });

  // Auto-dismiss toast after 3000ms — mirrors SyncStateToast lines 72-79.
  // `toast` is a fresh object per showToast() call, so a repeated identical
  // message produces a new reference here → the timer restarts (WR-03).
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Two-tab navigation state (D-10)
  const [activeTab, setActiveTab] = useState<'members' | 'settings'>('members');

  // ── Member editor sheet state ───────────────────────────────────────────
  // A single MemberEditorSheet instance handles both edit (row tap) and
  // create ("Add member" trigger) modes (D-07 unification).
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'edit' | 'create'>('edit');
  // CR-02: store only the id, not the full member object. The full member is
  // derived from live query data each render (see below, after membersQuery),
  // so per-section saves + invalidations keep the editor's member prop fresh
  // without a stale captured reference.
  const [editorMemberId, setEditorMemberId] = useState<number | null>(null);
  // Ref to the element that opened the sheet — focus returns here on close (a11y)
  const editorTriggerRef = useRef<HTMLElement | null>(null);
  // Ref for the "Add member" ghost trigger button
  const addMemberTriggerRef = useRef<HTMLButtonElement>(null);

  // Shared calendar picker state
  const [selectedCalendarId, setSelectedCalendarId] = useState<number | null>(null);

  // Timezone picker state
  const [timezoneInput, setTimezoneInput] = useState<string | null>(null);
  // Searchable combobox state: tzSearch is the live filter text while the list is
  // open (null = closed, input shows the selected zone). tzActiveIndex tracks the
  // keyboard-highlighted option.
  const [tzOpen, setTzOpen] = useState(false);
  const [tzSearch, setTzSearch] = useState<string | null>(null);
  const [tzActiveIndex, setTzActiveIndex] = useState(0);
  const tzBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // WR-07: clear any pending blur-close timer on unmount so it can't fire
  // setState after the component is gone.
  useEffect(() => {
    return () => {
      if (tzBlurTimer.current) clearTimeout(tzBlurTimer.current);
    };
  }, []);

  // Members query
  const membersQuery = useQuery({
    queryKey: ['admin', 'members'],
    queryFn: fetchAdminMembers,
    retry: false,
    staleTime: 60 * 1000,
  });

  // CR-02: derive editorMember from live query data so saves + invalidations always
  // reflect the latest server state rather than a snapshot from when the row was tapped.
  const editorMember =
    editorMemberId !== null
      ? (membersQuery.data?.members.find((m) => m.id === editorMemberId) ?? null)
      : null;

  // Calendars query
  const calendarsQuery = useQuery({
    queryKey: ['admin', 'calendars'],
    queryFn: fetchAdminCalendars,
    retry: false,
    staleTime: 60 * 1000,
  });

  // Derive current saved shared calendar id from the data
  const currentSharedId = calendarsQuery.data?.calendars.find((c) => c.isShared)?.id ?? null;

  // Effective selected = user pick OR fallback to current saved
  const effectiveSelected = selectedCalendarId ?? currentSharedId;

  // Timezone query
  const timezoneQuery = useQuery({
    queryKey: ['admin', 'timezone'],
    queryFn: fetchAdminTimezone,
    retry: false,
    staleTime: 60 * 1000,
  });

  // Timezone save mutation
  const timezoneMutation = useMutation({
    mutationFn: (tz: string) => setAdminTimezone(tz),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'timezone'] });
      setTimezoneInput(null); // reset local override after save
    },
  });

  // Detected browser timezone (D-02). IN-07: memoize — the resolved zone is
  // stable for the session, no need to recompute every render.
  const detectedTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  // Effective timezone input value: local override → stored value → ''
  const storedTimezone = timezoneQuery.data?.timezone ?? '';
  const effectiveTimezoneInput = timezoneInput ?? storedTimezone;

  // WR-01: derive isExplicit so we only apply the no-op guard when the timezone
  // has ALREADY been explicitly saved. On first run (isExplicitlySet: false) the
  // admin must be able to confirm/save the displayed system-default — even if the
  // input value already matches the fallback string. Keep pending and empty-input
  // guards unconditional.
  const isExplicit = timezoneQuery.data?.isExplicitlySet ?? false;

  // Save is disabled when:
  //   - mutation is in-flight (pending), OR
  //   - input is empty, OR
  //   - the timezone IS already explicitly set AND the input is unchanged (no-op)
  const timezoneSaveDisabled =
    timezoneMutation.isPending ||
    effectiveTimezoneInput === '' ||
    (isExplicit && effectiveTimezoneInput === storedTimezone);

  // IANA zones list (Intl.supportedValuesOf may not be present in all runtimes)
  const ianaZones: string[] =
    typeof (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf ===
    'function'
      ? (Intl as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone')
      : [];

  // Searchable combobox: filter zones by the live search text (case-insensitive,
  // ignoring underscores so "new york" matches "America/New_York"). When the search
  // is empty the full list shows — so tapping the field reveals every zone with no
  // typing required.
  const tzNorm = (s: string) => s.toLowerCase().replace(/_/g, ' ');
  const tzQuery = tzOpen ? tzNorm(tzSearch ?? '') : '';
  const filteredZones = tzQuery
    ? ianaZones.filter((tz) => tzNorm(tz).includes(tzQuery))
    : ianaZones;

  // WR-06: clamp the active index into the CURRENT filtered list every render.
  // tzActiveIndex is reset to 0 on filter changes, but batched updates can leave
  // it referencing an index past the end of a freshly-shrunk list for one render;
  // aria-activedescendant and the visual highlight must both use this clamped value
  // so the announced row and highlighted row never disagree.
  const tzActiveIndexClamped = Math.min(tzActiveIndex, Math.max(0, filteredZones.length - 1));

  // Commit a zone selection from the list, then close.
  function selectTimezone(tz: string) {
    if (tzBlurTimer.current) clearTimeout(tzBlurTimer.current);
    setTimezoneInput(tz);
    setTzSearch(null);
    setTzOpen(false);
  }

  // Save shared calendar mutation
  const sharedCalMutation = useMutation({
    mutationFn: (calId: number) => setSharedCalendar(calId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'calendars'] });
      // Also invalidate events so the shared lane updates
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      setSelectedCalendarId(null); // reset picker
    },
  });

  // Roving tabindex keyboard handler for the two-tab strip (D-10).
  // WR-02: full WAI-ARIA tabs pattern — ArrowLeft/Right wrap around the ends,
  // Home/End jump to the first/last tab.
  function handleTabKeyDown(e: React.KeyboardEvent, current: 'members' | 'settings') {
    const order = ['members', 'settings'] as const;
    const idx = order.indexOf(current);
    let next: (typeof order)[number] | null = null;
    if (e.key === 'ArrowRight') {
      next = order[(idx + 1) % order.length];
    } else if (e.key === 'ArrowLeft') {
      next = order[(idx - 1 + order.length) % order.length];
    } else if (e.key === 'Home') {
      next = order[0];
    } else if (e.key === 'End') {
      next = order[order.length - 1];
    }
    if (!next) return;
    e.preventDefault();
    setActiveTab(next);
    (
      e.currentTarget.parentElement?.querySelector(`[id="admin-tab-${next}"]`) as HTMLElement | null
    )?.focus();
  }

  // Open the editor for a specific member (row tap → edit mode)
  function openEditorForMember(member: AdminMember, rowEl: HTMLElement) {
    editorTriggerRef.current = rowEl;
    setEditorMemberId(member.id); // CR-02: store id only; editorMember is derived from live data
    setEditorMode('edit');
    setEditorOpen(true);
  }

  // Open the editor in create mode ("Add member" trigger)
  function openEditorForCreate() {
    editorTriggerRef.current = addMemberTriggerRef.current;
    setEditorMemberId(null);
    setEditorMode('create');
    setEditorOpen(true);
  }

  const saveDisabled =
    sharedCalMutation.isPending ||
    effectiveSelected === null ||
    effectiveSelected === currentSharedId;

  return (
    <div
      style={{
        height: '100%',
        overflowY: 'auto',
        fontFamily: 'var(--font-family-base)',
        // Bottom padding to clear the 56px fixed tab bar on phone
        paddingBottom: 'calc(56px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div
        style={{
          maxWidth: '640px',
          margin: '0 auto',
          padding: 'var(--space-12, 48px) var(--space-6, 24px)',
        }}
      >
        {/* Page heading */}
        <h1
          style={{
            margin: '0 0 var(--space-6, 24px) 0',
            fontSize: 'var(--text-heading-size, 18px)',
            fontWeight: 600,
            lineHeight: 'var(--text-heading-line-height, 1.25)',
            color: 'var(--color-text-primary)',
          }}
        >
          Admin Settings
        </h1>

        {/* ── Two-tab strip (D-10) ──────────────────────────────────────────── */}
        <div
          role="tablist"
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--color-border-subtle, var(--color-border))',
            marginBottom: 'var(--space-6, 24px)',
          }}
        >
          {(['members', 'settings'] as const).map((id) => (
            <button
              key={id}
              role="tab"
              id={`admin-tab-${id}`}
              aria-selected={activeTab === id}
              aria-controls={`admin-panel-${id}`}
              tabIndex={activeTab === id ? 0 : -1}
              onClick={() => setActiveTab(id)}
              onKeyDown={(e) => handleTabKeyDown(e, id)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: 'var(--space-3, 12px) var(--space-4, 16px)',
                minHeight: '44px',
                fontSize: 'var(--text-label-size, 13px)',
                fontWeight: activeTab === id ? 600 : 400,
                color:
                  activeTab === id ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                borderBottom:
                  activeTab === id ? '2px solid var(--color-member-0)' : '2px solid transparent',
                transition: 'color 0.1s ease, border-color 0.1s ease',
                fontFamily: 'var(--font-family-base)',
              }}
            >
              {id === 'members' ? 'Members & Accounts' : 'Settings'}
            </button>
          ))}
        </div>

        {/* ── Tab panel: Members & Accounts ────────────────────────────────── */}
        <div
          role="tabpanel"
          id="admin-panel-members"
          aria-labelledby="admin-tab-members"
          tabIndex={0}
          hidden={activeTab !== 'members'}
        >
          {/* ── MEMBERS section ───────────────────────────────────────────── */}
          <section aria-label="Members" style={{ marginBottom: 'var(--space-8, 32px)' }}>
            <div style={sectionLabelStyle}>Members</div>

            {membersQuery.isLoading && (
              <div
                style={{
                  padding: 'var(--space-4, 16px) 0',
                  color: 'var(--color-text-muted)',
                  fontSize: 'var(--text-body-size, 15px)',
                }}
              >
                Loading members…
              </div>
            )}

            {membersQuery.isError && (
              <div
                style={{
                  color: 'var(--color-destructive)',
                  fontSize: 'var(--text-body-size, 15px)',
                  padding: 'var(--space-4, 16px) 0',
                }}
              >
                Could not load members.
              </div>
            )}

            {membersQuery.data && membersQuery.data.members.length === 0 && (
              <div
                style={{
                  padding: 'var(--space-8, 32px) 0',
                  textAlign: 'center',
                }}
              >
                <div
                  style={{
                    fontSize: 'var(--text-body-size, 15px)',
                    fontWeight: 600,
                    color: 'var(--color-text-primary)',
                    marginBottom: 'var(--space-2, 8px)',
                  }}
                >
                  No members yet
                </div>
                <div
                  style={{
                    fontSize: 'var(--text-label-size, 13px)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Add a member to get started.
                </div>
              </div>
            )}

            {membersQuery.data && membersQuery.data.members.length > 0 && (
              <div>
                {membersQuery.data.members.map((member, idx) => (
                  <MemberRow
                    key={member.id}
                    member={member}
                    colorIndex={idx}
                    onEdit={(rowEl) => openEditorForMember(member, rowEl)}
                  />
                ))}
              </div>
            )}

            {/* "Add member" ghost trigger — opens MemberEditorSheet in create mode (D-07) */}
            <div style={{ marginTop: 'var(--space-4, 16px)' }}>
              <button
                ref={addMemberTriggerRef}
                type="button"
                onClick={openEditorForCreate}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-2, 8px)',
                  width: '100%',
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: '8px',
                  padding: 'var(--space-3, 12px) var(--space-4, 16px)',
                  minHeight: '44px',
                  cursor: 'pointer',
                  fontSize: 'var(--text-body-size, 15px)',
                  fontWeight: 400,
                  color: 'var(--color-text-primary)',
                  fontFamily: 'var(--font-family-base)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'var(--color-surface-dim)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'var(--color-surface)';
                }}
              >
                <Plus size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                Add member
              </button>
            </div>
          </section>
        </div>
        {/* end admin-panel-members */}

        {/* ── Tab panel: Settings ───────────────────────────────────────────── */}
        <div
          role="tabpanel"
          id="admin-panel-settings"
          aria-labelledby="admin-tab-settings"
          tabIndex={0}
          hidden={activeTab !== 'settings'}
        >
          {/* ── SHARED CALENDAR section ──────────────────────────────────────── */}
          <section aria-label="Shared Calendar" style={{ marginBottom: 'var(--space-8, 32px)' }}>
            <div style={sectionLabelStyle}>Shared Calendar</div>

            <p
              style={{
                margin: '0 0 var(--space-4, 16px) 0',
                fontSize: 'var(--text-body-size, 15px)',
                fontWeight: 400,
                color: 'var(--color-text-secondary)',
                lineHeight: 1.5,
              }}
            >
              The shared family calendar is visible to all members in the same color lane.
            </p>

            {calendarsQuery.isLoading && (
              <div
                style={{
                  color: 'var(--color-text-muted)',
                  fontSize: 'var(--text-body-size, 15px)',
                  padding: 'var(--space-2, 8px) 0',
                }}
              >
                Loading calendars…
              </div>
            )}

            {calendarsQuery.isError && (
              <div
                style={{
                  color: 'var(--color-destructive)',
                  fontSize: 'var(--text-body-size, 15px)',
                  padding: 'var(--space-2, 8px) 0',
                }}
              >
                Could not load calendars.
              </div>
            )}

            {calendarsQuery.data && calendarsQuery.data.calendars.length === 0 && (
              <EmptyCalendarsState />
            )}

            {calendarsQuery.data && calendarsQuery.data.calendars.length > 0 && (
              <>
                <div
                  role="radiogroup"
                  aria-label="Select shared calendar"
                  style={{ marginBottom: 'var(--space-4, 16px)' }}
                >
                  {calendarsQuery.data.calendars.map((cal) => (
                    <CalendarRadioRow
                      key={cal.id}
                      calendar={cal}
                      isSelected={effectiveSelected === cal.id}
                      onSelect={() => setSelectedCalendarId(cal.id)}
                    />
                  ))}
                </div>

                {/* Two-tap Save button */}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    disabled={saveDisabled}
                    onClick={() => {
                      if (effectiveSelected !== null) {
                        sharedCalMutation.mutate(effectiveSelected);
                      }
                    }}
                    style={{
                      background: saveDisabled
                        ? 'var(--color-border, #E2E4E9)'
                        : 'var(--color-member-0, #4A90D9)',
                      color: '#ffffff',
                      border: 'none',
                      cursor: saveDisabled ? 'default' : 'pointer',
                      fontSize: 'var(--text-label-size, 13px)',
                      fontWeight: 600,
                      minHeight: '44px',
                      minWidth: '44px',
                      padding: '0 var(--space-6, 24px)',
                      borderRadius: 'var(--space-1, 4px)',
                      fontFamily: 'var(--font-family-base)',
                      transition: 'background 0.15s ease',
                    }}
                  >
                    {sharedCalMutation.isPending ? 'Saving…' : 'Save'}
                  </button>
                </div>

                {sharedCalMutation.isError && (
                  <div
                    style={{
                      color: 'var(--color-destructive)',
                      fontSize: 'var(--text-label-size, 13px)',
                      marginTop: 'var(--space-2, 8px)',
                      textAlign: 'right',
                    }}
                  >
                    Something went wrong. Please try again.
                  </div>
                )}
              </>
            )}
          </section>

          {/* ── TIMEZONE section ─────────────────────────────────────────────── */}
          <section aria-label="Timezone">
            <div style={sectionLabelStyle}>Timezone</div>

            {timezoneQuery.isLoading && (
              <div
                style={{
                  color: 'var(--color-text-muted)',
                  fontSize: 'var(--text-body-size, 15px)',
                  padding: 'var(--space-2, 8px) 0',
                }}
              >
                Loading timezone…
              </div>
            )}

            {timezoneQuery.isError && (
              <div
                style={{
                  color: 'var(--color-destructive)',
                  fontSize: 'var(--text-body-size, 15px)',
                  padding: 'var(--space-2, 8px) 0',
                }}
              >
                Could not load timezone setting.
              </div>
            )}

            {timezoneQuery.data && (
              <>
                {/* System-default notice (D-06) */}
                {!timezoneQuery.data.isExplicitlySet && (
                  <div
                    style={{
                      fontSize: 'var(--text-label-size, 13px)',
                      color: 'var(--color-text-muted)',
                      marginBottom: 'var(--space-3, 12px)',
                      fontStyle: 'italic',
                    }}
                  >
                    Using system default — save a timezone to make it explicit.
                  </div>
                )}

                {/* IANA picker — searchable combobox. Focusing shows the full list
                    (no typing/erasing needed); typing filters it case-insensitively
                    (underscores ignored, so "new york" matches America/New_York). */}
                <div style={{ position: 'relative', marginBottom: 'var(--space-3, 12px)' }}>
                  <input
                    type="text"
                    role="combobox"
                    aria-label="Household timezone"
                    aria-expanded={tzOpen}
                    aria-controls="tz-listbox"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      tzOpen && filteredZones.length ? `tz-opt-${tzActiveIndexClamped}` : undefined
                    }
                    autoComplete="off"
                    value={tzOpen ? (tzSearch ?? '') : effectiveTimezoneInput}
                    placeholder={
                      tzOpen ? effectiveTimezoneInput || 'Search timezones…' : 'Search timezones…'
                    }
                    onFocus={() => {
                      if (tzBlurTimer.current) clearTimeout(tzBlurTimer.current);
                      setTzOpen(true);
                      setTzSearch('');
                      setTzActiveIndex(0);
                    }}
                    onChange={(e) => {
                      setTzSearch(e.target.value);
                      setTzOpen(true);
                      setTzActiveIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        if (!tzOpen) {
                          setTzOpen(true);
                          setTzSearch('');
                        }
                        // WR-06: clamp first, then advance — never start from a
                        // stale index past the end of the current filtered list.
                        setTzActiveIndex((i) =>
                          Math.min(
                            Math.min(i, Math.max(0, filteredZones.length - 1)) + 1,
                            filteredZones.length - 1,
                          ),
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setTzActiveIndex((i) =>
                          Math.max(Math.min(i, Math.max(0, filteredZones.length - 1)) - 1, 0),
                        );
                      } else if (e.key === 'Enter') {
                        // WR-06: commit the CLAMPED active option so Enter selects
                        // the same row the user sees highlighted / AT announces.
                        if (tzOpen && filteredZones[tzActiveIndexClamped]) {
                          e.preventDefault();
                          selectTimezone(filteredZones[tzActiveIndexClamped]);
                        }
                      } else if (e.key === 'Tab') {
                        // WR-07: commit the highlighted option on Tab WITHOUT
                        // preventDefault, so focus still advances to Save and the
                        // admin can't tab away leaving raw search text uncommitted.
                        if (tzOpen && filteredZones[tzActiveIndexClamped]) {
                          selectTimezone(filteredZones[tzActiveIndexClamped]);
                        }
                      } else if (e.key === 'Escape') {
                        setTzOpen(false);
                        setTzSearch(null);
                      }
                    }}
                    onBlur={() => {
                      // WR-07: options call preventDefault() on onMouseDown, so a
                      // click never blurs the input first — but a real focus change
                      // (Tab handled above, or clicking elsewhere) still needs to
                      // close the listbox. Defer one tick so any in-flight option
                      // mousedown settles before we close.
                      tzBlurTimer.current = setTimeout(() => {
                        setTzOpen(false);
                        setTzSearch(null);
                      }, 0);
                    }}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: 'var(--space-2, 8px) var(--space-3, 12px)',
                      fontSize: 'var(--text-body-size, 15px)',
                      fontFamily: 'var(--font-family-base)',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--space-1, 4px)',
                      color: 'var(--color-text-primary)',
                      background: 'var(--color-surface, #ffffff)',
                      minHeight: '44px',
                    }}
                  />
                  {tzOpen && (
                    <ul
                      id="tz-listbox"
                      role="listbox"
                      aria-label="Timezones"
                      style={{
                        position: 'absolute',
                        zIndex: 10,
                        top: 'calc(100% + 4px)',
                        left: 0,
                        right: 0,
                        margin: 0,
                        padding: 'var(--space-1, 4px)',
                        listStyle: 'none',
                        maxHeight: '260px',
                        overflowY: 'auto',
                        background: 'var(--color-surface, #ffffff)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--space-1, 4px)',
                        boxShadow: '0 6px 20px rgba(0,0,0,0.12)',
                      }}
                    >
                      {filteredZones.length === 0 && (
                        <li
                          style={{
                            padding: 'var(--space-2, 8px) var(--space-3, 12px)',
                            color: 'var(--color-text-muted)',
                            fontSize: 'var(--text-body-size, 15px)',
                          }}
                        >
                          No matching timezones
                        </li>
                      )}
                      {filteredZones.map((tz, i) => {
                        // WR-06: highlight the clamped active row so the visual
                        // highlight matches aria-activedescendant exactly.
                        const active = i === tzActiveIndexClamped;
                        return (
                          <li
                            key={tz}
                            id={`tz-opt-${i}`}
                            role="option"
                            aria-selected={tz === effectiveTimezoneInput}
                            ref={
                              active
                                ? (el) => {
                                    el?.scrollIntoView({ block: 'nearest' });
                                  }
                                : undefined
                            }
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setTzActiveIndex(i)}
                            onClick={() => selectTimezone(tz)}
                            style={{
                              padding: 'var(--space-2, 8px) var(--space-3, 12px)',
                              fontSize: 'var(--text-body-size, 15px)',
                              fontFamily: 'var(--font-family-base)',
                              color: 'var(--color-text-primary)',
                              borderRadius: 'var(--space-1, 4px)',
                              cursor: 'pointer',
                              background: active ? 'var(--color-member-0, #4A90D9)' : 'transparent',
                              ...(active ? { color: '#ffffff' } : null),
                              minHeight: '44px',
                              display: 'flex',
                              alignItems: 'center',
                            }}
                          >
                            {tz}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Use detected zone affordance (D-02) */}
                {detectedTz && detectedTz !== effectiveTimezoneInput && (
                  <div style={{ marginBottom: 'var(--space-3, 12px)' }}>
                    <button
                      type="button"
                      onClick={() => setTimezoneInput(detectedTz)}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        fontSize: 'var(--text-label-size, 13px)',
                        color: 'var(--color-member-0, #4A90D9)',
                        fontFamily: 'var(--font-family-base)',
                        textDecoration: 'underline',
                      }}
                    >
                      Use detected: {detectedTz}
                    </button>
                  </div>
                )}

                {/* Save button */}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    disabled={timezoneSaveDisabled}
                    onClick={() => {
                      if (effectiveTimezoneInput) {
                        timezoneMutation.mutate(effectiveTimezoneInput);
                      }
                    }}
                    style={{
                      background: timezoneSaveDisabled
                        ? 'var(--color-border, #E2E4E9)'
                        : 'var(--color-member-0, #4A90D9)',
                      color: '#ffffff',
                      border: 'none',
                      cursor: timezoneSaveDisabled ? 'default' : 'pointer',
                      fontSize: 'var(--text-label-size, 13px)',
                      fontWeight: 600,
                      minHeight: '44px',
                      minWidth: '44px',
                      padding: '0 var(--space-6, 24px)',
                      borderRadius: 'var(--space-1, 4px)',
                      fontFamily: 'var(--font-family-base)',
                      transition: 'background 0.15s ease',
                    }}
                  >
                    {timezoneMutation.isPending ? 'Saving…' : 'Save'}
                  </button>
                </div>

                {timezoneMutation.isError && (
                  <div
                    style={{
                      color: 'var(--color-destructive)',
                      fontSize: 'var(--text-label-size, 13px)',
                      marginTop: 'var(--space-2, 8px)',
                      textAlign: 'right',
                    }}
                  >
                    Could not save timezone. Please check the value and try again.
                  </div>
                )}
              </>
            )}
          </section>
        </div>
        {/* end admin-panel-settings */}
      </div>
      {/* end centered content column */}

      {/* ── Success toast (D-08) ──────────────────────────────────────────────── */}
      {toast && (
        // WR-03: key on toast.id so an identical repeated message remounts and
        // aria-live re-announces it (and the dismiss timer restarts).
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          style={{
            position: 'fixed',
            bottom: phone
              ? 'calc(var(--bottom-chrome-h) + var(--space-4, 16px))'
              : 'var(--space-6, 24px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 400,
            background: 'var(--color-surface-raised, #ffffff)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--space-2, 8px)',
            boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
            padding: 'var(--space-3, 12px) var(--space-4, 16px)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2, 8px)',
            fontSize: 'var(--text-label-size, 13px)',
            fontWeight: 'var(--text-label-weight, 400)' as React.CSSProperties['fontWeight'],
            lineHeight: 'var(--text-label-line-height, 1.4)',
            fontFamily: 'var(--font-family-base)',
            color: 'var(--color-text-primary)',
            // WR-04: let the toast wrap instead of overflowing 90vw (nowrap + maxWidth
            // overflows and trips the layout suite's no-horizontal-overflow rule).
            maxWidth: '90vw',
          }}
        >
          <CheckCircle
            size={16}
            aria-hidden="true"
            style={{ color: 'var(--color-member-0)', flexShrink: 0 }}
          />
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Single unified MemberEditorSheet — handles edit + create modes (D-07) */}
      <MemberEditorSheet
        isOpen={editorOpen}
        onClose={() => setEditorOpen(false)}
        mode={editorMode}
        member={editorMember ?? undefined}
        triggerRef={editorTriggerRef}
        onToast={showToast}
      />
    </div>
  );
}

// ── MemberRow ──────────────────────────────────────────────────────────────

interface MemberRowProps {
  member: AdminMember;
  colorIndex: number;
  /** Called with the row element so focus can return to it on editor close */
  onEdit: (rowEl: HTMLElement) => void;
}

/**
 * Tappable member row (D-04): whole-row role="button" target with trailing
 * ChevronRight affordance. Opens MemberEditorSheet in edit mode on tap/click
 * or Enter/Space. Admin badge displayed when member.isAdmin.
 */
function MemberRow({ member, colorIndex, onEdit }: MemberRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);

  function handleActivate() {
    if (rowRef.current) {
      onEdit(rowRef.current);
    }
  }

  return (
    <div
      ref={rowRef}
      role="button"
      aria-label={`Edit ${member.displayName ?? 'Member'}`}
      tabIndex={0}
      onClick={handleActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleActivate();
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3, 12px)',
        minHeight: '44px',
        padding: 'var(--space-2, 8px) 0',
        borderBottom: '1px solid var(--color-border-subtle, var(--color-border))',
        cursor: 'pointer',
      }}
    >
      {/* Avatar swatch */}
      <div
        aria-hidden="true"
        style={{
          width: '32px',
          height: '32px',
          borderRadius: '50%',
          background: `var(--color-member-${colorIndex}, var(--color-member-0))`,
          flexShrink: 0,
        }}
      />

      {/* Name + credential status badge */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 'var(--text-body-size, 15px)',
            fontWeight: 400,
            color: 'var(--color-text-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {member.displayName ?? 'Member'}
        </div>

        {/* Credential status badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-1, 4px)',
            marginTop: '2px',
          }}
        >
          {member.hasCredential ? (
            <>
              <CheckCircle
                size={16}
                aria-hidden="true"
                style={{ color: 'var(--color-text-secondary)', flexShrink: 0 }}
              />
              <span
                style={{
                  fontSize: 'var(--text-label-size, 13px)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                Credential set
              </span>
            </>
          ) : (
            <>
              <AlertCircle
                size={16}
                aria-hidden="true"
                style={{ color: 'var(--color-text-muted)', flexShrink: 0 }}
              />
              <span
                style={{
                  fontSize: 'var(--text-label-size, 13px)',
                  color: 'var(--color-text-muted)',
                }}
              >
                No credential
              </span>
            </>
          )}
        </div>
      </div>

      {/* Admin badge — shown when member.isAdmin (UI-SPEC §Surface A) */}
      {member.isAdmin && (
        <span
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--color-member-0, #e8915a)',
            background: 'var(--color-surface-dim, #f7f7f8)',
            borderRadius: '4px',
            padding: '2px 6px',
            flexShrink: 0,
          }}
        >
          Admin
        </span>
      )}

      {/* Trailing chevron affordance */}
      <ChevronRight
        size={16}
        aria-hidden="true"
        style={{ color: 'var(--color-text-muted)', flexShrink: 0, marginLeft: 'var(--space-2)' }}
      />
    </div>
  );
}

// ── CalendarRadioRow ────────────────────────────────────────────────────────

interface CalendarRadioRowProps {
  calendar: AdminCalendar;
  isSelected: boolean;
  onSelect: () => void;
}

function CalendarRadioRow({ calendar, isSelected, onSelect }: CalendarRadioRowProps) {
  return (
    <div
      role="radio"
      aria-checked={isSelected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3, 12px)',
        minHeight: '44px',
        padding: 'var(--space-2, 8px) 0',
        cursor: 'pointer',
      }}
    >
      {/* Radio indicator: 20px circle */}
      <div
        aria-hidden="true"
        style={{
          width: '20px',
          height: '20px',
          borderRadius: '50%',
          flexShrink: 0,
          border: isSelected ? 'none' : '2px solid var(--color-border)',
          background: isSelected ? 'var(--color-member-0, #4A90D9)' : 'transparent',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {isSelected && (
          <div
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: '#ffffff',
            }}
          />
        )}
      </div>

      {/* Calendar name */}
      <span
        style={{
          fontSize: 'var(--text-body-size, 15px)',
          fontWeight: 400,
          color: 'var(--color-text-primary)',
          flex: 1,
        }}
      >
        {calendar.displayName}
      </span>

      {/* Currently shared label */}
      {calendar.isShared && (
        <span
          style={{
            fontSize: 'var(--text-label-size, 13px)',
            fontWeight: 400,
            color: 'var(--color-member-0, #4A90D9)',
          }}
        >
          Currently shared
        </span>
      )}
    </div>
  );
}

// ── EmptyCalendarsState ─────────────────────────────────────────────────────

function EmptyCalendarsState() {
  return (
    <div
      style={{
        padding: 'var(--space-8, 32px) 0',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          fontSize: 'var(--text-body-size, 15px)',
          fontWeight: 600,
          color: 'var(--color-text-primary)',
          marginBottom: 'var(--space-2, 8px)',
        }}
      >
        No calendars synced yet
      </div>
      <div
        style={{
          fontSize: 'var(--text-label-size, 13px)',
          color: 'var(--color-text-secondary)',
          lineHeight: 1.5,
        }}
      >
        Calendars sync automatically. Check back after the first sync completes.
      </div>
    </div>
  );
}
