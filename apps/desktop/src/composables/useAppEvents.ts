import { onMounted, onUnmounted } from "vue";
import { i18n } from "@/i18n";
import { isTauri } from "@/lib/utils";
import { useJobsStore, type JobStart } from "@/stores/jobsStore";
import { useConsoleStore } from "@/stores/consoleStore";
import { formatErrorMessage } from "@/lib/errors";

/** Own each subscription as soon as it resolves, including after unmount. */
export function useAppEvents() {
  const jobs = useJobsStore();
  const console = useConsoleStore();
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const cleanups: (() => void)[] = [];
  const keep = (cleanup: () => void) => (disposed ? cleanup() : cleanups.push(cleanup));
  const report = (error: unknown) => {
    if (!disposed) console.append("stderr", formatErrorMessage(error));
  };
  const onLine = (payload: { stream: string; line: string }) => {
    if (!disposed) console.append(payload.stream as "cmd" | "stdout" | "stderr", payload.line);
  };
  const refresh = () => {
    void jobs.refresh(() => !disposed).catch(report);
  };

  onMounted(async () => {
    if (!isTauri()) {
      const handler = (event: Event) => onLine((event as CustomEvent).detail);
      window.addEventListener("console://line", handler);
      keep(() => window.removeEventListener("console://line", handler));
      return;
    }
    try {
      const { listen } = await import("@tauri-apps/api/event");
      if (disposed) return;
      await Promise.allSettled([
        listen<{ stream: string; line: string }>("console://line", (e) => onLine(e.payload))
          .then(keep)
          .catch(report),
        listen<JobStart>("job://started", (e) => {
          if (!disposed)
            jobs.started(
              {
                id: e.payload.id,
                title: e.payload.title,
                cancellable: e.payload.cancellable,
                startedAt: e.payload.startedAt,
              },
              "native",
            );
        })
          .then(keep)
          .catch(report),
        listen<{
          id: string;
          percent?: number | null;
          message?: string | null;
          phase?: string | null;
          clonePhase?: string;
        }>("job://progress", ({ payload }) => {
          if (disposed) return;
          const patch: { percent?: number; message?: string } = {};
          if (payload.percent !== undefined) patch.percent = payload.percent ?? undefined;
          if (payload.clonePhase && i18n.global.te(`clone.phases.${payload.clonePhase}`)) {
            patch.message = i18n.global.t(`clone.phases.${payload.clonePhase}`);
          } else if (payload.message !== undefined || payload.phase !== undefined) {
            patch.message = payload.message ?? payload.phase ?? undefined;
          }
          if ("percent" in patch || "message" in patch) jobs.progress(payload.id, patch);
        })
          .then(keep)
          .catch(report),
        listen<{ id: string }>("job://finished", (e) => {
          if (!disposed) jobs.finished(e.payload.id);
        })
          .then(keep)
          .catch(report),
      ]);
    } catch (error) {
      report(error);
    }
    if (disposed) return;
    refresh();
    // Reconcile missed events against actual native jobs, never an age cutoff.
    timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
  });
  onUnmounted(() => {
    disposed = true;
    if (timer) clearInterval(timer);
    window.removeEventListener("focus", refresh);
    cleanups.splice(0).forEach((cleanup) => cleanup());
  });
}
