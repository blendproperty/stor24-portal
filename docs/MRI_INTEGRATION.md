# MRI Property Central integration — 21 September 2026

## Current boundary

## Storage rent receipt test — 10 December 2026

Use **Billing → MRI accounting → MRI sandbox testing → Storage rent receipt test**. The test uses property **474**, transaction code **i015** (Storage Rent), transaction type **22** (Property - Receipt), and tax code **1**. The fictional R115.00 receipt uses bank reference **STOR24-MRI-TEST-001** and remark **STOR24-TEST-001 Storage Rent**. The account number in the remark lets Finance trace a future reconciled receipt back to the STOR24 account. The sample amount is illustrative and carries no assumption about VAT calculation or settlement.

An organisation-wide MRI manager can run the BlendTest lookup using the saved sandbox connection. After fresh discovery confirms BlendTest, the check lists up to 100 accessible properties and requires one exact code 474 before looking up the property receipt transaction code and tax code. It displays the recorded property and owner status when available. Finance must confirm the default cashbook in MRI because this property list does not report it. MRI's documented transaction-source filter for that lookup is **110**. The transaction type remains **22**. A positive lookup establishes that the codes are visible. Finance still needs to verify the cashbook against the bank account and confirm the tax treatment for the receipt date.

Before testing an automated receipt, get MRI's supported operations and API-account permissions for receipt-line creation, posting and readback, including unique external references, duplicate detection and handling of ambiguous responses. The [v2 API specification](https://api.mdapropsys.com/api/swagger/docs/v1) documents batch-header creation without receipt lines and the separate supplier expense posting operation. The published [v1 help](https://api.mdapropsys.com/api/Help) documents special journals. Neither reference supplied the property receipt lifecycle needed for the automated push.

Separately, a licensed Finance user can rehearse the sample using MRI's native property receipting workflow in BlendTest once the property and cashbook are available and Finance approves the test period and tax treatment. Confirm the same amount and reference in the intended cashbook and bank reconciliation, confirm the classification in the tax report, and trace the remark back to the sample account. Record the MRI receipt/batch reference and have Finance confirm the handling of settlement aggregation, corrections and reversals before enabling any monthly submission. The native rehearsal would verify MRI behaviour only. The STOR24 screen provides a preview and lookup.

### Sandbox journal batch preparation — 13 October 2026

`/billing/mri/sandbox/mapping` stores independent test mappings, separate from primary finance rules. Taxable categories require explicit tax GL/code and journal side. `/billing/mri/sandbox/batches` saves bounded manual ZAR test sources and source-bound mapping snapshots while property and mapping setup is still pending. Fictional sample loading is an explicit staff action. Production tenant/ledger sources cannot be imported through this preparation contract.

The compiler uses integer cents and explicit included/additional/no-tax treatment. Unmapped categories, inconsistent tax, zero sources and unresolved reversals block the entire preview rather than returning a partial journal. Full reversals swap the original snapshot's debit/credit and tax directions; partial, cross-period and reversal-of-reversal cases remain blocked. Amounts are not inferred from account balances or treated as recognised income.

Draft → independent review → approval requires a closed month, exactly balanced nonzero totals and an unchanged independently approved sandbox mapping. Canonical snapshot hashes survive JSON key ordering and reject content tampering. One batch per organisation/month prevents duplicate active periods; submitted source references are permanently reserved to that period even after reopening/voiding. Contributors and submitters cannot approve; approved and void snapshots cannot be edited. Pending review can reopen for corrections, with history retained in atomic audits. Changing mappings blocks approval/download of prior snapshots.

An approved review CSV binds to the batch revision and includes the snapshot hash and debit/credit controls. It is audited through existing data protection and **is not an MRI import**. Generic configuration routes cannot read or overwrite MRI-controlled profiles or replace primary/sandbox connections; use the dedicated workflows. No schema migration, provider financial request, ledger/payment update or outbox replay is introduced.

This is internal sandbox preparation. Dedicated property/entity, actual finance decisions, provider import/lookup contract, durable submission/reconciliation states and UAT remain open. The strict initial lane permits full same-snapshot reversals only, one immutable approved/void batch per period and positive two-decimal sources; more advanced correction/version workflows need a separate reviewed contract before real journaling.

