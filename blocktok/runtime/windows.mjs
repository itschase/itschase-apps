const WINDOW=30*60_000, WEEK=7*86400_000, RETENTION=7*86400;
const ISSUE_API="https://api.github.com/repos/itschase/BlockTok/issues";
const noStore={"Cache-Control":"private, no-store"};
const answer=(body,status=200,headers={})=>Response.json(body,{status,headers:{...noStore,...headers}});
const retry=()=>answer({error:"publication_pending"},503,{"Retry-After":"60"});
const validGroup=id=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);
const groupKey=id=>"window:"+id;
const memberKey=id=>"member:"+id;
const logPrefix=id=>"diag-group:"+id+":";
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
  async accept({marker,sequence,digest,rows,report,prior}){
    const now=this.now(), k=memberKey(marker);
    const member=await this.storage.get(k)??{receipt:prior,pending:{},expiresAt:now+WEEK};
    if(sequence===member.receipt?.sequence)
      return member.receipt.digest===digest?answer(member.receipt):answer({error:"batch_changed"},409);
    const pending=member.pending[sequence];
    if(pending){
      if(pending.digest!==digest)return answer({error:"batch_changed"},409);
      const group=await this.storage.get(groupKey(pending.group));
      if(!group)return answer({error:"window_expired"},409);
      if(!group.issue){await this.reschedule();return retry();}
      if(sequence!==(member.receipt?.sequence??0)+1)return answer({error:"batch_out_of_order"},409);
      const receipt={published:true,sequence,digest,rows,issue:group.issue};
      delete member.pending[sequence];member.receipt=receipt;
      await this.storage.put(k,member);
      return answer(receipt,201);
    }
    const head=Math.max(member.receipt?.sequence??0,...Object.keys(member.pending).map(Number));
    if(sequence!==head+1)return answer({error:"batch_out_of_order"},409);
    let group=member.open?await this.storage.get(groupKey(member.open)):null;
    if(group&&!group.issue&&(group.sealed||now>=group.dueAt)){await this.reschedule();return retry();}
    if(!group||group.issue)group={id:crypto.randomUUID(),targetIssue:group?.issue??member.receipt?.issue??null,dueAt:now+WINDOW,retryAt:now+WINDOW,expiresAt:now+WEEK,logs:0,rows:0,firstAt:now};
    const reportKey=logPrefix(group.id)+marker+":"+String(sequence).padStart(6,"0");
    await this.env.REPORTS.put(reportKey,JSON.stringify({receivedAt:asTime(now),report}),{expirationTtl:RETENTION});
    member.pending[sequence]={group:group.id,digest};member.open=group.id;member.expiresAt=group.expiresAt;
    group.logs++;group.rows+=rows;
    const alarm=await this.storage.getAlarm();
    if(alarm===null||alarm>group.dueAt)await this.storage.setAlarm(group.dueAt);
    await this.storage.put({[k]:member,[groupKey(group.id)]:group});
    return retry();
  }
  status(){return this.within(()=>this.snapshot());}
  async snapshot(){
    const groups=[...(await this.storage.list({prefix:"window:"})).values()];
    const pending=groups.filter(group=>!group.issue);
    return {pendingWindows:pending.length,pendingReports:pending.reduce((n,g)=>n+g.logs,0),
      nextAt:pending.length?asTime(Math.min(...pending.map(g=>g.retryAt))):null,
      reconciling:pending.filter(g=>g.attemptedAt).length};
  }
  flush(){return this.within(async()=>{
    const groups=[...(await this.storage.list({prefix:"window:"})).values()].filter(g=>!g.issue).sort((a,b)=>a.firstAt-b.firstAt);
    if(groups.length&&(groups[0].retryAt<=this.now()||!groups[0].sealed))await this.file(groups[0]);
    await this.reschedule();
    return this.snapshot();
  });}
  alarm(){return this.within(async()=>{
    const now=this.now(), groups=[...(await this.storage.list({prefix:"window:"})).values()];
    for(const group of groups.filter(g=>g.expiresAt<=now)){
      await this.storage.delete(groupKey(group.id));
    }
    // Clear expired session markers only with completed/expired windows, not at intake.
    if(groups.some(g=>g.expiresAt<=now)){
      const members=await this.storage.list({prefix:"member:"});
      for(const [key,m] of members)if(m.expiresAt<=now)await this.storage.delete(key);
    }
    const due=groups.filter(g=>!g.issue&&g.retryAt<=now&&g.expiresAt>now).sort((a,b)=>a.firstAt-b.firstAt);
    for(const group of due.slice(0,3))await this.file(group);
    await this.reschedule();
  });}
  async file(group){
    const now=this.now(), key=groupKey(group.id);
    const marker="<!-- blocktok-diagnostic-window:"+group.id+" -->";
    const host="https://apps.itschase.workers.dev";
    const body=marker+"\nBlockTok diagnostic intake window beginning "+asTime(group.firstAt)+".\n\n"+
      "Received "+group.logs+" report batch(es) and "+group.rows+" event(s) before filing. Full diagnostics and later batches are kept out of the public issue.\n\n"+
      "[Download full diagnostics (.log, Apps admin sign-in required)]("+host+"/api/admin/blocktok/diagnostic-log/"+group.id+")";
    group.sealed=true;
    const save=()=>this.storage.put(key,group);
    const postpone=async(seconds=60)=>{group.retryAt=now+1000*seconds;await save();};
    // Persist the sealed window and its reconciliation timer before any external write.
    await postpone();
    await this.reschedule();
    const call=(url,payload)=>fetch(url,{method:payload?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(6000),
      headers:{Accept:"application/vnd.github+json","Content-Type":"application/json","X-GitHub-Api-Version":"2026-03-10",
        "User-Agent":"BlockTok-Diagnostic-Intake",Authorization:"Bearer "+this.env.GITHUB_ISSUE_CREATE_TOKEN},
      ...(payload?{body:JSON.stringify(payload)}:{})});
    const target=group.targetIssue?ISSUE_API+"/"+group.targetIssue+"/comments":ISSUE_API;
    const valid=row=>!!row?.body?.startsWith(marker)&&(group.targetIssue?Number.isSafeInteger(row?.id):!row.pull_request&&Number.isSafeInteger(row.number)&&row.number>0);
    if(!this.env.GITHUB_ISSUE_CREATE_TOKEN)return;
    try{
      let issue;
      if(group.attemptedAt){
        const recent=await call(target+"?per_page=100&since="+encodeURIComponent(asTime(group.attemptedAt-2000))+(group.targetIssue?"":"&state=all&sort=created&direction=desc"));
        if(!recent.ok)return;
        const records=await recent.json();
        issue=Array.isArray(records)?records.find(valid):null;
        if(!issue)return; // Never repeat an ambiguous issue POST.
      }else{
        if(!(await this.env.REPORT_LIMIT.limit({key:"blocktok-issue-create:global"})).success)return;
        group.attemptedAt=now;
        await save();
        const rsp=await call(target,group.targetIssue?{body}:{title:"BlockTok diagnostic intake ("+group.id.slice(0,8)+")",body,labels:["bug"]});
        if(rsp.status!==201){
          if([400,401,403,404,410,422,429].includes(rsp.status))delete group.attemptedAt;
          const wait=Number(rsp.headers.get("Retry-After"));
          await postpone(wait>60?Math.min(wait,86400):60);
          return;
        }
        issue=await rsp.json();
        if(!valid(issue))return;
      }
      group.issue=group.targetIssue??issue.number;
      await save();
    }catch{/* Preserve the durable attempt marker and reconcile after the timeout. */}
  }
  async log(id){
    if(!validGroup(id)||!await this.storage.get(groupKey(id)))return answer({error:"not_found"},404);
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
