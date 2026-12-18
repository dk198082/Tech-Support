---
name: Case attachment authorization
description: Durable authorization boundary for opening attachments from case email views.
---

Authorize an attachment-view request by proving that the message belongs to the case and resolving its mailbox server-side. The case-message list and attachment viewer must use the same mailbox owner and token boundary; never list personal mail with app-only `/users/{email}` access and then try to open it with delegated `/me`. The delegated mailbox address is authoritative for personal Graph operations because it may be a valid alias different from the Entra profile email. Do not require a fresh Graph message-list response to repeat the requested attachment metadata; Graph may omit expanded attachment rows even when the attachment is still downloadable.

Graph's default Outlook message and attachment IDs can also change when a message moves between folders. Retain enough server-owned snapshot metadata to recover the current message and attachment IDs in the same mailbox when a direct lookup returns `ErrorItemNotFound`.

**Why:** The Inbox supplied valid attachment IDs, but later case-view requests returned 404 because listing and opening used different Graph identities, a second Graph lookup omitted the attachment expansion, or Outlook had changed IDs after a folder move. Graph itself safely scopes an attachment ID beneath the already-authorized message.

**How to apply:** For Case Email and aggregate Attachments views, validate case membership for the message, choose delegated `/me` or app-only shared-mailbox access on the server, then request the attachment under that message ID. On a 404, recover only within that mailbox using the stored subject/sender/time and attachment name/size/type. Keep unknown messages inaccessible.

The server-owned intake mailbox (`cases@tiniusolsen.com`) is always a shared mailbox for attachment routing, even when `GRAPH_MAILBOX_USER` points at a different shared mailbox. Auto-intake records must use app-only Graph access to their stored intake mailbox rather than delegated `/me`.

Admitted personal-email snapshots and archived file bytes are shared case evidence. Serve archived files only after proving case membership, but before requiring a personal mailbox connection. Unarchived personal files and richer legacy bodies can be recovered only through the source owner's verified delegated `/me`; never use app-only access to personal mail, even for a case-linked message.

**Why:** Sharing admitted evidence does not grant access to another agent's live mailbox. Older test fixtures and guidance assumed app-only personal recovery, while the current permission boundary deliberately requires the owner. Shared-mailbox recovery tokens must also remain restricted per record when a case mixes shared and personal sources.

**How to apply:** Keep canonical source and legacy snapshot IDs as aliases for the same case-owned archive. A disconnected owner can receive a connection-required response; a different mailbox owner must be denied live recovery. Already archived files and full saved bodies remain readable by authorized case agents without Graph.