use super::http::{HttpClient, SystemHttpClient};
use super::lrc::{normalize_plain_lyrics, parse_lrc};
use super::{
    LyricsError, LyricsKind, LyricsProvider, LyricsQuery, LyricsResult, LyricsSourceInfo,
    MatchValidation, normalize_metadata_text, unix_now_ms, validate_track_match,
};
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const LRCLIB_BASE_URL: &str = "https://lrclib.net";
pub const LRCLIB_TERMS_URL: &str = "https://lrclib.net/docs";
pub const LRCLIB_USER_AGENT: &str =
    "FloatingLyrics/0.1.0 (https://github.com/floating-lyrics/floating-lyrics; local desktop app)";
pub const LRCLIB_LICENSE_NOTE: &str =
    "LRCLIB is a crowdsourced public lyrics database. Underlying lyrics copyright remains with the original rights holders; display and reuse are subject to applicable copyright law and LRCLIB API terms.";

/// Polite minimum interval between outbound requests to LRCLIB.
const MIN_REQUEST_SPACING: Duration = Duration::from_millis(250);
/// Default cooldown when LRCLIB replies with HTTP 429 without a parseable Retry-After header.
const DEFAULT_RATE_LIMIT_COOLDOWN_SECS: u64 = 60;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibTrackRecord {
    id: Option<u64>,
    #[serde(default)]
    track_name: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    artist_name: String,
    #[serde(default)]
    album_name: Option<String>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    #[serde(default)]
    plain_lyrics: Option<String>,
    #[serde(default)]
    synced_lyrics: Option<String>,
}

impl LrclibTrackRecord {
    fn title(&self) -> &str {
        self.track_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or(self.name.as_deref())
            .unwrap_or("")
            .trim()
    }

    fn artist(&self) -> &str {
        self.artist_name.trim()
    }

    fn album(&self) -> Option<String> {
        self.album_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    }

    fn duration_ms(&self) -> Option<u64> {
        self.duration
            .filter(|d| d.is_finite() && *d > 0.0)
            .map(|secs| (secs * 1_000.0).round() as u64)
    }
}

struct ThrottleState {
    last_request: Option<Instant>,
    rate_limited_until: Option<Instant>,
}

pub struct LrclibProvider {
    base_url: String,
    user_agent: String,
    http: Arc<dyn HttpClient>,
    throttle: Mutex<ThrottleState>,
}

impl LrclibProvider {
    pub fn new() -> Self {
        Self::with_client(
            LRCLIB_BASE_URL,
            LRCLIB_USER_AGENT,
            Arc::new(SystemHttpClient::new()),
        )
    }

