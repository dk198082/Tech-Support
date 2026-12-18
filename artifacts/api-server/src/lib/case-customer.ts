import { getCrmProvider } from "./crm-store.js";
import type { CreateCaseWithRecordsInput } from "./crm-d365db-cases.js";

/** The selected asset's current TechDesk account wins over inferred customer data. */
export function applyAssetCustomer<T extends CreateCaseWithRecordsInput>(input: T): T {
  if (!input.assetId) return input;
  const provider = getCrmProvider();
  if (!provider) throw new Error("CRM is not ready; please retry the asset selection.");
  const asset = provider.listAssets().find(candidate => candidate.id === input.assetId);
  if (!asset || !provider.listAccounts().some(account => account.id === asset.accountId)) {
    throw new Error("The selected asset's customer could not be found. Please review the asset selection.");
  }
  if (input.newAsset) throw new Error("Choose an existing asset or create a new one, not both.");
  if (input.newContact && input.newContact.accountId !== asset.accountId) {
    throw new Error("The new contact must belong to the selected asset's customer. Please review the contact.");
  }
  const contact = input.contactId
    ? provider.listContacts().find(candidate => candidate.id === input.contactId && candidate.accountId === asset.accountId)
    : undefined;
  const discardContactDetails = input.accountId !== asset.accountId || Boolean(input.contactId && !contact);
  return {
    ...input,
    accountId: asset.accountId,
    contactId: contact?.id ?? null,
    ...(discardContactDetails ? { phone: contact?.phone, email: contact?.email } : {}),
  };
}
