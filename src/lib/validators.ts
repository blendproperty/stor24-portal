import { enquiryLocationInputSchema } from "@/lib/enquiry-location";
import { z } from "zod";
import { marketProfileSchema } from './lead-market-profile';
import { LEAD_SOURCES } from "@/lib/lead-sources";
import { LEASE_CLAUSE_KEYS } from "@/lib/lease-agreement-content";

const leadContact = z.object({
  firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80),
  email: z.preprocess(v => v === "" ? undefined : v, z.email().optional()),
  phone: z.string().trim().min(7).max(30),
});
export const createLeadSchema = z.object({
  enquiryLocation: enquiryLocationInputSchema.optional(),
  marketProfile: marketProfileSchema.optional(),
  submissionId: z.string().uuid().optional(),
  facilityId: z.string().trim().min(1), desiredUnitTypeId: z.string().trim().optional(),
  source: z.enum(LEAD_SOURCES), sourceDetail: z.string().trim().max(200).optional(),
  expectedMoveIn: z.preprocess(value => value === "" ? undefined : value, z.coerce.date().optional()),
  notes: z.string().trim().max(1800).optional(),
}).and(z.union([z.object({ customerId: z.string().trim().min(1).max(64) }), leadContact]))
.superRefine((input, ctx) => {
  if (input.source === "Other" && !input.sourceDetail?.trim()) ctx.addIssue({code: "custom", path: ["sourceDetail"], message: "Describe how the customer found us."});
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const offlineLeadSyncSchema = z.object({
  submissionId: z.string().uuid(),
  deviceId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9-]{16,64}$/),
  capturedAt: z.iso.datetime(),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.email().optional(),
  phone: z.string().trim().min(7).max(30),
  facilityId: z.string().trim().min(1).max(64),
  desiredUnitTypeId: z.string().trim().min(1).max(64).optional(),
  expectedMoveIn: z.iso.date().optional(),
  notes: z.string().trim().max(2000).optional(),
  consentToContact: z.literal(true),
  communicationConsent: z
    .object({
      email: z.boolean().default(false),
      sms: z.boolean().default(false),
      whatsapp: z.boolean().default(false),
    })
    .default({ email: false, sms: false, whatsapp: false }),
});

export type OfflineLeadSyncInput = z.infer<typeof offlineLeadSyncSchema>;

export const offlineReservationSyncSchema = z.object({
  submissionId: z.string().uuid(),
  leadSubmissionId: z.string().uuid(),
  deviceId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9-]{16,64}$/),
  capturedAt: z.iso.datetime(),
  facilityId: z.string().trim().min(1).max(64),
  customerId: z.string().trim().min(1).max(64),
  leadId: z.string().trim().min(1).max(64),
  unitId: z.string().trim().min(1).max(64),
  quotedRate: z.coerce.number().positive().max(10_000_000),
  intendedMoveIn: z.iso.date().optional(),
  paymentMethod: z.enum(["DEBIT_ORDER", "CARD", "EFT", "UNDECIDED"]),
});

export type OfflineReservationSyncInput = z.infer<
  typeof offlineReservationSyncSchema
>;

const id = z.string().trim().min(1).max(64);
const money = z.coerce.number().nonnegative().max(10_000_000);
const optionalText = z.string().trim().max(2000).optional();

