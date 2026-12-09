/**
 * Deterministic Natural-Language -> `AskQueryDSL` Parser (`src/ask/nl-parser.ts`)
 *
 * Translates plain-English questions about Sam's 2025 into the Section 6.3 Query DSL
 * deterministically for instant offline execution and no-API-key fallback mode.
 * Also provides the structured chip-builder -> `AskQueryDSL` constructor.
 */

import { CATEGORY_LABELS } from '../design/palette.js';
import {
  DEFAULT_B2B_CATEGORY_LABELS,
  DEFAULT_GIT_CATEGORY_LABELS,
  type Category,
  type Direction,
  type Transaction,
} from '../../contracts/data.js';
import {
  bi,
  DEFAULT_GIT_CATEGORY_LABELS_ZH,
  isZh,
  MONTH_LABELS_ZH,
} from '../../contracts/i18n.js';
import type {
  AskQueryDSL,
  QueryFilters,
  QueryGroupBy,
  QueryMeasure,
} from '../../contracts/query.js';
import { CANONICAL_MERCHANT_SPECS } from './executor.js';
import { checkQuestionAnswerability, createDefaultFilters } from './validator.js';

export const MONTH_DAYS_2025 = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function getMonthDays(year: number): readonly number[] {
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return isLeap ? [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] : MONTH_DAYS_2025;
}

export const MONTH_NAMES_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const WEEKDAY_NAMES_FULL = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

interface CategoryPatternRule {
  category: Category;
  patterns: readonly RegExp[];
}

/**
 * Synonym rules for all 17 categories in order of specificity (Consumer + B2B).
 */
const CATEGORY_RULES: readonly CategoryPatternRule[] = [
  {
    category: 'takeaway',
    patterns: [
      /\b(takeaways?|take-aways?|takeouts?|take-outs?|uber\s*eats|food\s+delivery|deliveries|fast\s+food|catering|on-demand\s+catering|field\s+catering)\b/i,
    ],
  },
  {
    category: 'coffee',
    patterns: [
      /\b(coffees?|cafes?|cafés?|espresso|flat\s+whites?|lattes?|cappuccinos?|barista|roasters?|bagels?|team\s+fuel)\b/i,
    ],
  },
  {
    category: 'eating out',
    patterns: [
      /\b(eating\s+out|eat\s+out|dining\s+out|dining|restaurants?|bars?|pubs?|breweries|brewery|drinks|dinners?|lunches|brunch|hospitality|client\s+dinners?|team\s+dinners?)\b/i,
    ],
  },
  {
    category: 'groceries',
    patterns: [
      /\b(groceries|grocery|supermarkets?|food\s+shopping|food\s+shops?|workplace\s+ops|office\s+ops|office\s+supplies|pantry)\b/i,
    ],
  },
  {
    category: 'travel',
    patterns: [
      /\b(travel|travelling|traveling|flights?|airlines?|holidays?|vacations?|trips?|hotels?|accommodations?|getaways?|touring|executive\s+travel|airfare|lodging)\b/i,
    ],
  },
  {
    category: 'transport',
    patterns: [
      /\b(transport|transportation|petrol|fuel|gas\s+station|gas|parking|tolls?|buses|bus|ferry|ferries|trains?|transit|tyres?|tires?|scooters?|rideshares?|uber\s+trips?|uber\s+rides?|logistics|fleet|freight|shipping|courier)\b/i,
    ],
  },
  {
    category: 'bills',
    patterns: [
      /\b(bills?|utilities|utility|power|electricity|electric|energy\s+bills?|mobile\s+plan|phone\s+bills?|phone|internet|broadband|rates|telecom)\b/i,
    ],
  },
  {
    category: 'rent',
    patterns: [/\b(rent|rental|landlord|facilities|real\s+estate|office\s+lease|workspace)\b/i],
  },
  {
    category: 'subscriptions',
    patterns: [
      /\b(subscriptions?|memberships?|recurring\s+apps?|streaming|cloud\s*&\s*saas|cloud|saas|software\s+stack|hosting|infrastructure)\b/i,
    ],
  },
  {
    category: 'health',
    patterns: [
      /\b(health|healthcare|medical|physio|physiotherapy|doctors?|pharmacy|pharmacies|chemist|dentist|dental|optometrist|benefits|wellness|workforce\s+wellness)\b/i,
    ],
  },
  {
    category: 'fun',
    patterns: [
      /\b(fun|entertainment|concerts?|gigs?|movies?|cinema|tickets?|events?|festivals?|games?|gaming|hobbies|summits?|offsites?|conferences?)\b/i,
    ],
  },
  {
    category: 'gifts',
    patterns: [
      /\b(gifts?|presents?|charity|donations?|flowers?|florist|gofundme|client\s+gifting|partner\s+gifting)\b/i,
    ],
  },
  {
    category: 'fees',
    patterns: [
      /\b(fees?|bank\s+fees?|card\s+fees?|tax\s+on\s+interest|withholding\s+tax|irs\s+tax|processing\s+fees?|banking\s+fees?)\b/i,
    ],
  },
  {
    category: 'savings',
    patterns: [
      /\b(savings?|investments?|investing|invested|401k|fidelity|retirement|fxpay|treasury|capital\s+reserves?|reserves)\b/i,
    ],
  },
  {
    category: 'transfers',
    patterns: [
      /\b(transfers?|repayments?|card\s+repayments?|roundups?|round-ups?|intercompany|internal\s+transfers?)\b/i,
    ],
  },
  {
    category: 'income',
    patterns: [
      /\b(income|salary|salaries|wages?|paychecks?|paydays?|earnings?|earned|pacific\s+studio|revenue|inflows?|gross\s+inflows?|arr|mrr|sales|billings|collections)\b/i,
      /\bhow\s+much\s+was\s+i\s+paid\b/i,
      /\bhow\s+much\s+did\s+(i|we)\s+(make|earn|receive)\b/i,
    ],
  },
  {
    category: 'shopping',
    patterns: [
      /\b(shopping|retail|clothes|clothing|electronics|hardware|furniture|books?|music\s+gear|studio\s+gear|synths?|synthesizers?|capex|equipment|procurement)\b/i,
    ],
  },
];

