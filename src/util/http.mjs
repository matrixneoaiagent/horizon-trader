/** Fetch helpers with explicit timeouts and no hidden retries by default. */

export class HttpError extends Error {
  constructor(message, { status, url, body } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

export async function fetchJson(url, options = {}) {
  const {
    timeoutMs = 8000,
    headers = {},
    method = "GET",
    body,
    fetchImpl = globalThis.fetch
  } = options;

  if (typeof fetchImpl !== "function") {
    throw new HttpError("No fetch implementation available", { url });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method,
      body,
      headers: {
        accept: "application/json",
        "user-agent": "horizon-trader/0.1 (+https://github.com/)",
        ...headers
      },
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) {
      throw new HttpError(`HTTP ${res.status} for ${url}`, {
        status: res.status,
        url,
        body: text.slice(0, 400)
      });
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new HttpError(`Invalid JSON from ${url}: ${error.message}`, { url, body: text.slice(0, 400) });
    }
  } catch (error) {
    if (error.name === "AbortError") {
      throw new HttpError(`Request timed out after ${timeoutMs}ms: ${url}`, { url });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url, options = {}) {
  const { timeoutMs = 8000, fetchImpl = globalThis.fetch, headers = {} } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { "user-agent": "horizon-trader/0.1", ...headers },
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) throw new HttpError(`HTTP ${res.status} for ${url}`, { status: res.status, url, body: text.slice(0, 200) });
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function withRetry(fn, { attempts = 3, baseDelayMs = 250 } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn(i);
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** i));
      }
    }
  }
  throw lastError;
}
