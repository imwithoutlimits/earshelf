/** Private Oracle -> product Worker bridge. Never expose this API to browsers. */
import { TABLE_COLUMNS } from "./schema-map.ts";
export interface BridgeEnv {
  EARSHELF_DB?: D1Database;
  TAPESTRY_DB?: D1Database;
  AUTH_DB?: D1Database;
  SHARED_DB?: D1Database;
  MEDIA?: R2Bucket;
  INTERNAL_API_SECRET?: string;
  INTERNAL_PUBLIC_URL?: string;
}
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const secureEqual = (a:string,b:string) => { let diff=a.length^b.length;const n=Math.max(a.length,b.length);for(let i=0;i<n;i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0; };
const JSON_COLUMNS = new Set(['prefs','payload','detail','output','input_ref','facts','article','brief','search_queries','block_refs','embedding','tags','smart_rule','cleanup','report','sync_data','locator','supporting_evidence','authority_signals','source_ids','words','metadata','result','options','config']);
const dbValue = (v: unknown) => v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
const decodeRow = (row: any) => { for (const key of Object.keys(row || {})) if (JSON_COLUMNS.has(key) && typeof row[key] === 'string') { try { row[key] = JSON.parse(row[key]); } catch {} } return row; };
const ident = (s: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
const SHARED_TABLES = new Set(['profiles','user_preferences','subscriptions','entitlements','usage_counters','usage_events','billing_events','trials','admins','admin_audit','admin_daily','admin_offers','admin_outreach','admin_settings','admin_user_seen']);
// RPCs that read/write shared tables (usage_counters, trials) must route to SHARED_DB, like SHARED_TABLES db routes.
const SHARED_RPCS = new Set(['consume_usage','consume_usage_daily','refund_usage','start_trial']);
const enc = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign','verify']);
  return enc(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)))));
}
async function authorized(request: Request, env: BridgeEnv) {
  const expected = env.INTERNAL_API_SECRET;
  const actual = request.headers.get('X-Internal-Token') || '';
  return !!expected && secureEqual(actual,expected);
}
function parseFilter(value: string): { op: string; value: string } {
  const i = value.indexOf('.');
  return i < 1 ? { op: 'eq', value } : { op: value.slice(0,i), value: value.slice(i+1) };
}
function whereFrom(params: URLSearchParams, columns: Set<string>) {
  const clauses: string[] = [], values: unknown[] = [];
  for (const [key, raw] of params) {
    if (['select','order','limit','offset','on_conflict'].includes(key)) continue;
    if (key === 'or') {
      const inner=raw.replace(/^\(|\)$/g,'');
      const ors=inner.split(',').map(item=>{
        const m=/^([A-Za-z_][A-Za-z0-9_]*)\.(eq|neq|gt|gte|lt|lte|like|ilike)\.(.*)$/.exec(item);
        if(!m||!columns.has(m[1]))throw new Error('Invalid OR filter');
        values.push(m[3].replace(/\*/g,'%'));
        const op=({eq:'=',neq:'<>',gt:'>',gte:'>=',lt:'<',lte:'<=',like:'LIKE',ilike:'LIKE'} as Record<string,string>)[m[2]];
        return `"${m[1]}" ${op} ?`;
      });
      clauses.push(`(${ors.join(' OR ')})`); continue;
    }
    if (!columns.has(key)) throw new Error(`Unknown column: ${key}`);
    const {op,value}=parseFilter(raw);
    if (op==='eq' || op==='neq' || op==='gt' || op==='gte' || op==='lt' || op==='lte') {
      clauses.push(`"${key}" ${({eq:'=',neq:'<>',gt:'>',gte:'>=',lt:'<',lte:'<='} as Record<string,string>)[op]} ?`); values.push(value);
    } else if (op==='is') {
      clauses.push(`"${key}" IS ${value==='null'?'NULL':value==='true'?'1':'0'}`);
    } else if (op==='in') {
      const list=value.replace(/^\(|\)$/g,'').split(',').map(x=>x.replace(/^"|"$/g,''));
      if (!list.length || list.length>500) throw new Error('Invalid in filter');
      clauses.push(`"${key}" IN (${list.map(()=>'?').join(',')})`); values.push(...list);
    } else if (op==='like' || op==='ilike') {
      clauses.push(`${op==='ilike'?'lower(':''}"${key}"${op==='ilike'?')':''} LIKE ${op==='ilike'?'lower(?)':'?'}`); values.push(value.replace(/\*/g,'%'));
    } else throw new Error(`Unsupported filter operator: ${op}`);
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', values };
}
async function dbRoute(request: Request, db: D1Database, url: URL) {
  const parts=url.pathname.split('/').filter(Boolean); const table=parts[3] || '';
  if (!ident(table)) return json({error:'invalid_table'},400);
  const tableSchema=TABLE_COLUMNS[table];
  if (!tableSchema) return json({error:'unknown_table'},404);
  const columns=new Set(tableSchema);
  const {sql:where,values}=whereFrom(url.searchParams,columns);
  const method=request.method.toUpperCase();
  if (method==='GET') {
    let q=`SELECT * FROM "${table}"${where}`;
    const order=url.searchParams.get('order');
    if(order){ const terms=order.split(',').map(term=>{const [col,dir]=term.trim().split('.');if(!columns.has(col)||!['asc','desc',undefined].includes(dir))throw new Error('Invalid order');return `"${col}" ${dir==='desc'?'DESC':'ASC'}`;}); q+=` ORDER BY ${terms.join(',')}`; }
    const requestedLimit=Number(url.searchParams.get('limit')||1000),requestedOffset=Number(url.searchParams.get('offset')||0);
    const limit=Number.isFinite(requestedLimit)?Math.min(5000,Math.max(1,requestedLimit)):1000;
    const offset=Number.isFinite(requestedOffset)?Math.max(0,Math.min(1_000_000,requestedOffset)):0;
    q+=' LIMIT ? OFFSET ?';
    const rows=await db.prepare(q).bind(...values,limit,offset).all();
    return json((rows.results||[]).map(decodeRow));
  }
  if(method==='POST') {
    const incoming=await request.json() as Record<string,unknown>|Record<string,unknown>[];
    const rows=Array.isArray(incoming)?incoming:[incoming];
    if(!rows.length||rows.length>500) return json({error:'invalid_batch'},400);
    const conflict=(url.searchParams.get('on_conflict')||'').split(',').filter(Boolean);
    if(conflict.some(c=>!columns.has(c))) return json({error:'invalid_conflict_column'},400);
    const prefer=request.headers.get('Prefer')||'';
    const ignore=/resolution=ignore-duplicates/.test(prefer);
    const merge=/resolution=merge-duplicates/.test(prefer);
    const statements=[];
    for(const row of rows){
      const keys=Object.keys(row);
      if(!keys.length||keys.some(k=>!columns.has(k))) return json({error:'invalid_columns',columns:keys.filter(k=>!columns.has(k))},400);
      const updates=keys.filter(k=>!conflict.includes(k));
      let sql=`INSERT INTO "${table}" (${keys.map(k=>`"${k}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')})`;
      if(conflict.length&&(ignore||merge)) sql+=` ON CONFLICT (${conflict.map(k=>`"${k}"`).join(',')}) ${ignore?'DO NOTHING':`DO UPDATE SET ${updates.map(k=>`"${k}"=excluded."${k}"`).join(',')||'"'+conflict[0]+'"=excluded."'+conflict[0]+'"'}`}`;
      else if(ignore) sql+=' ON CONFLICT DO NOTHING';
      statements.push(db.prepare(sql).bind(...keys.map(k=>row[k]===undefined?null:dbValue(row[k]))));
    }
    const result=await db.batch(statements);
    if(/return=minimal/.test(prefer)) return json(null,201);
    const out=[]; for(let i=0;i<rows.length;i++){const r=rows[i]; let got:any=null; if(r.id&&columns.has('id'))got=await db.prepare(`SELECT * FROM "${table}" WHERE id=?`).bind(r.id).first(); else if(result[i]?.meta?.last_row_id)got=await db.prepare(`SELECT * FROM "${table}" WHERE rowid=?`).bind(result[i].meta.last_row_id).first(); else if(conflict.length)got=await db.prepare(`SELECT * FROM "${table}" WHERE ${conflict.map(k=>`"${k}"=?`).join(' AND ')}`).bind(...conflict.map(k=>dbValue(r[k]))).first(); if(got)out.push(decodeRow(got));}
    return json(out.length?out:rows,201);
  }
  if(method==='PATCH'){
    const body=await request.json() as Record<string,unknown>; if(columns.has('updated_at')&&!('updated_at' in body))body.updated_at=new Date().toISOString(); const keys=Object.keys(body);
    if(!where||!keys.length||keys.some(k=>!columns.has(k))) return json({error:'invalid_update'},400);
    const result=await db.prepare(`UPDATE "${table}" SET ${keys.map(k=>`"${k}"=?`).join(',')}${where} RETURNING *`).bind(...keys.map(k=>dbValue(body[k])),...values).all();
    if(/return=minimal/.test(request.headers.get('Prefer')||''))return json(null);
    return json((result.results||[]).map(decodeRow));
  }
  if(method==='DELETE'){
    if(!where) return json({error:'where_required'},400);
    const result=await db.prepare(`DELETE FROM "${table}"${where}`).bind(...values).run();
    return json(/return=minimal/.test(request.headers.get('Prefer')||'')?null:{deleted:result.meta.changes||0});
  }
  return json({error:'method_not_allowed'},405);
}
async function rpcRoute(request: Request, db: D1Database, name: string, env: BridgeEnv) {
  const p=await request.json() as Record<string,any>; const now=new Date().toISOString();
  if(name==='consume_usage'||name==='consume_usage_daily'){
    const daily=name==='consume_usage_daily';const start=daily?new Date().toISOString().slice(0,10):(()=>{const d=new Date();d.setUTCDate(1);return d.toISOString().slice(0,10)})();
    const end=daily?new Date(Date.now()+86400000).toISOString().slice(0,10):(()=>{const d=new Date();return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)).toISOString().slice(0,10)})();
    const amount=Number(p.p_amount),limit=Number(p.p_limit);
    const row=await db.prepare(`INSERT INTO usage_counters(user_id,product,metric,period_start,period_end,used,"limit") SELECT ?,?,?,?,?,?,? WHERE ?<0 OR ?<=? ON CONFLICT(user_id,product,metric,period_start) DO UPDATE SET used=usage_counters.used+excluded.used,"limit"=excluded."limit",period_end=excluded.period_end WHERE excluded."limit"<0 OR usage_counters.used+excluded.used<=excluded."limit" RETURNING used`).bind(p.p_user,p.p_product,p.p_metric,start,end,amount,limit,limit,amount,limit).first<{used:number}>();
    if(row)return json([{is_allowed:true,total_used:Number(row.used)}]);
    const old=await db.prepare('SELECT used FROM usage_counters WHERE user_id=? AND product=? AND metric=? AND period_start=?').bind(p.p_user,p.p_product,p.p_metric,start).first<{used:number}>();
    return json([{is_allowed:false,total_used:Number(old?.used||0)}]);
  }
  if(name==='claim_research_job'){
    const lease=Math.max(60,Math.min(3600,Number(p.p_lease_seconds||900)));
    const row=await db.prepare(`UPDATE research_jobs SET status='running',stage='understanding',progress=5,attempts=attempts+1,lease_owner=?,lease_expires_at=?,heartbeat_at=?,available_at=NULL,updated_at=? WHERE id=(SELECT id FROM research_jobs WHERE status='queued' AND cancel_requested=0 AND (available_at IS NULL OR available_at<=?) ORDER BY created_at LIMIT 1) AND status='queued' RETURNING *`).bind(p.p_worker_id,new Date(Date.now()+lease*1000).toISOString(),now,now,now).first();
    return json(row?[row]:[]);
  }
  if(name==='recover_expired_research_jobs'){
    const results=await db.batch([
      db.prepare(`UPDATE research_jobs SET status=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,stage=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,progress=CASE WHEN attempts>=max_attempts THEN progress ELSE 0 END,error=CASE WHEN attempts>=max_attempts THEN 'The research worker stopped repeatedly. Please retry this project.' ELSE 'Worker lease expired; safely returned to the queue.' END,lease_owner=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=? WHERE status='running' AND (lease_expires_at IS NULL OR lease_expires_at<?)`).bind(now,now),
      db.prepare(`UPDATE research_projects SET status=(SELECT status FROM research_jobs WHERE research_jobs.project_id=research_projects.id ORDER BY created_at DESC LIMIT 1),stage=(SELECT stage FROM research_jobs WHERE research_jobs.project_id=research_projects.id ORDER BY created_at DESC LIMIT 1),progress=(SELECT progress FROM research_jobs WHERE research_jobs.project_id=research_projects.id ORDER BY created_at DESC LIMIT 1),error=(SELECT error FROM research_jobs WHERE research_jobs.project_id=research_projects.id ORDER BY created_at DESC LIMIT 1),updated_at=? WHERE status='running' AND EXISTS(SELECT 1 FROM research_jobs WHERE research_jobs.project_id=research_projects.id AND status IN ('queued','failed') AND error IS NOT NULL)`).bind(now)
    ]);
    return json(results[0].meta.changes||0);
  }
  if(name==='complete_research_job'){
    const completedAt=p.p_completed_at||now;
    const results=await db.batch([
      db.prepare(`UPDATE research_jobs SET status='completed',stage='completed',progress=100,provider=?,model=?,lease_owner=NULL,lease_expires_at=NULL,heartbeat_at=?,updated_at=? WHERE id=? AND project_id=? AND status='running' AND lease_owner=? AND cancel_requested=0`).bind(p.p_provider,p.p_model,completedAt,completedAt,p.p_job_id,p.p_project_id,p.p_worker_id),
      db.prepare(`UPDATE research_projects SET document_id=?,status='completed',stage='completed',progress=100,completed_at=?,updated_at=?,error=NULL WHERE id=? AND EXISTS(SELECT 1 FROM research_jobs WHERE id=? AND project_id=? AND status='completed' AND heartbeat_at=?)`).bind(p.p_document_id,completedAt,completedAt,p.p_project_id,p.p_job_id,p.p_project_id,completedAt)
    ]);
    return json((results[0].meta.changes||0)>0);
  }
  if(name==='reserve_research_provider_budget'){
    if(!['tavily','brave'].includes(String(p.p_provider))||Number(p.p_units)<1)return json(false);
    const row=await db.prepare(`INSERT INTO research_provider_usage(provider,usage_day,units,updated_at) SELECT ?,?,?,? WHERE ?<0 OR ?<=? ON CONFLICT(provider,usage_day) DO UPDATE SET units=research_provider_usage.units+excluded.units,updated_at=excluded.updated_at WHERE ?<0 OR research_provider_usage.units+excluded.units<=? RETURNING units`).bind(p.p_provider,p.p_usage_day,p.p_units,now,p.p_daily_limit,p.p_units,p.p_daily_limit,p.p_daily_limit,p.p_daily_limit).first();
    return json(!!row);
  }
  if(name==='refund_usage'){
    const daily=p.p_daily===true;
    // Refund the period the units were consumed in when the caller supplies it;
    // current period is only a fallback for legacy callers.
    const start=/^\d{4}-\d{2}-\d{2}$/.test(String(p.p_period_start||''))?String(p.p_period_start):(daily?new Date().toISOString().slice(0,10):(()=>{const d=new Date();d.setUTCDate(1);return d.toISOString().slice(0,10)})());
    const amount=Math.max(0,Number(p.p_amount)||0);if(!amount)return json([]);
    const refundKey=String(p.p_refund_key||'').slice(0,200);
    if(!refundKey){
      const row=await db.prepare(`UPDATE usage_counters SET used=MAX(0,used-?) WHERE user_id=? AND product=? AND metric=? AND period_start=? RETURNING used`).bind(amount,p.p_user,p.p_product,p.p_metric,start).first<{used:number}>();
      return json(row?[{total_used:Number(row.used)}]:[]);
    }
    // Idempotent refund: ledger row per refund_key, claimed by a per-call token in
    // one D1 batch (transactional), so replaying a failed refund never double-credits.
    // Provisioning is canonical schema (d1/*-complete.sql) + d1/migrations/0004_usage_refunds.sql
    // applied to SHARED_DB before/with bridge deploy; normal refunds issue no DDL.
    const keyedRefund=async()=>{
      const token=crypto.randomUUID();
      const results=await db.batch([
        db.prepare(`INSERT OR IGNORE INTO usage_refunds(refund_key,user_id,product,metric,amount,period_start,applied,claim_token,created_at) VALUES(?,?,?,?,?,?,0,?,?)`).bind(refundKey,p.p_user,p.p_product,p.p_metric,amount,start,token,now),
        db.prepare(`UPDATE usage_counters SET used=MAX(0,used-?) WHERE user_id=? AND product=? AND metric=? AND period_start=? AND EXISTS(SELECT 1 FROM usage_refunds WHERE refund_key=? AND claim_token=? AND applied=0) RETURNING used`).bind(amount,p.p_user,p.p_product,p.p_metric,start,refundKey,token),
        db.prepare(`UPDATE usage_refunds SET applied=1 WHERE refund_key=? AND claim_token=?`).bind(refundKey,token),
      ]);
      const row=(results[1]?.results||[])[0] as {used:number}|undefined;
      if(row)return json([{total_used:Number(row.used)}]);
      // Already refunded (or no counter row for that period): report current total, no double credit.
      const current=await db.prepare('SELECT used FROM usage_counters WHERE user_id=? AND product=? AND metric=? AND period_start=?').bind(p.p_user,p.p_product,p.p_metric,start).first<{used:number}>();
      return json(current?[{total_used:Number(current.used)}]:[]);
    };
    try{return await keyedRefund();}
    catch(error){
      // Exceptional fallback only: bridge deployed before migration 0004 reached
      // SHARED_DB. Create the ledger once and retry the (transactional) refund once.
      if(!/no such table:?\s*usage_refunds/i.test(String((error as Error)?.message||error)))throw error;
      await db.prepare(`CREATE TABLE IF NOT EXISTS usage_refunds(refund_key TEXT PRIMARY KEY,user_id TEXT,product TEXT,metric TEXT,amount REAL,period_start TEXT,applied INTEGER NOT NULL DEFAULT 0,claim_token TEXT,created_at TEXT)`).run();
      return keyedRefund();
    }
  }
  if(name==='record_learning_day'){
    if(p.p_product!=='earshelf')return json({error:'unsupported_product'},400);
    await db.prepare(`INSERT INTO activity_days(user_id,product,day,seconds,sessions,learning_active) VALUES(?,?,?,0,0,1) ON CONFLICT(user_id,product,day) DO UPDATE SET learning_active=1`).bind(p.p_user,p.p_product,p.p_day).run();return json(null);
  }
  if(name==='record_activity'){
    const statements=[];
    if(Number(p.p_amount)>0)statements.push(db.prepare(`INSERT INTO xp_events(user_id,product,kind,amount,ref,day) SELECT ?,?,?,MIN(?,MAX(0,?-(SELECT COALESCE(SUM(amount),0) FROM xp_events WHERE user_id=? AND product=? AND day=?))),?,? WHERE (SELECT COALESCE(SUM(amount),0) FROM xp_events WHERE user_id=? AND product=? AND day=?)<? ON CONFLICT DO NOTHING`).bind(p.p_user,p.p_product,p.p_kind,Number(p.p_amount),Number(p.p_cap),p.p_user,p.p_product,p.p_day,p.p_ref,p.p_day,p.p_user,p.p_product,p.p_day,Number(p.p_cap)));
    if(Number(p.p_seconds)>0)statements.push(db.prepare(`INSERT INTO activity_days(user_id,product,day,seconds,sessions) VALUES(?,?,?,?,1) ON CONFLICT(user_id,product,day) DO UPDATE SET seconds=activity_days.seconds+excluded.seconds,sessions=activity_days.sessions+1`).bind(p.p_user,p.p_product,p.p_day,p.p_seconds));
    const results=statements.length?await db.batch(statements):[];let awarded=0;if(Number(p.p_amount)>0&&(results[0]?.meta?.changes||0)>0){const earned=await db.prepare('SELECT amount FROM xp_events WHERE user_id=? AND product=? AND kind=? AND ref IS ? AND day=?').bind(p.p_user,p.p_product,p.p_kind,p.p_ref,p.p_day).first<{amount:number}>();awarded=Number(earned?.amount||0);}
    const day=await db.prepare('SELECT seconds FROM activity_days WHERE user_id=? AND product=? AND day=?').bind(p.p_user,p.p_product,p.p_day).first<{seconds:number}>();
    return json([{awarded,day_seconds:Number(day?.seconds||0)}]);
  }
  if(name==='search_verses'){
    const q=String(p.p_query||'').slice(0,200);const rows=await db.prepare(`SELECT book,chapter,verse,text FROM bible_verses WHERE translation_id=? AND text LIKE ? ORDER BY book,chapter,verse LIMIT ?`).bind(p.p_translation,`%${q}%`,Math.max(1,Math.min(100,Number(p.p_limit||20)))).all();return json(rows.results||[]);
  }
  if(name==='hybrid_search'){
    const q=String(p.p_query||'').toLowerCase().slice(0,500);const limit=Math.max(1,Math.min(50,Number(p.p_limit||10)));
    let sql=`SELECT c.id,c.document_id,c.content,c.block_refs,c.section_ref,c.section_title,c.embedding FROM document_chunks c JOIN documents d ON d.id=c.document_id WHERE c.user_id=? AND d.deleted_at IS NULL`;
    const args:any[]=[p.p_user];if(p.p_document){sql+=' AND c.document_id=?';args.push(p.p_document);}sql+=' LIMIT 500';
    const rows=await db.prepare(sql).bind(...args).all<any>();
    const queryVec=Array.isArray(p.p_embedding)?p.p_embedding:(typeof p.p_embedding==='string'?p.p_embedding.replace(/^\[|\]$/g,'').split(',').map(Number):[]);
    const terms=q.split(/\s+/).filter(Boolean);
    const candidates=(rows.results||[]).map((r:any)=>{let semantic=0;try{const v=Array.isArray(r.embedding)?r.embedding:JSON.parse(r.embedding||'[]');if(v.length===queryVec.length&&v.length){let dot=0,a=0,b=0;for(let j=0;j<v.length;j++){dot+=Number(v[j])*Number(queryVec[j]);a+=Number(v[j])**2;b+=Number(queryVec[j])**2;}semantic=a&&b?dot/Math.sqrt(a*b):0;}}catch{}const content=String(r.content||'').toLowerCase();const matched=terms.filter((term:string)=>content.includes(term)).length;const keywordScore=terms.length?(matched/terms.length)+(content.includes(q)?1:0):0;return {...r,keywordScore,semantic};});
    const keywordRank=new Map(candidates.filter((r:any)=>r.keywordScore>0).sort((a:any,b:any)=>b.keywordScore-a.keywordScore).map((r:any,i:number)=>[r.id,i+1]));
    const semanticRank=new Map([...candidates].sort((a:any,b:any)=>b.semantic-a.semantic).map((r:any,i:number)=>[r.id,i+1]));
    const scored=candidates.filter((r:any)=>r.keywordScore>0||r.semantic>0).map((r:any)=>({...r,block_refs:typeof r.block_refs==='string'?JSON.parse(r.block_refs||'[]'):r.block_refs,score:(keywordRank.has(r.id)?1/(60+(keywordRank.get(r.id)||0)):0)+(semanticRank.has(r.id)?1/(60+(semanticRank.get(r.id)||0)):0)})).sort((a:any,b:any)=>b.score-a.score).slice(0,limit);
    return json(scored);
  }
  if(name==='admin_db_size'){
    const row=await db.prepare("SELECT COALESCE(SUM(length(sql)),0) AS bytes FROM sqlite_master WHERE sql IS NOT NULL").first<{bytes:number}>();return json(Number(row?.bytes||0));
  }
  if(name==='admin_storage_bytes'){
    if(!env.MEDIA)return json(0);let total=0,cursor:string|undefined;do{const page=await env.MEDIA.list({cursor,limit:1000});for(const o of page.objects)total+=o.size;cursor=page.truncated?page.cursor:undefined;}while(cursor);return json(total);
  }
  if(name==='start_trial'){const user=String(p.p_user||'');const product=String(p.p_product||'');if(!user||!['earshelf','tapestry'].includes(product))return json({error:'invalid_trial_arguments'},400);const started=new Date();const ends=new Date(started.getTime()+7*86400000);await db.prepare(`INSERT INTO trials(user_id,product,plan,started_at,ends_at) VALUES(?,?,'pro',?,?) ON CONFLICT(user_id,product) DO NOTHING`).bind(user,product,started.toISOString(),ends.toISOString()).run();const row=await db.prepare('SELECT plan,started_at,ends_at FROM trials WHERE user_id=? AND product=?').bind(user,product).first();return json(row?[row]:[]);}
  if(name==='set_updated_at')return json(null);
  return json({error:'rpc_not_implemented',name},501);
}
export async function handleInternalBridge(request: Request, env: BridgeEnv, product: 'earshelf'|'tapestry', url: URL): Promise<Response|null> {
  if(url.pathname.startsWith('/media/')){
    if(!['GET','HEAD'].includes(request.method)||!env.MEDIA||!env.INTERNAL_API_SECRET)return json({error:'not_found'},404);
    const key=url.searchParams.get('key')||'';const exp=Number(url.searchParams.get('exp')||0);const sig=url.searchParams.get('sig')||'';
    if(!key||!Number.isFinite(exp)||exp<Date.now()/1000||exp>Date.now()/1000+86400)return json({error:'expired'},403);
    const expected=await hmac(env.INTERNAL_API_SECRET,`${product}:${key}:${exp}`);if(!secureEqual(sig,expected))return json({error:'forbidden'},403);
    const head=await env.MEDIA.head(key);if(!head)return json({error:'not_found'},404);
    const headers=new Headers({'Content-Type':head.httpMetadata?.contentType||'application/octet-stream','Content-Length':String(head.size),'Cache-Control':'private, no-store','Accept-Ranges':'bytes'});
    if(request.method==='HEAD')return new Response(null,{status:200,headers});
    const range=request.headers.get('Range');
    if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${head.size}`}});let start=m[1]?Number(m[1]):Math.max(0,head.size-Number(m[2]||0));let end=m[2]&&m[1]?Number(m[2]):head.size-1;if(!m[1]&&m[2])end=head.size-1;if(start<0||end<start||start>=head.size)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${head.size}`}});end=Math.min(end,head.size-1);const object=await env.MEDIA.get(key,{range:{offset:start,length:end-start+1}});if(!object)return json({error:'not_found'},404);headers.set('Content-Length',String(end-start+1));headers.set('Content-Range',`bytes ${start}-${end}/${head.size}`);return new Response(object.body,{status:206,headers});}
    const object=await env.MEDIA.get(key);if(!object)return json({error:'not_found'},404);return new Response(object.body,{headers});
  }
  if(!url.pathname.startsWith('/internal/v1/'))return null;
  if(!await authorized(request,env))return json({error:'unauthorized'},401);
  if(url.pathname==='/internal/v1/auth/users'){
    if(!env.AUTH_DB)return json({error:'auth_db_unavailable'},503);
    const page=Math.max(1,Number(url.searchParams.get('page')||1));const limit=Math.min(1000,Number(url.searchParams.get('per_page')||1000));
    const rows=await env.AUTH_DB.prepare('SELECT u.id,u.name,u.email,u.emailVerified,u.createdAt,u.updatedAt,(SELECT providerId FROM account a WHERE a.userId=u.id ORDER BY a.createdAt LIMIT 1) AS provider FROM user u ORDER BY u.createdAt DESC LIMIT ? OFFSET ?').bind(limit,(page-1)*limit).all();
    return json({users:(rows.results||[]).map((u:any)=>({...u,email_confirmed_at:u.emailVerified?'confirmed':null}))});
  }
  if(url.pathname.startsWith('/internal/v1/auth/users/')){
    if(!env.AUTH_DB)return json({error:'auth_db_unavailable'},503);
    const id=decodeURIComponent(url.pathname.slice('/internal/v1/auth/users/'.length));
    const user=await env.AUTH_DB.prepare('SELECT u.id,u.name,u.email,u.emailVerified,u.createdAt,u.updatedAt,(SELECT providerId FROM account a WHERE a.userId=u.id ORDER BY a.createdAt LIMIT 1) AS provider FROM user u WHERE u.id=?').bind(id).first<any>();
    return user?json({...user,email_confirmed_at:user.emailVerified?'confirmed':null,banned_until:null}):json({error:'not_found'},404);
  }
  const productDb=(env as any)[product==='earshelf'?'EARSHELF_DB':'TAPESTRY_DB'] as D1Database|undefined;
  const rpcName=url.pathname.split('/').pop()||'';
  const table=url.pathname.split('/').filter(Boolean)[3]||'';
  const db=(url.pathname.startsWith('/internal/v1/db/')&&SHARED_TABLES.has(table))||(url.pathname.startsWith('/internal/v1/rpc/')&&SHARED_RPCS.has(rpcName))?(env.SHARED_DB||productDb):productDb;
  if(!db||!env.MEDIA)return json({error:'bridge_misconfigured'},503);
  if(url.pathname.startsWith('/internal/v1/db/'))return dbRoute(request,db,url);
  if(url.pathname.startsWith('/internal/v1/rpc/'))return rpcRoute(request,db,rpcName,env);
  if(url.pathname==='/internal/v1/storage/list'){
    const prefix=url.searchParams.get('prefix')||'';const cursor=url.searchParams.get('cursor')||undefined;const result=await env.MEDIA.list({prefix,cursor,limit:Math.min(1000,Number(url.searchParams.get('limit')||1000))});return json({keys:result.objects.map(o=>({key:o.key,size:o.size,uploaded:o.uploaded.toISOString()})),truncated:result.truncated,cursor:result.cursor});
  }
  if(url.pathname==='/internal/v1/storage/signed'){
    const body=await request.json() as {key?:string;expiresIn?:number};const key=String(body.key||'');const expires=Math.max(60,Math.min(86400,Number(body.expiresIn||3600)));const exp=Math.floor(Date.now()/1000)+expires;const sig=await hmac(env.INTERNAL_API_SECRET,`${product}:${key}:${exp}`);const base=(env.INTERNAL_PUBLIC_URL||new URL(request.url).origin).replace(/\/$/,'');return json({url:`${base}/media/${product}?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`});
  }
  if(url.pathname.startsWith('/internal/v1/storage/')){
    const key=url.pathname.slice('/internal/v1/storage/'.length).split('/').map(decodeURIComponent).join('/');
    if(!key||key.includes('..'))return json({error:'invalid_key'},400);
    if(request.method==='PUT'){
      const type=request.headers.get('Content-Type')||'application/octet-stream';await env.MEDIA.put(key,request.body,{httpMetadata:{contentType:type}});return json({ok:true});
    }
    if(request.method==='GET'){
      const obj=await env.MEDIA.get(key);if(!obj)return json({error:'not_found'},404);return new Response(obj.body,{headers:{'Content-Type':obj.httpMetadata?.contentType||'application/octet-stream','Content-Length':String(obj.size)}});
    }
    if(request.method==='DELETE'){await env.MEDIA.delete(key);return json({ok:true});}
  }
  return json({error:'not_found'},404);
}
