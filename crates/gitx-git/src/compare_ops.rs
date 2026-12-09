use crate::GitRunner;
use gitx_core::{AppError, CombinedDiffFile, CombinedDiffResult, IgnoreWhitespace};
use gitx_diff::{
    compute_hunks, decode_lossy, is_probably_binary, DiffComputeOptions, TOO_LARGE_BYTES,
};
use std::path::Path;
use tokio_util::sync::CancellationToken;

impl GitRunner {
    /// Build the display-only combined diff from base to destination.
    pub async fn combined_diff(
        &self,
        cwd: &Path,
        destination: &str,
        base: &str,
        ignore_whitespace: IgnoreWhitespace,
        limit: u32,
        cancel: &CancellationToken,
    ) -> Result<CombinedDiffResult, AppError> {
        let files = self
            .diff_refs_name_status(cwd, base, destination, cancel)
            .await?;
        let total_files = files.len();
        let limit = limit.clamp(1, 200) as usize;
        let mut out_files = Vec::new();
        for f in files.into_iter().take(limit) {
            let left_path = f.orig_path.as_deref().unwrap_or(&f.path);
            // Name-status already identifies the absent side of additions and deletions.
            let (left_bytes, left_size) = if f.status == "A" {
                None
            } else {
                self.read_preview_blob(cwd, base, left_path, true, cancel)
                    .await
                    .map_err(|error| file_read_error(error, base, left_path))?
            }
            .unzip();
            let (right_bytes, right_size) = if f.status == "D" {
                None
            } else {
                self.read_preview_blob(cwd, destination, &f.path, true, cancel)
                    .await
                    .map_err(|error| file_read_error(error, destination, &f.path))?
            }
            .unzip();
            let binary = left_bytes.as_ref().is_some_and(|b| is_probably_binary(b))
                || right_bytes.as_ref().is_some_and(|b| is_probably_binary(b));
            let exceeds_limit = left_size
                .max(right_size)
                .is_some_and(|size| size > TOO_LARGE_BYTES as u64);
            let hunks = if binary || exceeds_limit {
                Vec::new()
            } else {
                compute_hunks(
                    decode_lossy(left_bytes.as_deref()).as_deref(),
                    decode_lossy(right_bytes.as_deref()).as_deref(),
                    &DiffComputeOptions { ignore_whitespace },
                )
            };
            out_files.push(CombinedDiffFile {
                path: f.path,
                status: f.status,
                orig_path: f.orig_path,
                hunks,
                binary,
                too_large: exceeds_limit,
            });
        }

        Ok(CombinedDiffResult {
            left: destination.to_owned(),
            right: base.to_owned(),
            total_files,
            files: out_files,
        })
    }
}

fn file_read_error(mut error: AppError, revision: &str, path: &str) -> AppError {
    error.message = format!("Could not read {path} ({revision}): {}", error.message);
    error
}
