// Olirm Cloudflare Pages Edge Worker (_worker.js)
// Adds Edge WAF checks, security headers, clean /app routing, and /api/* service binding proxy.

const PAGES_SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Permitted-Cross-Domain-Policies": "none",
};

const EDGE_WAF_BLOCKED_PATHS = [
  /\/\.env(\b|\/|\.)/i,
  /\/\.git(\b|\/)/i,
  /\/\.htaccess/i,
  /\/\.htpasswd/i,
  /\/wp-admin(\b|\/)/i,
  /\/wp-login\.php/i,
  /\/xmlrpc\.php/i,
  /\/phpmyadmin(\b|\/)/i,
  /\/actuator(\b|\/)/i,
  /\/etc\/passwd/i,
  /\/proc\/self/i,
];

const EDGE_WAF_BAD_UA = /(sqlmap|nikto|acunetix|masscan|zgrab|\bnmap\b|nessus|havij|dirbuster)/i;
const EDGE_WAF_SQLI_XSS = /(\bunion\s+(?:all\s+)?select\b|<\s*script\b|javascript\s*:|\bonerror\s*=|\bonload\s*=|\bdocument\.cookie\b|\/\*\!)/i;

function applyPagesHeaders(response, { noStore = false, extra = null } = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(PAGES_SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  if (noStore) headers.set("Cache-Control", "no-store");
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function checkEdgeWaf(request, url) {
  if (request.url.length > 2048) {
    return { blocked: true, status: 414, reason: "URL too long" };
  }
  const method = String(request.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST" && method !== "OPTIONS" && method !== "HEAD") {
    return { blocked: true, status: 405, reason: "Method not allowed" };
  }
  const ua = String(request.headers.get("User-Agent") || "");
  if (ua && EDGE_WAF_BAD_UA.test(ua)) {
    return { blocked: true, status: 403, reason: "Blocked user agent" };
  }
  const rawPath = url.pathname || "/";
  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return { blocked: true, status: 400, reason: "Malformed URL encoding" };
  }
  if (
    rawPath.includes("\0") ||
    decodedPath.includes("\0") ||
    /(^|\/)\.\.(\/|$)/.test(decodedPath) ||
    /%2e%2e/i.test(rawPath)
  ) {
    return { blocked: true, status: 403, reason: "Path traversal blocked" };
  }
  for (const rx of EDGE_WAF_BLOCKED_PATHS) {
    if (rx.test(decodedPath)) {
      return { blocked: true, status: 403, reason: "Forbidden resource path" };
    }
  }
  // Skip query inspection for OAuth callback routes whose code/state are opaque provider tokens
  const isOAuthCallback =
    rawPath === "/api/auth/google/callback" || rawPath === "/api/auth/apple/callback";
  if (!isOAuthCallback) {
    let decodedQuery = "";
    try {
      decodedQuery = decodeURIComponent(url.search || "");
    } catch {
      return { blocked: true, status: 400, reason: "Malformed query encoding" };
    }
    if (EDGE_WAF_SQLI_XSS.test(decodedPath) || EDGE_WAF_SQLI_XSS.test(decodedQuery)) {
      return { blocked: true, status: 403, reason: "Suspicious request pattern blocked" };
    }
  }
  return { blocked: false };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const waf = checkEdgeWaf(request, url);
    if (waf.blocked) {
      return new Response(
        JSON.stringify({ ok: false, error: "Request blocked by security policy." }),
        {
          status: waf.status,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...PAGES_SECURITY_HEADERS,
          },
        }
      );
    }

    // Route API and /health requests to the bound Worker service
    if (url.pathname.startsWith("/api/") || url.pathname === "/health") {
      if (env && env.API && typeof env.API.fetch === "function") {
        return env.API.fetch(request);
      }
      return new Response(
        JSON.stringify({ ok: false, error: "API service binding unavailable." }),
        {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8", ...PAGES_SECURITY_HEADERS },
        }
      );
    }

    // Canonical redirect: /voice-app.html -> /app
    if (url.pathname === "/voice-app.html") {
      const dest = "https://" + url.host + "/app" + url.search;
      return new Response(null, {
        status: 301,
        headers: {
          Location: dest,
          "Cache-Control": "public, max-age=300",
          ...PAGES_SECURITY_HEADERS,
        },
      });
    }

    // Clean /app route serves /voice-app.html from Pages ASSETS
    if (url.pathname === "/app" || url.pathname === "/app/") {
      const assetUrl = new URL("/voice-app.html", url.origin);
      const assetReq = new Request(assetUrl.toString(), {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: request.headers,
      });
      const resp = await env.ASSETS.fetch(assetReq);
      return applyPagesHeaders(resp, {
        extra: { "Cache-Control": "public, max-age=60, must-revalidate" },
      });
    }

    // Proxy /resources/* to fixed GitHub Pages origin with edge caching (preserves PDFs >25 MiB)
    if (url.pathname.startsWith("/resources/") && (request.method === "GET" || request.method === "HEAD")) {
      const upstreamUrl = "https://abdullahkhalid0053.github.io/Olirm" + url.pathname + url.search;
      const fwdHeaders = new Headers();
      for (const h of ["Range", "If-None-Match", "If-Modified-Since", "Accept"]) {
        const val = request.headers.get(h);
        if (val) fwdHeaders.set(h, val);
      }
      const upstreamResp = await fetch(upstreamUrl, {
        method: request.method,
        headers: fwdHeaders,
        redirect: "follow",
        cf: { cacheEverything: true, cacheTtl: 3600 },
      });
      return applyPagesHeaders(upstreamResp);
    }

    // Default static asset delivery with HSTS + baseline security headers
    const assetResp = await env.ASSETS.fetch(request);
    return applyPagesHeaders(assetResp);
  },
};
