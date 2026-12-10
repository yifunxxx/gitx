import { expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { TerminalConnection, type TerminalApi, type TerminalSink } from "./terminalConnection";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const info = { id: "pty", shell: "PowerShell", cwd: "C:/repo" };
const req = { cwd: info.cwd, shell: "default" as const, cols: 80, rows: 24 };
function fixture() {
  const read = deferred<Awaited<ReturnType<TerminalApi["terminalRead"]>>>();
  const api = {
    terminalOpen: vi.fn(async () => info),
    terminalRead: vi.fn(() => read.promise),
    terminalWrite: vi.fn(async (_req: Parameters<TerminalApi["terminalWrite"]>[0]) => null),
    terminalResize: vi.fn(async () => null),
    terminalClose: vi.fn(async () => null),
  };
  const sink: TerminalSink = {
    output: vi.fn((_bytes, done) => done()),
    opened: vi.fn(),
    exited: vi.fn(),
    error: vi.fn(),
  };
  return { api, sink, read, connection: new TerminalConnection(sink, api) };
}

it("does not resize an already matching PTY on activation", async () => {
  const f = fixture();
  f.connection.resize(req.cols, req.rows);
  void f.connection.start(req);
  await flushPromises();
  f.connection.resize(req.cols, req.rows);
  await flushPromises();
  expect(f.api.terminalResize).not.toHaveBeenCalled();
  await f.connection.close();
});

it.each(["close", "input-failure"] as const)(
  "finishes the read loop after %s without waiting for a stale read response",
  async (end) => {
    const f = fixture();
    const settled = vi.fn();
    const running = f.connection.start(req).then(settled);
    await flushPromises();
    if (end === "close") await f.connection.close();
    else {
      f.api.terminalWrite.mockRejectedValueOnce(new Error("input stopped"));
      f.connection.write("input");
    }
    await flushPromises();
    const finishedBeforeRead = settled.mock.calls.length;
    f.read.resolve({ data: [65], exited: true, exitCode: 7, error: "stale read" });
    await running;
    expect(finishedBeforeRead).toBe(1);
    expect(f.sink.output).not.toHaveBeenCalled();
    expect(f.api.terminalRead).toHaveBeenCalledOnce();
    expect(f.api.terminalClose).toHaveBeenCalledOnce();
    expect(vi.mocked(f.sink.exited).mock.calls).toEqual(end === "close" ? [] : [[null]]);
    expect(vi.mocked(f.sink.error).mock.calls).toEqual(
      end === "close" ? [] : [[new Error("input stopped"), "input"]],
    );
  },
);

it.each(["resolve", "reject"] as const)(
  "ends stale reads when close fails and preserves retry before a late %s",
  async (completion) => {
    const f = fixture();
    const settled = vi.fn();
    const running = f.connection.start(req).then(settled);
    await flushPromises();
    const failure = new Error("close response lost");
    f.api.terminalClose.mockRejectedValueOnce(failure);
    expect(await f.connection.close()).toBe(false);
    await flushPromises();
    const finishedBeforeRead = settled.mock.calls.length;
    const releasing = deferred<null>();
    f.api.terminalClose.mockReturnValueOnce(releasing.promise);
    const closed = vi.fn();
    const retry = f.connection.close().then(closed);
    await flushPromises();
    expect(closed).not.toHaveBeenCalled();
    if (completion === "resolve")
      f.read.resolve({ data: [65], exited: true, exitCode: 7, error: "stale read" });
    else f.read.reject(new Error("stale failure"));
    releasing.resolve(null);
    await Promise.all([running, retry]);
    expect(finishedBeforeRead).toBe(1);
    expect(closed).toHaveBeenCalledExactlyOnceWith(true);
    expect(f.api.terminalClose.mock.calls).toEqual([["pty"], ["pty"]]);
    expect(f.sink.output).not.toHaveBeenCalled();
    expect(f.sink.exited).not.toHaveBeenCalled();
    expect(f.sink.error).toHaveBeenCalledExactlyOnceWith(failure, "close");
  },
);

it("coalesces repeated sizes behind a pending resize", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const resizing = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(resizing.promise);
  f.connection.resize(100, 35);
  f.connection.resize(100, 35);
  f.connection.resize(100, 35);
  resizing.resolve(null);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledExactlyOnceWith({
    id: info.id,
    cols: 100,
    rows: 35,
  });
  await f.connection.close();
});

