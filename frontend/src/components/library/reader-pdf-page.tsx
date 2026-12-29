"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { Page } from "react-pdf";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

import type { ReaderHighlight, ReaderHighlightRect } from "@/lib/reader-highlights";
import { cn } from "@/lib/utils";
import { isRenderingCancelledError, type OutlineNode } from "./reader-helpers";

export function PdfThumbnail({
  pdfDocument,
  pageNumber,
  active,
  scrollRootRef,
  onSelect,
}: {
  pdfDocument: PDFDocumentProxy | null;
  pageNumber: number;
  active: boolean;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  onSelect: (page: number) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    setRendered(false);
  }, [pageNumber, pdfDocument]);

  useEffect(() => {
    const element = buttonRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1];
        if (!latest) return;
        setVisible(latest.isIntersecting);
      },
      { root: scrollRootRef.current, rootMargin: "360px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRootRef]);

  useEffect(() => {
    if (!pdfDocument || !visible) {
      setRendered(false);
      return;
    }
    setFailed(false);
    setRendered(false);
    let cancelled = false;
    let cleanedUp = false;
    let task: RenderTask | null = null;
    let page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>> | null = null;
    const mountedCanvas = canvasRef.current;

    const cleanupPage = () => {
      if (cleanedUp || !page) return;
      cleanedUp = true;
      try {
        page.cleanup();
      } catch {
        /* La página o el documento ya fueron liberados. */
      }
    };

    const render = async () => {
      try {
        const resolvedPage = await pdfDocument.getPage(pageNumber);
        page = resolvedPage;
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 112 / base.width });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        const context = canvas.getContext("2d");
        if (!context) return;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        task = page.render({ canvasContext: context, viewport });
        await task.promise;
        if (!cancelled) {
          setRendered(true);
        }
      } catch (caught) {
        if (!cancelled && !isRenderingCancelledError(caught)) {
          setFailed(true);
        }
      } finally {
        cleanupPage();
      }
    };

    void render();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* La tarea ya terminó o pdf.js la canceló. */
      }
      cleanupPage();
      if (mountedCanvas) {
        mountedCanvas.width = 0;
        mountedCanvas.height = 0;
      }
    };
  }, [pageNumber, pdfDocument, visible]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Ir a la página ${pageNumber}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "pdf-reader-thumbnail min-w-0 rounded-lg border p-1.5 text-left transition-colors",
        active
          ? "border-[color:var(--reader-ring)] bg-[var(--reader-selection)]"
          : "border-[color:var(--reader-border)] bg-[var(--reader-surface)] hover:border-[color:var(--reader-ring)] hover:bg-[var(--reader-surface)]",
      )}
    >
      <span
        className="relative block overflow-hidden rounded-lg bg-[var(--reader-surface)]"
        style={{ aspectRatio: "1 / 1.414" }}
      >
        {visible ? (
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className={cn(
              "block h-full w-full object-contain transition-opacity",
              rendered && !failed ? "opacity-100" : "opacity-0",
            )}
          />
        ) : null}
        {failed || (visible && !rendered) ? (
          <span className="absolute inset-0 flex items-center justify-center text-[10px] text-[color:var(--reader-muted)]">
            {failed ? "—" : <Loader2 className="h-4 w-4 animate-spin" />}
          </span>
        ) : null}
      </span>
      <span className="mt-1 flex items-center justify-between gap-1 text-[9.5px]">
        <span className="truncate text-[color:var(--reader-secondary)]">Página {pageNumber}</span>
        {active ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--reader-ring)]" /> : null}
      </span>
    </button>
  );
}

export interface PdfPageProps {
  pageNumber: number;
  width?: number;
  height?: number;
  placeholderHeight: number;
  keepMounted: boolean;
  customTextRenderer: ((textItem: { str: string }) => string) | undefined;
  register: (page: number, element: HTMLDivElement | null) => void;
  highlights: ReaderHighlight[];
  draft: ReaderHighlightRect | null;
}

