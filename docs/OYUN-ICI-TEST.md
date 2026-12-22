# fxshot oyun içi test listesi

Bu kontrolleri birim testleri yapamıyor: WebGL oyun görüntüsü, MediaRecorder ve NUI ile sunucu arasındaki yükleme
sadece FiveM içinde çalışıyor. Sırayla git. Bir adım başarısız olursa F8 konsolundaki `[fxshot]` satırlarını ve sunucu
konsolunu hata bildirimine ekle.

## Hazırlık

1. Yerel test sunucusu. `resources/fxshot` klasörü (sürüm zip'i ya da proje klasörü), `ensure fxshot`.
   `screenshot-basic` klasörü `resources/` dışına **taşınmış** olmalı (ensure etmemek yetmez, ona bağımlı script'ler
   onu başlatır).
2. `server.cfg`'ye kendin için:
   ```cfg
   add_ace builtin.everyone command.fxshot allow
   add_ace builtin.everyone command.fxclip allow
   set fxshot_webhook_reports "https://discord.com/api/webhooks/..."   # test kanalı
   ```
3. Sunucu açılışında `[fxshot] ready (saveDir ...)` satırı çıkmalı, hata olmamalı. Oyuna girince F8'de
   `[fxshot] client ready` görünmeli.
4. Oyuncu ID'ni öğren (`/fxshot` için gerekli; tek kişiysen genelde `1`).

## A. Ekran görüntüsü çekirdeği (M1)

| # | Ne yap | Beklenen |
|---|---|---|
| A1 | Oyunda `/fxshot 1` | Sunucu konsolunda `image ... -> disk ok <yol>`. Dosya `resources/[standalone]/fxshot/captures/` altında. |
| A2 | Dosyayı aç | Oyun karesi, **düz** (ters değil), renkler doğru, pembe/mor kare yok, kenarlarda kayma yok. GTA HUD'u (radar) görünür. |
| A3 | Çözünürlük | Dosya boyutu = oyun çözünürlüğün (ör. 1920×1080). |
| A4 | Hemen ikinci kez `/fxshot 1` | Çalışır (meşgul hatası yok). Dakikada 7. denemede `rate_limited`. |
| A5 | Telefon/envanter gibi bir NUI açıkken `/fxshot 1` | Görüntüde NUI **yok** (beklenen davranış). |
| A6 | Pause menüsü (ESC) açıkken | Pause menüsü görüntüde var (GTA'nın kendi arayüzü). |
| A7 | Pencereli mod ve Windows ölçeği %125/%150 | Boyut yine oyun çözünürlüğü, bulanıklık yok. |

İstemci export'ları için F8'de bir test script'i gerekmiyor; aşağıdaki B bölümü aynı yolu sunucudan çalıştırıyor. İstersen
şu Lua'yı geçici bir resource'a koyup dene (istemci tarafı):

```lua
RegisterCommand('shottest', function()
  exports.fxshot:screenshot({ encoding = 'webp', quality = 1.0, maxWidth = 800 }, function(err, r)
    print('fxshot', err, r and r.width, r and r.height, r and r.mime, r and r.bytes)
  end)
  exports['screenshot-basic']:requestScreenshot(function(data)
    print('compat data uri length', #data)
  end)
end)
```

Beklenen: `nil 800 450 image/webp <bayt>` ve uzunluğu sıfırdan büyük bir data URI.

## B. Sunucu, Discord, uyum (M2)

| # | Ne yap | Beklenen |
|---|---|---|
| B1 | `/fxshot 1 reports` | Discord kanalına embed'li mesaj + görüntü. Konsolda webhook adresi **görünmez**. |
| B2 | Sunucu Lua'sında `exports['screenshot-basic']:requestClientScreenshot(1, {}, function(err, data) print(err, #data) end)` | `false` ve uzun bir data URI. |
| B3 | Aynısı `{ fileName = 'cache/test.jpg' }` ile | `false` ve `fxshot\captures\cache\test.jpg` ile biten tam yol, dosya var. |
| B4 | `{ fileName = '../../evil.jpg' }` | `bad_request`, dosya yazılmaz. |
| B5 | `config.json` içinde `"upload": { "mode": "latent" }` yap, resource'u yeniden başlat, `/fxshot 1` | Yine çalışır (latent olay yolu). Sonra `auto`'ya geri al. |
| B6 | screenshot-basic kullanan hazır bir script'in (ör. rapor ya da anti-cheat) normal kullanımı | Değişiklik yapmadan çalışır. |

## C. HUD kontrolü (M3)

| # | Ne yap | Beklenen |
|---|---|---|
| C1 | Sunucu Lua: `exports.fxshot:requestScreenshot(1, { hud = false }, function(e, r) print(e, r and r.path) end)` | Görüntüde radar ve bildirimler **yok**. |
| C2 | C1 sırasında ekrana bak | HUD en fazla bir an kaybolur, sonra geri gelir. |

## D. Video klip (M4)

| # | Ne yap | Beklenen |
|---|---|---|
| D1 | `/fxclip 1 10` | ~10 sn sonra konsolda `video ... -> disk ok <yol>.webm`. |
| D2 | Klibi Chrome'da ya da VLC'de aç | Oynar, süre görünür (`0:10`), ileri sarılabilir. Görüntü düz. |
| D3 | Kayıt sırasında FPS | Kayıt yokken ve varken FPS'i karşılaştır (F8 `cl_drawfps 1`). 1080p30'da kayıp küçük olmalı (hedef ≤ %5); zayıf işlemcide `defaultClip.height` 720 yapılır. Sonucu bana yaz. |
| D4 | `/fxclip 1 10 reports` | Discord'a yüklenir, masaüstü Discord'da oynar. Mümkünse telefonda da dene. |
| D5 | Sunucu Lua: `requestClip(1, { duration = 30, fps = 60, height = 1080, target = 'disk' }, ...)` | Çalışır; dosya boyutu ve FPS kaybını yaz. |
| D6 | Kayıt bittikten sonra | FPS normale döner (boşta iş yapmıyor). |

## E. Bilinen riskler 

- İlk çekimde `capture_unavailable` geliyorsa: istemci sürümün (canary/release), GTA V Legacy mi Enhanced mi, DLSS açık mı.
- Siyah görüntü: Enhanced + DLSS'de beklenen bir FiveM hatası; `blank` bayrağı ile gelmeli.
- Sunucuya LAN ya da genel IP ile bağlıyken yükleme her zaman latent olaylarla gider. NUI sayfası https, FXServer http
  olduğu için tarayıcı doğrudan HTTP'yi "Mixed Content" diye engeller; bu beklenen bir durum. Yalnızca 127.0.0.1 ile
  bağlıyken HTTP kullanılır.

## v0.2 (2026-12-16): panel, anlık tekrar, canlı izleme

Hazırlık: server.cfg'ye `add_ace group.admin fxshot.panel|capture|live|manage allow` satırları eklendi; sunucuyu
yeniden başlat ya da bu 4 satırı konsola yapıştır, sonra `restart fxshot`. F8'de `[fxshot]` satırlarına bak:
CEF sürümü (user agent), `replay buffer running: ...` satırı gelmeli.

| # | Adım | Beklenen |
|---|------|----------|
| P1 | `/fxpanel` | Panel açılır, fare çalışır, ESC kapatır, oyun menüsü açılmaz |
| P2 | Oyuncular → Ekran görüntüsü | Bildirim gelir, Galeri'de önizlemeyle görünür |
| P3 | Galeri → fotoğraf | Tam boy açılır, bilgiler ve "Doğrula" = geçerli |
| P4 | Galeri → 60 sn'lik klip | Birkaç saniyede oynamaya başlar, ilerleme çubuğu dolar |
| R1 | Oyuncular → Tekrar (30 sn) | Son 30 sn'lik klip gelir, oynar, ileri sarılabilir |
| R2 | `/fxreplay 1 20 5` | 20 sn öncesi + 5 sn sonrası |
| R3 | Tekrar açıkken FPS | Belirgin düşüş olmamalı (F8 `resmon` ve oyundaki FPS) |
| L1 | Oyuncular → İzle (kendini) | Canlı görüntü, FPS ~15, gecikme ve kayıp göstergesi |
| W1 | Herhangi bir çekim | Sağ altta filigran: tarih, saat, #id ad |
| F1 | `/fxreport deneme` | Fotoğraf + tekrar, işaretli kayıt, Discord'a gider |
| C1 | `exports.fxshot:requestScreenshot` ile chromaKey (waw-propshot gibi yeşil ekran) | Şeffaf PNG |

### Canlı izleme v2 (live.transport "auto" test sunucusunda)

| # | Adım | Beklenen |
|---|------|----------|
| V1 | Panel → Canlı → kendini izle | Rozet WEBRTC; gecikme çok düşük, RTT birkaç ms |
| V2 | Aktarım menüsünden "Aktarıcı" ile tekrar izle | Rozet AKTARICI; görüntü yine gelir |
| V3 | Kalite 720p / 30 fps | Görüntü birkaç saniyede keskinleşir |
| V3b | 60 fps, sonra 1080p seç | Her seçimde uyarı çıkar; Vazgeç eski ayara döner, "Yine de seç" uygular |
| V4 | Kaydet → 10 sn → Durdur | "Kaydedildi" bildirimi, klip galeride, tam kalitede |
| V5 | Ekran görüntüsü (canlı karttan) | Galeriye fotoğraf düşer |
| V6 | Odaklan / Geniş / Izgara | Düzen değişir, görüntü kesilmez |
| V7 | F8 | `[fxshot]` hata satırı yok; WebRTC bağlanamazsa 6 sn sonra kendiliğinden aktarıcıya geçer |

## Panel kapanınca izleme ve export'lar

X2-X5'i tek komutla denemek için `tests/ingame/fxshot_test` klasörünü `resources/` içine kopyala, `ensure fxshot_test` yaz ve
oyunda `/fxtest` çalıştır. Sonuçlar sohbette ve sunucu konsolunda çıkar. Yalnızca test sunucusu içindir.

| # | Yap | Beklenen |
|---|---|---|
| X1 | `/fxpanel` ile birini izle, paneli kapat, yeniden aç | Oyuncular sekmesinde "izleniyor" işareti yok |
| X2 | `watchPlayer(adminId, oyuncuId)` | Panel Canlı sekmesinde açılır, görüntü gelir |
| X3 | `stopWatching(adminId)` | Kutu kapanır |
| X4 | `startClip(oyuncuId, {}, cb)`, birkaç saniye sonra `stopClip(oyuncuId)` | Klip o ana kadar kaydedilir, `cb` sonucu alır |
| X5 | `getCaptures({ limit = 5 }, cb)` | Son 5 kayıt gelir |

## Ayarlar sekmesi

Önce `add_ace group.admin fxshot.settings allow`, sonra `/fxpanel` ile paneli yeniden aç.

| # | Yap | Beklenen |
|---|---|---|
| A1 | Ayarlar → Anlık tekrar kare hızını düşür → Kaydet | "Ayarlar kaydedildi"; sunucu konsolunda kimin neyi değiştirdiği yazar |
| A2 | Anlık tekrarı kapat, kaydet, Oyuncular sekmesine bak | "Tekrar açık" işareti kalkar, Tekrar düğmesi çalışmaz; açınca geri gelir |
| A3 | `ensure fxshot` | Panelden yapılan ayar durur, `config.json` değişmemiştir |
| A4 | Ayarın yanındaki ok düğmesi | Dosyadaki değere döner |
| A5 | Filigranı kapat, fotoğraf çek | Fotoğrafta filigran yok |
| A6 | "Oyuncuya bildir"i aç, birini izle | O oyuncunun sohbetinde mesaj çıkar |
