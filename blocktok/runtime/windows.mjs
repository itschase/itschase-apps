import { eligibleDiagnosticPublicMode, publicDiagnosticTranscript, validatedDiagnosticVersion } from "./receiver.mjs";

const WINDOW=30*60_000, WEEK=7*86400_000, RETENTION=7*86400;
const GITHUB_BODY_BYTES=49_000, MAX_PUBLIC_BATCHES=100, MAX_TITLE_RECOVERY_BATCHES=12;
const size=value=>new TextEncoder().encode(value).length;
const inlineMode=mode=>mode==="inline-v1:session"||mode==="inline-v1:manual";
async function publicPayloadDigest(report){
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(report)));
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
}
const ISSUE_API="https://api.github.com/repos/itschase/BlockTok/issues";
const versionLabel=value=>typeof value==="string"&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)?value:null;
const noStore={"Cache-Control":"private, no-store"};
const answer=(body,status=200,headers={})=>Response.json(body,{status,headers:{...noStore,...headers}});
const retry=()=>answer({error:"publication_pending"},503,{"Retry-After":"60"});
const validGroup=id=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);
const storedKey=(marker,n)=>"stored:"+marker+":"+n;
const accepted=(sequence,digest,rows)=>answer({accepted:true,sequence,digest,rows},202);
const groupKey=id=>"window:"+id;
const memberKey=id=>"member:"+id;
const logPrefix=id=>"diag-group:"+id+":";
const stageKey=key=>key.replace(/^diag-group:/,"diag-stage:");
const asTime=date=>new Date(date).toISOString();

