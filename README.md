# PR.SOCIAL Autopilot — Instagram Follow / Like / Custom Comment

Otomasi task Instagram di [pr.social](https://pr.social/tasks): **Follow**, **Like**, dan **Custom Comment**.
Task komentar yang butuh upload screenshot (`Comment on Instagram`) di-skip otomatis (Fase A).
Task non-Instagram di-skip.

Dokumentasi lengkap: [`PR-SOCIAL-AUTOMATION.md`](./PR-SOCIAL-AUTOMATION.md)

## Isi

| File | Fungsi |
|---|---|
| `pr-social-autofollow.js` | logika autopilot (state machine), juga kompatibel dengan Playwright MCP |
| `runner.js` | runner headless + profil Chromium persisten, loop otomatis baca `next`/`waitMs` |
| `package.json` | dependency `playwright` + script npm |

## Jalan di laptop / VPS Linux

```bash
npm install
npx playwright install chromium
node runner.js --login     # sekali: login PR.SOCIAL + Instagram (buka browser)
node runner.js             # loop headless 24/7
```

Opsi: `--once`, `--max-calls N`, `--headed`, `--profile <dir>`, `--chromium <path>`, `--call-delay <ms>`.
Log: `runner.log` dan `runner-results.jsonl`.

## Jalan di HP Android (Termux) — tanpa laptop

HP harus tetap nyala (boleh di-charge), Termux diberi **wakelock**, dan baterai Termux
di-set **Unrestricted** (matikan optimasi baterai). Hotspot HP bisa tetap jalan.

### 1. Install paket

```bash
pkg update && pkg upgrade -y
pkg install -y git nodejs-lts chromium x11-repo
pkg install -y xorg-server-xvfb x11vnc   # untuk login sekali lewat layar virtual
termux-wake-lock
```

> Kalau nama paket `xorg-server-xvfb` / `x11vnc` tidak ada di repo Termux-mu,
> gunakan **Termux:X11** (app) atau jalur `proot-distro` di bawah.

### 2. Clone & install dependency

```bash
git clone https://github.com/JayD404/pr-social-autopilot.git
cd pr-social-autopilot
npm install --omit=dev
# TIDAK perlu `npx playwright install chromium`; runner otomatis memakai
# /data/data/com.termux/files/usr/bin/chromium (atau set CHROMIUM_PATH).
```

### 3. Login sekali (butuh layar untuk captcha)

Cara A — pakai VNC ke layar virtual (dari HP sendiri buka aplikasi VNC Viewer ke `127.0.0.1:5900`):

```bash
xvfb-run -a -s "-screen 0 1280x900x24" bash -c '
  x11vnc -display :99 -forever -passwd prsocial -rfbport 5900 &
  sleep 2
  node runner.js --login
'
```

- Buka VNC Viewer (mis. AVnc / RealVNC) → `127.0.0.1:5900` → password `prsocial`.
- Login PR.SOCIAL + Instagram di layar itu (captcha bisa diklik).
- Kembali ke Termux, tekan Enter.

Cara B — kalau pakai aplikasi **Termux:X11**:

```bash
termux-x11 :0 &          # lalu buka app Termux:X11
DISPLAY=:0 node runner.js --login
```

### 4. Jalankan 24/7

```bash
termux-wake-lock
nohup node runner.js >> runner.nohup.log 2>&1 &
# atau: npm install -g pm2 && pm2 start runner.js --name prsocial && pm2 save
```

Cek log: `tail -f runner.log`.

### Fallback Termux: Ubuntu via proot-distro

Kalau Chromium Termux rewel, pakai Ubuntu di dalam Termux:

```bash
pkg install -y proot-distro
proot-distro install ubuntu
proot-distro login ubuntu
# di dalam Ubuntu:
apt update && apt install -y curl git xvfb x11vnc
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
git clone https://github.com/JayD404/pr-social-autopilot.git
cd pr-social-autopilot && npm install
npx playwright install --with-deps chromium
xvfb-run -a -s "-screen 0 1280x900x24" bash -c 'x11vnc -display :99 -forever -passwd prsocial -rfbport 5900 & sleep 2; node runner.js --login'
```

Setelah login: `nohup node runner.js >> runner.nohup.log 2>&1 &`.

## Keepalive instabox (cegah idle auto-pause 30 menit)

Instabox menghitung terminal/SSH dan CPU load sebagai aktivitas, tetapi traffic jaringan saja tidak cukup.
Timer idle 30 menit dicegah dengan CPU keepalive yang cukup terlihat: 1 core selama 15 detik setiap 60 detik
(~25% dari 1 core, ~6% rata-rata di box 4 vCPU, RAM ~1,5 MB). Tick 3 detik tiap 5 menit ternyata terlalu
kecil sehingga box masih sempat idle-pause.

```bash
# di dalam box, dari folder proyek (mis. /data/home/pr-social-autopilot)
sudo tee /etc/systemd/system/prsocial-keepalive.service >/dev/null <<'EOF'
[Unit]
Description=PR.SOCIAL light CPU keepalive (prevent Instabox idle auto-pause)
After=network.target

[Service]
Type=simple
ExecStart=/bin/bash /data/home/pr-social-autopilot/keepalive.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo chmod +x keepalive.sh
sudo systemctl daemon-reload
sudo systemctl enable --now prsocial-keepalive.service
systemctl status prsocial-keepalive.service --no-pager
```

Catatan: keepalive hanya mencegah idle pause dan membantu menumbuhkan jatah max-run free plan;
batas maksimal free plan tetap 8 jam per run (setelah itu box pause + cooldown).

## Catatan penting

- **Satu mesin aktif saja** untuk akun PR.SOCIAL/Instagram yang sama (laptop, VPS, HP — pilih satu).
- Login dari IP baru (hotspot/VM) bisa memicu captcha/verifikasi; login sekali dengan tenang dan pilih "remember device".
- Jangan commit folder `profile-prsocial/` (berisi cookie login) ke GitHub — sudah ada di `.gitignore`.
- Kalau berhenti dengan `pr-login` / `instagram-login` / `platform-warning`, cek `runner.log`, login ulang, start lagi.