const GIT_CATEGORY_RULES: readonly CategoryPatternRule[] = [
  {
    category: 'eating out',
    patterns: [
      /\b(bugfix|bugfixes|bug\s*fixes?|hotfix|hotfixes|patches|stability|regression|fixes)\b/i,
      /(修复|缺陷|补丁|稳定性)/,
    ],
  },
  {
    category: 'groceries',
    patterns: [
      /\b(typescript|javascript|frontend|front-end|tailwind|css|react|vue|svelte|nextjs|ui|dom)\b/i,
      /(前端|界面)/,
    ],
  },
  {
    category: 'coffee',
    patterns: [/\b(refactor|refactoring|architecture|cleanup|clean-up|modular)\b/i, /(重构|架构)/],
  },
  {
    category: 'subscriptions',
    patterns: [
      /\b(rust|golang|systems|kernel|c\+\+|wasm|webassembly|low-level|compiler)\b/i,
      /(系统底层|内核|编译器)/,
    ],
  },
  {
    category: 'travel',
    patterns: [
      /\b(python|pytorch|tensorflow|llm|llms|ai|ml|machine\s+learning|neural)\b/i,
      /(人工智能|机器学习|大模型|数据科学)/,
    ],
  },
  {
    category: 'transport',
    patterns: [
      /\b(ci\/cd|devops|docker|kubernetes|k8s|github\s+actions|workflows?|pipelines?|deployments?)\b/i,
      /(工程基建|自动化部署|流水线)/,
    ],
  },
  {
    category: 'fun',
    patterns: [
      /\b(open\s+source|oss|pull\s+requests?|prs?|reviews?|upstream)\b/i,
      /(开源协作|代码评审)/,
    ],
  },
  {
    category: 'health',
    patterns: [
      /\b(tests?|testing|unit\s+tests?|e2e|vitest|playwright|jest|benchmarks?|coverage)\b/i,
      /(测试|单测|性能基准)/,
    ],
  },
  {
    category: 'bills',
    patterns: [/\b(backend|back-end|apis?|graphql|rest|rpc|database|sql|server)\b/i, /(后端|接口)/],
  },
  {
    category: 'takeaway',
    patterns: [/\b(docs?|documentation|readme|specs?|changelog|guides?)\b/i, /(文档|规范)/],
  },
  {
    category: 'gifts',
    patterns: [
      /\b(tooling|dx|cli|linter|eslint|prettier|deps|dependencies|chore)\b/i,
      /(工具链|开发体验)/,
    ],
  },
  {
    category: 'rent',
    patterns: [/\b(monorepo|infra|workspaces?|turborepo|pnpm)\b/i, /(基础架构|基础设施)/],
  },
  {
    category: 'fees',
    patterns: [/\b(security|audits?|cve|auth|permissions?|encryption)\b/i, /(安全|审计)/],
  },
  {
    category: 'savings',
    patterns: [/\b(perf|performance|optimization|optimizations|latency)\b/i, /(性能|优化|调优)/],
  },
  {
    category: 'income',
    patterns: [/\b(releases?|tags?|milestones?|versions?|shipped\s+releases?)\b/i, /(发布|版本)/],
  },
  {
    category: 'shopping',
    patterns: [
      /\b(features?|core\s+code|new\s+features?|feat)\b/i,
      /(核心功能|业务代码|新功能|特性)/,
    ],
  },
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GENERIC_CATEGORY_STOPWORDS = new Set([
  'coffee',
  'travel',
  'health',
  'shopping',
  'transport',
  'bills',
  'rent',
  'gifts',
  'savings',
  'income',
  'transfers',
  'fees',
  'fun',
  'groceries',
  'takeaway',
  'subscriptions',
  'cloud',
  'saas',
  'revenue',
  'inflows',
  'facilities',
  'capex',
  'logistics',
  'hospitality',
  'catering',
  'benefits',
  'treasury',
]);

/**
 * Detect mentioned canonical merchants and dynamic dataset merchants in the question.
 */
function extractMerchants(question: string, transactions?: readonly Transaction[]): string[] {
  const norm = question.toLowerCase().replace(/\s+/g, ' ').trim();
  const matched: string[] = [];

  // Special explicit check for FX / international transaction fees
  if (
    /\b(fx\s+fees?|foreign\s+(currency|exchange|transaction)\s+fees?|international\s+(transaction\s+)?fees?|intl\s+(transaction\s+)?fees?)\b/i.test(
      norm
    )
  ) {
    return ['FX Fee'];
  }

  // Sort aliases longest-first so "uber eats" matches before "uber", "sightglass coffee" before "sightglass", etc.
  const aliasPairs: Array<{ alias: string; canonical: string }> = [];
  for (const spec of CANONICAL_MERCHANT_SPECS) {
    aliasPairs.push({
      alias: spec.canonical.toLowerCase(),
      canonical: spec.canonical,
    });
    for (const a of spec.aliases) {
      aliasPairs.push({ alias: a.toLowerCase(), canonical: spec.canonical });
    }
  }

  // Also include dynamic merchants from the active dataset
  if (transactions && transactions.length > 0) {
    const uniqueDynamicMerchants = new Set<string>();
    for (const t of transactions) {
      const m = t.merchant?.trim();
      if (m && m.length >= 3) {
        uniqueDynamicMerchants.add(m);
      }
    }
    for (const m of uniqueDynamicMerchants) {
      const lower = m.toLowerCase();
      if (!GENERIC_CATEGORY_STOPWORDS.has(lower)) {
        aliasPairs.push({ alias: lower, canonical: m });
      }
      if (lower === 'aws') {
        aliasPairs.push({ alias: 'amazon web services', canonical: m });
      } else if (lower === 'google cloud') {
        aliasPairs.push({ alias: 'google cloud platform', canonical: m });
        aliasPairs.push({ alias: 'gcp', canonical: m });
      }
      const stripped = m
        .replace(
          /\b(inc\.?|llc\.?|ltd\.?|corp\.?|corporation|co\.?|limited|gmbh|plc|enterprise)\b/gi,
          ''
        )
        .replace(/[.,]+$/g, '')
        .trim();
      if (
        stripped.length >= 3 &&
        stripped.toLowerCase() !== lower &&
        !GENERIC_CATEGORY_STOPWORDS.has(stripped.toLowerCase())
      ) {
        aliasPairs.push({ alias: stripped.toLowerCase(), canonical: m });
      }
      if (m.includes('/')) {
        const repoSlug = m.split('/').pop()?.trim().toLowerCase() ?? '';
        if (repoSlug.length >= 3 && !GENERIC_CATEGORY_STOPWORDS.has(repoSlug)) {
          aliasPairs.push({ alias: repoSlug, canonical: m });
        }
      }
    }
  }

  aliasPairs.sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, canonical } of aliasPairs) {
    if (matched.some((existing) => existing.toLowerCase() === canonical.toLowerCase())) continue;
    const re = new RegExp(`(?:^|[^a-z0-9_/-])${escapeRegex(alias)}(?=[^a-z0-9_/-]|$)`, 'i');
    if (re.test(norm)) {
      matched.push(canonical);
    }
  }

  return matched;
}

