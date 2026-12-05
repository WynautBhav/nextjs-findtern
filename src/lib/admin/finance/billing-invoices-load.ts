import { loadCollegeOrders } from "@/lib/admin/college-orders-load";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";

import { billingRows, type BillingInvoiceRow } from "./billing-invoices";
import { loadEmployerInvoices } from "./employer-invoices-load";

/** Invoices & billing: every issued invoice, from the loaders behind Employers, Intern and College invoices. */
export async function loadBillingInvoices(): Promise<BillingInvoiceRow[]> {
  const [employer, intern, college] = await Promise.all([loadEmployerInvoices(), loadInternInvoices(), loadCollegeOrders()]);
  return billingRows({ employer, intern, college });
}
