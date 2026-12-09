import type { Category } from './data.js';

export type AppLocale = 'en' | 'zh';

const STORAGE_KEY = 'git_story_locale';

export const DEFAULT_GIT_CATEGORY_LABELS_ZH: Record<Category, string> = {
  shopping: '核心功能与业务代码',
  'eating out': 'Bug 修复与稳定性',
  groceries: 'TypeScript 与前端',
  coffee: '架构与重构',
  subscriptions: 'Rust / Go 与系统底层',
  travel: 'Python / AI 与数据',
  transport: 'CI/CD 与工程基建',
  fun: '开源协作与 PR',
  health: '测试与性能基准',
  bills: '后端与 API',
  takeaway: '文档与规范',
  gifts: '工具链与开发体验',
  rent: 'Monorepo 与基础架构',
  fees: '安全与审计',
  savings: '性能调优',
  transfers: '分支合并',
  income: '版本发布与 Tag',
};

export const DEFAULT_B2B_CATEGORY_LABELS_ZH: Record<Category, string> = {
  rent: '办公场地与不动产',
  bills: '基础设施与通讯',
  groceries: '行政与日常运营',
  'eating out': '客户与团队招待',
  takeaway: '外勤与即时餐饮',
  coffee: '团队福利与咖啡',
  transport: '物流与交通车队',
  travel: '全球差旅与出差',
  shopping: '资本支出与硬件设备',
  subscriptions: '云服务与 SaaS 订阅',
  health: '员工健康与福利',
  fun: '活动、峰会与团建',
  gifts: '客户与合作伙伴礼赠',
  fees: '支付手续费与银行费用',
  savings: '资金储备与理财',
  transfers: '内部转账与往来',
  income: '营收与总流入',
};

export const WEEKDAY_LABELS_ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;
export const MONTH_LABELS_ZH = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
] as const;

export const DEVELOPER_ARCHETYPE_ZH: Record<string, string> = {
  'The Relentless Open-Source Engine': '永动机级开源引擎',
  'The Systems & Compiler Architect': '系统底层与编译器架构师',
  'The AI & Intelligence Builder': 'AI 与智能体构建者',
  'The High-Velocity Full-Stack Architect': '高产全栈代码架构师',
  'The Precision Frontend Craftsman': '精密前端体验工匠',
  'The High-Cadence Code Shipper': '高频迭代代码交付者',
  'The Intentional Software Architect': '克制而笃定的软件架构师',
};

type LocaleListener = (locale: AppLocale) => void;
const listeners = new Set<LocaleListener>();

function detectInitialLocale(): AppLocale {
  if (typeof window === 'undefined') {
    return 'en';
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const paramLang = (params.get('lang') ?? '').toLowerCase();
    if (paramLang === 'zh' || paramLang === 'zh-cn' || paramLang === 'cn') {
      return 'zh';
    }
    if (paramLang === 'en' || paramLang === 'en-us') {
      return 'en';
    }
    if (typeof navigator !== 'undefined' && navigator.webdriver) {
      return 'en';
    }
    const saved = window.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') {
      return saved;
    }
    if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('zh')) {
      return 'zh';
    }
  } catch {
    // Ignore storage/URL read failures in restricted iframe contexts
  }
  return 'en';
}

let currentLocale: AppLocale = detectInitialLocale();

if (typeof document !== 'undefined') {
  document.documentElement.lang = currentLocale === 'zh' ? 'zh-CN' : 'en';
}

export function getLocale(): AppLocale {
  return currentLocale;
}

export function isZh(locale: AppLocale = currentLocale): boolean {
  return locale === 'zh';
}

export function bi(enText: string, zhText: string, locale: AppLocale = currentLocale): string {
  return locale === 'zh' ? zhText : enText;
}

export function setLocale(next: AppLocale): void {
  if (next === currentLocale) return;
  currentLocale = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
    }
  } catch {
    // Ignore storage write errors in private/sandboxed iframes
  }
  for (const fn of listeners) {
    fn(next);
  }
}

export function onLocaleChange(listener: LocaleListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function translateWeekdayName(weekday: string, locale: AppLocale = currentLocale): string {
  if (locale !== 'zh') return weekday;
  const map: Record<string, string> = {
    monday: '周一',
    mon: '周一',
    tuesday: '周二',
    tue: '周二',
    wednesday: '周三',
    wed: '周三',
    thursday: '周四',
    thu: '周四',
    friday: '周五',
    fri: '周五',
    saturday: '周六',
    sat: '周六',
    sunday: '周日',
    sun: '周日',
  };
  return map[weekday.trim().toLowerCase()] ?? weekday;
}

export function translateMonthName(month: string, locale: AppLocale = currentLocale): string {
  if (locale !== 'zh') return month;
  const map: Record<string, string> = {
    jan: '1月',
    january: '1月',
    feb: '2月',
    february: '2月',
    mar: '3月',
    march: '3月',
    apr: '4月',
    april: '4月',
    may: '5月',
    jun: '6月',
    june: '6月',
    jul: '7月',
    july: '7月',
    aug: '8月',
    august: '8月',
    sep: '9月',
    sept: '9月',
    september: '9月',
    oct: '10月',
    october: '10月',
    nov: '11月',
    november: '11月',
    dec: '12月',
    december: '12月',
  };
  return map[month.trim().toLowerCase()] ?? month;
}

export function translateGitCategoryLabel(
  category: string,
  fallbackLabel?: string,
  locale: AppLocale = currentLocale
): string {
  if (locale === 'zh') {
    if (category in DEFAULT_GIT_CATEGORY_LABELS_ZH) {
      return DEFAULT_GIT_CATEGORY_LABELS_ZH[category as Category];
    }
  }
  return fallbackLabel ?? category;
}
