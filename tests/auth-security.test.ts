import assert from "node:assert/strict";
import test from "node:test";
import { permissionGranted } from "../src/lib/permissions.ts";
import { createResetToken, hashResetToken } from "../src/lib/password-reset.ts";
import { isPublicPathname, proxy } from "../src/proxy.ts";

test('only the dedicated Meta lead webhook is public', () => {
  assert.equal(isPublicPathname('/api/integrations/meta/lead'), true);
  for (const path of ['/api/integrations/meta', '/api/integrations/meta/lead/private', '/api/integrations/meta/lead-extra']) assert.equal(isPublicPathname(path), false);
});

test("additional photo handoff exempts only the token page and upload handler", () => {
  assert.equal(isPublicPathname(`/access/capture/${"a".repeat(43)}`), true);
  assert.equal(isPublicPathname("/api/access/capture"), true);
  assert.equal(isPublicPathname("/access/capture/email"), true);
  for (const path of ["/access/capture/short", "/access/capture/email/admin", `/access/capture/${"a".repeat(43)}/admin`, "/api/access/capture/admin", "/api/v1/access/additional-people/handoff"]) assert.equal(isPublicPathname(path), false);
});
import { NextRequest } from "next/server";

test("staff event worker uses only its exact dedicated credential route; staff pages and descendants remain session protected", () => {
  assert.equal(isPublicPathname("/api/internal/staff-event-emails"), true);
  for (const path of ["/api/internal", "/api/internal/staff-event-emails/private", "/api/internal/staff-event-emails-extra", "/api/v1/operations/event-emails", "/operations/event-emails"]) assert.equal(isPublicPathname(path), false);
});

test("arrears review worker delegates only its exact path to bearer authentication", async () => {
  assert.equal(isPublicPathname("/api/internal/arrears-review-schedules"), true);
  for (const path of ["/api/internal", "/api/internal/arrears-review-schedules/private", "/api/internal/arrears-review-schedules-extra", "/api/v1/collections", "/collections", "/operations"]) assert.equal(isPublicPathname(path), false);
  const pass = await proxy(new NextRequest("https://example.invalid/api/internal/arrears-review-schedules"));
  assert.equal(pass.headers.get("x-middleware-next"), "1");
  assert.equal((await proxy(new NextRequest("https://example.invalid/api/internal/arrears-review-schedules-extra"))).status, 401);
});

test('WhatChimp intake delegates only its exact paths to scoped handler authentication', async () => {
  assert.equal(isPublicPathname('/api/integrations/whatchimp/enquiry'), true);
  assert.equal(isPublicPathname('/api/integrations/whatchimp/social'), true);
  assert.equal(isPublicPathname('/api/integrations/whatchimp/website-incoming'), true);
  for (const path of ['/api/integrations/whatchimp/website-incoming/private', '/api/integrations/whatchimp/website-incoming-extra']) assert.equal(isPublicPathname(path), false);
  for (const path of ['/api/integrations/whatchimp/social/private', '/api/integrations/whatchimp/social-extra']) assert.equal(isPublicPathname(path), false);
  for (const path of ['/api/integrations/whatchimp', '/api/integrations/whatchimp/enquiry/private', '/api/integrations/whatchimp/enquiry-extra', '/api/v1/leads']) assert.equal(isPublicPathname(path), false);
  const websiteWebhook = 'https://example.invalid/api/integrations/whatchimp/website-incoming';
  const pass = await proxy(new NextRequest(websiteWebhook, { method: 'POST' }));
  assert.equal(pass.headers.get('x-middleware-next'), '1');
  assert.equal((await proxy(new NextRequest(websiteWebhook + '/private', { method: 'POST' }))).status, 401);
});

test('alert worker exemption is exact and never exposes recipient administration', () => {
  assert.equal(isPublicPathname('/api/v1/operations/alert-monitor-config'), true);
  for (const path of ['/api/v1/operations/alert-monitor-config/private', '/api/v1/operations/alert-recipients', '/api/v1/operations/alert-monitor-config-extra']) assert.equal(isPublicPathname(path), false);
});

