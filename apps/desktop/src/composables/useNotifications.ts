import { ref } from "vue";
import type { ToastItem } from "./useToast";

export type Notice = Pick<ToastItem, "id" | "title" | "description" | "tone"> & {
  createdAt: number;
  read: boolean;
  action?: ToastItem["action"];
};
const notices = ref<Notice[]>([]);
const historyLimit = 50;

export function useNotifications() {
  return notices;
}

export function markNotificationsRead() {
  if (notices.value.some((notice) => !notice.read))
    notices.value = notices.value.map((notice) => notice.read ? notice : { ...notice, read: true });
}

export function removeNotification(id: ToastItem["id"]) {
  notices.value = notices.value.filter((notice) => notice.id !== id);
}

export function clearNotifications() {
  notices.value = [];
}

export function expireNotificationAction(id: string) {
  const notice = notices.value.find((item) => item.id === id);
  if (notice) delete notice.action;
}

export function recordNotification({ id, title, description, tone, action, actionInNotifications }: ToastItem) {
  // Most transient Undo/Retry actions belong only to their popups.
  const notice: Notice = { id, title, description, tone, createdAt: Date.now(), read: false,
    ...(actionInNotifications && action ? { action } : {}),
  };
  notices.value = [notice, ...notices.value].slice(0, historyLimit);
}
