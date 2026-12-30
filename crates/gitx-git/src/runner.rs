use gitx_core::{AppError, ErrorCode, RepoId};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use tracing::debug;
#[cfg(not(windows))]
use tracing::warn;

type StderrLineCallback<'a> = &'a mut (dyn FnMut(&[u8]) + Send);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpKind {
    Read,
    Write,
    Network,
    NetworkWrite,
}

#[derive(Debug, Clone)]
pub struct GitInvocation {
    pub repo: Option<RepoId>,
    pub cwd: PathBuf,
    pub args: Vec<OsString>,
    pub kind: OpKind,
    pub stdin: Option<Vec<u8>>,
    /// Retain only this stdout prefix, while draining and counting the full stream.
    pub stdout_limit: Option<usize>,
    pub timeout: Option<Duration>,
    /// Some read-only checks return their diagnostic on stdout.
    pub error_from_stdout: bool,
    pub git_bin: String,
    pub env: Vec<(String, String)>,
}

impl GitInvocation {
    pub fn new(
        cwd: impl Into<PathBuf>,
        args: impl IntoIterator<Item = impl Into<OsString>>,
    ) -> Self {
        Self {
            repo: None,
            cwd: cwd.into(),
            args: args.into_iter().map(Into::into).collect(),
            kind: OpKind::Read,
            stdin: None,
            stdout_limit: None,
            timeout: Some(Duration::from_secs(30)),
            error_from_stdout: false,
            git_bin: "git".into(),
            env: Vec::new(),
        }
    }

    pub fn kind(mut self, kind: OpKind) -> Self {
        self.kind = kind;
        self
    }

    pub fn git_bin(mut self, bin: impl Into<String>) -> Self {
        self.git_bin = bin.into();
        self
    }

    pub fn timeout(mut self, timeout: Option<Duration>) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn stdin(mut self, bytes: impl Into<Vec<u8>>) -> Self {
        self.stdin = Some(bytes.into());
        self
    }

    pub fn error_from_stdout(mut self) -> Self {
        self.error_from_stdout = true;
        self
    }

    pub fn stdout_limit(mut self, limit: usize) -> Self {
        self.stdout_limit = Some(limit);
        self
    }

    pub fn env(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.env.push((key.into(), value.into()));
        self
    }

    pub fn display_command(&self) -> String {
        let mut parts = vec![self.git_bin.clone()];
        for a in &self.args {
            parts.push(a.to_string_lossy().into_owned());
        }
        redact_command(&parts.join(" "))
    }
}

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub stdout: Vec<u8>,
    /// Total stdout bytes read, including bytes beyond `stdout_limit`.
    pub stdout_bytes: u64,
    pub stderr: Vec<u8>,
    pub exit_code: i32,
    pub command: String,
}

pub struct GitRunner {
    pub git_bin: String,
    /// When set, invoke via `wsl.exe -d <distro> -- git …` with a Linux cwd (#9).
    pub wsl_distro: Option<String>,
}

impl Default for GitRunner {
    fn default() -> Self {
        Self {
            git_bin: "git".into(),
            wsl_distro: None,
        }
    }
}

impl GitRunner {
    pub fn new(git_bin: impl Into<String>) -> Self {
        Self {
            git_bin: git_bin.into(),
            wsl_distro: None,
        }
    }

    pub fn with_wsl(mut self, distro: impl Into<String>) -> Self {
        self.wsl_distro = Some(distro.into());
        self
    }

    fn invocation_distro(&self, inv: &GitInvocation) -> Option<String> {
        crate::detect::parse_wsl_unc_path(&inv.cwd.to_string_lossy())
            .map(|info| info.distro)
            .or_else(|| self.wsl_distro.clone())
            .or_else(|| parse_wsl_git_bin(&inv.git_bin).map(|(d, _)| d))
    }

    pub(crate) fn path_for_git_shell(&self, cwd: &Path, path: &Path) -> Result<String, AppError> {
        let invocation = GitInvocation::new(cwd, ["rev-parse"]).git_bin(self.git_bin.clone());
        if let Some(distro) = self.invocation_distro(&invocation) {
            return crate::detect::wsl_translate_path(&distro, &path.to_string_lossy()).ok_or_else(
                || {
                    AppError::new(
                        ErrorCode::FsError,
                        "cannot translate deletion guard path for WSL",
                    )
                },
            );
        }
        let path = path
            .to_str()
            .ok_or_else(|| AppError::new(ErrorCode::FsError, "deletion guard path is not UTF-8"))?;
        #[cfg(windows)]
        return Ok(path.replace('\\', "/"));
        #[cfg(not(windows))]
        Ok(path.to_owned())
    }

