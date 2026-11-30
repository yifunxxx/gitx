/** Keep the renderer and PTY within the bounds accepted by terminal_size in Rust. */
export function terminalSize(cols: number, rows: number) {
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) return undefined;
  return {
    cols: Math.min(500, Math.max(2, Math.floor(cols))),
    rows: Math.min(300, Math.max(1, Math.floor(rows))),
  };
}
