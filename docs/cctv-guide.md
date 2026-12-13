# CCTV Guide

The CCTV Viewer uses Home Assistant as the camera inventory and authenticated stream source. Jarvis does not require a fixed camera list or fixed camera count.

## Requirements

1. Home Assistant must be reachable from the Jarvis server.
2. Configure `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`.
3. Home Assistant must expose the required `camera.*` entities and be able to create camera streams.

The Home Assistant URL and token remain on the server. Jarvis proxies stream resources through same-origin routes; Home Assistant's stream token is not sent to the browser.

## Open the viewer

1. Open the Console workspace.
2. Show the Dynamic WebUI stage if it is hidden.
3. Select **CCTV Surveillance** from the WebUI homepage.
4. Use the site filter and camera-count selector to choose the view.

The initial view shows up to four cameras. The number can be adjusted in the viewer.

## Camera discovery and grouping

Jarvis reads the current Home Assistant states and discovers entities in the `camera` domain. Friendly names are normalized; if Home Assistant provides no friendly name, the entity ID is used as a fallback.

The viewer supports these filters:

- **All**
- **Lot 1**
- **Lot 7**
- **Other**

Existing XMEye camera IDs have metadata overrides to preserve their display names and site grouping. Other camera names are grouped by a leading “Lot 1” or “Lot 7” label; anything else is grouped as Other. The live inventory is cached for 15 seconds. When the viewer is open, it refreshes the inventory periodically.

This is a classification convenience, not a camera security boundary. A newly discovered camera can appear without a code change if Home Assistant exposes it.

## Live streams

The viewer uses Home Assistant's WebSocket `camera/stream` command to request HLS. Jarvis creates an opaque stream session and serves the playlist and media resources through same-origin URLs. HLS resource paths are rewritten to Jarvis endpoints so the browser does not need Home Assistant credentials.

The viewer also supports:

- Focusing an individual camera.
- Capturing a still snapshot.
- Reconnecting after transient HLS errors.
- Closing stream sessions on player unmount or page unload.
- Releasing abandoned sessions after a short server-side expiry window.

A legacy multipart MJPEG proxy route remains for compatibility, but the current viewer uses HLS.

## Concurrency and resource management

The effective concurrent stream limit is based on the number of currently discovered Home Assistant camera entities. There is no separate fixed stream-limit environment setting. If the inventory shrinks while old sessions remain open, new sessions may be rejected until active usage drops below the updated limit.

A Jarvis capacity rejection returns HTTP 429 with `Retry-After`; the browser reconnect logic honors that header. A separate 429 from Home Assistant is passed through for the HLS playlist/resource request and logged.

HLS sessions are closed on normal viewer teardown and by a page-unload beacon. Inactive sessions expire after 30 seconds as a fallback. Closing the WebUI stage unmounts active camera streams so that hidden tabs do not continue consuming stream resources.

## Troubleshooting

**No cameras are shown.** Confirm `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`, then check Home Assistant's `/api/states` for `camera.*` entities. Jarvis can only display entities that Home Assistant exposes.

**A camera appears under Other.** Check its Home Assistant `friendly_name`. The site classifier expects the name to begin with “Lot 1” or “Lot 7”; other names are placed under Other. Existing XMEye entity IDs have explicit name/site overrides.

**A camera tile remains loading.** Check the Home Assistant stream integration and camera capabilities. Confirm that Home Assistant can create an HLS stream for that camera and inspect Jarvis server logs.

**The stream is interrupted after a tablet sleeps.** Browser suspension can pause playback or network activity. Return to the viewer and allow the reconnect logic to run. If necessary, close and reopen the camera or the CCTV tab.

**A 429 response occurs.** Jarvis uses 429 for local stream-capacity limits and may also pass through a Home Assistant 429. Check `Retry-After`, the active stream count, and the server log to distinguish the source.

**The viewer seems to stop when hidden.** That is intentional resource cleanup. Reopen the CCTV tab to mount the streams again.

## Related routes

See [HTTP API Reference](api-reference.md#cctv-viewer) for the authenticated CCTV proxy endpoints and [Security and Operations](security-and-operations.md) for credential handling.