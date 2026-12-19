import test from "node:test";
import assert from "node:assert/strict";
import { serveBlacklistCount } from "../blocktok/server/blacklistCount";
const url="https://apps.example/blocktok/blacklist-count.json";
test("public blacklist JSON exposes only the saved integer and supports revalidation",async()=>{
  const read=async()=>Response.json({count:1250,usernames:["private-fixture"]});
  const get=await serveBlacklistCount(new Request(url),read);
  assert.equal(get.status,200);
  assert.deepEqual(await get.json(),{count:1250});
  assert.equal(get.headers.get("etag"),'"blocktok-blacklist-1250"');
  assert.equal((await serveBlacklistCount(new Request(url,{headers:{"If-None-Match":'W/"blocktok-blacklist-1250"'}}),read)).status,304);
  assert.equal(await (await serveBlacklistCount(new Request(url,{method:"HEAD"}),read)).text(),"");
  assert.equal((await serveBlacklistCount(new Request(url,{method:"POST"}),async()=>assert.fail("must not read"))).status,405);
  assert.equal((await serveBlacklistCount(new Request(url),async()=>Response.json({count:null}))).status,503);
});
