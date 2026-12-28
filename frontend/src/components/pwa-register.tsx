"use client";

import { useEffect } from "react";

// Registra el service worker que permite abrir la app instalada sin conexion.
// En desarrollo se desactiva para no mezclar versiones antiguas con Next dev.
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    // Tras un despliegue, una pestaña abierta puede pedir un chunk o CSS que ya
    // no existe. Un único recargo por sesión recupera la versión nueva sin bucles.
    const reloadOnce = (key: string) => {
      try {
        if (window.sessionStorage.getItem(key) === "1") return;
        window.sessionStorage.setItem(key, "1");
      } catch {
        return;
      }
      window.location.reload();
    };

    const onError = (event: ErrorEvent) => {
      const text = event.message ?? "";
      if (
        !/ChunkLoadError|Loading chunk .* failed|Failed to fetch dynamically imported module/i.test(
          text,
        )
      ) {
        return;
      }
      reloadOnce("autopilot:chunk-reload");
    };

    const onAssetError = (event: Event) => {
      const target = event.target as HTMLLinkElement | null;
      if (!target || target.tagName !== "LINK") return;
      const rel = (target.getAttribute?.("rel") || target.rel || "").toLowerCase();
      const href = target.getAttribute?.("href") || target.href || "";
      if (rel !== "stylesheet" || !href.includes("/_next/static/css/")) return;
      reloadOnce("autopilot:css-reload");
    };

    window.addEventListener("error", onError);
    window.addEventListener("error", onAssetError, true);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("error", onAssetError, true);
    };
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((error) => {
        console.warn("No se pudo activar el modo sin conexión", error);
      });
    };

    const update = () => {
      if (!navigator.onLine || document.visibilityState !== "visible") return;
      void navigator.serviceWorker.getRegistration().then((registration) => registration?.update()).catch(() => {});
    };

    window.addEventListener("online", update);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
    }
    return () => {
      window.removeEventListener("load", register);
      window.removeEventListener("online", update);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return null;
}