/**
 * Detect mentioned categories (including custom `t.category_label`s) in the question.
 */
function extractCategories(
  question: string,
  transactions?: readonly Transaction[],
  isGit = false
): Category[] {
  const matched: Category[] = [];
  if (isGit) {
    for (const rule of GIT_CATEGORY_RULES) {
      if (rule.patterns.some((re) => re.test(question))) {
        if (!matched.includes(rule.category)) {
          matched.push(rule.category);
        }
      }
    }
  }
  for (const rule of CATEGORY_RULES) {
    if (rule.patterns.some((re) => re.test(question))) {
      if (!matched.includes(rule.category)) {
        matched.push(rule.category);
      }
    }
  }

  // Also check custom category_label values present in the dataset
  if (transactions && transactions.length > 0) {
    const customLabelMap = new Map<string, Category>();
    const defaultsToScan = isGit ? DEFAULT_GIT_CATEGORY_LABELS : DEFAULT_B2B_CATEGORY_LABELS;
    for (const [cat, label] of Object.entries(defaultsToScan)) {
      customLabelMap.set(label.toLowerCase(), cat as Category);
    }
    if (isGit) {
      for (const [cat, label] of Object.entries(DEFAULT_GIT_CATEGORY_LABELS_ZH)) {
        customLabelMap.set(label.toLowerCase(), cat as Category);
      }
    }
    for (const t of transactions) {
      if (t.category_label && t.category_label.trim().length >= 2) {
        customLabelMap.set(t.category_label.trim().toLowerCase(), t.category);
      }
    }
    const qLower = question.toLowerCase();
    for (const [labelLower, cat] of customLabelMap.entries()) {
      if (matched.includes(cat)) continue;
      if (qLower.includes(labelLower)) {
        matched.push(cat);
      }
    }
  }

  return matched;
}

/**
 * Extract date range (`date_from`, `date_to`) from months or quarters in the dataset's year(s).
 */
