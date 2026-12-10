import { showAccessGate } from "../access-gate.mjs";
import { githubRepositoryPage } from "./github/page-context.mjs";
import { mobileHost } from "./mobile-host.mjs";
import { context } from "./routes.mjs";
import { extension } from "../extension-api.mjs";
import { label } from "../labels.mjs";
let panel, frame, session, currentKey, deadline, stateLabel, mobile;
let hidden = [],
  selected = [];
function current() {
  const target = context(
    location.href,
    document.querySelector("[data-project-full-path]")?.dataset.projectFullPath,
    [location.origin],
  );
  if (
    target?.provider === "github" &&
    !githubRepositoryPage(document, location.href, target.repo)
  )
    return null;
  if (
    target?.provider === "gitlab" &&
    !document.querySelector("[data-project-full-path]") &&
    !document.body.dataset.page?.startsWith("projects:") &&
    !location.pathname.includes("/-/atlas")
  )
    return null;
  return target;
}
function nav() {
  return document.querySelector(
    'nav[aria-label="Repository"], .js-repo-nav, [data-testid="super-sidebar"]',
  );
}
function restore() {
  for (const [node, value, priority] of hidden) {
    if (value) node.style.setProperty("display", value, priority);
    else node.style.removeProperty("display");
  }
  hidden = [];
  for (const [node, value, wasSelected] of selected) {
    if (value !== null) node.setAttribute("aria-current", value);
    else node.removeAttribute("aria-current");
    if (wasSelected) node.classList.add("selected");
  }
  selected = [];
  const entry = document.querySelector("#facet-atlas-entry");
  entry?.removeAttribute("aria-current");
  if (entry) entry.style.boxShadow = "";
}
function close() {
  mobile?.dispose();
  mobile = null;
  clearTimeout(deadline);
  panel?.remove();
  panel = null;
  frame = null;
  currentKey = null;
  restore();
  if (session)
    void extension.runtime
      .sendMessage({ kind: "facet-stop", session })
      .catch(() => {});
  session = null;
}
function select(entry, navigation) {
  for (const node of navigation.querySelectorAll("[aria-current], .selected")) {
    if (node === entry) continue;
    selected.push([
      node,
      node.getAttribute("aria-current"),
      node.classList.contains("selected"),
    ]);
    node.removeAttribute("aria-current");
    node.classList.remove("selected");
  }
  entry.setAttribute("aria-current", "page");
}
function mount(entry, navigation) {
  const main =
    document.querySelector(
      '#repo-content-pjax-container, #repo-content-turbo-frame, main, [role="main"]',
    ) || document.body;
  for (const child of [...main.children]) {
    if (
      child === navigation ||
      child.contains(navigation) ||
      child.tagName === "SCRIPT" ||
      child.tagName === "STYLE"
    )
      continue;
    hidden.push([
      child,
      child.style.getPropertyValue("display"),
      child.style.getPropertyPriority("display"),
    ]);
    child.style.setProperty("display", "none", "important");
  }
  panel = document.createElement("section");
  panel.id = "facet-atlas-panel";
  panel.setAttribute(
    "aria-label",
    label("ui.browser-extension-hosts.content-atlas"),
  );
  panel.setAttribute("aria-labelledby", "facet-atlas-entry");
  panel.style.cssText =
    "display:flex;flex-direction:column;width:100%;min-height:650px;background:var(--bgColor-default,#fff)";
  stateLabel = document.createElement("p");
  stateLabel.setAttribute("role", "status");
  stateLabel.style.cssText =
    "margin:0;padding:8px 24px;font:12px system-ui;color:var(--fgColor-muted,#59636e)";
  stateLabel.textContent = label(
    "ui.browser-extension-hosts.content-checking-access",
  );
  panel.append(stateLabel);
  main.append(panel);
  panel.style.height = `max(650px, calc(100vh - ${Math.round(panel.getBoundingClientRect().top)}px))`;
  select(entry, navigation);
}
function ensureEntry(target) {
  let navigation = nav();
  if (!navigation) {
    navigation = document.querySelector("#facet-atlas-navigation");
    if (!navigation) {
      navigation = document.createElement("nav");
      navigation.id = "facet-atlas-navigation";
      navigation.setAttribute(
        "aria-label",
        label("ui.browser-extension-hosts.content-repository-navigation"),
      );
      navigation.style.cssText =
        "display:flex;gap:16px;padding:12px 24px;border-bottom:1px solid #d1d9e0;font:14px system-ui";
      const code = document.createElement("a");
      code.href = "/" + target.repo;
      code.textContent = label("ui.browser-extension-hosts.content-code");
      navigation.append(code);
      const main = document.querySelector('main, [role="main"]');
      if (main) main.before(navigation);
      else document.body.prepend(navigation);
    }
  }
  let entry = navigation.querySelector("#facet-atlas-entry");
  if (!entry) {
    entry = document.createElement("a");
    entry.id = "facet-atlas-entry";
    // Geometry of the existing FACET mark, in the host navigation's icon colour.
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 100 100");
    icon.setAttribute("width", "16");
    icon.setAttribute("height", "16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.style.cssText = "flex:none;color:var(--fgColor-muted,currentColor)";
    for (const [x, y] of [
      [0, 0],
      [56, 22],
    ]) {
      const bar = document.createElementNS(icon.namespaceURI, "rect");
      for (const [name, value] of Object.entries({
        x,
        y,
        width: 44,
        height: 78,
        fill: "currentColor",
      }))
        bar.setAttribute(name, String(value));
      icon.append(bar);
    }
    const name = document.createElement("span");
    name.textContent = label("ui.browser-extension-hosts.content-atlas");
    entry.append(icon, name);
    const template = navigation.querySelector("a");
    if (template) entry.className = template.className;
    entry.classList.remove("selected");
    entry.removeAttribute("aria-current");
    entry.style.cssText =
      "display:inline-flex;align-items:center;gap:8px;padding:8px 12px;color:inherit;text-decoration:none;white-space:nowrap";
    const list = navigation.querySelector("ul");
    if (list) {
      const item = document.createElement("li");
      item.className = template?.closest("li")?.className || "";
      item.dataset.facetAtlasItem = "";
      item.append(entry);
      list.insertBefore(item, template?.closest("li")?.nextSibling || null);
    } else navigation.append(entry);
    entry.addEventListener("click", (event) => {
      event.preventDefault();
      mobile?.enter();
      location.hash = "facet-atlas";
      void open(current());
    });
    if (panel) select(entry, navigation);
    navigation.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (link && link.id !== "facet-atlas-entry" && panel) close();
    });
  }
  entry.href = "/" + target.repo + location.search + "#facet-atlas";
  return { entry, navigation };
}
async function open(target) {
  if (!target) return;
  const key = JSON.stringify({ ...target, route: null });
  if (panel && currentKey === key) {
    if (session)
      void extension.runtime
        .sendMessage({
          kind: "facet-route",
          session,
          route: target.route || "/",
        })
        .catch(() => {});
    return;
  }
  close();
  currentKey = key;
  const { entry, navigation } = ensureEntry(target);
  mount(entry, navigation);
  const openedPanel = panel;
  deadline = setTimeout(() => {
    if (panel === openedPanel)
      stateLabel.textContent = label(
        "ui.browser-extension-hosts.content-loading-taking-too-long-reload-repository",
      );
  }, 600000);
  try {
    const result = await extension.runtime.sendMessage({
      kind: "facet-start",
      target,
    });
    if (panel !== openedPanel) {
      if (result?.session)
        void extension.runtime.sendMessage({
          kind: "facet-stop",
          session: result.session,
        });
      return;
    }
    if (result?.accessRequired) {
      clearTimeout(deadline);
      stateLabel.remove();
      showAccessGate(panel, {
        installation: result.installation,
        provider: target.provider,
        openSettings: async () => {
          const answer = await extension.runtime.sendMessage({
            kind: "facet-open-account",
            target,
          });
          if (answer?.error) throw new Error(answer.error);
        },
        retry: () => {
          currentKey = null;
          void open(current());
        },
      });
      return;
    }
    if (!result?.session)
      throw new Error(
        result?.error || "Extension did not return a runtime session",
      );
    session = result.session;
    frame = document.createElement("iframe");
    frame.title = label(
      "ui.browser-extension-hosts.content-facet-atlas-reader",
    );
    frame.src =
      extension.runtime.getURL("reader.html") +
      "?session=" +
      encodeURIComponent(session) +
      "#" +
      (current()?.route || "/");
    frame.style.cssText = "flex:1;width:100%;min-height:600px;border:0";
    frame.addEventListener("load", () => {
      if (panel === openedPanel) stateLabel.hidden = true;
    });
    panel.append(frame);
    mobile = mobileHost({
      panel,
      frame,
      stateLabel,
      provider: target.provider === "gitlab" ? "GitLab" : "GitHub",
      onMode: (locked) => {
        if (session)
          void extension.runtime
            .sendMessage({ kind: "facet-mobile-mode", session, locked })
            .catch(() => {});
      },
    });
    stateLabel.textContent = label(
      "ui.browser-extension-hosts.content-reading-registry",
    );
  } catch (error) {
    if (panel !== openedPanel) return;
    clearTimeout(deadline);
    stateLabel.textContent = label(
      "ui.browser-extension-hosts.content-atlas-stopped-message",
      {
        message: error.message,
      },
    );
  }
}
extension.runtime.onMessage.addListener((m) => {
  if (m.kind === "facet-access-recheck") {
    retryAccessGate();
    return;
  }
  if (!session || m.session !== session) return;
  if (m.kind === "facet-session-cleared") {
    close();
    currentKey = null;
    history.replaceState(null, "", location.pathname + location.search);
    return;
  }
  if (m.kind === "facet-repository-progress") {
    stateLabel.textContent = label(
      "ui.browser-extension-hosts.content-loading-repository-done-total-files",
      {
        done: m.done,
        total: m.total,
      },
    );
  }
  if (m.kind === "facet-delivered") {
    clearTimeout(deadline);
    stateLabel.remove();
  }
  if (m.kind === "facet-reader-exit") mobile?.requestExit();
  if (m.kind === "facet-reader-retry") {
    currentKey = null;
    void open(current());
  }
  if (
    m.kind === "facet-reader-route" &&
    typeof m.route === "string" &&
    m.route.startsWith("/") &&
    !m.route.startsWith("//")
  ) {
    history.replaceState(
      null,
      "",
      location.pathname + location.search + "#facet-atlas" + m.route,
    );
  }
});
function sync() {
  let target;
  try {
    target = current();
  } catch {
    return;
  }
  if (!target) {
    close();
    document.querySelector("[data-facet-atlas-item]")?.remove();
    document.querySelector("#facet-atlas-entry")?.remove();
    document.querySelector("#facet-atlas-navigation")?.remove();
    return;
  }
  if (
    panel &&
    (!panel.isConnected ||
      currentKey !== JSON.stringify({ ...target, route: null }) ||
      target.route === null)
  )
    close();
  ensureEntry(target);
  if (target.route !== null) void open(target);
}
window.addEventListener("hashchange", sync);
window.addEventListener("popstate", sync);
document.addEventListener("turbo:load", sync);
sync();
let previousURL = location.href;
setInterval(() => {
  if (
    location.href !== previousURL ||
    (panel && !panel.isConnected) ||
    !document.querySelector("#facet-atlas-entry")
  ) {
    previousURL = location.href;
    sync();
  }
}, 500);

// Returning from the extension settings or GitHub consent rechecks the gate.
function retryAccessGate() {
  if (!panel?.querySelector("#facet-atlas-access")) return;
  const target = current();
  if (target) {
    currentKey = null;
    void open(target);
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") retryAccessGate();
});
