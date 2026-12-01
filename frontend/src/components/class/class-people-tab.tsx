"use client";

import { LogOut, Shield, Users } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import type { ClassDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ClassPeopleTab({
  detail,
  userId,
  onLeave,
}: {
  detail: ClassDetail;
  userId: string;
  onLeave: () => Promise<void>;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const ownerCount = detail.members.filter((m) => m.role === "owner").length;
  const peerCount = detail.members.length - ownerCount;

  return (
    <section
      aria-label="Personas del aula"
      className={cn(
        "app-glass rounded-xl border border-border/60 shadow-sm",
        isDetailed ? "space-y-4 p-5" : "space-y-3 p-4",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Users className="h-4 w-4 text-primary" />
            Personas ({detail.members.length})
          </h2>
          {isDetailed && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ownerCount} {ownerCount === 1 ? "administración" : "administraciones"} · {peerCount}{" "}
              {peerCount === 1 ? "compañero" : "compañeros"}
            </p>
          )}
        </div>

        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
          onClick={() => void onLeave()}
        >
          <LogOut className="h-3.5 w-3.5" />
          Abandonar la clase
        </button>
      </div>

      <div className="grid gap-2.5 md:grid-cols-2">
        {detail.members.map((m) => {
          const isAdmin = m.role === "owner";
          return (
            <div
              key={m.user_id}
              className="flex min-w-0 items-center gap-3 rounded-lg border border-border/60 bg-background/50 p-3 transition-colors hover:border-border"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  isAdmin ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                )}
              >
                {(m.full_name ?? m.username ?? "?").slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {m.full_name ?? m.username}
                  {m.user_id === userId ? " (tú)" : ""}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  @{m.username ?? "usuario"}
                </p>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium",
                  isAdmin
                    ? "border-primary/25 bg-primary/10 text-primary"
                    : "border-border/60 bg-background/70 text-muted-foreground",
                )}
              >
                {isAdmin && <Shield className="h-3 w-3" />}
                {isAdmin ? "Administrador/a" : "Compañero/a"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
