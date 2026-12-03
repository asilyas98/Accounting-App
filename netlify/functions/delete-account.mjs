// POST /api/delete-account — permanently deletes the signed-in user (and, via cascade, all their books).
// Required by App Store Guideline 5.1.1(v) for apps that let people create accounts.
import { cors, json, getUser, SUPABASE_URL } from './_auth.mjs';

export default async (req) => {
  const h = cors(req);
  if(req.method === 'OPTIONS') return new Response(null, {status:204, headers:h});
  if(req.method !== 'POST') return json({error:'Method not allowed'}, 405, h);
  const user = await getUser(req);
  if(!user) return json({error:'Please sign in again.'}, 401, h);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${user.id}`, {method:'DELETE', headers:{apikey:key, Authorization:`Bearer ${key}`}});
  if(!r.ok){ console.error('delete failed', r.status, await r.text()); return json({error:'Could not delete account'}, 500, h); }
  return json({ok:true}, 200, h);
};
export const config = { path: '/api/delete-account' };
