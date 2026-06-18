/**
 * useFocusTrap — Tab / Shift+Tab focus cycling within a dialog (IN-05).
 *
 * Extracted from the verbatim-duplicated handleDialogKeyDown in EventForm.tsx and
 * SeriesEditPrompt.tsx so a future fix (handling disabled/hidden elements, radio-group
 * focus, etc.) lands in one place.
 *
 * Returns a keydown handler to spread onto the dialog container's `onKeyDown`. The
 * handler queries the dialog's focusable descendants on each keydown:
 *   - Tab on the last focusable element wraps to the first.
 *   - Shift+Tab on the first focusable element wraps to the last.
 *
 * No external library — keeps the zero-dependency posture of the original inline impl.
 *
 * @param dialogRef - ref to the dialog container element
 */
import type { KeyboardEvent, RefObject } from 'react';

export function useFocusTrap(
  dialogRef: RefObject<HTMLDivElement | null>,
): (e: KeyboardEvent<HTMLDivElement>) => void {
  return (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !dialogRef.current) return;

    const focusable = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => {
      // Exclude disabled / explicitly-untabbable nodes …
      if (el.hasAttribute('disabled') || el.getAttribute('tabindex') === '-1') return false;
      // … and nodes that are not actually rendered/visible (WR-01). A focusable
      // inside a hidden/collapsed block would otherwise become the computed
      // first/last and `last.focus()` would no-op, leaking Tab to background
      // content that `aria-modal="true"` promises is unreachable.
      if (el.hasAttribute('hidden') || el.offsetParent === null) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    // Containment guard (IN-01): if focus has somehow landed outside the dialog
    // (programmatic focus, browser quirk), neither boundary condition below
    // matches and Tab would walk background content. Pull focus back to the
    // first focusable instead of relying on a boundary-only trap.
    if (!dialogRef.current.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
      return;
    }

    if (e.shiftKey) {
      // Shift+Tab: if on first element, wrap to last
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      // Tab: if on last element, wrap to first
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
}
