"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { Answer } from "@/lib/insights";
import { ask } from "../factory-actions";

const TRY = ["Which orders are late?", "Aaj ki sales?", "Pending payments", "Production status", "Low stock", "Who is absent today?"];

export function AskBox({ compact = false }: { compact?: boolean }) {
  const [state, run, busy] = useActionState(ask, null);
  const [q, setQ] = useState("");
  return (
    <section className="panel">
      <form action={run} className="flex gap-2 p-3 sm:p-4">
        <input name="q" value={q} onChange={(e) => setQ(e.target.value)} className="input" maxLength={300} aria-label="Ask about your factory" placeholder="Ask in English or Hindi: which orders are late?" required />
        <button className="btn shrink-0" disabled={busy}>{busy ? "Checking…" : "Ask"}</button>
      </form>
      {(!compact || !state) && (
        <div className="flex flex-wrap gap-2 px-3 pb-3 sm:px-4 sm:pb-4">
          {TRY.map((t) => <button key={t} type="button" className="btn-sm !rounded-full" onClick={() => setQ(t)}>{t}</button>)}
        </div>
      )}
      <div aria-live="polite">
        {state && !busy && (
          <div className="border-t border-line p-5">
            <h2 className="text-base font-semibold">{state.title}</h2>
            <p className="mt-1 text-sm">{state.summary}</p>
            {state.rows.length > 0 && (
              <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
                {state.rows.map((r) => (
                  <li key={r.label} className="flex justify-between gap-4 py-2">
                    {r.href ? <Link href={r.href} className="min-w-0 hover:underline">{r.label}</Link> : <span className="min-w-0">{r.label}</span>}
                    <span className="num shrink-0 text-right text-muted">{r.value}</span>
                  </li>
                ))}
              </ul>
            )}
            {state.href && <Link href={state.href} className="mt-3 inline-block text-sm font-medium text-link hover:underline">See everything</Link>}
          </div>
        )}
      </div>
    </section>
  );
}
