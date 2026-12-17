# Donatsu (ドーナツ)

Aplikasi Android untuk belajar bahasa Jepang dari anime dan light novel. Baca EPUB, tonton video
dengan subtitle, ketuk kata untuk melihat artinya, lalu simpan jadi kartu AnkiDroid. Semuanya
berjalan di HP tanpa internet; internet hanya dipakai untuk info anime dari AniList dan kalau
memutar magnet link.

Versi sekarang: **1.2.0**, untuk Android 10 ke atas. Yang baru di tiap versi: [CHANGELOG.md](CHANGELOG.md).

## Isi folder

| Folder | Isi |
|---|---|
| `android/` | Aplikasi Android (Kotlin + WebView) |
| `patches/` | Perubahan kita pada ttsu (menghapus tombol "Report an Issue", tab "Dictionary" di Settings) dan Yomitan (agar jalan di WebView dan tersambung ke AnkiDroid) |
| `ttsu-reader/` | Salinan kode ttsu dari GitHub (tidak disimpan di repositori ini) |
| `yomitan/` | Salinan kode Yomitan (kamus popup) dari GitHub (tidak disimpan di repositori ini) |

## Cara build dari awal

```powershell
git clone https://github.com/ttu-ttu/ebook-reader.git ttsu-reader
cd ttsu-reader
git checkout e7ec1d26   # versi ttsu yang sudah diuji
git apply ..\patches\ttsu-remove-report-button.patch
git apply ..\patches\ttsu-dictionary-tab.patch   # tab "Dictionary" di Settings ttsu
git apply ..\patches\ttsu-smooth-transitions.patch   # animasi halus saat pindah halaman
git apply ..\patches\ttsu-animeapp-look.patch   # ikon Phosphor; rak buku, Settings, Statistics gelap
git apply ..\patches\ttsu-user-tab.patch   # Settings/Statistics pindah ke tab User
git apply ..\patches\ttsu-aurora-theme.patch   # gaya aurora, gelap dan terang
git apply ..\patches\ttsu-anki-deck.patch      # satu pilihan deck Anki untuk Reader dan Player
git apply ..\patches\ttsu-speed-dial.patch     # tombol + (speed dial) di rak buku, tahan buku untuk memilih, urutan rak di tab User
git apply ..\patches\ttsu-simple-settings.patch  # nama pengaturan berbahasa Indonesia, saklar On/Off, tanpa kilatan putih
git apply ..\patches\ttsu-modern-settings.patch  # pengaturan berupa kartu, pilihan berupa chip
git apply ..\patches\ttsu-reader-menu.patch     # menu buku = speed dial kiri atas yang memudar; warna buku tidak tertimpa
git apply ..\patches\ttsu-polish.patch  # huruf dan jarak seragam, kepala halaman dengan panah kembali
git apply ..\patches\ttsu-back-button.patch  # tombol Back ke rak buku; teks di balik menu buku bisa diketuk
git apply ..\patches\ttsu-motion.patch  # gerakan halus di rak buku, panel, dialog, dan tab pengaturan
git apply ..\patches\ttsu-one-dial.patch  # menu tombol mengambang diserahkan ke aplikasi
git apply ..\patches\ttsu-short-names.patch  # nama menu yang lebih singkat
git apply ..\patches\ttsu-discord-theme.patch  # warna ala Discord, menggantikan aurora
git apply ..\patches\ttsu-user-colors.patch  # warna aplikasi bisa dipilih di Setelan
git apply ..\patches\ttsu-own-fonts.patch  # impor huruf sendiri, nama jenis kartu, tombol kamus
git apply ..\patches\ttsu-real-books.patch  # buku timbul di rak, kartu kemajuan saat impor
git apply ..\patches\ttsu-full-page.patch  # halaman buku mengisi seluruh layar
git apply ..\patches\ttsu-find-setting.patch  # pencarian di Setelan langsung menuju pengaturannya
git apply ..\patches\ttsu-fewer-settings.patch  # pengaturan baca digabung dan dikurangi, halaman Cadangan
git apply ..\patches\ttsu-cards.patch  # warna DESIGN.md, buku di rak berupa kartu
git apply ..\patches\ttsu-shadcn.patch  # bentuk dan warna ala shadcn/ui
git apply ..\patches\ttsu-book-grid.patch  # rak buku: kartu dengan judul di bawah sampul, 3 per baris
npx pnpm@10 install
npx pnpm@10 build
cd ..

git clone https://github.com/yomidevs/yomitan.git yomitan
cd yomitan
git checkout dec411cb   # versi Yomitan yang sudah diuji
git apply ..\patches\yomitan-animeapp.patch
npm ci
node dev/bin/build.js --target firefox-android
cd ..\android
.\gradlew.bat assembleDebug
```

