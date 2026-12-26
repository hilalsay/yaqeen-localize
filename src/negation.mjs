// Flags a translation when the English sentence is negative and the Turkish one has no negation.
// It cannot tell whether the right verb is negated, only that a negation is missing completely.

const plain = (s) => s.replace(/[\u2018\u2019\u02BC`]/g, "'");

const EN_NEGATIVE = /(?<!\p{L})(?:not|never|no|nobody|nothing|none|neither|nor|nowhere|cannot|without)(?!\p{L})|n't(?!\p{L})/gu;
// Negative words that do not make the sentence negative.
const EN_NOT_NEGATIVE = [
  /\bno matter\b/g,
  /\bnot (?:only|just)\b/g,
  /\bnothing but\b/g,
  /\bnone other than\b/g,
  /\bno\. ?(?=\d)/g, // "No. 5"
  /,\s*\p{L}+n't \p{L}+\s*\?/gu, // "..., isn't it?"
];

export function negativeWords(source) {
  let s = plain(source).toLowerCase();
  for (const re of EN_NOT_NEGATIVE) s = s.replace(re, ' ');
  return s.match(EN_NEGATIVE) || [];
}

// These contain letters that look like the negative suffix -ma/-me.
const TR_LOOKALIKES = /^(?:imam|hamam|tamam|namaz|muhammed|ahmed|mehmed|cuma|kelime)/u;

// Negative verb forms. Bare -ma/-me is left out on purpose: "edilmesi", "yazmaya" are nouns, not negatives.
const TR_NEGATIVE_VERB = new RegExp(`^\\p{L}+(?:${[
  'm[ıiuü]yor', // gelmiyor
  'm[ae]z(?:$|l[ae]r|l[ıi]k|d[ıi]|s[ae]|s[ıi]n|m[ıi]ş|ken)', // gelmez, gelmezse
  'm[ae]d[ıi]', // gelmedi, gelmediği
  'm[ae]m[ıi]ş', // gelmemiş
  'm[ae]y[ae](?:c[ae]|n|bil|l[ıi]m)', // gelmeyecek, gelmeyen
  'm[ae]d[ae]n$', // gelmeden
  'm[ae]s[ıi]n(?:l[ae]r)?$', // gelmesin (but not "gelmesini")
  'm[ae]s[ae](?:$|yd[ıi]|[mnk]|l[ae]r)', // gelmese, gelmeseydi
  '(?:mama|meme)', // gelmemek, gelmemesi
  'm[ae]y(?:[ıi]n|[ıi]n[ıi]z|[ıi]p|[ıi]z)$', // gelmeyin, gelmeyip
  'm[ae]m$', // gelmem
].join('|')})`, 'u');
const TR_WITHOUT = /^\p{L}{2,}s[ıiuü]z/u; // şüphesiz, imkansız

export function hasTurkishNegation(target) {
  const t = plain(target).toLocaleLowerCase('tr-TR');
  const words = [...t.matchAll(/\p{L}+/gu)];

  // One-word answers: "Never." -> "Asla."
  if (words.length <= 2 && words.some((w) => /^(?:asla|hiç)/u.test(w[0]))) return true;
  // "ne ... ne ..." (neither ... nor), but not "ne kadar ... ne kadar" (how much)
  const ne = words.filter((w, i) => w[0] === 'ne' && !/^(?:kadar|zaman|olursa)/u.test(words[i + 1]?.[0] || ''));
  if (ne.length >= 2) return true;

  return words.some((m, i) => {
    const w = m[0];
    if (w.startsWith('değil') || w === 'hayır') return true;
    if (w.startsWith('yok') && !w.startsWith('yoksa')) {
      // "yok etmek" (destroy) and "yok olmak" (vanish) are not negations
      return !/^(?:e[td]|ol)/u.test(words[i + 1]?.[0] || '');
    }
    const rest = w.replace(TR_LOOKALIKES, '');
    if (TR_NEGATIVE_VERB.test(rest) || TR_WITHOUT.test(rest)) return true;
    // "Yok etme!": -ma/-me is an imperative only at the end of a clause
    return /^\p{L}+m[ae]$/u.test(rest) && /^\s*(?:[.,!;:'"”…]|$)/u.test(t.slice(m.index + w.length));
  });
}

// Returns the English negative words if the Turkish text has no negation, otherwise null.
export function missingNegation(source, target) {
  const words = negativeWords(source);
  return words.length && !hasTurkishNegation(target) ? [...new Set(words)] : null;
}