export const facilitySchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(40).toUpperCase(),
  timezone: z.string().trim().min(3).max(80).default("Africa/Johannesburg"),
  address: z.record(z.string(), z.string()).optional(),
  active: z.boolean().default(true),
  publicSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(100)
    .nullable()
    .optional(),
  publicBookingEnabled: z.boolean().default(false),
});
export const businessAttributesSchema = z.object({
 hasPower:z.boolean().optional(),hasLighting:z.boolean().optional(),driveUpAccess:z.boolean().optional(),
 powerSpec:z.string().trim().max(200).optional(),doorType:z.string().trim().max(100).optional(),
 doorWidthMm:z.number().int().positive().max(20000).optional(),doorHeightMm:z.number().int().positive().max(20000).optional(),
 ceilingHeightMm:z.number().int().positive().max(30000).optional(),distanceToLoadingBayM:z.number().int().nonnegative().max(10000).optional(),
 palletCapacityEstimate:z.number().int().nonnegative().max(10000).optional(),
});
export const unitTypeSchema = z.object({
  facilityId: id,
  name: z.string().trim().min(1).max(100),
  widthMetres: z.coerce.number().positive().optional(),
  lengthMetres: z.coerce.number().positive().optional(),
  areaSqMetres: z.coerce.number().positive().optional(),
  businessAttributes: businessAttributesSchema.optional(),
  useTypes: z.array(z.enum(["STORAGE", "MICRO_WAREHOUSE"])).min(1).max(2).default(["STORAGE"]),
  features: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
});
export const unitSchema = z.object({
  businessAttributesOverride: businessAttributesSchema.optional(),
  useTypesOverride: z.array(z.enum(["STORAGE", "MICRO_WAREHOUSE"])).max(2).default([]),
  facilityId: id,
  unitTypeId: id,
  number: z.string().trim().min(1).max(40),
  floor: z.string().trim().max(40).optional(),
  zone: z.string().trim().max(40).optional(),
  monthlyRate: money,
  taxRate: z.coerce.number().min(0).max(1).default(0.15),
  status: z
    .enum([
      "AVAILABLE",
      "HELD",
      "RESERVED",
      "OCCUPIED",
      "SERVICE",
      "UNAVAILABLE",
    ])
    .default("AVAILABLE"),
});
const contactRecord = z.record(z.string(), z.string().max(300)).optional();
export const customerSchema = z
  .object({
    type: z.enum(["INDIVIDUAL", "BUSINESS"]).default("INDIVIDUAL"),
    firstName: z.string().trim().max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    companyName: z.string().trim().max(160).optional(),
    email: z.email().optional(),
    phone: z.string().trim().min(7).max(30).optional(),
    identityRef: z.string().trim().max(100).optional(),
    taxNumber: z.string().trim().max(100).optional(),
    dateOfBirth: z.coerce.date().optional(),
    billingAddress: contactRecord,
    emergencyContact: contactRecord,
    alternateContact: contactRecord,
    workContact: contactRecord,
    communicationConsent: z
      .object({
        email: z.boolean().default(false),
        sms: z.boolean().default(false),
        phone: z.boolean().default(false),
        whatsapp: z.boolean().default(false),
        recordedAt: z.string().datetime().optional(),
        source: z.string().trim().max(80).optional(),
      })
      .optional(),
    notes: z.string().trim().max(5000).optional(),
  })
  .refine(
    (v) => v.companyName || (v.firstName && v.lastName),
    "Provide a person or company name.",
  );
export const customerPatchSchema = z.object(customerSchema.shape).partial();

export const leadSchema = z.object({
  facilityId: id,
  customerId: id.optional(),
  desiredUnitTypeId: id.optional(),
  stage: z
    .enum([
      "NEW",
      "CONTACTED",
      "QUALIFIED",
      "QUOTED",
      "VIEWING_BOOKED",
      "RESERVED",
      "WON",
      "LOST",
    ])
    .default("NEW"),
  source: z.string().trim().min(1).max(80),
  notes: optionalText,
  expectedMoveIn: z.coerce.date().optional(),
  nextActionAt: z.coerce.date().optional(),
  assignedToId: id.optional(),
});
export const reservationSchema = z.object({
  facilityId: id,
  customerId: id,
  leadId: id.optional(),
  unitId: id,
  quotedRate: money,
  holdExpiresAt: z.coerce.date().optional(),
  intendedMoveIn: z.coerce.date().optional(),
});
export const reservationLifecycleSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("EXTEND"),
    reservationId: id,
    holdExpiresAt: z.coerce.date(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("EXPIRE"),
    reservationId: id,
    reason: z.string().trim().min(3).max(500),
  }),
]);
export const moveInSchema = z.object({
  reservationId: id.optional(),
  facilityId: id,
  customerId: id,
  unitId: id,
  startDate: z.coerce.date(),
  monthlyRate: money.optional(),
  initialCharge: money.default(0),
  initialRentPolicy:z.object({mode:z.enum(['ACTUAL_DAYS','FULL_MONTH','AFTER_CUTOFF_NEXT_MONTH']),cutoffDay:z.coerce.number().int().min(1).max(31),approvalReference:z.string().trim().min(5).max(250)}).strict().optional(),
  accessState: z.string().trim().min(1).max(40).default("PENDING"),
  paymentMethod: z.enum(["DEBIT_ORDER", "CARD", "EFT", "OTHER"]),
});
export const leaseSignatureSchema = z.object({
  signerName: z.string().trim().min(2).max(120),
  initials: z
    .array(z.enum(LEASE_CLAUSE_KEYS))
    .refine(
      (value) => LEASE_CLAUSE_KEYS.every((key) => value.includes(key)),
      "Every clause of the lease agreement must be initialled.",
    ),
});
export const transferSchema = z.object({
  tenancyId: id,
  toUnitId: id,
  effectiveAt: z.coerce.date(),
  monthlyRate: money.optional(),
});
export const noticeSchema = z
  .object({
    tenancyId: id,
    noticeDate: z.coerce.date(),
    plannedMoveOut: z.coerce.date(),
  })
  .refine(
    (v) => v.plannedMoveOut >= v.noticeDate,
    "Move-out cannot precede notice.",
  );
