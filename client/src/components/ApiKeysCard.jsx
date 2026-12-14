import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import api from '../api/axios';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { useToast } from '../context/ToastContext';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

/** Create, list and revoke personal API keys for the jobs API. */
export function ApiKeysCard() {
  const toast = useToast();
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState(null);
  const [creating, setCreating] = useState(false);

  const load = () =>
    api
      .get('/auth/api-keys')
      .then(({ data }) => setKeys(data.keys || []))
      .catch(() => {});

  useEffect(() => {
    load();
  }, []);

  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const { data } = await api.post('/auth/api-keys', { name: name.trim() });
      setNewKey(data.key);
      setName('');
      load();
    } catch (err) {
      toast.error(err.friendlyMessage || 'Could not create the key');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (k) => {
    if (!window.confirm(`Revoke "${k.name}"? Scripts using it will stop working.`)) return;
    try {
      await api.delete(`/auth/api-keys/${k._id}`);
      toast.success('Key revoked');
      load();
    } catch (err) {
      toast.error(err.friendlyMessage || 'Could not revoke the key');
    }
  };

  return (
    <Card className="p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
          <KeyRound className="w-4 h-4" aria-hidden="true" /> API keys
        </h2>
        <p className="text-sm text-slate-600 mt-1">
          Use the jobs API from scripts:{' '}
          <code className="text-xs bg-slate-100 px-1 rounded">curl -H &quot;X-API-Key: fc_…&quot; {API_BASE}/jobs</code>. Keys
          cannot change your account.
        </p>
      </div>

      {newKey && (
        <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 space-y-2" role="status">
          <p className="text-sm text-amber-900 font-medium">Copy this key now. It will not be shown again.</p>
          <p className="font-mono text-xs break-all bg-white rounded px-2 py-1 border border-amber-200">{newKey}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(newKey)}>
              Copy
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNewKey(null)}>
              Done
            </Button>
          </div>
        </div>
      )}

      <form onSubmit={create} className="flex items-end gap-2">
        <div className="flex-1">
          <Input label="New key name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nightly export script" maxLength={60} />
        </div>
        <Button type="submit" loading={creating} disabled={!name.trim()}>
          Create key
        </Button>
      </form>

      {keys.length > 0 ? (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {keys.map((k) => (
            <li key={k._id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 truncate">{k.name}</p>
                <p className="text-xs text-slate-500">
                  <span className="font-mono">{k.prefix}…</span> · created {new Date(k.createdAt).toLocaleDateString()} ·{' '}
                  {k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toLocaleString()}` : 'never used'}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => revoke(k)} aria-label={`Revoke key ${k.name}`}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">No API keys yet.</p>
      )}
    </Card>
  );
}
