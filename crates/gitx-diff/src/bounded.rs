//! Large files often have few edits. If a bounded Myers search cannot
//! separate distant edits, remove lines with no possible match before
//! comparing again. Project only exact matches back to the original files.
use crate::DIFF_TIMEOUT;
use similar::{Algorithm, DiffOp, DiffTag};
use std::{collections::HashMap, ops::Range, time::Instant};

pub(super) fn line_ops(left: &[&str], right: &[&str]) -> Vec<DiffOp> {
    let start = Instant::now();
    // Leave most of the search budget for ambiguous gaps if the fast pass stalls.
    let probe = start + DIFF_TIMEOUT / 4;
    let ops = similar::capture_diff_slices_deadline(Algorithm::Myers, left, right, Some(probe));
    if Instant::now() < probe {
        return ops;
    }

    refine_replacements(left, right, ops, start + DIFF_TIMEOUT)
}

pub(super) fn refine_replacements(
    left: &[&str],
    right: &[&str],
    ops: Vec<DiffOp>,
    deadline: Instant,
) -> Vec<DiffOp> {
    let mut result = Vec::new();
    for op in ops {
        let (tag, old, new) = op.as_tag_tuple();
        if tag != DiffTag::Replace || old.len().max(new.len()) == 1 {
            result.push(op);
            continue;
        }
        refine(left, right, old, new, deadline, &mut result);
    }
    result
}

fn refine(
    left: &[&str],
    right: &[&str],
    old: Range<usize>,
    new: Range<usize>,
    deadline: Instant,
    result: &mut Vec<DiffOp>,
) {
    // Intern exact lines, keeping original positions separate from the IDs.
    // Discarding one-sided lines makes even two huge rewrites cheap to align.
    let mut shared = HashMap::new();
    for i in old.clone() {
        shared.insert(left[i], (i, false));
    }
    let (b, new_pos): (Vec<_>, Vec<_>) = new
        .clone()
        .filter_map(|j| {
            let (id, seen) = shared.get_mut(right[j])?;
            *seen = true;
            Some((*id, j))
        })
        .unzip();
    if b.is_empty() {
        push_change(result, old, new);
        return;
    }
    let (a, old_pos): (Vec<_>, Vec<_>) = old
        .clone()
        .filter_map(|i| {
            let (id, seen) = shared[left[i]];
            seen.then_some((id, i))
        })
        .unzip();
    drop(shared);

    // Prefer unique anchors over repeated delimiters. The same deadline
    // covers every gap. Identical projections need no further search.
    let common = if a == b {
        vec![DiffOp::Equal {
            old_index: 0,
            new_index: 0,
            len: a.len(),
        }]
    } else {
        similar::capture_diff_slices_deadline(Algorithm::Patience, &a, &b, Some(deadline))
    };
    let mut matches = common
        .iter()
        .filter(|op| op.tag() == DiffTag::Equal)
        .flat_map(|op| op.old_range().zip(op.new_range()))
        .map(|(i, j)| (old_pos[i], new_pos[j]))
        .peekable();
    let (mut x, mut y) = (old.start, new.start);
    while let Some((i, j)) = matches.next() {
        push_change(result, x..i, y..j);
        let mut len = 1;
        while matches
            .next_if(|&(u, v)| u == i + len && v == j + len)
            .is_some()
        {
            len += 1;
        }
        result.push(DiffOp::Equal {
            old_index: i,
            new_index: j,
            len,
        });
        (x, y) = (i + len, j + len);
    }
    push_change(result, x..old.end, y..new.end);
}

fn push_change(result: &mut Vec<DiffOp>, old: Range<usize>, new: Range<usize>) {
    let (old_index, new_index) = (old.start, new.start);
    let (old_len, new_len) = (old.len(), new.len());
    result.push(match (old_len, new_len) {
        (0, 0) => return,
        (0, _) => DiffOp::Insert {
            old_index,
            new_index,
            new_len,
        },
        (_, 0) => DiffOp::Delete {
            old_index,
            old_len,
            new_index,
        },
        _ => DiffOp::Replace {
            old_index,
            old_len,
            new_index,
            new_len,
        },
    });
}
