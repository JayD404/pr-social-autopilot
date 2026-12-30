# Control Center v2 — Earnings & Wallet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satukan laporan keuangan dan performa akun dari manual, screenshot lokal dan CSV tanpa mengubah runner, sesi, atau saldo di situs.

**Architecture:** Satu kontrak data menghubungkan tiga sumber ke preview dan transaksi SQLite yang sama. Server menghitung laporan dengan bilangan bulat; React membaca laporan terfilter dan menerima revisi dari SSE. OCR dan pembacaan berkas dilakukan di browser lokal.

**Tech Stack:** Node.js 24, Express, node:sqlite, TypeScript, Zod, React/Vite, Recharts, Tesseract.js, Papa Parse, fflate, Vitest, Playwright.

**Spec:** [Spesifikasi v2](../specs/2026-12-30-control-center-v2-design.md) — baca bersama rencana ini.

## Global Constraints

- Semua path dan perintah berikut relatif terhadap `control-center/`. Pertahankan perubahan lokal v1, khususnya `README.md`, `server/main.ts`, `server/ssh.ts`; jangan stage perubahan di luar tugas.
- UI Indonesia, gelap, keyboard dan 390 px. Zona waktu awal Asia/Jakarta. Tanggal situs eksplisit, waktu observasi dan pencatatan UTC. Kosong bukan nol; usang jika >24 jam.
- USD dalam sepersejuta, IDR rupiah utuh. API memakai string desimal, bukan float. Jangan menjumlahkan snapshot atau menghitung WD sebagai biaya.
- Loopback, Host/Origin, CSRF, JSON 1 MiB, tiket 5 menit sekali pakai. Jangan menyimpan screenshot, data keamanan, kredensial, alamat lengkap atau payload mentah ke log/backup.
- Tanpa data contoh produksi, akses VM/situs/CDN dalam tes, WD otomatis, atau perubahan konfigurasi monitoring. SQLite sementara, alias kosong, fixture sintetis saja. Jangan menghentikan panel pengguna di port 3000.
- Git: setiap langkah commit menggunakan `git add -p -- <file yang sudah ada>` dan `git add -- <file baru tugas>` lalu `git diff --cached --check` dan `git commit -m "<pesan tugas>"` hanya setelah memeriksa scope staging. Koordinator melakukan commit berurutan, bukan pekerja paralel.

## Review Focus

1. Dua screenshot berbeda waktu melaporkan hari yang sama: nilai terbaru mengganti angka sementara; impor terlambat tidak memundurkan saldo (T2).
2. Dua WD sah pada hari dan nominal sama tanpa referensi: minta keputusan, jangan gabungkan diam-diam (T2).
3. Koma ribuan pada `9,036` berbeda dari koma desimal lokal; nominal meragukan tidak boleh tersimpan otomatis (T5).
4. Respons laporan filter lama datang setelah filter baru: jangan tampilkan angka milik akun lain (T7).
5. Restore v1 memakai ulang ID dengan identitas lain: jangan pindahkan histori tanpa pemetaan eksplisit (T9).

---

## Pembagian dan urutan

Delapan peran `chatgpt-top`: (1) kontrak, SQLite dan batch T1–2; (2) OCR T5; (3) CSV T4; (4) impor dan penghasilan T6–7; (5) Wallet T8; (6) perhitungan, laporan dan biaya T3/T8; (7) review independen keamanan dan akurasi tiap tahap; (8) pengujian integrasi T10. Koordinator memegang file bersama, HTTP, backup T9, dependensi dan commit. Setelah T1, kerjakan T2, T4, T5 terpisah; T3 setelah T2; T6 setelah T2–5; T7–8 setelah T6; T9 setelah T2 dan integrasi HTTP; T10 terakhir. Review sebelum menggabungkan tiap keluaran dan review akhir seluruh diff. Jangan jalankan dua penulis pada file atau lockfile yang sama.

Pengecualian urutan: tulis dan jalankan dua langkah awal T10 segera setelah T1 sebagai baseline merah. Definisikan tipe bersama `Issue` dari T2 dalam T1 agar T4 bisa berjalan paralel. Gunakan `e2e/server.ts` dengan penghitung panggilan SSH yang hanya dapat dibaca lewat route tes, tidak di aplikasi produksi.

## T1 — Kontrak, presisi, migrasi dan isolasi tes

