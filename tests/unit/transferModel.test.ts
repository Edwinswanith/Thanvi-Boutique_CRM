import mongoose from "mongoose";
import { expect, it } from "vitest";

it("uses the current transfer schema after adding direct planning to a running preview", async () => {
  const cached = mongoose.model("Transfer", new mongoose.Schema({ direct: Boolean, lines: Array }));
  try {
    const { Transfer } = await import("@/models/Transfer");
    expect(Transfer).not.toBe(cached);
    const transfer = new Transfer({ direct: true, planned: true, planVersion: 1, lines: [{ sku: "DEMO-15", qty: 2 }] });
    expect(transfer.toObject()).toMatchObject({ planned: true, planVersion: 1, lines: [{ sku: "DEMO-15", qty: 2 }] });
  } finally {
    mongoose.deleteModel("Transfer");
  }
});
