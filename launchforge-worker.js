/**
 * LaunchForge Gemini proxy for Cloudflare Workers.
 * Set GEMINI_API_KEY as a Worker secret (never commit the value).
 * Set ALLOWED_ORIGIN to the exact GitHub Pages origin, e.g. https://ACCOUNT.github.io
 */
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGIN || "").trim();
  const permitted = allowed && origin === allowed;
  return {
    "Access-Control-Allow-Origin": permitted ? origin : "null",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (origin !== (env.ALLOWED_ORIGIN || "").trim()) {
      return Response.json({ error: "Origin not allowed" }, { status: 403, headers: cors });
    }
    if (new URL(request.url).pathname !== "/api/chat" || request.method !== "POST") {
      return Response.json({ error: "Not found" }, { status: 404, headers: cors });
    }
    if (!env.GEMINI_API_KEY) return Response.json({ error: "Server Gemini secret is missing" }, { status: 503, headers: cors });

    let body;
    try { body = await request.json(); }
    catch { return Response.json({ error: "Invalid JSON" }, { status: 400, headers: cors }); }
    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      return Response.json({ error: "Missing conversation contents" }, { status: 400, headers: cors });
    }

    let lastError = "Gemini request failed";
    for (const model of MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      try {
        const upstream = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({
            system_instruction: body.system_instruction,
            contents: body.contents,
            generationConfig: body.generationConfig || { temperature: 0.55, maxOutputTokens: 2048 }
          })
        });
        const data = await upstream.json().catch(() => ({}));
        if (upstream.ok) {
          const text = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
          if (text) return Response.json({ text, model }, { headers: cors });
          lastError = data?.promptFeedback?.blockReason || "Gemini returned an empty response";
          continue;
        }
        lastError = data?.error?.message || `Gemini HTTP ${upstream.status}`;
        if (upstream.status === 404) continue;
        const status = upstream.status === 429 ? 429 : (upstream.status === 400 ? 400 : 502);
        return Response.json({ error: lastError }, { status, headers: cors });
      } catch (error) {
        lastError = error?.message || "Upstream connection failed";
      }
    }
    return Response.json({ error: lastError }, { status: 502, headers: cors });
  }
};