**Files:** buat `shared/finance.ts`, `shared/money.ts`, `server/finance/schema.ts`, `tests/finance-schema.test.ts`; ubah `server/store.ts`, `server/http.ts`, `playwright.config.ts`, `package.json`, `package-lock.json`.

**Interfaces:** `usd(value:string): bigint`, `decimal(micro:bigint): string`, `migrateFinance(db:DatabaseSync):void`, `Store.transaction<T>(write:()=>T):T`, `store.revision():number`. Ekspor tipe Zod `Row`, `Batch`, `Query` dan `Source='manual'|'ocr'|'csv'`.

- [ ] Tulis `money_exact` (`expect(usd('0.0019')).toBe(1900n)`, `expect(()=>usd('0.0000001')).toThrow()`), `reopen_v1` (inventaris, histori dan revisi tetap, tabel keuangan kosong sesudah dua kali buka), `rollback_migration` (gagal di tengah tidak meninggalkan tabel parsial).
- [ ] Jalankan `npx vitest run tests/finance-schema.test.ts`; harapkan gagal karena impor belum ada.
- [ ] Definisikan `Batch={source,rows:Row[]}`. `Row` union ketat dengan `kind`, `accountId` bila terkait, `date` ISO, `observedAt` UTC, `op:'upsert'|'clear'`, `id` bila mengoreksi. Varian `stat` (field/value/network), `linked` (network/handle/followers/tasks/status), `day` (amount/provisional), `adjustment` (ref/amount/included: boolean|null), `withdrawal` (ref opsional/amount/method/masked/status), `expense` (category/currency/amount/serverId opsional), `method` (method/minimum/masked), `rate` (idrPerUsd), `preference` (currency), `archive` (archived). Daftar field mengikuti semua kolom detail, jaringan dan Wallet di spesifikasi. Validasi tanggal nyata, nilai nonnegatif kecuali koreksi, persentase 0–100, kurs positif, tujuan tersamarkan saja. `Query={accountId?:string,from:string,to:string,unit:'day'|'week'|'month',currency:'USD'|'IDR'}`.
- [ ] Buat tabel `finance_` untuk tiap jenis, batch, revisi, pengingat dan indeks unik sesuai spesifikasi; FK akun RESTRICT, biaya server menyimpan label historis dan ID nullable. Simpan integer SQLite 64-bit dengan pembacaan bigint, cek rentang. Migrasi bernomor sendiri dalam transaksi. Pisahkan pengarsipan dari penghapusan, blokir penghapusan akun bersejarah. Jangan ikut retensi log. Lindungi restore v1 sementara saat ada keuangan sampai T9.
- [ ] Koordinator memasang `papaparse`, `fflate`, `tesseract.js`, `tesseract.js-core`, `@tesseract.js-data/eng` dan dev `@types/papaparse` dengan lockfile. Untuk Playwright jalankan `e2e/server.ts` baru yang membuat aplikasi pada `127.0.0.1:3107`, SQLite sementara, pembaca SSH yang selalu gagal tes bila dipanggil; parameter opsional `port` pada `createApp` untuk validasi Host/Origin, default produksi tetap 3000. Ubah referensi origin tetap di `e2e/dashboard.spec.ts` bila ada.
- [ ] Jalankan ulang tes skema dan `npm run check`; keduanya lulus, lalu commit `feat: isolate finance storage and exact money contracts`.

## T2 — Preview dan pencatatan atomik

**Files:** buat `server/finance/ledger.ts`, `server/finance/batches.ts`, `tests/finance-batches.test.ts`; perluas `shared/finance.ts`.

**Interfaces:** konsumsi T1; `createLedger(store:Store)` menghasilkan `Ledger` dengan `revision():number`, `read(q:Query):Row[]` (termasuk saldo awal dan kurs sebelumnya), `preview(batch:Batch):Preview`, `apply(batch:Batch,ticket:string):Receipt`. `Preview={ticket:string|null,changes:Change[],issues:Issue[]}`, `Change={index:number,before:Row|null,after:Row|null,action:'add'|'update'|'clear'|'skip'}`, `Issue={index:number,field:string,message:string}`, `Receipt={added:number,updated:number,skipped:number,revision:number}`.

