"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  closeDisabled?: boolean;
}

export function Modal({ title, description, onClose, children, wide, closeDisabled }: ModalProps) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  function close() {
    if (!closeDisabled) onClose();
  }

  return (
    <dialog ref={ref} aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-description` : undefined}
      className="fixed inset-0 m-0 h-full w-full max-h-none max-w-none items-start justify-center overflow-y-auto bg-ink/40 p-4 text-ink backdrop:bg-transparent backdrop:backdrop-blur-[2px] open:flex sm:pt-[8vh]"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className={`panel rise relative w-full ${wide ? "max-w-3xl" : "max-w-xl"} overflow-hidden`}>
        <div className="zari h-1.5" aria-hidden />
        <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
          <div>
            <h2 id={`${id}-title`} className="display text-2xl">{title}</h2>
            {description && <p id={`${id}-description`} className="mt-1 text-sm text-ink-soft">{description}</p>}
          </div>
          <button type="button" onClick={close} disabled={closeDisabled} aria-label="Close"
            className="btn btn-ghost h-9 w-9 shrink-0 border-transparent p-0 text-xl leading-none text-ink-soft">×</button>
        </div>
        <div className="px-4 pt-4 pb-5 sm:px-6 sm:pb-6">{children}</div>
      </div>
    </dialog>
  );
}
