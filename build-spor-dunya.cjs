// Kotak TV DÜNYA SPOR rehberi (29.11.2026). Sağlayıcıdaki yabancı spor kanallarının (UK, FR, GR, ES, AL, HR, DE, RO, SRB, BG, IE, NL…)
// çoğunda yayın akışı yoktu (telefonda ölçüldü: 667 spor kanalının ~480'i boş, büyük kısmı yabancı). Kaynak: epgshare01 ülke
// dosyaları (herkese açık, ücretsiz XMLTV; maç defteri de bunu kullanır). Telefona her ülkenin büyük dosyasını indirtmek yerine
// burada YALNIZ spor kanalları süzülür ve tek küçük dosya (spor-dunya.xml.gz) yazılır.
// Kanal adları sağlayıcının yazdığı gibi ÜLKE ÖNEKİYLE de yazılır ("SRB Eurosport 1"): uygulama önce önekli anahtara bakar, böylece
// her ülkenin kanalı kendi ülkesinin akışını alır (Sırp Eurosport, Fransız beIN…), ülkeler birbirine karışmaz.
// Anahtar, hesap ya da kullanıcı bilgisi YOKTUR.
const {gzipSync,gunzipSync}=require('node:zlib');const fs=require('node:fs');const path=require('node:path');const https=require('node:https');
const {fold,aliasKey,decode,xmltvTime}=require('./build-rehber.cjs');const {fixZones,zoneOf}=require('./lib/saat.cjs');
const OUT=path.join(__dirname,'cikti');const H=3600000;
/**
 * epgshare01 dosyası → sağlayıcının kullandığı ülke önekleri [, seçenek]. DE: Alman kanalları sağlayıcıda çoğu zaman öneksiz de yazılır.
 * 7.12.2026 akşam (3.12 telefon kaydı: 667 spor kanalının 297'si hâlâ akışsız; ~175'i maç başına açılan etkinlik kanalı, onların
 * sabit akışı hiçbir yerde yok) eklenenler — seçenekte `only`: yalnız bu kimlikler (dosyanın gerisi başka ülkenin / dilin),
 * `clean`: adın sağlayıcının yazışına çevrilmesi:
 *  · CH1, FR önekiyle YALNIZ Fransızca spor kanalları (Automoto, Equidia Live, Infosport+, L'Equipe, Golf+, Canal+ Sport):
 *    FR1 dosyasında bu kanalların programı yok; İsviçre dosyası Fransız yayınının aynısını veriyor.
 *  · SPORTKLUB1, HR önekiyle YALNIZ Hırvat Sport Klub 1–6 ve Golf ("SK 1 HD (HR)" → "Sport Klub 1"). Sırp Sport Klub'ın
 *    programı FARKLI olduğu için SRB kanallarına bağlanmaz (yanlış maç göstermektense akış yok).
 *  · BE2 (Belçika): Voo Sport World vb. NL1'den ÖNCE: Belçika kanalının akışı Belçika dosyasından.
 */