- [ ] Tulis `same_day` (`expect(day.amount).toBe('1.2')` setelah 0.90 → 1.20 → impor lama 0.90; saldo terbaru tetap), `two_payouts` (`expect(preview.ticket).toBeNull()` sampai pilih transaksi lama atau konfirmasi baru), `atomic` (satu baris invalid → nol perubahan), `ticket_binding` (ubah isi, kedaluwarsa 300001 ms, revisi akun/keuangan berubah, replay → ditolak).
- [ ] `npx vitest run tests/finance-batches.test.ts` harus gagal sebelum ledger ada.
- [ ] Implementasi pembandingan identitas sesuai tabel spesifikasi, termasuk konflik dalam satu batch. Simpan asal, waktu server, revisi sebelum/sesudah dan referensi batch. Normalisasi nominal sebelum deduplikasi; impor identik dilewati. Untuk dugaan duplikat tanpa referensi, izinkan `decision:'distinct'` atau ID spesifik terverifikasi. Blokir konflik waktu sama, kecuali koreksi ID eksplisit. Clear perlu ID dan konfirmasi. Jangan gabungkan data lintas akun.
- [ ] Validasi ulang dalam `Store.transaction`, ikat tiket acak di memori ke batch kanonis dan kedua revisi; batasi jumlah, hapus saat dipakai/kedaluwarsa. Satu revisi dan satu pemberitahuan per commit efektif. Pengingat persisten unik per perubahan status atau saat melintasi minimum, bukan saat membaca.
- [ ] Ulangi tes T2 dan `npx vitest run tests/store.test.ts`; semuanya lulus. Commit `feat: preview and reconcile finance batches atomically`.

## T3 — Laporan, HTTP dan revisi SSE

**Files:** buat `server/finance/report.ts`, `server/finance/http.ts`, `tests/finance-report.test.ts`, `tests/finance-http.test.ts`; ubah `shared/finance.ts`, `server/http.ts`.

**Interfaces:** `report(ledger:Ledger,q:Query,now:Date):Report`; `Report={revision,cards,series,accounts,expenses,notifications,coverage}`. `Metric={value:string|null,asOf:string|null,source:Source|null,stale:boolean,partial:boolean}`. `Page={rows:Row[],next:string|null}`. `financeRouter(store:Store,ledger:Ledger,notify:()=>void):Router`.

- [ ] Tulis `net` (`1.20 − 0.10 − 0.25 = 0.85`, WD 0.50 tidak berpengaruh), `coverage` (`expect(empty.value).toBeNull()`, hari hilang → partial), `fx` (1.5 IDR → 2, −1.5 → −2, kurs masa depan tidak dipakai), `weekly` (Minggu dan Senin beda bucket), `security` (Origin salah 403, JSON >1 MiB 413, tiket stale 409, dua tab menerima revisi dan nol SSH).
- [ ] `npx vitest run tests/finance-report.test.ts tests/finance-http.test.ts` harus gagal sebelum implementasi.
- [ ] Hitung dengan bigint dan pembulatan setengah menjauh dari nol; kunci kurs biaya IDR saat pencatatan. Pakai kurs historis per tanggal, bukan tanggal import. Pisahkan snapshot, total harian, rincian jaringan, refund dan payout. Jangan kurangi biaya bersama dua kali. Cakupan dihitung per akun/hari; kurs hilang, Counting atau refund belum direkonsiliasi → sementara. Jangan campur mata uang pada subtotal. Kartu hari ini terpisah dari rentang laba.
- [ ] Di belakang middleware v1 tambahkan `/api/finance` dengan GET `/report`, `/rows` (filter kind, cursor, limit 100), POST `/preview` (Batch), `/apply` ({batch,ticket}). Validasi query dan respons aman, no-store. SSE `/api/events` mengirim named event `finance` berisi `{revision}` saat terhubung dan commit, tanpa histori; bersihkan listener. Uji kegagalan tidak mengirim revisi.
- [ ] Ulangi tes T3 dan `npx vitest run tests/http.test.ts`; harapkan lulus. Commit `feat: serve reconciled financial reports and revision events`.

## T4 — CSV masuk dan keluar

**Files:** buat `shared/finance-csv.ts`, `tests/finance-csv.test.ts`; tambahkan route di `server/finance/http.ts` oleh koordinator setelah T3.

**Interfaces:** `template(kind:Row['kind']):string`, `parseCsv(text:string,kind:Row['kind']):{rows:Row[],issues:Issue[]}`, `exportCsv(rows:Row[]):string`. Gunakan skema T1 dan tipe Issue T2 (koordinator menetapkannya saat T1).

