//! Top-level windows opened by page script (`window.open`).
//!
//! A popup is an ordinary page of the opener's browser context: its own
//! isolate, the same cookie jar, storage, proxy and browser identity. The two
//! windows never share JavaScript objects. What crosses between them is what a
//! browser lets cross between cross-origin windows anyway: `postMessage`,
//! `closed`, `close()`, navigating the other window, and (same-origin only,
//! enforced in the page) reading its `location`.
//!
//! Script queues that work on its page's `WindowLinks`; this module is the one
//! place that sees every page of a connection, so it drains those queues
//! between event loop turns, the way a page drains its frames' messages.

use serde_json::{json, Value};

use obscura_js::ops::{WindowMessage, WindowOpenRequest};

use crate::dispatch::CdpContext;
use crate::types::CdpEvent;

/// One opener/popup pair of this connection.
#[derive(Debug, Clone)]
pub(crate) struct WindowRelation {
    pub opener_id: String,
    /// The handle the opener's script holds for the popup.
    pub handle: u32,
    pub popup_id: String,
    /// False for `noopener` popups: remembered only so the target reports its
    /// opener to the client and may close itself, never linked for script.
    pub linked: bool,
    /// The popup URL last announced to the client.
    announced_url: String,
}

struct Drained {
    page_id: String,
    opens: Vec<WindowOpenRequest>,
    messages: Vec<WindowMessage>,
    closes: Vec<u32>,
    navigations: Vec<(u32, String)>,
}

/// TargetInfo for a page, with the opener fields a popup carries.
pub(crate) fn target_info(ctx: &CdpContext, page_id: &str, attached: bool) -> Option<Value> {
    let page = ctx.get_page(page_id)?;
    let mut info = json!({
        "targetId": page.id,
        "type": "page",
        "title": page.title,
        "url": page.url_string(),
        "attached": attached,
        "canAccessOpener": false,
        "browserContextId": page.context.id,
    });
    if let Some(relation) = ctx.window_relations.iter().find(|relation| relation.popup_id == page_id) {
        info["openerId"] = json!(relation.opener_id);
        info["openerFrameId"] = json!(relation.opener_id);
        info["canAccessOpener"] = json!(relation.linked);
    }
    Some(info)
}

/// Sends a Target event to everyone who asked to discover targets: the
/// connection itself and every session that enabled discovery (chromedp
/// enables it on each page session and listens there).
fn announce(ctx: &mut CdpContext, method: &str, params: Value) {
    ctx.pending_events.push(CdpEvent::new(method, params.clone()));
    let mut sessions: Vec<String> = ctx
        .discover_sessions
        .iter()
        .filter(|session| ctx.sessions.contains_key(*session))
        .cloned()
        .collect();
    sessions.sort_unstable();
    for session in sessions {
        ctx.pending_events.push(CdpEvent::with_session(method, params.clone(), session));
    }
}

