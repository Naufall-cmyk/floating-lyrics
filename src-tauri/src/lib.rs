mod lyrics;
mod media;

use lyrics::{LyricsErrorPayload, LyricsProviderStatus, LyricsQuery, LyricsResult, LyricsService};
use media::{MediaControlAction, MediaControlResult, MediaService, MediaStatePayload};
use std::{
    fs,
    io::{Error as IoError, ErrorKind},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow, WindowEvent};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverlayLyricLine {
    text: String,
    timestamp_ms: Option<u64>,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverlayLyrics {
    primary_line: String,
    secondary_line: String,
    #[serde(default)]
    previous_line: Option<OverlayLyricLine>,
    #[serde(default)]
    current_line: Option<OverlayLyricLine>,
    #[serde(default)]
    next_line: Option<OverlayLyricLine>,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum OverlayMode {
    #[default]
    Standard,
    Kinetic,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticPreset {
    #[default]
    Editorial,
    Minimal,
    Explosive,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticEasing {
    #[default]
    Snappy,
    Smooth,
    Linear,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticMotionStyle {
    #[default]
    Editorial,
    Float,
    Drift,
    Pulse,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticTypography {
    #[default]
    Condensed,
    Neutral,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticOutline {
    #[default]
    Mixed,
    Solid,
    Outline,
}

#[derive(Clone, Copy, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum KineticLayout {
    #[default]
    Auto,
    Single,
    Stacked,
    Offset,
    Wide,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct KineticSettings {
    preset: KineticPreset,
    duration_ms: u32,
    easing: KineticEasing,
    motion_style: KineticMotionStyle,
    speed: u16,
    intensity: u8,
    amplitude: u8,
    typography: KineticTypography,
    font_size: u16,
    font_weight: u16,
    outline: KineticOutline,
    layout: KineticLayout,
    reduced_motion: bool,
    accents: bool,
}

impl Default for KineticSettings {
    fn default() -> Self {
        Self {
            preset: KineticPreset::Editorial,
            duration_ms: 240,
            easing: KineticEasing::Snappy,
            motion_style: KineticMotionStyle::Editorial,
            speed: 100,
            intensity: 75,
            amplitude: 45,
            typography: KineticTypography::Condensed,
            font_size: 42,
            font_weight: 850,
            outline: KineticOutline::Mixed,
            layout: KineticLayout::Auto,
            reduced_motion: false,
            accents: true,
        }
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct OverlaySettings {
    #[serde(default)]
    mode: OverlayMode,
    #[serde(default)]
    kinetic: KineticSettings,
    primary_line: String,
    secondary_line: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    click_through: bool,
    always_on_top: bool,
}

impl Default for OverlaySettings {
    fn default() -> Self {
        Self {
            mode: OverlayMode::Standard,
            kinetic: KineticSettings::default(),
            primary_line: "The quiet carries us through".into(),
            secondary_line: "We find our way into the dawn".into(),
            x: 100,
            y: 100,
            width: 900,
            height: 150,
            click_through: true,
            always_on_top: true,
        }
    }
}

struct OverlayState {
    settings: Mutex<OverlaySettings>,
    live_lyrics: Mutex<Option<OverlayLyrics>>,
    settings_path: PathBuf,
}

fn overlay_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("overlay")
        .ok_or_else(|| "The lyric overlay window is unavailable.".to_string())
}

fn validate_settings(settings: &OverlaySettings) -> Result<(), String> {
    if settings.primary_line.trim().is_empty() || settings.secondary_line.trim().is_empty() {
        return Err("Enter both lyric lines before applying overlay settings.".into());
    }
    if !(200..=4096).contains(&settings.width) || !(80..=2048).contains(&settings.height) {
        return Err("Overlay size must be between 200×80 and 4096×2048 pixels.".into());
    }
    if !(120..=720).contains(&settings.kinetic.duration_ms)
        || !(50..=200).contains(&settings.kinetic.speed)
        || settings.kinetic.intensity > 100
        || settings.kinetic.amplitude > 100
        || !(16..=160).contains(&settings.kinetic.font_size)
        || !(500..=900).contains(&settings.kinetic.font_weight)
    {
        return Err("Kinetic values are outside their supported ranges.".into());
    }
    Ok(())
}

fn load_settings(path: &Path) -> Result<OverlaySettings, String> {
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(OverlaySettings::default()),
        Err(error) => return Err(format!("Could not read overlay settings: {error}")),
    };

    let settings: OverlaySettings = serde_json::from_str(&contents)
        .map_err(|error| format!("Could not parse saved overlay settings: {error}"))?;
    validate_settings(&settings)?;
    Ok(settings)
}

fn save_settings(path: &Path, settings: &OverlaySettings) -> Result<(), String> {
    let directory = path
        .parent()
        .ok_or_else(|| "The overlay settings directory is invalid.".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("Could not create the overlay settings directory: {error}"))?;

    let contents = serde_json::to_vec_pretty(settings)
        .map_err(|error| format!("Could not serialize overlay settings: {error}"))?;
    let temporary_path = path.with_extension("json.tmp");
    fs::write(&temporary_path, contents)
        .map_err(|error| format!("Could not write overlay settings: {error}"))?;
    if let Err(error) = fs::rename(&temporary_path, path) {
        let _ = fs::remove_file(&temporary_path);
        return Err(format!("Could not save overlay settings: {error}"));
    }
    Ok(())
}

fn apply_native_settings(
    window: &WebviewWindow,
    settings: &OverlaySettings,
) -> Result<(), String> {
    window
        .set_size(tauri::Size::Logical(tauri::LogicalSize::new(
            f64::from(settings.width),
            f64::from(settings.height),
        )))
        .map_err(|error| format!("Could not resize the overlay: {error}"))?;
    window
        .set_position(tauri::Position::Logical(tauri::LogicalPosition::new(
            f64::from(settings.x),
            f64::from(settings.y),
        )))
        .map_err(|error| format!("Could not reposition the overlay: {error}"))?;
    window
        .set_always_on_top(settings.always_on_top)
        .map_err(|error| format!("Could not update always-on-top mode: {error}"))?;
    window
        .set_ignore_cursor_events(settings.click_through)
        .map_err(|error| format!("Could not update click-through mode: {error}"))?;
    Ok(())
}

fn emit_settings_to_dashboard(app: &AppHandle, settings: &OverlaySettings) -> Result<(), String> {
    app.emit_to("main", "overlay-settings-updated", settings)
        .map_err(|error| format!("Could not update dashboard settings: {error}"))
}

fn apply_overlay_settings(
    app: &AppHandle,
    state: &OverlayState,
    settings: OverlaySettings,
) -> Result<(), String> {
    validate_settings(&settings)?;
    let window = overlay_window(app)?;
    apply_native_settings(&window, &settings)?;
    let mut current = state
        .settings
        .lock()
        .map_err(|_| "Could not update overlay settings.".to_string())?;
    save_settings(&state.settings_path, &settings)?;
    *current = settings.clone();
    drop(current);
    window
        .emit("overlay-mode-updated", settings.mode)
        .map_err(|error| format!("Could not update overlay mode: {error}"))?;
    window
        .emit("overlay-kinetic-settings-updated", &settings.kinetic)
        .map_err(|error| format!("Could not update Kinetic settings: {error}"))?;
    let overlay_lyrics = state
        .live_lyrics
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .unwrap_or_else(|| OverlayLyrics {
            primary_line: settings.primary_line.clone(),
            secondary_line: settings.secondary_line.clone(),
            previous_line: None,
            current_line: None,
            next_line: None,
        });
    window
        .emit("lyrics-update", overlay_lyrics)
        .map_err(|error| format!("Could not update overlay text: {error}"))?;
    emit_settings_to_dashboard(app, &settings)
}

fn persist_drag_position(
    app: &AppHandle,
    window: &WebviewWindow,
    position: PhysicalPosition<i32>,
) -> Result<(), String> {
    let scale_factor = window
        .scale_factor()
        .map_err(|error| format!("Could not read overlay scale factor: {error}"))?;
    let logical_position: tauri::LogicalPosition<f64> = position.to_logical(scale_factor);
    let state = app.state::<OverlayState>();
    let mut settings = state
        .settings
        .lock()
        .map_err(|_| "Could not update dragged overlay position.".to_string())?;
    let x = logical_position.x.round() as i32;
    let y = logical_position.y.round() as i32;
    if settings.x == x && settings.y == y {
        return Ok(());
    }

    settings.x = x;
    settings.y = y;
    if let Err(error) = save_settings(&state.settings_path, &settings) {
        drop(settings);
        if let Err(report_error) = app.emit_to("main", "overlay-settings-error", error.clone()) {
            eprintln!("Could not report overlay settings error: {report_error}");
        }
        return Err(error);
    }
    let updated = settings.clone();
    drop(settings);
    emit_settings_to_dashboard(app, &updated)
}

#[tauri::command]
fn get_overlay_lyrics(state: tauri::State<'_, OverlayState>) -> Result<OverlayLyrics, String> {
    if let Ok(live) = state.live_lyrics.lock() {
        if let Some(lyrics) = live.as_ref() {
            return Ok(lyrics.clone());
        }
    }
    state
        .settings
        .lock()
        .map(|settings| OverlayLyrics {
            primary_line: settings.primary_line.clone(),
            secondary_line: settings.secondary_line.clone(),
            previous_line: None,
            current_line: None,
            next_line: None,
        })
        .map_err(|_| "Could not read the overlay lyrics.".to_string())
}

#[tauri::command]
fn set_live_overlay_lyrics(
    app: AppHandle,
    state: tauri::State<'_, OverlayState>,
    lyrics: Option<OverlayLyrics>,
) -> Result<(), String> {
    let payload = match lyrics {
        Some(live) => {
            if let Ok(mut guard) = state.live_lyrics.lock() {
                *guard = Some(live.clone());
            }
            live
        }
        None => {
            if let Ok(mut guard) = state.live_lyrics.lock() {
                *guard = None;
            }
            state
                .settings
                .lock()
                .map(|settings| OverlayLyrics {
                    primary_line: settings.primary_line.clone(),
                    secondary_line: settings.secondary_line.clone(),
                    previous_line: None,
                    current_line: None,
                    next_line: None,
                })
                .map_err(|_| "Could not read the overlay lyrics.".to_string())?
        }
    };

    overlay_window(&app)?
        .emit("lyrics-update", payload)
        .map_err(|error| format!("Could not update overlay text: {error}"))
}

#[tauri::command]
fn get_overlay_settings(
    state: tauri::State<'_, OverlayState>,
) -> Result<OverlaySettings, String> {
    state
        .settings
        .lock()
        .map(|settings| settings.clone())
        .map_err(|_| "Could not read overlay settings.".to_string())
}

#[tauri::command]
fn update_overlay_settings(
    app: AppHandle,
    state: tauri::State<'_, OverlayState>,
    settings: OverlaySettings,
) -> Result<(), String> {
    apply_overlay_settings(&app, state.inner(), settings)
}

#[tauri::command]
fn show_overlay(
    app: AppHandle,
    state: tauri::State<'_, OverlayState>,
    settings: OverlaySettings,
) -> Result<(), String> {
    apply_overlay_settings(&app, state.inner(), settings)?;
    overlay_window(&app)?
        .show()
        .map_err(|error| format!("Could not show the overlay: {error}"))
}

#[tauri::command]
fn hide_overlay(app: AppHandle) -> Result<(), String> {
    overlay_window(&app)?
        .hide()
        .map_err(|error| format!("Could not hide the overlay: {error}"))
}

#[tauri::command]
fn get_media_state(media: tauri::State<'_, MediaService>) -> MediaStatePayload {
    media.state()
}

#[tauri::command]
fn select_media_source(
    media: tauri::State<'_, MediaService>,
    source_id: Option<String>,
) -> Result<MediaStatePayload, String> {
    media.select_source(source_id)
}

#[tauri::command]
fn refresh_media_sources(
    media: tauri::State<'_, MediaService>,
) -> Result<MediaStatePayload, String> {
    media.refresh()
}

#[tauri::command]
fn media_play(media: tauri::State<'_, MediaService>) -> Result<MediaControlResult, String> {
    media.control(MediaControlAction::Play)
}

#[tauri::command]
fn media_pause(media: tauri::State<'_, MediaService>) -> Result<MediaControlResult, String> {
    media.control(MediaControlAction::Pause)
}

#[tauri::command]
fn media_toggle(media: tauri::State<'_, MediaService>) -> Result<MediaControlResult, String> {
    media.control(MediaControlAction::Toggle)
}

#[tauri::command]
fn media_next(media: tauri::State<'_, MediaService>) -> Result<MediaControlResult, String> {
    media.control(MediaControlAction::Next)
}

#[tauri::command]
fn media_previous(media: tauri::State<'_, MediaService>) -> Result<MediaControlResult, String> {
    media.control(MediaControlAction::Previous)
}

#[tauri::command]
async fn fetch_lyrics(
    lyrics: tauri::State<'_, Arc<LyricsService>>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_ms: Option<u64>,
    force_refresh: Option<bool>,
) -> Result<LyricsResult, LyricsErrorPayload> {
    let service = Arc::clone(lyrics.inner());
    let query = LyricsQuery {
        title,
        artist,
        album,
        duration_ms,
    };
    let force = force_refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || service.lookup(&query, force))
        .await
        .map_err(|err| LyricsErrorPayload {
            kind: "internal",
            message: format!("Lyrics lookup task failed: {err}"),
            retry_after_secs: None,
        })?
        .map_err(LyricsErrorPayload::from)
}

#[tauri::command]
fn get_lyrics_provider_status(
    lyrics: tauri::State<'_, Arc<LyricsService>>,
) -> LyricsProviderStatus {
    lyrics.provider_status()
}

#[tauri::command]
fn clear_lyrics_cache(
    lyrics: tauri::State<'_, Arc<LyricsService>>,
) -> Result<usize, LyricsErrorPayload> {
    lyrics.clear_cache().map_err(LyricsErrorPayload::from)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let settings_path = config_dir.join("overlay-settings.json");
            let settings = load_settings(&settings_path)
                .map_err(|error| IoError::new(ErrorKind::Other, error))?;
            app.manage(OverlayState {
                settings: Mutex::new(settings.clone()),
                live_lyrics: Mutex::new(None),
                settings_path,
            });

            let lyrics_cache_path = config_dir.join("lyrics-cache.json");
            let lyrics_service = Arc::new(LyricsService::with_default_lrclib(Some(
                lyrics_cache_path,
            )));
            app.manage(lyrics_service);

            let media_app_handle = app.handle().clone();
            let media_service = MediaService::start(Arc::new(move |payload| {
                if let Err(error) = media_app_handle.emit_to("main", "media-state-updated", &payload)
                {
                    eprintln!("Could not emit media state update: {error}");
                }
            }));
            app.manage(media_service);

            let window = app
                .get_webview_window("overlay")
                .ok_or_else(|| IoError::new(ErrorKind::NotFound, "Overlay window is unavailable"))?;
            apply_native_settings(&window, &settings)
                .map_err(|error| IoError::new(ErrorKind::Other, error))?;

            let app_handle = app.handle().clone();
            let moved_window = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Moved(position) = event {
                    if let Err(error) =
                        persist_drag_position(&app_handle, &moved_window, *position)
                    {
                        eprintln!("{error}");
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_overlay_lyrics,
            set_live_overlay_lyrics,
            get_overlay_settings,
            update_overlay_settings,
            show_overlay,
            hide_overlay,
            get_media_state,
            select_media_source,
            refresh_media_sources,
            media_play,
            media_pause,
            media_toggle,
            media_next,
            media_previous,
            fetch_lyrics,
            get_lyrics_provider_status,
            clear_lyrics_cache
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod overlay_compatibility_tests {
    use super::{
        KineticEasing, KineticMotionStyle, KineticOutline, KineticPreset, KineticSettings,
        KineticTypography, OverlayLyrics, OverlayMode, OverlaySettings,
    };

    #[test]
    fn legacy_overlay_settings_and_lyrics_use_safe_defaults() {
        let settings: OverlaySettings = serde_json::from_str(
            r#"{
                "primaryLine": "First line",
                "secondaryLine": "Second line",
                "x": 100,
                "y": 100,
                "width": 900,
                "height": 150,
                "clickThrough": true,
                "alwaysOnTop": true
            }"#,
        )
        .expect("legacy overlay settings should deserialize");
        assert!(settings.mode == OverlayMode::Standard);
        assert!(settings.kinetic.preset == KineticPreset::Editorial);
        assert_eq!(settings.kinetic.duration_ms, 240);
        assert!(settings.kinetic.easing == KineticEasing::Snappy);
        assert!(settings.kinetic.motion_style == KineticMotionStyle::Editorial);
        assert_eq!(settings.kinetic.speed, 100);
        assert_eq!(settings.kinetic.intensity, 75);
        assert_eq!(settings.kinetic.amplitude, 45);
        assert!(settings.kinetic.typography == KineticTypography::Condensed);
        assert_eq!(settings.kinetic.font_size, 42);
        assert_eq!(settings.kinetic.font_weight, 850);
        assert!(settings.kinetic.outline == KineticOutline::Mixed);
        assert!(settings.kinetic.layout == super::KineticLayout::Auto);
        assert!(!settings.kinetic.reduced_motion);
        assert!(settings.kinetic.accents);

        let lyrics: OverlayLyrics =
            serde_json::from_str(r#"{"primaryLine":"First line","secondaryLine":"Second line"}"#)
                .expect("legacy overlay lyrics should deserialize");
        assert!(lyrics.previous_line.is_none());
        assert!(lyrics.current_line.is_none());
        assert!(lyrics.next_line.is_none());
    }

    #[test]
    fn existing_kinetic_settings_use_defaults_for_new_options() {
        let settings: KineticSettings = serde_json::from_str(
            r#"{
                "preset": "minimal",
                "durationMs": 360,
                "easing": "smooth",
                "reducedMotion": true,
                "accents": false
            }"#,
        )
        .expect("existing Kinetic settings should deserialize");

        assert!(settings.preset == KineticPreset::Minimal);
        assert_eq!(settings.duration_ms, 360);
        assert!(settings.easing == KineticEasing::Smooth);
        assert!(settings.reduced_motion);
        assert!(!settings.accents);
        assert!(settings.motion_style == KineticMotionStyle::Editorial);
        assert_eq!(settings.speed, 100);
        assert_eq!(settings.intensity, 75);
        assert_eq!(settings.amplitude, 45);
        assert!(settings.typography == KineticTypography::Condensed);
        assert_eq!(settings.font_size, 42);
        assert_eq!(settings.font_weight, 850);
        assert!(settings.outline == KineticOutline::Mixed);
        assert!(settings.layout == super::KineticLayout::Auto);
    }
}
