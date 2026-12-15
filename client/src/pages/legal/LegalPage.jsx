import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, AlertTriangle, Flame } from 'lucide-react';
import { Footer } from '../../components/Footer';
import { useAuth } from '../../context/AuthContext';
import { LEGAL_EFFECTIVE_DATE, hasPlaceholders } from '../../legal/businessDetails';

/** Shared, publicly reachable layout for policy pages. */
export function LegalPage({ title, children }) {
  const { token } = useAuth();

  useEffect(() => {
    document.title = `${title} · FireCrawl`;
    return () => {
      document.title = 'FireCrawl';
    };
  }, [title]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 bg-white px-3 py-2 rounded-lg shadow ring-2 ring-brand-600 text-sm"
      >
        Skip to main content
      </a>
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2 font-bold text-slate-900 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-brand-700 text-white" aria-hidden="true">
              <Flame className="w-4 h-4 fill-current" />
            </span>
            FireCrawl
          </Link>
          <Link
            to={token ? '/jobs' : '/login'}
            className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            {token ? 'Back to dashboard' : 'Back to sign in'}
          </Link>
        </div>
      </header>

      <main id="main" className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-10">
        {hasPlaceholders() && (
          <div role="note" className="mb-6 p-4 rounded-lg bg-amber-50 border border-amber-300 text-sm text-amber-900 flex gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-700" aria-hidden="true" />
            <p>
              <strong>Draft:</strong> business details on this page are placeholders. The operator must fill them in
              (in <code className="font-mono">client/src/legal/businessDetails.js</code>) before this service is offered publicly.
            </p>
          </div>
        )}
        <article className="legal-prose">
          <h1>{title}</h1>
          <p className="text-sm text-slate-600">Effective {LEGAL_EFFECTIVE_DATE}</p>
          {children}
        </article>
      </main>

      <Footer />
    </div>
  );
}
