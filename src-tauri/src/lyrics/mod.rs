pub mod cache;
pub mod http;
pub mod lrc;
pub mod lrclib;

use cache::LyricsCache;
pub use lrc::LyricLine;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

/// Default strict duration match tolerance in milliseconds (±2s, matching LRCLIB `/api/get`).
pub const DEFAULT_DURATION_TOLERANCE_MS: u64 = 2_000;
/// Extended tolerance allowed only when both title and artist are exact normalized matches.
pub const EXACT_MATCH_DURATION_TOLERANCE_MS: u64 = 3_000;
/// Default local cache TTL (30 days in milliseconds).
pub const DEFAULT_CACHE_TTL_MS: u64 = 30 * 24 * 60 * 60 * 1_000;

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsQuery {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
}

impl LyricsQuery {
    pub fn validate(&self) -> Result<Self, LyricsError> {
        let title = self.title.trim().to_string();
        let artist = self.artist.trim().to_string();
        if title.is_empty() {
            return Err(LyricsError::InvalidQuery(
                "Track title is required to search for lyrics.".to_string(),
            ));
        }
        if artist.is_empty() {
            return Err(LyricsError::InvalidQuery(
                "Artist name is required to search for lyrics.".to_string(),
            ));
        }
        let album = self
            .album
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let duration_ms = self.duration_ms.filter(|d| *d > 0);

        Ok(Self {
            title,
            artist,
            album,
            duration_ms,
        })
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LyricsKind {
    Synced,
    Plain,
    Instrumental,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSourceInfo {
    pub provider: String,
    pub display_name: String,
    pub record_id: Option<u64>,
    pub source_url: Option<String>,
    pub terms_url: Option<String>,
    pub attribution: String,
    pub license_note: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    pub query: LyricsQuery,
    pub matched_title: String,
    pub matched_artist: String,
    pub matched_album: Option<String>,
    pub matched_duration_ms: Option<u64>,
    pub duration_diff_ms: Option<u64>,
    pub kind: LyricsKind,
    pub lines: Vec<LyricLine>,
    pub plain_lyrics: Option<String>,
    pub synced_lrc: Option<String>,
    pub from_cache: bool,
    pub fetched_at_unix_ms: i64,
    pub source: LyricsSourceInfo,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderMetadata {
    pub id: String,
    pub display_name: String,
    pub terms_url: Option<String>,
    pub license_note: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsProviderStatus {
    pub providers: Vec<ProviderMetadata>,
    pub cache_entries: usize,
    pub cache_path: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LyricsError {
    InvalidQuery(String),
    NotFound(String),
    NoMatchingCandidate(String),
    RateLimited {
        retry_after_secs: Option<u64>,
        message: String,
    },
    HttpStatus {
        status: u16,
        message: String,
    },
    Network(String),
    Parse(String),
    Cache(String),
    Unsupported(String),
}

impl std::fmt::Display for LyricsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidQuery(msg)
            | Self::NotFound(msg)
            | Self::NoMatchingCandidate(msg)
            | Self::Network(msg)
            | Self::Parse(msg)
            | Self::Cache(msg)
            | Self::Unsupported(msg) => f.write_str(msg),
            Self::RateLimited { message, .. } | Self::HttpStatus { message, .. } => {
                f.write_str(message)
            }
        }
    }
}

impl std::error::Error for LyricsError {}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsErrorPayload {
    pub kind: &'static str,
    pub message: String,
    pub retry_after_secs: Option<u64>,
}

impl From<LyricsError> for LyricsErrorPayload {
    fn from(err: LyricsError) -> Self {
        match err {
            LyricsError::InvalidQuery(message) => Self {
                kind: "invalidQuery",
                message,
                retry_after_secs: None,
            },
            LyricsError::NotFound(message) => Self {
                kind: "notFound",
                message,
                retry_after_secs: None,
            },
            LyricsError::NoMatchingCandidate(message) => Self {
                kind: "noMatchingCandidate",
                message,
                retry_after_secs: None,
            },
            LyricsError::RateLimited {
                retry_after_secs,
                message,
            } => Self {
                kind: "rateLimited",
                message,
                retry_after_secs,
            },
            LyricsError::HttpStatus { status, message } => Self {
                kind: "httpStatus",
                message: format!("HTTP {status}: {message}"),
                retry_after_secs: None,
            },
            LyricsError::Network(message) => Self {
                kind: "network",
                message,
                retry_after_secs: None,
            },
            LyricsError::Parse(message) => Self {
                kind: "parse",
                message,
                retry_after_secs: None,
            },
            LyricsError::Cache(message) => Self {
                kind: "cache",
                message,
                retry_after_secs: None,
            },
            LyricsError::Unsupported(message) => Self {
                kind: "unsupported",
                message,
                retry_after_secs: None,
            },
        }
    }
}

/// Provider abstraction for legal, documented lyrics APIs.
pub trait LyricsProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn terms_url(&self) -> Option<&'static str> {
        None
    }
    fn license_note(&self) -> &'static str;
    fn lookup(&self, query: &LyricsQuery) -> Result<LyricsResult, LyricsError>;
}

pub(crate) fn unix_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

/// Normalizes metadata text for comparison and cache keys (lowercases, drops
/// common parenthetical/bracketed edition tags and punctuation).
pub fn normalize_metadata_text(input: &str) -> String {
    let stripped = strip_edition_suffixes(input);
    let mut out = String::with_capacity(stripped.len());
    let mut prev_space = false;

    for ch in stripped.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if (ch.is_whitespace() || matches!(ch, '-' | '_' | '/' | '&' | '+' | '.' | ',' | ':' | ';' | '!' | '?' | '\'' | '’' | '"'))
            && !prev_space
            && !out.is_empty()
        {
            out.push(' ');
            prev_space = true;
        }
    }

