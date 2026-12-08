use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::fs;
use tokio_util::sync::CancellationToken;

#[tokio::test]
async fn unstage_deleted_addition_uses_literal_paths_with_and_without_head() {
    for scenario in ["clean", "empty"] {
        let repo = FixtureBuilder::new().build(scenario).unwrap();
        let runner = GitRunner::new("git");
        let cancel = CancellationToken::new();
        for path in ["file[1].txt", "file1.txt"] {
            fs::write(repo.path().join(path), path).unwrap();
        }
        runner
            .add_paths(repo.path(), &[".".into()], false, &cancel)
            .await
            .unwrap();
        fs::remove_file(repo.path().join("file[1].txt")).unwrap();
        let before = runner
            .status_get(repo.path(), "fixture", 1, &cancel)
            .await
            .unwrap();
        assert!(before.files.iter().any(|file| file.path == "file[1].txt"
            && file.index_status == "A"
            && file.worktree_status == "D"));
        runner
            .unstage_paths(repo.path(), &["file[1].txt".into()], &cancel)
            .await
            .unwrap();
        let after = runner
            .status_get(repo.path(), "fixture", 2, &cancel)
            .await
            .unwrap();
        assert_eq!(after.files.len(), 1);
        assert_eq!(after.files[0].path, "file1.txt");
        assert_eq!(after.files[0].index_status, "A");
        assert!(!repo.path().join("file[1].txt").exists());
        assert_eq!(
            fs::read_to_string(repo.path().join("file1.txt")).unwrap(),
            "file1.txt"
        );

        // Canonical roots are used by File operations on Windows. Exercise
        // Unicode names and a sibling that would match a nonliteral pathspec.
        let root = repo.path().canonicalize().unwrap();
        fs::create_dir(root.join("src")).unwrap();
        for path in ["src/测试 [1].txt", "src/测试 1.txt"] {
            fs::write(root.join(path), path).unwrap();
        }
        runner
            .add_paths(&root, &["src".into()], false, &cancel)
            .await
            .unwrap();
        fs::remove_file(root.join("src/测试 [1].txt")).unwrap();
        runner
            .unstage_paths(&root, &["src/测试 [1].txt".into()], &cancel)
            .await
            .unwrap();
        let after = runner
            .status_get(&root, "fixture", 3, &cancel)
            .await
            .unwrap();
        assert_eq!(after.files.len(), 2, "{:?}", after.files);
        assert!(after
            .files
            .iter()
            .any(|file| file.path == "src/测试 1.txt" && file.index_status == "A"));
        assert!(!after
            .files
            .iter()
            .any(|file| file.path == "src/测试 [1].txt"));
        assert_eq!(
            fs::read_to_string(root.join("src/测试 1.txt")).unwrap(),
            "src/测试 1.txt"
        );
    }
}
