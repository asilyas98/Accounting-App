// POST /api/claude  { prompt } -> { text }
// Proxies Claude so the API key never ships in the web or iOS app. Signed-in users only.
import { cors, json, getUser } from './_auth.mjs';

const hits = new Map(); // simple per-instance rate limit: 30 calls / 10 min per user

export default async (req) => {
  const h = cors(req);
  if(req.method === 'OPTIONS') return new Response(null, {status:204, headers:h});
  if(req.method !== 'POST') return json({error:'Method not allowed'}, 405, h);
  const user = await getUser(req);
  if(!user) return json({error:'Please sign in again.'}, 401, h);

  const now = Date.now(), list = (hits.get(user.id) || []).filter(t => now - t < 600000);
  if(list.length >= 30) return json({error:'Too many requests — try again in a few minutes.'}, 429, h);
  list.push(now); hits.set(user.id, list);

  let prompt;
  try{ ({prompt} = await req.json()); }catch{ return json({error:'Bad request'}, 400, h); }
  if(typeof prompt !== 'string' || !prompt.trim() || prompt.length > 120000) return json({error:'Prompt missing or too long'}, 400, h);

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method:'POST',
    headers:{'x-api-key':process.env.ANTHROPIC_API_KEY, 'anthropic-version':'2023-06-01', 'content-type':'application/json'},
    body: JSON.stringify({
      model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
      max_tokens: 8000,
      system: 'You are a careful US bookkeeping assistant inside a tax app. Reply with only the JSON requested — no prose, no code fences.',
      messages:[{role:'user', content: prompt}],
    }),
  });
  if(r.status === 429 || r.status === 529) return json({error:'Claude is busy — try again in a minute.'}, 429, h);
  if(!r.ok){ console.error('Anthropic error', r.status, await r.text()); return json({error:'Claude request failed'}, 502, h); }
  const data = await r.json();
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return json({text}, 200, h);
};
export const config = { path: '/api/claude' };