it("returns to the original size after a different in-flight resize", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const resizing = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(resizing.promise);
  f.connection.resize(100, 35);
  f.connection.resize(req.cols, req.rows);
  resizing.resolve(null);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(2);
  expect(f.api.terminalResize).toHaveBeenLastCalledWith({ id: info.id, cols: 80, rows: 24 });
  await f.connection.close();
});

it.each(["in-flight", "after-failure"])(
  "accepts an explicit identical size %s after resize failure",
  async (timing) => {
    const f = fixture();
    void f.connection.start(req);
    await flushPromises();
    const resizing = deferred<null>();
    f.api.terminalResize.mockReturnValueOnce(resizing.promise);
    f.connection.resize(100, 35);
    if (timing === "in-flight") f.connection.resize(100, 35);
    resizing.reject(new Error("response lost"));
    await flushPromises();
    if (timing === "after-failure") {
      expect(f.api.terminalResize).toHaveBeenCalledTimes(1);
      f.connection.resize(100, 35);
      await flushPromises();
    }
    expect(f.api.terminalResize).toHaveBeenCalledTimes(2);
    expect(f.api.terminalResize).toHaveBeenLastCalledWith({ id: info.id, cols: 100, rows: 35 });
    await f.connection.close();
  },
);

it("resends the original size after an uncertain resize failure", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  f.api.terminalResize.mockRejectedValueOnce(new Error("response lost after resize"));
  f.connection.resize(100, 35);
  await flushPromises();
  f.connection.resize(req.cols, req.rows);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(2);
  expect(f.api.terminalResize).toHaveBeenLastCalledWith({ id: info.id, cols: 80, rows: 24 });
  await f.connection.close();
});

it("waits for terminal parsing before reading more and preserves raw UTF-8 chunks", async () => {
  const f = fixture();
  let parsed!: () => void;
  f.sink.output = vi.fn((_bytes, done) => {
    parsed = done;
  });
  f.api.terminalRead.mockResolvedValueOnce({
    data: [228, 184],
    exited: false,
    exitCode: null,
    error: null,
  });
  f.api.terminalRead.mockResolvedValueOnce({ data: [173], exited: true, exitCode: 7, error: null });
  const running = f.connection.start(req);
  await flushPromises();
  expect(f.api.terminalRead).toHaveBeenCalledTimes(1);
  expect(f.sink.output).toHaveBeenLastCalledWith(new Uint8Array([228, 184]), expect.any(Function));
  parsed();
  await flushPromises();
  expect(f.api.terminalRead).toHaveBeenCalledTimes(2);
  expect(f.sink.exited).not.toHaveBeenCalled();
  parsed();
  await running;
  expect(f.sink.output).toHaveBeenLastCalledWith(new Uint8Array([173]), expect.any(Function));
  expect(f.sink.exited).toHaveBeenCalledWith(7);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
});

it("closes a late opening session after a close request", async () => {
  const f = fixture();
  const opening = deferred<typeof info>();
  f.api.terminalOpen.mockReturnValueOnce(opening.promise);
  const running = f.connection.start(req);
  const closing = f.connection.close();
  opening.resolve(info);
  await Promise.all([running, closing]);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  expect(f.sink.opened).not.toHaveBeenCalled();
  expect(f.api.terminalRead).not.toHaveBeenCalled();
});

