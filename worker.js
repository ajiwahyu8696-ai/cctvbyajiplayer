export default {
  async fetch(request) {
    const reqUrl = new URL(request.url);
    const originHeader = request.headers.get("Origin") || "";

    const allowedOrigins = [
      "https://ajiwahyu8696-ai.github.io",
      "http://localhost",
      "http://127.0.0.1"
    ];
    const isAllowed = !originHeader || allowedOrigins.some(o => originHeader.startsWith(o));

    const corsHeaders = {
      "Access-Control-Allow-Origin": isAllowed ? (originHeader || "*") : "https://ajiwahyu8696-ai.github.io",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Expose-Headers": "*"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const targetUrl = reqUrl.searchParams.get("url");
    if (!targetUrl) {
      return new Response(
        "CCTV Proxy Aktif. Gunakan format: ?url=LINK_STREAM&ref=LINK_REFERER",
        { status: 400, headers: corsHeaders }
      );
    }

    let parsedTarget;
    try {
      parsedTarget = new URL(targetUrl);
    } catch (e) {
      return new Response("URL target tidak valid", { status: 400, headers: corsHeaders });
    }

    const customRef = reqUrl.searchParams.get("ref");
    const spoofedReferer = customRef || `${parsedTarget.protocol}//${parsedTarget.host}/`;
    const spoofedOrigin = customRef ? new URL(customRef).origin : `${parsedTarget.protocol}//${parsedTarget.host}`;

    const fetchHeaders = new Headers({
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      "Accept": "*/*",
      "Referer": spoofedReferer,
      "Origin": spoofedOrigin
    });

    try {
      const upstreamRes = await fetch(targetUrl, {
        method: "GET",
        headers: fetchHeaders,
        redirect: "follow"
      });

      const contentType = upstreamRes.headers.get("content-type") || "";
      const newHeaders = new Headers(upstreamRes.headers);

      newHeaders.delete("X-Frame-Options");
      newHeaders.delete("Content-Security-Policy");
      newHeaders.delete("Content-Length");

      Object.entries(corsHeaders).forEach(([k, v]) => newHeaders.set(k, v));

      if (parsedTarget.pathname.toLowerCase().endsWith(".m3u8") || contentType.toLowerCase().includes("mpegurl")) {
        const text = await upstreamRes.text();
        const finalUrl = upstreamRes.url || targetUrl;
        const baseUrl = finalUrl.substring(0, finalUrl.lastIndexOf("/") + 1);
        const refQuery = customRef ? `&ref=${encodeURIComponent(customRef)}` : "";

        const rewrittenLines = text.split(/\r?\n/).map(line => {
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
        });

        newHeaders.set("Content-Type", "application/vnd.apple.mpegurl");
        return new Response(rewrittenLines.join("\n"), {
          status: upstreamRes.status,
          headers: newHeaders
        });
      }

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: newHeaders
      });

    } catch (err) {
      return new Response("Gagal menghubungi server CCTV: " + err.message, {
        status: 502,
        headers: corsHeaders
      });
    }
  }
};
