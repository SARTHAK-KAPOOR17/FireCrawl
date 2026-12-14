import { describe, it, expect, jest } from '@jest/globals';
import * as cheerio from 'cheerio';
import { htmlToMarkdown } from '../../worker/src/markdown.js';
import { extractListWithHealing } from '../../worker/src/listHealing.js';
import { createJobSchema, getOutputProblems } from '../src/modules/jobs/jobs.validation.js';

describe('Markdown conversion', () => {
  const html = `<html><head><title>Guide</title><script>evil()</script></head><body>
    <nav><a href="/">Home</a></nav>
    <main><h1>Getting started</h1><p>Read the <a href="docs/intro">intro</a> first.</p>
      <ul><li>One</li><li>Two</li></ul><img src="/img/a.png" alt="Diagram"><form><input name="q"></form></main>
    <footer>© Example</footer></body></html>`;

  it('converts the main content and drops page chrome', () => {
    const { markdown, title, truncated } = htmlToMarkdown(html, 'https://site.example/guide/');
    expect(title).toBe('Guide');
    expect(truncated).toBe(false);
    expect(markdown).toMatch(/^# Getting started/);
    expect(markdown).toContain('[intro](https://site.example/guide/docs/intro)');
    expect(markdown).toContain('- One');
    expect(markdown).toContain('![Diagram](https://site.example/img/a.png)');
    expect(markdown).not.toMatch(/Home|©|evil/);
  });

  it('falls back to the body when there is no main element', () => {
    const { markdown } = htmlToMarkdown('<body><header>Top</header><h2>Hello</h2><p>World</p></body>', 'https://x.example/');
    expect(markdown).toBe('## Hello\n\nWorld');
  });
});

describe('Output format validation', () => {
  const base = { name: 'x', urls: ['https://example.com/'] };
  it('allows Markdown-only jobs without selectors', () => {
    expect(createJobSchema.safeParse({ ...base, selectors: {}, outputFormat: 'markdown' }).success).toBe(true);
    expect(createJobSchema.safeParse({ ...base, selectors: {} }).success).toBe(false);
  });
  it('does not combine Markdown with item lists', () => {
    expect(getOutputProblems({ selectors: { a: 'b' }, outputFormat: 'both', itemSelector: 'li' })).toHaveLength(1);
    expect(getOutputProblems({ selectors: { a: 'b' }, outputFormat: 'fields', itemSelector: 'li' })).toHaveLength(0);
  });
});

const LIST = `<ul>
  <li class="p"><h3><span class="nm">Alpha</span></h3><em class="cost">$1</em></li>
  <li class="p"><h3><span class="nm">Beta</span></h3><em class="cost">$2</em></li>
  <li class="p"><h3><span class="nm">Gamma</span></h3><em class="cost">$3</em></li>
</ul>`;
// "price" uses a selector that no longer matches anything
const ENTRIES = [
  ['name', 'h3 .nm'],
  ['price', '.old-price'],
];

describe('List extraction with healing', () => {
  it('uses saved item-relative selectors before asking the AI', async () => {
    const runAi = jest.fn();
    const items = await extractListWithHealing({
      $: cheerio.load(LIST),
      itemSelector: 'li.p',
      selectorEntries: ENTRIES,
      suggestedSelectors: { price: { selector: 'em.cost' } },
      aiFallback: true,
      runAi,
    });
    expect(items.map((i) => i.data.price)).toEqual(['$1', '$2', '$3']);
    expect(items[0].extractedBy.price).toBe('suggested');
    expect(runAi).not.toHaveBeenCalled();
  });

  it('makes one AI call on the first item and applies a verified selector to all items', async () => {
    const runAi = jest.fn(async ({ missingFields, html }) => {
      expect(missingFields).toEqual(['price']);
      expect(html).toContain('Alpha');
      expect(html).not.toContain('Beta');
      return { values: { price: '$1' }, suggestedSelectors: { price: 'em.cost' } };
    });
    const items = await extractListWithHealing({
      $: cheerio.load(LIST),
      itemSelector: 'li.p',
      selectorEntries: ENTRIES,
      aiFallback: true,
      runAi,
    });
    expect(runAi).toHaveBeenCalledTimes(1);
    expect(items.map((i) => i.data.price)).toEqual(['$1', '$2', '$3']);
    expect(items.every((i) => i.extractedBy.price === 'ai')).toBe(true);
  });

  it('gives an unverified AI value only to the item the AI read', async () => {
    const runAi = jest.fn(async () => ({ values: { price: '$1' }, suggestedSelectors: { price: '.wrong' } }));
    const items = await extractListWithHealing({
      $: cheerio.load(LIST),
      itemSelector: 'li.p',
      selectorEntries: ENTRIES,
      aiFallback: true,
      runAi,
    });
    expect(items.map((i) => i.data.price)).toEqual(['$1', null, null]);
  });

  it('does not call the AI when fallback is off or nothing is missing', async () => {
    const runAi = jest.fn();
    await extractListWithHealing({ $: cheerio.load(LIST), itemSelector: 'li.p', selectorEntries: ENTRIES, runAi });
    await extractListWithHealing({
      $: cheerio.load(LIST),
      itemSelector: 'li.p',
      selectorEntries: [['name', 'h3 .nm']],
      aiFallback: true,
      runAi,
    });
    expect(runAi).not.toHaveBeenCalled();
  });

  it('keeps extracted items when the AI call fails', async () => {
    const runAi = jest.fn(async () => {
      throw new Error('quota');
    });
    const items = await extractListWithHealing({
      $: cheerio.load(LIST),
      itemSelector: 'li.p',
      selectorEntries: ENTRIES,
      aiFallback: true,
      runAi,
      log: { warn: jest.fn() },
    });
    expect(items).toHaveLength(3);
  });

  it('reports a missing container and an empty list clearly', async () => {
    await expect(
      extractListWithHealing({ $: cheerio.load(LIST), itemSelector: 'div.none', selectorEntries: ENTRIES })
    ).rejects.toThrow(/No elements matched/);
    await expect(
      extractListWithHealing({ $: cheerio.load(LIST), itemSelector: 'li.p', selectorEntries: [['x', '.none']] })
    ).rejects.toThrow(/No items with data/);
  });
});
