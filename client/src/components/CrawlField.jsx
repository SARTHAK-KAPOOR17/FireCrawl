import React from 'react';

const DEFAULT_CRAWL = { enabled: false, nextPageSelector: '', linkSelector: '', sitemap: false, maxPages: 100 };

const inputClass =
  'w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500';

/**
 * Settings for following links from the start URLs: pagination, links to
 * detail pages, or sitemaps. Pages stay on the start URL's site.
 */
export function CrawlField({ value, onChange, error }) {
  const crawl = { ...DEFAULT_CRAWL, ...(value || {}) };
  const set = (patch) => onChange({ ...crawl, ...patch });

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-700 font-medium select-none">
        <input
          type="checkbox"
          checked={crawl.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
          className="w-4 h-4 text-brand-700 rounded border-slate-300 focus:ring-brand-600"
        />
        <span>Follow links (crawl more pages)</span>
      </label>

      {crawl.enabled && (
        <div className="pl-6 space-y-3">
          <label className="flex items-center gap-2 text-sm text-slate-700 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={crawl.sitemap}
              onChange={(e) => set({ sitemap: e.target.checked })}
              className="w-4 h-4 text-brand-700 rounded border-slate-300 focus:ring-brand-600"
            />
            <span>The URLs above are XML sitemaps</span>
          </label>

          {!crawl.sitemap && (
            <>
              <div>
                <label htmlFor="crawl-next" className="block text-xs font-medium text-slate-700 mb-1">
                  Next-page selector <span className="font-normal text-slate-500">(pagination)</span>
                </label>
                <input
                  id="crawl-next"
                  type="text"
                  value={crawl.nextPageSelector || ''}
                  onChange={(e) => set({ nextPageSelector: e.target.value })}
                  placeholder="e.g. li.next a"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="crawl-links" className="block text-xs font-medium text-slate-700 mb-1">
                  Follow links matching <span className="font-normal text-slate-500">(detail pages)</span>
                </label>
                <input
                  id="crawl-links"
                  type="text"
                  value={crawl.linkSelector || ''}
                  onChange={(e) => set({ linkSelector: e.target.value })}
                  placeholder="e.g. article h3 a"
                  aria-describedby="crawl-links-help"
                  className={inputClass}
                />
                <p id="crawl-links-help" className="text-xs text-slate-500 mt-1">
                  When set, the start pages (and their next pages) are only used to find links, and your fields are
                  extracted from the linked pages.
                </p>
              </div>
            </>
          )}

          <div>
            <label htmlFor="crawl-max" className="block text-xs font-medium text-slate-700 mb-1">
              Maximum pages per run
            </label>
            <input
              id="crawl-max"
              type="number"
              min={1}
              max={1000}
              value={crawl.maxPages}
              onChange={(e) => set({ maxPages: Math.max(1, Math.min(1000, parseInt(e.target.value || '1', 10))) })}
              className="w-32 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>
          <p className="text-xs text-slate-500">
            Only pages on the same site are followed, each page is fetched once per run, and robots.txt and rate
            limits still apply.
          </p>
          {error && (
            <p className="text-xs text-red-700" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function crawlError(crawl) {
  if (!crawl?.enabled || crawl.sitemap) return null;
  if (!crawl.nextPageSelector?.trim() && !crawl.linkSelector?.trim()) {
    return 'Add a next-page selector or a link selector, or turn crawling off.';
  }
  return null;
}
