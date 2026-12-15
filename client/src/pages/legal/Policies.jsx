import React from 'react';
import { Link } from 'react-router-dom';
import { LegalPage } from './LegalPage';
import { business } from '../../legal/businessDetails';
import { STORAGE_ITEMS } from '../../legal/storageItems';

const Email = ({ address }) =>
  address.startsWith('TODO') ? <span>{address}</span> : <a href={`mailto:${address}`}>{address}</a>;

export function PrivacyPolicy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        This policy explains what personal data {business.productName} (&ldquo;we&rdquo;) collects when you use the
        service, why, who it is shared with, and the choices you have. The data controller is {business.legalName},{' '}
        {business.address}. Contact: <Email address={business.contactEmail} />.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your email address and a securely hashed password (we never store the
          password itself). Your name is optional.
        </li>
        <li>
          <strong>If you sign in with Google or GitHub:</strong> the provider&rsquo;s account ID, your email address,
          display name and profile-picture link. We request only the basic profile and email permissions.
        </li>
        <li>
          <strong>Agreement record:</strong> the date you accepted our Terms and this policy, and which version.
        </li>
        <li>
          <strong>Your jobs and results:</strong> the job names, target URLs and selectors you enter, the data
          scraped from those pages, and run statistics.
        </li>
        <li>
          <strong>Technical logs:</strong> when you use the service our servers record the request, time, IP address
          and browser type, to keep the service secure and fix problems. Sign-in tokens are removed from these logs.
        </li>
      </ul>
      <p>
        We do not use analytics, advertising or tracking tools, we do not sell your data, and we do not ask for your
        age, date of birth, phone number, or payment details.
      </p>

      <h2>Why we use it</h2>
      <ul>
        <li>To create and secure your account and run the scraping jobs you set up (necessary to provide the service).</li>
        <li>To prevent abuse and investigate errors (our legitimate interest in a secure, working service).</li>
        <li>To comply with legal obligations.</li>
      </ul>

      <h2>Who we share it with</h2>
      <ul>
        <li>
          <strong>Google and GitHub</strong>, only if you choose to sign in with them. Your profile picture is loaded
          from their servers, which can see your IP address when it loads.
        </li>
        <li>
          <strong>Google Gemini (AI fallback)</strong>: if you turn on AI fallback for a job, the cleaned text of the
          web page being scraped is sent to Google&rsquo;s Gemini API to fill in fields your selectors missed. Your
          account details are not sent.
        </li>
        <li>Our hosting provider, which stores the data on our behalf.</li>
        <li>Authorities, where the law requires it.</li>
      </ul>
      <p>
        These providers may process data outside your country. Where required, we rely on appropriate safeguards
        such as standard contractual clauses.
      </p>

      <h2>How long we keep it</h2>
      <p>
        Account data, jobs and results are kept until you delete them or your account. Deleting a job removes its
        results and run history. Deleting your account removes your account and everything in it. Cached copies of
        scraped pages expire within about an hour, and cached AI responses within a day. Server logs are kept only as
        long as needed for security and troubleshooting.
      </p>

      <h2>Your rights</h2>
      <p>
        Depending on where you live, you can ask to access, correct, export or delete your personal data, or object
        to or restrict how we use it. You can:
      </p>
      <ul>
        <li>
          <strong>Delete your account yourself</strong> from the <Link to="/account">Account page</Link>. This
          permanently deletes your account, jobs, results and run history.
        </li>
        <li>Export job results at any time as CSV or JSON from each job&rsquo;s page.</li>
        <li>
          Email <Email address={business.contactEmail} /> for any other request. We reply within one month.
        </li>
      </ul>
      <p>You also have the right to complain to your local data protection authority.</p>

      <h2>Children</h2>
      <p>
        The service is not intended for anyone under {business.minimumAge}, and you must be at least{' '}
        {business.minimumAge} to create an account. If you believe a child has created an account, contact us and we
        will delete it.
      </p>

      <h2>Browser storage</h2>
      <p>
        We use no cookies. We keep a few items in your browser&rsquo;s local storage that are needed for the service
        to work, as described in our <Link to="/cookies">Cookie Policy</Link>.
      </p>

      <h2>Changes</h2>
      <p>
        If we change this policy materially, we will update the effective date and tell you in the app before the
        change applies.
      </p>
    </LegalPage>
  );
}

