export const BLACKLIST_COUNT_KEY="public:blacklist-count:v1";

export async function updateBlacklistCount(storage, database) {
  const primary=typeof database.withSession==="function"?database.withSession("first-primary"):database;
  const row=await primary.prepare("SELECT COALESCE(SUM(countOfUsernames), 0) AS count FROM blocktok_manifest").first();
  const count=row?.count;
  if (!Number.isSafeInteger(count)||count<0) throw new Error("Invalid manifest count");
  const previous=await storage.get(BLACKLIST_COUNT_KEY);
  if(previous===count) return {count,changed:false};
  await storage.put(BLACKLIST_COUNT_KEY,count);
  return {count,changed:true};
}
