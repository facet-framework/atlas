import React, { useEffect, useRef, useState } from "react";
import { useT } from "@atlas/reader/text";
// The guide downloads the Atlas release this extension was built with.
import { version as release } from "../../../frontend/package.json";

export function LocalChatGuide({ close }) {
  const { t } = useT();
  const [platform, setPlatform] = useState(() => /Win/i.test(navigator.platform) ? "windows_amd64" : /Mac/i.test(navigator.platform) ? "darwin_arm64" : "linux_amd64");
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const windows = platform.startsWith("windows");
  const archive = `facet-atlas_${release}_${platform}.${windows ? "zip" : "tar.gz"}`;
  const commands = [
    `gh release download v${release} --repo facet-framework/atlas --pattern ${archive} --dir ../facet-atlas-bin`,
    `gh attestation verify ../facet-atlas-bin/${archive} --repo facet-framework/atlas`,
    `tar -xf ../facet-atlas-bin/${archive} -C ../facet-atlas-bin`,
    ...(platform.startsWith("darwin") ? ["xattr -dr com.apple.quarantine ../facet-atlas-bin"] : []),
    windows ? "..\\facet-atlas-bin\\facet.exe --root . ui" : "../facet-atlas-bin/facet --root . ui",
  ];
  return <dialog ref={dialog} aria-labelledby="local-chat-title" onCancel={close} style={{background:"var(--t-ground)",color:"var(--t-ink)",maxWidth:"min(42rem, 90vw)",padding:"1.5rem",border:"1px solid currentColor",borderRadius:8}}>
    <h2 id="local-chat-title">{t("ui.browser-extension-reader.local-chat-guide-open-ask-atlas-locally")}</h2><p>{t("ui.browser-extension-reader.local-chat-guide-chat-requires-atlas-your-computer")}</p>
    <label>{t("ui.browser-extension-reader.local-chat-guide-platform")} <select value={platform} onChange={event => setPlatform(event.target.value)}>
      {Object.entries({windows:"Windows",darwin:"macOS",linux:"Linux"}).flatMap(([os,name]) =>
        ["amd64","arm64"].map(arch => <option key={os+arch} value={os+"_"+arch}>{name} · {arch === "amd64" ? "x64" : "ARM64"}</option>))}
    </select></label>
    <pre style={{overflowX:"auto"}}><code>{commands.join("\n")}</code></pre>
    <button onClick={close}>{t("ui.browser-extension-reader.local-chat-guide-close")}</button>
  </dialog>;
}
