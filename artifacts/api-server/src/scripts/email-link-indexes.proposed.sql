-- PROPOSAL ONLY. Not imported by startup or migrations.
-- Production execution requires separate approval; use CONCURRENTLY outside
-- a transaction, check existing equivalent indexes first, then ANALYZE.
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_link_mailbox_graph
 ON crm.techdesk_case_email_attachments (lower(mailbox_email), graph_message_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_link_mailbox_snapshot
 ON crm.techdesk_case_email_attachments (lower(mailbox_email), (message_snapshot->>'id'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_link_mailbox_source
 ON crm.techdesk_case_email_attachments (lower(mailbox_email), (message_snapshot->>'sourceGraphMessageId'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_link_mailbox_conversation
 ON crm.techdesk_case_email_attachments (lower(mailbox_email), (message_snapshot->>'conversationId'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS email_link_smtp
 ON crm.techdesk_case_email_attachments ((message_snapshot->>'smtpMessageId'));
-- Existing UNIQUE(case_id, graph_message_id) supplies the case-id prefix.
