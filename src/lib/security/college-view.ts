import { readSession } from "./session.ts";

/**
 * Admin "View as college" lives in its own cookie, `ft_view`, so the admin's own `ft_sid` is never replaced: the college
 * portal opens in a new tab and the admin tab stays signed in. The proxy swaps `ft_view` in as `ft_sid` only for the
 * college portal (/college, /api/college) and for the exit route, and marks the request with VIEW_HEADER (set only by the
 * proxy; a client-sent copy is always dropped).
 */
export const VIEW_COOKIE = "ft_view";
export const VIEW_HEADER = "x-ft-view";

function cookieMap(header: string | null): [string, string][] {
  return (header ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf("=");
      return i === -1 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)];
    });
}

function isCollegePortal(pathname: string): boolean {
  return /^\/college(\/|$)/.test(pathname) || /^\/api\/college(\/|$)/.test(pathname);
}

/**
 * The Cookie header to use instead of the browser's, or null to leave the request alone. Only a valid, signed View-as
 * college session swaps in. On the exit route it swaps only when `ft_sid` is not itself a View-as session, so an
 * intern/employer View-as in the same browser still exits the old way.
 */
export function collegeViewCookieHeader(pathname: string, cookieHeader: string | null): string | null {
  const pairs = cookieMap(cookieHeader);
  const raw = pairs.find(([k]) => k === VIEW_COOKIE)?.[1];
  if (!raw) return null;
  let token: string;
  try {
    token = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const view = readSession(token);
  if (!view || view.role !== "college" || !view.impersonator) return null;
  if (!isCollegePortal(pathname)) {
    if (pathname !== "/api/admin/impersonate/stop") return null;
    const own = readSession(pairs.find(([k]) => k === "ft_sid")?.[1]);
    if (own?.impersonator) return null;
  }
  return [...pairs.filter(([k]) => k !== "ft_sid" && k !== VIEW_COOKIE).map(([k, v]) => `${k}=${v}`), `ft_sid=${token}`].join("; ");
}
