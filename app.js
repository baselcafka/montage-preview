const SCOPE = 'https://www.googleapis.com/auth/drive';
// The OAuth client for this origin (baselcafka.github.io). It has to sit here in
// the open, because a static page has nowhere else to keep it. If it is ever
// empty the page says so out loud instead of leaving a dead button.
const CLIENT_ID = '928720161032-suebu2r353m8ickd35l5pgokij4icoue.apps.googleusercontent.com';
const INBOX = '1SibrTfuP4EFpgAWsQuH15kocxBBTGQLU';
const OUTBOX = '1Uy7ZEjI6115Q_Vfh8DoRGal4mcdJ29Vn';
const STATUS_NAME = 'jantem-status.json';
const STATUS_FALLBACK = 'https://raw.githubusercontent.com/baselcafka/montage/status/status.json';
const STATUS_API = 'https://api.github.com/repos/baselcafka/montage/contents/status.json?ref=status';
const TOKEN_KEY = 'jantem_token';

const STEPS = [
  ['download', 'تنزيل الفيديو', 'Download'],
  ['audio', 'تنقية الصوت', 'Audio'],
  ['background', 'تغيير الخلفية', 'Background'],
  ['transcript', 'فهم الكلام', 'Transcribe'],
  ['cuts', 'القص', 'Cut'],
  ['render', 'المونتاج والترجمة', 'Render'],
  ['upload', 'رفع الناتج', 'Upload'],
  ['done', 'خلص', 'Done'],
];

const $ = (id) => document.getElementById(id);
const state = {
  palette: 'brand', audio: 'normal', len: 90, asr: 'small', bg: '', parts: 1, speed: 1, format: 'vertical',
  busy: false, token: null, job: null,
};
let tokenClient = null;
let pendingPick = false;

/* ---- auth: Google Identity Services token popup (no redirect URI) ---- */
function loadToken() {
  try {
    const j = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (j && j.token && j.exp > Date.now() + 60000) return j.token;
  } catch (e) { /* ignore */ }
  return null;
}
function saveToken(r) {
  state.token = r.access_token;
  try {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify({
      token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000,
    }));
  } catch (e) { /* ignore */ }
}
function clearToken() {
  state.token = null;
  try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
  paintAuth();
}
function notice(msg) {
  const h = $('auth-hint');
  if (h) h.textContent = msg;
}
function connect() {
  if (!CLIENT_ID) {
    notice('إعدادات الربط ناقصة · Sign-in is not configured on this page');
    return;
  }
  if (!tokenClient && window.google && google.accounts && google.accounts.oauth2) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      ux_mode: 'popup',
      callback: (r) => {
        if (!r || !r.access_token) { notice('الربط ما كملش · Sign-in did not finish'); return; }
        saveToken(r);
        paintAuth();
        refresh();
        if (pendingPick) { pendingPick = false; $('file').click(); }
      },
      error_callback: (e) => {
        pendingPick = false;
        notice('الربط ما كملش · Sign-in did not finish' + (e && e.type ? ' (' + e.type + ')' : ''));
      },
    });
  }
  if (!tokenClient) { notice('مكتبة جوجل ما نزلتش · Google sign-in did not load'); return; }
  tokenClient.requestAccessToken();
}
function paintAuth() {
  const on = !!state.token;
  $('add-ar').textContent = on ? 'ارفع فيديو' : 'اربط درايف';
  $('add-en').textContent = on ? 'Upload a video' : 'Connect Drive';
  $('auth-hint').textContent = on
    ? 'بيقص السكوت، بينضّف الصوت، ويحط ترجمة عربي — كله لوحده.'
    : 'مرة واحدة بس: توصل درايف، وبعدها كل رفعة بتشتغل لوحدها.';
  const f = $('file');
  f.disabled = !on;
  f.style.pointerEvents = on ? 'auto' : 'none';
  paintSteps();
}

