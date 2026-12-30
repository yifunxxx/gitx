//! Text diff + hunk construction for M1 DiffViewer / hunk stage.

use gitx_core::{DiffHunk, IgnoreWhitespace};
use similar::{Algorithm, ChangeTag, DiffOp, DiffTag};
use std::time::{Duration, Instant};

mod changelist_anchors;
pub use changelist_anchors::{content_token, hunk_anchors, map_hunk_anchors};

pub const TOO_LARGE_BYTES: usize = 5 * 1024 * 1024;
/// Use bounded Patience instead of the two-pass alignment on large files.
const LARGE_LINE_COUNT: usize = 8_000;
/// Cap worst-case Myers/Patience wall time.
const DIFF_TIMEOUT: Duration = Duration::from_millis(80);

#[derive(Debug, Clone, Default)]
pub struct DiffComputeOptions {
    pub ignore_whitespace: IgnoreWhitespace,
}

/// Include the raw file bytes even when the preview omits unchanged lines.
/// A missing index entry is different from an empty tracked file.
pub fn line_stage_token(path: &str, index: Option<&[u8]>, worktree: Option<&[u8]>) -> String {
    content_token(&[
        path.as_bytes(),
        &[u8::from(index.is_some()), u8::from(worktree.is_some())],
        index.unwrap_or_default(),
        worktree.unwrap_or_default(),
    ])
}

pub fn is_probably_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|&b| b == 0)
}

pub fn decode_lossy(bytes: Option<&[u8]>) -> Option<String> {
    bytes.map(|b| String::from_utf8_lossy(b).into_owned())
}

pub fn too_large(bytes: Option<&[u8]>) -> bool {
    bytes.map(|b| b.len() > TOO_LARGE_BYTES).unwrap_or(false)
}

fn pick_algorithm(line_count: usize) -> Algorithm {
    // Patience degrades more gracefully on large files when paired with a timeout.
    if line_count >= LARGE_LINE_COUNT {
        Algorithm::Patience
    } else {
        Algorithm::Myers
    }
}

// IntelliJ ByLineRt.compareSmart first aligns substantial lines ignoring
// whitespace. Only exact matches under the requested policy can become
// unchanged anchors. Compare intervening gaps with the same shared deadline.
fn line_ops(left: &[&str], right: &[&str]) -> Vec<DiffOp> {
    let deadline = Some(Instant::now() + DIFF_TIMEOUT);
    let count = left.len().max(right.len());
    let compare = |a: &[&str], b: &[&str]| {
        similar::capture_diff_slices_deadline(pick_algorithm(count), a, b, deadline)
    };
    if count >= LARGE_LINE_COUNT || left.is_empty() || right.is_empty() {
        return compare(left, right);
    }
    let substantial = |lines: &[&str]| {
        lines
            .iter()
            .enumerate()
            .filter_map(|(i, line)| {
                let key = normalize_ws(line, IgnoreWhitespace::All);
                (key.chars().nth(3).is_some()).then_some((i, key))
            })
            .collect::<Vec<_>>()
    };
    let a = substantial(left);
    let b = substantial(right);
    let keys_a: Vec<_> = a.iter().map(|(_, key)| key.as_str()).collect();
    let keys_b: Vec<_> = b.iter().map(|(_, key)| key.as_str()).collect();
    let mut result = Vec::new();
    let (mut old, mut new) = (0, 0);
    let mut gap = |i: usize, j: usize| {
        if old < i || new < j {
            result.extend(similar::capture_diff_deadline(
                Algorithm::Myers,
                left,
                old..i,
                right,
                new..j,
                deadline,
            ));
        }
        if i < left.len() {
            result.push(DiffOp::Equal {
                old_index: i,
                new_index: j,
                len: 1,
            });
        }
        old = i + 1;
        new = j + 1;
    };
    for op in compare(&keys_a, &keys_b) {
        if op.tag() != DiffTag::Equal {
            continue;
        }
        for (x, y) in op.old_range().zip(op.new_range()) {
            let (i, j) = (a[x].0, b[y].0);
            if left[i] == right[j] {
                gap(i, j);
            }
        }
    }
    gap(left.len(), right.len());
    result
}

/// Strip trailing CR/LF for hunk body storage without allocating when clean.
fn trim_nl(line: &str) -> &str {
    line.trim_end_matches('\n').trim_end_matches('\r')
}

