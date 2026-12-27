use super::LyricsError;

#[cfg(any(windows, test))]
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    pub retry_after_secs: Option<u64>,
}

pub trait HttpClient: Send + Sync {
    fn get(&self, url: &str, user_agent: &str) -> Result<HttpResponse, LyricsError>;
}

#[cfg(any(windows, test))]
#[derive(Debug, Eq, PartialEq)]
struct ParsedUrl {
    is_https: bool,
    host: String,
    port: u16,
    path_and_query: String,
}

#[cfg(any(windows, test))]
fn parse_url(url: &str) -> Result<ParsedUrl, LyricsError> {
    let (is_https, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(LyricsError::Network(format!(
            "Unsupported URL scheme in lyrics request: {url}"
        )));
    };

    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };

    if authority.is_empty() {
        return Err(LyricsError::Network(
            "Lyrics request URL is missing a host.".to_string(),
        ));
    }

    let (host, port) = if let Some((h, p)) = authority.rsplit_once(':') {
        if h.contains(']') || !h.contains(':') {
            let parsed_port: u16 = p.parse().map_err(|_| {
                LyricsError::Network(format!("Invalid port in lyrics request URL: {p}"))
            })?;
            (h.to_string(), parsed_port)
        } else {
            (authority.to_string(), if is_https { 443 } else { 80 })
        }
    } else {
        (authority.to_string(), if is_https { 443 } else { 80 })
    };

    Ok(ParsedUrl {
        is_https,
        host,
        port,
        path_and_query: path_and_query.to_string(),
    })
}

