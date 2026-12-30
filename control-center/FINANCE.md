# Penghasilan dan Wallet

**Penarikan (WD) hanya dicatat lokal.** Panel tidak mengirim transaksi, membaca sesi situs, atau menjalankan SSH untuk mengambil angka keuangan. **Buka PR.SOCIAL** membuka beranda resmi di tab lain. Periksa sendiri akun yang sedang masuk dan syarat penarikan di situs. **Mencapai minimum** menunjukkan perbandingan saldo segar dengan batas metode, bukan persetujuan penarikan.

## Memperbarui data

Untuk beralih dari v1, unduh JSON inventaris dulu, tutup proses server lokal v1, lalu jalankan **Buka Dashboard.cmd**. Alternatif terminal dari `control-center`: jalankan `npm ci`, `npm run build`, lalu `npm start`. Saat pertama dijalankan v2 menambahkan tabel keuangan ke SQLite lokal. Pemantauan dimulai dalam keadaan dijeda setelah restart; aktifkan kembali dari **Server** bila diperlukan. Menutup tab saja tidak menghentikan server.

1. Pilih **Perbarui Data**. Cocokkan ID akun dengan inventaris, bukan hanya alias. Gunakan tanggal laporan yang tertera di situs dan waktu saat angka diamati, meski baru diimpor hari ini. Zona awal panel adalah Asia/Jakarta; pergantian hari situs bisa berbeda.
2. Pilih isian manual, gambar, atau CSV. Kosong tidak berarti nol. Gunakan tindakan hapus dan konfirmasi untuk menghapus catatan.
3. Periksa nilai lama dan baru, akun, tanggal, sumber, serta kemungkinan duplikat. Untuk dua WD sah dengan tanggal, metode, dan nominal sama tanpa referensi, pilih transaksi berbeda. Jika itu perubahan status, pilih transaksi lama. Gunakan referensi situs yang sama untuk perubahan Pending → Paid.
4. Simpan setelah pratinjau benar. Satu kelompok disimpan sekaligus atau tidak sama sekali. Jika isian berubah, tab lain menyimpan, atau sudah lewat lima menit, buat pratinjau baru. Periksa jumlah yang ditambah, diubah, dan dilewati.

### Gambar dan privasi

Gunakan PNG, JPEG, atau WebP: hingga **6 gambar**, masing-masing **8 MiB dan 12 juta piksel** maksimum. Sisakan judul My Tasks, Wallet, atau Profile, label, angka, dan tanggal. Tutupi alamat lengkap, kontak, kode keamanan, dan data pribadi sebelum memilih berkas. Gunakan tujuan tersamarkan, misalnya `T3***98`.

Pengenalan teks bahasa Inggris berjalan di browser dengan aset lokal. Gambar dan teks mentah bukan bagian dari catatan atau cadangan. Hanya bidang terpilih yang diteruskan ke layanan lokal untuk diperiksa. Pastikan profil sesuai; bila identitas tidak terlihat, konfirmasi akun tujuan. Verifikasi angka yang buram, pemisah ribuan/desimal, tanggal relatif atau tanpa tahun, dan skor di bawah 85. Skor tinggi pun bisa salah. Jika kolom terpotong atau riwayat tidak terbaca, batalkan dan lengkapi secara manual. Daftar tugas bukan total pendapatan.

### CSV impor

Unduh template untuk **satu jenis**. Pertahankan semua header, termasuk kolom opsional. Gunakan UTF-8 (BOM boleh), pemisah koma dan tanda petik ganda untuk sel yang mengandung koma. Maksimum **1.000 baris data** dan **1 MiB**; JSON hasil pembacaan juga harus muat dalam batas 1 MiB. Jika gagal, periksa baris dan kolom yang ditandai atau pecah berkas.

Setiap template diawali `accountId,date,observedAt`. Gunakan ID inventaris, tanggal situs `YYYY-MM-DD`, dan waktu observasi UTC lengkap berakhiran `Z`. Isi nominal tanpa simbol mata uang atau pemisah ribuan. USD memakai titik dan paling banyak enam digit desimal; IDR rupiah utuh.

