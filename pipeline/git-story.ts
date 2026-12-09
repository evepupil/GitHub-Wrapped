import {
  DEFAULT_GIT_CATEGORY_LABELS,
  DEFAULT_GIT_CATEGORY_LABELS_ZH,
  DEVELOPER_ARCHETYPE_ZH,
  isGitBusinessMeta,
  translateMonthName,
  translateWeekdayName,
  type AppLocale,
  type BusinessMetadata,
  type Category,
  type Chapter,
  type DatasetBundle,
  type Fact,
  type StoryPlan,
  type Transaction,
} from '../contracts/index.js';
import { planStory } from '../story/planner.js';
import { computeDays } from './compute-days.js';
import { computeFacts } from './compute-facts.js';

export interface GitHubRepoSummary {
  fullName: string;
  name: string;
  language: string;
  stars: number;
  description?: string;
  pushedAt?: string;
  isOwner?: boolean;
}

export interface GitHubCommitRecord {
  sha: string;
  date: string; // YYYY-MM-DD
  repo: string;
  message: string;
  isRelease?: boolean;
}

export interface RawGitHub2026Profile {
  username: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  profileUrl: string;
  publicReposCount: number;
  followersCount?: number;
  year: number;
  dailyContributions: Record<string, number>;
  repos: GitHubRepoSummary[];
  commits: GitHubCommitRecord[];
  sourceMode: 'github_live' | 'git_log_upload' | 'showcase_fallback';
}

const GITHUB_USERNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;

const RESERVED_GITHUB_PATHS = new Set([
  'settings',
  'orgs',
  'organizations',
  'topics',
  'trending',
  'collections',
  'events',
  'explore',
  'marketplace',
  'pricing',
  'features',
  'login',
  'join',
  'signup',
  'search',
  'notifications',
  'pulls',
  'issues',
  'codespaces',
  'sponsors',
  'about',
]);

/**
 * Strictly validates and extracts a GitHub username from a raw handle, `@handle`,
 * or `https://github.com/<username>` profile/repository URL.
 */
export function parseGitHubUsername(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Please enter a GitHub username or github.com profile URL.');
  }

  let candidate = trimmed.replace(/^@/, '');

  if (
    /^https?:\/\//i.test(candidate) ||
    /^(?:www\.)?github\.com\//i.test(candidate) ||
    candidate.includes('/')
  ) {
    const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    let parsed: URL;
    try {
      parsed = new URL(withProto);
    } catch {
      throw new Error('Invalid GitHub profile URL. Use https://github.com/<username> or a username.');
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only https://github.com/<username> profile links are supported.');
    }

    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw new Error('Please provide a github.com profile link or a GitHub username.');
    }

    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 0) {
      throw new Error('GitHub URL is missing a username (e.g. https://github.com/yyx990803).');
    }

    if (segments[0]?.toLowerCase() === 'users' && segments[1]) {
      candidate = segments[1];
    } else {
      candidate = segments[0]!;
    }
  }

  candidate = candidate.trim();
  if (
    !GITHUB_USERNAME_RE.test(candidate) ||
    RESERVED_GITHUB_PATHS.has(candidate.toLowerCase())
  ) {
    throw new Error(
      `"${candidate}" is not a valid GitHub username. Try e.g. yyx990803 or https://github.com/torvalds.`
    );
  }

  return candidate;
}

