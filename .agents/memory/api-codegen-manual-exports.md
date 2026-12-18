---
name: API codegen manual exports
description: Regenerating API clients deletes hand-maintained exports for routes missing from the OpenAPI spec.
---

The generated API client packages contain a few hand-maintained hooks/types for routes that are not (yet) described in the OpenAPI spec. Any regeneration rewrites those files and silently deletes them, breaking the cockpit build.

**Why:** The spec is the single source of truth for the generator; anything not in it is treated as nonexistent, so manual additions live only until the next codegen run.

**How to apply:** After any codegen run, diff the generated packages for unrelated deletions and restore them (git history has them). The durable fix is to describe the missing routes/fields in the spec itself — a follow-up task exists for that. Never assume a green codegen means nothing was lost.

Orval can emit the same `*Params` name for a runtime path-parameter validator and a query-parameter type when an operation has both kinds of parameters.

**Why:** These outputs share a barrel even though they describe different parameter locations; generation can succeed while the library build fails with ambiguous exports.

**How to apply:** Resolve those exports deliberately and run the workspace library build after generation. An Orval success message alone does not verify the public TypeScript contract.
