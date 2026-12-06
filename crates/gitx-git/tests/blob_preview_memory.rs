use gitx_git::GitRunner;
use gitx_testkit::FixtureBuilder;
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::Write;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio_util::sync::CancellationToken;

struct MeasuredAllocator;
static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
fn allocated(size: usize) {
    let live = LIVE.fetch_add(size, Ordering::Relaxed) + size;
    PEAK.fetch_max(live, Ordering::Relaxed);
}
unsafe impl GlobalAlloc for MeasuredAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let pointer = unsafe { System.alloc(layout) };
        if !pointer.is_null() {
            allocated(layout.size());
        }
        pointer
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let pointer = unsafe { System.alloc_zeroed(layout) };
        if !pointer.is_null() {
            allocated(layout.size());
        }
        pointer
    }
    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        unsafe { System.dealloc(pointer, layout) };
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
    }
    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let next = unsafe { System.realloc(pointer, layout, size) };
        if !next.is_null() {
            if size >= layout.size() {
                allocated(size - layout.size());
            } else {
                LIVE.fetch_sub(layout.size() - size, Ordering::Relaxed);
            }
        }
        next
    }
}
#[global_allocator]
static ALLOCATOR: MeasuredAllocator = MeasuredAllocator;

// This integration binary contains only this test: concurrent unrelated tests
// must not contribute allocations to the measured preview interval.
#[tokio::test]
async fn preview_memory_stays_bounded_for_large_commit_index_and_worktree_files() {
    let repo = FixtureBuilder::new().build("clean").unwrap();
    let git = |args: &[&str]| {
        let out = Command::new("git")
            .current_dir(repo.path())
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    };
    git(&["config", "core.autocrlf", "false"]);
    let size = 64 * 1024 * 1024;
    let mut file = std::fs::File::create(repo.path().join("large.txt")).unwrap();
    let chunk = [b'x'; 64 * 1024];
    for _ in 0..size / chunk.len() {
        file.write_all(&chunk).unwrap();
    }
    drop(file);
    git(&["add", "large.txt"]);
    git(&["commit", "-m", "large preview fixture"]);
    let runner = GitRunner::new("git");
    let cancel = CancellationToken::new();
    let mut measured = Vec::new();
    for rev in ["HEAD", "INDEX", "WORKTREE"] {
        let baseline = LIVE.load(Ordering::Relaxed);
        PEAK.store(baseline, Ordering::Relaxed);
        let blob = runner
            .blob_read(repo.path(), rev, "large.txt", &cancel)
            .await
            .unwrap();
        let extra = PEAK.load(Ordering::Relaxed).saturating_sub(baseline);
        assert!(blob.too_large);
        assert!(!blob.binary);
        assert!(blob.text.is_none());
        assert_eq!(blob.size, size as u64);
        println!("preview {rev}: file_bytes={size}, extra_peak_allocated_bytes={extra}");
        measured.push((rev, extra));
    }
    assert!(
        measured.iter().all(|(_, peak)| *peak < 12 * 1024 * 1024),
        "{measured:?}"
    );
}
