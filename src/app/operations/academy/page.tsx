import {academyAccess,certificateRecord,dashboard} from "@/lib/academy-service";
import {Academy} from "./academy";
import {notFound} from "next/navigation";
import {courses,type Course} from "@/lib/academy";
import "./academy.css";

export const metadata={title:"Training Academy"};

export default async function AcademyPage({searchParams}:{searchParams:Promise<{verify?:string;team?:string}>}){
  const access=await academyAccess(true);
  if(!access.enrolled) return <section className="academy"><h1>Training Academy</h1><p>Ask your organisation owner to enrol your staff account in the Academy.</p></section>;
  const {verify,team}=await searchParams;
  if(verify){
    const row=await certificateRecord(access,verify).catch((error)=>{
      if(error instanceof Error && error.message==="FORBIDDEN") notFound();
      throw error;
    });
    return <section className="academy"><div className="academyHero"><small>STOR24 / Verified participation</small>
      <h1>{row.recipient}</h1><h2>{row.section}</h2><p>{courses[row.course as Course]} · Edition {row.version}</p>
      <p>Issued {row.issuedAt.toLocaleDateString("en-ZA",{timeZone:"Africa/Johannesburg"})} · {row.id}</p>
      <a href="/operations/academy">Return to Academy</a></div></section>;
  }
  return <Academy initialTeam={access.manager && team==="1"} data={await dashboard(access)} actor={access.userId}/>;
}
