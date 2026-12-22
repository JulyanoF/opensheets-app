const defaultApiInternalUrl = "http://localhost:7001";
const defaultMaximumBodySize = 8 * 1024 * 1024;
const companionInboxMaximumBodySize = 16 * 1024;
const companionInboxBatchMaximumBodySize = 256 * 1024;

class ProxyBodyTooLargeError extends Error {}

let inProcessApp: { fetch: (req: Request) => Promise<Response> } | null = null;
async function dispatchInProcess(request: Request, upstreamPath: string) {
  if (!inProcessApp) {
    const mod = await import("@openmonetis/api/app");
    inProcessApp = mod.app as never;
  }
  const url = new URL(request.url);
  url.pathname = `/${upstreamPath.replace(/^\/+/, "")}`;
  const headers = createUpstreamHeaders(request.headers);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body = hasBody
    ? normalizeEmptyBody(await readRequestBody(request, getMaximumBodySize(url.pathname)), headers)
    : undefined;
  return inProcessApp.fetch(
    new Request(url, { method: request.method, headers, body, redirect: "manual" }),
  );
}

export async function proxyApiRequest(request: Request, upstreamPath: string) {
  // On Vercel there is no separate API process: always dispatch in-process.
  // A stale API_INTERNAL_URL left in the project env must not divert the
  // proxy to a dead or self-referential upstream.
  if (process.env.VERCEL) {
    try {
      return await dispatchInProcess(request, upstreamPath);
    } catch (error) {
      if (error instanceof ProxyBodyTooLargeError)
        return Response.json(
          { error: true, message: "Request body is too large", code: "payload_too_large" },
          { status: 413 },
        );
      console.error("[api-proxy] in-process API failed", error);
      const message = error instanceof Error ? error.message : "";
      // Surface configuration errors (missing/invalid env vars) by name so a
      // broken deployment is diagnosable from the response; never leak values.
      if (/^[A-Z][A-Z0-9_]+ (is required|must be|uses an unsafe)/.test(message)) {
        return Response.json(
          { error: true, message, code: "configuration_error" },
          { status: 500 },
        );
      }
      throw error;
    }
  }
  const incomingUrl = new URL(request.url);
  const upstreamUrl = resolveUpstreamUrl(upstreamPath, incomingUrl.search);
  const headers = createUpstreamHeaders(request.headers);
  headers.set("x-forwarded-host", incomingUrl.host);
  headers.set("x-forwarded-proto", incomingUrl.protocol.slice(0, -1));

  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  try {
    const body = hasBody
      ? normalizeEmptyBody(
          await readRequestBody(request, getMaximumBodySize(upstreamUrl.pathname)),
          headers,
        )
      : undefined;
    return await fetch(upstreamUrl, {
      body,
      headers,
      method: request.method,
      redirect: "manual",
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499, statusText: "Client Closed Request" });
    }
    if (!(error instanceof ProxyBodyTooLargeError)) throw error;

    const companionCompatibilityRoute = upstreamUrl.pathname.startsWith("/api/");
    return Response.json(
      companionCompatibilityRoute
        ? { error: "Conteúdo muito grande" }
        : {
            error: true,
            message: "Request body is too large",
            code: "payload_too_large",
          },
      { status: 413 },
    );
  }
}

export function resolveUpstreamUrl(pathname: string, search: string) {
  const configuredUrl = process.env.API_INTERNAL_URL?.trim() || defaultApiInternalUrl;
  const baseUrl = new URL(configuredUrl);

  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new Error("API_INTERNAL_URL must use HTTP or HTTPS");
  }

  baseUrl.pathname = "/";
  baseUrl.search = "";
  baseUrl.hash = "";

  const upstreamUrl = new URL(baseUrl);
  upstreamUrl.pathname = `/${pathname.replace(/^\/+/, "")}`;
  upstreamUrl.search = search;

  if (upstreamUrl.origin !== baseUrl.origin) {
    throw new Error("API proxy target must stay on API_INTERNAL_URL");
  }

  return upstreamUrl;
}

function createUpstreamHeaders(source: Headers) {
  const headers = new Headers(source);
  for (const name of [
    "cf-connecting-ip",
    "connection",
    "content-length",
    "forwarded",
    "host",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "via",
    "x-real-ip",
  ]) {
    headers.delete(name);
  }
  for (const name of [...headers.keys()]) {
    if (name.startsWith("x-forwarded-") || name.startsWith("proxy-")) headers.delete(name);
  }
  return headers;
}

function getMaximumBodySize(pathname: string) {
  if (pathname === "/api/inbox") return companionInboxMaximumBodySize;
  if (pathname === "/api/inbox/batch") return companionInboxBatchMaximumBodySize;
  const configured = Number(process.env.API_PROXY_MAX_BODY_BYTES);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : defaultMaximumBodySize;
}

/**
 * A POST with no payload (e.g. "Ler extrato agora" from an older open tab)
 * arrives with an empty body but a JSON content-type, which the API's body
 * validator rejects as malformed JSON. Forward it as a truly bodyless
 * request so optional-body routes accept it.
 */
function normalizeEmptyBody(body: ArrayBuffer, headers: Headers): ArrayBuffer | undefined {
  if (body.byteLength > 0) return body;
  headers.delete("content-type");
  return undefined;
}

async function readRequestBody(request: Request, maximumSize: number) {
  const declaredSize = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredSize) && declaredSize > maximumSize) {
    throw new ProxyBodyTooLargeError();
  }

  if (!request.body) return new ArrayBuffer(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalSize = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    totalSize += value.byteLength;
    if (totalSize > maximumSize) {
      await reader.cancel();
      throw new ProxyBodyTooLargeError();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}