/// Normalize CR/LF so identical visible lines are not treated as delete+add.
pub fn normalize_newlines(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.as_bytes().contains(&b'\r') {
        return std::borrow::Cow::Borrowed(text);
    }
    std::borrow::Cow::Owned(text.replace("\r\n", "\n").replace('\r', "\n"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EolStyle {
    Lf,
    Crlf,
    Mixed,
    None,
}

/// Detect dominant end-of-line style (ignores final EOF without newline).
pub fn detect_eol_style(text: &str) -> EolStyle {
    let mut lf = 0u32;
    let mut crlf = 0u32;
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                crlf += 1;
                i += 2;
            } else {
                // Lone CR counts as mixed/legacy.
                crlf += 1;
                i += 1;
            }
        } else if bytes[i] == b'\n' {
            lf += 1;
            i += 1;
        } else {
            i += 1;
        }
    }
    match (lf > 0, crlf > 0) {
        (false, false) => EolStyle::None,
        (true, false) => EolStyle::Lf,
        (false, true) => EolStyle::Crlf,
        (true, true) => EolStyle::Mixed,
    }
}

/// True when both sides have content and disagree on EOL (LF vs CRLF/mixed).
pub fn eol_mismatch(left: &str, right: &str) -> bool {
    let l = detect_eol_style(left);
    let r = detect_eol_style(right);
    if l == EolStyle::None || r == EolStyle::None {
        return false;
    }
    l != r
}

/// Project a nonempty, zero-based half-open editor range onto the base
/// version. A pure insertion spans no base lines. When a replacement has
/// no one-to-one alignment, retain its old block, as Git's -L traversal does.
pub fn selection_in_base(
    base: &[&str],
    editor: &[&str],
    selection: std::ops::Range<usize>,
) -> Option<std::ops::Range<usize>> {
    if selection.is_empty() || selection.end > editor.len() {
        return None;
    }
    if base == editor {
        return Some(selection);
    }
    let mut start = None;
    for op in line_ops(base, editor) {
        let current = op.new_range();
        if current.is_empty() || current.end <= selection.start {
            continue;
        }
        let old = op.old_range();
        let aligned = current.len() == old.len();
        if start.is_none() {
            start = Some(if aligned {
                old.start + (selection.start - current.start)
            } else {
                old.start
            });
        }
        if current.end >= selection.end {
            let end = if aligned {
                old.end - (current.end - selection.end)
            } else {
                old.end
            };
            return Some(start?..end);
        }
    }
    None
}

/// Compute unified hunks between left (old) and right (new) text.
pub fn compute_hunks(
    left: Option<&str>,
    right: Option<&str>,
    opts: &DiffComputeOptions,
) -> Vec<DiffHunk> {
    let left_raw = left.unwrap_or("");
    let right_raw = right.unwrap_or("");
    // Always compare on LF-normalized text so "Do not ignore" whitespace still
    // treats visually identical lines as equal across CRLF/LF (GIT-33).
    let left_cow = normalize_newlines(left_raw);
    let right_cow = normalize_newlines(right_raw);
    let left = left_cow.as_ref();
    let right = right_cow.as_ref();

    if left == right {
        return Vec::new();
    }
    let left_lines = split_lines(left);
    let right_lines = split_lines(right);
    let mode = opts.ignore_whitespace;
    if mode == IgnoreWhitespace::AllAndEmptyLines {
        return material_hunks(&left_lines, &right_lines);
    }
    if mode == IgnoreWhitespace::None {
        return compute_hunks_normalized(&left_lines, &right_lines, &left_lines, &right_lines);
    }
    let normalize = |lines: &[&str]| {
        lines
            .iter()
            .map(|l| normalize_ws(l, mode))
            .collect::<Vec<_>>()
    };
    let a = normalize(&left_lines);
    let b = normalize(&right_lines);
    compute_hunks_normalized(
        &left_lines,
        &right_lines,
        &a.iter().map(String::as_str).collect::<Vec<_>>(),
        &b.iter().map(String::as_str).collect::<Vec<_>>(),
    )
}

fn normalize_ws(line: &str, mode: IgnoreWhitespace) -> String {
    let trimmed_nl = line.trim_end_matches('\n').trim_end_matches('\r');
    match mode {
        IgnoreWhitespace::None => trimmed_nl.to_string(),
        IgnoreWhitespace::Trim => trimmed_nl.trim().to_string(),
        IgnoreWhitespace::All | IgnoreWhitespace::AllAndEmptyLines => {
            trimmed_nl.chars().filter(|c| !c.is_whitespace()).collect()
        }
    }
}

