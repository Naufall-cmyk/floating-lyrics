use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub timestamp_ms: u64,
    pub text: String,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct ParsedLrc {
    pub offset_ms: i64,
    pub lines: Vec<LyricLine>,
}

/// Parses an LRC-formatted synchronized lyrics string into sorted timestamped lines.
///
/// Supports:
/// - `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]`, and `[mm:ss.xxx]` (plus `:` as fraction separator)
/// - Multiple timestamps per line (e.g. `[00:12.00][01:24.50]Chorus`)
/// - Global `[offset:+/-ms]` metadata tag (clamped so final timestamps are never negative)
/// - Ignoring non-timestamp metadata tags (`[ti:...]`, `[ar:...]`, `[al:...]`, etc.)
pub fn parse_lrc(input: &str) -> ParsedLrc {
    let mut offset_ms: i64 = 0;
    let mut raw_entries: Vec<(usize, i64, String)> = Vec::new();
    let mut seq = 0usize;

    for raw_line in input.lines() {
        let line = raw_line.trim_start_matches('\u{feff}').trim();
        if line.is_empty() {
            continue;
        }

        let mut rest = line;
        let mut timestamps: Vec<i64> = Vec::new();
        let mut consumed_metadata = false;

        while rest.starts_with('[') {
            let Some(close_idx) = rest.find(']') else {
                break;
            };
            let tag = &rest[1..close_idx];
            if let Some(ts_ms) = parse_timestamp_tag(tag) {
                timestamps.push(ts_ms);
                rest = &rest[close_idx + 1..];
            } else if let Some(offset) = parse_offset_tag(tag) {
                offset_ms = offset;
                consumed_metadata = true;
                rest = &rest[close_idx + 1..];
            } else if is_metadata_tag(tag) {
                consumed_metadata = true;
                rest = &rest[close_idx + 1..];
            } else {
                break;
            }
        }

        if timestamps.is_empty() {
            if consumed_metadata {
                continue;
            }
            continue;
        }

        let text = rest.trim().to_string();
        for ts_ms in timestamps {
            raw_entries.push((seq, ts_ms, text.clone()));
            seq += 1;
        }
    }

    // Apply LRC offset tag. Per LRC spec, positive offset shifts lyrics earlier
    // (subtracted from line timestamp), negative offset shifts them later.
    let mut lines: Vec<(usize, LyricLine)> = raw_entries
        .into_iter()
        .map(|(order, ts_ms, text)| {
            let adjusted = ts_ms.saturating_sub(offset_ms).max(0) as u64;
            (
                order,
                LyricLine {
                    timestamp_ms: adjusted,
                    text,
                },
            )
        })
        .collect();

    lines.sort_by(|(order_a, a), (order_b, b)| {
        a.timestamp_ms
            .cmp(&b.timestamp_ms)
            .then_with(|| order_a.cmp(order_b))
    });

    // Trim leading and trailing blank spacer lines while keeping interior blank
    // timestamped lines so overlays can clear text during instrumental breaks.
    let mut ordered: Vec<LyricLine> = lines.into_iter().map(|(_, line)| line).collect();
    while ordered.first().is_some_and(|line| line.text.is_empty()) {
        ordered.remove(0);
    }
    while ordered.last().is_some_and(|line| line.text.is_empty()) {
        ordered.pop();
    }

    ParsedLrc {
        offset_ms,
        lines: ordered,
    }
}

