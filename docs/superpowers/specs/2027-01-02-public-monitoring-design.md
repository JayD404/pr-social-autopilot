# Control Center — Primary dan Viewer Monitoring

Tujuan: siapa pun dengan akun Google terverifikasi dapat memantau tanpa undangan. Login tetap wajib. Hanya ID Clerk yang dikonfigurasi per lingkungan menjadi Primary. Tanpa konfigurasi valid, akses ditolak.

## Pilihan

A hanya menampilkan ringkasan, sehingga aktivitas per akun tidak terlihat. B (dipilih) menambahkan alias, aktivitas, log tersensor dan peringatan operasional tanpa membuka keuangan. C menampilkan keuangan dan tidak dipilih karena data itu akan terlihat oleh semua pendaftar.

## Aturan

- Hapus alur undangan dan pemberian peran dari UI serta API. Abaikan hak Admin dan izin keuangan lama, termasuk undangan tertunda. Pertahankan riwayat dan status blokir. Pengguna selain Primary otomatis menjadi Viewer kecuali diblokir. Login ulang tidak membuka blokir.
- Primary mempertahankan kontrol operasional, pengaturan, backup dan akses keuangan yang sudah ada. UI keuangan tetap hanya baca. Halaman Pengguna menampilkan profil, email, peran, waktu bergabung dan login terakhir yang diketahui, status, blokir/buka blokir serta audit WITA. Primary tidak bisa diblokir.
- Viewer hanya membaca ringkasan, grafik, kesehatan server, alias dan aktivitas akun, log serta peringatan operasional. Backend membentuk respons khusus dari kolom yang diizinkan untuk API dan SSE. Gunakan label peristiwa aman, bukan teks mentah log, alasan kegagalan atau pesan SSH. Hilangkan data finansial termasuk notifikasi, detail profil operasional, alamat privat, konfigurasi, ekspor, dan seluruh kontrol perubahan. Rute tak dikenal ditolak.
- Periksa sesi dan status lokal; putuskan stream saat diblokir. Uji login pertama, akses lama, blokir lalu login ulang, pembatasan API/SSE, kebocoran data dan tampilan mobile menggunakan fixture offline.

## Batas rilis

Implementasi dan verifikasi lokal dahulu. Mode Public Clerk Development baru diaktifkan setelah kontrol akses siap. Login Google tidak mencakup alamat tanpa akun Google. Perubahan Cloudflare Access, Clerk Production, VPS dan deployment memerlukan persetujuan terpisah. Jangan ubah runner atau data produksi.
