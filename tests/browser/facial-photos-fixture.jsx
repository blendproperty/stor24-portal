import React from "react";
import { createRoot } from "react-dom/client";
import { FacialPhotoQueue } from "../../src/components/facial-photo-queue";
import { TenantFacePhoto } from "../../src/components/tenant-face-photo";
import { HikCentralFaceCaptureWorkspace } from "../../src/components/hikcentral-face-capture-workspace";
import { PhotoCollectionControl } from "../../src/components/photo-collection-control";
import { EmailedAccessPhoto } from "../../src/components/emailed-access-photo";
const params = new URLSearchParams(location.search);
const photo = { id:"ci-photo", version:1, status:"WAITING_REVIEW", expiresAt:"2099-10-01T12:00:00Z", customerName:"Training Customer", facilityId:"ci-store", facilityName:"Midpoint · Training", unitNumber:"101" };
createRoot(document.getElementById("root")).render(location.pathname === "/access/capture/email" ? <EmailedAccessPhoto /> : params.has("requests") ? <main className="face-page" style={{padding:20,maxWidth:1200,margin:"auto"}}>
  <HikCentralFaceCaptureWorkspace
    people={[{ customerId:"ci-prospect", customerName:"Taylor Prospect", hasEmail:true, personId:null, linkStatus:null, photo:null },{ customerId:"ci-no-email", customerName:"Jordan Customer", hasEmail:false, personId:"S24EXAMPLE", linkStatus:"ACTIVE", photo:null }]}
    facilities={[{id:"ci-midpoint",name:"Midpoint",emailPhotoEnabled:params.has("policy")},{id:"ci-second",name:"Second store"}]}
    canSend={false} canSyntheticTest={false}
    emailPhotoBlockedReason={params.has("policy") ? undefined : "Email sending is off until the remote consent notice and retention settings are configured."}
  />
</main> : params.has("tenant") || params.has("primary-trial") ? <div className="tenant-portal" style={{fontFamily:'"Satoshi Handover", Arial, sans-serif'}}><main className="tenant-body" style={{maxWidth:1040}}><p style={{fontSize:10,letterSpacing:1.5,margin:"0 0 16px",color:"#59695e"}}>MY STOR24 / PREPARE FOR MOVE-IN</p><TenantFacePhoto {...(params.has("primary-trial") ? {tenancyId:"ci-tenancy"} : {reservationId:"ci-booking"})} /></main></div> : <main style={{padding:20,maxWidth:1200,margin:"auto"}}><PhotoCollectionControl initial={{enabled:params.has("policy"),version:0,canToggle:!params.has("readonly"),storageReady:true,maintenanceReady:true,reviewStatus:"Interim  -  awaiting review"}} /><FacialPhotoQueue photos={params.has("photo") ? [photo] : []} policyConfigured={params.has("policy")} manageableFacilities={params.has("readonly") ? [] : null} /></main>);
