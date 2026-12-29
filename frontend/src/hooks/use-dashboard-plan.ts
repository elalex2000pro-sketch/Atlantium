"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/api";
import { LOCAL_CACHE_EVENT } from "@/lib/local-cache";
import { hydrateQuery, readQuerySync } from "@/lib/query-cache";
import type { DailyAgenda, OptimizedPlan } from "@/lib/types";

const PLAN_PATH = "/api/v1/tasks/optimized";
const AGENDA_PATH = "/api/v1/schedule/today";

/** El GET del plan escribe las ventanas que leerá la agenda. Una notificación
 * durante el cálculo pide otra pasada, nunca dos escrituras en paralelo. */
export function useDashboardPlan(onReady: () => void) {
  const initialPlan = readQuerySync<OptimizedPlan>(PLAN_PATH);
  const initialAgenda = readQuerySync<DailyAgenda>(AGENDA_PATH);
  const [plan, setPlan] = useState<OptimizedPlan | null>(() => initialPlan);
  const [agenda, setAgenda] = useState<DailyAgenda | null>(() => initialAgenda);
  const [loading, setLoading] = useState(() => !initialPlan && !initialAgenda);
  const [outdated, setOutdated] = useState(false);
  const hasCachedDataRef = useRef(Boolean(initialPlan || initialAgenda));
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
    if (!hasCachedDataRef.current) {
      setLoading(true);
    }

    const run = async () => {
      let fresh = false;
      function markCached(event: Event) {
        const path = (event as CustomEvent<{ path: string }>).detail?.path;
        if (path === PLAN_PATH || path === AGENDA_PATH) fresh = false;
      }
      window.addEventListener(LOCAL_CACHE_EVENT, markCached);
      try {
        // En arranque en frío sin L1, hidrata desde L2 (IndexedDB) en pocos ms
        // antes de esperar al backend para pintar el contenido al instante.
        if (!hasCachedDataRef.current) {
          const [cachedPlan, cachedAgenda] = await Promise.all([
            hydrateQuery<OptimizedPlan>(PLAN_PATH),
            hydrateQuery<DailyAgenda>(AGENDA_PATH),
          ]);
          if (mounted.current && (cachedPlan || cachedAgenda)) {
            if (cachedPlan) setPlan(cachedPlan);
            if (cachedAgenda) setAgenda(cachedAgenda);
            hasCachedDataRef.current = true;
            setLoading(false);
          }
        }
        do {
          pending.current = false;
          fresh = true;
          try {
            const updated = await api.optimizedPlan();
            if (mounted.current) {
              setPlan(updated);
              hasCachedDataRef.current = true;
            }
          } catch {
            fresh = false;
          }
          if (!mounted.current) return false;
          if (pending.current) continue;
          try {
            const result = await api.today();
            if (mounted.current) {
              setAgenda(result);
              hasCachedDataRef.current = true;
            }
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
