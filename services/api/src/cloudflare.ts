import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.ts';
export type Product = 'earshelf' | 'tapestry';
const currentProduct = new AsyncLocalStorage<Product>();
export const runWithProduct = <T>(product: Product, fn: () => T): T => currentProduct.run(product, fn);
const product = () => currentProduct.getStore() ?? 'earshelf';
const worker = () => config.cloudflare.workers[product()];
const dbProductForTable = (table:string):Product => /^(admin_|admins$)/.test(table) ? 'earshelf' : product();
function requireBridge() {
  if (!config.cloudflare.internalToken) throw new Error('CLOUDFLARE_INTERNAL_TOKEN is not configured on the Oracle service.');
  const base=worker(); if(!base) throw new Error(`Cloudflare ${product()} Worker URL is not configured.`);
  return {base:base.replace(/\/$/,''),token:config.cloudflare.internalToken};
}
async function call(path:string, init:RequestInit={}) {
  const {base,token}=requireBridge();
  const headers=new Headers(init.headers);
  headers.set('X-Internal-Token',token);headers.set('Accept','application/json');
  if(init.body!==undefined&&!headers.has('Content-Type'))headers.set('Content-Type','application/json');
  const response=await fetch(`${base}${path}`,{...init,headers,signal:init.signal||AbortSignal.timeout(30_000)});
  if(!response.ok) throw new Error(`Cloudflare bridge ${path}: HTTP ${response.status} ${await response.text()}`);
  if(response.status===204)return null;
  const text=await response.text();return text?JSON.parse(text):null;
}
export async function cfRest<T=unknown>(path:string,init:{method?:string;body?:unknown;prefer?:string}={}):Promise<T>{
  const [table,query='']=path.split('?');
  const target=dbProductForTable(path.startsWith('rpc/')?'':table);
  return await currentProduct.run(target, async()=>{
    if(path.startsWith('rpc/')) return await call(`/internal/v1/${path}`,{method:'POST',headers:{Prefer:init.prefer||'return=representation'},body:JSON.stringify(init.body??{})}) as T;
    const endpoint=`/internal/v1/db/${table}${query?`?${query}`:''}`;
    if(Array.isArray(init.body)&&init.body.length>500){
      const collected:unknown[]=[];for(let i=0;i<init.body.length;i+=500){const part=init.body.slice(i,i+500);const result=await call(endpoint,{method:init.method||'POST',headers:{Prefer:init.prefer||'return=representation'},body:JSON.stringify(part)});if(Array.isArray(result))collected.push(...result);else if(result!==null)collected.push(result);}
      return (/return=minimal/.test(init.prefer||'' )?null:collected) as T;
    }
    return await call(endpoint,{method:init.method||'GET',headers:{Prefer:init.prefer||'return=representation'},body:init.body===undefined?undefined:JSON.stringify(init.body)}) as T;
  });
}
const bucketKey=(bucket:string,path:string)=>`${bucket}/${path.replace(/^\/+/, '')}`;
export async function cfStorageDownload(bucket:string,path:string):Promise<Buffer|null>{
  const {base,token}=requireBridge();const response=await fetch(`${base}/internal/v1/storage/${bucketKey(bucket,path).split('/').map(encodeURIComponent).join('/')}`,{headers:{'X-Internal-Token':token},signal:AbortSignal.timeout(60_000)});
  if(response.status===404)return null;if(!response.ok)throw new Error(`Cloudflare R2 download failed: HTTP ${response.status}`);return Buffer.from(await response.arrayBuffer());
}
export async function cfStorageUpload(bucket:string,path:string,body:Buffer|string,contentType:string):Promise<void>{
  const {base,token}=requireBridge();const response=await fetch(`${base}/internal/v1/storage/${bucketKey(bucket,path).split('/').map(encodeURIComponent).join('/')}`,{method:'PUT',headers:{'X-Internal-Token':token,'Content-Type':contentType},body:typeof body==='string'?body:new Uint8Array(body),signal:AbortSignal.timeout(120_000)});
  if(!response.ok)throw new Error(`Cloudflare R2 upload failed: HTTP ${response.status} ${await response.text()}`);
}
export async function cfSignedUrl(bucket:string,path:string,expiresIn=86400):Promise<string>{
  const result=await call('/internal/v1/storage/signed',{method:'POST',body:JSON.stringify({key:bucketKey(bucket,path),expiresIn})}) as {url:string};return result.url;
}
export async function cfStorageRemove(bucket:string,paths:string[]):Promise<void>{
  for(const path of paths){const {base,token}=requireBridge();const response=await fetch(`${base}/internal/v1/storage/${bucketKey(bucket,path).split('/').map(encodeURIComponent).join('/')}`,{method:'DELETE',headers:{'X-Internal-Token':token},signal:AbortSignal.timeout(30_000)});if(!response.ok)throw new Error(`Cloudflare R2 delete failed: HTTP ${response.status}`);}
}
export async function cfListPrefix(bucket:string,prefix:string,skip:string[]=[]):Promise<string[]>{
  const {base,token}=requireBridge();const out:string[]=[];let cursor:string|undefined;
  do{const qs=new URLSearchParams({prefix:bucketKey(bucket,prefix)});if(cursor)qs.set('cursor',cursor);const r=await fetch(`${base}/internal/v1/storage/list?${qs}`,{headers:{'X-Internal-Token':token},signal:AbortSignal.timeout(30_000)});if(!r.ok)throw new Error(`Cloudflare R2 list failed: HTTP ${r.status}`);const data=await r.json() as {keys:Array<{key:string}>;truncated:boolean;cursor?:string};for(const x of data.keys){const rel=x.key.slice(`${bucket}/`.length);const tail=rel.slice(prefix.length).replace(/^\//,'');if(!skip.includes(tail.split('/')[0]))out.push(rel);}cursor=data.truncated?data.cursor:undefined;}while(cursor);
  return out;
}
export async function cfDeleteUserContent(userId:string,app:Product){
  const skip=app==='earshelf'?['tapestry']:[];
  for(const bucket of ['originals','audio']){const files=await cfListPrefix(bucket,userId,skip);for(let i=0;i<files.length;i+=100)await cfStorageRemove(bucket,files.slice(i,i+100));}
  for(const path of deletionPlan(userId,app))await cfRest(path,{method:'DELETE',prefer:'return=minimal'});
}
const PRODUCT_TABLES=['wells','playlists','audio_assets','playback_progress','bookmarks','highlights','notes','downloads','search_queries','recommendations','notifications','processing_jobs','ai_generations','user_preferences','usage_events','review_cards','xp_events','activity_days','listening_sessions','weekly_targets','badge_awards','weekly_insights','vault_comments','vault_items','vault_members','vaults','push_subscriptions','admin_user_seen','research_projects','research_jobs','research_revisions','research_sources','research_claims'];
const APP_ONLY_TABLES:Record<Product,string[]>={earshelf:['documents','document_blocks','document_chunks','document_figures','document_files','document_metadata','document_pronunciations','document_sections','document_tables','audio_segments','playlist_items','podcast_episodes','podcast_feeds'],tapestry:['well_items']};
export function deletionPlan(userId:string,app:Product):string[]{return [...APP_ONLY_TABLES[app].map(t=>`${t}?user_id=eq.${encodeURIComponent(userId)}`),...PRODUCT_TABLES.map(t=>`${t}?user_id=eq.${encodeURIComponent(userId)}&product=eq.${app}`)];}

export async function cfListAuthUsers(): Promise<any[]> {
  const out:any[]=[];for(let page=1;page<=200;page++){const rows=await call(`/internal/v1/auth/users?page=${page}&per_page=1000`) as {users:any[]};out.push(...(rows.users||[]).map((u:any)=>({id:u.id,email:u.email,created_at:u.createdAt,last_sign_in_at:null,user_metadata:{full_name:u.name},app_metadata:{provider:u.provider||'email'}})));if((rows.users||[]).length<1000)break;}return out;
}
export async function cfAuthUser(id:string):Promise<{email?:string;confirmed:boolean;banned:boolean}|null>{
  try{const u=await call(`/internal/v1/auth/users/${encodeURIComponent(id)}`) as any;return {email:u.email,confirmed:!!u.emailVerified,banned:false};}catch{return null;}
}