Build dibuat terpisah per jenis prosesor HP, jadi ada tiga APK di
`android/app/build/outputs/apk/debug/`:

- `app-arm64-v8a-debug.apk`: untuk hampir semua HP Android sekarang.
- `app-armeabi-v7a-debug.apk`: untuk HP lama (32-bit).
- `app-x86_64-debug.apk`: untuk emulator di komputer.

Versi rilis yang lebih kecil (kode diperkecil dengan R8) dibuat dengan
`.\gradlew.bat assembleRelease`; hasilnya di `android/app/build/outputs/apk/release/`
dengan nama serupa (`app-arm64-v8a-release.apk` untuk HP), sekitar 100 MB.
Catatan: versi rilis ini masih ditandatangani dengan kunci debug. Sebelum dibagikan ke orang
lain, buat kunci rilis sendiri dan ganti `signingConfig` di `android/app/build.gradle.kts`.

Font ttsu hanya disalin dalam format `.woff2`; salinan `.woff` yang sama isinya dibuang
supaya APK tidak membengkak.

## Tampilan: gelap / terang / ikut HP

Arah tampilannya ada di `DESIGN.md`; warna aksen dan bar waktu video bisa dipilih di Setelan → Tampilan. Temanya juga di
sana: **Gelap**, **Terang**, atau **Ikut HP** (bawaan; berganti sendiri saat HP pindah
mode gelap/terang).

- `AppTheme.kt` menyimpan pilihan dan memberi tahu semua halaman lewat
  `<html data-animeapp-theme="dark|light">`; bar bawah, bar atas Player, dan ikon status bar
  ikut berganti.
- Player, User, Tentang: `assets/player/theme.css` (warna) dan `ui.css` (bentuk tombol, kolom, kartu). Rak buku, Settings, Statistics ttsu:
  `ttsu-cards.patch` dan `ttsu-shadcn.patch` (app.scss). Popup dan pencarian kamus: `animeapp.css` di patch Yomitan.
- Video, subtitle di atas video, dan lembar kartu Anki tetap memakai warnanya sendiri.
  Halaman buku tetap memakai tema baca yang dipilih di Tampilan baca.

**Ikon aplikasi:** Setelan → Tampilan → Ikon aplikasi. Tiga pilihan bawaan (pasangan nama dan ikon = satu
`<activity-alias>`, lihat `AppName.kt`), berganti setelah keluar dari aplikasi. Gambar sendiri menjadi ikon
tambahan (pintasan), karena Android tidak mengizinkan ikon utama diganti dengan gambar bebas.

**Bahasa:** pilih **Indonesia**, **English**, atau **日本語** di Setelan → Bahasa dan nama; semua halaman langsung
berganti. `AppLanguage.kt` menyimpan pilihan, `assets/animeapp/i18n.js` berisi daftar terjemahan.
Teks baru cukup ditambahkan ke daftar `PAIRS` di file itu, dan
bahasa Jepangnya ke `assets/animeapp/i18n-ja.js`.

## Beranda

Halaman pertama saat aplikasi dibuka (`assets/player/home.html`, `HomeBridge.kt`):

- **Cari kata di kamus**: membuka halaman pencarian Yomitan di tab ini. Tombol mengambang juga
  bisa mencari teks yang sedang disalin.
- **Persiapan**: kamus, AnkiDroid, buku, video. Hanya tampil selama ada yang belum, bisa disembunyikan.
- **Lanjutkan**: buku dengan penanda terbaru dan video terakhir (atau episode berikutnya).
- **7 hari terakhir**: menit menonton (`days.js`), karakter dibaca (statistik ttsu, kalau dinyalakan),
  dan kartu yang dibuat lewat Donatsu. Ketuk satu hari untuk angkanya.
