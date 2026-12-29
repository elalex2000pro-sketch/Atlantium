"use client";

import { useEffect, useState } from "react";

import { bindDesktopSafeRestartGlobal, getDesktopUpdater } from "@/lib/desktop-updater";
import { DesktopUpdateModal } from "./updates/desktop-update-modal";
import { WebUpdateModal } from "./updates/web-update-modal";

/**
 * Punto de entrada único de las actualizaciones.
 *
 * En Electron usa la ventana integrada conectada a `electron-updater`: detecta
 * versiones y novedades reales, descarga solo tras pulsar «Actualizar ahora» y
 * verifica todos los guardados pendientes antes de reiniciar. En web/PWA
 * mantiene la comprobación de `/version.json`.
 */
export function UpdateModal() {
  const [desktop, setDesktop] = useState(false);

  useEffect(() => {
    bindDesktopSafeRestartGlobal();
    setDesktop(getDesktopUpdater() !== null);
  }, []);

  if (desktop) return <DesktopUpdateModal />;
  return <WebUpdateModal />;
}
