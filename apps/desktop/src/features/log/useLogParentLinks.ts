import { computed, onScopeDispose, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { toast } from "@/composables/useToast";
import { cancellableWait } from "@/lib/cancellableWait";
import { formatErrorMessage } from "@/lib/errors";
import { useLogStore } from "@/stores/logStore";

type PendingParent = {
  sha: string;
  valid: () => boolean;
  cancel: () => void;
  releaseFocus: () => void;
};

export function useLogParentLinks(
  select: (sha: string) => Promise<void>,
  reveal: (sha: string, ownsFocus: () => boolean) => Promise<void>,
) {
  const log = useLogStore();
  const { t } = useI18n();
  const pending = shallowRef<PendingParent | null>(null);
  function cancelPending() {
    const previous = pending.value;
    pending.value = null;
    previous?.cancel();
    previous?.releaseFocus();
  }
  const capture = useRepositoryAction(cancelPending);
  onScopeDispose(cancelPending);
  watch(
    () => pending.value?.valid() ?? true,
    (valid) => {
      if (!valid) cancelPending();
    },
    { flush: "sync" },
  );
  // Re-selecting the same row and Select All also supersede store navigation,
  // even when the focused SHA and its cached details remain unchanged.
  watch(
    () => log.selectedShas,
    () => {
      if (pending.value && log.selectedSha !== pending.value.sha) cancelPending();
    },
    { flush: "sync" },
  );
  watch(
    () => log.loading,
    (loading) => {
      if (loading) cancelPending();
    },
    { flush: "sync" },
  );

  const parents = computed(() => {
    const details = log.details;
    const source = capture();
    const filters = JSON.stringify(log.filters);
    if (!details || details.sha !== log.selectedSha || !source.current()) return [];
    return details.parents.map((sha, index) => ({
      sha,
      run: async () => {
        // A retained callback must still describe the displayed commit and parent.
        if (
          !source.current() ||
          log.details !== details ||
          log.selectedSha !== details.sha ||
          details.parents[index] !== sha ||
          JSON.stringify(log.filters) !== filters ||
          pending.value?.sha === sha
        )
          return;
        cancelPending();
        const origin = document.activeElement;
        let focusOwned = true;
        const onFocus = (event: Event) => {
          if (event.target !== origin) focusOwned = false;
        };
        const onPointer = (event: Event) => {
          if (!(event.target instanceof Node && origin?.contains(event.target))) focusOwned = false;
        };
        document.addEventListener("focusin", onFocus);
        document.addEventListener("pointerdown", onPointer, true);
        const request: PendingParent = {
          sha,
          // Successful navigation replaces the source details before it returns.
          valid: () =>
            source.current() &&
            JSON.stringify(log.filters) === filters &&
            (log.selectedSha === sha ||
              (log.selectedSha === details.sha &&
                log.details === details &&
                details.parents[index] === sha)),
          cancel: () => {},
          releaseFocus: () => {
            document.removeEventListener("focusin", onFocus);
            document.removeEventListener("pointerdown", onPointer, true);
          },
        };
        pending.value = request;
        const ownsFocus = () => pending.value === request && focusOwned;
        try {
          if (log.commits.some((commit) => commit.sha === sha)) {
            void select(sha);
          } else {
            // Preserve the user's Go to draft; the store shares repeated work,
            // keeps filters, and reads only a bounded window around the target.
            const wait = cancellableWait(log.goToHashOrRef(sha));
            request.cancel = wait.cancel;
            const result = await wait.result;
            if (result.cancelled || result.value !== sha) return;
          }
          if (pending.value === request && request.valid()) await reveal(sha, ownsFocus);
        } catch (error) {
          if (pending.value === request && request.valid())
            toast({ title: t("log.failed"), description: formatErrorMessage(error) });
        } finally {
          if (pending.value === request) cancelPending();
        }
      },
    }));
  });
  return { parents, pendingParent: computed(() => pending.value?.sha) };
}
