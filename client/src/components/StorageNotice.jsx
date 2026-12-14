import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie } from 'lucide-react';
import { STORAGE_NOTICE_KEY } from '../legal/storageItems';
import { LEGAL_VERSION } from '../legal/businessDetails';

/**
 * Cookie/storage banner. The app uses only strictly necessary browser storage,
 * which needs no consent, so this is an informational notice with a single
 * dismiss action: offering "Reject" when rejecting changes nothing would mislead.
 *
 * If you ever add optional cookies or trackers (analytics, ads), replace this
 * with a real consent choice: equally prominent Accept and Reject buttons,
 * nothing pre-ticked, and no optional script loaded until the user accepts.
 */
export function StorageNotice() {
  const [visible, setVisible] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_NOTICE_KEY) !== LEGAL_VERSION;
    } catch {
      return false;
    }
  });

  if (!visible) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_NOTICE_KEY, LEGAL_VERSION);
    } catch {
      // Storage unavailable (e.g. blocked): just hide for this page view
    }
    setVisible(false);
  };

  return (
    <section
      aria-label="Cookie and storage notice"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-md z-40 bg-white border border-slate-300 rounded-xl shadow-lg p-4 text-sm text-slate-700"
    >
      <div className="flex gap-3">
        <Cookie className="w-5 h-5 shrink-0 text-brand-700 mt-0.5" aria-hidden="true" />
        <div className="space-y-3">
          <p>
            We use <strong>no cookies</strong> and no tracking. Your browser&rsquo;s storage holds only what&rsquo;s
            needed to keep you signed in.{' '}
            <Link to="/cookies" className="text-brand-700 underline underline-offset-2 hover:text-brand-800">
              Cookie Policy
            </Link>
          </p>
          <button
            type="button"
            onClick={dismiss}
            className="inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-700"
          >
            Got it
          </button>
        </div>
      </div>
    </section>
  );
}
