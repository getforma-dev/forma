//! What a `Dataset` holds for each record until it is placed (FORMA-604). Alone in its file, because the allocator is
//! the program's.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

use forma_a2ui::dataset::{Column, Dataset};
use serde_json::json;

/// The system's allocator, and how much is held now.
struct Counting;
static NOW: AtomicUsize = AtomicUsize::new(0);

#[allow(unsafe_code)]
// SAFETY: every call goes to the system's allocator with what it was given. Only a number is kept beside it.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        NOW.fetch_add(layout.size(), Ordering::Relaxed);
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
fn a_table_holds_its_records_as_rows_and_not_as_the_records() {
    const RECORDS: usize = 100_000;
    let columns = [
        Column::text("depot", "Depot"),
        Column::number("parcels", "Parcels"),
        Column::number("late", "Late").unit("percent"),
        Column::number("revenue", "Revenue").unit("EUR"),
        Column::text("region", "Region"),
        Column::date("opened", "Opened"),
    ];
    // One at a time, as rows come from a database: the records themselves are never all held.
    let records = (0..RECORDS).map(|index| {
        json!({ "depot": format!("Depot {index:06}"), "parcels": index, "late": 1.5, "revenue": 1234.5, "region": "North", "opened": "2019-03-01" })
    });
    let before = NOW.load(Ordering::Relaxed);
    let table = Dataset::from_records(columns, records).expect("a table");
    let held = NOW.load(Ordering::Relaxed) - before;
    assert_eq!(table.len(), RECORDS);
    let each = held / RECORDS;
    // As measured: 48 for the row, 120 for its five cells of 24, and 27 for the name and the two cells that hold words.
    // docs/design/agent-ui/DATA-CATALOG.md says 200 MB for a million. Where a pointer has 32 bits the row and the cells
    // are half of that.
    let expected = if cfg!(target_pointer_width = "64") {
        180..=200
    } else {
        100..=120
    };
    assert!(expected.contains(&each), "{each} bytes for a record");

    // Placing it holds the rows that are placed, and no copy of the rest.
    let before = NOW.load(Ordering::Relaxed);
    let placed = table.placed();
    let placed_bytes = NOW.load(Ordering::Relaxed) - before;
    assert_eq!(placed["total"], RECORDS);
    // About 4 KB for a row as JSON values, which is what a surface holds of it.
    assert!(
        placed_bytes < 1_200_000,
        "{placed_bytes} bytes for 200 placed rows"
    );
}
