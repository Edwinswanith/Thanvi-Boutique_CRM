import { describe, expect, it } from "vitest";
import {
  daysOnRoad, isLate, piecesOnTheWay, receiptPieces, receivingStart, receivingSummary,
  type ReceivingHomeData, type ReceivingTransfer,
} from "@/lib/receivingHome";

const NOW = Date.parse("2026-12-01T06:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const place = (name: string) => ({ id: name, code: name, name, type: "godown" as const });
const transfer = (ref: string, patch: Partial<ReceivingTransfer> = {}): ReceivingTransfer => ({
  id: ref, ref, from: place("Godown 1"), to: place("Godown 2"), pieces: 10, received: 0, kind: "planned", since: ago(0.2), by: "", ...patch,
});
const home = (patch: Partial<ReceivingHomeData> = {}): ReceivingHomeData => ({
  generatedAt: new Date(NOW).toISOString(), location: place("Godown 1"), nextStop: place("Godown 2"), available: 55, receipts: [],
  unshelved: { total: 0, products: [] }, send: { total: 0, rows: [] }, onTheWay: { total: 0, pieces: 0, rows: [] }, incoming: { total: 0, rows: [] }, ...patch,
});
const receipt = (ref: string, pieces: number) => ({ ref, product: "Kanchi Silk", vendor: "Weavers", pieces, at: ago(0.1) });

describe("Godown 1 Home rules", () => {
  it("starts with stock at the door, then sending, then shelving, otherwise receiving", () => {
    expect(receivingStart(home({ incoming: { total: 1, rows: [] }, send: { total: 2, rows: [] } }))).toBe("incoming");
    expect(receivingStart(home({ send: { total: 2, rows: [] }, unshelved: { total: 5, products: [] } }))).toBe("send");
    expect(receivingStart(home({ unshelved: { total: 5, products: [] } }))).toBe("shelve");
    expect(receivingStart(home({ incoming: null, send: null, unshelved: null }))).toBe("receive");
  });

  it("counts pieces received today and pieces still on the road", () => {
    const data = home({
      receipts: [receipt("GRN-1", 8), receipt("GRN-2", 6)],
      onTheWay: { total: 4, pieces: 17, rows: [transfer("TR-1", { pieces: 10, received: 7 }), transfer("TR-2", { pieces: 12 })] },
    });
    expect(receiptPieces(data)).toBe(14);
    expect(piecesOnTheWay(data)).toBe(17);
  });

  it("writes one plain summary line", () => {
    expect(receivingSummary(home({ receipts: [receipt("GRN-1", 1)], unshelved: { total: 1, products: [] }, send: { total: 2, rows: [] } })))
      .toBe("1 piece received today in 1 receipt · 1 piece needs a bin · 2 transfers to send.");
    expect(receivingSummary(home())).toBe("Nothing received yet today. Receive the first vendor delivery when it arrives.");
  });

  it("flags transfers on the road for 2 days or more", () => {
    expect(isLate(ago(1.9), NOW)).toBe(false);
    expect(isLate(ago(2.1), NOW)).toBe(true);
    expect(daysOnRoad(ago(3.4), NOW)).toBe(3);
  });
});
