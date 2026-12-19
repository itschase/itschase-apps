import { hasKeys, validFlag } from "./public-fields.mjs";

const MAX_BODY = 144 * 1024;
const RETENTION = 7 * 86400;
const ISSUE_API = "https://api.github.com/repos/itschase/BlockTok/issues";
const PUBLIC_VISIBILITY = "public-github-v1";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SCOPES = new Set("miss,foryou,search,live,feedback,block,gesture,presentation,interruption,external,shop,drama,network".split(","));
const EVENTS = new Set(("observed,matched,signal_absent,identity_changed,followed,follow_unknown,off,attempted," +
  "pending,state,eligible,requested,sent,success,failed,timeout,changed,shown,not_verified,background," +
  "foreground,window_key,window_resigned,verification_window,stream_cover,feedback_selector,native_notification," +
  "pager_removal,pager_request,ordinary_live,swipe,manual,visible,native_menu").split(","));
const DETAILS = new Set(("For You,Search,LIVE,Drama matched,Shop matched,Drama signal absent,Shop signal absent," +
  "Drama eligible,Shop eligible,Drama pending,Shop pending,Drama off,Shop off,Drama blocked by state,Shop blocked by state," +
  "Following,Not following,Follow unknown,Renderer configured,Renderer presented,Product exposed,Block in flight," +
  "Playback control hidden,Separate key window,BlockTok presentation,No visible playback,Web open requested," +
  "Other open requested,Native block response,Controller accepted reply,Native block declined," +
  "OECTuringPresentView,AWEMaskWindow,GBLStreamMediaCoverView,IESLiveSecurityView,TTKTabBarController," +
  "IESLiveRoomSlideViewController,UIAlertController,SFSafariViewController,LyraxPlayerView,TTPlayerView," +
  "GBLPopupContainer,HTSLivePopupContainer,GBLDrawerRoomsCollectionView,TTKSeriesVideoFeedCell,DramaTapToWatchView," +
  "postDislikeNotificationWithAweme,dislikeAweme,dislikeAction,didDeleteIndexPath,Observed item changed," +
  "Application will resign active,Application will enter foreground,Window became key,Window resigned key," +
  "Automatic block candidate,Manual block requested,Room commerce data,Standard room check,Extended room check," +
  "OECTuringNavigationController,TTKECFeedCustomAnchorView,TTKECAnchorLabel,Manual LIVE already confirmed,Playback window lacks focus," +
  "Caller frame: app executable,Caller frame: bundled module,Caller frame: outside app bundle,Caller frame: unverified," +
  "Search owner mismatch,LIVE Shop paused after external open,TikTok version unsupported for native detectors," +
  "LIVE action deferred for cover or handoff,LIVE handoff awaiting playback return," +
  "Stack frame: ASJTok,Stack frame: Infinitok,Stack frame: GTok,Stack frame: LoadControl,Stack frame: zxPluginsInject," +
  "Native LIVE stream cover appeared,Native LIVE stream cover cleared," +
  "LIVE Shop off,LIVE Shop eligible,LIVE host followed,LIVE follow status unknown,LIVE host not retried").split(","));
for (const detail of [
  "Playback not visible",
  "Playback window not key",
  "Playback not centered",
  "Playback moving",
  "Popup visible",
  "Auto-block disabled",
  "Unsupported TikTok build",
  "Another native action pending",
  "Block cooldown",
  "Target no longer matches",
  "Target already attempted",
  "Native evidence missing",
  "Follow status unavailable",
  "Creator protected",
  "Block send accepted by bridge",
  "Block bridge unavailable",
  "Block bridge threw or changed",
  "Native reply missing status",
  "Native reply refused",
  "Native reply transport error",
  "Native reply arrived late",
  "Native reply confirmed",
  "Reply timed out",
  "Pager advanced before reply",
  "Pager stayed on original item",
  "Pager reached next item",
  "Popup dismissal requested",
  "Popup no longer visible",
  "Popup still visible",
  "Native control handled",
  "Native control not handled",
  "External open accepted by iOS",
  "External open declined by iOS",
  "Shop anchor bound",
  "Shop anchor owner mismatch",
  "Shop proof not first-party",
  "Shop paid or unknown ad status",
  "Short Drama session limit",
  "Update metadata request",
  "Update asset request",
  "Diagnostic upload request",
  "HTTPS redirect followed",
  "HTTPS redirect blocked",
  "Network response body capped",
  "DNS phase observed",
  "TLS phase observed",
  "HTTP 2xx response",
  "HTTP 3xx response",
  "HTTP 4xx response",
  "HTTP 5xx response",
  "No HTTP response",
  "Feedback LIVE share panel",
  "Feedback LIVE room action",
  "Feedback LIVE long press",
  "Feedback starting LIVE room observed",
  "Feedback starting LIVE room unverified",
  "Feedback choice unverified",
  "Feedback same LIVE room",
  "Feedback different LIVE room",
  "Feedback LIVE room unobserved",
  "Feedback acceptance unconfirmed at timeout",
  "Search Flag enabled",
  "Search Flag disabled",
  "Search Quick Send enabled",
  "Search Quick Send disabled",
  "Search diagnostic controls disabled",
  "Search diagnostic controls detached",
  "Search diagnostic owner or playback unsettled",
  "Search Block control unavailable",
  "Search diagnostic safe area unavailable",
  "Search diagnostic placement unavailable",
  "Search diagnostic controls visible",
  "Search next item requested",
  "Search settlement unobserved",
  "Search original post still centered",
  "Search expected index centered on different post",
  "Search other index centered on different post",
  "Search playback start unverified",
  "Search early settlement sample",
  "Search late settlement sample"
]) DETAILS.add(detail);
const v3Details = new Set([
  "Playback evidence unavailable", "Player visible", "Player playing", "Visible item changed",
  "Shop proof observed", "Drama proof observed", "Room Shop proof observed",
  "Auction structure observed; proof unavailable", "LIVE feed teaser",
  "Search Shop unsupported", "Search pager skipped after item or gesture changed",
  "BlockTok feedback", "Native feedback source", "Not interested", "Feedback choice unverified",
  "TikTok verification visible",
  "LIVE choice: this stream", "LIVE choice: this creator", "LIVE choice: all streams"
]);
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" };

function json(value, status = 200, extra = {}) {
  return Response.json(value, { status, headers: { ...HEADERS, ...extra } });
}