- [ ] Tulis `csv_limits` (1000 diterima, 1001 ditolak; UTF-8 >1 MiB ditolak), `csv_dialect` (BOM, koma di dalam kutip, header ganda, tanggal invalid → lokasi kesalahan benar), `csv_formula` (`expect(cell).toBe("'=1+1")`, angka `-0.0862` tetap numerik).
- [ ] `npx vitest run tests/finance-csv.test.ts` harus gagal karena modul belum tersedia.
- [ ] Gunakan Papa Parse tanpa konversi otomatis; skema header tetap per statistik, jaringan, hari, koreksi, WD dan biaya. Tolak header asing, pemisah ambigu, NUL, ukuran JSON terlalu besar. Lindungi teks dengan awalan formula termasuk whitespace/control. GET `/template/:kind` dan `/export` mengembalikan unduhan UTF-8; ekspor memakai query laporan yang sama dan mencakup semua halaman, bukan backup. Server validasi ID lagi di T2.
- [ ] Ulangi tes T4 dan T3 HTTP, harapkan lulus. Commit `feat: validate finance CSV templates and filtered exports`.

## T5 — OCR offline dan privasi

**Files:** buat `src/finance/ocr.ts`, `src/finance/extract.ts`, `tests/finance-ocr.test.ts`, `e2e/ocr.spec.ts`; ubah `vite.config.ts` untuk aset lokal.

**Interfaces:** `scan(files:File[],referenceDate:string,signal:AbortSignal,progress:(n:number)=>void):Promise<Candidate[]>`, `Candidate={kind:Row['kind'],fields:Record<string,string>,uncertain:string[],profile?:string}`. Kandidat belum menjadi `Row` sampai T6.

- [ ] Tulis `extract_labels` (`9,036` tasks → 9036, `$2.2752` dan `$0.0019` tetap, `99.3%` → 99.3, `-$0.0862` negatif), `ambiguous` (`1,23`, skor 84, tahun hilang dan crop ditandai), `private` (`expect(JSON.stringify(result)).not.toContain('private@example.test')`).
- [ ] `npx vitest run tests/finance-ocr.test.ts` harus gagal sebelum ekstraktor dibuat.
- [ ] Sediakan worker, core WASM dan eng lokal melalui Vite dev/build, tanpa CDN atau blob jarak jauh. Periksa magic bytes dan dimensi sebelum decode PNG/JPEG/WebP, ≤6 berkas, ≤8 MiB dan ≤12 juta piksel per gambar. Proses satu per satu; abort/error menutup worker, bitmap dan URL. Jangan cache gambar atau teks.
- [ ] Gunakan koordinat label dan blok untuk My Tasks, Wallet, Profile; izinkan hanya kolom spesifikasi. Masking sebelum hasil keluar. Jangan samakan daftar task dengan pendapatan. Isi riwayat/linked hanya jika kolom jelas. Flag skor <85, waktu relatif tanpa acuan, nominal bentrok dan label terpotong. Siapkan E2E tiga gambar buatan canvas tanpa data asli untuk dijalankan setelah T6.
- [ ] Ulangi tes T5 dan `npm run build`; harapkan PASS dan aset OCR lokal tersedia. Commit `feat: extract reviewed finance fields offline`.

## T6 — Dialog impor terpadu

**Files:** buat `src/finance/ImportDialog.tsx`, `src/finance/RowEditor.tsx`, `src/finance/client.ts`, `src/finance/finance.css`, `e2e/import.spec.ts`; ubah `src/App.tsx`, `src/api.ts`.

**Interfaces:** `ImportDialog({accounts,initial,close}:{accounts:Account[],initial?:Row,close:()=>void})`, `preview(batch:Batch):Promise<Preview>`, `apply(batch:Batch,ticket:string):Promise<Receipt>` memakai `mutate` v1. `useFinanceRevision():number` dari stream T3.

- [ ] Tulis `manual_csv_same_day` (`expect(...).toHaveText('$1.2000')` pada preview nilai normalisasi USD setelah mengganti 0.90), `profile_mismatch` (Simpan disabled), `stale` (tab lain mengubah nilai → uji ulang tanpa kehilangan draft), `ocr_offline` (nol permintaan nonlokal, gambar atau teks mentah; batal mempertahankan manual).
- [ ] `npm run build` lalu `npx playwright test e2e/import.spec.ts e2e/ocr.spec.ts`; harapkan gagal pada tombol belum ada.
- [ ] Pasang **+ Perbarui Data**, dialog native, akun ID, tanggal situs, observasi, formulir semua jenis, template CSV dan daftar ID. Tambahkan drop zone serta file picker multi-gambar, progres, batal, perbaikan nilai dan konfirmasi identitas. Wajib tinjau field meragukan; jangan kirim gambar. Tampilkan lokasi masalah, diff lama/baru, tindakan per duplikat, kosong berarti tidak berubah, clear terkonfirmasi. Perubahan membatalkan preview lama termasuk respons terlambat. Tampilkan receipt sesudah commit.
- [ ] Ulangi build dan kedua E2E T6; harapkan lulus dengan OCR sungguhan offline. Commit `feat: unify manual screenshot and CSV review`.

