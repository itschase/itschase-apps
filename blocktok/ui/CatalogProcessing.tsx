import * as React from "react";
import { apiJson } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Run = {
  source:"manual"|"scheduled"; startedAt:number; finishedAt:number; status:"complete"|"empty";
  batches:number; deferredBatches:number; received:number|null; added:number|null; duplicates:number|null;
  moved:number|null; conflictingHandles:number;
};
type Processing = {
  nextRunAt:string; active:{source:Run["source"];startedAt:number;phase:string;retrying:boolean}|null;
  last:Run|null; dailyQueued:boolean; manualReadyAt:number;
};
const endpoint="/api/admin/blocktok/catalog-processing";
const when=(time:number|string)=>new Date(time).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
const format=(count:number|null)=>count?.toLocaleString()??"—";
const phases:Record<string,string>={queued:"Queued",preparing:"Preparing",prepare:"Preparing",finalize:"Finalizing"};

export function CatalogProcessing() {
  const [status,setStatus]=React.useState<Processing|null>(null);
  const [pending,setPending]=React.useState(true);
  const [running,setRunning]=React.useState(false);
  const [confirm,setConfirm]=React.useState(false);
  const [error,setError]=React.useState("");
  const [message,setMessage]=React.useState("");
  const load=React.useCallback(async (refresh=false)=>{
    if(refresh) setPending(true);
    try {setStatus(await apiJson<Processing>(endpoint));}
    catch {setError("Couldn’t load catalog processing status. Try Refresh status.");}
    finally {setPending(false);}
  },[]);
  React.useEffect(()=>{void load();},[load]);
  React.useEffect(()=>{
    if(!status?.active&&!status?.dailyQueued) return;
    const timer=window.setInterval(()=>void load(),8000);
    return ()=>window.clearInterval(timer);
  },[load,status?.active?.startedAt,status?.dailyQueued]);
  const refresh=()=>{setError("");void load(true);};
  const run=async()=>{
    setRunning(true);setError("");setMessage("");
    try {
      await apiJson(endpoint,{method:"POST"});
      setMessage("Manual run queued. The daily schedule is unchanged.");
    } catch(e) {
      const code=e instanceof Error?e.message:"";
      setError(code==="catalog_busy"?"Another catalog run is active.":code==="catalog_cooldown"?"A run was just requested. Refresh and retry in a minute.":"Couldn’t confirm that a run was queued. Refresh status before retrying.");
    } finally {setConfirm(false);setRunning(false);void load();}
  };
  const last=status?.last;
  return <section aria-labelledby="catalog-processing" className="space-y-3 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="catalog-processing" className="text-sm font-semibold">Catalog processing</h2>
        <p className="mt-1 text-xs text-muted-foreground">The daily job deduplicates complete uploads and writes the private D1 catalog.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={pending||running} onClick={refresh}>Refresh status</Button>
        <Button size="sm" disabled={!status||pending||running||!!status.active||status.dailyQueued||status.manualReadyAt>Date.now()} onClick={()=>setConfirm(true)}>Run now</Button>
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {pending && <p role="status" className="text-sm text-muted-foreground">Loading processing status…</p>}
    {status && <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Next scheduled run · daily at 04:15 UTC</p><p className="mt-1 text-sm">{when(status.nextRunAt)}</p></div>
        <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Current status</p><p className="mt-1 text-sm">
          {status.active ? (status.active.retrying?"Interrupted; waiting to retry":phases[status.active.phase]??"Processing")+" · "+(status.active.source==="manual"?"Manual":"Scheduled") : status.dailyQueued?"Scheduled run queued":"Idle"}
        </p>{status.dailyQueued && status.active && <p className="mt-1 text-xs text-muted-foreground">Scheduled run is queued behind this run.</p>}</div>
      </div>
      {last ? <div>
        <h3 className="text-sm font-medium">Last {last.source==="manual"?"manual":"scheduled"} run · {when(last.finishedAt)}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{last.status==="empty"?"No complete new uploads to catalog.":`${last.batches.toLocaleString()} complete batches processed.`}</p>
        <dl className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-5">
          {[
            ["Records received",last.received],["New usernames",last.added],["Duplicates skipped",last.duplicates],
            ["Batches deferred",last.deferredBatches],["Older discovery applied",last.moved]
          ].map(([label,value])=><div key={label} className="rounded-md border p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-medium tabular-nums">{format(value as number|null)}</dd></div>)}
        </dl>
        {last.conflictingHandles>0 && <p className="mt-2 text-xs text-muted-foreground">{last.conflictingHandles} usernames held back because their categories conflicted.</p>}
      </div> : <p className="text-sm text-muted-foreground">No run recorded since processing status was added.</p>}
    </div>}
    <Dialog open={confirm} onOpenChange={open=>{if(!running)setConfirm(open);}}>
      <DialogContent>
        <DialogHeader><DialogTitle>Run the catalog now?</DialogTitle>
          <DialogDescription>This processes all complete uploads received before this request. Incomplete uploads wait for a future run. The daily schedule stays in place.</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" disabled={running} onClick={()=>setConfirm(false)}>Cancel</Button><Button disabled={running} onClick={()=>void run()}>{running?"Queuing…":"Run catalog"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
