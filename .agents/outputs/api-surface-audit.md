# Express API audit (current)

## Mounting/auth
- App mounts the router at `/api` (`artifacts/api-server/src/app.ts:46-52`), so every path below is `/api/...`.
- `health`, legacy `auth`, Entra auth, and Microsoft OAuth/webhook routers are mounted before `requireAuth`; all remaining routers are protected (`artifacts/api-server/src/routes/index.ts:25-51`). `requireAuth` returns `401 {error:"Unauthorized"}` (`artifacts/api-server/src/middlewares/requireAuth.ts:8-13`). Session middleware is Entra-only and refreshes expired tokens (`artifacts/api-server/src/middlewares/authMiddleware.ts:57-95`).
- Error convention: validation usually 400, missing resources 404, dependency failure 503, and successful JSON is 200 unless noted.

## Public/auth surface
|Method/path|Purpose/request|Response/dependencies|
|---|---|---|
|GET `/api/healthz`|Liveness; none|200 health payload; no dependency (`routes/health.ts:4-8`).|
|GET `/api/auth/user`|Current session|200 `{user: AuthUser|null}`; session store (`routes/auth.ts:57-63`).|
|GET `/api/login`, `/api/callback`|Disabled legacy Replit auth|410 text; none (`routes/auth.ts:65-71`).|
|GET `/api/logout`|Clear session; optional `returnTo`|302 Entra end-session URL or local return; OIDC/session store (`routes/auth.ts:73-101`).|
|POST `/api/mobile-auth/token-exchange`|Disabled legacy mobile auth|410 `{error}` (`routes/auth.ts:103-108`).|
|POST `/api/mobile-auth/logout`|Delete current session|200 `{success:true}`; session store (`routes/auth.ts:110-116`).|
|GET `/api/auth/entra/config`|Expose Entra client/config|200 config; environment/OIDC (`routes/entra-auth.ts:225-230`).|
|GET `/api/auth/entra/login`|Start Entra OIDC; optional return path|302 authorization URL; OIDC/state cookie (`routes/entra-auth.ts:232-270`).|
|GET `/api/auth/entra/callback`|OIDC callback; `code,state`|302 app/error page; OIDC/session store (`routes/entra-auth.ts:272+`).|
|GET `/api/auth/microsoft/begin`|Start delegated Microsoft consent|302 OAuth URL; Microsoft OAuth/session (`routes/microsoft-auth.ts:76-100`).|
|GET `/api/auth/microsoft/callback`|OAuth callback|HTML/redirect; Microsoft Graph token store (`routes/microsoft-auth.ts:102-138`).|
|DELETE `/api/auth/microsoft`|Disconnect delegated Microsoft account|200 status payload; token/session store (`routes/microsoft-auth.ts:140-164`).|
|GET `/api/auth/microsoft/config`|OAuth capability/config|200 config; environment (`routes/microsoft-auth.ts:166-173`).|
|GET `/api/auth/microsoft/status`|Connection status|200 status; Microsoft token store (`routes/microsoft-auth.ts:175-200`).|
|POST `/api/teams/webhook`|Graph change notification; validation token/notifications|200 validation/ack; Microsoft Graph webhook, Teams store (`routes/microsoft-auth.ts:202+`).|