## T7 — Ringkasan, penghasilan dan performa

**Files:** buat `src/finance/Earnings.tsx`, `src/finance/AccountStats.tsx`, `src/finance/Filters.tsx`, `e2e/earnings.spec.ts`; ubah `src/finance/client.ts`, `src/App.tsx`, `src/Overview.tsx`, `src/Inventory.tsx`.

**Interfaces:** `useReport(q:Query):{data:Report|null,error:string|null}`, `Filters({value,onChange}:{value:Query,onChange:(q:Query)=>void})`, `Earnings({query}:{query:Query})`, `AccountStats({accountId}:{accountId:string})`.

- [ ] Tulis `late_filter` (tunda respons A, pilih B, sesudah A tiba `expect(accountB).toBeVisible()` dan angka A tidak tampil), `missing` (— dan cakupan parsial), `stale_metric` (observasi 25 jam tetap usang setelah SSE monitoring).
- [ ] Build lalu `npx playwright test e2e/earnings.spec.ts`; harapkan gagal pada navigasi baru.
- [ ] Tambahkan empat kartu, filter akun/tanggal/unit/USD-IDR, grafik Recharts dengan gap dan tabel setara, jaringan, detail status dan progres badge sesuai spesifikasi. Pisahkan label sumber dari koneksi VM. Batalkan permintaan lama, abaikan hasil kedaluwarsa; muat ulang saat revisi atau reconnect, jangan setiap snapshot VM. Error keuangan tidak boleh menyembunyikan monitoring.
- [ ] Ulangi build dan E2E T7; harapkan PASS. Commit `feat: display dated earnings and account performance`.

## T8 — Wallet, withdrawal, biaya dan laporan

**Files:** buat `src/finance/Wallet.tsx`, `src/finance/Withdrawals.tsx`, `src/finance/Reports.tsx`, `e2e/wallet.spec.ts`, `e2e/reports.spec.ts`; koordinator menghubungkan `src/App.tsx`, `src/Settings.tsx`, `src/Alerts.tsx`.

**Interfaces:** `Wallet`, `Withdrawals`, `Reports` menerima `{query:Query,edit:(row?:Row)=>void}`. Konsumsi T3/T6/T7 dan `/rows` berpaginasi. Pisahkan penulis Wallet/WD dari Reports.

- [ ] Tulis `threshold` (segar dan sama minimum → **Mencapai minimum**, usang → tidak), `paid_once` (Pending → Paid → impor sama, satu pembayaran, satu pengingat perubahan), `shared_cost` (dua akun dan satu biaya bersama → dikurangi sekali), `currency_gap` (tanpa kurs, asli tampil tanpa IDR palsu).
- [ ] Build lalu `npx playwright test e2e/wallet.spec.ts e2e/reports.spec.ts`; harapkan gagal sebelum menu ada.
- [ ] Render panel Wallet dan WD termasuk metode, masking, minimum, status, referensi, tanggal dan pembeda total situs vs transaksi lokal. Tombol **Buka PR.SOCIAL** ke `https://pr.social/` dengan `noopener noreferrer` dan pengingat cek akun. Tidak ada submit eksternal. Tampilkan pengingat lokal T2.
- [ ] Hubungkan CRUD biaya dan koreksi melalui dialog T6, konfirmasi penghapusan, pengaturan kurs bertanggal, grafik bulanan, laba sementara, biaya bersama belum dialokasikan dan ekspor sesuai filter. Sertakan kontrol arsip akun dan pemulihannya.
- [ ] Ulangi build dan E2E T8; harapkan lulus. Commit `feat: track wallet movements and operating profit locally`.

## T9 — Backup v2 dan kompatibilitas v1

**Files:** buat `shared/finance-backup.ts`, `server/finance/backup.ts`, `src/finance/Backup.tsx`, `tests/finance-backup.test.ts`, `e2e/backup.spec.ts`; ubah `server/store.ts`, `server/http.ts`, `src/Settings.tsx`.

