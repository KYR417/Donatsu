# Desain Donatsu

Arah tampilan untuk semua halaman Donatsu: Beranda, Tonton, Baca, Setelan, Player, dan popup kamus.
Gayanya mengambil ide dari Spotify (latar hampir hitam, tombol bulat, gambar yang menonjol), lalu
disesuaikan untuk menonton anime dan membaca teks Jepang.

Status: semua halaman sudah mengikuti file ini. Warnanya ada di empat tempat yang harus selalu sama:
`assets/player/theme.css`, `app.scss` (ttsu), `animeapp.css` (Yomitan), dan `AppTheme.palette`.

Dial: ENERGY 2 / RHYTHM 2 / MOTION 2

## 1. Suasana

- Seperti ruang menonton yang gelap: antarmuka mundur, gambar anime dan sampul buku yang terlihat.
- Warna datang dari gambar. Antarmukanya sendiri abu-abu netral, ditambah satu warna aksen.
- Tenang dan rapi. Ini aplikasi yang dipakai tiap hari, bukan halaman iklan.
- Jangan memakai nama, logo, huruf, atau warna hijau Spotify.

## 2. Warna

### Mode gelap (bawaan)

| Peran | Warna | Variabel di `theme.css` |
|---|---|---|
| Latar halaman | `#121212` | `--page`, `--gray-900` |
| Kartu, bilah navigasi | `#1c1c1c` | `--glass` |
| Lembar dari bawah, dialog | `#242424` | `--sheet` |
| Menu dan pesan singkat | `#2a2a2a` | `--glass-strong` |
| Kolom isian | `#2a2a2a` | `--field` |
| Tombol biasa | `#333333` | `--button` |
| Baris terpilih | `#333333` | `--selected-tint` |
| Teks utama | `#f5f5f5` | `--gray-100` |
| Teks kedua | `#b3b3b3` | `--gray-300`, `--gray-400` |
| Garis tipis | `rgba(255, 255, 255, 0.08)` | `--glass-border` |
| Pesan salah | `#f98b8f` | `--error-text` |

### Mode terang

| Peran | Warna | Variabel di `theme.css` |
|---|---|---|
| Latar halaman | `#ffffff` | `--page`, `--gray-900` |
| Kartu, kolom isian | `#f3f3f3` | `--glass`, `--field` |
| Lembar, menu, pesan singkat | `#ffffff` | `--sheet`, `--glass-strong` |
| Tombol biasa | `#e6e6e6` | `--button` |
| Teks utama | `#1a1a1a` | `--gray-100` |
| Teks kedua | `#5c5c5c` | `--gray-300`, `--gray-400` |
| Garis tipis | `rgba(0, 0, 0, 0.1)` | `--glass-border` |
| Pesan salah | `#b3262b` | `--error-text` |

### Aksen

- Aksen dan warna garis waktu dipilih pengguna di Setelan. Selalu pakai `--accent-fill`,
  `--accent-ink`, `--accent`, dan `--seek`. Jangan menulis kode warnanya langsung.
- Aksen hanya untuk: tombol utama, tab yang aktif, kemajuan menonton atau membaca, pilihan aktif.
- Satu layar cukup punya satu tombol utama. Tombol tambah (+) tidak dihitung.
- Warna dari poster boleh mewarnai kartu dan halaman anime itu saja, dengan lapisan gelap di
  belakang teks.

## 3. Huruf

- Huruf: `system-ui, Roboto, 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif`. Tidak ada huruf unduhan.
- Judul Jepang boleh dua baris. Jangan dipotong di tengah kalau masih ada tempat.

| Peran | Ukuran | Tebal |
|---|---|---|
| Judul halaman | 28px | 700 |
| Judul bagian | 22px | 700 |
| Judul kartu | 18px | 600 |
| Isi | 16px | 400 |
| Teks tombol | 15px | 600 |
| Keterangan | 14px | 400 |
| Label kecil | 12px | 600 |

- Teks terkecil 12px.
- Teks tombol ditulis biasa ("Lanjutkan"), bukan HURUF BESAR semua.
- Jarak baris: 1.3 untuk judul, 1.5 untuk isi. Subtitle dan halaman baca mengikuti Setelan.