it("releases a pending output callback on close and ignores late data", async () => {
  const f = fixture();
  f.sink.output = vi.fn();
  f.api.terminalRead.mockResolvedValueOnce({
    data: [1],
    exited: false,
    exitCode: null,
    error: null,
  });
  const running = f.connection.start(req);
  await flushPromises();
  await f.connection.close();
  await running;
  expect(f.api.terminalRead).toHaveBeenCalledTimes(1);
  expect(f.sink.exited).not.toHaveBeenCalled();
  expect(f.api.terminalClose).toHaveBeenCalledTimes(1);
});

it("batches waiting text while keeping interrupts and Enter at their input boundaries", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const blocked = deferred<null>();
  f.api.terminalWrite.mockReturnValueOnce(blocked.promise);
  f.connection.write("first");
  await flushPromises();
  for (let i = 0; i < 2048; i++) f.connection.write("中");
  f.connection.write("\x03");
  f.connection.write("x");
  f.connection.write("y");
  f.connection.write("\r");
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(1);
  blocked.resolve(null);
  await flushPromises();
  const packets = f.api.terminalWrite.mock.calls.map(([req]) => req.data);
  await f.connection.close();
  expect(packets).toHaveLength(5);
  expect(packets).toEqual(["first", "中".repeat(2048), "\x03", "xy", "\r"]);
});

it("releases the full queued text budget after a merged write", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  f.connection.write("a".repeat(8191));
  f.connection.write("b");
  f.connection.write("😀");
  await flushPromises();
  const chunks = f.api.terminalWrite.mock.calls.map(([req]) => req.data);
  expect(chunks).toEqual(["a".repeat(8191) + "b", "😀"]);
  f.connection.write("x".repeat(1024 * 1024));
  await flushPromises();
  expect(f.sink.error).not.toHaveBeenCalled();
  const accepted = f.api.terminalWrite.mock.calls.slice(2).map(([req]) => req.data).join("");
  expect(accepted).toBe("x".repeat(1024 * 1024));
  await f.connection.close();
});

it("drops a queued interrupt and Enter when a merged text write fails", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const failed = deferred<null>();
  f.api.terminalWrite.mockReturnValueOnce(failed.promise);
  f.connection.write("a");
  f.connection.write("b");
  f.connection.write("\x03");
  f.connection.write("\r");
  await flushPromises();
  failed.reject(new Error("partial input"));
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledExactlyOnceWith({ id: "pty", data: "ab" });
  expect(f.sink.exited).toHaveBeenCalledExactlyOnceWith(null);
  expect(f.api.terminalClose).toHaveBeenCalledOnce();
});

it("serializes large Unicode pastes and does not split a surrogate pair", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const first = deferred<null>();
  f.api.terminalWrite.mockReturnValueOnce(first.promise);
  const input = "a".repeat(8191) + "😀" + "中".repeat(9000);
  f.connection.write(input);
  f.connection.write("\r");
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(1);
  first.resolve(null);
  await flushPromises();
  const chunks = f.api.terminalWrite.mock.calls.map(([req]) => req.data);
  expect(chunks.join("")).toBe(input + "\r");
  for (const chunk of chunks) {
    expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(65536);
    expect(new TextDecoder().decode(new TextEncoder().encode(chunk))).toBe(chunk);
  }
  await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
});

it("closes during stalled input and output without sending the remaining paste after write succeeds", async () => {
  const f = fixture();
  const writing = deferred<null>();
  let parsed!: () => void;
  f.sink.output = vi.fn((_bytes, done) => {
    parsed = done;
  });
  f.api.terminalRead.mockResolvedValueOnce({
    data: [65],
    exited: false,
    exitCode: null,
    error: null,
  });
  f.api.terminalWrite.mockReturnValueOnce(writing.promise);
  const running = f.connection.start(req);
  await flushPromises();
  f.connection.write("p".repeat(768 * 1024));
  f.connection.write("\r");
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledExactlyOnceWith({
    id: "pty",
    data: "p".repeat(8192),
  });

  expect(await f.connection.close()).toBe(true);
  await running;
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  // ConPTY may finish the in-flight write successfully as it closes. That
  // success must not resume the remaining paste, Enter, or output pump.
  writing.resolve(null);
  parsed();
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(1);
  expect(f.api.terminalRead).toHaveBeenCalledTimes(1);
  expect(f.sink.error).not.toHaveBeenCalled();
  expect(f.sink.exited).not.toHaveBeenCalled();
});