function extractDateRange(
  question: string,
  year = 2025,
  transactions?: readonly Transaction[]
): {
  date_from: string | null;
  date_to: string | null;
  label: string;
} {
  const q = question.toLowerCase();
  const monthYearMap = new Map<number, number>();
  if (transactions && transactions.length > 0) {
    for (const t of transactions) {
      const y = Number.parseInt(t.date.slice(0, 4), 10);
      const m = Number.parseInt(t.date.slice(5, 7), 10) - 1;
      if (Number.isFinite(y) && m >= 0 && m <= 11 && !monthYearMap.has(m)) {
        monthYearMap.set(m, y);
      }
    }
  }
  const yearForMonth = (m: number): number => monthYearMap.get(m) ?? year;

  // Check quarters first (Q1..Q4)
  if (/\b(q1|first\s+quarter|quarter\s+1)\b/i.test(q) || /(第一季度|一季度)/.test(q)) {
    const qYear = yearForMonth(0);
    return {
      date_from: `${qYear}-01-01`,
      date_to: `${qYear}-03-31`,
      label: bi(`Q1 ${qYear} (1 Jan – 31 Mar)`, `${qYear} 年第一季度（1月–3月）`),
    };
  }
  if (/\b(q2|second\s+quarter|quarter\s+2)\b/i.test(q) || /(第二季度|二季度)/.test(q)) {
    const qYear = yearForMonth(3);
    return {
      date_from: `${qYear}-04-01`,
      date_to: `${qYear}-06-30`,
      label: bi(`Q2 ${qYear} (1 Apr – 30 Jun)`, `${qYear} 年第二季度（4月–6月）`),
    };
  }
  if (/\b(q3|third\s+quarter|quarter\s+3)\b/i.test(q) || /(第三季度|三季度)/.test(q)) {
    const qYear = yearForMonth(6);
    return {
      date_from: `${qYear}-07-01`,
      date_to: `${qYear}-09-30`,
      label: bi(`Q3 ${qYear} (1 Jul – 30 Sep)`, `${qYear} 年第三季度（7月–9月）`),
    };
  }
  if (/\b(q4|fourth\s+quarter|last\s+quarter|quarter\s+4)\b/i.test(q) || /(第四季度|四季度)/.test(q)) {
    const qYear = yearForMonth(9);
    return {
      date_from: `${qYear}-10-01`,
      date_to: `${qYear}-12-31`,
      label: bi(`Q4 ${qYear} (1 Oct – 31 Dec)`, `${qYear} 年第四季度（10月–12月）`),
    };
  }

  // Detect months (0..11) in English or Chinese (e.g. "3月", "11月", "十一月")
  const mentionedMonths: number[] = [];
  for (let m = 0; m < 12; m++) {
    const full = MONTH_NAMES_FULL[m]!.toLowerCase();
    const short = MONTH_NAMES_SHORT[m]!.toLowerCase();

    if (m === 4) {
      // "May": avoid matching auxiliary verb "may I" at start unless preceded by preposition or capitalized
      const hasMayMonth =
        /\b(in|during|for|from|to|until|through|of|between|and)\s+may\b/i.test(question) ||
        /\bMay\b/.test(question) ||
        /\bmay\s+20\d\d\b/i.test(question);
      if (hasMayMonth) {
        mentionedMonths.push(m);
      }
      continue;
    }

    const extraSept = m === 8 ? '|sept' : '';
    const re = new RegExp(`\\b(${full}|${short}${extraSept})\\b`, 'i');
    if (re.test(question)) {
      mentionedMonths.push(m);
    }
  }

  for (const match of question.matchAll(/(?:^|[^\d])(1[0-2]|[1-9])\s*月/g)) {
    const mIdx = Number.parseInt(match[1] ?? '', 10) - 1;
    if (mIdx >= 0 && mIdx <= 11 && !mentionedMonths.includes(mIdx)) {
      mentionedMonths.push(mIdx);
    }
  }

  if (mentionedMonths.length === 1) {
    const m = mentionedMonths[0]!;
    const mYear = yearForMonth(m);
    const monthDays = getMonthDays(mYear);
    const mm = String(m + 1).padStart(2, '0');
    const lastDay = monthDays[m]!;
    return {
      date_from: `${mYear}-${mm}-01`,
      date_to: `${mYear}-${mm}-${String(lastDay).padStart(2, '0')}`,
      label: bi(`1–${lastDay} ${MONTH_NAMES_FULL[m]}`, `${mYear} 年 ${MONTH_LABELS_ZH[m]}`),
    };
  }

  if (mentionedMonths.length >= 2) {
    const first = Math.min(...mentionedMonths);
    const last = Math.max(...mentionedMonths);
    const y1 = yearForMonth(first);
    const y2 = yearForMonth(last);
    const monthDays2 = getMonthDays(y2);
    const mm1 = String(first + 1).padStart(2, '0');
    const mm2 = String(last + 1).padStart(2, '0');
    const lastDay = monthDays2[last]!;
    const fromIso = `${y1}-${mm1}-01`;
    const toIso = `${y2}-${mm2}-${String(lastDay).padStart(2, '0')}`;
    return {
      date_from: fromIso <= toIso ? fromIso : `${year}-${mm1}-01`,
      date_to:
        fromIso <= toIso
          ? toIso
          : `${year}-${mm2}-${String(getMonthDays(year)[last]!).padStart(2, '0')}`,
      label: bi(
        `1 ${MONTH_NAMES_SHORT[first]} – ${lastDay} ${MONTH_NAMES_SHORT[last]}`,
        `${MONTH_LABELS_ZH[first]} – ${MONTH_LABELS_ZH[last]}`
      ),
    };
  }

  return {
    date_from: null,
    date_to: null,
    label: bi(`all of ${year}`, `${year} 全年`),
  };
}

