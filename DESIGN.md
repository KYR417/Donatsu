# Desain Donatsu

Arah tampilan untuk semua halaman Donatsu: Beranda, Tonton, Baca, Setelan, Player, dan popup kamus.
Bentuk dan warnanya mengikuti [shadcn/ui](https://github.com/shadcn-ui/ui) (lisensi MIT), dipilih
langsung oleh pemilik aplikasi. Yang diambil nilai dan bentuknya, bukan kodenya: shadcn/ui memakai React.

Dibaca sebagai: aplikasi HP untuk orang yang belajar bahasa Jepang lewat anime dan buku, dengan gaya
netral shadcn. Dial: ENERGY 2 / RHYTHM 2 / MOTION 2

Warna ada di empat tempat yang harus selalu sama: `assets/player/theme.css`, `app.scss` (ttsu),
`animeapp.css` (Yomitan), dan `AppTheme.palette`. Bentuk kontrol Player ada di `assets/player/ui.css`.

## 1. Keputusan dan alasannya

- **Warna netral:** gambar anime dan sampul buku menjadi satu-satunya yang berwarna ramai.
- **Tombol utama putih (hitam di mode terang):** paling menonjol tanpa memakai warna aksen.
- **Aksen hanya untuk kemajuan dan pilihan aktif:** warna emas selalu berarti "sampai di sini" atau "ini yang dipilih".
- **Garis tipis, bukan bayangan:** batas kartu terlihat walaupun warnanya hampir sama dengan latar.
- **Sudut berbeda menurut ukuran:** benda kecil 6px, kartu 14px, supaya kontrol dan wadahnya mudah dibedakan.
- **Tinggi kontrol 44px, bukan 36px seperti shadcn:** dipakai dengan jari, bukan mouse.
- **Huruf sistem:** huruf Jepangnya sudah ada di HP dan tidak perlu diunduh.

## 2. Warna

| Peran | Gelap | Terang | Variabel di `theme.css` |
|---|---|---|---|
| Latar halaman | `#0a0a0a` | `#ffffff` | `--page`, `--gray-900` |
| Kartu, lembar, menu | `#171717` | `#ffffff` | `--glass`, `--sheet`, `--glass-strong` |
| Isian lembut (tab, hitungan) | `#262626` | `#f5f5f5` | `--muted` |
| Ditekan, dipilih | `#303030` | `#ebebeb` | `--selected-tint` |
| Tombol utama | `#fafafa` | `#171717` | `--primary` |
| Teks di tombol utama | `#171717` | `#fafafa` | `--primary-ink` |
| Garis kartu | putih 10% | `#e5e5e5` | `--glass-border` |
| Garis kolom dan tombol | putih 15% | `#e0e0e0` | `--input` |
| Cincin fokus | `#737373` | `#8c8c8c` | `--ring` |
| Teks utama | `#fafafa` | `#0a0a0a` | `--gray-100` |
| Teks kedua | `#a1a1a1` | `#636363` | `--gray-300`, `--gray-400` |
| Pesan salah | `#f98b8f` | `#b3262b` | `--error-text` |

### Aksen

- Aksen dan warna bar waktu dipilih pengguna di Setelan. Selalu pakai `--accent-fill`, `--accent-ink`,
  `--accent`, dan `--seek`. Jangan menulis kode warnanya langsung.
- Dipakai untuk: kemajuan menonton atau membaca, tab aktif, pilihan aktif, sakelar yang menyala,
  penggeser. Tidak untuk tombol utama dan tautan.
- Warna teks di atas aksen (hitam atau putih) dihitung di `AppTheme.ink`, paling rendah 4.5 : 1.
- Warna dari poster boleh mewarnai kartu dan halaman anime itu saja, dengan lapisan gelap di belakang teks.

## 3. Huruf

`system-ui, Roboto, 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif`

| Peran | Ukuran | Tebal |
|---|---|---|
| Judul halaman | 26px | 600 |
| Judul anime | 22px | 600 |
| Judul bagian | 18px | 600 |
| Nama di daftar | 16px | 500 |
| Teks tombol | 15px | 500 |
| Keterangan | 14px | 400 |
| Label kecil | 12px | 500 |

- Teks terkecil 12px. Judul Jepang boleh dua baris.
- Teks tombol ditulis biasa ("Lanjutkan"), bukan HURUF BESAR semua.

## 4. Bentuk dan jarak

Jarak kelipatan 4: 4, 8, 12, 16, 24, 32. Tepi halaman 16px.

| Bagian | Sudut |
|---|---|
| Isi menu, pilihan dalam tab, sampul kecil | 6px (`--radius-sm`) |
| Tombol, kolom, gambar episode, menu | 8px (`--radius-md`) |
| Dialog, wadah pilihan | 10px (`--radius-lg`) |
| Kartu, lembar dari bawah, navigasi bawah, tombol tambah | 14px (`--radius-xl`) |
| Label fakta, sakelar, garis kemajuan | bulat penuh |
| Tombol di atas video, foto tokoh di subtitle | lingkaran |

Daerah sentuh paling kecil 44 x 44px. Kalau gambarnya harus lebih kecil, daerahnya diperluas dengan `::after`.

## 5. Kedalaman

- Kartu: garis 1px, tanpa bayangan.
- Bayangan hanya untuk benda yang mengambang di atas halaman: tombol tambah, navigasi bawah, menu, dialog, pesan singkat.
- Tidak ada efek kaca buram.

## 6. Bagian-bagian

- **Tombol utama:** satu per layar (tombol tambah tidak dihitung). Teksnya menyebut hasilnya: "Unduh 3 video".
- **Tombol tambah:** kotak bersudut 14px; menjadi lingkaran selama menunya terbuka.
- **Tombol kedua:** garis `--input`, isi hampir sama dengan latar.
- **Kartu anime:** gambar mengisi latar, lapisan gelap di bawah teks, logo atau judul, satu baris keterangan.
- **Kartu lanjutkan:** adegan saat video terakhir ditutup, gelap hanya di bagian bawah tempat tulisan.
- **Tab Tonton:** baris geser berisi paling banyak 7 anime terbaru, lalu semua anime berupa poster, 2 per baris.
- **Kartu buku:** di tab Baca sampul di atas dan judul di bawahnya, 3 per baris. Di Beranda sampul di kiri.
- **Baris episode:** gambar 16:9, judul episode dari metadata, tanggal tayang dan lama. Nama file hanya
  kalau animenya tidak dikenal. Tidak ada keterangan subtitle.
- **Tautan:** warna teks dengan garis bawah.
- **Keadaan kosong:** satu kalimat yang menjelaskan, ditambah tombol untuk langkah berikutnya.
- **Ikon:** Phosphor, dari `icons.js`. Bukan emoji.

## 7. Player dan halaman baca

- Saat video berputar, kontrol bersembunyi. Panggung video tetap gelap di kedua mode.
- Subtitle harus terbaca di atas gambar terang maupun gelap. Gayanya mengikuti Setelan.
- Halaman baca tanpa hiasan. Ukuran, jarak, dan tema baca mengikuti Setelan pengguna.
- Popup kamus mengikuti halaman di bawahnya; halaman pencarian kamus mengikuti tema aplikasi.

## 8. Gerakan

- Singkat: 150 sampai 320 ms, dengan kurva di `motion.css`.
- Gerakan menjelaskan asal dan tujuan, misalnya lembar naik dari bawah. Tidak ada hiasan yang bergerak terus.
- Ikuti pengaturan HP "kurangi gerakan" (`prefers-reduced-motion`).

## 9. Mudah dibaca

- Kontras teks paling rendah 4.5 : 1. Teks besar, ikon, dan cincin fokus 3 : 1.
- Keadaan tidak boleh dibedakan dengan warna saja. Tambahkan bentuk, centang, atau teks.
- Teks harus muat dalam bahasa Indonesia, Inggris, dan Jepang.

## 10. Jangan

- Gradasi hiasan, cahaya neon, kaca buram.
- Label di atas judul yang hanya mengulang isi tombolnya.
- Kartu di dalam kartu di dalam kartu.
- Semua benda dibuat bulat penuh.
- Teks abu-abu di atas gambar tanpa lapisan gelap.
