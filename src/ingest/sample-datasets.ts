import type { DatasetBundle, RawIngestFile } from '../../contracts/index.js';
import {
  buildFallbackShowcaseGitProfile,
  buildGit2026StoryBundle,
  parseGitHubUsername,
} from '../../pipeline/git-story.js';
import { ingestFilesDeterministically } from '../../pipeline/ingest-business.js';

export type SampleDatasetId = 'nimbus_saas' | 'cfo_audit' | 'personal_2025';

export interface SampleDatasetPayload {
  id: SampleDatasetId;
  entityName: string;
  files: RawIngestFile[];
}

export interface FeaturedGitHubDev {
  username: string;
  label: string;
  subtitle: string;
  subtitleZh: string;
}

export const FEATURED_GITHUB_DEVS: readonly FeaturedGitHubDev[] = [
  { username: 'yyx990803', label: '@yyx990803', subtitle: 'Evan You · Vue & Vite', subtitleZh: '尤雨溪 · Vue & Vite' },
  { username: 'torvalds', label: '@torvalds', subtitle: 'Linus Torvalds · Linux', subtitleZh: 'Linus · Linux 内核之父' },
  { username: 'shadcn', label: '@shadcn', subtitle: 'shadcn · Design & UI', subtitleZh: 'shadcn · UI 设计系统' },
  { username: 'karpathy', label: '@karpathy', subtitle: 'Andrej Karpathy · AI', subtitleZh: 'Karpathy · AI 研究者' },
];

export const GIT_LOG_CSV_TEMPLATE = [
  'Date,Vendor,Category,Description,Amount,Currency,Account',
  '2026-01-05,my-org/core-platform,Features & Core Code,feat(runtime): streaming SSR worker pipeline,-18.00,GIT,github.com/my-org/core-platform',
  '2026-01-12,my-org/core-platform,Bugfixes & Stability,fix(hydration): resolve edge Suspense race condition,-9.00,GIT,github.com/my-org/core-platform',
  '2026-01-19,my-org/design-system,TypeScript & Frontend,feat(tokens): responsive typography & accessible focus rings,-14.00,GIT,github.com/my-org/design-system',
  '2026-02-02,my-org/core-platform,Releases & Tags,release: v2026.2.0 production tag,32.00,GIT,github.com/my-org/core-platform',
  '2026-02-14,my-org/ai-gateway,Python AI & Data,feat(eval): deterministic structured tool benchmark suite,-21.00,GIT,github.com/my-org/ai-gateway',
  '2026-03-03,my-org/infra-ops,CI/CD & DevOps,ci(actions): shard Vitest & Playwright matrix runners,-11.00,GIT,github.com/my-org/infra-ops',
  '2026-03-18,my-org/core-platform,Architecture & Refactor,refactor(compiler): zero-copy AST transform pass,-27.00,GIT,github.com/my-org/core-platform',
  '2026-04-09,my-org/core-platform,Tests & Benchmarks,test(perf): add 53x7 frame-budget regression suite,-12.00,GIT,github.com/my-org/core-platform',
].join('\n');

export const SAMPLE_CSV_TEMPLATE = [
  'Date,Vendor,Category,Description,Amount,Currency,Account',
  '2025-01-03,Stripe Settlement,Revenue & ARR,Enterprise Cloud Subscription Cohort Q1,176796.00,USD,SVB Treasury',
  '2025-01-05,Amazon Web Services,Cloud & SaaS Stack,AWS Production Kubernetes & Inference Cluster,-6392.00,USD,Brex Corporate Card',
  '2025-01-09,WeWork,Facilities & Real Estate,Enterprise HQ Floor Lease,-28500.00,USD,Mercury Operating',
  '2025-01-14,Snowflake,Cloud & SaaS Stack,Enterprise Data Warehouse Compute Credits,-3144.00,USD,Brex Corporate Card',
  '2025-01-18,DoorDash Corporate Catering,Team Catering & Delivery,Engineering Sprint Team Lunch,-785.00,USD,Brex Corporate Card',
  '2025-02-04,Stripe Settlement,Revenue & ARR,Enterprise Cloud Subscription Cohort Q1-B,184250.00,USD,SVB Treasury',
  '2025-02-08,Datadog,Cloud & SaaS Stack,APM Logs & Cloud SIEM Enterprise Tier,-4189.00,USD,Brex Corporate Card',
  '2025-02-15,OpenAI,Cloud & SaaS Stack,Enterprise API Token Consumption,-3723.00,USD,Brex Corporate Card',
  '2025-03-02,WeWork,Facilities & Real Estate,Enterprise HQ Floor Lease,-28500.00,USD,Mercury Operating',
  '2025-03-12,GitHub,Cloud & SaaS Stack,GitHub Enterprise Cloud & Actions Runners,-1480.00,USD,Brex Corporate Card',
  '2025-03-21,Capital Grille Executive Dining,Client & Team Hospitality,Enterprise Customer Executive Briefing Dinner,-1510.00,USD,Brex Corporate Card',
  '2025-04-05,Stripe Settlement,Revenue & ARR,Enterprise Cloud Subscription Cohort Q2,212400.00,USD,SVB Treasury',
].join('\n');