test("privacy information is public without exposing private descendants", () => {
  for (const path of ["/privacy", "/paia"]) assert.equal(isPublicPathname(path), true);
  for (const path of ["/privacy/export", "/privacy-admin", "/paia/records"]) assert.equal(isPublicPathname(path), false);
});

test("offline tutorial exposes only its two static assets, not business routes or descendants", () => {
  for (const path of ["/offline-guided-help.js", "/offline-guided-help.css"]) assert.equal(isPublicPathname(path), true);
  for (const path of ["/offline-guided-help.js/private", "/offline-guided-help.css-extra", "/api/v1/offline/snapshot", "/api/v1/offline/leads", "/api/v1/offline/reservations", "/operations/accounts"]) assert.equal(isPublicPathname(path), false);
});

test("dedicated merchandise worker reaches its credential handler without exposing staff APIs", () => {
  assert.equal(isPublicPathname("/api/v1/operations/merchandise-orders/expire"), true);
  for (const path of ["/api/v1/operations/merchandise-orders", "/api/v1/operations/merchandise-orders/expire/extra", "/api/v1/operations/merchandise-orders/expired", "/operations/merchandise"]) {
    assert.equal(isPublicPathname(path), false);
  }
});

test("tenant order shell uses tenant API authentication rather than staff login", () => {
  assert.equal(isPublicPathname("/my/orders/test-order_1"), true);
  assert.equal(isPublicPathname("/my/orders/test-order_1/admin"), false);
  assert.equal(isPublicPathname("/my/admin"), false);
});

test("session proxy allows only the HMAC-authenticated BlendSign webhook path", () => {
  assert.equal(isPublicPathname("/api/webhooks/blendsign"), true);
  assert.equal(isPublicPathname("/api/webhooks/blendsign/anything"), true);
  assert.equal(isPublicPathname("/api/webhooks/unknown"), false);
});

test("session proxy allows the unauthenticated Netcash Pay Now webhook path", () => {
  assert.equal(isPublicPathname("/api/webhooks/netcash"), true);
});

test("PWA shell assets are public without exposing protected application routes", () => {
  assert.equal(isPublicPathname("/sw.js"), true);
  assert.equal(isPublicPathname("/manifest.webmanifest"), true);
  assert.equal(isPublicPathname("/merchandise-pos.webmanifest"), true);
  assert.equal(isPublicPathname("/merchandise-pos.webmanifest/private"), false);
  assert.equal(isPublicPathname("/pos/merchandise"), false);
  assert.equal(isPublicPathname("/api/v1/operations/merchandise-pos"), false);
  assert.equal(isPublicPathname("/offline.html"), true);
  assert.equal(isPublicPathname("/offline-workspace.html"), true);
  assert.equal(isPublicPathname("/icons/icon-192.png"), true);
  assert.equal(isPublicPathname("/accounts"), false);
  assert.equal(isPublicPathname("/api/v1/accounts"), false);
});

test("permission matcher supports exact, scoped, read-only and owner grants", () => {
  assert.equal(permissionGranted(["leads.create"], "leads.create"), true);
  assert.equal(permissionGranted(["facility.*"], "facility.update"), true);
  assert.equal(permissionGranted(["*.view"], "reports.view"), true);
  assert.equal(permissionGranted(["reports.view"], "reports.export"), false);
  assert.equal(permissionGranted(["*"], "users.manage"), true);
});

test("reset tokens are random and only stable after hashing", () => {
  const first = createResetToken();
  const second = createResetToken();
  assert.notEqual(first, second);
  assert.equal(hashResetToken(first), hashResetToken(first));
  assert.notEqual(hashResetToken(first), first);
  assert.match(hashResetToken(first), /^[a-f0-9]{64}$/);
});

test("report worker exemption is exact and does not expose reports or descendants",()=>{
  assert.equal(isPublicPathname("/api/v1/reports/worker"),true);
  for(const path of ["/api/v1/reports","/api/v1/reports/builder","/api/v1/reports/history","/api/v1/reports/runs/x","/api/v1/reports/worker/child"])assert.equal(isPublicPathname(path),false);
});
