"use client";
import { useEffect, useRef } from "react";
import { preferences, updatePreferences } from "@/lib/workspace";

export function useWorkspaceView<T extends object>(
  owner: string | null | undefined,
  name: string,
  value: T,
  restore: (data: T) => void,
) {
  const latest = useRef(restore);
  latest.current = restore;
  const serialized = JSON.stringify(value);
  const skip = useRef(false);
  useEffect(() => {
    if (!owner) return;
    const stored = preferences(owner).views?.[name];
    skip.current = !!stored;
    if (
      stored &&
      typeof stored === "object" &&
      !location.search &&
      !location.hash
    )
      latest.current(stored as T);
  }, [owner, name]);
  useEffect(() => {
    if (!owner || location.search || location.hash) return;
    if (skip.current) {
      skip.current = false;
      return;
    }
    try {
      updatePreferences(owner, {
        views: { ...preferences(owner).views, [name]: JSON.parse(serialized) },
      });
    } catch {}
  }, [owner, name, serialized]);
}
export function useWorkspaceRefresh(refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const update = () => latest.current();
    window.addEventListener("atl-refresh", update);
    return () => window.removeEventListener("atl-refresh", update);
  }, []);
}
