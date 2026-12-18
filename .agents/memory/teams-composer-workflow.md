---
name: Teams composer workflow
description: Interaction rule for sending messages while adding colleagues to Teams case chats.
---

Use one message composer for each active Teams chat. Colleague selection is optional: without selected colleagues, a message is a normal reply; with selected colleagues, they are added to the chat before the same message is posted.

**Why:** Two separate text fields were confusing because both posted to the same shared conversation. Agents need one clear place to compose, while still seeing that adding colleagues affects membership and case status.

**How to apply:** Keep the recipient picker separate from the composer, state that selected colleagues will see the message with the rest of the chat, and scope the composer to the selected conversation when multiple case threads are introduced. Adding colleagues continues to record the internal handoff status.
