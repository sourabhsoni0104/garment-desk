import { requireUser } from "@/lib/auth";
import { PageHeader, Panel } from "@/components/ui";
import { VoiceRecorder } from "./recorder";
import { aiEnabled } from "@/lib/loom";
import { buyFromNote } from "../factory-actions";

export const metadata = { title: "Voice and email buy" };

const SAY = [
  { part: "Which mill", example: "Arvind Mills ko bolo…" },
  { part: "How much, and what", example: "900 meter indigo denim, 10 ounce" },
  { part: "Several things at once", example: "200 metres cotton, 500 pieces zip number 5" },
  { part: "The rate", example: "rate 210 rupees" },
  { part: "When you need it", example: "25 November tak" },
  { part: "Which order it is for", example: "SO-101 ke liye" },
];

export default async function VoicePage() {
  await requireUser();
  return (
    <>
      <PageHeader title="Voice and email buy" subtitle="Say what to buy, or paste an email or list. Each material becomes its own draft PO, matched to your catalogue, for you to approve." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <VoiceRecorder action={buyFromNote} serverSpeech={aiEnabled() && !!process.env.GROQ_API_KEY} />
        <Panel title="What to say" className="h-fit">
          <ul className="divide-y divide-line">
            {SAY.map((s) => (
              <li key={s.part} className="px-5 py-3">
                <p className="text-sm font-medium">{s.part}</p>
                <p className="mt-0.5 text-sm text-muted">“{s.example}”</p>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-4 text-xs text-muted">English, Hindi or a mix all work. Leave out anything you don’t know; you can fill it in on the draft.</p>
        </Panel>
      </div>
    </>
  );
}