it("stops a failed input stream before queued text or Enter can follow a partial write", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const failed = deferred<null>();
  const closing = deferred<null>();
  f.api.terminalWrite.mockResolvedValueOnce(null).mockReturnValueOnce(failed.promise);
  f.api.terminalClose.mockReturnValueOnce(closing.promise);
  f.connection.write("x".repeat(20000));
  f.connection.write("queued suffix");
  f.connection.write("\r");
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(2);
  const failure = new Error("write failed after a partial prefix");
  failed.reject(failure);
  await flushPromises();
  f.connection.write("later input");
  f.connection.resize(120, 40);
  f.read.resolve({ data: [65], exited: true, exitCode: 7, error: null });
  await flushPromises();
  const writes = f.api.terminalWrite.mock.calls.slice();
  closing.resolve(null);
  await running;
  await f.connection.close();
  expect(writes).toHaveLength(2);
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(2);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  expect(f.sink.error).toHaveBeenCalledWith(failure, "input");
  expect(f.sink.exited).toHaveBeenCalledExactlyOnceWith(null);
  expect(f.sink.output).not.toHaveBeenCalled();
  expect(f.api.terminalResize).not.toHaveBeenCalled();
});

it("releases an outstanding output parser when input fails", async () => {
  const f = fixture();
  let parsed!: () => void;
  f.sink.output = vi.fn((_bytes, done) => {
    parsed = done;
  });
  f.api.terminalRead.mockResolvedValueOnce({
    data: [65],
    exited: false,
    exitCode: null,
    error: null,
  });
  const running = f.connection.start(req);
  await flushPromises();
  f.api.terminalWrite.mockRejectedValueOnce(new Error("input unavailable"));
  f.connection.write("one input");
  await flushPromises();
  const ended = vi.fn();
  void running.then(ended);
  await flushPromises();
  const endedBeforeParserReply = ended.mock.calls.length;
  // Settle the old implementation as well, so the negative regression leaves no pending work.
  await f.connection.close();
  await running;
  parsed();
  await flushPromises();
  expect(endedBeforeParserReply).toBe(1);
  expect(f.api.terminalRead).toHaveBeenCalledTimes(1);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  expect(f.sink.exited).toHaveBeenCalledExactlyOnceWith(null);
});

it("ignores a late read failure after an input failure has ended the session", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const failure = new Error("input unavailable");
  f.api.terminalWrite.mockRejectedValueOnce(failure);
  f.connection.write("one input");
  await flushPromises();
  f.read.reject(new Error("read after close"));
  await running;
  expect(f.sink.error).toHaveBeenCalledExactlyOnceWith(failure, "input");
  expect(f.sink.exited).toHaveBeenCalledExactlyOnceWith(null);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
});

it.each(["close", "exit"])("ignores input failure arriving after %s", async (end) => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const writing = deferred<null>();
  f.api.terminalWrite.mockReturnValueOnce(writing.promise);
  f.connection.write("pending input");
  f.connection.write("\r");
  await flushPromises();
  if (end === "close") await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: 7, error: null });
  await running;
  writing.reject(new Error("obsolete input failure"));
  await flushPromises();
  expect(f.sink.error).not.toHaveBeenCalled();
  expect(f.api.terminalWrite).toHaveBeenCalledTimes(1);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  expect(vi.mocked(f.sink.exited).mock.calls).toEqual(end === "close" ? [] : [[7]]);
});

it("joins input failure cleanup when the tab is closed during release", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const closing = deferred<null>();
  f.api.terminalClose.mockReturnValueOnce(closing.promise);
  f.api.terminalWrite.mockRejectedValueOnce(new Error("input unavailable"));
  f.connection.write("input");
  await flushPromises();
  const completed = vi.fn();
  const close = f.connection.close().then(completed);
  await flushPromises();
  const completedBeforeRelease = completed.mock.calls.length;
  closing.resolve(null);
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await Promise.all([running, close]);
  expect(completedBeforeRelease).toBe(0);
  expect(completed).toHaveBeenCalledOnce();
  expect(f.api.terminalClose).toHaveBeenCalledOnce();
});

