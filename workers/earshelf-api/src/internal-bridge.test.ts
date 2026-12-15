import test from 'node:test';
import assert from 'node:assert/strict';
import { handleInternalBridge } from './internal-bridge.ts';

const secret='bridge-test-secret';
const media:any={
  async head(_key:string){return {size:10,httpMetadata:{contentType:'audio/mpeg'}};},
  async get(_key:string,options?:any){
    const start=options?.range?.offset??0;const length=options?.range?.length??10;
    return {size:length,httpMetadata:{contentType:'audio/mpeg'},body:new Blob([new Uint8Array(length).fill(7)]).stream()};
  },
  async list(){return {objects:[],truncated:false};},
  async put(){},async delete(){},
};
const env:any={INTERNAL_API_SECRET:secret,INTERNAL_PUBLIC_URL:'https://earshelf.example.workers.dev',EARSHELF_DB:{},SHARED_DB:{},MEDIA:media};

test('private D1/R2 bridge rejects requests without the service token',async()=>{
  const response=await handleInternalBridge(new Request('https://worker.example/internal/v1/db/profiles'),{...env,INTERNAL_API_SECRET:secret},'earshelf',new URL('https://worker.example/internal/v1/db/profiles'));
  assert.equal(response?.status,401);
});

test('R2 signed delivery is HMAC-protected and supports byte ranges',async()=>{
  const signedResponse=await handleInternalBridge(new Request('https://worker.example/internal/v1/storage/signed',{method:'POST',headers:{'X-Internal-Token':secret,'Content-Type':'application/json'},body:JSON.stringify({key:'audio/user/doc.mp3',expiresIn:3600})}),env,'earshelf',new URL('https://worker.example/internal/v1/storage/signed'));
  assert.equal(signedResponse?.status,200);
  const payload=await signedResponse!.json() as {url:string};
  const signed=new URL(payload.url);
  const mediaResponse=await handleInternalBridge(new Request(signed,{headers:{Range:'bytes=2-5'}}),env,'earshelf',signed);
  assert.equal(mediaResponse?.status,206);
  assert.equal(mediaResponse?.headers.get('Content-Range'),'bytes 2-5/10');
  assert.equal(mediaResponse?.headers.get('Content-Type'),'audio/mpeg');
  const tampered=new URL(signed);tampered.searchParams.set('key','audio/other.mp3');
  const denied=await handleInternalBridge(new Request(tampered),env,'earshelf',tampered);
  assert.equal(denied?.status,403);
});
