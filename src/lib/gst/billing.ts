import { toPaise } from "@/lib/money";
import type { Discount } from "./engine";

export const BILL_TOTAL_CHANGED = "The bill total changed. Review the updated amount before recording payment.";

/** Flat discounts are entered in rupees. The shared GST engine calculates in paise. */
export function toEngineDiscount(input: { type: Discount["type"]; value: number } | null): Discount | null {
  if (!input) return null;
  return input.type === "flat" ? { type: "flat", value: toPaise(input.value) } : { type: "percent", value: input.value };
}