/// Normalizes plain (unsynchronized) lyrics text, returning `None` if empty.
pub fn normalize_plain_lyrics(input: &str) -> Option<String> {
    let normalized = input
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(|line| line.trim_end())
        .collect::<Vec<_>>()
        .join("\n");
    let trimmed = normalized.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

/// Returns the index of the active lyric line for a given playback position in milliseconds.
#[allow(dead_code)]
pub fn find_active_line_index(lines: &[LyricLine], position_ms: u64) -> Option<usize> {
    if lines.is_empty() {
        return None;
    }
    let idx = lines.partition_point(|line| line.timestamp_ms <= position_ms);
    if idx == 0 {
        None
    } else {
        Some(idx - 1)
    }
}

fn parse_timestamp_tag(tag: &str) -> Option<i64> {
    let tag = tag.trim();
    let (minutes_str, rest) = tag.split_once(':')?;
    if minutes_str.is_empty() || !minutes_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let minutes: i64 = minutes_str.parse().ok()?;

    let (seconds_str, frac_str) = if let Some((s, f)) = rest.split_once('.') {
        (s, Some(f))
    } else if let Some((s, f)) = rest.split_once(':') {
        (s, Some(f))
    } else {
        (rest, None)
    };

    if seconds_str.is_empty() || !seconds_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let seconds: i64 = seconds_str.parse().ok()?;
    if seconds >= 60 {
        return None;
    }

    let millis: i64 = match frac_str {
        None => 0,
        Some(f) => {
            if f.is_empty() || !f.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            match f.len() {
                1 => f.parse::<i64>().ok()? * 100,
                2 => f.parse::<i64>().ok()? * 10,
                3 => f.parse::<i64>().ok()?,
                _ => f[..3].parse::<i64>().ok()?,
            }
        }
    };

    minutes
        .checked_mul(60_000)?
        .checked_add(seconds.checked_mul(1_000)?)?
        .checked_add(millis)
}

fn parse_offset_tag(tag: &str) -> Option<i64> {
    let (key, value) = tag.trim().split_once(':')?;
    if !key.trim().eq_ignore_ascii_case("offset") {
        return None;
    }
    value.trim().parse::<i64>().ok()
}

fn is_metadata_tag(tag: &str) -> bool {
    let Some((key, _)) = tag.trim().split_once(':') else {
        return false;
    };
    matches!(
        key.trim().to_ascii_lowercase().as_str(),
        "ti" | "ar" | "al" | "au" | "by" | "length" | "re" | "tool" | "ve" | "offset" | "la" | "lr"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_and_fractional_timestamps() {
        let input = "\
[ti:Test Song]
[ar:Test Artist]
[00:05.5]First line
[00:12.34]Second line
[01:02.345]Third line
[02:00]Fourth line
";
        let parsed = parse_lrc(input);
        assert_eq!(parsed.lines.len(), 4);
        assert_eq!(parsed.lines[0].timestamp_ms, 5_500);
        assert_eq!(parsed.lines[0].text, "First line");
        assert_eq!(parsed.lines[1].timestamp_ms, 12_340);
        assert_eq!(parsed.lines[2].timestamp_ms, 62_345);
        assert_eq!(parsed.lines[3].timestamp_ms, 120_000);
    }

    #[test]
    fn expands_multi_timestamps_and_sorts_stably() {
        let input = "\
[00:10.00][00:30.00]Chorus
[00:20.00]Verse
[00:20.00]Verse translation
";
        let parsed = parse_lrc(input);
        assert_eq!(parsed.lines.len(), 4);
        assert_eq!(parsed.lines[0].timestamp_ms, 10_000);
        assert_eq!(parsed.lines[0].text, "Chorus");
        assert_eq!(parsed.lines[1].timestamp_ms, 20_000);
        assert_eq!(parsed.lines[1].text, "Verse");
        assert_eq!(parsed.lines[2].timestamp_ms, 20_000);
        assert_eq!(parsed.lines[2].text, "Verse translation");
        assert_eq!(parsed.lines[3].timestamp_ms, 30_000);
        assert_eq!(parsed.lines[3].text, "Chorus");
    }

    #[test]
    fn applies_offset_and_preserves_interior_blank_lines() {
        let input = "\
[offset:+500]
[00:00.00]
[00:00.20]Intro
[00:05.00]
[00:10.00]Next
[00:20.00]
";
        let parsed = parse_lrc(input);
        assert_eq!(parsed.offset_ms, 500);
        assert_eq!(parsed.lines.len(), 3);
        assert_eq!(parsed.lines[0].timestamp_ms, 0);
        assert_eq!(parsed.lines[0].text, "Intro");
        assert_eq!(parsed.lines[1].timestamp_ms, 4_500);
        assert_eq!(parsed.lines[1].text, "");
        assert_eq!(parsed.lines[2].timestamp_ms, 9_500);
        assert_eq!(parsed.lines[2].text, "Next");
    }

    #[test]
    fn finds_active_line_index_and_normalizes_plain_lyrics() {
        let parsed = parse_lrc("[00:10.00]Line 1\n[00:20.00]Line 2\n[00:30.00]Line 3");
        assert_eq!(find_active_line_index(&parsed.lines, 5_000), None);
        assert_eq!(find_active_line_index(&parsed.lines, 10_000), Some(0));
        assert_eq!(find_active_line_index(&parsed.lines, 29_999), Some(1));
        assert_eq!(find_active_line_index(&parsed.lines, 90_000), Some(2));

        assert_eq!(
            normalize_plain_lyrics("  \r\nLine 1  \r\nLine 2\n\n"),
            Some("Line 1\nLine 2".to_string())
        );
        assert_eq!(normalize_plain_lyrics("   \n\t  "), None);
    }
}
