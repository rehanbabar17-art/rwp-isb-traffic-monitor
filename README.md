# Twin Cities Traffic Watch (Rawalpindi & Islamabad)

100% standalone, GitHub Actions-powered roadblock, slow traffic, and VIP movement monitor for major Rawalpindi and Islamabad corridors — with **zero dependency on Google AI Studio** and instant commuter alerts via `ntfy.sh`.

## How It Runs Independently on GitHub Actions

`.github/workflows/traffic-monitor.yml` runs `scripts/monitor.mjs` every **15 minutes** on GitHub's hosted runners using pure Node.js 22 (zero npm dependencies needed for monitoring):

1. **Live `@shaheryarhassan` (CAOTG) X/Twitter Tweet Forwarder (`x-tweet-fetcher` Methodology) + Open Pakistan RSS Feeds (Zero API Keys Required):**
   - Uses the [`ythx-101/x-tweet-fetcher`](https://github.com/ythx-101/x-tweet-fetcher) multi-backend architecture (Nitter / Browser Snapshot timeline discovery + FxTwitter API hydration `api.fxtwitter.com`) to fetch every new tweet from [`https://x.com/shaheryarhassan`](https://x.com/shaheryarhassan?lang=en) (#ChampAlertsOnTheGo / #CAOTG) without X login or paid X API keys, sending each new tweet straight to your `ntfy` topic with a one-tap link and 500-ID incremental cache deduplication.
   - Also queries open real-time Pakistan news & traffic advisory RSS feeds (Google News PK live queries for CAOTG / ITP / CTP / Twin Cities roadblocks & VIP plans, plus Dawn, Geo News, and Express Tribune RSS).
2. **Optional Live Bidirectional Road Speed & Closure Telemetry (Pick Either or Both):**
   - **TomTom Traffic API (Free 2,500 req/day developer key):** Add `TOMTOM_API_KEY` in GitHub Secrets for 24/7 every-15-min bidirectional carriageway speed drops, traffic jams, and road closures across all 8 roads (both directions) and the Rawalpindi–Islamabad bounding box (`1,632 calls/day`, well within the `2,500/day` free tier).
   - **Google Cloud Routes API v2 (Free 5,000 req/month tier):** Add `GOOGLE_MAPS_API_KEY` in GitHub Secrets for bidirectional round-trip (`A → B → A` two-leg) `TRAFFIC_AWARE` travel-time probes across all 8 corridors. Automatically runs during Pakistan peak commute/VIP windows (`07:30–11:30 PKT` & `16:00–20:00 PKT` on 30-min slots = `128 calls/day ≈ 3,840 calls/month`, staying safely inside Google's `5,000/month` free tier).
3. **Smart Deduplication & Instant Push Alerts:** Hashes active disruption signatures across runs via Actions Cache (`.monitor-state.json`) so commuters get alerted immediately when a roadblock, VIP movement, or heavy jam starts—without repeat spam.

## Monitored Focus Corridors

1. **Old Airport Road** — Chaklala Scheme III / Nur Khan Base to Koral Chowk
2. **Gulberg Avenue** — Gulberg Greens Gate to Islamabad Expressway Link
3. **Islamabad Highway (Expressway)** — Faizabad / Zero Point to Koral Chowk
4. **9th Avenue** — IJP Road / Faqir Aipee Rd to Sector F-8 / Jinnah Ave
5. **Murree Road** — Committee Chowk / Chandni Chowk to Faizabad Interchange
6. **Club Road** — Rawal Dam Chowk to Kashmir Chowk / Serena Link
7. **Srinagar Highway** — Serena Chowk / Zero Point to Sector G-13 / M-1 Link
8. **Jinnah Avenue** — D-Chowk / Blue Area / Centaurus to F-10 Markaz

## Commuter Subscription (ntfy)

1. Configure your private pseudorandom topic as the `NTFY_TOPIC` secret in GitHub (**Settings → Secrets and variables → Actions**).
2. Install the free **ntfy** app on Android (Google Play / F-Droid) or iOS (App Store), or open `https://ntfy.sh/<your-ntfy-topic>` in any browser.
3. Tap **Subscribe to topic** and enter your secret topic name.
4. To test immediately from GitHub: open **Actions → Twin Cities Traffic Monitor → Run workflow** and toggle **Send a live test notification to ntfy right now**.

## GitHub Actions Secrets & Variables

Configure under **Settings → Secrets and variables → Actions**:

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `NTFY_TOPIC` | Secret | Required | Your private pseudorandom commuter alert topic |
| `GOOGLE_MAPS_API_KEY` | Secret | Recommended | Direct Google Cloud API key with **Routes API** enabled for live traffic & closure checks across all 8 corridors |
| `TOMTOM_API_KEY` | Secret | Optional (Free tier) | TomTom Traffic Flow & Incidents API key (2,500 free req/day) |
| `CUSTOM_RSS_FEEDS` | Variable | Optional | Comma-separated HTTPS RSS/Atom URLs (e.g., RSS bridges for CAOTG Facebook, `@ICT_Police`, `@ctprwp`) |
| `DELAY_THRESHOLD_PCT` | Variable | Optional (default `35`) | Minimum speed drop / ETA delay % to trigger heavy-traffic alerts |
| `ALERT_MAX_AGE_HOURS` | Variable | Optional (default `12`) | Maximum age in hours for news/social advisories |
| `NTFY_SERVER` | Secret | Optional (default `https://ntfy.sh`) | Custom HTTPS ntfy server if self-hosted |
| `NTFY_TOKEN` | Secret | Optional | Bearer token if publishing to a protected ntfy topic |

## Run Locally

Run the standalone monitor once (zero external installs required on Node 22+):

```bash
DRY_RUN=true node scripts/monitor.mjs
```

Run the interactive local web console:

```bash
cp .env.example .env
npm install
npm run dev
```
