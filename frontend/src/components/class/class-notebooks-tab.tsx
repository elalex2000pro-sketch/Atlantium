"use client";

import Link from "next/link";
import { NotebookPen } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Notebook } from "@/lib/types";

export function ClassNotebooksTab({
  notebooks,
  user,
  openSharedNotebook,
}: {
  notebooks: Notebook[];
  user: import("@/lib/types").User | null;
  openSharedNotebook: (notebook: Notebook) => void;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";

  return (
    <Card className="app-glass min-w-0 rounded-xl border-border/60 shadow-sm">
      <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 border-b border-border/40 pb-3">
        <div className="flex items-center gap-2">
          <NotebookPen className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">Cuadernos compartidos</CardTitle>
          <span className="rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {notebooks.length}
          </span>
        </div>
        <Link href="/notebooks">
          <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs">
            <NotebookPen className="h-3.5 w-3.5" /> Mis cuadernos
          </Button>
        </Link>
      </CardHeader>
      <CardContent className="space-y-2 pt-3">
        {notebooks.length === 0 && (
          <p className="rounded-lg border border-dashed border-border/60 p-4 text-xs text-muted-foreground">
            Nadie ha compartido cuadernos todavía. En Cuadernos, elige uno y pulsa «Compartir con
            una clase».
          </p>
        )}
        {notebooks.map((notebook) => (
          <div
            key={notebook.id}
            className="flex items-center gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2.5 text-sm transition-colors hover:border-border"
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: notebook.color }}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{notebook.title}</p>
              <p className="text-xs text-muted-foreground">
                {notebook.user_id === user?.id ? "Tu cuaderno" : "Compartido por un compañero"} ·{" "}
                {notebook.share_permission === "edit" ? "Se puede editar" : "Solo lectura"}
                {isDetailed && (
                  <> · Actualizado {new Date(notebook.updated_at).toLocaleDateString("es-ES")}</>
                )}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-8 shrink-0 rounded-lg text-xs"
              onClick={() => openSharedNotebook(notebook)}
            >
              Abrir
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
