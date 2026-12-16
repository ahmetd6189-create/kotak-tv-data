// Kotak TV RESMÎ yayın akışı. Yayıncıların kendi yayınladığı akışları (Digiturk: beIN kanalları ve ulusal kanallar;
// D-Smart: Spor Smart, Sinema TV ve diğerleri; TV+: S Sport, S Sport 2, tabii spor; beIN'in kendi sitesi; Türksat Kablo; Tivibu) okur,
// tek bir XMLTV dosyasına (rehber-tr.xml.gz) çevirir.
// Neden: ücretsiz hazır rehberlerde gece saatleri eksik, aynı kanalın boş kopyaları ve "No Data" dolguları var; sağlayıcıların
// kendi rehberi de çoğu zaman yanlış kanala bağlı. Yayıncının kendi akışı, ekranda oynayanın birebir kendisidir (CANLI / BANT dahil).
// Anahtar, şifre, kullanıcı ya da IPTV sağlayıcı verisi YOKTUR. Yalnız program adı, saati ve canlı/bant bilgisi alınır.
const {gzipSync,gunzipSync}=require('node:zlib');const fs=require('node:fs');const path=require('node:path');const https=require('node:https');const tls=require('node:tls');
const OUT=path.join(__dirname,'cikti');
const TR=3*3600000,DAY=86400000,MIN=60000;
const DAYS_AHEAD=4;      // bugün + 3 gün (kullanıcı 4.12.2026: "4 günlük çek")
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
// ---------------------------------------------------------------- KANALLARIN KENDİ SİTELERİ + HÜRRİYET (5.12.2026)
// Kullanıcı (4.12.2026): "Star'da Olanlar Oldu var ama ana ekranda dizi yazıyor… sadece Digiturk / D-Smart'a bakma, kanalların
// kendi sitelerine git". Ölçüldü: platform rehberleri (D-Smart, TV+, Hürriyet aynı veri sağlayıcısı) bazı kanallarda programın
// adı yerine TÜRÜNÜ yazıyor ("Dizi", "Sinema") ya da akşam dizisini hiç vermiyor (Star 19:00 "Star Haber" 00:45'e kadar).
// Ekranda oynayanın birebir adı kanalın kendi sitesinde: bu kaynaklar EN ÜSTTE; platformlar boşlukları ve genel adları doldurur.
const TR_MONTHS=['ocak','subat','mart','nisan','mayis','haziran','temmuz','agustos','eylul','ekim','kasim','aralik'];
/** Etiketleri ve HTML yorumlarını atıp çözülmüş düz metin. */
const text=s=>decode(String(s||'').replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]+>/g,' '));
/** Takvim günü (TR) → o günün TR 00:00'ı, UTC ms. */
const dayOf=(y,m,d)=>Date.UTC(y,m-1,d)-TR;
/** Gün içinde sırayla gelen [saat, dakika] → günün başından dakika; saat geri giderse (gece yarısı) ertesi güne geçer. */
function dayMinutes(times){let prev=-1,shift=0;return times.map(([h,m])=>{let at=h*60+m;if(at<prev)shift+=1440;prev=at;return at+shift;});}
const airingOf=s=>{const f=fold(s);return /(^|[^a-z])canli([^a-z]|$)/.test(f)?'live':/(^|[^a-z])(tekrar|tkr|bant)([^a-z]|$)/.test(f)?'replay':null;};
/**
 * Yalnız başlangıç saati veren listeler (ATV, Kanal D, Kanal 7, Beyaz TV, Hürriyet): bitiş = bir sonraki programın başı. Sonraki
 * program 8 saatten uzaktaysa (liste sonu / yayın arası) bitiş başlangıç + 60 dk sayılır; birleştirmede bir sonraki programda kırpılır.
 */
function chain(list,lastMin=60,maxH=8){
 // Aynı saatte iki satır (Hürriyet tv2 her programı iki kez yazıyor): ilki kalır; yoksa ilk kopya 60 dk'lık yedek süre alıp boşluk açıyordu.
 const seen=new Set();const s=list.filter(p=>p&&p.title&&Number.isFinite(p.start)).sort((a,b)=>a.start-b.start).filter(p=>!seen.has(p.start)&&seen.add(p.start));
 return s.map((p,i)=>{const next=s[i+1];const end=next&&next.start>p.start&&next.start-p.start<=maxH*3600000?next.start:p.start+lastMin*MIN;
  return {start:p.start,end,title:p.title,info:p.info||'',airing:p.airing||null};}).filter(p=>p.end>p.start);
}
/**
 * Star TV (startv.com.tr/api/schedule?date=YYYY-MM-DD): o tarihin HAFTASININ (Pzt–Paz) bütün programları, gerçek UTC saatleriyle.
 * Aynı hafta farklı tarih sorgularında farklı sürümlerle gelebiliyor (4.12.2026'da görüldü): her TR günü için EN SON düzenlenen
 * (sys.modified_at) sürüm alınır. tag: "Repeat" = tekrar, "NewEpisode" = yeni bölüm.
 */
