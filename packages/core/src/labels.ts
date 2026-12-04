// labels.ts — decides which room labels to show so they never overlap (decluttering).
// Works on screen boxes, so it is the same for 2D, 3D and rotated maps.

export interface LabelBox {
  id: string;
  x: number; // centre on screen, px
  y: number;
  width: number; // px
  height: number;
  priority: number; // higher wins when two labels overlap
}

/** Returns the ids of labels to show: highest priority first, skipping any that would overlap. */
export function declutterLabels(boxes: LabelBox[], paddingPx = 0, viewport?: { width: number; height: number }): Set<string> {
  const placed: Array<{ l: number; t: number; r: number; b: number }> = [];
  const shown = new Set<string>();
  const order = [...boxes].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  for (const box of order) {
    const rect = {
      l: box.x - box.width / 2 - paddingPx,
      t: box.y - box.height / 2 - paddingPx,
      r: box.x + box.width / 2 + paddingPx,
      b: box.y + box.height / 2 + paddingPx,
    };
    if (viewport && (rect.r < 0 || rect.b < 0 || rect.l > viewport.width || rect.t > viewport.height)) continue; // off screen
    if (placed.some((p) => rect.l < p.r && rect.r > p.l && rect.t < p.b && rect.b > p.t)) continue; // overlaps
    placed.push(rect);
    shown.add(box.id);
  }
  return shown;
}
