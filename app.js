const SCOPE = 'https://www.googleapis.com/auth/drive';
const INBOX = '1SibrTfuP4EFpgAWsQuH15kocxBBTGQLU';
const OUTBOX = '1Uy7ZEjI6115Q_Vfh8DoRGal4mcdJ29Vn';
const STATUS_NAME = 'jantem-status.json';
const STATUS_FALLBACK = 'https://raw.githubusercontent.com/baselcafka/montage/status/status.json';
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
  palette: 'brand', audio: 'normal', len: 90, asr: 'small', bg: '', parts: 1, speed: 1,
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
    speed: Number(state.speed) || 1,
    max_seconds: state.len,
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
  return out.length ? `<div class="stats">${out.join('')}</div>` : '';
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
  return `<div class="empty">
    <div class="e-ico">🎬</div>
    <b>لسه مفيش فيديو</b>
    <small>اضغط «ارفع فيديو» فوق واختار فيديو من موبايلك.<br>No videos yet — tap Upload and pick one.</small>
  </div>`;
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
  box.innerHTML = entry && (entry.files || []).length ? resultHtml(entry) : emptyHtml();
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
  state.job = job;
  setPill($('state'), $('state-txt'), job.state);
  setPill($('live'), $('live-txt'), job.state);
  $('job-card').hidden = !job.state || job.state === 'idle';
  $('job-name').textContent = job.name || '';
  renderSteps(job);
  let note = '';
  if (job.state === 'error') note = job.message || 'حصل خطأ أثناء المعالجة · Processing failed.';
  else if (job.warning === 'no_transcript') note = 'خلص من غير ترجمة: التفريغ فشل على الفيديو ده · Finished without subtitles.';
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
    try {
      const r = await fetch(STATUS_FALLBACK + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) job = await r.json();
    } catch (e) { /* offline */ }
  }
  if (job) renderJob(job);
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

function wire() {
  $('add').addEventListener('click', () => {
    if (!state.token) { pendingPick = true; connect(); return; }
    $('file').click();
  });
  $('file').onchange = onPick;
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
  seg('speed-chips', 'speed', 'speed', (v) => Number(v));
  seg('asr-chips', 'asr', 'asr');
  seg('len-chips', 'len', 'len', (v) => Number(v));
  const lenLabel = () => {
    const el = document.getElementById('len-val');
    if (el) el.textContent = state.len + 's';
  };
  lenLabel();
}

state.token = loadToken();
wire();
paintAuth();
refresh();
setInterval(refresh, 12000);
setInterval(tick, 1000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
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
