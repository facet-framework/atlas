// The overlay's background side: pairings per origin, the on/off state per
// tab, one index per repository and ref shared by all tabs, and the routes
// between a page's content script, its pinned panel and the toolbar popup.
// The content script receives a compact index, never a corpus or credential.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: primary
import { recordFacts } from "./detail.mjs";
import { buildIndex, registryName, surfaceTargets } from "./index.mjs";
import { FACT_SECTION } from "./render.mjs";
import { safePath } from "../extension/hosts/routes.mjs";
import { gitlabOrigin } from "../extension/hosts/gitlab-origin.mjs";
import { label } from "../extension/labels.mjs";
import { ownPage } from "../extension/relay.mjs";
import { isLoopback, originPattern, pageOrigin } from "./origins.mjs";
import { isSurfaceToken } from "./model.mjs";
import { defaultIcon, showBadge } from "./badge.mjs";

const PAIRINGS = "facet-overlay-pairings";
const TAB = "facet-overlay-tab:";
// The forge a tab's delivered index was read from with an account, per tab and
// generation, so disconnecting that account reaches the tab after a restart.
const PRIVATE = "facet-overlay-private:";
// The identifier a local facet ui reports for itself: 128 bits in hex.
const SERVICE = /^[0-9a-f]{32}$/;
const FEATURE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/;
/** The record-page sections a fact in the panel may open. */
const RECORD_SECTIONS = new Set(Object.values(FACT_SECTION));
const REF = /^[A-Za-z0-9._\/-]{1,200}$/;
// A forge index is read again after this long, so records pushed after it was
// built reach a page that stays open.
const INDEX_TTL_MS = 5 * 60 * 1000;
// The most opaque tokens one question of a page names.
const MAX_TOKENS = 5000;

export { isLoopback, pageOrigin, originPattern };

