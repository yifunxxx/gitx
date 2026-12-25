use crate::{GitInvocation, GitRunner, OpKind};
use gitx_core::{AppError, ErrorCode};
use std::{path::Path, time::Duration};
use tokio_util::sync::CancellationToken;

pub enum LfsAction<'a> {
    Version,
    Rules,
    Status,
    Files,
    Install,
    Track(&'a str),
    Untrack(&'a str),
    Fetch(&'a str),
    Pull(&'a str),
    Push(&'a str),
    Checkout,
    Remotes,
}

impl GitRunner {
    pub async fn lfs(
        &self,
        root: &Path,
        action: LfsAction<'_>,
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        use LfsAction::*;
        let invalid = |msg| AppError::new(ErrorCode::InvalidArgument, msg);
        let (args, kind) = match action {
            Version => (vec!["lfs", "version"], OpKind::Read),
            Remotes => (vec!["remote"], OpKind::Read),
            Status => (vec!["lfs", "status"], OpKind::Read),
            Files => (vec!["lfs", "ls-files"], OpKind::Read),
            Rules => (vec!["lfs", "track"], OpKind::Read),
            Install => (vec!["lfs", "install", "--local"], OpKind::Write),
            Checkout => (vec!["lfs", "checkout"], OpKind::Write),
            Track(pattern) | Untrack(pattern) => {
                if pattern.trim().is_empty()
                    || pattern.starts_with(['-', '!', '#', '/'])
                    || pattern.chars().any(char::is_control)
                    || pattern.contains(['\\', ':'])
                    || pattern
                        .split('/')
                        .any(|s| s == ".." || s.eq_ignore_ascii_case(".git"))
                {
                    return Err(invalid("Enter one relative Git LFS pattern, e.g. *.psd"));
                }
                match tokio::fs::symlink_metadata(root.join(".gitattributes")).await {
                    Ok(meta) if !meta.is_file() => {
                        return Err(invalid("Expected a regular .gitattributes file"))
                    }
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                        return Err(AppError::new(ErrorCode::FsError, e.to_string()))
                    }
                    _ => {}
                }
                (
                    vec![
                        "lfs",
                        if matches!(action, Track(_)) {
                            "track"
                        } else {
                            "untrack"
                        },
                        "--",
                        pattern,
                    ],
                    OpKind::Write,
                )
            }
            Fetch(remote) | Pull(remote) | Push(remote) => {
                if remote.is_empty()
                    || remote.starts_with('-')
                    || remote.chars().any(char::is_control)
                {
                    return Err(invalid("Invalid remote name"));
                }
                let list = self
                    .run(GitInvocation::new(root, ["remote"]), cancel)
                    .await?;
                if !String::from_utf8_lossy(&list.stdout)
                    .lines()
                    .any(|s| s == remote)
                {
                    return Err(invalid("Select a configured Git remote"));
                }
                match action {
                    Push(_) => (vec!["lfs", "push", remote, "HEAD"], OpKind::NetworkWrite),
                    Pull(_) => (vec!["lfs", "pull", remote], OpKind::NetworkWrite),
                    _ => (vec!["lfs", "fetch", remote], OpKind::NetworkWrite),
                }
            }
        };
        if matches!(kind, OpKind::Write | OpKind::NetworkWrite) {
            self.ensure_not_busy(root, cancel).await?;
        }
        let inv = GitInvocation::new(root, args)
            .kind(kind)
            .stdout_limit(512 * 1024)
            .timeout(Some(Duration::from_secs(if kind == OpKind::NetworkWrite {
                1800
            } else {
                120
            })));
        let out = self.run(inv, cancel).await?;
        let mut output = String::from_utf8_lossy(&out.stdout).trim_end().to_string();
        if out.stdout_bytes > out.stdout.len() as u64 {
            output.push_str("\n…");
        }
        Ok(output)
    }
}
