import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "public/techdesk-outlook-send.xml");
// No change to the installed add-in. IT must explicitly install this manifest
// after configuring Office SSO and accepting the send-blocking policy.
rmSync(output, { force: true });
const origin = process.env.PUBLIC_APP_ORIGIN;
const developmentHost = origin && /(?:\.replit\.dev|localhost|127\.0\.0\.1|\.local)(?::\d+)?\/?$/i.test(origin);
if (origin && process.env.GRAPH_CLIENT_ID && !developmentHost) {
  execFileSync(process.execPath, [
    resolve(root, "scripts/generate-manifest.mjs"),
    process.env.PUBLIC_APP_ORIGIN, output, "--send-checks",
  ], { stdio: "inherit" });
} else {
  console.warn("Send-check manifest not generated: a canonical production origin and Entra application ID are required; development origins are not deployable.");
}
