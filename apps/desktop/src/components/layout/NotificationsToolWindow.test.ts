import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useLayoutStore } from "@/stores/layoutStore";
import { clearNotifications, useNotifications } from "@/composables/useNotifications";
import { dismissToast, toast } from "@/composables/useToast";
import NotificationsToolWindow from "./NotificationsToolWindow.vue";
import ToolWindowStripe from "./ToolWindowStripe.vue";

afterEach(clearNotifications);

it("opens and reads history from the top right stripe without replaying expired actions", async () => {
  const pinia = createPinia();
  const options = { global: { plugins: [pinia, i18n] } };
  const stripe = mount(ToolWindowStripe, { ...options, props: { side: "right" } });
  const layout = useLayoutStore(pinia);
  const id = toast({ title: "Fetch failed", description: "Connection interrupted", tone: "error", action: { label: "Retry", onClick: vi.fn() } });
  dismissToast(id);
  await flushPromises();
  const button = stripe.get('[data-tool="notifications"][data-dock="rightTop"]');
  expect(button.get('[data-notification-count]').text()).toBe('1');
  await button.trigger('click');
  expect(layout.notificationsOpen).toBe(true);
  const panel = mount(NotificationsToolWindow, options);
  await flushPromises();
  expect(panel.text()).toContain('Fetch failed');
  expect(panel.text()).toContain('Connection interrupted');
  expect(panel.text()).not.toContain('Retry');
  expect(button.find('[data-notification-count]').exists()).toBe(false);
  expect(useNotifications().value[0]?.read).toBe(true);
  dismissToast(toast({ title: "Pushed changes" }));
  await flushPromises();
  expect(panel.get('li').text()).toContain('Pushed changes');
  expect(useNotifications().value.every((notice) => notice.read)).toBe(true);
  await panel.get('li button').trigger('click');
  expect(panel.findAll('li')).toHaveLength(1);
  await panel.get('h3 + button').trigger('click');
  expect(panel.findAll('li')).toHaveLength(0);
  await panel.get('header button').trigger('click');
  expect(layout.notificationsOpen).toBe(false);
  layout.moveTool('notifications', 'leftTop');
  await flushPromises();
  expect(stripe.find('[data-tool="notifications"]').exists()).toBe(false);
  panel.unmount();
  stripe.unmount();
});


it("keeps an opted-in recovery action in the timeline after its popup closes", async () => {
  const panel = mount(NotificationsToolWindow, { global: { plugins: [createPinia(), i18n] } });
  const onClick = vi.fn();
  const id = toast({ title: "Amend commit failed", actionInNotifications: true, action: { label: "Keep as Amend Commit", onClick } });
  dismissToast(id);
  await flushPromises();
  await panel.get("[data-notification-action]").trigger("click");
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(panel.find("[data-notification-action]").exists()).toBe(false);
  panel.unmount();
});
