import { gitlabOrigin, hostPattern } from "./hosts/gitlab-origin.mjs";
import { label, labelLanguage } from "./labels.mjs";
export function installGitlabAccount(api, send, perform) {
  const root = document.getElementById("gitlab-controls");
  const create = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const form = create("form");
  function input(caption, id, type = "text") {
    const group = create("div", "form-group"),
      title = create("label", "d-block mb-1", caption),
      field = create("input", "form-control width-full");
    title.htmlFor = field.id = id;
    field.type = type;
    field.required = true;
    group.append(title, field);
    form.append(group);
    return field;
  }
  const originInput = input(label("ui.browser-extension.gitlab-account-gitlab-address"), "gitlab-origin", "url");
  originInput.placeholder = "https://gitlab.example.com";
  const clientInput = input(label("ui.browser-extension.gitlab-account-oauth-application-id"), "gitlab-client");
  const callback = create("code", "d-block text-mono atlas-callback");
  callback.textContent = api.identity.getRedirectURL();
  const setup = create(
    "p",
    "note",
    label("ui.browser-extension.gitlab-account-create-oauth-application-gitlab-instance"),
  );
  const add = create("button", "btn btn-primary", label("ui.browser-extension.gitlab-account-add-instance"));
  add.type = "submit";
  form.append(setup, callback, add);
  const notice = create("p", "note mt-2");
  notice.setAttribute("role", "status");
  const list = create("div", "mt-3");
  root.append(form, notice, list);
  let revision = 0;
  async function refresh() {
    const ticket = ++revision;
    const info = await send("gitlab-list");
    if (ticket !== revision) return;
    list.replaceChildren();
    for (const instance of info.instances) {
      const box = create("div", "Box mb-3"),
        header = create("div", "Box-header"),
        body = create("div", "Box-body");
      header.append(create("h3", "Box-title", instance.origin));
      const status = create(
        "p",
        "color-fg-muted",
        instance.permissionMissing
          ? label("ui.browser-extension.gitlab-account-browser-permission-missing")
          : instance.connected
            ? label("ui.browser-extension.gitlab-account-connected-login-until-until", {
                login: instance.login,
                until: new Date(instance.expiresAt).toLocaleTimeString(labelLanguage()),
              })
            : label("ui.browser-extension.gitlab-account-not-connected"),
      );
      status.setAttribute("role", "status");
      body.append(status);
      const actions = create("div", "atlas-actions");
      function action(text, name, primary = false) {
        const button = create(
          "button",
          primary ? "btn btn-primary" : "btn",
          text,
        );
        button.addEventListener("click", () =>
          perform(
            async () => {
              await send(`gitlab-${name}`, { origin: instance.origin });
              await refresh();
            },
            button,
            label("ui.browser-extension.gitlab-account-please-wait"),
          ),
        );
        actions.append(button);
        return button;
      }
      action(
        label(
          instance.connected || instance.pending
            ? "ui.browser-extension.gitlab-account-disconnect"
            : "ui.browser-extension.gitlab-account-connect-gitlab",
        ),
        instance.connected || instance.pending ? "disconnect" : "connect",
        !instance.connected,
      );
      action(label("ui.browser-extension.gitlab-account-remove-instance"), "remove");
      body.append(actions);
      if (instance.connected) {
        let repos = [],
          limit = 20,
          generation = 0;
        const controls = create("div", "atlas-actions mt-3"),
          search = create("input", "form-control atlas-grow");
        search.type = "search";
        search.placeholder = label("ui.browser-extension.gitlab-account-search-projects");
        search.setAttribute(
          "aria-label",
          label("ui.browser-extension.gitlab-account-search-projects-origin", { origin: instance.origin }),
        );
        const reload = create("button", "btn", label("ui.browser-extension.gitlab-account-refresh")),
          all = create("button", "btn", label("ui.browser-extension.gitlab-account-grant-all-available-projects"));
        const count = create("p", "note mt-2"),
          rows = create("ul", "Box mt-2 atlas-projects"),
          more = create("button", "btn mt-2", label("ui.browser-extension.gitlab-account-show-more"));
        count.setAttribute("role", "status");
        controls.append(search, reload, all);
        body.append(controls, count, rows, more);
        function render() {
          const matches = repos.filter((repo) =>
            repo.toLowerCase().includes(search.value.toLowerCase()),
          );
          count.textContent = label("ui.browser-extension.gitlab-account-count-projects-granted-granted", {
            count: matches.length,
            granted: instance.approved.length,
          });
          rows.replaceChildren();
          more.hidden = matches.length <= limit;
          for (const repo of matches.slice(0, limit)) {
            const row = create("li", "Box-row atlas-actions"),
              name = create("span", "atlas-grow", repo),
              granted = instance.approved.includes(repo);
            const button = create(
              "button",
              "btn btn-sm",
              label(granted ? "ui.browser-extension.gitlab-account-revoke" : "ui.browser-extension.gitlab-account-grant"),
            );
            button.addEventListener("click", () =>
              perform(
                async () => {
                  const next = await send(
                    granted ? "gitlab-revoke" : "gitlab-approve",
                    { origin: instance.origin, repo },
                  );
                  instance.approved = next.approved;
                  render();
                },
                button,
                label("ui.browser-extension.gitlab-account-please-wait"),
              ),
            );
            row.append(name, button);
            rows.append(row);
          }
        }
        async function load() {
          const current = ++generation;
          count.textContent = label("ui.browser-extension.gitlab-account-loading-projects");
          reload.disabled = all.disabled = true;
          try {
            const result = await send("gitlab-repositories", {
              origin: instance.origin,
            });
            if (current === generation) {
              repos = result.repositories;
              render();
            }
          } finally {
            reload.disabled = all.disabled = false;
          }
        }
        reload.addEventListener("click", () => perform(load));
        all.addEventListener("click", () =>
          perform(
            async () => {
              const next = await send("gitlab-approve-all", {
                origin: instance.origin,
              });
              instance.approved = next.approved;
              await load();
            },
            all,
            label("ui.browser-extension.gitlab-account-granting-projects"),
          ),
        );
        search.addEventListener("input", () => {
          limit = 20;
          render();
        });
        more.addEventListener("click", () => {
          limit += 20;
          render();
        });
        void perform(load);
      }
      box.append(header, body);
      list.append(box);
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // permissions.request must originate directly from the user gesture, before awaiting messages.
    let origin, grant;
    try {
      origin = gitlabOrigin(originInput.value);
      grant = api.permissions.request({ origins: [hostPattern(origin)] });
    } catch (error) {
      void perform(async () => {
        throw error;
      });
      return;
    }
    void perform(
      async () => {
        if (!(await grant))
          throw new Error(label("ui.browser-extension.gitlab-account-browser-did-not-grant-access-gitlab"));
        await send("gitlab-add", {
          origin,
          clientId: clientInput.value.trim(),
        });
        notice.textContent = label("ui.browser-extension.gitlab-account-instance-added-reload-gitlab-project-page");
        await refresh();
      },
      add,
      label("ui.browser-extension.gitlab-account-adding-instance"),
    );
  });
  window.addEventListener("focus", () => {
    void perform(refresh);
  });
  void perform(refresh);
  return { refresh };
}
