"use strict";
// Served only with the authenticated course. Standalone files retain local progress.
window.storAcademy = (() => {
  const {course,version,evidence,userId}=JSON.parse(document.getElementById("academy-data").textContent);
  const reading={},passed=[],answers=[];
  for(const [id,entry] of Object.entries(evidence)){
    reading[id]={steps:entry.steps,completed:!!entry.reviewed};
    if(entry.quiz) passed.push(id);
    for(const [key,value] of Object.entries(entry.exercises)) if(value) answers.push([id+"/"+key,true]);
  }
  const status=document.createElement("button");
  status.type="button";
  status.setAttribute("aria-live","polite");
  status.style.cssText="color:#ffe2bc;font-size:12px;line-height:1.2";
  document.querySelector(".head-actions").prepend(status);
  status.textContent="Synced";
  const queue=[];
  let sending=false;
  async function sync(){
    if(sending || !queue.length) return;
    sending=true;
    try {
      while(queue.length){
        status.textContent="Saving…";
        const res=await fetch("/api/v1/academy",{method:"POST",headers:{"Content-Type":"application/json"},
          keepalive:true,body:JSON.stringify({actor:userId,event:queue[0]})});
        if(!res.ok) throw Error("Save failed");
        const saved=await res.json();
        queue.shift();
        status.textContent="Saved · "+saved.done+"/"+saved.total;
        status.title="Section participation · learning steps and exercises";
        if(saved.certificate){
          const link=document.createElement("a");
          link.className="edition";
          link.href="?certificate="+saved.certificate;
          link.textContent="Download certificate";
          link.id="academy-award";
          document.getElementById(link.id)?.remove();
          status.after(link);
        }else document.getElementById("academy-award")?.remove();
      }
    } catch {
      status.textContent="Unsaved · Retry";
      status.title="Check your connection and staff login, then retry here.";
    } finally { sending=false; }
  }
  status.onclick=sync;
  window.addEventListener("online",sync);
  window.addEventListener("beforeunload",event=>{
    if(queue.length){event.preventDefault();event.returnValue=true;}
  });
  window.addEventListener("pageshow",event=>{if(event.persisted) location.reload();});
  return {reading,passed,answers,record(lesson,kind,position,choice){
    queue.push({course,version,lesson,kind,position,choice});
    sync();
  }};
})();
