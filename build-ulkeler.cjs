// Kotak TV ÜLKE REHBERLERİ (16.12.2026). Sağlayıcıdaki yabancı kanalların HEPSİ (yalnız spor değil): her ülke için ayrı bir XMLTV
// dosyası (ulke-uk.xml.gz …) ve bunların dizini (ulkeler.json). Uygulama yalnız listesinde bulunan ülkelerin dosyasını indirir;
// böylece rehber büyürken telefon / TV yorulmaz ve yeni ülke eklemek için uygulamayı güncellemek gerekmez (dizin sunucudan okunur).
//
// GÜVENİLİRLİK
//  · Her ülke iki BAĞIMSIZ kaynaktan derlenir: epgshare01 (asıl) ve iptv-epg.org (yedek + sağlama). Biri düşerse öteki yeter.
//  · Asıl kaynağın boş saatleri yedekten dolar; asılda hiç olmayan kanal yedekten gelir.
//  · SAAT SAĞLAMASI: aynı kanal iki kaynakta da varsa aynı adlı programların saatleri karşılaştırılır (crossCheck). Sonuç durum
//    dosyasına yazılır. Kaynağın bir saat dilimi öbeği toptan kaymışsa düzeltilir (lib/saat.cjs fixZones); tek tek kayan kanal
//    "kuşkulu" sayılır ve yedeğiyle KARIŞTIRILMAZ. Aynı kaynakta kanalın iki kopyası varsa öteki kaynağa uyan kopya seçilir.
//  · YAYIN KAPISI (gate): yeni dosyada şu an programı olan kanal sayısı öncekinin %60'ının altına düşerse o ülkenin ESKİ dosyası
//    yerinde kalır (kaynak yarım gelmiş demektir). Eski dosya da bitmişse ülke dizinde "bayat" işaretlenir.
// Anahtar, hesap ya da IPTV sağlayıcı verisi YOKTUR; yalnız herkese açık yayın akışları okunur.
const {gzipSync,gunzipSync,createGunzip}=require('node:zlib');const fs=require('node:fs');const path=require('node:path');const https=require('node:https');const readline=require('node:readline');
const {aliasKey,decode,xmltvTime,fillGaps}=require('./build-rehber.cjs');const {t14,PLACEHOLDER}=require('./build-spor-dunya.cjs');const {crossCheck,fixZones,agreement,zoneOf}=require('./lib/saat.cjs');
const OUT=process.env.ULKE_CIKTI||path.join(__dirname,'cikti-ulkeler');const ONCEKI=process.env.ULKE_ONCEKI||path.join(__dirname,'onceki-ulkeler');
const H=3600000,MIN=60000;const BACK=6*H,AHEAD=72*H,DESC=120;
const E=f=>({ad:'epgshare01 '+f,url:`https://epgshare01.online/epgshare01/epg_ripper_${f}.xml.gz`});
const I=c=>({ad:'iptv-epg '+c,url:`https://iptv-epg.org/files/epg-${c}.xml.gz`,prefix:{gb:'UK',ba:'BH'}[c]||c.toUpperCase()});
/** HAKEM: iki kaynak toptan çelişirse hangisinin doğru olduğunu söyleyen komşu ülke dosyası (ortak kanallar üzerinden). Yalnız gerekince iner. */
const HAKEM={de:'ch',ch:'de',fr:'ch',be:'fr',nl:'be',lu:'fr',es:'pt',pt:'es',it:'ch',hr:'rs',rs:'hr',ba:'rs',ro:'hu',hu:'ro',bg:'mk',pl:'cz',cz:'pl',se:'dk',no:'dk',dk:'se',fi:'se',lt:'lv',lv:'lt',mt:'it',gr:'bg'};
/**
 * Ülke → önekler (sağlayıcının kanal adında / grupta yazdığı kısaltmalar), gruplar (öneksiz kanallar için grup adındaki sözcükler)
 * ve kaynaklar (öncelik sırasıyla). Önek ve grup bilgisi ulkeler.json'a yazılır: uygulama kanalın ülkesini buradan bulur.
 */
