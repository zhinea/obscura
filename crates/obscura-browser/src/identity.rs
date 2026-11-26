//! The browser identity a CDP client can impose on a page: user agent,
//! languages, client hints, timezone and hardware figures. The page keeps the
//! override so that it survives navigation, and derives from it both what the
//! network layer sends and what page JavaScript reads.

use obscura_net::ClientHints;
use serde_json::Value;

/// `Network.setUserAgentOverride` / `Emulation.setUserAgentOverride`. Every
/// call replaces the previous override as a whole; `None` means "not
/// overridden".
#[derive(Clone, Debug, Default, PartialEq)]
pub struct UserAgentOverride {
    pub user_agent: Option<String>,
    /// The `acceptLanguage` parameter as the client sent it.
    pub accept_language: Option<String>,
    /// `navigator.platform`.
    pub platform: Option<String>,
    /// `userAgentMetadata`, kept as the client's object.
    pub metadata: Option<Value>,
}

#[derive(Clone, Debug, Default)]
pub struct IdentityOverride {
    pub user_agent: UserAgentOverride,
    pub timezone: Option<String>,
    pub hardware_concurrency: Option<u32>,
    pub device_memory: Option<f64>,
}

/// `navigator.platform`, `userAgentData.platform` and a plausible
/// `platformVersion` for the operating system a User-Agent string names.
pub fn platform_for_user_agent(ua: &str) -> Option<(&'static str, &'static str, &'static str)> {
    if ua.contains("Windows NT") {
        Some(("Win32", "Windows", "15.0.0"))
    } else if ua.contains("Macintosh") {
        Some(("MacIntel", "macOS", "14.6.0"))
    } else if ua.contains("Android") {
        Some(("Linux armv81", "Android", "14.0.0"))
    } else if ua.contains("CrOS") {
        Some(("Linux x86_64", "Chrome OS", "16093.0.0"))
    } else if ua.contains("Linux") {
        Some(("Linux x86_64", "Linux", "6.8.0"))
    } else {
        None
    }
}

/// The language tags of an `acceptLanguage` value, in order, without weights.
pub fn languages(accept_language: &str) -> Vec<String> {
    accept_language
        .split(',')
        .filter_map(|entry| {
            let tag = entry.split(';').next().unwrap_or("").trim();
            (!tag.is_empty() && tag != "*").then(|| tag.to_string())
        })
        .collect()
}

/// The `Accept-Language` header for an `acceptLanguage` value. A list without
/// weights gets Chrome's descending q-values (`en-US,en` becomes
/// `en-US,en;q=0.9`); a list that already carries weights is sent as written.
pub fn accept_language_header(accept_language: &str) -> String {
    if accept_language.contains(';') {
        return accept_language.trim().to_string();
    }
    languages(accept_language)
        .iter()
        .enumerate()
        .map(|(index, tag)| match index {
            0 => tag.clone(),
            _ => format!("{tag};q=0.{}", 10usize.saturating_sub(index).max(1)),
        })
        .collect::<Vec<_>>()
        .join(",")
}

impl UserAgentOverride {
    fn metadata_str(&self, key: &str) -> Option<&str> {
        self.metadata
            .as_ref()?
            .get(key)?
            .as_str()
            .filter(|value| !value.is_empty())
    }

    pub fn languages(&self) -> Option<Vec<String>> {
        self.accept_language
            .as_deref()
            .map(languages)
            .filter(|languages| !languages.is_empty())
    }

    pub fn accept_language_header(&self) -> Option<String> {
        self.accept_language
            .as_deref()
            .map(accept_language_header)
            .filter(|header| !header.is_empty())
    }

    /// `(navigator.platform, userAgentData.platform, platformVersion)`, given
    /// the values the page has without an override. An overridden User-Agent
    /// that names another operating system moves all three with it, so the
    /// surfaces cannot disagree when a client sends only the string.
    pub fn platform(&self, base: (&str, &str, &str)) -> (String, String, String) {
        let derived = self.user_agent.as_deref().and_then(platform_for_user_agent);
        let navigator = self
            .platform
            .as_deref()
            .filter(|platform| !platform.is_empty())
            .or(derived.map(|platform| platform.0))
            .unwrap_or(base.0);
        let ua_platform = self
            .metadata_str("platform")
            .or(derived.map(|platform| platform.1))
            .unwrap_or(base.1);
        let version = self.metadata_str("platformVersion").unwrap_or(match derived {
            _ if ua_platform == base.1 => base.2,
            Some(platform) if platform.1 == ua_platform => platform.2,
            _ => "",
        });
        (navigator.to_string(), ua_platform.to_string(), version.to_string())
    }