/* ---------------- options ---------------- */
function options() {
  return {
    mode: 'short',
    cut: true,
    fillers: $('o-fillers').checked,
    clean: $('o-clean').checked,
    captions: true,
    palette: state.palette,
    motion: $('o-motion') ? $('o-motion').checked : true,
    audio_strength: state.audio,
    asr: state.asr,
    bg: state.bg,
    reframe: $('o-reframe').checked,
    parts: Number(state.parts) || 1,
    stabilise: $('o-stab').checked,
    music: $('o-music').checked,
    translate: $('o-translate').checked,
    flash: $('o-flash') ? $('o-flash').checked : false,
    popout: $('o-popout') ? $('o-popout').checked : false,
    ramp: $('o-ramp') ? $('o-ramp').checked : false,
    broll: $('o-broll') ? $('o-broll').checked : false,
    broll_q: $('o-broll-q') ? $('o-broll-q').value.trim() : '',
    sfx: $('o-sfx') ? $('o-sfx').checked : false,
    speed: Number(state.speed) || 1,
    max_seconds: state.len,
    format: state.format,
    thumb_text: $('o-thumb').value.trim(),
  };
}

/* ---------------- ui ---------------- */
const PILL = {
  idle: ['idle', 'جاهز · Ready'],
  processing: ['run', 'شغال · Working'],
  done: ['done', 'خلص · Done'],
  error: ['error', 'مشكلة · Error'],
};
function setPill(el, txtEl, s) {
  const [cls, label] = PILL[s] || PILL.idle;
  el.className = 'live ' + cls;
  txtEl.textContent = label;
}
function ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 90) return 'دلوقتي · now';
  if (s < 3600) return `من ${Math.round(s / 60)} دقيقة`;
  if (s < 86400) return `من ${Math.round(s / 3600)} ساعة`;
  return `من ${Math.round(s / 86400)} يوم`;
}
function mmss(secs) {
  const m = Math.floor(secs / 60);
  return `${m}:${String(secs % 60).padStart(2, '0')}`;
}
function renderSteps(job) {
  const idx = STEPS.findIndex(([k]) => k === (job.stage || ''));
  const done = job.state === 'done';
  const cur = done ? STEPS.length - 1 : Math.max(0, idx);
  $('stage-ar').textContent = done ? 'الفيديو جاهز' : STEPS[cur][1];
  $('stage-en').textContent = done ? 'READY' : STEPS[cur][2].toUpperCase();
  $('stage-count').textContent = done ? ''
    : `الخطوة ${cur + 1} من ${STEPS.length} · step ${cur + 1} of ${STEPS.length}`;
  $('stage-rail').innerHTML = STEPS.map((_, i) => {
    const cls = done || i < cur ? 'done' : i === cur ? 'on' : '';
    return `<i class="${cls}"></i>`;
  }).join('');
}
function statChips(entry) {
  const out = [];
  const c = entry.cuts || {};
  if (Math.round(c.removed_seconds || 0) > 0) out.push(`<span class="stat">اتشال <b>${Math.round(c.removed_seconds)}</b>ث</span>`);
  if (entry.captions) out.push(`<span class="stat">ترجمة <b>${entry.captions}</b></span>`);
  if (entry.elapsed) out.push(`<span class="stat"><b>${Math.round(entry.elapsed)}</b>ث معالجة</span>`);
  if (entry.frame) out.push(`<span class="stat"><b>${entry.frame.width}×${entry.frame.height}</b></span>`);
  // the transcript is Arabic by default; say so when whisper heard another language
  const lang = entry.language && entry.language.code;
  if (lang && lang !== 'ar') {
    const names = { en: 'إنجليزي', ru: 'روسي', fr: 'فرنسي', es: 'إسباني', de: 'ألماني',
      tr: 'تركي', hi: 'هندي', ko: 'كوري', ja: 'ياباني', it: 'إيطالي', pt: 'برتغالي' };
    out.push(`<span class="stat">الترجمة <b>${names[lang] || lang}</b> · ${String(lang).toUpperCase()}</span>`);
  }
  const cred = entry.broll && entry.broll.credit
    ? `<p class="hint">صورة القطع: ${entry.broll.credit}</p>` : '';
  return (out.length ? `<div class="stats">${out.join('')}</div>` : '') + cred;
}
function resultHtml(entry) {
  const vs = (entry.files || []).filter((f) => f.kind === 'video');
  const t = (entry.files || []).find((f) => f.kind === 'thumb');
  if (!vs.length) return '';
  const head = `
    <div class="preview noimg" id="pv">
      <img id="pv-img" alt="آخر فريم من الفيديو" hidden>
      <span class="badge">جاهز · Ready</span>
    </div>`;
  if (vs.length === 1) {
    const v = vs[0];
    const dl = `https://drive.google.com/uc?export=download&id=${v.id}`;
    return `${head}
    <a class="dl" href="${dl}" target="_blank" rel="noopener">⤓ حمّل الفيديو · Download</a>
    <div class="sub-links">
      <a href="https://drive.google.com/file/d/${v.id}/view" target="_blank" rel="noopener">شوفه في درايف</a>
      ${t ? `<a href="https://drive.google.com/file/d/${t.id}/view" target="_blank" rel="noopener">الثمبنيل</a>` : ''}
    </div>
    ${statChips(entry)}
    <p class="hint">${ago(entry.finished)}</p>`;
  }
  const rows = vs.map((v, i) => {
    const label = (v.name || '').replace(/\s*-\s*cut\.mp4$/i, '') || `مقطع ${i + 1}`;
    return `<div class="short-row">
      <img class="s-thumb" data-id="${v.id}" alt="" hidden>
      <span class="s-name"><b>${i + 1}</b> ${label}</span>
      <span class="s-links">
        <a href="https://drive.google.com/uc?export=download&id=${v.id}" target="_blank" rel="noopener">حمّل</a>
        <a href="https://drive.google.com/file/d/${v.id}/view" target="_blank" rel="noopener">شوف</a>
      </span>
    </div>`;
  }).join('');
  return `${head}
    <p class="hint">${vs.length} مقاطع جاهزة · ${vs.length} shorts ready</p>
    <div class="shorts">${rows}</div>
    ${statChips(entry)}
    <p class="hint">${ago(entry.finished)}</p>`;
}
function emptyHtml() {
  // Say what the step he is actually on looks like, not a button that is not there.
  if (!state.token) {
    return `<div class="empty">
    <div class="e-ico">&#128279;</div>
    <b>الخطوة الأولى: اربط درايف</b>
    <small>اضغط «اربط درايف» فوق، ووافق على حسابك مرة واحدة بس.<br>Step 1 — tap Connect Drive above and allow it once.</small>
  </div>`;
  }
  return `<div class="empty">
    <div class="e-ico">&#127916;</div>
    <b>مفيش فيديو لسه</b>
    <small>اضغط «ارفع فيديو» فوق واختار فيديو من موبايلك.<br>Step 2 — tap Upload a video above and pick one.</small>
  </div>`;
}

