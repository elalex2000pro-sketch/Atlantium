"use client";

import { useMemo, useState, type ReactNode } from "react";
import { FolderOpen, FileText, NotebookPen } from "lucide-react";

import { cn } from "@/lib/utils";
import type { DocumentFile, Notebook } from "@/lib/types";
import { ClassSearch, ClassSearchCount, normalizeClassSearch } from "./class-search";

type ResourceFilter = "all" | "notebooks" | "files";

export function ClassResourcesTab({
  children,
  notebooks,
  files,
}: {
  children: (notebooks: Notebook[], files: DocumentFile[], searching: boolean) => [ReactNode, ReactNode];
  notebooks: Notebook[];
  files: DocumentFile[];
}) {
  const [filter, setFilter] = useState<ResourceFilter>("all");
  const [query, setQuery] = useState("");
  const searchQuery = normalizeClassSearch(query);
  const visibleNotebooks = useMemo(() => searchQuery
    ? notebooks.filter((notebook) => normalizeClassSearch(notebook.title).includes(searchQuery))
    : notebooks, [notebooks, searchQuery]);
  const visibleFiles = useMemo(() => searchQuery
    ? files.filter((file) => normalizeClassSearch(file.filename).includes(searchQuery))
    : files, [files, searchQuery]);
  const [notebooksNode, filesNode] = children(visibleNotebooks, visibleFiles, Boolean(searchQuery));
  const resultCount = (filter !== "files" ? visibleNotebooks.length : 0)
    + (filter !== "notebooks" ? visibleFiles.length : 0);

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

      <ClassSearch label="Buscar materiales" value={query} onChange={setQuery} />
      {searchQuery && <ClassSearchCount count={resultCount} empty="No se encontraron materiales." />}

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
