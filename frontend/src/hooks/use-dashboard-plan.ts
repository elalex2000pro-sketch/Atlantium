"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/api";
import { LOCAL_CACHE_EVENT } from "@/lib/local-cache";
import type { DailyAgenda, OptimizedPlan } from "@/lib/types";

/** El GET del plan escribe las ventanas que leerá la agenda. Una notificación
 * durante el cálculo pide otra pasada, nunca dos escrituras en paralelo. */
export function useDashboardPlan(onReady: () => void) {
  const [plan, setPlan] = useState<OptimizedPlan | null>(null);
  const [agenda, setAgenda] = useState<DailyAgenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [outdated, setOutdated] = useState(false);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  const cancelDeferred = useRef<() => void>();

  const load = useCallback((): Promise<boolean> => {
    if (inFlight.current) {
      pending.current = true;
      return inFlight.current;
    }
    cancelDeferred.current?.();
    setLoading(true);

    const run = async () => {
      let fresh = false;
      function markCached(event: Event) {
        const path = (event as CustomEvent<{ path: string }>).detail?.path;
        if (path === "/api/v1/tasks/optimized" || path === "/api/v1/schedule/today") fresh = false;
      }
      window.addEventListener(LOCAL_CACHE_EVENT, markCached);
      try {
        do {
          pending.current = false;
          fresh = true;
          try {
            const updated = await api.optimizedPlan();
            if (mounted.current) setPlan(updated);
          } catch {
            fresh = false;
          }
          if (!mounted.current) return false;
          if (pending.current) continue;
          try {
            const result = await api.today();
            if (mounted.current) setAgenda(result);
          } catch {
            fresh = false;
          }
        } while (pending.current && mounted.current);
      } finally {
        window.removeEventListener(LOCAL_CACHE_EVENT, markCached);
        inFlight.current = null;
      }

      if (!mounted.current) return false;
      setOutdated(!fresh);
      setLoading(false);
      if ("requestIdleCallback" in window) {
        const id = window.requestIdleCallback(onReady, { timeout: 1500 });
        cancelDeferred.current = () => window.cancelIdleCallback(id);
      } else {
        const id = setTimeout(onReady, 250);
        cancelDeferred.current = () => clearTimeout(id);
      }
      return fresh;
    };

    inFlight.current = run();
    return inFlight.current;
  }, [onReady]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      cancelDeferred.current?.();
    };
  }, [load]);

  return { agenda, plan, loading, outdated, load };
}