const SK_CLEAN=n=>n.replace(/\((?:Portals?|HR|BIH\/SI)\)/gi,' ').replace(/\s+HR\s*$/i,'').replace(/^\s*SK\b/i,'Sport Klub').replace(/\s+/g,' ').trim();
const COUNTRIES=[['UK1',['UK']],['IE1',['IE','UK']],['DE1',['DE','']],['FR1',['FR']],
 ['CH1',['FR'],{only:/^(?:AUTOMOTO|Equidia\.Live|infosport\+|L'Equipe|GOLF\+|CANAL\+\.Sport(?:\.360)?)\.ch$/i}],
 ['ES1',['ES']],['GR1',['GR']],['AL1',['AL']],['HR1',['HR']],
 ['SPORTKLUB1',['HR'],{only:/^SK\.(?:[1-6]\.|Golf\.)/i,clean:SK_CLEAN}],
 ['RS1',['SRB','RS']],['RO1',['RO']],['BG1',['BG']],['BE2',['BE']],['NL1',['NL','BE']]];
const SPORT=/\bsports?\b|\bspor\b|sportklub|sport ?klub|arena|eurosport|dazn|\bbein\b|sky ?sp|premier sports|eleven|nova ?sport|novasports|digi ?sport|diema|cosmote ?sport|tring ?sport|kujtesa|super ?sport|setanta|canal\+ ?(?:sport|foot)|rmc ?sport|l'?equipe|teledeporte|\bgol\b|movistar ?(?:deportes|laliga|liga|f1|golf|vamos)|laliga|tnt sports|viaplay|tennis|\bgolf\b|racing|\bnba\b|\bnfl\b|\bnhl\b|\bmlb\b|\bufc\b|\bwwe\b|motorsport|automoto|\bf1\b|fight|boxnation|ziggo ?sport|max ?sport|ring ?bg|look ?sport|prima ?sport|pro ?arena|k-?sport|art ?sport|oversport|extreme sports|edge sport|\bkhl\b|sportdigital|magenta ?sport|\bdyn\b|sport1|\bmutv\b|\blfc ?tv\b|chelsea tv|real madrid|barca ?tv|club tv|equidia|automoto|sportska|ziggo|esports|digi ?4k|voo ?sport/i;
/** Program değil, yer tutucu ("açıklanacak"): bu satırlar yazılmaz; yalnız bunlardan oluşan kanal dosyaya girmez. */
const PLACEHOLDER=/^(?:no data|no information|tba|to be announced|wordt aangekondigd|-)$/i;
const NOT_SPORT=/gold\b|premiere\b|cine|film|movie|kids|junior|music|news(?! hd)|shop|xxx|adult|penthouse/i;
/** Bir kanal için yazılacak adlar: kendi adları, kimlikten türeyen ad, "(RS)" gibi eksler atılmış hâli, SPORT/SPORTS ikilisi; her biri ülke önekiyle. */
function namesFor(id,names,prefixes,clean=n=>n){
 const base=new Set();
 // Her kural, o ana kadar türeyen BÜTÜN adlara sırayla uygulanır ("LFCTV HD" → "LFCTV" → "LFC").
 const rules=[
  x=>x.replace(/\s*\b(?:F|U)?HD\b\s*$/i,'').replace(/(\S)(?:F|U)?HD$/,'$1'),        // "… HD", bitişik "Novasportsextra1HD"
  x=>/^movistar\b/i.test(x)?x.replace(/^movistar\b/i,'M+'):/^m\+/i.test(x)?x.replace(/^m\+/i,'Movistar'):x,
  x=>{const m=/^arena premium (\d+)\b(.*)$/i.exec(x);return m?`Arena Sport ${m[1]} PREMIUM${m[2]}`:x;},
  x=>/\S{3}\s?tv$/i.test(x)?x.replace(/\s?tv$/i,''):x,                                // "LFCTV" → "LFC"
  x=>/[a-z]\s1$/i.test(x)?x.replace(/\s1$/,''):x,                                      // "Ziggo Sport 1" = sağlayıcının "Ziggo Sport"u
  x=>/\bsports\b/i.test(x)?x.replace(/\bsports\b/ig,'Sport'):/\bsport\b/i.test(x)?x.replace(/\bsport\b/ig,'Sports'):x,
  // 10.12.2026 telefonda: sağlayıcı "UK: Premiere Sports 1" yazıyor (UK1'de "Premier Sports 1 HD"); aynı kanal.
  x=>/^premier sports?\b/i.test(x)?x.replace(/^premier/i,'Premiere'):x,
 ];
 const variants=n=>{let v=new Set([n]);for(const r of rules)for(const x of [...v])v.add(r(x));return [...v].map(x=>x.replace(/\s+/g,' ').trim()).filter(x=>x.length>=2);};
 const add=n=>{n=clean(decode(n)).replace(/\s*\((?:[A-Z]{2,3}|\d+p)\)\s*/g,' ').replace(/\s+/g,' ').trim();if(n.length<2)return;for(const v of variants(n))base.add(v);};
 for(const n of names)add(n);add(String(id).replace(/\.[a-z]{2,3}$/i,'').replace(/[._]+/g,' '));
 // Aynı anahtara düşen yazılışlardan biri yeter (dosya küçük kalır).
 const out=new Map();for(const n of base)for(const p of prefixes){const name=p?`${p} ${n}`:n;const k=aliasKey(name);if(k.length>=2&&!out.has(k))out.set(k,name);}
 return [...out.values()];
}
const t14=v=>{const m=/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*([+-])(\d\d)(\d\d)/.exec(String(v).trim());if(!m)return NaN;const ms=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]);const off=((+m[8])*60+(+m[9]))*60000;return m[7]==='+'?ms-off:ms+off;};
/** Bir ülke dosyası → spor kanalları {id, names, programmes}. Zaman penceresi: from..until (UTC ms). opts: COUNTRIES'teki seçenek. */
function sportChannels(xml,prefixes,from,until,skipKeys,opts={}){
 const out=new Map();
 for(const m of xml.matchAll(/<channel id="([^"]+)">([\s\S]*?)<\/channel>/g)){const id=decode(m[1]);const names=[...m[2].matchAll(/<display-name[^>]*>([^<]+)</g)].map(n=>decode(n[1]));
  const text=id+' '+names.join(' ');if(opts.only?!opts.only.test(id):(!SPORT.test(text)||NOT_SPORT.test(names[0]||id)))continue;
  const all=namesFor(id,names,prefixes,opts.clean).filter(n=>!skipKeys.has(aliasKey(n)));if(!all.length)continue;out.set(id,{id,names:all,programmes:[]});}
 for(const m of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)){
  const a=m[1];const ch=decode((/channel="([^"]+)"/.exec(a)||[])[1]);const c=out.get(ch);if(!c)continue;
  const at=(/start="([^"]+)"/.exec(a)||[])[1];const start=t14(at),end=t14((/stop="([^"]+)"/.exec(a)||[])[1]);if(!(end>start)||end<from||start>until)continue;if(c.tz===undefined)c.tz=zoneOf(at);
  const title=decode((/<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2])||[])[1]);if(!title||PLACEHOLDER.test(title.trim()))continue;
  const desc=decode((/<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2])||[])[1]).slice(0,160);
  c.programmes.push({start,end,title,info:desc,airing:null});}
 return [...out.values()].filter(c=>c.programmes.length);
}
/**
 * EK kanallar (10.12.2026): epgshare01'de olmayan sabit spor kanalları, iptv-org/epg toplayıcısıyla çekilir (rehber.yml adımı
 * cikti/spor-ek.xml yazar; okunamazsa dosya yoktur ve bu kısım atlanır). spor-ek.channels.xml'deki lang → sağlayıcının ülke öneki.
 * Toplayıcı çıktısında kanal kimliği xmltv_id (yoksa site_id) olabilir: ikisi de kabul edilir.
 */
