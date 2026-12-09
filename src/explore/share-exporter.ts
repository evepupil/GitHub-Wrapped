import type { Chapter, Day, Fact, StoryPlan } from '../../contracts/index.js';
import { bi, isGitBusinessMeta, isZh } from '../../contracts/index.js';
import { SPEND_STEPS_RGB } from '../grid/interactive-grid.js';

const DISPLAY_FONT_STACK =
  '"Inter Tight", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
const MONO_FONT_STACK =
  '"JetBrains Mono", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", monospace';

export type ShareCardSize = '1080x1350' | '1080x1920';

export interface ShareCardRenderOptions {
  size?: ShareCardSize;
  plan: StoryPlan;
  facts: ReadonlyMap<string, Fact>;
  days: readonly Day[];
  resolveCopy: (template: string) => string;
  chapter?: Chapter;
}

export class ShareExporter {
  /**
   * Renders a privacy-safe, high-resolution poster ("Blocks" art direction)
   * at 1080x1350 or 1080x1920 and returns a PNG data URL.
   * Contains zero account numbers, sort codes, card numbers, or references (Rule 6).
   */
  public static async renderToPngDataUrl(options: ShareCardRenderOptions): Promise<string> {
    const size = options.size ?? '1080x1350';
    const [width, height] = size === '1080x1920' ? [1080, 1920] : [1080, 1350];

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable for ShareExporter');
    }

