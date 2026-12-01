import type { Component } from "vue";

export type ActionSource =
  | "menu"
  | "context"
  | "shortcut"
  | "popup"
  | "toolbar"
  | "palette";

export type ActionSelection = {
  files?: string[];
  commits?: string[];
  refs?: string[];
};

export type ActionContext = {
  repoIds: string[];
  selection: ActionSelection;
  source: ActionSource;
  place: string;
  folderPath?: string | null;
};

export type EnabledResult = boolean | { enabled: false; reason: string };

export type ActionDef = {
  id: string;
  /** English fallback title (Find Action / logs). Prefer `titleKey` for UI. */
  title: string;
  /** vue-i18n key; when set, menus/popups use localized label. */
  titleKey?: string;
  description?: string;
  icon?: Component;
  defaultShortcuts?: { mac?: string[]; win?: string[]; linux?: string[] };
  scope?: "global" | "changes" | "log" | "branches" | "diff" | "merge" | "editor";
  /** Restrict a shortcut to a file editor's text, excluding search inputs. */
  shortcutContext?: "file-editor";
  when?: (ctx: ActionContext) => boolean;
  enabled?: (ctx: ActionContext) => EnabledResult;
  destructive?: boolean;
  run: (ctx: ActionContext) => Promise<void>;
};

export type ActionGroup = {
  id: string;
  title?: string;
  children: Array<string | "-">;
  popup?: boolean;
};
