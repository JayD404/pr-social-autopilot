# ORBITAL // SYSTEM — desain portofolio

## Tujuan
Pengunjung langsung mengenali pemilik sebagai AI Enthusiast, Game Developer, dan Web Developer, lalu bisa memilih karya berdasarkan bidang dan menemukan cara menghubunginya. Bahasa utama Indonesia. Navigasi tetap berupa tautan biasa; mengoperasikan adegan 3D bukan syarat untuk membaca halaman.

## Arah visual
Layar pertama menyerupai observatorium. Di kiri, nama besar, tiga bidang, dan tautan kontras “Lihat karya”. Di kanan, planet gelap bertekstur topografi prosedural, tepian atmosfer sian dan garis orbit hijau miring. Satu satelit amber melintas di depan lalu menghilang di belakang planet. Bintang redup memberi kedalaman; area di belakang teks tetap bersih. Label kecil monospace dan garis ukur mengikat tema terminal dengan ruang angkasa. Di ponsel, komposisi ditumpuk tanpa menutupi nama atau tautan.

## Perjalanan halaman
1. **Beranda:** gerakan pointer menggeser perspektif sedikit. Judul selalu terbaca; efek decoding hanya pada label dekoratif. Saat halaman bergulir, kamera mendekat dan planet bergeser keluar dari pusat. Tidak ada scroll paksa atau layar tunggu.
2. **Profil dan keahlian:** biodata singkat diikuti tiga bidang. Orbit teknologi menampilkan nama alat yang juga bisa dibaca sebagai daftar teks. Hanya alat yang diisi pemilik yang diklaim sebagai keahlian.
3. **Karya:** filter Semua, AI, Game, Web menggunakan tombol dengan status aktif. Setiap entri menampilkan visual, judul, bidang, kontribusi, dan tautan jika tersedia. Contoh diberi label “Demo konsep”, bukan riwayat pekerjaan. Jika hasil kosong, tampilkan cara kembali ke Semua.
4. **Kontak:** alamat email bisa disalin atau dibuka lewat aplikasi email. Jika penyalinan gagal, alamat tetap bisa dipilih. Sembunyikan tautan yang belum diisi dan tampilkan keterangan jika belum ada kontak.

## Struktur dan batasan
Satu halaman index.html berisi markup semantik, gaya, serta data profil, teknologi, karya, dan kontak yang dikelompokkan agar mudah diganti. Nama awal “YOUR NAME”. Tidak ada statistik palsu, backend, pelacak, atau aset jaringan wajib. Salin hanya build Three.js WebGL, dependensi inti, dan lisensi dari arsip lokal ke subfolder vendor; arsip sumber tidak diubah. Jalankan melalui HTTP lokal untuk dukungan modul ES tanpa internet.

Pisahkan logika konten dan filter dari pemuatan dinamis Three.js. Satu kanvas dekoratif menggunakan satu renderer. Jika WebGL atau impor gagal, ilustrasi statis tetap terlihat dan fitur halaman tetap aktif. Batasi resolusi serta jumlah partikel di layar kecil. Hentikan render ketika tab tersembunyi atau adegan tidak terlihat. Kontrol jeda tersedia; preferensi pengurangan gerak menonaktifkan animasi otomatis, paralaks, dan efek magnetik.

## Kriteria penerimaan
Uji lewat server lokal tanpa akses internet pada lebar 360, 768, dan 1440 piksel. Periksa komposisi, keterbacaan, tidak ada luapan horizontal, navigasi keyboard, indikator fokus, filter dan status kosong, serta kontrol gerak. Verifikasi planet benar-benar dirender, tidak ada error tak tertangani, dan halaman tetap dapat digunakan dengan WebGL dinonaktifkan serta reduced motion aktif.
