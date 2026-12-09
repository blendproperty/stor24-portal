import { createHash } from "node:crypto";

type PaymentMethod = "DEBIT_ORDER" | "CARD" | "EFT" | "OTHER";

type LeaseEnvelopeInput = {
  documentId: string;
  tenancyId: string;
  paymentMethod: PaymentMethod;
  customer: {
    firstName: string | null;
    lastName: string | null;
    companyName: string | null;
    email: string | null;
    phone: string | null;
    identityRef: string | null;
    taxNumber: string | null;
    billingAddress: unknown;
  };
  facility: { name: string };
  ownerDetails?: Record<string, unknown>;
  unit: { number: string; unitType: { name: string; widthMetres: unknown; lengthMetres: unknown; areaSqMetres: unknown } };
  startDate: Date;
  monthlyRate: number;
  representative: { name: string; email: string };
  autoCountersign?: boolean;
  simulation?: boolean;
  invitationDelivery?: "EMAIL" | "ASSISTED";
};

export type BlendSignEnvelope = {
  envelopeId: string;
  status: string;
  idempotent: boolean;
  signers: Array<{ id: string; name: string; email: string | null; order: number; signingUrl: string }>;
};

export type BlendSignArtifact = "signed" | "certificate";

export const BLENDSIGN_REMINDER_COOLDOWN_MS = 5 * 60 * 1000;

export function blendSignReminderRequestId(documentId: string, at = new Date()) {
  const window = Math.floor(at.getTime() / BLENDSIGN_REMINDER_COOLDOWN_MS);
  const digest = createHash("sha256").update(`${documentId}:${window}`).digest("hex").slice(0, 24).toUpperCase();
  return `REM-${digest}`;
}

