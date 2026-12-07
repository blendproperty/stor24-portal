import { extendedGuides, extendedPageHelp } from "./guided-help-catalog";
/** Editorial guidance only. Progress records reading, never operational completion. */
export type { GuideStep, WorkflowGuide } from "./guided-help-state";
import type { WorkflowGuide } from "./guided-help-state";

export const workflowGuides: WorkflowGuide[] = [
  {
    id: "orientation", title: "Find your way around", duration: "3 min",
    description: "Get to know your dashboard and where daily work begins.",
    steps: [
      { id: "overview", title: "Start with the operational overview", route: "/", screen: "Dashboard", target: "dashboard-metrics",
        body: "The dashboard brings occupancy, receivables and active leads together. Use it to understand the position across the facilities you can access before opening individual records.",
        missing: "Open the Dashboard to see the portfolio metrics." },
      { id: "priorities", title: "Work through what needs attention", route: "/", screen: "Dashboard", target: "dashboard-queue",
        body: "The priority work queue links to reservations approaching expiry, operational tasks and lead follow-ups. Open a queue to review the underlying records and decide the next action.",
        missing: "The priority work queue appears on the Dashboard." },
      { id: "navigation", title: "Follow the customer journey", route: "/", screen: "Dashboard", target: "workspace-navigation",
        body: "Use Lead to lease for enquiries, Reservations for holds, and Operations for move-in and other daily tasks. Tenants, Invoicing, Payments and Collections support the ongoing account. Your permissions still determine what you can do.",
        missing: "The workspace menu is on the left on desktop. If it is hidden on your smaller screen, use the page links or return on a wider screen to review the full menu." },
      { id: "activity", title: "Check what actually happened", route: "/", screen: "Dashboard", target: "dashboard-activity",
        body: "Recent operational activity records staff and system actions, with their time and facility. Use the actual record and audit evidence when checking work; a tutorial tick only means you have read a step.",
        missing: "Open the Dashboard to see recent operational activity." },
    ],
  },
  {
    id: "reservations", title: "Manage a reservation", duration: "4 min",
    description: "Find a hold, understand its dates and prepare the move-in handoff.",
    steps: [
      { id: "find", title: "Find the right customer and store", route: "/reservations", screen: "Reservations", target: "reservation-filters",
        body: "Select the store, choose a status and search by customer, unit or unit type. The default list shows active reservations. Change the status filter if you are looking for a converted, cancelled or expired hold.",
        missing: "Open Reservations. If access is denied, ask your administrator for the appropriate store permissions." },
      { id: "review", title: "Review the hold before acting", route: "/reservations", screen: "Reservations", target: "reservation-list",
        body: "Check the customer, unit, quoted rate, hold expiry and intended move-in. A reservation holds a unit; it does not by itself confirm payment, occupancy or permission to collect keys.",
        missing: "The reservation list appears below the filters. An empty list may simply mean no records match." },
      { id: "create", title: "Create a hold when it is needed", route: "/reservations", screen: "Reservations", target: "reservation-create",
        body: "New reservation opens a form for the store and existing customer. Select up to 20 available units on the map or in the list, then review the monthly quote for each and the dates before reserving the selected units.",
        caution: "Reserving creates real holds. To explore without saving, open the form and then choose Cancel.",
        missing: "Use New reservation at the top of the page. If disabled, check customer records and unit availability." },
      { id: "maintain", title: "Keep the hold accurate", route: "/reservations", screen: "Reservations", target: "reservation-list",
        body: "Extend asks for a later expiry date and a reason. Expire is for an overdue active hold. Cancel ends a reservation. Read the confirmation and resulting message: a unit can remain protected by another reservation or occupancy.",
        caution: "Extend, Expire and Cancel change live records. Only use them for a confirmed operational reason.",
        missing: "Actions appear on active reservation rows. They will not appear when the list is empty or a different status is selected." },
      { id: "handoff", title: "Carry the reservation into move-in", route: "/reservations", screen: "Reservations", target: "reservation-list",
        body: "Choose Move in beside the correct reservation to carry its customer and unit into the next screen. Signed bookings use the saved agreement and move-in checks. The Prepare a move-in guide explains that next stage.",
        missing: "Find an active reservation first, then use its Move in link. Do not create a duplicate reservation for training." },
    ],
  },
  {
    id: "move-in", title: "Prepare a move-in", duration: "5 min",
    description: "Follow the booking into agreement, payment and key-handover checks.",
    steps: [
      { id: "booking", title: "Start from the existing reservation", route: "/reservations", screen: "Reservations", target: "reservation-list",
        body: "Find the correct customer and unit, then choose Move in on that reservation. This carries the booking into the move-in screen. If you already opened Move in, continue to the next guide step.",
        missing: "Open Reservations to choose an active booking, or continue if you are already on its Move-in screen." },
      { id: "path", title: "Confirm the customer and the booking path", route: "/operations/move-in", screen: "Move in", target: "move-in-workspace",
        body: "A signed reservation opens Move-in checks or the linked signed lease card. Match the customer, store and unit first. An unsigned booking uses Select unit and Account details. For rehearsal, use Test this booking on an eligible active booking or Start training for the separate demo.",
        missing: "Choose Move in from the reservation row. If you open the screen directly, select the correct unit and review its linked reservation." },
      { id: "agreement", title: "Use the agreement already on file", route: "/operations/move-in", screen: "Move in", target: "handover-agreement",
        body: "For a signed booking, View signed agreement opens the original document. No new signature is required. If the booking is not yet signed, review the Account details and agreement workflow instead; do not treat it as ready for key collection.",
        caution: "Sending an unsigned lease is a separate, deliberate action. This guide never sends an agreement or message.",
        missing: "This card appears for a signed reservation. If you see Account details, the booking is on the unsigned agreement path; review those details before sending anything." },
      { id: "payment", title: "Check eligible payment and the agreed date", route: "/operations/move-in", screen: "Move in", target: "handover-checks",
        body: "Review the verified amount against the amount required, the agreed move-in date and any listed blockers. A sandbox payment does not clear a real booking. A debit-order mandate is not proof of payment. Refresh checks after an authorised update.",
        caution: "Record a receipt only for actual confirmed funds and with the required evidence. Never enter a receipt merely to clear a training step.",
        missing: "Payment and date checks appear after selecting a signed reservation. They may be blocked; follow the stated reason rather than bypassing it." },
      { id: "identity", title: "Check the customer's identity", route: "/operations/move-in", screen: "Move in", target: "handover-identity",
        body: "Check the customer and unit on this card. If you are authorised, choose Review ID and inspect every submitted page. Compare the original document with the person at handover. If a replacement is needed, follow the review screen; otherwise ask an authorised reviewer.",
        missing: "The ID card appears for a signed reservation. Open the correct booking first.",
        caution: "Do not accept an ID or attest to a physical check that you have not performed." },
      { id: "photo", title: "Check the access photo", route: "/operations/move-in", screen: "Move in", target: "handover-photo",
        body: "Read the access photo status. If the customer submitted a photo in the same Counter visit, use that linked photo. An authorised operator reviews it in Facial access and sends it to HikCentral when appropriate. For a booking without a Counter photo, follow the displayed capture or review option and obtain the customer’s consent.",
        missing: "The access photo card appears for a signed reservation. Open the correct booking first.",
        caution: "A reviewed photo does not prove that a reader or door is working. Provider setup and a supervised reader test are separate." },
      { id: "cancel-before-handover", title: "Handle a cancellation before keys", route: "/operations/move-in", screen: "Move in", target: "cancel-before-handover",
        body: "For an eligible signed booking that will not proceed, open Cancel before key handover. Check the exact booking, record the reason and confirm only if keys were never handed over. Check the cancelled booking and the actual unit status afterwards. The signed agreement and ledger are retained.",
        missing: "The cancellation action appears only on an eligible signed booking for authorised staff. Use Reservations for a normal unsigned hold. Escalate payment, mandate or access blockers.",
        caution: "This action does not issue a refund. Ask Finance to resolve any payment, balance or open adjustment before trying again." },
      { id: "keys", title: "Record handover only when it happens", route: "/operations/move-in", screen: "Move in", target: "handover-actions",
        body: "When the checks permit it, verify the customer's identity and unit at the physical handover. The attestation and Confirm move-in / key handover record that real event. A disabled button means a requirement remains outstanding.",
        caution: "Do not tick the handover attestation or confirm a move-in as a tutorial exercise. Facial access is handled separately.",
        missing: "The handover actions appear for signed bookings. Use the account-details path for an unsigned booking; no key handover is implied." },
      { id: "follow-up", title: "Check the outcome and separate access work", route: "/operations/move-in", screen: "Move in", target: "move-in-workspace",
        body: "After an actual successful handover, review the resulting tenancy and occupancy in the relevant records. Facial access has its own checks and operational approval. Finishing this guide confirms reading only; it does not confirm a payment, key collection or working door access.",
        missing: "You can finish reading this guide without changing any booking." },
    ],
  },
  {
    id: "midpoint-job-cards", title: "Manage Midpoint job cards", duration: "3 min",
    description: "Schedule a Midpoint repair, record progress and pass completed work to Katlego.",
    steps: [
      { id: "open", title: "Open the repair job", route: "/operations/job-cards", screen: "Midpoint job cards", target: "midpoint-job-cards",
        body: "Open the job card Katlego raised and read the fault, priority and unit or facility location. Keep updates on the same card so everyone can see the repair history.",
        missing: "Open Midpoint job cards and wait for the list to load." },
      { id: "schedule", title: "Schedule and track the work", route: "/operations/job-cards", screen: "Midpoint job cards", target: "midpoint-job-cards",
        body: "Enter the contractor, scheduled time and progress notes. Save progress whenever the plan changes and check that the saved information is visible on the card.",
        missing: "Expand an open job card to see its progress controls." },
      { id: "report", title: "Report completion for inspection", route: "/operations/job-cards", screen: "Midpoint job cards", target: "midpoint-job-cards",
        body: "Record what was fixed and add the work order or photo report reference if available. Send the repair to Katlego for inspection. If Katlego returns it, read the inspection notes before updating the card.",
        missing: "Expand a job card that is ready to be reported for verification." },
      { id: "security", title: "Keep your account secure", route: "/operations/job-cards/settings", screen: "Account security", target: "job-card-settings",
        body: "Open Settings to manage your password and authenticator. Keep your recovery codes somewhere private so you can recover your own account if you lose access to your device.",
        missing: "Open Settings from the Midpoint job-card workspace." },
    ],
  },
  ...extendedGuides,
];

