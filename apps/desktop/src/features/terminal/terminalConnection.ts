import { commands, type TerminalInfo, type TerminalOpenReq } from "@/lib/backend/bindings";
import { cancellableWait } from "@/lib/cancellableWait";
import { terminalSize } from "./terminalSize";

const inputChunkSize = 8192;

export type TerminalApi = Pick<
  typeof commands,
  "terminalOpen" | "terminalRead" | "terminalWrite" | "terminalResize" | "terminalClose"
>;

export type TerminalSink = {
  output: (bytes: Uint8Array, done: () => void) => void;
  opened: (info: TerminalInfo) => void;
  exited: (code: number | null) => void;
  error: (error: unknown, source?: "input" | "close") => void;
};

/** One outstanding read per PTY; only request more once xterm has parsed it. */
export class TerminalConnection {
  private id: string | null = null;
  private closed = false;
  private ended = false;
  private input = Promise.resolve();
  private queuedInput = 0;
  private pendingText: { data: string } | null = null;
  private resizeRunning = false;
  private dimensions: { cols: number; rows: number } | null = null;
  private appliedDimensions: { cols: number; rows: number } | null = null;
  private releaseOutput: (() => void) | null = null;
  private releasing: Promise<boolean> | null = null;
  private opening: Promise<TerminalInfo> | null = null;
  private pending = new Set<() => void>();

  constructor(
    private sink: TerminalSink,
    private api: TerminalApi = commands,
  ) {}

  private async waitForResponse<T>(operation: Promise<T>) {
    const wait = cancellableWait(operation);
    this.pending.add(wait.cancel);
    try {
      return await wait.result;
    } finally {
      this.pending.delete(wait.cancel);
    }
  }

  private stopWaiting() {
    // Stop retaining this connection and its input queue through stale IPC.
    // Opening and closing still need their real results to release the PTY.
    for (const cancel of this.pending) cancel();
    this.pending.clear();
    this.releaseOutput?.();
    this.releaseOutput = null;
  }

  async start(req: TerminalOpenReq) {
    if (this.closed || this.ended || this.opening || this.id) return;
    try {
      this.opening = this.api.terminalOpen(req);
      const info = await this.opening;
      this.id = info.id;
      this.appliedDimensions = { cols: req.cols, rows: req.rows };
      this.opening = null;
      if (this.closed) {
        await this.release();
        return;
      }
      this.sink.opened(info);
      void this.flushResize();
      await this.pump();
    } catch (error) {
      this.opening = null;
      await this.fail(error);
    }
  }

  private async pump() {
    while (!this.closed && !this.ended && this.id) {
      const result = await this.waitForResponse(this.api.terminalRead(this.id));
      if (result.cancelled || this.closed || this.ended) break;
      const output = result.value;
      if (output.data.length) {
        await new Promise<void>((resolve) => {
          this.releaseOutput = resolve;
          this.sink.output(new Uint8Array(output.data), () => {
            this.releaseOutput = null;
            resolve();
          });
        });
      }
      if (this.closed || this.ended) break;
      if (output.error) this.sink.error(output.error);
      if (output.exited) {
        this.ended = true;
        this.dimensions = null;
        this.stopWaiting();
        this.sink.exited(output.exitCode);
        await this.release();
        break;
      }
    }
  }

  write(data: string) {
    if (this.closed || this.ended || !this.id || !data) return;
    if (this.queuedInput + data.length > 1024 * 1024) {
      this.sink.error(new Error("Terminal input queue is full; wait before pasting more."));
      return;
    }
    this.queuedInput += data.length;
    // Only merge text that is still waiting. Keep terminal controls (including
    // Enter and Ctrl+C) in their own writes, after the preceding acknowledgement.
    const textOnly = data.length <= inputChunkSize && !/\p{Cc}/u.test(data);
    if (textOnly && this.pendingText && this.pendingText.data.length + data.length <= inputChunkSize) {
      this.pendingText.data += data;
      return;
    }
    const packet = { data };
    this.pendingText = textOnly ? packet : null;
    this.input = this.input
      .then(async () => {
        if (this.pendingText === packet) this.pendingText = null;
        const data = packet.data;
        // Keep UTF-16 surrogate pairs intact; each UTF-8 IPC write stays below 64 KiB.
        for (let from = 0; from < data.length;) {
          if (this.closed || this.ended || !this.id) return;
          let to = Math.min(from + inputChunkSize, data.length);
          const last = data.charCodeAt(to - 1);
          if (to < data.length && last >= 0xd800 && last <= 0xdbff) to--;
          const result = await this.waitForResponse(
            this.api.terminalWrite({ id: this.id, data: data.slice(from, to) }),
          );
          if (result.cancelled) return;
          from = to;
        }
      })
      .catch((error) => this.fail(error, "input"))
      .finally(() => {
        this.queuedInput -= packet.data.length;
      });
  }

  resize(cols: number, rows: number) {
    if (this.closed || this.ended) return;
    const size = terminalSize(cols, rows);
    if (!size) return;
    this.dimensions = size;
    void this.flushResize();
  }

  private async flushResize() {
    if (this.resizeRunning || !this.id || this.closed || this.ended) return;
    this.resizeRunning = true;
    try {
      while (this.dimensions && this.id && !this.closed && !this.ended) {
        const dimensions = this.dimensions;
        this.dimensions = null;
        if (
          dimensions.cols === this.appliedDimensions?.cols &&
          dimensions.rows === this.appliedDimensions?.rows
        )
          continue;
        try {
          const result = await this.waitForResponse(
            this.api.terminalResize({ id: this.id, ...dimensions }),
          );
          if (result.cancelled || this.closed || this.ended) return;
          this.appliedDimensions = dimensions;
        } catch (error) {
          // A failed response cannot prove that the PTY kept its old size.
          this.appliedDimensions = null;
          if (!this.closed && !this.ended) this.sink.error(error);
          // A newer size may have arrived during the failed request. Consume
          // that pending size, but never automatically retry the failed one.
        }
      }
    } finally {
      this.resizeRunning = false;
    }
  }

  private async fail(error: unknown, source?: "input") {
    if (this.closed || this.ended) return;
    // A failed write may have reached the shell only partially. Never let
    // queued input (especially Enter) continue against that unknown state.
    this.ended = true;
    this.dimensions = null;
    this.stopWaiting();
    if (source) this.sink.error(error, source);
    else this.sink.error(error);
    if (this.id) this.sink.exited(null);
    await this.release();
  }

  private async release() {
    if (this.releasing) return this.releasing;
    const id = this.id;
    if (!id) return true;
    this.releasing = (async () => {
      try {
        await this.api.terminalClose(id);
        this.id = null;
        return true;
      } catch (error) {
        // Keep the identity for an explicit retry. A lost response does not
        // prove that the backend released the shell; close is idempotent.
        this.sink.error(error, "close");
        return false;
      }
    })();
    try {
      return await this.releasing;
    } finally {
      this.releasing = null;
    }
  }

  async close() {
    this.closed = true;
    this.dimensions = null;
    this.stopWaiting();
    if (this.opening) {
      try {
        await this.opening;
      } catch {
        // A failed open has no PTY identity to release.
      }
    }
    return this.release();
  }
}