export function classifyGitActivityCategory(message: string, language = ''): Category {
  const msg = message.toLowerCase();
  const lang = language.toLowerCase();

  if (/\b(fix|bug|hotfix|patch|resolve|crash|regression|issue)\b/.test(msg)) {
    return 'eating out'; // Bugfixes & Stability
  }
  if (/\b(test|spec|vitest|jest|playwright|e2e|benchmark|coverage|assert)\b/.test(msg)) {
    return 'health'; // Tests & Benchmarks
  }
  if (/\b(doc|docs|readme|changelog|guide|typo|comment|spec)\b/.test(msg)) {
    return 'takeaway'; // Docs & Specs
  }
  if (/\b(ci|cd|workflow|action|docker|deploy|release-ci|pipeline|build|infra)\b/.test(msg)) {
    return 'transport'; // CI/CD & DevOps
  }
  if (/\b(merge pull request|pr\s*#|#\d+\)|co-authored-by|contrib)\b/.test(msg)) {
    return 'fun'; // Open Source & PRs
  }
  if (/\b(refactor|clean|arch|simplify|restructure|perf|optimiz|memory|speed)\b/.test(msg)) {
    return 'coffee'; // Architecture & Refactor
  }
  if (/\b(chore|deps|bump|upgrade|lint|eslint|prettier|tsconfig|config)\b/.test(msg)) {
    return 'gifts'; // Tooling & DX
  }

  if (/\b(rust|go|c|c\+\+|zig|assembly|swift)\b/.test(lang)) {
    return 'subscriptions'; // Rust, Go & Systems
  }
  if (/\b(python|jupyter|cuda|mojo|r|julia)\b/.test(lang)) {
    return 'travel'; // Python, AI & Data
  }
  if (/\b(typescript|javascript|vue|svelte|astro|css|html|tsx|jsx)\b/.test(lang)) {
    return 'groceries'; // TypeScript & Frontend
  }
  if (/\b(java|kotlin|c#|ruby|php|elixir|scala|sql)\b/.test(lang)) {
    return 'bills'; // Backend & APIs
  }

  return 'shopping'; // Features & Core Code
}

function formatPureIntegerMinor(minor: number): string {
  const units = Math.round(Math.abs(minor) / 100);
  return units.toLocaleString('en-US');
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const SYNTHETIC_COMMIT_VERBS = [
  'feat(core): ship incremental module pipeline & reactive state updates',
  'fix(runtime): resolve edge-case race condition in async scheduler',
  'refactor(arch): streamline internal AST & type inference pass',
  'perf(engine): reduce hot-path allocation overhead across batch jobs',
  'test(suite): expand regression & integration coverage for 2026 edge cases',
  'ci(workflows): tighten release matrix & artifact caching pipeline',
  'feat(api): add streaming handler & deterministic error boundary',
  'docs(guides): document 2026 architecture decisions & migration notes',
  'chore(deps): align workspace toolchain & lockfile dependencies',
  'Merge pull request: integrate community patch & review feedback',
] as const;

function deriveDeveloperArchetypeTitle(
  topLang: string,
  activeDays: number,
  totalCommits: number,
  longestStreak: number
): string {
  const lang = topLang.toLowerCase();
  if (longestStreak >= 35 || activeDays >= 260) {
    return 'The Relentless Open-Source Engine';
  }
  if (/rust|c\+\+|c\b|zig|go/.test(lang)) {
    return 'The Systems & Compiler Architect';
  }
  if (/python|jupyter|cuda/.test(lang)) {
    return 'The AI & Intelligence Builder';
  }
  if (/typescript|javascript|vue|svelte/.test(lang)) {
    return totalCommits >= 1000
      ? 'The High-Velocity Full-Stack Architect'
      : 'The Precision Frontend Craftsman';
  }
  return totalCommits >= 800
    ? 'The High-Cadence Code Shipper'
    : 'The Intentional Software Architect';
}

export function buildGit2026StoryBundle(profile: RawGitHub2026Profile): DatasetBundle {
  const year = profile.year || 2026;

  const repos: GitHubRepoSummary[] =
    profile.repos.length > 0
      ? profile.repos
      : [
          {
            fullName: `${profile.username}/core-engine`,
            name: 'core-engine',
            language: 'TypeScript',
            stars: 120,
            isOwner: true,
          },
          {
            fullName: `${profile.username}/dev-toolkit`,
            name: 'dev-toolkit',
            language: 'Rust',
            stars: 48,
            isOwner: true,
          },
          {
            fullName: `${profile.username}/ai-workflows`,
            name: 'ai-workflows',
            language: 'Python',
            stars: 35,
            isOwner: true,
          },
        ];

  const repoLanguageMap = new Map<string, string>();
  for (const r of repos) {
    repoLanguageMap.set(r.fullName.toLowerCase(), r.language || 'TypeScript');
    repoLanguageMap.set(r.name.toLowerCase(), r.language || 'TypeScript');
  }

  // Group real commits by YYYY-MM-DD
  const commitsByDate = new Map<string, GitHubCommitRecord[]>();
  for (const c of profile.commits) {
    if (!c.date.startsWith(`${year}-`)) continue;
    const list = commitsByDate.get(c.date) ?? [];
    list.push(c);
    commitsByDate.set(c.date, list);
  }

  // Ensure every date with real commits is also reflected in dailyContributions
  const dailyMap = new Map<string, number>();
  for (const [d, count] of Object.entries(profile.dailyContributions)) {
    if (d.startsWith(`${year}-`) && count > 0) {
      dailyMap.set(d, Math.round(count));
    }
  }
  for (const [d, list] of commitsByDate.entries()) {
    const existing = dailyMap.get(d) ?? 0;
    if (list.length > existing) {
      dailyMap.set(d, list.length);
    }
  }

  // If user has 0 public contributions in 2026 so far, create at least 1 minimal entry on Jan 15 so charts don't divide by zero
  const hasAny2026Activity = dailyMap.size > 0;
  if (!hasAny2026Activity) {
    const fallbackRepo = repos[0]!;
    dailyMap.set(`${year}-01-15`, 1);
    commitsByDate.set(`${year}-01-15`, [
      {
        sha: 'init2026',
        date: `${year}-01-15`,
        repo: fallbackRepo.fullName,
        message: `chore: initialize ${fallbackRepo.name} workspace (${profile.username} has no public 2026 commits yet)`,
      },
    ]);
  }

  const sortedActiveDates = Array.from(dailyMap.keys()).sort();
  const transactions: Transaction[] = [];
  const releaseDates = new Set<string>();
  let seq = 1;

  // Build weighting across top repos so primary repos get realistic share of unattributed calendar contributions
  const weightedRepos = repos.slice(0, 8);

  for (const isoDate of sortedActiveDates) {
    const totalDayCommits = dailyMap.get(isoDate) ?? 0;
    if (totalDayCommits <= 0) continue;

    const realCommits = commitsByDate.get(isoDate) ?? [];
    let remainingCommits = totalDayCommits;

    // 1. Emit real commit records first
    const maxIndividualReal = Math.min(realCommits.length, 6);
    for (let i = 0; i < maxIndividualReal; i++) {
      const rc = realCommits[i]!;
      const isLastRealWithNoSynthetic =
        i === maxIndividualReal - 1 && realCommits.length >= totalDayCommits;
      const weight = isLastRealWithNoSynthetic
        ? Math.max(1, remainingCommits)
        : 1;
      remainingCommits = Math.max(0, remainingCommits - weight);

      const cleanMsg = rc.message.split('\n')[0]?.trim().slice(0, 120) || 'feat: code update';
      const repoLang =
        repoLanguageMap.get(rc.repo.toLowerCase()) ??
        repos[0]?.language ??
        'TypeScript';
      const cat = classifyGitActivityCategory(cleanMsg, repoLang);
      const catLabel = DEFAULT_GIT_CATEGORY_LABELS[cat];
      const shortSha = rc.sha.slice(0, 7);
      const id = `GIT-${isoDate.replace(/-/g, '')}-${shortSha}-${seq++}`;
      const amountMinor = weight * 100;

      if (
        rc.isRelease ||
        /\b(release|v\d+\.\d+\.\d+|publish|tag)\b/i.test(cleanMsg)
      ) {
        releaseDates.add(isoDate);
      }

      transactions.push({
        id,
        date: isoDate,
        posted_date: isoDate,
        account: repoLang || 'Git',
        tran_type: 'COMMIT',
        amount_minor: amountMinor,
        currency: 'GIT',
        direction: 'out',
        raw_description: `${shortSha} · ${cleanMsg}`,
        merchant: rc.repo,
        merchant_confidence: 1,
        category: cat,
        category_label: catLabel,
        category_confidence: 0.96,
        is_recurring: true,
        is_transfer: false,
        is_refund: false,
        source_row: {
          id,
          date: isoDate,
          posted_date: isoDate,
          account: repoLang || 'Git',
          tran_type: 'COMMIT',
          description: `${rc.repo} — ${cleanMsg}`,
          amount: String(-weight),
          currency: 'GIT',
        },
      });
    }

    // 2. Attribute remaining daily calendar contributions across user's active repositories
    if (remainingCommits > 0) {
      const dayHash = hashSeed(`${profile.username}:${isoDate}`);
      const batchCount = remainingCommits >= 18 ? 3 : remainingCommits >= 5 ? 2 : 1;
      let left = remainingCommits;

      for (let b = 0; b < batchCount; b++) {
        const share =
          b === batchCount - 1
            ? left
            : Math.max(1, Math.round(left * (b === 0 ? 0.62 : 0.55)));
        left -= share;
        if (share <= 0) continue;

        const repoIdx =
          b === 0
            ? dayHash % Math.min(3, weightedRepos.length)
            : (dayHash + b * 3) % weightedRepos.length;
        const targetRepo = weightedRepos[repoIdx] ?? weightedRepos[0]!;
        const syntheticMsg =
          SYNTHETIC_COMMIT_VERBS[(dayHash + b * 7) % SYNTHETIC_COMMIT_VERBS.length]!;
        const cat = classifyGitActivityCategory(
          b === 0 ? targetRepo.language : syntheticMsg,
          targetRepo.language
        );
        const catLabel = DEFAULT_GIT_CATEGORY_LABELS[cat];
        const shortSha = (dayHash + b * 104729).toString(16).slice(0, 7).padStart(7, '0');
        const id = `GIT-${isoDate.replace(/-/g, '')}-${shortSha}-${seq++}`;

        transactions.push({
          id,
          date: isoDate,
          posted_date: isoDate,
          account: targetRepo.language || 'Git',
          tran_type: 'PUSH',
          amount_minor: share * 100,
          currency: 'GIT',
          direction: 'out',
          raw_description: `${shortSha} · ${syntheticMsg} (${share} contribution${share === 1 ? '' : 's'})`,
          merchant: targetRepo.fullName,
          merchant_confidence: 0.95,
          category: cat,
          category_label: catLabel,
          category_confidence: 0.92,
          is_recurring: true,
          is_transfer: false,
          is_refund: false,
          source_row: {
            id,
            date: isoDate,
            posted_date: isoDate,
            account: targetRepo.language || 'Git',
            tran_type: 'PUSH',
            description: `${targetRepo.fullName} — ${syntheticMsg}`,
            amount: String(-share),
            currency: 'GIT',
          },
        });
      }
    }
  }

  // Pick monthly peak shipping days as release/ship milestones if fewer than 6 explicit release tags exist
  if (releaseDates.size < 6) {
    const bestByMonth = new Map<string, { date: string; count: number }>();
    for (const [d, count] of dailyMap.entries()) {
      const ym = d.slice(0, 7);
      const cur = bestByMonth.get(ym);
      if (!cur || count > cur.count) {
        bestByMonth.set(ym, { date: d, count });
      }
    }
    for (const peak of bestByMonth.values()) {
      if (peak.count >= 2 || dailyMap.size <= 12) {
        releaseDates.add(peak.date);
      }
    }
  }

  // Emit release milestone markers (`direction: 'in'`, `category: 'income'`) so `is_payday` & Heartbeat work
  const sortedReleases = Array.from(releaseDates).sort();
  for (const relDate of sortedReleases) {
    const dayCommitCount = dailyMap.get(relDate) ?? 1;
    const primaryRepo = repos[hashSeed(relDate) % Math.min(2, repos.length)] ?? repos[0]!;
    const relId = `REL-${relDate.replace(/-/g, '')}-${seq++}`;
    transactions.push({
      id: relId,
      date: relDate,
      posted_date: relDate,
      account: 'Release',
      tran_type: 'RELEASE',
      amount_minor: Math.max(1, dayCommitCount) * 100,
      currency: 'GIT',
      direction: 'in',
      raw_description: `tag · Shipped release milestone on ${primaryRepo.fullName} (REVENUE/RELEASE PULSE)`,
      merchant: primaryRepo.fullName,
      merchant_confidence: 1,
      category: 'income',
      category_label: 'Releases & Tags',
      category_confidence: 1,
      is_recurring: true,
      is_transfer: false,
      is_refund: false,
      source_row: {
        id: relId,
        date: relDate,
        posted_date: relDate,
        account: 'Release',
        tran_type: 'RELEASE',
        description: `Release milestone — ${primaryRepo.fullName}`,
        amount: String(Math.max(1, dayCommitCount)),
        currency: 'GIT',
      },
    });
  }

  transactions.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const days = computeDays(transactions, year);
  const rawFacts = computeFacts(transactions, days, year, { isB2B: true });

  // Convert money-formatted facts ($X,XXX.XX) into crisp integer commit strings ("3,842") and Git labels
  const FACT_LABEL_OVERRIDES: Record<string, string> = {
    total_spend_usd: 'Total 2026 Contributions',
    discretionary_spend_usd: 'Core Code Contributions',
    total_inflow_usd: 'Milestone Ship Volume',
    net_cashflow_usd: 'Net Code Delta',
    total_transactions_count: 'Commit & Push Batches',
    payday_count: 'Release Milestones',
    active_spend_days_count: 'Active Coding Days',
    no_spend_days_count: 'Rest & Recharge Days',
    longest_spend_streak_days: 'Longest Commit Streak',
    longest_no_spend_streak_days: 'Longest Offline Break',
    top_merchant_name: 'Flagship Repository',
    visits_top_merchant: 'Flagship Repo Pushes',
    spend_top_merchant: 'Flagship Repo Commits',
    avg_spend_top_merchant: 'Avg Commits per Push',
    top_spend_top_merchant: 'Biggest Single Push',
    loudest_day_spend: 'Peak Day Commits',
    loudest_day_date: 'Peak Coding Date',
    big_one_spend: 'Peak Single-Batch Commits',
    big_one_merchant: 'Peak Batch Repository',
    monthly_avg_spend_usd: 'Monthly Avg Commits',
    q1_spend_usd: 'Q1 Commits',
    q4_spend_usd: 'Q4 Commits',
    payday_spike_ratio: 'Release Sprint Surge',
    getaway_spend_usd: 'Peak Sprint Commits',
    getaway_days_count: 'Sprint Active Days',
    getaway_txns_count: 'Sprint Push Batches',
    studio_total_with_gear_spend: 'Core Architecture Commits',
    studio_acoustic_spend: 'Primary Repo Commits',
    studio_largest_single_payment: 'Peak Architecture Push',
    coffee_total_visits: 'Top Repos Push Count',
    coffee_total_spend: 'Combined Repo Commits',
    coffee_merchants_count: 'Active Repositories',
  };

  const facts: Fact[] = rawFacts.map((f) => {
    let formatted = f.formatted;
    if (f.unit === 'usd_cents' || f.unit === 'usd') {
      const numVal = typeof f.value === 'number' ? f.value : Number(f.value) || 0;
      const minorVal = f.unit === 'usd' ? numVal * 100 : numVal;
      formatted = formatPureIntegerMinor(minorVal);
    } else if (typeof formatted === 'string' && /^\$[\d,]+(?:\.\d+)?$/.test(formatted)) {
      const parsed = Number.parseFloat(formatted.replace(/[$,]/g, '')) || 0;
      formatted = Math.round(parsed).toLocaleString('en-US');
    }

    const customCatLabel =
      f.id === 'top_category_name' && typeof f.value === 'string'
        ? DEFAULT_GIT_CATEGORY_LABELS[f.value as Category] ?? formatted
        : null;
    if (customCatLabel) {
      formatted = customCatLabel;
    }

    return {
      ...f,
      label: FACT_LABEL_OVERRIDES[f.id] ?? f.label.replace(/Spend|Outflow/gi, 'Commits'),
      formatted,
    };
  });

  // Determine top language across repos
  const langWeights = new Map<string, number>();
  repos.forEach((r, idx) => {
    if (!r.language) return;
    const weight = Math.max(1, 10 - idx) + Math.min(10, Math.floor((r.stars || 0) / 50));
    langWeights.set(r.language, (langWeights.get(r.language) ?? 0) + weight);
  });
  const topLanguage =
    Array.from(langWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'TypeScript';

  const upsertFact = (fact: Fact) => {
    const existingIdx = facts.findIndex((item) => item.id === fact.id);
    if (existingIdx >= 0) {
      facts[existingIdx] = fact;
    } else {
      facts.push(fact);
    }
  };

  upsertFact({
    id: 'year_number',
    label: 'Coding Year',
    value: year,
    unit: 'year',
    formatted: String(year),
    txn_ids: [],
    computation: 'Target Git contribution year',
  });
  upsertFact({
    id: 'github_handle',
    label: 'GitHub Handle',
    value: `@${profile.username}`,
    unit: 'text',
    formatted: `@${profile.username}`,
    txn_ids: [],
    computation: 'Validated GitHub handle',
  });
  upsertFact({
    id: 'active_repos_count',
    label: 'Active Repositories',
    value: repos.length,
    unit: 'count',
    formatted: repos.length.toLocaleString('en-US'),
    txn_ids: [],
    computation: 'Active public repositories in profile',
  });
  upsertFact({
    id: 'primary_language',
    label: 'Primary Language',
    value: topLanguage,
    unit: 'text',
    formatted: topLanguage,
    txn_ids: [],
    computation: 'Weighted primary repository language',
  });

  const businessMeta: BusinessMetadata = {
    entity_name: profile.displayName || profile.username,
    fiscal_period_label: `${year} GIT LOG`,
    archetype: 'git_code',
    archetype_label: `@${profile.username} · ${topLanguage} & Git ${year}`,
    currency_code: 'GIT',
    currency_symbol: 'COMMITS ',
    milestone_label: 'Release Milestones',
    milestone_singular: 'Release Milestone',
    outflow_label: `Total ${year} Contributions`,
    inflow_label: 'Release & Tag Milestones',
    counterparty_label: 'Repository',
    source_files: [`github.com/${profile.username}`],
    generated_by: 'deterministic',
    github_handle: profile.username,
    github_url: profile.profileUrl,
    avatar_url: profile.avatarUrl,
    top_language: topLanguage,
    public_repos_count: profile.publicReposCount || repos.length,
  };

  const categoryLabels: Record<string, string> = { ...DEFAULT_GIT_CATEGORY_LABELS };

  const basePlanOutput = planStory({
    personName: profile.displayName || profile.username,
    year,
    facts,
    days,
    transactions,
    isB2B: true,
    businessMeta,
    categoryLabels,
  });

  const factMap = new Map(facts.map((f) => [f.id, f]));
  const totalCommitsNum = Math.round(
    ((factMap.get('total_spend_usd')?.value as number) ?? 0) / 100
  );
  const activeDaysNum = Number(factMap.get('active_spend_days_count')?.value ?? 0);
  const longestStreakNum = Number(factMap.get('longest_spend_streak_days')?.value ?? 0);
  const topRepoName = factMap.get('top_merchant_name')?.formatted ?? repos[0]!.fullName;
  const archetypeTitle = deriveDeveloperArchetypeTitle(
    topLanguage,
    activeDaysNum,
    totalCommitsNum,
    longestStreakNum
  );

  // Rewrite every chapter's copy & metric block labels to 100% authentic Git / Code 2026 narrative
  const totalCh = basePlanOutput.plan.chapters.length;
  const gitChapters: Chapter[] = basePlanOutput.plan.chapters.map((ch, idx) => {
    const numPrefix = `${String(idx + 1).padStart(2, '0')} / ${String(totalCh).padStart(2, '0')} · `;

    if (ch.type === 'pour') {
      return {
        ...ch,
        headline: hasAny2026Activity
          ? `{fact:year_number} in {fact:total_spend_usd} contributions.`
          : `{fact:github_handle}: no public commits in {fact:year_number} so far.`,
        body: hasAny2026Activity
          ? `{fact:github_handle} shipped {fact:total_spend_usd} Git contributions across {fact:active_spend_days_count} coding days and {fact:active_repos_count} public repositories, anchored by {fact:top_merchant_name} ({fact:spend_top_merchant} commits).`
          : `No public {fact:year_number} contributions were found for {fact:github_handle} (private commits may be hidden in GitHub profile settings). Try switching to another developer or uploading a local git log CSV.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}THE GIT LOG POUR`,
          subheadline: `{fact:total_spend_usd} contributions · {fact:active_spend_days_count} active coding days.`,
          blocks: [
            {
              label: `Total ${year} Contributions`,
              fact_id: 'total_spend_usd',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: 'Across {fact:active_spend_days_count} active coding days',
              color_role: 'primary',
            },
            {
              label: 'Commit & Push Batches',
              fact_id: 'total_transactions_count',
              sublabel_fact_ids: ['top_merchant_name'],
              sublabel_template: 'Led by {fact:top_merchant_name}',
              color_role: 'secondary',
            },
            {
              label: 'Release Milestones',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['longest_spend_streak_days'],
              sublabel_template: '{fact:longest_spend_streak_days}-day peak streak',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'year_as_squares') {
      return {
        ...ch,
        headline: `{fact:total_spend_usd} commits across {fact:active_spend_days_count} days on the grid.`,
        body: `Coding velocity averaged {fact:monthly_avg_spend_usd} commits/month ({fact:q1_spend_usd} in first quarter vs {fact:q4_spend_usd} in fourth quarter), peaking on {fact:loudest_day_date} with {fact:loudest_day_spend} contributions.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}365 DAYS OF CODE`,
          subheadline: `{fact:active_spend_days_count} coding days · peak {fact:loudest_day_spend} commits on {fact:loudest_day_date}.`,
          blocks: [
            {
              label: 'Release Milestones',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['monthly_avg_spend_usd'],
              sublabel_template: '{fact:monthly_avg_spend_usd} monthly avg commits',
              color_role: 'primary',
            },
            {
              label: 'Peak Coding Day',
              fact_id: 'loudest_day_spend',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['loudest_day_date'],
              sublabel_template: 'Shipped on {fact:loudest_day_date}',
              color_role: 'secondary',
            },
            {
              label: 'Q4 Shipping Push',
              fact_id: 'q4_spend_usd',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: '{fact:active_spend_days_count} active days in 2026',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'your_place') {
      return {
        ...ch,
        headline: `{fact:top_merchant_name}: {fact:spend_top_merchant} commits.`,
        body: `Your flagship repository {fact:top_merchant_name} received pushes across {fact:visits_top_merchant} sessions (every {fact:top_merchant_days_interval} days, peaking on {fact:top_merchant_top_weekday}s).`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}FLAGSHIP REPOSITORY`,
          subheadline: `{fact:visits_top_merchant} push sessions · {fact:spend_top_merchant} total commits.`,
          blocks: [
            {
              label: 'Repo Push Sessions',
              fact_id: 'visits_top_merchant',
              sublabel_fact_ids: ['top_merchant_days_interval', 'top_merchant_top_weekday'],
              sublabel_template: 'Every {fact:top_merchant_days_interval} days · {fact:top_merchant_top_weekday} peak',
              color_role: 'primary',
            },
            {
              label: 'Repository Commits',
              fact_id: 'spend_top_merchant',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['avg_spend_top_merchant'],
              sublabel_template: '{fact:avg_spend_top_merchant} avg commits / session',
              color_role: 'secondary',
            },
            {
              label: 'Biggest Repo Push',
              fact_id: 'top_spend_top_merchant',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['top_merchant_name'],
              sublabel_template: 'Pushed to {fact:top_merchant_name}',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'bespoke' && ch.bespoke_module === 'studio') {
      return {
        ...ch,
        headline: `{fact:studio_total_with_gear_spend} commits in core architecture.`,
        body: `From {fact:studio_first_month} to {fact:studio_last_month} ({fact:studio_months_span} months), {fact:studio_total_with_gear_spend} commits landed across {fact:studio_gear_count} core batches.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}CORE ARCHITECTURE DEEP-DIVE`,
          blocks: ch.params.blocks?.map((b, bIdx) => ({
            ...b,
            label:
              bIdx === 0
                ? 'Core Initiative Commits'
                : bIdx === 1
                  ? 'Primary Repo Volume'
                  : 'Largest Single Merge',
            unit_sup: 'COMMITS ',
          })),
        },
      };
    }

    if (ch.type === 'bespoke' && ch.bespoke_module === 'coffee') {
      return {
        ...ch,
        headline: `{fact:top_merchant_name} ({fact:visits_top_merchant}) vs {fact:second_coffee_merchant_name} ({fact:second_coffee_visits}).`,
        body: `Your top two codebases — {fact:top_merchant_name} ({fact:spend_top_merchant} commits) and {fact:second_coffee_merchant_name} ({fact:second_coffee_spend} commits) — led {fact:coffee_merchants_count} active repositories in {fact:year_number}.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}REPOSITORY RIVALRY`,
          blocks: ch.params.blocks?.map((b, bIdx) => ({
            ...b,
            label:
              bIdx === 0
                ? 'Primary Codebase Pushes'
                : bIdx === 1
                  ? 'Secondary Codebase Pushes'
                  : 'Combined Repo Commits',
          })),
        },
      };
    }

    if (ch.type === 'streak') {
      return {
        ...ch,
        headline: `{fact:longest_spend_streak_days}-day commit streak. {fact:no_spend_days_count} recharge days.`,
        body: `You pushed code for {fact:longest_spend_streak_days} consecutive days out of {fact:active_spend_days_count} active coding days in {fact:year_number}, balanced by {fact:no_spend_days_count} offline recovery days.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}CODING STREAK & CONSISTENCY`,
          blocks: [
            {
              label: 'Longest Commit Streak (Days)',
              fact_id: 'longest_spend_streak_days',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: 'Out of {fact:active_spend_days_count} coding days',
              color_role: 'primary',
            },
            {
              label: 'Offline Recharge Days',
              fact_id: 'no_spend_days_count',
              sublabel_fact_ids: ['longest_no_spend_streak_days'],
              sublabel_template: 'Max {fact:longest_no_spend_streak_days} quiet days in a row',
              color_role: 'secondary',
            },
            {
              label: 'Total Active Coding Days',
              fact_id: 'active_spend_days_count',
              sublabel_fact_ids: ['no_spend_days_count'],
              sublabel_template: 'Across 365 calendar days',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'getaway') {
      return {
        ...ch,
        headline: `Peak Sprint: {fact:getaway_spend_usd} commits in {fact:getaway_days_count} days.`,
        body: `Your highest-density coding sprint ({fact:getaway_date_range}) shipped {fact:getaway_spend_usd} commits across {fact:getaway_txns_count} batches, focused on {fact:getaway_location_name}.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}PEAK CODING SPRINT`,
          blocks: [
            {
              label: 'Sprint Commit Volume',
              fact_id: 'getaway_spend_usd',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['getaway_txns_count'],
              sublabel_template: 'Across {fact:getaway_txns_count} push batches',
              color_role: 'primary',
            },
            {
              label: 'Sprint Window Commits',
              fact_id: 'getaway_days_count',
              sublabel_fact_ids: ['getaway_date_range'],
              sublabel_template: '{fact:getaway_date_range}',
              color_role: 'secondary',
            },
            {
              label: 'Sprint Push Batches',
              fact_id: 'getaway_txns_count',
              sublabel_fact_ids: ['getaway_top_category'],
              sublabel_template: 'Dominated by {fact:getaway_top_category}',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'heartbeat') {
      return {
        ...ch,
        headline: `{fact:payday_spike_ratio} sprint surge across {fact:payday_count} release cycles.`,
        body: `Around {fact:payday_count} release and tag milestones, your five-day shipping cadence surged {fact:payday_spike_ratio} compared to baseline coding days.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}RELEASE & SPRINT CADENCE`,
          blocks: [
            {
              label: 'Release Sprint Surge',
              fact_id: 'payday_spike_ratio',
              sublabel_fact_ids: ['payday_count'],
              sublabel_template: '5-day release window vs baseline',
              color_role: 'primary',
            },
            {
              label: 'Release Milestones',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: 'Shipped across {fact:active_spend_days_count} active days',
              color_role: 'secondary',
            },
          ],
        },
      };
    }

    if (ch.type === 'big_one') {
      return {
        ...ch,
        headline: `{fact:big_one_merchant}: {fact:big_one_spend} commits in a single burst.`,
        body: `Your single heaviest commit burst landed on {fact:big_one_date} in {fact:big_one_merchant} ({fact:big_one_spend} commits — equivalent to {fact:big_one_weeks_equivalent} weeks of baseline velocity).`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}BIGGEST SHIPPING BURST`,
          blocks: [
            {
              label: 'Largest Commit Burst',
              fact_id: 'big_one_spend',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['big_one_date'],
              sublabel_template: 'Shipped on {fact:big_one_date}',
              color_role: 'primary',
            },
            {
              label: 'Peak Calendar Day Total',
              fact_id: 'loudest_day_spend',
              unit_sup: 'COMMITS ',
              sublabel_fact_ids: ['loudest_day_date'],
              sublabel_template: 'Peak day {fact:loudest_day_date}',
              color_role: 'secondary',
            },
          ],
        },
      };
    }

    if (ch.type === 'shatter') {
      return {
        ...ch,
        headline: `{fact:total_spend_usd} commits split by engineering domain.`,
        body: `{fact:top_category_name} led your {fact:year_number} engineering focus at {fact:top_category_share_pct} of total commits across {fact:active_repos_count} repositories and {fact:primary_language} primary stack.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}TECH STACK & COMMIT MIX`,
        },
      };
    }

    if (ch.type === 'personality') {
      return {
        ...ch,
        headline: archetypeTitle,
        body: `{fact:github_handle} combined a {fact:longest_spend_streak_days}-day peak coding streak and {fact:active_spend_days_count} active days with {fact:spend_top_merchant} commits in {fact:top_merchant_name} ({fact:primary_language} primary stack).`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}DEVELOPER ARCHETYPE`,
        },
      };
    }

    if (ch.type === 'one_line') {
      return {
        ...ch,
        headline: `In {fact:year_number}, {fact:github_handle} shipped {fact:total_spend_usd} commits across {fact:active_spend_days_count} coding days, led by {fact:top_merchant_name} ({fact:spend_top_merchant} commits) and a {fact:longest_spend_streak_days}-day streak.`,
        body: `Click any highlighted metric below to inspect the underlying {fact:year_number} Git commits and repository activity.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}2026 IN ONE COMMIT`,
        },
      };
    }

    if (ch.type === 'share_card') {
      return {
        ...ch,
        headline: `{fact:github_handle} · {fact:year_number} Git Wrapped.`,
        body: `Export your high-resolution {fact:year_number} contribution grid poster, explore every day on the full-year calendar, or query your repositories in Ask Code.`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}SHARE YOUR 2026 GIT CARD`,
        },
      };
    }

    return ch;
  });

  const sampleQuestions = [
    `How many commits in ${topRepoName}?`,
    `Show commits by month in ${year}`,
    `Show commits by category`,
    `What was the biggest single commit burst?`,
    `How many commits on weekends?`,
    `What are my top repositories?`,
  ];

  const plan: StoryPlan = {
    ...basePlanOutput.plan,
    person_name: profile.displayName || profile.username,
    year,
    chapters: gitChapters,
    one_line: `In {fact:year_number}, {fact:github_handle} shipped {fact:total_spend_usd} commits across {fact:active_spend_days_count} active days, led by {fact:top_merchant_name} ({fact:spend_top_merchant} commits) with a {fact:longest_spend_streak_days}-day peak streak.`,
    personality: {
      ...basePlanOutput.plan.personality,
      title: archetypeTitle,
      subtitle: `{fact:total_spend_usd} total contributions across {fact:active_spend_days_count} coding days and {fact:payday_count} release milestones, anchored by {fact:top_merchant_name}.`,
    },
    business_meta: businessMeta,
    category_labels: categoryLabels,
    sample_questions: sampleQuestions,
  };

  return {
    transactions,
    days,
    facts,
    plan,
  };
}

