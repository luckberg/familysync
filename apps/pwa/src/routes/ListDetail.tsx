/**
 * ListDetail — Single list view (/lists/:listId).
 *
 * PLACEHOLDER: This is a stub route component for Plan 04-01.
 * The full implementation (items, SSE, drag-to-reorder, etc.) is built in Plan 04-04.
 *
 * Purpose: allows react-router's /lists/:listId route to resolve without error
 * so the BottomTabBar NavLink and any deep-link won't 404.
 */

export function ListDetail() {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        gap: '12px',
        fontFamily: 'var(--font-family-base)',
        padding: '0 var(--space-4, 16px)',
        textAlign: 'center',
        paddingBottom: 'calc(56px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div
        style={{
          fontSize: 'var(--text-heading-size, 18px)',
          fontWeight: 600,
          color: 'var(--color-text-primary)',
        }}
      >
        List view coming soon
      </div>
      <div
        style={{
          fontSize: 'var(--text-body-size, 15px)',
          color: 'var(--color-text-muted)',
        }}
      >
        Full list detail with live sync is being built in Phase 4 Plan 4.
      </div>
    </div>
  )
}
