import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { apiError } from "../src/lib/api";

test("unexpected exceptions never disclose their details in either API error field", async () => {
  for (const error of [new Error("synthetic database query failed at /private/path"), new Error("upstream FORBIDDEN details at /private/path"), { private: "synthetic" }]) {
    const response = apiError(error);
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.error.code, "INTERNAL_ERROR");
    assert.match(body.error.message, /Check the latest record/);
    assert.doesNotMatch(JSON.stringify(body), /private|synthetic|database|FORBIDDEN/);
  }
});

test("documented authorization and operational API error contracts remain available", async () => {
  for (const [code, status] of [["UNAUTHENTICATED",401],["FORBIDDEN",403],["FACILITY_FORBIDDEN",403],["FOLLOWUP_STAFF_FORBIDDEN",403],["PERSONAL_EXPORT_FORBIDDEN",403],["REPORT_SHARING_FORBIDDEN",403],["STAFF_EMAIL_FORBIDDEN",403],["STAFF_EMAIL_RECIPIENT_FORBIDDEN",403],["DEBICHECK_SECOND_TRANSPORT_FORBIDDEN",403],["NOT_FOUND",404],["CONFLICT",409],["UNIT_STRUCTURE_PROTECTED",409],["PRICE_GOVERNED_WORKFLOW_REQUIRED",409],["UAT_RESET_STOCK_REVIEW_REQUIRED",409],["UAT_RESET_SCOPE_CONFLICT",409],["MOVE_OUT_DATE_RESTRICTED",409],["MOVE_OUT_POLICY_REVIEW",409],["FLOOR_NOT_OPERATIONAL",409]] as const) {
    const response = apiError(new Error(code));
    assert.equal(response.status, status, code);
    assert.equal((await response.json()).error.code, code);
  }
});

test("shared errors describe recovery and only display recognised field labels", async () => {
  const result = z.object({ email: z.email(), privateKey: z.number() }).safeParse({ email: "secret", privateKey: "secret" });
  const response = apiError(result.error);
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.match(body.error.message, /email address/);
  assert.doesNotMatch(JSON.stringify(body), /secret|privateKey/);
  for (const [code, status] of [["INVALID_JSON", 400], ["MFA_REQUIRED", 403], ["CONFLICT", 409], ["NOT_FOUND", 404], ["UNAUTHENTICATED", 401], ["FACILITY_FORBIDDEN", 403]] as const) {
    const res = apiError(Error(code));
    assert.equal(res.status, status);
    const { error } = await res.json();
    assert.equal(error.code, code);
    assert.notEqual(error.message, code);
  }
});