## CRM, configuration, connectivity (authenticated)
|Method/path|Purpose, input|Response/dependency|
|---|---|---|
|GET `/api/config`|Runtime frontend config|200 config; env (`routes/config.ts:8-14`).|
|GET `/api/crm/accounts`|List accounts; none|200 account array; D365 PostgreSQL shadow provider; 503 while unavailable (`routes/crm.ts:56-64`).|
|GET `/api/crm/contacts`|List contacts|200 array; same (`routes/crm.ts:66-74`).|
|POST `/api/crm/contacts`|Create; `CreateTechDeskContactBody`|201 contact; 400/409/503; D365 DB/provider (`routes/crm.ts:76-95`).|
|GET `/api/crm/assets`|List assets|200 array; D365 provider (`routes/crm.ts:98-106`).|
|POST `/api/crm/assets`|Create; `CreateTechDeskAssetBody`|201 asset; 400/409/503; D365 provider (`routes/crm.ts:108-127`).|
|GET `/api/crm/servicelocations`|List service locations|200 array; D365 provider (`routes/crm.ts:130-138`).|
|GET `/api/crm/source`|Provider/health/count metadata|200 source info; 503; CRM store (`routes/crm.ts:140-146`).|
|POST `/api/crm/refresh`|Force cache refresh; none|200 source info; 409 unsupported/503; CRM provider/D365 DB (`routes/crm.ts:148-166`).|
|GET `/api/graph/status`|Email/Teams/SharePoint connectivity|200 `{email,teams,sharepoint:{status,error}}`; Graph token health (30s cache), providers (`routes/graph.ts:19-57`).|
|GET `/api/d365crm/status`|DB health|200 `{status:"connected",connected,serverVersion}` or 503 missing/error; Azure PostgreSQL (`routes/d365crm.ts:12-37`).|
|GET `/api/d365crm/tables`|List D365 DB tables|200 `{tables}`; 503 missing credentials/500 DB; PostgreSQL (`routes/d365crm.ts:39-51`).|
|GET `/api/directory/users`|Directory colleagues; query filters supported by route|200 directory-user array; Entra directory/Graph (`routes/directory.ts:5-20`).|

## Cases/resolution/attachments
|Method/path|Input/purpose|Response/dependency|
|---|---|---|
|GET `/api/cases`|List cases|200 case array/503; case store/CRM DB (`routes/cases.ts:57-65`).|
|GET `/api/stats`|Queue counts, SLA breaches, assignee counts, MTTR|200 stats object/500; case store (`routes/cases.ts:72-108`, `:285-288`).|
|POST `/api/cases`|`CreateCaseBody` (account/contact/asset, title, description, priority/category, optional new contact/asset, AI summary)|201 case projection; 400/503; atomic case store + CRM provider refresh (`routes/cases.ts:295-339`).|
|POST `/api/cases/draft-summary`|title + notes|200 `{summary}`; 400/503; AI summarizer (`routes/cases.ts:343-362`).|
|GET `/api/cases/suggest`|`q` (>=3), optional `category`|200 similar-case array (empty for short q), 503; case store + Teams summaries (`routes/cases.ts:370-383`).|
|GET `/api/cases/:caseId`|case ID|200 case; 404/503; case store (`routes/cases.ts:390-401`).|
|PATCH `/api/cases/:caseId`|`UpdateCaseBody` fields|200 updated case; 400/404/503; case store, audit log (`routes/cases.ts:408-430`).|
|POST `/api/cases/:caseId/resolve`|resolution payload|200 updated/resolution; 400/404/503; case store/CRM (`routes/cases.ts:455+`).|
|GET `/api/cases/:caseId/log`|case ID|200 log array; 503; case store (`routes/cases.ts:478+`).|
|POST `/api/cases/:caseId/summarise-latest`|none|200 AI summary/update; 404/503; email/case store + AI (`routes/cases.ts:494+`).|
|POST `/api/cases/:caseId/log`|log entry body|201/200 log entry; 400/404/503; case store (`routes/cases.ts:603+`).|
|GET `/api/cases/:caseId/resolution`|case ID|200 suggested resolution; 404/503; resolution suggester + case/KB data (`routes/resolution.ts:20-31`).|
|POST `/api/cases/:caseId/resolution/refresh`|none|200 refreshed suggestion; 503; resolution suggester (`routes/resolution.ts:34+`).|
|GET `/api/cases/:caseId/attachments`|case ID|200 attachment metadata; 404/503; case attachment store/file storage (`routes/case-attachments.ts:43-52`).|
|POST `/api/cases/:caseId/attachments/request-upload`|filename/content type/size|200 upload target; 400/503; file storage (`routes/case-attachments.ts:54-84`).|
|POST `/api/cases/:caseId/attachments/complete`|upload completion metadata|201/200 attachment; 400/503; attachment store/storage (`routes/case-attachments.ts:86-103`).|
|GET `/api/cases/:caseId/attachments/:attachmentId/view`|IDs|binary content/404/503; file storage (`routes/case-attachments.ts:105+`).|
|POST `/api/cases/backfill-ai-summaries`|admin/backfill options body|200 job/result; 503; AI backfill + case DB (`routes/ai-backfill.ts:15+`).|

