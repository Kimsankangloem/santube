# SanTube (YouTube Data API v3 + Keyless Fallback)

A dark, mobile-friendly YouTube-style video browser built with Next.js.

- **With `YOUTUBE_API_KEY` set (recommended for deployed sites):** Uses the official YouTube Data API v3 strictly on the server — visitors never see or enter a key, and it works reliably on cloud hosts like Vercel.
- **Without `YOUTUBE_API_KEY` set:** Automatically falls back to keyless `youtubei.js` for local testing.

## Requirements
- **Node.js 20.9 or newer** (`node -v`)

## Step 1: Get a free YouTube Data API v3 key
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and sign in.
2. Create a **New Project** (e.g., `SanTube`).
3. Go to **APIs & Services → Library**, search **YouTube Data API v3**, and click **Enable**.
4. Go to **APIs & Services → Credentials → Create Credentials → API key**, then copy your key.
5. Click **Edit** on the key:
   - Under **API restrictions**, select **Restrict key** and check **YouTube Data API v3**.
   - Under **Application restrictions**, leave it as **None** (do **not** set "Websites", because SanTube calls the API from the Next.js server, not the browser).

## Step 2: Run locally
1. Copy `.env.example` to `.env.local` in the `santube` folder and paste your key:
   ```env
   YOUTUBE_API_KEY=AIzaSy...your_key_here
   ```
2. Install packages and start the app:
   ```bash
   npm install
   npm run dev
   ```
3. Open **http://localhost:3000** in your browser.

## Step 3: Deploy once (Vercel) — never enter the key again
1. Push the `santube` folder to a GitHub repository (`.gitignore` automatically excludes `.env.local` so your key stays private).
2. Import the repo in [Vercel](https://vercel.com/).
3. Before clicking **Deploy**, open **Environment Variables** and add:
   - **Key:** `YOUTUBE_API_KEY`
   - **Value:** *(paste your API key)*
4. Click **Deploy**. Vercel saves the key encrypted on the server and reuses it on every future deploy automatically.

## Quota-friendly design
- **Home feed, Channel pages, and Watch pages** use `videos.list`, `channels.list`, and `playlistItems.list` (1 unit each from the 10,000-unit daily pool, **0** `search.list` calls).
- **Search** uses 1 `search.list` call per unique query (cached for 5 minutes in memory) and filters out non-embeddable and age-restricted videos.
