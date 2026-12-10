import primerButtons from "@primer/css/dist/buttons.css" with { type: "text" };
import { label } from "./labels.mjs";
// @facet: workspace/hosting/browser-extension
// @facet-role: related
export function showAccessGate(
  panel,
  { openSettings, retry, installation = "sign-in", provider = "github" },
) {
  const doc = panel.ownerDocument;
  const host = doc.createElement("div");
  host.id = "facet-atlas-access";
  const root = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent =
    ":host{display:block;padding:clamp(24px,7vw,72px);font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--fgColor-default,#1f2328)}section{box-sizing:border-box;max-width:680px;margin:0 auto;padding:24px;border:1px solid var(--borderColor-default,#d1d9e0);border-radius:6px;background:var(--bgColor-default,Canvas)}svg{width:32px;height:32px;fill:currentColor}h1{font-size:20px;line-height:1.3;margin:20px 0 16px}p{margin:12px 0}.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:24px}a,button{display:inline-block;font:inherit;font-weight:600;padding:9px 16px;border:1px solid var(--borderColor-default,#d0d7de);border-radius:6px;text-decoration:none;color:inherit;background:var(--bgColor-default,#fff);cursor:pointer}button.primary{background:var(--button-primary-bgColor,#1f883d);color:white;border-color:rgba(31,35,40,.15)}button:disabled{opacity:.5}a:focus-visible,button:focus-visible{outline:3px solid #6095ff;outline-offset:3px}";
  if (provider === "github") style.textContent += primerButtons;
  const section = doc.createElement("section");
  section.setAttribute("aria-labelledby", "access-title");
  const heading = doc.createElement("h1");
  heading.id = "access-title";
  heading.textContent = label("ui.browser-extension.access-gate-no-access-repository");
  const explanation = doc.createElement("p");
  explanation.textContent = label("ui.browser-extension.access-gate-facet-extension-has-no-access-repository");
  const instructions = doc.createElement("p");
  instructions.textContent = label(
    provider === "gitlab"
      ? "ui.browser-extension.access-gate-connect-gitlab-instance-extension-settings"
      : {
          installed: "ui.browser-extension.access-gate-grant-repository-extension-settings",
          "not-visible": "ui.browser-extension.access-gate-connected-github-account-sees-no-active",
          unavailable: "ui.browser-extension.access-gate-installation-status-could-not-retrieved-check",
          "sign-in": "ui.browser-extension.access-gate-connect-your-github-account-atlas-then",
        }[installation],
  );
  const actions = doc.createElement("div");
  actions.className = "actions";
  const install = doc.createElement("a");
  install.className = "btn";
  install.href = "https://github.com/apps/facet-atlas/installations/new";
  install.target = "_blank";
  install.rel = "noopener noreferrer";
  install.textContent = label("ui.browser-extension.access-gate-install-github-app");
  const connect = doc.createElement("button");
  connect.className = provider === "github" ? "btn btn-primary" : "primary";
  if (provider === "gitlab")
    host.style.setProperty("--button-primary-bgColor", "#1f75cb");
  connect.textContent = label(
    provider === "gitlab"
      ? "ui.browser-extension.access-gate-connect-gitlab"
      : installation === "sign-in"
        ? "ui.browser-extension.access-gate-connect-github"
        : "ui.browser-extension.access-gate-open-repository-grants",
  );
  const error = doc.createElement("p");
  error.setAttribute("role", "alert");
  connect.addEventListener("click", async () => {
    try {
      await openSettings();
    } catch {
      error.textContent = label("ui.browser-extension.access-gate-extension-settings-could-not-opened-use");
    }
  });
  const again = doc.createElement("button");
  again.className = "btn";
  again.textContent = label("ui.browser-extension.access-gate-check-access-again");
  again.addEventListener("click", retry);
  section.append(heading, explanation);
  if (provider === "github") {
    const checkbox = doc.createElement("input");
    checkbox.type = "checkbox";
    checkbox.disabled = true;
    checkbox.checked = installation === "installed";
    checkbox.indeterminate = ["sign-in", "unavailable"].includes(installation);
    const state = doc.createElement("label");
    state.append(
      checkbox,
      " ",
      label(
        checkbox.checked
          ? "ui.browser-extension.access-gate-github-app-installed"
          : "ui.browser-extension.access-gate-github-app-owner",
      ),
    );
    section.append(state);
    if (installation === "not-visible") actions.append(install);
  }
  actions.append(connect, again);
  section.append(instructions, actions, error);
  root.append(style, section);
  panel.append(host);
}
