// The app's language: Indonesian ("id"), English ("en") or Japanese ("ja"), chosen in the User tab.
//
// The app injects this script into every page of ours (Player, User tab, ttsu) before
// anything is drawn. It looks up each visible text in PAIRS below and replaces it when it is in
// the other language, so the pages themselves don't need to know about languages, and
// switching works at once, without reloading. Texts that are not listed stay as they are.
//
// PAIRS: [Indonesian, English, other English spellings...].
//   {d} a number (decimal comma in Indonesian, decimal point in English)
//   {x} any text (translated too, if it is listed)
// The Japanese is in i18n-ja.js, which the app runs just before this.
(function () {
  if (window.AnimeAppI18n || location.hostname.startsWith('yomitan.')) return;

  const PAIRS = [
    // ---- Player: start screen ----
    ["Belum ada video", "No videos yet"],
    ["Ketuk tombol + untuk memutar video dari HP", "Tap the + button to play a video from your phone"],
    ["atau dari magnet link.", "or from a magnet link."],
    ["Sedang diunduh", "Downloading"],
    ["Riwayat", "History"],
    ["Buka video", "Open video"],
    ["Tutup daftar", "Hide list"],
    ["Buka daftar", "Show list"],
    ["Putar dari magnet link", "Play from a magnet link"],
    ["Tempel magnet link…", "Paste a magnet link…"],
    ["Putar", "Play"],
    ["Tutup", "Close"],
    ["Tonton lagi", "Watch again"],
    ["Pilihan lain", "More options"],
    ["Hapus dari riwayat", "Remove from history"],
    ["Dihapus dari riwayat. File videonya tetap ada.", "Removed from history. The video file is still there."],
    ["Selesai ditonton", "Finished"],
    ["Berhenti di {x}", "Stopped at {x}"],
    ["Belum ditonton", "Not watched yet"],
    ["sudah disinkron", "synced"],
    // ---- Player: adding many videos (folder, zip) ----
    ["Buka folder", "Open folder"],
    ["Membuka zip…", "Opening zip…"],
    ["Folder ini tidak bisa dibaca.", "This folder can't be read."],
    ["File RAR / 7z belum bisa dibuka. Ekstrak dulu, lalu pilih foldernya.", "RAR / 7z files can't be opened yet. Extract them first, then pick the folder."],
    ["Tidak ada video yang bisa ditambahkan.", "No videos to add."],
    ["{d} video ditambahkan. File RAR / 7z dilewati: ekstrak dulu.", "Videos added: {d}. RAR / 7z files were skipped: extract them first."],
    ["{d} video ditambahkan", "Videos added: {d}"],
    ["Video ini sudah ada di daftar.", "These videos are already in the list."],
    ["Salin video dari zip?", "Copy videos out of the zip?"],
    ["Video di dalam zip ini dikompres. Supaya bisa diputar, videonya disalin keluar dulu ke folder Movies/Donatsu. Zip-nya boleh dihapus setelah itu.", "The videos in this zip are compressed. To play them, they are first copied out to the Movies/Donatsu folder. You can delete the zip afterwards."],
    ["Perlu {x} · ruang kosong {x}", "Needs {x} · {x} free"],
    ["Perlu {x}", "Needs {x}"],
    ["Salin", "Copy"],
    ["Menyalin video…", "Copying videos…"],
    ["Ruang HP penuh. Sebagian video tidak tersalin.", "The phone is full. Some videos were not copied."],
    ["Video di zip tidak bisa disalin.", "The videos in the zip could not be copied."],
    // ---- Player: collections (AniList) ----
    ["Episode {d} · {d} menit tersisa", "Episode {d} · {d} min left"],
    ["{d} menit tersisa", "{d} min left"],
    ["Lanjutkan", "Continue"],
    ["Koleksi", "Collections"],
    // ---- Setelan: groups, pages, search ----
    ["Tampilan", "Appearance"],
    ["Umum", "General"],
    ["Menonton", "Watching"],
    ["Bahasa dan nama", "Language and name"],
    ["Tema, warna, ikon aplikasi", "Theme, colours, app icon"],
    ["Bahasa aplikasi, nama di layar utama", "App language, name on the home screen"],
    ["Judul, poster, dan gambar episode", "Titles, posters and episode pictures"],
    ["Pasang dan urutkan kamus", "Add and reorder dictionaries"],
    ["Popup kamus", "Dictionary popup"],
    ["Warna, huruf, dan ukuran popup", "Popup colour, font and size"],
    ["Cari setelan", "Search settings"],
    ["Tidak ada setelan yang cocok.", "No settings match."],
    // ---- Home ----
    ["Beranda", "Home"],
    ["Cari kata di kamus", "Search the dictionary"],
    ["Persiapan", "Set up"],
    ["{d} dari {d} selesai", "{d} of {d} done"],
    ["Sembunyikan", "Hide"],
    ["Pasang kamus", "Add a dictionary"],
    ["Sambungkan AnkiDroid", "Connect AnkiDroid"],
    ["Simpan kata jadi kartu hafalan", "Save words as flashcards"],
    ["Tambah video", "Add a video"],
    ["File EPUB dari HP", "EPUB files on your phone"],
    ["Video dan subtitle dari HP", "Videos and subtitles on your phone"],
    ["Pilih video", "Pick a video"],
    ["Pilih buku", "Pick a book"],
    ["Video dan buku yang sudah dibuka muncul di sini.", "Videos and books you have opened show up here."],
    ["{d}% dibaca", "{d}% read"],
    ["Belum dibaca", "Not read yet"],
    ["Baru dibuka", "Just opened"],
    ["7 hari terakhir", "Last 7 days"],
    ["Kemarin", "Yesterday"],
    ["menit menonton", "minutes watched"],
    ["karakter dibaca", "characters read"],
    ["kartu dibuat", "cards made"],
    ["Menit menonton dan membaca per hari", "Minutes watched and read per day"],
    ["Tinggi batang: menit menonton dan membaca", "Bar height: minutes watched and read"],
    ["Catatan membaca belum menyala. Nyalakan di Setelan.", "Reading statistics are off. Turn them on in Settings."],
    ["{d} kartu perlu diulang", "{d} cards to review"],
    ["Tidak ada kartu yang perlu diulang", "No cards to review"],
    ["{d} kartu baru", "{d} new cards"],
    ["Buka AnkiDroid", "Open AnkiDroid"],
    ["Cari teks yang disalin", "Search copied text"],
    ["Cari kata", "Search a word"],
    ["Belum ada teks yang disalin", "Nothing has been copied yet"],
    ["Pilih gambar judul", "Choose a title picture"],
    ["Pakai gambar judul", "Show title as picture"],
    ["Pakai judul tulisan", "Show title as text"],
    ["File ini bukan gambar.", "This file is not a picture."],
    ["Info dan gambar dari AniList, Kitsu, dan TheTVDB", "Info and pictures from AniList, Kitsu and TheTVDB"],
    ["Mau ditampilkan seperti apa?", "How should they be shown?"],
    ["{d} video siap ditambahkan", "Videos ready to add: {d}"],
    ["Pakai info anime", "Use anime info"],
    ["Pakai nama file", "Use file names"],
    ["Mencari di AniList…", "Searching AniList…"],
    ["{d} judul dalam satu koleksi", "{d} titles in one collection"],
    ["Sedang offline. Infonya dicari nanti saat ada internet.", "You're offline. The info is looked up once there is internet."],
    ["Tidak ditemukan. Bisa dicari sendiri nanti dari menu ⋮.", "Nothing found. You can search for it later from the ⋮ menu."],
    ["AniList belum bisa dihubungi. Infonya dicari nanti.", "AniList can't be reached right now. The info is looked up later."],
    ["Bisa diganti lagi kapan saja dari menu ⋮ di halamannya.", "You can change this any time from the ⋮ menu on its page."],
    ["Menyimpan info anime…", "Saving anime info…"],
    ["Hapus semua dari riwayat", "Remove all from history"],
    ["Hapus semua dari riwayat?", "Remove all from history?"],
    ["{d} video di grup ini dihapus dari riwayat, termasuk posisi tontonnya. File videonya di HP tetap ada.", "The {d} videos in this group are removed from history, including where you stopped. The video files stay on the phone."],
    ["{d} video dihapus dari riwayat", "Videos removed from history: {d}"],
    ["Mulai menonton", "Start watching"],
    ["Tonton berikutnya", "Watch next"],
    ["Ditonton {d}/{d}", "Watched {d}/{d}"],
    ["Episode", "Episodes"],
    ["{d} menit", "{d} min"],
    ["Detail", "Details"],
    ["Genre", "Genres"],
    ["Studio", "Studio"],
    ["Sumber cerita", "Source"],
    ["Cerita asli", "Original story"],
    ["Tayang", "Aired"],
    ["Durasi", "Length"],
    ["Judul Inggris", "English title"],
    ["Semua anime", "All anime"],
    ["Video lain", "Other videos"],
    ["{d} video di HP", "Videos on this phone: {d}"],
    ["Bukan anime ini? Cari lagi", "Wrong anime? Search again"],
    ["Keluarkan dari koleksi", "Remove from collection"],
    ["Episode di HP", "Episodes on this phone"],
    ["Episode {d}", "Episode {d}"],
    ["Info dan gambar dari AniList", "Info and pictures from AniList"],
    ["Info dan gambar dari AniList dan Kitsu", "Info and pictures from AniList and Kitsu"],
    ["Cari anime", "Find anime"],
    ["Judul anime…", "Anime title…"],
    ["Cari", "Search"],
    ["Bukan anime, jangan dikelompokkan", "Not an anime, don't group it"],
    ["Mencari…", "Searching…"],
    ["Tidak bisa terhubung ke AniList. Periksa internet.", "Can't reach AniList. Check your internet connection."],
    ["Tidak ditemukan. Coba judul lain (romaji atau Jepang).", "Nothing found. Try another title (romaji or Japanese)."],
    ["Menyimpan…", "Saving…"],
    ["Cari info anime", "Find anime info"],
    ["TV pendek · {x}", "TV short · {x}"],
    ["Film · {x}", "Movie · {x}"],
    ["Spesial · {x}", "Special · {x}"],
    ["Musik · {x}", "Music · {x}"],
    ["{d} ep", "{d} ep"],
    // Subtitles from Jimaku
    ["Subtitle Jimaku", "Jimaku subtitles"],
    ["API key untuk mencari subtitle Jepang", "API key for finding Japanese subtitles"],
    ["API key Jimaku", "Jimaku API key"],
    ["API key tersimpan", "API key saved"],
    ["Dengan API key, subtitle Jepang bisa dicari langsung saat menonton: tekan tombol melayang, lalu Cari di Jimaku.", "With an API key you can find Japanese subtitles while watching: tap the floating button, then Search Jimaku."],
    ["Key-nya gratis. Masuk ke jimaku.cc, buka halaman akun, lalu buat API key. Key hanya disimpan di HP ini dan hanya dikirim ke jimaku.cc.", "The key is free. Sign in at jimaku.cc, open the account page and create an API key. It is only kept on this phone and only sent to jimaku.cc."],
    ["Buka jimaku.cc", "Open jimaku.cc"],
    ["Memeriksa key…", "Checking the key…"],
    ["Cari di Jimaku", "Search Jimaku"],
    ["Subtitle dari Jimaku", "Subtitles from Jimaku"],
    ["Masukkan API key Jimaku sekali saja. Key-nya gratis: masuk ke jimaku.cc, buka halaman akun, lalu buat API key.", "Enter your Jimaku API key once. It is free: sign in at jimaku.cc, open the account page and create an API key."],
    ["Semua file", "All files"],
    ["Di sini hanya ada file arsip (zip, 7z), yang belum bisa dibuka langsung.", "There are only archives here (zip, 7z), which can't be opened directly yet."],
    ["Belum ada subtitle untuk judul ini.", "There are no subtitles for this title yet."],
    ["Tidak ada file khusus episode {d}. Ini semua filenya.", "No files just for episode {d}. These are all of them."],
    ["{d} file arsip (zip, 7z) tidak ditampilkan.", "Archives not shown (zip, 7z): {d}."],
    ["Mengunduh subtitle…", "Downloading the subtitles…"],
    ["Jimaku tidak bisa dihubungi. Periksa internet.", "Can't reach Jimaku. Check your internet."],
    ["API key ditolak Jimaku. Periksa lagi key-nya.", "Jimaku refused the API key. Check it again."],
    ["Terlalu banyak permintaan ke Jimaku. Coba lagi sebentar lagi.", "Too many requests to Jimaku. Try again in a moment."],
    ["Jimaku sedang bermasalah. Coba lagi nanti.", "Jimaku is having trouble. Try again later."],
    ["Info anime", "Anime info"],
    ["Ambil dari internet", "Get from the internet"],
    ["Judul dari nama file dicari di AniList (poster dan info seri) dan Kitsu dan TheTVDB (judul dan gambar episode). Logo judul dari TheTVDB dan Metahub. Yang sudah tersimpan tetap tampil saat offline.", "Titles from file names are looked up on AniList (posters and series info) and Kitsu and TheTVDB (episode titles and pictures). Title logos come from TheTVDB and Metahub. What was saved still shows offline."],
    ["baru saja", "just now"],
    ["kemarin", "yesterday"],
    ["{d} menit lalu", "{d} min ago"],
    ["{d} jam lalu", "{d} h ago"],
    ["{d} hari lalu", "{d} days ago"],
    ["Video ini tidak ditemukan lagi (dipindah atau dihapus). Pilih ulang filenya.", "This video can't be found any more (moved or deleted). Pick the file again."],
    ["Pilih juga file videonya.", "Pick the video file too."],
    ["Video ini tidak bisa diputar (format tidak didukung).", "This video can't be played (unsupported format)."],
    ["Diputar sambil diunduh.", "Playing while it downloads."],
    // ---- Player: downloads ----
    ["Gagal.", "Failed."],
    ["Mencari daftar file…", "Looking up the file list…"],
    ["{x}/dtk", "{x}/s"],
    ["{d} video di grup ini dihapus dari riwayat, termasuk posisi tontonnya. {d} video dari magnet link ikut terhapus dari HP.", "Videos in this group removed from history, including where you stopped: {d}. Videos from magnet links also deleted from the phone: {d}."],
    ["Hapus video", "Delete video"],
    ["Hapus video ini?", "Delete this video?"],
    ["Video dari magnet link hanya tersimpan di aplikasi ini, jadi filenya ikut terhapus.", "Videos from magnet links are only kept in this app, so the file is deleted too."],
    ["Video dihapus.", "Video deleted."],
    ["Menyiapkan unduhan…", "Preparing the download…"],
    ["Unduhan belum bisa dimulai. Periksa internet.", "The download can't start yet. Check your internet."],
    ["Pilih episode", "Choose episodes"],
    ["Pilih episode lain", "Choose more episodes"],
    ["Mulai mengunduh. Episode bisa langsung diputar.", "Download started. The episodes can be played right away."],
    ["Semua video", "All videos"],
    ["Unduh", "Download"],
    ["Unduh {d} video · {x}", "Download {d} · {x}"],
    ["Ruang HP tidak cukup. Tersisa {x}.", "Not enough space on the phone. {x} left."],
    ["Pelacak dan pengguna torrent lain bisa melihat alamat IP-mu saat mengunduh.", "Trackers and other torrent users can see your IP address while you download."],
    ["{d} video · ketuk untuk memilih", "{d} videos · tap to choose"],
    ["Hentikan dan hapus {d} video yang belum selesai diunduh?", "Stop and delete the {d} unfinished downloads?"],
    ["{x} · sudah ada", "{x} · already here"],
    ["Lanjut", "Next"],
    ["Satu video langsung diputar. Kalau isinya banyak, kamu bisa memilih episodenya.", "A single video plays right away. If there are several, you can choose the episodes."],
    ["Belum diunduh · {x}", "Not downloaded · {x}"],
    ["{d} video", "{d} videos"],
    ["{d}% dari {x} peer", "{d}% of {x} peers"],
    ["Hapus torrent dan filenya", "Delete the torrent and its files"],
    ["Hapus \"{x}\" beserta file yang sudah diunduh?", "Delete \"{x}\" and its downloaded files?"],
    ["Ini bukan magnet link (harus diawali \"magnet:?\").", "This is not a magnet link (it must start with \"magnet:?\")."],
    ["Tidak ada yang membagikan torrent ini (waktu habis).", "Nobody is sharing this torrent (timed out)."],
    ["Torrent ini kosong.", "This torrent is empty."],
    ["Tidak ada file video di torrent ini.", "There is no video file in this torrent."],
    ["Torrent tidak bisa dimulai.", "The torrent could not be started."],
    ["Gagal memulai torrent.", "Could not start the torrent."],
    // ---- Player: watching ----
    ["Buat kartu", "Make card"],
    ["Buat kartu Anki dari adegan ini", "Make an Anki card from this scene"],
    ["Ganti subtitle", "Change subtitles"],
    ["Daftar subtitle", "Subtitle list"],
    ["Panel subtitle", "Subtitle panel"],
    ["Subtitle", "Subtitles"],
    ["Putar / jeda", "Play / pause"],
    ["Baris sebelumnya", "Previous line"],
    ["Baris berikutnya", "Next line"],
    ["Kecepatan", "Speed"],
    ["Tampilkan subtitle", "Show subtitles"],
    ["Layar penuh", "Full screen"],
    ["Atur", "Adjust"],
    ["Kembali ke riwayat", "Back to history"],
    ["{d} baris", "{d} lines"],
    ["Cari subtitle", "Search subtitles"],
    ["Atur subtitle", "Subtitle settings"],
    ["Sinkron", "Sync"],
    ["Sinkronkan subtitle dengan video", "Sync the subtitles with the video"],
    ["Belum ada subtitle.", "No subtitles yet."],
    ["Pilih subtitle", "Pick subtitles"],
    ["Putar dari baris ini", "Play from this line"],
    ["Buat kartu dari baris ini", "Make a card from this line"],
    ["Subtitle dimuat: {d} baris", "Subtitles loaded: {d} lines"],
    ["File subtitle tidak bisa dibaca.", "The subtitle file can't be read."],
    ["Lanjut dari {x}", "Continuing from {x}"],
    ["Video tidak bisa dibaca.", "The video can't be read."],
    ["0,75x", "0.75x"],
    ["1,25x", "1.25x"],
    ["1,5x", "1.5x"],
    // ---- Player: subtitle sync ----
    ["Sinkron otomatis", "Automatic sync"],
    ["Otomatis", "Automatic", "Auto"],
    ["Subtitle video", "Video subtitles"],
    ["Suara", "Audio"],
    ["Sinkronkan", "Sync now"],
    ["Kembalikan waktu asli", "Restore original timing"],
    ["Hasil sinkron sebelumnya dipakai.", "Using the previous sync result."],
    ["Cocokkan dengan suara video. Kalau suaranya kurang jelas, pakai subtitle bawaan video.", "Matches the video's audio. If that is not clear enough, it uses the video's own subtitles."],
    ["Cocokkan dengan subtitle bawaan video (bahasa apa saja). Cepat, tapi hasilnya ikut meleset kalau subtitle itu meleset.", "Matches the video's own subtitles (any language). Fast, but if those are off, the result is off too."],
    ["Cocokkan hanya dengan suara orang bicara di video.", "Matches only the speech in the video."],
    ["Cocokkan dengan suara video. Kalau suaranya kurang jelas, pakai subtitle bawaan video. {x}", "Matches the video's audio. If that is not clear enough, it uses the video's own subtitles. {x}"],
    ["Cocokkan dengan subtitle bawaan video (bahasa apa saja). Cepat, tapi hasilnya ikut meleset kalau subtitle itu meleset. {x}", "Matches the video's own subtitles (any language). Fast, but if those are off, the result is off too. {x}"],
    ["Cocokkan hanya dengan suara orang bicara di video. {x}", "Matches only the speech in the video. {x}"],
    ["Video ini punya subtitle bawaan.", "This video has its own subtitles."],
    ["Video ini tidak punya subtitle bawaan.", "This video has no subtitles of its own."],
    ["Buka videonya dulu.", "Open the video first."],
    ["Buka subtitle dulu.", "Open subtitles first."],
    ["Menyinkronkan subtitle…", "Syncing subtitles…"],
    ["Waktu yang cocok tidak ditemukan, jadi subtitle tidak diubah. Mungkin subtitle ini untuk episode lain.", "No matching times were found, so the subtitles were left as they were. They may be for another episode."],
    ["Membaca subtitle di video… {x}", "Reading the video's subtitles… {x}"],
    ["Membaca suara video… {x}", "Reading the video's audio… {x}"],
    ["Mendengarkan suara video… {x}", "Listening to the video's audio… {x}"],
    ["Patokan: {x}. Subtitle sudah pas, tidak ada yang digeser.", "Reference: {x}. The subtitles already fit, nothing was shifted."],
    ["Patokan: {x}. Semua baris digeser {x}.", "Reference: {x}. All lines shifted by {x}."],
    ["Patokan: {x}. {x}; baris lain sudah pas.", "Reference: {x}. {x}; other lines already fit."],
    ["Patokan: {x}. {x}.", "Reference: {x}. {x}."],
    ["subtitle bawaan video", "the video's own subtitles"],
    ["suara video", "the video's audio"],
    ["{x}; baris {x} digeser {x}", "{x}; lines {x} shifted by {x}"],
    ["Baris {x} digeser {x}", "Lines {x} shifted by {x}"],
    ["baris {x} digeser {x}", "lines {x} shifted by {x}"],
    ["{d} dtk", "{d} s"],
    ["{d} detik", "{d} seconds"],
    ["Sinkron subtitle berhasil!", "Subtitles synced!"],
    ["Subtitle sudah pas dengan video.", "The subtitles already fit the video."],
    ["Sinkron gagal.", "Sync failed."],
    ["Waktu asli subtitle dikembalikan.", "Original subtitle timing restored."],
    ["Video ini tidak punya subtitle bawaan (hanya file MKV yang dibaca).", "This video has no subtitles of its own (only MKV files are read)."],
    ["Subtitle bawaan video terlalu sedikit untuk dipakai.", "The video's own subtitles are too few to use."],
    ["Video ini tidak punya subtitle bawaan. Pakai mode \"Suara\".", "This video has no subtitles of its own. Use \"Audio\" mode."],
    ["Trek suara video ini tidak bisa dibaca.", "This video's audio track can't be read."],
    ["Browser ini tidak bisa membaca suara video (WebCodecs).", "This browser can't read the video's audio (WebCodecs)."],
    ["Format suara {x} tidak didukung untuk sinkron.", "The audio format {x} is not supported for syncing."],
    ["Trek suara kosong.", "The audio track is empty."],
    ["Suara video tidak bisa dibaca ({x}).", "The video's audio can't be read ({x})."],
    ["File terlalu besar untuk sinkron suara.", "The file is too large to sync by audio."],
    ["Suara video ini tidak bisa dibaca.", "This video's audio can't be read."],
    ["Bukan file MKV yang valid.", "Not a valid MKV file."],
    ["Bukan file MKV/WebM.", "Not an MKV/WebM file."],
    // ---- Player: adjust tab ----
    ["Waktu subtitle", "Subtitle timing"],
    ["Geser kalau subtitle muncul terlalu cepat atau terlambat.", "Shift this if the subtitles appear too early or too late."],
    ["Geser:", "Shift:"],
    ["Tampilan subtitle", "Subtitle look"],
    ["Ukuran huruf", "Font size"],
    ["Ukuran huruf subtitle", "Subtitle font size"],
    ["Perkecil", "Smaller"],
    ["Perbesar", "Larger"],
    ["Latar di belakang tulisan", "Background behind the text"],
    ["Gelap", "Dark"],
    ["Terang", "Light"],
    ["Tipis", "Faint"],
    ["Tanpa latar", "No background"],
    // ---- Player: making cards ----
    ["Gambar adegan", "Scene picture"],
    ["Mengambil gambar…", "Taking the picture…"],
    ["Gambar gagal diambil.", "The picture could not be taken."],
    ["Gambar gagal dibuat.", "The picture could not be made."],
    ["Kalimat", "Sentence"],
    ["Potongan suara", "Audio clip"],
    ["+ Sebelum", "+ Before"],
    ["+ Sesudah", "+ After"],
    ["Ikutkan baris sebelumnya", "Include the previous line"],
    ["Ikutkan baris sesudahnya", "Include the next line"],
    ["Dengar", "Listen"],
    ["Belum ada baris subtitle di sini.", "There is no subtitle line here."],
    ["Sambungan ke AnkiDroid tidak tersedia.", "The connection to AnkiDroid is not available."],
    ["Suara gagal: {x}", "Audio failed: {x}"],
    ["Suara tidak terekam.", "No audio was recorded."],
    ["Menunggu…", "Waiting…"],
    ["Memeriksa kartu terakhir…", "Checking your latest card…"],
    ["(kosong)", "(empty)"],
    ["Kalimatnya masih kosong.", "The sentence is still empty."],
    ["Menunggu suara selesai direkam…", "Waiting for the audio recording to finish…"],
    ["Gambar dan suara belum ada.", "There is no picture or audio yet."],
    ["Menyimpan ke AnkiDroid…", "Saving to AnkiDroid…"],
    ["Kartu tersimpan di AnkiDroid ✓", "Card saved in AnkiDroid ✓"],
    ["Kartu tersimpan (tanpa suara)", "Card saved (without audio)"],
    ["Tipe kartu ini tidak punya kolom gambar atau audio.", "This note type has no picture or audio field."],
    ["AnkiDroid belum terpasang", "AnkiDroid is not installed"],
    ["Donatsu belum diizinkan memakai AnkiDroid", "Donatsu is not allowed to use AnkiDroid"],
    ["AnkiDroid tidak menyimpan kartunya", "AnkiDroid did not add the note"],
    ["Kartu ini sudah ada", "This card already exists", "cannot create note because it is a duplicate"],
    ["Kartu tidak bisa dibuat karena kosong", "The card is empty", "cannot create note because it is empty"],
    // ---- User tab ----
    ["Merekam… {x}", "Recording… {x}"],
    ["Lengkapi: {x}", "Add to: {x}"],
    ["Gambar diganti, suara ditambah", "Picture replaced, audio added"],
    ["Gambar dan suara ditambah", "Picture and audio added"],
    ["Kartu baru", "New card"],
    ["Kalimat, gambar, dan suara", "Sentence, picture and audio"],
    ["Warna aplikasi dan bar waktu video", "App colour and video time bar"],
    ["Warna aplikasi", "App colour"],
    ["Bar waktu video", "Video time bar"],
    ["Ikut aplikasi", "Same as the app"],
    ["Warna lain", "Another colour"],
    ["Rona", "Hue"],
    ["Kepekatan", "Saturation"],
    ["Kecerahan", "Brightness"],
    ["Lebih cepat", "Earlier"],
    ["Lebih lambat", "Later"],
    ["Selesai", "End"],
    ["Tema", "Theme"],
    ["Ikut HP", "Match phone"],
    ["Bahasa", "Language"],
    ["Ikon aplikasi", "App icon"],
    ["Berwarna", "Colour"],
    ["Garis gelap", "Dark lines"],
    ["Garis terang", "Light lines"],
    ["Ikon di layar utama berganti setelah Anda keluar dari aplikasi.", "The icon on the home screen changes after you leave the app."],
    ["Pakai gambar sendiri", "Use your own picture"],
    ["Gambar Anda menjadi ikon tambahan di layar utama. Ikon biasa tetap ada.", "Your picture becomes an extra icon on the home screen. The usual icon stays."],
    ["Gambar ini tidak bisa dipakai. Coba gambar lain.", "This picture can't be used. Try another one."],
    ["Nama aplikasi", "App name"],
    ["Nama di layar utama berganti setelah Anda keluar dari aplikasi.", "The name on the home screen changes after you leave the app."],
    ["Membaca", "Reading"],
    ["Tampilan baca", "Reading view"],
    ["Tema, huruf, ukuran, tata letak halaman", "Theme, font, size, page layout"],
    ["Urutan buku", "Book order"],
    ["Terakhir dibaca, judul, progres", "Last read, title, progress"],
    ["Waktu baca, kecepatan, karakter", "Reading time, speed, characters"],
    ["Atur statistik", "Statistics options"],
    ["Nyalakan/matikan, awal hari, target baca", "On/off, start of day, reading goals"],
    ["Kamus & Anki", "Dictionary & Anki"],
    ["Daftar kamus, tema dan huruf popup", "Dictionary list, popup theme and font"],
    ["Kartu Anki", "Anki cards"],
    ["Dek, jenis kartu, huruf kartu", "Deck, note type, card font"],
    ["Lainnya", "Other"],
    ["Cadangan", "Backup"],
    ["Ekspor dan impor semua buku", "Export and import all books"],
    ["Tentang", "About"],
    ["Menonton anime dan membaca novel dalam bahasa Jepang, mencari arti kata, lalu membuat kartu AnkiDroid. Semua berjalan di HP; internet hanya untuk info anime dan magnet link.", "Watch anime and read novels in Japanese, look up words, and make AnkiDroid cards. Everything runs on your phone; the internet is only used for anime info and magnet links."],
    ["Dibangun dengan", "Built with"],
    ["Pembaca buku · lisensi BSD-3-Clause", "Book reader · BSD-3-Clause license"],
    ["Kamus popup · lisensi GPL-3.0", "Popup dictionary · GPL-3.0 license"],
    ["Ikon · lisensi MIT", "Icons · MIT license"],
    // ---- Reader: shelf and reading menu ----
    ["Impor cadangan", "Import backup"],
    ["Rak buku", "Bookshelf"],
    ["Kembali", "Back"],
    ["Belum ada data membaca untuk {x}", "No reading data for {x}"],
    ["Lanjut baca", "Continue reading"],
    ["Tambah buku", "Add books"],
    ["Menambahkan buku", "Adding book"],
    ["Buku ditambahkan", "Book added"],
    ["{d} buku ditambahkan", "{d} books added"],
    ["Memulihkan cadangan", "Restoring backup"],
    ["Cadangan dipulihkan", "Backup restored"],
    ["Menghapus buku", "Deleting book"],
    ["Menghapus statistik", "Deleting statistics"],
    ["Mengekspor buku", "Exporting books"],
    ["Tambah", "Add"],
    ["Menu buku", "Book menu"],
    ["Daftar isi", "Contents", "Table of contents"],
    ["Pasang penanda", "Set bookmark"],
    ["Ke penanda", "Go to bookmark"],
    ["Lompat", "Jump"],
    ["Lompat ke posisi", "Jump to position", "Jump to Position"],
    ["Galeri", "Gallery"],
    ["Tandai selesai", "Mark finished"],
    ["Setelan", "Settings"],
    ["Kembali ke rak buku", "Back to bookshelf"],
    ["Memuat...", "Loading..."],
    ["Buku dipilih", "Book selected"],
    ["Ketuk untuk melihat detail", "Tap to see details", "Click to open details"],
    ["Karakter:", "Characters:"],
    ["Terakhir dibaca:", "Last read:", "Last Read:"],
    ["Ditandai:", "Bookmarked:"],
    ["Terakhir diperbarui:", "Last updated:", "Last Update:"],
    ["Selesai memilih buku", "Stop selecting books", "Disable Book Selection"],
    ["Kembali ke buku", "Back to book", "Back to Book"],
    ["Pilih semua buku", "Select all books", "Select all Books"],
    ["Buka menu ekspor", "Open export menu", "Open Export Menu"],
    ["Buka statistik", "Open statistics", "Go to Statistics"],
    ["Hapus statistik buku yang dipilih", "Delete statistics of the selected books", "Delete Statistics for selected Books"],
    ["Hapus buku yang dipilih", "Delete the selected books", "Delete selected Books"],
    ["Batalkan proses", "Cancel operation", "Cancel Operation"],
    ["Pilih sumber penyimpanan", "Select storage source", "Select Storage Source"],
    ["Membatalkan ...", "Canceling ..."],
    ["Tutup daftar isi", "Close table of contents", "Close Table of Contents"],
    ["Tutup galeri gambar", "Close image gallery", "Close Image Gallery"],
    ["Lihat gambar", "Show image", "Show Image"],
    ["Progres bab:", "Chapter progress:", "Chapter Progress:"],
    ["Bagian awal", "Preface"],
    ["Gambar sebelumnya", "Previous image", "Previous Image"],
    ["Gambar berikutnya", "Next image", "Next Image"],
    ["Selesai membaca buku", "Complete book", "Complete Book"],
    ["Yakin ingin keluar?", "Are you sure you want to exit?"],
    ["Keluar dari buku", "Leave the book", "Confirm Exit"],
    ["Posisi sekarang belum ditandai. Tetap keluar?", "Your position was not bookmarked. Leave anyway?", "Your current location was not bookmarked. Continue leaving?"],
    ["Gagal memuat", "Load error", "Load Error"],
    ["Gagal memuat buku: {x}", "Error loading book: {x}"],
    ["Gagal membuka buku: {x}", "Error opening book: {x}"],
    ["Kesalahan", "Error"],
    ["Gagal", "Failure"],
    ["Terjadi kesalahan: {x}", "An error occurred: {x}", "An Error occured: {x}", "An Error occurred: {x}"],
    ["Impor gagal", "Import failed"],
    ["Ekspor gagal", "Export failed"],
    ["Gagal menghapus", "Deletion failed", "Deletion Failed"],
    ["File tidak valid, harus berupa arsip zip", "Invalid file - expected zip archive"],
    ["Perlu koneksi internet untuk ini", "You have to be online for this operation"],
    ["Hapus data", "Delete data", "Delete Data"],
    ["Ubah data", "Update data", "Update Data"],
    ["Semua statistik buku yang dipilih akan dihapus", "All statistics of the selected books will be deleted", "This will delete all Statistics for the selected {x}"],
    ["Ya", "Confirm"],
    ["Batal", "Cancel"],
    ["Mulai", "Start"],
    ["Simpan", "Save"],
    ["Ekspor ke", "Export to", "Export Target"],
    ["Isi yang diekspor", "What to export", "Export Content"],
    ["File ZIP", "ZIP file", "Zip File", "ZIP File"],
    ["Data buku", "Book data", "Book Data"],
    ["Penanda", "Bookmark"],
    ["Statistik", "Statistics"],
    ["Buku audio", "Audiobook"],
    ["Nilai harus antara {x} dan {x}", "Must be between {x} and {x}"],
    // ---- Reader: reading tracker ----
    ["Mulai / jeda pencatat", "Start / pause tracker", "Toggle Tracker"],
    ["Perbarui posisi", "Update position", "Update Position"],
    ["Bekukan posisi", "Freeze position", "Toggle Freeze Position"],
    ["Tutup menu pencatat", "Close tracker menu", "Close Tracker Menu"],
    ["Target baca sekarang:", "Current reading goal:", "Current Reading Goal:"],
    ["Sisa waktu:", "Time left:", "Remaining Time left:"],
    ["Sesi ini", "Current session", "Current Session"],
    ["Hari ini", "Today"],
    ["Sepanjang waktu", "All time", "All Time"],
    ["Buku selesai", "Book completion", "Book Completion"],
    ["Mulai dibaca:", "Book started on:"],
    ["Selesai dibaca:", "Completed on:"],
    ["Karakter dibaca:", "Characters read:", "Characters Read:"],
    ["Kecepatan baca:", "Reading speed:", "Reading Speed:"],
    ["Waktu baca:", "Reading time:", "Reading Time:"],
    ["Perkiraan sampai buku selesai:", "Time to finish book:", "Time to Finish Book:"],
    ["Perkiraan sampai bab selesai:", "Time to finish chapter:", "Time to Finish Chapter:"],
    ["Posisi sekarang:", "Current position:", "Current Position:"],
    ["Posisi sebelumnya", "Previous position", "Previous Position"],
    ["Posisi dibekukan", "Frozen position", "Frozen Position"],
    ["Riwayat terbaru", "Recent history", "Recent History"],
    ["Batalkan catatan ini", "Revert item", "Revert Item"],
    ["Tersimpan", "Saved", "Item saved to Database"],
    // ---- Reader: settings ----
    ["Kamus", "Dictionary"],
    ["Warna halaman", "Page colours"],
    ["Cara membaca", "View mode"],
    ["Huruf utama", "Main font"],
    ["Huruf cadangan", "Fallback font"],
    ["Tambah huruf sendiri", "Add your own font"],
    ["Ketebalan huruf", "Font weight"],
    ["Jarak antarbaris", "Line height"],
    ["Menjorok awal paragraf", "Paragraph indentation"],
    ["Seberapa menjorok baris pertama paragraf", "How far the first line of a paragraph is indented"],
    ["Jarak antarparagraf", "Paragraph spacing"],
    ["Jarak kosong di antara paragraf", "Empty space between paragraphs"],
    ["Margin kiri/kanan", "Left/right margin", "Reader Left/right margin"],
    ["Margin atas/bawah", "Top/bottom margin", "Reader Top/bottom margin"],
    ["Tinggi maksimum", "Maximum height", "Reader Max height"],
    ["Lebar maksimum", "Maximum width", "Reader Max width"],
    ["Kepekaan geser", "Swipe sensitivity"],
    ["Seberapa jauh harus menggeser untuk pindah halaman", "How far you need to swipe to turn the page", "Distance which you need to swipe in order trigger a navigation"],
    ["Jeda penanda otomatis", "Automatic bookmark delay"],
    ["Berapa detik diam sebelum penanda dipasang otomatis", "Seconds without moving before a bookmark is set automatically"],
    ["Arah tulisan", "Writing direction"],
    ["Rapatkan jarak huruf", "Font kerning"],
    ["Jarak huruf tulisan tegak lebih rapi, jika didukung hurufnya", "Better balanced spacing of vertical text, if the font supports it", "Can lead to better visual balance for vertical spacing of text if font and browser supports it"],
    ["Rapatkan tanda baca", "Tighten punctuation (VPAL)"],
    ["Jarak tulisan tegak lebih alami, jika didukung hurufnya", "More natural spacing of vertical text, if the font supports it", "Can lead to more natural spacing for vertically laid-out text if font and browser supports it"],
    ["Posisi huruf latin", "Latin letter orientation"],
    ["Pakai gaya aplikasi, bukan gaya buku", "Use the app's style instead of the book's"],
    ["Rata kiri-kanan", "Justify text"],
    ["Teks paragraf dibuat rata di kedua sisi", "Aligns paragraphs on both sides", "When enabled the reader adds styles to justify text content of paragraphs"],
    ["Potong baris lebih rapi", "Nicer line breaks"],
    ["Baris dipotong di tempat yang lebih enak dibaca", "Breaks lines where they read better", "When enabled the reader adds the pretty text wrap style to supported browsers"],
    ["Atur jarak paragraf", "Paragraph spacing mode"],
    ["Pilih Manual untuk menentukan sendiri jarak paragraf", "Choose Manual to set the paragraph spacing yourself", "When set to manual it allows to specify a margin value which should be applied to paragraphs"],
    ["Kosongkan untuk memakai ketebalan bawaan", "Leave empty to use the default weight", "Sets a font weight - leave empty to fallback to default"],
    ["Layar tetap menyala", "Keep the screen on"],
    ["Layar tidak meredup atau terkunci selama membaca", "The screen won't dim or lock while you read"],
    ["Tampilkan jumlah karakter", "Show character count"],
    ["Tampilkan persen", "Show percentage"],
    ["Karakter bab di bawah", "Chapter characters in the footer"],
    ["Persen bab di bawah", "Chapter percentage in the footer"],
    ["Matikan gulir mouse", "Turn off mouse wheel navigation"],
    ["Tanya sebelum menutup buku", "Ask before closing a book"],
    ["Bertanya dulu saat buku ditutup dan ada perubahan yang belum tersimpan", "Asks first when a book is closed with unsaved changes", "When enabled asks for confirmation on closing/reloading a reader tab and unsaved changes were detected"],
    ["Penanda manual", "Manual bookmarks"],
    ["Posisi tidak ditandai otomatis saat keluar dari buku", "Your position is not bookmarked when you leave the book", "If enabled current position will not be bookmarked when leaving the reader via menu elements"],
    ["Penanda otomatis", "Automatic bookmark"],
    ["Penanda dipasang sendiri setelah {d} detik tanpa menggulir atau ganti halaman", "Sets a bookmark after {d} seconds without scrolling or turning the page"],
    ["Samarkan gambar", "Blur images"],
    ["Gambar yang disamarkan", "Images to blur"],
    ["Semua gambar, atau hanya gambar setelah daftar isi", "All images, or only those after the table of contents"],
    ["Sembunyikan furigana", "Hide furigana"],
    ["Cara menyembunyikan furigana", "How to hide furigana"],
    ["Titik baca menjeda pencatat", "Reading point pauses the tracker"],
    ["Pencatat dijeda selama memasang titik baca", "Pauses the tracker while you set a reading point", "When enabled the tracker will auto pause and unpause while setting a custom reading point"],
    ["Titik baca sendiri", "Custom reading point"],
    ["Pasang titik tetap di layar sebagai acuan progres dan penanda", "Sets a fixed point on screen from which progress and bookmarks are counted", "Allows to set a persistent custom point in the reader from which the current progress and bookmark is calculated when enabled"],
    ["Hapus titik baca", "Clear reading point"],
    ["Jaga posisi saat layar berubah", "Keep position when the screen changes"],
    ["Jangan potong kalimat antarhalaman", "Don't split sentences across pages"],
    ["Tandai dari teks pilihan", "Bookmark from selected text"],
    ["Penanda dipasang di dekat teks yang dipilih, bukan di awal halaman", "Bookmarks near the selected text instead of at the start of the page", "When enabled bookmarks will be placed to a near paragraph of current/previous selected text instead of page start"],
    ["Ketuk tepi untuk ganti halaman", "Tap the edges to turn pages"],
    ["Ketuk tepi kiri/kanan layar untuk pindah halaman", "Tap the left/right edge of the screen to turn the page"],
    ["Jumlah kolom", "Columns"],
    ["Banyaknya kolom teks di satu layar", "Number of text columns on one screen"],
    ["Sembunyi", "Hide"],
    ["Samar", "Faded"],
    ["Ketuk", "On tap"],
    ["Sentuh", "On touch"],
    ["Mendatar", "Horizontal"],
    ["Tegak", "Vertical"],
    ["Diputar", "Rotated"],
    ["Berdiri", "Upright"],
    ["Gulir", "Scroll"],
    ["Per halaman", "Pages"],
    ["Semua", "All"],
    ["Setelah daftar isi", "After contents"],
    ["Mati", "Off"],
    ["Nyala", "On"],
    ["Standar", "Standard"],
    ["Lengkap", "Extended"],
    ["Kirim", "Upload"],
    ["Ambil", "Download"],
    ["Hanya yang baru", "New only"],
    ["Timpa", "Overwrite"],
    ["Sedang", "Moderate"],
    ["Ketat", "Strict"],
    ["Abaikan", "Ignore"],
    ["Jeda pencatat", "Pause tracker"],
    ["Gabung", "Merge"],
    ["Ganti", "Replace"],
    ["Huruf latin diputar 90° searah jarum jam", "Latin letters are rotated 90° clockwise"],
    ["Huruf latin berdiri tegak seperti huruf Jepang", "Latin letters stand upright like Japanese ones"],
    ["Selalu disembunyikan", "Always hidden"],
    ["Tersembunyi, ketuk untuk menampilkan", "Hidden, tap to show"],
    ["Tersembunyi, tampil saat disentuh atau diketuk", "Hidden, shown on touch or tap"],
    ["Furigana tampil samar (abu-abu)", "Furigana is shown faded (grey)"],
    ["Kata/kalimat tidak terpotong ke halaman berikutnya", "Words/sentences are not split onto the next page"],
    ["Kata/kalimat boleh terpotong ke halaman berikutnya", "Words/sentences may be split onto the next page"],
    ["Simpan data permanen", "Keep data permanently"],
    ["Data buku disimpan permanen dengan batas ruang lebih besar", "Book data is kept permanently, with a larger space limit"],
    ["Data buku disimpan sementara dengan batas ruang lebih kecil", "Book data is kept temporarily, with a smaller space limit"],
    ["Sembunyikan info sumber", "Hide source hint"],
    ["Tidak menampilkan peringatan saat membuka buku dari sumber luar", "Hides the warning when opening a book from an external source"],
    ["Perbaikan EPUB saat impor", "EPUB fixes on import"],
    ["EPUB diimpor apa adanya", "EPUB files are imported as they are"],
    ["Perbaikan standar ditambah membersihkan karakter aneh", "Standard fixes plus cleaning up odd characters"],
    ["Memperbaiki kesalahan umum pada file EPUB", "Fixes common mistakes in EPUB files"],
    ["Hanya untuk tautan", "Links only"],
    ["Perbaikan hanya diterapkan pada tautan", "Fixes are applied to links only"],
    ["Simpan sementara (cache)", "Cache data"],
    ["Data disimpan sementara: hemat internet, tapi perlu buka ulang untuk melihat perubahan", "Data is cached: saves traffic, but you need to reopen to see changes", "Storage data is cached. Saves network traffic/latency but requires to reload current/open a new tab to retrieve data changes"],
    ["Data selalu diambil ulang: lebih banyak internet, tapi selalu terbaru", "Data is always fetched again: more traffic, but always current", "Storage data is refetched on every action. May consume more network traffic/latency but ensures current data"],
    ["Saat sinkron", "When syncing"],
    ["Data di tujuan selalu ditimpa", "Data at the target is always overwritten"],
    ["Data hanya ditulis jika di tujuan belum ada atau lebih lama", "Data is only written if the target has none or an older copy"],
    ["Data dikirim ke tujuan sinkron tiap menit saat membaca", "Data is sent to the sync target every minute while reading"],
    ["Data diambil dari tujuan sinkron saat membuka buku", "Data is fetched from the sync target when a book is opened"],
    ["Data dikirim dan diambil", "Data is sent and fetched"],
    ["Tidak ada sinkron otomatis", "No automatic sync"],
    ["Tampilkan buku dari sumber luar", "Show books from external sources"],
    ["Buku dari sumber luar tampil di rak", "Books from external sources are shown on the shelf", "Placeholder data for external books is shown in the browser source manager"],
    ["Buku dari sumber luar disembunyikan", "Books from external sources are hidden", "Placeholder data for external books is hidden"],
    ["Sumber penyimpanan", "Storage sources"],
    ["Ubah sumber", "Edit source"],
    ["Jadikan tujuan sinkron", "Use as sync target"],
    ["Jadikan sumber data", "Use as data source"],
    ["Hapus sumber", "Delete source"],
    ["Menambahkan akun penyimpanan sendiri", "Lets you add your own storage account", "Allows you to add a custom set of credentials"],
    ["Sinkron otomatis menyala, tapi tujuan sinkron belum dipilih", "Automatic sync is on, but no sync target is selected", "Auto import/export enabled but no source as sync target from list selected"],
    ["{x}% terpakai", "{x}% used"],
    ["{x}% terpakai)", "{x}% used)"],
    ["% terpakai", "% used"],
    ["Simpan data saat buku dihapus", "Keep data when a book is deleted"],
    ["Statistik tetap disimpan saat bukunya dihapus dari HP", "Statistics are kept when the book is removed from the phone", "Determines if local statistics will be deleted or not when removing a local book copy"],
    ["Bersihkan statistik buku terhapus", "Clear statistics of deleted books"],
    ["Timpa status selesai baca", "Overwrite book completion"],
    ["Tanggal selesai diperbarui tiap kali buku selesai dibaca, bukan hanya yang pertama", "Updates the finish date every time a book is completed, not only the first", "Determines if only the first Book Completion will be tracked or if it always updates to the latest one"],
    ["Awal hari: jam {x}", "Start of day: {x}", "Start Day Hours: {x}"],
    ["Jam berapa hari baru dimulai. Data sebelum jam itu masuk ke hari sebelumnya", "The hour a new day starts. Data before it counts towards the previous day", "Determines at which time a new day starts. Data before this point will be counted towards the previous day"],
    ["Gabung statistik", "Statistics merging"],
    ["Saat sinkron, statistik digabung satu per satu atau diganti seluruhnya", "When syncing, statistics are merged one by one or replaced completely", "Determines if statistics will be merged entry by entry or replaced completely on a sync"],
    ["Gabung target baca", "Reading goal merging"],
    ["Saat sinkron, target baca digabung satu per satu atau diganti seluruhnya", "When syncing, reading goals are merged one by one or replaced completely", "Determines if reading goals will be merged entry by entry or replaced completely on a sync"],
    ["Catat statistik", "Record statistics"],
    ["Menampilkan tombol pencatat di kiri bawah buku untuk mulai mencatat waktu baca", "Shows a tracker button at the bottom left of the book to start recording reading time"],
    ["Jeda otomatis pencatat", "Automatic tracker pause"],
    ["Pencatat hanya berhenti sendiri pada kejadian tertentu", "The tracker only pauses by itself on certain events"],
    ["Pencatat berhenti sendiri juga saat kamus dibuka", "The tracker also pauses when the dictionary opens"],
    ["Pencatat berhenti sendiri saat kamu meninggalkan buku", "The tracker pauses when you leave the book"],
    ["Buka pencatat saat buku selesai", "Open the tracker when a book is finished"],
    ["Perbarui saat selesai", "Update on completion"],
    ["Karakter yang tersisa ikut dihitung saat buku ditandai selesai", "Counts the remaining characters when a book is marked as finished", "Determines if the missing amount of characters between the current position and the book total will be added to the statistics or not"],
    ["Mulai pencatat otomatis (detik)", "Start the tracker automatically (seconds)"],
    ["Pencatat mulai sendiri setelah sekian detik (0 = mati, sebaiknya jangan terlalu kecil)", "The tracker starts by itself after this many seconds (0 = off, better not too low)", "Time in seconds without a change to the character count after which the tracker will initially auto start (0 = disabled, higher value recommended to avoid racing conditions)"],
    ["Dianggap diam setelah (menit)", "Idle after (minutes)"],
    ["Pencatat berhenti setelah sekian menit tanpa sentuhan (0 = mati, paling lama 12 jam)", "The tracker pauses after this many minutes without touch (0 = off, at most 12 hours)", "Time in minutes after which the tracker will auto pause without page interaction (0 = disabled, max 12h)"],
    ["Batas lompat maju", "Forward skip limit"],
    ["Jumlah karakter yang dilompati maju sebelum dianggap melompat (0 = mati)", "Characters skipped forward before it counts as a jump (0 = off)", "Amount of positive characters passed between a tick after which a threshold action is triggered (0 = disabled)"],
    ["Batas lompat mundur", "Backward skip limit"],
    ["Jumlah karakter yang dilompati mundur sebelum dianggap melompat (0 = mati)", "Characters skipped backward before it counts as a jump (0 = off)", "Amount of negative characters passed between a tick after which a threshold action is triggered (0 = disabled)"],
    ["Jika melewati batas", "When the limit is passed"],
    ["Apa yang dilakukan saat batas lompat terlewati", "What to do when a skip limit is passed", "Determines what action will be executed in case a skip threshold was triggered"],
    ["Kenali saat buka kamus", "Detect an open dictionary"],
    ["Pencatat tidak dijeda selama popup kamus terbuka", "The tracker is not paused while the dictionary popup is open", "If enabled auto pause is skipped if open yomitan/jpdb-browser-reader was detected - yomitan requires disabled 'Secure Container' settings"],
    ["Batalkan statistik saat diam", "Discard idle time"],
    ["Waktu diam dikurangkan lagi dari sesi membaca", "Subtracts the idle time from the reading session", "If enabled attempts to rollback statistics by subtracting the idled time value back from the session"],
    // Reader settings put together from several, and the backup page
    ["Info di bawah halaman", "Info below the page"],
    ["Jumlah karakter dan persen yang sudah dibaca", "Characters and percentage read so far"],
    ["Tanpa", "None"],
    ["Persen", "Percent"],
    ["Persen dan karakter", "Percent and characters"],
    ["Ditambah bab", "Plus chapter"],
    ["Gambar tampil jelas setelah diketuk", "Tap a picture to see it clearly"],
    ["Tampil", "Shown"],
    ["Furigana", "Furigana"],
    ["Furigana selalu tampil", "Furigana is always shown"],
    ["Rapatkan huruf dan tanda baca", "Tighten letters and punctuation"],
    ["Jarak tulisan tegak terlihat lebih rapat, kalau hurufnya mendukung", "Vertical text looks tighter, if the font supports it"],
    ["0 = ikut jarak dari bukunya", "0 = use the book's own spacing"],
    ["Posisi baca disimpan sendiri, juga saat keluar dari buku", "Your place is saved by itself, also when you leave the book"],
    ["Posisi baca hanya disimpan kalau kamu menandainya sendiri", "Your place is only saved when you bookmark it yourself"],
    ["Ekspor cadangan", "Export backup"],
    ["Semua buku, posisi baca, dan statistik disimpan jadi satu file ZIP di folder Download/AnimeApp.", "All books, reading places and statistics go into one ZIP file in the Download/AnimeApp folder."],
    ["Pilih file ZIP cadangan. Buku yang sudah ada tidak dobel.", "Pick a backup ZIP file. Books you already have are not doubled."],
    ["Ekspor", "Export"],
    ["Impor", "Import"],
    ["Membuat cadangan", "Making a backup"],
    ["Cadangan dibuat", "Backup made"],
    ["Belum ada buku untuk dicadangkan.", "There are no books to back up yet."],
    // ---- Reader: dictionary and Anki settings ----
    ["Ikut buku", "Match book"],
    ["Kamus hanya tersedia di aplikasi Donatsu.", "The dictionary is only available inside the Donatsu app."],
    ["Daftar kamus", "Dictionaries"],
    ["Kamus Yomitan (file .zip). Kamus paling atas tampil paling dulu.", "Yomitan dictionaries (.zip files). The top dictionary is shown first."],
    ["Belum ada kamus. Tambahkan kamus Yomitan (.zip) untuk mulai.", "No dictionaries yet. Add a Yomitan dictionary (.zip) to start."],
    ["Pakai kamus ini", "Use this dictionary"],
    ["Naikkan", "Move up"],
    ["Turunkan", "Move down"],
    ["Hapus", "Delete"],
    ["Tambah kamus", "Add dictionary"],
    ["Hapus kamus", "Delete dictionary", "Delete Dictionary"],
    ["\"{x}\" akan dihapus dari HP ini.", "\"{x}\" will be removed from this device."],
    ["Menghapus {x}…", "Deleting {x}…"],
    ["Memasang {x}… {x}", "Importing {x}… {x}"],
    ["Memasang {x}…", "Importing {x}…"],
    ["Pengaturan gagal disimpan", "Failed to save the setting"],
    ["{d} kata", "{d} words"],
    ["versi {x}", "version {x}"],
    ["Cari arti kata", "Look up words"],
    ["Ketuk kata untuk melihat artinya", "Tap a word to see its meaning"],
    ["Warna popup", "Popup colours"],
    ["Huruf popup", "Popup font"],
    ["Huruf yang ikut di aplikasi, jadi tampil juga di HP dan tablet. Namanya bisa juga diketik di pengaturan huruf Yomitan.", "Fonts that come with the app, so they also work on phones and tablets. Their names can also be typed in Yomitan's own font setting.", "Fonts that come with the app, so they also work on phones and tablets. These names can also be typed in Yomitan's own Font family setting; other font names only work on a PC."],
    ["Huruf bawaan HP", "Phone's font"],
    ["Ukuran huruf popup", "Popup font size"],
    ["Lebar popup", "Popup width"],
    ["Tinggi popup", "Popup height"],
    ["Dalam piksel", "In pixels"],
    ["Semua pengaturan Yomitan", "All Yomitan settings"],
    ["Halaman pengaturan lengkap milik Yomitan (Anki, audio, cara memindai, profil…)", "Yomitan's own settings page, with every option (Anki, audio, scanning, profiles…)"],
    ["Buka", "Open"],
    ["Tambah ke AnkiDroid", "Add to AnkiDroid"],
    ["Muncul tombol + di popup kamus untuk menyimpan kata jadi kartu AnkiDroid", "Shows a + button in the dictionary popup that saves the word as an AnkiDroid card"],
    ["AnkiDroid belum terpasang. Pasang AnkiDroid dulu, lalu nyalakan ini.", "AnkiDroid is not installed. Install AnkiDroid first, then turn this on."],
    ["Dek Anki", "Anki deck"],
    ["Jenis kartu Anki", "Anki note type"],
    ["Isi kartu (kata, cara baca, arti, kalimat…) terisi otomatis. Bisa diatur lebih rinci di Semua pengaturan Yomitan.", "The fields (word, reading, meaning, sentence…) are filled in automatically. Fine-tune them in All Yomitan settings."],
    ["Huruf kartu", "Card font"],
    ["Impor huruf", "Import font"],
    ["Pilih file huruf: .ttf, .otf, .woff, atau .woff2", "Choose a font file: .ttf, .otf, .woff or .woff2"],
    ["File huruf ini rusak atau tidak didukung", "This font file is damaged or not supported"],
    ["Nama jenis kartu", "Note type name"],
    ["Nama jenis kartu Donatsu di AnkiDroid. Kartu yang sudah ada ikut berganti nama.", "The name of Donatsu's note type in AnkiDroid. Cards you already have follow along."],
    ["Nama ini sudah dipakai jenis kartu lain", "Another note type already has this name"],
    ["Huruf teks Jepang di kartu AnkiDroid. File hurufnya ikut disalin ke Anki, jadi juga tampil di perangkat lain setelah Sync.", "The font of Japanese text on AnkiDroid cards. The font file is copied into Anki, so it also shows on other devices after a sync."],
    ["Sama dengan huruf popup", "Same as popup font"],
    ["Bawaan Anki", "Anki default"],
    // ---- Reader: shelf order ----
    ["Terakhir dibaca", "Last read", "Last Read"],
    ["Waktu ditambahkan", "Date added", "Added (id)"],
    ["Judul", "Title"],
    ["Progres baca", "Reading progress", "Progress"],
    ["Jumlah karakter", "Number of characters"],
    ["Terakhir diperbarui", "Last updated", "Last Update"],
    ["Ditandai", "Bookmarked"],
    ["Z ke A", "Z to A"],
    ["A ke Z", "A to Z"],
    ["Terbaru / terbanyak dulu", "Newest / most first"],
    ["Terlama / tersedikit dulu", "Oldest / fewest first"],
    // ---- Reader: reading goals ----
    ["Target baca", "Reading goals", "Reading Goals"],
    ["Ubah", "Edit"],
    ["Atur ulang", "Reset"],
    ["Hapus semua target baca", "Delete all reading goals", "Delete all Reading Goals"],
    ["Hapus target baca", "Delete reading goal", "Delete Reading Goal"],
    ["Target waktu (menit)", "Time goal (minutes)", "Time Goal (Min)"],
    ["Target karakter", "Character goal", "Character Goal"],
    ["Seberapa sering", "Frequency"],
    ["Tanggal mulai", "Start date", "Start Date"],
    ["Harian (1 hari)", "Daily (1 day)", "Daily (1 Day)"],
    ["Mingguan (7 hari)", "Weekly (7 days)", "Weekly (7 Days)"],
    ["Bulanan (30 hari)", "Monthly (30 days)", "Monthly (30 Days)"],
    ["Belum ada target baca lama", "You have no archived reading goals yet", "You have no archived Reading Goals yet"],
    ["Riwayat target baca (", "Reading goal history (", "Reading Goal History ("],
    ["{d} target", "{d} goals", "{d} Item", "{d} Items"],
    ["Simpan target baca", "Save reading goal", "Save Reading Goal"],
    ["Target baca baru mulai dari", "The new reading goal starts on", "New Reading Goal starts from"],
    ["Arsipkan target baca sejak", "Archive the reading goal from", "Archive Reading Goal from"],
    ["Target baca sekarang akan dihapus tanpa diarsipkan", "Your current reading goal will be deleted without archiving", "Your current Reading Goal will be deleted without archiving"],
    ["Target baca lama akan dihapus", "Your archived reading goal will be deleted", "Your archived Reading Goal will be deleted"],
    ["Halaman sebelumnya", "Previous page", "Previous Page"],
    ["Halaman berikutnya", "Next page", "Next Page"],
    // ---- Reader: own themes, fonts, storage ----
    ["Nama tema", "Theme name", "Theme Name"],
    ["Nama harus diisi!", "You have to enter a name!", "You have to enter a Name!"],
    ["Bagian", "Attribute"],
    ["Warna", "Colour", "Color"],
    ["Transparansi", "Alpha"],
    ["Huruf", "Font"],
    ["Latar", "Background"],
    ["Huruf furigana samar", "Faded furigana text", "Furigana Partial Hide Font"],
    ["Bayangan furigana tersembunyi", "Hidden furigana shadow", "Furigana Partial/Full Hide Shadow"],
    ["Huruf di bawah halaman", "Footer text", "Footer Font"],
    ["Nama huruf", "Font name", "Font Name"],
    ["Isi nama huruf dulu", "Enter a font name to continue"],
    ["File dipilih", "File selected"],
    ["Pilih file (lalu ketuk Simpan)", "Choose a file (then tap Save)", "Choose File (and click Save)"],
    ["Pilih file dan isi nama huruf untuk menyimpan", "Select a file and font name to save", "Select a File and Font name to save"],
    ["Ketuk untuk memakai huruf ini", "Tap to use this font", "Click to select Font"],
    ["Hapus huruf", "Remove font", "Remove Font"],
    ["Belum ada huruf tersimpan", "You have no stored fonts yet", "You have currently no stored Fonts"],
    ["Lihat huruf yang tersedia", "Show the available fonts", "Show available default Fonts"],
    ["Nama", "Name"],
    ["Kata sandi", "Password"],
    ["Ulangi kata sandi", "Confirm password", "Confirm Password"],
    ["Tujuan sinkron", "Sync target", "Is Sync Target"],
    ["Sumber utama", "Default source", "Is Source Default"],
    ["Sumber", "Source"],
    ["Tujuan", "Target"],
    ["Belum ada yang dipilih", "Nothing selected"],
    ["Kamu membuka buku dari sumber penyimpanan luar.", "You are opening a book from an external storage source.", "You are opening a book from an external storage Source."],
    ["Buku dari luar", "External book", "External Read"],
    ["Jangan tampilkan pesan ini lagi", "Don't show this message again", "Remember and hide this message"],
    // ---- Reader: statistics ----
    ["Ringkasan", "Summary"],
    ["Gambaran umum", "Overview"],
    ["Kalender", "Heatmap"],
    ["Waktu baca", "Reading time", "Reading Time"],
    ["Karakter dibaca", "Characters read", "Characters Read"],
    ["Salin data (format log TMW)", "Copy data (TMW log format)", "Copy Data in TMW Log Format"],
    ["Kamu sedang di tab Ringkasan", "You are already on the Summary tab", "You are already on the Summary Tab"],
    ["Buka tab Ringkasan", "Switch to the Summary tab", "Switch to Summary Tab"],
    ["Kamu sedang di tab Kalender", "You are already on the Heatmap tab", "You are already on the Heatmap Tab"],
    ["Buka tab Kalender", "Switch to the Heatmap tab", "Switch to Heatmap Tab"],
    ["Saring judul", "Filter titles", "Open Title Filter Menu"],
    ["Pengaturan tampilan statistik", "Statistics display settings", "Open Statistics Settings"],
    ["Ekspor pilihan", "Export selection", "Export Selection"],
    ["Hapus pilihan", "Delete selection", "Delete Selection"],
    ["Ekspor semua", "Export all", "Export All"],
    ["Hapus semua", "Delete all", "Delete All"],
    ["Rentang waktu", "Time range", "Template"],
    ["Awal minggu", "Start of week", "Start of Week"],
    ["Dari", "From"],
    ["Sampai", "To"],
    ["Minggu ini", "This week", "This Week"],
    ["Bulan ini", "This month", "This Month"],
    ["Tahun ini", "This year", "This Year"],
    ["Pilih sendiri", "Custom"],
    ["Tidak dikelompokkan", "Not grouped", "None"],
    ["Tanggal", "Date"],
    ["Pakai semua tanggal untuk judul yang dipilih", "Use all dates of the selected titles", "Set to All Time for selected Book Titles"],
    ["Data waktu", "Time data", "Time Data Source"],
    ["Data karakter", "Character data", "Characters Data Source"],
    ["Data kecepatan", "Speed data", "Speed Data Source"],
    ["Data waktu baca yang dipakai di tab Ringkasan", "The reading time shown on the Summary tab", "Reading Time Attribute which should be used for the Summary Tab"],
    ["Data karakter yang dipakai di tab Ringkasan", "The characters shown on the Summary tab", "Characters Read Attribute which should be used for the Summary Tab"],
    ["Data kecepatan yang dipakai di tab Ringkasan", "The reading speed shown on the Summary tab", "Reading Speed Attribute which should be used for the Summary Tab"],
    ["Kelompokkan menurut", "Group by", "Primary Aggregration"],
    ["Cara mengelompokkan data di tab Ringkasan", "How data is grouped on the Summary tab", "Determines on which primary Attribute the Data will be grouped for the Summary Tab"],
    ["Tanya sebelum menghapus statistik", "Ask before deleting statistics", "Confirm Statistics Deletion"],
    ["Total waktu", "Total time", "Total Time"],
    ["Rata-rata waktu", "Average time", "Average Time"],
    ["Waktu berbobot", "Weighted time", "Weighted Time"],
    ["Karakter", "Characters"],
    ["Rata-rata karakter", "Average characters", "Average Characters"],
    ["Karakter berbobot", "Weighted characters", "Weighted Characters"],
    ["Kecepatan terendah", "Lowest speed", "Min Speed"],
    ["Kecepatan terendah (lain)", "Lowest speed (alt)", "Alt Min Speed"],
    ["Kecepatan tertinggi", "Highest speed", "Max Speed"],
    ["Rata-rata waktu: {x}", "Average time: {x}", "Average Time: {x}"],
    ["Waktu berbobot: {x}", "Weighted time: {x}", "Weighted Time: {x}"],
    ["Rata-rata karakter: {x}", "Average characters: {x}", "Average Characters: {x}"],
    ["Karakter berbobot: {x}", "Weighted characters: {x}", "Weighted Characters: {x}"],
    ["Waktu: {x}", "Time: {x}"],
    ["Karakter: {x}", "Characters: {x}"],
    ["Kecepatan: {x}", "Speed: {x}"],
    ["Kecepatan terendah: {x}", "Lowest speed: {x}", "Min Speed: {x}"],
    ["Kecepatan terendah (lain): {x}", "Lowest speed (alt): {x}", "Alt Min Speed: {x}"],
    ["Kecepatan tertinggi: {x}", "Highest speed: {x}", "Max Speed: {x}"],
    ["Data {x} pada {x} akan diubah.", "The data of {x} on {x} will be changed.", "This will update the Data for {x} on {x}."],
    ["Data {x} untuk {x} akan dihapus (termasuk tanggal mulai dan selesai).", "Data {x} for {x} will be deleted (including start and finish dates).", "This will delete data {x} for {x} (which may include start and/or completion Data)"],
    ["Atur ulang min/maks", "Reset min/max", "Reset Min/Max"],
    ["Ketuk untuk mengurutkan menurut ini", "Tap to sort by this", "Click to select/sort by this Attribute"],
    ["Ganti data waktu baca", "Switch the reading time data", "Switch between Reading Time Attributes"],
    ["Ganti data karakter", "Switch the character data", "Switch between Character Attributes"],
    ["Ganti data kecepatan", "Switch the speed data", "Switch between Reading Speed Attributes"],
    ["Batal mengubah", "Cancel edit", "Cancel Edit"],
    ["Hapus baris", "Delete row", "Delete Row"],
    ["Simpan perubahan", "Save changes", "Save Changes"],
    ["Ubah baris", "Edit row", "Edit Row"],
    ["Kembali ke tahun ini", "Return to the current year", "Return to current Year"],
    ["Ganti data antara sepanjang waktu dan tahun ini", "Switch data between all time and this year", "Switch (Streak) Data between 'All Time' and 'Current Year'"],
    ["Mundur", "Move backwards", "Move Backwards"],
    ["Maju", "Move forwards", "Move Forwards"],
    ["Tutup detail", "Close details", "Close Details"],
    ["Tandai target yang tercapai", "Highlight completed reading goals", "Highlight completed Reading Goals"],
    ["Tandai rentetan", "Highlight streak", "Highlight Streak"],
    ["Hari membaca ({x}):", "Days read ({x}):"],
    ["Target tercapai ({x}):", "Goals reached ({x}):", "100% completed ({x}):"],
    ["Rentetan terpanjang ({x}):", "Longest streak ({x}):", "Longest Streak ({x}):", "Longest Streaks ({x}):"],
    ["Rentetan sekarang ({x}):", "Current streak ({x}):", "Current Streak ({x}):"],
    ["{d} hari", "{d} days", "{d} day"],
    ["({d} kali)", "({d} times)", "({d} Time)", "({d} Times)"],
    ["{d} target", "{d} goals", "{d} goal"],
    ["{d} judul", "{d} titles", "{d} title"],
    ["{d} karakter", "{d} characters", "{d} character"],
    ["Tidak ada data untuk hari ini", "No data for this day", "No Data for this Day"],
    ["Tidak ada target baca untuk hari ini", "No reading goal for this day", "No Reading Goal for this Day"],
    ["Tutup saringan judul", "Close title filter", "Close Title Filter"],
    ["Cari judul", "Filter title", "Filter Title"],
    ["Terapkan", "Apply", "Apply Filter"],
    ["Pilih semua", "Select all", "Select All"],
    ["Hapus semua pilihan", "Remove all", "Remove All"],
    ["Tampilkan semua judul", "Show all titles", "Display all Titles"],
    ["Tampilkan judul yang dipilih saja", "Show selected titles only", "Display selected Titles only"],
    ["Tidak ada judul", "No titles to filter", "No Titles to filter"],
    ["Minggu", "Sunday"],
    ["Senin", "Monday"],
    ["Selasa", "Tuesday"],
    ["Rabu", "Wednesday"],
    ["Kamis", "Thursday"],
    ["Jumat", "Friday"],
    ["Sabtu", "Saturday"],
    ["Data membaca {x}", "Reading data for {x}", "Reading Data for {x}"],
    ["{d} / {d} hari ({x})", "{d} / {d} days ({x})"],
    ["Buka pengaturan", "Open settings", "Go to Reader Settings"],
    ["Buka rak buku", "Open bookshelf", "Go to Book Manager"],
    ["Mei", "May"],
    ["Agu", "Aug"],
    ["Okt", "Oct"],
    ["Des", "Dec"],
    ["Sen", "Mon"],
    ["Sel", "Tue"],
    ["Rab", "Wed"],
    ["Kam", "Thu"],
    ["Jum", "Fri"],
    ["Sab", "Sat"],
    ["Min", "Sun"],
  ];

  // Never touch these: book text, subtitle lines, file names, and what the user types.
  const SKIP =
    'script, style, textarea, [contenteditable="true"], [translate="no"], .book-content, ' +
    '[class*="book-content--"], #lines .line-text, #subtitle, #media-name, .history-name';
  const ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt'];

  // By the language to show: exact texts, and rules for texts with {d} or {x} in them.
  const tables = { id: new Map(), en: new Map(), ja: new Map() };
  const patterns = { id: [], en: [], ja: [] };

  const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** [swap]: the numbers are written the other way (see swapNumber). */
  function addRule(target, from, to, swap) {
    if (from === to) return;
    if (!/\{[dx]\}/.test(from)) {
      if (!tables[target].has(from)) tables[target].set(from, to);
      return;
    }
    const kinds = [];
    const source = from
      .split(/(\{[dx]\})/)
      .map((part) => {
        if (part !== '{d}' && part !== '{x}') return escapeRegex(part);
        kinds.push(part);
        return part === '{d}' ? '([+−-]?[\\d.,]+)' : '(.+?)';
      })
      .join('');
    patterns[target].push({ regex: new RegExp(`^${source}$`), kinds, to, swap });
  }

  for (const [indonesian, english, ...others] of PAIRS) {
    addRule('en', indonesian, english, true);
    for (const form of others) addRule('en', form, english, true);
    for (const form of [english, ...others]) addRule('id', form, indonesian, true);
  }

  // Numbers are written as in English.
  const japanese = new Map(window.AnimeAppJapanese || []);
  delete window.AnimeAppJapanese;
  for (const [indonesian, ...others] of PAIRS) {
    const text = japanese.get(indonesian);
    if (text === undefined) continue;
    for (const form of others) addRule('ja', form, text, false);
    addRule('ja', indonesian, text, true);
  }
  for (const [indonesian, text] of japanese) addRule('ja', indonesian, text, true);

  let language = 'id';
  try {
    language = (window.AnimeAppLanguage && window.AnimeAppLanguage.get()) || 'id';
    if (!tables[language]) language = 'id';
  } catch (e) {
    /* keep Indonesian */
  }

  /** "0,5" <-> "0.5", "1.234" <-> "1,234" */
  const swapNumber = (text) => text.replace(/[.,]/g, (c) => (c === ',' ? '.' : ','));

  /** The text in the chosen language, or the same text if it is not listed. */
  function lookup(text) {
    const exact = tables[language].get(text);
    if (exact !== undefined) return exact;
    for (const { regex, kinds, to, swap } of patterns[language]) {
      const match = regex.exec(text);
      if (!match) continue;
      let i = 0;
      return to.replace(/\{[dx]\}/g, () => {
        const kind = kinds[i];
        i += 1;
        if (kind === '{x}') return translate(match[i]);
        return swap ? swapNumber(match[i]) : match[i];
      });
    }
    if (text.includes(' · ')) return text.split(' · ').map(translate).join(' · ');
    return text;
  }

  function translate(value) {
    if (typeof value !== 'string' || value.length > 3000 || !/[A-Za-z]/.test(value)) return value;
    const plain = value.trim().replace(/\s+/g, ' ');
    let result = lookup(plain);
    if (result === plain) {
      // Several lines (a dialog or tooltip text): one by one.
      if (!/\S *\n+\S/.test(value)) return value;
      result = value.split('\n').map((line) => (line.trim() ? translate(line) : line)).join('\n');
      return result;
    }
    const start = value.length - value.trimStart().length;
    return value.slice(0, start) + result + value.slice(value.trimEnd().length);
  }

  function translateText(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    const result = translate(sourceOf(node, '', node.data));
    remember(node, '', node.data, result);
    if (result !== node.data) node.data = result;
  }

  // What a text said before it was translated, as long as it still says what we made of it: from
  // Japanese there is no way back otherwise. Text node or element -> {name: [before, after]}.
  const translated = new WeakMap();

  function sourceOf(node, name, now) {
    const [before, after] = translated.get(node)?.[name] || [];
    return after === now ? before : now;
  }

  function remember(node, name, now, result) {
    const source = sourceOf(node, name, now);
    const known = translated.get(node) || {};
    if (source === result) delete known[name];
    else known[name] = [source, result];
    translated.set(node, known);
  }

  function translateAttributes(element) {
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value) continue;
      const result = translate(sourceOf(element, name, value));
      remember(element, name, value, result);
      if (result !== value) element.setAttribute(name, result);
    }
  }

  function translateTree(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      translateText(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.matches('textarea')) translateAttributes(root);
    if (root.closest(SKIP)) return;
    translateAttributes(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
      if (node.nodeType !== Node.ELEMENT_NODE || !node.matches(SKIP)) return NodeFilter.FILTER_ACCEPT;
      if (node.matches('textarea')) translateAttributes(node); // its placeholder
      return NodeFilter.FILTER_REJECT;
    });
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE) translateText(node);
      else translateAttributes(node);
    }
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) translateTree(node);
      } else if (record.type === 'characterData') {
        translateText(record.target);
      } else if (!record.target.closest(SKIP)) {
        translateAttributes(record.target);
      }
    }
    observer.takeRecords(); // our own changes
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRIBUTES,
  });

  function setPageLanguage() {
    if (location.hostname.startsWith('player.')) document.documentElement.lang = language;
  }
  document.addEventListener('DOMContentLoaded', setPageLanguage);

  // System dialogs and form messages.
  for (const name of ['alert', 'confirm']) {
    const original = window[name].bind(window);
    window[name] = (message) => original(translate(message));
  }
  const setCustomValidity = HTMLInputElement.prototype.setCustomValidity;
  HTMLInputElement.prototype.setCustomValidity = function (message) {
    setCustomValidity.call(this, translate(message));
  };

  window.AnimeAppI18n = {
    get language() {
      return language;
    },
    translate,
    /** Switches this page to "id", "en" or "ja" at once (called by the app). */
    set(next) {
      if (!tables[next]) return;
      language = next;
      if (document.documentElement) {
        setPageLanguage();
        translateTree(document.documentElement);
      }
      observer.takeRecords();
    },
  };
})();
