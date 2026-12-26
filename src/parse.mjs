// Reads subtitle / transcript text into cues: { start, end, text } (seconds).
// Supported: SRT, WebVTT, Yaqeen-style transcripts ("**[1:25]** text" or "[1:25] text"), plain text.

const TS_SRT = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function hmsToSec(h, m, s, ms = '0') {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
}

function parseTimeLine(line) {
  const parts = line.split('-->');
  if (parts.length !== 2) return null;
  const a = parseClock(parts[0].trim());
  const b = parseClock(parts[1].trim().split(/\s+/)[0]);
  if (a == null || b == null) return null;
  return { start: a, end: b };
}

// "00:01:02,500", "01:02.500" (VTT short form)
function parseClock(str) {
  let m = str.match(TS_SRT);
  if (m) return hmsToSec(m[1], m[2], m[3], m[4]);
  m = str.match(/^(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (m) return hmsToSec(0, m[1], m[2], m[3]);
  return null;
}

function cleanCueText(t) {
  return t
    .replace(/<[^>]+>/g, '') // VTT/SRT tags like <i>, <c.color>
    .replace(/\{\\[^}]*\}/g, '') // ASS-style tags sometimes left in SRT
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSrtOrVtt(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i === -1) continue;
    const time = parseTimeLine(lines[i]);
    if (!time) continue;
    const body = cleanCueText(lines.slice(i + 1).join(' '));
    if (body) cues.push({ ...time, text: body });
  }
  return cues;
}

// "**[1:25]** text", "[1:02:03] text"
const YAQEEN_LINE = /^\s*\**\s*\[(\d{1,2}(?::\d{2}){1,2})\]\s*\**\s*(.*)$/;

function clockToSec(c) {
  const p = c.split(':').map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
}

export function parseTimestampedTranscript(raw, { lastCueSeconds = 15 } = {}) {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const cues = [];
  for (const line of lines) {
    const m = line.match(YAQEEN_LINE);
    if (m) {
      cues.push({ start: clockToSec(m[1]), end: null, text: m[2].trim() });
    } else if (cues.length && line.trim() && !line.startsWith('#')) {
      // continuation line of the previous marker
      cues[cues.length - 1].text += ' ' + line.trim();
    }
  }
  for (let i = 0; i < cues.length; i++) {
    cues[i].text = cleanCueText(cues[i].text);
    cues[i].end = i + 1 < cues.length ? cues[i + 1].start : cues[i].start + lastCueSeconds;
  }
  return cues.filter((c) => c.text && c.end > c.start);
}

export function parsePlain(raw) {
  const t = cleanCueText(raw);
  return t ? [{ start: null, end: null, text: t }] : [];
}

export function detectFormat(raw) {
  if (/^\uFEFF?WEBVTT/.test(raw)) return 'vtt';
  if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(raw)) return 'srt';
  const markers = raw.split('\n').filter((l) => YAQEEN_LINE.test(l)).length;
  if (markers >= 2) return 'timestamped';
  return 'plain';
}

export function parseAny(raw) {
  const format = detectFormat(raw);
  let cues;
  if (format === 'vtt' || format === 'srt') cues = parseSrtOrVtt(raw);
  else if (format === 'timestamped') cues = parseTimestampedTranscript(raw);
  else cues = parsePlain(raw);
  return { format, cues, timed: format !== 'plain' };
}
