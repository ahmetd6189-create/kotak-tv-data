// SAAT SAĞLAMASI (16.12.2026): aynı kanalın iki bağımsız kaynaktaki saatleri karşılaştırılır; hatalı saat dilimi bulunur ve düzeltilir.
// Neden: epgshare01 Sırbistan dosyasında "+0100" yazılan 130 kanalın 130'u 1 saat geçti ("+0000" yazılanlar doğruydu): Arena Sport'ta
// 19:30'da başlayan Euroleague maçı 20:30 görünüyordu. Fransa dosyasında France 2'nin iki kopyasından biri 1 saat erkendi.
const H=3600000,MIN=60000;
const KEY=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'').slice(0,24);
/**
 * Aynı adlı programların başlangıçları örtüşüyor mu? shift ≠ 0: a'nın saatlerine EKLENİRSE b ile örtüşen saat farkı; yalnız kaymalı
 * eşleşme açıkça daha iyiyse (en az 4 program ve kaymasızın 2 katı) verilir. best < 4: karşılaştırma için veri yetersiz.
 */
function crossCheck(a,b){
 const idx=new Map();for(const p of b){const k=KEY(p.title);if(k.length<4)continue;if(!idx.has(k))idx.set(k,[]);idx.get(k).push(p.start);}
 const score=off=>{let n=0;for(const p of a){const k=KEY(p.title);const l=k.length>=4&&idx.get(k);if(l&&l.some(s=>Math.abs(s-(p.start+off))<=5*MIN))n++;}return n;};
 const same=score(0);let shift=0,best=same;for(const h of [-3,-2,-1,1,2,3]){const s=score(h*H);if(s>best){best=s;shift=h;}}
 return best>=4&&best>=2*Math.max(1,same)?{same,best,shift}:{same,best:same,shift:0};
}
/**
 * Kaynağın içindeki hatalı saat dilimi öbeğini düzeltir. channels: {tz, programmes}; refOf(channel) → başka kaynaktaki aynı kanal.
 * Bir öbek (aynı tz yazımı) yalnız şu koşulların HEPSİNDE kaydırılır: en az 5 kanalı ölçülebildi, %80'i aynı kaymayı gösteriyor ve
 * aynı kaynağın BAŞKA bir öbeği başvuruyla uyumlu (en az 5 kanal, %80). Son koşul hangi tarafın yanlış olduğunu söyler: kaynağın
 * kendi içinde de tutarsızlık var. Bütün kaynak kaymışsa hakem gerekir: BAŞVURU kaynağı üçüncü, bağımsız bir kaynakla (komşu ülkenin
 * dosyası) uyumluysa hata bu kaynaktadır (baglam.hakemli = true). 16.12.2026: Lüksemburg dosyası 1 saat, Litvanya 2 saat toptan kaymıştı.
 * Hakem de yoksa dokunulmaz (kanal kanal kuşkulu sayılır).
 * Döner: [{tz, shift, olculen, kanal}].
 */
function fixZones(channels,refOf,baglam={}){
 const groups=new Map();for(const c of channels){const g=groups.get(c.tz)||{list:[],votes:new Map(),n:0};groups.set(c.tz,g);g.list.push(c);
  const ref=refOf(c);if(!ref)continue;const r=crossCheck(c.programmes,ref.programmes);if(r.best<4)continue;g.n++;g.votes.set(r.shift,(g.votes.get(r.shift)||0)+1);}
 const verdict=g=>{if(g.n<5)return null;const [shift,n]=[...g.votes].sort((a,b)=>b[1]-a[1])[0];return n>=0.8*g.n?shift:null;};
 const anchored=baglam.hakemli||[...groups.values()].some(g=>verdict(g)===0);const out=[];if(!anchored)return out;
 for(const [tz,g] of groups){const shift=verdict(g);if(!shift)continue;for(const c of g.list)c.programmes=c.programmes.map(p=>({...p,start:p.start+shift*H,end:p.end+shift*H}));
  out.push({tz,shift,olculen:g.n,kanal:g.list.length});}
 return out;
}
/** Kaynağın ölçülebilen kanallarının kaçı başvuruyla uyumlu: {n, uyan, baskin} (baskin: en çok görülen kayma). */
function agreement(channels,refOf){
 let n=0,uyan=0;const v=new Map();for(const c of channels){const ref=refOf(c);if(!ref)continue;const r=crossCheck(c.programmes,ref.programmes);if(r.best<4)continue;n++;if(!r.shift)uyan++;v.set(r.shift,(v.get(r.shift)||0)+1);}
 return {n,uyan,baskin:[...v].sort((a,b)=>b[1]-a[1])[0]?.[0]??0};
}
/** Başlangıç damgasının saat dilimi yazımı ("20261216193000 +0100" → "+0100"). */
const zoneOf=v=>(/([+-]\d{4})\s*$/.exec(String(v||'').trim())||[,'yok'])[1];
module.exports={crossCheck,fixZones,agreement,zoneOf};
