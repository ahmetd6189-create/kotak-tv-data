// Kotak TV takım logoları listesi (7.12.2026). Uygulamanın ana ekranındaki "Bugünün Maçları" kartlarında takım logoları görünsün
// diye: yayın akışlarındaki (rehber dalı) spor kanallarında geçen takımlar için logo ADRESİ bulunur, takimlar.json'a yazılır.
//
// LİSANS: Bu depoda RESİM YOKTUR ve resim kopyalanmaz. Yalnız "takım adı → logonun kaynağındaki adresi" listesi tutulur;
// resimleri cihaz doğrudan kaynağından (ESPN / Wikimedia Commons) gösterir. Kulüp logoları kulüplerin tescilli markasıdır.
// Anahtar, şifre, kullanıcı ya da sağlayıcı verisi YOKTUR (yalnız herkese açık ESPN takım listeleri ve Vikipedi araması).
//
// Kurallar cihazla AYNI (lib/team-core.cjs = uygulamanın src/native/team-core.ts'i): anahtar logoKey, Vikipedi kabulü acceptLogo.
// Sıra: ESPN takım listelerinde adı birebir eşleşen takım → yoksa Vikipedi (tr, sonra en). Bulunamayan takım da yazılır
// (logo:null): cihaz o takımı Vikipedi'ye yeniden sormaz; depo 7 gün sonra yeniden dener.
const fs=require('node:fs');const path=require('node:path');const {gunzipSync}=require('node:zlib');
const {logoKey,cleanTeam,sidesOf,SPORT_CHANNEL,fold,pickWikiLogo,wikiLogoUrl}=require('./lib/team-core.cjs');
const FILE=path.join(__dirname,'takimlar.json');
const UA='KotakTV-takimlar/1.0 (+https://github.com/ahmetd6189-create/kotak-tv-data)';
const RAW='https://raw.githubusercontent.com/ahmetd6189-create/kotak-tv-data/rehber/';
const GUIDES=['rehber-tr.xml.gz','spor-dunya.xml.gz'];
// ESPN'in herkese açık takım listeleri (anahtar yok). Bulunmayan lig (404) sessizce atlanır.
const LEAGUES=['tur.1','eng.1','eng.2','esp.1','ita.1','ger.1','fra.1','por.1','ned.1','bel.1','sco.1','gre.1','rus.1','uefa.champions','uefa.europa','uefa.europa.conf','fifa.world'];
const DAY=86400000,MISS_RETRY=7*DAY,HIT_RECHECK=90*DAY,FORGET=180*DAY;
// Kabul kuralı (team-core acceptLogo) değişince artırılır: eski kuralla bulunan Vikipedi kayıtları yeniden sorulur.
// 2 = 7.12.2026 akşamı: tek kelimelik ad ("Boston" → Boston River) ve forma resmi reddedilir.
const RULES=2;
const WIKI_GAP=1500,WIKI_MAX=Number(process.env.WIKI_MAX||250);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function fetchRaw(url,tries=3){
 for(let i=0;i<tries;i++){
  try{const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),60000);
   const r=await fetch(url,{headers:{'User-Agent':UA,'Api-User-Agent':UA},signal:ctl.signal});clearTimeout(t);
   if(r.status===404)return null;if(r.status===429)return {status:429};if(r.ok)return {status:200,buf:Buffer.from(await r.arrayBuffer())};
  }catch{}
  await sleep(1500*(i+1));
 }
 return null;
}
const json=async url=>{const r=await fetchRaw(url);if(r?.status===429)throw new Error('HTTP 429');try{return r?.buf?JSON.parse(r.buf.toString('utf8')):null;}catch{return null;}};
const decode=s=>s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n)).trim();
function xmltvTime(v){const m=/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/.exec(v||'');if(!m)return NaN;const off=m[7]?(m[7][0]==='-'?-1:1)*(+m[7].slice(1,3)*60+ +m[7].slice(3)):0;return Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+(m[6]||0))-off*60000;}
/** Spor kanallarında (dünden 4 gün sonrasına) "Ev - Deplasman" yazılı programların takım adları: anahtar → en sık yazım. */
function teamsIn(xml,now,into){
 const names=new Map();for(const m of xml.matchAll(/<channel\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/g)){const dn=/<display-name[^>]*>([\s\S]*?)<\/display-name>/.exec(m[2]);names.set(m[1],decode(dn?dn[1]:''));}
 const sport=new Set();for(const [id,name] of names)if(SPORT_CHANNEL.test(fold(`${id.replace(/[._]/g,' ')} ${name}`)))sport.add(id);
 let n=0;
 for(const m of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)){
  const ch=/channel="([^"]+)"/.exec(m[1])?.[1];if(!ch||!sport.has(ch))continue;
  const start=xmltvTime(/start="([^"]+)"/.exec(m[1])?.[1]);if(!Number.isFinite(start)||start<now-DAY||start>now+4*DAY)continue;
  const t=/<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2]);if(!t)continue;const sides=sidesOf(decode(t[1]));if(!sides)continue;
  for(const side of [sides.home,sides.away]){const name=cleanTeam(side);const k=logoKey(name);if(k.length<3||name.length>40)continue;
   const e=into.get(k)||{names:new Map()};e.names.set(name,(e.names.get(name)||0)+1);into.set(k,e);n++;}
 }
 return {channels:sport.size,sides:n};
}
const best=names=>[...names].sort((a,b)=>b[1]-a[1]||(/[çğıöşüÇĞİÖŞÜ]/.test(b[0])?1:0)-(/[çğıöşüÇĞİÖŞÜ]/.test(a[0])?1:0))[0][0];
const iso=t=>new Date(t).toISOString().slice(0,10);
(async()=>{
 const now=Date.now();let prev={v:1,teams:{}};try{prev=JSON.parse(fs.readFileSync(FILE,'utf8'));}catch{}
 const old=prev.teams||{};
 // 1) Yayın akışlarındaki takımlar
 const seen=new Map();let guides=0;
 for(const g of GUIDES){const r=await fetchRaw(RAW+g);if(!r?.buf){console.log(g,'okunamadı');continue;}
  const buf=r.buf;const xml=(buf[0]===0x1f&&buf[1]===0x8b?gunzipSync(buf):buf).toString('utf8');const s=teamsIn(xml,now,seen);guides++;
  console.log(g,'spor kanalı',s.channels,'takım yazımı',s.sides);}
 if(!guides){console.log('Hiçbir yayın akışı okunamadı; takimlar.json değiştirilmedi.');return;}
 console.log('akışlardaki takım',seen.size);
 // 2) ESPN takım listeleri: adı (uzun ya da kısa) birebir aynı anahtara düşen takımın logosu
 // Aynı ada iki farklı logo düşerse (ör. iki ligde "Racing") o ad kullanılmaz: yanlış logo göstermektense Vikipedi / baş harf.
 const espn=new Map();const clash=new Set();
 for(const l of LEAGUES){const d=await json(`https://site.api.espn.com/apis/site/v2/sports/soccer/${l}/teams`).catch(()=>null);
  const teams=d?.sports?.[0]?.leagues?.[0]?.teams;if(!Array.isArray(teams))continue;
  for(const x of teams){const t=x?.team;const logo=t?.logos?.[0]?.href;if(typeof logo!=='string'||!/^https:\/\/a\.espncdn\.com\//.test(logo))continue;
   for(const nm of [t.displayName,t.shortDisplayName])if(typeof nm==='string'&&nm){const k=logoKey(nm);if(k.length<3)continue;
    if(espn.has(k)&&espn.get(k)!==logo)clash.add(k);else espn.set(k,logo);}}
  await sleep(300);}
 for(const k of clash)espn.delete(k);
 console.log('ESPN takım adı',espn.size);
 // 3) Birleştir: eski kayıtlar korunur (180 gün görülmeyen silinir), yeni / süresi dolan Vikipedi'ye sorulur
 const out={};const ask=[];
 const sameRules=prev.rules===RULES;
 for(const [k,e] of Object.entries(old)){if(!e||typeof e!=='object'||now-Date.parse(e.seen||e.at||0)>=FORGET)continue;
  if(!sameRules&&e.src!=='espn')continue;// kural değişti: Vikipedi kaydı (bulundu / bulunamadı) yeniden sorulur
  out[k]={...e};}
 for(const [k,e] of seen){const n=best(e.names);const cur=out[k];const logo=espn.get(k);
  if(logo){out[k]={n,logo,src:'espn',at:iso(now),seen:iso(now)};continue;}
  if(cur&&cur.src==='espn'){out[k]={...cur,n,seen:iso(now)};continue;}
  if(cur){cur.n=cur.n||n;cur.seen=iso(now);const age=now-Date.parse(cur.at||0);if(cur.logo?age<HIT_RECHECK:age<MISS_RETRY)continue;}
  ask.push([k,n]);}
 // 4) Vikipedi (tek tek, aralıklı; "çok fazla istek" gelirse durur, kalanlar sonraki çalışmaya)
 let asked=0,found=0,blocked=false;
 for(const [k,n] of ask){if(asked>=WIKI_MAX||blocked)break;asked++;let logo=null,err=false;
  for(const host of ['tr','en']){let d;try{d=await json(wikiLogoUrl(host,n));}catch{blocked=true;err=true;break;}
   if(d==null){err=true;break;}logo=pickWikiLogo(n,d);if(logo)break;await sleep(WIKI_GAP);}
  if(err)continue;// ağ hatası / engel: kayıt değişmez, sonraki çalışmada yeniden
  out[k]={n,logo,src:logo?'wiki':null,at:iso(now),seen:iso(now)};if(logo)found++;
  await sleep(WIKI_GAP);}
 console.log('Vikipedi sorulan',asked,'/',ask.length,'bulunan',found,blocked?'(çok fazla istek: durdu)':'');
 // Henüz sorulamamış yeni takımlar dosyaya YAZILMAZ (cihaz kendisi sorabilsin).
 const sorted=Object.fromEntries(Object.keys(out).sort().map(k=>[k,out[k]]));
 const withLogo=Object.values(sorted).filter(e=>e.logo).length;
 const body={v:1,rules:RULES,note:'Yalnız logo ADRESLERİ (ESPN / Wikimedia). Resimler bu depoda değildir; logolar kulüplerin tescilli markasıdır.',teams:sorted};
 if(JSON.stringify({...prev,updated:undefined})===JSON.stringify({...body,updated:undefined})){console.log('değişiklik yok');return;}
 fs.writeFileSync(FILE,JSON.stringify({...body,updated:new Date(now).toISOString()},null,0)+'\n');
 console.log('takimlar.json yazıldı:',Object.keys(sorted).length,'takım,',withLogo,'logolu');
})().catch(e=>{console.error(e);process.exit(1);});
