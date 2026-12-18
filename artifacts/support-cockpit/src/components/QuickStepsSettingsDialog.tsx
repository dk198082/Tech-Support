import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Trash2, GripVertical, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  useListQuickSteps,
  useCreateQuickStep,
  useUpdateQuickStep,
  useDeleteQuickStep,
  useRestoreQuickStepDefaults,
  QuickStep,
  QuickStepInput,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { getListQuickStepsQueryKey } from "@workspace/api-client-react";
import type { StartQuickStepRecording } from "../hooks/useQuickStepActionRecorder";
import { caseStageLabel } from "../lib/caseStageLabel";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";

type QuickStepDraft = Pick<QuickStep, "name" | "shortcut" | "action">;

function shortcutConflict(shortcut: string | null, allShortcuts: string[]): string | null {
  if (shortcut?.includes("CmdOrCtrl")) {
    return `Shortcut ${shortcut} uses Ctrl/Cmd which is reserved for browser or core app shortcuts. Please use Alt or Shift.`;
  }
  if (shortcut && allShortcuts.includes(shortcut)) {
    return `Shortcut ${shortcut} is already in use by another action.`;
  }
  return null;
}

export function QuickStepsSettingsDialog(props: Parameters<typeof LegacyQuickStepsSettingsDialog>[0]) {
  return LEGACY_COMMUNICATION_UI ? <LegacyQuickStepsSettingsDialog {...props} /> : null;
}

