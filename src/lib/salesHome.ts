/**
 * Salesperson Home: shapes and pure rules shared by the service and the client
 * (no Mongoose imports). Only the signed-in salesperson's own bills.
 */
export interface SalesBill {
  id: string;
  number: string;
  at: string;
  customer: string;
  pieces: number;
  /** Grand total in paise. */
  amount: number;
  mode: string;
  status: "open" | "paid" | "closed" | "cancelled";
}

export interface SalesHomeData {
  generatedAt: string;
  location: { id: string; name: string } | null;
  /** Today's bills (India time), newest first. Cancelled bills are left out. */
  today: SalesBill[];
  /** Bills of any day still waiting for an online payment, oldest first. */
  waiting: SalesBill[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Closed or paid bills are sales; open ones are still waiting for payment. */
export const isSold = (bill: SalesBill) => bill.status === "closed" || bill.status === "paid";

export function todayTotals(home: SalesHomeData) {
  const sold = home.today.filter(isSold);
  return {
    bills: home.today.length,
    sold: sold.length,
    pieces: sold.reduce((total, bill) => total + bill.pieces, 0),
    amount: sold.reduce((total, bill) => total + bill.amount, 0),
  };
}

export function hoursWaiting(bill: SalesBill, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(bill.at)) / 3_600_000));
}

export function salesSummary(home: SalesHomeData, formatAmount: (paise: number) => string): { lead: string; rest: string } {
  const totals = todayTotals(home);
  const waiting = home.waiting.length ? ` · ${plural(home.waiting.length, "bill")} waiting for payment` : "";
  if (!totals.bills) {
    const still = home.waiting.length ? ` ${plural(home.waiting.length, "earlier bill")} still waiting for payment.` : "";
    return { lead: "No bills yet today.", rest: "Press New bill when your first customer is ready." + still };
  }
  return { lead: `${plural(totals.bills, "bill")} today`, rest: `· ${formatAmount(totals.amount)} sold${waiting}.` };
}