    pub async fn run(
        &self,
        inv: GitInvocation,
        cancel: &CancellationToken,
    ) -> Result<GitOutput, AppError> {
        self.run_with_stderr(inv, cancel, None).await
    }

    pub(crate) async fn run_with_stderr(
        &self,
        mut inv: GitInvocation,
        cancel: &CancellationToken,
        on_line: Option<StderrLineCallback<'_>>,
    ) -> Result<GitOutput, AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::new(ErrorCode::Cancelled, "operation cancelled"));
        }
        if inv.git_bin == "git" {
            inv.git_bin = self.git_bin.clone();
        }
        let command = inv.display_command();
        debug!(%command, cwd = %inv.cwd.display(), "git run");

        let wsl_distro = self.invocation_distro(&inv);

        let mut cmd = if let Some(distro) = wsl_distro {
            build_wsl_git_command(&distro, &inv)?
        } else {
            let mut c = Command::new(&inv.git_bin);
            #[cfg(windows)]
            crate::detect::configure_native_git(&mut c, Path::new(&inv.git_bin));
            c.args(&inv.args).current_dir(&inv.cwd);
            c
        };
        cmd.stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C");
        crate::process_win::hide_console_tokio(&mut cmd);

        // Network ops: point git/ssh at gitx-helper askpass so credentials can be
        // supplied without a TTY (GIT_TERMINAL_PROMPT=0). Helper reads GITX_ASKPASS_FILE.
        if matches!(inv.kind, OpKind::Network | OpKind::NetworkWrite) {
            // Read saved credentials, but let the application's dialog handle prompts.
            cmd.env("GCM_INTERACTIVE", "Never");
            let helper = helper_bin();
            cmd.env("GIT_ASKPASS", &helper);
            cmd.env("SSH_ASKPASS", &helper);
            cmd.env("SSH_ASKPASS_REQUIRE", "force");
            // DISPLAY is required on some platforms before SSH_ASKPASS is honored.
            if std::env::var_os("DISPLAY").is_none() {
                cmd.env("DISPLAY", ":0");
            }
        }

        for (k, v) in &inv.env {
            cmd.env(k, v);
        }

        if inv.stdin.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }

        // Standard CLI-first flags from the framework plan.
        // Callers still pass their own args; we inject safe defaults via -c.
        inject_base_config(&mut cmd, inv.kind);

        #[cfg(unix)]
        unsafe {
            cmd.pre_exec(|| {
                // New process group so cancel can kill the whole tree.
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }

        #[cfg(windows)]
        let process_job = crate::process_win::ProcessJob::new()
            .map_err(|e| AppError::new(ErrorCode::Internal, format!("create process job: {e}")))?;
        #[cfg(windows)]
        process_job.prepare(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| {
            AppError::new(ErrorCode::FsError, format!("failed to spawn git: {e}"))
                .with_command(command.clone())
        })?;
        #[cfg(windows)]
        process_job
            .attach_and_resume(&child)
            .map_err(|e| AppError::new(ErrorCode::Internal, format!("attach process job: {e}")))?;

        #[cfg(not(windows))]
        let pid = child.id();
        let timeout = inv.timeout.unwrap_or(Duration::from_secs(30));
        let stdin = child.stdin.take();
        let input = inv.stdin.take();
        let limited_stdout = inv.stdout_limit.map(|limit| {
            // stdout is always piped above; take it out of wait_with_output so
            // only this reader retains bytes when a caller requests a limit.
            (child.stdout.take().expect("piped stdout"), limit)
        });
        // Drain stdout/stderr while writing stdin. A hook or helper may fill its
        // output pipe before consuming a large patch; writing first deadlocks.
        let observed_stderr =
            on_line.map(|observer| (child.stderr.take().expect("piped stderr"), observer));
        let output_future = async move {
            let write_input = async move {
                use tokio::io::AsyncWriteExt;
                if let (Some(mut stdin), Some(bytes)) = (stdin, input) {
                    stdin.write_all(&bytes).await?;
                    stdin.shutdown().await?;
                }
                Ok::<(), std::io::Error>(())
            };
            let read_stdout = async move {
                match limited_stdout {
                    Some((mut stdout, limit)) => read_prefix(&mut stdout, limit).await.map(Some),
                    None => Ok(None),
                }
            };
            let read_stderr = async move {
                match observed_stderr {
                    Some((mut stderr, observer)) => {
                        read_stderr_lines(&mut stderr, observer).await.map(Some)
                    }
                    None => Ok(None),
                }
            };
            let (_, mut output, prefix, stderr) = tokio::try_join!(
                write_input,
                child.wait_with_output(),
                read_stdout,
                read_stderr
            )?;
            if let Some(stderr) = stderr {
                output.stderr = stderr;
            }
            let stdout_bytes = if let Some((bytes, total)) = prefix {
                output.stdout = bytes;
                total
            } else {
                output.stdout.len() as u64
            };
            Ok::<_, std::io::Error>((output, stdout_bytes))
        };
        // Keep the child alive until cancellation has terminated its whole tree.
        // Dropping wait_with_output first only kills the root on Windows.
        tokio::pin!(output_future);

        let (output, stdout_bytes) = tokio::select! {
            _ = cancel.cancelled() => {
                #[cfg(windows)]
                process_job.terminate();
                #[cfg(not(windows))]
                kill_process_tree(pid).await;
                return Err(AppError::new(ErrorCode::Cancelled, "git command cancelled")
                    .with_command(command.clone()));
            }
            result = &mut output_future => {
                match result {
                    Ok(output) => output,
                    Err(e) => {
                        #[cfg(windows)]
                        process_job.terminate();
                        #[cfg(not(windows))]
                        kill_process_tree(pid).await;
                        return Err(AppError::new(ErrorCode::Internal, format!("git I/O failed: {e}"))
                            .with_command(command.clone()));
                    }
                }
            }
            _ = tokio::time::sleep(timeout) => {
                #[cfg(windows)]
                process_job.terminate();
                #[cfg(not(windows))]
                kill_process_tree(pid).await;
                return Err(AppError::new(ErrorCode::Timeout, "git command timed out")
                    .with_command(command.clone()));
            }
        };
        let exit_code = output.status.code().unwrap_or(-1);
        let git_out = GitOutput {
            stdout: output.stdout,
            stdout_bytes,
            stderr: output.stderr,
            exit_code,
            command,
        };

        if exit_code != 0 {
            let stderr = String::from_utf8_lossy(&git_out.stderr).trim().to_string();
            let stdout = if inv.error_from_stdout && stderr.is_empty() {
                String::from_utf8_lossy(&git_out.stdout).trim().to_owned()
            } else {
                String::new()
            };
            return Err(AppError::new(
                ErrorCode::GitCommandFailed,
                if !stderr.is_empty() {
                    stderr.clone()
                } else if !stdout.is_empty() {
                    stdout
                } else {
                    format!("git exited with code {exit_code}")
                },
            )
            .with_command(git_out.command.clone())
            .with_stderr(stderr)
            .with_exit_code(exit_code)
            .with_recover(vec![
                gitx_core::RecoverAction::OpenConsole,
                gitx_core::RecoverAction::ShowDetails,
            ]));
        }

        Ok(git_out)
    }

    /// Convenience: run `git status --porcelain=v2 -z --branch` in a folder.
    pub async fn status_probe(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<GitOutput, AppError> {
        let inv = GitInvocation::new(
            cwd,
            [
                "-c",
                "core.quotepath=false",
                "-c",
                "color.ui=false",
                "--no-optional-locks",
                "status",
                "--porcelain=v2",
                "-z",
                "--branch",
            ],
        )
        .kind(OpKind::Read)
        .git_bin(self.git_bin.clone());
        self.run(inv, cancel).await
    }
}

async fn read_stderr_lines(
    reader: &mut (impl tokio::io::AsyncRead + Unpin),
    observer: StderrLineCallback<'_>,
) -> std::io::Result<Vec<u8>> {
    use std::collections::VecDeque;
    use tokio::io::AsyncReadExt;

    // The clone observer only needs the stage name and percent at the start of a line.
    const LINE_PREFIX: usize = 96;
    const HALF: usize = 32 * 1024;
    const OMITTED: &[u8] = b"\n[... stderr truncated ...]\n";
    let mut head = Vec::new();
    let mut tail = VecDeque::new();
    let mut truncated = false;
    let mut line = Vec::with_capacity(LINE_PREFIX);
    let mut buffer = vec![0; 8192];
    loop {
        let count = reader.read(&mut buffer).await?;
        if count == 0 {
            if !line.is_empty() {
                observer(&line);
            }
            if truncated {
                head.truncate(HALF - OMITTED.len());
                head.extend_from_slice(OMITTED);
            }
            head.extend(tail);
            return Ok(head);
        }
        let chunk = &buffer[..count];
        let keep = chunk.len().min(HALF - head.len());
        head.extend_from_slice(&chunk[..keep]);
        let rest = &chunk[keep..];
        let discard = (tail.len() + rest.len()).saturating_sub(HALF);
        if discard > 0 {
            tail.drain(..discard);
            truncated = true;
        }
        tail.extend(rest.iter().copied());

        for part in chunk.split_inclusive(|byte| matches!(byte, b'\r' | b'\n')) {
            let ended = matches!(part.last(), Some(b'\r' | b'\n'));
            let length = part.len() - usize::from(ended);
            line.extend_from_slice(&part[..length.min(LINE_PREFIX - line.len())]);
            if ended && !line.is_empty() {
                observer(&line);
                line.clear();
            }
        }
    }
}

/// Keep a bounded prefix without hiding trailing read errors or truncating the
/// byte count. Used by preview reads only; full-content readers remain uncapped.
pub(crate) async fn read_prefix(
    reader: &mut (impl tokio::io::AsyncRead + Unpin),
    limit: usize,
) -> std::io::Result<(Vec<u8>, u64)> {
    use tokio::io::AsyncReadExt;
    let mut bytes = Vec::new();
    let mut total = 0u64;
    // Keep the scratch storage out of the async future itself. Embedding a
    // large array also inflates uncapped runner futures in deep write paths.
    let mut buffer = vec![0u8; 16 * 1024];
    loop {
        let count = reader.read(&mut buffer).await?;
        if count == 0 {
            return Ok((bytes, total));
        }
        total += count as u64;
        let keep = count.min(limit - bytes.len());
        let needed = bytes.len() + keep;
        if needed > bytes.capacity() {
            // Grow geometrically for small reads, but never request capacity
            // beyond the prefix limit (Vec's usual doubling may exceed it).
            let capacity = needed.max(bytes.capacity().saturating_mul(2)).min(limit);
            bytes.reserve_exact(capacity - bytes.len());
        }
        bytes.extend_from_slice(&buffer[..keep]);
    }
}

#[cfg(test)]
mod stderr_tests {
    use super::read_stderr_lines;

    #[tokio::test]
    async fn long_clone_output_keeps_bounded_diagnostics_and_parses_later_progress() {
        let mut input = b"early diagnostic\n".to_vec();
        input.resize(2 * 1024 * 1024, b'x');
        input.extend_from_slice(b"\rReceiving objects: 80% (8/10)\r\nfatal: late diagnostic");
        let mut largest = 0;
        let mut progress = false;
        let mut records = 0;
        let stderr = read_stderr_lines(&mut input.as_slice(), &mut |line| {
            records += 1;
            largest = largest.max(line.len());
            progress |= line == b"Receiving objects: 80% (8/10)";
        })
        .await
        .unwrap();
        assert_eq!(records, 4);
        assert!(progress);
        assert!(stderr.len() <= 65_536, "retained {} bytes", stderr.len());
        assert!(largest <= 96, "observed {largest} bytes for one line");
        assert!(stderr.starts_with(b"early diagnostic\n"));
        assert!(stderr.ends_with(b"fatal: late diagnostic"));
    }

    #[tokio::test]
    async fn every_progress_record_is_delivered_after_diagnostic_retention_fills() {
        let record = b"Receiving objects: 73% (73/100)\r";
        let input = record.repeat(100_000);
        let mut records = 0;
        let output = read_stderr_lines(&mut input.as_slice(), &mut |line| {
            assert_eq!(line, &record[..record.len() - 1]);
            records += 1;
        })
        .await
        .unwrap();
        assert_eq!(records, 100_000);
        assert_eq!(output.len(), 65_536);
        assert!(output
            .windows(b"stderr truncated".len())
            .any(|w| w == b"stderr truncated"));
    }

    #[tokio::test]
    async fn short_diagnostics_preserve_exact_bytes_including_crlf() {
        for size in [0, 1, 8191, 32_769, 65_536] {
            let input: Vec<_> = b"line\r\n".iter().copied().cycle().take(size).collect();
            let output = read_stderr_lines(&mut input.as_slice(), &mut |_| {})
                .await
                .unwrap();
            assert_eq!(output, input);
        }
    }
}

#[cfg(test)]
mod prefix_tests {
    use super::read_prefix;
    use std::io;
    use std::pin::Pin;
    use std::task::{Context, Poll};
    use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt, ReadBuf};

    struct FailingReader;
    impl AsyncRead for FailingReader {
        fn poll_read(
            self: Pin<&mut Self>,
            _: &mut Context<'_>,
            _: &mut ReadBuf<'_>,
        ) -> Poll<io::Result<()>> {
            Poll::Ready(Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "trailing read error",
            )))
        }
    }

    #[tokio::test]
    async fn read_error_after_a_full_prefix_is_not_hidden() {
        let mut reader = (&b"more bytes than the limit"[..]).chain(FailingReader);
        let error = read_prefix(&mut reader, 4).await.unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert_eq!(error.to_string(), "trailing read error");
    }

    #[tokio::test]
    async fn counts_late_chunks_until_eof_instead_of_stopping_at_the_limit() {
        let (mut input, mut output) = tokio::io::duplex(3);
        let writer = async move {
            output.write_all(b"abcde").await.unwrap();
            tokio::task::yield_now().await;
            output.write_all(b"fghijk").await.unwrap();
        };
        let (result, ()) = tokio::join!(read_prefix(&mut input, 5), writer);
        let (prefix, size) = result.unwrap();
        assert_eq!(prefix, b"abcde");
        assert_eq!(size, 11);
    }
}

