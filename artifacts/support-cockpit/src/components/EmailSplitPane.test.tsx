import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EmailSplitPane } from "./EmailSplitPane";

describe("email thread / composer resizing", () => {
  it("resizes with keyboard controls, keeps both regions usable, and retains the draft", () => {
    render(<EmailSplitPane thread={<p>Conversation</p>} composer={<textarea aria-label="Draft" defaultValue="Unsent message" />} />);
    const divider = screen.getByRole("separator", { name: "Resize email thread and composer" });
    fireEvent.keyDown(divider, { key: "ArrowDown" });
    expect(divider).toHaveAttribute("aria-valuenow", "45");
    expect(screen.getByTestId("email-thread-region").style.flexGrow).toBe("45");
    expect(screen.getByTestId("email-composer-region").style.flexGrow).toBe("55");
    fireEvent.keyDown(divider, { key: "End" });
    expect(divider).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(divider, { key: "ArrowDown" });
    expect(divider).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(divider, { key: "Home" });
    expect(divider).toHaveAttribute("aria-valuenow", "20");
    fireEvent.keyDown(divider, { key: "Enter" });
    expect(divider).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("Unsent message");
  });

  it("moves with mouse/touch pointer dragging, clamps the split, and stops when released or cancelled", () => {
    const previousPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) window.PointerEvent = MouseEvent as typeof PointerEvent;
    try {
      const view = render(<EmailSplitPane thread="Conversation" composer="Composer" />);
      const root = screen.getByTestId("right-email-workspace");
      const divider = screen.getByRole("separator");
      vi.spyOn(root, "getBoundingClientRect").mockReturnValue({ height: 1012 } as DOMRect);
      vi.spyOn(divider, "getBoundingClientRect").mockReturnValue({ height: 12 } as DOMRect);
      fireEvent.pointerDown(divider, { button: 0, pointerId: 1, clientY: 400 });
      fireEvent.pointerMove(divider, { pointerId: 1, clientY: 600 });
      expect(divider).toHaveAttribute("aria-valuenow", "60");
      fireEvent.pointerMove(divider, { pointerId: 1, clientY: 2000 });
      expect(divider).toHaveAttribute("aria-valuenow", "80");
      fireEvent.pointerCancel(divider, { pointerId: 1 });
      fireEvent.pointerMove(divider, { pointerId: 1, clientY: 0 });
      expect(divider).toHaveAttribute("aria-valuenow", "80");
      fireEvent.doubleClick(divider);
      expect(divider).toHaveAttribute("aria-valuenow", "40");
      fireEvent.pointerDown(divider, { button: 0, pointerId: 2, clientY: 400 });
      fireEvent.pointerMove(divider, { pointerId: 2, clientY: 300 });
      expect(divider).toHaveAttribute("aria-valuenow", "30");
      fireEvent.pointerUp(divider, { pointerId: 2 });
      fireEvent.pointerMove(divider, { pointerId: 2, clientY: 700 });
      expect(divider).toHaveAttribute("aria-valuenow", "30");
      fireEvent.pointerDown(divider, { button: 0, pointerId: 3, clientY: 300 });
      view.rerender(<EmailSplitPane thread="Conversation" />);
      view.rerender(<EmailSplitPane thread="Conversation" composer="Composer" />);
      fireEvent.pointerMove(screen.getByRole("separator"), { pointerId: 3, clientY: 900 });
      expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "30");
    } finally {
      window.PointerEvent = previousPointerEvent;
    }
  });

  it("gives the thread the full region when the composer is closed", () => {
    const view = render(<EmailSplitPane thread="Conversation" composer="Composer" />);
    view.rerender(<EmailSplitPane thread="Conversation" />);
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByTestId("email-composer-region")).toBeNull();
    expect(screen.getByTestId("email-thread-region").style.flexGrow).toBe("1");
  });
});
