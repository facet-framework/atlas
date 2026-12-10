export async function instantiateScanner(
  response,
  imports,
  wasm = WebAssembly,
) {
  if (!response.ok) throw new Error(`Scanner asset: HTTP ${response.status}`);
  if (
    typeof wasm.instantiateStreaming === "function" &&
    response.headers.get("content-type")?.split(";")[0] === "application/wasm"
  )
    return wasm.instantiateStreaming(response, imports);
  return wasm.instantiate(await response.arrayBuffer(), imports);
}
