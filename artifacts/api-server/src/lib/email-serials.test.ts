import { describe, expect, it } from "vitest";
import { extractMachineSerials } from "./email-serials.js";
import { parseEmail } from "./email-parser.js";

describe("email machine serial masks", () => {
  it.each(["ST-AF-00527GB", "ST-AFR-03426GB", "332340", "232675-4"])("recognizes %s without a serial label", serial => {
    expect(extractMachineSerials(`Our machine ${serial} has stopped.`)).toContain(serial);
    expect(parseEmail("Help", `<p>Our machine ${serial} has stopped.</p>`, "Customer", "customer@example.com").serialNumber).toBe(serial);
    expect(parseEmail(`Help with ${serial}`, "<p>Please help.</p>", "Customer", "customer@example.com").serialNumber).toBe(serial);
  });
  it("normalizes case and typographic hyphens without losing leading zeros", () => {
    expect(extractMachineSerials("st – afr – 03426gb")).toEqual(["ST-AFR-03426GB"]);
  });
  it("prioritizes explicit labels and retains all candidates for CRM confirmation", () => {
    expect(extractMachineSerials("332340\nSerial: 232675-4\nST-AF-00527GB\nSerial: 232675-4")).toEqual(["232675-4", "ST-AF-00527GB", "332340"]);
  });
  it.each(["Serial: SN-12345", "S/N: ABC12345", "machine ABC12345"])("preserves existing formats: %s", text => {
    expect(extractMachineSerials(text)).toHaveLength(1);
  });
  it.each(["Case: 332340", "Invoice number: 332340", "Order #332340", "Phone: 332340", "+44 332340", "https://example.com/332340", "332340@example.com", "Date: 2026-10-15", "1232340", "A332340B", "ST-AFR-03426GB-extra", "232675-45678"])("does not treat non-asset text as a bare serial: %s", text => {
    expect(extractMachineSerials(text)).toEqual([]);
  });
  it("does not discard a machine number merely because the line mentions a case", () => {
    expect(extractMachineSerials("New case for machine 332340")).toEqual(["332340"]);
  });
});
