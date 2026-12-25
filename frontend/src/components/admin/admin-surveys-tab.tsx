"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BarChart2, Check, Loader2, Plus, Trash2, X } from "lucide-react";

import { usePlatform } from "@/components/platform-provider";
import { Button } from "@/components/ui/button";
import {
  adminApi,
  type AdminSurvey,
  type AdminSurveyResults,
  type SurveyStatus,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const STATUS_LABELS: Record<SurveyStatus, string> = {
  draft: "Borrador",
  active: "Activa",
  paused: "Pausada",
  closed: "Cerrada",
  retired: "Retirada",
};

export function AdminSurveysTab() {
  const { refreshPlatform } = usePlatform();
  const [surveys, setSurveys] = useState<AdminSurvey[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [results, setResults] = useState<AdminSurveyResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Formulario de creación
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<SurveyStatus>("active");
  const [optionsText, setOptionsText] = useState("Mejorar el planificador\nMás modos de repaso\nResumen semanal");
  const [allowOther, setAllowOther] = useState(true);
  const [allowProposals, setAllowProposals] = useState(true);
  // Por decisión de producto, las encuestas nacen como ventana emergente al entrar.
  const [showOnEntry, setShowOnEntry] = useState(true);
  const [targetGroups, setTargetGroups] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSurveys(await adminApi.surveys());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las encuestas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadResults = useCallback(async (id: string) => {
    setSelectedId(id);
    setError(null);
    try {
      setResults(await adminApi.surveyResults(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los resultados.");
    }
  }, []);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const lines = optionsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (title.trim().length < 3) {
      setError("El título debe tener al menos 3 caracteres.");
      return;
    }
    if (lines.length === 0 && !allowOther) {
      setError("Añade al menos una opción o activa el campo «Otra».");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminApi.createSurvey({
        title: title.trim(),
        description: description.trim() || null,
        status,
        options: lines.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
        allow_other: allowOther,
        allow_user_proposals: allowProposals,
        show_on_entry: showOnEntry,
        target_groups: targetGroups
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean),
      });
      setTitle("");
      setDescription("");
      setTargetGroups("");
      setShowOnEntry(true);
      setNotice("Encuesta creada correctamente.");
      await load();
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la encuesta.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(surveyId: string, nextStatus: SurveyStatus) {
    setError(null);
    try {
      await adminApi.updateSurvey(surveyId, { status: nextStatus });
      setNotice(`Estado actualizado a ${STATUS_LABELS[nextStatus]}.`);
      await load();
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar el estado.");
    }
  }

  async function handleTogglePopup(survey: AdminSurvey) {
    setError(null);
    try {
      await adminApi.updateSurvey(survey.id, { show_on_entry: !survey.show_on_entry });
      await load();
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar la preferencia.");
    }
  }

  async function handleModerate(proposalId: string, next: "approved" | "rejected") {
    if (!selectedId) return;
    setError(null);
    try {
      await adminApi.moderateProposal(proposalId, next);
      await loadResults(selectedId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo moderar la propuesta.");
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await adminApi.deleteSurvey(id);
      if (selectedId === id) {
        setSelectedId(null);
        setResults(null);
      }
      await load();
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar la encuesta.");
    }
  }

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[1fr_1.1fr]">
        {/* Creador de encuestas */}
        <form
          onSubmit={handleCreate}
          className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5"
        >
          <h2 className="text-[15px] font-semibold text-foreground">Nueva encuesta emergente</h2>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Título de la encuesta (ej. ¿Qué función priorizamos?)"
            className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px]"
          />
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Descripción breve (opcional)"
            className="w-full resize-none rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px]"
          />
          <label className="block space-y-1 text-[12px]">
            <span className="text-muted-foreground">Opciones (una por línea)</span>
            <textarea
              rows={4}
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              className="w-full resize-none rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px]"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-[12px]">
              <span className="text-muted-foreground">Estado inicial</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SurveyStatus)}
                className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
              >
                {(Object.keys(STATUS_LABELS) as SurveyStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[12px]">
              <span className="text-muted-foreground">Grupos (vacío = todos)</span>
              <input
                type="text"
                value={targetGroups}
                onChange={(e) => setTargetGroups(e.target.value)}
                placeholder="beta, pilotos"
                className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
              />
            </label>
          </div>
          <div className="space-y-1.5 text-[12.5px]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showOnEntry}
                onChange={(e) => setShowOnEntry(e.target.checked)}
              />
              Mostrar como ventana emergente al entrar (activado por defecto)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allowOther}
                onChange={(e) => setAllowOther(e.target.checked)}
              />
              Incluir opción «Otra» con texto libre
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allowProposals}
                onChange={(e) => setAllowProposals(e.target.checked)}
              />
              Permitir propuestas de usuarios y votaciones
            </label>
          </div>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
            Crear encuesta
          </Button>
        </form>

        {/* Lista y resultados */}
        <div className="space-y-4">
          <section className="ws-surface space-y-2 rounded-2xl border border-[var(--ws-border)] p-4">
            <h2 className="text-[15px] font-semibold text-foreground">Encuestas creadas</h2>
            {loading ? (
              <p className="py-4 text-[13px] text-muted-foreground">Cargando…</p>
            ) : surveys.length === 0 ? (
              <p className="py-4 text-[13px] text-muted-foreground">Aún no hay encuestas.</p>
            ) : (
              <ul className="space-y-2">
                {surveys.map((s) => (
                  <li
                    key={s.id}
                    className={cn(
                      "space-y-2 rounded-xl border p-3",
                      selectedId === s.id
                        ? "border-primary/40 bg-primary/[0.06]"
                        : "border-[var(--ws-border)] bg-black/[0.015] dark:bg-white/[0.02]",
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{s.title}</p>
                        <p className="text-[11.5px] text-muted-foreground">
                          {s.responses_count} resp · {s.skipped_count} omit · {s.proposals_pending} prop pend ·{" "}
                          {s.show_on_entry ? "Emergente" : "Solo campana"}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <select
                          aria-label={`Estado de ${s.title}`}
                          value={s.status}
                          onChange={(e) => void handleStatusChange(s.id, e.target.value as SurveyStatus)}
                          className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2 py-1 text-[11.5px]"
                        >
                          {(Object.keys(STATUS_LABELS) as SurveyStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {STATUS_LABELS[st]}
                            </option>
                          ))}
                        </select>
                        <Button variant="ghost" size="sm" onClick={() => void loadResults(s.id)}>
                          <BarChart2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void handleDelete(s.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                        </Button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTogglePopup(s)}
                      className="text-[11.5px] font-medium text-primary underline underline-offset-2"
                    >
                      {s.show_on_entry ? "Cambiar a solo campana" : "Activar como ventana emergente"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {results ? (
            <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold">Resultados</h3>
                <span className="text-[12px] text-muted-foreground">
                  {results.total_answered} respuestas · {results.total_skipped} omitidas
                </span>
              </div>
              <div className="space-y-2">
                {results.options.map((opt) => (
                  <div key={opt.id} className="space-y-1">
                    <div className="flex justify-between text-[12.5px]">
                      <span>{opt.label}</span>
                      <span className="font-medium">
                        {opt.count} ({opt.percent}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.min(100, opt.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              {results.other_texts.length > 0 ? (
                <div className="space-y-1 border-t border-[var(--ws-border)] pt-2">
                  <p className="text-[12px] font-medium text-muted-foreground">Respuestas en «Otra»</p>
                  <ul className="list-inside list-disc space-y-0.5 text-[12.5px]">
                    {results.other_texts.map((txt, idx) => (
                      <li key={idx}>{txt}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {results.proposals.length > 0 ? (
                <div className="space-y-1.5 border-t border-[var(--ws-border)] pt-2">
                  <p className="text-[12px] font-medium text-muted-foreground">Propuestas de usuarios</p>
                  {results.proposals.map((prop) => (
                    <div
                      key={prop.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ws-border)] px-3 py-2 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <p className="break-words">{prop.text}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Estado: {prop.status} · {prop.votes_count} votos
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label="Aprobar propuesta"
                          onClick={() => void handleModerate(prop.id, "approved")}
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label="Rechazar propuesta"
                          onClick={() => void handleModerate(prop.id, "rejected")}
                        >
                          <X className="h-3.5 w-3.5 text-rose-500" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