function paintSteps() {
  const box = document.getElementById('steps');
  if (!box) return;
  const connected = !!state.token;
  const busy = !!(state.job && state.job.state && state.job.state !== 'idle');
  const cur = !connected ? 1 : (busy ? 3 : 2);
  [...box.querySelectorAll('li')].forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('on', n === cur);
    li.classList.toggle('done', n < cur);
  });
}

async function driveThumb(id, w) {
  try {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=thumbnailLink`,
      { headers: { Authorization: 'Bearer ' + state.token } });
    if (!r.ok) return '';
    const j = await r.json();
    if (!j.thumbnailLink) return '';
    return j.thumbnailLink.replace(/=s\d+(-\w+)?$/, `=s${w || 480}`);
  } catch (e) { return ''; }
}
async function hydrateThumbs() {
  const imgs = [...document.querySelectorAll('img.s-thumb')];
  for (const img of imgs) {
    const id = img.dataset.id;
    if (!id) continue;
    const url = await driveThumb(id, 160);
    if (!url) continue;
    img.onload = () => { img.hidden = false; };
    img.src = url;
  }
}
async function loadPreview(file) {
  const thumbId = file && (file.kind === 'thumb' ? file.id : null);
  if (!thumbId && file && file.kind === 'video') {
    const box = document.getElementById('pv');
    const img = document.getElementById('pv-img');
    if (!box || !img) return;
    const url = await driveThumb(file.id, 720);
    if (!url) return;
    img.onload = () => { img.hidden = false; box.classList.remove('noimg'); };
    img.src = url;
    return;
  }
  const thumbIdOld = thumbId;
  const box = document.getElementById('pv');
  const img = document.getElementById('pv-img');
  if (!box || !img || !state.token) return;
  try {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${thumbIdOld}?alt=media`,
      { headers: { Authorization: 'Bearer ' + state.token } });
    if (!r.ok) return;
    const blob = await r.blob();
    img.onload = () => { img.hidden = false; box.classList.remove('noimg'); };
    img.src = URL.createObjectURL(blob);
  } catch (e) { /* keep the placeholder */ }
}