**Interfaces:** `startRestore(manifest:Manifest):string`, `putPart(stage:string,index:number,base64:string):void`, `previewRestore(stage:string,mapping:Record<string,string>):RestorePreview`, `applyRestore(stage:string,ticket:string):Receipt`. `RestorePreview={ticket:string|null,counts:Record<string,number>,conflicts:string[]}`. `Manifest={version:2,parts:{index:number,bytes:number,sha256:string}[]}`. Gunakan router T3, `monitor.reset()` hanya setelah commit.

- [ ] Tulis `v1_identity` (ID sama, username berbeda → tolak tanpa mapping, riwayat utuh), `v2_roundtrip` (>1 MiB, kurs dan sumber utuh, server paused, alias kosong), `invalid_parts` (urutan, hash, ukuran >32 MiB, tiket kedaluwarsa, staging terputus → database identik), `rollback_restore` (FK gagal → nol reset).
- [ ] `npx vitest run tests/finance-backup.test.ts` harus gagal sebelum implementasi.
- [ ] Ekspor arsip ZIP fflate dengan manifest dan bagian JSON UTF-8 ≤512 KiB sebelum base64. Batasi hingga 32 MiB terurai termasuk manifest, cek ukuran saat streaming, tolak nama asing, path traversal, duplikat, bagian hilang. Jangan tulis path dari arsip. Gunakan endpoint `/api/finance/backup` dan POST `/restore/{start,part,preview,apply,cancel}` di bawah prefix `/api/finance`; simpan staging privat terbatas di memori, TTL lima menit, hapus saat batal, gagal, sukses atau restart. Sertakan peringatan lokal sensitif dan jangan ekspor tiket atau telemetry.
- [ ] Validasi keseluruhan sebelum transaksi. V1 JSON mempertahankan keuangan; cegah bypass dari route v1 lama. Minta mapping satu-ke-satu terkonfirmasi untuk identitas hilang/berubah. V2 ganti penuh, simpan ulang relasi dalam urutan FK, jangan gunakan kembali revisi dari arsip. Invalidate tiket, reset dan kirim revisi hanya sesudah commit. Preview UI memuat jumlah dan konflik.
- [ ] Ulangi Vitest T9, build dan `npx playwright test e2e/backup.spec.ts`; harapkan lulus termasuk cancel. Commit `feat: restore versioned finance backups without losing ownership`.

## T10 — Penerimaan dan panduan

**Files:** buat `e2e/finance-acceptance.spec.ts`, `FINANCE.md`. Jangan menimpa dokumentasi SSH lokal.

**Interfaces:** aplikasi terintegrasi T1–9 di server tes 3107; gunakan test fixtures sintetis unik dan reset antar-skenario tanpa menyentuh direktori pengguna.

- [ ] Sebelum integrasi final, tulis `offline_roundtrip` (impor → koreksi → WD → biaya → ekspor → restore, `expect(sshCalls).toBe(0)` berdasarkan spy server tes), `mobile_keyboard` (`expect(scrollWidth).toBeLessThanOrEqual(clientWidth)` pada 390 px, fokus kembali setelah Esc), `two_tabs` (revisi tampak sekali, filter tidak hilang).
- [ ] Jalankan build dan `npx playwright test e2e/finance-acceptance.spec.ts` terhadap baseline sebelum penggabungan menu; pastikan gagal pada fitur yang belum terpasang, bukan karena port.
- [ ] Setelah integrasi perbaiki regresi di modul pemilik, verifikasi paket offline, inspeksi desktop/390 px, pastikan log, ekspor, staging dan Git bebas data sensitif. Dokumentasikan format template, kurs, batas OCR, privasi, pengarsipan, restore dan bahwa WD hanya dicatat lokal di `FINANCE.md`.
- [ ] Jalankan `npm run check`, `npm test`, `npm run build`, `npx playwright test`, `git diff --check` secara terpisah; semua exit 0, suite lama dan baru lulus tanpa skip. Commit `test: verify offline finance workflows and document usage`.
- [ ] Reviewer independen memeriksa diff lengkap terhadap spesifikasi, terutama angka, otorisasi lokal, kebocoran dan pemulihan. Laporkan bukti tes serta keterbatasan OCR. Jangan restart panel aktif, migrasi database pengguna, push, atau menjalankan WD sebagai bagian pengujian.