const scriptId = (pattern) =>
  "facet-overlay-" +
  [...new TextEncoder().encode(pattern)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

/** Validates a pairing from the popup; never trusts its shape. */
export function validPairing(origin, input) {
  if (!pageOrigin(origin))
    throw new Error(label("ui.browser-overlay.service-pairing-needs-web-page-origin"));
  const provider = input?.provider;
  const always = input?.always === true;
  // The facet ui's identifier is bound by the first read after pairing, never
  // taken from the popup.
  if (provider === "local") {
    if (!isLoopback(origin))
      throw new Error(label("ui.browser-overlay.service-only-page-computer-can-local-facet"));
    return { provider, always };
  }
  if (provider !== "github" && provider !== "gitlab")
    throw new Error(label("ui.browser-overlay.service-unsupported-provider"));
  const repo = safePath(String(input.repo || "").trim());
  if (provider === "github" && repo.split("/").length !== 2)
    throw new Error(label("ui.browser-overlay.service-enter-repository-owner-name"));
  const registry = String(input.registry || "").trim();
  if (registry && !/^[a-z0-9][a-z0-9._-]*$/i.test(registry))
    throw new Error(label("ui.browser-overlay.service-invalid-registry-name"));
  const ref = String(input.ref || "").trim();
  if (ref && !REF.test(ref))
    throw new Error(label("ui.browser-overlay.service-invalid-ref"));
  return {
    provider,
    repo,
    ...(provider === "gitlab"
      ? { instance: gitlabOrigin(input.instance || "https://gitlab.com") }
      : {}),
    registry,
    ref,
    always,
  };
}

/** Where Atlas and the source of a record open for a pairing and commit. */
export function linkTemplates(origin, pairing, commit, registry) {
  if (pairing.provider === "local")
    return {
      atlasTemplate: `${origin}{route}`,
      sourceTemplate: `${origin}/contents/files/{path}`,
    };
  const query = new URLSearchParams({ "facet-ref": commit });
  if (registry) query.set("facet-registry", registry);
  const forge =
    pairing.provider === "github"
      ? `https://github.com/${pairing.repo}`
      : `${pairing.instance}/${pairing.repo}`;
  return {
    atlasTemplate: `${forge}?${query}#facet-atlas{route}`,
    sourceTemplate:
      pairing.provider === "github"
        ? `${forge}/blob/${commit}/{path}#L{line}`
        : `${forge}/-/blob/${commit}/{path}#L{line}`,
  };
}

/**
 * A local read the paired facet ui cannot vouch for: another service answers
 * on the origin, or the facet ui reports no identifier (an older one, or one
 * without a configuration directory to keep it in).
 */
class ServiceChanged extends Error {
  constructor(unidentified = false) {
    super(
      unidentified
        ? label("ui.browser-overlay.service-facet-ui-reports-no-identifier-update")
        : label("ui.browser-overlay.service-different-service-answers-origin-pair-again"),
    );
  }
}

/** The forge a target or pairing reads from. */
function forgeOf(target) {
  const provider = target?.provider;
  const origin =
    provider === "github"
      ? "https://github.com"
      : provider === "gitlab"
        ? target.instance || target.origin || "https://gitlab.com"
        : "";
  return { provider, origin };
}

export function installOverlay(
  api,
  {
    loadSnapshot,
    scan,
    openReader,
    closeReader,
    native = true,
    contentScript = "overlay-content.js",
    maxIndexes = 4,
  },
) {
  const contents = new Map(); // tab id → content port
  const popups = new Set();
  const panels = new Map(); // token → { tab, payload, port }
  const status = new Map(); // tab id → { phase, message, meta }
  const indexes = new Map(); // repository and ref → { task, at }
  const local = new Map(); // tab id → the pending local load
  // A tab's pairing generation: a load that started under an earlier pairing
  // or before the overlay went off must not deliver its index. It is stored
  // with the tab's state, so a restarted background continues the generation
  // the page holds instead of making the page drop its index.
  const epochs = new Map();
  const refresh = new Set(); // tabs whose next forge load reads again
  const queued = new Map(); // tab id → messages for its content script after hello
  // The corpus behind the index a tab received, for the reader layer, and the
  // opaque-token targets read with it. Worker memory only; a forge corpus is
  // the one its cached index came from.
  const corpora = new Map(); // tab id → { corpus, target, private, targets, epoch }
  const layers = new Map(); // token → { tab, session, payload, port }
  const loading = new Map(); // tab id → the load filling corpora and status
  // Tabs whose corpus was dropped with its connection; only the page's own
  // load reads it again, never the panel or the layer behind its back.
  const dropped = new Set();
  // Tabs just paired with a local facet ui: their next read binds the pairing
  // to the identifier the facet ui reports. Worker memory only, so a pairing
  // left unbound after a restart needs pairing again.
  const binding = new Map(); // tab id → origin
  // Counts disconnects, so a private read they overtook is not delivered.
  let privateGeneration = 0;

  async function pairings() {
    const value = (await api.storage.local.get(PAIRINGS))[PAIRINGS];
    return value && typeof value === "object" ? value : {};
  }
  async function pairingFor(origin) {
    return (await pairings())[origin] ?? null;
  }
  async function tabState(tab) {
    const state = (await api.storage.session.get(TAB + tab))[TAB + tab] ?? null;
    if (!epochs.has(tab) && Number.isInteger(state?.epoch)) epochs.set(tab, state.epoch);
    return state;
  }
  async function setTabState(tab, state) {
    await api.storage.session.set({ [TAB + tab]: { ...state, epoch: epoch(tab) } });
    await badge(tab, state.origin);
  }
  async function badge(tab, origin) {
    const state = await tabState(tab);
    await showBadge(api, tab, {
      paired: !!origin && !!(await pairingFor(origin)),
      on: !!state?.on && state.origin === origin,
      paint: !!state?.paint,
    });
  }
  const epoch = (tab) => epochs.get(tab) ?? 0;

  function setStatus(tab, value) {
    status.set(tab, value);
    for (const popup of popups)
      try {
        popup.postMessage({ kind: "popup-status", tab, status: value });
      } catch {
        popups.delete(popup);
      }
  }

  async function register(origin) {
    const pattern = originPattern(origin);
    const id = scriptId(pattern);
    const old = await api.scripting.getRegisteredContentScripts({ ids: [id] });
    if (!old.length)
      await api.scripting.registerContentScripts([
        {
          id,
          matches: [pattern],
          js: [contentScript],
          runAt: "document_idle",
          persistAcrossSessions: true,
        },
      ]);
  }
  async function unregister(origin) {
    const pattern = originPattern(origin);
    const rest = Object.entries(await pairings()).filter(
      ([o, p]) => o !== origin && p.always && originPattern(o) === pattern,
    );
    if (rest.length) return;
    const ids = [scriptId(pattern)];
    if ((await api.scripting.getRegisteredContentScripts({ ids })).length)
      await api.scripting.unregisterContentScripts({ ids });
  }

  /* --- index per repository and ref --- */
  function remember(key, task) {
    indexes.delete(key);
    const entry = { task, at: Date.now() };
    indexes.set(key, entry);
    while (indexes.size > maxIndexes) indexes.delete(indexes.keys().next().value);
    task.catch(() => {
      if (indexes.get(key) === entry) indexes.delete(key);
    });
    return task;
  }

  // A forge pairing reads the records at the paired ref.
  async function forgeIndex(origin, pairing, onPhase, fresh) {
    const target = {
      provider: pairing.provider,
      repo: pairing.repo,
      ...(pairing.provider === "gitlab" && pairing.instance !== "https://gitlab.com"
        ? { origin: pairing.instance }
        : {}),
      registry: pairing.registry,
      ref: pairing.ref,
    };
    const key = JSON.stringify(target);
    const cached = indexes.get(key);
    if (cached && !fresh && Date.now() - cached.at < INDEX_TTL_MS) return cached.task;
    return remember(
      key,
      (async () => {
        onPhase("download");
        let privateRead = false;
        const snapshot = await loadSnapshot(target, async () => {
          privateRead = true;
        });
        onPhase("scan");
        // The opaque-token map is private data of the registry: it is kept
        // out of the scanner, the corpus and the index, and lives only beside
        // them in worker memory, where a disconnect drops it with them.
        const { surfaceRefs, ...input } = snapshot;
        const { corpus } = await scan(input);
        const targets =
          privateRead && typeof surfaceRefs === "string"
            ? // The registry a target may name is the selected .facetrc
              // registries key, "" for a single registry, as in Core.
              surfaceTargets(surfaceRefs, snapshot.registry || "")
            : null;
        const index = buildIndex(corpus, {
          mode: "forge",
          provider: pairing.provider,
          repo: pairing.repo,
          registry: snapshot.registry || "",
          ref: pairing.ref,
          commit: snapshot.commit,
          ...linkTemplates(origin, pairing, snapshot.commit, snapshot.registry),
        });
        return {
          index,
          corpus,
          target: { ...target, ref: snapshot.commit },
          private: privateRead,
          targets,
        };
      })(),
    );
  }

  // A local facet ui pairing reads the records the page's own origin serves.
  function localIndex(origin, data) {
    const repo = data?.repo ?? {};
    const head = typeof repo.commit === "string" ? repo.commit : "";
    const corpus = data?.corpus;
    if (!corpus || typeof corpus !== "object" || !corpus.records)
      throw new Error(label("ui.browser-overlay.service-local-reader-sent-no-corpus"));
    return buildIndex(corpus, {
      mode: "local",
      provider: "local",
      repo: repo.name || "",
      // The registry facet ui reports serving, when .facetrc declares it.
      // Not repo.name: that falls back to the directory's name.
      registry: registryName(corpus, repo.registry),
      ref: repo.branch || "",
      commit: head,
      dirty: repo.dirty === true,
      ...linkTemplates(origin, { provider: "local" }, head),
    });
  }

  // One read of a local facet ui per tab at a time; a second load waits for it.
  function readLocal(tab, port) {
    let pending = local.get(tab);
    if (!pending) {
      pending = {};
      pending.promise = new Promise((resolve, reject) =>
        Object.assign(pending, { resolve, reject }),
      );
      local.set(tab, pending);
      port.postMessage({ kind: "need-local" });
    }
    return pending.promise;
  }

  /**
   * Reads the paired source and sends the tab its index. Panel and layer wait
   * for a load still running, since they need the corpus it leaves behind.
   */
  function load(tab, origin, pairing) {
    const running = readIndex(tab, origin, pairing).finally(() => {
      if (loading.get(tab) === running) loading.delete(tab);
    });
    loading.set(tab, running);
    return running;
  }

  async function readIndex(tab, origin, pairing) {
    const port = contents.get(tab);
    if (!port) return;
    const started = epoch(tab);
    const generation = privateGeneration;
    const current = () => contents.get(tab) === port && epoch(tab) === started;
    const onPhase = (phase) => current() && setStatus(tab, { phase });
    try {
      let read;
      if (pairing.provider === "local") {
        onPhase("local");
        const data = await readLocal(tab, port);
        if (!current()) return;
        await checkService(tab, origin, data?.repo?.instance);
        read = {
          index: localIndex(origin, data),
          corpus: data.corpus,
          target: { provider: "local", origin },
        };
      } else read = await forgeIndex(origin, pairing, onPhase, refresh.delete(tab));
      if (!current()) return;
      // A private read that an account's disconnect overtook is not shown.
      if (read.private && generation !== privateGeneration)
        return setStatus(tab, { phase: "idle" });
      const { index } = read;
      if (read.private)
        await api.storage.session.set({
          [PRIVATE + tab]: { ...forgeOf(read.target), epoch: started },
        });
      if (!current()) return;
      corpora.set(tab, {
        corpus: read.corpus,
        target: read.target,
        private: !!read.private,
        targets: read.targets ?? null,
        epoch: started,
      });
      dropped.delete(tab);
      port.postMessage({ kind: "index", index, epoch: started });
      setStatus(tab, { phase: "ready", meta: index.meta });
    } catch (error) {
      if (!current()) return;
      // Another service answers where the paired facet ui did: its data is
      // not used and the tab turns off until the origin is paired again.
      if (error instanceof ServiceChanged)
        await setOn(tab, origin, false, false, { reset: true });
      setStatus(tab, { phase: "error", message: error.message });
    }
  }

  /**
   * Holds a local read to the facet ui the origin was paired with. The first
   * read after pairing binds the pairing to the identifier it reports; a
   * pairing without one, from before identifiers, is not trusted.
   */
  async function checkService(tab, origin, reported) {
    const served = typeof reported === "string" && SERVICE.test(reported) ? reported : "";
    if (!served) throw new ServiceChanged(true);
    // The stored pairing, not the one the load started with: another tab of
    // the origin may have bound it in the meantime.
    const all = await pairings();
    const stored = all[origin];
    if (stored?.provider !== "local") throw new ServiceChanged();
    if (stored.service) {
      if (stored.service !== served) throw new ServiceChanged();
      binding.delete(tab);
      return;
    }
    if (binding.get(tab) !== origin) throw new ServiceChanged();
    await api.storage.local.set({ [PAIRINGS]: { ...all, [origin]: { ...stored, service: served } } });
    binding.delete(tab);
  }

  /**
   * Waits until the background holds the corpus behind a tab's index. A
   * restarted background kept the generation, so the page keeps its index and
   * asks for none, while corpus and metadata lived only in the old worker's
   * memory: panel facts and the layer read them again here.
   */
  async function corpusFor(tab, origin) {
    if (!corpora.has(tab) && !loading.has(tab) && !dropped.has(tab)) {
      const pairing = await pairingFor(origin);
      const state = await tabState(tab);
      if (pairing && state?.on && state.origin === origin) load(tab, origin, pairing);
    }
    await loading.get(tab);
    return corpora.get(tab);
  }

  async function stateMessage(tab) {
    const state = await tabState(tab);
    return { kind: "state", on: !!state?.on, paint: !!state?.paint, epoch: epoch(tab) };
  }

  /**
   * Hands a message to a tab's content script. After the background was
   * restarted it has no port to the script yet: the message waits, and
   * injecting the script again makes a running one connect anew.
   */
  async function deliver(tab, message) {
    const port = contents.get(tab);
    if (port) return port.postMessage(message);
    queued.set(tab, [...(queued.get(tab) ?? []), message].slice(-4));
    await inject(tab);
  }

  /* --- content scripts --- */
  function onContent(port) {
    const tab = port.sender?.tab?.id;
    const origin = pageOrigin(port.sender?.url || "");
    if (tab === undefined || port.sender.frameId !== 0 || !origin) {
      port.disconnect();
      return;
    }
    contents.get(tab)?.disconnect();
    contents.set(tab, port);
    injecting.delete(tab);
    port.onDisconnect.addListener(() => {
      if (contents.get(tab) === port) contents.delete(tab);
      local.get(tab)?.reject(new Error(label("ui.browser-overlay.service-page-closed")));
      local.delete(tab);
    });
    port.onMessage.addListener(async (message) => {
      // Panel bookkeeping comes first and synchronously: the panel's frame may
      // say hello before anything this handler awaits has settled.
      if (message.kind === "panel-open") {
        if (typeof message.token === "string")
          panels.set(message.token, { tab, payload: message.payload, origin });
        return;
      }
      if (message.kind === "panel-close") {
        panels.get(message.token)?.port?.disconnect();
        panels.delete(message.token);
        return;
      }
      const pairing = await pairingFor(origin);
      switch (message.kind) {
        case "hello": {
          let state = await tabState(tab);
          if (!pairing) state = { on: false, paint: false, origin };
          else if (!state || state.origin !== origin)
            state = { on: pairing.always, paint: false, origin };
          // A page that is still on when it connects again (the background
          // was restarted) says whether it paints: its own shortcut may be
          // what woke the background, and that change follows this hello.
          else if (state.on && typeof message.paint === "boolean")
            state = { ...state, paint: message.paint };
          await setTabState(tab, state);
          port.postMessage({ kind: "state", on: state.on, paint: state.paint, epoch: epoch(tab) });
          const waiting = queued.get(tab) ?? [];
          queued.delete(tab);
          if (state.on) for (const queuedMessage of waiting) port.postMessage(queuedMessage);
          break;
        }
        case "load": {
          const state = await tabState(tab);
          if (pairing && state?.on && state.origin === origin)
            await load(tab, origin, pairing);
          break;
        }
        case "paint": {
          const state = await tabState(tab);
          if (state) await setTabState(tab, { ...state, paint: !!message.paint && state.on });
          break;
        }
        case "targets": {
          // The page names the opaque tokens it shows and learns the target
          // of each one the paired registry maps, nothing else.
          // The stored state first: after a restart it restores the tab's
          // generation, which a question sent right after hello names.
          const state = await tabState(tab);
          if (!Array.isArray(message.tokens) || message.epoch !== epoch(tab)) break;
          if (!pairing || !state?.on || state.origin !== origin) break;
          const tokens = [...new Set(message.tokens.slice(0, MAX_TOKENS))].filter(isSurfaceToken);
          const read = await corpusFor(tab, origin);
          if (contents.get(tab) !== port || message.epoch !== epoch(tab)) break;
          if (read?.epoch !== epoch(tab)) break;
          const answer = {};
          for (const token of tokens) {
            const target = read.targets?.get(token);
            if (target) answer[token] = target;
          }
          port.postMessage({ kind: "targets", tokens, targets: answer, epoch: epoch(tab) });
          break;
        }
        case "local":
          local.get(tab)?.resolve(message);
          local.delete(tab);
          break;
        case "local-failed":
          local.get(tab)?.reject(new Error(message.message));
          local.delete(tab);
          break;
        case "layer-close":
          if (layers.get(message.token)?.tab === tab) closeLayer(message.token);
          break;
      }
    });
  }

  /* --- the pinned panel --- */
  function onPanel(port) {
    if (!ownPage(api, port.sender?.url, "panel.html")) {
      port.disconnect();
      return;
    }
    let token;
    port.onMessage.addListener(async (message) => {
      if (message.kind === "panel-hello") {
        const panel = panels.get(message.token);
        // The frame must sit in the tab whose content script opened it.
        if (!panel || port.sender.tab?.id !== panel.tab) return port.disconnect();
        token = message.token;
        panel.port = port;
        // The record's facts come from the corpus the background holds for the
        // tab; the content script never sees them. The panel shows the record
        // at once; facts a restarted background reads again follow.
        const send = () => {
          const facts = recordFacts(corpora.get(panel.tab)?.corpus, panel.payload?.info?.feature?.id) ?? [];
          if (panels.get(token)?.port !== port) return;
          try {
            port.postMessage({ kind: "panel-data", token, payload: { ...panel.payload, facts } });
          } catch {
            // The panel closed while the corpus was read.
          }
        };
        const held = corpora.has(panel.tab);
        send();
        if (!held && (await corpusFor(panel.tab, panel.origin))) send();
        return;
      }
      const panel = panels.get(token);
      if (!panel || message.token !== token) return;
      const content = contents.get(panel.tab);
      switch (message.kind) {
        case "panel-size":
          content?.postMessage({
            kind: "panel-size",
            token,
            height: Math.max(0, Math.min(Number(message.height) || 0, 4000)),
          });
          break;
        case "panel-unpin":
          content?.postMessage({ kind: "panel-unpin", token });
          break;
        case "panel-paint":
          content?.postMessage({ kind: "command", name: "paint" });
          break;
        case "toast":
          content?.postMessage({ kind: "toast", text: String(message.text).slice(0, 500) });
          break;
        case "open-atlas": {
          await corpusFor(panel.tab, panel.origin);
          const meta = status.get(panel.tab)?.meta;
          const id = panel.payload?.info?.feature?.id;
          if (!meta || !FEATURE.test(id || "")) return;
          // A fact in the panel opens the record at its section; the panel
          // names one of the record page's sections or none.
          const section = RECORD_SECTIONS.has(message.section) ? `/-/${message.section}` : "";
          const route = `/record/${id.split("/").map(encodeURIComponent).join("/")}${section}`;
          const read = corpora.get(panel.tab);
          // The reader layer shows the record over the page; without a corpus
          // in memory (the background restarted) Atlas opens in a new tab.
          if (!read || !openReader || !content) {
            if (meta.atlasTemplate)
              await api.tabs.create({
                url: meta.atlasTemplate.replace("{route}", route),
                openerTabId: panel.tab,
              });
            return;
          }
          const session = await openReader({
            tab: panel.tab,
            corpus: read.corpus,
            route,
            target: read.target,
          });
          const layer = crypto.randomUUID();
          // An opaque token marks the scenarios of the reference it stands for.
          const ref = String(panel.payload.info.target || panel.payload.info.value || id).slice(0, 500);
          layers.set(layer, {
            tab: panel.tab,
            session,
            payload: {
              // The inspected element's scenarios are marked when the whole
              // record opens; a fact's section opens without, or the reader
              // would scroll to the scenarios instead of the section.
              reader: `${api.runtime.getURL("reader.html")}?session=${encodeURIComponent(session)}${section ? "" : `&facet-inspect=${encodeURIComponent(ref)}`}#${route}`,
              repo: meta.repo || "",
              ref: meta.ref || "",
              commit: meta.commit || "",
              theme: panel.payload.theme,
              language: panel.payload.language,
            },
          });
          content.postMessage({ kind: "layer-open", token: layer });
          break;
        }
      }
    });
  }

  /* --- the reader layer --- */
  function closeLayer(token) {
    const layer = layers.get(token);
    if (!layer) return;
    layers.delete(token);
    layer.port?.disconnect();
    void closeReader?.(layer.session);
    contents.get(layer.tab)?.postMessage({ kind: "layer-close", token });
  }
  function onLayer(port) {
    if (!ownPage(api, port.sender?.url, "layer.html")) {
      port.disconnect();
      return;
    }
    let token;
    port.onMessage.addListener((message) => {
      if (message.kind === "layer-hello") {
        const layer = layers.get(message.token);
        if (!layer || port.sender.tab?.id !== layer.tab) return port.disconnect();
        token = message.token;
        layer.port = port;
        port.postMessage({ kind: "layer-data", token, payload: layer.payload });
      } else if (message.kind === "layer-close" && message.token === token) closeLayer(token);
    });
    port.onDisconnect.addListener(() => {
      if (token && layers.get(token)?.port === port) closeLayer(token);
    });
  }
  function forgetLayers(tab) {
    for (const [token, layer] of layers) if (layer.tab === tab) closeLayer(token);
  }

  /* --- turning the overlay on --- */
  const injecting = new Map(); // tab id → when its script was last injected
  async function inject(tab) {
    // A script injected a moment ago is about to say hello.
    if (contents.has(tab) || Date.now() - (injecting.get(tab) ?? -Infinity) < 2000) return;
    injecting.set(tab, Date.now());
    try {
      await api.scripting.executeScript({
        target: { tabId: tab },
        files: [contentScript],
      });
    } catch (error) {
      injecting.delete(tab);
      throw error;
    }
  }
  /**
   * Turns the overlay of a tab on or off. `reset` starts a new pairing
   * generation: the page drops the index it holds and loads again.
   */
  async function setOn(tab, origin, on, paint = false, { reset = false } = {}) {
    const before = await tabState(tab);
    const wasOn = !!before?.on && before.origin === origin;
    if (!on || reset || !wasOn) epochs.set(tab, epoch(tab) + 1);
    if (on && (reset || !wasOn)) refresh.add(tab);
    await setTabState(tab, { on, paint: on && paint, origin });
    if (!on || reset || !wasOn) setStatus(tab, { phase: "idle" });
    // A running content script follows the new state and asks for its index;
    // otherwise the injected one says hello first.
    const port = contents.get(tab);
    if (port) port.postMessage(await stateMessage(tab));
    else if (on || wasOn) await inject(tab);
  }

  /* --- the toolbar popup --- */
  async function popupState(tabId, url) {
    const origin = pageOrigin(url || "");
    let state = origin ? await tabState(tabId) : null;
    // A tab that is on but has no connected script (the background was
    // restarted) gets it again; a tab that cannot is off.
    if (state?.on && state.origin === origin && !contents.has(tabId))
      try {
        await inject(tabId);
      } catch {
        state = { ...state, on: false, paint: false };
        await setTabState(tabId, state);
      }
    return {
      kind: "popup-state",
      tab: tabId,
      origin,
      loopback: !!origin && isLoopback(origin),
      pairing: origin ? await pairingFor(origin) : null,
      on: !!state?.on && state.origin === origin,
      paint: !!state?.paint && state.origin === origin,
      status: status.get(tabId) ?? { phase: "idle" },
    };
  }
  function onPopup(port) {
    if (!ownPage(api, port.sender?.url, "popup.html")) {
      port.disconnect();
      return;
    }
    popups.add(port);
    port.onDisconnect.addListener(() => popups.delete(port));
    port.onMessage.addListener(async (message) => {
      try {
        const tab = await api.tabs.get(message.tab);
        const origin = pageOrigin(tab.url || "");
        if (message.kind !== "popup-hello" && !origin)
          throw new Error(label("ui.browser-overlay.service-tab-shows-no-web-page"));
        switch (message.kind) {
          case "popup-hello":
            break;
          case "pair": {
            const pairing = validPairing(origin, message.pairing);
            if (pairing.always) {
              if (!(await api.permissions.contains({ origins: [originPattern(origin)] })))
                throw new Error(label("ui.browser-overlay.service-browser-has-not-granted-access-origin"));
              await register(origin);
            } else await unregister(origin);
            await api.storage.local.set({
              [PAIRINGS]: { ...(await pairings()), [origin]: pairing },
            });
            if (pairing.provider === "local") binding.set(tab.id, origin);
            else binding.delete(tab.id);
            await setOn(tab.id, origin, true, false, { reset: true });
            break;
          }
          case "unpair": {
            const all = await pairings();
            delete all[origin];
            await api.storage.local.set({ [PAIRINGS]: all });
            binding.delete(tab.id);
            await unregister(origin);
            await setOn(tab.id, origin, false, false, { reset: true });
            break;
          }
          case "toggle":
            if (!(await pairingFor(origin)))
              throw new Error(label("ui.browser-overlay.service-pair-origin-first"));
            await setOn(tab.id, origin, message.on === true);
            break;
          case "paint": {
            const state = await tabState(tab.id);
            if (!state?.on) await setOn(tab.id, origin, true, message.paint === true);
            else await deliver(tab.id, { kind: "command", name: "paint" });
            break;
          }
          default:
            throw new Error(label("ui.browser-overlay.service-unknown-popup-message"));
        }
        port.postMessage(await popupState(tab.id, tab.url));
      } catch (error) {
        port.postMessage({ kind: "popup-error", message: error.message });
      }
    });
  }

  api.runtime.onConnect.addListener((port) => {
    if (port.name === "facet-overlay") onContent(port);
    else if (port.name === "facet-overlay-panel") onPanel(port);
    else if (port.name === "facet-overlay-popup") onPopup(port);
    else if (port.name === "facet-overlay-layer") onLayer(port);
  });

  /* --- keyboard commands --- */
  api.commands?.onCommand.addListener(async (command, tab) => {
    if (!tab?.id) return;
    const origin = pageOrigin(tab.url || "");
    if (!origin || !(await pairingFor(origin))) return;
    const state = await tabState(tab.id);
    const on = !!state?.on && state.origin === origin;
    const name = { "toggle-overlay": "toggle-pin", "paint-page": "paint" }[command];
    if (!name) return;
    // An overlay that is on gets the command, through a new connection when
    // the background was restarted; one that is off turns on first.
    await (on
      ? deliver(tab.id, { kind: "command", name })
      : setOn(tab.id, origin, true, command === "paint-page")
    ).catch(() => {});
  });

  function forgetPanels(tab) {
    forgetLayers(tab);
    for (const [token, panel] of panels)
      if (panel.tab === tab) {
        panel.port?.disconnect();
        panels.delete(token);
      }
  }

  api.tabs.onRemoved.addListener((tab) => {
    status.delete(tab);
    epochs.delete(tab);
    corpora.delete(tab);
    loading.delete(tab);
    dropped.delete(tab);
    refresh.delete(tab);
    queued.delete(tab);
    injecting.delete(tab);
    binding.delete(tab);
    void api.storage.session.remove(TAB + tab);
    void api.storage.session.remove(PRIVATE + tab);
    forgetPanels(tab);
  });

  // A navigation ends the page that held panels and a local read. Without
  // "always on" it also ends the overlay: the access the toolbar granted for
  // this page does not carry over to the next one.
  api.tabs.onUpdated?.addListener(async (tab, change, info) => {
    if (change.status !== "loading") return;
    forgetPanels(tab);
    queued.delete(tab);
    local.get(tab)?.reject(new Error(label("ui.browser-overlay.service-page-closed")));
    local.delete(tab);
    const origin = pageOrigin(info?.url || change.url || "");
    const state = await tabState(tab);
    const pairing = origin ? await pairingFor(origin) : null;
    if (state?.on && (!pairing || !pairing.always || state.origin !== origin)) {
      epochs.set(tab, epoch(tab) + 1);
      await api.storage.session.set({ [TAB + tab]: { on: false, paint: false, origin, epoch: epoch(tab) } });
      setStatus(tab, { phase: "idle" });
    }
    await badge(tab, origin);
  });

  void defaultIcon(api);

  /**
   * Private corpora end with the connection that read them. A tab showing an
   * index read with that account turns off in a new generation: the page drops
   * the index, its panel and reader layer close, and nothing is read again
   * until the reader turns the overlay on. Local and public reads stay.
   */
  async function clearPrivate(provider, origin) {
    privateGeneration++;
    const cleared = (forge) =>
      !!forge?.origin &&
      (!provider || forge.provider === provider) &&
      (!origin || forge.origin === origin);
    for (const key of [...indexes.keys()])
      if (cleared(forgeOf(JSON.parse(key)))) indexes.delete(key);
    for (const [tab, read] of [...corpora])
      if (read.private && cleared(forgeOf(read.target))) {
        corpora.delete(tab);
        dropped.add(tab);
      }
    const held = (await api.storage.session.get(null)) ?? {};
    for (const [name, value] of Object.entries(held)) {
      if (!name.startsWith(PRIVATE)) continue;
      const tab = Number(name.slice(PRIVATE.length));
      if (!Number.isInteger(tab) || !cleared(value)) continue;
      await api.storage.session.remove(name);
      const state = await tabState(tab);
      if (value.epoch !== epoch(tab) || !state?.on) continue;
      corpora.delete(tab);
      dropped.add(tab);
      forgetPanels(tab);
      await setOn(tab, state.origin, false, false, { reset: true }).catch(() => {});
    }
  }

  return {
    clearPrivate,
    badge,
    popupState,
    native,
  };
}
