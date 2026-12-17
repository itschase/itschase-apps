const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
const HANDLE=/^[a-z0-9_.]{1,64}$/;
const typeOk=value=>value==="shop"||value==="series";
const number=value=>typeof value==="string"&&/^\d{1,15}$/.test(value)&&Number.isSafeInteger(Number(value));
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const json=(body,status=200)=>Response.json(body,{status,headers});
const revisionSQL="SELECT revision FROM blocktok_manifest_revision WHERE id=1";

export async function manifestCatalog(request,db){
  if(request.method!=="GET")return json({error:"not_found"},404);
  if(!db)return json({error:"manifest_unavailable"},503);
  const q=new URL(request.url).searchParams;
  if([...q.keys()].some(k=>!["month","type","cursor","handle"].includes(k)||q.getAll(k).length!==1))
    return json({error:"invalid_request"},400);
  const month=q.get("month"),type=q.get("type"),cursor=q.get("cursor"),term=q.get("handle");
  if(term!==null){
    const handle=term.trim().replace(/^@/,"").toLowerCase();
    if(!HANDLE.test(handle)||q.size!==1)return json({error:"invalid_request"},400);
    try{
      // Match a whole quoted token, never part of another handle.
      const matches=await db.prepare(`SELECT type,date AS month FROM blocktok_manifest
        WHERE countOfUsernames>0 AND instr(usernames,?)>0 ORDER BY date,type LIMIT 2`).bind("'"+handle+"'").all();
      return json({handle,matches:matches.results});
    }catch{return json({error:"manifest_unavailable"},503);}
  }
  try{
    if(month===null&&type===null){
      const match=cursor===null?null:/^(\d{4}-\d{2})\.(shop|series)$/.exec(cursor);
      if(cursor!==null&&(!match||!MONTH.test(match[1])))return json({error:"invalid_request"},400);
      const afterMonth=match?.[1]??"9999-99",afterType=match?.[2]??"";
      const [totals,groups]=await db.batch([
        db.prepare("SELECT type,SUM(countOfUsernames) AS count FROM blocktok_manifest GROUP BY type"),
        db.prepare(`SELECT date AS month,type,SUM(countOfUsernames) AS count,COUNT(*) AS shards
          FROM blocktok_manifest WHERE countOfUsernames>0 AND (date<? OR (date=? AND type>?))
          GROUP BY date,type ORDER BY date DESC,type ASC LIMIT 13`).bind(afterMonth,afterMonth,afterType)]);
      const page=groups.results.slice(0,12), tail=page.at(-1);
      return json({totals:{shop:totals.results.find(r=>r.type==="shop")?.count??0,
        series:totals.results.find(r=>r.type==="series")?.count??0},
        groups:page,nextCursor:groups.results.length>12?tail.month+"."+tail.type:null});
    }
    if(!MONTH.test(month??"")||!typeOk(type))return json({error:"invalid_request"},400);
    const pieces=cursor===null?null:cursor.split(".");
    if(pieces&&(pieces.length!==5||pieces[0]!==month||pieces[1]!==type||!pieces.slice(2).every(number)||Number(pieces[3])<1))
      return json({error:"invalid_request"},400);
    const minimumKey=pieces?Number(pieces[3]):1, offset=pieces?Number(pieces[4]):0;
    const [meta,part]=await db.batch([
      db.prepare(revisionSQL),
      db.prepare(`SELECT m.key,m.usernames,m.countOfUsernames AS count,
        (SELECT MIN(n.key) FROM blocktok_manifest n WHERE n.type=m.type AND n.date=m.date
         AND n.key>m.key AND n.countOfUsernames>0) AS nextKey
        FROM blocktok_manifest m WHERE m.type=? AND m.date=? AND m.key>=? AND m.countOfUsernames>0
        ORDER BY m.key LIMIT 1`).bind(type,month,minimumKey)]);
    const revision=meta.results[0]?.revision;
    if(!Number.isSafeInteger(revision))return json({error:"manifest_unavailable"},503);
    if(pieces&&Number(pieces[2])!==revision)return json({error:"manifest_changed"},409);
    const row=part.results[0];
    if(!row)return json({handles:[],nextCursor:null});
    if(pieces&&row.key!==minimumKey)return json({error:"invalid_request"},400);
    const tokens=row.usernames.split(";");
    if(tokens.length!==row.count||offset>=tokens.length)return json({error:"manifest_unavailable"},503);
    const handles=tokens.slice(offset,offset+50).map(token=>/^'([a-z0-9_.]{1,64})'$/.exec(token)?.[1]);
    if(handles.some(name=>!name))return json({error:"manifest_unavailable"},503);
    const next=offset+handles.length;
    const position=next<row.count?[row.key,next]:row.nextKey?[row.nextKey,0]:null;
    return json({handles,nextCursor:position?[month,type,revision,...position].join("."):null});
  }catch{return json({error:"manifest_unavailable"},503);}
}
