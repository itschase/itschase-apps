import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson, ApiError } from "@/lib/api";

type Category="shop"|"series";
type Group={month:string;type:Category;count:number;shards:number};
type Overview={totals:Record<Category,number>;groups:Group[];nextCursor:string|null};
type Handles={handles:string[];nextCursor:string|null};
type Search={handle:string;matches:{month:string;type:Category}[]};
const typeLabel={shop:"Shop",series:"Short Drama Series"};
const monthLabel=(s:string)=>new Intl.DateTimeFormat(undefined,{year:"numeric",month:"long",timeZone:"UTC"}).format(new Date(s+"-01T00:00:00Z"));
const root="/api/admin/blocktok/catalog-manifest";
const url=(params:Record<string,string>)=>root+"?"+new URLSearchParams(params);

function useManifestPage<T extends {nextCursor:string|null}>(fetchPage:(cursor:string|null,signal:AbortSignal)=>Promise<T>){
  const [nav,setNav]=React.useState<{trail:(string|null)[];nonce:number}>({trail:[null],nonce:0});
  const [state,setState]=React.useState<{data:T|null;pending:boolean;error:string|null}>({data:null,pending:true,error:null});
  React.useEffect(()=>{
    const abort=new AbortController();
    setState({data:null,pending:true,error:null});
    void fetchPage(nav.trail.at(-1)??null,abort.signal).then(
      data=>{if(!abort.signal.aborted)setState({data,pending:false,error:null});},
      err=>{if(!abort.signal.aborted)setState({data:null,pending:false,error:err instanceof ApiError&&err.status===409?
        "The manifest changed while you were browsing. Start again from page 1.":"Couldn't load the stored manifest. Try again."});}
    );
    return ()=>abort.abort();
  },[fetchPage,nav]);
  return {...state,page:nav.trail.length,
    reset:()=>setNav(v=>({trail:[null],nonce:v.nonce+1})),
    back:()=>setNav(v=>v.trail.length>1?{...v,trail:v.trail.slice(0,-1)}:v),
    next:()=>{const cursor=state.data?.nextCursor;if(cursor)setNav(v=>({...v,trail:[...v.trail,cursor]}));}};
}
function Paging({label,page,pending,hasNext,back,next}:{label:string;page:number;pending:boolean;hasNext:boolean;back:()=>void;next:()=>void}){
  if(page===1&&!hasNext)return null;
  return <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2">
    <Button type="button" size="sm" variant="outline" disabled={page===1||pending} onClick={back}>Previous</Button>
    <span aria-live="polite" className="text-xs text-muted-foreground">Page {page}</span>
    <Button type="button" size="sm" variant="outline" disabled={!hasNext||pending} onClick={next}>Next</Button>
  </nav>;
}
const list=(cursor:string|null,signal:AbortSignal)=>apiJson<Overview>(url(cursor?{cursor}:{}),{signal});

