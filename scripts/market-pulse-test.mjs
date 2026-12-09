import test from 'node:test';
import assert from 'node:assert/strict';
import '../runtime/20-market-pulse.js';
const {evidence}=globalThis.RadarPulseModel;
const now=Date.parse('2026-12-09T15:50:00Z');
const ts=d=>Date.parse(d+'T14:30:00Z')/1000;
const bars=(a,b,from='2026-12-07',to='2026-12-09',state='verified',when=now-1000)=>({ok:true,source:'Yahoo QA',dataQuality:{state,observedAt:when,ttl:300000},bars:[{time:ts(from),close:a},{time:ts(to),close:b}]});
test('same sessions confirm observed equity direction, yields use bp and VIX uses points',()=>{
 const market={sp500:bars(100,101),nasdaq:bars(200,204),vix:bars(14,13),tnx:bars(4.20,4.25),dxy:bars(100,101)};
 const x=evidence(k=>market[k],{},null,'day',now);
 assert.equal(x.mode,'constructive');assert.equal(x.aligned,5);assert.equal(x.asOf,'2026-12-09');
 assert.ok(Math.abs(x.indicators.tnx.q.delta-5)<1e-9);assert.equal(x.indicators.vix.q.delta,-1);
 assert.match(x.next,/Si/);
});
test('mixed and defensive regimes do not hallucinate risk confirmation',()=>{
 const market={sp500:bars(100,99),nasdaq:bars(100,98),vix:bars(15,16.2)};
 let x=evidence(k=>market[k],{},null,'day',now);assert.equal(x.mode,'cautious');assert.match(x.note,/sube el VIX/);
 market.vix=bars(10,15,'2026-12-05','2026-12-08');x=evidence(k=>market[k],{},null,'day',now);
 assert.equal(x.aligned,2);assert.doesNotMatch(x.note,/sube el VIX/);
 market.nasdaq=bars(100,102);assert.equal(evidence(k=>market[k],{},null,'day',now).mode,'mixed');
});
test('missing, unverified, stale, or differently dated closes do not produce a direction',()=>{
 const s=bars(100,102), variants=[undefined,bars(100,102,'2026-12-07','2026-12-08'),bars(100,102,'2026-12-07','2026-12-09','reference'),bars(100,102,'2026-12-07','2026-12-09','verified',now-400000),bars(100,102,'2026-12-01','2026-12-02')];
 for(const n of variants){const x=evidence(k=>({sp500:s,nasdaq:n})[k],{},null,'day',now);assert.equal(x.mode,'incomplete');assert.equal(x.asOf,null);}
});
test('Merval USD uses the exact matched MEP dates and does not fill a gap with current FX',()=>{
 const m=bars(100,110),risk={value:906,source:'QA P',date:'2026-12-09'};
 let x=evidence(k=>k==='merval'?m:null,{history:[{date:'2026-12-07',value:1000},{date:'2026-12-09',value:1100}]},risk,'day',now);
 assert.ok(Math.abs(x.local.realLocal)<1e-9);assert.equal(x.local.riskPoint.value,906);
 x=evidence(k=>k==='merval'?m:null,{history:[{date:'2026-12-07',value:1000}],venta:1100},{...risk,date:'2026-12-01'},'day',now);
 assert.equal(x.local.realLocal,null);assert.equal(x.local.riskPoint,null);
});
test('five and twenty-one sessions require actual prior observations',()=>{
 const m=bars(100,105);
 assert.equal(evidence(()=>m,{},null,'week',now).mode,'incomplete');
 assert.equal(evidence(()=>m,{},null,'month',now).mode,'incomplete');
});
