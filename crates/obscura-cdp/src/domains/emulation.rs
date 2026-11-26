use serde_json::{json, Value};

use crate::dispatch::CdpContext;

const MAX_DEVICE_METRIC_DIMENSION: i64 = 10_000_000;

fn metric_dimension(params: &Value, name: &str) -> Result<u32, String> {
    let value = params
        .get(name)
        .and_then(Value::as_i64)
        .ok_or_else(|| format!("Emulation.setDeviceMetricsOverride requires integer {name}"))?;
    if !(0..=MAX_DEVICE_METRIC_DIMENSION).contains(&value) {
        return Err(format!(
            "Emulation.setDeviceMetricsOverride {name} must be between 0 and {MAX_DEVICE_METRIC_DIMENSION}"
        ));
    }
    Ok(value as u32)
}

fn optional_metric_dimension(params: &Value, name: &str) -> Result<Option<u32>, String> {
    params
        .get(name)
        .map(|_| metric_dimension(params, name))
        .transpose()
}

fn default_background_color(params: &Value) -> Result<Option<[u8; 4]>, String> {
    let Some(color) = params.get("color") else {
        return Ok(None);
    };
    let color = color.as_object().ok_or(
        "Emulation.setDefaultBackgroundColorOverride color must be an RGBA object",
    )?;
    let channel = |name: &str| -> Result<u8, String> {
        let value = color.get(name).and_then(Value::as_i64).ok_or_else(|| {
            format!(
                "Emulation.setDefaultBackgroundColorOverride requires integer color.{name}"
            )
        })?;
        Ok(value.clamp(0, 255) as u8)
    };
    let alpha = match color.get("a") {
        Some(value) => value.as_f64().ok_or(
            "Emulation.setDefaultBackgroundColorOverride color.a must be a number",
        )?,
        None => 1.0,
    };
    if !alpha.is_finite() {
        return Err(
            "Emulation.setDefaultBackgroundColorOverride color.a must be finite".to_string(),
        );
    }
    Ok(Some([
        channel("r")?,
        channel("g")?,
        channel("b")?,
        ((alpha as f32).clamp(0.0, 1.0) * 255.0).round() as u8,
    ]))
}

fn optional_string<'a>(params: &'a Value, name: &str) -> Result<Option<&'a str>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_str()
            .map(Some)
            .ok_or_else(|| format!("{name} must be a string")),
    }
}

/// `deviceMemory` in GiB. Absent leaves the override alone; `0` or `null`
/// clears it.
fn device_memory(params: &Value) -> Result<Option<Option<f64>>, String> {
    match params.get("deviceMemory") {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(value) => {
            let memory = value
                .as_f64()
                .filter(|memory| memory.is_finite() && *memory >= 0.0)
                .ok_or("deviceMemory must be a non-negative number")?;
            Ok(Some((memory > 0.0).then_some(memory)))
        }
    }
}

/// `Network.setUserAgentOverride` and `Emulation.setUserAgentOverride`. Each
/// call replaces the previous override; an empty `userAgent` and an omitted
/// `acceptLanguage`, `platform` or `userAgentMetadata` restore the default.
pub(crate) async fn set_user_agent_override(
    params: &Value,
    ctx: &mut CdpContext,
    session_id: &Option<String>,
) -> Result<Value, String> {
    let user_agent = optional_string(params, "userAgent")?
        .ok_or("setUserAgentOverride requires userAgent")?;
    let metadata = match params.get("userAgentMetadata") {
        None | Some(Value::Null) => None,
        Some(metadata) if metadata.is_object() => Some(metadata.clone()),
        Some(_) => return Err("userAgentMetadata must be an object".to_string()),
    };
    let identity = obscura_browser::identity::UserAgentOverride {
        user_agent: (!user_agent.is_empty()).then(|| user_agent.to_string()),
        accept_language: optional_string(params, "acceptLanguage")?
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        platform: optional_string(params, "platform")?
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        metadata,
    };
    let device_memory = device_memory(params)?;
    let page = ctx
        .get_session_page_mut(session_id)
        .ok_or("No page for session")?;
    page.set_user_agent_override(identity).await;
    if let Some(device_memory) = device_memory {
        page.set_device_memory_override(device_memory);
    }
    Ok(json!({}))
}

