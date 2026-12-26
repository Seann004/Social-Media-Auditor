/** Where the website is, for the links in the emails. */
export const appUrlOf = (env: Record<string, string | undefined>): string => env.APP_URL || env.ALLOWED_ORIGINS?.split(',')[0].trim() || 'http://localhost:5173'
