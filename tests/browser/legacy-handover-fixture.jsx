import React from "react";
import { createRoot } from "react-dom/client";
import { TenantFacePhoto } from "../../src/components/tenant-face-photo";
import { LegacyHandoverList } from "../../src/components/legacy-handover-list";
const staff=location.search.includes("staff");
const receipt=location.search.includes("receipt"), missing=location.search.includes("missing");
const paper=location.search.includes("paper"), completed=location.search.includes("completed");
createRoot(document.getElementById("root")).render(staff?<LegacyHandoverList items={[{id:"ci-lease",accountId:"ci-account",label:"Test store · Unit 1 · Test customer",ready:!paper&&!receipt,handedOver:completed,pastHandoverReady:paper&&!completed,pastHandover:completed?"2026-12-01":null,blockers:paper?["A current staff-approved access photo is required."]:[],payment:{requiredAmount:missing?0:100,paidAmount:receipt?25:100},canRecordPayment:receipt&&!location.search.includes("read-only"),documentId:"ci-document",photoPolicy:{hash:"test-policy",notice:"Synthetic notice",consentLabel:"Synthetic customer consent",alternativeContact:"Test store",trial:location.search.includes("trial")},trialPhoto:location.search.includes("trial"),photo:paper||location.search.includes("trial")&&!location.search.includes("saved")?null:{id:"ci-photo",version:1,status:"WAITING_REVIEW"},canReviewPhoto:true}]}/>:<TenantFacePhoto tenancyId="ci-lease"/>);
