"use client";

import { useEffect, useRef, useState } from "react";
import { isBarcodeText, normalizeBarcode } from "@/lib/barcodeScan";

interface Entry { value: string; suggested: boolean }
interface Scan { code: string; suggested: boolean; signal: AbortSignal }
interface Feedback { message: string; warning?: boolean }
interface FailedScan { code: string; message: string }
interface Options {
  disabled?: boolean;
  duplicateMessage?: (code: string) => string | undefined;
  onScan: (scan: Scan) => Promise<Feedback>;
}

const scanTimeout = 20_000;

export function useBarcodeScanner({ disabled, duplicateMessage, onScan }: Options) {
  const input = useRef<HTMLInputElement>(null);
  const suggestionRef = useRef<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [filled, setFilled] = useState(false);
  const [pending, setPending] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [failures, setFailures] = useState<FailedScan[]>([]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pendingChecks = useRef(0);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  function change(value: string) {
    if (suggestionRef.current !== null) {
      suggestionRef.current = null;
      setSuggestion(null);
    }
    setFilled(Boolean(value.trim()));
  }

  function clearEntry() {
    if (input.current) input.current.value = "";
    change("");
  }

  function focus() {
    input.current?.focus({ preventScroll: true });
  }

  function suggest(code: string) {
    const field = input.current;
    if (disabled || !field) return;
    field.value = code;
    suggestionRef.current = code;
    setSuggestion(code);
    setFilled(true);
    setFeedback(null);
    // The next physical scan can overwrite the entire suggested code.
    field.focus();
    field.select();
  }

  async function verify(candidate: Entry, lifetimeSignal: AbortSignal) {
    if (lifetimeSignal.aborted) return;
    const code = normalizeBarcode(candidate.value);
    const label = (code || candidate.value.trim()).slice(0, 60);
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, scanTimeout);
    lifetimeSignal.addEventListener("abort", abort, { once: true });
    try {
      if (!isBarcodeText(code)) throw new Error("Invalid barcode. Check the piece tag and try again.");
      const duplicate = duplicateMessage?.(code);
      if (duplicate) throw new Error(duplicate);
      const result = await onScan({ code, suggested: candidate.suggested, signal: controller.signal });
      if (lifetimeSignal.aborted) return;
      setFeedback(result);
      setFailures((previous) => previous.filter((failure) => failure.code !== label));
    } catch (error) {
      if (lifetimeSignal.aborted) return;
      const message = controller.signal.aborted ? "The check timed out. Scan this tag again."
        : error instanceof Error ? error.message : "Could not check this barcode.";
      setFeedback(null);
      setFailures((previous) => [...previous.filter((failure) => failure.code !== label), { code: label, message }]);
    } finally {
      clearTimeout(timer);
      lifetimeSignal.removeEventListener("abort", abort);
    }
  }

  function submit(confirmSuggestion = false) {
    const value = input.current?.value ?? "";
    const suggested = value === suggestionRef.current;
    const signal = lifetime.current?.signal;
    if (disabled || !signal || signal.aborted || !value.trim() || (suggested && !confirmSuggestion)) return;
    // Free the field immediately so a new tag can arrive while the queue is checking this one.
    clearEntry();
    focus();
    setPending(++pendingChecks.current);
    queue.current = queue.current.then(() => verify({ value, suggested }, signal)).finally(() => {
      pendingChecks.current--;
      if (!signal.aborted) setPending(pendingChecks.current);
    });
  }

  return {
    input, suggestion, filled, pending, feedback, failures, disabled,
    change, suggest, submit, focus,
    hasPending: () => pendingChecks.current > 0,
    clearFailures: () => setFailures([]),
    reset: () => { clearEntry(); setFeedback(null); setFailures([]); },
  };
}
