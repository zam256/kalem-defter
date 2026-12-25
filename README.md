# Kalem & Defter

Çevrimdışı çalışan, yerel Markdown tabanlı günlük ve metin editörü (Electron). Sıcak kehribar teması, A4 sayfa düzeni, klasör ağacı, wiki bağlantıları, sürüm geçmişi, DOCX/PDF/ZIP dışa aktarma ve hem yerleşik açık kaynak fontları hem de işletim sisteminizdeki tüm fontları destekler.

## Öne Çıkan Özellikler

- **Yerleşik Açık Kaynak Fontlar (11 adet, SIL OFL 1.1):** Lora, IBM Plex Sans, Plus Jakarta Sans, Lexend, DM Sans, Space Grotesk, Montserrat, Syne, JetBrains Mono, Geist Mono, Space Mono — internet bağlantısı olmadan çalışır.
- **Sistem Fontlarına Erişim:** Windows, macOS ve Linux'ta yüklü tüm sistem yazı tiplerini otomatik olarak algılar ve arama destekli font menüsünde sunar.
- **A4 Yazım, Ham Markdown ve Okuma Modu:** Canlı A4 sayfa kılavuzları, odak (Zen) modu ve daktilo kaydırma desteği.
- **Dışa Aktarma:** Tek yazı veya tüm klasörü `.md`, A4 `.docx`, A4 `.pdf`, `.zip` olarak dışa aktarabilir ya da doğrudan yazdırabilirsiniz.
- **Klasör Ağacı ve Wiki Bağlantıları:** İç içe klasörler, özel sıralama, sürükle-bırak taşıma, `[[not]]` bağlantıları ve geri bağlantılar.
- **Güvenli Yerel Depolama:** Tüm notlar düz `.md` dosyaları olarak seçtiğiniz klasörde saklanır. Silinen öğeler çöp kutusuna gider; sürüm geçmişi otomatik kaydedilir.

## Kurulum — Seçenek 1: Hazır Kurulum Paketi (Önerilen)

Node.js kurulumu gerektirmez. [Releases](https://github.com/zam256/kalem-defter/releases) sayfasından işletim sisteminize uygun dosyayı indirin:

- **Windows:** `Kalem & Defter Setup ...exe` dosyasını çalıştırıp kurun (veya kurulumsuz taşınabilir `.exe` sürümünü açın).
- **macOS:** `.dmg` dosyasını açıp uygulamayı `Applications` klasörüne sürükleyin.
- **Linux:**
  - `.AppImage` dosyasına çalıştırma izni verin ve açın: `chmod +x "Kalem & Defter-*.AppImage" && "./Kalem & Defter-*.AppImage"`
  - Debian/Ubuntu tabanlı sistemlerde `.deb` paketini kurun: `sudo apt install ./kalem-defter_*.deb`

İlk açılışta not arşivi varsayılan olarak `Belgeler/Kalem-Defter` (`~/Documents/Kalem-Defter`) klasöründe oluşturulur; **Ayarlar → Genel** bölümünden istediğiniz başka bir klasörü seçebilirsiniz.

## Kurulum — Seçenek 2: Kaynaktan Çalıştırma

Windows, macOS ve Linux için Node.js 20+ (önerilen 22+) gereklidir:

```bash
git clone https://github.com/zam256/kalem-defter.git
cd kalem-defter
npm install
npm start
```

Linux'ta masaüstünden başlatmak için `./baslat.sh` betiğini de kullanabilirsiniz.

## Kendi Kurulum Paketini Derleme

```bash
npm run build:dir     # Paketlenmemiş klasör çıktısı (dist/)
npm run build:linux   # AppImage ve .deb (Linux)
npm run build:win     # NSIS kurulum ve portable .exe (Windows)
npm run build:mac     # .dmg ve .zip (macOS)
```

## Testler

```bash
npm test              # Arka uç, sistem fontları ve dışa aktarma smoke testi
npm run test:electron # Electron arayüz smoke testi
```

## Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır. Uygulama ile birlikte gelen yerleşik yazı tipleri (`@fontsource/*`) **SIL Open Font License 1.1 (OFL-1.1)** lisansına sahiptir.
