/**
 * After a refresh the server list is the truth, except for rows staff touched in this view (opened, marked read or
 * unread): under the Unread filter those would vanish the moment they are read. They stay, where they were, until the
 * next load, filter change or page change. A row the server still returns uses the server's copy.
 */
export function keepTouchedRows<T extends { id: string }>(server: T[], current: T[], touched: ReadonlySet<string>): T[] {
  if (touched.size === 0) return server;
  const out = [...server];
  const have = new Set(server.map((r) => r.id));
  current.forEach((row, index) => {
    if (touched.has(row.id) && !have.has(row.id)) out.splice(Math.min(index, out.length), 0, row);
  });
  return out;
}