fn inject_base_config(cmd: &mut Command, kind: OpKind) {
    // When Settings → Use credential helper is off, clear helpers so askpass owns auth.
    // Prefer GIT_CONFIG_* env (works regardless of argv position vs subcommand).
    // GITX_USE_CREDENTIAL_HELPER is maintained by credential_session / settings path.
    if matches!(kind, OpKind::Network | OpKind::NetworkWrite) {
        let use_helper = std::env::var("GITX_USE_CREDENTIAL_HELPER")
            .map(|v| v != "0" && !v.eq_ignore_ascii_case("false"))
            .unwrap_or(true);
        let mut config = Vec::<(String, String)>::new();
        if !use_helper {
            config.push(("credential.helper".into(), String::new()));
        }
        if let Some(session) = std::env::var_os("GITX_ASKPASS_FILE")
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<gitx_core::CredentialSession>(&bytes).ok())
        {
            // Explicitly entered account wins over a globally configured username
            // or a stale saved credential, only for this origin.
            config.push((
                format!("credential.{}.helper", session.origin),
                String::new(),
            ));
            config.push((
                format!("credential.{}.username", session.origin),
                session.username,
            ));
        }
        if !config.is_empty() {
            let inherited = std::env::var("GIT_CONFIG_COUNT")
                .ok()
                .and_then(|n| n.parse::<usize>().ok())
                .unwrap_or(0);
            cmd.env("GIT_CONFIG_COUNT", (inherited + config.len()).to_string());
            for (offset, (key, value)) in config.into_iter().enumerate() {
                cmd.env(format!("GIT_CONFIG_KEY_{}", inherited + offset), key);
                cmd.env(format!("GIT_CONFIG_VALUE_{}", inherited + offset), value);
            }
        }
    }
}

