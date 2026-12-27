use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};

/// Offset between Windows FILETIME/WinRT DateTime epoch (1601-01-01T00:00:00Z)
/// and Unix epoch (1970-01-01T00:00:00Z), measured in 100-nanosecond ticks.
#[cfg(any(windows, test))]
const WINDOWS_TO_UNIX_EPOCH_TICKS: i64 = 116_444_736_000_000_000;
#[cfg(any(windows, test))]
const TICKS_PER_MS: i64 = 10_000;
#[cfg(any(windows, test))]
const SEEK_THRESHOLD_PLAYING_MS: u64 = 1_500;
#[cfg(any(windows, test))]
const SEEK_THRESHOLD_PAUSED_MS: u64 = 500;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackStatus {
    Closed,
    Opened,
    Changing,
    Stopped,
    Playing,
    Paused,
    #[default]
    Unknown,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Music,
    Video,
    Image,
    #[default]
    Unknown,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionInfo {
    pub id: String,
    pub source_app_id: String,
    pub display_name: String,
    pub is_current: bool,
    pub playback_status: PlaybackStatus,
    pub media_type: MediaKind,
    pub is_compatible: bool,
    pub title: String,
    pub artist: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSnapshot {
    pub source_id: String,
    pub source_name: String,
    pub source_app_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: Option<u64>,
    pub position_ms: u64,
    pub position_anchor_ms: u64,
    pub last_updated_time_ms: Option<i64>,
    pub playback_rate: f64,
    pub playback_status: PlaybackStatus,
    pub media_type: MediaKind,
    pub can_seek: bool,
    pub is_playing: bool,
    pub is_fallback: bool,
    pub sequence: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStatePayload {
    pub supported: bool,
    pub available: bool,
    pub error: Option<String>,
    pub selected_source_id: Option<String>,
    pub active_source_id: Option<String>,
    pub sessions: Vec<MediaSessionInfo>,
    pub track: Option<TrackSnapshot>,
    pub last_event: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaControlAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
}

impl MediaControlAction {
    fn label(self) -> &'static str {
        match self {
            Self::Play => "Play",
            Self::Pause => "Pause",
            Self::Toggle => "Play/Pause toggle",
            Self::Next => "Next track",
            Self::Previous => "Previous track",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaControlResult {
    pub action: MediaControlAction,
    pub source_id: String,
    pub source_name: String,
    /// Windows accepted the request; this does not confirm the playback state changed.
    pub accepted: bool,
}

/// Shared handle to the latest media snapshot.
pub type SharedMediaState = Arc<Mutex<MediaStatePayload>>;

#[cfg(any(windows, test))]
fn unix_now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

#[cfg(any(windows, test))]
fn filetime_ticks_to_unix_ms(universal_time_ticks: i64) -> Option<i64> {
    if universal_time_ticks <= WINDOWS_TO_UNIX_EPOCH_TICKS {
        return None;
    }
    Some((universal_time_ticks - WINDOWS_TO_UNIX_EPOCH_TICKS) / TICKS_PER_MS)
}

#[cfg(any(windows, test))]
fn duration_ms_from_ticks(start_ticks: i64, end_ticks: i64) -> Option<u64> {
    if end_ticks > start_ticks {
        Some(((end_ticks - start_ticks) / TICKS_PER_MS) as u64)
    } else {
        None
    }
}

#[cfg(any(windows, test))]
fn anchor_position_ms_from_ticks(start_ticks: i64, position_ticks: i64, duration_ms: Option<u64>) -> u64 {
    let raw_ms = ((position_ticks.saturating_sub(start_ticks)).max(0) / TICKS_PER_MS) as u64;
    match duration_ms {
        Some(duration) => raw_ms.min(duration),
        None => raw_ms,
    }
}

#[cfg(any(windows, test))]
fn sanitize_playback_rate(rate: Option<f64>) -> f64 {
    match rate {
        Some(r) if r.is_finite() && r > 0.0 && r <= 16.0 => r,
        _ => 1.0,
    }
}

#[cfg(any(windows, test))]
fn compute_position_ms(
    position_anchor_ms: u64,
    last_updated_time_ms: Option<i64>,
    duration_ms: Option<u64>,
    playback_status: PlaybackStatus,
    playback_rate: f64,
    now_unix_ms: i64,
) -> u64 {
    let extrapolated = if playback_status == PlaybackStatus::Playing {
        if let Some(updated_ms) = last_updated_time_ms {
            let elapsed_ms = now_unix_ms.saturating_sub(updated_ms);
            if elapsed_ms > 0 {
                let rate = sanitize_playback_rate(Some(playback_rate));
                let delta = (elapsed_ms as f64 * rate).round() as u64;
                position_anchor_ms.saturating_add(delta)
            } else {
                position_anchor_ms
            }
        } else {
            position_anchor_ms
        }
    } else {
        position_anchor_ms
    };

    match duration_ms {
        Some(duration) => extrapolated.min(duration),
        None => extrapolated,
    }
}

#[cfg(any(windows, test))]
fn is_session_compatible(
    status: PlaybackStatus,
    media_type: MediaKind,
    title: &str,
    artist: &str,
) -> bool {
    if status == PlaybackStatus::Closed || media_type == MediaKind::Image {
        return false;
    }
    if status == PlaybackStatus::Stopped
        && media_type == MediaKind::Unknown
        && title.trim().is_empty()
        && artist.trim().is_empty()
    {
        return false;
    }
    true
}

#[cfg(any(windows, test))]
fn detect_seek(prev: &TrackSnapshot, next_anchor_ms: u64, next_updated_ms: Option<i64>, next_status: PlaybackStatus) -> bool {
    if prev.playback_status == PlaybackStatus::Playing && next_status == PlaybackStatus::Playing {
        let eval_time = next_updated_ms.unwrap_or_else(unix_now_ms);
        let expected = compute_position_ms(
            prev.position_anchor_ms,
            prev.last_updated_time_ms,
            prev.duration_ms,
            prev.playback_status,
            prev.playback_rate,
            eval_time,
        );
        let diff = next_anchor_ms.abs_diff(expected);
        diff > SEEK_THRESHOLD_PLAYING_MS
    } else {
        let diff = next_anchor_ms.abs_diff(prev.position_anchor_ms);
        diff >= SEEK_THRESHOLD_PAUSED_MS
    }
}

#[cfg(any(windows, test))]
fn classify_transition(prev: Option<&TrackSnapshot>, next: &TrackSnapshot, reason: &str) -> String {
    if reason == "source-selected" || reason == "session-closed" {
        return reason.to_string();
    }
    let Some(prev) = prev else {
        return if reason == "initial" {
            "initial".to_string()
        } else {
            "session-opened".to_string()
        };
    };

    if prev.source_id != next.source_id {
        return if reason == "sessions-changed" || reason == "current-session-changed" {
            reason.to_string()
        } else {
            "source-changed".to_string()
        };
    }

    if prev.title != next.title || prev.artist != next.artist || prev.album != next.album {
        return "track-changed".to_string();
    }

    if prev.playback_status != next.playback_status {
        return match (prev.playback_status, next.playback_status) {
            (_, PlaybackStatus::Paused) => "paused".to_string(),
            (PlaybackStatus::Paused | PlaybackStatus::Stopped | PlaybackStatus::Opened | PlaybackStatus::Changing, PlaybackStatus::Playing) => {
                "resumed".to_string()
            }
            (_, PlaybackStatus::Stopped) => "stopped".to_string(),
            (_, PlaybackStatus::Closed) => "session-closed".to_string(),
            _ => "playback-changed".to_string(),
        };
    }

    if detect_seek(prev, next.position_anchor_ms, next.last_updated_time_ms, next.playback_status) {
        return "seeked".to_string();
    }

    reason.to_string()
}

#[cfg(any(windows, test))]
fn format_app_display_name(aumid: &str) -> String {
    let trimmed = aumid.trim();
    if trimmed.is_empty() {
        return "Unknown source".to_string();
    }

    let lower = trimmed.to_ascii_lowercase();
    let known: &[(&str, &str)] = &[
        ("spotifyab.spotifymusic", "Spotify"),
        ("spotify.exe", "Spotify"),
        ("spotify", "Spotify"),
        ("applemusic", "Apple Music"),
        ("itunes", "iTunes"),
        ("chrome", "Google Chrome"),
        ("msedge", "Microsoft Edge"),
        ("firefox", "Mozilla Firefox"),
        ("opera", "Opera"),
        ("brave", "Brave"),
        ("vivaldi", "Vivaldi"),
        ("zunemusic", "Windows Media Player"),
        ("mediaplayer", "Windows Media Player"),
        ("vlc", "VLC"),
        ("musicbee", "MusicBee"),
        ("foobar2000", "foobar2000"),
        ("tidal", "TIDAL"),
        ("deezer", "Deezer"),
        ("amazonmusic", "Amazon Music"),
        ("soundcloud", "SoundCloud"),
        ("youtubemusic", "YouTube Music"),
        ("ytmusic", "YouTube Music"),
        ("discord", "Discord"),
        ("telegram", "Telegram"),
        ("netflix", "Netflix"),
        ("primevideo", "Prime Video"),
        ("mpv", "mpv"),
        ("potplayer", "PotPlayer"),
        ("aimp", "AIMP"),
    ];

    for (needle, label) in known {
        if lower.contains(needle) {
            return (*label).to_string();
        }
    }

    // Strip UWP package entry suffix (e.g., "Vendor.App_12345abcde!App")
    let base = trimmed.split('!').next().unwrap_or(trimmed);
    let base = base.split('_').next().unwrap_or(base);
    let base = base.rsplit(['\\', '/']).next().unwrap_or(base);
    let base = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".EXE"))
        .unwrap_or(base);
    let candidate = if base.contains('.') {
        base.rsplit('.').next().unwrap_or(base)
    } else {
        base
    };

    let cleaned = candidate.trim();
    if cleaned.is_empty() {
        trimmed.to_string()
    } else {
        cleaned.to_string()
    }
}

#[cfg(any(windows, test))]
fn assign_unique_session_ids(aumids: &[String]) -> Vec<String> {
    use std::collections::HashMap;
    let mut counts: HashMap<String, usize> = HashMap::new();
    aumids
        .iter()
        .map(|aumid| {
            let entry = counts.entry(aumid.clone()).or_insert(0);
            *entry += 1;
            if *entry == 1 {
                aumid.clone()
            } else {
                format!("{aumid}#{entry}")
            }
        })
        .collect()
}

#[cfg(any(windows, test))]
fn pick_active_session_index(
    sessions: &[MediaSessionInfo],
    selected_source_id: Option<&str>,
) -> (Option<usize>, bool, bool) {
    // Returns (index, is_fallback, selected_missing)
    if let Some(selected) = selected_source_id {
        if let Some(idx) = sessions.iter().position(|s| s.id == selected && s.is_compatible) {
            return (Some(idx), false, false);
        }
        // Selected source disappeared or is no longer compatible -> fall back to auto.
        let fallback = pick_auto_session_index(sessions);
        return (fallback, true, true);
    }

    (pick_auto_session_index(sessions), true, false)
}

#[cfg(any(windows, test))]
fn pick_auto_session_index(sessions: &[MediaSessionInfo]) -> Option<usize> {
    // 1. Prefer Windows current session if compatible.
    if let Some(idx) = sessions.iter().position(|s| s.is_compatible && s.is_current) {
        return Some(idx);
    }
    // 2. Otherwise prefer any compatible actively playing session.
    if let Some(idx) = sessions
        .iter()
        .position(|s| s.is_compatible && s.playback_status == PlaybackStatus::Playing)
    {
        return Some(idx);
    }
    // 3. Otherwise prefer a compatible paused session with metadata.
    if let Some(idx) = sessions.iter().position(|s| {
        s.is_compatible
            && s.playback_status == PlaybackStatus::Paused
            && (!s.title.trim().is_empty() || !s.artist.trim().is_empty())
    }) {
        return Some(idx);
    }
    // 4. Otherwise any compatible session.
    sessions.iter().position(|s| s.is_compatible)
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::collections::HashMap;
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;
    use windows::Foundation::TypedEventHandler;
    use windows::Media::Control::{
        CurrentSessionChangedEventArgs, GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
        MediaPropertiesChangedEventArgs, PlaybackInfoChangedEventArgs,
        SessionsChangedEventArgs, TimelinePropertiesChangedEventArgs,
    };
    use windows::Media::MediaPlaybackType;
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize};

    enum WorkerEvent {
        SessionsChanged,
        CurrentSessionChanged,
        MediaPropertiesChanged(String),
        PlaybackInfoChanged(String),
        TimelinePropertiesChanged(String),
        SelectSource(Option<String>, Sender<MediaStatePayload>),
        Refresh(Sender<MediaStatePayload>),
        Control(
            MediaControlAction,
            Sender<Result<MediaControlResult, String>>,
        ),
        Shutdown,
    }

    struct RoGuard {
        should_uninit: bool,
    }

    impl RoGuard {
        fn init_mta() -> Result<Self, String> {
            let res = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
            match res {
                Ok(()) => Ok(Self {
                    should_uninit: true,
                }),
                Err(err) => {
                    // RPC_E_CHANGED_MODE (0x80010106) means the thread already has an apartment.
                    if err.code().0 as u32 == 0x8001_0106 {
                        Ok(Self {
                            should_uninit: false,
                        })
                    } else {
                        Err(format!("Failed to initialize Windows Runtime: {err}"))
                    }
                }
            }
        }
    }

    impl Drop for RoGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { RoUninitialize() };
            }
        }
    }

    struct SessionSubscription {
        session: GlobalSystemMediaTransportControlsSession,
        media_token: i64,
        playback_token: i64,
        timeline_token: i64,
    }

    impl Drop for SessionSubscription {
        fn drop(&mut self) {
            let _ = self.session.RemoveMediaPropertiesChanged(self.media_token);
            let _ = self.session.RemovePlaybackInfoChanged(self.playback_token);
            let _ = self.session.RemoveTimelinePropertiesChanged(self.timeline_token);
        }
    }

    struct ManagerSubscription {
        manager: GlobalSystemMediaTransportControlsSessionManager,
        sessions_token: i64,
        current_token: i64,
    }

    impl Drop for ManagerSubscription {
        fn drop(&mut self) {
            let _ = self.manager.RemoveSessionsChanged(self.sessions_token);
            let _ = self.manager.RemoveCurrentSessionChanged(self.current_token);
        }
    }

    fn map_playback_status(
        status: GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    ) -> PlaybackStatus {
        match status {
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed => {
                PlaybackStatus::Closed
            }
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Opened => {
                PlaybackStatus::Opened
            }
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing => {
                PlaybackStatus::Changing
            }
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped => {
                PlaybackStatus::Stopped
            }
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => {
                PlaybackStatus::Playing
            }
            GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => {
                PlaybackStatus::Paused
            }
            _ => PlaybackStatus::Unknown,
        }
    }

    fn map_media_kind(kind: Option<MediaPlaybackType>) -> MediaKind {
        match kind {
            Some(MediaPlaybackType::Music) => MediaKind::Music,
            Some(MediaPlaybackType::Video) => MediaKind::Video,
            Some(MediaPlaybackType::Image) => MediaKind::Image,
            _ => MediaKind::Unknown,
        }
    }

    fn send_event(tx: &Arc<Mutex<Sender<WorkerEvent>>>, event: WorkerEvent) {
        if let Ok(guard) = tx.lock() {
            let _ = guard.send(event);
        }
    }

    fn subscribe_session(
        session_id: &str,
        session: &GlobalSystemMediaTransportControlsSession,
        tx: &Arc<Mutex<Sender<WorkerEvent>>>,
    ) -> windows::core::Result<SessionSubscription> {
        let tx_media = Arc::clone(tx);
        let id_media = session_id.to_string();
        let media_token = session.MediaPropertiesChanged(&TypedEventHandler::<
            GlobalSystemMediaTransportControlsSession,
            MediaPropertiesChangedEventArgs,
        >::new(move |_, _| {
            send_event(&tx_media, WorkerEvent::MediaPropertiesChanged(id_media.clone()));
            Ok(())
        }))?;

        let tx_playback = Arc::clone(tx);
        let id_playback = session_id.to_string();
        let playback_token = match session.PlaybackInfoChanged(&TypedEventHandler::<
            GlobalSystemMediaTransportControlsSession,
            PlaybackInfoChangedEventArgs,
        >::new(move |_, _| {
            send_event(
                &tx_playback,
                WorkerEvent::PlaybackInfoChanged(id_playback.clone()),
            );
            Ok(())
        })) {
            Ok(token) => token,
            Err(err) => {
                let _ = session.RemoveMediaPropertiesChanged(media_token);
                return Err(err);
            }
        };

        let tx_timeline = Arc::clone(tx);
        let id_timeline = session_id.to_string();
        let timeline_token = match session.TimelinePropertiesChanged(&TypedEventHandler::<
            GlobalSystemMediaTransportControlsSession,
            TimelinePropertiesChangedEventArgs,
        >::new(move |_, _| {
            send_event(
                &tx_timeline,
                WorkerEvent::TimelinePropertiesChanged(id_timeline.clone()),
            );
            Ok(())
        })) {
            Ok(token) => token,
            Err(err) => {
                let _ = session.RemoveMediaPropertiesChanged(media_token);
                let _ = session.RemovePlaybackInfoChanged(playback_token);
                return Err(err);
            }
        };

        Ok(SessionSubscription {
            session: session.clone(),
            media_token,
            playback_token,
            timeline_token,
        })
    }

    struct RawSessionData {
        session: GlobalSystemMediaTransportControlsSession,
        id: String,
        source_app_id: String,
        display_name: String,
        is_current: bool,
        title: String,
        artist: String,
        album: String,
        playback_status: PlaybackStatus,
        media_type: MediaKind,
        playback_rate: f64,
        can_seek: bool,
        duration_ms: Option<u64>,
        position_anchor_ms: u64,
        last_updated_time_ms: Option<i64>,
        is_compatible: bool,
    }

    fn read_session_data(
        session: &GlobalSystemMediaTransportControlsSession,
        id: String,
        source_app_id: String,
        is_current: bool,
    ) -> RawSessionData {
        let display_name = format_app_display_name(&source_app_id);

        let mut playback_status = PlaybackStatus::Unknown;
        let mut playback_rate = 1.0;
        let mut can_seek = false;
        let mut playback_type = None;

        if let Ok(info) = session.GetPlaybackInfo() {
            if let Ok(status) = info.PlaybackStatus() {
                playback_status = map_playback_status(status);
            }
            if let Ok(rate_ref) = info.PlaybackRate() {
                playback_rate = sanitize_playback_rate(rate_ref.Value().ok());
            }
            if let Ok(kind_ref) = info.PlaybackType() {
                playback_type = kind_ref.Value().ok();
            }
            if let Ok(controls) = info.Controls() {
                can_seek = controls.IsPlaybackPositionEnabled().unwrap_or(false);
            }
        }

        let mut title = String::new();
        let mut artist = String::new();
        let mut album = String::new();
        let mut media_type = map_media_kind(playback_type);

        if let Ok(op) = session.TryGetMediaPropertiesAsync() {
            if let Ok(props) = op.join() {
                title = props.Title().map(|s| s.to_string()).unwrap_or_default();
                artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();
                if artist.trim().is_empty() {
                    artist = props
                        .AlbumArtist()
                        .map(|s| s.to_string())
                        .unwrap_or_default();
                }
                album = props.AlbumTitle().map(|s| s.to_string()).unwrap_or_default();
                if media_type == MediaKind::Unknown {
                    if let Ok(kind_ref) = props.PlaybackType() {
                        media_type = map_media_kind(kind_ref.Value().ok());
                    }
                }
            }
        }

        let mut duration_ms = None;
        let mut position_anchor_ms = 0;
        let mut last_updated_time_ms = None;

        if let Ok(timeline) = session.GetTimelineProperties() {
            let start_ticks = timeline.StartTime().map(|t| t.Duration).unwrap_or(0);
            let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
            let pos_ticks = timeline.Position().map(|t| t.Duration).unwrap_or(0);
            let updated_ticks = timeline
                .LastUpdatedTime()
                .map(|t| t.UniversalTime)
                .unwrap_or(0);

            duration_ms = duration_ms_from_ticks(start_ticks, end_ticks);
            position_anchor_ms =
                anchor_position_ms_from_ticks(start_ticks, pos_ticks, duration_ms);
            last_updated_time_ms = filetime_ticks_to_unix_ms(updated_ticks);
        }

        let is_compatible = is_session_compatible(playback_status, media_type, &title, &artist);

        RawSessionData {
            session: session.clone(),
            id,
            source_app_id,
            display_name,
            is_current,
            title,
            artist,
            album,
            playback_status,
            media_type,
            playback_rate,
            can_seek,
            duration_ms,
            position_anchor_ms,
            last_updated_time_ms,
            is_compatible,
        }
    }

    struct WorkerContext {
        shared: SharedMediaState,
        on_update: Arc<dyn Fn(MediaStatePayload) + Send + Sync + 'static>,
        selected_source_id: Option<String>,
        subscriptions: HashMap<String, SessionSubscription>,
        last_track: Option<TrackSnapshot>,
        last_event: Option<String>,
        sequence: u64,
    }

    impl WorkerContext {
        fn refresh_state(
            &mut self,
            manager: &GlobalSystemMediaTransportControlsSessionManager,
            tx: &Arc<Mutex<Sender<WorkerEvent>>>,
            reason: &str,
            is_tick: bool,
        ) -> MediaStatePayload {
            let current_aumid = manager
                .GetCurrentSession()
                .ok()
                .and_then(|s| s.SourceAppUserModelId().ok())
                .map(|s| s.to_string());

            let sessions_view = match manager.GetSessions() {
                Ok(view) => view,
                Err(err) => {
                    let payload = MediaStatePayload {
                        supported: true,
                        available: true,
                        error: Some(format!("Could not enumerate Windows media sessions: {err}")),
                        selected_source_id: self.selected_source_id.clone(),
                        active_source_id: None,
                        sessions: Vec::new(),
                        track: None,
                        last_event: Some("error".to_string()),
                    };
                    self.publish(payload.clone());
                    return payload;
                }
            };

            let count = sessions_view.Size().unwrap_or(0);
            let mut raw_sessions = Vec::with_capacity(count as usize);
            let mut aumids = Vec::with_capacity(count as usize);

            for index in 0..count {
                if let Ok(session) = sessions_view.GetAt(index) {
                    let aumid = session
                        .SourceAppUserModelId()
                        .map(|s| s.to_string())
                        .unwrap_or_default();
                    aumids.push(aumid);
                    raw_sessions.push(session);
                }
            }

            let unique_ids = assign_unique_session_ids(&aumids);

            // Track whether we already marked one session as current.
            let mut current_marked = false;
            let mut data_list = Vec::with_capacity(raw_sessions.len());
            for ((session, aumid), id) in raw_sessions
                .into_iter()
                .zip(aumids.into_iter())
                .zip(unique_ids.into_iter())
            {
                let is_current = if !current_marked {
                    if let Some(ref cur) = current_aumid {
                        if *cur == aumid {
                            current_marked = true;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                };

                data_list.push(read_session_data(&session, id, aumid, is_current));
            }

            // Reconcile WinRT event subscriptions with currently live sessions.
            if !is_tick {
                let live_ids: HashMap<String, &GlobalSystemMediaTransportControlsSession> =
                    data_list.iter().map(|d| (d.id.clone(), &d.session)).collect();

                self.subscriptions.retain(|id, _| live_ids.contains_key(id));

                for (id, session) in live_ids {
                    if !self.subscriptions.contains_key(&id) {
                        if let Ok(sub) = subscribe_session(&id, session, tx) {
                            self.subscriptions.insert(id, sub);
                        }
                    }
                }
            }

            let session_infos: Vec<MediaSessionInfo> = data_list
                .iter()
                .filter(|d| d.is_compatible)
                .map(|d| MediaSessionInfo {
                    id: d.id.clone(),
                    source_app_id: d.source_app_id.clone(),
                    display_name: d.display_name.clone(),
                    is_current: d.is_current,
                    playback_status: d.playback_status,
                    media_type: d.media_type,
                    is_compatible: d.is_compatible,
                    title: d.title.clone(),
                    artist: d.artist.clone(),
                })
                .collect();

            let (active_idx, is_fallback, selected_missing) =
                pick_active_session_index(&session_infos, self.selected_source_id.as_deref());

            let effective_reason = if selected_missing {
                self.selected_source_id = None;
                "session-closed"
            } else {
                reason
            };

            let now_ms = unix_now_ms();
            let next_track = active_idx.and_then(|idx| {
                let info = &session_infos[idx];
                let raw = data_list.iter().find(|d| d.id == info.id)?;
                let position_ms = compute_position_ms(
                    raw.position_anchor_ms,
                    raw.last_updated_time_ms,
                    raw.duration_ms,
                    raw.playback_status,
                    raw.playback_rate,
                    now_ms,
                );
                let next_seq = if is_tick {
                    self.sequence
                } else {
                    self.sequence = self.sequence.wrapping_add(1);
                    self.sequence
                };

                Some(TrackSnapshot {
                    source_id: raw.id.clone(),
                    source_name: raw.display_name.clone(),
                    source_app_id: raw.source_app_id.clone(),
                    title: raw.title.clone(),
                    artist: raw.artist.clone(),
                    album: raw.album.clone(),
                    duration_ms: raw.duration_ms,
                    position_ms,
                    position_anchor_ms: raw.position_anchor_ms,
                    last_updated_time_ms: raw.last_updated_time_ms,
                    playback_rate: raw.playback_rate,
                    playback_status: raw.playback_status,
                    media_type: raw.media_type,
                    can_seek: raw.can_seek,
                    is_playing: raw.playback_status == PlaybackStatus::Playing,
                    is_fallback,
                    sequence: next_seq,
                })
            });

            if !is_tick {
                let event_label = match &next_track {
                    Some(track) => {
                        classify_transition(self.last_track.as_ref(), track, effective_reason)
                    }
                    None => {
                        if self.last_track.is_some() {
                            "session-closed".to_string()
                        } else {
                            effective_reason.to_string()
                        }
                    }
                };
                self.last_event = Some(event_label);
            }

            let active_source_id = next_track.as_ref().map(|t| t.source_id.clone());
            self.last_track = next_track.clone();

            let payload = MediaStatePayload {
                supported: true,
                available: true,
                error: None,
                selected_source_id: self.selected_source_id.clone(),
                active_source_id,
                sessions: session_infos,
                track: next_track,
                last_event: self.last_event.clone(),
            };

            self.publish(payload.clone());
            payload
        }

        fn publish(&self, payload: MediaStatePayload) {
            if let Ok(mut guard) = self.shared.lock() {
                if *guard == payload {
                    return;
                }
                *guard = payload.clone();
            }
            (self.on_update)(payload);
        }

        fn execute_control(
            &self,
            action: MediaControlAction,
            state: &MediaStatePayload,
        ) -> Result<MediaControlResult, String> {
            if !state.supported {
                return Err("Windows GSMTC media controls are not supported.".to_string());
            }
            if let Some(error) = &state.error {
                return Err(format!(
                    "Could not refresh the active media session: {error}"
                ));
            }

            let track = state
                .track
                .as_ref()
                .ok_or_else(|| "No compatible active media session is available.".to_string())?;
            let source_id = track.source_id.clone();
            let source_name = track.source_name.clone();
            let session = self
                .subscriptions
                .get(&source_id)
                .map(|subscription| subscription.session.clone())
                .ok_or_else(|| {
                    format!(
                        "Media session '{}' is no longer available. Refresh media sources and try again.",
                        source_name
                    )
                })?;

            let playback_info = session.GetPlaybackInfo().map_err(|error| {
                format!(
                    "Media session '{}' disconnected before the {} command: {error}",
                    source_name,
                    action.label()
                )
            })?;
            let controls = playback_info.Controls().map_err(|error| {
                format!(
                    "Could not read playback controls for '{}': {error}",
                    source_name
                )
            })?;
            let enabled = match action {
                MediaControlAction::Play => controls.IsPlayEnabled(),
                MediaControlAction::Pause => controls.IsPauseEnabled(),
                MediaControlAction::Toggle => controls.IsPlayPauseToggleEnabled(),
                MediaControlAction::Next => controls.IsNextEnabled(),
                MediaControlAction::Previous => controls.IsPreviousEnabled(),
            }
            .map_err(|error| {
                format!(
                    "Could not verify {} support for '{}': {error}",
                    action.label(),
                    source_name
                )
            })?;
            if !enabled {
                return Err(format!(
                    "Media session '{}' does not support {}.",
                    source_name,
                    action.label()
                ));
            }

            let operation = match action {
                MediaControlAction::Play => session.TryPlayAsync(),
                MediaControlAction::Pause => session.TryPauseAsync(),
                MediaControlAction::Toggle => session.TryTogglePlayPauseAsync(),
                MediaControlAction::Next => session.TrySkipNextAsync(),
                MediaControlAction::Previous => session.TrySkipPreviousAsync(),
            }
            .map_err(|error| {
                format!(
                    "Could not send {} command to '{}': {error}",
                    action.label(),
                    source_name
                )
            })?;
            let accepted = operation.join().map_err(|error| {
                format!(
                    "Media session '{}' disconnected or failed while processing {}: {error}",
                    source_name,
                    action.label()
                )
            })?;
            if !accepted {
                return Err(format!(
                    "Media session '{}' did not accept the {} command.",
                    source_name,
                    action.label()
                ));
            }

            Ok(MediaControlResult {
                action,
                source_id,
                source_name,
                accepted,
            })
        }
    }

    pub struct MediaService {
        shared: SharedMediaState,
        tx: Sender<WorkerEvent>,
        handle: Option<JoinHandle<()>>,
    }

    impl MediaService {
        pub fn start(
            on_update: Arc<dyn Fn(MediaStatePayload) + Send + Sync + 'static>,
        ) -> Self {
            let initial = MediaStatePayload {
                supported: true,
                available: false,
                error: None,
                selected_source_id: None,
                active_source_id: None,
                sessions: Vec::new(),
                track: None,
                last_event: Some("initializing".to_string()),
            };
            let shared = Arc::new(Mutex::new(initial));
            let (tx, rx): (Sender<WorkerEvent>, Receiver<WorkerEvent>) = mpsc::channel();
            let tx_arc = Arc::new(Mutex::new(tx.clone()));
            let shared_worker = Arc::clone(&shared);
            let on_update_worker = Arc::clone(&on_update);

            let handle = thread::Builder::new()
                .name("gsmtc-watcher".to_string())
                .spawn(move || {
                    run_worker(shared_worker, on_update_worker, tx_arc, rx);
                })
                .ok();

            if handle.is_none() {
                let err_payload = MediaStatePayload {
                    supported: true,
                    available: false,
                    error: Some("Could not spawn Windows GSMTC watcher thread.".to_string()),
                    selected_source_id: None,
                    active_source_id: None,
                    sessions: Vec::new(),
                    track: None,
                    last_event: Some("error".to_string()),
                };
                if let Ok(mut guard) = shared.lock() {
                    *guard = err_payload.clone();
                }
                (on_update)(err_payload);
            }

            Self { shared, tx, handle }
        }

        pub fn state(&self) -> MediaStatePayload {
            self.shared
                .lock()
                .map(|guard| guard.clone())
                .unwrap_or_else(|_| MediaStatePayload {
                    supported: true,
                    available: false,
                    error: Some("Media state lock was poisoned.".to_string()),
                    ..Default::default()
                })
        }

        pub fn select_source(&self, source_id: Option<String>) -> Result<MediaStatePayload, String> {
            let normalized = source_id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty() && s != "auto");
            let (reply_tx, reply_rx) = mpsc::channel();
            self.tx
                .send(WorkerEvent::SelectSource(normalized, reply_tx))
                .map_err(|_| "Windows GSMTC watcher is not running.".to_string())?;
            reply_rx
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "Timed out switching media source.".to_string())
        }

        pub fn refresh(&self) -> Result<MediaStatePayload, String> {
            let (reply_tx, reply_rx) = mpsc::channel();
            self.tx
                .send(WorkerEvent::Refresh(reply_tx))
                .map_err(|_| "Windows GSMTC watcher is not running.".to_string())?;
            reply_rx
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "Timed out refreshing media sources.".to_string())
        }

        pub fn control(&self, action: MediaControlAction) -> Result<MediaControlResult, String> {
            let (reply_tx, reply_rx) = mpsc::channel();
            self.tx
                .send(WorkerEvent::Control(action, reply_tx))
                .map_err(|_| "Windows GSMTC watcher is not running.".to_string())?;
            match reply_rx.recv_timeout(Duration::from_secs(5)) {
                Ok(result) => result,
                Err(RecvTimeoutError::Timeout) => Err(format!(
                    "Timed out waiting for the {} command result; its outcome is unknown.",
                    action.label()
                )),
                Err(RecvTimeoutError::Disconnected) => Err(format!(
                    "The GSMTC watcher stopped before reporting the {} command result; its outcome is unknown.",
                    action.label()
                )),
            }
        }
    }

    impl Drop for MediaService {
        fn drop(&mut self) {
            let _ = self.tx.send(WorkerEvent::Shutdown);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    fn run_worker(
        shared: SharedMediaState,
        on_update: Arc<dyn Fn(MediaStatePayload) + Send + Sync + 'static>,
        tx: Arc<Mutex<Sender<WorkerEvent>>>,
        rx: Receiver<WorkerEvent>,
    ) {
        let mut ctx = WorkerContext {
            shared,
            on_update,
            selected_source_id: None,
            subscriptions: HashMap::new(),
            last_track: None,
            last_event: Some("initializing".to_string()),
            sequence: 0,
        };

        let _ro_guard = match RoGuard::init_mta() {
            Ok(guard) => guard,
            Err(err) => {
                ctx.publish(MediaStatePayload {
                    supported: true,
                    available: false,
                    error: Some(err),
                    last_event: Some("error".to_string()),
                    ..Default::default()
                });
                return;
            }
        };

        let manager = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.join())
        {
            Ok(manager) => manager,
            Err(err) => {
                ctx.publish(MediaStatePayload {
                    supported: true,
                    available: false,
                    error: Some(format!(
                        "Could not access Windows Global System Media Transport Controls: {err}"
                    )),
                    last_event: Some("error".to_string()),
                    ..Default::default()
                });
                return;
            }
        };

        let tx_sessions = Arc::clone(&tx);
        let sessions_token = manager.SessionsChanged(&TypedEventHandler::<
            GlobalSystemMediaTransportControlsSessionManager,
            SessionsChangedEventArgs,
        >::new(move |_, _| {
            send_event(&tx_sessions, WorkerEvent::SessionsChanged);
            Ok(())
        }));

        let tx_current = Arc::clone(&tx);
        let current_token = manager.CurrentSessionChanged(&TypedEventHandler::<
            GlobalSystemMediaTransportControlsSessionManager,
            CurrentSessionChangedEventArgs,
        >::new(move |_, _| {
            send_event(&tx_current, WorkerEvent::CurrentSessionChanged);
            Ok(())
        }));

        let _manager_sub = match (sessions_token, current_token) {
            (Ok(s_tok), Ok(c_tok)) => Some(ManagerSubscription {
                manager: manager.clone(),
                sessions_token: s_tok,
                current_token: c_tok,
            }),
            (s_res, c_res) => {
                if let Ok(tok) = s_res {
                    let _ = manager.RemoveSessionsChanged(tok);
                }
                if let Ok(tok) = c_res {
                    let _ = manager.RemoveCurrentSessionChanged(tok);
                }
                ctx.publish(MediaStatePayload {
                    supported: true,
                    available: false,
                    error: Some("Could not register Windows GSMTC session change handlers.".to_string()),
                    last_event: Some("error".to_string()),
                    ..Default::default()
                });
                return;
            }
        };

        // Initial snapshot of real Windows sessions.
        ctx.refresh_state(&manager, &tx, "initial", false);

        loop {
            let is_playing = ctx
                .last_track
                .as_ref()
                .map(|t| t.is_playing)
                .unwrap_or(false);

            let first_event = if is_playing {
                match rx.recv_timeout(Duration::from_millis(500)) {
                    Ok(ev) => Some(ev),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            } else {
                match rx.recv() {
                    Ok(ev) => Some(ev),
                    Err(_) => break,
                }
            };

            let Some(ev) = first_event else {
                // Keep live playback position fresh while a track is playing.
                ctx.refresh_state(&manager, &tx, "position-tick", true);
                continue;
            };

            // Coalesce bursty events into a single refresh while honoring explicit RPC replies.
            let mut events = vec![ev];
            while let Ok(next_ev) = rx.try_recv() {
                events.push(next_ev);
            }

            let mut should_shutdown = false;
            let mut reason = "updated";
            let mut pending_replies: Vec<Sender<MediaStatePayload>> = Vec::new();
            let mut pending_controls: Vec<(
                MediaControlAction,
                Sender<Result<MediaControlResult, String>>,
            )> = Vec::new();
            let active_id = ctx.last_track.as_ref().map(|t| t.source_id.clone());

            for event in events {
                match event {
                    WorkerEvent::Shutdown => {
                        should_shutdown = true;
                        break;
                    }
                    WorkerEvent::SessionsChanged => {
                        reason = "sessions-changed";
                    }
                    WorkerEvent::CurrentSessionChanged => {
                        reason = "current-session-changed";
                    }
                    WorkerEvent::MediaPropertiesChanged(id) => {
                        if active_id.as_deref() == Some(id.as_str()) {
                            reason = "track-changed";
                        } else if reason == "updated" {
                            reason = "sessions-changed";
                        }
                    }
                    WorkerEvent::PlaybackInfoChanged(id) => {
                        if active_id.as_deref() == Some(id.as_str()) {
                            reason = "playback-changed";
                        } else if reason == "updated" {
                            reason = "sessions-changed";
                        }
                    }
                    WorkerEvent::TimelinePropertiesChanged(id) => {
                        if active_id.as_deref() == Some(id.as_str()) {
                            reason = "timeline-changed";
                        } else if reason == "updated" {
                            reason = "sessions-changed";
                        }
                    }
                    WorkerEvent::SelectSource(source_id, reply) => {
                        ctx.selected_source_id = source_id;
                        reason = "source-selected";
                        pending_replies.push(reply);
                    }
                    WorkerEvent::Refresh(reply) => {
                        if reason == "updated" {
                            reason = "refreshed";
                        }
                        pending_replies.push(reply);
                    }
                    WorkerEvent::Control(action, reply) => {
                        pending_controls.push((action, reply));
                    }
                }
            }

            if should_shutdown {
                for reply in pending_replies {
                    let _ = reply.send(ctx.shared.lock().map(|g| g.clone()).unwrap_or_default());
                }
                for (_, reply) in pending_controls {
                    let _ = reply.send(Err("Windows GSMTC watcher is shutting down.".to_string()));
                }
                break;
            }

            let payload = ctx.refresh_state(&manager, &tx, reason, false);
            for reply in pending_replies {
                let _ = reply.send(payload.clone());
            }
            for (action, reply) in pending_controls {
                let _ = reply.send(ctx.execute_control(action, &payload));
            }
        }

        // Drop session and manager subscriptions cleanly before RoUninitialize runs.
        ctx.subscriptions.clear();
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub struct MediaService {
        shared: SharedMediaState,
    }

    impl MediaService {
        pub fn start(
            on_update: Arc<dyn Fn(MediaStatePayload) + Send + Sync + 'static>,
        ) -> Self {
            let payload = MediaStatePayload {
                supported: false,
                available: false,
                error: Some(
                    "Windows Global System Media Transport Controls (GSMTC) are only available on Windows."
                        .to_string(),
                ),
                selected_source_id: None,
                active_source_id: None,
                sessions: Vec::new(),
                track: None,
                last_event: Some("unsupported".to_string()),
            };
            (on_update)(payload.clone());
            Self {
                shared: Arc::new(Mutex::new(payload)),
            }
        }

        pub fn state(&self) -> MediaStatePayload {
            self.shared
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default()
        }

        pub fn select_source(
            &self,
            _source_id: Option<String>,
        ) -> Result<MediaStatePayload, String> {
            Err("Windows GSMTC is only available on Windows.".to_string())
        }

        pub fn refresh(&self) -> Result<MediaStatePayload, String> {
            Ok(self.state())
        }

        pub fn control(&self, _action: MediaControlAction) -> Result<MediaControlResult, String> {
            Err("Windows GSMTC is only available on Windows.".to_string())
        }
    }
}

pub use platform::MediaService;

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_track(
        source_id: &str,
        title: &str,
        status: PlaybackStatus,
        anchor_ms: u64,
        updated_ms: Option<i64>,
        duration_ms: Option<u64>,
    ) -> TrackSnapshot {
        TrackSnapshot {
            source_id: source_id.into(),
            source_name: "Spotify".into(),
            source_app_id: source_id.into(),
            title: title.into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration_ms,
            position_ms: anchor_ms,
            position_anchor_ms: anchor_ms,
            last_updated_time_ms: updated_ms,
            playback_rate: 1.0,
            playback_status: status,
            media_type: MediaKind::Music,
            can_seek: true,
            is_playing: status == PlaybackStatus::Playing,
            is_fallback: true,
            sequence: 1,
        }
    }

    #[test]
    fn converts_filetime_and_duration_correctly() {
        let unix_ms = 1_700_000_000_000_i64;
        let ticks = WINDOWS_TO_UNIX_EPOCH_TICKS + unix_ms * TICKS_PER_MS;
        assert_eq!(filetime_ticks_to_unix_ms(ticks), Some(unix_ms));
        assert_eq!(filetime_ticks_to_unix_ms(0), None);
        assert_eq!(filetime_ticks_to_unix_ms(WINDOWS_TO_UNIX_EPOCH_TICKS), None);

        assert_eq!(duration_ms_from_ticks(0, 180_000 * TICKS_PER_MS), Some(180_000));
        assert_eq!(duration_ms_from_ticks(10_000 * TICKS_PER_MS, 190_000 * TICKS_PER_MS), Some(180_000));
        assert_eq!(duration_ms_from_ticks(5_000, 5_000), None);
    }

    #[test]
    fn extrapolates_playing_position_and_freezes_when_paused() {
        let base_time = 1_700_000_000_000_i64;
        assert_eq!(
            compute_position_ms(10_000, Some(base_time), Some(60_000), PlaybackStatus::Playing, 1.0, base_time + 5_000),
            15_000
        );
        // Playback rate 2x
        assert_eq!(
            compute_position_ms(10_000, Some(base_time), Some(60_000), PlaybackStatus::Playing, 2.0, base_time + 5_000),
            20_000
        );
        // Clamped to duration
        assert_eq!(
            compute_position_ms(55_000, Some(base_time), Some(60_000), PlaybackStatus::Playing, 1.0, base_time + 15_000),
            60_000
        );
        // Frozen when paused
        assert_eq!(
            compute_position_ms(10_000, Some(base_time), Some(60_000), PlaybackStatus::Paused, 1.0, base_time + 15_000),
            10_000
        );
        // Clock skew backward does not subtract
        assert_eq!(
            compute_position_ms(10_000, Some(base_time), Some(60_000), PlaybackStatus::Playing, 1.0, base_time - 2_000),
            10_000
        );
    }

    #[test]
    fn detects_track_change_pause_resume_and_seek() {
        let t0 = 1_700_000_000_000_i64;
        let playing = sample_track("spotify", "Song A", PlaybackStatus::Playing, 20_000, Some(t0), Some(200_000));

        let next_song = sample_track("spotify", "Song B", PlaybackStatus::Playing, 0, Some(t0 + 1_000), Some(180_000));
        assert_eq!(classify_transition(Some(&playing), &next_song, "track-changed"), "track-changed");

        let paused = sample_track("spotify", "Song A", PlaybackStatus::Paused, 21_000, Some(t0 + 1_000), Some(200_000));
        assert_eq!(classify_transition(Some(&playing), &paused, "playback-changed"), "paused");

        let resumed = sample_track("spotify", "Song A", PlaybackStatus::Playing, 21_000, Some(t0 + 5_000), Some(200_000));
        assert_eq!(classify_transition(Some(&paused), &resumed, "playback-changed"), "resumed");

        // Jump forward 30s in 1s elapsed -> seek
        let seeked = sample_track("spotify", "Song A", PlaybackStatus::Playing, 50_000, Some(t0 + 1_000), Some(200_000));
        assert_eq!(classify_transition(Some(&playing), &seeked, "timeline-changed"), "seeked");

        // Seek while paused
        let paused_seek = sample_track("spotify", "Song A", PlaybackStatus::Paused, 45_000, Some(t0 + 2_000), Some(200_000));
        assert_eq!(classify_transition(Some(&paused), &paused_seek, "timeline-changed"), "seeked");
    }

    #[test]
    fn formats_app_display_names_and_unique_ids() {
        assert_eq!(format_app_display_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), "Spotify");
        assert_eq!(format_app_display_name("Chrome"), "Google Chrome");
        assert_eq!(format_app_display_name("MSEdge"), "Microsoft Edge");
        assert_eq!(format_app_display_name("C:\\Apps\\CustomPlayer.exe"), "CustomPlayer");
        assert_eq!(
            assign_unique_session_ids(&["Chrome".into(), "Spotify".into(), "Chrome".into()]),
            vec!["Chrome", "Spotify", "Chrome#2"]
        );
    }

    #[test]
    fn filters_compatible_sessions_and_handles_selection_fallback() {
        assert!(!is_session_compatible(PlaybackStatus::Closed, MediaKind::Music, "Song", "Artist"));
        assert!(!is_session_compatible(PlaybackStatus::Playing, MediaKind::Image, "Photo", ""));
        assert!(!is_session_compatible(PlaybackStatus::Stopped, MediaKind::Unknown, "", ""));
        assert!(is_session_compatible(PlaybackStatus::Playing, MediaKind::Unknown, "Video Title", "Channel"));
        assert!(is_session_compatible(PlaybackStatus::Paused, MediaKind::Music, "Song", "Artist"));

        let sessions = vec![
            MediaSessionInfo {
                id: "chrome".into(),
                source_app_id: "Chrome".into(),
                display_name: "Google Chrome".into(),
                is_current: true,
                playback_status: PlaybackStatus::Paused,
                media_type: MediaKind::Video,
                is_compatible: true,
                title: "Clip".into(),
                artist: "Channel".into(),
            },
            MediaSessionInfo {
                id: "spotify".into(),
                source_app_id: "Spotify".into(),
                display_name: "Spotify".into(),
                is_current: false,
                playback_status: PlaybackStatus::Playing,
                media_type: MediaKind::Music,
                is_compatible: true,
                title: "Track".into(),
                artist: "Band".into(),
            },
        ];

        assert_eq!(pick_active_session_index(&sessions, Some("spotify")), (Some(1), false, false));
        assert_eq!(pick_active_session_index(&sessions, None), (Some(0), true, false));
        assert_eq!(pick_active_session_index(&sessions, Some("closed-app")), (Some(0), true, true));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires live Windows desktop GSMTC session broker access"]
    fn connects_to_real_windows_gsmtc() {
        let (tx, rx) = std::sync::mpsc::channel();
        let service = MediaService::start(Arc::new(move |payload| {
            let _ = tx.send(payload);
        }));

        let state = rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("GSMTC worker should emit an initial real state snapshot");
        assert!(state.supported);
        assert!(state.available, "GSMTC unavailable: {:?}", state.error);
        assert!(state.error.is_none(), "Unexpected GSMTC error: {:?}", state.error);

        let refreshed = service.refresh().expect("refresh should succeed");
        assert!(refreshed.available);
        println!(
            "GSMTC live snapshot: {} compatible session(s), active={:?}, track={:?}",
            refreshed.sessions.len(),
            refreshed.active_source_id,
            refreshed.track.as_ref().map(|t| (
                &t.source_name,
                &t.title,
                &t.artist,
                &t.album,
                t.duration_ms,
                t.playback_status,
                t.position_ms
            ))
        );
    }
}