const EK_PREFIX={es:['ES'],sq:['AL'],fr:['FR'],en:['UK']};
/** Saat dilimi sağlaması için ikinci kaynak (iptv-epg.org): 16.12.2026'da RS1 dosyasında "+0100" kanalların hepsi 1 saat geçti (lib/saat.cjs). */
const SAGLAMA={RS1:'rs',HR1:'hr',RO1:'ro',GR1:'gr',BG1:'bg',FR1:'fr',ES1:'es',DE1:'de',NL1:'nl',UK1:'gb'};
/** list: sportChannels çıktısı; refXml: ikinci kaynağın XMLTV'si. Hatalı saat dilimi öbeğini yerinde düzeltir, düzeltmeleri döndürür. */
function checkZones(list,refXml,prefixes,from,until){
 const strip=n=>aliasKey(n.replace(/^[A-Z]{2,3}\s+(?:-\s+)?/,''));const byKey=new Map();
 for(const c of sportChannels(refXml,prefixes,from,until,new Set()))for(const n of c.names)if(!byKey.has(strip(n)))byKey.set(strip(n),c);
 return fixZones(list,c=>c.names.map(n=>byKey.get(strip(n))).find(Boolean));
}
const escRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function ekGroups(channelsXml){
 const groups=new Map();
 for(const m of channelsXml.matchAll(/<channel\b([^>]*)>([^<]*)<\/channel>/g)){
  const a=m[1];const lang=(/\blang="([^"]+)"/.exec(a)||[])[1];const prefixes=EK_PREFIX[lang];if(!prefixes)continue;
  const ids=[(/\bxmltv_id="([^"]+)"/.exec(a)||[])[1],(/\bsite_id="([^"]+)"/.exec(a)||[])[1]].filter(Boolean).map(decode);
  const k=prefixes.join(',');const g=groups.get(k)||{prefixes,ids:[]};g.ids.push(...ids);groups.set(k,g);
 }
 return [...groups.values()].map(g=>({prefixes:g.prefixes,only:new RegExp(`^(?:${g.ids.map(escRe).join('|')})$`)}));
}
module.exports={namesFor,sportChannels,t14,SPORT,COUNTRIES,SK_CLEAN,PLACEHOLDER,ekGroups,checkZones};

