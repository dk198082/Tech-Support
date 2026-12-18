---
name: Asset customer precedence
description: Customer identification must respect the selected asset's owning account.
---

When an existing asset is selected for a case, its current TechDesk account takes priority over customer matches from email, contacts, or other information. A manual selection from another customer requires Yes confirmation before changing anything; No cancels the asset selection and preserves the case. Clear conflicting contact links only after approval.

**Why:** The user explicitly stated that the asset number choice should override other customer information, then required a Yes/No confirmation before changing a previously chosen customer.

**How to apply:** Default asset searches to the selected account and provide a Search all accounts option. With no account selected, search all accounts. Enforce asset ownership when saving an approved asset selection, using the effective TechDesk relationship including reassignment overrides. Do not reassign the asset itself to an inferred customer or cascade an asset move into historical cases.

Email-to-case intake should search for machine serial numbers before inferring the customer from sender/contact details. The user says common formats include `ST-AF-#####GB`, `ST-AFR-#####GB`, six digits, and six digits followed by a hyphen and a suffix.

**Why:** The user reiterated that identifying the machine is the highest-priority way to identify the customer, even when email/contact information suggests another account.

**How to apply:** Confirm serial candidates against existing assets across accounts, using current TechDesk ownership rather than native Dynamics ownership. One unique asset determines the initial customer. A mask alone is not proof of ownership: retain unmatched or ambiguous candidates for agent review instead of guessing or automatically creating an asset. Keep the existing confirmation rule for later manual cross-account selections.
