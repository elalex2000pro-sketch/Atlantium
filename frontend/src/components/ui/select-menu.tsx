"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export interface SelectMenuOption {
  value: string;
  label: string;
  dotColor?: string;
  meta?: string;
  disabled?: boolean;
}

export interface SelectMenuProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectMenuOption[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  size?: "sm" | "default";
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  disabled?: boolean;
  align?: "left" | "right";
}

export function SelectMenu({
  value,
  onValueChange,
  options,
  placeholder = "Seleccionar…",
  ariaLabel,
  id,
  size = "sm",
  className,
  triggerClassName,
  menuClassName,
  disabled = false,
  align = "left",
}: SelectMenuProps) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${generatedId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [position, setPosition] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  }>({
    top: 0,
    left: 0,
    width: 180,
    maxHeight: 280,
    openUp: false,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const estimatedWidth = Math.max(rect.width, 180);
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(300, openUp ? spaceAbove - 6 : spaceBelow - 6));

    let left = align === "right" ? rect.right - estimatedWidth : rect.left;
    if (left + estimatedWidth > viewportW - 12) {
      left = Math.max(12, viewportW - estimatedWidth - 12);
    }
    if (left < 12) left = 12;

    setPosition({
      top: openUp ? undefined : rect.bottom + 6,
      bottom: openUp ? viewportH - rect.top + 6 : undefined,
      left,
      width: estimatedWidth,
      maxHeight,
      openUp,
    });
  }, [align]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setActiveIndex(-1);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const handleScrollOrResize = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      updatePosition();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, options, value, updatePosition, closeMenu]);

  const moveFocus = (delta: number) => {
    if (!options.length) return;
    let next = activeIndex;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      else moveFocus(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setOpen(true);
      else moveFocus(-1);
    } else if (event.key === "Enter" || event.key === " ") {
      if (open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
        event.preventDefault();
        onValueChange(options[activeIndex].value);
        closeMenu(true);
      } else if (!open) {
        event.preventDefault();
        setOpen(true);
      }
    } else if (event.key === "Tab" && open) {
      closeMenu(false);
    }
  };

  return (
    <div className={cn("relative inline-block max-w-full", className)}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={cn(
          "inline-flex w-full min-w-0 items-center justify-between gap-2 rounded-[10px] border border-[var(--ws-border)] bg-white/75 px-2.5 text-left font-medium text-foreground transition-colors hover:bg-black/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.04] dark:hover:bg-white/[0.07]",
          size === "sm" ? "h-8 text-[12.5px]" : "h-9 text-[13px]",
          triggerClassName,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selectedOption?.dotColor ? (
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: selectedOption.dotColor }}
            />
          ) : null}
          <span className={cn("truncate", !selectedOption && "text-muted-foreground")}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {mounted
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  ref={menuRef}
                  id={listboxId}
                  role="listbox"
                  data-select-menu-portal="true"
                  aria-labelledby={triggerId}
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98, y: position.openUp ? 4 : -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: position.openUp ? 4 : -4 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.14, ease: [0.22, 1, 0.36, 1] }}
                  style={{
                    position: "fixed",
                    top: position.top,
                    bottom: position.bottom,
                    left: position.left,
                    minWidth: position.width,
                    maxWidth: "min(24rem, calc(100vw - 24px))",
                    maxHeight: position.maxHeight,
                    zIndex: 90,
                  }}
                  className={cn(
                    "ws-surface overflow-y-auto overscroll-contain rounded-[14px] border border-black/[0.09] !bg-white/95 p-1.5 shadow-lg backdrop-blur-xl dark:border-white/[0.11] dark:!bg-[#242424]/[0.96]",
                    menuClassName,
                  )}
                >
                  {options.map((option, index) => {
                    const selected = option.value === value;
                    const highlighted = index === activeIndex;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        disabled={option.disabled}
                        onMouseEnter={() => !option.disabled && setActiveIndex(index)}
                        onClick={() => {
                          if (option.disabled) return;
                          onValueChange(option.value);
                          closeMenu(true);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between gap-2.5 rounded-[8px] px-2.5 py-2 max-md:min-h-11 text-left text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                          highlighted
                            ? "bg-black/[0.06] text-foreground dark:bg-white/[0.09]"
                            : "text-foreground/90 hover:bg-black/[0.045] dark:hover:bg-white/[0.07]",
                          selected && "font-medium",
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          {option.dotColor ? (
                            <span
                              aria-hidden
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: option.dotColor }}
                            />
                          ) : null}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{option.label}</span>
                            {option.meta ? (
                              <span className="block truncate text-[11px] font-normal text-muted-foreground">
                                {option.meta}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {selected ? (
                          <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-foreground" />
                        ) : null}
                      </button>
                    );
                  })}
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </div>
  );
}