/**
 * Extract weekday filters (`0 = Monday .. 6 = Sunday`).
 */
function extractWeekdays(question: string): {
  weekdays: number[];
  label: string | null;
} {
  const q = question.toLowerCase();

  if (/\b(weekends?|saturdays?\s+and\s+sundays?)\b/i.test(q) || /周末/.test(q)) {
    return { weekdays: [5, 6], label: bi('weekends', '周末') };
  }
  if (
    (/\b(weekdays?|workdays?|monday\s+(to|through)\s+friday)\b/i.test(q) &&
      !/\bby\s+weekday\b/i.test(q)) ||
    /工作日/.test(q)
  ) {
    return { weekdays: [0, 1, 2, 3, 4], label: bi('weekdays', '工作日') };
  }

  const dayPatterns: ReadonlyArray<{ idx: number; re: RegExp; name: string; nameZh: string }> = [
    { idx: 0, re: /\b(mondays?|mon)\b|周一|星期一/i, name: 'Mondays', nameZh: '周一' },
    { idx: 1, re: /\b(tuesdays?|tue|tues)\b|周二|星期二/i, name: 'Tuesdays', nameZh: '周二' },
    { idx: 2, re: /\b(wednesdays?|wed)\b|周三|星期三/i, name: 'Wednesdays', nameZh: '周三' },
    { idx: 3, re: /\b(thursdays?|thu|thur|thurs)\b|周四|星期四/i, name: 'Thursdays', nameZh: '周四' },
    { idx: 4, re: /\b(fridays?|fri)\b|周五|星期五/i, name: 'Fridays', nameZh: '周五' },
    { idx: 5, re: /\b(saturdays?|sat)\b|周六|星期六/i, name: 'Saturdays', nameZh: '周六' },
    { idx: 6, re: /\b(sundays?)\b|周日|星期日|星期天/i, name: 'Sundays', nameZh: '周日' },
  ];

  const weekdays: number[] = [];
  const names: string[] = [];
  for (const d of dayPatterns) {
    if (d.re.test(question)) {
      weekdays.push(d.idx);
      names.push(bi(d.name, d.nameZh));
    }
  }

  if (weekdays.length > 0) {
    return { weekdays, label: names.join(isZh() ? '、' : ' & ') };
  }
  return { weekdays: [], label: null };
}

/**
 * Extract amount thresholds (`over $100`, `under $20`).
 */
function extractAmountBounds(question: string): {
  amount_min: number | null;
  amount_max: number | null;
} {
  let amount_min: number | null = null;
  let amount_max: number | null = null;

  const minMatch = question.match(
    /\b(?:over|more\s+than|above|greater\s+than|at\s+least)\s*\$?\s*(\d+(?:\.\d{1,2})?)\b/i
  );
  if (minMatch && minMatch[1]) {
    amount_min = Math.round(parseFloat(minMatch[1]) * 100);
  }

  const maxMatch = question.match(
    /\b(?:under|less\s+than|below|at\s+most|cheaper\s+than)\s*\$?\s*(\d+(?:\.\d{1,2})?)\b/i
  );
  if (maxMatch && maxMatch[1]) {
    amount_max = Math.round(parseFloat(maxMatch[1]) * 100);
  }

  return { amount_min, amount_max };
}

/**
 * Extract query `measure` (`sum | count | average | max | min | list`).
 */
function extractMeasure(question: string, isGit = false): QueryMeasure {
  const q = question.toLowerCase();

  if (isGit) {
    if (
      /\b(how\s+many|number\s+of|count\s+of)\s+(?:\w+\s+)?(pushes|push\s+sessions?|sessions?|batches|releases?|tags?)\b/i.test(
        q
      ) ||
      /多少(次|个)?(推送|发布|版本|批次)|(推送|发布)了多少/.test(q)
    ) {
      return 'count';
    }
    if (
      /\b(how\s+many|total|number\s+of|count\s+of)\s+(?:\w+\s+)?(commits?|contributions?)\b/i.test(
        q
      ) ||
      /多少(次)?(提交|代码|贡献)|(提交|贡献)了多少|总共.*提交|一共.*提交|总提交/.test(q)
    ) {
      return 'sum';
    }
  }

  if (
    /\b(how\s+many|number\s+of|count\s+of|how\s+often|visits\s+to|times\s+did\s+(?:i|we))\b/i.test(
      q
    ) ||
    (/\b(visits|rides|trips|purchases|transactions|invoices|payments|orders|settlements)\b/i.test(
      q
    ) &&
      /\b(how\s+many|total\s+number|count)\b/i.test(q))
  ) {
    return 'count';
  }
  if (
    /\b(average|avg|typical|mean|per\s+visit|per\s+purchase|per\s+coffee|per\s+trip|per\s+invoice|per\s+order|per\s+push|per\s+batch)\b/i.test(
      q
    ) ||
    /平均/.test(q)
  ) {
    return 'average';
  }
  if (
    /\b(biggest|largest|most\s+expensive|highest|priciest|maximum|max|top\s+single|single\s+biggest|costliest|peak\s+push|biggest\s+push)\b/i.test(
      q
    ) ||
    /(最大|最多|最高|峰值|单次最多)/.test(q)
  ) {
    return 'max';
  }
  if (
    /\b(smallest|cheapest|lowest|least\s+expensive|minimum|min|tiniest)\b/i.test(q) ||
    /(最小|最少|最低)/.test(q)
  ) {
    return 'min';
  }
  if (
    /\b(list\s+all|show\s+all|show\s+me\s+all|every\s+purchase|every\s+commit|which\s+transactions|which\s+commits)\b/i.test(
      q
    ) ||
    /(列出所有|查看全部提交|全部明细)/.test(q)
  ) {
    return 'list';
  }
  return 'sum';
}

