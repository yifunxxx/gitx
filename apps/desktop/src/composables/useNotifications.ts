import { ref } from "vue";
import type { ToastItem } from "./useToast";

export type Notice = Pick<ToastItem, "id" | "title" | "description" | "tone"> & {
  createdAt: number;
  read: boolean;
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

export function recordNotification({ id, title, description, tone }: ToastItem) {
  // Store plain data; Undo and Retry are only available on the live toast.
  const notice: Notice = { id, title, description, tone, createdAt: Date.now(), read: false };
  notices.value = [notice, ...notices.value].slice(0, historyLimit);
}