/// Resolve `gitx-helper` beside the running binary (Tauri sidecar / cargo target).
pub fn helper_bin() -> String {
    if let Ok(p) = std::env::var("GITX_HELPER_PATH") {
        return p;
    }
    if let Ok(exe) = std::env::current_exe() {
        // cargo test binaries live in `target/<profile>/deps/`; the helper is
        // built next to the profile dir (`target/<profile>/gitx-helper`).
        let mut dirs = Vec::new();
        if let Some(dir) = exe.parent() {
            dirs.push(dir.to_path_buf());
            if dir.file_name().and_then(|s| s.to_str()) == Some("deps") {
                if let Some(profile) = dir.parent() {
                    dirs.push(profile.to_path_buf());
                }
            }
        }
        for dir in dirs {
            let candidate = dir.join("gitx-helper");
            if candidate.exists() {
                return candidate.to_string_lossy().into_owned();
            }
            #[cfg(windows)]
            {
                let candidate = dir.join("gitx-helper.exe");
                if candidate.exists() {
                    return candidate.to_string_lossy().into_owned();
                }
                // Tauri externalBin renames sidecars with the target triple.
                if let Ok(rd) = std::fs::read_dir(&dir) {
                    for ent in rd.flatten() {
                        let name = ent.file_name();
                        let s = name.to_string_lossy();
                        if s.starts_with("gitx-helper") && s.ends_with(".exe") {
                            return ent.path().to_string_lossy().into_owned();
                        }
                    }
                }
            }
            #[cfg(unix)]
            {
                if let Ok(rd) = std::fs::read_dir(&dir) {
                    for ent in rd.flatten() {
                        let name = ent.file_name();
                        let s = name.to_string_lossy();
                        if s.starts_with("gitx-helper") {
                            return ent.path().to_string_lossy().into_owned();
                        }
                    }
                }
            }
        }
    }
    "gitx-helper".into()
}

