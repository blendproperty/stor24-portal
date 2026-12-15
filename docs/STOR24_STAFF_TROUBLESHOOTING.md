# STOR24 staff troubleshooting handbook

Internal staff reference. 11 December 2026. Workflow baseline 6f599739096379d3cfc632de041389d66628726a.

Open the [interactive troubleshooting course](STOR24_STAFF_TRAINING.html) in a browser for diagrams, knowledge checks and printable lessons. The [complete operations training](STOR24_OPERATIONS_TRAINING.html) covers routine workflows across the staff platform, public booking and My STOR24.

Start by checking the exact store, unit and record. If a write or send may have happened, check saved history before trying again.

## Reservations and unit holds

Start in Reservations & holds. Match the store, customer and unit before changing anything.

**What does the refreshed row show?**
- Active → check agreement
- Converted → open linked move-in or tenancy
- Cancelled or expired → verify inventory

### “This reservation could not be cancelled.”

**Do this.** Select **Refresh reservations** once and check the store, unit and status. If still **Active**, open that row’s **Move in** to check whether a signed agreement is on file. For an eligible signed booking, use **Cancel before key handover** only if keys were never handed over. For an unsigned hold that still refuses cancellation, send the error and reference to your manager.

**Check.** The exact booking shows **Cancelled**, or the current blocker is recorded for follow-up. Check **Units & rates** separately before offering the unit.

### The row disappeared or the unit is still reserved

**Do this.** Change the status filter to find a converted, cancelled or expired record. If it is a **Move-in draft**, use **Review or cancel draft**. If occupancy or another hold protects the unit, check the linked record with the facility manager.

**Check.** Booking history and inventory agree. A cancelled reservation alone does not make a unit available.

### Extend or Expire is missing or rejected

**Do this.** **Extend** an active hold to a later future expiry and give a reason. **Expire** is for an overdue active hold. If the booking is signed, review it from **Move in**. Check the expiry in South African time.

**Check.** The refreshed row shows the intended date or status.

**Keep in mind.** Opening **Move in** opens the record. Key handover requires a separate confirmation.

Workflow references [Reservations screen](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/components/reservations-workspace.tsx), [Reservation rules](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/leasing-service.ts)

## Enquiries, customers and walk-ins

Use the same enquiry or booking when a customer returns, calls again or changes channels.

**Can you find the existing record?**
- Yes → continue it
- Unsure → compare reference, store and unit
- No → check filters before creating

### Lead or customer is missing

**Do this.** Check store scope, stage filters and the saved contact details. Search before creating a second record. If you lack the store or record access, ask your manager.

**Check.** The original record is found, or the manager confirms that a new record is needed.

### Two similar enquiries or profiles appear

**Do this.** Compare unit, booking, tenancy and contact links. Keep the record that owns the live booking or tenancy intact. Use the approved **Lost** reason workflow only for a verified redundant enquiry. Escalate ambiguous profiles and balances.

**Check.** The real tenancy and account remain unchanged. The duplicate enquiry has a clear reason if closed.

### Walk-in tablet stalled or a booking reference never appeared

**Do this.** Check the store and resume the existing booking where possible. Look it up in **Reservations & holds** before restarting. Clear the previous customer’s session between visits. Escalate if payment or signature may have been submitted.

**Check.** Staff can open the saved booking for the correct customer and unit. Payment and signing are verified separately.

**Keep in mind.** Never practise with a real customer’s booking, identity, signature or cash. Use the separate training path.

Workflow references [Guided help catalog](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help-catalog.ts), [Reservation and move-in guidance](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts)

## Cancelling a signed booking or draft

Choose the route based on what was signed and whether the keys actually changed hands.

**Were keys handed over?**
- Yes or unsure → facility manager
- No, signed → Move in
- No, unsigned draft → Review or cancel draft

### Signed agreement and the customer is no longer proceeding

**Do this.** On the exact booking’s **Move in** page, expand **Cancel before key handover**. Enter the real reason. Confirm keys were never handed over only if you know that is true.

**Check.** The booking is cancelled and the signed agreement and ledger history are retained. Check the unit’s actual availability.

### **Move-in draft** is unused

**Do this.** In **Reservations & holds**, open **Review or cancel draft** for that draft. An eligible unpaid unsigned draft can close before keys. If the signing service cannot confirm closure, or payment, invoice or adjustment evidence blocks it, stop and escalate.

**Check.** The exact draft is closed and any eligible provisional charge reversal is visible in history.

### Paid booking, open adjustment, mandate concern or keys already handed over