const PREVIEW_ROUTE="/api/blocktok/v1/update/preview";
const POLICY_ROUTE="/api/blocktok/v1/policy";
const STABLE_RELEASE="https://api.github.com/repos/itschase/BlockTok/releases/latest";
const STABLE_TAG=/^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const POLICY_VERSION=/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const POLICY_PREVIEW=/^(0|[1-9]\d{0,7})$/;
const DEFAULT_AUTO_LOG_BUILDS="";

async function autoLogAllowed(env,version,preview,request,ctx,stableOffer) {
  if(env.BLOCKTOK_MANAGED_POLICY){
    const policy=env.BLOCKTOK_MANAGED_POLICY;
    const pair=version+":"+preview;
    if(policy.denied?.includes(pair))return false;
    if(policy.allowlist.includes(pair))return true;
    if(preview!=="0"||!POLICY_VERSION.test(version)||!request)return false;
    const verified=stableOffer===undefined?await stablePolicyUpdate(request,ctx,env.GITHUB_ISSUE_CREATE_TOKEN):stableOffer;
    // A failed upstream lookup is not an explicit decision to revoke access.
    return verified ? verified.tag_name==="v"+version : null;
  }
  const config=env.BLOCKTOK_AUTO_LOG_BUILDS??DEFAULT_AUTO_LOG_BUILDS;
  if(typeof config!=="string"||config.length>2048||!POLICY_VERSION.test(version)||!POLICY_PREVIEW.test(preview))return false;
  const entries=config.split(",").map(item=>item.trim());
  if(entries.length>32||!entries.every(item=>{
    const [v,p,...extra]=item.split(":");
    return extra.length===0&&POLICY_VERSION.test(v)&&POLICY_PREVIEW.test(p);
  }))return false;
  return entries.includes(version+":"+preview);
}
const PREVIEW_RELEASES="https://api.github.com/repos/itschase/BlockTok/releases?per_page=10";
const BUILD_RELEASES="https://api.github.com/repos/itschase/BlockTok/releases?per_page=30";
const PREVIEW_RELEASE_ROOT="https://github.com/itschase/BlockTok/releases";
const PREVIEW_TAG=/^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})-preview\.([1-9]\d{0,7})$/;
const PREVIEW_ASSETS=[["BlockTok.dylib",8*1024*1024],["SHA256.txt",256]];
const PREVIEW_METADATA_LIMIT=512*1024;
const PREVIEW_CACHE_SECONDS=120;
// Retired GitHub release assets must not be offered, even from stale upstream metadata.
const RETIRED_PREVIEW_TAGS=new Set(["v1.2.5-preview.12"]);

async function readPreviewReleases(response) {
  if(response.status!==200||!response.body||Number(response.headers.get("Content-Length"))>PREVIEW_METADATA_LIMIT)
    throw new Error("preview_release_metadata_unavailable");
  const reader=response.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let length=0, text="";
  try {
    for(;;) {
      const {value,done}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>PREVIEW_METADATA_LIMIT){
        await reader.cancel();
        throw new Error("preview_release_metadata_limit");
      }
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {reader.releaseLock();}
}

function verifiedPreview(releases) {
  if(!Array.isArray(releases)||releases.length>10)
    throw new Error("invalid_preview_release_list");
  const candidates=[];
  for(const release of releases) {
    if(!release||typeof release!=="object"||typeof release.draft!=="boolean"||typeof release.prerelease!=="boolean"||
       typeof release.tag_name!=="string")throw new Error("invalid_preview_release");
    if(release.draft||!release.prerelease||RETIRED_PREVIEW_TAGS.has(release.tag_name))continue;
    const match=PREVIEW_TAG.exec(release.tag_name);
    if(match)candidates.push({release,version:match.slice(1).map(Number)});
  }
  const compare=(a,b)=> {
    for(let i=0;i<4;i++)if(a.version[i]!==b.version[i])return b.version[i]-a.version[i];
    return 0;
  };
  if(!candidates.length)return null;
  candidates.sort(compare);
  if(candidates.length>1&&compare(candidates[0],candidates[1])===0)
    throw new Error("duplicate_preview_release");

  const {release,version}=candidates[0];
  return verifiedReleaseAssets(release,true,version[3]);
}

function verifiedReleaseAssets(release,prerelease,previewBuild) {
  const tag=release.tag_name, page=PREVIEW_RELEASE_ROOT+"/tag/"+tag;
  if(release.html_url!==page||!Array.isArray(release.assets))throw new Error("invalid_preview_release_urls");
  let binaryHash;
  const assets=PREVIEW_ASSETS.map(([name,cap])=>{
    const matches=release.assets.filter(asset=>asset?.name===name);
    if(matches.length!==1)throw new Error("incomplete_preview_release");
    const asset=matches[0], url=PREVIEW_RELEASE_ROOT+"/download/"+tag+"/"+name;
    const digest=typeof asset.digest==="string"&&/^sha256:([a-f0-9]{64})$/.exec(asset.digest);
    if(!digest||asset.state!=="uploaded"||asset.browser_download_url!==url||
       !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>cap)throw new Error("invalid_preview_asset");
    if(name==="BlockTok.dylib")binaryHash=digest[1];
    return {name,size:asset.size,state:"uploaded",browser_download_url:url};
  });
  return {draft:false,prerelease,tag_name:tag,html_url:page,preview_build:previewBuild,sha256:binaryHash,assets};
}

export async function listReleasedBuilds(request) {
  const cache=globalThis.caches?.default;
  const key=new Request(new URL(POLICY_ROUTE+"/released-builds-v1",request.url));
  try {
    const cached=cache&&await cache.match(key);
    if(cached)return await cached.json();
  }catch{}
  try {
    const response=await fetch(BUILD_RELEASES,{
      method:"GET",redirect:"manual",signal:AbortSignal.timeout(6000),
      headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10","User-Agent":"BlockTok-Build-Catalog"}
    });
    const rows=await readPreviewReleases(response);
    if(!Array.isArray(rows)||rows.length>30)return null;
    const builds=new Set();
    for(const release of rows) {
      if(release?.draft!==false||typeof release.tag_name!=="string"||RETIRED_PREVIEW_TAGS.has(release.tag_name))continue;
      if(release.prerelease===false&&STABLE_TAG.test(release.tag_name))builds.add(release.tag_name.slice(1)+":0");
      if(release.prerelease===true){
        const match=PREVIEW_TAG.exec(release.tag_name);
        if(match)builds.add(match.slice(1,4).join(".")+":"+match[4]);
      }
    }
    const result=[...builds];
    try{if(cache)await cache.put(key,json(result,200,{"Cache-Control":"public, max-age=120"}));}catch{}
    return result;
  }catch{return null;}
}

async function pinnedRelease(request,ctx,tag,channel) {
  const match=(channel==="stable"?STABLE_TAG:PREVIEW_TAG).exec(tag);
  if(!match||RETIRED_PREVIEW_TAGS.has(tag))return null;
  const cache=globalThis.caches?.default;
  const key=new Request(new URL(POLICY_ROUTE+"/verified-release/"+tag,request.url));
  try {
    const cached=cache&&await cache.match(key);
    if(cached)return await cached.json();
  }catch{}
  try {
    const response=await fetch("https://api.github.com/repos/itschase/BlockTok/releases/tags/"+tag,{
      method:"GET",redirect:"manual",signal:AbortSignal.timeout(6000),
      headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10","User-Agent":"BlockTok-Policy-Release-Feed"}
    });
    const release=await readPreviewReleases(response);
    const prerelease=channel==="preview";
    if(release?.tag_name!==tag||release.draft!==false||release.prerelease!==prerelease)return null;
    const verified=verifiedReleaseAssets(release,prerelease,prerelease?Number(match[4]):0);
    if(cache&&ctx)ctx.waitUntil(cache.put(key,json(verified,200,{"Cache-Control":"public, max-age="+PREVIEW_CACHE_SECONDS})).catch(()=>{}));
    return verified;
  }catch{return null;}
}

export async function getManagedRelease(request,ctx,setting,channel,releaseToken) {
  if(setting==="off")return null;
  if(setting!=="latest")return await pinnedRelease(request,ctx,setting,channel);
  if(channel==="stable")return await stablePolicyUpdate(request,ctx,releaseToken);
  const response=await previewUpdate(request,ctx);
  return response.ok?(await response.json()).preview:null;
}

async function previewUpdate(request,ctx) {
  // No incoming header, cookie, authorization, or query string is forwarded.
  const cache=globalThis.caches?.default;
  const key=new Request(new URL(PREVIEW_ROUTE+"/verified-v2",request.url),{method:"GET"});
  try {
    const cached=cache&&await cache.match(key);
    if(cached)return json(await cached.json());
  } catch { /* An unavailable edge cache must not break update checks. */ }

  const unavailable=()=>json({error:"preview_unavailable"},503);
  let response;
  try {
    response=await fetch(PREVIEW_RELEASES,{
      method:"GET",redirect:"manual",signal:AbortSignal.timeout(6000),
      headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10",
        "User-Agent":"BlockTok-Preview-Release-Feed"}
    });
  } catch { return unavailable(); }
  if(response.status===403||response.status===429||response.status>=500)return unavailable();
  let value;
  try { value={preview:verifiedPreview(await readPreviewReleases(response))}; }
  catch { return json({error:"preview_unavailable"},503); }

  if(cache&&ctx)ctx.waitUntil(cache.put(key,json(value,200,{"Cache-Control":"public, max-age="+PREVIEW_CACHE_SECONDS})).catch(()=>{}));
  return json(value);
}

