// Entry of the offscreen document that runs the overlay's scanner on Chromium.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { extension } from "../extension/extension-api.mjs";
import { serveScan } from "./scan-host.mjs";

serveScan(extension);
