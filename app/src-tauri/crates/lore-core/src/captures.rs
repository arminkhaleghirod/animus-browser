//! The reader's own screenshots: image files kept in `<captures folder>/<entity id>/`.

use crate::error::{CoreError, CoreResult};
use crate::model::{CaptureFile, CaptureList};
use std::path::{Path, PathBuf};

/// Image types that count as captures.
const EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp"];

/// URL prefix (inside the media scheme and the bridge's `/media/`) for capture files.
pub const URL_PREFIX: &str = "capture/";

/// Entity ids are letters, digits and hyphens only (so a folder name can never escape the root).
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub fn is_image(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// `<Documents>/Animus Browser/Captures`, where `documents` is the user's Documents folder
/// (the host passes the real one; without it, `<home>/Documents`).
pub fn default_root(documents: Option<&Path>) -> PathBuf {
    let docs = documents.map(Path::to_path_buf).unwrap_or_else(|| {
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
        home.unwrap_or_default().join("Documents")
    });
    docs.join("Animus Browser").join("Captures")
}

/// Picks the captures root: the `ANIMUS_CAPTURES_DIR` variable, then the `capturesDir` user
/// setting, then the default.
pub fn pick_root(env: Option<std::ffi::OsString>, setting: Option<String>, documents: Option<&Path>) -> PathBuf {
    if let Some(p) = env.filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    if let Some(s) = setting.filter(|s| !s.trim().is_empty()) {
        return PathBuf::from(s);
    }
    default_root(documents)
}

/// Lists the images for one entry. A missing folder is an empty list.
pub fn list(root: &Path, entity_id: &str) -> CoreResult<CaptureList> {
    if !valid_id(entity_id) {
        return Err(CoreError::bad("captures.list", "entityId may contain only letters, digits and hyphens"));
    }
    let folder = std::path::absolute(root.join(entity_id)).unwrap_or_else(|_| root.join(entity_id));
    let mut names: Vec<String> = Vec::new();
    if let Ok(dir) = std::fs::read_dir(&folder) {
        for entry in dir.flatten() {
            let Ok(name) = entry.file_name().into_string() else { continue };
            if is_image(&name) && entry.path().is_file() {
                names.push(name);
            }
        }
    }
    names.sort_by_cached_key(|n| (n.to_lowercase(), n.clone()));
    let files = names
        .into_iter()
        .map(|name| CaptureFile { path: format!("{URL_PREFIX}{entity_id}/{name}"), name })
        .collect();
    Ok(CaptureList { folder: folder.display().to_string(), files })
}

/// If `rel` (a decoded media path) names a capture, `<entity id>/<file name>` with both parts
/// checked; the entity id must be valid and the file an image.
pub fn route(rel: &str) -> Option<(&str, &str)> {
    let rest = rel.trim_start_matches('/').strip_prefix(URL_PREFIX)?;
    let (id, name) = rest.split_once('/')?;
    (valid_id(id) && !name.contains('/') && is_image(name)).then_some((id, name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(valid_id("ezio-auditore-da-firenze"));
        assert!(!valid_id(""));
        for bad in ["..", "a/b", "a\\b", "a.b", "a b", "é", "a:b", "a%2e"] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn routes() {
        assert_eq!(route("capture/ezio/a.png"), Some(("ezio", "a.png")));
        assert_eq!(route("/capture/ezio/a b.JPG"), Some(("ezio", "a b.JPG")));
        assert_eq!(route("capture/ezio/a.txt"), None);
        assert_eq!(route("capture/../a.png"), None);
        assert_eq!(route("capture/ezio/sub/a.png"), None);
        assert_eq!(route("corvin/portrait.png"), None);
    }
}