export type PageHelp = { route: string; title: string; body: string; guideId?: string };
export const pageHelp: PageHelp[] = [
  { route: "/audit/data-protection", title: "Data protection", body: "Review the report export policy and recent decisions. Use the request reference in System audit to investigate a block without copying sensitive content.", guideId: "data-protection" },
  { route: "/operations/job-cards", title: "Midpoint job cards", body: "Open a repair, save progress and report completed work to Katlego.", guideId: "midpoint-job-cards" },
  { route: "/operations/job-cards/settings", title: "Account security", body: "Manage your own password and two-step verification.", guideId: "midpoint-job-cards" },
  ...extendedPageHelp,
  { route: "/operations/move-in", title: "Move in", body: "Start from the correct reservation. Signed bookings use the original agreement and the saved payment, date, identity and photo checks. Eligible signed bookings can be cancelled before keys; use training for practice.", guideId: "move-in" },
  { route: "/operations/walk-in", title: "Walk-in tablet", body: "Prepare the store, hand over the website booking journey, clear the tablet and continue the exact saved booking through Move In.", guideId: "walk-in-tablet" },
  { route: "/operations/lease-signing", title: "Agreement signing", body: "Review and sign with the customer during a visit or call, then continue from saved agreement evidence.", guideId: "assisted-signing" },
  { route: "/reservations", title: "Reservations & holds", body: "Filter by store and status, check hold dates, then use the reservation's Move in link to carry its details forward.", guideId: "reservations" },
  { route: "/", title: "Your operational overview", body: "Review portfolio metrics and the priority work queue, then open the records that need attention.", guideId: "orientation" },
];

export { stepMatchesPath, guideStorageKey, emptyGuidePreferences } from "./guided-help-state";
export type { GuidePreferences, GuideProgress } from "./guided-help-state";
import * as state from "./guided-help-state";
export const helpForPath = (pathname: string) => state.helpForPath(pathname, pageHelp);
export const filterGuides = (query: string, category = "All") => state.filterGuides(query, category, workflowGuides);
export const parseGuidePreferences = (raw: string | null) => state.parseGuidePreferences(raw, workflowGuides);
export const reviewGuideStep = (preferences: state.GuidePreferences, id: string, index: number) => state.reviewGuideStep(preferences, id, index, workflowGuides);
