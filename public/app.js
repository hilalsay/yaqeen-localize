const FLAG_LABELS = {
  empty: 'Empty translation',
  glossary: 'Glossary term missing',
  numbers: 'Numbers or years differ',
  negation: 'Negation may be lost',
  length: 'Unusual length',
  english: 'English words left',
  marks: 'Honorific symbol lost',
  link: 'Link removed',
};

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...children) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of children) n.append(c);
  return n;
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.method && opts.method !== 'GET' ? { 'content-type': 'application/json' } : undefined,
    body: opts.method && opts.method !== 'GET' ? JSON.stringify(opts.body || {}) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const fmtTime = (s) => {
  if (s == null) return '';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

let project = null;
let pollTimer = null;
let lastActivity = 0;

// ---------- home ----------
async function showHome() {
  project = null;
  clearInterval(pollTimer);
  $('#review').hidden = true;
  $('#home').hidden = false;
  const list = await api('/api/projects');
  const ul = $('#projects');
  ul.replaceChildren();
  if (!list.length) ul.append(el('li', { className: 'muted', textContent: 'No projects yet.' }));
  for (const p of list) {
    const a = el('a', { href: `#p/${p.id}`, textContent: p.name });
    ul.append(el('li', {}, a, el('span', { className: 'muted', textContent: ` · ${p.approved}/${p.sentences} approved · ${p.createdAt.slice(0, 10)}` })));
  }
}

$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('#new-form').text.value = await f.text();
  if (!$('#new-form').name.value) $('#new-form').name.value = f.name.replace(/\.[^.]+$/, '');
});

$('#new-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#new-msg').textContent = 'Reading…';
  try {
    const r = await api('/api/projects', { method: 'POST', body: { name: f.name.value, reviewer: f.reviewer.value, text: f.text.value } });
    $('#new-msg').textContent = `${r.format}: ${r.cues} cues → ${r.sentences} sentences`;
    f.reset();
    location.hash = `p/${r.id}`;
  } catch (err) {
    $('#new-msg').textContent = err.message;
  }
});

// ---------- review ----------
async function showProject(id) {
  $('#home').hidden = true;
  $('#review').hidden = false;
  project = await api(`/api/projects/${id}`);
  $('#p-name').textContent = project.name;
  $('#dl-srt').href = `/api/projects/${id}/export.srt`;
  $('#dl-srt').hidden = !project.timed;
  $('#dl-txt').href = `/api/projects/${id}/export.txt`;
  $('#dl-report').href = `/api/projects/${id}/report.json`;
  renderRows();
  if (project.job?.running) watchJob();
  else showJobError(project.job);
}

function stats() {
  const s = project.sentences;
  const approved = s.filter((x) => x.status === 'approved').length;
  const flagged = s.filter((x) => x.flags?.length).length;
  const translated = s.filter((x) => x.machine != null).length;
  $('#stats').textContent = translated
    ? `${approved}/${s.length} approved · ${flagged} flagged`
    : `${s.length} sentences, not translated yet`;
  $('#translate').textContent = translated ? 'Translate again' : 'Translate';
}

function flagChips(flags) {
  const box = el('div', { className: 'flags' });
  for (const f of flags || []) {
    box.append(el('span', { className: `chip ${f.code}`, textContent: FLAG_LABELS[f.code] || f.code, title: f.detail || '' }));
  }
  return box;
}

function rowVisible(s) {
  const v = $('#filter').value;
  if (v === 'flagged') return s.flags?.length > 0;
  if (v === 'open') return s.status !== 'approved';
  return true;
}

function renderRows() {
  const tb = $('#rows');
  tb.replaceChildren();
  for (const s of project.sentences) {
    if (!rowVisible(s)) continue;
    tb.append(renderRow(s));
  }
  stats();
}

function renderRow(s) {
  const ta = el('textarea', { value: s.target || '', rows: 2, disabled: s.machine == null });
  ta.dataset.id = s.id;
  const approve = el('button', {
    className: s.status === 'approved' ? 'ok' : 'ghost',
    textContent: s.status === 'approved' ? 'Approved' : 'Approve',
    disabled: s.machine == null,
  });
  const note = el('input', { value: s.note || '', placeholder: 'Note', className: 'note' });
  const flagsCell = el('td', {}, flagChips(s.flags));
  const tr = el('tr', { className: `${s.flags?.length ? 'flagged' : ''} ${s.status === 'approved' ? 'approved' : ''}` },
    el('td', { className: 'muted', textContent: s.id }),
    el('td', { className: 'muted', textContent: fmtTime(s.start) }),
    el('td', { className: 'src', textContent: s.source }),
    el('td', {}, ta, note),
    flagsCell,
    el('td', {}, approve),
  );
  tr.dataset.id = s.id;

  const save = async (extra = {}) => {
    const updated = await api(`/api/projects/${project.id}/sentences/${s.id}`, {
      method: 'PATCH', body: { target: ta.value, note: note.value, ...extra },
    });
    Object.assign(s, updated);
    tr.replaceWith(renderRow(s));
    stats();
  };
  ta.addEventListener('change', () => save());
  note.addEventListener('change', () => save());
  approve.addEventListener('click', () => save({ status: s.status === 'approved' ? 'pending' : 'approved' }));
  ta.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      await save({ status: 'approved' });
      focusNext(s.id, () => true);
    }
    if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault();
      focusNext(s.id, (x) => x.flags?.length);
    }
  });
  return tr;
}

