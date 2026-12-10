/** One source file's place under the files kind: `/contents/files/<path>`. */

import { useMemo } from "react";
import { contents } from "@/screens";
import type { PageContext } from "../context";
import { fileImpact } from "../derive-file-impact";
import { FILES_KIND, href } from "../route";
import { hubCrumb } from "./contents";

// @facet: registry/coverage/file-impact
// @facet-role: primary
export function FileImpactPlace({ ctx, path }: { ctx: PageContext; path: string }) {
  const impact = useMemo(() => fileImpact(ctx.model, path), [ctx.model, path]);
  return (
    <contents.ContentsCrumbContext.Provider value={hubCrumb(ctx)}>
      <contents.FileImpactPage
        impact={impact}
        onFiles={() => ctx.go(href({ area: "contents", kind: FILES_KIND }))}
        onOpenRecord={(id) => ctx.go(href({ area: "record", id }))}
      />
    </contents.ContentsCrumbContext.Provider>
  );
}
