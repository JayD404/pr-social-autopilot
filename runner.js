#!/usr/bin/env node
/**
 * Standalone runner for pr-social-autofollow.js.
 *
 * Tidak butuh OpenCode, Playwright MCP, atau model AI. Cukup Node + Playwright:
 *
 *   npm install
 *   npx playwright install chromium
 *   node runner.js --login     # sekali, buka browser (headed) untuk login PR.SOCIAL + Instagram
 *   node runner.js             # loop headless terus-menerus (cron / background / systemd)
 *
 * Opsi:
 *   --once              satu panggilan saja lalu keluar
 *   --max-calls N       berhenti setelah N panggilan
 *   --headed            jalankan mode normal dengan jendela browser
 *   --profile <dir>     folder profil Chromium (default: ./profile-prsocial)
 *   --state <file>      impor cookie/localStorage (Playwright storageState JSON) ke profil
 *   --call-delay <ms>   jeda tambahan antar panggilan (default 400)
 *
 * Output:
 *   runner.log            log ringkas (timestamp)
 *   runner-results.jsonl  satu baris JSON per panggilan (hasil lengkap script)
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (e) {
  console.error('Playwright belum terpasang. Jalankan dulu:');
  console.error('  npm install');
  console.error('  npx playwright install chromium');
  process.exit(1);
}

const ROOT = __dirname;
const SCRIPT_FILE = path.join(ROOT, 'pr-social-autofollow.js');
const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const LOGIN = hasFlag('--login');
const ONCE = hasFlag('--once');
const HEADLESS = !hasFlag('--headed') && !LOGIN;
const PROFILE_DIR = path.resolve(ROOT, argVal('--profile', 'profile-prsocial'));
const MAX_CALLS = ONCE ? 1 : (Number(argVal('--max-calls', '0')) || 0);
const CALL_DELAY_MS = Number(argVal('--call-delay', '400')) || 0;
const LOG_FILE = path.join(ROOT, 'runner.log');
const JSONL_FILE = path.join(ROOT, 'runner-results.jsonl');
const TZ = process.env.RUNNER_TZ || 'Asia/Jakarta';
// Termux (Android) tidak memakai Chromium bawaan Playwright; pakai Chromium dari
// repo Termux lewat executablePath. Bisa dioverride: --chromium <path> / env CHROMIUM_PATH.
const STATE_FILE = argVal('--state', '') || process.env.STATE_FILE || '';
const CHROMIUM_EXEC = argVal('--chromium', '') || process.env.CHROMIUM_PATH || '';
const TERMUX_CHROMIUM = '/data/data/com.termux/files/usr/bin/chromium';
const EXECUTABLE_PATH = CHROMIUM_EXEC || (fs.existsSync(TERMUX_CHROMIUM) ? TERMUX_CHROMIUM : '');
const BALANCE_INTERVAL_MS = Math.max(60000, Number(argVal('--balance-interval', process.env.BALANCE_INTERVAL_MS || '1800000')) || 1800000);
const BALANCE_DISABLED = hasFlag('--no-balance');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ts = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
function logLine(s) {
  const line = `[${ts()}] ${s}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (e) { /* ignore */ }
}

function loadTaskFn() {
  const raw = fs.readFileSync(SCRIPT_FILE, 'utf8').replace(/;\s*$/, '');
  // pr-social-autofollow.js adalah ekspresi `async (page) => { ... }`
  // (dengan komentar di depannya), jadi bisa di-eval sebagai satu fungsi.
  return eval('(' + raw + ')');
}

