// Glossary: names and religious terms that must always be translated the same way.
// Entry: { source: "Genghis Khan", target: "Cengiz Han", aliases?: ["Chinggis Khan"], note?: "" }

const trLower = (s) => s.toLocaleLowerCase('tr-TR');
const enLower = (s) => s.toLowerCase();

// Curly quotes, backticks etc. count as a plain apostrophe (Qur’an = Qur'an).
const plainApostrophes = (s) => s.replace(/[\u2018\u2019\u201B\u02BB\u02BC\u2032\u00B4\uFF07`]/g, "'");

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Word-boundary match that also works for terms with symbols (ﷺ) or apostrophes.
// wholeWord: also require a boundary after the term (used for English source text).
// Without it, Turkish suffixes after the term are allowed ("Buhara'da").
function containsTerm(text, term, lower, wholeWord = false) {
  const t = lower(plainApostrophes(text));
  const w = lower(plainApostrophes(term));
  const tail = wholeWord ? '(?=$|[^\\p{L}\\p{N}])' : '';
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(w)}${tail}`, 'u');
  return re.test(t);
}

export function findTerms(sourceText, glossary) {
  return glossary.filter((g) =>
    [g.source, ...(g.aliases || [])].some((s) => s && containsTerm(sourceText, s, enLower, true)),
  );
}

// Turkish adds suffixes ("Cengiz Han'ın", "Buhara'da"), so we only check that the
// translation contains the required form at a word start; suffixes after it are fine.
export function missingTerms(sourceText, targetText, glossary) {
  return findTerms(sourceText, glossary).filter((g) => !containsTerm(targetText, g.target, trLower));
}

export function glossaryPromptLines(terms) {
  return terms.map((g) => `- ${g.source} → ${g.target}${g.note ? ` (${g.note})` : ''}`).join('\n');
}

export function validateGlossary(list) {
  if (!Array.isArray(list)) throw new Error('Glossary must be a list');
  return list
    .filter((g) => g && typeof g.source === 'string' && typeof g.target === 'string')
    .map((g) => ({
      source: g.source.trim().slice(0, 120),
      target: g.target.trim().slice(0, 120),
      aliases: Array.isArray(g.aliases) ? g.aliases.map((a) => String(a).trim().slice(0, 120)).filter(Boolean) : [],
      note: typeof g.note === 'string' ? g.note.trim().slice(0, 200) : '',
    }))
    .filter((g) => g.source && g.target);
}
