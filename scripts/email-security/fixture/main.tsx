import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { EmailHtmlContent } from "../../../artifacts/support-cockpit/src/components/EmailHtmlContent";
import { SafeEmailBody } from "../../../artifacts/outlook-addin/src/components/live/EmailEvidence";
import type {} from "../fixture-api";

const root = createRoot(document.getElementById("root")!);

window.renderEmail = (renderer, body) => {
  // Mount the production components, including their real DOMParser/innerHTML
  // and srcDoc paths. No mocked sanitizer, iframe, API, session or CSP.
  flushSync(() => root.render(renderer === "cockpit"
    ? <EmailHtmlContent html={body} testId="email-under-test" />
    : <SafeEmailBody body={body} testId="email-under-test" />));
};
