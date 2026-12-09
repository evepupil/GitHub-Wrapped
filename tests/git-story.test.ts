import { describe, expect, it } from 'vitest';
import { isGitBusinessMeta, setLocale } from '../contracts/index.js';
import {
  buildFallbackShowcaseGitProfile,
  buildGit2026StoryBundle,
  localizeGitDatasetBundle,
  parseGitHubUsername,
} from '../pipeline/git-story.js';
import { verifyFactPlaceholders } from '../pipeline/ingest-business.js';
import { answerQuestionDeterministically } from '../src/ask/index.js';

describe('Git Story 2026 Pipeline, URL Validation & Code Query Engine', () => {
  it('validates GitHub handles and github.com URLs while blocking non-github hosts and reserved paths', () => {
    expect(parseGitHubUsername('yyx990803')).toBe('yyx990803');
    expect(parseGitHubUsername('@torvalds')).toBe('torvalds');
    expect(parseGitHubUsername('https://github.com/shadcn')).toBe('shadcn');
    expect(parseGitHubUsername('https://www.github.com/karpathy/nanoGPT?tab=readme')).toBe(
      'karpathy'
    );
    expect(parseGitHubUsername('github.com/yyx990803/core')).toBe('yyx990803');

    expect(() => parseGitHubUsername('https://evil.example.com/torvalds')).toThrow();
    expect(() => parseGitHubUsername('http://127.0.0.1:3000/torvalds')).toThrow();
    expect(() => parseGitHubUsername('https://github.com/settings/profile')).toThrow();
    expect(() => parseGitHubUsername('javascript:alert(1)')).toThrow();
    expect(() => parseGitHubUsername('')).toThrow();
  });

  it('builds a complete 365-day 2026 Git Story bundle with 100% fact-verified copy and zero dollar formatting', () => {
    const profile = buildFallbackShowcaseGitProfile('yyx990803', 2026);
    const bundle = buildGit2026StoryBundle(profile);

    expect(bundle.plan.year).toBe(2026);
    expect(bundle.days.length).toBe(365);
    expect(bundle.days[0]?.date).toBe('2026-01-01');
    expect(bundle.days[364]?.date).toBe('2026-12-31');
    expect(isGitBusinessMeta(bundle.plan.business_meta)).toBe(true);
    expect(bundle.plan.business_meta?.github_handle).toBe('yyx990803');
    expect(bundle.plan.chapters.length).toBeGreaterThanOrEqual(10);

    const factMap = new Map(bundle.facts.map((f) => [f.id, f]));
    const totalCommitsFact = factMap.get('total_spend_usd');
    expect(totalCommitsFact).toBeDefined();
    expect(totalCommitsFact?.formatted).not.toContain('$');
    expect(totalCommitsFact?.formatted).not.toContain('.00');

    expect(verifyFactPlaceholders(bundle.plan.one_line, factMap, '').valid).toBe(true);
    expect(verifyFactPlaceholders(bundle.plan.personality.subtitle, factMap, '').valid).toBe(true);

    for (const ch of bundle.plan.chapters) {
      if (ch.headline) {
        expect(verifyFactPlaceholders(ch.headline, factMap, '').valid).toBe(true);
      }
      if (ch.body) {
        expect(verifyFactPlaceholders(ch.body, factMap, '').valid).toBe(true);
      }
    }
  });

  it('answers natural-language English & Chinese Git 2026 queries deterministically with integer commit counts', () => {
    const profile = buildFallbackShowcaseGitProfile('yyx990803', 2026);
    const bundle = buildGit2026StoryBundle(profile);

    const totalRes = answerQuestionDeterministically(
      'How many commits did I push in 2026?',
      bundle.transactions
    );
    expect(totalRes.answerable).toBe(true);
    expect(totalRes.query.measure).toBe('sum');
    expect(totalRes.unit_label).toBe('commits');
    expect(totalRes.formatted_answer).not.toContain('$');
    expect(totalRes.formatted_answer).not.toContain('.00');
    expect(totalRes.value_minor).toBeGreaterThan(0);

    const byRepoRes = answerQuestionDeterministically(
      'Show commits by repository',
      bundle.transactions
    );
    expect(byRepoRes.answerable).toBe(true);
    expect(byRepoRes.query.group_by).toBe('merchant');
    expect(byRepoRes.breakdown.length).toBeGreaterThan(0);
    expect(byRepoRes.breakdown[0]?.formatted_value).not.toContain('$');

    const weekendRes = answerQuestionDeterministically(
      'How many commits on weekends?',
      bundle.transactions
    );
    expect(weekendRes.answerable).toBe(true);
    expect(weekendRes.query.filters.weekdays).toEqual([5, 6]);
    expect(weekendRes.unit_label).toBe('commits');

    const cnRes = answerQuestionDeterministically('2026年总共多少次提交？', bundle.transactions);
    expect(cnRes.answerable).toBe(true);
    expect(cnRes.unit_label).toBe('commits');
    expect(cnRes.formatted_answer).toBe(totalRes.formatted_answer);
  });

  it('localizes the entire 2026 Git Story bundle into Chinese with valid placeholders and answers all Chinese sample Ask queries', () => {
    const profile = buildFallbackShowcaseGitProfile('yyx990803', 2026);
    const canonical = buildGit2026StoryBundle(profile);
    const zhBundle = localizeGitDatasetBundle(canonical, 'zh');

    expect(isGitBusinessMeta(zhBundle.plan.business_meta)).toBe(true);
    expect(zhBundle.plan.business_meta?.currency_symbol).toContain('提交');
    expect(zhBundle.plan.one_line).toContain('在 {fact:year_number} 年');
    expect(zhBundle.plan.sample_questions?.length).toBe(6);

    const zhFactMap = new Map(zhBundle.facts.map((f) => [f.id, f]));
    expect(verifyFactPlaceholders(zhBundle.plan.one_line, zhFactMap, '').valid).toBe(true);
    expect(verifyFactPlaceholders(zhBundle.plan.personality.subtitle, zhFactMap, '').valid).toBe(
      true
    );

    for (const ch of zhBundle.plan.chapters) {
      if (ch.headline) {
        expect(verifyFactPlaceholders(ch.headline, zhFactMap, '').valid).toBe(true);
        expect(ch.headline).not.toContain('$');
      }
      if (ch.body) {
        expect(verifyFactPlaceholders(ch.body, zhFactMap, '').valid).toBe(true);
        expect(ch.body).not.toContain('$');
      }
    }

    try {
      setLocale('zh');
      const samples = zhBundle.plan.sample_questions ?? [];
      expect(samples.length).toBe(6);

      // 1. In topRepo commits
      const qRepo = answerQuestionDeterministically(samples[0]!, zhBundle.transactions);
      expect(qRepo.answerable).toBe(true);
      expect(qRepo.query.filters.merchants.length).toBeGreaterThan(0);
      expect(qRepo.value_minor).toBeGreaterThan(0);
      expect(qRepo.unit_label).toBe('次提交');

      // 2. Monthly trend
      const qMonth = answerQuestionDeterministically(samples[1]!, zhBundle.transactions);
      expect(qMonth.answerable).toBe(true);
      expect(qMonth.query.group_by).toBe('month');
      expect(qMonth.breakdown.length).toBe(12);
      expect(qMonth.breakdown[0]?.label).toBe('1月');

      // 3. By repository
      const qByRepo = answerQuestionDeterministically(samples[2]!, zhBundle.transactions);
      expect(qByRepo.answerable).toBe(true);
      expect(qByRepo.query.group_by).toBe('merchant');
      expect(qByRepo.breakdown.length).toBeGreaterThan(0);

      // 4. By engineering domain
      const qByDomain = answerQuestionDeterministically(samples[3]!, zhBundle.transactions);
      expect(qByDomain.answerable).toBe(true);
      expect(qByDomain.query.group_by).toBe('category');
      expect(qByDomain.breakdown.length).toBeGreaterThan(0);

      // 5. Weekend commits
      const qWeekend = answerQuestionDeterministically(samples[4]!, zhBundle.transactions);
      expect(qWeekend.answerable).toBe(true);
      expect(qWeekend.query.filters.weekdays).toEqual([5, 6]);
      expect(qWeekend.value_minor).toBeGreaterThan(0);

      // 6. Biggest single commit burst
      const qMax = answerQuestionDeterministically(samples[5]!, zhBundle.transactions);
      expect(qMax.answerable).toBe(true);
      expect(qMax.query.measure).toBe('max');
      expect(qMax.value_minor).toBeGreaterThan(0);

      // 7. Unanswerable time-of-day question in Chinese
      const qNight = answerQuestionDeterministically('深夜凌晨提交了多少次？', zhBundle.transactions);
      expect(qNight.answerable).toBe(false);
      expect(qNight.formatted_answer).toBe('无法判断');
    } finally {
      setLocale('en');
    }
  });
});
