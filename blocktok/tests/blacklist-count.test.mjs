import test from "node:test";
import assert from "node:assert/strict";
import {BLACKLIST_COUNT_KEY,updateBlacklistCount} from "../runtime/blacklist-count.mjs";
test("manifest snapshot only writes a changed committed count, including zero",async()=>{
  let value=0,writes=0,reads=0;
  const entries=new Map();
  const storage={get:key=>entries.get(key),put:(key,v)=>{writes++;entries.set(key,v)}};
  const database={withSession(mode){assert.equal(mode,"first-primary");return {prepare(q){assert.match(q,/SUM\(countOfUsernames\)/);return {first(){reads++;return {count:value}}}}}}};
  assert.deepEqual(await updateBlacklistCount(storage,database),{count:0,changed:true});
  assert.deepEqual(await updateBlacklistCount(storage,database),{count:0,changed:false});
  value=1275;
  assert.deepEqual(await updateBlacklistCount(storage,database),{count:1275,changed:true});
  value=-1;
  await assert.rejects(updateBlacklistCount(storage,database),/Invalid manifest count/);
  assert.equal(entries.get(BLACKLIST_COUNT_KEY),1275);
  assert.equal(writes,2);
  assert.equal(reads,4);
});
