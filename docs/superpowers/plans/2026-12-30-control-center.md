# Local Control Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sediakan inventaris lokal, pemantauan dua VM, diagnosis per akun dan koreksi konfigurasi dashboard tanpa mengubah layanan remote.

**Architecture:** Express melayani SPA, API dan SSE dari satu origin. Satu scheduler membaca tiap VM lewat OpenSSH, menyimpan metrik di SQLite dan menahan log tersanitasi hanya di memori. Browser tidak memulai polling SSH.

**Tech Stack:** Node 24 (lokal 24.9.0), node:sqlite, Express, TypeScript, React, Vite, Tailwind, shadcn/ui, Lucide, Recharts, Vitest, Playwright.

**Spec:** [Desain yang disetujui](../specs/2026-12-30-control-center-design.md)

## Global Constraints

- `control-center/` adalah root semua path dan perintah di bawah. Jangan mengubah runner, Excel, VM atau dependency root.
- `127.0.0.1:3000` saja; bahasa Indonesia, Asia/Jakarta, simpan waktu UTC. Jangan menerbitkan port atau deploy.
- Interval 60 detik default (30–900 detik); timeout SSH 12 detik; retensi sampel 7 hari; grafik 1 jam/24 jam/7 hari.
- Data runtime dan konfigurasi alias SSH di luar repo. Tidak ada kredensial, cookie, state, PEM atau data contoh pada antarmuka operasional.
- Tes otomatis selalu offline dengan database sementara dan transport palsu. Setiap commit hanya memuat berkas tugas terkait.

## Review Focus

1. Inventaris sengaja dikosongkan: restart tidak mengisi ulang akun yang dihapus.
2. Alias tampak sah tetapi tidak ada di daftar lokal: tolak sebelum memanggil SSH.
3. Baris terakhir belum lengkap: tunggu potongan berikutnya, hitung sekali saja.
4. Hasil tes koneksi lama tiba sesudah form diedit: jangan menerapkan konfigurasi usang.
5. Dua tab dan koneksi SSE putus: satu kolektor, snapshot pulih tanpa duplikasi.

---

### Task 1: Inventaris persisten dan backup

**Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `shared/schema.ts` (validasi Zod), `server/store.ts` (migrasi dan transaksi), `tests/store.test.ts`.

**Interfaces:** `openStore(path:string):Store`; `Store.inventory():Inventory`, `saveAccount(a:Account):void`, `removeAccount(id:string):void`, `removeServer(id:string):void`, `backup():BackupV1`, `restore(b:unknown, mode:'preview'|'apply'):Conflict[]`. Ekspor tipe dari schema. ID stabil, relasi akun → server berdasarkan ID; jangan sertakan data koneksi dalam BackupV1.

- [ ] Siapkan paket mandiri dengan skrip `test` (vitest run), `check` (tsc --noEmit), `build` (vite build), `start` (tsx server/main.ts). Gunakan lockfile npm lokal.
- [ ] `tests/store.test.ts`: `expect(db.inventory().accounts.map(a=>a.alias).sort()).toEqual(['gibrans','jigs','jokowis'])`; `expect(reopenAfterDeletingAccounts().accounts).toHaveLength(0)`; `expect(()=>db.removeServer('instabox')).toThrow()` saat masih dirujuk; `expect(afterInvalidImport).toEqual(before)`.
- [ ] `npm test -- tests/store.test.ts` → gagal karena store belum tersedia.
- [ ] Buat schema ketat sesuai kolom spec dan migrasi sekali saja. Seed hanya alias, username dan profil yang diketahui sesuai VM; catatan dan email opsional. Gunakan foreign key, parameter SQL, riwayat perubahan tanpa isi catatan, backup versi 1 dengan preferensi dan inventaris saja. Preview konflik ID/alias; apply atomik setelah konfirmasi, server impor dijeda tanpa alias SSH.
- [ ] `npm test -- tests/store.test.ts` → lulus termasuk preview tanpa mutasi dan ekspor tanpa konfigurasi SSH.
- [ ] Commit `feat: persist local inventory and versioned backups`.

### Task 2: Sumber data SSH baca saja

