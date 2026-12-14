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

## Deploy from GitHub to Your Own Domain

MemoryMap AI is a full-stack app (React + Vite frontend + Express `/api/*` backend in `server.ts`).

1. **Full-Stack Hosting (Recommended — Cloud Run, Render, Railway, or VPS with Node 22+):**
   - Build command: `npm run build`
   - Start command: `npm start` (`node server.ts`)
   - Add `GEMINI_API_KEY` and `VITE_GOOGLE_MAPS_API_KEY` in your host's Environment Variables / Secrets panel.
   - Note: Never commit `.env` or `.env.local` to GitHub (`.gitignore` already excludes them).
2. **If Hosting Frontend Separately (e.g., Vercel / Netlify / Custom Static Domain):**
   - Deploy `server.ts` on Cloud Run / Render / Railway with `GEMINI_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, and `ALLOWED_ORIGINS=https://yourdomain.com`.
   - Set `VITE_API_BASE_URL=https://your-backend-url` in your frontend host's build environment variables.
3. **Google Maps Key Domain Authorization:**
   - In Google Cloud Console -> **APIs & Services -> Credentials**, open your Maps API key and add `https://yourdomain.com/*` (and `https://*.yourdomain.com/*`) under **Website restrictions (HTTP referrers)**, with Maps JavaScript API, Places API (New), Routes API, and Street View enabled.
