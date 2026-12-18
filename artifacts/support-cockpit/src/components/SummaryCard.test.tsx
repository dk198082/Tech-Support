import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { SummaryCard } from "./SummaryCard";

afterEach(cleanup);

describe("SummaryCard disclosure", () => {
  it("leaves desktop cards expanded with the original element and heading", () => {
    render(<SummaryCard as="div" data-testid="card" heading={<h3>Resolution</h3>}><p>Saved draft</p></SummaryCard>);
    expect(screen.getByTestId("card").tagName).toBe("DIV");
    expect(screen.getByText("Saved draft")).toBeVisible();
    expect(screen.getByTestId("card").querySelector("summary")).toBeNull();
  });

  it("starts closed, expands from its heading, and preserves unsaved input when folded", async () => {
    const user = userEvent.setup();
    render(<SummaryCard collapsible data-testid="card" heading={<h3>Resolution</h3>}>
      <textarea aria-label="Draft" defaultValue="Initial" />
    </SummaryCard>);
    const card = screen.getByTestId("card") as HTMLDetailsElement;
    const toggle = card.querySelector("summary")!;
    expect(card.open).toBe(false);
    const input = screen.getByLabelText("Draft");
    await user.click(toggle);
    expect(card.open).toBe(true);
    await user.clear(input);
    await user.type(input, "Unsaved resolution");
    await user.click(toggle);
    expect(card.open).toBe(false);
    await user.click(toggle);
    expect(screen.getByLabelText("Draft")).toBe(input);
    expect(input).toHaveValue("Unsaved resolution");
  });
});
