import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName, verifySessionToken } from "@/lib/session";
import { canVisit } from "@/lib/navigation-access";
import { scopedRolePermissions } from "@/lib/permissions";
import { jobCardManagerRouteAllowed, MIDPOINT_JOB_CARD_PAGE, MIDPOINT_JOB_CARD_PERMISSION, MIDPOINT_JOB_CARD_ROLE } from "@/lib/maintenance-job-policy";
import { db } from "@/lib/db";
import { pageSecurityHeaders } from "@/lib/content-security-policy";

const publicPagePrefixes = ["/login", "/forgot-password", "/reset-password/", "/invite/", "/setup/", "/brand/", "/icons/", "/sign/", "/offline.html", "/offline-workspace.html", "/offline-workspace.css", "/offline-workspace.js", "/manifest.webmanifest", "/sw.js"];
const publicApiPrefixes = ["/api/health", "/api/auth/login", "/api/auth/mfa/verify", "/api/auth/setup", "/api/auth/forgot-password", "/api/auth/reset-password", "/api/public/v1/", "/api/webhooks/blendsign", "/api/webhooks/netcash", "/api/webhooks/twilio/", "/api/v1/invitations/accept", "/api/v1/webhooks/inbound/", "/api/v1/billing/run-monthly"];

export function isPublicPathname(pathname: string) {
  // Exact customer quote routes require approved booking evidence and fresh OTP
  // in their handler; no surrounding reservation/staff routes are exempted.
  if (pathname === "/booking-price-review" || pathname === "/my/booking-price-review" || pathname === "/api/booking-price-review") return true;
  if (pathname === "/merchandise-pos.webmanifest") return true;
  if (pathname === "/privacy" || pathname === "/paia") return true;
  // Static instructions contain no business data and must load after session expiry.
  if (pathname === "/offline-guided-help.js" || pathname === "/offline-guided-help.css" || pathname === "/offline-recovery.js") return true;
  // This exact endpoint authenticates its dedicated worker credential in the handler.
  // Do not exempt the surrounding staff operations routes or arbitrary descendants.
  if (pathname === "/api/v1/operations/merchandise-orders/expire") return true;
  if (pathname === "/api/v1/access/photos/expire") return true;
  if (pathname === "/api/v1/operations/alert-monitor-config") return true;
  if (pathname === "/api/v1/leads/sla-worker") return true;
  if (pathname === "/api/v1/reports/worker") return true;
  if (pathname === "/api/v1/marketing/conversions/worker") return true;
  if (pathname === "/api/internal/staff-event-emails") return true;
  if (pathname === "/api/internal/collection-schedules") return true;
  if (pathname === "/api/internal/arrears-review-schedules") return true;
  // Only the dedicated enquiry handler accepts the scoped WhatChimp intake key.
  if (pathname === "/api/integrations/whatchimp/enquiry") return true;
  if (pathname === "/api/integrations/whatchimp/social") return true;
  // The website receiver authenticates WhatChimp's signature on the raw request.
  if (pathname === "/api/integrations/whatchimp/website-incoming") return true;
  if (pathname === "/api/integrations/google-ads/lead" || pathname === "/api/integrations/meta/lead") return true;
  // Tenant APIs enforce separate tenant sessions; never accept the staff cookie as tenant authentication.
  if (pathname === "/my" || /^\/my\/orders\/[A-Za-z0-9_-]+$/.test(pathname) || pathname.startsWith("/api/tenant/")) return true;
  // The capture page/API validate a single-use token and reject an active staff session.
  if (pathname === "/access/capture/email" || /^\/access\/capture\/[A-Za-z0-9_-]{43}$/.test(pathname) || pathname === "/api/access/capture") return true;
  return publicPagePrefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix)) ||
    publicApiPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

async function authorize(request: NextRequest, next: () => NextResponse) {
  const { pathname } = request.nextUrl;
  const isPublic = isPublicPathname(pathname);
  const session = await verifySessionToken(request.cookies.get(sessionCookieName)?.value);
  const user = session ? await db.user.findUnique({ where: { id: session.userId }, select: { active: true, passwordHash: true, sessionVersion: true, mfaCredential: { select: { enabledAt: true } }, roleAssignments: { include: { role: true } } } }) : null;
  const validSession = Boolean(session && user?.active && user.passwordHash && user.sessionVersion === session.sessionVersion);

  if (pathname === "/login" && validSession && session?.mfaVerified === true) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (isPublic) return next();
  if (!validSession && pathname.startsWith("/api/")) {
    return Response.json({ error: { code: "UNAUTHENTICATED", message: "Please sign in." } }, { status: 401 });
  }
  if (!validSession) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete(sessionCookieName);
    return response;
  }
  // Password-only and pre-enforcement sessions can reach only their own enrolment and logout.
  const mfaSetupPath = pathname === "/mfa-setup" || pathname === "/api/auth/mfa" || pathname === "/api/auth/logout";
  if (session?.mfaVerified !== true && !mfaSetupPath) {
    if (pathname.startsWith("/api/")) return Response.json({ error: { code: "MFA_REQUIRED", message: "Complete two-step verification before using the staff portal." } }, { status: 403 });
    return NextResponse.redirect(new URL(user?.mfaCredential?.enabledAt ? "/login" : "/mfa-setup", request.url));
  }
  if (user?.roleAssignments.some(assignment => assignment.role.name === MIDPOINT_JOB_CARD_ROLE || assignment.role.permissions.includes(MIDPOINT_JOB_CARD_PERMISSION))) {
    if (!jobCardManagerRouteAllowed(pathname, request.method)) {
      if (pathname.startsWith("/api/")) return Response.json({ error: { code: "FORBIDDEN", message: "This account can only manage Midpoint job cards." } }, { status: 403 });
      return NextResponse.redirect(new URL(MIDPOINT_JOB_CARD_PAGE, request.url));
    }
    if (pathname === MIDPOINT_JOB_CARD_PAGE) return next();
  }
  if (!pathname.startsWith("/api/") && user && !canVisit(pathname, {
    owner: user.roleAssignments.some(a => a.facilityId === null && a.role.name === "Organisation owner"),
    permissions: user.roleAssignments.flatMap(scopedRolePermissions),
  })) return NextResponse.redirect(new URL("/access-restricted", request.url));
  return next();
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // Issued HTML/API documents keep their own stricter CSP and immutable bytes.
  if (path.startsWith("/api/") || /\.(?:html|js|css|svg|png|webmanifest)$/.test(path) || path.startsWith("/brand/") || path.startsWith("/icons/")) return authorize(request, () => NextResponse.next());
  const { requestHeaders, policy } = pageSecurityHeaders(request.headers);
  const response = await authorize(request, () => NextResponse.next({ request: { headers: requestHeaders } }));
  response.headers.set("content-security-policy", policy);
  response.headers.set("cache-control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