function LegacyQuickStepsSettingsDialog({
  open,
  onOpenChange,
  onRecordAction,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecordAction?: StartQuickStepRecording;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [suspended, setSuspended] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState<(QuickStepDraft & { id: string }) | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [actionRecorded, setActionRecorded] = useState(false);
  const quickStepsQuery = useListQuickSteps();
  const createQuickStep = useCreateQuickStep();
  const updateQuickStep = useUpdateQuickStep();
  const deleteQuickStep = useDeleteQuickStep();

  const handleCreateNew = () => {
    setRestoredDraft(null);
    setActionRecorded(false);
    setEditingId("new");
  };
  const restoreDefaults = useRestoreQuickStepDefaults();
  const queryClient = useQueryClient();

  const quickSteps = quickStepsQuery.data ?? [];

  const recordAppAction = (draft: QuickStepDraft) => {
    if (!onRecordAction || !editingId) return;
    const id = editingId;
    setRestoredDraft({ ...draft, id });
    setSuspended(true);
    onRecordAction(action => {
      setRestoredDraft({ ...draft, id, action: action ?? draft.action });
      setActionRecorded(action !== null);
      setEditorRevision(revision => revision + 1);
      setSuspended(false);
    });
  };

  const editorStep = (step: QuickStep): QuickStep => (
    restoredDraft?.id === step.id ? { ...step, ...restoredDraft } : step
  );

  const formatShortcut = (shortcut: string | null) => {
    if (!shortcut) return "None";
    return shortcut.replace(/([A-Z])/g, " $1").trim(); // Simple spacing
  };

  const handleRestoreDefaults = () => {
    if (confirm("Are you sure you want to restore default quick steps? This will overwrite your current configuration.")) {
      restoreDefaults.mutate(undefined, {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListQuickStepsQueryKey() });
          toast.success("Restored defaults");
        },
        onError: () => {
          toast.error("Failed to restore defaults");
        }
      });
    }
  };

  const isLoading = quickStepsQuery.isLoading;
  const isError = quickStepsQuery.isError;

  return (
    <Dialog open={open && !suspended} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>Quick Steps & Keyboard Shortcuts</DialogTitle>
          <DialogDescription>
            Configure custom actions and assign keyboard shortcuts to speed up your workflow.
          </DialogDescription>
        </DialogHeader>
        {actionRecorded && editingId && (
          <p role="status" className="text-sm text-primary">
            App action captured. Review it below, choose a key combination, and save your Quick Step.
          </p>
        )}

        <div className="flex-1 overflow-y-auto pr-2 py-4 space-y-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">Loading quick steps...</div>
          ) : isError ? (
            <div className="flex items-center justify-center py-8 text-sm text-destructive">Failed to load quick steps.</div>
          ) : (
            quickSteps.map((step) => {
              const isEditing = editingId === step.id;

              return (
                <div
                  key={step.id}
                  className={`border rounded-lg p-4 bg-card text-card-foreground shadow-sm transition-colors ${isEditing ? "border-primary" : "border-border hover:border-border/80"}`}
                >
                  {!isEditing ? (
                    <div className="flex items-center gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium truncate">{step.name}</span>
                          {step.shortcut && (
                            <span className="inline-flex items-center rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground ring-1 ring-inset ring-muted-foreground/20">
                              {formatShortcut(step.shortcut)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Switch
                          checked={step.enabled}
                          onCheckedChange={(c) => {
                            updateQuickStep.mutate(
                              { id: step.id, data: { enabled: c } },
                              {
                                onSuccess: () => {
                                  queryClient.invalidateQueries({ queryKey: getListQuickStepsQueryKey() });
                                },
                                onError: (error: any) => {
                                  toast.error(`Failed to update status: ${error?.message || "Unknown error"}`);
                                }
                              }
                            );
                          }}
                        />
                        <Button variant="ghost" size="sm" onClick={() => {
                          setRestoredDraft(null);
                          setActionRecorded(false);
                          setEditingId(step.id);
                        }}>
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive hover:bg-destructive hover:text-destructive-foreground"
                          title="Delete Quick Step"
                          onClick={() => {
                            if (confirm("Are you sure you want to delete this Quick Step?")) {
                              deleteQuickStep.mutate(
                                { id: step.id },
                                {
                                  onSuccess: () => {
                                    queryClient.invalidateQueries({ queryKey: getListQuickStepsQueryKey() });
                                    toast.success("Quick step deleted");
                                  },
                                  onError: (error: any) => {
                                    toast.error(`Failed to delete quick step: ${error?.message || "Unknown error"}`);
                                  }
                                }
                              );
                            }
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <QuickStepEditor
                      key={`${step.id}-${editorRevision}`}
                      step={editorStep(step)}
                      onRecordAction={onRecordAction ? recordAppAction : undefined}
                      allShortcuts={quickSteps.filter(s => s.id !== step.id && s.shortcut).map(s => s.shortcut as string)}
                      onSave={(newShortcut) => {
                        updateQuickStep.mutate(
                          { id: step.id, data: newShortcut },
                          {
                            onSuccess: () => {
                              queryClient.invalidateQueries({ queryKey: getListQuickStepsQueryKey() });
                              setEditingId(null);
                              toast.success("Shortcut saved");
                            },
                            onError: (error: any) => {
                              toast.error(`Failed to save shortcut: ${error?.message || "Unknown error"}`);
                            }
                          }
                        );
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                  )}
                </div>
              );
            })
          )}
          {quickSteps.length === 0 && !isLoading && !isError && editingId !== "new" && (
            <div className="text-center py-8 text-muted-foreground text-sm border rounded-lg border-dashed">
              No quick steps configured. Create one to get started.
            </div>
          )}

          {editingId === "new" && (
            <div className="border border-primary rounded-lg p-4 bg-card text-card-foreground shadow-sm transition-colors">
              <QuickStepEditor
                key={`new-${editorRevision}`}
                step={editorStep({
                  id: "new",
                  name: "New Quick Step",
                  shortcut: null,
                  enabled: true,
                  position: quickSteps.length,
                  action: { type: "navigate", target: "home" },
                })}
                onRecordAction={onRecordAction ? recordAppAction : undefined}
                allShortcuts={quickSteps.filter(s => s.shortcut).map(s => s.shortcut as string)}
                onSave={(data) => {
                  createQuickStep.mutate(
                    { data: { ...data, enabled: true, position: quickSteps.length } },
                    {
                      onSuccess: () => {
                        queryClient.invalidateQueries({ queryKey: getListQuickStepsQueryKey() });
                        setEditingId(null);
                        toast.success("Quick step created");
                      },
                      onError: (error: any) => {
                        toast.error(`Failed to create quick step: ${error?.message || "Unknown error"}`);
                      }
                    }
                  );
                }}
                onCancel={() => setEditingId(null)}
              />
            </div>
          )}
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between border-t pt-4">
          <Button variant="ghost" size="sm" onClick={handleRestoreDefaults} disabled={restoreDefaults.isPending}>
            <RotateCcw className="w-4 h-4 mr-2" />
            Restore Defaults
          </Button>
          <Button onClick={handleCreateNew} disabled={editingId === "new"}>
            <Plus className="w-4 h-4 mr-2" />
            Add Quick Step
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuickStepEditor({
  step,
  allShortcuts,
  onSave,
  onCancel,
  onRecordAction,
}: {
  step: QuickStep;
  allShortcuts: string[];
  onSave: (data: { name: string, shortcut: string | null, action: any }) => void;
  onCancel: () => void;
  onRecordAction?: (draft: QuickStepDraft) => void;
}) {
  const [draftName, setDraftName] = useState(step.name);
  const [draftAction, setDraftAction] = useState<any>(step.action);
  const [draftShortcut, setDraftShortcut] = useState<string | null>(step.shortcut);
  const [recording, setRecording] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(() => shortcutConflict(step.shortcut, allShortcuts));

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    
    if (e.key === "Escape") {
      setRecording(false);
      return;
    }
    
    if (e.key === "Backspace" || e.key === "Delete") {
      setDraftShortcut(null);
      setRecording(false);
      setConflictError(null);
      return;
    }
    
    // Ignore standalone modifiers
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    
    const modifiers = [];
    if (e.ctrlKey || e.metaKey) modifiers.push("CmdOrCtrl");
    if (e.altKey) modifiers.push("Alt");
    if (e.shiftKey) modifiers.push("Shift");
    
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    const shortcut = [...modifiers, key].join("+");
    
    // Check for conflict
    setConflictError(shortcutConflict(shortcut, allShortcuts));

    setDraftShortcut(shortcut);
    setRecording(false);
  };

  const handleSave = () => {
    if (conflictError) {
      toast.error("Cannot save conflicting shortcut.");
      return;
    }
    if (!draftName.trim()) {
      toast.error("Name is required.");
      return;
    }
    onSave({
      name: draftName,
      shortcut: draftShortcut,
      action: draftAction,
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Name</Label>
          <Input 
            value={draftName} 
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="e.g., Go to Home"
          />
        </div>
        <div className="space-y-2">
          <Label>Keyboard shortcut</Label>
          <Button
            type="button"
            variant="outline"
            className={`w-full justify-start font-mono ${recording ? "border-primary ring-1 ring-primary" : ""}`}
            onClick={() => setRecording(true)}
            onKeyDown={handleKeyDown}
          >
            {recording ? "Press a key combination (Escape to cancel)" : draftShortcut || "Click to record key combination"}
          </Button>
          <p className="text-[10px] text-muted-foreground">Records keys, not app actions. Use Alt or Shift. Press Backspace while recording to clear.</p>
          {conflictError && <p className="text-xs text-destructive">{conflictError}</p>}
        </div>
      </div>

      <div className="space-y-2">
        {onRecordAction && (
          <div className="rounded-md border bg-muted/30 p-3 space-y-2">
            <Button type="button" variant="outline" onClick={() => onRecordAction({
              name: draftName,
              shortcut: draftShortcut,
              action: draftAction,
            })}>
              Record app action
            </Button>
            <p className="text-xs text-muted-foreground">
              Settings will hide while you choose one action in the app: navigation, Email/Teams/Knowledge Base,
              case status, assignment to Me or Unassigned, or a note template. Captured case changes are not applied.
            </p>
          </div>
        )}
        <Label>Action</Label>
        <Select 
          value={draftAction.type}
          onValueChange={(v: any) => {
            if (v === "navigate") setDraftAction({ type: "navigate", target: "home" });
            if (v === "setStatus") setDraftAction({ type: "setStatus", status: "In Progress" });
            if (v === "assign") setDraftAction({ type: "assign", to: "self" });
            if (v === "addNote") setDraftAction({ type: "addNote", content: "" });
            if (v === "openWorkspace") setDraftAction({ type: "openWorkspace", workspace: "email" });
          }}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="navigate">Navigate</SelectItem>
            <SelectItem value="setStatus">Set Case Status</SelectItem>
            <SelectItem value="assign">Assign Case</SelectItem>
            <SelectItem value="addNote">Add Note</SelectItem>
            <SelectItem value="openWorkspace">Open Workspace Tab</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {draftAction.type === "navigate" && (
        <div className="space-y-2">
          <Label>Target</Label>
          <Select 
            value={draftAction.target}
            onValueChange={(v: any) => setDraftAction({ ...draftAction, target: v })}
          >
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="home">Home Screen</SelectItem>
              <SelectItem value="triage">Tech Support Inbox</SelectItem>
              <SelectItem value="personal">Personal Inbox</SelectItem>
              <SelectItem value="dashboard">Dashboard</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {draftAction.type === "setStatus" && (
        <div className="space-y-2">
          <Label>Status</Label>
          <Select 
            value={draftAction.status}
            onValueChange={(v: any) => setDraftAction({ ...draftAction, status: v })}
          >
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="New/Unassigned">{caseStageLabel("New/Unassigned")}</SelectItem>
              <SelectItem value="In Progress">In Progress</SelectItem>
              <SelectItem value="Solution Identified">Solution Identified</SelectItem>
              <SelectItem value="Pending Resolution">Pending Resolution</SelectItem>
              <SelectItem value="Closed">Closed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {draftAction.type === "assign" && (
        <div className="space-y-2">
          <Label>Assign To</Label>
          <Select 
            value={draftAction.to}
            onValueChange={(v: any) => setDraftAction({ ...draftAction, to: v })}
          >
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="self">Me</SelectItem>
              <SelectItem value="unassigned">Unassigned (Queue)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {draftAction.type === "addNote" && (
        <div className="space-y-2">
          <Label>Note Content</Label>
          <Input 
            value={draftAction.content}
            onChange={(e) => setDraftAction({ ...draftAction, content: e.target.value })}
            placeholder="Type note template here..."
          />
        </div>
      )}

      {draftAction.type === "openWorkspace" && (
        <div className="space-y-2">
          <Label>Workspace Tab</Label>
          <Select 
            value={draftAction.workspace}
            onValueChange={(v: any) => setDraftAction({ ...draftAction, workspace: v })}
          >
            <SelectTrigger><SelectValue/></SelectTrigger>
            <SelectContent>
              <SelectItem value="email">Email</SelectItem>
              <SelectItem value="teams">Teams</SelectItem>
              <SelectItem value="kb">Knowledge Base</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button onClick={handleSave} disabled={!!conflictError}>Save Quick Step</Button>
      </div>
    </div>
  );
}