export class DiagnosticWindows {
  constructor(storage,env,now=Date.now){this.storage=storage;this.env=env;this.now=now;this.tail=Promise.resolve();}
  within(fn){
    const result=this.tail.then(fn,fn);
    this.tail=result.catch(()=>{});
    return result;
  }
  async reschedule(){
    const groups=await this.storage.list({prefix:"window:"});
    let next=Infinity;
    for(const group of groups.values())next=Math.min(next,group.issue?group.expiresAt:group.retryAt);
    if(Number.isFinite(next))await this.storage.setAlarm(Math.max(next,this.now()+1000));
  }
  publish(batch){return this.within(()=>this.accept(batch));}
  async accept({marker,sequence,digest,rows,report,prior,storedAck=false,publicMode=null,version=null}){
    const now=this.now(), k=memberKey(marker), proofKey=storedKey(marker,sequence);
    const member=await this.storage.get(k)??{receipt:prior,pending:{},expiresAt:now+WEEK};
    const publicSubmission=eligibleDiagnosticPublicMode(report,publicMode,storedAck);
    const saved=await this.storage.get(proofKey);
    const priorMode=saved?.publication??null;
    // An explicit grant (or its absence) belongs to the first durable acceptance.
    if((inlineMode(publicSubmission)||inlineMode(priorMode))&&
        (saved||member.pending[sequence]||sequence===member.receipt?.sequence)&&priorMode!==publicSubmission)
      return answer({error:"publication_mode_changed"},409);
    if(sequence===member.receipt?.sequence)
      return member.receipt.digest===digest?answer(member.receipt):answer({error:"batch_changed"},409);
    const pending=saved??member.pending[sequence];
    if(pending){
      if(pending.digest!==digest)return answer({error:"batch_changed"},409);
      const group=await this.storage.get(groupKey(pending.group));
      if(!group)return answer({error:"window_expired"},409);
      if(storedAck){
        if(group.publicMode&&!inlineMode(publicSubmission)){group.publicMode=null;await this.storage.put(groupKey(group.id),group);}
        // Opting in on a replay of old TTL-based intake must preserve the raw log before promising storage.
        if(!saved?.persistent){
          const key=logPrefix(group.id)+marker+":"+String(sequence).padStart(6,"0");
          await this.pin(group,sequence,key,proofKey,digest,JSON.stringify({receivedAt:asTime(now),report,publication:priorMode}));
          await this.reschedule();
        }
        return accepted(sequence,digest,rows);
      }
      if(!group.issue){await this.reschedule();return retry();}
      if(sequence!==(member.receipt?.sequence??0)+1)return answer({error:"batch_out_of_order"},409);
      const receipt={published:true,sequence,digest,rows,issue:group.issue};
      delete member.pending[sequence];member.receipt=receipt;member.issue=group.issue;
      await this.storage.put(k,member);
      return answer(receipt,201);
    }
    const head=Math.max(member.acceptedThrough??0,member.receipt?.sequence??0,...Object.keys(member.pending).map(Number));
    if(sequence!==head+1)return answer({error:"batch_out_of_order"},409);
    const acceptedVersion=version===report?.blocktok?versionLabel(version):null;
    let group=member.open?await this.storage.get(groupKey(member.open)):null;
    const closed=group&&(group.issue||group.sealed||now>=group.dueAt);
    if(closed&&!group.issue&&!storedAck){await this.reschedule();return retry();}
    if(!group||closed){
      group={id:crypto.randomUUID(),targetIssue:group?.issue??member.issue??member.receipt?.issue??null,
        ...(group&&!group.issue?{after:group.id}:{}),
        member:k,dueAt:now+WINDOW,retryAt:now+WINDOW,expiresAt:now+WEEK,logs:0,rows:0,firstAt:now,publicMode:publicSubmission,firstSequence:sequence,version:acceptedVersion};
    }
    const reportKey=logPrefix(group.id)+marker+":"+String(sequence).padStart(6,"0");
    if(group.publicMode!==publicSubmission)group.publicMode=null;
    if(Object.hasOwn(group,"version")&&group.version!==acceptedVersion)group.version=null;
    const value=JSON.stringify({receivedAt:asTime(now),report,publication:publicSubmission});
    // Stage with TTL so no orphaned raw object survives a failed metadata commit.
    await this.env.REPORTS.put(storedAck?stageKey(reportKey):reportKey,value,{expirationTtl:RETENTION});
    if(!storedAck)member.pending[sequence]={group:group.id,digest};
    else {
      group.persistent=true;
      group.pins={...group.pins,[sequence]:{reportKey,proofKey,digest}};
    }
    member.acceptedThrough=sequence;member.open=group.id;member.expiresAt=group.expiresAt;
    group.logs++;group.rows+=rows;
    const alarm=await this.storage.getAlarm();
    if(alarm===null||alarm>group.dueAt)await this.storage.setAlarm(group.dueAt);
    const proof={group:group.id,digest,persistent:false,publication:publicSubmission,...(publicSubmission?{publicDigest:await publicPayloadDigest(report)}:{})};
    await this.storage.put({[k]:member,[groupKey(group.id)]:group,[proofKey]:proof});
    if(!storedAck)return retry();
    // The client may now discard its local copy, so pin the indexed log until it is filed.
    await this.pin(group,sequence,reportKey,proofKey,digest,value);
    return accepted(sequence,digest,rows);
  }
  async pin(group,sequence,reportKey,proofKey,digest,value){
    // Staging and publication use different KV keys, avoiding per-key write-rate limits.
    const proof=await this.storage.get(proofKey);
    if(proof&&(proof.group!==group.id||proof.digest!==digest))throw Error("inconsistent_diagnostic_proof");
    if(inlineMode(proof?.publication)){
      const data=JSON.parse(value);
      if(data.publication!==proof.publication||!proof.publicDigest||
          proof.publicDigest!==await publicPayloadDigest(data.report))throw Error("inconsistent_diagnostic_publication");
    }
    await this.env.REPORTS.put(reportKey,value);
    if(group.pins)delete group.pins[sequence];
    group.persistent=true;
    await this.storage.put({[groupKey(group.id)]:group,[proofKey]:{...proof,group:group.id,digest,persistent:true}});
  }
  recoverOnce(){return this.within(async()=>{
    const key="recovered:startup-v1";
    if(await this.storage.get(key))return;
    await this.reschedule();
    await this.storage.put(key,true);
  });}
  status(){return this.within(async()=>{await this.reschedule();return this.snapshot();});}
  async snapshot(){
    const groups=[...(await this.storage.list({prefix:"window:"})).values()];
    const pending=groups.filter(group=>!group.issue);
    return {pendingWindows:pending.length,pendingReports:pending.reduce((n,g)=>n+g.logs,0),
      nextAt:pending.length?asTime(Math.min(...pending.map(g=>g.retryAt))):null,
      reconciling:pending.filter(g=>g.attemptedAt).length,
      lastError:pending.find(g=>g.lastError)?.lastError??null};
  }
  flush(){return this.within(async()=>{
    const groups=[...(await this.storage.list({prefix:"window:"})).values()].filter(g=>!g.issue).sort((a,b)=>a.firstAt-b.firstAt);
    if(groups.length&&(groups[0].retryAt<=this.now()||!groups[0].sealed))await this.file(groups[0]);
    await this.reschedule();
    return this.snapshot();
  });}
  flushAll(){return this.within(async()=>{
    const now=this.now();
    const groups=[...(await this.storage.list({prefix:"window:"})).values()];
    const ready=groups.filter(g=>!g.issue&&!g.sealed&&!g.attemptedAt&&(g.persistent||g.expiresAt>now));
    // Persist the request before returning. The alarm drains bounded batches
    // using the existing GitHub write budget, reconciliation, and retry rules.
    if(ready.length){
      const next=await this.storage.getAlarm();
      if(next===null||next>now+1000)await this.storage.setAlarm(now+1000);
      for(let i=0;i<ready.length;i+=64){
        await this.storage.put(Object.fromEntries(ready.slice(i,i+64).map(g=>[
          groupKey(g.id),{...g,sealed:true,retryAt:Math.min(now,g.retryAt)}
        ])));
      }
    }
    await this.reschedule();
    return {...await this.snapshot(),expeditedWindows:ready.length};
  });}
  alarm(){return this.within(async()=>{
    const now=this.now(), groups=[...(await this.storage.list({prefix:"window:"})).values()];
    const expired=new Set();
    for(const group of groups.filter(g=>g.expiresAt<=now&&(g.issue||!g.persistent)).slice(0,2)){
      // Legacy logs have KV expiry. New stored receipts keep logs until publication + seven days.
      if(group.persistent){
        let page,cursor;
        do {
          page=await this.env.REPORTS.list({prefix:logPrefix(group.id),limit:100,cursor});
          for(const {name} of page.keys)await this.env.REPORTS.delete(name);
          cursor=page.cursor;
        }while(!page.list_complete);
      }
      await this.storage.delete(groupKey(group.id));
      expired.add(group.id);
    }
    if(expired.size){
      const proofs=await this.storage.list({prefix:"stored:"});
      for(const [key,proof] of proofs)if(expired.has(proof.group))await this.storage.delete(key);
    }
    // Clear expired session markers only with completed/expired windows, not at intake.
    if(expired.size){
      const members=await this.storage.list({prefix:"member:"});
      for(const [key,m] of members)if(m.expiresAt<=now&&(!m.open||!await this.storage.get(groupKey(m.open))))await this.storage.delete(key);
    }
    const due=groups.filter(g=>!g.issue&&g.retryAt<=now&&(g.persistent||g.expiresAt>now)).sort((a,b)=>a.firstAt-b.firstAt);
    for(const group of due.slice(0,3))await this.file(group);
    await this.reschedule();
  });}
  async publicWindowBody(group, marker){
    if(!(["session","manual"].includes(group.publicMode)||inlineMode(group.publicMode))||!Number.isSafeInteger(group.logs)||group.logs<1||
        group.logs>MAX_PUBLIC_BATCHES||!Number.isSafeInteger(group.firstSequence)||group.firstSequence<1||
        !/^member:[a-f0-9]{64}$/.test(group.member??""))return null;
    const prefix=logPrefix(group.id), member=group.member.slice("member:".length), expected=[];
    for(let n=group.firstSequence;n<group.firstSequence+group.logs;n++)expected.push(prefix+member+":"+String(n).padStart(6,"0"));
    const header=marker+"\n\n"+String.fromCharCode(96).repeat(3)+"text\n";
    const tail="\n"+String.fromCharCode(96).repeat(3);
    let bytes=size(header)+size(tail), rows=0;
    const transcripts=[];
    try{
      const page=await this.env.REPORTS.list({prefix,limit:MAX_PUBLIC_BATCHES+1});
      if(page?.list_complete!==true||!Array.isArray(page.keys)||page.keys.length!==expected.length)return null;
      const actual=page.keys.map(entry=>entry.name).sort();
      if(expected.some((name,i)=>actual[i]!==name))return null;
      for(let i=0;i<expected.length;i++){
        const raw=await this.env.REPORTS.get(expected[i]);
        if(typeof raw!=="string")return null;
        const data=JSON.parse(raw);
        if(data.publication!==group.publicMode)return null;
        const proof=await this.storage.get(storedKey(member,group.firstSequence+i));
        if(proof?.group!==group.id||!proof.publicDigest||inlineMode(group.publicMode)&&proof.publication!==group.publicMode||
            proof.publicDigest!==await publicPayloadDigest(data.report))return null;
        const transcript=publicDiagnosticTranscript(data.report,group.publicMode);
        if(transcript===null)return null;
        rows+=data.report.events.length;
        const section="Batch "+(i+1)+" of "+expected.length+"\n"+transcript;
        bytes+=size(section)+(i?2:0);
        if(bytes>GITHUB_BODY_BYTES)return null;
        transcripts.push(section);
      }
      if(rows!==group.rows)return null;
      return header+transcripts.join("\n\n")+tail;
    }catch{return null;}
  }
  async windowVersion(group){
    if(Object.hasOwn(group,"version"))return versionLabel(group.version);
    // Older pending windows did not record a version. Require a complete, same-session
    // set of independently validated reports. Never infer a title from a partial list.
    if(!Number.isSafeInteger(group.logs)||group.logs<1||group.logs>MAX_TITLE_RECOVERY_BATCHES)return null;
    const prefix=logPrefix(group.id);
    try{
      const page=await this.env.REPORTS.list({prefix,limit:MAX_TITLE_RECOVERY_BATCHES+1});
      if(page?.list_complete!==true||!Array.isArray(page.keys)||page.keys.length!==group.logs)return null;
      let version=null, member=null, last=null, rows=0;
      const names=page.keys.map(entry=>entry.name).sort();
      for(const key of names){
        if(typeof key!=="string"||!key.startsWith(prefix))return null;
        const match=/^([a-f0-9]{64}):(\d{6})$/.exec(key.slice(prefix.length));
        if(!match)return null;
        const sequence=Number(match[2]);
        if(member!==null&&member!==match[1]||group.member&&group.member!==memberKey(match[1])||
            sequence<1||(last!==null&&sequence!==last+1))return null;
        member=match[1];last=sequence;
        const raw=await this.env.REPORTS.get(key);
        if(typeof raw!=="string")return null;
        const {report}=JSON.parse(raw);
        const verified=validatedDiagnosticVersion(report);
        if(!verified||version&&verified!==version)return null;
        version=verified;rows+=report.events.length;
      }
      return rows===group.rows?version:null;
    }catch{return null;}
  }
  async file(group){
    const now=this.now(), key=groupKey(group.id);
    const member=group.member?await this.storage.get(group.member):null;
    if(group.after){
      const before=await this.storage.get(groupKey(group.after));
      if(before&&!before.issue||!before&&!member?.issue&&!group.targetIssue){
        group.sealed=true;group.retryAt=now+60_000;
        await this.storage.put(key,group);
        return;
      }
      group.targetIssue=before?.issue??member?.issue??group.targetIssue;
    }else group.targetIssue=group.targetIssue??member?.issue??null;
    // An interrupted request may have indexed a staged blob but never acknowledged it.
    // Recover it before filing so a manual flush cannot post an incomplete log.
    try{
      for(const [sequence,pin] of Object.entries(group.pins??{}).slice(0,8)){
        const raw=await this.env.REPORTS.get(stageKey(pin.reportKey));
        if(raw!==null)await this.pin(group,sequence,pin.reportKey,pin.proofKey,pin.digest,raw);
      }
    }catch{/* Defer if the staging blob or KV is not currently readable. */}
    if(Object.keys(group.pins??{}).length){
      group.sealed=true;group.retryAt=now+60_000;
      await this.storage.put(key,group);
      return;
    }
    const marker="<!-- blocktok-diagnostic-window:"+group.id+" -->";
    const host="https://apps.itschase.workers.dev";
    const privateBody=marker+"\n\n[Download diagnostics (Apps admin sign-in required)](" +
      host+"/api/admin/blocktok/diagnostic-log/"+group.id+")";
    const body=await this.publicWindowBody(group,marker)??privateBody;
    group.sealed=true;
    const save=()=>this.storage.put(key,group);
    const postpone=async(seconds=60)=>{group.retryAt=now+1000*seconds;await save();};
    const defer=async(reason,seconds=60)=>{
      if(group.lastError!==reason)console.warn("BlockTok diagnostic publication deferred",reason);
      group.lastError=reason;await postpone(seconds);
    };
    // Persist the sealed window and its reconciliation timer before any external write.
    await postpone();
    await this.reschedule();
    const call=async(url,payload)=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),15_000);
      try{
        return await fetch(url,{method:payload?"POST":"GET",redirect:"manual",signal:controller.signal,
          headers:{Accept:"application/vnd.github+json","Content-Type":"application/json","X-GitHub-Api-Version":"2026-03-10",
            "User-Agent":"BlockTok-Diagnostic-Intake",Authorization:"Bearer "+this.env.GITHUB_ISSUE_CREATE_TOKEN},
          ...(payload?{body:JSON.stringify(payload)}:{})});
      }finally{clearTimeout(timer);}
    };
    const target=group.targetIssue?ISSUE_API+"/"+group.targetIssue+"/comments":ISSUE_API;
    const valid=row=>!!row?.body?.startsWith(marker)&&(group.targetIssue?Number.isSafeInteger(row?.id):!row.pull_request&&Number.isSafeInteger(row.number)&&row.number>0);
    if(!this.env.GITHUB_ISSUE_CREATE_TOKEN)return defer("github_credentials_unavailable",300);
    try{
      let issue;
      if(group.attemptedAt){
        const recent=await call(target+"?per_page=100&since="+encodeURIComponent(asTime(group.attemptedAt-2000))+(group.targetIssue?"":"&state=all&sort=created&direction=desc"));
        if(!recent.ok)return defer("github_reconcile_http_"+recent.status,300);
        const records=await recent.json();
        issue=Array.isArray(records)?records.find(valid):null;
        if(!issue){
          const editedMarker=Array.isArray(records)&&records.some(row=>row?.body?.includes(marker));
          const complete=Array.isArray(records)&&records.length<100&&!/rel="next"/.test(recent.headers.get("Link")??"");
          // Only recover once after an authoritative, complete negative search and
          // a five-minute grace period. Ambiguous or edited matches never replay.
          if(!editedMarker&&complete&&now-group.attemptedAt>=300_000&&!group.recoveryUsed){
            group.recoveryUsed=true;delete group.attemptedAt;
            return defer("github_retry_reconciled",1);
          }
          return defer("github_publication_unconfirmed",300);
        }
      }else{
        // The queue is serialized and processes at most three windows per wake.
        // Enforce the write budget durably here; do not depend on a request-colo
        // rate limiter when an alarm or cron wakes up without an HTTP request.
        const limitKey="github-write-budget", budget=await this.storage.get(limitKey);
        if(budget?.until>now && budget.count>=6)return defer("publication_budget");
        await this.storage.put(limitKey,budget?.until>now?{...budget,count:budget.count+1}:{until:now+60_000,count:1});
        const version=group.targetIssue?null:await this.windowVersion(group);
        group.attemptedAt=now;
        await save();
        const rsp=await call(target,group.targetIssue?{body}:{title:"BlockTok"+(version?" "+version:"")+" diagnostic session ("+group.id.slice(0,8)+")",body,labels:["bug"]});
        if(rsp.status!==201){
          if([400,401,403,404,410,422,429].includes(rsp.status))delete group.attemptedAt;
          const wait=Number(rsp.headers.get("Retry-After"));
          await defer("github_post_http_"+rsp.status,wait>60?Math.min(wait,86400):60);
          return;
        }
        issue=await rsp.json();
        if(!valid(issue))return defer("github_response_unconfirmed");
      }
      delete group.lastError;
      group.issue=group.targetIssue??issue.number;
      if(group.persistent)group.expiresAt=now+WEEK;
      if(member){
        member.issue=group.issue;member.expiresAt=Math.max(member.expiresAt,group.expiresAt);
        await this.storage.put({[key]:group,[group.member]:member});
      }else await save();
    }catch(error){
      const message=String(error?.message??"");
      const cause=/not a function|undefined/i.test(message)?"runtime_api":
        /request context|different request|I.O on behalf/i.test(message)?"request_context":
        /redirect/i.test(message)?"redirect":
        /timeout|abort/i.test(message)?"timeout":
        /network|connection|fetch/i.test(message)?"network":
        error instanceof TypeError?"type_error":"other_error";
      await defer((group.attemptedAt?"github_request_unconfirmed_":"publication_preflight_failed_")+cause);
    }
  }
  async log(id){
    const group=validGroup(id)?await this.storage.get(groupKey(id)):null;
    if(!group||group.issue&&group.expiresAt<=this.now())return answer({error:"not_found"},404);
    const kv=this.env.REPORTS;
    const prefix=logPrefix(id);
    const encoder=new TextEncoder();
    // One report per pull, bounded reads; no public file or secret-bearing URL.
    let page,cursor,index=0;
    return new Response(new ReadableStream({async pull(controller){
      while(true){
        if(!page||index===page.keys.length){
          if(page?.list_complete){controller.close();return;}
          page=await kv.list({prefix,limit:50,cursor});
          cursor=page.cursor;
          index=0;
          if(page.keys.length===0)continue;
        }
        const value=await kv.get(page.keys[index++].name);
        if(value!==null){controller.enqueue(encoder.encode(value+"\n"));return;}
      }
    }}),{headers:{...noStore,"Content-Type":"text/plain; charset=utf-8","Content-Disposition":'attachment; filename="blocktok-diagnostics-'+id+'.log"',"X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"}});
  }
}
