export const mriPropertyReceipt = {
  propertyCode: "474",
  transactionCode: "i015",
  transactionType: 22,
  taxCode: "1",
  // MRI uses a separate enum for transaction-code searches.
  transactionSource: 110,
} as const;

const sampleAccountNumber = "STOR24-TEST-001";

export const mriPropertyReceiptSample = {
  bankReference: "STOR24-MRI-TEST-001",
  amount: "R115.00",
  remark: sampleAccountNumber + " Storage Rent",
} as const;

export type MriPropertyReceiptCheck = {
  property: "found" | "unavailable";
  propertyOwnerAndOpen: boolean;
  transactionCodeFound: boolean;
  taxCodeFound: boolean;
};
