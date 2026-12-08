export const testEnquiryReason = "Test enquiry";
export function isTestEnquiryReason(value: string | null | undefined) {
  const reason = value?.trim().toLowerCase();
  return reason === "test" || reason === testEnquiryReason.toLowerCase();
}

export const duplicateEnquiryReason = "Duplicate enquiry";

export const leadLossReasons = [
  "No longer needs storage",
  "Price too high",
  "Needed a different move-in date",
  "Location unsuitable",
  "Suitable unit unavailable",
  "Chose another provider",
  "Could not reach customer",
  "Wrong number or unrelated enquiry",
  "Job Enquiry",
  duplicateEnquiryReason,
  testEnquiryReason,
  "Other",
] as const;

export function hasLeadLossReason(value: string | null | undefined) {
  const reason = value?.trim();
  return Boolean(reason && !/^(?:other\s*:?|(?:no )?reason not recorded|no reason|missing reason)$/i.test(reason));
}
