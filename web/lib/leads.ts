// Shared by the Leads page and the CSV export.
export type LeadRow = {
  id: string; created_at: string; score: number; temperature: string | null; state: string;
  answers: Record<string, string | number>; conversation_id: string | null;
  contacts: { name: string | null; phone_e164: string } | null;
};

export const LEAD_STATE: Record<string, string> = {
  new: "New", handed_over: "With your team", accepted: "Accepted", won: "Won", lost: "Lost",
};

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Stop spreadsheet formulas in customer-typed text (CSV injection)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function leadsCsv(rows: LeadRow[], questions: { field_key: string; prompt_en: string }[]): string {
  const keys = questions.map((q) => q.field_key);
  const extra = [...new Set(rows.flatMap((r) => Object.keys(r.answers ?? {})))].filter((k) => !keys.includes(k));
  const cols = [...keys, ...extra];
  const header = ["Date", "Phone", "WhatsApp name", ...questions.map((q) => q.prompt_en), ...extra, "Score", "Temperature", "Status"];
  const lines = rows.map((r) => [
    new Date(r.created_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }),
    r.contacts?.phone_e164 ?? "", r.contacts?.name ?? "",
    ...cols.map((k) => r.answers?.[k] ?? ""),
    r.score, r.temperature ?? "", LEAD_STATE[r.state] ?? r.state,
  ].map(csvCell).join(","));
  return "\uFEFF" + [header.map(csvCell).join(","), ...lines].join("\r\n");
}