/**
 * Extract `group_by` (`none | month | weekday | merchant | category`).
 */
function extractGroupBy(question: string): QueryGroupBy {
  const q = question.toLowerCase();

  if (
    /\b(by\s+month|per\s+month|monthly\s+breakdown|each\s+month|month\s+by\s+month|across\s+months|which\s+month)\b/i.test(
      q
    ) ||
    /(按月|每月|月度|月份趋势|哪个月)/.test(q)
  ) {
    return 'month';
  }
  if (
    /\b(by\s+weekday|by\s+day\s+of\s+(?:the\s+)?week|per\s+weekday|weekday\s+breakdown|which\s+day\s+of\s+(?:the\s+)?week)\b/i.test(
      q
    ) ||
    /(按星期|按周几|星期几|周几)/.test(q)
  ) {
    return 'weekday';
  }
  if (
    /\b(by\s+category|per\s+category|category\s+breakdown|across\s+categories|each\s+category|by\s+department|by\s+cost\s+center|by\s+domain|per\s+domain|domain\s+breakdown|across\s+domains|by\s+stack|by\s+tech\s+stack|by\s+language|by\s+engineering\s+domain)\b/i.test(
      q
    ) ||
    /(按(?:工程)?领域|工程领域|领域分布|按分类|按技术栈|技术栈分布)/.test(q)
  ) {
    return 'category';
  }
  if (
    /\b(by\s+merchant|per\s+merchant|top\s+merchants|merchant\s+breakdown|by\s+shop|by\s+store|by\s+place|by\s+vendor|top\s+vendors|by\s+counterparty|top\s+counterparties|by\s+repo|per\s+repo|by\s+repository|per\s+repository|top\s+repos|top\s+repositories|repo\s+breakdown|which\s+repo|which\s+repository)\b/i.test(
      q
    ) ||
    /(按仓库|哪些仓库|仓库分布|仓库排行|主力仓库|热门仓库)/.test(q)
  ) {
    return 'merchant';
  }
  return 'none';
}

