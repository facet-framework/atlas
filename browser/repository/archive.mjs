import { safePath } from "../extension/hosts/routes.mjs";
import { boundedBytes } from "./bounded-bytes.mjs";
import { DOWNLOAD_LIMIT } from "./limits.mjs";
// Read GitHub's gzip-compressed tar without extracting anything to a real disk.
// The unpacked tar stays within the read's download limit. With `keep`, only
// those paths are kept: the archive also carries files the read leaves out.
export async function unpackArchive(bytes, limit = DOWNLOAD_LIMIT, keep) {
  const tar = await boundedBytes(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
    limit,
  );
  const text = new TextDecoder("utf-8", { fatal: true }),
    files = new Map(),
    seen = new Set();
  let offset = 0,
    root,
    paxPath,
    count = 0;
  const string = (bytes) => text.decode(bytes).replace(/\0.*$/s, "");
  const octal = (bytes) => {
    const value = string(bytes).trim();
    if (!/^[0-7]*$/.test(value)) throw new Error("Invalid archive size");
    return parseInt(value || "0", 8);
  };
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((x) => x === 0)) break;
    if (++count > 10000) throw new Error("Archive has too many entries");
    const sum = header.reduce(
      (n, b, i) => n + (i >= 148 && i < 156 ? 32 : b),
      0,
    );
    if (sum !== octal(header.subarray(148, 156)))
      throw new Error("Invalid archive header");
    const size = octal(header.subarray(124, 136)),
      type = header[156],
      start = offset + 512,
      end = start + size;
    if (end > tar.length) throw new Error("Truncated archive");
    offset = start + Math.ceil(size / 512) * 512;
    if (type === 120) {
      const data = tar.subarray(start, end);
      let p = 0;
      while (p < data.length) {
        const space = data.indexOf(32, p);
        if (space < 0) throw new Error("Invalid archive attributes");
        const n = Number(text.decode(data.subarray(p, space)));
        if (!Number.isInteger(n) || n <= space - p + 1 || p + n > data.length)
          throw new Error("Invalid archive attribute size");
        const line = text.decode(data.subarray(space + 1, p + n - 1));
        if (line.startsWith("path=")) paxPath = line.slice(5);
        p += n;
      }
      continue;
    }
    if (type === 103) continue; // Global commit metadata carries no file contents.
    let name =
      paxPath ||
      [string(header.subarray(345, 500)), string(header.subarray(0, 100))]
        .filter(Boolean)
        .join("/");
    paxPath = undefined;
    if (type === 53) name = name.replace(/\/$/, "");
    safePath(name);
    const slash = name.indexOf("/"),
      first = slash < 0 ? name : name.slice(0, slash);
    root ??= first;
    if (first !== root) throw new Error("Mixed archive roots");
    if (type !== 0 && type !== 48) continue; // Never follow symlinks or hard links.
    if (slash < 0) throw new Error("Missing archive root");
    const path = safePath(name.slice(slash + 1));
    if (
      path.split("/").some((p) => p.toLowerCase() === ".git") ||
      seen.has(path)
    )
      throw new Error("Invalid archive path");
    seen.add(path);
    if (!keep || keep.has(path)) files.set(path, tar.slice(start, end));
  }
  return files;
}
