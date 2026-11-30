<img src="icons/icon.svg" width="64" height="64" alt="Screen Limit">

# Screen Limit (Firefox Extension)

A lightweight, zero-server Firefox extension that limits your daily screen time per website or shared site group, displays a customizable on-page visual countdown timer, blurs & locks pages when time is up, and automatically syncs limits and usage across all your devices via your Firefox Account.

## Features

- **Default Limits Ready Out of the Box**: Pre-configured with `youtube.com` (45m/day) and a **Social Media** group (1h/day shared across `instagram.com`, `x.com`, `twitter.com`, `reddit.com`, `tiktok.com`) — all editable or removable anytime.
- **Site Groups & Individual Limits**: Create groups with a shared daily time pool (e.g., 1 hour total across Instagram, X, and Reddit), or set standalone limits for individual sites. If a site belongs to both, whichever runs out first applies.
- **Customizable On-Site Visual Timer** (top-right by default, with live preview & Compact/Medium/Large sizes in Settings):
  - **Radial Wheel** (default) — large circular progress ring with crisp countdown, shifts from blue → amber → red, draggable anywhere, click to minimize.
  - **Corner Card** — ring + big `MM:SS` readout + site/group name in one glanceable HUD card.
  - **Compact Pill** — slim pill with mini ring + countdown + site/group name.
  - **Top Edge Bar** — progress bar pinned along the top of the viewport.
  - **Toolbar Only** — hidden on-page, countdown shown on the extension toolbar badge.
- **Lock Screen Overlay & 4:00 AM Daily Reset**: When daily time hits `0`, the page blurs, scrolling & media playback pause, and subsequent loads are blocked immediately until **4:00 AM** (configurable in Settings).
- **Pause Anytime**: Flip the master switch in the toolbar popup or Settings page to turn Screen Limit off whenever you want.
- **Cross-Device Sync with No Server Needed**: Uses Firefox's built-in `browser.storage.sync` (via your Firefox Account) with conflict-free per-device usage buckets so time spent on your laptop and desktop automatically adds together.

---

## Install Manually in Firefox

No build step required — you can load this repository directly into Firefox:

### Option A: Quick Load (Temporary Add-on)
1. Clone or download this repo.
2. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select the `manifest.json` file in this folder.

> Note: Temporary add-ons stay loaded until Firefox restarts. For permanent installation on standard Firefox Release, sign it via AMO (free, takes ~2 minutes — see below).

### Option B: Permanent Install (Self-Distribution or Firefox Add-ons Store)
Firefox requires extensions to be signed by Mozilla to stay installed permanently on standard Firefox Release:

1. Package the extension:
   ```bash
   npm run package
   ```
   This creates `dist/screen-limit-extension.zip`.
2. Go to the [Firefox Add-on Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution).
3. Choose either:
   - **On this site** — publishes publicly to the Firefox Add-ons Store (AMO).
   - **On your own** — signs it as an unlisted `.xpi` file immediately (usually within minutes) that you can drag-and-drop into any of your Firefox browsers permanently!

---

## How Cross-Device Sync Works

Firefox includes `browser.storage.sync` for extensions that specify an add-on ID (`screen-limit-ext@connortoro.dev` in `manifest.json`). When you are signed into the same **Firefox Account** (with Add-ons sync enabled in Firefox Settings → Sync):

- Your **settings, individual sites, and site groups** sync automatically.
- Each browser writes its daily usage only to its own `usage_<deviceId>` key (a conflict-free G-Counter), and every browser sums all devices' keys for today.
- When you spend 20 minutes on your laptop and switch to your desktop, Firefox Sync merges the buckets so both devices enforce the same combined daily limit — with **zero external servers or databases**.

---

## Development & Tests

Run the unit test suite (requires Node.js 20+):

```bash
npm test
```

Package a clean `.zip` for Mozilla Add-ons (AMO):

```bash
npm run package
```
