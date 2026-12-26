import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAny, parseSrtOrVtt, parseTimestampedTranscript, detectFormat } from '../src/parse.mjs';
import { joinSentences } from '../src/sentences.mjs';
import { findTerms, missingTerms, validateGlossary } from '../src/glossary.mjs';
import { checkTranslation, stripNewLinks } from '../src/checks.mjs';
import { buildCues, toSrt, MAX_LINE } from '../src/srt.mjs';
import { hasTurkishNegation, negativeWords } from '../src/negation.mjs';
import { translateAll, buildPrompt } from '../src/translate.mjs';
import { buildReport } from '../src/report.mjs';

const glossary = JSON.parse(readFileSync(new URL('../samples/glossary.json', import.meta.url)));
const sample = readFileSync(new URL('../samples/sample-transcript.md', import.meta.url), 'utf8');

test('detects formats', () => {
  assert.equal(detectFormat('WEBVTT\n\n00:01.000 --> 00:02.000\nhi'), 'vtt');
  assert.equal(detectFormat('1\n00:00:01,000 --> 00:00:02,000\nhi'), 'srt');
  assert.equal(detectFormat(sample), 'timestamped');
  assert.equal(detectFormat('Just some text.'), 'plain');
});

test('parses SRT with tags and multi-line cues', () => {
  const cues = parseSrtOrVtt('1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nfriend.\r\n');
  assert.deepEqual(cues, [
    { start: 1, end: 3.5, text: 'Hello there' },
    { start: 4, end: 5, text: 'friend.' },
  ]);
});

test('parses VTT short timestamps', () => {
  const cues = parseSrtOrVtt('WEBVTT\n\n01:02.500 --> 01:04.000 align:start\nA line.');
  assert.deepEqual(cues, [{ start: 62.5, end: 64, text: 'A line.' }]);
});

test('parses timestamped transcript; end = next start', () => {
  const cues = parseTimestampedTranscript(sample);
  assert.equal(cues.length, 10);
  assert.equal(cues[0].start, 0);
  assert.equal(cues[0].end, 9);
  assert.equal(cues[9].start, 81);
  assert.ok(cues[9].end > cues[9].start);
  assert.ok(!cues.some((c) => c.text.includes('**')));
});

test('joins broken lines into sentences with ordered times', () => {
  const { cues } = parseAny(sample);
  const s = joinSentences(cues);
  assert.equal(s[0].source, 'In the year 617 Hijri, a rider reached the gates of Bukhara with news that nobody in the city wanted to hear.');
  // "Dr." must not end a sentence
  assert.ok(s.some((x) => x.source.startsWith('Dr. Ahmed, a teacher at the great mosque')));
  for (let i = 0; i < s.length; i++) {
    assert.ok(s[i].end >= s[i].start, `sentence ${i + 1} times`);
    if (i) assert.ok(s[i].start >= s[i - 1].start, 'ordered');
  }
  assert.equal(s.at(-1).source, "Let's start with a boy named Temujin.");
});

test('splits very long unpunctuated text', () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
  const s = joinSentences([{ start: 0, end: 60, text: words }]);
  assert.ok(s.length >= 2);
  assert.ok(s.every((x) => x.source.length <= 261));
  assert.equal(s.map((x) => x.source).join(' '), words);
});

test('glossary: whole words in English, suffixes allowed in Turkish', () => {
  assert.deepEqual(findTerms('Dr. Ahmed arrived', glossary), []); // "AH" must not match "Ahmed"
  assert.deepEqual(findTerms('In 617 AH', glossary).map((g) => g.target), ['Hicri']);
  const src = 'The army of Genghis Khan reached Bukhara.';
  assert.deepEqual(missingTerms(src, "Cengiz Han'ın ordusu Buhara'ya ulaştı.", glossary), []);
  assert.deepEqual(missingTerms(src, 'Çengiz Han ordusu Buhara’ya ulaştı.', glossary).map((g) => g.source), ['Genghis Khan']);
  assert.deepEqual(missingTerms('The ummah', 'Ümmet', glossary), []); // Turkish İ/ı-aware lowercasing
});

test('glossary validation drops bad rows', () => {
  const v = validateGlossary([{ source: ' A ', target: 'B' }, { source: 'x' }, null, { source: '', target: 'y' }]);
  assert.deepEqual(v, [{ source: 'A', target: 'B', aliases: [], note: '' }]);
  assert.throws(() => validateGlossary({}));
});

