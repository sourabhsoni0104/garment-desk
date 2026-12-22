/** Modules an owner can switch off in Settings. Order and purchase basics are always on. */
export const FEATURES = {
  materials: { label: "Inventory and BOM", hint: "Stock, stores, styles, material planning" },
  goodsIn: { label: "Gate entry and supplier bills", hint: "GRN, inward checks, accounts payable" },
  invoicing: { label: "GST invoices and money", hint: "Invoices, payments, expenses, GST reports" },
  planning: { label: "Planning board and job cards", hint: "Work centres, capacity, downtime" },
  quality: { label: "Quality and traceability", hint: "AQL checks, holds, batch tracing" },
  people: { label: "Workers and payroll", hint: "Attendance, tasks, piece-rate wages" },
  jobwork: { label: "Job work", hint: "Challans out and back, ITC-04" },
  merchandising: { label: "Merchandising", hint: "Order calendar and samples" },
  agents: { label: "Agents", hint: "Demand, supplier, delivery and payment suggestions" },
  whatsapp: { label: "WhatsApp for workers and mills", hint: "Voice notes, attendance and tasks by chat" },
} as const;
export type Feature = keyof typeof FEATURES;

export function featuresOff(factory: { featuresOff: string }): Feature[] {
  try {
    const v = JSON.parse(factory.featuresOff);
    return Array.isArray(v) ? v.filter((k): k is Feature => k in FEATURES) : [];
  } catch {
    return [];
  }
}
export function hasFeature(factory: { featuresOff: string }, f: Feature) {
  return !featuresOff(factory).includes(f);
}