    pub fn with_client(
        base_url: impl Into<String>,
        user_agent: impl Into<String>,
        http: Arc<dyn HttpClient>,
    ) -> Self {
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
            user_agent: user_agent.into(),
            http,
            throttle: Mutex::new(ThrottleState {
                last_request: None,
                rate_limited_until: None,
            }),
        }
    }

    fn build_get_url(&self, query: &LyricsQuery) -> String {
        let mut params = vec![
            ("track_name", query.title.clone()),
            ("artist_name", query.artist.clone()),
        ];
        if let Some(ref album) = query.album {
            params.push(("album_name", album.clone()));
        }
        if let Some(duration_ms) = query.duration_ms {
            let secs = ((duration_ms + 500) / 1_000).max(1);
            params.push(("duration", secs.to_string()));
        }
        format!("{}/api/get?{}", self.base_url, encode_query_params(&params))
    }

    fn build_search_url(&self, query: &LyricsQuery) -> String {
        let params = vec![
            ("track_name", query.title.clone()),
            ("artist_name", query.artist.clone()),
        ];
        format!(
            "{}/api/search?{}",
            self.base_url,
            encode_query_params(&params)
        )
    }

    fn request_json(&self, url: &str) -> Result<Option<String>, LyricsError> {
        let wait_duration = {
            let mut state = self
                .throttle
                .lock()
                .map_err(|_| LyricsError::Network("LRCLIB throttle lock poisoned.".to_string()))?;
            let now = Instant::now();
            if let Some(until) = state.rate_limited_until {
                if until > now {
                    let remaining = until.duration_since(now).as_secs().max(1);
                    return Err(LyricsError::RateLimited {
                        retry_after_secs: Some(remaining),
                        message: format!(
                            "LRCLIB rate limit active. Retry in {remaining}s."
                        ),
                    });
                }
                state.rate_limited_until = None;
            }
            let wait = state
                .last_request
                .and_then(|last| MIN_REQUEST_SPACING.checked_sub(now.duration_since(last)))
                .unwrap_or(Duration::ZERO);
            state.last_request = Some(now + wait);
            wait
        };

        if !wait_duration.is_zero() {
            std::thread::sleep(wait_duration);
        }

        let response = self.http.get(url, &self.user_agent)?;
        match response.status {
            200 => Ok(Some(response.body)),
            404 => Ok(None),
            429 => {
                let secs = response
                    .retry_after_secs
                    .unwrap_or(DEFAULT_RATE_LIMIT_COOLDOWN_SECS);
                if let Ok(mut state) = self.throttle.lock() {
                    state.rate_limited_until = Some(Instant::now() + Duration::from_secs(secs));
                }
                Err(LyricsError::RateLimited {
                    retry_after_secs: response.retry_after_secs,
                    message: format!("LRCLIB rate limited requests (HTTP 429). Retry after {secs}s."),
                })
            }
            status => Err(LyricsError::HttpStatus {
                status,
                message: "LRCLIB returned an unexpected HTTP error.".to_string(),
            }),
        }
    }

    fn convert_record(
        &self,
        query: &LyricsQuery,
        record: LrclibTrackRecord,
    ) -> Option<(LyricsResult, MatchValidation, u32)> {
        let title = record.title();
        let artist = record.artist();
        let candidate_duration_ms = record.duration_ms();
        let validation = validate_track_match(query, title, artist, candidate_duration_ms)?;

        let synced_raw = record
            .synced_lyrics
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let plain_lyrics = record
            .plain_lyrics
            .as_deref()
            .and_then(normalize_plain_lyrics);

        let (kind, lines, synced_lrc) = if let Some(lrc_text) = synced_raw {
            let parsed = parse_lrc(lrc_text);
            if !parsed.lines.is_empty() {
                (LyricsKind::Synced, parsed.lines, Some(lrc_text.to_string()))
            } else if plain_lyrics.is_some() {
                // Fall back to plain lyrics if synced field has no parseable timestamps.
                (LyricsKind::Plain, Vec::new(), None)
            } else {
                return None;
            }
        } else if plain_lyrics.is_some() {
            (LyricsKind::Plain, Vec::new(), None)
        } else if record.instrumental {
            (LyricsKind::Instrumental, Vec::new(), None)
        } else {
            return None;
        };

        let album = record.album();
        let album_exact = match (query.album.as_deref(), album.as_deref()) {
            (Some(qa), Some(ca)) => normalize_metadata_text(qa) == normalize_metadata_text(ca),
            _ => false,
        };

        let kind_bonus: u32 = match kind {
            LyricsKind::Synced => 1_000,
            LyricsKind::Plain => 500,
            LyricsKind::Instrumental => 100,
        };
        let duration_bonus: u32 = match validation.duration_diff_ms {
            Some(diff) => (3_000u64.saturating_sub(diff) / 10) as u32,
            None => 0,
        };
        let score = kind_bonus
            + duration_bonus
            + if validation.title_exact { 120 } else { u32::from(validation.title_score) }
            + if validation.artist_exact { 120 } else { u32::from(validation.artist_score) }
            + if album_exact { 50 } else { 0 };

        let source_url = record
            .id
            .map(|id| format!("{}/api/get/{id}", self.base_url));

        let result = LyricsResult {
            query: query.clone(),
            matched_title: title.to_string(),
            matched_artist: artist.to_string(),
            matched_album: album,
            matched_duration_ms: candidate_duration_ms,
            duration_diff_ms: validation.duration_diff_ms,
            kind,
            lines,
            plain_lyrics,
            synced_lrc,
            from_cache: false,
            fetched_at_unix_ms: unix_now_ms(),
            source: LyricsSourceInfo {
                provider: self.id().to_string(),
                display_name: self.display_name().to_string(),
                record_id: record.id,
                source_url,
                terms_url: Some(LRCLIB_TERMS_URL.to_string()),
                attribution: "Lyrics retrieved from LRCLIB (lrclib.net)".to_string(),
                license_note: LRCLIB_LICENSE_NOTE.to_string(),
            },
        };

        Some((result, validation, score))
    }
}