**Files:** `server/ssh.ts` (transport), `server/sources.ts` (pemetaan sumber dan cursor), `server/parse.ts` (normalisasi), `tests/sources.test.ts`.

**Interfaces:** `readHost(target:Target,previous:CursorMap,signal:AbortSignal):Promise<Reading>`; `Target={alias:string,kind:'instabox'|'lightsail'}`; `Reading` memuat counter CPU, RAM tersedia/total, disk root, uptime, proses per sumber, event tersanitasi, cursor baru. `decodeChunk(bytes:Uint8Array,position:number):{lines:string[],next:number}`.

- [ ] Uji `expect(spawnSpy).not.toHaveBeenCalled()` untuk alias asing dan `-oProxyCommand=x`; `expect(decodeChunk(Buffer.from('ok\nx'),0)).toEqual({lines:['ok'],next:3})`; `expect(jigs.events).not.toContainEqual(jokowisEvent)`; `expect(JSON.stringify(reading)).not.toContain(secretCanary)`.
- [ ] `npm test -- tests/sources.test.ts` → gagal sebelum adapter dibuat.
- [ ] Implementasikan `spawn` tanpa shell, alias ketat dari allowlist lokal, `BatchMode=yes`, `StrictHostKeyChecking=yes`, tanpa forwarding, batas waktu 12 detik. Perintah tetap untuk `/proc`, `df`, dan sumber di spec; hanya offset numerik tervalidasi atau cursor jurnal tervalidasi. Jangan kembalikan stderr mentah. Baca maksimal 64 KiB per sumber, tandai pemotongan/rotasi dan sumber hilang.
- [ ] Pisahkan profil Instabox dan unit AWS; pakai inode+offset byte atau cursor journal sebagai ID event. Parse hanya bidang log yang diizinkan, ringkas pesan tak dikenal, pisahkan hasil review dari peringatan dan timer.
- [ ] `npm test -- tests/sources.test.ts` → lulus termasuk rotasi file, call berulang, potongan UTF-8, timer dan jurnal AWS.
- [ ] Commit `feat: isolate read-only VM telemetry sources`.

### Task 3: Scheduler, konfigurasi dan peringatan

**Files:** `server/monitor.ts`, `server/history.ts`, `server/settings.ts`, `tests/monitor.test.ts`.

**Interfaces:** `createMonitor(store:Store,read:typeof readHost):Monitor`; `snapshot():Snapshot`, `subscribe(fn:()=>void):()=>void`, `poll(id:string):Promise<void>`, `pause(id:string):void`, `ack(id:string):void`; `probe(draft:ServerDraft):Promise<string>` menghasilkan tiket sekali pakai terikat versi dan isi draft; `apply(draft:ServerDraft,ticket:string):void`, `rollback(id:string):void`.

- [ ] Uji fake clock: `expect(read).not.toHaveBeenCalled()` sebelum aktivasi; `expect(instaboxAttemptsAfterTimeout).toBe(1)` setelah 3 interval; `expect(first.cpu).toBeNull()`; `expect(()=>apply(edited,ticket)).toThrow()`; `expect(afterFailure).toEqual(previousConfig)`.
- [ ] `npm test -- tests/monitor.test.ts` → gagal sebelum scheduler tersedia.
- [ ] Simpan versi konfigurasi lokal, uji koneksi eksplisit, tiket 5 menit, perubahan atomik dan rollback ke versi sukses dalam keadaan dijeda. Cegah overlap dan abaikan respons setelah pause/versi berubah. Instabox wajib konfirmasi risiko bangun sebelum tes/aktivasi; setelah koneksi putus tunggu cek manual bahkan sesudah restart aplikasi.
- [ ] Simpan cursor dan sampel UTC dalam satu transaksi, deduplikasi event, purge 7 hari, buffer 200 baris per sumber. Hitung CPU delta, metrik hilang null, lama setelah dua interval, proses unknown saat SSH gagal. Buat peringatan verifikasi, restart berulang, ambang resource dan “Belum ada aktivitas baru” setelah 15 menit di luar timer tunggu; dukung tanda dibaca.
- [ ] `npm test -- tests/monitor.test.ts` → lulus termasuk batas 30/900, retensi, timer panjang, restart, VM lain tetap disampel dan satu poll per VM.
- [ ] Commit `feat: schedule telemetry and validate reversible settings`.

