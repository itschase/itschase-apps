// Private catalog service, used by the synthetic or owner-preview Worker.
import { DurableObject } from "cloudflare:workers";
import {manifestInbox} from "./manifest-inbox.mjs";
import {BLACKLIST_COUNT_KEY,updateBlacklistCount} from "./blacklist-count.mjs";
import {manifestCatalog} from "./manifest-catalog.mjs";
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
const hosted=env=>env.BLOCKTOK_MANIFEST_HOSTED_PILOT==="enabled";
const activePilot=env=>hosted(env)&&Number(env.MANIFEST_PILOT_EXPIRES_AT)>Math.floor(Date.now()/1000)&&
    typeof env.MANIFEST_PILOT_SOURCE_IP==="string"&&env.MANIFEST_PILOT_SOURCE_IP.length>0;
const approvedConnection=(request,env)=>activePilot(env)&&
    request.headers.get("X-BlockTok-Pilot-Source")===env.MANIFEST_PILOT_SOURCE_IP;
const publicCatalog=env=>hosted(env)&&env.BLOCKTOK_MANIFEST_PUBLIC_RELEASE==="enabled";
const gateScope=(request,env)=>publicCatalog(env)?"public-release":approvedConnection(request,env)?"owner-pilot":null;
async function releaseThrottle(request,env,kind){
  // The Apps ingress overwrites this header with Cloudflare's connection address.
  // Keep network information out of catalog and inbox records.
  const network=request.headers.get("X-BlockTok-Pilot-Source");
  const binding=kind==="policy"?env.MANIFEST_POLICY_RATE:env.MANIFEST_PARTS_RATE;
  if(!network || network.length>64 || !/^[0-9A-Fa-f.:]+$/.test(network) || !binding)
    return json({error:"receiver_unavailable"},503);
  try {
    if((await binding.limit({key:network})).success) return null;
    return Response.json({error:"try_again_later"},{status:429,headers:{"Cache-Control":"no-store","Retry-After":"60"}});
  }catch{return json({error:"receiver_unavailable"},503);}
}
const hostedPolicy=(v,t,src,r)=>v===1 && ["shop","series"].includes(t) &&
    ["auto","manual"].includes(src) && r==="native_"+t+"_binding";