async function stablePolicyUpdate(request,ctx,releaseToken) {
  // Cache only verified public release metadata, never the per-build policy.
  const cache=globalThis.caches?.default;
  const key=new Request(new URL(POLICY_ROUTE+"/latest-stable",request.url),{method:"GET"});
  try{
    const cached=cache&&await cache.match(key);
    if(cached)return await cached.json();
  }catch{}
  try{
    const signal=AbortSignal.timeout(6000);
    const lookup=token=>fetch(STABLE_RELEASE,{method:"GET",redirect:"manual",signal,
      headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10",
        "User-Agent":"BlockTok-Policy-Release-Feed",...(token?{Authorization:"Bearer "+token}:{})}});
    let response=await lookup(releaseToken);
    // The issue token may not have Contents: read. Public metadata still works without it.
    if(releaseToken&&[401,403,404].includes(response.status)&&response.headers.get("x-ratelimit-remaining")!=="0"&&!response.headers.has("retry-after")) {
      await response.body?.cancel().catch(()=>{});
      response=await lookup();
    }
    const release=await readPreviewReleases(response);
    if(release?.draft!==false||release.prerelease!==false||typeof release.tag_name!=="string"||
       !STABLE_TAG.test(release.tag_name))return null;
    const verified=verifiedReleaseAssets(release,false,0);
    if(cache) {
      const write=cache.put(key,json(verified,200,{"Cache-Control":"public, max-age="+PREVIEW_CACHE_SECONDS})).catch(()=>{});
      if(ctx)ctx.waitUntil(write); else await write;
    }
    return verified;
  }catch{return null;}
}

const OFFICIAL_BUILD_RUNS="https://api.github.com/repos/itschase/BlockTok/actions/workflows/build.yml/runs?status=success&event=pull_request&per_page=8";
let testBuildCatalogMemory=null,testBuildCatalogPending=null;
function policyVersionIsNewer(candidate,stable) {
  if(!POLICY_VERSION.test(candidate)||!POLICY_VERSION.test(stable))return false;
  const a=candidate.split(".").map(Number),b=stable.split(".").map(Number);
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];
  return false;
}
async function verifiedTestBuilds(request,ctx) {
  // Fixed cache key: random version probes cannot multiply GitHub fetches.
  const cache=globalThis.caches?.default;
  const key=new Request(new URL(POLICY_ROUTE+"/verified-test-builds-v1",request.url));
  const lifetime=120_000,now=Date.now();
  if(testBuildCatalogMemory?.until>now)return testBuildCatalogMemory.values;
  if(testBuildCatalogPending)return testBuildCatalogPending;
  const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10",
    "User-Agent":"BlockTok-Build-Verification"};
  const get=url=>fetch(url,{method:"GET",redirect:"manual",signal:AbortSignal.timeout(4500),headers});
  testBuildCatalogPending=(async()=>{
    try {
      const cached=cache&&await cache.match(key);
      if(cached){
        const verified=await cached.json();
        if(Array.isArray(verified)&&verified.length<=8&&verified.every(v=>typeof v==="string"&&POLICY_VERSION.test(v))){
          testBuildCatalogMemory={until:now+lifetime,values:verified};
          return verified;
        }
      }
    }catch{}
    let values=[];
    try {
      const raw=await readPreviewReleases(await get(OFFICIAL_BUILD_RUNS));
      const runs=Array.isArray(raw?.workflow_runs)?raw.workflow_runs.slice(0,8):[];
      const unique=new Set();
      for(const run of runs){
        const completed=Date.parse(run?.updated_at);
        if(run?.status!=="completed"||run.conclusion!=="success"||run.event!=="pull_request"||
           run.head_repository?.full_name!=="itschase/BlockTok"||run.repository?.full_name!=="itschase/BlockTok"||
           run.path!==".github/workflows/build.yml"||!/^[a-f0-9]{40}$/.test(run.head_sha)||
           !Number.isFinite(completed)||completed>now||now-completed>7*86400000)continue;
        unique.add(run.head_sha);
      }
      values=[...new Set((await Promise.all([...unique].map(async sha=>{
        try{
          const response=await get("https://api.github.com/repos/itschase/BlockTok/contents/VERSION?ref="+sha);
          const version=await readPreviewReleases(response);
          if(version?.path!=="VERSION"||version.encoding!=="base64"||!Number.isSafeInteger(version.size)||
             version.size<1||version.size>32||typeof version.content!=="string"||version.content.length>64)return null;
          const result=atob(version.content.replace(/\s/g,"")).trim();
          return POLICY_VERSION.test(result)?result:null;
        }catch{return null;}
      }))).filter(Boolean))];
      if(cache&&ctx)ctx.waitUntil(cache.put(key,json(values,200,{"Cache-Control":"public, max-age=120"})).catch(()=>{}));
    }catch{}
    testBuildCatalogMemory={until:now+lifetime,values};
    return values;
  })();
  try{return await testBuildCatalogPending;}finally{testBuildCatalogPending=null;}
}

