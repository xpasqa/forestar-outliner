/**
 * Cloudflare Pages Function: forwards /api/* to the Forestar API on the VM.
 *
 * Keeping the API under the same origin as the app means the session cookie
 * stays first-party (HttpOnly, SameSite=Lax, Secure) and no CORS is needed.
 * The shared PROXY_SECRET lets the VM refuse requests that skip Pages.
 *
 * Environment (Pages project settings):
 *   API_ORIGIN    e.g. https://129-146-1-2.sslip.io   (variable)
 *   PROXY_SECRET  same value as on the VM             (secret)
 */
export async function onRequest({ request, env }) {
  if (!env.API_ORIGIN || !env.PROXY_SECRET) {
    return new Response(JSON.stringify({ error: { code: "not_configured", message: "API_ORIGIN / PROXY_SECRET not set" } }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, env.API_ORIGIN);

  const headers = new Headers(request.headers);
  headers.delete("Host");
  headers.set("X-Forestar-Proxy", env.PROXY_SECRET);
  headers.set("X-Forestar-Client-IP", request.headers.get("CF-Connecting-IP") ?? "");

  // Bodies and server-sent events stream straight through.
  return fetch(target, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });
}
