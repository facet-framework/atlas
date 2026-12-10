import { gitlabOrigin } from "../extension/hosts/gitlab-origin.mjs";
import {
  validateMaxFiles,
  validateMaxDownloadMiB,
  DEFAULT_MAX_FILES,
  DEFAULT_DOWNLOAD_MIB,
} from "../extension/settings.mjs";
import { fetchRead } from "./network.mjs";
import { label } from "../extension/labels.mjs";
import { parse } from "yaml";
import { safePath } from "../extension/hosts/routes.mjs";
import { blobMatches } from "./blob-cache.mjs";
import { unpackArchive } from "./archive.mjs";
import { boundedBytes } from "./bounded-bytes.mjs";
import { MAX_DOWNLOAD_MIB, MIB } from "./limits.mjs";
import { sourceSelection } from "./source-selection.mjs";
const enc = encodeURIComponent;
/**
 * The most bytes a registry's opaque-token map may have: about 40,000
 * entries. It is read on its own budget, outside the snapshot's.
 */
export const SURFACE_MAP_LIMIT = 4 * 1024 * 1024;
export async function readRepository(
  target,
  fetcher = fetch,
  progress = () => {},
  {
    cache: persistent,
    archive = false,
    signal,
    maxFiles = DEFAULT_MAX_FILES,
    // The most bytes this read downloads, in MiB; the extension settings choose it.
    maxDownloadMiB = DEFAULT_DOWNLOAD_MIB,
    // Only the overlay's read with an account asks for the selected
    // registry's private opaque-token map, and only from a private repository.
    surfaceRefs = false,
  } = {},
) {
  validateMaxFiles(maxFiles);
  validateMaxDownloadMiB(maxDownloadMiB);
  const LIMIT = maxDownloadMiB * MIB;
  // The files the read needs once .facetignore and the sources have been
  // applied; until then a limit names the repository as a whole.
  let inScope;
  const overLimit = () =>
    new Error(
      inScope
        ? label("ui.browser-repository.repository-count-files-scope-after-facetignore", {
            count: inScope.count,
            limit: maxDownloadMiB,
            max: MAX_DOWNLOAD_MIB,
          })
        : label("ui.browser-repository.repository-repository-exceeds-download-limit-limit-mib", {
            limit: maxDownloadMiB,
            max: MAX_DOWNLOAD_MIB,
          }),
    );
  const runController = new AbortController();
  signal = AbortSignal.any([runController.signal, ...(signal ? [signal] : [])]);
  const started = performance.now();
  safePath(target.repo);
  if (!["github", "gitlab"].includes(target.provider))
    throw new Error("Unsupported provider");
  let bytes = 0,
    requests = 0,
    cacheHits = 0,
    archiveFiles = 0,
    archiveDownloads = 0;
  const archives = new Map();
  async function request(url, json = true) {
    requests++;
    signal?.throwIfAborted();
    const requestSignal = AbortSignal.any([
      AbortSignal.timeout(30000),
      ...(signal ? [signal] : []),
    ]);
    const r = await fetchRead(fetcher, url, {
      credentials: "omit",
      redirect: "error",
      cache: json ? "no-store" : "default",
      signal: requestSignal,
    });
    if (!r.ok) {
      // An account's fetcher streams: an unread error body is cancelled.
      await r.body?.cancel().catch(() => {});
      throw new Error(`Repository API: HTTP ${r.status}`);
    }
    let data;
    try {
      data = await boundedBytes(r.body, LIMIT - bytes, requestSignal);
    } catch (error) {
      // A body past the read's limit names the setting that raises it.
      if (!requestSignal.aborted && /byte limit/.test(error.message)) throw overLimit();
      throw error;
    }
    bytes += data.length;
    if (bytes > LIMIT) throw overLimit();
    return json ? JSON.parse(new TextDecoder().decode(data)) : data;
  }
  const github = target.provider === "github";
  const origin = github
    ? "https://github.com"
    : gitlabOrigin(target.origin || "https://gitlab.com");
  const base = github
    ? `https://api.github.com/repos/${target.repo.split("/").map(enc).join("/")}`
    : `${origin}/api/v4/projects/${enc(target.repo)}`;
  const metadata = await request(base);
  async function revision(ref) {
    const info = await request(
      github
        ? `${base}/commits/${enc(ref)}`
        : `${base}/repository/commits/${enc(ref)}`,
    );
    const commit = github ? info.sha : info.id;
    let entries = [];
    if (github) {
      const tree = await request(
        `${base}/git/trees/${enc(commit)}?recursive=1`,
      );
      if (tree.truncated)
        throw new Error("GitHub tree truncated; repository was not loaded");
      entries = tree.tree;
    } else {
      for (let page = 1; ; page++) {
        if (page > Math.ceil((maxFiles * 2) / 100) + 5)
          throw new Error(
            "GitLab tree exceeds configured file enumeration limit",
          );
        const batch = await request(
          `${base}/repository/tree?recursive=true&per_page=100&page=${page}&ref=${enc(commit)}`,
        );
        entries.push(...batch);
        if (batch.length < 100) break;
      }
    }
    for (const e of entries) safePath(e.path);
    return { commit, entries };
  }
  const current = await revision(target.ref || metadata.default_branch);
  const cache = new Map();
  const inFlight = new Map();
  async function file(rev, e) {
    const id = e.sha || e.id || `${rev.commit}:${e.path}`;
    if (inFlight.has(id)) return inFlight.get(id);
    const task = readFile(rev, e);
    inFlight.set(id, task);
    try {
      return await task;
    } finally {
      inFlight.delete(id);
    }
  }
  const rawURL = (rev, path) =>
    github
      ? `https://raw.githubusercontent.com/${target.repo}/${enc(rev.commit)}/${path.split("/").map(enc).join("/")}`
      : `${base}/repository/files/${enc(path)}/raw?ref=${enc(rev.commit)}`;
  async function readFile(rev, e) {
    const id = e.sha || e.id;
    if (id && cache.has(id)) return cache.get(id);
    let data = id && (await persistent?.get(id));
    if (data) {
      cacheHits++;
      cache.set(id, data);
      return data;
    }
    const packed = archives.get(rev.commit)?.get(e.path);
    if (packed && (await blobMatches(id, packed))) {
      data = packed;
      archiveFiles++;
    }
    data ||= await request(rawURL(rev, e.path), false);
    if (id) await persistent?.put(id, data);
    if (id) cache.set(id, data);
    return data;
  }
  const rc = current.entries.find(
    (e) =>
      e.path === ".facetrc.yaml" && e.type === "blob" && e.mode !== "120000",
  );
  const config =
    parse(rc ? new TextDecoder().decode(await file(current, rc)) : "") || {};
  // Core names a single registry "" whatever the pairing or .facetrc calls
  // it: a registry name counts only where .facetrc declares registries.
  let root = config.records || "docs/facets",
    registry = "";
  let selected = config;
  // As in Core: declared registries only count with at least one name, and
  // the default is the primary one, the first name in sorted order.
  const declared =
    config.registries && typeof config.registries === "object" && !Array.isArray(config.registries)
      ? Object.keys(config.registries)
      : [];
  if (declared.length) {
    registry = target.registry || [...declared].sort()[0];
    if (!Object.hasOwn(config.registries, registry))
      throw new Error(
        `Select a registry with ?facet-registry= (${declared.join(", ")})`,
      );
    selected = config.registries[registry];
    root = selected.records;
  }
  safePath(root);
  // Every registry's opaque-token map stays out of the files the scanner and
  // the reader receive, and out of the blob cache.
  const SURFACE_REFS = "surface-refs.json";
  const surfaceMaps = new Set(
    [root, ...Object.values(config.registries ?? {}).map((entry) => entry?.records)]
      .filter((dir) => typeof dir === "string")
      .map((dir) => `${dir}/${SURFACE_REFS}`),
  );
  const sources =
    Array.isArray(selected.sources) && selected.sources.length
      ? selected.sources
      : null;
  if (sources) for (const path of sources) if (path !== ".") safePath(path);
  const within = (path, dir) =>
    dir === "." || path === dir || path.startsWith(dir + "/");
  const regularBlob = (e) =>
    e.type === "blob" && e.mode !== "120000" && e.mode !== "160000" && !surfaceMaps.has(e.path);
  const size = (entries) => entries.reduce((n, e) => n + (e.size || 0), 0);
  // The files of a revision the scanner needs: the configuration, the
  // records and the files the source scan selects. The selection applies
  // .facetignore, .gitignore, .ignore and .gitmodules exactly as the scan
  // does, so ignored files are neither counted against the limits nor
  // downloaded. The ignore files the selection reads stay in the snapshot,
  // where the scanner reads them again.
  async function scope(rev) {
    const regular = rev.entries.filter(regularBlob);
    const byPath = new Map(regular.map((e) => [e.path, e]));
    const { selected, consulted } = await sourceSelection(
      [...byPath.keys()],
      sources ?? ["."],
      async (path) =>
        new TextDecoder("utf-8", { ignoreBOM: true }).decode(await file(rev, byPath.get(path))),
    );
    const blobs = regular.filter(
      (e) =>
        e.path === ".facetrc.yaml" ||
        e.path === ".facetignore" ||
        within(e.path, root) ||
        selected.has(e.path) ||
        consulted.has(e.path),
    );
    const excludedSubmodules = rev.entries
      .filter(
        (e) =>
          (e.type === "commit" || e.mode === "160000") &&
          (!sources ||
            within(e.path, root) ||
            sources.some((dir) => within(e.path, dir)) ||
            within(root, e.path) ||
            sources.some((dir) => within(dir, e.path))),
      )
      .map((e) => e.path);
    const scopedBytes = size(blobs);
    inScope = { count: blobs.length };
    if (blobs.length > maxFiles)
      throw new Error(
        label("ui.browser-repository.repository-count-files-scope-after-facetignore-limit", {
          count: blobs.length,
          limit: maxFiles,
        }),
      );
    if (scopedBytes > LIMIT)
      throw new Error(
        label("ui.browser-repository.repository-count-files-size-mib-scope-after", {
          count: blobs.length,
          size: (scopedBytes / MIB).toFixed(1),
          limit: maxDownloadMiB,
          max: MAX_DOWNLOAD_MIB,
        }),
      );
    // The archive holds the whole revision, ignored files included. It is
    // used only when it fits the limit and carries no more unneeded than
    // needed content. GitLab trees carry no sizes; there the file counts
    // stand in for them.
    const sized = regular.every((e) => typeof e.size === "number");
    const unneeded = sized ? size(regular) - scopedBytes : regular.length - blobs.length;
    return {
      ...rev,
      entries: blobs,
      excludedSubmodules,
      archiveEligible:
        (!sized || size(rev.entries) < LIMIT) &&
        unneeded <= (sized ? scopedBytes : blobs.length),
    };
  }
  async function snapshot(rev) {
    progress(0, rev.entries.length);
    if (
      archive &&
      /^[a-f0-9]{40,64}$/i.test(rev.commit) &&
      rev.entries.length > 12
    ) {
      const missing = await Promise.all(
        rev.entries.map(
          async (e) =>
            !cache.has(e.sha || e.id) &&
            !(await persistent?.has(e.sha || e.id)),
        ),
      );
      if (missing.filter(Boolean).length > 12 && rev.archiveEligible) {
        try {
          const payload = await request(
            github
              ? `https://codeload.github.com/${target.repo.split("/").map(enc).join("/")}/tar.gz/${enc(rev.commit)}`
              : `${base}/repository/archive.tar.gz?sha=${enc(rev.commit)}`,
            false,
          );
          archives.set(
            rev.commit,
            await unpackArchive(payload, LIMIT, new Set(rev.entries.map((e) => e.path))),
          );
          archiveDownloads++;
        } catch (error) {
          if (signal?.aborted || error.retryAt) throw error;
          /* A bounded per-file fallback also handles archive export exclusions. */
        }
      }
    }
    const files = Object.create(null),
      binaries = Object.create(null);
    for (let offset = 0; offset < rev.entries.length; offset += 8) {
      await Promise.all(
        rev.entries.slice(offset, offset + 8).map(async (e) => {
          if (e.path.split("/").some((p) => p.toLowerCase() === ".git"))
            throw new Error("Invalid repository metadata path");
          const data = await file(rev, e);
          try {
            files[e.path] = new TextDecoder("utf-8", {
              fatal: true,
              ignoreBOM: true,
            }).decode(data);
          } catch {
            let raw = "";
            for (let i = 0; i < data.length; i += 8192)
              raw += String.fromCharCode(...data.subarray(i, i + 8192));
            binaries[e.path] = btoa(raw);
          }
        }),
      );
      progress(Math.min(offset + 8, rev.entries.length), rev.entries.length);
    }
    archives.delete(rev.commit);
    return { files, binaries, excludedSubmodules: rev.excludedSubmodules };
  }
  // The map is optional: a failed or oversized read, or bytes that are no
  // strict UTF-8 (a byte order mark is kept and refused by the parser, as in
  // Go), leave it unavailable and every token unmapped, without failing the
  // read of the records. Only a cancelled read stops.
  async function readSurfaceMap(path) {
    try {
      requests++;
      const requestSignal = AbortSignal.any([AbortSignal.timeout(30000), signal]);
      const response = await fetchRead(fetcher, rawURL(current, path), {
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: requestSignal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      const data = await boundedBytes(response.body, SURFACE_MAP_LIMIT, requestSignal);
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    } catch (error) {
      if (signal.aborted) throw error;
      return undefined;
    }
  }
  try {
    const now = await snapshot(await scope(current));
    if (
      !Object.keys(now.files).some(
        (p) => p.startsWith(root + "/") && /\.ya?ml$/.test(p),
      )
    )
      throw new Error(
        label("ui.browser-repository.repository-no-facet-registry-found-root-contains", { root }),
      );
    let before, baseCommit;
    if (target.base) {
      const old = await revision(target.base);
      baseCommit = old.commit;
      before = old.commit === current.commit ? now : await snapshot(await scope(old));
    }
    // Read at the snapshot's commit, past every cache, and handed back
    // beside the files rather than among them.
    let surfaceMap;
    const privateRepository = github
      ? metadata.private === true
      : ["private", "internal"].includes(metadata.visibility);
    const mapEntry =
      surfaceRefs && privateRepository
        ? current.entries.find(
            (e) => e.path === `${root}/${SURFACE_REFS}` && e.type === "blob" && e.mode !== "120000",
          )
        : undefined;
    if (mapEntry && !(mapEntry.size > SURFACE_MAP_LIMIT)) surfaceMap = await readSurfaceMap(mapEntry.path);
    return {
      ...now,
      ...(surfaceMap !== undefined ? { surfaceRefs: surfaceMap } : {}),
      timing: {
        downloadMs: Math.round(performance.now() - started),
        bytes,
        requests,
        cacheHits,
        archiveFiles,
        archiveDownloads,
        files: Object.keys(now.files).length + Object.keys(now.binaries).length,
      },
      root,
      registry,
      commit: current.commit,
      baseRef: target.base,
      baseCommit,
      before,
    };
  } finally {
    runController.abort();
    await persistent?.flush();
  }
}
