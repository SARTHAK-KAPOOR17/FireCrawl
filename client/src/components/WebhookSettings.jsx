import React, { useState } from 'react';
import api from '../api/axios';
import { Button } from './ui/Button';
import { useToast } from '../context/ToastContext';

/**
 * Shows a job's webhook URL and lets the owner reveal or rotate the signing
 * secret and send a test event. The secret is fetched only when asked for.
 */
export function WebhookSettings({ job }) {
  const toast = useToast();
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(null);

  if (!job.webhookUrl) {
    return <p className="text-sm text-slate-500">No webhook. Add one by editing the job.</p>;
  }

  const call = async (name, fn) => {
    setBusy(name);
    try {
      await fn();
    } catch (err) {
      toast.error(err.friendlyMessage || 'Request failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 text-sm text-slate-700">
      <p className="font-mono text-xs break-all">{job.webhookUrl}</p>
      <p className="text-xs text-slate-500">
        Sent when a run ends. Verify the <code>X-FireCrawl-Signature</code> header: <code>t=…,v1=…</code> where v1 is the
        HMAC-SHA256 of <code>&quot;t.body&quot;</code> with this secret. Reject requests older than 5 minutes.
      </p>
      {secret && (
        <p className="font-mono text-xs break-all bg-slate-100 rounded px-2 py-1" aria-label="Signing secret">
          {secret}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!secret && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={busy === 'reveal'}
            onClick={() =>
              call('reveal', async () => {
                const { data } = await api.get(`/jobs/${job._id}/webhook`);
                setSecret(data.webhook.secret);
              })
            }
          >
            Show signing secret
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={busy === 'rotate'}
          onClick={() =>
            call('rotate', async () => {
              const { data } = await api.post(`/jobs/${job._id}/webhook/rotate`);
              setSecret(data.webhook.secret);
              toast.success('New secret created. Update your receiver.');
            })
          }
        >
          Rotate secret
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={busy === 'test'}
          onClick={() =>
            call('test', async () => {
              await api.post(`/jobs/${job._id}/webhook/test`);
              toast.success('Test event queued');
            })
          }
        >
          Send test event
        </Button>
      </div>
    </div>
  );
}
