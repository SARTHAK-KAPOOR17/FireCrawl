import React, { useState } from 'react';
import { Eye, AlertTriangle } from 'lucide-react';
import api from '../api/axios';
import { Button } from './ui/Button';

/**
 * Tries the current selectors against one of the job's URLs and shows what
 * would be extracted, before the job is saved. Nothing is stored.
 */
export function SelectorPreview({ urls, getRules }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const target = url || urls[0] || '';

  const runPreview = async () => {
    const rules = getRules();
    if (!target) {
      setError('Add at least one valid URL above first.');
      return;
    }
    if (Object.keys(rules.selectors).length === 0) {
      setError('Add at least one field with a selector first.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const { data } = await api.post('/jobs/preview', { url: target, ...rules });
      if (data.preview?.ok) setResult(data.preview);
      else setError(data.preview?.error?.message || 'The page could not be previewed.');
    } catch (err) {
      setError(err.friendlyMessage || 'Preview failed.');
    } finally {
      setLoading(false);
    }
  };

  const fields = result ? Object.keys(result.fieldHits || {}) : [];
  const emptyFields = fields.filter((f) => result.fieldHits[f] === 0);

  return (
    <div className="mt-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60 space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[220px]">
          <label htmlFor="preview-url" className="block text-xs font-medium text-slate-700 mb-1">
            Test your selectors on
          </label>
          <select
            id="preview-url"
            value={target}
            onChange={(e) => setUrl(e.target.value)}
            disabled={urls.length === 0}
            className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600"
          >
            {urls.length === 0 && <option value="">Add a URL above</option>}
            {urls.slice(0, 50).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={runPreview} loading={loading} disabled={!target}>
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Preview
        </Button>
      </div>

      <div aria-live="polite">
        {error && (
          <p className="text-xs text-red-700 flex gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            {error}
          </p>
        )}

        {result && (
          <div className="space-y-2">
            <p className="text-xs text-slate-700">
              {result.totalMatched === 0
                ? 'Nothing matched on this page.'
                : `Found ${result.totalMatched} ${result.totalMatched === 1 ? 'record' : 'records'}${
                    result.records.length < result.totalMatched ? ` (showing ${result.records.length})` : ''
                  }.`}
              {result.cacheHit && ' (from cache)'}
            </p>
            {emptyFields.length > 0 && (
              <p className="text-xs text-amber-800">
                No value found for: <strong>{emptyFields.join(', ')}</strong>. Check those selectors.
              </p>
            )}
            {result.records.length > 0 && result.totalMatched > 0 && (
              <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-lg bg-white">
                <table className="w-full text-xs text-left">
                  <caption className="sr-only">Preview of extracted records</caption>
                  <thead className="bg-slate-50 sticky top-0">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold text-slate-600">#</th>
                      {fields.map((f) => (
                        <th scope="col" key={f} className="px-3 py-2 font-semibold text-slate-600">
                          {f}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.records.map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-slate-500 tabular-nums">{i + 1}</td>
                        {fields.map((f) => (
                          <td key={f} className="px-3 py-1.5 text-slate-800 max-w-xs truncate" title={String(r[f] ?? '')}>
                            {r[f] === null || r[f] === undefined ? (
                              <span className="text-slate-500">—</span>
                            ) : (
                              String(r[f])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
