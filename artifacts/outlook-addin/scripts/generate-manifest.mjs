import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

// Explicit origin only: development domains must never be mistaken for a
// published address. No tokens, credentials, or user IDs belong in manifests.
const [originArg, outputArg = "manifest/techdesk-outlook.xml"] = process.argv.slice(2);
const sendChecks = process.argv.includes("--send-checks");
const version = process.argv.find(arg => arg.startsWith("--manifest-version="))?.split("=")[1]
  ?? (sendChecks ? "1.0.0.3" : "1.0.0.1");
if (!/^\d{1,5}(?:\.\d{1,5}){3}$/.test(version) || version.split(".").some(n => Number(n) > 65535)) {
  throw new Error("Manifest version must contain four numeric parts between 0 and 65535.");
}
// Public Entra application ID; never put a client secret or token in XML.
const ssoClientId = process.env.GRAPH_CLIENT_ID;
if (sendChecks && !/^[0-9a-f-]{36}$/i.test(ssoClientId ?? "")) {
  throw new Error("Send-check manifest requires the configured Entra application ID.");
}
if (!originArg) throw new Error("Usage: node scripts/generate-manifest.mjs https://approved-host.example [output.xml]");
const originUrl = new URL(originArg);
if (originUrl.protocol !== "https:" || originUrl.username || originUrl.password || originUrl.pathname !== "/" || originUrl.search || originUrl.hash) {
  throw new Error("Supply an HTTPS origin only, without credentials, path or query.");
}
if (sendChecks && (originUrl.hostname.endsWith(".replit.dev") || originUrl.hostname === "localhost"
  || originUrl.hostname === "127.0.0.1" || originUrl.hostname.endsWith(".local"))) {
  throw new Error("The production send-check manifest cannot use a development or local host.");
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const origin = originUrl.origin;
const escape = value => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const pane = escape(`${origin}/outlook-addin/?host=outlook`);
const commands = escape(`${origin}/outlook-addin/commands.html`);
const icon = size => escape(`${origin}/outlook-addin/icons/techdesk-${size}.png`);
const resources = `<Resources>
  <bt:Images>${[16, 32, 80].map(n => `<bt:Image id="Icon.${n}" DefaultValue="${icon(n)}"/>`).join("")}</bt:Images>
  <bt:Urls><bt:Url id="Taskpane.Url" DefaultValue="${pane}"/><bt:Url id="Commands.Url" DefaultValue="${commands}"/>${sendChecks ? `<bt:Url id="SendRuntime.Url" DefaultValue="${escape(`${origin}/outlook-addin/send-check.html`)}"/><bt:Url id="SendRuntime.Js" DefaultValue="${escape(`${origin}/outlook-addin/send-check.js`)}"/>` : ""}</bt:Urls>
  <bt:ShortStrings><bt:String id="Group.Label" DefaultValue="TechDesk"/><bt:String id="Pane.Label" DefaultValue="TechDesk case tools"/></bt:ShortStrings>
  <bt:LongStrings><bt:String id="Pane.Tooltip" DefaultValue="Create or link a support case, update next action, draft a reply, and open Knowledge Base or Resolve."/></bt:LongStrings>
</Resources>`;
const extension = (type, pin) => `<ExtensionPoint xsi:type="${type}">
  <OfficeTab id="TabDefault"><Group id="TechDesk.${type}.Group">
    <Label resid="Group.Label"/><Control xsi:type="Button" id="TechDesk.${type}.Pane">
      <Label resid="Pane.Label"/><Supertip><Title resid="Pane.Label"/><Description resid="Pane.Tooltip"/></Supertip>
      <Icon>${[16, 32, 80].map(n => `<bt:Image size="${n}" resid="Icon.${n}"/>`).join("")}</Icon>
      <Action xsi:type="ShowTaskpane"><SourceLocation resid="Taskpane.Url"/>${pin ? "<SupportsPinning>true</SupportsPinning>" : ""}${pin && type === "MessageReadCommandSurface" ? "<SupportsNoItemContext>true</SupportsNoItemContext>" : ""}</Action>
    </Control>
  </Group></OfficeTab>
</ExtensionPoint>`;
const hosts = (shared, pin) => `<Hosts><Host xsi:type="MailHost">${sendChecks && pin ? `<Runtimes><Runtime resid="SendRuntime.Url"><Override type="javascript" resid="SendRuntime.Js"/></Runtime></Runtimes>` : ""}<DesktopFormFactor>
  ${shared ? "<SupportsSharedFolders>true</SupportsSharedFolders>" : ""}
  <FunctionFile resid="Commands.Url"/>
  ${extension("MessageReadCommandSurface", pin)}${extension("MessageComposeCommandSurface", pin)}
  ${sendChecks && pin ? `<ExtensionPoint xsi:type="LaunchEvent"><LaunchEvents><LaunchEvent Type="OnMessageSend" FunctionName="techdeskCheckSendSubject" SendMode="Block"/></LaunchEvents><SourceLocation resid="SendRuntime.Url"/></ExtensionPoint>` : ""}
</DesktopFormFactor></Host></Hosts>`;
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
 xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0"
 xsi:type="MailApp">
  <Id>3c821c7c-d1ab-4f2e-b8c1-cabf300d9238</Id>
  <Version>${version}</Version><ProviderName>Tinius Olsen</ProviderName><DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="TechDesk"/>
  <Description DefaultValue="TechDesk support case assistant. Outlook remains the email workspace."/>
  <IconUrl DefaultValue="${icon(64)}"/><HighResolutionIconUrl DefaultValue="${icon(128)}"/>
  <SupportUrl DefaultValue="${pane}"/>
  <AppDomains><AppDomain>${escape(origin)}</AppDomain><AppDomain>https://login.microsoftonline.com</AppDomain></AppDomains>
  <Hosts><Host Name="Mailbox"/></Hosts>
  <Requirements><Sets><Set Name="Mailbox" MinVersion="1.5"/></Sets></Requirements>
  <FormSettings>
    <Form xsi:type="ItemRead"><DesktopSettings><SourceLocation DefaultValue="${pane}"/><RequestedHeight>450</RequestedHeight></DesktopSettings></Form>
    <Form xsi:type="ItemEdit"><DesktopSettings><SourceLocation DefaultValue="${pane}"/></DesktopSettings></Form>
  </FormSettings>
  <Permissions>ReadWriteMailbox</Permissions>
  <Rule xsi:type="RuleCollection" Mode="Or"><Rule xsi:type="ItemIs" ItemType="Message" FormType="Read"/><Rule xsi:type="ItemIs" ItemType="Message" FormType="Edit"/></Rule>
  <DisableEntityHighlighting>false</DisableEntityHighlighting>
  <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides" xsi:type="VersionOverridesV1_0">
    <Requirements><bt:Sets DefaultMinVersion="1.5"><bt:Set Name="Mailbox"/></bt:Sets></Requirements>
    ${hosts(false, false)}${resources}
    <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides/1.1" xsi:type="VersionOverridesV1_1">
      <Requirements><bt:Sets DefaultMinVersion="1.13"><bt:Set Name="Mailbox"/></bt:Sets></Requirements>
      ${hosts(true, true)}${resources}
      ${sendChecks ? `<WebApplicationInfo><Id>${escape(ssoClientId)}</Id><Resource>${escape(`api://${originUrl.host}/${ssoClientId}`)}</Resource><Scopes><Scope>openid</Scope><Scope>profile</Scope></Scopes></WebApplicationInfo>` : ""}
    </VersionOverrides>
  </VersionOverrides>
</OfficeApp>
`;
const out = resolve(root, outputArg);
await mkdir(dirname(out), { recursive: true });
await writeFile(out, xml);

// Small raster brand-letter icons, with no remote image dependency.
function crc32(buffer) {
  let c = 0xffffffff;
  for (const b of buffer) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const type = Buffer.from(name);
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([head, type, data, tail]);
}
function png(size) {
  const bitmap = ["11111011110", "00100010001", "00100010001", "00100010001", "00100010001", "00100010001", "00100011110"];
  const scale = Math.max(1, Math.floor(size / 14)), w = 11 * scale, h = 7 * scale;
  const x0 = Math.floor((size - w) / 2), y0 = Math.floor((size - h) / 2);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const bx = Math.floor((x - x0) / scale), by = Math.floor((y - y0) / scale);
    const white = bx >= 0 && by >= 0 && bx < 11 && by < 7 && bitmap[by][bx] === "1";
    const offset = y * (size * 4 + 1) + 1 + x * 4;
    raw.set(white ? [255, 255, 255, 255] : [30, 39, 97, 255], offset);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
await mkdir(resolve(root, "public/icons"), { recursive: true });
for (const size of [16, 32, 64, 80, 128]) {
  // Manifest generation must not rewrite the installed task pane's assets.
  try { await writeFile(resolve(root, `public/icons/techdesk-${size}.png`), png(size), { flag: "wx" }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
}
console.log(`Wrote ${out}. Review hosting accessibility and run the Microsoft manifest validator before IT installation.`);
