// Turns reviewed sentences back into subtitle cues.
// Rules: at most 2 lines per cue, at most 42 characters per line,
// cues in time order and never overlapping.

export const MAX_LINE = 42;
export const MAX_LINES = 2;

function wrap(text, max = MAX_LINE) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Balanced two-line split looks better than a full first line and a short second one.
function balance(text) {
  if (text.length <= MAX_LINE) return [text];
  const words = text.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    if (a.length > MAX_LINE || b.length > MAX_LINE) continue;
    const score = Math.abs(a.length - b.length);
    if (!best || score < best.score) best = { score, lines: [a, b] };
  }
  return best ? best.lines : wrap(text);
}

// Splits one sentence into chunks that each fit in one cue.
export function chunkText(text) {
  const lines = wrap(text);
  const chunks = [];
  for (let i = 0; i < lines.length; i += MAX_LINES) chunks.push(lines.slice(i, i + MAX_LINES).join(' '));
  return chunks.map(balance);
}

export function buildCues(sentences) {
  const cues = [];
  for (const s of sentences) {
    const text = (s.target || '').trim();
    if (!text || s.start == null || s.end == null) continue;
    const chunks = chunkText(text);
    const total = chunks.reduce((n, c) => n + c.join(' ').length, 0);
    let t = s.start;
    for (const c of chunks) {
      const share = (s.end - s.start) * (c.join(' ').length / total);
      cues.push({ start: t, end: t + share, lines: c });
      t += share;
    }
  }
  // enforce order, no overlap, minimum length
  for (let i = 0; i < cues.length; i++) {
    if (i > 0 && cues[i].start < cues[i - 1].end) cues[i].start = cues[i - 1].end;
    if (cues[i].end - cues[i].start < 0.5) cues[i].end = cues[i].start + 0.5;
  }
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
  }
  return cues.filter((c) => c.end > c.start);
}

function fmt(sec) {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

export function toSrt(sentences) {
  return buildCues(sentences)
    .map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.lines.join('\n')}\n`)
    .join('\n');
}

export function toPlainText(sentences) {
  return sentences.map((s) => (s.target || '').trim()).filter(Boolean).join(' ');
}
