# Twin Cities Traffic Watch (Rawalpindi & Islamabad)

100% standalone, GitHub Actions-powered roadblock, slow traffic, and VIP movement monitor for major Rawalpindi and Islamabad corridors — with **zero dependency on Google AI Studio** and instant commuter alerts via `ntfy.sh`.

## How It Runs Independently on GitHub Actions

`.github/workflows/traffic-monitor.yml` runs `scripts/monitor.mjs` every **15 minutes** on GitHub's hosted runners using pure Node.js 22 (zero npm dependencies needed for monitoring):

1. **Live `@shaheryarhassan` (Shehryar Hassan / #CAOTG) X/Twitter Tweet Forwarder (`x-tweet-fetcher` Methodology — Zero X API Keys Required):**
   - Uses the [`ythx-101/x-tweet-fetcher`](https://github.com/ythx-101/x-tweet-fetcher) multi-backend architecture (Nitter / Browser Snapshot timeline discovery + FxTwitter API hydration `api.fxtwitter.com`) to fetch every new tweet from [`https://x.com/shaheryarhassan`](https://x.com/shaheryarhassan?lang=en) (#ChampAlertsOnTheGo / #CAOTG) without X login or paid X API keys, sending each new tweet straight to your `ntfy` topic with a one-tap link and 500-ID incremental cache deduplication.
2. **24/7 Live Bidirectional Google Maps Routes API v2 (`2,880 calls/month < 5,000 free tier`):**
   - Google's `Routes: Compute Routes Pro` (`TRAFFIC_AWARE`) allows up to **25 intermediate waypoints** in a single `computeRoutes` HTTP request and provides **5,000 free calls/month**.
   - `scripts/monitor.mjs` chains all **9 bidirectional corridors (18 directional legs: `Outbound A → B` and `Inbound B → A`)** into **1 single multi-waypoint `computeRoutes` request per run** (24 intermediate stopovers).
   - Running every 15 minutes **24/7 (both peak and off-peak hours, 96 runs/day)** consumes only **`96 × 1 = 96 calls/day ≈ 2,880 calls/month`** — only **57%** of Google's 5,000/month free tier!
3. **Per-Route Congestion (`>10%` Delay) & Congestion-Cleared (`<=10%`) Push Alerts:** Tracks active congestion per corridor and direction in `.monitor-state.json` via Actions Cache. Sends a **separate `ntfy` notification for each route** whenever any journey expects **more than 10% delay**, and sends a **separate `CLEARED: <Route>` `ntfy` notification** for each route as soon as that corridor returns to normal flow (`<=10%` delay).

## Monitored Focus Corridors (Both Directions — 18 Directional Legs)

1. **Old Airport Road (Rawalpindi)** — Chaklala Scheme III / Nur Khan Base ↔ Koral Chowk
2. **Rawal Road (Rawalpindi)** — Old Airport Rd Turn (Chaklala) ↔ Chandni Chowk (Murree Rd)
3. **Gulberg Avenue (Islamabad)** — Gulberg Greens Gate ↔ Islamabad Expressway Link
4. **Islamabad Highway (Expressway)** — Faizabad / Zero Point ↔ Koral Chowk
5. **9th Avenue (Islamabad)** — IJP Road / Faqir Aipee Rd ↔ Sector F-8 / Jinnah Ave
6. **Murree Road (Rawalpindi)** — Committee Chowk / Chandni Chowk ↔ Faizabad Interchange
7. **Club Road (Islamabad)** — Rawal Dam Chowk ↔ Kashmir Chowk / Serena Link
8. **Srinagar Highway (Islamabad)** — Serena Chowk / Zero Point ↔ Sector G-13 / M-1 Link
9. **Jinnah Avenue (Islamabad)** — D-Chowk / Blue Area / Centaurus ↔ F-10 Markaz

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
| `GOOGLE_MAPS_API_KEY` | Secret | Required | Direct Google Cloud API key with **Routes API** enabled (runs on every 15-min run 24/7 using 1 batched multi-waypoint call/run across all 9 corridors = 2,880 calls/month < 5,000 free cap) |
| `DELAY_THRESHOLD_PCT` | Variable | Optional (default `10`) | Minimum expected journey delay % (`>10%`) to trigger separate per-route congestion alerts and `<=10%` to trigger separate per-route congestion-cleared alerts |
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