/** Birden çok ülkeyi toplayan grup adı ("EX-YU", "Balkan"): sırayla Sırbistan, Hırvatistan, Bosna… denenir. */
const EXYU=['exyu','ex yu','balkan','yugo'];
const ULKELER=[
 {cc:'uk',ad:'İngiltere',onek:['UK','GB','EN'],grup:['united kingdom','english','ingiltere','ingiliz'],kaynak:[E('UK1'),I('gb')]},
 {cc:'ie',ad:'İrlanda',onek:['IE','IRL'],grup:['ireland','irlanda'],kaynak:[E('IE1')]},
 {cc:'de',ad:'Almanya / Avusturya',onek:['DE','GER','AT'],grup:['deutsch','german','almanya','osterreich','avusturya','unterhaltung'],kaynak:[E('DE1'),E('AT1'),I('de'),I('at')]},
 {cc:'fr',ad:'Fransa',onek:['FR'],grup:['france','french','fransa','fransiz'],kaynak:[E('FR1'),I('fr')]},
 {cc:'es',ad:'İspanya',onek:['ES','ESP'],grup:['espanol','espana','spain','spanish','ispanya'],kaynak:[E('ES1'),I('es')]},
 {cc:'it',ad:'İtalya',onek:['IT','ITA'],grup:['italia','italy','italya'],kaynak:[E('IT1'),I('it')]},
 {cc:'nl',ad:'Hollanda',onek:['NL'],grup:['dutch','netherland','nederland','hollanda'],kaynak:[E('NL1'),I('nl')]},
 {cc:'be',ad:'Belçika',onek:['BE'],grup:['belgi','belcika'],kaynak:[E('BE2'),I('be')]},
 {cc:'gr',ad:'Yunanistan / Kıbrıs',onek:['GR','CY'],grup:['greece','greek','yunan','hellas'],kaynak:[E('GR1'),I('gr'),E('CY1')]},
 {cc:'al',ad:'Arnavutluk / Kosova',onek:['AL','ALB','XK'],grup:['albania','shqip','arnavut','kosov'],kaynak:[E('AL1'),I('al')]},
 {cc:'rs',ad:'Sırbistan',onek:['SRB','RS','SR'],grup:['serbia','srbija','sirbistan',...EXYU],kaynak:[E('RS1'),I('rs')]},
 {cc:'hr',ad:'Hırvatistan',onek:['HR','CRO'],grup:['croatia','hrvat','hirvat',...EXYU],kaynak:[I('hr'),E('HR1')]},
 {cc:'ba',ad:'Bosna Hersek',onek:['BA','BIH','BOS'],grup:['bosna','bosnia',...EXYU],kaynak:[E('BA1'),E('SPORTKLUB1'),I('ba')]},
 {cc:'ro',ad:'Romanya',onek:['RO','ROM'],grup:['romania','romanya'],kaynak:[E('RO1'),E('RO2'),I('ro')]},
 {cc:'bg',ad:'Bulgaristan',onek:['BG','BUL'],grup:['bulgaria','bulgar'],kaynak:[E('BG1'),I('bg')]},
 // 16.12.2026 kullanıcı: "tüm IPTV sağlayıcılarının ortak yayınladığı kanallar Avrupa ülkeleri, Avrupa'yı baz alalım". Kapsam tek bir
 // sağlayıcının listesi değil, kaynağı olan BÜTÜN Avrupa ülkeleridir (Estonya, Moldova: iki kaynakta da dosya yok).
 {cc:'pl',ad:'Polonya',onek:['PL','POL'],grup:['poland','polska','polonya','polish'],kaynak:[E('PL1'),I('pl')]},
 {cc:'pt',ad:'Portekiz',onek:['PT','POR'],grup:['portugal','portekiz','portugues'],kaynak:[E('PT1'),I('pt')]},
 {cc:'cz',ad:'Çekya',onek:['CZ','CZE'],grup:['czech','cesk','cekya','ceska'],kaynak:[E('CZ1'),I('cz')]},
 {cc:'sk',ad:'Slovakya',onek:['SK','SVK'],grup:['slovak'],kaynak:[E('SK1')]},
 {cc:'hu',ad:'Macaristan',onek:['HU','HUN'],grup:['hungar','magyar','macar'],kaynak:[E('HU1'),I('hu')]},
 {cc:'ch',ad:'İsviçre',onek:['CH','SUI','SWI'],grup:['swiss','switzerland','schweiz','suisse','isvicre'],kaynak:[E('CH1'),I('ch')]},
 {cc:'lu',ad:'Lüksemburg',onek:['LU','LUX'],grup:['luxemb','luksemb'],kaynak:[E('LU1'),I('lu')]},
 {cc:'se',ad:'İsveç',onek:['SE','SWE'],grup:['sweden','sverige','isvec','swedish'],kaynak:[E('SE1'),I('se')]},
 {cc:'no',ad:'Norveç',onek:['NO','NOR'],grup:['norway','norge','norvec'],kaynak:[{...E('NO1'),atla:/\((?:DK|SE|FI),/},I('no')]},
 {cc:'dk',ad:'Danimarka',onek:['DK','DEN'],grup:['denmark','danmark','danimarka','danish'],kaynak:[E('DK1'),I('dk')]},
 {cc:'fi',ad:'Finlandiya',onek:['FI','FIN'],grup:['finland','suomi'],kaynak:[E('FI1'),I('fi')]},
 {cc:'is',ad:'İzlanda',onek:['ISL'],grup:['iceland','izlanda'],kaynak:[I('is')]},
 {cc:'si',ad:'Slovenya',onek:['SI','SLO','SVN'],grup:['sloven',...EXYU],kaynak:[I('si')]},
 {cc:'mk',ad:'Kuzey Makedonya',onek:['MK','MKD'],grup:['macedonia','makedonya',...EXYU],kaynak:[I('mk')]},
 {cc:'me',ad:'Karadağ',onek:['ME','MNE'],grup:['montenegro','crna gora','karadag',...EXYU],kaynak:[I('me')]},
 {cc:'lt',ad:'Litvanya',onek:['LT','LTU'],grup:['lithuan','lietuv','litvan'],kaynak:[E('LT1'),I('lt')]},
 {cc:'lv',ad:'Letonya',onek:['LV','LAT'],grup:['latvi','letonya'],kaynak:[E('LV1'),I('lv')]},
 {cc:'mt',ad:'Malta',onek:['MT','MLT'],grup:['malta'],kaynak:[E('MT1'),I('mt')]},
 {cc:'ua',ad:'Ukrayna',onek:['UA','UKR'],grup:['ukrain','ukrayna'],kaynak:[E('UA1'),I('ua')]},
 {cc:'ru',ad:'Rusya',onek:['RU','RUS'],grup:['russia','rusya','russian'],kaynak:[I('ru')]},
 {cc:'by',ad:'Belarus',onek:['BY','BLR'],grup:['belarus'],kaynak:[I('by')]},
 // Azerbaycan: ülke dosyası hiçbir kaynakta yok; iptvx.one'ın genel dosyasından yalnız bu kanallar süzülür.
 {cc:'az',ad:'Azerbaycan',onek:['AZ','AZE'],grup:['azerbaycan','azerbeycan','azerbaijan','azeri'],kaynak:[{ad:'iptvx az',url:'https://iptvx.one/epg/epg_noarch.xml.gz',akis:true,
   kanal:/^(?:az\s?tv(?: ?[12])?|az\s?tv idman|ictimai(?: tv)?|idman(?: tv)?(?: az.*)?|medeniyyet(?: tv)?|mədəniyyət(?: tv)?|cbc|cbc sport|arb(?: .*)?|xezer(?: tv)?|xəzər(?: tv)?|khazar tv|space tv|atv azad|azad(?: azerbaijan)? tv|real tv|baku tv|kepez tv|dunya tv az)(?: hd)?$/i}]},
];

// ---------------------------------------------------------------- kanal adları
const GR={'Α':'A','Β':'B','Γ':'G','Δ':'D','Ε':'E','Ζ':'Z','Η':'I','Θ':'TH','Ι':'I','Κ':'K','Λ':'L','Μ':'M','Ν':'N','Ξ':'X','Ο':'O','Π':'P','Ρ':'R','Σ':'S','Τ':'T','Υ':'Y','Φ':'F','Χ':'CH','Ψ':'PS','Ω':'O'};
const DIGER={'Ə':'E','Đ':'D','Ł':'L','Ø':'O'};
const CY={'А':'A','Б':'B','В':'V','Г':'G','Д':'D','Е':'E','Ж':'ZH','З':'Z','И':'I','Й':'Y','К':'K','Л':'L','М':'M','Н':'N','О':'O','П':'P','Р':'R','С':'S','Т':'T','У':'U','Ф':'F','Х':'H','Ц':'TS','Ч':'CH','Ш':'SH','Щ':'SHT','Ъ':'A','Ы':'Y','Ь':'','Э':'E','Ю':'YU','Я':'YA','Ј':'J','Љ':'LJ','Њ':'NJ','Ћ':'C','Ђ':'DJ','Џ':'DZ'};
/**
 * Aynı sözcükte karışmış alfabeler: kaynaklar "ΕΡΤ1"i Latin P ile ("ΕPΤ1"), "HD"yi Yunanca Η ile yazabiliyor; gözle aynı görünür, anahtar
 * "ept1" ve "skaiid" olurdu (16.12.2026). İçinde Yunan / Kiril harfi olan sözcükteki Latin benzerler o alfabeye çevrilir.
 */
const BENZER_GR={A:'Α',B:'Β',E:'Ε',Z:'Ζ',H:'Η',I:'Ι',K:'Κ',M:'Μ',N:'Ν',O:'Ο',P:'Ρ',T:'Τ',Y:'Υ',X:'Χ'},BENZER_CY={A:'А',B:'В',E:'Е',K:'К',M:'М',H:'Н',O:'О',P:'Р',C:'С',T:'Т',Y:'У',X:'Х'};
const tekAlfabe=s=>String(s).replace(/(?<![\p{L}])[ΗН]D(?![\p{L}])/gu,'HD').replace(/[\p{L}\d]+/gu,w=>{const b=/[Α-Ω]/.test(w)?BENZER_GR:/[А-Я]/.test(w)?BENZER_CY:null;return b&&!/[a-zа-яα-ω]/.test(w)?w.replace(/[A-Z]/g,c=>b[c]||c):w;});
/** Yunan ve Kiril harflerini Latin yapar ("ΕΡΤ1" → "ERT1", "БНТ 1" → "BNT 1"): kanal anahtarı yalnız a-z ve rakam tutar, yoksa ad "1" kalırdı. */
const latin=s=>[...String(s).normalize('NFD').replace(/[̀-ͯ]/g,'')].map(ch=>{const u=ch.toUpperCase();const v=GR[u]??CY[u]??DIGER[u];return v===undefined?ch:v;}).join('').normalize('NFC');
/** Kaynağın eklediği süsler atılır: "UK - ", "(RS)", "(HD)/", "Kanal HD", bitişik "Novacinema4HD". */
function cleanName(n,prefix){
 let s=tekAlfabe(decode(n)).replace(/[\/\s]+$/,'');if(prefix)s=s.replace(new RegExp('^'+prefix+'\\s+-\\s+'),'');
 s=s.replace(/\[[^\]]{1,12}\]/g,' ').replace(/(?:\s+(?:Norway|Nordics|UK|US|Qatar|China|France|Germany|Sweden|Spain|Italy))?(?:\s+\([A-Za-z]{4,}\))?\s+\([A-Z]{2},[A-Za-z-]+\)$/,'').replace(/^SK\s(\d{1,2})\b.*\((?:HR|Portals?)\).*$/,'Sport Klub $1').replace(/\s+(?:\(DAI-FTA\)|DAI TEST|LT)$/,'').replace(/\((?:BIH|BiH|BH|RS|HR|SI|MK|ME|HD|FHD|SD|ARD|Logo VOD)\)\/?/g,' ').replace(/\bU\s?(?:and|&)\s?(?=\S)/,'').replace(/\s+/g,' ').trim();
 return s.replace(/\s+(?:F|U)?HD$/i,'').replace(/([A-Za-z]*\d|[a-z]{3})(?:F|U)?HD$/,'$1').trim()||s;
}
const keyOf=n=>{const k=aliasKey(latin(n).replace(/\+/g,' plus '));return k;};
/** Anahtar işe yarar mı: en az iki karakter ve en az bir harf ("1", "24" gibi yalın sayılar başka kanalı yakalar). */
const goodKey=k=>k.length>=2&&/[a-z]/.test(k);
/** Aynı kanalın sağlayıcılarda görülen diğer yazılışları (her ülkede geçerli kurallar). */
function variants(name){
 const out=new Set([name]);const add=x=>{x=x.replace(/\s+/g,' ').trim();if(x)out.add(x);};const l=latin(name);add(l);
 for(const n of [...out]){
  if(/^movistar\b/i.test(n))add(n.replace(/^movistar\b/i,'M+'));else if(/^m\+/i.test(n))add(n.replace(/^m\+/i,'Movistar '));
  if(/\S{3}\s?tv$/i.test(n))add(n.replace(/\s?tv$/i,''));
  if(/\bsports\b/i.test(n))add(n.replace(/\bsports\b/ig,'Sport'));else if(/\bsport\b/i.test(n))add(n.replace(/\bsport\b/ig,'Sports'));
  if(/^national geographic(?: channel)?$/i.test(n)){add('National Geographic');add('Nat Geo');add('National Geographic Channel');}
  if(/^national geographic wild$/i.test(n)||/^nat geo wild$/i.test(n)){add('Nat Geo Wild');add('National Geographic Wild');}
  if(/^discovery(?: channel)?$/i.test(n)){add('Discovery');add('Discovery Channel');}
  if(/^(?:sky )?history(?: channel)?$/i.test(n)){add('History');add('History Channel');}
  if(/^investigation discovery$/i.test(n)){add('ID Investigation Discovery');add('Discovery ID');}
 }
 return [...out];
}
/**
 * Ülkeye özel adlar: sağlayıcının yazdığı ad ← kaynaktaki karşılığı (sırayla ilk bulunan). Yalnız kaynakta O ADLA kanal yoksa uygulanır.
 * Bölgesel kanallarda başkent yayını ana kanal sayılır (BBC One → Londra).
 */