// Ignore blank lines before alignment. Removing them only after matching
// can anchor two identical nonblank sequences to different blank rows.
fn material_hunks(left: &[&str], right: &[&str]) -> Vec<DiffHunk> {
    let material = |lines: &[&str]| -> (Vec<usize>, Vec<String>) {
        lines
            .iter()
            .enumerate()
            .filter_map(|(index, line)| {
                let key = normalize_ws(line, IgnoreWhitespace::All);
                (!key.is_empty()).then_some((index, key))
            })
            .unzip()
    };
    let (old_pos, old_keys) = material(left);
    let (new_pos, new_keys) = material(right);
    if old_keys == new_keys {
        return Vec::new();
    }
    let a: Vec<_> = old_keys.iter().map(String::as_str).collect();
    let b: Vec<_> = new_keys.iter().map(String::as_str).collect();
    let mut hunks = Vec::new();
    let mut rows = Vec::new();
    let (mut old, mut new) = (0, 0);
    // An empty side of a diff operation need not carry the current
    // offset. Only advance through physical lines the operation consumes.
    let mut old_rows = old_pos.into_iter().peekable();
    let mut new_rows = new_pos.into_iter().peekable();
    for op in line_ops(&a, &b) {
        let old_len = op.old_range().len();
        let new_len = op.new_range().len();
        for i in 0..old_len.max(new_len) {
            let x = old_rows.peek().copied().unwrap_or(left.len());
            let y = new_rows.peek().copied().unwrap_or(right.len());
            // A hunk describes a contiguous range on each side. Keep shared
            // blank context, but never count skipped rows as changed lines.
            if x - old == y - new && x - old <= 2 * HUNK_CONTEXT {
                for i in 0..x - old {
                    rows.push((
                        ChangeTag::Equal,
                        trim_nl(left[old + i]),
                        Some(old + i),
                        Some(new + i),
                    ));
                }
            } else {
                append_hunks(&mut hunks, &rows, old, new);
                rows.clear();
            }
            old = x;
            new = y;
            let take_old = i < old_len && old_rows.next().is_some();
            let take_new = i < new_len && new_rows.next().is_some();
            if op.tag() == DiffTag::Equal {
                rows.push((ChangeTag::Equal, trim_nl(left[x]), Some(x), Some(y)));
            } else {
                if take_old {
                    rows.push((ChangeTag::Delete, trim_nl(left[x]), Some(x), None));
                }
                if take_new {
                    rows.push((ChangeTag::Insert, trim_nl(right[y]), None, Some(y)));
                }
            }
            old += usize::from(take_old);
            new += usize::from(take_new);
        }
    }
    append_hunks(&mut hunks, &rows, old, new);
    hunks
}

fn compute_hunks_normalized(
    left_lines: &[&str],
    right_lines: &[&str],
    a: &[&str],
    b: &[&str],
) -> Vec<DiffHunk> {
    let mut ops = Vec::new();
    let (mut old_idx, mut new_idx) = (0, 0);
    for change in line_ops(a, b).iter().flat_map(|op| op.iter_changes(a, b)) {
        match change.tag() {
            ChangeTag::Equal => {
                let text = left_lines.get(old_idx).map(|l| trim_nl(l)).unwrap_or("");
                ops.push((ChangeTag::Equal, text, Some(old_idx), Some(new_idx)));
                old_idx += 1;
                new_idx += 1;
            }
            ChangeTag::Delete => {
                let text = left_lines.get(old_idx).map(|l| trim_nl(l)).unwrap_or("");
                ops.push((ChangeTag::Delete, text, Some(old_idx), None));
                old_idx += 1;
            }
            ChangeTag::Insert => {
                let text = right_lines.get(new_idx).map(|l| trim_nl(l)).unwrap_or("");
                ops.push((ChangeTag::Insert, text, None, Some(new_idx)));
                new_idx += 1;
            }
        }
    }
    let mut hunks = Vec::new();
    append_hunks(&mut hunks, &ops, 0, 0);
    hunks
}

fn split_lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text.split_inclusive('\n').collect();
    // Normalize: keep content without forcing trailing empty from final newline alone.
    if text.ends_with('\n') {
        // split_inclusive keeps newline in each segment; fine for counting.
    }
    if lines.len() == 1 && lines[0].is_empty() {
        lines.clear();
    }
    lines
}

