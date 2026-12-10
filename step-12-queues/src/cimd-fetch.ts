// Fetches a client's metadata document (CIMD) for Better Auth's cimd() plugin.
//
// Better Auth ships a Node version that resolves DNS itself and pins the
// address. Workers have no DNS API, so this is the Workers version. Cloudflare's
// fetch() already refuses to connect to private and loopback addresses, which
// covers the server-side request forgery risk that DNS pinning protects
// against in Node.

const ALLOWED_PROTOCOL = "https:";
const TIMEOUT_MS = 5_000;
// A redirect could send our server somewhere the client chose, so we never
// follow one. 304 Not Modified is NOT a redirect: the plugin revalidates a
// cached document with If-None-Match and expects 304 back.
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== ALLOWED_PROTOCOL) {
    throw new TypeError(`Client metadata must be fetched over HTTPS, not ${url.protocol}`);
  }

  const response = await fetch(url.toString(), {
    ...init,
    method: "GET",
    // Hand redirects back to us instead of following them.
    redirect: "manual",
    signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  });

  if (REDIRECT_STATUSES.has(response.status)) {
    throw new TypeError(`Client metadata at ${url.href} redirected (${response.status}); redirects are refused`);
  }
  return response;
}
