import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../server";
import { createCmsStore } from "../server/cmsStore";
import { createPublicRepoReader } from "../shared/repoReader";
import { createFeaturedRepositoriesSection } from "../shared/pagePresets";
import { createBlock, sanitizeBlocks } from "../shared/cmsTypes";
import { DEFAULT_REPOSITORY_PROPS, normalizeRepository, sanitizeRepositoryProps, type RepositoryProps } from "../shared/featuredRepos";
import { findBlock, flattenOutline, hasSectionPreset } from "../src/lib/blockTree";

const root = "https://api.github.com/repos/itschase/blocktok";
const SHA = "0123456789abcdef0123456789abcdef01234567";
function mockGitHub(r: string) {
  if (r === root) return Response.json({ full_name: "itschase/BlockTok", private: false, visibility: "public",
   stargazers_count: 5, forks_count: 0, default_branch: "main", language: "Objective-C", open_issues_count: 2,
   license: {spdx_id:"0BSD"}, pushed_at:"2026-12-11T13:15:59Z",
   description:"Not part of the public projection" });
  if (r === root+"/commits?per_page=5&sha=main") return Response.json([
    { sha: SHA, commit:{ message: "Keep first line\nDo not fetch more content", committer:{ date:"2026-12-10T08:00:00Z" } }, author:{ login:"not-in-projection" } },
    { sha:"broken", commit:{message:"discard"} }
  ]);
  return Response.json({error:"not found"}, {status:404});
}

test("repo cards are individually configurable; inserting a preset selects no repository", () => {
  const section = createFeaturedRepositoriesSection();
  const blank = flattenOutline([section]).find(x=>x.block.type==="repository")!.block;
  assert.equal((blank.props as RepositoryProps).repository,"");
  assert.equal(hasSectionPreset(sanitizeBlocks([section]),"featured-repositories"),true);
  assert.equal(findBlock([section], blank.id)?.type,"repository");
  const p = sanitizeRepositoryProps({repository:" https://github.com/ItsChase/BlockTok/ ",stats:["language","stars","stars","hidden"],commitLimit:5,showCommitMessages:false});
  assert.equal(p.repository,"itschase/blocktok");
  assert.deepEqual(p.stats,["stars","language"]);
  assert.equal(p.commitLimit,5);
  for(const invalid of ["https://foo.test/itschase/BlockTok", "https://github.com.evil.test/foo/bar", "owner/..", "owner/bar?x", "owner/bar/commits", "github.com/owner/repo"]) {
    assert.equal(normalizeRepository(invalid),"");
  }
  assert.equal(sanitizeRepositoryProps({commitLimit:350}).commitLimit,0);
});

