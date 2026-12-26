//! How much memory one drawing holds at its most (AS-5). Alone in its file, because the allocator is the program's.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

use forma_a2ui::agui::PageSurfaces;
use serde_json::json;

#[path = "ssr/support.rs"]
#[allow(dead_code)]
mod support;

/// The system's allocator, and how much is held now and was held at the most.
struct Counting;
static NOW: AtomicUsize = AtomicUsize::new(0);
static MOST: AtomicUsize = AtomicUsize::new(0);

#[allow(unsafe_code)]
// SAFETY: every call goes to the system's allocator with what it was given. Only numbers are kept beside it.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let now = NOW.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
        MOST.fetch_max(now, Ordering::Relaxed);
        // SAFETY: as the caller promised for this call.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        NOW.fetch_sub(layout.size(), Ordering::Relaxed);
        // SAFETY: as the caller promised for this call.
        unsafe { System.dealloc(pointer, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[test]
fn a_drawing_holds_its_data_a_few_times_and_not_once_for_each_step() {
    let stage = support::Stage::new();
    // Small objects cost most for their size in a message: 99,000 of them are 0.8 MB of JSON.
    let list = vec![json!({ "a": 1 }); 9_900];
    let data: serde_json::Map<_, _> = (0..10)
        .map(|index| (format!("list{index}"), json!(list)))
        .collect();
    let data = serde_json::Value::Object(data);
    let before = NOW.load(Ordering::Relaxed);
    let copy = data.clone();
    let size = NOW.load(Ordering::Relaxed) - before;
    drop(copy);
    let surface = stage.surface(&[("root", "Text", json!({ "text": "x" }))], data);

    let before = NOW.load(Ordering::Relaxed);
    MOST.store(before, Ordering::Relaxed);
    let mut surfaces = PageSurfaces::default();
    let html = surfaces.serve(&surface, None, &stage.views, &support::page());
    assert!(html.is_ok());
    let most = MOST.load(Ordering::Relaxed) - before;
    // 4.3 of them: what the check and the message hold at once. It was 6.1 for `render`, and 8.4 for `serve`.
    assert!(
        most < 5 * size,
        "{most} bytes, and one copy of the data is {size}"
    );
}
