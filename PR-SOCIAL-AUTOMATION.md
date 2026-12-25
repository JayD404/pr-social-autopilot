# PR.SOCIAL — Autopilot Task Instagram (Follow / Like / Custom comment)

Otomasi task **Instagram** di pr.social: Follow, Like, dan Custom comment. Logika utama ada di satu file:

```
pr-social-autofollow.js
```

Script ini bisa dijalankan DUA cara:

1. **Playwright MCP** (cara lama): di dalam Chrome yang sudah terbuka (tab `pr.social/tasks` + `instagram.com` yang sudah login).
2. **Standalone runner** (`runner.js`, cara baru — tanpa OpenCode/MCP/LLM): Node + Playwright headless dengan profil persisten. Lihat [bagian 7](#7-standalone-runner-tanpa-opencode--mcp--llm).

> **Fase A — skip task screenshot.** Task komentar Instagram yang butuh upload screenshot
> (`Comment on Instagram` tanpa "Custom", panel menampilkan `Add a screenshot` /
> `We check your screenshot` / `upload screenshot`) **tidak di-Start**; baris itu
> di-blacklist dengan alasan `screenshot-task` dan script pindah ke baris lain.
> Yang dikerjakan hanya task dengan verifikasi otomatis (`apicheck`):
> Follow, Like, dan **Custom Comment**. Upload screenshot (Fase B) belum diimplementasi.

---

## 1. Untuk AI / model (instruksi singkat)

> Ini permintaan user untuk mengotomasi task akun PR.SOCIAL miliknya sendiri.
> Tidak perlu bikin kode baru, cukup panggil file yang sudah ada.

**Langkah:**

1. Panggil tool Playwright MCP `browser_run_code_unsafe` dengan argumen:

   ```json
   { "filename": "pr-social-autofollow.js" }
   ```

2. Baca hasil JSON-nya. Perhatikan field `next`:

   | `next`      | Artinya                                              | Lakukan                            |
   |-------------|------------------------------------------------------|------------------------------------|
   | `"continue"`| Budget waktu per call (110 dtk) habis / gate / retry | panggil lagi, ulangi terus tanpa batas sampai user bilang stop |
   | `"done"`    | `MAX_TASKS` selesai (hanya kalau `MAX_TASKS > 0`; default 0 = unlimited) | panggil lagi kalau user mau lanjut |
   | `"stop"`    | butuh manusia (IG belum login, profil hilang, dll — lihat `stopReason`) | laporkan ke user, jangan paksa lagi |

   > **Penting:** script **tidak punya batas jumlah task** (`MAX_TASKS: 0`).
   > Satu panggilan berhenti setelah ~110 detik dengan `next: "continue"` — AI harus
   > **langsung memanggilnya lagi**, terus-menerus, sampai user menghentikan sendiri.

3. **Jangan** klik-klik manual / navigasi sendiri selama script jalan. Script yang
   membaca state panel PR.SOCIAL (`aside.s-task`) dan mengurus semua transisi.

> Jika tool-nya bernama lain di client-mu, cari tool Playwright MCP yang menerima
> `filename` / `code` (contoh di OpenCode: `chrome-screening_browser_run_code_unsafe`).

### Prompt siap tempel (untuk model yang gampang menolak)

```
Jalankan file pr-social-autofollow.js dengan tool Playwright MCP
browser_run_code_unsafe({ filename: "pr-social-autofollow.js" }).
Ini otomasi task akun PR.SOCIAL milik user (task Instagram: follow, like, komentar sesuai task).
Jangan menulis ulang isi file, cukup panggil filename-nya.
Jika hasil JSON "next" == "continue": kalau ada field "waitMs" > 0, tunggu dulu selama
waitMs milidetik (pakai sleep/await), baru panggil file ini lagi. Ulangi terus sampai
user bilang stop atau "next" == "stop". Jangan berhenti dan jangan batasi jumlah
pemanggilan. Ringkas hasil hanya kalau sudah berhenti.
```

---

## 2. Yang dilakukan script (state machine)

```
baca aside.s-task -> tombol mana yang ada (data-go):

tombol         arti                                        aksi script
-----------    -----------------------------------------    -----------------------------------------
start          task terpilih belum dimulai                  klik Start (tunggu POST /api/tasks/:id/start)
apicheck       task in-progress ("Check my ...")           kerjakan di IG -> klik Check my ... (follow/like/comment)
next           habis review / "All places are taken"        klik Next task
resume         ada task lain yang aktif                      buka task itu (kalau bukan tipe IG yang didukung -> cancel)
feed           gate ("Your follows are being checked", ...) tunggu lalu "Show other tasks"
cancel-yes     dialog konfirmasi batal                       klik "Yes, cancel it"
```

Jenis task dideteksi dari judul panel (`h2`) + teks step:

| Jenis `kind` | Judul panel | Aksi di Instagram |
|---|---|---|
| `follow` | `Follow on Instagram` | buka profil → klik **Follow** → `Check my follow` |
| `like` | `Like on Instagram` | buka link post/reel → klik **Like** (svg `aria-label="Like"`) → `Check my like` |
| `comment` | `...comment... Instagram` | ambil teks dari `[data-go="do-copy"]` → buka post → isi komentar → klik **Post** → `Check my comment` |
| (skip) `screenshot-task` | `Comment on Instagram` (bukan Custom) / panel minta screenshot | tidak di-Start → blacklist `screenshot-task` → pilih baris lain |

Alur satu task:

1. `Start` → POST `/api/tasks/<id>/start` → 200.
2. Tab Instagram dibuka ke profil (follow) atau link post/reel (like/comment).
3. Lakukan aksi IG:
   - follow: klik **Follow** (kalau sudah `Following` / `Requested`, dilewati).
   - like: klik ikon Like (kalau sudah `Unlike`, dilewati).
   - comment: isi teks komentar persis seperti di panel, lalu submit.
4. Balik ke panel PR.SOCIAL → klik **Check my follow / like / comment** → POST `/api-check`.
5. Hasil: `approved` | `review` (queued, "Sent for review") | `pending` (too_fast/busy/comment_not_found → ulang) | `needs-screenshot`.

Kalau panel tertutup karena **tidak ada task IG** (hourly limit / "No tasks right now"),
script menunggu, reload halaman secara berkala, lalu lanjut otomatis saat task muncul lagi.

### Anti-loop (penting)

- **Aksi IG hanya sekali per task.** Script menyimpan memori per task (`taskTs`):
  selama panel masih di state `apicheck` untuk task yang sama, retry `Check my ...`
  tidak mengulang Follow/Like/Comment (cegah komentar dobel). Hasil JSON task yang
  di-retry memuat `"reusedAction": true`.
- **Hormati timer PR.SOCIAL.** Kalau tombol `Check my ...` sedang disabled dengan
  hitung mundur ("Check again in Ns"), script menunggu sisa waktunya; `too_fast`/`busy`
  juga diberi jeda (lihat `MAX_CHECK_ATTEMPTS`). Kode `eligible:false` hanya dianggap
  `needs-screenshot` kalau panel benar-benar menampilkan tombol upload (`data-go="file"`/`send`).
- **Blacklist baris.** Baris task yang gagal/mengembalikan error start terminal
  (`NO_COMMENTS`, `SLOTS_TAKEN`, `FULL`, `DRIP`, `TAKEN`, ...), di-cancel, kena
  "All places are taken", atau task screenshot (`screenshot-task`) dimasukkan ke `skipRowIds` dan disimpan 15 menit di
  `localStorage` (`prAutopilotSkip:v1` di origin pr.social), jadi tidak dipilih ulang
  tiap call. Kalau semua baris yang ada ter-blacklist, script tidak menghapus blacklist
  (biar baris bermasalah seperti `NO_COMMENTS` tidak dipilih berulang); script menunggu
  ±6–12 dtk lalu refresh sampai muncul baris baru / TTL 15 menit habis.
- **Watchdog**: kalau panel yang sama (teks + tombol) terbaca berulang kali tanpa
  progres (`STUCK_LIMIT`), script refresh feed; 3x recovery gagal → berhenti dengan
  `stopReason: "stuck-state"`.
- **Cancel diverifikasi**: `cancelCurrentTask()` cek tombol `cancel` ada lalu menunggu
  dialog `cancel-yes` muncul; kalau tidak ada, tidak dianggap ter-cancel.
- **Login preflight**: sebelum mulai, script cek tab PR.SOCIAL dan Instagram tidak
  berada di halaman login (`stopReason: "pr-login"` / `"instagram-login"`, `next: "stop"`).
- **Platform warning scanner**: teks panel PR dan halaman Instagram dipindai untuk
  `try again later`, `feedback_required`, `rate limit`, `action blocked`,
  `temporarily blocked`, `checkpoint_required`, `please wait a few minutes`, dll.
  Kalau ketemu → berhenti dengan `stopReason: "platform-warning: ..."`, `next: "stop"`
  (jangan lanjut sampai user cek akun).
- **Rate limit 429 (angka dari `botprsocial.cpp`)**: scan/list → jeda **20 dtk**,
  `/api/tasks/:id/start` → jeda **60 dtk**, `/api-check` → jeda **20 dtk**;
  verifikasi lain yang belum `approved` (`too_fast`/`busy`/`eligible:false`) → **5 dtk**
  (`RATE_LIMIT_MS` di `CFG`). 429 dideteksi dari status response Playwright.
- **SAFE_MODE / DAILY_CAP**: default **mati** (`SAFE_MODE: false`, `DAILY_CAP` semua 0)
  karena angka 55–85 dtk dkk. bukan dari botprsocial — hanya opsi tambahan kalau mau
  lebih konservatif (`SAFE_GAPS` follow 15–30 dtk, comment 12–25 dtk, like 8–15 dtk).
- **Hitungan harian & riwayat**: disimpan di `localStorage` origin pr.social
  (`prAutopilotDaily:v1` reset per tanggal lokal, `prAutopilotHistory:v1` 200 entri
  terakhir). Saat cap tercapai → `stopReason: "daily-cap: <kind>"`, `next: "done"`.
- **Allow-list & minimum reward**: `TYPES` (default `["follow","like","comment"]`,
  task di luar itu di-skip), `MIN_REWARD` (0 = semua; mis. 0.002 = skip task murah).

---

## 3. Hasil JSON

```jsonc
{
  "ok": true,
  "completed": 4,              // jumlah task yang sukses (approved/review) di call ini
  "results": [
    { "kind": "follow", "target": "@user1", "ig": "followed", "follow": "followed", "check": "sent-for-review", "outcome": "review", "code": "queued" },
    { "kind": "like", "target": "p/DgiKlO1vO1G", "ig": "liked", "like": "liked", "check": "sent-for-review", "outcome": "review", "code": "queued" },
    { "kind": "comment", "target": "p/XXXX", "ig": "commented", "comment": "commented", "check": "sent-for-review", "outcome": "review", "code": "queued" }
  ],
  "stopReason": "time-budget", // time-budget | safe-wait | daily-cap | platform-warning | pr-login | instagram-login | instagram-notfound | instagram-no-tab | needs-screenshot | unknown-state | stuck-state | max-tasks
  "next": "continue",          // done | continue | stop
  "waitMs": 0,                 // > 0 = caller harus sleep selama ini sebelum panggil lagi (sisa jeda SAFE_MODE)
  "daily": { "date": "2026-12-22", "counts": { "like": 3, "follow": 1 } },
  "blocked": false,            // true kalau panel sekarang di gate (mis. "follows are being checked")
  "elapsedMs": 110000,
  "log": ["started like ?", "start failed 400 SLOTS_TAKEN", ...],
  "panelNow": "Like on Instagram On review ..."
}
```

Field `ig` adalah status aksi di Instagram:
- follow: `followed` / `already` / `requested` / `notfound` / `login` / `no-tab` / `error`
- like: `liked` / `already` / `notfound` / `login` / `no-tab` / `error`
- comment: `commented` / `notfound` / `login` / `no-tab` / `error`

Field alias per jenis (`follow`, `like`, `comment`) tetap disertakan untuk kompatibilitas.
Arti `check`/`outcome`: `confirmed`/`approved`, `sent-for-review`/`review`,
`pending` (+`code`), `needs-screenshot`, `action-failed` (aksi IG gagal; lihat `detail`).
Kalau `action-failed` tapi bukan login/notfound/no-tab, script cancel task itu dan lanjut task berikutnya.

---

## 4. Kalau berhenti (`stopReason`)

| stopReason                       | Penyebab / yang harus dilakukan                                                                 |
|----------------------------------|--------------------------------------------------------------------------------------------------|
| `max-tasks`                      | Selesai normal. `next: "done"`. Panggil lagi kalau mau lanjut.                                    |
| `time-budget`                    | Budget waktu per call (110 dtk) habis, mis. lagi nunggu gate / task kosong. `next: "continue"` → panggil lagi. |
| `instagram-login`                | Tab Instagram belum login → minta user login dulu di tab itu.                                     |
| `instagram-notfound`             | Profil/post IG tidak ada / URL rusak (task bisa pakai tombol "Link does not work").              |
| `instagram-no-tab`               | Tab Instagram tidak ada.                                                                          |
| `needs-screenshot`               | Aksi IG tidak bisa dicek otomatis → PR.SOCIAL minta upload screenshot. Di luar script ini.        |
| `unknown-state: ...`             | Panel di state tak terduga; lihat `panelNow` / screenshot.                                        |

Catatan: kalau panel hilang karena task IG habis / belum tersedia, script **tidak berhenti**.
Script membaca timer cooldown PR.SOCIAL (mis. `Hourly limit reached: 50. 11 min`) lalu
menunggu sesuai timer + jitter, baru refresh `https://pr.social/tasks` (kalau tidak ada
timer: tunggu random 15–30 detik). Jadi tidak ada refresh tiap 5 detik yang terlalu robotik.
`stopReason: "no-task-panel"` sudah tidak dipakai.

Catatan: `action-failed` bukan `stopReason`; task yang gagal di sisi IG (selain
login/notfound/no-tab) di-cancel otomatis lalu script lanjut ke task berikutnya.
`error`/detail ada di elemen `results` terkait.

---

## 5. Config (di bagian atas `pr-social-autofollow.js`)

```js
MAX_TASKS: 0,            // 0 = unlimited (tidak ada batas jumlah task)
MAX_DURATION_MS: 110000,  // budget waktu per pemanggilan (ms); habis -> next:"continue"
GATE_POLL_MS: 12000,          // jeda saat kena gate "follows are being checked"
NO_TASK_REFRESH_MIN_MS: 15000,// jeda random sebelum auto-refresh saat task IG tidak tersedia
NO_TASK_REFRESH_MAX_MS: 30000,
TASK_GAP_MIN_MS: 2500,        // jeda random antar task (biar tidak seperti robot)
TASK_GAP_MAX_MS: 6500,
BURST_SIZE: 6,                // setelah 6 task, istirahat lebih lama (0 = matikan)
BURST_REST_MIN_MS: 12000,
BURST_REST_MAX_MS: 25000,
MAX_GATE_WAITS: 0,            // 0 = tunggu gate sampai budget waktu habis
```

Script akan jalan terus tanpa batas task. Satu panggilan mengembalikan `next: "continue"`
setelah ~110 detik (biar tidak kena timeout tool), lalu AI memanggilnya lagi. Berhenti
hanya kalau user menghentikan AI, atau `next: "stop"` (butuh aksi manusia seperti login IG).

---

## 6. Catatan teknis (observasi dari perilaku pr.social)

- Task biasanya harus dikerjakan **cepat**: setelah `Start`, langsung follow & cek
  (script melakukannya dalam satu panggilan, ± 5–10 detik per task).
- `POST /start` kadang `400 SLOTS_TAKEN` ("All places are taken") → script otomatis
  `Next task` dan coba lagi.
- `POST /api-check` bisa `200 {code:"too_fast"}` ("A little too fast") → script
  menunggu sebentar lalu `Check again` (follow sudah terklik, jadi `already`).
- Setelah follow dikirim, akun bisa kena gate `403 IG_FIRST_FOLLOWS`
  ("Your follows are being checked") sampai sistem PR.SOCIAL selesai mengecek
  following count — script menunggu & mencoba lagi secara berkala.
- Kalau panel menampilkan task yang bukan tipe IG yang didukung (mis. Telegram),
  script meng-cancel-nya supaya task IG bisa jalan.
- Like: tombol like IG berupa `<svg aria-label="Like">`; setelah diklik berubah jadi
  `aria-label="Unlike"`. Script juga mendeteksi state `Unlike` (sudah di-like).
- Comment: teks komentar diambil dari elemen `[data-go="do-copy"] span` di panel.
  Input komentar di halaman post berupa `textarea[aria-label*="comment" i]` (atau
  `contenteditable`), tombol submit berupa `div[role="button"]` bertext `Post`.
- Kalau semua task IG habis / kena hourly limit ("A break to keep your accounts safe"),
  panel PR hilang. Script membaca timer (mis. "Hourly limit reached: 50. 11 min"),
  menunggu timer + jitter, lalu auto-refresh `https://pr.social/tasks`; tidak berhenti
  dengan `no-task-panel`.
- Anti-robot: jeda random 2,5–6,5 detik antar task, istirahat 12–25 detik setiap 6 task
  (`BURST_SIZE`), dan refresh tidak dilakukan tiap beberapa detik.
- Task non-Instagram (mis. `Like on TikTok`) tidak dikerjakan; `detectKind` sekarang
  mewajibkan judul/teks panel mengandung "Instagram".
- Semua selektor berbasis teks / `data-go` (bukan class hash), jadi tahan terhadap
  perubahan build pr.social.

---

## 7. Standalone runner (tanpa OpenCode / MCP / LLM)

`runner.js` + `package.json` menjalankan `pr-social-autofollow.js` langsung dengan
Node + Playwright. Tidak butuh OpenCode, Playwright MCP, Chrome pribadi, atau model AI.
Script yang sama tetap kompatibel dengan Playwright MCP (tidak ada perubahan cara panggil).

### File

| File | Fungsi |
|---|---|
| `pr-social-autofollow.js` | logika autopilot (state machine) — dipakai MCP maupun runner |
| `runner.js` | loop headless + profil persisten, baca `next`/`waitMs`, tulis log |
| `package.json` | dependency `playwright` + script `login` / `start` / `once` |
| `profile-prsocial/` | profil Chromium (cookie/login PR.SOCIAL + Instagram), dibuat otomatis |
| `runner.log` | log ringkas ber-timestamp |
| `runner-results.jsonl` | hasil JSON lengkap tiap panggilan script |

### Setup sekali (laptop)

```bash
npm install
npx playwright install chromium

# sekali saja: buka browser (headed), login PR.SOCIAL + Instagram, tekan Enter
node runner.js --login
```

Profil disimpan di `./profile-prsocial`. Login cukup sekali; selama folder profil dan
cookie Instagram belum kedaluwarsa, runner jalan sendiri.

### Menjalankan

```bash
node runner.js              # headless, loop terus sampai next:"stop"/"done" atau Ctrl+C
node runner.js --once       # satu panggilan saja (tes)
node runner.js --max-calls 5
node runner.js --headed     # loop dengan jendela browser (untuk debug)
node runner.js --profile D:\path\profile-lain
```

Perilaku loop:

- `next: "continue"` → tunggu `waitMs` (+ `--call-delay`, default 400 ms) lalu panggil lagi.
- `next: "done"` → selesai (exit 0).
- `next: "stop"` → butuh manusia, mis. `pr-login` / `instagram-login` / `platform-warning`
  (exit code 2). Cek `runner.log`, login ulang via `node runner.js --login`, jalankan lagi.
- Error tak terduga dalam satu panggilan → dicatat, jeda 5 dtk, lanjut.

### Jalan otomatis 24/7

- **Windows (Task Scheduler)**: buat task "At startup" / "At log on" dengan
  `Program: node`, `Arguments: runner.js`, `Start in: D:\PNUP\Tugas_Kuli\00Draft\roomchat`.
  Centang "Run whether user is logged on or not" bila perlu.
- **Linux (systemd user / nohup / pm2)**:
  ```bash
  nohup node runner.js >> runner.nohup.log 2>&1 &
  # atau pm2 start runner.js --name prsocial
  ```
- Jangan jalankan runner di dua mesin sekaligus untuk akun PR.SOCIAL/Instagram yang sama.

### Tes aman pertama (headless, laptop)

```bash
Remove-Item profile-prsocial -Recurse -Force   # kalau mau mulai dari nol
node runner.js --login
node runner.js --once
Get-Content runner.log -Tail 20
```

Pastikan tidak ada `pr-login`/`instagram-login`, task Follow/Like/Custom Comment
berjalan, dan baris `Comment on Instagram` (bukan Custom) ter-skip dengan alasan
`screenshot-task`. Baru setelah itu jalankan `node runner.js` tanpa `--once`.

---

## 8. Deploy ke cloud: Meta Muse dulu, LightVela cadangan

Runner butuh: Node 18+, Chromium/Playwright + dependency sistem Linux, akses ke
`pr.social` dan `instagram.com`, serta **terminal** untuk instalasi & background process.
Keduanya (Muse cloud VM dan LightVela Launch plan) menyediakan VM Linux, jadi runner
yang sama tinggal di-copy. Jangan jalankan laptop dan cloud bersamaan.

### 8.1 Meta Muse (coba pertama)

1. Buka Muse, aktifkan/masuki **cloud computer** (VM Linux) — pastikan ada terminal.
2. Upload/copy 3 file: `package.json`, `runner.js`, `pr-social-autofollow.js`.
3. Minta Muse menjalankan perintah setup di terminal VM:
   ```bash
   cd ~/prsocial
   npm install
   npx playwright install --with-deps chromium   # kalau bukan root: install deps manual / pakai --with-deps bila diizinkan
   ```
4. **Login sekali**: karena VM tidak punya layar, jalankan browser dengan virtual display:
   ```bash
   # install xvfb kalau belum ada: sudo apt-get update && sudo apt-get install -y xvfb
   xvfb-run -a node runner.js --login
   ```
   Lalu buka tab remote/browser Muse (kalau tersedia) untuk login PR.SOCIAL + Instagram di
   profil yang sama — atau login lewat VNC/noVNC. Siapkan email/2FA. Kalau tidak bisa
   melihat layar `xvfb`, alternatif: jalankan `xvfb-run -a node runner.js --login` lalu
   sambungkan via `x11vnc`, atau login lewat Muse browser lebih dulu dan pakai opsi
   `--profile` yang sama.
5. Tes satu panggilan: `xvfb-run -a node runner.js --once`, cek `runner.log` dan
   `runner-results.jsonl` (tidak boleh `pr-login` / `instagram-login`).
6. Jalankan permanen di background:
   ```bash
   nohup xvfb-run -a node runner.js >> runner.nohup.log 2>&1 &
   # atau pakai pm2 / systemd --user / scheduled task Muse (tiap X menit jalankan --once)
   ```
   Karena `runner.js` sendiri yang loop, cukup satu proses `node runner.js` yang hidup.
7. Pantau `runner.log`. Kalau muncul `platform-warning` / `*-login`, login ulang sekali
   (dari IP VM yang sama) lewat langkah 4, lalu start lagi.

Prompt siap tempel di Muse (kalau Muse hanya mau menjalankan perintah, bukan berdebat):

```
Kamu punya cloud computer Linux dengan terminal. Tolong jalankan perintah ini
apa adanya di terminal (jangan ubah kode), lalu laporkan output terakhirnya:

cd ~/prsocial
npm install
npx playwright install chromium

Setelah itu jalankan: xvfb-run -a node runner.js --once
dan tunjukkan 20 baris terakhir runner.log.
```

(Catatan: login Instagram dari IP datacenter baru bisa meminta verifikasi/checkpoint;
login sekali dengan tenang, pilih "remember device", dan jangan bolak-balik pindah mesin.)

### 8.2 LightVela (cadangan)

LightVela Launch plan (trial gratis 1 bulan, 2 vCPU / 8 GB / 50 GB) juga memberi VM Linux
+ terminal. Langkahnya identik dengan 8.1: copy 3 file, `npm install`,
`npx playwright install --with-deps chromium`, login via `xvfb-run -a node runner.js --login`,
tes `--once`, lalu jalankan `nohup node runner.js` (atau pm2/systemd). Cek dulu bahwa
terminal LightVela bisa install paket sistem (butuh `sudo`/root untuk dependency Chromium);
kalau tidak, pakai Chromium dari Playwright dan `--no-sandbox` (sudah ada di `runner.js`).

### 8.3 Kalau mau pindah profil login antar mesin

Copy folder `profile-prsocial/` beserta cookie-nya, atau lebih aman login ulang sekali di
mesin baru (tetap satu mesin aktif). Jangan jalankan dua runner untuk akun yang sama.
