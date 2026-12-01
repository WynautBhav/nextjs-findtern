import { and, sql, type SQL } from "drizzle-orm";

import { dbTimestamp, getDb, schema } from "@/lib/db";
import { dateRangeConditions } from "@/lib/admin/date-range";
import { searchAny } from "@/lib/admin/params";
import { inrMinorSql } from "@/lib/admin/scope";
import { STATUS_GROUPS, viewSources, type TxFilters, type TxRow, type TxSource, type TxView } from "./model";

/**
 * The ledger's one list query: employer orders, intern fees, college seat batches and intern payouts as one row
 * shape (`TxRow`), read through a UNION so the All tab, each single-source tab, the totals and the CSV share it.
 * Only the branches a tab needs are in the query. Timestamps are `timestamp` without zone holding UTC; a raw
 * `execute` returns them as text, so `dbTimestamp` reads them as UTC.
 */

/** The row shape, by position: every branch of the UNION lists these columns in this order. */
const COLUMNS = sql.raw("source, id, tx_id, reference, at, amount_minor, currency, status, method, description, company, company_id, person, email, invoice_number, detail, raw");

function branches(sources: readonly TxSource[]): SQL {
  const ep = schema.employerPayments;
  const ip = schema.internPayments;
  const b = schema.collegeSeatBatches;
  const po = schema.internPayouts;
  const e = schema.employers;
  const u = schema.users;
  const c = schema.colleges;
  const internName = (first: SQL | unknown, last: SQL | unknown) => sql`nullif(trim(coalesce(${first}, '') || ' ' || coalesce(${last}, '')), '')`;
  const parts: SQL[] = [];
  if (sources.includes("employer")) {
    parts.push(sql`SELECT 'employer'::text, ${ep.id}, ${ep.orderId}, coalesce(${ep.paymentId}, ${ep.orderId}),
      coalesce(${ep.paidAt}, ${ep.createdAt}), ${ep.amountMinor}, ${ep.currency}, ${ep.status}, ${ep.gateway},
      'Employer payment'::text, ${e.companyName}, ${e.id}::text, NULL::text, ${e.companyEmail},
      ${ep.invoiceNumber}, NULL::text, ${ep.raw}
      FROM ${ep} JOIN ${e} ON ${e.id} = ${ep.employerId}`);
  }
  if (sources.includes("intern")) {
    parts.push(sql`SELECT 'intern'::text, ${ip.id}, ${ip.orderId}, coalesce(${ip.paymentId}, ${ip.orderId}),
      coalesce(${ip.paidAt}, ${ip.createdAt}), ${ip.amountMinor}, ${ip.currency}, ${ip.status}, ${ip.gateway},
      'Intern payment'::text, NULL::text, NULL::text, ${internName(u.firstName, u.lastName)}, ${u.email},
      ${ip.invoiceNumber}, NULL::text, NULL::jsonb
      FROM ${ip} JOIN ${u} ON ${u.id} = ${ip.internId}`);
  }
  if (sources.includes("college")) {
    parts.push(sql`SELECT 'college'::text, ${b.id}, ${b.id}, coalesce(${b.referenceId}, ''),
      coalesce(${b.paidAt}, ${b.createdAt}), ${b.amountMinor}, 'INR'::text, ${b.status}, ${b.method},
      'College seats (' || ${b.seats} || ')', ${c.name}, ${c.id}::text, NULL::text, NULL::text,
      ${b.invoiceNumber}, NULL::text, NULL::jsonb
      FROM ${b} JOIN ${c} ON ${c.id} = ${b.collegeId}`);
  }
  if (sources.includes("payout")) {
    const employerId = sql`${po.raw}->>'employerId'`;
    parts.push(sql`SELECT 'payout'::text, ${po.id}, ${po.id}, coalesce(${po.referenceId}, ''),
      coalesce(${po.paidAt}, ${po.createdAt}), ${po.amountMinor}, ${po.currency}, ${po.status}, ${po.method},
      'Intern payout'::text, (SELECT ${e.companyName} FROM ${e} WHERE ${e.id}::text = ${employerId}), ${employerId}, ${internName(u.firstName, u.lastName)}, ${u.email},
      NULL::text, ${po.kind}, NULL::jsonb
      FROM ${po} JOIN ${u} ON ${u.id} = ${po.internId}`);
  }
  return sql.join(parts, sql` UNION ALL `);
}

