import type { CalendarMode, CurrencyCode, LocaleCode } from './types';

export interface EthiopianDate {
  year: number;
  month: number; // 1..13
  day: number; // 1..30 (or 1..5/6 for Pagume)
  monthNameEn: string;
  monthNameAm: string;
}

const ETHIOPIAN_MONTHS_EN = [
  'Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit',
  'Megabit', 'Miazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume',
];

const ETHIOPIAN_MONTHS_AM = [
  'መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት',
  'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ',
];

/**
 * Converts an ISO Gregorian date (YYYY-MM-DD or ISO timestamp) to the Ethiopian Calendar
 * using the standard Julian Day Number (JDN) conversion (Ethiopian epoch JDN = 1723856).
 * Internal stored dates remain ISO-8601 UTC; conversion is strictly for display formatting.
 */
export function toEthiopianDate(isoInput: string): EthiopianDate {
  const datePart = isoInput.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  const d = match
    ? { y: Number(match[1]), m: Number(match[2]), day: Number(match[3]) }
    : (() => {
        const dt = new Date(isoInput);
        return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
      })();

  // Gregorian date to JDN
  const a = Math.floor((14 - d.m) / 12);
  const y = d.y + 4800 - a;
  const m = d.m + 12 * a - 3;
  const jdn =
    d.day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045;

  // JDN to Ethiopian Calendar
  const JD_EPOCH_OFFSET_AMETE_MIHRET = 1723856;
  const r = (jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const ethYear = 4 * Math.floor((jdn - JD_EPOCH_OFFSET_AMETE_MIHRET) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  const ethMonth = Math.floor(n / 30) + 1;
  const ethDay = (n % 30) + 1;

  return {
    year: ethYear,
    month: ethMonth,
    day: ethDay,
    monthNameEn: ETHIOPIAN_MONTHS_EN[ethMonth - 1] ?? 'Meskerem',
    monthNameAm: ETHIOPIAN_MONTHS_AM[ethMonth - 1] ?? 'መስከረም',
  };
}

export function formatErpDate(
  isoInput: string,
  calendarMode: CalendarMode,
  locale: LocaleCode
): string {
  if (!isoInput) return '—';
  if (calendarMode === 'ethiopian') {
    const et = toEthiopianDate(isoInput);
    const monthLabel = locale === 'am' ? et.monthNameAm : et.monthNameEn;
    const suffix = locale === 'am' ? 'ዓ.ም' : 'E.C.';
    return `${monthLabel} ${et.day}, ${et.year} ${suffix}`;
  }

  const parsed = new Date(isoInput);
  if (Number.isNaN(parsed.getTime())) return isoInput;
  const intlLocale = locale === 'am' ? 'am-ET' : locale === 'om' ? 'en-US' : 'en-US';
  return new Intl.DateTimeFormat(intlLocale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(parsed);
}

export function formatMinorCurrency(
  amountMinor: number,
  currencyCode: CurrencyCode = 'ETB',
  locale: LocaleCode = 'en'
): string {
  const major = amountMinor / 100;
  const intlLocale = locale === 'am' ? 'am-ET' : 'en-US';
  const formatted = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(major);

  if (currencyCode === 'ETB') {
    return locale === 'am' ? `${formatted} ብር` : `ETB ${formatted}`;
  }
  const symbolMap: Record<Exclude<CurrencyCode, 'ETB'>, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
  };
  return `${symbolMap[currencyCode]}${formatted}`;
}

export function isValidEthiopianTin(tin: string): boolean {
  return /^\d{10}$/.test(tin.trim());
}

export function isValidEthiopianPhone(phone: string): boolean {
  return /^(\+251|0)(9|7|11)\d{7,8}$/.test(phone.replace(/[\s\-()]/g, ''));
}

const TRANSLATIONS: Record<LocaleCode, Record<string, string>> = {
  en: {
    'group.workspace': 'Workspace',
    'group.governance': 'Governance & Security',
    'group.commerce': 'Finance & Commerce',
    'group.operations': 'People & Operations',
    'group.intelligence': 'Reporting & System',
    'nav.dashboard': 'Executive Dashboard',
    'nav.notifications': 'Notifications',
    'nav.organization': 'Organization Setup',
    'nav.iam': 'Identity & Access',
    'nav.roles': 'Roles & Permissions',
    'nav.workflows': 'Workflow & Approvals',
    'nav.audit': 'Audit & Compliance',
    'nav.finance': 'Finance & Accounting',
    'nav.procurement': 'Procurement & Suppliers',
    'nav.inventory': 'Inventory & Warehouse',
    'nav.sales': 'Sales & CRM',
    'nav.hr': 'Human Resources',
    'nav.payroll': 'Payroll',
    'nav.projects': 'Projects & Operations',
    'nav.assets': 'Fixed Assets',
    'nav.documents': 'Document Management',
    'nav.reports': 'Reporting & Analytics',
    'nav.system': 'System Administration',
    'topbar.search': 'Search modules, records, audit events...',
    'topbar.demoBanner': 'Demonstration Workspace — Synthetic Ethiopian Sample Data',
    'topbar.liveBanner': 'Connected — Cloud Firestore & Firebase Auth',
    'action.signOut': 'Sign Out',
    'action.exportCsv': 'Export CSV',
    'action.newBranch': 'Add Branch',
    'action.newRole': 'Create Role',
    'action.inviteMember': 'Invite Member',
  },
  am: {
    'group.workspace': 'የስራ ቦታ',
    'group.governance': 'አስተዳደር እና ደህንነት',
    'group.commerce': 'ፋይናንስ እና ንግድ',
    'group.operations': 'ሰው ኃይል እና ኦፕሬሽን',
    'group.intelligence': 'ሪፖርቶች እና ሲስተም',
    'nav.dashboard': 'ዋና ዳሽቦርድ',
    'nav.notifications': 'ማሳወቂያዎች',
    'nav.organization': 'የድርጅት ማዋቀሪያ',
    'nav.iam': 'ተጠቃሚዎች እና መዳረሻ',
    'nav.roles': 'ሚናዎች እና ፈቃዶች',
    'nav.workflows': 'የማጽደቅ ሂደቶች',
    'nav.audit': 'ኦዲት እና ተገዢነት',
    'nav.finance': 'ፋይናንስ እና ሂሳብ',
    'nav.procurement': 'ግዢ እና አቅራቢዎች',
    'nav.inventory': 'እቃ እና መጋዘን',
    'nav.sales': 'ሽያጭ እና ደንበኞች',
    'nav.hr': 'የሰው ኃይል አስተዳደር',
    'nav.payroll': 'የደመወዝ ክፍያ',
    'nav.projects': 'ፕሮጀክቶች እና ስራዎች',
    'nav.assets': 'ቋሚ ንብረቶች',
    'nav.documents': 'የሰነድ አስተዳደር',
    'nav.reports': 'ሪፖርቶች እና ትንተና',
    'nav.system': 'የሲስተም አስተዳደር',
    'topbar.search': 'ሞጁሎችን፣ መዝገቦችን እና ኦዲትን ይፈልጉ...',
    'topbar.demoBanner': 'የሙከራ ሥራ ቦታ — ሰው ሰራሽ የኢትዮጵያ ናሙና ውሂብ',
    'topbar.liveBanner': 'ተገናኝቷል — Cloud Firestore እና Firebase Auth',
    'action.signOut': 'ውጣ',
    'action.exportCsv': 'CSV አውርድ',
    'action.newBranch': 'ቅርንጫፍ ጨምር',
    'action.newRole': 'ሚና ፍጠር',
    'action.inviteMember': 'ተጠቃሚ ጋብዝ',
  },
  om: {
    'group.workspace': 'Bakka Hojii',
    'group.governance': 'Bulchiinsa & Nageenya',
    'group.commerce': 'Faayinaansii & Daldala',
    'group.operations': 'Humna Namaa & Hojii',
    'group.intelligence': 'Gabaasa & Sirna',
    'nav.dashboard': 'Daashboordii Olaanaa',
    'nav.notifications': 'Beeksisoota',
    'nav.organization': 'Qindaa’ina Dhaabbataa',
    'nav.iam': 'Eenyummaa & Hayyama',
    'nav.roles': 'Gahee & Hayyamoota',
    'nav.workflows': 'Adeemsa Mirkaneessaa',
    'nav.audit': 'Odiitii & Seera',
    'nav.finance': 'Faayinaansii & Herrega',
    'nav.procurement': 'Bittaa & Dhiyeessitoota',
    'nav.inventory': 'Kuusaa & Meeshaalee',
    'nav.sales': 'Gurgurtaa & Maamiltoota',
    'nav.hr': 'Humna Namaa',
    'nav.payroll': 'Mindaa',
    'nav.projects': 'Pirojektoota',
    'nav.assets': 'Qabeenya Dhaabbataa',
    'nav.documents': 'Bulchiinsa Sanadaa',
    'nav.reports': 'Gabaasaa & Xiinxala',
    'nav.system': 'Bulchiinsa Sirnaa',
    'topbar.search': 'Moodeelota, galmee fi odiitii barbaadi...',
    'topbar.demoBanner': 'Bakka Hojii Agarsiisaa — Daataa Fakkeenyaa Itoophiyaa',
    'topbar.liveBanner': 'Walqabateera — Cloud Firestore & Firebase Auth',
    'action.signOut': 'Ba’i',
    'action.exportCsv': 'CSV Baasi',
    'action.newBranch': 'Damee Dabali',
    'action.newRole': 'Gahee Uumi',
    'action.inviteMember': 'Miseensa Afeeri',
  },
};

export function t(locale: LocaleCode, key: string, fallback?: string): string {
  return TRANSLATIONS[locale]?.[key] ?? TRANSLATIONS.en[key] ?? fallback ?? key;
}
