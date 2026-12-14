import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Flame } from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Footer } from '../components/Footer';

function AuthShell({ title, children }) {
  useEffect(() => {
    document.title = `${title} · FireCrawl`;
    return () => {
      document.title = 'FireCrawl';
    };
  }, [title]);
  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <main id="main" className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-6">
          <Link to="/login" className="flex items-center justify-center gap-2 font-bold text-slate-900 text-lg rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-brand-700 text-white" aria-hidden="true">
              <Flame className="w-4 h-4" />
            </span>
            FireCrawl
          </Link>
          <Card className="p-6 space-y-4">
            <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
            {children}
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.post('/auth/forgot-password', { email });
      setMessage(data.message);
    } catch (err) {
      setError(err.friendlyMessage || 'Something went wrong. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Reset your password">
      {message ? (
        <p className="text-sm text-slate-700" role="status">
          {message} The link works for 1 hour. Check your spam folder if it doesn&rsquo;t arrive.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-slate-600">Enter your account email and we&rsquo;ll send you a link to choose a new password.</p>
          <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          {error && (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={loading}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="text-sm text-slate-600">
        <Link to="/login" className="text-brand-700 hover:text-brand-800 underline underline-offset-2">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const { login } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) return setError('Password must be at least 8 characters long.');
    if (password !== confirm) return setError('The passwords do not match.');
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.post('/auth/reset-password', { token, password });
      login(data.token, data.user);
      navigate('/jobs', { replace: true });
    } catch (err) {
      setError(err.friendlyMessage || 'This reset link is invalid or has expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Choose a new password">
      {!token ? (
        <p className="text-sm text-red-700" role="alert">
          This link is incomplete. <Link to="/forgot-password" className="underline">Request a new one</Link>.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Input label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" helperText="At least 8 characters" required />
          <Input label="Confirm new password" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          {error && (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          <p className="text-xs text-slate-500">You&rsquo;ll be signed out everywhere else.</p>
          <Button type="submit" className="w-full" loading={loading}>
            Save new password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [state, setState] = useState(token ? 'working' : 'missing');
  const sent = useRef(false);

  useEffect(() => {
    // Strict mode runs effects twice in development; the link only works once
    if (!token || sent.current) return;
    sent.current = true;
    api
      .post('/auth/verify-email', { token })
      .then(() => setState('done'))
      .catch(() => setState('failed'));
  }, [token]);

  return (
    <AuthShell title="Confirm your email">
      <p className="text-sm text-slate-700" role="status">
        {state === 'working' && 'Confirming…'}
        {state === 'done' && 'Thanks, your email address is confirmed.'}
        {state === 'failed' && 'This link is invalid or has expired. You can send a new one from your Account page.'}
        {state === 'missing' && 'This link is incomplete.'}
      </p>
      <Button to="/jobs" variant="outline">
        Go to FireCrawl
      </Button>
    </AuthShell>
  );
}
