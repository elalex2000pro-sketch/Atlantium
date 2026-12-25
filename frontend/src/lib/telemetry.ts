// Telemetría operativa ligera (sin contenido privado ni registro de pulsaciones).
import { apiBase, tokenStore } from "@/lib/api";
import { WEB_APP_VERSION } from "@/lib/app-update";

export type TelemetryEvent = {
  event_type: "session_start" | "section_view" | "action" | "client_error" | "heartbeat";
  section: string;
  duration_seconds: number;
  app_version: string;
  platform: "web" | "desktop";
  meta?: {
    error_code?: string;
    status_code?: number;
    route_group?: string;
    action_name?: string;
  };
};

export function mapPathToSection(pathname: string): string {
  if (!pathname || pathname === "/") return "dashboard";
  if (pathname.startsWith("/planner") || pathname.startsWith("/calendar")) return "planner";
  if (pathname.startsWith("/schedule")) return "schedule";
  if (pathname.startsWith("/focus")) return "focus";
  if (pathname.startsWith("/library")) return "library";
  if (
    pathname.startsWith("/academics") ||
    pathname.startsWith("/subjects") ||
    pathname.startsWith("/exams")
  ) {
    return "academics";
  }
  if (pathname.startsWith("/office")) return "office";
  if (
    pathname.startsWith("/documents") ||
    pathname.startsWith("/notebooks") ||
    pathname.startsWith("/files")
  ) {
    return "documents";
  }
  if (pathname.startsWith("/review")) return "review";
  if (pathname.startsWith("/classes")) return "classes";
  if (pathname.startsWith("/chat")) return "chat";
  if (pathname.startsWith("/localsend")) return "localsend";
  if (pathname.startsWith("/settings")) return "settings";
  if (pathname.startsWith("/surveys")) return "surveys";
  if (pathname.startsWith("/admin")) return "admin";
  return "other";
}

function detectPlatform(): "web" | "desktop" {
  if (typeof window !== "undefined" && Boolean((window as { autopilotDesktop?: unknown }).autopilotDesktop)) {
    return "desktop";
  }
  return "web";
}

const FLUSH_INTERVAL_MS = 60_000;
const MAX_BUFFER = 20;

export class TelemetryTracker {
  private buffer: TelemetryEvent[] = [];
  private activeSection = "dashboard";
  private visibleSince: number | null = null;
  private timer: number | null = null;
  private disposed = false;

  start(initialPath: string): void {
    if (typeof window === "undefined") return;
    this.activeSection = mapPathToSection(initialPath);
    if (!document.hidden) this.visibleSince = Date.now();
    this.push({
      event_type: "session_start",
      section: this.activeSection,
      duration_seconds: 0,
    });
    this.timer = window.setInterval(() => {
      this.recordActiveTime();
      this.flush();
    }, FLUSH_INTERVAL_MS);
    document.addEventListener("visibilitychange", this.handleVisibility);
    window.addEventListener("error", this.handleError);
    window.addEventListener("unhandledrejection", this.handleRejection);
    window.addEventListener("pagehide", this.handleHide);
  }

  setPath(pathname: string): void {
    const next = mapPathToSection(pathname);
    if (next === this.activeSection) return;
    this.recordActiveTime();
    this.activeSection = next;
    if (!document.hidden) this.visibleSince = Date.now();
    this.push({ event_type: "section_view", section: next, duration_seconds: 0 });
  }

  stop(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.recordActiveTime();
    this.flush();
    if (this.timer !== null) window.clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    window.removeEventListener("error", this.handleError);
    window.removeEventListener("unhandledrejection", this.handleRejection);
    window.removeEventListener("pagehide", this.handleHide);
  }

  private recordActiveTime(): void {
    if (this.visibleSince === null) return;
    const elapsedSec = Math.min(3600, Math.floor((Date.now() - this.visibleSince) / 1000));
    this.visibleSince = document.hidden ? null : Date.now();
    if (elapsedSec >= 5) {
      this.push({
        event_type: "heartbeat",
        section: this.activeSection,
        duration_seconds: elapsedSec,
      });
    }
  }

  private push(partial: Pick<TelemetryEvent, "event_type" | "section" | "duration_seconds" | "meta">): void {
    if (this.disposed || this.buffer.length >= MAX_BUFFER) return;
    this.buffer.push({
      ...partial,
      app_version: WEB_APP_VERSION || "1.8.0",
      platform: detectPlatform(),
    });
    if (this.buffer.length >= MAX_BUFFER) this.flush();
  }

  private flush(): void {
    if (this.buffer.length === 0) return;
    const token = tokenStore.get();
    if (!token) {
      this.buffer = [];
      return;
    }
    const batch = this.buffer.splice(0, MAX_BUFFER);
    try {
      void fetch(`${apiBase()}/api/v1/platform/telemetry`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ events: batch }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Silencioso: la telemetría nunca debe afectar a la UX del alumno.
    }
  }

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.recordActiveTime();
      this.flush();
    } else {
      this.visibleSince = Date.now();
    }
  };

  private handleHide = (): void => {
    this.recordActiveTime();
    this.flush();
  };

  private handleError = (event: ErrorEvent): void => {
    const errName = event.error instanceof Error ? event.error.name : "Error";
    this.push({
      event_type: "client_error",
      section: this.activeSection,
      duration_seconds: 0,
      meta: { error_code: String(errName).slice(0, 48), route_group: this.activeSection },
    });
  };

  private handleRejection = (event: PromiseRejectionEvent): void => {
    const errName = event.reason instanceof Error ? event.reason.name : "UnhandledRejection";
    this.push({
      event_type: "client_error",
      section: this.activeSection,
      duration_seconds: 0,
      meta: { error_code: String(errName).slice(0, 48), route_group: this.activeSection },
    });
  };
}
