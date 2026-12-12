export const browserNonceHeader = 'x-nonce'

/** Report-only policy for rendered pages. The proxy supplies a fresh nonce per request. */
export function browserPolicy(nonce: string): string {
  if (!/^[A-Za-z0-9+/_=-]{16,256}$/.test(nonce)) throw new Error('Invalid browser script nonce')
  const developmentEval = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''
  return `script-src 'self' 'nonce-${nonce}' https://www.youtube.com${developmentEval}`
}
