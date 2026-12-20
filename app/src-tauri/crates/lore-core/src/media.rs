//! Serving stored media files safely (shared by the dev bridge and the Tauri `media` scheme).

use crate::text::percent_decode;
use std::path::{Component, Path, PathBuf};

/// Resolves a URL path (percent-encoded, `/`-separated, relative to the media root) to a
/// file inside `root`. Returns None for anything that could escape the root or is not a file.
pub fn resolve(root: &Path, url_path: &str) -> Option<PathBuf> {
    let path = url_path.split(['?', '#']).next().unwrap_or("");
    let decoded = percent_decode(path)?;
    resolve_decoded(root, &decoded)
}

/// Like [`resolve`], but answers `capture/<entity id>/<file name>` from the reader's captures
/// folder (images only) and everything else from the media folder.
pub fn resolve_any(media_root: Option<&Path>, captures_root: &Path, url_path: &str) -> Option<PathBuf> {
    let path = url_path.split(['?', '#']).next().unwrap_or("");
    let decoded = percent_decode(path)?;
    if decoded.trim_start_matches('/').starts_with(crate::captures::URL_PREFIX) {
        let (id, name) = crate::captures::route(&decoded)?;
        return resolve_decoded(captures_root, &format!("{id}/{name}"));
    }
    resolve_decoded(media_root?, &decoded)
}

/// `resolve` for a path that is already percent-decoded.
fn resolve_decoded(root: &Path, decoded: &str) -> Option<PathBuf> {
    let rel = decoded.trim_start_matches('/');
    if rel.is_empty() || rel.contains('\\') || rel.contains('\0') || rel.contains(':') {
        return None;
    }
    let mut out = root.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        let comp = Path::new(part).components().next()?;
        if !matches!(comp, Component::Normal(_)) {
            return None;
        }
        out.push(part);
    }
    // Belt and braces: the canonical file must still sit under the canonical root.
    let root_c = root.canonicalize().ok()?;
    let file_c = out.canonicalize().ok()?;
    if !file_c.starts_with(&root_c) || !file_c.is_file() {
        return None;
    }
    Some(file_c)
}

pub fn content_type(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}
