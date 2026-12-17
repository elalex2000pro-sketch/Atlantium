"use client";
import {AnimatePresence,motion,useReducedMotion} from "framer-motion";
import {ClassNewsTab} from "@/components/class/class-news-tab";
import {ClassResourcesTab} from "@/components/class/class-resources-tab";
import { ClassCalendarTab } from "@/components/class/class-calendar-tab";
import { ClassNotebooksTab } from "@/components/class/class-notebooks-tab";
import { ClassFilesTab } from "@/components/class/class-files-tab";
import { NotebookHistory } from "@/components/notebook-history";
import { ClassPeopleTab } from "@/components/class/class-people-tab";

import { ClassworkBoard } from "@/components/class/classwork-board";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  FolderOpen,
  KeyRound,
  Loader2,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useAuth } from "@/components/auth-provider";
import { useRealtime } from "@/components/realtime-provider";
import { api, ApiError } from "@/lib/api";
import { clearClassLocalCache, getDeletedClassIds } from "@/lib/class-cache";
import { normalizeFilename } from "@/lib/filename";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import { uploadFileInChunks, type UploadProgress } from "@/lib/upload";
import { cn } from "@/lib/utils";
import type {
  ClassAssignment,
  ClassDetail,
  ClassEvent,
  ClassMessage,
  ClassPermission,
  DocumentFile,
  Notebook,
} from "@/lib/types";

type Tab = "news" | "work" | "people" | "calendar" | "notebooks";

// La vista conserva los datos y handlers compartidos; cada pestaña renderiza su sección.
const TABS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "news", label: "Novedades", icon: MessageSquare },
  { id: "work", label: "Trabajo de clase", icon: ClipboardCheck },
  { id: "people", label: "Personas", icon: Users },
  { id: "calendar", label: "Calendario", icon: CalendarDays },
  { id: "notebooks", label: "Cuadernos y archivos", icon: NotebookPen },
];

