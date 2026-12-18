import { describe, expect, it } from "vitest";
import { QuickStepValidationError, normalizeShortcut, validateAction } from "./quick-steps-store.js";
describe("Quick Step validation", () => {
  it("normalizes cross-platform shortcut aliases", () => {
    expect(normalizeShortcut("shift + ctrl + k")).toBe("CmdOrCtrl+Shift+K");
    expect(normalizeShortcut(null)).toBeNull();
  });
  it.each(["N", "Ctrl", "Ctrl+Ctrl+N", "Ctrl+PrintScreen", 4])("rejects invalid shortcut %s", input => expect(() => normalizeShortcut(input)).toThrow(QuickStepValidationError));
  it("canonicalizes every system reservation spelling", () => {
    expect(normalizeShortcut("cmd + shift + delete")).toBe("CmdOrCtrl+Shift+Delete");
    expect(normalizeShortcut("ctrl+shift+backspace")).toBe("CmdOrCtrl+Shift+Backspace");
  });
  it.each(["Ctrl+W", "Meta+D", "CmdOrCtrl+F", "ctrl+t", "command+r", "meta+l", "Ctrl+P", "Cmd+S", "Ctrl+X", "Meta+F12"])(
    "normalizes every Ctrl/Meta shortcut %s to its cross-platform form",
    shortcut => expect(normalizeShortcut(shortcut)).toMatch(/^CmdOrCtrl\+/),
  );
  it("continues to allow Alt/Shift-only personal chord normalization", () => {
    expect(normalizeShortcut("alt+shift+d")).toBe("Alt+Shift+D");
    expect(normalizeShortcut("shift+f")).toBe("Shift+F");
  });
  it.each([
    { type: "navigate", target: "home" }, { type: "setStatus", status: "In Progress" },
    { type: "setStatus", status: "New/Unassigned" },
    { type: "assign", to: "self" }, { type: "addNote", content: "Follow up" }, { type: "openWorkspace", workspace: "kb" },
  ])("allows supported action payload %#", action => expect(validateAction(action)).toEqual(action));
  it.each([{ type: "navigate", target: "admin" }, { type: "setStatus", status: "New" }, { type: "setStatus", status: "Deleted" }, { type: "addNote", content: "" }, { type: "runShell" }])("rejects unapproved or noncanonical action %#", action => expect(() => validateAction(action)).toThrow(QuickStepValidationError));
});