function buildPlainEnglishInterpretation(params: {
  categories: readonly Category[];
  merchants: readonly string[];
  dateLabel: string;
  weekdayLabel: string | null;
  measure: QueryMeasure;
  group_by: QueryGroupBy;
  direction: Direction;
  amount_min: number | null;
  amount_max: number | null;
  isGit?: boolean;
}): string {
  const {
    categories,
    merchants,
    dateLabel,
    weekdayLabel,
    measure,
    group_by,
    direction,
    amount_min,
    amount_max,
    isGit = false,
  } = params;

  if (isZh()) {
    let subject = isGit ? '全部代码提交' : '全部支出';
    if (merchants.length > 0) {
      subject = merchants.join('、');
    } else if (categories.length > 0) {
      subject = categories
        .map(
          (c) =>
            (isGit ? DEFAULT_GIT_CATEGORY_LABELS_ZH[c] : CATEGORY_LABELS[c]) ?? c
        )
        .join('、');
    } else if (direction === 'in') {
      subject = isGit ? '版本发布里程碑' : '全部收入';
    }

    const parts: string[] = [subject];
    if (weekdayLabel) {
      parts.push(`（${weekdayLabel}）`);
    }
    if (amount_min !== null) {
      parts.push(
        isGit ? `高于 ${Math.round(amount_min / 100)} 次提交` : `高于 $${(amount_min / 100).toFixed(0)}`
      );
    }
    if (amount_max !== null) {
      parts.push(
        isGit ? `低于 ${Math.round(amount_max / 100)} 次提交` : `低于 $${(amount_max / 100).toFixed(0)}`
      );
    }

    const measureLabelsZh: Record<QueryMeasure, string> = isGit
      ? {
          sum: direction === 'in' ? '发布影响统计' : '累计提交数',
          count:
            merchants.length > 0
              ? '推送批次次数'
              : direction === 'in'
                ? '版本发布次数'
                : '提交批次总数',
          average: '单批次平均提交数',
          max: '单次最大提交爆发',
          min: '单次最小提交批次',
          list: '匹配提交明细',
        }
      : {
          sum: direction === 'in' ? '总收入' : '总支出',
          count: merchants.length > 0 ? '消费次数' : direction === 'in' ? '入账笔数' : '交易笔数',
          average: '单笔平均金额',
          max: '单笔最大支出',
          min: '单笔最小支出',
          list: '匹配交易明细',
        };

    const groupLabelsZh: Record<QueryGroupBy, string> = {
      none: '',
      month: '，按月份分组',
      weekday: '，按星期分组',
      merchant: isGit ? '，按仓库分组' : '，按商户分组',
      category: isGit ? '，按工程领域分组' : '，按分类分组',
    };

    return `${parts.join(' ')} · ${dateLabel} · ${measureLabelsZh[measure]}${groupLabelsZh[group_by]}。`;
  }

  let subject = isGit ? 'All commits' : 'All spending';
  if (merchants.length > 0) {
    subject = merchants.join(', ');
  } else if (categories.length > 0) {
    subject = categories
      .map((c) => (isGit ? DEFAULT_GIT_CATEGORY_LABELS[c] : CATEGORY_LABELS[c]) ?? c)
      .join(', ');
  } else if (direction === 'in') {
    subject = isGit ? 'Release milestones' : 'All income';
  }

  const parts: string[] = [subject];
  if (weekdayLabel) {
    parts.push(`on ${weekdayLabel}`);
  }
  if (amount_min !== null) {
    parts.push(
      isGit
        ? `over ${Math.round(amount_min / 100)} commits`
        : `over $${(amount_min / 100).toFixed(0)}`
    );
  }
  if (amount_max !== null) {
    parts.push(
      isGit
        ? `under ${Math.round(amount_max / 100)} commits`
        : `under $${(amount_max / 100).toFixed(0)}`
    );
  }

  const measureLabels: Record<QueryMeasure, string> = isGit
    ? {
        sum: direction === 'in' ? 'release impact' : 'total commits',
        count:
          merchants.length > 0
            ? 'number of push sessions'
            : direction === 'in'
              ? 'number of releases'
              : 'number of commit batches',
        average: 'average commits per batch',
        max: 'biggest single commit batch',
        min: 'smallest single commit batch',
        list: 'matching commit batches',
      }
    : {
        sum: direction === 'in' ? 'total received' : 'total spent',
        count:
          merchants.length > 0
            ? 'number of visits'
            : direction === 'in'
              ? 'number of deposits'
              : 'number of purchases',
        average: 'average transaction',
        max: 'single biggest transaction',
        min: 'single smallest transaction',
        list: 'matching transactions',
      };

  const groupLabels: Record<QueryGroupBy, string> = {
    none: '',
    month: ' grouped by month',
    weekday: ' grouped by weekday',
    merchant: isGit ? ' grouped by repository' : ' grouped by merchant',
    category: isGit ? ' grouped by engineering domain' : ' grouped by category',
  };

  return `${parts.join(' ')}, ${dateLabel}, ${measureLabels[measure]}${groupLabels[group_by]}.`;
}

/**
 * Deterministically translate a natural-language question into an `AskQueryDSL`.
 * Supports optional `transactions` so dynamic BYO datasets resolve custom years,
 * vendor/counterparty names, and `category_label`s automatically.
 */
export function parseQuestionToDSL(
  question: string,
  transactions?: readonly Transaction[]
): AskQueryDSL {
  const trimmed = question.trim();
  const isGit = Boolean(transactions && transactions.some((t) => t.currency === 'GIT'));
  const availableYears =
    transactions && transactions.length > 0
      ? Array.from(
          new Set(
            transactions
              .map((t) => Number.parseInt(t.date.slice(0, 4), 10))
              .filter((n) => Number.isFinite(n))
          )
        )
      : [2025];
  const primaryYear = availableYears[0] ?? 2025;

  const answerability = checkQuestionAnswerability(trimmed, undefined, availableYears, isGit);

  if (!answerability.answerable) {
    return {
      filters: createDefaultFilters(),
      measure: 'sum',
      group_by: 'none',
      interpretation:
        answerability.reason_if_not ??
        (isGit
          ? 'This question cannot be answered from the 2026 Git log.'
          : 'This question cannot be answered from the bank CSV.'),
      answerable: false,
      reason_if_not: answerability.reason_if_not,
      suggested_question: answerability.suggested_question,
    };
  }

  const merchants = extractMerchants(trimmed, transactions);
  let categories = extractCategories(trimmed, transactions, isGit);

  // If a specific merchant is matched, prefer filtering by the merchant directly
  // unless the user explicitly asked for a category breakdown
  const group_by = extractGroupBy(trimmed);
  if (merchants.length > 0 && group_by !== 'category') {
    categories = [];
  }

  let direction: Direction = 'out';
  const matchedMerchantIsIncomeOnly =
    merchants.length > 0 &&
    transactions &&
    transactions.length > 0 &&
    (() => {
      const mLower = merchants[0]!.toLowerCase();
      const mTxns = transactions.filter((t) => t.merchant.toLowerCase().includes(mLower));
      return mTxns.length > 0 && mTxns.every((t) => t.direction === 'in');
    })();

  if (
    categories.includes('income') ||
    merchants.includes('Pacific Studio Labs') ||
    matchedMerchantIsIncomeOnly ||
    /\b(salary|salaries|wages?|income|earned|earnings|paychecks?|pacific\s+studio|money\s+in|revenue|inflows?|gross\s+inflows?|arr|mrr|sales|collections)\b/i.test(
      trimmed
    ) ||
    (isGit && (/\b(releases?|tags?|milestones?)\b/i.test(trimmed) || /(发布|版本)/.test(trimmed)))
  ) {
    direction = 'in';
    if (merchants.length === 0 && !categories.includes('income')) {
      categories = ['income'];
    }
  }

  const {
    date_from,
    date_to,
    label: dateLabel,
  } = extractDateRange(trimmed, primaryYear, transactions);
  const { weekdays, label: weekdayLabel } = extractWeekdays(trimmed);
  const { amount_min, amount_max } = extractAmountBounds(trimmed);
  const measure = extractMeasure(trimmed, isGit);

  const filters: QueryFilters = {
    categories,
    merchants,
    date_from,
    date_to,
    weekdays,
    time_from: null,
    time_to: null,
    amount_min,
    amount_max,
    direction,
  };

  const interpretation = buildPlainEnglishInterpretation({
    categories,
    merchants,
    dateLabel,
    weekdayLabel,
    measure,
    group_by,
    direction,
    amount_min,
    amount_max,
    isGit,
  });

  return {
    filters,
    measure,
    group_by,
    interpretation,
    answerable: true,
    reason_if_not: null,
    suggested_question: null,
  };
}