export const moveOutSchema = z.object({
  tenancyId: id,
  movedOutAt: z.coerce.date(),
  finalCharge: money.multipleOf(0.01, "Use at most two decimal places.").default(0),
  depositAction: z.enum(["NONE", "REFUND_DUE", "APPLY_TO_BALANCE"]).default("NONE"),
  depositAmount: money.multipleOf(0.01, "Use at most two decimal places.").default(0),
  idempotencyKey: z.string().trim().min(8).max(120).regex(/^[A-Za-z0-9:_-]+$/),
  notes: z.string().trim().min(3).max(2000),
}).superRefine((value, ctx) => {
  if (value.depositAction === "NONE" && value.depositAmount !== 0) {
    ctx.addIssue({ code: "custom", path: ["depositAmount"], message: "Deposit amount must be zero when no deposit action is selected." });
  }
  if (value.depositAction !== "NONE" && value.depositAmount <= 0) {
    ctx.addIssue({ code: "custom", path: ["depositAmount"], message: "Enter the deposit amount to be processed." });
  }
});
export const accountPaymentSchema = z.object({
  accountId: id,
  requestId: z.string().uuid(),
  amount: z.coerce.number().positive().max(10_000_000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001, "Use at most two decimal places."),
  method: z.enum(["CASH", "EFT", "CARD", "BANK_DEBIT"]),
  reference: z.string().trim().max(120).optional(),
  receivedAt: z.coerce.date(),
});

// Staff-triggered "send invoice" / "send statement" for an account -- see
// src/app/api/v1/accounts/[id]/documents/route.ts and
// src/lib/finance/billing-documents-service.ts. An invoice names the
// specific LedgerEntry rows it covers (so it can't silently drift from
// what the customer was actually shown); a statement names a date range
// and defaults `from` to since-the-last-statement when omitted.
export const sendBillingDocumentSchema = z.discriminatedUnion("documentType", [
  z.object({
    documentType: z.literal("INVOICE"),
    ledgerEntryIds: z.array(id).min(1).max(200),
    recipientEmail: z.email().max(254).optional(),
  }),
  z.object({
    documentType: z.literal("STATEMENT"),
    from: z.iso.date().optional(),
    to: z.iso.date(),
  }),
]);

export const createInvitationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().transform((value) => value.toLowerCase()),
  roleName: z.enum([
    "Organisation owner",
    "Facility manager",
    "Sales / leasing",
    "Customer service operator",
    "Collections",
    "Finance",
    "Auditor / read only",
    "Midpoint job card manager",
    "Midpoint financial reporting",
  ]),
  facilityCode: z.string().trim().max(40).optional(),
});

const strongPasswordSchema = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(128)
  .refine(value => new TextEncoder().encode(value).length <= 72, "Use a password of at most 72 UTF-8 bytes so every character is protected.")
  .regex(/[a-z]/, "Add a lowercase letter.")
  .regex(/[A-Z]/, "Add an uppercase letter.")
  .regex(/[0-9]/, "Add a number.")
  .regex(/[^a-zA-Z0-9]/, "Add a special character.");