impl Default for LrclibProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl LyricsProvider for LrclibProvider {
    fn id(&self) -> &'static str {
        "lrclib"
    }

    fn display_name(&self) -> &'static str {
        "LRCLIB"
    }

    fn terms_url(&self) -> Option<&'static str> {
        Some(LRCLIB_TERMS_URL)
    }

    fn license_note(&self) -> &'static str {
        LRCLIB_LICENSE_NOTE
    }

    fn lookup(&self, query: &LyricsQuery) -> Result<LyricsResult, LyricsError> {
        let query = query.validate()?;

        // 1. Try exact lookup via GET /api/get first.
        let get_url = self.build_get_url(&query);
        if let Some(body) = self.request_json(&get_url)? {
            let record: LrclibTrackRecord = serde_json::from_str(&body).map_err(|err| {
                LyricsError::Parse(format!("Invalid JSON from LRCLIB /api/get: {err}"))
            })?;
            if let Some((result, _, _)) = self.convert_record(&query, record) {
                // If /api/get returned plain lyrics only, check /api/search? for a synced
                // match of the exact same track before accepting plain fallback.
                if result.kind == LyricsKind::Synced {
                    return Ok(result);
                }
                let best_fallback = result;
                let search_url = self.build_search_url(&query);
                if let Ok(Some(search_body)) = self.request_json(&search_url) {
                    if let Ok(records) = serde_json::from_str::<Vec<LrclibTrackRecord>>(&search_body)
                    {
                        if let Some((best_synced, _, _)) = records
                            .into_iter()
                            .filter_map(|rec| self.convert_record(&query, rec))
                            .filter(|(res, _, _)| res.kind == LyricsKind::Synced)
                            .max_by_key(|(_, _, score)| *score)
                        {
                            return Ok(best_synced);
                        }
                    }
                }
                return Ok(best_fallback);
            }
        }

        // 2. Fallback to GET /api/search and pick the highest-scoring validated candidate.
        let search_url = self.build_search_url(&query);
        let Some(body) = self.request_json(&search_url)? else {
            return Err(LyricsError::NotFound(format!(
                "No lyrics found on LRCLIB for \"{}\" by \"{}\".",
                query.title, query.artist
            )));
        };

        let records: Vec<LrclibTrackRecord> = serde_json::from_str(&body).map_err(|err| {
            LyricsError::Parse(format!("Invalid JSON from LRCLIB /api/search: {err}"))
        })?;

        if records.is_empty() {
            return Err(LyricsError::NotFound(format!(
                "No lyrics found on LRCLIB for \"{}\" by \"{}\".",
                query.title, query.artist
            )));
        }

        records
            .into_iter()
            .filter_map(|rec| self.convert_record(&query, rec))
            .max_by_key(|(_, _, score)| *score)
            .map(|(result, _, _)| result)
            .ok_or_else(|| {
                LyricsError::NoMatchingCandidate(format!(
                    "LRCLIB returned candidates for \"{}\" by \"{}\", but none matched the track metadata and duration.",
                    query.title, query.artist
                ))
            })
    }
}