fn open_popup(ctx: &mut CdpContext, opener_id: &str, request: WindowOpenRequest) {
    let refuse = |ctx: &mut CdpContext| {
        if let Some(opener) = ctx.get_page(opener_id) {
            if let Ok(mut links) = opener.window_links().lock() {
                if let Some(peer) = links.popups.get_mut(&request.handle) {
                    peer.closed = true;
                }
            }
        }
    };
    let Some(opener) = ctx.get_page(opener_id) else { return };
    let context_id = opener.context.id.clone();
    // A document may not open a local file in a new window, whatever the
    // context allows a client to navigate to (same rule as `location = ...`).
    if crate::util::url_is_file_scheme(&request.url) {
        tracing::warn!("blocking window.open of a file URL from {}", opener.url_string());
        refuse(ctx);
        return;
    }
    let popup_id = match ctx.create_page_in_context(Some(&context_id)) {
        Ok(id) => id,
        Err(error) => {
            tracing::warn!("window.open could not create a page: {error}");
            refuse(ctx);
            return;
        }
    };
    let linked = !request.noopener;
    // Two pages are needed at once (one mutably), so lift the new one out.
    if let Some(index) = ctx.pages.iter().position(|page| page.id == popup_id) {
        let mut popup = ctx.pages.remove(index);
        if let Some(opener) = ctx.get_page(opener_id) {
            popup.adopt_opener(opener, linked, !request.noreferrer);
        }
        popup.push_history(popup.url_string());
        ctx.pages.push(popup);
    }
    ctx.attach_session(format!("{popup_id}-session"), popup_id.clone());
    ctx.window_relations.push(WindowRelation {
        opener_id: opener_id.to_string(),
        handle: request.handle,
        popup_id: popup_id.clone(),
        linked,
        announced_url: "about:blank".to_string(),
    });

    if let Some(info) = target_info(ctx, &popup_id, false) {
        announce(ctx, "Target.targetCreated", json!({ "targetInfo": info }));
    }
    if let Some(parent) = ctx.browser_auto_attach.clone() {
        if let Some(info) = target_info(ctx, &popup_id, true) {
            let params = json!({
                "sessionId": format!("{popup_id}-session"),
                "targetInfo": info,
                "waitingForDebugger": false,
            });
            ctx.pending_events.push(match parent {
                Some(session) if ctx.sessions.contains_key(&session) => {
                    CdpEvent::with_session("Target.attachedToTarget", params, session)
                }
                _ => CdpEvent::new("Target.attachedToTarget", params),
            });
        }
    }

    if !request.url.is_empty() && request.url != "about:blank" {
        // Travels the page-initiated navigation path, which applies the same
        // scheme, SSRF and interception rules as any `location` assignment.
        if let Some(popup) = ctx.get_page_mut(&popup_id) {
            popup.request_navigation_from_peer(&request.url);
        }
    }
}

/// Mirrors each window's URL, origin and liveness into its peer, forgets pairs
/// whose page is gone, and tells the client when a popup's URL changed.
fn refresh_relations(ctx: &mut CdpContext) {
    let mut changed = Vec::new();
    let mut orphaned = Vec::new();
    let mut index = 0;
    while index < ctx.window_relations.len() {
        let relation = ctx.window_relations[index].clone();
        let opener = ctx.get_page(&relation.opener_id).map(|page| (page.url_string(), page.origin_string()));
        let popup = ctx.get_page(&relation.popup_id).map(|page| (page.url_string(), page.origin_string()));
        if let Some(page) = ctx.get_page(&relation.opener_id) {
            if let Ok(mut links) = page.window_links().lock() {
                if relation.linked || popup.is_none() {
                    if let Some(peer) = links.popups.get_mut(&relation.handle) {
                        if let (Some((url, origin)), Some((_, opener_origin))) = (&popup, &opener) {
                            peer.url = url.clone();
                            // The initial about:blank of a popup has its opener's origin.
                            peer.origin = if url == "about:blank" { opener_origin.clone() } else { origin.clone() };
                        }
                    }
                }
                if popup.is_none() {
                    // An unknown handle reads as a closed window, so the
                    // record itself can go.
                    links.popups.remove(&relation.handle);
                    links.popup_names.retain(|_, handle| *handle != relation.handle);
                }
            }
        }
        if let Some(page) = ctx.get_page(&relation.popup_id) {
            if let Ok(mut links) = page.window_links().lock() {
                // `None` here means script disowned the opener; leave it so.
                if let Some(peer) = links.opener.as_mut() {
                    match &opener {
                        Some((url, origin)) => { peer.url = url.clone(); peer.origin = origin.clone(); }
                        None => peer.closed = true,
                    }
                }
            }
        }
        let Some((popup_url, _)) = popup else {
            ctx.window_relations.remove(index);
            continue;
        };
        if opener.is_none() {
            // Nothing can reach a popup whose opener is gone except the
            // client, and a client that closed the opener is done with the
            // flow. Release the popup's isolate rather than leak it.
            ctx.window_relations.remove(index);
            orphaned.push(relation.popup_id.clone());
            continue;
        }
        if popup_url != relation.announced_url {
            ctx.window_relations[index].announced_url = popup_url;
            changed.push(relation.popup_id.clone());
        }
        index += 1;
    }
    for popup_id in orphaned {
        crate::domains::target::close_target(ctx, &popup_id);
    }
    for popup_id in changed {
        let attached = ctx.sessions.values().filter(|page| **page == popup_id).count() > 1;
        if let Some(info) = target_info(ctx, &popup_id, attached) {
            announce(ctx, "Target.targetInfoChanged", json!({ "targetInfo": info }));
        }
    }
}

