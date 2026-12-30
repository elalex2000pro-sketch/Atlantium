"use client";

import { Maximize2, X } from "lucide-react";
import { useRef, type MouseEvent } from "react";

import { Button } from "@/components/ui/button";

function AppearanceSample() {
  return (
    <span aria-hidden className="settings-sample app-glass-soft">
      <span className="settings-sample-wallpaper" data-preset="coast" />
      <span className="settings-sample-wallpaper" data-preset="forest" />
      <span className="settings-sample-wallpaper" data-preset="dusk" />
      <span className="settings-sample-wallpaper" data-preset="aurora" />
      <span className="settings-sample-gradient" />
      <span className="settings-sample-sidebar"><i /><i /><i /></span>
      <span className="settings-sample-content"><i /><i /><i /></span>
    </span>
  );
}

export function SettingsPreview() {
  const dialog = useRef<HTMLDialogElement>(null);

  function openPreview(event: MouseEvent<HTMLButtonElement>) {
    // Keep the trigger as the browser's focus return target, including on touch.
    event.currentTarget.focus();
    dialog.current?.showModal();
  }

  return (
    <div className="settings-preview">
      <button id="setting-appearance-preview" type="button" className="settings-preview-trigger" onClick={openPreview}
        aria-haspopup="dialog" aria-label="Ampliar vista previa de apariencia">
        <AppearanceSample />
        <Maximize2 aria-hidden className="settings-preview-expand size-4" />
        <span>Vista previa</span>
      </button>
      <dialog ref={dialog} className="settings-preview-dialog app-glass-strong"
        aria-labelledby="settings-preview-title">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="settings-preview-title" className="text-base font-semibold">Vista previa de apariencia</h2>
          <Button type="button" variant="ghost" size="icon" aria-label="Cerrar vista previa"
            onClick={() => dialog.current?.close()}>
            <X aria-hidden className="size-4" />
          </Button>
        </div>
        <AppearanceSample />
      </dialog>
    </div>
  );
}
