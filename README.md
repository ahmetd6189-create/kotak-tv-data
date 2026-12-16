# Kotak TV maç defteri

`ledger.json`, spor kanallarındaki her maçın **ilk yayın saatini** tutar. Kotak TV bu dosyayla bir maç yayınının
**CANLI** mı yoksa **BANT** (tekrar) mı olduğunu gösterir. Kullanıcı uygulamayı günlerce açmasa da bilgi günceldir.

- Görev (`.github/workflows/ledger.yml`) her 3 saatte bir kendiliğinden çalışır.
- Kaynak yalnız herkese açık, ücretsiz yayın akışlarıdır (epgshare01). Anahtar, şifre ya da IPTV sağlayıcı verisi yoktur.
- Maç adı tanıma kuralı (`lib/match-key.cjs`) Kotak TV uygulamasından üretilir; elle düzenlenmez.

## Trend listesi (`trend.json`)

Son 7 günde Wikipedia'da (Türkçe ağırlıklı, İngilizce de) en çok bakılan **film ve dizi** sayfaları. Kotak TV "Trend Filmler /
Trend Diziler" satırlarını bu gerçek ilgiye göre sıralar; eski yapımlar yine trend sayılmaz.

- Kaynak: Wikimedia sayfa görüntülenme istatistikleri ve Wikidata — ikisi de **CC0** (kamu malı): ücretsiz, ticari kullanım serbest, anahtar yok.
- Görev (`.github/workflows/trend.yml`) günde bir çalışır (`build-trend.cjs`). Kullanıcı ya da katalog bilgisi gönderilmez;
  eşleştirme telefonda yapılır.
- Biçim: `films` / `series` → `{q: Wikidata kimliği, t: adlar, y: yıl, s: 7 günlük ağırlıklı görüntülenme}`.

## Resmî yayın akışı (`rehber` dalı → `rehber-tr.xml.gz`)

Yayıncıların **kendi yayınladığı** yayın akışından derlenen rehber (XMLTV). Kotak TV, bir kanalı bu rehber kapsıyorsa
yalnız onu kullanır: ekranda yazan program, kanalda oynayanın birebir kendisidir (gece saatleri ve CANLI / BANT bilgisi dahil).