function getBuf(url,depth=0){return new Promise((res,rej)=>{const req=https.get(url,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0'},timeout:180000},r=>{if(r.statusCode>=300&&r.statusCode<400&&r.headers.location&&depth<4){r.resume();return res(getBuf(new URL(r.headers.location,url).href,depth+1));}if(r.statusCode!==200){r.resume();return rej(new Error('HTTP '+r.statusCode));}const c=[];r.on('data',x=>c.push(x));r.on('end',()=>res(Buffer.concat(c)));});req.on('error',rej);req.on('timeout',()=>req.destroy(new Error('zaman aşımı')));});}
async function main(){
 const now=Date.now();const from=now-24*H,until=now+4*24*H;const status={v:1,built:now,countries:[]};
 // Türkiye resmî rehberindeki kanal anahtarları atlanır (öneksiz Alman adı Türk kanalının akışını ezmesin).
 const skip=new Set();try{const x=gunzipSync(fs.readFileSync(path.join(OUT,'rehber-tr.xml.gz'))).toString('utf8');for(const m of x.matchAll(/<display-name[^>]*>([^<]+)</g))skip.add(aliasKey(decode(m[1])));}catch{}
 const channels=[];const seen=new Set();
 for(const [file,prefixes,opts] of COUNTRIES){
  try{const xml=gunzipSync(await getBuf(`https://epgshare01.online/epgshare01/epg_ripper_${file}.xml.gz`)).toString('utf8');
   const list=sportChannels(xml,prefixes,from,until,skip,opts);let added=0;let saat=[];
   if(SAGLAMA[file]&&!opts?.only)try{const b=await getBuf(`https://iptv-epg.org/files/epg-${SAGLAMA[file]}.xml.gz`);saat=checkZones(list,gunzipSync(b).toString('utf8').replace(/(<display-name[^>]*>)[A-Z]{2} - /g,'$1'),[''],from,until);if(saat.length)console.log(file,'saat dilimi düzeltildi',JSON.stringify(saat));}catch(e){console.log(file,'saat sağlaması yapılamadı',e.message);}
   for(const c of list){const names=c.names.filter(n=>!seen.has(aliasKey(n)));if(!names.length)continue;for(const n of names)seen.add(aliasKey(n));channels.push({...c,id:`dunya.${file.toLowerCase()}.${aliasKey(c.names[0])}`,names});added++;}
   status.countries.push({file,channels:added,programmes:list.reduce((n,c)=>n+c.programmes.length,0),...(saat.length?{saatDuzeltme:saat}:{})});}
  catch(e){status.countries.push({file,error:String(e.message||e).slice(0,120)});console.log(file,'HATA',e.message);}
 }
 // EK kanallar (iptv-org/epg çıktısı): ülke dosyalarından SONRA, aynı ad zaten varsa ülke dosyasınınki kalır.
 const ekFile=path.join(OUT,'spor-ek.xml');
 if(fs.existsSync(ekFile)){
  try{const xml=fs.readFileSync(ekFile,'utf8');let added=0,programmes=0;
   for(const g of ekGroups(fs.readFileSync(path.join(__dirname,'spor-ek.channels.xml'),'utf8'))){
    for(const c of sportChannels(xml,g.prefixes,from,until,skip,{only:g.only})){const names=c.names.filter(n=>!seen.has(aliasKey(n)));if(!names.length)continue;
     for(const n of names)seen.add(aliasKey(n));channels.push({...c,id:`dunya.ek.${aliasKey(c.names[0])}`,names});added++;programmes+=c.programmes.length;}
   }
   status.countries.push({file:'EK',channels:added,programmes});}
  catch(e){status.countries.push({file:'EK',error:String(e.message||e).slice(0,120)});console.log('EK HATA',e.message);}
 }else status.countries.push({file:'EK',error:'spor-ek.xml yok (toplayıcı bu kez çalışmadı)'});
 if(!channels.length){console.log('Hiçbir ülke dosyası okunamadı; önceki dosya korunuyor.');process.exitCode=2;return;}
 const lines=['<?xml version="1.0" encoding="UTF-8"?>',`<tv generator-info-name="Kotak TV dunya spor" date="${xmltvTime(now)}">`];const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
 for(const c of channels){lines.push(`<channel id="${esc(c.id)}">`);for(const n of c.names)lines.push(`<display-name>${esc(n)}</display-name>`);lines.push('</channel>');}
 for(const c of channels)for(const p of c.programmes.sort((a,b)=>a.start-b.start))lines.push(`<programme start="${xmltvTime(p.start)}" stop="${xmltvTime(p.end)}" channel="${esc(c.id)}"><title>${esc(p.title)}</title>${p.info?`<desc>${esc(p.info)}</desc>`:''}</programme>`);
 lines.push('</tv>');const text=lines.join('\n')+'\n';fs.mkdirSync(OUT,{recursive:true});
 fs.writeFileSync(path.join(OUT,'spor-dunya.xml.gz'),gzipSync(Buffer.from(text,'utf8'),{level:9}));
 status.channels=channels.length;status.programmes=channels.reduce((n,c)=>n+c.programmes.length,0);fs.writeFileSync(path.join(OUT,'spor-dunya-durum.json'),JSON.stringify(status)+'\n');
 console.log('dünya spor:',channels.length,'kanal,',status.programmes,'program,',(text.length/1e6).toFixed(2),'MB →',(fs.statSync(path.join(OUT,'spor-dunya.xml.gz')).size/1024).toFixed(0),'KB');console.log(JSON.stringify(status.countries));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1);});
