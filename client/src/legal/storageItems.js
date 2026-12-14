// Every item this app writes to browser storage. The Cookie Policy table is built
// from this list, so add any new key here when you introduce it.
export const STORAGE_NOTICE_KEY = 'storageNoticeAck';

export const STORAGE_ITEMS = [
  {
    name: 'token',
    purpose: 'Keeps you signed in (your session token).',
    duration: 'You sign out, or the session expires',
  },
  {
    name: 'user',
    purpose: 'Your name, email and picture link, so the dashboard can show who is signed in.',
    duration: 'You sign out',
  },
  {
    name: STORAGE_NOTICE_KEY,
    purpose: 'Remembers that you dismissed the storage notice, so it is not shown again.',
    duration: 'You clear site data',
  },
];
