use gitx_core::ErrorCode;
use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

#[tokio::test]
async fn only_successful_probes_find_a_repository_even_without_heads() {
    let git = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let repo = FixtureBuilder::new().build("empty").unwrap();
    assert!(git
        .clone_check_url(repo.path().to_str().unwrap(), &cancel)
        .await
        .unwrap());
    let missing = repo.path().join("missing.git");
    assert!(!git
        .clone_check_url(missing.to_str().unwrap(), &cancel)
        .await
        .unwrap());
}

#[tokio::test]
async fn an_http_challenge_does_not_prove_the_repository_exists() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/private.git", listener.local_addr().unwrap());
    let challenge = async {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut lines = BufReader::new(&mut stream).lines();
        while let Some(line) = lines.next_line().await.unwrap() {
            if line.is_empty() {
                break;
            }
        }
        stream
            .write_all(b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"git\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
    };
    let git = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let (result, _) = tokio::time::timeout(Duration::from_secs(15), async {
        tokio::join!(git.clone_check_url(&url, &cancel), challenge)
    })
    .await
    .expect("probe did not complete");
    let error = result.unwrap_err();
    assert_eq!(error.code, ErrorCode::AuthRequired);
    assert!(!error.message.contains(&url));
    assert!(error.git_stderr.is_none());
}
