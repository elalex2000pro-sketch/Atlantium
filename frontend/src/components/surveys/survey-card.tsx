"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, MessageSquarePlus, ThumbsUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { platformApi, type SurveyProposalPublic, type SurveyPublic } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

interface SurveyCardProps {
  survey: SurveyPublic;
  onCompleted?: (surveyId: string, action: "answered" | "skipped") => void;
  compact?: boolean;
}

export function SurveyCard({ survey, onCompleted, compact = false }: SurveyCardProps) {
  const [selectedOption, setSelectedOption] = useState<string>(survey.user_option_id ?? "");
  const [otherText, setOtherText] = useState<string>(survey.user_other_text ?? "");
  const [proposalText, setProposalText] = useState("");
  const [proposals, setProposals] = useState<SurveyProposalPublic[]>(survey.proposals);
  const [submitting, setSubmitting] = useState(false);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposalSent, setProposalSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneAction, setDoneAction] = useState<"answered" | "skipped" | null>(survey.user_action);

  const isOtherSelected = selectedOption === "__other__";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    if (!selectedOption) {
      setError("Selecciona una opción o pulsa «Omitir».");
      return;
    }
    if (isOtherSelected && !otherText.trim()) {
      setError("Escribe tu alternativa en el campo «Otra».");
      return;
    }

    setSubmitting(true);
    try {
      await platformApi.respondSurvey(survey.id, {
        action: "answered",
        option_id: selectedOption,
        other_text: isOtherSelected ? otherText.trim() : null,
      });
      setDoneAction("answered");
      onCompleted?.(survey.id, "answered");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar tu respuesta.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSkip() {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await platformApi.respondSurvey(survey.id, { action: "skipped" });
      setDoneAction("skipped");
      onCompleted?.(survey.id, "skipped");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo omitir la encuesta.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleProposal() {
    const cleaned = proposalText.trim();
    if (cleaned.length < 4 || proposalBusy) return;
    setProposalBusy(true);
    setError(null);
    try {
      await platformApi.createProposal(survey.id, cleaned);
      setProposalText("");
      setProposalSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar tu propuesta.");
    } finally {
      setProposalBusy(false);
    }
  }

  async function handleVote(proposalId: string) {
    try {
      const res = await platformApi.toggleProposalVote(proposalId);
      setProposals((current) =>
        current.map((p) =>
          p.id === proposalId ? { ...p, voted_by_me: res.voted, votes_count: res.votes_count } : p,
        ),
      );
    } catch {
      // Silencioso para no interrumpir la lectura.
    }
  }

  return (
    <div className={cn("space-y-4", !compact && "ws-surface rounded-2xl border border-[var(--ws-border)] p-5")}>
      <div>
        <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-foreground">{survey.title}</h3>
        {survey.description ? (
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{survey.description}</p>
        ) : null}
      </div>

      {doneAction ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            {doneAction === "answered"
              ? "¡Gracias! Tu voto ha quedado registrado."
              : "Encuesta omitida. No volverá a aparecer."}
          </span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-2" role="radiogroup" aria-label={survey.title}>
            {survey.options.map((opt) => {
              const checked = selectedOption === opt.id;
              return (
                <label
                  key={opt.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-[13.5px] transition-colors",
                    checked
                      ? "border-primary/40 bg-primary/[0.08] text-foreground"
                      : "border-[var(--ws-border)] bg-black/[0.02] text-foreground/90 hover:bg-black/[0.045] dark:bg-white/[0.03] dark:hover:bg-white/[0.06]",
                  )}
                >
                  <input
                    type="radio"
                    name={`survey-${survey.id}`}
                    value={opt.id}
                    checked={checked}
                    onChange={() => setSelectedOption(opt.id)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="min-w-0 flex-1">{opt.label}</span>
                </label>
              );
            })}

            {survey.allow_other ? (
              <div
                className={cn(
                  "rounded-xl border px-3.5 py-2.5 transition-colors",
                  isOtherSelected
                    ? "border-primary/40 bg-primary/[0.08]"
                    : "border-[var(--ws-border)] bg-black/[0.02] dark:bg-white/[0.03]",
                )}
              >
                <label className="flex cursor-pointer items-center gap-3 text-[13.5px]">
                  <input
                    type="radio"
                    name={`survey-${survey.id}`}
                    value="__other__"
                    checked={isOtherSelected}
                    onChange={() => setSelectedOption("__other__")}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="font-medium">Otra</span>
                </label>
                {isOtherSelected ? (
                  <textarea
                    aria-label="Otra respuesta"
                    value={otherText}
                    onChange={(event) => setOtherText(event.target.value)}
                    maxLength={400}
                    rows={2}
                    placeholder="Escribe tu alternativa o idea…"
                    className="mt-2.5 w-full resize-none rounded-lg border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-ring"
                  />
                ) : null}
              </div>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-700 dark:text-rose-300">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={() => void handleSkip()}
            >
              Omitir
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              Enviar respuesta
            </Button>
          </div>
        </form>
      )}

      {proposals.length > 0 ? (
        <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
          <p className="text-[12px] font-medium text-muted-foreground">Propuestas de la comunidad</p>
          <div className="space-y-1.5">
            {proposals.map((prop) => (
              <div
                key={prop.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ws-border)] bg-black/[0.02] px-3 py-2 text-[13px] dark:bg-white/[0.03]"
              >
                <span className="min-w-0 flex-1 break-words">{prop.text}</span>
                <button
                  type="button"
                  onClick={() => void handleVote(prop.id)}
                  aria-label={`Votar por ${prop.text}`}
                  aria-pressed={prop.voted_by_me}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[12px] font-medium transition-colors",
                    prop.voted_by_me
                      ? "border-primary/40 bg-primary/15 text-primary"
                      : "border-[var(--ws-border)] text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                  <span>{prop.votes_count}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {survey.allow_user_proposals ? (
        <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <MessageSquarePlus className="h-3.5 w-3.5" />
            ¿Tienes otra propuesta para votación?
          </p>
          {proposalSent ? (
            <p className="text-[12.5px] text-emerald-600 dark:text-emerald-300">
              Propuesta enviada. Se mostrará cuando sea aprobada.
            </p>
          ) : (
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Nueva propuesta"
                value={proposalText}
                onChange={(event) => setProposalText(event.target.value)}
                maxLength={300}
                placeholder="Sugiere una nueva función…"
                className="min-w-0 flex-1 rounded-lg border border-[var(--ws-border)] bg-background/80 px-3 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-ring"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={proposalBusy || proposalText.trim().length < 4}
                onClick={() => void handleProposal()}
              >
                Proponer
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
