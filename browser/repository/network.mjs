import { label, labelLanguage } from "../extension/labels.mjs";
// Bounded GET recovery. Rate limits stop the load instead of retrying too early.
export function rateLimitError(response, now = Date.now()) {
  if (![403, 429].includes(response.status)) return;
  const retry = response.headers.get("retry-after");
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (response.status !== 429 && !retry && remaining !== "0") return;
  const numeric =
    retry !== null && /^\d+$/.test(retry) ? Number(retry) * 1000 : NaN;
  const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
  const until = Math.max(
    now + 60000,
    Number.isFinite(numeric) ? now + numeric : Date.parse(retry || "") || 0,
    remaining === "0" && Number.isFinite(reset) ? reset : 0,
  );
  const error = new Error(
    label("ui.browser-repository.network-api-limit-reached-try-again-after", {
      time: new Date(until).toLocaleTimeString(labelLanguage()),
    }),
  );
  error.retryAt = until;
  return error;
}
export function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}
export async function fetchRead(
  fetcher,
  url,
  options = {},
  { wait = abortableDelay, attempts = 3 } = {},
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    options.signal?.throwIfAborted();
    let response;
    try {
      response = await fetcher(url, options);
    } catch (error) {
      if (
        options.signal?.aborted ||
        !["TypeError", "NetworkError"].includes(error.name) ||
        attempt === attempts - 1
      )
        throw error;
    }
    if (response) {
      const limit = rateLimitError(response);
      if (limit) {
        await response.body?.cancel().catch(() => {});
        throw limit;
      }
      if (
        ![502, 503, 504].includes(response.status) ||
        attempt === attempts - 1
      )
        return response;
      // A server-requested wait must never be shortened by our retry policy.
      if (response.headers.has("retry-after")) return response;
      await response.body?.cancel().catch(() => {});
    }
    await wait(250 * 2 ** attempt, options.signal);
  }
}
