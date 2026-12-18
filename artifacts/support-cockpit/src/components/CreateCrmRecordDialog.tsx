import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListCrmAssetsQueryKey,
  getListCrmContactsQueryKey,
  useCreateTechDeskAsset,
  useCreateTechDeskContact,
} from "@workspace/api-client-react";
import type { CrmAsset, CrmContact } from "../lib/types";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Form } from "./ui/form";
import { crmRecordsChanged } from "../lib/crm-search";

export type CreatedCrmRecord =
  | { kind: "contact"; record: CrmContact }
  | { kind: "asset"; record: CrmAsset };

type Fields = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  assetName: string;
  serialNumber: string;
};

export function CreateCrmRecordDialog({
  kind,
  accountId,
  accountName,
  onClose,
  onCreated,
}: {
  kind: "contact" | "asset";
  accountId: string;
  accountName: string;
  onClose: () => void;
  onCreated: (created: CreatedCrmRecord) => void;
}) {
  const queryClient = useQueryClient();
  const createContact = useCreateTechDeskContact();
  const createAsset = useCreateTechDeskAsset();
  const [error, setError] = useState<string | null>(null);
  const submitInFlight = useRef(false);
  const form = useForm<Fields>({
    defaultValues: {
      firstName: "", lastName: "", phone: "", email: "", assetName: "", serialNumber: "",
    },
  });
  const pending = createContact.isPending || createAsset.isPending || form.formState.isSubmitting;
  const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30";

  async function submit(values: Fields) {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setError(null);
    try {
      if (kind === "contact") {
        const record = await createContact.mutateAsync({
          data: {
            accountId,
            name: `${values.firstName.trim()} ${values.lastName.trim()}`,
            ...(values.phone.trim() ? { phone: values.phone.trim() } : {}),
            ...(values.email.trim() ? { email: values.email.trim() } : {}),
          },
        });
        queryClient.setQueryData<CrmContact[]>(getListCrmContactsQueryKey(), previous =>
          previous ? [...previous, record] : undefined,
        );
        onCreated({ kind, record });
      } else {
        const record = await createAsset.mutateAsync({
          data: {
            accountId,
            name: values.assetName.trim(),
            serialNumber: values.serialNumber.trim(),
          },
        });
        queryClient.setQueryData<CrmAsset[]>(getListCrmAssetsQueryKey(), previous =>
          previous ? [...previous, record] : undefined,
        );
        onCreated({ kind, record });
      }
      crmRecordsChanged();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not create ${kind}. Please try again.`);
    } finally {
      submitInFlight.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
      <DialogContent data-testid={`dialog-create-${kind}`} className="max-w-md">
        <DialogHeader>
          <DialogTitle>New {kind === "contact" ? "Contact" : "Asset"}</DialogTitle>
          <DialogDescription>
            Create a TechDesk record for {accountName}. This will not change the Dynamics CRM source.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
            {kind === "contact" ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-sm font-medium">
                    <span>First name *</span>
                    <input {...form.register("firstName", { required: "First name is required", validate: value => !!value.trim() || "First name is required", maxLength: 99 })} autoFocus className={fieldClass} data-testid="input-create-contact-first-name" />
                    {form.formState.errors.firstName && <span role="alert" className="text-xs text-destructive">{form.formState.errors.firstName.message}</span>}
                  </label>
                  <label className="space-y-1 text-sm font-medium">
                    <span>Last name *</span>
                    <input {...form.register("lastName", { required: "Last name is required", validate: value => !!value.trim() || "Last name is required", maxLength: 99 })} className={fieldClass} data-testid="input-create-contact-last-name" />
                    {form.formState.errors.lastName && <span role="alert" className="text-xs text-destructive">{form.formState.errors.lastName.message}</span>}
                  </label>
                </div>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Phone number</span>
                  <input {...form.register("phone", { maxLength: 100 })} type="tel" className={fieldClass} data-testid="input-create-contact-phone" />
                </label>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Email</span>
                  <input {...form.register("email", { maxLength: 320 })} type="email" className={fieldClass} data-testid="input-create-contact-email" />
                </label>
              </>
            ) : (
              <>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Asset name *</span>
                  <input {...form.register("assetName", { required: "Asset name is required", validate: value => !!value.trim() || "Asset name is required", maxLength: 200 })} autoFocus className={fieldClass} data-testid="input-create-asset-name" />
                  {form.formState.errors.assetName && <span role="alert" className="text-xs text-destructive">{form.formState.errors.assetName.message}</span>}
                </label>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Serial number *</span>
                  <input {...form.register("serialNumber", { required: "Serial number is required", validate: value => !!value.trim() || "Serial number is required", maxLength: 200 })} className={fieldClass} data-testid="input-create-asset-serial-number" />
                  {form.formState.errors.serialNumber && <span role="alert" className="text-xs text-destructive">{form.formState.errors.serialNumber.message}</span>}
                </label>
              </>
            )}
            {error && <p role="alert" className="text-sm text-destructive" data-testid="error-create-crm-record">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={pending} onClick={onClose} className="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50" data-testid="button-cancel-create-crm">Cancel</button>
              <button type="submit" disabled={pending} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50" data-testid="button-save-create-crm">
                {pending ? "Creating…" : `Create ${kind === "contact" ? "Contact" : "Asset"}`}
              </button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}