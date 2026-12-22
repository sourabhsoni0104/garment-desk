import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { AskBox } from "./ask-box";

export const metadata = { title: "Ask" };

export default async function Ask() {
  await requireUser();
  return (
    <div className="max-w-3xl">
      <PageHeader title="Ask" subtitle="Figures come straight from your records. The AI only works out which report you want. Owners and managers can ask the same things on WhatsApp." />
      <AskBox />
    </div>
  );
}
