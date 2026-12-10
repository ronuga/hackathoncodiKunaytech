export const LANDING_URL =
  typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)
    ? 'http://localhost:4321/'
    : 'https://cobra.sale/';
