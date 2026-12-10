import assert from "node:assert/strict";
import test from "node:test";
import { verifyMriPropertyReceiptSetup } from "../src/lib/integrations/mri-provider";

const credentials = { login: "ci@example.invalid", password: "synthetic", databaseIdentifier: "ci-test" };
const otherTarget = { DatabaseName: "Blend", DatabaseIdentifier: "ci-primary" };
const testTarget = { DatabaseName: "BlendTest", DatabaseIdentifier: "ci-test" };
const property = { PropertyId: 114, PropertyCode: "474", OwnerEntityId: 12, PropertyClosed: false, OwnerClosed: false };

function page(ResultSet: unknown[], ResultCount = ResultSet.length) {
  return { ResultCount, ResultSet };
}

function fixture(databases = [otherTarget, testTarget], propertyPages = [page([property])], codes = ["I015"], taxCode = "1") {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname.replace("/api", "");
    calls.push({ path, init: init! });
    switch (path) {
      case "/v2/Token":
        return Response.json({ access_token: "synthetic-token", token_type: "Bearer" });
      case "/v2/Access/GetDatabaseAccessList":
        return Response.json(databases);
      case "/v2/Properties/SearchProperties":
        return Response.json(propertyPages[JSON.parse(String(init!.body)).PageIndex]);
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
  assert.deepEqual(result, { property: "found", propertyOwnerAndOpen: true, transactionCodeFound: true, taxCodeFound: true });
  assert.deepEqual(calls.map(call => call.path), [
    "/v2/Token",
    "/v2/Access/GetDatabaseAccessList",
    "/v2/Properties/SearchProperties",
    "/v2/TransactionCodes/SearchTransactionCodes",
    "/v2/TaxTypes/SearchTaxTypes",
  ]);
  for (const { init } of calls.slice(2)) {
    assert.equal(new Headers(init.headers).get("DatabaseIdentifier"), "ci-test");
  }
  assert.equal(calls[2].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[2].init.body)), { PageIndex: 0, PageSize: 20 });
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

test("withholds readiness when property visibility, codes or accounting status cannot be verified", async () => {
  const missing = fixture(undefined, [page([])]);
  assert.equal((await verifyMriPropertyReceiptSetup(credentials, missing.fetcher)).property, "unavailable");
  assert.equal(missing.calls.length, 3);

  const wrong = fixture(undefined, [page([{ ...property, PropertyCode: "475" }])]);
  assert.equal((await verifyMriPropertyReceiptSetup(credentials, wrong.fetcher)).property, "unavailable");
  assert.equal(wrong.calls.length, 3);

  const closed = fixture(undefined, [page([{ ...property, PropertyClosed: true }])], ["i0150", "i015", "I015"], "10");
  assert.deepEqual(await verifyMriPropertyReceiptSetup(credentials, closed.fetcher), {
    property: "found", propertyOwnerAndOpen: false, transactionCodeFound: false, taxCodeFound: false,
  });
});


test("checks each bounded page before using the unique exact property match", async () => {
  const otherProperties = Array.from({ length: 20 }, (_, i) => ({ PropertyId: i + 1, PropertyCode: String(500 + i) }));
  const { fetcher, calls } = fixture(undefined, [page(otherProperties, 21), page([property], 21)]);
  assert.equal((await verifyMriPropertyReceiptSetup(credentials, fetcher)).property, "found");
  assert.deepEqual(calls.slice(2, 4).map(({ init }) => JSON.parse(String(init.body))), [
    { PageIndex: 0, PageSize: 20 }, { PageIndex: 1, PageSize: 20 },
  ]);
  assert.equal(JSON.parse(String(calls[4].init.body)).PropertyId, property.PropertyId);
});

test("blocks truncated, unstable or ambiguous property lists before reading codes", async () => {
  const fullPage = Array.from({ length: 20 }, (_, i) => ({ PropertyId: i + 1, PropertyCode: String(500 + i) }));
  for (const [pages, error] of [
    [[page([property], 101)], /MRI_PROPERTY_LIST_LIMIT/],
    [[page([property], 2)], /MRI_RESPONSE_INVALID/],
    [[page(fullPage, 21), page([property], 22)], /MRI_RESPONSE_INVALID/],
    [[page([property, { ...property, PropertyId: 115 }])], /MRI_PROPERTY_AMBIGUOUS/],
  ] as const) {
    const { fetcher, calls } = fixture(undefined, [...pages]);
    await assert.rejects(verifyMriPropertyReceiptSetup(credentials, fetcher), error);
    assert.ok(calls.every(({ path }) => !path.includes("SearchTransactionCodes") && !path.includes("SearchTaxTypes")));
  }
});
