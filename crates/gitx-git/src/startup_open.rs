use crate::detect_git;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Workspace directory to open, with an optional file to reveal after open.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartupOpenTarget {
    pub path: String,
    pub focus_file: Option<String>,
}

/// True when this process was spawned as an intentional extra window (`--open`).
pub fn is_explicit_new_window_launch<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|arg| arg.as_ref() == "--open")
}

/// Absolute path forms Windows may pass when dragging onto a shortcut/exe.
/// Also accepts Unix absolute paths so the same parser works in CI.
pub fn looks_like_absolute_path(value: &str) -> bool {
    if value.is_empty() || value.starts_with('-') {
        return false;
    }
    let path = Path::new(value);
    if path.is_absolute() {
        return true;
    }
    let bytes = value.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
    {
        return true;
    }
    value.starts_with(r"\\") || value.starts_with("//")
}

/// Parse `gitx --open <path>` first; otherwise the first bare absolute path
/// (Windows drag onto the desktop icon/shortcut). Ignore other argv noise.
pub fn parse_startup_open_path<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut args = args.into_iter();
    let mut bare: Option<String> = None;
    // Skip argv0 (executable).
    let _ = args.next();
    while let Some(arg) = args.next() {
        let value = arg.as_ref();
        if value == "--open" {
            let path = args.next()?.as_ref().to_string();
            return (!path.is_empty()).then_some(path);
        }
        if value.starts_with('-') {
            continue;
        }
        if bare.is_none() && looks_like_absolute_path(value) {
            bare = Some(value.to_string());
        }
    }
    bare.filter(|path| !path.is_empty())
}

fn path_display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn relative_under(root: &Path, file: &Path) -> Option<String> {
    let relative = file.strip_prefix(root).ok()?;
    if relative.as_os_str().is_empty() {
        return None;
    }
    Some(relative.to_string_lossy().replace('\\', "/"))
}

fn git_show_toplevel(cwd: &Path) -> Option<PathBuf> {
    let git = detect_git(None).ok()?.path;
    let output = std::process::Command::new(git)
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(cwd)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .strip_suffix("\r\n")
        .or_else(|| text.strip_suffix('\n'))
        .or_else(|| text.strip_suffix('\r'))
        .unwrap_or(&text);
    if line.is_empty() {
        return None;
    }
    Some(PathBuf::from(line))
}

/// Map a raw startup path to a workspace directory and optional focus file.
/// Directories open as-is; files open their Git toplevel (or parent) and focus.
pub fn resolve_startup_open_target(raw: &str) -> Option<StartupOpenTarget> {
    if raw.is_empty() || !looks_like_absolute_path(raw) {
        return None;
    }
    let path = PathBuf::from(raw);
    if path.is_dir() {
        return Some(StartupOpenTarget {
            path: path_display(&path),
            focus_file: None,
        });
    }
    if !path.is_file() {
        return None;
    }
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty())?;
    if let Some(toplevel) = git_show_toplevel(parent) {
        let root = toplevel.canonicalize().unwrap_or(toplevel.clone());
        let file = path.canonicalize().unwrap_or_else(|_| path.clone());
        if let Some(focus) = relative_under(&root, &file) {
            return Some(StartupOpenTarget {
                path: path_display(&toplevel),
                focus_file: Some(focus),
            });
        }
    }
    let focus = relative_under(parent, &path).or_else(|| {
        path.file_name()
            .map(|name| name.to_string_lossy().into_owned())
    })?;
    Some(StartupOpenTarget {
        path: path_display(parent),
        focus_file: Some(focus),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_open_path_reads_double_dash_open() {
        assert_eq!(
            parse_startup_open_path(["gitx", "--open", r"D:\work\demo"]),
            Some(r"D:\work\demo".into())
        );
        assert_eq!(parse_startup_open_path(["gitx", "--open", ""]), None);
        assert_eq!(parse_startup_open_path(["gitx", "--help"]), None);
        assert_eq!(
            parse_startup_open_path(["gitx", "--flag", "x", "--open", "/tmp/repo"]),
            Some("/tmp/repo".into())
        );
        assert!(is_explicit_new_window_launch([
            "gitx",
            "--open",
            "/tmp/repo"
        ]));
        assert!(!is_explicit_new_window_launch(["gitx", r"D:\work\demo"]));
    }

    #[test]
    fn startup_open_path_reads_bare_absolute_drag_argv() {
        assert_eq!(
            parse_startup_open_path(["gitx", r"D:\work\demo"]),
            Some(r"D:\work\demo".into())
        );
        assert_eq!(
            parse_startup_open_path(["gitx", r"D:\work\file.txt"]),
            Some(r"D:\work\file.txt".into())
        );
        assert_eq!(
            parse_startup_open_path(["gitx", "--verbose", r"C:\repo", r"C:\other"]),
            Some(r"C:\repo".into())
        );
        assert_eq!(
            parse_startup_open_path(["gitx", "--open", r"D:\via-open", r"D:\bare"]),
            Some(r"D:\via-open".into())
        );
        assert_eq!(parse_startup_open_path(["gitx", "relative/path"]), None);
    }

    #[test]
    fn startup_open_path_preserves_directory_whitespace() {
        for path in ["D:\\work\\demo\u{3000}", "/tmp/demo ", "/tmp/demo\n"] {
            assert_eq!(
                parse_startup_open_path(["gitx", "--open", path]),
                Some(path.into())
            );
        }
    }

    #[test]
    fn resolve_startup_open_target_opens_directory_and_focuses_repo_file() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("repo");
        std::fs::create_dir_all(repo.join("src")).unwrap();
        assert!(std::process::Command::new("git")
            .args(["init"])
            .current_dir(&repo)
            .status()
            .unwrap()
            .success());
        let file = repo.join("src").join("main.rs");
        std::fs::write(&file, b"fn main() {}\n").unwrap();

        assert_eq!(
            resolve_startup_open_target(&path_display(&repo)),
            Some(StartupOpenTarget {
                path: path_display(&repo),
                focus_file: None,
            })
        );

        let target = resolve_startup_open_target(&path_display(&file)).expect("file target");
        let opened = PathBuf::from(&target.path)
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(&target.path));
        let expected = repo.canonicalize().unwrap_or(repo.clone());
        assert_eq!(opened, expected);
        assert_eq!(target.focus_file.as_deref(), Some("src/main.rs"));

        let orphan_dir = root.path().join("plain");
        std::fs::create_dir_all(&orphan_dir).unwrap();
        let orphan = orphan_dir.join("notes.txt");
        std::fs::write(&orphan, b"hi\n").unwrap();
        assert_eq!(
            resolve_startup_open_target(&path_display(&orphan)),
            Some(StartupOpenTarget {
                path: path_display(&orphan_dir),
                focus_file: Some("notes.txt".into()),
            })
        );
        assert_eq!(resolve_startup_open_target(r"D:\missing\file.txt"), None);
    }
}
