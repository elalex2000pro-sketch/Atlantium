import { useEffect } from "react";

export function useVisiblePolling(refresh: () => void, intervalMs: number) {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    function poll() {
      if (document.visibilityState === "visible") refresh();
    }
    function update() {
      clearInterval(timer);
      if (document.visibilityState !== "visible") return;
      poll();
      timer = setInterval(poll, intervalMs);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh, intervalMs]);
}