function renderResult(job) {
  const box = $('result');
  const entry = job.last || (job.state === 'done' && job.files ? job : null);
  if (!entry && job.state === 'processing') {
    // the public status carries no file names or links, so a running job shows
    // a neutral line instead of claiming there is nothing yet
    box.innerHTML = `<div class="empty">
    <div class="e-ico">⏳</div>
    <b>شغال على الفيديو</b>
    <small>النتيجة بتظهر هنا لما تخلص.<br>Working on your video — the result shows up here when it is done.</small>
  </div>`;
  } else {
    box.innerHTML = entry && (entry.files || []).length ? resultHtml(entry) : emptyHtml();
  }
  if (entry && (entry.files || []).length) {
    const t = (entry.files || []).find((f) => f.kind === 'thumb') ||
              (entry.files || []).find((f) => f.kind === 'video');
    if (t) loadPreview(t);
    hydrateThumbs();
  }
  const past = (job.history || []).filter((h) => h && h.finished &&
    !(entry && h.finished === entry.finished));
  const card = $('history-card');
  if (past.length) {
    card.hidden = false;
    $('history').innerHTML = past.slice(0, 6).map((h) => {
      const link = (h.files || []).find((f) => f.kind === 'video');
      const name = (h.name || '').replace(/\.(mp4|mov|mkv|webm|m4v)$/i, '');
      return `<div class="hitem">${link
        ? `<a href="https://drive.google.com/file/d/${link.id}/view" target="_blank" rel="noopener">${name}</a>`
        : name}<span class="note">${ago(h.finished)}</span></div>`;
    }).join('');
  } else {
    card.hidden = true;
  }
}
function renderJob(job) {
  paintSteps();
  if (!job || job.source !== 'inbox') {
    // Only a job that came out of his own inbox is his. A test run writes its
    // own status file, and anything without a source is treated as a test, so
    // his page shows the empty state instead of someone else's video.
    job = { state: 'idle' };
  }
  state.job = job;
  setPill($('state'), $('state-txt'), job.state);
  setPill($('live'), $('live-txt'), job.state);
  $('job-card').hidden = !job.state || job.state === 'idle';
  $('job-name').textContent = job.name || '';
  renderSteps(job);
  let note = '';
  if (job.state === 'error') note = job.message || 'حصل خطأ أثناء المعالجة · Processing failed.';
  else if (job.warning === 'no_transcript') note = 'خلص من غير ترجمة: التفريغ فشل على الفيديو ده · Finished without subtitles.';
  else if (job.warning === 'no_captions') {
    const q = (job.quiet_parts || []).filter(Boolean);
    note = (q.length ? `الأجزاء ${q.join('، ')} من غير ترجمة: مفيش كلام واضح فيها · ` : 'من غير ترجمة: مفيش كلام واضح · ')
      + 'No clear speech there, so those parts have no subtitles.';
  }
  else if (job.warning === 'shaky_transcript') note = 'الترجمة تقريبية في الفيديو ده: الصوت مش واضح · Rough transcript: the audio was not clear.';
  else if (job.warning === 'long_video') note = 'الفيديو طويل، والشورت ده أحسن جزء منه · Long video: this short is the best stretch of it.';
  else if (job.state === 'processing') note = 'الشغل بيكمل لوحده حتى لو قفلت الصفحة · Safe to close this page.';
  $('job-note').textContent = note;
  renderResult(job);
  tick();
}
function tick() {
  const job = state.job;
  const el = $('elapsed');
  if (!job || !job.started || job.state !== 'processing') { el.textContent = ''; return; }
  el.textContent = mmss(Math.max(0, Math.floor(Date.now() / 1000 - job.started)));
}