| Jenis | Kolom setelah tiga kolom awal | Isi |
| --- | --- | --- |
| Statistik | `field,value,network` | Contoh `balance,2.2752,`. Isi `network` hanya untuk `networkEarned`. |
| Jaringan | `network,handle,followers,tasks,status` | Jumlah pengikut dan tugas bilangan bulat nonnegatif. |
| Penghasilan harian | `amount,provisional` | `true` jika masih Counting, `false` jika sudah final. |
| Penyesuaian | `ref,amount,included` | Nominal boleh negatif. `true` bila sudah termasuk total harian, `false` jika belum, kosong jika belum diketahui. |
| WD | `ref,amount,method,masked,status` | Referensi boleh kosong. Tujuan wajib tersamarkan. Status `Pending`, `Paid`, atau `Rejected`. |
| Biaya | `category,currency,amount,serverId` | `USD` atau `IDR`; `serverId` opsional. Kosongkan `accountId` untuk biaya bersama. |

Contoh sintetis penghasilan harian (ganti `akun-uji` dengan ID yang benar):

```csv
accountId,date,observedAt,amount,provisional
akun-uji,2026-12-29,2026-12-29T09:30:00Z,1.20,false
```

## Membaca laporan

- **Penghasilan**: pilih akun, tanggal, dan hari/minggu/bulan. Minggu dimulai Senin. Total sementara USD 0.90 yang diperbarui menjadi USD 1.20 pada hari yang sama menghasilkan USD 1.20, bukan USD 2.10. Jangan tambahkan rincian jaringan atau total 30 hari ke angka harian.
- **Wallet**: saldo dan total dibayar menurut situs memakai observasi terbaru per bidang, bukan jumlah semua observasi. Data lebih dari 24 jam ditandai usang. Koneksi VM tidak memperbaruinya. WD lokal berstatus Paid dilaporkan terpisah dan tidak mengubah saldo otomatis.
- **Laporan**: laba = pendapatan harian + penyesuaian yang belum termasuk − biaya. Contoh: USD 1.20 − refund 0.10 − biaya 0.25 = **USD 0.85**, meski ada WD 0.50. Biaya bersama dikurangi sekali pada gabungan, bukan pada tiap akun. `—` berarti tidak ada nilai. Periksa cakupan sebelum memakai subtotal: hari atau akun kosong, Counting, penyesuaian belum jelas, dan kurs hilang dapat membuat hasil sementara.
- **Kurs**: masukkan rupiah per 1 USD beserta tanggal berlakunya. Konversi memakai kurs terakhir pada atau sebelum tanggal transaksi (tanggal observasi untuk saldo), bukan kurs masa depan. Masukkan kurs sebelum mencatat biaya IDR karena kurs biaya dikunci saat pencatatan. Tanpa kurs, periksa nominal asli; konversi yang belum tersedia bukan nol.
- **Ekspor CSV** berisi catatan asli dalam rentang tanggal dan akun terpilih. **Rekap USD/IDR** berisi hasil perhitungan sesuai interval dan mata uang pilihan. Teks yang dapat dibaca sebagai rumus spreadsheet diberi awalan pengaman. Ekspor ini bukan template impor atau cadangan lengkap.

## Arsip akun dan pemulihan

Arsipkan akun yang tidak aktif agar riwayat tetap tersedia. Akun yang memiliki riwayat keuangan tidak dapat dihapus. Pulihkan dari arsip untuk mengaktifkannya kembali. Mengganti alias tidak memindahkan histori ke akun lain.

Di **Pengaturan**, buat cadangan sebelum memulihkan data. **Simpan berkas secara privat**: cadangan v2 berisi inventaris, preferensi, catatan keuangan, sumber, dan kurs. Jangan unggah ke Git atau layanan publik. Cadangan tidak memuat konfigurasi akses SSH, tiket, gambar atau telemetri.

- **ZIP v2** mengganti seluruh data yang dicadangkan. Gunakan ZIP utuh tanpa mengubah urutan atau isi bagian. Batas setelah diurai 32 MiB termasuk manifest. Periksa jumlah data dan konflik di pratinjau sebelum menyetujui penggantian. Jika batal, kedaluwarsa setelah lima menit, atau layanan dimulai ulang, pilih berkas kembali. Arsip rusak tidak boleh diterapkan.
- **JSON v1** memulihkan inventaris dan preferensi tanpa mengganti keuangan. Jika ID hilang atau identitas berubah, cocokkan setiap pemilik riwayat satu per satu. Batalkan jika tidak yakin.
- Setelah pemulihan, server dijeda dan alias SSH dikosongkan. Periksa kembali pemetaan akun dan pengaturan akses sebelum menyalakan pemantauan.
