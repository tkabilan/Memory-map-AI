<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# MemoryMap AI

Explore the World. Remember Everything.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies (Node.js 22+ required):
   `npm install`
2. Copy `.env.example` to `.env.local` and set:
   - `GEMINI_API_KEY` (server-side Gemini AI key)
   - `VITE_GOOGLE_MAPS_API_KEY` (Google Maps Platform key)
3. Run in development:
   `npm run dev`

## Deploy from GitHub to Vercel (Custom Domain)

This repository includes `vercel.json` and `/api/index.ts` so all `/api/*` AI & geocoding routes run automatically as Vercel Serverless Functions alongside your React frontend:

1. Push this repo to **GitHub** and import it in **Vercel**.
2. Keep Framework Preset as **Vite** (`npm run build` → `dist`).
3. In **Vercel Project → Settings → Environment Variables**, add:
   - `GEMINI_API_KEY` (your Gemini AI Studio / Google AI API key)
   - `VITE_GOOGLE_MAPS_API_KEY` (your Google Maps Platform API key)
   - Redeploy once after adding environment variables so Vite bakes `VITE_GOOGLE_MAPS_API_KEY` into the frontend bundle.
4. **Authorize your Vercel & custom domain for Google Maps:**
   - In Google Cloud Console → **APIs & Services → Credentials**, open your Google Maps API key and add `https://*.vercel.app/*`, `https://yourdomain.com/*`, and `https://*.yourdomain.com/*` under **Website restrictions (HTTP referrers)**, with **Maps JavaScript API**, **Places API (New)**, **Routes API**, and **Street View** enabled.

## Deploy to Node Hosting (Cloud Run, Render, Railway, or VPS)

- Build command: `npm run build`
- Start command: `npm start` (`node server.ts`, requires Node.js 22+)
- Add `GEMINI_API_KEY` and `VITE_GOOGLE_MAPS_API_KEY` in your host's Environment Variables / Secrets panel.
- Note: Never commit `.env` or `.env.local` to GitHub (`.gitignore` already excludes them).
