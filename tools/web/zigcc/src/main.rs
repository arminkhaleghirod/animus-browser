//! A C compiler shim for building SQLite to wasm32-unknown-unknown without a system clang.
//!
//! cc-rs calls the compiler with `--target=wasm32-unknown-unknown`, a triple that zig's clang
//! front end rejects. This passes every argument through to `zig cc`, swapping that triple for
//! `wasm32-freestanding`. A copy named `zigar` runs `zig ar` instead. The zig executable comes
//! from `$ZIG`.

use std::process::{Command, exit};

fn main() {
    let zig = std::env::var_os("ZIG").unwrap_or_else(|| "zig".into());
    let me = std::env::current_exe().ok();
    let stem = me.as_ref().and_then(|p| p.file_stem()).map(|s| s.to_string_lossy().to_lowercase());
    if stem.as_deref() == Some("zigar") {
        let status = Command::new(&zig).arg("ar").args(std::env::args_os().skip(1)).status();
        exit(status.map(|s| s.code().unwrap_or(1)).unwrap_or_else(|e| {
            eprintln!("zigar: could not run zig: {e}");
            1
        }));
    }
    let mut args: Vec<String> = Vec::new();
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        if a == "-target" || a == "--target" {
            let t = it.next().unwrap_or_default();
            args.push("-target".into());
            args.push(fix(&t));
        } else if let Some(t) = a.strip_prefix("--target=") {
            args.push("-target".into());
            args.push(fix(t));
        } else {
            args.push(a);
        }
    }
    let status = Command::new(zig).arg("cc").args(&args).status();
    match status {
        Ok(s) => exit(s.code().unwrap_or(1)),
        Err(e) => {
            eprintln!("zigcc: could not run zig: {e}");
            exit(1)
        }
    }
}

fn fix(t: &str) -> String {
    if t.starts_with("wasm32-unknown") { "wasm32-freestanding".into() } else { t.into() }
}