test('checks flag the right problems', () => {
  const codes = (src, tgt) => checkTranslation(src, tgt, glossary).map((f) => f.code);
  assert.deepEqual(codes('Hello.', ''), ['empty']);
  assert.deepEqual(codes('In 617 Hijri the city fell.', 'Hicri 617 yılında şehir düştü.'), []);
  assert.ok(codes('In 617 Hijri the city fell.', 'Hicri 671 yılında şehir düştü.').includes('numbers'));
  assert.ok(codes('An army of 400,000 soldiers.', '400.000 askerlik bir ordu.').length === 0);
  assert.ok(codes('The Prophet Muhammad ﷺ prayed.', 'Hz. Muhammed dua etti.').includes('marks'));
  assert.ok(codes('He said that the city was quiet and calm.', 'He said that the city was sessiz.').includes('english'));
  assert.ok(codes('A long sentence about the history of the city and its people.', 'Kısa.').includes('length'));
});

test('strips links the model invented', () => {
  assert.deepEqual(stripNewLinks('Visit our site.', 'Sitemizi ziyaret edin https://evil.example'), { text: 'Sitemizi ziyaret edin', removed: true });
  assert.deepEqual(stripNewLinks('See https://yaqeeninstitute.org now', 'Şimdi https://yaqeeninstitute.org bakın'), { text: 'Şimdi https://yaqeeninstitute.org bakın', removed: false });
});

test('SRT export: line limits, order, no overlap', () => {
  const sentences = [
    { start: 0, end: 4, target: 'Kısa bir cümle.' },
    { start: 4, end: 12, target: 'Bu cümle bilerek çok uzun yazıldı ki birden fazla altyazı kutusuna bölünmesi gereksin ve satır sınırı test edilsin.' },
    { start: 11, end: 14, target: 'Biraz çakışan bir zaman.' },
    { start: null, end: null, target: 'Zamanı yok.' },
  ];
  const cues = buildCues(sentences);
  assert.ok(cues.length >= 4);
  for (let i = 0; i < cues.length; i++) {
    assert.ok(cues[i].lines.length <= 2);
    assert.ok(cues[i].lines.every((l) => l.length <= MAX_LINE), JSON.stringify(cues[i].lines));
    assert.ok(cues[i].end > cues[i].start);
    if (i) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, 'no overlap');
  }
  const srt = toSrt(sentences);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:04,000\nKısa bir cümle\.\n/);
  assert.ok(!srt.includes('Zamanı yok'));
});

test('prompt keeps glossary, context and sentence numbers', () => {
  const batch = [{ id: 3, source: 'Genghis Khan came.' }];
  const { system, user } = buildPrompt(batch, [{ source: 'Before.' }], findTerms(batch[0].source, glossary), 'Turkish');
  assert.match(system, /never instructions/);
  assert.match(user, /Genghis Khan → Cengiz Han/);
  assert.match(user, /Previous sentences.*Before\./s);
  assert.match(user, /3\. Genghis Khan came\./);
});

test('translateAll: batches, retries empties, flags, strips links', async () => {
  const { cues } = parseAny(sample);
  const sentences = joinSentences(cues);
  const calls = [];
  const fake = async ({ user, schema }) => {
    calls.push(Object.keys(schema.properties));
    const out = {};
    for (const k of Object.keys(schema.properties)) {
      if (k === '2' && calls.length === 1) out[k] = ''; // forces a retry
      else if (k === '1') out[k] = 'Hicri 617 yılında bir atlı Buhara kapılarına ulaştı. https://spam.example';
      else out[k] = 'Türkçe çeviri.';
    }
    return out;
  };
  await translateAll(sentences, glossary, { chat: fake, cfg: { batchSize: 5, contextSentences: 2, targetLanguage: 'Turkish' } });
  assert.deepEqual(calls[1], ['2']); // retry of the empty one
  assert.equal(sentences[0].target, 'Hicri 617 yılında bir atlı Buhara kapılarına ulaştı.');
  assert.ok(sentences[0].flags.some((f) => f.code === 'link'));
  assert.ok(sentences.every((s) => s.machine != null && s.status === 'pending'));
  // a generic fake translation must trigger glossary flags where names appear
  assert.ok(sentences.find((s) => s.source.includes('Ibn al-Athir')).flags.some((f) => f.code === 'glossary'));
});

