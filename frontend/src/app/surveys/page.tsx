"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, MessageSquareText } from "lucide-react";

import { SurveyCard } from "@/components/surveys/survey-card";
import { usePlatform } from "@/components/platform-provider";
import { platformApi, type SurveyPublic } from "@/lib/admin-api";

export default function SurveysPage() {
  const { refreshPlatform } = usePlatform();
  const [surveys, setSurveys] = useState<SurveyPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await platformApi.surveys();
      setSurveys(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las encuestas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-4 md:px-6">
      <div>
        <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-foreground">
          Encuestas y votaciones
        </h1>
        <p className="mt-1 text-[13.5px] text-muted-foreground">
          Tu opinión decide las próximas mejoras de Atlantium. Siempre puedes omitir cualquier encuesta.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-[13px] text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          Cargando encuestas…
        </div>
      ) : error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-3 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : surveys.length === 0 ? (
        <div className="ws-surface flex flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--ws-border)] px-6 py-12 text-center">
          <MessageSquareText className="h-6 w-6 text-muted-foreground/70" />
          <p className="text-[14px] font-medium text-foreground">No hay encuestas activas ahora mismo</p>
          <p className="text-[12.5px] text-muted-foreground">
            Cuando publiquemos una nueva votación te avisaremos al entrar y en la campana.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {surveys.map((survey) => (
            <SurveyCard
              key={survey.id}
              survey={survey}
              onCompleted={() => {
                void refreshPlatform();
                void load();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
