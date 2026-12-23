/** Fits an export inside the largest texture the GPU can render, keeping its aspect ratio. */
export function clampExportSize(
  width: number,
  height: number,
  maxSide: number
): { width: number; height: number } {
  const w = Number.isFinite(width) ? Math.max(1, width) : 1;
  const h = Number.isFinite(height) ? Math.max(1, height) : 1;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}
