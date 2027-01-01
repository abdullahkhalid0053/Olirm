// Olirm Cloudflare Pages Edge Worker (_worker.js)
// Adds Edge WAF checks, security headers, clean /app routing, and /api/* service binding proxy.

export const PAGES_SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Permitted-Cross-Domain-Policies": "none",
};

export const RESOURCE_SHARD_REPOS = {
  p2: "abdullahkhalid0053/olirm-papers-2",
  p3: "abdullahkhalid0053/olirm-papers-3",
  p4: "abdullahkhalid0053/olirm-papers-4",
  p5: "abdullahkhalid0053/olirm-papers-5",
  p6: "abdullahkhalid0053/olirm-papers-6",
  p7: "abdullahkhalid0053/olirm-papers-7",
  p8: "abdullahkhalid0053/olirm-papers-8",
  p9: "abdullahkhalid0053/olirm-papers-9",
  p10: "abdullahkhalid0053/olirm-papers-10",
  p11: "abdullahkhalid0053/olirm-papers-11",
  p12: "abdullahkhalid0053/olirm-papers-12",
};

export function resolveResourceUpstream(pathname = "") {
  const p = String(pathname || "");
  if (p === "/resources/manifest.json") {
    return {
      type: "manifest",
      url: "https://raw.githubusercontent.com/abdullahkhalid0053/Olirm/main/docs/resources/manifest.json",
    };
  }
  const shardMatch = p.match(/^\/resources\/(p(?:[2-9]|[1-9][0-9]+))\/(.+)$/);
  if (shardMatch) {
    const shard = shardMatch[1];
    const rest = shardMatch[2];
    const repo = Object.prototype.hasOwnProperty.call(RESOURCE_SHARD_REPOS, shard)
      ? RESOURCE_SHARD_REPOS[shard]
      : "";
    if (!repo || !rest || rest.startsWith("/") || rest.includes("..") || rest.includes("\\") || rest.includes("\0")) {
      return null;
    }
    return {
      type: "shard",
      shard,
      repo,
      url: "https://raw.githubusercontent.com/" + repo + "/main/resources/" + rest,
    };
  }
  return {
    type: "legacy",
    url: "https://abdullahkhalid0053.github.io/Olirm" + p,
  };
}

export function getPagesCsp(pathname = "/") {
  const p = String(pathname || "/").toLowerCase();
  if (p === "/app" || p === "/app/" || p === "/voice-app.html") {
    return "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; connect-src 'self' https://olirm.pages.dev https://challenges.cloudflare.com wss://generativelanguage.googleapis.com; frame-src 'self' https://challenges.cloudflare.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
  }
  if (p === "/privacy.html" || p === "/terms.html") {
    return "default-src 'none'; style-src 'unsafe-inline'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests";
  }
  return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
}

export function getPagesPermissionsPolicy(pathname = "/") {
  const p = String(pathname || "/").toLowerCase();
  if (p === "/app" || p === "/app/" || p === "/voice-app.html") {
    return "camera=(), geolocation=(self), microphone=(self)";
  }
  return "camera=(), geolocation=(), microphone=()";
}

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

function applyPagesHeaders(response, { pathname = "/", noStore = false, extra = null } = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(PAGES_SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  headers.set("Content-Security-Policy", getPagesCsp(pathname));
  headers.set("Permissions-Policy", getPagesPermissionsPolicy(pathname));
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

export function checkEdgeWaf(request, url) {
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
    // Enforce HTTPS for all non-local traffic
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      const httpsUrl = "https://" + url.host + url.pathname + url.search;
      return new Response(null, {
        status: 301,
        headers: {
          Location: httpsUrl,
          "Cache-Control": "public, max-age=300",
          ...PAGES_SECURITY_HEADERS,
          "Content-Security-Policy": getPagesCsp(url.pathname),
          "Permissions-Policy": getPagesPermissionsPolicy(url.pathname),
        },
      });
    }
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
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
            "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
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

    // Canonical redirect: /app/ -> /app so relative asset paths resolve from root
    if (url.pathname === "/app/") {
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
    if (url.pathname === "/app") {
      const assetUrl = new URL("/voice-app.html", url.origin);
      const assetReq = new Request(assetUrl.toString(), {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: request.headers,
      });
      const resp = await env.ASSETS.fetch(assetReq);
      return applyPagesHeaders(resp, {
        pathname: url.pathname,
        extra: { "Cache-Control": "public, max-age=60, must-revalidate" },
      });
    }

    // Serve /resources/manifest.json from Pages ASSETS (with raw GitHub fallback),
    // shard PDFs (/resources/p2/*, /resources/p3/*, /resources/p4/*) from dedicated GitHub repos,
    // and legacy /resources/* from fixed GitHub Pages origin with edge caching.
    if (url.pathname.startsWith("/resources/") && (request.method === "GET" || request.method === "HEAD")) {
      const target = resolveResourceUpstream(url.pathname);
      if (!target) {
        return new Response(
          JSON.stringify({ ok: false, error: "Resource shard not found." }),
          {
            status: 404,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              ...PAGES_SECURITY_HEADERS,
              "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
              "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
            },
          }
        );
      }
      if (target.type === "manifest") {
        if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
          const assetResp = await env.ASSETS.fetch(request);
          const assetCt = String((assetResp && assetResp.headers && assetResp.headers.get("content-type")) || "").toLowerCase();
          if (assetResp && assetResp.status === 200 && assetCt.includes("json")) {
            return applyPagesHeaders(assetResp, {
              pathname: url.pathname,
              extra: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=60, must-revalidate",
              },
            });
          }
        }
        const rawResp = await fetch(target.url, {
          method: request.method,
          redirect: "follow",
          cf: { cacheEverything: true, cacheTtl: 60 },
        });
        return applyPagesHeaders(rawResp, {
          pathname: url.pathname,
          extra: rawResp.status === 200
            ? {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=60, must-revalidate",
              }
            : null,
        });
      }
      const fwdHeaders = new Headers();
      for (const h of ["Range", "If-None-Match", "If-Modified-Since", "Accept"]) {
        const val = request.headers.get(h);
        if (val) fwdHeaders.set(h, val);
      }
      const upstreamUrl = target.type === "legacy" ? target.url + url.search : target.url;
      const cfOpts =
        target.type === "shard"
          ? { cacheEverything: true, cacheTtlByStatus: { "200-299": 86400, "404": 5, "500-599": 0 } }
          : { cacheEverything: true, cacheTtl: 3600 };
      const upstreamResp = await fetch(upstreamUrl, {
        method: request.method,
        headers: fwdHeaders,
        redirect: "follow",
        cf: cfOpts,
      });
      const isOkPdf =
        target.type === "shard" &&
        (upstreamResp.status === 200 || upstreamResp.status === 206) &&
        url.pathname.toLowerCase().endsWith(".pdf");
      return applyPagesHeaders(upstreamResp, {
        pathname: url.pathname,
        extra: isOkPdf
          ? {
              "Content-Type": "application/pdf",
              "Content-Disposition": "inline",
              "Cache-Control": "public, max-age=86400",
            }
          : null,
      });
    }

    // Default static asset delivery with HSTS + strict HTTP CSP + baseline security headers
    const assetResp = await env.ASSETS.fetch(request);
    return applyPagesHeaders(assetResp, { pathname: url.pathname });
  },
};