### Built-in sandbox testing — 13 October 2026

`/billing/mri/sandbox`, linked from MRI accounting, prepares a separate `MRI_SANDBOX` connection from the existing encrypted API account and its exact discovered **BlendTest** target. Primary **Blend** settings are not replaced. Credentials/identifier are re-encrypted separately; no secret or target identifier is returned to the browser. Sandbox controls accept only prepare/check actions, not arbitrary target URLs, database identifiers, environment changes or financial submissions. Organisation-wide `mri.view`/`mri.manage`, same-origin checks, small request bounds, revision checks, rate limits and atomic audit protect the flow.

Run sandbox check uses the actual MRI adapter: OAuth sign-in, current database discovery and a bounded property read. Discovery must match one exact BlendTest identifier before reading properties. A shared primary target, changed settings during a check, missing/ambiguous/changed provider discovery or failed network/authentication cannot inherit successful check evidence. Failure clears current authentication/read proof; primary configuration changes to the test target suppress old sandbox-isolation proof.

**Actual provider verification:** with Brett's confirmation to use the stored test account, a controlled server-side read-only check at **2026-10-13T07:47:47.945Z** authenticated and read **BlendTest**, confirmed its identifier differs from saved Blend, and returned **zero accessible properties**. No credentials, token, identifier or property data were printed, no settings changed, and no MRI financial transaction was submitted. This verifies the provider connection, not deployment of the new app route or journal acceptance.

**Current blocker:** create/assign the dedicated test property and entity and obtain finance test GL/tax/basis decisions. The older journal import/readback contract, balanced batches, duplicate/reversal controls and authorised reconciliation still need implementation and acceptance. The sandbox screen makes this boundary visible. Shared mapping proposals are not sandbox journal approval. A local fixture/simulator is not substituted for MRI.

`/billing/mri` provides encrypted connection settings, documented v2 OAuth authentication, optional database discovery, a bounded read-only property query and monthly STOR24 ledger review. **Journal posting is not implemented or enabled.** Saving credentials, successful authentication or a source review cannot authorise posting. Provider authentication/database read must be tested live separately from the isolated adapter tests.

The approved direction from the August correspondence is consolidated journals to a dedicated Property Central property/entity. STOR24 retains tenant, unit, payment and arrears detail. A per-payment outbox record is not a consolidated journal and must never be replayed as one.

## Provider evidence inspected

