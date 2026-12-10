import { label } from "../labels.mjs";
export function gitlabOrigin(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.pathname !== "/" ||
    [
      "github.com",
      "api.github.com",
      "raw.githubusercontent.com",
      "codeload.github.com",
    ].includes(url.hostname)
  )
    throw new Error(label("ui.browser-extension-hosts.gitlab-origin-enter-gitlab-instance-https-address"));
  return url.origin;
}
export const hostPattern = (origin) =>
  `https://${new URL(gitlabOrigin(origin)).hostname}/*`;
export const instanceKey = (origin) => "facet-gitlab:" + gitlabOrigin(origin);