function policyLookupUnavailable() {
  return json({error:"policy_unavailable"},503,{"Retry-After":"30"});
}

async function blockTokPolicy(request,env,ctx,url) {
  const params=url.searchParams;
  const version=params.get("version")??"",preview=params.get("preview")??"";
  if([...params].length!==2||params.getAll("version").length!==1||params.getAll("preview").length!==1||
     !POLICY_VERSION.test(version)||!POLICY_PREVIEW.test(preview))return json({error:"invalid_build"},400);
  let update=null;
  if(env.BLOCKTOK_MANAGED_POLICY) {
    const channel=preview==="0"?"stable":"preview";
    update=await getManagedRelease(request,ctx,channel==="stable"?"latest":env.BLOCKTOK_MANAGED_POLICY.channels.preview,channel,env.GITHUB_ISSUE_CREATE_TOKEN);
  }
  else if(preview==="0")update=await stablePolicyUpdate(request,ctx,env.GITHUB_ISSUE_CREATE_TOKEN);
  else try{
    const response=await previewUpdate(request,ctx);
    if(response.ok)update=(await response.json()).preview??null;
  }catch{}
  // Preserve stable/older rules. On a newer unlisted test build, the
  // client version must match a recent successful build in the owned repo.
  const policy=env.BLOCKTOK_MANAGED_POLICY,pair=version+":"+preview;
  if(policy&&preview==="0"&&update?.prerelease===false&&
     policyVersionIsNewer(version,update.tag_name.slice(1))&&
     !policy.denied?.includes(pair)&&!policy.allowlist.includes(pair)&&
     typeof env.BLOCKTOK_REGISTER_VERIFIED_TEST==="function"){
    try{
      if((await verifiedTestBuilds(request,ctx)).includes(version)){
        const current=await env.BLOCKTOK_REGISTER_VERIFIED_TEST("v"+version,pair);
        // Consult the serialized result; an owner disabling the build wins.
        env=Object.assign(Object.create(env),{BLOCKTOK_MANAGED_POLICY:current});
      }
    }catch{return policyLookupUnavailable();}
  }
  const collectLogs=await autoLogAllowed(env,version,preview,request,ctx,update);
  if(collectLogs===null)return policyLookupUnavailable();
  return json({schema:1,version,preview:Number(preview),collectLogs,update});
}

async function authorized(input, secret) {
  if (!secret || !input || input.length > 96) return false;
  const encoder = new TextEncoder();
  const a = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  const b = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i];
  return mismatch === 0;
}

function basic(header) {
  if (!header.startsWith("Basic ") || header.length > 160) return "";
  try {
    const value = atob(header.slice(6));
    return value.startsWith("reviewer:") ? value.slice(9) : "";
  } catch { return ""; }
}

async function readReport(request, publication = "") {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return [415];
  if (!request.body || Number(request.headers.get("Content-Length")) > MAX_BODY) return [413];
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, body = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return [413]; }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    const report = JSON.parse(body);
    if (publication ? validReportV3(report, publication) : validReport(report)) return [200, report, body];
    return [400, null, null, publication ? v3RejectedRows(report, publication) : null];
  } catch { return [400]; }
  finally { reader.releaseLock(); }
}

const version = value => typeof value === "string" && /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(value);
const runtimeSymbol = /^(?:UI class: [A-Za-z_$][A-Za-z0-9_.$]{0,159}|Native selector: [A-Za-z_][A-Za-z0-9_:]{0,119}|LIVE labels: v\d{1,4} r\d{1,4} h\d{1,4} prior\d{1,4} b\d{1,8})(?![\s\S])/;
const appCallSite = /^(?:App image UUID: (?:[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}|unknown)|App call site: (?:f(?:[1-9]|1[0-9]|2[0-3]) \+0x[0-9a-f]{1,16}|unobserved))(?![\s\S])/;
const handoffOrigin = /^(?:URL route: (?:https?|x-safari-https?|other scheme|unverified)|Universal-link-only option: (?:yes|no|not supplied)|No observed synchronous (?:control|touch) dispatch|Open nested in (?:control dispatch \(touch event\)|control dispatch \(no event supplied\)|completed touch dispatch)|Platform frame: f(?:[1-9]|[1-3][0-9]) [A-Za-z0-9_.-]{1,80} \+0x[0-9a-f]{1,16}(?: (?:[+-]\[[A-Za-z0-9_.$(): +\-]{1,300}\]|[_A-Za-z0-9]+))?)(?![\s\S])/;

function validReport(report) {
  if (!report || typeof report !== "object" || Object.keys(report).length !== 5 ||
      (report.schema !== 1 && report.schema !== 2) || !version(report.blocktok) || !version(report.tiktok) || !version(report.ios) ||
      !Array.isArray(report.events) || !report.events.length || report.events.length > (report.schema === 2 ? 600 : 240)) return false;
  return report.events.every(entry => Array.isArray(entry) && entry.length === (report.schema === 2 ? 5 : 4) &&
    Number.isSafeInteger(entry[0]) && entry[0] >= 0 && entry[0] <= 7 * 86400000 &&
    SCOPES.has(entry[1]) && EVENTS.has(entry[2]) &&
    Number.isSafeInteger(entry[3]) && entry[3] >= 0 && entry[3] <= 100000 &&
    (report.schema === 1 || (Array.isArray(entry[4]) && entry[4].length <= 20 &&
      entry[4].every(detail => typeof detail === "string" && (DETAILS.has(detail) || runtimeSymbol.test(detail) ||
        (entry[1] === "external" && entry[2] === "requested" && appCallSite.test(detail)) ||
        ((entry[1] === "external" || entry[1] === "interruption") && handoffOrigin.test(detail)))))));
}

