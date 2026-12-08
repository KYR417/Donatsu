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
| `asbplayer/` | Salinan kode asbplayer (pemutar video + subtitle) dari GitHub (tidak disimpan di repositori ini) |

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

### asbplayer (pemutar video di halaman Player)

asbplayer (AGPL-3.0) butuh Node **24.22.1** dan pnpm **11.27.0**. Node 24 portable ada di
`C:\dev\tools\node-v24.22.1-win-x64` (tidak dipasang ke Windows). pnpm dijalankan dari luar
folder asbplayer karena npx menolak berjalan di dalamnya.

```powershell
git clone https://github.com/asbplayer/asbplayer.git asbplayer
cd asbplayer
git checkout f66b0e6   # versi asbplayer yang sudah diuji
git apply ..\patches\asbplayer-animeapp.patch   # build di Windows + pengaturan kartu AnimeApp
$env:Path = "C:\dev\tools\node-v24.22.1-win-x64;" + $env:Path
cd C:\dev\tools
npx pnpm@11.27.0 --dir C:\dev\AnimeApp\asbplayer install --frozen-lockfile
cd C:\dev\AnimeApp\asbplayer\client
.\node_modules\.bin\vite build --mode animeapp   # bukan "production": tanpa analytics online
```

Hasilnya di `asbplayer/client/dist`. Build aplikasi Android menyalin folder ini ke dalam APK, jadi
build asbplayer dulu sebelum build aplikasi.

Di aplikasi, kamus Yomitan bekerja pada subtitle di atas video, dan tombol kartu asbplayer
mengirim kartu (kalimat, audio, gambar adegan) ke AnkiDroid lewat jembatan yang sama dengan
Reader (`yomitan-shim.js`), tanpa AnkiConnect.

## Kartu Anki

Tombol "+" di popup kamus langsung membuat kartu di **AnkiDroid** (tanpa AnkiConnect).
AnkiDroid harus terpasang di HP. Nyalakan di ttsu: Settings → Dictionary → Add to AnkiDroid.
Pertama kali, aplikasi minta izin akses AnkiDroid, lalu membuat deck "AnimeApp" dan
jenis kartu "AnimeApp Japanese" (Word, Reading, Furigana, Meaning, Sentence, Audio).
Kolom Audio dibiarkan kosong karena audio butuh internet.

## Lisensi

ttsu: BSD-3-Clause, Copyright (c) ッツ Reader Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/ttsu/TTSU_LICENSE.txt`).

Yomitan: GPL-3.0, Copyright (C) Yomitan Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/yomitan/YOMITAN_LICENSE.txt`). Karena Yomitan dimasukkan ke dalam aplikasi, APK yang
dibagikan ke orang lain juga harus memakai GPL-3.0 dan menyertakan kode sumbernya.
