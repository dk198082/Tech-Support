import { describe, expect, it } from "vitest";
import { mapD365AssetRow } from "./crm-d365db";

describe("mapD365AssetRow", () => {
  it("maps the live Dynamics model and service-location lookup fields", () => {
    expect(mapD365AssetRow({
      customerassetid: "asset-1",
      accountid: "account-1",
      name: "Test Machine",
      cf_serialnumber: "SN-10001",
      cf_modelnumber: "MDL-X",
      servicelocationid: "location-1",
    })).toEqual({
      id: "asset-1",
      accountId: "account-1",
      name: "Test Machine",
      serialNumber: "SN-10001",
      modelNumber: "MDL-X",
      serviceLocationId: "location-1",
    });
  });
});