## Email and Teams
|Method/path|Input/purpose|Response/dependency|
|---|---|---|
|GET `/api/email/browse`|`mailbox=personal|shared`, optional `q`|200 message list; 400/401/403/409/503; Microsoft Graph Outlook + personal mailbox store (`routes/email.ts:291-335`).|
|POST `/api/email/:caseId/attach`|`graphMessageId`, `mailbox`|200 attached case/email; 400/404/503; Graph + email/case attachment stores (`routes/email.ts:342-360`).|
|GET `/api/email/:caseId`|case ID|200 thread; 404/503; email store/Graph (`routes/email.ts:431+`).|
|GET `/api/email/:caseId/messages/:messageId/body`|IDs|200 body HTML/text; 404/503; Graph/email store (`routes/email.ts:472+`).|
|GET `/api/email/:caseId/messages/:messageId/attachments/:attachmentId/view`|IDs|binary; 404/503; Graph (`routes/email.ts:519+`).|
|POST `/api/email/:caseId/send`|to/cc/bcc/subject/body/attachments|200 sent message; 400/403/503; Graph Outlook (`routes/email.ts:606+`).|
|POST `/api/email/:caseId/read`|message IDs/read state|200 acknowledgement; 400/503; Graph/email store (`routes/email.ts:684+`).|
|GET `/api/teams/:caseId`|case ID|200 messages; 503; Teams provider/Graph (`routes/teams.ts:97-108`).|
|GET `/api/teams/:caseId/threads`|case ID|200 threads; 503; Teams store/Graph (`routes/teams.ts:110-121`).|
|POST `/api/teams/:caseId/threads`|`label`, `recipientEmails[]`|200 thread; 400/409/503; Teams Graph (`routes/teams.ts:123-154`).|
|GET `/api/teams/:caseId/threads/:threadId`|IDs|200 messages; 503; Teams Graph (`routes/teams.ts:157-174`).|
|GET `/api/teams/:caseId/threads/:threadId/members`|IDs|200 members; 503; Teams Graph (`routes/teams.ts:176-187`).|
|POST `/api/teams/:caseId/threads/:threadId/message`|`body`, recipient(s)|200 message; 400/409/503; Teams Graph (`routes/teams.ts:189-222`).|
|GET `/api/teams/:caseId/members`|case ID|200 members; 503; Teams Graph (`routes/teams.ts:225-236`).|
|POST `/api/teams/:caseId/message`|`body`, recipient(s)|200 message; 400/409/503; Teams Graph (`routes/teams.ts:238-260`).|

## Knowledge base and quick steps
- GET `/api/kb`: list articles → 200 array/503; `KbProvider` (mock or SharePoint/Graph) (`routes/kb.ts:21-28`).
- GET `/api/kb/search?q=`: search → 200 result array; missing q 400, provider 503 (`routes/kb.ts:32-44`).
- GET `/api/kb/:id`: article → 200 article, 400/404/503 (`routes/kb.ts:72-88`).
- GET `/api/kb/:id/file`: binary document with content headers; 400/404/503; SharePoint/Graph or provider (`routes/kb.ts:46-70`).
- POST `/api/kb`: body requires `caseId,caseTitle,rootCause,category,summary`; 200 saved article, 400/503; KB provider (`routes/kb.ts:90-104`).
- GET `/api/quick-steps`: user-owned list → 200; quick-steps persistence store.
- POST `/api/quick-steps`: body step → 201; 400/409; store.
- PATCH `/api/quick-steps/:id`: body updates → 200, 404/400/409; store.
- DELETE `/api/quick-steps/:id`: → 204, or 404; store.
- POST `/api/quick-steps/restore-defaults`: → 200 list; store. (All route definitions and status mapping: `routes/quick-steps.ts:1-16`; route redundantly applies `requireAuth`.)