/// Parse `wsl.exe -d Distro git` style bins into (distro, "git").
fn parse_wsl_git_bin(bin: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = bin.split_whitespace().collect();
    if parts.len() >= 4 && parts[0].eq_ignore_ascii_case("wsl.exe") && parts[1] == "-d" {
        Some((parts[2].to_string(), parts[3..].join(" ")))
    } else {
        None
    }
}

fn build_wsl_git_command(distro: &str, inv: &GitInvocation) -> Result<Command, AppError> {
    let linux_cwd = crate::detect::parse_wsl_unc_path(&inv.cwd.to_string_lossy())
        .map(|i| i.linux_path)
        .or_else(|| crate::detect::wsl_translate_path(distro, &inv.cwd.to_string_lossy()))
        .unwrap_or_else(|| inv.cwd.to_string_lossy().replace('\\', "/"));
    let mut prefixed = vec![OsString::from("-C"), OsString::from(linux_cwd)];
    prefixed.extend(inv.args.iter().cloned());
    let mut c = Command::new("wsl.exe");
    c.arg("-d").arg(distro).arg("--");
    // The environment of wsl.exe is not automatically forwarded to Git.
    // Pass private index paths as a single argument, without a shell.
    if let Some((_, index)) = inv
        .env
        .iter()
        .rev()
        .find(|(key, _)| key == "GIT_INDEX_FILE")
    {
        let linux = if index.starts_with('/') {
            index.clone()
        } else {
            crate::detect::parse_wsl_unc_path(index)
                .filter(|info| info.distro.eq_ignore_ascii_case(distro))
                .map(|info| info.linux_path)
                .or_else(|| crate::detect::wsl_translate_path(distro, index))
                .ok_or_else(|| {
                    AppError::new(
                        ErrorCode::FsError,
                        "cannot translate private Git index for WSL",
                    )
                })?
        };
        c.arg("env").arg(format!("GIT_INDEX_FILE={linux}"));
    }
    c.arg("git").args(&prefixed);
    Ok(c)
}

