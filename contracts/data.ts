/**
 * Data contracts for "An app just for me" — a year in money.
 * Single source of truth for Pipeline, Story Planner, UI, and Ask Your Year.
 */

import {
  DEFAULT_B2B_CATEGORY_LABELS_ZH,
  DEFAULT_GIT_CATEGORY_LABELS_ZH,
  getLocale,
} from './i18n.js';

export const CATEGORIES = [
  'rent',
  'bills',
  'groceries',
  'eating out',
  'takeaway',
  'coffee',
  'transport',
  'travel',
  'shopping',
  'subscriptions',
  'health',
  'fun',
  'gifts',
  'fees',
  'savings',
  'transfers',
  'income',
] as const;

export type Category = (typeof CATEGORIES)[number];

/**
 * Per Section 6.1: "Discretionary" means everything except rent, bills, fees, savings and transfers (and income).
 */
export const NON_DISCRETIONARY_CATEGORIES: ReadonlySet<Category> = new Set<Category>([
  'rent',
  'bills',
  'fees',
  'savings',
  'transfers',
  'income',
]);

export const DISCRETIONARY_CATEGORIES: readonly Category[] = CATEGORIES.filter(
  (c) => !NON_DISCRETIONARY_CATEGORIES.has(c)
);

export function isDiscretionaryCategory(category: Category): boolean {
  return !NON_DISCRETIONARY_CATEGORIES.has(category);
}

export type Direction = 'out' | 'in';

export interface RawSourceRow {
  id: string;
  date: string;
  posted_date: string;
  account: string;
  tran_type: string;
  description: string;
  amount: string;
  currency: string;
}

export interface Transaction {
  id: string;
  date: string; // ISO YYYY-MM-DD
  posted_date?: string; // ISO YYYY-MM-DD
  time?: string; // Optional HH:MM (undefined when CSV has no times)
  account?: 'Credit card' | 'Savings' | string;
  tran_type?: string;
  /**
   * Magnitude in minor units (integer US cents, always >= 0).
   * Direction ("out" | "in") indicates whether money left or entered the account.
   */
  amount_minor: number;
  currency: 'USD' | string;
  direction: Direction;
  raw_description: string;
  /**
   * Privacy-safe, cleaned display merchant/counterparty name (never contains account numbers,
   * card numbers, references, or unmasked full names of individuals).
   */
  merchant: string;
  merchant_confidence: number;
  category: Category;
  /**
   * Optional human-readable B2B department, cost center, or custom category label
   * discovered from the uploaded dataset (e.g. "Cloud & Infrastructure", "R&D", "Enterprise ARR").
   */
  category_label?: string;
  category_confidence: number;
  is_recurring: boolean;
  is_transfer: boolean;
  is_refund: boolean;
  /**
   * Optional foreign currency metadata parsed from inline description.
   */
  fx?: {
    foreign_amount_minor: number;
    foreign_currency: string;
    rate: number;
  };
  source_row: RawSourceRow;
}

export type BusinessArchetype =
  | 'git_code'
  | 'saas_arr'
  | 'ecommerce_gmv'
  | 'enterprise_pnl'
  | 'agency_services'
  | 'ops_supply_chain'
  | 'general_ledger'
  | 'consumer_personal';

export interface BusinessMetadata {
  entity_name: string;
  fiscal_period_label: string;
  archetype: BusinessArchetype;
  archetype_label: string;
  currency_code: string;
  currency_symbol: string;
  milestone_label: string;
  milestone_singular: string;
  outflow_label: string;
  inflow_label: string;
  counterparty_label: string;
  source_files: string[];
  generated_by: 'deterministic' | 'gemini_enriched' | 'managed_agent';
  agent_audit_notes?: string[];
  github_handle?: string;
  github_url?: string;
  avatar_url?: string;
  top_language?: string;
  public_repos_count?: number;
}

export const DEFAULT_GIT_CATEGORY_LABELS: Record<Category, string> = {
  shopping: 'Features & Core Code',
  'eating out': 'Bugfixes & Stability',
  groceries: 'TypeScript & Frontend',
  coffee: 'Architecture & Refactor',
  subscriptions: 'Rust, Go & Systems',
  travel: 'Python, AI & Data',
  transport: 'CI/CD & DevOps',
  fun: 'Open Source & PRs',
  health: 'Tests & Benchmarks',
  bills: 'Backend & APIs',
  takeaway: 'Docs & Specs',
  gifts: 'Tooling & DX',
  rent: 'Monorepo & Infra',
  fees: 'Security & Audits',
  savings: 'Performance Tuning',
  transfers: 'Branch Merges',
  income: 'Releases & Tags',
};