**Do this.** Route money and mandates to Finance. If keys were handed over, ask the manager to use or review the applicable move-out or correction workflow.

**Check.** The responsible person confirms next steps against the saved booking, account and actual handover.

**Keep in mind.** Cancellation does not send a refund. A historical signed agreement should remain on file.

Workflow references [Cancellation form](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/components/cancel-before-handover-form.tsx), [Cancellation eligibility](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/cancel-before-handover.ts), [Draft release and validation history](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Agreement signing and paper uploads

Start from the correct booking and establish what has been signed before preparing anything new.

**Is there an agreement on file?**
- Digitally signed → view original
- Signed paper → attach to exact record
- Pending or unclear → review signing status

### Signature link was opened but staff still see Pending

**Do this.** Check the existing agreement or BlendSign status and signer progress. Opening the link alone does not sign. If a final signed copy is present, use **View signed agreement** or the saved tenant document. Escalate if signing is complete in one system and pending in the other.

**Check.** You can open the saved final agreement tied to the correct booking or tenancy.

### Scanner PDF upload fails or shows the wrong document

**Do this.** Open the scan yourself and check every page, signature and unit. Save a complete, readable PDF and use the paper lease workflow on the correct draft. If the upload timed out, check **Tenants → Documents** or the draft before uploading again.

**Check.** The right signed file opens from the correct record, and the original evidence remains available.

### Signed agreement has the wrong unit, terms or customer

**Do this.** Stop handover. Ask your manager to review the original agreement and the approved correction route. Involve Finance if charges or a receipt exist.

**Check.** The authorised decision and corrected evidence are on record before handover.

**Keep in mind.** Do not replace a signed agreement to clear a screen or disguise a mismatch.

Workflow references [Signed agreement guidance](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts), [Paper uploads and saved documents](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Move in and key handover

Use **Move in** on the exact reservation so the correct customer and unit carry forward.

**Which requirement is outstanding?**
- Agreement / identity → review evidence
- Money / date → reconcile
- Photo / keys → check readiness

### Confirm move-in / key handover is disabled

**Do this.** Read each displayed blocker. Review the original lease, agreed date, verified payment, identity and required photo. Route issues to the authorised reviewer. Check that the selected unit matches the physical unit.

**Check.** All applicable checks are satisfied and the physical handover can proceed.

### Keys were already handed over but the system still shows a draft

**Do this.** Tell the facility manager the actual date and the evidence. Use the retrospective route only if it is available and the record is eligible. A signed historical paper lease has a separate path. Special digital staff-use cases need their own approvals.

**Check.** The real handover date and audit timestamp are visible. Photo or access can remain pending separately.

### The save spun, timed out or returned to the previous screen

**Do this.** Reopen the same booking and check the tenancy, occupancy and audit before retrying. If the outcome is unclear, escalate with the reference and timestamp.

**Check.** The saved tenancy and occupancy show the true outcome. Only one handover is recorded.

**Keep in mind.** Confirm **key handover** only when it actually happens. Use **Start training** for rehearsal.

Workflow references [Move-in checks](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts), [Booking entry paths](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/app/operations/move-in/page.tsx), [Retrospective and special-case evidence](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Payment missing, duplicated or misallocated

Compare actual cash evidence with the correct account before recording or correcting anything.

**What does the account history show?**
- No entry → verify funds
- One matching entry → leave it
- Duplicate or wrong account → Finance

### Customer paid by card or EFT but the screen says unpaid

**Do this.** Confirm the actual card terminal receipt or verified bank evidence, then search the account for the reference, date and amount. Authorised staff record the receipt once through the approved route using the actual method and date. A card receipt can coexist with EFT as the future rent method.

**Check.** Account history shows one confirmed receipt and the expected balance.

### A receipt appears twice

**Do this.** Preserve both records. Send Finance the original receipt evidence and both record references. Ask Finance to review a controlled reversal against the duplicate and read back the remaining valid receipt.

**Check.** The duplicate is corrected through retained history and the balance reconciles.

### Payment is on the wrong account or no matching record can be found

**Do this.** Ask Finance to use **Correct a receipt allocation** for an eligible allocation case or the approved unidentified-receipt workflow for unmatched bank evidence. A pending provider event or a customer proof screenshot needs verification first.

**Check.** Finance can trace one cash event to the correct account and its saved correction or receipt.

**Keep in mind.** No second receipt to work around a timeout. A mandate, sandbox payment or provider acknowledgement does not prove funds received.

Workflow references [Training and live correction boundaries](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/RECEIPT_CORRECTION_TRAINING.md), [Receipt and settlement workflows](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help-catalog.ts), [Manual EFT and card reconciliation](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Invoice, statement or balance is wrong

Open the correct tenancy and account. Keep charge, receipt, issued document and delivery status separate.

**What is missing?**
- Charge → Finance review
- Issued document → check Documents
- Delivery → check history

### Move-in invoice does not appear

**Do this.** Check whether the initial charge is posted and the invoice is already issued. If eligible and authorised, open **Tenants → Documents → Email move-in invoice** for a manual send. If charge lines, amount, tax or dates disagree with the agreement, stop and ask Finance.

**Check.** The right invoice is retained and its delivery outcome can be checked separately.

### Balance or statement looks wrong

**Do this.** Compare signed terms and dates with posted charges, actual receipts and adjustments. Capture the exact inconsistent line. Use Finance review for adjustments, refunds and billing changes.

**Check.** A freshly read statement reconciles to the authorised ledger outcome.

### Draft document or bulk billing is held

**Do this.** Keep generated drafts internal. Confirm the current go-live or send authority with Finance before any production run or batch.

**Check.** A record is issued only under the approved process. A draft preview remains a draft.

**Keep in mind.** A receipt and an invoice record different things. Missing email does not justify creating a second invoice.

Workflow references [Billing controls](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/MONTHLY_BILLING.md), [Manual move-in invoice and current billing gates](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Netcash, DebiCheck and MRI

Provider responses, cash settlement and ledger posting are separate checkpoints. Finance owns the next decision.

**What evidence is available?**
- Test / sandbox → keep isolated
- Pending / unknown → inspect history
- Settled → reconcile matching cash

### Netcash status is unknown, pending or timed out

**Do this.** Open the saved attempt and capture its reference. Ask Finance to check the original provider record and settlement. Leave any uncertain attempt in review.

**Check.** Finance reconciles the original attempt or records why it remains unresolved.

### DebiCheck mandate or bank authentication appears approved

**Do this.** Check retained authentication history. Look for separate collection and settlement evidence before treating rent as paid. Escalate expired consent, a rejected request or missing evidence.

**Check.** The mandate outcome, collection and confirmed cash each have their own evidence.

### MRI sandbox check is blocked or shows no test property

**Do this.** Save the time and result. Finance or the authorised MRI manager checks the separate test database, the exact property assignment and agreed codes with the provider. Keep production exports and settings unchanged.

**Check.** The authorised owner has exact test readback. Mapping, journal acceptance and reconciliation are separate gates.

**Keep in mind.** Never replay an uncertain payment, refund or bank-authentication attempt to see if it works.

Workflow references [Netcash request controls](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/NETCASH_PAYMENT_REQUESTS.md), [DebiCheck and MRI guidance](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help-catalog.ts), [MRI evidence and open provider gates](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Identity, access photos and permissions

Keep identity review, access-photo approval and physical entry separate.

**What stage does the screen show?**
- Missing → capture or request
- Submitted → authorised review
- Approved → check HikCentral

### ID or access photo is missing

**Do this.** Check the correct booking and whether the photo was captured in that Counter visit. Use the displayed capture option or **Email photo link** for an eligible tenant. Check the saved recipient and customer consent.

**Check.** The document or photo is attached to the exact booking or tenant and awaits the appropriate review.

### Photo link expired, used or photo rejected

**Do this.** Check whether a valid submission already exists. Follow the replacement option shown by the workflow if a fresh photo is required. Keep the customer’s ID and photo inside the approved system.

**Check.** The current submission is available and the review outcome is saved.

### **Review ID** or **Send to HikCentral** is missing

**Do this.** Check the right customer, stage and store. Ask an authorised reviewer or administrator to verify your store-scoped permission and the current release.

**Check.** The assigned reviewer can act on the correct record. No broad permissions are granted as a workaround.

**Keep in mind.** Keep identity images and access photo URLs out of chat, screenshots and incident exports.

Workflow references [Identity and face review](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts), [Provider handoff and access controls](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/HIKCENTRAL_BIOMETRIC_ACCESS.md), [Photo email and delivery evidence](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## HikCentral, reader or door is failing

Start by checking whether one person, one reader or the whole facility is affected.

**What works and what fails?**
- One person → review their access
- One reader → log device and time
- Many users → urgent site escalation

### Photo approved but HikCentral is pending or failed

**Do this.** Open **Facial access**. Check the correct person and facility, review the recorded send outcome and involve the authorised integration operator. An unresolved attempt requires investigation before another send.

**Check.** The provider acceptance status is recorded. Confirm actual entry separately.

### HikCentral accepted the photo but the person cannot enter

**Do this.** Check that the person, active access period and facility match. Record the reader or door, time and exact result. Ask the facility manager and authorised access operator for a supervised test.

**Check.** One supervised physical test confirms the actual access outcome, or the incident remains open.

### Access must end or a move-out is complete

**Do this.** Follow the authorised revocation workflow and review the operator/provider result. Escalate immediately if a former tenant can still enter or an emergency exit is affected.

**Check.** The scope and effective revocation are confirmed and a supervised check is recorded where applicable.

**Keep in mind.** Follow the facility’s emergency or security procedure if there is an immediate safety concern. Do not bypass a reader or hold a secure door open.

Workflow references [HikCentral access workflow](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/HIKCENTRAL_BIOMETRIC_ACCESS.md), [Operator and verification controls](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/FACIAL_ACCESS_RELEASE.md)

## My STOR24 and tenant communications

Use the saved contact details and authorised tenant record. Confirm the result for each channel.

**What kind of problem is it?**
- Invitation → check delivery
- Sign-in code → check saved email
- File missing → check issued document

### Invitation did not arrive or WhatsApp is disabled

**Do this.** Use **Tenants → Documents → Send to tenant** where available. Verify the saved destination and inspect the individual channel outcomes. WhatsApp requires eligibility and opt-in. If one channel worked, check history before retrying the other.

**Check.** You know which channel was attempted and which reached the recipient, if delivery evidence is available.

### Tenant cannot sign in or receive the code

**Do this.** Use the saved email for the tenant’s account and the **My STOR24** sign-in flow. Ask the tenant to check junk mail and use the latest code privately. Check eligibility and the saved email with authorised staff if the issue persists.

**Check.** The tenant signs in and opens their own account without giving staff their code.

### Signed agreement, invoice or statement is missing

**Do this.** In staff **Tenants → Documents**, check the selected account and unit, saved signed lease and issued documents. Confirm the tenant is viewing the same account. Staff-only drafts are not customer documents.

**Check.** The eligible document opens for the correct account, or an unresolved access or issue state is recorded.

**Keep in mind.** Provider acceptance says the provider took the message. Check delivery receipts or ask the tenant to confirm receipt when needed.

Workflow references [Invitation, document and live verification evidence](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Move out and unit release

Match the current tenancy, actual departure and physical unit before releasing inventory.

**Is move-out complete?**
- Notice only → keep occupied
- Departed → complete approved checks
- Unit still blocked → review dependencies

### Notice date rejected or there is a balance dispute

**Do this.** Check the saved notice and effective dates with the manager. Read any date restriction. Send disputes, deposits and final balances to Finance. Keep the current state while unresolved.

**Check.** The permitted date and Finance decision are recorded.

### Move-out is recorded but the unit cannot be rented

**Do this.** Check actual surrender, keys, inspection, status and any competing hold, occupancy, maintenance or access task. Ask the facility manager to resolve the remaining blocker.

**Check.** Inventory and physical inspection agree that the unit is available before it is offered.

### Deposit refund or door access still outstanding

**Do this.** Ask Finance to review the refund using the original account and evidence. Ask the authorised access operator to confirm the separate revocation.

**Check.** The financial decision and access outcome are each traceable.

**Keep in mind.** Use the move-out workflow after handover. Keep original tenancy and audit history.

Workflow references [Move-out actions and checks](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/app/actions/leasing.ts), [Occupancy and inventory rules](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/leasing-service.ts)

## Units, job cards, inspections and padlocks

Separate the physical finding from the saved inventory label. Record both before making a change.

**What does the site check show?**
- Map mismatch → verify unit
- Repair needed → job card
- Count mismatch → record discrepancy

### Unit map, door number and inventory disagree

**Do this.** Check the store, floor and physical unit. If a unit has an active booking or occupancy, have the facility manager review protected inventory and source mapping.

**Check.** The manager has verified the map and label against the same unit and operational record.

### Repair is marked done but the fault remains

**Do this.** Reopen the same job card, review the reported work and ask the assigned reviewer to return or update the job based on an inspection. Keep evidence on that card.

**Check.** The inspection result is saved against the original job.

### Padlock count or checklist does not match

**Do this.** Recount the exact unit or date, record what was observed and why it differs, and submit to the independent reviewer. Keep physical access and collections actions separate.

**Check.** The assigned manager signs off or returns the item. Unresolved repairs remain visible.

**Keep in mind.** A checklist or contractor update does not approve access, a lock change or spending.

Workflow references [Midpoint job cards](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts), [Operational checklists and padlocks](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help-catalog.ts)

## Sign-in, store access and interrupted saves

If a save may have happened, check the saved record before any retry.

**How wide is the issue?**
- Your sign-in only → recover account
- One screen / store → check scope
- Several staff → report outage

### Cannot sign in or the authenticator is unavailable

**Do this.** Confirm you are in staff sign-in and use your own account. Use your own recovery code privately if you have one. If recovery fails, ask the administrator for the approved account recovery path.

**Check.** You can sign in with your own credentials and confirm the expected store.

### A button or store is missing

**Do this.** Check the facility filter, record state and your own role. Ask the store manager to verify the specific permission needed. Do not share accounts.

**Check.** Your authorised action and store are correct, or the task is handed to an authorised colleague.

### Page went offline during a save

**Do this.** Reconnect, reload the same record, and check the booking, payment, document or delivery history. If an offline item is queued, review its status before recreating it.

**Check.** One saved outcome is visible, or the incident contains the original request and time.

**Keep in mind.** Never share a password, authenticator or recovery code, customer sign-in code, or login session.

Workflow references [Access and account security](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts), [Offline capability information](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/app/offline-readiness/page.tsx)

## Reports, exports and platform incidents

Verify the source record before telling someone that a report, send or system status is wrong.

**What is affected?**
- One report → verify filters
- Blocked export → keep request reference
- Several screens → owner checks health

### Counts, arrears or results differ

**Do this.** Match store scope, date range and South African time. Check a source row, the type of date shown, and whether one view includes drafts, cancelled records or multiple units.

**Check.** The report filters and source evidence explain the difference, or the unresolved example is documented.

### Report export is blocked

**Do this.** Keep the request reference. Ask an authorised administrator to review its policy and audit outcome. Avoid workarounds that expose the same data.

**Check.** The export proceeds under authorised controls, or the policy decision remains recorded.

### Multiple users cannot work or records are unavailable

**Do this.** Establish scope without running writes. Report to the owner. **Settings → Troubleshooting** is owner-only; refresh reads health and aggregate evidence. If the portal is unreachable, use the independent alerts and monitor route.

**Check.** The owner has time-stamped evidence from affected and independent checks. Recheck the affected workflow after recovery.

**Keep in mind.** No restart, backup deletion, financial retry or provider retry is part of the front-desk troubleshooting path.

Workflow references [Owner recovery and diagnostics](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/TROUBLESHOOTING_DASHBOARD.md), [Data protection and audit guidance](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/src/lib/guided-help.ts)

## Escalation and reopening a case

Escalate with one record reference and a clear request. Keep pending work visible at shift handover.

**Who can decide the next action?**
- Facility manager → booking, keys, site
- Finance → cash, charges, provider money
- Owner / authorised operator → platform, roles, device

### What to send

**Do this.** Store and unit. Internal record reference. Screen and exact message. Time in SAST. What you clicked. Saved status before and after. Whether keys, money, messages or access may have changed. Impact and the decision you need.

**Check.** A colleague can open the same record and see why the case is waiting.

### What to keep private

**Do this.** Use the authorised system for full names where required, ID files, bank evidence or photo review. Share only the minimum reference in the incident. Mask personal details in screenshots. Never share credentials, sign-in codes or private links.

**Check.** The recipient can investigate without copied sensitive material.

### How to close the case

**Do this.** Refresh the source record, check the expected status, then verify any independent outcome that matters, such as receipt, inbox, door or physical unit release. Record time, evidence and outstanding items.

**Check.** The operational outcome is confirmed or the remaining dependency has a clear owner.

**Keep in mind.** Example “Midpoint, unit 013, Reservations & holds. Cancel returned the refresh message. The row still showed Active. No further action taken. Please check the agreement and handover state.”

Workflow references [Safe diagnostics](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/docs/TROUBLESHOOTING_DASHBOARD.md), [Evidence and acceptance conventions](https://github.com/blendproperty/stor24-portal/blob/6f599739096379d3cfc632de041389d66628726a/PROJECT_CONTEXT.md)

## Illustrated walkthrough, text equivalent

1. Select **Refresh reservations**.
2. Check the exact unit and current status. Active can include a signed agreement.
3. Open **Move in** on the same row to check the agreement and handover state.
4. Use **Cancel before key handover** only if the booking is eligible and keys were never handed over. Escalate money, mandate and access blocks.
5. Read back the booking status and inventory separately.
