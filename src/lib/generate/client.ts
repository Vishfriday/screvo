/**
 * Talks to Screvo's clip server (api/clips.ts), which holds the key for the
 * video models, checks the beta list and keeps the limits. Kept free of React
 * Native imports so it can be exercised from plain Node.
 */

// www, because the bare domain redirects
export const SERVER = process.env.EXPO_PUBLIC_CLIP_SERVER || "https://www.screvo.site";

export class GenError extends Error {
  /** true when asking again later could still succeed */
  readonly retryable: boolean;
  readonly status: number;
  constructor(message: string, retryable = false, status = 0) {
    super(message);
    this.name = "GenError";
    this.retryable = retryable;
    this.status = status;
  }
}

async function call(query: string, body?: unknown): Promise<any> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 60_000);
  let res: Response;
  let data: any;
  try {
    res = await fetch(`${SERVER}/api/clips${query}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
    data = await res.json().catch(() => null);
  } catch {
    throw new GenError("Screvo can't be reached. Check your connection.", true);
  } finally {
    clearTimeout(timer);
  }
  if (res.ok && data) return data;
  // a 503 to a request is the server declining it, so there is nothing to wait for
  const unsure = res.ok || (res.status >= 500 && !(body !== undefined && res.status === 503));
  throw new GenError(data?.error ?? "Clips aren't available right now. Try again later.", unsure, res.status);
}

export interface Allowance {
  left: number;
  limit: number;
}

/** How many clips this beta user has left. Throws when the email isn't on the list. */
export const clipAllowance = (email: string): Promise<Allowance> => call("", { email });

/** Asks for a clip. Sending the same id again is safe: it stays one clip. */
export async function requestClip(o: {
  id: string;
  email: string;
  model: string;
  prompt: string;
  aspect: string;
  seconds: number;
}): Promise<void> {
  const d = await call("", o);
  if (d.status === "failed") throw new GenError(d.error);
}

/** The finished clip's address, or null while it is still being made. */
export async function checkClip(id: string): Promise<string | null> {
  const d = await call(`?id=${encodeURIComponent(id)}`);
  if (d.status === "failed") throw new GenError(d.error);
  return d.status === "ready" ? d.url : null;
}
