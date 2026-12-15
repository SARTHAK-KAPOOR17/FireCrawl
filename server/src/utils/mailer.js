import { logger } from './logger.js';

/**
 * Sends transactional email (password reset, email verification) over SMTP:
 *   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (false), SMTP_USER, SMTP_PASS, MAIL_FROM
 * Without SMTP_HOST, development prints the message to the server log so the
 * links can be used locally; production logs an error and sends nothing.
 */
let transportPromise = null;

export const maskEmail = (email) => String(email).replace(/^(.)[^@]*(@.*)$/, '$1***$2');

function getTransport(env = process.env) {
  if (!env.SMTP_HOST) return null;
  if (!transportPromise) {
    transportPromise = import('nodemailer').then(({ default: nodemailer }) =>
      nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: parseInt(env.SMTP_PORT || '587', 10),
        secure: env.SMTP_SECURE === 'true',
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      })
    );
  }
  return transportPromise;
}

/** @returns {Promise<'sent'|'logged'|'skipped'>} */
export async function sendMail({ to, subject, text, html }, { env = process.env, transport = getTransport(env) } = {}) {
  if (transport) {
    const t = await transport;
    await t.sendMail({ from: env.MAIL_FROM || 'FireCrawl <no-reply@localhost>', to, subject, text, html });
    logger.info({ to: maskEmail(to), subject }, 'Email sent');
    return 'sent';
  }
  if (env.NODE_ENV === 'production') {
    logger.error({ subject }, 'SMTP is not configured; email not sent');
    return 'skipped';
  }
  logger.info({ to: maskEmail(to), subject, text }, 'Email (development: SMTP not configured, not sent)');
  return 'logged';
}
