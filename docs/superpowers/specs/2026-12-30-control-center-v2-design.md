# Control Center v2 — Penghasilan dan Wallet

30 Desember 2026 · Spesifikasi untuk ditinjau · Proyek `control-center/`

## Tujuan dan batas

Pengguna dapat membandingkan pendapatan, status tugas, saldo, penarikan dan biaya beberapa akun tanpa menghitung ulang angka di spreadsheet. Sumber data adalah input manual, tangkapan layar yang diproses lokal, dan CSV. Ketiganya melalui pratinjau yang sama. Angka keuangan bukan data live. Jangan mengisi data awal dari contoh atau gambar percakapan.

Pertahankan monitoring VM v1, pemisahan profil, alamat loopback, dan tampilan gelap berbahasa Indonesia. Fitur keuangan tidak membaca sesi browser, memanggil API privat, mengirim perintah SSH, mengubah runner, atau memulai transaksi. Tombol **Buka Wallet resmi** hanya membuka situs HTTPS resmi dalam tab terpisah, tanpa kredensial, parameter akun, atau perpindahan profil otomatis. Ingatkan pengguna memeriksa akun yang sedang login. Jika URL Wallet belum terverifikasi, gunakan tautan berlabel **Buka PR.SOCIAL** ke beranda.

## Pengalaman pengguna

- **Ringkasan**: tampilkan saldo, penghasilan hari ini, total dibayarkan dan laba periode di atas metrik VM. Tiap kartu menyebut periode, cakupan akun dan waktu data. Jangan menyamakan waktu pembaruan SSH dengan waktu pencatatan keuangan.
- **Penghasilan**: grafik harian, mingguan (mulai Senin) dan bulanan, perbandingan akun, rincian per jaringan jika tersedia. Filter akun dan rentang tanggal berlaku juga pada tabel alternatif dan ekspor. Celah data bukan nol.
- **Detail akun**: pisahkan statistik My Tasks (semua, berjalan, ditinjau, ditolak, dibayar, jumlah dan penghasilan hari ini/30 hari/sepanjang waktu) dari Profile (disetujui, tingkat persetujuan, status tepercaya, streak, badge, progres, jaringan, handle, pengikut, jumlah tugas dan status akun tertaut). Jangan mengisi status keamanan dari tebakan OCR. Jangan simpan kontak pribadi atau kode keamanan dari gambar.
- **Wallet**: saldo tercatat, sedang diproses, total dibayarkan, jumlah pembayaran, total penghasilan, metode/jaringan, tujuan tersamarkan dan minimum per metode. Tandai **Mencapai minimum**, bukan jaminan WD; syarat akhir di situs. Jangan beri indikator positif bila data tidak lengkap atau usang.
- **Withdrawal**: catat referensi, tanggal, nominal, metode, tujuan tersamarkan dan status Pending/Paid/Rejected. Tampilkan riwayat dan pintasan resmi. Tidak ada tombol yang mengirim permintaan WD. Pengingat lokal untuk ambang saldo dan perubahan status hanya setelah konfirmasi data, tanpa duplikasi saat impor ulang.
- **Laporan**: biaya AWS, Instabox, dan lainnya diinput sesuai tanggal dan mata uang, dapat diedit atau dihapus dengan konfirmasi. Tampilkan pendapatan, penyesuaian, biaya, laba bulanan dan grafik pendapatan vs biaya. Biaya bersama dihitung sekali di tingkat gabungan. Filter akun hanya mengurangi biaya yang diatribusikan langsung ke akun; beri label biaya bersama belum dialokasikan.
- **Pengaturan**: kurs manual bertanggal, pilihan USD/IDR, backup dan restore. Gunakan komponen v1, navigasi keyboard, dialog berlabel, fokus terlihat, status tidak bergantung pada warna. Pada lebar 390 px jangan memaksa halaman bergulir horizontal.

## Alur `+ Perbarui Data`

1. Pilih akun inventaris berdasarkan ID stabil, tanggal laporan sesuai situs dan waktu observasi. Default waktu lokal aplikasi (Asia/Jakarta bila belum diubah), dapat dikoreksi. Jangan mengasumsikan batas hari situs sama dengan WIB. Impor CSV boleh mencakup beberapa akun berdasarkan ID dari template. Tolak ID tak dikenal, jangan cocokkan otomatis berdasarkan alias.
2. Pilih manual, gambar, atau CSV. Manual menyediakan formulir terpisah untuk statistik, penghasilan harian, penyesuaian, transaksi dan biaya. Bidang kosong artinya tidak diperbarui. Menghapus nilai memerlukan tindakan eksplisit.
3. Pratinjau per akun dan tanggal memperlihatkan nilai lama → baru, sumber, kesalahan, duplikat dan konflik. Setiap angka OCR dapat diperbaiki. Pengguna harus menyelesaikan konflik dan memeriksa nilai meragukan. Jika nama profil berbeda, blokir sampai pemetaan dikoreksi. Jika gambar tidak mencantumkan akun, minta konfirmasi akun tujuan. Tidak ada penyimpanan otomatis.
4. Server memvalidasi ulang dan menerbitkan tiket acak sekali pakai selama lima menit, terikat pada isi ternormalisasi, revisi inventaris dan revisi keuangan. Perubahan, kedaluwarsa atau tab lain yang menyimpan membatalkan tiket. Terapkan seluruh batch dalam satu transaksi SQLite; kegagalan tidak menyimpan sebagian. Setelah commit beri ringkasan ditambah/diubah/dilewati dan segarkan tab lain.