/// The `Obscura` domain: identity surfaces CDP has no method for.
pub async fn handle_obscura(
    method: &str,
    params: &Value,
    ctx: &mut CdpContext,
    session_id: &Option<String>,
) -> Result<Value, String> {
    match method {
        "setDeviceMemoryOverride" => {
            let device_memory = device_memory(params)?
                .ok_or("Obscura.setDeviceMemoryOverride requires deviceMemory")?;
            ctx.get_session_page_mut(session_id)
                .ok_or("No page for session")?
                .set_device_memory_override(device_memory);
            Ok(json!({}))
        }
        _ => Err(format!("Unknown method: Obscura.{method}")),
    }
}

pub async fn handle(
    method: &str,
    params: &Value,
    ctx: &mut CdpContext,
    session_id: &Option<String>,
) -> Result<Value, String> {
    match method {
        "setEmulatedMedia" => {
            let features = match params.get("features") {
                Some(features) => features.as_array().ok_or("Emulation.setEmulatedMedia features must be an array")?.as_slice(),
                None => &[],
            };
            let mut reduce = false;
            let mut dark = false;
            for feature in features {
                let name = feature.get("name").and_then(Value::as_str)
                    .ok_or("Media feature requires a string name")?;
                let value = feature.get("value").and_then(Value::as_str)
                    .ok_or("Media feature requires a string value")?;
                match name {
                    "prefers-reduced-motion" => {
                        if !matches!(value, "" | "reduce" | "no-preference") {
                            return Err("Invalid prefers-reduced-motion value".into());
                        }
                        reduce = value == "reduce";
                    }
                    "prefers-color-scheme" => {
                        if !matches!(value, "" | "dark" | "light" | "no-preference") {
                            return Err("Invalid prefers-color-scheme value".into());
                        }
                        dark = value == "dark";
                    }
                    _ => {}
                }
            }
            ctx.get_session_page_mut(session_id).ok_or("No page for session")?
                .set_media_preferences(reduce, dark);
            Ok(json!({}))
        }
        "setDeviceMetricsOverride" => {
            let width = metric_dimension(params, "width")?;
            let height = metric_dimension(params, "height")?;
            let device_scale_factor = params
                .get("deviceScaleFactor")
                .and_then(Value::as_f64)
                .ok_or("Emulation.setDeviceMetricsOverride requires deviceScaleFactor")?;
            if !device_scale_factor.is_finite() || device_scale_factor < 0.0 {
                return Err(
                    "Emulation.setDeviceMetricsOverride requires a non-negative finite deviceScaleFactor"
                        .to_string(),
                );
            }
            let mobile = params
                .get("mobile")
                .and_then(Value::as_bool)
                .ok_or("Emulation.setDeviceMetricsOverride requires boolean mobile")?;
            // Parse optional dimensions independently. Even an incomplete
            // screen-size pair must reject a malformed or out-of-range member.
            let screen_width = optional_metric_dimension(params, "screenWidth")?;
            let screen_height = optional_metric_dimension(params, "screenHeight")?;
            let screen_size = match (screen_width, screen_height) {
                (Some(screen_width), Some(screen_height))
                    if screen_width > 0 && screen_height > 0 =>
                {
                    Some((screen_width as f32, screen_height as f32))
                }
                _ => None,
            };
            let page = ctx
                .get_session_page_mut(session_id)
                .ok_or("No page for session")?;
            page.apply_device_metrics_override(
                (width > 0).then_some(width as f32),
                (height > 0).then_some(height as f32),
                (device_scale_factor > 0.0).then_some(device_scale_factor as f32),
                screen_size,
                mobile,
            );
            Ok(json!({}))
        }
        "clearDeviceMetricsOverride" => {
            let page = ctx
                .get_session_page_mut(session_id)
                .ok_or("No page for session")?;
            page.clear_device_metrics_override();
            Ok(json!({}))
        }
        "setDefaultBackgroundColorOverride" => {
            let color = default_background_color(params)?;
            let page = ctx
                .get_session_page_mut(session_id)
                .ok_or("No page for session")?;
            page.set_default_background_color_override(color);
            Ok(json!({}))
        }
        "setUserAgentOverride" => set_user_agent_override(params, ctx, session_id).await,
        "setTimezoneOverride" => {
            let timezone = optional_string(params, "timezoneId")?
                .ok_or("Emulation.setTimezoneOverride requires timezoneId")?;
            ctx.get_session_page_mut(session_id)
                .ok_or("No page for session")?
                .set_timezone_override(Some(timezone.to_string()))?;
            Ok(json!({}))
        }
        "setHardwareConcurrencyOverride" => {
            let concurrency = params
                .get("hardwareConcurrency")
                .and_then(Value::as_u64)
                .filter(|value| *value <= 1024)
                .ok_or("Emulation.setHardwareConcurrencyOverride requires a non-negative integer hardwareConcurrency")?;
            let device_memory = device_memory(params)?;
            let page = ctx
                .get_session_page_mut(session_id)
                .ok_or("No page for session")?;
            // Zero clears the override, as it does for the device metrics.
            page.set_hardware_concurrency_override((concurrency > 0).then_some(concurrency as u32));
            if let Some(device_memory) = device_memory {
                page.set_device_memory_override(device_memory);
            }
            Ok(json!({}))
        }
        "setLocaleOverride" => {
            let locale = params
                .get("locale")
                .and_then(Value::as_str)
                .ok_or("Emulation.setLocaleOverride requires locale")?;
            let page = ctx
                .get_session_page_mut(session_id)
                .ok_or("No page for session")?;
            page.set_locale_override((!locale.is_empty()).then(|| locale.to_string()));
            Ok(json!({}))
        }
        // Touch emulation does not affect layout yet, but acknowledging it is
        // compatible with clients that pair it with a metrics override.
        "setTouchEmulationEnabled" => Ok(json!({})),
        _ => Ok(json!({})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn color_scheme_override_persists_and_resets_without_partial_invalid_updates() {
        let mut ctx = CdpContext::new();
        let id = ctx.create_page();
        let session = Some("media-session".to_string());
        ctx.sessions.insert(session.clone().unwrap(), id);
        let both = json!({"features": [
            {"name": "prefers-color-scheme", "value": "dark"},
            {"name": "prefers-reduced-motion", "value": "reduce"}
        ]});
        handle("setEmulatedMedia", &both, &mut ctx, &session).await.unwrap();
        let script = "return [matchMedia('(prefers-color-scheme:dark)').matches, matchMedia('(prefers-reduced-motion:reduce)').matches];";
        for _ in 0..2 {
            let page = ctx.get_session_page_mut(&session).unwrap();
            page.navigate("data:text/html,<body>probe</body>").await.unwrap();
            assert_eq!(page.evaluate(script), json!([true, true]));
        }
        for invalid in [
            json!({"features": null}),
            json!({"features": [{"name":"prefers-color-scheme", "value":false}]}),
            json!({"features": [{"name":"prefers-color-scheme", "value":"light"}, {"name":"prefers-reduced-motion", "value":"invalid"}]}),
            json!({"features": [{"name":"prefers-color-scheme", "value":"invalid"}]}),
        ] {
            assert!(handle("setEmulatedMedia", &invalid, &mut ctx, &session).await.is_err());
            assert_eq!(ctx.get_session_page_mut(&session).unwrap().evaluate(script), json!([true, true]));
        }
        handle("setEmulatedMedia", &json!({}), &mut ctx, &session).await.unwrap();
        assert_eq!(ctx.get_session_page_mut(&session).unwrap().evaluate(script), json!([false, false]));
        handle("setEmulatedMedia", &both, &mut ctx, &session).await.unwrap();
        for value in ["light", "no-preference", ""] {
            handle("setEmulatedMedia", &json!({"features":[{"name":"prefers-color-scheme", "value":value}]}), &mut ctx, &session).await.unwrap();
            assert_eq!(ctx.get_session_page_mut(&session).unwrap().evaluate(script), json!([false, false]));
            handle("setEmulatedMedia", &both, &mut ctx, &session).await.unwrap();
        }
        handle("setEmulatedMedia", &json!({"features":[]}), &mut ctx, &session).await.unwrap();
        assert_eq!(ctx.get_session_page_mut(&session).unwrap().evaluate(script), json!([false, false]));
    }


    #[tokio::test]
    async fn device_metrics_override_updates_page_and_window_viewport() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("viewport-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);

        handle(
            "setDeviceMetricsOverride",
            &json!({
                "width": 1024,
                "height": 768,
                "deviceScaleFactor": 2,
                "mobile": false,
                "screenWidth": 1440,
                "screenHeight": 900
            }),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("metrics override");

        let page = ctx
            .get_session_page_mut(&session_id)
            .expect("page for session");
        assert_eq!(page.viewport, (1024.0, 768.0));
        assert_eq!(page.device_scale_factor, 2.0);
        assert_eq!(
            page.evaluate(
                "return [innerWidth, innerHeight, visualViewport.width,\
                         visualViewport.height, screen.width, screen.height,\
                         screen.availWidth, screen.availHeight, devicePixelRatio];"
            ),
            json!([1024, 768, 1024, 768, 1440, 900, 1440, 900, 2])
        );
    }

    #[tokio::test]
    async fn locale_emulation_reaches_requests_and_survives_navigation() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("locale-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);

        handle(
            "setUserAgentOverride",
            &json!({"userAgent": "", "acceptLanguage": "de-DE"}),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("accept-language override");
        handle(
            "setLocaleOverride",
            &json!({"locale": "de-DE"}),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("locale override");

        let http_client = ctx
            .get_session_page(&session_id)
            .unwrap()
            .http_client
            .clone();
        assert_eq!(http_client.accept_language.read().await.as_str(), "de-DE");
        assert_eq!(
            ctx.get_session_page_mut(&session_id)
                .unwrap()
                .evaluate("[navigator.language, navigator.languages]"),
            json!(["de-DE", ["de-DE"]])
        );

        crate::domains::page::handle(
            "navigate",
            &json!({"url": "data:text/html,<p>locale</p>", "waitUntil": "load"}),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("navigate");
        assert_eq!(
            ctx.get_session_page_mut(&session_id)
                .unwrap()
                .evaluate("[navigator.language, navigator.languages]"),
            json!(["de-DE", ["de-DE"]])
        );
    }

    #[tokio::test]
    async fn omitted_screen_metrics_clear_only_the_screen_override() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("screen-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);

        for params in [
            json!({
                "width": 1024,
                "height": 768,
                "deviceScaleFactor": 1,
                "mobile": false,
                "screenWidth": 1111,
                "screenHeight": 777
            }),
            json!({
                "width": 800,
                "height": 600,
                "deviceScaleFactor": 1,
                "mobile": false
            }),
        ] {
            handle("setDeviceMetricsOverride", &params, &mut ctx, &session_id)
                .await
                .unwrap();
        }

        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(page.viewport, (800.0, 600.0));
        assert_eq!(
            page.evaluate(
                "return [innerWidth, innerHeight, screen.width !== 1111,\
                         screen.height !== 777];"
            ),
            json!([800, 600, true, true])
        );
    }

    #[tokio::test]
    async fn device_metrics_override_rejects_fractional_and_out_of_range_dimensions() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("viewport-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);
        for params in [
            json!({"width": 0.5, "height": 768, "deviceScaleFactor": 1, "mobile": false}),
            json!({"width": 10_000_001, "height": 768, "deviceScaleFactor": 1, "mobile": false}),
            json!({"width": -1, "height": 768, "deviceScaleFactor": 1, "mobile": false}),
        ] {
            assert!(
                handle("setDeviceMetricsOverride", &params, &mut ctx, &session_id)
                    .await
                    .is_err(),
                "must reject {params}"
            );
        }
    }

    #[tokio::test]
    async fn zero_dimensions_disable_size_override() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("zero-size-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        page.set_viewport((1111.0, 777.0));
        page.set_device_scale_factor(1.5);

        handle(
            "setDeviceMetricsOverride",
            &json!({
                "width": 0,
                "height": 0,
                "deviceScaleFactor": 0,
                "mobile": false
            }),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("zero disables the overrides");

        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(page.viewport, (1111.0, 777.0));
        assert_eq!(page.device_scale_factor, 1.5);
    }

    #[tokio::test]
    async fn repeated_overrides_keep_baseline_and_clear_restores_it() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("scale-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        page.set_viewport((1111.0, 777.0));
        page.set_device_scale_factor(1.5);
        let baseline_screen = page.evaluate(
            "return [screen.width, screen.height, screen.availWidth, screen.availHeight];",
        );

        handle(
            "setDeviceMetricsOverride",
            &json!({
                "width": 640,
                "height": 480,
                "deviceScaleFactor": 3,
                "mobile": false,
                "screenWidth": 900,
                "screenHeight": 700
            }),
            &mut ctx,
            &session_id,
        )
        .await
        .unwrap();
        assert_eq!(
            ctx.get_session_page(&session_id)
                .unwrap()
                .device_scale_factor,
            3.0
        );

        handle(
            "setDeviceMetricsOverride",
            &json!({
                "width": 0,
                "height": 333,
                "deviceScaleFactor": 0,
                "mobile": false
            }),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("zero restores the corresponding baseline metric");
        let page = ctx.get_session_page(&session_id).unwrap();
        assert_eq!(page.viewport, (1111.0, 333.0));
        assert_eq!(page.device_scale_factor, 1.5);

        handle(
            "clearDeviceMetricsOverride",
            &json!({}),
            &mut ctx,
            &session_id,
        )
        .await
        .unwrap();
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(page.viewport, (1111.0, 777.0));
        assert_eq!(page.device_scale_factor, 1.5);
        assert_eq!(
            page.evaluate(
                "return [screen.width, screen.height, screen.availWidth, screen.availHeight];"
            ),
            baseline_screen
        );
    }

    #[tokio::test]
    async fn inactive_clear_is_a_no_op() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("inactive-clear-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        page.set_viewport((901.0, 607.0));
        page.set_device_scale_factor(1.25);

        handle(
            "clearDeviceMetricsOverride",
            &json!({}),
            &mut ctx,
            &session_id,
        )
        .await
        .unwrap();

        let page = ctx.get_session_page(&session_id).unwrap();
        assert_eq!(page.viewport, (901.0, 607.0));
        assert_eq!(page.device_scale_factor, 1.25);
    }

    #[tokio::test]
    async fn mobile_without_complete_screen_size_uses_effective_viewport() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("mobile-screen-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);

        for params in [
            json!({
                "width": 800,
                "height": 600,
                "deviceScaleFactor": 1,
                "mobile": true
            }),
            json!({
                "width": 700,
                "height": 500,
                "deviceScaleFactor": 1,
                "mobile": true,
                "screenWidth": 1000
            }),
        ] {
            handle("setDeviceMetricsOverride", &params, &mut ctx, &session_id)
                .await
                .unwrap();
        }

        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(
            page.evaluate(
                "return [screen.width, screen.height, screen.availWidth, screen.availHeight];"
            ),
            json!([700, 500, 700, 500])
        );
    }

    #[tokio::test]
    async fn validates_mobile_and_each_optional_screen_dimension() {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some("validation-session".to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);

        for params in [
            json!({"width": 800, "height": 600, "deviceScaleFactor": 1}),
            json!({"width": 800, "height": 600, "deviceScaleFactor": 1, "mobile": "false"}),
            json!({"width": 800, "height": 600, "deviceScaleFactor": 1, "mobile": false, "screenWidth": -1}),
            json!({"width": 800, "height": 600, "deviceScaleFactor": 1, "mobile": false, "screenHeight": 0.5}),
            json!({"width": 800, "height": 600, "deviceScaleFactor": 1, "mobile": false, "screenWidth": 10_000_001}),
        ] {
            assert!(
                handle("setDeviceMetricsOverride", &params, &mut ctx, &session_id)
                    .await
                    .is_err(),
                "must reject {params}"
            );
        }
    }

    #[test]
    fn default_background_color_matches_blink_defaults_rounding_and_clamping() {
        assert_eq!(default_background_color(&json!({})), Ok(None));
        assert_eq!(
            default_background_color(&json!({"color": {"r": 1, "g": 2, "b": 3}})),
            Ok(Some([1, 2, 3, 255]))
        );
        assert_eq!(
            default_background_color(&json!({
                "color": {"r": -20, "g": 400, "b": 30, "a": 16.0 / 255.0}
            })),
            Ok(Some([0, 255, 30, 16]))
        );
        assert_eq!(
            default_background_color(&json!({
                "color": {"r": 1, "g": 2, "b": 3, "a": 2}
            })),
            Ok(Some([1, 2, 3, 255]))
        );
        assert_eq!(
            default_background_color(&json!({
                "color": {"r": 1, "g": 2, "b": 3, "a": -1}
            })),
            Ok(Some([1, 2, 3, 0]))
        );
    }

    #[test]
    fn default_background_color_rejects_malformed_rgba() {
        for params in [
            json!({"color": null}),
            json!({"color": {"g": 2, "b": 3}}),
            json!({"color": {"r": 1.5, "g": 2, "b": 3}}),
            json!({"color": {"r": 1, "g": 2, "b": 3, "a": "opaque"}}),
        ] {
            assert!(
                default_background_color(&params).is_err(),
                "must reject {params}"
            );
        }
    }

    const CHROME_147_MAC: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

    fn identity_session(name: &str) -> (CdpContext, Option<String>) {
        let mut ctx = CdpContext::new();
        let page_id = ctx.create_page();
        let session_id = Some(name.to_string());
        ctx.sessions.insert(session_id.clone().unwrap(), page_id);
        (ctx, session_id)
    }

    #[tokio::test]
    async fn user_agent_override_sets_one_identity_on_the_wire_and_in_the_page() {
        let (mut ctx, session_id) = identity_session("identity-session");
        crate::domains::network::handle(
            "setUserAgentOverride",
            &json!({
                "userAgent": CHROME_147_MAC,
                "acceptLanguage": "id-ID,id,en-US,en",
                "platform": "MacIntel",
                "userAgentMetadata": {
                    "brands": [
                        {"brand": "Google Chrome", "version": "147"},
                        {"brand": "Not.A/Brand", "version": "8"},
                        {"brand": "Chromium", "version": "147"}
                    ],
                    "fullVersionList": [
                        {"brand": "Google Chrome", "version": "147.0.7727.56"},
                        {"brand": "Not.A/Brand", "version": "8.0.0.0"},
                        {"brand": "Chromium", "version": "147.0.7727.56"}
                    ],
                    "platform": "macOS",
                    "platformVersion": "15.5.0",
                    "architecture": "arm",
                    "bitness": "64",
                    "model": "",
                    "mobile": false,
                    "wow64": false
                },
                "deviceMemory": 16
            }),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("user agent override");
        handle(
            "setHardwareConcurrencyOverride",
            &json!({"hardwareConcurrency": 10}),
            &mut ctx,
            &session_id,
        )
        .await
        .expect("hardware concurrency override");

        let http_client = ctx.get_session_page(&session_id).unwrap().http_client.clone();
        assert_eq!(http_client.user_agent.read().await.as_str(), CHROME_147_MAC);
        assert_eq!(
            http_client.accept_language.read().await.as_str(),
            "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7"
        );
        let hints = http_client.client_hints.read().await.clone().expect("client hints");
        assert_eq!(
            hints.sec_ch_ua,
            r#""Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147""#
        );
        assert_eq!((hints.mobile, hints.platform.as_str()), (false, "macOS"));

        let surfaces = "return [navigator.userAgent, navigator.platform, navigator.language,\
            navigator.languages.join(), String(navigator.hardwareConcurrency), String(navigator.deviceMemory),\
            navigator.userAgentData.platform, navigator.userAgentData.mobile,\
            navigator.userAgentData.brands.map(b => b.brand + '/' + b.version).join()];";
        let expected = json!([
            CHROME_147_MAC, "MacIntel", "id-ID", "id-ID,id,en-US,en", "10", "16", "macOS", false,
            "Google Chrome/147,Not.A/Brand/8,Chromium/147"
        ]);
        let high_entropy = "void navigator.userAgentData.getHighEntropyValues(['fullVersionList'])\
            .then(v => { globalThis.hev = [v.architecture, v.bitness, v.model, v.platformVersion,\
            v.uaFullVersion, v.fullVersionList.map(b => b.version).join()]; })";
        for _ in 0..2 {
            let page = ctx.get_session_page_mut(&session_id).unwrap();
            assert_eq!(page.evaluate(surfaces), expected);
            page.evaluate(high_entropy);
            page.settle(50).await;
            assert_eq!(
                page.evaluate("return globalThis.hev;"),
                json!(["arm", "64", "", "15.5.0", "147.0.7727.56", "147.0.7727.56,8.0.0.0,147.0.7727.56"])
            );
            page.navigate("data:text/html,<p>identity</p>").await.unwrap();
        }

        // An override without the optional members withdraws them.
        handle("setUserAgentOverride", &json!({"userAgent": ""}), &mut ctx, &session_id)
            .await
            .expect("clear override");
        handle("setHardwareConcurrencyOverride", &json!({"hardwareConcurrency": 0, "deviceMemory": 0}), &mut ctx, &session_id)
            .await
            .expect("clear hardware");
        assert_eq!(http_client.accept_language.read().await.as_str(), "en-US,en;q=0.9");
        assert_eq!(*http_client.client_hints.read().await, None);
        assert_ne!(http_client.user_agent.read().await.as_str(), CHROME_147_MAC);
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(
            page.evaluate("return [navigator.userAgent.includes('Chrome/147'), navigator.language, navigator.languages.join(), navigator.userAgentData.brands.length];"),
            json!([false, "en-US", "en-US,en", 3])
        );
    }

    #[tokio::test]
    async fn user_agent_alone_keeps_platform_and_client_hints_consistent() {
        let (mut ctx, session_id) = identity_session("ua-only-session");
        handle("setUserAgentOverride", &json!({"userAgent": CHROME_147_MAC}), &mut ctx, &session_id)
            .await
            .expect("user agent override");
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(
            page.evaluate("return [navigator.platform, navigator.userAgentData.platform,\
                navigator.userAgentData.brands.some(b => b.brand === 'Google Chrome' && b.version === '147')];"),
            json!(["MacIntel", "macOS", true])
        );
        for invalid in [
            json!({}),
            json!({"userAgent": 5}),
            json!({"userAgent": "x", "userAgentMetadata": "brands"}),
            json!({"userAgent": "x", "deviceMemory": -1}),
        ] {
            assert!(
                handle("setUserAgentOverride", &invalid, &mut ctx, &session_id).await.is_err(),
                "must reject {invalid}"
            );
        }
    }

    #[tokio::test]
    async fn timezone_override_moves_date_and_intl_and_survives_navigation() {
        let (mut ctx, session_id) = identity_session("timezone-session");
        let probe = "return [Intl.DateTimeFormat().resolvedOptions().timeZone,\
            new Date(Date.UTC(2026, 0, 15, 12)).getTimezoneOffset(),\
            new Date(Date.UTC(2026, 6, 15, 12)).getTimezoneOffset(),\
            new Date(Date.UTC(2026, 0, 15, 12)).getHours(),\
            new Date(2026, 0, 15, 12).getTime() - Date.UTC(2026, 0, 15, 12),\
            String(new Date(Date.UTC(2026, 6, 15, 12))),\
            new Date(Date.UTC(2026, 0, 15, 23)).toLocaleDateString('en-US'),\
            Date.name, Date.length, new Date() instanceof Date, typeof Date()];";
        let native = ctx.get_session_page_mut(&session_id).unwrap().evaluate(probe);

        handle("setTimezoneOverride", &json!({"timezoneId": "America/New_York"}), &mut ctx, &session_id)
            .await
            .expect("timezone override");
        let new_york = json!([
            "America/New_York", 300, 240, 7, 5 * 3_600_000,
            "Wed Jul 15 2026 08:00:00 GMT-0400 (Eastern Daylight Time)",
            "1/15/2026", "Date", 7, true, "string"
        ]);
        for _ in 0..2 {
            let page = ctx.get_session_page_mut(&session_id).unwrap();
            assert_eq!(page.evaluate(probe), new_york);
            page.navigate("data:text/html,<p>timezone</p>").await.unwrap();
        }

        handle("setTimezoneOverride", &json!({"timezoneId": "Asia/Jakarta"}), &mut ctx, &session_id)
            .await
            .expect("second timezone");
        assert_eq!(
            ctx.get_session_page_mut(&session_id).unwrap().evaluate(probe),
            json!([
                "Asia/Jakarta", -420, -420, 19, -7 * 3_600_000,
                "Wed Jul 15 2026 19:00:00 GMT+0700 (Western Indonesia Time)",
                "1/16/2026", "Date", 7, true, "string"
            ])
        );

        for invalid in [json!({}), json!({"timezoneId": "Mars/Olympus_Mons"}), json!({"timezoneId": "x'; y"})] {
            assert!(
                handle("setTimezoneOverride", &invalid, &mut ctx, &session_id).await.is_err(),
                "must reject {invalid}"
            );
        }
        handle("setTimezoneOverride", &json!({"timezoneId": ""}), &mut ctx, &session_id)
            .await
            .expect("clear timezone");
        assert_eq!(ctx.get_session_page_mut(&session_id).unwrap().evaluate(probe), native);
    }

    #[tokio::test]
    async fn locale_override_sets_the_intl_default_locale() {
        let (mut ctx, session_id) = identity_session("intl-locale-session");
        handle("setLocaleOverride", &json!({"locale": "de-DE"}), &mut ctx, &session_id)
            .await
            .expect("locale override");
        assert_eq!(
            ctx.get_session_page_mut(&session_id).unwrap().evaluate(
                "return [Intl.DateTimeFormat().resolvedOptions().locale,\
                    Intl.NumberFormat().resolvedOptions().locale, (1234.5).toLocaleString(),\
                    new Intl.NumberFormat('en-US').format(1234.5)];"
            ),
            json!(["de-DE", "de-DE", "1.234,5", "1,234.5"])
        );
    }

    #[tokio::test]
    async fn device_memory_has_an_obscura_method() {
        let (mut ctx, session_id) = identity_session("memory-session");
        handle_obscura("setDeviceMemoryOverride", &json!({"deviceMemory": 32}), &mut ctx, &session_id)
            .await
            .expect("device memory override");
        let page = ctx.get_session_page_mut(&session_id).unwrap();
        assert_eq!(page.evaluate("return String(navigator.deviceMemory);"), json!("32"));
        page.navigate("data:text/html,<p>memory</p>").await.unwrap();
        assert_eq!(page.evaluate("return String(navigator.deviceMemory);"), json!("32"));
        assert!(handle_obscura("setDeviceMemoryOverride", &json!({}), &mut ctx, &session_id).await.is_err());
        assert!(handle_obscura("unknown", &json!({}), &mut ctx, &session_id).await.is_err());
    }
}
