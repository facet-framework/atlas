// Minimal in-memory filesystem contract used by Go's js/wasm syscall adapter.
// Repository files are read-only; only scanner input/output and /tmp are writable.
import { safePath } from "../extension/hosts/routes.mjs";
export function memoryFS(input, log = () => {}) {
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  const nodes = new Map(),
    handles = new Map();
  let fd = 3,
    inode = 1;
  const constants = {
    O_WRONLY: 1,
    O_RDWR: 2,
    O_CREAT: 64,
    O_EXCL: 128,
    O_TRUNC: 512,
    O_APPEND: 1024,
    O_DIRECTORY: 65536,
  };
  const error = (code) => Object.assign(new Error(code), { code });
  function normalize(path) {
    if (typeof path !== "string" || path.includes("\0")) throw error("EINVAL");
    const parts = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return "/" + parts.join("/");
  }
  const parent = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
  function add(path, dir, data = new Uint8Array()) {
    path = normalize(path);
    if (path !== "/" && !nodes.has(parent(path))) add(parent(path), true);
    if (path !== "/" && !nodes.get(parent(path))?.dir) throw error("ENOTDIR");
    if (nodes.has(path)) throw error("EEXIST");
    nodes.set(path, {
      dir,
      data,
      ino: inode++,
      mode: dir ? 0o040755 : 0o100644,
    });
  }
  function node(path) {
    const n = nodes.get(normalize(path));
    if (!n) throw error("ENOENT");
    return n;
  }
  function handle(id) {
    const h = handles.get(id);
    if (!h) throw error("EBADF");
    return h;
  }
  function writable(path) {
    if (path !== "/corpus.json" && path !== "/tmp" && !path.startsWith("/tmp/"))
      throw error("EROFS");
  }
  function stat(n) {
    return {
      dev: 1,
      ino: n.ino,
      mode: n.mode,
      nlink: 1,
      uid: 0,
      gid: 0,
      rdev: 0,
      size: n.dir ? 0 : n.data.length,
      blksize: 4096,
      blocks: Math.ceil(n.data.length / 512),
      atimeMs: 0,
      mtimeMs: 0,
      ctimeMs: 0,
      isDirectory: () => n.dir,
    };
  }
  const fs = { constants };
  const api = (name, fn) =>
    (fs[name] = (...args) => {
      const cb = args.pop();
      let result;
      try {
        result = fn(...args);
      } catch (e) {
        queueMicrotask(() => cb(e));
        return;
      }
      queueMicrotask(() => cb(null, result));
    });
  add("/", true);
  add("/repository", true);
  add("/tmp", true);
  add("/input.json", false, encoder.encode(JSON.stringify(input)));
  for (const [path, text] of Object.entries(input.files || {}))
    add("/repository/" + safePath(path), false, encoder.encode(text));
  for (const [path, data] of Object.entries(input.binaries || {}))
    add(
      "/repository/" + safePath(path),
      false,
      Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
    );
  for (const name of ["stat", "lstat"]) api(name, (path) => stat(node(path)));
  api("fstat", (id) => stat(handle(id).node));
  api("readdir", (path) => {
    path = normalize(path);
    if (!node(path).dir) throw error("ENOTDIR");
    return [...nodes.keys()]
      .filter((p) => p !== path && parent(p) === path)
      .map((p) => p.slice(p.lastIndexOf("/") + 1))
      .sort();
  });
  api("open", (path, flags) => {
    path = normalize(path);
    if (
      flags &
      (constants.O_WRONLY |
        constants.O_RDWR |
        constants.O_CREAT |
        constants.O_TRUNC |
        constants.O_APPEND)
    )
      writable(path);
    if (!nodes.has(path)) {
      if (!(flags & constants.O_CREAT)) throw error("ENOENT");
      if (!node(parent(path)).dir) throw error("ENOTDIR");
      add(path, false);
    } else if (flags & constants.O_CREAT && flags & constants.O_EXCL)
      throw error("EEXIST");
    const n = node(path);
    if (flags & constants.O_DIRECTORY && !n.dir) throw error("ENOTDIR");
    if (n.dir && flags & 3) throw error("EISDIR");
    if (flags & constants.O_TRUNC) n.data = new Uint8Array();
    const id = fd++;
    handles.set(id, {
      node: n,
      path,
      pos: flags & constants.O_APPEND ? n.data.length : 0,
      flags,
    });
    return id;
  });
  api("close", (id) => {
    handle(id);
    handles.delete(id);
  });
  api("read", (id, buffer, offset, length, position) => {
    const h = handle(id);
    if (h.node.dir) throw error("EISDIR");
    if ((h.flags & 3) === constants.O_WRONLY) throw error("EBADF");
    const start = position ?? h.pos,
      count = Math.max(0, Math.min(length, h.node.data.length - start));
    buffer.set(h.node.data.subarray(start, start + count), offset);
    if (position === null) h.pos += count;
    return count;
  });
  fs.writeSync = (id, buffer) => {
    if (id !== 1 && id !== 2) throw error("EBADF");
    log(decoder.decode(buffer));
    return buffer.length;
  };
  api("write", (id, buffer, offset, length, position) => {
    if (id === 1 || id === 2)
      return fs.writeSync(id, buffer.subarray(offset, offset + length));
    const h = handle(id);
    if (!(h.flags & 3)) throw error("EBADF");
    writable(h.path);
    const start = position ?? h.pos;
    if (start + length > 16 * 1024 * 1024) throw error("EFBIG");
    const data = new Uint8Array(Math.max(h.node.data.length, start + length));
    data.set(h.node.data);
    data.set(buffer.subarray(offset, offset + length), start);
    h.node.data = data;
    if (position === null) h.pos += length;
    return length;
  });
  api("mkdir", (path) => {
    path = normalize(path);
    writable(path);
    if (!node(parent(path)).dir) throw error("ENOTDIR");
    add(path, true);
  });
  api("fsync", () => {});
  for (const name of [
    "chmod",
    "chown",
    "fchmod",
    "fchown",
    "ftruncate",
    "lchown",
    "link",
    "readlink",
    "rename",
    "rmdir",
    "symlink",
    "truncate",
    "unlink",
    "utimes",
  ])
    api(name, () => {
      throw error("ENOSYS");
    });
  const process = {
    cwd: () => "/",
    chdir: () => {
      throw error("ENOSYS");
    },
    getuid: () => 0,
    getgid: () => 0,
    geteuid: () => 0,
    getegid: () => 0,
    getgroups: () => [],
    pid: 1,
    ppid: 0,
    umask: () => 0o22,
  };
  return {
    fs,
    process,
    path: { resolve: (...paths) => normalize(paths.join("/")) },
    read: (path) => decoder.decode(node(path).data),
  };
}
