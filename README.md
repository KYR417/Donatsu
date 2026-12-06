# AnimeApp

Aplikasi Android offline untuk membaca light novel (EPUB) dengan ッツ Ebook Reader (ttsu),
nanti ditambah kamus offline, ekspor ke Anki, manga, dan anime dengan subtitle.

## Isi folder

| Folder | Isi |
|---|---|
| `android/` | Aplikasi Android (Kotlin + WebView) |
| `patches/` | Perubahan kita pada ttsu (hanya: menghapus tombol "Report an Issue") |
| `ttsu-reader/` | Salinan kode ttsu dari GitHub (tidak disimpan di repositori ini) |

## Cara build dari awal

```powershell
git clone https://github.com/ttu-ttu/ebook-reader.git ttsu-reader
cd ttsu-reader
git checkout e7ec1d26   # versi ttsu yang sudah diuji
git apply ..\patches\ttsu-remove-report-button.patch
npx pnpm@10 install
npx pnpm@10 build
cd ..\android
.\gradlew.bat assembleDebug
```

APK hasil build: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Lisensi

ttsu: BSD-3-Clause, Copyright (c) ッツ Reader Authors. Teks lisensinya ikut di dalam aplikasi
(`assets/ttsu/TTSU_LICENSE.txt`).