- **Kartu Anki**: jumlah yang perlu diulang di dek terpilih, dibaca dari AnkiDroid.

Data buku dibaca dari database ttsu lewat `assets/animeapp/home-books.js`, tanpa mengubahnya.

## Menu bawah: Beranda · Tonton · Baca · Setelan

Empat tab (di kode: Home, Player, Reader, User). Tombol Kembali dari tab lain menuju Beranda. **Setelan** berisi semua pengaturan (`assets/player/user.html`):
Umum (`look.html`, `language.html`), Membaca, Menonton (`anime-info.html`), Kamus & Anki, dan Lainnya.
Kolom "Cari setelan" mencari satu per satu pengaturan (daftarnya di `user.js`); alamat
`/settings?tab=…&find=<nama>` membuka halaman ttsu tepat di pengaturan itu. Tiap menu membuka halaman Settings/Statistics ttsu di dalam tab User; tombol
keluar ttsu atau tombol Kembali kembali ke daftar. Menu Settings/Statistics di rak buku dihapus;
tombol Settings/Statistics di dalam buku (dan tombol pengaturan di popup kamus) membuka tab User.

Pengaturan ttsu yang jarang dipakai sudah dihapus dan selalu kembali ke bawaan (daftarnya di
`animeapp-retired-settings.ts`). Cadangan hanya punya dua tombol: Ekspor menyimpan semua buku, posisi baca, dan
statistik jadi satu ZIP di `Download/AnimeApp`, Impor mengembalikannya tanpa menggandakan buku.
Pengaturan yang diubah di tab User langsung berlaku di Reader (lewat event `storage` browser).

## Popup kamus

Tampilan halusnya ada di `patches/yomitan-animeapp.patch`: `css/animeapp.css` (isi popup dan halaman
cari) dan `css/popup-outer.css` (sudut bulat, bayangan, gerakan muncul). Warnanya ikut warna aplikasi.
Tombol Kembali menutup popup dulu (`animeappClosePopup`).

## Player (halaman video)

Pemutar video buatan kita sendiri, tanpa langkah build: HTML/JS/CSS biasa di
`android/app/src/main/assets/player/`. Tampilannya senada dengan ttsu (lihat Tampilan di atas), ikon Phosphor.

Tombol layar penuh memiringkan layar walau rotasi otomatis HP mati. Tombol daftar di sebelahnya
membuka daftar subtitle di samping video; pilihan di layar penuh diingat terpisah (`panelFull`).
Kembali di layar penuh menutup popup atau pengaturan dulu (`fullscreenBack` di `AppActivity.kt`).

- Pilih file video dan subtitle (.srt, .vtt, .ass) sekaligus. Video .mkv (H.264) juga bisa.
- **Riwayat tontonan** di layar awal Player: video yang pernah dibuka bisa ditonton lagi tanpa
  memilih file ulang, juga setelah aplikasi ditutup. Lanjut dari posisi terakhir, subtitle,
  hasil sinkron, dan geseran waktu ikut tersimpan. Videonya tidak disalin: aplikasi menyimpan
  izin baca dari Android (`MediaLibrary.kt`) dan memutarnya dari `/media?u=…` (bisa loncat ke
  mana saja). Tampilannya seperti daftar video YouTube (gambar, durasi, garis berwarna aksen
  seberapa jauh ditonton); tombol Kembali di HP atau "Local media" kembali ke daftar ini.
  Menu ⋮ → "Hapus dari riwayat" hanya menghapus dari daftar, bukan file-nya.
  Subtitle dua bahasa (mis. `….ja-en.ass`) otomatis hanya menampilkan baris Jepang.
