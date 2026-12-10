import { SNAPSHOT_TEXT_LIMIT } from "../repository/limits.mjs";
export async function readFromExtension(page, session, progress = () => {}) {
  if (!session) throw new Error("Open Atlas from the repository page.");
  let text = "",
    offset = 0;
  const onProgress = (event) => {
    if (
      event.source === page &&
      event.origin === page.location.origin &&
      event.data?.kind === "facet-repository-progress" &&
      event.data.session === session
    )
      progress(event.data.done, event.data.total);
  };
  page.addEventListener("message", onProgress);
  try {
    while (true) {
      const request = crypto.randomUUID();
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          page.removeEventListener("message", receive);
          reject(
            new Error(
              "Extension snapshot timed out. Reload the repository page.",
            ),
          );
        }, 600000);
        function receive(event) {
          if (
            event.source !== page ||
            event.origin !== page.location.origin ||
            event.data?.kind !== "facet-repository-chunk" ||
            event.data.session !== session ||
            event.data.request !== request
          )
            return;
          clearTimeout(timer);
          page.removeEventListener("message", receive);
          resolve(event.data);
        }
        page.addEventListener("message", receive);
        page.postMessage(
          { kind: "facet-repository-read", session, request, offset },
          page.location.origin,
        );
      });
      if (result.error) throw new Error(result.error);
      if (
        typeof result.chunk !== "string" ||
        result.chunk.length > 256 * 1024 ||
        result.next !== offset + result.chunk.length ||
        (!result.done && !result.chunk.length)
      )
        throw new Error("Invalid snapshot transfer");
      text += result.chunk;
      offset = result.next;
      if (offset > SNAPSHOT_TEXT_LIMIT)
        throw new Error("Snapshot exceeds transfer limit");
      if (result.done) return JSON.parse(text);
    }
  } finally {
    page.removeEventListener("message", onProgress);
  }
}