### Task 4: API lokal dan SSE

**Files:** `server/http.ts`, `server/main.ts`, `tests/http.test.ts`.

**Interfaces:** `createApp(store:Store,monitor:Monitor):Express`. GET `/api/snapshot`, `/api/events`, `/api/backup`; POST `/api/accounts`, `/api/servers/probe`, `/api/servers/apply`, `/api/servers/rollback`, `/api/servers/poll`, `/api/servers/pause`, `/api/preferences`, `/api/alerts/ack`, `/api/restore`; DELETE `/api/{accounts|servers}/:id`. JSON kesalahan `{code,message}`.

- [ ] Uji `expect(badHost.status).toBe(403)`, `expect(noCsrf.status).toBe(403)`, `expect(foreignOrigin.status).toBe(403)`, `expect(twoStreams.listenerCount()).toBe(2)`, `expect(activeCollectors).toBe(1)` dan sesudah putus `expect(listenerCount()).toBe(0)`.
- [ ] `npm test -- tests/http.test.ts` → gagal sebelum API dibuat.
- [ ] Bind loopback, Host lokal eksplisit, cek Origin dan token CSRF dari snapshot untuk mutasi, JSON maksimal 1 MiB, tanpa CORS, no-store, hanya aset `dist/`. Validasi semua payload. SSE mengirim snapshot saat connect/reconnect lalu perubahan, heartbeat dan cleanup. Simpan data di direktori privat user, tanpa membaca Excel atau state.
- [ ] `npm test -- tests/http.test.ts` → lulus termasuk restore terlalu besar (413), path privat tak terakses dan pemulihan SSE.
- [ ] Commit `feat: expose loopback-only dashboard API and event stream`.

### Task 5: Antarmuka dan verifikasi pengguna

**Files:** `index.html`, `vite.config.ts`, `src/main.tsx`, `src/style.css`, `src/api.ts`, `src/App.tsx`, `src/Overview.tsx`, `src/Inventory.tsx`, `src/Activity.tsx`, `src/Settings.tsx`, `src/Alerts.tsx`, `playwright.config.ts`, `e2e/dashboard.spec.ts`, `README.md`.

**Interfaces:** `useSnapshot():{data:Snapshot|null,connected:boolean}`, `mutate<T>(path:string,body:unknown,method?:'POST'|'DELETE'):Promise<T>`; React views consume snapshot tanpa akses SSH langsung.

- [ ] Uji Playwright `await expect(page.getByText('Belum ada aktivitas baru')).toBeVisible()` untuk fixture idle; `expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true)` pada 390 px; `await expect(page.getByRole('button',{name:'Terapkan'})).toBeDisabled()` setelah draft berubah.
- [ ] `npx playwright test` → gagal karena halaman belum ada. Pisahkan discovery Vitest (`tests/`) dari Playwright (`e2e/`).
- [ ] Buat shell hybrid gelap, sidebar responsif, fokus keyboard, status berteks, waktu sinkronisasi, tautan masalah ke log, kartu VM dan tabel akun. Bedakan koneksi browser, SSH, proses dan kemajuan. Jangan mengganti kondisi unknown dengan running.
- [ ] Buat CRUD inventaris dengan konfirmasi, diff konfigurasi, tes, rollback, jeda, peringatan bangun, preferensi, backup dan preview impor. Sediakan grafik dengan celah null dan ringkasan teks, pencarian/filter log teks, jeda gulir, serta ack peringatan.
- [ ] Dokumentasikan setup alias OpenSSH tanpa rahasia, cara start/stop lokal, lokasi data, keterbatasan offline dan pemeriksaan manual opsional di README. Jangan menghubungi VM saat tes otomatis.
- [ ] `npm run check`, `npm test`, `npm run build`, `npx playwright test` → semuanya lulus termasuk navigasi keyboard, persistensi setelah restart, dua tab, reconnect dan layar desktop/mobile. `npm start` → ringkasan offline berfungsi di `http://127.0.0.1:3000`.
- [ ] Commit `feat: deliver responsive local monitoring and inventory dashboard`.
