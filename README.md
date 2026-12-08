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

## Player (halaman video)

Pemutar video buatan kita sendiri, tanpa langkah build: HTML/JS/CSS biasa di
`android/app/src/main/assets/player/`. Tampilannya mengikuti ttsu (warna abu-abu, ikon Font Awesome).

- Pilih file video dan subtitle (.srt, .vtt, .ass) sekaligus.
- Daftar baris subtitle di samping video (HP miring) atau di bawahnya (HP tegak); bisa dicari,
  dan diketuk untuk loncat ke baris itu. Tab "Atur": geser waktu subtitle, ukuran huruf, kecepatan.
- Ketuk kata di subtitle: video berhenti dan popup kamus Yomitan muncul.
- Tombol "+" pada baris: lengkapi kartu terakhir di AnkiDroid dengan gambar adegan dan suara
  baris itu, atau buat kartu kalimat baru. Gambar dan suara diambil dari video di HP (offline).
- Layar penuh otomatis memutar layar ke posisi miring.

## Kartu Anki

Tombol "+" di popup kamus langsung membuat kartu di **AnkiDroid** (tanpa AnkiConnect).
AnkiDroid harus terpasang di HP. Nyalakan di ttsu: Settings → Dictionary → Add to AnkiDroid.
Pertama kali, aplikasi minta izin akses AnkiDroid, lalu membuat deck "AnimeApp" dan
jenis kartu "AnimeApp Japanese" (Word, Reading, Furigana, Meaning, Sentence, Picture, Audio).
Dari Reader, kolom Picture dan Audio kosong (audio kamus butuh internet). Dari Player, keduanya
bisa diisi gambar adegan dan suara dari video.

## Lisensi

ttsu: BSD-3-Clause, Copyright (c) ッツ Reader Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/ttsu/TTSU_LICENSE.txt`).

Yomitan: GPL-3.0, Copyright (C) Yomitan Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/yomitan/YOMITAN_LICENSE.txt`). Karena Yomitan dimasukkan ke dalam aplikasi, APK yang
dibagikan ke orang lain juga harus memakai GPL-3.0 dan menyertakan kode sumbernya.

Ikon Player: Font Awesome Free 7, CC BY 4.0 (https://fontawesome.com/license/free).
