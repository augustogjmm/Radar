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
  if(/data-api\.binance\.vision|api\.kraken\.com/.test(String(source)))return new Response('provider unavailable',{status:403});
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

test('BYMA/IAMC dates the observed EOD curve and discards mixed-currency, illiquid and malformed observations',async()=>{
 const {parseSovereignReference}=await import('../cloudflare/sovereign-reference.mjs');
 const row={seg:'sob',me:'USD',mp:'USD',fxr:'MEP',ytm:12,dm:3,vol:12,par:70,px:95,fv:'2030-01-01'};
 const html='<script id="payload" type="application/json">'+JSON.stringify({tp:{fecha:'2026-12-07',rows:[
  {...row,tk:'AL30',ley:'ARG'},{...row,tk:'GD30',ley:'NY',ytm:11},
  {...row,tk:'GD35',ley:'NY',vol:0},{...row,tk:'AE38',ley:'ARG',fxr:'CCL'},{...row,tk:'AL41',ley:'ARG',ytm:null}
 ]}})+'</script>';
 const read=parseSovereignReference(html,'2026-12-09');
 assert.equal(read.reference,true);assert.equal(read.asOf,'2026-12-07');assert.equal(read.source,'BYMA / IAMC');
 assert.deepEqual(read.bonds.map(b=>[b.ticker,b.tir,b.precio]),[['AL30',12,null],['GD30',11,null]]);
 assert.throws(()=>parseSovereignReference(html,'2026-12-19'),/fecha/);
 assert.throws(()=>parseSovereignReference(html,'2026-12-05'),/fecha/);
});

test('Kraken exchange candles keep the requested USDT pair and verified source',async()=>{
 const original=globalThis.fetch;
 const now=Math.floor(Date.now()/3600e3)*3600;
 globalThis.fetch=async source=>{
  assert.match(String(source),/api.kraken.com\/0\/public\/OHLC\?pair=XBTUSDT&interval=60/);
  const values=Array.from({length:40},(_,i)=>[now-(39-i)*3600,'100','102','99','101','100','250',11]);
  return Response.json({error:[],result:{XBTUSDT:values,last:now}});
 };
 try{
  const r=await radarFetch(req('/api/binance?symbol=BTCUSDT&interval=1h'),{});
  assert.equal(r.status,200); assert.equal(r.headers.get('x-radar-source'),'Kraken Spot');
  assert.equal(r.headers.get('x-radar-fallback'),'0');assert.equal(r.headers.get('x-radar-quote'),'PAIR');
  assert.equal((await r.json())[0][5],'250');
  const {krakenBars}=await import('../cloudflare/kraken-market.mjs');
  assert.throws(()=>krakenBars({error:[],result:{XBTUSD:[]}},'XBTUSDT'),/par solicitado/);
 }finally{globalThis.fetch=original;}
});

test('Merval closes are dated and MEP never carries forward a missing exchange rate',async()=>{
 const {parseMervalCloses,mervalMepReference}=await import('../cloudflare/sovereign-reference.mjs');
 const dates=Array.from({length:22},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0'));
 const values=dates.map((_,i)=>10000+i*10),asOf=dates.at(-1),latest=values.at(-1);
 const mer={f:dates,ars:values,st:{ars:{fecha:asOf,ult:latest}},fecha:asOf,ult:latest};
 const wrap=m=>'<script id="payload" type="application/json">'+JSON.stringify({mer:m})+'</script>';
 const index=parseMervalCloses(wrap(mer),'2026-11-23');
 assert.equal(index.asOf,asOf);assert.equal(index.endOfDay,true);assert.equal(index.bars.length,22);
 assert.deepEqual(Object.keys(index.bars.at(-1)),['date','time','close']);
 assert.throws(()=>parseMervalCloses(wrap(mer),'2026-11-30'),/fecha/);
 assert.throws(()=>parseMervalCloses(wrap({...mer,ult:500}),'2026-11-23'),/insuficientes/);
 assert.throws(()=>parseMervalCloses(wrap(mer),'2026-11-21'),/fecha/);
 const first=mervalMepReference(index,[{date:'2026-11-19',value:100},{date:'2026-11-21',value:125},{date:'2026-11-23',value:10}],'2026-11-23');
 assert.equal(first.date,'2026-11-21');assert.equal(first.value,10200/125);assert.equal(first.official,false);
 assert.equal(first.changePct,null);assert.equal(first.bars.length,2);
 const second=mervalMepReference(index,[{date:'2026-11-21',value:125},{date:'2026-11-22',value:125}],'2026-11-23');
 assert.ok(Math.abs(second.changePct-(10210/10200-1)*100)<1e-10);
});
