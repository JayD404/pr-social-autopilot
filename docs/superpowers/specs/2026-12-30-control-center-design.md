# PR.SOCIAL Control Center — desain lokal v1

## Tujuan dan batas

Satu operator memakai browser laptop untuk mendokumentasikan akun, memantau dua VM, menelusuri masalah, dan memperbaiki konfigurasi koneksi serta pemantauan tanpa mengedit kode. Dashboard tidak wajib menyala agar layanan jarak jauh berjalan. Saat laptop mati tidak ada sampling atau notifikasi; grafik menampilkan celah, bukan angka nol. Tidak ada deployment, perubahan layanan remote, terminal bebas, atau pengaturan aksi Instagram di v1.

## Pengalaman operator

- Tampilan hybrid pilihan C: permukaan gelap netral, garis pemisah tipis, angka tabular, aksen emerald untuk kondisi sehat, label dan ikon untuk membedakan peringatan, gagal, serta belum diketahui. Navigasi kiri ringkas berubah menjadi menu di layar kecil. Bahasa Indonesia, waktu Asia/Jakarta secara default, navigasi keyboard, fokus terlihat, dan grafik dengan ringkasan teks.
- Ringkasan membuka dengan waktu sinkronisasi dan tombol perbarui, masalah yang perlu ditinjau, lalu tabel akun (VM, proses, aktivitas terakhir, alasan berhenti) dan dua panel VM (CPU, RAM, disk, uptime). Klik masalah menuju detail dan log terfilter. Tidak ada data contoh pada tampilan operasional.
- Akun: cari, tambah, edit, hapus dengan konfirmasi, catat alias, email opsional, username IG, tanggal dibuat, profil, VM dan catatan nonrahasia. Pemetaan awal lokal: jigs dan jokowis di Instabox, gibrans di Lightsail Sydney. Jangan mengisi nilai yang tidak diketahui atau mengimpor Excel otomatis. Perubahan pemetaan hanya mengubah dokumentasi, bukan memindahkan proses.
- Server: edit label, jenis kolektor, alias SSH lokal dan interval. Uji koneksi sebelum menerapkan perubahan. Kegagalan tidak mengganti konfigurasi sebelumnya. Tampilkan ringkasan perubahan dan izinkan kembali ke konfigurasi terakhir yang berhasil. Tolak penghapusan server yang masih dirujuk akun. Hapus catatan tidak pernah menghapus VM atau akun asli.
- Aktivitas dan log: filter akun, server, periode dan tingkat masalah. Grafik 1 jam/24 jam/7 hari dari sampel lokal; hitungan tugas masuk review bukan bukti pembayaran. Tampilkan potongan terbaru tersanitasi, pencarian, jeda gulir dan tautan ke sumber masalah.
- Pengaturan: zona waktu tampilan, ambang peringatan, interval 60 detik default (30–900 detik), jeda pemantauan per server, serta backup JSON berversi untuk dokumentasi dan preferensi saja. Pratinjau konflik dan validasi sebelum impor transaksional; tidak ada penimpaan diam-diam atau aktivasi koneksi dari impor.

## Komponen dan aliran data

Proyek mandiri `control-center/` dengan React, TypeScript, Vite, Tailwind, shadcn/ui, Lucide dan Recharts. Node/Express menyajikan aset dan API satu origin di `127.0.0.1:3000`. SQLite lokal menyimpan akun, server, preferensi, versi konfigurasi, sampel, peringatan dan riwayat perubahan tanpa rahasia. Simpan waktu UTC, pangkas sampel setelah 7 hari. Jangan simpan log mentah; gunakan buffer ringkas di memori. Pisahkan direktori data dari kode dan abaikan di Git. VPS/Docker Compose adalah tahap nanti, dengan autentikasi dan jaringan privat sebelum akses nonlokal.

Browser meminta snapshot lalu berlangganan pembaruan SSE. Sambung ulang mengambil snapshot baru tanpa membuat kolektor ganda. Backend menyediakan operasi terstruktur untuk inventaris, tes koneksi, pengaturan, impor/ekspor dan baca metrik/log. UI tidak mengirim perintah shell. Satu kolektor per VM, tanpa polling tumpang tindih; pantau hanya setelah operator mengaktifkan VM. SSH bisa membangunkan VM yang dijeda: tampilkan konsekuensi sebelum aktivasi dan jangan sambung ulang otomatis ke Instabox setelah putus sampai operator meminta cek ulang.

## Sumber kebenaran dan kegagalan

- Ambil uptime, RAM tersedia, penggunaan disk root dan CPU dari selisih dua sampel Linux. CPU belum tersedia saat sampel pertama. Timeout SSH 12 detik; tampilkan waktu sukses terakhir dan status tidak diketahui bila koneksi gagal, bukan menyimpulkan proses mati. Tandai data lama setelah dua interval tanpa sampel baru.
- Instabox: periksa proses per profil, baca `runner.nohup.log` untuk jigs dan `runner-jokowis.nohup.log` untuk jokowis. Jangan membagi `runner.log` atau JSONL gabungan berdasarkan tebakan. AWS: periksa unit `prsocial-gibrans.service` dan jurnal spesifik unit. Jangan gunakan pengontrol Instabox untuk AWS.
- Bedakan VM terjangkau, proses aktif, dan bukti kemajuan. Deteksi pesan login/verifikasi, restart berulang dan resource melewati ambang. Jika tidak ada hasil baru selama 15 menit, tampilkan “Belum ada aktivitas baru”, bukan “Macet”; hormati durasi tunggu yang dilaporkan. Peringatan lokal dapat ditandai dibaca. Jangan melakukan restart otomatis.
- Baca log secara inkremental dengan posisi file atau cursor jurnal, batasi ukuran per pembacaan dan tandai rotasi atau bagian hilang. Deduplicasi berdasarkan sumber dan posisi, bukan nomor call yang dapat berulang. Jika sumber tidak tersedia, tampilkan alasannya tanpa mengganggu VM lain.

## Batas keamanan

Hanya alias OpenSSH yang diizinkan melalui konfigurasi lokal di luar repo; simpan kunci dan identitas koneksi sensitif di konfigurasi SSH milik operator. Browser tidak menerima token, password, cookie, isi PEM atau state Playwright. Gunakan proses SSH tanpa shell lokal, verifikasi host key, mode noninteraktif dan daftar perintah baca tetap. Batasi Host dan Origin, tanpa CORS terbuka, lindungi mutasi dengan token CSRF, validasi input, batasi ukuran impor dan redaksi log sebelum pengiriman. Tampilkan log sebagai teks. Jangan mengekspos direktori proyek atau database melalui server statis.

## Penerimaan

Uji dengan data sintetis terpisah: kedua profil Instabox tidak tercampur, AWS restart dan nomor call berulang, SSH gagal, log hilang/berotasi, timer panjang, grafik terputus, SSE tersambung ulang, impor gagal tanpa perubahan, dan rollback konfigurasi. Uji penolakan alias liar, request lintas origin serta kebocoran rahasia ke UI/ekspor. Uji browser desktop dan lebar 390 px termasuk keyboard, penyimpanan setelah restart, dan kondisi awal offline. Verifikasi live hanya dengan tes baca pada VM yang diaktifkan operator; bandingkan status dengan sumber masing-masing tanpa mengubah runner.
