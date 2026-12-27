//! Plain C interface. The module has no allocator: everything goes one after another from the start of
//! the heap, and each call to `input` starts over.

use crate::{analyze, buffer_sizes, Note, Report};
use core::arch::wasm32;
use core::mem::size_of;
use core::slice::{from_raw_parts, from_raw_parts_mut};

const PAGE: usize = 65536;

extern "C" {
    static __heap_base: u8;
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    wasm32::unreachable()
}

fn heap() -> usize {
    (&raw const __heap_base as usize + 15) & !15
}

fn reserve(end: usize) -> bool {
    let missing = end.div_ceil(PAGE).saturating_sub(wasm32::memory_size(0));
    missing == 0 || wasm32::memory_grow(0, missing) != usize::MAX
}

/// Address for `samples` mono `f32` samples followed by `notes` `Note`s. 0 if they do not fit.
#[no_mangle]
extern "C" fn input(samples: usize, notes: usize) -> usize {
    let size = samples.checked_mul(4).and_then(|s| s.checked_add(notes.checked_mul(size_of::<Note>())?)).and_then(|s| s.checked_add(heap()));
    match size {
        Some(end) if reserve(end) => heap(),
        _ => 0,
    }
}

/// Analyzes what was written at `input`, with the same sizes. Returns the address of: the tuning, the
/// points in the curve, one `Report` per note and the curve. 0 if there is not enough memory.
#[no_mangle]
extern "C" fn run(samples: usize, notes: usize, sample_rate: f32, tuning: f32) -> usize {
    let pcm_at = heap();
    let notes_at = pcm_at + samples * 4;
    let out_at = notes_at + notes * size_of::<Note>();
    let reports_at = out_at + 8;
    let curve_at = reports_at + notes * size_of::<Report>();
    // SAFETY: `input` reserved this memory, every bit pattern is a valid f32, and all is 4-aligned.
    let (pcm, notes) = unsafe { (from_raw_parts(pcm_at as *const f32, samples), from_raw_parts(notes_at as *const Note, notes)) };
    let (curve_len, scratch_len) = buffer_sizes(notes, sample_rate);
    let scratch_at = curve_at + curve_len * 4;
    if !reserve(scratch_at + scratch_len * 4) {
        return 0;
    }
    // SAFETY: just reserved, and none of the areas overlap.
    unsafe {
        let reports = from_raw_parts_mut(reports_at as *mut Report, notes.len());
        let curve = from_raw_parts_mut(curve_at as *mut f32, curve_len);
        let scratch = from_raw_parts_mut(scratch_at as *mut f32, scratch_len);
        let (tuning, used) = analyze(pcm, sample_rate, notes, tuning, reports, curve, scratch);
        *(out_at as *mut [f32; 2]) = [tuning, used as f32];
    }
    out_at
}
