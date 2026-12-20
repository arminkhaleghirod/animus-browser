//! Text helpers: name folding, LIKE escaping, safe FTS5 query building, percent decoding.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Folds text the way `alias.norm` is stored: NFKD, combining marks dropped, lowercased,
/// whitespace trimmed and collapsed to single spaces.
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut pending_space = false;
    for c in s.nfkd() {
        if is_combining_mark(c) {
            continue;
        }
        if c.is_whitespace() {
            pending_space = !out.is_empty();
            continue;
        }
        if pending_space {
            out.push(' ');
            pending_space = false;
        }
        out.extend(c.to_lowercase());
    }
    out
}

/// Escapes `%`, `_` and `\` for a LIKE pattern that uses `ESCAPE '\'`.
pub fn like_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 4);
    for c in s.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Builds an FTS5 MATCH expression from arbitrary user text. Every term is quoted, the
/// last one is a prefix match, and all terms must match. Returns None when the text has
/// nothing searchable (empty, whitespace, punctuation or emoji only).
pub fn fts_query(q: &str) -> Option<String> {
    let terms = fts_terms(q);
    if terms.is_empty() {
        return None;
    }
    let last = terms.len() - 1;
    let parts: Vec<String> = terms
        .iter()
        .enumerate()
        .map(|(i, t)| {
            // Terms hold only letters, digits and marks, so no quote can appear inside.
            if i == last { format!("\"{t}\"*") } else { format!("\"{t}\"") }
        })
        .collect();
    Some(parts.join(" "))
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || is_combining_mark(c)
}

/// The search terms in user text: runs of letters, digits and marks (as the unicode61
/// tokenizer sees them), at most 16, each at most 64 characters.
pub fn fts_terms(q: &str) -> Vec<String> {
    const MAX_TERMS: usize = 16;
    const MAX_TERM_CHARS: usize = 64;
    let nfc: String = q.nfc().collect();
    nfc.split(|c: char| !is_word_char(c))
        .filter(|t| t.chars().any(char::is_alphanumeric))
        .take(MAX_TERMS)
        .map(|t| t.chars().take(MAX_TERM_CHARS).collect())
        .collect()
}

/// Cuts a snippet of about `max_words` words from the best of `cols` (the column that
/// matches the most distinct terms; ties go to the later, longer column), with matched
/// words wrapped in U+0001 and U+0002 and "…" where text was cut. The last term matches
/// as a prefix, like the query.
pub fn snippet(cols: &[Option<String>], terms: &[String], max_words: usize) -> String {
    let folded: Vec<String> = terms.iter().map(|t| fold(t)).collect();
    let last = folded.len().saturating_sub(1);
    let matches = |w: &str| -> Option<usize> {
        let fw = fold(w);
        folded.iter().enumerate().position(|(i, t)| if i == last { fw.starts_with(t.as_str()) } else { fw == *t })
    };

    struct Word {
        start: usize,
        end: usize,
        hit: bool,
    }
    let split = |text: &str| -> (Vec<Word>, usize) {
        let mut words = Vec::new();
        let mut seen = vec![false; folded.len()];
        let mut start: Option<usize> = None;
        let mut push = |s: usize, e: usize, words: &mut Vec<Word>| {
            let m = matches(&text[s..e]);
            if let Some(i) = m {
                seen[i] = true;
            }
            words.push(Word { start: s, end: e, hit: m.is_some() });
        };
        for (i, c) in text.char_indices() {
            match (is_word_char(c), start) {
                (true, None) => start = Some(i),
                (false, Some(s)) => {
                    push(s, i, &mut words);
                    start = None;
                }
                _ => {}
            }
        }
        if let Some(s) = start {
            push(s, text.len(), &mut words);
        }
        let distinct = seen.iter().filter(|x| **x).count();
        (words, distinct)
    };

    let mut best: Option<(usize, &str, Vec<Word>)> = None;
    let mut fallback: Option<&str> = None;
    for text in cols.iter().flatten().map(String::as_str).filter(|t| !t.trim().is_empty()) {
        if fallback.is_none() || text.len() > fallback.unwrap_or("").len() {
            fallback = Some(text);
        }
        let (words, score) = split(text);
        if score > 0 && best.as_ref().is_none_or(|b| score >= b.0) {
            best = Some((score, text, words));
        }
    }
    let (text, words) = match best {
        Some((_, t, w)) => (t, w),
        None => match fallback {
            Some(t) => (t, split(t).0),
            None => return String::new(),
        },
    };
    if words.is_empty() {
        return text.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    let first = words.iter().position(|w| w.hit).unwrap_or(0);
    let max_words = max_words.max(1);
    let mut start = first.saturating_sub(max_words / 4);
    let end = (start + max_words).min(words.len());
    start = end.saturating_sub(max_words).min(start);

    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    let mut pos = words[start].start;
    for w in &words[start..end] {
        out.push_str(&text[pos..w.start]);
        if w.hit {
            out.push('\u{1}');
            out.push_str(&text[w.start..w.end]);
            out.push('\u{2}');
        } else {
            out.push_str(&text[w.start..w.end]);
        }
        pos = w.end;
    }
    if end < words.len() {
        out.push('…');
    } else {
        out.push_str(&text[pos..]);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Decodes %XX escapes in a URL path. Returns None for malformed escapes or invalid UTF-8.
pub fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            let hex = std::str::from_utf8(hex).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_diacritics_and_case() {
        assert_eq!(fold("  Élodie   VARENNE "), "elodie varenne");
        assert_eq!(fold("Ça va"), "ca va");
    }

    #[test]
    fn fts_query_is_safe() {
        assert_eq!(fts_query("   "), None);
        assert_eq!(fts_query("\"\" * NEAR( ) 🔥"), Some("\"NEAR\"*".to_string()));
        assert_eq!(fts_query("ezio aud"), Some("\"ezio\" \"aud\"*".to_string()));
        assert_eq!(fts_query("O'Brien"), Some("\"O\" \"Brien\"*".to_string()));
        let long = "a".repeat(500);
        assert!(fts_query(&long).unwrap().len() < 80);
    }

    #[test]
    fn snippet_marks_words() {
        let cols = [Some("Corvin Ashgrove".to_string()), None, None, Some("He met Élodie, then Corvin left.".to_string())];
        let terms = fts_terms("elodie cor");
        assert_eq!(snippet(&cols, &terms, 16), "He met \u{1}Élodie\u{2}, then \u{1}Corvin\u{2} left.");
        let long = Some((0..40).map(|i| format!("w{i}")).collect::<Vec<_>>().join(" ") + " target end");
        let s = snippet(&[long], &fts_terms("target"), 8);
        assert!(s.starts_with('…') && s.contains("\u{1}target\u{2}"), "{s}");
    }

    #[test]
    fn like_escape_works() {
        assert_eq!(like_escape("50%_a\\"), "50\\%\\_a\\\\");
    }

    #[test]
    fn percent_decode_works() {
        assert_eq!(percent_decode("a%20b").as_deref(), Some("a b"));
        assert_eq!(percent_decode("a%2"), None);
    }
}