async function main() {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  logLine(`profile: ${PROFILE_DIR}`);
  logLine(`mode: ${LOGIN ? 'login' : 'run'} | headless=${HEADLESS}${MAX_CALLS ? ' | maxCalls=' + MAX_CALLS : ''}${EXECUTABLE_PATH ? ' | chromium=' + EXECUTABLE_PATH : ''}`);

  const launchOpts = {
    headless: HEADLESS,
    // Login window sengaja lebih kecil supaya popup reCAPTCHA Instagram
    // (tombol VERIFY di bawah) selalu muat di layar laptop.
    viewport: LOGIN ? { width: 1280, height: 760 } : { width: 1366, height: 900 },
    locale: 'en-US',
    timezoneId: TZ,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
  };
  if (EXECUTABLE_PATH) launchOpts.executablePath = EXECUTABLE_PATH;
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, launchOpts);

  // Impor session (cookie + localStorage) dari mesin lain bila --state diberikan.
  // Berguna untuk memindahkan login laptop -> VPS tanpa melewati captcha login ulang.
  if (STATE_FILE) {
    try {
      const st = JSON.parse(fs.readFileSync(path.resolve(ROOT, STATE_FILE), 'utf8'));
      if (Array.isArray(st.cookies) && st.cookies.length) {
        await ctx.addCookies(st.cookies);
        logLine(`state: ${st.cookies.length} cookie(s) diimpor dari ${STATE_FILE}`);
      }
      if (Array.isArray(st.origins) && st.origins.length) {
        for (const o of st.origins) {
          const items = (o.localStorage || []).filter((x) => x && x.name).map((x) => [x.name, x.value]);
          if (!items.length) continue;
          await ctx.addInitScript(({ origin, kv }) => {
            try {
              if (location.origin !== origin) return;
              for (const [k, v] of kv) localStorage.setItem(k, v);
            } catch (e) { /* ignore */ }
          }, { origin: o.origin, kv: items });
        }
      }
    } catch (e) {
      logLine(`state import gagal: ${String(e).slice(0, 200)}`);
    }
  }

  let closed = false;
  const closeCtx = async () => {
    if (closed) return;
    closed = true;
    try { await ctx.close(); } catch (e) { /* ignore */ }
  };
  process.on('SIGINT', async () => { logLine('SIGINT, closing...'); await closeCtx(); process.exit(0); });
  process.on('SIGTERM', async () => { logLine('SIGTERM, closing...'); await closeCtx(); process.exit(0); });

  const pages = ctx.pages();
  let pr = pages.find((p) => /pr\.social/i.test(p.url())) || pages[0] || await ctx.newPage();
  let ig = pages.find((p) => /instagram\.com/i.test(p.url()));
  if (!ig) ig = await ctx.newPage();

  if (LOGIN) {
    await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await ig.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await pr.bringToFront().catch(() => {});
    console.log('\n>>> Browser terbuka.');
    console.log('>>> Tab 1 (PR.SOCIAL): login ke https://pr.social/tasks');
    console.log('>>> Tab 2 (Instagram): login ke akun Instagram yang terdaftar di PR.SOCIAL');
    console.log('>>> Kalau sudah dua-duanya login, kembali ke terminal ini dan tekan Enter.\n');
    await new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question('Tekan Enter setelah login selesai... ', () => { rl.close(); resolve(); });
    });
    await closeCtx();
    logLine('session login tersimpan di profile');
    return;
  }

  // Normal run: pastikan kedua tab di halaman yang benar.
  if (STATE_FILE || !/pr\.social\/tasks/i.test(pr.url())) {
    await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(1500);
  }
  if (STATE_FILE || !/^https?:/i.test(ig.url()) || !/instagram\.com/i.test(ig.url())) {
    await ig.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await sleep(1000);
  }

  function writeBalance(data) {
    if (!data || data.ok !== true || !data.user || typeof data.user !== 'object') throw new Error('respons tanpa user');
    const username = typeof data.user.username === 'string' ? data.user.username.trim() : '';
    if (!username || username.length > 100) throw new Error('username tidak valid');
    const raw = data.user.balance;
    if (typeof raw !== 'number' && typeof raw !== 'string') throw new Error('saldo tidak valid');
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n >= 1e12) throw new Error('saldo tidak valid');
    let amount = n.toFixed(8).replace(/0+$/, '');
    if (amount.endsWith('.')) amount = amount.slice(0, -1);
    if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(amount)) throw new Error('saldo tidak valid');
    const rawStatus = typeof data.user.status === 'string' ? data.user.status.toLowerCase() : '';
    const status = ['active', 'suspicious', 'restricted'].includes(rawStatus) ? rawStatus : 'unknown';
    const row = { username, balance: amount, status, checkedAt: Date.now() };
    const safe = username.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 60) || 'account';
    const target = path.join(ROOT, `balance-${safe}.json`);
    const temp = target + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(row) + '\n', { mode: 0o600 });
    fs.renameSync(temp, target);
    return row;
  }

  async function collectBalance() {
    try {
      if (!pr || pr.isClosed()) throw new Error('tab PR.SOCIAL tertutup');
      if (!/^https:\/\/pr\.social\//i.test(pr.url())) {
        await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 45000 });
      }
      const data = await pr.evaluate(async () => {
        const res = await fetch('/api/cabinet/frame', {
          credentials: 'include', headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      });
      const row = writeBalance(data);
      logLine(`balance: ${row.username} $${row.balance} (${row.status})`);
    } catch (e) {
      logLine(`balance gagal: ${String((e && e.message) || e).slice(0, 200)}`);
    }
  }

  if (!BALANCE_DISABLED) {
    void collectBalance();
    const balanceTimer = setInterval(() => { void collectBalance(); }, BALANCE_INTERVAL_MS);
    balanceTimer.unref?.();
    process.on('exit', () => clearInterval(balanceTimer));
  }

  const taskFn = loadTaskFn();
  let calls = 0;
  let exitCode = 0;

  while (true) {
    if (MAX_CALLS && calls >= MAX_CALLS) break;
    calls++;
    let r = null;
    try {
      r = await taskFn(pr);
    } catch (e) {
      logLine(`call ${calls} error: ${String((e && e.stack) || e).slice(0, 600)}`);
      await sleep(5000);
      continue;
    }
    try {
      fs.appendFileSync(JSONL_FILE, JSON.stringify({ at: new Date().toISOString(), call: calls, ...r }) + '\n');
    } catch (e) { /* ignore */ }

    logLine(`call ${calls}: completed=${r && r.completed} stopReason=${r && r.stopReason} next=${r && r.next} elapsedMs=${r && r.elapsedMs}`);
    if (r && Array.isArray(r.results)) {
      for (const x of r.results) {
        logLine(`  - ${x.kind} ${x.target} -> ${x.outcome} (${x.ig}${x.check ? ', ' + x.check : ''})`);
      }
    }
    if (r && Array.isArray(r.log) && r.log.length) {
      logLine(`  log: ${r.log.slice(-12).join(' | ')}`);
    }

    const next = r && r.next;
    if (next === 'done') {
      logLine(`selesai: next=done (${r.stopReason || ''})`);
      break;
    }
    if (next === 'stop') {
      logLine(`berhenti: ${(r && r.stopReason) || 'stop'} -> perlu dicek manusia`);
      exitCode = 2;
      break;
    }
    const wait = Math.max(0, Number(r && r.waitMs) || 0) + CALL_DELAY_MS;
    if (wait > 0) await sleep(wait);
  }

  await closeCtx();
  process.exit(exitCode);
}

main().catch((e) => {
  logLine(`fatal: ${String((e && e.stack) || e).slice(0, 800)}`);
  process.exit(1);
});