const structureSurfaces = new Set(["foryou", "search", "live", "teaser", "presentation"]);
const coverageCodes = new Set(["baseline", "delta", "truncated", "not_present", "not_inspected", "stale", "container_only"]);
const structuralRoles = new Set(["surface", "control", "commerce", "auction_candidate", "container", "player", "overlay", "label"]);
const structuralRegions = new Set(["top", "center", "bottom", "left", "right", "offscreen"]);
const structuralVisibility = new Set(["visible", "hidden", "unknown"]);
const className = /^[A-Za-z_$][A-Za-z0-9_.$]{0,95}(?![\s\S])/;
const measurementCodes = new Set(["renderer", "signal", "evaluated", "skipped", "settled", "playback"]);
const visitId = value => Number.isInteger(value) && value >= 0 && value <= 1_000_000;

function validStructure(extra, blocktok) {
  // Some shipped Objective-C serializers box their attachment comparison as
  // a numeric 0 or 1. It is a flag, not an identifier or a free-form value.
  const validAttachment = value => typeof value === "boolean" ||
    ((blocktok === "1.2.73" || blocktok === "1.2.75" || blocktok === "1.2.76" || blocktok === "1.3.0") && (value === 0 || value === 1));
  return hasKeys(extra, "kind", "surface", "coverage", "nodes") && extra.kind === "ui" &&
    structureSurfaces.has(extra.surface) && coverageCodes.has(extra.coverage) &&
    Array.isArray(extra.nodes) && extra.nodes.length <= 12 && extra.nodes.every(node =>
      Array.isArray(node) && node.length === 7 && ["add", "remove", "change"].includes(node[0]) &&
      typeof node[1] === "string" && className.test(node[1]) &&
      typeof node[2] === "string" && className.test(node[2]) && structuralRoles.has(node[3]) &&
      structuralRegions.has(node[4]) && structuralVisibility.has(node[5]) && validAttachment(node[6]));
}

function validReportV3(report, publication) {
  if (!hasKeys(report, "schema", "blocktok", "tiktok", "ios", "events", "counts") || report.schema !== 3 ||
      !preciseVersion(report.blocktok) || !version(report.tiktok) || !version(report.ios) ||
      !hasKeys(report.counts, "skipped", "trimmed", "coalesced") ||
      !Object.values(report.counts).every(visitId) ||
      !Array.isArray(report.events) || !report.events.length || report.events.length > 600) return false;
  let last = 0, flags = 0;
  const marked = new Set();
  return report.events.every(row => {
    if (!Array.isArray(row) || row.length !== 7) return false;
    const [time, scope, code, operation, details, visit, extra] = row;
    if (!Number.isSafeInteger(time) || time < last || time > 7 * 86400000 || !visitId(operation) || !visitId(visit) ||
        !(SCOPES.has(scope) || scope === "structure") || !(EVENTS.has(code) || measurementCodes.has(code)) ||
        !Array.isArray(details) || details.length > 20 || !details.every(detail => typeof detail === "string" &&
          (DETAILS.has(detail) || v3Details.has(detail) || runtimeSymbol.test(detail) ||
           (scope === "external" && code === "requested" && appCallSite.test(detail)) ||
           (["external", "interruption"].includes(scope) && handoffOrigin.test(detail))))) return false;
    last = time;
    if (scope === "structure") return code === "observed" && extra !== null && validStructure(extra, report.blocktok);
    if (extra === null) return true;
    if (publication !== "manual" || scope !== "miss" || code !== "observed" || operation === 0 ||
        marked.has(operation) || ++flags > 16 || !validFlag(extra)) return false;
    if (Object.values(extra.fields).some(field => field.status === "visible") && visit === 0) return false;
    marked.add(operation);
    return true;
  });
}

// Give the native client the positions of independently invalid rows so it
// can keep the rest. Never return or log the payload, field values, or IDs.
function v3RejectedRows(report, publication) {
  if (!Array.isArray(report?.events) || report.events.length < 1 || report.events.length > 600 ||
      !validReportV3({...report,events:[[0,"interruption","observed",0,[],0,null]]},publication)) return null;
  const rejected = [];
  let last = 0;
  for (let index = 0; index < report.events.length; index++) {
    const row = report.events[index];
    if (!validReportV3({...report,events:[row]},publication) || row[0] < last) {
      if (rejected.length === 64) return null;
      rejected.push(index);
    } else last = row[0];
  }
  return rejected.length ? rejected : null;
}

