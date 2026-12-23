use crate::{GitInvocation, GitRunner};
use gitx_core::{AppError, RewriteHead};
use std::path::Path;
use tokio_util::sync::CancellationToken;

impl GitRunner {
    pub async fn rewrite_head(
        &self,
        cwd: &Path,
        cancel: &CancellationToken,
    ) -> Result<RewriteHead, AppError> {
        let oid = self.rev_parse_public(cwd, "HEAD", cancel).await?;
        let invocation = GitInvocation::new(cwd, ["symbolic-ref", "--quiet", "HEAD"])
            .git_bin(self.git_bin.clone());
        let symbolic_ref = match self.run(invocation, cancel).await {
            Ok(output) => Some(String::from_utf8_lossy(&output.stdout).trim().to_owned()),
            Err(error) if error.exit_code == Some(1) => None,
            Err(error) => return Err(error),
        };
        Ok(RewriteHead { oid, symbolic_ref })
    }
}

/// Read only the ordinary loose-ref layout. Ask Git for packed, linked,
/// unborn, symbolic-chain, redirected or otherwise unusual repositories.
pub(crate) fn loose_head(dir: &Path) -> Option<(String, Option<String>)> {
    use std::fs;
    if ["GIT_DIR", "GIT_COMMON_DIR", "GIT_NAMESPACE"]
        .iter()
        .any(|k| std::env::var_os(k).is_some())
        || dir.join("commondir").try_exists().ok()?
        || dir.join("reftable").try_exists().ok()?
    {
        return None;
    }
    let read = |path: &Path| {
        let meta = fs::symlink_metadata(path).ok()?;
        if !meta.is_file() || meta.len() > 1024 {
            return None;
        }
        let mut text = fs::read_to_string(path).ok()?;
        if text.ends_with('\n') {
            text.pop();
        }
        Some(text)
    };
    let head = read(&dir.join("HEAD"))?;
    let (oid, branch) = if let Some(name) = head.strip_prefix("ref: refs/heads/") {
        if name.split('/').any(|part| {
            part.is_empty()
                || part.starts_with('.')
                || part.ends_with('.')
                || part.contains("..")
                || part.ends_with(".lock")
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        }) {
            return None;
        }
        let branch = format!("refs/heads/{name}");
        (read(&dir.join(&branch))?, Some(branch))
    } else {
        (head, None)
    };
    (matches!(oid.len(), 40 | 64)
        && oid.bytes().all(|b| b.is_ascii_hexdigit())
        && oid.bytes().any(|b| b != b'0'))
    .then_some((oid, branch))
}
