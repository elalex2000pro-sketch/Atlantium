"use client";

import { useEffect, useRef, type RefObject } from "react";

import { lockBodyScroll } from "@/lib/scroll-lock";

const TABBABLE = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]';

/** Mantiene el foco en el diálogo incluso cuando un envío deshabilita todos los controles. */
export function useDialogFocus({
  open,
  dialog,
  onClose,
  initialFocus,
  returnFocus,
}: {
  open: boolean;
  dialog: RefObject<HTMLElement>;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement>;
  returnFocus?: RefObject<HTMLElement>;
}) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    const root = dialog.current;
    if (!open || !root) return;
    const previous = returnFocus?.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const unlock = lockBodyScroll();
    const controls = () => Array.from(root.querySelectorAll<HTMLElement>(TABBABLE))
      .filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0);
    const focusInside = () => {
      const first = initialFocus?.current;
      (first && !first.matches(":disabled") ? first : controls()[0] ?? root).focus({ preventScroll: true });
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !root.contains(event.target) &&
          !(event.target instanceof Element && event.target.closest('[aria-modal="true"]'))) {
        focusInside();
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (!root.contains(document.activeElement) && document.activeElement?.closest('[aria-modal="true"]')) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab") {
        const items = controls();
        const index = items.findIndex(item => item === document.activeElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
          event.preventDefault();
          (items[event.shiftKey ? items.length - 1 : 0] ?? root).focus();
        }
      }
    };
    focusInside();
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus);
      unlock();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, dialog, initialFocus, returnFocus]);
}