/**
 * Built-in offline fallback profile so the app still boots instantaneously
 * even in completely air-gapped or rate-limited environments.
 */
export function buildFallbackShowcaseGitProfile(
  username = 'yyx990803',
  year = 2026
): RawGitHub2026Profile {
  const cleanUser = username.trim() || 'yyx990803';
  const seed = hashSeed(cleanUser);
  const dailyContributions: Record<string, number> = {};
  const startUtc = Date.UTC(year, 0, 1);

  for (let d = 0; d < 343; d++) {
    const cur = new Date(startUtc + d * 86400000);
    const iso = cur.toISOString().slice(0, 10);
    const h = (seed + d * 2654435761) >>> 0;
    const dow = cur.getUTCDay();
    const activeChance = dow === 0 || dow === 6 ? 0.52 : 0.78;
    if ((h % 100) / 100 <= activeChance) {
      const base = 2 + (h % 14);
      const burst = d % 29 === 0 ? 34 + (h % 40) : 0;
      dailyContributions[iso] = base + burst;
    }
  }

  const isEvan = cleanUser.toLowerCase() === 'yyx990803';
  const repos: GitHubRepoSummary[] = isEvan
    ? [
        { fullName: 'vuejs/core', name: 'core', language: 'TypeScript', stars: 48500, isOwner: true },
        { fullName: 'vitejs/vite', name: 'vite', language: 'TypeScript', stars: 71200, isOwner: true },
        { fullName: 'rolldown/rolldown', name: 'rolldown', language: 'Rust', stars: 10800, isOwner: true },
        { fullName: 'oxc-project/oxc', name: 'oxc', language: 'Rust', stars: 13400, isOwner: true },
        { fullName: 'vuejs/vitepress', name: 'vitepress', language: 'TypeScript', stars: 14200, isOwner: true },
      ]
    : [
        { fullName: `${cleanUser}/core-runtime`, name: 'core-runtime', language: 'TypeScript', stars: 420, isOwner: true },
        { fullName: `${cleanUser}/systems-engine`, name: 'systems-engine', language: 'Rust', stars: 215, isOwner: true },
        { fullName: `${cleanUser}/agent-studio`, name: 'agent-studio', language: 'Python', stars: 180, isOwner: true },
        { fullName: `${cleanUser}/ui-blocks`, name: 'ui-blocks', language: 'TypeScript', stars: 95, isOwner: true },
      ];

  return {
    username: cleanUser,
    displayName: isEvan ? 'Evan You' : cleanUser,
    profileUrl: `https://github.com/${cleanUser}`,
    publicReposCount: repos.length,
    year,
    dailyContributions,
    repos,
    commits: [
      {
        sha: 'a84f21c90',
        date: `${year}-02-15`,
        repo: repos[0]!.fullName,
        message: 'feat(compiler): ship Vapor mode reactive block optimization & vapor hydration',
        isRelease: true,
      },
      {
        sha: '7c91e04b2',
        date: `${year}-05-19`,
        repo: repos[1]!.fullName,
        message: 'release: v7.0.0 Environment API & Rolldown native bundler integration',
        isRelease: true,
      },
      {
        sha: '3e109bd44',
        date: `${year}-09-08`,
        repo: repos[2]!.fullName,
        message: 'perf(bundler): parallelize chunk graph codegen in Rust worker pool',
      },
    ],
    sourceMode: 'showcase_fallback',
  };
}