type HunkRow<'a> = (ChangeTag, &'a str, Option<usize>, Option<usize>);
const HUNK_CONTEXT: usize = 3;

fn append_hunks(
    hunks: &mut Vec<DiffHunk>,
    ops: &[HunkRow<'_>],
    old_boundary: usize,
    new_boundary: usize,
) {
    let mut change_indexes: Vec<usize> = Vec::new();
    for (i, (tag, _, _, _)) in ops.iter().enumerate() {
        if *tag != ChangeTag::Equal {
            change_indexes.push(i);
        }
    }
    if change_indexes.is_empty() {
        return;
    }

    // Merge overlapping context windows into hunk ranges [start, end).
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for &idx in &change_indexes {
        let start = idx.saturating_sub(HUNK_CONTEXT);
        let end = (idx + HUNK_CONTEXT + 1).min(ops.len());
        if let Some(last) = ranges.last_mut() {
            if start <= last.1 {
                last.1 = last.1.max(end);
                continue;
            }
        }
        ranges.push((start, end));
    }

    for (start, end) in ranges {
        let slice = &ops[start..end];
        let mut lines = Vec::with_capacity(slice.len());
        let mut old_start = None;
        let mut new_start = None;
        let mut old_count = 0u32;
        let mut new_count = 0u32;
        for (tag, text, old_i, new_i) in slice {
            match tag {
                ChangeTag::Equal => {
                    if old_start.is_none() {
                        old_start = old_i.map(|i| i as u32 + 1);
                    }
                    if new_start.is_none() {
                        new_start = new_i.map(|i| i as u32 + 1);
                    }
                    old_count += 1;
                    new_count += 1;
                    lines.push(format!(" {text}"));
                }
                ChangeTag::Delete => {
                    if old_start.is_none() {
                        old_start = old_i.map(|i| i as u32 + 1);
                    }
                    old_count += 1;
                    lines.push(format!("-{text}"));
                }
                ChangeTag::Insert => {
                    if new_start.is_none() {
                        new_start = new_i.map(|i| i as u32 + 1);
                    }
                    new_count += 1;
                    lines.push(format!("+{text}"));
                }
            }
        }
        let old_start = old_start.unwrap_or(old_boundary as u32);
        let new_start = new_start.unwrap_or(new_boundary as u32);
        let header = format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@");
        hunks.push(DiffHunk {
            index: hunks.len() as u32,
            header,
            old_start,
            old_lines: old_count,
            new_start,
            new_lines: new_count,
            lines,
        });
    }
}

/// Apply selected hunks from worktree onto index text to produce new index content.
///
/// `base` = current index (or empty), `worktree` = worktree text.
/// Selected hunks (by index into compute_hunks(base, worktree)) are applied;
/// unselected changes stay only in worktree.
pub fn apply_selected_hunks_to_base(
    base: &str,
    worktree: &str,
    selected_hunk_indexes: &[u32],
) -> String {
    select_hunks(base, worktree, selected_hunk_indexes, false)
}

/// Unstage selected hunks: remove those changes from index toward HEAD text.
pub fn apply_unstage_hunks_to_index(
    head: &str,
    index: &str,
    selected_hunk_indexes: &[u32],
) -> String {
    select_hunks(head, index, selected_hunk_indexes, true)
}

fn select_hunks(base: &str, worktree: &str, selected: &[u32], revert: bool) -> String {
    let original = if revert { worktree } else { base };
    if selected.is_empty() {
        return original.to_string();
    }
    let selected: std::collections::HashSet<u32> = selected.iter().copied().collect();
    let hunks = compute_hunks(Some(base), Some(worktree), &DiffComputeOptions::default());
    let old_lines = exact_lines(base);
    let new_lines = exact_lines(worktree);
    let original_lines = if revert { &new_lines } else { &old_lines };
    let mut cursor = 0;
    let mut fragments = Vec::new();
    for hunk in hunks.iter().filter(|hunk| selected.contains(&hunk.index)) {
        let mut old = hunk.old_start.saturating_sub(1) as usize;
        let mut new = hunk.new_start.saturating_sub(1) as usize;
        let start = if revert { new } else { old };
        fragments.extend_from_slice(&original_lines[cursor..start]);
        // Hunk display strings have normalized line endings. Use only their
        // tags and positions, copying exact bytes from the corresponding side.
        for line in &hunk.lines {
            match line.as_bytes()[0] {
                b' ' => {
                    fragments.push(if revert {
                        new_lines[new]
                    } else {
                        old_lines[old]
                    });
                    old += 1;
                    new += 1;
                }
                b'-' => {
                    if revert {
                        fragments.push(old_lines[old]);
                    }
                    old += 1;
                }
                b'+' => {
                    if !revert {
                        fragments.push(new_lines[new]);
                    }
                    new += 1;
                }
                _ => unreachable!("computed hunk line tag"),
            }
        }
        cursor = if revert { new } else { old };
    }
    fragments.extend_from_slice(&original_lines[cursor..]);
    fragments.concat()
}

/// Transfer one uninterrupted edit run, even when a contextual hunk contains
/// several runs. `reverse` copies the old side to the new side.
pub fn transfer_change_block(
    base: &str,
    modified: &str,
    block: u32,
    reverse: bool,
) -> Option<String> {
    let hunks = compute_hunks(Some(base), Some(modified), &DiffComputeOptions::default());
    let mut ordinal = 0;
    for hunk in &hunks {
        let mut old = hunk.old_start.saturating_sub(1) as usize;
        let mut new = hunk.new_start.saturating_sub(1) as usize;
        let mut lines = hunk.lines.iter().peekable();
        while let Some(line) = lines.peek() {
            if line.starts_with(' ') {
                old += 1;
                new += 1;
                lines.next();
                continue;
            }
            let start = (old, new);
            while let Some(line) = lines.peek() {
                match line.as_bytes().first()? {
                    b'-' => old += 1,
                    b'+' => new += 1,
                    b' ' => break,
                    _ => return None,
                }
                lines.next();
            }
            if ordinal == block {
                let old_lines = exact_lines(base);
                let new_lines = exact_lines(modified);
                let (src, src_range, dst, dst_range) = if reverse {
                    (&old_lines, start.0..old, &new_lines, start.1..new)
                } else {
                    (&new_lines, start.1..new, &old_lines, start.0..old)
                };
                return Some(
                    [
                        dst.get(..dst_range.start)?,
                        src.get(src_range)?,
                        dst.get(dst_range.end..)?,
                    ]
                    .into_iter()
                    .flatten()
                    .copied()
                    .collect(),
                );
            }
            ordinal += 1;
        }
    }
    None
}

/// Apply selected new-side file lines without moving later edits or changing
/// unselected bytes. Adjacent replacement lines are paired in source order;
/// pure deletion blocks have no new-side line and require hunk/file staging.
pub fn apply_selected_lines_to_base(
    base: &str,
    worktree: &str,
    selected_new_lines: &[u32],
) -> String {
    select_new_lines(base, worktree, selected_new_lines, false)
}

/// Revert selected new-side file lines, preserving unselected worktree bytes.
pub fn revert_selected_lines_to_base(
    base: &str,
    worktree: &str,
    selected_new_lines: &[u32],
) -> String {
    select_new_lines(base, worktree, selected_new_lines, true)
}

/// Split display lines while retaining their original CRLF/LF/CR/EOF bytes.
fn exact_lines(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut result = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' || bytes[i] == b'\n' {
            if bytes[i] == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                i += 1;
            }
            result.push(&text[start..=i]);
            start = i + 1;
        }
        i += 1;
    }
    if start < text.len() {
        result.push(&text[start..]);
    }
    result
}

