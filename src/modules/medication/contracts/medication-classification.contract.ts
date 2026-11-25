/**
 * Authoritative Injection Classification Contract.
 * Evaluates whether a medication or prescription is injectable based on
 * strict hierarchical clinical rules:
 *   1. Explicit Metadata flags
 *   2. Administration Route (RouteType)
 *   3. Dosage Form
 *   4. Verified active ingredient fallback (only if route/form unspecified)
 */

export interface MedicationClassificationInput {
  name?: string | null;
  genericName?: string | null;
  dosageForm?: string | null;
  route?: string | null;
  metadata?: Record<string, any> | null;
}

const INJECTABLE_ROUTES = new Set([
  'subcutaneous',
  'intramuscular',
  'intravenous',
  'intradermal',
  'injection',
  'injectable',
  'sc',
  'im',
  'iv',
  'تزریقی',
  'زیرجلدی',
  'عضلانی',
  'وریدی',
  'داخل جلدی',
]);

const NON_INJECTABLE_ROUTES = new Set([
  'oral',
  'topical',
  'ophthalmic',
  'otic',
  'nasal',
  'inhalation',
  'rectal',
  'sublingual',
  'buccal',
  'transdermal',
  'vaginal',
  'خوراکی',
  'موضعی',
  'چشمی',
  'گوشی',
  'استنشاقی',
  'شیاف',
  'زیرزبانی',
  'پوستی',
]);

const INJECTABLE_FORMS = new Set([
  'injection',
  'injectable',
  'subcutaneous',
  'intramuscular',
  'intravenous',
  'intradermal',
  'auto_injector',
  'autoinjector',
  'pen',
  'prefilled_syringe',
  'vial',
  'ampoule',
  'ampul',
  'آمپول',
  'ویال',
  'سرنگ',
  'قلم',
  'قلم_تزریق',
  'سرنگ_از_پیش_پر_شده',
  'تزریقی',
  'زیرجلدی',
  'عضلانی',
  'وریدی',
]);

const NON_INJECTABLE_FORMS = new Set([
  'tablet',
  'capsule',
  'pill',
  'syrup',
  'suspension',
  'solution_oral',
  'cream',
  'ointment',
  'gel',
  'drops',
  'eye_drops',
  'ear_drops',
  'spray',
  'inhaler',
  'suppository',
  'lozenge',
  'patch',
  'قرص',
  'کپسول',
  'شربت',
  'سوسپانسیون',
  'پماد',
  'کرم',
  'ژل',
  'قطره',
  'اسپری',
  'شیاف',
  'محلول خوراکی',
]);

const KNOWN_INJECTABLE_ACTIVES = [
  'insulin',
  'adalimumab',
  'somatropin',
  'enoxaparin',
  'heparin',
  'methotrexate',
  'dupilumab',
  'semaglutide',
  'tirzepatide',
  'liraglutide',
  'pegfilgrastim',
  'filgrastim',
  'etanercept',
  'infliximab',
  'ustekinumab',
  'neurobion',
  'penicillin',
  'ozempic',
  'mounjaro',
  'dupixent',
  'saxenda',
  'victoza',
  'lantus',
  'humalog',
  'novorapid',
  'انسولین',
  'سوماتروپین',
  'انوکساپارین',
  'هپارین',
  'متوترکسات',
  'آدالیمومب',
  'نوروبیون',
  'پنی‌سیلین',
  'دوپیکسنت',
  'اوزمپیک',
  'مونجارو',
  'ساکسندا',
  'ویکتوزا',
  'لانتوس',
  'نوورپید',
  'هومالوگ',
];

export function isAuthoritativeInjectableMedication(
  info: MedicationClassificationInput,
): boolean {
  if (!info) return false;

  // 1. Explicit Metadata Override
  if (
    info.metadata?.is_injectable === true ||
    info.metadata?.requires_injection_site === true
  ) {
    return true;
  }
  if (info.metadata?.is_injectable === false) {
    return false;
  }

  // Normalize route
  const rawRoute = (info.route || info.metadata?.route || '')
    .trim()
    .toLowerCase();
  if (rawRoute) {
    if (NON_INJECTABLE_ROUTES.has(rawRoute)) {
      return false; // Explicit non-injectable route wins over keywords/names
    }
    if (INJECTABLE_ROUTES.has(rawRoute)) {
      return true;
    }
  }

  // Normalize dosage form
  const rawForm = (
    info.dosageForm ||
    info.metadata?.dosage_form ||
    info.metadata?.form ||
    ''
  )
    .trim()
    .toLowerCase();
  if (rawForm) {
    if (NON_INJECTABLE_FORMS.has(rawForm)) {
      return false; // Explicit non-injectable form (e.g. tablet) wins
    }
    if (INJECTABLE_FORMS.has(rawForm)) {
      return true;
    }
  }

  // 4. Fallback: only if route & form are not explicitly specified
  if (!rawRoute && !rawForm) {
    const textToCheck = [info.name, info.genericName]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    if (!textToCheck) return false;

    for (const keyword of KNOWN_INJECTABLE_ACTIVES) {
      if (textToCheck.includes(keyword)) {
        return true;
      }
    }
    for (const formKeyword of INJECTABLE_FORMS) {
      if (textToCheck.includes(formKeyword)) {
        return true;
      }
    }
  }

  return false;
}
