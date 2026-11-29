"use client";

import { createContext, useContext } from "react";

/** Why a write control is off while an admin views the portal as a college. The server refuses the write regardless. */
export const READ_ONLY_REASON = "Read-only: you are viewing this college as an admin. Stop viewing to make changes.";

const ReadOnlyContext = createContext(false);

/** The college layout sets this when `session.impersonator` is present. Buttons only: the API is the source of truth. */
export function ReadOnlyProvider({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
  return <ReadOnlyContext.Provider value={readOnly}>{children}</ReadOnlyContext.Provider>;
}

/** True while an admin is viewing as the college: disable write controls and explain why. */
export function useReadOnly(): boolean {
  return useContext(ReadOnlyContext);
}
