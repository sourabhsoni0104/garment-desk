"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import type { ActionResult } from "@/lib/input";

type Props = {
  action: (form: FormData) => Promise<ActionResult>;
  children?: React.ReactNode;
  submit: string;
  pending?: string;
  className?: string;
  buttonClass?: string;
  /** Keep what was typed after saving (edit forms). Forms that add something are cleared. */
  keep?: boolean;
  /** Ask before doing something that cannot be undone. */
  confirm?: string;
  footer?: React.ReactNode;
};

/** A form that shows the outcome beside its button and never loses what was typed when something is wrong. */
export function ActionForm({ action, children, submit, pending = "Saving…", className = "grid gap-3 p-5 sm:grid-cols-2", buttonClass = "btn", keep, confirm, footer }: Props) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, run, busy] = useActionState(async (_: ActionResult, f: FormData) => action(f), null);
  useEffect(() => {
    if (state?.ok && !keep) ref.current?.reset();
  }, [state, keep]);
  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const f = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => run(f));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-full">
        <button className={buttonClass} disabled={busy}>{busy ? pending : submit}</button>
        {footer}
        <span role="status" className={`text-sm ${state?.error ? "text-danger" : "text-ok"}`}>{busy ? "" : (state?.error ?? state?.ok ?? "")}</span>
      </div>
    </form>
  );
}

export function PrintButton() {
  return <button type="button" className="btn-ghost print:hidden" onClick={() => window.print()}>Print or save as PDF</button>;
}