    /// The `sec-ch-ua*` request headers: the metadata's brand list when the
    /// client gave one, otherwise what Chrome derives from the overridden
    /// User-Agent. `None` leaves the transport's own hints in place.
    pub fn client_hints(&self) -> Option<ClientHints> {
        let brands = self
            .metadata
            .as_ref()
            .and_then(|metadata| metadata.get("brands"))
            .and_then(Value::as_array)
            .map(|brands| {
                brands
                    .iter()
                    .filter_map(|brand| {
                        Some((brand.get("brand")?.as_str()?, brand.get("version")?.as_str()?))
                    })
                    .collect::<Vec<_>>()
            })
            .filter(|brands| !brands.is_empty());
        let derived = self.user_agent.as_deref().map(ClientHints::for_user_agent);
        match brands {
            Some(brands) => {
                let mobile = self
                    .metadata
                    .as_ref()
                    .and_then(|metadata| metadata.get("mobile"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let platform = self
                    .metadata_str("platform")
                    .map(str::to_string)
                    .or(derived.map(|hints| hints.platform))
                    .unwrap_or_else(|| "Windows".to_string());
                Some(ClientHints::from_brands(brands, mobile, &platform))
            }
            None => derived,
        }
    }
}

/// Whether `timezone` has the shape of an IANA zone id. ICU decides whether
/// the zone exists.
pub fn timezone_id_is_well_formed(timezone: &str) -> bool {
    !timezone.is_empty()
        && timezone.len() <= 64
        && timezone
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '/' | '_' | '-' | '+'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const MAC_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

    #[test]
    fn accept_language_gets_chrome_weights_unless_it_has_its_own() {
        assert_eq!(accept_language_header("en-US"), "en-US");
        assert_eq!(accept_language_header("id-ID, id,en-US,en"), "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7");
        assert_eq!(accept_language_header("de-DE,de;q=0.9"), "de-DE,de;q=0.9");
        let many = (0..12).map(|i| format!("l{i}")).collect::<Vec<_>>().join(",");
        assert!(accept_language_header(&many).ends_with("l9;q=0.1,l10;q=0.1,l11;q=0.1"));
        assert_eq!(languages("id-ID,id;q=0.9, en;q=0.8,*;q=0.1"), ["id-ID", "id", "en"]);
    }

    #[test]
    fn user_agent_alone_moves_the_platform_and_hints_with_it() {
        let identity = UserAgentOverride { user_agent: Some(MAC_UA.into()), ..Default::default() };
        assert_eq!(
            identity.platform(("Win32", "Windows", "15.0.0")),
            ("MacIntel".to_string(), "macOS".to_string(), "14.6.0".to_string())
        );
        let hints = identity.client_hints().unwrap();
        assert_eq!(hints.platform, "macOS");
        assert!(hints.sec_ch_ua.contains(r#""Google Chrome";v="147""#), "{}", hints.sec_ch_ua);
        // The same operating system keeps the page's own platform version.
        let windows = UserAgentOverride {
            user_agent: Some(MAC_UA.replace("Macintosh; Intel Mac OS X 10_15_7", "Windows NT 10.0; Win64; x64")),
            ..Default::default()
        };
        assert_eq!(windows.platform(("Win32", "Windows", "10.0.0")).2, "10.0.0");
        assert_eq!(UserAgentOverride::default().client_hints(), None);
    }

    #[test]
    fn metadata_wins_over_what_the_user_agent_implies() {
        let identity = UserAgentOverride {
            user_agent: Some(MAC_UA.into()),
            accept_language: None,
            platform: Some("Linux x86_64".into()),
            metadata: Some(json!({
                "brands": [{"brand": "Chromium", "version": "147"}, {"brand": "Not.A/Brand", "version": "8"}],
                "mobile": true,
                "platform": "Linux",
                "platformVersion": "6.14.0",
            })),
        };
        assert_eq!(
            identity.platform(("Win32", "Windows", "15.0.0")),
            ("Linux x86_64".to_string(), "Linux".to_string(), "6.14.0".to_string())
        );
        let hints = identity.client_hints().unwrap();
        assert_eq!(hints.sec_ch_ua, r#""Chromium";v="147", "Not.A/Brand";v="8""#);
        assert_eq!((hints.mobile, hints.platform.as_str()), (true, "Linux"));
    }

    #[test]
    fn timezone_ids_are_shape_checked() {
        for valid in ["Asia/Jakarta", "America/Argentina/Buenos_Aires", "UTC", "Etc/GMT+7"] {
            assert!(timezone_id_is_well_formed(valid), "{valid}");
        }
        for invalid in ["", "Asia/Jakarta'); alert(1)//", "a b"] {
            assert!(!timezone_id_is_well_formed(invalid), "{invalid}");
        }
    }
}
