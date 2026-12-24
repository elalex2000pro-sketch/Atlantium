"use client";

import { useRef } from "react";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function normalizeClassSearch(value: string) {
  return value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function ClassSearch({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  function clear() {
    onChange("");
    inputRef.current?.focus();
  }

  return (
    <div className={cn("relative w-full min-w-0 sm:max-w-sm", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        type="search"
        role="searchbox"
        aria-label={label}
        placeholder={label}
        maxLength={160}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            clear();
          }
        }}
        className="pl-9 pr-10 text-base sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="Limpiar búsqueda"
          onClick={clear}
          className="absolute inset-y-0 right-0 inline-flex w-9 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}

export function ClassSearchCount({
  count,
  empty,
  hasMore = false,
}: {
  count: number;
  empty: string;
  hasMore?: boolean;
}) {
  return (
    <p role="status" className="text-xs tabular-nums text-muted-foreground">
      {count === 0 ? empty : `${count}${hasMore ? "+" : ""} ${count === 1 && !hasMore ? "resultado" : "resultados"}`}
    </p>
  );
}