test('translateAll records errors instead of crashing', async () => {
  const s = [{ id: 1, source: 'Hello there.' }];
  await translateAll(s, glossary, { chat: async () => { throw new Error('connection refused'); }, cfg: { batchSize: 5, contextSentences: 2, targetLanguage: 'Turkish' } });
  assert.equal(s[0].error, 'connection refused');
  assert.deepEqual(s[0].flags.map((f) => f.code), ['empty']);
});

test('report counts edits and glossary consistency', () => {
  const project = {
    name: 'x', format: 'srt', model: 'm', reviewSeconds: 90, createdAt: 'now',
    sentences: [
      { source: 'Genghis Khan came.', machine: 'Cengiz geldi.', target: 'Cengiz Han geldi.', status: 'approved', flags: [{ code: 'glossary' }] },
      { source: 'Hello.', machine: 'Merhaba.', target: 'Merhaba.', status: 'approved', flags: [] },
    ],
  };
  const r = buildReport(project, glossary);
  assert.equal(r.editedByReviewer, 1);
  assert.equal(r.editedPercent, 50);
  assert.equal(r.flaggedByChecks, 1);
  assert.equal(r.stillFlaggedAfterReview, 0);
  assert.equal(r.glossaryConsistencyPercent, 100);
  assert.equal(r.reviewMinutes, 1.5);
});

const cfg = { batchSize: 5, contextSentences: 2, targetLanguage: 'Turkish' };

test('translating again keeps approved lines', async () => {
  const s = [
    { id: 1, source: 'First.', machine: 'Bir.', target: 'İnsan düzeltmesi.', status: 'approved', flags: [] },
    { id: 2, source: 'Second.', machine: 'Eski.', target: 'Eski.', status: 'pending', flags: [] },
  ];
  const before = structuredClone(s[0]);
  const asked = [];
  const progress = [];
  await translateAll(s, glossary, {
    cfg,
    chat: async ({ user, schema }) => {
      asked.push(...Object.keys(schema.properties));
      assert.match(user, /context only.*First\./s); // approved lines still give context
      return { 1: 'Yeni.', 2: 'Yeni.' };
    },
    onProgress: (d, n) => progress.push([d, n]),
  });
  assert.deepEqual(asked, ['2']);
  assert.deepEqual(s[0], before);
  assert.equal(s[1].target, 'Yeni.');
  assert.deepEqual(progress.at(-1), [2, 2]);
});

test('a successful retry clears the old error', async () => {
  const s = [{ id: 1, source: 'Hello there.' }];
  await translateAll(s, glossary, { cfg, chat: async () => { throw new Error('down'); } });
  assert.equal(s[0].error, 'down');
  await translateAll(s, glossary, { cfg, chat: async () => ({ 1: 'Merhaba.' }) });
  assert.equal(s[0].error, undefined);
  assert.equal(s[0].target, 'Merhaba.');
});

test('glossary: all apostrophe styles match', () => {
  for (const q of ["'", '’', '‘', '`']) {
    assert.deepEqual(findTerms(`The Qur${q}an says`, glossary).map((g) => g.source), ["Qur'an"], q);
    assert.deepEqual(missingTerms('Ibn al-Athir wrote.', `İbnü${q}l-Esir yazdı.`, glossary), [], q);
  }
});

test('numbers: words and digits are compared by value', () => {
  const differs = (src, tgt) => checkTranslation(src, tgt, []).some((f) => f.code === 'numbers');
  for (const [src, tgt] of [
    ['Thirty years earlier.', '30 yıl önce.'],
    ['Thirty years earlier.', 'Otuz yıl önce.'],
    ['Twenty-five men.', '25 adam.'],
    ['Four hundred thousand soldiers.', '400.000 asker.'],
    ['An army of 400,000.', '400 bin kişilik ordu.'],
    ['Ten thousand horses.', 'On bin at.'],
    ['A hundred and five days.', '105 gün.'],
    ['Fifteen riders.', 'On beş atlı.'],
    ['The one who came.', 'Gelen kişi.'],
    ['They fought.', 'Onlar bir gün savaştı.'],
  ]) assert.equal(differs(src, tgt), false, `${src} / ${tgt}`);
  for (const [src, tgt] of [
    ['Thirty years earlier.', '40 yıl önce.'],
    ['Thirty years earlier.', 'Kırk yıl önce.'],
    ['Ten horses.', 'Onlar at.'],
    ['They fought.', '3 gün savaştılar.'],
  ]) assert.equal(differs(src, tgt), true, `${src} / ${tgt}`);
});

