/**
 * PR.SOCIAL — Instagram task autopilot (Follow / Like / Custom comment).
 *
 * HOW TO RUN (any model, no thinking required):
 *   Call the Playwright MCP tool `browser_run_code_unsafe` with:
 *       { "filename": "pr-social-autofollow.js" }
 *   Read the returned JSON. If `next` is "continue", call it again.
 *   If `next` is "done" / "stop", tell the user it finished (or why it stopped).
 *
 * It works entirely inside the browser that is already open:
 *   tab 1 = pr.social (logged in)  |  tab 2 = instagram.com (logged in)
 *
 * What one call does:
 *   1. Reads the PR.SOCIAL task panel (aside.s-task) and figures out the current state.
 *   2. Handles the state (start / next / resume / cancel dialog / blocked gate ...).
 *   3. For a started task: does the Instagram action in the IG tab
 *      (profile Follow / post Like / post comment), then clicks "Check my ..." in PR.SOCIAL.
 *   4. Repeats continuously (no task cap). A call returns after MAX_DURATION_MS
 *      with next=\"continue\" so the caller just calls it again, until the user stops it.
 *
 * Everything is DOM-driven (text + data-go attributes), no private API calls.
 */
async (page) => {
  // --------------------------------------------------------------------- config
  const CFG = {
    MAX_TASKS: 0,                // completed tasks per call (0 = unlimited)
    MAX_DURATION_MS: 110000,     // time budget per call (ms); caller re-invokes to continue
    MAX_LOOP: 100000,            // hard guard for the state machine
    IG_NAV_TIMEOUT_MS: 30000,    // jaringan lambat: tunggu navigasi lebih lama
    IG_READY_TIMEOUT_MS: 15000,  // wait for profile header / login wall / post siap
    FOLLOW_CONFIRM_MS: 12000,    // wait for Follow -> Following (aksi IG butuh waktu di jaringan lambat)
    IG_NETWORK_IDLE_MS: 10000,   // tunggu request IG (follow/like/comment) benar-benar selesai
    AFTER_ACTION_MS: 1500,       // jeda ekstra setelah aksi terkonfirmasi sebelum lapor ke PR.SOCIAL
    AFTER_CHECK_MS: 800,         // let the PR panel re-render after api-check
    GATE_POLL_MS: 12000,         // pause while "Your follows are being checked"
    NO_TASK_REFRESH_MIN_MS: 8000, // random wait before refreshing when no tasks (anti-robot)
    NO_TASK_REFRESH_MAX_MS: 15000,
    TASK_GAP_MIN_MS: 1200,       // random pause between tasks (human-like pacing)
    TASK_GAP_MAX_MS: 2800,
    BURST_SIZE: 10,              // after this many tasks, take a longer rest (0 = off)
    BURST_REST_MIN_MS: 6000,
    BURST_REST_MAX_MS: 12000,
    MAX_CHECK_ATTEMPTS: 12,      // apicheck retries per task before cancel + skip it
    START_FAIL_LIMIT: 4,         // consecutive start failures on one task -> blacklist + refresh
    STUCK_LIMIT: 16,             // identical panel reads in a row -> stuck recovery
    REQUEST_TIMEOUT_MS: 9000,    // wait for a POST /api/... response
    MAX_GATE_WAITS: 0,           // how many gate pauses per call (0 = unlimited, waits until time budget)
    // --- botprsocial-derived (verified from decoded botprsocial.cpp) ---
    // 429 backoff: scan 20s, /start 60s, /api-check 20s, verifikasi lain 5s.
    RATE_LIMIT_MS: { scan: 20000, start: 60000, check: 20000, verify: 5000 },
    SAFE_MODE: false,            // false = pacing default (cepat). true = jeda per kind di SAFE_GAPS (opsional)
    SAFE_GAPS: {                 // opsional, bukan angka dari bot
      follow: [15000, 30000],
      comment: [12000, 25000],
      like: [8000, 15000],
    },
    DAILY_CAP: { follow: 0, like: 0, comment: 0 }, // 0 = off (opsional, bukan angka dari bot)
    TYPES: ['follow', 'like', 'comment'],          // task kinds allowed (allow-list)
    MIN_REWARD: 0,               // 0 = take any reward; e.g. 0.002 = skip tasks paying less
    WARN_RE: /try again later|feedback_required|rate limit|too many requests|action blocked|temporarily blocked|please wait a few minutes|we limit how often|checkpoint_required|confirm it'?s you|account has been (temporarily )?suspended|\bspam\b/i,
    IG_WARN_RE: /try again later|feedback_required|rate limit|too many requests|action blocked|temporarily blocked|please wait a few minutes|we limit how often|checkpoint_required|confirm it'?s you|account has been (temporarily )?suspended/i, // body scan (tanpa kata polos "spam" biar tidak kena caption/komentar)
    VERBOSE: true,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const log = [];
  const note = (m) => { log.push(m); };

  // evaluate with retry: Chrome sometimes destroys the execution context mid-navigation
  // ("Execution context was destroyed, most likely because of a navigation").
  const safeEval = async (pg, fn, arg, retries = 2) => {
    for (let i = 0; i <= retries; i++) {
      try { return await pg.evaluate(fn, arg); }
      catch (e) {
        if (i < retries && /Execution context was destroyed|navigat|Target closed|detached/i.test(String(e))) {
          await sleep(700);
          continue;
        }
        throw e;
      }
    }
    return null;
  };

  const ctx = page.context();
  const findPages = () => {
    const all = ctx.pages();
    const pr = all.find((p) => /pr\.social/i.test(p.url())) || null;
    const ig = all.find((p) => /instagram\.com/i.test(p.url())) || null;
    return { pr, ig };
  };

  let { pr, ig } = findPages();
  if (!pr) {
    // The PR.SOCIAL tab was closed -> open one in the same browser profile.
    pr = await ctx.newPage();
    await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(2500);
  }
  if (!ig) {
    ig = await ctx.newPage();
    await ig.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  }

  // PR tab must be on the tasks page
  if (!/pr\.social\/tasks/i.test(pr.url())) {
    try {
      await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await sleep(2500);
    } catch (e) { /* keep going, the panel read below will tell */ }
  }

  // ------------------------------------------------------------------ PR helpers
  const readPanel = () => safeEval(pr, () => {
    const a = document.querySelector('aside.s-task');
    if (!a) return null;
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const buttons = Array.from(a.querySelectorAll('button')).map((b) => ({
      go: b.getAttribute('data-go') || '',
      text: clean(b.innerText).slice(0, 60),
      disabled: !!b.disabled,
    }));
    const h2 = clean(a.querySelector('.tk-h h2') ? a.querySelector('.tk-h h2').textContent : '');
    const userEl = a.querySelector('.tk-h p bdi');
    const username = userEl ? clean(userEl.textContent).replace(/^@/, '') : '';
    const igLink = Array.from(a.querySelectorAll('a[href*="instagram.com"]')).map((x) => x.href)[0] || '';
    // Custom comment tasks show the exact text to post in a [data-go="do-copy"] block.
    let commentText = '';
    const cmtEl = a.querySelector('[data-go="do-copy"]');
    if (cmtEl) {
      const sp = cmtEl.querySelector('span');
      commentText = ((sp ? sp.textContent : cmtEl.textContent) || '').replace(/\u00a0/g, ' ').trim();
    }
    const sel = document.querySelector('.trow.sel, .trow[aria-current="true"]');
    const rowId = sel ? (sel.getAttribute('data-row') || '') : '';
    const rewardM = clean(a.innerText).match(/REWARD\s*\$?\s*([0-9]+(?:\.[0-9]+)?)/i);
    const reward = rewardM ? Number(rewardM[1]) : 0;
    return { text: clean(a.innerText), buttons, h2, username, igLink, commentText, rowId, reward };
  }).catch(() => null);

  // Which kind of Instagram task is selected in the PR panel?
  const detectKind = (panel) => {
    if (!panel) return 'other';
    const h = String(panel.h2 || '').toLowerCase();
    const t = String(panel.text || '').toLowerCase();
    // Only Instagram tasks are handled by this script.
    if (!/instagram/.test(h) && !/instagram/.test(t)) return 'other';
    if (/like/.test(h) || /confirm your like|check my like/.test(t)) return 'like';
    if (/comment/.test(h) || /confirm your comment|check my comment|paste the comment/.test(t)) return 'comment';
    if (/follow/.test(h) || /follow the account|confirm your follow|check my follow/.test(t)) return 'follow';
    return 'other';
  };

  // Comment tasks that need a manual screenshot upload ("Add a screenshot" /
  // "We check your screenshot") cannot be confirmed with apicheck -> skip them.
  const isShotTask = (panel) => {
    if (!panel) return false;
    const h = String(panel.h2 || '').trim().toLowerCase();
    const t = String(panel.text || '').toLowerCase();
    if (!/instagram/.test(h) && !/instagram/.test(t)) return false;
    if (!/comment/.test(h) && !/confirm your comment|check my comment|paste the comment/.test(t)) return false;
    if (/add a screenshot|we check your screenshot|upload (?:a )?screenshot/.test(t)) return true;
    if (/\bscreenshot is needed\b/.test(t) && !/no screenshot is needed/.test(t)) return true;
    // "Comment on Instagram" (tanpa "Custom") = butuh screenshot bukti
    if (/^comment on instagram\b/.test(h) && !/custom/.test(h)) return true;
    return false;
  };

  // Reads timers shown in PR.SOCIAL messages like "Hourly limit reached: 50. 11 min".
  // Hanya teks yang benar-benar soal limit/cooldown; JANGAN ambil "10 min" dari
  // kalimat seperti "The check usually takes up to 10 min" (itu bikin call nganggur).
  const parseCooldownMs = (text) => {
    const s = String(text || '');
    const unitMs = (u) => {
      const x = String(u || '').toLowerCase();
      if (/^(h|hr|jam)$/.test(x)) return 3600000;
      if (/^(m|min|mnt|menit)$/.test(x)) return 60000;
      return 1000;
    };
    const mk = (n, u) => (Number(n) || 0) * unitMs(u);
    const low = s.toLowerCase();
    for (const kw of ['limit reached', 'hourly limit', 'daily limit', 'cooldown', 'tunggu', 'short pause', 'please wait', 'check again in']) {
      const i = low.indexOf(kw);
      if (i < 0) continue;
      const slice = s.slice(i, i + 90);
      const m = slice.match(/(\d+)\s*(sec|detik|s|min|mnt|menit|m|hr|jam|h)\b/i);
      if (m) return mk(m[1], m[2]);
    }
    return 0;
  };

  // click a data-go button: inside the task panel first, then anywhere on the page
  const clickGo = (go, scope) => safeEval(pr, ({ g, s }) => {
    let el = null;
    if (s === 'panel') {
      const a = document.querySelector('aside.s-task');
      el = a ? a.querySelector(`button[data-go="${g}"]`) : null;
    } else {
      el = document.querySelector(`button[data-go="${g}"]`);
    }
    if (!el || el.disabled) return false;
    el.click();
    return true;
  }, { g: go, s: scope || 'panel' });

  // click a data-go button and wait for the matching POST response (JSON parsed when possible)
  const actAndWait = async (go, urlPart, scope) => {
    let resolveResp;
    const respP = new Promise((res) => { resolveResp = res; });
    const onResp = async (r) => {
      try {
        if (r.request().method() !== 'GET' && r.url().includes(urlPart)) {
          let json = null;
          try { json = await r.json(); } catch (e) { /* not json */ }
          resolveResp({ status: r.status(), url: r.url(), json });
        }
      } catch (e) { /* ignore */ }
    };
    pr.on('response', onResp);
    const clicked = await clickGo(go, scope);
    if (!clicked) { pr.off('response', onResp); return { clicked: false }; }
    const timeout = new Promise((res) => setTimeout(() => res({ timeout: true }), CFG.REQUEST_TIMEOUT_MS));
    const res = await Promise.race([respP, timeout]);
    pr.off('response', onResp);
    return { clicked: true, ...res };
  };

  const ensureInstagramFilter = async () => {
    const changed = await safeEval(pr, () => {
      const b = document.querySelector('[data-net="instagram"]');
      if (!b) return false;
      if (b.getAttribute('aria-pressed') === 'true') return false;
      b.click();
      return true;
    });
    if (changed) await sleep(1000);
    return changed;
  };

  // Reads PR countdowns like "Check again in 12s" / "in 2 min".
  const parseWaitSec = (s) => {
    const t = String(s || '');
    let m = t.match(/(?:check|again|wait|ready|in)\D{0,20}?(\d+)\s*(s|sec|secs|seconds|m|min|menit)\b/i);
    if (m) return (Number(m[1]) || 0) * (/^(m|min|menit)$/i.test(m[2]) ? 60 : 1);
    m = t.match(/(\d+)\s*(s|sec|secs|seconds)\b/i);
    return m ? Number(m[1]) : 0;
  };

  // Stable identity of the task shown in the panel (used to remember the IG action).
  const panelKey = (p) => {
    if (!p) return '';
    const acc = (String(p.text || '').match(/Account\s+@?([A-Za-z0-9._]+)/i) || [])[1] || '';
    const tgt = p.username || p.igLink || String(p.commentText || '').slice(0, 40) || '';
    return [p.rowId || '', p.h2 || '', tgt, acc].join('|');
  };

  // -------------------------------------------------------------- Instagram part
  const readIG = () => safeEval(ig, () => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    return {
      href: location.href,
      title: document.title,
      login: !!document.querySelector('input[name="username"]'),
      h2: Array.from(document.querySelectorAll('h2')).map((h) => clean(h.innerText)).filter(Boolean).slice(0, 3),
      btns: Array.from(document.querySelectorAll('header button')).map((b) => clean(b.innerText)).filter(Boolean),
      body: clean(document.body ? document.body.innerText : '').slice(0, 260),
    };
  });

  // Wait until IG's network requests settle after an action (follow/like/comment).
  // On slow connections the button text can change before the request reaches IG;
  // reporting "Check my ..." too early makes PR.SOCIAL reject the task.
  const settleIG = async (extraMs = CFG.AFTER_ACTION_MS) => {
    try { await ig.waitForLoadState('domcontentloaded', { timeout: 3000 }); } catch (e) { /* ignore */ }
    try { await ig.waitForLoadState('networkidle', { timeout: CFG.IG_NETWORK_IDLE_MS }); } catch (e) { /* ignore */ }
    await sleep(extraMs);
  };

  /**
   * Opens the profile and follows it.
   * Returns { status: 'followed' | 'already' | 'requested' | 'notfound' | 'login' | 'error' | 'no-tab', ... }
   */
  const followOnIG = async (username, igLink) => {
    if (!ig) return { status: 'no-tab' };
    let url = igLink || '';
    if (!url || !/instagram\.com/i.test(url)) url = 'https://www.instagram.com/' + username + '/';
    if (!/^https?:/i.test(url)) url = 'https://www.instagram.com/' + username + '/';

    // skip reload when the IG tab is already on this very profile
    let onIt = false;
    try {
      const m = (ig.url() || '').match(/instagram\.com\/([^/?#]+)/i);
      onIt = !!(m && m[1] && username && m[1].toLowerCase() === username.toLowerCase());
    } catch (e) { onIt = false; }

    if (!onIt) {
      try {
        await ig.goto(url, { waitUntil: 'domcontentloaded', timeout: CFG.IG_NAV_TIMEOUT_MS });
      } catch (e) {
        return { status: 'error', detail: 'goto: ' + String(e).slice(0, 120) };
      }
    } else {
      // make sure the previous profile state is not reused: wait a beat, then re-read below
      await sleep(300);
    }

    // Wait until the profile page is really loaded: readyState complete AND the
    // follow button is stable across two consecutive reads (not a stale/skeleton DOM).
    const followRe = /^(follow|follow back|following|requested)$/i;
    const t0 = Date.now();
    let st = null;
    let stableLabel = '';
    while (Date.now() - t0 < CFG.IG_READY_TIMEOUT_MS) {
      try {
        const ready = await ig.evaluate(() => document.readyState);
        st = ready === 'complete' ? await readIG() : null;
      } catch (e) { st = null; }
      if (st) {
        const lb = (st.btns || []).map((s) => String(s).trim());
        if (st.login || lb.some((s) => followRe.test(s)) || /page isn't available/i.test(st.body)) {
          const hdr = await safeEval(ig, () => {
            const h = document.querySelector('header');
            return h ? { w: h.getBoundingClientRect().width, t: (h.innerText || '').slice(0, 120) } : null;
          }).catch(() => null);
          const label = lb.join('|');
          if (st.login || /page isn't available/i.test(st.body) || (hdr && hdr.w > 0 && label === stableLabel)) break;
          stableLabel = label;
        }
      }
      await sleep(400);
    }
    if (!st) return { status: 'error', detail: 'page-unreadable' };
    if (st.login) return { status: 'login', href: st.href };
    if (/Sorry, this page isn't available/i.test(st.body)) return { status: 'notfound' };

    const lb = (st.btns || []).map((s) => String(s).trim());
    if (!lb.length) return { status: 'error', detail: 'no-profile-header', body: st.body };
    if (lb.some((s) => /^following$/i.test(s))) return { status: 'already' };
    if (lb.some((s) => /^requested$/i.test(s))) return { status: 'requested' };
    let followLabel = lb.find((s) => /^follow( back)?$/i.test(s));
    if (!followLabel) return { status: 'error', detail: 'unexpected-buttons: ' + lb.join('|') };

    // Click Follow, and retry if the button doesn't change (slow network / click missed).
    let now = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const btn = ig.locator('header').getByRole('button', { name: followLabel, exact: true }).first();
        await btn.click({ timeout: 5000 });
      } catch (e) {
        try { await ig.evaluate((lbl) => {
          const b = Array.from(document.querySelectorAll('header button')).find((x) => (x.innerText || '').trim().toLowerCase() === lbl.toLowerCase());
          if (b) b.click();
        }, followLabel); } catch (e2) { if (attempt === 2) return { status: 'error', detail: 'click: ' + String(e).slice(0, 120) }; }
      }
      // wait for the button to turn into Following / Requested
      const t1 = Date.now();
      now = [];
      while (Date.now() - t1 < CFG.FOLLOW_CONFIRM_MS) {
        await sleep(300);
        try { now = ((await readIG()).btns || []).map((s) => String(s).trim()); } catch (e) { now = []; }
        if (now.includes('Following') || now.includes('Requested')) break;
      }
      if (now.includes('Following') || now.includes('Requested')) break;
      // re-read label; maybe it became "Follow back" or page finished loading
      try {
        const cur = ((await readIG()).btns || []).map((s) => String(s).trim());
        followLabel = cur.find((s) => /^follow( back)?$/i.test(s)) || followLabel;
        if (cur.includes('Following') || cur.includes('Requested')) { now = cur; break; }
      } catch (e) { /* ignore */ }
      await sleep(500);
    }
    if (now.includes('Following')) { await settleIG(); return { status: 'followed' }; }
    if (now.includes('Requested')) { await settleIG(); return { status: 'requested' }; }
    return { status: 'error', detail: 'follow-not-confirmed: ' + now.join('|') };
  };

  // Reads the post/reel page: login wall, like button state, comment inputs.
  const readPost = () => ig.evaluate(() => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const bodyText = clean(document.body ? document.body.innerText : '');
    const labels = Array.from(document.querySelectorAll('svg[aria-label], [aria-label]'))
      .map((e) => e.getAttribute('aria-label') || '')
      .filter(Boolean);
    const isVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const hasCommentInput = Array.from(document.querySelectorAll('textarea, [contenteditable="true"]'))
      .some((el) => isVisible(el));
    const commentToggle = Array.from(document.querySelectorAll('svg[aria-label="Comment"], svg[aria-label="Comments"]'))
      .map((s) => s.closest('[role="button"], button') || s.parentElement)
      .find((el) => el && isVisible(el));
    return {
      href: location.href,
      login: !!document.querySelector('input[name="username"]'),
      notfound: /sorry, this page isn't available/i.test(bodyText),
      unlike: labels.some((x) => /^unlike$/i.test(x)),
      like: labels.some((x) => /^like$/i.test(x)),
      hasCommentInput,
      hasCommentToggle: !!commentToggle,
      body: bodyText.slice(0, 260),
    };
  });

  const gotoIG = async (url) => {
    try {
      const cur = (ig.url() || '').split('#')[0];
      const target = (url || '').split('#')[0];
      if (cur === target) await sleep(300);
      else await ig.goto(url, { waitUntil: 'domcontentloaded', timeout: CFG.IG_NAV_TIMEOUT_MS });
      return { ok: true };
    } catch (e) {
      return { ok: false, detail: 'goto: ' + String(e).slice(0, 120) };
    }
  };

  /**
   * Opens the post/reel and likes it.
   * Returns { status: 'liked' | 'already' | 'notfound' | 'login' | 'error' | 'no-tab', ... }
   */
  const likeOnIG = async (igLink) => {
    if (!ig) return { status: 'no-tab' };
    if (!igLink || !/instagram\.com/i.test(igLink)) return { status: 'error', detail: 'no-post-link' };
    const nav = await gotoIG(igLink);
    if (!nav.ok) return { status: 'error', detail: nav.detail };

    let st = null;
    const t0 = Date.now();
    while (Date.now() - t0 < CFG.IG_READY_TIMEOUT_MS) {
      try {
        const ready = await ig.evaluate(() => document.readyState);
        st = ready === 'complete' ? await readPost() : null;
      } catch (e) { st = null; }
      if (st && (st.login || st.notfound || st.unlike || st.like)) break;
      await sleep(400);
    }
    if (!st) return { status: 'error', detail: 'page-unreadable' };
    if (st.login) return { status: 'login', href: st.href };
    if (st.notfound) return { status: 'notfound' };
    if (st.unlike) { await settleIG(500); return { status: 'already' }; }
    if (!st.like) return { status: 'error', detail: 'no-like-button: ' + st.body };

    // Click Like; retry if not confirmed (slow network / click missed).
    let now = st;
    for (let attempt = 0; attempt < 3; attempt++) {
      let clicked = false;
      try {
        clicked = await ig.evaluate(() => {
          const s = Array.from(document.querySelectorAll('svg[aria-label="Like"]'))
            .find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) || document.querySelector('svg[aria-label="Like"]');
          if (!s) return false;
          const el = s.closest('button, [role="button"]') || s.parentElement;
          if (!el) return false;
          el.click();
          return true;
        });
      } catch (e) { /* fall through to error below */ }
      if (!clicked) { if (attempt === 2) return { status: 'error', detail: 'like-click-failed' }; await sleep(800); continue; }

      const t1 = Date.now();
      now = st;
      while (Date.now() - t1 < CFG.FOLLOW_CONFIRM_MS) {
        await sleep(300);
        try { now = await readPost(); } catch (e) { now = null; }
        if (now && (now.unlike || now.login || now.notfound)) break;
      }
      if (now && (now.unlike || now.login || now.notfound)) break;
      await sleep(500);
    }
    if (now && now.unlike) { await settleIG(); return { status: 'liked' }; }
    if (now && now.login) return { status: 'login', href: now.href };
    if (now && now.notfound) return { status: 'notfound' };
    return { status: 'error', detail: 'like-not-confirmed: ' + (now ? now.body : '') };
  };

  /**
   * Opens the post/reel and posts the exact comment text.
   * Returns { status: 'commented' | 'notfound' | 'login' | 'error' | 'no-tab', ... }
   */
  const commentOnIG = async (igLink, commentText) => {
    if (!ig) return { status: 'no-tab' };
    if (!igLink || !/instagram\.com/i.test(igLink)) return { status: 'error', detail: 'no-post-link' };
    if (!commentText) return { status: 'error', detail: 'no-comment-text' };
    const nav = await gotoIG(igLink);
    if (!nav.ok) return { status: 'error', detail: nav.detail };

    // wait until post/comment box is ready
    let st = null;
    const t0 = Date.now();
    while (Date.now() - t0 < CFG.IG_READY_TIMEOUT_MS) {
      try {
        const ready = await ig.evaluate(() => document.readyState);
        st = ready === 'complete' ? await readPost() : null;
      } catch (e) { st = null; }
      if (st && (st.login || st.notfound || st.hasCommentInput)) break;
      await sleep(400);
    }
    if (!st) return { status: 'error', detail: 'page-unreadable' };
    if (st.login) return { status: 'login', href: st.href };
    if (st.notfound) return { status: 'notfound' };

    // Reels/feed view can hide the comment box behind a Comment icon.
    if (!st.hasCommentInput && st.hasCommentToggle) {
      try {
        await ig.evaluate(() => {
          const s = Array.from(document.querySelectorAll('svg[aria-label="Comment"], svg[aria-label="Comments"]'))
            .find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
          if (!s) return;
          const el = s.closest('button, [role="button"]') || s.parentElement;
          if (el) el.click();
        });
      } catch (e) { /* ignore */ }
      await sleep(1200);
    }

    // locate the comment editor
    const findInput = async () => {
      const selectors = [
        'textarea[aria-label*="comment" i]',
        'textarea[placeholder*="comment" i]',
        'textarea',
        '[contenteditable="true"][aria-label*="comment" i]',
        '[contenteditable="true"][data-placeholder*="comment" i]',
        '[contenteditable="true"]',
      ];
      for (const sel of selectors) {
        const loc = ig.locator(sel).first();
        if (await loc.count().catch(() => 0)) {
          const vis = await loc.isVisible().catch(() => false);
          if (vis) return loc;
        }
      }
      return null;
    };
    let input = null;
    for (let i = 0; i < 12 && !input; i++) {
      input = await findInput();
      if (!input) await sleep(300);
    }
    if (!input) return { status: 'error', detail: 'no-comment-box: ' + (st.body || '') };

    try {
      await input.click({ timeout: 3000 });
      await input.fill(commentText, { timeout: 3000 });
    } catch (e) {
      try {
        await ig.evaluate((txt) => {
          const el = document.querySelector('textarea[aria-label*="comment" i], textarea, [contenteditable="true"]');
          if (!el) return;
          if (el.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
            setter.call(el, txt);
          } else {
            el.textContent = txt;
          }
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: txt }));
        }, commentText);
      } catch (e2) { return { status: 'error', detail: 'fill: ' + String(e).slice(0, 120) }; }
    }
    await sleep(500);

    // click the Post/Kirim button (IG renders it as div[role=button], not <button>)
    const postLabels = /^(post|posting|kirim|send)$/i;
    let posted = false;
    try {
      posted = await ig.evaluate((src) => {
        const re = new RegExp(src, 'i');
        const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
        const cands = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) => {
          const txt = clean(el.innerText);
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && re.test(txt);
        });
        const el = cands[0];
        if (!el) return false;
        const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
        if (disabled) return false;
        el.click();
        return true;
      }, postLabels.source);
    } catch (e) { posted = false; }
    if (!posted) {
      // fallback: Enter usually submits the comment from the textarea
      try { await input.press('Enter'); posted = true; } catch (e) { /* ignore */ }
    }
    if (!posted) return { status: 'error', detail: 'post-button-missing' };

    // wait until the comment shows up / editor clears
    const t1 = Date.now();
    let ok = false;
    while (Date.now() - t1 < 6000) {
      await sleep(400);
      try {
        const chk = await ig.evaluate((txt) => {
          const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
          const bodyText = clean(document.body ? document.body.innerText : '');
          const tac = document.querySelector('textarea');
          const ce = document.querySelector('[contenteditable="true"]');
          const cleared = tac ? !tac.value : ce ? !clean(ce.textContent) : true;
          const postRe = /^(post|posting|kirim|send)$/i;
          const pbtn = Array.from(document.querySelectorAll('button, [role="button"]')).find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && postRe.test(clean(el.innerText));
          });
          const postGone = !pbtn || pbtn.disabled || pbtn.getAttribute('aria-disabled') === 'true';
          return { cleared, visible: bodyText.includes(clean(txt)), postGone };
        }, commentText);
        if (chk.visible || chk.cleared || chk.postGone) { ok = true; break; }
      } catch (e) { /* ignore */ }
    }
    if (ok) { await settleIG(); return { status: 'commented' }; }
    return { status: 'error', detail: 'comment-not-confirmed' };
  };

  // ------------------------------------------------------------------ task flow
  const resultFor = (kind, target, igRes, checkRes) => {
    const o = {
      kind,
      target,
      ig: igRes ? igRes.status : 'skipped',
      check: 'none',
      outcome: 'unknown',
    };
    if (checkRes && checkRes.clicked && !checkRes.timeout) {
      const j = checkRes.json || {};
      o.http = checkRes.status;
      if (j.approved === true) o.outcome = 'approved';
      else if (j.code === 'queued') o.outcome = 'review';
      else if (j.eligible === false) o.outcome = 'needs-screenshot';
      else o.outcome = 'pending';
      o.code = j.code || j.error || j.message || '';
      if (o.outcome === 'approved') o.check = 'confirmed';
      else if (o.outcome === 'review') o.check = 'sent-for-review';
      else if (o.outcome === 'needs-screenshot') o.check = 'needs-screenshot';
      else o.check = 'pending';
    } else if (checkRes && checkRes.timeout) {
      o.check = 'timeout';
      o.outcome = 'pending';
      o.code = 'timeout';
    }
    return o;
  };

  const statusKey = (kind, igStatus) => {
    if (kind === 'follow') return 'follow';
    if (kind === 'like') return 'like';
    if (kind === 'comment') return 'comment';
    return 'ig';
  };

  const isActionOk = (kind, status) => {
    const ok = {
      follow: ['followed', 'already', 'requested'],
      like: ['liked', 'already'],
      comment: ['commented', 'already'],
    }[kind] || [];
    return ok.includes(status);
  };

  // How long to wait after an inconclusive / retryable check response.
  // botprsocial.cpp: "verifikasi, jeda 5s" for non-approved verification results.
  const checkWaitMs = (code) => {
    return CFG.RATE_LIMIT_MS.verify;
  };

  // The task is already started (panel has "Check my ...") -> do the IG action ONCE, then check.
  // `ts` is per-task memory: { actionDone, actionStatus, attempts } so retries of apicheck
  // never repeat follow/like/comment.
  const finishTask = async (st, kind, ts) => {
    let panel = st;
    if (!panel || !panel.buttons.some((b) => b.go === 'apicheck')) {
      await pr.waitForSelector('aside.s-task button[data-go="apicheck"]', { timeout: 4000 }).catch(() => {});
      panel = await readPanel();
    }
    if (!panel) return { kind, target: '?', ig: 'skipped', check: 'none', outcome: 'error', code: 'no-panel' };

    let username = panel.username || '';
    if (!username && panel.igLink) {
      const m = panel.igLink.match(/instagram\.com\/([^/?#]+)/i);
      if (m) username = m[1];
    }
    const postCode = (() => {
      const m = (panel.igLink || '').match(/instagram\.com\/(?:p|reel|tv)\/([^/?#]+)/i);
      return m ? 'p/' + m[1] : '';
    })();
    const target = kind === 'follow'
      ? '@' + (username || '?')
      : (postCode || (panel.igLink || '?'));

    let igRes;
    if (ts.actionDone) {
      igRes = { status: ts.actionStatus || 'already', reused: true };
    } else {
      const runAction = async () => {
        if (kind === 'follow') return followOnIG(username, panel.igLink);
        if (kind === 'like') return likeOnIG(panel.igLink);
        if (kind === 'comment') return commentOnIG(panel.igLink, panel.commentText);
        return { status: 'error', detail: 'unknown-kind' };
      };
      igRes = await runAction();
      const fatal = ['login', 'notfound', 'no-tab'];
      if (!isActionOk(kind, igRes.status) && !fatal.includes(igRes.status)) {
        // one transient retry before giving up on this task
        note('retry IG action ' + kind + ' ' + (igRes.status || '') + (igRes.detail ? ' (' + igRes.detail + ')' : ''));
        await sleep(rand(800, 1600));
        igRes = await runAction();
      }
      // scan the Instagram page for warning banners (strings from botprsocial.cpp):
      // alerts/dialogs use the full list (including "spam"), body text uses the safer list.
      try {
        const igWarn = await ig.evaluate((fullSrc, bodySrc) => {
          const toRe = (s) => { try { return new RegExp(s, 'i'); } catch (e) { return null; } };
          const fullRe = toRe(fullSrc);
          const bodyRe = toRe(bodySrc);
          const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="dialog"]'))
            .map((e) => (e.innerText || '')).join(' ');
          let m = fullRe ? alerts.match(fullRe) : null;
          if (m) return m[0];
          const body = document.body ? document.body.innerText : '';
          m = bodyRe ? body.match(bodyRe) : null;
          return m ? m[0] : '';
        }, CFG.WARN_RE.source, CFG.IG_WARN_RE.source);
        if (igWarn) { ts.warning = clean(igWarn).toLowerCase(); igRes = { status: 'warning', detail: ts.warning }; }
      } catch (e) { /* ignore */ }
      if (isActionOk(kind, igRes.status)) {
        ts.actionDone = true;
        ts.actionStatus = igRes.status;
      }
    }

    // Only call check when the IG side action succeeded.
    let checkRes = null;
    let pendingWait = 0;
    let pendingCode = '';
    let autoReview = false;
    if (igRes && isActionOk(kind, igRes.status)) {
      const beforeCheck = await readPanel();
      const chkBtn = beforeCheck ? beforeCheck.buttons.find((b) => b.go === 'apicheck') : null;
      if (chkBtn && chkBtn.disabled) {
        // PR is counting down ("Check again in Ns"). Wait it out, don't spin and don't redo the action.
        const sec = parseWaitSec((beforeCheck.text || '') + ' ' + (chkBtn.text || ''));
        pendingWait = (sec > 0 ? sec * 1000 : 2500) + rand(400, 1200);
        pendingCode = 'timer';
      } else if (chkBtn) {
        checkRes = await actAndWait('apicheck', '/api-check');
        await sleep(CFG.AFTER_CHECK_MS);
      } else {
        // No "Check my ..." button: PR already accepted it (panel shows "On review").
        checkRes = { clicked: false };
        if (beforeCheck && /on review|sent for review|under review/i.test(beforeCheck.text)) autoReview = true;
      }
    }

    const r = resultFor(kind, target, igRes, checkRes);
    if (autoReview) {
      r.outcome = 'review';
      r.check = 'sent-for-review';
      r.code = 'auto-review';
    }
    if (checkRes && checkRes.clicked && !checkRes.timeout) {
      const j = checkRes.json || {};
      if (j.eligible === false) {
        // PR returns to the run view for "eligible:false"; only expect a screenshot when
        // the panel actually offers an upload button.
        const p2 = await readPanel();
        const hasUpload = !!(p2 && p2.buttons.some((b) => b.go === 'file' || b.go === 'send'));
        if (hasUpload) {
          r.outcome = 'needs-screenshot';
          r.check = 'needs-screenshot';
        } else {
          r.outcome = 'pending';
          r.check = 'pending';
          r.code = 'eligible-false';
          pendingWait = checkWaitMs('eligible-false') + rand(200, 800);
          pendingCode = 'eligible-false';
        }
      } else if (r.outcome === 'pending') {
        if (checkRes.status === 429) {
          // botprsocial.cpp: "/api-check" kena 429 -> jeda 20 detik
          pendingCode = '429';
          r.code = '429';
          pendingWait = CFG.RATE_LIMIT_MS.check + rand(1000, 3000);
        } else {
          const jw = Number(j.wait);
          pendingCode = r.code || '';
          pendingWait = (Number.isFinite(jw) && jw > 0 ? Math.min(60000, jw * 1000) : checkWaitMs(pendingCode)) + rand(300, 900);
        }
      }
    } else if (checkRes && checkRes.timeout) {
      pendingWait = rand(1500, 2800);
      pendingCode = 'timeout';
    }

    if (igRes && !isActionOk(kind, igRes.status)) {
      r.outcome = 'action-failed';
      r.check = 'none';
    }
    const key = statusKey(kind, r.ig);
    r[key] = r.ig;
    if (igRes && igRes.detail) r.detail = igRes.detail;
    if (igRes && igRes.href) r.href = igRes.href;
    if (igRes && igRes.reused) r.reusedAction = true;
    if (pendingWait) { r.pendingWaitMs = pendingWait; r.pendingCode = pendingCode; }
    const after = await readPanel();
    if (after) r.panelTail = after.text.slice(-220);
    return r;
  };

  // pick another task row from the list (used when the selected task is not a supported IG type,
  // or after a failed/cancelled task). Rows in `skipIds` are blacklisted within this call.
  const selectOtherRow = async (skipIds) => pr.evaluate((skip) => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const skipSet = new Set(skip || []);
    const rows = Array.from(document.querySelectorAll('.trow'));
    if (!rows.length) return { picked: false, rows: 0 };
    const idOf = (r) => r.getAttribute('data-row') || '';
    const isSel = (r) => r.classList.contains('sel') || r.getAttribute('aria-current') === 'true';
    const isShotRow = (t) => /(^|\s)comment on instagram\b/i.test(t) && !/custom/i.test(t);
    const isIgSupported = (r) => {
      const t = clean(r.innerText);
      if (!/^(Follow|Like|.*comment).*Instagram/i.test(t)) return false;
      if (isShotRow(t)) return false; // screenshot-mode comment task -> skip
      return true;
    };
    const pool = rows.filter((r) => !skipSet.has(idOf(r)));
    if (!pool.length) return { picked: false, rows: rows.length, allSkipped: true };
    const selRow = pool.find(isSel);
    const supported = pool.find(isIgSupported);
    const pick = (selRow && isIgSupported(selRow))
      ? selRow
      : (supported || selRow || pool[0]);
    if (!pick) return { picked: false, rows: rows.length };
    pick.click();
    return { picked: true, id: idOf(pick), text: clean(pick.innerText).slice(0, 80), alreadySel: isSel(pick) };
  }, Array.from(skipIds || []));

  // Cancel the active task and confirm the dialog actually appeared.
  const cancelCurrentTask = async () => {
    const hasCancel = await pr.evaluate(() => {
      const a = document.querySelector('aside.s-task');
      const b = a ? a.querySelector('button[data-go="cancel"]') : null;
      return !!(b && !b.disabled);
    });
    if (!hasCancel) return { ok: false, why: 'no-cancel-button' };
    await clickGo('cancel', 'panel');
    let yes = false;
    const t = Date.now();
    while (Date.now() - t < 1800) {
      await sleep(200);
      yes = await pr.evaluate(() => {
        const b = document.querySelector('button[data-go="cancel-yes"]');
        return !!(b && !b.disabled);
      });
      if (yes) break;
    }
    if (!yes) return { ok: false, why: 'no-confirm-dialog' };
    await clickGo('cancel-yes', 'document');
    await sleep(900);
    return { ok: true };
  };

  // ---------------------------------------------------------------------- main
  const t0 = Date.now();
  const results = [];
  let tasksDone = 0;
  let gateWaits = 0;
  let stopReason = '';
  let restAfterCallMs = 0;   // remaining SAFE_MODE rest -> returned as waitMs for the caller
  let daily = { date: '', counts: {} };
  const DAILY_KEY = 'prAutopilotDaily:v1';
  const HISTORY_KEY = 'prAutopilotHistory:v1';
  const todayKey = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local
  const loadDaily = async () => {
    try {
      const saved = await pr.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, DAILY_KEY);
      if (saved && saved.date === todayKey() && saved.counts) daily = { date: saved.date, counts: saved.counts };
      else daily = { date: todayKey(), counts: {} };
    } catch (e) { daily = { date: todayKey(), counts: {} }; }
    if (Object.keys(daily.counts).length) {
      note('daily counters ' + JSON.stringify(daily.counts) + ' / ' + JSON.stringify(CFG.DAILY_CAP));
    }
  };
  const saveDaily = () => {
    try {
      pr.evaluate(({ k, v }) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }, { k: DAILY_KEY, v: daily }).catch(() => {});
    } catch (e) { /* ignore */ }
  };
  const bumpDaily = (kind) => {
    daily.counts[kind] = (daily.counts[kind] || 0) + 1;
    saveDaily();
  };
  const dailyCapReached = (kind) => {
    const cap = CFG.DAILY_CAP ? Number(CFG.DAILY_CAP[kind] || 0) : 0;
    return cap > 0 && (daily.counts[kind] || 0) >= cap;
  };
  const saveHistory = (entry) => {
    try {
      pr.evaluate(({ k, e }) => {
        try {
          const arr = JSON.parse(localStorage.getItem(k) || '[]');
          arr.push(e);
          localStorage.setItem(k, JSON.stringify(arr.slice(-200)));
        } catch (err) {}
      }, { k: HISTORY_KEY, e: entry }).catch(() => {});
    } catch (e) { /* ignore */ }
  };
  const scanWarning = (t) => {
    const m = String(t || '').match(CFG.WARN_RE);
    return m ? clean(m[0]).toLowerCase() : '';
  };
  let guard = 0;
  let unknownStreak = 0;
  let pendingStreak = 0;
  let noPanelStreak = 0;
  let taskTs = { key: '', actionDone: false, actionStatus: '', attempts: 0 }; // per-task memory
  let skipRowIds = new Set();       // rows that failed/cancelled (persisted briefly on pr.social)
  const SKIP_KEY = 'prAutopilotSkip:v1';
  const SKIP_TTL_MS = 15 * 60 * 1000;
  const loadSkip = async () => {
    try {
      const arr = await pr.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } }, SKIP_KEY);
      const now = Date.now();
      (arr || []).forEach((it) => { if (it && it.id && it.exp > now) skipRowIds.add(String(it.id)); });
      if (skipRowIds.size) note('loaded blacklist: ' + skipRowIds.size + ' row(s)');
    } catch (e) { /* ignore */ }
  };
  const saveSkip = () => {
    try {
      const now = Date.now();
      const arr = Array.from(skipRowIds).map((id) => ({ id, exp: now + SKIP_TTL_MS }));
      pr.evaluate(({ k, v }) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }, { k: SKIP_KEY, v: arr }).catch(() => {});
    } catch (e) { /* ignore */ }
  };
  const addSkip = (id, why) => {
    if (!id) return;
    skipRowIds.add(String(id));
    note('blacklist row ' + id + (why ? ' (' + why + ')' : ''));
    saveSkip();
  };
  const clearSkip = () => { skipRowIds.clear(); saveSkip(); };
  let startFailKey = '';
  let startFailCount = 0;
  let lastStartRowId = '';          // row we last pressed Start on (for "All places are taken")
  let lastSig = '';
  let sameSigCount = 0;
  let stuckRecoveries = 0;

  const resetTaskTs = (key) => { taskTs = { key: key || '', actionDone: false, actionStatus: '', attempts: 0 }; };

  const refreshFeed = async (why) => {
    note('refresh feed' + (why ? ' (' + why + ')' : ''));
    let scan429 = false;
    const onResp = (resp) => {
      try {
        if (resp.status() === 429 && /\/api\/(cabinet\/tasks|tasks)/i.test(resp.url())) scan429 = true;
      } catch (e) { /* ignore */ }
    };
    try { pr.on('response', onResp); } catch (e) { /* ignore */ }
    try {
      await pr.goto('https://pr.social/tasks', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await sleep(rand(1200, 2200));
      await ensureInstagramFilter();
    } catch (e) {
      note('refresh failed: ' + String(e).slice(0, 80));
    } finally {
      try { pr.off('response', onResp); } catch (e) { /* ignore */ }
    }
    if (scan429) {
      // botprsocial.cpp: "Rate limit 429 saat scan, jeda 20 detik"
      const w = CFG.RATE_LIMIT_MS.scan + rand(1000, 3000);
      note('scan 429, wait ' + Math.round(w / 1000) + 's');
      await sleep(w);
    }
    lastSig = '';
    sameSigCount = 0;
  };

  // login preflight (PR + Instagram) -> fail fast instead of looping on a login wall
  let prePrLogin = false;
  let preIgLogin = true;
  try {
    prePrLogin = await pr.evaluate(() => !!document.querySelector('input[type="password"]'));
  } catch (e) { /* ignore */ }
  try {
    if (ig && !ig.isClosed()) {
      await sleep(400);
      preIgLogin = await ig.evaluate(() => {
        const u = location.href;
        if (/\/accounts\/login|\/challenge\//i.test(u)) return false;
        if (document.querySelector('input[name="password"]')) return false;
        return true;
      });
    }
  } catch (e) { preIgLogin = true; /* page busy -> let the action report it */ }
  if (prePrLogin) {
    return { ok: false, completed: 0, results: [], stopReason: 'pr-login', next: 'stop', blocked: true,
      elapsedMs: Date.now() - t0, log: ['PR.SOCIAL login wall detected'], waitMs: 0, daily, panelNow: null };
  }
  if (!preIgLogin) {
    return { ok: false, completed: 0, results: [], stopReason: 'instagram-login', next: 'stop', blocked: true,
      elapsedMs: Date.now() - t0, log: ['Instagram login wall detected'], waitMs: 0, daily, panelNow: null };
  }

  await loadSkip();
  await loadDaily();

  // make sure we only look at Instagram tasks (left sidebar filter)
  await ensureInstagramFilter();

  while (guard++ < CFG.MAX_LOOP) {
    if (CFG.MAX_TASKS > 0 && tasksDone >= CFG.MAX_TASKS) { stopReason = 'max-tasks'; break; }
    if (Date.now() - t0 > CFG.MAX_DURATION_MS) { stopReason = 'time-budget'; break; }

    const st = await readPanel();
    if (!st) {
      // Panel closed / no tasks available right now (hourly limit, all tasks taken, etc.).
      // Never stop for this: auto-refresh pr.social/tasks until a new batch appears.
      const pageInfo = await pr.evaluate(() => {
        const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
        return {
          text: clean(document.body ? document.body.innerText : ''),
          rows: document.querySelectorAll('.trow').length,
          resume: document.querySelectorAll('button[data-go="resume"]').length,
        };
      });
      if (pageInfo.rows > 0) {
        // Tasks exist but none selected -> click one that is not blacklisted.
        const moved = await selectOtherRow(skipRowIds);
        noPanelStreak = 0;
        if (moved.picked) {
          await sleep(rand(800, 1400));
          continue;
        }
        if (moved.allSkipped) {
          note('all rows blacklisted (' + skipRowIds.size + '), wait then refresh');
          await sleep(rand(3000, 6000));
          await refreshFeed('blacklist waiting');
          await sleep(rand(700, 1500));
          continue;
        }
        await sleep(rand(2000, 4000));
        await refreshFeed('no usable row');
        await sleep(rand(700, 1500));
        continue;
      }
      if (pageInfo.resume > 0) {
        // An in-progress task exists outside the panel -> open it.
        await clickGo('resume', 'document');
        noPanelStreak = 0;
        await sleep(1000);
        continue;
      }
      noPanelStreak++;
      // Respect PR's own cooldown timer (e.g. "Hourly limit reached: 50. 11 min")
      // instead of hammering refresh every few seconds.
      const cooldownMs = parseCooldownMs(pageInfo.text);
      let waitMs = cooldownMs > 0
        ? cooldownMs + rand(1500, 4500)
        : rand(CFG.NO_TASK_REFRESH_MIN_MS, CFG.NO_TASK_REFRESH_MAX_MS);
      const remaining = CFG.MAX_DURATION_MS - (Date.now() - t0) - 4000;
      if (remaining > 1000) waitMs = Math.min(waitMs, remaining);
      note('no tasks available, wait ' + Math.round(waitMs / 1000) + 's'
        + (cooldownMs > 0 ? ' (limit timer)' : '') + ' then refresh (' + noPanelStreak + ')');
      await sleep(Math.max(1000, waitMs));
      await refreshFeed('no tasks');
      await sleep(rand(700, 1800));
      continue;
    }
    noPanelStreak = 0;
    const goes = st.buttons.map((b) => b.go);
    // soft-block / warning banner detection on the PR panel (botprsocial idea)
    const prWarn = scanWarning(st.text);
    if (prWarn) { stopReason = 'platform-warning: ' + prWarn; break; }
    if (['apicheck', 'start', 'resume', 'next', 'feed', 'cancel-yes', 'cancel'].some((g) => goes.includes(g))) unknownStreak = 0;

    // progress watchdog: the same panel (same text + buttons) read many times in a row -> stuck
    const sig = (st.text + '|' + st.buttons.map((b) => b.go + (b.disabled ? '!' : '')).join(',')).slice(0, 300);
    if (sig === lastSig) sameSigCount++; else { lastSig = sig; sameSigCount = 1; }
    if (sameSigCount >= CFG.STUCK_LIMIT) {
      stuckRecoveries++;
      note('stuck state x' + sameSigCount + ' -> recovery ' + stuckRecoveries + ': ' + st.text.slice(0, 100));
      sameSigCount = 0;
      lastSig = '';
      skipRowIds = new Set();
      addSkip(st.rowId, 'stuck');
      resetTaskTs('');
      if (stuckRecoveries >= 3) { stopReason = 'stuck-state: ' + st.text.slice(0, 120); break; }
      await refreshFeed('stuck recovery');
      await sleep(rand(1200, 2400));
      continue;
    }

    // 1) a task is in progress -> do the IG action ONCE, then check (follow / like / comment)
    if (goes.includes('apicheck')) {
      const kind = detectKind(st);
      if (kind === 'other' || !CFG.TYPES.includes(kind) || isShotTask(st)) {
        // Unknown task type (e.g. non-IG task): cancel it so supported tasks can run.
        if (goes.includes('cancel')) {
          if (st.rowId) addSkip(st.rowId, 'failed');
          const c0 = await cancelCurrentTask();
          if (!c0.ok) await sleep(rand(4000, 7000));
          continue;
        }
        unknownStreak++;
        if (unknownStreak < 9) { await sleep(700); continue; }
        stopReason = 'unknown-state: ' + st.text.slice(0, 140);
        break;
      }

      const key = panelKey(st);
      if (taskTs.key !== key) resetTaskTs(key);
      taskTs.attempts++;
      const r = await finishTask(st, kind, taskTs);

      if (r.outcome === 'pending') {
        // e.g. timer countdown / "too_fast" / "busy" / "comment not found" — wait, then retry
        pendingStreak++;
        note('check pending ' + (r.code || '') + ' ' + r.target
          + (r.reusedAction ? ' (action cached)' : '') + ' try ' + taskTs.attempts);
        if (taskTs.attempts >= CFG.MAX_CHECK_ATTEMPTS) {
          note('check gave up after ' + taskTs.attempts + ' attempts: ' + r.target);
          r.outcome = 'gave-up';
          results.push(r);
          const c = await cancelCurrentTask();
          if (c.ok) {
            if (st.rowId) addSkip(st.rowId, 'failed');
            resetTaskTs('');
          } else {
            note('cancel unavailable: ' + c.why);
            await sleep(rand(3000, 5000));
          }
          pendingStreak = 0;
          await sleep(rand(700, 1400));
          continue;
        }
        const waitMs = Math.max(1200, Math.min(12000, r.pendingWaitMs || 2000));
        await sleep(waitMs);
        continue;
      }

      if (r.outcome === 'action-failed') {
        results.push(r);
        note('action failed ' + kind + ' ' + r.ig + ' ' + r.target + (r.detail ? ' (' + r.detail + ')' : ''));
        resetTaskTs('');
        if (r.ig === 'warning') {
          stopReason = 'platform-warning: ' + (r.detail || 'instagram warning');
          break;
        }
        if (['login', 'no-tab'].includes(r.ig)) {
          stopReason = 'instagram-' + r.ig;
          break;
        }
        // transient IG-side failure (including target notfound/deleted): cancel this task, blacklist its row, try another
        const c = await cancelCurrentTask();
        if (c.ok) { if (st.rowId) addSkip(st.rowId, 'failed'); resetTaskTs(''); }
        if (!c.ok) note('cancel unavailable: ' + c.why);
        pendingStreak = 0;
        await sleep(rand(900, 1800));
        continue;
      }

      pendingStreak = 0;
      results.push(r);
      if (r.outcome === 'approved' || r.outcome === 'review') {
        tasksDone++;
        lastStartRowId = '';
        resetTaskTs('');
        bumpDaily(kind);
        saveHistory({
          at: new Date().toISOString(), kind, target: r.target, outcome: r.outcome,
          code: r.code || '', reward: st.reward || 0,
        });
        if (st.rowId) { skipRowIds.delete(st.rowId); saveSkip(); }
        // human-like pacing between tasks
        const safeGap = CFG.SAFE_MODE && CFG.SAFE_GAPS[kind]
          ? rand(CFG.SAFE_GAPS[kind][0], CFG.SAFE_GAPS[kind][1])
          : rand(CFG.TASK_GAP_MIN_MS, CFG.TASK_GAP_MAX_MS);
        const remainingGap = CFG.MAX_DURATION_MS - (Date.now() - t0) - 1500;
        if (safeGap > remainingGap) {
          // rest doesn't fit in this call -> sleep what we can and hand the rest to the caller via waitMs
          const sleepNow = Math.max(0, remainingGap);
          if (sleepNow > 0) await sleep(sleepNow);
          restAfterCallMs = safeGap - sleepNow;
          stopReason = 'safe-wait';
          break;
        }
        await sleep(safeGap);
        if (!CFG.SAFE_MODE && CFG.BURST_SIZE > 0 && tasksDone % CFG.BURST_SIZE === 0) {
          const rest = rand(CFG.BURST_REST_MIN_MS, CFG.BURST_REST_MAX_MS);
          note('burst rest ' + Math.round(rest / 1000) + 's after ' + tasksDone + ' tasks');
          await sleep(rest);
        }
      } else {
        // unknown/other outcome (e.g. check button vanished): keep the cached IG action,
        // and if it repeats too much, cancel + skip the task.
        if (taskTs.attempts >= CFG.MAX_CHECK_ATTEMPTS + 4) {
          const c = await cancelCurrentTask();
          if (c.ok) { if (st.rowId) addSkip(st.rowId, 'failed'); resetTaskTs(''); }
        }
        await sleep(rand(700, 1000));
      }
      // after check the panel normally shows "On review / Next task"; loop continues
      if (r.outcome === 'needs-screenshot') {
        stopReason = 'needs-screenshot';
        break;
      }
      continue;
    }

    // 2) cancel confirmation dialog (global)
    if (goes.includes('cancel-yes')) {
      await clickGo('cancel-yes', 'document');
      await sleep(900);
      continue;
    }

    // 3) selected task can be started
    if (goes.includes('start')) {
      // PR auto-opens the first row on load; skip rows we blacklisted (NO_COMMENTS / taken / failed).
        if (st.rowId && skipRowIds.has(st.rowId)) {
          const moved = await selectOtherRow(skipRowIds);
          if (moved.picked) {
            note('skip blacklisted row ' + st.rowId);
            await sleep(rand(700, 1300));
            continue;
          }
          note('all rows blacklisted (' + skipRowIds.size + '), wait for new tasks then refresh');
          await sleep(rand(3000, 6000));
          await refreshFeed('blacklist waiting');
          continue;
        }
      const kind = detectKind(st);
      if (kind === 'comment' && isShotTask(st)) {
        // Comment task yang butuh screenshot bukti -> skip, jangan di-Start.
        if (st.rowId) addSkip(st.rowId, 'screenshot-task');
        const moved = await selectOtherRow(skipRowIds);
        note('skip screenshot-task: ' + (st.h2 || '?') + (moved.picked ? '' : ' (no usable row)'));
        if (!moved.picked) { await sleep(rand(3000, 6000)); await refreshFeed('screenshot-task'); }
        await sleep(rand(700, 1300));
        continue;
      }
      if (kind === 'other' || !CFG.TYPES.includes(kind)) {
        // The Start panel has no "Next task" button, so pick another row from the list.
        if (st.rowId) addSkip(st.rowId, kind === 'other' ? 'unsupported' : 'type-disabled');
        const moved = await selectOtherRow(skipRowIds);
        note('skip unsupported task: ' + (st.h2 || '?') + (moved.picked ? '' : ' (no usable row)'));
        if (!moved.picked) await refreshFeed('no supported row');
        await sleep(rand(900, 1600));
        continue;
      }
      if (CFG.MIN_REWARD > 0 && st.reward && st.reward < CFG.MIN_REWARD) {
        if (st.rowId) addSkip(st.rowId, 'reward ' + st.reward);
        const moved = await selectOtherRow(skipRowIds);
        note('skip low reward ' + st.reward + ' < ' + CFG.MIN_REWARD + (moved.picked ? '' : ' (no usable row)'));
        if (!moved.picked) { await sleep(rand(3000, 6000)); await refreshFeed('low reward'); }
        await sleep(rand(700, 1300));
        continue;
      }
      if (dailyCapReached(kind)) {
        stopReason = 'daily-cap: ' + kind + ' ' + ((daily.counts[kind] || 0) + '/' + CFG.DAILY_CAP[kind]);
        break;
      }
      const r = await actAndWait('start', '/api/tasks/', 'panel');
      lastStartRowId = st.rowId || '';
      if (r.status === 429) {
        // botprsocial.cpp: "Rate limit 429, jeda 60 detik" saat /start
        const w = CFG.RATE_LIMIT_MS.start + rand(1000, 3000);
        note('start 429, wait ' + Math.round(w / 1000) + 's');
        startFailKey = '';
        startFailCount = 0;
        await sleep(w);
        continue;
      }
      if (r.status === 200) {
        note('started ' + kind + ' ' + (st.username || st.igLink || '?'));
        startFailKey = '';
        startFailCount = 0;
        resetTaskTs('');
        await sleep(250); // let the panel flip to "Check my ..."
        continue;
      }
      const code = r.json && (r.json.code || r.json.error || r.json.message) ? (r.json.code || r.json.error || r.json.message) : '';
      const key = panelKey(st);
      if (startFailKey !== key) { startFailKey = key; startFailCount = 0; }
      startFailCount++;
      note('start failed ' + (r.timeout ? 'timeout' : r.status) + (code ? ' ' + code : '') + ' (' + startFailCount + ')');
      const up = String(code || '').toUpperCase();
      if (/IN_PROGRESS|ACTIVE/.test(up)) {
        if (goes.includes('resume')) await clickGo('resume', 'panel');
        await sleep(rand(1200, 2200));
        continue;
      }
      if (/NO_COMMENTS|SLOTS_TAKEN|TAKEN|FULL|DRIP|NO_LINK|NO_TARGET/.test(up)) {
        // terminal start error for this task (e.g. NO_COMMENTS, SLOTS_TAKEN): blacklist + move on
        addSkip(st.rowId, code || ('http ' + r.status));
        startFailKey = '';
        startFailCount = 0;
        await sleep(rand(500, 1100));
        continue;
      }
      if (startFailCount >= CFG.START_FAIL_LIMIT) {
        // keeps refusing to start (taken/full/gate) -> blacklist this task and refresh
        if (st.rowId) addSkip(st.rowId, 'failed');
        startFailKey = '';
        startFailCount = 0;
        await refreshFeed('start failed x' + CFG.START_FAIL_LIMIT);
        await sleep(rand(700, 1400));
        continue;
      }
      await sleep(Math.min(6000, 800 * Math.pow(2, startFailCount - 1)) + rand(200, 600));
      continue;
    }

    // 4) "Open that task" — another task is active
    if (goes.includes('resume')) {
      await clickGo('resume');
      await sleep(1000);
      continue;
    }

    // 5) next task button (after review/approval/taken/...)
    if (goes.includes('next')) {
      if (/all places are taken|fully claimed|taken the last place|taken a moment ago/i.test(st.text)) {
        const takenId = lastStartRowId || st.rowId;
        if (takenId) addSkip(takenId, 'taken');
        note('row taken, skipping row ' + (takenId || '?'));
      }
      const cd = parseCooldownMs(st.text);
      if (cd > 0) {
        const rem = CFG.MAX_DURATION_MS - (Date.now() - t0) - 4000;
        const w = Math.min(cd + rand(1500, 3500), Math.max(1000, rem));
        note('cooldown from panel, wait ' + Math.round(w / 1000) + 's');
        await sleep(w);
      }
      await clickGo('next');
      await sleep(rand(450, 900));
      continue;
    }

    // 6) blocked gate (follows being checked, hourly limit, ...) -> "Show other tasks"
    if (goes.includes('feed')) {
      const beingChecked = /follows are being checked/i.test(st.text);
      if (beingChecked) {
        gateWaits++;
        note('gate: follows being checked (' + gateWaits + ')');
        if (CFG.MAX_GATE_WAITS > 0 && gateWaits > CFG.MAX_GATE_WAITS) { stopReason = 'gate-wait-exhausted'; break; }
        await sleep(CFG.GATE_POLL_MS);
      }
      await clickGo('feed');
      await sleep(900);
      continue;
    }

    // 7) in-progress task that is NOT a supported Instagram type (e.g. Telegram) -> cancel it
    if (detectKind(st) === 'other' && goes.includes('cancel')) {
      if (st.rowId) addSkip(st.rowId, 'failed');
      const c = await cancelCurrentTask();
      if (!c.ok) await sleep(rand(4000, 7000));
      continue;
    }

    // transient render / "short pause between tasks" cooldown: give it a moment, then re-read
    unknownStreak++;
    if (unknownStreak < 9) {
      await sleep(700);
      continue;
    }
    stopReason = 'unknown-state: ' + st.text.slice(0, 140);
    break;
  }

  const finalPanel = await readPanel();
  const lastWasGate = !!(finalPanel && finalPanel.buttons.some((b) => b.go === 'feed'));
  // Only stop for things that need the human. Everything else -> continue (caller loops).
  const hardStop = stopReason === 'needs-screenshot'
    || stopReason === 'instagram-login'
    || stopReason === 'instagram-notfound'
    || stopReason === 'instagram-no-tab'
    || stopReason === 'pr-login'
    || stopReason.startsWith('platform-warning');
  const next = (stopReason === 'max-tasks' || stopReason.startsWith('daily-cap')) ? 'done'
    : hardStop ? 'stop'
    : 'continue';

  return {
    ok: stopReason === 'max-tasks' || tasksDone > 0 || !hardStop,
    completed: tasksDone,
    results,
    stopReason,
    next,
    waitMs: Math.round(restAfterCallMs),
    blocked: lastWasGate,
    daily: { date: daily.date, counts: daily.counts },
    elapsedMs: Date.now() - t0,
    log,
    panelNow: finalPanel ? finalPanel.text.slice(0, 200) : null,
  };
}