export const DEFAULT_B2B_CATEGORY_LABELS: Record<Category, string> = {
  rent: 'Facilities & Real Estate',
  bills: 'Core Utilities & Telecom',
  groceries: 'Workplace & Office Ops',
  'eating out': 'Client & Team Hospitality',
  takeaway: 'Field & On-Demand Catering',
  coffee: 'Daily Team Fuel & Perks',
  transport: 'Logistics & Fleet',
  travel: 'Global Ops & Executive Travel',
  shopping: 'CapEx, Hardware & Equipment',
  subscriptions: 'Cloud & SaaS Stack',
  health: 'Benefits & Workforce Wellness',
  fun: 'Events, Summits & Offsites',
  gifts: 'Client & Partner Gifting',
  fees: 'Payment Processing & Banking Fees',
  savings: 'Treasury & Capital Reserves',
  transfers: 'Intercompany & Internal Transfers',
  income: 'Revenue & Gross Inflows',
};

export function isGitBusinessMeta(meta?: BusinessMetadata | null): boolean {
  return Boolean(meta && (meta.archetype === 'git_code' || meta.currency_code === 'GIT'));
}

export function getCategoryDisplayLabel(
  category: string,
  customLabels?: Record<string, string>,
  isB2B = false,
  isGit = false
): string {
  const zh = getLocale() === 'zh';
  if (isGit && zh && category in DEFAULT_GIT_CATEGORY_LABELS_ZH) {
    return DEFAULT_GIT_CATEGORY_LABELS_ZH[category as Category];
  }
  if (customLabels && customLabels[category]) {
    if (zh && isB2B && category in DEFAULT_B2B_CATEGORY_LABELS_ZH && customLabels[category] === DEFAULT_B2B_CATEGORY_LABELS[category as Category]) {
      return DEFAULT_B2B_CATEGORY_LABELS_ZH[category as Category];
    }
    return customLabels[category]!;
  }
  if (isGit && category in DEFAULT_GIT_CATEGORY_LABELS) {
    return DEFAULT_GIT_CATEGORY_LABELS[category as Category];
  }
  if (isB2B && category in DEFAULT_B2B_CATEGORY_LABELS) {
    return zh
      ? DEFAULT_B2B_CATEGORY_LABELS_ZH[category as Category]
      : DEFAULT_B2B_CATEGORY_LABELS[category as Category];
  }
  return category;
}

export interface Day {
  date: string; // ISO YYYY-MM-DD (2025-01-01 .. 2026-12-31)
  weekday: number; // 0 = Monday .. 6 = Sunday
  week_index: number; // 0 .. 52 (column in 53x7 grid)
  discretionary_out_minor: number; // Integer minor units of primary activity
  all_out_minor: number; // Integer minor units of all non-transfer "out" activity
  in_minor: number; // Integer minor units of milestone/release "in" activity
  txn_ids: string[];
  is_payday: boolean;
}

export type FactUnit =
  | 'usd_cents'
  | 'usd'
  | 'count'
  | 'days'
  | 'percent'
  | 'ratio'
  | 'year'
  | 'date'
  | 'text';

export interface Fact {
  id: string;
  label: string;
  value: number | string;
  unit: FactUnit;
  /**
   * Deterministic pre-formatted display string produced by the pipeline.
   */
  formatted: string;
  txn_ids: string[];
  computation: string;
}

/**
 * Deterministic money / integer metric formatting helper (integer minor units -> display string).
 * Placed in contracts so pipeline, query executor, and tests use identical formatting.
 */
export function formatMoneyMinor(
  amountMinor: number,
  options: { showCents?: boolean; prefix?: string; isGit?: boolean } = {}
): string {
  const absMinor = Math.abs(Math.round(amountMinor));
  if (options.isGit) {
    const units = Math.round(absMinor / 100);
    const prefix = options.prefix ?? '';
    return `${prefix}${units.toLocaleString('en-US')}`;
  }
  const prefix = options.prefix ?? '$';
  const showCents = options.showCents ?? absMinor % 100 !== 0;
  const dollars = Math.floor(absMinor / 100);
  const cents = absMinor % 100;
  const dollarsFormatted = dollars.toLocaleString('en-US');
  if (showCents) {
    return `${prefix}${dollarsFormatted}.${String(cents).padStart(2, '0')}`;
  }
  return `${prefix}${dollarsFormatted}`;
}

