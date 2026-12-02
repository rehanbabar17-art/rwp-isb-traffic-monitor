# Twin Cities Traffic Watch (Rawalpindi & Islamabad)

100% standalone, GitHub Actions-powered roadblock, slow traffic, and VIP movement monitor for major Rawalpindi and Islamabad corridors — with **zero dependency on Google AI Studio** and instant commuter alerts via `ntfy.sh`.

## How It Runs Independently on GitHub Actions

`.github/workflows/traffic-monitor.yml` runs `scripts/monitor.mjs` every **15 minutes** on GitHub's hosted runners using pure Node.js 22 (zero npm dependencies needed for monitoring):

1. **Live `@shaheryarhassan` (CAOTG) X/Twitter Tweet Forwarder (`x-tweet-fetcher` Methodology) + Open Pakistan RSS Feeds (Zero API Keys Required):**
   - Uses the [`ythx-101/x-tweet-fetcher`](https://github.com/ythx-101/x-tweet-fetcher) multi-backend architecture (Nitter / Browser Snapshot timeline discovery + FxTwitter API hydration `api.fxtwitter.com`) to fetch every new tweet from [`https://x.com/shaheryarhassan`](https://x.com/shaheryarhassan?lang=en) (#ChampAlertsOnTheGo / #CAOTG) without X login or paid X API keys, sending each new tweet straight to your `ntfy` topic with a one-tap link and 500-ID incremental cache deduplication.
   - Also queries open real-time Pakistan news & traffic advisory RSS feeds (Google News PK live queries for CAOTG / ITP / CTP / Twin Cities roadblocks & VIP plans, plus Dawn, Geo News, and Express Tribune RSS).
2. **Live Bidirectional Road Speed, Delay (`>5%`) & Congestion-Cleared Telemetry:**
   - **TomTom Routing API v1 (Runs on EVERY 15-min run, 24/7):** Checks both carriageways (`Outbound A → B` and `Inbound B → A`) across all 8 corridors (`8 calls × 96 runs/day = 768 calls/day`, well within TomTom's `2,500/day` free tier).
   - **Google Cloud Routes API v2 (Runs ONLY during Pakistan Peak Traffic Hours):** Checks both carriageways (`A → B → A` two-leg `TRAFFIC_AWARE`) on every 15-minute run during Pakistan Morning Peak (`07:30–10:00 PKT`) and Evening Peak (`16:30–19:00 PKT`) = `20 runs/day × 8 calls = 160 calls/day ≈ 4,800 calls/month`, staying safely inside Google's `5,000/month` free tier.
3. **Congestion (`>5%` Delay) & Congestion-Cleared (`<=5%`) Push Alerts:** Tracks active congestion per corridor and direction in `.monitor-state.json` via Actions Cache. Sends an immediate `ntfy` alert whenever any journey expects **more than 5% delay**, and sends an automatic **`RWP/ISB Traffic Congestion Cleared`** `ntfy` alert as soon as that corridor returns to normal flow (`<=5%` delay).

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
| `GOOGLE_MAPS_API_KEY` | Secret | Recommended | Direct Google Cloud API key with **Routes API** enabled (runs automatically during Pakistan Peak Hours: `07:30–10:00` & `16:30–19:00 PKT`) |
| `TOMTOM_API_KEY` | Secret | Recommended (Free tier) | TomTom Routing API key (runs on every 15-min run 24/7; 768 req/day vs 2,500 free req/day cap) |
| `CUSTOM_RSS_FEEDS` | Variable | Optional | Comma-separated HTTPS RSS/Atom URLs (e.g., RSS bridges for CAOTG Facebook, `@ICT_Police`, `@ctprwp`) |
| `DELAY_THRESHOLD_PCT` | Variable | Optional (default `5`) | Minimum expected journey delay % (`>5%`) to trigger congestion alerts and `<=5%` to trigger congestion-cleared alerts |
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