- **Koleksi anime** (`collections.js`): judul dan nomor episode ditebak dari nama file
  ("[Grup] Bakemonogatari - 01 [1080p].mkv" → Bakemonogatari, episode 1), lalu dicari sekali di
  AniList (gratis, tanpa akun; yang dikirim hanya judul tebakan). Poster, banner, dan info seri
  disimpan di IndexedDB, jadi tetap tampil saat offline. Layar awal: kartu "Lanjutkan menonton",
  deretan koleksi, lalu "Video lain" yang tidak dikenali. Ketuk koleksi untuk halaman seri
  (banner, sinopsis, episode di HP). Tebakan salah: menu ⋮ → "Bukan anime ini? Cari lagi" atau
  "Cari info anime". Bisa dimatikan di Setelan → Info anime.
- **Banyak video sekaligus** (`import.js`, `ZipIndex.kt`): tombol + → "Buka folder" memasukkan
  semua video di satu folder (juga subfolder) dengan satu izin Android; "Buka video" boleh memilih
  banyak file atau file .zip. Video di zip yang tidak dikompres langsung diputar dari dalam zip
  (`/media?u=<zip>#zip:<offset>:…`); yang dikompres disalin dulu ke Movies/Donatsu/<nama zip>
  setelah ditanya (ukuran dan ruang kosong ditampilkan). Subtitle di sebelahnya ikut dipasangkan
  (nama sama, atau judul + nomor episode sama; yang Jepang didahulukan). Gambar dan durasi
  episode diambil satu per satu di latar belakang. File yang sudah ada di daftar tidak dobel.
  RAR / 7z belum didukung: ekstrak dulu, lalu pilih foldernya. Android tidak mengizinkan memilih
  folder Download itu sendiri, jadi pilih subfoldernya.
- **Satu folder = satu karya**: semua video dari "Buka folder" masuk ke satu koleksi, juga tanpa
  internet (nama koleksi = judul yang paling sering muncul di nama file, atau nama foldernya).
  Saat online, judul itu dicari di AniList dan koleksinya otomatis memakai info anime tersebut.
  Nama file yang hanya berisi nomor ("ep1", "Episode 03", "第5話") tetap dapat nomor episodenya.
  Folder dengan beberapa judul (mis. seluruh "Monogatari Series") tetap satu koleksi: tiap judul
  dicari sendiri dan jadi pilihan season di halamannya, urut tanggal tayang. Nama subfolder
  ("Nisemonogatari/01.mkv", "Season 2") ikut dibaca; yang tidak dikenal (NCOP, PV) masuk "Lainnya".
- **Pilihan setelah memilih banyak video**: "Pakai info anime" (anime yang cocok langsung
  diperlihatkan) atau "Pakai nama file" (tidak dicari di internet, nama file apa adanya). Bisa
  diganti lagi dari menu ⋮ di halaman koleksi.
- **Halaman koleksi**: nilai, genre, jumlah yang sudah ditonton, tombol Mulai / Lanjutkan (tetap
  terlihat saat digulir), kartu episode berikutnya, Detail (studio, sumber cerita, tanggal tayang),
  dan ringkasan tiap episode.
- **Logo judul**: judul tampil sebagai gambar logonya (TheTVDB lewat `api.ani.zip`, atau Metahub;
  gratis, tanpa akun, yang dikirim hanya nomor anime). TheTVDB memakai satu logo untuk semua season,
  jadi logo hanya dipakai kalau judul season-nya sama (偽物語 tidak memakai logo 化物語). Menu ⋮ →
  "Pilih gambar judul" memakai gambar dari HP, "Pakai judul tulisan" kembali ke tulisan.
- **Hapus dari riwayat**: menu ⋮ di koleksi menghapus seluruh grup (ditanya dulu), menu ⋮ di satu
  video menghapus video itu saja. File videonya tidak pernah dihapus.
- **Judul dan gambar episode** (`collections.js`): nomor episode dari nama file dicocokkan
  dengan data seri. Nomor yang melewati jumlah episode satu season pindah ke sekuelnya di AniList
  ("Bakemonogatari - 16" → Nisemonogatari episode 1). Judul (Jepang), tanggal tayang, sinopsis, dan
  gambar tiap episode diambil dari Kitsu (`kitsu.io`, gratis, tanpa akun) memakai nomor AniList,
  dan dari ani.zip (data TheTVDB) untuk anime yang daftar episodenya kosong di Kitsu, misalnya 86,
  lalu disimpan di IndexedDB (`episodes`). Server gambar Kitsu tidak memberi izin CORS, jadi
  gambarnya diambil lewat Android (`/picture?u=`, hanya dari media.kitsu.app, maks. 4 MB).
