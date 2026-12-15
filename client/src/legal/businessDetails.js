// Single source of truth for the business details shown in the footer and the
// legal pages. Replace every value marked TODO before launching publicly: until
// then the legal pages show a warning that they are incomplete.
//
// Have a lawyer review the policy text in src/pages/legal/ for the countries you
// operate in; it describes what this codebase actually does, but it is a starting
// point, not legal advice.

export const business = {
  productName: 'FireCrawl',
  legalName: 'TODO: Registered business or legal name',
  address: 'TODO: Registered postal address',
  registrationNumber: 'TODO: Company registration number (or remove if not applicable)',
  contactEmail: 'TODO: privacy@your-domain.example',
  supportEmail: 'TODO: support@your-domain.example',
  governingLaw: 'TODO: Country/state whose law governs the Terms',
  // Minimum age to create an account. 16 covers GDPR's default age of digital consent.
  minimumAge: 16,
};

// Bump when the Terms or Privacy Policy change materially; it is stored with each
// signup so you can tell which version a user accepted.
export const LEGAL_VERSION = '2026-12-14';
export const LEGAL_EFFECTIVE_DATE = 'December 14, 2026';

export function hasPlaceholders() {
  return Object.values(business).some((v) => typeof v === 'string' && v.startsWith('TODO'));
}
