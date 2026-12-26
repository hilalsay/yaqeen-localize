// Joins subtitle cues (which break in the middle of sentences) into whole sentences.
// Each sentence keeps an estimated start/end time, interpolated by character position
// inside the cues it came from. Translating whole sentences gives much better results
// than translating broken subtitle lines one by one.

const ABBREVIATIONS = [
  'dr', 'mr', 'mrs', 'ms', 'prof', 'st', 'sr', 'jr', 'vs', 'etc', 'e.g', 'i.e', 'cf', 'no', 'vol', 'ch', 'ca', 'c',
];

function isAbbreviation(textBefore) {
  const m = textBefore.match(/([A-Za-z.]+)\.$/);
  if (!m) return false;
  const word = m[1].toLowerCase();
  if (ABBREVIATIONS.includes(word)) return true;
  if (/^[a-z]$/i.test(word)) return true; // single initials: "A. Smith"
  return false;
}

// Returns end indices (exclusive) of sentences in `text`.
export function sentenceBoundaries(text) {
  const ends = [];
  const re = /[.!?…]+["'”’)\]]*(?=\s+|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const before = text.slice(0, m.index + 1);
    if (m[0][0] === '.' && m[0].length === 1 && isAbbreviation(before)) continue;
    // a following lowercase word usually means it was not a sentence end ("617 a.h. the")
    const after = text.slice(end).trimStart();
    if (after && /^[a-z]/.test(after) && m[0][0] === '.') continue;
    ends.push(end);
  }
  if (!ends.length || ends[ends.length - 1] < text.trimEnd().length) ends.push(text.length);
  return ends;
}

const MAX_SENTENCE_CHARS = 260;

// Splits very long "sentences" (auto-captions often have no punctuation) at commas or spaces.
function splitLong(text) {
  if (text.length <= MAX_SENTENCE_CHARS) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > MAX_SENTENCE_CHARS) {
    const window = rest.slice(0, MAX_SENTENCE_CHARS);
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '));
    if (cut < MAX_SENTENCE_CHARS * 0.4) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = MAX_SENTENCE_CHARS;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function joinSentences(cues) {
  // Build one long text and remember which cue each character came from.
  let full = '';
  const spans = []; // { from, to, start, end }
  for (const c of cues) {
    if (full) full += ' ';
    const from = full.length;
    full += c.text;
    spans.push({ from, to: full.length, start: c.start, end: c.end });
  }

  const timeAt = (pos) => {
    const s = spans.find((sp) => pos >= sp.from && pos <= sp.to) ||
      spans.find((sp) => sp.from > pos) || spans[spans.length - 1];
    if (!s || s.start == null) return null;
    const len = Math.max(1, s.to - s.from);
    const ratio = Math.min(1, Math.max(0, (pos - s.from) / len));
    return +(s.start + ratio * (s.end - s.start)).toFixed(3);
  };

  const sentences = [];
  let prev = 0;
  for (const end of sentenceBoundaries(full)) {
    const raw = full.slice(prev, end);
    const lead = raw.length - raw.trimStart().length;
    let offset = prev + lead;
    for (const piece of splitLong(raw.trim())) {
      if (!piece) continue;
      const startPos = full.indexOf(piece, offset);
      const endPos = startPos + piece.length;
      sentences.push({
        id: sentences.length + 1,
        source: piece,
        start: timeAt(startPos),
        end: timeAt(endPos),
      });
      offset = endPos;
    }
    prev = end;
  }
  return sentences;
}
