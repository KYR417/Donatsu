# AnimeApp

Aplikasi Android offline untuk membaca light novel (EPUB) dengan ッツ Ebook Reader (ttsu),
nanti ditambah kamus offline, ekspor ke Anki, manga, dan anime dengan subtitle.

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

APK hasil build: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Kartu Anki

Tombol "+" di popup kamus langsung membuat kartu di **AnkiDroid** (tanpa AnkiConnect).
AnkiDroid harus terpasang di HP. Nyalakan di ttsu: Settings → Dictionary → Add to AnkiDroid.
Pertama kali, aplikasi minta izin akses AnkiDroid, lalu membuat deck "AnimeApp" dan
jenis kartu "AnimeApp Japanese" (Word, Reading, Furigana, Meaning, Sentence, Audio).
Kolom Audio dibiarkan kosong karena audio butuh internet.

## Anime

Di halaman daftar buku, geser ke kiri untuk membuka halaman **Anime**: browser kecil untuk
situs anime pilihan sendiri (butuh internet). Tombol **CC** memuat subtitle Jepang
(.srt / .vtt / .ass) dari HP; subtitle muncul di atas video, juga saat layar penuh, dan
mengikuti waktu video (juga video di dalam iframe). Tombol − / + menggeser waktunya 0,5 detik.
Subtitle bisa digeser ke atas/bawah. Tombol Back: keluar layar penuh → mundur di situs → kembali ke Novel.
Kodenya: `AnimePage.kt`, `Subtitles.kt`, `assets/animeapp/video-time.js`.

## Lisensi

ttsu: BSD-3-Clause, Copyright (c) ッツ Reader Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/ttsu/TTSU_LICENSE.txt`).

Yomitan: GPL-3.0, Copyright (C) Yomitan Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/yomitan/YOMITAN_LICENSE.txt`). Karena Yomitan dimasukkan ke dalam aplikasi, APK yang
dibagikan ke orang lain juga harus memakai GPL-3.0 dan menyertakan kode sumbernya.
