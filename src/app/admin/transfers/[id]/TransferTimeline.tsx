import { buildTimeline, formatStepTime, type StepState, type TimelineInput } from "@/lib/transferTimeline";

const STATE_TEXT: Record<StepState, string> = {
  complete: "Completed", current: "Current stage", pending: "Pending", stopped: "Stopped", skipped: "Not reached",
};

function Marker({ state }: { state: StepState }) {
  const base = "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full";
  switch (state) {
    case "complete":
      return (
        <span className={base + " bg-leaf text-paper"}>
          <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      );
    case "current":
      return (
        <span className={base + " border-2 border-gold-bright bg-gold-wash shadow-[0_0_0_4px_var(--gold-wash)]"}>
          <span className="size-2.5 rounded-full bg-gold motion-safe:animate-pulse" />
        </span>
      );
    case "stopped":
      return (
        <span className={base + " bg-madder text-paper"}>
          <svg viewBox="0 0 16 16" className="size-3" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </span>
      );
    case "skipped":
      return <span className={base + " border-2 border-dashed border-line-strong bg-card"} />;
    default:
      return <span className={base + " border-2 border-line-strong bg-card"} />;
  }
}

/** Colour of the line leading down to a step: filled up to the current stage, muted after it. */
const LINE: Record<StepState, string> = {
  complete: "bg-leaf", current: "bg-gradient-to-b from-leaf to-gold-bright", stopped: "bg-madder/60", pending: "bg-line", skipped: "bg-line",
};

const TITLE: Record<StepState, string> = {
  complete: "text-ink", current: "text-ink", stopped: "text-madder", pending: "text-ink-soft", skipped: "text-ink-soft",
};

function Clock() {
  return (
    <svg viewBox="0 0 16 16" className="size-3 shrink-0" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 5v3.2l2 1.3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function TransferTimeline({ transfer, reference }: { transfer: TimelineInput; reference: string }) {
  const { steps, completed, total } = buildTimeline(transfer);
  const stopped = transfer.status === "cancelled";
  const percent = Math.round((completed / total) * 100);
  const bar = stopped ? "bg-madder/70" : completed === total ? "bg-leaf" : "bg-gold-bright";
  const summary = stopped ? `Stopped after ${completed} of ${total}` : completed === total ? `All ${total} completed` : `${completed} of ${total} completed`;

  return (
    <aside className="panel h-fit p-5 xl:sticky xl:top-6" aria-labelledby="transfer-timeline-title">
      <h2 className="display text-lg" id="transfer-timeline-title">Transfer timeline</h2>
      <p className="mt-1 text-xs text-ink-soft"><span className="code font-semibold text-ink">{reference}</span> · {transfer.from.name} → {transfer.to.name}</p>
      <ol className="mt-4 border-t border-line pt-4" data-testid="transfer-timeline">
        {steps.map((step, i) => {
          const next = steps[i + 1];
          return (
            <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0" aria-current={step.state === "current" ? "step" : undefined} data-state={step.state}>
              {next && <span aria-hidden="true" className={"absolute left-[11px] top-6 bottom-0 w-0.5 " + LINE[next.state]} />}
              <Marker state={step.state} />
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className={"text-sm font-semibold " + TITLE[step.state]}>{step.title}</p>
                  <span className="sr-only">({STATE_TEXT[step.state]})</span>
                  {step.badge && (
                    <span className="rounded-full border border-gold/40 bg-gold-wash px-2 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wide text-gold">
                      {step.badge}
                    </span>
                  )}
                </div>
                {step.who && <p className="mt-0.5 break-words text-sm text-ink-2">{step.who}</p>}
                {step.at && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-soft">
                    <Clock /><time dateTime={step.at}>{formatStepTime(step.at)}</time>
                  </p>
                )}
                {step.detail && <p className={"mt-0.5 text-xs " + (step.state === "current" ? "font-medium text-gold" : "text-ink-soft")}>{step.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-2 flex items-baseline justify-between gap-2 text-xs">
          <span className="text-ink-soft">Transfer progress</span>
          <span className={"font-semibold " + (stopped ? "text-madder" : completed === total ? "text-leaf" : "text-gold")}>{summary}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Transfer progress"
          aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed} aria-valuetext={summary}>
          <div className={"h-full rounded-full " + bar} style={{ width: percent + "%" }} />
        </div>
      </div>
    </aside>
  );
}