#[cfg(any(windows, test))]
fn parse_retry_after_header(value: &str) -> Option<u64> {
    let trimmed = value.trim().trim_end_matches('\0');
    trimmed.parse::<u64>().ok()
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use windows::Win32::Networking::WinHttp::{
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_OPEN_REQUEST_FLAGS,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_RETRY_AFTER, WINHTTP_QUERY_STATUS_CODE,
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetTimeouts,
    };
    use windows::core::{HSTRING, PCWSTR, w};

    struct HInternet(*mut c_void);

    impl HInternet {
        fn new(handle: *mut c_void, context: &str) -> Result<Self, LyricsError> {
            if handle.is_null() {
                let err = std::io::Error::last_os_error();
                Err(LyricsError::Network(format!("{context}: {err}")))
            } else {
                Ok(Self(handle))
            }
        }

        fn as_raw(&self) -> *mut c_void {
            self.0
        }
    }

    impl Drop for HInternet {
        fn drop(&mut self) {
            if !self.0.is_null() {
                let _ = unsafe { WinHttpCloseHandle(self.0) };
            }
        }
    }

    #[derive(Clone, Default)]
    pub struct SystemHttpClient;

    impl SystemHttpClient {
        pub fn new() -> Self {
            Self
        }
    }

    impl HttpClient for SystemHttpClient {
        fn get(&self, url: &str, user_agent: &str) -> Result<HttpResponse, LyricsError> {
            let parsed = parse_url(url)?;
            let agent = HSTRING::from(user_agent);
            let host = HSTRING::from(parsed.host.as_str());
            let path = HSTRING::from(parsed.path_and_query.as_str());

            let session = HInternet::new(
                unsafe {
                    WinHttpOpen(
                        &agent,
                        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                        PCWSTR::null(),
                        PCWSTR::null(),
                        0,
                    )
                },
                "Could not open WinHTTP session",
            )?;

            unsafe {
                WinHttpSetTimeouts(session.as_raw(), 5_000, 5_000, 5_000, 10_000)
                    .map_err(|err| LyricsError::Network(format!("Could not set HTTP timeouts: {err}")))?;
            }

            let connection = HInternet::new(
                unsafe { WinHttpConnect(session.as_raw(), &host, parsed.port, 0) },
                "Could not connect to lyrics provider",
            )?;

            let flags = if parsed.is_https {
                WINHTTP_FLAG_SECURE
            } else {
                WINHTTP_OPEN_REQUEST_FLAGS(0)
            };

            let request = HInternet::new(
                unsafe {
                    WinHttpOpenRequest(
                        connection.as_raw(),
                        w!("GET"),
                        &path,
                        PCWSTR::null(),
                        PCWSTR::null(),
                        std::ptr::null(),
                        flags,
                    )
                },
                "Could not create HTTP request",
            )?;

            let headers_utf16: Vec<u16> = "Accept: application/json\r\n"
                .encode_utf16()
                .collect();

            unsafe {
                WinHttpSendRequest(
                    request.as_raw(),
                    Some(&headers_utf16),
                    None,
                    0,
                    0,
                    0,
                )
                .map_err(|err| LyricsError::Network(format!("Failed to send lyrics request: {err}")))?;

                WinHttpReceiveResponse(request.as_raw(), std::ptr::null_mut())
                    .map_err(|err| LyricsError::Network(format!("Failed to receive lyrics response: {err}")))?;
            }

            let mut status_code: u32 = 0;
            let mut status_len = std::mem::size_of::<u32>() as u32;
            let mut status_index = 0u32;
            unsafe {
                WinHttpQueryHeaders(
                    request.as_raw(),
                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                    PCWSTR::null(),
                    Some((&mut status_code as *mut u32).cast()),
                    &mut status_len,
                    &mut status_index,
                )
                .map_err(|err| LyricsError::Network(format!("Could not read HTTP status code: {err}")))?;
            }

            let retry_after_secs = read_retry_after(request.as_raw());
            let mut body_bytes = Vec::new();

            loop {
                let mut available: u32 = 0;
                unsafe {
                    WinHttpQueryDataAvailable(request.as_raw(), &mut available)
                        .map_err(|err| LyricsError::Network(format!("Could not query response size: {err}")))?;
                }
                if available == 0 {
                    break;
                }
                if body_bytes.len().saturating_add(available as usize) > MAX_RESPONSE_BYTES {
                    return Err(LyricsError::Parse(
                        "Lyrics provider response exceeded the 4 MiB safety limit.".to_string(),
                    ));
                }

                let start = body_bytes.len();
                body_bytes.resize(start + available as usize, 0);
                let mut read: u32 = 0;
                unsafe {
                    WinHttpReadData(
                        request.as_raw(),
                        body_bytes[start..].as_mut_ptr().cast(),
                        available,
                        &mut read,
                    )
                    .map_err(|err| LyricsError::Network(format!("Could not read response body: {err}")))?;
                }
                body_bytes.truncate(start + read as usize);
                if read == 0 {
                    break;
                }
            }

            let body = String::from_utf8(body_bytes)
                .map_err(|err| LyricsError::Parse(format!("Invalid UTF-8 response body: {err}")))?;

            Ok(HttpResponse {
                status: status_code.min(u16::MAX as u32) as u16,
                body,
                retry_after_secs,
            })
        }
    }

    fn read_retry_after(request: *mut c_void) -> Option<u64> {
        let mut buffer = [0u16; 128];
        let mut byte_len = (buffer.len() * std::mem::size_of::<u16>()) as u32;
        let mut index = 0u32;
        let ok = unsafe {
            WinHttpQueryHeaders(
                request,
                WINHTTP_QUERY_RETRY_AFTER,
                PCWSTR::null(),
                Some(buffer.as_mut_ptr().cast()),
                &mut byte_len,
                &mut index,
            )
        };
        if ok.is_err() {
            return None;
        }
        let u16_len = (byte_len as usize / std::mem::size_of::<u16>()).min(buffer.len());
        let text = String::from_utf16_lossy(&buffer[..u16_len]);
        parse_retry_after_header(&text)
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    #[derive(Clone, Default)]
    pub struct SystemHttpClient;

    impl SystemHttpClient {
        pub fn new() -> Self {
            Self
        }
    }

    impl HttpClient for SystemHttpClient {
        fn get(&self, _url: &str, _user_agent: &str) -> Result<HttpResponse, LyricsError> {
            Err(LyricsError::Unsupported(
                "Built-in WinHTTP lyrics client is only available on Windows.".to_string(),
            ))
        }
    }
}

pub use platform::SystemHttpClient;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_https_and_custom_port_urls() {
        assert_eq!(
            parse_url("https://lrclib.net/api/get?track_name=Test&artist_name=Artist").unwrap(),
            ParsedUrl {
                is_https: true,
                host: "lrclib.net".into(),
                port: 443,
                path_and_query: "/api/get?track_name=Test&artist_name=Artist".into(),
            }
        );
        assert_eq!(
            parse_url("http://localhost:8080/api/search").unwrap(),
            ParsedUrl {
                is_https: false,
                host: "localhost".into(),
                port: 8080,
                path_and_query: "/api/search".into(),
            }
        );
        assert!(parse_url("ftp://example.com/file").is_err());
    }

    #[test]
    fn parses_numeric_retry_after_header() {
        assert_eq!(parse_retry_after_header("30\0"), Some(30));
        assert_eq!(parse_retry_after_header(" 120 "), Some(120));
        assert_eq!(parse_retry_after_header("Wed, 21 Oct 2015 07:28:00 GMT"), None);
    }
}
