"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";

interface Entry {
  label: string;
  status: string;
  save: () => void;
}
let current: Entry[] = [];
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const empty: Entry[] = [];
export function useSaveEntries() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => empty,
  );
}
export function useSaveStatus(
  label: string,
  status: string,
  save: () => unknown,
) {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    if (!status) return;
    const entry = {
      label,
      status,
      save: () => {
        void latest.current();
      },
    };
    current = [...current, entry];
    listeners.forEach((fn) => fn());
    return () => {
      current = current.filter((it) => it !== entry);
      listeners.forEach((fn) => fn());
    };
  }, [label, status]);
}
