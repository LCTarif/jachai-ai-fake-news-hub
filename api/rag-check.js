/**
 * Vercel entry for /api/rag-check. The handler is the same file Netlify runs
 * (netlify/functions/rag-check.mjs); it takes a web Request and returns a Response.
 */
import handler from '../netlify/functions/rag-check.mjs';

export const maxDuration = 60;
export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
