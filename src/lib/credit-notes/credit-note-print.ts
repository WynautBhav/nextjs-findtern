// What the credit note page prints: the stored note, with the seller and the buyer's place of supply as the original invoice had it.
import { getDb } from "../db/index.ts";
import { placeOfSupply } from "../gst.ts";
import type { CreditNoteInput } from "../invoice.ts";
import { getInvoiceSeller } from "../invoice-seller.ts";
import { loadOriginal, toRow, type CreditNoteRow } from "./credit-notes-db.ts";
import { REASON_LABELS } from "./plan.ts";

/** The note and the input for `creditNoteHtml`, or null when there is no such note. The GST printed is the stored split, never recomputed. */
export async function loadCreditNotePrint(id: string): Promise<{ note: CreditNoteRow; input: CreditNoteInput } | null> {
  const pool = getDb().$client;
  const found = await pool.query(`SELECT * FROM credit_notes WHERE id = $1 LIMIT 1`, [id]);
  if (!found.rows[0]) return null;
  const note = toRow(found.rows[0]);
  const original = await loadOriginal(pool, note.againstKind, note.againstId);
  const d = original?.display;
  const buyer = { name: d?.name ?? "Customer", email: d?.email, gstin: d?.gstin, city: d?.city, state: d?.state, country: d?.country, pincode: d?.pincode };
  return {
    note,
    input: {
      creditNoteNo: note.number,
      date: new Date(note.createdAt ?? Date.now()),
      againstInvoiceNo: note.againstInvoiceNumber ?? original?.invoiceNumber ?? "",
      againstInvoiceDate: original?.invoiceDate ?? null,
      currency: note.currency,
      split: {
        baseMinor: note.baseMinor, cgstMinor: note.cgstMinor, sgstMinor: note.sgstMinor, igstMinor: note.igstMinor, totalMinor: note.amountMinor,
        mode: note.currency !== "INR" ? "export" : note.cgstMinor + note.sgstMinor > 0 ? "intra" : "inter",
      },
      reason: `${REASON_LABELS[note.reasonCode]}${note.reason ? `: ${note.reason}` : ""}`,
      // No "send payments to" block: nothing is owed on a credit note.
      seller: { ...getInvoiceSeller(), bank: null },
      buyer: { ...buyer, place: placeOfSupply({ ...buyer, currency: note.currency }) },
      sac: note.partyType === "college" ? "999293" : undefined,
    },
  };
}