export interface StructuredBuilderSelection {
  category?: Category | '' | null;
  merchant?: string | null;
  /** Month index 0 = Jan .. 11 = Dec, or null for all of 2025 */
  month?: number | null;
  weekdayMode?: 'all' | 'weekends' | 'weekdays';
  measure?: QueryMeasure;
  group_by?: QueryGroupBy;
}

/**
 * Build a deterministic `AskQueryDSL` from the structured no-key fallback chip builder.
 */
export function buildQueryFromSelection(selection: StructuredBuilderSelection): {
  question: string;
  query: AskQueryDSL;
} {
  const categories: Category[] = selection.category ? [selection.category] : [];
  const merchants: string[] =
    selection.merchant && selection.merchant.trim().length > 0 ? [selection.merchant.trim()] : [];

  const direction: Direction = categories.includes('income') ? 'in' : 'out';

  let date_from: string | null = null;
  let date_to: string | null = null;
  let dateLabel = 'all of 2025';

  if (typeof selection.month === 'number' && selection.month >= 0 && selection.month <= 11) {
    const m = selection.month;
    const mm = String(m + 1).padStart(2, '0');
    const lastDay = MONTH_DAYS_2025[m]!;
    date_from = `2025-${mm}-01`;
    date_to = `2025-${mm}-${String(lastDay).padStart(2, '0')}`;
    dateLabel = `1–${lastDay} ${MONTH_NAMES_FULL[m]}`;
  }

  let weekdays: number[] = [];
  let weekdayLabel: string | null = null;
  if (selection.weekdayMode === 'weekends') {
    weekdays = [5, 6];
    weekdayLabel = 'weekends';
  } else if (selection.weekdayMode === 'weekdays') {
    weekdays = [0, 1, 2, 3, 4];
    weekdayLabel = 'weekdays';
  }

  const measure: QueryMeasure = selection.measure ?? 'sum';
  const group_by: QueryGroupBy = selection.group_by ?? 'none';

  const interpretation = buildPlainEnglishInterpretation({
    categories,
    merchants,
    dateLabel,
    weekdayLabel,
    measure,
    group_by,
    direction,
    amount_min: null,
    amount_max: null,
  });

  // Synthesize a clean human-readable question string for the input box
  const subjectText =
    merchants[0] ??
    (categories[0]
      ? (CATEGORY_LABELS[categories[0]] ?? categories[0]).toLowerCase()
      : 'everything');
  const monthText =
    typeof selection.month === 'number' && selection.month >= 0 && selection.month <= 11
      ? ` in ${MONTH_NAMES_FULL[selection.month]}`
      : '';
  const wkText = weekdayLabel ? ` on ${weekdayLabel}` : '';
  const grpText = group_by !== 'none' ? ` by ${group_by}` : '';

  let question = `How much did I spend on ${subjectText}${wkText}${monthText}${grpText}?`;
  if (direction === 'in') {
    question = `How much ${subjectText} did I receive${monthText}${grpText}?`;
  } else if (measure === 'count') {
    question = merchants[0]
      ? `How many times did I visit ${merchants[0]}${wkText}${monthText}${grpText}?`
      : `How many ${subjectText} purchases did I make${wkText}${monthText}${grpText}?`;
  } else if (measure === 'average') {
    question = `What was my average spend on ${subjectText}${wkText}${monthText}${grpText}?`;
  } else if (measure === 'max') {
    question = `What was my biggest ${subjectText} purchase${wkText}${monthText}?`;
  } else if (measure === 'min') {
    question = `What was my smallest ${subjectText} purchase${wkText}${monthText}?`;
  }

  return {
    question,
    query: {
      filters: {
        categories,
        merchants,
        date_from,
        date_to,
        weekdays,
        time_from: null,
        time_to: null,
        amount_min: null,
        amount_max: null,
        direction,
      },
      measure,
      group_by,
      interpretation,
      answerable: true,
      reason_if_not: null,
      suggested_question: null,
    },
  };
}