- Kaynaklar: Digiturk (beIN kanalları, ulusal kanallar), D-Smart (Spor Smart, Sinema TV…), TV+ (listedeki bütün kanallar: ulusal, haber, spor, çocuk, belgesel; 4.12.2026'dan beri — Digiturk ve D-Smart GitHub sunucusuna HTTP 403 veriyor, ulusal kanalların GitHub'dan okunabilen tam-gün kaynağı TV+). Bir kaynağın boş bıraktığı saat (ör. Digiturk'ün vermediği gece yarısını aşan akşam dizisi), o saatte başlayan programla diğer kaynaktan doldurulur
  ve Tivibu (Tivibu Spor, Tivibu Spor 1–4, Eurosport, FB TV, HT Spor, Fight Network…) — yayıncıların herkese açık
  yayın akışı sayfaları. TV+ ve Tivibu yalnız bugünü verir; geçmiş, önceki derlemeden korunur. Anahtar, hesap, kullanıcı ya da IPTV sağlayıcı verisi yoktur; yalnız program adı, saati ve
  canlı/bant bilgisi alınır.
- Görev (`.github/workflows/rehber.yml`) 3 saatte bir çalışır (`build-rehber.cjs`), sonucu `rehber` dalına **tek kayıt**
  olarak yazar (depo büyümez). `rehber-durum.json`: son derleme zamanı, kaynak başına kanal/program sayısı, hata varsa metni.
- Bugün + 2 gün derlenir; önceki derlemeden son 2 günün geçmişi korunur. Bir kaynak geçici olarak okunamazsa o kaynağın
  kanalları önceki verisiyle kalır. Hiçbir kaynak okunamazsa dosya değişmez ve görev hata verir (GitHub e-posta gönderir).
- Spor Ekranı (sporekrani.com) maç → kanal listesi en düşük öncelikle eklenir: yayıncı akışı olmayan kanallar (tabii Spor 2–7,
  CBC Sport, İdman TV…) ETKINLIK olarak işaretlenir — uygulama bunları kanalın akışının ÜSTÜNE maç olarak yerleştirir, tek kaynak
  yapmaz; yayıncı akışındaki dolgu satırlarının ("beIN Sports Max 2", "Tivibu Spor Tanıtım") yerine de gerçek maç konur.
- Sağlayıcıların farklı yazdığı kanal adları (`beIN SPORTS 2 MAX` = beIN SPORTS MAX 2 gibi) `ALIASES` tablosundadır.
- Testler uygulama deposunda: `tests/resmi-rehber.test.cjs`, `tests/resmi-rehber-dosya.test.cjs`.

### 16.12.2026 genişletmesi

- **beIN'in kendi sitesi**: beIN SPORTS 1–4 ve HABER'in bütün günü. CANLI / BANT yalnız kanıt varsa yazılır: maç Spor Ekranı'nda aynı saatte
  varsa CANLI; aynı maç o hafta daha önce yayınlandıysa, kayıt 50 dakikadan kısaysa ya da bugün / yarın Spor Ekranı'nda yoksa BANT; yoksa işaretsiz.
- **Türksat Kablo**: ulusal, sinema, belgesel, çocuk kanalları. Sunucu eksik sertifika zinciri gönderdiği için ara sertifika
  `sertifika/turksat-ara.pem` yalnız bu adres için kullanılır (sertifika denetimi kapatılmaz). Bayat dosya alınmaz.
- **Tivibu'nun 11 kategorisinin tamamı** okunur (önceden yalnız spor).
- Aynı kanalın farklı yazımları birleşir ("KRT" = "KRT TV"); aynı kaynağın iki ayrı kanalı birleşmez.
- Sıra: kanalın kendi sitesi > Digiturk > beIN > D-Smart > Hürriyet > TV+ > Türksat Kablo > Tivibu > Spor Ekranı.
- `REHBER_KAPALI=digiturk,dsmart` ile bir kaynak kapatılıp sonuç denenebilir.

## Avrupa ülke rehberleri (`ulkeler` dalı → `ulkeler.json` + `ulke-<kod>.xml.gz`)

Avrupa ülkelerinin **bütün** kanallarının yayın akışı (yalnız spor değil). Görev `.github/workflows/ulkeler.yml` günde iki kez
`build-ulkeler.cjs`'yi çalıştırır. Uygulama `ulkeler.json`'u okur, listesinde kanalı olan ülkelerin dosyasını indirir.

- Kaynaklar: epgshare01 ve iptv-epg.org; çoğu ülkede ikisi birlikte okunur, boş saatler diğerinden dolar. Azerbaycan: iptvx.one.
  Anahtar, hesap ya da IPTV sağlayıcı verisi yoktur.
- **Saat sağlaması** (`lib/saat.cjs`): iki kaynakta da olan kanalların program saatleri karşılaştırılır. Kaynağın bir dilimi ya da tamamı
  kaymışsa düzeltilir; hangisinin yanlış olduğuna komşu ülkenin dosyası (HAKEM) karar verir. Çelişen kanal doldurmada kullanılmaz.
- **Yayın kapısı**: yarım gelen ülkenin eski dosyası korunur (`korundu`, `bayat` alanları). Hiçbiri yenilenemezse görev hata verir.
- Yeni ülke: `ULKELER` tablosuna satır (önek, grup sözcükleri, kaynak). Uygulamayı güncellemek gerekmez.
- Veri bulunamayan ülkeler (16.12.2026): Slovenya (dosya boş), Estonya, Moldova.
- Test: uygulama deposunda `tests/ulke-rehberleri-16-12.test.cjs`.

## Dünya spor rehberi (`rehber` dalı → `spor-dunya.xml.gz`)

Sağlayıcıdaki yabancı spor kanalları (UK, IE, DE, FR, ES, GR, AL, HR, SRB, RO, BG, NL) için: `build-spor-dunya.cjs` epgshare01
ülke dosyalarından YALNIZ spor kanallarını süzer (~350 kanal, ~0,5 MB). Kanal adları ülke önekiyle yazılır ("SRB Eurosport 1"):
uygulama her ülkenin kanalını kendi ülkesinin akışına bağlar. Türkiye resmî rehberindeki adlar atlanır. Aynı görevde çalışır;
okunamazsa önceki dosya kalır. Test: `tests/spor-dunya.test.cjs`.

## Maç defteri biçimi

Dosya biçimi: `first` → `"takim1|takim2": ilk yayın (ms, UTC)`; `since` → defterin kesintisiz izlemeye başladığı an.
