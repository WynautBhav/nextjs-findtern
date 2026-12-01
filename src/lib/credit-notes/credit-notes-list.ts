// The credit notes list the finance screens read. Own pool, read-only.
import { getDb } from "../db/index.ts";
import { toRow, type CreditNoteRow } from "./credit-notes-db.ts";
import type { PartyType, ReasonCode } from "./plan.ts";

export type CreditNoteFilters = {
  party?: PartyType;
  partyId?: string;
  status?: "issued" | "void";
  reasonCode?: ReasonCode;
  /** One invoice's credit notes. */
  againstId?: string;
  /** Issued from this instant (inclusive) to this instant (exclusive). */
  since?: Date;
  until?: Date;
  /** Number, invoice number or party name. */
  q?: string;
  limit?: number;
  offset?: number;
};

/** The credit notes list for the finance screens, newest first, with the party's name. */
export async function listCreditNotes(f: CreditNoteFilters = {}): Promise<{ rows: CreditNoteRow[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace("?", `$${args.length}`)); };
  if (f.party) add("cn.party_type = ?", f.party);
  if (f.partyId) add("cn.party_id = ?", f.partyId);
  if (f.status) add("cn.status = ?", f.status);
  if (f.reasonCode) add("cn.reason_code = ?", f.reasonCode);
  if (f.againstId) add("cn.against_id = ?", f.againstId);
  // Timestamps are stored as UTC wall time; compare as text so the client's zone never shifts them.
  if (f.since) add("cn.created_at >= ?::timestamp", f.since.toISOString().slice(0, 19).replace("T", " "));
  if (f.until) add("cn.created_at < ?::timestamp", f.until.toISOString().slice(0, 19).replace("T", " "));
  if (f.q?.trim()) {
    args.push(`%${f.q.trim().replace(/[\\%_]/g, "\\$&")}%`);
    where.push(`(cn.number ILIKE $${args.length} OR cn.against_invoice_number ILIKE $${args.length} OR party_name ILIKE $${args.length})`);
  }
  const from = `FROM credit_notes cn
    LEFT JOIN employers e ON cn.party_type = 'employer' AND e.id = cn.party_id
    LEFT JOIN users u ON cn.party_type = 'intern' AND u.id = cn.party_id
    LEFT JOIN colleges co ON cn.party_type = 'college' AND co.id = cn.party_id`;
  const name = `coalesce(e.company_name, nullif(trim(coalesce(u.first_name,'') || ' ' || coalesce(u.last_name,'')), ''), co.name)`;
  const w = where.length ? `WHERE ${where.join(" AND ").replaceAll("party_name", name)}` : "";
  const pool = getDb().$client;
  const total = await pool.query(`SELECT count(*)::int AS n ${from} ${w}`, args);
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 100), 1), 500);
  const offset = Math.max(Math.trunc(f.offset ?? 0), 0);
  const res = await pool.query(`SELECT cn.*, ${name} AS party_name ${from} ${w} ORDER BY cn.created_at DESC, cn.number DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [...args, limit, offset]);
  return { rows: res.rows.map(toRow), total: total.rows[0]?.n ?? 0 };
}
