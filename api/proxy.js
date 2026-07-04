// api/proxy.js
// Server-side stream proxy for Vercel.
//
// Fetches the target URL (manifest or segment) on the server, where browser
// rules like CORS and http/https mixed-content do not apply, and re-serves it
// to the browser over this site's own https origin. For .m3u8 manifests it
// rewrites the URLs inside so sub-playlists and segments also route back
// through this proxy instead of pointing straight at the (often CORS-blocked
// or http-only) origin host.

const UPSTREAM_TIMEOUT_MS = 12000;

export default async function handler(req, res) {
  // CORS preflight / OPTIONS — answer immediately so the browser proceeds.
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.status(204).end();
    return;
  }

  const target = req.query.url;
  if (!target) {
    setCors(res);
    res.status(400).send('Missing url parameter');
    return;
  }

  let targetUrl;
  try {
    targetUrl = new URL(target);
  } catch (e) {
    setCors(res);
    res.status(400).send('Invalid url parameter');
    return;
  }

  if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
    setCors(res);
    res.status(400).send('Unsupported protocol');
    return;
  }

  // Abort the upstream fetch if it hangs, so a stuck origin returns a fast
  // error to hls.js instead of holding the serverless function open until the
  // platform kills it (which surfaces in the player as "stuck forever").
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstreamHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      'Accept': '*/*',
    };

    // Forward Range requests (used by some HLS segments / fMP4 init) so byte
    // ranges work instead of returning the whole resource or failing.
    if (req.headers['range']) {
      upstreamHeaders['Range'] = req.headers['range'];
    }

    // Many CDNs gate playback on a Referer/Origin matching the stream's own
    // host. Spoof Referer to the stream's own origin, which is what a native
    // player effectively does and what most of these checks expect.
    upstreamHeaders['Referer'] = targetUrl.origin + '/';
    upstreamHeaders['Origin'] = targetUrl.origin;

    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!upstream.ok && upstream.status !== 206) {
      setCors(res);
      res.status(upstream.status).send(`Upstream responded ${upstream.status}`);
      return;
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isManifest =
      targetUrl.pathname.toLowerCase().endsWith('.m3u8') ||
      targetUrl.pathname.toLowerCase().endsWith('.m3u') ||
      contentType.includes('mpegurl') ||
      contentType.includes('vnd.apple.mpegurl');

    setCors(res);
    res.setHeader('Cache-Control', 'no-store');

    if (isManifest) {
      const text = await upstream.text();
      const rewritten = rewriteManifest(text, targetUrl);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.status(200).send(rewritten);
    } else {
      // Binary passthrough for segments (.ts, .m4s, .aac, init, etc.)
      // Preserve content-length and range-related headers when present.
      res.setHeader('Content-Type', contentType || 'application/octet-stream');
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.status(upstream.status === 206 ? 206 : 200).send(buf);
    }
  } catch (err) {
    clearTimeout(timeout);
    setCors(res);
    const isAbort = err && (err.name === 'AbortError' || /abort/i.test(String(err)));
    res
      .status(isAbort ? 504 : 502)
      .send('Proxy fetch ' + (isAbort ? 'timed out' : 'failed') + ': ' + (err && err.message ? err.message : 'unknown'));
  }
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
}

function rewriteManifest(text, baseUrl) {
  const lines = text.split('\n');
  const out = lines.map((line) => {
    const trimmed = line.trim();

    if (trimmed === '') return line;

    if (trimmed.startsWith('#')) {
      // Tag lines can still reference URIs, e.g.
      //   #EXT-X-KEY:URI="https://.../key.bin"
      //   #EXT-X-MEDIA:...,URI="audio/eng.m3u8"
      //   #EXT-X-MAP:URI="init.mp4"
      if (trimmed.includes('URI="')) {
        return line.replace(/URI="([^"]+)"/g, (match, uri) => {
          const resolved = resolveUrl(uri, baseUrl);
          return `URI="/api/proxy?url=${encodeURIComponent(resolved)}"`;
        });
      }
      return line;
    }

    // A non-comment, non-empty line is a media/segment/sub-playlist URI.
    const resolved = resolveUrl(trimmed, baseUrl);
    return `/api/proxy?url=${encodeURIComponent(resolved)}`;
  });
  return out.join('\n');
}

function resolveUrl(uri, baseUrl) {
  try {
    return new URL(uri, baseUrl).toString();
  } catch (e) {
    return uri;
  }
}

export const config = {
  api: {
    responseLimit: false,
  },
};