/// Drains every page's cross-window queue. Returns whether any page was given
/// work (a message to handle, a navigation to perform), so the caller keeps
/// the event loops running.
pub(crate) fn sync_window_links(ctx: &mut CdpContext) -> bool {
    // A page that is navigating is not in `ctx.pages`; routing now would take
    // it for closed. Its traffic stays queued until it is back.
    if !ctx.navigating.is_empty() {
        return false;
    }
    let mut drained = Vec::new();
    for page in &ctx.pages {
        let Ok(mut links) = page.window_links().lock() else { continue };
        if !links.has_pending() { continue; }
        links.message_bytes = 0;
        drained.push(Drained {
            page_id: page.id.clone(),
            opens: std::mem::take(&mut links.opens),
            messages: std::mem::take(&mut links.messages),
            closes: std::mem::take(&mut links.closes),
            navigations: std::mem::take(&mut links.navigations),
        });
    }
    if drained.is_empty() {
        if !ctx.window_relations.is_empty() { refresh_relations(ctx); }
        return false;
    }

    for entry in &mut drained {
        for request in std::mem::take(&mut entry.opens) {
            open_popup(ctx, &entry.page_id, request);
        }
    }
    refresh_relations(ctx);

    for entry in &drained {
        for message in &entry.messages {
            // (receiving page, the handle it knows the sender by)
            let route = if message.target == 0 {
                ctx.window_relations.iter()
                    .find(|relation| relation.linked && relation.popup_id == entry.page_id)
                    .map(|relation| (relation.opener_id.clone(), relation.handle))
            } else {
                ctx.window_relations.iter()
                    .find(|relation| relation.linked && relation.opener_id == entry.page_id
                        && relation.handle == message.target)
                    .map(|relation| (relation.popup_id.clone(), 0))
            };
            let Some((receiver, source)) = route else { continue };
            if let Some(page) = ctx.get_page_mut(&receiver) {
                page.deliver_window_message(source, message);
            }
        }
        for (target, url) in &entry.navigations {
            if crate::util::url_is_file_scheme(url) { continue; }
            let receiver = if *target == 0 {
                ctx.window_relations.iter()
                    .find(|relation| relation.linked && relation.popup_id == entry.page_id)
                    .map(|relation| relation.opener_id.clone())
            } else {
                ctx.window_relations.iter()
                    .find(|relation| relation.linked && relation.opener_id == entry.page_id
                        && relation.handle == *target)
                    .map(|relation| relation.popup_id.clone())
            };
            if let Some(page) = receiver.and_then(|id| ctx.get_page_mut(&id)) {
                page.request_navigation_from_peer(url);
            }
        }
    }

    let mut closing = Vec::new();
    for entry in &drained {
        for target in &entry.closes {
            let page_id = if *target == 0 {
                // Script may close only a window that script opened.
                ctx.window_relations.iter()
                    .find(|relation| relation.popup_id == entry.page_id)
                    .map(|relation| relation.popup_id.clone())
            } else {
                ctx.window_relations.iter()
                    .find(|relation| relation.linked && relation.opener_id == entry.page_id
                        && relation.handle == *target)
                    .map(|relation| relation.popup_id.clone())
            };
            if let Some(page_id) = page_id {
                if !closing.contains(&page_id) { closing.push(page_id); }
            }
        }
    }
    for page_id in closing {
        crate::domains::target::close_target(ctx, &page_id);
    }
    refresh_relations(ctx);
    true
}
