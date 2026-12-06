"use client";

import Link from "next/link";
import { NotebookPen } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Notebook } from "@/lib/types";

export function ClassNotebooksTab({
  notebooks,
  searching,
  user,
  openSharedNotebook,
}: {
  notebooks: Notebook[];
  searching: boolean;
  user: import("@/lib/types").User | null;
  openSharedNotebook: (notebook: Notebook) => void;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";

  return (
    <Card className="min-w-0 rounded-xl border-border/60 bg-card/65 shadow-none">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-border/50 p-3 sm:px-4">
        <div className="flex items-center gap-2">
          <NotebookPen className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">Cuadernos compartidos</CardTitle>
          <span className="text-xs tabular-nums text-muted-foreground">
            {notebooks.length}
          </span>
        </div>
        <Button asChild size="sm" variant="ghost" className="h-8 rounded-lg text-xs">
          <Link href="/notebooks">
            <NotebookPen className="h-3.5 w-3.5" /> Mis cuadernos
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="px-0 pb-1 pt-0">
        {!searching && notebooks.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            Nadie ha compartido cuadernos todavía. En Cuadernos, elige uno y pulsa «Compartir con
            una clase».
          </p>
        )}
        {notebooks.map((notebook) => (
          <div
            key={notebook.id}
            className="flex min-w-0 items-center gap-2.5 border-b border-border/50 px-3 py-2 text-sm last:border-b-0"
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
              variant="ghost"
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