const ESLER={
 uk:{'BBC One':['BBC One Lon','BBC One London','BBC One Sth','BBC One South','BBC One E Mid'],'BBC Two':['BBC Two England','BBC Two Eng'],'ITV1':['ITV1 London','ITV London','ITV1 Granada','ITV1 Anglia'],'ITV':['ITV1 London','ITV London','ITV1 Granada','ITV1 Anglia','ITV1'],'Channel 4':['Channel 4 London','Channel 4 Lon'],'BBC News':['BBC News Channel'],'Cartoon Network':['Cartoon Netwrk','Cartoon Net'],'Sky Cinema Premiere':['Sky Premiere','SkyPremiere','Sky Cinema Prem'],'Sky History':['SkyHistory'],'History':['Sky History','SkyHistory'],'Dave':['U Dave'],'Alibi':['U alibi'],'Gold':['U Gold'],'Sky Max':['Sky One'],'Nickelodeon':['Nick']},
 ie:{'RTE 2':['RTE Two','RTE2','RTÉ2','RTÉ Two'],'RTE 1':['RTE One','RTÉ One'],'RTE One':['RTÉ One']},
 de:{'Das Erste':['ARD'],'ARD':['Das Erste'],'RTL II':['RTLZWEI','RTL Zwei','RTL2','RTL 2'],'RTL 2':['RTLZWEI','RTL Zwei'],'ServusTV':['Servus TV Österreich','Servus TV Deutschland'],'Sky Cinema Premieren':['Sky Cinema Premiere'],'BR Fernsehen':['BR','BR Fernsehen Süd','BR Fernsehen Nord'],'SWR':['SWR/SR','SWR Fernsehen','SWR BW'],'SWR Fernsehen':['SWR/SR','SWR BW'],'TNT Serie':['Warner TV Serie'],'TNT Film':['Warner TV Film'],'TNT Comedy':['Warner TV Comedy'],'Pro7':['ProSieben'],'Pro 7':['ProSieben'],'SAT 1':['SAT.1'],'MDR':['MDR Fernsehen','MDR Sachsen'],'NDR':['NDR Fernsehen'],'WDR':['WDR Fernsehen'],'Kabel 1':['kabel eins'],'ORF 1':['ORF1','ORF eins'],'ORF 2':['ORF2','ORF 2 Wien'],'Kinowelt TV':['Kinowelt'],'ntv':['n-tv']},
 fr:{'Canal+ Cinema':['CANAL+CINEMA.S','CANAL+ Cinema(s)','CANAL+CINEMAS'],'Cine+ Premier':['CINE+ OCS','Ciné+ Premier','Cine Plus Premier'],'Cine+ Frisson':['Ciné+ Frisson'],'LCI':['La Chaine Info','LCI - La Chaîne Info'],'National Geographic':['Nat Geo'],'Planete+':['Planète+'],"L'Equipe":["La chaine l'Équipe",'La chaine l’Équipe'],'RMC Decouverte':['RMC Découverte'],'13eme Rue':['13ème Rue','13EME RUE'],'Serie Club':['Série Club']},
 es:{'FDF':['FDF Telecinco','Factoria de Ficcion'],'Clan':['Clan TVE'],'24h':['Canal 24 horas','24 Horas'],'24 Horas':['Canal 24 horas'],'Canal 24h':['Canal 24 horas','24 Horas'],'Historia':['Canal HISTORIA'],'TNT':['Warner TV'],'Canal Hollywood':['Hollywood'],'M+ Estrenos':['Estrenos por M+','M+ Estrenos 1','Movistar Estrenos'],'Fox':['Star Channel'],'Movistar Plus+':['M+ Plus','Movistar Plus'],'Vamos':['M+ Vamos','#Vamos'],'La Sexta':['laSexta']},
 nl:{'Veronica':['Veronica / Disney Jr.','Veronica / Disney XD'],'SBS6':['SBS 6'],'Net5':['Net 5'],'SBS9':['SBS 9']},
 be:{'Een':['VRT 1','VRT1'],'VRT 1':['Een'],'Canvas':['VRT Canvas'],'VRT Canvas':['Canvas'],'Play4':['Vier','Play 4','Play'],'VIER':['Play4','Play 4','Play'],'Play5':['Play 5','Play Fictie','Vijf'],'La Deux':['Tipik'],'Tipik':['La Deux'],'RTL Club':['Club RTL']},
 gr:{'ERT 1':['EPT1','ERT1'],'ERT1':['EPT1'],'ERT2':['EPT2'],'ERT3':['EPT3'],'ERT News':['EPT NEWS'],'Open':['OPEN BEYOND','Open TV'],'Open TV':['OPEN BEYOND'],'Makedonia TV':['Mak TV','MAKEDONIA'],'ANT1':['Antenna','ANTENNA'],'COSMOTE Cinema 1':['COSMOTE CINEMA 1HD']},
 it:{'Eurosport 1':['Eurosport','Eurosport Italia'],'Eurosport 2':['Eurosport 2 Italia']},
 pt:{'BTV':['BTV1','Benfica TV'],'Canal 11':['11']},
 lu:{'RTL Tele Letzebuerg':['RTL Lëtzebuerg'],'RTL Letzebuerg':['RTL Lëtzebuerg']},
 no:{'TV 2':['TV 2 Direkte','TV2 Direkte'],'TV 2 Sport 1':['TV2 Sport 1'],'V Sport 1':['V Sport +','V Sport 1 Norge']},
 lt:{'LRT':['LRT Televizija','LRT TV'],'LRT Plius':['LRT Kultura']},
 mt:{'NET TV':['NET']},
 ua:{'1+1':['1+1 Україна','1+1 Украина','1+1 Марафон'],'Inter':['Інтер','Интер'],'Novyi Kanal':['Новий канал','Новый канал'],'Novy Kanal':['Новий канал','Новый канал'],'STB':['СТБ'],'Setanta Sports':['Setanta Sports Ukraine','Setanta Sports 1']},
 ru:{'Pervyj kanal':['Первый канал'],'Perviy Kanal':['Первый канал'],'Channel One':['Первый канал'],'1 Kanal':['Первый канал'],'Match TV':['МАТЧ!','Матч ТВ'],'TV Tsentr':['ТВЦ','ТВ Центр'],'TV Center':['ТВЦ'],'Pyatyj kanal':['Пятый канал'],'5 Kanal':['Пятый канал'],'Russia 1':['Россия 1'],'Rossija 1':['Россия 1'],'Russia 24':['Россия 24']},
 al:{'TV Klan':['Klan','KLAN'],'Vizion Plus':['Vizion +','Vizion'],'News 24':['News24','NEWS24'],'ABC News':['ABC'],'Junior':['Junior TV'],'RTSH 1':['RTSH1','TVSH']},
 hr:{'HRT 1':['HTV1','HTV 1'],'HRT 2':['HTV2','HTV 2'],'HRT 3':['HTV3','HTV 3'],'HRT 4':['HTV4','HTV 4'],'RTL':['RTL HR','RTL Televizija','RTL Hrvatska'],'RTL 2':['RTL 2 HR','RTL2'],'Pickbox':['Pickbox TV'],'N1':['N1 HR','N1 Hrvatska']},
 rs:{'SK 1':['Sport Klub 1','Sportklub 1'],'SK 2':['Sport Klub 2'],'SK 3':['Sport Klub 3'],'SK 4':['Sport Klub 4'],'SK 5':['Sport Klub 5'],'SK 6':['Sport Klub 6'],'Pink':['TV Pink','Pink TV','RTV Pink'],'Happy':['Happy TV','TV Happy'],'Superstar':['SUPERSTAR TV'],'Star Channel':['STAR Channel','FOX'],'RTS 1':['RTS1'],'N1':['N1 RS','N1 Srbija']},
 ba:{'N1':['N1 BA','N1 BiH','N1 Bosna'],'BHT 1':['BHT1','BHT'],'FTV':['Federalna TV','Federalna'],'RTRS':['RTRS TV'],'OBN':['OBN TV'],'Hayat':['Hayat TV'],'Face TV':['Face'],'SK 1':['Sport Klub 1'],'Sport Klub 1':['Sportklub 1','SK 1']},
 ro:{'Antena 3':['Antena 3 CNN'],'Discovery Channel':['Discovery'],'Realitatea TV':['Realitatea Plus']},
 bg:{'BNT 1':['BNT1'],'BNT 2':['BNT2'],'BNT 3':['BNT3'],'Nova':['NOVA TV','Nova TV'],'Nova TV':['Nova'],'Bulgaria ON AIR':['Balgariya on ear','Balgariya on eyar','BG ON AIR','Bulgaria On Air','България он еър'],'Euronews Bulgaria':['Euronews'],'Diema':['Диема'],'Diema Family':['Диема Фемили'],'7/8 TV':['7/8'],'RING':['RING.BG']},
 az:{'AzTV':['AzTV 1','AZ TV'],'Ictimai TV':['Ictimai'],'Idman TV':['Idman','AzTV Idman','İdman'],'Medeniyyet TV':['Medeniyyet','AzTV 2'],'Xezer TV':['Xəzər TV','Khazar TV']},
};
/** Rehberi olmayacak satırlar: yetişkin kanalları ve kulüp / lig başına açılan etkinlik yuvaları. */
const ATLA=/\b(?:xxx|adult|porn\w*|brazzers|hustler|playboy|penthouse|dorcel|redlight|erox\w*|private tv|venus)\b|hard\b.*holland/i;

