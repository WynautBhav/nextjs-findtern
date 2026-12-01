import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

/**
 * GST credit notes through their REAL route handlers against a REAL Postgres: who may call, the cap under a row lock, the
 * idempotency key, the currency rule, the GST split, the refund hooks, void. Skipped unless CREDIT_NOTES_TEST_DATABASE_URL points
 * at a scratch database on 127.0.0.1 that has all migrations applied (npm run db:migrate). Never use a shared or production
 * database: the test inserts rows. Auth is a stand-in that applies the real role check and the real permission rule of each path.
 */
const URL_ = process.env.CREDIT_NOTES_TEST_DATABASE_URL ?? "";
const host = (() => {
  try {
    return new URL(URL_).hostname;
  } catch {
    return "";
  }
})();
const enabled = URL_ !== "" && host === "127.0.0.1";
if (URL_ !== "" && !enabled) throw new Error("CREDIT_NOTES_TEST_DATABASE_URL must be on 127.0.0.1");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies differ per route; the asserts check what is read
type Res = { status: number; body: Record<string, any> };
type Route = { POST: (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Res> };

test("credit notes, real SQL", { skip: !enabled && "set CREDIT_NOTES_TEST_DATABASE_URL (scratch Postgres on 127.0.0.1)" }, async (t) => {
  process.env.DATABASE_URL = URL_;
  register("./test-support/hooks.mjs", import.meta.url);
  const { getDb, schema } = (await import("../db/index.ts")) as typeof import("../db/index.ts");
  const { eq } = await import("drizzle-orm");
  const load = (p: string) => import(p) as unknown as Promise<Route>;
  const issueRoute = await load("../../app/api/admin/credit-notes/route.ts");
  const voidRoute = await load("../../app/api/admin/credit-notes/[id]/void/route.ts");
  const refundRoute = await load("../../app/api/admin/orders/[orderId]/refund/route.ts");
  const { listCreditNotes } = await import("./credit-notes-list.ts");
  const { assignCreditNoteNumber, issueCreditNote } = await import("./credit-notes-db.ts");
  const { createGuaranteeRefund } = await import("../refunds/refunds-db.ts");
  const db = getDb();
  const pool = db.$client;

  const tag = `cn${Date.now()}`;
  let phone = Math.floor(7_000_000_000 + Math.random() * 1_000_000_000);
  let seq = 0;
  const key = () => `${tag}_k${++seq}_${Math.random().toString(36).slice(2, 8)}`;
  const mkEmp = async (n: string, state: string, country = "India") =>
    (await db.insert(schema.employers).values({ name: n, companyName: `${n} Co`, companyEmail: `${tag}-${n}@example.test`, phoneNumber: String(phone++), password: "x", state, country, billingPincode: state === "Rajasthan" ? "302017" : "400001" } as never).returning())[0];
  const mkOrder = async (employerId: string, amountMinor: number, currency = "INR", status = "paid") =>
    (await db.insert(schema.employerPayments).values({ employerId, orderId: `${tag}_o${++seq}`, paymentId: `pay_${tag}${seq}`, amountMinor, currency, status, invoiceNumber: `${tag}-${seq}`, paidAt: new Date("2026-11-02T05:00:00Z"), raw: {} }).returning())[0];
  const ADMIN = { role: "admin", uid: "admin-1", permissions: ["transactions:read", "transactions:write"] };
  const as = (s: unknown) => ((globalThis as { __session?: unknown }).__session = s);
  const post = (route: Route, url: string, body: unknown, params: Record<string, string> = {}) =>
    route.POST(new Request(`https://example.test${url}`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve(params) });
  const issue = (body: Record<string, unknown>) => post(issueRoute, "/api/admin/credit-notes", { reasonCode: "other", reason: "Billing correction", idempotencyKey: key(), currency: "INR", againstKind: "employer_payment", ...body });
  const count = async (againstId?: string) => (await pool.query(`SELECT count(*)::int AS n FROM credit_notes ${againstId ? "WHERE against_id = $1" : ""}`, againstId ? [againstId] : [])).rows[0].n as number;
  const counter = async () => (await pool.query(`SELECT last FROM credit_note_counters ORDER BY fy DESC LIMIT 1`)).rows[0]?.last ?? 0;

  const rj = await mkEmp("Rajco", "Rajasthan");
  const mh = await mkEmp("Mumco", "Maharashtra");
  const us = await mkEmp("Usco", "California", "United States");

  try {
    await t.test("who may issue: no session 401, a non-admin 403, an admin without transactions:write 403; nothing is written", async () => {
      const o = await mkOrder(rj.id, 118_000);
      const before = await count();
      as(null);
      assert.equal((await issue({ againstId: o.id, amountMinor: 1000 })).status, 401);
      for (const s of [{ role: "employer", uid: rj.id, permissions: [] }, { role: "intern", uid: "i-1", permissions: [] }, { role: "college", uid: "c-1", permissions: [] }]) {
        as(s);
        assert.equal((await issue({ againstId: o.id, amountMinor: 1000 })).status, 403, s.role);
      }
      for (const permissions of [[], ["transactions:read"], ["interns:write", "companies:write", "cms:write"]]) {
        as({ ...ADMIN, permissions });
        const r = await issue({ againstId: o.id, amountMinor: 1000 });
        assert.equal(r.status, 403, permissions.join(","));
      }
      assert.equal(await count(), before);
    });

    await t.test("the void route has the same guards", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const made = await issue({ againstId: o.id, amountMinor: 1000 });
      assert.equal(made.status, 201);
      const id = made.body.creditNote.id as string;
      for (const s of [null, { role: "employer", uid: rj.id, permissions: [] }, { ...ADMIN, permissions: ["transactions:read"] }]) {
        as(s);
        assert.ok([401, 403].includes((await post(voidRoute, `/api/admin/credit-notes/${id}/void`, { reason: "mistake" }, { id })).status));
      }
      assert.equal((await pool.query(`SELECT status FROM credit_notes WHERE id = $1`, [id])).rows[0].status, "issued");
    });

    await t.test("a Rajasthan invoice is credited as CGST + SGST, another state as IGST, a dollar invoice with no GST; party and author are decided by the server", async () => {
      as(ADMIN);
      const a = await issue({ againstId: (await mkOrder(rj.id, 118_000)).id, amountMinor: 118_000 });
      assert.equal(a.status, 201, JSON.stringify(a.body));
      const n = a.body.creditNote;
      assert.match(n.number, /^CN-\d{6}-\d{2,}$/);
      assert.deepEqual([n.partyType, n.partyId, n.createdBy, n.status, n.fy.length], ["employer", rj.id, "admin-1", "issued", 7]);
      assert.deepEqual([n.baseMinor, n.cgstMinor, n.sgstMinor, n.igstMinor], [100_000, 9_000, 9_000, 0]);
      const b = (await issue({ againstId: (await mkOrder(mh.id, 118_000)).id, amountMinor: 118_000 })).body.creditNote;
      assert.deepEqual([b.baseMinor, b.cgstMinor, b.sgstMinor, b.igstMinor], [100_000, 0, 0, 18_000]);
      const c = (await issue({ againstId: (await mkOrder(us.id, 50_000, "USD")).id, amountMinor: 50_000, currency: "USD" })).body.creditNote;
      assert.deepEqual([c.baseMinor, c.cgstMinor + c.sgstMinor + c.igstMinor], [50_000, 0]);
    });

    await t.test("mass assignment: a body that names the party, number, split, status or author is refused", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      for (const extra of [{ partyId: "someone-else" }, { partyType: "intern" }, { number: "CN-000000-01" }, { cgstMinor: 0 }, { status: "void" }, { createdBy: "root" }, { baseMinor: 1 }]) {
        assert.equal((await issue({ againstId: o.id, amountMinor: 1000, ...extra })).status, 400, Object.keys(extra)[0]);
      }
      assert.equal(await count(o.id), 0);
    });

    await t.test("the total of credit notes against one invoice never passes the invoice; exactly the rest is allowed (409 over, then 409 when nothing is left)", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      assert.equal((await issue({ againstId: o.id, amountMinor: 100_000 })).status, 201);
      const over = await issue({ againstId: o.id, amountMinor: 18_001 });
      assert.deepEqual([over.status, over.body.leftMinor], [409, 18_000]);
      assert.equal((await issue({ againstId: o.id, amountMinor: 18_000 })).status, 201);
      const none = await issue({ againstId: o.id, amountMinor: 1 });
      assert.deepEqual([none.status, none.body.leftMinor], [409, 0]);
      assert.equal(await count(o.id), 2);
    });

    await t.test("two admins crediting the same invoice at once: the row lock lets only what fits through", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 100_000);
      const rs = await Promise.all([issue({ againstId: o.id, amountMinor: 60_000 }), issue({ againstId: o.id, amountMinor: 60_000 }), issue({ againstId: o.id, amountMinor: 60_000 })]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
      const sum = (await pool.query(`SELECT sum(amount_minor)::int AS n FROM credit_notes WHERE against_id = $1`, [o.id])).rows[0].n;
      assert.equal(sum, 60_000);
    });

    await t.test("double submit with the same key issues once and answers with the same note; the serial moves once", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const k = key();
      const first = await issue({ againstId: o.id, amountMinor: 5000, idempotencyKey: k });
      const serial = await counter();
      const second = await issue({ againstId: o.id, amountMinor: 5000, idempotencyKey: k });
      assert.deepEqual([first.status, second.status, second.body.duplicate], [201, 200, true]);
      assert.equal(second.body.creditNote.number, first.body.creditNote.number);
      assert.equal(await count(o.id), 1);
      assert.equal(await counter(), serial);
      const other = await mkOrder(rj.id, 118_000);
      assert.equal((await issue({ againstId: other.id, amountMinor: 5000, idempotencyKey: k })).status, 409, "a key used for another invoice");
      const k2 = key();
      const both = await Promise.all([issue({ againstId: o.id, amountMinor: 7000, idempotencyKey: k2 }), issue({ againstId: o.id, amountMinor: 7000, idempotencyKey: k2 })]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
      assert.equal(await count(o.id), 2);
    });

    await t.test("currency: the invoice's own only; another currency or a made-up one is refused", async () => {
      as(ADMIN);
      const inr = await mkOrder(rj.id, 118_000);
      const usd = await mkOrder(us.id, 50_000, "USD");
      assert.equal((await issue({ againstId: inr.id, amountMinor: 1000, currency: "USD" })).status, 400);
      assert.equal((await issue({ againstId: usd.id, amountMinor: 1000, currency: "INR" })).status, 400);
      assert.equal((await issue({ againstId: usd.id, amountMinor: 1000, currency: "EUR" })).status, 400);
      assert.equal((await issue({ againstId: usd.id, amountMinor: 1000, currency: "usd" })).status, 400);
      assert.equal(await count(inr.id) + (await count(usd.id)), 0);
    });

    await t.test("bad input: amounts, kind, unknown invoice, unpaid invoice, missing reason", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const unpaid = await mkOrder(rj.id, 118_000, "INR", "created");
      for (const amountMinor of [0, -100, 10.5, 1_000_000_001, "100", null]) assert.equal((await issue({ againstId: o.id, amountMinor })).status, 400, String(amountMinor));
      assert.equal((await issue({ againstId: o.id, amountMinor: 100, againstKind: "payroll" })).status, 400);
      assert.equal((await issue({ againstId: o.id, amountMinor: 100, reasonCode: "because" })).status, 400);
      assert.equal((await issue({ againstId: o.id, amountMinor: 100, reason: "" })).status, 400);
      assert.equal((await issue({ againstId: o.id, amountMinor: 100, idempotencyKey: "short" })).status, 400);
      assert.equal((await issue({ againstId: "no-such-invoice", amountMinor: 100 })).status, 404);
      assert.equal((await issue({ againstId: unpaid.id, amountMinor: 100 })).status, 409);
      // an id of one kind is not an invoice of another
      assert.equal((await issue({ againstId: o.id, amountMinor: 100, againstKind: "intern_payment" })).status, 404);
      assert.equal(await count(o.id) + (await count(unpaid.id)), 0);
    });

    await t.test("void: the reason is required, the number is kept, the cap is released, a second void is refused", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const made = (await issue({ againstId: o.id, amountMinor: 118_000 })).body.creditNote;
      assert.equal((await issue({ againstId: o.id, amountMinor: 1 })).status, 409);
      const v = (body: unknown) => post(voidRoute, `/api/admin/credit-notes/${made.id}/void`, body, { id: made.id });
      assert.equal((await v({})).status, 400);
      assert.equal((await v({ reason: "" })).status, 400);
      assert.equal((await v({ reason: "typo", status: "issued" })).status, 400);
      const ok = await v({ reason: "Issued on the wrong order" });
      assert.deepEqual([ok.status, ok.body.creditNote.status, ok.body.creditNote.number, ok.body.creditNote.voidReason], [200, "void", made.number, "Issued on the wrong order"]);
      assert.equal((await v({ reason: "again please" })).status, 409);
      assert.equal((await post(voidRoute, "/api/admin/credit-notes/nope/void", { reason: "nothing" }, { id: "nope" })).status, 404);
      assert.equal((await issue({ againstId: o.id, amountMinor: 118_000 })).status, 201, "the voided note no longer counts");
      const audits = (await pool.query(`SELECT action FROM admin_audit_log WHERE target_type = 'credit_notes' AND target_id = $1 ORDER BY created_at`, [made.id])).rows.map((r) => r.action);
      assert.deepEqual(audits, ["credit_note.issued", "credit_note.voided"]);
    });

    await t.test("a manual employer refund issues its credit note in the same step and shows the number on the refund entry", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const refund = (body: Record<string, unknown>) => post(refundRoute, `/api/admin/orders/${o.orderId}/refund`, { amountMinor: 50_000, currency: "INR", referenceId: "UTR1", refundedOn: "2026-11-30", reason: "Intern left in week 2", idempotencyKey: key(), ...body }, { orderId: o.orderId });
      const k = key();
      const r = await refund({ idempotencyKey: k });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.body.creditNote, /^CN-\d{6}-\d{2,}$/);
      const [row] = await db.select().from(schema.employerPayments).where(eq(schema.employerPayments.id, o.id));
      const entry = (row.raw as { refunds: Array<{ id: string; creditNote: string | null; amountMinor: number }> }).refunds[0];
      assert.deepEqual([entry.id, entry.creditNote, entry.amountMinor], [`manual_${k}`, r.body.creditNote, 50_000]);
      const note = (await pool.query(`SELECT * FROM credit_notes WHERE against_id = $1`, [o.id])).rows[0];
      assert.deepEqual([note.number, note.refund_id, Number(note.amount_minor), note.reason_code, note.cgst_minor], [r.body.creditNote, entry.id, 50_000, "refund", 3814]);
      // a replay of the same form records and issues nothing more
      assert.equal((await refund({ idempotencyKey: k })).status, 409);
      assert.equal(await count(o.id), 1);
      // the opt-out records the refund alone
      const alone = await refund({ amountMinor: 10_000, issueCreditNote: false });
      assert.deepEqual([alone.status, alone.body.creditNote], [200, null]);
      assert.equal(await count(o.id), 1);
      // the refund the credit note cannot cover is refused whole: nothing recorded, nothing issued
      assert.equal((await issue({ againstId: o.id, amountMinor: 118_000 - 50_000 })).status, 201);
      const before = (await db.select().from(schema.employerPayments).where(eq(schema.employerPayments.id, o.id)))[0].raw;
      const refused = await refund({ amountMinor: 20_000 });
      assert.equal(refused.status, 409);
      assert.deepEqual((await db.select().from(schema.employerPayments).where(eq(schema.employerPayments.id, o.id)))[0].raw, before);
      assert.equal(await count(o.id), 2);
    });

    await t.test("voiding the credit note of a refund puts that refund back to 'credit note needed'; a late credit note can be issued for a refund already on the order", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const k = key();
      const rec = await post(refundRoute, `/api/admin/orders/${o.orderId}/refund`, { amountMinor: 30_000, currency: "INR", referenceId: "UTR2", refundedOn: "2026-11-30", reason: "Short month", idempotencyKey: k, issueCreditNote: false }, { orderId: o.orderId });
      assert.equal(rec.status, 200);
      const refundId = `manual_${k}`;
      const entry = async () => ((await db.select().from(schema.employerPayments).where(eq(schema.employerPayments.id, o.id)))[0].raw as { refunds: Array<{ id: string; creditNote: string | null }> }).refunds.find((e) => e.id === refundId);
      assert.equal((await entry())?.creditNote, null);
      assert.equal((await issue({ againstId: o.id, amountMinor: 30_001, refundId })).status, 400, "more than the refund");
      assert.equal((await issue({ againstId: o.id, amountMinor: 30_000, refundId: "manual_nope" })).status, 400, "a refund that is not on this order");
      const made = await issue({ againstId: o.id, amountMinor: 30_000, refundId, reasonCode: "refund" });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      assert.equal((await entry())?.creditNote, made.body.creditNote.number);
      assert.equal((await issue({ againstId: o.id, amountMinor: 1000, refundId })).status, 409, "a refund has one credit note");
      assert.equal((await post(voidRoute, `/api/admin/credit-notes/${made.body.creditNote.id}/void`, { reason: "Wrong amount" }, { id: made.body.creditNote.id })).status, 200);
      assert.equal((await entry())?.creditNote, null);
      assert.equal((await issue({ againstId: o.id, amountMinor: 30_000, refundId })).status, 201, "re-issued after the void");
    });

    await t.test("the printable credit note: the stored split, the original invoice's number and day, no bank block", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const made = (await issue({ againstId: o.id, amountMinor: 59_000, reasonCode: "timesheet_shortfall", reason: "Hours short in Oct" })).body.creditNote;
      const { loadCreditNotePrint } = await import("./credit-note-print.ts");
      const { creditNoteHtml } = await import("../invoice.ts");
      const p = await loadCreditNotePrint(made.id);
      assert.deepEqual([p?.input.split.mode, p?.input.split.cgstMinor, p?.input.split.totalMinor, p?.input.buyer.place.kind, p?.input.againstInvoiceNo], ["intra", 4_500, 59_000, "india", o.invoiceNumber]);
      const html = creditNoteHtml(p!.input);
      assert.match(html, new RegExp(`Credit note ${made.number}`));
      assert.match(html, /Timesheet shortfall: Hours short in Oct/);
      assert.match(html, /02-11-26/);
      assert.doesNotMatch(html, /Send payments to/);
      assert.equal(await loadCreditNotePrint("no-such-note"), null);
    });

    await t.test("a timesheet credit can be linked only if it is this company's", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      assert.equal((await issue({ againstId: o.id, amountMinor: 1000, employerCreditId: "not-a-credit" })).status, 400);
    });

    await t.test("intern fee and college seat batch invoices: place of supply from the frozen address / the college's state; guarantee refund links its note", async () => {
      as(ADMIN);
      const [user] = await db.insert(schema.users).values({ firstName: "Asha", lastName: "T", email: `${tag}-asha@example.test`, phoneNumber: String(phone++), password: "x", role: "intern" } as never).returning();
      await db.insert(schema.internOnboarding).values({ userId: user.id, state: "Karnataka", pinCode: "560001" } as never);
      const [fee] = await db.insert(schema.internPayments).values({ internId: user.id, orderId: `${tag}_fee`, amountMinor: 118_000, currency: "INR", status: "paid", invoiceNumber: `${tag}-F1`, paidAt: new Date(), raw: {} }).returning();
      const f = await issue({ againstKind: "intern_payment", againstId: fee.id, amountMinor: 118_000, reasonCode: "guarantee_refund" });
      assert.equal(f.status, 201, JSON.stringify(f.body));
      assert.deepEqual([f.body.creditNote.partyType, f.body.creditNote.partyId, f.body.creditNote.igstMinor, f.body.creditNote.cgstMinor], ["intern", user.id, 18_000, 0]);
      // the frozen address wins over the profile (an intern who moved state later)
      const [fee2] = await db.insert(schema.internPayments).values({ internId: user.id, orderId: `${tag}_fee2`, amountMinor: 118_000, currency: "INR", status: "paid", paidAt: new Date(), raw: { buyer: { state: "Rajasthan", pincode: "302017" } } }).returning();
      const f2 = (await issue({ againstKind: "intern_payment", againstId: fee2.id, amountMinor: 118_000 })).body.creditNote;
      assert.deepEqual([f2.cgstMinor, f2.sgstMinor, f2.igstMinor], [9_000, 9_000, 0]);
      // the guarantee-refund hook: refund row and credit note in one transaction, then the list shows the number
      const [fee3] = await db.insert(schema.internPayments).values({ internId: user.id, orderId: `${tag}_fee3`, amountMinor: 118_000, currency: "INR", status: "paid", paidAt: new Date(), raw: {} }).returning();
      const client = await pool.connect();
      let refundRowId = "";
      try {
        await client.query("BEGIN");
        const made = await createGuaranteeRefund({ paymentRowId: fee3.id, amountMinor: 118_000, actor: "admin-1" }, client);
        refundRowId = made!.id;
        const cn = await issueCreditNote(client, { kind: "intern_payment", id: fee3.id, amountMinor: 118_000, currency: "INR", reasonCode: "guarantee_refund", reason: "Guarantee window", refundId: refundRowId, actorId: "admin-1", key: `guarantee_${refundRowId}` });
        assert.equal(cn.kind, "issued");
        await client.query("COMMIT");
      } finally {
        client.release();
      }
      const listed = await listCreditNotes({ againstId: fee3.id });
      assert.deepEqual([listed.total, listed.rows[0].refundId, listed.rows[0].partyName], [1, refundRowId, "Asha T"]);
      const { listRefunds } = await import("../refunds/refunds-db.ts");
      const refunds = await listRefunds({ limit: 500, offset: 0 });
      assert.equal(refunds.rows.find((r) => r.id === refundRowId)?.creditNote, listed.rows[0].number);
      const [fee4] = await db.insert(schema.internPayments).values({ internId: user.id, orderId: `${tag}_fee4`, amountMinor: 118_000, currency: "INR", status: "paid", paidAt: new Date(), raw: {} }).returning();
      assert.equal((await issue({ againstKind: "intern_payment", againstId: fee4.id, amountMinor: 1000, refundId: refundRowId })).status, 400, "a refund of another fee");

      const [college] = await db.insert(schema.colleges).values({ name: `${tag} College`, slug: `${tag}-college`, state: "Rajasthan", gstin: "08AAAAA0000A1Z5" } as never).returning();
      const [batch] = await db.insert(schema.collegeSeatBatches).values({ collegeId: college.id, seats: 10, amountMinor: 800_000, status: "paid", invoiceNumber: `${tag}-B1`, paidAt: new Date() }).returning();
      const s = await issue({ againstKind: "college_seat_batch", againstId: batch.id, amountMinor: 400_000, reasonCode: "early_termination" });
      assert.equal(s.status, 201, JSON.stringify(s.body));
      assert.deepEqual([s.body.creditNote.partyType, s.body.creditNote.cgstMinor, s.body.creditNote.sgstMinor, s.body.creditNote.igstMinor], ["college", 30_509, 30_508, 0]);
      assert.equal((await issue({ againstKind: "college_seat_batch", againstId: batch.id, amountMinor: 1000, refundId: "x" })).status, 400, "no refund link for a college");
    });

    await t.test("numbers: one serial per financial year, DDMMYY from the issue day in IST, never shared under load", async () => {
      const at = (iso: string) => new Date(iso);
      const run = async (d: Date) => {
        const c = await pool.connect();
        try {
          await c.query("BEGIN");
          const n = await assignCreditNoteNumber(c, d);
          await c.query("COMMIT");
          return n;
        } finally {
          c.release();
        }
      };
      await pool.query(`DELETE FROM credit_note_counters WHERE fy IN ('2040-41', '2041-42')`);
      const a = await run(at("2041-03-31T18:00:00Z")); // 31 Mar 2041 23:30 IST: still FY 2040-41
      const b = await run(at("2041-03-31T19:00:00Z")); // 1 Apr 2041 00:30 IST: FY 2041-42, serial restarts
      const c = await run(at("2041-04-02T00:00:00Z"));
      assert.deepEqual([a.fy, a.number, b.fy, b.number, c.number], ["2040-41", "CN-310341-01", "2041-42", "CN-010441-01", "CN-020441-02"]);
      const many = await Promise.all(Array.from({ length: 12 }, () => run(at("2041-04-02T00:00:00Z"))));
      assert.equal(new Set(many.map((n) => n.number)).size, 12);
      await pool.query(`DELETE FROM credit_note_counters WHERE fy IN ('2040-41', '2041-42')`);
    });

    await t.test("the list filters by party, status, reason, day range and text; the database itself refuses a note that does not add up", async () => {
      as(ADMIN);
      const o = await mkOrder(rj.id, 118_000);
      const made = (await issue({ againstId: o.id, amountMinor: 11_800, reasonCode: "promo_adjustment" })).body.creditNote;
      await post(voidRoute, `/api/admin/credit-notes/${made.id}/void`, { reason: "Entered twice" }, { id: made.id });
      const again = (await issue({ againstId: o.id, amountMinor: 11_800, reasonCode: "tax_correction" })).body.creditNote;
      assert.deepEqual((await listCreditNotes({ againstId: o.id })).rows.map((r) => r.status).sort(), ["issued", "void"]);
      assert.deepEqual((await listCreditNotes({ againstId: o.id, status: "issued" })).rows.map((r) => r.number), [again.number]);
      assert.deepEqual((await listCreditNotes({ againstId: o.id, reasonCode: "promo_adjustment" })).rows.map((r) => r.number), [made.number]);
      assert.equal((await listCreditNotes({ partyId: rj.id, party: "employer", since: new Date(Date.now() - 3_600_000), until: new Date(Date.now() + 3_600_000) })).rows.length >= 2, true);
      assert.equal((await listCreditNotes({ partyId: rj.id, until: new Date("2020-01-01T00:00:00Z") })).total, 0);
      assert.equal((await listCreditNotes({ q: again.number.toLowerCase() })).total, 1);
      assert.equal((await listCreditNotes({ q: "%" })).total, 0, "a % in the search is text, not a wildcard");
      assert.equal((await listCreditNotes({ q: "Rajco" })).rows.every((r) => r.partyName === "Rajco Co"), true);
      const raw = (over: string) => pool.query(`INSERT INTO credit_notes (number, fy, party_type, party_id, against_kind, against_id, currency, amount_minor, base_minor, reason_code, created_by) VALUES ('CN-X-${seq++}','2026-27','employer','e','employer_payment','o', ${over})`);
      await assert.rejects(raw(`'INR', 100, 50, 'other', 'a'`), /credit_notes_parts_chk/);
      await assert.rejects(raw(`'EUR', 100, 100, 'other', 'a'`), /credit_notes_currency_chk/);
      await assert.rejects(raw(`'INR', 0, 0, 'other', 'a'`), /credit_notes_amount_chk/);
      await assert.rejects(raw(`'INR', 100, 100, 'whim', 'a'`), /credit_notes_reason_code_chk/);
    });
  } finally {
    await db.$client.end();
  }
});
