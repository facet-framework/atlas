export async function boundedBytes(stream, limit, signal) {
  signal?.throwIfAborted();
  if (!stream) return new Uint8Array();
  const reader = stream.getReader(),
    chunks = [];
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error("Repository exceeds byte limit");
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/**
 * Hands a body on chunk by chunk, counting its bytes: past `limit` it errors
 * and cancels the source, so nothing past the limit is read. Its reader may
 * stop earlier with a smaller limit of its own; cancelling cancels the
 * source. `check` runs before each chunk is handed on and may throw to end
 * the body; `fail` maps an error before the reader sees it.
 */
export function boundedStream(stream, limit, { check = () => {}, fail = (error) => error } = {}) {
  if (!stream) return null;
  const reader = stream.getReader();
  let size = 0;
  return new ReadableStream(
    {
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          check();
          if (done) return controller.close();
          size += value.length;
          if (size > limit) throw new Error("Repository exceeds byte limit");
          controller.enqueue(value);
        } catch (error) {
          controller.error(fail(error));
          await reader.cancel().catch(() => {});
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Reads only what the reader asks for, never ahead of it.
    { highWaterMark: 0 },
  );
}
