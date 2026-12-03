// Shared helpers: CORS + Supabase JWT verification
export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

const ALLOWED = ['capacitor://localhost', 'http://localhost', 'http://localhost:5173', 'ionic://localhost'];
export function cors(req){
  const origin = req.headers.get('origin') || '';
  const site = process.env.URL || '';
  const ok = ALLOWED.includes(origin) || origin === site || origin.endsWith('.netlify.app');
  return {
    'Access-Control-Allow-Origin': ok ? origin : site || '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
export function json(body, status, headers){ return new Response(JSON.stringify(body), {status, headers:{...headers, 'content-type':'application/json'}}); }
export async function getUser(req){
  const auth = req.headers.get('authorization') || '';
  if(!auth.startsWith('Bearer ')) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {headers:{apikey:SUPABASE_ANON_KEY, Authorization:auth}});
  if(!r.ok) return null;
  return r.json();
}