export function TermsOfService() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms are an agreement between you and {business.legalName} ({business.address}) for your use of{' '}
        {business.productName}. By creating an account you accept them, together with our{' '}
        <Link to="/privacy">Privacy Policy</Link>.
      </p>

      <h2>Eligibility and accounts</h2>
      <p>
        You must be at least {business.minimumAge} years old. Keep your sign-in details secure; you are responsible
        for activity on your account. You can delete your account at any time from the{' '}
        <Link to="/account">Account page</Link>.
      </p>

      <h2>The service</h2>
      <p>
        {business.productName} fetches web pages you specify and extracts the data you select. It is currently
        provided free of charge. We may change or discontinue features, and will give reasonable notice of changes
        that significantly affect you.
      </p>

      <h2>Acceptable use</h2>
      <p>You are responsible for the pages you scrape and how you use the results. You must not use the service to:</p>
      <ul>
        <li>break the law, or the terms of the websites you scrape where those terms bind you;</li>
        <li>collect personal data without a lawful basis, or infringe copyright or other rights;</li>
        <li>overload, attack or gain unauthorised access to any website or system, including ours;</li>
        <li>get around access controls, paywalls or logins that you are not authorised to use.</li>
      </ul>
      <p>
        The service follows websites&rsquo; robots.txt rules and limits how fast it requests pages from each site.
        We may suspend accounts that break these terms.
      </p>

      <h2>Your content</h2>
      <p>
        You keep any rights you have in the jobs you create and the results you collect. You give us permission to
        store and process them only to run the service for you.
      </p>

      <h2>No warranty</h2>
      <p>
        The service is provided &ldquo;as is&rdquo;. Websites change, so extraction may be incomplete or inaccurate,
        and AI-filled fields may be wrong; check results before relying on them.
      </p>

      <h2>Liability</h2>
      <p>
        To the extent the law allows, we are not liable for indirect or consequential losses, or for losses arising
        from your use of scraped data. Nothing in these terms limits liability that cannot be limited by law, or
        your statutory rights as a consumer.
      </p>

      <h2>Ending the agreement</h2>
      <p>
        You can stop using the service and delete your account at any time. We may end or suspend your access if you
        seriously or repeatedly break these terms.
      </p>

      <h2>Changes and governing law</h2>
      <p>
        We will tell you in the app before material changes to these terms take effect. These terms are governed by
        the law of {business.governingLaw}. Questions: <Email address={business.supportEmail} />.
      </p>
    </LegalPage>
  );
}

export function CookiePolicy() {
  return (
    <LegalPage title="Cookie Policy">
      <p>
        {business.productName} sets <strong>no cookies</strong> and uses no analytics, advertising or tracking
        technologies. We store a few items in your browser&rsquo;s local storage. All of them are strictly necessary
        for the service to work, so they do not require consent; we tell you about them for transparency.
      </p>

      <div className="overflow-x-auto">
        <table>
          <caption className="sr-only">Items stored in your browser</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Purpose</th>
              <th scope="col">Kept until</th>
            </tr>
          </thead>
          <tbody>
            {STORAGE_ITEMS.map((item) => (
              <tr key={item.name}>
                <td>
                  <code>{item.name}</code>
                </td>
                <td>{item.purpose}</td>
                <td>{item.duration}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Third parties</h2>
      <p>
        If you sign in with Google or GitHub, their sign-in pages are governed by their own cookie policies. Your
        profile picture is loaded from their servers.
      </p>

      <h2>Managing storage</h2>
      <p>
        Signing out removes your sign-in items. You can also clear this site&rsquo;s data in your browser settings at
        any time; you will then need to sign in again.
      </p>
      <p>
        If we ever add optional cookies (for example analytics), we will ask for your consent first, and you will be
        able to refuse as easily as accept.
      </p>
    </LegalPage>
  );
}

export function RefundPolicy() {
  return (
    <LegalPage title="Refund Policy">
      <p>
        {business.productName} is currently free. We do not take payment details and there are no charges,
        subscriptions, trials that convert to paid plans, or hidden fees, so there is nothing to refund.
      </p>
      <h2>If paid plans are introduced</h2>
      <p>
        Before we charge anything we will publish the full price, including taxes and any fees, and the refund and
        cancellation terms, and you will have to actively choose a paid plan. Cancelling will be as easy as signing
        up, and your statutory rights (such as cancellation rights for consumers) will not be affected.
      </p>
      <p>
        Questions: <Email address={business.supportEmail} />.
      </p>
    </LegalPage>
  );
}

export function ContactPage() {
  const rows = [
    ['Service', business.productName],
    ['Operated by', business.legalName],
    ['Address', business.address],
    ['Registration number', business.registrationNumber],
    ['Privacy and data requests', business.contactEmail],
    ['Support', business.supportEmail],
  ];

  return (
    <LegalPage title="Contact & Business Details">
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-3 not-prose">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="font-semibold text-slate-800">{k}</dt>
            <dd className="sm:col-span-2 text-slate-700 break-words">
              {v.includes('@') && !v.startsWith('TODO') ? <a href={`mailto:${v}`}>{v}</a> : v}
            </dd>
          </React.Fragment>
        ))}
      </dl>

      <h2>Delete your data</h2>
      <p>
        You can permanently delete your account and all of its jobs, results and run history yourself from the{' '}
        <Link to="/account">Account page</Link>. If you cannot sign in, email{' '}
        <Email address={business.contactEmail} /> from the address on your account and we will delete it within one
        month.
      </p>
    </LegalPage>
  );
}
