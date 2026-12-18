/** All identities are opaque and case-sensitive except the mailbox address. */
export type EmailLinkIdentities = { messageIds: string[]; conversationIds: string[] };

export function emailLinkIdentities(messages: Record<string, unknown>[]): EmailLinkIdentities {
  const strings = (key: string) => [...new Set(messages.map(m => m[key])
    .filter((value): value is string => typeof value === "string" && value.length > 0))];
  return { messageIds: strings("id"), conversationIds: strings("conversationId") };
}

// UNION deduplicates storage identities before fetching snapshots. Each arm can
// use a separate B-tree index; no mailbox-wide OR and no history/date/LIMIT cap.
export const EMAIL_LINK_CANDIDATES_SQL = `
  WITH candidates AS (
    SELECT id FROM crm.techdesk_case_email_attachments
      WHERE lower(mailbox_email) = lower($1) AND graph_message_id = ANY($4::text[])
    UNION
    SELECT id FROM crm.techdesk_case_email_attachments
      WHERE lower(mailbox_email) = lower($1) AND message_snapshot->>'id' = ANY($4::text[])
    UNION
    SELECT id FROM crm.techdesk_case_email_attachments
      WHERE lower(mailbox_email) = lower($1) AND message_snapshot->>'sourceGraphMessageId' = ANY($4::text[])
    UNION
    SELECT id FROM crm.techdesk_case_email_attachments
      WHERE lower(mailbox_email) = lower($1) AND message_snapshot->>'conversationId' = ANY($5::text[])
    UNION
    SELECT id FROM crm.techdesk_case_email_attachments
      WHERE message_snapshot->>'smtpMessageId' = ANY($2::text[])
    UNION
    SELECT id FROM crm.techdesk_case_email_attachments WHERE case_id = ANY($3::text[])
  )
  SELECT a.case_id, a.mailbox_email, a.graph_message_id,
         (a.message_snapshot - 'body' - 'attachments') AS snapshot
  FROM candidates c JOIN crm.techdesk_case_email_attachments a ON a.id = c.id`;
