import { cn } from "@/lib/utils";

/**
 * A person inside an admin floating window: name, then email and phone on the line under it. Both are mandatory in
 * the admin views, so a missing one reads "No email" / "No phone" instead of being left out. Admin and TPO-own-students
 * windows only: employer screens never use this (an intern's contact details stay hidden from employers until paid).
 */
export function PersonLine({ name, email, phone, className }: { name: string; email?: string | null; phone?: string | null; className?: string }) {
  return (
    <span className={cn("block min-w-0", className)}>
      <span className="block truncate font-medium">{name}</span>
      <span className="block text-xs font-normal text-text-subtle [overflow-wrap:anywhere]">
        {email || "No email"} · <span className="whitespace-nowrap">{phone || "No phone"}</span>
      </span>
    </span>
  );
}
