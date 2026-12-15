import {academyAccess,certificateRecord,changeAccess,changeSchema,saveActivity} from "@/lib/academy-service";
import {eventSchema,material,version,type Evidence} from "@/lib/academy";
import {certificatePdf} from "@/lib/academy-certificate";
import {db} from "@/lib/db";
import {sameOrigin} from "@/lib/request-security";
import {authErrorResponse} from "@/lib/auth-guards";
import {guardDlpTransfer} from "@/lib/dlp-transfer-service";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {z} from "zod";

const privateHeaders={"Cache-Control":"private, no-store","Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff"};
export async function GET(request:Request){
  try{
    const access=await academyAccess();
    const {organisationId,userId}=access;
    const params=new URL(request.url).searchParams;
    if(params.has("certificate")){
      const row=await certificateRecord(access,z.uuid().parse(params.get("certificate")));
      const bytes=await certificatePdf(row);
      const headers=await guardDlpTransfer({organisationId,actorId:userId,resourceId:row.id,channel:"DOWNLOAD",classification:"confidential",byteLength:bytes.length});
      await db.auditEvent.create({data:{organisationId,actorId:userId,action:"academy.certificate_downloaded",entityType:"AcademyProgress",entityId:row.id}});
      return new Response(new Uint8Array(bytes),{headers:{...headers,...privateHeaders,"Content-Type":"application/pdf",
        "Content-Disposition":'attachment; filename="STOR24-participation-'+row.id+'.pdf"'}});
    }
    const course=eventSchema.shape.course.parse(params.get("course"));
    const {before,after,script}=material(course);
    if(params.has("script")){
      const bridge=await readFile(join(process.cwd(),"private/staff-training/academy.js"),"utf8");
      return new Response(bridge+"\n"+script,{headers:{...privateHeaders,"Content-Type":"text/javascript; charset=utf-8"}});
    }
    const rows=await db.academyProgress.findMany({where:{organisationId,userId,course,version}});
    const evidence=Object.assign({},...rows.map(row=>row.evidence)) as Evidence;
    const data=JSON.stringify({course,version,evidence,userId}).replaceAll("<","\\u003c");
    const html=before.replace("STOR24_STAFF_TRAINING.html","?course=troubleshooting").replace("STOR24_OPERATIONS_TRAINING.html","?course=operations")
      .replace("Progress is saved in this browser.","Your Academy records steps and practice attempts.")
      .replace('<button id="print"', '<a href="/operations/academy" class="edition">Academy</a><button id="print"')
      +'<script type="application/json" id="academy-data">'+data+'</script><script src="?course='+course+'&amp;script=1"></script>'+after;
    return new Response(html,{headers:{...privateHeaders,"Content-Type":"text/html; charset=utf-8"}});
  }catch(error){return authErrorResponse(error);}
}

export async function POST(request:Request){
  try{
    if(!sameOrigin(request) || !request.headers.get("content-type")?.startsWith("application/json")) throw new Error("FORBIDDEN");
    const access=await academyAccess();
    const body=await request.json();
    if(body?.actor!==access.userId) throw new Error("FORBIDDEN");
    if(new URL(request.url).searchParams.has("membership")){
      await changeAccess(access,changeSchema.parse({userId:body.userId,role:body.role}));
      return Response.json({ok:true});
    }
    // Refuse activity from a stale course tab after switching staff accounts.
    return Response.json(await saveActivity(access,eventSchema.parse(body.event)));
  }catch(error){
    if(error instanceof SyntaxError || error instanceof Error && error.message==="INVALID_EVENT") return Response.json({error:"Invalid activity"},{status:422});
    return authErrorResponse(error);
  }
}
