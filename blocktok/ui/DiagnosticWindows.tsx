import * as React from "react";
import { Button } from "@/components/ui/button";

type Queue = {pendingWindows:number;pendingReports:number;nextAt:string|null;reconciling:number;lastError?:string|null;expeditedWindows?:number};
const path="/api/admin/blocktok/diagnostic-window";

export function DiagnosticWindows(){
  const [queue,setQueue]=React.useState<Queue>();
  const [busy,setBusy]=React.useState(false);
  const [note,setNote]=React.useState("");
  const run=React.useCallback(async (post:boolean)=>{
    setBusy(true);setNote("");
    try{
      const response=await fetch(path,{method:post?"POST":"GET",cache:"no-store"});
      if(!response.ok)throw Error();
      const result:Queue=await response.json();
      setQueue(result);
      if(post)setNote(!result.pendingWindows
        ? "No pending issue posts remain."
        : result.expeditedWindows ? "Publishing pending posts. Retries keep their schedule."
        : "Pending posts are already scheduled.");
    }catch{setNote("Diagnostic issue queue is unavailable.");}
    finally{setBusy(false);}
  },[]);
  React.useEffect(()=>{void run(false);},[run]);
  return <section aria-labelledby="diagnostic-issue-window" className="rounded-lg border border-border p-4 space-y-3">
    <div className="space-y-1">
      <h2 id="diagnostic-issue-window" className="text-sm font-semibold text-foreground">Diagnostic issue queue</h2>
      <p className="text-sm text-muted-foreground">New diagnostic reports share a 30-minute issue window. Eligible public logs are inline. Private logs require Apps admin sign-in.</p>
    </div>
    <div className="text-sm text-foreground">
      <strong>{queue?.pendingWindows ?? "—"}</strong> pending issue {queue?.pendingWindows===1?"post":"posts"}
      {" · "}<strong>{queue?.pendingReports ?? "—"}</strong> queued report {queue?.pendingReports===1?"batch":"batches"}
    </div>
    {queue?.nextAt && <p className="text-sm text-muted-foreground">Next attempt: {new Date(queue.nextAt).toLocaleString()}</p>}
    {queue?.lastError && <p className="text-sm text-muted-foreground">Last posting status: {queue.lastError.replaceAll("_"," ")}. Logs remain queued.</p>}
    {!!queue?.reconciling && <p className="text-sm text-muted-foreground">Confirming whether GitHub received a post before attempting any new write.</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={()=>void run(true)} disabled={busy||!queue?.pendingWindows}>Publish all pending</Button>
      <Button size="sm" variant="outline" onClick={()=>void run(false)} disabled={busy}>Refresh queue</Button>
    </div>
    <p aria-live="polite" className="text-sm text-muted-foreground">{note}</p>
  </section>;
}
