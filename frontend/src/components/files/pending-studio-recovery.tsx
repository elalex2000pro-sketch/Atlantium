"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError, tokenStore } from "@/lib/api";
import {
  clearPendingStudioOperation,
  currentStudioUserKey,
  readPendingStudioOperation,
  writePendingStudioOperation,
} from "@/lib/studio-pending";
import type { PendingAction } from "@/lib/types";

type Recovery =
  | { kind: "pending"; action: PendingAction }
  | { kind: "result"; text: string }
  | { kind: "error"; text: string };

const actionNames: Record<string, string> = {
  delete_task: "Eliminar tarea",
  delete_course: "Eliminar asignatura",
  delete_grade: "Eliminar nota",
  delete_timetable_entry: "Eliminar entrada del horario",
};

export function PendingStudioRecovery({ userId }: { userId: string }) {
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const locked = useRef(false);

  const check = useCallback(async (decision?: { id: string; approve: boolean }) => {
    if (locked.current) return;
    locked.current = true;
    let token: string | null = null;
    let snapshot: ReturnType<typeof readPendingStudioOperation> = null;

    try {
      token = tokenStore.get();
      if (currentStudioUserKey(token) !== userId) return;
      snapshot = readPendingStudioOperation(userId, true);
      if (!snapshot) {
        setRecovery(decision
          ? { kind: "result", text: "La propuesta ya no está disponible en este navegador." }
          : null);
        return;
      }
      setBusy(true);
      const isCurrent = () => mounted.current && token === tokenStore.get();
      const sameRecord = () => JSON.stringify(snapshot) === JSON.stringify(readPendingStudioOperation(userId, true));
      const finish = (text: string) => {
        if (sameRecord()) clearPendingStudioOperation(userId);
        setRecovery({ kind: "result", text });
      };

      let action: PendingAction | null = null;
      let proposalId: string | undefined;
      if (snapshot.kind === "chat") {
        const response = await api.assistantOperation(snapshot.requestId, snapshot.documentId);
        if (!isCurrent()) return;
        action = response.pending_action;
        if (!action) {
          finish(response.reply);
          return;
        }
        proposalId = action.proposal_id;
      } else {
        proposalId = snapshot.proposalId;
      }

      const proposal = await api.assistantProposal(proposalId, snapshot.documentId);
      if (!isCurrent()) return;
      if (proposal.status === "decided" && typeof proposal.response?.reply === "string") {
        finish(proposal.response.reply);
        return;
      }
      action = proposal.pending_action;
      if (proposal.status !== "pending" || !action || action.proposal_id !== proposalId) {
        throw new Error("Respuesta de recuperación incompleta");
      }
      if (!decision || decision.id !== proposalId || !sameRecord()) {
        setRecovery({ kind: "pending", action });
        return;
      }

      const confirmation = {
        kind: "confirm" as const,
        proposalId,
        approve: decision.approve,
        mode: snapshot.mode,
        documentId: snapshot.documentId,
        tool: action.tool,
        elementLabel: typeof action.args.elemento === "string" ? action.args.elemento : null,
        startedAt: Date.now(),
      };
      // Guarda el identificador antes del POST para poder recuperar una respuesta perdida.
      writePendingStudioOperation(userId, confirmation, true);
      snapshot = confirmation;
      const response = await api.confirmAction(proposalId, decision.approve);
      if (!isCurrent()) return;
      if (typeof response?.reply !== "string") throw new Error("Confirmación incompleta");
      finish(response.reply);
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof ApiError) {
        if (token !== tokenStore.get()) return;
        const missing = error.status === 404 && error.message === "No se encontró la operación.";
        const expired = error.status === 410 && error.message !== "Error 410";
        if (missing || expired) {
          if (JSON.stringify(snapshot) === JSON.stringify(readPendingStudioOperation(userId))) {
            clearPendingStudioOperation(userId);
          }
          setRecovery({ kind: "result", text: "La operación ha caducado o ya no está disponible." });
          return;
        }
      }
      setRecovery({
        kind: "error",
        text: snapshot
          ? "No se pudo comprobar el resultado. Vuelve a consultar su estado."
          : "No se pudo leer el registro de operaciones de este navegador.",
      });
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [userId]);

  useEffect(() => {
    mounted.current = true;
    void check();
    return () => { mounted.current = false; };
  }, [check]);

  if (!recovery && !busy) return null;

  return (
    <Card>
      <CardHeader><CardTitle>Operación anterior del asistente</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {busy && <p role="status" className="text-sm text-muted-foreground">Consultando el estado…</p>}
        {recovery?.kind === "result" && <p role="status" className="whitespace-pre-wrap break-words text-sm">{recovery.text}</p>}
        {recovery?.kind === "error" && (
          <>
            <p role="alert" className="text-sm text-destructive">{recovery.text}</p>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void check()}>Consultar estado</Button>
          </>
        )}
        {recovery?.kind === "pending" && (
          <>
            <p className="break-words text-sm">
              {actionNames[recovery.action.tool] ?? "Confirmación pendiente"}
              {typeof recovery.action.args.elemento === "string" && <> · {recovery.action.args.elemento}</>}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void check({
                id: recovery.action.proposal_id, approve: true,
              })}>Confirmar borrado</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void check({
                id: recovery.action.proposal_id, approve: false,
              })}>Rechazar propuesta</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