    out.trim().to_string()
}

fn strip_edition_suffixes(input: &str) -> String {
    let mut cleaned = input.to_string();

    // Strip trailing "(feat. ...)", "(remastered ...)", "[official video]", etc.
    for (open, close) in [('(', ')'), ('[', ']')] {
        loop {
            let trimmed = cleaned.trim_end();
            if !trimmed.ends_with(close) {
                break;
            }
            let Some(start) = trimmed.rfind(open) else {
                break;
            };
            let inside = trimmed[start + 1..trimmed.len() - 1].to_ascii_lowercase();
            let is_noise = [
                "feat.",
                "feat ",
                "ft.",
                "ft ",
                "with ",
                "remaster",
                "official",
                "audio",
                "video",
                "lyric",
                "lyrics",
                "radio edit",
                "album version",
                "single version",
                "mono",
                "stereo",
                "deluxe",
                "explicit",
                "clean",
            ]
            .iter()
            .any(|kw| inside.contains(kw));
            if is_noise && start > 0 {
                cleaned = trimmed[..start].trim_end().to_string();
            } else {
                break;
            }
        }
    }

    // Also strip trailing " - Remastered ..." or " - 2011 Remaster" style suffixes.
    if let Some(idx) = cleaned.rfind(" - ") {
        let tail = cleaned[idx + 3..].to_ascii_lowercase();
        let is_noise = [
            "remaster",
            "radio edit",
            "album version",
            "single version",
            "explicit",
            "clean",
        ]
        .iter()
        .any(|kw| tail.contains(kw));
        if is_noise && idx > 0 {
            cleaned = cleaned[..idx].trim_end().to_string();
        }
    }

    cleaned
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct MatchValidation {
    pub title_exact: bool,
    pub artist_exact: bool,
    pub title_score: u8,
    pub artist_score: u8,
    pub duration_diff_ms: Option<u64>,
}

/// Validates a candidate's title, artist, and duration against the requested track.
pub fn validate_track_match(
    query: &LyricsQuery,
    candidate_title: &str,
    candidate_artist: &str,
    candidate_duration_ms: Option<u64>,
) -> Option<MatchValidation> {
    let q_title = normalize_metadata_text(&query.title);
    let c_title = normalize_metadata_text(candidate_title);
    if q_title.is_empty() || c_title.is_empty() {
        return None;
    }

    let q_artist = normalize_metadata_text(&query.artist);
    let c_artist = normalize_metadata_text(candidate_artist);
    if q_artist.is_empty() || c_artist.is_empty() {
        return None;
    }

    let title_exact = q_title == c_title;
    let artist_exact = q_artist == c_artist;

    let title_score = similarity_score(&q_title, &c_title);
    let artist_score = similarity_score(&q_artist, &c_artist);

    if title_score < 70 || artist_score < 60 {
        return None;
    }

    let duration_diff_ms = match (query.duration_ms, candidate_duration_ms) {
        (Some(qd), Some(cd)) => {
            let diff = qd.abs_diff(cd);
            let max_allowed = if title_exact && artist_exact {
                EXACT_MATCH_DURATION_TOLERANCE_MS
            } else {
                DEFAULT_DURATION_TOLERANCE_MS
            };
            if diff > max_allowed {
                return None;
            }
            Some(diff)
        }
        _ => None,
    };

    Some(MatchValidation {
        title_exact,
        artist_exact,
        title_score,
        artist_score,
        duration_diff_ms,
    })
}

fn similarity_score(a: &str, b: &str) -> u8 {
    if a == b {
        return 100;
    }
    let a_tokens: Vec<&str> = a.split_whitespace().collect();
    let b_tokens: Vec<&str> = b.split_whitespace().collect();
    if a_tokens.is_empty() || b_tokens.is_empty() {
        return 0;
    }

    let shared = a_tokens
        .iter()
        .filter(|tok| b_tokens.contains(tok))
        .count();
    if shared == 0 {
        return 0;
    }

    let union = a_tokens.len() + b_tokens.len() - shared;
    let jaccard = (shared * 100) / union;
    // Allow primary artist match when one string contains all tokens of the other
    // (e.g., "Artist" vs "Artist feat. Guest").
    let subset_bonus = if a_tokens.iter().all(|tok| b_tokens.contains(tok))
        || b_tokens.iter().all(|tok| a_tokens.contains(tok))
    {
        80
    } else {
        0
    };

    jaccard.max(subset_bonus).min(99) as u8
}

/// Coordinates one or more `LyricsProvider` implementations with a local JSON cache.
pub struct LyricsService {
    providers: Vec<Arc<dyn LyricsProvider>>,
    cache: Mutex<LyricsCache>,
    cache_path: Option<PathBuf>,
}

impl LyricsService {
    pub fn with_default_lrclib(cache_path: Option<PathBuf>) -> Self {
        let provider: Arc<dyn LyricsProvider> = Arc::new(lrclib::LrclibProvider::new());
        Self::new(vec![provider], cache_path, DEFAULT_CACHE_TTL_MS)
    }

    pub fn new(
        providers: Vec<Arc<dyn LyricsProvider>>,
        cache_path: Option<PathBuf>,
        ttl_ms: u64,
    ) -> Self {
        let cache = match &cache_path {
            Some(path) => LyricsCache::load_or_empty(path.clone(), ttl_ms),
            None => LyricsCache::in_memory(ttl_ms),
        };
        Self {
            providers,
            cache: Mutex::new(cache),
            cache_path,
        }
    }

    pub fn lookup(
        &self,
        query: &LyricsQuery,
        force_refresh: bool,
    ) -> Result<LyricsResult, LyricsError> {
        let normalized_query = query.validate()?;
        let now_ms = unix_now_ms();

        if self.providers.is_empty() {
            return Err(LyricsError::Unsupported(
                "No lyrics providers are configured.".to_string(),
            ));
        }

        let mut last_error: Option<LyricsError> = None;

        for provider in &self.providers {
            let cache_key = cache::make_cache_key(provider.id(), &normalized_query);

            if !force_refresh {
                if let Ok(mut guard) = self.cache.lock() {
                    if let Some(mut cached) = guard.get(&cache_key, now_ms) {
                        // Re-validate cached metadata/duration against the caller's query.
                        if validate_track_match(
                            &normalized_query,
                            &cached.matched_title,
                            &cached.matched_artist,
                            cached.matched_duration_ms,
                        )
                        .is_some()
                        {
                            cached.from_cache = true;
                            cached.query = normalized_query;
                            return Ok(cached);
                        }
                    }
                }
            }

            match provider.lookup(&normalized_query) {
                Ok(mut result) => {
                    result.from_cache = false;
                    result.fetched_at_unix_ms = now_ms;
                    if let Ok(mut guard) = self.cache.lock() {
                        guard.put(cache_key, result.clone());
                        if let Err(err) = guard.save() {
                            eprintln!("Could not persist lyrics cache: {err}");
                        }
                    }
                    return Ok(result);
                }
                Err(err) => {
                    // Only continue to another provider on track-miss errors.
                    let try_next = matches!(
                        err,
                        LyricsError::NotFound(_) | LyricsError::NoMatchingCandidate(_)
                    );
                    last_error = Some(err);
                    if !try_next {
                        break;
                    }
                }
            }
        }

        Err(last_error.unwrap_or_else(|| {
            LyricsError::NotFound("No lyrics found for this track.".to_string())
        }))
    }

    pub fn provider_status(&self) -> LyricsProviderStatus {
        let providers = self
            .providers
            .iter()
            .map(|provider| ProviderMetadata {
                id: provider.id().to_string(),
                display_name: provider.display_name().to_string(),
                terms_url: provider.terms_url().map(str::to_string),
                license_note: provider.license_note().to_string(),
            })
            .collect();
        let cache_entries = self.cache.lock().map(|c| c.len()).unwrap_or(0);
        let cache_path = self
            .cache_path
            .as_ref()
            .map(|p| p.to_string_lossy().to_string());
        LyricsProviderStatus {
            providers,
            cache_entries,
            cache_path,
        }
    }

    pub fn clear_cache(&self) -> Result<usize, LyricsError> {
        let mut guard = self
            .cache
            .lock()
            .map_err(|_| LyricsError::Cache("Lyrics cache lock was poisoned.".to_string()))?;
        let removed = guard.clear();
        guard.save()?;
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct StubProvider {
        calls: AtomicUsize,
        result: Mutex<Option<Result<LyricsResult, LyricsError>>>,
    }

    impl LyricsProvider for StubProvider {
        fn id(&self) -> &'static str {
            "stub"
        }
        fn display_name(&self) -> &'static str {
            "Stub Provider"
        }
        fn license_note(&self) -> &'static str {
            "Test only"
        }
        fn lookup(&self, _query: &LyricsQuery) -> Result<LyricsResult, LyricsError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.result
                .lock()
                .unwrap()
                .take()
                .unwrap_or_else(|| Err(LyricsError::NotFound("Missing".into())))
        }
    }

    #[test]
    fn validates_metadata_and_duration_tolerance() {
        let query = LyricsQuery {
            title: "Song Name (Remastered 2009)".into(),
            artist: "The Band".into(),
            album: None,
            duration_ms: Some(200_000),
        };

        assert!(validate_track_match(&query, "Song Name", "The Band", Some(201_500)).is_some());
        assert!(validate_track_match(&query, "Song Name", "The Band", Some(202_800)).is_some());
        assert!(validate_track_match(&query, "Song Name", "The Band", Some(205_000)).is_none());
        assert!(validate_track_match(&query, "Different Song", "The Band", Some(200_000)).is_none());
        assert!(validate_track_match(&query, "Song Name", "Other Artist", Some(200_000)).is_none());
    }

    #[test]
    fn caches_successful_results_only_and_supports_force_refresh() {
        let query = LyricsQuery {
            title: "Track".into(),
            artist: "Artist".into(),
            album: None,
            duration_ms: Some(180_000),
        };
        let ok_result = LyricsResult {
            query: query.clone(),
            matched_title: "Track".into(),
            matched_artist: "Artist".into(),
            matched_album: None,
            matched_duration_ms: Some(180_000),
            duration_diff_ms: Some(0),
            kind: LyricsKind::Plain,
            lines: Vec::new(),
            plain_lyrics: Some("Hello world".into()),
            synced_lrc: None,
            from_cache: false,
            fetched_at_unix_ms: 0,
            source: LyricsSourceInfo {
                provider: "stub".into(),
                display_name: "Stub".into(),
                record_id: Some(1),
                source_url: None,
                terms_url: None,
                attribution: "Stub".into(),
                license_note: "Test".into(),
            },
        };

        let provider = Arc::new(StubProvider {
            calls: AtomicUsize::new(0),
            result: Mutex::new(Some(Err(LyricsError::Network("Offline".into())))),
        });
        let service = LyricsService::new(vec![provider.clone()], None, DEFAULT_CACHE_TTL_MS);

        // Errors must not be cached.
        assert!(matches!(service.lookup(&query, false), Err(LyricsError::Network(_))));
        assert_eq!(service.provider_status().cache_entries, 0);

        // Next call hits provider again and caches success.
        *provider.result.lock().unwrap() = Some(Ok(ok_result.clone()));
        let first = service.lookup(&query, false).unwrap();
        assert!(!first.from_cache);
        assert_eq!(provider.calls.load(Ordering::SeqCst), 2);
        assert_eq!(service.provider_status().cache_entries, 1);

        // Subsequent call comes from cache without invoking provider.
        let cached = service.lookup(&query, false).unwrap();
        assert!(cached.from_cache);
        assert_eq!(provider.calls.load(Ordering::SeqCst), 2);

        // Force refresh bypasses cache.
        *provider.result.lock().unwrap() = Some(Ok(ok_result));
        let refreshed = service.lookup(&query, true).unwrap();
        assert!(!refreshed.from_cache);
        assert_eq!(provider.calls.load(Ordering::SeqCst), 3);
    }
}
