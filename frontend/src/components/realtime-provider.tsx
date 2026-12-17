"use client";

// Proveedor de sincronizacion en tiempo real: mantiene un WebSocket por sesion
// y notifica a los componentes suscritos cuando cambian los datos en otro dispositivo.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useAuth } from "@/components/auth-provider";
import { chatApi, realtimeUrl, tokenStore } from "@/lib/api";
import { notifyChatMessage } from "@/lib/chat-notifications";

export interface RealtimeEvent {
  event: string;
  data?: Record<string, unknown>;
  at?: string;
}

type Listener = (event: RealtimeEvent) => void;

const RealtimeContext = createContext<(listener: Listener) => () => void>(
  () => () => {},
);
const RealtimeConnectedContext = createContext(false);

export function useRealtimeConnected() {
  return useContext(RealtimeConnectedContext);
}

// Solo comprueba la coherencia con el contexto. El servidor valida el JWT.
function tokenMatchesUser(token: string, userId: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const claims = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return claims?.sub === userId;
  } catch {
    return false;
  }
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const rejectedToken = useRef<string | null>(null);
  const listeners = useRef<Set<Listener>>(new Set());
  const [connected, setConnected] = useState(false);

  // Depender del id (y no del objeto User) evita reconectar el WebSocket cada
  // vez que `/auth/me` refresca el perfil con un objeto nuevo.
  useEffect(() => {
    if (!userId) return;
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let authTimer: ReturnType<typeof setTimeout> | undefined;
    let lastActivity = Date.now();
    let observedToken = tokenStore.get();
    setConnected(false);

    const clearRetry = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };

    const clearAuthTimer = () => {
      if (authTimer !== undefined) clearTimeout(authTimer);
      authTimer = undefined;
    };

    const closeSocket = () => {
      clearAuthTimer();
      const socket = ws;
      ws = null;
      if (!socket) return;
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      socket.onopen = null;
      socket.close();
    };

    const canReconnect = (token = tokenStore.get()) =>
      !stopped && navigator.onLine && Boolean(token) && token !== rejectedToken.current;

    const connect = () => {
      const token = tokenStore.get();
      if (!token || !canReconnect(token) || !tokenMatchesUser(token, userId)) return;
      rejectedToken.current = null;
      clearRetry();
      closeSocket();
      setConnected(false);
      const socket = new WebSocket(realtimeUrl());
      const isCurrent = () => !stopped && ws === socket && tokenStore.get() === token;
      let authenticated = false;
      ws = socket;
      lastActivity = Date.now();
      socket.onopen = () => {
        if (!isCurrent()) return;
        lastActivity = Date.now();
        clearAuthTimer();
        authTimer = setTimeout(() => {
          if (isCurrent() && !authenticated) socket.close();
        }, 6_000);
        try {
          socket.send(JSON.stringify({ type: "auth", token }));
        } catch {
          clearAuthTimer();
          socket.close();
        }
      };
      socket.onmessage = (message) => {
        if (!isCurrent()) return;
        lastActivity = Date.now();
        try {
          const parsed = JSON.parse(message.data) as RealtimeEvent;
          if (!authenticated) {
            if (parsed.event !== "authenticated") return;
            authenticated = true;
            clearAuthTimer();
            setConnected(true);
            retry = 0;
            // Un dispositivo conectado confirma entrega incluso fuera de /chat.
            void chatApi.markAllDelivered().catch(() => undefined);
            listeners.current.forEach((listener) => {
              try { listener({ event: "reconnected" }); } catch (error) {
                console.error("Error en listener realtime", error);
              }
            });
            return;
          }
          if (parsed.event === "ping" || parsed.event === "authenticated") return;
          if (parsed.event === "chat" && parsed.data?.action === "message") {
            const message = parsed.data.message as { sender_id?: string } | undefined;
            const conversationId = parsed.data.conversation_id;
            if (message?.sender_id !== userId && typeof conversationId === "string") {
              void chatApi.markDelivered(conversationId).catch(() => undefined);
            }
          }
          listeners.current.forEach((listener) => {
            try {
              listener(parsed);
            } catch (error) {
              // Un listener defectuoso no debe dejar sin eventos a los demas.
              console.error("Error en listener realtime", error);
            }
          });
          // El aviso vive aqui y no en la vista de chat para que llegue aunque
          // el usuario este en otra seccion de la app.
          void notifyChatMessage(parsed, userId);
        } catch {
          /* ignora mensajes no JSON */
        }
      };
      socket.onclose = (event) => {
        if (!isCurrent()) return;
        clearAuthTimer();
        setConnected(false);
        if (event.code === 1008) {
          rejectedToken.current = token;
          clearRetry();
          return;
        }
        if (!canReconnect()) return;
        retry = Math.min(retry + 1, 6);
        timer = setTimeout(connect, Math.min(1000 * retry, 15000));
      };
      socket.onerror = () => {
        if (isCurrent()) socket.close();
      };
    };

    const syncToken = () => {
      const token = tokenStore.get();
      if (token === observedToken) return;
      observedToken = token;
      clearRetry();
      closeSocket();
      setConnected(false);
      retry = 0;
      connect();
    };
    const unsubscribeToken = tokenStore.subscribe(syncToken);

    // El servidor envía ping cada 15 s: una conexión muda no está sana.
    const watchdog = setInterval(() => {
      if (canReconnect() && ws && Date.now() - lastActivity > 45_000) {
        setConnected(false);
        ws.close();
      }
    }, 10_000);
    const resume = (event: Event) => {
      // La recuperación de red en Electron no depende de volver a mostrar la ventana.
      const desktopOnline = event.type === "online" && window.autopilotDesktop?.background;
      if ((!desktopOnline && document.visibilityState !== "visible") || !canReconnect()) return;
      if (!ws || ws.readyState === WebSocket.CLOSED || Date.now() - lastActivity > 45_000)
        connect();
    };
    const offline = () => {
      setConnected(false);
      clearRetry();
      ws?.close();
    };
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    connect();
    return () => {
      stopped = true;
      setConnected(false);
      clearRetry();
      clearInterval(watchdog);
      unsubscribeToken();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      closeSocket();
    };
  }, [userId]);

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  return (
    <RealtimeContext.Provider value={subscribe}>
      <RealtimeConnectedContext.Provider value={connected}>
        {children}
      </RealtimeConnectedContext.Provider>
    </RealtimeContext.Provider>
  );
}

// Hook para reaccionar a eventos en tiempo real desde cualquier pagina.
export function useRealtime(handler: Listener) {
  const subscribe = useContext(RealtimeContext);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => subscribe((event) => handlerRef.current(event)), [subscribe]);
}
