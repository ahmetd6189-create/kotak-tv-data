// Kotak TV RESMÎ yayın akışı. Yayıncıların kendi yayınladığı akışları (Digiturk: beIN kanalları ve ulusal kanallar;
// D-Smart: Spor Smart, Sinema TV ve diğerleri; TV+: S Sport, S Sport 2, tabii spor; Tivibu: Tivibu Spor kanalları) okur,
// tek bir XMLTV dosyasına (rehber-tr.xml.gz) çevirir.
// Neden: ücretsiz hazır rehberlerde gece saatleri eksik, aynı kanalın boş kopyaları ve "No Data" dolguları var; sağlayıcıların
// kendi rehberi de çoğu zaman yanlış kanala bağlı. Yayıncının kendi akışı, ekranda oynayanın birebir kendisidir (CANLI / BANT dahil).
// Anahtar, şifre, kullanıcı ya da IPTV sağlayıcı verisi YOKTUR. Yalnız program adı, saati ve canlı/bant bilgisi alınır.
const {gzipSync,gunzipSync}=require('node:zlib');const fs=require('node:fs');const path=require('node:path');const https=require('node:https');
const OUT=path.join(__dirname,'cikti');
const TR=3*3600000,DAY=86400000,MIN=60000;
const DAYS_AHEAD=3;      // bugün + 2 gün
const KEEP_BACK=2*DAY;   // önceki derlemeden korunan geçmiş (geçmiş yayın / "geri izle" için)
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

// ---------------------------------------------------------------- saf yardımcılar (testte denenir)
const fold=s=>String(s||'').toLocaleLowerCase('tr-TR').replace(/ı/g,'i').replace(/ğ/g,'g').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ö/g,'o').replace(/ç/g,'c').replace(/â/g,'a').replace(/î/g,'i').replace(/û/g,'u').normalize('NFD').replace(/[̀-ͯ]/g,'');
/** Uygulamadaki guideAlias ile aynı kural: harf/rakam dışı atılır, HD/FHD/UHD/4K sözcükleri düşer. */
const aliasKey=s=>fold(s).replace(/[^a-z0-9]+/g,' ').trim().replace(/\b(?:hd|fhd|uhd|4k)\b/g,'').replace(/\s+/g,'');
const decode=s=>String(s||'').replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const xml=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/** Türkiye saatiyle (sabit UTC+3) günün başlangıcı, UTC ms. */
const trDayStart=(now,offset=0)=>Math.floor((now+TR)/DAY)*DAY-TR+offset*DAY;
const xmltvTime=ms=>{const d=new Date(ms);const p=n=>String(n).padStart(2,'0');return `${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`;};
const LEAGUES=[[/^super lig\b/,'Süper Lig'],[/^tff 1\.? ?lig\b/,'TFF 1. Lig'],[/^tff 2\.? ?lig\b/,'TFF 2. Lig'],[/^turkiye kupasi\b/,'Türkiye Kupası'],[/^ligue 1\b/,'Ligue 1'],[/^serie a\b/,'Serie A'],[/^bundesliga\b/,'Bundesliga'],[/^la ?liga\b/,'LaLiga'],[/^premier lig\b/,'Premier Lig']];
/**
 * Digiturk satırı → program. Yayıncı iki alan verir: teknik ad ("SUPER LIG (26-27) 13. HAFTA SAMSUNSPOR - GENCLERBIRLIGI - BANT -")
 * ve okunur ad ("Samsunspor - Gençlerbirliği"). Okunur ad başlık olur; teknik addan lig/hafta ve CANLI/BANT bilgisi çıkarılır.
 */
