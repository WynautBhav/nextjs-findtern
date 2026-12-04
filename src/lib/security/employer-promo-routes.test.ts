import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { PgDialect } from "drizzle-orm/pg-core";

import { endOfIstDay, istToday } from "../admin/finance/employer-promo-input.ts";

/**
 * Billing > Employers > Promo codes, traced through the REAL route handlers with the in-memory fakes (admin/test-support).
 * Proves the server, not the form: a caller without transactions:write or a non-admin is refused and nothing is written,
 * extra fields and bad values are refused, only an employer code can be edited or switched off, and a name that differs
 * only by case or spaces is a duplicate. The fake database cannot filter, so the "wrong kind of code" cases queue what
 * the real WHERE would return (no row, or a college row).
 */
type Res = { status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ctx = { params: Promise<Record<string, string>> };
type Route = { POST: (r: Request, ctx?: Ctx) => Promise<Res>; PATCH: (r: Request, ctx: Ctx) => Promise<Res> };

register("../admin/test-support/route-hooks.mjs", import.meta.url);
const fakes = (await import("../admin/test-support/route-fakes.mjs")) as unknown as { reset: () => void };
const { employerCodeWhere } = (await import("../admin/finance/employer-promo-load.ts")) as { employerCodeWhere: () => import("drizzle-orm").SQL };
const createRoute =(await import("../../app/api/admin/finance/employers/promo/route.ts")) as unknown as Route;
const editRoute = (await import("../../app/api/admin/finance/employers/promo/[id]/route.ts")) as unknown as Route;
const offRoute = (await import("../../app/api/admin/finance/employers/promo/[id]/deactivate/route.ts")) as unknown as Route;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const F = () => (globalThis as any).__fake;
const WRITER = { ok: true, session: { uid: "admin-1", role: "admin", permissions: ["transactions:write"] } };
const READER = { ok: true, session: { uid: "admin-2", role: "admin", permissions: ["transactions:read"] } };
const NOT_ADMIN = { ok: false, response: { status: 403, body: { error: "Forbidden" } } };

const DAY = 86_400_000;
const tomorrow = () => istToday(new Date(Date.now() + DAY));
const body = (over: Record<string, unknown> = {}) => ({ code: "WELCOME20", description: "Welcome offer", product: "hiring_fee", discountPercent: 20, maxUses: 50, expiresOn: tomorrow(), employerIds: [], ...over });
const ctx = (id: string): Ctx => ({ params: Promise.resolve({ id }) });
const create = (b: unknown) => createRoute.POST(new Request("https://example.test/api/admin/finance/employers/promo", { method: "POST", body: JSON.stringify(b) }));
const edit = (b: unknown, id = "p1") => editRoute.PATCH(new Request(`https://example.test/api/admin/finance/employers/promo/${id}`, { method: "PATCH", body: JSON.stringify(b) }), ctx(id));
const deactivate = (id = "p1") => offRoute.POST(new Request(`https://example.test/api/admin/finance/employers/promo/${id}/deactivate`, { method: "POST" }), ctx(id));

/** The row the edit and deactivate routes read back (an employer percentage code, used 0 times by default). */
const existing = (over: Record<string, unknown> = {}) => ({ code: "WELCOME20", description: "Old text", product: "hiring_fee", discountType: "percentage", discountValue: 10, maxUsages: 50, usedCount: 0, validUntil: new Date(Date.now() + 30 * DAY), collegeId: null, appliesTo: "employer", isActive: true, ...over });

function setup(guard: unknown, queue: unknown[][] = []) {
  fakes.reset();
  F().guard = guard;
  F().echoInsert = true;
  F().queue = queue;
}
const wrote = () => F().inserts.length + F().sets.length + F().deletes;

test("a reader (no transactions:write) and a non-admin are refused on create, edit and deactivate, and nothing is written", async () => {
  for (const g of [READER, NOT_ADMIN]) {
    setup(g);
    assert.equal((await create(body())).status, 403);
    assert.equal((await edit(body())).status, 403);
    assert.equal((await deactivate()).status, 403);
    assert.equal(wrote(), 0);
  }
});

test("mass assignment: usedCount, isActive, collegeId, appliesTo, id and the like are refused, not stored", async () => {
  for (const extra of [{ usedCount: 0 }, { isActive: false }, { collegeId: "c1" }, { appliesTo: "intern" }, { id: "p9" }, { discountType: "fixed" }, { validFrom: "2020-01-01T00:00:00Z" }, { reusable: true }]) {
    setup(WRITER);
    assert.equal((await create(body(extra))).status, 400, JSON.stringify(extra));
    assert.equal((await edit(body(extra))).status, 400, JSON.stringify(extra));
    assert.equal(wrote(), 0, JSON.stringify(extra));
  }
});

test("bad values are refused before any write: 0%, 101%, max uses 0, past or today expiry, bad code, bad description", async () => {
  const bad: Record<string, unknown>[] = [
    { discountPercent: 0 }, { discountPercent: 101 }, { discountPercent: 12.5 }, { discountPercent: "20" },
    { maxUses: 0 }, { maxUses: 100_001 }, { maxUses: 1.5 },
    { expiresOn: "2020-01-01" }, { expiresOn: istToday() }, { expiresOn: "2026-02-30" }, { expiresOn: "next week" }, { expiresOn: "2026-13-45" }, { expiresOn: "9999-99-99" },
    { code: "ab" }, { code: "a".repeat(33) }, { code: "bad code" }, { code: "BAD!" }, { code: "   " },
    { description: "" }, { description: "x".repeat(121) },
    { product: "everything" }, { employerIds: "e1" }, { employerIds: Array.from({ length: 501 }, (_, i) => `e${i}`) },
  ];
  for (const b of bad) {
    setup(WRITER);
    assert.equal((await create(body(b))).status, 400, JSON.stringify(b).slice(0, 80));
    setup(WRITER, [[existing()]]); // the expiry day is checked against the row, so the edit reads it first
    assert.equal((await edit(body(b))).status, 400, JSON.stringify(b).slice(0, 80));
    assert.equal(wrote(), 0);
  }
  setup(WRITER);
  assert.equal((await create(null)).status, 400);
  assert.equal(wrote(), 0);
});

test("a picked employer that is not a real company is refused (400), on create and edit", async () => {
  setup(WRITER, [[{ id: "e1" }]]); // 2 asked, 1 real
  assert.equal((await create(body({ employerIds: ["e1", "ghost"] }))).status, 400);
  setup(WRITER, [[]]);
  assert.equal((await edit(body({ employerIds: ["ghost"] }))).status, 400);
  assert.equal(wrote(), 0);
});

test("create stores a percentage employer code open or limited: normalised name, end of the IST day, allow-list, audit, all inserted", async () => {
  setup(WRITER, [[{ id: "e1" }, { id: "e2" }], []]); // the real-employer check, then no clash
  const day = tomorrow();
  const res = await create(body({ code: "  welcome20 ", employerIds: ["e1", "e2", "e1"], expiresOn: day }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const [promo, allow, audit] = F().inserts;
  assert.equal(promo.code, "WELCOME20");
  assert.equal(promo.discountType, "percentage");
  assert.equal(promo.discountValue, 20);
  assert.equal(promo.appliesTo, "employer");
  assert.equal(promo.isActive, true);
  assert.equal(promo.product, "hiring_fee");
  assert.equal(promo.maxUsages, 50);
  assert.equal(promo.collegeId, undefined);
  assert.equal(promo.usedCount, undefined);
  assert.match(promo.validUntil.toISOString(), /T18:29:59\.999Z$/); // 23:59:59.999 IST
  assert.equal(promo.validUntil.getTime(), new Date(`${day}T23:59:59.999+05:30`).getTime());
  assert.deepEqual(allow.map((a: { employerId: string }) => a.employerId), ["e1", "e2"]);
  assert.equal(audit.action, "promo.create");
  assert.equal(audit.adminId, "admin-1");
  assert.equal(audit.targetId, "promo-new");
});

test("an open code (no employers) writes no allow-list rows", async () => {
  setup(WRITER, [[]]);
  assert.equal((await create(body())).status, 201);
  assert.equal(F().inserts.length, 2); // the code and its audit row
});

test("a name that differs only by case or spaces is a duplicate (409), and nothing is written", async () => {
  for (const code of ["welcome20", " WELCOME20", "Welcome20 "]) {
    setup(WRITER, [[{ id: "p-old" }]]);
    const res = await create(body({ code }));
    assert.equal(res.status, 409, code);
    assert.equal(res.body.error, "That code already exists.");
    assert.equal(wrote(), 0);
  }
});

test("two creates racing past the check: the unique index violation answers 409, not a 500", async () => {
  setup(WRITER, [[]]);
  F().failInsertWith = Object.assign(new Error("duplicate key"), { code: "23505", constraint: "promo_codes_code_ci_unique" });
  const res = await create(body());
  assert.equal(res.status, 409);
  assert.equal(res.body.error, "That code already exists.");
});

test("edit: a college code, an intern code, or an unknown id is 404 (no IDOR) and nothing is written", async () => {
  setup(WRITER, [[existing({ collegeId: "c1" })]]); // a college's code, even if it reads as employer
  assert.equal((await edit(body(), "college-code")).status, 404);
  setup(WRITER, [[]]); // an intern code: the WHERE (applies_to employer or both) matches nothing
  assert.equal((await edit(body(), "intern-code")).status, 404);
  setup(WRITER, [[]]);
  assert.equal((await edit(body(), "nope")).status, 404);
  assert.equal(wrote(), 0);
});

test("edit: a fixed-amount or full-waiver code is not editable here (409)", async () => {
  for (const discountType of ["fixed", "full_waiver"]) {
    setup(WRITER, [[existing({ discountType })]]);
    assert.equal((await edit(body())).status, 409, discountType);
    assert.equal(wrote(), 0);
  }
});

test("edit: the max can't go below the real redemptions (409) and a past expiry is refused (400)", async () => {
  setup(WRITER, [[existing()], [{ n: 5 }]]);
  const low = await edit(body({ maxUses: 4 }));
  assert.equal(low.status, 409);
  assert.match(low.body.error, /Already used 5 times/);
  assert.equal(wrote(), 0);
  setup(WRITER, [[existing()]]);
  assert.equal((await edit(body({ expiresOn: istToday() }))).status, 400);
  assert.equal(wrote(), 0);
});

test("edit: the max equal to the real redemptions is fine; the allow-list is replaced and the change is audited", async () => {
  setup(WRITER, [[{ id: "e1" }], [existing()], [{ n: 5 }], []]);
  const res = await edit(body({ maxUses: 5, employerIds: ["e1"], description: "New text" }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(F().sets.length, 1);
  assert.equal(F().sets[0].maxUsages, 5);
  assert.equal(F().sets[0].description, "New text");
  assert.equal(F().sets[0].isActive, undefined);
  assert.equal(F().sets[0].appliesTo, "employer"); // derived from the product, never from the body
  assert.equal(F().sets[0].collegeId, undefined);
  assert.equal(F().deletes, 1);
  const [allow, audit] = F().inserts;
  assert.deepEqual(allow, [{ promoCodeId: "p1", employerId: "e1" }]);
  assert.equal(audit.action, "promo.update");
  assert.equal(audit.meta.changes.description.to, "New text");
});

test("edit: keeping the same expiry is allowed even when it is the last day", async () => {
  const lastDay = tomorrow();
  const same = existing({ validUntil: endOfIstDay(lastDay) });
  setup(WRITER, [[same], [{ n: 0 }], []]);
  assert.equal((await edit(body({ expiresOn: lastDay }))).status, 200);
});

test("edit: a used code can't be renamed (409); an unused rename onto another code's name is 409", async () => {
  setup(WRITER, [[existing({ usedCount: 2 })], [{ n: 2 }]]);
  F().executeRows = [{ n: 0 }];
  assert.equal((await edit(body({ code: "OTHERNAME" }))).status, 409);
  assert.equal(wrote(), 0);
  setup(WRITER, [[existing()], [{ n: 0 }], [{ id: "p-other" }]]);
  F().executeRows = [{ n: 0 }];
  const clash = await edit(body({ code: " othername" }));
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error, "That code already exists.");
  assert.equal(wrote(), 0);
});

test("deactivate: an employer code is switched off once; a second call is a no-op with no second audit row", async () => {
  setup(WRITER, [[existing()]]);
  assert.equal((await deactivate()).status, 200);
  assert.deepEqual(F().sets.map((s: Record<string, unknown>) => s.isActive), [false]);
  assert.equal(F().inserts.length, 1);
  assert.equal(F().inserts[0].action, "promo.update");
  setup(WRITER, [[existing({ isActive: false })]]);
  assert.equal((await deactivate()).status, 200);
  assert.equal(wrote(), 0);
});

test("deactivate: a college code, an intern code or an unknown id is 404 and stays on", async () => {
  setup(WRITER, [[existing({ collegeId: "c1" })]]);
  assert.equal((await deactivate("college-code")).status, 404);
  setup(WRITER, [[]]);
  assert.equal((await deactivate("intern-code")).status, 404);
  assert.equal(wrote(), 0);
});

test("applies_to follows the product: Findtern Pro is stored 'subscription' (what checkout accepts), every other product 'employer'", async () => {
  for (const [product, appliesTo] of [["pro", "subscription"], ["hiring_fee", "employer"], ["stipend", "employer"], ["fulltime_conversion", "employer"]] as const) {
    setup(WRITER, [[]]);
    assert.equal((await create(body({ product }))).status, 201, product);
    assert.equal(F().inserts[0].appliesTo, appliesTo, product);
    assert.match(F().inserts[0].validUntil.toISOString(), /T18:29:59\.999Z$/);
  }
});

test("edit: changing the product moves the audience with it (employer <-> subscription); a legacy 'both' code stays 'both' unless it becomes Pro", async () => {
  for (const [from, product, appliesTo] of [["employer", "pro", "subscription"], ["subscription", "hiring_fee", "employer"], ["both", "stipend", "both"], ["both", "pro", "subscription"]] as const) {
    setup(WRITER, [[existing({ appliesTo: from })], [{ n: 0 }], []]);
    assert.equal((await edit(body({ product }))).status, 200, `${from} -> ${product}`);
    assert.equal(F().sets[0].appliesTo, appliesTo, `${from} -> ${product}`);
  }
});

test("the Employers selection (list, edit, deactivate) is: no college AND (a product OR applies_to employer/both), so Pro codes are listed", () => {
  const q = new PgDialect().sqlToQuery(employerCodeWhere());
  assert.match(q.sql, /"college_id" is null/);
  assert.match(q.sql, /"product" is not null/);
  assert.match(q.sql, /"applies_to" in \(\$1, \$2\)/);
  assert.deepEqual(q.params, ["employer", "both"]);
  assert.match(q.sql, / or /);
});
