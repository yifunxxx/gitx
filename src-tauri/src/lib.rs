#![allow(clippy::result_large_err)]

#[cfg(debug_assertions)]
mod bindings_export;
mod commands;
mod state;
mod terminal;

use commands::app::{
    app_check_for_updates, app_download_update, app_info, app_install_update, app_open_new_window,
    app_startup_open_path, git_detect, git_test_executable, is_explicit_new_window_launch,
    log_frontend, macos_os_version, parse_startup_open_path, resolve_startup_open_target,
    settings_get, settings_reload, settings_set, StartupOpenPath,
};
use commands::changelist::{
    changelist_create, changelist_delete, changelist_list, changelist_move, changelist_move_hunks,
    changelist_rename, changelist_set_active,
};
use commands::clone_cmd::{clone_check_url, clone_run, repo_state_get, unshallow_run};
use commands::commit::{
    commit_amend_targets, commit_create, commit_head_message, commit_keep_prepared_amend,
};
use commands::compare::{diff_combined, diff_file_at, diff_refs};
use commands::conflicts::{
    conflict_accept_side, conflict_mark_resolved, conflict_merge3, conflict_resolve_simple,
    conflict_save_result, conflict_versions, conflicts_list,
};
use commands::content_search::{
    fs_content_search_page, fs_replace_content, fs_start_content_search, fs_stop_content_search,
};
use commands::credential::{credential_session_clear, credential_session_set};
use commands::diff::{diff_file, staging_block, staging_diff};
use commands::filesystem::{fs_read_dir, fs_read_file, fs_write_file};
use commands::filesystem_ops::fs_mutate;
use commands::filesystem_search::{fs_cancel_search, fs_search_files};
use commands::history::{
    blame_file, blob_read, checkout_path_from_rev, file_history, line_history, list_refs,
    log_changed_files, log_commit_details, log_index_rebuild, log_index_status, log_locate,
    log_query, log_users, revision_resolve, rollback_new_file, tree_list,
};
use commands::ignore::{exclude_open, ignore_add, ignore_suggest_patterns, rm_cached};
use commands::index_ops::{
    add_paths, revert_hunks, revert_lines, stage_hunks, stage_lines, stage_paths, unstage_hunks,
    unstage_lines, unstage_paths,
};
use commands::jobs::{job_cancel, job_list};
use commands::multi_root::{
    multi_root_checkout, multi_root_rollback, parse_wsl_path, repo_discover, ui_sync_broadcast,
};
use commands::patch::{patch_apply, patch_apply_clipboard, patch_create};
use commands::refs::{
    branch_checkout, branch_create, branch_delete, branch_rename, branch_restore, branch_update,
    compare_branches, favorites_toggle, refs_list, tag_create, tag_delete, tag_push,
};
use commands::remotes::{
    remote_add, remote_delete_branch, remote_edit, remote_list, remote_remove,
    remote_remove_preview,
};
use commands::rewrite::{
    cherry_pick_abort, cherry_pick_continue, cherry_pick_run, cherry_pick_skip, drop_changes,
    drop_commits, extract_changes, fixup_into, merge_abort, merge_commit, merge_run, rebase_abort,
    rebase_continue, rebase_interactive_plan, rebase_interactive_start, rebase_run, rebase_skip,
    repo_op_state_get, reset_preview, reset_run, revert_abort, revert_continue, revert_run,
    reword_commit, smart_restore_changes, squash_commits, uncommit, undo_rewrite,
};
use commands::shelf::{
    shelf_create, shelf_delete, shelf_export, shelf_import, shelf_list, shelf_list_deleted,
    shelf_preview, shelf_rename, shelf_restore, shelf_unshelve,
};
use commands::stash::{
    stash_apply, stash_apply_file, stash_branch, stash_clear, stash_create, stash_drop, stash_list,
    stash_pop, stash_restore,
};
use commands::status::{file_write_worktree, staged_text_read, staged_text_save, status_get};
use commands::sync::{
    fetch_run, git_lfs, ls_remote_check, manage_submodules, pull_run, push_preview, push_run,
    submodule_update, sync_fork, update_project_run,
};
use commands::terminal::{
    terminal_close, terminal_open, terminal_read, terminal_resize, terminal_write,
};
use commands::watch::{workspace_unwatch, workspace_watch};
use commands::workspace::{
    init_run, session_take_restore, status_probe, vcs_enable, workspace_open,
    workspace_open_directory, workspace_recent,
};
use commands::worktree::{
    worktree_add, worktree_default_path, worktree_list, worktree_lock, worktree_open_ref,
    worktree_prune, worktree_prune_preview, worktree_remove, worktree_unlock,
};
use gitx_meta::load_app_settings;
use state::AppState;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,gitx=debug")),
        )
        .init();

    let specta_builder = tauri_specta::Builder::<tauri::Wry>::new()
        .commands(tauri_specta::collect_commands![
            app_info,
            macos_os_version,
            app_startup_open_path,
            app_open_new_window,
            app_check_for_updates,
            app_download_update,
            app_install_update,
            git_detect,
            git_test_executable,
            settings_get,
            settings_set,
            settings_reload,
            log_frontend,
            job_list,
            job_cancel,
            terminal_open,
            terminal_read,
            terminal_write,
            terminal_resize,
            terminal_close,
            workspace_open,
            workspace_open_directory,
            workspace_watch,
            workspace_unwatch,
            workspace_recent,
            session_take_restore,
            status_probe,
            init_run,
            vcs_enable,
            status_get,
            file_write_worktree,
            staged_text_read,
            staged_text_save,
            fs_read_dir,
            fs_mutate,
            fs_search_files,
            fs_start_content_search,
            fs_stop_content_search,
            fs_content_search_page,
            fs_replace_content,
            fs_cancel_search,
            fs_read_file,
            fs_write_file,
            stage_paths,
            unstage_paths,
            add_paths,
            stage_hunks,
            unstage_hunks,
            diff_file,
            staging_diff,
            staging_block,
            diff_file_at,
            diff_refs,
            diff_combined,
            commit_create,
            commit_head_message,
            commit_amend_targets,
            commit_keep_prepared_amend,
            log_query,
            log_users,
            log_locate,
            log_commit_details,
            log_changed_files,
            // M3
            file_history,
            line_history,
            blame_file,
            revision_resolve,
            tree_list,
            blob_read,
            checkout_path_from_rev,
            rollback_new_file,
            list_refs,
            log_index_status,
            log_index_rebuild,
            // M2
            refs_list,
            favorites_toggle,
            branch_create,
            branch_checkout,
            branch_rename,
            branch_delete,
            branch_restore,
            branch_update,
            compare_branches,
            tag_create,
            tag_delete,
            tag_push,
            remote_list,
            remote_add,
            remote_edit,
            remote_remove_preview,
            remote_remove,
            remote_delete_branch,
            fetch_run,
            pull_run,
            update_project_run,
            push_preview,
            push_run,
            ls_remote_check,
            clone_check_url,
            clone_run,
            unshallow_run,
            repo_state_get,
            // M4
            repo_op_state_get,
            smart_restore_changes,
            merge_run,
            merge_abort,
            merge_commit,
            rebase_run,
            rebase_continue,
            rebase_skip,
            rebase_abort,
            cherry_pick_run,
            cherry_pick_continue,
            cherry_pick_skip,
            cherry_pick_abort,
            conflicts_list,
            conflict_accept_side,
            conflict_versions,
            conflict_merge3,
            conflict_save_result,
            conflict_mark_resolved,
            conflict_resolve_simple,
            // M5
            rebase_interactive_plan,
            rebase_interactive_start,
            reword_commit,
            squash_commits,
            drop_commits,
            fixup_into,
            uncommit,
            revert_run,
            revert_continue,
            revert_abort,
            reset_preview,
            reset_run,
            undo_rewrite,
            extract_changes,
            drop_changes,
            // M6
            stage_lines,
            unstage_lines,
            revert_lines,
            revert_hunks,
            changelist_list,
            changelist_create,
            changelist_rename,
            changelist_delete,
            changelist_set_active,
            changelist_move,
            changelist_move_hunks,
            stash_list,
            stash_create,
            stash_apply,
            stash_apply_file,
            stash_pop,
            stash_drop,
            stash_clear,
            stash_branch,
            stash_restore,
            shelf_list,
            shelf_list_deleted,
            shelf_create,
            shelf_unshelve,
            shelf_delete,
            shelf_restore,
            shelf_rename,
            shelf_import,
            shelf_export,
            shelf_preview,
            ignore_add,
            ignore_suggest_patterns,
            exclude_open,
            rm_cached,
            patch_create,
            patch_apply,
            patch_apply_clipboard,
            // M7
            worktree_list,
            worktree_add,
            worktree_remove,
            worktree_lock,
            worktree_unlock,
            worktree_prune_preview,
            worktree_prune,
            worktree_open_ref,
            worktree_default_path,
            repo_discover,
            multi_root_checkout,
            multi_root_rollback,
            ui_sync_broadcast,
            parse_wsl_path,
            sync_fork,
            manage_submodules,
            git_lfs,
            submodule_update,
            credential_session_set,
            credential_session_clear,
        ])
        // Frontend callers expect rejected promises for AppError and catch them.
        // Keep explicit exports consistent with that invoke contract.
        .error_handling(tauri_specta::ErrorHandlingMode::Throw);

    #[cfg(debug_assertions)]
    match bindings_export::export_when_requested(std::env::var_os("GITX_EXPORT_BINDINGS"), || {
        specta_builder.export_str(
            specta_typescript::Typescript::default()
                .bigint(specta_typescript::BigIntExportBehavior::Number)
                .header(concat!(
                    "// This file was generated by `tauri-specta`. Do not edit.\n",
                    "// Export generator helpers for noUnusedLocals compatibility.\n",
                    "export { TAURI_CHANNEL, __makeEvents__ };\n"
                )),
        )
    }) {
        Ok(true) => return,
        Ok(false) => {}
        Err(error) => {
            eprintln!("Failed to export TypeScript bindings; destination preserved: {error}");
            std::process::exit(1);
        }
    }

    let argv: Vec<String> = std::env::args().collect();
    // Intentional multi-window launches use `--open` and skip single-instance so
    // a second process can own its own watcher. Drag-to-icon bare paths keep SI.
    let enable_single_instance = !is_explicit_new_window_launch(argv.iter().map(String::as_str));

    let mut builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    if enable_single_instance {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(raw) = parse_startup_open_path(argv) {
                if let Some(target) = resolve_startup_open_target(&raw) {
                    let _ = app.emit(
                        "startup-open-path",
                        commands::app::StartupOpenTarget::from(target),
                    );
                }
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(specta_builder.invoke_handler())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                // The event callback owns an AppHandle. Drop it before the app
                // manager shuts down, and reject late watch registrations.
                let state = window.state::<AppState>();
                let session_path = state.session_path.clone();
                let _ = gitx_meta::update_open_session(&session_path, |session| {
                    gitx_meta::forget_open_workspace(session, std::process::id());
                });
                state.watcher.shutdown();
                let terminals = state.terminals.clone();
                tauri::async_runtime::spawn_blocking(move || terminals.shutdown());
            }
        })
        .setup(move |app| {
            specta_builder.mount_events(app);

            let startup_open = parse_startup_open_path(argv);
            app.manage(StartupOpenPath(std::sync::Mutex::new(startup_open)));

            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("gitx"));
            let settings_path = config_dir.join("settings.json");
            let settings = load_app_settings(&settings_path).unwrap_or_default();
            app.manage(AppState::new(settings_path, settings));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running gitx");
}
