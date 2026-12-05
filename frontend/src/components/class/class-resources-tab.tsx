"use client";

import { Children, useState, type ReactNode } from "react";
import { FolderOpen, FileText, NotebookPen } from "lucide-react";

import { cn } from "@/lib/utils";

type ResourceFilter = "all" | "notebooks" | "files";

export function ClassResourcesTab({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState<ResourceFilter>("all");
  const [notebooksNode, filesNode] = Children.toArray(children);

  return (
    <section aria-label="Cuadernos y archivos" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <FolderOpen className="h-4 w-4 text-primary" />
          <h2 className="text-base font-semibold">Cuadernos y archivos</h2>
        </div>

        <div
          role="group"
          aria-label="Filtrar materiales por tipo"
          className="inline-flex rounded-lg border border-border/60 bg-background/60 p-0.5 text-xs"
        >
          {(
            [
              { id: "all", label: "Todos", icon: FolderOpen },
              { id: "notebooks", label: "Cuadernos", icon: NotebookPen },
              { id: "files", label: "Archivos", icon: FileText },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                filter === id
                  ? "bg-primary/12 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        className={cn(
          "grid min-w-0 items-start gap-3",
          filter === "all" ? "xl:grid-cols-2" : "grid-cols-1",
        )}
      >
        {/* Se ocultan con hidden para no desmontar subidas ni estado activo al filtrar */}
        <div hidden={filter === "files"} className="min-w-0">
          {notebooksNode}
        </div>
        <div hidden={filter === "notebooks"} className="min-w-0">
          {filesNode}
        </div>
      </div>
    </section>
  );
}