### OCR lokal

Tesseract.js dijalankan di Web Worker sesuai kebutuhan. Bundel engine, WASM dan data bahasa Inggris secara lokal, bukan CDN. Dukung PNG/JPEG/WebP, maksimum 6 gambar per batch, 8 MiB dan 12 megapiksel per gambar. Periksa ukuran sebelum dekode penuh, proses berurutan, sediakan progres dan batal. Jangan mengirim piksel, teks mentah atau nama berkas ke server. Lepaskan buffer, object URL dan worker setelah selesai/batal. Jangan menyimpan gambar di cache aplikasi, log, database atau backup.

Kenali My Tasks, Wallet, Profile dari judul dan posisi label. Ekstrak ringkasan, bukan tiap baris daftar tugas. Baris riwayat Wallet dan akun tertaut hanya diajukan jika label, kolom dan tanggal dapat dipetakan; sisanya diisi manual/CSV. Gunakan daftar bidang yang diizinkan, buang data keamanan dan samarkan tujuan sebelum pratinjau. Tanggal relatif membutuhkan tanggal acuan gambar; tanggal tanpa tahun wajib diverifikasi. Sorot keyakinan di bawah 85/100, pemisah ambigu, nilai tidak konsisten dan kolom terpotong. Bila OCR gagal, pertahankan isian manual dan tawarkan coba ulang. Skor tinggi bukan pengganti konfirmasi.

### CSV

Template UTF-8 per jenis data: statistik akun, jaringan, pendapatan harian, penyesuaian, WD dan biaya. Header mesin stabil, kolom wajib dan contoh format dijelaskan di halaman; tanggal ISO, desimal titik tanpa pemisah ribuan, pemisah kolom koma, dukung BOM dan pengutipan standar. Sediakan daftar ID akun untuk pemetaan. Batasi 1 MiB dan 1.000 baris per batch, termasuk batas JSON setelah normalisasi. Tampilkan nomor baris dan kolom jika gagal, jangan kirim isi baris ke log. Ekspor laporan sesuai filter; lindungi sel teks dari formula spreadsheet tanpa mengubah angka negatif yang sah. CSV laporan bukan backup penuh.

## Penyimpanan dan perhitungan

Migrasi SQLite lokal bertahap dan transaksional, tanpa mengubah histori monitoring. Modul server keuangan memiliki tabel terpisah untuk observasi statistik per bidang, akun tertaut, angka harian, penyesuaian, WD, biaya, pengaturan metode, kurs, revisi dan catatan batch. Setiap nilai memiliki asal (`manual`, `ocr`, `csv`), waktu observasi UTC, tanggal laporan dan waktu pencatatan UTC. Koreksi menyimpan revisi, bukan entri tambahan. Catatan keuangan tidak ikut retensi tujuh hari monitoring. Jangan menyimpan alamat payout lengkap, rahasia atau teks bebas hasil OCR.

| Jenis | Identitas dan aturan |
| --- | --- |
| Statistik | Akun + bidang + waktu observasi + jaringan bila relevan. Pakai observasi terbaru per bidang, bukan terakhir diimpor. Impor historis tidak menimpa saldo terbaru. Nilai berumur lebih dari 24 jam ditandai usang. |
| Penghasilan harian | Satu total per akun dan tanggal situs. `Today` serta `Earned` untuk hari yang sama memperbarui angka yang sama, tidak dijumlah. `Counting` bersifat sementara. Rincian per jaringan bukan tambahan atas total. |
| Penyesuaian | ID transaksi per akun; koreksi/refund bertanda hanya diterapkan jika belum termasuk angka harian. Jika cakupan tidak diketahui, tandai belum direkonsiliasi dan jangan tampilkan laba final. |
| WD | Unik per akun + referensi situs. Perubahan Pending → Paid memperbarui transaksi. Tanpa referensi gunakan ID lokal; tandai kecocokan tanggal/nominal/metode untuk ditinjau, jangan satukan otomatis dua transaksi sah. |
| Biaya | ID stabil, tanggal, kategori, nominal asli, mata uang, cakupan opsional akun/server. Cek kemungkinan duplikasi seperti WD. Penghapusan server tidak menghapus biaya historis. |

