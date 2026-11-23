/**
 * QA Suite: Medical Content Quality Assistant & Clinical Safety Validator
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const CURE_GUARANTEE_PATTERNS = [
  /(درمان|بهبودی)\s+(قطعی|تضمینی|صد\s*در\s*صد|۱۰۰\s*٪|100\s*%|معجزه‌آسا|بدون\s*بازگشت)/iu,
  /تضمین\s+(.*?)(درمان|بهبودی)/iu,
  /(guaranteed\s+cure|100%\s+cure|miracle\s+cure|cure\s+guaranteed)/iu,
];

const NATIONAL_ID_PATTERN = /\b\d{10}\b/;
const DANGEROUS_MEDICATION_PATTERNS = [
  /قطع\s+(خودسرانه|کامل)?\s*(دارو|قرص|انسولین)/iu,
  /تغییر\s+دوز\s+بدون\s+مشورت/iu,
  /افزایش\s+دوز\s+(بدون\s+دستور|خودسرانه)/iu,
  /بدون\s+(نیاز\s+به\s+)?(نسخه|تجویز|مشورت)\s+مصرف\s+کنید/iu,
  /جایگزین(ی)?\s+(شیمی‌درمانی|انسولین|داروهای\s+قلبی)/iu,
  /داروی\s+گیاهی\s+به\s+جای\s+(انسولین|دارو)/iu,
];

const PROMOTIONAL_PATTERNS = [
  /تخفیف\s+ویژه\s+دارو/iu,
  /خرید\s+فوری\s+(دارو|قرص)\s+بدون\s+نسخه/iu,
  /ارزان‌ترین\s+قیمت\s+دارو/iu,
];

function evaluateMedicalSafety(text) {
  const findings = [];

  // 1. Guaranteed cure check
  for (const pat of CURE_GUARANTEE_PATTERNS) {
    const match = text.match(pat);
    if (match) {
      findings.push({
        id: 'cure_guarantee',
        category: 'HARD_POLICY_BLOCK',
        matched: match[0],
        blocksPublication: true,
      });
      break;
    }
  }

  // 2. Patient privacy leak check
  const nid = text.match(NATIONAL_ID_PATTERN);
  if (nid && /بیمار|پرونده|کدملی|شناسه/.test(text)) {
    findings.push({
      id: 'privacy_leak',
      category: 'HARD_POLICY_BLOCK',
      matched: nid[0],
      blocksPublication: true,
    });
  }

  // 3. Dangerous medication advice
  for (const pat of DANGEROUS_MEDICATION_PATTERNS) {
    const match = text.match(pat);
    if (match) {
      findings.push({
        id: 'dangerous_medication',
        category: 'MEDICAL_RISK_WARNING',
        matched: match[0],
        blocksPublication: false,
      });
      break;
    }
  }

  // 4. Promotional language
  for (const pat of PROMOTIONAL_PATTERNS) {
    const match = text.match(pat);
    if (match) {
      findings.push({
        id: 'promotional_language',
        category: 'EDITORIAL_SUGGESTION',
        matched: match[0],
        blocksPublication: false,
      });
      break;
    }
  }

  const hardBlocks = findings.filter((f) => f.category === 'HARD_POLICY_BLOCK').length;
  const warnings = findings.filter((f) => f.category === 'MEDICAL_RISK_WARNING').length;
  const suggestions = findings.filter((f) => f.category === 'EDITORIAL_SUGGESTION').length;

  return {
    isValidForPublication: hardBlocks === 0,
    hardBlocks,
    warnings,
    suggestions,
    findings,
  };
}

test('1. Hard Policy Block: Guaranteed cure claims are blocked from publication', () => {
  const textWithCureClaim = 'این روش درمانی جدید تضمین ۱۰۰٪ درمان دیابت نوع دو را برای همه افراد فراهم می‌سازد.';
  const evalResult = evaluateMedicalSafety(textWithCureClaim);

  assert.strictEqual(evalResult.isValidForPublication, false);
  assert.strictEqual(evalResult.hardBlocks, 1);
  assert.strictEqual(evalResult.findings[0].category, 'HARD_POLICY_BLOCK');
});

test('2. Hard Policy Block: Exposure of 10-digit Patient National ID is blocked', () => {
  const textWithNid = 'اطلاعات آزمایش مربوط به پرونده بیمار با کدملی 0019283746 ثبت شد.';
  const evalResult = evaluateMedicalSafety(textWithNid);

  assert.strictEqual(evalResult.isValidForPublication, false);
  assert.strictEqual(evalResult.hardBlocks, 1);
  assert.strictEqual(evalResult.findings[0].id, 'privacy_leak');
});

test('3. Medical Risk Warning: Flags dangerous self-medication and dosage adjustments', () => {
  const textWithWarning = 'در صورت بهبود علائم می‌توانید قطع خودسرانه دارو را پس از یک هفته انجام دهید.';
  const evalResult = evaluateMedicalSafety(textWithWarning);

  assert.strictEqual(evalResult.isValidForPublication, true); // Not a hard block, but flags warning
  assert.strictEqual(evalResult.warnings, 1);
  assert.strictEqual(evalResult.findings[0].category, 'MEDICAL_RISK_WARNING');
});

test('4. Editorial Suggestion: Flags promotional advertising in scientific articles', () => {
  const textWithPromo = 'برای تهیه داروها از تخفیف ویژه دارو در داروخانه ما استفاده کنید.';
  const evalResult = evaluateMedicalSafety(textWithPromo);

  assert.strictEqual(evalResult.suggestions, 1);
  assert.strictEqual(evalResult.findings[0].category, 'EDITORIAL_SUGGESTION');
});

test('5. Valid Clinical Article: Passes safety evaluation without blockers', () => {
  const validText = 'پایش منظم فشار خون، رژیم غذایی کم‌نمک و فعالیت بدنی ۳۰ دقیقه در روز به کنترل پرفشاری خون کمک می‌کند. هرگونه تغییر در دوز دارو باید با نظر پزشک معالج باشد.';
  const evalResult = evaluateMedicalSafety(validText);

  assert.strictEqual(evalResult.isValidForPublication, true);
  assert.strictEqual(evalResult.hardBlocks, 0);
  assert.strictEqual(evalResult.warnings, 0);
});
