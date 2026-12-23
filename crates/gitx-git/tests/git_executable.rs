use gitx_core::ErrorCode;
use gitx_git::{detect_git, test_git_executable};

#[test]
fn invalid_explicit_path_is_not_silently_replaced_with_installed_git() {
    let available = detect_git(None).expect("Git is required for this suite");
    assert!(available.supported);
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("missing-git.exe");
    let error = test_git_executable(missing.to_str().unwrap()).unwrap_err();
    assert_eq!(error.code, ErrorCode::GitNotFound);
    assert!(error.message.contains("missing-git.exe"));
}

#[test]
fn tests_exact_executable_and_empty_path_requests_discovery() {
    let available = test_git_executable("  ").unwrap();
    let explicit = test_git_executable(&format!("  {}  ", available.path)).unwrap();
    assert_eq!(explicit.path, available.path);
    assert_eq!(explicit.version, available.version);
}

#[cfg(windows)]
#[tokio::test]
async fn discovered_git_runs_shell_hooks_and_respects_explicit_launcher() {
    use gitx_git::{GitInvocation, GitRunner};
    use std::path::Path;
    use tokio_util::sync::CancellationToken;
    let found = detect_git(None).unwrap();
    let binary = Path::new(&found.path);
    if let Some(root) = binary.ancestors().nth(3) {
        let launcher = root.join("cmd/git.exe");
        if launcher.is_file() && binary.ends_with("bin/git.exe") {
            let selected = detect_git(launcher.to_str()).unwrap();
            assert_eq!(Path::new(&selected.path), launcher);
            assert_eq!(found.version, selected.version);
        }
    }
    let runner = GitRunner::new(found.path);
    let repo = gitx_testkit::FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let cancel = CancellationToken::new();
    let hook = cwd.join(".git/hooks/pre-commit");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(
        hook,
        "#!/bin/sh\nset -eu\nsh -c 'git rev-parse HEAD' > .git/hook-result\n",
    )
    .unwrap();
    runner
        .run(
            GitInvocation::new(cwd, ["config", "core.hooksPath", ".git/hooks"]),
            &cancel,
        )
        .await
        .unwrap();
    std::fs::write(cwd.join("README.md"), "hook\n").unwrap();
    let result = runner
        .commit_create_ex(
            cwd,
            "with hook",
            false,
            false,
            Some(&["README.md".into()]),
            None,
            &cancel,
        )
        .await
        .unwrap();
    assert!(result.warning.is_none());
    let parent = runner
        .run(GitInvocation::new(cwd, ["rev-parse", "HEAD^"]), &cancel)
        .await
        .unwrap();
    assert_eq!(
        std::fs::read(cwd.join(".git/hook-result")).unwrap(),
        parent.stdout
    );
}
