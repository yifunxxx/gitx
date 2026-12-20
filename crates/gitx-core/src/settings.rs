use crate::{ChangesListMode, CleanTreeMethod, CommitTwMode, LogListMode, SubmoduleUpdatePolicy};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;

pub const SETTINGS_SCHEMA_VERSION: u32 = 4;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSettings {
    #[serde(deserialize_with = "read_theme")]
    pub theme: String,
    pub corner_style: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent_color: Option<String>,
}

// Normalize legacy preferences on read. Serde ignores the former palette field.
fn read_theme<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let value = String::deserialize(deserializer)?;
    Ok(match value.as_str() {
        "dark" | "liquid-glass-dark" => "dark",
        "light" | "liquid-glass-light" => "light",
        _ => "system",
    }
    .into())
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            corner_style: "small".into(),
            accent_color: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum UpdateMethod {
    Merge,
    Rebase,
    Reset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub enum FetchTagsPolicy {
    #[default]
    Auto,
    SyncAndPrune,
    Always,
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub enum IncomingCheckPolicy {
    #[default]
    Auto,
    Always,
    Never,
}

/// Editing and inspection options only; none of these block a Git commit.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(default, rename_all = "camelCase")]
pub struct CommitMessageSettings {
    pub blank_line_after_subject: bool,
    pub limit_subject: bool,
    pub subject_limit: u32,
    pub limit_body: bool,
    pub body_limit: u32,
    pub show_right_margin: bool,
    pub wrap_at_margin: bool,
}

impl Default for CommitMessageSettings {
    fn default() -> Self {
        Self {
            blank_line_after_subject: true,
            limit_subject: true,
            subject_limit: 72,
            limit_body: false,
            body_limit: 72,
            show_right_margin: true,
            wrap_at_margin: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitSettings {
    #[serde(default = "default_update_method")]
    pub update_method: UpdateMethod,
    #[serde(default)]
    pub fetch_tags: FetchTagsPolicy,
    /// 0 = disabled. IDEA default is off.
    #[serde(default)]
    pub auto_fetch_minutes: u32,
    #[serde(default)]
    pub check_incoming: IncomingCheckPolicy,
    #[serde(default = "default_true")]
    pub show_update_info: bool,
    #[serde(default = "default_true")]
    pub show_options_before_update: bool,
    #[serde(default = "default_true")]
    pub fetch_on_add_remote: bool,
    /// Glob patterns; force-with-lease / force push refused when matching.
    #[serde(default = "default_protected")]
    pub protected_branches: Vec<String>,
    #[serde(default = "default_true")]
    pub use_credential_helper: bool,
    #[serde(default = "default_true")]
    pub group_branches_by_directory: bool,
    #[serde(default = "default_true")]
    pub show_recent_branches: bool,
    #[serde(default = "default_true")]
    pub show_tags: bool,
    /// Add `(cherry picked from commit …)` when source is on a protected remote branch.
    #[serde(default = "default_true")]
    pub cherry_pick_suffix_protected: bool,
    /// Clean working tree using Stash or Shelve (#114).
    #[serde(default)]
    pub clean_tree_method: CleanTreeMethod,
    /// Combine Stashes & Shelves into one Git TW tab (#113).
    #[serde(default = "default_true")]
    pub combine_stashes_and_shelves: bool,
    /// Allow putting changes within one file into different changelists (#52).
    #[serde(default = "default_true")]
    pub allow_per_hunk_changelists: bool,
    /// Execute branch ops (checkout/new/delete/…) on all workspace roots (#33).
    #[serde(default = "default_true")]
    pub execute_branch_ops_on_all_roots: bool,
    /// Update submodules after Update Project (#81).
    #[serde(default)]
    pub update_submodules: SubmoduleUpdatePolicy,
    /// Remote name treated as fork parent for Sync Fork (#17). Default `upstream`.
    #[serde(default = "default_fork_parent")]
    pub fork_parent_remote: String,
    /// Commit TW presentation (#69).
    #[serde(default)]
    pub commit_tw_mode: CommitTwMode,
    /// Hide Commit TW message area until Ctrl+K (#69).
    #[serde(default)]
    pub commit_controls_hidden: bool,
    /// Close Commit TW after successful commit (#69 Advanced).
    #[serde(default)]
    pub close_commit_tw_after_commit: bool,
    /// Log list: chronological flat or branch-oriented tree.
    #[serde(default)]
    pub log_list_mode: LogListMode,
    /// Commit TW Changes list: directory tree or flat paths.
    #[serde(default)]
    pub changes_list_mode: ChangesListMode,
    #[serde(default)]
    pub commit_message: CommitMessageSettings,
    /// None follows the commit interface; true opens Diff, false opens Source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub double_click_opens_diff: Option<bool>,
    /// Log Changed Files pane: directory tree or flat paths (independent of Changes).
    #[serde(default)]
    pub log_changed_files_list_mode: ChangesListMode,
}

fn default_fork_parent() -> String {
    "upstream".into()
}

fn default_update_method() -> UpdateMethod {
    UpdateMethod::Merge
}

fn default_true() -> bool {
    true
}

fn default_protected() -> Vec<String> {
    vec!["main".into(), "master".into()]
}

impl Default for GitSettings {
    fn default() -> Self {
        Self {
            update_method: UpdateMethod::Merge,
            fetch_tags: FetchTagsPolicy::Auto,
            auto_fetch_minutes: 0,
            check_incoming: IncomingCheckPolicy::Auto,
            show_update_info: true,
            show_options_before_update: true,
            fetch_on_add_remote: true,
            protected_branches: default_protected(),
            use_credential_helper: true,
            group_branches_by_directory: true,
            show_recent_branches: true,
            show_tags: true,
            cherry_pick_suffix_protected: true,
            clean_tree_method: CleanTreeMethod::Stash,
            combine_stashes_and_shelves: true,
            allow_per_hunk_changelists: true,
            execute_branch_ops_on_all_roots: true,
            update_submodules: SubmoduleUpdatePolicy::Auto,
            fork_parent_remote: default_fork_parent(),
            commit_tw_mode: CommitTwMode::Docked,
            commit_controls_hidden: false,
            close_commit_tw_after_commit: false,
            log_list_mode: LogListMode::Flat,
            changes_list_mode: ChangesListMode::Tree,
            commit_message: CommitMessageSettings::default(),
            double_click_opens_diff: None,
            log_changed_files_list_mode: ChangesListMode::Tree,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub schema_version: u32,
    pub appearance: AppearanceSettings,
    #[serde(default = "default_locale")]
    pub locale: String,
    pub git_executable: Option<String>,
    /// Recent workspace roots (newest first), max 20.
    #[serde(default)]
    pub recent_workspaces: Vec<String>,
    /// M6 default: IDEA Changelist mode (`false`). Staging mode when `true`.
    #[serde(default = "default_staging_mode")]
    pub staging_mode: bool,
    /// Show Ignored Files node in Commit TW (#49).
    #[serde(default)]
    pub show_ignored_files: bool,
    /// Independent File tool window visibility preferences.
    #[serde(default)]
    pub show_ignored_in_file_tree: bool,
    #[serde(default)]
    pub show_hidden_in_file_tree: bool,
    #[serde(default)]
    pub compact_file_tree: bool,
    /// Enable SQLite Log indexing (#103). Default on.
    #[serde(default = "default_log_indexing")]
    pub log_indexing: bool,
    #[serde(default)]
    pub git: GitSettings,
    /// Per-action shortcut overrides (platform-agnostic chord strings like `mod+,`).
    #[serde(default)]
    pub keymap_overrides: HashMap<String, Vec<String>>,
}

fn default_staging_mode() -> bool {
    // After M6: Changelist mode is the default (IDEA-aligned).
    false
}

fn default_log_indexing() -> bool {
    true
}

fn default_locale() -> String {
    "en".into()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SETTINGS_SCHEMA_VERSION,
            appearance: AppearanceSettings::default(),
            locale: default_locale(),
            git_executable: None,
            recent_workspaces: Vec::new(),
            staging_mode: false,
            show_ignored_files: false,
            show_ignored_in_file_tree: false,
            show_hidden_in_file_tree: false,
            compact_file_tree: false,
            log_indexing: true,
            git: GitSettings::default(),
            keymap_overrides: HashMap::new(),
        }
    }
}

#[cfg(test)]
mod file_tree_settings_tests {
    use super::*;

    #[test]
    fn commit_message_preferences_default_and_round_trip() {
        let old: GitSettings = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(old.commit_message.subject_limit, 72);
        assert!(old.commit_message.blank_line_after_subject);
        assert!(!old.commit_message.limit_body);

        let git: GitSettings = serde_json::from_value(serde_json::json!({
            "commitMessage": { "bodyLimit": 50, "limitBody": true, "wrapAtMargin": true }
        }))
        .unwrap();
        let current = serde_json::to_value(git).unwrap();
        let message = &current["commitMessage"];
        assert_eq!(message["subjectLimit"], 72);
        assert_eq!(message["bodyLimit"], 50);
        assert_eq!(message["limitBody"], true);
        assert_eq!(message["wrapAtMargin"], true);
        assert_eq!(message["showRightMargin"], true);
    }

    #[test]
    fn commit_activation_preferences_round_trip_and_omit_the_default() {
        for value in [None, Some(false), Some(true)] {
            let git = GitSettings {
                double_click_opens_diff: value,
                ..GitSettings::default()
            };
            let saved = serde_json::to_value(git).unwrap();
            assert_eq!(
                saved
                    .get("doubleClickOpensDiff")
                    .and_then(|value| value.as_bool()),
                value
            );
            let loaded = serde_json::from_value::<GitSettings>(saved).unwrap();
            assert_eq!(loaded.double_click_opens_diff, value);
        }
    }

    #[test]
    fn retired_appearance_values_preserve_brightness_and_other_preferences() {
        for (old, expected) in [
            ("liquid-glass", "system"),
            ("liquid-glass-light", "light"),
            ("liquid-glass-dark", "dark"),
            ("dark", "dark"),
            ("unknown", "system"),
        ] {
            let stored = serde_json::json!({
                "theme": old, "palette": "graphite", "cornerStyle": "large",
                "accentColor": "#889922"
            });
            let appearance: super::AppearanceSettings = serde_json::from_value(stored).unwrap();
            let saved = serde_json::to_value(appearance).unwrap();
            assert_eq!(saved["theme"], expected);
            assert_eq!(saved["cornerStyle"], "large");
            assert_eq!(saved["accentColor"], "#889922");
            assert!(saved.get("palette").is_none());
        }
    }

    #[test]
    fn old_settings_default_file_tree_visibility_independently_from_changes() {
        let mut stored = serde_json::to_value(AppSettings::default()).unwrap();
        let fields = stored.as_object_mut().unwrap();
        fields.remove("showIgnoredInFileTree");
        fields.remove("showHiddenInFileTree");
        fields.remove("compactFileTree");
        fields.insert("showIgnoredFiles".into(), serde_json::json!(true));
        let settings: AppSettings = serde_json::from_value(stored).unwrap();
        assert!(settings.show_ignored_files);
        assert!(!settings.show_ignored_in_file_tree);
        assert!(!settings.show_hidden_in_file_tree);
        assert!(!settings.compact_file_tree);
    }

    #[test]
    fn file_tree_preferences_round_trip_without_changing_commit_visibility() {
        let settings = AppSettings {
            show_ignored_in_file_tree: true,
            show_hidden_in_file_tree: true,
            compact_file_tree: true,
            ..AppSettings::default()
        };
        let loaded: AppSettings =
            serde_json::from_value(serde_json::to_value(settings).unwrap()).unwrap();
        assert!(loaded.show_ignored_in_file_tree);
        assert!(loaded.show_hidden_in_file_tree);
        assert!(loaded.compact_file_tree);
        assert!(!loaded.show_ignored_files);
    }
}
