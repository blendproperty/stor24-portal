import { PDFDocument,rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {courses,type Course} from "./academy";

export async function certificatePdf(row:{recipient:string;issuedAt:Date;section:string;course:string;version:string;id:string}){
  const pdf=await PDFDocument.create();
  pdf.setTitle("STOR24 · Certificate of Participation");
  pdf.setCreationDate(row.issuedAt);
  pdf.registerFontkit(fontkit);
  const asset=(file:string)=>readFile(join(process.cwd(),"public","brand",file));
  const font=await pdf.embedFont(await asset("Satoshi-Variable.ttf"));
  const logo=await pdf.embedPng(await asset("stor24-logo-official-email-20260909.png"));
  const page=pdf.addPage([842,595]);
  const ink=rgb(.045,.18,.145),orange=rgb(1,.39,.08),paper=rgb(1,.99,.965);
  function line(text:string,x:number,y:number,size:number,width=600,color=ink){
    size=Math.min(size,size*width/font.widthOfTextAtSize(text,size));
    page.drawText(text,{font,x,y,size,color});
  }
  page.drawRectangle({x:0,y:0,width:842,height:595,color:paper});
  page.drawRectangle({x:0,y:0,width:23,height:595,color:orange});
  page.drawRectangle({x:709,y:0,width:133,height:595,color:ink});
  for(let i=0;i<7;i++){
    page.drawCircle({x:775,y:458-i*14,size:25+i*8,borderWidth:1.4,borderColor:orange});
  }
  page.drawImage(logo,{x:65,y:497,width:189,height:49.5});
  line("T R A I N I N G   /   A C A D E M Y",466,511,11,206);
  line("Certificate of Participation",65,411,45);
  line("Awarded to",66,361,15);
  line(row.recipient,64,302,40);
  page.drawRectangle({x:66,y:283,width:580,height:2,color:orange});
  line("for completing the learning steps and attempting the exercises in",66,248,15);
  line(row.section,65,203,28);
  line("STOR24   /   "+courses[row.course as Course]+"    ·    Edition "+row.version,66,173,15);
  line(row.issuedAt.toLocaleDateString("en-ZA",{dateStyle:"long",timeZone:"Africa/Johannesburg"}),66,102,17);
  line("Certificate ID    "+row.id,66,75,12);
  line("Participation only. Competency requires separate assessment.",66,49,11);
  if(process.env.APP_URL){
    const url=new URL("/operations/academy?verify="+row.id,process.env.APP_URL);
    const qr=await pdf.embedPng(await QRCode.toBuffer(url.href,{width:350,margin:4}));
    page.drawImage(qr,{x:726,y:66,width:98,height:98});
    line("Staff verification",735,45,11,83,paper);
  }
  return pdf.save();
}