## 4. Bentuk dan jarak

- Jarak kelipatan 4: 4, 8, 12, 16, 24, 32. Tepi halaman 16px.

| Bagian | Sudut |
|---|---|
| Tombol, chip, kolom pencarian, navigasi bawah | bulat penuh (`999px`) |
| Tombol putar dan tombol ikon | lingkaran (`50%`) |
| Lembar dan dialog | 20px |
| Kartu besar | 16px |
| Menu, baris daftar, gambar episode | 12px |
| Poster kecil, sampul buku | 8px |

- Daerah sentuh paling kecil 44 x 44px, walaupun ikonnya lebih kecil.

## 5. Kedalaman

- Kedalaman terutama dari beda warna: halaman, lalu kartu, lalu lembar.
- Bayangan hanya untuk benda yang mengambang:
  - tombol tambah dan navigasi bawah: `0 4px 12px rgba(0, 0, 0, 0.4)`
  - menu, lembar, dialog: `0 8px 24px rgba(0, 0, 0, 0.5)`
- Di mode terang, pakai sepertiga kekuatannya.
- Kartu biasa tidak diberi bayangan dan tidak diberi garis tepi.

## 6. Bagian-bagian

- **Tombol utama:** isi aksen, tinggi 48px, bulat penuh. Teksnya menyebut hasilnya: "Unduh 3 video".
- **Tombol kedua:** isi `--button`, bentuk sama, tanpa garis tepi.
- **Kartu anime:** gambar mengisi latar, lapisan gelap di bawah teks, judul atau logo anime, lalu
  satu baris keterangan.
- **Kartu buku:** sampul di kiri, judul, persen yang sudah dibaca, dan garis kemajuan. Sama di
  Beranda dan tab Baca. Buku tidak digambar sebagai benda tiga dimensi.
- **Baris episode:** gambar 16:9 di kiri, judul, satu baris keterangan. Kemajuan berupa garis tipis
  di bawah gambar.
- **Lembar:** muncul dari bawah, judul di kiri, tombol tutup di kanan.
- **Navigasi bawah:** empat tab dengan ikon dan nama. Yang aktif berisi warna aksen.
- **Keadaan kosong:** satu kalimat yang menjelaskan, ditambah tombol untuk langkah berikutnya.
- **Ikon:** Phosphor, dari `icons.js`. Bukan emoji.

## 7. Player dan halaman baca

- Saat video berputar, kontrol bersembunyi. Yang terlihat hanya video dan subtitle.
- Warna panggung video tetap gelap di kedua mode.
- Subtitle harus terbaca di atas gambar terang maupun gelap. Gayanya mengikuti Setelan.
- Halaman baca lapang, tanpa hiasan. Ukuran, jarak, dan tema baca mengikuti Setelan pengguna.
- Popup kamus memakai warna yang sama. Kata dan cara bacanya paling menonjol.

## 8. Gerakan

- Singkat: 150 sampai 320 ms. Pakai kurva yang ada di `motion.css` (`--ease-out`, `--ease-move`).
- Gerakan menjelaskan asal dan tujuan, misalnya lembar naik dari bawah. Tidak ada yang bergerak terus.
- Ikuti pengaturan HP "kurangi gerakan" (`prefers-reduced-motion`).

## 9. Mudah dibaca

- Kontras teks paling rendah 4.5 : 1 terhadap latarnya. Teks besar dan ikon 3 : 1.
- Keadaan tidak boleh dibedakan dengan warna saja. Tambahkan ikon, centang, atau teks.
- Teks harus tetap muat dalam bahasa Indonesia, Inggris, dan Jepang.

## 10. Jangan

- Gradasi ungu atau biru sebagai hiasan, cahaya neon, efek kaca buram di semua kartu.
- Kartu di dalam kartu di dalam kartu.
- Emoji sebagai ikon.
- Lebih dari satu warna aksen di satu layar.
- Teks abu-abu di atas gambar tanpa lapisan gelap.

---

Titik awal: desain "Spotify" dari [awesome-design-md](https://github.com/VoltAgent/awesome-design-md)
(VoltAgent, lisensi MIT). Donatsu tidak terkait dengan Spotify.
