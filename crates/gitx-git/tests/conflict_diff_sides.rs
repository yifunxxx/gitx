use gitx_diff::{compute_hunks, decode_lossy, DiffComputeOptions};
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use tokio_util::sync::CancellationToken;

fn git(cwd: &Path, args: &[&str], input: Option<&str>) -> String {
    let mut command = Command::new("git");
    command
        .current_dir(cwd)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if input.is_some() {
        command.stdin(Stdio::piped());
    }
    let mut child = command.spawn().unwrap();
    if let Some(text) = input {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(text.as_bytes())
            .unwrap();
    }
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

#[tokio::test]
async fn conflict_head_worktree_diff_supports_missing_head_and_deleted_worktree_sides() {
    let fixture = FixtureBuilder::new().build("clean").unwrap();
    let cwd = fixture.path();
    let ours = "ours\n";
    let theirs = "theirs\n";
    let markers = "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> other\n";
    for path in ["uu.txt", "ud.txt"] {
        std::fs::write(cwd.join(path), ours).unwrap();
    }
    git(cwd, &["add", "uu.txt", "ud.txt"], None);
    git(cwd, &["commit", "-m", "baseline conflict sides"], None);
    let base_id = git(cwd, &["hash-object", "-w", "--stdin"], Some("base\n"));
    let ours_id = git(cwd, &["hash-object", "-w", "--stdin"], Some(ours));
    let theirs_id = git(cwd, &["hash-object", "-w", "--stdin"], Some(theirs));
    let mut index = String::new();
    for (path, stages) in [
        (
            "uu.txt",
            vec![(1, &base_id), (2, &ours_id), (3, &theirs_id)],
        ),
        ("aa.txt", vec![(2, &ours_id), (3, &theirs_id)]),
        ("ud.txt", vec![(1, &base_id), (2, &ours_id)]),
        ("du.txt", vec![(1, &base_id), (3, &theirs_id)]),
    ] {
        index.push_str(&format!("0 {}\t{path}\n", "0".repeat(40)));
        for (stage, oid) in stages {
            index.push_str(&format!("100644 {oid} {stage}\t{path}\n"));
        }
    }
    git(cwd, &["update-index", "--index-info"], Some(&index));
    std::fs::write(cwd.join("uu.txt"), markers).unwrap();
    std::fs::write(cwd.join("aa.txt"), markers).unwrap();
    std::fs::remove_file(cwd.join("ud.txt")).unwrap();
    std::fs::write(cwd.join("du.txt"), theirs).unwrap();
    let status = git(cwd, &["status", "--porcelain"], None);
    for expected in ["UU uu.txt", "AA aa.txt", "UD ud.txt", "DU du.txt"] {
        assert!(status.lines().any(|line| line == expected), "{status}");
    }

    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    for (path, expected_head, expected_worktree) in [
        ("uu.txt", Some(ours), Some(markers)),
        ("aa.txt", None, Some(markers)),
        ("ud.txt", Some(ours), None),
        ("du.txt", None, Some(theirs)),
    ] {
        let head = runner
            .read_diff_blob_at(cwd, "HEAD", path, &cancel)
            .await
            .unwrap();
        let worktree = runner
            .read_diff_blob_at(cwd, "WORKTREE", path, &cancel)
            .await
            .unwrap();
        let left = decode_lossy(head.as_deref());
        let right = decode_lossy(worktree.as_deref());
        assert_eq!(left.as_deref(), expected_head, "HEAD for {path}");
        assert_eq!(right.as_deref(), expected_worktree, "WORKTREE for {path}");
        assert!(
            !compute_hunks(
                left.as_deref(),
                right.as_deref(),
                &DiffComputeOptions::default()
            )
            .is_empty(),
            "diff for {path}"
        );
        // Preserve the reader's distinction between an absent file and a
        // conflicted index: the UI must choose real sides, not hide this error.
        assert!(
            runner
                .read_diff_blob_at(cwd, "INDEX", path, &cancel)
                .await
                .is_err(),
            "INDEX for {path}"
        );
    }
}

const SELECTED: &str = "conflict[1].txt";
const NEIGHBOUR: &str = "conflict1.txt";

fn conflicting_paths(ours_deleted: bool) -> gitx_testkit::FixtureRepo {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let mut index = String::new();
    for name in [SELECTED, NEIGHBOUR] {
        for (stage, version) in [(1, "base"), (2, "ours"), (3, "theirs")] {
            if stage == 2 && ours_deleted && name == SELECTED {
                continue;
            }
            let contents = format!("{version} {name}");
            let oid = git(cwd, &["hash-object", "-w", "--stdin"], Some(&contents));
            index.push_str(&format!("100644 {oid} {stage}\t{name}\n"));
        }
        std::fs::write(cwd.join(name), format!("working {name}")).unwrap();
    }
    git(cwd, &["update-index", "--index-info"], Some(&index));
    repo
}

fn neighbour_stages(cwd: &Path) -> String {
    let stages = git(cwd, &["ls-files", "-u", "--", NEIGHBOUR], None);
    assert_eq!(stages.lines().count(), 3);
    assert_eq!(
        std::fs::read_to_string(cwd.join(NEIGHBOUR)).unwrap(),
        format!("working {NEIGHBOUR}")
    );
    stages
}

#[tokio::test]
async fn accept_side_preserves_similarly_named_conflict() {
    let repo = conflicting_paths(false);
    let cwd = repo.path();
    let before = neighbour_stages(cwd);
    GitRunner::new("git")
        .conflict_accept_side(
            cwd,
            &[SELECTED.into()],
            gitx_core::ConflictSide::Theirs,
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    let expected = format!("theirs {SELECTED}");
    assert_eq!(git(cwd, &["show", &format!(":{SELECTED}")], None), expected);
    assert_eq!(
        std::fs::read_to_string(cwd.join(SELECTED)).unwrap(),
        expected
    );
    assert_eq!(neighbour_stages(cwd), before);
}

#[tokio::test]
async fn accept_deletion_preserves_similarly_named_conflict() {
    let repo = conflicting_paths(true);
    let cwd = repo.path();
    let before = neighbour_stages(cwd);
    GitRunner::new("git")
        .conflict_accept_side(
            cwd,
            &[SELECTED.into()],
            gitx_core::ConflictSide::Ours,
            &CancellationToken::new(),
        )
        .await
        .unwrap();
    assert!(git(
        cwd,
        &["--literal-pathspecs", "ls-files", "--", SELECTED],
        None
    )
    .is_empty());
    assert!(!cwd.join(SELECTED).exists());
    assert_eq!(neighbour_stages(cwd), before);
}

#[tokio::test]
async fn save_result_preserves_similarly_named_conflict() {
    let repo = conflicting_paths(false);
    let cwd = repo.path();
    let before = neighbour_stages(cwd);
    GitRunner::new("git")
        .conflict_save_result(cwd, SELECTED, "merged", &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(git(cwd, &["show", &format!(":{SELECTED}")], None), "merged");
    assert_eq!(neighbour_stages(cwd), before);
}

#[tokio::test]
async fn mark_resolved_preserves_similarly_named_conflict() {
    let repo = conflicting_paths(false);
    let cwd = repo.path();
    let before = neighbour_stages(cwd);
    GitRunner::new("git")
        .conflict_mark_resolved(cwd, &[SELECTED.into()], &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(
        git(cwd, &["show", &format!(":{SELECTED}")], None),
        format!("working {SELECTED}")
    );
    assert_eq!(neighbour_stages(cwd), before);
}

#[tokio::test]
async fn adjacent_import_edits_are_not_silently_resolved() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    git(cwd, &["config", "core.autocrlf", "false"], None);
    let file = cwd.join("Adjacent.vue");
    let base = "import {\n  labels, help,\n  colors, range,\n} from './schema'\n";
    std::fs::write(&file, base).unwrap();
    git(cwd, &["add", "Adjacent.vue"], None);
    git(cwd, &["commit", "-m", "base"], None);
    let original = git(cwd, &["branch", "--show-current"], None);
    git(cwd, &["switch", "-c", "incoming"], None);
    std::fs::write(&file, base.replace("colors,", "colors, alpha,")).unwrap();
    git(cwd, &["commit", "-am", "right"], None);
    git(cwd, &["switch", &original], None);
    std::fs::write(&file, base.replace("labels,", "labels, status,")).unwrap();
    git(cwd, &["commit", "-am", "left"], None);
    let merge = Command::new("git")
        .current_dir(cwd)
        .args(["merge", "incoming"])
        .output()
        .unwrap();
    assert_eq!(merge.status.code(), Some(1));
    let stages = git(cwd, &["ls-files", "-u"], None);
    assert_eq!(stages.lines().count(), 3);
    let markers = std::fs::read_to_string(&file).unwrap();
    assert!(markers.contains("<<<<<<<"));
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let result = runner
        .conflict_merge3(cwd, "Adjacent.vue", &cancel)
        .await
        .unwrap();
    assert_eq!(result.conflict_count, 1, "{result:?}");
    assert_eq!(
        runner.conflict_resolve_simple(cwd, &cancel).await.unwrap(),
        0
    );
    assert_eq!(std::fs::read_to_string(file).unwrap(), markers);
    assert_eq!(git(cwd, &["ls-files", "-u"], None), stages);
}

#[tokio::test]
async fn merge_preview_distinguishes_deleted_missing_and_unreadable_stages() {
    let repo = conflicting_paths(true);
    let cwd = repo.path();
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let versions = runner
        .conflict_versions(cwd, SELECTED, &cancel)
        .await
        .unwrap();
    assert!(versions.ours.is_none());
    assert_eq!(versions.theirs.unwrap(), format!("theirs {SELECTED}"));
    assert!(runner.conflict_merge3(cwd, "gone", &cancel).await.is_err());
    let entry = format!("100644 {} 2\t{SELECTED}\n", "1".repeat(40));
    git(cwd, &["update-index", "--index-info"], Some(&entry));
    assert!(runner
        .conflict_merge3(cwd, SELECTED, &cancel)
        .await
        .is_err());
}

#[tokio::test]
async fn identical_text_stages_do_not_offer_an_empty_merge_editor() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let cwd = repo.path();
    let oid = git(cwd, &["hash-object", "-w", "--stdin"], Some("same"));
    let entries: String = (1..=3)
        .map(|stage| format!("100644 {oid} {stage}\tfile.txt\n"))
        .collect();
    git(cwd, &["update-index", "--index-info"], Some(&entries));
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    assert!(runner
        .conflict_merge3(cwd, "file.txt", &cancel)
        .await
        .is_err());
    assert_eq!(
        runner.conflict_resolve_simple(cwd, &cancel).await.unwrap(),
        0
    );
}
