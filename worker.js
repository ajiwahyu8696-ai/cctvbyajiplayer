export default {
  async fetch(request) {
    const reqUrl = new URL(request.url);
    const originHeader = request.headers.get("Origin") || "";

    const corsHeaders = {
      "Access-Control-Allow-Origin": originHeader || "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Expose-Headers": "*"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const targetUrl = reqUrl.searchParams.get("url");
    if (!targetUrl) {
      return new Response("CCTV Proxy Aktif (HTML Iframe Unblocker + HLS)", { status: 200, headers: corsHeaders });
    }

    let parsedTarget;
    try {
      parsedTarget = new URL(targetUrl);
    } catch (e) {
      return new Response("URL tidak valid", { status: 400, headers: corsHeaders });
    }

    const customRef = reqUrl.searchParams.get("ref");
    const spoofedOrigin = customRef ? new URL(customRef).origin : `${parsedTarget.protocol}//${parsedTarget.host}`;
    const spoofedReferer = customRef || `${spoofedOrigin}/`;

    const upstreamRes = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36",
        "Accept": "*/*",
        "Referer": spoofedReferer,
        "Origin": spoofedOrigin
      },
      redirect: "follow"
    });

    const contentType = (upstreamRes.headers.get("content-type") || "").toLowerCase();
    const newHeaders = new Headers(upstreamRes.headers);

    newHeaders.delete("X-Frame-Options");
    newHeaders.delete("Content-Security-Policy");
    newHeaders.delete("Content-Security-Policy-Report-Only");
    newHeaders.delete("Content-Length");
    Object.entries(corsHeaders).forEach(([k, v]) => newHeaders.set(k, v));

    if (contentType.includes("text/html")) {
      let html = await upstreamRes.text();
      const baseOrigin = `${parsedTarget.protocol}//${parsedTarget.host}/`;
      const wsProto = parsedTarget.protocol === "https:" ? "wss:" : "ws:";
      const targetWsHost = `${wsProto}//${parsedTarget.host}`;

      // Suntikkan <base> + perbaikan parameter URL (?src=...) & WebSocket langsung ke server target
      const injectScript = `
<base href="${baseOrigin}">
<script>
(function() {
  const realSearch = ${JSON.stringify(parsedTarget.search)};
  const targetWsBase = ${JSON.stringify(targetWsHost)};
  const workerHost = location.host;

  // 1. Kembalikan parameter ?src=... agar dibaca oleh script player asli
  try {
    history.replaceState(null, "", location.pathname + realSearch);
  } catch (e) {}

  // 2. Arahkan koneksi WebSocket langsung ke server Kemenhub (IP HP Indonesia)
  const OrigWS = window.WebSocket;
  window.WebSocket = function(wsUrl, protocols) {
    let fixedUrl = String(wsUrl);
    if (fixedUrl.includes(workerHost)) {
      fixedUrl = fixedUrl.replace(/^wss?:\\/\\/[^/]+/i, targetWsBase);
    } else if (fixedUrl.startsWith("/")) {
      fixedUrl = targetWsBase + fixedUrl;
    }
    return protocols ? new OrigWS(fixedUrl, protocols) : new OrigWS(fixedUrl);
  };
  window.WebSocket.prototype = OrigWS.prototype;
})();
</script>`;

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, match => `${match}\n${injectScript}`);
      } else {
        html = `${injectScript}\n${html}`;
      }

      newHeaders.set("Content-Type", "text/html; charset=utf-8");
      return new Response(html, { status: upstreamRes.status, headers: newHeaders });
    }

    if (parsedTarget.pathname.toLowerCase().endsWith(".m3u8") || contentType.includes("mpegurl")) {
      const text = await upstreamRes.text();
      const finalUrl = upstreamRes.url || targetUrl;
      const baseUrl = finalUrl.substring(0, finalUrl.lastIndexOf("/") + 1);
      const refQuery = customRef ? `&ref=${encodeURIComponent(customRef)}` : "";

      const rewritten = text.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith("#")) {
          return line.replace(/URI="([^"]+)"/gi, (_, uri) => {
            const absUri = uri.startsWith("http") ? uri : new URL(uri, baseUrl).href;
            return `URI="${reqUrl.origin}/?url=${encodeURIComponent(absUri)}${refQuery}"`;
          });
        }
        const absSegUrl = trimmed.startsWith("http") ? trimmed : new URL(trimmed, baseUrl).href;
        return `${reqUrl.origin}/?url=${encodeURIComponent(absSegUrl)}${refQuery}`;
      }).join("\n");

      newHeaders.set("Content-Type", "application/vnd.apple.mpegurl");
      return new Response(rewritten, { status: upstreamRes.status, headers: newHeaders });
    }

    return new Response(upstreamRes.body, { status: upstreamRes.status, headers: newHeaders });
  }
};
