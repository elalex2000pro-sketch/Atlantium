"use client";

import { useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Cloud, HardDrive, Loader2, Shield, Trash2 } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { SettingsCard } from "./settings-ui";

const DELETE_CONFIRMATION_WORD = "ELIMINAR";

export function PrivacyAccountSection() {
  const { user, completeAccountDeletion } = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    Boolean(user?.id) &&
    !busy &&
    password.length > 0 &&
    confirmation.trim() === DELETE_CONFIRMATION_WORD;

  function openConfirmation() {
    setConfirmOpen(true);
    setError(null);
  }

  function closeConfirmation() {
    if (busy) return;
    setConfirmOpen(false);
    setPassword("");
    setConfirmation("");
    setError(null);
  }

  async function handleDeleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.id || !canSubmit) return;

    const targetAccountId = user.id;
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount({
        password,
        confirmation: confirmation.trim(),
      });
      await completeAccountDeletion(targetAccountId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo eliminar tu cuenta. Revisa tu contraseña e inténtalo de nuevo.",
      );
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      icon={Shield}
      id="setting-privacy"
      title="Privacidad y tus datos"
      description="Qué guardamos en el servidor, qué vive solo en tu dispositivo y cómo eliminar tu cuenta."
    >
      <div className="space-y-4">
        <div
          data-privacy-notice="true"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          <div className="rounded-xl border border-slate-200/80 bg-white/55 p-3 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div className="mb-1.5 flex items-center gap-2">
              <Cloud className="h-3.5 w-3.5 text-[#0a84ff]" />
              <p className="text-[12px] font-semibold text-slate-800 dark:text-white/90">
                En el servidor
              </p>
            </div>
            <p className="text-[11px] leading-4 text-slate-600 dark:text-white/60">
              Se guardan tu perfil, tareas, horarios, notas, clases compartidas, chat y archivos
              subidos a la nube para sincronizarlos entre tus dispositivos. Si envías un reporte,
              se guarda con tu cuenta, la sección, la versión disponible y la plataforma.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white/55 p-3 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div className="mb-1.5 flex items-center gap-2">
              <HardDrive className="h-3.5 w-3.5 text-emerald-500" />
              <p className="text-[12px] font-semibold text-slate-800 dark:text-white/90">
                Solo en tu dispositivo
              </p>
            </div>
            <p className="text-[11px] leading-4 text-slate-600 dark:text-white/60">
              Tus PDFs de Biblioteca, subrayados, pizarras locales y borradores se almacenan solo en
              este navegador (IndexedDB y localStorage). También puede haber una copia de la
              pregunta de recuperación asociada a tu correo.
            </p>
          </div>
        </div>

        <p className="text-[11px] leading-4 text-slate-500 dark:text-white/55">
          No vendemos tus datos, no mostramos anuncios ni realizamos seguimiento individual.
        </p>

        <div
          id="setting-delete-account"
          className="rounded-xl border border-rose-300/45 bg-rose-500/[0.04] p-3.5 backdrop-blur-md dark:border-rose-400/20 dark:bg-rose-500/[0.06]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[12.5px] font-semibold text-rose-700 dark:text-rose-200">
                Eliminar mi cuenta y mis datos
              </p>
              <p className="text-[11px] leading-4 text-slate-600 dark:text-white/60">
                Se eliminará tu cuenta y se intentarán borrar sus datos locales en este navegador.
                Los archivos del servidor que ya no estén en uso pueden tardar en eliminarse.
                Las copias exportadas y los datos locales de otros dispositivos se conservan.
              </p>
              <p className="mt-1 text-[11px] leading-4 text-slate-600 dark:text-white/60">
                Antes de eliminar la cuenta, exporta tus datos de estudio y descarga por separado
                los archivos y documentos de Office que quieras conservar. El JSON no incluye
                su contenido. Guarda también una copia ZIP de tu Biblioteca local.
              </p>
            </div>
            {!confirmOpen && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={openConfirmation}
                data-delete-account-open="true"
                className="border-rose-300/70 text-rose-700 hover:bg-rose-500/10 hover:text-rose-800 dark:border-rose-400/30 dark:text-rose-200 dark:hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Eliminar mi cuenta y mis datos
              </Button>
            )}
          </div>

          <AnimatePresence initial={false}>
            {confirmOpen && (
              <motion.form
                key="delete-account-confirm"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                onSubmit={(event) => void handleDeleteAccount(event)}
                className="mt-3.5 space-y-3 border-t border-rose-300/35 pt-3.5 dark:border-rose-400/15"
              >
                <div className="flex items-start gap-2 rounded-lg border border-rose-300/50 bg-rose-500/10 px-3 py-2 text-[11px] leading-4 text-rose-800 dark:border-rose-400/25 dark:text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <p>
                    Esta acción es irreversible. Se eliminarán tu cuenta y tus datos propios. Si
                    creaste una clase compartida con otros compañeros, su propiedad pasará
                    automáticamente al miembro más antiguo para no borrarles la clase.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="delete-account-password">Contraseña actual</Label>
                    <Input
                      id="delete-account-password"
                      type="password"
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Introduce tu contraseña"
                      autoComplete="current-password"
                      disabled={busy}
                      data-delete-account-password="true"
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="delete-account-confirmation">
                      Escribe {DELETE_CONFIRMATION_WORD} para confirmar
                    </Label>
                    <Input
                      id="delete-account-confirmation"
                      type="text"
                      value={confirmation}
                      onChange={(event) => {
                        setConfirmation(event.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={DELETE_CONFIRMATION_WORD}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                      data-delete-account-confirmation="true"
                      required
                    />
                  </div>
                </div>

                {error && (
                  <p
                    role="alert"
                    data-delete-account-error="true"
                    className="rounded-lg border border-rose-300/60 bg-rose-500/10 px-3 py-2 text-[11px] leading-4 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                  >
                    {error}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!canSubmit}
                    data-delete-account-submit="true"
                    className="bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 dark:bg-rose-600 dark:hover:bg-rose-500"
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Eliminar cuenta definitivamente
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={closeConfirmation}
                    disabled={busy}
                    data-delete-account-cancel="true"
                  >
                    Cancelar
                  </Button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>
      </div>
    </SettingsCard>
  );
}
