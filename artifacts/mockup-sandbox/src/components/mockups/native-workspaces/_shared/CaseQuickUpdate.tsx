import { useState } from "react";
import { useForm, FormProvider } from "react-hook-form";
import { CheckCircle2, Clock3 } from "lucide-react";

type UpdateFields = { nextAction: string; responsible: string; dueDate: string; note: string };

export function CaseQuickUpdate({ prefix }: { prefix: string }) {
  const methods = useForm<UpdateFields>({ defaultValues: { nextAction: "Customer", responsible: "Alex Morgan", dueDate: "2026-06-18", note: "" } });
  const [saved, setSaved] = useState("");
  const nextAction = methods.watch("nextAction");
  const changeParty = (value: string) => {
    methods.setValue("nextAction", value, { shouldDirty: true });
    methods.setValue("responsible", value === "Customer" ? "Alex Morgan" : "Brian Bushey", { shouldDirty: true });
    setSaved("");
  };
  return <section aria-label="Quick case update">
    <div className="td-row td-between"><h3>Quick update</h3><span className="td-hostlabel"><Clock3 /> 10–15 sec goal</span></div>
    <p className="td-hint" style={{ marginTop: 5 }}>Keep the next step clear. Stage stays In Progress.</p>
    <FormProvider {...methods}><form className="td-form" onChange={() => setSaved("")} onSubmit={methods.handleSubmit(values => setSaved(`${values.nextAction} next · ${values.responsible} · due ${new Date(values.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`))}>
      <div className="td-form-grid">
        <label className="td-field" htmlFor={`${prefix}-next`}>Next action with
          <select id={`${prefix}-next`} data-testid={`${prefix}-select-next-action`} {...methods.register("nextAction")} onChange={e => changeParty(e.target.value)}><option>Customer</option><option>Agent</option></select>
        </label>
        <label className="td-field" htmlFor={`${prefix}-person`}>Responsible person
          <select id={`${prefix}-person`} data-testid={`${prefix}-select-responsible`} {...methods.register("responsible")} key={nextAction}>{nextAction === "Customer" ? <option>Alex Morgan</option> : <><option>Brian Bushey</option><option>Shannon Camp</option></>}</select>
        </label>
      </div>
      <label className="td-field" htmlFor={`${prefix}-due`}>Due date
        <input id={`${prefix}-due`} data-testid={`${prefix}-input-due-date`} type="date" {...methods.register("dueDate", { required: "Choose a due date." })} />
        <span className="td-hint">48-hour follow-up suggested · sample today: Jun 16</span>
      </label>
      {methods.formState.errors.dueDate && <p className="td-error" role="alert">{methods.formState.errors.dueDate.message}</p>}
      <label className="td-field" htmlFor={`${prefix}-note`}>Note <span className="td-hint" style={{ display: "contents" }}>(optional)</span>
        <textarea id={`${prefix}-note`} data-testid={`${prefix}-input-note`} placeholder="What changed or what happens next?" {...methods.register("note")} />
      </label>
      <button type="submit" className="td-primary" style={{ width: "100%" }} data-testid={`${prefix}-save-update`}>Save update</button>
      {saved && <div className="td-success" role="status" data-testid={`${prefix}-status-saved`}><CheckCircle2 /><span><strong>Saved in this prototype only.</strong><br />{saved}<br />No case system was updated.</span></div>}
    </form></FormProvider>
  </section>;
}