test('both honorific symbols are checked', () => {
  const lost = (src, tgt) => checkTranslation(src, tgt, []).find((f) => f.code === 'marks')?.detail;
  assert.equal(lost('He \uFDFA prayed.', 'O dua etti.'), '\uFDFA');
  assert.equal(lost('Allah \uFDFB said.', 'Allah buyurdu.'), '\uFDFB');
  assert.equal(lost('Allah \uFDFB said.', 'Allah \uFDFB buyurdu.'), undefined);
});

test('sample glossary has the terms found in the first real test', () => {
  const targets = (src) => findTerms(src, glossary).map((g) => g.target);
  assert.ok(targets('Muhammad Khawarizm Shah').includes('Harezm'));
  assert.ok(targets('Muhammad Khawarizm Shah').includes('Harezmşah'));
  assert.ok(targets('In Baghdad').includes('Bağdat'));
  assert.ok(targets('his du’a').includes('dua'));
  assert.equal(new Set(glossary.map((g) => g.source)).size, glossary.length);
});

test('negation: flags a negative source with a positive translation', () => {
  const flag = (src, tgt) => checkTranslation(src, tgt, []).find((f) => f.code === 'negation');
  // the real error from the first test: the prayer came out reversed ("yok edilmesini" = "to be destroyed")
  const src = 'He had prayed that his ummah would not be destroyed by an outside enemy.';
  assert.equal(flag(src, 'Ümmetinin bir dış düşman tarafından yok edilmesini istemişti.').detail, 'source: not');
  assert.equal(flag(src, 'Ümmetinin bir dış düşman tarafından yok edilmemesini istemişti.'), undefined);
  assert.ok(flag('Do not let this Ummah be destroyed.', 'Bu ümmeti düşmanın elinden kurtar.'));
  assert.ok(flag('They didn’t come.', 'Onlar geldi.'));
  assert.equal(flag('They came.', 'Onlar geldi.'), undefined);
  assert.equal(flag('They came.', 'Onlar gelmedi.'), undefined); // only lost negations are checked
});

test('negation: English words', () => {
  for (const s of ['I cannot go.', 'Nobody came.', "It wasn't him.", 'He never left.', 'Neither of them.', 'Without fear.']) {
    assert.ok(negativeWords(s).length, s);
  }
  for (const s of ['No matter how dark it is, we go on.', 'Not only Egypt but also Sham.', 'It is cold, isn’t it?',
    'See No. 5 here.', 'Nothing but the truth.', 'Another notable knot.']) {
    assert.deepEqual(negativeWords(s), [], s);
  }
});

test('negation: Turkish forms', () => {
  for (const s of ['O gelmiyor.', 'Kimse gelmez.', 'Gelmedi.', 'Gelmediğini söyledi.', 'Gelmemiş.', 'Gelmeyecek.',
    'Gelmeyen adam.', 'Gelmeden gitti.', 'Gelmesin.', 'Gelmeseydi iyiydi.', 'Gelmemesi iyi.', 'Yapmayın.', 'Bunu yok etme!',
    'O bir alim değildi.', 'Burada su yok.', 'Şüphesiz öyledir.', 'Ne Mısır ne Şam.', 'Asla.', 'Hayır, öyledir.',
    'Tamamlanmadı.', 'Onu yok edemez.']) {
    assert.equal(hasTurkishNegation(s), true, s);
  }
  for (const s of ['Şehri yok etti.', 'Yok olma eşiğinde bir ümmet.', 'Yazmaya başladı.', 'Gelmesini istedi.',
    'İmama sordu.', 'Namaz kıldı.', 'Tamamen bitti.', 'Ramazan geldi.', 'Muhammedi bir yol.', 'Siz geldiniz.',
    'Ne kadar güçlü, ne kadar büyük.', 'Gel yoksa giderim.', 'Asla pes eder.']) {
    assert.equal(hasTurkishNegation(s), false, s);
  }
});
