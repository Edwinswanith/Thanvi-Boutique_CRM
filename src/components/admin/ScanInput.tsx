"use client";

import { useId } from "react";
import { isScanTerminator } from "@/lib/barcodeScan";
import type { useBarcodeScanner } from "./useBarcodeScanner";
import { Notice } from "./ui";

interface Props {
  scanner: ReturnType<typeof useBarcodeScanner>;
  label?: string;
  placeholder?: string;
  inputLabel?: string;
  inputId?: string;
  autoFocus?: boolean;
  large?: boolean;
}

export function ScanInput({ scanner, label = "Verify barcode", placeholder = "Scan or type a code", inputLabel, inputId, autoFocus, large }: Props) {
  const helpId = useId();
  const { suggestion, filled, pending, feedback, failures, disabled } = scanner;
  const buttonLabel = suggestion ? "Confirm checked tag" : label;

  return (
    <div className="space-y-2">
      <p id={helpId} className="text-sm text-ink-soft">
        {disabled ? "Scanning is paused while this action finishes."
          : suggestion ? "Check the physical tag, then choose Confirm checked tag. Scanning the tag replaces the suggestion."
          : "Ready to scan. Focus the field and scan a tag, or type the code and press Enter."}
      </p>
      <div className={large ? "flex flex-wrap items-stretch gap-2" : "flex gap-2"}>
        <input ref={scanner.input} id={inputId} aria-label={inputLabel ?? label} aria-describedby={helpId}
          className={"field code flex-1 uppercase scroll-mt-20 " + (large ? "min-w-44" : "min-w-0")}
          placeholder={placeholder} autoFocus={autoFocus} disabled={disabled}
          autoComplete="off" spellCheck={false} autoCapitalize="characters" enterKeyHint="go"
          onChange={(event) => scanner.change(event.target.value)}
          onKeyDown={(event) => {
            if (!isScanTerminator(event.key) || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) scanner.submit();
          }} />
        <button type="button" className={"btn btn-primary" + (large ? " min-h-11 grow sm:grow-0" : "")}
          disabled={disabled || !filled} onClick={() => scanner.submit(true)}>{buttonLabel}</button>
      </div>
      {pending > 0 && <p role="status" className="text-sm text-ink-soft">
        {pending === 1 ? "Checking barcode…" : `${pending} barcodes to check…`} You can keep scanning.
      </p>}
      {feedback && <Notice kind={feedback.warning ? "warn" : "ok"}>
        {!feedback.warning && <span aria-hidden="true">✓ </span>}{feedback.message}
      </Notice>}
      {failures.length > 0 && (
        <div className="space-y-1">
          <div role="alert" className="rounded-md border border-madder/30 bg-madder-wash px-3 py-2 text-sm text-madder">
            <ul className="max-h-36 space-y-1 overflow-y-auto" aria-label="Scan errors">
              {failures.map(({ code, message }) => <li className="break-words" key={code}>{message.includes(code) ? message : `${code} · ${message}`}</li>)}
            </ul>
          </div>
          <button type="button" className="min-h-8 text-xs font-semibold text-ink-soft underline" onClick={() => { scanner.clearFailures(); scanner.focus(); }}>Clear scan errors</button>
        </div>
      )}
    </div>
  );
}