it("drops queued dimensions and late resize errors when input fails", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const resizing = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(resizing.promise);
  f.connection.resize(90, 30);
  f.connection.resize(120, 40);
  f.api.terminalWrite.mockRejectedValueOnce(new Error("input unavailable"));
  f.connection.write("input");
  await flushPromises();
  resizing.reject(new Error("resize after input stopped"));
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await running;
  await flushPromises();
  expect(f.sink.error).toHaveBeenCalledExactlyOnceWith(new Error("input unavailable"), "input");
  expect(f.api.terminalResize).toHaveBeenCalledOnce();
  expect(f.api.terminalClose).toHaveBeenCalledOnce();
});

it("rejects oversized queued input without ending a healthy terminal", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  f.connection.write("x".repeat(1024 * 1024 + 1));
  f.connection.write("accepted input");
  await flushPromises();
  expect(f.api.terminalWrite).toHaveBeenCalledExactlyOnceWith({
    id: "pty",
    data: "accepted input",
  });
  expect(f.sink.error).toHaveBeenCalledOnce();
  expect(f.sink.exited).not.toHaveBeenCalled();
  expect(f.api.terminalClose).not.toHaveBeenCalled();
  await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await running;
});

it("coalesces resize bursts without allowing an old size to arrive last", async () => {
  const f = fixture();
  void f.connection.start(req);
  await flushPromises();
  const first = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(first.promise);
  f.connection.resize(90, 30);
  f.connection.resize(100, 35);
  f.connection.resize(120, 40);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(1);
  first.resolve(null);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(2);
  expect(f.api.terminalResize).toHaveBeenLastCalledWith({ id: "pty", cols: 120, rows: 40 });
  await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
});

it("releases the PTY after a read failure", async () => {
  const f = fixture();
  f.api.terminalRead.mockRejectedValueOnce(new Error("broken IPC"));
  await f.connection.start(req);
  expect(f.sink.error).toHaveBeenCalledOnce();
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
});

it("retains the terminal id after failed close so an explicit retry can release it", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const error = new Error("close IPC failed");
  f.api.terminalClose.mockRejectedValueOnce(error);
  const first = await f.connection.close();
  f.connection.write("must not send");
  const retry = await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: 0, error: null });
  await running;
  expect(first).toBe(false);
  expect(retry).toBe(true);
  expect(f.api.terminalClose.mock.calls).toEqual([["pty"], ["pty"]]);
  expect(f.api.terminalWrite).not.toHaveBeenCalled();
  expect(f.sink.error).toHaveBeenCalledExactlyOnceWith(error, "close");
});

it("waits for a pending open and shares its close result with the caller", async () => {
  const f = fixture();
  const opening = deferred<typeof info>();
  const releasing = deferred<null>();
  f.api.terminalOpen.mockReturnValueOnce(opening.promise);
  f.api.terminalClose.mockReturnValueOnce(releasing.promise);
  const running = f.connection.start(req);
  const settled = vi.fn();
  const closing = f.connection.close().then(settled);
  await flushPromises();
  const beforeOpen = settled.mock.calls.length;
  opening.resolve(info);
  await flushPromises();
  const beforeRelease = settled.mock.calls.length;
  releasing.resolve(null);
  await Promise.all([running, closing]);
  expect(beforeOpen).toBe(0);
  expect(beforeRelease).toBe(0);
  expect(settled).toHaveBeenCalledExactlyOnceWith(true);
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
  expect(f.sink.opened).not.toHaveBeenCalled();
});

