import type { DatasetBundle } from '../contracts/index.js';
import {
  buildFallbackShowcaseGitProfile,
  buildGit2026StoryBundle,
  parseGitHubUsername,
  type GitHubCommitRecord,
  type GitHubRepoSummary,
  type RawGitHub2026Profile,
} from '../pipeline/git-story.js';

interface CacheEntry {
  expiresAt: number;
  bundle: DatasetBundle;
  meta: {
    username: string;
    displayName: string;
    totalContributions: number;
    repoCount: number;
    sourceMode: string;
  };
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const storyCache = new Map<string, CacheEntry>();

function buildGitHubApiHeaders(accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'GitStory2026-App',
    Accept: accept,
  };
  const token = (process.env.GITHUB_TOKEN ?? '').trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 7500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parses GitHub's public `/users/<username>/contributions?from=2026-01-01&to=2026-12-31` HTML fragment
 * into an exact `{ '2026-MM-DD': count }` dictionary across all 365 days of 2026.
 */
export function parseGitHubContributionCalendarHtml(
  html: string,
  year = 2026
): { dailyContributions: Record<string, number>; userExists: boolean } {
  if (!html || /Not Found/i.test(html.slice(0, 200))) {
    return { dailyContributions: {}, userExists: false };
  }

  const idToDate = new Map<string, string>();
  const levelByDate = new Map<string, number>();

  const tdRegex = /<td\b[^>]*>/gi;
  let tdMatch: RegExpExecArray | null;
  while ((tdMatch = tdRegex.exec(html)) !== null) {
    const tag = tdMatch[0];
    const dateMatch = /\bdata-date="(20\d{2}-\d{2}-\d{2})"/i.exec(tag);
    if (!dateMatch) continue;
    const isoDate = dateMatch[1]!;
    if (!isoDate.startsWith(`${year}-`)) continue;

    const idMatch = /\bid="([^"]+)"/i.exec(tag);
    if (idMatch?.[1]) {
      idToDate.set(idMatch[1], isoDate);
    }
    const levelMatch = /\bdata-level="(\d+)"/i.exec(tag);
    if (levelMatch?.[1]) {
      levelByDate.set(isoDate, Number.parseInt(levelMatch[1], 10) || 0);
    }
  }

  const dailyContributions: Record<string, number> = {};

  // Match `<tool-tip ... for="contribution-day-component-...">259 contributions on February 15th.</tool-tip>`
  const tipRegex = /<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/tool-tip>/gi;
  let tipMatch: RegExpExecArray | null;
  while ((tipMatch = tipRegex.exec(html)) !== null) {
    const targetId = tipMatch[1]!;
    const text = tipMatch[2]!.trim();
    const isoDate = idToDate.get(targetId);
    if (!isoDate) continue;

    const countMatch = /^([\d,]+)\s+contributions?\b/i.exec(text);
    if (countMatch?.[1]) {
      const count = Number.parseInt(countMatch[1].replace(/,/g, ''), 10);
      if (count > 0) {
        dailyContributions[isoDate] = count;
      }
    }
  }

  // Fallback if GitHub changes tool-tip markup: estimate from `data-level`
  if (Object.keys(dailyContributions).length === 0 && levelByDate.size > 0) {
    const levelWeights = [0, 2, 6, 14, 28];
    for (const [isoDate, level] of levelByDate.entries()) {
      if (level > 0) {
        dailyContributions[isoDate] = levelWeights[Math.min(4, level)] ?? 2;
      }
    }
  }

  return {
    dailyContributions,
    userExists: levelByDate.size > 0 || html.includes('ContributionCalendar'),
  };
}

/**
 * Fallback HTML scraper for `https://github.com/<username>?tab=repositories`
 * when unauthenticated `api.github.com` hits its 60 req/hr rate limit.
 */
function parsePublicReposHtmlFallback(html: string, username: string): GitHubRepoSummary[] {
  const repos: GitHubRepoSummary[] = [];
  const blockSplit = html.split(/itemprop="owns"|id="user-repositories-list"/i);
  const body = blockSplit.length > 1 ? blockSplit.slice(1).join(' ') : html;

  const linkRegex =
    /<a\b[^>]*href="\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)"[^>]*itemprop="name codeRepository"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,900})/gi;
  let m: RegExpExecArray | null;
  const seen = new Set<string>();

  while ((m = linkRegex.exec(body)) !== null && repos.length < 20) {
    const fullName = m[1]!.trim();
    if (seen.has(fullName.toLowerCase())) continue;
    seen.add(fullName.toLowerCase());

    const name = m[2]!.replace(/<[^>]+>/g, '').trim() || fullName.split('/')[1] || fullName;
    const tail = m[3] ?? '';
    const langMatch = /itemprop="programmingLanguage"[^>]*>([^<]+)</i.exec(tail);
    const language = langMatch?.[1]?.trim() || 'TypeScript';

    repos.push({
      fullName,
      name,
      language,
      stars: 0,
      isOwner: fullName.toLowerCase().startsWith(`${username.toLowerCase()}/`),
    });
  }

  return repos;
}

