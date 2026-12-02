import type { Prisma } from "@/generated/prisma/client";
import { duplicateEnquiryReason, testEnquiryReason } from "./lead-loss-reason";

export const reportableMarketingLead = {
  OR: [
    { stage: { not: "LOST" } },
    {
      source: { not: "Staff training only" },
      OR: [
        { lossReason: null },
        { NOT: { OR: [
          ...["Test", testEnquiryReason, duplicateEnquiryReason].flatMap(reason => [
            { lossReason: { equals: reason, mode: "insensitive" as const } },
            { lossReason: { startsWith: reason + ":", mode: "insensitive" as const } },
          ]),
          { lossReason: { startsWith: "Duplicate of existing closed enquiry", mode: "insensitive" } },
        ] } },
      ],
    },
  ],
} satisfies Prisma.LeadWhereInput;