function parseStar(responses){
 const best=new Map();
 for(const list of responses||[]){if(!Array.isArray(list))continue;const byDay=new Map();
  for(const x of list){const start=Date.parse(x&&x.startTime),end=Date.parse(x&&x.endTime);const title=text(x&&(x.title||(x.content&&x.content.name))||'');if(!title||!(end>start))continue;
   const day=trDayStart(start);if(!byDay.has(day))byDay.set(day,{stamp:'',items:[]});const g=byDay.get(day);
   const st=String((x.sys&&(x.sys.modified_at||x.sys.created_at))||'');if(st>g.stamp)g.stamp=st;const tag=fold(x.tag||'');
   g.items.push({start,end,title,info:text(x.description||'').slice(0,200),airing:/repeat|tekrar/.test(tag)?'replay':/live|canli/.test(tag)?'live':null});}
  for(const [day,g] of byDay){const have=best.get(day);if(!have||g.stamp>have.stamp||(g.stamp===have.stamp&&g.items.length>have.items.length))best.set(day,g);}}
 return [...best.values()].flatMap(g=>g.items).sort((a,b)=>a.start-b.start);
}
/** ATV (atv.com.tr/streaming/jsondatehtml?dt=G.A.YYYY …): o günün akışı ~06:00'dan ertesi sabaha; öğe = saat + h3 başlık (+ bölüm). */
function parseAtv(html,dayStart){
 const rows=[];
 for(const it of String(html).split(/<div class="item(?:\s[^"]*)?"/).slice(1)){
  // Akşam kuşağı öğesi "time prime-time" sınıfıyla gelir (5.12.2026: 20:00 satırı bu yüzden atlanıyordu).
  const t=/class="time(?:\s[^"]*)?"[^>]*>\s*<em>\s*(\d{1,2})\s*<em>\s*:\s*(\d{2})/.exec(it);const title=text((/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(it)||[])[1]);if(!t||!title)continue;
  const part=text((/class="part"[^>]*>([\s\S]*?)<\/span>/.exec(it)||[])[1]).replace(/^(\d+)\.\s*/,'$1. ');rows.push({h:+t[1],m:+t[2],title,info:part});}
 const mins=dayMinutes(rows.map(r=>[r.h,r.m]));
 return rows.map((r,i)=>({start:dayStart+mins[i]*MIN,title:r.title,info:r.info,airing:null}));
}
/** Kanal D (kanald.com.tr/yayin-akisi/YYYY-MM-DD): gün listesi data-date'li kapta; öğe data-time + h3.card-title. Üstteki "şimdi" menüsü alınmaz. */
function parseKanalD(html){
 const out=[];
 for(const acc of String(html).split('class="broadcast-stream-accordion"').slice(1)){
  const d=/^\s*data-date="(\d{4})-(\d\d)-(\d\d)"/.exec(acc);if(!d)continue;const day=dayOf(+d[1],+d[2],+d[3]);const rows=[];
  // Akşam kuşağı kartı "card accordion-card accordion-primetime" sınıfıyla gelir (5.12.2026: 20:00 dizisi bu yüzden atlanıyordu).
  for(const m of acc.matchAll(/class="card accordion-card(?:\s[^"]*)?"[^>]*data-time="(\d{1,2}):(\d{2})"[\s\S]*?<h3 class="card-title">([\s\S]*?)<\/h3>/g)){const title=text(m[3]);if(title)rows.push({h:+m[1],m:+m[2],title});}
  const mins=dayMinutes(rows.map(r=>[r.h,r.m]));rows.forEach((r,i)=>out.push({start:day+mins[i]*MIN,title:r.title,info:'',airing:null}));}
 return out;
}
/** Kanal 7 (kanal7.com/yayin-akisi): 7 günün hepsi tek sayfada; gün sekmesi tarih verir (data-schedule-day → GG.AA.YYYY). */
function parseKanal7(html){
 const s=String(html);const dates=new Map();
 for(const m of s.matchAll(/data-schedule-day="([a-z]+)"[\s\S]*?<span class="time">\s*(\d{2})\.(\d{2})\.(\d{4})\s*<\/span>/g))if(!dates.has(m[1]))dates.set(m[1],dayOf(+m[4],+m[3],+m[2]));
 const out=[];
 for(const part of s.split('<div class="schedule-list ').slice(1)){
  const day=dates.get((/^([a-z]+)/.exec(part)||[])[1]);if(day===undefined)continue;const rows=[];
  for(const m of part.matchAll(/<div class="time">\s*(\d{1,2})[:.](\d{2})\s*<\/div>\s*<div class="info">\s*<div class="title">([\s\S]*?)<\/div>/g)){const title=text(m[3]);if(title)rows.push({h:+m[1],m:+m[2],title});}
  const mins=dayMinutes(rows.map(r=>[r.h,r.m]));rows.forEach((r,i)=>out.push({start:day+mins[i]*MIN,title:r.title,info:'',airing:airingOf(r.title)}));}
 return out;
}
/** Beyaz TV (beyaztv.com.tr/yayin-akisi/<gün>/): sayfa tarihi "4 Aralık 2026 Cuma"; satır: saat | görsel | ad | Canlı / Tekrar / Yeni Bölüm. */
function parseBeyaz(html){
 const s=String(html);const d=/class="secilen[^"]*">\s*(\d{1,2})\s+([^\s<]+)\s+(\d{4})/.exec(s);if(!d)return [];const mon=TR_MONTHS.indexOf(fold(d[2]));if(mon<0)return [];
 const day=dayOf(+d[3],mon+1,+d[1]);const rows=[];
 for(const tr of s.split(/<tr[\s>]/).slice(1)){const td=[...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m=>m[1]);const t=/^\s*(\d{1,2}):(\d{2})\s*$/.exec(text(td[0]||''));const title=text(td[2]||'');if(!t||!title)continue;
  rows.push({h:+t[1],m:+t[2],title:calmCaps(title),kind:text(td[3]||'')});}
 const mins=dayMinutes(rows.map(r=>[r.h,r.m]));
 return rows.map((r,i)=>({start:day+mins[i]*MIN,title:r.title,info:'',airing:airingOf(r.kind)}));
}
/** TAMAMI BÜYÜK HARF ad → Türkçe baş harfler büyük ("KAYIP KAHRAMAN" → "Kayıp Kahraman"); Roma rakamı (II, IV) olduğu gibi kalır. */
function calmCaps(t){
 const s=String(t);if(!/\p{L}{3}/u.test(s)||s!==s.toLocaleUpperCase('tr-TR'))return s;
 return s.split(/(\s+)/).map(w=>/^[IVXLC]+$/.test(w)?w:w.toLocaleLowerCase('tr-TR').replace(/^\p{L}/u,c=>c.toLocaleUpperCase('tr-TR'))).join('');
}
/**
 * TRT 1 (trt1.com.tr/yayin-akisi): sayfadaki __NEXT_DATA__ JSON'unda haftanın günleri → tvChannels[].past / current / upcoming.
 * Saatler "Z" ile yazılır ama TÜRKİYE saatidir (5.12.2026 doğrulandı: "19:00Z Ana Haber", "20:00Z Taşacak Bu Deniz"; D-Smart ve
 * Hürriyet aynı programları 19:00 / 20:00 TR veriyor). Site bir gün gerçek UTC'ye geçerse alignOffset 3 saatlik kaymayı yakalar.
 * ("current" alanına güvenilmez: sayfa önbellekten gelince eski programı gösteriyor.)
 */
function parseTrt1(html){
 const m=/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(String(html));if(!m)return [];let data;try{data=JSON.parse(m[1]);}catch{return [];}
 const items=new Map();
 const walk=o=>{if(!o||typeof o!=='object')return;if(Array.isArray(o)){for(const x of o)walk(x);return;}
  if(Array.isArray(o.tvChannels))for(const c of o.tvChannels){if(!c||aliasKey(c.title)!=='trt1')continue;
   for(const x of [...(c.past||[]),...(c.current&&c.current.starttime?[c.current]:[]),...(c.upcoming||[])])if(x&&x.starttime){const k=x.id!=null?x.id:x.starttime;if(!items.has(k))items.set(k,x);}}
  for(const k in o)if(k!=='tvChannels')walk(o[k]);};
 walk(data);
 return [...items.values()].map(x=>({start:Date.parse(x.starttime)-TR,end:Date.parse(x.endtime)-TR,title:text(x.title||''),info:'',airing:x.isRepeat?'replay':null}))
  .filter(p=>p.title&&p.end>p.start).sort((a,b)=>a.start-b.start);
}
/**
 * Hürriyet TV Rehberi (hurriyet.com.tr/tv-rehberi/yayin-akisi/<no>/<sıra>/<kanal>/): bu haftanın (Pzt–Paz) akışı; her öğede gerçek
 * takvim günü (gece 00:15 ertesi günle yazılır) ve saat. Yalnız başlangıç saati var: bitiş chain() ile. Spor kanalları ALINMAZ
 * (maç adları kısaltılmış: "Ç.Rizespor"; maç defteri Digiturk / D-Smart / TV+ adlarıyla çalışır).
 */