fn encode_query_params(params: &[(&str, String)]) -> String {
    params
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn percent_encode(input: &str) -> String {
    let mut encoded = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(&mut encoded, "%{byte:02X}");
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lyrics::http::HttpResponse;
    use std::collections::VecDeque;

    struct MockHttpClient {
        responses: Mutex<VecDeque<Result<HttpResponse, LyricsError>>>,
        urls: Mutex<Vec<String>>,
        user_agents: Mutex<Vec<String>>,
    }

    impl MockHttpClient {
        fn new(responses: Vec<Result<HttpResponse, LyricsError>>) -> Self {
            Self {
                responses: Mutex::new(responses.into()),
                urls: Mutex::new(Vec::new()),
                user_agents: Mutex::new(Vec::new()),
            }
        }
    }

    impl HttpClient for MockHttpClient {
        fn get(&self, url: &str, user_agent: &str) -> Result<HttpResponse, LyricsError> {
            self.urls.lock().unwrap().push(url.to_string());
            self.user_agents.lock().unwrap().push(user_agent.to_string());
            self.responses
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(|| Err(LyricsError::Network("No stub response left".into())))
        }
    }

    #[test]
    fn encodes_query_parameters_safely() {
        let encoded = encode_query_params(&[
            ("track_name", "Rock & Roll!".into()),
            ("artist_name", "AC/DC".into()),
        ]);
        assert_eq!(encoded, "track_name=Rock%20%26%20Roll%21&artist_name=AC%2FDC");
    }

    #[test]
    fn retrieves_synced_lyrics_and_sends_user_agent() {
        let body = r#"{
            "id": 99,
            "trackName": "Test Song",
            "artistName": "Test Artist",
            "albumName": "Test Album",
            "duration": 180.0,
            "instrumental": false,
            "plainLyrics": "Line one\nLine two",
            "syncedLyrics": "[00:05.00]Line one\n[00:12.50]Line two"
        }"#;
        let http = Arc::new(MockHttpClient::new(vec![Ok(HttpResponse {
            status: 200,
            body: body.into(),
            retry_after_secs: None,
        })]));
        let provider = LrclibProvider::with_client(LRCLIB_BASE_URL, LRCLIB_USER_AGENT, http.clone());

        let result = provider
            .lookup(&LyricsQuery {
                title: "Test Song".into(),
                artist: "Test Artist".into(),
                album: Some("Test Album".into()),
                duration_ms: Some(180_400),
            })
            .unwrap();

        assert_eq!(result.kind, LyricsKind::Synced);
        assert_eq!(result.lines.len(), 2);
        assert_eq!(result.lines[1].timestamp_ms, 12_500);
        assert_eq!(result.source.record_id, Some(99));
        assert_eq!(http.user_agents.lock().unwrap()[0], LRCLIB_USER_AGENT);
    }

    #[test]
    fn falls_back_to_plain_lyrics_when_synced_missing_or_invalid() {
        let get_body = r#"{
            "id": 12,
            "trackName": "Plain Song",
            "artistName": "Plain Artist",
            "duration": 200.0,
            "instrumental": false,
            "plainLyrics": "Only plain words here",
            "syncedLyrics": "not valid timestamps"
        }"#;
        let http = Arc::new(MockHttpClient::new(vec![
            Ok(HttpResponse {
                status: 200,
                body: get_body.into(),
                retry_after_secs: None,
            }),
            Ok(HttpResponse {
                status: 200,
                body: "[]".into(),
                retry_after_secs: None,
            }),
        ]));
        let provider = LrclibProvider::with_client(LRCLIB_BASE_URL, LRCLIB_USER_AGENT, http);

        let result = provider
            .lookup(&LyricsQuery {
                title: "Plain Song".into(),
                artist: "Plain Artist".into(),
                album: None,
                duration_ms: Some(200_000),
            })
            .unwrap();

        assert_eq!(result.kind, LyricsKind::Plain);
        assert!(result.lines.is_empty());
        assert_eq!(result.plain_lyrics.as_deref(), Some("Only plain words here"));
    }

    #[test]
    fn rejects_mismatched_duration_in_search_results() {
        let search_body = r#"[
            {
                "id": 1,
                "trackName": "Song",
                "artistName": "Artist",
                "duration": 240.0,
                "plainLyrics": "Extended mix lyrics",
                "syncedLyrics": "[00:01.00]Extended"
            }
        ]"#;
        let http = Arc::new(MockHttpClient::new(vec![
            Ok(HttpResponse {
                status: 404,
                body: String::new(),
                retry_after_secs: None,
            }),
            Ok(HttpResponse {
                status: 200,
                body: search_body.into(),
                retry_after_secs: None,
            }),
        ]));
        let provider = LrclibProvider::with_client(LRCLIB_BASE_URL, LRCLIB_USER_AGENT, http);

        let err = provider
            .lookup(&LyricsQuery {
                title: "Song".into(),
                artist: "Artist".into(),
                album: None,
                duration_ms: Some(180_000),
            })
            .unwrap_err();

        assert!(matches!(err, LyricsError::NoMatchingCandidate(_)));
    }

    #[test]
    fn honors_429_rate_limit_and_avoids_subsequent_calls() {
        let http = Arc::new(MockHttpClient::new(vec![Ok(HttpResponse {
            status: 429,
            body: String::new(),
            retry_after_secs: Some(30),
        })]));
        let provider = LrclibProvider::with_client(LRCLIB_BASE_URL, LRCLIB_USER_AGENT, http.clone());
        let query = LyricsQuery {
            title: "Song".into(),
            artist: "Artist".into(),
            album: None,
            duration_ms: None,
        };

        let first = provider.lookup(&query).unwrap_err();
        assert!(matches!(first, LyricsError::RateLimited { retry_after_secs: Some(30), .. }));

        // Second call is short-circuited locally without touching HttpClient again.
        let second = provider.lookup(&query).unwrap_err();
        assert!(matches!(second, LyricsError::RateLimited { .. }));
        assert_eq!(http.urls.lock().unwrap().len(), 1);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires outbound HTTPS access to lrclib.net"]
    fn fetches_real_lyrics_from_lrclib() {
        let provider = LrclibProvider::new();
        let result = provider
            .lookup(&LyricsQuery {
                title: "Never Gonna Give You Up".into(),
                artist: "Rick Astley".into(),
                album: Some("Whenever You Need Somebody".into()),
                duration_ms: Some(213_000),
            })
            .expect("LRCLIB lookup should succeed");
        assert!(matches!(result.kind, LyricsKind::Synced | LyricsKind::Plain));
        assert!(result.source.provider == "lrclib");
        println!(
            "LRCLIB live match: {:?} — {} by {} ({:?}ms), kind={:?}, lines={}, plain_len={}",
            result.source.record_id,
            result.matched_title,
            result.matched_artist,
            result.matched_duration_ms,
            result.kind,
            result.lines.len(),
            result.plain_lyrics.as_deref().map(str::len).unwrap_or(0)
        );
    }
}