- Daftar baris subtitle di samping video (HP miring) atau di bawahnya (HP tegak); bisa dicari,
  dan diketuk untuk loncat ke baris itu. Tab "Atur": geser waktu subtitle, kecepatan, dan tampilan subtitle (ukuran huruf
  14–60 px dengan penggeser atau A−/A+, latar Gelap / Tipis / Tanpa latar; tanpa latar tulisan
  diberi garis tepi hitam supaya tetap terbaca). Pengaturan disimpan.
- **Subtitle dari Jimaku** (tombol melayang → "Cari di Jimaku", `jimaku.js` dan `JimakuBridge.kt`): judul dicari lewat nomor
  AniList atau nama file, lalu daftar file untuk episodenya; ketuk satu untuk mengunduh dan memakainya. Perlu API key
  gratis dari jimaku.cc (Setelan → Subtitle Jimaku). Key disimpan di sisi Android, tidak bisa dibaca halaman, tidak ikut
  cadangan Android, dan hanya dikirim ke jimaku.cc. File arsip (zip, 7z) belum didukung.
- **Sinkron otomatis** (tombol "Sinkron" di samping kotak cari, atau tab Atur), seperti Entei:
  - *Otomatis*: awal tiap baris dicocokkan dengan saat orang mulai bicara di video (suara dibaca
    di HP dengan WebCodecs). Bagian episode yang berbeda boleh digeser dengan jumlah berbeda,
    misalnya kalau lagu pembuka dipotong. Kalau suaranya tidak terbaca atau kurang jelas, dipakai
    subtitle bawaan video.
  - *Subtitle video*: cocokkan dengan subtitle bawaan di file MKV (bahasa apa saja). Cepat, tetapi
    subtitle buatan fans sering muncul terlalu cepat, dan hasilnya ikut terlalu cepat.
  - *Suara*: hanya suara.
  - Selisih sampai 0,15 detik dianggap sudah pas. Kalau tidak ada yang cocok dengan jelas
    (misalnya subtitle episode lain), tidak ada yang diubah. "Kembalikan waktu asli" membatalkan.
- Ketuk video sekali untuk memunculkan atau menyembunyikan tombol. Ketuk dua kali di sisi kanan
  atau kiri untuk maju atau mundur 10 detik; tiap ketukan berikutnya menambah 10 detik lagi.
- Ketuk kata di subtitle (juga saat video berjalan di layar penuh): video berhenti dan popup kamus
  Yomitan muncul, tanpa memunculkan tombol kontrol. Tutup popup (ketuk di luar) → video lanjut sendiri.
- Tombol **Buat kartu** (kanan atas video, muncul saat ada baris subtitle; juga "+" pada tiap
  baris di daftar): jeda di adegan yang kamu mau, lalu ketuk. Muncul pratinjau ala Entei:
  gambar adegan (frame di layar), kalimat yang bisa diedit, rentang suara (geser ±0,25 dtk atau
  ikutkan baris sebelum/sesudah, lalu dengar dulu). Setelah itu pilih "Lengkapi kartu terakhir"
  (kartu yang baru dibuat dari popup kamus) atau "Buat kartu kalimat baru".
  Gambar dan suara diambil dari video di HP (offline).
- Cara mining yang disarankan: ketuk kata di subtitle → "+" di popup kamus → Buat kartu →
  "Lengkapi kartu terakhir". Kalimat di kartu memakai baris subtitle lengkap, kata yang dicari
  tetap ditebalkan.
- Saat HP dimiringkan, video dan daftar subtitle di sampingnya mengisi seluruh layar.
- Layar penuh otomatis memutar layar ke posisi miring.

### Online: magnet link (pilihan)

Di tab Tonton, tombol + lalu magnet link: tempel link lalu "Lanjut". Aplikasi mengambil daftar
file dulu. Kalau isinya satu video, video itu langsung diputar sambil diunduh dari awal. Kalau
isinya banyak (batch), muncul daftar "Pilih episode"; hanya yang dicentang yang diunduh, dan
halaman animenya terbuka. Episode lain bisa ditambah nanti lewat ⋮ → "Pilih episode lain".

