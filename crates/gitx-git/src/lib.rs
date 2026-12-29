//! Git CLI runner, repo scheduler, progress/stderr helpers.

#![allow(clippy::result_large_err)]

mod amend_ops;
mod amend_recovery;
mod blame;
mod branch_delete_guard;
mod changelist_blobs;
mod changelist_ops;
mod clone_ops;
mod compare_ops;
mod conflict_ops;
mod detect;
mod head_state;
mod history_rewrite_ops;
mod ignore_ops;
mod jobs;
mod lfs_ops;
mod line_history;
pub use lfs_ops::LfsAction;
mod multi_root_checkout;
mod multi_root_ops;
mod ops;
mod partial_commit;
mod partial_ops;
mod patch_ops;
mod paths;
mod process_win;
mod progress;
mod refs_ops;
mod remote_ops;
mod rewrite_ops;
mod rewrite_undo;
mod rollback_ops;
mod runner;
mod scheduler;
mod shelf_export;
mod shelf_maintenance;
mod shelf_ops;
mod smart_ops;
mod staged_text;
mod startup_open;
mod stash_ops;
mod status;
mod stderr;
mod submodule_ops;
mod sync_ops;
mod update_local_changes;
mod worktree_ops;

pub use detect::{
    detect_git, ensure_windows_git_path, parse_wsl_unc_path, resolve_git_bin_for_path,
    test_git_executable, wsl_translate_path, GitDetectResult, MIN_GIT_VERSION,
};
pub use jobs::{JobEvent, JobManager, JobProgress, JobState};
pub use ops::RawLogCommit;
pub use paths::{parse_repository_probe, resolve_git_path, resolve_worktree_file, RepositoryProbe};
pub use progress::ProgressParser;
pub use runner::{helper_bin, GitInvocation, GitOutput, GitRunner, OpKind};
pub use scheduler::RepoScheduler;
pub use shelf_maintenance::ShelfMaintenanceReport;
pub use startup_open::{
    is_explicit_new_window_launch, looks_like_absolute_path, parse_startup_open_path,
    resolve_startup_open_target, StartupOpenTarget,
};
pub use status::parse_status_porcelain_v2;
pub use stderr::StderrClassifier;