function focusNext(fromId, pred) {
  const next = project.sentences.find((x) => x.id > fromId && rowVisible(x) && pred(x));
  if (!next) return;
  const ta = document.querySelector(`textarea[data-id="${next.id}"]`);
  ta?.focus();
  ta?.scrollIntoView({ block: 'center' });
}

$('#filter').addEventListener('change', renderRows);

$('#translate').addEventListener('click', async () => {
  const done = project.sentences.filter((x) => x.status === 'approved').length;
  if (done && !confirmReplace(done)) return;
  try {
    await api(`/api/projects/${project.id}/translate`, { method: 'POST' });
    watchJob();
  } catch (e) {
    showJobError({ error: e.message });
  }
});

// No browser confirm() dialog: a second click within 5 s confirms.
let armedUntil = 0;
function confirmReplace(n) {
  if (Date.now() < armedUntil) return true;
  armedUntil = Date.now() + 5000;
  showJobError({ error: `${n} approved lines will be kept. Click again within 5 s to translate the other lines again.` });
  return false;
}

function showJobError(job) {
  const p = $('#job-msg');
  p.hidden = !job?.error;
  p.textContent = job?.error || '';
}

function watchJob() {
  const bar = $('#progress');
  bar.hidden = false;
  $('#translate').disabled = true;
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    const st = await api(`/api/projects/${project.id}/status`);
    bar.max = st.total || 1;
    bar.value = st.done || 0;
    $('#stats').textContent = `Translating… ${st.done || 0}/${st.total || '?'}`;
    if (!st.running) {
      clearInterval(pollTimer);
      bar.hidden = true;
      $('#translate').disabled = false;
      await showProject(project.id);
      showJobError(st);
    }
  }, 1500);
}

// ---------- review time (for the report) ----------
for (const ev of ['keydown', 'click', 'scroll']) document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true });
setInterval(() => {
  if (!project || document.hidden || Date.now() - lastActivity > 60000) return;
  api(`/api/projects/${project.id}/heartbeat`, { method: 'POST', body: { seconds: 30 } }).catch(() => {});
}, 30000);

// ---------- glossary ----------
let glossary = [];
function gRow(g = { source: '', target: '', aliases: [], note: '' }) {
  const del = el('button', { className: 'ghost', textContent: '✕', title: 'Remove' });
  const tr = el('tr', {},
    el('td', {}, el('input', { value: g.source, name: 'source' })),
    el('td', {}, el('input', { value: g.target, name: 'target' })),
    el('td', {}, el('input', { value: (g.aliases || []).join(', '), name: 'aliases' })),
    el('td', {}, el('input', { value: g.note || '', name: 'note' })),
    el('td', {}, del),
  );
  del.addEventListener('click', () => tr.remove());
  return tr;
}
$('#open-glossary').addEventListener('click', async () => {
  glossary = await api('/api/glossary');
  $('#g-rows').replaceChildren(...glossary.map(gRow));
  $('#glossary').showModal();
});
$('#g-add').addEventListener('click', () => $('#g-rows').append(gRow()));
$('#g-cancel').addEventListener('click', () => $('#glossary').close());
$('#g-save').addEventListener('click', async () => {
  const list = [...$('#g-rows').children].map((tr) => {
    const v = (n) => tr.querySelector(`[name=${n}]`).value;
    return { source: v('source'), target: v('target'), aliases: v('aliases').split(',').map((x) => x.trim()).filter(Boolean), note: v('note') };
  });
  glossary = await api('/api/glossary', { method: 'PUT', body: list });
  $('#glossary').close();
  if (project) {
    await api(`/api/projects/${project.id}/recheck`, { method: 'POST' });
    await showProject(project.id);
  }
});

// ---------- routing ----------
async function route() {
  const m = location.hash.match(/^#p\/([a-f0-9]{12})$/);
  try {
    if (m) await showProject(m[1]);
    else await showHome();
  } catch (e) {
    alertBox(e.message);
  }
}
function alertBox(msg) {
  showJobError({ error: msg });
}
window.addEventListener('hashchange', route);
$('#home-link').addEventListener('click', (e) => { e.preventDefault(); location.hash = ''; });

api('/api/config').then((c) => { $('#model').textContent = c.mock ? 'demo mode: no model' : `model: ${c.model} (local)`; });
route();
