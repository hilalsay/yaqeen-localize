// Compares the numbers in an English source and its Turkish translation.
// Number words count too: "thirty years" may become "30 yıl" or "otuz yıl".

const EN = { hundred: 100, thousand: 1000 };
['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'].forEach((w, i) => { EN[w] = i + 1; });
['thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((w, i) => { EN[w] = (i + 3) * 10; });

const TR = {
  bir: 1, iki: 2, üç: 3, dört: 4, dörd: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9,
  yirmi: 20, otuz: 30, kırk: 40, elli: 50, altmış: 60, yetmiş: 70, seksen: 80, doksan: 90, yüz: 100, bin: 1000,
};
// Turkish number words can carry suffixes ("ikisi", "üçüncü").
const TR_WORD = new RegExp(`^(${Object.keys(TR).join('|')})\\p{L}{0,6}$`, 'u');

const enValue = (w) => (Object.hasOwn(EN, w) ? EN[w] : null);
function trValue(w) {
  if (w === 'on') return 10; // exact only: "onlar", "ona" are pronouns
  const m = w.match(TR_WORD);
  return m ? TR[m[1]] : null;
}

// Returns [{ value, digits }]. Combines "four hundred thousand", "twenty-five", "400 bin".
function readNumbers(text, valueOf, { tenJoins }) {
  const out = [];
  let cur = null; // { total, part, last, digits, end }
  const flush = () => {
    if (cur) out.push({ value: cur.total + cur.part, digits: cur.digits });
    cur = null;
  };
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*|\p{L}+/gu)) {
    const token = m[0];
    const end = m.index + token.length;
    if (cur && !/^[\s-]*$/.test(text.slice(cur.end, m.index))) flush();
    if (/^\d/.test(token)) {
      flush();
      cur = { total: 0, part: Number(token.replace(/[.,]/g, '')), last: null, digits: true, end };
      continue;
    }
    if (token === 'and' && cur && cur.last >= 100) { // "a hundred and five"
      cur.end = end;
      continue;
    }
    const v = valueOf(token);
    if (v == null) {
      flush();
      continue;
    }
    const isTens = cur && cur.last < 100 && cur.last % 10 === 0 && (cur.last >= 20 || (tenJoins && cur.last === 10));
    if (cur && v === 100 && cur.part >= 1 && cur.part <= 9) cur.part *= 100;
    else if (cur && v === 1000 && cur.part > 0 && !cur.total) {
      cur.total = cur.part * 1000;
      cur.part = 0;
    } else if (cur && v < 100 && cur.last != null && (cur.last >= 100 || (isTens && v < 10))) cur.part += v;
    else {
      flush();
      cur = { total: v === 1000 ? 1000 : 0, part: v === 1000 ? 0 : v, digits: false };
    }
    cur.last = v;
    cur.end = end;
  }
  flush();
  return out;
}

export function compareNumbers(source, target) {
  const src = readNumbers(source.toLowerCase(), enValue, { tenJoins: false });
  const tgt = readNumbers(target.toLocaleLowerCase('tr-TR'), trValue, { tenJoins: true });

  const left = [...tgt].sort((a, b) => b.digits - a.digits); // match digits before words
  let ok = true;
  for (const n of src) {
    const i = left.findIndex((x) => x.value === n.value);
    if (i >= 0) left.splice(i, 1);
    // "one" is mostly not a number ("the one who", "one another"), so it may be missing
    else if (n.digits || n.value !== 1) ok = false;
  }
  // Extra Turkish words are ignored ("bir" is also "a", "yüz" is also "face"); extra digits are not.
  if (left.some((x) => x.digits)) ok = false;

  return {
    ok,
    source: src.filter((n) => n.digits || n.value !== 1).map((n) => n.value),
    target: tgt.filter((n) => n.digits || n.value !== 1).map((n) => n.value),
  };
}