/* ---------------- status ---------------- */
async function driveStatus(token) {
  const q = encodeURIComponent(`name = '${STATUS_NAME}' and '${OUTBOX}' in parents and trashed = false`);
  const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&pageSize=1`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) throw new Error('token');
  if (!r.ok) return null;
  const f = ((await r.json()).files || [])[0];
  if (!f) return null;
  const c = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!c.ok) return null;
  return c.json();
}
async function refresh() {
  let job = null;
  if (state.token) {
    try { job = await driveStatus(state.token); }
    catch (e) { if (e && e.message === 'token') clearToken(); }
  }
  if (!job) {
    // The raw file sits behind a CDN that can serve a copy minutes old, and a
    // stale copy is exactly how his page would show a video that is not his.
    // The contents API is never cached, so ask it first and fall back to raw.
    try {
      const a = await fetch(STATUS_API + '?t=' + Date.now(), { cache: 'no-store' });
      if (a.ok) {
        const j = await a.json();
        const txt = atob((j.content || '').replace(/\s/g, ''));
        const bytes = Uint8Array.from(txt, (ch) => ch.charCodeAt(0));
        job = JSON.parse(new TextDecoder().decode(bytes));
      }
    } catch (e) { /* fall through to the raw file */ }
  }
  if (!job) {
    try {
      const r = await fetch(STATUS_FALLBACK + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) job = await r.json();
    } catch (e) { /* offline */ }
  }
  if (job) renderJob(job);
  paintSteps();
}

/* ---------------- upload ---------------- */
async function uploadFile(file, token, opts) {
  const meta = {
    name: file.name, parents: [INBOX],
    description: 'jantem:' + JSON.stringify(opts),
    appProperties: { jantem_state: 'new' },
  };
  const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(meta),
  });
  if (init.status === 401) throw new Error('token');
  if (!init.ok) throw new Error('init ' + init.status);
  const location = init.headers.get('Location');
  if (!location) throw new Error('no-session');
  const chunk = 8 * 1024 * 1024;
  let sent = 0;
  while (sent < file.size) {
    const end = Math.min(sent + chunk, file.size);
    const res = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${sent}-${end - 1}/${file.size}` },
      body: file.slice(sent, end),
    });
    if (res.status === 401) throw new Error('token');
    if (!res.ok && res.status !== 308) throw new Error('chunk ' + res.status);
    sent = end;
    const pct = Math.round((sent / file.size) * 100);
    $('up-fill').style.width = pct + '%';
    $('up-pct').textContent = pct + '%';
  }
  return true;
}

async function onPick(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file || state.busy) return;
  if (!state.token) { paintAuth(); return; }
  state.busy = true;
  $('add').disabled = true;
  $('up-wrap').classList.remove('hidden');
  $('up-name').textContent = file.name;
  $('up-pct').textContent = '0%';
  $('up-fill').style.width = '0%';
  $('up-note').textContent = '';
  try {
    await uploadFile(file, state.token, options());
    $('up-note').textContent = 'اترفع ✓ المعالجة بتبدأ لوحدها · Uploaded, processing starts on its own.';
    setTimeout(refresh, 2500);
  } catch (e) {
    if (e && e.message === 'token') {
      clearToken();
      $('up-note').textContent = 'الجلسة خلصت، اربط درايف تاني · Session expired, reconnect.';
    } else {
      $('up-note').textContent = 'الرفع مكملش · Upload failed. جرب تاني، أو ارفعه من تطبيق درايف في «جانتم - داخل».';
    }
  } finally {
    state.busy = false;
    $('add').disabled = false;
    ev.target.value = '';
  }
}

