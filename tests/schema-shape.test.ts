import { describe, expect, it } from "vitest";
import * as loom from "@/lib/loom";
import { __strictSchemaForTests as strictSchema, InboundIntent, MillPODraft, RiskReview, SaleOrderDraft } from "@/lib/loom";

/** Groq strict mode: every object lists all properties as required, additionalProperties false, no anyOf/$schema/bounds. */
function check(node: unknown, path = "$"): string[] {
  const errs: string[] = [];
  if (!node || typeof node !== "object") return errs;
  const o = node as Record<string, unknown>;
  for (const bad of ["anyOf", "$schema", "minimum", "maximum"]) if (bad in o) errs.push(`${path} has ${bad}`);
  if (o.type === "object" || (Array.isArray(o.type) && o.type.includes("object"))) {
    if (o.additionalProperties !== false) errs.push(`${path} missing additionalProperties:false`);
    const props = Object.keys((o.properties as object) ?? {});
    const req = (o.required as string[]) ?? [];
    for (const p of props) if (!req.includes(p)) errs.push(`${path}.${p} not required`);
  }
  for (const [k, v] of Object.entries(o)) errs.push(...check(v, `${path}.${k}`));
  return errs;
}

describe("Groq strict JSON schemas", () => {
  for (const [name, s] of Object.entries({ SaleOrderDraft, MillPODraft, InboundIntent, RiskReview, BuyNote: loom.BuyNote, BillScan: loom.BillScan, WorkerIntent: loom.WorkerIntent, MillIntent: loom.MillIntent, QuestionKind: loom.QuestionKind })) {
    it(`${name} is strict-mode compatible`, () => {
      const js = strictSchema(s);
      expect(check(js)).toEqual([]);
      if (name === "InboundIntent") expect((js.properties as Record<string, { type: unknown; enum?: unknown[] }>).stage).toEqual({ type: ["string", "null"], enum: ["cutting", "stitching", "finishing", "packing", null] });
    });
  }
});