fn select_new_lines(base: &str, worktree: &str, selected: &[u32], revert: bool) -> String {
    if selected.is_empty() {
        return if revert { worktree } else { base }.to_string();
    }
    let selected: std::collections::HashSet<u32> = selected.iter().copied().collect();
    let old_lines = exact_lines(base);
    let new_lines = exact_lines(worktree);
    let normalized_old = normalize_newlines(base);
    let normalized_new = normalize_newlines(worktree);
    let a = split_lines(&normalized_old);
    let b = split_lines(&normalized_new);
    let changes: Vec<_> = line_ops(&a, &b)
        .iter()
        .flat_map(|op| op.iter_changes(&a, &b))
        .collect();
    let mut fragments = Vec::new();
    let mut cursor = 0;
    while cursor < changes.len() {
        let change = &changes[cursor];
        if change.tag() == ChangeTag::Equal {
            fragments.push(if revert {
                new_lines[change.new_index().expect("equal new line")]
            } else {
                old_lines[change.old_index().expect("equal old line")]
            });
            cursor += 1;
            continue;
        }
        let mut removed = Vec::new();
        let mut added = Vec::new();
        while cursor < changes.len() && changes[cursor].tag() != ChangeTag::Equal {
            let change = &changes[cursor];
            if let Some(index) = change.old_index() {
                removed.push(index);
            }
            if let Some(index) = change.new_index() {
                added.push(index);
            }
            cursor += 1;
        }
        let all_selected = !added.is_empty()
            && added
                .iter()
                .all(|index| selected.contains(&(*index as u32 + 1)));
        for offset in 0..removed.len().max(added.len()) {
            let old = removed.get(offset).map(|index| old_lines[*index]);
            let new = added.get(offset).map(|index| new_lines[*index]);
            let picked = added
                .get(offset)
                .is_some_and(|index| selected.contains(&(*index as u32 + 1)));
            let fragment = match (old, new) {
                (Some(old), Some(new)) => Some(if picked != revert { new } else { old }),
                (None, Some(new)) => (picked != revert).then_some(new),
                (Some(old), None) => (all_selected == revert).then_some(old),
                (None, None) => None,
            };
            if let Some(fragment) = fragment {
                fragments.push(fragment);
            }
        }
    }
    let eol_source = if revert { base } else { worktree };
    let separator = if eol_source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut output = String::new();
    for fragment in fragments {
        // Appending after a selected insertion may require a new EOF separator.
        if !output.is_empty() && !output.ends_with(['\r', '\n']) {
            output.push_str(separator);
        }
        output.push_str(fragment);
    }
    output
}