- MRI's 16 September API-user activation email confirms an API-only account; normal Property Central Web sign-in is not supported for it.
- Yoliswa's 16 September “Blend api” secure share is accessible and supplies credentials. No password, reset token or secure-share URL belongs in source control, audit payloads or release notes.
- Mark selected **Blend** on 16 September. This does not establish an authorised test database or its required identifier. The credential share and messages inspected did not supply that identifier.
- Lorenzo's 20 August “Your IT project” correspondence specifies consolidated movements/balances, a dedicated property linked to an entity, preconfigured transaction/GL codes and testing first. Client staff must create the property/data; MRI does not do this for the client. Muhammad Ismail is the allocated consultant per the provisioning correspondence.
- The attached MRI integration questionnaire gives examples of v2 batch/transaction operations but does **not** define API-user authentication, consolidated journal request/response schemas or duplicate/reconciliation behaviour. Its tenant-charge example is not a journal contract.
- The public [Property Central Web application](https://managerweb.mdapropsys.com) publishes `https://api.mdapropsys.com/api` as its API base. On 21 September the base and host root returned HTTP 503 from both the workstation and the production VPS. The actual `v2/Access/GetDatabaseAccessList` route, discovered in that same public client, returned HTTP 401 from both hosts. The API is reachable and requires authentication; the root 503 does not establish an outage. Those unauthenticated probes sent no credentials. Subsequent documented OAuth verification is described below.

## Official API contract located later in this run

- [MRI v2 Swagger](https://api.mdapropsys.com/api/swagger/ui/index) and its [machine-readable specification](https://api.mdapropsys.com/api/swagger/docs/v1) are available under `/api`. The specification's internal `version: v1` is its document version; its title and endpoint paths explicitly describe **Web API v2**.
- Authentication is OAuth password grant at `POST /api/v2/Token`, followed by a Bearer token and `DatabaseIdentifier` request header. The implementation sends a form-encoded grant and never stores or returns the access token.
- `GET /api/v2/Access/GetDatabaseAccessList` is present in MRI's official Web client, but absent from the pre-approved Swagger list. An API-only account may not be permitted to use it. Discovery failure does not imply the credentials failed, and does not invent a database identifier. Returned identifiers are encrypted at rest; the UI receives opaque selection keys and names.
- `POST /api/v2/Properties/SearchProperties` is a documented read operation. The check requests page zero with one record, validates the response and returns only the count. No property detail is persisted or returned to the browser. Successful read access is not proof of the intended finance property, test status or journal permissions.
- [Special journals import](https://api.mdapropsys.com/api/Help/Api/POST-v1-BatchesSpecialJournalsImport-Save) is documented in the **older v1 API**, whose general reference describes API-key Basic authentication. It creates a batch and returns a BatchNo. This operation is absent from the v2 pre-approved endpoint list. Do not apply the v2 token to it or assume an imported batch is a posted/reconciled journal. MRI must confirm compatibility/access and the intended journal operation.
- A subsequent controlled diagnostic from the production server authenticated successfully (HTTP200/Bearer token) with the activation email and supplied password; the short username had returned HTTP400 invalid_grant. Read-only discovery returned Blend and BlendTest with identifiers. Tokens and identifiers were not printed. Store/use the activation email for this account. App-route verification is tracked separately in PROJECT_CONTEXT.md.
- The Swagger browser form did not produce a verified sign-in result. Its legacy UI also logged a missing-input JavaScript error. The server-side connection check provides a controlled, tested alternative using the published contract.

## Workspace layout

The MRI accounting screen presents the saved connection and last-check result first. Connection settings opens the encrypted settings form; manual identifier entry is inside that form. Review movements loads the selected month. Exclusions and audit evidence expand beneath the source table. Journal readiness remains visible separately, with posting off. Changing settings still invalidates prior connection proof; opening or closing settings never calls MRI.

## Preparation behaviour

- Explicit `mri.view` and `mri.manage` permissions require organisation-wide scope. No role grants are changed by this release.
- Settings use the existing AES-GCM secret vault and `INTEGRATION_CONFIG_ENCRYPTION_KEY`. Login, password and database identifier are write-only, encrypted at rest, and absent from readback/audit. A deterministic organisation connection identity plus serializable saves prevents duplicate initial configurations. Stale edits are rejected. Unexpected or duplicate legacy configurations are held for review.
- Database label/environment are operator declarations, not provider verification. Changing either clears the old database identifier unless a replacement is supplied. Credential changes reset success/health evidence; there is no enable-posting field or arbitrary remote endpoint. Checks use fixed MRI HTTPS endpoints, disallow redirects, limit response size/time and never retry automatically. At most three manual checks per organisation per five minutes are permitted. Safe result/audit updates recheck the exact saved revision after network calls; credentials changed during a request cannot inherit its success. Provider diagnostics are not echoed.
- Monthly review uses South African calendar-month boundaries and an organisation-scoped, consistent database snapshot. Maximum 10,000 source rows; exceeding it fails rather than silently truncating. The month may still be open. Rows are grouped by current tenancy store and entry type, with amounts/tax shown exactly as stored, without an assumed debit/credit or gross/net convention.
- Any test-payment history or non-ZAR payment quarantines the entire account for this preliminary review. This is deliberately conservative and does not repair historical records. Unassigned stores are visible. Current tenancy store is not a historical accounting mapping.
- Included movements still require account-balance, receipt provenance, period, correction, tax and mapping checks. This is not a balance sheet, income statement, approved revenue total, complete finance export or eligible-posting list. Merchandise, settlement fees/payouts and other non-ledger sources are not added. Late changes require a fresh review.
- The response contains aggregate rows, a source fingerprint and generation time; no tenant names, descriptions or credentials. It is not a persisted, independently approved batch. The historical payment outbox is counted but untouched and never sent.

## Required next implementation

1. Production-server authentication, discovery and a bounded property read against Blend were verified on 21 September, all HTTP200. The API account sees zero properties. The signed-in owner saved the discovered Blend selection and the deployed app verified sign-in and property read at 14:31:23 SAST; both success states persisted after reload. Confirm the intended finance property and its assignment before financial use.
2. Obtain explicit test-database access/authority. Do not treat Blend as a test database or create example transactions in it.
3. Finance/MRI confirm the dedicated property/entity, GL and transaction codes, tax/deposit treatment, opening balances, timing, currencies and period controls. Define completeness across tenancy ledger, merchandise, fees and adjustments.
4. Implement the documented journal contract with balanced, immutable source snapshots; mapping versions; independent approval; unique source/batch identity; and a durable submission state machine.
5. Verify provider duplicate/idempotency and lookup semantics. Ambiguous outcomes must stop for reconciliation instead of blindly retrying. Prove correction/reversal handling and provider readback against ledger/control totals.
6. Reconcile an authorised test batch in MRI, then complete finance UAT, support ownership, training and explicit live activation. Prior payment, historical-data, legal, physical-access and launch gates remain open.

## Validation

`tests/mri.test.ts`, `tests/mri-provider.test.ts`, `tests/integration/mri.test.ts` and `scripts/test-mri.mjs` cover connection and preparation behaviour with invented isolated fixtures. They cannot establish successful MRI authentication, accepted journals or end-to-end accounting reconciliation. See canonical `PROJECT_CONTEXT.md` for commit, CI, merge, deployment, configuration and production evidence separately.

## Questions for the allocated MRI consultant and finance owner

Muhammad Ismail is the allocated MRI consultant; correspondence includes 20 non-billable consultancy hours and one business day's scheduling notice. This document is a handoff record, not a sent meeting request.

- Which consolidated GL/special-journal import and posting operations are enabled for this API-only v2 account? If the v1 import is required, provide its supported authentication and confirm whether it only creates an unposted batch.
- Which supported read operation retrieves a submitted batch by our unique external reference after a timeout, and which operation verifies its final posting status and totals? Confirm duplicate rejection, reversal/correction and closed-period behaviour.
- Confirm authority to create and reverse an identified test batch in BlendTest, plus the dedicated STOR24 property/entity and approved GL, transaction, tax and deposit mappings. Access to a database alone does not provide these accounting decisions.
- Finance must identify included source types and opening balances, approve the balancing rules and nominate an independent reviewer and reconciliation owner before live posting can be activated.
# Finance mapping review controls — 13 October 2026

`/billing/mri/mapping`, linked from MRI accounting, adds local finance-owned setup and review. No GL codes, property/entity identifiers, accounting basis or tax decisions are assumed. Drafts record source coverage and category-specific debit/credit accounts, tax treatment, tax GL/code and classification/sign/reversal rationale. All six movement types must be covered before review, but these rules do not yet classify ledger entries or compile journals.

Organisation-wide `mri.view` allows inspection and a mapping review CSV; `mri.manage` allows draft/save/submit/approval. Approval must come from someone who has neither edited nor submitted the mapping and requires a finance reference. Revision checks and serializable transactions prevent silent concurrent overwrites. Editing clears approval, and mapping changes and full version evidence are audited atomically. Deterministic organisation-owned ConfigurationProfile records require no schema migration; unknown versions or duplicate configurations fail closed.

The CSV is an audited, private finance **mapping review document**, not an approved MRI journal or certified provider import. Formula-like fields are escaped for spreadsheet review. Mapping approval does not validate MRI codes, authorise financial batches, enable posting or resolve the v1/v2 provider contract. All existing finance, provider, data and reconciliation gates below remain open. See `docs/SITELINK_GAP_ROLLOUT.md` for the sequence and `PROJECT_CONTEXT.md` for dated validation/promotion evidence.
