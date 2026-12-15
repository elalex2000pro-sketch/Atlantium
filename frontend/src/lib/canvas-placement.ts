import type { Rect, Viewport, XYPosition } from "@xyflow/react";

type Size = Pick<Rect, "width" | "height">;
const GAP = 32;

/** Coordenadas de la pizarra, independientes del zoom y de la página. */
export function findCanvasSlot(occupied: Rect[], size: Size, view: Rect): XYPosition {
  const { width, height } = size;
  const center = { x: view.x + (view.width - width) / 2, y: view.y + (view.height - height) / 2 };
  const free = (p: XYPosition) => occupied.every((r) =>
    p.x + width + GAP <= r.x || p.x >= r.x + r.width + GAP ||
    p.y + height + GAP <= r.y || p.y >= r.y + r.height + GAP,
  );
  if (free(center)) return center;

  const inside = (p: XYPosition) => p.x >= view.x && p.y >= view.y &&
    p.x + width <= view.x + view.width && p.y + height <= view.y + view.height;
  const distance = (p: XYPosition) => (p.x - center.x) ** 2 + (p.y - center.y) ** 2;
  // Acotar las búsquedas de colisiones para no comparar cada par en mapas grandes.
  const neighbors = [...occupied].sort((a, b) => distance(a) - distance(b)).slice(0, 16);
  const slots = neighbors.flatMap((r) => {
    const x = r.x + (r.width - width) / 2;
    const y = r.y + (r.height - height) / 2;
    return [
      { x, y: r.y + r.height + GAP },
      { x, y: r.y - height - GAP },
      { x: r.x + r.width + GAP, y },
      { x: r.x - width - GAP, y },
    ];
  });
  // Mantener el sentido de lectura de arriba abajo en caso de empate.
  slots.sort((a, b) => Number(inside(b)) - Number(inside(a)) || Math.round(distance(a) - distance(b)));
  const nearest = slots.find(free);
  if (nearest) return nearest;

  // Si el núcleo está lleno, avanzar por la columna central hasta el primer hueco.
  const below = { ...center };
  for (const r of [...occupied].sort((a, b) => a.y - b.y)) {
    if (below.y + height + GAP <= r.y) break;
    if (below.x + width + GAP > r.x && below.x < r.x + r.width + GAP) {
      below.y = Math.max(below.y, r.y + r.height + GAP);
    }
  }
  return below;
}

/** Desplaza la cámara sin alterar posiciones, dejando sitio para los controles. */
export function revealCanvasItem(view: Viewport, panel: Size, item: Rect): Viewport | null {
  const margin = 14;
  const bottom = 64;
  const zoom = Math.max(0.2, Math.min(
    view.zoom,
    (panel.width - 2 * margin) / item.width,
    (panel.height - margin - bottom) / item.height,
  ));
  const adjust = (offset: number, start: number, size: number, limit: number) =>
    Math.min(limit - (start + size) * zoom, Math.max(offset, margin - start * zoom));
  const x = adjust(view.x, item.x, item.width, panel.width - margin);
  const y = adjust(view.y, item.y, item.height, panel.height - bottom);
  if (x === view.x && y === view.y && zoom === view.zoom) return null;
  return { x, y, zoom };
}
