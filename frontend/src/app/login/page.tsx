"use client";

import { lazy, Suspense, useState } from "react";
import { BookOpen, Check, Clock3, Loader2 } from "lucide-react";

import { Logo } from "@/components/logo";
import { usePreferences } from "@/components/preferences-provider";
import { WindowControls } from "@/components/window-controls";
import { AccessForm, type AccessMode } from "./access-form";
import styles from "./login.module.css";

const PasswordRecovery = lazy(() =>
  import("@/components/password-recovery").then((module) => ({
    default: module.PasswordRecovery,
  })),
);

function Brand() {
  return (
    <div className={styles.brand}>
      <span><Logo className="h-7 w-7" /></span>
      Atlantium
    </div>
  );
}

function AgendaPreview() {
  return (
    <aside data-access-cover className={styles.cover} aria-label="Atlantium">
      <Brand />
      <div>
        <p className={styles.handwriting}>
          Tu día de clase
          <svg aria-hidden="true" viewBox="0 0 235 15" fill="none">
            <path d="M3 11Q101-3 232 6M43 13Q117 5 188 9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>
        </p>
        <p className={styles.caption}>Organiza las entregas, abre tus apuntes y reserva tiempo para repasar.</p>
      </div>
      <div className={styles.paper}>
        <div className={styles.date}>Miércoles, 14 de octubre <span>Ejemplo</span></div>
        <ul>
          <li>
            <time>09:00</time><Check aria-hidden="true" />
            <span>Entregar el comentario<small>Literatura</small></span>
          </li>
          <li>
            <time>11:30</time><BookOpen aria-hidden="true" />
            <span>Apuntes de genética<small>Biología</small></span>
          </li>
          <li>
            <time>17:00</time><Clock3 aria-hidden="true" />
            <span>Repasar funciones<small>Matemáticas · 25 min</small></span>
          </li>
        </ul>
      </div>
    </aside>
  );
}

const modes = { login: "Entrar", register: "Crear cuenta" } as const;

export default function LoginPage() {
  const { isDesktop, desktopTitlebar, useCustomTitlebar } = usePreferences();
  const customFrame = isDesktop && (desktopTitlebar?.effectiveCustomTitlebar ?? useCustomTitlebar);
  const [mode, setMode] = useState<AccessMode>("login");
  const [recovery, setRecovery] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  function switchTab(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (busy || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "login" : event.key === "End" ? "register"
      : mode === "login" ? "register" : "login";
    setMode(next);
    document.getElementById(`access-${next}`)?.focus();
  }

  return (
    <main className={styles.stage}>
      <div className={styles.window}>
        {customFrame && (
          <div className="app-drag relative flex h-11 items-center border-b border-border px-4">
            <WindowControls />
            <span className="pointer-events-none absolute inset-x-0 text-center text-[13px] font-medium">
              Atlantium
            </span>
          </div>
        )}
        <div className={styles.split}>
          <AgendaPreview />
          <div data-access-panel className={styles.panel}>
            <div className={styles.mobileBrand}><Brand /></div>
            {recovery ? (
              <Suspense fallback={
                <p role="status" className="flex items-center justify-center gap-2 py-16 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Preparando la recuperación…
                </p>
              }>
                <PasswordRecovery initialEmail={email} onBack={(value) => {
                  setEmail(value ?? email);
                  setRecovery(false);
                  requestAnimationFrame(() => document.getElementById("password")?.focus());
                }} />
              </Suspense>
            ) : (
              <>
                <div role="tablist" aria-label="Acceso o registro" className={styles.tabs}>
                  {(Object.keys(modes) as AccessMode[]).map((value) => (
                    <button
                      key={value}
                      type="button"
                      id={`access-${value}`}
                      role="tab"
                      aria-controls="access-panel"
                      aria-selected={mode === value}
                      tabIndex={mode === value ? 0 : -1}
                      disabled={busy}
                      onClick={() => setMode(value)}
                      onKeyDown={switchTab}
                    >
                      {modes[value]}
                    </button>
                  ))}
                </div>
                <div id="access-panel" role="tabpanel" aria-labelledby={`access-${mode}`}>
                  {/* Desmontar al cambiar de modo evita trasladar secretos a otro formulario. */}
                  <AccessForm key={mode} mode={mode} email={email} setEmail={setEmail}
                    busy={busy} setBusy={setBusy} onRecover={() => setRecovery(true)} />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
