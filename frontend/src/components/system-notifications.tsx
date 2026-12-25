"use client";

// Avisos del sistema en segundo plano.
//
// Se monta una vez dentro del shell (solo con sesion iniciada) y reutiliza
// `buildNotifications`, el mismo calculo que alimenta el centro de avisos: asi
// el aviso nativo y el panel nunca dicen cosas distintas. Cada elemento se
// avisa como maximo una vez al dia.

import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { useNotificationCenter, useNotificationData } from "@/components/notification-center";
import { applyTaskExclusions } from "@/lib/task-store";
import { buildNotifications } from "@/lib/notifications";
import { isPastSchoolDay, TASK_REMINDER_EVENT } from "@/lib/task-snooze";
import {
  notifyOnce,
  supportsSystemNotifications,
  systemNotificationPermission,
} from "@/lib/system-notifications";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

export function SystemNotifications() {
  const userId = useAuth().user?.id;
  const { refresh } = useNotificationCenter();
  const data = useNotificationData();
  const [enabled, setEnabled] = useState(false);
  const checkQueue = useRef(Promise.resolve());

  useEffect(() => {
    if (!userId || !supportsSystemNotifications()) return;

    const changed = () => {
      const granted = systemNotificationPermission() === "granted";
      setEnabled(granted);
      if (granted) void refresh();
    };
    // ATL-082: nunca pedir permiso de notificaciones sin un gesto explícito
    // del usuario (Ajustes, Enfoque o Chat). Si ya fue concedido, se activa solo.
    changed();
    window.addEventListener(TASK_REMINDER_EVENT, changed);
    return () => {
      window.removeEventListener(TASK_REMINDER_EVENT, changed);
    };
  }, [userId, refresh]);

  useEffect(() => {
    if (!enabled || !data) return;
    const snapshot = data;
    let cancelled = false;
    function check() {
      checkQueue.current = checkQueue.current.then(async () => {
        if (cancelled || systemNotificationPermission() !== "granted") return;
        const tasks = applyTaskExclusions(snapshot.tasks);
        for (const item of buildNotifications({ ...snapshot, tasks })) {
          if (cancelled) return;
          // Las novedades ya se procesaron antes del recorte del panel.
          if (item.kind === "task") continue;
          // El dialogo de la app se encarga de las vencidas por dia local.
          if (item.kind === "deadline" && tasks.some((task) => item.id === `deadline:${task.id}` && isPastSchoolDay(task))) continue;
          await notifyOnce(item.id, {
            title: item.kind === "exam" ? "Examen proximo" : "Entrega por vencer",
            body: `${item.title} · ${item.meta}`,
            tag: item.id,
            url: item.href,
          });
        }
      }).catch(() => {
        // Sin red o sin sesion: se reintenta en el siguiente ciclo.
      });
    }
    check();
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [data, enabled]);

  return null;
}