/* ---------------- wiring ---------------- */
function seg(id, attr, key, cast) {
  const box = $(id);
  if (!box) return;
  const conv = cast || ((v) => v);
  const chips = Array.from(box.querySelectorAll(`[data-${attr}]`));
  let cur = chips.find((c) => String(conv(c.dataset[attr])) === String(state[key]));
  if (!cur && chips.length) {
    cur = chips[0];
    state[key] = conv(chips[0].dataset[attr]);
  }
  chips.forEach((c) => c.classList.toggle('on', c === cur));
  box.addEventListener('click', (e) => {
    const b = e.target.closest(`[data-${attr}]`);
    if (!b) return;
    state[key] = conv(b.dataset[attr]);
    chips.forEach((c) => c.classList.toggle('on', c === b));
    if (key === 'len') {
      const el = document.getElementById('len-val');
      if (el) el.textContent = state.len + 's';
    }
  });
}


/* ---------------- one-line command box ---------------- */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function normCmd(s) {
  let t = String(s || '').toLowerCase().replace(/\u0640/g, '');
  t = t.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
  t = t.replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  return t;
}
function clickSeg(boxId, attr, val) {
  const box = document.getElementById(boxId);
  if (!box) return false;
  const chip = Array.from(box.querySelectorAll('[data-' + attr + ']'))
    .find((c) => String(c.dataset[attr]) === String(val));
  if (!chip) return false;
  chip.click();
  return true;
}
function setSwitch(id, want) {
  const el = $(id);
  if (!el || el.checked === want) return false;
  el.checked = want;
  return true;
}
function parseCommand(text) {
  const t = normCmd(text);
  const did = [];
  const noMusic = /بدون موسيق|من غير موسيق|no music/.test(t);
  if (/موسيق|مزيك|music|ايقاع|beat/.test(t)) {
    if (noMusic) { if (setSwitch('o-music', false)) did.push('بدون موسيقى · no music'); }
    else if (setSwitch('o-music', true)) did.push('موسيقى · music');
  }
  if (/ترجم|انجليزي|english|translate/.test(t)) {
    if (setSwitch('o-translate', true)) did.push('سطر إنجليزي · English line');
  }
  if (/ثبت|ثبات|اهتزاز|stabil/.test(t)) {
    if (setSwitch('o-stab', true)) did.push('تثبيت · stabilise');
  }
  if (/زوم|zoom|وجه|رفريم|reframe/.test(t)) {
    if (setSwitch('o-reframe', true)) did.push('متابعة الوجه · face follow');
  }
  if (/بيكسل|مربعات|pixel/.test(t)) {
    if (clickSeg('bg-chips', 'bg', 'pixel')) did.push('خلفية مربعات · pixel bg');
  } else if (/بلور|blur|خلفيه/.test(t)) {
    if (clickSeg('bg-chips', 'bg', 'blur')) did.push('خلفية مموّهة · blur bg');
  }
  if (/متدرج|رامب|ramp/.test(t)) {
    if (setSwitch('o-ramp', true)) did.push('تسريع متدرج · speed ramp');
  }
  if (/بوب|pop ?out|popout|كارت|card/.test(t)) {
    if (setSwitch('o-popout', true)) did.push('بوب أوت · pop out');
  }
  if (/وميض|فلاش|flash/.test(t)) {
    if (setSwitch('o-flash', true)) did.push('وميض عند القطع · flash');
  }
  if (/امم|filler|تمتمه/.test(t)) {
    if (setSwitch('o-fillers', true)) did.push('الكلام المحشو · fillers');
  }
  if (/مؤثر|ووش|whoosh|sfx|sound effect/.test(t)) {
    if (setSwitch('o-sfx', true)) did.push('مؤثر على القطع · sound on cuts');
  }
  if (/تنقيه|صوت|audio|clean/.test(t) && !/بدون صوت|no audio/.test(t) && !/مؤثر|ووش|whoosh|sfx/.test(t)) {
    if (clickSeg('audio-chips', 'audio', 'strong')) did.push('تنقية الصوت · clean audio');
  }
  if (/اسرع|faster|سرعه|speed|سريع/.test(t) && !/متدرج|رامب|ramp/.test(t)) {
    const m = t.match(/(1\.25|1\.5)/);
    const sp = m ? m[1] : '1.5';
    if (clickSeg('speed-chips', 'speed', sp)) did.push('سرعة ' + sp + '× · speed');
  }
  const partsM = t.match(/(\d+)\s*(ريل|مقاطع|مقطع|short|part|جزء)/) ||
                 t.match(/(?:ريلز|reels|shorts)\D{0,8}(\d+)(?!\.\d)/);
  if (partsM) {
    if (clickSeg('parts-chips', 'parts', partsM[1])) did.push(partsM[1] + ' مقاطع · ' + partsM[1] + ' shorts');
  } else if (/ريلز|reels|shorts/.test(t)) {
    if (clickSeg('parts-chips', 'parts', '3')) did.push('٣ مقاطع · 3 shorts');
  }
  const lenM = t.match(/(\d+)\s*(ثانيه|ثواني|sec|s\b|دقيقه|minute|min)/);
  if (lenM) {
    let secs = Number(lenM[1]);
    if (/دقيق|min/.test(lenM[2])) secs *= 60;
    const opts = [30, 60, 90];
    const pick = opts.find((v) => v >= secs) || 90;
    if (clickSeg('len-chips', 'len', pick)) did.push(pick + ' ثانية · ' + pick + 's');
  }
  if (/سكات|صمت|silence|قص ذكي|smart cut/.test(t)) {
    if (setSwitch('o-cut', true)) did.push('قص السكوت · smart cut');
  }
  const bM = t.match(/(?:برول|b-?roll|كليب|cutaway)(?:\s*[:：]\s*|\s+)(.+)?/);
  if (bM) {
    if (setSwitch('o-broll', true)) did.push('صورة عند القطع · b-roll');
    const q = (bM[1] || '').trim();
    if (q) {
      const el = $('o-broll-q');
      if (el) { el.value = q.slice(0, 60); did.push('الصورة: ' + el.value); }
    }
  }
  return did;
}
const PRESETS = {
  reels: { parts: '3', len: '30', speed: '1.25', flash: true, music: true, translate: false, ramp: false },
  story: { parts: '1', len: '60', speed: '1', flash: false, music: true, translate: true, ramp: false },
  pop: { parts: '1', len: '30', speed: '1', popout: true, music: true, ramp: false },
  pixel: { parts: '1', len: '30', speed: '1', bg: 'pixel', ramp: false },
};
function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return [];
  const done = [];
  if (p.parts) { clickSeg('parts-chips', 'parts', p.parts); done.push(p.parts + ' shorts'); }
  if (p.len) { clickSeg('len-chips', 'len', p.len); done.push(p.len + 's'); }
  if (p.speed) { clickSeg('speed-chips', 'speed', p.speed); done.push(p.speed + 'x'); }
  if (p.bg) { clickSeg('bg-chips', 'bg', p.bg); done.push(p.bg); }
  if (p.flash !== undefined) setSwitch('o-flash', p.flash);
  if (p.music !== undefined) setSwitch('o-music', p.music);
  if (p.translate !== undefined) setSwitch('o-translate', p.translate);
  if (p.popout !== undefined) setSwitch('o-popout', p.popout);
  if (p.ramp !== undefined) setSwitch('o-ramp', p.ramp);
  return done;
}
function wireTemplates() {
  const box = $('tmpl-chips');
  if (!box) return;
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tmpl]');
    if (!b) return;
    const done = applyPreset(b.dataset.tmpl);
    const out = $('cmd-out');
    if (out) {
      out.hidden = false;
      out.innerHTML = 'القالب اتظبط: <b>' + done.join(' · ') + '</b>';
    }
    const opts = $('opts');
    if (opts && opts.classList.contains('hidden')) {
      const tgl = $('opts-toggle');
      if (tgl) tgl.click();
    }
  });
}
function wireCommand() {
  const input = $('cmd-in');
  const go = $('cmd-go');
  const out = $('cmd-out');
  if (!input || !go || !out) return;
  const run = () => {
    const text = input.value.trim();
    if (!text) return;
    const did = parseCommand(text);
    out.hidden = false;
    if (did.length) {
      out.innerHTML = 'فهمت: <b>' + did.join(' · ') + '</b>';
      const opts = $('opts');
      if (opts && opts.classList.contains('hidden')) {
        const tgl = $('opts-toggle');
        if (tgl) tgl.click();
      }
    } else {
      out.innerHTML = 'مش فاهم الجملة دي. جرّب مثلًا: «موسيقى و٣٠ ثانية و٣ مقاطع» · try: "music, 30 seconds, 3 shorts"';
    }
  };
  go.addEventListener('click', run);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
}

