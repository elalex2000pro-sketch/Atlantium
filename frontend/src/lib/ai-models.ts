import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError } from "@/lib/api";
import type { CatalogCapability, CatalogModel, ModelCatalog } from "@/lib/types";

export const GEMINI_MODEL_UNAVAILABLE = "Este modelo ya no está disponible. Elige otro en Ajustes";

const CAPABILITY_LABEL: Record<CatalogCapability, string> = {
  generate_content: "API generateContent",
  image_input: "entrada de imágenes",
  tools: "parámetro de herramientas",
  structured_outputs: "parámetro de salidas estructuradas",
};

const MODEL_NOT_LISTED = "El modelo seleccionado no figura en el catálogo del proveedor.";
const CATALOG_UNDEPLOYED = "El servidor todavía no ofrece el catálogo de modelos.";
const HYDROGEN_ID = "gemini-4-hydrogen";

export function manualHydrogenOption(provider: string, model: string, error: string | null) {
  if (provider !== "gemini" || !error || model.replace(/^models\//, "") === HYDROGEN_ID) return null;
  return { id: HYDROGEN_ID, label: "Gemini 4 Hydrogen · disponibilidad sin verificar" };
}

const GEMINI_GROUPS = [
  { label: "Rápidos y económicos", family: /(?:^|[-_])(?:flashlite|lite)(?:$|[-_])/i },
  { label: "Equilibrados", family: /(?:^|[-_])flash(?:$|[-_])/i },
  { label: "Avanzados", family: /(?:^|[-_])pro(?:$|[-_])/i },
  { label: "Otros modelos compatibles", family: null },
];
const EXPERIMENTAL_ID = /(?:^|[-_])(?:preview|experimental|exp|alpha|beta|rc)(?:$|[-_])/i;
const EXPERIMENTAL_NAME = /\b(?:preview|experimental|alpha|beta)\b/i;

function catalogGroups(provider: string, models: CatalogModel[]) {
  if (provider !== "gemini") return [{ label: null, options: models }];
  const groups = GEMINI_GROUPS.map(({ label, family }) => ({
    label, family, options: [] as (CatalogModel & { experimental: boolean })[],
  }));
  for (const model of models) {
    const experimental = EXPERIMENTAL_ID.test(model.id.replace(/^models\//, "")) || EXPERIMENTAL_NAME.test(model.name);
    const group = groups.find(({ family }) => family?.test(model.id)) ?? groups[groups.length - 1];
    group.options.push({
      ...model,
      experimental,
      name: experimental ? `${model.name} (experimental)` : model.name,
    });
  }
  return groups
    .filter(({ options }) => options.length)
    .map(({ label, options }) => ({
      label, options: options.sort((a, b) => Number(a.experimental) - Number(b.experimental)),
    }));
}

export function catalogSelection(
  catalog: ModelCatalog | null, provider: string, model: string,
) {
  const id = provider === "gemini" ? model.replace(/^models\//, "") : model;
  const models = catalog?.models ?? [];
  const selected = model ? models.find((option) => option.id === id) : undefined;
  const options = selected && selected.id !== model
    ? models.map((option) => option === selected ? { ...option, id: model } : option)
    : models;
  return {
    groups: catalogGroups(provider, options),
    selected,
    missing: Boolean(model && catalog && !catalog.stale && !selected),
  };
}

export function modelCapabilityLabel(model: CatalogModel | undefined): string | null {
  if (!model?.capabilities.length) return null;
  return `El proveedor anuncia ${model.capabilities.map((capability) => CAPABILITY_LABEL[capability]).join(", ")}.`;
}

export function catalogNotice(catalog: ModelCatalog | null, error: string | null, missing: boolean) {
  if (error) return error;
  if (catalog?.stale) return ["Catálogo desactualizado.", catalog.warning].filter(Boolean).join(" ");
  if (missing) return MODEL_NOT_LISTED;
  if (catalog && !catalog.models.length) return "El proveedor no devolvió modelos.";
  return null;
}

type Snapshot = {
  scope: string;
  catalog: ModelCatalog | null;
  error: string | null;
  loading: boolean;
};

export function useModelCatalog(provider: string, userId: string | undefined, enabled: boolean, revision = 0) {
  const scope = enabled && userId ? JSON.stringify([userId, provider, revision]) : "";
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (refresh: boolean) => {
    if (!scope) return;
    if (request.current && !refresh) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSnapshot((previous) => ({
      scope,
      catalog: previous?.scope === scope ? previous.catalog : null,
      error: previous?.scope === scope ? previous.error : null,
      loading: true,
    }));
    try {
      const catalog = await api.listAiModels(provider, refresh, controller.signal);
      if (!Array.isArray(catalog?.models)) {
        throw new Error("El servidor devolvió un catálogo de modelos inválido.");
      }
      if (!controller.signal.aborted) setSnapshot({ scope, catalog, error: null, loading: false });
    } catch (error) {
      if (!controller.signal.aborted) {
        setSnapshot({
          scope,
          catalog: null,
          error: error instanceof ApiError && error.status === 404 && error.message === "Not Found"
            ? CATALOG_UNDEPLOYED
            : error instanceof Error ? error.message : "No se pudo consultar el catálogo.",
          loading: false,
        });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [scope, provider]);

  useEffect(() => {
    if (!scope) return;
    const onFocus = () => void load(false);
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      request.current?.abort();
      request.current = null;
    };
  }, [load, scope]);

  const current = scope && snapshot?.scope === scope ? snapshot : null;
  return {
    catalog: current?.catalog ?? null,
    error: current?.error ?? null,
    loading: Boolean(scope && (current?.loading ?? true)),
    check: () => load(false),
    refresh: () => load(true),
  };
}
