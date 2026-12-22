# fxshot

FiveM için ekran görüntüsü ve kısa video klip resource'u.
[screenshot-basic](https://github.com/citizenfx/screenshot-basic)'in yerine doğrudan takılır. Üstüne şunları ekler:
gerçek kalite ayarları, klip kaydı, HUD açık/kapalı seçeneği, sunucudan Discord/HTTP'ye gönderim ve korumalı bir
yükleme ucu.

[English](README.md)

> **Durum: 0.3.0 beta.** Bir test sunucusunda oyun içinde kullanıldı: ekran görüntüsü, 5 dakikaya kadar klip, Discord
> ve disk hedefleri, `/report`, yönetici paneli, canlı izleme, gömülü canlı izleme ve sunucu export'ları
> (`startClip`, `watchPlayer`, `getCaptures` ve o grubun kalanı).
>
> **Oyunda henüz doğrulanmayanlar:** Ayarlar sekmesi (0.3.0 ile geldi), farklı internet bağlantılarındaki iki bilgisayar arasında canlı izleme,
> toplu silme ve doluluk uyarısı, süresi dolan Discord bağlantılarını yenileme, S3/R2 hedefleri ve aynı anda çok
> sayıda oyuncunun çekildiği ya da izlendiği sunucular. Oyun içi kontrollerin tamamı
> [listede](docs/OYUN-ICI-TEST.md). Hata bildirimleri işe yarar.

## Neyi yakalar, neyi yakalayamaz

| | |
|---|---|
| Oyunun kendi çözünürlüğünde oyun karesi | Evet |
| GTA'nın kendi HUD'u (radar, can, `DrawText`, scaleform, pause menü) | Varsayılan olarak dahil; `hud = false` çekim için gizler |
| NUI (telefon, envanter, chat, HUD script'leri gibi HTML arayüzler) | **Hayır.** FiveM kareyi NUI çizilmeden *önce* kopyalıyor. Her resource'un NUI'si ayrı ve farklı kökenli bir çerçeve. FiveM masaüstü yakalamayı da engelliyor. Hiçbir resource NUI'yi piksel piksel yakalayamaz. |
| Klip | Evet, WebM (VP9/VP8), **ses yok** |
| Hilelere karşı kesin kanıt | Hayır. Çekim oyuncunun bilgisayarında yapılır, istemciyi kontrol eden bir hileci onu engelleyebilir ya da sahte kare gönderebilir. fxshot zaman aşımını, boş kareyi ve kare özetini (aynı karenin tekrar gönderildiğini görmek için) sinyal olarak bildirir. |
| GTA V Enhanced + DLSS | FiveM'in oyun görüntüsü orada şu an bozuk ([citizenfx/rfc#156](https://github.com/citizenfx/rfc/discussions/156)). Kare hiç gelmezse fxshot `capture_unavailable` döner; siyah kare `blank = true` olarak işaretlenir. |

## Kurulum

1. `fxshot` klasörünü `resources/` içine koy. Sürüm zip'i ya da bu repo olur; `dist/` hazır derlenmiş, yarn/webpack
   gerekmez.
2. **`screenshot-basic` klasörünü `resources/` dışına taşı.** Sadece `ensure` etmemek yetmez: fxshot'tan önce başlayan
   ve `dependency 'screenshot-basic'` diyen bir script gerçek screenshot-basic'i (ve webpack derlemesini) başlatır.
   fxshot onu `provide` eder ve `exports['screenshot-basic']` çağrılarını kendisi cevaplar, yani mevcut script'lerin
   değiştirilmeden çalışır. Klasör hâlâ duruyorsa fxshot açılışta uyarır.
3. `server.cfg`:
   ```cfg
   ensure fxshot
   set fxshot_webhook_reports "https://discord.com/api/webhooks/..."
   add_ace group.admin command.fxshot allow
   add_ace group.admin command.fxclip allow
   ```

API, ayarlar ve güvenlik ayrıntıları İngilizce [README.md](README.md)'de. Kısa örnek:

```lua
-- sunucu: temiz (HUD'suz) PNG, diske ve Discord'a
exports.fxshot:requestScreenshot(source, { encoding = 'png', hud = false, target = { 'disk', 'reports' }, reason = 'Rapor #42' },
  function(err, result) print(err, result and result.url) end)

-- sunucu: 10 saniyelik klip
exports.fxshot:requestClip(source, { duration = 10, target = 'reports' }, function(err, result) end)

-- kalite: fotoğraf ve videoda aynı seçenek, 'low' | 'medium' | 'high' | 'max' ya da 0..1
exports.fxshot:requestScreenshot(source, { encoding = 'webp', quality = 'medium' }, function(err, result) end)
exports.fxshot:requestClip(source, { quality = 'max', maxBytes = 30 * 1024 * 1024 }, function(err, result) end)
```

`quality` fotoğrafta JPEG/WebP kalitesini, videoda bitrate'i belirler (`high` varsayılan, `max` 1.6 katı). PNG kayıpsızdır
ve kaliteyi yok sayar. Videoda `maxBytes` boyut sınırı her zaman önceliklidir; `max` için `maxBytes`'ı da artır.
Ayrıntılı tablo README.md'nin "Quality" bölümünde.

Komutlar (ACE izinli): `/fxshot <id> [hedef] [kalite]`, `/fxclip <id> [saniye] [hedef] [kalite] [boyut]`. Oyuncu ID'sinden
sonraki argümanların sırası serbest: sayı = saniye, `low`/`medium`/`high`/`max` = kalite, `30mb`/`800kb` = klip boyut
sınırı (en fazla `maxVideoBytes`), geri kalanı = hedef. Örnek: `/fxshot 1 medium`, `/fxclip 1 15 max 30mb`.

## Yönetici paneli

`/fxpanel` komutu (config `panel.command`), `fxshot.panel` iznine sahip oyunculara oyun içi paneli açar. İzinleri `server.cfg` içinde ver:

```
add_ace group.admin fxshot.panel allow     # paneli aç, galeriye bak, doğrula
add_ace group.admin fxshot.capture allow   # Oyuncular sekmesinden ekran görüntüsü / klip / tekrar
add_ace group.admin fxshot.live allow      # canlı izleme
add_ace group.admin fxshot.manage allow    # işaretle, sil, toplu temizle, hedefe gönder
add_ace group.admin fxshot.settings allow  # sunucu ayarlarını panelden değiştir
```

Sunucu her işlemin iznini kontrol eder. ESC önce izleyiciyi, sonra paneli kapatır. Panel kapanınca canlı izlemeler biter; oradan başlatılan kayıt sürer. `panel.accent` (`#rrggbb`) vurgu rengini belirler.

- **Oyuncular**: ara, ardından Ekran görüntüsü, Klip, Tekrar, İzle. İsteğe bağlı sebep kayda eklenir (kaynak `panel`).
- **Galeri**: oyuncu, tür, kaynak ve işaretliye göre filtre; kaydırdıkça yeni sayfa yüklenir. İzleyicide medya, bilgiler, hedef bağlantıları, SHA-256 ve Doğrula, İşaretle, Sil, Hedefe gönder, Bağlantıyı kopyala (yalnızca https) bulunur.
- Yalnızca Discord'a giden çekimler (örneğin raporlar) izleyicide doğrudan Discord'dan oynar. Discord bağlantıları yaklaşık bir günde geçersizleşir, fxshot aynı webhook ile yeniler. Mesaj ya da webhook silinirse izlenemez; Doğrula için dosyanın sunucuda olması gerekir. Sunucuda da kopya kalsın istersen hedeflere `"disk"` ekle.
- **Temizle** (Galeri'de, `fxshot.manage` ister): oyuncu, tür, yaş ve miktara göre toplu silme (en eski 10/50/100 kayıt, en eskilerden 1/5/10 GB ya da uyanların hepsi). Onaydan önce ne silineceğini gösterir; sen istemedikçe yıldızlılar kalır. Discord gibi hedeflerdeki kopyalara dokunmaz. Kayıtlar `retention.warnTotalBytes` değerini (varsayılan `"10gb"`, 0 = kapalı) aşınca panel uyarı gösterir; sınır panelden de değiştirilebilir ve panelde seçilen değer geçerli olur.
- **Canlı**: en fazla `live.maxWatchPerAdmin` oyuncuyu ızgarada aynı anda izle; kalite seçici, uyarlanabilir bit hızı, WebRTC ya da aktarıcı (relay) ile aktarım ve kayıt vardır. Aşağıdaki "Canlı izleme" bölümüne bak.
- **Ayarlar** (`fxshot.settings` ister): anlık tekrar, raporlar, klip ve fotoğraf varsayılanları, canlı izleme sınırları, depolama ve filigran. Kaydedince herkes için hemen uygulanır, yeniden başlatmak gerekmez. `config.json` hiç değiştirilmez: buradaki değerler ayrı saklanır ve yeniden başlatınca da dosyanın yerine geçer. Değiştirilen ayarın yanındaki ok düğmesi dosyadaki değere döner. Oyuncuların bilgisayarını yoran ya da otomatik silmeye kayıt sildirecek değişikliklerde önce sorar; kimin neyi değiştirdiği sunucu konsoluna yazılır. Webhook'lar, S3 anahtarları, hedefler, klasörler ve komut adları yalnızca `config.json` içindedir ve panele gönderilmez.
- **Performans**: boştayken `resmon` yaklaşık 0,01-0,02 ms gösterir; bu, FiveM'in her JavaScript kaynağında her karede çalışan altyapısıdır. Anlık tekrar açıkken her oyuncunun bilgisayarı sürekli kayıt yapar ve bu yük `resmon`'da görünmez. FPS düşerse `replay.fps` ile `replay.height` değerlerini azalt ya da kapat.

Medya, sunucudan `panel.mediaBytesPerSecond` hızıyla (varsayılan 4 MiB/sn) gecikmeli olaylarla gönderilir; video yaklaşık 1 MiB gelince oynamaya başlar. S3/R2 https bağlantısı varsa panel doğrudan onu kullanır.

## Canlı izleme

**Oyuncuya haber verilmez** (`live.notifyPlayer` açılmadıysa; açıksa izleme başlayınca sohbette yazar). İzlenen her oyuncunun bilgisayarı kendi canlı tuvalini
`live.height`/`live.fps` ile (varsayılan 480p, 15 fps) çizer ve izleyen yöneticilere gönderir. `live.maxSessions`
(sunucuda izlenen oyuncu sayısı), `live.maxMinutes` ve `live.maxWatchPerAdmin` (yönetici başına kutu, 1-9) bunu
sınırlar; oyuncu ya da son izleyici ayrılınca oturum biter.

### Aktarım (`live.transport`)

| Değer | Ne olur |
|---|---|
| `relay` (varsayılan) | Oyuncu WebCodecs ile VP8/VP9 kodlar, sunucu kareleri FiveM olaylarıyla izleyicilere aktarır. Kimse kimsenin IP adresini öğrenmez. Sunucunun bağlantısında izlenen oyuncu başına bir yükleme, izleyici başına bir indirme kadar yük oluşur. |
| `webrtc` | Oyuncu canlı tuvali her izleyiciye WebRTC ile doğrudan (eşler arası) gönderir. Sunucu yalnızca sinyalleşme mesajlarını iletir (boyut ve sayı sınırlı, yalnızca iki eş arasında). Yönetici Canlı sekmesinde yine `relay` seçebilir. |
| `auto` | `webrtc` gibi, ama `live.rtcTimeoutSeconds` (varsayılan 6) içinde bağlantı kurulmazsa izleyici kendiliğinden aktarıcıya (relay) geçer. |

> **IP adresi uyarısı.** WebRTC eşler arasıdır: **oyuncu ve yönetici birbirinin genel IP adresini görür** (ICE
> adaylarında). `relay` bunu hiç yapmaz. Oyuncuların yöneticinin IP adresini öğrenmesini istemiyorsan `relay` kullan;
> ya da bir TURN sunucusu kurup `"iceTransportPolicy": "relay"` yaz, böylece yalnızca TURN sunucusunun adresi görünür.

ICE sunucuları (STUN/TURN) sıradan WebRTC ayarlarıdır ve oyuncuya da yöneticiye de gönderilir; yani bir TURN
sunucusunun kimlik bilgileri oyuncunun oyun istemcisine ulaşır. Yalnızca aktarma işine yarayan bilgiler kullan,
endişen varsa düzenli değiştir. Gizli değer convar olabilir: `"credential": "convar:turn_secret"` (`server.cfg`
içinde `set turn_secret "..."`; tanımsız convar o girdiyi uyarıyla düşürür, değer hiçbir zaman günlüğe yazılmaz).

```json
"live": {
  "transport": "auto",
  "iceTransportPolicy": "all",
  "rtcTimeoutSeconds": 6,
  "iceServers": [
    { "urls": "stun:stun.cloudflare.com:3478" },
    { "urls": ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"],
      "username": "convar:turn_user", "credential": "convar:turn_secret" }
  ]
}
```

En çok 8 sunucu; `urls` değerleri `stun:`, `stuns:`, `turn:` ya da `turns:` ile başlamalı; `turn:` girdisi kullanıcı adı ve
kimlik bilgisi ister. Varsayılan tek bir genel STUN sunucusudur (`stun:stun.cloudflare.com:3478`).

### Kalite, uyarlanabilir bit hızı, kayıt, ızgara

- **Kalite seçici**: her kutuda çözünürlük (240p/360p/480p/720p/1080p, `live.maxHeight` ile sınırlı) ve kare hızı (10/15/30/60 fps, `live.maxFps` ile sınırlı) menüsü vardır. Bir oyuncunun akışı tüm izleyicileri arasında ortaktır; son seçim herkes için geçerli olur. Bit hızı çözünürlüğe göre değişir: `live.bitrate` (varsayılan 900 kbit/sn) 480p'deki hızdır; 720p yaklaşık 2,5 Mbit/sn, 1080p 4 Mbit/sn, 60 fps bunun 1,5 katını alır ve `live.maxBitrate` aşılmaz. Panel 1080p ya da 60 fps seçilirken onay ister. 27092'den yeni FXServer sürümleri saniyede 150'den fazla latent parça gönderen istemciyi düşürür; bu sürümlerde relay (WebRTC değil) yaklaşık 1 Mbit/sn'de tutulur, fotoğraf ve videolar da yaklaşık 180 KB/sn ile yüklenir, uzun kliplerin bit hızı düşer. Tam hız için server.cfg'ye `set rateLimiter_latentEventFlood_rate 1000` ve `set rateLimiter_latentEventFlood_burst 1000` ekleyin (sınırı bütün kaynaklar için gevşetir). Bu yük izlenen oyuncunun yükleme hızından gider; 1080p'yi sürekli değil, ayrıntıya bakarken kullanın. `bytesPerSecond` (relay) aynı oranda büyür.
- **Uyarlanabilir bit hızı** (yalnızca relay; WebRTC kendini ayarlar): her relay izleyicisi kuyrukta biriken gecikmeyi ölçer. 700 ms üstünde (ya da bir kare kaybolunca) bit hızının 0,7 katını ister; 250 ms altında 8 sn geçince 1,15 katını ister, 2 sn'de en çok bir değişiklik. Sunucu tüm relay izleyicilerinin en düşük güncel isteğini kullanır; değer `live.minBitrate` (varsayılan 150 kbit/sn) ile o çözünürlüğün üst sınırı arasında kalır.
- **Canlıdan kayıt**: kutudaki Kaydet düğmesi o oyuncunun normal bir klibini başlatır (`maxClipSeconds` uzunluğunda, `panel.targets`, kaynak `panel`, sebep "live recording"); klip, canlı akıştan bağımsız olarak normal klip kalitesindedir. Aynı düğme klibi erken durdurur ve klip kaydedilir. Ekran görüntüsü düğmesi normal bir ekran görüntüsü alır. İkisi de `fxshot.live` ile birlikte `fxshot.capture` izni ister.
- **Izgara**: 1 kutu tüm alanı kaplar, 2 kutu yan yana durur, 3-4 kutu 2x2, en çok 9 kutu 3x3 olur. Odaklan (ya da çift tıklama) bir kutuyu büyütür, diğerleri şeritte kalır; Geniş kenar çubuğunu gizler. Oyuncular sekmesinden İzle'ye basmak yeni kutu ekler (zaten açıksa ona odaklanır).

Ayarlar: `transport`, `iceServers`, `iceTransportPolicy` (`all`/`relay`), `rtcTimeoutSeconds` (2-30), `maxHeight` (144-1080, varsayılan 1080), `maxFps` (1-60, varsayılan 60), `minBitrate` (50k-`bitrate`), `maxBitrate` (`bitrate`-8M, varsayılan 6M), `maxWatchPerAdmin` (1-9, varsayılan 4); bunların yanında `enabled`, `fps`, `height`, `bitrate`, `keyframeSeconds`, `maxSessions`, `maxMinutes`, `bytesPerSecond`, `notifyPlayer`.

## Diğer script'ler için export'lar

Hepsi sunucu tarafındadır. Ayrıntılar İngilizce [README.md](README.md)'nin "New API" bölümünde.

```lua
-- klibi sen başlat, sen bitir (duration en uzun süredir)
local clip = exports.fxshot:startClip(oyuncuId, { duration = 60, target = 'reports' }, function(err, result) end)
exports.fxshot:stopClip(clip)                      -- ya da stopClip(oyuncuId)

-- izleme ve panel (yöneticinin fxshot.panel ve fxshot.live izni olmalı)
exports.fxshot:watchPlayer(adminId, oyuncuId)      -- paneli o oyuncunun canlı görüntüsünde açar
exports.fxshot:stopWatching(adminId, oyuncuId)     -- oyuncuId yazmazsan hepsini bitirir
exports.fxshot:isBeingWatched(oyuncuId)            -- true / false
exports.fxshot:openPanel(adminId, { tab = 'gallery', player = oyuncuId })  -- 'players' | 'gallery' | 'live'

-- kayıtlar
exports.fxshot:getCaptures({ player = oyuncuId, kind = 'video', limit = 20 }, function(err, page) end)  -- page.items, page.next
exports.fxshot:flagCapture(kayitId, true, function(err, capture) end)

-- olaylar
AddEventHandler('fxshot:watchStarted', function(info) end)  -- { player, watcher }
AddEventHandler('fxshot:watchStopped', function(info) end)  -- { player, watcher, reason, seconds }
AddEventHandler('fxshot:captured', function(info) end)
```

### Canlı görüntüyü kendi paneline göm

```html
<iframe src="https://cfx-nui-fxshot/dist/embed.html?player=12&height=720&fps=30" allow="autoplay"></iframe>
```

İzni fxshot sunucusu kontrol eder. iframe gizlenince izleme durur, görününce döner, kaldırılınca biter. Aynı oyuncuyu
aynı anda hem fxshot panelinde hem iframe'de izleme. Mesajlarla kontrol (`fxshot:play`, `fxshot:quality`, `fxshot:stop`)
ve gelen olaylar README.md'nin "Embed the live view in your own panel" bölümünde.

## Lisans

MIT © Arda Özgün
