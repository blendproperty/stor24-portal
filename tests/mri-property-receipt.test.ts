import assert from "node:assert/strict";
import test from "node:test";
import { verifyMriPropertyReceiptSetup } from "../src/lib/integrations/mri-provider";

const credentials = { login: "ci@example.invalid", password: "synthetic", databaseIdentifier: "ci-test" };
const otherTarget = { DatabaseName: "Blend", DatabaseIdentifier: "ci-primary" };
const testTarget = { DatabaseName: "BlendTest", DatabaseIdentifier: "ci-test" };
const property = { PropertyId: 114, PropertyCode: "474", OwnerEntityId: 12, CashBookId: 56, CloseAllAccounting: false };

function fixture(databases = [otherTarget, testTarget], propertyResponse = Response.json(property), codes = ["I015"], taxCode = "1") {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname.replace("/api", "");
    calls.push({ path, init: init! });
    switch (path) {
      case "/v2/Token":
        return Response.json({ access_token: "synthetic-token", token_type: "Bearer" });
      case "/v2/Access/GetDatabaseAccessList":
        return Response.json(databases);
      case "/v2/Properties/PropertyDetailsByCode/474":
        return propertyResponse;
      case "/v2/TransactionCodes/SearchTransactionCodes":
        return Response.json({ ResultCount: codes.length, ResultSet: codes.map(TransactionCode => ({ TransactionCode })) });
      case "/v2/TaxTypes/SearchTaxTypes":
        return Response.json({ ResultCount: 1, ResultSet: [{ TaxTypeCode: taxCode }] });
      default:
        throw new Error("Unexpected MRI operation");
    }
  };
  return { calls, fetcher };
}

test("checks the exact BlendTest property and code lookups with no financial write", async () => {
  const { calls, fetcher } = fixture();
  const result = await verifyMriPropertyReceiptSetup(credentials, fetcher);
  assert.deepEqual(result, { property: "found", cashBookReady: true, transactionCodeFound: true, taxCodeFound: true });
  assert.deepEqual(calls.map(call => call.path), [
    "/v2/Token",
    "/v2/Access/GetDatabaseAccessList",
    "/v2/Properties/PropertyDetailsByCode/474",
    "/v2/TransactionCodes/SearchTransactionCodes",
    "/v2/TaxTypes/SearchTaxTypes",
  ]);
  for (const { init } of calls.slice(2)) {
    assert.equal(new Headers(init.headers).get("DatabaseIdentifier"), "ci-test");
  }
  assert.equal(calls[2].init.method, "GET");
  assert.deepEqual(JSON.parse(String(calls[3].init.body)), {
    PageIndex: 0, PageSize: 20, PropertyId: 114, TransactionSource: 110, SearchTerm: "i015",
  });
  assert.deepEqual(JSON.parse(String(calls[4].init.body)), { PageIndex: 0, PageSize: 20, SearchTerm: "1" });
});

test("blocks property lookups when the exact BlendTest target cannot be established", async () => {
  for (const databases of [[otherTarget], [otherTarget, { ...testTarget, DatabaseIdentifier: "unexpected" }], [testTarget, testTarget]]) {
    const { calls, fetcher } = fixture(databases);
    await assert.rejects(verifyMriPropertyReceiptSetup(credentials, fetcher), /MRI_SANDBOX_TARGET/);
    assert.equal(calls.length, 2);
  }
});

test("withholds readiness when property, codes or cashbook do not match", async () => {
  const missing = fixture(undefined, new Response(null, { status: 404 }));
  assert.equal((await verifyMriPropertyReceiptSetup(credentials, missing.fetcher)).property, "unavailable");
  assert.equal(missing.calls.length, 3);

  const wrong = fixture(undefined, Response.json({ ...property, PropertyCode: "475" }));
  await assert.rejects(verifyMriPropertyReceiptSetup(credentials, wrong.fetcher), /MRI_RESPONSE_INVALID/);
  assert.equal(wrong.calls.length, 3);

  const closed = fixture(undefined, Response.json({ ...property, CloseAllAccounting: true }), ["i0150", "i015", "I015"], "10");
  assert.deepEqual(await verifyMriPropertyReceiptSetup(credentials, closed.fetcher), {
    property: "found", cashBookReady: false, transactionCodeFound: false, taxCodeFound: false,
  });
});