    this.drawPosterToCanvas(ctx, width, height, options);
    return canvas.toDataURL('image/png');
  }

  public static async renderPosterDataUrl(
    plan: StoryPlan,
    facts: ReadonlyMap<string, Fact> | readonly Fact[],
    days: readonly Day[],
    size: ShareCardSize = '1080x1350',
    chapter?: Chapter
  ): Promise<string> {
    const factMap: ReadonlyMap<string, Fact> =
      facts instanceof Map ? facts : new Map((facts as readonly Fact[]).map((f) => [f.id, f]));
    const resolveCopy = (tpl: string): string =>
      tpl.replace(
        /\{fact:([a-zA-Z0-9_]+)\}/g,
        (_m, id: string) => factMap.get(id)?.formatted ?? ''
      );
    return this.renderToPngDataUrl({
      size,
      plan,
      facts: factMap,
      days,
      resolveCopy,
      chapter,
    });
  }

  public static drawPosterToCanvas(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    options: ShareCardRenderOptions
  ): void {
    const { plan, facts, days, resolveCopy, chapter } = options;
    const isTall = height > 1500;
    const zh = isZh();

    const yearStr = facts.get(plan.year_fact_id)?.formatted ?? String(plan.year);
    const totalSpendFact =
      facts.get('total_spend_usd') ??
      facts.get('total_discretionary_spend') ??
      Array.from(facts.values()).find((f) => f.unit === 'usd_cents' || f.unit === 'usd');
    const totalTxnsFact =
      facts.get('total_transactions_count') ??
      Array.from(facts.values()).find((f) => f.unit === 'count');
    const topMerchantFact = facts.get('top_merchant_name');
    const topVisitsFact = facts.get('visits_top_merchant');
    const paydayCountFact = facts.get('payday_count');

    // 1. Base Ink Canvas
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, width, height);

    const isGit = isGitBusinessMeta(plan.business_meta);
    // 2. Top Header Strip
    ctx.fillStyle = '#F3F0E6';
    ctx.font = `500 20px ${MONO_FONT_STACK}`;
    const rawRightTag =
      chapter?.params.kicker?.toUpperCase() ??
      (isGit
        ? bi('2026 GIT STORY POSTER', '2026 年度代码海报')
        : bi('YEAR SUMMARY POSTER', '年度数据海报'));
    const rightTag = this.truncateTextToWidth(ctx, rawRightTag, Math.floor(width * 0.42));
    const tagWidth = ctx.measureText(rightTag).width;
    ctx.fillText(rightTag, width - 56 - tagWidth, 62);

    const headerSubtitle =
      plan.business_meta?.archetype_label?.toUpperCase() ?? bi('A YEAR IN MONEY', '年度报告');
    const rawLeftHeader = `${plan.person_name.toUpperCase()} · ${yearStr} · ${headerSubtitle}`;
    const maxLeftHeaderW = Math.max(240, width - 112 - tagWidth - 28);
    ctx.fillText(this.truncateTextToWidth(ctx, rawLeftHeader, maxLeftHeaderW), 56, 62);

    // 3. Primary Hero Yellow Block
    const heroY = 92;
    const heroH = isTall ? 520 : 390;
    ctx.fillStyle = '#F4F03A';
    ctx.fillRect(48, heroY, width - 96, heroH);

    // Giant cropped ghost year inside yellow block
    ctx.save();
    ctx.beginPath();
    ctx.rect(48, heroY, width - 96, heroH);
    ctx.clip();
    ctx.fillStyle = 'rgba(17, 17, 17, 0.08)';
    ctx.font = `300 340px ${DISPLAY_FONT_STACK}`;
    ctx.fillText(yearStr, width - 560, heroY + heroH - 10);
    ctx.restore();

    ctx.fillStyle = '#111111';
    ctx.font = `500 18px ${MONO_FONT_STACK}`;
    const heroKicker =
      chapter && chapter.type !== 'share_card'
        ? (chapter.params.kicker ?? chapter.type).toUpperCase()
        : isGit
          ? bi('DEVELOPER ARCHETYPE', '年度开发者人格画像')
          : plan.business_meta
            ? bi('OPERATING ARCHETYPE', '企业运营画像')
            : bi('YOUR MONEY PERSONALITY', '你的年度消费人格');
    ctx.fillText(this.truncateTextToWidth(ctx, heroKicker, width - 168), 84, heroY + 48);

    const heroTitle =
      chapter && chapter.type !== 'share_card'
        ? resolveCopy(chapter.headline)
        : resolveCopy(plan.personality.title);
    const heroMaxW = width - 168;
    let heroTitlePx = isTall ? 92 : 78;
    const minHeroTitlePx = 42;
    ctx.font = `300 ${heroTitlePx}px ${DISPLAY_FONT_STACK}`;
    while (
      heroTitlePx > minHeroTitlePx &&
      (ctx.measureText(heroTitle).width > heroMaxW * 1.85 ||
        this.wouldWrapTextTruncate(ctx, heroTitle, heroMaxW, 2))
    ) {
      heroTitlePx -= 4;
      ctx.font = `300 ${heroTitlePx}px ${DISPLAY_FONT_STACK}`;
    }
    const heroLineHeight = Math.round(heroTitlePx * (zh ? 1.15 : 1.03));
    this.wrapText(ctx, heroTitle, 84, heroY + (isTall ? 150 : 136), heroMaxW, heroLineHeight, 2);

    const heroBody =
      chapter && chapter.type !== 'share_card'
        ? resolveCopy(chapter.body)
        : resolveCopy(plan.one_line);
    ctx.font = isTall
      ? `400 30px ${DISPLAY_FONT_STACK}`
      : `400 26px ${DISPLAY_FONT_STACK}`;
    this.wrapText(
      ctx,
      heroBody,
      84,
      heroY + heroH - (isTall ? 132 : 110),
      heroMaxW,
      isTall ? 42 : 36,
      3
    );

    // 4. Modular Metric Blocks Row (3 side-by-side flat colour blocks)
    const rowY = heroY + heroH + 16;
    const rowH = isTall ? 390 : 280;
    const colW = Math.floor((width - 96 - 32) / 3);
    const currencySym = plan.business_meta?.currency_symbol ?? 'US$';
    const rawSpendFormatted = (totalSpendFact?.formatted ?? '$0').replace(/^(US\$|\$)/, '');

    // Block 1: Orange (Total Commits / Spend)
    ctx.fillStyle = '#FF5A14';
    ctx.fillRect(48, rowY, colW, rowH);
    ctx.fillStyle = '#111111';
    ctx.font = `500 16px ${MONO_FONT_STACK}`;
    ctx.fillText(
      this.truncateTextToWidth(
        ctx,
        (totalSpendFact?.label ?? bi('SPENT IN YEAR', '年度总提交')).toUpperCase(),
        colW - 44
      ),
      74,
      rowY + 42
    );
    this.drawFittedSingleLine(
      ctx,
      isGit
        ? bi(`${rawSpendFormatted} COMMITS`, `${rawSpendFormatted} 次提交`)
        : `${currencySym}${rawSpendFormatted}`,
      68,
      rowY + rowH - 36,
      colW - 40,
      isTall ? 58 : 52,
      26,
      300,
      DISPLAY_FONT_STACK
    );

    // Block 2: Pink (Commit Batches / Purchases)
    const col2X = 48 + colW + 16;
    ctx.fillStyle = '#FFA8E4';
    ctx.fillRect(col2X, rowY, colW, rowH);
    ctx.fillStyle = '#111111';
    ctx.font = `500 16px ${MONO_FONT_STACK}`;
    ctx.fillText(
      this.truncateTextToWidth(
        ctx,
        (totalTxnsFact?.label ?? bi('PURCHASES', '提交批次')).toUpperCase(),
        colW - 44
      ),
      col2X + 26,
      rowY + 42
    );
    this.drawFittedSingleLine(
      ctx,
      totalTxnsFact?.formatted ?? '0',
      col2X + 24,
      rowY + rowH - 36,
      colW - 40,
      isTall ? 84 : 72,
      26,
      300,
      DISPLAY_FONT_STACK
    );

    // Block 3: Lavender (Top Repo / Place & Sessions)
    const col3X = col2X + colW + 16;
    ctx.fillStyle = '#A9A2E0';
    ctx.fillRect(col3X, rowY, colW, rowH);
    ctx.fillStyle = '#111111';
    ctx.font = `500 16px ${MONO_FONT_STACK}`;
    const topLabelPrefix = isGit
      ? bi('TOP REPO', '主力仓库')
      : plan.business_meta
        ? bi('TOP VENDOR', '核心合作方')
        : bi('TOP RITUAL', '最高频地点');
    ctx.fillText(
      this.truncateTextToWidth(
        ctx,
        `${topLabelPrefix} · ${(topMerchantFact?.formatted ?? 'REPO').toUpperCase()}`,
        colW - 44
      ),
      col3X + 26,
      rowY + 42
    );
    this.drawFittedSingleLine(
      ctx,
      `${topVisitsFact?.formatted ?? '0'}×`,
      col3X + 24,
      rowY + rowH - 36,
      colW - 40,
      isTall ? 84 : 72,
      26,
      300,
      DISPLAY_FONT_STACK
    );

    // 5. 53x7 Year Grid Block
    const gridBlockY = rowY + rowH + 16;
    const gridBlockH = isTall ? 740 : 470;
    ctx.fillStyle = '#191918';
    ctx.fillRect(48, gridBlockY, width - 96, gridBlockH);
    ctx.strokeStyle = '#3A3A38';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, gridBlockY, width - 96, gridBlockH);

    ctx.fillStyle = '#F3F0E6';
    ctx.font = `500 16px ${MONO_FONT_STACK}`;
    const milestoneBase = plan.business_meta?.milestone_label?.trim().toUpperCase();
    const milestonePlural = milestoneBase
      ? milestoneBase.endsWith('S')
        ? milestoneBase
        : `${milestoneBase}S`
      : 'PAYDAYS';
    const gridHeaderText = zh
      ? `${yearStr} 年 ${days.length} 天全景 · ${paydayCountFact?.formatted ?? '12'} 个${plan.business_meta?.milestone_singular ?? (isGit ? '版本发布里程碑' : '发薪日')}（橙色标注）`
      : `${days.length} DAYS OF ${yearStr} · ${paydayCountFact?.formatted ?? '12'} ${milestonePlural} IN ORANGE`;
    ctx.fillText(this.truncateTextToWidth(ctx, gridHeaderText, width - 168), 84, gridBlockY + 46);

    const spends = days
      .map((d) => d.discretionary_out_minor)
      .slice()
      .sort((a, b) => a - b);
    const p97 = Math.max(100, spends[Math.floor(spends.length * 0.97)] ?? 10000);

    const gridPitch = Math.floor((width - 168) / 53);
    const cellSize = Math.max(8, gridPitch - 3);
    const gridStartX = Math.floor((width - 53 * gridPitch) / 2);
    const gridStartY = gridBlockY + (isTall ? 110 : 88);

    days.forEach((d) => {
      const gx = gridStartX + d.week_index * gridPitch;
      const gy = gridStartY + d.weekday * (gridPitch + (isTall ? 8 : 3));
      const ratio = Math.min(1, Math.sqrt(Math.max(0, d.discretionary_out_minor) / p97));
      const bucket = ratio < 0.14 ? 0 : ratio < 0.36 ? 1 : ratio < 0.6 ? 2 : ratio < 0.82 ? 3 : 4;
      const rgb = d.is_payday ? [255, 90, 20] : (SPEND_STEPS_RGB[bucket] ?? [44, 44, 42]);
      ctx.fillStyle = `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;
      ctx.fillRect(gx, gy, cellSize, cellSize + (isTall ? 5 : 0));
    });

    // Legend & Footer inside Grid Block
    const footerY = gridBlockY + gridBlockH - 36;
    ctx.fillStyle = '#C9C5BA';
    ctx.font = `500 14px ${MONO_FONT_STACK}`;
    const leftLegend = isGit
      ? bi(
          '1 SQUARE = 1 DAY · MONDAY ON TOP · BRIGHTER = MORE COMMITS',
          '1 方格 = 1 天 · 周一在顶 · 越亮提交越多'
        )
      : bi(
          '1 SQUARE = 1 DAY · MONDAY ON TOP · BRIGHTER = LOUDER',
          '1 方格 = 1 天 · 周一在顶 · 越亮金额越高'
        );
    ctx.fillText(leftLegend, 84, footerY);
    const leftW = ctx.measureText(leftLegend).width;
    const rawRightNote = isGit
      ? bi(
          `${plan.person_name.toUpperCase()} · ${yearStr} GIT STORY`,
          `${plan.person_name} · ${yearStr} 年度代码故事`
        )
      : bi(
          `${plan.person_name.toUpperCase()} · FINANCE STORY SUMMARY`,
          `${plan.person_name} · 年度财务摘要`
        );
    const maxRightW = Math.max(180, width - 168 - leftW - 24);
    const rightNote = this.truncateTextToWidth(ctx, rawRightNote, maxRightW);
    const rnW = ctx.measureText(rightNote).width;
    ctx.fillText(rightNote, width - 84 - rnW, footerY);
  }

  public static async downloadShareCard(
    options: ShareCardRenderOptions,
    filename?: string
  ): Promise<string> {
    const dataUrl = await this.renderToPngDataUrl(options);
    const size = options.size ?? '1080x1350';
    const slug =
      options.plan.person_name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'user';
    const dlName = filename ?? `${slug}-${options.plan.year}-share-${size}.png`;
    if (typeof document !== 'undefined') {
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = dlName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
    return dataUrl;
  }

  private static tokenizeForWrap(text: string): string[] {
    return (
      text.match(
        /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+|\s+/g
      ) ?? [text]
    );
  }

  private static truncateTextToWidth(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number
  ): string {
    if (ctx.measureText(text).width <= maxWidth) {
      return text;
    }
    let truncated = text;
    while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
      truncated = truncated.slice(0, -1).trimEnd();
    }
    return `${truncated}…`;
  }

  private static drawFittedSingleLine(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    initialPx: number,
    minPx: number,
    weight: number | string,
    family: string
  ): void {
    let px = initialPx;
    ctx.font = `${weight} ${px}px ${family}`;
    while (px > minPx && ctx.measureText(text).width > maxWidth) {
      px -= 2;
      ctx.font = `${weight} ${px}px ${family}`;
    }
    const finalStr = this.truncateTextToWidth(ctx, text, maxWidth);
    ctx.fillText(finalStr, x, y);
  }

  private static wouldWrapTextTruncate(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxLines: number
  ): boolean {
    const tokens = this.tokenizeForWrap(text);
    let line = '';
    let lineCount = 0;

    for (let n = 0; n < tokens.length; n++) {
      const token = tokens[n]!;
      if (!line && /^\s+$/.test(token)) continue;
      const testLine = `${line}${token}`;
      if (ctx.measureText(testLine.trimEnd()).width > maxWidth && line.trim()) {
        if (ctx.measureText(line.trimEnd()).width > maxWidth) return true;
        line = token.trimStart();
        lineCount++;
        if (lineCount >= maxLines - 1) {
          const rest = tokens.slice(n).join('').trim();
          return ctx.measureText(rest).width > maxWidth;
        }
      } else {
        line = testLine;
      }
    }
    return Boolean(line.trim() && ctx.measureText(line.trimEnd()).width > maxWidth);
  }

  private static wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number
  ): void {
    const tokens = this.tokenizeForWrap(text);
    let line = '';
    let lineCount = 0;

    for (let n = 0; n < tokens.length; n++) {
      const token = tokens[n]!;
      if (!line && /^\s+$/.test(token)) continue;
      const testLine = `${line}${token}`;
      const metrics = ctx.measureText(testLine.trimEnd());
      if (metrics.width > maxWidth && line.trim()) {
        ctx.fillText(
          this.truncateTextToWidth(ctx, line.trimEnd(), maxWidth),
          x,
          y + lineCount * lineHeight
        );
        line = token.trimStart();
        lineCount++;
        if (lineCount >= maxLines - 1) {
          const rest = tokens.slice(n).join('').trim();
          ctx.fillText(
            this.truncateTextToWidth(ctx, rest, maxWidth),
            x,
            y + lineCount * lineHeight
          );
          return;
        }
      } else {
        line = testLine;
      }
    }
    if (line.trim()) {
      ctx.fillText(
        this.truncateTextToWidth(ctx, line.trimEnd(), maxWidth),
        x,
        y + lineCount * lineHeight
      );
    }
  }
}