export async function fetchBlendSignArtifact(envelopeId: string, artifact: BlendSignArtifact) {
  const baseUrl = process.env.BLENDSIGN_BASE_URL?.replace(/\/$/, "");
  const apiKey = process.env.BLENDSIGN_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("BLENDSIGN_CONFIG_REQUIRED");
  const path = artifact === "signed"
    ? `/api/envelopes/${encodeURIComponent(envelopeId)}/document?version=signed&download=1`
    : `/api/envelopes/${encodeURIComponent(envelopeId)}/certificate`;
  return fetch(`${baseUrl}${path}`, {
    headers: { authorization: `Bearer ${apiKey}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}

export async function resendBlendSignInvitation(envelopeId: string, requestId: string) {
  const baseUrl = process.env.BLENDSIGN_BASE_URL?.replace(/\/$/, "");
  const apiKey = process.env.BLENDSIGN_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("BLENDSIGN_CONFIG_REQUIRED");
  return fetch(`${baseUrl}/api/v1/envelopes/${encodeURIComponent(envelopeId)}/resend`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "idempotency-key": requestId },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}

export function blendSignTemplateKey(paymentMethod: PaymentMethod) {
  return paymentMethod === "DEBIT_ORDER" ? "stor24-unit-lease-debit-order" : "stor24-unit-lease";
}

function addressRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {} as Record<string, string>;
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function unitSize(unitType: LeaseEnvelopeInput["unit"]["unitType"]) {
  if (unitType.areaSqMetres !== null && unitType.areaSqMetres !== undefined) return `${Number(unitType.areaSqMetres).toFixed(1)} m2`;
  if (unitType.widthMetres !== null && unitType.lengthMetres !== null && unitType.widthMetres !== undefined && unitType.lengthMetres !== undefined) return `${Number(unitType.widthMetres).toFixed(1)} x ${Number(unitType.lengthMetres).toFixed(1)} m`;
  return unitType.name;
}

export function absoluteBlendSignUrl(baseUrl: string, signingUrl: string) {
  const base = new URL(`${baseUrl.replace(/\/$/, "")}/`);
  const resolved = new URL(signingUrl, base);
  if (resolved.origin !== base.origin || !resolved.pathname.startsWith("/sign/")) {
    throw new Error("BLENDSIGN_SIGNING_URL_INVALID");
  }
  return resolved.toString();
}

export async function createBlendSignLeaseEnvelope(input: LeaseEnvelopeInput): Promise<BlendSignEnvelope> {
  const baseUrl = process.env.BLENDSIGN_BASE_URL?.replace(/\/$/, "");
  const apiKey = process.env.BLENDSIGN_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("BLENDSIGN_CONFIG_REQUIRED");
  if (!input.customer.email) throw new Error("CUSTOMER_EMAIL_REQUIRED");

  const name = input.customer.companyName || [input.customer.firstName, input.customer.lastName].filter(Boolean).join(" ") || "Customer";
  const address = addressRecord(input.customer.billingAddress);
  const owner = addressRecord(input.ownerDetails);
  const data: Record<string, string> = {
    "tenant.fullName": name,
    "tenant.email": input.customer.email,
    "facility.name": input.facility.name,
    "unit.number": input.unit.number,
    "unit.size": unitSize(input.unit.unitType),
    "lease.startDate": input.startDate.toISOString().slice(0, 10),
    "lease.monthlyRental": input.monthlyRate.toFixed(2),
  };
  data["owner.companyName"] = owner.legalName || owner.dbaName || input.facility.name;
  if (owner.registrationNumber) data["owner.registrationNumber"] = owner.registrationNumber;
  if (owner.address1) data["owner.address"] = [owner.address1, owner.address2].filter(Boolean).join(", ");
  if (owner.city) data["owner.city"] = owner.city;
  if (owner.postalCode) data["owner.postalCode"] = owner.postalCode;
  if (owner.phone) data["owner.mobile"] = owner.phone;
  if (owner.taxNumber) data["owner.vatNumber"] = owner.taxNumber;
  if (owner.email) data["owner.email"] = owner.email;
  if (input.customer.identityRef) data["tenant.idNumber"] = input.customer.identityRef;
  if (input.customer.phone) {
    data["tenant.phone"] = input.customer.phone;
  }
  if (input.customer.taxNumber) data["tenant.vatNumber"] = input.customer.taxNumber;
  if (address.address || address.street || address.line1) data["tenant.address"] = address.address || address.street || address.line1;
  if (address.city) data["tenant.city"] = address.city;
  if (address.postalCode || address.postcode) data["tenant.postalCode"] = address.postalCode || address.postcode;
  data["stor24.representativeName"] = input.representative.name;
  if (input.paymentMethod === "DEBIT_ORDER") {
    data["payment.debitOrder"] = "true";
    data["debit.commencementDate"] = input.startDate.toISOString().slice(0, 10);
    data["debit.amount"] = input.monthlyRate.toFixed(2);
    data["tenant.contactPerson"] = [input.customer.firstName, input.customer.lastName].filter(Boolean).join(" ") || name;
  }
  else if (input.paymentMethod === "CARD") data["payment.creditCard"] = "true";
  else data["payment.eftOther"] = "true";

  const response = await fetch(`${baseUrl}/api/v1/envelopes/from-template`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "idempotency-key": `stor24-lease:${input.tenancyId}`,
    },
    body: JSON.stringify({
      templateKey: blendSignTemplateKey(input.paymentMethod),
      externalReference: input.tenancyId,
      title: `${input.simulation ? "UAT TEST - " : ""}Stor24 lease - unit ${input.unit.number}`,
      invitationDelivery: input.invitationDelivery ?? "EMAIL",
      data,
      recipients: [
        { role: "Signer 1", name, email: input.customer.email },
        { role: "Stor24 Rep", name: input.representative.name, email: input.representative.email, autoSign: Boolean(input.autoCountersign) },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json() as BlendSignEnvelope & { error?: unknown };
  if (!response.ok) throw new Error(`BLENDSIGN_CREATE_FAILED:${response.status}:${JSON.stringify(payload.error ?? payload)}`);
  return {
    ...payload,
    signers: payload.signers.map((signer) => ({
      ...signer,
      signingUrl: absoluteBlendSignUrl(baseUrl, signer.signingUrl),
    })),
  };
}

export async function fetchBlendSignSigningSession(envelopeId: string) {
  const base = process.env.BLENDSIGN_BASE_URL?.replace(/\/$/, "");
  if (!base || !process.env.BLENDSIGN_API_KEY) throw new Error("BLENDSIGN_CONFIG_REQUIRED");
  const response = await fetch(`${base}/api/v1/envelopes/${encodeURIComponent(envelopeId)}/signing-session`, {
    headers: { authorization: `Bearer ${process.env.BLENDSIGN_API_KEY}` },
    cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("BLENDSIGN_SESSION_UNAVAILABLE");
  const session = await response.json() as { envelopeId: string; status: string; signers: { name: string; order: number; status: string; signingUrl: string | null }[] };
  if (session.envelopeId !== envelopeId || !Array.isArray(session.signers)) throw new Error("BLENDSIGN_SESSION_INVALID");
  return { ...session, signers: session.signers.map(signer => ({ ...signer, signingUrl: signer.signingUrl ? absoluteBlendSignUrl(base, signer.signingUrl) : null })) };
}

export const closeBlendSignForPaperAgreement = (envelopeId: string, tenancyId: string) =>
  closeUnsignedBlendSignEnvelope(envelopeId, tenancyId);

export const closeBlendSignForDraftCancellation = (envelopeId: string, tenancyId: string) =>
  closeUnsignedBlendSignEnvelope(envelopeId, tenancyId, "CANCEL_DRAFT");

async function closeUnsignedBlendSignEnvelope(envelopeId: string, tenancyId: string, purpose?: "CANCEL_DRAFT") {
  const base = process.env.BLENDSIGN_BASE_URL?.replace(/\/$/, "");
  const apiKey = process.env.BLENDSIGN_API_KEY;
  if (!base || !apiKey) throw new Error("PAPER_SIGNING_CLOSE_UNAVAILABLE");
  const response = await fetch(`${base}/api/v1/envelopes/${encodeURIComponent(envelopeId)}/paper-agreement`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ tenancyId, purpose }),
    signal: AbortSignal.timeout(6000),
  }).catch(() => { throw new Error("PAPER_SIGNING_CLOSE_UNAVAILABLE"); });
  if (response.status === 409) throw new Error("PAPER_ELECTRONIC_SIGNATURE_REVIEW");
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.envelopeId !== envelopeId || result.status !== "VOIDED") throw new Error("PAPER_SIGNING_CLOSE_UNAVAILABLE");
}