/// Three-way merge over complete line tokens, including their original terminators.
/// Each side can be reconstructed exactly by concatenating its block lines.
pub fn merge3(
    base: Option<&str>,
    ours: Option<&str>,
    theirs: Option<&str>,
) -> gitx_core::Merge3Result {
    use gitx_core::{Merge3Block, Merge3BlockKind, Merge3Result};

    let base = exact_lines(base.unwrap_or_default());
    let ours = exact_lines(ours.unwrap_or_default());
    let theirs = exact_lines(theirs.unwrap_or_default());
    let mut blocks = Vec::new();
    let mut cursor = [0; 3];
    let mut emit = |end: [usize; 3]| {
        if cursor == end {
            return;
        }
        let copy = |lines: &[&str]| lines.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        let original = copy(&base[cursor[0]..end[0]]);
        let left = copy(&ours[cursor[1]..end[1]]);
        let right = copy(&theirs[cursor[2]..end[2]]);
        let (kind, result) = if left == right && left == original {
            (Merge3BlockKind::Equal, left.clone())
        } else if left == right {
            (Merge3BlockKind::BothSame, left.clone())
        } else if left == original {
            (Merge3BlockKind::OnlyTheirs, right.clone())
        } else if right == original {
            (Merge3BlockKind::OnlyOurs, left.clone())
        } else {
            (Merge3BlockKind::Conflict, Vec::new())
        };
        blocks.push(Merge3Block {
            kind,
            base_lines: original,
            ours_lines: left,
            theirs_lines: right,
            result_lines: result,
            is_simple: kind != Merge3BlockKind::Conflict,
        });
        cursor = end;
    };

    // IntelliJ ComparisonMergeUtil.FairMergeBuilder: intersect unchanged ranges
    // in base coordinates. Adjacent edits have no common line between them.
    let unchanged = |side: &[&str]| {
        similar::capture_diff_slices_deadline(
            pick_algorithm(base.len().max(side.len())),
            &base,
            side,
            Some(Instant::now() + DIFF_TIMEOUT),
        )
        .into_iter()
        .filter(|op| op.tag() == similar::DiffTag::Equal)
        .map(|op| (op.old_range(), op.new_range().start))
        .peekable()
    };
    let mut l = unchanged(&ours);
    let mut r = unchanged(&theirs);
    while let (Some((a, i)), Some((b, j))) = (l.peek(), r.peek()) {
        let start = a.start.max(b.start);
        let end = a.end.min(b.end);
        if start < end {
            let at = |line| [line, i + (line - a.start), j + (line - b.start)];
            emit(at(start));
            emit(at(end));
        }
        if a.end <= b.end {
            l.next();
        } else {
            r.next();
        }
    }
    emit([base.len(), ours.len(), theirs.len()]);
    let conflict_count = blocks
        .iter()
        .filter(|b| b.kind == Merge3BlockKind::Conflict)
        .count() as u32;
    Merge3Result {
        blocks,
        conflict_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gitx_core::Merge3BlockKind;

    #[test]
    fn merge3_never_loses_source_lines() {
        let variants = [
            "",
            "a\nb\nc\nd\n",
            "a\nx\nd\n",
            "a\nb\ny\n",
            "a\nd\n",
            "a\nb\nd\n",
            "ours\na\nb\nc\nd\n",
            "theirs\na\nb\nc\nd\n",
            "a\nb\nc\nd\nlast",
            "a\n\nb\nc\nd\n",
            "a\nb\nc\nd",
            "a\r\nb\r\nc\r\nd\r\n",
            "\n",
            "\n\n",
        ];
        let base = "a\nb\nc\nd\n";
        for ours in variants {
            for theirs in variants {
                let merged = merge3(Some(base), Some(ours), Some(theirs));
                let base_again: String = merged
                    .blocks
                    .iter()
                    .flat_map(|b| b.base_lines.iter().cloned())
                    .collect();
                let ours_again: String = merged
                    .blocks
                    .iter()
                    .flat_map(|b| b.ours_lines.iter().cloned())
                    .collect();
                let theirs_again: String = merged
                    .blocks
                    .iter()
                    .flat_map(|b| b.theirs_lines.iter().cloned())
                    .collect();
                assert_eq!(base_again, base, "base lost with {ours:?} / {theirs:?}");
                assert_eq!(ours_again, ours, "ours lost with {ours:?} / {theirs:?}");
                assert_eq!(
                    theirs_again, theirs,
                    "theirs lost with {ours:?} / {theirs:?}"
                );
            }
        }
    }

    #[test]
    fn merge3_detects_overlapping_changes_with_different_starts() {
        let merged = merge3(
            Some("a\nb\nc\nd\ne\n"),
            Some("a\nours\nd\ne\n"),
            Some("a\nb\ntheirs\ne\n"),
        );
        assert_eq!(merged.conflict_count, 1, "{merged:?}");
        let conflict = merged
            .blocks
            .iter()
            .find(|b| b.kind == Merge3BlockKind::Conflict)
            .unwrap();
        assert_eq!(conflict.base_lines.concat(), "b\nc\nd\n");
        assert_eq!(conflict.ours_lines.concat(), "ours\nd\n");
        assert_eq!(conflict.theirs_lines.concat(), "b\ntheirs\n");
    }

    #[test]
    fn merge3_preserves_empty_lines_and_eof_when_auto_merging() {
        let merged = merge3(Some("a\n\nc"), Some("A\n\nc"), Some("a\n\nC"));
        assert_eq!(merged.conflict_count, 0);
        assert_eq!(
            merged
                .blocks
                .iter()
                .flat_map(|b| b.result_lines.iter().cloned())
                .collect::<String>(),
            "A\n\nC"
        );
    }

    #[test]
    fn basic_hunk() {
        let left = "a\nb\nc\n";
        let right = "a\nB\nc\n";
        let hunks = compute_hunks(Some(left), Some(right), &DiffComputeOptions::default());
        assert_eq!(hunks.len(), 1);
        assert!(hunks[0].lines.iter().any(|l| l == "-b"));
        assert!(hunks[0].lines.iter().any(|l| l == "+B"));
    }

    #[test]
    fn stage_selected_hunk() {
        let base = "a\nb\nc\nd\n";
        let work = "a\nB\nc\nD\n";
        let hunks = compute_hunks(Some(base), Some(work), &DiffComputeOptions::default());
        assert!(!hunks.is_empty());
        // Stage only first hunk if multiple; otherwise the single hunk.
        let staged = apply_selected_hunks_to_base(base, work, &[0]);
        assert!(staged.contains('B') || staged.contains('D') || staged != base);
    }

    #[test]
    fn ignore_all_whitespace_hides_indent_only_change() {
        let left = "hello world\n";
        let right = "hello  world\n";
        let hunks = compute_hunks(
            Some(left),
            Some(right),
            &DiffComputeOptions {
                ignore_whitespace: IgnoreWhitespace::All,
            },
        );
        assert!(hunks.is_empty());
    }

    #[test]
    fn tiny_edit_in_large_file_is_fast() {
        // 12k identical lines with one mid-file edit — must stay under soft budget.
        let mut left = String::with_capacity(12_000 * 8);
        for i in 0..12_000 {
            left.push_str(&format!("line-{i}\n"));
        }
        let mut right = left.clone();
        right = right.replacen("line-6000\n", "line-6000-EDIT\n", 1);
        let started = Instant::now();
        let hunks = compute_hunks(Some(&left), Some(&right), &DiffComputeOptions::default());
        let elapsed = started.elapsed();
        eprintln!(
            "GIT-31 tiny_edit_12k elapsed={elapsed:?} hunks={}",
            hunks.len()
        );
        assert_eq!(hunks.len(), 1, "expected single hunk, got {}", hunks.len());
        assert!(
            elapsed < Duration::from_millis(250),
            "large single-edit diff took {elapsed:?} (budget 250ms)"
        );
    }

    #[test]
    fn identical_huge_file_returns_empty_quickly() {
        let mut text = String::with_capacity(45_000 * 6);
        for i in 0..45_000 {
            text.push_str(&format!("x{i}\n"));
        }
        let started = Instant::now();
        let hunks = compute_hunks(Some(&text), Some(&text), &DiffComputeOptions::default());
        let elapsed = started.elapsed();
        assert!(hunks.is_empty());
        assert!(
            elapsed < Duration::from_millis(80),
            "identical huge file took {elapsed:?}"
        );
    }

    #[test]
    fn crlf_vs_lf_identical_lines_not_marked_changed() {
        // Staged (CRLF) vs Local (LF): package/import lines look identical but
        // must not become a full-file delete+add (GIT-33 false highlights).
        let left = "package com.aurora.controller;\r\n\r\nimport a.A;\r\nimport b.B;\r\n\r\nclass C {\r\n  @Autowired\r\n  Svc s;\r\n}\r\n";
        let right = "package com.aurora.controller;\n\nimport a.A;\nimport b.B;\nimport c.AnnotationApi;\n\nclass C {\n  new AnnotationApi();\n  Svc s;\n}\n";
        let hunks = compute_hunks(Some(left), Some(right), &DiffComputeOptions::default());
        assert!(!hunks.is_empty());
        let body: Vec<&str> = hunks
            .iter()
            .flat_map(|h| h.lines.iter().map(String::as_str))
            .collect();
        // Pre-fix imports must be equal context, never delete+add of the whole block.
        assert!(
            body.contains(&" import a.A;"),
            "identical import should be context: {body:?}"
        );
        assert!(
            !body.iter().any(|l| l.starts_with("-package ")
                || *l == "-import a.A;"
                || *l == "-import b.B;"),
            "identical lines must not be deletes: {body:?}"
        );
        assert!(
            !body
                .iter()
                .any(|l| *l == "+import a.A;" || *l == "+import b.B;"),
            "identical lines must not be inserts: {body:?}"
        );
        assert!(
            body.contains(&"+import c.AnnotationApi;"),
            "real insert missing: {body:?}"
        );
        assert!(eol_mismatch(left, right));
        assert!(!eol_mismatch(left, left));
    }

    #[test]
    fn same_text_different_eol_yields_empty_hunks() {
        let lf = "a\nb\nc\n";
        let crlf = "a\r\nb\r\nc\r\n";
        let hunks = compute_hunks(Some(lf), Some(crlf), &DiffComputeOptions::default());
        assert!(
            hunks.is_empty(),
            "EOL-only difference must not paint changes: {hunks:?}"
        );
        assert!(eol_mismatch(lf, crlf));
    }

    #[test]
    fn merge3_only_ours_and_only_theirs() {
        let base = "a\nb\nc\n";
        let ours = "a\nB\nc\n";
        let theirs = "a\nb\nC\n";
        let r = merge3(Some(base), Some(ours), Some(theirs));
        assert_eq!(r.conflict_count, 1);
        assert_eq!(r.blocks[1].base_lines.concat(), "b\nc\n");
        // Non-overlapping edits on different lines should be auto-mergeable.
        let base2 = "a\nb\nc\nd\n";
        let ours2 = "A\nb\nc\nd\n";
        let theirs2 = "a\nb\nc\nD\n";
        let r2 = merge3(Some(base2), Some(ours2), Some(theirs2));
        assert_eq!(r2.conflict_count, 0, "{:?}", r2.blocks);
        let result: Vec<String> = r2
            .blocks
            .iter()
            .flat_map(|b| b.result_lines.clone())
            .collect();
        assert_eq!(result, vec!["A\n", "b\n", "c\n", "D\n"]);
    }
}