// ---------------------------------------------------------------- XMLTV okuma
/** XMLTV metni → [{id, names, programmes}] (pencere içindekiler). prefix: iptv-epg adlarındaki "UK - " eki; o ek yoksa kanal o ülkenin değildir. */
function readXmltv(xml,from,until,src={}){
 const out=new Map();
 for(const m of xml.matchAll(/<channel\s[^>]*?id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/g)){
  const id=decode(m[1]);const raw=[...m[2].matchAll(/<display-name[^>]*>([^<]+)</g)].map(x=>decode(x[1]));
  if(src.prefix&&!raw.some(n=>n.startsWith(src.prefix+' - '))&&/ - /.test(raw[0]||''))continue;
  if(src.kanal&&!raw.some(n=>src.kanal.test(cleanName(n))))continue;
  if(src.atla&&raw.some(n=>src.atla.test(n)))continue;
  if(ATLA.test(id+' '+raw.join(' ')))continue;
  const names=[...new Set([...raw,...(src.prefix||src.kanal?[]:[id.replace(/\.[a-z]{2}$/i,'').replace(/[._]+/g,' ')])].map(n=>cleanName(n,src.prefix)).filter(Boolean))];
  if(names.length)out.set(id,{id,names,programmes:[]});}
 for(const m of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)){const c=out.get(decode((/channel="([^"]+)"/.exec(m[1])||[])[1]));if(!c)continue;addProgramme(c,m[1],m[2],from,until);}
 return finish([...out.values()]);
}
function addProgramme(c,attrs,body,from,until){
 const at=(/start="([^"]+)"/.exec(attrs)||[])[1];const start=t14(at),end=t14((/stop="([^"]+)"/.exec(attrs)||[])[1]);if(!(end>start)||end<from||start>until||end-start>24*H)return;
 const title=decode((/<title[^>]*>([\s\S]*?)<\/title>/.exec(body)||[])[1]).replace(/<!\[CDATA\[|\]\]>/g,'').trim();if(!title||PLACEHOLDER.test(title))return;
 let info=decode((/<desc[^>]*>([\s\S]*?)<\/desc>/.exec(body)||[])[1]).replace(/<!\[CDATA\[|\]\]>/g,'').trim();if(info===title)info='';
 if(c.tz===undefined)c.tz=zoneOf(at);
 c.programmes.push({start,end,title:title.slice(0,160),info:info.length>DESC?info.slice(0,DESC-1).replace(/\s+\S*$/,'')+'…':info,airing:null});
}
/** Sıralar, aynı saatte ikinci kaydı atar, taşan bitişi sonraki programın başında keser. */
function tidyList(list){const s=list.sort((a,b)=>a.start-b.start||a.end-b.end).filter((p,i,a)=>!i||p.start!==a[i-1].start);
 for(let i=0;i<s.length-1;i++)if(s[i].end>s[i+1].start)s[i]={...s[i],end:s[i+1].start};return s.filter(p=>p.end>p.start);}
