"use client";

import { memo, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { SETTINGS_TABS, type SettingsTabId } from "./settings-ui";

export interface SettingsResult {
  id: string;
  tab: SettingsTabId;
  label: string;
  keywords?: string;
  panel?: string;
  fallback?: string;
}

const RESULTS: SettingsResult[] = [
  { tab: "general", id: "setting-density", label: "Densidad de interfaz", keywords: "esencial detallada" },
  { tab: "general", id: "setting-accent", label: "Color de acento" },
  { tab: "general", id: "setting-typography", label: "Tipografía", keywords: "fuente" },
  { tab: "general", id: "setting-text-scale", label: "Tamaño del texto", keywords: "escala" },
  { tab: "general", id: "setting-gradients", label: "Degradados" },
  { tab: "general", id: "setting-dashboard", label: "Dashboard", keywords: "inicio diseño columnas margen anchura" },
  { tab: "general", id: "setting-dashboard-margin", label: "Margen lateral del Dashboard", keywords: "margen lateral espaciado inicio" },
  { tab: "general", id: "setting-dashboard-ratio", label: "Proporción entre columnas del Dashboard", keywords: "columnas proporción 50 60 70 inicio" },
  { tab: "general", id: "setting-dashboard-max-width", label: "Anchura máxima del Dashboard", keywords: "ancho anchura completa 1800 1400 inicio" },
  { tab: "general", id: "setting-dashboard-reset", label: "Restablecer Dashboard", keywords: "restablecer diseño inicio valores predeterminados" },
  { tab: "general", id: "setting-sidebar", label: "Barra lateral", keywords: "tamaño escala texto navegación barra" },
  { tab: "general", id: "setting-sidebar-scale", label: "Tamaño de barra lateral", keywords: "escala anchura iconos altura barra lateral" },
  { tab: "general", id: "setting-sidebar-text-scale", label: "Tamaño del texto de navegación", keywords: "fuente tipografía barra lateral enlaces" },
  { tab: "general", id: "setting-sidebar-reset", label: "Restablecer barra lateral", keywords: "restablecer valores predeterminados barra" },
  { tab: "performance", id: "setting-motion-speed", label: "Velocidad de animación" },
  { tab: "performance", id: "setting-crystal-intensity", label: "Intensidad del cristal" },
  { tab: "performance", id: "setting-motion-navigation", label: "Animar navegación" },
  { tab: "performance", id: "setting-motion-panels", label: "Animar paneles de Ajustes" },
  { tab: "performance", id: "setting-motion-preview", label: "Animar vistas previas de Ajustes" },
  { tab: "performance", id: "setting-motion-background", label: "Reducir efectos en segundo plano" },
  { tab: "performance", id: "setting-battery-saver", label: "Ahorro de batería", fallback: "setting-performance" },
  { tab: "performance", id: "setting-diagnostics", label: "Diagnóstico de rendimiento", keywords: "FPS frecuencia" },
  { tab: "general", id: "setting-theme", label: "Tema", keywords: "claro oscuro sistema" },
  { tab: "general", id: "setting-interface", label: "Estilo de interfaz", keywords: "estilo visual cristal sólido fondo" },
  { tab: "general", id: "setting-glass", label: "Estilo de cristal", keywords: "Liquid Glass Pure Glass", fallback: "setting-interface" },
  { tab: "general", id: "setting-wallpaper", label: "Fondo de pantalla", keywords: "imagen ambiente wallpaper", fallback: "setting-interface" },
  { tab: "general", id: "setting-sidebar-side", label: "Lado de la barra", keywords: "navegación izquierda derecha" },
  { tab: "general", id: "setting-sidebar-names", label: "Mostrar nombres en la barra", keywords: "etiquetas navegación" },
  { tab: "general", id: "setting-notifications", label: "Notificaciones", keywords: "permiso probar aviso sistema chat" },
  { tab: "general", id: "setting-overdue", label: "Atenuar actividades vencidas", keywords: "estudio historial tareas entregas" },
  { tab: "desktop", id: "setting-window", label: "Barra de título personalizada", keywords: "marco transparente ventana escritorio macOS Windows maximizar restaurar minimizar cerrar snap pantalla dividida" },
  { tab: "desktop", id: "setting-desktop-autostart", label: "Iniciar con Windows", keywords: "inicio automático arranque iniciar sesión", fallback: "setting-window" },
  { tab: "desktop", id: "setting-desktop-start-minimized", label: "Iniciar minimizado", keywords: "inicio automático arranque Windows", fallback: "setting-window" },
  { tab: "desktop", id: "setting-libreoffice", label: "LibreOffice", keywords: "activar detectar instalar Writer Calc Office" },
  { tab: "performance", id: "setting-performance", label: "Perfil de rendimiento", keywords: "ahorro fluidez calidad liquid glass" },
  { tab: "performance", id: "setting-motion", label: "Nivel de animaciones", keywords: "movimiento reducidas estándar ultra" },
  { tab: "performance", id: "setting-performance-reset", label: "Valores recomendados", keywords: "restablecer rendimiento animaciones" },
  { tab: "integrations", id: "setting-moodle", label: "Moodle", keywords: "token URL plataforma", panel: "moodle" },
  { tab: "integrations", id: "setting-google", label: "Google Classroom", keywords: "autorizar Google plataforma", panel: "google" },
  { tab: "integrations", id: "setting-import-timetable", label: "Importar horario", keywords: "horario personalizado" },
  { tab: "integrations", id: "setting-availability", label: "Disponibilidad semanal", keywords: "bloque horario planificador" },
  { tab: "account", id: "setting-edit-profile", label: "Editar perfil", keywords: "nombre zona horaria" },
  { tab: "account", id: "setting-change-password", label: "Cambiar contraseña" },
  { tab: "account", id: "setting-account", label: "Tu cuenta", keywords: "perfil correo sesión cerrar" },
  { tab: "account", id: "setting-timezone", label: "Zona horaria" },
  { tab: "account", id: "setting-sync", label: "Sincronización", keywords: "sincronizar ahora historial Moodle Classroom" },
  { tab: "account", id: "setting-data-center", label: "Centro de datos", keywords: "mis datos nube inventario cuota respaldo json" },
  { tab: "account", id: "setting-local-storage", label: "Almacenamiento local", keywords: "uso datos copia dispositivo navegador" },
  { tab: "account", id: "setting-export", label: "Exportar tu información", keywords: "datos excel xlsx json copia completa tareas cuadernos" },
  { tab: "account", id: "setting-recovery", label: "Recuperación de contraseña", keywords: "pregunta seguridad respuesta" },
  { tab: "account", id: "setting-verification", label: "Verificación institucional", keywords: "correo educativo tick azul" },
  { tab: "desktop", id: "setting-install", label: "Instalador y actualizaciones", keywords: "descargar instalador versión buscar actualizaciones escritorio Windows PWA" },
  { tab: "account", id: "setting-preferences-reset", label: "Restablecer preferencias de la app" },
];

function normalize(value: string) {
  return value.toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const SEARCH_INDEX = RESULTS.map((result) => {
  const section = SETTINGS_TABS.find(({ id }) => id === result.tab)!.label;
  return { ...result, section, labelTerms: normalize(result.label),
    terms: normalize(`${result.label} ${result.keywords ?? ""} ${section}`) };
});

export const SettingsSearch = memo(function SettingsSearch({
  onSelect,
}: {
  onSelect: (result: SettingsResult) => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const normalizedQuery = normalize(query);
  const words = normalizedQuery.split(/\s+/).filter(Boolean);
  const results = words.length
    ? SEARCH_INDEX.filter(({ terms }) => words.every((word) => terms.includes(word)))
        .sort((first, second) => score(second.labelTerms) - score(first.labelTerms))
    : [];

  function score(label: string) {
    if (label === normalizedQuery) return 3;
    if (label.startsWith(normalizedQuery)) return 2;
    return Number(label.includes(normalizedQuery));
  }

  function select(result: SettingsResult) {
    setQuery("");
    onSelect(result);
  }

  return (
    <div className="settings-search"
      onKeyDown={(event) => {
        if (event.key === "Escape" && query) {
          event.stopPropagation();
          setQuery("");
          inputRef.current?.focus();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const buttons = Array.from(resultsRef.current?.querySelectorAll("button") ?? []);
          if (!buttons.length) return;
          event.preventDefault();
          const index = buttons.findIndex((button) => button === event.target);
          if (event.key === "ArrowUp" && index === 0) inputRef.current?.focus();
          else buttons[event.key === "ArrowDown" ? Math.min(index + 1, buttons.length - 1) :
            index < 0 ? buttons.length - 1 : index - 1]?.focus();
        }
      }}
    >
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          id="settings-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && results[0]) {
              event.preventDefault();
              select(results[0]);
            }
          }}
          aria-label="Buscar ajustes"
          aria-controls={words.length ? "settings-results" : undefined}
          placeholder="Buscar ajustes…"
          autoComplete="off"
          className="h-10 rounded-lg bg-background/65 pl-9 pr-9 text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Borrar búsqueda"
            className="settings-search-clear"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <span className="sr-only" role="status">
        {words.length ? `${results.length} resultados de búsqueda` : ""}
      </span>
      {words.length > 0 && (
        <div id="settings-results" className="settings-results" aria-label="Resultados de búsqueda">
          {results.length ? (
            <ul ref={resultsRef}>
              {results.map((result) => (
                <li key={result.id}>
                  <button type="button" onClick={() => select(result)}>
                    <span>{result.label}</span>
                    <small>{result.section}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-sm text-muted-foreground">No se encontraron ajustes.</p>
          )}
        </div>
      )}
    </div>
  );
});
