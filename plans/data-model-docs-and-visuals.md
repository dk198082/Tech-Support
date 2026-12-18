# Data Model Documentation & Visual Diagrams

## What & Why
Persist the conceptual and logical data model of the Tech Support Agent Cockpit prototype (already discussed in chat) as a markdown document in a `documents/` folder, and produce visual diagrams of both models so they can be shared with stakeholders. The models emphasize the boundary between CRM-owned reference data (Account, Contact, Customer Asset) and cockpit-owned entities (Case, Log Entry, Email/Teams Messages, Internal Dependency, Resolution, KB Article).

## Done looks like
- A `documents/data-model.md` file containing the conceptual and logical data model write-up (entities, attributes, relationships, CRM boundary notes)
- Two visual diagrams the user can view and share:
  - Conceptual model: entities and relationships at a glance, with the CRM vs cockpit boundary clearly delineated
  - Logical model: entity-relationship diagram with attributes, keys, and cardinalities
- Diagrams are presented on the canvas (and/or saved as image assets in `documents/`) for easy reference

## Out of scope
- Any changes to the prototype application code or its data structures
- A physical/database schema (no real database exists; the prototype is mock-data driven)
- CRM integration work

## Steps
1. **Write the data model document** -- Save the conceptual + logical model write-up (as shared in chat) to `documents/data-model.md`
2. **Create the conceptual model diagram** -- Visual showing CRM entities (Account, Contact, Customer Asset) vs cockpit entities (Case, Log Entry, Email, Teams Message, Internal Dependency, Resolution, KB Article) and their relationships
3. **Create the logical model diagram** -- ER-style diagram with attributes, keys, and cardinalities per entity
4. **Present the diagrams** -- Place both diagrams where the user can view them (canvas board) and save exportable copies alongside the document

## Relevant files
- `artifacts/support-cockpit/src/lib/types.ts`
- `artifacts/support-cockpit/src/lib/mock-data.ts`