it("allows retry after automatic exit cleanup fails", async () => {
  const f = fixture();
  f.api.terminalClose.mockRejectedValueOnce(new Error("close IPC failed"));
  f.api.terminalRead.mockResolvedValueOnce({ data: [], exited: true, exitCode: 7, error: null });
  await f.connection.start(req);
  const result = await f.connection.close();
  expect(result).toBe(true);
  expect(f.api.terminalClose.mock.calls).toEqual([["pty"], ["pty"]]);
  expect(f.sink.exited).toHaveBeenCalledExactlyOnceWith(7);
});

it("settles close successfully when the pending open fails", async () => {
  const f = fixture();
  const opening = deferred<typeof info>();
  f.api.terminalOpen.mockReturnValueOnce(opening.promise);
  const running = f.connection.start(req);
  const closing = f.connection.close();
  opening.reject(new Error("opening failed"));
  expect(await closing).toBe(true);
  await running;
  expect(f.api.terminalClose).not.toHaveBeenCalled();
  expect(f.sink.opened).not.toHaveBeenCalled();
  expect(f.sink.error).not.toHaveBeenCalled();
});

it("shares a failed close without automatic retries and allows a later explicit retry", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const releasing = deferred<null>();
  f.api.terminalClose.mockReturnValueOnce(releasing.promise);
  const first = f.connection.close();
  const duplicate = f.connection.close();
  releasing.reject(new Error("not confirmed"));
  expect(await Promise.all([first, duplicate])).toEqual([false, false]);
  await flushPromises();
  expect(f.api.terminalClose).toHaveBeenCalledOnce();
  expect(await f.connection.close()).toBe(true);
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await running;
  expect(f.api.terminalClose).toHaveBeenCalledTimes(2);
  expect(f.sink.error).toHaveBeenCalledOnce();
});

it("applies the latest queued size after an older resize fails", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const first = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(first.promise);
  f.connection.resize(90, 30);
  f.connection.resize(100, 35);
  f.connection.resize(120, 40);
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(1);
  first.reject(new Error("temporary resize failure"));
  await flushPromises();
  await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await running;
  expect(f.api.terminalResize.mock.calls).toEqual([
    [{ id: "pty", cols: 90, rows: 30 }],
    [{ id: "pty", cols: 120, rows: 40 }],
  ]);
  expect(f.sink.error).toHaveBeenCalledExactlyOnceWith(new Error("temporary resize failure"));
});

it("does not retry failed sizes and accepts a later explicit resize", async () => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const first = deferred<null>();
  f.api.terminalResize
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error("latest size also failed"));
  f.connection.resize(90, 30);
  f.connection.resize(120, 40);
  first.reject(new Error("first size failed"));
  await flushPromises();
  const failedCalls = f.api.terminalResize.mock.calls.slice();
  await flushPromises();
  expect(f.api.terminalResize.mock.calls).toEqual(failedCalls);
  f.connection.resize(130, 45);
  await flushPromises();
  await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: null, error: null });
  await running;
  expect(failedCalls).toEqual([
    [{ id: "pty", cols: 90, rows: 30 }],
    [{ id: "pty", cols: 120, rows: 40 }],
  ]);
  expect(f.api.terminalResize).toHaveBeenLastCalledWith({ id: "pty", cols: 130, rows: 45 });
  expect(f.sink.error).toHaveBeenCalledTimes(2);
});

it.each(["close", "exit"])("drops queued sizes and late resize errors after %s", async (end) => {
  const f = fixture();
  const running = f.connection.start(req);
  await flushPromises();
  const first = deferred<null>();
  f.api.terminalResize.mockReturnValueOnce(first.promise);
  f.connection.resize(90, 30);
  f.connection.resize(120, 40);
  if (end === "close") await f.connection.close();
  f.read.resolve({ data: [], exited: true, exitCode: 0, error: null });
  await running;
  first.reject(new Error("obsolete resize"));
  await flushPromises();
  expect(f.api.terminalResize).toHaveBeenCalledTimes(1);
  expect(f.sink.error).not.toHaveBeenCalled();
  expect(f.api.terminalClose).toHaveBeenCalledExactlyOnceWith("pty");
});
