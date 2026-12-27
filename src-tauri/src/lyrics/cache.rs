use super::{LyricsError, LyricsQuery, LyricsResult, normalize_metadata_text};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

const CACHE_VERSION: u32 = 1;
const MAX_CACHE_ENTRIES: usize = 500;

#[derive(Clone, Debug, Serialize, Deserialize)]
struct CacheFile {
    version: u32,
    entries: HashMap<String, LyricsResult>,
}

impl Default for CacheFile {
    fn default() -> Self {
        Self {
            version: CACHE_VERSION,
            entries: HashMap::new(),
        }
    }
}

pub fn make_cache_key(provider_id: &str, query: &LyricsQuery) -> String {
    let title = normalize_metadata_text(&query.title);
    let artist = normalize_metadata_text(&query.artist);
    let duration_bucket = match query.duration_ms {
        // 2-second bucket aligns with LRCLIB's ±2s duration matching window.
        Some(ms) => ((ms + 1_000) / 2_000).to_string(),
        None => "any".to_string(),
    };
    format!("{provider_id}::{artist}::{title}::{duration_bucket}")
}

pub struct LyricsCache {
    path: Option<PathBuf>,
    ttl_ms: u64,
    data: CacheFile,
}

impl LyricsCache {
    pub fn in_memory(ttl_ms: u64) -> Self {
        Self {
            path: None,
            ttl_ms,
            data: CacheFile::default(),
        }
    }

    pub fn load_or_empty(path: PathBuf, ttl_ms: u64) -> Self {
        let contents = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Self {
                    path: Some(path),
                    ttl_ms,
                    data: CacheFile::default(),
                };
            }
            Err(_) => {
                return Self {
                    path: Some(path),
                    ttl_ms,
                    data: CacheFile::default(),
                };
            }
        };

        let parsed = serde_json::from_str::<CacheFile>(&contents)
            .ok()
            .filter(|file| file.version == CACHE_VERSION)
            .unwrap_or_default();

        Self {
            path: Some(path),
            ttl_ms,
            data: parsed,
        }
    }

    pub fn get(&mut self, key: &str, now_unix_ms: i64) -> Option<LyricsResult> {
        let entry = self.data.entries.get(key)?;
        let age_ms = now_unix_ms.saturating_sub(entry.fetched_at_unix_ms);
        if age_ms < 0 || age_ms as u64 > self.ttl_ms {
            self.data.entries.remove(key);
            return None;
        }
        Some(entry.clone())
    }

    pub fn put(&mut self, key: String, value: LyricsResult) {
        self.data.entries.insert(key, value);
        if self.data.entries.len() > MAX_CACHE_ENTRIES {
            let overflow = self.data.entries.len() - MAX_CACHE_ENTRIES;
            let mut oldest: Vec<(String, i64)> = self
                .data
                .entries
                .iter()
                .map(|(k, v)| (k.clone(), v.fetched_at_unix_ms))
                .collect();
            oldest.sort_by_key(|(_, ts)| *ts);
            for (k, _) in oldest.into_iter().take(overflow) {
                self.data.entries.remove(&k);
            }
        }
    }

    pub fn len(&self) -> usize {
        self.data.entries.len()
    }

    pub fn clear(&mut self) -> usize {
        let removed = self.data.entries.len();
        self.data.entries.clear();
        removed
    }

    pub fn save(&self) -> Result<(), LyricsError> {
        let Some(ref path) = self.path else {
            return Ok(());
        };
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)
                .map_err(|err| LyricsError::Cache(format!("Could not create cache dir: {err}")))?;
        }

        let bytes = serde_json::to_vec(&self.data)
            .map_err(|err| LyricsError::Cache(format!("Could not serialize lyrics cache: {err}")))?;
        let tmp_path = path.with_extension("json.tmp");
        fs::write(&tmp_path, bytes)
            .map_err(|err| LyricsError::Cache(format!("Could not write lyrics cache: {err}")))?;
        if let Err(err) = fs::rename(&tmp_path, path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(LyricsError::Cache(format!(
                "Could not finalize lyrics cache save: {err}"
            )));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lyrics::{LyricsKind, LyricsSourceInfo};

    fn sample_result(fetched_at_unix_ms: i64) -> LyricsResult {
        LyricsResult {
            query: LyricsQuery {
                title: "Poppies Lane Memory".into(),
                artist: "Slank".into(),
                album: Some("Tujuh".into()),
                duration_ms: Some(389_101),
            },
            matched_title: "Poppies Lane Memory".into(),
            matched_artist: "Slank".into(),
            matched_album: Some("Tujuh".into()),
            matched_duration_ms: Some(389_000),
            duration_diff_ms: Some(101),
            kind: LyricsKind::Plain,
            lines: Vec::new(),
            plain_lyrics: Some("Sample line".into()),
            synced_lrc: None,
            from_cache: false,
            fetched_at_unix_ms,
            source: LyricsSourceInfo {
                provider: "lrclib".into(),
                display_name: "LRCLIB".into(),
                record_id: Some(42),
                source_url: Some("https://lrclib.net/api/get/42".into()),
                terms_url: Some("https://lrclib.net/docs".into()),
                attribution: "Lyrics provided by LRCLIB".into(),
                license_note: "Copyright belongs to original rights holders.".into(),
            },
        }
    }

    #[test]
    fn persists_cache_and_expires_old_entries() {
        let dir = std::env::temp_dir().join(format!(
            "floating-lyrics-cache-test-{}",
            std::process::id()
        ));
        let path = dir.join("lyrics-cache.json");
        let _ = fs::remove_dir_all(&dir);

        let key = make_cache_key("lrclib", &sample_result(10_000).query);
        let mut cache = LyricsCache::load_or_empty(path.clone(), 5_000);
        cache.put(key.clone(), sample_result(10_000));
        cache.save().unwrap();

        let mut reloaded = LyricsCache::load_or_empty(path.clone(), 5_000);
        assert!(reloaded.get(&key, 12_000).is_some());
        assert!(reloaded.get(&key, 20_000).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recovers_gracefully_from_corrupt_cache_file() {
        let dir = std::env::temp_dir().join(format!(
            "floating-lyrics-cache-corrupt-{}",
            std::process::id()
        ));
        let path = dir.join("lyrics-cache.json");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, "{not valid json").unwrap();

        let cache = LyricsCache::load_or_empty(path.clone(), 60_000);
        assert_eq!(cache.len(), 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
