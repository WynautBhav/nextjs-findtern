import { OPEN_TO_WORK_OFF, hiddenMs, hiddenTooLong } from "./guarantee.ts";

/**
 * What switching "open to work" does to a profile's `extra_data`.
 *
 * A hidden profile stays hidden until the intern switches it back on; nothing
 * turns it on for them. `hiddenAt` records when the switch went off and is
 * kept across repeat "off" saves. A profile staff hid (`hiddenByAdmin`) is not
 * the intern's to switch back on: that stays until staff un-hide it.
 */
export function openToWorkPatch(next: boolean, previous: Record<string, unknown>): Record<string, unknown> {
  if (next) {
    if (previous.hiddenByAdmin === true) return {};
    // When it went back on, for a "Turn on Open to work" nudge's outcome (bug sheet 26 Nov). A repeat "on" keeps the stamp.
    if (previous.openToWork !== false) return { openToWork: true, hiddenAt: null };
    const now = new Date();
    // Off for 30+ days ended the guarantee (guarantee.ts): store that end, so switching back on does not restore it.
    const ended = hiddenTooLong(previous, now) && typeof previous.guaranteeEndedAt !== "string" ? { guaranteeEndedAt: now.toISOString(), guaranteeEndReason: OPEN_TO_WORK_OFF } : {};
    // Cumulative rule (3 Dec 2026): keep the stretch that just ended, so the next one adds to it.
    const hiddenMsBefore = hiddenMs(previous, now);
    return { openToWork: true, hiddenAt: null, openToWorkAt: now.toISOString(), hiddenMsBefore, ...ended };
  }
  const alreadyHidden = previous.openToWork === false && typeof previous.hiddenAt === "string";
  return {
    openToWork: false,
    hiddenAt: alreadyHidden ? previous.hiddenAt : new Date().toISOString(),
  };
}