const FACT_LABELS_ZH: Record<string, string> = {
  total_spend_usd: '2026 年度总贡献',
  discretionary_spend_usd: '核心代码提交',
  total_inflow_usd: '版本里程碑体量',
  net_cashflow_usd: '净代码增量',
  total_transactions_count: '提交与推送批次',
  payday_count: '版本发布里程碑',
  active_spend_days_count: '活跃编程天数',
  no_spend_days_count: '离线休整天数',
  longest_spend_streak_days: '最长连续提交天数',
  longest_no_spend_streak_days: '最长离线休息',
  top_merchant_name: '主力旗舰仓库',
  visits_top_merchant: '主力仓库推送频次',
  spend_top_merchant: '主力仓库总提交',
  avg_spend_top_merchant: '单次推送均值',
  top_spend_top_merchant: '单次最大推送',
  loudest_day_spend: '单日最高提交',
  loudest_day_date: '年度最高产日期',
  big_one_spend: '单次最大爆发提交',
  big_one_merchant: '爆发提交所属仓库',
  monthly_avg_spend_usd: '月均提交次数',
  q1_spend_usd: '第一季度提交',
  q4_spend_usd: '第四季度提交',
  payday_spike_ratio: '发版冲刺增幅',
  getaway_spend_usd: '峰值冲刺总提交',
  getaway_days_count: '冲刺活跃天数',
  getaway_txns_count: '冲刺推送批次',
  studio_total_with_gear_spend: '核心架构总提交',
  studio_acoustic_spend: '核心仓库提交',
  studio_largest_single_payment: '单次架构大提交',
  coffee_total_visits: '双主力仓库推送数',
  coffee_total_spend: '双主力合并提交',
  coffee_merchants_count: '活跃仓库数量',
};

