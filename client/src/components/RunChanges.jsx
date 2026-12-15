import React, { useState } from 'react';
import api from '../api/axios';
import { Button } from './ui/Button';

const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));

/**
 * What one run found compared with earlier versions: new pages, changed fields,
 * and new or changed list items. Loaded on demand.
 */
export function RunChanges({ jobId, run }) {
  const [state, setState] = useState({ loading: false, data: null, error: null });

  const load = async () => {
    setState({ loading: true, data: null, error: null });
    try {
      const { data } = await api.get(`/jobs/${jobId}/runs/${run._id}/changes`);
      setState({ loading: false, data, error: null });
    } catch (err) {
      setState({ loading: false, data: null, error: err.friendlyMessage || 'Could not load changes' });
    }
  };

  const webhook = run.webhook;

  return (
    <div className="space-y-2">
      {webhook?.status && (
        <p className="text-xs text-slate-700">
          Webhook:{' '}
          <strong className={webhook.status === 'delivered' ? 'text-emerald-700' : webhook.status === 'failed' ? 'text-rose-700' : 'text-amber-800'}>
            {webhook.status}
          </strong>
          {webhook.attempts ? ` after ${webhook.attempts} attempt${webhook.attempts === 1 ? '' : 's'}` : ''}
          {webhook.responseStatus ? ` (HTTP ${webhook.responseStatus})` : ''}
          {webhook.lastError && webhook.status !== 'delivered' ? `: ${webhook.lastError}` : ''}
        </p>
      )}

      {!state.data && (
        <Button type="button" variant="outline" size="sm" onClick={load} loading={state.loading}>
          What changed in this run?
        </Button>
      )}
      {state.error && (
        <p className="text-xs text-red-700" role="alert">
          {state.error}
        </p>
      )}

      {state.data && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-xs text-slate-700">
            {state.data.summary.newPages} new page{state.data.summary.newPages === 1 ? '' : 's'},{' '}
            {state.data.summary.changedPages} changed, {state.data.summary.unchangedPages} unchanged
            {state.data.summary.listPages > 0 &&
              ` · ${state.data.summary.newOrChangedItems} new or changed items on ${state.data.summary.listPages} list page${
                state.data.summary.listPages === 1 ? '' : 's'
              }`}
            {state.data.truncated && ' (showing the first 200)'}
          </p>
          {state.data.changes.length > 0 && (
            <ul className="max-h-64 overflow-y-auto rounded border border-slate-200 bg-white divide-y divide-slate-100 text-xs">
              {state.data.changes.map((c, i) => (
                <li key={i} className="p-2 space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        c.kind === 'new' ? 'bg-emerald-100 text-emerald-800' : c.kind === 'changed' ? 'bg-amber-100 text-amber-900' : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {c.kind === 'items' ? `${c.newOrChangedItems} items` : c.kind}
                    </span>
                    <span className="font-mono truncate text-slate-700" title={c.url}>
                      {c.url}
                    </span>
                  </div>
                  {c.kind === 'changed' && c.fields.length > 0 && (
                    <ul className="pl-2 space-y-0.5">
                      {c.fields.map((f) => (
                        <li key={f.field} className="text-slate-700">
                          <strong>{f.field}:</strong> <del className="text-rose-700">{show(f.before)}</del> →{' '}
                          <ins className="text-emerald-800 no-underline">{show(f.after)}</ins>
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.kind === 'changed' && c.fields.length === 0 && (
                    <p className="pl-2 text-slate-500">{c.markdownChanged ? 'Page text changed' : 'Changed'}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
