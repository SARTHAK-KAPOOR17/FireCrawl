import React, { useEffect, useState } from 'react';
import api from '../api/axios';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Spinner } from './ui/Spinner';

/**
 * Shows one result's Markdown as plain text. Scraped content is never rendered
 * as HTML here, so pages cannot inject markup or scripts into the app.
 */
export function MarkdownViewer({ jobId, result, onClose }) {
  const [markdown, setMarkdown] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!result) return;
    let cancelled = false;
    setMarkdown(null);
    setError(null);
    api
      .get(`/jobs/${jobId}/results/${result._id}`)
      .then(({ data }) => {
        if (cancelled) return;
        setMarkdown(data.result?.markdown || '');
        setMeta(data.result?.meta || null);
      })
      .catch((err) => !cancelled && setError(err.friendlyMessage || 'Could not load the Markdown'));
    return () => {
      cancelled = true;
    };
  }, [jobId, result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (_) {}
  };

  return (
    <Modal
      isOpen={Boolean(result)}
      onClose={onClose}
      title={meta?.title || 'Page Markdown'}
      description={result?.url}
      footer={
        <>
          <Button variant="outline" onClick={copy} disabled={!markdown}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : markdown === null ? (
        <div className="py-8 flex justify-center">
          <Spinner size="md" />
        </div>
      ) : (
        <>
          {meta?.markdownTruncated && (
            <p className="text-xs text-amber-800 mb-2">This page was longer than the size limit and was cut short.</p>
          )}
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800">
            {markdown || '(empty)'}
          </pre>
        </>
      )}
    </Modal>
  );
}
