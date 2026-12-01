import { describe, expect, it } from "vitest";
import { describeTransferReason, isTransferReason, reasonsFor, transferReasonLabel } from "@/lib/transferReasons";

describe("transfer reasons", () => {
  it("offers online allocation only when sending to WEB", () => {
    expect(reasonsFor("godown", "online")).toContain("online_allocation");
    expect(reasonsFor("godown", "store")).not.toContain("online_allocation");
    expect(reasonsFor("store", "store")).not.toContain("online_allocation");
  });

  it("offers return to godown only when stock comes back to a godown", () => {
    expect(reasonsFor("store", "godown")).toEqual(["redistribution", "return_to_godown", "other"]);
    expect(reasonsFor("online", "godown")).toEqual(["return_to_godown", "other"]);
    expect(reasonsFor("godown", "godown")).not.toContain("return_to_godown");
  });

  it("covers routine godown moves and always keeps Other last", () => {
    expect(reasonsFor("godown", "store")).toEqual(["replenishment", "new_collection", "redistribution", "seasonal_sale", "other"]);
    expect(reasonsFor("godown", "godown")).toEqual(["replenishment", "new_collection", "redistribution", "other"]);
    expect(reasonsFor("store", "online")).toEqual(["seasonal_sale", "online_allocation", "other"]);
    expect(reasonsFor(undefined, "store")).toEqual([]);
  });

  it("labels reasons, including the detail for Other", () => {
    expect(transferReasonLabel("seasonal_sale")).toBe("Seasonal / promotional sale");
    expect(describeTransferReason("replenishment", "ignored")).toBe("Stock replenishment");
    expect(describeTransferReason("other", "  Trial for a customer ")).toBe("Other — Trial for a customer");
    expect(describeTransferReason("other")).toBe("Other");
    expect(isTransferReason("return_to_godown")).toBe(true);
    expect(isTransferReason("restock")).toBe(false);
  });
});
