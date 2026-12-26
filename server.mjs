// Small local server: no dependencies, listens on 127.0.0.1 only.
import http from 'node:http';
import { readFile, writeFile, mkdir, readdir, copyFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAny } from './src/parse.mjs';
import { joinSentences } from './src/sentences.mjs';
import { translateAll, mockChat, DEFAULTS } from './src/translate.mjs';
import { checkTranslation } from './src/checks.mjs';
import { validateGlossary } from './src/glossary.mjs';
import { toSrt, toPlainText } from './src/srt.mjs';
import { buildReport } from './src/report.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PROJECTS = path.join(DATA, 'projects');
const GLOSSARY = path.join(DATA, 'glossary.json');
const PORT = Number(process.env.PORT || 5180);
const MOCK = process.env.TRANSLATOR === 'mock';
const MAX_BODY = 3 * 1024 * 1024;

await mkdir(PROJECTS, { recursive: true });
if (!existsSync(GLOSSARY)) await copyFile(path.join(ROOT, 'samples', 'glossary.json'), GLOSSARY);

const jobs = new Map(); // id -> { done, total, running, error }

async function writeJson(file, data) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const loadGlossary = () => readJson(GLOSSARY);

const validId = (id) => /^[a-f0-9]{12}$/.test(id);
const projectFile = (id) => path.join(PROJECTS, `${id}.json`);

async function loadProject(id) {
  if (!validId(id) || !existsSync(projectFile(id))) return null;
  return readJson(projectFile(id));
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'",
    ...extra,
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('File too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
  });
}

const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };

function safeName(name) {
  return String(name || 'subtitles').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'subtitles';
}

