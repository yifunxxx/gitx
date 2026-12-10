import { onScopeDispose, watch } from "vue";
import { useBranchesStore } from "@/stores/branchesStore";

/** Read the snapshot published for this dialog, including a superseding background refresh. */
export function useDialogBranchRefresh(current: () => boolean) {
  const branches = useBranchesStore();
  let finish: ((ready: boolean) => void) | undefined;

  watch(() => branches.loading, (pending) => {
    if (!pending && finish) finish(current() && branches.hasFreshRefs());
  }, { flush: "sync" });
  watch(current, (valid) => {
    if (!valid) finish?.(false);
  }, { flush: "sync" });
  onScopeDispose(() => finish?.(false));

  return function refresh(): Promise<boolean> {
    finish?.(false);
    return new Promise((resolve, reject) => {
      const done = (ready: boolean) => {
        if (finish !== done) return;
        finish = undefined;
        resolve(ready);
      };
      finish = done;
      branches.refresh().then((ready) => {
        if (!branches.loading) done(ready);
      }).catch((reason) => {
        if (finish === done) {
          finish = undefined;
          reject(reason);
        }
      });
    });
  };
}