async function publishV3(request, env, ctx) {
  if (request.headers.has("Origin")) return json({ error: "native_client_required" }, 403);
  const visibility = request.headers.get("BlockTok-Report-Visibility");
  const ackMode=request.headers.get("X-BlockTok-Diagnostic-Ack");
  if(ackMode!==null&&ackMode!=="stored-v1")return json({error:"unsupported_diagnostic_ack"},400);
  const storedAck=ackMode==="stored-v1";
  const publication=request.headers.get("BlockTok-Publication");
  if(publication!==null&&(publication!=="github-inline-v1"||!storedAck))
    return json({error:"unsupported_diagnostic_publication"},400);
  if(storedAck&&env.BLOCKTOK_DIAGNOSTIC_WINDOWS!=="1")return json({error:"storage_ack_unavailable"},503,{"Retry-After":"60"});
  const session = visibility === "public-session-v3";
  if (!session && visibility !== "public-github-v3") return json({ error: "invalid_report_visibility" }, 400);
  const id = request.headers.get("BlockTok-Submission") ?? "";
  const ordinal = request.headers.get("BlockTok-Batch") ?? "";
  if (!ID.test(id) || !/^[1-9]\d{0,5}$/.test(ordinal) || (!session && ordinal !== "1"))
    return json({ error: "invalid_batch" }, 400);
  const { success } = await env.REPORT_LIMIT.limit({
    key: (session ? "session:" : "report:") + (request.headers.get("CF-Connecting-IP") ?? "unknown")
  });
  if (!success) return json({ error: "try_later" }, 429, { "Retry-After": "60" });
  const [status, report, body, invalidRows] = await readReport(request, session ? "session" : "manual");
  if (!report) return json({ error: "invalid_report", ...(invalidRows ? { invalidRows } : {}) }, status);
  if(publication!==null&&report.blocktok!=="1.4.0")return json({error:"unsupported_diagnostic_publication"},400);
  if (session) {
    if (request.headers.get("BlockTok-Consent") !== "granted") return json({error:"automatic_logging_disabled"},403);
    const allowed = await autoLogAllowed(env, report.blocktok, request.headers.get("BlockTok-Preview") ?? "",request,ctx);
    if (allowed === null) return policyLookupUnavailable();
    if (!allowed) return json({error:"automatic_logging_disabled"},403);
  }
  // A stored receipt acknowledges intake, even while GitHub credentials are unavailable.
  if (!env.BLOCKTOK_REPORT_PUBLISHER || (!storedAck && !env.GITHUB_ISSUE_CREATE_TOKEN))
    return json({ error: "filing_unavailable" }, 503);
  const marker = await ticketMarker([session ? "session" : "manual", report.blocktok, id].join(":"));
  const target=env.BLOCKTOK_REPORT_PUBLISHER.getByName(marker);
  const input={api:ISSUE_API,marker,sequence:Number(ordinal),digest:await ticketMarker(body),rows:report.events.length,
    parts:diagnosticLogParts(report),version:report.blocktok,session,
    storedAck};
  const scope=session?"session":"manual";
  const publicMode=publication==="github-inline-v1"?"inline-v1:"+scope:!storedAck&&report.blocktok==="1.3.5"?scope:null;
  if(env.BLOCKTOK_DIAGNOSTIC_WINDOWS==="1")return await target.queuedPublish({...input,report,publicMode});
  return await target.publish({...input,publicMode});
}

async function receive(request, env, ctx) {
  if (request.headers.has("Origin")) return json({ error: "native_client_required" }, 403);
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.REPORT_LIMIT.limit({ key: "report:" + ip });
  if (!success) return json({ error: "try_later" }, 429, { "Retry-After": "60" });
  const [status, report] = await readReport(request);
  if (!report) return json({ error: "invalid_report" }, status);
  const visibility = request.headers.get("BlockTok-Report-Visibility");
  if (visibility !== null && visibility !== PUBLIC_VISIBILITY) return json({error:"invalid_report_visibility"},400);
  const publicLog = visibility === PUBLIC_VISIBILITY;
  if (publicLog && (!env.GITHUB_ISSUE_CREATE_TOKEN || !ctx)) return json({error:"public_filing_unavailable"},503);
  const createdAt = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.REPORTS.put("report:" + id, JSON.stringify({ id, createdAt, report, ...(publicLog ? { publicLog: true } : {}) }), {
    expirationTtl: RETENTION, metadata: { createdAt, blocktok: report.blocktok, events: report.events.length }
  });
  // Non-blocking: a filing-queue failure must not cause a duplicate report upload.
  if ((env.ISSUE_QUEUE_KEY || env.PRIVATE_TICKET_KEY || env.GITHUB_ISSUE_CREATE_TOKEN) && ctx)
    ctx.waitUntil(enqueueDiagnostic(env,id,report.blocktok,publicLog ? report : null).catch(
      () => console.error("Could not enqueue a private diagnostic ticket.")));
  return json({ id }, 201);
}

