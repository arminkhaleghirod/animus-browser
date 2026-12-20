// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `--lore-mcp --db <lore.db>`: the assistant's Claude Code process starts this executable as
    // its lore MCP server. Serve stdio and exit without ever opening a window.
    let args: Vec<String> = std::env::args().collect();
    if lore_core::mcp::requested(&args) {
        std::process::exit(lore_core::mcp::run_from_args(&args, None));
    }
    animus_browser_lib::run()
}