const finish=list=>{for(const c of list)c.programmes=tidyList(c.programmes);return list.filter(c=>c.programmes.length);};
/** Çok büyük dosya (açılınca ~400 MB): satır satır okunur, yalnız istenen kanallar bellekte tutulur. */
async function readStream(file,from,until,src){
 const out=new Map();let buf='';let mode='';
 const rl=readline.createInterface({input:fs.createReadStream(file).pipe(createGunzip())});
 const done=s=>{if(mode==='c'){const id=decode((/id="([^"]+)"/.exec(s)||[])[1]);const raw=[...s.matchAll(/<display-name[^>]*>([^<]+)</g)].map(x=>decode(x[1]));if(raw.some(n=>src.kanal.test(cleanName(n))))out.set(id,{id,names:[...new Set(raw.map(n=>cleanName(n)))],programmes:[]});}
  else{const m=/<programme\b([^>]*)>([\s\S]*)/.exec(s);const c=m&&out.get(decode((/channel="([^"]+)"/.exec(m[1])||[])[1]));if(c)addProgramme(c,m[1],m[2],from,until);}};
 for await(const line of rl)for(const part of line.split(/(?=<channel\s|<programme\s)|(?<=<\/channel>|<\/programme>)/)){
  if(/^\s*<channel\s/.test(part)){mode='c';buf='';}else if(/^\s*<programme\s/.test(part)){mode='p';buf='';}
  if(!mode)continue;buf+=part+'\n';if(/<\/(?:channel|programme)>\s*$/.test(part)){done(buf);mode='';buf='';}}
 return finish([...out.values()]);
}

// ---------------------------------------------------------------- birleştirme ve sağlama
/**
 * Birleştirmeden önce her kaynak ötekilerle sağlanır: (1) hatalı saat dilimi öbeği düzeltilir, (2) kaynağın içindeki çift kanaldan
 * öteki kaynağa uyanı (yoksa daha çok programı olanı) kalır. Döner: düzeltilen öbekler.
 */
function prepare(lists,hakem){
 const own=c=>c.own||=[...new Set(c.names.map(keyOf).filter(goodKey))];const duzeltme=[];
 const indexes=lists.map(l=>{const m=new Map();for(const c of l.channels)for(const k of own(c)){if(!m.has(k))m.set(k,[]);m.get(k).push(c);}return m;});
 const refs=(i,c)=>{const out=[];indexes.forEach((m,j)=>{if(j!==i)for(const k of own(c))for(const r of m.get(k)||[])if(!out.includes(r))out.push(r);});return out;};
 const bestRef=i=>c=>refs(i,c).map(r=>({r,s:crossCheck(c.programmes,r.programmes).best})).sort((a,b)=>b.s-a.s)[0]?.r;
 // Hakem varsa: her kaynak komşu ülkeyle de ölçülür. Kendisi hakemle uyuşmayan, ÖTEKİ kaynakları hakemle uyuşan kaynak toptan düzeltilir.
 const hIdx=new Map();for(const c of hakem||[])for(const k of own(c))if(!hIdx.has(k))hIdx.set(k,c);
 const hRef=c=>own(c).map(k=>hIdx.get(k)).find(Boolean);const ok=hakem?lists.map(l=>{const a=agreement(l.channels,hRef);return a.n>=5?a.uyan>=0.8*a.n:null;}):lists.map(()=>null);
 lists.forEach((l,i)=>{const hakemli=ok[i]===false&&lists.some((_,j)=>j!==i&&ok[j]===true);const fixed=fixZones(l.channels,bestRef(i),{hakemli});for(const f of fixed)duzeltme.push({kaynak:l.ad,...f});});
 lists.forEach((l,i)=>{const groups=new Map();for(const c of l.channels){const k=own(c)[0];if(!k)continue;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(c);}
  const drop=new Set();for(const g of groups.values()){if(g.length<2)continue;const rank=c=>{const s=Math.max(0,...refs(i,c).map(r=>crossCheck(c.programmes,r.programmes).same));return s*1000+c.programmes.length;};
   const best=g.map(c=>({c,s:rank(c)})).sort((a,b)=>b.s-a.s)[0].c;for(const c of g)if(c!==best)drop.add(c);}
  if(drop.size)l.channels=l.channels.filter(c=>!drop.has(c));});
 return duzeltme;
}
/** Kaynaklar toptan çelişiyor mu (ölçülenlerin %80'inden azı uyumlu)? O zaman komşu ülkenin dosyası hakem olarak indirilir. */
function needsReferee(lists){
 if(lists.length<2)return false;const idx=new Map();for(const c of lists.slice(1).flatMap(l=>l.channels))for(const k of c.names.map(keyOf).filter(goodKey))if(!idx.has(k))idx.set(k,c);
 const a=agreement(lists[0].channels,c=>c.names.map(n=>idx.get(keyOf(n))).find(Boolean));return a.n>=8&&a.uyan<0.8*a.n;
}
/** Kaynakları sırayla birleştirir. Döner: {rows, kuskulu}. rows: {id, source, keys, names, programmes}. */
function mergeCountry(cc,lists,hakem){
 const duzeltme=prepare(lists,hakem);const rows=[];const byKey=new Map();const kuskulu=[];let olculen=0,uyan=0;
 for(const {ad,channels} of lists){
  for(const ch of channels){
   const names=[...new Set(ch.names.flatMap(variants))];const keys=[...new Set(names.map(keyOf).filter(goodKey))];if(!keys.length)continue;
   // Asıl ad önce: türetilmiş kısa ad ("Junior TV" → "Junior") başka bir kanalın asıl adını kapmasın.
   const own=[...new Set(ch.names.map(keyOf).filter(goodKey))];const hit=own.map(k=>byKey.get(k)).find(Boolean);
   if(hit){
    if(hit.source===ad)continue;
    const c=crossCheck(hit.programmes,ch.programmes);if(c.best>=4){olculen++;if(!c.shift)uyan++;else{kuskulu.push(`${hit.names[0]} ${c.shift>0?'+':''}${c.shift} sa (${ad})`);continue;}}
    const f=fillGaps(hit.programmes,ch.programmes);if(f.added){hit.programmes=tidyList(f.programmes);hit.filled=(hit.filled||0)+f.added;}
    for(const k of keys)if(!byKey.has(k)){byKey.set(k,hit);hit.keys.push(k);}
    continue;}
   const row={source:ad,names:[ch.names[0]],keys:[...own],extra:keys.filter(k=>!own.includes(k)),programmes:ch.programmes};rows.push(row);for(const k of own)byKey.set(k,row);
  }
  for(const r of rows)if(r.extra){for(const k of r.extra)if(!byKey.has(k)){byKey.set(k,r);r.keys.push(k);}delete r.extra;}
 }
 for(const [want,cands] of Object.entries(ESLER[cc]||{})){const k=keyOf(want);if(byKey.has(k))continue;const r=cands.map(c=>byKey.get(keyOf(c))).find(Boolean);if(r){byKey.set(k,r);r.keys.push(k);}}
 for(const r of rows)r.id=`${cc}.${r.keys[0]}`;
 return {rows,kuskulu,olculen,uyan,duzeltme};
}
const onAir=(rows,now)=>rows.filter(r=>r.programmes.some(p=>p.start<=now&&now<p.end)).length;
/** Yeni dosya yayınlanabilir mi? Öncekinin şu an yayında görünen kanal sayısının %60'ından azsa hayır (kaynak yarım geldi). */
const gate=(yeni,onceki)=>yeni>=3&&yeni>=0.6*(onceki||0);
const esc=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/** Uygulamanın okuduğu XMLTV. display-name olarak ilk ad (okunur) ve kalan ANAHTARLAR yazılır: uygulama zaten anahtara çevirip karşılaştırır. */
function toXml(cc,rows,now){
 const L=['<?xml version="1.0" encoding="UTF-8"?>',`<tv generator-info-name="Kotak TV ulke rehberi ${cc}" date="${xmltvTime(now)}">`];
 for(const r of rows)L.push(`<channel id="${esc(r.id)}"><display-name>${esc(r.names[0])}</display-name>${r.keys.map(k=>`<display-name>${k}</display-name>`).join('')}</channel>`);
 for(const r of rows)for(const p of r.programmes)L.push(`<programme start="${xmltvTime(p.start)}" stop="${xmltvTime(p.end)}" channel="${esc(r.id)}"><title>${esc(p.title)}</title>${p.info?`<desc>${esc(p.info)}</desc>`:''}</programme>`);
 L.push('</tv>');return L.join('\n')+'\n';
}
module.exports={ULKELER,HAKEM,needsReferee,ESLER,latin,cleanName,keyOf,goodKey,variants,readXmltv,crossCheck,prepare,mergeCountry,gate,onAir,toXml,tidyList};

// ---------------------------------------------------------------- çalıştırma
function download(url,file,depth=0){return new Promise((res,rej)=>{const req=https.get(url,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0'},timeout:180000},r=>{
 if(r.statusCode>=300&&r.statusCode<400&&r.headers.location&&depth<4){r.resume();return res(download(new URL(r.headers.location,url).href,file,depth+1));}
 if(r.statusCode!==200){r.resume();return rej(new Error('HTTP '+r.statusCode));}const w=fs.createWriteStream(file);r.pipe(w);r.on('error',rej);w.on('error',rej);w.on('finish',()=>r.complete?res(file):rej(new Error('dosya yarım geldi')));});req.on('error',rej);req.on('timeout',()=>req.destroy(new Error('zaman aşımı')));});}
async function indir(src,tmp){const file=path.join(tmp,src.ad.replace(/\W+/g,'-')+'.gz');if(process.env.ULKE_KOPYA&&fs.existsSync(file))return file;let last;for(let i=0;i<3;i++){try{return await download(src.url,file);}catch(e){last=e;await new Promise(r=>setTimeout(r,4000*(i+1)));}}throw last;}
async function main(){
 const now=Date.now(),from=now-BACK,until=now+AHEAD;const only=(process.env.ULKE||'').split(',').filter(Boolean);
 const tmp=process.env.ULKE_KOPYA||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ulke-'));fs.mkdirSync(tmp,{recursive:true});fs.mkdirSync(OUT,{recursive:true});
 let eski={};try{eski=JSON.parse(fs.readFileSync(path.join(ONCEKI,'ulkeler.json'),'utf8'));}catch{}
 const dizin={v:1,built:now,ulkeler:[]};let yenilenen=0;
 for(const u of ULKELER){if(only.length&&!only.includes(u.cc))continue;
  const lists=[];const kaynak=[];
  for(const src of u.kaynak){try{const file=await indir(src,tmp);const channels=src.akis?await readStream(file,from,until,src):(b=>readXmltv((b[0]===0x1f?gunzipSync(b):b).toString('utf8'),from,until,src))(fs.readFileSync(file));
    if(!process.env.ULKE_KOPYA)fs.rmSync(file,{force:true});if(!channels.length)throw new Error('dosyada güncel program yok');lists.push({ad:src.ad,channels});kaynak.push({ad:src.ad,kanal:channels.length});}
   catch(e){kaynak.push({ad:src.ad,hata:String(e.message||e).slice(0,100)});console.log(u.cc,src.ad,'HATA',e.message);}}
  let hakem;if(HAKEM[u.cc]&&needsReferee(lists))try{const src=I(HAKEM[u.cc]);const file=await indir(src,tmp);hakem=readXmltv(gunzipSync(fs.readFileSync(file)).toString('utf8'),from,until,src);console.log(u.cc,'kaynaklar çelişiyor; hakem:',src.ad);}catch(e){console.log(u.cc,'hakem okunamadı',e.message);}
  const {rows,kuskulu,olculen,uyan,duzeltme}=mergeCountry(u.cc,lists,hakem);if(olculen>=8&&uyan<0.8*olculen)console.log(`::warning::${u.cc}: kaynaklarin saatleri celisiyor (${uyan}/${olculen})`);const simdi=onAir(rows,now);const ad=`ulke-${u.cc}.xml.gz`;const before=(eski.ulkeler||[]).find(x=>x.cc===u.cc);
  const base={cc:u.cc,ad:u.ad,onek:u.onek,grup:u.grup,dosya:ad};const info={kaynak,saatSaglama:{olculen,uyan,...(duzeltme.length?{duzeltme}:{}),...(kuskulu.length?{kuskulu:kuskulu.slice(0,25)}:{})}};
  if(rows.length&&gate(simdi,before&&before.simdi)){
   const gz=gzipSync(Buffer.from(toXml(u.cc,rows,now),'utf8'),{level:9});fs.writeFileSync(path.join(OUT,ad),gz);yenilenen++;
   dizin.ulkeler.push({...base,at:now,kanal:rows.length,simdi,program:rows.reduce((n,r)=>n+r.programmes.length,0),boyut:gz.length,...info});
  }else if(before&&fs.existsSync(path.join(ONCEKI,ad))){
   fs.copyFileSync(path.join(ONCEKI,ad),path.join(OUT,ad));dizin.ulkeler.push({...before,...base,korundu:`yeni derlemede yayında ${simdi} kanal vardı`,bayat:now-before.at>60*H,...info});
  }else console.log(u.cc,'yayınlanacak veri yok');
  const s=dizin.ulkeler.at(-1);if(s&&s.cc===u.cc)console.log(u.cc.padEnd(3),'kanal',String(s.kanal).padStart(4),'şimdi',String(s.simdi).padStart(4),'program',String(s.program).padStart(6),((s.boyut||0)/1e6).toFixed(2)+' MB','sağlama',uyan+'/'+olculen,kuskulu.length?'kuşkulu '+kuskulu.length:'',duzeltme.map(d=>`DÜZELTİLDİ ${d.kaynak} ${d.tz}: ${d.shift} sa, ${d.kanal} kanal`).join('; '),s.korundu?'ESKİ DOSYA KORUNDU':'');
 }
 fs.writeFileSync(path.join(OUT,'ulkeler.json'),JSON.stringify(dizin)+'\n');if(!process.env.ULKE_KOPYA)fs.rmSync(tmp,{recursive:true,force:true});
 const dusen=dizin.ulkeler.filter(u=>u.korundu);if(dusen.length)console.log('::warning::Eski dosyasi korunan ulkeler: '+dusen.map(u=>u.cc).join(', '));
 if(!yenilenen){console.log('Hiçbir ülke yenilenemedi.');process.exitCode=2;}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1);});
