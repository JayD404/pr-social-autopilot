# Clerk Development — uji tanpa SSH

Gunakan Node 24 dan direktori `control-center`. Ini bukan prosedur deployment. Jangan gunakan launcher lama, database produksi, atau salinan kredensial runner.

1. Pertahankan mode Clerk saat ini sampai pengujian offline selesai. Gunakan Google untuk masuk dan mendaftar. Matikan metode login lain (termasuk password, kode email dan tautan login). Wajibkan verifikasi dua langkah pada akun Google Primary. Pemeriksaan tautan akun Google terverifikasi bukan bukti metode login atau MFA untuk setiap sesi.
2. Di **Users**, pilih akun Google Primary yang sudah diverifikasi dan salin User ID berawalan `user_`. Nama variabel `CLERK_OWNER_ID` tetap dipakai untuk kompatibilitas. Hanya ID ini menjadi Primary, tidak ada promosi otomatis. Gunakan ID sesuai lingkungan.
3. Rotasi secret Development yang pernah terekspos di **View Clerk API keys**. Cabut key lama. Edit `control-center/.env.local` langsung di editor, jangan melalui command line atau chat. Hanya publishable key boleh berawalan `VITE_`.

```dotenv
VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
CLERK_OWNER_ID=user_...
```

4. Sesudah persetujuan pengujian langsung, `npm run build:test`, lalu `npm run preview:clerk`. Buka `http://127.0.0.1:3107/login` (bukan localhost). Proses ini menghubungi Clerk Development, tetapi inventaris hanya di memori, tanpa SSH, push atau data live. Identitas dan audit terpisah di `~/.prsocial-control/clerk-development/identity.sqlite`. Tutup dengan Ctrl+C.
5. Pastikan Primary bisa membuka Pengguna. Setelah persetujuan, ubah **Access mode → Public** di Clerk Development saja. Uji lewat akun Google lain di profil browser berbeda. Tanpa undangan, akun tersebut harus langsung melihat monitoring, bukan menu keuangan atau konfigurasi. Periksa `/api/backup` dan `/api/users` menghasilkan 403. Uji blokir saat dashboard terbuka, login ulang saat diblokir, buka blokir dan logout.

Semua ID selain Primary menjadi Viewer, termasuk mantan Admin. Hak keuangan dan undangan lama tidak dibaca. Status blokir melekat pada ID Clerk, bukan alamat email, dan tidak menghentikan pendaftaran dengan akun lain. Pengguna tercatat setelah akses pertama ke panel; waktu bergabung lama yang tidak diketahui tidak direkayasa. Profil dan riwayat akses hanya untuk Primary. Alias akun operasional bersifat publik bagi semua Viewer: gunakan nama tampilan tanpa informasi pribadi. Nama server, teks log mentah, detail error dan peringatan yang tidak dikenali tidak diteruskan.

Mengembalikan Clerk ke Invite-only membatasi pendaftaran baru saja, bukan akses akun yang sudah ada. Gunakan blokir lokal untuk mencabut akses.

## Pengujian tanpa jaringan Clerk

`npm run check`, `npm test`, `npm run build:test`, `npx --no-install playwright test e2e/identity.spec.ts`. Playwright membuat build khusus `dist-fixture` di `127.0.0.1:3117`. Fixture hanya di memori, menggunakan adapter uji dan tidak mengirim email. Jangan layani fixture sebagai dashboard nyata.

## Sebelum produksi

`npm start` pada loopback port 3000 memerlukan `PANEL_AUTH_MODE`, `PANEL_ORIGIN` (HTTPS tanpa garis miring akhir), `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` dan `CLERK_OWNER_ID` dari lingkungan layanan, bukan `.env.local`. Gunakan hanya key live dan ID Primary dari instance produksi. Konfigurasikan Google OAuth Production dan verifikasi DNS Clerk terlebih dahulu. Gunakan Account Portal untuk mendaftarkan Primary sebelum aktivasi. Simpan nilai di luar repo dengan izin terbatas.

Mode kosong atau tidak dikenal menghentikan startup. Gunakan `cloudflare-clerk` dengan `CF_ACCESS_ISSUER` dan `CF_ACCESS_AUDIENCE` selama transisi. Setelah OAuth siap, gunakan `clerk` dan uji origin sebelum melepas Access khusus hostname dashboard: `/` tanpa sesi harus menuju `/login`, `/api/me`, `/api/snapshot` dan `/api/events` harus 401. Untuk rollback, pulihkan kebijakan Access dahulu, lalu kembalikan mode ganda dan periksa pemantauan setelah restart.

Selama transisi Tunnel meneruskan Host publik dan assertion Access. Semua rute termasuk aset memerlukan JWT Access. Untuk API dan halaman privat, alamat Access harus sama dengan email Google terverifikasi. Pengguna di luar kebijakan Access belum bisa masuk meski pendaftaran Clerk terbuka. Uji dua akun yang diizinkan, SSE, pemblokiran dan rollback sebelum memperluas akses. Jangan menonaktifkan Access tanpa persetujuan terpisah. Cadangkan kedua database secara konsisten sebelum setiap rilis dan jangan memulihkan database lama di atas data baru tanpa rekonsiliasi.