const preciseVersion = value => typeof value==="string"&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value);
async function ticketMarker(id) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id)));
  return Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
}
// Plain-text projection of the same validated fields used by diagnosticLogParts.
// Revalidate stored bytes before generating any GitHub-visible content.
export function validatedDiagnosticVersion(report) {
  return validReportV3(report,"manual")?report.blocktok:null;
}
export function eligibleDiagnosticPublicMode(report, mode, storedAck) {
  const inline=mode==="inline-v1:session"||mode==="inline-v1:manual";
  return inline?(storedAck===true&&report?.blocktok==="1.4.0"?mode:null):
    !storedAck&&report?.blocktok==="1.3.5"&&["session","manual"].includes(mode)?mode:null;
}
export function publicDiagnosticTranscript(report, mode) {
  const inline=mode==="inline-v1:session"||mode==="inline-v1:manual";
  if(!eligibleDiagnosticPublicMode(report,mode,inline)||!validReportV3(report,inline?mode.slice("inline-v1:".length):mode))return null;
  const {schema,blocktok,tiktok,ios,counts,events}=report;
  const lines=["Schema: "+schema+" | BlockTok: "+blocktok+" | TikTok: "+tiktok+" | iOS: "+ios,
    "Skipped: "+counts.skipped+" | Trimmed: "+counts.trimmed+" | Coalesced: "+counts.coalesced];
  for(const [time,scope,event,operation,details,visit,extra] of events){
    let row=time+" ms | "+scope+" | "+event+" | operation "+operation+(visit?" | visit "+visit:"")+(details.length?" - "+details.join(" | "):"");
    if(extra?.kind==="flag"){
      row+=" | Flagged "+extra.content;
      for(const [name,field] of Object.entries(extra.fields))
        row+=" | "+name+": "+(field.status==="visible"?((name==="handle"?"@":"")+field.value):field.status);
    }else if(extra?.kind==="ui"){
      row+=" | "+extra.surface+" "+extra.coverage;
      for(const [change,node,parent,role,region,visibility,attached] of extra.nodes)
        row+=" | "+change+" "+node+" in "+parent+" ("+role+", "+region+", "+visibility+(attached?", attached)":", detached)");
    }
    lines.push(row);
  }
  const transcript=lines.join("\n");
  return /[`]{3}|[\r\u2028\u2029]/.test(transcript)?null:transcript;
}
function diagnosticLogParts(report) {
  const {schema,blocktok,tiktok,ios,events}=report;
  const text=value=>String(value).replace(/[&<>]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;"})[char]);
  const inert=value=>String(value).replace(/[&<>"'@#]/g,char=>"&#"+char.codePointAt(0)+";");
  const metadata="<p><strong>Schema:</strong> "+schema+" · <strong>BlockTok:</strong> "+text(blocktok)+
    " · <strong>TikTok:</strong> "+text(tiktok)+" · <strong>iOS:</strong> "+text(ios)+"</p>";
  const counts=report.counts;
  const budget=counts ? "<p>Skipped: "+counts.skipped+" · Trimmed: "+counts.trimmed+
    " · Coalesced: "+counts.coalesced+"</p>\n\n" : "";
  const wrap=(rows,label)=>"<details><summary>Full diagnostic log"+label+"</summary>\n\n"+
    metadata+"\n\n"+budget+"<p>"+rows.join("<br>\n")+"</p>\n\n</details>";

  // Measure the rendered body, not the input JSON. Reserve space for the issue/comment marker
  // and the longest possible part label; this keeps every GitHub body under 49,000 UTF-8 bytes.
  const encoder=new TextEncoder();
  const byteLength=value=>encoder.encode(value).length;
  const maxRows=49_000-128-byteLength(wrap([]," (part "+events.length+" of "+events.length+")"));
  const parts=[];
  let batch=[], length=0;
  for (const [time,scope,event,operation,details,visit,extra] of events) {
    const evidence=details?.length ? " — "+details.join(" · ") : "";
    let row=text(time+" ms | "+scope+" | "+event+" | operation "+operation+
      (visit ? " | visit "+visit : "")+evidence);
    if (extra?.kind === "flag") {
      row+=" · Flagged "+extra.content;
      for (const [name,field] of Object.entries(extra.fields)) {
        const value = field.status === "visible"
          ? "<code>"+inert((name==="handle"?"@":"")+field.value)+"</code>"
          : field.status;
        row+=" · "+name+": "+value;
      }
    } else if (extra?.kind === "ui") {
      row+=text(" · "+extra.surface+" "+extra.coverage);
      for (const [change,node,parent,role,region,visibility,attached] of extra.nodes)
        row+=text(" · "+change+" "+node+" in "+parent+" ("+role+", "+region+", "+visibility+
          (attached ? ", attached)" : ", detached)"));
    }
    const bytes=byteLength(row);
    if (batch.length && length+5+bytes>maxRows) {
      parts.push(batch);
      batch=[];
      length=0;
    }
    length+=(batch.length?5:0)+bytes;
    batch.push(row);
  }
  if (batch.length) parts.push(batch);
  return parts.map((rows,i)=>wrap(rows,parts.length>1?" (part "+(i+1)+" of "+parts.length+")":""));
}
function githubPost(env,url,body) {
  return fetch(url,{
    method:"POST",redirect:"manual",signal:AbortSignal.timeout(6000),
    headers:{Accept:"application/vnd.github+json","Content-Type":"application/json",
      "X-GitHub-Api-Version":"2026-03-10","User-Agent":"BlockTok-Diagnostic-Intake",
      Authorization:"Bearer "+env.GITHUB_ISSUE_CREATE_TOKEN},
    body:JSON.stringify(body)
  });
}
async function sessionReport(request,env,ctx) {
  if(request.headers.get("BlockTok-Report-Visibility")!=="public-session-v1")
    return json({error:"public_reporting_not_enabled"},400);
  const token=request.headers.get("BlockTok-Session") ?? "";
  if(request.headers.has("Origin")||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) return json({error:"invalid_session"},400);
  if(!env.GITHUB_ISSUE_CREATE_TOKEN) return json({error:"filing_unavailable"},503);
  const {success}=await env.REPORT_LIMIT.limit({key:"session:"+ (request.headers.get("CF-Connecting-IP") ?? "unknown")});
  if(!success) return json({error:"try_later"},429,{"Retry-After":"60"});
  const [status,report]=await readReport(request);
  if(!report) return json({error:"invalid_report"},status);
  const preview=request.headers.get("BlockTok-Preview")??"";
  const allowed=await autoLogAllowed(env,report.blocktok,preview,request,ctx);
  if(allowed===null)return policyLookupUnavailable();
  if(!allowed)return json({error:"automatic_logging_disabled"},403);
  const marker=await ticketMarker(token);
  const key="public-session:"+marker;
  const value=await env.REPORTS.get(key);
  let issue=Number(value);
  const parts=diagnosticLogParts(report);
  const opening=request.method==="POST";
  if(opening&&issue>0) return json({issue},200);
  if(opening&&value==="pending") return json({error:"creation_pending"},409);
  if(!opening&&!(issue>0)) return json({error:"session_not_found"},404);
  if(opening){
    const allowed=await env.REPORT_LIMIT.limit({key:"blocktok-issue-create:global"});
    if(!allowed.success) return json({error:"try_later"},429,{"Retry-After":"60"});
    await env.REPORTS.put(key,"pending",{expirationTtl:RETENTION});
    const response=await githubPost(env,ISSUE_API,{
      title:"BlockTok "+report.blocktok+" diagnostic session ("+marker.slice(0,12)+")",
      body:parts[0],labels:["bug"]
    });
    if(response.status!==201){
      if(response.status>=400&&response.status<500) await env.REPORTS.delete(key);
      return json({error:"filing_unavailable"},503);
    }
    issue=(await response.json()).number;
    if(!Number.isSafeInteger(issue)||issue<1) return json({error:"filing_unavailable"},503);
    await env.REPORTS.put(key,String(issue),{expirationTtl:RETENTION});
  }
  for(const part of opening?parts.slice(1):parts){
    const response=await githubPost(env,ISSUE_API+"/"+issue+"/comments",{body:part});
    if(response.status!==201) return json({error:"update_unconfirmed",issue},503);
  }
  return json({issue},opening?201:200);
}
async function enqueueDiagnostic(env,id,version,publicReport) {
  const options={expirationTtl:RETENTION,metadata:{blocktok:version}};
  const enqueue=()=>env.REPORTS.put("private-ticket:" + id,id,options);
  if (!env.GITHUB_ISSUE_CREATE_TOKEN) return await enqueue();
  // Separate this from scheduled filing; they must not race to file the same report.
  await env.REPORTS.put("direct-ticket:" + id,id,options);
  try {
    const limited = await env.REPORT_LIMIT.limit({key:"blocktok-issue-create:global"});
    if (!limited.success) {
      if (!publicReport) return await enqueue();
      console.warn("BlockTok public diagnostic issue creation rate limited.");
      return;
    }
    const marker=await ticketMarker(id);
    const parts=publicReport ? diagnosticLogParts(publicReport) : [];
    const response=await githubPost(env,ISSUE_API,{
      title:"BlockTok"+(preciseVersion(version)?" "+version:"")+" diagnostic ("+marker.slice(0,12)+")",
      body:"<!-- blocktok-diagnostic-ticket:"+marker+" -->\n"+
        (parts[0] || "A BlockTok diagnostic is available for maintainers to review. Its log is not public and is not included in this issue."),
      assignees:["itschase"],labels:["bug"],type:"Bug",status:"Todo"
    });
    if (response.status!==201) {
      console.warn("BlockTok issue creation returned HTTP "+response.status+".");
      if (!publicReport && [400,401,403,404,422,429].includes(response.status)) await enqueue();
      return;
    }
    const issue=await response.json();
    if(Number.isSafeInteger(issue.number)&&issue.number>0) {
      await env.REPORTS.put("direct-ticket-result:" + id,String(issue.number),options);
      if (parts.length > 1) {
        let posted=1;
        try {
          for (let i=1;i<parts.length;i++) {
            const comment=await githubPost(env,ISSUE_API+"/"+issue.number+"/comments",{
              body:"<!-- blocktok-diagnostic-log:"+marker+":"+(i+1)+" -->\n"+parts[i]
            });
            if (comment.status!==201) break;
            posted++;
          }
        } finally {
          await env.REPORTS.put("direct-ticket-log:"+id,JSON.stringify({issue:issue.number,posted,total:parts.length}),options);
          if (posted!==parts.length) console.warn("BlockTok diagnostic issue #"+issue.number+" has incomplete log delivery.");
        }
      }
      console.log("Created BlockTok diagnostic issue #"+issue.number+".");
    }
    else console.warn("BlockTok issue creation returned no verified issue number.");
  } catch {
    // The receipt remains available; do not blindly retry an uncertain POST.
    console.warn("BlockTok issue creation could not be confirmed.");
  }
}

async function privateTicketQueue(request, env, url, publicQueue = false) {
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ") || !await authorized(header.slice(7), publicQueue ? env.ISSUE_QUEUE_KEY : env.PRIVATE_TICKET_KEY))
    return json({ error: "unauthorized" }, 401);
  const cursor = url.searchParams.get("cursor") || undefined;
  if (cursor && cursor.length > 2048) return json({error:"invalid_cursor"},400);
  const page = await env.REPORTS.list({prefix:"private-ticket:",limit:50,cursor});
  const ids = page.keys.map(({name})=>name.slice("private-ticket:".length)).filter(id=>ID.test(id));
  if (publicQueue) {
    const tickets = await Promise.all(page.keys.map(async ({name,metadata}) => {
      const id = name.slice("private-ticket:".length);
      if (!ID.test(id)) return null;
      const marker=await ticketMarker(id);
      const build=metadata?.blocktok;
      return {marker,version:preciseVersion(build)?build:null};
    }));
    const rows=tickets.filter(Boolean);
    return json({ids:rows.map(x=>x.marker),versions:Object.fromEntries(rows.filter(x=>x.version).map(x=>[x.marker,x.version])),
      cursor:page.list_complete?null:page.cursor});
  }
  return json({ids,cursor:page.list_complete?null:page.cursor});
}

async function inbox(request, env, header, url) {
  const token = header.startsWith("Bearer ") ? header.slice(7) : basic(header);
  if (!await authorized(token, env.REVIEW_KEY))
    return json({ error: "private_inbox" }, 401, { "WWW-Authenticate": 'Basic realm="BlockTok reports", charset="UTF-8"' });
  const id = url.pathname.slice("/blocktok/inbox/".length);
  if (id) {
    if (!ID.test(id)) return json({ error: "not_found" }, 404);
    const record = await env.REPORTS.get("report:" + id, "json");
    return record ? json(record) : json({ error: "not_found" }, 404);
  }
  const cursor = url.searchParams.get("cursor") || undefined;
  if (cursor && cursor.length > 2048) return json({ error: "invalid_cursor" }, 400);
  const page = await env.REPORTS.list({ prefix: "report:", limit: 50, cursor });
  const reports = page.keys.map(({ name, metadata }) => {
    const id = name.slice("report:".length);
    return { id, ...metadata, path: "/blocktok/inbox/" + id };
  }).sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  if (header.startsWith("Basic ") && request.headers.get("Accept")?.includes("text/html")) {
    const rows = reports.filter(report => ID.test(report.id)).map(report =>
      '<li><a href="' + report.path + '">' + report.id + "</a></li>").join("");
    const more = page.list_complete ? "" : '<p><a href="?cursor=' + encodeURIComponent(page.cursor) + '">Next page</a></p>';
    return new Response("<!doctype html><meta charset=utf-8><title>BlockTok report inbox</title>" +
      "<h1>BlockTok report inbox</h1>" + (rows ? "<ul>" + rows + "</ul>" : "<p>No reports yet.</p>") + more,
      { headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
  }
  return json({ reports, cursor: page.list_complete ? null : page.cursor });
}

export default {
  async fetch(request, env, ctx, managedPreview) {
    const url = new URL(request.url);
    const { pathname } = url;
    const authorization = request.headers.get("Authorization") ?? "";
    try {
      if (pathname === "/" && request.method === "GET") return json({ service: "itschase-apps" });
      if (pathname === POLICY_ROUTE && request.method === "GET") return await blockTokPolicy(request,env,ctx,url);
      if (pathname === "/api/blocktok/v3/diagnostics" && request.method === "GET")
        return json({ schema:3, publication:!!(env.BLOCKTOK_REPORT_PUBLISHER && env.GITHUB_ISSUE_CREATE_TOKEN) });
      if (pathname === "/api/blocktok/v3/diagnostics" && request.method === "POST") return await publishV3(request,env,ctx);
      if (pathname === PREVIEW_ROUTE && request.method === "GET") {
        const setting=managedPreview??"latest";
        if(setting==="latest")return await previewUpdate(request,ctx);
        if(setting==="off")return json({preview:null});
        const preview=await getManagedRelease(request,ctx,setting,"preview");
        return preview?json({preview}):json({error:"preview_unavailable"},503);
      }
      if (pathname === "/api/blocktok/v1/ticket-queue" && request.method === "GET")
        return await privateTicketQueue(request, env, url, true);
      if (pathname === "/api/blocktok/v1/private-ticket-queue" && request.method === "GET")
        return await privateTicketQueue(request, env, url);
      if (pathname === "/api/blocktok/v1/reports" && request.method === "POST")
        return await receive(request, env, ctx);
      if(pathname==="/api/blocktok/v1/session"&&["POST","PATCH"].includes(request.method))
        return await sessionReport(request,env,ctx);
      if ((pathname === "/blocktok/inbox" || pathname.startsWith("/blocktok/inbox/")) && request.method === "GET")
        return await inbox(request, env, authorization, url);
      return json({ error: "not_found" }, 404);
    } catch {
      return json({ error: "service_unavailable" }, 503);
    }
  }
};
