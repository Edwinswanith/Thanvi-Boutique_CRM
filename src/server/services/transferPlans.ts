import type { ClientSession } from "mongoose";
import { z } from "zod";
import { MAX_TRANSFER_PIECES, updateTransferPlanSchema } from "@/lib/validation/inventory";
import { AuditLog } from "@/models/AuditLog";
import type { TransferLine } from "./transferProducts";

export interface DirectPlanState {
  planned: boolean;
  planVersion: number | null;
  planIssue: string | null;
}

interface DirectPlanRecord {
  id: string;
  planned?: boolean | null;
  planVersion?: number | null;
  lines: TransferLine[];
}

export const noDirectPlan: DirectPlanState = { planned: false, planVersion: null, planIssue: null };
export const incompletePlanMessage = "The saved transfer plan is incomplete. Edit the planned products before sending.";
const unverifiedPlanMessage = "The saved transfer plan could not be verified. Cancel and recreate this transfer using product selection.";

const auditPlanSchema = updateTransferPlanSchema.pick({ planVersion: true }).extend({ lines: z.unknown().optional() });
type AuditPlan = z.infer<typeof auditPlanSchema>;

function savedVersion(value: number | null | undefined) {
  return value && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function validSavedLines(lines: TransferLine[], planVersion: number) {
  return lines.length > 0 && updateTransferPlanSchema.safeParse({ planVersion, lines }).success
    && lines.every(({ productId, sku }) => productId && sku)
    && new Set(lines.map(({ productId }) => productId)).size === lines.length
    && lines.reduce((total, line) => total + line.qty, 0) <= MAX_TRANSFER_PIECES;
}

function matchesAudit(lines: TransferLine[], audit: AuditPlan) {
  const snapshot = updateTransferPlanSchema.safeParse(audit);
  return snapshot.success && lines.length === snapshot.data.lines.length && lines.every(({ productId, sku, qty }, index) => {
    const recorded = snapshot.data.lines[index];
    return recorded.productId === productId && recorded.sku === sku && recorded.qty === qty;
  });
}

function describePlan(record: DirectPlanRecord, audit?: AuditPlan): DirectPlanState {
  const planned = record.planned === true || record.planVersion != null || record.lines.length > 0 || Boolean(audit);
  if (!planned) return noDirectPlan;

  const version = savedVersion(record.planVersion);
  const planVersion = record.planned === false ? null : version ?? audit?.planVersion ?? null;
  if (!planVersion) return { planned, planVersion, planIssue: unverifiedPlanMessage };

  const valid = validSavedLines(record.lines, planVersion) && (version !== null || (audit && matchesAudit(record.lines, audit)));
  return { planned, planVersion, planIssue: valid ? null : incompletePlanMessage };
}

/** Recovers legacy metadata only when the audited snapshot agrees with the saved product lines. */
export async function readDirectPlans(records: DirectPlanRecord[], session?: ClientSession) {
  const legacyIds = records.filter((record) => record.planned !== false && !savedVersion(record.planVersion)).map(({ id }) => id);
  const evidence = new Map<string, AuditPlan>();
  if (legacyIds.length) {
    const entries = await AuditLog.find({
      entity: "transfer", entityId: { $in: legacyIds },
      action: { $in: ["transfer.create_direct", "transfer.update_plan"] }, "after.planVersion": { $gte: 1 },
    }).select("entityId after").sort({ createdAt: -1, _id: -1 }).session(session ?? null).lean();
    for (const entry of entries) {
      if (evidence.has(entry.entityId)) continue;
      const parsed = auditPlanSchema.safeParse(entry.after);
      if (parsed.success) evidence.set(entry.entityId, parsed.data);
    }
  }
  return new Map(records.map((record) => [record.id, describePlan(record, evidence.get(record.id))]));
}
