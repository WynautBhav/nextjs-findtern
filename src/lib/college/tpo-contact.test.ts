import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { tpoContactEdit, tpoContactFields } from "./tpo-contact.ts";

const add = z.object(tpoContactFields);
const edit = z.object(tpoContactEdit);

test("TPO contact: a full contact is accepted and normalised", () => {
  const r = add.parse({ tpoName: " Ritu Sharma ", tpoEmail: "TPO@JKLU.edu.in", tpoPhone: "98290 12345" });
  assert.deepEqual(r, { tpoName: "Ritu Sharma", tpoEmail: "tpo@jklu.edu.in", tpoPhone: "9829012345" });
});

test("TPO contact: the Add college form needs all three", () => {
  assert.equal(add.safeParse({ tpoName: "Ritu", tpoEmail: "tpo@jklu.edu.in" }).success, false);
  assert.equal(add.safeParse({ tpoName: "Ritu", tpoEmail: "nope", tpoPhone: "9829012345" }).success, false);
  assert.equal(add.safeParse({ tpoName: "Ritu", tpoEmail: "tpo@jklu.edu.in", tpoPhone: "12345" }).success, false);
  assert.equal(add.safeParse({ tpoName: "Ritu", tpoEmail: "tpo@jklu.edu.in", tpoPhone: "9999999999" }).success, false);
});

test("TPO contact: an edit may leave fields out or clear them", () => {
  assert.equal(edit.safeParse({}).success, true);
  assert.deepEqual(edit.parse({ tpoPhone: null }), { tpoPhone: null });
});
