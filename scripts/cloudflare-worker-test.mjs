import assert from 'node:assert/strict';
import test from 'node:test';
import {radarFetch} from '../cloudflare/worker.mjs';

const req=(path,init)=>new Request('https://radar-preview.test'+path,init);
test('serves the existing client from the asset binding; does not expose raw API files',async()=>{
 let called=0;
 const env={ASSETS:{fetch:r=>{called++;return new Response(new URL(r.url).pathname);}}};
 assert.equal(await (await radarFetch(req('/'),env)).text(),'/');
 assert.equal(await (await radarFetch(req('/styles/14-research-desk.css'),env)).text(),'/styles/14-research-desk.css');
 const bad=await radarFetch(req('/api/router.js'),env);
 assert.equal(bad.status,404);assert.equal((await bad.json()).error,'NOT_FOUND');assert.equal(called,2);
});
test('health identifies the actual runtime and release, and preserves API method semantics',async()=>{
 const env={RADAR_GIT_SHA:'verified-fixture-sha'};
 const h=await radarFetch(req('/api/health'),env), data=await h.json();
 assert.equal(h.status,200);assert.equal(data.runtime,'cloudflare-workers');assert.equal(data.gitSha,'verified-fixture-sha');
 assert.match(h.headers.get('cache-control'),/no-store/);
 const cors=await radarFetch(req('/api/yahoo',{method:'OPTIONS'}),env);
 assert.equal(cors.status,204);assert.equal(await cors.text(),'');
 assert.equal((await radarFetch(req('/api/yahoo',{method:'PUT'}),env)).status,405);
});
test('the crypto endpoint distinguishes closed source and alternative currency without changing the rows contract',async()=>{
 const get=globalThis.fetch, now=Math.floor(Date.now()/3600e3)*3600;
 globalThis.fetch=async source=>{
  if(String(source).includes('api.binance.com'))return new Response('provider unavailable',{status:403});
  const timestamp=Array.from({length:50},(_,i)=>now-(50-i)*3600);
  const q=Object.fromEntries([['open',100],['high',102],['low',99],['close',101],['volume',250]].map(([k,v])=>[k,timestamp.map(()=>v)]));
  return Response.json({chart:{result:[{timestamp,indicators:{quote:[q]}}]}});
 };
 try{
  const result=await radarFetch(req('/api/binance?symbol=ETHUSDT&interval=1h'),{});
  assert.equal(result.status,200);assert.equal(result.headers.get('x-radar-fallback'),'1');
  assert.equal(result.headers.get('x-radar-source'),'Yahoo Finance Crypto');assert.equal(result.headers.get('x-radar-quote'),'USD');
  assert.match(result.headers.get('cache-control'),/no-store/);
  const rows=await result.json();assert.equal(rows.length,50);assert.equal(Number(rows[0][4]),101);
 }finally{globalThis.fetch=get;}
});
test('sovereign curve outage reports the missing source without fabricating yields',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>new Response('Application not found',{status:404});
 try{
  const response=await radarFetch(req('/api/fixed-income/curve'),{});
  assert.equal(response.status,503);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const body=await response.json();
  assert.equal(body.available,false);assert.equal(body.source,'CompararFondos');assert.deepEqual(body.bonds,[]);
 }finally{globalThis.fetch=original;}
});
