# PR.SOCIAL Control Center

Panel pribadi di laptop Windows untuk inventaris, log dan metrik. Dashboard **tidak** menjalankan, memindahkan, menghentikan, atau mengubah konfigurasi proses di VM. Mengedit pemetaan akun hanya mengubah catatan lokal.

## Jalankan

Gunakan Node.js 24 dan OpenSSH Client. Kedua VM perlu `python3`. Di Windows, klik dua kali **Buka Dashboard.cmd**, lalu buka alamat yang tercetak. Alternatif dari folder `control-center`:

```powershell
npm ci
npm run build
npm start
```

Buka <http://127.0.0.1:3000>. Di sesi berikutnya cukup `npm start`. Tekan Ctrl+C untuk menutup dashboard. Saat laptop mati tidak ada pengumpulan metrik atau notifikasi. Abaikan instruksi deployment untuk runner di folder induk; ini aplikasi yang berbeda.

## Hubungkan server

1. Gunakan akun Windows pribadi. Siapkan alias OpenSSH di `%USERPROFILE%\.ssh\config` (bukan di repo). Gunakan **alias berbeda** untuk kedua mesin. Contoh tanpa data akses asli:

   ```sshconfig
   Host monitor-aws
       HostName <host Lightsail>
       User ubuntu
       IdentityFile "D:/lokasi/key.pem"
       IdentitiesOnly yes

   Host monitor-box
       HostName ssh.instabox.sh
       Port 2222
       User <identitas SSH privat dari penyedia>
   ```

2. Periksa fingerprint host dengan informasi tepercaya dari penyedia sebelum menyetujui koneksi pertama. SSH ke Instabox dapat membangunkan VM dan memakai kuota. Hindari opsi `StrictHostKeyChecking=no`. Gunakan hanya profil tepercaya tanpa perintah lokal, tunnel, atau forwarding. Jangan tempel isi kunci, token, cookie atau password ke dashboard.
   Untuk memisahkan akses dari konfigurasi SSH pribadi, simpan blok `Host` di `%USERPROFILE%\.prsocial-control\ssh_config`. Jika ada, panel memakai berkas ini dengan `ssh -F` sebagai pengganti konfigurasi biasa. Batasi akses ke pengguna lokal dan jangan bagikan berkas ini.
3. Sebelum `npm start`, jalankan `$env:CONTROL_CENTER_ALIASES = 'lightsail:monitor-aws,instabox:monitor-box'` dalam PowerShell yang sama. Alternatif permanen: simpan teks `lightsail:monitor-aws,instabox:monitor-box` di `%USERPROFILE%\.prsocial-control\aliases.txt` (UTF-8), lalu mulai ulang panel. Masukkan **nama alias saja** di formulir, misalnya `monitor-aws`. Jenis kolektor harus sesuai daftar lokal.
4. Di **Server**, edit satu mesin, masukkan alias yang sesuai, centang pemantauan berkala, uji koneksi dan terapkan. Pastikan label sesuai mesin. Jangan menghubungkan dua entri ke VM yang sama. Jeda bila tidak ingin mengumpulkan data lagi. Setelah restart aplikasi atau bila Instabox putus, gunakan **Mulai pemantauan** untuk melanjutkan.

## Membaca hasil

- “Lokal terhubung” hanya berarti browser menerima data dari backend laptop. Periksa status SSH di kartu server dan status proses di tabel akun secara terpisah. CPU perlu dua sampel. Tanda `—` artinya belum ada data, bukan nol.
- Instabox menggunakan `runner.nohup.log` dan `runner-jokowis.nohup.log`, bukan log gabungan. Lightsail memakai journal `prsocial-gibrans.service`. Jika sumber tidak terbaca, periksa lokasi berkas serta izin baca pengguna SSH. Jangan beri sudo penuh untuk dashboard.
- Jumlah review bukan pembayaran. Peringatan aktivitas sepi bukan bukti proses berhenti. Log yang ditampilkan terbatas dan disaring; tidak ada arsip mentah di panel.

## Data dan pengujian

Database `control.sqlite` disimpan di `%USERPROFILE%\.prsocial-control` atau lokasi dari `CONTROL_CENTER_HOME`. Cadangan JSON hanya untuk dokumentasi dan preferensi, bukan histori, kredensial atau konfigurasi SSH. Simpan secara privat karena bisa memuat email. Ekspor dulu sebelum impor: penerapan mengganti inventaris lokal dan memerlukan pengaturan ulang koneksi. Password tetap di dokumentasi pribadi terpisah.

```powershell
npm run check
npm test
npm run build
npx playwright install chromium
npx playwright test
```

Matikan panel sebelum tes browser supaya port 3000 bebas. Tes menggunakan direktori sementara. Jangan expose server lewat port publik atau reverse proxy. Sebelum pindah ke VPS, tambahkan autentikasi, jaringan privat, penyimpanan persisten dan verifikasi ulang setiap host.
