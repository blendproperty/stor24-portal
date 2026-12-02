import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSourceFile, isFunctionDeclaration, ScriptTarget, type FunctionDeclaration } from "typescript";
import {
  COMPLETED_MOVE_IN_CHARGE_DESCRIPTION,
  PENDING_MOVE_IN_CHARGE_DESCRIPTION,
} from "../src/lib/leasing-service.ts";

test("move-in charge wording distinguishes pending from completed leases", () => {
  assert.equal(PENDING_MOVE_IN_CHARGE_DESCRIPTION, "Move-in charge (pending lease signature)");
  assert.equal(COMPLETED_MOVE_IN_CHARGE_DESCRIPTION, "Move-in charge");
  assert.notEqual(PENDING_MOVE_IN_CHARGE_DESCRIPTION, COMPLETED_MOVE_IN_CHARGE_DESCRIPTION);
});

test("each lease signing path completes the pending move-in charge", () => {
  const service = createSourceFile(
    "leasing-service.ts",
    readFileSync(new URL("../src/lib/leasing-service.ts", import.meta.url), "utf8"),
    ScriptTarget.Latest,
  );
  const paths = [
    ["completeBlendSignEnvelope", /await completeMoveInCharge\(tx,\s*document\.tenancy\.accountId\);/],
    ["completeLeaseSigning", /await completeMoveInCharge\(tx,\s*tenancy\.accountId\);/],
    ["recordPaperAgreement", /await completeMoveInCharge\(tx,\s*tenancy\.accountId\);/],
  ] as const;

  for (const [name, accountUpdate] of paths) {
    const declaration = service.statements.find(
      (statement): statement is FunctionDeclaration => isFunctionDeclaration(statement) && statement.name?.text === name,
    );
    assert.ok(declaration?.body, name);
    assert.match(declaration.body.getText(service), accountUpdate, name);
  }
});