function wire() {
  const bq = $('o-broll-q');
  if (bq) {
    // typing a subject is the intent: turn the cutaway on for them
    bq.addEventListener('input', () => {
      if (bq.value.trim()) setSwitch('o-broll', true);
    });
  }
  $('add').addEventListener('click', () => {
    if (!state.token) { pendingPick = true; connect(); return; }
    $('file').click();
  });
  $('file').onchange = onPick;
  wireCommand();
  wireTemplates();
  $('refresh').onclick = refresh;
  $('opts-toggle').onclick = () => {
    const o = $('opts');
    const hidden = o.classList.toggle('hidden');
    $('opts-arrow').classList.toggle('up', !hidden);
  };
  seg('palette-chips', 'palette', 'palette');
  seg('style-chips', 'style', 'style');
  seg('audio-chips', 'audio', 'audio');
  seg('bg-chips', 'bg', 'bg');
  seg('parts-chips', 'parts', 'parts', (v) => Number(v));
  seg('format-chips', 'format', 'format');
  seg('speed-chips', 'speed', 'speed', (v) => Number(v));
  seg('asr-chips', 'asr', 'asr');
  seg('len-chips', 'len', 'len', (v) => Number(v));
  const lenLabel = () => {
    const el = document.getElementById('len-val');
    if (el) el.textContent = state.len + 's';
  };
  lenLabel();
}