const runStub=env=>env.MANIFEST_STAGE_RUNNER.getByName("catalog");
export class ManifestStageRunner extends DurableObject {
  busy=false;
  async blacklistCount(){
    const saved=await this.ctx.storage.get(BLACKLIST_COUNT_KEY);
    if(saved!==undefined)return saved;
    // First-use bootstrap only. Once saved, public reads never query D1.
    if(this.busy)return null;
    this.busy=true;
    try{
      const state=await this.ctx.storage.get([BLACKLIST_COUNT_KEY,"blacklistCountBootstrapAfter"]);
      if(state.has(BLACKLIST_COUNT_KEY))return state.get(BLACKLIST_COUNT_KEY);
      if((state.get("blacklistCountBootstrapAfter")??0)>Date.now())return null;
      await this.ctx.storage.put("blacklistCountBootstrapAfter",Date.now()+60_000);
      return (await updateBlacklistCount(this.ctx.storage,this.env.MANIFEST_DB)).count;
    }catch{return null;}finally{this.busy=false;}
  }
  async refreshBlacklistCount(){
    if(this.busy)return {busy:true};
    this.busy=true;
    try{
      const result=await updateBlacklistCount(this.ctx.storage,this.env.MANIFEST_DB);
      await this.ctx.storage.delete("blacklistCountDue");
      return result;
    } finally{this.busy=false;}
  }
  async status(){
    const entries=await this.ctx.storage.get(["active","lastRun","dailyDue","lastManual"]);
    const active=entries.get("active");
    const next=new Date();
    next.setUTCHours(4,15,0,0);
    if(next.getTime()<=Date.now()) next.setUTCDate(next.getUTCDate()+1);
    return {nextRunAt:next.toISOString(), active:active?{
      source:active.source??"scheduled", startedAt:active.cutoff, phase:active.phase??"preparing",
      retrying:!!active.errorAt
    }:null, dailyQueued:entries.has("dailyDue"), last:entries.get("lastRun")??null,
    manualReadyAt:(entries.get("lastManual")??0)+60_000};
  }
  async enqueueManual(now){
    if(this.busy) return {status:"busy"};
    this.busy=true;
    try {
      const items=await this.ctx.storage.get(["active","dailyDue","lastManual"]);
      if(items.has("active")||items.has("dailyDue")) return {status:"busy"};
      const retryAfter=(items.get("lastManual")??0)+60_000-now;
      if(retryAfter>0) return {status:"cooldown",retryAfter:Math.ceil(retryAfter/1000)};
      const run={runId:"manual-"+crypto.randomUUID(),cutoff:now,source:"manual",phase:"queued"};
      // Set the alarm before accepting the command. It still observes the
      // same durable active run that scheduled work uses.
      await this.ctx.storage.setAlarm(now+1000);
      await this.ctx.storage.put({active:run,lastManual:now});
      return {status:"queued",startedAt:now};
    } finally{this.busy=false;}
  }
  async schedule(now){
    const queued=await this.ctx.storage.get("dailyDue");
    if(!queued || queued<now) await this.ctx.storage.put("dailyDue",now);
    if(this.busy){
      await this.ctx.storage.setAlarm(Date.now()+2000);
      return;
    }
    await this.run(now,true);
  }
  async run(now,resumeOnly=false){
    if (this.busy) return {status:"busy"};
    this.busy=true;
    let run;
    try {
      const entries=await this.ctx.storage.get(["active","dailyDue"]);
      const active=entries.get("active");
      const due=entries.get("dailyDue");
      if (!active && !due && resumeOnly) return {status:"idle"};
      const cutoff=due??now;
      run=active??{runId:new Date(cutoff).toISOString().slice(0,10),cutoff,source:"scheduled",phase:"preparing"};
      if (!active) await this.ctx.storage.put("active",run);
      if (due && run.cutoff===due && run.source!=="manual") await this.ctx.storage.delete("dailyDue");
      if (!resumeOnly || !active) await this.ctx.storage.setAlarm(Date.now()+60_000);
      const {runId,cutoff:sealedCutoff}=run;
      const result=await runManifestStage({bucket:this.env.MANIFEST_INBOX,db:this.env.MANIFEST_DB,
        runId,cutoff:sealedCutoff,evidencePolicy:hosted(this.env)?hostedPolicy:stagePolicy,requireFixture:!hosted(this.env)});
      if (result.status==="pending") {
        await this.ctx.storage.put("active",{runId,cutoff:sealedCutoff,source:run.source,phase:result.phase});
        await this.ctx.storage.setAlarm(Date.now()+2_000);
        return {...result,runId};
      }
      const stats=result.stats;
      const last={source:run.source??"scheduled",startedAt:sealedCutoff,finishedAt:Date.now(),
        status:result.complete>0?"complete":"empty",batches:result.complete,
        deferredBatches:result.incomplete+result.conflicted+result.deferred,
        received:stats?.receivedRecords??(result.complete===0?0:null),
        added:stats&&Number.isSafeInteger(stats.moved)?stats.candidates-stats.alreadyKnown-stats.moved:result.complete===0?0:null,
        duplicates:Number.isSafeInteger(stats?.receivedRecords)
          ?stats.receivedRecords-stats.candidates-stats.conflicts-stats.invalid+stats.alreadyKnown:result.complete===0?0:null,
        moved:stats?.moved??(result.complete===0?0:null),conflictingHandles:stats?.conflicts??0};
      // Publish only a committed catalog total, never raw intake or usernames.
      if(hosted(this.env)){
        try {
          await updateBlacklistCount(this.ctx.storage,this.env.MANIFEST_DB);
          await this.ctx.storage.delete("blacklistCountDue");
        } catch {
          await this.ctx.storage.put("blacklistCountDue",true);
          // A stale public badge must not hold the committed catalog run open.
          await this.ctx.storage.setAlarm(Date.now()+300_000);
        }
      }
      await this.ctx.storage.put("lastRun",last);
      await this.ctx.storage.delete("active");
      if(await this.ctx.storage.get("dailyDue")) await this.ctx.storage.setAlarm(Date.now()+1000);
      // An already-set watchdog may wake once and find nothing to do. Do
      // not delete it here: a concurrent cron delivery can have just armed it.
      return {status:"complete",runId,...result};
    } catch(error){
      if(run){
        await this.ctx.storage.put("active",{...run,errorAt:Date.now()});
        await this.ctx.storage.setAlarm(Date.now()+60_000);
      }
      throw error;
    } finally {this.busy=false;}
  }
  async alarm(){
    if (this.busy) {await this.ctx.storage.setAlarm(Date.now()+2_000);return;}
    await this.run(Date.now(),true);
    const entries=await this.ctx.storage.get(["active","dailyDue","blacklistCountDue"]);
    if(entries.has("active")||entries.has("dailyDue")||!entries.has("blacklistCountDue"))return;
    try{const result=await this.refreshBlacklistCount();if(!result.busy)return;}catch{}
    const next=Date.now()+300_000, existing=await this.ctx.storage.getAlarm();
    if(existing===null||existing>next)await this.ctx.storage.setAlarm(next);
  }
}
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(hosted(env)){
      if(path==="/internal/manifest/status"&&request.method==="GET")
        return json({state:publicCatalog(env)?"public_release":activePilot(env)?"owner_pilot":"disabled",acceptingUploads:publicCatalog(env)||activePilot(env),method:"POST",path:"/api/blocktok/v1/manifest/parts"});
      // No public hostname or routes. Apps calls this after admin authentication.
      if(path==="/internal/manifest/blacklist-count"&&request.method==="GET"){
        const count=await runStub(env).blacklistCount();
        return Number.isSafeInteger(count)&&count>=0?json({count}):json({error:"not_ready"},503);
      }
      if(path==="/internal/manifest/blacklist-count"&&request.method==="POST"){
        try {const result=await runStub(env).refreshBlacklistCount();return json(result,result.busy?409:200);}
        catch{return json({error:"manifest_unavailable"},503);}
      }
      if(path==="/internal/manifest/catalog"&&request.method==="GET")
        return manifestCatalog(request,env.MANIFEST_DB);
      if(path==="/internal/manifest/inbox"&&request.method==="GET")
        return manifestInbox(request,env.MANIFEST_INBOX);
      if(path==="/internal/manifest/processing"&&request.method==="GET")
        return json(await runStub(env).status());
      if(path==="/internal/manifest/processing"&&request.method==="POST"){
        const result=await runStub(env).enqueueManual(Date.now());
        return json(result,result.status==="busy"?409:result.status==="cooldown"?429:202);
      }
      const scope=gateScope(request,env);
      if(!scope)return json({error:"not_found"},404);
      if(path==="/api/blocktok/v1/policy"&&request.method==="GET"){
        const q=new URL(request.url).searchParams;
        if(q.size!==2||q.getAll("version").length!==1||q.getAll("preview").length!==1)
          return json({error:"invalid_version"},400);
        if(scope==="public-release"){
          if(q.get("version")!==env.MANIFEST_STAGE_CLIENT_VERSION||q.get("preview")!==env.MANIFEST_STAGE_CLIENT_PREVIEW)
            return json({error:"unsupported_build"},403);
          const limited=await releaseThrottle(request,env,"policy");
          if(limited)return limited;
        }
        try{
          const p=await issueStageManifestPolicy(env,q.get("version"),q.get("preview"),Math.floor(Date.now()/1000),scope);
          return p?json(p):json({error:"unsupported_build"},403);
        }catch{return json({error:"policy_unavailable"},503);}
      }
      if(path==="/api/blocktok/v1/manifest/parts"){
        if(scope==="public-release"&&request.method==="POST"){
          if(!await verifyStageManifestCapability(request,env,Math.floor(Date.now()/1000),scope))
            return json({error:"unauthorized"},401);
          const limited=await releaseThrottle(request,env,"parts");
          if(limited)return limited;
          return receiveManifestPart(request,{bucket:env.MANIFEST_INBOX,
            authorize:()=>true,evidencePolicy:hostedPolicy});
        }
        return receiveManifestPart(request,{bucket:env.MANIFEST_INBOX,
          authorize:req=>verifyStageManifestCapability(req,env,Math.floor(Date.now()/1000),scope),
          evidencePolicy:hostedPolicy});
      }
      return json({error:"not_found"},404);
    }
    if (env.BLOCKTOK_MANIFEST_LOCAL_STAGE!=="enabled") return json({error:"not_found"},404);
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
    if (hosted(env)) await runStub(env).schedule(event.scheduledTime);
    else if (env.BLOCKTOK_MANIFEST_LOCAL_STAGE==="enabled") await runStub(env).run(event.scheduledTime);
  }
};