export function PdfPage({
  pageNumber,
  width,
  height,
  placeholderHeight,
  keepMounted,
  customTextRenderer,
  register,
  highlights,
  draft,
}: PdfPageProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [inViewport, setInViewport] = useState(false);
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(null);

  useEffect(() => {
    register(pageNumber, shellRef.current);
    return () => register(pageNumber, null);
  }, [pageNumber, register]);

  useEffect(() => {
    const element = shellRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1];
        if (!latest) return;
        setInViewport(latest.isIntersecting);
      },
      { rootMargin: "1000px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const handlePageLoadSuccess = useCallback(
    (page: { originalWidth: number; originalHeight: number }) => {
      if (page.originalWidth > 0 && page.originalHeight > 0) {
        const ratio = page.originalHeight / page.originalWidth;
        if (Number.isFinite(ratio) && ratio >= 0.25 && ratio <= 4) {
          setMeasuredAspect(ratio);
        }
      }
    },
    [],
  );

  const shouldRender = inViewport || keepMounted;
  const resolvedPlaceholderHeight =
    height ??
    (measuredAspect !== null
      ? Math.round((width ?? 800) * measuredAspect)
      : placeholderHeight);

  const highlightLayer =
    highlights.length > 0 || draft ? (
      <div aria-hidden="true" className="pdf-highlight-layer">
        {highlights.map((mark) =>
          mark.rects.map((rect, index) => (
            <span
              key={`${mark.id}-${index}`}
              className="pdf-highlight"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.w * 100}%`,
                height: `${rect.h * 100}%`,
              }}
            />
          )),
        )}
        {draft ? (
          <span
            className="pdf-highlight pdf-highlight-draft"
            style={{
              left: `${draft.x * 100}%`,
              top: `${draft.y * 100}%`,
              width: `${draft.w * 100}%`,
              height: `${draft.h * 100}%`,
            }}
          />
        ) : null}
      </div>
    ) : null;

  return (
    <div
      ref={shellRef}
      id={`pdf-page-${pageNumber}`}
      data-page={pageNumber}
      className="pdf-page-shell"
      style={{ minHeight: resolvedPlaceholderHeight }}
    >
      {shouldRender ? (
        height ? (
          <Page
            pageNumber={pageNumber}
            height={height}
            onLoadSuccess={handlePageLoadSuccess}
            customTextRenderer={customTextRenderer}
            className="pdf-page"
          >
            {highlightLayer}
          </Page>
        ) : (
          <Page
            pageNumber={pageNumber}
            width={width ?? 800}
            onLoadSuccess={handlePageLoadSuccess}
            customTextRenderer={customTextRenderer}
            className="pdf-page"
          >
            {highlightLayer}
          </Page>
        )
      ) : (
        <div
          className="pdf-page-placeholder"
          style={{ height: resolvedPlaceholderHeight }}
        >
          <span>Página {pageNumber}</span>
        </div>
      )}
    </div>
  );
}

export function OutlineItems({
  nodes,
  depth = 0,
  onGo,
}: {
  nodes: OutlineNode[];
  depth?: number;
  onGo: (page: number) => void;
}) {
  return (
    <div>
      {nodes.map((node, index) => (
        <div key={`${depth}-${index}-${node.title}`}>
          <button
            type="button"
            disabled={!node.page}
            onClick={() => node.page && onGo(node.page)}
            className="flex w-full items-baseline gap-2 rounded-lg py-1.5 pr-2 text-left text-[12px] text-[color:var(--reader-secondary)] transition hover:bg-[var(--reader-surface)] hover:text-[color:var(--reader-ink)] disabled:cursor-default disabled:opacity-50"
            style={{ paddingLeft: `${10 + depth * 14}px` }}
          >
            <span className="min-w-0 flex-1 leading-4">{node.title}</span>
            {node.page && (
              <span className="shrink-0 text-[9px] tabular-nums text-[color:var(--reader-muted)]">
                {node.page}
              </span>
            )}
          </button>
          {node.children.length > 0 && (
            <OutlineItems nodes={node.children} depth={depth + 1} onGo={onGo} />
          )}
        </div>
      ))}
    </div>
  );
}

export function ReaderState({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div className="pdf-reader pdf-reader-state flex min-h-dvh items-center justify-center p-5">
      <div
        className={cn(
          "w-full max-w-md rounded-xl border p-6 text-center",
          error
            ? "border-rose-400/20 bg-rose-500/10"
            : "border-[color:var(--reader-border)] bg-[var(--reader-surface)]",
        )}
      >
        {children}
      </div>
    </div>
  );
}
