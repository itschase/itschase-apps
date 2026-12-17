// Local-only Cloudflare rehearsal. Not imported by production Apps.
import { DurableObject } from "cloudflare:workers";
import {receiveManifestPart} from "./manifest-intake.mjs";
import {runManifestStage} from "./manifest-stage-runner.mjs";
import {issueStageManifestPolicy,verifyStageManifestCapability} from "./manifest-stage-policy.mjs";

const json=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const stagePolicy=(v,t,src,r)=>v===1 && ["shop","series"].includes(t) &&
  ["auto","manual"].includes(src) && (r === "fixture_"+t || r === "native_"+t+"_binding");
const authorize=async (request,secret)=>{
  const header=request.headers.get("Authorization")??"";
  if (typeof secret!=="string" || secret.length<32 || header.length>512 || !header.startsWith("Bearer ")) return false;
  const enc=new TextEncoder();
  const [a,b]=await Promise.all([header.slice(7),secret].map(async s=>new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)))));
  let difference=0;
  for(let i=0;i<a.length;i++) difference|=a[i]^b[i];
  return difference===0;
};
const runStub=env=>env.MANIFEST_STAGE_RUNNER.getByName("catalog");
export class ManifestStageRunner extends DurableObject {
  busy=false;
  async run(now,resumeOnly=false){
    if (this.busy) return {status:"busy"};
    this.busy=true;
    try {
      const day=new Date(now).toISOString().slice(0,10);
      const active=await this.ctx.storage.get("active");
      if (!active && resumeOnly) return {status:"idle"};
      const run=active??{runId:day,cutoff:now};
      if (!active) await this.ctx.storage.put("active",run);
      if (!resumeOnly) await this.ctx.storage.setAlarm(Date.now()+60_000);
      const result=await runManifestStage({bucket:this.env.MANIFEST_INBOX,db:this.env.MANIFEST_DB,
        ...run,evidencePolicy:stagePolicy});
      if (result.status==="pending") {
        await this.ctx.storage.setAlarm(Date.now()+2_000);
        return {...result,runId:run.runId};
      }
      await this.ctx.storage.delete("active");
      await this.ctx.storage.deleteAlarm();
      return {status:"complete",runId:run.runId,...result};
    } finally {this.busy=false;}
  }
  async alarm(){
    if (this.busy) {await this.ctx.storage.setAlarm(Date.now()+2_000);return;}
    await this.run(Date.now(),true);
  }
}
export default {
  async fetch(request,env){
    if (env.BLOCKTOK_MANIFEST_LOCAL_STAGE!=="enabled") return json({error:"not_found"},404);
    const path=new URL(request.url).pathname;
    if (path==="/api/blocktok/v1/policy" && request.method==="GET") {
      if (!await authorize(request,env.MANIFEST_STAGE_ISSUER_KEY)) return json({error:"unauthorized"},401);
      const query=new URL(request.url).searchParams;
      try {
        if(query.getAll("version").length!==1||query.getAll("preview").length!==1)
          return json({error:"invalid_version"},400);
        const response=await issueStageManifestPolicy(env,query.get("version"),query.get("preview"));
        return response?json(response):json({error:"unsupported_build"},403);
      } catch {return json({error:"policy_unavailable"},503);}
    }
    if (path==="/api/blocktok/v1/manifest/parts")
      return receiveManifestPart(request,{bucket:env.MANIFEST_INBOX,
        authorize:req=>verifyStageManifestCapability(req,env),evidencePolicy:stagePolicy,isSynthetic:true});
    if (path==="/internal/blocktok/manifest/v1/parts")
      return receiveManifestPart(request,{bucket:env.MANIFEST_INBOX,
        authorize:req=>authorize(req,env.MANIFEST_STAGE_INGRESS_KEY),evidencePolicy:stagePolicy,
        // This rehearsal only takes explicitly named synthetic accounts.
        isSynthetic:true});
    if (path==="/internal/blocktok/manifest/v1/run" && request.method==="POST"){
      if (!await authorize(request,env.MANIFEST_STAGE_RUN_KEY)) return json({error:"unauthorized"},401);
      try {const result=await runStub(env).run(Date.now());return json(result,result.status==="busy"?409:result.status==="pending"?202:200);}
      catch {return json({error:"run_pending_retry"},503);}
    }
    return json({error:"not_found"},404);
  },
  async scheduled(event,env){
    if (env.BLOCKTOK_MANIFEST_LOCAL_STAGE==="enabled") await runStub(env).run(event.scheduledTime);
  }
};