function whereOf(f: TxFilters): SQL | undefined {
  const conditions = [
    searchAny([sql`t.tx_id`, sql`t.reference`, sql`t.description`, sql`t.person`, sql`t.company`, sql`t.email`, sql`t.invoice_number`], f.q),
    searchAny([sql`t.company`], f.company),
    f.currency ? sql`upper(t.currency) = ${f.currency}` : undefined,
    f.status ? sql`lower(t.status) IN (${sql.join(STATUS_GROUPS[f.status].map((s) => sql`${s}`), sql`, `)})` : undefined,
    ...dateRangeConditions(sql`t.at`, { from: f.from, to: f.to }),
  ].filter(Boolean) as SQL[];
  return conditions.length ? and(...conditions) : undefined;
}

function orderOf(f: TxFilters): SQL {
  const dir = f.sort.dir === "asc" ? sql`ASC` : sql`DESC`;
  const key =
    f.sort.key === "amount"
      ? sql`${inrMinorSql(sql`t.amount_minor`, sql`t.currency`)} ${dir}`
      : f.sort.key === "company"
        ? sql`lower(t.company) ${dir} NULLS LAST`
        : sql`t.at ${dir} NULLS LAST`;
  return sql`${key}, t.at DESC NULLS LAST, t.id`;
}

type Raw = {
  source: TxSource;
  id: string;
  tx_id: string;
  reference: string | null;
  at: Date | string | null;
  amount_minor: number | string;
  currency: string;
  status: string;
  method: string | null;
  description: string;
  company: string | null;
  company_id: string | null;
  person: string | null;
  email: string | null;
  invoice_number: string | null;
  detail: string | null;
  raw: Record<string, unknown> | null;
};

/** One page (or, for the export, the first `limit` rows) of the ledger for a tab and its filters, with the total that matched. */
export async function loadTransactions(view: TxView, f: TxFilters, page: { limit: number; offset: number }): Promise<{ rows: TxRow[]; total: number }> {
  const db = getDb();
  const from = sql`FROM (${branches(viewSources(view, f.src))}) AS t(${COLUMNS})`;
  const where = whereOf(f);
  const [list, count] = await Promise.all([
    db.execute<Raw>(sql`SELECT t.* ${from} ${where ? sql`WHERE ${where}` : sql``} ORDER BY ${orderOf(f)} LIMIT ${page.limit} OFFSET ${page.offset}`),
    db.execute<{ n: number | string }>(sql`SELECT count(*)::int AS n ${from} ${where ? sql`WHERE ${where}` : sql``}`),
  ]);
  return {
    total: Number(count.rows[0]?.n ?? 0),
    rows: list.rows.map((r) => ({
      source: r.source,
      id: r.id,
      txId: r.tx_id,
      reference: r.reference ?? "",
      at: dbTimestamp(r.at),
      amountMinor: Number(r.amount_minor),
      currency: r.currency,
      status: r.status,
      method: r.method,
      description: r.description,
      company: r.company,
      companyId: r.company_id,
      person: r.person,
      email: r.email,
      invoiceNumber: r.invoice_number,
      detail: r.detail,
      raw: r.raw,
    })),
  };
}

/** Every record per source, unfiltered: the tab chips and "Total transactions" (sum of the payment sources). */
export async function loadTransactionCounts(): Promise<Record<TxSource, number>> {
  const { rows } = await getDb().execute<{ source: TxSource; n: number | string }>(
    sql`SELECT t.source, count(*)::int AS n FROM (${branches(["employer", "intern", "college", "payout"])}) AS t(${COLUMNS}) GROUP BY t.source`,
  );
  const counts: Record<TxSource, number> = { employer: 0, intern: 0, college: 0, payout: 0 };
  for (const r of rows) counts[r.source] = Number(r.n);
  return counts;
}
