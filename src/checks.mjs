// Rule-based checks on a machine translation. They do not judge meaning;
// they point the human reviewer to the lines most likely to be wrong.
import { missingTerms } from './glossary.mjs';
import { missingNegation } from './negation.mjs';
import { compareNumbers } from './numbers.mjs';

const SPECIAL_MARKS = ['ﷺ', 'ﷻ', '﷽', '﴾', '﴿', '(as)', '(ra)', '(saw)'];

const EN_STOPWORDS = new Set([
  'the', 'and', 'of', 'was', 'were', 'that', 'with', 'is', 'are', 'this', 'they', 'their', 'from',
  'which', 'would', 'have', 'has', 'had', 'been', 'into', 'when', 'what', 'there', 'who', 'will',
]);

function urls(s) {
  return s.match(/https?:\/\/\S+|www\.\S+/gi) || [];
}

export const FLAG_LABELS = {
  empty: 'Empty translation',
  glossary: 'Glossary term missing',
  numbers: 'Numbers or years differ',
  negation: 'Negation may be lost',
  length: 'Unusual length',
  english: 'English words left',
  marks: 'Honorific symbol lost (e.g. ﷺ)',
  link: 'Link not in source (removed)',
};

export function checkTranslation(source, target, glossary) {
  const flags = [];
  const t = (target || '').trim();
  if (!t) return [{ code: 'empty' }];

  const missing = missingTerms(source, t, glossary);
  if (missing.length) flags.push({ code: 'glossary', detail: missing.map((g) => `${g.source} → ${g.target}`).join(', ') });

  const nums = compareNumbers(source, t);
  if (!nums.ok) {
    flags.push({ code: 'numbers', detail: `source: ${nums.source.join(' ') || '—'} / translation: ${nums.target.join(' ') || '—'}` });
  }

  const negation = missingNegation(source, t);
  if (negation) flags.push({ code: 'negation', detail: `source: ${negation.join(', ')}` });

  const ratio = t.length / Math.max(1, source.length);
  if (source.length > 25 && (ratio < 0.5 || ratio > 2)) flags.push({ code: 'length', detail: ratio.toFixed(2) });

  const words = t.toLowerCase().match(/[a-z]+/g) || [];
  const en = words.filter((w) => EN_STOPWORDS.has(w));
  if (en.length >= 2) flags.push({ code: 'english', detail: [...new Set(en)].join(', ') });

  const lost = SPECIAL_MARKS.filter((m) => source.includes(m) && !t.includes(m));
  if (lost.length) flags.push({ code: 'marks', detail: lost.join(' ') });

  return flags;
}

// Removes links the model added that were not in the source (prompt-injection / hallucination guard).
export function stripNewLinks(source, target) {
  const allowed = new Set(urls(source));
  let removed = false;
  const cleaned = (target || '').replace(/https?:\/\/\S+|www\.\S+/gi, (u) => {
    if (allowed.has(u)) return u;
    removed = true;
    return '';
  }).replace(/\s{2,}/g, ' ').trim();
  return { text: cleaned, removed };
}