export const acceptInvitationSchema = z.object({
  token: z.string().min(32).max(200),
  password: strongPasswordSchema,
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const ownerSetupSchema = loginSchema.extend({
  token: z.string().min(32).max(200),
  name: z.string().trim().min(2).max(120),
  password: strongPasswordSchema,
});

export const createTaskSchema = z.object({
  facilityId: z.string().cuid().optional(),
  customerId: z.string().cuid().optional(),
  assigneeId: z.string().cuid().optional(),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(4000).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  dueAt: z.iso.datetime().optional(),
});

export const updateTaskSchema = z.object({
  status: z.enum(["OPEN", "IN_PROGRESS", "WAITING", "COMPLETED", "CANCELLED"]),
});

export const unitNoteSchema = z.object({
  facilityId: z.string().cuid(),
  unitId: z.string().cuid(),
  note: z.string().trim().min(2).max(4000),
  pinned: z.boolean().default(false),
});

export const maintenanceSchema = z.object({
  jobCard: z.boolean().optional(),
  facilityId: z.string().cuid(),
  unitId: z.string().cuid().optional(),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(4000).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  dueAt: z.iso.datetime().optional(),
});

export const maintenanceJobActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("manage"),
    updatedAt: z.iso.datetime(),
    status: z.enum(["OPEN", "SCHEDULED", "IN_PROGRESS", "BLOCKED"]),
    contractor: z.string().trim().max(200),
    scheduledFor: z.iso.datetime().nullable(),
    progressNotes: z.string().trim().max(4000),
  }),
  z.object({ action: z.literal("report"), updatedAt: z.iso.datetime(), evidence: z.string().trim().min(2).max(4000) }),
  z.object({ action: z.enum(["verify", "return", "cancel"]), updatedAt: z.iso.datetime(), note: z.string().trim().min(2).max(4000) }),
]);

export const updateMaintenanceSchema = z.object({
  status: z.enum(["OPEN", "SCHEDULED", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"]),
});

const catalogueImageSchema = z.string().trim().max(3_000_000).refine(
  (value) => /^data:image\/(?:jpeg|png|webp);base64,/i.test(value) || /^https:\/\//i.test(value),
  "Use a JPG, PNG or WebP upload, or a secure image URL.",
);

export const productSchema = z.object({
  facilityId: z.string().cuid(),
  sku: z.string().trim().min(1).max(60),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(1).max(80),
    barcode: z.string().trim().max(100).optional(),
    imageUrl: catalogueImageSchema.nullable().optional(),
  costPrice: z.number().nonnegative(),
  sellingPrice: z.number().nonnegative(),
  quantityOnHand: z.number().int().nonnegative().default(0),
  reorderPoint: z.number().int().nonnegative().default(0),
});

export const stockMovementSchema = z.object({
  productId: z.string().cuid(),
  type: z.enum([
    "RECEIPT",
    "SALE",
    "RETURN",
    "ADJUSTMENT",
    "DAMAGE",
    "TRANSFER",
  ]),
  quantity: z
    .number()
    .int()
    .refine((value) => value !== 0, "Quantity cannot be zero."),
  unitCost: z.number().nonnegative().optional(),
  reason: z.string().trim().max(500).optional(),
  reference: z.string().trim().max(100).optional(),
});

export const productUpdateSchema = z.object({
  sku: z.string().trim().min(1).max(60).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  category: z.string().trim().min(1).max(80).optional(),
    barcode: z.string().trim().max(100).optional(),
    imageUrl: catalogueImageSchema.nullable().optional(),
  costPrice: z.number().nonnegative().optional(),
  sellingPrice: z.number().nonnegative().optional(),
  reorderPoint: z.number().int().nonnegative().optional(),
  active: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one product change.");

export const storagePackageSchema = z.object({
  facilityId: z.string().cuid(),
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(10).max(500),
    badge: z.string().trim().max(50).optional(),
    imageUrl: catalogueImageSchema.nullable().optional(),
  sellingPrice: z.number().nonnegative().max(1_000_000),
  minUnitAreaSqM: z.number().positive().max(10_000).optional(),
  maxUnitAreaSqM: z.number().positive().max(10_000).optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean().default(true),
  items: z.array(z.object({ productId: z.string().cuid(), quantity: z.number().int().positive().max(10_000) })).min(1).max(100),
}).superRefine((value, context) => {
  if (value.minUnitAreaSqM && value.maxUnitAreaSqM && value.minUnitAreaSqM > value.maxUnitAreaSqM) {
    context.addIssue({ code: "custom", path: ["maxUnitAreaSqM"], message: "Maximum unit area must be at least the minimum." });
  }
  if (new Set(value.items.map((item) => item.productId)).size !== value.items.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "A product can appear only once in a package." });
  }
});

export const storagePackageUpdateSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(10).max(500),
    badge: z.string().trim().max(50).optional(),
    imageUrl: catalogueImageSchema.nullable().optional(),
  sellingPrice: z.number().nonnegative().max(1_000_000),
  minUnitAreaSqM: z.number().positive().max(10_000).optional(),
  maxUnitAreaSqM: z.number().positive().max(10_000).optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean(),
  items: z.array(z.object({ productId: z.string().cuid(), quantity: z.number().int().positive().max(10_000) })).min(1).max(100),
}).superRefine((value, context) => {
  if (value.minUnitAreaSqM && value.maxUnitAreaSqM && value.minUnitAreaSqM > value.maxUnitAreaSqM) {
    context.addIssue({ code: "custom", path: ["maxUnitAreaSqM"], message: "Maximum unit area must be at least the minimum." });
  }
  if (new Set(value.items.map((item) => item.productId)).size !== value.items.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "A product can appear only once in a package." });
  }
});

