/**
 * QA Suite: Persian & English SEO Analysis and Readability Engine Verification
 */

import test from 'node:test';
import assert from 'node:assert/strict';

// Core Persian Normalization Logic
const DIGIT_MAP = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};
const DIACRITICS_RE = /[\u064B-\u0652\u0670\u0640]/g;
const ZWNJ_RE = /[\u200C]/g;
const INVISIBLE_RE = /\u200B|\u200D|\u200E|\u200F|\uFEFF/g;

function normalizePersian(input) {
  if (!input) return '';
  return input
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(DIACRITICS_RE, '')
    .replace(INVISIBLE_RE, '')
    .replace(ZWNJ_RE, ' ')
    .replace(/[۰-۹٠-٩]/g, (d) => DIGIT_MAP[d] ?? d)
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

function tokenize(input) {
  const norm = normalizePersian(input).replace(/[\p{P}\p{S}]+/gu, ' ').trim();
  return norm ? norm.split(/\s+/).filter(Boolean) : [];
}

function countOccurrences(text, keyword) {
  if (!text || !keyword) return 0;
  const haystack = ` ${tokenize(text).join(' ')} `;
  const needle = tokenize(keyword).join(' ');
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  const pattern = ` ${needle} `;
  for (;;) {
    const at = haystack.indexOf(pattern, from);
    if (at < 0) return count;
    count += 1;
    from = at + pattern.length - 1;
  }
}

function splitSentences(text) {
  const SENTENCE_SPLIT = /[.!?؟؛…]+(?:\s+|\n+|$)/u;
  return text
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).filter(Boolean).length >= 2);
}

function calculateReadability(text, lang = 'fa') {
  const sentences = splitSentences(text);
  const wordCounts = sentences.map((s) => s.split(/\s+/).filter(Boolean).length);
  const words = wordCounts.reduce((a, b) => a + b, 0);
  const avg = sentences.length ? words / sentences.length : 0;
  const longShare = sentences.length
    ? wordCounts.filter((n) => n > 30).length / sentences.length
    : 0;

  const grade = avg <= 22 && longShare <= 0.25 ? 'easy' : avg <= 30 && longShare <= 0.4 ? 'fair' : 'hard';
  return { sentences: sentences.length, words, avgWordsPerSentence: avg, longShare, grade };
}

function evaluateSeo(input) {
  const title = input.seoTitle || input.title || '';
  const desc = input.seoDescription || input.summary || '';
  const kw = input.focusKeyword || '';
  const words = input.body.split(/\s+/).filter(Boolean).length;

  const titlePassed = title.length >= 25 && title.length <= 70;
  const descPassed = desc.length >= 80 && desc.length <= 170;
  const contentLenPassed = words >= 300;
  const kwInTitle = kw ? countOccurrences(title, kw) > 0 : false;
  const kwInDesc = kw ? countOccurrences(desc, kw) > 0 : false;

  const kwCount = kw ? countOccurrences(input.body, kw) : 0;
  const kwTokens = tokenize(kw).length || 1;
  const density = words > 0 ? ((kwCount * kwTokens) / words) * 100 : 0;
  const densityPassed = density >= 0.5 && density <= 3.5;

  let passed = 0;
  let total = 6;
  if (titlePassed) passed++;
  if (descPassed) passed++;
  if (contentLenPassed) passed++;
  if (kwInTitle) passed++;
  if (kwInDesc) passed++;
  if (densityPassed) passed++;

  const score = Math.round((passed / total) * 100);
  return { score, kwCount, density, passed, total };
}

test('1. Persian Normalization: handles arabic yeh/kaf, ZWNJ, and Persian digits', () => {
  const raw = 'پزشك معالج با كد ملي ۱۲۳۴۵ و داروي ويژه (نیم‌فاصله)';
  const norm = normalizePersian(raw);

  assert.ok(norm.includes('پزشک'));
  assert.ok(norm.includes('ملی'));
  assert.ok(norm.includes('12345'));
  assert.ok(norm.includes('داروی'));

  const count = countOccurrences('این یک داروی فشار خون است و داروی فشار خون بسیار موثر است.', 'داروی فشار خون');
  assert.strictEqual(count, 2);
});

test('2. Persian Sentence Splitting & Readability: evaluates sentence length and readability grade', () => {
  const text = `فشار خون بالا یک وضعیت شایع است که در آن فشار جریان خون بر دیواره رگ‌ها بیش از حد است. این عارضه اگر درمان نشود آسیب جدی وارد می‌کند. توصیه می‌شود بیماران به طور منظم فشار خون خود را ثبت نمایند.`;

  const read = calculateReadability(text, 'fa');
  assert.strictEqual(read.sentences, 3);
  assert.ok(read.avgWordsPerSentence > 5 && read.avgWordsPerSentence < 25);
  assert.strictEqual(read.grade, 'easy');
});

test('3. SEO Evaluation: checks Title length, Meta Description, Focus Keyword density and presence', () => {
  const paragraph = 'این یک راهنمای علمی برای بیماران مبتلا به مشکلات قلبی و عروقی است که در آن به اصلاح سبک زندگی و رژیم غذایی سالم پرداخته شده است. ورزش روزانه و کاهش استرس تاثیر بسزایی در ارتقای کیفیت زندگی بیماران دارد. ';
  const bodyText = `پرفشاری خون یکی از مهم‌ترین عوامل خطرساز بیماری‌های قلبی است. ` +
    paragraph.repeat(15) +
    ` برای کنترل بیماری پرفشاری خون باید به توصیه‌های پزشک توجه فرمایید. ` +
    paragraph.repeat(15);

  const sampleArticle = {
    title: 'راهنمای جامع کنترل و درمان پرفشاری خون در منزل',
    seoTitle: 'راهنمای جامع درمان پرفشاری خون | یارا',
    seoDescription: 'راهنمای کاربردی کنترل و درمان پرفشاری خون در منزل به همراه نکات تغذیه، پایش روزانه و زمان مراجعه به پزشک متخصص.',
    focusKeyword: 'پرفشاری خون',
    body: bodyText,
  };

  const seo = evaluateSeo(sampleArticle);
  assert.ok(seo.score >= 80, `Expected SEO score >= 80, got ${seo.score}`);
  assert.ok(seo.kwCount >= 2);
  assert.ok(seo.density >= 0.1 && seo.density <= 3.5);
});
