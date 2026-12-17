import * as React from "react";
import { Button } from "@/components/ui/button";
import { apiJson } from "@/lib/api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Counts = {shop:number;series:number};
type Batch = Counts & {
  id:string; receivedAt:string; receivedParts:number; expectedParts:number|null; moreParts:boolean; countsComplete:boolean;
  state:"cataloged"|"awaiting_catalog"|"incomplete"|"unverified";
};
type Part = {part:number;receivedAt:string;size:number;counts:Counts|null};
type RecordRow = {username:string;type:"shop"|"series";discoveredAt:string;source:"auto"|"manual";reasonCode:string};
const api = "/api/admin/blocktok/catalog-inbox";
const formatTime = (value:string) => new Date(value).toLocaleString();
const states = {cataloged:"Catalog run complete",awaiting_catalog:"Awaiting daily catalog",incomplete:"Missing or inconsistent parts",unverified:"Part count not verified"};
const summary = ({shop,series}:Counts) => `${(shop+series).toLocaleString()} total · ${shop.toLocaleString()} Shop · ${series.toLocaleString()} Series`;
const url = (params:Record<string,string> = {}) => api + "?" + new URLSearchParams(params);

function usePage<T>(get:(cursor?:string)=>Promise<{rows:T[];nextCursor:string|null}>) {
  const [rows,setRows]=React.useState<T[]|null>(null);
  const [cursor,setCursor]=React.useState<string|null>(null);
  const [pending,setPending]=React.useState(true);
  const [error,setError]=React.useState(false);
  const load=React.useCallback(async (after?:string)=>{
    setPending(true);
    setError(false);
    if (!after) {setRows(null);setCursor(null);}
    try {
      const result=await get(after);
      setRows(previous=>after?[...(previous??[]),...result.rows]:result.rows);
      setCursor(result.nextCursor);
    } catch {setError(true);}
    finally {setPending(false);}
  },[get]);
  React.useEffect(()=>{void load();},[load]);
  return {rows,cursor,pending,error,load};
}

async function getBatches(cursor?:string) {
  const data=await apiJson<{batches:Batch[];nextCursor:string|null;firstCursor?:string}>(url(cursor?{cursor}:{}));
  return {rows:data.batches,nextCursor:data.nextCursor,firstCursor:data.firstCursor};
}

function useBatchPages() {
  const [rows,setRows]=React.useState<Batch[]|null>(null);
  const [cursors,setCursors]=React.useState<(string|null)[]>([null]);
  const [index,setIndex]=React.useState(0);
  const [next,setNext]=React.useState<string|null>(null);
  const [pending,setPending]=React.useState(true);
  const [error,setError]=React.useState(false);
  const busy=React.useRef(false);
  const sequence=React.useRef(0);
  const load=React.useCallback(async (target:number, history:(string|null)[])=>{
    if (busy.current) return;
    busy.current=true;
    const token=++sequence.current;
    setPending(true);
    setError(false);
    try {
      const data=await getBatches(history[target]??undefined);
      if(token!==sequence.current)return;
      setRows(data.rows);
      setNext(data.nextCursor);
      setCursors(history.slice(0,target+1).map((cursor,i)=>i===0?(data.firstCursor??cursor):cursor));
      setIndex(target);
    } catch {
      if(token===sequence.current)setError(true);
    } finally {
      if(token===sequence.current){busy.current=false;setPending(false);}
    }
  },[]);
  React.useEffect(()=>{
    void load(0,[null]);
    return ()=>{sequence.current++;busy.current=false;};
  },[load]);
  return {rows,index,next,pending,error,
    refresh:()=>load(0,[null]),
    previous:()=>index>0&&load(index-1,cursors),
    following:()=>next&&load(index+1,[...cursors,next])};
}