const WEEKDAYS = ["Lun", "Mar", "Mie", "Jue", "Vie", "Sab", "Dom"];
const ACCEPT =
  ".pdf,.epub,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg,.gif";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDueDate(iso: string | null): string {
  if (!iso) return "Sin fecha límite";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Sin fecha límite";
  return date.toLocaleString("es-ES", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isOverdue(iso: string | null): boolean {
  if (!iso) return false;
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.getTime() < Date.now();
}

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function toDateInput(iso: string | null): string {
  const value = toDateTimeLocal(iso);
  return value ? value.slice(0, 10) : "";
}

function toTimeInput(iso: string | null): string {
  const value = toDateTimeLocal(iso);
  return value ? value.slice(11, 16) : "";
}

type ClassRealtimePayload = {
  class_id?: string;
  action?: string;
  permissions?: ClassPermission[];
  message?: ClassMessage;
  message_id?: string;
  assignment?: ClassAssignment;
  assignment_id?: string;
  event?: ClassEvent;
  event_id?: string;
  user_id?: string;
  completed?: boolean;
  completed_count?: number;
  total_members?: number;
};

function messageTime(message: ClassMessage): number {
  const value = new Date(message.created_at).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function mergeClassMessage(
  current: ClassMessage[],
  incoming: ClassMessage,
  meId: string,
): ClassMessage[] {
  const withoutIncoming = current.filter((message) => message.id !== incoming.id);
  const withoutOptimistic =
    incoming.user_id === meId
      ? withoutIncoming.filter(
          (message) =>
            !(
              message.pending &&
              message.content === incoming.content &&
              message.kind === incoming.kind
            ),
        )
      : withoutIncoming;
  return [...withoutOptimistic, incoming].sort(
    (a, b) => messageTime(a) - messageTime(b),
  );
}

function reconcileClassMessage(
  current: ClassMessage[],
  tempId: string,
  created: ClassMessage,
): ClassMessage[] {
  const withoutStale = current.filter(
    (message) => message.id !== tempId && message.id !== created.id,
  );
  return [...withoutStale, created].sort((a, b) => messageTime(a) - messageTime(b));
}

function formatEventRange(event: ClassEvent): string {
  const start = new Date(event.start_at);
  const startText = start.toLocaleString("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (!event.end_at) return startText;
  const end = new Date(event.end_at);
  const sameDay = localDayKey(start) === localDayKey(end);
  const endText = sameDay
    ? end.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : end.toLocaleString("es-ES", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
  return `${startText} - ${endText}`;
}

export default function ClassDetailView() {
  const reduceMotion = useReducedMotion();
  const {
    density,
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    systemReducedMotion,
    navigationMotion,
  } = usePreferences();
  const isDetailed = density === "detailed";
  const allowNavMotion =
    !reduceMotion &&
    motionAllowed(animationLevel, systemReducedMotion, effectivePerformanceProfile, navigationMotion);
  const tabTransitionDuration = allowNavMotion ? animationDuration(0.12, animationSpeed) : 0;

  const params = useParams<{ id: string }>();
  const classId = (params?.id as string) ?? "";
  const router = useRouter();
  const { user } = useAuth();

  const [detail, setDetail] = useState<ClassDetail | null>(null);
  const [messages, setMessages] = useState<ClassMessage[]>([]);
  const [events, setEvents] = useState<ClassEvent[]>([]);
  const [files, setFiles] = useState<DocumentFile[]>([]);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareDatesOpen, setShareDatesOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("news");
  const [copied, setCopied] = useState(false);
  const [navPinned, setNavPinned] = useState(false);
  const [navHovered, setNavHovered] = useState(false);
  const [navFocused, setNavFocused] = useState(false);
  const navExpanded = navPinned || navHovered || navFocused;
  const navPreview = navExpanded && !navPinned;

  const isOwner = detail?.my_role === "owner";
  const permissions = detail?.members.find((m) => m.user_id === user?.id)?.permissions;
  const manageDocuments = isOwner || !!permissions?.includes("documents");

  const loadAll = useCallback(async () => {
    if (!classId) return;
    if (getDeletedClassIds().has(classId)) {
      router.replace("/classes");
      return;
    }
    const [info, msgs, evs, fls, nbs] = await Promise.all([
      api.classDetail(classId),
      api.classMessages(classId),
      api.classEvents(classId),
      api.classFiles(classId),
      api.classNotebooks(classId),
    ]);
    setDetail(info);
    setMessages(msgs);
    setEvents(evs);
    setFiles(fls);
    setNotebooks(nbs);
    setAssignments(await api.classAssignments(classId));
  }, [classId, router]);

  useEffect(() => {
    loadAll()
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [loadAll]);

  useRealtime((event) => {
    if (event.event !== "classes") return;
    const data = event.data as ClassRealtimePayload | undefined;
    if (data?.class_id !== classId) return;

    switch (data.action) {
      case "permissions_updated":
        if (data.permissions) {
          const grants = data.permissions;
          setDetail((prev) => prev?.id === classId ? {
            ...prev,
            members: prev.members.map((m) =>
              m.user_id === data.user_id ? { ...m, permissions: grants } : m,
            ),
          } : prev);
        }
        return;
      case "deleted":
      case "left":
        setDetail(null);
        void clearClassLocalCache(classId);
        router.push("/classes");
        return;
      case "message_created": {
        if (data.message) {
          setMessages((prev) =>
            mergeClassMessage(prev, data.message as ClassMessage, user?.id ?? ""),
          );
        }
        return;
      }
      case "message_updated": {
        if (data.message) {
          const incoming = data.message;
          setMessages((prev) =>
            prev.map((message) =>
              message.id === incoming.id ? { ...message, ...incoming } : message,
            ),
          );
        }
        return;
      }
      case "message_deleted": {
        if (data.message_id) {
          setMessages((prev) =>
            prev.filter((message) => message.id !== data.message_id),
          );
        }
        return;
      }
      case "assignment_created": {
        if (data.assignment) {
          const incoming = data.assignment;
          setAssignments((prev) =>
            prev.some((item) => item.id === incoming.id)
              ? prev.map((item) =>
                  item.id === incoming.id ? { ...item, ...incoming } : item,
                )
              : [incoming, ...prev],
          );
        }
        return;
      }
      case "assignment_updated": {
        if (data.assignment) {
          const incoming = data.assignment;
          setAssignments((prev) =>
            prev.map((item) =>
              item.id === incoming.id
                ? { ...item, ...incoming, my_completed: item.my_completed }
                : item,
            ),
          );
        }
        return;
      }
      case "assignment_completion": {
        if (data.assignment_id) {
          const completedByMe = data.user_id === user?.id;
          setAssignments((prev) =>
            prev.map((item) =>
              item.id === data.assignment_id
                ? {
                    ...item,
                    completed_count: data.completed_count ?? item.completed_count,
                    total_members: data.total_members ?? item.total_members,
                    my_completed: completedByMe
                      ? Boolean(data.completed)
                      : item.my_completed,
                  }
                : item,
            ),
          );
        }
        return;
      }
      case "assignment_deleted": {
        if (data.assignment_id) {
          setAssignments((prev) =>
            prev.filter((item) => item.id !== data.assignment_id),
          );
        }
        return;
      }
      case "event_created":
      case "event_updated": {
        if (data.event) {
          const incoming = data.event;
          setEvents((prev) =>
            [...prev.filter((item) => item.id !== incoming.id), incoming].sort(
              (a, b) => a.start_at.localeCompare(b.start_at),
            ),
          );
        }
        return;
      }
      case "event_deleted": {
        if (data.event_id) {
          setEvents((prev) => prev.filter((item) => item.id !== data.event_id));
        }
        return;
      }
      default:
        // Cambios de metadatos o miembros: ahi si conviene releer el detalle.
        loadAll().catch(() => undefined);
    }
  });

  // ------------------------------------------------------------- cabecera
  async function copyCode() {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(detail.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("No se pudo copiar el codigo");
    }
  }

  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");

  function startEditing() {
    if (!detail) return;
    setEditName(detail.name);
    setEditDescription(detail.description ?? "");
    setEditing(true);
  }

  async function saveEditing(e: React.FormEvent) {
    e.preventDefault();
    if (!editName.trim()) return;
    try {
      const updated = await api.updateClass(classId, {
        name: editName.trim(),
        description: editDescription.trim() || null,
      });
      setDetail((prev) => (prev ? { ...prev, ...updated } : prev));
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function closeClassOptions(options: HTMLDetailsElement) {
    options.open = false;
    options.querySelector("summary")?.focus();
  }

  async function regenerateCode() {
    if (
      !window.confirm(
        "Se generara un codigo nuevo. El codigo actual dejara de servir para unirse. ¿Continuar?",
      )
    )
      return;
    try {
      const updated = await api.regenerateClassCode(classId);
      setDetail((prev) => (prev ? { ...prev, ...updated } : prev));
      setCopied(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function deleteClass() {
    if (
      !window.confirm(
        "Se eliminara la clase con su chat, calendario y archivos compartidos. ¿Seguro?",
      )
    )
      return;
    try {
      await api.deleteClass(classId);
      setDetail(null);
      router.push("/classes");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function leaveClass() {
    if (!window.confirm("¿Salir de la clase? Podras volver con el codigo.")) return;
    try {
      await api.leaveClass(classId);
      setDetail(null);
      router.push("/classes");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // ------------------------------------------------------------------ chat
  const [draft, setDraft] = useState("");
  const [asAnnouncement, setAsAnnouncement] = useState(false);
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // El tablón está siempre visible: al llegar un mensaje, baja hasta el final.
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned), [messages]);

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    const kind = isOwner && asAnnouncement ? "announcement" : "message";
    const tempId = `pending-${
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : Date.now().toString(36)
    }`;
    const optimistic: ClassMessage = {
      id: tempId,
      class_id: classId,
      user_id: user?.id ?? "",
      author_name: user?.full_name?.trim() || user?.email || "Tu",
      content,
      kind,
      pinned: kind === "announcement",
      created_at: new Date().toISOString(),
      pending: true,
    };

    setSending(true);
    setError(null);
    setDraft("");
    setMessages((prev) => mergeClassMessage(prev, optimistic, user?.id ?? ""));

    try {
      const message = await api.sendClassMessage(classId, { content, kind });
      setMessages((prev) => reconcileClassMessage(prev, tempId, message));
      setAsAnnouncement(false);
    } catch (err) {
      setMessages((prev) => prev.filter((item) => item.id !== tempId));
      setDraft((current) => (current.trim() ? current : content));
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function togglePin(message: ClassMessage) {
    try {
      const updated = await api.updateClassMessage(classId, message.id, {
        pinned: !message.pinned,
      });
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, ...updated } : m)));
      return updated;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    }
  }

  async function removeMessage(message: ClassMessage) {
    if (!window.confirm("¿Borrar este mensaje?")) return false;
    try {
      await api.deleteClassMessage(classId, message.id);
      setMessages((prev) => prev.filter((m) => m.id !== message.id));
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }

  // ----------------------------------------------------------- trabajo de clase
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [assignmentTitle, setAssignmentTitle] = useState("");
  const [assignmentDescription, setAssignmentDescription] = useState("");
  const [assignmentDue, setAssignmentDue] = useState("");
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [updatingAssignmentId, setUpdatingAssignmentId] = useState<string | null>(null);
  const [editingAssignment, setEditingAssignment] = useState<ClassAssignment | null>(null);
  const [editAssignmentTitle, setEditAssignmentTitle] = useState("");
  const [editAssignmentDescription, setEditAssignmentDescription] = useState("");
  const [editAssignmentDue, setEditAssignmentDue] = useState("");
  const [savingAssignmentEdit, setSavingAssignmentEdit] = useState(false);

  const pendingAssignments = useMemo(
    () => assignments.filter((assignment) => !assignment.my_completed),
    [assignments],
  );
  const finishedAssignments = useMemo(
    () => assignments.filter((assignment) => assignment.my_completed),
    [assignments],
  );
  const myAssignmentProgress =
    assignments.length === 0
      ? 0
      : Math.round((finishedAssignments.length / assignments.length) * 100);

  async function createAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!assignmentTitle.trim() || savingAssignment) return;
    setSavingAssignment(true);
    setError(null);
    try {
      const created = await api.createClassAssignment(classId, {
        title: assignmentTitle.trim(),
        description: assignmentDescription.trim() || null,
        due_at: assignmentDue ? new Date(assignmentDue).toISOString() : null,
      });
      setAssignments((prev) =>
        prev.some((item) => item.id === created.id)
          ? prev.map((item) => (item.id === created.id ? created : item))
          : [created, ...prev],
      );
      setAssignmentTitle("");
      setAssignmentDescription("");
      setAssignmentDue("");
      setShowAssignmentForm(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingAssignment(false);
    }
  }

  async function toggleAssignment(assignment: ClassAssignment) {
    setUpdatingAssignmentId(assignment.id);
    setError(null);
    try {
      const updated = await api.setAssignmentCompletion(
        classId,
        assignment.id,
        !assignment.my_completed,
      );
      setAssignments((prev) =>
        prev.map((item) => (item.id === assignment.id ? updated : item)),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUpdatingAssignmentId(null);
    }
  }

  async function removeAssignment(assignment: ClassAssignment) {
    if (!window.confirm(`¿Eliminar la tarea "${assignment.title}" de la clase?`)) return;
    try {
      await api.deleteClassAssignment(classId, assignment.id);
      setAssignments((prev) => prev.filter((item) => item.id !== assignment.id));
      if (editingAssignment?.id === assignment.id) setEditingAssignment(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function startEditAssignment(assignment: ClassAssignment) {
    setEditingAssignment(assignment);
    setEditAssignmentTitle(assignment.title);
    setEditAssignmentDescription(assignment.description ?? "");
    setEditAssignmentDue(toDateTimeLocal(assignment.due_at));
    setShowAssignmentForm(false);
  }

  function cancelEditAssignment() {
    setEditingAssignment(null);
    setEditAssignmentTitle("");
    setEditAssignmentDescription("");
    setEditAssignmentDue("");
  }

  async function saveAssignmentEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAssignment || !editAssignmentTitle.trim() || savingAssignmentEdit) return;
    setSavingAssignmentEdit(true);
    setError(null);
    try {
      const updated = await api.updateClassAssignment(classId, editingAssignment.id, {
        title: editAssignmentTitle.trim(),
        description: editAssignmentDescription.trim() || null,
        due_at: editAssignmentDue ? new Date(editAssignmentDue).toISOString() : null,
      });
      setAssignments((prev) =>
        prev.map((item) => (item.id === editingAssignment.id ? updated : item)),
      );
      cancelEditAssignment();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingAssignmentEdit(false);
    }
  }

  function renderAssignmentEditor(assignment: ClassAssignment) {
    return (
      <form
        onSubmit={saveAssignmentEdit}
        className="space-y-2.5 rounded-xl border border-[#0066FF]/25 bg-[#0066FF]/[0.04] p-3"
      >
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0066FF] dark:text-[#8ab9ff]">
          Editar tarea
        </p>
        <Input
          value={editAssignmentTitle}
          onChange={(event) => setEditAssignmentTitle(event.target.value)}
          placeholder="Título de la tarea"
          maxLength={300}
          required
          aria-label={`Título de ${assignment.title}`}
        />
        <Input
          value={editAssignmentDescription}
          onChange={(event) => setEditAssignmentDescription(event.target.value)}
          placeholder="Detalles (opcional)"
          maxLength={4000}
          aria-label="Detalles de la tarea"
        />
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[190px] flex-1 space-y-1">
            <Label htmlFor={`assignment-edit-due-${assignment.id}`} className="text-[11px]">
              Fecha límite
            </Label>
            <Input
              id={`assignment-edit-due-${assignment.id}`}
              type="datetime-local"
              value={editAssignmentDue}
              onChange={(event) => setEditAssignmentDue(event.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={savingAssignmentEdit || !editAssignmentTitle.trim()}>
            {savingAssignmentEdit ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            Guardar
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={cancelEditAssignment}>
            Cancelar
          </Button>
        </div>
      </form>
    );
  }

  // ------------------------------------------------------------ calendario
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState(() => localDayKey(new Date()));
  const [eventStart, setEventStart] = useState("18:00");
  const [eventEnd, setEventEnd] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventDescription, setEventDescription] = useState("");
  const [eventIsExam, setEventIsExam] = useState(false);
  const [savingEvent, setSavingEvent] = useState(false);
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const eventFormRef = useRef<HTMLFormElement>(null);

  const monthLabel = useMemo(() => {
    const label = month.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }, [month]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, ClassEvent[]>();
    for (const event of events) {
      const key = localDayKey(new Date(event.start_at));
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const grid = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const startOffset = (first.getDay() + 6) % 7; // lunes = 0
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells: (Date | null)[] = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(new Date(month.getFullYear(), month.getMonth(), day));
    }
    return cells;
  }, [month]);

  const upcomingEvents = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    return [...events]
      .filter((event) => new Date(event.start_at).getTime() >= todayStart.getTime())
      .sort((a, b) => a.start_at.localeCompare(b.start_at));
  }, [events]);

  async function createEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!eventTitle.trim() || !eventDate || !eventStart || savingEvent) return;
    const start = new Date(`${eventDate}T${eventStart}:00`);
    if (Number.isNaN(start.getTime())) {
      setError("La fecha u hora de inicio no son validas");
      return;
    }
    let endIso: string | null = null;
    if (eventEnd) {
      const end = new Date(`${eventDate}T${eventEnd}:00`);
      if (Number.isNaN(end.getTime()) || end < start) {
        setError("La hora de fin no es valida");
        return;
      }
      endIso = end.toISOString();
    }
    setSavingEvent(true);
    setError(null);
    try {
      const payload = {
        title: eventTitle.trim(),
        start_at: start.toISOString(),
        end_at: endIso,
        location: eventLocation.trim() || null,
        description: eventDescription.trim() || null,
        is_exam: eventIsExam,
      };
      if (editingEventId) {
        const updated = await api.updateClassEvent(classId, editingEventId, payload);
        setEvents((prev) =>
          prev
            .map((event) => (event.id === editingEventId ? updated : event))
            .sort((a, b) => a.start_at.localeCompare(b.start_at)),
        );
      } else {
        const created = await api.createClassEvent(classId, payload);
        setEvents((prev) =>
          [...prev.filter((event) => event.id !== created.id), created].sort((a, b) =>
            a.start_at.localeCompare(b.start_at),
          ),
        );
      }
      resetEventForm();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingEvent(false);
    }
  }

  function resetEventForm() {
    setEditingEventId(null);
    setEventTitle("");
    setEventEnd("");
    setEventLocation("");
    setEventDescription("");
    setEventIsExam(false);
  }

  function focusEventForm() {
    requestAnimationFrame(() => {
      const form = eventFormRef.current;
      form?.scrollIntoView({ behavior: "smooth", block: "center" });
      form?.querySelector<HTMLInputElement>("#event-title")?.focus({ preventScroll: true });
    });
  }

  function toggleEventForm() {
    setEventFormOpen(!eventFormOpen);
    if (!eventFormOpen) focusEventForm();
  }

  function startEditEvent(event: ClassEvent) {
    setEditingEventId(event.id);
    setEventTitle(event.title);
    setEventDate(toDateInput(event.start_at) || localDayKey(new Date()));
    setEventStart(toTimeInput(event.start_at) || "18:00");
    setEventEnd(event.end_at ? toTimeInput(event.end_at) : "");
    setEventLocation(event.location ?? "");
    setEventDescription(event.description ?? "");
    setEventIsExam(event.is_exam);
    setEventFormOpen(true);
    focusEventForm();
  }

  async function removeEvent(event: ClassEvent) {
    if (!window.confirm(`¿Eliminar "${event.title}"?`)) return;
    try {
      await api.deleteClassEvent(classId, event.id);
      setEvents((prev) => prev.filter((e) => e.id !== event.id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // --------------------------------------------------------------- archivos
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setProgress({ uploadedBytes: 0, totalBytes: file.size, percent: 0 });
    setError(null);
    try {
      const document = await uploadFileInChunks(file, {
        classId,
        onProgress: setProgress,
      });
      setFiles((prev) => [document, ...prev]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }

  const downloadFile = useCallback(async (file: DocumentFile) => {
    try {
      await api.downloadFile(file.id, file.filename);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const removeFile = useCallback(async (file: DocumentFile) => {
    if (!window.confirm(`¿Borrar "${normalizeFilename(file.filename)}"?`)) return;
    try {
      await api.deleteFile(file.id);
      setFiles((prev) => prev.filter((f) => f.id !== file.id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const canDeleteFile = useCallback(
    (file: DocumentFile) => file.user_id === user?.id || manageDocuments,
    [user?.id, manageDocuments],
  );

  // -------------------------------------------------------------- cuadernos
  const [openNotebook, setOpenNotebook] = useState<Notebook | null>(null);
  const [notebookDraft, setNotebookDraft] = useState("");
  const [savingNotebook, setSavingNotebook] = useState(false);

  function openSharedNotebook(notebook: Notebook) {
    setOpenNotebook(notebook);
    setNotebookDraft(notebook.content ?? "");
  }

  const canEditNotebook =
    openNotebook !== null &&
    (openNotebook.user_id === user?.id || openNotebook.share_permission === "edit");

  async function saveSharedNotebook() {
    if (!openNotebook) return;
    setSavingNotebook(true);
    try {
      const updated = await api.updateNotebook(openNotebook.id, { content: notebookDraft });
      setNotebooks((prev) =>
        prev.map((notebook) => (notebook.id === updated.id ? updated : notebook)),
      );
      setOpenNotebook(updated);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingNotebook(false);
    }
  }

  // ------------------------------------------------------------------ render
  if (loading) {
    return (
      <div className="mx-auto w-full max-w-screen-2xl px-4 py-6 sm:px-6">
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Cargando aula…
        </p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="mx-auto w-full max-w-screen-2xl space-y-4 px-4 py-6 sm:px-6">
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {error ?? "No se pudo cargar la clase"}
        </div>
        <Link
          href="/classes"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Volver a Aulas
        </Link>
      </div>
    );
  }

  return (
    <div
      data-class-detail-density={density}
      className={cn(
        "mx-auto w-full min-w-0 max-w-screen-2xl px-4 py-4 sm:px-6 lg:py-5",
        isDetailed ? "space-y-4" : "space-y-3",
      )}
    >
      {/* Miga de navegación */}
      <nav aria-label="Ruta del aula" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link
          href="/classes"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-accent hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Aulas
        </Link>
        <span aria-hidden="true">/</span>
        <span className="truncate font-medium text-foreground">{detail.name}</span>
      </nav>

      {/* Cabecera refinada del aula */}
      <header className="border-b border-border/60 pb-3">
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-start justify-between gap-x-5 gap-y-3",
            isDetailed ? "pb-2" : "pb-1",
          )}
        >
          <div className="flex min-w-0 max-w-full items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
            >
              <BookOpen className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">
                {detail.name}
              </h1>
              {detail.description && (
                <p
                  className={cn(
                    "mt-1 break-words text-muted-foreground [overflow-wrap:anywhere]",
                    isDetailed ? "text-sm" : "line-clamp-1 text-xs",
                  )}
                >
                  {detail.description}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                <span className={cn(isOwner && "font-medium text-primary")}>
                  {isOwner ? "Propietario" : "Miembro"}
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" />
                  {detail.member_count} {detail.member_count === 1 ? "miembro" : "miembros"}
                </span>
                {isDetailed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {assignments.length} {assignments.length === 1 ? "tarea" : "tareas"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {files.length + notebooks.length}{" "}
                      {files.length + notebooks.length === 1 ? "material" : "materiales"}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={copyCode}
              title="Copiar código para invitar"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/60 bg-background/80 px-2.5 font-mono text-xs tracking-widest transition-colors hover:border-primary/40 hover:bg-accent"
            >
              <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{detail.code}</span>
              <span className="font-sans text-xs tracking-normal text-muted-foreground">
                {copied ? "Copiado" : "Copiar"}
              </span>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-muted-foreground" />
              )}
            </button>
            {isOwner && (
              <details
                className="relative"
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !event.currentTarget.open) return;
                  event.preventDefault();
                  closeClassOptions(event.currentTarget);
                }}
              >
                <summary className="flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-border/60 bg-background/80 px-3 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-accent">
                  <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
                  <span>Opciones de la clase</span>
                </summary>
                <div className="absolute left-0 z-30 mt-1.5 grid min-w-[180px] gap-1 rounded-xl border border-border/70 bg-card p-1.5 shadow-lg sm:left-auto sm:right-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start rounded-lg"
                    onClick={(event) => {
                      const options = event.currentTarget.closest("details");
                      if (options) closeClassOptions(options);
                      startEditing();
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" /> Renombrar
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start rounded-lg"
                    onClick={() => void regenerateCode()}
                  >
                    <KeyRound className="h-3.5 w-3.5" /> Nuevo código
                  </Button>
                  <div className="my-0.5 h-px bg-border/60" />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void deleteClass()}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Eliminar
                  </Button>
                </div>
              </details>
            )}
          </div>
        </div>

        {editing && (
          <form onSubmit={saveEditing} className="app-glass-soft mt-3 max-w-2xl space-y-3 rounded-xl border border-border/60 p-3 sm:p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="edit-name" className="text-xs">
                  Nombre
                </Label>
                <Input
                  id="edit-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={200}
                  className="rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-description" className="text-xs">
                  Descripción
                </Label>
                <Input
                  id="edit-description"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  maxLength={2000}
                  className="rounded-lg"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="rounded-lg" disabled={!editName.trim()}>
                Guardar
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="rounded-lg"
                onClick={() => setEditing(false)}
              >
                Cancelar
              </Button>
            </div>
          </form>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Cuerpo del aula: navegación secundaria lateral expandible (escritorio) / barra horizontal (móvil) + contenido */}
      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
        <nav
          aria-label="Navegación del aula"
          data-class-nav-expanded={navExpanded ? "true" : "false"}
          onMouseEnter={() => setNavHovered(true)}
          onMouseLeave={() => setNavHovered(false)}
          onFocus={(event) => setNavFocused(event.target.matches(":focus-visible"))}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setNavFocused(false);
            }
          }}
          className={cn(
            "w-full min-w-0 shrink-0 lg:sticky lg:top-4",
            navPinned ? "lg:w-52" : "lg:w-12",
            navPreview && "lg:z-20",
          )}
        >
          <div
            className={cn(
              "lg:rounded-xl lg:border lg:border-border/60 lg:p-1.5",
              navExpanded ? "lg:w-52" : "lg:w-12",
              navPreview ? "lg:pointer-events-none lg:bg-card lg:shadow-lg" : "lg:bg-card/70",
            )}
          >
            <div className="mb-1 hidden items-center gap-2 px-1 pb-1 lg:flex lg:border-b lg:border-border/50">
              <button
                type="button"
                onClick={() => setNavPinned((prev) => !prev)}
                aria-expanded={navPinned}
                aria-label={
                  navPinned ? "Contraer navegación del aula" : "Expandir navegación del aula"
                }
                title={navPinned ? "Contraer navegación del aula" : "Expandir navegación del aula"}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 lg:pointer-events-auto"
              >
                {navPinned ? (
                  <PanelLeftClose className="h-4 w-4" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" />
                )}
              </button>
              {navExpanded && (
                <span className="truncate text-xs font-medium text-muted-foreground">
                  Secciones
                </span>
              )}
            </div>

            <div
              role="tablist"
              aria-label="Secciones de la clase"
              className="isolate flex flex-wrap gap-1 lg:flex-col lg:flex-nowrap"
            >
              {TABS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={label}
                    onClick={() => setTab(id)}
                    className={cn(
                      "relative flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 lg:gap-2 lg:text-sm",
                      active
                        ? cn("text-primary", !allowNavMotion && "bg-primary/10")
                        : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                      !navPinned && "lg:w-8 lg:justify-center lg:px-0",
                      navPreview && "lg:pointer-events-auto",
                    )}
                  >
                    {active && allowNavMotion && (
                      <motion.span
                        initial={false}
                        layoutId="class-tab-indicator"
                        className="absolute inset-0 -z-10 rounded-lg border border-primary/20 bg-primary/10"
                        transition={{ duration: tabTransitionDuration }}
                      />
                    )}
                    <Icon className="h-4 w-4 shrink-0" />
                    <span
                      className={cn(
                        "whitespace-nowrap",
                        !navExpanded && "lg:sr-only",
                        navPreview && "lg:pointer-events-none lg:absolute lg:left-full lg:ml-2",
                      )}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="min-w-0 flex-1">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              data-class-tab={tab}
              role="tabpanel"
              initial={allowNavMotion ? { opacity: 0 } : false}
              animate={{ opacity: 1 }}
              exit={{ opacity: allowNavMotion ? 0 : 1 }}
              transition={{ duration: tabTransitionDuration }}
              className="min-w-0"
            >
              {tab === "news" && (
                <ClassNewsTab
                  key={`${classId}:${user?.id ?? ""}`}
                  classId={classId}
                  messages={messages}
                  isOwner={isOwner}
                  userId={user?.id ?? ""}
                  onRefresh={loadAll}
                  onPin={togglePin}
                  onDelete={removeMessage}
                  assignments={assignments}
                  events={events}
                />
              )}
              {/* ------------------------------------------------------------- Calendario */}
              {tab === "calendar" && (
                <ClassCalendarTab
                  setMonth={setMonth}
                  month={month}
                  monthLabel={monthLabel}
                  setShareDatesOpen={setShareDatesOpen}
                  WEEKDAYS={WEEKDAYS}
                  grid={grid}
                  localDayKey={localDayKey}
                  eventsByDay={eventsByDay}
                  eventDate={eventDate}
                  setEventDate={setEventDate}
                  editingEventId={editingEventId}
                  eventFormOpen={eventFormOpen}
                  toggleEventForm={toggleEventForm}
                  eventFormRef={eventFormRef}
                  createEvent={createEvent}
                  eventTitle={eventTitle}
                  setEventTitle={setEventTitle}
                  eventStart={eventStart}
                  setEventStart={setEventStart}
                  eventEnd={eventEnd}
                  setEventEnd={setEventEnd}
                  eventLocation={eventLocation}
                  setEventLocation={setEventLocation}
                  eventDescription={eventDescription}
                  setEventDescription={setEventDescription}
                  eventIsExam={eventIsExam}
                  setEventIsExam={setEventIsExam}
                  savingEvent={savingEvent}
                  resetEventForm={resetEventForm}
                  upcomingEvents={upcomingEvents}
                  formatEventRange={formatEventRange}
                  user={user}
                  isOwner={isOwner}
                  canEditEvents={!!permissions?.includes("events")}
                  startEditEvent={startEditEvent}
                  removeEvent={removeEvent}
                />
              )}

              {/* ----------------------------------------------------------- Trabajo */}
              {tab === "work" && <ClassworkBoard key={`${classId}:${user?.id ?? ""}`} classId={classId} isOwner={isOwner} permissions={permissions} />}

              {tab === "notebooks" && (
                <ClassResourcesTab key={`${classId}:${user?.id ?? ""}`} notebooks={notebooks} files={files}>
                  {(visibleNotebooks, visibleFiles, searching) => [
                    <ClassNotebooksTab
                      key="notebooks"
                      notebooks={visibleNotebooks}
                      searching={searching}
                      user={user}
                      openSharedNotebook={openSharedNotebook}
                    />,
                    <ClassFilesTab
                      key="files"
                      fileInputRef={fileInputRef}
                      ACCEPT={ACCEPT}
                      onFileChange={onFileChange}
                      uploading={uploading}
                      progress={progress}
                      formatBytes={formatBytes}
                      files={visibleFiles}
                      searching={searching}
                      SharedFileRow={SharedFileRow}
                      canDeleteFile={canDeleteFile}
                      downloadFile={downloadFile}
                      removeFile={removeFile}
                    />,
                  ]}
                </ClassResourcesTab>
              )}

              {tab === "people" && (
                <ClassPeopleTab
                  detail={detail}
                  onChange={setDetail}
                  userId={user?.id ?? ""}
                  onLeave={isOwner && detail.members.length === 1 ? deleteClass : leaveClass}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {shareDatesOpen && detail ? (
        <ShareDatesDialog
          classId={detail.id}
          existing={events}
          onClose={() => setShareDatesOpen(false)}
          onCreated={(created) => setEvents((current) => [...current, ...created])}
        />
      ) : null}

      {openNotebook && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={openNotebook.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
          onClick={() => setOpenNotebook(null)}
        >
          <div
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border/70 bg-card p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/50 pb-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold">{openNotebook.title}</h2>
                <p className="text-xs text-muted-foreground">
                  {openNotebook.share_permission === "edit"
                    ? "Puedes editar este cuaderno"
                    : "Solo lectura"}
                  {openNotebook.user_id === user?.id ? " · Es tuyo" : ""}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="rounded-lg"
                onClick={() => setOpenNotebook(null)}
              >
                Cerrar
              </Button>
            </div>
            <textarea
              value={notebookDraft}
              readOnly={!canEditNotebook}
              onChange={(event) => setNotebookDraft(event.target.value)}
              className="mt-3 min-h-48 w-full resize-y rounded-lg border border-border/70 bg-background p-3 text-sm leading-6 outline-none focus:border-primary/50 read-only:bg-muted/40 sm:min-h-[320px]"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                Última actualización:{" "}
                {new Date(openNotebook.updated_at).toLocaleString("es-ES", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="rounded-lg"
                  onClick={() => setOpenNotebook(null)}
                >
                  Volver
                </Button>
                <NotebookHistory key={openNotebook.id} notebookId={openNotebook.id} />
                {canEditNotebook && (
                  <Button
                    size="sm"
                    className="rounded-lg"
                    onClick={saveSharedNotebook}
                    disabled={savingNotebook}
                  >
                    {savingNotebook && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
                    Guardar cambios
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const ClassPdfPreview = dynamic(() => import("./class/class-pdf-preview"), { ssr: false });

const SharedFileRow = memo(function SharedFileRow({
  file,
  canDelete,
  onDownload,
  onRemove,
}: {
  file: DocumentFile;
  canDelete: boolean;
  onDownload: (file: DocumentFile) => void;
  onRemove: (file: DocumentFile) => void;
}) {
  const filename = normalizeFilename(file.filename);
  const [reading, setReading] = useState(false);
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3 py-2 text-sm last:border-b-0">
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
          <FileText className="h-4 w-4" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium" title={filename}>
            {filename}
          </span>
          <span className="block text-xs text-muted-foreground">
            {formatBytes(file.size_bytes)}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {file.class_id && /\.pdf$/i.test(filename) && (
          <>
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs"
              aria-label={`Abrir ${filename}`} onClick={() => setReading(true)}>
              Abrir
            </Button>
            {reading && <ClassPdfPreview file={file} onClose={() => setReading(false)} />}
          </>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-lg"
          aria-label={`Descargar ${filename}`}
          title={`Descargar ${filename}`}
          onClick={() => onDownload(file)}
        >
          <Download className="h-4 w-4" />
        </Button>
        {canDelete && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-muted-foreground hover:text-destructive"
            aria-label={`Borrar ${filename}`}
            title={`Borrar ${filename}`}
            onClick={() => onRemove(file)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </span>
    </div>
  );
});

interface SharedDateCandidate {
  id: string;
  title: string;
  date: string;
  isExam: boolean;
  description: string | null;
}

/**
 * Diálogo para publicar en el calendario de la clase fechas del calendario
 * personal (fechas importantes y exámenes). Evita duplicar las que ya están.
 */
function ShareDatesDialog({
  classId,
  existing,
  onClose,
  onCreated,
}: {
  classId: string;
  existing: ClassEvent[];
  onClose: () => void;
  onCreated: (created: ClassEvent[]) => void;
}) {
  const [items, setItems] = useState<SharedDateCandidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [important, grades] = await Promise.all([
          api.importantDates(),
          api.grades(),
        ]);
        if (cancelled) return;
        const already = new Set(
          existing.map(
            (event) =>
              `${event.title.trim().toLowerCase()}|${event.start_at.slice(0, 10)}`,
          ),
        );
        const candidates: SharedDateCandidate[] = [
          ...important.map((item) => ({
            id: `important-${item.id}`,
            title: item.title,
            date: item.date.slice(0, 10),
            isExam: false,
            description: item.notes?.trim() || null,
          })),
          ...grades
            .filter((grade) => grade.is_exam && grade.graded_at)
            .map((grade) => ({
              id: `exam-${grade.id}`,
              title: grade.title,
              date: (grade.graded_at as string).slice(0, 10),
              isExam: true,
              description: null,
            })),
        ]
          .filter(
            (item) =>
              Boolean(item.date) &&
              !already.has(`${item.title.trim().toLowerCase()}|${item.date}`),
          )
          .sort((a, b) => a.date.localeCompare(b.date));
        setItems(candidates);
        setSelected(candidates.map((item) => item.id));
      } catch (caught) {
        if (!cancelled) setError(errorMessage(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [existing]);

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function confirm() {
    const chosen = items.filter((item) => selected.includes(item.id));
    if (chosen.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const created: ClassEvent[] = [];
      for (const item of chosen) {
        created.push(
          await api.createClassEvent(classId, {
            title: item.title,
            description: item.description,
            start_at: new Date(`${item.date}T09:00:00`).toISOString(),
            all_day: !item.isExam,
            is_exam: item.isExam,
          }),
        );
      }
      onCreated(created);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Compartir fechas de mi calendario"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-base font-semibold">Compartir fechas de mi calendario</h2>
            <p className="text-xs text-muted-foreground">
              Se añadirán al calendario de la clase y las verá todo el mundo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded p-1 text-muted-foreground hover:bg-accent"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 motion-safe:animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No quedan fechas por compartir: tus fechas importantes y exámenes ya están en el
              calendario de la clase.
            </p>
          ) : (
            <ul className="space-y-1">
              {items.map((item) => (
                <li key={item.id}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={selected.includes(item.id)}
                      onChange={() => toggle(item.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{item.title}</span>
                        {item.isExam ? (
                          <span className="shrink-0 rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                            Examen
                          </span>
                        ) : null}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {longDateLabel(item.date)}
                        {item.description ? ` · ${item.description}` : ""}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {error ? <p className="mt-3 text-xs text-destructive">{error}</p> : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {selected.length} seleccionada{selected.length === 1 ? "" : "s"}
          </span>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void confirm()}
              disabled={busy || selected.length === 0}
            >
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : null}
              Compartir en la clase
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Fecha legible de una fecha ISO corta (YYYY-MM-DD). */
function longDateLabel(key: string): string {
  const date = new Date(`${key}T00:00:00`);
  if (Number.isNaN(date.getTime())) return key;
  return date.toLocaleDateString("es-ES", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}