/**
 * Deterministically localizes a canonical English Git 2026 DatasetBundle into Simplified Chinese
 * (`zh`) or returns the canonical English (`en`) bundle without any network roundtrip.
 */
export function localizeGitDatasetBundle(
  canonicalBundle: DatasetBundle,
  locale: AppLocale
): DatasetBundle {
  if (locale !== 'zh' || !isGitBusinessMeta(canonicalBundle.plan.business_meta)) {
    return canonicalBundle;
  }

  const meta = canonicalBundle.plan.business_meta!;
  const year = canonicalBundle.plan.year || 2026;
  const topLanguage = meta.top_language ?? 'TypeScript';
  const ghHandle = meta.github_handle ?? canonicalBundle.plan.person_name;

  const localizedFacts: Fact[] = canonicalBundle.facts.map((f) => {
    let formatted = f.formatted;
    if (f.id === 'top_category_name' && typeof f.value === 'string') {
      formatted = DEFAULT_GIT_CATEGORY_LABELS_ZH[f.value as Category] ?? formatted;
    } else if (f.id === 'top_merchant_top_weekday' || f.id.includes('weekday')) {
      formatted = translateWeekdayName(formatted, 'zh');
    } else if (f.id === 'studio_first_month' || f.id === 'studio_last_month') {
      formatted = translateMonthName(formatted, 'zh');
    } else if (f.id === 'getaway_top_category' && typeof f.value === 'string') {
      formatted = DEFAULT_GIT_CATEGORY_LABELS_ZH[f.value as Category] ?? formatted;
    }
    return {
      ...f,
      label: FACT_LABELS_ZH[f.id] ?? f.label,
      formatted,
    };
  });

  const factMap = new Map(localizedFacts.map((f) => [f.id, f]));
  const totalCommitsNum = Math.round(
    ((factMap.get('total_spend_usd')?.value as number) ?? 0) / 100
  );
  const hasActivity = totalCommitsNum > 0;
  const topRepoName = factMap.get('top_merchant_name')?.formatted ?? `${ghHandle}/core`;
  const archetypeTitleZh =
    DEVELOPER_ARCHETYPE_ZH[canonicalBundle.plan.personality.title] ??
    canonicalBundle.plan.personality.title;

  const totalCh = canonicalBundle.plan.chapters.length;
  const localizedChapters: Chapter[] = canonicalBundle.plan.chapters.map((ch, idx) => {
    const numPrefix = `${String(idx + 1).padStart(2, '0')} / ${String(totalCh).padStart(2, '0')} · `;

    if (ch.type === 'pour') {
      return {
        ...ch,
        headline: hasActivity
          ? `{fact:year_number} 年，共 {fact:total_spend_usd} 次代码贡献。`
          : `{fact:github_handle} 在 {fact:year_number} 年暂无公开提交。`,
        body: hasActivity
          ? `{fact:github_handle} 在 {fact:active_spend_days_count} 个编程日与 {fact:active_repos_count} 个公开仓库中累计完成 {fact:total_spend_usd} 次 Git 贡献，主力仓库为 {fact:top_merchant_name}（{fact:spend_top_merchant} 次提交）。`
          : `在 {fact:github_handle} 主页暂未检索到 {fact:year_number} 年公开贡献（私密提交可能未在 GitHub 个人设置中开启展示）。你可以切换其他开发者或拖入本地 git log CSV。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}年度提交洪流`,
          subheadline: `{fact:total_spend_usd} 次贡献 · {fact:active_spend_days_count} 个活跃编程日。`,
          blocks: [
            {
              label: `${year} 年度总贡献`,
              fact_id: 'total_spend_usd',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: '分布于 {fact:active_spend_days_count} 个活跃编程日',
              color_role: 'primary',
            },
            {
              label: '提交与推送批次',
              fact_id: 'total_transactions_count',
              sublabel_fact_ids: ['top_merchant_name'],
              sublabel_template: '核心主力 {fact:top_merchant_name}',
              color_role: 'secondary',
            },
            {
              label: '版本发布里程碑',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['longest_spend_streak_days'],
              sublabel_template: '最长连续提交 {fact:longest_spend_streak_days} 天',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'year_as_squares') {
      return {
        ...ch,
        headline: `全年 {fact:active_spend_days_count} 天点亮代码矩阵，累计 {fact:total_spend_usd} 次提交。`,
        body: `月均输出 {fact:monthly_avg_spend_usd} 次提交（第一季度 {fact:q1_spend_usd} 次 vs 第四季度 {fact:q4_spend_usd} 次），年度最高产日为 {fact:loudest_day_date}，单日狂飙 {fact:loudest_day_spend} 次贡献。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}365 天代码方阵`,
          subheadline: `{fact:active_spend_days_count} 个活跃日 · 峰值日 {fact:loudest_day_date}（{fact:loudest_day_spend} 次提交）。`,
          blocks: [
            {
              label: '版本发布里程碑',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['monthly_avg_spend_usd'],
              sublabel_template: '月均 {fact:monthly_avg_spend_usd} 次提交',
              color_role: 'primary',
            },
            {
              label: '年度最高产单日',
              fact_id: 'loudest_day_spend',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['loudest_day_date'],
              sublabel_template: '创于 {fact:loudest_day_date}',
              color_role: 'secondary',
            },
            {
              label: '第四季度冲刺',
              fact_id: 'q4_spend_usd',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: '全年共 {fact:active_spend_days_count} 个活跃日',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'your_place') {
      return {
        ...ch,
        headline: `{fact:top_merchant_name}：{fact:spend_top_merchant} 次提交。`,
        body: `你的头号主力仓库 {fact:top_merchant_name} 全年共记录 {fact:visits_top_merchant} 次推送批次（平均每 {fact:top_merchant_days_interval} 天推送一次，最常在{fact:top_merchant_top_weekday}发力）。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}头号旗舰仓库`,
          subheadline: `{fact:visits_top_merchant} 次推送批次 · 累计 {fact:spend_top_merchant} 次提交。`,
          blocks: [
            {
              label: '仓库推送频次',
              fact_id: 'visits_top_merchant',
              sublabel_fact_ids: ['top_merchant_days_interval', 'top_merchant_top_weekday'],
              sublabel_template: '平均每 {fact:top_merchant_days_interval} 天 · 高峰在{fact:top_merchant_top_weekday}',
              color_role: 'primary',
            },
            {
              label: '主力仓库提交量',
              fact_id: 'spend_top_merchant',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['avg_spend_top_merchant'],
              sublabel_template: '平均每次推送 {fact:avg_spend_top_merchant} 次提交',
              color_role: 'secondary',
            },
            {
              label: '单次最大推送',
              fact_id: 'top_spend_top_merchant',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['top_merchant_name'],
              sublabel_template: '推送至 {fact:top_merchant_name}',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'bespoke' && ch.bespoke_module === 'studio') {
      return {
        ...ch,
        headline: `核心架构攻坚：累计 {fact:studio_total_with_gear_spend} 次提交。`,
        body: `从 {fact:studio_first_month} 到 {fact:studio_last_month}（跨度 {fact:studio_months_span} 个月），共在 {fact:studio_gear_count} 个核心研发批次中落地 {fact:studio_total_with_gear_spend} 次提交。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}核心架构深度剖析`,
          blocks: ch.params.blocks?.map((b, bIdx) => ({
            ...b,
            label:
              bIdx === 0 ? '核心工程总提交' : bIdx === 1 ? '主力模块体量' : '单次最大合并',
            unit_sup: '次提交 ',
          })),
        },
      };
    }

    if (ch.type === 'bespoke' && ch.bespoke_module === 'coffee') {
      return {
        ...ch,
        headline: `{fact:top_merchant_name}（{fact:visits_top_merchant}）对决 {fact:second_coffee_merchant_name}（{fact:second_coffee_visits}）。`,
        body: `两大核心代码库 — {fact:top_merchant_name}（{fact:spend_top_merchant} 次提交）与 {fact:second_coffee_merchant_name}（{fact:second_coffee_spend} 次提交）— 领跑你 {fact:year_number} 年的 {fact:coffee_merchants_count} 个活跃仓库。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}双主力仓库对决`,
          blocks: ch.params.blocks?.map((b, bIdx) => ({
            ...b,
            label:
              bIdx === 0 ? '第一主力推送数' : bIdx === 1 ? '第二主力推送数' : '双仓库合并提交',
          })),
        },
      };
    }

    if (ch.type === 'streak') {
      return {
        ...ch,
        headline: `最长连续提交 {fact:longest_spend_streak_days} 天，离线休整 {fact:no_spend_days_count} 天。`,
        body: `你在 {fact:year_number} 年的 {fact:active_spend_days_count} 个活跃编程日中，创下了连续 {fact:longest_spend_streak_days} 天不间断写代码的纪录，同时保留了 {fact:no_spend_days_count} 天充电休息。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}连击纪录与编程耐力`,
          blocks: [
            {
              label: '最长连续提交（天）',
              fact_id: 'longest_spend_streak_days',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: '全年共 {fact:active_spend_days_count} 个编程日',
              color_role: 'primary',
            },
            {
              label: '离线充电天数',
              fact_id: 'no_spend_days_count',
              sublabel_fact_ids: ['longest_no_spend_streak_days'],
              sublabel_template: '最长连续休息 {fact:longest_no_spend_streak_days} 天',
              color_role: 'secondary',
            },
            {
              label: '全年活跃编程日',
              fact_id: 'active_spend_days_count',
              sublabel_fact_ids: ['no_spend_days_count'],
              sublabel_template: '全年 365 天日历统计',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'getaway') {
      return {
        ...ch,
        headline: `高密度冲刺期：{fact:getaway_days_count} 天内产出 {fact:getaway_spend_usd} 次提交。`,
        body: `你年度最集中的代码冲刺窗口（{fact:getaway_date_range}）累计交付 {fact:getaway_spend_usd} 次提交，覆盖 {fact:getaway_txns_count} 个推送批次，聚焦于 {fact:getaway_location_name}。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}年度高能冲刺窗口`,
          blocks: [
            {
              label: '冲刺期提交总量',
              fact_id: 'getaway_spend_usd',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['getaway_txns_count'],
              sublabel_template: '共 {fact:getaway_txns_count} 个推送批次',
              color_role: 'primary',
            },
            {
              label: '冲刺活跃天数',
              fact_id: 'getaway_days_count',
              sublabel_fact_ids: ['getaway_date_range'],
              sublabel_template: '{fact:getaway_date_range}',
              color_role: 'secondary',
            },
            {
              label: '冲刺推送批次',
              fact_id: 'getaway_txns_count',
              sublabel_fact_ids: ['getaway_top_category'],
              sublabel_template: '核心方向：{fact:getaway_top_category}',
              color_role: 'tertiary',
            },
          ],
        },
      };
    }

    if (ch.type === 'heartbeat') {
      return {
        ...ch,
        headline: `跨越 {fact:payday_count} 个发布周期，冲刺提交峰值达日常 {fact:payday_spike_ratio}。`,
        body: `围绕 {fact:payday_count} 个重要版本发布与 Tag 里程碑，你在发版前后五天内的代码输出节奏飙升至日常基线的 {fact:payday_spike_ratio}。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}发版节奏与心率脉冲`,
          blocks: [
            {
              label: '发版窗口冲刺倍率',
              fact_id: 'payday_spike_ratio',
              sublabel_fact_ids: ['payday_count'],
              sublabel_template: '发版五日窗口 vs 日常基线',
              color_role: 'primary',
            },
            {
              label: '版本发布里程碑',
              fact_id: 'payday_count',
              sublabel_fact_ids: ['active_spend_days_count'],
              sublabel_template: '分布于 {fact:active_spend_days_count} 个活跃日',
              color_role: 'secondary',
            },
          ],
        },
      };
    }

    if (ch.type === 'big_one') {
      return {
        ...ch,
        headline: `{fact:big_one_merchant}：单次爆发 {fact:big_one_spend} 次提交。`,
        body: `你年度最猛烈的一次代码提交爆发发生在 {fact:big_one_date} 的 {fact:big_one_merchant}（单批次 {fact:big_one_spend} 次提交 — 相当于日常 {fact:big_one_weeks_equivalent} 周的输出体量）。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}年度单次最大爆发`,
          blocks: [
            {
              label: '单批次最高爆发',
              fact_id: 'big_one_spend',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['big_one_date'],
              sublabel_template: '推送于 {fact:big_one_date}',
              color_role: 'primary',
            },
            {
              label: '单日最高总贡献',
              fact_id: 'loudest_day_spend',
              unit_sup: '次提交 ',
              sublabel_fact_ids: ['loudest_day_date'],
              sublabel_template: '最高产日 {fact:loudest_day_date}',
              color_role: 'secondary',
            },
          ],
        },
      };
    }

    if (ch.type === 'shatter') {
      return {
        ...ch,
        headline: `{fact:total_spend_usd} 次提交按工程领域拆解。`,
        body: `{fact:top_category_name} 领跑你 {fact:year_number} 年的研发投入，占总提交的 {fact:top_category_share_pct}，横跨 {fact:active_repos_count} 个仓库与 {fact:primary_language} 主力技术栈。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}技术栈与工程领域分布`,
        },
      };
    }

    if (ch.type === 'personality') {
      return {
        ...ch,
        headline: archetypeTitleZh,
        body: `{fact:github_handle} 以 {fact:longest_spend_streak_days} 天连击纪录与 {fact:active_spend_days_count} 个活跃日，在主力仓库 {fact:top_merchant_name} 斩获 {fact:spend_top_merchant} 次提交（{fact:primary_language} 主力技术栈）。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}年度开发者人格画像`,
        },
      };
    }

    if (ch.type === 'one_line') {
      return {
        ...ch,
        headline: `在 {fact:year_number} 年，{fact:github_handle} 于 {fact:active_spend_days_count} 个编程日交付 {fact:total_spend_usd} 次提交，主力仓库 {fact:top_merchant_name}（{fact:spend_top_merchant} 次），最长连击 {fact:longest_spend_streak_days} 天。`,
        body: `点击下方任意高亮数据，即可立刻追溯对应的 {fact:year_number} 年真实 Git 提交明细与仓库记录。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}一句话总结 2026`,
        },
      };
    }

    if (ch.type === 'share_card') {
      return {
        ...ch,
        headline: `{fact:github_handle} · {fact:year_number} 年度代码报告。`,
        body: `导出你的高分辨率 {fact:year_number} 贡献矩阵海报，在全年交互日历中逐日探索，或进入代码问答随时检索任意仓库。`,
        params: {
          ...ch.params,
          kicker: `${numPrefix}生成你的 2026 代码海报`,
        },
      };
    }

    return ch;
  });

  const localizedTxns: Transaction[] = canonicalBundle.transactions.map((t) => ({
    ...t,
    category_label: DEFAULT_GIT_CATEGORY_LABELS_ZH[t.category] ?? t.category_label,
  }));

  const localizedMeta: BusinessMetadata = {
    ...meta,
    fiscal_period_label: `${year} 代码日志`,
    archetype_label: `@${ghHandle} · ${topLanguage} & Git ${year}`,
    currency_symbol: '次提交 ',
    milestone_label: '版本发布里程碑',
    milestone_singular: '发布里程碑',
    outflow_label: `${year} 年度总贡献`,
    inflow_label: '版本发布与 Tag',
    counterparty_label: '代码仓库',
  };

  const sampleQuestionsZh = [
    `在 ${topRepoName} 提交了多少次？`,
    `按月份查看 ${year} 年提交趋势`,
    `按仓库查看提交分布`,
    `按工程领域查看提交分布`,
    `周末提交了多少次？`,
    `单次最多提交是哪天？`,
  ];

  return {
    transactions: localizedTxns,
    days: canonicalBundle.days,
    facts: localizedFacts,
    plan: {
      ...canonicalBundle.plan,
      chapters: localizedChapters,
      one_line: `在 {fact:year_number} 年，{fact:github_handle} 在 {fact:active_spend_days_count} 个活跃日交付 {fact:total_spend_usd} 次提交，主力仓库 {fact:top_merchant_name}（{fact:spend_top_merchant} 次），最长连击 {fact:longest_spend_streak_days} 天。`,
      personality: {
        ...canonicalBundle.plan.personality,
        title: archetypeTitleZh,
        subtitle: `全年共 {fact:total_spend_usd} 次贡献，覆盖 {fact:active_spend_days_count} 个活跃日与 {fact:payday_count} 个发布里程碑，核心聚焦 {fact:top_merchant_name}。`,
      },
      business_meta: localizedMeta,
      category_labels: { ...DEFAULT_GIT_CATEGORY_LABELS_ZH },
      sample_questions: sampleQuestionsZh,
    },
  };
}