export function CatalogInbox() {
  const [selected,setSelected]=React.useState<Batch|null>(null);
  const page=useBatchPages();
  return <section aria-labelledby="catalog-inbox" className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="catalog-inbox" className="text-sm font-semibold">Creator intake inbox</h2>
        <p className="mt-1 text-xs text-muted-foreground">Newest received batches first. The daily job deduplicates and writes the catalog separately. Counts below are submitted records, not unique catalog additions.</p></div>
      <Button size="sm" variant="outline" disabled={page.pending} onClick={()=>void page.refresh()}>Refresh inbox</Button>
    </div>
    {page.error && <p role="alert" className="text-sm text-destructive">Couldn’t load the private intake inbox. Try refreshing.</p>}
    {page.pending && <p role="status" className="text-sm text-muted-foreground">Loading uploads…</p>}
    {!page.pending && !page.error && page.rows?.length===0 && page.index===0 && !page.next &&
      <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No retained uploads.</p>}
    {page.rows && page.rows.length>0 && <ul className="divide-y rounded-lg border bg-card">
      {page.rows.map(b=><li key={b.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <time dateTime={b.receivedAt} className="font-medium">{formatTime(b.receivedAt)}</time>
            <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{states[b.state]}</span>
          </div>
          <p className="text-xs tabular-nums">{!b.countsComplete && "Partial counts: "}{summary(b)}</p>
          <p className="break-all font-mono text-xs text-muted-foreground">{b.id} · {b.receivedParts}{b.moreParts?"+":""}{b.expectedParts?" / "+b.expectedParts:""} parts</p>
        </div>
        <Button variant="outline" size="sm" aria-label={"View usernames for batch "+b.id} onClick={()=>setSelected(b)}>View usernames</Button>
      </li>)}
    </ul>}
    {page.rows?.length===0 && page.index>0 && !page.pending && !page.error &&
      <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No retained uploads on this page. Go back or refresh.</p>}
    {(page.index>0 || page.next) && <nav aria-label="Creator intake pages" className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="outline" size="sm" disabled={page.pending || page.index===0} onClick={()=>void page.previous()}>Previous</Button>
      <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">Page {page.index+1}</span>
      <Button variant="outline" size="sm" disabled={page.pending || !page.next} onClick={()=>void page.following()}>Next</Button>
    </nav>}
    <Dialog open={!!selected} onOpenChange={open=>{if(!open)setSelected(null);}}>
      {selected && <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Received usernames</DialogTitle>
          <DialogDescription>Batch {selected.id}. Expand each part for its complete record list or inspect its original file.</DialogDescription>
        </DialogHeader>
        <BatchParts key={selected.id} id={selected.id}/>
      </DialogContent>}
    </Dialog>
  </section>;
}

function BatchParts({id}:{id:string}) {
  const loadParts=React.useCallback(async (cursor?:string)=>{
    const data=await apiJson<{parts:Part[];nextCursor:string|null}>(url(cursor?{id,cursor}:{id}));
    return {rows:data.parts,nextCursor:data.nextCursor};
  },[id]);
  const page=usePage(loadParts);
  return <div className="space-y-3">
    {page.pending && <p role="status" className="text-sm text-muted-foreground">Loading parts…</p>}
    {page.error && <div className="space-y-2"><p role="alert" className="text-sm text-destructive">Couldn’t load these files. The upload may have expired.</p><Button size="sm" variant="outline" onClick={()=>void page.load(page.cursor??undefined)}>Retry</Button></div>}
    {page.rows?.map(p=><PartDetail key={p.part} id={id} part={p}/>)}
    {page.cursor && <Button size="sm" variant="outline" disabled={page.pending} onClick={()=>void page.load(page.cursor!)}>More parts</Button>}
  </div>;
}
function PartDetail({id,part}:{id:string;part:Part}) {
  const [records,setRecords]=React.useState<RecordRow[]|null>(null);
  const [problem,setProblem]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  const [raw,setRaw]=React.useState<string|null>(null);
  const [rawError,setRawError]=React.useState(false);
  const [rawBusy,setRawBusy]=React.useState(false);
  const params={id,part:String(part.part)};
  const rawUrl=url({...params,view:"raw"});
  const load=async()=>{
    setBusy(true);setProblem(false);
    try {setRecords((await apiJson<{records:RecordRow[]}>(url({...params,view:"records"}))).records);}
    catch {setProblem(true);}
    finally {setBusy(false);}
  };
  const openRaw=async()=>{
    setRawBusy(true);setRawError(false);
    try {
      const res=await fetch(rawUrl,{cache:"no-store",credentials:"same-origin"});
      if (!res.ok) throw new Error();
      setRaw(await res.text());
    } catch {setRawError(true);}
    finally {setRawBusy(false);}
  };
  return <details className="rounded-lg border p-3" onToggle={e=>{if(e.currentTarget.open && !records && !busy && !problem)void load();}}>
    <summary className="cursor-pointer text-sm font-medium">Part {part.part} <span className="text-xs font-normal tabular-nums text-muted-foreground"> · {part.counts ? summary(part.counts) : "Counts unavailable"} · {part.size.toLocaleString()} bytes</span></summary>
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={rawBusy} onClick={()=>raw!==null?setRaw(null):void openRaw()}>{raw!==null?"Hide raw JSON":rawBusy?"Loading raw JSON…":"View raw JSON"}</Button>
        <Button asChild variant="outline" size="sm"><a href={rawUrl}>Download JSON</a></Button>
      </div>
      {rawError && <p role="alert" className="text-sm text-destructive">Couldn’t open the raw file.</p>}
      {raw!==null && <pre tabIndex={0} aria-label="Original JSON" className="max-h-64 overflow-auto rounded-md border bg-muted p-3 text-xs">{raw}</pre>}
      {busy && <p role="status" className="text-sm text-muted-foreground">Loading records…</p>}
      {problem && <div className="space-y-2"><p role="alert" className="text-sm text-destructive">Couldn’t load the records.</p><Button size="sm" variant="outline" onClick={()=>void load()}>Retry</Button></div>}
      {records && <ul className="max-h-80 divide-y overflow-auto rounded-md border" tabIndex={0} aria-label={"Creator records in part "+part.part}>
        {records.map((r,index)=><li key={index} className="space-y-1 px-3 py-2 text-xs">
          <p><span className="break-all font-mono text-sm font-medium">{r.username}</span> · {r.type==="shop"?"Shop":"Series"} · {r.source==="auto"?"Automatic":"Manual"}</p>
          <p className="break-all text-muted-foreground"><time dateTime={r.discoveredAt}>{formatTime(r.discoveredAt)}</time> · {r.reasonCode}</p>
        </li>)}
      </ul>}
    </div>
  </details>;
}
