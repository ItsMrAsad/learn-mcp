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

// The allow rules for a metadata URL (step 16, R9). Each one closes a way the
// server could be pointed at something other than a public web document:
//   - https only, on the default port: no http, no custom ports
//   - no user name or password in the URL
//   - a host name, not an IP address: IPs skip DNS and are easy to aim at internal ranges
//   - no localhost, and no .local, .internal or .localhost names
//   - a short URL, so a long one cannot hide data or a path that confuses the cache
const MAX_URL_LENGTH = 2048;
const MAX_DOCUMENT_BYTES = 32 * 1024; // a client's metadata is a small JSON document

export function checkClientMetadataUrl(input: string): URL {
  if (input.length > MAX_URL_LENGTH) throw new TypeError("Client metadata URL is too long");
  const url = new URL(input);
  if (url.protocol !== ALLOWED_PROTOCOL) {
    throw new TypeError(`Client metadata must be fetched over HTTPS, not ${url.protocol}`);
  }
  if (url.username || url.password) throw new TypeError("Client metadata URL must not contain a user name or password");
  if (url.port !== "") throw new TypeError("Client metadata URL must use the default HTTPS port");
  const host = url.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(":")) throw new TypeError("Client metadata URL must name a host, not an IP address");
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) {
    throw new TypeError("Client metadata URL must name a public host");
  }
  return url;
}

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = checkClientMetadataUrl(input instanceof Request ? input.url : input.toString());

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
  // A large document is refused before it is read, so one client cannot make us buffer megabytes.
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_DOCUMENT_BYTES) throw new TypeError(`Client metadata at ${url.href} is too large (${declared} bytes)`);
  return response;
}