export interface GitHubStoryApiResponse {
  ok: boolean;
  meta: {
    username: string;
    displayName: string;
    totalContributions: number;
    repoCount: number;
    sourceMode: string;
  };
  bundle: DatasetBundle;
  error?: string;
}

/**
 * Fetches a user's real 2026 GitHub contributions, repos, languages, and commit messages
 * via `/api/github/story`, falling back to a deterministic showcase profile only when
 * running completely offline without the API server.
 */
export async function fetchGitHubStoryBundle(
  userOrUrl: string,
  year = 2026
): Promise<{ bundle: DatasetBundle; meta: GitHubStoryApiResponse['meta'] }> {
  const username = parseGitHubUsername(userOrUrl);

  let serverError: Error | null = null;
  if (typeof fetch === 'function') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const resp = await fetch(
        `api/github/story?user=${encodeURIComponent(username)}&year=${encodeURIComponent(String(year))}`,
        {
          method: 'GET',
          signal: controller.signal,
        }
      );
      clearTimeout(timer);

      const json = (await resp.json()) as Partial<GitHubStoryApiResponse> & { error?: string };
      if (!resp.ok) {
        serverError = new Error(json.error || `GitHub lookup failed (HTTP ${resp.status}).`);
      } else if (json.bundle && Array.isArray(json.bundle.transactions)) {
        void fetch('api/dataset/active', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactions: json.bundle.transactions }),
        }).catch(() => {});

        return {
          bundle: json.bundle,
          meta: json.meta ?? {
            username,
            displayName: json.bundle.plan.person_name,
            totalContributions: 0,
            repoCount: 0,
            sourceMode: 'github_live',
          },
        };
      }
    } catch (err) {
      if (serverError) {
        throw serverError;
      }
      // Network unreachable / static preview without backend: fall through to deterministic profile
      void err;
    }
  }

  if (serverError) {
    throw serverError;
  }

  const fallbackProfile = buildFallbackShowcaseGitProfile(username, year);
  const bundle = buildGit2026StoryBundle(fallbackProfile);
  return {
    bundle,
    meta: {
      username,
      displayName: fallbackProfile.displayName,
      totalContributions: Object.values(fallbackProfile.dailyContributions).reduce(
        (a, b) => a + b,
        0
      ),
      repoCount: fallbackProfile.repos.length,
      sourceMode: 'offline_showcase',
    },
  };
}

export async function fetchSampleDatasetFiles(
  sampleId: 'nimbus_saas' | 'cfo_audit'
): Promise<SampleDatasetPayload> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`api/samples?id=${encodeURIComponent(sampleId)}`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const json = (await resp.json()) as SampleDatasetPayload;
      if (Array.isArray(json.files) && json.files.length > 0) {
        return json;
      }
    }
  } catch {
    // Fall through to embedded fallback CSV if running without backend API
  }

  return {
    id: sampleId,
    entityName: sampleId === 'cfo_audit' ? 'Nimbus Cloud CFO Audit' : 'Nimbus Cloud SaaS',
    files: [
      {
        name: 'nimbus_cloud_saas_sample_2025.csv',
        mimeType: 'text/csv',
        content: SAMPLE_CSV_TEMPLATE,
      },
    ],
  };
}

export async function loadBuiltInSampleBundle(
  sampleId: 'nimbus_saas' | 'cfo_audit'
): Promise<DatasetBundle> {
  const payload = await fetchSampleDatasetFiles(sampleId);
  const bundle = ingestFilesDeterministically(payload.files, {
    entityName: payload.entityName,
    isB2B: true,
  });

  if (typeof fetch === 'function') {
    void fetch('api/dataset/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactions: bundle.transactions }),
    }).catch(() => {});
  }

  return bundle;
}

export function downloadSampleCsvTemplate(): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([SAMPLE_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'finance_story_template_2025.csv';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadGitLogCsvTemplate(): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([GIT_LOG_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'git_story_template_2026.csv';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