- Tanpa magnet link, aplikasi tetap offline: mesin torrent baru menyala saat dipakai.
- File disimpan di penyimpanan internal aplikasi (`files/torrents/`). Tombol × menghapus
  torrent beserta filenya. Daftar torrent tetap ada setelah aplikasi ditutup; unduhan lanjut
  saat Player dibuka lagi.
- Setelah selesai diunduh, aplikasi berhenti berbagi (torrent dijeda).
- Video dari magnet link masuk Riwayat dan koleksi animenya seperti video dari HP, dengan posisi
  tonton dan subtitle yang tersimpan. "Hapus video" juga menghapus filenya.
- Video yang sudah selesai diputar langsung dari file: tanpa mesin torrent dan tanpa internet.
- Hanya untuk konten yang memang boleh kamu unduh. Diuji dengan film terbuka *Sintel*
  (Blender Foundation, CC BY).

## Kartu Anki

Tombol "+" di popup kamus langsung membuat kartu di **AnkiDroid** (tanpa AnkiConnect).
Tombol-tombol popup dibuat seukuran jempol (patch Yomitan, `ext/css/display.css`).
AnkiDroid harus terpasang di HP. Nyalakan di tab User → Kartu Anki → Add to AnkiDroid.
Pertama kali, aplikasi minta izin akses AnkiDroid, lalu membuat deck "Donatsu" dan
jenis kartu "Donatsu" (namanya bisa diganti di Setelan).

Tampilan kartunya meniru JP Mining Note dan ikut mode terang/gelap Anki:
- Depan: kata saja (kartu kalimat dari Player: kalimatnya).
- Belakang: kotak berisi cara baca (furigana), aksen nada (teks dan grafik), dan tombol suara.
  Gambar adegan ada di sebelahnya. Di bawahnya kalimat dengan kata yang dicari disorot,
  definisi utama (kamus pertama), lalu lipatan "Extra Definitions" (kamus lain) dan
  "Extra Info" (frekuensi).

Kolom: Word, Reading, Furigana, Meaning, Sentence, Picture, Audio, PitchAccent, PitchGraph,
WordAudio, ExtraDefinitions, ExtraInfo, IsSentenceCard. Jenis kartu lama otomatis mendapat
kolom baru. Aksen nada dan frekuensi hanya terisi kalau kamus aksen nada/frekuensi dipasang di
Yomitan. Dari Reader, Picture dan Audio kosong (suara kata butuh internet); dari Player, keduanya
diisi gambar adegan dan suara kalimat dari video.

Kalau memakai jenis kartu sendiri (mis. JP Mining Note), kolom dengan nama yang dikenal
(Key, Word, WordReading, PrimaryDefinition, Sentence, PAGraphs, Picture, SentenceAudio, …)
terisi otomatis.

## Lisensi

Donatsu: GPL-3.0, Copyright (C) 2026 KYR417. Teks lengkapnya ada di [LICENSE](LICENSE). Lisensi
ini dipakai karena Yomitan (GPL-3.0) dimasukkan ke dalam aplikasi. Bagian buatan orang lain tetap
memakai lisensinya masing-masing:

ttsu: BSD-3-Clause, Copyright (c) ッツ Reader Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/ttsu/TTSU_LICENSE.txt`).

Yomitan: GPL-3.0, Copyright (C) Yomitan Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/yomitan/YOMITAN_LICENSE.txt`).

Torrent: libtorrent4j (MIT, Copyright (c) Alden Torres) di atas libtorrent (BSD-3-Clause,
Copyright (c) Arvid Norberg), diunduh Gradle dari Maven Central.

Ikon (Player, menu bawah, dan ttsu lewat `ttsu-animeapp-look.patch`): Phosphor Icons, MIT,
Copyright (c) 2023 Phosphor Icons (`assets/player/PHOSPHOR_LICENSE.txt`). Ikon ttsu yang belum
dipetakan ke Phosphor masih dari Font Awesome Free, CC BY 4.0 (https://fontawesome.com/license/free).
