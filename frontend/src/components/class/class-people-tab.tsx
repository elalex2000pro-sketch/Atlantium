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
        "min-w-0",
        isDetailed ? "space-y-3" : "space-y-2",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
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

      <div className="divide-y divide-border/60">
        {detail.members.map((m) => {
          const isAdmin = m.role === "owner";
          return (
            <div
              key={m.user_id}
              className={cn("flex min-w-0 items-center gap-2.5", isDetailed ? "py-3" : "py-2")}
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
                  "inline-flex shrink-0 items-center gap-1 text-xs font-medium",
                  isAdmin
                    ? "text-primary" : "text-muted-foreground",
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
