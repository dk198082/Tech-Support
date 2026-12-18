import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MicrosoftDraftAttachments } from "./MicrosoftDraftAttachments";
import { RichComposer, type RichComposerHandle } from "./RichComposer";

describe("Outlook-added draft files", () => {
  it("renders owner-scoped previews but emits only original CIDs during edits and signature replacement", () => {
    const editor = createRef<RichComposerHandle>();
    const onChange = vi.fn();
    const image = { id: "file", name: "logo.png", sizeBytes: 8, contentType: "image/png", isInline: true, contentId: "image" };
    const props = { initialHtml: '<p>Hello<img src="cid:image"></p>', resetKey: "one", onChange,
      format: "html" as const, fontFamily: "Arial", fontSizePt: 12, testIdPrefix: "preview" };
    const view = render(<RichComposer ref={editor} {...props} />);
    const body = screen.getByTestId("preview-body");
    body.appendChild(document.createTextNode(" Unsaved edit"));
    fireEvent.input(body);
    // Metadata may arrive after the initial HTML, without replacing unsaved work.
    view.rerender(<RichComposer ref={editor} {...props} draftImages={{ draftId: "owned", mode: "support", files: [image] }} />);
    expect(body.querySelector("img")?.getAttribute("src")).toContain("/drafts/owned/images/file?mode=support");
    expect(body.textContent).toContain("Unsaved edit");
    fireEvent.input(body);
    expect(onChange.mock.calls.at(-1)?.[0]).toContain('src="cid:image"');
    expect(editor.current?.getHtml()).not.toContain("/api/");
    act(() => editor.current?.setHtml(`${editor.current.getHtml()}<p>Signature</p>`));
    expect(body.querySelector("img")?.getAttribute("src")).toContain("/images/file");
    expect(editor.current?.getHtml()).toContain('src="cid:image"');
    fireEvent.error(body.querySelector("img")!);
    expect(screen.getByRole("status")).toHaveTextContent("still preserved");
    expect(onChange.mock.calls.every(([html]) => !html.includes("/api/"))).toBe(true);
  });
  it("shows filenames, inline status and a reload action without fetching file bytes", () => {
    const reload = vi.fn();
    render(<MicrosoftDraftAttachments files={[
      { id: "f", name: "report.txt", sizeBytes: 2048, contentType: "text/plain", isInline: false },
      { id: "i", name: "image.png", sizeBytes: 1024, contentType: "image/png", isInline: true, contentId: "image" },
    ]} onReload={reload} />);
    expect(screen.getByText("report.txt (2 KB)")).toBeInTheDocument();
    expect(screen.getByText("image.png (1 KB) · Inline image")).toBeInTheDocument();
    expect(screen.getByText(/included when you send/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload saved version" }));
    expect(reload).toHaveBeenCalledOnce();
  });
  it("retains a resumed Outlook inline CID through editor initialization and editing", () => {
    const editor = createRef<RichComposerHandle>();
    render(<RichComposer ref={editor} initialHtml='<p>Outlook image<img src="cid:outlook-image" onerror="bad()" /></p>'
      resetKey="draft.1" onChange={vi.fn()} format="html" fontFamily="Arial" fontSizePt={12} testIdPrefix="draft-test" />);
    expect(editor.current?.getHtml()).toContain('src="cid:outlook-image"');
    expect(editor.current?.getHtml()).not.toContain("onerror");
    const body = screen.getByTestId("draft-test-body");
    body.appendChild(document.createTextNode(" Edited in TechDesk"));
    fireEvent.input(body);
    expect(editor.current?.getHtml()).toContain("cid:outlook-image");
    expect(editor.current?.getHtml()).toContain("Edited in TechDesk");
  });
});