export async function fetchGitHub2026Story(
  rawUserOrUrl: string,
  year = 2026
): Promise<{
  bundle: DatasetBundle;
  meta: CacheEntry['meta'];
}> {
  const username = parseGitHubUsername(rawUserOrUrl);
  const cacheKey = `${username.toLowerCase()}:${year}`;
  const cached = storyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { bundle: cached.bundle, meta: cached.meta };
  }

  const encoded = encodeURIComponent(username);
  const htmlHeaders = {
    'User-Agent': 'Mozilla/5.0 (compatible; GitStory2026/1.0)',
    Accept: 'text/html,application/xhtml+xml',
  };
  const apiHeaders = buildGitHubApiHeaders();

  const contribUrl = `https://github.com/users/${encoded}/contributions?from=${year}-01-01&to=${year}-12-31`;
  const userApiUrl = `https://api.github.com/users/${encoded}`;
  const reposApiUrl = `https://api.github.com/users/${encoded}/repos?sort=pushed&per_page=30`;
  const eventsApiUrl = `https://api.github.com/users/${encoded}/events/public?per_page=100`;
  const commitsSearchUrl = `https://api.github.com/search/commits?q=author:${encoded}+author-date:${year}-01-01..${year}-12-31&sort=author-date&order=desc&per_page=80`;

  const [contribRes, userRes, reposRes, eventsRes, commitsRes] = await Promise.allSettled([
    fetchWithTimeout(contribUrl, htmlHeaders, 8000),
    fetchWithTimeout(userApiUrl, apiHeaders, 6500),
    fetchWithTimeout(reposApiUrl, apiHeaders, 6500),
    fetchWithTimeout(eventsApiUrl, apiHeaders, 6500),
    fetchWithTimeout(commitsSearchUrl, apiHeaders, 7000),
  ]);

  let dailyContributions: Record<string, number> = {};
  let userConfirmed = false;

  if (contribRes.status === 'fulfilled') {
    if (contribRes.value.status === 404) {
      throw new Error(`GitHub user "@${username}" was not found. Check the spelling or URL.`);
    }
    if (contribRes.value.ok) {
      const html = await contribRes.value.text();
      const parsedCal = parseGitHubContributionCalendarHtml(html, year);
      dailyContributions = parsedCal.dailyContributions;
      userConfirmed = parsedCal.userExists;
    }
  }

  let displayName = username;
  let avatarUrl: string | undefined;
  let bio: string | undefined;
  let publicReposCount = 0;
  let followersCount = 0;

  if (userRes.status === 'fulfilled') {
    if (userRes.value.status === 404) {
      throw new Error(`GitHub user "@${username}" was not found.`);
    }
    if (userRes.value.ok) {
      const uJson = (await userRes.value.json()) as Record<string, unknown>;
      userConfirmed = true;
      if (typeof uJson.name === 'string' && uJson.name.trim()) {
        displayName = uJson.name.trim();
      } else if (typeof uJson.login === 'string' && uJson.login.trim()) {
        displayName = uJson.login.trim();
      }
      if (typeof uJson.avatar_url === 'string') avatarUrl = uJson.avatar_url;
      if (typeof uJson.bio === 'string') bio = uJson.bio;
      if (typeof uJson.public_repos === 'number') publicReposCount = uJson.public_repos;
      if (typeof uJson.followers === 'number') followersCount = uJson.followers;
    }
  }

  const repoMap = new Map<string, GitHubRepoSummary>();

  if (reposRes.status === 'fulfilled' && reposRes.value.ok) {
    const rList = (await reposRes.value.json()) as Array<Record<string, unknown>>;
    if (Array.isArray(rList)) {
      for (const r of rList) {
        const fullName = typeof r.full_name === 'string' ? r.full_name : '';
        if (!fullName) continue;
        const pushedAt = typeof r.pushed_at === 'string' ? r.pushed_at : '';
        const isFork = Boolean(r.fork);
        // Prioritize non-forks or repos pushed in target year
        if (isFork && !pushedAt.startsWith(`${year}`)) continue;
        repoMap.set(fullName.toLowerCase(), {
          fullName,
          name: typeof r.name === 'string' ? r.name : fullName,
          language: typeof r.language === 'string' && r.language ? r.language : 'TypeScript',
          stars: typeof r.stargazers_count === 'number' ? r.stargazers_count : 0,
          description: typeof r.description === 'string' ? r.description : undefined,
          pushedAt,
          isOwner: true,
        });
      }
    }
  }

  const commits: GitHubCommitRecord[] = [];
  const seenShas = new Set<string>();
  const activeEventRepos = new Map<string, number>();

  // Parse public events (PushEvent, PullRequestEvent, ReleaseEvent, CreateEvent)
  if (eventsRes.status === 'fulfilled' && eventsRes.value.ok) {
    const evList = (await eventsRes.value.json()) as Array<Record<string, unknown>>;
    if (Array.isArray(evList)) {
      for (const ev of evList) {
        const createdAt = typeof ev.created_at === 'string' ? ev.created_at : '';
        if (!createdAt.startsWith(`${year}-`)) continue;
        const isoDate = createdAt.slice(0, 10);
        const repoObj = ev.repo as Record<string, unknown> | undefined;
        const repoFull = typeof repoObj?.name === 'string' ? repoObj.name : '';
        if (!repoFull) continue;

        activeEventRepos.set(repoFull, (activeEventRepos.get(repoFull) ?? 0) + 1);
        if (!repoMap.has(repoFull.toLowerCase())) {
          repoMap.set(repoFull.toLowerCase(), {
            fullName: repoFull,
            name: repoFull.split('/')[1] ?? repoFull,
            language: 'TypeScript',
            stars: 0,
            pushedAt: createdAt,
          });
        }

        const evType = typeof ev.type === 'string' ? ev.type : '';
        const payload = (ev.payload as Record<string, unknown> | undefined) ?? {};

        if (evType === 'PushEvent' && Array.isArray(payload.commits)) {
          for (const c of payload.commits as Array<Record<string, unknown>>) {
            const sha = typeof c.sha === 'string' ? c.sha : '';
            const msg = typeof c.message === 'string' ? c.message : '';
            if (sha && !seenShas.has(sha)) {
              seenShas.add(sha);
              commits.push({
                sha,
                date: isoDate,
                repo: repoFull,
                message: msg,
              });
            }
          }
        } else if (evType === 'ReleaseEvent' || evType === 'CreateEvent') {
          const refType = typeof payload.ref_type === 'string' ? payload.ref_type : '';
          if (evType === 'ReleaseEvent' || refType === 'tag') {
            const tagName =
              typeof payload.ref === 'string'
                ? payload.ref
                : typeof (payload.release as Record<string, unknown> | undefined)?.tag_name ===
                    'string'
                  ? String((payload.release as Record<string, unknown>).tag_name)
                  : 'release';
            const syntheticSha = `tag-${isoDate}-${tagName}`.slice(0, 16);
            commits.push({
              sha: syntheticSha,
              date: isoDate,
              repo: repoFull,
              message: `release: published ${tagName}`,
              isRelease: true,
            });
          }
        } else if (evType === 'PullRequestEvent') {
          const action = typeof payload.action === 'string' ? payload.action : 'opened';
          const prObj = payload.pull_request as Record<string, unknown> | undefined;
          const prNum = typeof prObj?.number === 'number' ? prObj.number : 0;
          const prTitle =
            typeof prObj?.title === 'string' ? prObj.title : `Pull Request #${prNum}`;
          const syntheticSha = `pr${prNum}-${isoDate}`;
          if (!seenShas.has(syntheticSha)) {
            seenShas.add(syntheticSha);
            commits.push({
              sha: syntheticSha,
              date: isoDate,
              repo: repoFull,
              message: `PR #${prNum} (${action}): ${prTitle}`,
            });
          }
        }
      }
    }
  }

  // Parse commit search results (filtering out unrelated third-party fork cherry-picks where possible)
  if (commitsRes.status === 'fulfilled' && commitsRes.value.ok) {
    const cJson = (await commitsRes.value.json()) as Record<string, unknown>;
    const items = Array.isArray(cJson.items) ? (cJson.items as Array<Record<string, unknown>>) : [];
    for (const item of items) {
      const sha = typeof item.sha === 'string' ? item.sha : '';
      if (!sha || seenShas.has(sha)) continue;

      const commitObj = item.commit as Record<string, unknown> | undefined;
      const authorObj = commitObj?.author as Record<string, unknown> | undefined;
      const committerObj = commitObj?.committer as Record<string, unknown> | undefined;
      const rawDate =
        (typeof authorObj?.date === 'string' ? authorObj.date : '') ||
        (typeof committerObj?.date === 'string' ? committerObj.date : '');
      const isoDate = rawDate.slice(0, 10);
      if (!isoDate.startsWith(`${year}-`)) continue;

      if (
        displayName === username &&
        typeof authorObj?.name === 'string' &&
        authorObj.name.trim() &&
        !authorObj.name.includes('@')
      ) {
        displayName = authorObj.name.trim();
      }

      const repoObj = item.repository as Record<string, unknown> | undefined;
      const repoFull = typeof repoObj?.full_name === 'string' ? repoObj.full_name : '';
      if (!repoFull) continue;

      const isFork = Boolean(repoObj?.fork);
      const ownerPrefix = repoFull.split('/')[0]?.toLowerCase() ?? '';
      // Skip random third-party fork cherry-picks unless user has no other repos
      if (isFork && ownerPrefix !== username.toLowerCase() && repoMap.size > 0) {
        continue;
      }

      seenShas.add(sha);
      const message = typeof commitObj?.message === 'string' ? commitObj.message : 'code commit';
      commits.push({
        sha,
        date: isoDate,
        repo: repoFull,
        message,
      });

      activeEventRepos.set(repoFull, (activeEventRepos.get(repoFull) ?? 0) + 2);
      if (!repoMap.has(repoFull.toLowerCase())) {
        repoMap.set(repoFull.toLowerCase(), {
          fullName: repoFull,
          name: typeof repoObj?.name === 'string' ? repoObj.name : repoFull,
          language: 'TypeScript',
          stars: 0,
        });
      }
    }
  }

  // Fallback HTML scrape of `?tab=repositories` if `api.github.com` was rate-limited
  if (repoMap.size === 0) {
    try {
      const htmlReposRes = await fetchWithTimeout(
        `https://github.com/${encoded}?tab=repositories`,
        htmlHeaders,
        6500
      );
      if (htmlReposRes.ok) {
        const html = await htmlReposRes.text();
        userConfirmed = true;
        const titleMatch = /<title>([^<(]+?)(?:\s*\(|·|\s*-)/i.exec(html);
        if (displayName === username && titleMatch?.[1]?.trim()) {
          const candidateName = titleMatch[1].replace(/Your Repositories/i, '').trim();
          if (candidateName && candidateName.length < 48) {
            displayName = candidateName;
          }
        }
        for (const r of parsePublicReposHtmlFallback(html, username)) {
          repoMap.set(r.fullName.toLowerCase(), r);
        }
      }
    } catch {
      // Ignore HTML repo scrape failure
    }
  }

  if (!userConfirmed && Object.keys(dailyContributions).length === 0 && repoMap.size === 0) {
    // Offline fallback only if network couldn't reach GitHub at all
    const fallbackProfile = buildFallbackShowcaseGitProfile(username);
    const bundle = buildGit2026StoryBundle(fallbackProfile);
    const totalContributions = Object.values(fallbackProfile.dailyContributions).reduce(
      (a, b) => a + b,
      0
    );
    return {
      bundle,
      meta: {
        username,
        displayName: fallbackProfile.displayName,
        totalContributions,
        repoCount: fallbackProfile.repos.length,
        sourceMode: fallbackProfile.sourceMode,
      },
    };
  }

  // Rank repos by 2026 commit/event activity first, then push recency in 2026, then stars
  const rankedRepos = Array.from(repoMap.values()).sort((a, b) => {
    const actA = activeEventRepos.get(a.fullName) ?? 0;
    const actB = activeEventRepos.get(b.fullName) ?? 0;
    if (actA !== actB) return actB - actA;
    const inYearA = a.pushedAt?.startsWith(`${year}`) ? 1 : 0;
    const inYearB = b.pushedAt?.startsWith(`${year}`) ? 1 : 0;
    if (inYearA !== inYearB) return inYearB - inYearA;
    return (b.stars || 0) - (a.stars || 0);
  });

  const profile: RawGitHub2026Profile = {
    username,
    displayName,
    avatarUrl,
    bio,
    profileUrl: `https://github.com/${username}`,
    publicReposCount: publicReposCount || rankedRepos.length,
    followersCount,
    year,
    dailyContributions,
    repos: rankedRepos,
    commits,
    sourceMode: 'github_live',
  };

  const bundle = buildGit2026StoryBundle(profile);
  const totalContributions = Object.values(dailyContributions).reduce((a, b) => a + b, 0);
  const meta: CacheEntry['meta'] = {
    username,
    displayName,
    totalContributions,
    repoCount: rankedRepos.length,
    sourceMode: 'github_live',
  };

  storyCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    bundle,
    meta,
  });

  return { bundle, meta };
}
