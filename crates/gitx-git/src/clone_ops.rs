//! Clone / unshallow / URL check (M2).

use crate::runner::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, CloneResult, ErrorCode};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

impl GitRunner {
    pub async fn clone_check_url(
        &self,
        url: &str,
        cancel: &CancellationToken,
    ) -> Result<bool, AppError> {
        let cwd = std::env::temp_dir();
        let inv = GitInvocation::new(&cwd, ["ls-remote", "--heads", "--", url])
            .kind(OpKind::Network)
            .stdout_limit(0)
            .timeout(Some(Duration::from_secs(10)))
            .git_bin(self.git_bin.clone());
        match self
            .run(inv, cancel)
            .await
            .map_err(crate::sync_ops::map_network_err)
        {
            // An empty repository may have no heads. Only the exit status matters.
            Ok(_) => Ok(true),
            // Don't forward URLs or raw diagnostics from a background check.
            Err(e) if e.code == ErrorCode::AuthRequired => Err(AppError::new(
                ErrorCode::AuthRequired,
                "authentication required to verify repository",
            )),
            Err(_) => Ok(false),
        }
    }

    pub async fn clone_run(
        &self,
        url: &str,
        dir: &Path,
        depth: Option<u32>,
        branch: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<CloneResult, AppError> {
        self.clone_run_with_progress(url, dir, depth, branch, cancel, |_, _| {})
            .await
    }

    pub async fn clone_run_with_progress(
        &self,
        url: &str,
        dir: &Path,
        depth: Option<u32>,
        branch: Option<&str>,
        cancel: &CancellationToken,
        progress: impl FnMut(&'static str, u8) + Send,
    ) -> Result<CloneResult, AppError> {
        self.clone_with_options(url, dir, depth, branch, false, cancel, progress)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn clone_with_options(
        &self,
        url: &str,
        dir: &Path,
        depth: Option<u32>,
        branch: Option<&str>,
        recursive: bool,
        cancel: &CancellationToken,
        mut progress: impl FnMut(&'static str, u8) + Send,
    ) -> Result<CloneResult, AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "clone cancelled"));
        }
        if depth.is_some_and(|d| d == 0 || d > i32::MAX as u32) {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "clone depth must be between 1 and 2147483647",
            ));
        }
        if dir.exists() {
            let is_empty = std::fs::read_dir(dir)
                .map(|mut d| d.next().is_none())
                .unwrap_or(false);
            if !is_empty {
                return Err(AppError::new(
                    ErrorCode::FsError,
                    format!("target directory is not empty: {}", dir.display()),
                ));
            }
        } else if let Some(parent) = dir.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                AppError::new(
                    ErrorCode::FsError,
                    format!("failed to create parent directory: {e}"),
                )
            })?;
        }

        let mut args = vec!["clone".to_string(), "--progress".into()];
        if recursive {
            args.push("--recurse-submodules".into());
        }
        if let Some(d) = depth {
            // Local (file) clones skip shallow unless --no-local is set.
            args.push("--no-local".into());
            args.push("--depth".into());
            args.push(d.to_string());
        }
        if let Some(b) = branch {
            args.push("--branch".into());
            args.push(b.to_string());
        }
        args.push("--".into());
        args.push(url.to_string());
        args.push(dir.display().to_string());

        let cwd = dir
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        let inv = GitInvocation::new(&cwd, args)
            .kind(OpKind::NetworkWrite)
            .timeout(Some(Duration::from_secs(3600)))
            .git_bin(self.git_bin.clone());

        // Another writer can create content in the target while Git is running.
        // Leave rollback to Git; never recursively delete the destination here.
        let mut last: Option<(&str, u8, std::time::Instant)> = None;
        let mut observe = |line: &[u8]| {
            if let Some(update) = clone_progress(line) {
                let (phase, percent) = update;
                if last.is_some_and(|(prev_phase, prev_percent, emitted)| {
                    prev_phase == phase
                        && (prev_percent == percent
                            || (percent < 100 && emitted.elapsed() < Duration::from_millis(100)))
                }) {
                    return;
                }
                last = Some((phase, percent, std::time::Instant::now()));
                progress(phase, percent);
            }
        };
        self.run_with_stderr(inv, cancel, Some(&mut observe))
            .await?;
        Ok(CloneResult {
            path: dir.display().to_string(),
            shallow: depth.is_some(),
        })
    }

    pub async fn unshallow_run(
        &self,
        cwd: &Path,
        remote: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<(), AppError> {
        let mut args = vec![
            "fetch".to_string(),
            "--progress".into(),
            "--unshallow".into(),
        ];
        if let Some(r) = remote {
            args.push(r.to_string());
        }
        let inv = GitInvocation::new(cwd, args)
            .kind(OpKind::Network)
            .timeout(Some(Duration::from_secs(3600)))
            .git_bin(self.git_bin.clone());
        self.run(inv, cancel).await?;
        Ok(())
    }

    pub async fn is_shallow(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<bool, AppError> {
        let inv = GitInvocation::new(cwd, ["rev-parse", "--is-shallow-repository"])
            .kind(OpKind::Read)
            .git_bin(self.git_bin.clone());
        let out = self.run(inv, cancel).await?;
        Ok(String::from_utf8_lossy(&out.stdout).trim() == "true")
    }
}

/// Only forward recognized Git progress counters. Other stderr may contain URLs or diagnostics.
fn clone_progress(line: &[u8]) -> Option<(&'static str, u8)> {
    let line = std::str::from_utf8(&line[..line.len().min(96)])
        .ok()?
        .trim_start();
    let line = line.strip_prefix("remote: ").unwrap_or(line);
    let (label, value) = line.split_once(':')?;
    let phase = match label {
        "Counting objects" => "counting",
        "Compressing objects" => "compressing",
        "Receiving objects" => "receiving",
        "Resolving deltas" => "resolving",
        "Updating files" => "checkout",
        "Filtering content" => "filtering",
        _ => return None,
    };
    let (number, _) = value.trim_start().split_once('%')?;
    let percent = number.parse::<u8>().ok()?;
    (percent <= 100).then_some((phase, percent))
}