export function CatalogManifest(){
  const page=useManifestPage(list);
  const [selected,setSelected]=React.useState<{month:string;type:Category}|null>(null);
  const [term,setTerm]=React.useState("");
  const [search,setSearch]=React.useState<Search|null>(null);
  const [searchError,setSearchError]=React.useState("");
  const [searching,setSearching]=React.useState(false);
  const [publishing,setPublishing]=React.useState(false);
  const [publishStatus,setPublishStatus]=React.useState("");
  async function publishCount(){
    setPublishing(true);setPublishStatus("");
    try{
      const result=await apiJson<{count:number;changed:boolean}>("/api/admin/blocktok/blacklist-count",{method:"POST"});
      setPublishStatus((result.changed?"Public count updated: ":"Public count already current: ")+result.count.toLocaleString()+".");
    }catch(err){setPublishStatus(err instanceof ApiError&&err.status===409?"A catalog run is busy. Try again shortly.":"The public count could not be updated.");}
    finally{setPublishing(false);}
  }
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(searching)return;
    const handle=term.trim().replace(/^@/,"").toLowerCase();
    setSearch(null);setSearchError("");
    if(!/^[a-z0-9_.]{1,64}$/.test(handle)){setSearchError("Enter a complete TikTok username.");return;}
    setSearching(true);
    try{setSearch(await apiJson<Search>(url({handle})));}catch{setSearchError("Search is unavailable. Try again.");}
    finally{setSearching(false);}
  }
  return <section aria-labelledby="stored-catalog-title" className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="stored-catalog-title" className="text-lg font-semibold">Stored creator manifest</h2>
        <p className="mt-1 text-sm text-muted-foreground">These usernames are already saved in the private, deduplicated catalog. Pending uploads stay in Receivers until a catalog run commits them.</p></div>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>{setSelected(null);setSearch(null);setSearchError("");page.reset();}}>Refresh manifest</Button>
      <Button size="sm" variant="outline" disabled={publishing} onClick={()=>void publishCount()}>{publishing?"Updating count…":"Update public blacklist count"}</Button></div>
    </div>
    {publishStatus&&<p role="status" className="text-sm text-muted-foreground">{publishStatus}</p>}
    {page.data && <dl className="grid gap-2 sm:grid-cols-3">
      {([["Total saved",page.data.totals.shop+page.data.totals.series],["Shop",page.data.totals.shop],["Short Drama Series",page.data.totals.series]] as const).map(([label,count])=>
        <div key={label} className="rounded-lg border bg-card p-3"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{count.toLocaleString()}</dd></div>)}
    </dl>}
    <form onSubmit={submit} className="rounded-lg border bg-card p-3">
      <label htmlFor="manifest-handle" className="text-sm font-medium">Find an exact username</label>
      <div className="mt-2 flex flex-wrap gap-2">
        <Input id="manifest-handle" value={term} onChange={e=>setTerm(e.target.value)} disabled={searching} maxLength={65} placeholder="@username" autoComplete="off" className="w-full sm:w-72"/>
        <Button type="submit" size="sm" disabled={searching}>{searching?"Searching...":"Search manifest"}</Button>
      </div>
      <div aria-live="polite" className="mt-2 text-sm">
        {searchError&&<p role="alert" className="text-destructive">{searchError}</p>}
        {search&&(!search.matches.length?<p>@{search.handle} is not in the stored manifest.</p>:
          <div className="flex flex-wrap items-center gap-2"><span>@{search.handle} is saved:</span>{search.matches.map((m,i)=>
            <Button key={m.month+m.type+i} variant="outline" type="button" size="sm" onClick={()=>setSelected(m)}>{typeLabel[m.type]} · {monthLabel(m.month)}</Button>)}</div>)}
      </div>
    </form>
    {selected&&<SavedHandles key={selected.month+selected.type} group={selected} close={()=>setSelected(null)}/>}
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">By discovery month and category</h3>
      {page.pending&&<p role="status" className="text-sm text-muted-foreground">Loading the stored manifest.</p>}
      {page.error&&<p role="alert" className="text-sm text-destructive">{page.error}</p>}
      {page.data?.groups.length===0&&<p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No saved creators{page.page>1?" on this page":". Check Receivers for incoming batches and processing status"}.</p>}
      {!!page.data?.groups.length&&<ul className="divide-y rounded-lg border bg-card">
        {page.data.groups.map(g=><li key={g.month+g.type} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div><p className="text-sm font-medium">{monthLabel(g.month)} · {typeLabel[g.type]}</p><p className="text-xs text-muted-foreground">{g.count.toLocaleString()} saved</p></div>
          <Button type="button" size="sm" variant="outline" onClick={()=>setSelected(g)}
            aria-label={"View saved usernames for "+monthLabel(g.month)+" "+typeLabel[g.type]}>View usernames</Button>
        </li>)}
      </ul>}
      <Paging label="Manifest month pages" page={page.page} pending={page.pending} hasNext={!!page.data?.nextCursor} back={page.back} next={page.next}/>
    </div>
  </section>;
}

function SavedHandles({group,close}:{group:{month:string;type:Category};close:()=>void}){
  const load=React.useCallback((cursor:string|null,signal:AbortSignal)=>apiJson<Handles>(
    url({month:group.month,type:group.type,...(cursor?{cursor}:{})}),{signal}),[group]);
  const page=useManifestPage(load);
  const title=React.useRef<HTMLHeadingElement>(null);
  React.useEffect(()=>{title.current?.focus();},[]);
  return <section aria-labelledby="manifest-saved-handles" className="space-y-3 rounded-lg border bg-card p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="manifest-saved-handles" ref={title} tabIndex={-1} className="text-sm font-semibold">{monthLabel(group.month)} · {typeLabel[group.type]} usernames</h3>
      <Button type="button" size="sm" variant="outline" onClick={close}>Close usernames</Button>
    </div>
    {page.pending&&<p role="status" className="text-sm text-muted-foreground">Loading saved usernames.</p>}
    {page.error&&<div className="space-y-2"><p role="alert" className="text-sm text-destructive">{page.error}</p><Button type="button" size="sm" variant="outline" onClick={page.reset}>Start at page 1</Button></div>}
    {page.data?.handles.length===0&&<p className="text-sm text-muted-foreground">No saved usernames in this group.</p>}
    {!!page.data?.handles.length&&<ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">{page.data.handles.map(name=>
      <li key={name} className="break-all rounded border px-2 py-1 font-mono text-sm">@{name}</li>)}</ul>}
    <Paging label="Stored username pages" page={page.page} pending={page.pending} hasNext={!!page.data?.nextCursor} back={page.back} next={page.next}/>
  </section>;
}
