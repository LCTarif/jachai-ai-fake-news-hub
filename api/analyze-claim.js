/**
 * Vercel entry for /api/analyze-claim. The handler is the same file Netlify runs
 * (netlify/functions/analyze-claim.mjs); it takes a web Request and returns a Response.
 */
import handler from '../netlify/functions/analyze-claim.mjs';

export const maxDuration = 60;
export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
