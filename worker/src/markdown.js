import * as cheerio from 'cheerio';
import TurndownService from 'turndown';

export const MAX_MARKDOWN_CHARS = parseInt(process.env.MAX_MARKDOWN_CHARS || '200000', 10);

// Page chrome and non-content elements that only add noise to the text
const NOISE = 'script, style, noscript, template, iframe, svg, canvas, form, nav, footer, header, aside, [role="navigation"], [aria-hidden="true"]';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '_',
});
turndown.remove(['script', 'style', 'noscript']);

/**
 * Converts a page's main content to Markdown. Prefers <main>, <article> or
 * role="main"; otherwise uses <body> with navigation, headers, footers and
 * forms removed. Relative links and images are made absolute.
 *
 * @returns {{ markdown: string, title: string|null, truncated: boolean }}
 */
export function htmlToMarkdown(html, pageUrl) {
  const $ = cheerio.load(html);
  const title = $('title').first().text().trim() || null;

  // Absolute URLs so links still work outside the page
  $('a[href]').each((_, el) => {
    try {
      $(el).attr('href', new URL($(el).attr('href'), pageUrl).href);
    } catch (_) {}
  });
  $('img[src]').each((_, el) => {
    try {
      $(el).attr('src', new URL($(el).attr('src'), pageUrl).href);
    } catch (_) {}
  });

  const main = $('main, article, [role="main"]').first();
  const root = main.length ? main : $('body');
  root.find(NOISE).remove();

  let markdown = turndown
    .turndown($.html(root) || '')
    // Turndown pads list markers ("-   item"); one space is the common style
    .replace(/^(\s*)([-*]|\d+\.) {2,}/gm, '$1$2 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  let truncated = false;
  if (markdown.length > MAX_MARKDOWN_CHARS) {
    markdown = markdown.slice(0, MAX_MARKDOWN_CHARS);
    truncated = true;
  }
  return { markdown, title, truncated };
}
