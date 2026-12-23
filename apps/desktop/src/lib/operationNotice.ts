import { dismissToast, toast } from "@/composables/useToast";

/** Immediate in-progress notice. Result toasts still report success or failure. */
export function beginOperationNotice(title: string) {
  const id = toast({ title, persistent: true, history: false });
  return () => dismissToast(id);
}