fn redact_command(cmd: &str) -> String {
    // Strip credentials from URLs: https://user:pass@host → https://***@host
    let re = regex::Regex::new(r"(https?://)([^/@\s]+)@").ok();
    match re {
        Some(re) => re.replace_all(cmd, "${1}***@").into_owned(),
        None => cmd.to_string(),
    }
}

#[cfg(not(windows))]
async fn kill_process_tree(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    #[cfg(unix)]
    {
        // Negative PID = process group (created via setsid).
        let pgid = pid as i32;
        unsafe {
            libc::kill(-pgid, libc::SIGINT);
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        unsafe {
            libc::kill(-pgid, libc::SIGKILL);
        }
    }
    let _ = pid;
    warn!(pid, "cancelled git process tree");
}

#[cfg(test)]
mod routing_tests {
    use super::*;

    #[test]
    fn wsl_routing_is_local_to_each_invocation() {
        let runner = GitRunner::new("custom-git.exe");
        for (path, expected) in [
            (r"\\wsl$\Ubuntu\home\project", Some("Ubuntu")),
            (r"C:\repos\local", None),
            (r"\\wsl.localhost\Debian\tmp\repo", Some("Debian")),
            (r"C:\repos\other", None),
        ] {
            let inv = GitInvocation::new(path, ["status"]);
            assert_eq!(runner.invocation_distro(&inv).as_deref(), expected);
        }
        assert_eq!(runner.git_bin, "custom-git.exe");
        assert!(runner.wsl_distro.is_none());
    }
}
