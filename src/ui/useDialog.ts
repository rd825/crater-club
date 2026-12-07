import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** Modal keyboard behaviour for an overlay: when it opens, move focus inside (to the element
 *  marked `data-autofocus`, else the dialog itself, which needs `tabIndex={-1}`), and keep Tab
 *  cycling within it so focus can't wander onto the HUD underneath.
 *
 *  Focus is deliberately NOT handed back to the opener on close. The opener is usually a HUD
 *  button, and the game's keyboard controls ignore key presses that land on a button — letting
 *  focus fall back to the page keeps the arrows and Space working the moment play resumes. */
export function useDialog(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [ref]);
}

/** Close a sheet with a tap or click on the dimmed backdrop around it. The press has to start on
 *  the backdrop too: a drag that began inside the sheet (selecting text, scrolling a list) and
 *  ended outside it must not close the sheet. Spread the result on the `.overlay` element. */
export function useBackdropClose(close: () => void): { onPointerDown: (e: React.PointerEvent) => void; onClick: (e: React.MouseEvent) => void } {
  const down = useRef(false);
  return {
    onPointerDown: (e) => { down.current = e.target === e.currentTarget; },
    onClick: (e) => { if (down.current && e.target === e.currentTarget) close(); down.current = false; },
  };
}