const BUILD = '60';
function showStaleBanner() {
  if (document.getElementById('stale-bar')) return;
  const d = document.createElement('div');
  d.id = 'stale-bar';
  d.setAttribute('role', 'status');
  d.innerHTML = '<span><b>نسخة جديدة</b> · New version ready</span>' +
    '<a id="stale-reload" href="#">حدّث · Reload</a>';
  d.style.cssText = 'position:sticky;top:0;z-index:99;display:flex;flex-wrap:wrap;gap:10px;' +
    'align-items:center;justify-content:center;min-height:44px;padding:10px 14px;' +
    'font:600 13px/1.4 system-ui,-apple-system,sans-serif;background:#efcf74;color:#171204;';
  const a = d.querySelector('#stale-reload');
  a.style.cssText = 'min-height:44px;display:inline-flex;align-items:center;padding:0 12px;' +
    'border-radius:10px;background:#171204;color:#efcf74;text-decoration:none;font-weight:700;';
  a.onclick = (e) => { e.preventDefault(); location.reload(); };
  document.body.prepend(d);
}

async function checkBuild() {
  // A tab can be running a script from before a deploy. Say so where he can see
  // it instead of reloading under him, and never blank a page that still works.
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return true;
    const v = await r.json();
    if (!v || !v.build) return true;
    if (String(v.build) === BUILD) return true;
    showStaleBanner();
    return true;
  } catch (e) { return true; }
}

state.token = loadToken();
wire();
paintAuth();
checkBuild().then((fresh) => {
  if (fresh) { refresh(); setInterval(refresh, 12000); }
  else { renderJob({ state: 'idle' }); }
});
setInterval(tick, 1000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    if (reg.waiting) showStaleBanner();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showStaleBanner();
      });
    });
    reg.update().catch(() => {});
  }).catch(() => {});
}
let deferred = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferred = e; $('install').hidden = false;
});
$('install').onclick = async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
  $('install').hidden = true;
};
