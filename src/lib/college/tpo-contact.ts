import { z } from "zod";

import { INDIA_CODE, normalizePhone, phoneError } from "../phone.ts";

/**
 * The placement officer (TPO) we talk to at a college: name, email and an Indian mobile. Admin-only data,
 * kept apart from the officer login (that can only be issued after the first paid seat batch).
 * `required` is the Add college form; edits may clear a field with null.
 */
const phone = z
  .string()
  .trim()
  .transform(normalizePhone)
  .superRefine((v, ctx) => {
    const bad = phoneError(INDIA_CODE, v);
    if (bad) ctx.addIssue({ code: "custom", message: `TPO phone: ${bad}` });
  });

export const tpoContactFields = {
  tpoName: z.string().trim().min(2, "Enter the TPO's name").max(120),
  tpoEmail: z.string().trim().toLowerCase().email("Enter the TPO's email").max(200),
  tpoPhone: phone,
};

export const tpoContactEdit = {
  tpoName: tpoContactFields.tpoName.nullable().optional(),
  tpoEmail: tpoContactFields.tpoEmail.nullable().optional(),
  tpoPhone: phone.nullable().optional(),
};