function digiturkProgramme(rawTitle,rawDesc){
 const T=decode(rawTitle),D=decode(rawDesc);const f=fold(T);
 const live=/(^|[^a-z])canli([^a-z]|$)/.test(f),replay=/(^|[^a-z])bant([^a-z]|$)/.test(f);
 const title=D||T;let info='';
 const m=/^(.+?)\s*\((\d{2}-\d{2})\)\s*(\d+)\.\s*hafta\b/i.exec(T);
 if(m){const lf=fold(m[1]).trim();const raw=m[1].trim();
  // Bilinmeyen lig adı büyük harfle geldiyse okunur hale getirilir ("PREMIER LEAGUE" → "Premier League"; "BSL" kısaltması kalır).
  const pretty=raw===raw.toUpperCase()?raw.split(/\s+/).map(w=>w.length<=3?w:w[0]+w.slice(1).toLowerCase()).join(' '):raw;
  const league=(LEAGUES.find(([re])=>re.test(lf))||[])[1]||pretty;info=`${league} ${m[2]} · ${Number(m[3])}. Hafta`;}
 else if(D&&fold(T)!==fold(D)){info=T.replace(/\s*[-/]\s*(?:bant|canl[ıi])\s*-?\s*$/i,'').replace(/\s+/g,' ').trim();if(fold(info)===fold(D))info='';}
 return {title,info,airing:live?'live':replay?'replay':null};
}
/** Digiturk günlük sayfası → [{name, programmes:[{start,end,title,info,airing}]}]. dayStart: o günün TR 00:00'ı (UTC ms). */
function parseDigiturk(html,dayStart){
 const out=[];
 for(const block of String(html).split('channelContent').slice(1)){
  const name=decode((/id="channelID"[^>]*value="([^"]*)"/.exec(block)||[])[1]);if(!name)continue;
  const rows=[];let prev=-1,shift=0;
  for(const m of block.matchAll(/time-hour">\s*(\d{1,2})[:.](\d{2})\s*<[\s\S]*?time-totalMinute">\s*-?\s*(\d+)\s*dk[\s\S]*?wholeDates-title"[^>]*?\stitle="([^"]*)"[\s\S]*?wholeDates-description"[^>]*?\stitle="([^"]*)"/g)){
   let at=(+m[1])*60+(+m[2]);if(at<prev)shift+=1440; // gece yarısını aşan liste
   prev=at;at+=shift;const dur=Math.max(1,+m[3]);
   const p=digiturkProgramme(m[4],m[5]);if(!p.title)continue;
   rows.push({start:dayStart+at*MIN,end:dayStart+(at+dur)*MIN,...p});
  }
  if(rows.length)out.push({name,programmes:rows});
 }
 return out;
}
/**
 * D-Smart JSON → aynı biçim. start_date'in TARİH kısmı güvenilmez (şablondan kalma eski gün); SAAT kısmı ve "day" alanı doğrudur.
 * Program saati = günün TR 00:00'ı + (start_date saati − 21:00 UTC), süre "duration" alanından.
 */
function parseDsmart(json,dayStart){
 const list=json&&json.data&&(json.data.channels||json.data);if(!Array.isArray(list))return [];const out=[];
 for(const c of list){
  const name=decode(c.channel_name);if(!name||/^(test|epg test)$/i.test(name))continue;
  const rows=[];let prev=-1,shift=0;
  for(const s of c.schedule||[]){
   // Gece yarısını aşan programın süresi "-1 day, 4:15:00" gibi gelir (4.12.2026: Show TV 20:00 Kızılcık Şerbeti; Star, Kanal 7
   // akşam kuşağı). Gün kısmı şablon hatasıdır, saat kısmı doğru süredir (20:00 + 4:15 = 00:15, ertesi günün ilk programı).
   // Bu biçim okunmadığı için akşam dizileri hiç alınmıyordu.
   const t=/T(\d\d):(\d\d)/.exec(String(s.start_date||''));const d=/^(?:-?\d+ days?, )?(\d+):(\d\d)/.exec(String(s.duration||''));if(!t||!d)continue;
   let at=((+t[1])*60+(+t[2])-21*60+1440)%1440;if(at<prev)shift+=1440;prev=at;at+=shift;
   const dur=(+d[1])*60+(+d[2]);if(dur<=0)continue;
   let title=decode(s.program_name).replace(/''/g,'"');if(!title)continue;
   // D-Smart tekrarı adın sonuna yazar: "Real Madrid - Joventut "Tekrar"", "… "Tkr"", konu alanında "… /Tekrar".
   let subject=decode(s.subject);const f=fold(title+' '+subject);
   const replay=/(^|[^a-z])(tekrar|tkr|bant)([^a-z]|$)/.test(f),live=/(^|[^a-z])canli([^a-z]|$)/.test(f);
   const strip=v=>v.replace(/\s*[/-]?\s*["(]?\s*(?:tekrar|tkr|canl[ıi]|bant)\s*[")]?\s*$/i,'').trim();
   title=strip(title)||title;subject=strip(subject);
   const info=subject&&!/^\d{4}$/.test(subject)&&fold(subject)!==fold(title)?subject.slice(0,200):'';
   rows.push({start:dayStart+at*MIN,end:dayStart+(at+dur)*MIN,title,info,airing:live?'live':replay?'replay':null});
  }
  if(rows.length)out.push({name,programmes:rows});
 }
 return out;
}
/**
 * TV+ (Turkcell) kanal sayfası → program listesi. Sayfa, programları "playbills" dizisinde verir (saatler epoch ms, UTC):
 * {name, starttime, endtime, genres, broadcastType: "Canlı" | "Banttan" …}. S Sport, S Sport 2 ve tabii spor buradan alınır.
 */
function parseTvplus(html){
 // Veri, sayfada JS metni içinde kaçışlı JSON olarak durur (\"name\":\"…\"). Tek geçişte çözülür: \\ → \, \" → " (adında tırnak
 // olan program \\\" olarak gelir ve doğru biçimde \" kalır; iki geçişli çözüm bu satırda listeyi bozuyordu).
 const text=String(html).replace(/\\(["\\/])/g,'$1');
 const at=text.indexOf('"playbills":[');if(at<0)return {name:'',programmes:[]};
 let i=at+12,depth=0,inStr=false,end=-1;
 for(;i<text.length;i++){const ch=text[i];if(inStr){if(ch==='\\')i++;else if(ch==='"')inStr=false;continue;}if(ch==='"')inStr=true;else if(ch==='[')depth++;else if(ch===']'){depth--;if(depth===0){end=i;break;}}}
 if(end<0)return {name:'',programmes:[]};
 let list;try{list=JSON.parse(text.slice(at+12,end+1));}catch{return {name:'',programmes:[]};}
 const name=decode((/"name":"([^"]{2,60}) Yayın Akışı"/.exec(text)||[])[1]||'');
 const programmes=[];
 for(const p of list){const start=Number(p.starttime),stop=Number(p.endtime);const title=decode(p.name);if(!title||!(stop>start))continue;
  const b=fold(p.broadcastType||'');const airing=/canli/.test(b)?'live':/bant|tekrar/.test(b)?'replay':null;
  const genre=decode(p.genres||'');programmes.push({start,end:stop,title,info:genre&&fold(genre)!=='spor'?genre.slice(0,60):'',airing});}
 return {name,programmes};
}
/**
 * TV+ liste sayfasındaki BÜTÜN kanallar (kimlik numaraları değişebildiği için sayfadan okunur; 4.12.2026'da 152 kanal).
 * Neden hepsi (4.12.2026): GitHub görevinde Digiturk ve D-Smart HTTP 403 veriyor (GitHub sunucularını engelliyorlar); ulusal
 * kanallar (ATV, Star, Show TV, Kanal 7, Beyaz TV…) yalnız eski derlemelerden taşınıyor, ATV hiç yoktu. TV+ GitHub'dan okunabiliyor
 * ve gece yarısını aşan programı da kesin saatleriyle veriyor. Sayfa başına ~170 KB / ~1 sn: 152 kanal ≈ 3,5 dk (görev sınırı 20 dk).
 */
function tvplusSlugs(listHtml){return [...new Set([...String(listHtml).matchAll(/yayin-akisi\/([a-z0-9-]+--\d+)/g)].map(m=>m[1]))];}
/**
 * Tivibu (Türk Telekom) "Spor Kanalları" sayfası → [{name, programmes}]. Tivibu Spor, Tivibu Spor 1–4 ve diğer spor kanallarının
 * BUGÜNKÜ akışını verir. Saatler yalnız "SS:DD" (Türkiye saati) olduğu için gün şöyle bulunur: liste günün 00:00'ında başlar;
 * ilk satır gece yarısını aşıyorsa ("23:45 → 01:00") dünden gelir. Sağlama: sayfa o an yayındaki programı ilerleme çubuğuyla
 * işaretler; hesaplanan saat "şimdi"yi içermiyorsa liste bir gün kaydırılır, yine tutmuyorsa kanal alınmaz (yanlış gün yazılmasın).
 * Sayfadaki "Canlı" etiketi her satırda vardır (arayüz süsü), canlı/bant bilgisi DEĞİLDİR; o yüzden airing boş bırakılır.
 */
function parseTivibu(html,dayStart,now){
 const text=String(html);const names=new Map();
 for(const m of text.matchAll(/<div class="channelsTitle">\s*<a href="[^"]*" title="([^"]+)"[\s\S]{0,900}?(ch\d{10,})/g))if(!names.has(m[2]))names.set(m[2],decode(m[1]));
 const rows=new Map();
 for(const m of text.matchAll(/<div class="programBox">\s*<a href="[^"]*?(ch\d{10,})[^"]*" title="([^"]*)">([\s\S]*?)<\/a>/g)){
  const s=/class="startTime">\s*(\d{1,2}):(\d{2})/.exec(m[3]),f=/class="finishTime">\s*(\d{1,2}):(\d{2})/.exec(m[3]);const title=decode(m[2]);if(!s||!f||!title)continue;
  const type=decode((/class="type">([^<]*)</.exec(m[3])||[])[1]||'');const bar=Number((/class="liveBar[^"]*" style="width:\s*([\d.]+)%/.exec(m[3])||[])[1]);
  if(!rows.has(m[1]))rows.set(m[1],[]);rows.get(m[1]).push({from:(+s[1])*60+(+s[2]),to:(+f[1])*60+(+f[2]),title,type,onAir:bar>0&&bar<100});
 }
 const out=[];
 for(const [id,list] of rows){const name=names.get(id);if(!name||!list.length)continue;
  let shift=list[0].to<=list[0].from&&list[0].from>=12*60?-1440:0,prev=-1;const programmes=[];let anchor=null;
  for(const r of list){if(r.from<prev)shift+=1440;prev=r.from;const dur=((r.to-r.from+1440)%1440)||1440;const start=dayStart+(r.from+shift)*MIN;
   const p={start,end:start+dur*MIN,title:r.title,info:r.type&&!/^(spor programi|diger)$/.test(fold(r.type))?r.type:'',airing:null};programmes.push(p);if(r.onAir&&!anchor)anchor=p;}
  if(anchor&&now&&!(anchor.start<=now&&now<anchor.end)){
   const move=[-DAY,DAY].find(d=>anchor.start+d<=now&&now<anchor.end+d);if(move===undefined)continue;
   for(const p of programmes){p.start+=move;p.end+=move;}}
  out.push({name,programmes});
 }
 return out;
}
/**
 * Spor Ekranı (sporekrani.com) gün sayfası → [{name, programmes}]: Türkiye'de o gün yayınlanan her spor etkinliği, saati (TR) ve
 * kanal(lar)ı. Yayıncının kendi akışı olmayan kanalları (tabii Spor 2–7, CBC Sport, GS TV…) doldurur ve yayıncı akışındaki dolgu
 * yazılarının ("beIN Sports Max 2", "Tivibu Spor Tanıtım") yerine gerçek maçı koyar (overlayEvents). Yalnız başlangıç saati
 * verildiği için süre spor dalına göre tahmin edilir ve aynı kanaldaki bir sonraki etkinlikte kesilir.
 * Kanal olmayan platformlar (Prime Video, YouTube, beIN Connect, S Sport Plus…) alınmaz: sağlayıcıda karşılıkları yoktur.
 */
const PLATFORM=/youtube|connect|prime video|disney|blutv|s sport plus|^web$|^tod\b|exxen|yayin yok|fil ?box|netflix|^tabii$|gain|app|uygulama|vodafone|turkcell|digiturk|d ?smart|tivibu$|kablo|sifresiz|azerspace/;
const SPORT_MIN=[[/futbol|ragbi/,120],[/basketbol|voleybol/,135],[/tenis|golf|snooker|kriket|bisiklet|motor|formula|motosiklet|atletizm|kayak|biatlon/,150],[/hentbol|buz hokeyi|sutopu/,105],[/boks|dovus|gures|mma/,180]];
function parseSporekrani(html,dayStart){
 const byChannel=new Map();
 for(const m of String(html).matchAll(/<a href="\/home\/match\/\d+\/(\d{4})\/(\d\d)\/(\d\d)\/[^"]*"[^>]*class="event-list__row[\s\S]*?event-list__chevron/g)){
  const row=m[0];const t=/event-list__time[^>]*>\s*(\d{1,2}):(\d{2})\s*</.exec(row);const name=decode((/event-list__name[^>]*>([^<]+)</.exec(row)||[])[1]);if(!t||!name)continue;
  const day=Date.UTC(+m[1],+m[2]-1,+m[3])-TR;if(dayStart!==undefined&&day!==dayStart)continue;
  const league=decode((/event-list__league[^>]*>([^<]*)</.exec(row)||[])[1]);const sport=fold(decode((/alt="([^"]+)"/.exec(row)||[])[1]));
  const tail=(/event-list__channels flex[\s\S]*$/.exec(row)||[''])[0];const channels=[...new Set([...tail.matchAll(/alt="([^"]+)"/g)].map(x=>decode(x[1])))].filter(c=>c&&!PLATFORM.test(fold(c)));
  const start=day+((+t[1])*60+(+t[2]))*MIN;const dur=(SPORT_MIN.find(([re])=>re.test(sport))||[0,120])[1];
  for(const c of channels){if(!byChannel.has(c))byChannel.set(c,[]);byChannel.get(c).push({start,end:start+dur*MIN,title:name,info:league,airing:null});}
 }
 const out=[];
 for(const [name,list] of byChannel){list.sort((a,b)=>a.start-b.start);for(let i=0;i<list.length-1;i++)if(list[i].end>list[i+1].start&&list[i+1].start>list[i].start)list[i].end=list[i+1].start;
  out.push({name,programmes:list.filter((p,i)=>!(i&&p.start===list[i-1].start&&fold(p.title)===fold(list[i-1].title)))});}
 return out;
}
/** Program, kanalın kendi adı ya da tanıtım yazısı mı (yayıncının "bu saatte belirli bir şey yok" dolgusu)? */
const isFiller=(p,names)=>{const k=aliasKey(p.title);return names.some(n=>aliasKey(n)===k)||/tanitim|kusak|jenerik/.test(fold(p.title));};
/**
 * Yayıncı akışındaki dolgu satırlarının yerine Spor Ekranı'ndaki gerçek etkinlik konur (dolgu, etkinliğin öncesi/sonrası olarak kalır).
 * Yalnız dolgu satırına denk gelen etkinlik alınır: yayıncı o saatte gerçek bir program yazıyorsa ona dokunulmaz.
 */
function overlayEvents(merged,eventChannels){
 let placed=0;const byKey=new Map();for(const c of merged)for(const n of c.names)byKey.set(aliasKey(n),c);
 for(const ev of eventChannels){const keys=[ev.name,...(ALIASES[ev.name]||[])].map(aliasKey);const c=keys.map(k=>byKey.get(k)).find(Boolean);if(!c||c.source==='sporekrani')continue;
  for(const e of ev.programmes){const i=c.programmes.findIndex(p=>p.start<=e.start&&e.start<p.end);if(i<0||!isFiller(c.programmes[i],c.names))continue;
   const f=c.programmes[i];const end=Math.min(e.end,f.end);const parts=[];if(e.start>f.start)parts.push({...f,end:e.start});parts.push({...e,end});if(end<f.end)parts.push({...f,start:end});
   c.programmes.splice(i,1,...parts);placed++;}}
 return placed;
}
/**
 * Yalnız Spor Ekranı'ndan gelen kanallar (tam günlük akış değil, yalnız maç/etkinlik saatleri) ETKİNLİK olarak işaretlenir.
 * Uygulama bunları "tek kaynak" yapmaz: kanalın mevcut akışının (sağlayıcı / ücretsiz rehber) ÜSTÜNE maç olarak yerleştirir.
 * Böylece örneğin GS TV'de tek bir "Ana Haber" satırı, sağlayıcının verdiği tam günlük akışı gizlemez.
 */
function markEventOnly(merged){for(const c of merged)if(c.source==='sporekrani')c.programmes=c.programmes.map(p=>({...p,airing:'event'}));}
/**
 * Sağlayıcıların kullandığı farklı yazılışlar. Anahtar: yayıncının verdiği ad; değer: aynı kanalın diğer adları.
 * (Uygulama kanalı adından eşler: "beIN SPORTS 2 MAX" yazan sağlayıcı kanalı, MAX 2'nin akışını almalı; beIN SPORTS 2'ninkini değil.)
 */
const ALIASES={
 'beIN SPORTS MAX 1':['beIN SPORTS 1 MAX','beIN MAX 1','beIN SPORTS MAX1','beIN SPORT MAX 1'],
 'beIN SPORTS MAX 2':['beIN SPORTS 2 MAX','beIN MAX 2','beIN SPORTS MAX2','beIN SPORT MAX 2'],
 'beIN SPORTS 2':['beIN SPORT 2','beIN 2'],'beIN SPORTS 3':['beIN SPORT 3','beIN 3'],
 'beIN SPORTS 4':['beIN SPORT 4','beIN 4'],'beIN SPORTS 5':['beIN SPORT 5','beIN 5'],'beIN SPORTS HABER':['beIN SPORT HABER','beIN HABER'],
 'beIN MOVIES PREMIERE':['beIN MOVIES PREMIER','beIN MOVIES 1'],'beIN MOVIES TURK':['beIN MOVIES TÜRK'],'beIN H&E':['beIN HOME & ENTERTAINMENT','beIN H E','beIN HE'],'beIN İZ':['beIN IZ'],
 'NATIONAL GEO.':['National Geographic','Nat Geo','NatGeo'],'NAT.GEO.WILD':['Nat Geo Wild','National Geographic Wild','NatGeo Wild'],
 'NOW':['NOW TV'],'AHABER':['A Haber'],'A2':['A2 TV'],'TV8,5':['TV8.5','TV 8.5','TV8 5','TV 8 5','TV8 Bucuk'],'TV 8,5':['TV8.5','TV 8.5','TV8 5','TV 8 5','TV8 Bucuk'],
 'HABERTURK':['Haber Türk','Habertürk TV'],'HABERGLOBAL':['Haber Global'],'360':['360 TV','TV 360'],'TRT 3 / TRT SPOR':['TRT 3'],'KANAL D':['Kanal D HD'],
 'CNN TURK':['CNN Türk'],'EKOTURK':['Ekotürk'],'TVNET':['TV Net'],'tv100':['TV 100'],'Tv 100':['TV100'],'BLOOMBERG HT':['Bloomberg HT'],'TLC':['TLC TV'],'DMAX':['DMAX TV'],
 'Spor Smart':['Smart Spor','Spor Smart 1','Smart Spor 1'],'SPOR SMART 2':['Smart Spor 2'],'Eurosport':['Eurosport 1'],'Sports Tv':['Sports TV','SportsTV'],'SPORTS TV':['SportsTV','Sports Tv'],
 'Bein Sports Max 1':['beIN SPORTS MAX 1'],'Bein Sports Max 2':['beIN SPORTS MAX 2'],'Smart Spor HD':['Spor Smart'],'Smart Spor 2':['SPOR SMART 2'],
 'beIN SPORTS 1':['beIN SPORT 1','Bein Sports 1','beIN 1','beIN SPORTS','beIN SPORTS 4K'],
 'S SPORT':['S Sport 1','SSport','S Spor','SSPORT 1','S SPORT1'],'S SPORT 2':['SSport 2','S Spor 2','SSPORT2','S SPORT2'],'tabii spor':['tabii spor 1','Tabii Spor HD'],
 'Haber Türk':['Habertürk'],'a Haber':['A Haber'],'a Spor':['A Spor'],'Trt Spor Yıldız':['TRT Spor Yıldız','TRT Spor 2'],'TRT 3 Spor':['TRT 3'],
 // D-Smart "Star" yazar; Digiturk ve TV+ "STAR TV". Aynı kanal (ayrı satır kalınca boşluklar birbirinden doldurulamıyordu).
 // TV+ ve Digiturk yalnız "STAR TV" yazar: D-Smart okunamadığında da (GitHub'da 403) "Star" adı bu kanala bağlı kalsın, eski
 // "res.star" kopyası ikinci bir Star kanalı olarak diriltilmesin.
 'Star':['STAR TV','Star TV'],'STAR TV':['Star'],
};
/**
 * BOŞLUK DOLDURMA (4.12.2026): bir kanal asıl kaynağında (ilk gelen) var ama bazı saatleri boşsa, o boşlukta BAŞLAYAN program
 * diğer tam-gün kaynaklardan alınır. Görülen: Digiturk gece yarısını aşan akşam programını hiç listelemiyor (Show TV 20:00'de,
 * ATV 21:50'de, Star 22:15'te bitiyordu); D-Smart ve TV+ aynı programı veriyor. Kurallar: asıl kaynağın programı olan saate
 * dokunulmaz; 10 dk'dan kısa yuvarlama boşlukları doldurulmaz; boşluk öncesindeki programın devamı (aynı ad) eklenmez. Fazla uzun
 * gelen satır, birleştirmenin sonunda bir sonraki programın başında kırpılır. Spor Ekranı (yalnız etkinlik saati) dolgu yapmaz.
 */
const FILL_SOURCES=new Set(['digiturk','dsmart','tvplus','tivibu']);
const GAP_MIN=10*MIN;
function fillGaps(programmes,candidates){
 const base=programmes.filter(p=>p.end>p.start).sort((a,b)=>a.start-b.start);let added=0;
 for(const x of [...(candidates||[])].sort((a,b)=>a.start-b.start)){
  if(!(x.end>x.start))continue;
  if(base.some(p=>p.start<=x.start&&x.start<p.end))continue;
  const next=base.find(p=>p.start>x.start);if(next&&next.start-x.start<GAP_MIN)continue;
  let prev=null;for(const p of base)if(p.end<=x.start)prev=p;
  if(prev&&fold(prev.title)===fold(x.title)&&x.start-prev.end<GAP_MIN)continue;
  base.push(x);base.sort((a,b)=>a.start-b.start);added++;
 }
 return {programmes:base,added};
}
/** Kaynak önceliğiyle birleştirir: aynı kanal (aynı anahtar) ilk gelen kaynaktan alınır; adlar ve takma adlar birikir. */
function mergeSources(sources){
 const byKey=new Map();
 for(const {source,channels} of sources)for(const ch of channels){
  const names=[ch.name,...(ALIASES[ch.name]||[])];const keys=[...new Set(names.map(aliasKey).filter(k=>k.length>=2))];if(!keys.length)continue;
  const hit=keys.map(k=>byKey.get(k)).find(Boolean);
  if(hit){if(hit.source===source){for(const p of ch.programmes)hit.programmes.push(p);}
   else if(FILL_SOURCES.has(source)&&FILL_SOURCES.has(hit.source))for(const p of ch.programmes)hit.fill.push(p);
   for(const n of names)if(!hit.names.some(x=>aliasKey(x)===aliasKey(n)))hit.names.push(n);for(const k of keys)if(!byKey.has(k))byKey.set(k,hit);continue;}
  const row={id:'res.'+keys[0],source,names:[...names],programmes:[...ch.programmes],fill:[]};for(const k of keys)byKey.set(k,row);
 }
 const out=[...new Set(byKey.values())];
 for(const c of out){const seen=new Set();c.programmes=c.programmes.filter(p=>p.end>p.start).sort((a,b)=>a.start-b.start).filter(p=>{const k=p.start+'|'+fold(p.title);if(seen.has(k))return false;seen.add(k);return true;});
  const f=fillGaps(c.programmes,c.fill);c.programmes=f.programmes;c.filled=f.added;delete c.fill;
  // Bir sonraki program başlamadan bitmeyen satır kırpılır (üst üste binme olmasın).
  for(let i=0;i<c.programmes.length-1;i++)if(c.programmes[i].end>c.programmes[i+1].start)c.programmes[i]={...c.programmes[i],end:c.programmes[i+1].start};
  c.programmes=c.programmes.filter(p=>p.end>p.start);}
 return out.filter(c=>c.programmes.length).sort((a,b)=>a.id<b.id?-1:1);
}
function toXmltv(channels,now){
 const lines=['<?xml version="1.0" encoding="UTF-8"?>',`<tv generator-info-name="Kotak TV resmi rehber" date="${xmltvTime(now)}">`];
 for(const c of channels){lines.push(`<channel id="${xml(c.id)}">`);for(const n of c.names)lines.push(`<display-name lang="tr">${xml(n)}</display-name>`);lines.push('</channel>');}
 for(const c of channels)for(const p of c.programmes){
  lines.push(`<programme start="${xmltvTime(p.start)}" stop="${xmltvTime(p.end)}" channel="${xml(c.id)}"><title lang="tr">${xml(p.title)}</title>${p.info?`<desc lang="tr">${xml(p.info)}</desc>`:''}${p.airing?`<category lang="tr">${p.airing==='live'?'CANLI':p.airing==='event'?'ETKINLIK':'BANT'}</category>`:''}</programme>`);}
 lines.push('</tv>');return lines.join('\n')+'\n';
}
/** Önceki derlemenin XMLTV'sinden geçmiş programlar (kanal kimliğine göre): yayıncılar dünü vermez, biz saklarız. */
function previousProgrammes(xmlText,from,until){
 const out=new Map();
 for(const m of String(xmlText||'').matchAll(/<programme start="(\d{14}) \+0000" stop="(\d{14}) \+0000" channel="([^"]+)"><title[^>]*>([^<]*)<\/title>(?:<desc[^>]*>([^<]*)<\/desc>)?(?:<category[^>]*>([^<]*)<\/category>)?<\/programme>/g)){
  const t=v=>Date.UTC(+v.slice(0,4),+v.slice(4,6)-1,+v.slice(6,8),+v.slice(8,10),+v.slice(10,12),+v.slice(12,14));const start=t(m[1]),end=t(m[2]);
  if(start<from||start>=until)continue;const id=decode(m[3]);if(!out.has(id))out.set(id,[]);
  out.get(id).push({start,end,title:decode(m[4]),info:decode(m[5]||''),airing:m[6]==='CANLI'?'live':m[6]==='BANT'?'replay':m[6]==='ETKINLIK'?'event':null});
 }
 return out;
}
/** Önceki derlemedeki kanallar (kimlik → adlar): bir kaynak o an okunamazsa kanalı eski verisiyle yaşatmak için. */
function previousChannels(xmlText){
 const out=new Map();for(const m of String(xmlText||'').matchAll(/<channel id="([^"]+)">([\s\S]*?)<\/channel>/g))out.set(decode(m[1]),[...m[2].matchAll(/<display-name[^>]*>([^<]*)<\/display-name>/g)].map(x=>decode(x[1])));
 return out;
}
/**
 * Yeni derlemeyi önceki derlemeyle tamamlar: (1) her kanalın yeni verisinden ÖNCEKİ programlar korunur (yayıncılar dünü vermez),
 * (2) bu çalışmada hiç gelmeyen kanal (kaynak geçici olarak okunamadı) önceki verisiyle kalır; hâlâ gelecek programı varsa.
 */
function withPrevious(merged,prevXml,now,from,until){
 const old=previousProgrammes(prevXml,from,until);const names=previousChannels(prevXml);let kept=0,revived=0;const have=new Set(merged.map(c=>c.id));
 for(const c of merged){const past=old.get(c.id);if(!past)continue;const first=c.programmes[0].start;const add=past.filter(p=>p.start<first);if(!add.length)continue;
  const last=add[add.length-1];if(last.end>first)add[add.length-1]={...last,end:first};c.programmes=[...add.filter(p=>p.end>p.start),...c.programmes];kept+=add.length;}
 // Aynı kanal bu derlemede BAŞKA kimlikle geldiyse eski kopya diriltilmez (4.12.2026: D-Smart "Star" artık "STAR TV" ile tek kanal;
 // eski "res.star" satırı ikinci, bayat bir Star kanalı olarak geri geliyordu).
 const taken=new Set();for(const c of merged)for(const n of c.names)taken.add(aliasKey(n));
 for(const [id,list] of old){if(have.has(id)||!names.get(id)?.length||!list.some(p=>p.end>now))continue;
  if(names.get(id).some(n=>taken.has(aliasKey(n))))continue;
  merged.push({id,source:'onceki',names:names.get(id),programmes:list});revived++;}
 merged.sort((a,b)=>a.id<b.id?-1:1);return {kept,revived};
}
module.exports={fold,aliasKey,decode,trDayStart,xmltvTime,digiturkProgramme,parseDigiturk,parseDsmart,parseTvplus,tvplusSlugs,parseTivibu,parseSporekrani,overlayEvents,markEventOnly,mergeSources,fillGaps,toXmltv,previousProgrammes,previousChannels,withPrevious,ALIASES};

// ---------------------------------------------------------------- çalıştırma
function get(url,headers={},depth=0){return new Promise((res,rej)=>{const req=https.get(url,{headers:{'User-Agent':UA,'Accept-Language':'tr-TR,tr;q=0.9',...headers},timeout:60000},r=>{
 if(r.statusCode>=300&&r.statusCode<400&&r.headers.location&&depth<4){r.resume();return res(get(new URL(r.headers.location,url).href,headers,depth+1));}
 if(r.statusCode!==200){r.resume();return rej(new Error('HTTP '+r.statusCode));}
 const chunks=[];r.on('data',c=>chunks.push(c));r.on('end',()=>res(Buffer.concat(chunks).toString('utf8')));});req.on('error',rej);req.on('timeout',()=>req.destroy(new Error('zaman aşımı')));});}
const retry=async(fn,n=3)=>{let last;for(let i=0;i<n;i++){try{return await fn();}catch(e){last=e;await new Promise(r=>setTimeout(r,3000*(i+1)));}}throw last;};
const mdY=ms=>{const d=new Date(ms+TR);const p=n=>String(n).padStart(2,'0');return `${p(d.getUTCMonth()+1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()}`;};
const ymd=ms=>new Date(ms+TR).toISOString().slice(0,10);
async function main(){
 const now=Date.now();const status={v:1,built:now,sources:[]};const sources=[];
 // 1) Digiturk (beIN kanalları, ulusal kanallar, haber, çocuk, belgesel)
 {const channels=[];let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{const html=await retry(()=>get('https://www.digiturk.com.tr/Ajax/GetTvGuideFromDigiturk?Day='+encodeURIComponent(mdY(day)),{'X-Requested-With':'XMLHttpRequest','Referer':'https://www.digiturk.com.tr/yayin-akisi'}));
    const parsed=parseDigiturk(html,day);if(!parsed.length)throw new Error('sayfa okundu ama kanal bulunamadı (sayfa yapısı değişmiş olabilir)');channels.push(...parsed);days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Digiturk',ymd(day),'HATA',err);}}
  sources.push({source:'digiturk',channels});status.sources.push({name:'digiturk',days,channels:new Set(channels.map(c=>c.name)).size,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 2) D-Smart (Spor Smart, Sinema TV, Eurosport ve Digiturk'te olmayan diğer kanallar)
 {const channels=[];let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{const text=await retry(()=>get(`https://www.dsmart.com.tr/api/v1/public/epg/schedules?page=1&limit=500&day=${ymd(day)}`));
    const parsed=parseDsmart(JSON.parse(text),day);if(!parsed.length)throw new Error('veri okundu ama kanal bulunamadı');channels.push(...parsed);days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('D-Smart',ymd(day),'HATA',err);}}
  sources.push({source:'dsmart',channels});status.sources.push({name:'dsmart',days,channels:new Set(channels.map(c=>c.name)).size,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 3) TV+ (Turkcell): listedeki BÜTÜN kanallar (ulusal, haber, spor, çocuk, belgesel) — kanal sayfaları. Yalnız bugünün akışını
 //    verir; geçmiş önceki derlemeden korunur. GitHub'dan okunabilen tek tam-gün ulusal kaynak (Digiturk / D-Smart 403 veriyor).
 {const channels=[];let err='';let ok=0;
  try{const slugs=tvplusSlugs(await retry(()=>get('https://tvplus.com.tr/canli-tv/yayin-akisi')));if(!slugs.length)throw new Error('kanal bağlantıları bulunamadı');
   for(const slug of slugs){
    try{const page=parseTvplus(await retry(()=>get('https://tvplus.com.tr/canli-tv/yayin-akisi/'+slug)));if(page.name&&page.programmes.length){channels.push(page);ok++;}else console.log('TV+',slug,'program yok');}
    catch(e){err=String(e.message||e).slice(0,120);console.log('TV+',slug,'HATA',err);}
    await new Promise(r=>setTimeout(r,400));}}
  catch(e){err=String(e.message||e).slice(0,120);console.log('TV+ HATA',err);}
  sources.push({source:'tvplus',channels});status.sources.push({name:'tvplus',days:ok?1:0,channels:channels.length,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 4) Tivibu (Türk Telekom): Tivibu Spor, Tivibu Spor 1–4 ve sayfadaki diğer spor kanalları — yalnız bugünün akışı
 {let channels=[];let err='';
  try{channels=parseTivibu(await retry(()=>get('https://www.tivibu.com.tr/canli-tv/spor')),trDayStart(now),Date.now());if(!channels.length)throw new Error('sayfa okundu ama program bulunamadı (sayfa yapısı değişmiş olabilir)');}
  catch(e){err=String(e.message||e).slice(0,120);console.log('Tivibu HATA',err);}
  sources.push({source:'tivibu',channels});status.sources.push({name:'tivibu',days:channels.length?1:0,channels:channels.length,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 5) Spor Ekranı: etkinlik → kanal listesi (yalnız yayıncı akışı olmayan kanallar + dolgu satırlarının yerine). En düşük öncelik.
 const events=[];
 {let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{const parsed=parseSporekrani(await retry(()=>get('https://www.sporekrani.com/home/day/'+ymd(day))),day);if(!parsed.length)throw new Error('sayfa okundu ama etkinlik bulunamadı');
    for(const c of parsed){const have=events.find(x=>x.name===c.name);if(have)have.programmes.push(...c.programmes);else events.push(c);}days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Spor Ekranı',ymd(day),'HATA',err);}
   await new Promise(r=>setTimeout(r,600));}
  sources.push({source:'sporekrani',channels:events});status.sources.push({name:'sporekrani',days,channels:events.length,programmes:events.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 if(!status.sources.some(s=>s.days>0)){console.log('Hiçbir kaynak okunamadı; önceki dosya korunuyor.');process.exitCode=2;return;}
 const merged=mergeSources(sources);status.gapFilled=merged.reduce((n,c)=>n+(c.filled||0),0);
 status.overlaid=overlayEvents(merged,events);
 markEventOnly(merged);
 // Önceki derlemeyle tamamla: son 2 günün geçmişi korunur; bu çalışmada okunamayan kaynağın kanalları eski verisiyle kalır.
 const prevFile=process.env.REHBER_ONCEKI||path.join(OUT,'rehber-tr.xml.gz');let kept=0,revived=0;
 try{if(fs.existsSync(prevFile)){const r=withPrevious(merged,gunzipSync(fs.readFileSync(prevFile)).toString('utf8'),now,trDayStart(now)-KEEP_BACK,trDayStart(now)+DAYS_AHEAD*DAY);kept=r.kept;revived=r.revived;}}
 catch(e){console.log('Önceki dosya okunamadı (geçmiş korunmadı):',e.message);}
 const text=toXmltv(merged,now);fs.mkdirSync(OUT,{recursive:true});
 fs.writeFileSync(path.join(OUT,'rehber-tr.xml.gz'),gzipSync(Buffer.from(text,'utf8'),{level:9}));
 status.channels=merged.length;status.programmes=merged.reduce((n,c)=>n+c.programmes.length,0);status.keptFromPrevious=kept;status.revivedChannels=revived;status.bySource=Object.fromEntries(['digiturk','dsmart','tvplus','tivibu','sporekrani','onceki'].map(s=>[s,merged.filter(c=>c.source===s).length]));
 fs.writeFileSync(path.join(OUT,'rehber-durum.json'),JSON.stringify(status)+'\n');
 console.log('boşluk doldurma:',status.gapFilled,'program başka kaynaktan eklendi');
 console.log('rehber:',merged.length,'kanal,',status.programmes,'program,',(text.length/1e6).toFixed(2),'MB →',(fs.statSync(path.join(OUT,'rehber-tr.xml.gz')).size/1024).toFixed(0),'KB · önceki derlemeden korunan:',kept);
 console.log(JSON.stringify(status.sources));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1);});
