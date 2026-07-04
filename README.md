# SIGNAL — Live Channel Deck (Vercel deploy)

This folder is ready to deploy to Vercel as-is.

## What's inside

- `public/index.html` — the player (all 675 channels embedded)
- `api/proxy.js` — a serverless function that fetches streams server-side and
  re-serves them over your own https domain, so the browser never talks to
  the original (often http:// or CORS-blocked) hosts directly
- `vercel.json` — tells Vercel how to run the proxy function

## Deploy steps

1. Install the Vercel CLI if you don't have it:
   ```
   npm install -g vercel
   ```
2. From inside this folder, run:
   ```
   vercel
   ```
   Follow the prompts (link or create a project, accept the defaults).
3. Once deployed, open the URL Vercel gives you. The player will
   automatically route every stream through `/api/proxy` — no manual setup
   needed beyond the deploy itself.

Alternatively, drag this folder into the Vercel dashboard
(vercel.com → Add New → Project → deploy from local folder), or push it to a
GitHub repo and import that repo in the Vercel dashboard.

## Why the proxy matters

Without it, two browser-side restrictions block a large chunk of this
playlist when hosted over https:

- **Mixed content**: ~42% of channels here use plain `http://` URLs, which
  https pages aren't allowed to load directly.
- **CORS**: most of these CDNs don't send the headers required for a
  browser-based player to fetch their manifests directly, regardless of
  http vs https.

The proxy fixes both, because the *server* (not the browser) is the one
making the actual request to the stream's origin, and server-to-server
requests aren't subject to either restriction.

## What the proxy can't fix

- **Geo-blocked channels** — if a stream only serves requests from a specific
  country, it'll reject your Vercel server's IP the same way it'd reject yours,
  just from a different location. Vercel's default regions are in the US; a
  channel locked to Bangladesh/India may refuse the datacenter entirely.
- **Datacenter-IP blocks** — some CDNs specifically reject requests from known
  cloud/datacenter IP ranges (Vercel, AWS, etc.) to stop exactly this kind of
  proxying. VLC connecting from your home IP isn't subject to that.
- **Token / session-gated streams** — links that embed a short-lived auth token
  or require a login cookie will work briefly then expire, or fail outright.
- **Genuinely dead/offline channels** — free IPTV aggregator links churn
  constantly; some simply aren't broadcasting anymore.
- **DASH (.mpd) streams** — this player only decodes HLS (.m3u8).

This is why "works in VLC" doesn't guarantee "works here": VLC connects
directly from your home network with no browser rules and no datacenter-IP
stigma. The proxy removes the *browser* restrictions (CORS, mixed content) but
cannot change the origin server's own rules about *who* it serves.

## Why a channel might still fail after deploying

The player now tells you which case you're hitting. If you see "the proxy
couldn't retrieve this stream," that's an origin-side block (geo, token,
datacenter-IP) — not fixable from here. If many channels do work, the proxy is
functioning correctly and the failures are origin restrictions on those
specific streams.

## Hostinger note

Hostinger's standard shared hosting plans serve static files only and can't
run a Node.js serverless function like `api/proxy.js`. If Hostinger is a hard
requirement, you'd need their VPS or Cloud Hosting tier (something that runs
Node), or you'd run the proxy on Vercel and just point your Hostinger domain
at it. Vercel's free tier handles this project's needs directly.