test("public metadata is cached, commit details are opt-in, and the preview projection does not expose unselected fields", async () => {
  const calls: string[]=[];
  let now=0;
  const reader=createPublicRepoReader(async (u,i)=>{
    calls.push(String(u));
    assert.equal(new Headers(i?.headers).has("authorization"),false);
    assert.equal(i?.redirect,"error");
    return mockGitHub(String(u));
  },()=>now);
  const base={...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok",stats:["forks"] as RepoStatList,commitLimit:0,showCommitMessages:false};
  const values=await Promise.all([reader(base),reader(base)]);
  assert.deepEqual(values,[{stats:{forks:0},commits:null},{stats:{forks:0},commits:null}]);
  assert.deepEqual(calls,[root]);
  const withoutMessages=await reader({...base,stats:["license","defaultBranch"],commitLimit:1});
  assert.deepEqual(withoutMessages,{ stats:{license:"0BSD",defaultBranch:"main"}, commits:[{sha:SHA,date:"2026-12-10T08:00:00.000Z"}] });
  assert.equal((await reader({...base,commitLimit:3,showCommitMessages:true}))?.commits?.[0].message,"Keep first line");
  assert.equal(calls.length,2);
  now=10*60_000+1;
  await reader(base);
  assert.equal(calls.length,3);
});
type RepoStatList = RepositoryProps["stats"];

test("nonpublic and unverified metadata never exposes stats or causes a commit request", async () => {
  let calls=0;
  const reader=createPublicRepoReader(async () => {
    calls++;
    return Response.json({full_name:"itschase/blocktok",private:true,visibility:"private",stargazers_count:4});
  });
  assert.equal(await reader({...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok"}),null);
  assert.equal(calls,1);
});

test("anonymous stats only resolve cards present in the current published revision", async t => {
  const original=globalThis.fetch;
  const calls:string[]=[];
  t.mock.method(globalThis,"fetch",async (input:string|URL|Request,init?:RequestInit)=>{
    const u=typeof input==="string"?input:input instanceof URL?input.href:input.url;
    if(u.startsWith("https://api.github.com/")) { calls.push(u); return mockGitHub(u); }
    return original(input,init);
  });
  const store=createCmsStore();
  const featured={...createBlock("repository","repo-card"),props:{...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok",stats:["stars"] as RepoStatList,commitLimit:0}};
  const page=store.saveDraft("home",{expectedDraftVersion:1,blocks:[featured]});
  const server=createApp({store,useLocalReceiver:false}).listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  t.after(()=>server.close());
  const address=server.address();
  assert(address && typeof address!=="string");
  const base="http://127.0.0.1:"+address.port;
  const path="/api/public/featured-repository?slug=%2F&block=repo-card";
  assert.equal((await fetch(base+path)).status,404);
  assert.equal((await fetch(base+"/api/admin/featured-repository?repository=itschase%2Fblocktok")).status,401);
  assert.deepEqual(calls,[]);
  store.publishPage("home",{actorId:"fixture",expectedDraftVersion:page.draftVersion});
  const response=await fetch(base+path);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{snapshot:{stats:{stars:5},commits:null}});
  assert.equal((await fetch(base+path.replace("repo-card","no-card"))).status,404);
  assert.deepEqual(calls,[root]);
});

test("stable release badges are opt-in and expose only enabled fields", async () => {
  const calls:string[]=[];
  const reader=createPublicRepoReader(async (url) => {
    const u=String(url);calls.push(u);
    if(u===root+"/releases/latest")return Response.json({tag_name:"v1.2",name:"Release v1.2",published_at:"2026-12-12T04:15:00Z",draft:false,prerelease:false,assets:[{name:"tool.zip",download_count:5}],html_url:"https://untrusted.example",body:"Not included"});
    return mockGitHub(u);
  });
  const base={...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok",stats:[] as RepoStatList,commitLimit:0};
  assert.deepEqual(await reader(base),{stats:{},commits:null});
  assert.deepEqual(calls,[root]);
  assert.deepEqual(await reader({...base,showRelease:true}),{stats:{},commits:null,release:{state:"available",tag:"v1.2",title:"Release v1.2"}});
  const selected=sanitizeRepositoryProps({...base,showRelease:true,showReleaseDate:true,showReleaseAssets:true});
  assert.deepEqual(await reader(selected),{stats:{},commits:null,release:{state:"available",tag:"v1.2",title:"Release v1.2",publishedAt:"2026-12-12T04:15:00.000Z",assets:1}});
  assert.deepEqual(calls,[root,root+"/releases/latest"]);
});

test("missing stable release is distinct from unavailable, drafts, or prereleases", async () => {
  const props={...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok",commitLimit:0,showRelease:true};
  for (const [reply,state] of [
    [()=>new Response(null,{status:404}),"none"],
    [()=>new Response(null,{status:403}),"unavailable"],
    [()=>Response.json({tag_name:"v2-preview",draft:false,prerelease:true}),"unavailable"],
    [()=>Response.json({tag_name:"v2",draft:true,prerelease:false}),"unavailable"],
    [()=>Response.json({tag_name:"..",draft:false,prerelease:false}),"unavailable"]
  ] as const) {
    const reader=createPublicRepoReader(async url=>String(url)===root ? mockGitHub(root) : reply());
    assert.deepEqual((await reader(props))?.release,{state});
  }
});


test("independent exact counts use default branch, pagination and UTC rolling window", async () => {
  const calls: URL[] = [];
  const now = Date.parse("2026-12-15T04:00:00.000Z");
  const reader = createPublicRepoReader(async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    if (!url.pathname.endsWith("/commits")) return mockGitHub(url.href);
    assert.equal(url.searchParams.get("sha"), "main");
    assert.equal(url.searchParams.get("per_page"), "1");
    if (url.searchParams.has("since")) {
      assert.equal(url.searchParams.get("since"), "2026-11-15T04:00:00.000Z");
      assert.equal(url.searchParams.get("until"), "2026-12-15T04:00:00.000Z");
      return Response.json([]);
    }
    return Response.json([{sha:SHA}], {headers:{Link:'<https://api.github.com/repositories/42/commits?sha=main&per_page=1&page=2>; rel="next", <https://api.github.com/repositories/42/commits?sha=main&per_page=1&page=333>; rel="last"'}});
  },()=>now);
  const base={...DEFAULT_REPOSITORY_PROPS,repository:"itschase/BlockTok",commitLimit:0};
  assert.deepEqual((await reader({...base,stats:["commits30Days"]}))?.stats,{commits30Days:0});
  assert.equal(calls.length,2);
  assert.deepEqual((await reader({...base,stats:["totalCommits"]}))?.stats,{totalCommits:333});
  assert.equal(calls.length,3);
  assert.deepEqual((await reader({...base,stats:["totalCommits","commits30Days"]}))?.stats,{totalCommits:333,commits30Days:0});
  assert.equal(calls.length,3);
});

test("a single commit, an empty repo, and an unknown count are not conflated", async () => {
  for(const [reply,expected] of [
    [()=>Response.json([{sha:SHA}]),1],
    [()=>Response.json({message:"Git Repository is empty."},{status:409}),0],
    [()=>Response.json({message:"Conflict"},{status:409}),undefined],
    [()=>Response.json([{sha:SHA}],{headers:{Link:'<https://api.github.com/repos/itschase/blocktok/commits?per_page=1&page=2>; rel="next"'}}),undefined],
    [()=>Response.json([{sha:SHA}],{headers:{Link:'<https://example.test/commits?per_page=1&page=9000>; rel="last"'}}),undefined],
    [()=>Response.json([{sha:SHA}],{headers:{Link:'<https://api.github.com/repos/itschase/blocktok/commits?per_page=2&page=9>; rel="last"'}}),undefined]
  ] as const) {
    const reader=createPublicRepoReader(async input=>String(input)===root ? mockGitHub(root) : reply());
    const data=await reader({...DEFAULT_REPOSITORY_PROPS,repository:"itschase/blocktok",stats:["totalCommits"],commitLimit:0});
    assert.equal(data?.stats.totalCommits,expected);
  }
});
