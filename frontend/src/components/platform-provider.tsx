"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

import { useAuth } from "@/components/auth-provider";
import { SurveyEntryModal } from "@/components/surveys/survey-entry-modal";
import { platformApi, type EffectiveFeature, type PlatformState } from "@/lib/admin-api";
import { TelemetryTracker, mapPathToSection } from "@/lib/telemetry";

interface PlatformContextValue {
  state: PlatformState | null;
  loading: boolean;
  getFeatureForPath: (pathname: string) => EffectiveFeature | null;
  refreshPlatform: () => Promise<void>;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

const REFRESH_INTERVAL_MS = 2 * 60_000;

export function PlatformProvider({
  children,
  suppressEntrySurveys = false,
}: {
  children: ReactNode;
  suppressEntrySurveys?: boolean;
}) {
  const { user } = useAuth();
  const pathname = usePathname() ?? "/";
  const [state, setState] = useState<PlatformState | null>(null);
  const [loading, setLoading] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const trackerRef = useRef<TelemetryTracker | null>(null);

  const refreshPlatform = useCallback(async () => {
    if (!user) {
      setState(null);
      return;
    }
    setLoading(true);
    try {
      const next = await platformApi.state();
      setState(next);
    } catch {
      // Degradación silenciosa: si hay fallo temporal de red no se bloquea la app.
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setState(null);
      setDismissedIds([]);
      return;
    }
    void refreshPlatform();
    const interval = window.setInterval(() => {
      void refreshPlatform();
    }, REFRESH_INTERVAL_MS);
    const onFocus = () => void refreshPlatform();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [user, refreshPlatform]);

  // Telemetría operativa ligera (sin contenido privado ni pulsaciones).
  useEffect(() => {
    if (!user) {
      trackerRef.current?.stop();
      trackerRef.current = null;
      return;
    }
    const tracker = new TelemetryTracker();
    tracker.start(pathname);
    trackerRef.current = tracker;
    return () => {
      tracker.stop();
      if (trackerRef.current === tracker) trackerRef.current = null;
    };
    // Solo se crea/destruye al cambiar de cuenta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    trackerRef.current?.setPath(pathname);
  }, [pathname]);

  const getFeatureForPath = useCallback(
    (targetPath: string): EffectiveFeature | null => {
      if (!state) return null;
      const section = mapPathToSection(targetPath);
      if (section === "admin" || section === "other" || section === "settings") {
        return null;
      }
      return state.features[section] ?? null;
    },
    [state],
  );

  const handleSurveyCompleted = useCallback((surveyId: string) => {
    setState((current) => {
      if (!current) return current;
      const remaining = current.pending_entry_surveys.filter((s) => s.id !== surveyId);
      return {
        ...current,
        pending_entry_surveys: remaining,
        unread_notifications_count: Math.max(0, current.unread_notifications_count - 1),
      };
    });
  }, []);

  const handleCloseTemporary = useCallback((surveyId: string) => {
    setDismissedIds((current) => (current.includes(surveyId) ? current : [...current, surveyId]));
  }, []);

  const blockedPopupRoute =
    suppressEntrySurveys ||
    pathname === "/login" ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/surveys") ||
    pathname.startsWith("/library/");

  const activeEntrySurvey = useMemo(() => {
    if (!user || blockedPopupRoute || !state) return null;
    return (
      state.pending_entry_surveys.find((survey) => !dismissedIds.includes(survey.id)) ?? null
    );
  }, [user, blockedPopupRoute, state, dismissedIds]);

  const value = useMemo<PlatformContextValue>(
    () => ({ state, loading, getFeatureForPath, refreshPlatform }),
    [state, loading, getFeatureForPath, refreshPlatform],
  );

  return (
    <PlatformContext.Provider value={value}>
      {children}
      <SurveyEntryModal
        survey={activeEntrySurvey}
        onCompleted={(id) => handleSurveyCompleted(id)}
        onCloseTemporary={handleCloseTemporary}
      />
    </PlatformContext.Provider>
  );
}

export function usePlatform(): PlatformContextValue {
  const context = useContext(PlatformContext);
  if (!context) {
    return {
      state: null,
      loading: false,
      getFeatureForPath: () => null,
      refreshPlatform: async () => undefined,
    };
  }
  return context;
}