Gunakan string desimal pada API dan bilangan bulat berskala di SQLite (sepersejuta USD, rupiah utuh); hitung dengan integer presisi tepat, cek batas dan tolak presisi berlebih. Tampilkan minimal empat desimal USD untuk saldo atau nominal kecil, pertahankan digit signifikan hingga enam. Kurs IDR per USD positif bertanggal, gunakan kurs terakhir pada atau sebelum tanggal transaksi untuk laporan dan tanggal observasi untuk saldo. Simpan kurs yang dipakai untuk biaya IDR. Pembulatan setengah menjauh dari nol hanya saat konversi ke satuan penyimpanan atau penyajian. Jika tidak ada kurs, tampilkan nilai asli dan tandai konversi belum tersedia.

- Saldo, 30 hari, sepanjang waktu dan paid out adalah angka situs, bukan penjumlahan snapshot. Pisahkan **Paid out menurut Wallet** dari **WD tercatat berstatus Paid**. Jangan menyimpulkan saldo dari selisih earned dan paid out; WD bukan biaya dan tidak mengubah saldo tercatat otomatis.
- Laba periode = jumlah pendapatan harian + penyesuaian yang belum termasuk − biaya periode. Jangan membagi angka 30 hari menjadi estimasi harian. Bila sebagian hari/akun belum ada, tampilkan subtotal berlabel cakupan dan laba sementara, bukan hasil lengkap. Tanpa observasi tampilkan `—`. Tampilkan tanggal per bidang dan sumber saat melihat detail.

## Integrasi, privasi dan pemulihan

Pertahankan React/Vite, Express, Zod, SQLite dan proteksi loopback, Host/Origin, CSRF serta batas JSON 1 MiB v1. Gunakan endpoint lokal khusus keuangan untuk ringkasan, riwayat berpaginasi, preview/apply, templat dan ekspor. Kirim notifikasi perubahan berupa revisi melalui SSE, bukan seluruh histori; muat ulang data terkait tanpa memicu SSH. Kegagalan OCR atau impor tidak menghentikan monitoring. Jangan menulis payload ke log atau memasukkan data pengguna ke Git.

Backup v2 menyertakan inventaris, preferensi dan keuangan termasuk provenance serta kurs, tanpa konfigurasi akses, tiket, gambar, atau telemetry. Backup lokal berisi data sensitif; tampilkan peringatan sebelum unduh. Untuk backup di atas batas JSON, pecah menjadi bagian bernomor dalam satu arsip, masing-masing dikirim di bawah batas, validasi manifest, urutan, batas ukuran terurai dan keterkaitan seluruh bagian sebelum satu transaksi restore. Batasi staging lokal sementara (maks. 32 MiB terurai, kedaluwarsa lima menit), bersihkan saat batal/kedaluwarsa/restart. Tolak arsip rusak atau terlalu besar tanpa perubahan data.

Restore v2 memerlukan preview jumlah dan konflik, konfirmasi penggantian penuh serta tiket terikat revisi. Setelah berhasil reset monitor seperti v1, semua server dijeda dan alias SSH kosong. Backup v1 tetap dapat dipulihkan sebagai inventaris saja; pertahankan keuangan, blokir jika akun yang memiliki data keuangan hilang atau berubah identitas sampai pengguna memetakan dan mengonfirmasi pemilik data. Penghapusan akun dengan riwayat diblokir; sediakan pengarsipan lokal agar riwayat tetap dapat dilaporkan. Perubahan alias biasa tidak memindahkan data.

## Kriteria penerimaan

1. Instalasi lama dapat dimigrasikan tanpa kehilangan inventaris dan histori; instalasi baru tidak menampilkan angka keuangan contoh. Tidak ada akses VM, situs, CDN atau transaksi dalam tes.
2. Uji fixture sintetis ketiga jenis screenshot, termasuk `$0.0019`, `$2.2752`, `9,036`, `99.3%`, nilai negatif, data terpotong dan akun salah. Pastikan tidak ada gambar atau rahasia yang terkirim. Uji worker benar-benar berjalan offline, batal dan fallback manual.
3. Dua impor untuk hari yang sama, misalnya `$0.90` lalu `$1.20`, menghasilkan `$1.20`, bukan `$2.10`. WD Pending lalu Paid dihitung sekali dan tidak mengurangi profit. Uji kelengkapan, kurs hilang, batas tanggal, saldo usang, subtotal, biaya bersama dan koreksi historis.
4. Uji CSV rusak, formula, duplikasi, konflik antar-tab, tiket kedaluwarsa, rollback, ekspor dan restore v1/v2 termasuk arsip terpotong. Tidak ada data yatim atau aktivasi SSH setelah restore.
5. TypeScript, build, Vitest dan Playwright v1 serta v2 lulus dengan database sementara. Periksa desktop, 390 px, keyboard, grafik, penyegaran dua tab dan isolasi pengumpulan data. Verifikasi visual memakai gambar sintetis yang disamarkan, bukan screenshot pribadi dalam repositori.