function parseHurriyet(html){
 const out=[];
 for(const li of String(html).split(/<li\b/).slice(1)){
  const d=/data-filter-date="(\d{4})-(\d\d)-(\d\d)"/.exec(li),t=/flow-card_time">\s*(\d{1,2}):(\d{2})\s*</.exec(li);const title=text((/flow-card_title">([\s\S]*?)<\/h3>/.exec(li)||[])[1]);if(!d||!t||!title)continue;
  out.push({start:dayOf(+d[1],+d[2],+d[3])+((+t[1])*60+(+t[2]))*MIN,title,info:text((/flow-card_desc">([\s\S]*?)<\/div>/.exec(li)||[])[1]).slice(0,200),airing:null});}
 return out;
}
/**
 * beIN SPORTS'un kendi sitesi (beinsports.com.tr/yayin-akisi/<kanal>/<gün>, 16.12.2026): beIN SPORTS 1–4 ve HABER'in bu haftası, TR saatiyle.
 * Neden: GitHub görevinde Digiturk 403 verdiği için beIN kanallarında yalnız Spor Ekranı'nın maç saatleri vardı; günün kalanı boştu.
 * Yalnız başlangıç saati var ve gece (~00:00–07:00) listelenmez: arası 4 saatten uzunsa program sonrakine kadar UZATILMAZ.
 */
const BEIN=[['beIN SPORTS 1','beinsports'],['beIN SPORTS 2','beinsports-2'],['beIN SPORTS 3','beinsports-3'],['beIN SPORTS 4','beinsports-4'],['beIN SPORTS HABER','bein-sports-haber']];
const WEEKDAYS=['pazar','pazartesi','sali','carsamba','persembe','cuma','cumartesi'];
function parseBein(html){
 const m=/"listTvGuides":(\[[\s\S]*?\])/.exec(String(html));if(!m)return [];let list;try{list=JSON.parse(m[1]);}catch{return [];}
 const out=[];for(const x of list){const d=/^(\d\d)\/(\d\d)\/(\d{4})/.exec(x.event_date||''),t=/^(\d\d):(\d\d)/.exec(x.event_time||'');const title=decode(x.name);if(!d||!t||!title)continue;
  out.push({start:dayOf(+d[3],+d[1],+d[2])+((+t[1])*60+(+t[2]))*MIN,title,info:'',airing:airingOf(title)});}
 return out;
}
/** beIN günleri → programlar: maç 120 dk, diğerleri 60 dk yedek süre (yalnız sonraki program yoksa / çok uzaksa). */
const beinProgrammes=list=>chain(list,60,4).map(p=>isPair(p.title)&&p.end-p.start===60*MIN&&!list.some(x=>x.start===p.end)?{...p,end:p.start+120*MIN}:p);
/** "A - B" biçimindeki karşılaşma adı. */
const isPair=t=>/^\S.{1,40}\s[-–]\s\S.{1,40}$/.test(String(t))&&!/ozet|mac (?:onu|sonu)|haftan/.test(fold(t));
const teamWords=s=>fold(s).replace(/[^a-z0-9 ]+/g,' ').split(/\s+/).filter(w=>w.length>=3&&!/^(?:the|united|city|real|sporting|spor|kulubu|club)$/.test(w));
const sameSide=(a,b)=>{const A=teamWords(a),B=teamWords(b);return A.some(x=>B.some(y=>x===y||(Math.min(x.length,y.length)>=4&&(x.startsWith(y)||y.startsWith(x)))));};
/**
 * beIN sitesi canlı / bant bilgisi vermez; uygulama ise işaretsiz maçı "bugünün maçı" sanabilir. Spor Ekranı Türkiye'deki CANLI yayınların
 * listesidir: aynı maç ±30 dk içinde oradaysa CANLI (en az bir takım aynı kanalda, ya da iki takım herhangi bir kanalda).
 * BANT: (1) aynı karşılaşma beIN kanallarında daha önce de yayınlanmış (history: bu haftanın bütün günleri), (2) 50 dakikadan kısa,
 * ya da (3) BUGÜN / YARIN ve Spor Ekranı o günü verdiği hâlde yok. İlerideki günlerde Spor Ekranı eksik olabilir (16.12.2026: cumartesi
 * 18:00 "Man City - Hull City" henüz yoktu): orada işaret konmaz, bilinmeyen yanlış yazılmaz.
 */
function markLive(channels,events,now=Date.now(),history=[]){
 const pairKey=t=>aliasKey(t);const first=new Map();for(const p of [...history,...channels.flatMap(c=>c.programmes)])if(isPair(p.title)){const k=pairKey(p.title);if(!(first.get(k)<=p.start))first.set(k,p.start);}
 const near=trDayStart(now,2);
 const days=new Set(events.flatMap(e=>e.programmes.map(p=>trDayStart(p.start))));
 for(const c of channels)for(const p of c.programmes){if(p.airing||!isPair(p.title))continue;const [a,b]=p.title.split(/\s[-–]\s/);
  const live=events.some(e=>{const own=aliasKey(e.name)===aliasKey(c.name);return e.programmes.some(x=>{if(Math.abs(x.start-p.start)>30*MIN)return false;const [u,v]=x.title.split(/\s[-–]\s/);if(!v)return false;
   const n=(sameSide(a,u)||sameSide(a,v)?1:0)+(sameSide(b,v)||sameSide(b,u)?1:0);return n===2||(own&&n===1);});});
  p.airing=live?'live':first.get(pairKey(p.title))<p.start-2.5*3600000||p.end-p.start<50*MIN||(p.start<near&&days.has(trDayStart(p.start)))?'replay':null;}
 return channels;
}
/**
 * Türksat Kablo TV (turksatkablo.com.tr/userUpload/EPG/<gün>.json, 16.12.2026): ~130 kanal, bugün + 2 gün, TR saatiyle. Dosya adı yalnız
 * AYIN GÜNÜDÜR: henüz yazılmamış günlerde geçen ayın dosyası durur; bu yüzden dosyanın değişme tarihi denetlenir (kabloFresh).
 * "-" adlı satırlar gece yarısı dolgusudur (önceki günün programının devamı).
 */
function parseKablo(json,dayStart){
 const out=[];for(const c of (json&&json.k)||[]){const name=decode(c.n);
  // Kablo listesinde iki Al Jazeera'nın adı birbirine karışmış (Arapça yazan İngilizce yayını veriyor): diğer kaynaklarda doğrusu var.
  if(!name||/^(?:kablo info|al jazeera)/i.test(name))continue;const rows=[];
  for(const p of c.p||[]){const s=/^(\d{1,2}):(\d{2})/.exec(p.c||''),e=/^(\d{1,2}):(\d{2})/.exec(p.d||'');if(s&&e)rows.push({h:+s[1],m:+s[2],dur:(((+e[1])*60+(+e[2])-(+s[1])*60-(+s[2]))+1440)%1440,title:decode(p.b)});}
  const mins=dayMinutes(rows.map(x=>[x.h,x.m]));
  const programmes=rows.map((x,i)=>({start:dayStart+mins[i]*MIN,end:dayStart+(mins[i]+x.dur)*MIN,title:x.title,info:'',airing:airingOf(x.title)})).filter(p=>p.end>p.start&&/[\p{L}\p{N}]/u.test(p.title));
  if(programmes.length)out.push({name,programmes});}
 return out;
}
/** Tivibu kanal türü sayfaları (tivibu.com.tr/canli-tv/<tür>). */
const TIVIBU=['ulusal','haber','spor','sinema','dizi','cocuk','belgesel','yasam-stil','muzik','global','diger'];
const kabloFresh=(lastModified,dayStart)=>{const t=Date.parse(lastModified||'');return Number.isFinite(t)&&t>dayStart-5*DAY&&t<dayStart+2*DAY;};
/** Hürriyet kanal sayfaları → bizim kanal adlarımız (ilk kaynağın adıyla: kanal kimliği "res.…" değişmesin). */
const HURRIYET=[['94/0/kanal-d','KANAL D'],['20/1/cnn-turk','CNN TURK'],['90/2/star-tv','Star'],['92/3/show-tv','Show TV'],['83/4/atv','ATV'],['15/5/trt-1','TRT 1'],
 ['87/6/now','NOW'],['24/7/tv8','TV8'],['30/8/360','360'],['295/9/bloomberg-ht','BLOOMBERG HT'],['365/10/a-haber','A Haber'],['95/11/kanal-7','Kanal 7'],['105/12/24-tv','24 TV'],
 ['132/13/tv2','teve2'],['22/14/haberturk','HABERTURK'],['321/15/beyaz-tv','Beyaz TV'],['196/18/snema-tv','Sinema TV'],['126/22/national-geographic','NATIONAL GEO.'],
 ['1754/25/tlc','TLC'],['21/26/ntv','NTV'],['1900/30/dmax','DMAX'],['146/31/cartoon-network','Cartoon Network'],['285/32/trt-belgesel','TRT Belgesel'],['333/33/disney-junior','Disney Junior']];
/**
 * GENEL AD: programın adı değil türü ("Dizi", "Sinema", "Yerli Dizi Tekrarı / Sinema", "Türk Sineması"). Böyle bir satırın adı,
 * başka kaynakta aynı saatte (±15 dk) başlayan gerçek adla değiştirilir (refineGeneric).
 */
const GENERIC_WORD='(?:yerli |yabanci |turk )?(?:dizi|diziler|film|filmler|sinema|sinemasi|sinema kusagi|program|belgesel|haber|kusak|cocuk|magazin|eglence|yarisma|muzik)';
const GENERIC_RE=new RegExp(`^${GENERIC_WORD}(?: tekrari?| tekrar)?(?: / ${GENERIC_WORD}(?: tekrari?)?)*$`);
const isGeneric=t=>GENERIC_RE.test(fold(t).replace(/[^a-z0-9/ ]+/g,' ').replace(/\s*\/\s*/g,' / ').replace(/\s+/g,' ').trim());
/**
 * Türü ada yapıştıran yazımlar sadeleşir: 'Türk Sineması "Aşka Tövbe"' → "Aşka Tövbe" (bilgi: Türk Sineması),
 * 'Dizi "Emanet" (Tekrar)' → "Emanet" (BANT). Harf eşleşmesi Türkçe büyük/küçük harften bağımsız, kesim özgün yazımdan yapılır.
 */
function tidy(p){
 const cps=[...String(p.title||'')];const f=cps.map(ch=>fold(ch)[0]||' ').join('');const cut=([a,b])=>cps.slice(a,b).join('').trim();
 const m=/^(turk sinemasi|yerli film|yabanci film|yerli dizi|yabanci dizi|sinema|film|dizi)\s*[:\-–]?\s*["“”«']\s*(.+?)\s*["“”»']\s*(?:\((tekrar|canli)\))?\s*$/d.exec(f);
 if(m){const title=cut(m.indices[2]);if(title)return {...p,title,info:p.info||cut(m.indices[1]),airing:p.airing||(m[3]==='tekrar'?'replay':m[3]==='canli'?'live':null)};}
 // ATV: "Savaşçı Prenses / Yabancı Sinema" → "Savaşçı Prenses" (bilgi: Yabancı Sinema).
 const s=/^(.+?)\s*\/\s*(yabanci sinema|yerli sinema|turk sinemasi|yabanci film|yerli film|yabanci dizi|yerli dizi|sinema|film|dizi)\s*$/d.exec(f);
 if(s){const title=cut(s.indices[1]);if(title&&!isGeneric(title))return {...p,title,info:p.info||cut(s.indices[2])};}
 return p;
}
/**
 * SAAT SAĞLAMASI (kanal siteleri): sitenin saatleri platformlardaki aynı programlara göre tam 3 saat kaymışsa (site saat dilimini
 * değiştirdi / yanlış yazdı: TRT 1 "Z" yazıp TR saati veriyor) kayma düzeltilir. Ölçü: aynı adlı programın ±10 dk içinde başladığı
 * satır sayısı. Kayma yalnız açıkça daha iyi eşleşiyorsa (en az 3 ve kaymasızın 2 katı) uygulanır.
 */
const titleKey=t=>aliasKey(t).slice(0,24);
function alignOffset(programmes,candidates){
 const cand=(candidates||[]).filter(x=>x&&x.title&&!isGeneric(x.title));if(!cand.length)return {programmes,shift:0};
 const score=off=>{let n=0;for(const p of programmes){if(isGeneric(p.title))continue;const k=titleKey(p.title);if(k.length<3)continue;
  if(cand.some(x=>Math.abs(x.start-(p.start+off))<=10*MIN&&titleKey(x.title)===k))n++;}return n;};
 const base=score(0);let best=0,bestScore=base;for(const off of [-TR,TR]){const s=score(off);if(s>bestScore){best=off;bestScore=s;}}
 if(!best||bestScore<3||bestScore<2*base)return {programmes,shift:0};
 return {programmes:programmes.map(p=>({...p,start:p.start+best,end:p.end+best})),shift:best};
}
/** Asıl kaynağın genel adlı satırları, diğer kaynaklarda aynı saatte (±15 dk) başlayan GERÇEK adla değişir. Saatler asıl kaynağınkidir. */
function refineGeneric(programmes,candidates){
 const good=(candidates||[]).filter(x=>x&&x.title&&!isGeneric(x.title));let refined=0;
 const out=programmes.map(p=>{if(!isGeneric(p.title))return p;let best=null;
  for(const x of good){const d=Math.abs(x.start-p.start);if(d<=15*MIN&&(!best||d<Math.abs(best.start-p.start)))best=x;}
  if(!best)return p;refined++;return {...p,title:best.title,info:p.info&&!isGeneric(p.info)?p.info:(best.info||''),airing:p.airing||best.airing||null};});
 return {programmes:out,refined};
}
/** Program, kanalın kendi adı ya da tanıtım yazısı mı (yayıncının "bu saatte belirli bir şey yok" dolgusu)? */
const isFiller=(p,names)=>{const k=aliasKey(p.title);return names.some(n=>aliasKey(n)===k)||/tanitim|kusak|jenerik/.test(fold(p.title));};
/**
 * Yayıncı akışındaki dolgu satırlarının yerine Spor Ekranı'ndaki gerçek etkinlik konur (dolgu, etkinliğin öncesi/sonrası olarak kalır).
 * Yalnız dolgu satırına denk gelen etkinlik alınır: yayıncı o saatte gerçek bir program yazıyorsa ona dokunulmaz.
 */
function overlayEvents(merged,eventChannels){
 let placed=0;const byKey=new Map();for(const c of merged)for(const n of c.names)byKey.set(aliasKey(n),c);
 for(const ev of eventChannels){const keys=[ev.name,...aliasesOf(ev.name)].map(aliasKey);const c=keys.map(k=>byKey.get(k)).find(Boolean);if(!c||c.source==='sporekrani')continue;
  for(const e of ev.programmes){const i=c.programmes.findIndex(p=>p.start<=e.start&&e.start<p.end);
   // Yayıncının listesi o saatte BOŞSA etkinlik boşluğa konur (beIN sitesi ilerideki günleri eksik verebiliyor).
   if(i<0){const next=c.programmes.find(p=>p.start>e.start);const end=next?Math.min(e.end,next.start):e.end;if(end-e.start<30*MIN)continue;c.programmes.push({...e,end,airing:'live'});c.programmes.sort((a,b)=>a.start-b.start);placed++;continue;}
   if(!isFiller(c.programmes[i],c.names))continue;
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
 // teve2'nin yeni adı tv2 (5.12.2026 doğrulandı: TV+ "TV2" ile D-Smart "teve2" aynı programları aynı saatte veriyor; teve2.com.tr
 // tv2.com.tr'ye yönleniyor). İki ayrı satır kalınca boşluklar birbirinden doldurulamıyordu.
 'teve2':['TV2','Teve 2','TV 2'],'TV2':['teve2','Teve 2'],
 // 16.12.2026: aynı akışı veren kopya adlar (bugünkü programları tek tek karşılaştırıldı; %80–100 aynı). "X" / "X TV" kuralı mergeSources'ta.
 '24':['24 TV'],'SÖZCÜ TV':['SZC','SZC TV'],'SZC':['SÖZCÜ TV','SZC TV'],'BENGÜTÜRK':['Bengü Türk TV','Bengü Türk'],'Discovery ID':['ID','ID Investigation Discovery'],'ID':['Discovery ID','ID Investigation Discovery'],
 'Discovery':['DISCOVERY CHANNEL'],'DISCOVERY CHANNEL':['Discovery'],'Da Vinci':['Da Vinci Learning','Da Vinci Kids'],'Da Vinci Learning':['Da Vinci','Da Vinci Kids'],
 'SİNEMA AİLE':['Sinema TV Aile'],'SİNEMA AİLE 2':['Sinema TV Aile 2'],'SİNEMA AKSİYON':['Sinema TV Aksiyon'],'SİNEMA AKSİYON 2':['Sinema TV Aksiyon 2'],'SİNEMA 2':['Sinema TV 2'],'SİNEMA 1001':['Sinema TV 1001'],'SİNEMA 1002':['Sinema TV 1002'],
 'SİNEMA KOMEDİ':['Sinema TV Komedi','Sinema TV Comedy'],'SİNEMA KOMEDİ 2':['Sinema TV Komedi 2','Sinema TV Comedy 2'],'SİNEMA YERLİ':['Sinema TV Yerli'],'SİNEMA YERLİ 2':['Sinema TV Yerli 2'],
 'Sinema TV Aile':['Sinema Aile'],'Sinema TV Aile 2':['Sinema Aile 2'],'Sinema TV Aksiyon':['Sinema Aksiyon'],'Sinema TV Aksiyon 2':['Sinema Aksiyon 2'],'Sinema TV 2':['Sinema 2'],'Sinema TV 1001':['Sinema 1001'],'Sinema TV 1002':['Sinema 1002'],'Sinema TV Comedy':['Sinema Komedi','Sinema TV Komedi'],'Sinema TV Comedy 2':['Sinema Komedi 2','Sinema TV Komedi 2'],
 'Nhk World':['NHK World English','NHK World-Japan'],'NHK World English':['NHK World','NHK World-Japan'],'NHK WORLD-JAPAN':['NHK World','NHK World English'],'France 24 (İngilizce)':['France 24 English'],'France 24 (Fransızca)':['France 24'],'FRANCE 24 ENGLISH':['France 24 (İngilizce)'],
 'Dw Tv (İngilizce)':['Deutsche Welle English','DW English'],'DEUTSCHE WELLE ENGLISH':['DW English'],'DEUTSCHE WELLE':['DW'],'BBC News':['BBC World News'],'BBC WORLD NEWS':['BBC News'],'Tv 5 Monde Europe':['TV5 Monde'],'TV5 MONDE':['TV5 Monde Europe'],
 'TH Türk Haber':['Türkhaber','Türk Haber'],'TURKHABER':['TH Türk Haber','Türk Haber'],'TÜRKHABER TV':['TH Türk Haber','Türk Haber'],'Ulusal 1':['Ulusal Kanal','Ulusal TV'],'ULUSAL KANAL':['Ulusal 1','Ulusal TV'],'ULUSAL TV':['Ulusal 1','Ulusal Kanal'],
 'TRT EBA HD':['TRT EBA TV'],'Moonbug':['Moonbug Kids'],'Moonbug Kids':['Moonbug'],'MOONBUG KIDS TV':['Moonbug Kids','Moonbug'],'Bursa, TVON6':['ON6','TVON6'],'ON6':['TVON6'],'FILMSCREEN INTERNATIONAL':['FilmScreen'],'FilmScreen':['FilmScreen International'],
 'AL QURAN AL KAREEM':['Saudi Quran'],'SAUDI QURAN':['Al Quran Al Kareem'],'AL SUNNAH':['Al Sunnah Al Nabawiyah','Al Sunnah Al Nabawiya'],'Al Sunnah Al Nabawiya':['Al Sunnah','Al Sunnah Al Nabawiyah'],'Al Sunnah Al Nabawiyah':['Al Sunnah','Al Sunnah Al Nabawiya'],'Docu Screen':['DocuScreen'],'TYT TÜRK':['TYT Türk TV'],
};
/**
 * BOŞLUK DOLDURMA (4.12.2026): bir kanal asıl kaynağında (ilk gelen) var ama bazı saatleri boşsa, o boşlukta BAŞLAYAN program
 * diğer tam-gün kaynaklardan alınır. Görülen: Digiturk gece yarısını aşan akşam programını hiç listelemiyor (Show TV 20:00'de,
 * ATV 21:50'de, Star 22:15'te bitiyordu); D-Smart ve TV+ aynı programı veriyor. Kurallar: asıl kaynağın programı olan saate
 * dokunulmaz; 10 dk'dan kısa yuvarlama boşlukları doldurulmaz; boşluk öncesindeki programın devamı (aynı ad) eklenmez. Fazla uzun
 * gelen satır, birleştirmenin sonunda bir sonraki programın başında kırpılır. Spor Ekranı (yalnız etkinlik saati) dolgu yapmaz.
 */
const ALIAS_INDEX=new Map();for(const [k,v] of Object.entries(ALIASES)){const a=aliasKey(k);ALIAS_INDEX.set(a,[...(ALIAS_INDEX.get(a)||[]),...v]);}
/** Kanalın bilinen diğer adları (büyük/küçük harften ve yazımdan bağımsız). */
const aliasesOf=name=>ALIASES[name]||ALIAS_INDEX.get(aliasKey(name))||[];
const FILL_SOURCES=new Set(['kanal','digiturk','bein','dsmart','hurriyet','tvplus','kablo','tivibu']);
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
/**
 * Kaynak önceliğiyle birleştirir: aynı kanal (aynı anahtar) ilk gelen kaynaktan alınır; adlar ve takma adlar birikir.
 * Öncelik (main'deki sıra): kanalın kendi sitesi > Digiturk > beIN sitesi > D-Smart > Hürriyet > TV+ > Türksat Kablo > Tivibu. Asıl kaynaktaki GENEL adlar
 * ("Dizi") diğer kaynaklardaki aynı saatli gerçek adla değişir; boşluklar diğer kaynaklardan dolar; aynı program tek satır kalır.
 */
function mergeSources(sources){
 const byKey=new Map();
 for(const {source,channels:list} of sources)for(const raw of list){
  const ch={...raw,programmes:(raw.programmes||[]).map(tidy)};
  const names=[ch.name,...aliasesOf(ch.name)];const keys=[...new Set(names.map(aliasKey).filter(k=>k.length>=2))];if(!keys.length)continue;
  let hit=keys.map(k=>byKey.get(k)).find(Boolean);
  // "Show" / "SHOW TV", "Akit" / "AKİT TV", "KRT" / "KRT TV": sondaki "TV" kanalı değiştirmez. Yalnız başka KAYNAKTAN gelen satır böyle bağlanır
  // (aynı kaynak ikisini ayrı yazıyorsa gerçekten ayrı kanallardır).
  if(!hit){const t=keys[0].endsWith('tv')?keys[0].slice(0,-2):keys[0]+'tv';const h=t.length>=3&&byKey.get(t);if(h&&h.source!==source)hit=h;}
  if(hit){if(hit.source===source){for(const p of ch.programmes)hit.programmes.push(p);}
   else if(FILL_SOURCES.has(source)&&FILL_SOURCES.has(hit.source))for(const p of ch.programmes)hit.fill.push(p);
   for(const n of names)if(!hit.names.some(x=>aliasKey(x)===aliasKey(n)))hit.names.push(n);for(const k of keys)if(!byKey.has(k))byKey.set(k,hit);continue;}
  const row={id:'res.'+keys[0],source,names:[...names],programmes:[...ch.programmes],fill:[]};for(const k of keys)byKey.set(k,row);
 }
 const out=[...new Set(byKey.values())];
 for(const c of out){const seen=new Set();c.programmes=c.programmes.filter(p=>p.end>p.start).sort((a,b)=>a.start-b.start).filter(p=>{const k=p.start+'|'+fold(p.title);if(seen.has(k))return false;seen.add(k);return true;});
  if(c.source==='kanal'){const a=alignOffset(c.programmes,c.fill);c.programmes=a.programmes;if(a.shift)c.shifted=a.shift/3600000;}
  const f=fillGaps(c.programmes,c.fill);c.programmes=f.programmes;c.filled=f.added;
  // Genel adlar boşluk doldurmadan SONRA düzeltilir: boşluğa başka platformdan gelen "Dizi" satırı da gerçek adını alır.
  const r=refineGeneric(c.programmes,c.fill);c.programmes=r.programmes;c.refined=r.refined;delete c.fill;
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
module.exports={fold,aliasKey,decode,trDayStart,xmltvTime,digiturkProgramme,parseDigiturk,parseDsmart,parseTvplus,tvplusSlugs,parseTivibu,parseSporekrani,overlayEvents,markEventOnly,mergeSources,fillGaps,toXmltv,previousProgrammes,previousChannels,withPrevious,ALIASES,
 chain,parseBein,beinProgrammes,markLive,parseKablo,kabloFresh,TIVIBU,parseStar,parseAtv,parseKanalD,parseKanal7,parseBeyaz,parseTrt1,parseHurriyet,HURRIYET,isGeneric,tidy,refineGeneric,alignOffset,calmCaps,DAYS_AHEAD};

// ---------------------------------------------------------------- çalıştırma
function get(url,headers={},depth=0,opts={}){return new Promise((res,rej)=>{const req=https.get(url,{headers:{'User-Agent':UA,'Accept-Language':'tr-TR,tr;q=0.9',...headers},timeout:60000,...(opts.ca?{ca:opts.ca}:{})},r=>{
 if(r.statusCode>=300&&r.statusCode<400&&r.headers.location&&depth<4){r.resume();return res(get(new URL(r.headers.location,url).href,headers,depth+1,opts));}
 if(r.statusCode!==200){r.resume();return rej(new Error('HTTP '+r.statusCode));}if(opts.headers)opts.headers(r.headers);
 const chunks=[];r.on('data',c=>chunks.push(c));r.on('end',()=>res(Buffer.concat(chunks).toString('utf8')));});req.on('error',rej);req.on('timeout',()=>req.destroy(new Error('zaman aşımı')));});}
const retry=async(fn,n=3)=>{let last;for(let i=0;i<n;i++){try{return await fn();}catch(e){last=e;await new Promise(r=>setTimeout(r,3000*(i+1)));}}throw last;};
const mdY=ms=>{const d=new Date(ms+TR);const p=n=>String(n).padStart(2,'0');return `${p(d.getUTCMonth()+1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()}`;};
const ymd=ms=>new Date(ms+TR).toISOString().slice(0,10);
/** REHBER_KAPALI=digiturk,dsmart: deneme için kaynağı okunamıyor sayar (GitHub'daki 403 durumunu yerelde görmek için). */
const KAPALI=(process.env.REHBER_KAPALI||'').split(',').filter(Boolean);
async function main(){
 const now=Date.now();const status={v:1,built:now,sources:[]};const sources=[];
 const window0=trDayStart(now)-KEEP_BACK,window1=trDayStart(now)+DAYS_AHEAD*DAY;const inWindow=list=>list.filter(p=>p.start>=window0&&p.start<window1);
 const days=[...Array(DAYS_AHEAD)].map((_,i)=>trDayStart(now,i));const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 // 0) KANALLARIN KENDİ SİTELERİ: en yüksek öncelik. Her site ayrı denenir; biri okunamazsa diğerleri ve platformlar devam eder.
 {const channels=[];const sites={};const errors=[];
  const site=async(name,label,load)=>{try{const list=inWindow(await load());if(!list.length)throw new Error('program bulunamadı (sayfa yapısı değişmiş olabilir)');channels.push({name,programmes:list});sites[label]=list.length;}
   catch(e){sites[label]=0;errors.push(label+': '+String(e.message||e).slice(0,80));console.log('Kanal sitesi',label,'HATA',e.message);}};
  await site('Star','star',async()=>{const r=[];for(const d of days){try{r.push(JSON.parse(await retry(()=>get('https://www.startv.com.tr/api/schedule?date='+ymd(d)))));}catch(e){console.log('Star',ymd(d),'HATA',e.message);}await sleep(300);}return parseStar(r);});
  await site('ATV','atv',async()=>{const all=[];for(const d of days){const t=new Date(d+TR);const dt=`${t.getUTCDate()}.${t.getUTCMonth()+1}.${t.getUTCFullYear()} 12:00:00`;
   try{const j=JSON.parse(await retry(()=>get('https://www.atv.com.tr/streaming/jsondatehtml?dt='+encodeURIComponent(dt)+'&isajax=true',{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'})));all.push(...parseAtv(j.html||'',d));}catch(e){console.log('ATV',ymd(d),'HATA',e.message);}await sleep(300);}return chain(all);});
  await site('KANAL D','kanald',async()=>{const all=[];for(const d of days){try{all.push(...parseKanalD(await retry(()=>get('https://www.kanald.com.tr/yayin-akisi/'+ymd(d)))));}catch(e){console.log('Kanal D',ymd(d),'HATA',e.message);}await sleep(300);}return chain(all);});
  await site('Kanal 7','kanal7',async()=>chain(parseKanal7(await retry(()=>get('https://www.kanal7.com/yayin-akisi')))));
  await site('Beyaz TV','beyaztv',async()=>{const all=[];for(const g of ['pazartesi','sali','carsamba','persembe','cuma','cumartesi','pazar']){try{all.push(...parseBeyaz(await retry(()=>get('https://beyaztv.com.tr/yayin-akisi/'+g+'/'))));}catch(e){console.log('Beyaz TV',g,'HATA',e.message);}await sleep(300);}return chain(all);});
  await site('TRT 1','trt1',async()=>parseTrt1(await retry(()=>get('https://www.trt1.com.tr/yayin-akisi'))));
  sources.push({source:'kanal',channels});
  status.sources.push({name:'kanal',days:channels.length?DAYS_AHEAD:0,channels:channels.length,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),sites,...(errors.length?{error:errors.join(' | ').slice(0,300)}:{})});}
 // 1) Digiturk (beIN kanalları, ulusal kanallar, haber, çocuk, belgesel)
 {const channels=[];let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{if(KAPALI.includes('digiturk'))throw new Error('deneme: kapalı');const html=await retry(()=>get('https://www.digiturk.com.tr/Ajax/GetTvGuideFromDigiturk?Day='+encodeURIComponent(mdY(day)),{'X-Requested-With':'XMLHttpRequest','Referer':'https://www.digiturk.com.tr/yayin-akisi'}));
    const parsed=parseDigiturk(html,day);if(!parsed.length)throw new Error('sayfa okundu ama kanal bulunamadı (sayfa yapısı değişmiş olabilir)');channels.push(...parsed);days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Digiturk',ymd(day),'HATA',err);}}
  sources.push({source:'digiturk',channels});status.sources.push({name:'digiturk',days,channels:new Set(channels.map(c=>c.name)).size,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 1b) beIN SPORTS'un kendi sitesi (Digiturk okunamadığında beIN 1–4 ve HABER'in tam günü). Canlı / bant işareti Spor Ekranı'ndan sonra konur.
 const bein=[];const beinHafta=[];
 {let err='';for(const [name,slug] of BEIN){const all=[];
   // Haftanın bütün günleri: geçen günler yalnız "bu maç daha önce yayınlandı mı" (BANT) bilgisi için okunur.
   for(const gun of WEEKDAYS){try{all.push(...parseBein(await retry(()=>get(`https://beinsports.com.tr/yayin-akisi/${slug}/${gun}`),2)));}catch(e){err=String(e.message||e).slice(0,120);console.log('beIN sitesi',slug,gun,'HATA',err);}await sleep(400);}
   beinHafta.push(...all);const list=inWindow(beinProgrammes(all));if(list.length)bein.push({name,programmes:list});}
  if(!bein.length&&!err)err='program bulunamadı (sayfa yapısı değişmiş olabilir)';
  sources.push({source:'bein',channels:bein});status.sources.push({name:'bein',days:bein.length?DAYS_AHEAD:0,channels:bein.length,programmes:bein.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 2) D-Smart (Spor Smart, Sinema TV, Eurosport ve Digiturk'te olmayan diğer kanallar)
 {const channels=[];let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{if(KAPALI.includes('dsmart'))throw new Error('deneme: kapalı');const text=await retry(()=>get(`https://www.dsmart.com.tr/api/v1/public/epg/schedules?page=1&limit=500&day=${ymd(day)}`));
    const parsed=parseDsmart(JSON.parse(text),day);if(!parsed.length)throw new Error('veri okundu ama kanal bulunamadı');channels.push(...parsed);days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('D-Smart',ymd(day),'HATA',err);}}
  sources.push({source:'dsmart',channels});status.sources.push({name:'dsmart',days,channels:new Set(channels.map(c=>c.name)).size,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 2b) Hürriyet TV Rehberi: ulusal / haber / belgesel / çocuk kanallarının bu haftası (spor kanalları alınmaz, parseHurriyet'e bak).
 //     Platformların genel adlarını ("Dizi") düzeltir ve boşlukları doldurur.
 {const channels=[];let err='';
  for(const [p,name] of HURRIYET){
   try{const list=inWindow(chain(parseHurriyet(await retry(()=>get(`https://www.hurriyet.com.tr/tv-rehberi/yayin-akisi/${p}/`)))));if(list.length)channels.push({name,programmes:list});else console.log('Hürriyet',p,'program yok');}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Hürriyet',p,'HATA',err);}
   await sleep(300);}
  sources.push({source:'hurriyet',channels});status.sources.push({name:'hurriyet',days:channels.length?1:0,channels:channels.length,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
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
 // 4) Türksat Kablo: bugün + 2 gün. Sunucu ara sertifikasını göndermiyor; sertifika/turksat-ara.pem (herkese açık GlobalSign ara
 //    sertifikası) yalnız bu adres için eklenir, doğrulama AÇIK kalır.
 {const channels=[];let err='';let ok=0;const ca=[...tls.rootCertificates,fs.readFileSync(path.join(__dirname,'sertifika','turksat-ara.pem'),'utf8')];
  for(const d of days.slice(0,3)){const dd=String(new Date(d+TR).getUTCDate()).padStart(2,'0');
   try{let lm='';const body=await retry(()=>get(`https://www.turksatkablo.com.tr/userUpload/EPG/${dd}.json`,{},0,{ca,headers:h=>{lm=h['last-modified'];}}),2);
    if(!kabloFresh(lm,d)){console.log('Türksat Kablo',ymd(d),'dosyası henüz yenilenmemiş, alınmadı:',lm);continue;}
    const parsed=parseKablo(JSON.parse(body.replace(/^\uFEFF/,'')),d);if(!parsed.length)throw new Error('veri okundu ama kanal bulunamadı');channels.push(...parsed);ok++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Türksat Kablo',ymd(d),'HATA',err);}
   await sleep(400);}
  sources.push({source:'kablo',channels});status.sources.push({name:'kablo',days:ok,channels:new Set(channels.map(c=>c.name)).size,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 5) Tivibu (Türk Telekom): bütün kanal türleri (ulusal, haber, spor, sinema…) — yalnız bugünün akışı
 {const channels=[];const seen=new Set();let err='';
  for(const tur of TIVIBU){try{const list=parseTivibu(await retry(()=>get('https://www.tivibu.com.tr/canli-tv/'+tur),2),trDayStart(now),Date.now());if(!list.length)console.log('Tivibu',tur,'program yok');
    for(const c of list)if(!seen.has(aliasKey(c.name))){seen.add(aliasKey(c.name));channels.push(c);}}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Tivibu',tur,'HATA',err);}await sleep(400);}
  if(!channels.length&&!err)err='sayfa okundu ama program bulunamadı (sayfa yapısı değişmiş olabilir)';
  sources.push({source:'tivibu',channels});status.sources.push({name:'tivibu',days:channels.length?1:0,channels:channels.length,programmes:channels.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 // 6) Spor Ekranı: etkinlik → kanal listesi (yalnız yayıncı akışı olmayan kanallar + dolgu satırlarının yerine). En düşük öncelik.
 const events=[];
 {let err='';let days=0;
  for(let i=0;i<DAYS_AHEAD;i++){const day=trDayStart(now,i);
   try{const parsed=parseSporekrani(await retry(()=>get('https://www.sporekrani.com/home/day/'+ymd(day))),day);if(!parsed.length)throw new Error('sayfa okundu ama etkinlik bulunamadı');
    for(const c of parsed){const have=events.find(x=>x.name===c.name);if(have)have.programmes.push(...c.programmes);else events.push(c);}days++;}
   catch(e){err=String(e.message||e).slice(0,120);console.log('Spor Ekranı',ymd(day),'HATA',err);}
   await new Promise(r=>setTimeout(r,600));}
  sources.push({source:'sporekrani',channels:events});status.sources.push({name:'sporekrani',days,channels:events.length,programmes:events.reduce((n,c)=>n+c.programmes.length,0),...(err?{error:err}:{})});}
 if(!status.sources.some(s=>s.days>0)){console.log('Hiçbir kaynak okunamadı; önceki dosya korunuyor.');process.exitCode=2;return;}
 markLive(bein,events,now,beinHafta);
 const merged=mergeSources(sources);status.gapFilled=merged.reduce((n,c)=>n+(c.filled||0),0);status.genericRefined=merged.reduce((n,c)=>n+(c.refined||0),0);
 const shifted=merged.filter(c=>c.shifted).map(c=>`${c.names[0]} ${c.shifted>0?'+':''}${c.shifted} sa`);if(shifted.length){status.timeShifted=shifted;console.log('saat sağlaması (kanal sitesi kaydırıldı):',shifted.join(', '));}
 status.overlaid=overlayEvents(merged,events);
 markEventOnly(merged);
 // Önceki derlemeyle tamamla: son 2 günün geçmişi korunur; bu çalışmada okunamayan kaynağın kanalları eski verisiyle kalır.
 const prevFile=process.env.REHBER_ONCEKI||path.join(OUT,'rehber-tr.xml.gz');let kept=0,revived=0;
 try{if(fs.existsSync(prevFile)){const r=withPrevious(merged,gunzipSync(fs.readFileSync(prevFile)).toString('utf8'),now,trDayStart(now)-KEEP_BACK,trDayStart(now)+DAYS_AHEAD*DAY);kept=r.kept;revived=r.revived;}}
 catch(e){console.log('Önceki dosya okunamadı (geçmiş korunmadı):',e.message);}
 const text=toXmltv(merged,now);fs.mkdirSync(OUT,{recursive:true});
 fs.writeFileSync(path.join(OUT,'rehber-tr.xml.gz'),gzipSync(Buffer.from(text,'utf8'),{level:9}));
 status.channels=merged.length;status.programmes=merged.reduce((n,c)=>n+c.programmes.length,0);status.keptFromPrevious=kept;status.revivedChannels=revived;status.bySource=Object.fromEntries(['kanal','digiturk','bein','dsmart','hurriyet','tvplus','kablo','tivibu','sporekrani','onceki'].map(s=>[s,merged.filter(c=>c.source===s).length]));
 fs.writeFileSync(path.join(OUT,'rehber-durum.json'),JSON.stringify(status)+'\n');
 console.log('boşluk doldurma:',status.gapFilled,'program başka kaynaktan eklendi');
 console.log('rehber:',merged.length,'kanal,',status.programmes,'program,',(text.length/1e6).toFixed(2),'MB →',(fs.statSync(path.join(OUT,'rehber-tr.xml.gz')).size/1024).toFixed(0),'KB · önceki derlemeden korunan:',kept);
 console.log(JSON.stringify(status.sources));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1);});