async function startTranslation(id) {
  const project = await loadProject(id);
  const glossary = await loadGlossary();
  const job = { done: 0, total: project.sentences.length, running: true, error: null };
  jobs.set(id, job);
  const t0 = Date.now();
  try {
    await translateAll(project.sentences, glossary, {
      chat: MOCK ? mockChat : undefined,
      onProgress: (d) => { job.done = d; },
    });
    project.translationSeconds = Math.round((Date.now() - t0) / 1000);
    project.model = MOCK ? 'mock (no translation)' : DEFAULTS.model;
    const errors = project.sentences.filter((s) => s.error).length;
    if (errors) job.error = `${errors} sentences failed: ${project.sentences.find((s) => s.error).error}`;
    await writeJson(projectFile(id), project);
  } catch (e) {
    job.error = String(e.message || e);
  } finally {
    job.running = false;
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // Other websites open in the browser must not be able to write to this local server.
  // Requiring a JSON content type forces a CORS preflight, which we never approve.
  if (req.method !== 'GET' && !(req.headers['content-type'] || '').startsWith('application/json')) {
    return send(res, 415, { error: 'Content-Type must be application/json' });
  }

  if (req.method === 'GET' && STATIC[p]) {
    const file = STATIC[p];
    return send(res, 200, await readFile(path.join(ROOT, 'public', file)), TYPES[file.split('.').pop()]);
  }

  if (p === '/api/config') {
    return send(res, 200, { model: MOCK ? 'mock' : DEFAULTS.model, mock: MOCK, target: DEFAULTS.targetLanguage });
  }

  if (p === '/api/glossary') {
    if (req.method === 'GET') return send(res, 200, await loadGlossary());
    if (req.method === 'PUT') {
      const list = validateGlossary(await readBody(req));
      await writeJson(GLOSSARY, list);
      return send(res, 200, list);
    }
  }

  if (p === '/api/projects' && req.method === 'GET') {
    const files = (await readdir(PROJECTS)).filter((f) => f.endsWith('.json'));
    const list = [];
    for (const f of files) {
      const pr = await readJson(path.join(PROJECTS, f));
      list.push({ id: pr.id, name: pr.name, sentences: pr.sentences.length, createdAt: pr.createdAt,
        approved: pr.sentences.filter((s) => s.status === 'approved').length });
    }
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return send(res, 200, list);
  }

  if (p === '/api/projects' && req.method === 'POST') {
    const body = await readBody(req);
    const text = String(body.text || '');
    if (!text.trim()) return send(res, 400, { error: 'Text is empty' });
    const { format, cues, timed } = parseAny(text);
    const sentences = joinSentences(cues).map((s) => ({ ...s, machine: null, target: '', status: 'new', flags: [], note: '' }));
    if (!sentences.length) return send(res, 400, { error: 'No sentences found' });
    const project = {
      id: randomBytes(6).toString('hex'),
      name: safeName(body.name),
      reviewer: String(body.reviewer || '').slice(0, 80),
      format, timed, sentences,
      createdAt: new Date().toISOString(),
      reviewSeconds: 0,
      model: null,
    };
    await writeJson(projectFile(project.id), project);
    return send(res, 201, { id: project.id, format, sentences: sentences.length, cues: cues.length });
  }

  const m = p.match(/^\/api\/projects\/([a-f0-9]{12})(?:\/(.*))?$/);
  if (m) {
    const [, id, rest = ''] = m;
    const project = await loadProject(id);
    if (!project) return send(res, 404, { error: 'Project not found' });

    if (rest === '' && req.method === 'GET') return send(res, 200, { ...project, job: jobs.get(id) || null });

    if (rest === 'translate' && req.method === 'POST') {
      if (jobs.get(id)?.running) return send(res, 409, { error: 'Translation already running' });
      startTranslation(id);
      return send(res, 202, { started: true });
    }

    if (rest === 'status') return send(res, 200, jobs.get(id) || { running: false });

    if (rest === 'heartbeat' && req.method === 'POST') {
      const { seconds } = await readBody(req);
      project.reviewSeconds += Math.min(60, Math.max(0, Number(seconds) || 0));
      await writeJson(projectFile(id), project);
      return send(res, 200, { reviewSeconds: project.reviewSeconds });
    }

    if (rest === 'recheck' && req.method === 'POST') {
      const glossary = await loadGlossary();
      for (const s of project.sentences) if (s.machine != null) s.flags = checkTranslation(s.source, s.target, glossary);
      await writeJson(projectFile(id), project);
      return send(res, 200, { ok: true });
    }

    const sm = rest.match(/^sentences\/(\d+)$/);
    if (sm && req.method === 'PATCH') {
      if (jobs.get(id)?.running) return send(res, 409, { error: 'Wait until translation finishes' });
      const s = project.sentences.find((x) => x.id === Number(sm[1]));
      if (!s) return send(res, 404, { error: 'Sentence not found' });
      const body = await readBody(req);
      if (typeof body.target === 'string') s.target = body.target.slice(0, 2000);
      if (typeof body.note === 'string') s.note = body.note.slice(0, 500);
      if (['approved', 'pending'].includes(body.status)) s.status = body.status;
      s.flags = checkTranslation(s.source, s.target, await loadGlossary());
      await writeJson(projectFile(id), project);
      return send(res, 200, s);
    }

    const base = `${project.name}.tr`;
    if (rest === 'export.srt') {
      if (!project.timed) return send(res, 400, { error: 'This text has no timestamps; download .txt instead' });
      return send(res, 200, '\uFEFF' + toSrt(project.sentences), 'application/x-subrip; charset=utf-8',
        { 'content-disposition': `attachment; filename="${base}.srt"` });
    }
    if (rest === 'export.txt') {
      return send(res, 200, toPlainText(project.sentences), 'text/plain; charset=utf-8',
        { 'content-disposition': `attachment; filename="${base}.txt"` });
    }
    if (rest === 'report.json') {
      return send(res, 200, JSON.stringify(buildReport(project, await loadGlossary()), null, 2), 'application/json; charset=utf-8',
        { 'content-disposition': `attachment; filename="${project.name}.report.json"` });
    }
    if (rest === 'report') return send(res, 200, buildReport(project, await loadGlossary()));
  }

  send(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => send(res, e.status || 500, { error: e.status ? e.message : 'Server error' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`yaqeen-localize: http://127.0.0.1:${PORT}`);
  console.log(MOCK ? 'TRANSLATOR=mock: no real translation.' : `Ollama: ${DEFAULTS.ollamaUrl} · model: ${DEFAULTS.model}`);
});