// Match DailyClose Decimal(14, 2); never silently round an attested cash count.
const dailyCloseCash = z.number().nonnegative().max(999_999_999_999.99).multipleOf(0.01, "Use at most two decimal places.");

export const dailyCloseSchema = z.object({
  facilityId: z.string().cuid(),
  businessDate: z.iso.date(),
  expectedCash: dailyCloseCash,
  countedCash: dailyCloseCash,
  notes: z.string().trim().max(2000).optional(),
  checks: z
    .array(
      z.object({
        key: z.string().min(1).max(80),
        label: z.string().min(1).max(160),
        complete: z.boolean(),
      }),
    )
    .min(1),
});

export const configurationSchema = z.object({
  facilityId: z.string().cuid().nullable().optional(),
  domain: z.enum([
    "FACILITY",
    "STORE_INFORMATION",
    "WEBSITE_ATTRIBUTES",
    "PROGRAM_DEFAULTS",
    "TENANT_DEFAULTS",
    "BANKING_ACCOUNTING",
    "MARKETING",
    "PRICE_OPTIMIZER",
    "FACILITY_MAP",
    "PHONE",
    "MARKETPLACE",
  ]),
  name: z.string().trim().min(1).max(120),
  status: z.enum(["DRAFT", "READY", "DISABLED"]).default("DRAFT"),
  config: z.record(z.string(), z.json()),
});

export const integrationSchema = z.object({
  facilityId: z.string().cuid().nullable().optional(),
  category: z.string().trim().min(1).max(80),
  provider: z.string().trim().min(1).max(100),
  status: z
    .enum(["DISCONNECTED", "CONFIGURED", "DISABLED"])
    .default("DISCONNECTED"),
  config: z
    .object({
      endpoint: z.url().optional(),
      accountReference: z.string().max(120).optional(),
      notes: z.string().max(500).optional(),
    })
    .strict(),
});

export const chargeDefinitionSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  amount: z.number().nonnegative().optional(),
  calculation: z.enum(["FIXED", "PERCENTAGE", "RULE_BASED"]).default("FIXED"),
  taxable: z.boolean().default(true),
  active: z.boolean().default(true),
  config: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.null()]),
    )
    .optional(),
});

export const discountPlanSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  discountType: z.enum(["FIXED", "PERCENTAGE"]),
  value: z.number().nonnegative(),
  active: z.boolean().default(true),
  startsAt: z.iso.datetime().optional(),
  endsAt: z.iso.datetime().optional(),
  rules: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()]),
  ),
});

export const insurancePlanSchema = z.object({
  facilityId: z.string().cuid().nullable().optional(),
  code: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  providerName: z.string().trim().max(120).optional(),
  coverageAmount: z.number().positive(),
  monthlyPremium: z.number().nonnegative(),
  excessAmount: z.number().nonnegative().default(0),
  policyVersion: z.string().trim().max(80).optional(),
  termsUrl: z.url().optional(),
});

export const insuranceDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    tenancyId: z.string().cuid(),
    decision: z.literal("ENROL"),
    planId: z.string().cuid(),
    effectiveFrom: z.iso.date(),
  }),
  z.object({
    tenancyId: z.string().cuid(),
    decision: z.literal("WAIVE"),
    waiverReason: z.string().trim().min(3).max(500),
  }),
  z.object({ tenancyId: z.string().cuid(), decision: z.literal("CANCEL") }),
]);

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});
export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(200),
  password: strongPasswordSchema,
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  password: strongPasswordSchema,
});
export const updateUserSchema = z
  .object({
    active: z.boolean().optional(),
    roleName: createInvitationSchema.shape.roleName.optional(),
    facilityCode: z.string().trim().max(40).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);