## Email intake and triage
- `/api/email-intake/status` GET → 200 intake status; `/api/email-intake/trigger` POST → 200 trigger result/503; support mailbox poller/intake (`routes/email-intake.ts:35-70`).
- Shared mailbox: GET `/api/mailbox/folders` (`mode=support|personal`) → `{mailboxEmail,folders}`; GET `/api/mailbox/messages` (`mode,folder,days,cursor`) → `{mailboxEmail,items,nextCursor?}`; GET `/api/mailbox/messages/:messageId/body` → `{bodyHtml,bodyPreview}`; POST `/api/mailbox/messages/:messageId/analyze` → case suggestion; POST `.../create` → `{ok,caseId,title,category,owner,assignedTo,matchedAccount,matchedContact,matchedAsset,...}`; GET `.../:messageId/routing` → recipient routing; POST `/api/mailbox/send` (`subject,body,toEmail`) → `{ok:true}`; POST `.../:messageId/delete` → `{ok:true}`; POST `.../:messageId/move` (`destinationFolder`) → moved message. Validation 400, personal auth 401, already-associated 409, missing/create business failure 422, Graph/provider 503. Microsoft Graph + triage stores + AI/case intake; detailed implementations/citations `routes/email-triage.ts:344-460`, `:463-593`, `:595-630`.
- Shared triage: GET `/api/email-triage` → pending triage list; GET `/api/personal-email-triage` → agent-owned pending list; GET `/api/personal-email-triage/changes` → change cursor/events; GET `/api/personal-email-triage/:id/body` → body; GET `.../:id/attachments` → metadata; GET `.../:id/attachments/:attachmentId/view` → binary; GET `.../:id/routing` → routing; POST `.../:id/send` → sent result; POST `.../:id/analyze` → AI suggestion; POST `.../:id/create` → created case projection; POST `.../:id/reject` → acknowledgement. Shared equivalents: POST `/api/email-triage/:id/analyze`, `/create`, `/send`, `/reject`; GET `/api/email-triage/:id/body`, `/routing`, `/attachments`, `/attachments/:attachmentId/view`. Inputs are IDs plus reviewed case/send/reject bodies; outputs are list/body/binary/suggestion/case/ack; common statuses 400/401/403/404/409/422/503. Microsoft Graph, `email-triage-store`, `personal-email-triage-store`, case intake, CRM matching, AI. Route registrations: `routes/email-triage.ts:1025-1207`, `:1302-1548`.

## Backend implementation functions (exported/useful)
- Case: `getCases`, `getCase`, `createCaseWithRecords`, `updateCase`, `addCaseLog`, `findSimilarCases`, `summariseEmail` (case store/AI; route call sites `routes/cases.ts:57-63`, `:310-358`, `:378-415`).
- CRM provider interface: `listAccounts`, `listContacts`, `createContact`, `listAssets`, `createAsset`, `listServiceLocations`, `forceRefresh`; source `getSourceInfo`, readiness `waitForCrmReady` (`routes/crm.ts:14-16`, `:56-166`).
- KB provider: `listArticles`, `searchArticles`, `getArticle`, `getDocumentFile`, `saveArticle` (`routes/kb.ts:21-103`).
- Teams provider: `listMessages`, `listThreads`, `createThread`, `listMembers`, `sendMessage`; delegated identity/token handling (`routes/teams.ts:97-260`).
- Mailbox/Graph: `browseInbox`, `sendGraphMail`, `getGraphRouting`, Graph body/attachment operations; triage `analyzeInboundEmail`, `processInboundEmail`, mailbox resolution and cursor handling (`routes/email.ts:291-335`; `routes/email-triage.ts:344-593`).
- Quick steps persistence: `listQuickSteps`, `createQuickStep`, `updateQuickStep`, `deleteQuickStep`, `restoreQuickStepDefaults` (`routes/quick-steps.ts:1-16`).
- D365 DB: `testD365CrmConnection`, `listD365CrmTables` (`routes/d365crm.ts:1-3`).