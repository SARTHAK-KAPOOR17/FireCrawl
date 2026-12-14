import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Trash2, AlertTriangle } from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { ApiKeysCard } from '../components/ApiKeysCard';

export default function Account() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(null);

  const resendVerification = async () => {
    setBusy('verify');
    try {
      await api.post('/auth/verify-email/resend');
      toast.success('Confirmation email sent');
    } catch (err) {
      toast.error(err.friendlyMessage || 'Could not send the email');
    } finally {
      setBusy(null);
    }
  };

  const downloadData = async () => {
    setBusy('export');
    try {
      const res = await api.get('/auth/me/export', { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `firecrawl-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.friendlyMessage || 'Could not download your data');
    } finally {
      setBusy(null);
    }
  };
  const navigate = useNavigate();

  const [showDelete, setShowDelete] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [deleting, setDeleting] = useState(false);

  if (!user) return null;

  const providers = (user.providers || []).map((p) => (p.provider === 'github' ? 'GitHub' : 'Google'));
  const signInMethods = [...(user.hasPassword ? ['Email and password'] : []), ...providers];
  const emailMatches = confirmEmail.trim().toLowerCase() === (user.email || '').toLowerCase();

  const handleDelete = async (e) => {
    e.preventDefault();
    setError(null);
    setDeleting(true);
    try {
      await api.delete('/auth/me', {
        data: { confirmEmail: confirmEmail.trim(), ...(user.hasPassword ? { password } : {}) },
      });
      logout();
      toast.success('Your account and all of its data have been permanently deleted.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err.friendlyMessage || err.response?.data?.message || 'Could not delete your account. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Account</h1>
        <p className="text-sm text-slate-600 mt-1">Your profile, the data we hold, and account deletion.</p>
      </div>

      <Card className="p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Profile</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-3 text-sm">
          <dt className="font-medium text-slate-600">Email</dt>
          <dd className="sm:col-span-2 text-slate-900 break-all">{user.email}</dd>
          <dt className="font-medium text-slate-600">Name</dt>
          <dd className="sm:col-span-2 text-slate-900">{user.name || <span className="text-slate-500">Not set</span>}</dd>
          <dt className="font-medium text-slate-600">Sign-in methods</dt>
          <dd className="sm:col-span-2 text-slate-900">{signInMethods.join(', ') || '—'}</dd>
          <dt className="font-medium text-slate-600">Member since</dt>
          <dd className="sm:col-span-2 text-slate-900">
            {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}
          </dd>
        </dl>
        <p className="mt-5 text-sm text-slate-600">
          We also store the jobs, run history and results you create. You can export results from each job&rsquo;s
          page. See our <Link to="/privacy" className="text-brand-700 underline underline-offset-2 hover:text-brand-800">Privacy Policy</Link> for
          details.
        </p>
      </Card>

      <Card className="p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Email and your data</h2>
        <p className="text-sm text-slate-700">
          Email address:{' '}
          {user?.isEmailVerified ? (
            <span className="text-emerald-700 font-medium">confirmed</span>
          ) : (
            <span className="text-amber-800 font-medium">not confirmed yet</span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {!user?.isEmailVerified && (
            <Button type="button" variant="outline" size="sm" onClick={resendVerification} loading={busy === 'verify'}>
              Send confirmation email
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={downloadData} loading={busy === 'export'}>
            Download my data (JSON)
          </Button>
        </div>
        <p className="text-xs text-slate-500">
          The download contains your profile, jobs, run history, results and API key names. Passwords, key values and
          webhook secrets are never included.
        </p>
      </Card>

      <ApiKeysCard />

      <Card className="p-6 border-rose-200">
        <h2 className="text-base font-semibold text-slate-900">Delete account</h2>
        <p className="text-sm text-slate-600 mt-1">
          Permanently deletes your account and every job, run and result in it. This cannot be undone. Export any
          results you want to keep first.
        </p>

        {!showDelete ? (
          <Button variant="danger" className="mt-4" onClick={() => setShowDelete(true)}>
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            Delete my account
          </Button>
        ) : (
          <form onSubmit={handleDelete} className="mt-4 space-y-4" aria-describedby="delete-warning">
            <div
              id="delete-warning"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex gap-2.5"
            >
              <AlertTriangle className="w-5 h-5 shrink-0 text-rose-700" aria-hidden="true" />
              <span>To confirm, type your account email{user.hasPassword ? ' and enter your password' : ''}.</span>
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}

            <Input
              label="Account email"
              type="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder={user.email}
              autoComplete="off"
              required
            />
            {user.hasPassword && (
              <Input
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            )}

            <div className="flex gap-3">
              <Button
                type="submit"
                variant="danger"
                loading={deleting}
                disabled={!emailMatches || (user.hasPassword && !password)}
              >
                Permanently delete account
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowDelete(false);
                  setConfirmEmail('');
                  setPassword('');
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
